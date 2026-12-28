// A person's own folders (own-folders.ts) on real files in a temporary
// folder.  What reads a file is the test's own: it takes the thing from the
// file's text, `<site>/<id>`, as the real one does from its tags.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { openDatabase } from "../src/db.ts";
import { Offline } from "../src/files.ts";
import { makeHost } from "../src/host.ts";
import { itemOfTag, makeOwnFolders, type Read, type ToRead } from "../src/own-folders.ts";
import { siteRules } from "../src/sites.ts";

const setup = Effect.gen(function* () {
  const root = fs.realpathSync(tempFolder("own-folders"));
  const top = path.join(root, "Movies");
  fs.mkdirSync(top);
  fs.mkdirSync(path.join(root, "data"));
  const db = yield* openDatabase(path.join(root, "data"), 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const real = makeHost(() => Effect.void, undefined, { home: root });
  // Paths that answer as the test says, by path.
  const fails = new Map<string, unknown>();
  const failing =
    <A>(f: (p: string) => Effect.Effect<A, unknown>) =>
    (p: string): Effect.Effect<A, unknown> =>
      fails.has(p) ? Effect.fail(fails.get(p)) : f(p);
  const host = {
    ...real,
    files: {
      ...real.files,
      entries: failing(real.files.entries),
      stat: failing(real.files.stat),
    },
  };
  const read: Array<string> = [];
  const told: Array<string> = []; // the things whose files came, moved or went
  let gate: Deferred.Deferred<void> | undefined;
  // What each found file says, by the words of the files beside it.
  const says = new Map<string, string>();
  const asked: Array<string> = []; // the files whose subtitles were asked for
  let textGate: Deferred.Deferred<void> | undefined;
  let away = false; // the drive of the subtitles
  let ready = true;
  const make = () =>
    makeOwnFolders({
      sql: db.sql,
      host,
      platform: process.platform,
      read: (f: ToRead): Effect.Effect<Read> =>
        Effect.gen(function* () {
          if (gate !== undefined) yield* Deferred.await(gate);
          if (!ready) return { _tag: "later" } as const;
          read.push(path.basename(f.file));
          const text = fs.readFileSync(f.file, "utf8");
          if (text.startsWith("broken")) return { _tag: "unreadable" } as const;
          const [site, id] = text.replace(" inside", "").trim().split("/");
          return {
            _tag: "read",
            kind: f.kind,
            // One with subtitles inside says so.
            holds: { arrived: {}, ...(text.includes("inside") && { subtitles: [{ index: 2 }] }) },
            catalog: {},
            ...(id === undefined ? {} : { item: { site: site!, id, link: "" } }),
          } satisfies Read;
        }),
      library: {
        foundMoved: (left, came = []) =>
          Effect.sync(
            () => void told.push(...[...left, ...came.map((c) => c.item)].map((i) => i.id)),
          ),
        foundSays: (id, texts) =>
          Effect.sync(() => {
            says.delete(id);
            for (const t of texts) says.set(id, t.lines.map((l) => l.text).join(" "));
          }),
      },
      readText: (a) =>
        Effect.gen(function* () {
          asked.push(path.basename(a.file));
          if (textGate !== undefined) yield* Deferred.await(textGate);
          if (away) return yield* Effect.fail(new Offline({ path: a.file }));
          const says = a.beside.map((b) => fs.readFileSync(b.file, "utf8"));
          return {
            _tag: "texts" as const,
            texts: (a.inside && says.length === 0 ? ["words inside"] : says).map((text) => ({
              source: "file" as const,
              inSpokenLanguage: false,
              madeBy: {},
              lines: [{ at: 0, end: 1, text }],
            })),
          };
        }),
      told: () => Effect.void,
    });
  // Each write has a time of its own: a file is told changed by its size and
  // time, and two writes in a row can fall into one tick of a disk's clock.
  let written = Date.now() - 86_400_000;
  const put = (name: string, text: string) => {
    const file = path.join(top, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    written += 1000;
    fs.utimesSync(file, new Date(written), new Date(written));
    return file;
  };
  const rows = Effect.map(
    db.sql<{ path: string; item: string | null; beside: string; gone: number }>`
      SELECT path, item_site || '/' || item_id AS item, beside, not_found IS NOT NULL AS gone
      FROM library_found ORDER BY path`,
    (rs) =>
      Object.fromEntries(
        rs.map((r) => [
          r.path.replaceAll("\\", "/"),
          r.gone === 1 ? "not found" : r.item?.startsWith("folder/") ? "its own" : r.item,
        ]),
      ),
  );
  return {
    top,
    root,
    db,
    put,
    rows,
    read,
    told,
    fails,
    make,
    says,
    asked,
    setTextGate: (g: Deferred.Deferred<void> | undefined) => void (textGate = g),
    setGate: (g: Deferred.Deferred<void> | undefined) => void (gate = g),
    setReady: (yes: boolean) => void (ready = yes),
    setAway: (yes: boolean) => void (away = yes),
  };
});

it.effect(
  "a folder is read as it is added, and a Sync then reads only what is new or changed, follows a renamed file, and marks one that is gone, never one in a part it couldn't read",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.put("Talk.mp4", "tube/1");
      h.put("Talk.en.srt", "words");
      h.put("Shows/One.mkv", "tube/2");
      h.put("Shows/Broken.mkv", "broken");
      h.put("Music/Song.mp3", "no link");
      h.put("notes.txt", "x");
      h.put(".hidden/Secret.mp4", "tube/3");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      expect(yield* h.rows).toEqual({
        "Talk.mp4": "tube/1",
        "Shows/One.mkv": "tube/2",
        "Shows/Broken.mkv": "its own",
        "Music/Song.mp3": "its own",
      });
      expect(yield* own.folder(added.folder)).toMatchObject({
        path: h.top,
        state: "idle",
        files: 4,
        toRead: 0,
        counts: { seen: 4, new: 4, changed: 0, gone: 0 },
        trouble: undefined,
      });

      h.read.length = 0;
      fs.renameSync(path.join(h.top, "Talk.mp4"), path.join(h.top, "Shows", "Talk again.mp4"));
      fs.rmSync(path.join(h.top, "Music"), { recursive: true });
      h.put("Shows/Broken.mkv", "tube/4 whole");
      h.put("New.webm", "tube/5");
      h.told.length = 0;
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(h.read.toSorted()).toEqual(["Broken.mkv", "New.webm"]);
      // What shows a thing hears of the one renamed and the one gone.
      expect(h.told).toEqual(expect.arrayContaining(["1", expect.stringMatching(/^f/)]));
      expect(yield* h.rows).toMatchObject({
        "Shows/Talk again.mp4": "tube/1",
        "Shows/Broken.mkv": "tube/4 whole",
        "New.webm": "tube/5",
        "Music/Song.mp3": "not found",
      });
      expect(yield* own.folder(added.folder)).toMatchObject({
        counts: { seen: 4, new: 1, gone: 1 },
        notFound: 1,
      });

      h.fails.set(path.join(h.top, "Shows"), Object.assign(new Error("no"), { code: "EACCES" }));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect((yield* h.rows)["Shows/One.mkv"]).toBe("tube/2");
      expect(yield* own.folder(added.folder)).toMatchObject({
        trouble: { code: "parts_unseen", unread: ["Shows"] },
      });
      yield* own.act(added.folder, "forgetNotFound");
      expect((yield* own.folder(added.folder))?.files).toBe(4);

      // Renamed by its case alone, which a case-blind drive answers for by both names.
      h.fails.clear();
      fs.renameSync(path.join(h.top, "New.webm"), path.join(h.top, "new.webm"));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* h.rows).toMatchObject({ "new.webm": "tube/5" });
      expect(yield* own.folder(added.folder)).toMatchObject({ files: 4, notFound: 0 });

      // One that is a thing by itself is named by its file, so its new name is read.
      h.put("Song.mp3", "no link");
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      h.read.length = 0;
      fs.renameSync(path.join(h.top, "Song.mp3"), path.join(h.top, "Tune.mp3"));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(h.read).toEqual(["Tune.mp3"]);
    }),
);

it.effect(
  "a file whose drive leaves as it is read is read once the drive is back, and never taken for one that can't be read; a folder that can't be read says so and is tried again by Sync, and a file that couldn't be, by Read again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = h.put("One.mp4", "broken by the drive");
      const own = yield* h.make();
      const gate = yield* Deferred.make<void>();
      h.setGate(gate);
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      while ((yield* own.folder(added.folder))?.looking !== false) yield* Effect.yieldNow;
      h.fails.set(file, new Offline({ path: file }));
      h.setReady(false); // nor can FFmpeg say anything of it then
      yield* Deferred.succeed(gate, undefined);
      yield* own.settled;
      expect(yield* own.folder(added.folder)).toMatchObject({
        state: "idle",
        toRead: 1,
        unreadable: 0,
        trouble: { code: "drive_away" },
      });
      h.setReady(true);
      h.fails.clear();
      h.fails.set(h.top, Object.assign(new Error("no"), { code: "EACCES" }));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* own.folder(added.folder)).toMatchObject({
        state: "idle",
        trouble: { code: "failed" },
      });
      h.fails.clear();
      fs.writeFileSync(file, "tube/1");
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* h.rows).toEqual({ "One.mp4": "tube/1" });

      // One that couldn't be read is read again when asked, with what it says.
      const broken = h.put("Two.mp4", "broken");
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* own.folder(added.folder)).toMatchObject({ unreadable: 1 });
      h.fails.set(h.top, new Offline({ path: h.top }));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      h.fails.clear();
      expect((yield* own.folder(added.folder))?.trouble).toEqual({ code: "drive_away" });
      fs.writeFileSync(broken, "tube/2 inside");
      yield* own.act(added.folder, "readAgain");
      yield* own.settled;
      expect(yield* h.rows).toMatchObject({ "Two.mp4": "tube/2" });
      expect((yield* own.folder(added.folder))?.trouble).toBeUndefined();
      expect([...h.says.values()]).toEqual(["words inside"]);
    }),
);

it.effect(
  "what files say by their own subtitles is read behind the sync, which no Sync waits for, and again only once they change or the drive they were on is back; a folder stopped then or taken out has no more read",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.put("One.mp4", "tube/1");
      h.put("One.srt", "one says this");
      h.put("One.forced.srt", "a sign");
      h.put("Two.mp4", "tube/2");
      h.put("Two.srt", "two says that");
      h.put("Silent.mp4", "tube/3");
      const own = yield* h.make();
      const gate = yield* Deferred.make<void>();
      h.setTextGate(gate);
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      const folder = own.folder(added.folder);
      while ((yield* folder)?.state !== "idle" || h.asked.length === 0) yield* Effect.yieldNow;
      // Its things show, and a Sync finds a new one, while the first is being read.
      expect(yield* folder).toMatchObject({ files: 3, toRead: 0, subtitlesToRead: 2 });
      expect(h.told.toSorted()).toEqual(["1", "2", "3"]);
      h.put("Three.mp4", "tube/4");
      yield* own.act(added.folder, "sync");
      while ((yield* folder)?.files !== 4 || (yield* folder)?.state !== "idle")
        yield* Effect.yieldNow;
      expect(h.asked).toHaveLength(1);
      h.setTextGate(undefined);
      yield* Deferred.succeed(gate, undefined);
      yield* own.settled;
      expect([...h.says.values()].toSorted()).toEqual(["one says this", "two says that"]);
      expect(yield* folder).toMatchObject({ subtitlesToRead: 0 });

      // Only the one whose subtitles changed is read again; one whose subtitles went says nothing.
      h.asked.length = 0;
      h.put("One.srt", "one says something longer");
      fs.rmSync(path.join(h.top, "Two.srt"));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect([...h.says.values()]).toEqual(["one says something longer"]);
      expect(h.asked).not.toContain("Silent.mp4");

      // Subtitles that can't be seen for once keep what they said.
      h.fails.set(path.join(h.top, "One.srt"), Object.assign(new Error("no"), { code: "EACCES" }));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect([...h.says.values()]).toEqual(["one says something longer"]);
      h.fails.clear();

      // One whose drive leaves is read as the drive comes back.
      h.put("One.srt", "one from a drive");
      h.setAway(true);
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* folder).toMatchObject({ state: "idle", subtitlesToRead: 1 });
      expect(own.waitsForDrive()).toBe(true);
      h.setAway(false);
      yield* own.drivesMoved;
      yield* own.settled;
      expect([...h.says.values()]).toEqual(["one from a drive"]);

      // Stopped once the sync itself is over, it reads no more until Sync.
      h.put("One.srt", "one after a stop");
      const stopped = yield* Deferred.make<void>();
      h.setTextGate(stopped);
      h.asked.length = 0;
      yield* own.act(added.folder, "sync");
      while (h.asked.length === 0 || (yield* folder)?.state !== "idle") yield* Effect.yieldNow;
      expect(yield* own.act(added.folder, "stopSync")).toBe(true);
      h.setTextGate(undefined);
      yield* own.settled;
      expect(yield* folder).toMatchObject({ state: "stopped", subtitlesToRead: 1 });
      expect(h.asked).toHaveLength(1);
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect([...h.says.values()]).toEqual(["one after a stop"]);
      // The sync before had come to its end, so this one counts for itself.
      expect((yield* folder)?.counts).toMatchObject({ changed: 0 });

      // Taken out in the middle of a read, it leaves whole.
      h.put("One.srt", "one more");
      const second = yield* Deferred.make<void>();
      h.setTextGate(second);
      h.asked.length = 0;
      yield* own.act(added.folder, "sync");
      while (h.asked.length === 0) yield* Effect.yieldNow;
      yield* own.act(added.folder, "remove");
      yield* own.settled;
      expect(yield* own.folders).toEqual([]);
      expect([...h.says.values()]).not.toContain("one more");
    }),
);

it.each([
  ["https://www.youtube.com/watch?v=abcdefghijk", true, "youtube"],
  ["https://clips.example/v/7", false, "clips.example"],
  // A comment on a song often names the label's site.
  ["https://clips.example/v/7", true, undefined],
  ["https://clips.example", false, undefined],
] as const)(
  "the link %s in a file's tags, in a comment alone: %s, names a thing of %s",
  (link, fromComment, site) => {
    const { recognize } = siteRules({ fixture: false });
    expect(itemOfTag(recognize, link, fromComment)?.site).toBe(site);
  },
);

it.effect(
  "a look at a thing's files says which are gone and marks them, and once one is back, that it is there, but nothing of one that can't be asked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = h.put("One.mp4", "tube/1");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const look = (dry = false) =>
        Effect.map(own.lookAgain({ site: "tube", id: "1" }, dry), (gone) => gone.size);
      expect(yield* look()).toBe(0);
      h.fails.set(file, new Offline({ path: file }));
      expect(yield* look()).toBe(0);
      h.fails.clear();
      fs.rmSync(file);
      expect(yield* look(true)).toBe(1);
      expect(yield* h.rows).toEqual({ "One.mp4": "tube/1" });
      expect(yield* look()).toBe(1);
      expect(yield* h.rows).toEqual({ "One.mp4": "not found" });
      h.put("One.mp4", "tube/1");
      expect(yield* look()).toBe(0);
      expect(yield* h.rows).toEqual({ "One.mp4": "tube/1" });
    }),
);

it.effect(
  "a folder whose drive leaves in the middle of a Sync, or that isn't there, keeps every file it had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.put("a/One.mp4", "tube/1");
      h.put("b/Two.mp4", "tube/2");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const had = yield* h.rows;
      h.fails.set(path.join(h.top, "a"), new Offline({ path: h.top }));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* h.rows).toEqual(had);
      expect((yield* own.folder(added.folder))?.trouble).toEqual({ code: "drive_away" });
      h.fails.clear();
      fs.renameSync(h.top, `${h.top} moved`);
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* h.rows).toEqual(had);
      expect((yield* own.folder(added.folder))?.trouble).toEqual({ code: "not_there" });
    }),
);

it.effect(
  "a sync that is stopped, or that a restart cuts short, goes on with what is left and reads no file twice",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (let i = 0; i < 40; i++) h.put(`${i}.mp4`, `tube/${i}`);
      const own = yield* h.make();
      const gate = yield* Deferred.make<void>();
      h.setGate(gate);
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      while ((yield* own.folder(added.folder))?.looking !== false) yield* Effect.yieldNow;
      yield* own.act(added.folder, "stopSync");
      expect((yield* own.folder(added.folder))?.state).toBe("stopped");
      h.setGate(undefined);
      // A restart starts nothing the person stopped.
      const after = yield* h.make();
      yield* after.goOn;
      yield* after.settled;
      expect(h.read).toEqual([]);
      h.setReady(false);
      // Gone since the sync that saw it was stopped.
      fs.rmSync(path.join(h.top, "0.mp4"));
      yield* after.act(added.folder, "sync");
      yield* after.settled;
      expect(yield* after.folder(added.folder)).toMatchObject({
        state: "syncing",
        files: 40,
        toRead: 39,
        notFound: 1,
      });
      h.setReady(true);
      yield* (yield* h.make()).goOn;
      const last = yield* h.make();
      yield* last.goOn;
      yield* last.settled;
      expect(yield* last.folder(added.folder)).toMatchObject({
        state: "idle",
        toRead: 0,
        counts: { seen: 39, new: 40, gone: 1 },
      });
    }),
);

it.effect(
  "a folder is refused when it is listed already or lies in or around a listed one, and leaves with its records alone, its files as they were",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = h.put("in/One.mp4", "tube/1");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      const folder = added.folder;
      expect(yield* own.add(h.top)).toEqual({ _tag: "listed", folder });
      expect(yield* own.add(path.join(h.top, "in"))).toEqual({ _tag: "inside", folder });
      expect(yield* own.add(h.root)).toEqual({ _tag: "holds", folder });
      expect(yield* own.add(path.join(h.root, "none"))).toEqual({ _tag: "unreadable" });
      yield* own.settled;
      yield* own.act(folder, "remove");
      expect(yield* own.folders).toEqual([]);
      yield* own.settled;
      expect(yield* h.rows).toEqual({});
      expect(fs.readFileSync(file, "utf8")).toBe("tube/1");
    }),
);

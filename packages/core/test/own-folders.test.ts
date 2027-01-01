// A person's own folders (own-folders.ts) on real files in a temporary
// folder.  What reads a file is the test's own: it takes the thing from the
// file's text, `<site>/<id>`, as the real one does from its tags.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect } from "effect";
import { TestClock } from "effect/testing";
import { tempFolder } from "@arroxy/dev/temp";
import { openDatabase } from "../src/db.ts";
import { Offline } from "../src/files.ts";
import { makeHost, type Mount } from "../src/host.ts";
import { itemOfTag, makeOwnFolders, type Read, type ToRead } from "../src/own-folders.ts";
import { siteRules } from "../src/sites.ts";

// `mounts`: the drives there are, as the test says; this computer's own else.
const setupOn = (mounts?: ReadonlyArray<Mount>) =>
  Effect.gen(function* () {
    const root = fs.realpathSync(tempFolder("own-folders"));
    const top = path.join(root, "Movies");
    fs.mkdirSync(top);
    fs.mkdirSync(path.join(root, "data"));
    const db = yield* openDatabase(path.join(root, "data"), 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const real = makeHost(() => Effect.void, undefined, {
      home: root,
      own: [{ at: path.join(root, "data") }],
      ...(mounts === undefined
        ? {}
        : { mounts: Effect.sync(() => [...mounts]), fsId: () => Effect.succeed(undefined) }),
    });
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
        entries: failing((dir: string) => {
          listed.push(dir);
          return real.files.entries(dir);
        }),
        stat: failing(real.files.stat),
      },
    };
    const listed: Array<string> = []; // the folders whose names were asked for
    const read: Array<string> = [];
    const made = new Set<string>(); // the found files Arroxy made a text of
    const making = new Set<string>(); // and those it is making one of
    const others: Array<string> = []; // those another recording took the place of
    const told: Array<string> = []; // the things whose files came, moved or went
    let gate: Deferred.Deferred<void> | undefined;
    // What each found file says, by the words of the files beside it.
    const says = new Map<string, string>();
    const asked: Array<string> = []; // the files whose subtitles were asked for
    let textGate: Deferred.Deferred<void> | undefined;
    let away = false; // the drive of the subtitles
    let ready = true;
    let deaf = false; // no file's sound can be read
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
              holds: {
                arrived: lasts(text),
                ...(text.includes("inside") && { subtitles: [{ index: 2 }] }),
              },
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
          foundOther: (id) => Effect.sync(() => void others.push(id)),
          foundLeaving: () => Effect.void,
          forgets: (ids) =>
            Effect.succeed({ texts: ids.filter((i) => made.has(i)).length, chats: 0 }),
          foundHolds: (ids) =>
            Effect.succeed({
              words: new Set(ids.filter((i) => made.has(i))),
              work: new Set(ids.filter((i) => making.has(i))),
            }),
        },
        soundOf: (file) =>
          Effect.suspend(() =>
            deaf
              ? Effect.fail(new Error("no sound"))
              : Effect.succeed(fs.readFileSync(file, "utf8").split(" sound ")[1]),
          ),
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
        besideMoved: () => Effect.void,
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
      listed,
      read,
      made,
      making,
      others,
      told,
      fails,
      make,
      says,
      asked,
      setTextGate: (g: Deferred.Deferred<void> | undefined) => void (textGate = g),
      setGate: (g: Deferred.Deferred<void> | undefined) => void (gate = g),
      setReady: (yes: boolean) => void (ready = yes),
      setDeaf: (yes: boolean) => void (deaf = yes),
      setAway: (yes: boolean) => void (away = yes),
    };
  });
const setup = setupOn();
// A file's path as a record in no folder has it, in `rows`.
const within = (file: string) => path.relative(path.parse(file).root, file).replaceAll("\\", "/");
// How long a file of the test's own says it lasts, in seconds.
const lasts = (text: string) => {
  const [, duration] = / lasts ([\d.]+)/.exec(text) ?? [];
  return duration === undefined ? {} : { duration: Number(duration) };
};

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
      h.others.length = 0;
      fs.renameSync(path.join(h.top, "Song.mp3"), path.join(h.top, "Tune.mp3"));
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(h.read).toEqual(["Tune.mp3"]);
      // It is the same recording still, though nobody knows its length.
      expect(h.others).toEqual([]);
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
      expect(yield* own.add(path.join(h.root, "none"))).toEqual({ _tag: "absent" });
      yield* own.settled;
      yield* own.act(folder, "remove");
      expect(yield* own.folders).toEqual([]);
      yield* own.settled;
      expect(yield* h.rows).toEqual({});
      expect(fs.readFileSync(file, "utf8")).toBe("tube/1");
    }),
);

it.effect(
  "a file opened by itself is one record, wherever it is moved to and whichever folder of the person's it lies in, and outlives that folder's removal",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = h.put("Talk.mp4", "tube/1");
      h.put("Talk.en.srt", "words");
      h.put("Other.mp4", "tube/2");
      const own = yield* h.make();
      const opened = yield* own.open(file);
      if (opened._tag !== "opened") return yield* Effect.die(opened);
      const id = opened.id!;
      expect(yield* own.open(file)).toEqual(opened);
      yield* own.settled;
      expect(h.says.get(id)).toBe("words");
      expect(yield* h.rows).toMatchObject({
        [within(file)]: "tube/1",
      });

      const moved = path.join(h.root, "Moved.mp4");
      fs.renameSync(file, moved);
      expect((yield* own.look(id))?.state).toBe("not_found");
      expect(yield* own.open(moved)).toEqual(opened);
      fs.renameSync(moved, file);

      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      expect((yield* own.folder(added.folder))?.files).toBe(2);
      expect(yield* own.open(file)).toEqual(opened);

      // Renamed there before a sync saw it, and moved to another folder of theirs.
      fs.renameSync(file, path.join(h.top, "New.mp4"));
      expect(yield* own.open(path.join(h.top, "New.mp4"))).toEqual(opened);
      expect((yield* own.folder(added.folder))?.files).toBe(2);
      const other = path.join(h.root, "Shows");
      fs.mkdirSync(other);
      const second = yield* own.add(other);
      if (second._tag !== "added") return yield* Effect.die(second);
      yield* own.settled;
      fs.renameSync(path.join(h.top, "New.mp4"), path.join(other, "New.mp4"));
      yield* own.act(second.folder, "sync");
      yield* own.settled;
      expect(yield* own.look(id)).toMatchObject({ path: path.join(other, "New.mp4") });
      fs.renameSync(path.join(other, "New.mp4"), file);
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* own.look(id)).toMatchObject({ path: file, state: "present" });

      h.made.add(id);
      expect(yield* own.forgets(added.folder, "remove")).toEqual({ texts: 0, chats: 0 });
      yield* own.act(added.folder, "remove");
      yield* own.settled;
      expect(Object.values(yield* h.rows)).toEqual(["tube/1"]);
      expect(yield* own.look(id)).toMatchObject({ path: file, state: "present" });

      expect(yield* own.takeOut(id, true)).toEqual({ texts: 1, chats: 0 });
      yield* own.takeOut(id);
      expect(yield* h.rows).toEqual({});
    }).pipe(Effect.scoped),
);

it.effect(
  "a record goes with its file where another takes its name: a recording renamed before a new one is saved under its old name, files that change names in a ring, and one opened by itself",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const at = (name: string) => path.join(h.top, name);
      const idOf = (name: string) =>
        Effect.map(
          h.db.sql<{ id: string }>`SELECT id FROM library_found WHERE path LIKE ${`%${name}`}
            AND not_found IS NULL`,
          (rs) => rs.map((r) => r.id),
        );
      // As one whose text was made from its sound.
      const heard = (id: string, sound: string) =>
        Effect.andThen(
          Effect.sync(() => void h.made.add(id)),
          h.db.sql`UPDATE library_found SET sound = ${sound} WHERE id = ${id}`,
        );
      for (const n of [1, 2, 3]) h.put(`Show/E0${n}.mp4`, `tube/${n} sound ${n}`);
      h.put("Lecture.mp4", "a lecture sound monday");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const [lecture, one, two, three] = [
        ...(yield* idOf("Lecture.mp4")),
        ...(yield* idOf("E01.mp4")),
        ...(yield* idOf("E02.mp4")),
        ...(yield* idOf("E03.mp4")),
      ] as [string, string, string, string];
      yield* heard(lecture, "monday");
      yield* heard(one, "1");
      yield* heard(two, "2");
      yield* heard(three, "3");

      fs.renameSync(at("Lecture.mp4"), at("Lecture old.mp4"));
      h.put("Lecture.mp4", "a lecture sound tuesday");
      // The last goes, each other takes the next one's name, and a new one comes first.
      fs.rmSync(at("Show/E03.mp4"));
      fs.renameSync(at("Show/E02.mp4"), at("Show/E03.mp4"));
      fs.renameSync(at("Show/E01.mp4"), at("Show/E02.mp4"));
      h.put("Show/E01.mp4", "tube/0 sound 0");
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* idOf("Lecture old.mp4")).toEqual([lecture]);
      expect(yield* idOf("E02.mp4")).toEqual([one]);
      expect(yield* idOf("E03.mp4")).toEqual([two]);
      const [tuesday] = yield* idOf("Lecture.mp4");
      expect([lecture, one, two, three]).not.toContain(tuesday);
      expect(h.others).toEqual([]);

      // By itself, in no folder: the two change names.
      const alone = (name: string, sound: string) =>
        Effect.gen(function* () {
          const opened = yield* own.open(h.put(path.join("..", name), `tape sound ${sound}`));
          if (opened._tag !== "opened") return yield* Effect.die(opened);
          yield* heard(opened.id!, sound);
          return opened.id!;
        });
      const a = yield* alone("A.mp4", "a");
      const b = yield* alone("B.mp4", "b");
      const beside = (name: string) => path.join(h.root, name);
      fs.renameSync(beside("A.mp4"), beside("C.mp4"));
      fs.renameSync(beside("B.mp4"), beside("A.mp4"));
      fs.renameSync(beside("C.mp4"), beside("B.mp4"));
      expect((yield* own.look(a))?.path).toBe(beside("B.mp4"));
      expect(yield* own.open(beside("A.mp4"))).toEqual({ _tag: "opened", id: b });
      // Its own went elsewhere, and is known there.
      fs.mkdirSync(beside("Kept"));
      fs.renameSync(beside("A.mp4"), beside("Kept/A.mp4"));
      h.put("../A.mp4", "tape sound c");
      expect((yield* own.look(b))?.state).toBe("not_found");
      expect(yield* own.open(beside("Kept/A.mp4"))).toEqual({ _tag: "opened", id: b });
      // One they opened stays under Your files where another they opened takes its name.
      fs.renameSync(beside("B.mp4"), beside("Kept/A.mp4"));
      expect(yield* own.open(beside("Kept/A.mp4"))).toEqual({ _tag: "opened", id: a });
      expect((yield* own.look(b))?.state).toBe("not_found");
      expect(h.others).toEqual([]);
    }).pipe(Effect.scoped),
);

it.effect(
  "new tags in a file, and its recording encoded again, keep the words made of it, and another recording under its name gets a record of its own, whether or not its sound was ever heard",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = h.put("Talk.mp4", "tube/1 sound a");
      const own = yield* h.make();
      const open = Effect.gen(function* () {
        const opened = yield* own.open(file);
        if (opened._tag !== "opened") return yield* Effect.die(opened);
        return opened.id!;
      });
      const id = yield* open;
      h.made.add(id);
      yield* h.db.sql`UPDATE library_found SET sound = 'a'`;
      h.put("Talk.mp4", "tube/1x sound a");
      yield* own.look(id);
      // Smaller, each time read once while it was still being written.
      for (const [length, sound] of [
        [60, "a"],
        [60.4, "a2"],
        [60.1, "a3"],
      ] as const) {
        h.put("Talk.mp4", "broken");
        yield* own.look(id);
        h.put("Talk.mp4", `tube/1 lasts ${length} sound ${sound}`);
        expect((yield* own.look(id))?.state).toBe("present");
      }
      // A trimmed one is another, told once it can be read, though it was seen before.
      h.put("Talk.mp4", "tube/1 lasts 50 sound trimmed");
      h.setReady(false);
      yield* own.look(id);
      h.setReady(true);
      expect((yield* own.look(id))?.state).toBe("not_found");
      const trimmed = yield* open;
      expect(trimmed).not.toBe(id);

      // With no sound noted, as where only its subtitles were translated.
      h.made.add(trimmed);
      // The one before it is put back, and goes again.
      h.put("Talk.mp4", "tube/1 lasts 60.1 sound a3");
      expect(yield* open).toBe(id);
      h.put("Talk.mp4", "tube/1 lasts 50.3 sound smaller");
      expect(yield* open).toBe(trimmed);
      h.put("Talk.mp4", "tube/1 lasts 70 sound b");
      const third = yield* open;
      expect(third).not.toBe(trimmed);
      h.made.add(third);
      h.put("Talk.mp4", "tube/1 sound of no known length");
      const last = yield* open;
      expect(last).not.toBe(third);

      // One in a folder too, by its Sync.
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      h.made.add(last);
      h.put("Talk.mp4", "tube/2 lasts 80 sound c");
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect((yield* h.rows)["Talk.mp4"]).toMatch("tube/2");
      for (const kept of [id, trimmed, third, last])
        expect((yield* own.look(kept))?.state).toBe("not_found");
      expect(h.others).toEqual([]);
    }).pipe(Effect.scoped),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["another folder of theirs", "../Shows/Talk.mp4"],
  ["a part of its folder that couldn't be read", "Locked/Talk.mp4"],
  ["a place in no folder of theirs, where it is opened", "../Elsewhere.mp4"],
] as const)(
  "the words of a file stay while it is nowhere to be found and a new recording has its name, and are its own again once it turns up in %s",
  ([, to]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const locked = path.join(h.top, "Locked");
      const shows = path.join(h.root, "Shows");
      for (const dir of [locked, shows]) fs.mkdirSync(dir);
      const file = h.put("Talk.mp4", "a talk lasts 60 sound a");
      h.put("Draft.mp4", "a draft lasts 90 sound c");
      const own = yield* h.make();
      const [first, second] = [yield* own.add(h.top), yield* own.add(shows)];
      if (first._tag !== "added" || second._tag !== "added") return yield* Effect.die(second);
      yield* own.settled;
      const opened = yield* own.open(file);
      if (opened._tag !== "opened") return yield* Effect.die(opened);
      const id = opened.id!;
      h.made.add(id);
      const sync = (folder: string) => Effect.andThen(own.act(folder, "sync"), own.settled);

      const there = path.join(h.top, to);
      fs.renameSync(file, there);
      // First a new recording, then one that has a record with words of its own.
      h.put("Talk.mp4", "a new talk lasts 70 sound b");
      h.fails.set(locked, Object.assign(new Error("no"), { code: "EACCES" }));
      yield* sync(first.folder);
      expect(yield* own.look(id)).toMatchObject({ state: "not_found", path: file });
      expect(yield* own.fileAt(id)).toMatchObject({ path: file });
      expect((yield* own.folder(first.folder))?.notFound).toBe(1);
      const others = yield* h.db.sql<{
        id: string;
      }>`SELECT id FROM library_found WHERE id <> ${id}`;
      for (const r of others) h.made.add(r.id);
      fs.renameSync(path.join(h.top, "Draft.mp4"), file);
      yield* sync(first.folder);

      h.fails.clear();
      if (to.startsWith("../E")) expect(yield* own.open(there)).toEqual({ _tag: "opened", id });
      yield* sync(second.folder);
      yield* sync(first.folder);
      expect(yield* own.look(id)).toMatchObject({ path: there, state: "present" });
      // Nor is any of the others lost: the new talk's own file is gone for good.
      const left = yield* h.db.sql<{
        id: string;
      }>`SELECT id FROM library_found WHERE not_found IS NULL`;
      expect(left).toHaveLength(2);
      for (const { id: other } of others) expect(yield* own.look(other)).toBeDefined();
    }).pipe(Effect.scoped),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  // Of no known length, so only its size and time tell it.
  ["put back as a copy, with an ID of its own", "a talk", "a talk", "Talk.mp4", true],
  ["written back into the file there", "a talk sound a", "a talk sound a", "Talk.mp4", false],
  ["put back with new tags", "a talk sound a", "tagged sound a", "Talk.mp4", true],
  ["put back with its name in capitals", "a talk sound a", "a talk sound a", "TALK.mp4", true],
  ["renamed and given new tags", "a talk sound a", "tagged sound a", "Anna.mp4", false],
] as const)(
  "the words of a file whose name a new recording took are its own again at the next Sync once it is %s, and the other's stay the other's",
  ([, text, later, to, copy]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = h.put("Talk.mp4", text);
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const known = Effect.map(
        h.db.sql<{ id: string; path: string }>`
          SELECT id, path FROM library_found WHERE not_found IS NULL`,
        (rs) => new Map(rs.map((r) => [r.path, r.id])),
      );
      const sync = Effect.andThen(own.act(added.folder, "sync"), own.settled);
      const id = (yield* known).get("Talk.mp4")!;
      h.made.add(id);
      if (text.includes("sound")) yield* h.db.sql`UPDATE library_found SET sound = 'a'`;
      const { mtime } = fs.statSync(file);

      const there = path.join(h.top, to);
      if (to !== "Anna.mp4") {
        h.put("Talk.mp4", "a new talk sound b");
        yield* sync;
        const other = (yield* known).get("Talk.mp4")!;
        expect(other).not.toBe(id);
        if (copy) h.made.add(other);
        if (copy) fs.rmSync(file);
      } else fs.renameSync(file, there);
      h.put(to, later);
      if (later === text) fs.utimesSync(there, mtime, mtime);
      // Another is saved under its old name before any Sync sees it gone from there.
      if (to === "Anna.mp4") h.put("Talk.mp4", "a new talk sound b");
      yield* sync;
      const now = yield* known;
      expect(now.get(to)).toBe(id);
      expect([...now.keys()]).toEqual(
        to === "Anna.mp4" ? expect.arrayContaining([to, "Talk.mp4"]) : [to],
      );
      const left = yield* h.db.sql<{ id: string }>`SELECT id FROM library_found`;
      expect(left.map((r) => r.id)).toEqual(expect.arrayContaining([...h.made]));
      expect(h.others).not.toContain(id);
    }).pipe(Effect.scoped),
);

const renumbered = { "1.mp4": "2.mp4", "2.mp4": "3.mp4", "3.mp4": "4.mp4" };
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["with words, each given the next number", "words", renumbered],
  // All as long, with no sound noted, so only their IDs tell them apart.
  [
    "with words and of one length, two of which swap names",
    "one length",
    { "1.mp4": "2.mp4", "2.mp4": "1.mp4" },
  ],
  ["opened by the person, each given the next number", "opened", renumbered],
  ["whose transcripts are being made, each given the next number", "making", renumbered],
] as const)(
  "files %s and new tags at once, go on as themselves after one Sync",
  ([, held, names]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const text = (name: string) => {
        const n = Number.parseInt(name);
        return `part ${n} lasts ${held === "one length" ? 60 : 60 + n * 10} sound ${n}`;
      };
      for (const name of ["1.mp4", "2.mp4", "3.mp4"]) h.put(name, text(name));
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const known = Effect.map(
        h.db.sql<{ id: string; path: string }>`
          SELECT id, path FROM library_found WHERE not_found IS NULL ORDER BY path`,
        (rs) => Object.fromEntries(rs.map((r) => [r.path, r.id])),
      );
      const before = yield* known;
      for (const [name, id] of Object.entries(before))
        if (held === "opened") yield* own.open(path.join(h.top, name));
        else (held === "making" ? h.making : h.made).add(id);
      if (held === "words") yield* h.db.sql`UPDATE library_found SET sound = substr(path, 1, 1)`;

      const moves = Object.entries(names);
      for (const [from] of moves)
        fs.renameSync(path.join(h.top, from), path.join(h.top, `${from}.x`));
      for (const [from, to] of moves) {
        fs.renameSync(path.join(h.top, `${from}.x`), path.join(h.top, to));
        h.put(to, `tagged ${text(from)}`);
      }
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      const moved: { readonly [name: string]: string } = names;
      expect(yield* known).toEqual(
        Object.fromEntries(Object.entries(before).map(([name, id]) => [moved[name] ?? name, id])),
      );
      expect(yield* own.folder(added.folder)).toMatchObject({
        notFound: 0,
        counts: { seen: 3, new: 0, changed: moves.length, gone: 0 },
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "words that couldn't come back to a file, as its sound couldn't be read then, do at a later Sync",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = h.put("Talk.mp4", "a talk lasts 60 sound a");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const [talk] = yield* h.db.sql<{ id: string }>`UPDATE library_found SET sound = 'a'
        RETURNING id`;
      h.made.add(talk!.id);
      fs.renameSync(file, path.join(h.top, "Anna.mp4"));
      h.put("Anna.mp4", "tagged lasts 60 sound a");
      const sync = Effect.andThen(own.act(added.folder, "sync"), own.settled);
      h.setDeaf(true);
      yield* sync;
      expect((yield* own.look(talk!.id))?.state).toBe("not_found");
      h.setDeaf(false);
      yield* sync;
      expect(yield* own.look(talk!.id)).toMatchObject({
        state: "present",
        path: path.join(h.top, "Anna.mp4"),
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "another recording that got the ID of a file that is gone, as some drives give it anew, never gets that one's words, however long it is",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = h.put("One.mp4", "part one lasts 60 sound a");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const [one] = yield* h.db.sql<{ id: string }>`UPDATE library_found SET sound = 'a'
        RETURNING id`;
      h.made.add(one!.id);
      fs.renameSync(file, path.join(h.top, "Two.mp4"));
      h.put("Two.mp4", "part two lasts 60 sound b");
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* own.look(one!.id)).toMatchObject({ state: "not_found", path: file });
      expect(yield* h.rows).toMatchObject({ "Two.mp4": "its own" });
    }).pipe(Effect.scoped),
);

it.effect("a Sync lists a folder no more often for more files in it with words that changed", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const names = Array.from({ length: 20 }, (_, n) => `Talk ${n}.mp4`);
    for (const n of names) h.put(n, `${n} sound a`);
    h.put("Talk 1.srt", "words");
    const own = yield* h.make();
    const added = yield* own.add(h.top);
    if (added._tag !== "added") return yield* Effect.die(added);
    yield* own.settled;
    for (const r of yield* h.db.sql<{ id: string }>`SELECT id FROM library_found`) h.made.add(r.id);
    for (const n of names) h.put(n, `${n} sound b`);
    h.listed.length = 0;
    yield* own.act(added.folder, "sync");
    yield* own.settled;
    expect(yield* own.folder(added.folder)).toMatchObject({ files: 40, notFound: 20 });
    expect([...h.says.values()]).toEqual(["words", "words"]);
    expect(h.listed.length).toBeLessThanOrEqual(2);
  }).pipe(Effect.scoped),
);

it.effect(
  "a folder leaves out what Arroxy keeps for itself and code that ends as a video does, and none of Arroxy's own folders is added",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.put("Recorded.ts", "G\0\0 a recording");
      h.put("Recorded.srt", "words");
      h.put("index.ts", "// Größe ".repeat(200));
      fs.writeFileSync(path.join(h.top, "old.ts"), Buffer.from("// Größe ".repeat(200), "latin1"));
      h.put("empty.ts", "");
      h.put("../data/Made.mp4", "tube/1");
      const own = yield* h.make();
      for (const at of ["data", "data/runs"]) {
        fs.mkdirSync(path.join(h.root, at), { recursive: true });
        expect(yield* own.add(path.join(h.root, at))).toEqual({ _tag: "of_arroxys" });
      }
      const added = yield* own.add(h.root);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      expect(Object.keys(yield* h.rows)).toEqual(["Movies/Recorded.ts"]);
    }),
);

it.effect(
  "a folder added while its share wasn't connected is the share's once it is, and keeps its files while the share is away again",
  () =>
    Effect.gen(function* () {
      const table: Array<Mount> = [{ point: "/", type: "apfs", source: "/dev/disk1" }];
      const h = yield* setupOn(table);
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      // The computer's drives are asked for again after a moment.
      const sync = TestClock.adjust("1 minute").pipe(
        Effect.andThen(own.act(added.folder, "sync")),
        Effect.andThen(own.settled),
      );

      table.push({ point: h.top, type: "nfs", source: "nas:/movies" });
      yield* TestClock.adjust("1 minute");
      expect(yield* own.add(h.top)).toEqual({ _tag: "listed", folder: added.folder });
      const file = h.put("One.mp4", "tube/1");
      yield* sync;
      expect(yield* h.rows).toEqual({ "One.mp4": "tube/1" });

      table.pop();
      fs.rmSync(file);
      yield* sync;
      expect(yield* h.rows).toEqual({ "One.mp4": "tube/1" });
      expect(yield* own.folder(added.folder)).toMatchObject({ driveAway: true });
    }),
);

it.effect(
  "a folder another drive is mounted over for a while keeps its files, is never listed twice, and is synced again once that drive is gone",
  () =>
    Effect.gen(function* () {
      const table: Array<Mount> = [{ point: "/", type: "apfs", source: "/dev/disk1" }];
      const h = yield* setupOn(table);
      const file = h.put("One.mp4", "tube/1");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const sync = TestClock.adjust("1 minute").pipe(
        Effect.andThen(own.act(added.folder, "sync")),
        Effect.andThen(own.settled),
      );

      table.push({ point: h.top, type: "nfs", source: "nas:/movies" });
      fs.rmSync(file);
      yield* sync;
      expect(yield* h.rows).toEqual({ "One.mp4": "tube/1" });

      table.pop();
      h.put("One.mp4", "tube/1");
      h.put("Two.mp4", "tube/2");
      yield* TestClock.adjust("1 minute");
      expect(yield* own.add(h.top)).toEqual({ _tag: "listed", folder: added.folder });
      yield* sync;
      expect(yield* h.rows).toEqual({ "One.mp4": "tube/1", "Two.mp4": "tube/2" });
      expect((yield* own.folder(added.folder))?.trouble).toBeUndefined();

      // Listed at another place meanwhile, the share's folder isn't this one too.
      const [early, elsewhere] = ["Early", "Elsewhere"].map((n) => path.join(h.root, n)) as [
        string,
        string,
      ];
      for (const dir of [early, elsewhere]) fs.mkdirSync(dir);
      const first = yield* own.add(early);
      if (first._tag !== "added") return yield* Effect.die(first);
      yield* own.settled;
      const share = { type: "nfs", source: "nas:/shows" };
      table.push({ point: elsewhere, ...share });
      yield* TestClock.adjust("1 minute");
      expect(yield* own.add(elsewhere)).toMatchObject({ _tag: "added" });
      yield* own.settled;
      table.splice(1, 1, { point: early, ...share });
      yield* TestClock.adjust("1 minute");
      yield* own.act(first.folder, "sync");
      yield* own.settled;
      expect(yield* own.folder(first.folder)).toMatchObject({
        state: "idle",
        trouble: { code: "drive_away" },
      });
    }),
);

it.effect(
  "a share mounted a moment ago in a folder of theirs is told from it: a folder in it can be added, and one added before it was there is synced as the share's",
  () =>
    Effect.gen(function* () {
      const table: Array<Mount> = [{ point: "/", type: "apfs", source: "/dev/disk1" }];
      const h = yield* setupOn(table);
      const nas = path.join(h.top, "nas");
      const early = path.join(h.root, "Early");
      for (const dir of [nas, early]) fs.mkdirSync(dir);
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      const before = yield* own.add(early);
      if (added._tag !== "added" || before._tag !== "added")
        return yield* Effect.die([added, before]);
      yield* own.settled;

      table.push({ point: nas, type: "nfs", source: "nas:/movies" });
      table.push({ point: early, type: "nfs", source: "nas:/shows" });
      const inside = path.join(early, "Drama");
      fs.mkdirSync(inside);
      expect(yield* own.add(inside)).toEqual({ _tag: "inside", folder: before.folder });
      expect(yield* own.add(nas)).toMatchObject({ _tag: "added" });
      const file = path.join(early, "One.mp4");
      fs.writeFileSync(file, "tube/1");
      yield* own.act(before.folder, "sync");
      yield* own.settled;
      table.pop();
      fs.rmSync(file);
      yield* TestClock.adjust("1 minute");
      yield* own.act(before.folder, "sync");
      yield* own.settled;
      expect(yield* h.rows).toEqual({ "One.mp4": "tube/1" });
    }),
);

it.effect("a file opened from a share mounted a moment ago is the share's, and one record", () =>
  Effect.gen(function* () {
    const table: Array<Mount> = [{ point: "/", type: "apfs", source: "/dev/disk1" }];
    const h = yield* setupOn(table);
    const file = h.put("One.mp4", "tube/1");
    const own = yield* h.make();
    yield* own.open(h.put("../Before.mp4", "tube/2"));
    table.push({ point: h.top, type: "nfs", source: "nas:/movies" });
    const opened = yield* own.open(file);
    if (opened._tag !== "opened") return yield* Effect.die(opened);
    yield* TestClock.adjust("1 minute");
    expect(yield* own.open(file)).toEqual(opened);
    table.pop();
    yield* TestClock.adjust("1 minute");
    expect(yield* own.look(opened.id!)).toMatchObject({ state: "offline" });
  }),
);

it.effect(
  "a sync keeps the documents it passes, apart from the person's videos and in no count of them, forgets one that went and none in a part it couldn't look into, and they go with their folder",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.put("Course/1 Intro.mp4", "tube/1");
      h.put("Course/1 Intro.PDF", "slides");
      h.put("Course/2 More/2 Plan.docx", "plan");
      h.put("Course/2 More/.2 Draft.pdf", "draft");
      h.put("Course/2 More/index.html", "page");
      h.put("Notes/Read me.md", "notes");
      const own = yield* h.make();
      const added = yield* own.add(h.top);
      if (added._tag !== "added") return yield* Effect.die(added);
      yield* own.settled;
      const kept = Effect.map(
        h.db.sql<{ readonly path: string; readonly size: number }>`
          SELECT path, size FROM library_beside_files ORDER BY path`,
        (rows) => rows.map((r) => [r.path.replaceAll("\\", "/"), r.size]),
      );
      expect(yield* kept).toEqual([
        ["Course/1 Intro.PDF", 6],
        ["Course/2 More/2 Plan.docx", 4],
        ["Notes/Read me.md", 5],
      ]);
      expect(yield* own.folder(added.folder)).toMatchObject({
        files: 1,
        counts: { seen: 1, new: 1 },
      });

      h.put("Course/1 Intro.PDF", "more slides");
      fs.rmSync(path.join(h.top, "Notes", "Read me.md"));
      fs.rmSync(path.join(h.top, "Course", "2 More", "2 Plan.docx"));
      h.fails.set(
        path.join(h.top, "Course", "2 More"),
        Object.assign(new Error("no"), { code: "EACCES" }),
      );
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* kept).toEqual([
        ["Course/1 Intro.PDF", 11],
        ["Course/2 More/2 Plan.docx", 4],
      ]);
      h.fails.clear();
      yield* own.act(added.folder, "sync");
      yield* own.settled;
      expect(yield* kept).toEqual([["Course/1 Intro.PDF", 11]]);

      yield* own.act(added.folder, "remove");
      yield* own.settled;
      expect(yield* kept).toEqual([]);
      expect(yield* own.folders).toEqual([]);
    }).pipe(Effect.scoped),
);

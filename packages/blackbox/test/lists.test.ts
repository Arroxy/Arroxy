// Lists over the wire (ARCHITECTURE.md, Lists): only what crosses the process, a playlist stopped at the load limit
// and then Download the rest sent as the core wrote it, with `find` by
// entry number; `wait` on a channel, and on a set, returning once entries
// its walk added after the call end; one item in two lists ending as a
// duplicate through Library's real `begin`; a walk going on across a
// daemon restart; through the front, a playlist's entries found by their
// decisions, one read with its kept task, and its add's completeness; and
// a playlist's folder and `.m3u` on disk, kept across the list's rename,
// and a show's own files.  The walk's rules
// are tested in process
// (core/test/lists.test.ts).  A daemon of its own, since a journey restarts it.

import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Scope, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

const playlist = ["p1", "p2", "p3", "p4", "p5"];
const videos = ["c1", "c2", "c3"];
const restarted = ["r1", "r2"];
const twice = "dup";
const named = ["n1", "n2"];
const episode = "e1";
const filtered = ["f1", "f2", "f3"];
const asked = ["q1", "q2", "q3", "q4", "q5"];
const paged = ["k1", "k2", "k3", "k4"];
// A channel's uploads on its Videos and its Shorts tab, newest first,
// each of its own day.
const lectures = {
  videos: [
    ["lv1", "2026-01-03"],
    ["lv2", "2026-01-02"],
    ["lv3", "2026-01-01"],
  ],
  shorts: [
    ["ls1", "2026-02-03"],
    ["ls2", "2026-02-02"],
    ["ls3", "2026-02-01"],
  ],
} as const;
// A creator's own uploads at a site whose listing is a playlist, newest
// first, as a Twitch channel's videos: each of its own day, by one uploader.
const uploads = [
  ["u1", "2026-03-03"],
  ["u2", "2026-03-02"],
  ["u3", "2026-03-01"],
] as const;
let site: fixture.Site;
let daemon: Daemon;
let data: string;

const call = (method: string, payload: unknown, client = "cli") =>
  Effect.scoped(
    Effect.flatMap(connect(data, client), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;
// An action's call, sent unread as the core wrote it.
const send = (action: Obj) => {
  const { _tag, ...payload } = action["call"];
  return call(_tag, payload);
};
const get = (ref: Obj) => call("get", { ref });
// The task's record once it satisfies `pred`, from its watch.
const until = (ref: Obj, pred: (r: Obj) => boolean) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) =>
      s.watch({ of: ref }).pipe(
        Stream.filter((e) => (e as Obj)["_tag"] === "record"),
        Stream.map((e) => (e as Obj)["record"] as Obj),
        Stream.filter(pred),
        Stream.runHead,
      ),
    ),
  ).pipe(Effect.map((o) => (o._tag === "Some" ? o.value : {}))) as Effect.Effect<Obj>;
const add = (url: string, choices: Obj = {}) =>
  Effect.map(
    call("add", {
      inputs: [{ _tag: "link", url }],
      choices: { folder: tempFolder("out"), ...choices },
    }),
    (a) => a["tasks"][0].ref as Obj,
  );
// The downloads by state, once `wait` on the ref says they settled; a done
// list's own task is none of them (calls.ts, WaitAnswer).
const settled = (ref: Obj) =>
  Effect.map(call("wait", { ref }), (w) => {
    expect(w["settled"]).toBe(true);
    return Object.fromEntries(
      (w["groups"] as ReadonlyArray<Obj>).map((g) => [g["key"]["state"], g["count"]]),
    );
  });
const files = (folder: string) => fs.readdirSync(folder).sort();

beforeAll(async () => {
  site = await fixture.start(
    [
      ...playlist,
      ...videos,
      ...restarted.map((id) => ({
        ...fixture.item(id),
        ...(id === "r1" ? { probeStalls: true, catalog: { date: "1999-01-01" } } : {}),
      })),
      twice,
      ...named,
      episode,
      ...filtered.map((id) => ({ ...fixture.item(id), probeStalls: id === "f3" })),
      ...asked,
      ...paged,
      ...uploads.map(([id, date]) => ({
        ...fixture.item(id),
        catalog: { date, uploader: "Creator" },
      })),
      ...[...lectures.videos, ...lectures.shorts].map(([id, date]) => ({
        ...fixture.item(id),
        catalog: { date },
      })),
    ].map((x) => (typeof x === "string" ? fixture.item(x) : x)),
    {
      lists: [
        {
          id: "pl",
          kind: "playlist",
          title: "Five",
          counted: true,
          entries: playlist.map((item) => ({ item })),
        },
        ...fixture.channel("ch", { videos: videos.map((item) => ({ item })) }),
        {
          id: "up",
          kind: "playlist",
          title: "Creator - All Videos sorted by Date",
          newestFirst: true,
          entries: uploads.map(([item, date]) => ({ item, date })),
        },
        // Its Videos tab lists each row's date, as a feed-like listing does;
        // its Shorts tab, as YouTube's tabs do through yt-dlp, none.
        ...fixture.channel(
          "lec",
          {
            videos: lectures.videos.map(([item, date]) => ({ item, date })),
            shorts: lectures.shorts.map(([item]) => ({ item })),
          },
          "Lectures",
        ),
        {
          id: "rs",
          kind: "playlist",
          title: "Restarted",
          entries: restarted.map((item) => ({ item })),
        },
        // A playlist whose owner renames it, its rows titled and timed.
        {
          id: "nm",
          kind: "playlist",
          title: "Named",
          entries: [
            { item: "n1", title: "First", duration: 61 },
            { item: "n2", title: "Second" },
          ],
        },
        // A show with its poster, a JPEG, so making it runs no tool.
        {
          id: "sh",
          kind: "show",
          title: "The Show",
          thumbnails: [
            {
              id: "poster",
              ext: "jpg",
              type: "image/jpeg",
              width: 96,
              height: 54,
              bytes: fixture.jpeg96,
            },
          ],
          entries: [{ item: episode }],
        },
        // One item in two of a channel's lists, each walked.
        { id: "two", kind: "channel", title: "Two", entries: [{ list: "tA" }, { list: "tB" }] },
        // f2's title its filter turns away.
        {
          id: "fl",
          kind: "playlist",
          title: "Filtered",
          entries: filtered.map((item) => ({
            item,
            title: item === "f2" ? "A trailer" : `Clip ${item}`,
          })),
        },
        // Lists whose questions are answered over the wire, their rows
        // showing title and length.
        ...[
          ["qp", asked],
          ["kp", paged],
        ].map(([id, items]) => ({
          id: id as string,
          kind: "playlist" as const,
          title: id as string,
          entries: (items as ReadonlyArray<string>).map((item) => ({
            item,
            title: item,
            duration: 1,
          })),
        })),
        ...["tA", "tB"].map((id) => ({
          id,
          kind: "tab" as const,
          tab: "videos" as const,
          title: id,
          entries: [{ item: twice }],
        })),
      ],
    },
  );
  data = tempFolder("data");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(
    call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
        // A small load limit, so a short list stops at it.
        { ref: { _tag: "setting", key: "load_limit" }, patch: { value: 3 } },
      ],
    }),
  );
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

describe("a list", () => {
  it.live(
    "stops at the load limit, Download the rest gets the rest, and find takes them by number",
    () =>
      Effect.gen(function* () {
        const folder = tempFolder("pl");
        const task = yield* add(fixture.listLink("pl"), { folder });
        expect(yield* settled(task)).toEqual({ done: 3 });
        const rec = yield* get(task);
        const kept = (rec["notices"] as ReadonlyArray<Obj>).find(
          (n) => n["code"] === "kept_first",
        )!;
        expect(kept["params"]).toEqual({ count: 3, of: 5, entryWord: "videos" });
        // General puts a list's entries in a folder named after it, beside its .m3u.
        const media = () => files(path.join(folder, "Five")).filter((f) => !f.endsWith(".m3u"));
        expect(media().length).toBe(3);
        yield* send(
          (kept["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "take_rest")!,
        );
        expect(yield* settled(task)).toEqual({ done: 5 });
        expect(media().length).toBe(5);
        // Found by their entries' numbers: the two Download the rest added.
        const found = yield* call("find", {
          of: {
            _tag: "task",
            where: { add: [rec["add"]], number: { by: "place", from: "4", to: "5" } },
          },
        });
        expect(found["total"]).toBe(2);
      }),
  );

  it.live("waited on, its channel's task returns once the entries its walk added end", () =>
    Effect.gen(function* () {
      const task = yield* add(fixture.listLink("ch"));
      // One call, made before any entry's task exists.
      expect(yield* settled(task)).toEqual({ done: videos.length });
      // A set waits the same way.
      expect(yield* settled({ _tag: "task", where: { under: [task["id"]] } })).toEqual({
        done: videos.length,
      });
    }),
  );

  it.live("an item in two of its lists has two entries, the second ending as a duplicate", () =>
    Effect.gen(function* () {
      const task = yield* add(fixture.listLink("two"));
      expect(yield* settled(task)).toEqual({ done: 2 });
      const page = yield* call("find", { of: { _tag: "task", where: { origin: [task["id"]] } } });
      const notices = (page["records"] as ReadonlyArray<Obj>).map((r) =>
        (r["notices"] as ReadonlyArray<Obj>).map((n) => n["code"]),
      );
      expect(notices.length).toBe(2);
      expect(notices.flat().filter((c) => c === "duplicate")).toEqual(["duplicate"]);
    }),
  );

  it.live(
    "downloads a playlist into its folder with its .m3u, which a re-add after a rename keeps and heals",
    () =>
      Effect.gen(function* () {
        const folder = tempFolder("nm");
        const first = yield* add(fixture.listLink("nm"), { folder });
        expect(yield* settled(first)).toEqual({ done: named.length });
        // General's list level: a folder named after the list.
        expect(files(folder)).toEqual(["Named"]);
        const media = (made: ReadonlyArray<string>, id: string) =>
          made.find((f) => f.startsWith(`Fixture ${id} [${id}]`) && !f.endsWith(".m3u"))!;
        const once = files(path.join(folder, "Named"));
        expect(once.length).toBe(named.length + 1);
        // Extended M3U (RFC 8216, 4.3.1.1 and 4.3.2.1): each entry's length
        // in seconds (-1 when the listing gave none, the classic extended
        // M3U's convention), its title and its file, from the playlist's
        // folder, in the list's order.
        const m3u = (made: ReadonlyArray<string>) =>
          [
            "#EXTM3U",
            "#EXTINF:61,First",
            media(made, "n1"),
            "#EXTINF:-1,Second",
            media(made, "n2"),
            "",
          ].join("\n");
        const playlist = path.join(folder, "Named", "Named.m3u");
        expect(fs.readFileSync(playlist, "utf8")).toBe(m3u(once));
        // The user deletes the playlist; the site's owner renames the list.
        fs.rmSync(playlist);
        site.editList("nm", { _tag: "rename", title: "Renamed" });
        const again = yield* add(fixture.listLink("nm"), { folder, duplicates: "again" });
        expect(yield* settled(again)).toEqual({ done: named.length });
        // The same folder, under the name it was first placed at.
        expect(files(folder)).toEqual(["Named"]);
        const twice_ = files(path.join(folder, "Named"));
        expect(twice_.length).toBe(2 * named.length + 1);
        // Healed where it was, listing the newest files.
        const newest = twice_.filter((f) => !once.includes(f));
        expect(fs.readFileSync(playlist, "utf8")).toBe(m3u(newest));
        // The core saw the rename: under another folder choice, the list is
        // placed anew under its new name.
        const elsewhere = tempFolder("nm-elsewhere");
        const third = yield* add(fixture.listLink("nm"), {
          folder: elsewhere,
          duplicates: "again",
        });
        expect(yield* settled(third)).toEqual({ done: named.length });
        expect(files(elsewhere)).toEqual(["Renamed"]);
      }),
  );

  // A show's own files, where Kodi and
  // Jellyfin look for them (`tvshow.nfo` and `poster.jpg` in the show's
  // folder), there once its task is done.
  it.live("downloads a show with its tvshow.nfo and poster in the show's folder", () =>
    Effect.gen(function* () {
      const folder = tempFolder("sh");
      const task = yield* add(fixture.listLink("sh"), { folder, libraryType: "shows" });
      expect(yield* settled(task)).toEqual({ done: 1 });
      expect(files(folder)).toEqual(["The Show"]);
      const show = path.join(folder, "The Show");
      expect(files(show)).toEqual(expect.arrayContaining(["poster.jpg", "tvshow.nfo"]));
      expect(Buffer.compare(fs.readFileSync(path.join(show, "poster.jpg")), fixture.jpeg96)).toBe(
        0,
      );
      const nfo = fs.readFileSync(path.join(show, "tvshow.nfo"), "utf8");
      expect(nfo).toContain("<tvshow>\n  <title>The Show</title>\n");
      expect(nfo).toMatch(/<uniqueid type="[^"]+" default="true">sh<\/uniqueid>/);
    }),
  );

  // Bug: a channel tab's entries rendered `{place}` empty under Channels,
  // the type a tab picks, since its level took only a channel's root.
  it.live(
    "names a channel's Videos and Shorts tabs' newest entries' {place} by their date numbers, both in one folder named for the channel, not its tabs",
    () =>
      Effect.gen(function* () {
        const folder = tempFolder("lec");
        for (const tab of ["videos", "shorts"]) {
          const task = yield* add(fixture.listLink(`lec-${tab}`), {
            folder,
            "names.item": "{place:03} - {title} [{id}]",
            howMany: 2,
          });
          expect(yield* settled(task)).toEqual({ done: 2 });
        }
        // The tabs' own titles are "Lectures - Videos" and "Lectures - Shorts".
        expect(fs.readdirSync(folder, { recursive: true }).toSorted()).toEqual([
          "Lectures",
          path.join("Lectures", "20260102 - Fixture lv2 [lv2].mp4"),
          path.join("Lectures", "20260103 - Fixture lv1 [lv1].mp4"),
          path.join("Lectures", "20260202 - Fixture ls2 [ls2].mp4"),
          path.join("Lectures", "20260203 - Fixture ls1 [ls1].mp4"),
        ]);
      }),
  );

  // Bug: a creator's uploads listed as a newest-first playlist, which no
  // level of Channels files under, named its entries with no place.
  it.live(
    "names a newest-first playlist's newest entries' {place} by their date numbers under Channels, in their uploader's folder as before",
    () =>
      Effect.gen(function* () {
        const folder = tempFolder("up");
        const task = yield* add(fixture.listLink("up"), {
          folder,
          libraryType: "channels",
          "names.item": "{place:03} - {title} [{id}]",
          howMany: 2,
        });
        expect(yield* settled(task)).toEqual({ done: 2 });
        expect(fs.readdirSync(folder, { recursive: true }).toSorted()).toEqual([
          "Creator",
          path.join("Creator", "20260302 - Fixture u2 [u2].mp4"),
          path.join("Creator", "20260303 - Fixture u1 [u1].mp4"),
        ]);
      }),
  );

  it.live(
    "walks on across a daemon restart, and a wait on a file it then leaves out says why",
    () =>
      Effect.gen(function* () {
        // A date filter its listing can't judge: each entry's download is in line
        // at once, and looked up in its turn.
        const task = yield* add(fixture.listLink("rs"), { "filter.date": { after: "2000-01-01" } });
        yield* Effect.promise(() => site.held("r1"));
        // The list is still going: r1's look-up holds it.
        expect((yield* get(task))["state"]["ended"]).toBeUndefined();
        const inLine = yield* call("find", {
          of: { _tag: "task", where: { origin: [task["id"]] } },
        });
        const files = inLine["records"] as ReadonlyArray<Obj>;
        expect(files.length).toBe(restarted.length);
        const r1 = files.find((r) => `${r["name"]}`.endsWith("r1"))!["ref"] as Obj;
        daemon.process.kill("SIGTERM");
        yield* Effect.promise(() => daemon.exited);
        site.release("r1");
        daemon = startDaemon(data);
        yield* Effect.promise(() => daemon.next("ready"));
        const left = yield* call("wait", { ref: r1 });
        expect(left["leftOut"]).toMatchObject({
          list: task,
          reason: { code: "filter", params: { filter: "filter.date", miss: "old" } },
        });
        expect(yield* settled(task)).toEqual({ done: restarted.length - 1 });
        // Its listing ended before the restart: the walk went on from there.
        expect(site.requests.filter((r) => r.startsWith("GET /list/rs")).length).toBe(1);
      }),
  );

  it.live(
    "finds its entries by decision, shows a kept one's task, and is complete once its tasks end",
    () =>
      Effect.gen(function* () {
        const task = yield* add(fixture.listLink("fl"), {
          "filter.title": { excludes: ["trailer"] },
        });
        // f3's look-up is held: until it says whether f3 fits, its download is in line
        // and the add is not complete, whatever its other entries have.
        yield* Effect.promise(() => site.held("f3"));
        const key = (yield* get(task))["add"] as string;
        const before = yield* get({ _tag: "add", key });
        expect(before["listTask"]).toEqual(task);
        const listed = yield* call("find", { of: { _tag: "entry", where: { add: [key] } } });
        const f3 = (listed["records"] as ReadonlyArray<Obj>).find(
          (r) => r["catalog"]["title"] === "Clip f3",
        );
        expect(f3?.["decisions"][0]["decision"]).toMatchObject({
          _tag: "kept",
          taskState: { _tag: "queued" },
        });
        expect(before["completeness"]["complete"]).toBe(false);
        site.release("f3");
        expect(yield* settled(task)).toEqual({ done: 2 });
        const entries = (where: Obj) =>
          Effect.map(
            call("find", { of: { _tag: "entry", where: { add: [key], ...where } } }),
            (p) => p["records"] as ReadonlyArray<Obj>,
          );
        const away = yield* entries({ decision: ["turned_away"] });
        expect(away.map((r) => r["catalog"]["title"])).toEqual(["A trailer"]);
        const kept = yield* entries({ decision: ["kept"] });
        expect(kept.length).toBe(2);
        // One entry by the item it leads to, with its kept task's state.
        const one = yield* get({
          _tag: "entry",
          list: kept[0]!["list"],
          at: { item: kept[0]!["leadsTo"] },
          add: key,
        });
        expect(one["decisions"][0]["decision"]["taskState"]["_tag"]).toBe("done");
        expect((yield* get({ _tag: "add", key }))["completeness"]["complete"]).toBe(true);
      }),
  );
});

describe("a list's question", () => {
  // The task's record once it waits on a person: here, its question, open.
  const asking = (task: Obj) => Effect.andThen(call("wait", { ref: task }), get(task));
  // The answer as the core composed it, its `pick` put in, sent unread
  // from `client`'s session.
  const answer = (q: Obj, pick: Obj, client: string) => {
    const c = structuredClone(q["answer"]["call"]);
    c["batch"][0]["patch"]["pick"] = { ...c["batch"][0]["patch"]["pick"], ...pick };
    const { _tag, ...payload } = c;
    return call(_tag, payload, client);
  };
  const entriesOf = (q: Obj) =>
    (q["prompts"] as ReadonlyArray<Obj>).find((p) => p["_tag"] === "entries")!;
  // The positions of the entries the question lists, as `find` pages the
  // records its prompt names.
  const shown = (q: Obj) =>
    Effect.map(call("find", { of: entriesOf(q)["listed"]["of"] }), (page) =>
      (page["records"] as ReadonlyArray<Obj>).map((e) => e["position"]),
    );

  it.live(
    "is answered from another session by position range, after List more lists the rest into the same question",
    () =>
      Effect.gen(function* () {
        const folder = tempFolder("qp");
        const added = yield* call(
          "add",
          {
            inputs: [{ _tag: "link", url: fixture.listLink("qp") }],
            choices: { folder, entries: "ask" },
          },
          "renderer",
        );
        const task = added["tasks"][0].ref as Obj;
        const first = (yield* asking(task))["state"]["question"];
        // The load limit (3 here) sizes the page.
        expect(yield* shown(first)).toEqual([1, 2, 3]);
        const looked = yield* send(
          (first["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "list_more")!,
        );
        expect([looked["results"][0]["outcome"], looked["results"][0]["skipped"]]).toEqual([
          "changed",
          [],
        ]);
        const second = (yield* until(
          task,
          (r) =>
            r["state"]["question"] !== undefined &&
            entriesOf(r["state"]["question"])["listed"]["count"] === 5,
        ))["state"]["question"];
        expect(yield* shown(second)).toEqual([1, 2, 3, 4, 5]);
        // Listing decided nothing and changed no revision: the answer read
        // before it lands, by positions it listed.
        const r1 = yield* answer(
          first,
          {
            keep: [
              { from: 1, to: 2 },
              { from: 5, to: 5 },
            ],
          },
          "cli",
        );
        expect(r1["results"][0]["outcome"]).toBe("changed");
        expect(yield* settled(task)).toEqual({ done: 3 });
        // Kept: the range's two, and the listed fifth, in the list's folder.
        const kept = files(path.join(folder, "qp")).filter((f) => !f.endsWith(".m3u"));
        expect(kept.map((f) => /\[(\w+)\]/.exec(f)?.[1])).toEqual(["q1", "q2", "q5"]);
      }),
  );

  it.live("keeps its page across a daemon restart, listing nothing again", () =>
    Effect.gen(function* () {
      const folder = tempFolder("kp");
      const task = yield* add(fixture.listLink("kp"), { folder, entries: "ask" });
      const before = (yield* asking(task))["state"]["question"];
      const listings = () => site.requests.filter((r) => r.startsWith("GET /list/kp")).length;
      const listed = listings();
      daemon.process.kill("SIGTERM");
      yield* Effect.promise(() => daemon.exited);
      daemon = startDaemon(data);
      yield* Effect.promise(() => daemon.next("ready"));
      const after = (yield* asking(task))["state"]["question"];
      // The page and the row past it, which says more is left, both kept.
      expect(yield* shown(after)).toEqual([1, 2, 3]);
      expect(entriesOf(after)["listed"]).toEqual(entriesOf(before)["listed"]);
      expect(entriesOf(after)["more"]).toBe(true);
      expect(after["opened"]).toBe(before["opened"]);
      expect(listings()).toBe(listed);
      yield* answer(after, { keep: [{ from: 1, to: 3 }] }, "cli");
      expect(yield* settled(task)).toEqual({ done: 3 });
    }),
  );
});

describe("a watch look-up", () => {
  it.live("goes with the connection that made it, which another connection sees leave", () =>
    Effect.gen(function* () {
      const window = yield* Scope.make();
      const watcher = yield* Scope.make();
      const sees = yield* Deferred.make<void>();
      const left = yield* Deferred.make<void>();
      const a = yield* connect(data, "renderer").pipe(Scope.provide(window));
      const added = (yield* a.call("add", {
        inputs: [{ _tag: "link", url: fixture.link("q1") }],
        choices: { itemOrList: "ask", "*": "ask" },
        facts: { lookUp: true, holder: "watch" },
      })) as Obj;
      const ref = added["tasks"][0].ref as Obj;
      const b = yield* connect(data, "cli").pipe(Scope.provide(watcher));
      const reading = yield* Effect.forkChild(
        b.watch({ of: ref }).pipe(
          Stream.runForEach((e) => {
            const event = e as Obj;
            return event["_tag"] === "record"
              ? Deferred.succeed(sees, undefined)
              : event["_tag"] === "left"
                ? Deferred.succeed(left, undefined)
                : Effect.void;
          }),
        ),
      );
      yield* Deferred.await(sees);
      yield* Scope.close(window, Exit.void);
      yield* Deferred.await(left);
      expect(yield* Deferred.isDone(left)).toBe(true);
      yield* Fiber.interrupt(reading);
      yield* Scope.close(watcher, Exit.void);
    }),
  );
});

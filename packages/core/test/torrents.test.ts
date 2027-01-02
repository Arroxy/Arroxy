// What a person wants of their torrents, and when each runs
// (torrents/torrents.ts), on real files and a real database, with a program of
// the test's own in place of the torrent program: it does what a test says, when
// it says so, and fails where it is asked for what `swarm.ts` rules out.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Scope, SubscriptionRef } from "effect";
import { TestClock } from "effect/testing";
import { tempFolder } from "@arroxy/dev/temp";
import { SwarmFailed, type SwarmSettings, type Way } from "@arroxy/engine/swarm";
import { Spawner } from "@arroxy/engine/values";
import { dataFolderFiles, Offline } from "../src/files.ts";
import { makePlaces } from "../src/torrents/places.ts";
import { makeProgram } from "../src/torrents/program.ts";
import { type Adding, makeTorrents, type TorrentSettings } from "../src/torrents/torrents.ts";
import { openFresh } from "./fresh.ts";
import {
  ben,
  type Call,
  hashOf,
  infoOf,
  makeFake,
  textOf,
  torrentOf,
  two,
} from "./torrents.fake.ts";

// ---- The lab.

const settingsOf: TorrentSettings = {
  downloading: 2,
  sharing: 0,
  slow: 10_000,
  rule: { _tag: "ever" },
  spare: 0,
  dht: true,
  peerExchange: true,
  connections: 100,
  uploads: 4,
};
const setup = Effect.sync(() => {
  const root = fs.realpathSync(tempFolder("torrents"));
  const at = (...p: ReadonlyArray<string>) => path.join(root, ...p);
  for (const d of ["in", "to", "trash", "data"]) fs.mkdirSync(at(d));
  const fake = makeFake();
  const world = {
    settings: settingsOf,
    way: { _tag: "any" } as Way,
    terms: false,
    free: undefined as number | undefined,
    bin: true,
    offline: undefined as string | undefined, // the folder whose drive is away
    marking: Effect.void as Effect.Effect<void>, // as a download's last files are marked
    marked: [] as Array<string>,
    crosses: false, // whether `in` and `to` are two drives for the files too
    sameDrive: false, // whether they look like one
    looked: Effect.void as Effect.Effect<void, unknown>, // once, as a file is next looked at
    renaming: Effect.void as Effect.Effect<void, unknown>, // as a folder gets another name
    landed: Effect.void as Effect.Effect<void>, // once a copy has all its names
    copying: (() => Effect.void) as (to: string) => Effect.Effect<void>, // as a file is copied
    looking: (() => Effect.void) as (folder: string) => Effect.Effect<void>, // as a folder is looked at
  };
  const between = (a: string, b: string) =>
    world.crosses && a.startsWith(at("to")) !== b.startsWith(at("to"));
  const changes: Array<string> = [];
  let trashed = 0;
  // One start of the core; `stop` ends it as a clean end does.
  const start = Effect.gen(function* () {
    const scope = yield* Scope.make();
    const made = yield* Effect.gen(function* () {
      const db = yield* openFresh(at("data"));
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const places = makePlaces({
        sql: db.sql,
        files: {
          ...dataFolderFiles,
          rename: (a, b) =>
            between(a, b)
              ? Effect.fail(Object.assign(new Error("another drive"), { code: "EXDEV" }))
              : Effect.andThen(
                  Effect.suspend(() => world.renaming),
                  dataFolderFiles.rename(a, b),
                ),
          link: (a, b) =>
            between(a, b) ? Effect.succeed("no_links" as const) : dataFolderFiles.link(a, b),
          lstat: (p) =>
            Effect.suspend(() => {
              const { looked } = world;
              world.looked = Effect.void;
              return Effect.andThen(looked, dataFolderFiles.lstat(p));
            }),
          syncNames: (names) =>
            Effect.andThen(
              dataFolderFiles.syncNames(names),
              Effect.suspend(() => world.landed),
            ),
          copyWhole: (a, b, wrote) =>
            Effect.andThen(
              Effect.suspend(() => world.copying(b)),
              dataFolderFiles.copyWhole(a, b, wrote),
            ),
        },
        trash: (file) =>
          Effect.sync(() => {
            if (!world.bin) return "no_trash" as const;
            fs.renameSync(file, at("trash", String(++trashed)));
            return "trashed" as const;
          }),
        follow: (f) => Effect.succeed(f),
        leaves: () => Effect.succeed([".cafe.parts"]),
        // A copy, which has no name of its own yet: known by what it holds.
        markDownloaded: (file) =>
          Effect.suspend(() => {
            world.marked.push(fs.readFileSync(file, "utf8"));
            return world.marking;
          }),
        barred: (folder) => Effect.sync(() => folder.startsWith(at("barred"))),
        platform: process.platform,
      });
      const swarmSettings = yield* SubscriptionRef.make({} as SwarmSettings);
      const program = yield* makeProgram({
        program: fake.program,
        tool: Effect.succeed({ name: "aria2-next", version: "1", path: "", dir: "" } as never),
        folder: at("data", "swarm"),
        way: Effect.sync(() => world.way),
        settings: {
          get: SubscriptionRef.get(swarmSettings),
          changes: SubscriptionRef.changes(swarmSettings),
        },
        app: { name: "Arroxy", version: "1" },
      });
      return yield* makeTorrents({
        sql: db.sql,
        places,
        program,
        forget: (id) =>
          Effect.provide(fake.program.forget(at("data", "swarm"), id), NodeServices.layer),
        settings: Effect.sync(() => world.settings),
        waitsForTerms: (client) => world.terms && client !== "cli",
        room: (folder) =>
          Effect.sync(() =>
            world.offline !== undefined && folder.startsWith(at(world.offline))
              ? ({ _tag: "held", state: "offline" } as const)
              : ({
                  _tag: "ready",
                  volume: !world.sameDrive && folder.startsWith(at("to")) ? "to" : "in",
                  ...(world.free === undefined ? {} : { free: world.free }),
                } as const),
          ),
        barred: (folder) =>
          Effect.suspend(() => world.looking(folder)).pipe(
            Effect.as(folder.startsWith(at("barred"))),
          ),
        markDownloaded: (files) =>
          Effect.suspend(() => {
            for (const f of files) if (!fs.existsSync(f)) fake.log.push(`BAD: ${f} isn't there`);
            world.marked.push(...files.map((f) => path.basename(f)));
            return world.marking;
          }),
        told: (id, progress) =>
          Effect.sync(() => void changes.push(progress === true ? `${id} on` : id)),
      });
    }).pipe(
      Scope.provide(scope),
      Effect.provide(Layer.merge(NodeServices.layer, Layer.succeed(Spawner, {} as never))),
    );
    return { ...made, stop: Scope.close(scope, Exit.void) };
  });
  return { at, fake, world, changes, start };
});
type Lab = Effect.Success<typeof setup>;
type Core = Effect.Success<Lab["start"]>;

// Real files take real time, which the test's clock doesn't pass.
const until = (what: string, is: () => boolean | Effect.Effect<boolean, unknown>) =>
  Effect.gen(function* () {
    for (let i = 0; i < 600; i++) {
      const now = is();
      if (typeof now === "boolean" ? now : yield* now) return;
      yield* Effect.promise(() => new Promise((done) => setTimeout(done, 3)));
    }
    return yield* Effect.die(new Error(`never: ${what}`));
  });
const quiet = Effect.promise(() => new Promise((done) => setTimeout(done, 40)));
const calling = (lab: Lab, id: string, what: Call["what"]) =>
  Effect.gen(function* () {
    yield* until(
      `${what} ${id}\n${lab.fake.log.join("\n")}`,
      () => lab.fake.calls.get(id)?.what === what,
    );
    return lab.fake.calls.get(id)!;
  });
const adding = (lab: Lab, name: string, more: Partial<Adding> = {}, files = two): Adding => ({
  given: { _tag: "file", bytes: torrentOf(name, files) },
  folder: lab.at("in"),
  ...more,
});
const finished = (lab: Lab, core: Core, name: string, more: Partial<Adding> = {}) =>
  Effect.gen(function* () {
    const { id } = yield* core.add(adding(lab, name, more));
    const call = yield* calling(lab, id, "download");
    yield* Deferred.succeed(call.end, undefined);
    yield* until("finished", () => Effect.map(core.get(id), (t) => t?.finished !== undefined));
    return id;
  });
const good = (lab: Lab) => expect(lab.fake.log.filter((l) => l.startsWith("BAD"))).toEqual([]);
const read = (...p: ReadonlyArray<string>) => fs.readFileSync(path.join(...p), "utf8");

it.effect("one is downloaded, then shared until its ratio is reached, its counts kept", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    lab.world.settings = { ...settingsOf, rule: { _tag: "back", ratio: 2, hours: 24 } };
    const { id } = yield* core.add(adding(lab, "One"));
    const down = yield* calling(lab, id, "download");
    yield* down.tell({ done: 12, received: 14, sent: 5 });
    expect(core.now(id)).toMatchObject({ _tag: "running", reading: { done: 12 } });
    yield* Deferred.succeed(down.end, undefined);
    const share = yield* calling(lab, id, "share");
    expect(yield* core.get(id)).toMatchObject({
      stage: "finished",
      received: 14,
      sent: 5,
      done: 30,
    });
    expect(read(lab.at("in", "One", "b.bin"))).toBe(textOf(1, 20));
    yield* share.tell({ sent: 54 });
    yield* quiet;
    expect((yield* core.get(id))?.stage).toBe("finished");
    yield* share.tell({ sent: 55 });
    yield* until("ended", () => !lab.fake.calls.has(id));
    yield* until("told", () => Effect.map(core.get(id), (t) => t?.stage === "ended"));
    expect(yield* core.get(id)).toMatchObject({ ended: { why: "ratio" }, sent: 60 });
    // A higher limit later restarts nothing; the person does.
    lab.world.settings = settingsOf;
    yield* core.wake;
    yield* quiet;
    expect(lab.fake.calls.size).toBe(0);
    yield* core.shareAgain(id);
    yield* calling(lab, id, "share");
    yield* core.stop;
    good(lab);
  }),
);

it.effect("what is paused stays so after a start, and goes on from where it was", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One"));
    const call = yield* calling(lab, id, "download");
    yield* call.tell({ done: 12, received: 12 });
    yield* core.pause([id]);
    yield* until("ended", () => !lab.fake.calls.has(id));
    yield* until("idle", () => core.now(id)._tag === "idle");
    expect(yield* core.get(id)).toMatchObject({ paused: true, done: 12, received: 12 });
    yield* core.stop;
    const again = yield* lab.start;
    yield* quiet;
    expect(lab.fake.calls.size).toBe(0);
    lab.fake.forgotten.length = 0;
    yield* again.resume([id]);
    yield* calling(lab, id, "download");
    // It ended well, so what the program noted holds, until a file is changed by
    // anything else.
    expect(lab.fake.forgotten).toEqual([]);
    yield* again.pause([id]);
    yield* until("idle", () => again.now(id)._tag === "idle");
    fs.appendFileSync(lab.at("in", "One", "a.bin"), "x");
    yield* again.resume([id]);
    yield* calling(lab, id, "download");
    expect(lab.fake.forgotten).toEqual([id]);
    yield* again.stop;
    good(lab);
  }),
);

it.effect(
  "one goes past the next that waits for the same, whatever runs or is paused between",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const ids: Array<string> = [];
      for (const n of ["1", "2", "3", "4", "5", "6"])
        ids.push((yield* core.add(adding(lab, n))).id);
      const [a, b, c, d, e, f] = ids as [string, string, string, string, string, string];
      yield* calling(lab, a, "download");
      yield* calling(lab, b, "download");
      yield* core.pause([d]);
      const waits = (id: string) => core.now(id)._tag === "in_line";
      yield* until("in line", () => waits(c) && waits(e) && waits(f) && !waits(d));
      const line = Effect.map(core.list, (all) => all.filter((t) => waits(t.id)).map((t) => t.id));
      expect(yield* line).toEqual([c, e, f]);
      // Past the paused one, too.
      yield* core.reorder(e, "up");
      expect(yield* line).toEqual([e, c, f]);
      // Nobody waits before the first and after the last, and those that run aren't pushed out.
      yield* core.reorder(e, "up");
      yield* core.reorder(f, "down");
      expect(yield* line).toEqual([e, c, f]);
      yield* core.reorder(e, "down");
      yield* core.reorder(e, "down");
      expect(yield* line).toEqual([c, f, e]);
      yield* quiet;
      expect(lab.fake.calls.size).toBe(2);
      good(lab);
    }),
);

it.effect("so many at once, the rest in line, and one that hardly moves lets the next one go", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const ids: Array<string> = [];
    for (const n of ["1", "2", "3", "4"]) ids.push((yield* core.add(adding(lab, n))).id);
    const [a, b, c, d] = ids as [string, string, string, string];
    yield* calling(lab, a, "download");
    const second = yield* calling(lab, b, "download");
    yield* until("in line", () => core.now(c)._tag === "in_line" && core.now(d)._tag === "in_line");
    expect(core.counts()).toMatchObject({
      downloading: [{}, {}].map(() => expect.any(String)),
      waiting: 2,
      sharing: 0,
      busy: 0,
    });
    yield* core.reorder(d, "front");
    yield* quiet;
    expect(lab.fake.calls.size).toBe(2); // whoever runs goes on
    yield* Deferred.succeed(second.end, undefined);
    yield* calling(lab, d, "download");
    expect(core.now(c)._tag).toBe("in_line");
    yield* lab.fake.calls.get(a)!.tell({ down: 10 });
    yield* TestClock.adjust("50 seconds");
    yield* quiet;
    expect(core.now(c)._tag).toBe("in_line");
    yield* TestClock.adjust("20 seconds");
    yield* calling(lab, c, "download");
    // Nor does one wait that never should.
    const e = (yield* core.add(adding(lab, "5"))).id;
    yield* until("in line", () => core.now(e)._tag === "in_line");
    yield* core.putFirst(e, true);
    yield* calling(lab, e, "download");
    yield* core.stop;
    good(lab);
  }),
);

it.effect("files are picked as it runs and after: what is newly wanted is made first", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One", { priorities: ["normal", "off"] }));
    const first = yield* calling(lab, id, "download");
    expect(fs.existsSync(lab.at("in", "One", "b.bin"))).toBe(false);
    const none = yield* Effect.flip(core.prefer(id, [[0, "off"]]));
    expect(none).toMatchObject({ why: "none_picked" });
    yield* core.prefer(id, [[0, "top"]]);
    expect((yield* first.tuning!.get).priorities).toEqual(["top", "off"]);
    yield* core.prefer(id, [[1, "normal"]]);
    yield* until(
      "anew",
      () => lab.fake.calls.get(id) !== undefined && lab.fake.calls.get(id) !== first,
    );
    const next = yield* calling(lab, id, "download");
    expect((yield* next.tuning!.get).priorities).toEqual(["top", "normal"]);
    yield* core.prefer(id, [[1, "off"]]);
    expect((yield* next.tuning!.get).priorities).toEqual(["top", "off"]);
    yield* Deferred.succeed(next.end, undefined);
    yield* calling(lab, id, "share");
    expect((yield* core.get(id))?.done).toBe(10);
    yield* core.prefer(id, [[1, "high"]]);
    const rest = yield* calling(lab, id, "download");
    expect((yield* core.get(id))?.stage).toBe("downloading");
    yield* Deferred.succeed(rest.end, undefined);
    yield* calling(lab, id, "share");
    expect(read(lab.at("in", "One", "b.bin"))).toBe(textOf(1, 20));
    yield* core.stop;
    good(lab);
  }),
);

it.effect("a magnet link's files are asked for, and wait for a pick where one is wanted", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const hash = hashOf("Mag", two);
    const link = `magnet:?xt=urn:btih:${hash}&dn=shown&tr=https%3A%2F%2Ftracker.example%2Fa`;
    const { id } = yield* core.add(adding(lab, "", { given: { _tag: "link", link }, asks: true }));
    expect(yield* core.get(id)).toMatchObject({ name: "shown", stage: "looking" });
    const look = yield* calling(lab, hash, "find");
    yield* Deferred.succeed(look.end, ben(infoOf("Mag", two)));
    yield* until("known", () => Effect.map(core.get(id), (t) => t?.stage === "choosing"));
    expect((yield* core.files(id)).map((f) => f.name)).toEqual(["a.bin", "b.bin"]);
    yield* quiet;
    expect(fs.readdirSync(lab.at("in"))).toEqual([]);
    yield* core.take(id, { folder: lab.at("to"), priorities: ["off", "normal"] });
    const down = yield* calling(lab, id, "download");
    yield* Deferred.succeed(down.end, undefined);
    yield* calling(lab, id, "share");
    expect(fs.readdirSync(lab.at("to", "Mag"))).toEqual(["b.bin"]);
    // A look at the same one changes nothing of it, least of all whom it asks.
    const trackers = Effect.map(core.get(id), (t) => t?.trackers.map((k) => k.url));
    yield* core.add(adding(lab, "Mag", { glance: "a window" }));
    expect(yield* trackers).toEqual(["https://tracker.example/a"]);
    // The same one again, by its file: joined, with the tracker it lacked.
    const again = yield* core.add(adding(lab, "Mag"));
    expect(again).toEqual({ id, joined: "as_it_was" });
    expect((yield* core.get(id))?.trackers.map((t) => t.url)).toEqual([
      "https://tracker.example/a",
      "https://tracker.example/Mag",
    ]);
    // Others may send anything: only what was asked for is taken.
    const other = yield* core.add(
      adding(lab, "", { given: { _tag: "link", link: `magnet:?xt=urn:btih:${"ab".repeat(20)}` } }),
    );
    const wrong = yield* calling(lab, "ab".repeat(20), "find");
    yield* Deferred.succeed(wrong.end, ben(infoOf("Else", two)));
    yield* until("refused", () =>
      Effect.map(core.get(other.id), (t) => t?.needs?.code === "refused"),
    );
    yield* core.stop;
    good(lab);
  }),
);

it.effect("a look at one is gone with Arroxy's end, and one that was taken stays", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const a = yield* core.add(adding(lab, "A", { glance: "a window" }));
    const b = yield* core.add(adding(lab, "B", { glance: "a window" }));
    yield* quiet;
    expect(lab.fake.calls.size).toBe(0);
    yield* core.take(b.id, {});
    yield* calling(lab, b.id, "download");
    yield* core.stop;
    const again = yield* lab.start;
    expect(yield* again.get(a.id)).toBe(undefined);
    expect((yield* again.list).map((t) => t.id)).toEqual([b.id]);
    yield* again.stop;
    good(lab);
  }),
);

it.effect(
  "files that go or change end the sharing, and only the person has them fetched again",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const id = yield* finished(lab, core, "One");
      yield* calling(lab, id, "share");
      yield* quiet; // made at another moment than the torrent's own
      fs.writeFileSync(lab.at("in", "One", "mine"), "mine, of another length");
      fs.renameSync(lab.at("in", "One", "mine"), lab.at("in", "One", "a.bin"));
      yield* TestClock.adjust("1 minute");
      yield* until("ended", () => !lab.fake.calls.has(id));
      expect((yield* core.get(id))?.needs).toMatchObject({ code: "changed", files: [0] });
      yield* TestClock.adjust("1 hour");
      yield* quiet;
      expect(lab.fake.calls.size).toBe(0);
      yield* core.check(id);
      const check = yield* calling(lab, id, "compare");
      yield* Deferred.succeed(check.end, undefined);
      yield* until("checked", () => core.now(id)._tag === "idle");
      expect((yield* core.get(id))?.needs?.code).toBe("changed");
      yield* core.downloadAgain(id);
      yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
      const down = yield* calling(lab, id, "download");
      expect(down.torrent!.paths).toEqual(["a (2).bin", "b.bin"]);
      yield* Deferred.succeed(down.end, undefined);
      yield* calling(lab, id, "share");
      expect(read(lab.at("in", "One", "a.bin"))).toBe("mine, of another length");
      fs.rmSync(lab.at("in", "One", "b.bin"));
      yield* TestClock.adjust("1 minute");
      yield* until("gone", () => Effect.map(core.get(id), (t) => t?.needs?.code === "gone"));
      yield* core.stop;
      good(lab);
    }),
);

it.effect(
  "a check that can't tell a finished file's edges takes it as it came, unless something was done to it",
  () =>
    Effect.gen(function* () {
      // Bug: it was called changed, where it shares a piece with a file that is off.
      const lab = yield* setup;
      const core = yield* lab.start;
      const id = yield* finished(lab, core, "One");
      yield* calling(lab, id, "share");
      lab.fake.edges.add(20);
      const check = Effect.gen(function* () {
        yield* core.check(id);
        yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
      });
      yield* check;
      yield* calling(lab, id, "share");
      expect((yield* core.get(id))?.needs).toBeUndefined();
      yield* quiet; // at another moment than it came
      fs.writeFileSync(lab.at("in", "One", "b.bin"), "x".repeat(20));
      yield* check;
      yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs?.code === "changed"));
      yield* core.stop;
      good(lab);
    }),
);

it.effect("another way out ends every call first, and only then is the program opened by it", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const a = yield* core.add(adding(lab, "A"));
    const b = yield* finished(lab, core, "B");
    yield* calling(lab, a.id, "download");
    yield* calling(lab, b, "share");
    lab.fake.log.length = 0;
    lab.world.way = { _tag: "only", connection: "vpn0" };
    yield* core.wayChanged;
    yield* calling(lab, a.id, "download");
    yield* calling(lab, b, "share");
    expect(lab.fake.log.slice(0, 2).toSorted()).toEqual([`end ${a.id}`, `end ${b}`].toSorted());
    expect(lab.fake.log.slice(2, 4)).toEqual(["close", "open only"]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "a program that ends by itself is started again a few times, then only on a person's word",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const { id } = yield* core.add(adding(lab, "A"));
      const opened = () => lab.fake.log.filter((l) => l.startsWith("open")).length;
      for (const wait of ["5 seconds", "30 seconds", "2 minutes", "10 minutes"] as const) {
        yield* calling(lab, id, "download");
        const before = opened();
        yield* lab.fake.dies();
        yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs?.code === "program"));
        yield* until("closed", () => lab.fake.log.at(-1) === "close");
        yield* quiet;
        expect(opened()).toBe(before);
        yield* TestClock.adjust(wait);
        yield* until(`opened after ${wait}`, () => opened() === before + 1);
      }
      yield* calling(lab, id, "download");
      yield* lab.fake.dies();
      yield* until("given up", () =>
        Effect.map(
          core.get(id),
          (t) => t?.needs?.code === "program" && t.needs.until === undefined,
        ),
      );
      const before = opened();
      yield* TestClock.adjust("1 day");
      yield* quiet;
      expect(opened()).toBe(before);
      yield* core.resume([id]);
      yield* calling(lab, id, "download");
      yield* core.stop;
      good(lab);
    }),
);

it.effect("one starts only where its drive has room for it beside what the others still need", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    lab.world.free = 50;
    const core = yield* lab.start;
    const a = yield* core.add(adding(lab, "A"));
    yield* calling(lab, a.id, "download");
    const b = yield* core.add(adding(lab, "B"));
    yield* until("full", () => Effect.map(core.get(b.id), (t) => t?.needs?.code === "full"));
    expect((yield* core.get(b.id))?.needs).toMatchObject({ bytes: 10 });
    lab.world.free = 60;
    yield* TestClock.adjust("30 seconds");
    yield* calling(lab, b.id, "download");
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "nothing goes online before the person has read what Arroxy is for, but what a client without that page adds or takes",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      lab.world.terms = true;
      lab.world.settings = { ...lab.world.settings, downloading: 4 };
      const core = yield* lab.start;
      const a = yield* core.add(adding(lab, "A"));
      const link = `magnet:?xt=urn:btih:${"ab".repeat(20)}`;
      const b = yield* core.add(adding(lab, "", { given: { _tag: "link", link } }));
      yield* until(
        "waits",
        () => core.now(a.id)._tag === "terms" && core.now(b.id)._tag === "terms",
      );
      expect(lab.fake.log).toEqual([]);
      const c = yield* core.add(adding(lab, "C", { client: "cli" }));
      yield* calling(lab, c.id, "download");
      const d = yield* core.add(adding(lab, "D", { asks: true }));
      yield* core.take(d.id, { client: "cli" });
      yield* calling(lab, d.id, "download");
      expect([core.now(a.id)._tag, core.now(b.id)._tag]).toEqual(["terms", "terms"]);
      // The same again from such a client, and it waits no more.
      yield* core.add(adding(lab, "", { given: { _tag: "link", link }, client: "cli" }));
      yield* calling(lab, "ab".repeat(20), "find");
      expect(core.now(a.id)._tag).toBe("terms");
      lab.world.terms = false;
      yield* core.wake;
      yield* calling(lab, a.id, "download");
      yield* core.stop;
      good(lab);
    }),
);

it.effect("one that is asked to go elsewhere while it moves goes there next", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "One");
    yield* calling(lab, id, "share");
    for (const [first, last] of [
      [lab.at("to"), lab.at("to", "Second")],
      // Also where the first can't be done: that one is no news any more.
      [lab.at("to", "Second", "One"), lab.at("in")],
    ] as const) {
      const gate = yield* Deferred.make<void>();
      let looks = 0;
      // As it is asked, then as it moves.
      lab.world.looking = (folder) =>
        folder === first && ++looks === 2 ? Deferred.await(gate) : Effect.void;
      yield* core.move(id, first);
      yield* until("moving", () => looks === 2);
      yield* core.move(id, last);
      yield* Deferred.succeed(gate, undefined);
      yield* until(
        "there",
        () => lab.fake.calls.get(id)?.torrent?.folder === path.join(last, "One"),
      );
      const now = (yield* core.get(id))!;
      expect([now.folder, now.moving, now.needs]).toEqual([last, undefined, undefined]);
      expect(read(path.join(last, "One", "a.bin"))).toBe(textOf(0, 10));
    }
    yield* core.stop;
    good(lab);
  }),
);

it.effect("a changed setting holds at once for what is shared already", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "One");
    const call = yield* calling(lab, id, "share");
    lab.world.settings = { ...settingsOf, rule: { _tag: "back", ratio: 1 } };
    yield* core.settingsChanged;
    yield* call.tell({ sent: 1000 });
    yield* until("ended", () => Effect.map(core.get(id), (t) => t?.stage === "ended"));
    expect((yield* core.get(id))?.ended?.why).toBe("ratio");
    yield* core.stop;
    good(lab);
  }),
);

// Every copy waits until `go`; what has begun to be copied, by the torrents' names.
const heldCopies = (lab: Lab) =>
  Effect.gen(function* () {
    lab.world.crosses = true;
    const gate = yield* Deferred.make<void>();
    const begun = new Set<string>();
    lab.world.copying = (to) => {
      begun.add(path.relative(lab.at("to"), to).split(path.sep)[0]!);
      return Deferred.await(gate);
    };
    return { begun, go: Deferred.succeed(gate, undefined) };
  });
const isIn = (core: Core, id: string, folder: string) =>
  Effect.map(core.get(id), (t) => t?.folder === folder && t.moving === undefined);

it.effect(
  "one copies to another drive at a time, those that wait go on sharing meanwhile, and a move on one drive waits for nobody",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const [a, b, c] = [
        yield* finished(lab, core, "A"),
        yield* finished(lab, core, "B"),
        yield* finished(lab, core, "C"),
      ];
      for (const id of [a, b, c]) yield* calling(lab, id, "share");
      const copies = yield* heldCopies(lab);
      yield* core.move(a, lab.at("to"));
      yield* until("copies", () => copies.begun.has("A"));
      const shares = lab.fake.calls.get(b);
      yield* core.move(b, lab.at("to"));
      yield* core.move(c, lab.at("in", "else"));
      yield* until("there", () => isIn(core, c, lab.at("in", "else")));
      yield* quiet;
      expect([...copies.begun]).toEqual(["A"]);
      // The very call it had, and its record says where it is to go.
      expect(lab.fake.calls.get(b)).toBe(shares);
      expect(yield* core.get(b)).toMatchObject({ folder: lab.at("in"), moving: lab.at("to") });
      expect((yield* core.get(b))?.needs).toBeUndefined();
      yield* copies.go;
      for (const id of [a, b]) yield* until("there", () => isIn(core, id, lab.at("to")));
      expect(read(lab.at("to", "B", "b.bin"))).toBe(textOf(1, 20));
      for (const id of [a, b, c]) yield* calling(lab, id, "share");
      yield* core.stop;
      good(lab);
    }),
);

it.effect(
  "one that lacks room at the other drive says so, goes on where it is and lets a smaller one pass; it goes once there is room",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      lab.world.settings = { ...settingsOf, spare: 5 };
      const core = yield* lab.start;
      const large = yield* core.add(adding(lab, "Large", {}, { "a.bin": 40, "b.bin": 20 }));
      yield* Deferred.succeed((yield* calling(lab, large.id, "download")).end, undefined);
      yield* calling(lab, large.id, "share");
      const small = yield* finished(lab, core, "Small");
      lab.world.crosses = true;
      lab.world.free = 50;
      yield* core.move(large.id, lab.at("to"));
      yield* until("said", () => Effect.map(core.get(large.id), (t) => t?.needs !== undefined));
      expect((yield* core.get(large.id))?.needs).toMatchObject({
        code: "full",
        of: "move",
        bytes: 15,
      });
      yield* core.move(small, lab.at("to"));
      yield* until("there", () => isIn(core, small, lab.at("to")));
      expect(lab.fake.calls.get(large.id)?.what).toBe("share");
      lab.world.free = 65;
      yield* TestClock.adjust("30 seconds");
      yield* until("there", () => isIn(core, large.id, lab.at("to")));
      expect((yield* core.get(large.id))?.needs).toBeUndefined();
      yield* core.stop;
      good(lab);
    }),
);

it.effect("a drive that is away holds up the move to it, and nothing else of the torrent", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "One");
    yield* calling(lab, id, "share");
    const shares = lab.fake.calls.get(id);
    lab.world.crosses = true;
    lab.world.offline = "to";
    yield* core.move(id, lab.at("to"));
    yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs !== undefined));
    expect(yield* core.get(id)).toMatchObject({
      folder: lab.at("in"),
      moving: lab.at("to"),
      needs: { code: "offline", of: "move", path: lab.at("to") },
    });
    yield* quiet;
    expect(lab.fake.calls.get(id)).toBe(shares);
    lab.world.offline = undefined;
    yield* TestClock.adjust("30 seconds");
    yield* until("there", () => isIn(core, id, lab.at("to")));
    expect((yield* core.get(id))?.needs).toBeUndefined();
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "a move is called off by one to where it is, also half copied, which leaves nothing",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const [a, b] = [yield* finished(lab, core, "A"), yield* finished(lab, core, "B")];
      const copies = yield* heldCopies(lab);
      yield* core.move(a, lab.at("to"));
      yield* core.move(b, lab.at("to"));
      yield* until("copies", () => copies.begun.has("A"));
      yield* core.move(b, lab.at("in"));
      yield* core.move(a, lab.at("in"));
      yield* until("stays", () => core.now(a)._tag !== "moving");
      for (const id of [a, b]) {
        yield* calling(lab, id, "share");
        expect(yield* isIn(core, id, lab.at("in"))).toBe(true);
      }
      expect(read(lab.at("in", "A", "b.bin"))).toBe(textOf(1, 20));
      yield* until("gone", () => fs.readdirSync(lab.at("to")).length === 0);
      yield* core.stop;
      good(lab);
    }),
);

it.effect("one that is taken off the list as it is copied leaves nothing at the other drive", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "A");
    const copies = yield* heldCopies(lab);
    yield* core.move(id, lab.at("to"));
    yield* until("copies", () => copies.begun.has("A"));
    fs.mkdirSync(lab.at("to", "A"), { recursive: true });
    fs.writeFileSync(lab.at("to", "A", `.${id}.moving`), "half");
    yield* core.remove([id], "keep");
    yield* until("off", () => Effect.map(core.get(id), (t) => t === undefined));
    yield* until("gone", () => fs.readdirSync(lab.at("to")).length === 0);
    expect(read(lab.at("in", "A", "b.bin"))).toBe(textOf(1, 20));
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "a new name waits until what is there was read, and takes nothing that isn't its own",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      for (const name of ["One", "Two", "Three"]) {
        fs.mkdirSync(lab.at("in", name));
        if (name === "Three") continue;
        fs.writeFileSync(lab.at("in", name, "a.bin"), textOf(0, 10));
        fs.writeFileSync(lab.at("in", name, "b.bin"), textOf(1, 20));
      }
      fs.writeFileSync(lab.at("in", "Three", "mine.txt"), "mine");
      // The others wait for the first to be read.
      const one = yield* core.add({ ...adding(lab, "One"), there: true });
      const reads = yield* calling(lab, one.id, "compare");
      const two = yield* core.add({ ...adding(lab, "Two"), there: true });
      const three = yield* core.add({ ...adding(lab, "Three"), there: true, paused: true });
      expect(yield* core.renameFiles(two.id, "New")).toBe("asked");
      expect(yield* core.renameFiles(three.id, "Gone")).toBe("asked");
      yield* quiet;
      expect(fs.readdirSync(lab.at("in")).toSorted()).toEqual(["One", "Three", "Two"]);
      yield* Deferred.succeed(reads.end, undefined);
      const call = yield* calling(lab, two.id, "compare");
      expect(call.torrent?.folder).toBe(lab.at("in", "Two"));
      yield* Deferred.succeed(call.end, undefined);
      const shares = yield* calling(lab, two.id, "share");
      yield* until("its name", () => Effect.succeed(fs.existsSync(lab.at("in", "New", "b.bin"))));
      expect(shares).toBeDefined();
      yield* until(
        "shared there",
        () => lab.fake.calls.get(two.id)?.torrent?.folder === lab.at("in", "New"),
      );
      yield* core.resume([three.id]);
      const loads = yield* calling(lab, three.id, "download");
      expect(loads.torrent?.folder).toBe(lab.at("in", "Gone"));
      expect(read(lab.at("in", "Three", "mine.txt"))).toBe("mine");
      yield* core.stop;
      good(lab);
    }),
);

it.effect("what a torrent needs the person for doesn't hold up its new name", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "A");
    yield* core.pause([id]);
    yield* until("idle", () => core.now(id)._tag === "idle");
    fs.rmSync(lab.at("in", "A", "a.bin"));
    yield* core.resume([id]);
    yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs?.code === "gone"));
    expect(yield* core.renameFiles(id, "B")).toBe("asked");
    yield* until("named", () => fs.existsSync(lab.at("in", "B", "b.bin")));
    expect((yield* core.get(id))?.needs?.code).toBe("gone");
    yield* core.stop;
    good(lab);
  }),
);

it.effect("one whose only file went is called by its new name as it is fetched again", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const info = { name: "film.mp4", length: 4, "piece length": 16_384, pieces: Buffer.alloc(20) };
    const given = { _tag: "file", bytes: ben({ info }) } as const;
    const { id } = yield* core.add({ given, folder: lab.at("in") });
    yield* Deferred.succeed((yield* calling(lab, id, "download")).end, undefined);
    yield* calling(lab, id, "share");
    fs.rmSync(lab.at("in", "film.mp4"));
    yield* core.downloadAgain(id);
    yield* core.renameFiles(id, "New");
    yield* until("fetched", () => lab.fake.calls.get(id)?.torrent?.paths[0] === "New.mp4");
    expect(fs.readdirSync(lab.at("in"))).toEqual(["New.mp4"]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("a link whose files nobody has told yet goes off the list too", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const hash = "ab".repeat(20);
    const given = { _tag: "link", link: `magnet:?xt=urn:btih:${hash}` } as const;
    for (const files of ["keep", "trash"] as const) {
      const { id } = yield* core.add(adding(lab, "", { given }));
      yield* calling(lab, hash, "find");
      yield* core.remove([id], files);
      yield* until("off", () => Effect.map(core.get(id), (t) => t === undefined));
    }
    expect(yield* core.list).toEqual([]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("one that runs gets its new name on the drive, and goes on from there", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const [a, b] = [yield* finished(lab, core, "A"), (yield* core.add(adding(lab, "B"))).id];
    const call = yield* calling(lab, b, "download");
    yield* core.pause([b]);
    yield* until("idle", () => core.now(b)._tag === "idle");
    expect(yield* core.renameFiles(a, "Films")).toBe("asked");
    expect(yield* core.renameFiles(b, "Talks")).toBe("asked");
    yield* until(
      "shared there",
      () => lab.fake.calls.get(a)?.torrent?.folder === lab.at("in", "Films"),
    );
    expect(lab.fake.calls.get(a)?.what).toBe("share");
    yield* until("named", () => fs.existsSync(lab.at("in", "Talks")));
    expect(fs.readdirSync(lab.at("in")).toSorted()).toEqual(["Films", "Talks"]);
    expect(read(lab.at("in", "Films", "b.bin"))).toBe(textOf(1, 20));
    yield* core.resume([b]);
    const next = yield* calling(lab, b, "download");
    expect(next).not.toBe(call);
    expect(next.torrent?.folder).toBe(lab.at("in", "Talks"));
    // Where the drive refuses, it goes on under the name it had, and says so.
    lab.world.renaming = Effect.fail(Object.assign(new Error("held"), { code: "EPERM" }));
    expect(yield* core.renameFiles(b, "Held")).toBe("asked");
    const needs = Effect.map(core.get(b), (t) => t?.needs);
    yield* until("said", () => Effect.map(needs, (n) => n?.of === "rename"));
    expect((yield* needs)?.code).toBe("not_allowed");
    expect((yield* calling(lab, b, "download")).torrent?.folder).toBe(lab.at("in", "Talks"));
    lab.world.renaming = Effect.void;
    expect(yield* core.renameFiles(b, "Held")).toBe("asked");
    yield* until("named then", () => fs.existsSync(lab.at("in", "Held")));
    yield* until("unsaid", () => Effect.map(needs, (n) => n === undefined));
    // One on its way elsewhere stays as it is called.
    const copies = yield* heldCopies(lab);
    yield* core.move(a, lab.at("to"));
    yield* until("copies", () => copies.begun.size > 0);
    expect(yield* core.renameFiles(a, "Other")).toBe("moving");
    yield* core.stop;
    good(lab);
  }),
);

it.effect("drives that only look like one: it takes its turn to copy once that shows", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    lab.world.sameDrive = true;
    const core = yield* lab.start;
    const [a, b] = [yield* finished(lab, core, "A"), yield* finished(lab, core, "B")];
    const copies = yield* heldCopies(lab);
    yield* core.move(a, lab.at("to"));
    yield* until("copies", () => copies.begun.has("A"));
    yield* core.move(b, lab.at("to"));
    yield* calling(lab, b, "share");
    yield* quiet;
    expect([...copies.begun]).toEqual(["A"]);
    yield* copies.go;
    for (const id of [a, b]) yield* until("there", () => isIn(core, id, lab.at("to")));
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "one that copies to a drive and is then sent to another begins anew, in its turn there",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const [a, b] = [yield* finished(lab, core, "A"), yield* finished(lab, core, "B")];
      const copies = yield* heldCopies(lab);
      // Without room there: it is taken back, shared again, and says what it lacks.
      yield* core.move(a, lab.at("to"));
      yield* until("copies", () => copies.begun.has("A"));
      lab.world.free = 20;
      yield* core.move(a, lab.at("to", "else"));
      yield* until("said", () => Effect.map(core.get(a), (t) => t?.needs?.code === "full"));
      yield* calling(lab, a, "share");
      expect(yield* core.get(a)).toMatchObject({
        folder: lab.at("in"),
        moving: lab.at("to", "else"),
        needs: { of: "move" },
      });
      yield* until("gone", () => !fs.existsSync(lab.at("to", "A")));
      yield* core.move(a, lab.at("in"));
      lab.world.free = 1;
      // One that turned out to need a copy needs none on its own drive.
      lab.world.sameDrive = true;
      yield* core.move(b, lab.at("to"));
      yield* until("said", () => Effect.map(core.get(b), (t) => t?.needs?.code === "full"));
      yield* core.move(b, lab.at("in"));
      yield* calling(lab, b, "share");
      yield* core.move(b, lab.at("in", "else"));
      yield* until("there", () => isIn(core, b, lab.at("in", "else")));
      // Nor does one of which nothing is made.
      lab.world.sameDrive = false;
      const { id } = yield* core.add(adding(lab, "New", { paused: true }));
      yield* core.move(id, lab.at("to"));
      yield* until("there", () => isIn(core, id, lab.at("to")));
      yield* core.stop;
      good(lab);
    }),
);

it.effect("one that is called off just as its copy lands comes back, and its record with it", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "A");
    lab.world.crosses = true;
    const [landed, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    lab.world.landed = Effect.uninterruptible(
      Effect.andThen(Deferred.succeed(landed, undefined), Deferred.await(go)),
    );
    yield* core.move(id, lab.at("to"));
    yield* Deferred.await(landed);
    lab.world.landed = Effect.void;
    yield* core.move(id, lab.at("in"));
    expect((yield* core.get(id))?.moving).toBeUndefined();
    yield* Deferred.succeed(go, undefined);
    yield* until("gone", () => !fs.existsSync(lab.at("to", "A")));
    yield* until("shared", () => core.now(id)._tag === "running");
    expect(yield* isIn(core, id, lab.at("in"))).toBe(true);
    expect(read(lab.at("in", "A", "b.bin"))).toBe(textOf(1, 20));
    yield* core.stop;
    good(lab);
  }),
);

it.effect("a drive that leaves as it is copied to is named, and forgotten once it is back", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "A");
    yield* core.stopSharing([id]);
    lab.world.crosses = true;
    lab.world.copying = (to) =>
      Effect.suspend(() => {
        lab.world.offline = "to";
        return Effect.fail(new Offline({ path: to })) as never;
      });
    yield* core.move(id, lab.at("to"));
    yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs !== undefined));
    expect((yield* core.get(id))?.needs).toMatchObject({ code: "offline", path: lab.at("to") });
    lab.world.copying = () => Effect.void;
    lab.world.offline = undefined;
    yield* TestClock.adjust("30 seconds");
    yield* until("there", () => isIn(core, id, lab.at("to")));
    expect((yield* core.get(id))?.needs).toBeUndefined();
    yield* core.stop;
    good(lab);
  }),
);

it.effect("its record names the folder it lies in, also where a move after a cut one fails", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "One");
    yield* core.stop;
    // Cut off once its files had their new place, and asked to go on from there since.
    fs.renameSync(lab.at("in", "One"), lab.at("to", "One"));
    const db = new DatabaseSync(lab.at("data", "arroxy.db"));
    db.prepare("UPDATE torrents SET moving = ? WHERE id = ?").run(lab.at("to", "One"), id);
    db.prepare(
      "UPDATE torrents_places SET to_folder = ?, to_top = top, by = 'rename' WHERE torrent = ?",
    ).run(lab.at("to"), id);
    db.close();
    const again = yield* lab.start;
    yield* until("said", () => Effect.map(again.get(id), (t) => t?.needs?.code === "inside"));
    expect((yield* again.get(id))?.folder).toBe(lab.at("to"));
    yield* calling(lab, id, "share");
    yield* again.stop;
    good(lab);
  }),
);

it.effect("one is moved and removed as it runs, its call ended first", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "One");
    yield* calling(lab, id, "share");
    yield* core.move(id, lab.at("to"));
    yield* until("moved", () => lab.fake.calls.get(id)?.torrent?.folder === lab.at("to", "One"));
    expect(yield* core.get(id)).toMatchObject({ folder: lab.at("to"), stage: "finished" });
    // One that can't be moved goes on where it is, and says so.
    yield* core.move(id, lab.at("to", "One"));
    yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs?.of === "move"));
    expect((yield* core.get(id))?.needs?.code).toBe("inside");
    yield* calling(lab, id, "share");
    lab.world.bin = false;
    yield* core.remove([id], "trash");
    yield* until("kept", () => Effect.map(core.get(id), (t) => t?.needs?.code === "no_trash"));
    expect(read(lab.at("to", "One", "a.bin"))).toBe(textOf(0, 10));
    lab.fake.forgotten.length = 0;
    yield* core.remove([id], "for_good");
    yield* until("gone", () => Effect.map(core.get(id), (t) => t === undefined));
    expect(fs.readdirSync(lab.at("to"))).toEqual([]);
    expect(lab.fake.forgotten).toEqual([id]);
    // Added again at once.
    lab.world.bin = true;
    const a = yield* core.add(adding(lab, "One"));
    yield* calling(lab, a.id, "download");
    yield* core.remove([a.id], "trash");
    const b = yield* Effect.forkChild(core.add(adding(lab, "One")));
    yield* quiet;
    yield* TestClock.adjust("1 second");
    const next = yield* until("added", () =>
      Effect.map(core.list, (all) => all.length === 1 && all[0]!.id !== a.id),
    );
    void [b, next];
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "files that are there already are read through first, and shared where all are right",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      for (const name of ["Right", "Half"]) {
        fs.mkdirSync(lab.at("in", name));
        fs.writeFileSync(lab.at("in", name, "a.bin"), textOf(0, 10));
        fs.writeFileSync(
          lab.at("in", name, "b.bin"),
          name === "Right" ? textOf(1, 20) : "x".repeat(20),
        );
      }
      const right = yield* core.add(adding(lab, "Right", { there: true }));
      yield* Deferred.succeed((yield* calling(lab, right.id, "compare")).end, undefined);
      yield* calling(lab, right.id, "share");
      const half = yield* core.add(adding(lab, "Half", { there: true }));
      yield* Deferred.succeed((yield* calling(lab, half.id, "compare")).end, undefined);
      const down = yield* calling(lab, half.id, "download");
      expect(down.torrent!.paths).toEqual(["a.bin", "b (2).bin"]);
      expect(read(lab.at("in", "Half", "b.bin"))).toBe("x".repeat(20));
      yield* core.stop;
      good(lab);
    }),
);

const folders = [["in"], ["to"], ["to", "else"], ["in", "else"]];
it.effect("a private torrent is found through its own trackers alone", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add({
      ...adding(lab, ""),
      given: { _tag: "file", bytes: torrentOf("P", two, true) },
      trackers: ["https://else.example/announce"],
    });
    const call = yield* calling(lab, id, "download");
    expect(yield* call.tuning!.get).toMatchObject({
      dht: false,
      peerExchange: false,
      trackers: [{ url: "https://tracker.example/P", tier: 0 }],
    });
    yield* core.stop;
    good(lab);
  }),
);

// A way through many acts, the same for the same seed.
const dice = (seed: number) => {
  let h = seed;
  return (n: number) => {
    h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return h % n;
  };
};
it.live(
  "whatever a person does in whatever order, each has one call, and ends as it was wanted",
  () =>
    Effect.forEach(
      Array.from({ length: 24 }, (_, i) => i + 1),
      (seed) =>
        Effect.gen(function* () {
          const lab = yield* setup;
          const roll = dice(seed);
          lab.world.settings = { ...settingsOf, sharing: 2 };
          // Half of them over two drives, which look like one now and then.
          const moves = seed > 12;
          lab.world.crosses = moves;
          lab.world.sameDrive = moves && seed % 3 === 0;
          const slow = dice(seed + 5000);
          if (moves)
            lab.world.copying = () =>
              Effect.promise(() => new Promise((d) => setTimeout(d, slow(6))));
          let core = yield* lab.start;
          const acts: Array<string> = [];
          let named = 0;
          for (let step = 0; step < 60; step++) {
            const all = yield* core.list;
            const id = all[roll(Math.max(1, all.length))]?.id;
            const act = id === undefined ? 0 : moves && roll(3) === 0 ? 4 : roll(14);
            acts.push(`${act} ${id ?? ""}`);
            if (act <= 1 && all.length < 6) yield* core.add(adding(lab, `T${++named}`));
            if (id === undefined) continue;
            const asked =
              act === 2
                ? core.pause([id])
                : act === 3
                  ? core.resume([id])
                  : act === 4
                    ? core.move(id, lab.at(...folders[roll(moves ? 4 : 2)]!))
                    : act === 5
                      ? core.prefer(id, [[roll(2), roll(2) === 0 ? "off" : "high"]])
                      : act === 6
                        ? core.check(id)
                        : act === 7
                          ? core.stopSharing([id])
                          : act === 8
                            ? core.shareAgain(id)
                            : act === 9 && roll(3) === 0
                              ? core.remove([id], roll(2) === 0 ? "trash" : "for_good")
                              : act === 10
                                ? core.wayChanged
                                : act === 11
                                  ? core.downloadAgain(id)
                                  : Effect.void;
            yield* Effect.catchIf(
              asked,
              (e) => (e as { why?: string }).why === "none_picked",
              () => Effect.void,
            );
            // The program gets on with whatever it has.
            for (const c of lab.fake.calls.values())
              if (c.what !== "share" && roll(3) === 0) yield* Deferred.succeed(c.end, undefined);
            if (roll(4) === 0)
              yield* Effect.promise(() => new Promise((d) => setTimeout(d, roll(8))));
            if (roll(20) === 0) {
              yield* core.stop;
              expect(lab.fake.calls.size).toBe(0);
              core = yield* lab.start;
            }
          }
          // Left alone, everything comes to what was wanted of it.
          const dump = () => {
            const db = new DatabaseSync(lab.at("data", "arroxy.db"));
            const r =
              ["torrents_left", "torrents_places"]
                .map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()))
                .join("\n") +
              "\n" +
              JSON.stringify(
                db
                  .prepare(
                    "SELECT id, name, folder, moving, stage, needs, leaving, compare, paused FROM torrents",
                  )
                  .all(),
              );
            db.close();
            return r;
          };
          const why = () =>
            `seed ${seed}\nDUMP ${dump()}\nSIZES ${["in", "to"].flatMap((d) => (fs.readdirSync(lab.at(d), { recursive: true }) as Array<string>).map((f) => `${d}/${f}:${fs.statSync(lab.at(d, f)).size}`)).join(" ")}\n${acts.join(", ")}\n${lab.fake.log.join("\n")}`;
          yield* core.resume((yield* core.list).map((t) => t.id));
          lab.world.settings = settingsOf;
          yield* core.wake;
          yield* until(why(), () =>
            Effect.gen(function* () {
              for (const c of lab.fake.calls.values())
                if (c.what !== "share") yield* Deferred.succeed(c.end, undefined);
              const all = yield* core.list;
              return all.every(
                (t) =>
                  !t.leaving &&
                  t.needs === undefined &&
                  (t.stage === "ended" ||
                    (t.stage === "finished" && lab.fake.calls.get(t.id)?.what === "share")),
              );
            }),
          );
          good(lab);
          for (const t of yield* core.list) {
            const own = (yield* core.files(t.id)).filter((f) => f.priority !== "off");
            // What a move left there may have had its name.
            const dir = [t.name, `${t.name} (2)`, `${t.name} (3)`]
              .map((name) => path.join(t.folder, name))
              .find((d) => own.every((f) => fs.existsSync(path.join(d, f.name))))!;
            for (const f of own) expect(read(dir, f.name)).toBe(textOf(f.n, f.size));
          }
          yield* core.remove((yield* core.list).map((t) => t.id), "trash"); // prettier-ignore
          yield* until("all gone", () => Effect.map(core.list, (all) => all.length === 0));
          yield* core.stop;
          core = yield* lab.start;
          yield* Effect.promise(() => new Promise((d) => setTimeout(d, 50)));
          // What a move couldn't clear away goes with the next start.
          yield* core.stop;
          core = yield* lab.start;
          // The folders the person moved some to are the person's.
          const left = () =>
            ["in", "to"].flatMap((d) =>
              (fs.readdirSync(lab.at(d), { recursive: true }) as Array<string>).flatMap((f) =>
                f === "else" ? [] : [`${d}/${f}`],
              ),
            );
          for (let i = 0; i < 50 && left().length > 0; i++) yield* quiet;
          const over = left();
          expect(over.length === 0 ? "" : `${over.join("\n")}\n${why()}`).toBe("");
          yield* core.stop;
          good(lab);
        }),
      { concurrency: 4, discard: true },
    ),
);

it.effect("a file that was there and isn't surely the torrent's is never written to", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const three = { "a.bin": 10, "b.bin": 20, "c.bin": 30 };
    fs.mkdirSync(lab.at("in", "One"));
    for (const [p, size] of Object.entries(three))
      fs.writeFileSync(lab.at("in", "One", p), "x".repeat(size));
    lab.fake.edges.add(20);
    const { id } = yield* core.add(
      adding(lab, "One", { there: true, priorities: ["normal", "normal", "off"] }, three),
    );
    yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
    const first = yield* calling(lab, id, "download");
    expect(first.torrent!.paths).toEqual(["a (2).bin", "b (2).bin", "c (2).bin"]);
    yield* core.prefer(id, [[2, "normal"]]);
    yield* until("anew", () => {
      const c = lab.fake.calls.get(id);
      return c !== undefined && c !== first;
    });
    yield* Deferred.succeed(lab.fake.calls.get(id)!.end, undefined);
    yield* calling(lab, id, "share");
    for (const [p, size] of Object.entries(three)) {
      expect(read(lab.at("in", "One"), p)).toBe("x".repeat(size));
      expect(read(lab.at("in", "One"), p.replace(".", " (2).")).length).toBe(size);
    }
    yield* core.stop;
    good(lab);
  }),
);

it.effect("what is picked as the download ends is fetched before it is called finished", () =>
  Effect.gen(function* () {
    for (const was of ["named", "made"] as const) {
      const lab = yield* setup;
      const core = yield* lab.start;
      const { id } = yield* core.add(
        adding(lab, "One", was === "named" ? { priorities: ["normal", "off"] } : {}),
      );
      const call = yield* calling(lab, id, "download");
      if (was === "made") yield* core.prefer(id, [[1, "off"]]);
      let picked = false;
      lab.world.marking = Effect.suspend(() => {
        if (picked) return Effect.void;
        picked = true;
        return Effect.ignore(core.prefer(id, [[1, "normal"]]));
      });
      yield* Deferred.succeed(call.end, undefined);
      yield* until("goes on", () => {
        const c = lab.fake.calls.get(id);
        return c !== undefined && c !== call;
      });
      const next = lab.fake.calls.get(id)!;
      expect(next.what).toBe("download");
      yield* Deferred.succeed(next.end, undefined);
      yield* calling(lab, id, "share");
      expect(read(lab.at("in", "One", "b.bin"))).toBe(textOf(1, 20));
      yield* core.stop;
      good(lab);
    }
  }),
);

it.effect(
  "what is picked as its files are read through is fetched before it is called finished",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const { id } = yield* core.add(adding(lab, "One", { priorities: ["normal", "off"] }));
      yield* Deferred.succeed((yield* calling(lab, id, "download")).end, undefined);
      yield* calling(lab, id, "share");
      yield* core.check(id);
      const reads = yield* calling(lab, id, "compare");
      // It looks at the files once more as the program has read them.
      lab.world.looked = core.prefer(id, [[1, "normal"]]);
      yield* Deferred.succeed(reads.end, undefined);
      yield* Deferred.succeed((yield* calling(lab, id, "download")).end, undefined);
      yield* calling(lab, id, "share");
      expect(read(lab.at("in", "One", "b.bin"))).toBe(textOf(1, 20));
      yield* core.stop;
      good(lab);
    }),
);

it.effect("one that is turned off just as its download ends is the torrent's still", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One"));
    const loads = yield* calling(lab, id, "download");
    const [marks, go] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    lab.world.marking = Effect.andThen(Deferred.succeed(marks, undefined), Deferred.await(go));
    yield* Deferred.succeed(loads.end, undefined);
    yield* Deferred.await(marks);
    yield* core.pause([id]);
    yield* until("paused", () => core.now(id)._tag === "idle");
    lab.world.marking = Effect.void;
    yield* core.prefer(id, [[1, "off"]]);
    // To another drive each file goes as a copy, and what it was is looked at again.
    lab.world.crosses = true;
    yield* core.move(id, lab.at("to"));
    yield* until("there", () => isIn(core, id, lab.at("to")));
    yield* core.resume([id]);
    yield* Deferred.succeed((yield* calling(lab, id, "download")).end, undefined);
    yield* calling(lab, id, "share");
    yield* core.remove([id], "trash");
    yield* until("gone", () => fs.readdirSync(lab.at("to")).length === 0);
    expect(fs.readdirSync(lab.at("in"))).toEqual([]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "somebody else's file in a torrent's place ends its download, and it takes another name",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const { id } = yield* core.add(adding(lab, "One"));
      yield* calling(lab, id, "download");
      yield* quiet;
      fs.writeFileSync(lab.at("in", "One", "new"), "mine, private");
      fs.renameSync(lab.at("in", "One", "new"), lab.at("in", "One", "b.bin"));
      yield* TestClock.adjust("1 minute");
      yield* until("ended", () => Effect.map(core.get(id), (t) => t?.needs?.code === "another"));
      yield* TestClock.adjust("1 hour");
      yield* quiet;
      expect(lab.fake.calls.size).toBe(0);
      yield* core.resume([id]);
      yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
      const again = yield* calling(lab, id, "download");
      expect(again.torrent!.paths).toEqual(["a.bin", "b (2).bin"]);
      yield* Deferred.succeed(again.end, undefined);
      yield* calling(lab, id, "share");
      expect(read(lab.at("in", "One", "b.bin"))).toBe("mine, private");
      yield* core.stop;
      good(lab);
    }),
);

it.effect("a program that can't be started is tried a few times by all of them together", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    lab.fake.refuse(new SwarmFailed({ why: "program", raw: "" }));
    const core = yield* lab.start;
    const ids: Array<string> = [];
    for (const n of ["1", "2", "3", "4", "5"]) ids.push((yield* core.add(adding(lab, n))).id);
    yield* until("tried", () => lab.fake.opens() > 0);
    yield* quiet;
    const first = lab.fake.opens();
    expect(first).toBeLessThanOrEqual(2); // as many as go at once
    yield* quiet;
    expect(lab.fake.opens()).toBe(first);
    yield* TestClock.adjust("1 hour");
    yield* quiet;
    expect(lab.fake.opens()).toBeLessThanOrEqual(10);
    lab.fake.refuse(undefined);
    yield* core.resume(ids);
    yield* until("go", () => lab.fake.calls.size === 2);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("adding one that was only looked at starts it, and one being removed comes back", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const look = yield* core.add(adding(lab, "One", { glance: "a window" }));
    const add = yield* core.add(adding(lab, "One", { folder: lab.at("to") }));
    expect(add).toEqual({ id: look.id, joined: "anew" });
    const call = yield* calling(lab, add.id, "download");
    expect(call.torrent!.folder).toBe(lab.at("to", "One"));
    // Its removal is held up by a file that can't go.
    yield* core.pause([add.id]);
    yield* until("idle", () => core.now(add.id)._tag === "idle");
    lab.world.bin = false;
    yield* core.remove([add.id], "trash");
    yield* until("held", () => Effect.map(core.get(add.id), (t) => t?.needs !== undefined));
    yield* core.add(adding(lab, "One"));
    yield* core.resume([add.id]);
    yield* calling(lab, add.id, "download");
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "a magnet link's own files may be there, and a private one keeps to its own trackers",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      fs.mkdirSync(lab.at("in", "Mag"));
      fs.writeFileSync(lab.at("in", "Mag", "a.bin"), textOf(0, 10));
      fs.writeFileSync(lab.at("in", "Mag", "b.bin"), textOf(1, 20));
      const info = ben(infoOf("Mag", two, true));
      const hash = createHash("sha1").update(info).digest("hex");
      const link = `magnet:?xt=urn:btih:${hash}&tr=https%3A%2F%2Fown.example%2Fa`;
      const { id } = yield* core.add(
        adding(lab, "", {
          given: { _tag: "link", link },
          there: true,
          trackers: ["https://else.example/a", "https://own.example/a"],
        }),
      );
      const find = yield* calling(lab, hash, "find");
      yield* Deferred.succeed(find.end, info);
      yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
      yield* calling(lab, id, "share");
      expect((yield* core.get(id))?.trackers.map((t) => t.url)).toEqual(["https://own.example/a"]);
      yield* core.stop;
      good(lab);
    }),
);

it.effect("one failed start is one for all that wait for the program, not one for each", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const ids: Array<string> = [];
    for (const n of ["1", "2", "3", "4", "5", "6"]) ids.push(yield* finished(lab, core, n));
    yield* until("shared", () => lab.fake.calls.size === 6);
    lab.fake.refuse(new SwarmFailed({ why: "program", raw: "" }));
    const before = lab.fake.opens();
    yield* core.wayChanged;
    yield* until("tried", () => lab.fake.opens() > before);
    yield* quiet;
    expect(lab.fake.opens()).toBe(before + 1);
    lab.fake.refuse(undefined);
    yield* TestClock.adjust("5 seconds");
    yield* until("shared again", () => lab.fake.calls.size === 6);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("more of a finished torrent is fetched without mending what was changed in it", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One", { priorities: ["normal", "off"] }));
    yield* Deferred.succeed((yield* calling(lab, id, "download")).end, undefined);
    yield* calling(lab, id, "share");
    yield* core.stopSharing([id]);
    yield* until("ended", () => !lab.fake.calls.has(id));
    fs.appendFileSync(lab.at("in", "One", "a.bin"), "edited");
    yield* core.prefer(id, [[1, "normal"]]);
    yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs?.code === "changed"));
    yield* core.resume([id]);
    yield* quiet;
    expect((yield* core.get(id))?.needs?.code).toBe("changed");
    expect(read(lab.at("in", "One", "a.bin"))).toBe(`${textOf(0, 10)}edited`);
    // Left out, it is the person's own, and the rest goes on.
    yield* core.prefer(id, [[0, "off"]]);
    yield* core.resume([id]);
    yield* Deferred.succeed((yield* calling(lab, id, "download")).end, undefined);
    yield* calling(lab, id, "share");
    expect(read(lab.at("in", "One", "a.bin"))).toBe(`${textOf(0, 10)}edited`);
    expect(read(lab.at("in", "One", "b.bin"))).toBe(textOf(1, 20));
    yield* core.stop;
    good(lab);
  }),
);

it.effect("a file that is replaced while it is read through isn't shared", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const id = yield* finished(lab, core, "One");
    yield* calling(lab, id, "share");
    yield* core.check(id);
    const check = yield* calling(lab, id, "compare");
    yield* quiet;
    fs.writeFileSync(lab.at("in", "One", "new"), textOf(0, 10));
    fs.renameSync(lab.at("in", "One", "new"), lab.at("in", "One", "a.bin"));
    yield* Deferred.succeed(check.end, undefined);
    yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs?.code === "changed"));
    yield* quiet;
    expect(lab.fake.calls.size).toBe(0);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("an edge that is written again in a file that was there stops no download", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    fs.mkdirSync(lab.at("in", "One"));
    fs.writeFileSync(lab.at("in", "One", "a.bin"), textOf(0, 10));
    fs.writeFileSync(lab.at("in", "One", "b.bin"), "x".repeat(20));
    const { id } = yield* core.add(adding(lab, "One", { there: true }));
    yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
    const down = yield* calling(lab, id, "download");
    fs.writeFileSync(lab.at("in", "One", "a.bin"), textOf(0, 10), { flag: "r+" });
    yield* TestClock.adjust("2 minutes");
    yield* quiet;
    expect(lab.fake.calls.get(id)).toBe(down);
    yield* Deferred.succeed(down.end, undefined);
    // It is read through once before it is called finished.
    yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
    yield* calling(lab, id, "share");
    expect(read(lab.at("in", "One", "a.bin"))).toBe(textOf(0, 10));
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "a file that is there already and is edited as the rest still comes isn't called right",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const { id } = yield* core.add(adding(lab, "One"));
      const call = yield* calling(lab, id, "download");
      fs.writeFileSync(lab.at("in", "One", "a.bin"), textOf(0, 10), { flag: "r+" });
      lab.fake.there.set(id, [10, 3]);
      lab.world.marking = Effect.sync(() => fs.utimesSync(lab.at("in", "One", "a.bin"), 1e9, 1e9));
      for (const _ of [1, 2, 3]) {
        yield* TestClock.adjust("1 minute");
        yield* quiet;
      }
      expect(lab.fake.calls.get(id)).toBe(call);
      // It has the mark of what comes from the internet as soon as it is taken for whole,
      // though that gives it another time.
      expect(lab.world.marked).toEqual(["a.bin"]);
      fs.appendFileSync(lab.at("in", "One", "a.bin"), "edited");
      yield* TestClock.adjust("1 minute");
      yield* until("said", () => Effect.map(core.get(id), (t) => t?.needs?.code === "changed"));
      expect(read(lab.at("in", "One", "a.bin"))).toBe(`${textOf(0, 10)}edited`);
      yield* core.stop;
      good(lab);
    }),
);

it.effect(
  "what an earlier download left whole gets its mark as it is read through, a person's own never",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const { id } = yield* core.add(adding(lab, "One"));
      yield* calling(lab, id, "download");
      yield* core.pause([id]);
      yield* until("idle", () => core.now(id)._tag === "idle");
      fs.writeFileSync(lab.at("in", "One", "a.bin"), textOf(0, 10), { flag: "r+" });
      yield* core.check(id);
      yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
      yield* until("idle", () => core.now(id)._tag === "idle");
      expect(lab.world.marked).toEqual(["a.bin", "b.bin"]);
      // Read again, the one that is whole has it already.
      lab.world.marked.length = 0;
      yield* core.check(id);
      yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
      yield* until("idle", () => core.now(id)._tag === "idle");
      expect(lab.world.marked).toEqual(["b.bin"]);
      lab.world.marked.length = 0;
      fs.mkdirSync(lab.at("in", "Two"), { recursive: true });
      fs.writeFileSync(lab.at("in", "Two", "a.bin"), textOf(0, 10));
      const two = yield* core.add({ ...adding(lab, "Two"), there: true });
      yield* Deferred.succeed((yield* calling(lab, two.id, "compare")).end, undefined);
      yield* calling(lab, two.id, "download");
      expect(lab.world.marked).toEqual([]);
      yield* core.stop;
      good(lab);
    }),
);

it.effect("a read-through that ends as it marks calls nothing whole that has no mark", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One"));
    yield* calling(lab, id, "download");
    yield* core.pause([id]);
    yield* until("idle", () => core.now(id)._tag === "idle");
    fs.writeFileSync(lab.at("in", "One", "a.bin"), textOf(0, 10), { flag: "r+" });
    lab.world.marking = Effect.never;
    yield* core.check(id);
    yield* until("marking", () => lab.world.marked.length > 0);
    yield* core.stop;
    lab.world.marking = Effect.void;
    lab.world.marked.length = 0;
    const again = yield* lab.start;
    yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
    yield* until("idle", () => again.now(id)._tag === "idle");
    expect((yield* again.files(id)).map((f) => f.whole)).toEqual([true, false]);
    expect(lab.world.marked).toContain("a.bin");
    yield* again.stop;
    good(lab);
  }),
);

it.effect("a file that is edited as it gets its mark isn't taken for right", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One"));
    yield* calling(lab, id, "download");
    yield* core.pause([id]);
    yield* until("idle", () => core.now(id)._tag === "idle");
    const a = lab.at("in", "One", "a.bin");
    fs.writeFileSync(a, textOf(0, 10), { flag: "r+" });
    lab.world.marking = Effect.sync(() => fs.writeFileSync(a, "EDITEDEDIT", { flag: "r+" }));
    yield* core.check(id);
    yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
    yield* until("idle", () => core.now(id)._tag === "idle");
    expect((yield* core.files(id)).map((f) => f.whole)).toEqual([false, false]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("copies on another drive get the mark again, also of an unfinished torrent", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    lab.world.crosses = true;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One"));
    yield* calling(lab, id, "download");
    fs.writeFileSync(lab.at("in", "One", "a.bin"), textOf(0, 10), { flag: "r+" });
    lab.fake.there.set(id, [10, 3]);
    for (const _ of [1, 2, 3]) {
      yield* TestClock.adjust("1 minute");
      yield* quiet;
    }
    expect((yield* core.files(id)).map((f) => f.whole)).toEqual([true, false]);
    expect(lab.world.marked).toEqual(["a.bin"]);
    lab.world.marked.length = 0;
    // Arroxy ends as it marks the first copy, and the move goes on with the next start.
    lab.world.marking = Effect.never;
    yield* core.move(id, lab.at("to"));
    yield* until("marking", () => lab.world.marked.length > 0);
    yield* core.stop;
    lab.world.marked.length = 0;
    // The mark may set the time of a file, which is no change of it.
    lab.world.marking = Effect.sync(() => {
      for (const f of fs.readdirSync(lab.at("to"), { recursive: true, encoding: "utf8" }))
        if (f.endsWith(".moving")) fs.utimesSync(lab.at("to", f), 1e9, 1e9);
    });
    const again = yield* lab.start;
    yield* until("there", () => isIn(again, id, lab.at("to")));
    expect(lab.world.marked).toEqual([textOf(0, 10)]);
    yield* calling(lab, id, "download");
    yield* TestClock.adjust("1 minute");
    yield* quiet;
    expect((yield* again.files(id)).map((f) => f.whole)).toEqual([true, false]);
    expect((yield* again.get(id))?.needs).toBeUndefined();
    yield* again.stop;
    good(lab);
  }),
);

it.effect("somebody's file in the place of an unfinished one gets no mark", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One"));
    yield* calling(lab, id, "download");
    yield* core.pause([id]);
    yield* until("idle", () => core.now(id)._tag === "idle");
    const a = lab.at("in", "One", "a.bin");
    fs.writeFileSync(`${a}.new`, "somebody's");
    fs.renameSync(`${a}.new`, a);
    yield* core.check(id);
    yield* calling(lab, id, "compare");
    expect(lab.world.marked).toEqual(["b.bin"]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("who may be asked what a link holds changes as it is asked", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const hash = "ab".repeat(20);
    const url = "https://tracker.example/a";
    const link = `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent(url)}`;
    const { id } = yield* core.add(adding(lab, "", { given: { _tag: "link", link } }));
    const first = yield* calling(lab, hash, "find");
    const other = (what: string, than: unknown) =>
      until(what, () => {
        const c = lab.fake.calls.get(hash);
        return c !== undefined && c !== than;
      });
    yield* core.tune(id, { dht: false });
    yield* other("without DHT", first);
    const second = lab.fake.calls.get(hash);
    // What has no say in it leaves the search alone.
    yield* core.tune(id, { dht: false, down: 5 });
    yield* quiet;
    expect(lab.fake.calls.get(hash)).toBe(second);
    lab.world.settings = { ...lab.world.settings, peerExchange: false };
    yield* core.settingsChanged;
    yield* other("without peer exchange", second);
    const trackers = [{ url, tier: 0 }];
    expect(lab.fake.asked).toEqual([
      { trackers, dht: true, peerExchange: true },
      { trackers, dht: false, peerExchange: true },
      { trackers, dht: false, peerExchange: false },
    ]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("a person's own files have no mark after they were copied either", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    lab.world.crosses = true;
    const core = yield* lab.start;
    fs.mkdirSync(lab.at("in", "Two"));
    fs.writeFileSync(lab.at("in", "Two", "a.bin"), textOf(0, 10));
    fs.writeFileSync(lab.at("in", "Two", "b.bin"), textOf(1, 20));
    const { id } = yield* core.add({ ...adding(lab, "Two"), there: true });
    yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
    yield* calling(lab, id, "share");
    yield* core.move(id, lab.at("to"));
    yield* until("there", () => isIn(core, id, lab.at("to")));
    yield* calling(lab, id, "share");
    expect(lab.world.marked).toEqual([]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("one that is marked as its torrent finishes is no changed file", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One"));
    const call = yield* calling(lab, id, "download");
    fs.writeFileSync(lab.at("in", "One", "a.bin"), textOf(0, 10), { flag: "r+" });
    const marking = yield* Deferred.make<void>();
    let n = 0;
    const isFirst = () => n++ === 0;
    lab.world.marking = Effect.suspend(() =>
      isFirst()
        ? Effect.andThen(
            Deferred.await(marking),
            Effect.sync(() => fs.utimesSync(lab.at("in", "One", "a.bin"), 1e9, 1e9)),
          )
        : Effect.void,
    );
    const opening = yield* Effect.forkChild(core.mark(id, 0));
    yield* quiet;
    yield* Deferred.succeed(call.end, undefined);
    yield* calling(lab, id, "share");
    yield* Deferred.succeed(marking, undefined);
    yield* Fiber.join(opening);
    for (const _ of [1, 2, 3]) {
      yield* TestClock.adjust("1 minute");
      yield* quiet;
    }
    expect((yield* core.get(id))?.needs).toBeUndefined();
    expect(core.now(id)._tag).toBe("running");
    yield* core.stop;
    good(lab);
  }),
);

it.effect("a file that is edited as an unfinished torrent is read through is read once more", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const { id } = yield* core.add(adding(lab, "One"));
    yield* calling(lab, id, "download");
    yield* core.pause([id]);
    yield* until("idle", () => core.now(id)._tag === "idle");
    fs.writeFileSync(lab.at("in", "One", "a.bin"), textOf(0, 10), { flag: "r+" });
    lab.fake.meanwhile = () => fs.utimesSync(lab.at("in", "One", "a.bin"), 1e9, 1e9);
    yield* core.check(id);
    yield* Deferred.succeed((yield* calling(lab, id, "compare")).end, undefined);
    yield* until("idle", () => core.now(id)._tag === "idle");
    lab.fake.forgotten.length = 0;
    yield* core.resume([id]);
    yield* calling(lab, id, "download");
    expect(lab.fake.forgotten).toEqual([id]);
    yield* core.stop;
    good(lab);
  }),
);

it.effect("nothing is moved to where the computer starts things from, or named to be there", () =>
  Effect.gen(function* () {
    const lab = yield* setup;
    const core = yield* lab.start;
    const why = (e: Effect.Effect<unknown, unknown>) =>
      Effect.map(Effect.flip(e), (x) => (x as { readonly why?: string }).why);
    expect(yield* why(core.add(adding(lab, "One", { folder: lab.at("barred") })))).toBe("barred");
    const id = yield* finished(lab, core, "One");
    expect(yield* why(core.move(id, lab.at("barred", "in")))).toBe("barred");
    expect(yield* core.get(id)).toMatchObject({ folder: lab.at("in"), paused: false });
    // One that became such a place since it was picked ends the search for a name.
    const starts = lab.at("Library", "LaunchAgents");
    fs.mkdirSync(starts, { recursive: true });
    fs.symlinkSync(starts, lab.at("link"), "junction");
    yield* core.move(id, lab.at("link"));
    yield* until("refused", () => Effect.map(core.get(id), (t) => t?.needs?.of === "move"));
    expect(fs.readdirSync(starts)).toEqual([]);
    yield* core.resume([id]);
    fs.rmSync(starts, { recursive: true });
    // A stranger's name beside the folder the person picked makes one of the two.
    const folder = lab.at("Library");
    const named = yield* core.add(adding(lab, "LaunchAgents", { folder }));
    expect((yield* calling(lab, named.id, "download")).torrent!.folder).not.toBe(
      lab.at("Library", "LaunchAgents"),
    );
    expect(fs.existsSync(lab.at("Library", "LaunchAgents"))).toBe(false);
    yield* core.stop;
    good(lab);
  }),
);

it.effect(
  "a move that had begun to where the computer starts things from waits, and is looked at now and then",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const id = yield* finished(lab, core, "One");
      yield* core.stop;
      // Cut off as it began, its folder since become such a place.
      const db = new DatabaseSync(lab.at("data", "arroxy.db"));
      db.prepare("UPDATE torrents SET moving = ? WHERE id = ?").run(lab.at("barred"), id);
      db.prepare(
        "UPDATE torrents_places SET to_folder = ?, to_top = top, by = 'rename' WHERE torrent = ?",
      ).run(lab.at("barred"), id);
      db.close();
      const again = yield* lab.start;
      yield* until("waits", () => Effect.map(again.get(id), (t) => t?.needs?.code === "folder"));
      yield* quiet;
      const from = lab.changes.length;
      yield* quiet;
      expect(lab.changes.length).toBe(from);
      expect(yield* again.get(id)).toMatchObject({
        moving: lab.at("barred"),
        needs: { until: expect.any(Number) },
      });
      expect(read(lab.at("in", "One", "a.bin"))).toBe(textOf(0, 10));
      yield* again.stop;
      good(lab);
    }),
);

it.effect(
  "a reading that says another state is told as a change, and the same one not at all",
  () =>
    Effect.gen(function* () {
      const lab = yield* setup;
      const core = yield* lab.start;
      const { id } = yield* core.add(adding(lab, "One"));
      const call = yield* calling(lab, id, "download");
      yield* call.tell({ doing: "reading" });
      const told = (r: Parameters<typeof call.tell>[0]) =>
        Effect.gen(function* () {
          const from = lab.changes.length;
          yield* call.tell(r);
          return lab.changes.slice(from);
        });
      expect(yield* told({ doing: "reading", done: 5 })).toEqual([`${id} on`]);
      expect(yield* told({ doing: "reading", done: 5 })).toEqual([]);
      expect(yield* told({ doing: "fetching", done: 5 })).toEqual([id]);
      yield* core.stop;
      good(lab);
    }),
);

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { Clock, Deferred, Effect, Fiber, Option, Queue } from "effect";
import { TestClock } from "effect/testing";
import type { Report } from "@arroxy/engine/downloader";
import type { About, Inspected, Make, MakeDone, Processor, Tags } from "@arroxy/engine/processor";
import type { Catalog, ProcessorError, ToolName, ToolRef } from "@arroxy/engine/values";
import { fileOps, type Flushed, makeFiles as filesWith, Offline } from "../src/files.ts";
import { folderFull, type FolderState, makeHost, pathOps } from "../src/host.ts";
import {
  decide,
  encodeOf,
  onEncoder,
  type EncoderNumbers,
  type Made,
  makeMedia,
  type PassEnded,
  type PassInput,
  shortBy,
  type TagSource,
  tagsOf,
} from "../src/media.ts";
import { asksOf } from "../src/lyrics.ts";
import type { SoundTracks } from "../src/planner.ts";
import { MAX_CAPTION_BYTES, type OutputInput } from "../src/media-outputs.ts";
import type { Ended, Hold } from "../src/model.ts";
import { now } from "../src/time.ts";
import { fixedMounts } from "./mounts.ts";
import { manualTimers } from "./timers.ts";

const tick = () => new Promise<void>((done) => setImmediate(done));
const realOps = { ...fileOps };

const hostOf = () => makeHost(() => Effect.void, undefined, { mounts: fixedMounts });

// What a pass makes, decided from the inspected inputs alone.
const input = (more: Partial<PassInput> = {}): PassInput => ({
  files: [
    { path: "/w/picture.mp4", parts: ["picture"] },
    { path: "/w/sound.webm", parts: ["sound"] },
  ],
  room: 0,
  made: "video",
  parts: ["picture", "sound"],
  languages: {},
  container: { video: "mp4" },
  bitrate: 192_000,
  work: "/w",
  ...more,
});

// Media's deps, for a test that reads none of them.
const quiet = { onProgress: () => Effect.void, onKey: () => Effect.void, stamp: now };

it.effect(
  "reads the item a file's tags name: Arroxy's key first, else the item its link names by the site's rules",
  () =>
    Effect.gen(function* () {
      const abouts: Readonly<Record<string, About>> = {
        "/m/keyed.mp4": { item: "example/v/1", link: "https://example.test/v/2" },
        "/m/linked.mp3": { link: "https://example.test/v/2" },
        "/m/bare.opus": {},
      };
      const processor: Processor = {
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            look: ({ path: p }) =>
              Effect.succeed({ about: abouts[p] ?? {}, inspected: { streams: [] } }),
          })),
      };
      const ffmpeg = { tool: "ffmpeg" as const, version: "8.0", dir: "/t", files: {} };
      const media = yield* makeMedia(
        { ...hostOf(), readyTool: () => Effect.succeed(ffmpeg) },
        quiet,
        processor,
      );
      const byLink = (link: string) =>
        link === "https://example.test/v/2" ? { site: "example", id: "v/2" } : undefined;
      expect(yield* media.keyOf("/m/keyed.mp4", byLink)).toEqual({ site: "example", id: "v/1" });
      expect(yield* media.keyOf("/m/linked.mp3", byLink)).toEqual({ site: "example", id: "v/2" });
      expect(yield* media.keyOf("/m/bare.opus", byLink)).toBeUndefined();
      // As a file in the person's own folder is read.
      expect(yield* media.lookAt("/m/linked.mp3", byLink)).toMatchObject({
        _tag: "read",
        item: { site: "example", id: "v/2", link: "https://example.test/v/2" },
      });
      expect(yield* media.lookAt("/m/bare.opus", byLink)).toEqual({
        _tag: "read",
        kind: "audio",
        holds: { arrived: {} },
        catalog: {},
      });
    }).pipe(Effect.scoped),
);

it.effect("a song's lyrics are asked for by the artist its site names, never its uploader", () =>
  Effect.gen(function* () {
    let tagged: string | undefined;
    const processor: Processor = {
      ...breaking,
      open: () =>
        Effect.map(breaking.open(), (inst) => ({
          ...inst,
          inspect: () =>
            Effect.succeed({
              duration: 200,
              ...(tagged === undefined ? {} : { song: { artist: tagged } }),
              streams: [{ index: 0, kind: "sound" as const, codec: "aac" as const }],
            }),
        })),
    };
    const ffmpeg = { tool: "ffmpeg" as const, version: "8.0", dir: "/t", files: {} };
    const media = yield* makeMedia(
      { ...hostOf(), readyTool: () => Effect.succeed(ffmpeg) },
      quiet,
      processor,
    );
    const asks = (catalog: object) =>
      Effect.map(
        media.songOf(
          {
            files: [{ path: "/m/song.m4a", parts: ["sound"] }],
            ...(tagged === undefined ? {} : { own: "unrecorded" as const }),
          },
          { catalog: { title: "A Song", ...catalog }, link: "https://example.test/v/1" },
        ),
        (song) => asksOf(song!),
      );
    expect(yield* asks({ artist: "Someone", uploader: "A Channel" })).toEqual([
      { title: "A Song", artist: "Someone", seconds: 200 },
    ]);
    expect(yield* asks({ uploader: "A Channel" })).toEqual([]);
    // A file Arroxy tagged with the uploader, before it kept what a file said.
    tagged = "A Channel";
    expect(yield* asks({ uploader: "A Channel" })).toEqual([]);
  }).pipe(Effect.scoped),
);

// A processor whose make writes part of its output, then fails, as FFmpeg
// does when a stream breaks mid-way.
const breaking: Processor = {
  id: "breaking",
  tools: ["ffmpeg"],
  open: () =>
    Effect.succeed({
      inspect: ({ path: p }) =>
        Effect.succeed({
          streams: p.endsWith("picture.mp4")
            ? [{ index: 0, kind: "picture" as const, codec: "h264" as const }]
            : [{ index: 0, kind: "sound" as const, codec: "aac" as const }],
        }),
      make: ({ make }) =>
        Effect.suspend(() => {
          fs.writeFileSync(make.output, "half a file");
          return Effect.fail({ _tag: "engine_error", code: "broken", class: "final" } as never);
        }),
      look: () => Effect.succeed({ about: {}, inspected: { streams: [] } }),
      still: () => Effect.void,
      words: () => Effect.succeed(""),
      loudness: () => Effect.succeed(undefined),
      keyframes: () => Effect.succeed({ times: [] }),
      starts: () => Effect.void,
      encoders: () => Effect.succeed([]),
      trial: () => Effect.void,
    }),
};

// A processor whose make writes part of its output, says so, then runs
// until it is stopped.
const endless = (wrote: Deferred.Deferred<void>): Processor => ({
  ...breaking,
  open: () =>
    Effect.map(breaking.open(), (inst) => ({
      ...inst,
      make: ({ make }) =>
        Effect.andThen(
          Effect.sync(() => fs.writeFileSync(make.output, "half a file")),
          Effect.andThen(Deferred.succeed(wrote, undefined), Effect.never),
        ),
    })),
});

// A merge of a picture and a sound in a work folder of its own, run by the
// processor `make` builds, which may signal `wrote`.
const passWith = (
  make: (wrote: Deferred.Deferred<void>) => Processor,
  more: (work: string) => Partial<PassInput> = () => ({}),
  // The work folder an earlier one left; a new one else.
  left?: string,
) =>
  Effect.gen(function* () {
    const work =
      left ??
      (yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      ));
    for (const f of ["picture.mp4", "sound.m4a"]) fs.writeFileSync(path.join(work, f), "x");
    const base = hostOf();
    const host = {
      ...base,
      ensureTool: () =>
        Effect.succeed({
          _tag: "ready" as const,
          ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
        }),
    };
    const wrote = yield* Deferred.make<void>();
    const media = yield* makeMedia(host, quiet, make(wrote));
    const ended = yield* Deferred.make<PassEnded>();
    const step = { task: "t1", epoch: 1, kind: "pass" } as const;
    yield* media.pass(
      step,
      input({
        files: [
          { path: path.join(work, "picture.mp4"), parts: ["picture"] },
          { path: path.join(work, "sound.m4a"), parts: ["sound"] },
        ],
        work,
        ...more(work),
      }),
      (e) => Deferred.succeed(ended, e),
    );
    return { work, wrote, media, step, ended };
  });

// A processor's failure that passes by itself, run by a Media whose
// processor answers each merge from `script` in turn: `backoff`; `later`,
// a backoff the processor says lasts 90 s; `final`, a failure that
// doesn't pass; `ok`; `wait`, which holds the merge until `release` and
// then fails as `backoff`; `lag`, the same until `lagging`; or `slow`,
// which writes its output at `release` and succeeds at `lagging`; or
// `missing`, FFmpeg's file gone as it starts, as antivirus quarantine
// leaves it; or `refused`, FFmpeg the system won't run.  `keys`
// are the keys Media wakes; `disk.full` fills the work folder's disk;
// `inspecting.busy` fails the next inspect as `backoff`;
// `inspecting.refused`: the system won't run FFmpeg outside a merge either;
// `ready`: the FFmpeg to run; `inUse`: those held for a run now.
const flaky = (
  script: Array<
    "backoff" | "later" | "final" | "ok" | "wait" | "lag" | "slow" | "missing" | "refused"
  >,
) =>
  Effect.gen(function* () {
    const work = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    for (const f of ["picture.mp4", "sound.m4a"]) fs.writeFileSync(path.join(work, f), "x");
    const release = yield* Deferred.make<void>();
    const lagging = yield* Deferred.make<void>();
    const inspecting = { busy: false, refused: false };
    // Each make as it begins.
    const making = yield* Queue.unbounded<void>();
    const busy = { _tag: "engine_error", code: "busy", class: { _tag: "backoff" } } as const;
    const processor: Processor = {
      ...breaking,
      open: () =>
        Effect.map(breaking.open(), (inst) => ({
          ...inst,
          starts: (a) =>
            inspecting.refused
              ? Effect.fail({
                  _tag: "spawn_error",
                  tool: "ffmpeg",
                  reason: "ffmpeg.exe won't run (0xc0e90002)",
                  refused: true,
                } as unknown as ProcessorError)
              : inst.starts(a),
          inspect: (a) => {
            if (!inspecting.busy) return inst.inspect(a);
            inspecting.busy = false;
            return Effect.fail(busy);
          },
          make: ({ make }) =>
            Effect.suspend((): Effect.Effect<MakeDone, ProcessorError> => {
              Queue.offerUnsafe(making, undefined);
              const next = script.shift();
              if (next === "ok")
                return Effect.sync(() => (fs.writeFileSync(make.output, "made"), {}));
              if (next === "later")
                return Effect.fail({ ...busy, class: { _tag: "backoff", after: 90_000 } } as const);
              if (next === "final")
                return Effect.fail({ ...busy, class: { _tag: "final" } } as const);
              if (next === "missing")
                return Effect.fail({
                  _tag: "spawn_error",
                  tool: "ffmpeg",
                  reason: `missing ${path.join(work, "ffmpeg")}`,
                } as unknown as ProcessorError);
              if (next === "refused")
                return Effect.fail({
                  _tag: "spawn_error",
                  tool: "ffmpeg",
                  reason: "ffmpeg.exe won't run (0xc0e90002)",
                  refused: true,
                } as unknown as ProcessorError);
              if (next === "slow")
                return Deferred.await(release).pipe(
                  Effect.andThen(Effect.sync(() => fs.writeFileSync(make.output, "made"))),
                  Effect.andThen(Deferred.await(lagging)),
                  Effect.as({}),
                );
              if (next === "lag") return Effect.andThen(Deferred.await(lagging), Effect.fail(busy));
              if (next === "wait")
                return Effect.andThen(Deferred.await(release), Effect.fail(busy));
              return Effect.fail(busy);
            }),
        })),
    };
    const ready = { tool: "ffmpeg" as const, version: "1", dir: work, files: {} };
    const base = hostOf();
    const disk = { full: false };
    const inUse: Array<string> = [];
    const host = {
      ...base,
      runFolderState: (folder: string, at: number, need = 0): Effect.Effect<FolderState> =>
        disk.full
          ? Effect.succeed({
              _tag: "hold",
              state: "full",
              free: 0,
              hold: folderFull(folder, at, need),
            })
          : base.runFolderState(folder, at, need),
      ensureTool: () =>
        Effect.succeed({
          _tag: "ready" as const,
          ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
        }),
      readyTool: () => Effect.succeed({ ...ready }),
      versionSetUp: () => Effect.succeed(ready.version),
      inUse: (refs: ReadonlyArray<ToolRef>) =>
        Effect.acquireRelease(
          Effect.sync(() => void inUse.push(...refs.map((r) => `${r.tool} ${r.version}`))),
          () => Effect.sync(() => void inUse.pop()),
        ),
    };
    const keys = yield* Queue.unbounded<string>();
    const media = yield* makeMedia(
      host,
      { onProgress: () => Effect.void, onKey: (k) => Queue.offer(keys, k), stamp: now },
      processor,
    );
    // Each task has a work folder of its own, as Tasks gives it.
    const merge = (task: string) => {
      const own = path.join(work, task);
      fs.mkdirSync(own, { recursive: true });
      return input({
        files: [
          { path: path.join(work, "picture.mp4"), parts: ["picture"] },
          { path: path.join(work, "sound.m4a"), parts: ["sound"] },
        ],
        work: own,
      });
    };
    // Offers task `task`'s pass: its hold, or, once it started, its end.
    // A started pass is let reach the processor's make, or end, before this
    // answers, so passes take the script's turns in the order offered.
    const pass = (task: string, tryAt?: number) =>
      Effect.gen(function* () {
        const ended = yield* Deferred.make<PassEnded>();
        const step = { task, epoch: 1, kind: "pass" } as const;
        const r = yield* media.pass(step, merge(task), (e) => Deferred.succeed(ended, e), tryAt);
        if (r._tag === "started")
          yield* Effect.raceFirst(Queue.take(making), Effect.asVoid(Deferred.await(ended)));
        return { r, step, ended: Deferred.await(ended) };
      });
    return { media, pass, keys, release, lagging, disk, inspecting, ready, inUse };
  });
const S = 1_000_000; // a second, in the core's microseconds
// The hold a pass ended with.
const holdOf = (e: PassEnded): Hold => {
  if (e._tag !== "hold") throw new Error(`ended ${e._tag}, not held`);
  return e.hold;
};
const lengthOf = (h: Hold) => h.until! - h.since;
const after = (h: Hold) => TestClock.adjust(`${lengthOf(h) / 1000} millis`);

// A newer version set up meanwhile deletes the older once nothing holds it.
it.effect("a pass holds the version of FFmpeg it runs until it ends", () =>
  Effect.gen(function* () {
    const { pass, release, inUse } = yield* flaky(["wait"]);
    const { ended } = yield* pass("t1");
    expect(inUse).toEqual(["ffmpeg 1"]);
    yield* Deferred.succeed(release, undefined);
    yield* ended;
    expect(inUse).toEqual([]);
  }).pipe(Effect.scoped),
);

// FFmpeg exits 0 on a source cut short, so a file shorter than the pass was
// asked to keep is the only sign: the pass fails, never delivering it.
it.effect("a pass whose file is much shorter than asked fails short_output", () =>
  Effect.gen(function* () {
    const work = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    for (const f of ["picture.mp4", "sound.m4a"]) fs.writeFileSync(path.join(work, f), "x");
    const lengths = { [path.join(work, "picture.mp4")]: 60, [path.join(work, "sound.m4a")]: 60 };
    const processor: Processor = {
      ...breaking,
      open: () =>
        Effect.map(breaking.open(), (inst) => ({
          ...inst,
          inspect: (a) =>
            Effect.map(inst.inspect(a), (i) => ({ ...i, duration: lengths[a.path] ?? 18 })),
          make: ({ make }) => Effect.sync(() => (fs.writeFileSync(make.output, "made"), {})),
        })),
    };
    const base = hostOf();
    const host = {
      ...base,
      ensureTool: () =>
        Effect.succeed({
          _tag: "ready" as const,
          ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
        }),
    };
    const media = yield* makeMedia(
      host,
      { onProgress: () => Effect.void, onKey: () => Effect.void, stamp: now },
      processor,
    );
    const own = path.join(work, "t1");
    fs.mkdirSync(own, { recursive: true });
    const ended = yield* Deferred.make<PassEnded>();
    yield* media.pass(
      { task: "t1", epoch: 1, kind: "pass" },
      input({
        files: [
          { path: path.join(work, "picture.mp4"), parts: ["picture"] },
          { path: path.join(work, "sound.m4a"), parts: ["sound"] },
        ],
        work: own,
      }),
      (e) => Deferred.succeed(ended, e),
    );
    expect(yield* Deferred.await(ended)).toMatchObject({
      _tag: "failed",
      failure: { code: "short_output", params: { tool: "breaking", asked: 60, got: 18 } },
    });
    expect(shortBy(46, 45.8)).toBeUndefined();
    expect(shortBy(undefined, 5)).toBeUndefined();
  }).pipe(Effect.scoped),
);

// Bug: any file the tool couldn't read was taken for a corrupt download:
// one it named no file for, the pass's own output, or a file the pass wrote
// itself, deleting it, or nothing, and spending the one fetch again on it.
it.effect(
  "a pass sends back to be fetched again only a file its fetch made that the tool couldn't read; one the tool names no file for, a file the pass wrote and the pass's own output fail it with the tool's words, by the tool's own name",
  () =>
    Effect.gen(function* () {
      const fails = (
        e: (work: string) => ProcessorError,
        at: "make" | "output" = "make",
      ): Processor => ({
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            inspect: (a) =>
              at === "output" && path.basename(a.path).startsWith("media.")
                ? Effect.fail(e(path.dirname(a.path)))
                : inst.inspect(a),
            make: ({ make }) =>
              at === "output"
                ? Effect.sync(() => (fs.writeFileSync(make.output, "made"), {}))
                : Effect.fail(e(path.dirname(make.output))),
          })),
      });
      const corrupt = (params?: { path: string }): ProcessorError => ({
        _tag: "engine_error",
        code: "corrupt_input",
        class: { _tag: "final" },
        ...(params === undefined ? {} : { params }),
        said: "Invalid data found when processing input",
      });
      const endOf = (processor: Processor) =>
        Effect.flatMap(
          passWith(() => processor),
          (p) => Effect.map(Deferred.await(p.ended), (e) => ({ e, work: p.work })),
        );
      const passFails = {
        _tag: "failed",
        failure: {
          code: "pass_failed",
          params: {
            tool: "breaking",
            output: "media",
            said: "Invalid data found when processing input",
          },
        },
      };
      expect((yield* endOf(fails(() => corrupt()))).e).toEqual(passFails);
      expect(
        (yield* endOf(fails((w) => corrupt({ path: path.join(w, "embed.0.en.srt") })))).e,
      ).toEqual(passFails);
      expect(
        (yield* endOf(
          fails(
            () => ({
              _tag: "engine_error",
              code: "unreadable",
              class: { _tag: "final" },
              said: "Invalid data found when processing input",
            }),
            "output",
          ),
        )).e,
      ).toEqual(passFails);
      const fetched = yield* endOf(fails((w) => corrupt({ path: path.join(w, "sound.m4a") })));
      expect(fetched.e).toEqual({
        _tag: "corrupt",
        path: path.join(fetched.work, "sound.m4a"),
        failure: {
          code: "pass_failed",
          params: {
            tool: "breaking",
            output: "media",
            said: "Invalid data found when processing input",
          },
        },
      });
    }).pipe(Effect.scoped),
);

// Bug: a pass whose FFmpeg file was gone as it started failed for good,
// where a fetch tries again and its next `ensureTool` sets the tool up again.
// Bug: one whose FFmpeg Windows refused said only that FFmpeg couldn't make
// the file.
it.effect(
  "a pass whose tool's file is gone as it starts tries again, never failing, and one whose tool the system refuses to run fails, naming the tool",
  () =>
    Effect.gen(function* () {
      const { pass } = yield* flaky(["missing", "ok", "refused"]);
      const held = holdOf(yield* (yield* pass("t1")).ended);
      expect(held).toMatchObject({ code: "processor_backoff" });
      yield* after(held);
      expect(yield* (yield* pass("t1")).ended).toMatchObject({ _tag: "done" });
      expect(yield* (yield* pass("t2")).ended).toMatchObject({
        _tag: "failed",
        failure: { code: "tool_refused", params: { tool: "ffmpeg" } },
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "once the system refuses FFmpeg twice, a download that needs it is told so, until one asked for later finds it running or another FFmpeg is the one to run",
  () =>
    Effect.gen(function* () {
      const { media, pass, inspecting, ready } = yield* flaky(["refused", "refused", "refused"]);
      const told = {
        _tag: "failed",
        failure: { code: "tool_refused", params: { tool: "ffmpeg" } },
      };
      const asks = Effect.flatMap(Clock.currentTimeMillis, (ms) => media.refused(ms * 1000));
      expect(yield* asks).toBeUndefined();
      yield* (yield* pass("t1")).ended;
      // A passing refusal, such as Windows short of memory, fails that one alone.
      expect(yield* asks).toBeUndefined();
      yield* (yield* pass("t2")).ended;
      inspecting.refused = true;
      const before = (yield* Clock.currentTimeMillis) * 1000;
      expect(yield* asks).toMatchObject(told);
      inspecting.refused = false;
      // A Retry a moment later waits its turn, where it failed untried.
      yield* TestClock.adjust("1 second");
      const soon = yield* asks;
      expect(soon).toMatchObject({ _tag: "hold", hold: { code: "processor_backoff" } });
      yield* after(holdOf(soon as never));
      // Windows shows a message at each start, so nothing asked before starts it.
      expect(yield* media.refused(before)).toMatchObject(told);
      expect(yield* asks).toBeUndefined();
      yield* (yield* pass("t3")).ended;
      inspecting.refused = true;
      expect(yield* asks).toMatchObject(told);
      ready.version = "the user's own";
      expect(yield* asks).toBeUndefined();
    }).pipe(Effect.scoped),
);

it.effect(
  "Try now lets one pass at a time through a processor's backoff, a trial that ends otherwise passing it on and one that fails again spending every earlier Try now",
  () =>
    Effect.gen(function* () {
      const { media, pass, keys, release } = yield* flaky([
        "backoff",
        "wait",
        "final",
        "wait",
        "ok",
        "ok",
      ]);
      const first = holdOf(yield* (yield* pass("t1")).ended);
      yield* TestClock.adjust("1 second");
      // A Try now newer than the backoff's start passes it, one at a time.
      const trial = yield* pass("t2", 1 * S);
      expect(trial.r).toEqual({ _tag: "started" });
      expect((yield* pass("t3", 1 * S)).r).toEqual({ _tag: "hold", hold: first });
      // Stopped by a pause, or failed for another reason, the trial lets the
      // next Try now through.
      yield* media.stop(trial.step);
      expect(yield* Queue.take(keys)).toBe(first.keys[0]);
      const failing = yield* pass("t3", 1 * S);
      expect(failing.r).toEqual({ _tag: "started" });
      expect(yield* failing.ended).toMatchObject({ _tag: "failed" });
      expect(yield* Queue.take(keys)).toBe(first.keys[0]);
      const next = yield* pass("t4", 1 * S);
      expect(next.r).toEqual({ _tag: "started" });
      yield* TestClock.adjust("1 second");
      yield* Deferred.succeed(release, undefined);
      // It failed again: longer, and every earlier Try now is spent.
      const again = holdOf(yield* next.ended);
      expect(again.since).toBe(2 * S);
      expect(lengthOf(again)).toBeGreaterThan(lengthOf(first));
      expect((yield* pass("t3", 1 * S)).r).toEqual({ _tag: "hold", hold: again });
      expect(yield* (yield* pass("t3", 3 * S)).ended).toMatchObject({ _tag: "done" });
      expect(yield* Queue.take(keys)).toBe(first.keys[0]);
      expect(yield* (yield* pass("t1")).ended).toMatchObject({ _tag: "done" });
    }).pipe(Effect.scoped),
);

// A site may serve a caption track of any size, which read whole would
// exhaust the core.
it.effect(
  "a pass leaves out a subtitle track too large to read, saying so, and still makes the media with the rest",
  () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const making = (): Processor => ({
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            make: (m) =>
              Effect.sync(() => {
                asked.push(JSON.stringify(m));
                fs.writeFileSync(m.make.output, "made");
                return {};
              }),
          })),
      });
      const p = yield* passWith(making, (work) => {
        const cue = "1\n00:00:01,000 --> 00:00:02,000\nOne\n\n";
        fs.writeFileSync(path.join(work, "big.en.srt"), cue + " ".repeat(MAX_CAPTION_BYTES));
        fs.writeFileSync(
          path.join(work, "small.de.srt"),
          "1\n00:00:01,000 --> 00:00:02,000\nEins\n",
        );
        return {
          container: { video: "mkv" },
          embed: {
            subtitles: [
              { path: path.join(work, "big.en.srt"), language: "en", automatic: false },
              { path: path.join(work, "small.de.srt"), language: "de", automatic: false },
            ],
          },
        };
      });
      const end = yield* Deferred.await(p.ended);
      expect(end).toMatchObject({
        _tag: "done",
        value: {
          notices: expect.arrayContaining([
            { code: "subtitle_left_out", params: { language: "en", why: "unreadable" } },
          ]),
        },
      });
      const embedded = asked.flatMap((m) =>
        (
          JSON.parse(m) as {
            make: {
              inputs: ReadonlyArray<{
                streams: ReadonlyArray<{ kind: string; language?: string }>;
              }>;
            };
          }
        ).make.inputs
          .flatMap((i) => i.streams)
          .filter((x) => x.kind === "subtitle")
          .map((x) => x.language),
      );
      expect(embedded).toEqual(["de"]);
    }).pipe(Effect.scoped),
);

// A step's name says what its pass makes, which for an Automatic container
// a styled subtitle changes from MP4 to Matroska: Media says the container it
// chose while the pass runs, not only when it ends.
it.effect("a running pass says the container it chose, Matroska for a styled subtitle", () =>
  Effect.gen(function* () {
    const p = yield* passWith(endless, (work) => {
      fs.writeFileSync(path.join(work, "subtitle.ja.ass"), "[Script Info]\n");
      return {
        container: { video: "auto" },
        embed: {
          subtitles: [
            { path: path.join(work, "subtitle.ja.ass"), language: "ja", automatic: false },
          ],
        },
      };
    });
    yield* Deferred.await(p.wrote);
    expect(p.media.containerOf(p.step)).toBe("mkv");
    yield* p.media.stop(p.step);
  }).pipe(Effect.scoped),
);

// A pass whose finished file is on a drive that has given no answer to its
// flush for longer than one is given; `answers` ends that flush, failing it
// with the OS's code where one is given.
const onSilentDrive = <A, E, R>(
  body: (d: {
    readonly p: Effect.Success<ReturnType<typeof passWith>>;
    readonly whole: () => Processor;
    readonly made: () => number;
    readonly answers: (code?: string) => void;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const timers = manualTimers();
    const real = fileOps.sync;
    const began = Promise.withResolvers<void>();
    const written = Promise.withResolvers<Flushed>();
    const answers = (code?: string) => {
      fileOps.sync = real;
      if (code === undefined) written.resolve("flushed");
      else written.reject(Object.assign(new Error(`${code}: fsync`), { code }));
    };
    fileOps.sync = () => (began.resolve(), written.promise);
    let made = 0;
    const whole = (): Processor => ({
      ...breaking,
      open: () =>
        Effect.map(breaking.open(), (inst) => ({
          ...inst,
          make: ({ make }) =>
            Effect.sync(() => (made++, fs.writeFileSync(make.output, `file ${made}`), {})),
        })),
    });
    return yield* Effect.gen(function* () {
      const p = yield* passWith(whole);
      yield* Effect.promise(() => began.promise);
      yield* Effect.promise(tick);
      timers.pass(10 * 60_000);
      yield* Effect.promise(tick);
      return yield* body({ p, whole, made: () => made, answers });
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          answers();
          timers.restore();
        }),
      ),
    );
  }).pipe(Effect.scoped);

// Bug: gigabytes to a slow stick take longer to reach it than a flush is
// given.  The finished file was deleted and made again, with as much to
// flush, without end.
it.effect(
  "a finished file its drive is slow to take is kept until the drive has it, and never made again",
  () =>
    onSilentDrive(({ p, made, answers }) =>
      Effect.gen(function* () {
        expect(p.media.waitOf(p.step)?.code).toBe("drive_writing");
        answers();
        expect(yield* Deferred.await(p.ended)).toMatchObject({ _tag: "done" });
        expect(made()).toBe(1);
        expect(fs.readFileSync(path.join(p.work, "media.mp4"), "utf8")).toBe("file 1");
      }),
    ),
);

// Bug: on Linux a tool writes on, told of no error, into its file on a drive
// that was pulled out, and the shorter one on the drive as it came back got
// its finished name.
it.effect(
  "a file made while its drive was pulled out and put back is never taken for whole, and is made again",
  () =>
    Effect.gen(function* () {
      let mount = 1n;
      const real = fs.promises.stat;
      const stat = vi.spyOn(fs.promises, "stat").mockImplementation((async (p, o) => {
        const st = await real(p, o);
        return Object.assign(st, { dev: typeof st.dev === "bigint" ? mount : Number(mount) });
      }) as typeof real);
      let made = 0;
      let pictures = 0;
      const pulled = (): Processor => ({
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            make: ({ make }) =>
              Effect.sync(() => {
                if (++made === 1) mount = 2n;
                fs.writeFileSync(make.output, `file ${made}`);
                return {};
              }),
            still: ({ still }) =>
              Effect.sync(() => {
                if (++pictures === 1) mount = 3n;
                fs.writeFileSync(still.output, `picture ${pictures}`);
              }),
          })),
      });
      yield* Effect.gen(function* () {
        const p = yield* passWith(pulled);
        expect(holdOf(yield* Deferred.await(p.ended)).code).toBe("folder_offline");
        expect(fs.existsSync(path.join(p.work, "media.mp4"))).toBe(false);
        const next = yield* passWith(pulled, () => ({}), p.work);
        expect(yield* Deferred.await(next.ended)).toMatchObject({ _tag: "done" });
        expect(fs.readFileSync(path.join(p.work, "media.mp4"), "utf8")).toBe("file 2");
        // Nor is a file beside it, such as a thumbnail made a JPEG.
        fs.writeFileSync(path.join(p.work, "thumbnail.webp"), "RIFF");
        const thumbnail = Effect.gen(function* () {
          const ended = yield* Deferred.make<Ended<Made>>();
          yield* p.media.makeOutput(
            { ...p.step, kind: "output", output: "thumbnail" },
            { output: "thumbnail", path: path.join(p.work, "thumbnail.webp"), work: p.work },
            (e) => Deferred.succeed(ended, e),
          );
          return yield* Deferred.await(ended);
        });
        expect(yield* thumbnail).toMatchObject({ hold: { code: "folder_offline" } });
        expect(yield* thumbnail).toMatchObject({ _tag: "done" });
        expect(fs.readFileSync(path.join(p.work, "thumbnail.jpg"), "utf8")).toBe("picture 2");
      }).pipe(Effect.ensuring(Effect.sync(() => stat.mockRestore())));
    }).pipe(Effect.scoped),
);

// A second flush after one that failed succeeds, on Linux at least, though
// the bytes the first one lost are gone.
it.effect(
  "a finished file its drive says after minutes it couldn't write is never taken for whole",
  () =>
    onSilentDrive(({ p, answers }) =>
      Effect.gen(function* () {
        answers("EIO");
        expect(yield* Deferred.await(p.ended)).toMatchObject({ _tag: "failed" });
        expect(fs.existsSync(path.join(p.work, "media.mp4"))).toBe(false);
      }),
    ),
);

it.effect(
  "a stop while a finished file waits for its drive doesn't wait with it, and the next start makes the file once more, leaving one",
  () =>
    onSilentDrive(({ p, whole, made, answers }) =>
      Effect.gen(function* () {
        yield* p.media.drain;
        expect(yield* Deferred.poll(p.ended)).toEqual(Option.none());
        answers();
        const next = yield* passWith(whole, () => ({}), p.work);
        expect(yield* Deferred.await(next.ended)).toMatchObject({ _tag: "done" });
        expect(made()).toBe(2);
        expect(fs.readdirSync(p.work).sort()).toEqual(["media.mp4", "picture.mp4", "sound.m4a"]);
      }),
    ),
);

// Runs `body` on a drive that answers until `hang`, and then nothing until
// `back`.  `silent` waits until a call to it, a flush too, was given up on.
const onHangingDrive = <A, E, R>(
  body: (d: {
    readonly hang: () => void;
    readonly silent: Effect.Effect<void>;
    readonly back: () => void;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const timers = manualTimers();
    const real = pathOps.call;
    const asked = Promise.withResolvers<void>();
    const answers = Promise.withResolvers<void>();
    let hung = false;
    pathOps.call = (f) => (hung ? (asked.resolve(), answers.promise.then(f)) : real(f));
    const back = () => {
      hung = false;
      answers.resolve();
    };
    const silent = Effect.promise(async () => {
      await asked.promise;
      await tick();
      timers.pass(10 * 60_000);
      await tick();
    });
    // Not in a `finally`, which a body that fails never reaches: each later test
    // would wait for this drive.
    return yield* body({ hang: () => void (hung = true), silent, back }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          back();
          pathOps.call = real;
          Object.assign(fileOps, realOps);
          timers.restore();
        }),
      ),
    );
  }).pipe(Effect.scoped);

// What a file waits for whose drive falls silent right after it got its name:
// on Linux it is flushed under that name first.
const flushesNames = process.platform === "linux";
const silentOnceNamed = flushesNames ? "drive_writing" : "folder_offline";

// Bug: a drive busy or asleep for some seconds once chapters were made had them
// all deleted and made again.
it.effect("a split whose drive gives no answer for a while makes each chapter once", () =>
  onHangingDrive(({ hang, silent, back }) =>
    Effect.gen(function* () {
      let made = 0;
      const p = yield* passWith((): Processor => ({
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            inspect: (a) =>
              /picture|sound/.test(a.path)
                ? inst.inspect(a)
                : Effect.succeed({
                    duration: 20,
                    streams: [{ index: 0, kind: "picture" as const, codec: "h264" as const }],
                  }),
            make: ({ make }) =>
              Effect.sync(() => (made++, fs.writeFileSync(make.output, `file ${made}`), {})),
          })),
      }));
      expect(yield* Deferred.await(p.ended)).toMatchObject({ _tag: "done" });
      made = 0;
      fileOps.rename = async (from, to) => {
        await realOps.rename(from, to);
        if (made === 1) hang();
      };
      const ended = yield* Deferred.make<unknown>();
      const step = { task: "t1", epoch: 1, kind: "split" } as const;
      yield* p.media.split(
        step,
        {
          path: path.join(p.work, "media.mp4"),
          container: "mp4",
          work: p.work,
          room: 0,
          chapters: [
            { start: 0, end: 10_000, title: "One" },
            { start: 10_000, end: 20_000, title: "Two" },
          ],
          cut: "exact",
        },
        (e) => Deferred.succeed(ended, e),
      );
      yield* silent;
      expect(p.media.waitOf(step)?.code).toBe(silentOnceNamed);
      back();
      expect(yield* Deferred.await(ended)).toMatchObject({
        _tag: "done",
        value: { files: [{ title: "One" }, { title: "Two" }] },
      });
      expect(made).toBe(2);
    }),
  ),
);

// Bug: only `no_space` asked about the folder, and a folder that had gone
// offline or that this machine can't use failed the pass as the tool's error.
// Bug: the pass counted as not running while its folder was asked about,
// so Tasks could offer it again before its end was reported.
// Bug: it still counted as running while its end was reported, so Tasks,
// handling that end, read a pass that had ended as one going on.
it.effect("a pass that fails while its folder is held or unusable ends as the folder's", () =>
  Effect.gen(function* () {
    const work = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    for (const f of ["picture.mp4", "sound.m4a"]) fs.writeFileSync(path.join(work, f), "x");
    const offline: FolderState = {
      _tag: "hold",
      state: "offline",
      hold: {
        code: "folder_offline",
        params: { path: work },
        since: 0,
        until: 1,
        keys: ["mounts"],
        startNow: false,
        tryNow: false,
      },
    };
    const unusable: FolderState = {
      _tag: "failed",
      path: work,
      state: "invalid",
    };
    for (const [state, end] of [
      [offline, { _tag: "hold", hold: { code: "folder_offline" } }],
      [unusable, { _tag: "failed", failure: { code: "pick_folder", params: { path: work } } }],
    ] as const) {
      const base = hostOf();
      const asked = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();
      const host = {
        ...base,
        runFolderState: () =>
          Effect.andThen(
            Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer)),
            Effect.succeed(state),
          ),
        ensureTool: () =>
          Effect.succeed({
            _tag: "ready" as const,
            ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
          }),
      };
      const media = yield* makeMedia(host, quiet, breaking);
      const ended = yield* Deferred.make<{ readonly e: PassEnded; readonly running: boolean }>();
      const step = { task: "t1", epoch: 1, kind: "pass" } as const;
      yield* media.pass(
        step,
        input({
          files: [
            { path: path.join(work, "picture.mp4"), parts: ["picture"] },
            { path: path.join(work, "sound.m4a"), parts: ["sound"] },
          ],
          work,
        }),
        (e) => Effect.suspend(() => Deferred.succeed(ended, { e, running: media.running(step) })),
      );
      yield* Deferred.await(asked);
      expect(media.running(step)).toBe(true);
      yield* Deferred.succeed(answer, undefined);
      expect(yield* Deferred.await(ended)).toMatchObject({ e: end, running: false });
    }
  }).pipe(Effect.scoped),
);

// Bug: what a cut had written was gone by the time its room was asked about,
// so a drive with room for its inputs, but not for its pieces too, failed it,
// and Retry failed the same way.
it.effect(
  "a cut that runs out of room waits for more than it had written, and longer each time where that much is free already, and one whose file is past the largest its drive takes fails, naming the folder the work folder is in",
  () =>
    Effect.gen(function* () {
      const work = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      for (const f of ["picture.mp4", "sound.m4a"]) fs.writeFileSync(path.join(work, f), "x");
      const disk: { free: number; fails?: string } = { free: 150, fails: "no_space" };
      const processor: Processor = {
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            make: ({ make }) =>
              Effect.gen(function* () {
                const piece = `${make.output}.piece0.mkv`;
                yield* Effect.addFinalizer(() => Effect.sync(() => fs.rmSync(piece)));
                for (const f of [piece, make.output]) fs.writeFileSync(f, "x".repeat(100));
                if (disk.fails === undefined) return {};
                return yield* Effect.fail({
                  _tag: "engine_error",
                  code: disk.fails,
                  class: { _tag: "final" },
                } as const);
              }),
          })),
      };
      const media = yield* makeMedia(
        {
          ...hostOf(),
          runFolderState: (folder, at, need = 0) =>
            Effect.succeed(
              disk.free < need
                ? { _tag: "hold", state: "full", hold: folderFull(folder, at, need) }
                : { _tag: "ready", volume: "v", free: disk.free },
            ),
          ensureTool: () =>
            Effect.succeed({
              _tag: "ready" as const,
              ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
            }),
        },
        quiet,
        processor,
      );
      const ends = yield* Queue.unbounded<PassEnded>();
      const files = ["picture", "sound"].map((part) => ({
        path: path.join(work, part === "picture" ? "picture.mp4" : "sound.m4a"),
        parts: [part],
      }));
      const step = { task: "t1", epoch: 1, kind: "pass" } as const;
      const offered = media.pass(step, input({ files, work, room: 100 }), (e) =>
        Queue.offer(ends, e),
      );
      const lengthOf = (h: Hold) => h.until! - h.since;
      yield* offered;
      const first = yield* Queue.take(ends);
      expect(first).toMatchObject({
        hold: { code: "folder_full", params: { path: work, need: 250 } },
      });
      expect(media.roomFor(step)).toBe(250);
      // Another program fills it while the cut runs again.
      disk.free = 300;
      yield* offered;
      const again = yield* Queue.take(ends);
      expect(again).toMatchObject({ hold: { code: "folder_full" } });
      expect(lengthOf((again as { hold: Hold }).hold)).toBe(
        2 * lengthOf((first as { hold: Hold }).hold),
      );
      disk.fails = "file_too_big";
      yield* offered;
      expect(yield* Queue.take(ends)).toMatchObject({
        _tag: "failed",
        failure: { code: "file_too_big", params: { path: path.dirname(work) } },
      });
      delete disk.fails;
      yield* offered;
      expect(yield* Queue.take(ends)).toMatchObject({ _tag: "done" });
      expect(media.roomFor(step)).toBe(0);
    }).pipe(Effect.scoped),
);

// ---- embedding and cutting, decided from the inspected inputs alone

const muxed = (codecs: { picture?: "h264" | "vp9"; sound?: "aac" | "opus" } = {}) => [
  {
    duration: 60,
    streams: [
      { index: 0, kind: "picture" as const, codec: codecs.picture ?? ("h264" as const) },
      { index: 1, kind: "sound" as const, codec: codecs.sound ?? ("aac" as const) },
    ],
  },
];
const one = (more: Partial<PassInput> = {}): PassInput =>
  input({
    files: [{ path: "/w/clip.mp4", parts: ["picture", "sound"] }],
    container: { video: "auto" },
    ...more,
  });
// A file the pass makes in the work folder, joined as this OS joins it.
const inWork = (name: string) => path.join("/w", name);
const sub = (language: string, automatic = false, ext = "vtt") => ({
  path: `/w/subtitle.${language}.${ext}`,
  language,
  automatic,
});
// An ASS file with one line to show (hand-written).
const ASS_TEXT =
  "[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hi\n";
const made = (d: ReturnType<typeof decide>) => {
  if (d._tag !== "make") throw new Error(`expected a pass, got ${d._tag}`);
  return d;
};

it("checks a remux against the video when a dropped subtitle runs on past it", () => {
  const pass = made(
    decide(
      input({
        files: [{ path: "/w/movie.mkv", parts: ["picture"] }],
        parts: ["picture"],
        made: "picture",
      }),
      [
        {
          duration: 12,
          streams: [
            { index: 0, kind: "picture", codec: "h264", duration: 5 },
            { index: 1, kind: "subtitle", duration: 12 },
          ],
        },
      ],
    ),
  );
  expect(pass.whole).toBe(true);
  expect(shortBy(pass.make.duration, 5)).toBeUndefined();
  expect(shortBy(pass.make.duration, 3)).toEqual({ asked: 5, got: 3 });
});

// Bug: such a clip was delivered whole and untouched, under the cut's name.
it("a clip that lacks the sound its site offered is cut and tagged with its picture alone, saying what it lacks, but never where that would drop a stream of the file", () => {
  const asked = one({
    leavesOut: true,
    embed: { tags: { catalog: { title: "Clip" } } },
    section: { from: 10_000, to: 20_000, cut: "exact" },
  });
  const holding = (...kinds: ReadonlyArray<"picture" | "sound">) => [
    { duration: 60, streams: kinds.map((kind, index) => ({ index, kind })) },
  ];
  const cut = made(decide(asked, holding("picture")));
  expect(cut.make.inputs).toMatchObject([
    { streams: [{ kind: "picture" }], keep: [{ from: 10_000, to: 20_000 }] },
  ]);
  expect(cut.make.tags).toMatchObject({ title: "Clip" });
  expect(cut.notices).toContainEqual({ code: "taken_as_served", params: { kind: "audio" } });
  // A second sound track, which no part names.
  expect(decide(asked, holding("sound", "sound"))._tag).toBe("lacks");
});

// Bug: the first file alone was delivered, untouched, so a film came silent
// though one of its sound tracks was here.
it("a film whose files are its picture and its sound tracks is made without one that came empty, saying which, and is made again later without it; its picture alone says it has no sound; a file's stream is never dropped for it", () => {
  const parts = ["picture", "sound:en", "sound:fr"];
  const asked = input({
    files: parts.map((part) => ({ path: `/w/${part}`, parts: [part] })),
    parts,
    languages: { "sound:en": "en", "sound:fr": "fr" },
    leavesOut: true,
  });
  const holding = (...files: ReadonlyArray<ReadonlyArray<"picture" | "sound">>) =>
    files.map((kinds) => ({ streams: kinds.map((kind, index) => ({ index, kind })) }));
  const film = made(decide(asked, holding(["picture"], [], ["sound"])));
  expect(film.make.inputs).toMatchObject([
    { path: "/w/picture", streams: [{ kind: "picture" }] },
    { path: "/w/sound:fr", streams: [{ kind: "sound" }] },
  ]);
  expect(film.notices).toEqual([
    {
      code: "sound_tracks_left_out",
      params: { count: 1, languages: ["en"], named: "all", why: "empty" },
    },
  ]);
  const { leavesOut: _, ...rest } = asked;
  const again = { ...rest, files: [{ path: "/w/film.mkv", parts }], own: "unrecorded" as const };
  const later = decide(
    { ...again, section: { from: 1_000, cut: "exact" } },
    holding(["picture", "sound"]),
  );
  expect(made(later).make.inputs[0]?.streams).toMatchObject([
    { kind: "picture" },
    { kind: "sound" },
  ]);
  expect(decide(again, holding(["picture"]))._tag).toBe("lacks");

  const silent = made(decide(asked, holding(["picture"], [], [])));
  expect(silent.notices).toEqual([{ code: "taken_as_served", params: { kind: "audio" } }]);
  expect(decide(asked, holding(["picture", "sound"], [], ["sound"]))._tag).toBe("lacks");
});

// Bug: a direct link's offer names one sound track, since its site tells of no
// other, and the pass took that one alone, so a film's second track was lost
// and nothing said so.
describe("a file that holds more sound tracks than its site told of", () => {
  type Heard = {
    readonly language?: string;
    readonly plays?: true;
    readonly aside?: true;
    readonly codec?: "aac" | "mp3";
  };
  const pass = (
    choice: SoundTracks,
    sounds: ReadonlyArray<Heard>,
    more: Partial<PassInput> = {},
  ) => {
    const language = "de";
    const d = decide(one({ soundTracks: { choice, language }, ...more }), [
      {
        duration: 60,
        streams: [
          { index: 0, kind: "picture", codec: "h264" },
          ...sounds.map((s, i) => ({
            index: i + 1,
            kind: "sound" as const,
            codec: "aac" as const,
            ...s,
          })),
        ],
      },
    ]);
    if (d._tag !== "make" && d._tag !== "none") throw new Error("expected a pass");
    return {
      took: d._tag === "none" ? "as sent" : d.make.inputs[0]?.streams.map((s) => s.index),
      said: d.notices,
    };
  };
  const left = (count: number, languages: ReadonlyArray<string>, named: string, more = {}) => ({
    code: "sound_tracks_left_out",
    params: { count, languages, named, why: "choice", ...more },
  });
  const all = { _tag: "all" } as const;
  const auto = { _tag: "auto" } as const;
  const en = { language: "en" };
  const fr = { language: "fr" };
  const de = { language: "de" };

  it("is left as its site sent it where every track is asked for", () => {
    expect(pass(all, [en, fr, {}])).toEqual({ took: "as sent", said: [] });
  });
  it("keeps every track asked for through a pass, the one it plays first in front", () => {
    const mkv = { container: { video: "mkv" } };
    expect(pass(all, [en, { ...fr, plays: true }], mkv)).toEqual({ took: [0, 2, 1], said: [] });
  });
  it.each([
    ["the add's language's", [en, fr, de], 3, left(2, ["en", "fr"], "all")],
    ["else the one the file plays first", [en, { ...fr, plays: true }], 2, left(1, ["en"], "all")],
    ["else its first", [en, fr], 1, left(1, ["fr"], "all")],
    [
      "never a commentary or a description",
      [{ ...de, aside: true }, { ...en, plays: true, aside: true }, fr],
      3,
      left(2, ["de", "en"], "all"),
    ],
    ["one of several with no language", [{}, {}, en], 1, left(2, ["en"], "some")],
  ] as const)("gives Automatic %s, and says what it leaves out", (_, sounds, took, said) => {
    expect(pass(auto, sounds)).toEqual({ took: [0, took], said: [said] });
  });
  it("gives the languages picked, and says when one isn't there", () => {
    const picked = { _tag: "selected", languages: ["fr", "it"] } as const;
    expect(pass(picked, [en, fr, de])).toEqual({
      took: [0, 2],
      said: [
        { code: "not_honored", params: { choice: "soundTracks" } },
        left(2, ["en", "de"], "all"),
      ],
    });
  });
  const audio = (type: string) =>
    ({ made: "audio", parts: ["sound"], container: { audio: type } }) as const;
  it.each([
    [
      "the add's language's, for all asked for",
      all,
      "mp3",
      [en, fr, de],
      [3],
      ["en", "fr"],
      "type",
    ],
    [
      "one that comes in the type its first makes",
      all,
      "auto",
      [{ ...en, codec: "mp3" }, de],
      [1],
      ["de"],
      "type",
    ],
    [
      "the one Automatic takes, which leaves out the rest too",
      auto,
      "mp3",
      [en, fr],
      [1],
      ["fr"],
      "both",
    ],
  ] as const)(
    "gives a type that holds one track %s, and says what limits it",
    (_, choice, type, sounds, took, languages, why) => {
      expect(pass(choice, sounds, audio(type))).toEqual({
        took,
        said: [left(languages.length, languages, "all", { why, container: "mp3" })],
      });
    },
  );
  it("keeps every track in a type that holds several", () => {
    expect(pass(all, [en, fr, de], audio("m4a"))).toEqual({ took: [1, 2, 3], said: [] });
  });
  it("is never replaced by a type that holds one track, and keeps each track's own language", () => {
    const finished = (type: string, sounds: ReadonlyArray<Heard>) =>
      decide(
        one({
          ...audio(type),
          own: {},
          languages: { sound: "en" },
          soundTracks: { replaces: true },
        }),
        [
          {
            duration: 60,
            streams: sounds.map((s, index) => ({
              index,
              kind: "sound" as const,
              codec: "aac" as const,
              ...s,
            })),
          },
        ],
      );
    expect(finished("mp3", [en, de])).toEqual({ _tag: "holds_one", container: "mp3" });
    expect(made(finished("mp3", [de])).make.inputs[0]?.streams).toEqual([
      { index: 0, kind: "sound", language: "de" },
    ]);
  });
});

describe("embedding subtitles", () => {
  it("keeps a set container, dropping a styled track's styles and a bitmap track", () => {
    const d = made(
      decide(
        one({
          container: { video: "mp4" },
          embed: { subtitles: [sub("ja", false, "ass"), sub("fr", false, "sup")] },
        }),
        muxed(),
        { served: ["ass", "bitmap"], texts: [ASS_TEXT, undefined] },
      ),
    );
    expect(d.make.container).toBe("mp4");
    expect(d.writes.map((w) => [w.from.language, w.format])).toEqual([["ja", "srt"]]);
    expect(d.notices).toEqual([
      { code: "styles_dropped", params: { container: "mp4", language: "ja" } },
      {
        code: "track_dropped",
        params: { kind: "bitmap", container: "mp4", language: "fr" },
      },
    ]);
    expect(d.embedded.subtitles).toEqual([{ language: "ja", automatic: false, site: true }]);
  });

  it("leaves out a track with no words, or one it can't read, and says so, embedding the rest", () => {
    const d = made(
      decide(
        one({
          container: { video: "mkv" },
          embed: {
            subtitles: [
              sub("en", false, "srt"),
              sub("fr", false, "srt"),
              sub("ja", true, "json3"),
              sub("de", false, "srt"),
            ],
          },
        }),
        muxed(),
        {
          served: ["srt", "srt", "json3", "srt"],
          texts: [
            "1\n00:00:01,000 --> 00:00:03,000\n \n\n",
            undefined,
            '{"events": [',
            "1\n00:00:01,000 --> 00:00:03,000\nHallo\n",
          ],
        },
      ),
    );
    expect(d.writes.map((w) => [w.from.language, w.text])).toEqual([
      ["de", "1\n00:00:01,000 --> 00:00:03,000\nHallo\n"],
    ]);
    expect(
      d.make.inputs.flatMap((i) =>
        i.streams.filter((x) => x.kind === "subtitle").map((x) => x.language),
      ),
    ).toEqual(["de"]);
    expect(d.notices).toEqual([
      { code: "subtitle_left_out", params: { language: "en", why: "no_words" } },
      { code: "subtitle_left_out", params: { language: "fr", why: "unreadable" } },
      { code: "subtitle_left_out", params: { language: "ja", why: "unreadable" } },
    ]);
    expect(d.embedded.subtitles).toEqual([{ language: "de", automatic: false, site: true }]);
  });

  // Bug: subtitles embedded after a cut kept the times of the whole video.
  it("subtitles embedded into a file cut before stand by what it holds, a line across a cut shortened", () => {
    const at = (from: string, to: string, words: string) => `${from} --> ${to}\n${words}\n`;
    const d = made(
      decide(
        one({
          container: { video: "mp4" },
          // Two sponsored parts out: 5 to 9 s, and 20 to 30 s.
          embed: {
            subtitles: [sub("en", false, "srt")],
            held: [{ from: 0, to: 5_000 }, { from: 9_000, to: 20_000 }, { from: 30_000 }],
          },
        }),
        muxed(),
        {
          served: ["srt"],
          texts: [
            [
              at("00:00:04,000", "00:00:10,000", "Across a cut"),
              at("00:00:06,000", "00:00:08,000", "Cut out"),
              at("00:00:12,000", "00:00:13,000", "Between"),
              at("00:00:31,000", "00:00:32,000", "After"),
            ]
              .map((x, i) => `${i + 1}\n${x}`)
              .join("\n"),
          ],
        },
      ),
    );
    expect(d.writes[0]?.text?.match(/\d\d:\d\d:.*|[A-Z][a-z].*/g)).toEqual([
      "00:00:04,000 --> 00:00:06,000",
      "Across a cut",
      "00:00:08,000 --> 00:00:09,000",
      "Between",
      "00:00:17,000 --> 00:00:18,000",
      "After",
    ]);
  });

  // Bug: a site's subtitle file with no words took the video's own subtitles
  // in its language with it, so the finished video had none.
  it("keeps the video's own track, styles and all, where the file in its language is left out, and only there", () => {
    const own = (index: number, language: string) => ({
      index,
      kind: "subtitle" as const,
      codec: "ass" as const,
      language,
    });
    const d = made(
      decide(
        one({
          files: [{ path: "/w/clip.mkv", parts: ["picture", "sound"] }],
          embed: { subtitles: [sub("en", false, "srt"), sub("de", false, "srt")] },
        }),
        [{ streams: [...muxed()[0]!.streams, own(2, "en"), own(3, "de")] }],
        {
          served: ["srt", "srt"],
          texts: [
            "1\n00:00:01,000 --> 00:00:03,000\n \n\n",
            "1\n00:00:01,000 --> 00:00:03,000\nHallo\n",
          ],
        },
      ),
    );
    expect(d.make.container).toBe("mkv");
    expect(
      d.make.inputs[0]?.streams.filter((x) => x.kind === "subtitle").map((x) => x.index),
    ).toEqual([2]);
    expect(d.writes.map((w) => w.from.language)).toEqual(["de"]);
    expect(d.embedded.subtitles.map((x) => x.language).sort()).toEqual(["de", "en"]);
    const codes = d.notices.map((n) => n.code);
    expect(codes).toContain("subtitle_left_out");
    expect(codes).not.toContain("styles_dropped");
  });

  // Bug: a language taken out of a finished video stayed in its file.
  it("leaves out the video's own tracks in the languages a pass is told to, every region of each, and no others", () => {
    const own = (index: number, language: string) => ({
      index,
      kind: "subtitle" as const,
      codec: "srt" as const,
      language,
    });
    const d = made(
      decide(
        one({
          files: [{ path: "/w/clip.mkv", parts: ["picture", "sound"] }],
          embed: { subtitles: [], without: ["pt-BR", "pt-PT"] },
        }),
        [{ streams: [...muxed()[0]!.streams, own(2, "en"), own(3, "pt"), own(4, "pt")] }],
      ),
    );
    expect(
      d.make.inputs[0]?.streams.filter((x) => x.kind === "subtitle").map((x) => x.index),
    ).toEqual([2]);
  });

  // Matroska can't hold MP4's own text format, so a delivered MP4 made
  // again as Matroska has its own tracks written as SRT, others copied.
  it("writes each own track in a format the container holds", () => {
    const mp4 = [
      {
        streams: [
          ...muxed()[0]!.streams,
          { index: 2, kind: "subtitle" as const, codec: "timed_text" as const, language: "en" },
        ],
      },
    ];
    const delivered = { own: "unrecorded" as const, embed: { subtitles: [] } };
    const toMkv = made(decide(one({ ...delivered, container: { video: "mkv" } }), mp4));
    expect(toMkv.make.container).toBe("mkv");
    expect(toMkv.make.inputs[0]?.streams.at(-1)).toEqual({
      index: 2,
      kind: "subtitle",
      codec: "srt",
    });
    const mkv = [
      {
        streams: [
          ...muxed()[0]!.streams,
          { index: 2, kind: "subtitle" as const, codec: "srt" as const, language: "en" },
        ],
      },
    ];
    const toMp4 = one({
      ...delivered,
      files: [{ path: "/w/clip.mkv", parts: ["picture", "sound"] }],
      container: { video: "mp4" },
    });
    expect(made(decide(toMp4, mkv)).make.inputs[0]?.streams.at(-1)).toEqual({
      index: 2,
      kind: "subtitle",
      codec: "timed_text",
    });
  });
});

describe("even loudness", () => {
  it("measures the sound track the pass takes, adjusting it only where the pass converts the sound", () => {
    const tags = made(decide(one({ loudness: "tags" }), muxed()));
    expect(tags.measure).toEqual({ tracks: [{ path: "/w/clip.mp4", stream: 1 }] });
    // AAC copied into MP4: no conversion to adjust in, so it is tagged.
    expect(made(decide(one({ loudness: "adjust" }), muxed())).measure).toEqual({
      tracks: [{ path: "/w/clip.mp4", stream: 1 }],
    });
    // Opus made into MP3 is converted, and adjusted there.
    const song = [
      { duration: 60, streams: [{ index: 0, kind: "sound" as const, codec: "opus" as const }] },
    ];
    expect(
      made(
        decide(
          one({
            files: [{ path: "/w/song.webm", parts: ["sound"] }],
            parts: ["sound"],
            made: "audio",
            container: { audio: "mp3" },
            loudness: "adjust",
          }),
          song,
        ),
      ).measure,
    ).toEqual({ tracks: [{ path: "/w/song.webm", stream: 0 }], adjust: true });
    // Off: nothing to measure, and no pass of its own.
    expect(decide(one(), muxed())._tag).toBe("none");
  });

  it("takes the region picked of two of one language, which their file names alike", () => {
    const files = [{ path: "/w/film.mkv", parts: ["picture", "sound:pt-PT", "sound:pt-BR"] }];
    const languages = { "sound:pt-PT": "pt-PT", "sound:pt-BR": "pt-BR" };
    const sound = (index: number) =>
      ({ index, kind: "sound", codec: "aac", language: "pt" }) as const;
    const film = [
      {
        duration: 60,
        streams: [{ index: 0, kind: "picture", codec: "h264" } as const, sound(1), sound(2)],
      },
    ];
    const taken = (part: string) =>
      made(
        decide(one({ files, parts: [part], languages, made: "audio" }), film),
      ).make.inputs.flatMap((i) => i.streams.map((s) => s.index));
    expect(taken("sound:pt-PT")).toEqual([1]);
    expect(taken("sound:pt-BR")).toEqual([2]);
  });

  it("measures every sound track the pass takes, in the order the file lists them", () => {
    // A French track muxed into the picture's file and an English one in a file
    // of its own: the output's first sound track is the French one, which the
    // plan's parts list second.
    const files = [
      { path: "/w/picture.mkv", parts: ["picture", "sound:fr"] },
      { path: "/w/sound.webm", parts: ["sound:en"] },
    ];
    const probed = [
      {
        duration: 60,
        streams: [
          { index: 0, kind: "picture" as const, codec: "h264" as const },
          { index: 1, kind: "sound" as const, codec: "aac" as const, language: "fr" },
        ],
      },
      {
        duration: 60,
        streams: [{ index: 0, kind: "sound" as const, codec: "opus" as const, language: "en" }],
      },
    ];
    const d = made(
      decide(
        one({
          files,
          parts: ["picture", "sound:en", "sound:fr"],
          languages: { "sound:en": "en", "sound:fr": "fr" },
          container: { video: "mkv" },
          loudness: "tags",
        }),
        probed,
      ),
    );
    expect(d.measure).toEqual({
      tracks: [
        { path: "/w/picture.mkv", stream: 1 },
        { path: "/w/sound.webm", stream: 0 },
      ],
    });
    expect(d.make.inputs.flatMap((i) => i.streams.filter((s) => s.kind === "sound"))).toHaveLength(
      2,
    );
  });
});

describe("embedding the cover, chapters and tags", () => {
  it("crops a square cover from the thumbnail, a JPEG's too, and from the input's own", () => {
    const jpeg = made(
      decide(one({ embed: { cover: { path: "/w/thumbnail.jpg", square: true } } }), muxed(), {
        coverIsJpeg: true,
      }),
    );
    expect(jpeg.make.cover).toBe(inWork("cover.jpg"));
    expect(jpeg.cover).toEqual({ from: "/w/thumbnail.jpg", square: true });
    const withCover = [{ streams: [...muxed()[0]!.streams, { index: 2, kind: "cover" as const }] }];
    const own = made(decide(one({ embed: { cover: { square: true } } }), withCover));
    expect(own.cover).toEqual({ from: "/w/clip.mp4", stream: 2, square: true });
  });

  it("writes the site's chapters with their ends, and tags from the catalog and the item's key", () => {
    const d = made(
      decide(
        one({
          embed: {
            chapters: [
              { start: 0, title: "Intro" },
              { start: 20_000, title: "Main" },
            ],
            tags: {
              catalog: { title: "Clip", uploader: "Chan", year: 2020, category: "Music" },
              description: "About ",
              link: "https://example.test/v/1",
              item: { site: "example", id: "v/1" },
            },
          },
        }),
        muxed(),
      ),
    );
    expect(d.make.chapters).toEqual([
      { start: 0, end: 20_000, title: "Intro" },
      { start: 20_000, end: 60_000, title: "Main" },
    ]);
    expect(d.make.tags).toEqual({
      title: "Clip",
      artist: "Chan",
      date: "2020",
      genre: "Music",
      description: "About",
      link: "https://example.test/v/1",
      item: "example/v/1",
    });
    expect(d.embedded).toMatchObject({ chapters: true, tags: true });
  });

  it("carries the input's own chapters when asked, and says the file holds them, but drops them from a cut, whose times they no longer match", () => {
    // Into another container, so the pass makes a file.
    const own = { embed: { chapters: "own" as const }, container: { video: "mkv" as const } };
    const d = made(decide(one(own), muxed()));
    expect(d.make.chapters).toBe("own");
    expect(d.embedded).toMatchObject({ chapters: true });
    const cut = made(
      decide(one({ ...own, section: { from: 5_000, to: 15_000, cut: "exact" } }), muxed()),
    );
    expect(cut.make).not.toHaveProperty("chapters");
    expect(cut.embedded).toMatchObject({ chapters: false });
  });
});

describe("a song's tags", () => {
  const song = { title: "Safehouse", artist: "Ana", album: "Winter" };
  const rows: ReadonlyArray<
    readonly [name: string, source: TagSource, want: Readonly<Record<string, unknown>>]
  > = [
    [
      "files a compilation's song under the album's artist, not the song's",
      { catalog: { ...song, albumArtist: "Diskotopia" } },
      { artist: "Ana", albumArtist: "Diskotopia" },
    ],
    [
      "files a song with a guest under the album's one artist, as the songs without one",
      { catalog: { ...song, artist: "Ana, Bo", artists: ["Ana", "Bo"] } },
      { artist: "Ana, Bo", artists: ["Ana", "Bo"], albumArtist: "Ana" },
    ],
    [
      "files a guest's song under an artist with a comma as that artist's own songs are filed",
      {
        catalog: {
          ...song,
          artist: "Tyler\uff0c The Fox, Bo",
          artists: ["Tyler, The Fox", "Bo"],
        },
      },
      { albumArtist: tagsOf({ catalog: { ...song, artist: "Tyler\uff0c The Fox" } }).artist },
    ],
    [
      "leaves out a list of artists that misses one the line shown names",
      { catalog: { ...song, artist: "Ana, Bo, Cy", artists: ["Ana", "Bo"] } },
      { artist: "Ana, Bo, Cy", artists: undefined },
    ],
    [
      "leaves out a list of artists the line shown no longer names",
      { catalog: { ...song, artist: "Cy", artists: ["Ana", "Bo"] } },
      { artist: "Cy", artists: undefined, albumArtist: "Cy" },
    ],
    [
      "dates a song by its release year, not the day it was uploaded",
      { catalog: { ...song, date: "2018-04-02", year: 1975 } },
      { date: "1975" },
    ],
    [
      "dates a song by its release day over a reissue's year",
      { catalog: { ...song, date: "2018-04-02", year: 2023, releaseDate: "2002-05-13" } },
      { date: "2002-05-13" },
    ],
    [
      "dates a song its site names no artist or album of by its release",
      {
        catalog: {
          title: "Uplifting",
          songTitle: "Uplifting",
          uploader: "Ana",
          date: "2018-04-02",
          releaseDate: "2002-05-13",
        },
      },
      { date: "2002-05-13" },
    ],
    [
      "dates a premiere that is no song by the day its site got it",
      { catalog: { title: "Live", date: "2024-05-01", year: 2024, releaseDate: "2024-05-03" } },
      { date: "2024-05-01" },
    ],
    [
      "gives a music video the song's own title",
      {
        catalog: {
          title: "Ana - SAFEHOUSE (Official Video)",
          artist: "Ana",
          uploader: "AnaVEVO",
          songTitle: "Safehouse",
        },
      },
      { title: "Safehouse" },
    ],
    [
      "gives a video of two artists the song's own title",
      {
        catalog: {
          title: "Ana - Safehouse (feat. Bo) [Official Lyric Video] | 4K",
          artist: "Ana, Bo",
          artists: ["Ana", "Bo"],
          uploader: "AnaVEVO",
          songTitle: "Safehouse",
        },
      },
      { title: "Safehouse" },
    ],
    [
      "gives a video of a song named as its artist the song's own title",
      {
        catalog: {
          title: "Ana (Official Video)",
          artist: "Ana",
          uploader: "Ana",
          songTitle: "Ana",
        },
      },
      { title: "Ana" },
    ],
    [
      "keeps the title of a concert's version, in any language",
      {
        catalog: {
          title: "Ana & Bo - Safehouse (наживо) [Official Video]",
          artist: "Ana, Bo",
          artists: ["Ana", "Bo"],
          uploader: "AnaVEVO",
          songTitle: "Safehouse",
        },
      },
      { title: "Ana & Bo - Safehouse (наживо) [Official Video]" },
    ],
    [
      "keeps the title of another's video about a song",
      {
        catalog: {
          title: "Ana - Safehouse REACTION",
          artist: "Ana",
          uploader: "Bo reacts",
          songTitle: "Safehouse",
        },
      },
      { title: "Ana - Safehouse REACTION" },
    ],
    [
      "keeps a title that holds the song's only inside a word",
      {
        catalog: { title: "My phone tour", artist: "Ana", uploader: "Ana", songTitle: "One" },
      },
      { title: "My phone tour" },
    ],
    [
      "writes the site's genre over its category",
      { catalog: { ...song, genre: "Trance", category: "Music" } },
      { genre: "Trance" },
    ],
    [
      "numbers a song by its place in its album where the site gives no number",
      { catalog: song, place: 7 },
      { track: 7 },
    ],
    [
      "keeps the number the site gives over its place",
      { catalog: { ...song, track: 3 }, place: 7 },
      { track: 3 },
    ],
  ];
  it.each(rows)("%s", (_, source, want) => {
    const got: Readonly<Record<string, unknown>> = { ...tagsOf(source) };
    expect(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]]))).toEqual(want);
  });

  const page = { title: "gd77 d1t01", uploader: "ana@example.com", date: "2024-05-01" };
  const own = { title: "Turning", artist: "The Band", album: "Barton Hall", track: 4 };
  const kept: ReadonlyArray<
    readonly [
      name: string,
      came: "sound" | "video",
      own: Inspected["song"],
      page: Catalog,
      want: Tags,
    ]
  > = [
    [
      "a sound file's own over its page's, the page filling in the rest",
      "sound",
      own,
      { ...page, title: "Page", artist: "Cy", album: "Else", albumArtist: "Cy", track: 9 },
      { ...own, albumArtist: "The Band", date: "2024-05-01" },
    ],
    [
      "a sound file's own date over its page's, written as the file has it",
      "sound",
      { title: "Turning", date: "1977-05" },
      { ...page, uploader: "Ana" },
      { title: "Turning", artist: "Ana", date: "1977-05" },
    ],
    [
      "the page's date where the file's can't be read as a year",
      "sound",
      { title: "Turning", date: "20052011" },
      { ...page, uploader: "Ana" },
      { title: "Turning", artist: "Ana", date: "2024-05-01" },
    ],
    [
      "the page's date where the file's is to come",
      "sound",
      { title: "Turning", date: "2025-01-02" },
      { ...page, uploader: "Ana" },
      { title: "Turning", artist: "Ana", date: "2024-05-01" },
    ],
    [
      "an album whole where a file with a guest names no album artist",
      "sound",
      { ...own, artist: "Ana, Bo" },
      { ...page, artist: "Ana, Bo", artists: ["Ana", "Bo"] },
      {
        ...own,
        artist: "Ana, Bo",
        artists: ["Ana", "Bo"],
        albumArtist: "Ana",
        date: "2024-05-01",
      },
    ],
    [
      "the page's where the file has none of its own",
      "sound",
      { album: "Winter" },
      { title: "Safehouse", artist: "Ana", album: "Winter", albumArtist: "Various", track: 2 },
      { title: "Safehouse", artist: "Ana", album: "Winter", albumArtist: "Various", track: 2 },
    ],
    [
      "the page's artist, never an address the file has for one",
      "sound",
      { ...own, artist: "me@example.com", albumArtist: "me@example.com" },
      { ...page, artist: "Ana" },
      { ...own, artist: "Ana", albumArtist: "Ana", date: "2024-05-01" },
    ],
    [
      "no artist where the file and its page have only addresses, taking the file's out",
      "sound",
      { title: "Turning", artist: "me@example.com" },
      page,
      { title: "Turning", artist: "", date: "2024-05-01" },
    ],
    [
      "a name without the address beside it",
      "sound",
      { title: "Safehouse", artist: "Ana/ana@example.com" },
      { title: "Page", artist: "Bo" },
      { title: "Safehouse", artist: "Ana" },
    ],
    [
      "a video's page over the video's own",
      "video",
      own,
      { title: "Page", artist: "Ana" },
      { title: "Page", artist: "Ana" },
    ],
  ];
  it.each(kept)("keeps %s", (_, came, song, catalog, want) => {
    const kinds = came === "sound" ? (["sound"] as const) : (["picture", "sound"] as const);
    const d = made(
      decide(
        input({
          files: [{ path: "/w/song.mp3", parts: ["sound"] }],
          made: "audio",
          parts: ["sound"],
          container: { audio: "mp3" },
          embed: { tags: { catalog } },
        }),
        [
          {
            duration: 60,
            streams: kinds.map((kind, index) => ({ index, kind })),
            ...(song === undefined ? {} : { song }),
          },
        ],
        { today: "2025-01-01" },
      ),
    );
    expect(d.make.tags).toEqual(want);
  });

  // Bug: remaking an Opus file an older Arroxy had left with its own title and
  // album wrote the page's over them.
  it.each([
    [
      "with the tags that came with it, not all that Arroxy wrote",
      { title: "Turning" },
      { title: "Turning", artist: "Bo" },
    ],
    ["of an older Arroxy with all it has", "unrecorded", { ...own, albumArtist: "The Band" }],
  ] as const)("remakes a file %s", (_, came, want) => {
    const d = made(
      decide(
        input({
          files: [{ path: "/w/song.mp3", parts: ["sound"] }],
          made: "audio",
          parts: ["sound"],
          container: { audio: "mp3" },
          own: came,
          embed: { tags: { catalog: { title: "Page", artist: "Bo" } } },
        }),
        [{ duration: 60, streams: [{ index: 0, kind: "sound" }], song: own }],
      ),
    );
    expect(d.make.tags).toEqual(want);
  });
});

describe("SponsorBlock and sections", () => {
  const segments = [{ start: 10_000, end: 20_000, category: "sponsor" }];

  it("marks segments as chapters even with the site's chapters off", () => {
    const d = made(decide(one({ sponsorBlock: { mode: "mark", segments } }), muxed()));
    expect(d.make.chapters).toEqual([
      { start: 0, end: 10_000, title: "" },
      { start: 10_000, end: 20_000, title: "Sponsor" },
      { start: 20_000, end: 60_000, title: "" },
    ]);
    expect(d.make.inputs[0]?.keep).toBeUndefined();
    expect(d.cut).toEqual({ marked: segments });
  });

  // A file whose picture starts a little after the file does: the keyframes
  // are read in the file's time, a shift of the muxer's later than the item's.
  it.each([
    ["30 a second, 23 ms after the file", 30, 23, 23],
    ["60 a second, 23 ms after the file, more than one of its frames", 60, 23, 23],
    ["30 a second, 100 ms after the file, which is the media's own", 30, 100, 0],
  ] as const)(
    "cuts segments out of a picture at %s from the item's time",
    (_, rate, after, shift) => {
      const file = [
        {
          duration: 60,
          pictureStart: after,
          streams: [
            { index: 0, kind: "picture" as const, codec: "h264" as const, frameRate: rate },
            { index: 1, kind: "sound" as const, codec: "aac" as const },
          ],
        },
      ];
      const keyframes = [0, 8_000, 22_000, 40_000].map((k) => k + shift);
      const d = made(decide(one({ sponsorBlock: { mode: "cut", segments } }), file, { keyframes }));
      // Where the file's keyframes lie in the item: the shift taken off.
      expect(d.cut).toEqual({ segments, kept: [{ from: 0, to: 8_000 }, { from: 22_000 }] });
      expect(d.make.inputs[0]?.keep).toEqual([
        { from: shift, to: 8_000 + shift },
        { from: 22_000 + shift },
      ]);
    },
  );

  // Bug: a segment's edge a few frames off the keyframe the site cut on,
  // as SponsorBlock's people-made times are, moved its stretch inward past
  // that keyframe, losing up to a whole group of pictures of what was kept,
  // and a short stretch holding one keyframe went entirely.
  it("cuts a segment on the keyframe just outside its stretch where its edge misses it by a quarter second or less, else inward", () => {
    const sb = (segs: ReadonlyArray<{ start: number; end: number; category: string }>) =>
      one({ sponsorBlock: { mode: "cut", segments: segs } });
    // Keyframes 40 ms inside the segment at each edge, at its scene cuts.
    const near = made(
      decide(sb(segments), muxed(), { keyframes: [0, 10_040, 13_000, 19_960, 30_000] }),
    );
    expect(near.cut).toEqual({ segments, kept: [{ from: 0, to: 10_040 }, { from: 19_960 }] });
    // Exactly a quarter second inside still counts; 260 ms is too far, so
    // the stretch moves inward as before.
    const edge = made(
      decide(sb(segments), muxed(), { keyframes: [0, 8_000, 10_250, 19_750, 22_000] }),
    );
    expect(edge.cut).toEqual({ segments, kept: [{ from: 0, to: 10_250 }, { from: 19_750 }] });
    const far = made(
      decide(sb(segments), muxed(), { keyframes: [0, 8_000, 10_260, 19_740, 22_000] }),
    );
    expect(far.cut).toEqual({ segments, kept: [{ from: 0, to: 8_000 }, { from: 22_000 }] });
    // A segment shorter than a quarter second: the stretch after it never
    // starts before the one before it ends, so no picture repeats.
    const tiny = [{ start: 10_000, end: 10_100, category: "sponsor" }];
    const touching = made(decide(sb(tiny), muxed(), { keyframes: [0, 9_950, 10_200, 30_000] }));
    expect(touching.cut).toEqual({
      segments: tiny,
      kept: [{ from: 0, to: 10_200 }, { from: 10_200 }],
    });
    // A short stretch between two segments, holding one keyframe, stays,
    // on the keyframes just outside it.
    const two = [
      { start: 10_000, end: 20_000, category: "sponsor" },
      { start: 21_600, end: 30_000, category: "sponsor" },
    ];
    const short = made(
      decide(sb(two), muxed(), { keyframes: [0, 10_050, 19_950, 20_800, 21_650, 30_000] }),
    );
    expect(short.cut).toEqual({
      segments: two,
      kept: [{ from: 0, to: 10_050 }, { from: 19_950, to: 21_650 }, { from: 30_000 }],
    });
  });

  // The same on a real video: its keyframes sit at its scene cuts, which
  // SponsorBlock's times miss by a few frames (captured, see the fixture's
  // README). Cut inward, it lost 27.7 s more than its segments.
  it("cuts a real video's SponsorBlock segments on its keyframes losing under 3 s of what it keeps and showing at most a quarter second at each segment edge", () => {
    const real = JSON.parse(
      fs.readFileSync(
        path.join(import.meta.dirname, "fixtures/keyframes/0e3GPea1Tyg-394.json"),
        "utf8",
      ),
    ) as {
      readonly duration: number;
      readonly segments: ReadonlyArray<{ start: number; end: number; category: string }>;
      readonly keyframes: ReadonlyArray<number>;
    };
    const file = [
      {
        duration: real.duration / 1000,
        streams: [
          { index: 0, kind: "picture" as const, codec: "av1" as const, frameRate: 30 },
          { index: 1, kind: "sound" as const, codec: "aac" as const },
        ],
      },
    ];
    const d = made(
      decide(one({ sponsorBlock: { mode: "cut", segments: real.segments } }), file, {
        keyframes: real.keyframes,
      }),
    );
    const kept = (d.cut as { kept: ReadonlyArray<{ from: number; to?: number }> }).kept;
    const covered = (a: number, b: number) =>
      kept.reduce(
        (n, k) => n + Math.max(0, Math.min(b, k.to ?? real.duration) - Math.max(a, k.from)),
        0,
      );
    const asked: Array<[number, number]> = [];
    let at = 0;
    for (const sg of real.segments) {
      if (sg.start > at) asked.push([at, sg.start]);
      at = Math.max(at, sg.end);
    }
    asked.push([at, real.duration]);
    const lost = asked.reduce((n, [a, b]) => n + (b - a - covered(a, b)), 0);
    expect(lost).toBeLessThan(3_000);
    // Nothing past a quarter second in from either edge of a segment shows.
    for (const sg of real.segments) expect(covered(sg.start + 250, sg.end - 250)).toBe(0);
  });

  // Bug: a section cut on keyframes ended mid-way between them, where a
  // copy runs on past the end by the frames B-frames reorder; and the stretch
  // it recorded started where the section asked, not on the keyframe the
  // copy begins on, which every later cut of it (chapters, subtitles) took
  // for the file's start.
  it("starts a section cut on keyframes on the keyframe at or before its start and ends it on the one nearest its end", () => {
    const asked = one({ section: { from: 5_000, to: 15_000, cut: "keyframes" } });
    expect(made(decide(asked, muxed())).snap).toEqual({
      path: "/w/clip.mp4",
      index: 0,
      keep: [{ from: 5_000, to: 15_000 }],
    });
    const d = made(decide(asked, muxed(), { keyframes: [0, 4_000, 8_000, 14_000, 17_000] }));
    expect(d.make.inputs[0]?.keep).toEqual([{ from: 4_000, to: 14_000 }]);
    expect(d.make.exact).toBeUndefined();
    expect(d.cut).toEqual({
      section: { from: 4_000, to: 14_000, exact: false },
      kept: [{ from: 4_000, to: 14_000 }],
    });
    // The nearer one, after its end.
    const after = made(decide(asked, muxed(), { keyframes: [0, 4_000, 8_000, 16_000] }));
    expect(after.make.inputs[0]?.keep).toEqual([{ from: 4_000, to: 16_000 }]);
    // None between its start and its end: the next one after.
    const later = made(decide(asked, muxed(), { keyframes: [0, 4_000, 30_000] }));
    expect(later.make.inputs[0]?.keep).toEqual([{ from: 4_000, to: 30_000 }]);
    // A section that runs to the end starts on its keyframe too.
    const open = made(
      decide(one({ section: { from: 5_000, cut: "keyframes" } }), muxed(), {
        keyframes: [0, 4_000, 8_000],
      }),
    );
    expect(open.make.inputs[0]?.keep).toEqual([{ from: 4_000 }]);
    expect(open.cut.section).toEqual({ from: 4_000, exact: false });
    // No keyframe known at or before its start: the start asked.
    const none = made(decide(asked, muxed(), { keyframes: [8_000, 14_000] }));
    expect(none.make.inputs[0]?.keep).toEqual([{ from: 5_000, to: 14_000 }]);
  });

  // Bug: a file's own end is no keyframe, so a section up to it went back to
  // the last keyframe and lost what comes after that one, unsaid.
  it.each([
    ["the video's own end", {}, 60_000, undefined],
    ["nearer to the video's end than to its last keyframe", {}, 57_500, undefined],
    ["nearer to the last keyframe", {}, 56_000, 55_000],
    ["the picture's end, before the sound's", { sound: 75 }, 60_000, 60_000],
    ["the end of the stretch its files hold", { starts: 100_000 }, 160_000, 160_000],
    [
      "the end of the sound's stretch, before the picture's",
      { starts: 100_000, sound: 58.0004 },
      157_500,
      158_000,
    ],
  ] as const)(
    "a section cut on keyframes that ends at %s ends at the nearest place a copy can",
    (_, file: { readonly starts?: number; readonly sound?: number }, to, ends) => {
      const { starts, sound = 60 } = file;
      const from = (starts ?? 0) + 50_000;
      const at = starts === undefined ? {} : { starts };
      const d = made(
        decide(
          one({
            files: [
              { path: "/w/picture.mp4", parts: ["picture"], ...at },
              { path: "/w/sound.m4a", parts: ["sound"], ...at },
            ],
            section: { from, to, cut: "keyframes" },
          }),
          [
            { duration: 60, streams: [{ index: 0, kind: "picture", codec: "h264" }] },
            { duration: sound, streams: [{ index: 0, kind: "sound", codec: "aac" }] },
          ],
          { keyframes: [40_000, 45_000, 50_000, 55_000] },
        ),
      );
      expect(d.cut.kept).toEqual([{ from, ...(ends === undefined ? {} : { to: ends }) }]);
    },
  );
});

// ---- files of their own, made with no tool but for a thumbnail

const folder = Effect.acquireRelease(
  Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
  (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
);

// A Media whose FFmpeg is never readied: a file made with no tool needs none.
const toolless = makeMedia(
  {
    ...hostOf(),
    ensureTool: () => Effect.die("no tool is needed"),
  },
  quiet,
  breaking,
);

const makeFiles = (media: Effect.Success<typeof toolless>, files: OutputInput) =>
  Effect.gen(function* () {
    const ended = yield* Deferred.make<Ended<Made>>();
    const r = yield* media.makeOutput(
      { task: "t1", epoch: 1, kind: "output", output: files.output },
      files,
      (e) => Deferred.succeed(ended, e),
    );
    expect(r).toEqual({ _tag: "started" });
    return yield* Deferred.await(ended);
  });

describe("files of their own", () => {
  // Bug: Media wrote and read its files with blocking calls outside Host's
  // guard, and a guarded call that found the drive quiet failed the step as
  // a defect, the tool's error, rather than holding it on its folder.
  it.effect(
    "holds the pass and each file of its own on its folder while the folder's drive doesn't answer",
    () =>
      Effect.gen(function* () {
        // Nothing in the folder: no call reaches it.
        const work = yield* folder;
        const media = yield* makeMedia(
          {
            ...hostOf(),
            files: filesWith((p) => Effect.fail(new Offline({ path: p }))),
            ensureTool: () =>
              Effect.succeed({
                _tag: "ready" as const,
                ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
              }),
          },
          quiet,
          breaking,
        );
        const step = { task: "t1", epoch: 1, kind: "pass" } as const;
        // The hold the call answers, or the one its step ends with.
        const holdOf = (
          start: (end: (e: unknown) => Effect.Effect<void>) => Effect.Effect<{ _tag: string }>,
        ) =>
          Effect.gen(function* () {
            const ended = yield* Deferred.make<unknown>();
            const r = yield* start((e) => Deferred.succeed(ended, e));
            return r._tag === "started" ? yield* Deferred.await(ended) : r;
          });
        const inputs: ReadonlyArray<OutputInput> = [
          { output: "description", text: "Hi", work },
          {
            output: "metadata",
            nfo: { libraryType: "films", catalog: { title: "F" }, site: "s", id: "1" },
            work,
          },
          {
            output: "subtitles",
            tracks: [
              {
                path: path.join(work, "in.en.vtt"),
                part: "subtitle:en",
                language: "en",
                automatic: false,
              },
            ],
            format: "srt",
            work,
          },
          { output: "thumbnail", path: path.join(work, "in.jpg"), work },
        ];
        const held = { _tag: "hold", hold: { code: "folder_offline", params: { path: work } } };
        expect(
          yield* holdOf((end) =>
            media.pass(
              step,
              input({
                files: [
                  { path: path.join(work, "picture.mp4"), parts: ["picture"] },
                  { path: path.join(work, "sound.m4a"), parts: ["sound"] },
                ],
                work,
              }),
              end,
            ),
          ),
        ).toMatchObject(held);
        for (const files of inputs)
          expect(
            yield* holdOf((end) =>
              media.makeOutput({ ...step, kind: "output", output: files.output }, files, end),
            ),
          ).toMatchObject(held);
        expect(fs.readdirSync(work)).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a caption track's lines whole, on the site's clock, and writes its file, only when one is asked for, cut as the media is",
    () =>
      Effect.gen(function* () {
        const work = yield* folder;
        const track = path.join(work, "in.en.vtt");
        fs.writeFileSync(
          track,
          "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOne\n\n00:00:03.000 --> 00:00:04.000\n[Music]\n\n00:00:12.000 --> 00:00:13.000\nIn 2024\n",
        );
        const media = yield* toolless;
        const input = (file: boolean) =>
          ({
            output: "transcript",
            tracks: [
              {
                path: track,
                language: "en",
                automatic: true,
                inSpokenLanguage: true,
                part: "subtitle:en",
              },
            ],
            kept: [{ from: 10_000 }],
            ...(file ? { fileOf: "subtitle:en" } : {}),
            head: { title: "A talk", link: "https://fixture.test/a" },
            site: "fixture",
            work,
          }) as const;
        // Kept for search alone: the lines and what made them, no file.
        const text = yield* makeFiles(media, input(false));
        expect(text).toEqual({
          _tag: "done",
          value: {
            files: [],
            notices: [],
            transcripts: [
              {
                source: "automatic",
                language: "en",
                inSpokenLanguage: true,
                madeBy: { site: "fixture", track: "subtitle:en", format: "vtt" },
                lines: [
                  { at: 1_000, end: 2_000, text: "One" },
                  { at: 12_000, end: 13_000, text: "In 2024" },
                ],
              },
            ],
          },
        });
        expect(fs.readdirSync(work)).toEqual(["in.en.vtt"]);
        // Asked as a file: what the media holds of them, beside the title, link and source.
        const file = yield* makeFiles(media, input(true));
        expect(file).toMatchObject({
          _tag: "done",
          value: { files: [{ path: path.join(work, "transcript.txt") }] },
        });
        expect(fs.readFileSync(path.join(work, "transcript.txt"), "utf8")).toBe(
          "A talk\nhttps://fixture.test/a\nFrom the site's automatic captions, en\n\n[0:02] In 2024\n",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "makes no transcript from a track with no speech, too many cues or more than 50 MB, saying so for the last two",
    () =>
      Effect.gen(function* () {
        const work = yield* folder;
        const quiet = path.join(work, "quiet.en.vtt");
        fs.writeFileSync(quiet, "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n[Music]\n");
        const big = path.join(work, "big.en.vtt");
        fs.writeFileSync(
          big,
          `WEBVTT\n\n${Array.from({ length: 200_001 }, (_, i) => `00:00:00.000 --> 00:00:00.500\ncue ${i}\n`).join("\n")}`,
        );
        // Over 50 MB in bytes though under it in characters: two bytes each.
        const heavy = path.join(work, "heavy.en.srt");
        fs.writeFileSync(
          heavy,
          `1\n00:00:00,000 --> 00:00:01,000\n${"é".repeat(MAX_CAPTION_BYTES / 2 + 1)}\n`,
        );
        const media = yield* toolless;
        const of = (p: string) =>
          ({
            output: "transcript",
            tracks: [{ path: p, automatic: false, inSpokenLanguage: false, part: "subtitle:x" }],
            fileOf: "subtitle:x",
            head: { title: "T", link: "" },
            site: "fixture",
            work,
          }) as const;
        expect(yield* makeFiles(media, of(quiet))).toEqual({
          _tag: "done",
          value: { files: [], notices: [], transcripts: [] },
        });
        for (const p of [big, heavy])
          expect(yield* makeFiles(media, of(p))).toEqual({
            _tag: "done",
            value: {
              files: [],
              notices: [{ code: "subtitle_too_large", params: {} }],
              transcripts: [],
            },
          });
      }).pipe(Effect.scoped),
  );

  it.effect("converts subtitle files, cut as the media is, keeping a bitmap track as served", () =>
    Effect.gen(function* () {
      const work = yield* folder;
      fs.writeFileSync(
        path.join(work, "in.en.vtt"),
        "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOne\n\n00:00:12.000 --> 00:00:13.000\nTwo\n",
      );
      fs.writeFileSync(path.join(work, "in.ja.sup"), "PG");
      const media = yield* toolless;
      const e = yield* makeFiles(media, {
        output: "subtitles",
        tracks: [
          {
            path: path.join(work, "in.en.vtt"),
            part: "subtitle:en",
            language: "en",
            automatic: false,
          },
          {
            path: path.join(work, "in.ja.sup"),
            part: "subtitle:ja",
            language: "ja",
            automatic: true,
          },
        ],
        format: "srt",
        kept: [{ from: 0, to: 5_000 }, { from: 10_000 }],
        work,
      });
      expect(e).toEqual({
        _tag: "done",
        value: {
          files: [
            {
              path: path.join(work, "subtitle.0.en.srt"),
              part: "subtitle:en",
              language: "en",
              automatic: false,
            },
            {
              path: path.join(work, "subtitle.1.ja.sup"),
              part: "subtitle:ja",
              language: "ja",
              automatic: true,
            },
          ],
          notices: [],
        },
      });
      expect(fs.readFileSync(path.join(work, "subtitle.0.en.srt"), "utf8")).toBe(
        "1\n00:00:01,000 --> 00:00:02,000\nOne\n\n2\n00:00:07,000 --> 00:00:08,000\nTwo\n",
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "makes no file beside the video of a track with no words, nor of one too large to read, saying so",
    () =>
      Effect.gen(function* () {
        const work = yield* folder;
        fs.writeFileSync(path.join(work, "in.en.srt"), "1\n00:00:01,000 --> 00:00:03,000\n \n\n");
        fs.writeFileSync(path.join(work, "in.de.srt"), "1\n00:00:01,000 --> 00:00:03,000\nHallo\n");
        const cue = "1\n00:00:01,000 --> 00:00:03,000\nBonjour\n\n";
        fs.writeFileSync(path.join(work, "in.fr.srt"), cue + " ".repeat(MAX_CAPTION_BYTES));
        const media = yield* toolless;
        const e = yield* makeFiles(media, {
          output: "subtitles",
          tracks: [
            {
              path: path.join(work, "in.en.srt"),
              part: "subtitle:en",
              language: "en",
              automatic: false,
            },
            {
              path: path.join(work, "in.de.srt"),
              part: "subtitle:de",
              language: "de",
              automatic: false,
            },
            {
              path: path.join(work, "in.fr.srt"),
              part: "subtitle:fr",
              language: "fr",
              automatic: false,
            },
          ],
          format: "srt",
          work,
        });
        expect(e).toEqual({
          _tag: "done",
          value: {
            files: [
              {
                path: path.join(work, "subtitle.1.de.srt"),
                part: "subtitle:de",
                language: "de",
                automatic: false,
              },
            ],
            notices: [
              { code: "subtitle_left_out", params: { language: "en", why: "no_words" } },
              { code: "subtitle_left_out", params: { language: "fr", why: "unreadable" } },
            ],
          },
        });
      }).pipe(Effect.scoped),
  );

  it.effect("reads a subtitle file in UTF-16 or UTF-8 by its byte order mark", () =>
    Effect.gen(function* () {
      const work = yield* folder;
      const srt = "1\n00:00:01,000 --> 00:00:02,000\nÜber café\n";
      const be = Buffer.from(`\uFEFF${srt}`, "utf16le").swap16();
      fs.writeFileSync(path.join(work, "le.srt"), Buffer.from(`\uFEFF${srt}`, "utf16le"));
      fs.writeFileSync(path.join(work, "be.srt"), be);
      fs.writeFileSync(path.join(work, "u8.srt"), Buffer.from(`\uFEFF${srt}`, "utf8"));
      const media = yield* toolless;
      const e = yield* makeFiles(media, {
        output: "subtitles",
        tracks: ["le", "be", "u8"].map((n) => ({
          path: path.join(work, `${n}.srt`),
          part: `subtitle:${n}`,
          language: "de",
          automatic: false,
        })),
        format: "vtt",
        work,
      });
      expect(e._tag).toBe("done");
      for (const i of [0, 1, 2])
        expect(fs.readFileSync(path.join(work, `subtitle.${i}.de.vtt`), "utf8")).toBe(
          "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nÜber café\n",
        );
    }).pipe(Effect.scoped),
  );

  it.effect("takes a JPEG thumbnail as it is, with no tool", () =>
    Effect.gen(function* () {
      const work = yield* folder;
      fs.writeFileSync(
        path.join(work, "thumbnail.jpeg"),
        // Its start and its frame's header, 160x90 (hand-written).
        Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 90, 0, 160, 3]),
      );
      const media = yield* toolless;
      const e = yield* makeFiles(media, {
        output: "thumbnail",
        path: path.join(work, "thumbnail.jpeg"),
        work,
      });
      expect(e).toMatchObject({
        _tag: "done",
        value: { files: [{ path: path.join(work, "thumbnail.jpg") }] },
      });
    }).pipe(Effect.scoped),
  );
});

describe("Convert", () => {
  type Pic = Parameters<typeof encodeOf>[1];
  const pic = (more: Partial<Pic>): Pic => ({ index: 0, kind: "picture", ...more });
  const sdr = { bitDepth: 8, chroma: "420", variableFrameRate: false, frameRate: 30 } as const;
  const hdr = { bitDepth: 10, chroma: "420", hdr: true, frameRate: 24 } as const;
  const words = { quality: "auto", speed: "auto" } as const;
  // What Convert makes of each picture: the numbers are Arroxy's for each
  // encoder's words (x264 18/22/26, x265 20/24/28, SVT-AV1 28/32/38).
  it.each([
    [
      "VP9 to H.264: 8-bit at a steady rate, naming what the site served",
      { to: "h264", ...words },
      pic({ codec: "vp9", ...sdr }),
      { codec: "h264", quality: 22, speed: "medium", depth: 8, frameRate: 30 },
      [{ code: "picture_converted", params: { from: "vp9", to: "h264" } }],
    ],
    [
      "an H.264 every app plays: nothing",
      { to: "h264", ...words },
      pic({ codec: "h264", ...sdr }),
      undefined,
      [],
    ],
    [
      "a phone's H.264 at a varying rate: the standard rate nearest, so every app plays it",
      { to: "h264", ...words },
      pic({ codec: "h264", ...sdr, variableFrameRate: true, frameRate: 29.5 }),
      { codec: "h264", quality: 22, speed: "medium", depth: 8, frameRate: 30000 / 1001 },
      [{ code: "picture_made_playable", params: {} }],
    ],
    [
      "a 10-bit 4:2:2 H.264: 8-bit 4:2:0",
      { to: "h264", quality: "higher", speed: "faster" },
      pic({ codec: "h264", ...sdr, bitDepth: 10, chroma: "422" }),
      { codec: "h264", quality: 18, speed: "fast", depth: 8, frameRate: 30 },
      [{ code: "picture_made_playable", params: {} }],
    ],
    [
      "HDR VP9 to H.264: made SDR, saying so",
      { to: "h264", quality: "smaller", speed: "slower" },
      pic({ codec: "vp9", ...hdr }),
      { codec: "h264", quality: 26, speed: "slow", depth: 8, sdr: true, frameRate: 24 },
      [
        { code: "picture_converted", params: { from: "vp9", to: "h264" } },
        { code: "made_sdr", params: {} },
      ],
    ],
    [
      "HDR VP9 to AV1: HDR kept at 10 bits",
      { to: "av1", quality: "smaller", speed: "slower" },
      pic({ codec: "vp9", ...hdr }),
      { codec: "av1", quality: 38, speed: "5", depth: 10 },
      [{ code: "picture_converted", params: { from: "vp9", to: "av1" } }],
    ],
    [
      "H.264 to H.265",
      { to: "hevc", ...words },
      pic({ codec: "h264", ...sdr }),
      { codec: "hevc", quality: 24, speed: "medium", depth: 8 },
      [{ code: "picture_converted", params: { from: "h264", to: "hevc" } }],
    ],
    [
      "an AV1 to AV1: nothing",
      { to: "av1", ...words },
      pic({ codec: "av1", ...hdr }),
      undefined,
      [],
    ],
  ] as const)("converts %s", (_, convert, source, encode, notices) => {
    const made = encodeOf(convert, source);
    expect(made?.encode).toEqual(encode);
    expect(made?.notices ?? []).toEqual(notices);
  });

  const slowed = (to: number, from: number, motion: string, why: object = { why: "download" }) => ({
    code: "frame_rate_converted",
    params: { to, from, motion, ...why },
  });
  const NTSC = 60_000 / 1001;
  it.each([
    ["60 to 30: every second picture", 60, 30, 30, slowed(30, 60, "even")],
    // Exactly 30 would now and then keep two neighbouring pictures.
    ["59.94 to 30: 29.97, which reads as 30", NTSC, 30, 30_000 / 1001, slowed(30, 60, "even")],
    ["119.88 to 60: 59.94", 2 * NTSC, 60, NTSC, slowed(60, 120, "even")],
    ["60 to 24: unevenly, said", 60, 24, 24, slowed(24, 60, "uneven")],
    ["30.5 to 30: as it is", 30.5, 30, undefined, undefined],
    ["61.2, a drifting 60, to 60: as it is", 61.2, 60, undefined, undefined],
    ["24 to 30: never up", 24, 30, undefined, undefined],
    ["a rate the file doesn't say: as it is", undefined, 30, undefined, undefined],
  ] as const)("under a frame-rate cap, converts %s", (_, from, cap, made, notice) => {
    const { frameRate: _rate, ...still } = pic({ codec: "h264", ...sdr });
    const e = encodeOf(
      { ...words, frameRate: cap },
      from === undefined ? still : { ...still, frameRate: from },
    );
    expect(e?.encode.frameRate).toBe(made);
    expect(e?.notices ?? []).toEqual(notice === undefined ? [] : [notice]);
  });
  it.each([
    ["H.265 with its HDR", { codec: "hevc", ...hdr }, [], "hevc", 10],
    ["AV1 where no card makes it", { codec: "av1", ...sdr }, ["h264"], "av1", 8],
    ["VP9 into a card's AV1", { codec: "vp9", ...sdr }, ["av1"], "av1", 8],
    ["VP9 into H.264 where no card makes AV1", { codec: "vp9", ...sdr }, ["h264"], "h264", 8],
    ["HDR VP9 into H.265, which keeps it", { codec: "vp9", ...hdr }, ["h264"], "hevc", 10],
  ] as const)("lowers the frame rate of %s", (_, source, cards, codec, depth) => {
    const e = encodeOf(
      { ...words, frameRate: 30, served: 1080 },
      pic({ ...source, frameRate: 60 }),
      undefined,
      { cards },
    );
    expect(e?.encode).toMatchObject({ codec, depth, frameRate: 30 });
    // The codec wasn't asked for, so it isn't given as the reason.
    expect(e?.notices).toEqual([slowed(30, 60, "even", { why: "site", height: 1080 })]);
  });

  // Bug: "AV1 video", whose line promises smaller files, made a 2.5 MB
  // download 5 MB at Automatic.  Below Higher, a picture re-encoded into a
  // codec no less efficient than its own spends no more than the download's
  // picture did; into a less efficient one the same rate would look visibly
  // worse than the download, so it isn't capped.  The download's picture
  // rate is its stream's own, as MP4 gives it, else its file's less its
  // sound, as for Matroska, which names no stream's rate.
  const mp4 = (codec: Pic["codec"] | undefined, more: Partial<Pic> = {}): Inspected => ({
    bitrate: 1_400_000,
    streams: [
      pic({ ...sdr, ...(codec === undefined ? {} : { codec }), bitrate: 1_200_000, ...more }),
    ],
  });
  it.each([
    [
      "H.264 to AV1 at Automatic: at most the download's rate",
      mp4("h264"),
      "av1",
      "auto",
      1_200_000,
    ],
    ["H.264 to AV1 at Smaller files: the same", mp4("h264"), "av1", "smaller", 1_200_000],
    ["H.264 to AV1 at Higher: uncapped, a larger file", mp4("h264"), "av1", "higher", undefined],
    ["VP9 to H.265 at Automatic: capped", mp4("vp9"), "hevc", "auto", 1_200_000],
    ["MPEG-4 Part 2 to H.264 at Automatic: capped", mp4(undefined), "h264", "auto", 1_200_000],
    [
      "a phone's H.264 made playable: capped",
      mp4("h264", { variableFrameRate: true }),
      "h264",
      "auto",
      1_200_000,
    ],
    [
      "VP9 to H.264 at Automatic: uncapped, H.264 needs more",
      mp4("vp9"),
      "h264",
      "auto",
      undefined,
    ],
    [
      "AV1 to H.265 at Automatic: uncapped, H.265 needs more",
      mp4("av1"),
      "hevc",
      "auto",
      undefined,
    ],
    [
      "a WebM of H.264 alone, which names only the file's rate: the file's",
      { bitrate: 700_000, streams: [pic({ codec: "h264", ...sdr })] },
      "av1",
      "auto",
      700_000,
    ],
    [
      "a file of H.264 and AAC naming only the sound's rate: the file's less the sound's",
      {
        bitrate: 1_000_000,
        streams: [
          pic({ codec: "h264", ...sdr }),
          { index: 1, kind: "sound", codec: "aac", bitrate: 128_000 },
        ],
      },
      "av1",
      "auto",
      872_000,
    ],
    [
      "a Matroska file of H.264 and Opus, which names no stream's rate: the file's, sound and all",
      {
        bitrate: 1_000_000,
        streams: [pic({ codec: "h264", ...sdr }), { index: 1, kind: "sound", codec: "opus" }],
      },
      "av1",
      "auto",
      1_000_000,
    ],
    [
      "a file that names no rate: uncapped",
      { streams: [pic({ codec: "h264", ...sdr })] },
      "av1",
      "auto",
      undefined,
    ],
  ] as const)("caps the conversion of %s", (_, file, to, quality, maxRate) => {
    const d = decide(
      input({
        files: [{ path: "/w/picture.mkv", parts: ["picture"] }],
        parts: ["picture"],
        convert: { to, quality, speed: "auto" },
      }),
      [file as Inspected],
    );
    expect(d._tag === "make" ? d.make.picture : d._tag).toMatchObject({ codec: to });
    expect(d._tag === "make" ? d.holdTo : undefined).toEqual(maxRate);
  });

  // Bug: NVIDIA's AV1 took H.264's numbers, though its scale runs 0-63, and
  // made 3 times the processor's file for the same look.  Each card's number
  // per word is the one whose VMAF matched the processor's at that word, on
  // Dog Cart, Sintel and Tears of Steel (an RTX 4090, FFmpeg
  // 9.0.2): the measured table in `encoderSpecs`' comment.  AMD's AV1 is its
  // documented quantizer index, SVT-AV1's CRF times 4, unmeasured.
  it.each([
    ["av1_nvenc", "av1", { higher: 32, auto: 34, smaller: 38 }],
    ["hevc_nvenc", "hevc", { higher: 24, auto: 28, smaller: 32 }],
    ["h264_nvenc", "h264", { higher: 22, auto: 26, smaller: 30 }],
    ["av1_amf", "av1", { higher: 112, auto: 128, smaller: 152 }],
  ] as const)(
    "converts on %s at the number that looks like the processor's",
    (encoder, codec, numbers) => {
      for (const quality of ["higher", "auto", "smaller"] as const) {
        const e = onEncoder({ codec, quality: 0, depth: 8 }, encoder, {
          to: codec,
          quality,
          speed: "auto",
        });
        expect([quality, e.quality]).toEqual([quality, numbers[quality]]);
      }
    },
  );

  // A pass that converts a VP9 picture at 1 Mbit/s to `to`, its processor's
  // make as `make` runs it; a file it made holds a picture at 250 kbit/s a
  // byte, which a `matroska` one names only as the file's rate, with its
  // sound's 128 kbit/s.
  const converting = (
    make: (m: Make, report: Report) => Effect.Effect<MakeDone | void, ProcessorError>,
    to: "h264" | "av1" = "h264",
    matroska = false,
  ) =>
    Effect.gen(function* () {
      const work = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      for (const f of ["picture.webm", "sound.m4a"]) fs.writeFileSync(path.join(work, f), "1234");
      const made: Array<Make> = [];
      const processor: Processor = {
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            inspect: ({ path: p }) =>
              matroska && path.basename(p).startsWith("media.")
                ? Effect.succeed({
                    duration: 1000,
                    bitrate: fs.statSync(p).size * 250_000 + 128_000,
                    streams: [
                      { index: 0, kind: "picture" as const, codec: to, ...sdr },
                      { index: 1, kind: "sound" as const, codec: "aac" as const },
                    ],
                  })
                : Effect.succeed({
                    duration: 1000,
                    streams: p.endsWith("sound.m4a")
                      ? [
                          {
                            index: 0,
                            kind: "sound" as const,
                            codec: "aac" as const,
                            bitrate: 128_000,
                          },
                        ]
                      : [
                          {
                            index: 0,
                            kind: "picture" as const,
                            codec: p.endsWith(".webm") ? ("vp9" as const) : ("h264" as const),
                            ...sdr,
                            bitrate: path.basename(p).startsWith("media.")
                              ? fs.statSync(p).size * 250_000
                              : 1_000_000,
                          },
                        ],
                  }),
            make: ({ make: m, report }) =>
              Effect.suspend(
                () => (made.push(m), Effect.map(make(m, report), (done) => done ?? {})),
              ),
          })),
      };
      const base = hostOf();
      const host = {
        ...base,
        ensureTool: () =>
          Effect.succeed({
            _tag: "ready" as const,
            ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
          }),
      };
      const media = yield* makeMedia(host, quiet, processor);
      const step = { task: "t1", epoch: 1, kind: "pass" } as const;
      // Each end, in order: a run held for a slot ends again once it runs.
      const ends = yield* Queue.unbounded<PassEnded>();
      const run = media.pass(
        step,
        input({
          files: [
            { path: path.join(work, "picture.webm"), parts: ["picture"] },
            { path: path.join(work, "sound.m4a"), parts: ["sound"] },
          ],
          container: { video: "auto" },
          convert: { to, ...words },
          soundCodec: "aac",
          work,
        }),
        (e) => Queue.offer(ends, e),
      );
      return { work, host, media, step, run, ended: Queue.take(ends), made };
    });

  it.effect(
    "runs as converting the picture on the processor's encoder, in a CPU slot, with when it should end at its speed, and still reads as converting the picture once done, until its task is removed",
    () =>
      Effect.gen(function* () {
        const going = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();
        // 120 s of a 300 s video made, at 6 times its speed: 30 s left.
        const { host, media, step, run, ended, made } = yield* converting((m, report) =>
          report
            .progress({ done: 120, total: 300, unit: "seconds", rate: 6 })
            .pipe(
              Effect.andThen(Deferred.succeed(going, undefined)),
              Effect.andThen(Deferred.await(finish)),
              Effect.andThen(Effect.sync(() => fs.writeFileSync(m.output, "1234"))),
            ),
        );
        // Every CPU slot taken: it waits for one.
        const taken = [yield* host.lease("cpu", 0), yield* host.lease("cpu", 0)];
        yield* run;
        expect(yield* ended).toMatchObject({ _tag: "hold", hold: { code: "slot" } });
        for (const l of taken) if ("release" in l) yield* l.release;
        yield* run;
        yield* Deferred.await(going);
        expect(made[0]?.picture).toMatchObject({ codec: "h264", depth: 8 });
        expect(media.opOf(step)).toBe("convert_picture");
        expect(media.encoderOf(step)).toEqual({ on: "cpu", name: "x264" });
        const at = (yield* now) / 1000;
        expect(Date.parse(media.progressOf(step)?.eta ?? "") - at).toBe(30_000);
        yield* Deferred.succeed(finish, undefined);
        expect(yield* ended).toMatchObject({ _tag: "done" });
        expect(media.opOf(step)).toBe("convert_picture");
        expect(media.encoderOf(step)).toEqual({ on: "cpu", name: "x264" });
        // Another task's removal leaves it; its own forgets it.
        media.forget("t");
        expect(media.opOf(step)).toBe("convert_picture");
        media.forget(step.task);
        expect([media.opOf(step), media.encoderOf(step), media.containerOf(step)]).toEqual([
          undefined,
          undefined,
          undefined,
        ]);
      }).pipe(Effect.scoped),
  );

  // Bug: "AV1 video", whose line promises smaller files, made a 2.5 MB
  // download 5 MB at Automatic.  The first run is uncapped, so a picture that
  // comes out no faster than the download's keeps its word's look; only one
  // above it runs again, at a lower quality number, and the smaller file
  // stands.  Bug: that run was under a peak limit, which took the look of a
  // busy scene (VMAF 98 to 79 on camera clips); now one takes over only
  // where the encoder's scale ends first.  The downloaded files hold 8 bytes.  The file that
  // doesn't stand is gone before the other gets its name, which a full APFS
  // drive refuses else, and the conversion would be made again.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["at the download's rate: one run, uncapped", ["1234"], ["first"], "1234", "converted_smaller"],
    [
      "above it: once more, at a lower quality, which stands",
      ["1234567890", "123"],
      ["first", "lower"],
      "123",
      "converted_smaller",
    ],
    [
      "far above it, past the scale's end: once more, under a peak limit, which stands",
      ["1".repeat(40), "123"],
      ["first", 1_000_000],
      "123",
      "converted_smaller",
    ],
    [
      "above it, and the second run fails: the first file stands, saying it grew",
      ["1234567890", "fail"],
      ["first", "lower"],
      "1234567890",
      "converted_larger",
    ],
    [
      "above it, and the second run no smaller: the first file stands",
      ["1234567890", "12345678901"],
      ["first", "lower"],
      "1234567890",
      "converted_larger",
    ],
  ] as const)(
    "converts VP9 to AV1 at Automatic, on a drive with no room for a name while a second file is there, whose picture came out %s",
    ([, outputs, runsAs, kept, notice]) =>
      Effect.gen(function* () {
        fileOps.rename = async (from, to) => {
          const second = fs
            .readdirSync(path.dirname(from))
            .find((f) => f.startsWith("media.again"));
          if (second !== undefined && second !== path.basename(from))
            throw Object.assign(new Error("ENOSPC: rename"), { code: "ENOSPC" });
          await realOps.rename(from, to);
        };
        let runs = 0;
        const { work, run, ended, made } = yield* converting((m) => {
          const out = outputs[runs++]!;
          return out === "fail"
            ? Effect.fail({
                _tag: "engine_error",
                code: "ffmpeg",
                class: { _tag: "final" },
              } as const)
            : Effect.sync(() => fs.writeFileSync(m.output, out));
        }, "av1");
        yield* run;
        const end = yield* ended;
        // SVT-AV1's number: a higher one is a lower quality.
        const automatic = made[0]!.picture!.quality;
        expect(
          made.map(
            ({ picture }) => picture!.maxRate ?? (picture!.quality > automatic ? "lower" : "first"),
          ),
        ).toEqual(runsAs);
        expect(end._tag === "done" && fs.readFileSync(end.value.path, "utf8")).toBe(kept);
        expect(end._tag === "done" && end.value.notices.map((n) => n.code)).toContain(notice);
        expect(fs.readdirSync(work).filter((f) => f.startsWith("media.again"))).toEqual([]);
      }).pipe(
        Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, realOps))),
        Effect.scoped,
      ),
  );

  // Bug: a drive busy or asleep for some seconds had a finished conversion
  // deleted and made again, as often as it met one.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["named", ["1234"], "1234"],
    ["made a second time to compare", ["1234567890", "123"], "123"],
  ] as const)(
    "keeps a conversion just %s while its drive gives no answer, and converts nothing again",
    ([when, outputs, kept]) =>
      onHangingDrive(({ hang, silent, back }) =>
        Effect.gen(function* () {
          let runs = 0;
          const { media, step, run, ended, made } = yield* converting(
            (m) =>
              Effect.sync(() => {
                fs.writeFileSync(m.output, outputs[runs++]!);
                if (when !== "named" && runs === outputs.length) hang();
              }),
            "av1",
          );
          if (when === "named")
            fileOps.rename = async (from, to) => {
              await realOps.rename(from, to);
              hang();
            };
          yield* run;
          yield* silent;
          // One that has its name on the drive waits for nothing more.
          if (when !== "named" || flushesNames) {
            expect(media.waitOf(step)?.code).toBe(
              when === "named" ? silentOnceNamed : "folder_offline",
            );
            // Its slot is another conversion's meanwhile.
            expect(media.convertingOn("cpu")).toBe(0);
            back();
          }
          const end = yield* ended;
          expect(media.waitOf(step)).toBeUndefined();
          expect(end._tag === "done" && fs.readFileSync(end.value.path, "utf8")).toBe(kept);
          expect(made).toHaveLength(outputs.length);
        }),
      ),
  );

  // A made Matroska file names only its whole rate: the copied sound's is
  // taken off it, so a picture at the download's rate isn't run again.
  it.effect("converts VP9 to AV1 in Matroska at the download's picture rate in one run", () =>
    Effect.gen(function* () {
      const { run, ended, made } = yield* converting(
        (m) => Effect.sync(() => fs.writeFileSync(m.output, "1234")),
        "av1",
        true,
      );
      yield* run;
      expect(yield* ended).toMatchObject({ _tag: "done" });
      expect(made.map((m) => m.picture?.maxRate)).toEqual([undefined]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails as the conversion's own failure, saying how far it got, keeping what was downloaded",
    () =>
      Effect.gen(function* () {
        const { work, run, ended } = yield* converting((m, report) =>
          Effect.andThen(
            report.progress({ done: 724.6, total: 1000, unit: "seconds" }),
            Effect.fail({
              _tag: "engine_error",
              code: "ffmpeg",
              class: { _tag: "final" },
            } as const),
          ),
        );
        yield* run;
        expect(yield* ended).toEqual({
          _tag: "failed",
          failure: { code: "conversion_failed", params: { tool: "breaking", at: 724 } },
        });
        expect(fs.readdirSync(work).sort()).toEqual(["picture.webm", "sound.m4a"]);
      }).pipe(Effect.scoped),
  );
});

describe("Convert on the graphics card", () => {
  const sdr = { bitDepth: 8, chroma: "420", variableFrameRate: false, frameRate: 30 } as const;
  type Card = { readonly encoder: string; readonly codec: "h264" | "hevc" | "av1" };
  // A Media over a processor whose FFmpeg has `cards`, each passing its
  // trial unless `failsTrial` names it, and whose make runs `make`; its
  // trials counted, its settings and kept trials file as given.  Its pass
  // converts a VP9 picture at 1 Mbit/s to `to`; a file it made holds a
  // picture at 250 kbit/s a byte.
  const cardMedia = (o: {
    readonly cards: ReadonlyArray<Card>;
    readonly to?: "h264" | "av1" | "frame rate";
    readonly failsTrial?: ReadonlyArray<string>;
    readonly make?: (m: Make) => Effect.Effect<void, ProcessorError>;
    readonly settings?: { readonly encoder: "auto" | "cpu"; readonly numbers: EncoderNumbers };
    readonly trials?: string;
    readonly version?: string;
    readonly listingFails?: { fails: boolean };
    // FFmpeg's version as Host gives it each time, which a test may change.
    readonly versionNow?: { v: string };
    readonly trialHangs?: boolean;
    // Whether FFmpeg is set up, which a test may change; it is by default.
    readonly ffmpegReady?: { yes: boolean };
  }) =>
    Effect.gen(function* () {
      const work = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      for (const f of ["picture.webm", "sound.m4a"]) fs.writeFileSync(path.join(work, f), "1234");
      const made: Array<Make> = [];
      const tried: Array<string> = [];
      const listings = { n: 0 };
      const processor: Processor = {
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            inspect: ({ path: p }) =>
              Effect.succeed({
                duration: 10,
                streams: p.endsWith("sound.m4a")
                  ? [{ index: 0, kind: "sound" as const, codec: "aac" as const }]
                  : [
                      {
                        index: 0,
                        kind: "picture" as const,
                        codec: "vp9" as const,
                        ...sdr,
                        bitrate: path.basename(p).startsWith("media.")
                          ? fs.statSync(p).size * 250_000
                          : 1_000_000,
                      },
                    ],
              }),
            encoders: () =>
              (listings.n++, o.listingFails?.fails === true)
                ? Effect.fail({
                    _tag: "engine_error",
                    code: "ffmpeg",
                    class: { _tag: "final" },
                  } as const)
                : Effect.succeed(o.cards),
            trial: ({ encoder }) =>
              Effect.suspend(() => {
                tried.push(encoder.encoder);
                if (o.trialHangs === true) return Effect.never;
                return o.failsTrial?.includes(encoder.encoder) === true
                  ? Effect.fail({
                      _tag: "engine_error",
                      code: "encoder_failed",
                      class: { _tag: "final" },
                    } as const)
                  : Effect.void;
              }),
            make: ({ make: m }) =>
              Effect.suspend(() => {
                made.push(m);
                return Effect.as(
                  (o.make ?? ((x: Make) => Effect.sync(() => fs.writeFileSync(x.output, "1"))))(m),
                  {},
                );
              }),
          })),
      };
      const base = hostOf();
      const ffmpeg = () => ({
        tool: "ffmpeg" as const,
        version: o.versionNow?.v ?? o.version ?? "8.0",
        dir: work,
        files: {},
      });
      // Each step's ask for a tool, which may start its setup.
      const asks: Array<ToolName> = [];
      const host = {
        ...base,
        ensureTool: (tool: ToolName) =>
          Effect.sync(() => {
            asks.push(tool);
            return o.ffmpegReady?.yes === false
              ? ({
                  _tag: "failed",
                  failure: { code: "no_tool_for_platform", params: { tool } },
                } as const)
              : ({ _tag: "ready", ref: ffmpeg() } as const);
          }),
        readyTool: () => Effect.succeed(o.ffmpegReady?.yes === false ? undefined : ffmpeg()),
      };
      const media = yield* makeMedia(
        host,
        {
          ...quiet,
          ...(o.settings === undefined ? {} : { settings: Effect.succeed(o.settings) }),
          ...(o.trials === undefined ? {} : { trials: o.trials }),
        },
        processor,
      );
      const pass = (task: string) =>
        Effect.gen(function* () {
          const own = path.join(work, task);
          fs.mkdirSync(own, { recursive: true });
          const ended = yield* Deferred.make<PassEnded>();
          const step = { task, epoch: 1, kind: "pass" } as const;
          yield* media.pass(
            step,
            input({
              files: [
                { path: path.join(work, "picture.webm"), parts: ["picture"] },
                { path: path.join(work, "sound.m4a"), parts: ["sound"] },
              ],
              container: { video: "auto" },
              convert: {
                ...(o.to === "frame rate" ? { frameRate: 24 } : { to: o.to ?? "h264" }),
                quality: "auto",
                speed: "auto",
              },
              soundCodec: "aac",
              work: own,
            }),
            (e) => Deferred.succeed(ended, e),
          );
          return { step, ended: yield* Deferred.await(ended) };
        });
      return { media, host, pass, made, tried, listings, work, asks };
    });
  const apple = { encoder: "h264_videotoolbox", codec: "h264" } as const;
  const nvidia = { encoder: "h264_nvenc", codec: "h264" } as const;

  // A card that fails the picture hands it to the processor, whose file came
  // out above the download's rate: the run held to the rate is the
  // processor's too, never the card's that just failed.
  it.effect("converts once more on the processor, made smaller, after the card failed", () =>
    Effect.gen(function* () {
      const outputs = ["1234567890", "123"];
      const m = yield* cardMedia({
        cards: [{ encoder: "av1_nvenc", codec: "av1" }],
        to: "av1",
        make: (x) =>
          x.picture?.encoder === "av1_nvenc"
            ? Effect.fail({
                _tag: "engine_error",
                code: "ffmpeg",
                class: { _tag: "final" },
              } as const)
            : Effect.sync(() => fs.writeFileSync(x.output, outputs.shift()!)),
      });
      const { ended } = yield* m.pass("t1");
      expect(m.made.map((x) => x.picture?.encoder)).toEqual(["av1_nvenc", undefined, undefined]);
      expect(m.made[2]!.picture!.quality).toBeGreaterThan(m.made[1]!.picture!.quality);
      expect(ended._tag === "done" && fs.readFileSync(ended.value.path, "utf8")).toBe("123");
    }).pipe(Effect.scoped),
  );

  // The download is VP9 and nobody asked for AV1, which fewer players take.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["its trial", { failsTrial: ["av1_nvenc"] }, []],
    ["the picture", {}, ["av1_nvenc"]],
  ] as const)(
    "under a frame-rate cap alone, a card that fails %s leaves the processor H.264, never its own AV1",
    ([, fails, first]) =>
      Effect.gen(function* () {
        const m = yield* cardMedia({
          cards: [{ encoder: "av1_nvenc", codec: "av1" }],
          to: "frame rate",
          ...fails,
          make: (x) =>
            x.picture?.encoder === "av1_nvenc"
              ? Effect.fail({
                  _tag: "engine_error",
                  code: "ffmpeg",
                  class: { _tag: "final" },
                } as const)
              : Effect.sync(() => fs.writeFileSync(x.output, "1")),
        });
        // The first conversion finds the card, still to be tested.
        yield* m.pass("t0");
        m.made.length = 0;
        const { ended, step } = yield* m.pass("t1");
        expect(m.made.map((x) => x.picture?.encoder ?? x.picture?.codec)).toEqual([
          ...first,
          "h264",
        ]);
        expect(ended).toMatchObject({ _tag: "done" });
        expect(m.media.codecOf(step)).toBe("h264");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "converts on the graphics card that passed its trial, in its own numbers, naming it",
    () =>
      Effect.gen(function* () {
        const m = yield* cardMedia({ cards: [nvidia, apple] });
        const { step, ended } = yield* m.pass("t1");
        expect(ended).toMatchObject({ _tag: "done" });
        // Apple's is tried first; VideoToolbox's "Looks the same" is 62.
        expect(m.made[0]?.picture).toMatchObject({ encoder: "h264_videotoolbox", quality: 62 });
        expect(m.media.encoderOf(step)).toEqual({ on: "gpu", name: "Apple VideoToolbox" });
        expect(m.media.encoderRows().map((r) => [r.encoder, r.test])).toEqual([
          ["libx264", "passed"],
          ["libx265", "passed"],
          ["libsvtav1", "passed"],
          ["h264_nvenc", "untested"],
          ["h264_videotoolbox", "passed"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "converts on the processor a picture the card fails, with a notice, and tests the card again before the next conversion",
    () =>
      Effect.gen(function* () {
        const fail = { _tag: "engine_error", code: "ffmpeg", class: { _tag: "final" } } as const;
        const failing = { on: true };
        const m = yield* cardMedia({
          cards: [apple],
          make: (x) =>
            x.picture?.encoder !== undefined && failing.on
              ? Effect.fail(fail)
              : Effect.sync(() => (fs.writeFileSync(x.output, "1"), {})),
        });
        const { step, ended } = yield* m.pass("t1");
        expect(m.made.map((x) => x.picture?.encoder ?? "processor")).toEqual([
          "h264_videotoolbox",
          "processor",
        ]);
        expect(ended._tag === "done" ? ended.value.notices : []).toContainEqual({
          code: "encoder_fallback",
          params: { encoder: "h264_videotoolbox" },
        });
        expect(m.media.encoderOf(step)).toEqual({ on: "cpu", name: "x264" });
        // One picture's failure may be that picture's: the card is tested
        // again, and converts the next one.
        expect(m.media.encoderRows().find((r) => r.encoder === apple.encoder)?.test).toBe(
          "untested",
        );
        failing.on = false;
        yield* m.pass("t2");
        expect(m.tried).toEqual(["h264_videotoolbox", "h264_videotoolbox"]);
        expect(m.made.at(-1)?.picture?.encoder).toBe("h264_videotoolbox");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "Test again tests a card now, whatever it kept, or as the conversion that holds the slot ends, before the next one",
    () =>
      Effect.gen(function* () {
        const m = yield* cardMedia({ cards: [apple, nvidia], failsTrial: [nvidia.encoder] });
        const row = () => m.media.encoderRows().find((r) => r.encoder === nvidia.encoder)?.test;
        yield* m.media.warm;
        expect(row()).toBe("failed");
        m.tried.length = 0;
        yield* m.media.testEncoder(nvidia.encoder);
        expect(m.tried).toEqual([nvidia.encoder]);
        const held = yield* m.host.lease("gpu", yield* now);
        if ("code" in held) return expect.fail(held.code);
        const asked = yield* Effect.forkChild(m.media.testEncoder(nvidia.encoder));
        yield* TestClock.adjust("1 minute");
        expect(row()).toBe("untested");
        expect(m.tried).toHaveLength(1);
        // The next conversion, on a card tried before it, takes the slot first.
        yield* held.release;
        yield* m.pass("t1");
        expect(m.made[0]?.picture?.encoder).toBe(apple.encoder);
        expect(m.tried).toEqual([nvidia.encoder, nvidia.encoder]);
        expect(row()).toBe("failed");
        yield* TestClock.adjust("1 minute");
        yield* Fiber.join(asked);
        expect(m.tried).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("tests each card once on this computer, and again once FFmpeg changes", () =>
    Effect.gen(function* () {
      const dir = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-trials-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      const trials = path.join(dir, "encoder-trials.json");
      const first = yield* cardMedia({ cards: [apple], trials });
      expect(yield* first.media.warm).toBe(true);
      expect(first.tried).toEqual(["h264_videotoolbox"]);
      // A daemon started again reads what it kept, trying nothing.
      const again = yield* cardMedia({ cards: [apple], trials });
      yield* again.media.warm;
      yield* again.pass("t1");
      expect(again.tried).toEqual([]);
      expect(again.made[0]?.picture?.encoder).toBe("h264_videotoolbox");
      // Another FFmpeg tests it again.
      const updated = yield* cardMedia({ cards: [apple], trials, version: "8.1" });
      yield* updated.media.warm;
      expect(updated.tried).toEqual(["h264_videotoolbox"]);
      // Under Never, Settings still shows what was kept.
      const never = yield* cardMedia({
        cards: [apple],
        trials,
        version: "8.1",
        settings: { encoder: "cpu", numbers: [] },
      });
      yield* never.media.warm;
      expect(never.media.encoderRows().find((r) => r.encoder === apple.encoder)?.test).toBe(
        "passed",
      );
      // A card that failed stays failed at the next start, until Test again.
      const nvidiaFirst = yield* cardMedia({
        cards: [nvidia],
        trials,
        failsTrial: [nvidia.encoder],
      });
      yield* nvidiaFirst.media.warm;
      const nvidiaAgain = yield* cardMedia({ cards: [nvidia], trials });
      yield* nvidiaAgain.media.warm;
      expect(nvidiaAgain.tried).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

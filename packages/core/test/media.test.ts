import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import type { Report } from "@arroxy/engine/downloader";
import type { Make, MakeDone, Processor } from "@arroxy/engine/processor";
import type { ProcessorError, ToolName } from "@arroxy/engine/values";
import { makeFiles as filesWith, Offline } from "../src/files.ts";
import { folderFull, type FolderState, makeHost } from "../src/host.ts";
import {
  decide,
  encodeOf,
  type EncoderNumbers,
  type FilesInput,
  type Made,
  makeMedia,
  type PassEnded,
  type PassInput,
} from "../src/media.ts";
import type { Ended, Hold } from "../src/model.ts";
import { now } from "../src/time.ts";
import { fixedMounts } from "./mounts.ts";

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
const inspected = [
  { streams: [{ index: 0, kind: "picture" as const, codec: "h264" as const }] },
  { streams: [{ index: 0, kind: "sound" as const, codec: "opus" as const }] },
];

// Media's deps, for a test that reads none of them.
const quiet = { onProgress: () => Effect.void, onKey: () => Effect.void, stamp: now };

it("converts the sound to the codec the plan requires, which the container would copy", () => {
  // MP4 takes Opus, poorly, so Opus is copied unless the plan requires AAC
  // (H.264 with Convert).
  const copied = decide(input(), inspected);
  expect(copied).toMatchObject({ _tag: "make", convert: false, make: { sound: "copy" } });
  const converted = decide(input({ soundCodec: "aac" }), inspected);
  expect(converted).toMatchObject({
    _tag: "make",
    convert: true,
    make: { container: "mp4", sound: { codec: "aac", bitrate: 192_000 } },
  });
});

it("keeps AAC as it is when the plan requires it", () => {
  const aac = [
    inspected[0]!,
    { streams: [{ index: 0, kind: "sound" as const, codec: "aac" as const }] },
  ];
  expect(decide(input({ soundCodec: "aac" }), aac)).toMatchObject({
    _tag: "make",
    convert: false,
    make: { sound: "copy" },
  });
});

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
      still: () => Effect.void,
      loudness: () => Effect.succeed(undefined),
      keyframes: () => Effect.succeed([]),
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
) =>
  Effect.gen(function* () {
    const work = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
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
// leaves it.  `keys`
// are the keys Media wakes; `disk.full` fills the work folder's disk;
// `inspecting.busy` fails the next inspect as `backoff`.
const flaky = (
  script: Array<"backoff" | "later" | "final" | "ok" | "wait" | "lag" | "slow" | "missing">,
) =>
  Effect.gen(function* () {
    const work = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    for (const f of ["picture.mp4", "sound.m4a"]) fs.writeFileSync(path.join(work, f), "x");
    const release = yield* Deferred.make<void>();
    const lagging = yield* Deferred.make<void>();
    const inspecting = { busy: false };
    // Each make as it begins.
    const making = yield* Queue.unbounded<void>();
    const busy = { _tag: "engine_error", code: "busy", class: { _tag: "backoff" } } as const;
    const processor: Processor = {
      ...breaking,
      open: () =>
        Effect.map(breaking.open(), (inst) => ({
          ...inst,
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
    const base = hostOf();
    const disk = { full: false };
    const host = {
      ...base,
      folderState: (folder: string, at: number, need = 0): Effect.Effect<FolderState> =>
        disk.full
          ? Effect.succeed({
              _tag: "hold",
              state: "full",
              free: 0,
              hold: folderFull(folder, at, need),
            })
          : base.folderState(folder, at, need),
      ensureTool: () =>
        Effect.succeed({
          _tag: "ready" as const,
          ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
        }),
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
    return { media, pass, keys, release, lagging, disk, inspecting };
  });
const S = 1_000_000; // a second, in the core's microseconds
// The hold a pass ended with.
const holdOf = (e: PassEnded): Hold => {
  if (e._tag !== "hold") throw new Error(`ended ${e._tag}, not held`);
  return e.hold;
};
const lengthOf = (h: Hold) => h.until! - h.since;
const after = (h: Hold) => TestClock.adjust(`${lengthOf(h) / 1000} millis`);

it.effect(
  "a processor's failure that passes by itself holds every pass on it, longer for each in a row, which a success ends",
  () =>
    Effect.gen(function* () {
      const { pass, keys } = yield* flaky(["backoff", "backoff", "ok", "ok", "backoff"]);
      const first = holdOf(yield* (yield* pass("t1")).ended);
      expect(first).toMatchObject({
        code: "processor_backoff",
        params: { tool: "breaking" },
        since: 0,
        tryNow: true,
      });
      // Every pass on the processor waits, not only the one that failed.
      expect((yield* pass("t2")).r).toEqual({ _tag: "hold", hold: first });
      yield* after(first);
      const second = holdOf(yield* (yield* pass("t1")).ended);
      expect(second.since).toBe(first.until);
      expect(lengthOf(second)).toBeGreaterThan(lengthOf(first));
      yield* after(second);
      expect(yield* (yield* pass("t1")).ended).toMatchObject({ _tag: "done" });
      // The success ends it for every step on it, which Media wakes.
      expect(yield* Queue.take(keys)).toBe(first.keys[0]);
      expect(yield* (yield* pass("t2")).ended).toMatchObject({ _tag: "done" });
      // The next failure is the first in a row again.
      expect(lengthOf(holdOf(yield* (yield* pass("t3")).ended))).toBe(lengthOf(first));
    }).pipe(Effect.scoped),
);

// Bug: a pass whose FFmpeg file was gone as it started failed for good,
// where a fetch tries again and its next `ensureTool` sets the tool up again.
it.effect("a pass whose tool's file is gone as it starts tries again, never failing", () =>
  Effect.gen(function* () {
    const { pass } = yield* flaky(["missing", "ok"]);
    const held = holdOf(yield* (yield* pass("t1")).ended);
    expect(held).toMatchObject({ code: "processor_backoff" });
    yield* after(held);
    expect(yield* (yield* pass("t1")).ended).toMatchObject({ _tag: "done" });
  }).pipe(Effect.scoped),
);

it.effect("a processor's failure that says how long it lasts holds its passes that long", () =>
  Effect.gen(function* () {
    const { pass } = yield* flaky(["later"]);
    expect(lengthOf(holdOf(yield* (yield* pass("t1")).ended))).toBe(90 * S);
  }).pipe(Effect.scoped),
);

it.effect("a backoff that ends sooner than the one it replaces wakes the passes held on it", () =>
  Effect.gen(function* () {
    const { pass, keys } = yield* flaky(["later", "backoff"]);
    const long = holdOf(yield* (yield* pass("t1")).ended);
    yield* TestClock.adjust("1 second");
    const short = holdOf(yield* (yield* pass("t2", 1 * S)).ended);
    expect(short.until).toBeLessThan(long.until!);
    expect(yield* Queue.take(keys)).toBe(long.keys[0]);
  }).pipe(Effect.scoped),
);

it.effect("a processor that fails to read an input in a way that passes holds the pass", () =>
  Effect.gen(function* () {
    const { pass, inspecting } = yield* flaky([]);
    inspecting.busy = true;
    expect(yield* (yield* pass("t1")).ended).toMatchObject({
      _tag: "hold",
      hold: { code: "processor_backoff" },
    });
  }).pipe(Effect.scoped),
);

it.effect(
  "passes that fail together start one backoff, which a pass begun before it never ends",
  () =>
    Effect.gen(function* () {
      const { pass, release, lagging } = yield* flaky(["wait", "wait", "slow", "backoff"]);
      const runs = [yield* pass("t1"), yield* pass("t2"), yield* pass("t3")];
      expect(runs.map((r) => r.r._tag)).toEqual(["started", "started", "started"]);
      yield* Deferred.succeed(release, undefined);
      const [a, b] = [yield* runs[0]!.ended, yield* runs[1]!.ended];
      expect(holdOf(a)).toEqual(holdOf(b));
      yield* Deferred.succeed(lagging, undefined);
      expect(yield* runs[2]!.ended).toMatchObject({ _tag: "done" });
      expect((yield* pass("t4")).r).toEqual({ _tag: "hold", hold: holdOf(a) });
      // Run out, the next failure is the second in a row.
      yield* after(holdOf(a));
      expect(lengthOf(holdOf(yield* (yield* pass("t4")).ended))).toBeGreaterThan(
        lengthOf(holdOf(a)),
      );
    }).pipe(Effect.scoped),
);

it.effect(
  "a pass begun before the backoff that fails after it ran out neither restarts it nor outlasts a success since",
  () =>
    Effect.gen(function* () {
      const { pass, release, lagging } = yield* flaky(["wait", "lag", "ok", "ok"]);
      const early = yield* pass("t1");
      const late = yield* pass("t2");
      yield* Deferred.succeed(release, undefined);
      yield* after(holdOf(yield* early.ended));
      expect(yield* (yield* pass("t3")).ended).toMatchObject({ _tag: "done" });
      yield* Deferred.succeed(lagging, undefined);
      yield* late.ended;
      expect(yield* (yield* pass("t4")).ended).toMatchObject({ _tag: "done" });
    }).pipe(Effect.scoped),
);

it.effect("a trial that meets a full folder lets the next Try now through", () =>
  Effect.gen(function* () {
    const { pass, keys, release, disk } = yield* flaky(["backoff", "wait", "ok"]);
    const first = holdOf(yield* (yield* pass("t1")).ended);
    yield* TestClock.adjust("1 second");
    const trial = yield* pass("t2", 1 * S);
    expect(trial.r).toEqual({ _tag: "started" });
    disk.full = true;
    yield* Deferred.succeed(release, undefined);
    expect(yield* trial.ended).toMatchObject({ hold: { code: "folder_full" } });
    expect(yield* Queue.take(keys)).toBe(first.keys[0]);
    disk.full = false;
    expect(yield* (yield* pass("t3", 1 * S)).ended).toMatchObject({ _tag: "done" });
  }).pipe(Effect.scoped),
);

it.effect(
  "a processor's backoff begun while the clock ran ahead lasts only its own length once the clock is set right",
  () =>
    Effect.gen(function* () {
      const { pass } = yield* flaky(["backoff"]);
      yield* TestClock.setTime(3_600_000);
      const ahead = holdOf(yield* (yield* pass("t1")).ended);
      expect(ahead.since).toBe(3_600 * S);
      yield* TestClock.setTime(0);
      expect((yield* pass("t2")).r).toEqual({
        _tag: "hold",
        hold: { ...ahead, since: 0, until: lengthOf(ahead) },
      });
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

// Bug: a conversion held for a CPU slot inspected its inputs again, with
// ffprobe, at every wake while it waited.
it.effect(
  "inspects a conversion's inputs once while it waits for a CPU slot, and again once one changes",
  () =>
    Effect.gen(function* () {
      const work = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      for (const f of ["picture.mp4", "sound.webm"]) fs.writeFileSync(path.join(work, f), "x");
      const inspects: Array<string> = [];
      const converting: Processor = {
        ...breaking,
        open: () =>
          Effect.map(breaking.open(), (inst) => ({
            ...inst,
            inspect: ({ path: p }) =>
              Effect.sync(() => {
                inspects.push(path.basename(p));
                return {
                  streams: p.endsWith("sound.webm")
                    ? [{ index: 0, kind: "sound" as const, codec: "opus" as const }]
                    : [
                        { index: 0, kind: "picture" as const, codec: "h264" as const },
                        ...(p.endsWith("picture.mp4")
                          ? []
                          : [{ index: 1, kind: "sound" as const, codec: "aac" as const }]),
                      ],
                };
              }),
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
      // Every CPU slot taken by other work.
      const taken = [yield* host.lease("cpu", 0), yield* host.lease("cpu", 0)];
      const media = yield* makeMedia(host, quiet, converting);
      const ends = yield* Queue.unbounded<PassEnded>();
      const step = { task: "t1", epoch: 1, kind: "pass" } as const;
      const offer = media.pass(
        step,
        input({
          files: [
            { path: path.join(work, "picture.mp4"), parts: ["picture"] },
            { path: path.join(work, "sound.webm"), parts: ["sound"] },
          ],
          soundCodec: "aac",
          work,
        }),
        (e) => Queue.offer(ends, e),
      );
      const wake = (end: "hold" | "done") =>
        Effect.gen(function* () {
          yield* offer;
          expect(yield* Queue.take(ends)).toMatchObject({ _tag: end });
        });
      const ofInputs = () => inspects.filter((n) => n !== "media.mp4");
      for (let n = 0; n < 3; n++) yield* wake("hold");
      expect(ofInputs()).toEqual(["picture.mp4", "sound.webm"]);
      // The sound fetched again while the pass waited: it is read again.
      fs.writeFileSync(path.join(work, "sound.webm"), "another");
      yield* wake("hold");
      expect(ofInputs()).toEqual(["picture.mp4", "sound.webm", "picture.mp4", "sound.webm"]);
      for (const l of taken) if ("release" in l) yield* l.release;
      yield* wake("done");
      expect(ofInputs()).toHaveLength(4);
    }).pipe(Effect.scoped),
);

// Bug: a failed pass left its temp file in the work folder, against
// Media's own rule that a stopped or failed pass leaves nothing.
it.effect("a failed pass leaves no temp file behind", () =>
  Effect.gen(function* () {
    const p = yield* passWith(() => breaking);
    expect(yield* Deferred.await(p.ended)).toMatchObject({ _tag: "failed" });
    expect(fs.readdirSync(p.work).sort()).toEqual(["picture.mp4", "sound.m4a"]);
  }).pipe(Effect.scoped),
);

it.effect("a stopped pass leaves no temp file behind", () =>
  Effect.gen(function* () {
    const p = yield* passWith(endless);
    yield* Deferred.await(p.wrote);
    yield* p.media.stop(p.step);
    expect(p.media.running(p.step)).toBe(false);
    expect(fs.readdirSync(p.work).sort()).toEqual(["picture.mp4", "sound.m4a"]);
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
      code: "pick_folder",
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
        folderState: () =>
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

// Bug: the pass's half-written output was deleted before its folder was
// asked about, with room for one byte, so a disk FFmpeg had filled read as
// having room and the pass failed as the tool's error.
it.effect("a pass whose tool ran out of room holds its folder full", () =>
  Effect.gen(function* () {
    const work = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-media-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    for (const f of ["picture.mp4", "sound.m4a"])
      fs.writeFileSync(path.join(work, f), "x".repeat(1000));
    // A disk with room for one input's size, not the merge of both.
    const free = 1500;
    const base = hostOf();
    const host = {
      ...base,
      folderState: (folder: string, at: number, need = 0): Effect.Effect<FolderState> =>
        Effect.succeed(
          need <= free
            ? { _tag: "ready", volume: "v", free }
            : {
                _tag: "hold",
                state: "full",
                free,
                hold: folderFull(folder, at, need),
              },
        ),
      ensureTool: () =>
        Effect.succeed({
          _tag: "ready" as const,
          ref: { tool: "ffmpeg" as const, version: "1", dir: work, files: {} },
        }),
    };
    const full: Processor = {
      ...breaking,
      open: () =>
        Effect.map(breaking.open(), (inst) => ({
          ...inst,
          make: ({ make }) =>
            Effect.suspend(() => {
              fs.writeFileSync(make.output, "x".repeat(free));
              return Effect.fail({
                _tag: "engine_error",
                code: "no_space",
                class: { _tag: "final" },
              } as const);
            }),
        })),
    };
    const media = yield* makeMedia(host, quiet, full);
    const ended = yield* Deferred.make<PassEnded>();
    yield* media.pass(
      { task: "t1", epoch: 1, kind: "pass" },
      input({
        files: [
          { path: path.join(work, "picture.mp4"), parts: ["picture"] },
          { path: path.join(work, "sound.m4a"), parts: ["sound"] },
        ],
        // As Tasks reckons it: the inputs' size.
        room: 2000,
        work,
      }),
      (e) => Deferred.succeed(ended, e),
    );
    expect(yield* Deferred.await(ended)).toMatchObject({
      _tag: "hold",
      hold: { code: "folder_full", params: { path: work } },
    });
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
const made = (d: ReturnType<typeof decide>) => {
  if (d._tag !== "make") throw new Error(`expected a pass, got ${d._tag}`);
  return d;
};

describe("embedding subtitles", () => {
  it("writes text tracks into MP4 as its own text format, tagged and titled", () => {
    const d = made(
      decide(
        one({ embed: { subtitles: [sub("en", true), { ...sub("de"), title: "Deutsch" }] } }),
        muxed(),
        {
          served: ["vtt", "srt"],
        },
      ),
    );
    expect(d.make.container).toBe("mp4");
    expect(d.make.inputs.slice(1)).toEqual([
      {
        path: inWork("embed.0.en.srt"),
        streams: [
          {
            index: 0,
            kind: "subtitle",
            codec: "timed_text",
            language: "en",
            title: "Auto-generated",
          },
        ],
      },
      {
        path: inWork("embed.1.de.srt"),
        streams: [
          { index: 0, kind: "subtitle", codec: "timed_text", language: "de", title: "Deutsch" },
        ],
      },
    ]);
    expect(d.writes.map((w) => [w.from.language, w.format, w.to])).toEqual([
      ["en", "srt", inWork("embed.0.en.srt")],
      ["de", "srt", inWork("embed.1.de.srt")],
    ]);
    expect(d.embedded.subtitles).toEqual([
      { language: "en", automatic: true },
      { language: "de", automatic: false },
    ]);
    expect(d.notices).toEqual([]);
  });

  it("replaces an Automatic container with Matroska for a styled track, saying so", () => {
    const d = made(
      decide(one({ embed: { subtitles: [sub("ja", false, "ass")] } }), muxed(), {
        served: ["ass"],
      }),
    );
    expect(d.make.container).toBe("mkv");
    expect(d.make.inputs[1]?.streams[0]?.codec).toBeUndefined();
    expect(d.writes[0]?.format).toBe("ass");
    expect(d.notices).toEqual([
      { code: "container_forced", params: { container: "mkv", kind: "styled" } },
    ]);
  });

  it("keeps a set container, dropping a styled track's styles and a bitmap track", () => {
    const d = made(
      decide(
        one({
          container: { video: "mp4" },
          embed: { subtitles: [sub("ja", false, "ass"), sub("fr", false, "sup")] },
        }),
        muxed(),
        { served: ["ass", "bitmap"] },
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
    expect(d.embedded.subtitles).toEqual([{ language: "ja", automatic: false }]);
  });

  it("writes WebVTT into WebM", () => {
    const d = made(
      decide(one({ embed: { subtitles: [sub("en")] } }), muxed({ picture: "vp9", sound: "opus" }), {
        served: ["srt"],
      }),
    );
    expect(d.make.container).toBe("webm");
    expect(d.make.inputs[1]?.streams[0]?.codec).toBeUndefined();
    expect(d.writes[0]?.format).toBe("vtt");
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
    const toMkv = made(decide(one({ container: { video: "mkv" }, embed: { subtitles: [] } }), mp4));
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
      files: [{ path: "/w/clip.mkv", parts: ["picture", "sound"] }],
      container: { video: "mp4" },
      embed: { subtitles: [] },
    });
    expect(made(decide(toMp4, mkv)).make.inputs[0]?.streams.at(-1)).toEqual({
      index: 2,
      kind: "subtitle",
      codec: "timed_text",
    });
  });

  it("embeds no subtitles into audio", () => {
    const d = made(
      decide(
        one({
          made: "audio",
          parts: ["sound"],
          container: { audio: "auto" },
          embed: { subtitles: [sub("en")], tags: { catalog: { title: "T" } } },
        }),
        muxed(),
      ),
    );
    expect(d.make.container).toBe("m4a");
    expect(d.make.inputs).toHaveLength(1);
    expect(d.embedded.subtitles).toEqual([]);
  });

  it("keeps the input's own tracks in other languages while subtitles are embedded", () => {
    const withSubs = [
      {
        streams: [
          ...muxed()[0]!.streams,
          { index: 2, kind: "subtitle" as const, codec: "timed_text" as const, language: "en" },
          { index: 3, kind: "subtitle" as const, codec: "timed_text" as const, language: "de" },
        ],
      },
    ];
    const d = made(
      decide(one({ embed: { subtitles: [sub("de")] } }), withSubs, { served: ["vtt"] }),
    );
    expect(d.make.inputs[0]?.streams.map((s) => [s.index, s.kind])).toEqual([
      [0, "picture"],
      [1, "sound"],
      [2, "subtitle"],
    ]);
    expect(d.embedded.subtitles.map((s) => s.language)).toEqual(["de", "en"]);
    // Off, the input's own tracks are left out.
    const off = made(decide(one(), withSubs));
    expect(off.make.inputs[0]?.streams.map((s) => s.kind)).toEqual(["picture", "sound"]);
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

  it("measures the stretches of the file the cut keeps, not the whole file", () => {
    const section = made(
      decide(
        one({ loudness: "tags", section: { from: 5_000, to: 15_000, cut: "exact" } }),
        muxed(),
      ),
    );
    expect(section.measure).toEqual({
      tracks: [{ path: "/w/clip.mp4", stream: 1, keep: [{ from: 5_000, to: 15_000 }] }],
    });
    const segments = [{ start: 10_000, end: 12_000, category: "sponsor" as const }];
    const cut = made(
      decide(
        one({ loudness: "tags", sponsorBlock: { mode: "cut", segments, cut: "exact" } }),
        muxed(),
      ),
    );
    expect(cut.measure?.tracks[0]?.keep).toEqual([
      { from: 0, to: 10_000 },
      { from: 12_000, to: 60_000 },
    ]);
  });

  it("runs a pass for a file that needs nothing else but its tags", () => {
    const sound = [
      { duration: 60, streams: [{ index: 0, kind: "sound" as const, codec: "opus" as const }] },
    ];
    const input = (more: Partial<PassInput>) =>
      one({
        files: [{ path: "/w/song.opus", parts: ["sound"] }],
        parts: ["sound"],
        made: "audio",
        container: { audio: "opus" },
        ...more,
      });
    expect(decide(input({}), sound)._tag).toBe("none");
    expect(made(decide(input({ loudness: "tags" }), sound)).measure).toEqual({
      tracks: [{ path: "/w/song.opus", stream: 0 }],
    });
  });
});

describe("embedding the cover, chapters and tags", () => {
  it("makes a JPEG of the thumbnail first, and uses a JPEG as it is", () => {
    const webp = made(decide(one({ embed: { cover: { path: "/w/thumbnail.webp" } } }), muxed()));
    expect(webp.make.cover).toBe(inWork("cover.jpg"));
    expect(webp.cover).toEqual({ from: "/w/thumbnail.webp" });
    const jpeg = made(
      decide(one({ embed: { cover: { path: "/w/thumbnail.jpg" } } }), muxed(), {
        coverIsJpeg: true,
      }),
    );
    expect(jpeg.make.cover).toBe("/w/thumbnail.jpg");
    expect(jpeg.cover).toBeUndefined();
    expect(jpeg.embedded.cover).toBe(true);
  });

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

  it("is silent about a cover WebM can't hold", () => {
    const d = made(
      decide(
        one({ embed: { cover: { path: "/w/t.webp" }, tags: { catalog: { title: "x" } } } }),
        muxed({ picture: "vp9", sound: "opus" }),
      ),
    );
    expect(d.make.container).toBe("webm");
    expect(d.make.cover).toBeUndefined();
    expect(d.embedded.cover).toBe(false);
    expect(d.notices).toEqual([]);
  });

  it("keeps the input's own cover when no thumbnail is given", () => {
    const withCover = [{ streams: [...muxed()[0]!.streams, { index: 2, kind: "cover" as const }] }];
    const d = made(decide(one({ embed: { cover: {} } }), withCover));
    expect(d.cover).toEqual({ from: "/w/clip.mp4", stream: 2 });
    expect(d.make.cover).toBe(inWork("cover.jpg"));
  });

  it("writes the site's chapters with their ends, and tags from the catalog", () => {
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
    });
    expect(d.embedded).toMatchObject({ chapters: true, tags: true });
  });

  it("writes no tags when embedding them is off", () => {
    expect(made(decide(input(), inspected)).make.tags).toBe("none");
  });

  it("needs no pass for a file that already is the output with nothing to embed", () => {
    expect(decide(one(), muxed())._tag).toBe("none");
    expect(decide(one({ embed: { tags: { catalog: { title: "x" } } } }), muxed())._tag).toBe(
      "make",
    );
  });
});

describe("SponsorBlock and sections", () => {
  const segments = [{ start: 10_000, end: 20_000, category: "sponsor" }];
  const chapters = [
    { start: 0, title: "A" },
    { start: 30_000, title: "B" },
  ];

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

  it("asks for the picture's keyframes before a SponsorBlock cut", () => {
    const d = made(decide(one({ sponsorBlock: { mode: "cut", segments } }), muxed()));
    expect(d.snap).toEqual({ path: "/w/clip.mp4", index: 0, near: [0, 10_000, 20_000, 60_000] });
  });

  it("cuts segments out on the keyframes read, shifting the chapters by the cut made", () => {
    const d = made(
      decide(one({ embed: { chapters }, sponsorBlock: { mode: "cut", segments } }), muxed(), {
        keyframes: [0, 8_000, 22_000, 40_000],
      }),
    );
    expect(d.snap).toBeUndefined();
    expect(d.make.inputs[0]?.keep).toEqual([{ from: 0, to: 8_000 }, { from: 22_000 }]);
    expect(d.make.chapters).toEqual([
      { start: 0, end: 16_000, title: "A" },
      { start: 16_000, end: 46_000, title: "B" },
    ]);
    expect(d.make.duration).toBe(46);
    // What was kept, after the keyframes moved it, for the subtitle files
    // beside the video; the segments asked, for Cut again.
    expect(d.cut).toEqual({ segments, kept: [{ from: 0, to: 8_000 }, { from: 22_000 }] });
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

  // SponsorBlock's cut follows the one cut choice.
  it("cuts segments out exactly where they are, asking for no keyframes", () => {
    const d = made(decide(one({ sponsorBlock: { mode: "cut", segments, cut: "exact" } }), muxed()));
    expect(d.snap).toBeUndefined();
    expect(d.make.exact).toBe(true);
    expect(d.make.inputs[0]?.keep).toEqual([
      { from: 0, to: 10_000 },
      { from: 20_000, to: 60_000 },
    ]);
    expect(d.cut).toEqual({
      segments,
      kept: [
        { from: 0, to: 10_000 },
        { from: 20_000, to: 60_000 },
      ],
    });
  });

  it("cuts segments out of audio where they are", () => {
    const d = made(
      decide(
        one({
          made: "audio",
          parts: ["sound"],
          container: { audio: "auto" },
          sponsorBlock: { mode: "cut", segments },
        }),
        muxed(),
      ),
    );
    expect(d.snap).toBeUndefined();
    expect(d.make.inputs[0]?.keep).toEqual([
      { from: 0, to: 10_000 },
      { from: 20_000, to: 60_000 },
    ]);
  });

  it("cuts segments out on keyframes, shifting the chapters", () => {
    const d = made(
      decide(one({ embed: { chapters }, sponsorBlock: { mode: "cut", segments } }), muxed()),
    );
    expect(d.make.inputs[0]?.keep).toEqual([
      { from: 0, to: 10_000 },
      { from: 20_000, to: 60_000 },
    ]);
    expect(d.make.exact).toBeUndefined();
    expect(d.make.chapters).toEqual([
      { start: 0, end: 20_000, title: "A" },
      { start: 20_000, end: 50_000, title: "B" },
    ]);
    expect(d.make.duration).toBe(50);
    expect(d.cut).toEqual({
      segments,
      kept: [
        { from: 0, to: 10_000 },
        { from: 20_000, to: 60_000 },
      ],
    });
    expect(d.convert).toBe(false);
  });

  it("cuts a section exactly, its chapters trimmed to it and its subtitles cut with it", () => {
    const d = made(
      decide(
        one({
          embed: { chapters, subtitles: [sub("en")] },
          sponsorBlock: { mode: "cut", segments },
          section: { from: 5_000, to: 15_000, cut: "exact" },
        }),
        muxed(),
        { served: ["vtt"] },
      ),
    );
    expect(d.make.inputs[0]?.keep).toEqual([{ from: 5_000, to: 15_000 }]);
    expect(d.make.exact).toBe(true);
    expect(d.make.chapters).toEqual([{ start: 0, end: 10_000, title: "A" }]);
    expect(d.cut).toEqual({
      section: { from: 5_000, to: 15_000, exact: true },
      kept: [{ from: 5_000, to: 15_000 }],
    });
  });

  // A 30 s section of a 10-minute video, fetched from the keyframe at 58 s,
  // 2 s before its start: the file starts there and runs 33.2 s.
  const section = { from: 60_000, to: 90_000 };
  const starts = 58_000;
  const rangedClip = [{ duration: 33.2, streams: muxed()[0]!.streams }];
  const rangedOne = (cut: "keyframes" | "exact") =>
    one({
      files: [{ path: "/w/clip.mp4", parts: ["picture", "sound"], starts }],
      embed: { subtitles: [sub("en")] },
      section: { ...section, cut },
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
      near: [5_000, 15_000],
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

  it("cuts a ranged fetch's section on the keyframes the file holds, in the file's time, starting where the file does", () => {
    const d = made(
      decide(rangedOne("keyframes"), rangedClip, {
        served: ["vtt"],
        keyframes: [0, 10_000, 27_000, 31_000],
      }),
    );
    // The section asks for 60 s; the file starts on the keyframe at 58 s.
    expect(d.make.inputs[0]?.keep).toEqual([{ from: 0, to: 31_000 }]);
    expect(d.cut).toEqual({
      section: { from: 58_000, to: 89_000, exact: false },
      kept: [{ from: 58_000, to: 89_000 }],
    });
  });

  // The file starts on the keyframe at 58 s, where its picture and sound
  // do: a chapter is shifted to that, not to the 60 s the section asked.
  it("embeds the chapters a section covers, trimmed and shifted to where its file really starts", () => {
    const site = [
      { start: 0, title: "A" },
      { start: 70_000, title: "B" },
      { start: 120_000, title: "C" },
    ];
    const ranged = (cut: "keyframes" | "exact") =>
      one({
        files: [{ path: "/w/clip.mp4", parts: ["picture", "sound"], starts }],
        embed: { chapters: site },
        section: { ...section, cut },
      });
    // Keyframes: the file runs 58 s to 89 s, so A ends 12 s in and B runs on.
    const keyframes = made(
      decide(ranged("keyframes"), rangedClip, { keyframes: [0, 10_000, 27_000, 31_000] }),
    );
    expect(keyframes.make.chapters).toEqual([
      { start: 0, end: 12_000, title: "A" },
      { start: 12_000, end: 31_000, title: "B" },
    ]);
    expect(keyframes.make.duration).toBe(31);
    // Exact: the file's own time starts at the 60 s asked.
    const exact = made(decide(ranged("exact"), rangedClip));
    expect(exact.make.chapters).toEqual([
      { start: 0, end: 10_000, title: "A" },
      { start: 10_000, end: 30_000, title: "B" },
    ]);
  });

  it("embeds no chapter for a section no chapter reaches", () => {
    const d = made(
      decide(
        one({
          embed: { chapters: [{ start: 40_000, end: 50_000, title: "Late" }] },
          section: { from: 5_000, to: 15_000, cut: "exact" },
        }),
        muxed(),
      ),
    );
    expect(d.make.chapters).toBeUndefined();
  });

  it("cuts a ranged fetch's subtitles by the section, never by the file's length", () => {
    const d = made(decide(rangedOne("keyframes"), rangedClip, { served: ["vtt"] }));
    expect(d.make.inputs[0]?.keep).toEqual([{ from: 2_000, to: 32_000 }]);
    expect(d.make.exact).toBeUndefined();
    expect(d.cut).toEqual({ section: { ...section, exact: false }, kept: [section] });
    expect(d.make.duration).toBe(30);
  });

  it("cuts a ranged fetch's head exactly, in the file's own time, which starts 2 s before it", () => {
    const d = made(decide(rangedOne("exact"), rangedClip, { served: ["vtt"] }));
    expect(d.make.inputs[0]?.keep).toEqual([{ from: 2_000, to: 32_000 }]);
    expect(d.make.exact).toBe(true);
    expect(d.cut).toEqual({ section: { ...section, exact: true }, kept: [section] });
  });

  it("cuts the whole files of a fetch that ranged some, as the section says, and the rest in the file's time", () => {
    const mixed = (cut: "keyframes" | "exact") =>
      made(
        decide(
          input({
            files: [
              { path: "/w/picture.mp4", parts: ["picture"], starts },
              { path: "/w/sound.webm", parts: ["sound"] },
            ],
            section: { ...section, cut },
          }),
          [
            { duration: 33.2, streams: inspected[0]!.streams },
            { duration: 600, streams: inspected[1]!.streams },
          ],
        ),
      );
    expect(mixed("keyframes").make.inputs.map((i) => i.keep)).toEqual([
      [{ from: 2_000, to: 32_000 }],
      [section],
    ]);
    const exact = mixed("exact");
    expect(exact.make.inputs.map((i) => i.keep)).toEqual([
      [{ from: 2_000, to: 32_000 }],
      [section],
    ]);
    expect(exact.make.exact).toBe(true);
  });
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

const makeFiles = (media: Effect.Success<typeof toolless>, files: FilesInput) =>
  Effect.gen(function* () {
    const ended = yield* Deferred.make<Ended<Made>>();
    const r = yield* media.files({ task: "t1", epoch: 1, kind: "pass" }, files, (e) =>
      Deferred.succeed(ended, e),
    );
    expect(r).toEqual({ _tag: "started" });
    return yield* Deferred.await(ended);
  });

describe("files of their own", () => {
  it.effect("writes the description and the NFO", () =>
    Effect.gen(function* () {
      const work = yield* folder;
      const media = yield* toolless;
      const d = yield* makeFiles(media, { output: "description", text: "Hi\r\n", work });
      expect(d).toEqual({
        _tag: "done",
        value: { files: [{ path: path.join(work, "description.txt") }], notices: [] },
      });
      expect(fs.readFileSync(path.join(work, "description.txt"), "utf8")).toBe("Hi\n");
      const n = yield* makeFiles(media, {
        output: "metadata",
        nfo: { libraryType: "films", catalog: { title: "F" }, site: "s", id: "1" },
        work,
      });
      expect(n).toMatchObject({
        _tag: "done",
        value: { files: [{ path: path.join(work, "item.nfo") }] },
      });
      expect(fs.readFileSync(path.join(work, "item.nfo"), "utf8")).toContain("<movie>");
      expect(fs.readdirSync(work).sort()).toEqual(["description.txt", "item.nfo"]);
    }).pipe(Effect.scoped),
  );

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
        const inputs: ReadonlyArray<FilesInput> = [
          { output: "description", text: "Hi", work },
          {
            output: "metadata",
            nfo: { libraryType: "films", catalog: { title: "F" }, site: "s", id: "1" },
            work,
          },
          {
            output: "subtitles",
            tracks: [{ path: path.join(work, "in.en.vtt"), language: "en", automatic: false }],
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
          expect(yield* holdOf((end) => media.files(step, files, end))).toMatchObject(held);
        expect(fs.readdirSync(work)).toEqual([]);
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
          { path: path.join(work, "in.en.vtt"), language: "en", automatic: false },
          { path: path.join(work, "in.ja.sup"), language: "ja", automatic: true },
        ],
        format: "srt",
        kept: [{ from: 0, to: 5_000 }, { from: 10_000 }],
        work,
      });
      expect(e).toEqual({
        _tag: "done",
        value: {
          files: [
            { path: path.join(work, "subtitle.0.en.srt"), language: "en", automatic: false },
            { path: path.join(work, "subtitle.1.ja.sup"), language: "ja", automatic: true },
          ],
          notices: [],
        },
      });
      expect(fs.readFileSync(path.join(work, "subtitle.0.en.srt"), "utf8")).toBe(
        "1\n00:00:01,000 --> 00:00:02,000\nOne\n\n2\n00:00:07,000 --> 00:00:08,000\nTwo\n",
      );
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
        Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]),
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

  it("converts the picture in the pass, into MP4 when the file type is Automatic and the file type a layer set otherwise", () => {
    const vp9 = [
      { streams: [{ index: 0, kind: "picture" as const, codec: "vp9" as const, ...sdr }] },
      inspected[1]!,
    ];
    const convert = { to: "h264", ...words } as const;
    expect(
      decide(input({ convert, soundCodec: "aac", container: { video: "auto" } }), vp9),
    ).toMatchObject({
      _tag: "make",
      make: { container: "mp4", picture: { codec: "h264" }, sound: { codec: "aac" } },
      notices: [{ code: "picture_converted" }],
    });
    expect(decide(input({ convert, container: { video: "mkv" } }), vp9)).toMatchObject({
      make: { container: "mkv", picture: { codec: "h264" } },
    });
    // A picture already what Convert asks, alone in its file: nothing to do.
    const playable = [
      { streams: [{ index: 0, kind: "picture" as const, codec: "h264" as const, ...sdr }] },
    ];
    expect(
      decide(
        input({
          convert,
          made: "picture",
          parts: ["picture"],
          files: [{ path: "/w/p.mp4", parts: ["picture"] }],
        }),
        playable,
      ),
    ).toMatchObject({ _tag: "none" });
  });

  // A pass that converts a VP9 picture, its processor's make as `make` runs it.
  const converting = (
    make: (m: Make, report: Report) => Effect.Effect<MakeDone | void, ProcessorError>,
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
              Effect.succeed({
                duration: 1000,
                streams: p.endsWith("sound.m4a")
                  ? [{ index: 0, kind: "sound" as const, codec: "aac" as const }]
                  : [
                      {
                        index: 0,
                        kind: "picture" as const,
                        codec: p.endsWith(".webm") ? ("vp9" as const) : ("h264" as const),
                        ...sdr,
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
          convert: { to: "h264", ...words },
          soundCodec: "aac",
          work,
        }),
        (e) => Queue.offer(ends, e),
      );
      return { work, host, media, step, run, ended: Queue.take(ends), made };
    });

  it.effect(
    "runs as converting the picture on the processor's encoder, in a CPU slot, with when it should end at its speed, and still reads as converting the picture once done",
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
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says when the converted file came out larger than what was downloaded, giving both sizes",
    () =>
      Effect.gen(function* () {
        const { run, ended } = yield* converting((m) =>
          Effect.sync(() => fs.writeFileSync(m.output, "0123456789")),
        );
        yield* run;
        const e = yield* ended;
        expect(e).toMatchObject({ _tag: "done" });
        expect(e._tag === "done" ? e.value.notices : []).toContainEqual({
          code: "converted_larger",
          params: { to: "h264", before: 8, after: 10 },
        });
      }).pipe(Effect.scoped),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["hdr", "picture_made_8bit_sdr"],
    ["retagged", "picture_made_8bit_retagged"],
    ["sdr", "picture_made_8bit"],
  ] as const)(
    "says when the processor could only make the picture 8-bit, and that HDR was made SDR: %s",
    ([eightBit, code]) =>
      Effect.gen(function* () {
        const { run, ended } = yield* converting((m) =>
          Effect.sync(() => (fs.writeFileSync(m.output, "1234"), { eightBit })),
        );
        yield* run;
        const e = yield* ended;
        const notices = e._tag === "done" ? e.value.notices : [];
        expect(notices).toContainEqual({ code, params: {} });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says when the converted file came out smaller than what was downloaded, giving both sizes, and says nothing of one that came out the same",
    () =>
      Effect.gen(function* () {
        const { run, ended } = yield* converting((m) =>
          Effect.sync(() => fs.writeFileSync(m.output, "123456")),
        );
        yield* run;
        const e = yield* ended;
        const notices = e._tag === "done" ? e.value.notices : [];
        expect(notices).toContainEqual({
          code: "converted_smaller",
          params: { to: "h264", before: 8, after: 6 },
        });
        expect(notices.map((n) => n.code)).not.toContain("converted_larger");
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
  // trials counted, its settings and kept trials file as given.
  const cardMedia = (o: {
    readonly cards: ReadonlyArray<Card>;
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
                  : [{ index: 0, kind: "picture" as const, codec: "vp9" as const, ...sdr }],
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
              convert: { to: "h264", quality: "auto", speed: "auto" },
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

  it.effect("takes a graphics-card slot, and waits for one", () =>
    Effect.gen(function* () {
      const m = yield* cardMedia({ cards: [apple] });
      const taken = yield* m.host.lease("gpu", 0);
      expect((yield* m.pass("t1")).ended).toMatchObject({
        _tag: "hold",
        hold: { code: "slot" },
      });
      // Its trial waits for the slot too.
      expect(m.tried).toEqual([]);
      if ("release" in taken) yield* taken.release;
      expect((yield* m.pass("t1")).ended).toMatchObject({ _tag: "done" });
    }).pipe(Effect.scoped),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["a card that failed its trial", { cards: [apple], failsTrial: [apple.encoder] }],
    [
      "Convert video on the graphics card set to Never",
      { cards: [apple], settings: { encoder: "cpu" as const, numbers: [] } },
    ],
    ["no card for the codec", { cards: [{ encoder: "hevc_nvenc", codec: "hevc" as const }] }],
  ] as const)("converts on the processor with %s", ([, o]) =>
    Effect.gen(function* () {
      const m = yield* cardMedia(o);
      const { step } = yield* m.pass("t1");
      expect(m.made[0]?.picture).toMatchObject({ codec: "h264", quality: 22 });
      expect(m.made[0]?.picture?.encoder).toBeUndefined();
      expect(m.media.encoderOf(step)).toEqual({ on: "cpu", name: "x264" });
    }).pipe(Effect.scoped),
  );

  it.effect("converts on the card in the user's numbers for it", () =>
    Effect.gen(function* () {
      const numbers = [{ encoder: "h264_videotoolbox", quality: { auto: 66 } }];
      const m = yield* cardMedia({ cards: [apple], settings: { encoder: "auto", numbers } });
      yield* m.pass("t1");
      expect(m.made[0]?.picture).toMatchObject({ encoder: "h264_videotoolbox", quality: 66 });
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

  it.effect("lists the cards again once FFmpeg is another version", () =>
    Effect.gen(function* () {
      const versionNow = { v: "8.0" };
      const m = yield* cardMedia({ cards: [apple], versionNow });
      yield* m.media.warm;
      yield* m.media.warm;
      expect(m.listings.n).toBe(1);
      versionNow.v = "8.1";
      yield* m.media.warm;
      expect(m.listings.n).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect("tests a card only in a free GPU slot: the warm-up and Test again wait for one", () =>
    Effect.gen(function* () {
      const m = yield* cardMedia({ cards: [apple] });
      const taken = yield* m.host.lease("gpu", 0);
      expect(yield* m.media.warm).toBeUndefined();
      yield* m.media.testEncoder(apple.encoder);
      expect(m.tried).toEqual([]);
      if ("release" in taken) yield* taken.release;
      expect(yield* m.media.warm).toBe(true);
      expect(m.tried).toEqual(["h264_videotoolbox"]);
    }).pipe(Effect.scoped),
  );

  // While the queue is paused, Host downloads nothing no step waits for.
  it.effect(
    "the warm-up and Test again start no setup of FFmpeg, and test the cards once it is set up",
    () =>
      Effect.gen(function* () {
        const ffmpegReady = { yes: false };
        const m = yield* cardMedia({ cards: [apple], ffmpegReady });
        expect(yield* m.media.warm).toBeUndefined();
        yield* m.media.testEncoder(apple.encoder);
        expect(m.asks).toEqual([]);
        expect(m.tried).toEqual([]);
        ffmpegReady.yes = true;
        expect(yield* m.media.warm).toBe(true);
        expect(m.tried).toEqual(["h264_videotoolbox"]);
        expect(m.asks).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("Test again tests a card now, whatever it kept", () =>
    Effect.gen(function* () {
      const m = yield* cardMedia({ cards: [apple], failsTrial: [apple.encoder] });
      yield* m.media.warm;
      expect(m.media.encoderRows().find((r) => r.encoder === apple.encoder)?.test).toBe("failed");
      yield* m.media.testEncoder(apple.encoder);
      expect(m.tried).toEqual(["h264_videotoolbox", "h264_videotoolbox"]);
    }).pipe(Effect.scoped),
  );

  it.effect("tests no card under Never, still listing each for Settings", () =>
    Effect.gen(function* () {
      const m = yield* cardMedia({ cards: [apple], settings: { encoder: "cpu", numbers: [] } });
      expect(yield* m.media.warm).toBe(true);
      expect(m.tried).toEqual([]);
      expect(m.media.encoderRows().find((r) => r.encoder === apple.encoder)?.test).toBe("untested");
    }).pipe(Effect.scoped),
  );

  it.effect("warms up again while FFmpeg's listing of the cards fails", () =>
    Effect.gen(function* () {
      const listing = { fails: true };
      const m = yield* cardMedia({ cards: [apple], listingFails: listing });
      expect(yield* m.media.warm).toBeUndefined();
      listing.fails = false;
      expect(yield* m.media.warm).toBe(true);
      expect(m.media.encoderRows().map((r) => r.encoder)).toContain("h264_videotoolbox");
    }).pipe(Effect.scoped),
  );

  it.effect("fails a card's trial that hangs, after 30 seconds", () =>
    Effect.gen(function* () {
      const m = yield* cardMedia({ cards: [apple], trialHangs: true });
      const warming = yield* Effect.forkChild(m.media.warm);
      yield* TestClock.adjust("30 seconds");
      expect(yield* Fiber.join(warming)).toBe(true);
      expect(m.media.encoderRows().find((r) => r.encoder === apple.encoder)?.test).toBe("failed");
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

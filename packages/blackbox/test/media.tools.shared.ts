// What the real-tool journeys of media share (`media.tools.test.ts`,
// `media.partway.tools.test.ts`, `media.misbehaving.tools.test.ts`): each file
// calls `useRealTools()` once at its top, which gives it a fixture site, a
// daemon with a data folder of its own and its own FFmpeg for reading what
// arrived.  Not a test file.

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, expect } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { devToolsCache, unpackDevTool } from "@arroxy/dev/tools";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";
import { makeMedia } from "./media.ts";

export type Obj = { readonly [k: string]: any };

export let cache: string | undefined;
export let site: fixture.Site;
export let daemon: Daemon;
export let data: string;
export let ffprobe: (file: string) => Obj;
// What FFmpeg says decoding the whole file: nothing when it decodes whole.
export let decodeErrors: (file: string) => string;
export let media: string;
/** Replaces the file's daemon, as a test does that starts the next one. */
export const setDaemon = (d: Daemon) => {
  daemon = d;
};

export const call = (method: string, payload: unknown) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;

// The daemon's requests go out through the fixture site's deny proxy.
export const throughProxy = Effect.suspend(() =>
  call("edit", {
    batch: [
      {
        ref: { _tag: "setting", key: "route" },
        patch: { value: { _tag: "proxy", url: site.proxy } },
      },
    ],
  }),
);
// A daemon of its own, in a fresh data folder, which every call, watch and
// action goes to until the scope closes: no tool set up, but those of the
// file's daemon `keep` names, copied as they are (Host checks each file's
// size and time against its record), so it sets up only the rest.
export const freshDaemon = (keep: ReadonlyArray<string> = []) =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      const before = { data, daemon };
      const fresh = tempFolder("data");
      for (const tool of keep)
        fs.cpSync(path.join(data, "tools", tool), path.join(fresh, "tools", tool), {
          recursive: true,
          preserveTimestamps: true,
          verbatimSymlinks: true,
        });
      const started = startDaemon(fresh, ["--tools", cache!]);
      yield* Effect.promise(() => started.next("ready")).pipe(
        Effect.onError(() =>
          Effect.promise(async () => {
            started.process.kill("SIGTERM");
            await started.exited;
          }),
        ),
      );
      data = fresh;
      daemon = started;
      return before;
    }),
    (before) =>
      Effect.promise(async () => {
        daemon.process.kill("SIGTERM");
        await daemon.exited;
        ({ data, daemon } = before);
      }),
  );
export const useRealTools = () => {
  beforeAll(async () => {
    cache = devToolsCache();
    // The test's own FFmpeg, unpacked from the same package the daemon gets,
    // to make the media and read what arrived.
    const ff = await unpackDevTool("ffmpeg", tempFolder("ffmpeg"));
    const env = ff.env ?? {};
    const bin = (name: string) => ff.files[name]!;
    media = makeMedia(bin("ffmpeg"), tempFolder("media"), env);
    decodeErrors = (file) => {
      const r = spawnSync(
        bin("ffmpeg"),
        ["-nostdin", "-v", "error", "-xerror", "-i", file, "-f", "null", "-"],
        { env: { PATH: "/usr/bin:/bin", ...env }, encoding: "utf8" },
      );
      return r.status === 0 ? r.stderr : `exit ${r.status}: ${r.stderr}`;
    };
    ffprobe = (file) =>
      JSON.parse(
        execFileSync(bin("ffprobe"), ["-v", "error", "-of", "json", "-show_streams", file], {
          env: { PATH: "/usr/bin:/bin", ...env },
          encoding: "utf8",
        }),
      ) as Obj;

    site = await fixture.start([], { media, tools: cache });
    data = tempFolder("data");
    daemon = startDaemon(data, ["--tools", cache]);
    await daemon.next("ready");
    await Effect.runPromise(throughProxy);
  });
  afterAll(async () => {
    daemon?.process.kill("SIGTERM");
    await daemon?.exited;
    await site?.close();
  });
};

// Adds one link with the given choices, into a folder of its own.
export const addLink = (url: string, choices: Obj) =>
  Effect.gen(function* () {
    const out = tempFolder("out");
    const added = yield* call("add", {
      inputs: [{ _tag: "link", url }],
      choices: { folder: out, ...choices },
    });
    return { task: added["tasks"][0].ref as Obj, out };
  });
// Waits for the task to end, and returns its record and its media's files.
export const settled = (task: Obj) =>
  Effect.gen(function* () {
    yield* call("wait", { ref: task });
    const record = yield* call("get", { ref: task });
    const files = (record["outputs"] as ReadonlyArray<Obj>).flatMap(
      (o) => (o["files"] ?? []) as ReadonlyArray<string>,
    );
    return { record, files };
  });
export const download = (url: string, choices: Obj) =>
  Effect.gen(function* () {
    const { task, out } = yield* addLink(url, choices);
    return { ...(yield* settled(task)), out };
  });
// The task's record once it meets `pred`, as its watch reports it.
export const until = (task: Obj, pred: (r: Obj) => boolean) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) =>
      s.watch({ of: task }).pipe(
        Stream.filter((e) => (e as Obj)["_tag"] === "record"),
        Stream.map((e) => (e as Obj)["record"] as Obj),
        Stream.filter(pred),
        Stream.runHead,
      ),
    ),
  ).pipe(
    Effect.map((r) => {
      if (r._tag !== "Some") throw new Error("the watch ended first");
      return r.value;
    }),
  );
export const stepOf = (r: Obj, kind: string) =>
  (r["steps"] as ReadonlyArray<Obj>).find((s) => s["kind"] === kind);
// Sends the action the task's record offers, as a client's button does.
export const act = (task: Obj, code: string) =>
  Effect.gen(function* () {
    const r = yield* call("get", { ref: task });
    const a = (r["actions"] as ReadonlyArray<Obj>).find((x) => x["code"] === code);
    if (a === undefined)
      throw new Error(`no ${code} among ${r["actions"].map((x: Obj) => x.code)}`);
    const { _tag, ...payload } = a["call"];
    return yield* call(_tag, payload);
  });
// What a tool asked for of a file: Arroxy's own requests, which compare what
// is kept of one with the site's, name the end of what they ask for.
export const requestsFor = (file: string) =>
  site.requests.filter(
    (r) => r === `GET ${file}` || (r.startsWith(`GET ${file} `) && !/ bytes=\d+-\d+$/.test(r)),
  );
export const streams = (file: string) =>
  (ffprobe(file)["streams"] as ReadonlyArray<Obj>).map((s) => ({
    type: s["codec_type"],
    codec: s["codec_name"],
    ...(s["tags"]?.["language"] === undefined ? {} : { language: s["tags"]["language"] }),
  }));

// Where a fetch is stopped or cut partway through a picture of several
// megabytes, as yt-dlp fetches DASH from YouTube: each file whole, over
// plain requests.
export const PART = 1024 * 1024;
export const split = (name: string) => ({
  manifest: fixture.mediaLink(`split/${name}/manifest.mpd`),
  picture: `/media/split/${name}/picture.mp4`,
});
// The delivered video: a picture and a sound stream, which decode cleanly.
export const playable = (file: string) => {
  expect(streams(file).map((x) => x.type)).toEqual(["video", "audio"]);
  expect(decodeErrors(file)).toBe("");
};
// The file's requests were one from its start, then one resuming from what
// the first left, which is up to the cut: yt-dlp keeps what it read before
// a read that failed, in blocks of a kibibyte.
export const resumedOnce = (file: string) => {
  const asked = requestsFor(file);
  expect(asked).toHaveLength(2);
  expect(asked[0]).toBe(`GET ${file}`);
  const from = Number(/ bytes=(\d+)-$/.exec(asked[1]!)?.[1]);
  expect(from).toBeGreaterThan(0);
  expect(from).toBeLessThanOrEqual(PART);
};
// Once the fetch has written some of the file.  yt-dlp reads in blocks
// that grow to megabytes, so what it has read of a stalled file shows only
// once a block fills, which the stall may never let happen.
export const begun = (task: Obj) =>
  until(task, (r) => (stepOf(r, "fetch")?.["progress"]?.["done"] ?? 0) > 0);

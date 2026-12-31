// A core for pictures of what can be done with a finished video, whose menu
// offers actions on its file (Trim, Convert and the rest): the README's
// finished downloads, and above them one video.  Only a video a pass made
// offers them all, so it runs the real tools, which no dev scenario does:
// they come from the dev tools cache (@arroxy/dev/tools), so these pictures
// are taken where there is one, such as a macOS VM, never on a developer's
// own computer.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { artwork, palettes } from "@arroxy/dev/artwork";
import { type Context, type Obj, until } from "@arroxy/dev/build";
import { catalog, readme } from "@arroxy/dev/catalog";
import { startDaemon } from "@arroxy/dev/daemon";
import { endScenario } from "@arroxy/dev/journey";
import { finishFirstStart } from "@arroxy/dev/scenarios";
import { intake } from "@arroxy/dev/scenarios/feedbackIntake";
import { devToolsCache, unpackDevTool } from "@arroxy/dev/tools";
import * as fixture from "../../fixture-site/src/site.ts";

/** The finished video whose menu the pictures open. */
export const finishedVideo = { id: "r-kite", title: "How to build a kite" } as const;

const SECONDS = 60;
const SIZE = { width: 1280, height: 720 } as const;

// The video as its site has it: a minute of H.264 and AAC in one MP4, made here.
const clip = async (folder: string, cache: string) => {
  const made = path.join(folder, "clip.mp4");
  const tool = path.join(folder, "ffmpeg");
  fs.mkdirSync(tool);
  const ff = await unpackDevTool("ffmpeg", tool, cache);
  const args =
    `-nostdin -hide_banner -v error -y` +
    ` -f lavfi -i testsrc2=size=${SIZE.width}x${SIZE.height}:rate=30 -f lavfi -i sine=frequency=330` +
    ` -t ${SECONDS} -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac`;
  execFileSync(ff.files["ffmpeg"]!, [...args.split(" "), made], {
    env: { PATH: "/usr/bin:/bin", ...ff.env },
  });
  return new Uint8Array(fs.readFileSync(made));
};

const video = (bytes: Uint8Array): fixture.Item => ({
  id: finishedVideo.id,
  title: finishedVideo.title,
  catalog: { uploader: "Windy Hill" },
  duration: SECONDS,
  formats: [
    {
      id: "clip",
      ext: "mp4",
      type: "video/mp4",
      bytes,
      video: { ...SIZE, fps: 30, codec: "avc1.64001f" },
      audio: { codec: "mp4a.40.2", channels: 1, language: "en", original: true },
    },
  ],
  thumbnails: [
    {
      id: "art",
      ext: "png",
      type: "image/png",
      width: 320,
      height: 180,
      bytes: artwork(finishedVideo.id, palettes.morning),
    },
  ],
});

// Downloads the README's finished files, then the video, and starts one that stays
// partway: a picture is taken once Downloads shows a row (shots.ts, `take`).
const downloaded = (data: string, proxy: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const call = (method: string, payload: unknown) =>
          c.call(method as never, payload as never) as Effect.Effect<Obj, Error>;
        yield* call("edit", {
          batch: [
            {
              ref: { _tag: "setting", key: "route" },
              patch: { value: { _tag: "proxy", url: proxy } },
            },
            { ref: { _tag: "defaults" }, patch: { choices: { folder: "~/Videos" } } },
          ],
        });
        const add = (id: string, profile: string) =>
          Effect.map(
            call("add", { profile, inputs: [{ _tag: "link", url: fixture.link(id) }] }),
            (added) => added["tasks"][0]["ref"] as Obj,
          );
        for (const { id, profile } of [
          ...readme.done.map(({ id }) => ({ id, profile: "builtin.everything" })),
          { id: finishedVideo.id, profile: "builtin.1080p" },
        ]) {
          const ref = yield* add(id, profile);
          yield* call("wait", { ref });
          const { state } = yield* call("get", { ref });
          if (state?._tag !== "done")
            return yield* Effect.fail(new Error(`${id} didn't finish: ${JSON.stringify(state)}`));
        }
        const running = yield* add(readme.running[0].id, "builtin.everything");
        const watch: Context["watch"] = (payload) =>
          c.watch(payload).pipe(Stream.map((e) => e as Obj));
        yield* until({ watch } as Context, running, (r) =>
          (r["steps"] as ReadonlyArray<Obj>).some(
            (s) => s["kind"] === "fetch" && s["state"] === "running",
          ),
        );
      }),
    ),
  );

/** Builds the core in `folder`; answers its data folder, and what stops it and its site. */
export const openFinished = async (
  folder: string,
): Promise<{ readonly data: string; readonly stop: () => Promise<void> }> => {
  const cache = devToolsCache();
  const data = path.join(folder, "data");
  fs.mkdirSync(data, { recursive: true });
  const { items, options } = catalog();
  const site = await fixture.start([...items, video(await clip(folder, cache))], {
    ...options,
    tools: cache,
  });
  const { id, size } = readme.running[0];
  site.misbehave(`/item/${id}/file`, { _tag: "stall", at: Math.round(size * 0.62) });
  const stop = async () => {
    // The site runs in this process, which it would keep from ending.
    try {
      await endScenario(folder);
    } finally {
      await site.close();
    }
  };
  try {
    const started = await startDaemon(
      data,
      ["--no-tool-search", "--tools", cache, ...intake],
      undefined,
      { ARROXY_TERMS: "understood" },
    );
    if (started._tag !== "ready")
      throw new Error(`The core didn't start: ${JSON.stringify(started)}`);
    await downloaded(data, site.proxy);
    await Effect.runPromise(finishFirstStart(data));
    return { data, stop };
  } catch (e) {
    await stop();
    throw e;
  }
};

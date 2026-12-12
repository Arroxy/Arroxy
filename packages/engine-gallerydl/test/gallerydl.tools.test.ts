// The real gallery-dl through the adapter, on the deny proxy's route,
// against the fixture site's direct links, which gallery-dl's `directlink`
// takes: what the adapter makes of the tool's own output, a fetch into its
// folder that keeps a whole file on a second run, and a file the site no
// longer has.  Only CI and the arroxy dev sandbox run it, never a
// developer's own computer, since gallery-dl is a downloaded binary:
// `ARROXY_DEV_TOOLS` names the dev tools cache that `scripts/tools/build.ts`
// made.  Without it the suite fails, never skips.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import type { Readable } from "node:stream";
import { NodeFileSystem } from "@effect/platform-node";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect, Layer, Sink, Stream } from "effect";
import type { ProbeReport } from "@arroxy/engine/downloader";
import { type Run, Spawner, type ToolRef } from "@arroxy/engine/values";
import * as fixture from "@arroxy/fixture-site/site";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";
import { gallerydl } from "../src/gallerydl.ts";

let gdlRef: ToolRef;
let site: fixture.Site;
const photo = fixture.contentOf("photo", 8192);

beforeAll(async () => {
  gdlRef = await unpackDevTool("gallery-dl", tempFolder("gallery-dl"));
  const media = tempFolder("media");
  fs.writeFileSync(path.join(media, "photo.jpg"), photo);
  site = await fixture.start([], { media });
});
afterAll(() => site?.close());

const linesOf = (r: Readable) =>
  Stream.fromAsyncIterable(readline.createInterface({ input: r, crlfDelay: Infinity }), () => {
    throw new Error("unreadable output");
  });
// A plain spawner for the test: each process lives as long as its scope.
const spawner = Layer.succeed(Spawner, {
  spawn: (c) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const file = c.tool.files[c.file ?? Object.keys(c.tool.files)[0]!]!;
        const p = spawn(file, [...c.args], {
          cwd: c.cwd,
          env: { ...process.env, ...c.env },
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
        p.on("error", () => {});
        return p;
      }),
      (p) =>
        Effect.sync(() => {
          if (p.exitCode === null) p.kill();
        }),
    ).pipe(
      Effect.map((p) => ({
        stdin: Sink.drain,
        stdout: linesOf(p.stdout),
        stderr: linesOf(p.stderr),
        exit: Effect.callback<number>((resume) => {
          if (p.exitCode !== null) resume(Effect.succeed(p.exitCode));
          else p.once("close", (code) => resume(Effect.succeed(code ?? 1)));
        }),
      })),
    ),
});

const unset = { get: Effect.succeed(undefined), changes: Stream.empty };
const runOf = (): Run => ({
  tools: { "gallery-dl": gdlRef },
  http: undefined as never,
  cacheDir: tempFolder("cache"),
  scratch: tempFolder("scratch"),
  spacing: unset,
  rate: unset,
});
const progress: Array<unknown> = [];
const report: ProbeReport = {
  progress: (p) => Effect.sync(() => void progress.push(p)),
  notice: () => Effect.void,
  strategy: () => Effect.void,
  waiting: () => Effect.void,
  requests: () => Effect.void,
  list: () => Effect.void,
  entries: () => Effect.succeed("enough"),
};
const via = <A, E>(e: Effect.Effect<A, E, any>) =>
  e.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)),
  ) as Effect.Effect<A, E>;

it.effect(
  "probes a direct image link into one image part and fetches it into a folder named in any script, keeping it on a second run",
  () =>
    via(
      Effect.gen(function* () {
        const inst = yield* gallerydl.open({
          identity: { _tag: "anonymous" },
          route: { _tag: "proxy", url: site.proxy },
        });
        const run = runOf();
        // Walked, as the core probes a link that may be a list.
        const probed = yield* inst.probe({
          link: fixture.mediaLink("photo.jpg"),
          run,
          report,
          walk: { filters: [] },
        });
        if (probed._tag !== "probed") return expect.unreachable();
        expect(probed.probed.offer).toMatchObject({
          link: fixture.mediaLink("photo.jpg"),
          catalog: { title: "photo" },
          parts: [{ id: "image:1", kind: "image" }],
          formats: [{ id: "1", carries: ["image:1"], container: "jpg" }],
        });
        // Bug: gallery-dl printed the file's path in Windows' ANSI code page,
        // which turns a letter it lacks into `?`, so the fetch looked for a
        // file at `…\??????????\…` and backed off for good.
        // Two scripts, so no single-byte code page holds every letter.
        const folder = path.join(tempFolder("work"), "Зображення 写真");
        fs.mkdirSync(folder);
        const fetch = inst.fetch({
          data: probed.probed.data,
          picks: [{ format: "1", parts: ["image:1"] }],
          folder,
          run,
          ending: Effect.never,
          report,
        });
        const first = yield* fetch;
        expect(first).toEqual([{ format: "1", parts: ["image:1"], path: expect.any(String) }]);
        expect(fs.realpathSync(path.dirname(first[0]!.path))).toBe(fs.realpathSync(folder));
        expect(new Uint8Array(fs.readFileSync(first[0]!.path))).toEqual(photo);
        const served = site.requests.filter((r) => r.startsWith("GET /media/photo.jpg")).length;
        // Whole already: kept, not fetched again.
        expect(yield* fetch).toEqual(first);
        expect(site.requests.filter((r) => r.startsWith("GET /media/photo.jpg")).length).toBe(
          served,
        );
      }),
    ),
);

it.effect("a file the site no longer has fails its fetch as gone", () =>
  via(
    Effect.gen(function* () {
      const inst = yield* gallerydl.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const run = runOf();
      const link = fixture.mediaLink("removed.jpg");
      const probed = yield* inst.probe({ link, run, report });
      if (probed._tag !== "probed") return expect.unreachable();
      const failed = yield* Effect.flip(
        inst.fetch({
          data: probed.probed.data,
          picks: [{ format: "1", parts: ["image:1"] }],
          folder: tempFolder("work"),
          run,
          ending: Effect.never,
          report,
        }),
      );
      expect(failed).toEqual({ _tag: "gone" });
    }),
  ),
);

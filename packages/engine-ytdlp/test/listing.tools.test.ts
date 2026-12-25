// The real yt-dlp lists the fixture site's podcast feed through its generic
// extractor, on the deny proxy's route: what the adapter reports must match
// what yt-dlp itself prints, which listing.test.ts models by hand.  Only
// CI and the arroxy dev sandbox run it, never a developer's own computer,
// since yt-dlp is a downloaded binary: `ARROXY_DEV_TOOLS` names the dev
// tools cache that `scripts/tools/build.ts` made, holding the list and its
// packages.  Without it the suite fails, never skips.

import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, Stream } from "effect";
import type { HttpClient } from "effect/http";
import type { ProbeReport } from "@arroxy/engine/downloader";
import {
  type Entry,
  type ListHeader,
  type Run,
  Spawner,
  type ToolRef,
} from "@arroxy/engine/values";
import * as fixture from "@arroxy/fixture-site/site";
import { ytdlp } from "../src/ytdlp.ts";
import { spawner, tempFolder, unpackTool } from "./tools.ts";

let site: fixture.Site;
let ytdlpRef: ToolRef;
let scratch: string;

const episodes: ReadonlyArray<fixture.FeedItem> = [
  { file: "ep3.m4a", title: "Episode 3", date: "2026-11-01", duration: 1_800, episode: 3 },
  { file: "ep2.m4a", title: "Episode 2", date: "2026-10-25", duration: 1_500, episode: 2 },
  { file: "ep1.m4a", title: "Episode 1", date: "2026-10-18", episode: 1 },
];

beforeAll(async () => {
  ytdlpRef = await unpackTool("yt-dlp");
  // The listing never fetches an enclosure; the files only give their sizes.
  const media = tempFolder("feed");
  for (const e of episodes) fs.writeFileSync(path.join(media, e.file), Buffer.alloc(1024));
  scratch = tempFolder("scratch");
  site = await fixture.start([], {
    media,
    feed: { title: "Fixture Podcast", items: episodes },
  });
});
afterAll(() => site?.close());

const unset = { get: Effect.succeed(undefined), changes: Stream.empty };
const runOf = (): Run => ({
  tools: {
    "yt-dlp": ytdlpRef,
    "js-runtime": {
      tool: "js-runtime",
      version: process.versions.node,
      dir: path.dirname(process.execPath),
      files: { node: process.execPath },
    },
  },
  cacheDir: tempFolder("cache"),
  scratch,
  http: {} as HttpClient.HttpClient, // the adapter makes no request of its own
  spacing: unset,
  rate: unset,
});

it.effect("lists the fixture site's feed as yt-dlp's generic extractor reads it", () =>
  Effect.gen(function* () {
    const headers: Array<ListHeader> = [];
    const rows: Array<Entry> = [];
    const report: ProbeReport = {
      progress: () => Effect.void,
      notice: () => Effect.void,
      strategy: () => Effect.void,
      waiting: () => Effect.void,
      requests: () => Effect.void,
      list: (h) => Effect.sync(() => void headers.push(h)),
      entries: (es) =>
        Effect.sync(() => {
          rows.push(...es);
          return "more" as const;
        }),
    };
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: { _tag: "proxy", url: site.proxy },
    });
    const result = yield* inst.probe({
      link: fixture.feedLink,
      walk: { filters: [] },
      run: runOf(),
      report,
    });
    // A feed's entries come as a list, so yt-dlp counts them: the total.
    expect(headers).toEqual([
      {
        link: fixture.feedLink,
        kind: "feed",
        newestFirst: true,
        total: 3,
        title: "Fixture Podcast",
        catalog: { title: "Fixture Podcast" },
      },
    ]);
    expect(
      rows.map((r) => [r.position, r.link, r.isList, r.title, r.date, r.duration, r.siteNumber]),
    ).toEqual([
      [1, fixture.mediaLink("ep3.m4a"), false, "Episode 3", "2026-11-01", 1_800_000, "3"],
      [2, fixture.mediaLink("ep2.m4a"), false, "Episode 2", "2026-10-25", 1_500_000, "2"],
      [3, fixture.mediaLink("ep1.m4a"), false, "Episode 1", "2026-10-18", undefined, "1"],
    ]);
    // Each known in its feed by its GUID (fixture-site's feed: `fixture-<file>`).
    expect(rows.map((r) => r.id)).toEqual(
      ["ep3.m4a", "ep2.m4a", "ep1.m4a"].map((f) => `fixture-${f}`),
    );
    expect(result._tag === "probed" && result.probed.offer.list).toEqual(headers[0]);
    // Listing reads the feed alone, through the proxy.
    expect(site.requests.filter((r) => r.includes("/media/ep"))).toEqual([]);
    expect(site.denied).toEqual([]);
  }).pipe(Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

// yt-dlp reads a config file it can't open, as one a virus scanner holds, as
// an empty one, and says nothing.
it.effect("a run that can't read its proxy never asks the site directly, and is tried again", () =>
  Effect.gen(function* () {
    const asked: Array<string | undefined> = [];
    const direct = http.createServer((req, res) => {
      asked.push(req.url);
      res.writeHead(200, { "content-type": "video/mp4" }).end("film");
    });
    yield* Effect.promise(
      () => new Promise<void>((ok) => void direct.listen(0, "127.0.0.1", () => ok())),
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => void direct.close()));
    const emptied: Array<string> = [];
    const emptying = Layer.effect(
      Spawner,
      Effect.map(Spawner, (real) => ({
        spawn: (c) =>
          Effect.suspend(() => {
            const file = c.args[c.args.indexOf("--config-locations") + 1]!;
            fs.truncateSync(file);
            emptied.push(file);
            return real.spawn(c);
          }),
      })),
    ).pipe(Layer.provide(spawner));
    const nothing = () => Effect.void;
    const result = yield* ytdlp
      .open({ identity: { _tag: "anonymous" }, route: { _tag: "proxy", url: site.proxy } })
      .pipe(
        Effect.flatMap((inst) =>
          inst.probe({
            link: `http://127.0.0.1:${(direct.address() as AddressInfo).port}/film.mp4`,
            run: runOf(),
            report: {
              progress: nothing,
              notice: nothing,
              strategy: nothing,
              waiting: nothing,
              requests: nothing,
              list: nothing,
              entries: () => Effect.succeed("more" as const),
            },
          }),
        ),
        Effect.match({ onFailure: (e) => e, onSuccess: () => "probed" }),
        Effect.provide(Layer.merge(NodeFileSystem.layer, emptying)),
      );
    expect(emptied.length).toBeGreaterThan(0);
    expect(asked).toEqual([]);
    expect(result).toMatchObject({ code: "write", class: { _tag: "backoff" } });
  }).pipe(Effect.scoped),
);

// A look-up needs no FFmpeg, and is told to use none.  Windows runs no script
// by a program's name, so there is none to stand in there.
describe.skipIf(process.platform === "win32")("on POSIX", () => {
  it.effect("a look-up runs no FFmpeg that is on the computer's PATH", () =>
    Effect.gen(function* () {
      const bin = tempFolder("bin");
      const ran = path.join(bin, "ran");
      for (const name of ["ffmpeg", "ffprobe"])
        fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "$0" >> '${ran}'\n`, {
          mode: 0o755,
        });
      const onPath = Layer.effect(
        Spawner,
        Effect.map(Spawner, (real) => ({
          spawn: (c) =>
            real.spawn({
              ...c,
              env: { ...c.env, PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` },
            }),
        })),
      ).pipe(Layer.provide(spawner));
      const nothing = () => Effect.void;
      const result = yield* ytdlp
        .open({ identity: { _tag: "anonymous" }, route: { _tag: "proxy", url: site.proxy } })
        .pipe(
          Effect.flatMap((inst) =>
            inst.probe({
              link: fixture.mediaLink("ep1.m4a"),
              run: runOf(),
              report: {
                progress: nothing,
                notice: nothing,
                strategy: nothing,
                waiting: nothing,
                requests: nothing,
                list: nothing,
                entries: () => Effect.succeed("more" as const),
              },
            }),
          ),
          Effect.provide(Layer.merge(NodeFileSystem.layer, onPath)),
        );
      expect(result._tag).toBe("probed");
      expect(fs.existsSync(ran)).toBe(false);
    }).pipe(Effect.scoped),
  );
});

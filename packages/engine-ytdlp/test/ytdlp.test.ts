import * as nodeFs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { Cause, Effect, Exit, Fiber, FileSystem, Layer, Option, Sink, Stream } from "effect";
import type { HttpClient } from "effect/http";
import { type PlatformError, systemError } from "effect/PlatformError";
import { TestClock } from "effect/testing";
import type { DownloaderReport, ProbeReport, Progress } from "@arroxy/engine/downloader";
import {
  type Command,
  type DownloaderClass,
  type Json,
  type Pick,
  type Range,
  type Route,
  type Run,
  Spawner,
  type ThumbnailPick,
  type ToolRef,
} from "@arroxy/engine/values";
import {
  classify,
  browserFolders,
  firefoxRoots,
  linuxBrowserNeeds,
  keptData,
  profilesIn,
  readBrowserCookies,
  ytdlp,
} from "../src/ytdlp.ts";
import {
  bandcampTrack,
  broadcaster,
  channelRoot,
  directMp4,
  playlist,
  xPostVideo,
  xPostVideos,
  youtubeVideo,
} from "./handwritten.ts";
import { tempFolder as temp } from "@arroxy/dev/temp";

// ---- A spawner that plays back scripted output, never a process.

interface Script {
  readonly stdout?: ReadonlyArray<string>;
  readonly stderr?: ReadonlyArray<string>;
  readonly exit?: number;
  readonly writes?: ReadonlyArray<string>; // files the run leaves, empty
  readonly sized?: ReadonlyArray<readonly [file: string, bytes: number]>; // and of a size
  readonly contents?: ReadonlyArray<readonly [file: string, bytes: Uint8Array]>; // and with these bytes
  readonly started?: () => void; // called as the run starts, before it writes
}
// Each run plays the next script, the last one again once they run out.
const playback = (scripts: Script | ReadonlyArray<Script>) => {
  const commands: Array<Command> = [];
  const stdin: Array<string> = [];
  const all = Array.isArray(scripts) ? scripts : [scripts as Script];
  const layer = Layer.merge(
    NodeFileSystem.layer,
    Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.sync(() => {
          const script = all[Math.min(commands.length, all.length - 1)]!;
          commands.push(c);
          script.started?.();
          for (const file of script.writes ?? []) nodeFs.writeFileSync(file, "");
          for (const [file, bytes] of script.sized ?? [])
            nodeFs.writeFileSync(file, Buffer.alloc(bytes));
          for (const [file, bytes] of script.contents ?? []) nodeFs.writeFileSync(file, bytes);
          return {
            stdin: Sink.forEach((l: string) => Effect.sync(() => void stdin.push(l))),
            stdout: Stream.fromIterable(script.stdout ?? []),
            stderr: Stream.fromIterable(script.stderr ?? []),
            exit: Effect.succeed(script.exit ?? 0),
          };
        }),
    }),
  );
  return { commands, stdin, layer };
};

const ytdlpRef: ToolRef = {
  tool: "yt-dlp",
  version: "2026.10.26",
  dir: "/data/tools/yt-dlp/2026.10.26",
  files: { "yt-dlp": "/data/tools/yt-dlp/2026.10.26/yt-dlp" },
  env: { PYTHONUTF8: "1" },
};
const jsRef: ToolRef = {
  tool: "js-runtime",
  version: "24.11.0",
  dir: "/Applications/Arroxy.app/Contents/MacOS",
  files: { node: "/Applications/Arroxy.app/Contents/MacOS/Arroxy" },
  env: { ELECTRON_RUN_AS_NODE: "1" },
};
const ffmpegRef: ToolRef = {
  tool: "ffmpeg",
  version: "8.0.1",
  dir: "/data/tools/ffmpeg/8.0.1",
  files: { ffmpeg: "/data/tools/ffmpeg/8.0.1/ffmpeg", ffprobe: "/data/tools/ffmpeg/8.0.1/ffprobe" },
};

const fixed = <A>(a: A) => ({ get: Effect.succeed(a), changes: Stream.empty });
const runOf = (rate?: number, connections?: number): Run => ({
  tools: { "yt-dlp": ytdlpRef, "js-runtime": jsRef, ffmpeg: ffmpegRef },
  cacheDir: "/data/cache/yt-dlp",
  scratch: "/data/scratch/call-1",
  http: {} as HttpClient.HttpClient, // the adapter makes no request of its own
  spacing: fixed<number | undefined>(undefined),
  rate: fixed<number | undefined>(rate),
  ...(connections === undefined ? {} : { connections }),
});

const recording = () => {
  const progress: Array<Progress> = [];
  const strategies: Array<string> = [];
  const requests: Array<number> = [];
  const report: ProbeReport & DownloaderReport = {
    progress: (p) => Effect.sync(() => void progress.push(p)),
    notice: () => Effect.void,
    strategy: (s) => Effect.sync(() => void strategies.push(s)),
    list: () => Effect.void,
    entries: () => Effect.succeed("more"),
    waiting: () => Effect.void,
    requests: (n) => Effect.sync(() => void requests.push(n)),
  };
  return { progress, strategies, requests, report };
};

const direct: Route = { _tag: "direct" };
const ytLink = "https://www.youtube.com/watch?v=aBcDeFgHiJk";

const probeWith = (
  script: Script | ReadonlyArray<Script>,
  opts: {
    route?: Route;
    link?: string;
    own?: string;
    signedIn?: true;
    userAgent?: string;
    siteProof?: Run["siteProof"];
    ytdlp?: ToolRef;
    ffmpeg?: ToolRef;
  } = {},
) => {
  const { commands, stdin, layer } = playback(script);
  const base = runOf();
  const run: Run = {
    ...base,
    tools: { ...base.tools, "yt-dlp": opts.ytdlp ?? ytdlpRef, ffmpeg: opts.ffmpeg ?? ffmpegRef },
    ...(opts.signedIn === true
      ? {
          cookies: {
            file: "/data/scratch/call-1/cookies.txt",
            ...(opts.userAgent === undefined ? {} : { userAgent: opts.userAgent }),
          },
        }
      : {}),
    ...(opts.siteProof === undefined ? {} : { siteProof: opts.siteProof }),
  };
  return Effect.gen(function* () {
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: opts.route ?? direct,
    });
    const rec = recording();
    const result = yield* Effect.exit(
      inst.probe({
        link: opts.link ?? ytLink,
        run,
        report: rec.report,
        ...(opts.own === undefined ? {} : { own: opts.own }),
      }),
    );
    return { result, commands, stdin, requests: rec.requests };
  }).pipe(Effect.provide(layer));
};
const probed = (info: object, link?: string) =>
  probeWith({ stdout: [JSON.stringify(info)] }, link === undefined ? {} : { link }).pipe(
    Effect.flatMap(({ result }) =>
      result._tag === "Success" && result.value._tag === "probed"
        ? Effect.succeed(result.value.probed)
        : Effect.die(result),
    ),
  );
const errorOf = (exit: Exit.Exit<unknown, unknown>) =>
  exit._tag === "Failure" ? Cause.squash(exit.cause) : undefined;
const probeError = (script: Script) =>
  probeWith(script).pipe(Effect.map(({ result }) => errorOf(result)));

// The values each `name` flag is given, wherever it stands.
const flag = (args: ReadonlyArray<string> | undefined, name: string) =>
  args?.flatMap((a, i) => (a === name ? [args[i + 1]] : [])) ?? [];

it("claims every http(s) link as the catch-all, nothing else", () => {
  expect(ytdlp.claims("https://vimeo.com/1")).toBe("catch_all");
  expect(ytdlp.claims("http://media.example.org/a.mp4")).toBe("catch_all");
  expect(ytdlp.claims("magnet:?xt=urn:btih:abc")).toBe("no");
  expect(ytdlp.claims("file:///Users/me/a.mp4")).toBe("no");
  expect(ytdlp.claims("not a link")).toBe("no");
});

// Captured: yt-dlp 2026.11.23, the pinned build, run with
// youtube:player_client=mweb on 2026-12-03 (its video's id), signed out.
const sabrSkippedLine =
  "WARNING: [youtube] jNQXAC9IVRw: Some mweb client https formats have been skipped as they are missing a URL. YouTube may have enabled the SABR-only streaming experiment for the current session. See  https://github.com/yt-dlp/yt-dlp/issues/12482  for more details";

describe("probe", () => {
  it.effect(
    "runs -J on the route's proxy with Arroxy's own tools, apart from the user's yt-dlp setup",
    () =>
      Effect.gen(function* () {
        const { commands } = yield* probeWith({ stdout: [JSON.stringify(youtubeVideo)] });
        // yt-dlp by name: its tool carries a plugin beside it.
        expect(commands.map((c) => [c.tool, c.file, c.cwd, c.env])).toEqual([
          [
            ytdlpRef,
            "yt-dlp",
            "/data/scratch/call-1",
            { ELECTRON_RUN_AS_NODE: "1", PYTHONUTF8: "1" },
          ],
        ]);
        const args = commands[0]?.args;
        expect(args).toContain("-J");
        // The link after `--`, so none is read as an option.
        expect(args?.slice(-2)).toEqual(["--", ytLink]);
        // Direct means direct, whatever proxy the environment names.
        expect(flag(args, "--proxy")).toEqual([""]);
        // No config, plugin or update of the user's, and no code from the
        // internet: only the yt-dlp the manifest names runs, on the
        // app's own JS runtime and Arroxy's FFmpeg.
        expect(args).toEqual(
          expect.arrayContaining([
            "--ignore-config",
            "--no-plugin-dirs",
            "--no-update",
            "--no-remote-components",
            "--no-js-runtimes",
            "--no-playlist",
          ]),
        );
        expect(flag(args, "--js-runtimes")).toEqual([
          "node:/Applications/Arroxy.app/Contents/MacOS/Arroxy",
        ]);
        expect(flag(args, "--ffmpeg-location")).toEqual(["/data/tools/ffmpeg/8.0.1/ffmpeg"]);
        expect(flag(args, "--cache-dir")).toEqual(["/data/cache/yt-dlp"]);
        const proxied = yield* probeWith(
          { stdout: [JSON.stringify(youtubeVideo)] },
          { route: { _tag: "proxy", url: "socks5://127.0.0.1:1080" } },
        );
        expect(flag(proxied.commands[0]?.args, "--proxy")).toEqual(["socks5://127.0.0.1:1080"]);
        // FFmpeg tunnels only through an `http://` proxy and goes straight to the
        // site through any other, silently: yt-dlp keeps every download to itself,
        // and a stream it hands FFmpeg anyway meets a proxy on loopback.
        const closed = ["ffmpeg_i:-http_proxy http://127.0.0.1:9"];
        for (const url of [
          "socks5://127.0.0.1:1080",
          "https://proxy.example:8443",
          "HTTP://127.0.0.1:8080",
        ]) {
          const ran = yield* probeWith(
            { stdout: [JSON.stringify(youtubeVideo)] },
            { route: { _tag: "proxy", url } },
          );
          expect(flag(ran.commands[0]?.args, "--downloader"), url).toEqual(["native"]);
          expect(flag(ran.commands[0]?.args, "--downloader-args"), url).toEqual(closed);
        }
        const httpProxied = yield* probeWith(
          { stdout: [JSON.stringify(youtubeVideo)] },
          { route: { _tag: "proxy", url: "http://127.0.0.1:8080" } },
        );
        expect(flag(httpProxied.commands[0]?.args, "--proxy")).toEqual(["http://127.0.0.1:8080"]);
        expect(httpProxied.commands[0]?.args).not.toContain("--downloader");
        expect(httpProxied.commands[0]?.args).not.toContain("--downloader-args");
      }),
  );

  // The FFmpeg yt-dlp starts for a part of a video verifies TLS and, with
  // no certificate authorities of its own on macOS, or on a Linux without
  // `ca-certificates`, failed every HTTPS input; yt-dlp's environment
  // reaches it, so the build's certifi file in SSL_CERT_FILE makes it trust
  // what yt-dlp does.
  it.effect("runs yt-dlp with its build's certificate authorities, for the FFmpeg it starts", () =>
    Effect.gen(function* () {
      const roots = "/data/tools/yt-dlp/2026.10.26/_internal/certifi/cacert.pem";
      const withRoots: ToolRef = {
        ...ytdlpRef,
        files: { ...ytdlpRef.files, "ca-certificates": roots },
      };
      const have = yield* probeWith({}, { ytdlp: withRoots });
      expect(have.commands[0]?.env).toMatchObject({ SSL_CERT_FILE: roots });
      // An own yt-dlp that carries none is left to its own.
      const none = yield* probeWith({}, { ytdlp: ytdlpRef });
      expect(none.commands[0]?.env).not.toHaveProperty("SSL_CERT_FILE");
    }),
  );

  // yt-dlp asks Arroxy's provider for a site proof when YouTube needs one
  // (plugin/), on the run's stderr, and reads the answer on stdin.
  it.effect(
    "loads Arroxy's site-proof provider only for a run that can answer it, and answers each ask in turn",
    () =>
      Effect.gen(function* () {
        const withPlugin: ToolRef = {
          ...ytdlpRef,
          files: {
            ...ytdlpRef.files,
            "site-proof":
              "/data/tools/yt-dlp/2026.10.26/plugins/arroxy/yt_dlp_plugins/extractor/arroxy_site_proof.py",
          },
        };
        const asked: Array<string> = [];
        const { result, commands, stdin } = yield* probeWith(
          {
            stderr: [
              '[arroxy:site-proof] {"id": 1, "binding": "CgtWaXNpdG9y"}',
              "WARNING: [youtube] something yt-dlp works around",
              '[arroxy:site-proof] {"id": 2, "binding": "aBcDeFgHiJk"}',
            ],
            stdout: [JSON.stringify(youtubeVideo)],
          },
          {
            ytdlp: withPlugin,
            siteProof: (binding) =>
              Effect.sync(() => {
                asked.push(binding);
                return binding === "CgtWaXNpdG9y" ? Option.some("proof-1") : Option.none();
              }),
          },
        );
        expect(result._tag).toBe("Success");
        const args = commands[0]?.args;
        // Only Arroxy's folder: no plugin of the user's loads beside it.
        expect(args?.indexOf("--no-plugin-dirs")).toBeLessThan(
          args?.indexOf("--plugin-dirs") ?? -1,
        );
        expect(flag(args, "--plugin-dirs")).toEqual([
          path.resolve("/data/tools/yt-dlp/2026.10.26/plugins"),
        ]);
        expect(asked).toEqual(["CgtWaXNpdG9y", "aBcDeFgHiJk"]);
        expect(stdin.map((l) => JSON.parse(l))).toEqual([{ id: 1, proof: "proof-1" }, { id: 2 }]);

        // A run that can't answer, or a yt-dlp build without the provider,
        // loads no plugin at all, since the provider would wait forever.
        const unanswered = yield* probeWith(
          { stdout: [JSON.stringify(youtubeVideo)] },
          { ytdlp: withPlugin },
        );
        expect(unanswered.commands[0]?.args).not.toContain("--plugin-dirs");
        const without = yield* probeWith(
          { stdout: [JSON.stringify(youtubeVideo)] },
          { siteProof: () => Effect.succeed(Option.some("proof")) },
        );
        expect(without.commands[0]?.args).not.toContain("--plugin-dirs");
      }),
  );

  it.effect(
    "probes verbosely, for the player client in YouTube's format notes, and never keeps the tool's own debug lines, which hold its command line and proxy, in a failure",
    () =>
      Effect.gen(function* () {
        const { commands } = yield* probeWith({ stdout: [JSON.stringify(youtubeVideo)] });
        expect(commands[0]?.args).toContain("-v");
        const error = yield* probeError({
          stderr: [
            "[debug] Command-line config: ['--proxy', 'http://user:secret@proxy.example:3128']",
            "[debug] Proxy map: {'https': 'http://user:secret@proxy.example:3128'}",
            "ERROR: [generic] something nobody has a rule for",
          ],
          exit: 1,
        });
        expect(error).toMatchObject({ code: "yt_dlp_error" });
        expect((error as { raw?: string }).raw ?? "").not.toContain("secret");
        // Its traceback, printed after the error, never pushes the error out.
        const traced = yield* probeError({
          stderr: [
            "ERROR: [generic] something nobody has a rule for",
            "Traceback (most recent call last):",
            '  File "/tools/yt_dlp/extractor/common.py", line 742, in extract',
            "    ie_result = self._real_extract(url)",
            "yt_dlp.utils.ExtractorError: something nobody has a rule for",
            "",
            "During handling of the above exception, another exception occurred:",
            "",
            "Traceback (most recent call last):",
            '  File "/tools/yt_dlp/YoutubeDL.py", line 1634, in wrapper',
            "yt_dlp.utils.DownloadError: something nobody has a rule for",
          ],
          exit: 1,
        });
        expect((traced as { raw?: string }).raw).toBe(
          "ERROR: [generic] something nobody has a rule for",
        );
      }),
  );

  it.effect("never reads a site-proof ask as the run's error", () =>
    Effect.gen(function* () {
      const error = yield* probeError({
        stderr: ['[arroxy:site-proof] {"id": 1, "binding": "ERROR: not one"}'],
        exit: 1,
      });
      expect(error).toMatchObject({ code: "yt_dlp_error" });
      expect((error as { raw?: string }).raw ?? "").not.toContain("site-proof");
    }),
  );

  it.effect("maps a YouTube video to parts by what it holds and formats by what they carry", () =>
    Effect.gen(function* () {
      const { offer, staleAt } = yield* probed(youtubeVideo);
      expect(offer.link).toBe(ytLink);
      expect(offer.catalog).toEqual({
        title: "Building a Desk From One Plank",
        uploader: "Plank Works",
        date: "2026-10-29",
        category: "Howto & Style",
      });
      expect(offer.outputs).toEqual(["media", "subtitles", "thumbnail", "description"]);
      expect(offer.description).toBe("One plank, no screws.");
      expect(offer.parts.filter((p) => p.kind !== "subtitle")).toEqual([
        { id: "picture", kind: "picture" },
        { id: "sound:en", kind: "sound", language: "en", original: true },
        { id: "sound:de", kind: "sound", language: "de" },
      ]);
      // A track the site plays first but doesn't call original is its default.
      const noOriginal = (yield* probed({
        ...youtubeVideo,
        formats: youtubeVideo.formats.map((f: { readonly [k: string]: unknown }) =>
          f["language"] === "en"
            ? {
                ...f,
                language_preference: 5,
                format_note: String(f["format_note"] ?? "").replace(/original/i, "(default)"),
              }
            : f,
        ),
      })).offer;
      expect(noOriginal.parts.filter((p) => p.kind === "sound")).toEqual([
        { id: "sound:en", kind: "sound", language: "en", siteDefault: true },
        { id: "sound:de", kind: "sound", language: "de" },
      ]);
      // The storyboard and the DRM stream are no formats of the offer.
      expect(
        offer.formats
          .filter((f) => !f.carries[0]?.startsWith("subtitle"))
          .map((f) => [f.id, f.carries]),
      ).toEqual([
        ["139", ["sound:en"]],
        ["140", ["sound:en"]],
        ["251-drc", ["sound:en"]],
        ["251", ["sound:en"]],
        ["251-1", ["sound:de"]],
        ["18", ["picture", "sound:en"]],
        ["137", ["picture"]],
        ["137-sr", ["picture"]],
        ["399", ["picture"]],
        ["337", ["picture"]],
        ["270", ["picture"]],
      ]);
      const byId = new Map(offer.formats.map((f) => [f.id, f]));
      // yt-dlp's estimate beside an exact size, as it writes for YouTube's
      // DASH streams, is left out: an exact size needs none.
      expect(byId.get("140")).toEqual({
        id: "140",
        carries: ["sound:en"],
        container: "m4a",
        size: 3_400_000,
        audioCodec: "aac",
        bitrate: 129_478,
        audioBitrate: 129_478,
        channels: 2,
        sampleRate: 44_100,
      });
      expect(byId.get("139")?.sampleRate).toBe(22_050);
      // DASH's own files carry their index at their start.
      expect(byId.get("140")?.noPart).toBeUndefined();
      expect(byId.get("137")?.noPart).toBeUndefined();
      expect(byId.get("18")).toEqual({
        id: "18",
        carries: ["picture", "sound:en"],
        container: "mp4",
        // A single file with no `_dash` container has no index to find a time in.
        noPart: "no_index",
        sizeApprox: 35_589_120,
        width: 640,
        height: 360,
        frameRate: 25,
        hdr: false,
        videoCodec: "h264",
        audioCodec: "aac",
        bitrate: 496_800,
        channels: 2,
        sampleRate: 44_100,
      });
      expect(byId.get("337")).toMatchObject({
        hdr: true,
        videoCodec: "vp9",
        height: 2160,
        frameRate: 50,
      });
      expect(byId.get("399")?.videoCodec).toBe("av1");
      // An HLS stream, whose size yt-dlp leaves out, is estimated from its
      // bitrate over the video's 420 s.
      expect(byId.get("270")).toMatchObject({ bitrate: 4_677_400, sizeApprox: 245_563_500 });
      expect(byId.get("270")?.size).toBeUndefined();
      // With no length to go by, it stays sizeless.
      const unknown = (yield* probed({ ...youtubeVideo, duration: null })).offer.formats;
      expect(unknown.find((f) => f.id === "270")?.sizeApprox).toBeUndefined();
      expect(byId.get("251-1")).toMatchObject({ audioCodec: "opus", sizeApprox: 9_200_377 });
      expect(byId.get("251-drc")?.drc).toBe(true);
      expect(byId.get("251")?.drc).toBeUndefined();
      expect(byId.get("137-sr")?.aiUpscaled).toBe(true);
      expect(byId.get("137")?.aiUpscaled).toBeUndefined();
      // The earliest expire among the fetchable formats' URLs (140's).
      expect(staleAt).toBe("2026-11-06T22:00:00Z");
    }),
  );

  it.effect(
    "keeps yt-dlp's order, the site's best last, and marks streamed copies, from a captured signed-in YouTube probe",
    () =>
      Effect.gen(function* () {
        const capture = JSON.parse(
          nodeFs.readFileSync(new URL("captured/youtube-signed-in.json", import.meta.url), "utf8"),
        ) as { stdout: ReadonlyArray<string> };
        const { offer } = yield* probed(JSON.parse(capture.stdout.join("\n")) as object);
        const pictures = offer.formats.filter((f) => f.carries.includes("picture"));
        // yt-dlp lists YouTube's 1080p HLS copy 96 below the direct 137.
        expect(pictures.map((f) => f.id).slice(-2)).toEqual(["96", "137"]);
        const byId = new Map(offer.formats.map((f) => [f.id, f]));
        for (const id of ["91", "93", "95", "96"]) expect(byId.get(id)?.segmented).toBe(true);
        for (const id of ["18", "137", "140"]) expect(byId.get(id)).not.toHaveProperty("segmented");
        // Nothing in it is premium, flawed, spatial, dubbed, described or 360°.
        for (const f of offer.formats)
          for (const k of ["enhancedBitrate", "flaw", "demoted", "spatialAudio"])
            expect(f).not.toHaveProperty(k);
        for (const p of offer.parts) {
          expect(p).not.toHaveProperty("aiDubbed");
          expect(p).not.toHaveProperty("audioDescription");
        }
        expect(offer).not.toHaveProperty("vr");
      }),
  );

  it.effect(
    "gives YouTube's streamed sound 233 and 234 the codec ffprobe found and their direct twin's bitrate, from a captured anonymous YouTube probe",
    () =>
      Effect.gen(function* () {
        const capture = JSON.parse(
          nodeFs.readFileSync(new URL("captured/youtube-anonymous.json", import.meta.url), "utf8"),
        ) as { stdout: ReadonlyArray<string> };
        const { offer } = yield* probed(JSON.parse(capture.stdout.join("\n")) as object);
        const byId = new Map(offer.formats.map((f) => [f.id, f]));
        // ffprobe: 233 is HE-AAC like 139, 234 AAC-LC like 140, each a little
        // below its twin's rate, so the twin's rate never ranks it above.
        expect(byId.get("233")).toMatchObject({ audioCodec: "aac", audioBitrate: 49927 });
        expect(byId.get("139")).toMatchObject({ audioCodec: "aac", audioBitrate: 49927 });
        expect(byId.get("234")).toMatchObject({ audioCodec: "aac", audioBitrate: 130609 });
        expect(byId.get("140")).toMatchObject({ audioCodec: "aac", audioBitrate: 130609 });
        // yt-dlp lists each streamed copy before its twin, the site's worse.
        const order = offer.formats.map((f) => f.id);
        expect(order.indexOf("233")).toBeLessThan(order.indexOf("139"));
        expect(order.indexOf("234")).toBeLessThan(order.indexOf("140"));
      }),
  );

  // Hand-written, modeled on how yt-dlp numbers YouTube's repeated ids
  // after its sort (`YoutubeDL.py`): the direct 139s of two dubs go by size
  // and rate, the streamed 233s, which have neither, by the manifest, so
  // `233-0` and `139-0` are different languages.
  it.effect(
    "gives each streamed sound 233 the bitrate of the direct 139 in its own language, never a DRC copy's, and no bitrate where that language has none",
    () =>
      Effect.gen(function* () {
        const sound = (id: string, rest: object) => ({
          format_id: id,
          ext: "mp4",
          vcodec: "none",
          url: `https://media.example.org/${id}`,
          ...rest,
        });
        const hls = { acodec: null, protocol: "m3u8_native" };
        const dash = (abr: number, language: string) => ({
          acodec: "mp4a.40.5",
          abr,
          tbr: abr,
          language,
          protocol: "https",
        });
        const { offer } = yield* probed({
          ...youtubeVideo,
          formats: [
            sound("233-0", { ...hls, language: "es" }),
            sound("233-1", { ...hls, language: "fr" }),
            sound("233-2", { ...hls, language: "de" }),
            sound("139-drc", dash(40, "es")),
            sound("139-0", dash(52, "fr")),
            sound("139-1", dash(48, "es")),
          ],
        });
        const byId = new Map(offer.formats.map((f) => [f.id, f]));
        expect(byId.get("233-0")).toMatchObject({ audioCodec: "aac", audioBitrate: 48000 });
        expect(byId.get("233-1")).toMatchObject({ audioCodec: "aac", audioBitrate: 52000 });
        expect(byId.get("233-2")?.audioCodec).toBe("aac");
        expect(byId.get("233-2")).not.toHaveProperty("audioBitrate");
      }),
  );

  // Hand-written rows, each modeled on what yt-dlp's YouTube extractor
  // writes for such a stream (its `format_note`, `preference` and
  // `language`), for the watermark on its TikTok extractor, and for the AI
  // dub on yt-dlp 2026.10.10's -J of an auto-dubbed YouTube video
  // (2026-10-20).
  it.effect(
    "labels premium, damaged, watermarked, spatial, AI-dubbed, described and 360° formats as the site notes them, demoting the flawed",
    () =>
      Effect.gen(function* () {
        const row = (id: string, rest: object) => ({
          format_id: id,
          ext: "mp4",
          acodec: "none",
          vcodec: "avc1.640028",
          height: 1080,
          url: `https://media.example.org/${id}.mp4`,
          protocol: "https",
          ...rest,
        });
        const sound = (id: string, rest: object) =>
          row(id, { vcodec: "none", acodec: "mp4a.40.2", height: undefined, ...rest });
        const { offer } = yield* probed({
          ...youtubeVideo,
          formats: [
            row("22", { format_note: "720p, DAMAGED", preference: -10 }),
            row("17", { format_note: "144p", preference: -2 }),
            row("wm", { format_note: "Download video, watermarked", preference: -2 }),
            row("nowm", { format_note: "Download video", preference: -1 }),
            row("616", { format_note: "1080p Premium", protocol: "m3u8_native" }),
            row("vr", { format_note: "1080p, equi" }),
            sound("spatial", { format_note: "medium, ambisonics_5_1", language: "en" }),
            sound("233-0", {
              format_note: "es-US - dubbed-auto",
              acodec: null,
              language: "es-US",
              protocol: "m3u8_native",
            }),
            sound("140-0", { format_note: "Spanish (US), medium", language: "es-US" }),
            sound("desc", { format_note: "low", language: "en-desc" }),
          ],
        });
        const byId = new Map(offer.formats.map((f) => [f.id, f]));
        expect(byId.get("22")).toMatchObject({ flaw: "damaged", demoted: 10 });
        // The 3GP stream is demoted with no flaw to show.
        expect(byId.get("17")).toMatchObject({ demoted: 2 });
        expect(byId.get("17")).not.toHaveProperty("flaw");
        // Watermarked ranks below the clean download, which TikTok marks −1.
        expect(byId.get("wm")).toMatchObject({ flaw: "watermarked", demoted: 2 });
        expect(byId.get("nowm")).toMatchObject({ demoted: 1 });
        expect(byId.get("616")).toMatchObject({ enhancedBitrate: true, segmented: true });
        expect(byId.get("spatial")?.spatialAudio).toBe(true);
        expect(byId.get("140-0")).not.toHaveProperty("spatialAudio");
        expect(offer.vr).toBe(true);
        // The dub is noted only on its streamed copy; the track carries it.
        expect(offer.parts.find((p) => p.id === "sound:es-us")).toMatchObject({ aiDubbed: true });
        // A described track keeps its own id; its language is the spoken one.
        expect(offer.parts.find((p) => p.id === "sound:en-desc")).toMatchObject({
          language: "en",
          audioDescription: true,
        });
        expect(offer.parts.find((p) => p.id === "sound:en")).not.toHaveProperty("aiDubbed");
      }),
  );

  it.effect(
    "offers uploaded subtitles and the spoken language's automatic captions, never a machine translation",
    () =>
      Effect.gen(function* () {
        const { offer } = yield* probed({
          ...youtubeVideo,
          // A live replay's chat, which yt-dlp lists as a subtitle.
          subtitles: {
            ...youtubeVideo.subtitles,
            live_chat: [
              {
                url: "https://www.youtube.com/watch?v=aBcDeFgHiJk",
                ext: "json",
                video_id: "aBcDeFgHiJk",
                protocol: "youtube_live_chat_replay",
              },
            ],
          },
        });
        expect(offer.parts.filter((p) => p.kind === "subtitle")).toEqual([
          {
            id: "subtitle:en",
            kind: "subtitle",
            language: "en",
            automatic: false,
            title: "English",
          },
          {
            id: "subtitle:en-x-np7-2puul7o",
            kind: "subtitle",
            language: "en",
            automatic: false,
            title: "English - SDH",
          },
          {
            id: "subtitle:de",
            kind: "subtitle",
            language: "de",
            automatic: false,
            title: "German",
          },
          // `en-orig` and its alias `en` are one track.
          {
            id: "subtitle:en-x-auto",
            kind: "subtitle",
            language: "en",
            automatic: true,
            title: "English (Original)",
          },
        ]);
        expect(
          offer.formats
            .filter((f) => f.carries[0]?.startsWith("subtitle"))
            .map((f) => [f.id, f.carries, f.container]),
        ).toEqual([
          ["sub:en:srv3", ["subtitle:en"], "srv3"],
          ["sub:en:vtt", ["subtitle:en"], "vtt"],
          ["sub:en-nP7-2PuUl7o:srv3", ["subtitle:en-x-np7-2puul7o"], "srv3"],
          ["sub:en-nP7-2PuUl7o:vtt", ["subtitle:en-x-np7-2puul7o"], "vtt"],
          ["sub:de:srv3", ["subtitle:de"], "srv3"],
          ["sub:de:vtt", ["subtitle:de"], "vtt"],
          ["auto:en-orig:srv3", ["subtitle:en-x-auto"], "srv3"],
          ["auto:en-orig:vtt", ["subtitle:en-x-auto"], "vtt"],
        ]);
        // A site whose captions name regions and scripts, with no `-orig`.
        const other = yield* probed({
          ...directMp4,
          subtitles: {
            "pt-BR": [{ ext: "vtt", url: "https://media.example.org/pt.vtt" }],
            // An underscore for the hyphen, as some extractors key them.
            en_US: [{ ext: "vtt", url: "https://media.example.org/en.vtt" }],
          },
          automatic_captions: {
            "zh-Hans": [{ ext: "vtt", url: "https://media.example.org/zh.vtt" }],
          },
        });
        expect(other.offer.parts.filter((p) => p.kind === "subtitle")).toEqual([
          { id: "subtitle:pt-br", kind: "subtitle", language: "pt-br", automatic: false },
          { id: "subtitle:en-us", kind: "subtitle", language: "en-us", automatic: false },
          { id: "subtitle:zh-hans-x-auto", kind: "subtitle", language: "zh-hans", automatic: true },
        ]);
        expect(other.offer.formats.map((f) => f.id)).toContain("sub:en_US:vtt");
        expect(other.offer.outputs).toEqual(["media", "subtitles"]);
      }),
  );

  it.effect(
    "offers the item's duration, chapters and thumbnails in ms, the best thumbnail last, each with its link",
    () =>
      Effect.gen(function* () {
        const { offer } = yield* probed(youtubeVideo);
        expect(offer.duration).toBe(420_000);
        expect(offer.chapters).toEqual([
          { start: 0, end: 45_000, title: "Intro" },
          { start: 45_000, end: 300_500, title: "Cutting" },
          { start: 300_500, end: 420_000, title: "Finishing" },
        ]);
        expect(offer.thumbnails).toEqual([
          { id: "0", ext: "jpg", url: "https://i.ytimg.com/vi/aBcDeFgHiJk/3.jpg" },
          { id: "1", ext: "webp", url: "https://i.ytimg.com/vi_webp/aBcDeFgHiJk/3.webp" },
          {
            id: "2",
            ext: "jpg",
            width: 168,
            height: 94,
            url: "https://i.ytimg.com/vi/aBcDeFgHiJk/hqdefault.jpg?sqp=-oaymwEbCKgBEF5IVfKriqkDDggBFQAAiEIYAXABwAEG&rs=AOn4CLDREDACTED",
          },
          {
            id: "3",
            ext: "webp",
            url: "https://i.ytimg.com/vi_webp/aBcDeFgHiJk/maxresdefault.webp",
          },
        ]);
        // A direct link has none of them, and offers only its media.
        const direct = yield* probed(directMp4, "https://media.example.org/clips/launch.mp4");
        expect(direct.offer).not.toHaveProperty("duration");
        expect(direct.offer).not.toHaveProperty("chapters");
        expect(direct.offer).not.toHaveProperty("thumbnails");
        expect(direct.offer.outputs).toEqual(["media"]);
      }),
  );

  it.effect(
    "says the site's own id for an item its link names by a slug, as a Bandcamp track's, and none for another site's",
    () =>
      Effect.gen(function* () {
        expect((yield* probed(bandcampTrack)).offer.siteId).toBe("2914735402");
        expect((yield* probed(broadcaster)).offer).not.toHaveProperty("siteId");
        // Each in its site's own form, Nebula's without the prefix a list
        // gives it (nebula.py), from a hand-written info of each extractor.
        for (const [extractor_key, id, siteId] of [
          ["Niconico", "sm9", "sm9"],
          [
            "Nebula",
            "video_episode:84ed544d-4afd-4723-8cd5-2b95261f0abf",
            "84ed544d-4afd-4723-8cd5-2b95261f0abf",
          ],
          [
            "LBRY",
            "0123456789abcdef0123456789abcdef01234567",
            "0123456789abcdef0123456789abcdef01234567",
          ],
          // An anime episode yt-dlp's Bilibili extractor hands off to its
          // anime one, which reports the episode's number: no BV id.
          ["BiliBiliBangumi", "288525", undefined],
        ] as const)
          expect(
            (yield* probed({ ...bandcampTrack, extractor: extractor_key, extractor_key, id })).offer
              .siteId,
          ).toBe(siteId);
        // An Odysee livestream reports its channel's claim id (lbry.py).
        const channel = "0123456789abcdef0123456789abcdef01234567";
        expect(
          (yield* probed({
            ...bandcampTrack,
            extractor: "lbry",
            extractor_key: "LBRY",
            id: channel,
            channel_id: channel,
          })).offer,
        ).not.toHaveProperty("siteId");
        // An id yt-dlp made up for a row that gave none (its slug) is no id
        // of Bandcamp's.
        expect((yield* probed({ ...bandcampTrack, id: "first-light" })).offer).not.toHaveProperty(
          "siteId",
        );
      }),
  );

  it.effect("maps a music track's number, a show's episode and nothing outside the catalog", () =>
    Effect.gen(function* () {
      const track = yield* probed(bandcampTrack);
      expect(track.offer.catalog).toEqual({
        title: "Fixture Artist - First Light",
        uploader: "Fixture Artist",
        date: "2024-03-15",
        artist: "Fixture Artist",
        album: "Morning Records",
        track: 3,
        year: 2024,
      });
      const episode = yield* probed({ ...broadcaster, release_year: 2025, categories: ["Craft"] });
      expect(episode.offer.catalog).toEqual({
        title: "Episode 42",
        show: "Workshop",
        season: 3,
        episode: 42,
        year: 2025,
        category: "Craft",
      });
    }),
  );

  it.effect("keeps the info with every cookie stripped and its yt-dlp version", () =>
    Effect.gen(function* () {
      const { data } = yield* probed(youtubeVideo);
      const text = JSON.stringify(data);
      expect(text).not.toContain("VISITOR_INFO1_LIVE");
      expect(text).not.toMatch(/"cookies"|"Cookie"/);
      const d = data as {
        formats: Array<{ format_id: string; http_headers?: object; url?: string }>;
      };
      expect(d.formats.find((f) => f.format_id === "337")?.http_headers).toEqual(
        youtubeVideo.formats[0]?.http_headers,
      );
      expect(d.formats.find((f) => f.format_id === "140")?.url).toBe(youtubeVideo.formats[2]?.url);
      expect((data as { _version: unknown })._version).toEqual(youtubeVideo._version);
      // Dumps that carry no version get the one of the yt-dlp that ran.
      expect(keptData({ id: "x" }, "2026.10.26")).toEqual({
        id: "x",
        _version: { version: "2026.10.26" },
      });
    }),
  );

  it.effect("offers on a proxy route only the formats yt-dlp fetches through that proxy", () =>
    Effect.gen(function* () {
      const ids = (route: Route) =>
        probeWith({ stdout: [JSON.stringify(broadcaster)] }, { route }).pipe(
          Effect.map(({ result }) =>
            result._tag === "Success" && result.value._tag === "probed"
              ? result.value.probed.offer.formats.map((f) => f.id)
              : result,
          ),
        );
      expect(yield* ids(direct)).toEqual(["http-480", "hls-1080", "hls-720", "rtmp-720"]);
      // RTMP never goes through an HTTP or SOCKS proxy; on SOCKS, HLS is
      // still offered because the fetch forces yt-dlp's own HLS downloader.
      expect(yield* ids({ _tag: "proxy", url: "http://127.0.0.1:8080" })).toEqual([
        "http-480",
        "hls-1080",
        "hls-720",
      ]);
      expect(yield* ids({ _tag: "proxy", url: "socks5h://127.0.0.1:1080" })).toEqual([
        "http-480",
        "hls-1080",
        "hls-720",
      ]);
    }),
  );

  it.effect(
    "keeps no credential header and reads CloudFront's, Akamai's and Instagram's expiry",
    () =>
      Effect.gen(function* () {
        const { data, staleAt } = yield* probed(broadcaster);
        const text = JSON.stringify(data);
        expect(text).not.toMatch(/Authorization|X-Auth-Token|Bearer|tok-REDACTED/);
        expect((data as { http_headers: unknown }).http_headers).toEqual({
          "User-Agent": "Mozilla/5.0",
          Referer: "https://tv.example.net/",
        });
        // Akamai's exp= (14:00) is earlier than CloudFront's Expires (22:00).
        expect(staleAt).toBe("2026-11-06T14:00:00Z");
        const cloudFrontOnly = yield* probed({
          ...broadcaster,
          formats: broadcaster.formats.slice(0, 1),
        });
        expect(cloudFrontOnly.staleAt).toBe("2026-11-06T22:00:00Z");
        // Bug: Instagram's media links carry their expiry as `oe=`, in hex
        // seconds, which went unread.  Hand-written, shaped as its CDN's links.
        const instagram = yield* probed({
          ...broadcaster,
          formats: [
            ...broadcaster.formats.slice(0, 1),
            {
              ...broadcaster.formats[0]!,
              format_id: "ig",
              url: "https://scontent.cdninstagram.com/o1/v/t2/f2/m86/x.mp4?efg=e30&_nc_ht=scontent.cdninstagram.com&oh=00_AYB&oe=6AEDA520&_nc_sid=8b3546",
            },
          ],
        });
        expect(instagram.staleAt).toBe("2026-11-06T10:00:00Z");
      }),
  );

  it.effect(
    "maps a direct MP4 link, whose one format names no codecs, to a picture and a sound",
    () =>
      Effect.gen(function* () {
        const { offer, data, staleAt } = yield* probed(
          directMp4,
          "https://media.example.org/clips/launch.mp4",
        );
        expect(offer.link).toBe("https://media.example.org/clips/launch.mp4");
        expect(offer.catalog).toEqual({ title: "launch", date: "2026-11-01" });
        expect(offer.parts).toEqual([
          { id: "picture", kind: "picture" },
          { id: "sound:und", kind: "sound" },
        ]);
        expect(offer.formats).toEqual([
          { id: "mp4", carries: ["picture", "sound:und"], container: "mp4", noPart: "no_index" },
        ]);
        expect(staleAt).toBeUndefined();
        expect((data as { _version: unknown })._version).toEqual({ version: "2026.10.26" });
      }),
  );

  it.effect(
    "a list's link probed with no walk gives the list's own offer, nothing probed or listed, and a channel's root linked as a walk links it",
    () =>
      Effect.gen(function* () {
        const { commands, layer } = playback([
          { stdout: [JSON.stringify(playlist)] },
          { stdout: [JSON.stringify(channelRoot)] },
        ]);
        const reported: Array<string> = [];
        const report: ProbeReport = {
          ...recording().report,
          list: () => Effect.sync(() => void reported.push("list")),
          entries: () => Effect.sync(() => (reported.push("entries"), "more" as const)),
        };
        const probeOf = (link: string) =>
          Effect.gen(function* () {
            const inst = yield* ytdlp.open({ identity: { _tag: "anonymous" }, route: direct });
            return yield* inst.probe({ link, run: runOf(), report });
          }).pipe(Effect.provide(layer));
        const list = yield* probeOf("https://www.youtube.com/playlist?list=PLxyz");
        expect(list).toEqual({
          _tag: "probed",
          probed: {
            offer: {
              link: "https://www.youtube.com/playlist?list=PLxyz",
              catalog: { title: "Shop builds", uploader: "Fixture Woodworks" },
              parts: [],
              formats: [],
              outputs: [],
              list: {
                link: "https://www.youtube.com/playlist?list=PLxyz",
                kind: "playlist",
                newestFirst: false,
                total: 4,
                title: "Shop builds",
                catalog: { title: "Shop builds", uploader: "Fixture Woodworks" },
              },
            },
            data: expect.anything(),
          },
          appliedAtSite: [],
        });
        // Flat, so yt-dlp probes no entry, and with none requested, so it
        // pages through none: the list's own fields alone.
        const args = commands[0]?.args;
        expect(args).toEqual(expect.arrayContaining(["--flat-playlist", "-J"]));
        expect(flag(args, "--playlist-items")).toEqual(["0"]);
        // A channel's root is linked by its id, as a walk of it is.
        const root = yield* probeOf("https://www.youtube.com/@fixturewood");
        expect(root).toMatchObject({
          probed: {
            offer: {
              link: "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA",
              list: {
                link: "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA",
                kind: "channel",
              },
            },
          },
        });
        expect(reported).toEqual([]);
      }),
  );

  it.effect(
    "given an own id, a list's link answers that entry alone, extracting no other whole unless its place moved, a video's whatever its id, and a list without it is gone, naming the ids it held",
    () =>
      Effect.gen(function* () {
        const link = "https://x.com/jo/status/11";
        // A post's videos come whole in the flat pass: one run.
        const two = yield* probeWith(
          { stdout: [JSON.stringify(xPostVideos)] },
          { link, own: "1850000000000000002" },
        );
        expect(two.result).toMatchObject({
          _tag: "Success",
          value: { probed: { offer: { catalog: { title: "jo - a pier #2" } } } },
        });
        expect(two.commands).toHaveLength(1);
        expect(two.commands[0]?.args).toContain("--flat-playlist");
        // A feed's entries come flat, as links: the one asked for is then
        // extracted alone, by its place.  Hand-written, modeled on yt-dlp
        // 2026.10.26's flat `-J` of a playlist: each entry a `url` result
        // carrying the `playlist_index` its processing adds
        // (YoutubeDL.__process_playlist).
        const flat = {
          ...xPostVideos,
          entries: xPostVideos.entries.map((e, i) => ({
            _type: "url",
            id: e.id,
            url: `https://x.com/jo/status/11/video/${i + 1}`,
            playlist_index: i + 1,
          })),
        };
        const alone = { ...xPostVideos, entries: [xPostVideos.entries[1]] };
        const feed = yield* probeWith(
          [{ stdout: [JSON.stringify(flat)] }, { stdout: [JSON.stringify(alone)] }],
          { link, own: "1850000000000000002" },
        );
        expect(feed.result).toMatchObject({
          _tag: "Success",
          value: { probed: { offer: { catalog: { title: "jo - a pier #2" } } } },
        });
        expect(feed.commands[1]?.args).not.toContain("--flat-playlist");
        expect(flag(feed.commands[1]?.args, "--playlist-items")).toEqual(["2"]);
        // A feed that changed between the passes holds another entry there:
        // the whole list is asked before the item counts as gone.
        const moved = yield* probeWith(
          [
            { stdout: [JSON.stringify(flat)] },
            { stdout: [JSON.stringify({ ...xPostVideos, entries: [xPostVideos.entries[0]] })] },
            { stdout: [JSON.stringify(xPostVideos)] },
          ],
          { link, own: "1850000000000000002" },
        );
        expect(moved.result).toMatchObject({
          _tag: "Success",
          value: { probed: { offer: { catalog: { title: "jo - a pier #2" } } } },
        });
        expect(flag(moved.commands[2]?.args, "--playlist-items")).toEqual([]);
        // One video is answered as itself, as Reddit's under its own id.
        const one = yield* probeWith(
          { stdout: [JSON.stringify(xPostVideo)] },
          { link, own: "1ab" },
        );
        expect(one.result).toMatchObject({
          _tag: "Success",
          value: { probed: { offer: { catalog: { title: "jo - a pier" } } } },
        });
        const none = yield* probeWith(
          { stdout: [JSON.stringify(xPostVideos)] },
          { link, own: "1850000000000000099" },
        );
        const gone = errorOf(none.result) as { _tag: string; raw?: string };
        expect(gone._tag).toBe("gone");
        for (const id of ["1850000000000000099", "1850000000000000001", "1850000000000000002"])
          expect(gone.raw).toContain(id);
      }),
  );

  // yt-dlp 2026.10.26 answers an Instagram post with images and videos as
  // a list of every file, and its flat pass exits 1, naming each image "No
  // video formats found!", unless told to ignore a missing format (engine-
  // gallerydl's test/captured/instagram-carousel-ytdlp.json, with both
  // runs).
  it.effect(
    "given an own id, a post's video is answered though the post's images have no formats, while an asked image, or a link's one item with none, fails with yt-dlp's own error",
    () =>
      Effect.gen(function* () {
        const link = "https://www.instagram.com/p/CuZLd-iMknW/";
        const capture = JSON.parse(
          nodeFs.readFileSync(
            path.join(
              import.meta.dirname,
              "../../engine-gallerydl/test/captured/instagram-carousel-ytdlp.json",
            ),
            "utf8",
          ),
        ) as {
          readonly stdout: ReadonlyArray<string>;
          readonly stderr: ReadonlyArray<string>;
          readonly without_flag: { readonly stderr: ReadonlyArray<string> };
        };
        const flat = { stdout: capture.stdout, stderr: capture.stderr };
        const video = yield* probeWith(flat, { link, own: "CuZLd-ha-xv" });
        expect(video.commands).toHaveLength(1);
        expect(video.commands[0]?.args).toContain("--ignore-no-formats-error");
        const answered = yield* video.result;
        if (answered._tag !== "probed") return expect.unreachable(answered._tag);
        const { offer, data } = answered.probed;
        expect(offer.link).toBe(link);
        expect((data as { id?: unknown }).id).toBe("CuZLd-ha-xv");
        const captured = (
          JSON.parse(capture.stdout[0]!) as {
            entries: ReadonlyArray<{ id: string; formats: ReadonlyArray<{ height?: number }> }>;
          }
        ).entries.find((e) => e.id === "CuZLd-ha-xv")!;
        expect(Math.max(...offer.formats.map((f) => f.height ?? 0))).toBe(
          Math.max(...captured.formats.map((f) => f.height ?? 0)),
        );
        // The image is asked alone without leave to have no formats, so
        // yt-dlp says why it has none.
        const noFormats = capture.without_flag.stderr.find((l) => l.includes(" CuZLd-hPiWm: "))!;
        const image = yield* probeWith([flat, { stderr: [noFormats], exit: 1 }], {
          link,
          own: "CuZLd-hPiWm",
        });
        expect(errorOf(image.result)).toMatchObject({ code: "yt_dlp_error", raw: noFormats });
        expect(flag(image.commands[1]?.args, "--playlist-items")).toEqual(["1"]);
        expect(image.commands[1]?.args).not.toContain("--ignore-no-formats-error");
        // One item, as a link to one video answers, with no formats either.
        // Hand-written, modeled on the capture's image entries.
        const lone = { id: "CuZLd-hPiWm", webpage_url: link, extractor: "Instagram", formats: [] };
        const one = yield* probeWith(
          [{ stdout: [JSON.stringify(lone)] }, { stderr: [noFormats], exit: 1 }],
          { link, own: "CuZLd-hPiWm" },
        );
        expect(errorOf(one.result)).toMatchObject({ code: "yt_dlp_error" });
        expect(one.commands[1]?.args).not.toContain("--ignore-no-formats-error");
      }),
  );

  // yt-dlp skipped a client's https formats YouTube served without a URL,
  // only by SABR, its own streaming protocol: with nothing else served, the
  // item has no media and the probe fails saying so, which a later session
  // may not meet (yt-dlp issue 12482).
  it.effect(
    "given an own id, an item whose formats YouTube streamed only by SABR fails saying so in one run, a failure a person can retry",
    () =>
      Effect.gen(function* () {
        const storyboards = JSON.stringify({
          ...youtubeVideo,
          formats: [{ format_id: "sb0", ext: "mhtml", vcodec: "none", acodec: "none" }],
        });
        // The captured line keeps its own video's id: a single item's
        // warnings are read whatever id they name, as a list entry's aren't.
        const sabr = yield* probeWith(
          { stdout: [storyboards], stderr: [sabrSkippedLine] },
          { link: ytLink, own: "aBcDeFgHiJk" },
        );
        expect(errorOf(sabr.result)).toMatchObject({
          code: "streamed_only",
          class: { _tag: "final" },
        });
        expect(sabr.commands).toHaveLength(1);
      }),
  );

  // yt-dlp turns the reason YouTube gives for serving no formats into a
  // warning under `--ignore-no-formats-error` (`raise_no_formats(reason,
  // expected=True)`, which then calls `report_warning(msg, video_id)`), so
  // the run exits 0 with the item and no formats.  It first warns each
  // player client that failed (`_video.py`, `report_warning(e)`) and goes on
  // to the next, and adds storyboards after its check for formats.  The
  // warnings are hand-written, modeled on yt-dlp 2026.10.26's text for them.
  it.effect(
    "given an own id, an item that gets no media for a reason the table knows fails with it in one run, whatever clients failed before; a premiere with when it starts",
    () =>
      Effect.gen(function* () {
        const storyboards = JSON.stringify({
          ...youtubeVideo,
          formats: [{ format_id: "sb0", ext: "mhtml", vcodec: "none", acodec: "none" }],
        });
        const clientFailed =
          "WARNING: [youtube] aBcDeFgHiJk: Unable to download API page: HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)";
        const bot = yield* probeWith(
          {
            stdout: [storyboards],
            stderr: [
              clientFailed,
              "WARNING: [youtube] aBcDeFgHiJk: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies",
              "WARNING: No video formats found!",
            ],
          },
          { link: ytLink, own: "aBcDeFgHiJk" },
        );
        expect(errorOf(bot.result)).toMatchObject({
          code: "bot_check",
          class: { _tag: "downloader", why: "turned_away" },
        });
        expect(bot.commands).toHaveLength(1);
        // A client rate-limited, with no reason after it: the rate limit.
        const limited = yield* probeWith(
          { stdout: [storyboards], stderr: [clientFailed] },
          { link: ytLink, own: "aBcDeFgHiJk" },
        );
        expect(errorOf(limited.result)).toMatchObject({
          code: "rate_limited",
          class: { _tag: "cooldown" },
        });
        expect(limited.commands).toHaveLength(1);
        // A reason the table doesn't know, after a client that failed: the
        // second run, without the flag, says what it is.
        const unknown = yield* probeWith(
          [
            {
              stdout: [storyboards],
              stderr: [clientFailed, "WARNING: [youtube] aBcDeFgHiJk: Something new"],
            },
            { stderr: ["ERROR: [youtube] aBcDeFgHiJk: Something new"], exit: 1 },
          ],
          { link: ytLink, own: "aBcDeFgHiJk" },
        );
        expect(errorOf(unknown.result)).toMatchObject({ code: "yt_dlp_error" });
        expect(unknown.commands[1]?.args).not.toContain("--ignore-no-formats-error");
        const premiere = yield* probeWith(
          {
            stdout: [
              JSON.stringify({
                ...youtubeVideo,
                formats: [],
                live_status: "is_upcoming",
                release_timestamp: 1_794_009_600,
              }),
            ],
            stderr: ["WARNING: [youtube] aBcDeFgHiJk: Premieres in 2 days"],
          },
          { link: ytLink, own: "aBcDeFgHiJk" },
        );
        expect(errorOf(premiere.result)).toMatchObject({
          code: "upcoming",
          class: { _tag: "not_yet", at: "2026-11-07T00:00:00Z" },
        });
        expect(premiere.commands).toHaveLength(1);
      }),
  );

  // Instagram's extractor asks its graphql API for a post's data and goes
  // on without it when the request fails (`fatal=False`), so the 4xx it
  // warns says nothing about the item.  Hand-written: the warning modeled on
  // yt-dlp's `HTTPError` text for an API's data, the item on
  // engine-gallerydl's test/captured/instagram-carousel-ytdlp.json, whose
  // run without the flag gives the error.
  it.effect(
    "given an own id, an item that gets no media is never failed by a request's 4xx yt-dlp went on without",
    () =>
      Effect.gen(function* () {
        const link = "https://www.instagram.com/p/CuZLd-hPiWm/";
        const lone = { id: "CuZLd-hPiWm", webpage_url: link, extractor: "Instagram", formats: [] };
        const noFormats =
          "ERROR: [Instagram] CuZLd-hPiWm: No video formats found!; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U";
        for (const status of ["401: Unauthorized", "404: Not Found"]) {
          const graphql = `WARNING: [Instagram] CuZLd-hPiWm: Unable to download JSON metadata: HTTP Error ${status} (caused by <HTTPError ${status}>)`;
          const probe = yield* probeWith(
            [
              { stdout: [JSON.stringify(lone)], stderr: [graphql] },
              { stderr: [noFormats], exit: 1 },
            ],
            { link, own: "CuZLd-hPiWm" },
          );
          expect(errorOf(probe.result)).toMatchObject({ code: "yt_dlp_error", raw: noFormats });
          expect(probe.commands).toHaveLength(2);
        }
      }),
  );

  it.effect("fails a live stream and a premiere with what this release can't download yet", () =>
    Effect.gen(function* () {
      const live = yield* probeError({
        stdout: [JSON.stringify({ ...youtubeVideo, live_status: "is_live", is_live: true })],
      });
      expect(live).toMatchObject({ code: "live_not_supported_yet", class: { _tag: "final" } });
      const premiere = yield* probeError({
        stdout: [
          JSON.stringify({
            ...youtubeVideo,
            live_status: "is_upcoming",
            release_timestamp: 1_794_009_600,
          }),
        ],
      });
      expect(premiere).toMatchObject({ class: { _tag: "not_yet", at: "2026-11-07T00:00:00Z" } });
    }),
  );

  it.effect("reads a failed run's ERROR line through the table", () =>
    Effect.gen(function* () {
      const error = yield* probeError({
        stderr: [
          "WARNING: [youtube] aBcDeFgHiJk: Some web client https formats have been skipped",
          "ERROR: [youtube] aBcDeFgHiJk: Video unavailable. This video has been removed by the uploader",
        ],
        exit: 1,
      });
      expect(error).toEqual({ _tag: "gone" });
      const garbled = yield* probeError({ stdout: ["{not json"] });
      expect(garbled).toMatchObject({
        code: "bad_output",
        class: { _tag: "downloader", why: "unreadable" },
      });
    }),
  );

  // Hand-written, modeled on yt-dlp's verbose output for a Reddit gallery
  // post read signed in, which went round between the generic extractor
  // and Reddit's for about 270 requests.
  it.effect(
    "reports a running count of the requests its verbose run notes, yt-dlp's own lines left out",
    () =>
      Effect.gen(function* () {
        const loop = [
          "[generic] hrrh23: Downloading webpage",
          "[Reddit] hrrh23: Downloading JSON metadata",
        ];
        const { requests } = yield* probeWith(
          {
            stdout: [JSON.stringify(youtubeVideo)],
            stderr: [
              "[debug] Command-line config: ['-v', '-J']",
              "[Reddit] Extracting URL: https://www.reddit.com/r/pics/comments/hrrh23/",
              ...loop,
              "[generic] Extracting URL: https://www.reddit.com/gallery/hrrh23",
              ...loop,
              ...loop,
              "[info] hrrh23: Downloading 1 format(s): 0",
              "[download] Downloading playlist: hrrh23",
            ],
          },
          { link: "https://www.reddit.com/r/pics/comments/hrrh23/" },
        );
        expect(requests).toEqual([1, 2, 3, 4, 5, 6]);
      }),
  );

  it.effect("leaves the link a verbose run names out of an unknown error's raw", () =>
    Effect.gen(function* () {
      const error = yield* probeError({
        stderr: [
          "[generic] Extracting URL: https://example.com/watch/1?key=s3cret",
          "[generic] 1: Downloading webpage",
          "ERROR: [generic] 1: something new went wrong",
        ],
        exit: 1,
      });
      expect(JSON.stringify(error)).not.toContain("s3cret");
      expect(error).toMatchObject({ code: "yt_dlp_error" });
    }),
  );

  it.effect(
    "retries at most once in a probe, since Sites backs off itself; a fetch keeps yt-dlp's own retries",
    () =>
      Effect.gen(function* () {
        const { commands } = yield* probeWith({ stdout: [JSON.stringify(youtubeVideo)] });
        const args = commands[0]?.args;
        expect(flag(args, "--retries")).toEqual(["1"]);
        expect(flag(args, "--extractor-retries")).toEqual(["1"]);
        expect(flag(args, "--socket-timeout")).toEqual(["30"]);
        const fetched = yield* fetchWith(yield* tempFolder, { stdout: [] }, [
          { format: "18", parts: ["picture", "sound"] },
        ]);
        for (const c of fetched.commands)
          for (const name of ["--retries", "--extractor-retries", "--socket-timeout"])
            expect(flag(c.args, name), name).toEqual([]);
      }),
  );
});

// ---- Fetch.

const tempFolder = Effect.sync(() => temp("ytdlp"));

// Node's file system with the calls `change` returns in place of its own.
const fsWith = (change: (fs: FileSystem.FileSystem) => Partial<FileSystem.FileSystem>) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return { ...fs, ...change(fs) };
    }),
  ).pipe(Layer.provide(NodeFileSystem.layer));

// A write of text `tears` matches stops halfway, as a crash mid-write
// leaves it: half the text on disk, and nothing after runs.
const tearing =
  (tears: (text: string) => boolean) =>
  (fs: FileSystem.FileSystem): Partial<FileSystem.FileSystem> => ({
    writeFileString: (file, text, options) =>
      tears(text)
        ? Effect.andThen(
            Effect.sync(() => nodeFs.writeFileSync(file, text.slice(0, text.length >> 1))),
            Effect.interrupt,
          )
        : fs.writeFileString(file, text, options),
  });

const fetchWith = (
  folder: string,
  script: Script | ReadonlyArray<Script>,
  picks: ReadonlyArray<Pick | ThumbnailPick>,
  opts: {
    readonly connections?: number;
    readonly range?: Range;
    readonly route?: Route;
    readonly info?: object;
    readonly ytdlp?: ToolRef;
    readonly ffmpeg?: ToolRef;
    readonly fs?: (fs: FileSystem.FileSystem) => Partial<FileSystem.FileSystem>;
  } = {},
) => {
  const { commands, layer } = playback(script);
  const { progress, strategies, report } = recording();
  const base = runOf(500_000, opts.connections);
  const run: Run = {
    ...base,
    tools: { ...base.tools, "yt-dlp": opts.ytdlp ?? ytdlpRef, ffmpeg: opts.ffmpeg ?? ffmpegRef },
  };
  return Effect.gen(function* () {
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: opts.route ?? { _tag: "proxy", url: "http://127.0.0.1:8080" },
    });
    const data = keptData(
      (opts.info ?? youtubeVideo) as unknown as { [k: string]: Json },
      "2026.10.26",
    );
    const result = yield* Effect.exit(
      inst.fetch({
        data,
        picks,
        folder,
        ...(opts.range === undefined ? {} : { range: opts.range }),
        run,
        ending: Effect.never,
        report,
      }),
    );
    return { result, commands, progress, strategies };
  }).pipe(
    Effect.provide(opts.fs === undefined ? Layer.empty : fsWith(opts.fs)),
    Effect.provide(layer),
  );
};

describe("fetch", () => {
  it.effect(
    "reports the player clients that served the picked YouTube formats, by the short names -v puts at the end of their notes, from a captured verbose probe",
    () =>
      Effect.gen(function* () {
        const capture = JSON.parse(
          nodeFs.readFileSync(new URL("captured/youtube-verbose.json", import.meta.url), "utf8"),
        ) as { stdout: string };
        const info = JSON.parse(capture.stdout) as object;
        const folder = yield* tempFolder;
        const reported = (...ids: ReadonlyArray<string>) =>
          fetchWith(
            folder,
            { stdout: [] },
            ids.map((format) => ({ format, parts: ["picture"] })),
            {
              info,
            },
          ).pipe(Effect.map((r) => r.strategies));
        // The ones yt-dlp picked, both from the TV client.
        expect(yield* reported("395", "251")).toEqual(["TV-S"]);
        // One format from the visionOS client's streams, one from the TV's, a DRC track among them.
        expect(yield* reported("233", "395", "251-drc")).toEqual(["VISI, TV-S"]);
        // A damaged format's note ends with DAMAGED when the probe wasn't verbose: no client.
        const damaged = JSON.parse(
          JSON.stringify(info).replaceAll(
            '"format_note":"240p, TV-S"',
            '"format_note":"240p, DAMAGED"',
          ),
        ) as object;
        expect(
          (yield* fetchWith(folder, { stdout: [] }, [{ format: "395", parts: ["picture"] }], {
            info: damaged,
          })).strategies,
        ).toEqual([]);
        // Nothing to say where the note names no client, as one from a probe that wasn't verbose.
        const quiet = JSON.parse(JSON.stringify(info).replace(/, (?:TV-S|VISI)"/g, '"')) as object;
        expect(
          (yield* fetchWith(folder, { stdout: [] }, [{ format: "395", parts: ["picture"] }], {
            info: quiet,
          })).strategies,
        ).toEqual([]);
      }),
  );

  it.effect(
    "loads the kept info, fetches each picked format once and reports the whole fetch's progress",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const prog = (json: object, id: string) =>
          `ARXPROG ${JSON.stringify(json).replace(/,/g, ", ").replace(/:/g, ": ")} "${id}"`;
        const { result, commands, progress } = yield* fetchWith(
          folder,
          {
            stdout: [
              prog(
                {
                  status: "downloading",
                  downloaded_bytes: 1_048_576,
                  total_bytes: 52_000_000,
                  speed: 2_000_000.5,
                  eta: 25,
                },
                "137",
              ),
              prog(
                {
                  status: "finished",
                  downloaded_bytes: 52_000_000,
                  total_bytes: 52_000_000,
                  speed: 1_950_000.1,
                },
                "137",
              ),
              `ARXFILE "137" ${JSON.stringify(`${folder}/137.mp4`)}`,
              prog(
                {
                  status: "downloading",
                  downloaded_bytes: 1_700_000,
                  total_bytes_estimate: 3_500_000.0,
                  speed: 900_000,
                  eta: 2,
                  fragment_index: 2,
                  fragment_count: 4,
                },
                "140",
              ),
              prog(
                { status: "finished", downloaded_bytes: 3_400_000, total_bytes: 3_400_000 },
                "140",
              ),
              `ARXFILE "140" ${JSON.stringify(`${folder}/140.m4a`)}`,
            ],
            stderr: ["WARNING: [youtube] aBcDeFgHiJk: Some formats may be missing"],
          },
          [
            { format: "137", parts: ["picture"] },
            { format: "140", parts: ["sound:en"] },
            { format: "140", parts: ["sound:en"] },
          ],
        );
        expect(result).toMatchObject({
          _tag: "Success",
          value: [
            { format: "137", parts: ["picture"], path: `${folder}/137.mp4` },
            { format: "140", parts: ["sound:en"], path: `${folder}/140.m4a` },
          ],
        });
        expect(commands.map((c) => [c.tool, c.cwd, c.env])).toEqual([
          [ytdlpRef, folder, { ELECTRON_RUN_AS_NODE: "1", PYTHONUTF8: "1" }],
        ]);
        const args = commands[0]?.args;
        expect(flag(args, "--proxy")).toEqual(["http://127.0.0.1:8080"]);
        // The kept info, so the site isn't asked again.
        expect(flag(args, "--load-info-json")).toEqual([`${folder}/info.json`]);
        expect(flag(args, "-f")).toEqual(['b*[format_id="137"],b*[format_id="140"]']);
        expect(flag(args, "-o")[0]?.startsWith(`${folder}/`)).toBe(true);
        expect(flag(args, "--limit-rate")).toEqual(["500000"]);
        // A file a fragment is missing from fails, rather than lands with a hole.
        expect(args).toEqual(
          expect.arrayContaining(["--abort-on-unavailable-fragments", "--no-mtime"]),
        );
        expect(progress).toEqual([
          { done: 1_048_576, total: 55_400_000, unit: "bytes", rate: 2_000_000.5 },
          { done: 52_000_000, total: 55_400_000, unit: "bytes" },
          // yt-dlp's estimate from the fragments so far gives way to the
          // size the site gave, so the total holds still.
          { done: 53_700_000, total: 55_400_000, unit: "bytes", rate: 900_000 },
          { done: 55_400_000, total: 55_400_000, unit: "bytes" },
        ]);
        const written = JSON.parse(
          yield* Effect.promise(() => fsp.readFile(`${folder}/info.json`, "utf8")),
        );
        expect(written.id).toBe("aBcDeFgHiJk");
        expect(JSON.stringify(written)).not.toContain("VISITOR_INFO1_LIVE");
      }),
  );

  // An HLS stream yt-dlp gives no size counts at its bitrate over
  // the video's 420 s until its exact size arrives, so the total is known
  // from the first line and holds still while yt-dlp's own count moves.
  it.effect(
    "counts a format with no size from yt-dlp at its bitrate's estimate in the whole fetch's total, which says it holds one and holds it still until yt-dlp gives the size",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const { progress } = yield* fetchWith(
          folder,
          {
            stdout: [
              `ARXPROG {"status": "downloading", "downloaded_bytes": 1000, "total_bytes": 3400000} "140"`,
              `ARXPROG {"status": "downloading", "downloaded_bytes": 50000000, "total_bytes_estimate": 240000000.0} "270"`,
              `ARXPROG {"status": "finished", "downloaded_bytes": 241000000, "total_bytes": 241000000} "270"`,
            ],
          },
          [
            { format: "140", parts: ["sound:en"] },
            { format: "270", parts: ["picture"] },
          ],
        );
        expect(progress).toEqual([
          { done: 1000, total: 3_400_000 + 245_563_500, unit: "bytes", estimated: true },
          { done: 50_001_000, total: 3_400_000 + 245_563_500, unit: "bytes", estimated: true },
          { done: 241_001_000, total: 3_400_000 + 241_000_000, unit: "bytes" },
        ]);
      }),
  );

  it.effect(
    "fetches a muxed format picked for two parts once, selects a selector word by its id and passes the connections",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const { result, commands } = yield* fetchWith(
          folder,
          { stdout: [`ARXFILE "18" ${JSON.stringify(`${folder}/18.mp4`)}`] },
          [
            { format: "18", parts: ["picture"] },
            { format: "18", parts: ["sound:en"] },
          ],
          { connections: 4 },
        );
        expect(result).toMatchObject({
          _tag: "Success",
          value: [{ format: "18", parts: ["picture", "sound:en"], path: `${folder}/18.mp4` }],
        });
        expect(flag(commands[0]?.args, "-f")).toEqual(['b*[format_id="18"]']);
        expect(flag(commands[0]?.args, "--concurrent-fragments")).toEqual(["4"]);
      }),
  );

  it.effect("fetches a file whole again when it changed at its site since its download began", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const file = `${folder}/137.mp4`;
      // Each run transfers the file as the site serves it at `total`
      // bytes, then a fixup rewrites it to another size.
      const run = (...totals: ReadonlyArray<number>): Script => ({
        stdout: [
          ...totals.map(
            (t) =>
              `ARXPROG {"status": "downloading", "downloaded_bytes": ${t}, "total_bytes": ${t}} "137"`,
          ),
          `ARXPROG {"status": "finished", "downloaded_bytes": 1, "total_bytes": 1} "137"`,
          `ARXFILE "137" ${JSON.stringify(file)}`,
        ],
        sized: [[file, 1]],
      });
      // A first run met the file at 1000 bytes; the site now serves 1500,
      // which the resume appended to what it had.
      yield* Effect.promise(() => fsp.writeFile(`${folder}/sizes.json`, '{"137":1000}'));
      let stitchedLeft: boolean | undefined;
      const { result } = yield* fetchWith(
        folder,
        [run(1500), { ...run(1500), started: () => (stitchedLeft = nodeFs.existsSync(file)) }],
        [{ format: "137", parts: ["picture"] }],
      );
      expect(result).toMatchObject({ _tag: "Success", value: [{ format: "137", path: file }] });
      // The second run starts with none of the stitched file to resume.
      expect(stitchedLeft).toBe(false);
      // A whole file's size goes with its download, so fetching it whole
      // once more, as Retry does, never compares it with an old one.
      expect(nodeFs.existsSync(`${folder}/sizes.json`)).toBe(false);
      // A file that changes again while it is fetched whole is tried later.
      yield* Effect.promise(() => fsp.writeFile(`${folder}/sizes.json`, '{"137":1500}'));
      const again = yield* fetchWith(
        folder,
        [run(1600), run(1800, 1900)],
        [{ format: "137", parts: ["picture"] }],
      );
      expect(errorOf(again.result)).toMatchObject({
        code: "changed_at_site",
        class: { _tag: "backoff" },
        params: { formats: ["137"] },
      });
    }),
  );

  // Bug: a run stopped before its first progress line left a `.part` with
  // no size noted, so the next run appended what the site served then to
  // it, unchecked.
  it.effect("starts a file over whose download stopped before its size was noted", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const file = `${folder}/137.mp4`;
      yield* Effect.promise(() => fsp.writeFile(`${file}.part`, "old bytes"));
      let partLeft: boolean | undefined;
      const { result } = yield* fetchWith(
        folder,
        {
          stdout: [
            `ARXPROG {"status": "downloading", "downloaded_bytes": 1, "total_bytes": 1500} "137"`,
            `ARXFILE "137" ${JSON.stringify(file)}`,
          ],
          sized: [[file, 1500]],
          started: () => (partLeft = nodeFs.existsSync(`${file}.part`)),
        },
        [{ format: "137", parts: ["picture"] }],
      );
      expect(result).toMatchObject({ _tag: "Success", value: [{ format: "137", path: file }] });
      expect(partLeft).toBe(false);
    }),
  );

  // Bug: a site that sends no length never had a size noted, so every
  // resume of its file started over.  Bug: one that answers the resume's
  // range with a length had its file fetched whole once more.
  it.effect(
    "resumes a stopped file whose size was noted, or that came with no length, whatever length its resume brings",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const video = `${folder}/137.mp4`;
        const sound = `${folder}/140.m4a`;
        const picks = [
          { format: "137", parts: ["picture"] },
          { format: "140", parts: ["sound:en"] },
        ];
        // A run stopped partway: the video at its whole size, the sound with none.
        const stopped = yield* fetchWith(
          folder,
          {
            stdout: [
              `ARXPROG {"status": "downloading", "downloaded_bytes": 1, "total_bytes": 1000} "137"`,
              `ARXPROG {"status": "downloading", "downloaded_bytes": 1} "140"`,
            ],
            sized: [
              [`${video}.part`, 1],
              [`${sound}.part`, 1],
            ],
            exit: 1,
          },
          picks,
        );
        expect(Exit.isFailure(stopped.result)).toBe(true);
        let left: ReadonlyArray<boolean> = [];
        const resumed = yield* fetchWith(
          folder,
          {
            stdout: [
              // The resume's Range answered with no length for the video, and
              // with the whole file's for the sound.
              `ARXPROG {"status": "downloading", "downloaded_bytes": 2} "137"`,
              `ARXPROG {"status": "downloading", "downloaded_bytes": 2, "total_bytes": 500} "140"`,
              `ARXFILE "137" ${JSON.stringify(video)}`,
              `ARXFILE "140" ${JSON.stringify(sound)}`,
            ],
            sized: [
              [video, 1000],
              [sound, 500],
            ],
            started: () => (left = [video, sound].map((f) => nodeFs.existsSync(`${f}.part`))),
          },
          picks,
        );
        expect(left).toEqual([true, true]);
        // One run, which kept both files.
        expect(Exit.isSuccess(resumed.result)).toBe(true);
        expect(resumed.commands).toHaveLength(1);
        expect([video, sound].map((f) => nodeFs.existsSync(f))).toEqual([true, true]);
      }),
  );

  it.effect(
    "still fetches a changed file whole when a crash cuts short a later note of sizes",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const video = `${folder}/137.mp4`;
        const sound = `${folder}/140.m4a`;
        // Each run transfers the video as the site serves it at `size` bytes.
        const run = (size: number): Script => ({
          stdout: [
            `ARXPROG {"status": "downloading", "downloaded_bytes": 1, "total_bytes": ${size}} "137"`,
            `ARXPROG {"status": "downloading", "downloaded_bytes": 1, "total_bytes": 500} "140"`,
            `ARXFILE "137" ${JSON.stringify(video)}`,
            `ARXFILE "140" ${JSON.stringify(sound)}`,
          ],
          sized: [
            [video, size],
            [sound, 500],
          ],
        });
        const picks = [
          { format: "137", parts: ["picture"] },
          { format: "140", parts: ["sound:en"] },
        ];
        // A first run met the video at 1000 bytes, and the daemon crashed
        // while it noted the sound's size beside the video's.
        const crashed = yield* fetchWith(folder, run(1000), picks, {
          fs: tearing((text) => text.includes('"140":500')),
        });
        expect(Exit.hasInterrupts(crashed.result)).toBe(true);
        // The site now serves the video at 1500 bytes, which the resume
        // appended to what it had.
        let stitchedLeft: boolean | undefined;
        const { result } = yield* fetchWith(
          folder,
          [run(1500), { ...run(1500), started: () => (stitchedLeft = nodeFs.existsSync(video)) }],
          picks,
        );
        expect(result).toMatchObject({ _tag: "Success" });
        // A second run fetched the video whole, with none of the stitched file.
        expect(stitchedLeft).toBe(false);
      }),
  );

  it.effect("notes a file's size even where the OS refuses to rename the note into place", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const video = `${folder}/137.mp4`;
      const transfer = (size: number) =>
        `ARXPROG {"status": "downloading", "downloaded_bytes": 1, "total_bytes": ${size}} "137"`;
      const picks = [{ format: "137", parts: ["picture"] }];
      // A first run met the video at 1000 bytes before the site refused
      // it, and every rename was refused, as Windows refuses one while
      // antivirus holds the file.
      const refused = yield* fetchWith(
        folder,
        {
          stdout: [transfer(1000)],
          stderr: ["ERROR: unable to download video data: HTTP Error 403: Forbidden"],
          exit: 1,
        },
        picks,
        {
          fs: () => ({
            rename: (from) =>
              Effect.fail(
                systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "rename",
                  pathOrDescriptor: from,
                }),
              ),
          }),
        },
      );
      expect(refused.result._tag).toBe("Failure");
      // The site now serves it at 1500 bytes, which the resume appended to
      // what it had.
      const run: Script = {
        stdout: [transfer(1500), `ARXFILE "137" ${JSON.stringify(video)}`],
        sized: [[video, 1500]],
      };
      let stitchedLeft: boolean | undefined;
      const { result } = yield* fetchWith(
        folder,
        [run, { ...run, started: () => (stitchedLeft = nodeFs.existsSync(video)) }],
        picks,
      );
      expect(result).toMatchObject({ _tag: "Success" });
      // A second run fetched the video whole, with none of the stitched file.
      expect(stitchedLeft).toBe(false);
    }),
  );

  it.effect(
    "fails a run that exits 0 without every picked file, and a failed run by its ERROR line",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const missing = yield* fetchWith(
          folder,
          { stdout: [`ARXFILE "137" ${JSON.stringify(`${folder}/137.mp4`)}`] },
          [
            { format: "137", parts: ["picture"] },
            { format: "140", parts: ["sound:en"] },
          ],
        );
        expect(errorOf(missing.result)).toMatchObject({
          code: "files_missing",
          class: { _tag: "downloader", why: "unreadable" },
          params: { formats: ["140"] },
        });
        const refused = yield* fetchWith(
          folder,
          {
            stderr: ["ERROR: unable to download video data: HTTP Error 403: Forbidden"],
            exit: 1,
          },
          [{ format: "137", parts: ["picture"] }],
        );
        expect(errorOf(refused.result)).toMatchObject({
          code: "media_url_refused",
          class: { _tag: "reprobe" },
        });
      }),
  );
});

describe("fetch of a range, subtitles and a thumbnail", () => {
  const readJson = (file: string) =>
    Effect.promise(() => fsp.readFile(file, "utf8")).pipe(Effect.map((t) => JSON.parse(t)));

  // `-O` makes yt-dlp quiet, and it starts FFmpeg with `-loglevel quiet`
  // (downloader/external.py, FFmpegFD, 2026.10.26), so FFmpeg's own reason
  // for stopping is never printed; arguments after that win.
  it.effect("gives yt-dlp's FFmpeg an error log level after the quiet one -O gives it", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const file = `ARXFILE "140" ${JSON.stringify(`${folder}/140.m4a`)}`;
      const ran = yield* fetchWith(folder, { stdout: [file] }, [
        { format: "140", parts: ["sound:en"] },
      ]);
      expect(flag(ran.commands[0]?.args, "--downloader-args")?.at(-1)).toBe(
        "ffmpeg:-loglevel error -nostats",
      );
    }),
  );

  // FFmpeg 8.1 and older don't verify a certificate unless told to, and the
  // build macOS ships is 8.1: the FFmpeg yt-dlp starts for a stream it hands
  // over gets the option and the certificate authorities yt-dlp trusts as
  // input options, beside the closed proxy where the route needs one.
  it.effect("starts the FFmpeg yt-dlp hands a stream to with certificate checks on", () =>
    Effect.gen(function* () {
      const roots = "/data/tools/yt-dlp/2026.10.26/_internal/certifi/cacert.pem";
      const withRoots = (file: string): ToolRef => ({
        ...ytdlpRef,
        files: { ...ytdlpRef.files, "ca-certificates": file },
      });
      const folder = yield* tempFolder;
      const file = `ARXFILE "140" ${JSON.stringify(`${folder}/140.m4a`)}`;
      const ran = (opts: { route?: Route; ytdlp?: ToolRef }) =>
        fetchWith(folder, { stdout: [file] }, [{ format: "140", parts: ["sound:en"] }], opts).pipe(
          Effect.map((r) => flag(r.commands[0]?.args, "--downloader-args")),
        );
      const quiet = "ffmpeg:-loglevel error -nostats";
      expect(yield* ran({ ytdlp: withRoots(roots) })).toEqual([
        `ffmpeg_i:-tls_verify 1 -ca_file ${roots}`,
        quiet,
      ]);
      // An own yt-dlp with no certificate file of its own is left to the system's.
      expect(yield* ran({})).toEqual(["ffmpeg_i:-tls_verify 1", quiet]);
      // A path with a space stays one argument.
      expect(yield* ran({ ytdlp: withRoots("/data/my tools/cacert.pem") })).toEqual([
        "ffmpeg_i:-tls_verify 1 -ca_file '/data/my tools/cacert.pem'",
        quiet,
      ]);
      expect(
        yield* ran({
          route: { _tag: "proxy", url: "socks5://127.0.0.1:1080" },
          ytdlp: withRoots(roots),
        }),
      ).toEqual([`ffmpeg_i:-http_proxy http://127.0.0.1:9 -tls_verify 1 -ca_file ${roots}`, quiet]);
    }),
  );

  // FFmpeg 8.1 opens the rest of an HLS or DASH stream (playlists, keys, segments)
  // with none of the TLS options its first URL had, so on a build that checks
  // none by default the OpenSSL configuration the build's pin carries
  // (`OPENSSL_CONF`) makes it check them all.  yt-dlp's environment reaches the
  // FFmpeg it starts, so it is passed on, and only that variable of the FFmpeg
  // tool's environment.
  it.effect("gives the FFmpeg yt-dlp starts the build's OpenSSL configuration", () =>
    Effect.gen(function* () {
      const conf = "/data/tools/ffmpeg/8.1.3/openssl-verify.cnf";
      const old: ToolRef = { ...ffmpegRef, env: { OPENSSL_CONF: conf, DYLD_LIBRARY_PATH: "/x" } };
      const folder = yield* tempFolder;
      const file = `ARXFILE "140" ${JSON.stringify(`${folder}/140.m4a`)}`;
      const fetched = (ffmpeg: ToolRef) =>
        fetchWith(folder, { stdout: [file] }, [{ format: "140", parts: ["sound:en"] }], {
          ffmpeg,
        }).pipe(Effect.map((r) => r.commands[0]?.env));
      expect(yield* fetched(old)).toMatchObject({ OPENSSL_CONF: conf });
      expect(yield* fetched(old)).not.toHaveProperty("DYLD_LIBRARY_PATH");
      // A build that checks by itself has none to give.
      expect(yield* fetched(ffmpegRef)).not.toHaveProperty("OPENSSL_CONF");
    }),
  );

  // A fragmented MP4's start, as the box layout in the MP4 specification has
  // it: `ftyp`, a `moov` of 32 bytes and a `sidx` (timescale 1000) naming
  // `count` fragments of 5 s and 100 000 bytes each.  Hand-made.
  const mp4Head = (count: number) => {
    const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const box = (type: string, body: ReadonlyArray<number>) => [
      ...u32(8 + body.length),
      ...[...type].map((c) => c.charCodeAt(0)),
      ...body,
    ];
    const refs = Array.from({ length: count }, () => [
      ...u32(100_000),
      ...u32(5000),
      ...u32(0),
    ]).flat();
    return Uint8Array.from([
      ...box(
        "ftyp",
        [...("isomxxxx" as string)].map((c) => c.charCodeAt(0)),
      ),
      ...box(
        "moov",
        Array.from({ length: 32 }, () => 7),
      ),
      ...box("sidx", [
        0,
        0,
        0,
        0,
        ...u32(1),
        ...u32(1000),
        ...u32(0),
        ...u32(0),
        0,
        0,
        0,
        count,
        ...refs,
      ]),
    ]);
  };
  const INIT = 16 + 40; // `ftyp` and `moov`
  const picks = [
    { format: "137", parts: ["picture"] },
    { format: "140", parts: ["sound:en"] },
  ];
  const part = { from: 12_500, to: 30_000 };
  const infoOf = (folder: string, name: string) =>
    Effect.promise(() => fsp.readFile(`${folder}/info.${name}.json`, "utf8")).pipe(
      Effect.map((t) => JSON.parse(t) as { formats: Array<Record<string, unknown>> }),
    );
  // The runs of a part: the index of both formats, their pieces, a cut each.
  const partScripts = (folder: string, head: Uint8Array): ReadonlyArray<Script> => {
    const stem = (id: string) => `${folder}/${id}.12500-30000`;
    return [
      {
        stdout: [
          `ARXFILE "r0" ${JSON.stringify(`${folder}/index0.r0.bin`)}`,
          `ARXFILE "r1" ${JSON.stringify(`${folder}/index0.r1.bin`)}`,
        ],
        contents: [
          [`${folder}/index0.r0.bin`, head],
          [`${folder}/index0.r1.bin`, head],
        ],
      },
      {
        stdout: [
          `ARXPROG {"status": "downloading", "downloaded_bytes": 200000, "speed": 1000000} "137"`,
          `ARXFILE "137" ${JSON.stringify(`${stem("137")}.pieces.mp4`)}`,
          `ARXFILE "140" ${JSON.stringify(`${stem("140")}.pieces.m4a`)}`,
        ],
        writes: [`${stem("137")}.pieces.mp4`, `${stem("140")}.pieces.m4a`],
      },
      // FFprobe's word on the picture's keyframes: at 0, 2 and 4.5 s into the
      // pieces, so a part that starts 2.5 s in starts on the one at 2 s.
      {
        stdout: [
          JSON.stringify({
            format: { start_time: "0.000000" },
            packets: [
              { pts_time: "0.000000", flags: "K__" },
              { pts_time: "1.000000", flags: "___" },
              { pts_time: "2.000000", flags: "K__" },
              { pts_time: "4.500000", flags: "K__" },
            ],
          }),
        ],
      },
      { writes: [`${stem("137")}.cut.mp4`] },
      // The cut picture's first keyframe is a frame on from its 0, where its
      // B-frames' delay puts it.
      {
        stdout: [
          JSON.stringify({
            format: { start_time: "0.000000" },
            packets: [{ pts_time: "0.033333", flags: "K__" }],
          }),
        ],
      },
      // The sound's packets, from the pieces' 10 s: one at 12 s, where the
      // picture's keyframe is, so it starts there, and the cut's first at its 0.
      {
        stdout: [
          JSON.stringify({
            format: { start_time: "0.000000" },
            packets: [0, 1, 2, 2.02].map((t) => ({ pts_time: t.toFixed(6), flags: "K__" })),
          }),
        ],
      },
      { writes: [`${stem("140")}.cut.m4a`] },
      {
        stdout: [
          JSON.stringify({
            format: { start_time: "0.000000" },
            packets: [{ pts_time: "0.000000", flags: "K__" }],
          }),
        ],
      },
    ];
  };

  it.effect(
    "fetches a part as the index's pieces by yt-dlp's own downloader, then cuts the local file with FFmpeg",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const ran = yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, {
          range: part,
        });
        const [index, pieces, probe, cutPicture, , , cutSound] = ran.commands;
        // Nothing hands the network to FFmpeg: no sections, no FFmpeg for yt-dlp
        // to start, no fixup, and the FFmpeg that cuts reads a file.
        for (const c of [index, pieces])
          expect(c?.args.join(" ")).not.toMatch(/download-sections|downloader-args/);
        for (const c of [index, pieces]) {
          expect(flag(c?.args, "--ffmpeg-location")).toEqual([`${folder}/no-ffmpeg`]);
          expect(flag(c?.args, "--fixup")).toEqual(["never"]);
        }
        // The index: the first 64 KiB of each, refused if the site sends more.
        expect(flag(index?.args, "--max-filesize")).toEqual(["65536"]);
        const heads = yield* infoOf(folder, "index0");
        expect(
          heads.formats.map((f) => (f["http_headers"] as Record<string, string>)["Range"]),
        ).toEqual(["bytes=0-65535", "bytes=0-65535"]);
        expect(heads.formats.map((f) => f["protocol"])).toEqual(["https", "https"]);
        // The pieces: the init and the four fragments of 10–30 s, as byte
        // ranges of the file, for yt-dlp's HLS downloader, which keeps the
        // speed limit, the connections and the route.
        const info = yield* infoOf(folder, "pieces");
        const playlist = String(info.formats[0]!["hls_media_playlist_data"]);
        expect(info.formats[0]!["protocol"]).toBe("m3u8_native");
        expect(playlist).toContain(`#EXT-X-MAP:URI="`);
        expect(playlist.match(/#EXT-X-BYTERANGE:100000@/g)).toHaveLength(4);
        expect(flag(pieces?.args, "--limit-rate")).toEqual(["500000"]);
        expect(pieces?.args).not.toContain("--max-filesize");
        expect(flag(pieces?.args, "--proxy")).toEqual(["http://127.0.0.1:8080"]);
        // The picture's keyframes are read from the local file; every file is
        // cut from the one at 12 s (2 s into the pieces, which begin at 10 s),
        // a millisecond on, and runs on to 30 s.
        expect(probe?.tool).toBe(ffmpegRef);
        expect(probe?.file).toBe("ffprobe");
        for (const [c, ext] of [
          [cutPicture, "mp4"],
          [cutSound, "m4a"],
        ] as const) {
          expect(c?.tool).toBe(ffmpegRef);
          const args = c?.args ?? [];
          expect(flag(args, "-ss")).toEqual(["2.001"]);
          expect(flag(args, "-t")).toEqual(["18.000"]);
          expect(args.at(-1)).toMatch(new RegExp(`\\.cut\\.${ext}$`));
          expect(flag(args, "-i")[0]).toMatch(new RegExp(`\\.pieces\\.${ext}$`));
        }
        expect(ran.result).toMatchObject({
          _tag: "Success",
          value: [
            { format: "137", starts: 11_967, path: `${folder}/137.12500-30000.11967.mp4` },
            { format: "140", starts: 12_000, path: `${folder}/140.12500-30000.12000.m4a` },
          ],
        });
        // The total is what the pieces add up to, not the format's whole size
        // (52 MB), and exact.
        const last = ran.progress.at(-1);
        expect(last?.total).toBe(2 * (INIT + 4 * 100_000));
        expect(last?.estimated).toBeUndefined();
        expect(nodeFs.existsSync(`${folder}/137.12500-30000.pieces.mp4`)).toBe(false);
      }),
  );

  it.effect(
    "weighs a part's segments by the bitrate or not at all, never by yt-dlp's moving count or the format's whole size",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        // Hand-made: four segments of 5 s of a stream whose offer gives its
        // whole size and no bitrate.
        const playlist = [
          "#EXTM3U",
          "#EXT-X-VERSION:3",
          "#EXT-X-TARGETDURATION:5",
          "#EXT-X-MEDIA-SEQUENCE:0",
          ...[0, 1, 2, 3].flatMap((n) => ["#EXTINF:5.000,", `seg${n}.ts`]),
          "#EXT-X-ENDLIST",
          "",
        ].join("\n");
        const stream = (extra: object) => ({
          ...broadcaster,
          duration: 20,
          formats: [
            {
              format_id: "hls-1",
              url: "https://tv.example.net/v/42/index.m3u8",
              ext: "mp4",
              protocol: "m3u8_native",
              vcodec: "avc1.64001f",
              acodec: "mp4a.40.2",
              filesize: 52_000_000,
              hls_media_playlist_data: playlist,
              ...extra,
            },
          ],
        });
        const pick = [{ format: "hls-1", parts: ["picture"] }];
        const run = (info: object, ...lines: ReadonlyArray<string>) =>
          fetchWith(folder, { stdout: lines.map((l) => `ARXPROG ${l} "hls-1"`) }, pick, {
            range: { from: 5_000, to: 15_000 },
            info,
          });
        const first = `{"status": "downloading", "downloaded_bytes": 1000}`;
        const counted = `{"status": "downloading", "downloaded_bytes": 2000, "total_bytes_estimate": 7000000.0}`;
        const none = yield* run(stream({}), first, counted);
        expect(none.progress.map((p) => [p.total, p.estimated])).toEqual([
          [undefined, undefined],
          [undefined, undefined],
        ]);
        // With a bitrate, the pieces' length over it is the estimate.
        const rated = yield* run(stream({ tbr: 800 }), first);
        expect(rated.progress.map((p) => [p.total, p.estimated])).toEqual([[1_000_000, true]]);
      }),
  );

  // A part's segments are weighed by the bitrate over their length; yt-dlp's
  // own count of an HLS download starts low and moves with each fragment, so
  // it must not replace that, which would move the total at every line.
  it.effect(
    "holds a part's bitrate estimate still while yt-dlp counts, growing it only past what is downloaded",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const playlist = [
          "#EXTM3U",
          "#EXT-X-TARGETDURATION:5",
          ...[0, 1, 2, 3].flatMap((n) => ["#EXTINF:5.000,", `seg${n}.ts`]),
          "#EXT-X-ENDLIST",
          "",
        ].join("\n");
        const info = {
          ...broadcaster,
          duration: 20,
          formats: [
            {
              format_id: "hls-1",
              url: "https://tv.example.net/v/42/index.m3u8",
              ext: "mp4",
              protocol: "m3u8_native",
              vcodec: "avc1.64001f",
              acodec: "mp4a.40.2",
              tbr: 800,
              hls_media_playlist_data: playlist,
            },
          ],
        };
        const line = (done: number, estimate: number) =>
          `ARXPROG {"status": "downloading", "downloaded_bytes": ${done}, "total_bytes_estimate": ${estimate}.0} "hls-1"`;
        const ran = yield* fetchWith(
          folder,
          { stdout: [line(1000, 300_000), line(500_000, 2_000_000), line(1_200_000, 1_300_000)] },
          [{ format: "hls-1", parts: ["picture"] }],
          { range: { from: 5_000, to: 15_000 }, info },
        );
        // 10 s at 800 kbit/s is 1 MB, whatever yt-dlp's count says, until more
        // than that is downloaded.
        expect(ran.progress.map((p) => [p.done, p.total, p.estimated])).toEqual([
          [1000, 1_000_000, true],
          [500_000, 1_000_000, true],
          [1_200_000, 1_200_000, true],
        ]);
      }),
  );

  it.effect("fetches a part over a SOCKS or https:// route in the same way, never the whole", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      for (const url of ["socks5://127.0.0.1:1080", "https://proxy.example:8443"]) {
        const ran = yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, {
          range: part,
          route: { _tag: "proxy", url },
        });
        expect(ran.result, url).toMatchObject({
          _tag: "Success",
          value: [{ starts: 11_967 }, { starts: 12_000 }],
        });
        expect(flag(ran.commands[1]?.args, "--proxy"), url).toEqual([url]);
        for (const c of ran.commands.slice(0, 2)) expect(c.args).toContain("--downloader");
        // The final cut's folder holds the first run's files.
        for (const f of ["137.12500-30000.11967.mp4", "140.12500-30000.12000.m4a"])
          nodeFs.rmSync(`${folder}/${f}`, { force: true });
      }
    }),
  );

  it.effect("starts at 0 for a part with no start, and runs to the end for one with no end", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const early = yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, {
        range: { to: 30_000 },
      });
      expect(flag(early.commands[3]?.args, "-ss")).toEqual(["0.001"]);
      expect(flag(early.commands[3]?.args, "-t")).toEqual(["30.000"]);
      const open = yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, {
        range: { from: 12_500 },
      });
      expect(flag(open.commands[3]?.args, "-t")).toEqual([]);
    }),
  );

  it.effect(
    "fails a format with no index for a part, with its reason, before any request, and never fetches it whole",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const flv = {
          ...broadcaster,
          formats: [
            {
              format_id: "flv-1",
              url: "https://tv.example.net/v/42.flv",
              ext: "flv",
              protocol: "https",
              vcodec: "avc1.64001f",
              acodec: "mp4a.40.2",
            },
          ],
        };
        const ran = yield* fetchWith(folder, [], [{ format: "flv-1", parts: ["picture"] }], {
          range: part,
          route: direct,
          info: flv,
        });
        expect(ran.commands).toHaveLength(0);
        expect(ran.result).toMatchObject({
          _tag: "Failure",
          cause: {
            reasons: [
              {
                error: {
                  code: "section_no_index",
                  params: { format: "flv-1", reason: "no_index" },
                },
              },
            ],
          },
        });
        // A fragmented MP4 whose head holds no sidx has none either.
        const plain = Uint8Array.from([
          0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0,
        ]);
        const bare = yield* fetchWith(
          folder,
          [
            {
              stdout: [
                `ARXFILE "r0" ${JSON.stringify(`${folder}/index0.r0.bin`)}`,
                `ARXFILE "r1" ${JSON.stringify(`${folder}/index0.r1.bin`)}`,
              ],
              contents: [
                [`${folder}/index0.r0.bin`, plain],
                [`${folder}/index0.r1.bin`, plain],
              ],
            },
          ],
          picks,
          { range: part },
        );
        expect(bare.commands).toHaveLength(1);
        expect(JSON.stringify(bare.result)).toContain("section_no_index");
      }),
  );

  it.effect("fails when a site ignores the byte range and sends more than was asked for", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const whole = new Uint8Array(70_000);
      const ran = yield* fetchWith(
        folder,
        {
          stdout: [`ARXFILE "r0" ${JSON.stringify(`${folder}/index0.r0.bin`)}`],
          contents: [[`${folder}/index0.r0.bin`, whole]],
        },
        [{ format: "137", parts: ["picture"] }],
        { range: part },
      );
      expect(ran.commands).toHaveLength(1);
      expect(JSON.stringify(ran.result)).toContain("section_range_ignored");
    }),
  );

  it.effect(
    "stops a format that downloads more than its pieces, as a site that sends a whole file with no length does",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const scripts = [...partScripts(folder, mp4Head(12))];
        scripts[1] = {
          stdout: [
            `ARXPROG {"status": "downloading", "downloaded_bytes": ${INIT + 400_000 + 2_000_000}} "137"`,
          ],
        };
        const ran = yield* fetchWith(folder, scripts, picks, { range: part });
        expect(ran.commands).toHaveLength(2);
        expect(JSON.stringify(ran.result)).toContain("section_range_ignored");
      }),
  );

  it.effect("names a part's joined file by what it joins, and clears what another list left", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const first = yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, {
        range: part,
      });
      const name = (yield* infoOf(folder, "pieces")).formats[0]!["arx_stem"] as string;
      expect(name).toMatch(/^137\.12500-30000\.[0-9a-f]{10}$/);
      expect(flag(first.commands[1]?.args, "-o")).toEqual([
        `${folder}/%(arx_stem)s.pieces.%(ext)s`,
      ]);
      // A joined file of the same list stays for yt-dlp to resume; one of
      // another list, as its leftovers, goes.
      for (const f of ["137.12500-30000.11967.mp4", "140.12500-30000.12000.m4a"])
        nodeFs.rmSync(`${folder}/${f}`);
      nodeFs.writeFileSync(`${folder}/${name}.pieces.mp4.part`, "x");
      nodeFs.writeFileSync(`${folder}/137.12500-30000.0123456789.pieces.mp4.part`, "x");
      nodeFs.writeFileSync(`${folder}/137.12500-30000.0123456789.pieces.mp4.ytdl`, "x");
      yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, { range: part });
      expect(nodeFs.existsSync(`${folder}/${name}.pieces.mp4.part`)).toBe(true);
      expect(nodeFs.existsSync(`${folder}/137.12500-30000.0123456789.pieces.mp4.part`)).toBe(false);
      expect(nodeFs.existsSync(`${folder}/137.12500-30000.0123456789.pieces.mp4.ytdl`)).toBe(false);
    }),
  );

  it.effect(
    "says a file whose first keyframe is a frame after its 0 starts before the item, and finds it again",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const one = [{ format: "137", parts: ["picture"] }];
        const early = { from: 0, to: 4_000 };
        const stem = `${folder}/137.0-4000`;
        const first = yield* fetchWith(
          folder,
          [
            {
              stdout: [`ARXFILE "r0" ${JSON.stringify(`${folder}/index0.r0.bin`)}`],
              contents: [[`${folder}/index0.r0.bin`, mp4Head(12)]],
            },
            {
              stdout: [`ARXFILE "137" ${JSON.stringify(`${stem}.pieces.mp4`)}`],
              writes: [`${stem}.pieces.mp4`],
            },
            {
              stdout: [
                JSON.stringify({
                  format: { start_time: "0.000000" },
                  packets: [{ pts_time: "0.000000", flags: "K__" }],
                }),
              ],
            },
            { writes: [`${stem}.cut.mp4`] },
            {
              stdout: [
                JSON.stringify({
                  format: { start_time: "0.000000" },
                  packets: [{ pts_time: "0.066667", flags: "K__" }],
                }),
              ],
            },
          ],
          one,
          { range: early },
        );
        expect(first.result).toMatchObject({
          _tag: "Success",
          value: [{ starts: -66, path: `${stem}.-66.mp4` }],
        });
        const again = yield* fetchWith(folder, [], one, { range: early });
        expect(again.commands).toHaveLength(0);
        expect(again.result).toMatchObject({ _tag: "Success", value: [{ starts: -66 }] });
      }),
  );

  it.effect("cuts every file again when one is left, as the files must start together", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const first = yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, {
        range: part,
      });
      nodeFs.rmSync(`${folder}/140.12500-30000.12000.m4a`);
      const second = yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, {
        range: part,
      });
      expect(second.commands).toHaveLength(first.commands.length);
      expect(second.result).toMatchObject({
        _tag: "Success",
        value: [{ starts: 11_967 }, { starts: 12_000 }],
      });
    }),
  );

  it.effect("keeps a cut an earlier attempt finished, fetching nothing for it", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      nodeFs.writeFileSync(`${folder}/137.12500-30000.11967.mp4`, "");
      nodeFs.writeFileSync(`${folder}/140.12500-30000.12000.m4a`, "");
      const ran = yield* fetchWith(folder, [], picks, { range: part });
      expect(ran.commands).toHaveLength(0);
      expect(ran.result).toMatchObject({
        _tag: "Success",
        value: [{ starts: expect.any(Number) }, { starts: expect.any(Number) }],
      });
    }),
  );

  it.effect(
    "fetches subtitle tracks in a run of their own, each named by its part, from an info holding only them",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const { result, commands } = yield* fetchWith(
          folder,
          { writes: [`${folder}/subtitle.en.vtt`, `${folder}/subtitle.en-x-auto.srv3`] },
          [
            { format: "sub:en:vtt", parts: ["subtitle:en"] },
            { format: "auto:en-orig:srv3", parts: ["subtitle:en-x-auto"] },
          ],
          { range: { from: 1_000 } },
        );
        expect(result).toMatchObject({
          _tag: "Success",
          value: [
            {
              format: "sub:en:vtt",
              parts: ["subtitle:en"],
              path: `${folder}/subtitle.en.vtt`,
            },
            {
              format: "auto:en-orig:srv3",
              parts: ["subtitle:en-x-auto"],
              path: `${folder}/subtitle.en-x-auto.srv3`,
            },
          ],
        });
        expect(commands).toHaveLength(1);
        const args = commands[0]?.args;
        expect(flag(args, "--proxy")).toEqual(["http://127.0.0.1:8080"]);
        expect(flag(args, "--load-info-json")).toEqual([`${folder}/info.subtitles.json`]);
        expect(args).toEqual(
          expect.arrayContaining(["--skip-download", "--ignore-no-formats-error", "--write-subs"]),
        );
        expect(flag(args, "--sub-langs")).toEqual(["all"]);
        const info = yield* readJson(`${folder}/info.subtitles.json`);
        expect(info.subtitles).toEqual({
          en: [youtubeVideo.subtitles.en[1]],
          "en-x-auto": [youtubeVideo.automatic_captions["en-orig"][0]],
        });
        expect(info.automatic_captions).toEqual({});
      }),
  );

  it.effect(
    "fetches the media and a subtitle in separate runs, and fails a subtitle it doesn't know",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const both = yield* fetchWith(
          folder,
          {
            stdout: [`ARXFILE "140" ${JSON.stringify(`${folder}/140.m4a`)}`],
            writes: [`${folder}/subtitle.de.vtt`],
          },
          [
            { format: "140", parts: ["sound:en"] },
            { format: "sub:de:vtt", parts: ["subtitle:de"] },
          ],
        );
        expect(both.commands.map((c) => c.args.includes("--write-subs"))).toEqual([false, true]);
        expect(both.result).toMatchObject({
          _tag: "Success",
          value: [{ format: "140" }, { format: "sub:de:vtt", path: `${folder}/subtitle.de.vtt` }],
        });
        // A machine translation is no track of the offer, nor fetchable.
        const translated = yield* fetchWith(folder, {}, [
          { format: "auto:fr:vtt", parts: ["subtitle:fr-x-auto"] },
        ]);
        expect(errorOf(translated.result)).toMatchObject({ code: "bad_pick" });
        expect(translated.commands).toEqual([]);
      }),
  );

  it.effect(
    "holds only subtitles on YouTube's subtitle rate limit, and probes again for a stale subtitle URL",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const limited = [
          "ERROR: Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests",
        ];
        const pick = [{ format: "sub:en:vtt", parts: ["subtitle:en"] }];
        const youtube = yield* fetchWith(folder, { stderr: limited, exit: 1 }, pick);
        expect(errorOf(youtube.result)).toMatchObject({
          code: "rate_limited",
          class: { _tag: "cooldown", on: { request: "subtitles" } },
        });
        // Another site's limit is the site's.
        const elsewhere = yield* fetchWith(folder, { stderr: limited, exit: 1 }, pick, {
          info: { ...youtubeVideo, extractor_key: "Vimeo", extractor: "vimeo" },
        });
        expect(errorOf(elsewhere.result)).toMatchObject({
          class: { _tag: "cooldown", on: "site" },
        });
        const stale = yield* fetchWith(
          folder,
          {
            stderr: [
              "ERROR: Unable to download video subtitles for 'en': HTTP Error 404: Not Found",
            ],
            exit: 1,
          },
          pick,
        );
        expect(errorOf(stale.result)).toMatchObject({
          code: "subtitle_url_refused",
          class: { _tag: "reprobe" },
        });
      }),
  );

  it.effect(
    "fetches a thumbnail in a run of its own, falling back to a worse one the site still serves",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        // An earlier attempt's thumbnail, which must not pass for this one's.
        yield* Effect.promise(() => fsp.writeFile(`${folder}/thumbnail.webp`, "old"));
        const best = yield* fetchWith(
          folder,
          { stdout: ['ARXTHUMB "2"'], writes: [`${folder}/thumbnail.jpg`] },
          [{ thumbnail: "2" }],
        );
        expect(best.result).toMatchObject({
          _tag: "Success",
          value: [{ format: "2", parts: [], path: `${folder}/thumbnail.jpg` }],
        });
        const args = best.commands[0]?.args;
        expect(flag(args, "--proxy")).toEqual(["http://127.0.0.1:8080"]);
        expect(flag(args, "--load-info-json")).toEqual([`${folder}/info.thumbnail.json`]);
        expect(args).toEqual(
          expect.arrayContaining([
            "--skip-download",
            "--ignore-no-formats-error",
            "--write-thumbnail",
          ]),
        );
        expect(nodeFs.existsSync(`${folder}/thumbnail.webp`)).toBe(false);
        const info = yield* readJson(`${folder}/info.thumbnail.json`);
        expect(info.thumbnails.map((t: { id: string }) => t.id)).toEqual(["0", "1", "2"]);

        // yt-dlp says which one it saved: the fallback, not the one asked.
        const fellBack = yield* fetchWith(
          folder,
          { stdout: ['ARXTHUMB "0"'], writes: [`${folder}/thumbnail.jpg`] },
          [{ thumbnail: "3" }],
        );
        expect(fellBack.result).toMatchObject({
          _tag: "Success",
          value: [{ format: "0", path: `${folder}/thumbnail.jpg` }],
        });
      }),
  );

  // What the adapter's probe of that post keeps of it, which a fetch loads.
  const instagramProbe = (post: object, walk: boolean) => {
    const { layer } = playback({ stdout: [JSON.stringify(post)] });
    const report: ProbeReport = {
      progress: () => Effect.void,
      notice: () => Effect.void,
      strategy: () => Effect.void,
      waiting: () => Effect.void,
      requests: () => Effect.void,
      list: () => Effect.void,
      entries: () => Effect.succeed("more" as const),
    };
    return Effect.gen(function* () {
      const inst = yield* ytdlp.open({ identity: { _tag: "anonymous" }, route: direct });
      const result = yield* inst.probe({
        link: "https://www.instagram.com/p/DgPp9LYDPXF/",
        ...(walk ? { walk: { filters: [] } } : {}),
        run: runOf(),
        report,
      });
      if (result._tag !== "probed") return yield* Effect.die(result);
      return result.probed;
    }).pipe(Effect.provide(layer));
  };
  const instagramData = (post: object) =>
    Effect.map(instagramProbe(post, true), (probed) => probed.data as object);

  // A real signed-out Instagram post of pictures (test/captured, yt-dlp
  // 2026.10.26, 2026-11-30), as its probe keeps it: no format in any entry,
  // and each entry's thumbnails of 14 sizes.
  it.effect(
    "fetches the pictures of a signed-out Instagram post one yt-dlp run each, from the original size alone, saved as <format>.<ext>, with the post never extracted again",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const post = JSON.parse(
          JSON.parse(
            nodeFs.readFileSync(
              new URL("captured/instagram-post-signed-out.json", import.meta.url),
              "utf8",
            ),
          ).stdout[0],
        );
        const original = (n: number) => post.entries[n - 1].thumbnails.at(-1).id;
        const got = yield* fetchWith(
          folder,
          [
            { stdout: [`ARXTHUMB "${original(2)}"`], writes: [`${folder}/2.jpg`] },
            { stdout: [`ARXTHUMB "${original(4)}"`], writes: [`${folder}/4.jpg`] },
          ],
          [
            { format: "2", parts: ["image:2"] },
            { format: "4", parts: ["image:4"] },
          ],
          { info: yield* instagramData(post) },
        );
        expect(got.result).toMatchObject({
          _tag: "Success",
          value: [
            { format: "2", parts: ["image:2"], path: `${folder}/2.jpg` },
            { format: "4", parts: ["image:4"], path: `${folder}/4.jpg` },
          ],
        });
        expect(got.commands).toHaveLength(2);
        expect(flag(got.commands[0]?.args, "-o")).toEqual([`${folder}/2.%(ext)s`]);
        expect(flag(got.commands[1]?.args, "-o")).toEqual([`${folder}/4.%(ext)s`]);
        for (const c of got.commands)
          expect(c.args).toEqual(expect.arrayContaining(["--skip-download", "--write-thumbnail"]));
        // The last run's info holds that picture's original size alone.
        const info = yield* readJson(`${folder}/info.thumbnail.json`);
        expect(info.thumbnails.map((t: { id: string }) => t.id)).toEqual([original(4)]);
        expect(info.formats).toEqual([]);
      }),
  );

  it.effect(
    "probes an Instagram picture again when the site no longer serves its link, as a video's link is, where a thumbnail's is only missing",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const post = JSON.parse(
          JSON.parse(
            nodeFs.readFileSync(
              new URL("captured/instagram-post-signed-out.json", import.meta.url),
              "utf8",
            ),
          ).stdout[0],
        );
        for (const status of ["403: Forbidden", "404: Not Found", "410: Gone"]) {
          const refused = yield* fetchWith(
            folder,
            { stderr: [`WARNING: Unable to download video thumbnail 13: HTTP Error ${status}`] },
            [{ format: "1", parts: ["image:1"] }],
            { info: yield* instagramData(post) },
          );
          expect(errorOf(refused.result)).toMatchObject({
            code: "media_url_refused",
            class: { _tag: "reprobe" },
          });
        }
      }),
  );

  it.effect(
    "probes a signed-out Instagram post with pictures and a video again with no walk as the same list, and fetches its pictures by their place among the post's entries",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const post = JSON.parse(
          JSON.parse(
            nodeFs.readFileSync(
              new URL("captured/instagram-post-signed-out.json", import.meta.url),
              "utf8",
            ),
          ).stdout[0],
        );
        // Its first entry is a video, as a carousel's may be.
        post.entries[0].formats = [
          {
            format_id: "1",
            url: "https://scontent.cdninstagram.com/v.mp4",
            ext: "mp4",
            vcodec: "avc1",
            acodec: "mp4a",
          },
        ];
        const again = yield* instagramProbe(post, false);
        expect(again.offer).toMatchObject({
          list: { kind: "post" },
          parts: [{ id: "image:1" }, { id: "image:2" }, { id: "image:3" }],
          formats: [{ id: "2" }, { id: "3" }, { id: "4" }],
        });
        const got = yield* fetchWith(
          folder,
          {
            stdout: [`ARXTHUMB "${post.entries[2].thumbnails.at(-1).id}"`],
            writes: [`${folder}/3.jpg`],
          },
          [{ format: "3", parts: ["image:2"] }],
          { info: again.data as object },
        );
        expect(got.result).toMatchObject({
          _tag: "Success",
          value: [{ format: "3", parts: ["image:2"], path: `${folder}/3.jpg` }],
        });
      }),
  );

  it.effect("reads a thumbnail yt-dlp only warned about as the error it is", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const limited = yield* fetchWith(
        folder,
        {
          stderr: [
            "WARNING: Unable to download video thumbnail 3: HTTP Error 429: Too Many Requests",
          ],
        },
        [{ thumbnail: "3" }],
      );
      // A thumbnail's limit holds only thumbnails, never the site's media.
      expect(errorOf(limited.result)).toMatchObject({
        code: "rate_limited",
        class: { _tag: "cooldown", on: { request: "thumbnail" } },
      });
      const failedRun = yield* fetchWith(
        folder,
        {
          stderr: ["ERROR: Unable to download webpage: HTTP Error 429: Too Many Requests"],
          exit: 1,
        },
        [{ thumbnail: "3" }],
      );
      expect(errorOf(failedRun.result)).toMatchObject({
        class: { _tag: "cooldown", on: { request: "thumbnail" } },
      });
      // A thumbnail the site refuses or has gone is missing, not a bot wall.
      for (const status of ["403: Forbidden", "410: Gone"]) {
        const refused = yield* fetchWith(
          folder,
          { stderr: [`WARNING: Unable to download video thumbnail 3: HTTP Error ${status}`] },
          [{ thumbnail: "3" }],
        );
        expect(errorOf(refused.result)).toMatchObject({
          code: "thumbnail_missing",
          class: { _tag: "downloader", why: "unreadable" },
          params: { thumbnail: "3" },
        });
      }
      // A 404 yt-dlp reports on no stream at all.
      const missing = yield* fetchWith(folder, {}, [{ thumbnail: "3" }]);
      expect(errorOf(missing.result)).toMatchObject({
        code: "thumbnail_missing",
        class: { _tag: "downloader", why: "unreadable" },
        params: { thumbnail: "3" },
      });
      const unknown = yield* fetchWith(folder, {}, [{ thumbnail: "9" }]);
      expect(errorOf(unknown.result)).toMatchObject({ code: "bad_pick" });
    }),
  );
});

// ---- The error table over ERROR lines as yt-dlp words them, written by hand:
// each line, its code, and who spoke (its class, by `_tag` alone where that
// says all).  The site's word, a wall or final, only where yt-dlp relays the
// site's own answer, as YouTube's playability reason; yt-dlp's own "log in"
// is a refusal.

// A request that got no answer: no name, no listener, no connection.
const noAnswer = { _tag: "backoff", noAnswer: true } as const;
const errorLines: ReadonlyArray<readonly [string, string, string | DownloaderClass]> = [
  [
    "ERROR: [youtube] aBcDeFgHiJk: Video unavailable. This video contains content from Example Records, who has blocked it in your country on copyright grounds",
    "blocked_in_country",
    "final",
  ],
  [
    "ERROR: [generic] Unable to download webpage: HTTP Error 403: Forbidden (caused by <HTTPError 403: Forbidden>)",
    "page_refused",
    "cooldown",
  ],
  [
    "ERROR: \r[download] Got error: HTTP Error 403: Forbidden. Giving up after 10 retries",
    "media_url_refused",
    "reprobe",
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Private video. Sign in if you've been granted access to this video. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies. Also see  https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies  for tips on effectively exporting YouTube cookies",
    "gone",
    "gone",
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Video unavailable. This video is no longer available because the YouTube account associated with this video has been terminated.",
    "gone",
    "gone",
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Video unavailable. This video is no longer available due to a copyright claim by Example Records",
    "gone",
    "gone",
  ],
  ["ERROR: [youtube] aBcDeFgHiJk: Video unavailable", "gone", "gone"],
  [
    "ERROR: [generic] Unable to download webpage: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)",
    "gone",
    "gone",
  ],
  // A media manifest gone is its media's link, not the item: hand-written
  // from yt-dlp's f4m error note (extractor/common.py, 041c6e83f).
  [
    "ERROR: [generic] 1: Unable to download f4m manifest: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)",
    "network",
    "backoff",
  ],
  // Hand-written, modeled on yt-dlp's `HTTPError` text for an API's data
  // (`Unable to download JSON metadata: HTTP Error 401: Unauthorized`): a
  // 401 with no reason is a refusal a sign-in may pass, and a 408 a
  // request that timed out, the network's.
  [
    "ERROR: [Instagram] DgPp9LYDPXF: Unable to download JSON metadata: HTTP Error 401: Unauthorized (caused by <HTTPError 401: Unauthorized>)",
    "http_status",
    { _tag: "downloader", why: "refused" },
  ],
  [
    "ERROR: [generic] Unable to download webpage: HTTP Error 408: Request Timeout (caused by <HTTPError 408: Request Timeout>)",
    "network",
    "backoff",
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies",
    "bot_check",
    { _tag: "downloader", why: "turned_away" },
  ],
  // Captured signed out from yt-dlp 2026.10.26 on 2026-12-01 (`yt-dlp -J
  // --flat-playlist https://www.instagram.com/stories/instagram/`), cut
  // where the recording cut it: its own "log in", a refusal.
  [
    "ERROR: [instagram:story] You need to log in to access this content. Use --cookies-from-browser or --cookies for the authentication.",
    "sign_in",
    { _tag: "downloader", why: "refused" },
  ],
  // Captured signed out from yt-dlp 2026.11.23 on 2026-12-02 (`yt-dlp -v -J
  // https://vimeo.com/76979871`, in a Linux VM): its web client needs a
  // login for every vimeo.com page, a refusal a sign-in passes.
  [
    "ERROR: [vimeo] 76979871: The web client only works when logged-in. Use --cookies, --cookies-from-browser, --username and --password, --netrc-cmd, or --netrc (vimeo) to provide account credentials. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies",
    "sign_in",
    { _tag: "downloader", why: "refused" },
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser or --cookies for the authentication.",
    "age_restricted",
    { _tag: "wall", reason: "age" },
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Join this channel to get access to members-only content like this video, and other exclusive perks.",
    "members_only",
    { _tag: "wall", reason: "members" },
  ],
  // Hand-written from yt-dlp 2026.10.26's `raise_login_required` and its
  // Reddit extractor, which said so on 2026-11-29 to an anonymous run on
  // `https://www.reddit.com/r/videos/comments/6rrwyj/that_small_heart_attack/`.
  [
    "ERROR: [Reddit] 6rrwyj: Account authentication is required. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies",
    "sign_in",
    { _tag: "downloader", why: "refused" },
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour. It is recommended to use `-t sleep` to add a delay between video requests to avoid exceeding the rate limit.",
    "rate_limited",
    "cooldown",
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Unable to download API page: HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)",
    "rate_limited",
    "cooldown",
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Please confirm you are human. YouTube is requiring a captcha challenge before playback",
    "captcha",
    "cooldown",
  ],
  [
    "ERROR: [generic] Unable to download webpage: <urlopen error [Errno 61] Connection refused> (caused by TransportError('<urlopen error [Errno 61] Connection refused>'))",
    "network",
    noAnswer,
  ],
  ["ERROR: The read operation timed out. Giving up after 10 retries", "network", noAnswer],
  ["ERROR: fragment 12 not found, unable to continue", "network", "backoff"],
  // Hand-written, modeled on yt-dlp's `TransportError` text for a name that
  // didn't resolve and a site that answered it is unavailable: only the
  // first got no answer, which a VPN or proxy may be needed for.
  [
    "ERROR: [youtube] aBcDeFgHiJk: Unable to download API JSON: <urlopen error [Errno 8] nodename nor servname provided, or not known> (caused by TransportError('<urlopen error [Errno 8] nodename nor servname provided, or not known>'))",
    "network",
    noAnswer,
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Unable to download webpage: HTTP Error 503: Service Unavailable (caused by <HTTPError 503: Service Unavailable>)",
    "unavailable",
    "backoff",
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: Requested format is not available. Use --list-formats for a list of available formats",
    "format_unavailable",
    "reprobe",
  ],
  [
    "ERROR: unable to download video data: HTTP Error 403: Forbidden",
    "media_url_refused",
    "reprobe",
  ],
  ["ERROR: [youtube] aBcDeFgHiJk: This video is DRM protected", "drm", "final"],
  ["ERROR: [youtube] aBcDeFgHiJk: Premieres in 3 hours", "upcoming", "not_yet"],
  [
    "ERROR: [youtube] aBcDeFgHiJk: This live event will begin in a few moments.",
    "upcoming",
    "not_yet",
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: The uploader has not made this video available in your country. You might want to use a VPN or a proxy server (with --proxy) to workaround.",
    "geo_restricted",
    "final",
  ],
  [
    "ERROR: Unsupported URL: https://example.com/about",
    "unsupported_url",
    { _tag: "downloader", why: "no_reader" },
  ],
  [
    "ERROR: Unable to download video subtitles for 'en': HTTP Error 403: Forbidden",
    "subtitle_url_refused",
    "reprobe",
  ],
  // A full disk, as Python words it on POSIX and on Windows; above the
  // network row, which "Unable to download" would also match.
  ["ERROR: unable to write data: [Errno 28] No space left on device", "no_space", "backoff"],
  [
    "ERROR: unable to write data: [WinError 112] There is not enough space on the disk",
    "no_space",
    "backoff",
  ],
  [
    "ERROR: Unable to download video data: [Errno 28] No space left on device",
    "no_space",
    "backoff",
  ],
];

describe("error table", () => {
  it.each(errorLines)("%s", (line, code, cls) => {
    const got = classify(["[youtube] Extracting URL", line]);
    const want = typeof cls === "string" ? { _tag: cls } : cls;
    expect(got).toMatchObject(
      cls === "gone" ? { _tag: "gone" } : { _tag: "engine_error", code, class: want },
    );
    // Only a request that got no answer says so; one the site answered never does.
    expect((got as { class?: { noAnswer?: unknown } }).class?.noAnswer).toBe(
      (want as { noAnswer?: true }).noAnswer,
    );
  });

  // Anonymously YouTube words a private playlist exactly as one that never
  // existed (the decision's capture of a missing one reads the same word for
  // word), and a private video its own way; both are gone, which Sites then
  // tries once signed in.
  it.each(["private-video", "private-playlist-page"])(
    "reads the captured %s stderr as gone",
    (name) => {
      const capture = JSON.parse(
        nodeFs.readFileSync(new URL(`captured/${name}.json`, import.meta.url), "utf8"),
      ) as { stderr: ReadonlyArray<string> };
      expect(classify(capture.stderr)).toMatchObject({ _tag: "gone" });
    },
  );

  // yt-dlp's request for an item's API data refused, as a removed pin's or
  // image's 404 and a missing Bluesky post's 400, is yt-dlp's own failure,
  // with the site's line kept: never the network's, which backs off without
  // end, and never a removal, since its call for a real post can 404 too.
  // Captured signed out in a Linux VM from a residential exit with
  // capture.ts (yt-dlp 2026.11.23, 2026-12-02), each file with its command.
  it.each(["pinterest-missing-pin", "imgur-missing-image", "bluesky-missing-post"])(
    "reads the captured %s stderr as yt-dlp's own failure, the site's line kept",
    (name) => {
      const capture = JSON.parse(
        nodeFs.readFileSync(new URL(`captured/${name}.json`, import.meta.url), "utf8"),
      ) as { stderr: ReadonlyArray<string> };
      expect(classify(capture.stderr)).toMatchObject({
        _tag: "engine_error",
        class: { _tag: "downloader", why: "unreadable" },
        raw: capture.stderr.find((l) => l.startsWith("ERROR:")),
      });
    },
  );

  // Hand-written from yt-dlp's generic extractor (extractor/generic.py,
  // 041c6e83f, 2026-09-01), which words a 403 with `cf-mitigated: challenge`
  // this way when no impersonation target is installed.
  it("reads Cloudflare's challenge as a refusal of the client, not the account", () => {
    expect(
      classify([
        "[generic] Extracting URL: https://example.com/watch/1",
        'ERROR: [generic] 1: Got HTTP Error 403 caused by Cloudflare anti-bot challenge; see  https://github.com/yt-dlp/yt-dlp#impersonation  for how to install the required impersonation dependency, and try again with  --extractor-args "generic:impersonate"',
      ]),
    ).toMatchObject({ code: "challenge", class: { _tag: "downloader", why: "bot_check" } });
  });

  // Hand-written from bandcamp.py (b2e6bb0, 2026-11-23): its challenge
  // page, still served once it asked again as a browser, raised as an
  // ExtractorError naming the browser it went out as.
  it("reads Bandcamp's challenge page as a refusal of the client, which holds, never a final failure", () => {
    expect(
      classify([
        "[Bandcamp] Extracting URL: https://fixture-artist.bandcamp.com/track/first-light",
        "ERROR: [Bandcamp] first-light: Got client challenge webpage response with chrome-131:macos-14",
      ]),
    ).toMatchObject({ code: "challenge", class: { _tag: "downloader", why: "bot_check" } });
  });

  // Anonymous, a challenge is tried once more as a browser; the
  // generic extractor answers a challenge met while impersonating as a plain
  // 403 (extractor/generic.py, 2026.10.26, hand-written from its source).
  it.effect(
    "an anonymous run a site challenges before printing runs once more as a browser, and a second challenge is the client's; a signed-in one never does",
    () =>
      Effect.gen(function* () {
        const link = "https://example.com/watch/1";
        const challenged: Script = {
          exit: 1,
          stderr: [
            'ERROR: [generic] 1: Got HTTP Error 403 caused by Cloudflare anti-bot challenge; try again with  --extractor-args "generic:impersonate"',
          ],
        };
        const passed = yield* probeWith([challenged, { stdout: [JSON.stringify(youtubeVideo)] }], {
          link,
        });
        expect(passed.result._tag).toBe("Success");
        expect(passed.commands.map((c) => flag(c.args, "--extractor-args"))).toEqual([
          [],
          ["generic:impersonate"],
        ]);
        const again = yield* probeWith(
          [
            challenged,
            {
              exit: 1,
              stderr: ["ERROR: [generic] Unable to download webpage: HTTP Error 403: Forbidden"],
            },
          ],
          { link },
        );
        expect(errorOf(again.result)).toMatchObject({
          code: "challenge",
          class: { _tag: "downloader", why: "bot_check" },
        });
        const signed = yield* probeWith(challenged, { link, signedIn: true });
        expect(signed.commands).toHaveLength(1);
        expect(errorOf(signed.result)).toMatchObject({ code: "challenge" });
        // Nor does a run that already printed, whose lines went on.
        const printed = yield* probeWith({ ...challenged, stdout: ["[generic] a line"] }, { link });
        expect(printed.commands).toHaveLength(1);
      }),
  );

  it("reads a fragment refused for good as stale media URLs, however the lines were split", () => {
    const refused = "[download] Got error: HTTP Error 403: Forbidden. Giving up after 10 retries";
    const unwritten = "ERROR: fragment 3 not found, unable to continue";
    for (const lines of [
      [`ERROR: \r${refused}`, unwritten],
      ["ERROR: ", refused, unwritten],
    ])
      expect(classify(lines)).toMatchObject({
        code: "media_url_refused",
        class: { _tag: "reprobe" },
      });
  });

  // Hand-written, modeled on FFmpeg 9.0.2's own lines when it can't verify a
  // certificate, as measured by running FFmpeg with `-v` in the arroxy VM
  // (macOS), and on the `ERROR:` line yt-dlp 2026.10.26 adds when its
  // downloader fails.  FFmpeg prints the whole signed URL, here one far
  // longer than a line may keep.
  it("keeps the lines FFmpeg printed before yt-dlp's ERROR, never its warnings", () => {
    const url = `https://rr1.googlevideo.com/videoplayback?sig=${"A".repeat(1500)}`;
    const failed = classify([
      "WARNING: [youtube] 0e3GPea1Tyg: Some web client https formats have been skipped",
      "[tls @ 0x600001c70000] error:0A000086:SSL routines::certificate verify failed",
      "[in#0 @ 0x600003c34000] Error opening input: Input/output error",
      `Error opening input file ${url}.`,
      "",
      "ERROR: ffmpeg exited with code 251",
    ]);
    expect(failed).toMatchObject({ _tag: "engine_error", code: "yt_dlp_error" });
    expect(failed).toHaveProperty(
      "raw",
      [
        "[tls @ 0x600001c70000] error:0A000086:SSL routines::certificate verify failed",
        "[in#0 @ 0x600003c34000] Error opening input: Input/output error",
        `${`Error opening input file ${url}.`.slice(0, 300)}…`,
        "ERROR: ffmpeg exited with code 251",
      ].join("\n"),
    );
  });

  // FFmpeg ends each progress update with a `\r` and no newline, so the
  // reader hands the updates over as one line.
  it("keeps the end of a run's progress updates, not all of them as one line", () => {
    const updates = Array.from(
      { length: 200 },
      (_, i) => `frame=${i} fps=25 time=00:00:0${i % 10}`,
    );
    const failed = classify([`${updates.join("\r")}\r`, "ERROR: ffmpeg exited with code 1"]);
    const raw = String((failed as { raw?: string }).raw).split("\n");
    expect(raw).toHaveLength(8);
    expect(raw.at(-2)).toBe(updates.at(-1));
    expect(raw.at(-1)).toBe("ERROR: ffmpeg exited with code 1");
  });

  it("shows a dying run's warnings when they are all it said", () => {
    expect(classify(["WARNING: one", "", "WARNING: two"])).toHaveProperty(
      "raw",
      "WARNING: one\nWARNING: two",
    );
  });

  it("sets how long a cooldown lasts only where yt-dlp says", () => {
    const youtube = errorLines.find(([l]) => l.includes("rate-limited by YouTube"))?.[0] ?? "";
    expect(classify([youtube])).toMatchObject({
      class: { _tag: "cooldown", on: "site", after: 3_600_000 },
    });
    const http = classify([
      "ERROR: [vimeo] 1: Unable to download JSON metadata: HTTP Error 429: Too Many Requests",
    ]);
    expect(http).toMatchObject({ class: { _tag: "cooldown", on: "site" } });
    expect(http).not.toHaveProperty("class.after");
  });

  // yt-dlp's advice about its own flags and wiki, which its sign-in errors
  // end with (hand-written from its `raise_login_required`, 2026.10.26).
  it("leaves yt-dlp's cookie flags and wiki advice out of what it shows of an error it doesn't know", () => {
    expect(
      classify([
        "ERROR: [vimeo] 123: Something new went wrong. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies",
      ]),
    ).toHaveProperty("raw", "ERROR: [vimeo] 123: Something new went wrong.");
  });

  it.effect(
    "a Reddit link's probe goes out as the sign-in's browser, Chrome unless it is Firefox, and no other site's does",
    () =>
      Effect.gen(function* () {
        const asked = (link: string) =>
          probeWith({ stdout: [JSON.stringify(youtubeVideo)] }, { link }).pipe(
            Effect.map(({ commands }) => flag(commands[0]?.args, "--impersonate")),
          );
        expect(yield* asked("https://www.reddit.com/r/videos/comments/6rrwyj/x/")).toEqual([
          "chrome",
        ]);
        expect(yield* asked("https://old.reddit.com/r/videos/comments/6rrwyj/x/")).toEqual([
          "chrome",
        ]);
        expect(yield* asked("https://v.redd.it/abc123")).toEqual(["chrome"]);
        expect(yield* asked("https://notreddit.com/watch/1")).toEqual([]);
        expect(yield* asked(ytLink)).toEqual([]);
        const askedAs = (userAgent: string) =>
          probeWith(
            { stdout: [JSON.stringify(youtubeVideo)] },
            { link: "https://www.reddit.com/comments/6rrwyj", signedIn: true, userAgent },
          ).pipe(Effect.map(({ commands }) => flag(commands[0]?.args, "--impersonate")));
        expect(
          yield* askedAs("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"),
        ).toEqual(["firefox"]);
        expect(
          yield* askedAs(
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
          ),
        ).toEqual(["chrome"]);
      }),
  );

  it("is unreadable, never final, with the tool's own lines for anything it doesn't know", () => {
    expect(classify(["ERROR: [vimeo] 123: Something new went wrong"])).toEqual({
      _tag: "engine_error",
      code: "yt_dlp_error",
      class: { _tag: "downloader", why: "unreadable" },
      raw: "ERROR: [vimeo] 123: Something new went wrong",
    });
  });
});

describe("browser read", () => {
  // What yt-dlp prints when it can't read a Chrome-family browser on
  // Windows.  Hand-written from yt-dlp's cookies.py (2026.08.19, 041c6e83f),
  // which logs each error and YoutubeDL reports it again as it stops, and
  // modeled on a measurement on Windows (yt-dlp 2026.10.26, win-x64).
  const said = (error: string) => ["Extracting cookies from chrome", error, error];
  const read = (stderr: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      return yield* readBrowserCookies(
        yield* Spawner,
        ytdlpRef,
        { name: "chrome" },
        yield* tempFolder,
      );
    }).pipe(Effect.scoped, Effect.provide(playback({ stderr, exit: 1 }).layer));
  const dpapi =
    "ERROR: Failed to decrypt with DPAPI. See  https://github.com/yt-dlp/yt-dlp/issues/10927  for more info";
  // This process as a daemon whose home is a new, empty folder, with
  // Windows' user folders under it, as its environment names them.
  const daemonHome = Effect.acquireRelease(
    Effect.sync(() => {
      const home = temp("home");
      vi.stubEnv("HOME", home);
      vi.stubEnv("USERPROFILE", home);
      vi.stubEnv("APPDATA", path.join(home, "AppData", "Roaming"));
      vi.stubEnv("LOCALAPPDATA", path.join(home, "AppData", "Local"));
      return home;
    }),
    () => Effect.sync(() => vi.unstubAllEnvs()),
  );
  // An empty `cookies.sqlite` in `dir`, as a Firefox profile holds one.
  const store = (dir: string) => {
    nodeFs.mkdirSync(dir, { recursive: true });
    nodeFs.writeFileSync(path.join(dir, "cookies.sqlite"), "");
  };

  it.effect(
    "a browser locked against yt-dlp, by app-bound encryption or by holding its store open, is unreadable as locked; another error is not, and one where yt-dlp found no cookies database says so",
    () =>
      Effect.gen(function* () {
        yield* daemonHome;
        for (const error of [
          dpapi,
          "ERROR: Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271  for more info",
        ])
          expect(yield* read(said(error))).toEqual({
            _tag: "unreadable",
            reason: error.slice("ERROR: ".length),
            locked: { firefox: [] },
          });
        expect(
          yield* read(
            said(
              'ERROR: could not find chrome cookies database in "C:\\Users\\jo\\AppData\\Local\\Google\\Chrome\\User Data"',
            ),
          ),
        ).toEqual({
          _tag: "unreadable",
          reason:
            'could not find chrome cookies database in "C:\\Users\\jo\\AppData\\Local\\Google\\Chrome\\User Data"',
          notFound: true,
        });
        expect(yield* read(said("ERROR: database is locked"))).toEqual({
          _tag: "unreadable",
          reason: "database is locked",
        });
      }),
  );

  // What yt-dlp prints when it refuses the missing link, then exports a
  // Chrome-family browser's cookies, some of which it couldn't decrypt, as
  // it closes.  Hand-written from yt-dlp's cookies.py (2026.08.19,
  // 041c6e83f) and modeled on a measurement (yt-dlp 2026.10.26,
  // Chrome 157 on Ubuntu with no desktop session: "Extracted 0 cookies from
  // chrome (7 could not be decrypted)").  The playback leaves the file
  // empty, so what the read keeps is the Linux tools test's.
  it.effect(
    "a browser read says why yt-dlp left out cookies it couldn't decrypt, in words that don't change with how many: the keyring gave no key, or none decrypted; a few stray ones left out, or no cookies at all, say nothing",
    () =>
      Effect.gen(function* () {
        const readOf = (extracted: string, warning: string) => {
          const scratch = temp("ytdlp");
          return Effect.gen(function* () {
            return yield* readBrowserCookies(yield* Spawner, ytdlpRef, { name: "chrome" }, scratch);
          }).pipe(
            Effect.scoped,
            Effect.provide(
              playback({
                stdout: ["Extracting cookies from chrome", extracted],
                stderr: [
                  "Usage: yt-dlp [OPTIONS] URL [URL...]",
                  "",
                  "yt-dlp: error: You must provide at least one URL.",
                  warning,
                ],
                exit: 2,
                writes: [path.join(scratch, "browser-cookies.txt")],
              }).layer,
            ),
          );
        };
        const noKey = "WARNING: cannot decrypt v11 cookies: no key found";
        const wrongKey =
          "WARNING: failed to decrypt cookie (AES-CBC) because UTF-8 decoding failed. Possibly the key is wrong?";
        // A read of what the file holds, saying why cookies were left out
        // in yt-dlp's words and `also`.
        const partial = (warning: string, also: ReadonlyArray<RegExp> = []) => ({
          _tag: "read",
          text: "",
          undecrypted: expect.toSatisfy(
            (r: string) =>
              r.includes(warning.slice("WARNING: ".length)) && also.every((w) => w.test(r)),
          ),
        });
        const none = yield* readOf(
          "Extracted 0 cookies from chrome (7 could not be decrypted)",
          noKey,
        );
        expect(none).toEqual(partial(noKey, [/keyring/]));
        // However many were left out, the same words: the cause is the same.
        expect(
          yield* readOf("Extracted 40 cookies from chrome (3 could not be decrypted)", noKey),
        ).toEqual(none);
        expect(
          yield* readOf("Extracted 0 cookies from chrome (5 could not be decrypted)", wrongKey),
        ).toEqual(partial(wrongKey, [/^(?!.*keyring)/]));
        expect(
          yield* readOf("Extracted 1500 cookies from chrome (2 could not be decrypted)", wrongKey),
        ).toEqual({ _tag: "read", text: "" });
        expect(yield* readOf("Extracted 0 cookies from chrome", "")).toEqual({
          _tag: "read",
          text: "",
        });
      }),
  );

  // Where yt-dlp looks on this platform (cookies.py,
  // `_firefox_browser_dirs`), under the daemon's own home.
  it.effect(
    "a locked read names each Firefox profile once one is where yt-dlp looks under the daemon's home",
    () =>
      Effect.gen(function* () {
        const home = yield* daemonHome;
        store(
          process.platform === "win32"
            ? path.join(home, "AppData", "Roaming", "Mozilla", "Firefox", "Profiles", "abc.default")
            : process.platform === "darwin"
              ? path.join(
                  home,
                  "Library",
                  "Application Support",
                  "Firefox",
                  "Profiles",
                  "abc.default",
                )
              : path.join(home, ".mozilla", "firefox", "abc.default"),
        );
        expect(yield* read(said(dpapi))).toMatchObject({
          locked: {
            firefox: [{ browser: "firefox", profile: "abc.default", label: "abc.default" }],
          },
        });
      }),
  );

  // The folders are yt-dlp's own (cookies.py, `_firefox_browser_dirs`),
  // since Use Firefox hands the read to yt-dlp, which looks there.
  it("looks for Firefox's profiles where yt-dlp does on Windows, macOS and Linux", () => {
    expect(
      firefoxRoots(
        "win32",
        { APPDATA: "D:\\Jo\\Roaming", LOCALAPPDATA: "D:\\Jo\\Local" },
        "C:\\Users\\Jo",
      ),
    ).toEqual([
      "D:\\Jo\\Roaming\\Mozilla\\Firefox\\Profiles",
      "D:\\Jo\\Local\\Packages\\Mozilla.Firefox_n80bbvh6b1yt2\\LocalCache\\Roaming\\Mozilla\\Firefox\\Profiles",
    ]);
    // An unset variable names no folder: `%APPDATA%` stays as it is.
    expect(firefoxRoots("win32", {}, "C:\\Users\\Jo")).toEqual([]);
    expect(firefoxRoots("darwin", {}, "/Users/jo")).toEqual([
      "/Users/jo/Library/Application Support/Firefox/Profiles",
    ]);
    expect(firefoxRoots("linux", {}, "/home/jo")).toEqual([
      "/home/jo/.config/mozilla/firefox",
      "/home/jo/.mozilla/firefox",
      "/home/jo/.var/app/org.mozilla.firefox/config/mozilla/firefox",
      "/home/jo/.var/app/org.mozilla.firefox/.mozilla/firefox",
      "/home/jo/snap/firefox/common/.mozilla/firefox",
    ]);
    // Firefox 147 and later keep a new profile under XDG_CONFIG_HOME.
    expect(firefoxRoots("linux", { XDG_CONFIG_HOME: "/srv/jo/config" }, "/home/jo")[0]).toBe(
      "/srv/jo/config/mozilla/firefox",
    );
  });

  // What a read needs on Linux, by yt-dlp's own rules (cookies.py,
  // 2026.08.19): `_firefox_browser_dirs`, `_get_chromium_based_browser_settings`,
  // `_get_linux_desktop_environment` and `_choose_linux_keyring`; the
  // desktop variables as GNOME, Cinnamon, KDE Plasma and LXQt sessions set
  // them.
  it("names the folders yt-dlp reads a browser from on Linux, a profile given as a path alone, expanded as yt-dlp does, and the Secret Service keyring where yt-dlp takes a Chrome-family browser's key from it; nothing where it takes the key from KWallet, for a profile path no folder can be named for, or for a browser it doesn't read there", () => {
    const gnome = { XDG_CURRENT_DESKTOP: "ubuntu:GNOME", DESKTOP_SESSION: "ubuntu" };
    const plasma = {
      XDG_CURRENT_DESKTOP: "KDE",
      KDE_SESSION_VERSION: "6",
      KDE_FULL_SESSION: "true",
    };
    const firefox = [
      { under: "config", path: "mozilla/firefox" },
      { under: "home", path: ".mozilla/firefox" },
      { under: "home", path: ".var/app/org.mozilla.firefox/config/mozilla/firefox" },
      { under: "home", path: ".var/app/org.mozilla.firefox/.mozilla/firefox" },
      { under: "home", path: "snap/firefox/common/.mozilla/firefox" },
    ];
    // Firefox keeps no key in a keyring, on any desktop.
    for (const desktop of [gnome, plasma])
      expect(linuxBrowserNeeds({ name: "firefox" }, desktop)).toEqual({
        folders: firefox,
        keyring: false,
      });
    expect(linuxBrowserNeeds({ name: "firefox", profile: "default-release" }, gnome)).toEqual({
      folders: firefox,
      keyring: false,
    });
    expect(linuxBrowserNeeds({ name: "firefox", profile: "/media/jo/ff" }, gnome)).toEqual({
      folders: [{ under: "root", path: "/media/jo/ff" }],
      keyring: false,
    });
    expect(linuxBrowserNeeds({ name: "chromium", profile: "~/chromium-work" }, gnome)).toEqual({
      folders: [{ under: "home", path: "chromium-work" }],
      keyring: true,
    });
    // Expanded as yt-dlp's `expand_path` does: `~`, then the variables a
    // tool of this daemon is given that name a user's folder.
    expect(linuxBrowserNeeds({ name: "firefox", profile: "$HOME/ff" }, gnome)).toEqual({
      folders: [{ under: "home", path: "ff" }],
      keyring: false,
    });
    expect(
      linuxBrowserNeeds(
        { name: "chrome", profile: "${XDG_CONFIG_HOME}/google-chrome/Profile 1" },
        gnome,
      ),
    ).toEqual({ folders: [{ under: "config", path: "google-chrome/Profile 1" }], keyring: true });
    // A relative path yt-dlp reads against its working folder, and a
    // variable that names no user's folder, have no folder to share.
    for (const profile of ["profiles/ff", "$PROFILES/ff", "~/$PROFILES/ff"])
      expect(linuxBrowserNeeds({ name: "firefox", profile }, gnome)).toBeUndefined();
    const chrome = (keyring: boolean) => ({
      folders: [{ under: "config", path: "google-chrome" }],
      keyring,
    });
    for (const desktop of [
      gnome,
      { XDG_CURRENT_DESKTOP: "X-Cinnamon" },
      { DESKTOP_SESSION: "xfce" },
    ])
      expect(linuxBrowserNeeds({ name: "chrome" }, desktop)).toEqual(chrome(true));
    for (const desktop of [{ XDG_CURRENT_DESKTOP: "LXQt" }, {}])
      expect(linuxBrowserNeeds({ name: "chrome" }, desktop)).toEqual(chrome(false));
    for (const desktop of [
      plasma,
      { DESKTOP_SESSION: "kde-plasma" },
      { KDE_FULL_SESSION: "true", KDE_SESSION_VERSION: "5" },
    ])
      expect(linuxBrowserNeeds({ name: "chrome" }, desktop)).toBeUndefined();
    // A keyring the setting names wins over the desktop's.
    expect(linuxBrowserNeeds({ name: "chrome+gnomekeyring" }, plasma)).toEqual(chrome(true));
    expect(linuxBrowserNeeds({ name: "chrome+basictext" }, gnome)).toEqual(chrome(false));
    expect(linuxBrowserNeeds({ name: "chrome+kwallet6" }, gnome)).toBeUndefined();
    expect(linuxBrowserNeeds({ name: "brave" }, gnome)).toEqual({
      folders: [{ under: "config", path: "BraveSoftware/Brave-Browser" }],
      keyring: true,
    });
    expect(linuxBrowserNeeds({ name: "safari" }, gnome)).toBeUndefined();
  });

  it.effect(
    "finds a Firefox profile by its cookies.sqlite: a folder of a root, by its name; one under its Profiles, by the folder; the root itself, by the folder; one name two roots hold, once, as the first root's; past a root it can't list, and none where no profile holds one or only a folder named with a leading dot does, and a profile made after a search by the next",
    () =>
      Effect.gen(function* () {
        const root = temp("firefox");
        // A root that can't be listed: a file where a folder should be.
        const unlistable = path.join(root, "unlistable");
        nodeFs.writeFileSync(unlistable, "");
        const finds = (r: string) =>
          profilesIn({ firefox: [path.join(root, "missing"), unlistable, r] });
        const firefox = (profile: string) => ({
          browser: "firefox",
          profile,
          label: path.basename(profile),
        });
        nodeFs.mkdirSync(path.join(root, "empty", "Profiles", "abc.default"), { recursive: true });
        nodeFs.writeFileSync(path.join(root, "empty", "Profiles", "abc.default", "prefs.js"), "");
        // yt-dlp's glob skips a folder whose name starts with a dot.
        store(path.join(root, "empty", ".hidden"));
        expect(yield* finds(path.join(root, "empty"))).toEqual([]);
        // A profile made after a search is found by the next.
        store(path.join(root, "empty", "abc.default"));
        expect(yield* finds(path.join(root, "empty"))).toEqual([firefox("abc.default")]);
        store(path.join(root, "own"));
        expect(yield* finds(path.join(root, "own"))).toEqual([firefox(path.join(root, "own"))]);
        store(path.join(root, "folder", "abc.default-release"));
        expect(yield* finds(path.join(root, "folder"))).toEqual([firefox("abc.default-release")]);
        // yt-dlp joins a name to each root, so one under Profiles is named
        // by its folder.
        const nested = path.join(root, "profiles", "Profiles", "abc.default");
        store(nested);
        expect(yield* finds(path.join(root, "profiles"))).toEqual([firefox(nested)]);
        // yt-dlp reads a name from the first root that holds it.
        const [first, second] = [path.join(root, "first"), path.join(root, "second")];
        store(path.join(first, "abc.default"));
        store(path.join(second, "abc.default"));
        nodeFs.writeFileSync(
          path.join(first, "profiles.ini"),
          "[Profile0]\nName=First\nIsRelative=1\nPath=abc.default\n",
        );
        expect(yield* profilesIn({ firefox: [first, second] })).toEqual([
          { browser: "firefox", profile: "abc.default", label: "First" },
        ]);
      }).pipe(Effect.provide(NodeFileSystem.layer)),
  );

  // The folders are yt-dlp's own (cookies.py, 2026.08.19,
  // `_get_chromium_based_browser_settings`, `_extract_safari_cookies`),
  // since a pick of a profile hands the read to yt-dlp, which looks there.
  it("looks for each Chrome-family browser's profiles and Safari's cookies where yt-dlp does on Windows, macOS and Linux", () => {
    const of = (f: ReturnType<typeof browserFolders>) =>
      Object.fromEntries(f.chromium.map((c) => [c.browser, c.folder]));
    const win = browserFolders(
      "win32",
      { APPDATA: "D:\\Jo\\Roaming", LOCALAPPDATA: "D:\\Jo\\Local" },
      "C:\\Users\\Jo",
    );
    expect(of(win)).toEqual({
      brave: "D:\\Jo\\Local\\BraveSoftware\\Brave-Browser\\User Data",
      chrome: "D:\\Jo\\Local\\Google\\Chrome\\User Data",
      chromium: "D:\\Jo\\Local\\Chromium\\User Data",
      edge: "D:\\Jo\\Local\\Microsoft\\Edge\\User Data",
      opera: "D:\\Jo\\Roaming\\Opera Software\\Opera Stable",
      vivaldi: "D:\\Jo\\Local\\Vivaldi\\User Data",
      whale: "D:\\Jo\\Local\\Naver\\Naver Whale\\User Data",
    });
    expect(win.safari).toEqual([]);
    // An unset variable names no folder.
    expect(browserFolders("win32", {}, "C:\\Users\\Jo").chromium).toEqual([]);
    const mac = browserFolders("darwin", {}, "/Users/jo");
    expect(of(mac)).toEqual({
      brave: "/Users/jo/Library/Application Support/BraveSoftware/Brave-Browser",
      chrome: "/Users/jo/Library/Application Support/Google/Chrome",
      chromium: "/Users/jo/Library/Application Support/Chromium",
      edge: "/Users/jo/Library/Application Support/Microsoft Edge",
      opera: "/Users/jo/Library/Application Support/com.operasoftware.Opera",
      vivaldi: "/Users/jo/Library/Application Support/Vivaldi",
      whale: "/Users/jo/Library/Application Support/Naver/Whale",
    });
    expect(mac.safari).toEqual([
      "/Users/jo/Library/Cookies/Cookies.binarycookies",
      "/Users/jo/Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies",
    ]);
    expect(of(browserFolders("linux", {}, "/home/jo"))).toEqual({
      brave: "/home/jo/.config/BraveSoftware/Brave-Browser",
      chrome: "/home/jo/.config/google-chrome",
      chromium: "/home/jo/.config/chromium",
      edge: "/home/jo/.config/microsoft-edge",
      opera: "/home/jo/.config/opera",
      vivaldi: "/home/jo/.config/vivaldi",
      whale: "/home/jo/.config/naver-whale",
    });
    expect(
      browserFolders("linux", { XDG_CONFIG_HOME: "/srv/jo/config" }, "/home/jo").chromium[1],
    ).toEqual({ browser: "chrome", folder: "/srv/jo/config/google-chrome" });
  });

  // Chrome's `Local State` and Firefox's `profiles.ini` as the browsers
  // write them, hand-written: Chrome keeps a profile's cookies in its
  // `Network` folder since Chrome 96, and in the profile's own folder
  // before; Firefox's `Path=` is relative to the file unless `IsRelative=0`.
  it.effect(
    "finds each Chrome-family profile holding cookies among those its Local State lists, named by its name there and never by its account, else by its folder, and two of one name by their folders too; Opera once; Safari once; a Firefox profile by the name profiles.ini gives its folder; by browser",
    () =>
      Effect.gen(function* () {
        const root = temp("browsers");
        const write = (file: string, text = "") => {
          nodeFs.mkdirSync(path.dirname(file), { recursive: true });
          nodeFs.writeFileSync(file, text);
        };
        const chrome = path.join(root, "Chrome");
        write(
          path.join(chrome, "Local State"),
          JSON.stringify({
            profile: {
              info_cache: {
                Default: { name: "Jo", user_name: "jo@example.com", gaia_name: "Jo Doe" },
                "Profile 2": { name: "", user_name: "work@example.com" },
                "Profile 10": { name: "Travel" },
                "Profile 3": { name: "No cookies yet" },
                "Profile 4": { name: "Person 1" },
                "Profile 5": { name: "Person 1" },
              },
            },
          }),
        );
        write(path.join(chrome, "Default", "Network", "Cookies"));
        write(path.join(chrome, "Profile 10", "Cookies"));
        write(path.join(chrome, "Profile 2", "Network", "Cookies"));
        write(path.join(chrome, "Profile 3", "Preferences"));
        write(path.join(chrome, "Profile 4", "Network", "Cookies"));
        write(path.join(chrome, "Profile 5", "Network", "Cookies"));
        // Chrome's own, which its Local State doesn't list as a profile.
        write(path.join(chrome, "System Profile", "Network", "Cookies"));
        // With no Local State, every folder holding cookies, by its name.
        const brave = path.join(root, "Brave");
        write(path.join(brave, "Default", "Network", "Cookies"));
        const opera = path.join(root, "Opera");
        write(path.join(opera, "Default", "Network", "Cookies"));
        const edge = path.join(root, "Edge");
        nodeFs.mkdirSync(path.join(edge, "Default"), { recursive: true });
        const safari = path.join(root, "Safari", "Cookies.binarycookies");
        write(safari);
        const firefox = path.join(root, "Firefox");
        const elsewhere = path.join(root, "elsewhere", "kept");
        write(
          path.join(firefox, "profiles.ini"),
          [
            "[Profile0]",
            "Name=default-release",
            "IsRelative=1",
            "Path=Profiles/abc.default-release",
            "",
            "[Profile1]",
            "Name=Kept elsewhere",
            "IsRelative=0",
            `Path=${elsewhere}`,
            "",
          ].join("\n"),
        );
        write(path.join(firefox, "Profiles", "abc.default-release", "cookies.sqlite"));
        write(path.join(firefox, "Profiles", "zz.unlisted", "cookies.sqlite"));
        write(path.join(elsewhere, "cookies.sqlite"));
        expect(
          yield* profilesIn({
            firefox: [path.join(firefox, "Profiles"), path.dirname(elsewhere)],
            chromium: [
              { browser: "opera", folder: opera },
              { browser: "edge", folder: edge },
              { browser: "chrome", folder: chrome },
              { browser: "brave", folder: brave },
            ],
            safari: [safari, path.join(root, "missing.binarycookies")],
          }),
        ).toEqual([
          { browser: "brave", profile: "Default", label: "Default" },
          { browser: "chrome", profile: "Default", label: "Jo" },
          { browser: "chrome", profile: "Profile 2", label: "Profile 2" },
          { browser: "chrome", profile: "Profile 4", label: "Person 1 (Profile 4)" },
          { browser: "chrome", profile: "Profile 5", label: "Person 1 (Profile 5)" },
          { browser: "chrome", profile: "Profile 10", label: "Travel" },
          { browser: "firefox", profile: "abc.default-release", label: "default-release" },
          { browser: "firefox", profile: "zz.unlisted", label: "zz.unlisted" },
          { browser: "firefox", profile: "kept", label: "Kept elsewhere" },
          { browser: "opera" },
          { browser: "safari" },
        ]);
      }).pipe(Effect.provide(NodeFileSystem.layer)),
  );

  // A redirected folder on a share that is offline: every call under it
  // waits for good, as Node's file calls there hold a libuv thread each.
  it.effect(
    "the Firefox search passes over a root that doesn't answer within 5 s and finds the next root's profile, and searches started while that root still hasn't answered wait on its first call rather than call it again",
    () =>
      Effect.gen(function* () {
        const root = temp("firefox");
        const offline = path.join(root, "offline");
        store(path.join(root, "next", "abc.default"));
        let calls = 0;
        const hangs = <A>(p: string, real: Effect.Effect<A, PlatformError>) =>
          p.startsWith(offline)
            ? Effect.suspend(() => {
                calls++;
                return Effect.never;
              })
            : real;
        const search = profilesIn({ firefox: [offline, path.join(root, "next")] }).pipe(
          Effect.provide(
            fsWith((fs) => ({
              exists: (p) => hangs(p, fs.exists(p)),
              readDirectory: (p, o) => hangs(p, fs.readDirectory(p, o)),
            })),
          ),
        );
        const first = yield* Effect.forkChild(search);
        const second = yield* Effect.forkChild(search);
        yield* TestClock.adjust("5 seconds");
        const next = [{ browser: "firefox", profile: "abc.default", label: "abc.default" }];
        expect(yield* Fiber.join(first)).toEqual(next);
        expect(yield* Fiber.join(second)).toEqual(next);
        const later = yield* Effect.forkChild(search);
        yield* TestClock.adjust("5 seconds");
        expect(yield* Fiber.join(later)).toEqual(next);
        expect(calls).toBe(1);
      }),
  );

  // Inside the Flatpak, the sandbox's XDG_CONFIG_HOME is Arroxy's own
  // folder under `~/.var/app`, and the host's is `~/.config` or the
  // host's HOST_XDG_CONFIG_HOME (docs.flatpak.org, "Requirements &
  // Conventions"); yt-dlp looks for a Chrome-family browser under that
  // variable (cookies.py), so a read there names the host's.
  it.effect(
    "a browser read given another config folder runs yt-dlp with it as XDG_CONFIG_HOME, beside its tool's own variables; one given none sets no XDG_CONFIG_HOME of its own",
    () =>
      Effect.gen(function* () {
        const runs = (configHome?: string) => {
          const p = playback({ stderr: [], exit: 2 });
          return Effect.gen(function* () {
            yield* readBrowserCookies(
              yield* Spawner,
              ytdlpRef,
              { name: "chrome" },
              yield* tempFolder,
              configHome,
            );
            return p.commands.map((c) => c.env);
          }).pipe(Effect.scoped, Effect.provide(p.layer));
        };
        expect(yield* runs("/home/jo/.config")).toEqual([
          { PYTHONUTF8: "1", XDG_CONFIG_HOME: "/home/jo/.config" },
        ]);
        expect(yield* runs()).toEqual([{ PYTHONUTF8: "1" }]);
      }),
  );
});

// What yt-dlp's own words say a signed-in account would get beyond the
// offer, or that a site proof it had none for left out of it: the lines are those of yt-dlp 2026.11.23's extractors (youtube/_video.py,
// soundcloud.py, bilibili.py), hand-written from their source.
describe("what a sign-in would give beyond an offer", () => {
  const potFormats = (client: string, proto: string) =>
    `WARNING: [youtube] aBcDeFgHiJk: ${client} client ${proto} formats require a GVS PO Token which was not provided. They will be skipped as they may yield HTTP Error 403.`;
  const potSubtitles =
    "WARNING: [youtube] aBcDeFgHiJk: Some web_creator client subtitles require a PO Token which was not provided. They will be discarded since they are not downloadable as-is.";
  const noHttps = {
    ...youtubeVideo,
    formats: youtubeVideo.formats.filter((f) => f.protocol !== "https"),
  };
  const givesOf = (stderr: ReadonlyArray<string>, info: object = youtubeVideo) =>
    Effect.map(
      probeWith({ stdout: [JSON.stringify(info)], stderr }, { own: "aBcDeFgHiJk" }),
      ({ result }) =>
        (result._tag === "Success" && result.value._tag === "probed"
          ? {
              ...(result.value.probed.offer.signedInGives === undefined
                ? {}
                : { gives: result.value.probed.offer.signedInGives }),
              ...(result.value.probed.offer.lost === undefined
                ? {}
                : { lost: result.value.probed.offer.lost }),
              ...(result.value.probed.offer.streamedOnly === undefined
                ? {}
                : { streamedOnly: result.value.probed.offer.streamedOnly }),
            }
          : "no probe") as
          | { gives?: ReadonlyArray<string>; lost?: ReadonlyArray<string>; streamedOnly?: true }
          | "no probe",
    );
  const cases = [
    [
      "formats of a protocol no other client served were skipped without a site proof",
      [potFormats("web_creator", "dash")],
      { lost: ["formats"] },
    ],
    [
      "formats another client served in the same protocol were skipped, so nothing is lost",
      [potFormats("web_creator", "hls")],
      {},
    ],
    [
      "an item with no caption track had one skipped without a site proof",
      [potSubtitles],
      { lost: ["captions"] },
      { ...youtubeVideo, subtitles: {}, automatic_captions: {} },
    ],
    ["an item that has its caption tracks lost none", [potSubtitles], {}],
    [
      "formats of a protocol no other client served were skipped as YouTube streamed them only by SABR",
      [sabrSkippedLine],
      { streamedOnly: true },
      noHttps,
    ],
    [
      "formats another client served in the same protocol were skipped for SABR, so nothing is missing",
      [sabrSkippedLine],
      {},
    ],
    [
      "an age-restricted video gives fewer formats without a sign-in",
      [
        "[youtube] aBcDeFgHiJk: This video is age-restricted; some formats may be missing without authentication. Use --cookies-from-browser or --cookies for the authentication.",
      ],
      { gives: ["formats"] },
    ],
    [
      "a SoundCloud original is for registered users",
      [
        "WARNING: [soundcloud] 1234: Original download format is only available for registered users. Use --cookies-from-browser or --cookies for the authentication.",
      ],
      { gives: ["original"] },
    ],
    [
      "Bilibili's higher qualities are for members",
      [
        "[BiliBili] BV1xx: Format(s) 1080P 高码率, 4K 超清 are missing; you have to become a premium member to download them. Use --cookies-from-browser or --cookies for the authentication.",
      ],
      { gives: ["quality"] },
    ],
    ["a run that said nothing of the kind", ["WARNING: [youtube] aBcDeFgHiJk: Something new"], {}],
  ] as const;
  for (const [name, stderr, gives, info] of cases)
    it.effect(name, () =>
      Effect.gen(function* () {
        expect(yield* givesOf(stderr, info)).toEqual(gives);
      }),
    );
});

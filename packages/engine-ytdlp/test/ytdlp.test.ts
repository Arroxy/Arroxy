import * as nodeFs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  PlatformError,
  Sink,
  Stream,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import type { DownloaderReport, ProbeReport, Progress } from "@arroxy/engine/downloader";
import { writeLinks } from "@arroxy/engine/privateFile";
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
  type Walk,
} from "@arroxy/engine/values";
import {
  classify,
  probeFailed,
  browserFolders,
  linuxBrowserNeeds,
  keptData,
  profilesIn,
  readBrowserCookies,
  ytdlp,
} from "../src/ytdlp.ts";
import {
  broadcaster,
  channelRoot,
  directMp4,
  playlist,
  xPostVideo,
  xPostVideos,
  youtubeVideo,
} from "./handwritten.ts";
import { givenLinks } from "@arroxy/dev/givenLinks";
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
  readonly ended?: () => Promise<void>; // when it ends, at once where absent
}
// Each run plays the next script, the last one again once they run out.
const playback = (scripts: Script | ReadonlyArray<Script>) => {
  // Each with the links it was given at its end; `raw`, its arguments as they stood.
  const commands: Array<Command> = [];
  const raw: Array<ReadonlyArray<string>> = [];
  const stdin: Array<string> = [];
  const all = Array.isArray(scripts) ? scripts : [scripts as Script];
  const layer = Layer.merge(
    NodeFileSystem.layer,
    Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.sync(() => {
          const script = all[Math.min(commands.length, all.length - 1)]!;
          raw.push(c.args);
          commands.push({ ...c, args: givenLinks(c.args, "--batch-file") });
          script.started?.();
          for (const file of script.writes ?? []) nodeFs.writeFileSync(file, "");
          for (const [file, bytes] of script.sized ?? [])
            nodeFs.writeFileSync(file, Buffer.alloc(bytes));
          for (const [file, bytes] of script.contents ?? []) nodeFs.writeFileSync(file, bytes);
          return {
            stdin: Sink.forEach((l: string) => Effect.sync(() => void stdin.push(l))),
            stdout: Stream.fromIterable(script.stdout ?? []),
            stderr: Stream.fromIterable(script.stderr ?? []),
            exit: Effect.as(
              Effect.promise(() => script.ended?.() ?? Promise.resolve()),
              script.exit ?? 0,
            ),
          };
        }),
    }),
  );
  return { commands, raw, stdin, layer };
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
// A site that answers each of the adapter's own requests, by the range and
// the address asked, to infinity where all the rest was, and how many it had
// before.
const siteAnswering = (
  answer: (from: number, to: number, url: string, before: number) => Response,
) => {
  let asked = 0;
  return HttpClient.make((request) =>
    Effect.sync(() => {
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers["range"] ?? "bytes=0-")!;
      return HttpClientResponse.fromWeb(
        request,
        answer(Number(from), to === "" ? Infinity : Number(to), request.url, asked++),
      );
    }),
  );
};
const scratch = temp("ytdlp-scratch");
const runOf = (rate?: number, connections?: number): Run => ({
  tools: { "yt-dlp": ytdlpRef, "js-runtime": jsRef, ffmpeg: ffmpegRef },
  cacheDir: "/data/cache/yt-dlp",
  scratch,
  http: siteAnswering(() => new Response(null, { status: 403 })),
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
    watching?: true;
    given?: true;
    sized?: true;
    walk?: Walk;
    http?: HttpClient.HttpClient;
    scratch?: string;
  } = {},
) => {
  const { commands, raw, stdin, layer } = playback(script);
  const base = runOf();
  const run: Run = {
    ...base,
    ...(opts.scratch === undefined ? {} : { scratch: opts.scratch }),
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
    ...(opts.http === undefined ? {} : { http: opts.http }),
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
        ...(opts.watching === undefined ? {} : { watching: opts.watching }),
        ...(opts.given === undefined ? {} : { given: opts.given }),
        ...(opts.sized === undefined ? {} : { sized: opts.sized }),
        ...(opts.walk === undefined ? {} : { walk: opts.walk }),
      }),
    );
    return { result, commands, raw, stdin, requests: rec.requests };
  }).pipe(Effect.provide(layer));
};
const probed = (info: object, link?: string, http?: HttpClient.HttpClient) =>
  probeWith(
    { stdout: [JSON.stringify(info)] },
    { ...(link === undefined ? {} : { link }), ...(http === undefined ? {} : { http }) },
  ).pipe(
    Effect.flatMap(({ result }) =>
      result._tag === "Success" && result.value._tag === "probed"
        ? Effect.succeed(result.value.probed)
        : Effect.die(result),
    ),
  );
// What yt-dlp's generic extractor answers for a link to bytes it can't name, the
// address alone with no `formats`: hand-written, less the fields nothing here
// reads, after what yt-dlp 2026.12.12 printed on 2026-12-24 for
// `yt-dlp --ignore-config -J http://127.0.0.1:8080/image.iso`, and for a
// `film.mp4`, from a server that sends all as `application/octet-stream`.
describe("a link straight to bytes the site gives no media type", () => {
  const answer = (url: string, ext = "unknown_video") => ({
    extractor_key: "Generic",
    direct: true,
    title: "one",
    webpage_url: url,
    url,
    ext,
    format_id: "0",
    protocol: "https",
    video_ext: ext,
    audio_ext: "none",
    dynamic_range: "SDR",
    _type: "video",
  });
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    [
      "a disk image",
      "https://files.example.org/harbor-os-2.4.iso?expires=1",
      "https://files.example.org/harbor-os-2.4.iso?expires=1",
      { name: "harbor-os-2.4.iso", ending: "iso", sort: "disk_image" },
      "file:1",
    ],
    [
      "the file the link leads to, by the address it led to",
      "https://files.example.org/latest.zip",
      "https://cdn.example.org/a1/photo-tools-8.2.exe",
      { name: "photo-tools-8.2.exe", ending: "exe", sort: "app" },
      "file:1",
    ],
    [
      "a file whose address after a redirect names none, by the link",
      "https://files.example.org/tools/setup.exe",
      "https://cdn.example.org/objects/7f3a?sig=x",
      { name: "setup.exe", ending: "exe", sort: "app" },
      "file:1",
    ],
    [
      "a document",
      "https://files.example.org/letter.docx",
      "https://files.example.org/letter.docx",
      { name: "letter.docx", ending: "docx", sort: "document" },
      "document:1",
    ],
  ] as const)("is %s, known by the link itself", ([, link, led, file, part]) =>
    Effect.gen(function* () {
      const { offer } = yield* probed(answer(led), link);
      expect({ link: offer.link, file: offer.file, parts: offer.parts.map((p) => p.id) }).toEqual({
        link,
        file,
        parts: [part],
      });
    }),
  );

  const named = (name: string) => ({ "content-disposition": name });
  const iso = { name: "harbor.iso", sort: "disk_image" };
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["harbor.iso", {}, iso],
    ["get?id=7", named('attachment; filename="harbor.iso"'), iso],
    [
      "get?id=7",
      named(`attachment; filename="_.iso"; filename*=UTF-8''${encodeURIComponent("гавань")}.iso`),
      { name: "гавань.iso", sort: "disk_image" },
    ],
    // As servers send a name in UTF-8 with no word of it: a byte to a character.
    [
      "get?id=7",
      named(Buffer.from('attachment; filename="гавань.iso"').toString("latin1")),
      { name: "гавань.iso", sort: "disk_image" },
    ],
    ["get?id=7", named('attachment; filename="../../.ssh/harbor.iso"'), iso],
    ["get?id=7", named("attachment; filename=save.dat7"), { name: "save.dat7", sort: "other" }],
    ["report", { "content-type": "application/pdf" }, { name: "report.pdf", sort: "document" }],
    ["harbor.iso", named('attachment; filename="film.mkv"'), undefined],
    ["get?id=7", named("attachment; filename=Harbor OS.iso"), { name: "Harbor OS.iso" }],
    [
      "get?id=7",
      { ...named("attachment; filename=helper.dll"), "content-type": "application/x-msdownload" },
      { name: "helper.dll", sort: "other" },
    ],
    // An ending nobody knows says less than the type or the first bytes.
    [
      "get?id=7",
      { ...named("attachment; filename=a.insv"), "content-type": "video/mp4" },
      undefined,
    ],
    ["get?id=7", named("attachment; filename=My.Film.1080p"), undefined, "\0\0\0\x20ftypisom"],
    ["get?id=7", named("attachment; filename=photo.jpg"), { name: "photo.jpg", sort: "other" }],
    [
      "download.php?id=7",
      {},
      { name: "download.docx", sort: "document" },
      `PK\x03\x04${" ".repeat(26)}[Content_Types].xml PK\x03\x04${" ".repeat(26)}word/document.xml`,
    ],
    // Bytes nothing names, no video's or sound's.
    ["nightly-build", {}, { name: "nightly-build.bin", sort: "other" }],
    // Data that begins with a 1, as a raw video does, but no video's byte after it.
    ["nightly", {}, { name: "nightly.bin", sort: "other" }, "\0\0\0\x01\0\0\0\0"],
    ["get?id=7", {}, undefined, "\0\0\0\x01\x67\x64"],
    ["get?id=7", { "content-type": "image/jpeg" }, { name: "get.jpg", sort: "other" }],
    // Its first bytes alone say what it is.
    ["get?id=7", {}, { name: "get.zip", sort: "archive" }, "PK\x03\x04\x14"],
    ["report", {}, { name: "report.pdf", sort: "document" }, "%PDF-1.7\n"],
    ["get?id=7", named('attachment; filename="film.mkv"'), undefined, "PK\x03\x04"],
    // A video or a sound served as bare bytes is none.
    ["get?id=7", {}, undefined, "\0\0\0\x20ftypisom"],
    ["get?id=7", {}, undefined, "ID3\x04"],
    ["get?id=7", {}, undefined, `xx${`G${"\0".repeat(187)}`.repeat(4)}`],
    // A name keeps its ending whatever the type says; a version is none.
    [
      "get?id=7",
      named('attachment; filename="Setup 1.2"'),
      { name: "Setup 1.2.zip", sort: "archive" },
      "PK\x03\x04",
    ],
    [
      "get?id=7",
      {
        ...named('attachment; filename="disk.7z.001"'),
        "content-type": "application/x-7z-compressed",
      },
      { name: "disk.7z.001", sort: "other" },
    ],
  ] as const)("at %s, with %j, is %j, beginning with %j", ([path_, headers, file, start = "x"]) =>
    Effect.gen(function* () {
      const link = `https://files.example.org/${path_}`;
      const site = siteAnswering(
        () =>
          new Response(start, {
            status: 206,
            headers: { "content-range": "bytes 0-4095/5900000000", etag: '"a"', ...headers },
          }),
      );
      const { offer } = yield* probed(answer(link), link, site);
      // Its id is the same whatever the site says, so a new link finds the
      // bytes an earlier one left.
      expect(offer.formats).toMatchObject([{ id: "0", size: 5_900_000_000 }]);
      if (file === undefined) expect(offer.file).toBeUndefined();
      else expect(offer.file).toMatchObject(file);
    }),
  );

  it.effect("the look-up tells another host than the link's no sign-in", () =>
    Effect.gen(function* () {
      const link = "https://files.example.org/get?id=7";
      const told: Array<readonly [string, boolean]> = [];
      const site = HttpClient.make((request) =>
        Effect.sync(() => {
          const secret = ["cookie", "authorization", "x-api-key"].some((h) => h in request.headers);
          told.push([new URL(request.url).host, secret]);
          return HttpClientResponse.fromWeb(
            request,
            request.url === link
              ? new Response(null, {
                  status: 302,
                  headers: { location: "https://cdn.example.net/7" },
                })
              : new Response("x", {
                  status: 206,
                  headers: {
                    "content-range": "bytes 0-0/9",
                    "content-disposition": "attachment; filename=harbor.iso",
                  },
                }),
          );
        }),
      );
      const signedIn = {
        ...answer(link),
        cookies: "session=1; Domain=.example.org",
        http_headers: { Authorization: "Bearer 1", "X-Api-Key": "1" },
      };
      const { offer } = yield* probed(signedIn, link, site);
      expect(offer.file?.name).toBe("harbor.iso");
      expect(told).toEqual([
        ["files.example.org", true],
        ["cdn.example.net", false],
      ]);
    }),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["can go on", 206, { "content-range": "bytes 0-0/9" }, undefined],
    ["starts over", 200, { "content-length": "9" }, true],
    ["starts over", 206, { "content-range": "bytes 0-0/*" }, true],
  ] as const)(
    "%s after a stop when its site answers its first bytes with %i and %j",
    ([, status, headers, restarts]) =>
      Effect.gen(function* () {
        const link = "https://files.example.org/harbor.iso";
        const site = siteAnswering(() => new Response("x", { status, headers }));
        expect((yield* probed(answer(link), link, site)).offer.file?.restarts).toBe(restarts);
      }),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["a video", "https://cdn.example.org/play/42", "unknown_video", ["picture", "sound"]],
    ["a video", "https://cdn.example.org/clip.mp4", "mp4", ["picture", "sound"]],
    ["a video", "https://cdn.example.org/clip.mkv", "mkv", ["picture", "sound"]],
    ["a video", "https://cdn.example.org/GX010001.MP4?dl=1", "unknown_video", ["picture", "sound"]],
    ["sound", "https://cdn.example.org/song.mp3", "mp3", ["sound"]],
  ] as const)("stays %s at %s", ([, link, ext, kinds]) =>
    Effect.gen(function* () {
      const { offer, data } = yield* probed(answer(link, ext), link);
      expect(offer.file).toBeUndefined();
      expect(offer.parts.map((p) => p.kind)).toEqual(kinds);
      // What the download reads holds the one format too.
      expect(data).toMatchObject({ formats: [{ format_id: "0", url: link }] });
    }),
  );
});

it.effect(
  "a link straight to a video or a sound names its size, once asked to, by its site, unless that answers with a page",
  () =>
    Effect.gen(function* () {
      const link = "https://files.example.org/film.mp4";
      // Less the fields nothing here reads, after what yt-dlp 2026.12.12 printed
      // for a `film.mp4` a server on this computer sends as `video/mp4`.
      const info = {
        _type: "video",
        extractor_key: "Generic",
        direct: true,
        id: "film",
        title: "film",
        webpage_url: link,
        formats: [{ format_id: "0", url: link, ext: "mp4", protocol: "https" }],
      };
      let type = "video/mp4";
      const http = siteAnswering(
        () =>
          new Response("x", {
            status: 206,
            headers: { "content-range": "bytes 0-4095/80000000", "content-type": type },
          }),
      );
      const sizes = (way: object) =>
        Effect.map(probeWith({ stdout: [JSON.stringify(info)] }, { link, http, ...way }), (r) =>
          r.result._tag === "Success" && r.result.value._tag === "probed"
            ? r.result.value.probed.offer.formats.map((f) => f.size)
            : r.result,
        );
      // As a pasted link is asked, which may lead to a list, and as one item.
      for (const way of [{ walk: { filters: [] } }, {}])
        expect(yield* sizes({ ...way, sized: true })).toEqual([80_000_000]);
      // A page in its place, such as one to sign in, says nothing of the file.
      type = "text/html";
      expect(yield* sizes({ sized: true })).toEqual([undefined]);
    }),
);

const errorOf = (exit: Exit.Exit<unknown, unknown>) =>
  exit._tag === "Failure" ? Cause.squash(exit.cause) : undefined;
const probeError = (script: Script) =>
  probeWith(script).pipe(Effect.map(({ result }) => errorOf(result)));

// The values each `name` flag is given, wherever it stands.
const flag = (args: ReadonlyArray<string> | undefined, name: string) =>
  args?.flatMap((a, i) => (a === name ? [args[i + 1]] : [])) ?? [];
// The proxy a run's config file names, as it is written there.
const proxyOf = (args: ReadonlyArray<string> | undefined) => {
  const [file, ...more] = flag(args, "--config-locations");
  expect(more).toEqual([]);
  return /^--proxy (.+)$/m.exec(nodeFs.readFileSync(file!, "utf8"))?.[1];
};

// Captured: yt-dlp 2026.11.23, the pinned build, run with
// youtube:player_client=mweb on 2026-12-03 (its video's id), signed out.
const sabrSkippedLine =
  "WARNING: [youtube] jNQXAC9IVRw: Some mweb client https formats have been skipped as they are missing a URL. YouTube may have enabled the SABR-only streaming experiment for the current session. See  https://github.com/yt-dlp/yt-dlp/issues/12482  for more details";

describe("probe", () => {
  // The words of a config file are a shell line's: a quote in one, as a
  // password may have, is written as sh writes it.
  it.effect(
    "a proxy's address reaches yt-dlp, in a probe and a fetch, in a config file of the run's that only its user may read, never on its command line",
    () =>
      Effect.gen(function* () {
        const route: Route = { _tag: "proxy", url: "http://ann:s3cr'et$1@proxy.example:3128" };
        const { commands: probes } = yield* probeWith(
          { stdout: [JSON.stringify(youtubeVideo)] },
          { route, scratch: temp("ytdlp-scratch") },
        );
        const { commands: fetches } = yield* fetchWith(
          yield* tempFolder,
          { stdout: ['ARXTHUMB "2"'] },
          [{ thumbnail: "2" }],
          { route },
        );
        for (const { args } of [probes[0]!, fetches[0]!]) {
          expect(proxyOf(args)).toBe(`'http://ann:s3cr'"'"'et$1@proxy.example:3128'`);
          expect(args.join(" ")).not.toContain("s3cr");
          expect(args).not.toContain("--proxy");
          if (process.platform !== "win32")
            expect(nodeFs.statSync(flag(args, "--config-locations")[0]!).mode & 0o077).toBe(0);
        }
      }),
  );

  it.effect(
    "a search's words are one target for yt-dlp, whatever line break or # they hold, and a target it would take for an option or a comment is never written",
    () =>
      Effect.gen(function* () {
        const words = ["scsearchall:two\r\nhttps://other.test/x", "scsearchall:song #1"];
        const file = yield* writeLinks(yield* tempFolder, words);
        expect(nodeFs.readFileSync(file, "utf8")).toBe(
          "scsearchall:two https://other.test/x\nscsearchall:song#1\n",
        );
        const scratch = yield* tempFolder;
        for (const odd of ["--exec=x", "\n -o", "# x", " "])
          expect((yield* Effect.exit(writeLinks(scratch, [ytLink, odd])))._tag).toBe("Failure");
        expect(nodeFs.readdirSync(scratch)).toEqual([]);
      }),
  );

  // Other users of a computer can read a command line, and a link says what
  // the person downloads and may carry a key its site gave them.
  it.effect(
    "a link reaches yt-dlp in a file of the run's that only its user may read, never on its command line, whole though it holds a space before a #; a file yt-dlp can't read, or finds empty, is tried again",
    () =>
      Effect.gen(function* () {
        const { raw } = yield* probeWith(
          { stdout: [JSON.stringify(youtubeVideo)] },
          { link: `${ytLink}&key=s3cr et #part` },
        );
        expect(raw[0]!.join(" ")).not.toContain("youtube.com");
        const file = flag(raw[0], "--batch-file")[0]!;
        expect(nodeFs.readFileSync(file, "utf8")).toBe(`${ytLink}&key=s3cr%20et%20#part\n`);
        if (process.platform !== "win32") expect(nodeFs.statSync(file).mode & 0o077).toBe(0);
        // Captured: yt-dlp 2026.12.12, given a missing file and an empty one, 2026-12-26.
        for (const line of [
          "ERROR: batch file links-1.txt could not be read",
          "yt-dlp_linux_aarch64: error: You must provide at least one URL.",
        ])
          expect(yield* probeError({ stderr: [line], exit: 1 })).toMatchObject({
            code: "write",
            class: { _tag: "backoff" },
          });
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

  // TikTok's video server refuses a request without the `tt_chain_token`
  // its pages set on a visitor: yt-dlp writes the cookies its jar holds for
  // each format's host into the format's `cookies` and loads them back
  // under `--load-info-json`, where the fetch's run starts from the kept
  // data.  A signed-in run's jar also holds the account's cookies.
  it.effect(
    "keeps the cookies the site set for each format on an anonymous probe, for the fetch to send, and none from a signed-in probe, from a captured TikTok probe",
    () =>
      Effect.gen(function* () {
        const capture = JSON.parse(
          nodeFs.readFileSync(new URL("captured/tiktok-anonymous.json", import.meta.url), "utf8"),
        ) as { stdout: ReadonlyArray<string>; command: ReadonlyArray<string> };
        const info = JSON.parse(capture.stdout[0]!) as { formats: Array<{ cookies?: string }> };
        const keptBy = (signedIn: boolean) =>
          probeWith(
            { stdout: [capture.stdout[0]!] },
            { link: capture.command.at(-1)!, ...(signedIn ? { signedIn: true as const } : {}) },
          ).pipe(
            Effect.flatMap(({ result }) =>
              result._tag === "Success" && result.value._tag === "probed"
                ? Effect.succeed(result.value.probed.data as typeof info)
                : Effect.die(result),
            ),
          );
        // The pictures, on tiktok.com hosts, carry the site's cookies; the
        // sound, on a tiktokcdn-us.com host, none.
        const sent = info.formats.map((f) => f.cookies);
        expect(sent.filter((c) => c?.includes("tt_chain_token=") === true)).toHaveLength(10);
        const anonymous = yield* keptBy(false);
        expect(anonymous.formats.map((f) => f.cookies)).toEqual(sent);
        const signedIn = yield* keptBy(true);
        expect(JSON.stringify(signedIn)).not.toContain('"cookies"');
        expect(JSON.stringify(signedIn)).not.toContain("tt_chain_token");
      }),
  );

  // yt-dlp gives a clip as its video's info with the clip's stretch as
  // `section_start` and `section_end` and `duration` the stretch's length,
  // which it cuts itself only with an FFmpeg the fetch keeps from it.
  it.effect(
    "offers a YouTube clip as its whole video with the clip's stretch as its section, and keeps no stretch for yt-dlp to cut, from a captured probe",
    () =>
      Effect.gen(function* () {
        const capture = JSON.parse(
          nodeFs.readFileSync(new URL("captured/youtube-clip.json", import.meta.url), "utf8"),
        ) as { stdout: ReadonlyArray<string>; command: ReadonlyArray<string> };
        const { result } = yield* probeWith(
          { stdout: [capture.stdout[0]!] },
          { link: capture.command.at(-1)! },
        );
        if (result._tag !== "Success" || result.value._tag !== "probed")
          return yield* Effect.die(result);
        const { offer, data } = result.value.probed;
        expect([offer.link, offer.section, offer.duration]).toEqual([
          "https://www.youtube.com/clip/UgkxU2HSeGL_NvmDJ-nQJrlLwllwMDBdGZFs",
          { from: 0, to: 15_000 },
          // The video's whole length, as its storyboard's pieces add up.
          257_000,
        ]);
        expect(data).not.toHaveProperty("section_start");
        expect(data).not.toHaveProperty("section_end");
        expect(data).toHaveProperty("duration", 257);
        // Its stretch in ms; the whole length from the heatmap where it has
        // no storyboard, and none where it has neither.
        const info = JSON.parse(capture.stdout[0]!) as { [k: string]: Json };
        const formats = (info["formats"] as ReadonlyArray<{ [k: string]: Json }>).filter(
          (f) => f["protocol"] !== "mhtml",
        );
        const offered = (more: { [k: string]: Json }, without: ReadonlyArray<string> = []) =>
          probed(
            Object.fromEntries(
              Object.entries({ ...info, ...more }).filter(([k]) => !without.includes(k)),
            ),
            capture.command.at(-1)!,
          ).pipe(Effect.map((p) => [p.offer.section, p.offer.duration]));
        const stretch = { section_start: 29, section_end: 39.7 };
        expect(yield* offered(stretch)).toEqual([{ from: 29_000, to: 39_700 }, 257_000]);
        // The storyboard counts whole seconds: never short of the clip's end.
        expect(yield* offered({ section_start: 250, section_end: 257.4 })).toEqual([
          { from: 250_000, to: 257_400 },
          257_400,
        ]);
        expect(yield* offered({ ...stretch, formats })).toEqual([
          { from: 29_000, to: 39_700 },
          258_000,
        ]);
        expect(yield* offered({ ...stretch, formats }, ["heatmap"])).toEqual([
          { from: 29_000, to: 39_700 },
          undefined,
        ]);
        // A stretch another extractor gives, as Onsen's and Omny.fm's, is no clip.
        expect(
          yield* offered({ section_start: 12, duration: 600 }, ["media_type", "section_end"]),
        ).toEqual([undefined, 600_000]);
      }),
  );

  // Omny.fm's extractor sets `section_start` from its link's `t`, and yt-dlp
  // then cuts only with an FFmpeg the fetch keeps from it: it refuses
  // instead ("You have requested downloading the video partially, but
  // ffmpeg is not installed").  Hand-written, modeled on yt-dlp 2026.11.23's
  // omnyfm.py and the fields its `-J` prints.
  it.effect(
    "keeps no stretch another extractor gives for yt-dlp to cut, so its whole item downloads",
    () =>
      Effect.gen(function* () {
        const episode = {
          id: "an-episode",
          title: "An episode",
          extractor: "omnyfm",
          extractor_key: "Omnyfm",
          webpage_url: "https://omny.fm/shows/a-show/an-episode",
          duration: 3125.4,
          section_start: 754,
          formats: [
            {
              format_id: "mp3",
              url: "https://traffic.omny.fm/d/clips/x/y/z/audio.mp3",
              ext: "mp3",
              vcodec: "none",
              acodec: "mp3",
              protocol: "https",
            },
          ],
        };
        const kept = yield* probed(episode, `${episode.webpage_url}?t=754`);
        expect([kept.offer.section, kept.offer.duration]).toEqual([undefined, 3_125_400]);
        expect(kept.data).not.toHaveProperty("section_start");
        // A list's row keeps its data alike.
        expect(keptData(episode, { version: "2026.11.23", signedIn: false })).not.toHaveProperty(
          "section_start",
        );
        // Given both ends, as Digiview's are, `duration` is the stretch's,
        // which yt-dlp wrote over the item's: none where nothing gives it.
        const both = yield* probed(
          { ...episode, section_end: 759, duration: 5 },
          episode.webpage_url,
        );
        expect([both.offer.section, both.offer.duration]).toEqual([undefined, undefined]);
        expect(both.data).not.toHaveProperty("section_end");
      }),
  );

  // archiveorg.py keeps only the file a link names, merged into the item's
  // info, so it carries the item's page as its `webpage_url` and the id
  // `<identifier>/<file>`.  Hand-written from yt-dlp 2026.10.26's
  // archiveorg.py.
  it.effect(
    "offers an archive.org file probed by its own link under that link, never the item's",
    () =>
      Effect.gen(function* () {
        const item = "https://archive.org/details/ElephantsDream";
        const kept = yield* probed(
          {
            id: "ElephantsDream/ed_hd.avi",
            title: "Elephants Dream",
            extractor: "archiveorg",
            extractor_key: "ArchiveOrg",
            webpage_url: item,
            formats: [
              {
                format_id: "0",
                url: "https://archive.org/download/ElephantsDream/ed_hd.avi",
                ext: "avi",
                vcodec: "mpeg4",
                acodec: "mp3",
              },
            ],
          },
          `${item}/ed_hd.avi`,
        );
        expect(kept.offer.link).toBe(`${item}/ed_hd.avi`);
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
    "probes verbosely, for the player client in YouTube's format notes, saying that it needs no program of the computer's but at a site whose page may, and never keeps the tool's own debug lines, which hold its command line and proxy, in a failure",
    () =>
      Effect.gen(function* () {
        const { commands } = yield* probeWith({ stdout: [JSON.stringify(youtubeVideo)] });
        expect(commands[0]?.args).toContain("-v");
        expect(commands[0]?.needsNoPrograms).toBe(true);
        const link = "https://www.iq.com/play/a-show-19rrk2hav0";
        const mayRunOne = yield* probeWith({ stdout: [JSON.stringify(youtubeVideo)] }, { link });
        expect(mayRunOne.commands[0]?.needsNoPrograms).toBeUndefined();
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
    "gives YouTube's streamed sound 233 and 234 the codec ffprobe found and their direct twin's bitrate, and the video its views, from a captured anonymous YouTube probe",
    () =>
      Effect.gen(function* () {
        const capture = JSON.parse(
          nodeFs.readFileSync(new URL("captured/youtube-anonymous.json", import.meta.url), "utf8"),
        ) as { stdout: ReadonlyArray<string> };
        const { offer } = yield* probed(JSON.parse(capture.stdout.join("\n")) as object);
        expect(offer.views).toBe(139);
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

  it.effect(
    "tags each AI-dubbed sound track of a YouTube video and not its original, from a captured probe that marks the dubs only in their direct and streamed copies' links",
    () =>
      Effect.gen(function* () {
        const capture = JSON.parse(
          nodeFs.readFileSync(new URL("captured/youtube-ai-dubs.json", import.meta.url), "utf8"),
        ) as { stdout: ReadonlyArray<string> };
        const info = JSON.parse(capture.stdout.join("\n")) as { formats: ReadonlyArray<object> };
        // Whole, and with only the streamed copies, as when YouTube
        // withholds the direct ones.
        const streamed = info.formats.filter(
          (f) => (f as { protocol?: string }).protocol === "m3u8_native",
        );
        for (const formats of [info.formats, streamed]) {
          const { offer } = yield* probed({ ...info, formats });
          const sounds = offer.parts.filter((p) => p.kind === "sound");
          // The lecture's English original and the nine languages YouTube's
          // player lists as auto-dubbed.
          expect(sounds.map((p) => [p.id, p.original ?? false, p.aiDubbed ?? false])).toEqual([
            ["sound:en-us", true, false],
            ["sound:ar", false, true],
            ["sound:de-de", false, true],
            ["sound:fr-fr", false, true],
            ["sound:it", false, true],
            ["sound:iw", false, true],
            ["sound:ko", false, true],
            ["sound:nl-nl", false, true],
            ["sound:pl", false, true],
            ["sound:pt-br", false, true],
          ]);
          // Its id keeps YouTube's old code; its language is the current one.
          expect(sounds.find((p) => p.id === "sound:iw")?.language).toBe("he");
        }
      }),
  );

  // Hand-written, each modeled on what yt-dlp 2026.12.12 makes of such an
  // answer: youtube/_video.py's reading of a YouTube Music description and of
  // a video's Song and Artist rows, bandcamp.py, soundcloud.py's tracks and
  // sets, and YoutubeDL.py's `_fill_common_fields`, which cuts a line of
  // artists at its commas into `artists`, and joins a list into the line with
  // each name's own commas full-width.
  const facts = ["artists", "albumArtist", "releaseDate", "songTitle", "genre"] as const;
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
  it.effect.each([
    [
      "a YouTube Music song's artists one by one, and its release day",
      {
        title: "Slow Ash",
        track: "Slow Ash",
        artists: ["Ana", "Salt, Rain & Ember"],
        artist: "Ana, Salt\uff0c Rain & Ember",
        album: "Most Days",
        release_date: "20020513",
        release_year: 2023,
      },
      {
        artists: ["Ana", "Salt, Rain & Ember"],
        releaseDate: "2002-05-13",
        songTitle: "Slow Ash",
      },
    ],
    [
      "a music video's own song title, and no list for its one artist",
      {
        title: "Ana - First Light (Official Video)",
        track: "First Light",
        artists: ["Ana"],
        artist: "Ana",
      },
      { songTitle: "First Light" },
    ],
    [
      "a Bandcamp compilation's album artist, its line of artists never cut at a comma",
      {
        extractor_key: "Bandcamp",
        title: "Salt, Rain & Ember - Safehouse",
        track: "Safehouse",
        artist: "Salt, Rain & Ember",
        artists: ["Salt", "Rain & Ember"],
        album: "Winter Compilation",
        album_artist: "Diskotopia",
        album_artists: ["Diskotopia"],
        release_date: "20161207",
      },
      { albumArtist: "Diskotopia", releaseDate: "2016-12-07", songTitle: "Safehouse" },
    ],
    [
      "a SoundCloud song's genre as the site writes it, and not a playlist's maker as its album's artist",
      {
        extractor_key: "Soundcloud",
        title: "Uplifting",
        track: "Uplifting",
        genres: ["Dance, Trance"],
        genre: "Dance\uff0c Trance",
        album: "My favourites",
        album_type: "playlist",
        album_artist: "A listener",
        album_artists: ["A listener"],
      },
      { songTitle: "Uplifting", genre: "Dance, Trance" },
    ],
    ["nothing of an ordinary video", {}, {}],
  ] as const)("keeps %s", ([, says, kept]) =>
    Effect.gen(function* () {
      const { offer } = yield* probed({ ...youtubeVideo, ...says });
      expect(
        Object.fromEntries(
          facts.flatMap((f) => (offer.catalog[f] === undefined ? [] : [[f, offer.catalog[f]]])),
        ),
      ).toEqual(kept);
    }),
  );

  // Hand-written rows, each modeled on what yt-dlp's YouTube extractor
  // writes for such a stream (its `format_note`, `preference` and
  // `language`), for the watermark on its TikTok extractor, and for the AI
  // dub on yt-dlp 2026.10.10's -J of an auto-dubbed YouTube video
  // (2026-10-20).  A person's dub carries `acont=dubbed` where an AI dub's
  // link carries `acont=dubbed-auto` (captured/youtube-ai-dubs.json), and a
  // described track's `acont=descriptive`, as other YouTube clients read it;
  // yt-dlp calls such a streamed copy the original (its issue 16414).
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
            sound("140-1", {
              format_note: "French (FR), medium",
              language: "fr-FR",
              url: "https://rr1---sn-ab.googlevideo.com/videoplayback?xtags=acont%3Ddubbed%3Alang%3Dfr-FR",
            }),
            sound("140-2", { format_note: "Japanese original (default), medium", language: "ja" }),
            row("96-1", {
              format_note: "(original)",
              acodec: "mp4a.40.2",
              language: "ja",
              language_preference: 10,
              protocol: "m3u8_native",
              url: "https://manifest.googlevideo.com/api/manifest/hls_playlist/itag/96/sgoap/gir%3Dyes%3Bitag%3D140%3Bxtags%3Dacont%3Ddescriptive:lang%3Dja/playlist/index.m3u8",
            }),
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
        const described = offer.parts.find((p) => p.id === "sound:ja-desc");
        expect(described).toMatchObject({ language: "ja", audioDescription: true });
        expect(described).not.toHaveProperty("original");
        const spoken = offer.parts.find((p) => p.id === "sound:ja");
        expect(spoken).toMatchObject({ original: true });
        expect(spoken).not.toHaveProperty("audioDescription");
        expect(offer.parts.find((p) => p.id === "sound:en")).not.toHaveProperty("aiDubbed");
        // A person's dub is no AI dub.
        expect(offer.parts.find((p) => p.id === "sound:fr-fr")).not.toHaveProperty("aiDubbed");
      }),
  );

  // Bug: the core refuses a day no calendar has and a length below zero, and
  // with them the record.  Hand-written values: a site's text cut to eight
  // digits, and a database's empty date.
  it.effect("a video's date that no calendar has, and its length below zero, are not known", () =>
    Effect.gen(function* () {
      for (const upload_date of ["20190000", "20250230", "00000000"]) {
        const { offer } = yield* probed({ ...youtubeVideo, upload_date, duration: -1 });
        expect([upload_date, offer.catalog.date, offer.duration]).toEqual([
          upload_date,
          undefined,
          undefined,
        ]);
      }
    }),
  );

  // Bug: the core refused a record with such a size, and with it every update
  // of the list the video stood in.  Hand-written, modeled on yt-dlp
  // 2026.12.12's answer for commons.wikimedia.org's Big_Buck_Bunny_4K.webm.
  it.effect(
    "a stream whose site gives -1 for its bitrate is offered with no bitrate and no size",
    () =>
      Effect.gen(function* () {
        const stream = {
          format_id: "3",
          ext: "mp4",
          width: 1920,
          height: 1080,
          tbr: -1,
          filesize_approx: -79_319,
          url: "https://media.example.org/3.m3u8",
          protocol: "m3u8_native",
        };
        const { offer } = yield* probed({ ...youtubeVideo, formats: [stream] });
        const format = offer.formats[0];
        expect(format).toMatchObject({ id: "3", width: 1920, height: 1080 });
        expect(format).not.toHaveProperty("bitrate");
        expect(format).not.toHaveProperty("sizeApprox");
      }),
  );

  it.effect(
    "offers uploaded subtitles and the spoken language's automatic captions, never a machine translation, marking those in the spoken language",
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
            inSpokenLanguage: true,
            title: "English",
          },
          {
            id: "subtitle:en-x-np7-2puul7o",
            kind: "subtitle",
            language: "en",
            automatic: false,
            inSpokenLanguage: true,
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
            inSpokenLanguage: true,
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
        // A site whose captions name regions and scripts, with no `-orig`,
        // that says the item is spoken in Portuguese.
        const other = yield* probed({
          ...directMp4,
          language: "pt",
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
          {
            id: "subtitle:pt-br",
            kind: "subtitle",
            language: "pt-br",
            automatic: false,
            inSpokenLanguage: true,
          },
          { id: "subtitle:en-us", kind: "subtitle", language: "en-us", automatic: false },
          { id: "subtitle:zh-hans-x-auto", kind: "subtitle", language: "zh-hans", automatic: true },
        ]);
        expect(other.offer.formats.map((f) => f.id)).toContain("sub:en_US:vtt");
        expect(other.offer.outputs).toEqual(["media", "subtitles"]);
        // A language an extractor fills in whatever the item says marks none.
        for (const said of [
          { language: "und" },
          { language: "en", extractor_key: "PeerTube" },
          { language: "en", extractor_key: "Reddit" },
        ]) {
          const { offer: o } = yield* probed({
            ...directMp4,
            ...said,
            subtitles: { en: [{ ext: "vtt", url: "https://media.example.org/en.vtt" }] },
          });
          expect(
            o.parts.filter((p) => p.inSpokenLanguage === true),
            JSON.stringify(said),
          ).toEqual([]);
        }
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
        // Bug: with YouTube's code challenge unsolved, which only a newer
        // yt-dlp solves, and no media left, the look-up tried again shortly
        // without end.  Both lines from yt-dlp issue 17934.
        const unsolved =
          "WARNING: [youtube] aBcDeFgHiJk: n challenge solving failed: Some formats may be missing. Ensure you have a supported JavaScript runtime and challenge solver script distribution installed.";
        // The signature's warning, the challenge's other half, is hand-written
        // from yt-dlp's source (`_video.py`, 2026.12.12).
        const unsigned = unsolved.replace("n challenge", "Signature");
        // Bug: formats sent only by SABR, which only a newer yt-dlp may read,
        // failed the look-up for good.
        const streamed = sabrSkippedLine.replace("jNQXAC9IVRw", "aBcDeFgHiJk");
        for (const warned of [unsolved, unsigned, streamed]) {
          const none = {
            stderr: [
              warned,
              "ERROR: [youtube] aBcDeFgHiJk: Requested format is not available. Use --list-formats for a list of available formats",
            ],
            exit: 1,
          };
          const asked = yield* probeWith([{ stdout: [storyboards], stderr: [warned] }, none], {
            link: ytLink,
            own: "aBcDeFgHiJk",
          });
          // As a pasted link is looked up, which may turn out to be a list.
          const pasted = yield* probeWith(none, { link: ytLink, walk: { filters: [] } });
          for (const { result } of [asked, pasted])
            expect(errorOf(result)).toMatchObject({
              class: { _tag: "downloader", why: "unreadable" },
            });
        }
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
        const premiering = {
          stdout: [
            JSON.stringify({
              ...youtubeVideo,
              formats: [],
              live_status: "is_upcoming",
              release_timestamp: 1_794_009_600,
            }),
          ],
          stderr: ["WARNING: [youtube] aBcDeFgHiJk: Premieres in 2 days"],
        };
        const premiere = yield* probeWith(premiering, { link: ytLink, own: "aBcDeFgHiJk" });
        expect(premiere.commands).toHaveLength(1);
        // Bug: looked up by its link alone, it said no time.
        const worded = {
          stderr: ["ERROR: [youtube] aBcDeFgHiJk: Premieres in 2 days"],
          exit: 1,
        };
        const linked = yield* probeWith([worded, premiering], { link: ytLink });
        for (const { result } of [premiere, linked])
          expect(errorOf(result)).toMatchObject({
            code: "upcoming",
            class: { _tag: "not_yet", at: "2026-11-07T00:00:00Z" },
          });
        // Asked for its time, the site says to slow down, or asks for a person.
        for (const [then, why] of [
          [{ stderr: [clientFailed.replace("WARNING", "ERROR")], exit: 1 }, "rate_limited"],
          [
            {
              stdout: [storyboards],
              stderr: ["WARNING: [youtube] aBcDeFgHiJk: Sign in to confirm you’re not a bot."],
            },
            "bot_check",
          ],
        ] as const) {
          const refused = yield* probeWith([worded, then], { link: ytLink });
          expect(errorOf(refused.result)).toMatchObject({ code: why });
        }
      }),
  );

  it.effect("gives a live stream looked up to watch its live offer of moving playlists", () =>
    Effect.gen(function* () {
      // Hand-written, modeled on yt-dlp 2026.10.26's -J of a YouTube live
      // stream: muxed HLS formats 91-96 and 300-301, no duration.
      const hls = (id: string, height: number, tbr: number) => ({
        format_id: id,
        ext: "mp4",
        acodec: "mp4a.40.2",
        vcodec: "avc1.4d401f",
        width: Math.round((height * 16) / 9),
        height,
        tbr,
        url: `https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1794009600/id/live1/itag/${id}/playlist/index.m3u8`,
        manifest_url:
          "https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1794009600/id/live1/file/index.m3u8",
        protocol: "m3u8_native",
      });
      const { duration: _d, ...video } = youtubeVideo as typeof youtubeVideo & {
        duration?: number;
      };
      const live = {
        ...video,
        live_status: "is_live",
        is_live: true,
        formats: [hls("93", 360, 1000), hls("95", 720, 2800), hls("300", 720, 3100)],
      };
      const watched = yield* probeWith({ stdout: [JSON.stringify(live)] }, { watching: true });
      const probe = watched.result._tag === "Success" ? watched.result.value : undefined;
      const offer = probe?._tag === "probed" ? probe.probed.offer : undefined;
      expect(offer?.live).toBe("live");
      expect(offer?.duration).toBeUndefined();
      const media = offer?.formats.filter((f) => f.carries.includes("picture"));
      expect(media?.map((f) => [f.id, f.segmented, f.carries.length])).toEqual([
        ["93", true, 2],
        ["95", true, 2],
        ["300", true, 2],
      ]);
      // Any other look-up of it still fails as this release can't record it.
      const pasted = yield* probeError({ stdout: [JSON.stringify(live)] });
      expect(pasted).toMatchObject({ code: "live_not_supported_yet", class: { _tag: "final" } });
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

const fetchWith = (
  folder: string,
  script: Script | ReadonlyArray<Script>,
  picks: ReadonlyArray<Pick | ThumbnailPick>,
  opts: {
    readonly connections?: number;
    readonly spacing?: number;
    readonly range?: Range;
    readonly route?: Route;
    readonly info?: object;
    readonly ytdlp?: ToolRef;
    readonly ffmpeg?: ToolRef;
    readonly http?: HttpClient.HttpClient;
    readonly fresh?: true;
    readonly cookies?: string; // the sign-in's cookies.txt
    readonly fs?: (fs: FileSystem.FileSystem) => Partial<FileSystem.FileSystem>;
  } = {},
) => {
  const { commands, layer } = playback(script);
  const { progress, strategies, report } = recording();
  const base = runOf(500_000, opts.connections);
  const run: Run = {
    ...base,
    scratch: temp("ytdlp-scratch"),
    ...(opts.http === undefined ? {} : { http: opts.http }),
    ...(opts.cookies === undefined ? {} : { cookies: { file: opts.cookies } }),
    ...(opts.spacing === undefined ? {} : { spacing: fixed<number | undefined>(opts.spacing) }),
    tools: { ...base.tools, "yt-dlp": opts.ytdlp ?? ytdlpRef, ffmpeg: opts.ffmpeg ?? ffmpegRef },
  };
  return Effect.gen(function* () {
    const inst = yield* ytdlp.open({
      identity: { _tag: "anonymous" },
      route: opts.route ?? { _tag: "proxy", url: "http://127.0.0.1:8080" },
    });
    const data = keptData((opts.info ?? youtubeVideo) as unknown as { [k: string]: Json }, {
      version: "2026.10.26",
      signedIn: false,
    });
    const result = yield* Effect.exit(
      inst.fetch({
        data,
        picks,
        folder,
        ...(opts.range === undefined ? {} : { range: opts.range }),
        ...(opts.fresh === true ? { fresh: true } : {}),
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

describe("fetch", () => {
  it.effect(
    "yt-dlp reads a stream marked for FFmpeg itself, by the playlist its site gave, but none FFmpeg must cut or whose playlist yt-dlp can't take, and of one whose playlist isn't given only one it has pieces of",
    () =>
      Effect.gen(function* () {
        const stream = (id: string, more: object = {}) => ({
          format_id: id,
          url: `https://site.test/${id}.m3u8`,
          ext: "mp4",
          protocol: "m3u8",
          ...more,
        });
        const info = {
          id: "x",
          title: "X",
          formats: [
            stream("whole"),
            stream("moved"),
            stream("with-a-gap"),
            stream("cut", { downloader_options: { ffmpeg_args_out: ["-vf", "x"] } }),
            stream("of-playlists"),
            stream("late-init"),
            stream("two-inits"),
            stream("clock-restarts"),
            stream("encrypted"),
            stream("refused"),
            stream("refused-later"),
          ],
        };
        const segment = "#EXTINF:2,\ns.ts\n";
        const playlists: Readonly<Record<string, string>> = {
          "with-a-gap": `#EXT-X-GAP\n#EXTINF:2,\nlacking.ts\n${segment}${segment}`,
          "of-playlists": "#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n",
          "late-init": `${segment}#EXT-X-MAP:URI="i.mp4"\n${segment}`,
          "two-inits": `#EXT-X-MAP:URI="i.mp4"\n#EXT-X-MAP:URI="j.mp4"\n${segment}`,
          "clock-restarts": `#EXT-X-MAP:URI="i.mp4"\n${segment}#EXT-X-DISCONTINUITY\n${segment}`,
          encrypted: `#EXT-X-KEY:METHOD=SAMPLE-AES,URI="k"\n${segment}`,
        };
        const http = siteAnswering((_from, _to, url) => {
          const id = /([\w-]+)\.m3u8/.exec(url)![1]!;
          return id.startsWith("refused")
            ? new Response(null, { status: 403 })
            : id === "moved"
              ? new Response(null, {
                  status: 302,
                  headers: { location: "https://cdn.test/there/now.m3u8" },
                })
              : new Response(`#EXTM3U\n${playlists[id] ?? segment}#EXT-X-ENDLIST\n`);
        });
        const picks = info.formats.map((f) => ({ format: f.format_id, parts: ["picture"] }));
        const folder = yield* tempFolder;
        nodeFs.writeFileSync(path.join(folder, "refused-later.mp4.ytdl"), "{}");
        yield* fetchWith(folder, {}, picks, { info, http });
        const { formats } = JSON.parse(nodeFs.readFileSync(`${folder}/info.json`, "utf8")) as {
          formats: ReadonlyArray<{
            format_id: string;
            protocol: string;
            hls_media_playlist_data?: string;
          }>;
        };
        expect(
          formats
            .filter((f) => f.protocol === "m3u8_native")
            .map((f) => [f.format_id, f.hls_media_playlist_data?.match(/^https:.*$/gm)]),
        ).toEqual([
          ["whole", ["https://site.test/s.ts"]],
          ["moved", ["https://cdn.test/there/s.ts"]],
          ["with-a-gap", ["https://site.test/s.ts", "https://site.test/s.ts"]],
          ["refused-later", undefined],
        ]);
      }),
  );

  // Its site may answer with a page, or lose the connection, in the middle.
  it.effect(
    "a stream yt-dlp has pieces of keeps them when its playlist comes without its end",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        for (const end of ["", ".ytdl"])
          nodeFs.writeFileSync(
            path.join(folder, `hls.mp4.part${end}`.replace(".part.ytdl", ".ytdl")),
            "{}",
          );
        const { result, commands } = yield* fetchWith(
          folder,
          {},
          [{ format: "hls", parts: ["picture"] }],
          {
            info: {
              id: "x",
              title: "X",
              formats: [
                { format_id: "hls", url: "https://site.test/a.m3u8", ext: "mp4", protocol: "m3u8" },
              ],
            },
            http: siteAnswering(() => new Response("#EXTM3U\n#EXTINF:2,\ns.ts\n")),
          },
        );
        expect(errorOf(result)).toMatchObject({ code: "network" });
        expect(commands).toEqual([]);
        expect(nodeFs.readdirSync(folder)).toEqual(
          expect.arrayContaining(["hls.mp4.part", "hls.mp4.ytdl"]),
        );
      }),
  );

  // FFmpeg's lines are hand-written, modeled on what 9.1 prints at `level+info`;
  // the last of each stream comes after the one that says what it wrote.
  it.effect(
    "of streams FFmpeg reads in turn, one it wrote whole stays, and the one it was at is fetched again",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const file = (id: string) => `${folder}/${id}.mp4`;
        const stream = (id: string) => ({
          format_id: id,
          url: `https://site.test/${id}.m3u8`,
          ext: "mp4",
          protocol: "m3u8",
        });
        const info = { id: "x", title: "X", formats: [stream("one"), stream("two")] };
        const picks = info.formats.map((f) => ({ format: f.format_id, parts: ["picture"] }));
        const begins = [
          "[hls @ 0x1] [info] Opening 'https://site.test/0.ts' for reading",
          "[info] Input #0, hls, from 'https://site.test/a.m3u8':",
          "[info]   Program 0 ",
          "[info] Stream mapping:",
        ];
        const { result } = yield* fetchWith(
          folder,
          {
            stderr: [
              ...begins,
              "[out#0/mp4 @ 0x2] [info] video:9KiB audio:1KiB subtitle:0KiB other streams:0KiB",
              "[info] frame=  360 fps=0.0 q=-1.0 Lsize=      10KiB time=00:00:12.00",
              ...begins,
              "[hls @ 0x1] [warning] Segment 2 of playlist 0 failed too many times, skipping",
            ],
          },
          picks,
          { info },
        );
        expect(errorOf(result)).toMatchObject({ code: "network" });
        for (const id of ["one", "two"]) nodeFs.writeFileSync(file(id), "");
        let there: ReadonlyArray<boolean> = [];
        yield* fetchWith(
          folder,
          { started: () => (there = ["one", "two"].map((id) => nodeFs.existsSync(file(id)))) },
          picks,
          { info },
        );
        expect(there).toEqual([true, false]);
      }),
  );

  // The tools go on when Arroxy dies, and FFmpeg finishes a file with a hole in it
  // as a whole one, with nobody left to hear of the hole.
  it.effect("a stream FFmpeg finished while Arroxy wasn't there is fetched again", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const file = path.join(folder, "hls.mp4");
      const info = {
        id: "x",
        title: "X",
        formats: [
          { format_id: "hls", url: "https://site.test/a.m3u8", ext: "mp4", protocol: "m3u8" },
        ],
      };
      const picks = [{ format: "hls", parts: ["picture"] }];
      const started = yield* Deferred.make<void>();
      const first = yield* Effect.forkChild(
        fetchWith(
          folder,
          {
            started: () => Deferred.doneUnsafe(started, Effect.void),
            ended: () => new Promise(() => {}),
          },
          picks,
          { info },
        ),
      );
      yield* Deferred.await(started);
      yield* Fiber.interrupt(first);
      nodeFs.writeFileSync(file, "with a hole");
      let there: boolean | undefined;
      yield* fetchWith(folder, { started: () => (there = nodeFs.existsSync(file)) }, picks, {
        info,
      });
      expect(there).toBe(false);
    }),
  );

  // yt-dlp raises a stream's number for each whole piece, joined or not, and
  // deletes a piece's file last (yt-dlp 2026.12.12, downloader/fragment.py);
  // a file's name gets a full-width letter for one it can't hold.
  it("a stream's number counts only outside a join, and over several connections once the last piece it counts was seen and is gone", () => {
    const names = (pieces: ReadonlyArray<string>) => pieces.map((p) => `hls：1.mp4.part-Frag${p}`);
    const agrees = (
      connections: number,
      seen: ReadonlyArray<string>,
      ...pieces: ReadonlyArray<string>
    ) =>
      ytdlp
        .leaves({ data: {}, picks: [{ format: "hls:1", parts: [] }], connections })([
          "hls：1.mp4.part",
          "hls：1.mp4.ytdl",
          ...names(pieces),
        ])
        .find((l) => l.file === "hls：1.mp4.part")
        ?.beside?.agrees(
          `{"downloader": {"current_fragment": {"index": 2}, "extra_state": {}}}`,
          new Set(names(seen)),
        );
    expect(agrees(1, [], "3.part")).toBe(true);
    expect(agrees(1, [], "3")).toBe(false);
    expect(agrees(4, ["2.part"], "3.part", "4")).toBe(true);
    // The second's file still there, and one that may have no byte yet.
    expect(agrees(4, ["2.part"], "2.part", "3")).toBe(false);
    expect(agrees(4, ["3"], "3.part", "4")).toBe(false);
  });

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

  // Bug: under a 300 kB/s limit with Downloads at once 2 and 4 connections,
  // a YouTube download alone ran at about 580 kB/s: yt-dlp holds each of a
  // format's concurrent fragment downloads to --limit-rate, so the run went
  // at 4 times the share its downloader was given.
  it.effect(
    "keeps a run to its share of the speed limit: split among the connections where a pick is fetched in pieces, as a part of one file is, whole where every pick is one file",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        // The share the run is given is 500 000 bytes a second (`fetchWith`).
        const limitOf = (
          ids: ReadonlyArray<string>,
          opts: { readonly connections?: number; readonly range?: Range; readonly info?: object },
          script: Script = { stdout: [] },
        ) =>
          Effect.map(
            fetchWith(
              folder,
              script,
              ids.map((format) => ({ format, parts: ["picture"] })),
              opts,
            ),
            ({ commands }) => {
              // The run that fetches the media, past any run that only sizes it.
              const args =
                commands.find((x) => x.args.includes("--abort-on-unavailable-fragments"))?.args ??
                [];
              const at = (flag: string) =>
                args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
              return [at("--limit-rate"), at("--concurrent-fragments")];
            },
          );
        // 270 is fetched in pieces (HLS), 140 as one file (https); a run
        // fetches its formats one after another under one limit, so 140
        // beside 270 gets the split share too.
        expect(yield* limitOf(["270", "140"], { connections: 4 })).toEqual(["125000", "4"]);
        expect(yield* limitOf(["140"], { connections: 4 })).toEqual(["500000", "4"]);
        expect(yield* limitOf(["270"], {})).toEqual(["500000", undefined]);
        // A part of a stream, fetched by its own run of the pieces that cover it.
        const stream = {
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
              hls_media_playlist_data: [
                "#EXTM3U",
                "#EXT-X-TARGETDURATION:5",
                ...[0, 1, 2, 3].flatMap((n) => ["#EXTINF:5.000,", `seg${n}.ts`]),
                "#EXT-X-ENDLIST",
                "",
              ].join("\n"),
            },
          ],
        };
        expect(
          yield* limitOf(["hls-1"], {
            connections: 2,
            range: { from: 5_000, to: 15_000 },
            info: stream,
          }),
        ).toEqual(["250000", "2"]);
        // Bug: a part of a format served as one file ran at its connections'
        // count times its share: yt-dlp fetches a part as a byte-range
        // playlist, each concurrent piece held to the limit on its own.
        const index = `${folder}/index0.r0.bin`;
        expect(
          yield* limitOf(
            ["137"],
            { connections: 4, range: { from: 12_500, to: 30_000 } },
            {
              stdout: [`ARXFILE "r0" ${JSON.stringify(index)}`],
              contents: [[index, mp4Head(12)]],
            },
          ),
        ).toEqual(["125000", "4"]);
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
      // It began at 1000 bytes; after a dropped connection the site serves
      // 1500, which yt-dlp appended to what it had.
      let stitchedLeft: boolean | undefined;
      const { result } = yield* fetchWith(
        folder,
        [
          run(1000, 1500),
          { ...run(1500), started: () => (stitchedLeft = nodeFs.existsSync(file)) },
        ],
        [{ format: "137", parts: ["picture"] }],
      );
      expect(result).toMatchObject({ _tag: "Success", value: [{ format: "137" }] });
      // The second run starts with none of the stitched file to resume.
      expect(stitchedLeft).toBe(false);
      // A whole file's size goes with its download, so fetching it whole
      // once more, as Retry does, never compares it with an old one.
      expect(nodeFs.existsSync(`${folder}/sizes.json`)).toBe(false);
      // A file that changes again while it is fetched whole is tried later.
      if (result._tag === "Success") nodeFs.rmSync(result.value[0]!.path);
      const again = yield* fetchWith(
        folder,
        [run(1500, 1600), run(1800, 1900)],
        [{ format: "137", parts: ["picture"] }],
      );
      expect(errorOf(again.result)).toMatchObject({
        code: "changed_at_site",
        class: { _tag: "backoff" },
        params: { formats: ["137"] },
      });
    }),
  );

  // Bug: yt-dlp rewrites a DASH `.m4a` to another size once it is whole, so a
  // track finished before a pause was taken for a mix and fetched without end.
  it.effect("a track finished before a pause is kept while the others go on", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const [had, other] = [`${folder}/140-en.m4a`, `${folder}/140-de.m4a`];
      nodeFs.writeFileSync(had, "rewritten");
      nodeFs.writeFileSync(`${folder}/sizes.json`, '{"140-en":1000,"140-de":1000}');
      const track = (id: string) => ({
        format_id: id,
        ext: "m4a",
        container: "m4a_dash",
        protocol: "https",
        url: `https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback?id=${id}`,
        vcodec: "none",
        acodec: "mp4a.40.2",
      });
      const { commands, result } = yield* fetchWith(
        folder,
        {
          stdout: [
            `ARXFILE "140-en" ${JSON.stringify(had)}`,
            `ARXPROG {"status": "downloading", "downloaded_bytes": 1000, "total_bytes": 1000} "140-de"`,
            `ARXFILE "140-de" ${JSON.stringify(other)}`,
          ],
          sized: [[other, 900]],
        },
        [
          { format: "140-en", parts: ["sound:en"] },
          { format: "140-de", parts: ["sound:de"] },
        ],
        { info: { ...youtubeVideo, formats: [track("140-en"), track("140-de")] } },
      );
      expect(result._tag).toBe("Success");
      expect(commands).toHaveLength(1);
      expect(nodeFs.readFileSync(had, "utf8")).toBe("rewritten");
    }),
  );

  // Of 400 000 bytes kept of 1 000 000, all the site's own unless a row says
  // up to which byte they aren't.
  const whole = Uint8Array.from({ length: 1_000_000 }, (_, i) => (i * 31 + 5) % 251);
  const kept = whole.subarray(0, 400_000);
  const says =
    (headers: { readonly [h: string]: string }, size = "1000000", changedTo = 0) =>
    (from: number, upTo: number) => {
      const to = Math.min(upTo, whole.length - 1);
      return new Response(
        whole.slice(from, to + 1).map((b, i) => (from + i < changedTo ? b ^ 1 : b)),
        { status: 206, headers: { "content-range": `bytes ${from}-${to}/${size}`, ...headers } },
      );
    };
  const status = (code: number) => () => new Response(null, { status: code });
  const page = (code: number) => () =>
    new Response("<!doctype html><title>Sign in</title>", {
      status: code,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  const elsewhere = "https://cdn.example.org/137";
  // Two servers behind one address, each with a tag of its own.
  const balanced = (from: number, to: number, _: string, n: number) =>
    says({ etag: n % 2 === 0 ? '"b"' : '"a"' })(from, to);
  const day = (n: number) => `Thu, 0${n} Jan 2026 00:00:00 GMT`;
  const goesOn = "goes on";
  const over = "starts over";
  const waits = "waits with what it has";
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    [goesOn, "the version tag it gave", { tag: '"a"' }, says({ etag: '"a"' })],
    [over, "another version tag", { tag: '"a"' }, says({ etag: '"b"' })],
    [goesOn, "no tag but the same date", { date: day(1) }, says({ "last-modified": day(1) })],
    [over, "no tag but another date", { date: day(1) }, says({ "last-modified": day(2) })],
    [goesOn, "neither, with the same bytes", {}, says({})],
    [over, "neither, with other bytes near its start", {}, says({}, "1000000", 9)],
    [over, "neither, nor a size", {}, says({}, "*")],
    [goesOn, "another tag at each request", { tag: '"a"' }, balanced],
    [
      goesOn,
      "the time of its answer for a date",
      { date: day(1) },
      says({ "last-modified": day(2), date: day(2) }),
    ],
    [
      goesOn,
      "another address, which has the file",
      { tag: '"a"' },
      (from: number, to: number, url: string) =>
        url === elsewhere
          ? says({ etag: '"c"' })(from, to)
          : new Response(null, { status: 302, headers: { location: elsewhere } }),
    ],
    [over, "another size", { tag: '"a"' }, says({ etag: '"a"' }, "1000001")],
    [over, "the whole file for any part of it", { tag: '"a"' }, status(200)],
    [waits, "a refusal", undefined, status(403)],
    [goesOn, "a refusal, again after a look-up", { tag: '"a"', tried: true }, status(403)],
    [waits, "a refusal, as an expired link does", { tag: '"a"' }, status(403)],
    [waits, "that it is busy", undefined, status(503)],
    [goesOn, "that it is busy, again after a look-up", { at: undefined, tried: true }, status(503)],
    [
      over,
      "another version tag, then that it is busy",
      { tag: '"a"' },
      (from: number, to: number, _: string, n: number) =>
        n === 0 ? says({ etag: '"b"' })(from, to) : status(429)(),
    ],
    [waits, "a sign-in page", { tag: '"a"' }, page(200)],
    [
      goesOn,
      "the file, called a web page",
      { tag: '"a"' },
      says({ etag: '"a"', "content-type": "text/html" }),
    ],
    [
      waits,
      "it packed, though asked not to",
      { tag: '"a"' },
      says({ etag: '"a"', "content-encoding": "gzip" }),
    ],
    [
      over,
      "it packed, again after a look-up",
      { tag: '"a"', tried: true },
      says({ etag: '"a"', "content-encoding": "gzip" }),
    ],
  ] as const)("a stopped file %s when its site now gives %s", ([does, , noted, answer]) =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const [file, part] = [`${folder}/137.mp4`, `${folder}/137.mp4.part`];
      nodeFs.writeFileSync(part, kept);
      const size = 1_000_000;
      const at = "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback";
      nodeFs.writeFileSync(
        `${folder}/sizes.json`,
        JSON.stringify({ "137": noted === undefined ? size : { size, at, ...noted } }),
      );
      let met: string | undefined;
      yield* fetchWith(
        folder,
        {
          stdout: [`ARXFILE "137" ${JSON.stringify(file)}`],
          sized: [[file, 1]],
          started: () => (met = nodeFs.existsSync(part) ? goesOn : over),
        },
        [{ format: "137", parts: ["picture"] }],
        { http: siteAnswering(answer) },
      );
      expect(met ?? (nodeFs.existsSync(part) ? waits : "loses it")).toBe(does);
    }),
  );

  // Bug: it read as a file nothing was noted of, so it was deleted and came
  // again from its start.
  it.effect(
    "a stopped file whose notes can't be read for a moment is kept, its notes too, and goes on once they can",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const [file, part] = [`${folder}/137.mp4`, `${folder}/137.mp4.part`];
        const notes = `${folder}/sizes.json`;
        nodeFs.writeFileSync(part, kept);
        const noted = JSON.stringify({
          "137": {
            size: 1_000_000,
            at: "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback",
            tag: '"a"',
          },
        });
        nodeFs.writeFileSync(notes, noted);
        const met: Array<boolean> = [];
        const attempt = (held: boolean) =>
          fetchWith(
            folder,
            {
              stdout: [`ARXFILE "137" ${JSON.stringify(file)}`],
              sized: [[file, 1]],
              started: () => met.push(nodeFs.existsSync(part)),
            },
            [{ format: "137", parts: ["picture"] }],
            {
              http: siteAnswering(says({ etag: '"a"' })),
              // As Windows answers while antivirus holds the file.
              fs: (fs) => ({
                readFileString: (p, e) =>
                  held && p === notes
                    ? Effect.fail(
                        PlatformError.systemError({
                          _tag: "Busy",
                          module: "FileSystem",
                          method: "readFileString",
                          pathOrDescriptor: p,
                        }),
                      )
                    : fs.readFileString(p, e),
              }),
            },
          );
        expect(errorOf((yield* attempt(true)).result)).toMatchObject({
          code: "write",
          class: { _tag: "backoff" },
        });
        expect(nodeFs.existsSync(part)).toBe(true);
        expect(nodeFs.readFileSync(notes, "utf8")).toBe(noted);
        yield* attempt(false);
        expect(met).toEqual([true]);
      }),
  );

  // Bug: the note was never written again, so the stopped file read as one
  // nothing was noted of, was deleted and came again from its start.
  it.effect("a file whose first note was refused for a moment is noted as it goes on", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const [file, part] = [`${folder}/137.mp4`, `${folder}/137.mp4.part`];
      const notes = `${folder}/sizes.json`;
      let held = true;
      const refused = (method: string, p: string) =>
        Effect.fail(
          PlatformError.systemError({
            _tag: "Busy",
            module: "FileSystem",
            method,
            pathOrDescriptor: p,
          }),
        );
      const line = (done: number) =>
        `ARXPROG {"status": "downloading", "downloaded_bytes": ${done}, "total_bytes": 1000000} "137"`;
      yield* fetchWith(
        folder,
        {
          started: () => nodeFs.writeFileSync(part, kept),
          stdout: [line(1000), line(kept.length)],
          exit: 1,
        },
        [{ format: "137", parts: ["picture"] }],
        {
          // Asked for the file's tag, the site gives none, which would be a note of its own.
          http: siteAnswering(status(503)),
          // As Windows answers while antivirus holds the file: neither the
          // rename nor the write in place gets through.
          fs: (fs) => ({
            rename: (from, to) =>
              held && to === notes ? refused("rename", to) : fs.rename(from, to),
            writeFileString: (p, text, o) => {
              if (!held || p !== notes) return fs.writeFileString(p, text, o);
              held = false;
              return refused("writeFileString", p);
            },
          }),
        },
      );
      let goesOn: boolean | undefined;
      yield* fetchWith(
        folder,
        {
          stdout: [`ARXFILE "137" ${JSON.stringify(file)}`],
          sized: [[file, 1]],
          started: () => (goesOn = nodeFs.existsSync(part)),
        },
        [{ format: "137", parts: ["picture"] }],
        { http: siteAnswering(says({ etag: '"a"' })) },
      );
      expect(held).toBe(false);
      expect(goesOn).toBe(true);
    }),
  );

  // Bugs: a computer that started before its network was up lost what it had
  // at the second try, no site ever reached; and a site that lets yt-dlp in but
  // refuses the adapter's TLS handshake never got a second look.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["ENOTFOUND", "is kept, however often", { _tag: "backoff", noAnswer: true }, [0, 0, 0]],
    [
      "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION",
      "is kept until a look-up has gone through, then goes on",
      { _tag: "reprobe" },
      [0, 1, 1],
    ],
  ] as const)(
    "a stopped file of an older Arroxy whose site can't be asked for %s %s",
    ([code, , kind, runs]) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const file = `${folder}/137.mp4`;
        const part = `${file}.part`;
        nodeFs.writeFileSync(part, kept);
        nodeFs.writeFileSync(`${folder}/sizes.json`, '{"137":1000000}');
        const http = HttpClient.make((request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                cause: Object.assign(new Error("failed"), { code }),
              }),
            }),
          ),
        );
        let met = false;
        const script: Script = {
          started: () => {
            met ||= nodeFs.existsSync(part);
            nodeFs.rmSync(part, { force: true });
          },
          stdout: [`ARXFILE "137" ${JSON.stringify(file)}`],
          sized: [[file, 1]],
        };
        const tries = [];
        for (let i = 0; i < 3; i++)
          tries.push(
            yield* fetchWith(folder, script, [{ format: "137", parts: ["picture"] }], { http }),
          );
        expect(errorOf(tries[0]!.result)).toMatchObject({ class: kind });
        expect(tries.map((t) => t.commands.length)).toEqual(runs);
        // Kept until yt-dlp goes on from it.
        expect([met, nodeFs.existsSync(part)]).toEqual(
          code === "ENOTFOUND" ? [false, true] : [true, false],
        );
      }),
  );

  // Bug: the comparison used up each new link of a site whose links serve one
  // request, so yt-dlp was refused at every try.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    [
      "one request tells it's the same",
      { size: 1_000_000, at: "https://cdn.example.org/one", tag: '"a"' },
    ],
    ["an older Arroxy noted its size alone", 1_000_000],
  ] as const)(
    "a stopped file of a site whose links serve one request goes on at the second try, where %s",
    ([, noted]) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const file = `${folder}/0.mp4`;
        nodeFs.writeFileSync(`${file}.part`, kept);
        nodeFs.writeFileSync(`${folder}/sizes.json`, JSON.stringify({ "0": noted }));
        let used = false;
        const met: Array<boolean> = [];
        const http = siteAnswering((from, to) => {
          const answer = used ? status(403)() : says({ etag: '"a"' })(from, to);
          used = true;
          return answer;
        });
        const run: Script = {
          started: () => {
            used = !used;
            met.push(nodeFs.existsSync(`${file}.part`));
          },
          get exit() {
            return used ? 0 : 1;
          },
          get stderr() {
            return used ? [] : ["ERROR: unable to download video data: HTTP Error 403: Forbidden"];
          },
          get stdout() {
            return used
              ? [
                  `ARXPROG {"status": "downloading", "downloaded_bytes": 9, "total_bytes": 1000000} "0"`,
                  `ARXFILE "0" ${JSON.stringify(file)}`,
                ]
              : [];
          },
          get contents() {
            return used ? [[file, whole] as const] : [];
          },
        };
        // Each try has a link of its own, from a look-up before it.
        const attempt = Effect.suspend(() => {
          used = false;
          const format = { format_id: "0", ext: "mp4", protocol: "https" };
          const info = {
            ...youtubeVideo,
            formats: [{ ...format, url: "https://cdn.example.org/one" }],
          };
          return fetchWith(folder, run, [{ format: "0", parts: ["picture"] }], { http, info });
        });
        const first = yield* attempt;
        expect(errorOf(first.result)).toMatchObject({ class: { _tag: "reprobe" } });
        expect(nodeFs.statSync(`${file}.part`).size).toBe(kept.length);
        expect((yield* attempt).result._tag).toBe("Success");
        expect(met.every(Boolean)).toBe(true);
      }),
  );

  // Bug: a site that let yt-dlp in and refused the adapter's own requests made
  // a file start over at each pause, or never go on.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["always a refusal", { etag: '"a"' }, 0, status(403)],
    ["always that it is busy", { etag: '"a"' }, 0, status(429)],
    ["always a sign-in page", { etag: '"a"' }, 0, page(200)],
    ["no tag, and that it is busy after 3 requests a try", {}, 3, status(429)],
  ] as const)(
    "a file is fetched to its end, each byte once, where the site gives Arroxy's check %s",
    ([, headers, allowed, refusal]) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const file = `${folder}/0.mp4`;
        const part = `${file}.part`;
        let begun = false;
        let asked = 0;
        let told = () => {};
        const first = new Promise<void>((done) => (told = done));
        const http = siteAnswering((from, to) => {
          told();
          return begun && asked++ >= allowed ? refusal() : says(headers)(from, to);
        });
        // Each run goes on from what is there, and its connection drops after
        // a quarter of the file.
        let fetched = 0;
        let had = 0;
        const run: Script = {
          started: () => {
            begun = true;
            had = nodeFs.existsSync(part) ? nodeFs.statSync(part).size : 0;
            const upTo = Math.min(had + 250_000, whole.length);
            fetched += upTo - had;
            nodeFs.writeFileSync(part, whole.subarray(0, upTo));
            if (upTo === whole.length) nodeFs.renameSync(part, file);
          },
          // The first run lasts until the site was asked of the file, and what
          // is noted of the answer, if anything, is on the drive.
          ended: async () => {
            await first;
            for (let i = 0; i < 20; i++) await fsp.readdir(folder);
          },
          get exit() {
            return nodeFs.existsSync(file) ? 0 : 1;
          },
          get stderr() {
            return nodeFs.existsSync(file) ? [] : ["ERROR: [download] Got error: timed out"];
          },
          get stdout() {
            return [
              `ARXPROG {"status": "downloading", "downloaded_bytes": ${had + 1}, "total_bytes": 1000000} "0"`,
              ...(nodeFs.existsSync(file) ? [`ARXFILE "0" ${JSON.stringify(file)}`] : []),
            ];
          },
        };
        const format = { format_id: "0", ext: "mp4", protocol: "https" };
        const info = {
          ...youtubeVideo,
          formats: [{ ...format, url: "https://cdn.example.org/0" }],
        };
        let done = false;
        for (let i = 0; i < 9 && !done; i++) {
          asked = 0;
          const { result } = yield* fetchWith(folder, run, [{ format: "0", parts: ["picture"] }], {
            http,
            info,
          });
          done = result._tag === "Success";
        }
        expect(done).toBe(true);
        expect(fetched).toBe(whole.length);
        expect(Buffer.compare(nodeFs.readFileSync(file), whole)).toBe(0);
      }),
  );

  // Bug: a web page yt-dlp was given for the rest of a file was written over
  // it, and came out as the video.
  it.effect("a web page yt-dlp is given in the place of a file is never delivered as it", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const file = `${folder}/137.mp4`;
      const at = "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback";
      nodeFs.writeFileSync(`${file}.part`, kept);
      nodeFs.writeFileSync(
        `${folder}/sizes.json`,
        JSON.stringify({ "137": { size: 1_000_000, at, tag: '"a"' } }),
      );
      const run = (bytes: Uint8Array): Script => ({
        started: () => nodeFs.rmSync(`${file}.part`, { force: true }),
        stdout: [
          `ARXPROG {"status": "downloading", "downloaded_bytes": 192, "total_bytes": ${bytes.length}} "137"`,
          `ARXFILE "137" ${JSON.stringify(file)}`,
        ],
        contents: [[file, bytes]],
      });
      const { commands, result } = yield* fetchWith(
        folder,
        [run(new Uint8Array(192)), run(whole)],
        [{ format: "137", parts: ["picture"] }],
        { http: siteAnswering(says({ etag: '"a"' })) },
      );
      expect(result._tag).toBe("Success");
      expect(commands).toHaveLength(2);
      expect(Buffer.compare(nodeFs.readFileSync(file), whole)).toBe(0);
    }),
  );

  // Bug: the link used up by the check hid that the drive was full, and what
  // the run had half written was trusted.
  it.effect("a write that failed is told before another file's link that was used up", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const at = "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback";
      nodeFs.writeFileSync(`${folder}/137.mp4.part`, kept);
      nodeFs.writeFileSync(
        `${folder}/sizes.json`,
        JSON.stringify({ "137": { size: 1_000_000, at, tag: '"a"' } }),
      );
      const { result } = yield* fetchWith(
        folder,
        {
          stderr: [
            "ERROR: unable to download video data: HTTP Error 403: Forbidden",
            "ERROR: unable to write data: [Errno 28] No space left on device",
          ],
          exit: 1,
        },
        [
          { format: "137", parts: ["picture"] },
          { format: "140", parts: ["sound"] },
        ],
        { http: siteAnswering(says({ etag: '"a"' })) },
      );
      expect(errorOf(result)).toMatchObject({ code: "no_space" });
    }),
  );

  // As two servers behind one address that each keep to one client for a while.
  it.effect("a site's changing word starts a file over once, not at each pause", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const part = `${folder}/137.mp4.part`;
      const at = "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback";
      const met: Array<boolean> = [];
      nodeFs.writeFileSync(
        `${folder}/sizes.json`,
        JSON.stringify({ "137": { size: 1_000_000, at, tag: '"a"' } }),
      );
      for (const tag of ['"b"', '"c"', '"d"']) {
        nodeFs.writeFileSync(part, kept);
        yield* fetchWith(
          folder,
          {
            started: () => met.push(nodeFs.existsSync(part)),
            stdout: [
              `ARXPROG {"status": "downloading", "downloaded_bytes": 400001, "total_bytes": 1000000} "137"`,
            ],
            stderr: ["ERROR: [youtube] 1: HTTP Error 503: busy"],
            exit: 1,
          },
          [{ format: "137", parts: ["picture"] }],
          { http: siteAnswering(says({ etag: tag })) },
        );
      }
      expect(met).toEqual([false, true, true]);
    }),
  );

  // A link straight to a file, as yt-dlp's look-up gives one.
  const image = {
    extractor_key: "Generic",
    direct: true,
    formats: [
      {
        format_id: "0",
        ext: "unknown_video",
        url: "https://files.example.org/harbor.iso",
        protocol: "https",
      },
    ],
  };
  const imageOf = [{ format: "0", parts: ["file:1"] }];

  // Bug: a page that an expired link led to was written over what was there.
  it.effect("yt-dlp never goes on with a link straight to a file that gives a web page", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const part = `${folder}/0.unknown_video.part`;
      nodeFs.writeFileSync(part, kept);
      nodeFs.writeFileSync(
        `${folder}/sizes.json`,
        JSON.stringify({ "0": { size: 1_000_000, at: image.formats[0]!.url, tag: '"a"' } }),
      );
      for (let i = 0; i < 3; i++) {
        const { commands, result } = yield* fetchWith(
          folder,
          { started: () => nodeFs.writeFileSync(part, "<!doctype html>") },
          imageOf,
          { http: siteAnswering(page(200)), info: image },
        );
        expect(errorOf(result)).toMatchObject({ code: "media_url_refused" });
        expect(commands).toEqual([]);
      }
      expect(new Uint8Array(nodeFs.readFileSync(part))).toEqual(kept);
    }),
  );

  it.effect(
    "a file a link leads straight to comes with the length yt-dlp wrote, and with none where a fixup may rewrite it or yt-dlp says none",
    () =>
      Effect.gen(function* () {
        const bytesOf = (info: Readonly<Record<string, unknown>>, finished: string) =>
          Effect.gen(function* () {
            const folder = yield* tempFolder;
            const file = `${folder}/0.unknown_video`;
            const { result } = yield* fetchWith(
              folder,
              {
                stdout: [
                  `ARXPROG {"status": "finished"${finished}, "total_bytes": 9} "0"`,
                  `ARXFILE "0" ${JSON.stringify(file)}`,
                ],
                contents: [[file, new TextEncoder().encode("film")]],
              },
              imageOf,
              { http: siteAnswering(page(200)), info },
            );
            return result._tag === "Success" ? result.value.map((f) => f.bytes) : errorOf(result);
          });
        const counted = `, "downloaded_bytes": 7`;
        expect(yield* bytesOf(image, counted)).toEqual([7]);
        expect(yield* bytesOf(image, "")).toEqual([undefined]);
        expect(yield* bytesOf({ ...image, direct: false }, counted)).toEqual([undefined]);
      }),
  );

  // Bug: of a link good for its look-up alone, the page came out as the file.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each(["\n<!DOCTYPE html><title>Expired</title>", "<title>Expired</title>"])(
    "a page that comes for a link straight to a file is never the file: %j",
    (text) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const file = `${folder}/0.unknown_video`;
        const { result } = yield* fetchWith(
          folder,
          {
            stdout: [`ARXFILE "0" ${JSON.stringify(file)}`],
            contents: [[file, new TextEncoder().encode(text)]],
          },
          imageOf,
          { http: siteAnswering(page(200)), info: image },
        );
        expect(errorOf(result)).toMatchObject({
          code: "media_url_refused",
          class: { _tag: "reprobe" },
        });
        expect(nodeFs.existsSync(file)).toBe(false);
      }),
  );

  // Bug: a video's link that expired partway gave its page twice in a row, and
  // yt-dlp, which wrote it over what had come, took it for the whole video.
  it.effect("pages that come in place of a site's video and its sound are never kept as them", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const url = "https://files.example.org/harbor";
      const formats = [
        { format_id: "v", ext: "mp4", url, protocol: "https", vcodec: "avc1", acodec: "none" },
        { format_id: "a", ext: "m4a", url, protocol: "https", vcodec: "none", acodec: "mp4a" },
      ];
      const files = formats.map((f) => `${folder}/${f.format_id}.${f.ext}`);
      const expired = new TextEncoder().encode("<!doctype html><title>Expired</title>");
      const { result } = yield* fetchWith(
        folder,
        {
          stdout: formats.map((f, i) => `ARXFILE "${f.format_id}" ${JSON.stringify(files[i])}`),
          contents: files.map((f) => [f, expired]),
        },
        [
          { format: "v", parts: ["picture"] },
          { format: "a", parts: ["sound:en"] },
        ],
        { http: siteAnswering(page(200)), info: { extractor_key: "Example", formats } },
      );
      expect(errorOf(result)).toMatchObject({
        code: "media_url_refused",
        class: { _tag: "reprobe" },
      });
      expect(files.filter((f) => nodeFs.existsSync(f))).toEqual([]);
    }),
  );

  // A drop ends the run of such a link, and a file of gigabytes meets many.
  // Bug: at a site that can't continue a file, each began it again a second later.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["a second where bytes had come", 9, undefined, { _tag: "backoff", after: 1000 }],
    ["a second where it went on", 400_009, says({}), { _tag: "backoff", after: 1000 }],
    [
      "longer each time where it had to be begun again",
      9,
      says({}, "*"),
      { _tag: "backoff" },
      true,
    ],
    ["longer each time where the site began it again", 9, says({}), { _tag: "backoff" }],
    [
      "as after any failure where none had",
      undefined,
      undefined,
      { _tag: "backoff", noAnswer: true },
    ],
  ] as const)(
    "after a dropped connection a link straight to a file waits %s",
    ([, came, site, kind, fresh]) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        if (site !== undefined) {
          nodeFs.writeFileSync(`${folder}/0.unknown_video.part`, kept);
          nodeFs.writeFileSync(
            `${folder}/sizes.json`,
            JSON.stringify({ "0": { size: 1_000_000, at: image.formats[0]!.url } }),
          );
        }
        const { result } = yield* fetchWith(
          folder,
          {
            stdout:
              came === undefined
                ? []
                : [
                    `ARXPROG {"status": "downloading", "downloaded_bytes": ${came}, "total_bytes": 1000000} "0"`,
                  ],
            stderr: ["ERROR: \r[download] Got error: Connection reset by peer"],
            exit: 1,
          },
          imageOf,
          {
            info: image,
            ...(site === undefined ? {} : { http: siteAnswering(site) }),
            ...(fresh === undefined ? {} : { fresh }),
          },
        );
        expect(errorOf(result)).toHaveProperty("class", kind);
      }),
  );

  // Noted as the download began.  yt-dlp may have gone on by
  // A person's own link to a file, as the look-up left it.
  const link = "https://files.example.org/harbor.iso";
  const ownFile = {
    extractor_key: "Generic",
    direct: true,
    formats: [{ format_id: "0", ext: "unknown_video", url: link, protocol: "https" }],
    arroxy_file: { name: "harbor.iso", ending: "iso", sort: "disk_image" },
  };
  const held = (folder: string) => {
    const part = `${folder}/0.unknown_video.part`;
    nodeFs.writeFileSync(part, kept);
    nodeFs.writeFileSync(
      `${folder}/sizes.json`,
      JSON.stringify({ "0": { size: 1_000_000, at: link, tag: '"a"' } }),
    );
    return { part, file: `${folder}/0.unknown_video` };
  };
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    [undefined, "is the same at a new link", "yes", says({ etag: '"a"' })],
    ["another_file", "changed", "another", says({ etag: '"b"' })],
    ["cannot_continue", "can't start in the middle", "cannot", status(200)],
    ["not_noted", "has lost its notes", "unnoted", says({ etag: '"a"' })],
  ] as const)(
    "fails %s, keeping what it has, for a person's own file that %s, and says of its link: %s",
    ([code, , is, answer]) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const { part } = held(folder);
        if (is === "unnoted") nodeFs.rmSync(`${folder}/sizes.json`);
        const http = siteAnswering(answer);
        const picks = [{ format: "0", parts: ["file:1"] }];
        const link = "https://files.example.org/harbor.iso?key=2";
        const info = { ...image, formats: [{ ...image.formats[0]!, url: link }] };
        if (code !== undefined) {
          const { result, commands } = yield* fetchWith(folder, {}, picks, { http, info });
          expect(errorOf(result)).toMatchObject({ code, class: { _tag: "start_over" } });
          expect(commands).toEqual([]);
          expect(new Uint8Array(nodeFs.readFileSync(part))).toEqual(kept);
        }
        const says_ = yield* Effect.flatMap(
          ytdlp.open({ identity: { _tag: "anonymous" }, route: direct }),
          (inst) =>
            inst.continues!({
              data: info as unknown as Json,
              picks,
              folder,
              newLink: true,
              run: { ...runOf(), http },
            }),
        ).pipe(Effect.scoped, Effect.provide(playback({}).layer));
        expect(says_).toBe(is);
      }),
  );

  // A mirror dates and tags the same file its own way: told another's, it would
  // send the whole file over the part that is here.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["its tag", { at: link, tag: '"a"', date: day(2) }, '"a"'],
    ["its date, where its tag is a weak one", { at: link, tag: 'W/"a"', date: day(2) }, day(2)],
    ["the date yt-dlp's look-up had, where it gave Arroxy none", {}, day(1)],
  ] as const)(
    "where its site refuses Arroxy's check, a stopped file goes on only as the version the site knew by %s, said to no other address",
    ([, said, condition]) =>
      Effect.gen(function* () {
        for (const [url, sent] of [
          [`${link}?key=2`, condition],
          ["https://mirror.example.org/harbor.iso", undefined],
        ] as const) {
          const folder = yield* tempFolder;
          held(folder);
          const looked = { at: link, date: day(1) };
          nodeFs.writeFileSync(
            `${folder}/sizes.json`,
            JSON.stringify({ "0": { size: 1_000_000, spent: true, looked, ...said } }),
          );
          const { commands } = yield* fetchWith(folder, {}, [{ format: "0", parts: ["file:1"] }], {
            info: { ...ownFile, formats: [{ ...ownFile.formats[0]!, url }] },
          });
          expect(commands).toHaveLength(1);
          const told = JSON.parse(
            nodeFs.readFileSync(`${folder}/info.json`, "utf8"),
          ) as typeof ownFile;
          expect(told.formats[0]).toMatchObject({ url });
          expect((told.formats[0] as { http_headers?: object }).http_headers).toEqual(
            sent === undefined ? undefined : { "If-Range": sent },
          );
        }
      }),
  );

  // Bug: a site that said that the file had changed, and then refused the check
  // or was busy, had the new file's end joined to the old one's beginning.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([403, 429, 503])(
    "a person's own file that its site said had changed is never gone on from unchecked, as where the check meets %i",
    (code) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const { part } = held(folder);
        const picks = [{ format: "0", parts: ["file:1"] }];
        const changed = { http: siteAnswering(says({ etag: '"b"' })), info: ownFile };
        yield* fetchWith(folder, {}, picks, changed);
        const http = siteAnswering(status(code));
        for (let i = 0; i < 3; i++) {
          const { commands, result } = yield* fetchWith(folder, {}, picks, { http, info: ownFile });
          expect(commands).toEqual([]);
          expect(result._tag).toBe("Failure");
          const asked = yield* Effect.exit(
            Effect.flatMap(ytdlp.open({ identity: { _tag: "anonymous" }, route: direct }), (inst) =>
              inst.continues!({
                data: ownFile as unknown as Json,
                picks,
                folder,
                newLink: false,
                run: { ...runOf(), http },
              }),
            ).pipe(Effect.scoped, Effect.provide(playback({}).layer)),
          );
          if (code === 403) expect(asked).toEqual(Exit.succeed("cannot"));
          else expect(asked._tag).toBe("Failure");
        }
        expect(new Uint8Array(nodeFs.readFileSync(part))).toEqual(kept);
      }),
  );

  // Bug: the download's own link given again was asked as a new one, whose no was
  // noted nowhere, so its next look-up joined the two versions; and a new link's
  // no counted against the own link, which then began the file again.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([403, 429, 503])(
    "a link whose site said that the file had changed is never gone on from unchecked, however it was given, and no other link is held to it, as where the check meets %i",
    (code) =>
      Effect.gen(function* () {
        const picks = [{ format: "0", parts: ["file:1"] }];
        const at = (url: string) => ({
          ...ownFile,
          original_url: url,
          formats: [{ ...ownFile.formats[0]!, url }],
        });
        const [own, other] = [at(link), at("https://mirror.example.org/harbor.iso")];
        const [same, changed] = [says({ etag: '"a"' }), says({ etag: '"b"' }, "1000009")].map(
          siteAnswering,
        );
        const refusing = siteAnswering(status(code));
        const asked = (folder: string, info: object, newLink: boolean, http: typeof refusing) =>
          Effect.exit(
            Effect.flatMap(ytdlp.open({ identity: { _tag: "anonymous" }, route: direct }), (inst) =>
              inst.continues!({
                data: info as unknown as Json,
                picks,
                folder,
                newLink,
                run: { ...runOf(), http },
              }),
            ).pipe(Effect.scoped, Effect.provide(playback({}).layer)),
          );
        // Its own link given again, also after its site refused every check before.
        for (const refusedBefore of [false, true]) {
          const folder = yield* tempFolder;
          held(folder);
          if (refusedBefore)
            expect(yield* asked(folder, own, false, refusing)).toEqual(Exit.succeed("yes"));
          expect(yield* asked(folder, own, true, changed!)).toEqual(Exit.succeed("another"));
          const again = yield* asked(folder, own, false, refusing);
          if (code === 403) expect(again).toEqual(Exit.succeed("cannot"));
          else expect(again._tag).toBe("Failure");
          expect(yield* asked(folder, own, false, same!)).toEqual(Exit.succeed("yes"));
          expect(yield* asked(folder, own, false, refusing)).toEqual(Exit.succeed("yes"));
        }
        const folder = yield* tempFolder;
        held(folder);
        expect(yield* asked(folder, other, true, same!)).toEqual(Exit.succeed("yes"));
        const { result } = yield* fetchWith(folder, {}, picks, { http: changed!, info: other });
        expect(errorOf(result)).toMatchObject({ code: "another_file" });
        expect(yield* asked(folder, own, false, refusing)).toEqual(Exit.succeed("yes"));
      }),
  );

  // Bug: notes that antivirus held for a moment were taken for none and deleted,
  // so a good file could never go on again.  A folder in their place reads so.
  it.effect("what is noted of a file is waited for while it can't be read, and stays", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      held(folder);
      const [notes, aside] = [`${folder}/sizes.json`, `${folder}/aside`];
      const asked = Effect.exit(
        Effect.flatMap(ytdlp.open({ identity: { _tag: "anonymous" }, route: direct }), (inst) =>
          inst.continues!({
            data: ownFile as unknown as Json,
            picks: [{ format: "0", parts: ["file:1"] }],
            folder,
            newLink: false,
            run: { ...runOf(), http: siteAnswering(says({ etag: '"a"' })) },
          }),
        ).pipe(Effect.scoped, Effect.provide(playback({}).layer)),
      );
      nodeFs.renameSync(notes, aside);
      nodeFs.mkdirSync(notes);
      expect(errorOf(yield* asked)).toMatchObject({ code: "write", class: { _tag: "backoff" } });
      nodeFs.rmdirSync(notes);
      nodeFs.renameSync(aside, notes);
      expect(yield* asked).toEqual(Exit.succeed("yes"));
    }),
  );

  // yt-dlp goes on by itself after a dropped connection, unseen.
  it.effect(
    "a person's own file that changed while it came starts over only once that is said, never as the mix",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const { file, part } = held(folder);
        let changed = false;
        const script: Script = {
          started: () => {
            changed = true;
            nodeFs.rmSync(part, { force: true });
          },
          stdout: [`ARXFILE "0" ${JSON.stringify(file)}`],
          contents: [[file, whole]],
        };
        const picks = [{ format: "0", parts: ["file:1"] }];
        // Its bytes are the new version's wherever they are compared.
        const opts = {
          http: siteAnswering((from, to) => says({ etag: changed ? '"b"' : '"a"' })(from, to)),
          info: ownFile,
        };
        const said = { code: "another_file", class: { _tag: "start_over" } };
        const first = yield* fetchWith(folder, script, picks, opts);
        expect(errorOf(first.result)).toMatchObject(said);
        expect(first.commands).toHaveLength(1);
        const again = yield* fetchWith(folder, script, picks, opts);
        expect(errorOf(again.result)).toMatchObject(said);
        expect(again.commands).toHaveLength(0);
        const fresh = yield* fetchWith(folder, script, picks, { ...opts, fresh: true });
        expect(fresh.result._tag).toBe("Success");
      }),
  );

  // It came over one connection, so it is one version, whole, whatever its
  // site has by then.
  it.effect("a person's own file that changes at its site while it comes is kept", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const file = `${folder}/0.unknown_video`;
      let asked = 0;
      const { result, commands } = yield* fetchWith(
        folder,
        {
          stdout: [
            `ARXPROG {"status": "downloading", "downloaded_bytes": 1, "total_bytes": 1000000} "0"`,
            `ARXFILE "0" ${JSON.stringify(file)}`,
          ],
          contents: [[file, whole]],
          ended: async () => {
            for (let i = 0; i < 20; i++) await fsp.readdir(folder);
          },
        },
        [{ format: "0", parts: ["file:1"] }],
        {
          http: siteAnswering((from, to) =>
            says({ etag: asked++ === 0 ? '"a"' : '"b"' }, asked === 1 ? "1000000" : "1000009")(
              from,
              to,
            ),
          ),
          info: ownFile,
        },
      );
      expect(result._tag).toBe("Success");
      expect(commands).toHaveLength(1);
    }),
  );

  // As a run that went on from a part ends, and the core with it, before the
  // file is compared.
  it.effect("a person's own file found finished is compared before it is kept", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const { part, file } = held(folder);
      nodeFs.renameSync(part, file);
      const { result } = yield* fetchWith(
        folder,
        { stdout: [`ARXFILE "0" ${JSON.stringify(file)}`] },
        [{ format: "0", parts: ["file:1"] }],
        { http: siteAnswering(says({ etag: '"b"' }, "1000009")), info: ownFile },
      );
      expect(errorOf(result)).toMatchObject({ code: "another_file" });
    }),
  );

  // Bug: a new link to something else, which gives no such file, was said to
  // go on; and a look-up whose site named the file otherwise began it at 0.
  it.effect(
    "a new link is checked against what is there, whatever its file is called now, and the download's own goes on where only the check is refused",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const { part } = held(folder);
        const picks = [{ format: "0", parts: ["file:1"] }];
        const same = siteAnswering(says({ etag: '"a"' }));
        const asked = (info: object, http = same, newLink = true) =>
          Effect.flatMap(ytdlp.open({ identity: { _tag: "anonymous" }, route: direct }), (inst) =>
            inst.continues!({
              data: info as unknown as Json,
              picks,
              folder,
              newLink,
              run: { ...runOf(), http },
            }),
          ).pipe(Effect.scoped, Effect.provide(playback({}).layer));
        const named = { ...image, formats: [{ ...image.formats[0]!, ext: "mkv" }] };
        expect(yield* asked({ ...image, formats: [], direct: undefined })).toBe("another");
        expect(yield* asked(named)).toBe("yes");
        // One whose site refuses the check may lead to anything, however often;
        // one that is busy is asked later.
        const refusing = siteAnswering(status(403));
        for (let i = 0; i < 3; i++) expect(yield* asked(ownFile, refusing)).toBe("cannot");
        expect(yield* Effect.flip(asked(ownFile, siteAnswering(status(503))))).toMatchObject({
          class: { _tag: "backoff" },
        });
        // Bug: one whose site serves a part, but the whole file to who asks for
        // all the rest, as yt-dlp does, was taken, and lost what was here.
        const late = siteAnswering((from, to) =>
          to === Infinity ? status(200)() : says({ etag: '"a"' })(from, to),
        );
        const url = "https://mirror.example.org/harbor.iso";
        const mirror = {
          ...ownFile,
          original_url: url,
          formats: [{ ...ownFile.formats[0]!, url }],
        };
        expect(yield* asked(mirror, late)).toBe("cannot");
        // Bug: the download's own link, which still worked, was said to have
        // stopped working where its site serves the tool alone.
        const before = nodeFs.readFileSync(`${folder}/sizes.json`, "utf8");
        expect(yield* asked(ownFile, refusing, false)).toBe("yes");
        nodeFs.writeFileSync(`${folder}/sizes.json`, before);
        // What is there is known to be of two versions: no link can go on from
        // it, and none is another file's for that.
        const notes = `${folder}/sizes.json`;
        const noted = nodeFs.readFileSync(notes, "utf8");
        nodeFs.writeFileSync(notes, JSON.stringify({ "0": { size: 1_000_000, mixed: true } }));
        expect(yield* asked(ownFile)).toBe("mixed");
        expect(yield* asked(ownFile, same, false)).toBe("mixed");
        nodeFs.writeFileSync(notes, noted);
        let met = false;
        yield* fetchWith(folder, { started: () => (met = nodeFs.existsSync(part)) }, picks, {
          http: same,
          info: named,
        });
        expect(met).toBe(true);
      }),
  );
  it.effect("a file begun again goes before yt-dlp starts, finished or not", () =>
    Effect.gen(function* () {
      for (const finished of [false, true]) {
        const folder = yield* tempFolder;
        const { part, file } = held(folder);
        if (finished) nodeFs.renameSync(part, file);
        let met: boolean | undefined;
        yield* fetchWith(
          folder,
          { started: () => (met = nodeFs.existsSync(part) || nodeFs.existsSync(file)) },
          [{ format: "0", parts: ["file:1"] }],
          { info: ownFile, fresh: true },
        );
        expect(met).toBe(false);
      }
    }),
  );

  // Noted as the download began: the tag "a".  yt-dlp may have gone on by
  // itself, so a finished file is compared once more.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    [2, "another tag", { tag: '"a"' }, says({ etag: '"b"' })],
    [1, "another tag at each request", { tag: '"a"' }, balanced],
    [
      1,
      "no size and the time of its answer for a date",
      { date: day(1) },
      says({ "last-modified": day(2), date: day(2) }, "*"),
    ],
    [1, "a refusal, as a link that works once", { tag: '"a"' }, status(403)],
    [1, "a sign-in page", { tag: '"a"' }, page(200)],
    [
      1,
      "it packed, though asked not to",
      { tag: '"a"' },
      says({ etag: '"b"', "content-encoding": "gzip" }),
    ],
  ] as const)(
    "runs yt-dlp %i time(s) for a file whose site at its end gives %s",
    ([runs, , noted, atEnd]) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const file = `${folder}/137.mp4`;
        nodeFs.writeFileSync(`${file}.part`, kept);
        const at = "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback";
        nodeFs.writeFileSync(
          `${folder}/sizes.json`,
          JSON.stringify({ "137": { size: 1_000_000, at, ...noted } }),
        );
        const atStart = says(
          "tag" in noted ? { etag: noted.tag } : { "last-modified": noted.date },
        );
        let begun = false;
        const { commands, result } = yield* fetchWith(
          folder,
          {
            started: () => {
              begun = true;
              nodeFs.rmSync(`${file}.part`, { force: true });
            },
            stdout: [`ARXFILE "137" ${JSON.stringify(file)}`],
            contents: [[file, whole]],
          },
          [{ format: "137", parts: ["picture"] }],
          { http: siteAnswering((...asked) => (begun ? atEnd : atStart)(...asked)) },
        );
        expect(result._tag).toBe("Success");
        expect(commands).toHaveLength(runs);
      }),
  );

  // Bug: on Windows, where a program still had the old file open, yt-dlp went
  // on from it and the two were joined.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["an unfinished", "137.mp4.part", 0, "Busy"],
    ["a finished", "137.mp4", 1, "Busy"],
    ["a finished", "137.mp4", 1, "gone only once it is closed"],
  ] as const)(
    "waits while the drive keeps %s file of another version, then fetches it whole",
    ([, name, ran, how]) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const file = `${folder}/137.mp4`;
        const old = `${folder}/${name}`;
        nodeFs.writeFileSync(old, name === "137.mp4" ? whole : kept);
        const at = "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback";
        nodeFs.writeFileSync(
          `${folder}/sizes.json`,
          JSON.stringify({ "137": { size: 1_000_000, at, tag: '"a"' } }),
        );
        let met = true;
        const script = {
          started: () => (met = nodeFs.existsSync(old)),
          stdout: [`ARXFILE "137" ${JSON.stringify(file)}`],
          contents: [[file, whole]] as const,
        };
        const http = siteAnswering(says({ etag: '"b"' }));
        const picks = [{ format: "137", parts: ["picture"] }];
        const waits = yield* fetchWith(folder, script, picks, {
          http,
          fs: (fs) => ({
            remove: (p, o) =>
              p === old && how !== "Busy"
                ? Effect.void
                : p === old
                  ? Effect.fail(
                      PlatformError.systemError({
                        _tag: "Busy",
                        module: "FileSystem",
                        method: "remove",
                        pathOrDescriptor: p,
                      }),
                    )
                  : fs.remove(p, o),
          }),
        });
        expect(errorOf(waits.result)).toMatchObject({ code: "write", class: { _tag: "backoff" } });
        expect(waits.commands).toHaveLength(ran);
        expect((yield* fetchWith(folder, script, picks, { http })).result._tag).toBe("Success");
        expect(met).toBe(false);
      }),
  );

  it.effect("of a video's files, only the one that changed is deleted and starts over", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const at = "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback";
      const note = { size: 1_000_000, at, tag: '"a"' };
      for (const name of ["137.mp4", "140.m4a", "251-1.webm"])
        nodeFs.writeFileSync(`${folder}/${name}.part`, kept);
      nodeFs.writeFileSync(
        `${folder}/sizes.json`,
        JSON.stringify({ "137": note, "140": note, "251-1": note }),
      );
      yield* fetchWith(
        folder,
        { stderr: ["ERROR: [youtube] 1: HTTP Error 503: busy"], exit: 1 },
        [
          { format: "137", parts: ["picture"] },
          { format: "140", parts: ["sound"] },
          { format: "251-1", parts: ["sound:de"] },
        ],
        {
          http: siteAnswering((from, to, url) =>
            says({ etag: '"a"' }, url.includes("itag=140") ? "1000001" : "1000000")(from, to),
          ),
        },
      );
      expect(nodeFs.readdirSync(folder).filter((n) => n.endsWith(".part"))).toEqual([
        "137.mp4.part",
        "251-1.webm.part",
      ]);
      const noted = JSON.parse(nodeFs.readFileSync(`${folder}/sizes.json`, "utf8")) as object;
      expect(Object.keys(noted).toSorted()).toEqual(["137", "251-1"]);
    }),
  );

  it.effect(
    "fails a run that exits 0 without every picked file, and a failed run by its ERROR line, each naming the format that didn't come",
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
          format: "140",
        });
        const refused = yield* fetchWith(
          folder,
          {
            stdout: [`ARXFILE "137" ${JSON.stringify(`${folder}/137.mp4`)}`],
            stderr: ["ERROR: unable to download video data: HTTP Error 403: Forbidden"],
            exit: 1,
          },
          [
            { format: "137", parts: ["picture"] },
            { format: "140", parts: ["sound:en"] },
          ],
        );
        expect(errorOf(refused.result)).toMatchObject({
          code: "media_url_refused",
          class: { _tag: "reprobe" },
          format: "140",
        });
      }),
  );
});

describe("fetch of a range, subtitles and a thumbnail", () => {
  const readJson = (file: string) =>
    Effect.promise(() => fsp.readFile(file, "utf8")).pipe(Effect.map((t) => JSON.parse(t)));

  // Bug: the FFmpeg yt-dlp hands a stream to waits on a silent site without end,
  // so the download kept its slot, and everything behind it waited.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    ["goes silent fails, to be tried again", false],
    ["still brings something, however slowly, goes on", true],
  ] as const)("a stream FFmpeg reads whose site %s", ([, comes]) =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const part = path.join(folder, "hls.mp4.part");
      let size = 1000;
      const started = yield* Deferred.make<void>();
      const info = {
        id: "a",
        title: "a",
        extractor_key: "Site",
        formats: [
          { format_id: "hls", url: "https://site.test/a.m3u8", ext: "mp4", protocol: "m3u8" },
        ],
      };
      const fetching = yield* Effect.forkChild(
        fetchWith(
          folder,
          {
            sized: [[part, size]],
            started: () => Deferred.doneUnsafe(started, Effect.void),
            ended: () => new Promise(() => {}),
          },
          [{ format: "hls", parts: ["video"] }],
          {
            info,
            // Answered at once, so that the test's clock alone decides when.
            fs: () => ({
              readDirectory: (f) => Effect.sync(() => nodeFs.readdirSync(f)),
              stat: (f) =>
                f.endsWith(".part")
                  ? Effect.sync(() => ({ size: BigInt(size), mtime: Option.none() }) as never)
                  : Effect.sync(() => ({ size: 1n, mtime: Option.none() }) as never),
            }),
          },
        ),
      );
      yield* Deferred.await(started);
      for (let minute = 0; minute < 11; minute++) {
        if (comes && minute % 9 === 0) size++;
        yield* TestClock.adjust("1 minute");
      }
      if (comes) return expect(fetching.pollUnsafe()).toBeUndefined();
      const { result } = yield* Fiber.join(fetching);
      expect(result).toMatchObject({
        _tag: "Failure",
        cause: {
          reasons: [{ error: { code: "network", class: { _tag: "backoff" }, format: "hls" } }],
        },
      });
    }),
  );
  it.effect("a subtitles run that goes silent fails with the tracks that came", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const fileOf = (tag: string) => `${folder}/subtitle.${tag}.vtt`;
      const started = yield* Deferred.make<void>();
      const track = (tag: string) => [{ url: `https://site.test/${tag}.vtt`, ext: "vtt" }];
      const fetching = yield* Effect.forkChild(
        fetchWith(
          folder,
          {
            writes: [fileOf("de")],
            started: () => Deferred.doneUnsafe(started, Effect.void),
            ended: () => new Promise(() => {}),
          },
          ["de", "en"].map((tag) => ({ format: `sub:${tag}:vtt`, parts: [`subtitle:${tag}`] })),
          {
            info: {
              id: "a",
              title: "a",
              extractor_key: "Site",
              formats: [],
              subtitles: { de: track("de"), en: track("en") },
            },
            // Answered at once, so that the test's clock alone decides when.
            fs: () => ({
              readDirectory: (f) => Effect.sync(() => nodeFs.readdirSync(f)),
              stat: () => Effect.sync(() => ({ size: 1n, mtime: Option.none() }) as never),
            }),
          },
        ),
      );
      yield* Deferred.await(started);
      for (let minute = 0; minute < 11; minute++) yield* TestClock.adjust("1 minute");
      const { result } = yield* Fiber.join(fetching);
      expect(errorOf(result)).toMatchObject({
        code: "network",
        fetched: [{ parts: ["subtitle:de"], path: fileOf("de") }],
      });
    }),
  );

  // FFmpeg 8.1 and older don't verify a certificate unless told to, and the
  // build macOS ships is 8.1; none knows the option at an http:// address.
  it.effect(
    "the FFmpeg yt-dlp hands a stream to checks its certificate over https alone, and has no way around a route it can't take",
    () =>
      Effect.gen(function* () {
        const roots = "/data/my tools/cacert.pem";
        const folder = yield* tempFolder;
        const stream = (id: string, url: string, more = {}) => ({
          format_id: id,
          ext: "mp4",
          protocol: "m3u8",
          url,
          ...more,
        });
        const ran = (route: Route) =>
          fetchWith(
            folder,
            { stdout: [`ARXFILE "s" ${JSON.stringify(`${folder}/s.mp4`)}`] },
            [{ format: "s", parts: ["video"] }],
            {
              route,
              ytdlp: { ...ytdlpRef, files: { ...ytdlpRef.files, "ca-certificates": roots } },
              info: {
                id: "a",
                title: "a",
                extractor_key: "Site",
                formats: [
                  stream("s", "https://site.test/a.m3u8"),
                  stream("cut", "https://site.test/b.m3u8", {
                    downloader_options: { ffmpeg_args: ["-ss", "5"] },
                  }),
                  stream("plain", "http://site.test/a.m3u8"),
                ],
              },
            },
          ).pipe(Effect.map((r) => flag(r.commands[0]?.args, "--downloader-args").join(" ")));
        expect(yield* ran({ _tag: "direct" })).not.toContain("-http_proxy");
        const { formats } = JSON.parse(nodeFs.readFileSync(`${folder}/info.json`, "utf8")) as {
          formats: ReadonlyArray<{ downloader_options?: { ffmpeg_args: ReadonlyArray<string> } }>;
        };
        const checks = ["-tls_verify", "1", "-ca_file", roots];
        expect(formats.map((f) => f.downloader_options?.ffmpeg_args)).toEqual([
          checks,
          ["-ss", "5", ...checks],
          undefined,
        ]);
        expect(yield* ran({ _tag: "proxy", url: "socks5://127.0.0.1:1080" })).toContain(
          "ffmpeg_i:-http_proxy http://127.0.0.1:9",
        );
      }),
  );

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

  // yt-dlp's -J repeats its best format's own fields at the info's top
  // level, its chunk size among them, and downloads each format as the info
  // under that format (YoutubeDL.process_video_result: `new_info.update(fmt)`).
  // A head read that inherits the chunk size reads its Range, then asks on
  // from past its end: "Conflicting range. (start=65536 > end=65535)".  From
  // yt-dlp 2026.12.12 each of the part's pieces inherits it too.
  it.effect(
    "reads a part's head and its pieces as exactly the Ranges it asks, inheriting no chunk size or pieces the info repeats at its top",
    () =>
      Effect.gen(function* () {
        const capture = JSON.parse(
          nodeFs.readFileSync(new URL("captured/youtube-clip.json", import.meta.url), "utf8"),
        ) as { stdout: ReadonlyArray<string> };
        const top = JSON.parse(capture.stdout[0]!) as { downloader_options?: object };
        expect(top.downloader_options).toEqual({ http_chunk_size: 10_485_760 });
        const folder = yield* tempFolder;
        yield* fetchWith(folder, partScripts(folder, mp4Head(12)), picks, {
          range: part,
          info: {
            ...youtubeVideo,
            downloader_options: top.downloader_options,
            fragments: [{ url: "https://rr3---sn-q4fl6n6s.googlevideo.com/videoplayback/sq/0" }],
          },
        });
        const { formats, ...info } = (yield* infoOf(folder, "index0")) as {
          formats: Array<Record<string, unknown>>;
        } & Record<string, unknown>;
        expect(formats.map((f) => ({ ...info, ...f })["downloader_options"])).toEqual([
          undefined,
          undefined,
        ]);
        expect(formats.map((f) => ({ ...info, ...f })["fragments"])).toEqual([
          undefined,
          undefined,
        ]);
        expect(formats.map((f) => (f["http_headers"] as Record<string, string>)["Range"])).toEqual([
          "bytes=0-65535",
          "bytes=0-65535",
        ]);
        const pieces = (yield* infoOf(folder, "pieces")) as {
          formats: Array<Record<string, unknown>>;
        } & Record<string, unknown>;
        expect(pieces.formats).toHaveLength(2);
        for (const f of pieces.formats)
          expect({ ...pieces, ...f }).not.toHaveProperty("downloader_options");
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

  // By this word the browser's own download of the file is given up.
  it.effect("says the size a file's site named as it sent it, never the one its look-up did", () =>
    Effect.gen(function* () {
      const folder = yield* tempFolder;
      const url = "https://kites.example/plans.zip";
      const info = {
        id: "plans",
        title: "plans",
        direct: true,
        webpage_url: url,
        extractor: "generic",
        extractor_key: "Generic",
        ext: "zip",
        _type: "video",
        formats: [{ format_id: "0", url, ext: "zip", protocol: "https", filesize: 80_000_000 }],
      };
      // A page in its place names no length, or its own.
      const came = (total: string) =>
        Effect.map(
          fetchWith(
            folder,
            { stdout: [`ARXPROG {"status": "downloading", "downloaded_bytes": 4096${total}} "0"`] },
            [{ format: "0", parts: ["file"] }],
            { info, fresh: true },
          ),
          ({ progress }) => progress.map((p) => [p.total, p.served]),
        );
      expect(yield* came("")).toEqual([[80_000_000, undefined]]);
      expect(yield* came(`, "total_bytes": 4096`)).toEqual([[4096, 4096]]);
      expect(yield* came(`, "total_bytes": 80000000`)).toEqual([[80_000_000, 80_000_000]]);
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
                  format: "flv-1",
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
        // A site refusing this network refuses it every request.
        const refused = [
          "ERROR: [youtube] aBcDeFgHiJk: Unable to download webpage: HTTP Error 403: Forbidden",
        ];
        const blocked = yield* fetchWith(folder, { stderr: refused, exit: 1 }, pick);
        expect(errorOf(blocked.result)).toMatchObject({
          class: { _tag: "cooldown", on: "site", blocked: true },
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

  // Bug: yt-dlp stops at the first track it can't get, so one the site refused
  // lost those before it and those after.  Its words are 2026.12.12's, whose own
  // stop `fetch.tools.test.ts` checks.
  it.effect(
    "a subtitle track whose link the site refuses costs no other: the rest are asked for again, at the site's spacing, and each that came stays, until a rate limit, which asks for no more",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const track = (tag: string) => [
          { ext: "vtt", url: `https://media.example.org/${tag}.vtt` },
        ];
        const info = {
          ...youtubeVideo,
          automatic_captions: {},
          subtitles: { de: track("de"), en: track("en"), fr: track("fr") },
        };
        const picks = ["de", "en", "fr"].map((l) => ({
          format: `sub:${l}:vtt`,
          parts: [`subtitle:${l}`],
        }));
        const fileOf = (l: string) => `${folder}/subtitle.${l}.vtt`;
        const failed = (status: string) => ({
          writes: [fileOf("de")],
          stderr: [`ERROR: Unable to download video subtitles for 'en': HTTP Error ${status}`],
          exit: 1,
        });
        const refused = yield* fetchWith(
          folder,
          [failed("403: Forbidden"), { writes: [fileOf("fr")] }],
          picks,
          { info, spacing: 1500 },
        );
        expect(errorOf(refused.result)).toMatchObject({
          code: "subtitle_url_refused",
          class: { _tag: "reprobe" },
          fetched: [
            { parts: ["subtitle:de"], path: fileOf("de") },
            { parts: ["subtitle:fr"], path: fileOf("fr") },
          ],
        });
        expect(refused.commands).toHaveLength(2);
        for (const { args } of refused.commands)
          expect(args[args.indexOf("--sleep-subtitles") + 1]).toBe("1.5");
        const asked = JSON.parse(
          yield* Effect.promise(() => fsp.readFile(`${folder}/info.subtitles.json`, "utf8")),
        );
        expect(Object.keys(asked.subtitles)).toEqual(["fr"]);
        // Its limit is what the call ends with, though it refused one before.
        const limit = {
          stderr: ["ERROR: Unable to download video subtitles for 'fr': HTTP Error 429: Too Many"],
          exit: 1,
        };
        const limited = yield* fetchWith(folder, [failed("403: Forbidden"), limit], picks, {
          info,
        });
        expect(limited.commands).toHaveLength(2);
        expect(errorOf(limited.result)).toMatchObject({
          code: "rate_limited",
          fetched: [{ parts: ["subtitle:de"] }],
        });
        const atOnce = yield* fetchWith(folder, failed("429: Too Many Requests"), picks, { info });
        expect(atOnce.commands).toHaveLength(1);
      }),
  );

  // Hand-written, modeled on yt-dlp 2026.10.26's extractors: NetEase Cloud
  // Music gives the words in its answer, beside a translation, and QQ Music,
  // ZingMP3 and Bilibili's audio give `origin`, some as a link.
  it.effect(
    "a song's words are offered as their site serves them, never as a subtitle or in a translation, and fetched alone",
    () =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        const lrc = (more: object) => [{ ext: "lrc", ...more }];
        const linked = lrc({ url: "https://media.example.org/words.lrc" });
        for (const [subtitles, words] of [
          [
            {
              lyrics_merged: lrc({ data: "[00:01.00]A line / Une ligne" }),
              lyrics: lrc({ data: "[00:01.00]A line" }),
              lyrics_translated: lrc({ data: "[00:01.00]Une ligne" }),
            },
            { data: "[00:01.00]A line" },
          ],
          [{ origin: linked }, linked[0]],
        ] as const) {
          const info = { ...youtubeVideo, automatic_captions: {}, subtitles };
          const { offer } = yield* probed(info);
          expect(offer.lyrics).toBeDefined();
          expect(offer.parts.filter((p) => p.kind === "subtitle")).toEqual([]);
          const file = `${folder}/subtitle.lyrics.lrc`;
          const got = yield* fetchWith(
            folder,
            { writes: [file] },
            [{ format: offer.lyrics!, parts: [] }],
            { info },
          );
          expect(got.result).toMatchObject({ value: [{ parts: [], path: file }] });
          const loaded = JSON.parse(
            yield* Effect.promise(() => fsp.readFile(`${folder}/info.lyrics.json`, "utf8")),
          );
          expect(loaded.subtitles).toEqual({ lyrics: [expect.objectContaining(words)] });
          // One a power cut left half written is found, so it is fetched whole.
          const picks = [{ format: offer.lyrics!, parts: [] }];
          expect(
            ytdlp.leaves({ data: info, picks, connections: 1 })(["subtitle.lyrics.lrc.part"]),
          ).toHaveLength(1);
        }
        const { offer } = yield* probed({
          ...youtubeVideo,
          subtitles: { lyrics_translated: lrc({ data: "[00:01.00]Une ligne" }) },
        });
        expect(offer.lyrics).toBeUndefined();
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
        expect(proxyOf(args)).toBe("http://127.0.0.1:8080");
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
      // A site refusing this network refuses it every request.
      const blocked = yield* fetchWith(
        folder,
        { stderr: ["ERROR: Unable to download webpage: HTTP Error 403: Forbidden"], exit: 1 },
        [{ thumbnail: "3" }],
      );
      expect(errorOf(blocked.result)).toMatchObject({
        class: { _tag: "cooldown", on: "site", blocked: true },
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
// The site refusing this network.
const blocked = { _tag: "cooldown", on: "site", blocked: true } as const;
const errorLines: ReadonlyArray<readonly [string, string, string | DownloaderClass]> = [
  [
    "ERROR: [youtube] aBcDeFgHiJk: Video unavailable. This video contains content from Example Records, who has blocked it in your country on copyright grounds",
    "blocked_in_country",
    "final",
  ],
  // The site refusing this network, held as a cooldown, worded as a block,
  // never a sign-in: lines modeled on Rumble's and Vimeo's answers to a VPN
  // exit (2026-12-18) and on yt-dlp's own words (vimeo.py, 2026.11.23).
  [
    "ERROR: [generic] Unable to download webpage: HTTP Error 403: Forbidden (caused by <HTTPError 403: Forbidden>)",
    "page_refused",
    blocked,
  ],
  [
    'ERROR: [vimeo] 76979871: Got HTTP Error 403 when using impersonate target "chrome". If you are using a data center IP or VPN/proxy, your IP may be blocked',
    "page_refused",
    blocked,
  ],
  // Vimeo's advice to install what impersonates a browser is no block.
  [
    'ERROR: [vimeo] 76979871: This request has been blocked due to its TLS fingerprint. Install a required impersonation dependency if possible, or else if you are okay with compromising your security/cookies, try replacing "https:" with "http:" in the input URL. If you are using a data center IP or VPN/proxy, your IP may be blocked.',
    "yt_dlp_error",
    { _tag: "downloader", why: "unreadable" },
  ],
  // A manifest's 403 is the network's, never the site refusing it.
  [
    "ERROR: [generic] Unable to download f4m manifest: HTTP Error 403: Forbidden",
    "network",
    "backoff",
  ],
  // Bilibili's 412 turns the connection away, which its cookies pass: a
  // sign-in is asked for (yt-dlp issue 14830).
  [
    "ERROR: [BiliBili] BV1bK411W797: Unable to download webpage: HTTP Error 412: Precondition Failed (caused by <HTTPError 412: Precondition Failed>)",
    "page_turned_away",
    { _tag: "downloader", why: "turned_away" },
  ],
  [
    "ERROR: [BiliBiliSpaceVideo] 3494380876859618: Request is blocked by server (412), please wait and try later.",
    "page_turned_away",
    { _tag: "downloader", why: "turned_away" },
  ],
  // A block by the person's own network or country, which yt-dlp says a VPN
  // gets past: never the site refusing it.
  [
    "ERROR: [generic] Access to this webpage has been blocked by Indian censorship. Use a VPN or proxy server (with --proxy) to route around it.",
    "network",
    { _tag: "backoff", noAnswer: true },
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
    { _tag: "downloader", why: "turned_away", bot: true },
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
  // Hand-written from yt-dlp's source (2026d6f, 2026-12-22): YouTube's own
  // reason, which is the site's word, and the login helper's advice, which
  // every other extractor ends a wall it met or guessed at with.
  [
    "ERROR: [youtube] aBcDeFgHiJk: Please sign in. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies. Also see  https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies  for tips on effectively exporting YouTube cookies",
    "sign_in",
    { _tag: "wall", reason: "sign_in" },
  ],
  [
    "ERROR: [TikTok] 7300000000000000000: TikTok is requiring login for access to this content. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies",
    "sign_in",
    { _tag: "downloader", why: "refused" },
  ],
  [
    "ERROR: [twitter] 1900000000000000000: NSFW tweet requires authentication. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies",
    "age_restricted",
    { _tag: "wall", reason: "age" },
  ],
  // Bug: X no longer taking a sign-in's cookies read as a page a newer
  // yt-dlp would read.  The line as yt-dlp issue 17950 quotes it, its id
  // replaced.
  [
    "ERROR: [twitter] 1900000000000000000: Error(s) while querying API: Could not authenticate you; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U",
    "sign_in",
    { _tag: "downloader", why: "refused" },
  ],
  [
    "ERROR: [Instagram] DgPp9LYDPXF: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in. If it is not, then use --cookies-from-browser or --cookies for the authentication.",
    "sign_in",
    { _tag: "downloader", why: "refused" },
  ],
  [
    "ERROR: [PornHub] ph5f0000000000: Redirection detected; the video may be deleted or require login",
    "sign_in",
    { _tag: "downloader", why: "refused" },
  ],
  // The advice after a reason of its own changes nothing of the reason.
  [
    "ERROR: [youtube] aBcDeFgHiJk: Private video. Please sign in to verify that you may see it. Use --cookies-from-browser or --cookies for the authentication.",
    "gone",
    "gone",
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
  // Bug: these sites' common answers read as a yt-dlp that needs an update,
  // or as a refusal with no reason.  Hand-written from yt-dlp's source
  // (2026.12.12, each site's own extractor), but Commons' line, from a run of
  // 2026-12-24, VK's community's (issue 6238), Kick's (issue 17917) and
  // Pornhub's 410 (issue 16729).
  [
    "ERROR: [BiliBili] 1ab: You have exceeded the rate limit. Try again later",
    "rate_limited",
    "cooldown",
  ],
  [
    "ERROR: [BilibiliSpaceVideo] 1: Request is rejected by server (352)",
    "page_turned_away",
    { _tag: "downloader", why: "turned_away" },
  ],
  [
    "ERROR: [BiliBili] 1ab: This video may be deleted or geo-restricted. You might want to try a VPN or a proxy server (with --proxy)",
    "removed_or_geo",
    { _tag: "downloader", why: "answered" },
  ],
  [
    "ERROR: [twitch:stream] a: Failed to download m3u8 information: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)",
    "not_live",
    "final",
  ],
  [
    "ERROR: [twitter:spaces] A: Twitter Space ended but not downloadable yet",
    "live_processing",
    { _tag: "not_yet", liveRecording: true },
  ],
  [
    "ERROR: [twitch:vod] 1: Your account does not have access to this subscriber-only content",
    "members_only",
    { _tag: "wall", reason: "members" },
  ],
  [
    "ERROR: [vk] -1_2: You are trying to log in from an unusual location. You should confirm ownership at vk.com to log in with this IP.",
    "account_check",
    "account_check",
  ],
  ["ERROR: [vk] -1_2: The video -1_2 is not available in your region.", "geo_restricted", "final"],
  ["ERROR: [kick:vod] a: NOT_FOUND: Requested resource not found", "removed", "gone"],
  [
    "ERROR: [soundcloud] a/b: Unable to download JSON metadata: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)",
    "removed",
    "gone",
  ],
  [
    "ERROR: [wikimedia.org] A.webm: Unable to extract video info; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.",
    "no_video_info",
    { _tag: "downloader", why: "answered" },
  ],
  [
    "ERROR: [PornHub] ph1: Unable to download webpage: HTTP Error 410: Gone (caused by <HTTPError 410: Gone>)",
    "page_refused",
    { _tag: "cooldown", on: "site", blocked: true },
  ],
  [
    "ERROR: [Reddit] a: Your IP address is unable to access the Reddit API",
    "page_turned_away",
    { _tag: "downloader", why: "turned_away" },
  ],
  // Hand-written from `vimeo.py` and `pornhub.py` (2026.12.12), the last
  // as issue 16450 quotes it.
  [
    "ERROR: [vimeo] 1: Cannot download embed-only video without embedding URL. Please call yt-dlp with the URL of the page that embeds this video.",
    "embedded_only",
    "final",
  ],
  [
    "ERROR: [vimeo] 1: This video is protected by a password, use the --video-password option",
    "password_needed",
    "final",
  ],
  [
    "ERROR: [Wistia] 1: This content is password-protected. Use the --video-password option",
    "password_needed",
    "final",
  ],
  [
    "ERROR: [PornHub] ph1: Unable to extract title; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.",
    "page_turned_away",
    { _tag: "downloader", why: "turned_away" },
  ],
  // YouTube's API refusing how yt-dlp asked, which a newer one mends: never
  // the end of every channel's downloads, as another site's 400 is of a post's.
  [
    "ERROR: [youtube:tab] @channel page 2: Unable to download API page: HTTP Error 400: Bad Request (caused by <HTTPError 400: Bad Request>)",
    "http_status",
    { _tag: "downloader", why: "unreadable" },
  ],
  // yt-dlp's 0 is also a page whose data it didn't find (tiktok.py).
  [
    "ERROR: [TikTok] 1: Video not available, status code 10231; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.",
    "status_code",
    { _tag: "downloader", why: "answered" },
  ],
  [
    "ERROR: [TikTok] 1: Video not available, status code 0; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.",
    "yt_dlp_error",
    { _tag: "downloader", why: "unreadable" },
  ],
  // A name that didn't resolve, with the host the core asks the name
  // servers about when the line names one.  Hand-written: the first modeled
  // on the bug report's line from yt-dlp 2026.10.26 on macOS, its cause on
  // urllib3 2's; then Windows', glibc's (Linux) and curl's words, the last
  // as yt-dlp's impersonation gives them.
  [
    "ERROR: [generic] 123: Unable to download webpage: HTTPSConnection(host='www.no-such-host-arroxy-check.invalid', port=443): Failed to resolve 'www.no-such-host-arroxy-check.invalid' ([Errno 8] nodename nor servname provided, or not known) (caused by TransportError(\"HTTPSConnection(host='www.no-such-host-arroxy-check.invalid', port=443): Failed to resolve 'www.no-such-host-arroxy-check.invalid' ([Errno 8] nodename nor servname provided, or not known)\"))",
    "unresolved",
    {
      _tag: "backoff",
      noAnswer: true,
      unresolved: { host: "www.no-such-host-arroxy-check.invalid" },
    },
  ],
  [
    "ERROR: [generic] 123: Unable to download webpage: HTTPSConnection(host='example.invalid', port=443): Failed to resolve 'example.invalid' ([Errno 11001] getaddrinfo failed)",
    "unresolved",
    { _tag: "backoff", noAnswer: true, unresolved: { host: "example.invalid" } },
  ],
  [
    "ERROR: [generic] Unable to download webpage: <urlopen error [Errno -2] Name or service not known> (caused by TransportError('<urlopen error [Errno -2] Name or service not known>'))",
    "unresolved",
    { _tag: "backoff", noAnswer: true, unresolved: {} },
  ],
  [
    "ERROR: [Reddit] 6rrwyj: Unable to download webpage: Failed to perform, curl: (6) Could not resolve host: www.reddit.comm. See https://curl.se/libcurl/c/libcurl-errors.html first for more details. (caused by <TransportError: Failed to perform, curl: (6) Could not resolve host: www.reddit.comm.>)",
    "unresolved",
    { _tag: "backoff", noAnswer: true, unresolved: { host: "www.reddit.comm." } },
  ],
  [
    "ERROR: [generic] Unable to download webpage: <urlopen error [Errno 61] Connection refused> (caused by TransportError('<urlopen error [Errno 61] Connection refused>'))",
    "network",
    noAnswer,
  ],
  ["ERROR: The read operation timed out. Giving up after 10 retries", "network", noAnswer],
  // yt-dlp 2026.12.12 given no retries, its connection cut in the middle.
  [
    "ERROR: \r[download] Got error: 2097152 bytes read, 1048576 more expected",
    "network",
    "backoff",
  ],
  // Hand-written from yt-dlp 2026.11.23's requests handler, which raises a
  // TLS failure as CertificateVerifyError and a refused tunnel as
  // ProxyError, each with requests' own text: a network that intercepts
  // TLS and a proxy that refused got no answer from the site; the site's own
  // expired certificate is its trouble, as other failed downloads are.
  [
    "ERROR: [generic] Unable to download webpage: HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by SSLError(SSLCertVerificationError(1, '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self-signed certificate in certificate chain (_ssl.c:1010)'))) (caused by CertificateVerifyError(\"HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by SSLError(SSLCertVerificationError(1, '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self-signed certificate in certificate chain (_ssl.c:1010)')))\"))",
    "network",
    noAnswer,
  ],
  [
    "ERROR: [generic] Unable to download webpage: HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by ProxyError('Unable to connect to proxy', OSError('Tunnel connection failed: 403 Forbidden'))) (caused by ProxyError(\"HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by ProxyError('Unable to connect to proxy', OSError('Tunnel connection failed: 403 Forbidden')))\"))",
    "network",
    noAnswer,
  ],
  [
    "ERROR: [generic] Unable to download webpage: HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by SSLError(SSLCertVerificationError(1, '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: certificate has expired (_ssl.c:1010)'))) (caused by CertificateVerifyError(\"HTTPSConnectionPool(host='x.test', port=443): Max retries exceeded with url: / (Caused by SSLError(SSLCertVerificationError(1, '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: certificate has expired (_ssl.c:1010)')))\"))",
    "network",
    "backoff",
  ],
  ["ERROR: fragment 12 not found, unable to continue", "network", "backoff"],
  // Hand-written, modeled on yt-dlp's `TransportError` text for a name that
  // didn't resolve and a site that answered it is unavailable: only the
  // first got no answer, which the core asks the name servers about (a host
  // that doesn't exist) and otherwise treats as no answer.
  [
    "ERROR: [youtube] aBcDeFgHiJk: Unable to download API JSON: <urlopen error [Errno 8] nodename nor servname provided, or not known> (caused by TransportError('<urlopen error [Errno 8] nodename nor servname provided, or not known>'))",
    "unresolved",
    { _tag: "backoff", noAnswer: true, unresolved: {} },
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
  // Bug: YouTube's clear answers read as a page only a newer yt-dlp could
  // read.  Each line as people's logs in yt-dlp's tracker have it (issues
  // 10427, 16507, 16072 and 9688, read 2026-12-22), the ids replaced.
  [
    "ERROR: [youtube] aBcDeFgHiJk: This video is only available to Music Premium members",
    "premium_only",
    { _tag: "wall", reason: "premium" },
  ],
  [
    "ERROR: [youtube] aBcDeFgHiJk: This live event has ended.",
    "live_processing",
    { _tag: "not_yet", liveRecording: true },
  ],
  ["ERROR: [youtube:tab] @channel: The channel is not currently live", "not_live", "final"],
  [
    "ERROR: [youtube:tab] PLaBcDeFgHiJk: Unable to download API page: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)",
    "no_files",
    "final",
  ],
  // Hand-written from yt-dlp's source (2026.12.12, `_video.py`).
  [
    "ERROR: [youtube] aBcDeFgHiJk: All player responses are invalid. Your IP is likely being blocked by Youtube",
    "page_turned_away",
    { _tag: "downloader", why: "turned_away" },
  ],
  // Bug: Instagram's limit on signed-out visitors read as a post only
  // signed-in people see, and was never tried again.  Hand-written from
  // yt-dlp's source (2026.12.12, `instagram.py`).
  [
    "ERROR: [Instagram] DgPp9LYDPXF: The webpage request was redirected to the login page. You have exceeded the rate-limit for accessing posts anonymously. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies",
    "page_turned_away",
    { _tag: "downloader", why: "turned_away" },
  ],
  // Bug: an ended live stream whose recording YouTube was still making
  // failed as one no downloader could read.  Line as yt-dlp gave it for a
  // stream that had just ended (2026-12-16).
  [
    "ERROR: [youtube] jfKfPfyJRdk: This live stream recording is not available.",
    "live_processing",
    { _tag: "not_yet", liveRecording: true },
  ],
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
  // Bug: a video YouTube hides on a school's or an office's network read as
  // removed there.  Line as quoted in yt-dlp's issue 15168.
  [
    "ERROR: [youtube] aBcDeFgHiJk: Video unavailable. This video is restricted. Please check the Google Workspace administrator and/or the network administrator restrictions.",
    "restricted_here",
    "final",
  ],
  // Bug: a post TikTok refuses this network waited for a newer yt-dlp.  Line as
  // yt-dlp 2026.12.12 gave it, signed out and signed in (2026-12-24).
  [
    "ERROR: [TikTok] 7446214857139752222: Your IP address is blocked from accessing this post",
    "gone_or_closed",
    { _tag: "downloader", why: "turned_away" },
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
  // A share that stalls: the drive's, not the network's "timed out".
  ["ERROR: Unable to download video: [Errno 60] Operation timed out", "write", "backoff"],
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
    // Only a refusal of this network is a block; a site asking to slow down never is.
    expect((got as { class?: { blocked?: unknown } }).class?.blocked).toBe(
      (want as { blocked?: true }).blocked,
    );
  });

  // Bug: every line no row knows read as a yt-dlp that needs an update.
  // Hand-written from yt-dlp's source (2026.12.12, `twitter.py`, `tiktok.py`,
  // `ExtractorError`), but the crash, as Rumble's reader gave it (issue 15048).
  it("a look-up's line no row knows is the site's answer, in its words, where yt-dlp expected it, and a broken yt-dlp where it asks for a report or crashed; a download's is never the site's", () => {
    const line = "ERROR: [twitter:spaces] A: Twitter Space ended and replay is disabled";
    expect(classify([line], true)).toMatchObject({
      class: { why: "answered" },
      said: "Twitter Space ended and replay is disabled",
    });
    expect(classify([line])).toMatchObject({ class: { why: "unreadable" } });
    for (const broken of [
      "ERROR: [TikTok] 1: Unable to extract universal data for rehydration; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.",
      "ERROR: 'bool' object has no attribute 'get'",
    ])
      expect(classify([broken], true)).toMatchObject({ class: { why: "unreadable" } });
  });

  // The first as Pornhub's reader gives it (issue 14812), the second from
  // `iqiyi.py`, which runs that program for every video.
  it("one site's words are read so at that site alone, and a video Pornhub refuses every quality of is this network's refusal", () => {
    const needs =
      "PhantomJS not found, Please download it from https://phantomjs.org/download.html";
    expect(classify([`ERROR: [PornHub] ph1: ${needs}`], true)).toMatchObject({
      class: { why: "turned_away" },
    });
    expect(classify([`ERROR: [iq.com] a: ${needs}`], true)).toMatchObject({
      class: { why: "answered" },
    });
    const none =
      "ERROR: [PornHub] ph1: No video formats found!; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.";
    const refused =
      "WARNING: [PornHub] ph1: Failed to download m3u8 information: HTTP Error 410: Gone";
    expect(classify([refused, none], true)).toMatchObject({ class: { blocked: true } });
    expect(classify([none], true)).toMatchObject({ class: { why: "unreadable" } });
  });

  // Hand-written from yt-dlp's source (2026.12.12, `common.py`).
  // Bug: one expired link to a file held every other download at its site.
  it("a refused link that names a file, a video's too, is told from a page's refusal and from one by a reader of the site's own", () => {
    const classOf = (link: string, extractor = "generic") => {
      const e = probeFailed({
        stderr: [`ERROR: [${extractor}] Unable to download webpage: HTTP Error 403: Forbidden`],
        reading: { extractor, link },
      });
      return e._tag === "engine_error" ? e.class : e;
    };
    const blocked = { _tag: "cooldown", on: "site", blocked: true };
    for (const link of [
      "https://share.test/d/photos.zip?key=1",
      "https://share.test/one.iso",
      "https://share.test/CLIP.MP4?key=1",
      "https://share.test/song.mp3",
    ])
      expect(classOf(link)).toEqual({ ...blocked, oneFile: true });
    for (const [link, extractor] of [
      ["https://share.test/watch/1", "generic"],
      ["https://share.mov/watch?file=clip.mp4", "generic"],
      ["https://rumble.com/clip.mp4", "Rumble"],
    ] as const)
      expect(classOf(link, extractor)).toEqual({ ...blocked, host: new URL(link).host });
  });

  // Hand-written from yt-dlp's source (2026.12.12, `youtube/_video.py`,
  // `vimeo.py`).
  it("a break asked for at a page's video names the video's host, YouTube's own for its player on other sites, and one packed with its page too", () => {
    for (const [extractor, link, host] of [
      ["youtube", "https://www.youtube-nocookie.com/embed/aBcDeFgHiJk", "www.youtube.com"],
      ["vimeo", "https://player.vimeo.com/video/1#__youtubedl_smuggle=%7B%7D", "player.vimeo.com"],
    ] as const)
      expect(
        probeFailed({
          stderr: [`ERROR: [${extractor}] 1: HTTP Error 429: Too Many Requests`],
          reading: { extractor, link },
        }),
      ).toMatchObject({ class: { _tag: "cooldown", host } });
  });

  // Hand-written from yt-dlp's source (2026.12.12, `common.py`, `vimeo.py`).
  it("a look-up that failed at a page's video names the video's link, but not one that needs its page, nor where its reader failed before naming one", () => {
    const stopped = (extractor: string, link: string, line: string) =>
      (probeFailed({ stderr: [line], reading: { extractor, link } }) as { stoppedAt?: string })
        .stoppedAt;
    const age = "Sign in to confirm your age";
    const video = "https://www.youtube.com/watch?v=aBcDeFgHiJk";
    expect(stopped("youtube", video, `ERROR: [youtube] aBcDeFgHiJk: ${age}`)).toBe(video);
    expect(stopped("generic", "https://example.org/post", `ERROR: [youtube] ${age}`)).toBe(
      undefined,
    );
    const packed =
      "https://player.vimeo.com/video/1#__youtubedl_smuggle=%7B%22referer%22%3A+%22https%3A%2F%2Fexample.org%2F%22%7D";
    expect(stopped("vimeo", packed, "ERROR: [vimeo] 1: This video is protected")).toBe(undefined);
  });

  // Hand-written from yt-dlp's source (2026.12.12: `twitter.py`, `reddit.py`,
  // `imgur.py`, `instagram.py`, `facebook.py`).
  it("a look-up's line saying a post has no video is nothing found, not the site's refusal, but where yt-dlp asks for a report of it", () => {
    for (const line of [
      "ERROR: [twitter] 1: No video could be found in this tweet",
      "ERROR: [Reddit] a: No media found",
      "ERROR: [Imgur] a: a is not a video or animated image",
      "ERROR: [Instagram] a: There is no video in this post",
      "ERROR: [patreon] 1: No supported media found in this post",
    ])
      expect(classify([line], true)).toMatchObject({ class: { why: "nothing" } });
    expect(
      classify(
        [
          "ERROR: [facebook] 1: No video found; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.",
        ],
        true,
      ),
    ).toMatchObject({ class: { why: "unreadable" } });
  });

  // Bug: a folder yt-dlp may not write to was tried for ever as a network
  // trouble, and a folder's name could name the trouble.  Hand-written from
  // yt-dlp's source (`UnavailableVideoError`, downloader/http.py) and
  // Python's words for an `OSError` with a path.
  it("a refused write, or one past what the drive takes, is final and says where, whatever its folder is called; a file error of another kind is read without its path", () => {
    for (const line of [
      "ERROR: \rUnable to download video: [Errno 13] Permission denied: '/Users/jo/captcha/a.mp4.part'",
      `ERROR: unable to open for writing: [Errno 30] Read-only file system: "/Volumes/Jo's copyright free/a.part"`,
      "ERROR: Unable to download video: [WinError 5] Access is denied: 'C:\\\\Private video\\\\a.mp4.part'",
      "ERROR: unable to write data: [Errno 13] Permission denied",
      // Bug: a file over 4 GB on a FAT32 stick was fetched again from 1 GB back, without end.
      "ERROR: unable to write data: [Errno 27] File too large",
      "ERROR: \rUnable to download video: [Errno 27] File too large",
    ])
      expect(classify([line])).toMatchObject({
        code: line.includes("Errno 27") ? "file_too_big" : "write_refused",
        class: { _tag: "final" },
        raw: line.replace("\r", ""),
      });
    for (const lines of [
      ["ERROR: Unable to download video: [Errno 5] Input/output error: '/Volumes/captcha/a.part'"],
      ["ERROR: unable to write data: [Errno 60] Operation timed out"],
      [
        "ERROR: \r[download] unable to write data: [Errno 22] Invalid argument",
        "ERROR: fragment 3 not found, unable to continue",
      ],
    ])
      expect(classify(lines)).toMatchObject({ code: "write", class: { _tag: "backoff" } });
    expect(
      classify(["ERROR: Unable to download video: [Errno 13] Permission denied"]),
    ).toMatchObject({ code: "network", class: { _tag: "backoff" } });
    // A connection a firewall refused, in urllib3's words.
    expect(
      classify([
        `ERROR: [generic] Unable to download webpage: Failed to establish a new connection: [Errno 13] Permission denied (caused by TransportError("HTTPSConnection(host='example.org', port=443): Failed to establish a new connection: [Errno 13] Permission denied"))`,
      ]),
    ).toMatchObject({ code: "network", class: { _tag: "backoff" } });
  });

  // Hand-written from yt-dlp's source (2026d6f, 2026-12-22): its login
  // helper's and its `bug_reports_message`'s advice after the reason.
  it.each([
    [
      "ERROR: [youtube] aBcDeFgHiJk: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies. Also see  https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies  for tips on effectively exporting YouTube cookies",
      "Sign in to confirm you’re not a bot.",
    ],
    [
      "ERROR: [XHamster] xhAbCdE: Unable to extract initials; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U",
      "Unable to extract initials",
    ],
    [
      "ERROR: [Bluesky] 3mabcdefghi2x: Unable to download JSON metadata: HTTP Error 400: Bad Request (caused by <HTTPError 400: Bad Request>)",
      "Unable to download JSON metadata: HTTP Error 400: Bad Request",
    ],
    // Hand-written, modeled on urllib3's words for a link it couldn't open.
    [
      "ERROR: Unable to download video: Max retries exceeded with url: /v/t50/a.mp4?oh=5f3a&oe=68AB (bad handshake)",
      "Unable to download video: Max retries exceeded with url: /v/t50/a.mp4 (bad handshake)",
    ],
  ])("passes on why, without its own advice: %s", (line, said) => {
    expect(classify([line])).toMatchObject({ said });
  });

  // Bug: a block read as a yt-dlp too old.  The ERROR line and the 403 as
  // yt-dlp issue 18073 has them (read 2026-12-22), the id replaced.
  it("a run whose every request YouTube refused was turned away; one that got no player answer for another reason wasn't", () => {
    const none =
      "ERROR: [youtube] aBcDeFgHiJk: Failed to extract any player response; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.";
    const refused = (status: string) =>
      `WARNING: [youtube] aBcDeFgHiJk: Unable to download API page: HTTP Error ${status} (caused by <HTTPError ${status}>)`;
    for (const status of ["403: Forbidden", "429: Too Many Requests"])
      expect(classify([refused(status), none])).toMatchObject({
        class: { _tag: "downloader", why: "turned_away" },
        said: "Failed to extract any player response",
      });
    // The video's own page refused is one request, and not the API's.
    const page = refused("403: Forbidden").replace("API page", "webpage");
    for (const other of [[], [refused("400: Bad Request")], [page]])
      expect(classify([...other, none])).toMatchObject({
        class: { _tag: "downloader", why: "unreadable" },
      });
  });

  // Anonymously YouTube words a private playlist exactly as one that never
  // existed (the decision's capture of a missing one reads the same word for
  // word), and a private video its own way; both are gone, which Sites then
  // tries once signed in.
  it.each([
    ["private-video", true],
    ["private-playlist-page", undefined],
  ] as const)(
    "reads the captured %s stderr as gone, private where YouTube says so: %s",
    (name, isPrivate) => {
      const capture = JSON.parse(
        nodeFs.readFileSync(new URL(`captured/${name}.json`, import.meta.url), "utf8"),
      ) as { stderr: ReadonlyArray<string> };
      expect(classify(capture.stderr)).toEqual({
        _tag: "gone",
        ...(isPrivate === undefined ? {} : { private: isPrivate }),
      });
    },
  );

  // yt-dlp's request for an item's API data refused, as a removed pin's or
  // image's 404 and a missing Bluesky post's 400, is the site's answer, with
  // its line kept: never the network's, which backs off without end, never a
  // yt-dlp to wait for a newer one of, and never a removal, since its call for
  // a real post can 404 too.
  // Captured signed out in a Linux VM from a residential exit with
  // capture.ts (yt-dlp 2026.11.23, 2026-12-02), each file with its command.
  it.each(["pinterest-missing-pin", "imgur-missing-image", "bluesky-missing-post"])(
    "reads the captured %s stderr as the site's answer, its line kept",
    (name) => {
      const capture = JSON.parse(
        nodeFs.readFileSync(new URL(`captured/${name}.json`, import.meta.url), "utf8"),
      ) as { stderr: ReadonlyArray<string> };
      expect(classify(capture.stderr)).toMatchObject({
        _tag: "engine_error",
        class: { _tag: "downloader", why: "answered" },
        raw: capture.stderr.find((l) => l.startsWith("ERROR:")),
      });
    },
  );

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
      vi.stubEnv("XDG_CONFIG_HOME", undefined);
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
});

// The line and the page's text are captured (2026-12-26, yt-dlp 2026.12.12 and a
// plain request, for one public video); the page of a network Vimeo refuses is
// hand-written.
it.effect(
  "a pasted Vimeo video refused because its owner lets it play only on their page says so, asked once, and stops no other download at Vimeo; a list's entry isn't asked about, and a refused network stays one",
  () =>
    Effect.gen(function* () {
      const refusal = {
        exit: 1,
        stderr: [
          'ERROR: [vimeo] 505682113: Got HTTP Error 403 when using impersonate target "chrome-152:windows-10". If you are using a data center IP or VPN/proxy, your IP may be blocked',
        ],
      };
      const seen: Array<string> = [];
      const looked = (link: string, page: string, given?: true) =>
        Effect.map(
          probeWith(refusal, {
            link,
            ...(given === undefined ? {} : { given }),
            http: HttpClient.make((request) =>
              Effect.sync(() => {
                seen.push(request.url);
                return HttpClientResponse.fromWeb(request, new Response(page, { status: 403 }));
              }),
            ),
          }),
          (r) => errorOf(r.result),
        );
      const tied =
        "<h1>Sorry</h1><p>Because of its privacy settings, this video cannot be played here.</p>";
      const player = "https://player.vimeo.com/video/505682113";
      const own = { code: "embedded_only", class: { _tag: "final" } };
      const network = { code: "page_refused", class: { _tag: "cooldown", blocked: true } };
      for (const [link, asked] of [
        [player, player],
        ["https://vimeo.com/505682113/0123abcdef", `${player}?h=0123abcdef`],
        ["https://vimeo.com/channels/films/505682113", player],
      ] as const) {
        expect(yield* looked(link, tied, true)).toMatchObject(own);
        expect(seen.splice(0)).toEqual([asked]);
      }
      expect(yield* looked(player, "<h1>Access denied</h1>", true)).toMatchObject(network);
      expect(seen.splice(0)).toEqual([player]);
      expect(yield* looked(player, tied)).toMatchObject(network);
      // Refused with its page named, it is refused for something else.
      const withPage = `${player}?referrer=https%3A%2F%2Ffilms.example.org%2F`;
      expect(yield* looked(withPage, tied, true)).toMatchObject(network);
      expect(seen).toEqual([]);
    }),
);

// Captured: what yt-dlp 2026.12.12 gave for a public Go+ track, signed out
// (`-J`, 2026-12-24), its links left out but its page's, which yt-dlp then
// downloaded with no warning.  The whole format and Bilibili's lines are hand-written from
// soundcloud.py and bilibili.py.
it.effect(
  "an item the site gives only a preview of is refused as one, by SoundCloud's formats or Bilibili's warnings, as a list's item and as a pasted link, one with whole formats beside a preview offers those alone, and a preview picked before is looked up again",
  () =>
    Effect.gen(function* () {
      const format = (format_id: string, protocol: string) => ({
        format_id,
        ext: "mp3",
        acodec: "mp3",
        vcodec: "none",
        protocol,
        abr: 128,
        preference: format_id.endsWith("preview") ? -10 : null,
        quality: -1,
        url: "https://example.org/a.mp3",
      });
      const previews = [
        format("hls_mp3_0_1_preview", "m3u8_native"),
        format("http_mp3_0_1_preview", "http"),
      ];
      const track = {
        id: "315000496",
        title: "MODEST.",
        duration: 30,
        extractor: "soundcloud",
        extractor_key: "Soundcloud",
        webpage_url: "https://soundcloud.com/marlow-finch-music/modest",
        formats: previews,
      };
      const ways = [{ own: "315000496" }, { walk: { filters: [] } }];
      const probed = (
        info: object,
        way: (typeof ways)[number],
        stderr: ReadonlyArray<string> = [],
      ) => Effect.map(probeWith({ stdout: [JSON.stringify(info)], stderr }, way), (r) => r.result);
      const refused = { code: "preview_only", class: { _tag: "wall", reason: "preview" } };
      const whole = { ...track, formats: [...previews, format("http_mp3_1_0", "http")] };
      const bilibili = { ...whole, extractor: "BiliBili", formats: [format("30280", "https")] };
      for (const way of ways) {
        expect(errorOf(yield* probed(track, way))).toMatchObject({
          ...refused,
          stoppedAt: track.webpage_url,
        });
        const offered = yield* probed(whole, way);
        expect(
          offered._tag === "Success" && offered.value._tag === "probed"
            ? offered.value.probed.offer.formats.map((f) => f.id)
            : offered,
        ).toEqual(["http_mp3_1_0"]);
        for (const said of [
          "WARNING: [BiliBili] 315000496: This is a supporter-only video, only the preview will be extracted: 充电. Use --cookies-from-browser or --cookies for the authentication.",
          "WARNING: [BiliBiliBangumi] Only preview format is available, you have to become a premium member to access full video. Use --cookies-from-browser or --cookies for the authentication.",
        ])
          expect(errorOf(yield* probed(bilibili, way, [said]))).toMatchObject(refused);
      }
      const { result } = yield* fetchWith(
        "/data/downloads",
        [],
        [{ format: "http_mp3_0_1_preview", parts: ["audio"] }],
        { info: track },
      );
      expect(errorOf(result)).toMatchObject({ class: { _tag: "reprobe" } });
    }),
);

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
  const unsolvedLine =
    "WARNING: [youtube] aBcDeFgHiJk: n challenge solving failed: Some formats may be missing. Ensure you have a supported JavaScript runtime and challenge solver script distribution installed.";
  // The same for an item asked for by its id, for a pasted link, looked up with
  // a walk since it may turn out to be a list, and for a video's link that names
  // a list too, looked up with neither.
  const givesOf = (stderr: ReadonlyArray<string>, info: object = youtubeVideo) =>
    Effect.gen(function* () {
      const told = (way: { own?: string; walk?: Walk }) =>
        Effect.map(probeWith({ stdout: [JSON.stringify(info)], stderr }, way), ({ result }) => {
          if (result._tag !== "Success" || result.value._tag !== "probed") return "no probe";
          const { signedInGives, lost, streamedOnly } = result.value.probed.offer;
          return {
            ...(signedInGives === undefined ? {} : { gives: signedInGives }),
            ...(lost === undefined ? {} : { lost }),
            ...(streamedOnly === undefined ? {} : { streamedOnly }),
          };
        });
      const byId = yield* told({ own: "aBcDeFgHiJk" });
      for (const way of [{ walk: { filters: [] } }, {}]) expect(yield* told(way)).toEqual(byId);
      return byId;
    });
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
    // Bug: with the challenge unsolved and some formats left, a lower quality
    // was saved with nothing said.  The line is from yt-dlp issue 17934.
    [
      "formats of a protocol no other client served went missing as YouTube's code challenge went unsolved",
      [unsolvedLine],
      { streamedOnly: true },
      noHttps,
    ],
    // YouTube's one file with picture and sound together, at 360p, which is
    // often what is left.
    [
      "the code challenge went unsolved, and all another client served in that protocol is format 18",
      [unsolvedLine],
      { streamedOnly: true },
      {
        ...noHttps,
        formats: [
          ...noHttps.formats,
          {
            format_id: "18",
            ext: "mp4",
            protocol: "https",
            url: "https://rr1.googlevideo.com/videoplayback?itag=18",
            vcodec: "avc1.42001E",
            acodec: "mp4a.40.2",
            width: 640,
            height: 360,
          },
        ],
      },
    ],
    [
      "the code challenge went unsolved, but another client served that protocol, so nothing is missing",
      [unsolvedLine],
      {},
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
      "an age-restricted video says so in yt-dlp 2026.12.12's words",
      [
        "WARNING: [youtube] aBcDeFgHiJk: This video is age-restricted; some (or all) formats may be missing without authentication. Use --cookies-from-browser or --cookies for the authentication.",
      ],
      { gives: ["formats"] },
    ],
    [
      "a video YouTube asks to sign in for gives fewer formats without a sign-in",
      [
        "WARNING: [youtube] aBcDeFgHiJk: One or more player clients are being asked to sign in; some (or all) formats may be missing without authentication. Use --cookies-from-browser or --cookies for the authentication.",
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

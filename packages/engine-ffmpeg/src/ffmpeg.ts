// The FFmpeg processor: `inspect` reads a file with ffprobe, `make` writes
// one pass's output with ffmpeg.  Media decides what a pass makes (its
// container table, in the core); this module knows only how FFmpeg is told
// to make it, how it reports progress and how it says what went wrong.
//
// Every path reaches FFmpeg as a `file:` URL, so a name that starts with
// `-` or holds a `:` is never read as an option or a protocol.

import { Effect, FileSystem, PlatformError, Stream, type Scope } from "effect";
import type { Report } from "@arroxy/engine/downloader";
import { ONLY_ITSELF } from "@arroxy/engine/formats";
import { audioCodec, languageNow, languageTag, videoCodec } from "@arroxy/engine/media";
import type {
  Chapter,
  Kept,
  Container,
  EightBit,
  Encode,
  HardwareEncoder,
  About,
  Inspected,
  Loudness,
  Make,
  MakeDone,
  Processor,
  ProcessorRun,
  Poster,
  Still,
  Stream as Track,
  SongTags,
  SubtitleCodec,
} from "@arroxy/engine/processor";
import { LOUDNESS_TARGET, replayGain } from "@arroxy/engine/processor";
import { SAMPLES_A_SECOND } from "@arroxy/engine/speech";
import { ARTISTS_TAG, artistsWay, namesOf, packArtists, splitArtists } from "./artists-tag.ts";
import { asLink, asLinkFrame, holdsLink, LINK_TAG, linkIn, plainLink } from "./link-tag.ts";
import { asLyricsFrame, isLyricsKey, LYRICS_LANGUAGE, lyricsKey } from "./lyrics-tag.ts";
import type { Patch } from "./patch.ts";
import {
  boxAt,
  freeformEdit,
  type FreeformTag,
  freeformTags,
  hidingEdits,
  type TopBox,
} from "./mp4-tags.ts";
import {
  Spawner,
  type AudioCodec,
  type Command,
  type Json,
  type ProcessorError,
  type Running,
  type SpawnError,
  type ToolRef,
  type VideoCodec,
} from "@arroxy/engine/values";

type Spawn = (c: Command) => Effect.Effect<Running, SpawnError, Scope.Scope>;

const final = (
  code: string,
  extra: {
    readonly params?: { readonly [k: string]: Json };
    readonly raw?: string;
    readonly said?: string;
  } = {},
): ProcessorError => ({ _tag: "engine_error", code, class: { _tag: "final" }, ...extra });

// Drops the keys whose value is undefined, as exactOptionalPropertyTypes asks.
const present = <T extends object>(o: { [K in keyof T]: T[K] | undefined }): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const folderOf = (path: string): string => {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut > 0 ? path.slice(0, cut) : cut === 0 ? path.slice(0, 1) : ".";
};

// The stderr lines kept for `raw`: FFmpeg's last ones say why it stopped.
const KEPT_LINES = 50;

// Runs a command to its exit, handing each stdout line to `line`.
const execute = (spawn: Spawn, command: Command, line: (l: string) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const p = yield* spawn(command);
    const stderr: Array<string> = [];
    yield* Effect.all(
      [
        Stream.runForEach(p.stdout, line),
        Stream.runForEach(p.stderr, (l) =>
          Effect.sync(() => {
            stderr.push(l);
            if (stderr.length > KEPT_LINES) stderr.shift();
          }),
        ),
      ],
      { concurrency: 2, discard: true },
    );
    return { exit: yield* p.exit, stderr };
  });

const toolOf = (run: ProcessorRun): Effect.Effect<ToolRef, SpawnError> => {
  const ref = run.tools.ffmpeg;
  return ref === undefined
    ? Effect.fail({ _tag: "spawn_error", tool: "ffmpeg", reason: "not readied" })
    : Effect.succeed(ref);
};

// ---- inspect

// The fields of ffprobe's `-show_streams -show_format` JSON this module reads.
interface Probed {
  readonly streams?: ReadonlyArray<{
    readonly index?: number;
    readonly codec_type?: string;
    readonly codec_name?: string;
    readonly nb_frames?: string;
    readonly start_time?: string;
    readonly duration?: string;
    readonly width?: number;
    readonly height?: number;
    readonly avg_frame_rate?: string;
    readonly r_frame_rate?: string;
    readonly color_transfer?: string;
    readonly pix_fmt?: string;
    readonly bit_rate?: string;
    readonly channels?: number;
    readonly tags?: { readonly language?: string; readonly title?: string } & TagsRead;
    readonly disposition?: {
      readonly attached_pic?: number;
      readonly default?: number;
      readonly comment?: number;
      readonly visual_impaired?: number;
      readonly descriptions?: number;
    };
  }>;
  readonly format?: {
    readonly format_name?: string;
    readonly duration?: string;
    readonly start_time?: string;
    readonly bit_rate?: string;
    readonly tags?: TagsRead;
  };
}
// A file's or stream's tags as ffprobe prints them, by the container's own key.
type TagsRead = Readonly<Record<string, string | undefined>>;

// The first of `from` with a tag by this key, in any case, that isn't blank.
const readTag = (from: ReadonlyArray<TagsRead | undefined>, key: string): string | undefined => {
  for (const t of from)
    for (const [k, v] of Object.entries(t ?? {}))
      if (k.toLowerCase() === key && typeof v === "string" && v.trim() !== "") return v.trim();
  return undefined;
};

// Whether `p` names several artists each by itself: ffprobe joins them with a
// bare `;`, where one line of names has a space after it.
const hasArtistsApart = (p: Probed): boolean =>
  /;(?=\S)/.test(
    readTag([p.format?.tags, ...(p.streams ?? []).map((s) => s.tags)], ARTISTS_TAG.toLowerCase()) ??
      "",
  );

// `p`'s own tags of a song (`SongTags`).  Ogg keeps the file's tags on its
// sound track; anywhere else a track's title is the track's own.
const songOf = (p: Probed): SongTags | undefined => {
  const ogg = p.format?.format_name === "ogg";
  const from = [
    p.format?.tags,
    ...(ogg ? (p.streams ?? []).filter((s) => s.codec_type === "audio").map((s) => s.tags) : []),
  ];
  // ffprobe writes U+FFFD for bytes that are no text.
  const text = (key: string) => {
    const v = readTag(from, key)
      ?.replace(/\p{Cc}+/gu, " ")
      .trim();
    return v === "" || v?.includes("\ufffd") ? undefined : v;
  };
  // "3", or "3/12" with how many the album has.
  const [track = 0, tracks = 0] = (/^(\d+)(?:\s*\/\s*(\d+))?/.exec(text("track") ?? "") ?? [])
    .slice(1)
    .map((n) => Number(n ?? 0));
  const song = present<SongTags>({
    title: text("title"),
    artist: text("artist"),
    albumArtist: text("album_artist"),
    album: text("album"),
    track: track > 0 ? track : undefined,
    tracks: track > 0 && tracks > 0 ? tracks : undefined,
    date: text("date") ?? text("year"),
  });
  return Object.keys(song).length === 0 ? undefined : song;
};

// The words `p`'s tags hold (`Inspected.lyrics`), a line's end in each as one
// newline.  Ogg keeps the file's tags on its sound track.
const lyricsOf = (p: Probed): Inspected["lyrics"] => {
  for (const t of [p.format?.tags, ...(p.streams ?? []).map((s) => s.tags)])
    for (const [key, v] of Object.entries(t ?? {}))
      if (isLyricsKey(key) && typeof v === "string" && v.trim() !== "")
        return { text: v.replace(/\r\n?/g, "\n"), key };
  return undefined;
};

// The tag of Arroxy's own holding its key for the item (`Tags.item`).
const ITEM_TAG = "ARROXY_ITEM";
// What `p`'s tags say of its item (`About`), by any case of
// a key: the container's tags first, then each stream's, where Ogg keeps
// them.  A tag counts as the item's link only when it is one, and `URL`,
// where another app may keep its own site, only when nothing else says it.
const aboutOf = (p: Probed): About => {
  const all = [p.format?.tags, ...(p.streams ?? []).map((x) => x.tags)];
  const read = (key: string) => readTag(all, key);
  const purl = asLink(read("purl"));
  const comment = purl === undefined ? asLink(read("comment")) : undefined;
  return present<About>({
    item: read(ITEM_TAG.toLowerCase()),
    link: purl ?? comment ?? asLink(read(LINK_TAG.toLowerCase())),
    fromComment: comment === undefined ? undefined : true,
  });
};

// How a command opens a file it didn't write itself, whatever it holds: as
// itself alone (`ONLY_ITSELF`).  The lists and tags `make` writes are given
// with their format instead.
const toProbe = (path: string): ReadonlyArray<string> => [...ONLY_ITSELF, `file:${path}`];
const toOpen = (path: string): ReadonlyArray<string> => [...ONLY_ITSELF, "-i", `file:${path}`];
// An input of `make`, which may have a hundred: by its one format's name, since
// a Windows command line holds 32,767 characters in all.
const toMake = (input: Make["inputs"][number]): ReadonlyArray<string> => {
  const format = holdsMedia(input)
    ? input.format?.split(",")[0]
    : textFormats.get(input.path.split(".").at(-1)!);
  return format === undefined ? toOpen(input.path) : ["-f", format, "-i", `file:${input.path}`];
};
// FFmpeg's name for a subtitle file's format, by its ending.
const textFormats: ReadonlyMap<string, string> = new Map([
  ["srt", "srt"],
  ["ass", "ass"],
  ["vtt", "webvtt"],
]);

const numberOf = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

// ffprobe's rational, such as `30000/1001`; `0/0` means it doesn't know.
const rateOf = (r: string | undefined): number | undefined => {
  const [num, den = "1"] = (r ?? "").split("/");
  const n = numberOf(num);
  const d = numberOf(den);
  return n === undefined || d === undefined || n === 0 || d === 0 ? undefined : n / d;
};

// ffprobe's subtitle codec names (libavcodec's codec descriptors).
const subtitleCodec = (name: string | undefined): SubtitleCodec | undefined => {
  switch (name) {
    case undefined:
      return undefined;
    case "subrip":
    case "srt":
      return "srt";
    case "webvtt":
      return "vtt";
    case "ass":
    case "ssa":
      return "ass";
    case "mov_text":
      return "timed_text";
    case "hdmv_pgs_subtitle":
    case "dvd_subtitle":
    case "dvb_subtitle":
    case "xsub":
      return "bitmap";
    default:
      return "other";
  }
};

// SMPTE ST 2084 (PQ) and ARIB STD-B67 (HLG), as ffprobe names them.
const hdrTransfers = new Set(["smpte2084", "arib-std-b67"]);

// A pixel format's bits per sample and chroma subsampling, as libavutil
// names them: `yuv420p`, `yuvj420p` (full range), `yuv420p10le`, `nv12`,
// `p010le`.  Unknown names say nothing.
export const pixelsOf = (
  pixFmt: string | undefined,
): { readonly bitDepth?: number; readonly chroma?: Track["chroma"] } => {
  const f = (pixFmt ?? "").toLowerCase();
  if (f === "") return {};
  if (f === "nv12") return { bitDepth: 8, chroma: "420" };
  if (f === "p010le" || f === "p010be") return { bitDepth: 10, chroma: "420" };
  const m = /^(?:yuvj?|gbr)(420|422|444)?a?p(\d+)?(?:le|be)?$/.exec(f);
  if (m === null) return {};
  return {
    bitDepth: m[2] === undefined ? 8 : Number(m[2]),
    chroma: (m[1] ?? "other") as Track["chroma"],
  };
};

// Where a picture's packets are read to tell whether its frames come at
// varying times (`-read_intervals`): the first 500 of a short file, else
// 200 at its start, at 45 % and at 90 %, since a phone's rate may change
// only after a while.  A file's times start at its `start`, which a window's
// start counts from.
const windowsOf = (duration: number | undefined, start: number): ReadonlyArray<string> =>
  duration === undefined || duration < 30
    ? ["%+#500"]
    : ["", ...[0.45, 0.9].map((share) => (start + duration * share).toFixed(3))].map(
        (t) => `${t}%+#200`,
      );

// How many of the latest frames of a window are left out: packets come in
// decoding order, so frames B-frames reorder past the window's last packet
// (16 at most, H.264's limit) are missing from its end.
const REORDER_DEPTH = 16;

// The frame step of frames shown at `times` (seconds, any order, one
// window's) and whether they come at steady times: none lies off the
// constant-rate grid its first and last frames set by more than a tenth of
// a frame (at least 1.5 ms, which a container's own rounding to a
// millisecond may be off by).  A field-coded picture, whose fields run at
// twice its rate, and a constant 29.97 or 59.94 have every frame on its
// grid, a phone's or a screen recording's don't.  Too few frames say nothing.
export const stepOf = (
  times: ReadonlyArray<number>,
): { readonly step: number; readonly steady: boolean } | undefined => {
  const t = [...new Set(times)].sort((a, b) => a - b).slice(0, -REORDER_DEPTH);
  if (t.length < 8) return undefined;
  const step = (t.at(-1)! - t[0]!) / (t.length - 1);
  if (!(step > 0)) return undefined;
  const slack = Math.max(step / 10, 0.0015);
  return { step, steady: !t.some((x, i) => Math.abs(x - (t[0]! + i * step)) > slack) };
};

// How long a stream is, in seconds: its own field, or the tag Matroska keeps
// it in (`00:03:20.500000000`).
const lengthOf = (s: NonNullable<Probed["streams"]>[number]): number | undefined => {
  const tag = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(s.tags?.["DURATION"] ?? "");
  return (
    numberOf(s.duration) ??
    (tag === null ? undefined : Number(tag[1]) * 3600 + Number(tag[2]) * 60 + Number(tag[3]))
  );
};

const inPieces = (p: Probed) =>
  p.format?.format_name === "mpegts" ||
  (p.format?.tags?.["major_brand"]?.trim() === "dash" &&
    p.streams?.every((s) => s.codec_type === "audio") === true);

const inspectedOf = (p: Probed): Inspected | undefined => {
  if (!Array.isArray(p.streams)) return undefined;
  // In an MP4 with an empty sample table (no frame count), FFmpeg
  // takes the duration from the fragments' end timestamps. An indexed
  // MP4 can start just as late and already give elapsed seconds.
  const start = numberOf(p.format?.start_time) ?? 0;
  const offset =
    start > 0 &&
    p.format?.format_name?.split(",").includes("mp4") &&
    p.streams.every((s) => s.nb_frames === undefined)
      ? start
      : 0;
  const elapsed = (end: number | undefined) =>
    end !== undefined && end > offset ? end - offset : end;
  const streams = p.streams.flatMap((s): ReadonlyArray<Track> => {
    if (typeof s.index !== "number") return [];
    const kind: Track["kind"] =
      s.codec_type === "video"
        ? s.disposition?.attached_pic === 1
          ? "cover"
          : "picture"
        : s.codec_type === "audio"
          ? "sound"
          : s.codec_type === "subtitle"
            ? "subtitle"
            : "other";
    return [
      present<Track>({
        index: s.index,
        kind,
        duration: elapsed(lengthOf(s)),
        codec:
          kind === "picture"
            ? videoCodec(s.codec_name)
            : kind === "sound"
              ? audioCodec(s.codec_name)
              : kind === "subtitle"
                ? subtitleCodec(s.codec_name)
                : undefined,
        width: kind === "picture" ? numberOf(s.width) : undefined,
        height: kind === "picture" ? numberOf(s.height) : undefined,
        frameRate:
          kind === "picture" ? (rateOf(s.avg_frame_rate) ?? rateOf(s.r_frame_rate)) : undefined,
        hdr: kind === "picture" ? hdrTransfers.has(s.color_transfer ?? "") : undefined,
        ...(kind === "picture" ? pixelsOf(s.pix_fmt) : {}),
        bitrate: numberOf(s.bit_rate),
        channels: kind === "sound" ? numberOf(s.channels) : undefined,
        language: kind === "cover" ? undefined : languageOf(s.tags?.language),
        title: kind === "subtitle" || kind === "sound" ? s.tags?.title : undefined,
        plays:
          (kind === "sound" || kind === "subtitle") && s.disposition?.default === 1
            ? true
            : undefined,
        aside:
          kind === "sound" &&
          [
            s.disposition?.comment,
            s.disposition?.visual_impaired,
            s.disposition?.descriptions,
          ].includes(1)
            ? true
            : undefined,
      }),
    ];
  });
  // The first picture's first frame against the file's start.
  const first = p.streams.find(
    (s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1,
  );
  const after =
    first === undefined
      ? 0
      : Math.round(
          ((numberOf(first.start_time) ?? 0) - (numberOf(p.format?.start_time) ?? 0)) * 1000,
        );
  return present<Inspected>({
    container: p.format?.format_name,
    pieces: inPieces(p) ? true : undefined,
    duration: elapsed(numberOf(p.format?.duration)),
    bitrate: numberOf(p.format?.bit_rate),
    streams,
    song: songOf(p),
    artistsApart: hasArtistsApart(p) ? true : undefined,
    lyrics: lyricsOf(p),
    comment:
      p.format?.format_name === "ogg"
        ? readTag(p.streams?.map((s) => s.tags) ?? [], "comment")
        : undefined,
    pictureStart: after > 0 ? after : undefined,
  });
};

// Whether picture stream `index` of `path` has frames at varying times:
// some window of it (`windowsOf`) isn't steady (`stepOf`), or two windows'
// frame steps differ by more than 2 %, as a rate that changes late does.
// Unknown when ffprobe can't say, or a window has a packet with no time of
// its own, which would shift the frames after it off their grid.
const variesAt = (
  spawn: Spawn,
  tool: ToolRef,
  path: string,
  index: number,
  duration: number | undefined,
  start: number,
) =>
  Effect.gen(function* () {
    const steps: Array<NonNullable<ReturnType<typeof stepOf>>> = [];
    for (const window of windowsOf(duration, start)) {
      const stdout: Array<string> = [];
      const { exit } = yield* execute(
        spawn,
        {
          tool,
          file: "ffprobe",
          args: [
            "-v",
            "error",
            "-select_streams",
            String(index),
            "-show_entries",
            "packet=pts_time",
            "-read_intervals",
            window,
            "-print_format",
            "json",
            ...toProbe(path),
          ],
          cwd: folderOf(path),
        },
        (l) => Effect.sync(() => void stdout.push(l)),
      );
      let verdict: ReturnType<typeof stepOf>;
      try {
        const p = JSON.parse(stdout.join("\n")) as {
          readonly packets?: ReadonlyArray<{ readonly pts_time?: string }>;
        };
        const packets = p.packets ?? [];
        const times = packets.flatMap((x) => {
          const t = numberOf(x.pts_time);
          return t === undefined ? [] : [t];
        });
        verdict = exit !== 0 || times.length < packets.length ? undefined : stepOf(times);
      } catch {
        verdict = undefined;
      }
      if (verdict !== undefined) steps.push(verdict);
    }
    if (steps.length === 0) return undefined;
    const rates = steps.map((x) => x.step);
    return steps.some((x) => !x.steady) || Math.max(...rates) > Math.min(...rates) * 1.02;
  });

// What ffprobe says of `path`'s format and streams.
const probeStreams = (spawn: Spawn, tool: ToolRef, path: string) =>
  Effect.gen(function* () {
    const stdout: Array<string> = [];
    const { exit, stderr } = yield* execute(
      spawn,
      {
        tool,
        file: "ffprobe",
        args: [
          "-v",
          "error",
          "-print_format",
          "json",
          "-show_format",
          "-show_streams",
          ...toProbe(path),
        ],
        cwd: folderOf(path),
      },
      (l) => Effect.sync(() => void stdout.push(l)),
    );
    const text = stdout.join("\n");
    if (exit !== 0) {
      const last = stderr.findLast((l) => l.trim() !== "");
      return yield* Effect.fail(
        final("unreadable", {
          raw: stderr.join("\n"),
          ...(last === undefined ? {} : { said: saidLine(last, [path], path) }),
        }),
      );
    }
    let probed: Probed | undefined;
    let parsed: Inspected | undefined;
    try {
      probed = JSON.parse(text) as Probed;
      parsed = inspectedOf(probed);
    } catch {
      parsed = undefined;
    }
    if (parsed === undefined) return yield* Effect.fail(final("unreadable", { raw: text }));
    return {
      parsed,
      start: numberOf(probed?.format?.start_time) ?? 0,
      about: aboutOf(probed!),
    };
  });

// The chapters ffprobe reads in `path`, in milliseconds.
const probeChapters = (spawn: Spawn, tool: ToolRef, path: string) =>
  Effect.gen(function* () {
    const stdout: Array<string> = [];
    const { exit, stderr } = yield* execute(
      spawn,
      {
        tool,
        file: "ffprobe",
        args: ["-v", "error", "-print_format", "json", "-show_chapters", ...toProbe(path)],
        cwd: folderOf(path),
      },
      (l) => Effect.sync(() => void stdout.push(l)),
    );
    if (exit !== 0) return yield* Effect.fail(final("unreadable", { raw: stderr.join("\n") }));
    let got: { chapters?: ReadonlyArray<ProbedChapter> } | undefined;
    try {
      got = JSON.parse(stdout.join("\n")) as typeof got;
    } catch {
      return yield* Effect.fail(final("unreadable", { raw: stdout.join("\n") }));
    }
    return (got?.chapters ?? []).map((ch): Chapter => ({
      start: (numberOf(ch.start_time) ?? 0) * 1000,
      end: (numberOf(ch.end_time) ?? 0) * 1000,
      title: ch.tags?.title ?? "",
    }));
  });
interface ProbedChapter {
  readonly start_time?: string;
  readonly end_time?: string;
  readonly tags?: { readonly title?: string };
}

// `probeStreams` and, for each picture, whether its frames come at varying times.
const inspect = (spawn: Spawn, path: string, run: ProcessorRun) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const { parsed, start } = yield* probeStreams(spawn, tool, path);
    const streams = yield* Effect.forEach(parsed.streams, (s) =>
      s.kind === "picture"
        ? variesAt(spawn, tool, path, s.index, parsed.duration, start).pipe(
            Effect.map((varies) =>
              varies === undefined ? s : { ...s, variableFrameRate: varies },
            ),
          )
        : Effect.succeed(s),
    );
    return { ...parsed, streams };
  });

// ---- make

// FFmpeg's muxer per container: `.m4a` is the ipod muxer (movenc.c).
const muxers: Readonly<Record<Container, string>> = {
  mp4: "mp4",
  m4a: "ipod",
  mkv: "matroska",
  webm: "webm",
  mp3: "mp3",
  opus: "opus",
  ogg: "ogg",
  flac: "flac",
  wav: "wav",
};

const encoders: Readonly<Record<Exclude<AudioCodec, "other">, string>> = {
  aac: "aac",
  mp3: "libmp3lame",
  opus: "libopus",
  vorbis: "libvorbis",
  flac: "flac",
  pcm: "pcm_s16le",
  alac: "alac",
  ac3: "ac3",
  eac3: "eac3",
};
const subtitleEncoders: Readonly<
  Record<NonNullable<Make["inputs"][number]["streams"][number]["codec"]>, string>
> = { timed_text: "mov_text", vtt: "webvtt", srt: "srt" };
const lossy: ReadonlySet<AudioCodec> = new Set(["aac", "mp3", "opus", "vorbis", "ac3", "eac3"]);
// libopus refuses any layout of speakers but its own, such as Dolby's 5.1, whose
// side speakers Opus has at the back.  From these FFmpeg takes the one it scores
// nearest, and leaves a sound already in one as it is.  Channels the layout
// taken lacks are mixed into others, but the bass of a 2.1 or 3.1 is dropped,
// as whenever FFmpeg mixes sound down.
const opusLayouts = "aformat=channel_layouts=mono|stereo|3.0|quad|5.0|5.1|6.1|7.1";

// The ISO 639-2/B code of every ISO 639-1 language, and the /T codes where
// they differ.  Matroska's TrackLanguage is ISO 639-2/B, and FFmpeg writes
// the tag there as given (matroskaenc.c); MP4's `mdhd` takes ISO 639-2/T,
// packed from exactly three letters, so a two-letter tag there is lost
// (movenc.c, isom.c).
const iso639b: Readonly<Record<string, string>> = {
  aa: "aar",
  ab: "abk",
  ae: "ave",
  af: "afr",
  ak: "aka",
  am: "amh",
  an: "arg",
  ar: "ara",
  as: "asm",
  av: "ava",
  ay: "aym",
  az: "aze",
  ba: "bak",
  be: "bel",
  bg: "bul",
  bh: "bih",
  bi: "bis",
  bm: "bam",
  bn: "ben",
  bo: "tib",
  br: "bre",
  bs: "bos",
  ca: "cat",
  ce: "che",
  ch: "cha",
  co: "cos",
  cr: "cre",
  cs: "cze",
  cu: "chu",
  cv: "chv",
  cy: "wel",
  da: "dan",
  de: "ger",
  dv: "div",
  dz: "dzo",
  ee: "ewe",
  el: "gre",
  en: "eng",
  eo: "epo",
  es: "spa",
  et: "est",
  eu: "baq",
  fa: "per",
  ff: "ful",
  fi: "fin",
  fj: "fij",
  fo: "fao",
  fr: "fre",
  fy: "fry",
  ga: "gle",
  gd: "gla",
  gl: "glg",
  gn: "grn",
  gu: "guj",
  gv: "glv",
  ha: "hau",
  he: "heb",
  hi: "hin",
  ho: "hmo",
  hr: "hrv",
  ht: "hat",
  hu: "hun",
  hy: "arm",
  hz: "her",
  ia: "ina",
  id: "ind",
  ie: "ile",
  ig: "ibo",
  ii: "iii",
  ik: "ipk",
  io: "ido",
  is: "ice",
  it: "ita",
  iu: "iku",
  ja: "jpn",
  jv: "jav",
  ka: "geo",
  kg: "kon",
  ki: "kik",
  kj: "kua",
  kk: "kaz",
  kl: "kal",
  km: "khm",
  kn: "kan",
  ko: "kor",
  kr: "kau",
  ks: "kas",
  ku: "kur",
  kv: "kom",
  kw: "cor",
  ky: "kir",
  la: "lat",
  lb: "ltz",
  lg: "lug",
  li: "lim",
  ln: "lin",
  lo: "lao",
  lt: "lit",
  lu: "lub",
  lv: "lav",
  mg: "mlg",
  mh: "mah",
  mi: "mao",
  mk: "mac",
  ml: "mal",
  mn: "mon",
  mr: "mar",
  ms: "may",
  mt: "mlt",
  my: "bur",
  na: "nau",
  nb: "nob",
  nd: "nde",
  ne: "nep",
  ng: "ndo",
  nl: "dut",
  nn: "nno",
  no: "nor",
  nr: "nbl",
  nv: "nav",
  ny: "nya",
  oc: "oci",
  oj: "oji",
  om: "orm",
  or: "ori",
  os: "oss",
  pa: "pan",
  pi: "pli",
  pl: "pol",
  ps: "pus",
  pt: "por",
  qu: "que",
  rm: "roh",
  rn: "run",
  ro: "rum",
  ru: "rus",
  rw: "kin",
  sa: "san",
  sc: "srd",
  sd: "snd",
  se: "sme",
  sg: "sag",
  si: "sin",
  sk: "slo",
  sl: "slv",
  sm: "smo",
  sn: "sna",
  so: "som",
  sq: "alb",
  sr: "srp",
  ss: "ssw",
  st: "sot",
  su: "sun",
  sv: "swe",
  sw: "swa",
  ta: "tam",
  te: "tel",
  tg: "tgk",
  th: "tha",
  ti: "tir",
  tk: "tuk",
  tl: "tgl",
  tn: "tsn",
  to: "ton",
  tr: "tur",
  ts: "tso",
  tt: "tat",
  tw: "twi",
  ty: "tah",
  ug: "uig",
  uk: "ukr",
  ur: "urd",
  uz: "uzb",
  ve: "ven",
  vi: "vie",
  vo: "vol",
  wa: "wln",
  wo: "wol",
  xh: "xho",
  yi: "yid",
  yo: "yor",
  za: "zha",
  zh: "chi",
  zu: "zul",
};
const iso639t: Readonly<Record<string, string>> = {
  tib: "bod",
  mao: "mri",
  bur: "mya",
  cze: "ces",
  wel: "cym",
  ger: "deu",
  gre: "ell",
  baq: "eus",
  per: "fas",
  fre: "fra",
  arm: "hye",
  ice: "isl",
  geo: "kat",
  mac: "mkd",
  may: "msa",
  dut: "nld",
  rum: "ron",
  slo: "slk",
  alb: "sqi",
  chi: "zho",
};

// A BCP 47 tag as `container` names a language; a language the table
// lacks keeps its own subtag.
export const languageFor = (tag: string, container: Container): string => {
  const primary = languageNow(tag).split("-")[0] ?? "";
  const b = iso639b[primary] ?? primary;
  return container === "mp4" || container === "m4a" ? (iso639t[b] ?? b) : b;
};

// A container's language as BCP 47, the language every part id speaks:
// ISO 639-2, /B or /T, back to its ISO 639-1 subtag where the table has
// one; absent when the file doesn't say (`und`).
const iso639to1: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(iso639b).flatMap(([bcp, b]) => [
    [b, bcp],
    ...(b in iso639t ? [[iso639t[b], bcp]] : []),
  ]),
);
const languageOf = (tag: string | undefined): string | undefined => {
  const t = languageTag(tag);
  if (t === "und") return undefined;
  const [primary = "", ...rest] = t.split("-");
  return [iso639to1[primary] ?? primary, ...rest].join("-");
};

// What `make` wrote beside the output before its last run, which that
// run's arguments name.
export interface Prepared {
  // The FFMETADATA file: the chapters, and Ogg's cover and the file's tags as
  // tags; in Ogg and Opus the chapters are tags too (`metadataFile`).
  readonly meta?: string;
  // Per input cut, by its place in `inputs`: what it is read through
  // instead of itself.  `sound` and `subtitles`: ffconcats of that kind's
  // streams' stretches, each a piece cut by timestamp, holding them in the
  // order the input lists them, listed with how long it stands for.
  // `sound`'s `offset`, in ms: how long after its first stretch's start the
  // sound's first packet lies, which a concat would lose by starting each
  // piece at its own first packet.
  // `picture`: a copied picture's, each stretch a piece `copyPiece` cuts,
  // listed with how long it stands for; `before`, in ms: how far the first
  // piece's keyframe lies before its stretch's start, shown before the
  // output's 0, where the container can hide it.  Absent for the picture
  // an exact cut makes, and for one stretch of a picture whose keyframes
  // couldn't be read: its input, sought, gives it.
  readonly cut?: {
    readonly [input: number]: {
      readonly picture?: { readonly list: string; readonly before?: number };
      readonly sound?: { readonly list: string; readonly offset: number };
      // `offset`, in ms: the length of the stretches before its first cue.
      // `none`: no cue in any stretch; its streams come empty.
      readonly subtitles?:
        | { readonly _tag: "list"; readonly list: string; readonly offset: number }
        | { readonly _tag: "none" };
    };
  };
  // An exact cut's picture: re-encoded whole in `codec`, or joined from
  // re-encoded and copied pieces, listed in an ffconcat, or, under a
  // conversion, cut to its several stretches by the conversion's own
  // encode (`select`).
  readonly picture?:
    | {
        readonly _tag: "encode";
        readonly codec: VideoCodec;
        // The time, in ms, of the first frame a single stretch keeps, when it
        // starts after 0: FFmpeg's seek keeps the frame on screen at a time,
        // which for a time between two frames is the one before it.
        readonly from?: number;
        readonly eightBit?: EightBitWay;
      }
    | { readonly _tag: "joined"; readonly list: string; readonly eightBit?: EightBitWay }
    | { readonly _tag: "select" };
}

// Containers whose cover is a picture stream; Matroska's is an
// attachment and Ogg's a tag.
const coverStream: ReadonlySet<Container> = new Set(["mp4", "m4a", "mp3", "flac"]);

// A conversion's encoder on the processor, with its preset when `speed`
// gives none.
const convertEncoders: Readonly<
  Record<Encode["codec"], { readonly name: string; readonly preset: string }>
> = {
  h264: { name: "libx264", preset: "medium" },
  hevc: { name: "libx265", preset: "medium" },
  av1: { name: "libsvtav1", preset: "8" },
};

const evenSize = "crop=trunc(iw/2)*2:trunc(ih/2)*2";

// Half a microsecond, which a frame's time as FFmpeg computes it may be off
// a stretch's edge by.
const HALF_US = 0.0000005;

// The filters that keep a picture's frames in the stretches `keep` (ms of
// the input's own time, in order) and close the gaps between them: a frame
// is kept from a stretch's start to before its end, the first frame at or
// after the start being the cut's own first, and each frame's time lowered
// by what lies before its stretch that isn't kept.  One filter chain, no
// split, so no stretch's frames wait in memory for another's.
const keepFilter = (keep: ReadonlyArray<Kept>): string => {
  const us = (ms: number) => Math.round(Math.max(0, ms) * 1000);
  const sec = (n: number) => (n / 1e6).toFixed(6);
  const edge = (n: number) => (n / 1e6 - HALF_US).toFixed(7);
  let kept = 0;
  const rows = keep.map((k) => {
    const from = us(k.from);
    const to = k.to === undefined ? undefined : us(k.to);
    const row = { from, to, gone: from - kept };
    if (to !== undefined) kept += to - from;
    return row;
  });
  const select = rows
    .map((r) =>
      r.to === undefined ? `gte(t,${edge(r.from)})` : `gte(t,${edge(r.from)})*lt(t,${edge(r.to)})`,
    )
    .join("+");
  // Each frame's lowering: its stretch's, the first it ends before.
  const gone = rows
    .slice(0, -1)
    .reduceRight(
      (rest, r) => `if(lt(T,${edge(r.to!)}),${sec(r.gone)},${rest})`,
      sec(rows.at(-1)!.gone),
    );
  return `select='${select}',setpts='PTS-(${gone})/TB'`;
};

// HDR (PQ or HLG) to SDR in BT.709: linear light, then the Hable curve,
// then BT.709's transfer and matrix in limited range, which zimg does.
const toSdr =
  "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0," +
  "zscale=t=bt709:m=bt709:r=tv,format=yuv420p";

// An HDR10 picture's mastering display and content light level, which x264,
// x265 and SVT-AV1 copy into the file they make: left in an SDR picture, they
// would keep telling a player it is HDR.  Deleted after the tone-map: FFmpeg
// before 8.0 reads the content light level for its peak.
const dropHdr10 = [
  "sidedata=mode=delete:type=MASTERING_DISPLAY_METADATA",
  "sidedata=mode=delete:type=CONTENT_LIGHT_LEVEL",
];

// BT.709's primaries, transfer and matrix, as each encoder's own
// parameters take them.
const bt709Params: Readonly<Record<Encode["codec"], string>> = {
  h264: "colorprim=bt709:transfer=bt709:colormatrix=bt709",
  hevc: "colorprim=bt709:transfer=bt709:colormatrix=bt709",
  av1: "color-primaries=1:transfer-characteristics=1:matrix-coefficients=1",
};
const ownParams: Readonly<Record<Encode["codec"], string>> = {
  h264: "-x264-params:v:0",
  hevc: "-x265-params:v:0",
  av1: "-svtav1-params:v:0",
};

// The filters of a conversion's picture: a lower frame rate and SDR when
// asked, and even sizes.  A lower rate is made here, the frames first put at
// their own steady rate: `-r` alone keeps two neighbours at the start and ends
// two frames after the sound, and one `fps` keeps frames at uneven steps where
// the file rounds its times to the millisecond, as WebM does (measured with
// FFmpeg 9.0.2).
const convertFilter = (e: Encode): string =>
  [
    ...(e.loweredFrom === undefined || e.frameRate === undefined
      ? []
      : [`fps=${e.loweredFrom}`, `fps=${e.frameRate}`]),
    evenSize,
    ...(e.sdr === true ? [toSdr, ...dropHdr10] : []),
  ].join(",");

// The output picture's options for a conversion, each for its first
// picture stream alone, so a cover stays copied.  `filtered`: the picture
// already comes out of a filter graph that holds `convertFilter`.
export const convertArgs = (e: Encode, c: Container, filtered = false): ReadonlyArray<string> => {
  if (e.encoder !== undefined) return hardwareArgs(e, e.encoder, c, filtered);
  const enc = convertEncoders[e.codec];
  return [
    "-c:v:0",
    enc.name,
    "-crf:v:0",
    String(e.quality),
    "-preset:v:0",
    e.speed ?? enc.preset,
    // A CRF capped by the encoder's VBV (x264, x265) or its maximum rate
    // (SVT-AV1's capped CRF).
    ...capArgs(e.maxRate),
    // 4:2:0 takes only even sizes: an odd edge loses its last pixel.
    ...(filtered ? [] : ["-filter:v:0", convertFilter(e)]),
    ...(e.sdr === true ? [] : ["-pix_fmt:v:0", e.depth === 10 ? "yuv420p10le" : "yuv420p"]),
    ...ownArgs(e),
    ...(e.frameRate === undefined ? [] : ["-fps_mode:v:0", "cfr", "-r:v:0", String(e.frameRate)]),
    ...(e.codec === "hevc" && (c === "mp4" || c === "m4a") ? ["-tag:v:0", "hvc1"] : []),
  ];
};

// The processor's encoder's own parameters: BT.709 written into its stream
// for an SDR picture made of HDR, and for SVT-AV1's capped CRF no overshoot
// of the cap, which by default it lets the picture pass by a quarter.
const ownArgs = (e: Encode): ReadonlyArray<string> => {
  const params = [
    ...(e.sdr === true ? [bt709Params[e.codec]] : []),
    ...(e.codec === "av1" && e.maxRate !== undefined ? ["mbr-overshoot-pct=0"] : []),
  ];
  return params.length === 0 ? [] : [ownParams[e.codec], params.join(":")];
};

// What an encoder is asked for under `Encode.maxRate`: `share` of it, 97 %
// unless its family says less, since rate control lands near what it is
// asked, not under it (x264 and x265 up to 0.1 % over with `capArgs`'
// buffer, SVT-AV1 without overshoot under), and a picture a few bytes larger
// than the download's is still larger.
const aimed = (maxRate: number, share = 0.97): number => Math.round(maxRate * share);

// A peak rate of `aimed(maxRate)`, with a buffer of two seconds of it that
// starts half full: a full one lets x264 and x265 spend about one more
// second of it.  NVENC's constant quality and SVT-AV1 keep only the peak.
const capArgs = (maxRate: number | undefined, share?: number): ReadonlyArray<string> => {
  if (maxRate === undefined) return [];
  const r = aimed(maxRate, share);
  return [
    "-maxrate:v:0",
    String(r),
    "-bufsize:v:0",
    String(2 * r),
    "-rc_init_occupancy:v:0",
    String(r),
  ];
};

// A graphics card's encoder family, by the suffix of FFmpeg's name for it,
// with how it takes a quality number, a preset and a cap.
type Family = "videotoolbox" | "nvenc" | "qsv" | "amf";
const families: Readonly<
  Record<Family, (q: string, speed?: string, maxRate?: number) => ReadonlyArray<string>>
> = {
  // VideoToolbox has no preset; `-allow_sw 0` keeps it on the card.  Its cap
  // is a data rate limit over one second.
  videotoolbox: (q, _speed, maxRate) => [
    "-q:v:0",
    q,
    "-allow_sw:v:0",
    "0",
    ...(maxRate === undefined ? [] : ["-maxrate:v:0", String(aimed(maxRate))]),
  ],
  // Constant quality in VBR, which keeps only the peak of a cap and passes
  // it by up to 4 %, so NVENC aims 7 % under.
  nvenc: (q, speed, maxRate) => [
    "-rc:v:0",
    "vbr",
    "-cq:v:0",
    q,
    "-b:v:0",
    "0",
    ...capArgs(maxRate, 0.93),
    "-preset:v:0",
    speed ?? "p4",
  ],
  // ICQ, or with a cap QVBR, which keeps the same quality scale and holds
  // the average at the target: QSV picks QVBR for a quality with a rate
  // whose maximum differs from it.
  qsv: (q, speed, maxRate) => [
    "-global_quality:v:0",
    q,
    ...(maxRate === undefined
      ? []
      : [
          "-b:v:0",
          String(aimed(maxRate)),
          "-maxrate:v:0",
          String(2 * aimed(maxRate)),
          "-bufsize:v:0",
          String(2 * aimed(maxRate)),
        ]),
    "-preset:v:0",
    speed ?? "medium",
  ],
  // A constant QP; with a cap, peak-constrained VBR, its average at the cap,
  // which drops the quality number: QVBR's quality level runs 1-51, while
  // AV1's quantizer runs 0-255.
  amf: (q, speed, maxRate) => [
    ...(maxRate === undefined
      ? ["-rc:v:0", "cqp", "-qp_i:v:0", q, "-qp_p:v:0", q]
      : [
          "-rc:v:0",
          "vbr_peak",
          "-b:v:0",
          String(aimed(maxRate)),
          "-maxrate:v:0",
          String(2 * aimed(maxRate)),
          "-bufsize:v:0",
          String(2 * aimed(maxRate)),
        ]),
    "-quality:v:0",
    speed ?? "balanced",
  ],
};
const hardwareName = /^(h264|hevc|av1)_(videotoolbox|nvenc|qsv|amf)$/;
const familyOf = (encoder: string): Family | undefined =>
  hardwareName.exec(encoder)?.[2] as Family | undefined;

// A conversion on a graphics card: the same picture as the processor's
// (even sizes, SDR in BT.709, a constant rate), in the card's encoder.
const hardwareArgs = (
  e: Encode,
  encoder: string,
  c: Container,
  filtered = false,
): ReadonlyArray<string> => [
  "-c:v:0",
  encoder,
  ...families[familyOf(encoder) ?? "nvenc"](String(e.quality), e.speed, e.maxRate),
  ...(filtered ? [] : ["-filter:v:0", convertFilter(e)]),
  ...(e.sdr === true
    ? ["-color_primaries:v:0", "bt709", "-color_trc:v:0", "bt709", "-colorspace:v:0", "bt709"]
    : ["-pix_fmt:v:0", e.depth === 10 ? "p010le" : "nv12"]),
  ...(e.depth === 10 && e.codec === "hevc" ? ["-profile:v:0", "main10"] : []),
  ...(e.frameRate === undefined ? [] : ["-fps_mode:v:0", "cfr", "-r:v:0", String(e.frameRate)]),
  ...(e.codec === "hevc" && (c === "mp4" || c === "m4a") ? ["-tag:v:0", "hvc1"] : []),
];

// The graphics cards' encoders in `ffmpeg -encoders`' list, whose lines
// read ` V....D h264_videotoolbox   VideoToolbox H.264 Encoder`.
export const hardwareEncoders = (lines: ReadonlyArray<string>): ReadonlyArray<HardwareEncoder> =>
  lines.flatMap((l) => {
    const name = /^\s*V\S*\s+(\S+)/.exec(l)?.[1];
    const m = name === undefined ? null : hardwareName.exec(name);
    return m === null ? [] : [{ encoder: name!, codec: m[1] as Encode["codec"] }];
  });

const startsOf = (spawn: Spawn, run: ProcessorRun) =>
  Effect.flatMap(toolOf(run), (tool) =>
    Effect.forEach(
      ["ffmpeg", "ffprobe"],
      (file) =>
        execute(spawn, { tool, file, args: ["-version"], cwd: tool.dir }, () => Effect.void),
      { discard: true },
    ),
  );

const encodersOf = (spawn: Spawn, run: ProcessorRun) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const lines: Array<string> = [];
    const { exit, stderr } = yield* execute(
      spawn,
      { tool, file: "ffmpeg", args: ["-hide_banner", "-encoders"], cwd: tool.dir },
      (l) => Effect.sync(() => void lines.push(l)),
    );
    if (exit !== 0) return yield* Effect.fail(final("ffmpeg", { raw: stderr.join("\n") }));
    return hardwareEncoders(lines);
  });

// A quality number in each family's own scale, about what Automatic
// asks, for a trial: a card may refuse how a quality is given, as an Intel
// Mac's VideoToolbox refuses a constant quality.
const trialQuality: Readonly<Record<Family, number>> = {
  videotoolbox: 62,
  nvenc: 24,
  qsv: 24,
  amf: 22,
};
// The trials of `e`, each a second of a made-up picture through it into
// nothing, with the arguments a conversion gives it (its quality, its
// preset, its pixel format), at each depth a conversion may ask of its
// codec: 8 bits, and 10 for H.265 and AV1, which keep an HDR picture's
// range.  A card passes only when every trial does, so one that can't make
// a 10-bit picture is never handed one.
export const trialArgs = (e: HardwareEncoder): ReadonlyArray<ReadonlyArray<string>> =>
  (e.codec === "h264" ? ([8] as const) : ([8, 10] as const)).map((depth) => [
    "-nostdin",
    "-hide_banner",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=256x144:rate=30:duration=1",
    ...hardwareArgs(
      {
        codec: e.codec,
        quality: trialQuality[familyOf(e.encoder) ?? "nvenc"],
        depth,
      },
      e.encoder,
      "mkv",
    ),
    "-f",
    "null",
    "-",
  ]);
const trialOf = (spawn: Spawn, e: HardwareEncoder, run: ProcessorRun) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    for (const args of trialArgs(e)) {
      const { exit, stderr } = yield* execute(
        spawn,
        { tool, file: "ffmpeg", args, cwd: tool.dir },
        () => Effect.void,
      );
      if (exit !== 0)
        return yield* Effect.fail(final("encoder_failed", { raw: stderr.join("\n") }));
    }
  });

// One second of a made-up picture through `args` into nothing: whether this
// FFmpeg can do what they ask, as the graphics cards' trials ask of a card.
const tried = (spawn: Spawn, tool: ToolRef, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { exit, stderr } = yield* execute(
      spawn,
      {
        tool,
        file: "ffmpeg",
        args: [
          "-nostdin",
          "-hide_banner",
          "-v",
          "warning",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=256x144:rate=30:duration=1",
          ...args,
          "-f",
          "null",
          "-",
        ],
        cwd: tool.dir,
      },
      () => Effect.void,
    );
    return exit === 0 && !stderr.some((l) => /incompatible pixel format/i.test(l));
  });

// How a deep picture is made where its encoder can't keep 10 bits: 8-bit and
// never tagged HDR.  `tonemap`: an HDR picture is tone-mapped to SDR in
// BT.709, which needs zscale, a filter a build may lack; without it only its
// tags change.
interface EightBitWay {
  readonly hdr: boolean;
  readonly tonemap: boolean;
}

// How to make a picture deeper than 8 bits in `codec`, none where this
// FFmpeg's encoder keeps 10 bits.  An encoder built without them, as a libvpx
// without `--enable-vp9-highbitdepth` or an 8-bit-only x264 or x265, refuses
// the format or profile, or FFmpeg warns that it picks 8 bits instead.
const eightBitWay = (spawn: Spawn, tool: ToolRef, codec: VideoCodec, hdr: boolean) =>
  Effect.gen(function* () {
    const encoder = pictureEncoders[codec].name;
    const keeps = yield* tried(spawn, tool, [
      "-c:v",
      encoder,
      ...(codec === "vp9" ? ["-profile:v", "2"] : []),
      "-pix_fmt",
      "yuv420p10le",
    ]);
    if (keeps) return undefined;
    const tonemap =
      hdr &&
      (yield* tried(spawn, tool, [
        "-vf",
        `format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc,${toSdr}`,
        "-c:v",
        encoder,
      ]));
    return { hdr, tonemap } satisfies EightBitWay;
  });

// What makes a deep picture 8-bit and, when it was HDR, untagged as it:
// `setparams` retags the frames, which the output's own colour options
// don't override, and its HDR10 side data, which x265 and SVT-AV1 copy into
// the file, goes.  `on` picks the picture stream the options are for.
const eightBitArgs = (w: EightBitWay, on: string): ReadonlyArray<string> => {
  const filters = [
    ...(w.tonemap ? [toSdr] : []),
    ...(w.hdr
      ? [...dropHdr10, "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709"]
      : []),
  ];
  return [
    ...(filters.length === 0 ? [] : [`-filter${on}`, filters.join(",")]),
    `-pix_fmt${on}`,
    "yuv420p",
  ];
};

// What a pass answers of an `EightBitWay`.
const eightBitOf = (w: EightBitWay): EightBit => (w.tonemap ? "hdr" : w.hdr ? "retagged" : "sdr");

// The encoder an exact cut re-encodes a picture with, and its quality:
// visually lossless for the stretch it touches.
// Options by name, each given for the picture's output stream alone.
const pictureEncoders: Readonly<
  Record<
    VideoCodec,
    { readonly name: string; readonly options: ReadonlyArray<readonly [string, string]> }
  >
> = {
  h264: {
    name: "libx264",
    options: [
      ["crf", "18"],
      ["preset", "medium"],
    ],
  },
  hevc: {
    name: "libx265",
    options: [
      ["crf", "20"],
      ["preset", "medium"],
    ],
  },
  vp9: {
    name: "libvpx-vp9",
    options: [
      ["crf", "30"],
      ["b", "0"],
      ["row-mt", "1"],
    ],
  },
  vp8: {
    name: "libvpx",
    options: [
      ["crf", "10"],
      ["b", "10M"],
    ],
  },
  av1: {
    name: "libsvtav1",
    options: [
      ["crf", "30"],
      ["preset", "8"],
    ],
  },
  other: {
    name: "libx264",
    options: [
      ["crf", "18"],
      ["preset", "medium"],
    ],
  },
};

// A time in milliseconds as FFmpeg's seconds, to the millisecond or the
// microsecond.
const seconds = (ms: number): string => (ms / 1000).toFixed(3);
const micros = (ms: number, round: (n: number) => number = Math.round): string =>
  (round(ms * 1000) / 1e6).toFixed(6);

const holdsMedia = (input: Make["inputs"][number]): boolean =>
  input.streams.some((s) => s.kind === "picture" || s.kind === "sound");
type InputCut = {
  -readonly [K in keyof NonNullable<Prepared["cut"]>[number]]: NonNullable<
    Prepared["cut"]
  >[number][K];
};

// The input the output's picture comes from, which an exact cut cuts.
const firstPicture = (m: Pick<Make, "inputs">): number =>
  m.inputs.findIndex((input) => input.streams.some((s) => s.kind === "picture"));

// `url`: the link the first input has where FFmpeg doesn't read it, for a
// file given none (`make`).
type Making = Make & { readonly url?: string };
type Tagged = Pick<Making, "tags" | "lyrics" | "container" | "cover" | "url">;
// An MP3 with a cover is given ID3v2.3 tags, any other ID3v2.4's.
const olderId3 = (m: Tagged): boolean => m.cover !== undefined && m.container === "mp3";
// The artists `m` writes one by one, and how its container holds them; none
// for a song of one, or in a container that holds only the line.
const artistsApart = (m: Tagged) => {
  if (m.tags === undefined || m.tags === "none") return undefined;
  const names = namesOf(m.tags.artists ?? []);
  const way = artistsWay(m.container, olderId3(m));
  return names.length > 1 && way !== undefined ? { names, way } : undefined;
};

// Each tag as FFmpeg's generic key, which its muxers map to their own
// (movenc.c, id3v2enc.c, vorbiscomment.c, matroskaenc.c).
const songKeys = new Set(["title", "artist", "album_artist", "album", "track", "date"]);
const tagPairs = (m: Tagged): ReadonlyArray<readonly [string, string]> => {
  const key = lyricsKey(m.container);
  const text = m.lyrics?.text?.replaceAll("\0", "") ?? "";
  const words = m.tags === "none" || key === undefined || text === "" ? [] : [[key, text] as const];
  if (m.tags === "none") return words;
  const c = m.container;
  const link = m.tags?.link ?? m.url;
  const url =
    link === undefined || link === "" || !holdsLink(c)
      ? []
      : [[LINK_TAG, plainLink(link)] as const];
  if (m.tags === undefined) return [...url, ...words];
  const t = m.tags;
  const apart = artistsApart(m);
  const mp4 = c === "mp4" || c === "m4a";
  const pairs: Array<readonly [string, string | number | undefined]> = [
    ["title", t.title],
    ["artist", t.artist],
    // Divided once the file is made (`divideArtists`); MP4's are added then,
    // where they are.
    [
      ARTISTS_TAG,
      apart === undefined || apart.way === "mp4" ? undefined : packArtists(apart.names, apart.way),
    ],
    ["album_artist", t.albumArtist],
    ["album", t.album],
    ["track", t.track !== undefined && t.tracks !== undefined ? `${t.track}/${t.tracks}` : t.track],
    ["show", t.show],
    ["season_number", t.season],
    ["episode_sort", t.episode],
    ["date", t.date],
    ["genre", t.genre],
    ["description", t.description],
    ...(mp4 ? ([["synopsis", t.description]] as const) : []),
    ["comment", t.link],
    // MP4's muxer drops a key it doesn't know (`Tags.item`).
    ...(mp4 ? [] : ([[ITEM_TAG, t.item]] as const)),
  ];
  // No argument and no tag holds a NUL.
  return [
    ...pairs.flatMap(([k, v]) => {
      const text = v === undefined ? "" : String(v).replaceAll("\0", "");
      const out = v === "" && (k === "artist" || k === "album_artist");
      return text === "" && !out ? [] : [[k, text] as const];
    }),
    ...url,
    ...words,
  ];
};
// The tags that go in the FFMETADATA file, never on the command line: they say
// what the person downloaded, its link among them, and other users of the
// computer can read a command line.  Windows' also holds 32,767 characters in
// all, and an MP4's description is given twice.  An empty one, which takes a
// tag out, says so only as an argument.
const filedTags = (make: Tagged): ReturnType<typeof tagPairs> =>
  tagPairs(make).filter(([, v]) => v !== "");

// The ReplayGain track tags FFmpeg writes for a sound of loudness `m`, in
// the container's own form: R128_TRACK_GAIN for Opus (Q7.8 dB to −23 LUFS,
// RFC 7845), the REPLAYGAIN_TRACK_* pair for the rest that hold free-form
// tags; none for MP4, whose players read freeform items FFmpeg doesn't
// write (`tagFreeform` adds them after it), nor WAV, which holds none.
export const loudnessTags = (
  m: Loudness,
  c: Container,
): ReadonlyArray<readonly [string, string]> => {
  if (c === "mp4" || c === "m4a" || c === "wav") return [];
  if (c === "opus") {
    const q78 = Math.round((-23 - m.integrated) * 256);
    return [["R128_TRACK_GAIN", String(Math.max(-32768, Math.min(32767, q78)))]];
  }
  return replayGain(m);
};
// loudnorm's options for the target: ReplayGain 2.0's level, a true peak of
// −1 dBTP and a loudness range of up to 11 LU, EBU R128's defaults else.
const loudnormTarget = `I=${LOUDNESS_TARGET}:TP=-1:LRA=11`;
// The second pass that brings a sound of loudness `m` to the target: a
// linear gain where the sound's range and peak allow one, else loudnorm's
// own dynamic levelling.
// loudnorm works at 192 kHz, so the sound is resampled to 48 kHz, which
// every codec Arroxy converts to takes.
export const adjustFilter = (m: Loudness) =>
  [
    `loudnorm=${loudnormTarget}`,
    `measured_I=${m.integrated}`,
    `measured_TP=${m.truePeak}`,
    `measured_LRA=${m.range}`,
    `measured_thresh=${m.threshold}`,
    `offset=${m.offset}`,
    "linear=true",
    "print_format=none",
  ].join(":") + ",aresample=48000";

// The ReplayGain and R128 tags a container may hold, which `left_out` removes.
const loudnessKeys = [
  "REPLAYGAIN_TRACK_GAIN",
  "REPLAYGAIN_TRACK_PEAK",
  "REPLAYGAIN_ALBUM_GAIN",
  "REPLAYGAIN_ALBUM_PEAK",
  "R128_TRACK_GAIN",
  "R128_ALBUM_GAIN",
];

// How many sound tracks the output has.
const soundTracks = (make: Pick<Make, "inputs">): number =>
  make.inputs.reduce((n, i) => n + i.streams.filter((s) => s.kind === "sound").length, 0);

export const makeArgs = (make: Make, run: ProcessorRun, prepared: Prepared = {}) => {
  const evened = typeof make.loudness === "object" ? make.loudness : undefined;
  const args = ["-nostdin", "-hide_banner", "-v", "error", "-nostats", "-progress", "pipe:1", "-y"];
  const c = make.container;
  // FFmpeg's input number for each input's picture, sound and subtitles,
  // and the input itself for any other stream, and whether each comes as
  // pieces of its own.
  const at: Array<{
    readonly picture: number;
    readonly sound: number;
    readonly other: number;
    readonly self: number;
    readonly pieces: {
      readonly picture: boolean;
      readonly sound: boolean;
      readonly subtitle: boolean;
    };
  }> = [];
  let next = 0;
  const concatInput = (list: string) => {
    args.push("-f", "concat", "-safe", "0", "-i", `file:${list}`);
    return next++;
  };
  // A conversion's picture cut to several stretches: the stretches are
  // kept by a filter graph of its own, ahead of the conversion's filters,
  // from the input read to the last stretch's end.
  const stretched =
    prepared.picture?._tag === "select" && make.picture !== undefined
      ? make.inputs[firstPicture(make)]?.keep
      : undefined;
  make.inputs.forEach((input, i) => {
    const cut = prepared.cut?.[i];
    const one = input.keep?.length === 1 && holdsMedia(input) ? input.keep[0] : undefined;
    // Where its one stretch's first frame is, when `make` read it.
    const firstFrame =
      prepared.picture?._tag === "encode" && firstPicture(make) === i
        ? prepared.picture.from
        : undefined;
    const joinedHere = prepared.picture?._tag === "joined" && firstPicture(make) === i;
    // The input itself, sought to its one stretch, for what no list reads.
    const self = input.streams.some((x) =>
      x.kind === "picture"
        ? cut?.picture === undefined && !joinedHere
        : x.kind === "sound"
          ? cut?.sound === undefined
          : x.kind === "subtitle"
            ? cut?.subtitles === undefined
            : true,
    );
    let own = -1;
    if (self) {
      args.push(
        ...(one === undefined || one.from <= 0
          ? []
          : ["-ss", micros(firstFrame ?? one.from, Math.ceil)]),
        ...(one?.to === undefined ? [] : ["-to", micros(one.to, Math.floor)]),
        // Its end is given as well as filtered: without it a lowered frame rate
        // (`convertFilter`) repeats the last picture kept up to the input's end.
        ...(stretched?.at(-1)?.to === undefined || firstPicture(make) !== i
          ? []
          : ["-to", micros(stretched.at(-1)!.to!, Math.ceil)]),
        ...toMake(input),
      );
      own = next++;
    }
    if (cut?.picture?.before !== undefined) args.push("-itsoffset", micros(-cut.picture.before));
    const picture = cut?.picture === undefined ? own : concatInput(cut.picture.list);
    if (cut?.sound !== undefined && cut.sound.offset > 0)
      args.push("-itsoffset", micros(cut.sound.offset));
    const sound = cut?.sound === undefined ? own : concatInput(cut.sound.list);
    const subs = cut?.subtitles;
    let other = own;
    if (subs?._tag === "list") {
      if (subs.offset > 0) args.push("-itsoffset", micros(subs.offset));
      other = concatInput(subs.list);
    } else if (subs?._tag === "none") {
      args.push("-t", "0", ...toMake(input));
      other = next++;
    }
    at.push({
      picture,
      sound,
      other,
      self: own,
      pieces: {
        picture: cut?.picture !== undefined,
        sound: cut?.sound !== undefined,
        subtitle: cut?.subtitles?._tag === "list",
      },
    });
  });
  // The first input's tags, where it is read only from pieces cut from it,
  // which don't hold them: opened once more for them alone.
  const unopened = make.tags !== "none" && at[0]?.self === -1;
  const tagsFrom = unopened ? next++ : 0;
  if (unopened) args.push("-t", "0", ...toMake(make.inputs[0]!));
  const joined = prepared.picture?._tag === "joined" ? next++ : undefined;
  if (prepared.picture?._tag === "joined")
    args.push("-f", "concat", "-safe", "0", "-i", `file:${prepared.picture.list}`);
  const meta = prepared.meta === undefined ? undefined : next++;
  if (prepared.meta !== undefined) args.push("-f", "ffmetadata", "-i", `file:${prepared.meta}`);
  const cover = make.cover !== undefined && coverStream.has(c) ? next++ : undefined;
  if (cover !== undefined) args.push(...toOpen(make.cover!));

  if (stretched !== undefined) {
    const i = firstPicture(make);
    const s = make.inputs[i]!.streams.find((x) => x.kind === "picture")!;
    args.push(
      "-filter_complex",
      `[${at[i]!.picture}:${s.index}]${keepFilter(stretched)},${convertFilter(make.picture!)}[cut]`,
    );
  }
  let pictures = 0;
  make.inputs.forEach((input, i) => {
    for (const s of input.streams) {
      if (s.kind === "picture") pictures++;
      const a = at[i]!;
      const rank = input.streams.filter((x) => x.kind === s.kind).indexOf(s);
      args.push(
        "-map",
        s.kind === "picture"
          ? stretched !== undefined && pictures === 1
            ? "[cut]"
            : joined !== undefined
              ? `${joined}:0`
              : `${a.picture}:${a.pieces.picture ? 0 : s.index}`
          : s.kind === "sound"
            ? `${a.sound}:${a.pieces.sound ? rank : s.index}`
            : s.kind === "subtitle"
              ? `${a.other}:${a.pieces.subtitle ? rank : s.index}`
              : `${a.self}:${s.index}`,
      );
    }
  });
  if (cover !== undefined) args.push("-map", `${cover}:0`);

  args.push("-c:v", "copy");
  if (make.picture !== undefined)
    args.push(...convertArgs(make.picture, c, stretched !== undefined));
  else if (prepared.picture?._tag === "encode") {
    const e = pictureEncoders[prepared.picture.codec];
    args.push("-c:v:0", e.name);
    for (const [name, value] of e.options) args.push(`-${name}:v:0`, value);
    if (prepared.picture.eightBit !== undefined)
      args.push(...eightBitArgs(prepared.picture.eightBit, ":v:0"));
    if (prepared.picture.codec === "hevc" && (c === "mp4" || c === "m4a"))
      args.push("-tag:v:0", "hvc1");
  }
  // A FLAC's header says how long its sound is and what it sums to, and a
  // copy keeps the whole file's.  So a cut one is written again, which loses
  // nothing, and so is one made from a file that isn't a FLAC, such as a
  // video, whose sound may have been cut before.  An uncut FLAC's own header
  // is taken at its word.  FFmpeg calls more than 24 bits a sample
  // experimental.
  const headed = make.inputs.every((x, i) => /\.flac$/i.test(x.path) && !at[i]!.pieces.sound);
  if (make.sound === "copy" && c === "flac" && !headed)
    args.push("-c:a", "flac", "-strict:a", "experimental");
  else if (make.sound === "copy") args.push("-c:a", "copy");
  else {
    const { codec, bitrate } = make.sound;
    args.push("-c:a", encoders[codec]);
    // Each converted track brought to the target by its own measure, and to
    // Opus in a layout it has.  In one filter: FFmpeg keeps only the last
    // given for a track.
    for (let n = 0; n < soundTracks(make); n++) {
      const measured = evened?.adjust ? evened.measured[n] : undefined;
      const filters = [
        ...(measured === undefined ? [] : [adjustFilter(measured)]),
        ...(codec === "opus" ? [opusLayouts] : []),
      ];
      if (filters.length > 0) args.push(`-filter:a:${n}`, filters.join(","));
    }
    if (bitrate !== undefined && lossy.has(codec))
      args.push("-b:a", `${Math.round(bitrate / 1000)}k`);
  }
  args.push("-c:s", "copy");
  let subtitle = 0;
  for (const input of make.inputs)
    for (const s of input.streams) {
      if (s.kind !== "subtitle") continue;
      if (s.codec !== undefined) args.push(`-c:s:${subtitle}`, subtitleEncoders[s.codec]);
      // Said of each: a copy keeps its input's mark, and FFmpeg marks by itself
      // the first of several only where no other mark is asked for.
      args.push(`-disposition:s:${subtitle}`, s.plays === true ? "+default" : "-default");
      subtitle++;
    }
  if (cover !== undefined) args.push(`-disposition:v:${pictures}`, "attached_pic");
  // One default sound track, the first: each input's own is its default,
  // which a copy keeps, so a player would find every track marked.
  // Only that flag changes: a track's others, as a dub's, stay.
  const sounds = soundTracks(make);
  if (sounds > 1)
    for (let n = 0; n < sounds; n++)
      args.push(`-disposition:a:${n}`, n === 0 ? "+default" : "-default");

  let out = 0;
  for (const input of make.inputs)
    for (const s of input.streams) {
      if (s.language !== undefined)
        args.push(`-metadata:s:${out}`, `language=${languageFor(s.language, c)}`);
      if (s.title !== undefined)
        args.push(`-metadata:s:${out}`, `title=${s.title.replaceAll("\0", "")}`);
      out++;
    }
  if (make.cover !== undefined && c === "mkv")
    args.push(
      "-attach",
      `file:${make.cover}`,
      "-metadata:s:t:0",
      "mimetype=image/jpeg",
      "-metadata:s:t:0",
      "filename=cover.jpg",
    );

  // Global tags: the first input's unless `none`, those of the FFMETADATA
  // file (`filedTags`, and Ogg's cover and chapters) before them, then those
  // taken out.
  const filed = meta !== undefined && (isOgg(c) || filedTags(make).length > 0);
  if (make.tags === "none") args.push("-map_metadata:g", filed ? String(meta) : "-1");
  else if (filed || unopened) {
    if (filed) args.push("-map_metadata:g", String(meta));
    args.push("-map_metadata:g", String(tagsFrom));
    // Named so, the first input's tags bring these, which FFmpeg leaves out
    // by itself (ffmpeg_mux_init.c, `copy_metadata_default`).
    for (const k of ["creation_time", "company_name", "product_name", "product_version"])
      args.push("-metadata", `${k}=`);
  }
  for (const [k, v] of tagPairs(make)) {
    if (v === "") args.push("-metadata", `${k}=`);
    // Ogg keeps the file's tags on its sound track, and FFmpeg writes those a
    // track brings from its input over the file's.  Its other tags stay.
    if (isOgg(c) && (songKeys.has(k) || k === LINK_TAG || k === lyricsKey(c)))
      args.push("-metadata:s:a:0", `${k}=`);
  }
  // The words the first input's tags hold go where others take their place,
  // under whatever key it has them, and where they are taken out.
  const over = make.lyrics?.over;
  if (over !== undefined && make.tags !== "none") {
    const written = tagPairs(make).some(([k]) => k.toLowerCase() === over.toLowerCase());
    if (!written) args.push("-metadata", `${over}=`);
    if (isOgg(c) && !(written && over === lyricsKey(c))) args.push("-metadata:s:a:0", `${over}=`);
  }
  // FFmpeg reads several artists as one value or as the first alone, so
  // those of the file it copies tags from are left out, never written wrong.
  const apart = artistsApart(make);
  if (make.tags !== "none" && (apart === undefined || apart.way === "mp4"))
    args.push("-metadata:g", `${ARTISTS_TAG}=`);
  if (make.tags !== "none" || make.artists === "left_out")
    for (let n = 0; n < soundTracks(make); n++) args.push(`-metadata:s:a:${n}`, `${ARTISTS_TAG}=`);
  if (make.loudness === "left_out") {
    // An empty value removes a tag, the file's and each sound track's.
    for (const k of loudnessKeys) args.push("-metadata", `${k}=`);
    for (let n = 0; n < soundTracks(make); n++)
      for (const k of loudnessKeys) args.push(`-metadata:s:a:${n}`, `${k}=`);
  } else if (evened !== undefined && !(evened.adjust && make.sound !== "copy")) {
    // An adjusted sound is even already: tags would even it twice.  Each
    // track's where the container holds them per track, else the file's, as
    // its one sound track's.
    const perTrack = c === "mkv" || c === "webm";
    evened.measured.forEach((m, n) => {
      if (m === undefined || (!perTrack && soundTracks(make) !== 1)) return;
      for (const [k, v] of loudnessTags(m, c))
        args.push(...(perTrack ? [`-metadata:s:a:${n}`] : ["-metadata"]), `${k}=${v}`);
    });
  }
  // Ogg's chapters are the tags of the FFMETADATA file, mapped above: FFmpeg's
  // own Ogg writer would put a chapter a second late when its start's
  // milliseconds are 500 or more.
  args.push(
    "-map_chapters",
    // A file's own chapters are its first input's, except in Ogg, where they
    // come from the FFMETADATA file as tags like any others (`make`).
    make.chapters === "own" && !isOgg(c)
      ? "0"
      : !isOgg(c) && meta !== undefined && (make.chapters?.length ?? 0) > 0
        ? String(meta)
        : "-1",
  );
  if (olderId3(make)) args.push("-id3v2_version", "3");
  if (c === "mp4" || c === "m4a") args.push("-movflags", "+faststart");
  if (run.threads !== undefined) args.push("-threads", String(run.threads));
  args.push("-f", muxers[c], `file:${make.output}`);
  return args;
};

// Reads `-progress` blocks: `key=value` lines, each block ended by
// `progress=continue` or `progress=end`, any value `N/A` when FFmpeg
// doesn't know it yet.  `out_time_ms` is in microseconds too, so only
// `out_time_us` is read (ffmpeg.c, print_report).
const progressReader = (duration: number | undefined, report: Report) => {
  let block = new Map<string, string>();
  return (line: string): Effect.Effect<void> => {
    const eq = line.indexOf("=");
    if (eq < 0) return Effect.void;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key !== "progress") {
      block.set(key, value);
      return Effect.void;
    }
    const got = block;
    block = new Map();
    if (duration !== undefined) {
      const us = numberOf(got.get("out_time_us"));
      if (us === undefined && value !== "end") return Effect.void;
      const done = value === "end" ? duration : Math.min(Math.max(us ?? 0, 0) / 1e6, duration);
      const speed = numberOf(got.get("speed")?.replace(/x$/, ""));
      return report.progress(
        present({ done, total: duration, unit: "seconds" as const, rate: speed }),
      );
    }
    const size = numberOf(got.get("total_size"));
    return size === undefined ? Effect.void : report.progress({ done: size, unit: "bytes" });
  };
};

// A full drive, in FFmpeg's words.
const NO_SPACE = /No space left on device/i;
// A file past the largest its drive takes, 4 GB on FAT32, in the system's,
// which end the line: a file may have them in its name.
const TOO_BIG = /: File too large\s*$/i;
// What FFmpeg's stderr says went wrong, in order: the first code whose
// pattern matches any line wins.  Patterns are FFmpeg's own messages:
// movenc.c, matroskaenc.c (WebM), mp3enc.c, oggenc.c and riffenc.c refuse
// a codec their container can't hold; demuxers and decoders report a
// broken input.  None is transient: the same inputs fail the same way.
export const ffmpegErrors: ReadonlyArray<{
  readonly code: "no_space" | "file_too_big" | "container" | "corrupt_input";
  readonly pattern: RegExp;
}> = [
  { code: "no_space", pattern: NO_SPACE },
  { code: "file_too_big", pattern: TOO_BIG },
  {
    code: "container",
    pattern:
      /Could not find tag for codec|codec not currently supported in container|only supported in MP4|are supported for WebM|Exactly one MP3 audio stream is required|Unsupported codec id in stream|codec not supported in WAVE format|does not support.*codec|codec .* is not supported by this format/i,
  },
  {
    code: "corrupt_input",
    pattern:
      /Invalid data found when processing input|moov atom not found|Error while decoding|corrupt|partial file/i,
  },
];

// What FFmpeg says of an input that ends before it said it would, MP4's
// words and Matroska's.
const endsEarly = /partial file|File ended prematurely/;

// Whether `line` names `path` as a whole name, not as the start of a longer one.
const names = (line: string, path: string): boolean => {
  for (let at = line.indexOf(path); at >= 0; at = line.indexOf(path, at + 1)) {
    const rest = line.slice(at + path.length);
    if (rest === "" || /^([\s'":,]|\.(\s|$))/.test(rest)) return true;
  }
  return false;
};

// The files a command reads, in the order FFmpeg numbers them: each `-i`'s.
const inputsOf = (args: ReadonlyArray<string>): ReadonlyArray<string> =>
  args.flatMap((a, i) => (args[i - 1] === "-i" ? [a.replace(/^file:/, "")] : []));

// The ffconcat `make` writes of the pieces it cut of a kind from input `i`,
// or, with no `i`, of the picture an exact cut makes of its picture input.
const cutList = (m: Make, kind: "picture" | "sound" | "subtitle", i?: number): string =>
  i === undefined ? `${m.output}.picture.ffconcat` : `${m.output}.${i}.${kind}.ffconcat`;

// The file of `make`'s inputs that `file`, which a command read, stands
// for: an ffconcat of `make`'s own (`cutList`) stands for the input its
// pieces were cut from, which a piece of a corrupt input is corrupt in.
const inputOf = (m: Make, file: string): string => {
  const cut = (["picture", "sound", "subtitle"] as const).flatMap((kind) =>
    m.inputs.flatMap((input, i) => (cutList(m, kind, i) === file ? [input.path] : [])),
  )[0];
  const picture = m.inputs[firstPicture(m)]?.path;
  return cut ?? (file === cutList(m, "picture") && picture !== undefined ? picture : file);
};

// The input a corrupt-input error is about, of the command's `inputs`: the
// one a line names by path, else by FFmpeg's input number (`in#1`,
// `aist#1:0`), else the only one they all stand for (`inputOf`); none when
// several could be.  A number
// counts the command's own inputs, a cut input's lists and a piece's
// single input included, never `make`'s, which `inputOf` maps them to.
const corruptInput = (
  m: Make,
  stderr: ReadonlyArray<string>,
  inputs: ReadonlyArray<string>,
): string | undefined => {
  const paths = [...inputs].sort((a, b) => b.length - a.length);
  for (const line of stderr) {
    const named = paths.find((p) => names(line, p));
    if (named !== undefined) return named;
  }
  for (const line of stderr) {
    const n = /(?:^|\[)(?:in|[a-z]?ist)#(\d+)/.exec(line)?.[1];
    const input = n === undefined ? undefined : inputs[Number(n)];
    if (input !== undefined) return input;
  }
  const [only, ...others] = new Set(inputs.map((x) => inputOf(m, x)));
  return others.length === 0 ? only : undefined;
};

// `line` with any file in the folder of one of `paths` named by its name
// alone (the files `make` writes beside its output included), so a record
// keeps no folder of the person's.
const namesAlone = (line: string, paths: ReadonlyArray<string>): string =>
  [...new Set(paths.map((p) => p.slice(0, folderOf(p).length + 1)))]
    .sort((a, b) => b.length - a.length)
    .reduce((l, f) => l.split(f).join(""), line);

// A failure of `make`'s that Arroxy doesn't recognize, with the tool's or
// the file system's own words, `lines`, each file in them by its name alone.
const unrecognized = (m: Make, lines: ReadonlyArray<string>): ProcessorError =>
  final("ffmpeg", { raw: lines.map((l) => namesAlone(l, pathsOf(m))).join("\n") });
// A file of the adapter's own, such as a list of pieces, that it couldn't
// write.  The system's own error is the cause: Effect's text leaves its code out.
const unwritten = (m: Make, e: PlatformError.PlatformError): ProcessorError =>
  (e.reason.cause as { readonly code?: unknown } | undefined)?.code === "ENOSPC"
    ? final("no_space")
    : unrecognized(m, [String(e)]);

// FFmpeg's line for an error, as a person reads it: without its
// `[muxer @ 0x…]` tags, files by their names alone (`namesAlone`), and a
// line naming none of `paths` led by the name of `about`, as FFmpeg 6 led it.
const saidLine = (line: string, paths: ReadonlyArray<string>, about?: string): string => {
  const named = namesAlone(line.replace(/^(?:\[[^\]]*\]\s*)+/, "").replace(/^file:/, ""), paths);
  return about === undefined || paths.some((p) => names(line, p))
    ? named
    : `${baseName(about)}: ${named}`;
};
// The files `make` reads and writes.
const pathsOf = (make: Make): ReadonlyArray<string> => [
  ...make.inputs.map((i) => i.path),
  ...(make.cover === undefined ? [] : [make.cover]),
  make.output,
];
const baseName = (p: string): string =>
  p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);

// The error a failed command of `make`'s ends with, from ffmpeg's stderr
// and the command's `args`; `said`, the line that told it.
export const classify = (
  stderr: ReadonlyArray<string>,
  make: Make,
  args: ReadonlyArray<string>,
): ProcessorError => {
  const hit = ffmpegErrors.find((e) => stderr.some((l) => e.pattern.test(l)));
  const line = hit === undefined ? undefined : stderr.find((l) => hit.pattern.test(l));
  switch (hit?.code) {
    case "no_space":
    case "file_too_big":
      return final(hit.code);
    case "container":
      return final("container", {
        params: { container: make.container },
        said: saidLine(line!, pathsOf(make)),
      });
    case "corrupt_input": {
      const read = corruptInput(make, stderr, inputsOf(args));
      const path = read === undefined ? undefined : inputOf(make, read);
      return final("corrupt_input", {
        ...(path === undefined ? {} : { params: { path } }),
        said: saidLine(line!, pathsOf(make), path),
      });
    }
    case undefined:
      return unrecognized(make, stderr);
  }
};

// ---- files `make` writes beside the output

// An FFMETADATA value: `=`, `;`, `#`, `\` and a line break are escaped
// with a backslash (libavformat/ffmetaenc.c); a `\r` ends a line for its
// reader too.  A `\` at the end is given a space after it: FFmpeg 9.0.2's
// reader takes any `\` before the line's end for one that escapes it, and
// would read the next line into the value.
const metaValue = (v: string): string =>
  v.replace(/[\\=;#\r\n]/g, (ch) => `\\${ch}`).replace(/\\$/, "\\ ");

// A JPEG's size from its first start-of-frame marker; 0×0 when it has none.
export const jpegSize = (b: Uint8Array): { readonly width: number; readonly height: number } => {
  let i = 2;
  while (i + 8 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1]!;
    if (m === 0xff || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
      i += m === 0xff ? 1 : 2;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
    i += 2 + ((b[i + 2]! << 8) | b[i + 3]!);
  }
  return { width: 0, height: 0 };
};

// Ogg's cover: a FLAC picture block, base64, as the METADATA_BLOCK_PICTURE
// comment (the Vorbis comment field spec; FLAC format, METADATA_BLOCK_PICTURE).
export const flacPicture = (jpeg: Uint8Array): string => {
  const mime = new TextEncoder().encode("image/jpeg");
  const { width, height } = jpegSize(jpeg);
  const block = new Uint8Array(32 + mime.length + jpeg.length);
  const view = new DataView(block.buffer);
  let at = 0;
  const u32 = (n: number) => {
    view.setUint32(at, n);
    at += 4;
  };
  u32(3); // the front cover
  u32(mime.length);
  block.set(mime, at);
  at += mime.length;
  u32(0); // no description
  u32(width);
  u32(height);
  u32(24);
  u32(0);
  u32(jpeg.length);
  block.set(jpeg, at);
  return Buffer.from(block).toString("base64");
};

const isOgg = (c: Container) => c === "ogg" || c === "opus";

// A chapter's start as Vorbis comments write it, `hh:mm:ss.mmm`, the
// milliseconds cut off, never rounded up into the seconds.
const vorbisTime = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(t / 3_600_000))}:${two(Math.floor(t / 60_000) % 60)}:${two(Math.floor(t / 1000) % 60)}.${String(t % 1000).padStart(3, "0")}`;
};

// The FFMETADATA file a pass reads its chapters, Ogg's cover and its tags
// (`filedTags`) from.
// With `vorbis` (Ogg and Opus) the chapters are the tags `CHAPTERnnn` and
// `CHAPTERnnnNAME` of the Vorbis chapter extension, which a player reads
// from the file's comments, written here because FFmpeg's own Ogg writer
// rounds a start's seconds up from 500 ms on (its `vorbiscomment.c`, every
// release); a chapter past the 999th, which the extension has no number
// for, is left out.
export const metadataFile = (
  chapters: ReadonlyArray<Chapter>,
  oggCover?: string, // METADATA_BLOCK_PICTURE's value
  vorbis = false,
  tags: ReadonlyArray<readonly [string, string]> = [],
): string =>
  [
    ";FFMETADATA1",
    ...(oggCover === undefined ? [] : [`METADATA_BLOCK_PICTURE=${oggCover}`]),
    ...tags.map(([k, v]) => `${k}=${metaValue(v)}`),
    ...(vorbis
      ? chapters.slice(0, 999).flatMap((ch, i) => {
          const key = `CHAPTER${String(i + 1).padStart(3, "0")}`;
          return [`${key}=${vorbisTime(ch.start)}`, `${key}NAME=${metaValue(ch.title)}`];
        })
      : chapters.flatMap((ch) => [
          "[CHAPTER]",
          "TIMEBASE=1/1000",
          `START=${Math.round(ch.start)}`,
          `END=${Math.round(ch.end)}`,
          `title=${metaValue(ch.title)}`,
        ])),
    "",
  ].join("\n");

// An ffconcat file listing stretches of files: each `file` in single
// quotes, a quote closed, escaped and reopened (libavformat/concatdec.c).
// Each piece's `duration`, in ms, when known: how long it stands for,
// which places the next piece, whatever the piece itself ends with, such
// as a subtitle cue running past its stretch.
export const concatList = (
  pieces: ReadonlyArray<{ readonly path: string; readonly duration?: number }>,
): string =>
  [
    "ffconcat version 1.0",
    ...pieces.flatMap((p) => [
      `file '${`file:${p.path}`.replaceAll("'", "'\\''")}'`,
      ...(p.duration === undefined ? [] : [`duration ${micros(p.duration)}`]),
    ]),
    "",
  ].join("\n");

// ---- an exact cut's picture

// The x264 profiles a head re-encoded to match a copied tail may take,
// by ffprobe's name; any other profile, pixel format or codec has its
// whole stretch re-encoded.
const x264Profiles: Readonly<Record<string, string>> = {
  "Constrained Baseline": "baseline",
  Baseline: "baseline",
  Main: "main",
  High: "high",
};

interface PacketProbe {
  readonly streams?: ReadonlyArray<{
    readonly codec_name?: string;
    readonly profile?: string;
    readonly pix_fmt?: string;
    readonly color_transfer?: string;
    readonly time_base?: string;
  }>;
  readonly packets?: ReadonlyArray<{
    readonly pts?: number;
    readonly dts?: number;
    readonly flags?: string;
  }>;
  readonly format?: { readonly start_time?: string };
}

// Windows of a file's time, in the file's own time (counted from where it
// starts): given the ms the file starts at, the `-read_intervals` that
// reads them (`stretches`, `around`).
type Windows = (start: number) => string;

// A picture stream's codec and its keyframes, read from its packets in
// the `windows`: each keyframe's time and how far its decoding runs ahead
// of it (the frames B-frames reorder), and every packet's time, in exact
// microseconds of its time base, and the µs the file starts at, which a
// seek counts its time from, also as `moved`, to the nearest tick of that
// time base (`inOwnTime`).  Windows are in own time, but
// ffprobe reads `-read_intervals` as the file's absolute time, so the
// file's start is read first and each window is shifted by it: one in
// own time reads the same frames whatever the container starts at.
const keyPackets = (spawn: Spawn, tool: ToolRef, path: string, index: number, windows: Windows) =>
  Effect.gen(function* () {
    const intervals = windows(yield* formatStart(spawn, tool, path));
    const stdout: Array<string> = [];
    const probed = yield* execute(
      spawn,
      {
        tool,
        file: "ffprobe",
        args: [
          "-v",
          "error",
          "-select_streams",
          String(index),
          "-show_entries",
          "stream=codec_name,profile,pix_fmt,color_transfer,time_base:packet=pts,dts,flags:format=start_time",
          "-read_intervals",
          intervals,
          "-print_format",
          "json",
          ...toProbe(path),
        ],
        cwd: folderOf(path),
      },
      (l) => Effect.sync(() => void stdout.push(l)),
    );
    if (probed.exit !== 0)
      return yield* Effect.fail(final("unreadable", { raw: probed.stderr.join("\n") }));
    let p: PacketProbe;
    try {
      p = JSON.parse(stdout.join("\n")) as PacketProbe;
    } catch {
      return yield* Effect.fail(final("unreadable", { raw: stdout.join("\n") }));
    }
    const stream = p.streams?.[0];
    const [num, den] = (stream?.time_base ?? "").split("/").map(Number);
    const us = (t: number) => (t * num! * 1e6) / den!;
    // A keyframe with no decoding time of its own, as Matroska's first
    // packets after a seek, runs ahead by as far as the stream's other
    // keyframes do, else its packets at most, and a tick more, since times
    // rounded to whole ticks can put two such leads one apart.  A guess, wrong
    // where frames come unevenly, so the read begins before a keyframe that a
    // cut starts at (`stretches`): only the file's first, or one right after
    // another, is left to it.
    const leadOf = (keyframes: boolean) =>
      (p.packets ?? []).reduce(
        (most, x) =>
          typeof x.pts === "number" &&
          typeof x.dts === "number" &&
          (!keyframes || (x.flags ?? "").includes("K"))
            ? Math.max(most, x.pts - x.dts)
            : most,
        -1,
      );
    const lead = Math.max(0, leadOf(true) >= 0 ? leadOf(true) : leadOf(false));
    const keys =
      num === undefined || den === undefined || !(num > 0) || !(den > 0)
        ? []
        : (p.packets ?? [])
            .filter((x) => typeof x.pts === "number" && (x.flags ?? "").includes("K"))
            .map((x) => ({
              us: us(x.pts!),
              ahead: Math.max(0, us(typeof x.dts === "number" ? x.pts! - x.dts : lead + 1)),
            }))
            .sort((a, b) => a.us - b.us)
            .filter((x, i, all) => i === 0 || all[i - 1]!.us !== x.us);
    // Every packet's time, which counts a copied stretch's frames.
    const frames =
      num === undefined || den === undefined || !(num > 0) || !(den > 0)
        ? []
        : [
            ...new Set(
              (p.packets ?? []).flatMap((x) => (typeof x.pts === "number" ? [us(x.pts)] : [])),
            ),
          ].sort((a, b) => a - b);
    // Whole µs, as FFmpeg holds it: 0.023 s times 1e6 is 23000.000000000004,
    // which would put a seek 1 µs before the keyframe it aims at.
    const start = Math.round((numberOf(p.format?.start_time) ?? 0) * 1e6);
    return {
      stream,
      keys,
      frames,
      start,
      moved: num! > 0 && den! > 0 ? us(Math.round((start * den!) / (num! * 1e6))) : start,
      endedEarly: probed.stderr.some((l) => endsEarly.test(l)),
    };
  });

// Where stream `index`'s data ends, in ms of the file's own time, its last
// packet's length included, and whether FFmpeg says the file ended early,
// which it doesn't of one that broke off between two packets.  Reads the
// whole file.
const stopOf = (spawn: Spawn, tool: ToolRef, path: string, index: number) =>
  Effect.gen(function* () {
    const start = yield* formatStart(spawn, tool, path);
    let last = 0;
    const { stderr } = yield* execute(
      spawn,
      {
        tool,
        file: "ffprobe",
        args: [
          "-v",
          "error",
          "-select_streams",
          String(index),
          "-show_entries",
          "packet=pts_time,duration_time",
          "-print_format",
          "csv=print_section=0",
          ...toProbe(path),
        ],
        cwd: folderOf(path),
      },
      (l) =>
        Effect.sync(() => {
          const [at, runs] = l.split(",").map(numberOf);
          if (at !== undefined) last = Math.max(last, (at + (runs ?? 0)) * 1000 - start);
        }),
    );
    return { last, endedEarly: stderr.some((l) => endsEarly.test(l)) };
  });

// A picture's packets' times (`keyPackets`) counted from the file's start,
// as a seek or a stretch counts them, and `decodes`, each keyframe's decoding
// time as FFmpeg has it once an MP4 or a Matroska is read.  It takes the file's
// start off in whole ticks of the picture's time base (`moved`), so the two
// differ by up to half a tick where another stream starts the file.
const inOwnTime = <
  P extends {
    readonly keys: ReadonlyArray<{ readonly us: number; readonly ahead: number }>;
    readonly frames: ReadonlyArray<number>;
    readonly start: number;
    readonly moved: number;
  },
>(
  p: P,
) => ({
  keys: p.keys.map((k) => ({ us: k.us - p.start, decodes: k.us - k.ahead - p.moved })),
  frames: p.frames.map((t) => t - p.start),
});

// How long after its stretch's start a copied sound's first packet may
// lie, in ms, before the sound counts as starting late: a cut of a copy
// falls on a packet, which for Opus may be 60 ms long, and a player can't
// tell so small a difference from the source's own.
const LATE_SOUND = 100;

// The time `path`'s format starts at, in ms: where its earliest stream
// starts, as FFprobe's `format=start_time`; 0 where it says none.
const formatStart = (spawn: Spawn, tool: ToolRef, path: string) =>
  Effect.gen(function* () {
    const stdout: Array<string> = [];
    const probed = yield* execute(
      spawn,
      {
        tool,
        file: "ffprobe",
        args: [
          "-v",
          "error",
          "-show_entries",
          "format=start_time",
          "-of",
          "default=noprint_wrappers=1:nokey=1",
          ...toProbe(path),
        ],
        cwd: folderOf(path),
      },
      (l) => Effect.sync(() => void stdout.push(l)),
    );
    if (probed.exit !== 0)
      return yield* Effect.fail(final("unreadable", { raw: probed.stderr.join("\n") }));
    const t = Number(stdout.join("").trim());
    return Number.isFinite(t) ? t * 1000 : 0;
  });

// When each cue of `path`'s subtitle streams `indices` starts, in ms.
const cueStarts = (spawn: Spawn, tool: ToolRef, path: string, indices: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const stdout: Array<string> = [];
    const probed = yield* execute(
      spawn,
      {
        tool,
        file: "ffprobe",
        args: [
          "-v",
          "error",
          "-select_streams",
          "s",
          "-show_entries",
          "packet=stream_index,pts_time",
          "-print_format",
          "json",
          ...toProbe(path),
        ],
        cwd: folderOf(path),
      },
      (l) => Effect.sync(() => void stdout.push(l)),
    );
    if (probed.exit !== 0)
      return yield* Effect.fail(final("unreadable", { raw: probed.stderr.join("\n") }));
    let p: { readonly packets?: ReadonlyArray<{ stream_index?: number; pts_time?: string }> };
    try {
      p = JSON.parse(stdout.join("\n")) as typeof p;
    } catch {
      return yield* Effect.fail(final("unreadable", { raw: stdout.join("\n") }));
    }
    return (p.packets ?? [])
      .filter((x) => indices.includes(x.stream_index ?? -1) && x.pts_time !== undefined)
      .map((x) => Number(x.pts_time) * 1000);
  });

// How one stretch of a picture is copied into a piece of its own, given
// the picture's `keys` and every packet's time (`frames`), both in µs, as
// `inOwnTime` gives them: the arguments that follow the input, and
// `before`, in ms, how far the stretch starts past the piece's first
// keyframe, when it does.  The piece runs from the keyframe at or before
// the stretch's start, to the millisecond, which for a start at 0 may lie
// before it, as in a ranged MP4, whose edit list hides the frames before 0
// that the output hides again by `before`.  It ends where `Make.keep`
// says a copy ends.
//
// It is cut as the input is read, from the keyframe's decoding time (a µs
// past it drops the keyframe, and the copy then starts at the next one), and
// stopped by count: a seek in the input itself lands a keyframe early in
// Matroska with a picture B-frames reorder, or in an MP4 whose edit list
// hides frames before its start, and a copy keeps what lies before; and
// Matroska only guesses decoding times.
const copyPiece = (
  k: Kept,
  keys: ReadonlyArray<{ readonly us: number; readonly decodes: number }>,
  frames: ReadonlyArray<number>,
): { readonly args: ReadonlyArray<string>; readonly before?: number } => {
  const from = k.from * 1000;
  const start = keys.findLast((x) => x.us < from + 1000);
  // At or before the file's 0, or past its start, the piece copies from
  // the file's first frame, a keyframe.
  const whole = start === undefined || start.us <= 0;
  const begin = start?.us ?? keys[0]?.us ?? 0;
  const end =
    k.to === undefined
      ? undefined
      : (keys.find((x) => Math.abs(x.us - k.to! * 1000) < 1000)?.us ?? k.to * 1000);
  return {
    args: [
      ...(whole ? [] : ["-ss", (Math.floor(start.decodes) / 1e6).toFixed(6)]),
      ...(end === undefined
        ? []
        : [
            "-frames:v",
            String(frames.filter((t) => (whole || t >= begin - 0.5) && t < end - 0.5).length),
          ]),
    ],
    ...(from - begin < 1000 ? {} : { before: (from - begin) / 1000 }),
  };
};

// Each stretch of `keep` (ms of the file's own time) as a window: from the
// keyframe before its start, so that one at its start usually isn't the first
// packet read, which may have no decoding time, to its end, or 30 s past its start
// when it runs to the end.  One from 0 is read from the file's start, unsought:
// a seek to 0 in an MP4 whose edit list hides frames before it, as a ranged
// file's does, skips the keyframe they need.
const stretches =
  (keep: ReadonlyArray<Kept>): Windows =>
  (start) =>
    keep
      .map((k) => {
        // Past what a keyframe's time can be off by, rounded to a millisecond.
        const from = k.from - 2;
        const to = k.to ?? k.from + 30_000;
        return `${from <= 0 ? "" : seconds(from + start)}%${from <= 0 && k.to === undefined ? `+${seconds(30_000)}` : seconds(to + start)}`;
      })
      .join(",");

// How far each side of a time `keyframes` looks, in ms.
const KEYFRAME_REACH = 20_000;

// Windows covering `KEYFRAME_REACH` each side of each time (ms of the file's own time).
const around =
  (near: ReadonlyArray<number>): Windows =>
  (start) =>
    near
      .map(
        (t) =>
          `${seconds(Math.max(0, t - KEYFRAME_REACH) + start)}%${seconds(t + KEYFRAME_REACH + start)}`,
      )
      .join(",");

// One piece of an exact cut's picture, in ms of the input's time:
// re-encoded from `from` to `to`, or copied from the keyframe at `from` up
// to the one at `to` (`copyPiece`).
type Piece =
  | { readonly _tag: "encode"; readonly from: number; readonly to?: number }
  | { readonly _tag: "copy"; readonly from: number; readonly to?: number };

// The time, in ms, of the first frame of the stretch `k` among `frames` (µs,
// in order), which FFmpeg seeks to without keeping the frame before it;
// none for a stretch from 0, or one with no frame in it, which a seek
// shows the frame on screen at its start for.
const firstFrame = (frames: ReadonlyArray<number>, k: Kept): number | undefined => {
  if (k.from <= 0) return undefined;
  const t = frames.find((x) => x >= k.from * 1000 - 0.5);
  return t === undefined || (k.to !== undefined && t >= k.to * 1000 - 0.5) ? undefined : t / 1000;
};

// A stretch re-encoded whole: from its first frame.
const encodeOf = (k: Kept, frames: ReadonlyArray<number>): Piece => ({
  _tag: "encode",
  from: firstFrame(frames, k) ?? k.from,
  ...(k.to === undefined ? {} : { to: k.to }),
});

// A stretch's pieces on `keys`, the picture's keyframes in order, and its
// `frames`, every packet's time in µs: its head, the frames from its start
// up to its first keyframe, re-encoded, the rest copied up to its last
// keyframe, and its end, the frames from there to its end, re-encoded; one
// with no keyframe inside, re-encoded whole.  A head or end with no frame
// has no piece.
export const piecesOf = (
  k: Kept,
  keys: ReadonlyArray<{ readonly us: number; readonly decodes: number }>,
  frames: ReadonlyArray<number>,
): ReadonlyArray<Piece> => {
  const from = k.from * 1000;
  const to = k.to === undefined ? undefined : k.to * 1000;
  const first = keys.find((x) => x.us >= from - 0.5);
  if (first === undefined || (to !== undefined && first.us >= to - 0.5))
    return [encodeOf(k, frames)];
  const shows = (a: number, b: number) => frames.some((t) => t >= a - 0.5 && t < b - 0.5);
  const head: ReadonlyArray<Piece> = shows(from, first.us)
    ? [{ _tag: "encode", from: encodeOf(k, frames).from, to: first.us / 1000 }]
    : [];
  if (to === undefined) return [...head, { _tag: "copy", from: first.us / 1000 }];
  const last = keys.findLast((x) => x.us <= to + 0.5)!;
  return [
    ...head,
    ...(last.us > first.us
      ? [
          {
            _tag: "copy",
            from: first.us / 1000,
            to: last.us / 1000,
          } as const,
        ]
      : []),
    ...(shows(last.us, to)
      ? [{ _tag: "encode", from: last.us / 1000, to: to / 1000 } as const]
      : []),
  ];
};

// How an exact cut makes the picture of input `input`'s stream `index`,
// kept in the stretches `keep` (ARCHITECTURE.md, Engines, "An engine is a
// downloader"): an H.264 picture in a format x264 matches has only each
// stretch's head and end re-encoded, joined with its copied middle in
// MPEG-TS, whose stream carries each piece's own parameter sets; one
// stretch that starts on a keyframe and runs to the end is copied; any
// other picture is re-encoded, one stretch whole by the pass itself,
// several each into a piece of its own, joined.
const exactPicture = (
  spawn: Spawn,
  tool: ToolRef,
  m: Make,
  run: ProcessorRun,
  path: string,
  index: number,
  keep: ReadonlyArray<Kept>,
  temps: Array<string>,
  fsys: FileSystem.FileSystem,
  // Hears what each command said that ended well.
  heard: (stderr: ReadonlyArray<string>, args: ReadonlyArray<string>) => void,
) =>
  Effect.gen(function* () {
    const cwd = folderOf(m.output);
    // Keyframes from the one at or before each start, up to its end, or
    // 30 s past its start when it runs to the end.
    const probed = yield* keyPackets(spawn, tool, path, index, stretches(keep));
    const s = probed.stream;
    const { keys, frames } = inOwnTime(probed);
    const codec = videoCodec(s?.codec_name) ?? "other";
    const pieces = keep.map((k) => piecesOf(k, keys, frames));
    const only = pieces.length === 1 ? pieces[0] : undefined;
    if (only?.length === 1 && only[0]!._tag === "copy" && only[0]!.to === undefined)
      return { _tag: "copy" } as const;
    // A picture deeper than 8 bits is re-encoded here, which an encoder built
    // without high bit depth would make 8-bit with its HDR tags kept.
    const hdr = hdrTransfers.has(s?.color_transfer ?? "");
    const eightBit =
      codec !== "vp8" && (pixelsOf(s?.pix_fmt).bitDepth ?? 8) > 8
        ? yield* eightBitWay(spawn, tool, codec, hdr)
        : undefined;
    const said = eightBit === undefined ? {} : { eightBit };
    const profile = x264Profiles[s?.profile ?? ""];
    const joins = codec === "h264" && profile !== undefined && s?.pix_fmt === "yuv420p";
    if ((!joins && keep.length === 1) || (only?.length === 1 && only[0]!._tag === "encode")) {
      const from = firstFrame(frames, keep[0]!);
      return {
        _tag: "encode",
        codec,
        ...(from === undefined ? {} : { from }),
        ...said,
      } as const;
    }
    const base = ["-nostdin", "-hide_banner", "-v", "error", "-y"];
    const threads = run.threads === undefined ? [] : ["-threads", String(run.threads)];
    const encoder = joins
      ? [
          "-c:v",
          "libx264",
          "-profile:v",
          profile,
          "-pix_fmt",
          "yuv420p",
          "-crf",
          "16",
          "-preset",
          "medium",
        ]
      : [
          "-c:v",
          pictureEncoders[codec].name,
          ...pictureEncoders[codec].options.flatMap(([name, value]) => [`-${name}`, value]),
          ...(eightBit === undefined ? [] : eightBitArgs(eightBit, ":v:0")),
        ];
    const ext = joins ? "ts" : "mkv";
    const muxer = joins ? "mpegts" : "matroska";
    const files: Array<string> = [];
    const all: ReadonlyArray<Piece> = joins ? pieces.flat() : keep.map((k) => encodeOf(k, frames));
    for (const piece of all) {
      const file = `${m.output}.piece${files.length}.${ext}`;
      temps.push(file);
      files.push(file);
      const args =
        piece._tag === "encode"
          ? [
              ...base,
              // To the µs: a start rounded up, so the frame before the first
              // one still on screen at it is left out, and an end rounded
              // down, so a keyframe's time never falls past it: the end
              // piece starts with it, the head stops before.
              "-ss",
              micros(piece.from, Math.ceil),
              ...(piece.to === undefined ? [] : ["-to", micros(piece.to, Math.floor)]),
              ...toOpen(path),
              "-map",
              `0:${index}`,
              ...encoder,
              ...threads,
              "-f",
              muxer,
              `file:${file}`,
            ]
          : [
              ...base,
              ...toOpen(path),
              ...copyPiece(piece, keys, frames).args,
              "-map",
              `0:${index}`,
              "-c",
              "copy",
              "-f",
              muxer,
              `file:${file}`,
            ];
      const r = yield* execute(spawn, { tool, file: "ffmpeg", args, cwd }, () => Effect.void);
      if (r.exit !== 0) return yield* Effect.fail(classify(r.stderr, m, args));
      heard(r.stderr, args);
    }
    // A stretch's pieces stand for as long as the stretch does, so each
    // stretch starts in the sound's own step: the time before its first
    // frame goes to its last piece.
    const stretchOf = joins ? pieces.flatMap((ps, j) => ps.map(() => j)) : keep.map((_, j) => j);
    const lead = keep.map((k) => (firstFrame(frames, k) ?? k.from) - k.from);
    const list = cutList(m, "picture");
    temps.push(list);
    yield* fsys
      .writeFileString(
        list,
        concatList(
          files.map((path, n) => {
            const k = all[n]!;
            const last = stretchOf[n + 1] !== stretchOf[n];
            return {
              path,
              ...(k.to === undefined
                ? {}
                : { duration: k.to - k.from + (last ? lead[stretchOf[n]!]! : 0) }),
            };
          }),
        ),
      )
      .pipe(Effect.mapError((e) => unwritten(m, e)));
    return { _tag: "joined", list, ...said } as const;
  });

// ---- make

// Not flushed: whoever puts the file in its place flushes it whole, and some
// drives, such as some shares, can't flush at all.
const writeOver = (f: FileSystem.File, patch: Patch) =>
  Effect.andThen(f.seek(BigInt(patch.at), "start"), f.writeAll(patch.bytes));

// What `use` does with the file at `path`, opened to be changed.  A drive may
// tell only as the file closes that it lost a write, which Effect makes a
// defect; here it fails as the write would.
const editing = <A, E>(
  fsys: FileSystem.FileSystem,
  path: string,
  use: (f: FileSystem.File) => Effect.Effect<A, E>,
) =>
  Effect.scoped(Effect.flatMap(fsys.open(path, { flag: "r+" }), use)).pipe(
    Effect.catchDefect((d) => (PlatformError.isPlatformError(d) ? Effect.fail(d) : Effect.die(d))),
  );

// Divides the artists FFmpeg wrote as one value in `m`'s file
// (artists-tag.ts); false where that can't be done, true where there are
// none to divide.
const divideArtists = (fsys: FileSystem.FileSystem, m: Make) => {
  const apart = artistsApart(m);
  if (apart === undefined || apart.way === "mp4") return Effect.succeed(true);
  return editing(fsys, m.output, (f) =>
    Effect.gen(function* () {
      const patches = yield* splitArtists(m.container, (at, n) => readFull(f, at, n));
      if (patches === undefined) return false;
      for (const p of patches) yield* writeOver(f, p);
      return true;
    }),
  ).pipe(Effect.catch(() => Effect.succeed(false)));
};

// Makes the words of an MP3 just made its lyrics (`asLyricsFrame`); false
// when it couldn't.
const frameLyrics = (fsys: FileSystem.FileSystem, m: Make) =>
  m.container !== "mp3" || !tagPairs(m).some(([k]) => k === LYRICS_LANGUAGE)
    ? Effect.succeed(true)
    : editing(fsys, m.output, (f) =>
        Effect.gen(function* () {
          const patch = yield* asLyricsFrame((at, n) => readFull(f, at, n));
          if (patch === undefined) return false;
          yield* writeOver(f, patch);
          return true;
        }),
      ).pipe(Effect.catch(() => Effect.succeed(false)));

// Makes the link of an MP3 just made its URL (`asLinkFrame`).  One it can't
// make so stays a tag of its own by that name, which is no harm; only a write
// that stops halfway leaves a broken tag, and fails the pass.
const frameLink = (fsys: FileSystem.FileSystem, m: Making) => {
  if (m.container !== "mp3" || m.tags === "none") return Effect.void;
  let touched = false;
  return editing(fsys, m.output, (f) =>
    Effect.gen(function* () {
      const patch = yield* asLinkFrame((at, n) => readFull(f, at, n));
      if (patch === undefined) return;
      touched = true;
      yield* writeOver(f, patch);
    }),
  ).pipe(Effect.catch((e) => (touched ? Effect.fail(unwritten(m, e)) : Effect.void)));
};

// The link in the URL frame of the file at `path`, where it is an MP3 with one.
const mp3Link = (fsys: FileSystem.FileSystem, path: string) =>
  Effect.scoped(
    Effect.flatMap(fsys.open(path, { flag: "r" }), (f) => linkIn((at, n) => readFull(f, at, n))),
  ).pipe(Effect.orElseSucceed(() => undefined));

// Makes `m`'s file.  One whose artists can't be written one by one is made
// again with the line alone, and one whose words can't be made its lyrics
// without them, never left with a value no player can read.
const make = (
  spawn: Spawn,
  fsys: FileSystem.FileSystem,
  m: Make,
  run: ProcessorRun,
  report: Report,
) =>
  Effect.gen(function* () {
    const own =
      m.tags === "none" || m.tags?.link !== undefined || !holdsLink(m.container)
        ? undefined
        : m.inputs[0];
    const url = own === undefined ? undefined : yield* mp3Link(fsys, own.path);
    let making: Making = url === undefined ? m : { ...m, url };
    for (;;) {
      const done = yield* makeFile(spawn, fsys, making, run, report);
      if (!(yield* divideArtists(fsys, making)) && typeof making.tags === "object") {
        const { artists: _, ...tags } = making.tags;
        making = { ...making, tags };
      } else if (!(yield* frameLyrics(fsys, making)) && making.lyrics !== undefined) {
        const { text: _, ...lyrics } = making.lyrics;
        making = { ...making, lyrics };
      } else {
        yield* frameLink(fsys, making);
        return done;
      }
    }
  });

const makeFile = (
  spawn: Spawn,
  fsys: FileSystem.FileSystem,
  m: Make,
  run: ProcessorRun,
  report: Report,
) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const temps: Array<string> = [];
    yield* Effect.addFinalizer(() =>
      Effect.forEach(temps, (t) => Effect.ignore(fsys.remove(t, { force: true })), {
        discard: true,
      }),
    );
    const written = (e: PlatformError.PlatformError) => unwritten(m, e);
    // For its user alone, as one a crash left may not be: the work folder can
    // lie where others read, and the tags say what was downloaded.
    const write = (path: string, text: string) => {
      temps.push(path);
      return fsys
        .remove(path, { force: true })
        .pipe(
          Effect.andThen(fsys.writeFileString(path, text, { mode: 0o600 })),
          Effect.mapError(written),
        );
    };
    // The inputs that ended early (`MakeDone`): FFmpeg writes what such a
    // file still holds and exits 0.
    const early = new Set<string>();
    const heard = (stderr: ReadonlyArray<string>, args: ReadonlyArray<string>) => {
      for (const line of stderr) {
        if (!endsEarly.test(line)) continue;
        const read = corruptInput(m, [line], inputsOf(args));
        const path = read === undefined ? undefined : inputOf(m, read);
        if (path !== undefined) early.add(path);
      }
    };
    const c = m.container;
    // Ogg's own chapters are read and written again as its tags, since
    // FFmpeg's own Ogg writer would put each one late (`metadataFile`).
    const chapters =
      m.chapters !== "own"
        ? (m.chapters ?? [])
        : isOgg(c) && m.inputs[0] !== undefined
          ? yield* probeChapters(spawn, tool, m.inputs[0].path)
          : [];
    const oggCover =
      m.cover !== undefined && (c === "ogg" || c === "opus")
        ? flacPicture(yield* fsys.readFile(m.cover).pipe(Effect.mapError(written)))
        : undefined;
    let prepared: Prepared = {};
    const filed = filedTags(m);
    if (chapters.length > 0 || oggCover !== undefined || filed.length > 0) {
      const meta = `${m.output}.meta.txt`;
      yield* write(meta, metadataFile(chapters, oggCover, isOgg(c), filed));
      prepared = { ...prepared, meta };
    }
    const pic = m.inputs.flatMap((input) =>
      input.streams
        .filter((s) => s.kind === "picture")
        .map((s) => ({ path: input.path, index: s.index, keep: input.keep })),
    )[0];
    if (m.exact === true && pic?.keep !== undefined) {
      // A conversion encodes the whole picture, so one stretch is read
      // exactly from its input, and several are cut by that encode.
      const how =
        m.picture === undefined
          ? yield* exactPicture(
              spawn,
              tool,
              m,
              run,
              pic.path,
              pic.index,
              pic.keep,
              temps,
              fsys,
              heard,
            )
          : pic.keep.length === 1
            ? ({
                _tag: "encode",
                codec: m.picture.codec,
                ...present<{ from: number }>({
                  from:
                    pic.keep[0]!.from > 0
                      ? yield* keyPackets(
                          spawn,
                          tool,
                          pic.path,
                          pic.index,
                          around([pic.keep[0]!.from]),
                        ).pipe(
                          Effect.map((p) => firstFrame(inOwnTime(p).frames, pic.keep![0]!)),
                          Effect.orElseSucceed(() => undefined),
                        )
                      : undefined,
                }),
              } as const)
            : ({ _tag: "select" } as const);
      if (how._tag !== "copy") prepared = { ...prepared, picture: how };
    }
    // Each input cut is read through pieces of its stretches (`Prepared`):
    // a seek, or an ffconcat's in point, in a file such as WebM lands on an
    // earlier cluster, and a copy keeps what lies before the stretch, the
    // concat demuxer even stacking it all at the join's time; cutting each
    // stretch after reading it drops that by timestamp.
    const cuts: Record<number, InputCut> = {};
    const base = ["-nostdin", "-hide_banner", "-v", "error", "-y"];
    const piece = (args: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const r = yield* execute(
          spawn,
          { tool, file: "ffmpeg", args: [...base, ...args], cwd: folderOf(m.output) },
          () => Effect.void,
        );
        if (r.exit !== 0) return yield* Effect.fail(classify(r.stderr, m, args));
        heard(r.stderr, args);
      });
    for (const [i, input] of m.inputs.entries()) {
      const keep = input.keep;
      if (keep === undefined || !holdsMedia(input)) continue;
      const lists: InputCut = {};
      // Its sound, and its subtitles, each kind's streams cut together,
      // stretch by stretch, by timestamp after reading them; an MP4's text
      // tracks into MP4, which alone holds them, the rest into Matroska.
      for (const kind of ["sound", "subtitle"] as const) {
        const streams = input.streams.filter((x) => x.kind === kind);
        if (streams.length === 0) continue;
        const mp4 = kind === "subtitle" && /\.(mp4|m4[av]|mov)$/i.test(input.path);
        // A subtitle piece no cue starts in would be an unreadable file, so
        // a stretch with none gets no piece: its length goes to the piece
        // before it, or, before the first, to the list's offset.
        const cues =
          kind === "subtitle"
            ? yield* cueStarts(
                spawn,
                tool,
                input.path,
                streams.map((x) => x.index),
              )
            : undefined;
        const holds = (k: Kept) =>
          cues === undefined || cues.some((t) => t >= k.from && (k.to === undefined || t < k.to));
        const entries: Array<{ path: string; duration?: number }> = [];
        let offset = 0;
        // Where the sound's first packet lies in its first stretch.
        let late = 0;
        for (const k of keep) {
          const length = k.to === undefined ? undefined : k.to - k.from;
          if (!holds(k)) {
            const last = entries.at(-1);
            if (last === undefined) offset += length ?? 0;
            else if (last.duration !== undefined && length !== undefined) last.duration += length;
            continue;
          }
          const file = `${m.output}.${i}.${kind}${entries.length}.${mp4 ? "mp4" : kind === "sound" ? "mka" : "mks"}`;
          temps.push(file);
          entries.push({ path: file, ...(length === undefined ? {} : { duration: length }) });
          yield* piece([
            ...toOpen(input.path),
            // From 0 too: a ranged file's sound before 0, which its edit
            // list hides, goes.
            "-ss",
            micros(Math.max(0, k.from)),
            ...(k.to === undefined ? [] : ["-to", micros(k.to)]),
            ...streams.flatMap((x) => ["-map", `0:${x.index}`]),
            "-c",
            "copy",
            "-f",
            mp4 ? "mp4" : "matroska",
            `file:${file}`,
          ]);
          // The concat starts a piece at its first packet: a sound that
          // starts after its stretch does keeps the gap as an offset, taken
          // from the piece's own length so the next piece starts where its
          // stretch does.
          if (kind === "sound" && entries.length === 1) {
            const first = yield* formatStart(spawn, tool, file);
            if (first >= LATE_SOUND && (length === undefined || first < length)) {
              late = first;
              if (length !== undefined) entries[0]!.duration = length - first;
            }
          }
        }
        const name = cutList(m, kind, i);
        if (entries.length > 0) yield* write(name, concatList(entries));
        if (kind === "sound") lists.sound = { list: name, offset: late };
        else if (entries.length === 0) lists.subtitles = { _tag: "none" };
        else lists.subtitles = { _tag: "list", list: name, offset };
      }
      // Its picture, when copied, stretch by stretch (`copyPiece`).  With no
      // keyframes to read, one stretch is sought in the input itself, and
      // several fail.
      const picture = input.streams.find((x) => x.kind === "picture");
      const copied = prepared.picture === undefined || firstPicture(m) !== i;
      if (picture !== undefined && copied) {
        // In the file's own time, which the output counts from too.
        const { keys, frames } = inOwnTime(
          yield* keyPackets(spawn, tool, input.path, picture.index, stretches(keep)).pipe(
            Effect.orElseSucceed(() => ({
              keys: [],
              frames: [] as ReadonlyArray<number>,
              start: 0,
              moved: 0,
            })),
          ),
        );
        if (keys.length === 0 && keep.length >= 2)
          return yield* Effect.fail(final("unreadable", { params: { path: input.path } }));
        if (keys.length > 0) {
          const entries: Array<{ path: string; duration?: number }> = [];
          let before: number | undefined;
          for (const k of keep) {
            const file = `${m.output}.${i}.picture${entries.length}.mkv`;
            temps.push(file);
            const copy = copyPiece(k, keys, frames);
            // The first piece stands for its lead-in too, which `before`
            // moves before the output's 0.
            const lead = entries.length === 0 ? (copy.before ?? 0) : 0;
            if (entries.length === 0) before = copy.before;
            entries.push({
              path: file,
              ...(k.to === undefined ? {} : { duration: k.to - k.from + lead }),
            });
            yield* piece([
              ...toOpen(input.path),
              ...copy.args,
              "-map",
              `0:${picture.index}`,
              "-c",
              "copy",
              "-f",
              "matroska",
              `file:${file}`,
            ]);
          }
          const name = cutList(m, "picture", i);
          yield* write(name, concatList(entries));
          lists.picture = { list: name, ...(before === undefined ? {} : { before }) };
        }
      }
      cuts[i] = lists;
    }
    if (Object.keys(cuts).length > 0) prepared = { ...prepared, cut: cuts };
    const args = makeArgs(m, run, prepared);
    const { exit, stderr } = yield* execute(
      spawn,
      { tool, file: "ffmpeg", args, cwd: folderOf(m.output) },
      progressReader(m.duration, report),
    );
    if (exit !== 0) return yield* Effect.fail(classify(stderr, m, args));
    heard(stderr, args);
    const subtitles = m.inputs.flatMap((i) => i.streams.filter((x) => x.kind === "subtitle"));
    if (c === "mp4" && subtitles.length > 0 && !subtitles.some((x) => x.plays === true))
      yield* hideSubtitles(fsys, m.output);
    const depth: MakeDone = {
      ...(early.size === 0 ? {} : { endedEarly: [...early] }),
      ...((prepared.picture?._tag === "encode" || prepared.picture?._tag === "joined") &&
      prepared.picture.eightBit !== undefined
        ? { eightBit: eightBitOf(prepared.picture.eightBit) }
        : {}),
    };
    // Several artists go in an MP4 with its loudness tags, in one edit; one
    // that can't be edited keeps the line alone.  So does a video with no such
    // tags to write: the edit copies the whole file, too much for this one.
    const apart = artistsApart(m);
    const artists = apart?.way === "mp4" ? [{ name: ARTISTS_TAG, value: apart.names }] : [];
    // An adjusted sound is even already: it takes no tags.
    const loud = typeof m.loudness === "object" ? m.loudness : undefined;
    const tagged =
      loud !== undefined &&
      !(loud.adjust && m.sound !== "copy") &&
      loud.measured.some((x) => x !== undefined);
    const worthACopy = artists.length > 0 && firstPicture(m) < 0;
    if (!tagged) {
      if (worthACopy) yield* tagFreeform(spawn, fsys, m.output, artists, run, temps);
      return depth;
    }
    const tracks = soundTracks(m);
    if (c === "mkv" || c === "webm") return depth;
    // Several sound tracks, which a container that holds tags only for the
    // file can't tell apart.
    if (tracks > 1 || c === "wav") {
      if (worthACopy) yield* tagFreeform(spawn, fsys, m.output, artists, run, temps);
      return { ...depth, untagged: true } satisfies MakeDone;
    }
    if (c !== "mp4" && c !== "m4a") return depth;
    const tags = [
      ...replayGain(loud!.measured[0]!).map(([name, value]) => ({ name, value })),
      ...artists,
    ];
    return (yield* tagFreeform(spawn, fsys, m.output, tags, run, temps))
      ? depth
      : ({ ...depth, untagged: true } satisfies MakeDone);
  });

// ---- freeform tags

// How much of a file a freeform tag edit copies at a time.
const COPY_CHUNK = 4 * 1024 * 1024;

// `n` bytes of the open file `f` from `at`, reading on after a short read;
// fewer only at its end.
const readFull = (f: FileSystem.File, at: number, n: number) =>
  Effect.gen(function* () {
    const buf = new Uint8Array(n);
    let got = 0;
    while (got < n) {
      const read = yield* f.read(buf.subarray(got), { position: BigInt(at + got) });
      if (read === 0) break;
      got += read;
    }
    return buf.subarray(0, got);
  });

// A file's top-level boxes, its `moov`'s bytes and a reader of the rest,
// while the scope keeps it open; none where it isn't an MP4 this can edit.
const mp4Of = (fsys: FileSystem.FileSystem, file: string) =>
  Effect.gen(function* () {
    const size = Number((yield* fsys.stat(file)).size);
    const f = yield* fsys.open(file, { flag: "r" });
    const readAt = (at: number, n: number) => readFull(f, at, n);
    const top: Array<TopBox> = [];
    for (let at = 0; at < size;) {
      const box = boxAt(yield* readAt(at, Math.min(16, size - at)), at, size);
      if (box === undefined) return undefined;
      top.push(box);
      at += box.size;
    }
    const at = top.find((b) => b.type === "moov");
    if (at === undefined) return undefined;
    return { top, moov: yield* readAt(at.offset, at.size), readAt };
  });

// Marks no subtitle track of the MP4 `file` FFmpeg just made as shown by
// itself, which FFmpeg can't be told (`hidingEdits`).  A few bytes in
// place, so a long video isn't copied for it.  One it can't read or write
// stays as made: its first track then shows.
const hideSubtitles = (fsys: FileSystem.FileSystem, file: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const mp4 = yield* mp4Of(fsys, file);
      const start = mp4?.top.find((b) => b.type === "moov")?.offset;
      const edits = mp4 && hidingEdits(mp4.moov);
      if (start === undefined || edits === undefined || edits.length === 0) return;
      const out = yield* fsys.open(file, { flag: "r+" });
      for (const { at, byte } of edits) {
        yield* out.seek(BigInt(start + at), "start");
        yield* out.writeAll(Uint8Array.of(byte));
      }
      yield* out.sync;
    }),
  ).pipe(Effect.catch((e) => Effect.logWarning("a video's subtitles still show by themselves", e)));

// Sets `tags` as freeform items in the MP4 `file` FFmpeg made.  The edit
// goes into a copy beside it, which replaces it only once the copy is the
// size the edit adds up to, reads back with the same streams and length,
// and holds the items set; every handle is closed before that rename.
// False, `file` as made, where it can't: a fragmented file among them.
// The copy goes on `temps`, which `make`'s scope removes however it ends.
const tagFreeform = (
  spawn: Spawn,
  fsys: FileSystem.FileSystem,
  file: string,
  tags: ReadonlyArray<FreeformTag>,
  run: ProcessorRun,
  temps: Array<string>,
) => {
  const copy = `${file}.tagged`;
  temps.push(copy);
  return Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const was = (yield* probeStreams(spawn, tool, file)).parsed;
    // The edit into the copy, both files closed at its end.
    const written = yield* Effect.scoped(
      Effect.gen(function* () {
        const mp4 = yield* mp4Of(fsys, file);
        if (mp4 === undefined) return false;
        const plan = freeformEdit(mp4.top, mp4.moov, tags);
        if (plan._tag !== "edit") return false;
        const out = yield* fsys.open(copy, { flag: "w" });
        let planned = 0;
        for (const piece of plan.pieces) {
          if ("bytes" in piece) {
            yield* out.writeAll(piece.bytes);
            planned += piece.bytes.length;
            continue;
          }
          for (let at = piece.copy[0]; at < piece.copy[1]; at += COPY_CHUNK) {
            const n = Math.min(COPY_CHUNK, piece.copy[1] - at);
            const bytes = yield* mp4.readAt(at, n);
            if (bytes.length !== n) return false;
            yield* out.writeAll(bytes);
          }
          planned += piece.copy[1] - piece.copy[0];
        }
        yield* out.sync;
        return planned;
      }),
    );
    if (written === false) return false;
    // A short write, as on a full disk, would leave the sample data cut.
    if (Number((yield* fsys.stat(copy)).size) !== written) return false;
    const now = (yield* probeStreams(spawn, tool, copy)).parsed;
    const streams = (i: Inspected) =>
      JSON.stringify(i.streams.map((s) => [s.index, s.kind, s.codec]));
    if (Math.abs((now.duration ?? 0) - (was.duration ?? 0)) >= 1 || streams(now) !== streams(was))
      return false;
    const read = yield* Effect.scoped(
      Effect.map(mp4Of(fsys, copy), (back) => (back === undefined ? [] : freeformTags(back.moov))),
    );
    if (
      !tags.every((t) =>
        [t.value].flat().every((v) => read.some((r) => r.name === t.name && r.value === v)),
      )
    )
      return false;
    yield* fsys.rename(copy, file);
    return true;
  }).pipe(Effect.catch(() => Effect.succeed(false)));
};

// ---- loudness

// One pass of loudnorm over the sound, writing nothing: its JSON report,
// the last lines FFmpeg writes, holds the measurement.
// The filter that keeps a sound's samples in the stretches `keep` (ms of
// the input's own time), where a measure counts only those.
const keptSound = (keep: ReadonlyArray<Kept>): string =>
  `aselect='${keep
    .map((k) =>
      k.to === undefined
        ? `gte(t,${seconds(Math.max(0, k.from))})`
        : `gte(t,${seconds(Math.max(0, k.from))})*lt(t,${seconds(k.to)})`,
    )
    .join("+")}',asetpts=N/SR/TB,`;

export const loudnessArgs = (
  path: string,
  stream: number | undefined,
  keep?: ReadonlyArray<Kept>,
) => [
  "-nostdin",
  "-hide_banner",
  "-nostats",
  ...toOpen(path),
  "-map",
  stream === undefined ? "0:a:0" : `0:${stream}`,
  "-af",
  `${keep === undefined ? "" : keptSound(keep)}loudnorm=${loudnormTarget}:print_format=json`,
  "-f",
  "null",
  "-",
];
// The measurement in loudnorm's JSON report among `stderr`'s lines; none
// when it has none or a field isn't a finite number, as silence's `-inf`.
export const loudnessOf = (stderr: ReadonlyArray<string>): Loudness | undefined => {
  const start = stderr.findLastIndex((l) => l.trim() === "{");
  const end = stderr.findLastIndex((l) => l.trim() === "}");
  if (start < 0 || end < start) return undefined;
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(stderr.slice(start, end + 1).join("\n")) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const n = (k: string) => Number(r[k]);
  const m = {
    integrated: n("input_i"),
    truePeak: n("input_tp"),
    range: n("input_lra"),
    threshold: n("input_thresh"),
    offset: n("target_offset"),
  };
  return Object.values(m).every(Number.isFinite) ? m : undefined;
};
const loudness = (
  spawn: Spawn,
  path: string,
  stream: number | undefined,
  keep: ReadonlyArray<Kept> | undefined,
  run: ProcessorRun,
) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const { exit, stderr } = yield* execute(
      spawn,
      { tool, file: "ffmpeg", args: loudnessArgs(path, stream, keep), cwd: folderOf(path) },
      () => Effect.void,
    );
    if (exit !== 0)
      return yield* Effect.fail(final("unreadable", { params: { path }, raw: stderr.join("\n") }));
    return loudnessOf(stderr);
  });

// ---- still

const still = (spawn: Spawn, s: Still, run: ProcessorRun) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const { exit, stderr } = yield* execute(
      spawn,
      {
        tool,
        file: "ffmpeg",
        args: [
          "-nostdin",
          "-hide_banner",
          "-v",
          "error",
          "-y",
          ...toOpen(s.input),
          "-map",
          s.stream === undefined ? "0:v:0" : `0:${s.stream}`,
          // The crop's position defaults to the middle.
          ...(s.square ? ["-vf", "crop=min(iw\\,ih):min(iw\\,ih)"] : []),
          "-frames:v",
          "1",
          "-c:v",
          "mjpeg",
          "-q:v",
          "2",
          "-update",
          "1",
          "-f",
          "image2",
          `file:${s.output}`,
        ],
        cwd: folderOf(s.output),
      },
      () => Effect.void,
    );
    if (exit === 0) return;
    if (stderr.some((l) => NO_SPACE.test(l))) return yield* Effect.fail(final("no_space"));
    return yield* Effect.fail(
      final("unreadable", { params: { path: s.input }, raw: stderr.join("\n") }),
    );
  });

// ---- poster

// A frame counts as black up to this mean brightness, of 255: video's black is 16.
const BLACK = 24;
// Where to look for a poster's frame, the next where the last found none: the
// keyframes around the place, each of which decodes alone; every frame from it
// on, as in a short clip with one keyframe; then the first there is, black or not.
const looksAt = (at: number) =>
  [
    {
      from: ["-skip_frame", "nokey", "-noaccurate_seek", "-ss", String(at), "-t", "20"],
      lit: true,
    },
    { from: ["-ss", String(at), "-t", "5"], lit: true },
    { from: [], lit: false },
  ] as const;

const poster = (spawn: Spawn, fsys: FileSystem.FileSystem, p: Poster, run: ProcessorRun) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    // As wide as it plays, whose pixels may not be square, in even numbers.
    const size =
      `scale=w=max(2\\,trunc(min(${p.width}\\,iw*sar)/2)*2)` +
      ":h=max(2\\,trunc(ow/dar/2)*2),setsar=1,format=yuv420p";
    const lit = `,signalstats,metadata=select:key=lavfi.signalstats.YAVG:value=${BLACK}:function=greater`;
    let said: ReadonlyArray<string> = [];
    const looks =
      p.at === undefined
        ? [{ from: [], lit: false }]
        : p.exact === true
          ? [
              { from: ["-ss", String(p.at)], lit: false },
              // Past its last frame, as where its sound goes on.
              { from: ["-ss", String(Math.max(0, p.at - 1))], lit: false },
            ]
          : looksAt(p.at);
    for (const look of looks) {
      const { exit, stderr } = yield* execute(
        spawn,
        {
          tool,
          file: "ffmpeg",
          args: [
            ..."-nostdin -hide_banner -v error -y -threads 1".split(" "),
            ...look.from,
            ...toOpen(p.input),
            "-map",
            // `V` leaves out a cover, which a video may hold too.
            p.at === undefined ? "0:v:0" : "0:V:0",
            "-vf",
            look.lit ? size + lit : size,
            ..."-frames:v 1 -c:v mjpeg -q:v 4 -update 1 -f image2".split(" "),
            `file:${p.output}`,
          ],
          cwd: folderOf(p.output),
        },
        () => Effect.void,
      );
      // With no frame that will do, it writes nothing, whatever its exit says.
      if (exit === 0 && (yield* Effect.orElseSucceed(fsys.exists(p.output), () => false))) return;
      if (stderr.some((l) => NO_SPACE.test(l))) return yield* Effect.fail(final("no_space"));
      said = stderr;
    }
    return yield* Effect.fail(
      final("unreadable", { params: { path: p.input }, raw: said.join("\n") }),
    );
  });

const words = (
  spawn: Spawn,
  a: {
    readonly path: string;
    readonly stream: number;
    readonly codec: SubtitleCodec | undefined;
    readonly most: number;
  },
  run: ProcessorRun,
) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const lines: Array<string> = [];
    let size = 0;
    // As they are, or in a format that keeps a cue's lines in one: FFmpeg reads
    // no word of an SRT cue whose first line is blank, as those of YouTube's
    // automatic captions are, and writes such a line as one that ends the cue.
    const { exit, stderr } = yield* execute(
      spawn,
      {
        tool,
        file: "ffmpeg",
        args: [
          "-nostdin",
          "-hide_banner",
          "-v",
          "error",
          ...toOpen(a.path),
          "-map",
          `0:${a.stream}`,
          "-c:s",
          ...(a.codec === "srt" || a.codec === "vtt"
            ? ["copy", "-f", a.codec === "srt" ? "srt" : "webvtt"]
            : ["ass", "-f", "ass"]),
          "pipe:1",
        ],
        cwd: folderOf(a.path),
      },
      (l) =>
        Effect.sync(() => {
          size += l.length + 1;
          if (size <= a.most) lines.push(l);
        }),
    );
    if (exit === 0 && size <= a.most) return lines.join("\n");
    return yield* Effect.fail(
      final("unreadable", { params: { path: a.path }, raw: stderr.join("\n") }),
    );
  });

const sound = (
  spawn: Spawn,
  a: { readonly path: string; readonly to?: string; readonly most?: number },
  run: ProcessorRun,
) =>
  Effect.gen(function* () {
    const tool = yield* toolOf(run);
    const { parsed } = yield* probeStreams(spawn, tool, a.path);
    if (!parsed.streams.some((s) => s.kind === "sound")) return undefined;
    const sums: Array<string> = [];
    const samples = `-map 0:a:0 -ac 1 -ar ${SAMPLES_A_SECOND} -f s16le -y`.split(" ");
    const { exit, stderr } = yield* execute(
      spawn,
      {
        tool,
        file: "ffmpeg",
        args: [
          ..."-nostdin -hide_banner -v error".split(" "),
          ...(a.most === undefined ? [] : ["-t", String(a.most / 1000)]),
          ...toOpen(a.path),
          // One line for each sound: its number, its packets' size and their sum.
          // Those led by `#` tell FFmpeg's version and the container's clock,
          // which change where the sound doesn't.
          ..."-map 0:a -c copy -f streamhash -hash md5 pipe:1".split(" "),
          ...(a.to === undefined ? [] : [...samples, `file:${a.to}`]),
        ],
        cwd: folderOf(a.path),
      },
      (l) => Effect.sync(() => void (/^\s*(#|$)/.test(l) || sums.push(l.trim()))),
    );
    if (exit === 0 && sums.length > 0) return sums.join(" ");
    if (stderr.some((l) => NO_SPACE.test(l))) return yield* Effect.fail(final("no_space"));
    return yield* Effect.fail(
      final("unreadable", { params: { path: a.path }, raw: stderr.join("\n") }),
    );
  });

export const ffmpeg: Processor = {
  id: "ffmpeg",
  tools: ["ffmpeg"],
  open: () =>
    Effect.gen(function* () {
      const { spawn } = yield* Spawner;
      const fsys = yield* FileSystem.FileSystem;
      return {
        inspect: ({ path, run }) => inspect(spawn, path, run),
        look: ({ path, run }) =>
          Effect.flatMap(toolOf(run), (tool) =>
            Effect.flatMap(probeStreams(spawn, tool, path), ({ about, parsed }) =>
              Effect.map(
                about.link !== undefined || parsed.container !== "mp3"
                  ? Effect.succeed(about)
                  : Effect.map(mp3Link(fsys, path), (link) => present<About>({ ...about, link })),
                (about) => ({ about, inspected: parsed }),
              ),
            ),
          ),
        make: ({ make: m, run, report }) => make(spawn, fsys, m, run, report),
        still: ({ still: s, run }) => still(spawn, s, run),
        poster: ({ poster: p, run }) => poster(spawn, fsys, p, run),
        words: ({ run, ...a }) => words(spawn, a, run),
        sound: ({ run, ...a }) => sound(spawn, a, run),
        loudness: ({ path, stream, keep, run }) => loudness(spawn, path, stream, keep, run),
        starts: ({ run }) => startsOf(spawn, run),
        encoders: ({ run }) => encodersOf(spawn, run),
        trial: ({ encoder, run }) => trialOf(spawn, encoder, run),
        keyframes: ({ path, index, near, length, run }) =>
          Effect.flatMap(toolOf(run), (tool) =>
            Effect.gen(function* () {
              const probed = yield* keyPackets(spawn, tool, path, index, around(near));
              const { keys, frames } = inOwnTime(probed);
              // Past the place an MP4's data stops, a read finds nothing and
              // says nothing: a stream that goes on past what was read near a
              // time has a picture after that time.
              const lacks = near.some((t) => {
                const from =
                  length !== undefined && t + KEYFRAME_REACH < length ? 0 : KEYFRAME_REACH;
                return !frames.some(
                  (us) => us / 1000 >= t - from && us / 1000 <= t + KEYFRAME_REACH,
                );
              });
              const times = keys.map((k) => k.us / 1000);
              if (!probed.endedEarly && !lacks) return { times };
              const { last, endedEarly } = yield* stopOf(spawn, tool, path, index);
              return endedEarly || (length !== undefined && last + KEYFRAME_REACH < length)
                ? { times, stopsAt: last }
                : { times };
            }),
          ),
      };
    }),
};

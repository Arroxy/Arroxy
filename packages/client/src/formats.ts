// Reading the `quality.formats` prompt the core composes, for every client
// that shows it (the renderer's picker, the CLI's question): the core groups
// each sound track's formats into tiles, and these read them the one way,
// and say a format in words.

import { choiceValueText, codeKey, type Translate } from "./text.ts";

/** One option of a prompt, as the contract carries it. */
type Option = { readonly value: unknown; readonly detail?: unknown };

/** One tile of a sound track's grid, as the core grouped it. */
export type SoundTile = {
  readonly part: string;
  /** The format a pick of it takes: a plain one, or a levelled one with no plain twin. */
  readonly format: string;
  /** Its Stable volume twin, the site's levelled copy. */
  readonly twin?: string | undefined;
  /** Every format it stands for, `format` and its identical copies. */
  readonly copies: ReadonlyArray<string>;
  /** Per other sound track, the format a pick of this tile gives it, and that format's twin. */
  readonly others: Readonly<Record<string, { readonly format: string; readonly drc?: string }>>;
};

const isObj = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The sound tiles among the `quality.formats` prompt's options, every track's, in the core's order. */
export const soundTilesOf = (
  options: ReadonlyArray<Option> | undefined,
): ReadonlyArray<SoundTile> =>
  (options ?? []).flatMap((o) => {
    const d = o.detail;
    const v = Array.isArray(o.value) ? (o.value[0] as { format?: unknown } | undefined) : undefined;
    if (!isObj(d) || typeof d["part"] !== "string" || typeof v?.format !== "string") return [];
    const format = v.format;
    const copies = Array.isArray(d["copies"]) ? (d["copies"] as ReadonlyArray<string>) : [format];
    return [
      {
        part: d["part"],
        format,
        twin: typeof d["twin"] === "string" ? d["twin"] : undefined,
        copies,
        others: isObj(d["others"]) ? (d["others"] as SoundTile["others"]) : {},
      },
    ];
  });

/** A sound format's channels and sample rate, only where unusual: not stereo, not 44.1 or 48 kHz. */
export const unusualSound = (f: {
  readonly channels?: number | undefined;
  readonly sampleRate?: number | undefined;
}): { readonly channels?: "mono" | "surround" | number; readonly kHz?: number } => ({
  ...(f.channels === 1
    ? { channels: "mono" as const }
    : f.channels === 6
      ? { channels: "surround" as const }
      : f.channels !== undefined && f.channels > 2
        ? { channels: f.channels }
        : {}),
  ...(f.sampleRate !== undefined && f.sampleRate !== 44_100 && f.sampleRate !== 48_000
    ? { kHz: f.sampleRate / 1000 }
    : {}),
});

/** Which of a format's codecs: the picture's or the sound's, each an enum of the contract. */
export type CodecKind = "video" | "audio";
/**
 * A codec in words: the client's name for the code the core sends (its
 * `VideoCodec` or `AudioCodec`), or the code as sent when the client has
 * none, as a newer core's may be.
 */
export const codecWords = (t: Translate, kind: CodecKind, code: string): string =>
  t(codeKey("value", `${kind === "video" ? "VideoCodec" : "AudioCodec"}.${code}`), {
    defaultValue: code,
  });
/** A file type in words, as served. */
export const fileTypeWords = (container: string | undefined): string | undefined =>
  container?.toUpperCase();

/**
 * What each of a list's downloads is made as (the contract's `Each`), such as
 * "Each video: up to 1080p" and "MP4", for the client to join.
 */
export const eachWords = (
  t: Translate,
  each: {
    readonly kind: string;
    readonly height?: number | undefined;
    readonly codec?: string | undefined;
    readonly container?: string | undefined;
    readonly message: string;
  },
): ReadonlyArray<string> => {
  const { kind, height, codec, container, message } = each;
  // A kind a newer core sends has no words here.
  if (kind !== "video" && kind !== "picture" && kind !== "audio") return [message];
  const type = kind === "audio" ? "container.audio" : "container.video";
  return [
    t(codeKey("choice", "each"), {
      kind,
      cap: height === undefined ? "none" : "height",
      height: height ?? 0,
      defaultValue: message,
    }),
    ...(codec === undefined ? [] : [codecWords(t, "video", codec)]),
    ...(container === undefined ? [] : [choiceValueText(t, type, container, container)]),
  ];
};

/** What of a format says what it is: its picture's size, its codec and its bitrate. */
export type Lead = {
  readonly height?: number | undefined;
  readonly codec?: string | undefined;
  readonly bitrate?: number | undefined;
};
/** A format's picture size as the core gives it, else its height, all an older core gives. */
export const pictureSizeOf = (f: {
  readonly pictureSize?: number | undefined;
  readonly height?: number | undefined;
}): number | undefined => f.pictureSize ?? f.height;
const count = (n: number | undefined) =>
  n !== undefined && Number.isInteger(n) && n > 0 ? n : undefined;
/**
 * What the grid shows of a format in the units the offer gives: its picture's
 * size, its codec as the site sent it, and a sound's own bitrate or any other
 * format's whole one. Only what the offer says is there.
 */
export const leadOf = (f: {
  readonly pictureSize?: number | undefined;
  readonly height?: number | undefined;
  readonly videoCodec?: string | undefined;
  readonly audioCodec?: string | undefined;
  readonly bitrate?: number | undefined;
  readonly audioBitrate?: number | undefined;
}): Lead => {
  const sound = f.height === undefined && f.videoCodec === undefined;
  return {
    height: count(pictureSizeOf(f)),
    codec: f.videoCodec ?? f.audioCodec,
    bitrate: count(sound ? (f.audioBitrate ?? f.bitrate) : f.bitrate),
  };
};
/**
 * A format in a few words, as the format grid and a question say it: a
 * picture's size and codec, or a sound's codec and bitrate. Words `s`
 * can't give are left out; with none, it is `otherwise`.
 */
export const leadWords = (t: Translate, s: Lead | undefined, otherwise: string): string => {
  const codec =
    s?.codec === undefined ? undefined : codecWords(t, s.height ? "video" : "audio", s.codec);
  const words = s?.height
    ? [t(codeKey("choice", "height"), { n: s.height, defaultValue: `${s.height}p` }), codec]
    : [
        codec,
        s?.bitrate
          ? t(codeKey("format", "kbps"), {
              n: Math.round(s.bitrate / 1000),
              defaultValue: `${Math.round(s.bitrate / 1000)} kbit/s`,
            })
          : undefined,
      ];
  return words.filter(Boolean).join(" ") || otherwise;
};

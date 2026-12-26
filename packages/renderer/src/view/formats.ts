// Picking formats in the grid. The grid holds one pick per part (`Picks`);
// the contract's `quality.formats` value names each picked format once, with
// the parts it stands for and what the grid showed of it (`exactOf`), so a
// format that carries several parts, such as picture and sound together,
// stands for each of them.
import type { Format as OfferedFormat } from "@arroxy/contract/plan";
import { type ExactFormats, FormatLabels } from "@arroxy/contract/values";
import { type CodecKind, codecWords, fileTypeWords, leadOf } from "@arroxy/client/formats";

/** A translator, as the window's text gives one. */
export type Translate = (key: string, options: { defaultValue: string }) => string;

/** Per part, the id of its picked format. */
export type Picks = Readonly<Record<string, string>>;
/** `quality.formats` as the contract holds it. */
export type Exact = (typeof ExactFormats.strict)["Encoded"];
/** What a pick says the client was shown of its format. */
export type Seen = NonNullable<Exact[number]["seen"]>;
/** What the site marks on a format, as the contract carries it. */
export type Marks = Partial<
  Pick<(typeof OfferedFormat.lenient)["Type"], keyof typeof FormatLabels>
>;
/** An offer's format, with what the grid shows of it. */
export type OfferFormat = Format &
  Marks & {
    readonly pictureSize?: number | undefined;
    readonly height?: number | undefined;
    readonly frameRate?: number | undefined;
    readonly videoCodec?: string | undefined;
    readonly audioCodec?: string | undefined;
    readonly bitrate?: number | undefined;
    readonly audioBitrate?: number | undefined;
    readonly container?: string | undefined;
  };

/**
 * What the grid shows of a format, in the units the offer gives: its picture's
 * size and frame rate, its codec as the site sent it, a sound's own bitrate, any
 * other format's whole one, and what the site marks on it. Only what the
 * offer says is there.
 */
export const seenOf = (f: OfferFormat): Seen => {
  const all = {
    ...leadOf(f),
    frameRate: f.frameRate,
    ...Object.fromEntries(
      Object.keys(FormatLabels).map((k) => [k, f[k as keyof typeof FormatLabels]]),
    ),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) as Seen;
};

/**
 * Picks as the contract's exact formats, each format once, in the order
 * first picked, with what `formats`, the offer the grid showed, says of it.
 */
export const exactOf = (picks: Picks, formats: ReadonlyArray<OfferFormat>): Exact => {
  const by = new Map<string, Array<string>>();
  for (const [part, format] of Object.entries(picks))
    by.set(format, [...(by.get(format) ?? []), part]);
  return [...by].map(([format, parts]) => {
    const f = formats.find((g) => g.id === format);
    const seen = f && seenOf(f);
    return seen && Object.keys(seen).length ? { format, parts, seen } : { format, parts };
  });
};

/** The contract's exact formats as picks, for the grid to show; anything else picks nothing. */
export const picksOf = (v: unknown): Picks =>
  Array.isArray(v)
    ? Object.fromEntries(
        (v as Exact).flatMap((f) => (f.parts ?? []).map((part) => [part, f.format] as const)),
      )
    : {};
/** The choices a picture's format picked by hand settles in their place. */
export const setByPicture: ReadonlyArray<string> = [
  "quality.height",
  "quality.frameRate",
  "quality.codec",
  "quality.hdr",
  "quality.aiUpscaled",
];
/** The same for a sound's. */
const setBySound: ReadonlyArray<string> = ["quality.sound", "quality.channels", "soundTracks"];
/** The ones Convert still brings the file to, whatever format it was made from. */
const setByConvert: ReadonlyArray<string> = ["quality.frameRate", "quality.codec"];

/**
 * The choices that do nothing beside the exact formats `v`, a `quality.formats` value, whatever
 * they are set to. `soundIds` are the item's sound parts; `converts`, whether Convert is on.
 */
export const overriddenBy = (
  v: unknown,
  soundIds: ReadonlyArray<string>,
  converts: boolean,
): ReadonlyArray<string> => {
  const parts = Object.keys(picksOf(v));
  return [
    ...(parts.some((k) => !soundIds.includes(k))
      ? setByPicture.filter((k) => !converts || !setByConvert.includes(k))
      : []),
    ...(parts.some((k) => soundIds.includes(k)) ? setBySound : []),
  ];
};
/** The formats a plan picks for the picture and the sound, as picks. */
export const plannedPicks = (
  picks: ReadonlyArray<{ readonly part: string; readonly kind: string; readonly format?: string }>,
): Picks =>
  Object.fromEntries(
    picks.flatMap((pk) =>
      pk.format !== undefined && (pk.kind === "picture" || pk.kind === "sound")
        ? [[pk.part, pk.format] as const]
        : [],
    ),
  );
type Format = { readonly id: string; readonly carries: ReadonlyArray<string> };

/**
 * The picks after picking `f`: it stands for every part it carries. A part
 * that a format carrying several parts stood for, which `f` doesn't carry,
 * goes back to its suggestion when that suggestion carries it alone, and is
 * otherwise left unpicked, so no part keeps a format picked for another.
 */
export const pickFormat = (
  picks: Picks,
  f: Format,
  formats: ReadonlyArray<Format>,
  suggested: Picks,
): Picks => {
  const byId = (id: string | undefined) => formats.find((g) => g.id === id);
  const next: Record<string, string> = {
    ...picks,
    ...Object.fromEntries(f.carries.map((part) => [part, f.id])),
  };
  for (const [part, id] of Object.entries(picks))
    if (!f.carries.includes(part) && (byId(id)?.carries.length ?? 0) > 1) {
      const back = suggested[part];
      if (back !== undefined && byId(back)?.carries.length === 1) next[part] = back;
      else delete next[part];
    }
  return next;
};

/**
 * The reasons a pick's explanation shows: those that decided it,
 * the whole order when `all` is asked or when none decided, as when one
 * format was all the site offered.
 */
export const shownReasons = <
  R extends { readonly code: string; readonly decided?: boolean | undefined },
>(
  reasons: ReadonlyArray<R>,
  all: boolean,
): ReadonlyArray<R> => {
  const decided = reasons.filter((r) => r.decided);
  return all || !decided.length ? reasons : decided;
};

/**
 * The verdict a reason shows. A reason its choice's Automatic value didn't
 * get met isn't a miss: Automatic only steers, and the closest format was
 * taken, so it reads `steered`, never as a failed requirement.
 */
export const shownVerdict = (
  verdict: string | undefined,
  source: string | undefined,
): string | undefined =>
  verdict === "not_offered" && source === "automatic" ? "steered" : verdict;

export { type CodecKind, codecWords, fileTypeWords };
// The grid's columns, left to right, by the core's codec codes: the smaller
// files first for the picture, the more common first for the sound. A code
// not here comes after these.
const columnOrder: { readonly [K in CodecKind]: ReadonlyArray<string> } = {
  video: ["av1", "vp9", "hevc", "h264", "vp8"],
  audio: ["opus", "aac", "vorbis", "flac", "mp3", "alac", "eac3", "ac3", "pcm"],
};
/**
 * A format's column in the grid: its codec's name and place, or for one
 * whose codec isn't known, such as a streamed sound, its file type's, last;
 * with neither, a column with no heading. `code` is the codec's, if any.
 */
export const columnOf = (
  t: Translate,
  kind: CodecKind,
  codec: string | undefined,
  container: string | undefined,
): { readonly name: string; readonly place: number; readonly code?: string } => {
  if (codec === undefined) return { name: fileTypeWords(container) ?? "", place: 99 };
  const at = columnOrder[kind].indexOf(codec);
  return { name: codecWords(t, kind, codec), place: at < 0 ? 50 : at, code: codec };
};

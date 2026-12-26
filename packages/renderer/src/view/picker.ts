// Picking sound tracks and subtitle tracks in "Pick formats and files…".
// The core groups each sound track's formats into tiles (the `quality.formats`
// prompt's options: a tile's format, its Stable volume twin, the copies it
// stands for, and what a pick of it gives every other track) and lists each
// subtitle track (the `subtitles.tracks` prompt's options); this file only
// reads them. A pick is a set of exact formats, one per ticked sound track:
// those decide which sound tracks a download gets.
import type { SoundTile } from "@arroxy/client/formats";
import type { Picks } from "./formats";
import type { useText } from "../i18n";

export { soundTilesOf, type SoundTile, unusualSound } from "@arroxy/client/formats";

/** One option of a prompt, as the contract carries it. */
type Option = { readonly value: unknown; readonly detail?: unknown };

const isObj = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The tile of `part` that holds format `id`, its twin or one of its copies. */
export const tileOf = (
  tiles: ReadonlyArray<SoundTile>,
  part: string,
  id: string | undefined,
): SoundTile | undefined =>
  id === undefined
    ? undefined
    : tiles.find((t) => t.part === part && (t.twin === id || t.copies.includes(id)));

/** Whether format `id` of `part` is a tile's Stable volume twin. */
export const isTwin = (tiles: ReadonlyArray<SoundTile>, part: string, id: string | undefined) =>
  id !== undefined && tileOf(tiles, part, id)?.twin === id;

type SoundPart = {
  readonly id: string;
  readonly language?: string | undefined;
  readonly original?: boolean | undefined;
};

/**
 * The sound tracks in the order the language menu lists them: the original
 * first, then those in the window's language, then the offer's order.
 */
export const soundOrder = <P extends SoundPart>(
  sounds: ReadonlyArray<P>,
  lang: string,
): ReadonlyArray<P> => {
  const mine = (p: P) =>
    p.language !== undefined &&
    p.language.split("-")[0]!.toLowerCase() === lang.split("-")[0]!.toLowerCase();
  const rank = (p: P) => (p.original === true ? 0 : mine(p) ? 1 : 2);
  return sounds.toSorted((a, b) => rank(a) - rank(b));
};

/** Per ticked sound track, its format. */
export type SoundPicks = Readonly<Record<string, string>>;

/** A track's format for a pick of `tile`: its own, or its twin with Stable volume on, where it has one. */
const given = (tile: SoundTile, part: string, stable: boolean, was: string | undefined) => {
  if (part === tile.part) return stable && tile.twin !== undefined ? tile.twin : tile.format;
  const o = tile.others[part];
  return o === undefined ? was : stable && o.drc !== undefined ? o.drc : o.format;
};

/**
 * The sound picks after picking `tile`, the shown track's: it takes the tile,
 * every other ticked track what the core says a pick of it gives that track,
 * each with its twin while Stable volume is on.
 */
export const pickTile = (sound: SoundPicks, tile: SoundTile, stable: boolean): SoundPicks =>
  Object.fromEntries(
    Object.entries(sound).flatMap(([part, was]) => {
      const f = given(tile, part, stable, was);
      return f === undefined ? [] : [[part, f] as const];
    }),
  );

/**
 * The sound picks after ticking or unticking `part`. Every other ticked
 * track keeps its format; a newly ticked one gets what a pick of the shown
 * track's tile gives it, else its first tile.
 */
export const tickSound = (
  sound: SoundPicks,
  part: string,
  on: boolean,
  tiles: ReadonlyArray<SoundTile>,
  shown: string | undefined,
): SoundPicks => {
  if (!on) return Object.fromEntries(Object.entries(sound).filter(([p]) => p !== part));
  const stable = shown !== undefined && isTwin(tiles, shown, sound[shown]);
  const from = shown === undefined ? undefined : tileOf(tiles, shown, sound[shown]);
  const own = tiles.find((t) => t.part === part);
  const f =
    (from && given(from, part, stable, undefined)) ??
    (own && (stable && own.twin !== undefined ? own.twin : own.format));
  return f === undefined ? sound : { ...sound, [part]: f };
};

/** The sound picks with Stable volume on or off: each ticked track's twin where its tile has one, else its plain format. */
export const setStable = (
  sound: SoundPicks,
  tiles: ReadonlyArray<SoundTile>,
  on: boolean,
): SoundPicks =>
  Object.fromEntries(
    Object.entries(sound).map(([part, f]) => {
      const t = tileOf(tiles, part, f);
      return [part, t === undefined ? f : on && t.twin !== undefined ? t.twin : t.format] as const;
    }),
  );

/**
 * Exact formats as picks with the sound tracks' replaced by `sound`: a
 * format that carried a sound track along with the picture, such as a muxed
 * one, gives the picture back to `suggested` when it carries the picture
 * alone, else leaves it unpicked.
 */
export const withSound = (
  picks: Picks,
  sound: SoundPicks,
  soundParts: ReadonlyArray<string>,
  carries: (id: string) => ReadonlyArray<string> | undefined,
  suggested: Picks,
): Picks => {
  const next: Record<string, string> = {};
  for (const [part, id] of Object.entries(picks)) {
    if (soundParts.includes(part)) continue;
    const c = carries(id) ?? [part];
    if (c.some((x) => soundParts.includes(x))) {
      const back = suggested[part];
      if (back !== undefined && (carries(back) ?? [part]).length === 1) next[part] = back;
    } else next[part] = id;
  }
  return { ...next, ...sound };
};

/**
 * What a picture repick leaves of exact formats: the sound tracks' formats
 * still among their tracks' tiles (`kept`), and those that aren't (`dropped`,
 * by track); the picture's go, for the quality rule to pick again.
 */
export const repickedSound = (
  picks: Picks,
  tiles: ReadonlyArray<SoundTile>,
  soundParts: ReadonlyArray<string>,
): { readonly kept: Picks; readonly dropped: ReadonlyArray<string> } => {
  const kept: Record<string, string> = {};
  const dropped: Array<string> = [];
  for (const [part, id] of Object.entries(picks)) {
    if (!soundParts.includes(part)) continue;
    if (tileOf(tiles, part, id) !== undefined) kept[part] = id;
    else dropped.push(part);
  }
  return { kept, dropped };
};

/** A subtitle track as the `subtitles.tracks` prompt lists it. */
export type SubtitleTrack = {
  readonly part: string;
  readonly language?: string | undefined;
  readonly automatic: boolean;
};

/** The subtitle tracks among the `subtitles.tracks` prompt's options, in its order: people's first. */
export const subtitleTracksOf = (
  options: ReadonlyArray<Option> | undefined,
): ReadonlyArray<SubtitleTrack> =>
  (options ?? []).flatMap((o) => {
    const d = o.detail;
    if (!isObj(d) || typeof d["part"] !== "string") return [];
    return [
      {
        part: d["part"],
        language: typeof d["language"] === "string" ? d["language"] : undefined,
        automatic: d["automatic"] === true,
      },
    ];
  });

/** Where subtitles may go under the answer as it stands, and where they go. */
export type Places = {
  /** Inside the video acts, and is on. */
  readonly inside?: { readonly on: boolean } | undefined;
  /** As files of their own acts, and is on. */
  readonly files?: { readonly on: boolean } | undefined;
  /** Only in Transcripts acts, and is on. */
  readonly text?: { readonly on: boolean } | undefined;
};

/** Whether the subtitles go somewhere: a place is on, or none can be chosen, as for subtitles only. */
export const placed = (p: Places) =>
  p.inside?.on === true ||
  p.files?.on === true ||
  p.text?.on === true ||
  (p.inside === undefined && p.files === undefined && p.text === undefined);

/**
 * The subtitle tracks ticked: the exact tracks picked, else, while they go
 * somewhere, those the core's plan takes by the languages and who made them.
 */
export const tickedTracks = (
  picked: ReadonlyArray<string> | undefined,
  planned: ReadonlyArray<string>,
  places: Places,
): ReadonlyArray<string> => picked ?? (placed(places) ? planned : []);

/**
 * The choices ticking subtitle tracks writes: the exact tracks, and, with
 * nowhere for them to go, files of their own, which never changes whether
 * they go inside the video. No track ticked clears the tracks and turns every
 * place off.
 */
export const tickTracks = (
  next: ReadonlyArray<string>,
  places: Places,
): Readonly<Record<string, unknown>> =>
  next.length === 0
    ? {
        "subtitles.tracks": undefined,
        ...(places.inside ? { "embed.subtitles": false } : {}),
        ...(places.files ? { "extras.subtitles": false } : {}),
        ...(places.text ? { "extras.subtitleText": false } : {}),
      }
    : {
        "subtitles.tracks": next,
        ...(placed(places) || places.files === undefined ? {} : { "extras.subtitles": true }),
      };

type PlannedSize = {
  readonly bytes: number;
  readonly estimate?: boolean | undefined;
  readonly partial?: boolean | undefined;
};

/** Whether a planned size says anything: not one whose picked formats all tell none. */
export const sizeKnown = (size: PlannedSize) => !size.partial || size.bytes > 0;

/**
 * A planned size in words: as it is, "about" with the site's estimate
 * counted in, "at least" where a picked format tells none, and unknown, as
 * a format's own card says it, where none tells any.
 */
export const plannedSize = (
  x: Pick<ReturnType<typeof useText>, "t" | "bytes">,
  size: PlannedSize,
): string => {
  if (!sizeKnown(size)) return x.t("formats.sizeUnknown");
  const how = size.partial ? "atLeast" : size.estimate ? "about" : "exact";
  return x.t(`picker.size.${how}`, { size: x.bytes(size.bytes) });
};

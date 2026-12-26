// Where subtitles go, as one row over the two switches the contract keeps
// for it: files of their own (`extras.subtitles`) and inside the video
// (`embed.subtitles`).  The row stands under the first's key and writes both
// together, in the layer edited; what the two come to is the core's word
// (`subtitles.where` on the languages), as they may be set in different
// layers.  Whether subtitles come at all is the Subtitles row's alone, so the
// row is gone while they are off.
import type { Key } from "@arroxy/client/choices";

/** The key the row stands under, in the editor's lists and among the pins. */
export const whereRow: Key = "extras.subtitles";
/** The switch the row stands for too. */
export const insideSwitch: Key = "embed.subtitles";
/** The choices the row writes. */
export const whereSwitches: ReadonlyArray<Key> = [whereRow, insideSwitch];

/** What the row offers. */
export const wheres = ["files", "inside", "both"] as const;
export type Where = (typeof wheres)[number];
export const isWhere = (v: unknown): v is Where => (wheres as ReadonlyArray<unknown>).includes(v);

/** What the two switches say, neither being off, which is no place. */
export const whereOf = (files: boolean, inside: boolean): Where | undefined =>
  inside ? (files ? "both" : "inside") : files ? "files" : undefined;

/** Both switches as `v` sets them: a place, or a word that stands for a value, such as `ask`; undefined unsets them. */
export const switchesFor = (v: unknown): { readonly [K in Key]?: unknown } => ({
  [whereRow]: isWhere(v) ? v !== "inside" : v,
  [insideSwitch]: isWhere(v) ? v !== "files" : v,
});

/** A layer's draft with its subtitles going to `v`, undefined unsetting it. */
export const withWhere = <D extends object>(draft: D, v: unknown): D =>
  Object.fromEntries(
    Object.entries({ ...draft, ...switchesFor(v) }).filter(([, w]) => w !== undefined),
  ) as D;

type Row = {
  readonly value?: unknown;
  readonly inactive?: unknown;
  readonly beneath?: { readonly value?: unknown } | undefined;
  readonly own?: { readonly later?: unknown } | object | undefined;
  readonly editable?: unknown;
  readonly asked?: unknown;
  readonly invalid?: unknown;
  readonly subtitles?: {
    readonly value?: unknown;
    readonly beneath?: { readonly value?: unknown };
    readonly where?: { readonly value: unknown };
  };
};
/** The switches' values the core read for the row's, so a pick it hasn't read yet shows. */
export type SwitchesRead = { readonly files: unknown; readonly inside: unknown };

/** What two switches come to by their own values, as where the core has no word for them: the kind made takes no subtitles beside it. */
const paired = (files: Row, inside: Row): Row => {
  const under = [files, inside].map((r) => r.beneath);
  const known = under.find((b) => b !== undefined);
  const by = files.own !== undefined || inside.value === undefined ? files : inside;
  return {
    ...by,
    value: whereOf(files.value === true, inside.value === true),
    beneath: known && {
      ...known,
      value: whereOf(
        (files.beneath ?? files).value === true,
        (inside.beneath ?? inside).value === true,
      ),
    },
  };
};

/**
 * A plan's or a record's resolved choices with the two switches as the one
 * row reads them, under its key; the row is absent where subtitles are off.
 * A switch the choices leave out is off, as inside is for a video with no
 * subtitles.
 */
export const asOneRow = <R extends { readonly [k: string]: unknown }>(resolved: R): R => {
  const said = (resolved["subtitles.languages"] as Row | undefined)?.subtitles;
  if (said === undefined || (resolved[whereRow] ?? resolved[insideSwitch]) === undefined)
    return resolved;
  const files = (resolved[whereRow] ?? {}) as Row;
  const inside = (resolved[insideSwitch] ?? {}) as Row;
  // Inside acts alone, as where no files can be made: it stands for itself.
  if (files.inactive !== undefined && insideSwitch in resolved && inside.inactive === undefined)
    return resolved;
  const { [whereRow]: _, [insideSwitch]: __, ...rest } = resolved;
  // A layer's own values stay in sight where the kind made takes no subtitles beside it.
  const forKind =
    (files.inactive as { readonly code?: string } | undefined)?.code !== "not_for_kind";
  if (said.where === undefined && forKind) return rest as unknown as R;
  const later = (r: Row) => (r.own as { readonly later?: unknown } | undefined)?.later;
  const waits = later(files) !== undefined || later(inside) !== undefined;
  const own =
    files.own === undefined && inside.own === undefined
      ? undefined
      : waits
        ? {
            later: whereOf(
              (later(files) ?? files.value) === true,
              (later(inside) ?? inside.value) === true,
            ),
          }
        : {};
  return {
    ...rest,
    [whereRow]: {
      ...files,
      // Why the first switch alone is on, which the row has no need to say.
      reason: undefined,
      beneath: undefined,
      ...(said.where ?? paired(files, inside)),
      own,
      inactive: files.inactive ?? (said.where?.value === "inside" ? inside.inactive : undefined),
      editable: files.editable ?? inside.editable,
      asked: files.asked ?? inside.asked,
      invalid: files.invalid ?? inside.invalid,
      read: { files: files.value, inside: inside.value } satisfies SwitchesRead,
    },
  } as unknown as R;
};

/**
 * What a layer's draft says itself of where its subtitles go, undefined for
 * nothing: a word such as `ask`, else what the core made of the pair once it
 * read this draft (`read`), else what its switches alone say.
 */
export const whereIn = (
  draft: { readonly [k: string]: unknown },
  said: { readonly value: unknown; readonly read: SwitchesRead } | undefined,
): unknown => {
  const own = (k: Key) => (draft[k] === "accepted" ? undefined : draft[k]);
  const files = own(whereRow);
  const inside = own(insideSwitch);
  if (files === undefined && inside === undefined) return undefined;
  const word = [files, inside].find((v) => typeof v === "string");
  if (word !== undefined) return word;
  const known =
    said !== undefined &&
    (files === undefined || files === said.read.files) &&
    (inside === undefined || inside === said.read.inside);
  return known ? said.value : whereOf(files === true, inside === true);
};

/**
 * What the subtitles come to beneath the layer that names them, for taking
 * them back there (`withSubtitles`, `under`), of resolved choices as
 * `asOneRow` gives them: nothing where the kind made takes none, whose off is
 * no layer's.
 */
export const subtitlesUnder = (resolved: { readonly [k: string]: unknown }): unknown => {
  const why = (resolved[whereRow] as Row | undefined)?.inactive as
    | { readonly code?: string }
    | undefined;
  const said = (resolved["subtitles.languages"] as Row | undefined)?.subtitles;
  return why?.code === "not_for_kind" ? undefined : said?.beneath?.value;
};

/** The choices named in a list of what was set or changed, the two switches once, as the row. */
export const named = <K extends string>(keys: ReadonlyArray<K>): ReadonlyArray<K> =>
  keys.filter((k) => k !== insideSwitch || !(keys as ReadonlyArray<string>).includes(whereRow));

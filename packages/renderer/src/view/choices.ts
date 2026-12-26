// The choices the editor shows: every client's groups and the values each
// row offers (`@arroxy/client/choices`), with how this editor edits each
// one. Every choice can also be `ask`, and those about one input, which a
// profile can't hold, show only where one input is edited.
import {
  type ChoiceGroup as Group,
  choiceGroups as groups,
  type Key,
  offeredValues,
  severalOf,
} from "@arroxy/client/choices";
import { choiceOptions, profileHolds } from "@arroxy/contract/choices";
import { isNamesKey } from "@arroxy/contract/values";

import type { Line, UnsavedLines } from "../store.ts";
import type { Problem } from "@arroxy/client/text";
import { type Range, ranges } from "./range.ts";
import {
  asOneRow,
  isWhere,
  type SwitchesRead,
  switchesFor,
  whereRow,
  whereSwitches,
} from "./subtitlesWhere.ts";

export type { Key };
export { severalOf };

/**
 * Whether a choice's value is one left as preselected (`accepted`, as the
 * core saves an option a person didn't touch): it gives way to the layers
 * below, so it is no value of the record's own and every reader skips it.
 */
export const isAccepted = (value: unknown): boolean => value === "accepted";

/** A record's own choices without the options it left as preselected (`isAccepted`). */
export const withoutAccepted = <V extends object>(choices: V): V =>
  Object.fromEntries(Object.entries(choices).filter(([, v]) => !isAccepted(v))) as V;

/**
 * A record's own choices without the keys its layer handed to another one
 * (Make this your default, Update: `handed`): the values stay stored, but
 * the layer reads them as unset, so the editor shows those rows as the
 * other layer's.
 */
export const withoutHanded = <V extends object>(
  choices: V,
  handed: ReadonlyArray<Handed> | undefined,
): V =>
  handed === undefined || handed.length === 0
    ? choices
    : (Object.fromEntries(
        Object.entries(choices).filter(([k]) => !handed.some((h) => h.choice === k)),
      ) as V);

/** A choice of a record's own layer handed to another layer, and which (`withoutHanded`). */
export type Handed = { readonly choice: string; readonly to: string };

/**
 * How a choice is edited: from a list of values as a menu or as a row of
 * buttons, several of them, on and off, as typed text, as a range's two
 * ends, several languages picked from a searchable list, or the subtitles:
 * off, a language Arroxy finds (`subtitleModes`) or languages picked.
 */
export type Control =
  | "select"
  | "buttons"
  | "several"
  | "switch"
  | "text"
  | "name"
  | "range"
  | "languages"
  | "subtitles";
/** One layer's own values, keyed by choice, as the contract writes them. */
export type Draft = { readonly [K in Key]?: unknown };
/** One choice as the editor shows it. */
export type ChoiceRow = {
  readonly key: Key;
  readonly control: Control;
  readonly values: ReadonlyArray<unknown>;
  /** The choice this one acts under: it shows once `key` is set, and not to `not`. */
  readonly shownWhen?: { readonly key: Key; readonly not: unknown };
  /** A range's ends: their keys in its value, low first, and what they are typed in. */
  readonly range?: Range;
  /**
   * The boxes several values tick while nothing beneath gives the choice a
   * value, where boxes say more than words (`unsetReads`).
   */
  readonly unsetReads?: ReadonlyArray<unknown>;
};
/** A titled group of choices. */
export type ChoiceGroup = Group & { readonly rows: ReadonlyArray<ChoiceRow> };

const text = new Set<Key>(["folder", "fileName", "filter.title"]);
type TitleFilter = {
  readonly matches?: ReadonlyArray<string>;
  readonly excludes?: ReadonlyArray<string>;
};
// The row holds the words a title must have. The words it must not have, which
// only another client sets, stay as they are; and several words, shown with
// commas between, stay several, each enough alone.
const typedTitle = (typed: string, held?: TitleFilter, beneath?: TitleFilter): unknown => {
  const { matches: shown = [], excludes } = held ?? beneath ?? {};
  const words = shown.length > 1 ? typed.split(",").map((w) => w.trim()) : [typed];
  const matches = words.filter((w) => w !== "");
  if (!excludes?.length) return matches.length ? { matches } : undefined;
  if (matches.length) return { matches, excludes };
  return JSON.stringify(excludes) === JSON.stringify(beneath?.excludes) ? undefined : { excludes };
};
/**
 * The value a text row's typed text gives its choice; none while it is empty,
 * unless a Title filter still has words to leave out.
 * `held` is the layer's own value when the typing began, and `beneath` what
 * applies without one: a Title filter keeps what they hold that the row can't show.
 */
export const typedValue = (key: Key, typed: string, held?: unknown, beneath?: unknown): unknown =>
  key === "filter.title"
    ? typedTitle(typed, held as TitleFilter | undefined, beneath as TitleFilter | undefined)
    : typed === ""
      ? undefined
      : key === "fileName"
        ? { text: typed }
        : typed;
// A filter's boxes while nothing gives it a value, so a tick can set it: a
// media filter unset keeps every part, so each box is ticked; Automatic's
// tabs depend on the list a link names, so none is, its row saying Automatic.
const unsetReads: { readonly [K in Key]?: ReadonlyArray<unknown> } = {
  "filter.media": offeredValues("filter.media"),
  "filter.tab": [],
};
// Choices picked from a few short values, each with a hint, shown side by side.
const buttons = new Set<Key>(["quality.codec"]);
// Choices that act only under another's value, as the core's planner decides
// (`actsOn`): SponsorBlock's others act only while its mode is set and isn't off.
const under: { readonly [K in Key]?: NonNullable<ChoiceRow["shownWhen"]> } = {
  "sponsorBlock.categories": { key: "sponsorBlock.mode", not: "off" },
};
/** Whether a row shows, given the value each choice resolves to where it is edited. */
export const shownFor = (r: ChoiceRow, valueOf: (k: Key) => unknown): boolean => {
  if (!r.shownWhen) return true;
  const v = valueOf(r.shownWhen.key);
  return v !== undefined && v !== r.shownWhen.not;
};

/**
 * What the subtitles offer beside the languages to tick, by what the download
 * makes: Off, the empty list; the person's language, else the one spoken; and
 * always the one spoken. Where the subtitles are all it makes, Off would leave nothing to download.
 */
export const subtitleModes = (kind: unknown): ReadonlyArray<unknown> =>
  kind === "subtitles" || kind === "transcript" ? ["auto", "spoken"] : [[], "auto", "spoken"];

const row = (key: Key): ChoiceRow => {
  const when = under[key];
  return when ? { ...control(key), shownWhen: when } : control(key);
};
const control = (key: Key): ChoiceRow => {
  const listed = choiceOptions[key]?.map((o) => o.value);
  const range = ranges[key];
  if (isNamesKey(key)) return { key, control: "name", values: [] };
  if (text.has(key)) return { key, control: "text", values: [] };
  if (range) return { key, control: "range", values: [], range };
  if (key === "subtitles.languages") return { key, control: "subtitles", values: [] };
  if (key === "filter.language") return { key, control: "languages", values: [] };
  if (severalOf(key)) {
    const unset = unsetReads[key];
    return {
      key,
      control: "several",
      values: offeredValues(key),
      ...(unset ? { unsetReads: unset } : {}),
    };
  }
  if (listed && listed.length === 2 && listed.every((v) => typeof v === "boolean"))
    return { key, control: "switch", values: listed };
  if (listed && buttons.has(key)) return { key, control: "buttons", values: listed };
  return { key, control: "select", values: offeredValues(key) };
};

/** Whether a resolved choice's value is Arroxy's own, rather than one someone set. */
export const arroxys = (r: { readonly source?: string } | undefined) => r?.source === "automatic";

/**
 * A resolved choice as a layer gives it: Arroxy's own value that doesn't act
 * gives nothing, as no subtitles take no languages; a value someone set
 * that doesn't act is still theirs.
 */
export const givenOf = <R extends { readonly inactive?: unknown; readonly source?: string }>(
  r: R | undefined,
): R | undefined => (r?.inactive !== undefined && arroxys(r) ? undefined : r);

/**
 * Whether a choice's row shows only where the core plans it or the layer
 * edited sets it: one the plan leaves out where it can't matter
 * (`leftOutOfPlans`), and Convert's, which the plan says doesn't act under a
 * codec Convert never makes, or, for its quality and speed, with Convert off.
 * Planned: acting, or keeping a value someone set that doesn't act.
 */
export const shownWherePlanned = (k: Key) => leftOutOfPlans(k) || k.startsWith("convert.");
/**
 * Whether the core's plan leaves a choice out where it can't matter, so its row
 * shows only where the plan holds it: a folder level's name, which only its own
 * library type has.
 */
export const leftOutOfPlans = (k: Key) => isNamesKey(k) && k !== "names.item";

/** The editor's groups, as every client lists them (`@arroxy/client/choices`), each row with its control. */
export const choiceGroups: ReadonlyArray<ChoiceGroup> = groups.map((g) => ({
  ...g,
  rows: g.keys.map(row),
}));

/** Whether a choice is about one input, so no profile or defaults can hold it. */
export const perInput = (k: Key) => !profileHolds(k);

/** A layer patch from an editor's whole draft, as `edit` takes it: `null` unsets a choice. */
export const layerPatch = (
  was: { readonly [k: string]: unknown },
  now: { readonly [k: string]: unknown },
) => ({
  ...Object.fromEntries(
    Object.keys(was)
      .filter((k) => !(k in now))
      .map((k) => [k, null]),
  ),
  ...Object.fromEntries(
    Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])),
  ),
});

/** `was` with `changes` (`layerPatch`'s) laid over it, a null one unset. */
export const laidOver = (
  was: { readonly [k: string]: unknown },
  changes: { readonly [k: string]: unknown },
): { readonly [k: string]: unknown } =>
  Object.fromEntries(Object.entries({ ...was, ...changes }).filter(([, v]) => v !== null));

type Source = "set" | "built_in" | "automatic";
type Coded = {
  readonly code: string;
  readonly message: string;
  readonly params?: unknown;
};
type SubtitlesSaid = {
  readonly value?: unknown;
  readonly tracks?: boolean;
  readonly layer: string;
  readonly source: Source;
};
type Resolved = {
  readonly [k: string]:
    | {
        readonly value?: unknown;
        readonly layer: string;
        readonly source: Source;
        readonly reason?: Coded;
        readonly pending?: true;
        readonly invalid?: Problem;
        readonly inactive?: Coded;
        readonly subtitles?: SubtitlesSaid & { readonly beneath?: SubtitlesSaid };
        readonly own?: object;
        readonly read?: SwitchesRead;
        readonly asked?: { readonly layer: string };
        readonly beneath?: {
          readonly value?: unknown;
          readonly layer: string;
          readonly source: Source;
        };
      }
    | undefined;
};

/**
 * What one choice reads beneath the layer being edited, as the core
 * resolved it: its value, whose it is (`name`, the layer's in words) and
 * whether a user set it, a built-in gives it or it is Automatic, with the
 * core's reason. `pending`: Automatic waits on Arroxy looking the link up.
 * `invalid`: why the core refuses the value this layer gave.
 */
export type Below = {
  readonly value?: unknown;
  readonly source: Source;
  readonly name: string;
  /**
   * The layer it comes from, so a row can open where that layer is edited; `action`, a
   * file action's own choice (`actionBeneath`).
   */
  readonly layer?: string | undefined;
  readonly reason?: Coded | undefined;
  readonly pending?: true | undefined;
  readonly invalid?: Line | undefined;
  /** The paste's links take it from different layers: no one source is true of all. */
  readonly mixed?: true | undefined;
  /**
   * The value that applies doesn't act on what the download makes, and the
   * core's reason: the row keeps it, for a change that makes it act again.
   */
  readonly inactive?: Coded | undefined;
  /** The layer that has the download's question ask it. */
  readonly askedBy?: string | undefined;
  /** On the subtitle languages alone: what the subtitles come to. */
  readonly subtitles?: SubtitlesBelow | undefined;
  /** On where subtitles go alone: what the switches come to, and the values of theirs the core read for it. */
  readonly where?: { readonly value: unknown; readonly read: SwitchesRead } | undefined;
};

/** Off (`"off"`), `"auto"` or `"spoken"` as the contract says them, the languages, or `exactTracks`, and whose word that is. */
type SubtitlesGot = Pick<Below, "value" | "source" | "name" | "layer">;
/**
 * What every choice about subtitles comes to together, as the core says it.
 * `here`: the layer edited decides it; `beneath`, what unsetting its
 * languages and exact tracks gives, where it names either. `read`: the
 * languages the core read for this, so a pick it hasn't read yet shows.
 */
export type SubtitlesBelow = SubtitlesGot & {
  readonly here: boolean;
  readonly beneath?: SubtitlesGot | undefined;
  readonly read: unknown;
};
/**
 * A layer's draft with its subtitles picked as `v`, `undefined` unsetting
 * them. The last pick holds: exact tracks picked before go, and so does a
 * switch turned off there, which would leave languages picked after it doing
 * nothing. A layer that says where they go keeps saying it (`where`, what its
 * switches come to over the layers beneath), written whole, so neither place
 * comes back from beneath. `under`: what the subtitles come to beneath the
 * layer; off, unsetting them takes its switches too, which would keep them on.
 * `inherits`: `v` is what the layers beneath give, so the layer stops saying it.
 */
export const withSubtitles = (
  draft: Draft,
  v: unknown,
  {
    where,
    under,
    inherits = false,
  }: { readonly where?: unknown; readonly under?: unknown; readonly inherits?: boolean } = {},
): Draft => {
  const next: Record<string, unknown> = {
    ...draft,
    ...(v !== undefined && isWhere(where) ? switchesFor(where) : {}),
    "subtitles.languages": v,
  };
  for (const k of whereSwitches) if (next[k] === undefined) delete next[k];
  delete next["subtitles.tracks"];
  if (v === undefined) {
    delete next["subtitles.languages"];
    if (under === "off" && whereSwitches.some((k) => next[k] === true))
      for (const k of whereSwitches) delete next[k];
  } else if ((!Array.isArray(v) || v.length) && !whereSwitches.some((k) => next[k] === true))
    for (const k of whereSwitches) if (next[k] === false) delete next[k];
  return inherits && v !== undefined
    ? withSubtitles(next as Draft, undefined, { under })
    : (next as Draft);
};
/** The subtitles' value while exact tracks are picked, in place of languages. */
export const exactTracks = "tracks";

/**
 * What the choice editor shows beneath a layer, from `plan` over that layer:
 * for a choice the user set in it, what unsetting it would give; for any
 * other, what applies now, a built-in's own value or Automatic's included.
 * `layer`: the layer's code; null over a download's own layer, its add's or
 * its task's, where each choice's `own` says whether it is set there.
 * The subtitle switches are one row (`asOneRow`), but where `apart`: an
 * action on a finished file, whose Embed is about the file alone.
 */
export const beneathOf = (
  resolved: Resolved,
  layer: string | null,
  layerName: (layer: string, source?: string) => string,
  handed: ReadonlyArray<Handed> = [],
  apart = false,
): Readonly<Record<string, Below>> =>
  Object.fromEntries(
    Object.entries(apart ? resolved : asOneRow(resolved)).flatMap(([k, r]) => {
      if (r === undefined) return [];
      const own = layer === null ? r.own !== undefined : r.layer === layer && r.source === "set";
      // A value handed to another layer is still stored here and the plan reads it as
      // set here, but it is that layer's value now: what the row inherits.
      const to = own
        ? handed.find(
            (h) => h.choice === k || (k === whereRow && whereSwitches.includes(h.choice as Key)),
          )?.to
        : undefined;
      const where = r.read && { value: r.value, read: r.read };
      const said = r.subtitles;
      const got = (s: SubtitlesSaid): SubtitlesGot => ({
        value: s.tracks ? exactTracks : s.value,
        source: s.source,
        name: layerName(s.layer, s.source),
        layer: s.layer,
      });
      const subtitles: SubtitlesBelow | undefined = said && {
        ...got(said),
        here:
          layer === null
            ? said.layer === "add" || said.layer === "task"
            : said.layer === layer && said.source === "set",
        beneath: said.beneath && got(said.beneath),
        read: r.value,
      };
      const b = to
        ? { ...r, layer: to === "defaults" ? "defaults" : "profile", source: "set" as const }
        : own
          ? r.beneath
          : r;
      const below: Below = b
        ? {
            value: b.value,
            source: b.source,
            name: layerName(b.layer, b.source),
            layer: b.layer,
            reason: own ? undefined : r.reason,
            pending: own ? undefined : r.pending,
            invalid: r.invalid && { ...r.invalid, kind: "problem" as const },
            inactive: r.inactive,
            askedBy: r.asked?.layer,
            ...(subtitles && { subtitles }),
            ...(where && { where }),
          }
        : {
            source: "automatic",
            name: layerName("shipped"),
            invalid: r.invalid && { ...r.invalid, kind: "problem" as const },
            inactive: r.inactive,
            askedBy: r.asked?.layer,
            ...(subtitles && { subtitles }),
            ...(where && { where }),
          };
      return [[k, below]];
    }),
  );

/** The layer an editor writes: a download's own, a profile's, or your defaults'. */
export type Here = "download" | "profile" | "defaults";

/** The layers a row's value can come from, each with one colour (DESIGN.md). */
export type Kind = "download" | "profile" | "builtin" | "defaults" | "automatic";

/** The layer a row's value comes from: the one being edited where it sets the value, else what lies beneath. */
export const kindOf = (isSet: boolean, here: Here, below: Below | undefined): Kind =>
  isSet
    ? here === "download"
      ? "download"
      : here
    : !below || below.source === "automatic" || below.mixed
      ? "automatic"
      : below.source === "built_in"
        ? "builtin"
        : below.layer === "defaults" || below.layer === "type_defaults"
          ? "defaults"
          : below.layer === "profile"
            ? "profile"
            : "download";

/**
 * The layers an editor's legend keys, lowest first, each with its words'
 * key under `choices.legend`: those at or below the layer edited, the same
 * on every screen. A built-in profile, edited (`givesWay`) or beneath a
 * download, shows as its own values and your changes to it.
 */
export const legendLayers = (
  here: Here,
  below: Readonly<Record<string, Below>>,
  givesWay: boolean,
): ReadonlyArray<{ readonly kind: Kind; readonly words: string }> => {
  const automatic = { kind: "automatic", words: "automatic" } as const;
  if (here === "defaults") return [automatic, { kind: "defaults", words: "defaultsHere" }];
  const defaults = { kind: "defaults", words: "defaults" } as const;
  const builtIn =
    here === "profile"
      ? givesWay
      : Object.values(below).some((b) => b.source === "built_in" && !b.mixed);
  const profile = builtIn
    ? [
        { kind: "builtin", words: "builtIn" } as const,
        { kind: "profile", words: here === "profile" ? "changesHere" : "changes" } as const,
      ]
    : [{ kind: "profile", words: here === "profile" ? "profileHere" : "profile" } as const];
  return [
    automatic,
    defaults,
    ...profile,
    ...(here === "download" ? [{ kind: "download", words: "downloadHere" } as const] : []),
  ];
};

/**
 * What lies beneath a layer as the editor can tell it: still on its way,
 * refused, or known. Known once `plan` answered, even where its answer
 * holds no entry for this layer, whose choices then read as Automatic.
 * Refused, with what a stand-in answer said, else nothing, beneath, and the
 * core's coded problems where it gave them.
 */
export type Beneath =
  | { readonly _tag: "waiting" }
  | {
      readonly _tag: "failed";
      readonly problems: UnsavedLines | undefined;
      readonly retry: () => void;
      readonly below: Readonly<Record<string, Below>>;
    }
  | { readonly _tag: "known"; readonly below: Readonly<Record<string, Below>> };

/**
 * The one place that decides from `plan`'s state (`usePlanWait`) whether
 * what lies beneath is known: `choices` is the resolved choices of the
 * planned entry the layer is about, in the answer shown, if it holds one.
 * A refusal of the payload asked about wins over an answer standing in.
 */
export const beneathFrom = (
  answer: {
    readonly plan: unknown;
    readonly failed: { readonly problems: UnsavedLines | undefined } | undefined;
    readonly retry: () => void;
  },
  choices: unknown,
  layer: string | null,
  layerName: (layer: string, source?: string) => string,
  mixed?: ReadonlySet<string>,
  handed?: ReadonlyArray<Handed>,
  apart?: boolean,
): Beneath => {
  const below = (): Readonly<Record<string, Below>> => ({
    // The first link's subtitles may be off, so it says nothing of where the others' go.
    ...(["subtitles.languages", ...whereSwitches].some((k) => mixed?.has(k))
      ? { [whereRow]: { source: "automatic", name: "", mixed: true } }
      : {}),
    ...Object.fromEntries(
      Object.entries(beneathOf((choices ?? {}) as Resolved, layer, layerName, handed, apart)).map(
        ([k, b]) => [
          k,
          mixed?.has(k) || (k === whereRow && whereSwitches.some((w) => mixed?.has(w)))
            ? {
                ...b,
                layer: undefined,
                reason: undefined,
                inactive: undefined,
                mixed: true as const,
              }
            : b,
        ],
      ),
    ),
  });
  if (answer.failed)
    return {
      _tag: "failed",
      problems: answer.failed.problems,
      retry: answer.retry,
      below: answer.plan === undefined ? {} : below(),
    };
  return answer.plan === undefined ? { _tag: "waiting" } : { _tag: "known", below: below() };
};

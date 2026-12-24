// Areas (ARCHITECTURE.md, Contract and handshake, "A release serves the
// areas it turns on"): the parts of Arroxy a release can turn off whole.
// Each owns the refs, choices, settings, fields, group keys and actions
// listed here.  One that is off reaches no client: the served schema leaves
// out what it owns (`served`), and the core refuses a call that names any
// of it as `not_built`, as it refuses anything it knows but doesn't serve,
// and leaves it out of every answer.  What an area keeps is stored
// whether it is on or off, so turning one on needs no migration.  A ref,
// choice or setting an area adds goes on its list in the same change.
import { enumOf } from "./codec.ts";
import type { actions } from "./codes.ts";
import type { recordTypes } from "./records.ts";
import type { choiceMessages, settingKeyMessages } from "./values.ts";

const areaMessages = {
  library:
    "The media library: browsing results by their library type's levels, and the folders Arroxy looks in for moved files",
  transcripts: "Transcripts: text made from what an item says, and search inside it",
  youtube_view:
    "The YouTube frontend's Arroxy view: its pages, its Watch screen and following channels",
};
export const Area = enumOf("Area", areaMessages);
export type Area = keyof typeof areaMessages;

type RefTag = keyof typeof recordTypes;
/** What one area owns, as the contract names it. */
export interface Parts {
  readonly refs: ReadonlyArray<RefTag>;
  readonly choices: ReadonlyArray<keyof typeof choiceMessages>;
  readonly settings: ReadonlyArray<keyof typeof settingKeyMessages>;
  // Fields of a ref's `where`, and of its edit's patch, by the ref's tag.
  readonly where: { readonly [tag in RefTag]?: ReadonlyArray<string> };
  readonly patch: { readonly [tag in RefTag]?: ReadonlyArray<string> };
  readonly groupBy: ReadonlyArray<string>;
  readonly actions: ReadonlyArray<keyof typeof actions>;
}
const nothing: Parts = {
  refs: [],
  choices: [],
  settings: [],
  where: {},
  patch: {},
  groupBy: [],
  actions: [],
};

/**
 * What each area owns.  Results, their records and an item's state stay
 * outside the library: Downloads, Download again and "you have it" read them.
 */
export const areaParts: { readonly [S in Area]: Parts } = {
  library: { ...nothing, settings: ["library.look_in"], groupBy: ["levels"] },
  transcripts: { ...nothing, refs: ["passage"], choices: ["extras.transcript"] },
  youtube_view: {
    ...nothing,
    refs: ["site_page", "site_page_row", "site_comment", "search_suggestions"],
    settings: ["related_videos"],
    where: { item: ["following"] },
    patch: { item: ["follow", "unfollow"] },
    actions: ["follow_channel", "unfollow_channel"],
  },
};

/** The areas a release build's core turns off: every one, in release 1. */
export const offInRelease: ReadonlyArray<Area> = ["library", "transcripts", "youtube_view"];

/** Everything the areas `off` own, as sets. */
export interface OffParts {
  readonly refs: ReadonlySet<string>;
  readonly choices: ReadonlySet<string>;
  readonly settings: ReadonlySet<string>;
  readonly where: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly patch: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly groupBy: ReadonlySet<string>;
  readonly actions: ReadonlySet<string>;
  readonly none: boolean;
}
export const partsOff = (off: ReadonlyArray<Area>): OffParts => {
  const ps = off.map((s) => areaParts[s]);
  const by = (pick: (p: Parts) => { readonly [tag: string]: ReadonlyArray<string> | undefined }) =>
    new Map(
      ps
        .flatMap((p) => Object.entries(pick(p)))
        .map(([tag, fields]) => [tag, fields ?? []] as const),
    );
  return {
    refs: new Set(ps.flatMap((p) => p.refs)),
    choices: new Set(ps.flatMap((p) => p.choices)),
    settings: new Set(ps.flatMap((p) => p.settings)),
    where: by((p) => p.where),
    patch: by((p) => p.patch),
    groupBy: new Set(ps.flatMap((p) => p.groupBy)),
    actions: new Set(ps.flatMap((p) => p.actions)),
    none: ps.length === 0,
  };
};

type Path = ReadonlyArray<string | number>;
type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The first place in a call's payload, or in an action's call, that names
 * something an off area owns: a ref of one, a setting's ref, a field of
 * a `where` or of an edit's patch, a group key or a choice.  Undefined when
 * it names none.
 */
export const offIn = (v: unknown, off: OffParts, at: Path = []): Path | undefined => {
  if (off.none) return undefined;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const found = offIn(v[i], off, [...at, i]);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!isObj(v)) return undefined;
  const tag = v["_tag"];
  if (typeof tag === "string") {
    if (off.refs.has(tag)) return at;
    if (tag === "setting" && off.settings.has(String(v["key"]))) return [...at, "key"];
    const where = v["where"];
    const field = off.where.get(tag)?.find((f) => isObj(where) && where[f] !== undefined);
    if (field !== undefined) return [...at, "where", field];
  }
  const ref = v["ref"];
  const patch = v["patch"];
  if (isObj(ref) && isObj(patch)) {
    const field = off.patch.get(String(ref["_tag"]))?.find((f) => patch[f] !== undefined);
    if (field !== undefined) return [...at, "patch", field];
  }
  const groupBy = v["groupBy"];
  if (Array.isArray(groupBy)) {
    const i = groupBy.findIndex((g) => off.groupBy.has(String(g)));
    if (i >= 0) return [...at, "groupBy", i];
  }
  for (const [k, x] of Object.entries(v)) {
    if (off.choices.has(k)) return [...at, k];
    const found = offIn(x, off, [...at, k]);
    if (found !== undefined) return found;
  }
  return undefined;
};

// An action: a code and one call.
const isAction = (v: unknown): v is Obj =>
  isObj(v) && typeof v["code"] === "string" && isObj(v["call"]);
const offAction = (v: unknown, off: OffParts) =>
  isAction(v) && (off.actions.has(String(v["code"])) || offIn(v["call"], off) !== undefined);

/**
 * `v`, an answer or an event, as the core sends it with `off` turned off:
 * without the actions of an off area, or whose call names what one owns,
 * wherever one is, in a list or alone, and without a choice one owns
 * wherever a record names it.
 */
export const withoutOff = (v: unknown, off: OffParts): unknown => {
  if (off.none) return v;
  if (Array.isArray(v)) return v.filter((x) => !offAction(x, off)).map((x) => withoutOff(x, off));
  // The schema record is served without them already (`served`).
  if (!isObj(v) || v["_tag"] === "schema") return v;
  const out: { [k: string]: unknown } = {};
  for (const [k, x] of Object.entries(v))
    if (!off.choices.has(k) && !offAction(x, off)) out[k] = withoutOff(x, off);
  return out;
};

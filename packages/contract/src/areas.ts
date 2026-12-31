// Areas (ARCHITECTURE.md, Contract and handshake, "A release serves the
// areas it turns on"): the parts of Arroxy a release can turn off whole.
// Each owns the refs, choices, single values of a choice, built-in
// profiles, settings, fields, group keys, actions and codes listed here.
// One that is off reaches no client: the served schema leaves out what it
// owns (`served`), and the core refuses a call that names any of it as
// `not_built`, as it refuses anything it knows but doesn't serve, and
// leaves it out of every answer.  What an area keeps is stored whether it
// is on or off, so turning one on needs no migration, and a database
// written with one on opens with it off: a stored value of it stays stored,
// and gives nothing, as if its layer didn't set the choice.  A ref, choice
// or setting an area adds goes on its list in the same change.
import { BUILT_IN_PREFIX } from "./base.ts";
import { enumOf } from "./codec.ts";
import type { actions } from "./codes.ts";
import type { recordTypes } from "./records.ts";
import type { BuiltInCode, choiceMessages, settingKeyMessages } from "./values.ts";

const areaMessages = {
  library:
    "The media library: browsing results by their library type's levels, and the folders Arroxy looks in for moved files",
  own_folders:
    "Folders of the person's own: their video and music files in the Library, beside what Arroxy downloaded",
  search:
    "Searching a site for words in place of a link, and lists of names and songs to search for",
  transcripts:
    "Transcripts: what an item says, kept from the subtitles it comes with and read in Arroxy, or as a text file",
  transcript_search: "Finding a moment in what downloads say",
  drop_extras:
    "Turning one extra off while its download is under way, as an action of the download",
  file_packing: "Packing images into one comic book file, and documents into a PDF or an EPUB",
  youtube_view:
    "The YouTube frontend's Arroxy view: its pages, its Watch screen and following channels",
};
export const Area = enumOf("Area", areaMessages);
export type Area = keyof typeof areaMessages;

type RefTag = keyof typeof recordTypes;
/** What one area owns, as the contract names it. */
export interface Parts {
  // `found_file` is no record: only a write names one.
  readonly refs: ReadonlyArray<RefTag | "found_file">;
  // What an add takes, by its tag (`Input`), and what a plan says of one
  // (`InputPlan`).
  readonly inputs: ReadonlyArray<string>;
  readonly planned: ReadonlyArray<string>;
  readonly choices: ReadonlyArray<keyof typeof choiceMessages>;
  // Values of a choice that stays on without them, by its key (`valuesEnum`).
  readonly values: { readonly [K in keyof typeof choiceMessages]?: ReadonlyArray<string> };
  readonly builtIns: ReadonlyArray<(typeof BuiltInCode)["strict"]["Type"]>;
  readonly settings: ReadonlyArray<keyof typeof settingKeyMessages>;
  // A device's own (`DeviceW`), in its record and in an edit's patch.
  readonly preferences: ReadonlyArray<string>;
  // Fields of a record, by its tag.  An answer keeps one that is a list,
  // empty, since a client may need it to read the record at all.
  readonly fields: { readonly [tag in RefTag]?: ReadonlyArray<string> };
  // Fields of a ref's `where`, and of its edit's patch, by the ref's tag.
  readonly where: { readonly [tag in RefTag]?: ReadonlyArray<string> };
  readonly patch: { readonly [tag in RefTag]?: ReadonlyArray<string> };
  readonly groupBy: ReadonlyArray<string>;
  readonly sorts: ReadonlyArray<string>;
  // Refs a call may not remove.
  readonly removes: ReadonlyArray<RefTag>;
  readonly actions: ReadonlyArray<keyof typeof actions>;
  // Codes only it gives, such as a failure's, an output's or a skip's.  A
  // record made while the area was on may still name one, which a client
  // words as ever.
  readonly codes: ReadonlyArray<string>;
  // Single values of any other enum of the contract, by the enum's name.
  readonly enums: { readonly [name: string]: ReadonlyArray<string> };
  // Fields of an item of a removal, and of a write's report.
  readonly removal: ReadonlyArray<string>;
  readonly report: ReadonlyArray<string>;
}
/** The enum the values an area owns are named in, by their choice's key: `kind`, `Kind`; `container.images`, `ImagesContainer`. */
export const valuesEnum = (key: string) =>
  key
    .split(".")
    .reverse()
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
const nothing: Parts = {
  refs: [],
  inputs: [],
  planned: [],
  choices: [],
  values: {},
  builtIns: [],
  settings: [],
  preferences: [],
  fields: {},
  where: {},
  patch: {},
  groupBy: [],
  sorts: [],
  removes: [],
  actions: [],
  codes: [],
  enums: {},
  removal: [],
  report: [],
};

/**
 * What each area owns.  Results, their records and an item's state stay
 * outside the library: Downloads, Download again and "you have it" read them.
 */
export const areaParts: { readonly [S in Area]: Parts } = {
  library: {
    ...nothing,
    settings: ["library.look_in"],
    where: { item: ["shown", "chip", "newest"] },
    patch: { item: ["takeOut", "putBack", "getMissing"] },
    fields: { item: ["library", "parts"] },
    groupBy: ["levels", "shown", "chip"],
    actions: [
      "take_out",
      "put_back",
      "get_missing",
      "move_to_trash",
      "trash_listed",
      "trash_unknown_too",
    ],
    codes: ["asks_first", "trash_the_list", "get_missing_never_atomic"],
    removes: ["item"],
    removal: ["listed", "unknownToo"],
    report: ["trash"],
  },
  own_folders: {
    ...nothing,
    refs: ["own_folder", "found_file"],
    fields: { item: ["found"], passage: ["found"] },
    where: { item: ["inFolder"] },
    enums: { TranscriptSource: ["file"] },
    actions: ["sync_folder", "stop_sync", "forget_not_found", "read_again", "remove_folder"],
    codes: [
      "in_own_folder",
      "folder_never_atomic",
      "folder_listed",
      "folder_inside",
      "folder_holds",
      "folder_unreadable",
    ],
  },
  // A site's search link stays an add's link with it off: a list like any
  // other, which keeps as many as the load limit in a folder of its own
  // (the core's shipped.ts, `landsAlone`).  So does `not_a_link`, which
  // says what is wrong with words given as a link.
  search: {
    ...nothing,
    inputs: ["search"],
    planned: ["on", "searches"],
    preferences: ["searchOn", "namesOn"],
    actions: ["search"],
    codes: ["not_searchable", "check_match", "search_words", "search_words_at_most_characters"],
    enums: { MatchDoubt: ["other_words", "other_version", "other_length", "much_longer"] },
  },
  transcripts: {
    ...nothing,
    refs: ["passage"],
    sorts: ["relevance"],
    choices: ["extras.transcript", "extras.subtitleText"],
    values: { kind: ["transcript"] },
    fields: {
      // What only the search in them gives too, which there is none of without them.
      result: [
        "transcripts",
        "transcriptChecked",
        "transcriptGetting",
        "hits",
        "described",
        "description",
      ],
      item: ["said"],
      queue: ["gettingText"],
    },
    where: {
      result: ["transcript", "gettingText", "textMissing", "textIn"],
      item: ["textIn", "transcript"],
      task: ["transcript"],
    },
    patch: {
      result: ["transcript", "subtitles"],
      task: ["subtitles"],
      queue: ["gettingText"],
    },
    builtIns: ["transcript"],
    actions: ["get_transcript", "get_subtitles", "save_transcript", "stop_text", "text_again"],
    codes: [
      "transcript",
      "no_captions",
      "no_spoken_captions",
      "no_speech",
      "subtitle_too_large",
      "getting_text",
      "subtitles_incomplete",
    ],
    enums: {
      SubtitlesWhere: ["transcripts"],
      Feature: ["transcript"],
      TipId: ["transcript"],
    },
  },
  transcript_search: {
    ...nothing,
    fields: { result: ["hits", "described", "description"], item: ["said"] },
  },
  drop_extras: { ...nothing, actions: ["drop_extra"] },
  // No core makes one yet: the planner refuses them by this list, on or off
  // (`isBuilt`), so whoever builds one gives it a list of its own there.
  file_packing: {
    ...nothing,
    values: { "container.images": ["cbz"], "container.documents": ["pdf", "epub"] },
  },
  youtube_view: {
    ...nothing,
    refs: ["site_page", "site_page_row", "site_comment", "search_suggestions"],
    settings: ["related_videos"],
    where: { item: ["following"] },
    patch: { item: ["follow", "unfollow"] },
    actions: ["follow_channel", "unfollow_channel"],
  },
};

/**
 * The choices the contract knows and no core acts on yet: each one refuses them
 * (`not_built`), and no client lists them.  Whoever builds one takes it out.
 */
export const choicesNotBuilt: ReadonlyArray<keyof typeof choiceMessages> = [
  "files",
  "liveEnd",
  "seedLimit",
];

/** The areas a release build's core turns off. */
export const offInRelease: ReadonlyArray<Area> = [
  "library",
  "own_folders",
  "search",
  "drop_extras",
  "file_packing",
  "youtube_view",
];

/** Everything the areas `off` own, as sets. */
export interface OffParts {
  readonly areas: ReadonlySet<Area>;
  readonly refs: ReadonlySet<string>;
  readonly inputs: ReadonlySet<string>;
  readonly planned: ReadonlySet<string>;
  readonly choices: ReadonlySet<string>;
  readonly values: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly builtIns: ReadonlySet<string>; // their keys, `builtin.<code>`
  readonly settings: ReadonlySet<string>;
  readonly preferences: ReadonlySet<string>;
  readonly fields: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly where: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly patch: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly groupBy: ReadonlySet<string>;
  readonly sorts: ReadonlySet<string>;
  readonly removes: ReadonlySet<string>;
  readonly actions: ReadonlySet<string>;
  readonly codes: ReadonlySet<string>;
  readonly enums: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly removal: ReadonlyArray<string>;
  readonly report: ReadonlyArray<string>;
  readonly none: boolean;
}
export const partsOff = (off: ReadonlyArray<Area>): OffParts => {
  const ps = off.map((s) => areaParts[s]);
  const by = (pick: (p: Parts) => { readonly [tag: string]: ReadonlyArray<string> | undefined }) =>
    ps
      .flatMap((p) => Object.entries(pick(p)))
      .reduce(
        (all, [key, own]) => all.set(key, [...(all.get(key) ?? []), ...(own ?? [])]),
        new Map<string, ReadonlyArray<string>>(),
      );
  return {
    areas: new Set(off),
    refs: new Set(ps.flatMap((p) => p.refs)),
    inputs: new Set(ps.flatMap((p) => p.inputs)),
    planned: new Set(ps.flatMap((p) => p.planned)),
    choices: new Set(ps.flatMap((p) => p.choices)),
    values: by((p) => p.values),
    builtIns: new Set(ps.flatMap((p) => p.builtIns.map((code) => `${BUILT_IN_PREFIX}${code}`))),
    settings: new Set(ps.flatMap((p) => p.settings)),
    preferences: new Set(ps.flatMap((p) => p.preferences)),
    fields: by((p) => p.fields),
    where: by((p) => p.where),
    patch: by((p) => p.patch),
    groupBy: new Set(ps.flatMap((p) => p.groupBy)),
    sorts: new Set(ps.flatMap((p) => p.sorts)),
    removes: new Set(ps.flatMap((p) => p.removes)),
    actions: new Set(ps.flatMap((p) => p.actions)),
    codes: new Set(ps.flatMap((p) => p.codes)),
    enums: by((p) => p.enums),
    removal: ps.flatMap((p) => p.removal),
    report: ps.flatMap((p) => p.report),
    none: ps.length === 0,
  };
};

/** Nothing turned off, as in a dev or test core. */
export const nothingOff: OffParts = partsOff([]);

/** Whether an off area owns the choice `key`, or its value `v`. */
export const offChoice = (off: OffParts, key: string, v?: unknown): boolean =>
  off.choices.has(key) || (typeof v === "string" && off.values.get(key)?.includes(v) === true);

type Path = ReadonlyArray<string | number>;
type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The first place in a call's payload, or in an action's call, that names
 * something an off area owns: a ref of one, an input of an add, a setting's
 * ref, a device's preference, a field of
 * a `where` or of an edit's patch, a group key, a sort, a choice, a value of
 * one or a built-in profile.  Undefined when it names none.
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
    const owned =
      ref["_tag"] === "device" ? [...off.preferences] : off.patch.get(String(ref["_tag"]));
    const field = owned?.find((f) => patch[f] !== undefined);
    if (field !== undefined) return [...at, "patch", field];
  }
  const inputs = v["inputs"];
  if (Array.isArray(inputs)) {
    const i = inputs.findIndex((x) => isObj(x) && off.inputs.has(String(x["_tag"])));
    if (i >= 0) return [...at, "inputs", i];
  }
  // An item of a removal names its ref with no patch.
  const batch = v["batch"];
  if (Array.isArray(batch)) {
    const i = batch.findIndex(
      (x) =>
        isObj(x) &&
        isObj(x["ref"]) &&
        x["patch"] === undefined &&
        off.removes.has(String(x["ref"]["_tag"])),
    );
    if (i >= 0) return [...at, "batch", i, "ref"];
  }
  if (v["of"] !== undefined && off.sorts.has(String(v["sort"]))) return [...at, "sort"];
  const groupBy = v["groupBy"];
  if (Array.isArray(groupBy)) {
    const i = groupBy.findIndex((g) => off.groupBy.has(String(g)));
    if (i >= 0) return [...at, "groupBy", i];
  }
  for (const [k, x] of Object.entries(v)) {
    // A set of values, as a filter takes, names each of them.
    const named = (Array.isArray(x) ? x : [x]).some(
      (y) => offChoice(off, k, y) || (typeof y === "string" && off.builtIns.has(y)),
    );
    if (named) return [...at, k];
    const found = offIn(x, off, [...at, k]);
    if (found !== undefined) return found;
  }
  return undefined;
};

/**
 * `p`, a call's payload, asking for no field an area of `off` owns: a record
 * cut to fields leaves out one its core doesn't know, so it is as if this one
 * didn't, and the core never works it out.
 */
export const askedOn = (p: unknown, off: OffParts): unknown => {
  if (!isObj(p) || !Array.isArray(p["fields"])) return p;
  const of = isObj(p["of"]) ? p["of"] : p["ref"];
  const owned = isObj(of) ? off.fields.get(String(of["_tag"])) : undefined;
  return owned === undefined
    ? p
    : { ...p, fields: p["fields"].filter((f) => !owned.includes(String(f).split(".")[0]!)) };
};

// An action: a code and one call.
const isAction = (v: unknown): v is Obj =>
  isObj(v) && typeof v["code"] === "string" && isObj(v["call"]);
const offAction = (v: unknown, off: OffParts) =>
  isAction(v) && (off.actions.has(String(v["code"])) || offIn(v["call"], off) !== undefined);
// A row that names one choice, and its value where it has one, such as what
// a profile sets over the defaults.
const offRow = (v: unknown, off: OffParts) =>
  isObj(v) && typeof v["choice"] === "string" && offChoice(off, v["choice"], v["value"]);

/**
 * `v`, an answer or an event, as the core sends it with `off` turned off:
 * without the actions of an off area, or whose call names what one owns,
 * wherever one is, in a list or alone, and without a choice one owns, or
 * one that holds a value it owns, wherever a record names it, in a row of
 * its own too, and without
 * the record's fields and a device's preferences one owns.  `within`:
 * the key `v` is under, since only a layer's `choices` hold bare values.
 */
export const withoutOff = (v: unknown, off: OffParts, within?: string): unknown => {
  if (off.none) return v;
  if (Array.isArray(v))
    return v.filter((x) => !offAction(x, off) && !offRow(x, off)).map((x) => withoutOff(x, off));
  // The schema record is served without them already (`served`).
  if (!isObj(v) || v["_tag"] === "schema") return v;
  const out: { [k: string]: unknown } = {};
  const fields = off.fields.get(String(v["_tag"])) ?? [];
  for (const [k, x] of Object.entries(v))
    if (fields.includes(k)) {
      if (Array.isArray(x)) out[k] = [];
    } else if (
      !off.preferences.has(k) &&
      !offChoice(off, k, isObj(x) ? x["value"] : within === "choices" ? x : undefined) &&
      !offAction(x, off)
    )
      out[k] = withoutOff(x, off, k);
  return out;
};

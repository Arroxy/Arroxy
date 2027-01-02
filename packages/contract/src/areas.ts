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
import { torrentSettings } from "./torrents.ts";
import type { BuiltInCode, choiceMessages, settingKeyMessages } from "./values.ts";

const areaMessages = {
  library:
    "The media library: browsing results by their library type's levels, and the folders Arroxy looks in for moved files",
  own_folders:
    "Folders of the person's own: their video and music files in the Library, beside what Arroxy downloaded",
  found_files:
    "Files of the person's own, in a folder of theirs or opened by themselves (off once nothing gives any)",
  reading: "Playing a file from the disk with its transcript beside it, and saving to notes",
  opened_files: "Files of the person's own opened by themselves, in no folder Arroxy looks in",
  speech: "Transcripts Arroxy makes from the sound",
  translate: "Translating transcripts",
  ask: "Summaries, questions and explanations about a video, answered by an AI the person has",
  ai_sources: "Where an AI's answers come from (off once nothing asks it)",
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
  torrents: "Downloading and sharing torrents",
};
export const Area = enumOf("Area", areaMessages);
export type Area = keyof typeof areaMessages;

type RefTag = keyof typeof recordTypes;
/** What one area owns, as the contract names it. */
export interface Parts {
  // `found_file` and `beside_file` are no records: only a write names one.
  readonly refs: ReadonlyArray<RefTag | "found_file" | "beside_file">;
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
  readonly patch: { readonly [tag in RefTag | "found_file"]?: ReadonlyArray<string> };
  // Fields of what an edit's intent takes, by the intent, whatever it edits.
  readonly forms: { readonly [intent: string]: ReadonlyArray<string> };
  readonly groupBy: ReadonlyArray<string>;
  readonly sorts: ReadonlyArray<string>;
  // Refs a call may not remove.
  readonly removes: ReadonlyArray<RefTag | "found_file">;
  readonly actions: ReadonlyArray<keyof typeof actions>;
  // Codes only it gives, such as a failure's, an output's or a skip's.  A
  // record made while the area was on may still name one, which a client
  // words as ever.
  readonly codes: ReadonlyArray<string>;
  // Single values of any other enum of the contract, by the enum's name.
  readonly enums: { readonly [name: string]: ReadonlyArray<string> };
  // Fields of a set's page, of an item of a removal, and of a write's report.
  readonly page: ReadonlyArray<string>;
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
  forms: {},
  groupBy: [],
  sorts: [],
  removes: [],
  actions: [],
  codes: [],
  enums: {},
  page: [],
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
    refs: ["own_folder", "beside_file"],
    fields: { item: ["beside"] },
    where: { item: ["inFolder"] },
    enums: { Feature: ["own_folder", "course"], TipId: ["own_folder", "course"] },
    report: ["document"],
    actions: [
      "sync_folder",
      "stop_sync",
      "forget_not_found",
      "read_again",
      "remove_folder",
      "make_course",
      "not_a_course",
    ],
    codes: [
      "in_own_folder",
      "persons_files",
      "folder_never_atomic",
      "folder_listed",
      "folder_inside",
      "folder_holds",
      "folder_unreadable",
      "folder_of_arroxys",
    ],
  },
  found_files: {
    ...nothing,
    refs: ["found_file"],
    fields: { item: ["found"], passage: ["found"] },
    where: { item: ["fileFrom"] },
    enums: { TranscriptSource: ["file"] },
  },
  reading: {
    ...nothing,
    settings: ["notes_folder", "play_in"],
    sorts: ["listed", "read"],
    fields: {
      item: ["number", "read", "played", "progress", "goOn", "notes"],
      passage: ["lines"],
    },
    where: { item: ["found", "read", "list", "goOn"], passage: ["lines"] },
    patch: {
      item: ["played", "openNote"],
      result: ["saveNote", "play", "leftAt", "read", "goOn"],
      found_file: ["saveNote", "play", "leftAt", "read", "goOn"],
    },
    enums: { DeviceOpened: ["go_on"], Feature: ["note"], TipId: ["note"] },
    report: ["leftAt"],
    actions: ["save_note", "open_note", "play_file"],
    codes: [
      "note_saved",
      "note_not_saved",
      "note_at_most_characters",
      "person_only",
      "texts_never_atomic",
    ],
  },
  opened_files: {
    ...nothing,
    where: { item: ["opened"] },
    patch: { found_file: ["path"] },
    removes: ["found_file"],
    actions: ["take_out_file"],
    codes: ["not_playable_file"],
  },
  speech: {
    ...nothing,
    refs: ["text_model"],
    fields: { item: ["makingText"], result: ["makingText"], queue: ["makingText"] },
    where: { item: ["makingText", "textUnwritten"] },
    patch: {
      task: ["makeText"],
      item: ["makeText", "makingText"],
      result: ["makeText", "removeText"],
      found_file: ["makeText", "removeText"],
      queue: ["makingText"],
    },
    enums: {
      TranscriptSource: ["speech"],
      SleepWaitsFor: ["texts"],
      SlotNeed: ["language", "textsOk"],
    },
    page: ["makingText"],
    report: ["forgets"],
    actions: [
      "make_text",
      "text_from_sound",
      "say_language",
      "stop_making_text",
      "make_texts_again",
      "dismiss_unwritten",
      "remove_text",
      "get_model",
      "stop_model",
      "remove_model",
    ],
    codes: ["texts_unconfirmed", "no_text_from", "not_made_here"],
  },
  translate: {
    ...nothing,
    settings: ["translator"],
    where: { passage: ["under"] },
    patch: {
      task: ["translate"],
      item: ["translate"],
      result: ["translate"],
      found_file: ["translate"],
    },
    forms: { saveNote: ["under"], transcript: ["under"] },
    enums: { TranscriptSource: ["translated"] },
    actions: ["translate_text"],
  },
  ask: {
    ...nothing,
    refs: ["ai_chat", "ai_answer"],
    settings: ["answers_model", "answer_length", "ready_questions"],
    forms: { saveNote: ["answer"] },
    actions: ["stop_answer", "ask_again", "new_chat"],
    codes: ["no_ai", "answer_underway", "ask_unconfirmed"],
  },
  ai_sources: {
    ...nothing,
    refs: ["ai_service"],
    settings: ["your_languages"],
    actions: [
      "check_service",
      "sign_in_service",
      "stop_signing_in",
      "switch_account",
      "sign_out_service",
      "add_account",
      "remove_service",
    ],
    codes: [
      "language_unset",
      "not_a_language",
      "signs_out_everywhere",
      "sign_in_stays",
      "switches_everywhere",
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
      item: ["said", "begins", "hasTranscript"],
      queue: ["gettingText"],
    },
    where: {
      result: ["transcript", "gettingText", "textMissing", "textIn"],
      item: ["textIn", "transcript", "transcriptWithin"],
      task: ["transcript"],
    },
    patch: {
      result: ["transcript", "subtitles"],
      task: ["subtitles"],
      queue: ["gettingText"],
    },
    groupBy: ["transcriptWithin"],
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
    enums: { Feature: ["said"], TipId: ["said"] },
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
  // `incoming_port` and `slots.upload` were served before it, and stay served
  // with it off, as not built (the core's settings.ts, `notBuiltSettings`).
  torrents: {
    ...nothing,
    settings: Object.keys(torrentSettings) as ReadonlyArray<keyof typeof torrentSettings>,
    refs: ["torrent", "torrent_category"],
    removes: ["torrent", "torrent_category"],
    removal: ["files"],
    actions: [
      "stop_sharing",
      "share_again",
      "check_files",
      "ask_for_peers",
      "mend_torrent",
      "move_files",
      "save_torrent_file",
      "leave_in_place",
      "remove_torrent",
      "trash_torrent",
      "delete_torrent",
      "remove_category",
    ],
    codes: [
      "torrent_way_unconfirmed",
      "sharing_unconfirmed",
      "sharing_ends",
      "torrents_move",
      "torrents_running",
      "no_torrent",
      "category_name_taken",
      "torrent",
      "torrent_later",
      "torrent_not_fetched",
      "torrent_terms",
    ],
    enums: {
      SleepWaitsFor: ["torrents"],
      SidebarScreen: ["torrents"],
      SidebarHideable: ["torrents"],
    },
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

/**
 * The areas a release build's core turns off.  This list alone turns one on:
 * taken off it, an area is served, its locks go (`comesLater`), and the
 * database gets the tables it keeps (the core's db.ts, `migrations`).
 */
export const offInRelease: ReadonlyArray<Area> = [
  "opened_files",
  "speech",
  "translate",
  "ask",
  "search",
  "drop_extras",
  "file_packing",
  "youtube_view",
  "torrents",
];

/**
 * The areas a person is told of while they are off: the window shows what they
 * add in its place, locked (`ComingHere`), and a call or a command that names
 * any of it is answered `comes_later`, where another off area's is `not_built`,
 * as one nobody has heard of.
 */
export const comesLater: ReadonlyArray<Area> = [
  "opened_files",
  "speech",
  "translate",
  "ask",
  "ai_sources",
];

// What follows from the areas turned off, so that nobody lists it, in an order in
// which each rests on those before: a text Arroxy makes is a transcript, and a
// translation and an answer are made from texts; what several areas share goes
// with the last of them.
const follows: ReadonlyArray<readonly [Area, (off: ReadonlySet<Area>) => boolean]> = [
  ["reading", (off) => off.has("transcripts")],
  ["opened_files", (off) => off.has("reading")],
  ["speech", (off) => off.has("reading")],
  ["translate", (off) => off.has("speech")],
  ["ask", (off) => off.has("speech")],
  ["found_files", (off) => off.has("own_folders") && off.has("opened_files")],
  ["ai_sources", (off) => off.has("translate") && off.has("ask")],
];
/** The areas that are off where `off` are turned off: those, and what follows from them. */
export const areasOff = (off: ReadonlyArray<Area>): ReadonlyArray<Area> => {
  const all = new Set(off);
  for (const [area, goes] of follows) if (goes(all)) all.add(area);
  return [...all];
};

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
  readonly forms: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly groupBy: ReadonlySet<string>;
  readonly sorts: ReadonlySet<string>;
  readonly removes: ReadonlySet<string>;
  readonly actions: ReadonlySet<string>;
  readonly codes: ReadonlySet<string>;
  readonly enums: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly page: ReadonlyArray<string>;
  readonly removal: ReadonlyArray<string>;
  readonly report: ReadonlyArray<string>;
  readonly none: boolean;
}
export const partsOff = (off: ReadonlyArray<Area>): OffParts => partsOnly(areasOff(off));
// Without what follows from them.
const partsOnly = (off: ReadonlyArray<Area>): OffParts => {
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
    forms: by((p) => p.forms),
    groupBy: new Set(ps.flatMap((p) => p.groupBy)),
    sorts: new Set(ps.flatMap((p) => p.sorts)),
    removes: new Set(ps.flatMap((p) => p.removes)),
    actions: new Set(ps.flatMap((p) => p.actions)),
    codes: new Set(ps.flatMap((p) => p.codes)),
    enums: by((p) => p.enums),
    page: ps.flatMap((p) => p.page),
    removal: ps.flatMap((p) => p.removal),
    report: ps.flatMap((p) => p.report),
    none: ps.length === 0,
  };
};

/** Of the areas `off`, those a person is told come later. */
export const laterOff = (off: ReadonlyArray<Area>): OffParts =>
  partsOnly(areasOff(off).filter((a) => comesLater.includes(a)));

/** Nothing turned off, as in a dev or test core. */
export const nothingOff: OffParts = partsOff([]);

/** Whether an off area owns the choice `key`, or its value `v`. */
export const offChoice = (off: OffParts, key: string, v?: unknown): boolean =>
  off.choices.has(key) || (typeof v === "string" && off.values.get(key)?.includes(v) === true);

type Path = ReadonlyArray<string | number>;
type Obj = { readonly [k: string]: unknown };
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// Where a call names one of a result's transcripts (`WhichTranscript`): a source
// under any other key is another thing's, such as a sign-in's.
const whichKeys: ReadonlySet<string> = new Set(["transcript", "which", "whole", "removeText"]);
// The place in `x`, the value at `k`, of a single value of an enum that an off
// area owns: a transcript's source, given alone too, as a wrongly shaped
// call may, what a device's person opened, or an entry of its sidebar.
const offValueIn = (off: OffParts, k: string, x: unknown): Path | undefined => {
  const owned = (name: string, v: unknown) =>
    typeof v === "string" && off.enums.get(name)?.includes(v) === true;
  if (k === "opened") return owned("DeviceOpened", x) ? [] : undefined;
  if (k === "sidebarOrder" || k === "sidebarHidden") {
    const i = Array.isArray(x) ? x.findIndex((id) => owned("SidebarHideable", id)) : -1;
    return i < 0 ? undefined : [i];
  }
  if (!whichKeys.has(k)) return undefined;
  if (isObj(x)) return owned("TranscriptSource", x["source"]) ? ["source"] : undefined;
  return owned("TranscriptSource", x) ? [] : undefined;
};

/**
 * The first place in a call's payload, or in an action's call, that names
 * something an off area owns: a ref of one, an input of an add, a setting's
 * ref, a device's preference, a field of
 * a `where` or of an edit's patch, a group key, a sort, a choice, a value of
 * one, a transcript's source or a built-in profile.  Undefined when it names
 * none.  `v` may be of any shape: a call the contract refuses is read too.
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
    for (const [intent, owns] of off.forms) {
      const asks = patch[intent];
      const form = isObj(asks) ? owns.find((f) => asks[f] !== undefined) : undefined;
      if (form !== undefined) return [...at, "patch", intent, form];
    }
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
    const value = offValueIn(off, k, x);
    if (value !== undefined) return [...at, k, ...value];
    const found = offIn(x, off, [...at, k]);
    if (found !== undefined) return found;
  }
  return undefined;
};

/** `allowed`, the values a wrong one's refusal names, without what an area of `off` owns. */
export const allowedOn = (allowed: ReadonlyArray<unknown>, off: OffParts): ReadonlyArray<unknown> =>
  allowed.filter(
    (v) =>
      typeof v !== "string" ||
      !(
        off.refs.has(v) ||
        off.settings.has(v) ||
        off.choices.has(v) ||
        off.builtIns.has(v) ||
        off.sorts.has(v) ||
        ["TranscriptSource", "SidebarHideable"].some((e) => off.enums.get(e)?.includes(v) === true)
      ),
  );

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

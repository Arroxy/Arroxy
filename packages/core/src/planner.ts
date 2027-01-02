// Planner: pure, what the user wants met with what is known.  `resolve`
// reports each choice's value, layer, source and first reader, and what a
// question asks (ARCHITECTURE.md, Questions): each asked choice with its
// preselection, options and what declining it writes.  `forEntry` gives
// the layers an entry's task reads; `changes`, the change list every
// profile action carries; `strip`, a layer's values with exact formats
// turned into the rules they give.
//
// `resolve` merges the layers per key, the library type first
// (ARCHITECTURE.md, Choices, profiles and settings, "Each of six layers";
// ARCHITECTURE.md, Library types), over each type's shipped values
// (shipped.ts); works out the concrete kind an item's parts make, the
// parts that kind takes, sound tracks included, and the formats that cover
// them under the quality rule (ranking.ts); works out the task's outputs
// and the steps that get their files, the extras' included, and what the
// pass embeds.  `judge` judges what arrived against the picks.  For lists
// (ARCHITECTURE.md, Lists) it judges each listed row (`screen`,
// `stopsWalk`), says which filters a walk asks the site for
// (`siteFilters`), how many entries of one list an add keeps (`budgetOf`)
// and a list's library type (`listType`).
//
// It hides merging layers, which choices `ask` and `"*": "ask"` ask, the
// library type's pick, each type's shipped values and sample offer, format
// ranking, the filter vocabulary and rendering name templates.  No I/O and
// no OS reads: the home folders, the add's language and what the site
// rules say come in `known`.

import {
  areaParts,
  choicesNotBuilt,
  nothingOff,
  offChoice,
  type OffParts,
} from "@arroxy/contract/areas";
import type { FilterMiss } from "@arroxy/contract/codes";
import { choiceFields, choiceOptions, profileHolds, takesNone } from "@arroxy/contract/choices";
import type { In } from "@arroxy/contract/codec";
import {
  choiceMessages,
  type FileName,
  isNamesKey,
  Kind,
  type NameFieldName,
  nameLevels,
  optionMessages,
  parseTemplate,
} from "@arroxy/contract/values";
import { subtitleOfPartId } from "@arroxy/engine/downloader";
import { type NamedFile, savedEnding, stemOfFile } from "@arroxy/engine/files";
import { languageKey, takesLanguage } from "@arroxy/engine/media";
import type { Container } from "@arroxy/engine/processor";
import {
  bytesOf,
  counted,
  type Catalog,
  type Filter,
  type Format,
  type Offer,
  type Part,
  type PartKind,
  type Pick,
  type Range,
  type VideoCodec,
} from "@arroxy/engine/values";
import { kindActs, madeKinds, moving, partKindsOf, timed } from "./kindUses.ts";
import {
  audioContainers,
  autoAudio,
  containerFor,
  encodesSound,
  fits,
  holdsLoudnessTags,
  holdsOneSound,
  mp4First,
  soundCodecFor,
  type VideoContainer,
} from "./containers.ts";
import { filledChapters, mapSpan } from "./media-cuts.ts";
import { artistLine, named } from "./media-text.ts";
import { codecLabels, nameAs, type Segment, typedName } from "./names.ts";
import {
  bestOf,
  closest,
  cover,
  orderOf,
  overCap,
  type PartWhy,
  type RankReason,
  type Rule,
  pictureSize,
} from "./ranking.ts";
import {
  chapterTracksOf,
  folderAt,
  type Homes,
  isLibraryType,
  type LibraryType,
  type Level as NameLevel,
  levelsOf as typeLevels,
  listFilesOf,
  kindValuesOf,
  landsAlone,
  shippedFor,
} from "./shipped.ts";

export type { PartWhy, RankReason, Rule } from "./ranking.ts";
export type { Homes, LibraryType } from "./shipped.ts";
export { libraryTypes, sampleItem, sampleOffer } from "./shipped.ts";

type Obj = { readonly [key: string]: unknown };
type ChoiceKey = keyof typeof choiceMessages;
type KindValue = In<typeof Kind>;
type Some<T, K extends keyof T> = { readonly [P in K]?: T[P] };

// The layers one task reads (ARCHITECTURE.md, Choices, profiles and
// settings, "Each of six layers"), but the shipped values, which are the
// planner's own.  `types` holds the user's defaults for every library type,
// of which the planner takes the resolved type's; `list`, for an entry's
// task, the own layer of each list task above it, outermost first, each
// named by its task.  `profile.builtIn` names the keys whose value is a
// built-in profile's own rather than the user's change to it;
// `profile.builtInValues` holds the built-in's own value under each key the
// user changed, which is what unsetting that change gives (`beneath`);
// `started` holds the values a started step read, which stay on top, and
// `startedSources` the source a started value recorded with it, where the
// layers it came from no longer give it.  `inherit`, `ask` and `accepted`
// in a layer set nothing: the layers below give the value.  `ask` and
// `"*": "ask"` make the choice asked (see `resolve`).
export interface Layers {
  readonly profile?: {
    readonly values: Obj;
    readonly builtIn: ReadonlySet<string>;
    readonly builtInValues?: Obj;
  };
  readonly defaults?: Obj;
  readonly types: { readonly [libraryType: string]: Obj };
  readonly add?: Obj;
  readonly list?: ReadonlyArray<{ readonly task: string; readonly values: Obj }>;
  readonly task?: Obj;
  readonly started?: Obj;
  readonly startedSources?: { readonly [key: string]: Source };
  // They are a list's entry's (`forEntry`), so `filter.language` judges the
  // item: it says which of a list's entries are wanted, and a person who adds
  // one video by itself wants that one.  False for an entry taken as one added
  // by itself is (lists.ts, `takenAlone`).
  readonly ofList?: boolean;
}

// What the planner knows beyond the layers and the offer.
export interface Known {
  // Someone asks for subtitles by itself, so with no word of a layer they come,
  // as files.
  readonly wantsSubtitles?: true;
  readonly homes: Homes;
  // The core user's home folder, which `~/` names.
  readonly home: string;
  // What this core's off areas own (areas.ts): a layer that sets a choice or
  // a value of theirs gives nothing for it, shipped values included, and no
  // kind of theirs is among those an item can give.
  readonly off: OffParts;
  readonly language?: string; // the add's resolved language, BCP 47, for `soundTracks: auto`
  readonly siteType?: string; // the library type the site rules give the link (`recognize`)
  // The library type picked before for this top-level task, which Tasks
  // stores and which beats a fresh pick, so a restart changes it only where
  // the link then leads to the other of its video and its list.
  readonly picked?: string;
  // The item's key, which names read as `{site}` and `{id}`, the id as
  // `named` when its site shows it otherwise (Sites' `namedId`).
  readonly item?: { readonly site: string; readonly id: string; readonly named?: string };
  // SponsorBlock covers the item's site (Sites' `sponsorBlockCovers`).
  // Absent, as for a profile's or the defaults' draft, which reach every
  // site: it may, so its choices act.
  readonly sponsorBlock?: boolean;
  // What `recognize` says the link names.  Item or list acts only on a link
  // naming both; absent, the planner can't tell and keeps it.
  readonly names?: "item" | "list" | "both";
  // `names` is the core's reading until the look-up, as of a link no site's
  // rules know.
  readonly guessed?: true;
  // An entry's task: the lists on its origin, outermost first, which its
  // names read (`NamesOf`).  Absent or empty for a task added directly.
  readonly origin?: ReadonlyArray<OriginList>;
  // A download brought over from old Arroxy, whose video downloads saved
  // what a link had and never asked: set to video, it takes a link that has
  // one other kind alone as served.
  readonly brought?: boolean;
  // A video its profile asks for is taken without its sound where the item
  // has none: its link got that profile by a line, and the person gave links
  // with pictures alone a line too (link-profiles.ts), so none of it asks.
  readonly silent?: boolean;
  // An action's task: a kind it didn't set itself gives way to what the file
  // it acts on holds, and its file is the stem of the file it acts on as it is
  // now, in the folder that file is in, so the copy lands beside it whatever
  // the library type's levels say.  `set`: the folder and library type the
  // core wrote in the add's own layer from its source, which a choice still
  // holding that value gives as `beside_source`.
  readonly beside?: {
    readonly stem: string;
    readonly set?: { readonly folder?: string; readonly libraryType?: string };
  };
  // An action's task that makes a new file, such as a trim's, which a typed
  // name may name; absent, the file itself is remade under the name it has.
  readonly copies?: true;
  // The task takes a list, whatever offer it is resolved over.
  readonly list?: true;
  // The item's download began, or its file is here: its size no longer
  // judges it, whatever a new look-up or an older core's plan says it comes to.
  readonly begun?: true;
  // The codecs a graphics card on this computer converts to (Media's
  // `cards`); absent, nobody knows yet.
  readonly cards?: ReadonlyArray<string>;
}

// One list on an entry's origin, as names read it: what Library keeps of
// the list and the entry's numbers in it.
export interface OriginList {
  readonly list: { readonly site: string; readonly id: string };
  readonly kind: string;
  readonly newestFirst: boolean;
  readonly title?: string;
  readonly catalog?: Catalog;
  readonly numbers: {
    readonly place?: number;
    readonly date?: { readonly day: string; readonly count?: number };
  };
}

export type LayerCode =
  | "shipped"
  | "defaults"
  | "type_defaults"
  | "profile"
  | "add"
  | "list"
  | "task"
  | "started";
// Set: a user layer; built_in: a built-in profile's own value; automatic:
// Arroxy's (ARCHITECTURE.md, Choices, profiles and settings, "Each of six
// layers").
export type Source = "set" | "built_in" | "automatic";
// `listTask`: on the `list` layer, the list's task whose own layer it is.
export interface Resolved<A> {
  readonly value: A;
  readonly layer: LayerCode;
  readonly listTask?: string;
  readonly source: Source;
  // The layer holds `none`: the choice off, `value` undefined.
  readonly none?: true;
}
export type Reason =
  | {
      readonly code: "layer" | "subtitle_languages";
      readonly params: { readonly layer: LayerCode };
    }
  | { readonly code: "library_type"; readonly params: { readonly libraryType: string } }
  | { readonly code: "planner_pick" | "built_in" | "not_built" | "beside_source" };

// ---- Which step first reads each choice; Tasks' editability works from it.
// The probe also reads the kind, but an edit to it while the probe runs
// changes now, so `begin` is its first reader.  An extra's choices are
// first read by its own step (`subtitles`, `thumbnail`, `segments`); `own`
// is an extra Media writes from what the task already has (the
// description, NFO) or one not built yet.  `screen` is a list task's walk,
// which reads the entry filters, how many, which entries and the order
// when it starts, so they hold while it runs and apply at Retry, unless
// its question asks which entries: then from that question's answer, the
// open page deciding nothing (tasks.ts, `fixScreen`).  `tabs` is no step
// of its own: the screen judges a list's tab entries by the tab filter,
// which the site never sees, but Tasks fixes it at the walk's first probe,
// whatever its question asks, since a channel's tabs are decided before
// its question.  On an item's task nothing reads either.  A listing takes
// the site filters (`siteFilters`) without being their reader: the screen
// is, and a list is listed again whenever they change (lists.ts, `relist`).
export type Reader =
  | "probe"
  | "begin"
  | "screen"
  | "tabs"
  | "fetch"
  | "subtitles"
  | "thumbnail"
  | "segments"
  | "lyrics"
  | "own"
  | "pass"
  | "deliver"
  | "seed";
// The readers whose values a list's walk fixes as its probe runs, the only
// ones a task records before a step past its probe starts: a task whose
// started values name no other has started none.
export const walkReaders: ReadonlySet<Reader> = new Set<Reader>(["screen", "tabs"]);
// Every level's name is read where the files are delivered.
const namesReaders = Object.fromEntries(nameLevels.map((l) => [`names.${l}`, "deliver"])) as {
  readonly [L in (typeof nameLevels)[number] as `names.${L}`]: "deliver";
};
export const firstReaders = {
  itemOrList: "probe",
  "filter.tab": "tabs",
  libraryType: "begin",
  kind: "begin",
  files: "begin",
  folder: "begin",
  duplicates: "begin",
  "filter.media": "begin",
  "filter.size": "begin",
  "filter.language": "begin",
  entries: "screen",
  howMany: "screen",
  order: "screen",
  "filter.position": "screen",
  "filter.title": "screen",
  "filter.duration": "screen",
  "filter.date": "screen",
  "filter.views": "screen",
  "filter.live": "screen",
  "quality.height": "fetch",
  "quality.frameRate": "fetch",
  "quality.hdr": "fetch",
  "quality.codec": "fetch",
  // The pass converts, and nothing the fetch picks depends on it, so Keep
  // it unconverted still changes it after a download.
  "convert.missing": "pass",
  "convert.quality": "pass",
  "convert.speed": "pass",
  "quality.sound": "fetch",
  "quality.channels": "fetch",
  "quality.aiUpscaled": "fetch",
  "quality.formats": "fetch",
  "container.video": "fetch",
  "container.audio": "fetch",
  "container.images": "fetch",
  "container.documents": "fetch",
  soundTracks: "fetch",
  audioBitrate: "fetch",
  "section.range": "fetch",
  cut: "pass",
  liveEnd: "fetch",
  "extras.subtitles": "subtitles",
  "extras.thumbnail": "thumbnail",
  "extras.description": "own",
  "extras.nfo": "own",
  "extras.lyrics": "lyrics",
  "extras.transcript": "own",
  "extras.subtitleText": "subtitles",
  "extras.listFiles": "own",
  "extras.playlist": "own",
  "subtitles.languages": "subtitles",
  "subtitles.sources": "subtitles",
  "subtitles.format": "subtitles",
  "subtitles.place": "subtitles",
  "subtitles.tracks": "subtitles",
  "sponsorBlock.mode": "segments",
  "sponsorBlock.categories": "segments",
  "embed.subtitles": "pass",
  "embed.showSubtitles": "pass",
  "embed.chapters": "pass",
  "embed.tags": "pass",
  "embed.cover": "pass",
  "cover.shape": "pass",
  loudness: "pass",
  "split.chapters": "pass",
  "split.keepWhole": "pass",
  ...namesReaders,
  fileName: "deliver",
  seedLimit: "seed",
} as const satisfies { readonly [K in ChoiceKey]: Reader };
export const readerOf = (key: string): Reader | undefined =>
  Object.hasOwn(firstReaders, key) ? firstReaders[key as ChoiceKey] : undefined;

// The choices this core acts on, less the values it doesn't act on yet;
// every other known key or value resolves `not_built` with no value, an
// edit skips it, and the front refuses it in an add.  Some files of an
// item, `.cbz`, PDF and EPUB and the rest come with later slices.
export const builtChoices: ReadonlySet<string> = new Set(
  Object.keys(firstReaders).filter((k) => !choicesNotBuilt.some((x) => x === k)),
);
const notBuiltValues: { readonly [key: string]: ReadonlyArray<unknown> } =
  areaParts.file_packing.values;
// `ask` and `accepted` are values of every choice this core acts on.
export const isBuilt = (choice: string, value?: unknown) =>
  builtChoices.has(choice) && notBuiltValues[choice]?.includes(value) !== true;

// What every choice about subtitles comes to: `off`, or their languages.
// `tracks`: exact tracks stand in for the languages.  `layer`: the first,
// from the download down, that says whether subtitles come or in which
// languages; `shipped` where none does.
export interface SubtitlesGot {
  readonly value: unknown;
  readonly tracks?: true;
  readonly layer: LayerCode;
  readonly listTask?: string;
  readonly source: Source;
}
// Whether subtitles that come go into files, inside the video, both or only in
// Transcripts, as the switches and the languages named say together.  `layer`: the first that
// sets a switch, `shipped` where none does.
export interface SubtitlesPlaced {
  readonly value: "files" | "inside" | "both" | "transcripts";
  readonly layer: LayerCode;
  readonly listTask?: string;
  readonly source: Source;
}

// One resolved choice, as `plan` and `get` report it.  `value` is absent
// when this core doesn't act on the choice yet (`not_built`).  `beneath` is
// what the next layer down gives, for a value a layer above the shipped
// values sets; `pending`, that the value waits on Arroxy looking the link up
// to pick the library type.
export interface Choice {
  readonly value?: unknown;
  readonly layer: LayerCode;
  readonly listTask?: string; // on the `list` layer: whose
  readonly source: Source;
  readonly reason: Reason;
  readonly step: Reader;
  readonly pending?: true;
  // The highest layer naming it holds `none`: no value, whatever the
  // layers below give (`beneath`, what unsetting it gives).
  readonly none?: true;
  // On `subtitles.languages` alone: what the subtitles come to.
  readonly subtitles?: SubtitlesGot & {
    readonly beneath?: SubtitlesGot;
    readonly where?: SubtitlesPlaced & { readonly beneath?: SubtitlesPlaced };
  };
  readonly beneath?: Resolved<unknown>;
  // A question asks it; the value, layer and source above are then its
  // preselection.  `layer`: the one that set `ask` or `"*": "ask"`; `why`,
  // its reason, as the prompt says it; `own`: the highest layer naming the
  // choice names `ask` (Ask every time), rather than Interactive covering
  // it.  `own` is the core's alone: a served choice never carries it.
  readonly asked?: {
    readonly layer: LayerCode;
    readonly listTask?: string;
    readonly why: Reason;
    readonly own?: true;
  };
}

// ---- Questions (ARCHITECTURE.md, Questions).

// What a list's walk reads, which a list's own question asks, never an
// item's: the entry filters on items and nested lists, the position, how
// many, which entries and the order.
export const walkKeys: ReadonlySet<string> = new Set([
  "filter.title",
  "filter.duration",
  "filter.date",
  "filter.views",
  "filter.live",
  "filter.position",
  "filter.tab",
  "howMany",
  "entries",
  "order",
]);
// The choices that only pick among what a site serves, so on a file already
// downloaded they change nothing and its action's plan leaves them out.
// `quality.codec` isn't one: Convert makes a file in it.
const servedPicks: ReadonlySet<string> = new Set([
  "quality.height",
  "quality.frameRate",
  "quality.hdr",
  "quality.sound",
  "quality.channels",
  "quality.aiUpscaled",
  "quality.formats",
] satisfies ReadonlyArray<ChoiceKey>);
// What `"*": "ask"` leaves unasked: the standing setup (the library type
// and duplicates), item or list, the entry filters and what a list's walk
// reads (`walkKeys`).  Each is asked when set to `ask` itself.
const notInteractive = (key: string) =>
  key === "libraryType" ||
  key === "duplicates" ||
  key === "itemOrList" ||
  walkKeys.has(key) ||
  key.startsWith("filter.");
// Whether an asked choice acts on every item whatever its offer, so its
// question is certain before the probe: the kind, the folder, the library
// type, duplicates and the names.
export const actsOnEveryItem = (key: string) =>
  key === "kind" ||
  key === "folder" ||
  key === "libraryType" ||
  key === "duplicates" ||
  isNamesKey(key);
// The lists on an entry's origin that its names, folder and playlist read:
// all but those whose entries land alone (shipped.ts, `listKinds`).
const originOf = (known: Known): ReadonlyArray<OriginList> =>
  (known.origin ?? []).filter((o) => !landsAlone(o.kind));
// Whether there is a list's folder to name, so `names.list` asks: the item is
// a list or an entry of one, or, before its look-up, its link may name one and
// isn't set to its item.
const inList = (offer: Offer | undefined, known: Known, itemOrList: unknown) =>
  known.list === true ||
  originOf(known).length > 0 ||
  (offer === undefined
    ? known.names === "both"
      ? itemOrList !== "item"
      : known.names !== "item" || known.guessed === true
    : offer.list !== undefined);

// One value a prompt offers.  `detail`: what a client shows beside it, such
// as a format's fields.
export interface PromptOption {
  readonly value: unknown;
  readonly message: string;
  readonly detail?: { readonly [k: string]: unknown };
}
// One choice a question asks, once the offer is known: its preselection
// (what stands if the prompt is left: the layers below the ask), its
// options when they are few (absent for open values, such as a folder),
// why it is asked and the step that first reads it.  A choice Interactive
// asks because the item offers a kind it acts on may be absent from the
// plan's choices, which keep only what acts under the kind the task makes.
// `decline`: for a prompt about an extra, its switch or one of its
// settings, the choices that turn that extra off, which Discard writes once
// an output started; absent for any other prompt, which Discard leaves as
// preselected.  `actsWhile`: the answers it acts under, as the contract's
// prompt carries them; absent when it acts under every answer.
// `own`: the choice's own `ask` on a layer asks it (`Choice.asked.own`),
// not Interactive covering it, so a look-up's Download leaves its question
// to the person (questions.ts, `leftToPerson`); a part's cut, asked with it,
// goes by the part's, but on a list, which never asks the part.
export interface Prompt {
  readonly key: string;
  readonly preselected?: Resolved<unknown>;
  readonly options?: ReadonlyArray<PromptOption>;
  readonly why: Reason;
  readonly step: Reader;
  readonly decline?: { readonly [key: string]: unknown };
  readonly actsWhile?: ReadonlyArray<ReadonlyArray<ActsWhen>>;
  readonly own?: true;
}
// One condition of an `actsWhile` term: an earlier prompt's choice and the
// answers to it the prompt acts under; `values` absent: any that sets it.
export interface ActsWhen {
  readonly choice: string;
  readonly values?: ReadonlyArray<unknown>;
}

// The file a person's own link leads straight to, a document or any other;
// undefined for an entry of a list, which is judged as every entry is.
const directFile = (offer: Offer | undefined): NamedFile | undefined =>
  offer?.file?.listed === true ? undefined : offer?.file;

// ---- The library type's pick (ARCHITECTURE.md, Library types).  The site
// rules' type wins; then the catalog: no picture with a show and an episode
// is Podcasts; no picture with an artist, album or track is Music; a picture
// with an album and a track (a music release, such as a YouTube Topic track)
// is Music; a picture with a season or an episode is Shows; everything else,
// an official music video included, is General.  Undefined while neither the
// site rules nor an offer give one.
// A link's own file (`directFile`) is Files, whatever its site's type.
export const pickType = (offer: Offer | undefined, known: Some<Known, "siteType">) => {
  if (directFile(offer) !== undefined) return "files";
  if (known.siteType !== undefined && isLibraryType(known.siteType)) return known.siteType;
  if (offer === undefined) return undefined;
  const c = offer.catalog;
  const picture = offer.parts.some((p) => p.kind === "picture");
  if (!picture && c.show !== undefined && c.episode !== undefined) return "podcasts";
  if (!picture && (c.artist !== undefined || c.album !== undefined || c.track !== undefined))
    return "music";
  if (picture && c.album !== undefined && c.track !== undefined) return "music";
  if (picture && (c.season !== undefined || c.episode !== undefined)) return "shows";
  return "general";
};

// ---- The merge.

/** Whether `v`, as a layer holds it, is a value rather than a word for an ask or for what another layer says. */
export const sets = (v: unknown) =>
  v !== undefined && v !== "ask" && v !== "inherit" && v !== "accepted";
/**
 * The add's, the lists' and the task's own `layers` put together as one, over
 * `picked`, for a new add to carry: each choice as the last layer that sets
 * it has it.  `accepted`, an answer that left a choice as it stood, covers no
 * value under it, only an `ask`.
 *
 * Over the layers beneath, subtitles go where these gave them apart.  A plain
 * join can change that, since in one layer a switch holds over the languages
 * beside it, whichever was set later; it then sets every switch to what they
 * came to, but one that asks still asks.  They are weighed under the library
 * type a layer names; where none does, under no type's defaults, which can be
 * wrong for a type whose defaults say otherwise.
 */
export const joinLayers = (layers: Layers, picked: Obj = {}): Obj => {
  const { add, list, task, started: _, startedSources: __, ...beneath } = layers;
  const out: Record<string, unknown> = {};
  const set: Record<string, unknown> = {};
  for (const layer of [picked, add, ...(list ?? []).map((l) => l.values), task])
    for (const [key, v] of Object.entries(layer ?? {})) {
      if (sets(v)) set[key] = v;
      out[key] = v === "accepted" ? (set[key] ?? v) : v;
    }
  const apart = subtitlesGo({
    ...beneath,
    ...(add === undefined ? {} : { add }),
    ...(list === undefined ? {} : { list }),
    ...(task === undefined ? {} : { task }),
  });
  if (canon(apart) === canon(subtitlesGo({ ...beneath, add: out }))) return out;
  const named = giversOf(levelsOf({ ...beneath, add: out }, {}, ""), "libraryType")[0]?.value;
  const type = Object.keys(layers.types).indexOf(String(named)) + 1;
  for (const [n, key] of subtitleSwitches.entries())
    if (out[key] !== "ask") out[key] = apart[type]![n]!;
  // Said only where it is on: the others both off say it is off (`noSubtitles`).
  if (out["extras.subtitleText"] === false) delete out["extras.subtitleText"];
  return out;
};
/**
 * Whether a layer's value for `key` is `none`, the choice off: only on a
 * choice that takes it (contract `takesNone`), so a template or a word
 * that reads "none" on any other stays a value.
 */
export const isNone = (key: string, v: unknown) => v === "none" && takesNone(key);
// One value's canonical text: object keys sorted, a set as its sorted
// members, so two clients' encodings of the same value compare equal.
export const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x instanceof Set
      ? [...(x as Set<unknown>)].sort()
      : x !== null && typeof x === "object" && !Array.isArray(x)
        ? Object.fromEntries(
            Object.entries(x as Obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
          )
        : x,
  );
export const same = (a: unknown, b: unknown) => canon(a) === canon(b);
interface Level {
  readonly layer: LayerCode;
  readonly listTask?: string;
  readonly values: Obj | undefined;
  readonly source: (key: string) => Source;
  readonly recorded?: (key: string) => Source | undefined; // `started`'s own
}
// Whether a level is the download's own, not a profile's or the defaults'.
const isOwn = (l: Level) => l.layer === "add" || l.layer === "list" || l.layer === "task";
const user = (): Source => "set";
const levelsOf = (layers: Layers, shipped: Obj, type: string): ReadonlyArray<Level> => {
  const levels = [
    {
      layer: "started",
      values: layers.started,
      source: user,
      recorded: (k) => layers.startedSources?.[k],
    },
    { layer: "task", values: layers.task, source: user },
    ...(layers.list ?? [])
      .toReversed()
      .map((l): Level => ({ layer: "list", listTask: l.task, values: l.values, source: user })),
    { layer: "add", values: layers.add, source: user },
    {
      layer: "profile",
      values: layers.profile?.values,
      source: (k) => (layers.profile?.builtIn.has(k) === true ? "built_in" : "set"),
    },
    { layer: "profile", values: layers.profile?.builtInValues, source: () => "built_in" },
    { layer: "type_defaults", values: layers.types[type], source: user },
    { layer: "defaults", values: layers.defaults, source: user },
    { layer: "shipped", values: shipped, source: () => "automatic" },
  ] satisfies ReadonlyArray<Level>;
  return levels.map((l: Level) => ({ ...l, values: noSubtitles(l.values) }));
};
// A layer that turns subtitle files and embedding off with no word of text
// alone has subtitles off: one saved before text alone was a place, or
// imported, would else keep text a layer beneath asks for.
const noSubtitles = (values: Obj | undefined): Obj | undefined =>
  values?.["extras.subtitles"] === false &&
  values["embed.subtitles"] === false &&
  values["extras.subtitleText"] === undefined
    ? { ...values, "extras.subtitleText": false }
    : values;
// Every value the levels give a key, highest first, less a built
// choice's values this core doesn't act on yet.  A started value reports
// the source it recorded, else that of the highest layer below that gives
// the same value, else `set`: it came from a layer that has changed since.
// `below` is a giver beneath every level, such as the library type's pick.
/**
 * Whether a layer's value gives its choice in the merge: it sets one,
 * rather than asking, answering or giving way, that this core acts on.
 */
export const gives = (key: string, v: unknown) =>
  sets(v) && !isNone(key, v) && (!builtChoices.has(key) || isBuilt(key, v));
/**
 * Whether a layer's value names the key for this layer, as a value it
 * gives or as `none`, which gives it off: what a reader of a raw layer asks
 * when it wants to know whether the layer, and not one beneath, decides.
 */
export const decides = (key: string, v: unknown) => isNone(key, v) || gives(key, v);
// Each level that gives the key, highest first; one that holds `none`
// gives it off, as no value, so a `none` on top resolves as any value does,
// with what clearing it gives beneath.
const giversOf = (
  levels: ReadonlyArray<Level>,
  key: string,
  below?: Resolved<unknown>,
): ReadonlyArray<Resolved<unknown>> => {
  const given = levels.flatMap((l): ReadonlyArray<Resolved<unknown>> => {
    const v = l.values?.[key];
    const at = {
      layer: l.layer,
      ...(l.listTask === undefined ? {} : { listTask: l.listTask }),
      source: l.source(key),
    };
    return isNone(key, v)
      ? [{ value: undefined, none: true, ...at }]
      : gives(key, v)
        ? [{ value: v, ...at }]
        : [];
  });
  const top = given[0];
  if (top?.layer !== "started") return given;
  // Off with nothing beneath it to turn off reads as unset.
  if (top.none === true && given.length === 1 && below === undefined) return [];
  const recorded = levels.find((l) => l.layer === "started")?.recorded?.(key);
  const from = [...given.slice(1), ...(below === undefined ? [] : [below])].find((g) =>
    same(g.value, top.value),
  );
  return [{ ...top, source: recorded ?? from?.source ?? "set" }, ...given.slice(1)];
};
// The layer whose languages or exact tracks turn subtitles on, as files, if
// one does (ARCHITECTURE.md, Choices, profiles and settings, "Naming subtitle
// languages").  Skipped: what a started step recorded, which is no one's
// choice.  No languages (`[]`) turn nothing on, yet count as named, so they
// hide the ones a layer below names.
export const subtitleSwitches: ReadonlyArray<string> = [
  "extras.subtitles",
  "embed.subtitles",
  "extras.subtitleText",
];
const subtitleNames: ReadonlyArray<string> = ["subtitles.languages", "subtitles.tracks"];
/** The choices that say whether subtitles come, where, and in which languages. */
export const subtitleSays: ReadonlyArray<string> = [...subtitleNames, ...subtitleSwitches];
const subtitlesNamedIn = (levels: ReadonlyArray<Level>): Level | undefined => {
  const speaks = (keys: ReadonlyArray<string>, l: Level) =>
    keys.some((k) => gives(k, l.values?.[k]));
  const at = levels.findIndex(
    (l) =>
      l.layer !== "started" &&
      l.layer !== "shipped" &&
      (speaks(subtitleSwitches, l) || speaks(subtitleNames, l)),
  );
  const top = levels[at];
  if (top === undefined) return undefined;
  // An answer that set one switch and left files as suggested keeps the
  // files the layers under it give.  Beside languages it names, a switch
  // left as suggested says nothing: the languages are the later word.
  if (speaks(subtitleSwitches, top))
    return top.values?.["extras.subtitles"] === "accepted"
      ? subtitlesNamedIn(levels.slice(at + 1))
      : undefined;
  if (!speaks(["subtitles.tracks"], top) && same(top.values?.["subtitles.languages"], []))
    return undefined;
  // Where a switch is on already, the subtitles go where it says.
  return subtitleSwitches.some((k) => giversOf(levels, k)[0]?.value === true) ? undefined : top;
};
// What the choices about subtitles come to in `levels`, and `beneath`, what
// unsetting the languages and exact tracks gives where the layer that decides
// names either, and its switches with them where they alone would keep
// subtitles on.  `where` says it of the switches, with `beneath` what unsetting
// them gives.  `kind`: what the download makes, where a layer says it: an
// audio file has none, and a download of subtitles alone always some.
const subtitlesIn = (
  levels: ReadonlyArray<Level>,
  kind: unknown,
  words: boolean,
  textKept: boolean,
): NonNullable<Choice["subtitles"]> => {
  const isOn = (ls: ReadonlyArray<Level>, key: string) =>
    (key !== "extras.subtitleText" || textKept) && giversOf(ls, key)[0]?.value === true;
  const read = (ls: ReadonlyArray<Level>): SubtitlesGot & { readonly at: number } => {
    const top = (key: string) => giversOf(ls, key)[0]?.value;
    const at = ls.findIndex(
      (l) =>
        l.layer !== "started" &&
        l.layer !== "shipped" &&
        subtitleSays.some((k) => gives(k, l.values?.[k])),
    );
    const by = ls[at];
    const tracks = top("subtitles.tracks") !== undefined;
    const languages = top("subtitles.languages") ?? "auto";
    const come =
      (kind === "subtitles" ||
        subtitleSwitches.some((k) => isOn(ls, k)) ||
        subtitlesNamedIn(ls) !== undefined) &&
      (tracks || !same(languages, [])) &&
      !(
        madeKinds.includes(kind as Made) &&
        !kindActs("subtitles.languages", kind as Made, partKindsOf[kind as Made], words)
      );
    return {
      at,
      value: come ? languages : "off",
      ...(come && tracks ? { tracks: true as const } : {}),
      layer: by?.layer ?? "shipped",
      ...(by?.listTask === undefined ? {} : { listTask: by.listTask }),
      source:
        by?.source(subtitleSays.find((k) => gives(k, by.values?.[k])) ?? "subtitles.languages") ??
        "automatic",
    };
  };
  const without = (ls: ReadonlyArray<Level>, at: number, keys: ReadonlyArray<string>) =>
    ls.with(at, {
      ...ls[at]!,
      values: Object.fromEntries(
        Object.entries(ls[at]!.values ?? {}).filter(([k]) => !keys.includes(k)),
      ),
    });
  // Subtitles that are all the download makes go nowhere else.
  const besides = !madeKinds.includes(kind as Made) || kindActs("extras.subtitles", kind as Made);
  const placed = (
    ls: ReadonlyArray<Level>,
  ): (SubtitlesPlaced & { readonly at: number }) | undefined => {
    if (!besides || read(ls).value === "off") return undefined;
    const on = (key: string) => isOn(ls, key);
    const inside = on("embed.subtitles");
    const files = on("extras.subtitles") || subtitlesNamedIn(ls) !== undefined;
    const at = ls.findIndex(
      (l) =>
        l.layer !== "started" &&
        l.layer !== "shipped" &&
        subtitleSwitches.some((k) => gives(k, l.values?.[k])),
    );
    const by = ls[at];
    return {
      at,
      value: inside
        ? files
          ? "both"
          : "inside"
        : files || !on("extras.subtitleText")
          ? "files"
          : "transcripts",
      layer: by?.layer ?? "shipped",
      ...(by?.listTask === undefined ? {} : { listTask: by.listTask }),
      source:
        by?.source(subtitleSwitches.find((k) => gives(k, by.values?.[k])) ?? "extras.subtitles") ??
        "automatic",
    };
  };
  const where = (): { readonly where?: NonNullable<Choice["subtitles"]>["where"] & object } => {
    const now = placed(levels);
    if (now === undefined) return {};
    const { at, ...said } = now;
    // What a started step recorded holds over no layer's switches once they go.
    const unstarted = levels.filter((l) => l.layer !== "started");
    const set = at < 0 ? -1 : unstarted.indexOf(levels[at]!);
    const under = set < 0 ? undefined : placed(without(unstarted, set, subtitleSwitches));
    if (under === undefined) return { where: said };
    const { at: _, ...beneath } = under;
    return { where: { ...said, beneath } };
  };
  const { at, ...now } = read(levels);
  const by = levels[at];
  if (by === undefined || !subtitleNames.some((k) => gives(k, by.values?.[k])))
    return { ...now, ...where() };
  // Subtitles only this layer's switches would keep on are its own doing: beneath it they are off.
  const alone = read(without(levels, at, subtitleSays));
  const { at: _, ...beneath } =
    alone.value === "off" ? alone : read(without(levels, at, subtitleNames));
  return { ...now, ...where(), beneath };
};
/**
 * `patch`, an edit of a layer holding `base`, with what naming subtitles
 * takes back: languages named, none included, clear the layer's own exact
 * tracks, and languages or exact tracks its switches set to off, each unless
 * the patch says it.  So languages picked always come, over a profile whose
 * switches are off too.  A layer with one switch on keeps the other off: its
 * subtitles come, where it says.  Unsetting them clears nothing else.
 */
export const subtitlesWrite = (base: Obj, patch: Obj): Obj => {
  const names = (k: string) => patch[k] !== null && gives(k, patch[k]);
  const on = subtitleSwitches.some((k) => (patch[k] === undefined ? base[k] : patch[k]) === true);
  const cleared = [
    ...(!on && subtitleNames.some(names) ? subtitleSwitches.filter((k) => base[k] === false) : []),
    ...(names("subtitles.languages") ? ["subtitles.tracks"] : []),
  ].filter((k) => base[k] !== undefined && patch[k] === undefined);
  return cleared.length === 0
    ? patch
    : { ...patch, ...Object.fromEntries(cleared.map((k) => [k, null])) };
};
/** The choices Get subtitles takes for a finished download. */
export const subtitleAsks: ReadonlyArray<string> = [
  "subtitles.languages",
  "extras.subtitles",
  "embed.subtitles",
  "extras.subtitleText",
  "subtitles.place",
  "subtitles.format",
  "subtitles.sources",
];
const lessOf = (values: Obj, keys: ReadonlyArray<string>): Obj =>
  Object.fromEntries(Object.entries(values).filter(([k]) => !keys.includes(k)));
// The layers beneath a download's own, each one's values as `of` leaves them.
const overValues = (l: Layers, of: (values: Obj) => Obj): Layers => ({
  ...(l.profile === undefined
    ? {}
    : {
        profile: {
          ...l.profile,
          values: of(l.profile.values),
          ...(l.profile.builtInValues === undefined
            ? {}
            : { builtInValues: of(l.profile.builtInValues) }),
        },
      }),
  ...(l.defaults === undefined ? {} : { defaults: of(l.defaults) }),
  types: Object.fromEntries(Object.entries(l.types).map(([t, v]) => [t, of(v ?? {})])),
});
/**
 * What Get subtitles comes to with `given`, over the download's profile and
 * your defaults, `beneath`.  Where those have subtitles off, which says what a
 * download brings along, they say nothing here, and the subtitles come as files.
 */
export const planToAsk = (under: Layers, given: Obj, known: Known): Plan => {
  // Putting them inside makes a finished file again, which only a person's own
  // word does: no profile's or default's that says how a download comes counts.
  const beneath = overValues(under, (l) => lessOf(l, ["embed.subtitles"]));
  // An empty list of languages is none named, never none at all.
  const add: Obj = {
    kind: "video",
    ...Object.fromEntries(
      Object.entries(given).filter(
        ([k, v]) => subtitleAsks.includes(k) && !(Array.isArray(v) && v.length === 0),
      ),
    ),
  };
  // Whether they are off is asked of the layers beneath alone, so what a pick
  // replaces is never an Off that nobody could go back to.
  const { choices, inactive } = resolve({ ...beneath, add: { kind: "video" } }, undefined, known);
  const said = choices["subtitles.languages"] ?? inactive?.["subtitles.languages"]?.choice;
  if (said?.subtitles?.value !== "off") return resolve({ ...beneath, add }, undefined, known);
  const silent = overValues(beneath, (l) => lessOf(l, subtitleSays));
  // Text alone, or inside the file, said by itself, is a place.
  const wants =
    (add["extras.subtitleText"] !== true && add["embed.subtitles"] !== true) ||
    add["extras.subtitles"] !== undefined;
  return resolve({ ...silent, add }, undefined, {
    ...known,
    ...(wants ? { wantsSubtitles: true as const } : {}),
  });
};
// Whether subtitles go beside the file, inside it and in Transcripts by `l`, as
// `subtitleSwitches` lists the three: under no library type's defaults first,
// then under each that has some.
const subtitlesGo = (l: Layers): ReadonlyArray<ReadonlyArray<boolean>> =>
  ["", ...Object.keys(l.types)].map((type) => {
    const levels = levelsOf(l, {}, type);
    const on = (k: string) => giversOf(levels, k)[0]?.value === true;
    return [
      on("extras.subtitles") || subtitlesNamedIn(levels) !== undefined,
      on("embed.subtitles"),
      on("extras.subtitleText"),
    ];
  });
/**
 * The choices among `rows` that stay where they are set though your defaults
 * take their values, because without them there the subtitles would turn on
 * or off, or go elsewhere, for a download that reads that layer under any
 * library type.  `rows`: what a save writes to your defaults, each with the
 * layer of `layers` giving it up; one that stays for another reason, or comes
 * from another choice, gives nothing up.
 */
export const subtitlesHeld = (
  layers: Layers,
  rows: ReadonlyArray<{
    readonly choice: string;
    readonly after: unknown;
    readonly layer: string;
    readonly listTask?: string;
    readonly from?: string;
    readonly stays?: string | undefined;
  }>,
): ReadonlySet<string> => {
  const stands = (l: Layers) => canon(subtitlesGo(l));
  const without = (values: Obj | undefined, key: string) =>
    Object.fromEntries(Object.entries(values ?? {}).filter(([k]) => k !== key));
  const givenUp = (l: Layers, r: (typeof rows)[number]): Layers =>
    r.layer === "list"
      ? {
          ...l,
          list: (l.list ?? []).map((x) =>
            x.task === r.listTask ? { ...x, values: without(x.values, r.choice) } : x,
          ),
        }
      : r.layer === "profile"
        ? {
            ...l,
            profile: { builtIn: new Set(), values: without(l.profile?.values, r.choice) },
          }
        : { ...l, [r.layer]: without(l[r.layer as "add" | "task"], r.choice) };
  const taken: Layers = {
    ...layers,
    defaults: {
      ...layers.defaults,
      ...Object.fromEntries(rows.map((r) => [r.choice, r.after])),
    },
  };
  const was = stands(layers);
  const held = new Set<string>();
  let now = taken;
  for (const r of rows) {
    if (![...subtitleSwitches, ...subtitleNames].includes(r.choice)) continue;
    if (r.stays !== undefined || (r.from !== undefined && r.from !== r.choice)) continue;
    // Alone, as a save that leaves the other rows out writes it, and beside
    // the rows before it.
    const next = givenUp(now, r);
    if (stands(givenUp(taken, r)) === was && stands(next) === was) now = next;
    else held.add(r.choice);
  }
  return held;
};
const reasonOf = (g: Resolved<unknown>, type: string): Reason =>
  g.source === "built_in"
    ? { code: "built_in" }
    : g.layer === "shipped"
      ? { code: "library_type", params: { libraryType: type } }
      : { code: "layer", params: { layer: g.layer } };
// At or below the types' defaults, a value waits on the library type's pick.
const typeBound: ReadonlySet<LayerCode> = new Set(["shipped", "defaults", "type_defaults"]);

// ---- What an item's main output is, once its parts are known.
export type Made =
  | "video"
  | "audio"
  | "picture"
  | "images"
  | "documents"
  | "files"
  | "subtitles"
  | "transcript";

// Something the plan couldn't honor or had to replace; Tasks attaches it to
// the task as the notice of its code.  `not_honored` names the choice
// unmet and, when another choice ranked above it, the one that won (`won`).
// `subtitles_missing` names the languages asked that no track serves.
// Convert's picture, as the plan asks Media for it.  `to`: the codec picked;
// absent, the picture is converted for its frame rate alone, in the codec
// `rateCodec` gives.  `frameRate`: the cap, which a picture above it is
// brought down to; `served`, the height at which the site serves none under
// it.
export interface Convert {
  readonly to?: ConvertTarget;
  readonly frameRate?: number;
  readonly served?: number;
  readonly quality: "auto" | "higher" | "smaller";
  readonly speed: "auto" | "faster" | "slower";
}
export interface PlanNotice {
  readonly code:
    | "not_honored"
    | "taken_as_served"
    | "container_replaced"
    | "container_may_not_play"
    | "subtitles_missing"
    | "subtitle_tracks_gone"
    | "only_dubbed_sound"
    | "one_sound_track"
    | "loudness_not_tagged";
  readonly params: { readonly [k: string]: unknown };
}

// A subtitle track the person picked that the offer no longer has, by its
// id and what that id says of it.
export interface GoneTrack {
  readonly part: string;
  readonly language?: string;
  readonly automatic?: true;
}
const goneOf = (id: string): GoneTrack => {
  const t = subtitleOfPartId(id);
  return {
    part: id,
    ...(t === undefined ? {} : { language: t.language }),
    ...(t?.automatic === true ? { automatic: true as const } : {}),
  };
};

// The bytes a plan's picks come to: the media's and each subtitle track's
// formats, each once; a section's share of each media format, from its
// bitrate over the section's length, else its size scaled to the share.
// `estimate`: a figure is the site's estimate or scaled to a section;
// `partial`: a picked picture or sound format says no size, so the total
// is at least this.  `another`, which only a plan's own says: what is fetched
// isn't of the size or the sort its choices name (`resolveAll`), so the
// bytes say nothing of the file they ask for.
export interface PlanSize {
  readonly bytes: number;
  readonly estimate?: true;
  readonly partial?: true;
  readonly another?: true;
}
export const planSize = (
  o: Offer,
  media: ReadonlyArray<Pick>,
  subtitles: ReadonlyArray<Pick>,
  section?: Range,
): PlanSize => {
  let bytes = 0;
  let estimate = false;
  let partial = false;
  const length = o.duration !== undefined && o.duration > 0 ? o.duration : undefined;
  const span =
    section === undefined || length === undefined
      ? undefined
      : Math.max(0, Math.min(section.to ?? length, length) - (section.from ?? 0));
  const seen = new Set<string>();
  for (const [p, isMedia] of [
    ...media.map((p) => [p, true] as const),
    ...subtitles.map((p) => [p, false] as const),
  ]) {
    if (seen.has(p.format)) continue;
    seen.add(p.format);
    const f = o.formats.find((x) => x.id === p.format);
    const whole = bytesOf(f);
    // A part of an item whose length isn't known: its whole size, at most.
    if (isMedia && section !== undefined && span === undefined) estimate = true;
    if (isMedia && span !== undefined && length !== undefined) {
      const rate = f?.bitrate ?? f?.audioBitrate;
      if (rate !== undefined && rate > 0) bytes += Math.round(((rate / 8) * span) / 1000);
      else if (whole !== undefined) bytes += Math.round((whole * span) / length);
      else partial = true;
      estimate = true;
      continue;
    }
    if (whole === undefined) {
      if (isMedia) partial = true;
      continue;
    }
    bytes += whole;
    if (f?.size === undefined) estimate = true;
  }
  return {
    bytes,
    ...(estimate ? { estimate: true as const } : {}),
    ...(partial ? { partial: true as const } : {}),
  };
};

export interface Inactive {
  readonly choice: Choice;
  readonly why: InactiveWhy;
}

// One height (a picture's size, `pictureSize`) and range of the file Convert
// makes: the stream it is made from, whether it converts, and what the
// picks come to with it.  `codec`: the file's, where it isn't the cards' own;
// `frameRate`: the cap the stream is brought down to.
export interface ConvertedCard {
  readonly height?: number;
  readonly hdr?: true;
  readonly codec?: string;
  readonly frameRate?: number;
  readonly source: string;
  readonly parts: ReadonlyArray<string>; // what the source's pick takes
  readonly converts?: true;
  readonly size: PlanSize;
}
// The picker's file under Convert to `codec`, or, with none, under a
// frame-rate cap alone (`fileOf`: what a stream's file is): one card per height the
// offer's pictures have, highest first, and per range, SDR before HDR;
// H.264's file is SDR, so it has no HDR cards, an HDR stream standing for a
// height no SDR stream has.  A card's source is the format picked by hand
// (`named`) where it is there, else the stream the rule ranks first there, for H.264 among the SDR ones where there are any, then among
// those at or under the cap, then among the target's own; it takes the
// picture, the picks' other parts ranked again beside it (`around`), and its
// size is what they come to, as `size` counts them.
const convertedCards = (
  o: Offer,
  picks: ReadonlyArray<Pick>,
  subtitles: ReadonlyArray<Pick>,
  section: Range | undefined,
  codec: ConvertTarget | undefined,
  own: ConvertTarget,
  fileOf: (f: Format) => { readonly codec?: string; readonly frameRate?: number },
  named: string | undefined,
  ranked: (fs: ReadonlyArray<Format>) => Format | undefined,
  // The picks with `source` taking the picture: the rest ranked again as
  // the plan would rank them, the source counted as picked.
  around: (source: Format, picture: ReadonlyArray<string>) => ReadonlyArray<Pick>,
): ReadonlyArray<ConvertedCard> => {
  const pictureParts = new Set(o.parts.filter((p) => p.kind === "picture").map((p) => p.id));
  const pictures = o.formats.filter((f) => f.carries.some((c) => pictureParts.has(c)));
  const sdrOnly = codec === "h264";
  const groups = new Map<string, Array<Format>>();
  for (const f of pictures) {
    const key = `${pictureSize(f) ?? -1}|${!sdrOnly && f.hdr === true ? 1 : 0}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const sourceOf = (all: ReadonlyArray<Format>) => {
    const byHand = all.find((f) => f.id === named);
    if (byHand !== undefined) return byHand;
    const among = (fs: ReadonlyArray<Format>, keep: (f: Format) => boolean) => {
      const kept = fs.filter(keep);
      return kept.length > 0 ? kept : fs;
    };
    const ranged = sdrOnly ? among(all, (f) => f.hdr !== true) : all;
    const under = among(ranged, (f) => fileOf(f).frameRate === undefined);
    const g = among(under, (f) => f.videoCodec === codec);
    return ranked(g) ?? g[0]!;
  };
  return [...groups.values()]
    .map(sourceOf)
    .sort(
      (a, b) =>
        (pictureSize(b) ?? -1) - (pictureSize(a) ?? -1) ||
        Number(!sdrOnly && a.hdr === true) - Number(!sdrOnly && b.hdr === true),
    )
    .map((f) => {
      const withSource = around(
        f,
        f.carries.filter((c) => pictureParts.has(c)),
      );
      const parts = withSource.find((p) => p.format === f.id)?.parts ?? [];
      const height = pictureSize(f);
      const file = fileOf(f);
      return {
        ...(height === undefined ? {} : { height }),
        ...(!sdrOnly && f.hdr === true ? { hdr: true as const } : {}),
        ...(file.codec === undefined || file.codec === own ? {} : { codec: file.codec }),
        ...(file.frameRate === undefined ? {} : { frameRate: file.frameRate }),
        source: f.id,
        parts,
        ...(f.videoCodec === file.codec && file.frameRate === undefined
          ? {}
          : { converts: true as const }),
        size: planSize(o, withSource, subtitles, section),
      };
    });
};
export type InactiveWhy =
  | { readonly code: "not_for_kind"; readonly params: { readonly kind: Made } }
  | { readonly code: "needs_choice"; readonly params: { readonly choice: string } }
  | { readonly code: "replaced"; readonly params: { readonly choice: string } }
  | {
      readonly code:
        | "subtitles_off"
        | "no_subtitles"
        | "no_subtitle_languages"
        | "no_segment_types"
        | "no_sound_bitrate"
        | "not_covered"
        | "on_a_part"
        | "no_cut"
        | "no_convert_codec"
        | "no_chapters"
        | "list_has_files"
        | "named_beside"
        | "no_captions"
        | "no_spoken_captions";
    };

export type Refusal =
  | { readonly code: "part_past_end"; readonly params: { readonly duration: number } }
  | {
      readonly code: "no_part_format";
      readonly params: { readonly reason: "no_index" | "unsupported" };
    }
  | { readonly code: "no_sound_track" };

export interface ContainerChoice {
  readonly video?: "auto" | VideoContainer;
  readonly audio?: "auto" | "m4a" | "mp3" | "opus" | "flac" | "wav";
  readonly images?: string;
  readonly documents?: string;
}
export type ExactFormats = ReadonlyArray<{
  readonly format: string;
  readonly parts: ReadonlyArray<string>;
  readonly seen?: {
    readonly height?: number;
    readonly frameRate?: number;
    readonly codec?: string;
    readonly language?: string;
    readonly bitrate?: number;
    readonly segmented?: true;
    readonly enhancedBitrate?: true;
    readonly flaw?: "damaged" | "watermarked";
    readonly spatialAudio?: true;
  };
}>;
export type SoundTracks =
  | { readonly _tag: "auto" }
  | { readonly _tag: "single" }
  | { readonly _tag: "selected"; readonly languages: ReadonlyArray<string> }
  | { readonly _tag: "all" };

// ---- Outputs and the steps that get their files (ARCHITECTURE.md, Tasks,
// "Steps are worked out, never stored"; ARCHITECTURE.md, Failures, "A task's
// main output is required; extras are optional").  After the probe, each step that goes to
// a site: the main output's, then each extra's own, so an extra's failure
// or hold is its own.  Media's passes, which make or change files from what
// these steps got and from the offer, are Media's to work out from the
// outputs and `embed`.

export type StepName = "fetch" | "subtitles" | "thumbnail" | "segments" | "lyrics";
// A step after the probe.  `main`: it gets the main output's files, so
// Library's `begin` gates it and its failure fails the task.  `wantedBy`:
// on an extra's step, the choices that want it, each on; an edit that
// turns the last of them off stops it (`endsEarly`).  Empty on a main step.
export type PlannedStep =
  | {
      readonly step: "fetch";
      readonly main: true;
      readonly wantedBy: ReadonlyArray<string>;
      readonly picks: ReadonlyArray<Pick>;
      readonly range?: Range; // a section: the downloader takes only it where it can
    }
  | {
      // The subtitle tracks, as requests of their own; the main step of
      // `kind: subtitles`.
      readonly step: "subtitles";
      readonly main: boolean;
      readonly wantedBy: ReadonlyArray<string>;
      readonly picks: ReadonlyArray<Pick>;
    }
  | {
      readonly step: "thumbnail";
      readonly main: false;
      readonly wantedBy: ReadonlyArray<string>;
      readonly thumbnail: string; // the offer's thumbnail id
    }
  | {
      // SponsorBlock's segments, which Sites gets under SponsorBlock's own site key.
      readonly step: "segments";
      readonly main: false;
      readonly wantedBy: ReadonlyArray<string>;
      readonly categories: ReadonlyArray<string>;
    }
  | {
      // The song's words, which Sites looks up under lrclib.net's own site key.
      readonly step: "lyrics";
      readonly main: false;
      readonly wantedBy: ReadonlyArray<string>;
    };

// One output the task makes.  `media` is the main output, whatever its
// kind, the subtitle files of `kind: subtitles` included; each extra
// subtitle track is an output of its own, and so is each of a list's own
// files (`list_files`, its part `nfo` or `image`).  `from`: the steps whose
// files it is made from; none for the description and NFOs, which Media
// writes from the offer.
export interface PlannedOutput {
  readonly output:
    | "media"
    | "subtitles"
    | "thumbnail"
    | "description"
    | "metadata"
    | "lyrics"
    | "list_files"
    | "transcript";
  readonly required: boolean;
  readonly part?: string;
  readonly language?: string;
  readonly from: ReadonlyArray<StepName>;
}

// One subtitle track the plan takes; never a machine translation.
export interface SubtitleTrack {
  readonly part: string;
  readonly language: string; // the full code the site gives it, which names its file
  readonly automatic: boolean;
  readonly format: string; // the format the subtitles step fetches
  readonly ext?: string; // as served
}
export interface Subtitles {
  readonly tracks: ReadonlyArray<SubtitleTrack>;
  // Where they go: files of their own, inside the video by the pass, both, or
  // neither, which is their text alone (`extras.subtitleText`).
  readonly files: boolean;
  readonly embed: boolean;
  // The files' format; embedding converts to what the container holds.
  readonly format: "srt" | "vtt" | "ass" | "lrc";
  readonly place: "beside" | "folder"; // the files'
}
// A track whose text Library keeps with the result: `inSpokenLanguage`, the
// downloader or the sound says it is in the language spoken.
export interface TextTrack {
  readonly part: string;
  readonly language?: string;
  readonly automatic: boolean;
  readonly inSpokenLanguage: boolean;
}
// What the pass embeds into the media file, each only where there is
// something to embed: the tracks, the site's chapters (never into a
// section), the offer's tags, the thumbnail as the cover.  Whether the
// container may be replaced for it is the container choice's value, `auto`
// or unset, which Media reads; a concrete one stays and embedding adapts.
export interface Embed {
  readonly subtitles: boolean;
  // No track is marked for a player to show by itself (`embed.showSubtitles` off).
  readonly hidesSubtitles?: true;
  readonly chapters: boolean;
  readonly tags: boolean;
  readonly cover: boolean;
  // The cover cropped square to the middle (`cover.shape`), only inside an
  // audio file.
  readonly square?: true;
}
export interface Section extends Range {
  readonly cut: "keyframes" | "exact";
}

export interface Plan {
  // Every choice by its contract key, absent when nothing acts on it for
  // this item (a height for an audio track, no exact formats).
  readonly choices: { readonly [key: string]: Choice };
  // Once the offer is known, each choice with a value that doesn't act under
  // what the item makes, Arroxy's own values too, with why: its value
  // stays, so the answer that makes it act again finds it, and it counts as
  // no change.
  readonly inactive?: { readonly [key: string]: Inactive };
  // The layer whose `"*": "ask"` makes the task Interactive.
  readonly interactive?: LayerCode;
  // What a question asks, in the choices' order: once the offer is known,
  // every asked choice that acts on the item; before it, only item or list
  // on a link `recognize` says names both.
  readonly prompts?: ReadonlyArray<Prompt>;
  // Beside a question's prompts, each choice it doesn't ask that acts under
  // only some answers to them, or under none: when it acts, in a prompt's
  // `actsWhile` terms, none meaning under no answer.  A choice not named
  // acts under every answer.
  readonly unasked?: ReadonlyArray<{
    readonly choice: string;
    readonly actsWhile: ReadonlyArray<ReadonlyArray<ActsWhen>>;
  }>;
  readonly libraryType: Resolved<string> & { readonly pending?: true };
  // The type the pick gives, which Tasks stores even when a layer sets the type.
  readonly picked?: string;
  readonly kind: Resolved<KindValue>;
  readonly folder: Resolved<string>;
  readonly rule: Rule;
  readonly formats: ExactFormats;
  readonly container: ContainerChoice;
  readonly soundTracks: Resolved<SoundTracks>;
  readonly audioBitrate: Resolved<string>; // kbit/s
  // Set once the offer is known.
  readonly made?: Made;
  readonly picks?: ReadonlyArray<Pick>;
  // Each picked part's format and why, its reasons judged for the offer.
  readonly why?: ReadonlyArray<PartWhy>;
  // The same parts with the rule's order alone, what a plan over a sample
  // offer shows before Arroxy looks the link up.
  readonly order?: ReadonlyArray<PartWhy>;
  readonly parts?: ReadonlyArray<string>; // sorted: what Library compares
  readonly leftOut?: ReadonlyArray<string>; // the offer's media parts the result won't hold
  // Even loudness for the output's sound, once the offer is known: its
  // ReplayGain tags, or its sound adjusted where the pass converts it.
  readonly loudness?: "tags" | "adjust";
  // The levels of the type's names rendered into segments: every level for
  // an item added alone, the levels below its list's for an entry under
  // one (`under`).  Each field present, missing, or unknown while there is
  // no offer, or while its entry's place waits on its day's count; Library
  // fits it (names.ts).
  readonly name: ReadonlyArray<Segment>;
  // Set while a name the person typed (`fileName`) names the file: whether
  // making it safe changes it, and the name the pattern would give instead.
  readonly typed?: { readonly cleaned: boolean; readonly pattern: ReadonlyArray<Segment> };
  // What sets this result apart from another of its item: its picture's
  // codec, as the file will hold it, rendered for a file name.  Library adds
  // ` - <text>` to the name only when an earlier result of the same item
  // takes that name and holds its picture in another codec (names.ts).
  readonly label?: { readonly text: string; readonly codec: string };
  // An entry under a list that fills one of its library type's levels
  // (ARCHITECTURE.md, Library types): that list, and its levels rendered
  // from the list's own fields alone, a field it lacks missing, which
  // Library places as the list's folder the first time an entry of it
  // passes `begin` under this folder choice.  `name` then holds only the
  // levels below, which go under the folder Library keeps.
  readonly under?: {
    readonly list: { readonly site: string; readonly id: string };
    readonly name: ReadonlyArray<Segment>;
  };
  // A list's task: its own files (ARCHITECTURE.md, Library types, "A
  // list's own files"), when `extras.listFiles` is on, its library type
  // makes some and a level of the type's holds the list: the list, its
  // folder's levels rendered over its own fields, and the names (before
  // the extension of the file Media makes) of the NFO and of the picture,
  // from the offer's best thumbnail.
  readonly listFiles?: {
    readonly list: { readonly site: string; readonly id: string };
    readonly under: ReadonlyArray<Segment>;
    readonly nfo?: "tvshow";
    readonly image?: { readonly name: "poster" | "cover"; readonly thumbnail: string };
  };
  // The list whose `.m3u` this entry's result joins: its innermost, when
  // `extras.playlist` is on and the kind makes media other than subtitles.
  readonly playlist?: { readonly list: { readonly site: string; readonly id: string } };
  // The container the main output is expected in, judged from the offer's
  // codecs; Media decides it again from the files themselves.
  readonly expected?: Container;
  // The ending a link's own file is saved with (`savedEnding`).
  readonly ending?: string;
  // The sound codec a pass must convert to: AAC for H.264 with Convert
  // when the picked sound isn't.
  readonly soundCodec?: "aac";
  // The picture Convert asks for, on an output with a picture: its codec,
  // and the quality and speed words each encoder maps; for H.264, a file
  // every app plays (8-bit 4:2:0, a constant frame rate, MP4 with its
  // index first when the container is Automatic).  Media converts only a
  // picture that isn't that already.
  readonly convert?: Convert;
  readonly need?: number; // bytes the fetch and its passes write, as far as the offer says
  // Bytes the largest file they write takes at least, 0 where that isn't known:
  // never from an estimate, which would refuse a file that fits (`SURE`).
  readonly largest?: number;
  // What the picks come to once the offer is known (`planSize`).
  readonly size?: PlanSize;
  // Under Convert, once the offer is known: the file each height and range
  // gives in the codec Convert makes (`convertedCards`), which the picker
  // shows in place of the site's streams.  Under a frame-rate cap alone, only
  // where some picture is above it, and `codec` is what those are made in.
  // `slow`: no graphics card here makes it, so the processor does.
  readonly converted?: {
    readonly codec: ConvertTarget;
    readonly frameRate?: number;
    readonly slow?: true;
    readonly cards: ReadonlyArray<ConvertedCard>;
  };
  readonly notices?: ReadonlyArray<PlanNotice>;
  // A binding kind the item has no part of: the task asks what to make of it
  // when it has parts of other kinds, naming the kinds it has, and fails when
  // it has none (ARCHITECTURE.md, Tasks, "A choice no engine honors").
  readonly wrongKind?: { readonly kind: KindValue; readonly has: ReadonlyArray<Made> };
  // The item has the kind's parts, but the filters on parts leave none of
  // them, or a language filter all but a video's sound or its picture, or
  // what it would download isn't of the size asked: the task fails `filtered_out`, naming a minimal set whose unsetting
  // makes the kind, which its fix unsets before it retries.  Never set
  // with `wrongKind`.
  readonly filteredOut?: { readonly filters: ReadonlyArray<ChoiceKey> };
  // The filters that judge what it would download and couldn't, since the
  // offer doesn't say the language of the sound it takes, or all of its size.
  readonly unsaid?: ReadonlyArray<ChoiceKey>;
  // A subtitles-kind task whose item has subtitles but none in its
  // languages, nor, on Automatic, in the one spoken: it fails
  // `subtitles_missing`, naming the languages offered.
  readonly subtitlesMissing?: { readonly offered: ReadonlyArray<string> };
  // A subtitles-kind task whose exact tracks the offer no longer has any
  // of: it fails `subtitle_tracks_gone`, naming them.
  readonly tracksGone?: { readonly tracks: ReadonlyArray<GoneTrack> };
  // A section that starts at or past the item's end: the task fails
  // `section_past_end`, naming the item's length (ms).
  readonly sectionPastEnd?: { readonly duration: number };
  // A section no format can be fetched in part for: the task fails
  // `section_no_part`, with the reason.
  readonly sectionNoPart?: { readonly reason: "no_index" | "unsupported" };
  // Values the layers give that this item can't take, by choice, which an
  // edit that sets one is refused with: a part past the item's end, or no
  // sound track for a kind with sound; before the offer, only the latter,
  // for a kind that names sound.
  readonly refused?: { readonly [key: string]: Refusal };
  // Once the offer is known: what the task makes and the steps after the
  // probe that get its files, the main output's first.
  readonly outputs?: ReadonlyArray<PlannedOutput>;
  readonly steps?: ReadonlyArray<PlannedStep>;
  // The tracks the subtitles step gets, whose text is kept: every one taken
  // for the subtitles, at no request of its own, and a transcript's.  Absent
  // while transcripts are off.
  readonly texts?: ReadonlyArray<TextTrack>;
  // Why text asked for by itself (the kind, the extra, or subtitles only in
  // Transcripts) isn't planned: the item lists no captions, or none in the
  // languages asked.  Library records it on the result.
  readonly transcriptChecked?: "no_captions" | "no_spoken_captions";
  readonly subtitles?: Subtitles; // when any track is taken
  readonly embed?: Embed; // for a main output with a timeline: video, audio, picture
  readonly thumbnail?: string; // the thumbnail the thumbnail step gets
  readonly sponsorBlock?: {
    readonly mode: "mark" | "cut";
    readonly categories: ReadonlyArray<string>;
    readonly cut?: Section["cut"]; // how segments are cut out, in mode cut
  };
  // A section: a part copy, never had; the fetch's `range` asks the
  // downloader for it, and Media cuts what it couldn't.
  readonly section?: Section;
  // Split into chapters, on an item with two chapters or more: a step
  // after the pass makes one file per chapter of what it kept, cut as
  // `cut` says, the whole file delivered too when `keepWhole`; `tracks`:
  // the chapters numbered as tracks of an album named after the item.
  readonly split?: {
    readonly keepWhole: boolean;
    readonly tracks: boolean;
    readonly cut: Section["cut"];
  };
}

// The part kinds an item has, which decide the kinds it can give: an
// offer's, or before its probe, those its listing says it holds.
// Machine-translated subtitle tracks are never taken, nor count as the
// item having subtitles.
// A transcript is not a part kind: the item holds one when it lists a caption
// track a transcript reads (`transcriptTrack`).
type Held = ReadonlySet<PartKind | "transcript">;
const heldOf = (o: Offer, off: OffParts): Held =>
  new Set<PartKind | "transcript">([
    ...o.parts.filter((p) => p.translated !== true).map((p) => p.kind),
    ...(!offChoice(off, "kind", "transcript") && transcriptTrack(o)._tag === "track"
      ? (["transcript"] as const)
      : []),
  ]);
// Whether an item holding `h` has what `made` takes.
const holdsFor = (made: Made, h: Held): boolean =>
  made === "transcript" ? h.has("transcript") : partKindsOf[made].every((k) => h.has(k));
// The kinds an item can give, from the parts it has.
const kindsOf = (h: Held): ReadonlyArray<Made> => [
  ...(h.has("picture") && h.has("sound") ? (["video"] as const) : []),
  ...(h.has("sound") ? (["audio"] as const) : []),
  ...(h.has("picture") ? (["picture"] as const) : []),
  ...(h.has("image") ? (["images"] as const) : []),
  ...(h.has("document") ? (["documents"] as const) : []),
  ...(h.has("file") ? (["files"] as const) : []),
  ...(h.has("subtitle") ? (["subtitles"] as const) : []),
  ...(h.has("transcript") ? (["transcript"] as const) : []),
];
// As served takes every media part: picture and sound make a video.
const servedAs = (h: Held): Made | undefined =>
  h.has("picture") && h.has("sound")
    ? "video"
    : h.has("sound")
      ? "audio"
      : h.has("picture")
        ? "picture"
        : h.has("image")
          ? "images"
          : h.has("document")
            ? "documents"
            : h.has("file")
              ? "files"
              : undefined;

const primary = (lang: string | undefined) => (lang ?? "").toLowerCase().split("-")[0] ?? "";
// What two tags of one language share, whatever its region or spelling.
const spoken = (lang: string | undefined) => primary(lang === undefined ? "" : languageKey(lang));
/** What `subtitles.languages` may say (contract, `SubtitleLanguages`). */
export type LanguagesAsked = ReadonlyArray<string> | "auto" | "spoken" | undefined;
/**
 * The languages `asked` takes subtitles in, one list after another until one
 * takes a track: the list as given; `spoken`, the one the item is spoken in
 * (`heard`); `auto`, the add's `language`, then the one spoken.  One nobody
 * knows is left out, and with none known the one list is empty.
 */
export const subtitleLanguages = (
  asked: LanguagesAsked,
  language: string | undefined,
  heard: string | undefined,
): ReadonlyArray<ReadonlyArray<string>> => {
  if (asked !== "auto" && asked !== "spoken") return [asked ?? []];
  const known = (asked === "auto" ? [language, heard] : [heard]).map(primary).filter(Boolean);
  return known.length === 0 ? [[]] : known.map((l) => [l]);
};

// The language an item is spoken in, without its region: the one the
// downloader marks subtitles as spoken in, else the one its
// original sound track has, or all but AI dubs share when the site marks
// none original; where those say none, the one its automatic
// subtitles share, since a site makes those from the speech.  Undefined
// when none says, or they differ.
const spokenLanguage = (o: Offer): string | undefined => {
  const only = (ps: ReadonlyArray<Part>) => {
    const all = new Set(ps.flatMap((p) => (p.language === undefined ? [] : [spoken(p.language)])));
    return all.size === 1 ? [...all][0] : undefined;
  };
  const marked = only(o.parts.filter((p) => p.kind === "subtitle" && p.inSpokenLanguage === true));
  if (marked !== undefined) return marked;
  const sounds = o.parts.filter((p) => p.kind === "sound");
  const originals = sounds.filter((p) => p.original === true);
  const heard = originals.length > 0 ? originals : sounds.filter((p) => p.aiDubbed !== true);
  return only(
    heard.some((p) => p.language !== undefined)
      ? heard
      : o.parts.filter(
          (p) => p.kind === "subtitle" && p.automatic === true && p.translated !== true,
        ),
  );
};

// Whether subtitle track `p` is in the language spoken, `heard`.
const isSpoken = (p: Part, heard: string | undefined): boolean =>
  p.inSpokenLanguage === true || (heard !== undefined && spoken(p.language) === heard);

// The sound tracks a video or audio output takes.  `selected` takes, of each
// language it names, what `ofLanguage` does, and is honored when each was.
// The track taken by default (auto, single, a selection none of whose
// languages is served) is never one the site dubbed by AI or one describing
// the picture unless every track is (`dubbed`): the add's language's, else the
// original, else the one the site plays first, else the first plain one.
const plain = (p: Part) => p.aiDubbed !== true && p.audioDescription !== true;
// The tracks a language asked for by name takes: a base code (`pt`) every
// region's, a full tag (`pt-BR`) that region's alone.  Where a full tag has
// none, the language's tracks that name no region, which may be it, else its
// other regions', which don't honor it: a video without its sound is worse
// than one with a neighbour's.  Of those, a plain one stands before a dub by
// AI, and either before one that describes the picture.
const ofLanguage = (sounds: ReadonlyArray<Part>, asked: string) => {
  const heard = (p: Part) => p.audioDescription !== true;
  const isOwn = (p: Part) => p.language !== undefined && takesLanguage(asked, p.language);
  const own = sounds.filter(isOwn);
  if (own.some(heard)) return { take: own, honored: true };
  const all = sounds.filter((p) => spoken(p.language) === spoken(asked));
  const near = [all.filter(plain), all.filter(heard), all].find((ps) => ps.length > 0) ?? [];
  const bare = near.filter((p) => !languageKey(p.language ?? "").includes("-"));
  const it = [near.filter(isOwn), bare].find((ps) => ps.length > 0);
  return it === undefined ? { take: near, honored: false } : { take: it, honored: true };
};
export const tracks = (
  served: ReadonlyArray<Part>,
  choice: SoundTracks,
  known: Some<Known, "language">,
): { readonly take: ReadonlyArray<Part>; readonly honored: boolean; readonly dubbed?: Part } => {
  let sounds = served;
  if (sounds.length === 0) return { take: sounds, honored: true };
  if (sounds.length === 1)
    return { take: sounds, honored: true, ...(plain(sounds[0]!) ? {} : { dubbed: sounds[0]! }) };
  const lead =
    sounds.find((p) => p.original === true && plain(p)) ??
    sounds.find((p) => p.siteDefault === true && plain(p)) ??
    sounds.find(plain);
  const original = lead ?? sounds[0]!;
  // Every track is a dub or a description: the first, said in a notice.
  const dubbed = lead === undefined ? { dubbed: original } : {};
  // The original track first, so it is the output's first sound stream,
  // the one players start with.
  sounds = [original, ...sounds.filter((p) => p !== original)];
  switch (choice._tag) {
    case "all":
      return { take: sounds, honored: true };
    case "single":
      return { take: [original], honored: true, ...dubbed };
    case "auto": {
      const mine = sounds.find(
        (p) =>
          plain(p) && p.language !== undefined && spoken(p.language) === spoken(known.language),
      );
      return mine === undefined
        ? { take: [original], honored: true, ...dubbed }
        : { take: [mine], honored: true };
    }
    case "selected": {
      const each = choice.languages.map((l) => ofLanguage(sounds, l));
      const take = sounds.filter((p) => each.some((e) => e.take.includes(p)));
      return take.length > 0
        ? { take, honored: each.every((e) => e.honored) }
        : { take: [original], honored: false, ...dubbed };
    }
  }
};

// Exact formats, matched by id, then by the height, frame rate and codec
// the client was shown, the labels it was shown only breaking a tie between
// copies that match; each pick takes only `parts`, those of the
// kind's part kinds.
const exact = (
  o: Offer,
  q: ExactFormats,
  parts: ReadonlySet<string>,
): {
  readonly picks: ReadonlyArray<Pick>;
  readonly missed: boolean;
  readonly seen: ReadonlySet<string>; // formats matched only by what was shown
} => {
  let missed = false;
  const seen = new Set<string>();
  const picks = q.flatMap((p): ReadonlyArray<Pick> => {
    const mine = p.parts.filter((id) => parts.has(id));
    if (mine.length === 0) return [];
    const byId = o.formats.find((f) => f.id === p.format);
    if (byId !== undefined) return [{ format: byId.id, parts: mine }];
    missed = true;
    const s = p.seen;
    // Those that match in all it was shown, by `height`.
    const alike = (height: (f: Format) => number | undefined) =>
      s === undefined
        ? undefined
        : closest(
            o.formats.filter(
              (f) =>
                mine.every((id) => f.carries.includes(id)) &&
                (s.height === undefined || height(f) === s.height) &&
                (s.frameRate === undefined || f.frameRate === s.frameRate) &&
                (s.codec === undefined || f.videoCodec === s.codec || f.audioCodec === s.codec),
            ),
            s,
          );
    // A pick an older client saved holds the picture's height, not its size.
    const like = alike(pictureSize) ?? alike((f) => f.height);
    if (like === undefined) return [];
    seen.add(like.id);
    return [{ format: like.id, parts: mine }];
  });
  return { picks, missed, seen };
};

// `why` with each ranked part's reasons replaced by the rule's order for its
// kind (`media`), unjudged.
const subtitleOrder: ReadonlyArray<RankReason> = [
  { code: "subtitle_language", choice: "subtitles.languages" },
  { code: "subtitle_source", choice: "subtitles.sources" },
  { code: "container_fit", choice: "subtitles.format" },
];
const orderView = (
  why: ReadonlyArray<PartWhy>,
  media: (kind: Part["kind"]) => ReadonlyArray<RankReason>,
): ReadonlyArray<PartWhy> =>
  why.map((w) => ({
    ...w,
    reasons:
      w.by !== "ranked"
        ? w.reasons
        : w.thumbnail === true
          ? [{ code: "site_best" }]
          : w.kind === "subtitle"
            ? subtitleOrder
            : media(w.kind),
  }));

// The caption track a transcript reads, and the format it is read in, or
// why there is none.  Among the tracks in the spoken language
// (`spokenLanguage`), the uploader's before the site's automatic one;
// where nothing says which that is, the item's one uploaded track, which the
// transcript records as not confirmed as spoken; with several, none.
// Never a machine translation.  Subtitles never take that guess: a file
// can't say it is one.
// Its format: word times and no rolling repeats first.  Why: a
// non-English video's English track on YouTube is a machine translation,
// the one the site limits, and a guess at the language gets it wrong.
export type TranscriptPick =
  | {
      readonly _tag: "track";
      readonly part: Part;
      readonly format: Format;
      readonly inSpokenLanguage: boolean;
    }
  | { readonly _tag: "none"; readonly reason: "no_captions" | "no_spoken_captions" };
// Every text format Media reads, the best for a transcript first.
const transcriptExts = ["json3", "srv3", "ttml", "vtt", "srt", "ass"];
export const transcriptTrack = (offer: Offer): TranscriptPick => {
  const formatOf = (p: Part) =>
    offer.formats
      .filter(
        (f) =>
          f.carries.length === 1 &&
          f.carries[0] === p.id &&
          transcriptExts.includes(f.container ?? ""),
      )
      .toSorted(
        (a, b) =>
          transcriptExts.indexOf(a.container ?? "") - transcriptExts.indexOf(b.container ?? ""),
      )[0];
  const readable = offer.parts.flatMap((p) => {
    const format = p.kind === "subtitle" && p.translated !== true ? formatOf(p) : undefined;
    return format === undefined ? [] : [{ part: p, format }];
  });
  if (readable.length === 0) return { _tag: "none", reason: "no_captions" };
  const heard = readable.filter((t) => isSpoken(t.part, spokenLanguage(offer)));
  const pick = heard.find((t) => t.part.automatic !== true) ?? heard[0];
  if (pick !== undefined) return { _tag: "track", ...pick, inSpokenLanguage: true };
  const uploaded = readable.filter((t) => t.part.automatic !== true);
  return uploaded.length === 1
    ? { _tag: "track", ...uploaded[0]!, inSpokenLanguage: false }
    : { _tag: "none", reason: "no_spoken_captions" };
};

// ---- Subtitle tracks.  Each language asked takes every track of its code,
// and a base code every regional variant too, each named by its full code;
// the sources apply per language: uploaded first then automatic, both,
// uploaded only or automatic only.  Machine translations are never taken.
// `missing`: the languages asked that took no track; `offered`: every
// language the item serves a track in from the sources asked, so asking
// for them takes tracks; `why`: each track's reasons, by part.
// `exact`, the person's tracks (`subtitles.tracks`), takes exactly those in
// place of the languages and sources: each by its id, else, as a re-offer
// may name it anew, the one track of its language and maker the offer
// serves (`seen`); `gone` names the rest.
type SubtitleSources = "uploaded_first" | "both" | "uploaded" | "automatic";
// Text formats a site serves, the ones Media converts best first.
const subtitleExts = ["vtt", "srt", "ass", "ttml", "srv3", "srv2", "srv1", "json3"];
const subtitleTracks = (
  offer: Offer,
  asked: ReadonlyArray<string>,
  sources: SubtitleSources,
  format: string,
  exact?: ReadonlyArray<string>,
): {
  readonly tracks: ReadonlyArray<SubtitleTrack>;
  readonly missing: ReadonlyArray<string>;
  readonly gone: ReadonlyArray<string>;
  readonly seen: ReadonlySet<string>;
  readonly offered: ReadonlyArray<string>;
  readonly why: ReadonlyMap<string, ReadonlyArray<RankReason>>;
} => {
  const served = offer.parts.flatMap((p) =>
    p.kind === "subtitle" && p.translated !== true && p.language !== undefined
      ? [{ part: p, language: p.language }]
      : [],
  );
  const taken: Array<(typeof served)[number]> = [];
  const missing: Array<string> = [];
  // A track's source decided it when its language had a track of another.
  const sourceDecided = new Set<(typeof served)[number]>();
  const gone: Array<string> = [];
  const seen = new Set<string>();
  // Every id served as picked first, so a track named anew never takes
  // one another pick names; then each of the rest by its language and
  // maker, among the tracks no pick names, never for a machine translation.
  const named = new Set(exact ?? []);
  const anew = (exact ?? []).filter((id) => !served.some((x) => x.part.id === id));
  for (const id of exact ?? []) {
    const s = served.find((x) => x.part.id === id);
    if (s !== undefined && !taken.includes(s)) taken.push(s);
  }
  for (const id of anew) {
    const was = subtitleOfPartId(id);
    const alike =
      was === undefined || was.translated
        ? []
        : served.filter(
            (x) =>
              languageKey(x.language) === languageKey(was.language) &&
              (x.part.automatic === true) === was.automatic &&
              !named.has(x.part.id) &&
              !taken.includes(x),
          );
    const s = alike.length === 1 ? alike[0] : undefined;
    if (s === undefined) gone.push(id);
    else {
      taken.push(s);
      seen.add(s.part.id);
    }
  }
  for (const code of exact === undefined ? asked : []) {
    const mine = served.filter((s) => takesLanguage(code, s.language));
    const uploaded = mine.filter((s) => s.part.automatic !== true);
    const automatic = mine.filter((s) => s.part.automatic === true);
    const got =
      sources === "uploaded"
        ? uploaded
        : sources === "automatic"
          ? automatic
          : sources === "both" || uploaded.length === 0
            ? [...uploaded, ...automatic]
            : uploaded;
    if (got.length === 0) missing.push(code);
    for (const s of got) if (!taken.includes(s)) taken.push(s);
    if (got.length < mine.length) for (const s of got) sourceDecided.add(s);
  }
  const otherLanguage = served.some((s) =>
    exact === undefined
      ? !asked.some((code) => takesLanguage(code, s.language))
      : !taken.includes(s),
  );
  const rank = (f: Format) => {
    if (f.container === format) return -1;
    const i = subtitleExts.indexOf(f.container ?? "");
    return i < 0 ? subtitleExts.length : i;
  };
  const why = new Map<string, ReadonlyArray<RankReason>>();
  const tracks = taken.flatMap((s): ReadonlyArray<SubtitleTrack> => {
    const fs = offer.formats.filter((f) => f.carries.includes(s.part.id));
    const best = fs.toSorted((a, b) => rank(a) - rank(b))[0];
    if (best === undefined) return [];
    const ext = best.container;
    const asFormat = ext === format;
    why.set(s.part.id, [
      {
        code: "subtitle_language",
        choice: "subtitles.languages",
        verdict: "met",
        ...(otherLanguage ? { decided: true as const } : {}),
      },
      {
        code: "subtitle_source",
        choice: "subtitles.sources",
        // An automatic track under `uploaded_first`: no uploaded one offered.
        verdict: sources === "uploaded_first" && s.part.automatic === true ? "not_offered" : "met",
        ...(sourceDecided.has(s) ? { decided: true as const } : {}),
      },
      {
        code: "container_fit",
        choice: "subtitles.format",
        verdict: asFormat ? "met" : "not_offered",
        ...(asFormat && fs.some((f) => f.container !== format) ? { decided: true as const } : {}),
      },
      // Not served as asked: of the others, Arroxy's own order picks.
      ...(!asFormat && fs.some((f) => rank(f) > rank(best))
        ? [{ code: "converts_best", verdict: "met", decided: true } as const]
        : []),
    ]);
    return [
      {
        part: s.part.id,
        language: s.language,
        automatic: s.part.automatic === true,
        format: best.id,
        ...(ext === undefined ? {} : { ext }),
      },
    ];
  });
  const offered = served.filter((s) =>
    sources === "uploaded"
      ? s.part.automatic !== true
      : sources === "automatic"
        ? s.part.automatic === true
        : true,
  );
  return {
    tracks,
    missing,
    gone,
    seen,
    offered: [...new Set(offered.map((s) => s.language))],
    why,
  };
};

// ---- Names: a template rendered into segments over what the item says.
// The fields a name reads, from the offer's catalog, the item's key and the
// picked picture; absent when the item lacks one.
type NameFields = { readonly [F in NameFieldName]?: string | number };
const nameFieldsOf = (offer: Offer, known: Known, height?: number): NameFields => {
  const c = named(offer.catalog);
  const year = c.year ?? (c.date === undefined ? undefined : Number(c.date.slice(0, 4)));
  const all: { [F in NameFieldName]?: string | number | undefined } = {
    // A file's ending is its own, which delivery puts back.
    title: offer.file === undefined ? c.title : stemOfFile(offer.file),
    id: known.item?.named ?? known.item?.id,
    site: known.item?.site,
    uploader: c.uploader,
    date: c.date,
    year: Number.isFinite(year) ? year : undefined,
    resolution: height === undefined ? undefined : `${height}p`,
    category: c.category,
    artist: c.artist,
    album: c.album,
    track: c.track,
    show: c.show,
    season: c.season,
    episode: c.episode,
  };
  return Object.fromEntries(
    Object.entries(all).filter(([, v]) => v !== undefined && v !== ""),
  ) as NameFields;
};

// Renders a template: literal text as it is, each field group as its first
// present field, zero-padded when it is a number, else missing, or
// unknown with `unknown` (while there is no offer); every field unknown
// without `fields`.  A template that doesn't parse renders as `fallback`.
// `file`: the template is the item's level, whose file name must name the
// title or the id.
export const renderName = (
  template: string,
  fields: NameFields | undefined,
  fallback = "{title} [{id}]",
  opts: { readonly file?: boolean; readonly unknown?: boolean } = {},
): ReadonlyArray<Segment> => {
  const own = parseTemplate(template, opts.file ?? true);
  const parsed = own._tag === "ok" ? own : parseTemplate(fallback, opts.file ?? true);
  const pieces = parsed._tag === "ok" ? parsed.pieces : [];
  const unknown = fields === undefined || opts.unknown === true;
  return pieces.map((p): Segment => {
    if (!("fields" in p)) return { text: p.text };
    const field = p.fields.find((f) => fields?.[f] !== undefined) ?? p.fields[0]!;
    const v = fields?.[field];
    if (v === undefined) return { text: "", field, state: unknown ? "unknown" : "missing" };
    const text =
      typeof v === "number" && p.pad !== undefined ? String(v).padStart(p.pad, "0") : String(v);
    return { text, field, state: "present" };
  });
};

// ---- Names per level (ARCHITECTURE.md, Library types; ARCHITECTURE.md,
// Lists, "Library keeps every list a task found").  An item added alone
// renders every level of its type from its own fields, and so does an
// entry of a list whose entries land alone, a search (`originOf`).  Any
// other entry's name
// reads the list fields `{list}`, `{list_id}` and `{place}` of the nearest
// list on its origin.  It lands under the folder Library keeps for the
// nearest list on its origin that fills one of the type's levels: that
// list's levels render as `under` (the list's own fields alone, a field
// the list lacks missing, its own `{list}` and `{list_id}`, the entry's
// `{place}`), and the levels below as the name.  Where no list on its
// origin fills a level, such as a playlist under Music, it goes where it
// would alone, its name still reading the nearest list's fields, so a
// playlist's tracks with no track number take its places.
// `open`: the entry's date number waits on its day's count, which Library
// sets once the day is listed whole.
const listFields = (o: OriginList): { readonly fields: NameFields; readonly open?: string } => {
  const date = o.numbers.date;
  // A newest-first list has no stable places: its entries' places are
  // their dates, a day's second entry and on with a count.
  const byDate = o.numbers.place === undefined && o.newestFirst && date !== undefined;
  const place =
    o.numbers.place ??
    (byDate && date.count !== undefined
      ? `${date.day.replaceAll("-", "")}${date.count > 1 ? `.${date.count}` : ""}`
      : undefined);
  return {
    fields: {
      ...(o.title === undefined || o.title === "" ? {} : { list: o.title }),
      list_id: o.list.id,
      ...(place === undefined ? {} : { place }),
    },
    ...(byDate && date.count === undefined ? { open: date.day } : {}),
  };
};
// What a list's own folder renders from: its catalog's fields about what
// it is, and its title as the field its level is about.
const ownFields = (o: OriginList, level: NameLevel): NameFields => {
  const c = named(o.catalog ?? {});
  const own: { [F in NameFieldName]?: string | number | undefined } = {
    uploader: c.uploader,
    artist: c.artist,
    album: c.album,
    show: c.show,
    category: c.category,
    year: c.year,
  };
  if (level.titleAs !== undefined) {
    const title = level.titleAs === "uploader" ? artistLine(o.title) : o.title;
    own[level.titleAs] = c[level.titleAs] ?? title;
  }
  return Object.fromEntries(
    Object.entries(own).filter(([, v]) => v !== undefined && v !== ""),
  ) as NameFields;
};
const listOnly: ReadonlySet<NameFieldName> = new Set(["list", "list_id", "place"]);

// A list's own files (`Plan.listFiles`), in the folder of the level its
// kind fills, rendered as an entry's `under` is but over the list's fields
// alone; none when no level holds it or there is nothing to make.
const listFilesPlan = (
  type: string,
  templateOf: (level: NameLevel) => string,
  offer: Offer | undefined,
  known: Known,
  on: boolean,
): Plan["listFiles"] => {
  const files = listFilesOf(type);
  const header = offer?.list;
  if (!on || files === undefined || header === undefined || known.item === undefined)
    return undefined;
  const list = { site: known.item.site, id: known.item.id };
  const self: OriginList = {
    list,
    kind: header.kind,
    newestFirst: header.newestFirst,
    ...(header.title === undefined ? {} : { title: header.title }),
    ...(header.catalog === undefined ? {} : { catalog: header.catalog }),
    numbers: {},
  };
  const under = namesOf(type, templateOf, {}, [self]).under;
  const thumbnail = offer?.thumbnails?.at(-1)?.id;
  const image =
    files.image === undefined || thumbnail === undefined
      ? undefined
      : { name: files.image, thumbnail };
  if (under === undefined || (files.nfo === undefined && image === undefined)) return undefined;
  return {
    list,
    under: under.name,
    ...(files.nfo === undefined ? {} : { nfo: files.nfo }),
    ...(image === undefined ? {} : { image }),
  };
};

// A plan's `name` and `under`, rendered as the section above says.
export interface NamesOf {
  readonly name: ReadonlyArray<Segment>;
  readonly under?: NonNullable<Plan["under"]>;
}
// A plan's names: the pattern's, or with the name a person typed.
type Named = NamesOf & { readonly typed?: NonNullable<Plan["typed"]> };
// `templateOf`: the resolved template of a level.  `fields`: the item's,
// undefined while there is no offer.
const namesOf = (
  type: string,
  templateOf: (level: NameLevel) => string,
  fields: NameFields | undefined,
  origin: ReadonlyArray<OriginList>,
): NamesOf => {
  const levels = typeLevels(type);
  const last = levels.length - 1;
  let fill: { readonly o: OriginList; readonly at: number } | undefined;
  for (const o of [...origin].reverse()) {
    const at = levels.findIndex((l, i) => i < last && l.fills?.some((k) => k === o.kind) === true);
    if (at >= 0) {
      fill = { o, at };
      break;
    }
  }
  const render = (from: number, to: number, f: NameFields, unknown = fields === undefined) => {
    const opts = { unknown };
    const out: Array<Segment> = [];
    for (let i = from; i <= to; i++) {
      const l = levels[i]!;
      const file = i === last;
      const segs = renderName(templateOf(l), f, l.names, { ...opts, file });
      const fieldSegs = segs.filter((g) => g.field !== undefined);
      // A level of list fields alone, with no list filling it: no level at
      // all, so a post's videos under General gain no folder of the post.
      if (
        fill === undefined &&
        fieldSegs.length > 0 &&
        fieldSegs.every((g) => listOnly.has(g.field!))
      )
        continue;
      if (out.length > 0) out.push({ text: "/" });
      out.push(...segs);
    }
    return out;
  };
  const item = fields ?? {};
  const near = origin.at(-1);
  if (near === undefined) return { name: render(0, last, item) };
  const { fields: list, open } = listFields(near);
  // A place waiting on its day's count is unknown, never rendered as a
  // first count: Library's delivery waits for the count (`day_open`).
  const waits = (g: Segment) => open !== undefined && g.field === "place" && g.state !== "present";
  const known = (segs: ReadonlyArray<Segment>) =>
    segs.map((g): Segment => (waits(g) ? { text: "", field: "place", state: "unknown" } : g));
  if (fill === undefined) return { name: known(render(0, last, { ...item, ...list })) };
  const name = render(fill.at + 1, last, { ...item, ...list });
  // The list's own fields alone: the same list gets the same
  // folder whichever entry renders it, offer or not.
  const own = listFields(fill.o).fields;
  const under = render(
    0,
    fill.at,
    {
      ...ownFields(fill.o, levels[fill.at]!),
      ...(own.list === undefined ? {} : { list: own.list }),
      list_id: own.list_id!,
      ...(list.place === undefined ? {} : { place: list.place }),
    },
    false,
  );
  return { name: known(name), under: { list: fill.o.list, name: known(under) } };
};

const madeOf = (kind: string): Made | undefined =>
  kind === "video" ||
  kind === "audio" ||
  kind === "picture" ||
  kind === "images" ||
  kind === "documents" ||
  kind === "files" ||
  kind === "subtitles" ||
  kind === "transcript"
    ? kind
    : undefined;

// What an item lacks of the kind asked, which a reason that the item has
// none of it names (`kind_missing`, `wrong_kind`): a video whose item has
// the picture, such as a silent clip, lacks the sound alone; otherwise
// the kind asked.
export const lackedOf = <K extends string>(kind: K, has: ReadonlyArray<string>): K | "audio" =>
  kind === "video" && has.includes("picture") ? "audio" : kind;
// A `wrong_kind` reason's params, naming what the item lacks.
export const wrongKindParams = <K extends string, H extends string>(w: {
  readonly kind: K;
  readonly has: ReadonlyArray<H>;
}) => ({ kind: lackedOf(w.kind, w.has), has: w.has });

// The concrete kind an item makes under `kind`: the kind itself when the
// item has every part it takes; as served, or an Automatic kind the item
// lacks (`steered`), what the item serves.  A binding kind (set or
// built-in) the item lacks, or an item with no media part, makes none:
// the task asks what to make of it, or, with no part of any kind, fails
// (`wrong_kind`, or `tool_refused` where `SiteOffer` carries one), and a
// list's walk turns the entry away.
// `takes`: the part kinds it takes, its kind's, or as served every media
// part, which beside images means the documents too, as a post's attached
// files; a timed output never meets either, since a post with any video is
// a list (see docs/adr/0010-items-keyed-by-site-id.md).
type Under =
  | { readonly made: Made; readonly steered: boolean; readonly takes: ReadonlyArray<PartKind> }
  | { readonly wrongKind: { readonly kind: KindValue; readonly has: ReadonlyArray<Made> } };
// `sole`: a kind the item lacks takes the item's one other kind, whatever
// set it (`Known.brought`).
const under = (
  kind: { readonly value: KindValue; readonly source: Source },
  held: Held,
  sole = false,
): Under => {
  const wrong = { wrongKind: { kind: kind.value, has: kindsOf(held) } };
  const served = (made: Made, steered: boolean) => ({
    made,
    steered,
    takes:
      made === "images" || made === "documents"
        ? (["image", "document"] as const).filter((k) => held.has(k))
        : partKindsOf[made],
  });
  if (kind.value === "as_served") {
    const made = servedAs(held);
    return made === undefined ? wrong : served(made, false);
  }
  // Any other file, as it is, is a document too where the item is nothing else.
  const own =
    kind.value === "files" && servedAs(held) === "documents" ? "documents" : madeOf(kind.value);
  if (own !== undefined && holdsFor(own, held))
    return { made: own, steered: false, takes: partKindsOf[own] };
  if (kind.source !== "automatic" && !sole) return wrong;
  const made = servedAs(held);
  return made === undefined ? wrong : served(made, true);
};

// The filters on parts (ARCHITECTURE.md, Lists, "Each entry filter is an
// ordinary choice": a file field judges parts): the offer less the parts
// they turn away.  Its formats stay: a plan picks each for the parts it
// needs, never for what else it carries.  `filter.media` keeps, for `video`, pictures and, beside
// a picture, the item's sound; for `audio` sound; for `image` and
// `document` theirs; it never judges subtitle tracks.  `filter.language` a sound
// or subtitle track by its language, a base code taking its regional
// variants.  A part the offer says too little of stays, so a guess never
// drops one.  `by`: the filters that turned a part away, in key order.
type MediaFilter = "video" | "audio" | "image" | "document";
// Whether `filter.media` keeps a part of an item that has a picture or
// not (`picture`), as `narrow` says.
const keepsMedia =
  (media: ReadonlyArray<MediaFilter> | undefined, picture: boolean) =>
  (p: { readonly kind: PartKind }) =>
    media === undefined ||
    p.kind === "subtitle" ||
    (p.kind === "picture" && media.includes("video")) ||
    (p.kind === "sound" && (media.includes("audio") || (picture && media.includes("video")))) ||
    (p.kind === "image" && media.includes("image")) ||
    (p.kind === "document" && media.includes("document"));
// The filters on parts, and `offer` narrowed by those of them in `on` that
// `choices` sets.
const partFilters: ReadonlyArray<ChoiceKey> = ["filter.media", "filter.language"];
// The filters that read the item's offer: the ones on parts, and the size of
// what they leave to download (`resolveAll`, "A size").
const offerFilters: ReadonlyArray<ChoiceKey> = [...partFilters, "filter.size"];
const narrowUnder = (
  offer: Offer,
  choices: Plan["choices"],
  on: ReadonlyArray<ChoiceKey> = partFilters,
) => {
  const v = <A>(key: ChoiceKey) =>
    on.includes(key) ? (choices[key]?.value as A | undefined) : undefined;
  return narrow(offer, v("filter.media"), v("filter.language"));
};
const narrow = (
  offer: Offer,
  media: ReadonlyArray<MediaFilter> | undefined,
  languages: ReadonlyArray<string> | undefined,
): { readonly offer: Offer; readonly by: ReadonlyArray<ChoiceKey> } => {
  const byMedia = keepsMedia(
    media,
    offer.parts.some((p) => p.kind === "picture"),
  );
  const byLanguage = (p: Part) => {
    const l = p.language;
    if (languages === undefined || l === undefined) return true;
    if (p.kind !== "sound" && p.kind !== "subtitle") return true;
    return languages.some((c) => takesLanguage(c, l));
  };
  const judges = [
    ["filter.media", byMedia],
    ["filter.language", byLanguage],
  ] as const;
  const by = judges.filter(([, keeps]) => offer.parts.some((p) => !keeps(p))).map(([k]) => k);
  if (by.length === 0) return { offer, by };
  return {
    offer: { ...offer, parts: offer.parts.filter((p) => judges.every(([, k]) => k(p))) },
    by,
  };
};

// The concrete kind a set of parts makes, as Library records a result's.
export const madeFrom = (parts: ReadonlyArray<string>): Made | undefined => {
  const k = (p: string) => parts.some((x) => x.startsWith(p));
  return k("picture") && k("sound")
    ? "video"
    : k("sound")
      ? "audio"
      : k("picture")
        ? "picture"
        : k("image")
          ? "images"
          : k("document")
            ? "documents"
            : k("file")
              ? "files"
              : k("subtitle")
                ? "subtitles"
                : undefined;
};

// Whether the item has two chapters or more, which Split splits it into: for
// a part, those it overlaps, since the file holds no others.  A part not yet
// given (asked) counts the whole item's.
const hasChapters = (offer: Offer, range: Range | undefined): boolean => {
  const chapters = offer.chapters ?? [];
  if (range === undefined) return chapters.length >= 2;
  const kept = [{ from: range.from ?? 0, ...(range.to === undefined ? {} : { to: range.to }) }];
  return (
    // A last chapter with no end runs to the media's, which is unknown here.
    filledChapters(chapters, offer.duration ?? Number.POSITIVE_INFINITY).filter(
      (c) => mapSpan(kept, c.start, c.end) !== undefined,
    ).length >= 2
  );
};
// What else a choice acting depends on: a section taken, SponsorBlock
// covering the output, and the switches a setting belongs to (an extra's
// settings act only while it is on, SponsorBlock's categories only while
// its mode isn't off), and whether the item has subtitle tracks to embed.
export interface Acts {
  readonly section: boolean;
  readonly sponsorBlock: boolean;
  readonly sponsorBlockOn: boolean;
  readonly sponsorBlockCuts: boolean; // its mode is cut
  readonly noSegmentTypes: boolean; // sponsorBlock.categories names none, and no question asks them or the mode
  readonly subtitleFiles: boolean; // extras.subtitles
  readonly embedSubtitles: boolean; // embed.subtitles
  readonly subtitleText: boolean; // extras.subtitleText
  readonly exactTracks: boolean; // subtitles.tracks set: the languages and sources give way
  readonly noLanguages: boolean; // subtitles.languages names none, and no question asks them
  readonly subtitles: boolean; // the item has subtitle tracks, machine-translated ones aside
  readonly words: boolean; // sound alone keeps its subtitles' text (`kindActs`)
  readonly convertible: boolean; // quality.codec names a codec Convert makes
  readonly capped: boolean; // quality.frameRate is a cap, which Convert brings a picture down to
  readonly converting: boolean; // convert.missing is on, or asked
  readonly embedCover: boolean; // embed.cover is on, or asked
  // An audio file's type is one its sound is encoded for at a bitrate, or
  // asked.  A video's sound follows its picture's file, so there it may be.
  readonly soundBitrate: boolean;
  readonly chapters: boolean; // the item has two chapters or more, which Split splits it into
  readonly splitting: boolean; // split.chapters is on, or asked
  // The part kinds the output takes (`under`): a container choice acts on
  // the parts it packs, so as served's images beside documents meet both.
  readonly takes: ReadonlyArray<PartKind>;
}
// Whether a choice acts on this item, from the output it makes and `on`;
// the rest are absent from the plan.
export const actsOn = (key: string, made: Made, on: Acts): boolean => {
  // The kind's own rule first (kindUses.ts); what follows is the offer's.
  if (!kindActs(key, made, on.takes, on.words)) return false;
  // SponsorBlock never acts on a section.
  if (key === "sponsorBlock.mode")
    return on.sponsorBlock && !(on.sponsorBlockOn && on.noSegmentTypes);
  if (key.startsWith("sponsorBlock.")) return on.sponsorBlock && on.sponsorBlockOn;
  // Subtitle files and embedding share the languages and sources; the
  // format and place are the files'.
  if ((key === "subtitles.languages" || key === "subtitles.sources") && on.exactTracks)
    return false;
  // No languages act: they are what makes nothing.
  if (key === "subtitles.languages" && on.noLanguages) return true;
  if (key.startsWith("subtitles."))
    return (
      made === "subtitles" ||
      on.subtitleFiles ||
      ((on.embedSubtitles || on.subtitleText) &&
        (key === "subtitles.languages" ||
          key === "subtitles.sources" ||
          key === "subtitles.tracks"))
    );
  switch (key) {
    // Convert makes H.264, H.265 or AV1, never VP9 nor Best, and brings any
    // picture's frame rate down to a cap; its quality and speed act only
    // while it does.
    case "convert.missing":
      return on.convertible || on.capped;
    case "convert.quality":
    case "convert.speed":
      return (on.convertible || on.capped) && on.converting;
    // Only an audio file's cover is cropped: a video's and the thumbnail
    // file stay as served.
    case "cover.shape":
      return on.embedCover;
    case "audioBitrate":
      return made !== "audio" || on.soundBitrate;
    case "split.chapters":
      return on.chapters;
    case "split.keepWhole":
      return on.chapters && on.splitting;
    case "extras.subtitles":
    case "extras.subtitleText":
      return !on.noLanguages;
    case "embed.subtitles":
      return on.subtitles && !on.noLanguages;
    case "embed.showSubtitles":
      return on.subtitles && !on.noLanguages && on.embedSubtitles;
    // Every cut follows it: a section's, SponsorBlock's segments' and the
    // split into chapters.
    case "cut":
      return (
        on.section || (on.chapters && on.splitting) || (on.sponsorBlock && on.sponsorBlockCuts)
      );
    default:
      return true;
  }
};

// Why a choice `actsOn` says doesn't act, doesn't: the first of what it
// reads that fails, the kind's parts before a switch.
const inactiveWhy = (key: string, made: Made, on: Acts): InactiveWhy => {
  const kind = { code: "not_for_kind", params: { kind: made } } as const;
  if (!kindActs(key, made, on.takes, on.words)) return kind;
  if (key.startsWith("sponsorBlock."))
    return on.section
      ? { code: "on_a_part" }
      : !on.sponsorBlock
        ? { code: "not_covered" }
        : key === "sponsorBlock.mode"
          ? { code: "no_segment_types" }
          : { code: "needs_choice", params: { choice: "sponsorBlock.mode" } };
  if (key.startsWith("subtitles.")) {
    const subtitlesOn =
      made === "subtitles" || on.subtitleFiles || on.embedSubtitles || on.subtitleText;
    if (
      (key === "subtitles.languages" || key === "subtitles.sources") &&
      on.exactTracks &&
      subtitlesOn
    )
      return { code: "replaced", params: { choice: "subtitles.tracks" } };
    return key === "subtitles.format" || key === "subtitles.place"
      ? { code: "needs_choice", params: { choice: "extras.subtitles" } }
      : { code: "subtitles_off" };
  }
  if (key.startsWith("convert."))
    return !on.convertible && !on.capped
      ? { code: "no_convert_codec" }
      : { code: "needs_choice", params: { choice: "convert.missing" } };
  if (key === "cover.shape") return { code: "needs_choice", params: { choice: "embed.cover" } };
  if (key === "audioBitrate") return { code: "no_sound_bitrate" };
  if (key.startsWith("split."))
    return !on.chapters
      ? { code: "no_chapters" }
      : { code: "needs_choice", params: { choice: "split.chapters" } };
  switch (key) {
    case "extras.subtitles":
    case "extras.subtitleText":
      return { code: "no_subtitle_languages" };
    case "embed.subtitles":
      return { code: on.subtitles ? "no_subtitle_languages" : "no_subtitles" };
    case "embed.showSubtitles":
      return !on.subtitles
        ? { code: "no_subtitles" }
        : on.noLanguages
          ? { code: "no_subtitle_languages" }
          : { code: "needs_choice", params: { choice: "embed.subtitles" } };
    case "cut":
      return { code: "no_cut" };
    default:
      return kind;
  }
};

// The switches: the answers whose value decides whether other choices act,
// each with what its value sets of what `actsOn` reads (the kind: what is
// made).  A value unset reads as `null`.  A question asks them over their
// options, a section over unset or taken (`set`: any value sets it).  Each
// comes before every setting it switches in `choiceMessages`, the order a
// question asks in (ARCHITECTURE.md, Questions).
type Switched = Omit<
  Acts,
  "sponsorBlock" | "noSegmentTypes" | "subtitles" | "words" | "noLanguages" | "chapters" | "takes"
> & {
  readonly kind: string;
  readonly range: Range | undefined; // the part taken, when it is given
};
// The codecs Convert makes, by `quality.codec`'s values.
export const convertTargets = { h264: "h264", h265: "hevc", av1: "av1" } as const;
export type ConvertTarget = (typeof convertTargets)[keyof typeof convertTargets];
/**
 * The codec a picture held in `codec` is made in when only its frame rate
 * makes Convert re-encode it.  H.264, H.265 and AV1 stay what they are: a
 * less efficient codec would make the file larger than the download.  Any
 * other is AV1 where a graphics card here makes it (`cards`), which is no
 * larger; else H.264, which plays everywhere, where the file type holds it and
 * nothing of the picture is lost (`deep`: HDR or more than 8 bits); else
 * H.265; and AV1 on the processor, which fewer players take, only where
 * neither goes in.
 */
export const rateCodec = (
  codec: string | undefined,
  o: {
    readonly deep: boolean;
    readonly cards: ReadonlyArray<string>;
    readonly container: string | undefined; // set by a layer, else `auto` or absent
  },
): ConvertTarget => {
  if (codec === "hevc" || codec === "av1" || (codec === "h264" && !o.deep)) return codec;
  const holds = (to: ConvertTarget) =>
    o.container === undefined ||
    o.container === "auto" ||
    fits(o.container as Container, to) === "copy";
  if (o.cards.includes("av1")) return "av1";
  if (!o.deep && holds("h264")) return "h264";
  return holds("hevc") ? "hevc" : "av1";
};
// Whether an audio file of this type (`container.audio`) has its sound encoded at a bitrate.
const hasBitrate = (type: unknown) => type === "m4a" || type === "mp3" || type === "opus";
const convertible = (v: unknown) => typeof v === "string" && Object.hasOwn(convertTargets, v);
/**
 * The codec Convert makes the picture of an output `made` in, under these
 * resolved choices; none when it makes no picture or Convert is off.
 * `begin` judges having by it (ARCHITECTURE.md, Library, "A result has a
 * kind"), and so does a list's completeness.
 */
export const convertCodecOf = (
  choices: { readonly [key: string]: { readonly value?: unknown } | undefined },
  made: string | undefined,
): string | undefined => {
  const codec = choices["quality.codec"]?.value;
  return (made === "video" || made === "picture") &&
    convertible(codec) &&
    choices["convert.missing"]?.value === true
    ? convertTargets[codec as keyof typeof convertTargets]
    : undefined;
};
/**
 * What these resolved choices make each of a list's downloads (the contract's
 * `Each`), before any is looked up; none for a kind that may be several
 * things or has no quality.  It says only what holds whatever the site
 * serves: a codec where Convert makes it, and never WebM, which a picture
 * that doesn't fit it replaces.
 */
export const eachOf = (choices: Parameters<typeof convertCodecOf>[0]) => {
  const kind = choices["kind"]?.value;
  if (kind === "audio") {
    const set = choices["container.audio"]?.value;
    const container = set === "auto" ? undefined : (set as string | undefined);
    return {
      kind,
      ...(container === undefined ? {} : { container }),
      message: ["Audio only", ...(container === undefined ? [] : [fileTypeOf(container)])].join(
        ", ",
      ),
    };
  }
  if (kind !== "video" && kind !== "picture") return undefined;
  const height = capOf(choices["quality.height"]?.value);
  const codec = convertCodecOf(choices, kind);
  const set = choices["container.video"]?.value;
  const container = set === "mp4" || set === "mkv" ? set : undefined;
  return {
    kind,
    ...(height === undefined ? {} : { height }),
    ...(codec === undefined ? {} : { codec }),
    ...(container === undefined ? {} : { container }),
    message: [
      `Each video${kind === "picture" ? ", without sound" : ""}: ${height === undefined ? "best quality" : `up to ${height}p`}`,
      ...(codec === undefined ? [] : [codecLabels[codec] ?? codec]),
      ...(container === undefined ? [] : [fileTypeOf(container)]),
    ].join(", "),
  };
};
const fileTypeOf = (container: string) => (container === "opus" ? "Opus" : container.toUpperCase());
/**
 * The frame-rate cap Convert brings a picture of an output `made` down to,
 * under these resolved choices; none when it makes no picture, Convert is off
 * or nobody set a cap.
 */
export const convertRateOf = (
  choices: Parameters<typeof convertCodecOf>[0],
  made: string | undefined,
): number | undefined =>
  (made === "video" || made === "picture") && choices["convert.missing"]?.value === true
    ? capOf(choices["quality.frameRate"]?.value)
    : undefined;
/**
 * Whether Convert, under these resolved choices, re-encodes the picture
 * `held`: never for a codec or a frame rate that is unknown, so a file whose
 * own went unrecorded is never said to need it.
 */
export const convertsPicture = (
  choices: Parameters<typeof convertCodecOf>[0],
  made: string | undefined,
  held: { readonly codec?: string | undefined; readonly frameRate?: number | undefined },
): boolean => {
  const to = convertCodecOf(choices, made);
  return (
    (to !== undefined && held.codec !== undefined && held.codec !== to) ||
    overCap(held.frameRate, convertRateOf(choices, made))
  );
};
// `affects`: the choices whose acting what it sets can change, which
// `actsOn` reads it for; a question weighs only those switches for each
// choice, so a switch adds no answers to try for the choices it can't
// change.
const subtitleKeys = (k: string) => k.startsWith("subtitles.");
const switches: {
  readonly [key: string]: {
    readonly sets: (v: unknown) => Partial<Switched>;
    readonly set?: true;
    readonly affects: (key: string) => boolean;
  };
} = {
  kind: { sets: (v) => ({ kind: v === null ? "as_served" : String(v) }), affects: () => true },
  "section.range": {
    sets: (v) => ({
      section: v !== null,
      range: typeof v === "object" && v !== null ? (v as Range) : undefined,
    }),
    set: true,
    affects: (k) =>
      k === "embed.chapters" ||
      k === "cut" ||
      k.startsWith("sponsorBlock.") ||
      k.startsWith("split."),
  },
  "embed.subtitles": {
    sets: (v) => ({ embedSubtitles: v === true }),
    affects: (k) => subtitleKeys(k) || k === "embed.showSubtitles",
  },
  "extras.subtitles": { sets: (v) => ({ subtitleFiles: v === true }), affects: subtitleKeys },
  "extras.subtitleText": {
    sets: (v) => ({ subtitleText: v === true }),
    affects: subtitleKeys,
  },
  "subtitles.tracks": {
    sets: (v) => ({ exactTracks: v !== null }),
    set: true,
    affects: (k) => k === "subtitles.languages" || k === "subtitles.sources",
  },
  "sponsorBlock.mode": {
    sets: (v) => ({ sponsorBlockOn: v !== null && v !== "off", sponsorBlockCuts: v === "cut" }),
    affects: (k) => k === "cut" || k.startsWith("sponsorBlock."),
  },
  "quality.codec": {
    sets: (v) => ({ convertible: convertible(v) }),
    affects: (k) => k.startsWith("convert."),
  },
  "quality.frameRate": {
    sets: (v) => ({ capped: typeof v === "number" }),
    affects: (k) => k.startsWith("convert."),
  },
  "convert.missing": {
    sets: (v) => ({ converting: v === true }),
    affects: (k) => k === "convert.quality" || k === "convert.speed",
  },
  "container.audio": {
    sets: (v) => ({ soundBitrate: hasBitrate(v) }),
    affects: (k) => k === "audioBitrate",
  },
  "embed.cover": { sets: (v) => ({ embedCover: v === true }), affects: (k) => k === "cover.shape" },
  "split.chapters": {
    sets: (v) => ({ splitting: v === true }),
    affects: (k) => k === "split.keepWhole" || k === "cut",
  },
};
// What the switches' values set, each read by `value` (`null`: unset). A question over an offer
// asks this hundreds of times, so one object is filled, not one made per switch.
const switchList = Object.entries(switches);
const switchedBy = (value: (key: string) => unknown): Switched => {
  const s: Switched = {
    kind: "as_served",
    range: undefined,
    section: false,
    sponsorBlockOn: false,
    sponsorBlockCuts: false,
    soundBitrate: false,
    subtitleFiles: false,
    embedSubtitles: false,
    subtitleText: false,
    exactTracks: false,
    convertible: false,
    capped: false,
    converting: false,
    embedCover: false,
    splitting: false,
  };
  for (const [key, w] of switchList) Object.assign(s, w.sets(value(key)));
  return s;
};

// A switch a question asks, with its answers.
interface AskedSwitch {
  readonly key: string;
  readonly values: ReadonlyArray<unknown>;
}
// Every way to pick one answer to each switch `asked`, as indexes into their
// answers, the last switch's changing fastest, and what each of `all` makes,
// `under`, in the same order.  One is shared by every choice these switches
// can switch, dozens in a question.
interface Ways<U> {
  readonly asked: ReadonlyArray<AskedSwitch>;
  readonly all: ReadonlyArray<ReadonlyArray<number>>;
  readonly under: ReadonlyArray<U>;
}
const waysOver = <U>(
  asked: ReadonlyArray<AskedSwitch>,
  makes: (answers: ReadonlyMap<string, unknown>) => U,
): Ways<U> => {
  const all = asked.reduce<Array<Array<number>>>(
    (acc, s) => acc.flatMap((a) => s.values.map((_, j) => [...a, j])),
    [[]],
  );
  return {
    asked,
    all,
    under: all.map((way) => makes(new Map(asked.map((s, n) => [s.key, s.values[way[n]!]])))),
  };
};
// When `key` acts (`acts`), over the answers to the other switches the
// question asks: `false` under none, so it isn't asked; `true` under every
// one; else the terms of its `actsWhile`.  Each term grows from an answer
// set it acts under to as many of each switch's answers as keep it
// acting, so a switch it ignores drops out and terms that differ in one
// switch are one.  The terms name the other asked switches that can
// switch it (`affects`); that they name only prompts asked before this one
// rests on `choiceMessages` putting each switch before the settings it
// switches.
const actsWhileOf = <U>(
  key: string,
  asked: ReadonlyArray<AskedSwitch>,
  ways: (asked: ReadonlyArray<AskedSwitch>) => Ways<U>,
  acts: (key: string, under: U) => boolean,
): boolean | ReadonlyArray<ReadonlyArray<ActsWhen>> => {
  const {
    asked: others,
    all,
    under,
  } = ways(asked.filter((s) => s.key !== key && switches[s.key]?.affects(key) !== false));
  const met = under.map((u) => acts(key, u));
  if (!met.includes(true)) return false;
  if (!met.includes(false)) return true;
  // How far apart two ways are that differ by one answer to a switch.
  const strides = others.map((_, n) =>
    others.slice(n + 1).reduce((k, s) => k * s.values.length, 1),
  );
  const terms: Array<Array<Set<number>>> = [];
  // Whether every way within the term, with only answer `j` to switch `n`, acts.
  const holds = (t: ReadonlyArray<ReadonlySet<number>>, n: number, j: number) => {
    const from = (at: number, way: number): boolean => {
      if (at === t.length) return met[way]!;
      if (at === n) return from(at + 1, way + j * strides[at]!);
      for (const a of t[at]!) if (!from(at + 1, way + a * strides[at]!)) return false;
      return true;
    };
    return from(0, 0);
  };
  for (const [way, a] of all.entries()) {
    if (!met[way] || terms.some((t) => t.every((s, n) => s.has(a[n]!)))) continue;
    const t = a.map((j) => new Set([j]));
    for (const [n, s] of others.entries())
      for (const j of s.values.keys()) if (!t[n]!.has(j) && holds(t, n, j)) t[n]!.add(j);
    terms.push(t);
  }
  return terms.map((t) =>
    others.flatMap((s, n): Array<ActsWhen> => {
      const on = [...t[n]!].sort((x, y) => x - y);
      if (on.length === s.values.length) return [];
      const values = on.map((j) => s.values[j]);
      return switches[s.key]?.set === true && !values.includes(null)
        ? [{ choice: s.key }]
        : [{ choice: s.key, values }];
    }),
  );
};

// A prompt's options from the offer: its kinds, its pictures' heights and
// frame rates, its formats, sound tracks and subtitle languages; else the
// values of a choice with few (an enum, a switch); none for open values.
const formatLabel = (f: Format) => {
  const size = pictureSize(f);
  return (
    [
      size === undefined ? undefined : `${size}p`,
      f.frameRate !== undefined && f.frameRate > 31 ? `${Math.round(f.frameRate)} fps` : undefined,
      f.videoCodec,
      f.audioCodec,
      f.container,
    ]
      .filter((x) => x !== undefined)
      .join(" ") || f.id
  );
};
// ---- The formats prompt's sound tiles (these decide which exact formats
// a client sends, so every client reads them here).  Per sound track, among the
// formats that carry it alone: a streamed copy (one the site serves in
// pieces, or with no named codec) is left out while the track has another
// format, unless it is kept (`keep`: the person's pick or the plan's);
// copies alike in codec, file type, bitrate (to the kbit/s), channels,
// sample rate, levelled sound and streaming are one tile, shown as a kept
// copy, else one with a size; a levelled copy (DRC, YouTube's Stable
// volume) within 3 kbit/s of a plain one of the same codec and file type is
// that tile's twin (`detail.twin`), else a tile of its own, its `detail.drc`
// set as every format's is.  Each tile says,
// for each other track, the format a pick of it gives that track: the
// same codec at the nearest bitrate, the higher on a tie, else the nearest
// of any codec (`detail.others`, with the twin where that track has one).
const kbps = (f: Format) => Math.round((f.audioBitrate ?? f.bitrate ?? 0) / 1000);
interface SoundTile {
  readonly shown: Format;
  readonly twin?: Format;
  readonly copies: ReadonlyArray<string>;
}
const soundTiles = (
  o: Offer,
  part: string,
  keep: ReadonlySet<string>,
): ReadonlyArray<SoundTile> => {
  const fs = o.formats.filter((f) => f.carries.length === 1 && f.carries[0] === part);
  const streamed = (f: Format) => f.segmented === true || f.audioCodec === undefined;
  const whole = fs.filter((f) => !streamed(f));
  const shown = whole.length === 0 ? fs : fs.filter((f) => !streamed(f) || keep.has(f.id));
  const sig = (f: Format) =>
    [
      f.audioCodec,
      f.container,
      kbps(f),
      f.channels,
      f.sampleRate,
      f.drc === true,
      streamed(f),
    ].join();
  const folded = new Map<string, Array<Format>>();
  for (const f of shown) folded.set(sig(f), [...(folded.get(sig(f)) ?? []), f]);
  const tiles = [...folded.values()].map((copies) => ({
    shown:
      copies.find((f) => keep.has(f.id)) ??
      copies.find((f) => bytesOf(f) !== undefined) ??
      copies[0]!,
    copies: copies.map((f) => f.id),
  }));
  const plain = tiles.filter((t) => t.shown.drc !== true);
  const twins = new Map<SoundTile["shown"], Format>();
  const own: Array<SoundTile> = [];
  for (const t of tiles.filter((x) => x.shown.drc === true)) {
    const of = plain.find(
      (p) =>
        !twins.has(p.shown) &&
        p.shown.audioCodec === t.shown.audioCodec &&
        p.shown.container === t.shown.container &&
        Math.abs(kbps(p.shown) - kbps(t.shown)) <= 3,
    );
    if (of === undefined) own.push(t);
    else twins.set(of.shown, t.shown);
  }
  return [
    ...plain.map((t) => {
      const twin = twins.get(t.shown);
      return twin === undefined ? t : { ...t, twin };
    }),
    ...own,
  ];
};
const nearestTile = (tiles: ReadonlyArray<SoundTile>, to: Format): SoundTile | undefined => {
  const same = tiles.filter((t) => t.shown.audioCodec === to.audioCodec);
  const pool = same.length > 0 ? same : tiles;
  return pool.reduce<SoundTile | undefined>((a, b) => {
    if (a === undefined) return b;
    const da = Math.abs(kbps(a.shown) - kbps(to));
    const db = Math.abs(kbps(b.shown) - kbps(to));
    return db < da || (db === da && kbps(b.shown) > kbps(a.shown)) ? b : a;
  }, undefined);
};
const fieldsOf = (f: Format) =>
  Object.fromEntries(
    Object.entries({ ...f, pictureSize: pictureSize(f) }).filter(
      ([k, v]) => v !== undefined && k !== "demoted",
    ),
  );
// The formats prompt's options: every format but a machine-translated
// subtitle track's, which Arroxy never takes, and the sound tiles in place
// of the formats that carry one sound track alone.
const formatOptions = (o: Offer, keep: ReadonlySet<string>): ReadonlyArray<PromptOption> => {
  const sounds = o.parts.filter((p) => p.kind === "sound").map((p) => p.id);
  const translated = new Set(o.parts.filter((p) => p.translated === true).map((p) => p.id));
  const tilesOf = new Map(sounds.map((s) => [s, soundTiles(o, s, keep)]));
  const soundOnly = (f: Format) => f.carries.length === 1 && sounds.includes(f.carries[0]!);
  return [
    ...o.formats
      .filter((f) => !soundOnly(f) && !f.carries.some((c) => translated.has(c)))
      .map((f) => ({
        value: [{ format: f.id, parts: f.carries }],
        message: formatLabel(f),
        detail: fieldsOf(f),
      })),
    ...sounds.flatMap((part) =>
      tilesOf.get(part)!.map((t) => {
        const others = Object.fromEntries(
          sounds.flatMap((q) => {
            if (q === part) return [];
            const n = nearestTile(tilesOf.get(q)!, t.shown);
            return n === undefined
              ? []
              : [[q, { format: n.shown.id, ...(n.twin === undefined ? {} : { drc: n.twin.id }) }]];
          }),
        );
        return {
          value: [{ format: t.shown.id, parts: [part] }],
          message:
            kbps(t.shown) > 0
              ? `${kbps(t.shown)} kbit/s ${formatLabel(t.shown)}`
              : formatLabel(t.shown),
          detail: {
            ...fieldsOf(t.shown),
            part,
            ...(t.twin === undefined ? {} : { twin: t.twin.id }),
            ...(t.copies.length > 1 ? { copies: t.copies } : {}),
            ...(Object.keys(others).length === 0 ? {} : { others }),
          },
        };
      }),
    ),
  ];
};

const optionsOf = (
  key: string,
  offer: Offer,
  off: OffParts,
  keep: ReadonlySet<string> = new Set(),
): ReadonlyArray<PromptOption> | undefined => {
  const values = choiceOptions[key]?.filter(
    (o) => isBuilt(key, o.value) && !offChoice(off, key, o.value),
  );
  const kindOf = (id: string) => offer.parts.find((p) => p.id === id)?.kind;
  const languages = (k: PartKind) => [
    ...new Set(
      offer.parts.flatMap((p) =>
        p.kind === k && p.translated !== true && p.language !== undefined ? [p.language] : [],
      ),
    ),
  ];
  switch (key) {
    case "kind":
      return values?.filter(
        (o) => o.value === "as_served" || kindsOf(heldOf(offer, off)).includes(o.value as Made),
      );
    case "quality.height":
    case "quality.frameRate": {
      const height = key === "quality.height";
      const caps = [
        ...new Set(
          offer.formats
            .filter((f) => f.carries.some((c) => kindOf(c) === "picture"))
            .flatMap((f) => {
              const v = height ? pictureSize(f) : f.frameRate;
              return v === undefined ? [] : [Math.round(v)];
            }),
        ),
      ].sort((a, b) => b - a);
      return [
        ...caps.map((v) => ({
          value: v,
          message: height
            ? optionMessages.height.replace("{height}", String(v))
            : optionMessages.frameRate.replace("{frameRate}", String(v)),
        })),
        { value: "any", message: optionMessages.anyCap },
      ];
    }
    case "quality.formats":
      return formatOptions(offer, keep);
    case "soundTracks":
      return [
        { value: { _tag: "auto" }, message: optionMessages.soundAuto },
        { value: { _tag: "single" }, message: optionMessages.soundSingle },
        ...languages("sound").map((l) => ({
          value: { _tag: "selected", languages: [l] },
          message: l,
        })),
        { value: { _tag: "all" }, message: optionMessages.soundAll },
      ];
    case "subtitles.languages":
      return [
        { value: "auto", message: optionMessages.subtitlesAuto },
        { value: "spoken", message: optionMessages.subtitlesSpoken },
        ...languages("subtitle").map((l) => ({ value: [l], message: l })),
      ];
    // Each track the item serves, machine translations aside, as one track
    // to tick: those made by people first, then the automatic ones, each
    // group in the offer's order.
    case "subtitles.tracks":
      return offer.parts
        .filter((p) => p.kind === "subtitle" && p.translated !== true)
        .toSorted((a, b) => Number(a.automatic === true) - Number(b.automatic === true))
        .map((p) => {
          const language = p.language ?? "";
          return {
            value: [p.id],
            message: (p.automatic === true
              ? optionMessages.subtitleTrackAutomatic
              : optionMessages.subtitleTrack
            ).replace("{language}", language),
            detail: {
              part: p.id,
              ...(p.language === undefined ? {} : { language: p.language }),
              ...(p.automatic === true ? { automatic: true } : {}),
            },
          };
        });
    default:
      return values;
  }
};

// Whether a choice that is a list, such as the subtitle languages, is an empty one.
const namesNone = (choices: { readonly [key: string]: Choice }, key: ChoiceKey) => {
  const v = choices[key]?.value;
  return Array.isArray(v) && v.length === 0;
};
const capOf = (v: unknown) => (typeof v === "number" ? v : undefined);

// A list's task makes its list's own files, and nothing of the item's
// own parts, which its task for the item alone plans (ARCHITECTURE.md,
// Lists): its outputs and steps are the list's own files' alone, an NFO
// Media writes from the list's offer and a picture from the thumbnail step
// (ARCHITECTURE.md, Library types, "A list's own files"), which Tasks
// readies once its walk is complete, as an item's extras are once its
// media is.  The rest of the plan stays, such as `wrongKind`, which the
// walk reads for the list's own parts.
export const resolve = (layers: Layers, offer: Offer | undefined, known: Known): Plan => {
  const plan = resolveAll(layers, offer, known);
  if (offer?.list === undefined) return plan;
  const { outputs: _outputs, steps: _steps, thumbnail: _thumbnail, ...rest } = plan;
  const lf = plan.listFiles;
  if (lf === undefined) return rest;
  const image = lf.image;
  return {
    ...rest,
    outputs: [
      ...(lf.nfo === undefined
        ? []
        : [{ output: "list_files", part: "nfo", required: false, from: [] } as const]),
      ...(image === undefined
        ? []
        : [{ output: "list_files", part: "image", required: false, from: ["thumbnail"] } as const]),
    ],
    steps:
      image === undefined
        ? []
        : [
            {
              step: "thumbnail",
              main: false,
              wantedBy: ["extras.listFiles"],
              thumbnail: image.thumbnail,
            },
          ],
    ...(image === undefined ? {} : { thumbnail: image.thumbnail }),
  };
};
const madeOfFile = (file: NamedFile): Made => (file.sort === "document" ? "documents" : "files");
// The layers as a person's own link to a file reads them.  A profile and your
// defaults are made for media, so their kind isn't asked of a file, and a
// profile whose kind is another's gives no folder either; the file keeps its
// own name, so no pattern of theirs names it, and neither their library type
// nor their filters on parts judge it.  What the add or the task sets stands,
// and so does your defaults' folder, under the one set for files.
// `kind`: the kind not asked, which the plan tells as one that doesn't act.
const layersForFile = (
  layers: Layers,
  file: NamedFile,
): { readonly layers: Layers; readonly kind?: Resolved<unknown> } => {
  const made = madeOfFile(file);
  const isOther = (kind: unknown) => sets(kind) && kind !== "as_served" && kind !== made;
  const unread = (folder: boolean) => (key: string) =>
    key === "kind" ||
    key === "libraryType" ||
    isNamesKey(key) ||
    offerFilters.some((k) => k === key) ||
    (folder && key === "folder");
  const without = (values: Obj, drops: (key: string) => boolean): Obj =>
    Object.fromEntries(Object.entries(values).filter(([key]) => !drops(key)));
  const levels = levelsOf(layers, {}, "files");
  const from = (is: (layer: LayerCode) => boolean) =>
    giversOf(
      levels.filter((l) => is(l.layer)),
      "kind",
    )[0];
  const profileKind = from((l) => l === "profile");
  const kind = profileKind ?? from((l) => typeBound.has(l));
  const { profile, defaults } = layers;
  const drops = unread(isOther(profileKind?.value));
  return {
    layers: {
      ...layers,
      ...(profile === undefined
        ? {}
        : {
            profile: {
              ...profile,
              values: without(profile.values, drops),
              ...(profile.builtInValues === undefined
                ? {}
                : { builtInValues: without(profile.builtInValues, drops) }),
            },
          }),
      ...(defaults === undefined ? {} : { defaults: without(defaults, unread(false)) }),
      types: Object.fromEntries(
        Object.entries(layers.types).map(([type, values]) => [
          type,
          without(values, unread(false)),
        ]),
      ),
    },
    ...(kind !== undefined && isOther(kind.value) ? { kind } : {}),
  };
};
// The layers less what the off areas own, so what lies beneath gives it.
const onLayers = (layers: Layers, off: OffParts): Layers => {
  if (off.none) return layers;
  const on = (values: Obj) => onValues(values, off);
  const { profile, defaults, add, list, task, started } = layers;
  return {
    ...layers,
    ...(profile === undefined
      ? {}
      : {
          profile: {
            ...profile,
            values: on(profile.values),
            ...(profile.builtInValues === undefined
              ? {}
              : { builtInValues: on(profile.builtInValues) }),
          },
        }),
    ...(defaults === undefined ? {} : { defaults: on(defaults) }),
    types: Object.fromEntries(Object.entries(layers.types).map(([type, v]) => [type, on(v)])),
    ...(add === undefined ? {} : { add: on(add) }),
    ...(list === undefined ? {} : { list: list.map((l) => ({ ...l, values: on(l.values) })) }),
    ...(task === undefined ? {} : { task: on(task) }),
    ...(started === undefined ? {} : { started: on(started) }),
  };
};
// Subtitles only in Transcripts stay so while transcripts are off, and then
// come to nothing: what lies beneath would make files nobody asked for.
const onValues = (values: Obj, off: OffParts): Obj =>
  Object.fromEntries(
    Object.entries(values).filter(([k, v]) => k === "extras.subtitleText" || !offChoice(off, k, v)),
  );
const resolveAll = (all: Layers, offer: Offer | undefined, known: Known): Plan => {
  const given = onLayers(all, known.off);
  const file = directFile(offer);
  const forFile = file === undefined ? undefined : layersForFile(given, file);
  const layers = forFile?.layers ?? given;
  // The library type first, from every layer but the types' defaults; else
  // the stored pick, else a fresh one.  A file is Files whatever was stored,
  // which an Arroxy that knew no files picked.
  const picked =
    file === undefined && known.picked !== undefined && isLibraryType(known.picked)
      ? known.picked
      : pickType(offer, known);
  const pickedAs: Resolved<unknown> | undefined =
    picked === undefined ? undefined : { value: picked, layer: "shipped", source: "automatic" };
  // A started type the pick gave stays Automatic.
  const typeGivers = giversOf(
    levelsOf(layers, {}, "").filter((l) => l.layer !== "type_defaults" && l.layer !== "shipped"),
    "libraryType",
    pickedAs,
  );
  const typeOf = typeGivers[0] ?? pickedAs;
  const pending = typeOf === undefined;
  const type = typeof typeOf?.value === "string" ? typeOf.value : "general";
  const shipped = onValues(
    { ...shippedFor(type), ...(known.wantsSubtitles ? { "extras.subtitles": true } : {}) },
    known.off,
  );
  const levels = levelsOf(layers, shipped, type);
  const textKept = !known.off.choices.has("extras.subtitleText");
  const words = textKept && type !== "music";

  // The names of each level the type names; a level another type names
  // acts on nothing here.
  const own = new Set(typeLevels(type).map((l) => `names.${l.level}`));
  const keys = Object.keys(choiceMessages).filter(
    (k) => (own.has(k) || !isNamesKey(k)) && !known.off.choices.has(k),
  );
  const choices: Record<string, Choice> = {};
  const beside = known.beside?.set;
  const besideOr = (key: string, g: Resolved<unknown>, type: string): Reason =>
    g.layer === "add" &&
    beside !== undefined &&
    (key === "folder" || key === "libraryType") &&
    beside[key] !== undefined &&
    g.value === beside[key]
      ? { code: "beside_source" }
      : reasonOf(g, type);
  // The stretch an offer names (`Offer.section`, a clip's) is Arroxy's
  // pick for the part, beneath every layer a person sets, where the shipped
  // value stands: `none` over it gives the whole item, and unsetting a
  // person's part gives the stretch again. While that stretch is the part,
  // it is cut exactly.
  const offered = offer?.section;
  // A part a person set, or none, over it; the stretch a started step read
  // stays Arroxy's.
  const partTop =
    offered === undefined
      ? undefined
      : giversOf(levels, "section.range", {
          value: offered,
          layer: "shipped",
          source: "automatic",
        }).find((g) => g.layer !== "shipped");
  const ownPart = partTop !== undefined && partTop.source !== "automatic";
  const offerPicks: { readonly [key: string]: Resolved<unknown> } =
    offered === undefined
      ? {}
      : Object.fromEntries(
          Object.entries({
            "section.range": offered,
            ...(ownPart ? {} : { cut: "exact" }),
          }).map(([k, value]) => [
            k,
            { value, layer: "shipped" as const, source: "automatic" as const },
          ]),
        );
  for (const key of keys) {
    const step = readerOf(key)!;
    if (key === "libraryType") {
      const set = typeOf !== undefined && typeOf !== pickedAs && typeOf.source !== "automatic";
      const below = typeGivers[1] ?? pickedAs;
      choices[key] = {
        value: type,
        layer: typeOf?.layer ?? "shipped",
        ...(typeOf?.listTask === undefined ? {} : { listTask: typeOf.listTask }),
        source: typeOf?.source ?? "automatic",
        reason:
          set && typeOf !== undefined ? besideOr(key, typeOf, type) : { code: "planner_pick" },
        step,
        ...(pending ? { pending: true as const } : {}),
        ...(set && below !== undefined ? { beneath: below } : {}),
      };
      continue;
    }
    // An action keeps every sound track its file holds, whatever the profile or
    // the defaults take of a site's: those chose what to download, and a track
    // left out unseen is lost with the original.  Only the action's own layers
    // pick some of them.
    const everySound = key === "soundTracks" && known.beside !== undefined;
    const pick = everySound
      ? ({
          value: { _tag: "all" },
          layer: "shipped",
          source: "automatic",
        } satisfies Resolved<unknown>)
      : offerPicks[key];
    const from = everySound
      ? levels.filter((l) => l.layer === "started" || l.layer === "shipped" || isOwn(l))
      : levels;
    const given =
      pick === undefined
        ? giversOf(from, key)
        : [...giversOf(from, key, pick).filter((g) => g.layer !== "shipped"), pick];
    const top = given[0];
    if (!isBuilt(key)) {
      choices[key] = {
        layer: top?.layer ?? "shipped",
        ...(top?.listTask === undefined ? {} : { listTask: top.listTask }),
        source: top?.source ?? "automatic",
        reason: { code: "not_built" },
        step,
      };
      continue;
    }
    if (top === undefined) continue;
    // What unsetting the top giver gives, or, past a value a started step
    // read, which no edit unsets, the next giver: so in a draft of a layer
    // that sets the key (a download's `own`), what unsetting it there gives.
    const edited = top.layer === "started" ? 1 : 0;
    const next = given[edited]?.layer === "shipped" ? undefined : given[edited + 1];
    choices[key] = {
      ...(top.none ? { none: true as const } : { value: top.value }),
      layer: top.layer,
      ...(top.listTask === undefined ? {} : { listTask: top.listTask }),
      source: top.source,
      reason: top === pick ? { code: "planner_pick" } : besideOr(key, top, type),
      step,
      ...(pending && typeBound.has(top.layer) ? { pending: true as const } : {}),
      ...(next === undefined ? {} : { beneath: next }),
    };
  }
  // Whether the download itself, and no layer beneath it, gives a choice.
  const ownGives = (key: string) => levels.some((l) => isOwn(l) && gives(key, l.values?.[key]));
  // The filters on parts say what to download: an action takes its file whole,
  // unless it sets one itself.
  if (known.beside !== undefined) for (const k of offerFilters) if (!ownGives(k)) delete choices[k];
  // A link may turn out a list until its look-up, and an action that sets one
  // itself asks for it.
  if (
    offer !== undefined &&
    offer.list === undefined &&
    known.list !== true &&
    known.beside === undefined &&
    all.ofList !== true
  )
    delete choices["filter.language"];
  const namer = subtitlesNamedIn(levels);
  if (namer !== undefined && choices["extras.subtitles"]?.value !== true)
    choices["extras.subtitles"] = {
      value: true,
      layer: "shipped",
      source: "automatic",
      reason: { code: "subtitle_languages", params: { layer: namer.layer } },
      step: readerOf("extras.subtitles")!,
      ...(pending && typeBound.has(namer.layer) ? { pending: true as const } : {}),
    };
  const languages = choices["subtitles.languages"];
  if (languages !== undefined)
    choices["subtitles.languages"] = {
      ...languages,
      subtitles: subtitlesIn(levels, choices["kind"]?.value, words, textKept),
    };
  // Item or list acts only on a link that names both.
  const both = known.names === undefined || known.names === "both";
  if (!both) delete choices["itemOrList"];

  // What a question asks.  A choice is asked when the highest layer that
  // names it names `ask`.  The task is Interactive when the highest layer
  // that names `"*"` names `ask`, which its answer's `"*": "accepted"`
  // ends; then so is every choice Interactive covers, whoever set it,
  // unless the highest layer names it `accepted`.  What a started step
  // read is never asked.  Once the offer is known, a choice either names
  // is asked only when it acts on the item under some answer to the
  // switches the question asks (ARCHITECTURE.md, Questions), the rest as
  // the choices give them; before the offer, each is reported asked.
  // Item or list is asked
  // before the probe, since its answer decides what the probe gets, so its
  // prompt comes without an offer; what a list's walk reads is asked in
  // the list's question, never as an item's prompt.
  const starAt = levels.find((l) => l.layer !== "started" && l.values?.["*"] !== undefined);
  const star = starAt?.values?.["*"] === "ask" ? starAt : undefined;
  const whyOf = (l: Level, key: string): Reason =>
    l.source(key) === "built_in"
      ? { code: "built_in" }
      : { code: "layer", params: { layer: l.layer } };
  const topOf = (key: string) =>
    levels.find((l) => {
      const v = l.values?.[key];
      return v !== undefined && v !== "inherit";
    });
  const askedBy = (key: string, covered: boolean): Level | undefined => {
    const top = topOf(key);
    const v = top?.values?.[key];
    if (top?.layer === "started") return undefined;
    if (v === "ask") return top;
    if (v === "accepted" || isNone(key, v) || !covered) return undefined;
    return star;
  };
  // An asked choice no layer below gives a value has no preselection.
  const mark = (key: string, by: Level) => {
    const why = whyOf(by, key);
    const listTask = by.listTask === undefined ? {} : { listTask: by.listTask };
    const c = choices[key] ?? {
      layer: by.layer,
      ...listTask,
      source: by.source(key),
      reason: why,
      step: readerOf(key)!,
    };
    const set = (k: string) => topOf(k)?.values?.[k] === "ask";
    // A list's question asks a cut without its part (`listPrompts`).
    const withPart = key === "cut" && known.list !== true && set("section.range");
    const own = set(key) || withPart ? { own: true as const } : {};
    choices[key] = { ...c, asked: { layer: by.layer, ...listTask, why, ...own } };
  };
  const promptOf = (key: string, by: Level, options: ReadonlyArray<PromptOption> | undefined) => {
    const c = choices[key]!;
    return {
      key,
      ...(c.value === undefined
        ? {}
        : {
            preselected: {
              value: c.value,
              layer: c.layer,
              ...(c.listTask === undefined ? {} : { listTask: c.listTask }),
              source: c.source,
            },
          }),
      ...(options === undefined ? {} : { options }),
      why: whyOf(by, key),
      step: c.step,
      ...(c.asked?.own === true ? { own: true as const } : {}),
    };
  };
  let prompts: Array<Prompt> | undefined;
  let unasked: Plan["unasked"];
  if (offer === undefined) {
    for (const key of keys) {
      if (key === "itemOrList" && !both) continue;
      if (key === "names.list" && !inList(offer, known, choices["itemOrList"]?.value)) continue;
      const by = isBuilt(key) ? askedBy(key, false) : undefined;
      if (by === undefined) continue;
      mark(key, by);
      if (key === "itemOrList" && known.names === "both")
        (prompts ??= []).push(promptOf(key, by, choiceOptions[key]));
    }
  } else {
    const holds = heldOf(offer, known.off);
    const madeFor = (k: string) => {
      const m = k === "as_served" ? servedAs(holds) : madeOf(k);
      return m === undefined || !holdsFor(m, holds) ? servedAs(holds) : m;
    };
    const guess = madeFor(String(choices["kind"]?.value ?? "as_served"));
    const covers = known.sponsorBlock !== false;
    const asks = (key: ChoiceKey) =>
      askedBy(key, star !== undefined && !notInteractive(key)) !== undefined;
    const asksLanguages = asks("subtitles.languages");
    const noSegmentTypes =
      namesNone(choices, "sponsorBlock.categories") &&
      !asks("sponsorBlock.categories") &&
      !asks("sponsorBlock.mode");
    const switched = (key: string) => choices[key]?.value === true;
    // Whether a choice acts under these answers to the switches the
    // question asks, the rest as the choices give them.
    const actsAnswered = (key: string, u: ReturnType<typeof underAnswers>) =>
      u !== false && actsOn(key, u.made, u.under);
    const over = new Map<string, Ways<ReturnType<typeof underAnswers>>>();
    const ways = (of: ReadonlyArray<AskedSwitch>) => {
      const key = of.map((s) => s.key).join();
      const had = over.get(key) ?? waysOver(of, underAnswers);
      over.set(key, had);
      return had;
    };
    const underAnswers = (a: ReadonlyMap<string, unknown>) => {
      const at = (k: string) => (a.has(k) ? a.get(k) : (choices[k]?.value ?? null));
      const s = switchedBy(at);
      // What is made, as the plan decides it: from the parts the filters on parts leave.
      const filter = <A>(k: string) => (at(k) ?? undefined) as A | undefined;
      const parts = heldOf(
        narrow(offer, filter("filter.media"), filter("filter.language")).offer,
        known.off,
      );
      // A kind the parts lack is taken as served, as an automatic one is: a set one the plan
      // refuses, and the question that follows asks again, so it hides no prompt here.
      const made = under({ value: s.kind as KindValue, source: "automatic" }, parts);
      if ("wrongKind" in made) return false;
      return {
        made: made.made,
        under: {
          ...s,
          // Never on a section.
          sponsorBlock: covers && moving(made.made) && !s.section,
          noSegmentTypes,
          subtitles: holds.has("subtitle"),
          words,
          noLanguages:
            namesNone(choices, "subtitles.languages") && !s.exactTracks && !asksLanguages,
          chapters: hasChapters(offer, s.range),
          takes: made.takes,
        },
      };
    };
    // What declining a prompt about an extra writes: that extra off.
    const declineOf = (key: string): Prompt["decline"] => {
      if (key.startsWith("extras.")) return { [key]: false };
      if (key.startsWith("subtitles.") && guess !== "subtitles") {
        const off = subtitleSwitches.filter(switched);
        return off.length === 0 ? undefined : Object.fromEntries(off.map((k) => [k, false]));
      }
      if (key.startsWith("sponsorBlock.")) return { "sponsorBlock.mode": "off" };
      return undefined;
    };
    const named: Array<{ key: string; by: Level }> = [];
    for (const key of keys) {
      // What a walk reads is asked in its list's question (`listPrompts`),
      // never as an item's prompt; it is marked asked either way.
      if (walkKeys.has(key) && isBuilt(key)) {
        const by = askedBy(key, false);
        if (by !== undefined) mark(key, by);
        continue;
      }
      if (!isBuilt(key) || key === "itemOrList") continue;
      if (key === "names.list" && !inList(offer, known, choices["itemOrList"]?.value)) continue;
      if (known.beside !== undefined && servedPicks.has(key)) continue;
      // A file has one kind, so Interactive has nothing to ask of it.
      const covered = !notInteractive(key) && !(key === "kind" && file !== undefined);
      const by = askedBy(key, star !== undefined && covered);
      if (by !== undefined) named.push({ key, by });
    }
    // A part is asked with how it is cut, so an answer never sets a part
    // without its cut; the cut stays as the layers give it unless changed.
    const part = named.find((n) => n.key === "section.range");
    const cutAt = levels.find(
      (l) => l.values?.["cut"] !== undefined && l.values["cut"] !== "inherit",
    );
    const cutSettled = cutAt?.layer === "started" || cutAt?.values?.["cut"] === "accepted";
    if (part !== undefined && !cutSettled && !named.some((n) => n.key === "cut")) {
      const at = named.findIndex((n) => n.key === "section.range");
      named.splice(at + 1, 0, { key: "cut", by: part.by });
    }
    // The switches asked, each over its options and its value as it
    // stands; one that acts under no answer to the others isn't asked, and
    // its value stands.
    let asked: ReadonlyArray<AskedSwitch> = named.flatMap(({ key }) => {
      if (switches[key] === undefined) return [];
      if (switches[key].set === true) return [{ key, values: [null, true] }];
      const values = [...(optionsOf(key, offer, known.off)?.map((o) => o.value) ?? [])];
      const now = choices[key]?.value ?? null;
      if (!values.some((v) => JSON.stringify(v) === JSON.stringify(now))) values.push(now);
      return [{ key, values }];
    });
    for (;;) {
      const acting = asked.filter((s) => actsWhileOf(s.key, asked, ways, actsAnswered) !== false);
      if (acting.length === asked.length) break;
      asked = acting;
    }
    prompts = [];
    for (const { key, by } of named) {
      const actsWhile = actsWhileOf(key, asked, ways, actsAnswered);
      if (actsWhile === false) continue;
      mark(key, by);
      const decline = declineOf(key);
      prompts.push({
        ...promptOf(key, by, optionsOf(key, offer, known.off)),
        ...(decline === undefined ? {} : { decline }),
        ...(actsWhile === true ? {} : { actsWhile }),
      });
    }
    if (prompts.length > 0) {
      const prompted = new Set(prompts.map((p) => p.key));
      unasked = keys.flatMap((key) => {
        if (prompted.has(key) || !isBuilt(key) || walkKeys.has(key) || key === "itemOrList")
          return [];
        const actsWhile = actsWhileOf(key, asked, ways, actsAnswered);
        return actsWhile === true ? [] : [{ choice: key, actsWhile: actsWhile || [] }];
      });
    }
  }

  const of = <A>(key: ChoiceKey): Resolved<A> => {
    const c = choices[key]!;
    return { value: c.value as A, layer: c.layer, source: c.source };
  };
  const value = <A>(key: ChoiceKey) => choices[key]?.value as A;
  const kind = of<KindValue>("kind");
  const formats = value<ExactFormats | undefined>("quality.formats") ?? [];
  const height = capOf(value("quality.height"));
  const frameRate = capOf(value("quality.frameRate"));
  // An Automatic cap only steers.
  const steering = new Set(
    (["quality.height", "quality.frameRate"] as const).filter(
      (k) => choices[k]?.source === "automatic",
    ),
  );
  const rule: Rule = {
    ...(height === undefined ? {} : { height }),
    ...(frameRate === undefined ? {} : { frameRate }),
    ...(steering.size === 0 ? {} : { steering }),
    // H.264 is SDR, so preferring it ranks HDR preferred as Automatic: the
    // site's H.264 at the height picked, never an HDR picture to tone-map.
    hdr:
      value("quality.codec") === "h264" && value("quality.hdr") === "prefer"
        ? "auto"
        : value("quality.hdr"),
    codec: value("quality.codec"),
    sound: value("quality.sound"),
    channels: value("quality.channels"),
    aiUpscaled: value("quality.aiUpscaled"),
  };
  const container: ContainerChoice = {
    video: value("container.video"),
    audio: value("container.audio"),
    images: value("container.images"),
    documents: value("container.documents"),
  };
  // The names choice of each level, rendered into segments Library fits.
  const templates = new Map(
    typeLevels(type).map((l) => {
      const v = choices[`names.${l.level}`]?.value;
      return [l.level, typeof v === "string" ? v : l.names] as const;
    }),
  );
  const templateOf = (l: NameLevel) => templates.get(l.level) ?? l.names;
  const origin = originOf(known);
  // Why a typed name names nothing here, if it doesn't.
  const unnamed =
    offer?.list !== undefined || known.list === true
      ? ({ code: "list_has_files" } as const)
      : known.beside !== undefined && known.copies !== true
        ? ({ code: "named_beside" } as const)
        : undefined;
  // A typed name takes no part's range and no label: the person gets the
  // name they typed.
  const named = (fields: NameFields | undefined, range?: string): Named => {
    const n =
      known.beside === undefined
        ? namesOf(type, templateOf, fields, origin)
        : { name: [{ text: known.beside.stem }] };
    const own = { ...n, name: [...n.name, ...(range === undefined ? [] : [{ text: range }])] };
    const text =
      unnamed === undefined ? value<In<typeof FileName> | undefined>("fileName") : undefined;
    const typed = text === undefined ? undefined : typedName(text.text, offer?.file?.ending);
    return typed === undefined
      ? own
      : {
          ...n,
          name: nameAs(n.name, typed.text),
          typed: { cleaned: typed.cleaned, pattern: own.name },
        };
  };
  const blindNames = named(undefined);
  const listFiles = listFilesPlan(
    type,
    templateOf,
    offer,
    known,
    value("extras.listFiles") === true,
  );
  // Filled once the offer says what the item makes.
  const inactive: Record<string, Inactive> = {};
  const plan = {
    choices,
    inactive,
    ...(star === undefined ? {} : { interactive: star.layer }),
    ...(prompts === undefined ? {} : { prompts }),
    ...(unasked === undefined || unasked.length === 0 ? {} : { unasked }),
    libraryType: { ...of<string>("libraryType"), ...(pending ? { pending: true as const } : {}) },
    ...(picked === undefined ? {} : { picked }),
    kind,
    // A place, as this computer has it.
    folder: (({ value, ...r }) => ({ ...r, value: folderAt(value, known) }))(of<string>("folder")),
    rule,
    formats,
    container,
    soundTracks: of<SoundTracks>("soundTracks"),
    audioBitrate: of<string>("audioBitrate"),
    ...((r) => (r === undefined ? {} : { refused: r }))(
      refusalsOf(undefined, undefined, madeOf(String(kind.value)), value("soundTracks")),
    ),
    ...blindNames,
    ...(listFiles === undefined ? {} : { listFiles }),
  };
  if (offer === undefined) return plan;
  const deactivate = (key: string, why: InactiveWhy) => {
    const c = choices[key];
    if (c === undefined) return;
    if (c.value !== undefined) inactive[key] = { choice: c, why };
    delete choices[key];
  };
  // A typed name replaces the pattern's, except where one name can't serve.
  if (unnamed !== undefined) deactivate("fileName", unnamed);
  else if (blindNames.typed !== undefined)
    deactivate("names.item", { code: "replaced", params: { choice: "fileName" } });
  // The kind a profile or your defaults set, which a file isn't asked for,
  // unless the add or the task sets one.
  if (forFile?.kind !== undefined && kind.source === "automatic") {
    inactive["kind"] = {
      choice: {
        ...forFile.kind,
        reason: reasonOf(forFile.kind, type),
        step: readerOf("kind")!,
      },
      why: { code: "not_for_kind", params: { kind: madeOfFile(file!) } },
    };
    delete choices["kind"];
  }
  const held = heldOf(offer, known.off);
  // A list with no media part of its own makes nothing itself; its
  // entries' tasks do.  On an item, nothing reads what a walk reads.
  if (offer.list !== undefined && servedAs(held) === undefined) return plan;
  if (offer.list === undefined) for (const k of walkKeys) delete choices[k];
  // A list's own files are its task's; its playlist an entry's, of any list.
  if (offer.list === undefined) delete choices["extras.listFiles"];
  if (offer.list === undefined && origin.length === 0) delete choices["extras.playlist"];
  // An action's file is what it is: nothing is picked among what a site serves.
  if (known.beside !== undefined) for (const k of servedPicks) delete choices[k];
  const notices: Array<PlanNotice> = [];

  // The filters on parts judge the item's parts, never the entry: what
  // follows plans from the parts they leave.
  const narrowedBy = (on: ReadonlyArray<ChoiceKey>) => narrowUnder(offer, choices, on);
  const narrowed = narrowedBy(partFilters);
  const judged = narrowed.offer;
  // An action works on a file as it is: a kind it didn't ask for itself, such
  // as its profile's, only steers, so a video profile never keeps a song
  // from being cut.
  const follows = known.beside !== undefined && !ownGives("kind");
  // An archive a link leads straight to was a document before other files had a
  // kind of their own: Documents asked of one still takes it.
  const wanted =
    kind.value === "documents" && file?.sort === "archive"
      ? { ...kind, value: "files" as const }
      : kind;
  const asking = follows ? { ...wanted, source: "automatic" as const } : wanted;
  // The item's own kinds count: a filter that leaves one part of several
  // never makes the item one of a single kind.
  const kinds = kindsOf(held);
  const sole =
    origin.length === 0 &&
    kind.value === "video" &&
    kinds.length === 1 &&
    (known.brought === true || (known.silent === true && kinds[0] === "picture"));
  const madeUnder = (on: ReadonlyArray<ChoiceKey>) =>
    under(asking, heldOf(narrowedBy(on).offer, known.off), sole);
  // A language says which items are wanted, never that a video comes
  // without its sound or its picture: only `filter.media` asks for one alone.
  const halvedBy = (on: ReadonlyArray<ChoiceKey>) => {
    const whole = madeUnder(on.filter((k) => k === "filter.media"));
    const left = madeUnder(on);
    if ("wrongKind" in whole || "wrongKind" in left) return false;
    return (whole.made === "video" || whole.made === "audio") && left.made !== whole.made;
  };
  const concrete = madeUnder(partFilters);
  if ("wrongKind" in concrete || halvedBy(partFilters)) {
    if ("wrongKind" in concrete && (narrowed.by.length === 0 || "wrongKind" in madeUnder([]))) {
      // Until a person says what to make of it, it reads as the kind asked
      // would: a choice that kind takes no part of doesn't act, as before
      // the probe, so a paste's settings say so while its question waits.
      const asked = madeOf(String(kind.value));
      if (asked !== undefined)
        for (const key of Object.keys(choices)) {
          if (kindActs(key, asked, partKindsOf[asked], words)) continue;
          const c = choices[key]!;
          if (c.value !== undefined)
            inactive[key] = { choice: c, why: { code: "not_for_kind", params: { kind: asked } } };
          delete choices[key];
        }
      return { ...plan, wrongKind: concrete.wrongKind };
    }
    // The filters to unset, as few as make the kind again: each stays
    // applied when the kind is made without the others named.
    let blamed = narrowed.by;
    for (const f of narrowed.by) {
      const rest = blamed.filter((x) => x !== f);
      const on = partFilters.filter((k) => !rest.includes(k));
      if (!("wrongKind" in madeUnder(on) || halvedBy(on))) blamed = rest;
    }
    return { ...plan, filteredOut: { filters: blamed } };
  }
  if (concrete.steered && !follows)
    notices.push({
      code: "taken_as_served",
      params: { kind: lackedOf(kind.value, kindsOf(heldOf(judged, known.off))) },
    });
  const output: Made = concrete.made;
  const takes = concrete.takes;
  const range =
    timed(output) || output === "transcript"
      ? value<Range | undefined>("section.range")
      : undefined;
  // A part is never fetched from a format with no index of its pieces, so a
  // plan for one takes none: a part of the item that only such formats carry
  // is left out, and a kind the plan takes with none left can't be planned.
  const carried = (o: Offer, id: string) => o.formats.some((f) => f.carries.includes(id));
  const kept: Offer =
    range === undefined
      ? judged
      : (() => {
          const formats = judged.formats.filter((f) => f.noPart === undefined);
          return {
            ...judged,
            formats,
            parts: judged.parts.filter(
              (p) => !carried(judged, p.id) || formats.some((f) => f.carries.includes(p.id)),
            ),
          };
        })();
  const noPart =
    range === undefined
      ? undefined
      : judged.formats
          .filter((f) => f.noPart !== undefined)
          .find((f) =>
            f.carries.some((id) => {
              const p = judged.parts.find((x) => x.id === id);
              return (
                p !== undefined &&
                takes.includes(p.kind) &&
                !kept.parts.some((k) => k.kind === p.kind)
              );
            }),
          )?.noPart;
  const refused = refusalsOf(range, kept.duration, output, value("soundTracks"), noPart);
  const { refused: _before, ...unjudged } = plan;
  const planR = refused === undefined ? unjudged : { ...unjudged, refused };
  if (noPart !== undefined) return { ...planR, sectionNoPart: { reason: noPart } };
  if (
    range?.from !== undefined &&
    kept.duration !== undefined &&
    kept.duration > 0 &&
    range.from >= kept.duration
  )
    return { ...planR, sectionPastEnd: { duration: kept.duration } };
  const acts: Acts = {
    section: range !== undefined,
    sponsorBlock: known.sponsorBlock !== false && moving(output) && range === undefined,
    sponsorBlockOn: ![undefined, "off"].includes(value<string | undefined>("sponsorBlock.mode")),
    sponsorBlockCuts: value<string | undefined>("sponsorBlock.mode") === "cut",
    noSegmentTypes:
      namesNone(choices, "sponsorBlock.categories") &&
      choices["sponsorBlock.categories"]?.asked === undefined &&
      choices["sponsorBlock.mode"]?.asked === undefined,
    subtitleFiles: value("extras.subtitles") === true,
    embedSubtitles: value("embed.subtitles") === true,
    subtitleText: value("extras.subtitleText") === true,
    exactTracks: value("subtitles.tracks") !== undefined,
    subtitles: held.has("subtitle"),
    words,
    noLanguages:
      namesNone(choices, "subtitles.languages") &&
      value("subtitles.tracks") === undefined &&
      choices["subtitles.languages"]?.asked === undefined,
    takes,
    convertible: convertible(value("quality.codec")),
    capped: frameRate !== undefined,
    // Asked, Convert may turn on, so its quality and speed show with it.
    converting:
      value("convert.missing") === true || choices["convert.missing"]?.asked !== undefined,
    embedCover: value("embed.cover") === true || choices["embed.cover"]?.asked !== undefined,
    soundBitrate:
      hasBitrate(value("container.audio")) || choices["container.audio"]?.asked !== undefined,
    chapters: hasChapters(kept, range),
    splitting: value("split.chapters") === true || choices["split.chapters"]?.asked !== undefined,
  };
  for (const key of Object.keys(choices))
    if (!actsOn(key, output, acts)) deactivate(key, inactiveWhy(key, output, acts));
  // Exact tracks take the place of the languages and sources.
  const exactTracks = value<ReadonlyArray<string> | undefined>("subtitles.tracks");
  // A choice that doesn't act on this item is off.
  const on = (key: ChoiceKey) => value(key) === true;

  // A transcript as a file, which the kind or the extra asks for: the caption
  // track it reads, or why the item has none, which the extra says
  // (`inactive`).
  const transcript =
    output === "transcript" || on("extras.transcript") ? transcriptTrack(kept) : undefined;
  if (transcript?._tag === "none") deactivate("extras.transcript", { code: transcript.reason });

  // The extras, each where the item has what it needs.
  const asked = value<LanguagesAsked>("subtitles.languages");
  const subtitleFiles = output === "subtitles" || (on("extras.subtitles") && moving(output));
  // Sound alone has no subtitle files, so there the switch for them asks for their text.
  const apart =
    subtitleFiles || (textKept && (on("extras.subtitles") || on("extras.subtitleText")));
  const textAlone = apart && !subtitleFiles && !on("embed.subtitles");
  const subsIn = (languages: ReadonlyArray<string>) =>
    subtitleTracks(
      kept,
      languages,
      value<SubtitleSources | undefined>("subtitles.sources") ?? "uploaded_first",
      value<string | undefined>("subtitles.format") ?? "srt",
      exactTracks,
    );
  // A language a layer names stays the only one; Automatic goes on to the one
  // spoken, and what is said of a track or a missing one is of the first.
  const tries =
    apart || on("embed.subtitles")
      ? subtitleLanguages(asked, known.language, spokenLanguage(kept)).map(subsIn)
      : [];
  const subs = tries.find((s) => s.tracks.length > 0) ?? tries[0];
  const fellBack = asked === "auto" && subs !== tries[0];
  const tracksTaken = subs?.tracks ?? [];
  const subtitles: Subtitles | undefined =
    tracksTaken.length === 0
      ? undefined
      : {
          tracks: tracksTaken,
          files: subtitleFiles,
          embed: on("embed.subtitles"),
          format: value<Subtitles["format"] | undefined>("subtitles.format") ?? "srt",
          place: value<Subtitles["place"] | undefined>("subtitles.place") ?? "beside",
        };
  // A subtitles-kind task whose item has subtitles but none in its
  // languages, or none of its exact tracks, fails.
  if (output === "subtitles" && subtitles === undefined)
    return exactTracks === undefined
      ? { ...planR, subtitlesMissing: { offered: subs?.offered ?? [] } }
      : { ...planR, tracksGone: { tracks: (subs?.gone ?? exactTracks).map(goneOf) } };
  // With no subtitles listed at all embedding doesn't act, which `inactive`
  // says; languages named for this very download are told of as well, but not
  // a profile's or the defaults', or every video without any would be.
  const askedHere =
    inactive["embed.subtitles"]?.why.code === "no_subtitles" && ownGives("subtitles.languages")
      ? asked
      : undefined;
  const missing =
    subs?.missing ??
    (askedHere === undefined || typeof askedHere === "string" ? [] : subsIn(askedHere).missing);
  // Text alone in no named language is quiet: its result says why there is none.
  if (missing.length > 0 && (!textAlone || Array.isArray(asked)))
    notices.push({ code: "subtitles_missing", params: { languages: missing } });
  // With no subtitles listed at all none are embedded, so every track picked
  // for it is gone.
  const gone = subs?.gone ?? exactTracks ?? [];
  if (gone.length > 0)
    notices.push({ code: "subtitle_tracks_gone", params: { tracks: gone.map(goneOf) } });
  const subtitlePicks = tracksTaken.map((t): Pick => ({ format: t.format, parts: [t.part] }));
  // Text alone in no named language may take the guess a transcript does.
  const guessed =
    textAlone && tracksTaken.length === 0 && !Array.isArray(asked) && exactTracks === undefined
      ? transcriptTrack(kept)
      : undefined;
  const transcriptOf = [transcript, guessed].find((t) => t?._tag === "track");
  const transcriptChecked = [transcript, guessed].find((t) => t?._tag === "none")?.reason;
  // The transcript's track is fetched by the subtitles step in the format
  // the transcript reads best, unless the subtitle files or the embedding
  // take it already: then once, in the format they chose, which the
  // transcript reads as well (Media reads every text format).
  const transcriptPick: Pick | undefined =
    transcriptOf === undefined || subtitlePicks.some((p) => p.parts.includes(transcriptOf.part.id))
      ? undefined
      : { format: transcriptOf.format.id, parts: [transcriptOf.part.id] };
  const fetchPicks =
    transcriptPick === undefined ? subtitlePicks : [...subtitlePicks, transcriptPick];
  // Whatever the subtitles step gets is kept as text too.
  const spokenIn = spokenLanguage(kept);
  const texts = !textKept
    ? []
    : fetchPicks.flatMap((x) => {
        const p = kept.parts.find((q) => q.id === x.parts[0]);
        return p === undefined
          ? []
          : [
              {
                part: p.id,
                ...(p.language === undefined ? {} : { language: p.language }),
                automatic: p.automatic === true,
                inSpokenLanguage: isSpoken(p, spokenIn),
              } satisfies TextTrack,
            ];
      });
  const thumbnail = kept.thumbnails?.at(-1)?.id;
  // Why each subtitle track and the thumbnail: the thumbnail is the
  // one the site lists last, its best.
  // Exact tracks are the person's pick, matched by their id or, anew,
  // by their language and maker.
  const subtitleWhy = tracksTaken.map((t): PartWhy =>
    exactTracks === undefined
      ? {
          part: t.part,
          kind: "subtitle",
          format: t.format,
          by: "ranked",
          // Taken for being spoken, a track isn't in the language asked.
          reasons: (subs?.why.get(t.part) ?? []).map((r) =>
            fellBack && r.code === "subtitle_language"
              ? { ...r, verdict: "not_offered" as const }
              : r,
          ),
        }
      : {
          part: t.part,
          kind: "subtitle",
          format: t.format,
          by: subs?.seen.has(t.part) === true ? "seen" : "id",
          reasons: [],
        },
  );
  const thumbnailWhy = (on: boolean): ReadonlyArray<PartWhy> =>
    thumbnail === undefined || !on
      ? []
      : [
          {
            part: thumbnail,
            kind: "image",
            thumbnail: true,
            format: thumbnail,
            by: "ranked",
            reasons: [
              {
                code: "site_best",
                verdict: "met",
                ...((kept.thumbnails?.length ?? 0) > 1 ? { decided: true as const } : {}),
              },
            ],
          },
        ];
  const thumbnailFile = thumbnail !== undefined && on("extras.thumbnail");
  const coverOn = thumbnail !== undefined && on("embed.cover");
  const mode = value<"off" | "mark" | "cut" | undefined>("sponsorBlock.mode");
  const categories = value<ReadonlyArray<string> | undefined>("sponsorBlock.categories") ?? [];
  const sponsorBlock =
    mode !== undefined && mode !== "off" && categories.length > 0
      ? {
          mode,
          categories,
          ...(mode === "cut"
            ? { cut: value<Section["cut"] | undefined>("cut") ?? "keyframes" }
            : {}),
        }
      : undefined;
  const description = on("extras.description") && (kept.description ?? "") !== "";
  // Words are timed to the whole song, so a part of one has none, and neither
  // has each chapter of a longer sound; a podcast's episode is no song.
  const lyrics =
    output === "audio" &&
    on("extras.lyrics") &&
    range === undefined &&
    !on("split.chapters") &&
    value("libraryType") !== "podcasts";
  // A subtitles-only task makes no playlist (library.ts, "A list's
  // folder, its own files and its `.m3u`"); Library writes it for the
  // innermost list.
  const inner = origin.at(-1);
  const playlist =
    on("extras.playlist") && inner !== undefined ? { playlist: { list: inner.list } } : {};

  // The steps after the probe, the main output's first, and the outputs.
  const extraSteps = (main: PlannedStep): ReadonlyArray<PlannedStep> => [
    main,
    ...(main.step === "subtitles" || fetchPicks.length === 0
      ? []
      : [
          {
            step: "subtitles" as const,
            main: false,
            wantedBy: [
              ...(on("extras.subtitles") ? ["extras.subtitles"] : []),
              ...(on("embed.subtitles") ? ["embed.subtitles"] : []),
              ...(on("extras.subtitleText") ? ["extras.subtitleText"] : []),
              ...(transcript?._tag === "track" ? ["extras.transcript"] : []),
            ],
            picks: fetchPicks,
          },
        ]),
    ...(thumbnail === undefined || !(thumbnailFile || coverOn)
      ? []
      : [
          {
            step: "thumbnail" as const,
            main: false as const,
            wantedBy: [
              ...(thumbnailFile ? ["extras.thumbnail"] : []),
              ...(coverOn ? ["embed.cover"] : []),
            ],
            thumbnail,
          },
        ]),
    ...(sponsorBlock === undefined
      ? []
      : [
          {
            step: "segments" as const,
            main: false as const,
            wantedBy: ["sponsorBlock.mode"],
            categories: sponsorBlock.categories,
          },
        ]),
    ...(lyrics
      ? [{ step: "lyrics" as const, main: false as const, wantedBy: ["extras.lyrics"] }]
      : []),
  ];
  const outputsOf = (from: StepName): ReadonlyArray<PlannedOutput> => [
    ...(output === "transcript"
      ? []
      : [{ output: "media", required: true, from: [from] } as const]),
    ...(output !== "subtitles" && subtitleFiles
      ? tracksTaken.map((t): PlannedOutput => ({
          output: "subtitles",
          required: false,
          part: t.part,
          language: t.language,
          from: ["subtitles"],
        }))
      : []),
    // The kind's and the extra's name the track their file is made of; the
    // text kept of all of them alone is quiet and names none.
    ...(transcript !== undefined && transcriptOf !== undefined
      ? [
          {
            output: "transcript",
            required: output === "transcript",
            part: transcriptOf.part.id,
            ...(transcriptOf.part.language === undefined
              ? {}
              : { language: transcriptOf.part.language }),
            from: ["subtitles"],
          } satisfies PlannedOutput,
        ]
      : texts.length > 0
        ? [{ output: "transcript", required: false, from: ["subtitles"] } satisfies PlannedOutput]
        : []),
    ...(thumbnailFile
      ? [{ output: "thumbnail", required: false, from: ["thumbnail"] } as const]
      : []),
    ...(description ? [{ output: "description", required: false, from: [] } as const] : []),
    ...(on("extras.nfo") ? [{ output: "metadata", required: false, from: [] } as const] : []),
    ...(lyrics ? [{ output: "lyrics", required: false, from: ["lyrics"] } as const] : []),
  ];
  const extras = {
    ...(subtitles === undefined ? {} : { subtitles }),
    ...(texts.length === 0 ? {} : { texts }),
    ...(thumbnailFile || coverOn ? { thumbnail } : {}),
  };

  if (output === "subtitles") {
    const parts = [...new Set(subtitlePicks.flatMap((p) => p.parts))].sort();
    return {
      ...planR,
      ...extras,
      made: output,
      picks: subtitlePicks,
      why: [...subtitleWhy, ...thumbnailWhy(thumbnailFile)],
      order: orderView([...subtitleWhy, ...thumbnailWhy(thumbnailFile)], () => []),
      parts,
      leftOut: offer.parts
        .filter((p) => p.kind !== "subtitle")
        .map((p) => p.id)
        .filter((id) => !parts.includes(id)),
      ...named(nameFieldsOf(kept, known)),
      outputs: outputsOf("subtitles"),
      steps: extraSteps({ step: "subtitles", main: true, wantedBy: [], picks: subtitlePicks }),
      size: planSize(kept, [], subtitlePicks),
      notices,
    };
  }

  // A transcript alone: the item's one caption track, fetched by the
  // subtitles step and made into text, with no media.
  if (output === "transcript") {
    const parts = transcriptPick?.parts ?? [];
    // A section: the transcript of that stretch, a part copy named by it.
    const to =
      range?.to === undefined
        ? undefined
        : kept.duration === undefined
          ? range.to
          : Math.min(range.to, kept.duration);
    const span: Range = {
      ...(range?.from === undefined ? {} : { from: range.from }),
      ...(to === undefined ? {} : { to }),
    };
    const n = named(nameFieldsOf(kept, known));
    return {
      ...planR,
      ...(texts.length === 0 ? {} : { texts }),
      made: output,
      picks: fetchPicks,
      why: [],
      order: [],
      parts,
      leftOut: offer.parts.map((p) => p.id).filter((id) => !parts.includes(id)),
      name: [...n.name, ...(range === undefined ? [] : [{ text: ` [${rangeLabel(span)}]` }])],
      ...(n.under === undefined ? {} : { under: n.under }),
      ...(range === undefined ? {} : { section: { ...span, cut: "keyframes" as const } }),
      outputs: outputsOf("subtitles"),
      steps: extraSteps({ step: "subtitles", main: true, wantedBy: [], picks: fetchPicks }),
      size: planSize(kept, [], fetchPicks),
      notices,
    };
  }

  const media = offer.parts.filter((p) => p.kind !== "subtitle");
  const sounds = kept.parts.filter((p) => p.kind === "sound");
  const ofKind = new Set(kept.parts.filter((p) => takes.includes(p.kind)).map((p) => p.id));
  // Sound formats picked by hand decide the sound tracks: the task takes
  // the tracks they name, a pick whose format is gone included, and the
  // sound tracks choice takes none of its own beside them.
  const pickedSounds = sounds.filter(
    (p) => ofKind.has(p.id) && formats.some((f) => f.parts.includes(p.id)),
  );
  const t =
    pickedSounds.length > 0
      ? { take: pickedSounds, honored: true }
      : tracks(sounds, plan.soundTracks.value, known);
  if (!t.honored) notices.push({ code: "not_honored", params: { choice: "soundTracks" } });
  if (t.dubbed !== undefined && takes.includes("sound"))
    notices.push({
      code: "only_dubbed_sound",
      params: t.dubbed.language === undefined ? {} : { language: t.dubbed.language },
    });
  // A post's images and files in its own order.
  const needed = takes.includes("sound")
    ? takes.flatMap((k) => (k === "sound" ? t.take : kept.parts.filter((p) => p.kind === k)))
    : kept.parts.filter((p) => takes.includes(p.kind));

  // Rank by the container the choice names; Automatic follows the streams,
  // except that H.264 ranks for MP4, which every app plays.  Convert is the
  // pass's, so nothing the fetch picks depends on it: turning it off after
  // a download delivers the same files (Keep it unconverted).
  const video = output === "video" || output === "picture";
  const set = video ? container.video : output === "audio" ? container.audio : undefined;
  const converting = video && convertible(rule.codec) && value("convert.missing") === true;
  const h264 = video && rule.codec === "h264";
  const target: Container | undefined =
    set !== undefined && set !== "auto" ? (set as Container) : h264 ? "mp4" : undefined;
  let picks: ReadonlyArray<Pick> = [];
  let rest = needed;
  // A part the person picked a format for is explained as their pick.
  let handPicked: ReadonlyArray<PartWhy> = [];
  if (formats.length > 0) {
    const e = exact(kept, formats, ofKind);
    if (e.missed) notices.push({ code: "not_honored", params: { choice: "quality.formats" } });
    const named = new Set(e.picks.flatMap((p) => p.parts));
    picks = e.picks;
    rest = needed.filter((p) => !named.has(p.id));
    handPicked = e.picks.flatMap((pk) =>
      pk.parts.flatMap((id): ReadonlyArray<PartWhy> => {
        const part = kept.parts.find((x) => x.id === id);
        return part === undefined
          ? []
          : [
              {
                part: id,
                kind: part.kind,
                format: pk.format,
                by: e.seen.has(pk.format) ? "seen" : "id",
                reasons: [],
              },
            ];
      }),
    );
  }
  const ranked = cover(kept, rest, rule, target, output === "video");
  picks = [...picks, ...ranked.picks];
  // Convert honors a frame-rate cap no format meets.
  const cap = convertRateOf(choices, output);
  const pictureOf = () =>
    kept.formats.find(
      (f) => f.id === picks.find((p) => p.parts.some((x) => x.startsWith("picture")))?.format,
    );
  const slowed = overCap(pictureOf()?.frameRate, cap);
  for (const u of ranked.unmet)
    if (!slowed || u.choice !== "quality.frameRate")
      notices.push({ code: "not_honored", params: { ...u } });
  // A type that holds one sound track takes the one Automatic would, as
  // Automatic's own type of those that come in it, and says what it leaves out.
  const typeOfSound = (pk: Pick | undefined) =>
    autoAudio(kept.formats.find((f) => f.id === pk?.format)?.audioCodec);
  const heard = sounds.filter((p) => picks.some((pk) => pk.parts.includes(p.id)));
  const typed = set !== undefined && set !== "auto";
  const soundType = typed
    ? (set as Container)
    : typeOfSound(picks.find((pk) => pk.parts.some((id) => id.startsWith("sound"))));
  const inType = typed
    ? heard
    : heard.filter((p) => typeOfSound(picks.find((pk) => pk.parts.includes(p.id))) === soundType);
  const alone =
    output === "audio" && heard.length > 1 && holdsOneSound(soundType)
      ? tracks(inType, { _tag: "auto" }, known).take[0]
      : undefined;
  const left = alone === undefined ? [] : heard.filter((p) => p.id !== alone.id);
  const out = new Set<string>(left.map((p) => p.id));
  if (left.length > 0) {
    picks = picks
      .map((pk) => ({ ...pk, parts: pk.parts.filter((id) => !out.has(id)) }))
      .filter((pk) => pk.parts.length > 0);
    notices.push({
      code: "one_sound_track",
      params: {
        container: soundType,
        languages: [...new Set(left.map((p) => p.language ?? "und"))],
      },
    });
  }
  // A sound part was taken by the sound tracks choice before ranking,
  // unless picked formats took the tracks.
  const track: RankReason | undefined =
    pickedSounds.length > 0
      ? undefined
      : {
          code: "sound_track",
          choice: "soundTracks",
          verdict: t.honored ? "met" : "not_offered",
          ...(sounds.length > t.take.length - out.size ? { decided: true as const } : {}),
        };
  const why: ReadonlyArray<PartWhy> = [
    ...[...handPicked, ...ranked.why]
      .filter((w) => !out.has(w.part))
      .map((w) =>
        track !== undefined && w.kind === "sound" && w.by === "ranked"
          ? { ...w, reasons: [track, ...w.reasons] }
          : w,
      ),
    ...subtitleWhy,
    ...thumbnailWhy(thumbnailFile || coverOn),
  ];
  const order = orderView(why, (kind) => [
    ...(kind === "sound" ? [{ code: "sound_track", choice: "soundTracks" } as const] : []),
    ...orderOf(kind, rule, target, output === "video"),
  ]);

  const parts = [...new Set(picks.flatMap((p) => p.parts))].sort();
  const formatOf = (prefix: string) =>
    kept.formats.find(
      (f) => f.id === picks.find((p) => p.parts.some((x) => x.startsWith(prefix)))?.format,
    );
  const picture = formatOf("picture");
  let sound = formatOf("sound")?.audioCodec;
  // H.264 with Convert takes AAC, converting every sound track when a pick
  // isn't, or doesn't say, as a direct file's may not (Media converts each
  // track the required codec doesn't match).
  const toAac =
    output === "video" &&
    h264 &&
    converting &&
    picks.some(
      (p) =>
        p.parts.some((x) => x.startsWith("sound")) &&
        kept.formats.find((f) => f.id === p.format)?.audioCodec !== "aac",
    );
  if (toAac) sound = "aac";
  // The picture as the file holds it: the codec Convert makes, else the
  // stream's own.
  const convertTo =
    converting && rule.codec !== "any" && rule.codec !== "vp9"
      ? convertTargets[rule.codec]
      : undefined;
  // What a stream's file is: in the codec Convert makes, at the cap where
  // the stream is above it.
  const fileOf = (f: Format): { readonly codec?: string; readonly frameRate?: number } => {
    const over = overCap(f.frameRate, cap);
    const codec =
      convertTo ??
      // One the site doesn't say may be one that stays as it is.
      (over && f.videoCodec !== undefined
        ? rateCodec(f.videoCodec, {
            deep: f.hdr === true,
            cards: known.cards ?? [],
            container: set,
          })
        : f.videoCodec);
    return {
      ...(codec === undefined ? {} : { codec }),
      ...(over ? { frameRate: cap! } : {}),
    };
  };
  const made =
    picture === undefined ? undefined : (fileOf(picture).codec as VideoCodec | undefined);
  const pictures = kept.formats.filter((f) => f.carries.some((c) => c.startsWith("picture")));
  // The height the site serves no picture at or under the cap at.
  const size = picture === undefined ? undefined : pictureSize(picture);
  const servedOver =
    slowed &&
    size !== undefined &&
    pictures.every((f) => pictureSize(f) !== size || overCap(f.frameRate, cap));
  const ex =
    output === "video" || output === "audio" || output === "picture"
      ? containerFor(
          output,
          h264 && converting ? mp4First(container) : container,
          made ?? convertTo,
          sound,
        )
      : undefined;
  // The file asked for isn't the one fetched: a picture of another size or
  // codec than the one named, one made anew in another codec, or a sound that is
  // taken out of a video or made anew.
  const isAnother =
    picture === undefined
      ? output === "audio" &&
        picks.some((p) => {
          const f = kept.formats.find((x) => x.id === p.format);
          return (
            f?.carries.some((c) => c.startsWith("picture")) === true ||
            (f?.audioCodec !== undefined &&
              ex !== undefined &&
              encodesSound(ex.container, f.audioCodec, undefined))
          );
        })
      : (rule.height !== undefined &&
          rule.steering?.has("quality.height") !== true &&
          size !== undefined &&
          size !== rule.height) ||
        (made !== undefined && made !== picture.videoCodec) ||
        (rule.codec !== "any" &&
          picture.videoCodec !== undefined &&
          picture.videoCodec !== rule.codec);
  if (h264 && set !== undefined && set !== "auto" && set !== "mp4" && ex?.replaced === undefined)
    notices.push({ code: "container_may_not_play", params: { container: set } });
  if (ex?.replaced !== undefined)
    notices.push({ code: "container_replaced", params: { ...ex.replaced } });
  // What the cards are made in: under a cap alone, the pick's where it is
  // converted, else the best of those that are: the ones above the cap at a
  // height and range the site serves nothing under it at.
  const over = pictures.filter(
    (f) =>
      overCap(f.frameRate, cap) &&
      (f === picture ||
        !pictures.some(
          (g) =>
            pictureSize(g) === pictureSize(f) &&
            (g.hdr === true) === (f.hdr === true) &&
            !overCap(g.frameRate, cap),
        )),
  );
  const convertedIn =
    convertTo ??
    (over.length === 0
      ? undefined
      : (fileOf(
          slowed
            ? picture!
            : (bestOf(over, "picture", rule, target, output === "video") ?? over[0]!),
        ).codec as ConvertTarget | undefined));
  // A container whose sound conversion can't make AAC defeats H.264's.
  if (toAac && ex !== undefined && fits(ex.container, undefined, "aac") !== "copy")
    notices.push({ code: "not_honored", params: { choice: "convert.missing" } });
  const sizeOf = (id: string) => {
    const f = kept.formats.find((x) => x.id === id);
    return bytesOf(f) ?? 0;
  };
  const fetched = picks.reduce((sum, p) => sum + sizeOf(p.format), 0);
  const took = picks.map((p) => kept.formats.find((x) => x.id === p.format));
  // A size judges what the picks come to, a site's estimate included, never
  // what is known in part to be too small, nor a part of an item whose length
  // isn't known, which comes to its whole size at most, to be too big.  Not
  // while a question asks what the picks depend on, nor formats a person
  // picked themselves.
  const picking = prompts?.some((p) => ["begin", "fetch"].includes(readerOf(p.key) ?? ""));
  const unsaid: Array<ChoiceKey> = [];
  const fetchedSounds = judged.parts.filter((p) => p.kind === "sound" && parts.includes(p.id));
  if (
    value("filter.language") !== undefined &&
    fetchedSounds.length > 0 &&
    fetchedSounds.every((p) => p.language === undefined)
  )
    unsaid.push("filter.language");
  if (known.begun !== true && picking !== true && formats.length === 0) {
    const bounds = value<Bounds | undefined>("filter.size");
    const comes = planSize(kept, picks, [], range);
    const atMost = range !== undefined && !((kept.duration ?? 0) > 0);
    const over = bounds?.max !== undefined && !atMost && comes.bytes > bounds.max;
    const under_ = bounds?.min !== undefined && comes.partial !== true && comes.bytes < bounds.min;
    if (over || under_) return { ...plan, filteredOut: { filters: ["filter.size"] } };
    const maybeOver =
      bounds?.max !== undefined && (comes.partial === true || comes.bytes > bounds.max);
    const maybeUnder = bounds?.min !== undefined && (atMost || comes.bytes < bounds.min);
    if (maybeOver || maybeUnder) unsaid.push("filter.size");
  }
  // A section clamped to the item's length, where the offer says it.
  const to =
    range?.to === undefined
      ? undefined
      : kept.duration === undefined
        ? range.to
        : Math.min(range.to, kept.duration);
  const span: Range = {
    ...(range?.from === undefined ? {} : { from: range.from }),
    ...(to === undefined ? {} : { to }),
  };
  const section: Section | undefined =
    range === undefined
      ? undefined
      : { ...span, cut: value<Section["cut"] | undefined>("cut") ?? "keyframes" };
  const embed: Embed | undefined = timed(output)
    ? {
        subtitles: subtitles?.embed === true,
        // Read also where it doesn't act, as with no languages chosen for what
        // comes next: a finished file still holds its tracks.
        ...((choices["embed.showSubtitles"] ?? inactive["embed.showSubtitles"]?.choice)?.value ===
        false
          ? { hidesSubtitles: true as const }
          : {}),
        chapters: on("embed.chapters") && (kept.chapters?.length ?? 0) > 0,
        tags: on("embed.tags"),
        cover: coverOn,
        ...(coverOn && output === "audio" && value("cover.shape") === "square"
          ? { square: true as const }
          : {}),
      }
    : undefined;
  const names = named(
    nameFieldsOf(kept, known, video && picture !== undefined ? pictureSize(picture) : undefined),
    section === undefined ? undefined : ` [${rangeLabel(section)}]`,
  );
  const loudness = value<string | undefined>("loudness");
  // Split into chapters, where it acts: after the pass's cuts, on the
  // cut choice, numbering the chapters as tracks where the type does.
  const split: Plan["split"] =
    timed(output) && acts.chapters && on("split.chapters")
      ? {
          keepWhole: on("split.keepWhole"),
          tracks: chapterTracksOf(type),
          cut: value<Section["cut"] | undefined>("cut") ?? "keyframes",
        }
      : undefined;
  return {
    ...planR,
    ...(split === undefined ? {} : { split }),
    ...extras,
    ...((loudness === "tags" || loudness === "adjust") && (output === "video" || output === "audio")
      ? { loudness }
      : {}),
    made: output,
    picks,
    parts,
    ...(unsaid.length === 0 ? {} : { unsaid }),
    outputs: outputsOf("fetch"),
    steps: extraSteps({
      step: "fetch",
      main: true,
      wantedBy: [],
      picks,
      // A part is fetched as the pieces that cover it, each file cut on the
      // same keyframe, so the files stay in step whatever their containers.
      ...(section !== undefined ? { range: span } : {}),
    }),
    ...(embed === undefined ? {} : { embed }),
    ...(sponsorBlock === undefined ? {} : { sponsorBlock }),
    ...(section === undefined ? {} : { section }),
    ...playlist,
    leftOut: media.map((p) => p.id).filter((id) => !parts.includes(id)),
    // A part of a video carries its range in the name the pattern gives, so
    // it never takes the whole video's (ARCHITECTURE.md, Library, "A result
    // has a kind").
    ...names,
    ...(() => {
      const codec = made ?? convertTo;
      const text = codec === undefined ? undefined : codecLabels[codec];
      return video && text !== undefined && names.typed === undefined
        ? { label: { text, codec: codec! } }
        : {};
    })(),
    ...(ex === undefined ? {} : { expected: ex.container }),
    ...(offer.file === undefined ? {} : { ending: savedEnding(offer.file.ending) }),
    ...(toAac ? { soundCodec: "aac" as const } : {}),
    ...(convertTo === undefined && cap === undefined
      ? {}
      : {
          convert: {
            ...(convertTo === undefined ? {} : { to: convertTo }),
            ...(cap === undefined ? {} : { frameRate: cap }),
            ...(servedOver ? { served: size } : {}),
            quality: value<Convert["quality"]>("convert.quality") ?? "auto",
            speed: value<Convert["speed"]>("convert.speed") ?? "auto",
          },
        }),
    // A pass writes a copy of what it reads before its inputs go, and a
    // split one more.
    need: fetched * (split === undefined ? 2 : 3),
    // The parts of one video end in one file, as large as both unless a pass
    // makes one of them again or cuts it.  A section's size isn't known, and an
    // action's sizes are those of the file it reads where that is.
    ...(section !== undefined || known.beside !== undefined
      ? {}
      : {
          largest: Math.floor(
            SURE *
              (video &&
              split === undefined &&
              convertTo === undefined &&
              sponsorBlock?.mode !== "cut" &&
              took.every(
                (f) =>
                  counted(f?.size) !== undefined &&
                  (f?.audioCodec === undefined ||
                    ex === undefined ||
                    !encodesSound(ex.container, f.audioCodec, toAac ? "aac" : undefined)),
              )
                ? took.reduce((sum, f) => sum + (counted(f?.size) ?? 0), 0)
                : Math.max(0, ...took.map((f) => counted(f?.size) ?? 0))),
          ),
        }),
    // The formats prompt keeps on show what the person and the plan pick.
    ...(prompts === undefined
      ? {}
      : {
          prompts: prompts.map((p) =>
            p.key === "quality.formats"
              ? {
                  ...p,
                  options: formatOptions(
                    offer,
                    new Set([...formats.map((x) => x.format), ...picks.map((x) => x.format)]),
                  ),
                }
              : p,
          ),
        }),
    size: {
      ...planSize(kept, picks, fetchPicks, section),
      ...(isAnother ? { another: true as const } : {}),
    },
    ...(transcriptChecked === undefined ? {} : { transcriptChecked }),
    ...(convertedIn === undefined
      ? {}
      : {
          converted: {
            codec: convertedIn,
            ...(pictures.some((f) => overCap(f.frameRate, cap)) ? { frameRate: cap! } : {}),
            ...(known.cards === undefined || known.cards.includes(convertedIn)
              ? {}
              : { slow: true as const }),
            cards: convertedCards(
              kept,
              picks,
              subtitlePicks,
              section,
              convertTo,
              convertedIn,
              fileOf,
              formats.some((x) => x.parts.some((c) => c.startsWith("picture")))
                ? picture?.id
                : undefined,
              (fs) => bestOf(fs, "picture", rule, target, output === "video"),
              (source, picture) => {
                // A format named by hand stays for the parts it takes.
                const named = new Set(formats.map((x) => x.format));
                const fixed = picks.flatMap((p) => {
                  const rest = p.parts.filter((c) => !picture.includes(c));
                  return named.has(p.format) && rest.length > 0
                    ? [{ format: p.format, parts: rest }]
                    : [];
                });
                const held = new Set([...picture, ...fixed.flatMap((p) => p.parts)]);
                const taken = new Set(picks.flatMap((p) => p.parts));
                const rest = kept.parts.filter((p) => taken.has(p.id) && !held.has(p.id));
                // One pick per format, the source's taking its named parts too.
                const by = new Map<string, Array<string>>();
                for (const p of [
                  ...cover(kept, rest, rule, target, output === "video", {
                    format: source.id,
                    parts: picture,
                  }).picks,
                  ...fixed,
                ])
                  by.set(p.format, [...(by.get(p.format) ?? []), ...p.parts]);
                return [...by].map(([format, parts]) => ({ format, parts }));
              },
            ),
          },
        }),
    why,
    order,
    notices,
  };
};

// What an item can't take of the values its layers give (`Plan.refused`):
// a part that runs past the item's end where the offer gives its length
// (an end at the length is the whole rest; a length of 0 says nothing),
// and, for a kind with sound, sound tracks that name no language: no sound
// is the picture-only kind.  `output` undefined: not known yet.
const refusalsOf = (
  range: Range | undefined,
  duration: number | undefined,
  output: Made | undefined,
  sound: SoundTracks | undefined,
  noPart?: "no_index" | "unsupported",
): Plan["refused"] => {
  const out: Record<string, Refusal> = {};
  if (range !== undefined && noPart !== undefined)
    out["section.range"] = { code: "no_part_format", params: { reason: noPart } };
  else if (
    range !== undefined &&
    duration !== undefined &&
    duration > 0 &&
    ((range.from ?? 0) >= duration || (range.to ?? 0) > duration)
  )
    out["section.range"] = { code: "part_past_end", params: { duration } };
  if (
    (output === "video" || output === "audio") &&
    sound?._tag === "selected" &&
    sound.languages.length === 0
  )
    out["soundTracks"] = { code: "no_sound_track" };
  return Object.keys(out).length === 0 ? undefined : out;
};

// A section's range as a name shows it, safe on every OS: `1m05s-2m00s`,
// `0m00s-` to the end.
const clockLabel = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}h${String(m).padStart(2, "0")}m${sec}s` : `${m}m${sec}s`;
};
export const rangeLabel = (r: Range) =>
  `${clockLabel(r.from ?? 0)}-${r.to === undefined ? "" : clockLabel(r.to)}`;

// ---- Ending early (tasks.ts, "Ending early always applies").
// What turning `key` off does to the steps running now, for Tasks'
// editability: it stops an extra's step that only it wants
// (`stops_step`), and changes now while another choice still wants that
// step, which goes on and drops only this one's delivery; what a running
// pass makes, embedding or SponsorBlock's marks and cuts, is refused as
// started (`fixed`).  Undefined where no running step is concerned, so the
// first-reader rule applies.
export type EndsEarly =
  | { readonly code: "stops_step"; readonly step: Exclude<StepName, "fetch"> }
  | { readonly code: "changes_now" }
  | { readonly code: "fixed" };
export const endsEarly = (
  plan: Plan,
  key: string,
  running: (step: StepName | "pass") => boolean,
): EndsEarly | undefined => {
  if (
    plan.choices[key] !== undefined &&
    (key.startsWith("embed.") || key.startsWith("sponsorBlock.")) &&
    running("pass")
  )
    return { code: "fixed" };
  for (const s of plan.steps ?? []) {
    if (s.step === "fetch" || s.main || !s.wantedBy.includes(key) || !running(s.step)) continue;
    return s.wantedBy.length === 1 ? { code: "stops_step", step: s.step } : { code: "changes_now" };
  }
  return undefined;
};

// What a sound conversion into `container` makes, at the plan's bitrate.
export const soundFor = (plan: Plan, container: Container) => ({
  codec: soundCodecFor(container),
  bitrate: Number(plan.audioBitrate.value) * 1000,
});

/**
 * What tells the copies an action can make of one file apart: two that hold
 * the same (`same`) are one copy made twice.  It is what the plan comes to,
 * so a choice that changes nothing in the file is no difference: a bitrate
 * for a sound copied whole, or a cover, chapters or subtitles, which no
 * copy's offer has.  The parts it takes and its kind are its result's own.
 * Results keep it, and `same` compares it whole: a field added or renamed
 * makes every copy recorded before unlike its plan, so each would be made
 * once more, unless such a record is judged by its choices (`copyMadeOf`).
 */
export interface CopyFile {
  readonly container: string;
  readonly convert?: Convert;
  readonly bitrate?: number; // of a sound encoded into a lossy codec
  readonly loudness: "off" | "tags" | "adjust";
  readonly tags: boolean;
  // Its source as it was then: the codecs of what the copy takes of it, and
  // what had been cut from it.  Tasks adds it, from Library's record.
  readonly source?: Readonly<Record<string, unknown>>;
}
// How much of a size its site says is sure, since some say it rounded, as
// "4.3 GB", which a downloader reads as bytes.
const SURE = 0.98;
/**
 * The copy `plan` makes over its action's `offer`; none for a plan that makes
 * no video or sound.  A codec the offer doesn't say may be converted, so its
 * bitrate counts.
 */
export const copyFileOf = (plan: Plan, offer: Offer): CopyFile | undefined => {
  if (plan.expected === undefined) return undefined;
  const container = plan.expected;
  const taken = (kind: PartKind) =>
    (plan.picks ?? [])
      .filter((p) => p.parts.some((x) => x.startsWith(kind)))
      .map((p) => offer.formats.find((f) => f.id === p.format));
  const picture = taken("picture")[0];
  const encoded = taken("sound").some(
    (f) => f?.audioCodec === undefined || encodesSound(container, f.audioCodec, plan.soundCodec),
  );
  const { codec, bitrate } = soundFor(plan, container);
  const sounds = (plan.parts ?? []).filter((p) => p.startsWith("sound")).length;
  // Media adjusts only a sound it encodes, and tags any other.
  const loudness =
    plan.loudness === "adjust" && encoded
      ? "adjust"
      : plan.loudness !== undefined && holdsLoudnessTags(container, sounds)
        ? "tags"
        : "off";
  return {
    container,
    ...(plan.convert !== undefined &&
    (picture?.videoCodec === undefined ||
      convertsPicture(plan.choices, plan.made, {
        codec: picture.videoCodec,
        frameRate: picture.frameRate,
      }))
      ? { convert: plan.convert }
      : {}),
    ...(encoded && codec !== "flac" && codec !== "pcm" ? { bitrate } : {}),
    loudness,
    tags: plan.embed?.tags === true,
  };
};
/**
 * What `next`, a copy of the copy `first`, comes to as a copy of `first`'s own
 * source: what `first` changed stays changed where `next` doesn't change it
 * anew, a frame rate brought down and a sound evened out for good.
 */
export const copyThrough = (first: CopyFile, next: CopyFile): CopyFile => {
  const { convert: _, bitrate: __, ...rest } = next;
  const sound = (audioContainers as ReadonlyArray<string>).includes(next.container);
  const converts = sound ? [] : [first.convert, next.convert].filter((c) => c !== undefined);
  const rates = converts.flatMap((c) => c.frameRate ?? []);
  const bitrate = next.bitrate ?? first.bitrate;
  const { picture, ...source } = first.source ?? {};
  return {
    ...rest,
    ...(converts.length === 0
      ? {}
      : {
          convert: {
            ...(Object.assign({}, ...converts) as Convert),
            ...(rates.length === 0 ? {} : { frameRate: Math.min(...rates) }),
          },
        }),
    ...(bitrate === undefined ? {} : { bitrate }),
    loudness: first.loudness === "adjust" ? "adjust" : next.loudness,
    source: sound || picture === undefined ? source : { ...source, picture },
  };
};

// ---- Save as new: the layer a profile gets from a task's or a draft's own
// layers (ARCHITECTURE.md, Choices, profiles and settings, "A profile is a
// stable key").  What the profile, the add, an entry's lists and the task
// set, the highest winning, less what is the download's own
// (`downloadOnly`), every `ask` and `inherit`, a value under a `none`, and the keys in `omit`,
// which drops only the download's own values, never the profile's, with
// exact formats turned into the rule that picks them from `offer`.  Never
// the user's defaults or Arroxy's values.
const oneInput: ReadonlySet<string> = new Set(
  Object.keys(choiceFields).filter((k) => !profileHolds(k)),
);
// What a profile never takes from a download: Interactive (`"*"`), where
// its link leads (item or list) and the choices about one input.
const downloadOnly = (k: string) => k === "*" || k === "itemOrList" || oneInput.has(k);
/**
 * The keys a download's own layers turn off: those whose highest own layer
 * naming them holds `none`.  No profile holds one, so a profile made from
 * the download leaves the profile's value for them out.
 */
export const turnedOff = (layers: {
  readonly add?: Layers["add"];
  readonly list?: Layers["list"];
  readonly task?: Layers["task"];
}): ReadonlySet<string> => {
  const out = new Set<string>();
  const seen = new Set<string>();
  const own = [layers.task, ...(layers.list ?? []).map((l) => l.values).reverse(), layers.add];
  for (const l of own)
    for (const [k, v] of Object.entries(l ?? {}))
      if (!seen.has(k) && decides(k, v)) {
        seen.add(k);
        if (isNone(k, v)) out.add(k);
      }
  return out;
};
export const strip = (
  layers: Some<Layers, "profile" | "add" | "list" | "task">,
  offer?: Offer,
  omit: ReadonlySet<string> = new Set(),
): Obj => {
  const out: Record<string, unknown> = {};
  const own = [layers.add, ...(layers.list ?? []).map((l) => l.values), layers.task];
  // A download's `none` hides what is beneath it, and no profile holds one.
  for (const [i, l] of [layers.profile?.values, ...own].entries())
    for (const [k, v] of Object.entries(l ?? {}))
      if (downloadOnly(k) || (i > 0 && omit.has(k))) continue;
      else if (isNone(k, v)) delete out[k];
      else if (sets(v)) out[k] = v;
  const ownOf = (k: string) => {
    const v = [...own]
      .reverse()
      .map((l) => l?.[k])
      .find((x) => sets(x));
    return isNone(k, v) ? undefined : v;
  };
  const formats = ownOf("quality.formats") as ExactFormats | undefined;
  const put = (k: string, v: unknown) => {
    if (v !== undefined && !omit.has(k)) out[k] = v;
  };
  const tracks = ownOf("subtitles.tracks") as ReadonlyArray<string> | undefined;
  if (tracks !== undefined && !omit.has("subtitles.tracks"))
    for (const [k, v] of Object.entries(tracksRule(tracks, offer))) put(k, v);
  if (formats === undefined || offer === undefined || omit.has("quality.formats")) return out;
  for (const p of formats) {
    if (!p.parts.some((id) => offer.parts.some((x) => x.id === id && x.kind === "picture")))
      continue;
    const f = offer.formats.find((x) => x.id === p.format);
    const codec = f?.videoCodec ?? p.seen?.codec;
    const rate = f?.frameRate ?? p.seen?.frameRate;
    put("quality.height", (f === undefined ? undefined : pictureSize(f)) ?? p.seen?.height);
    // Under Convert the file is at the cap and in the codec the layers name,
    // whatever the stream it was made from.
    if (out["convert.missing"] !== true || !overCap(rate, capOf(out["quality.frameRate"])))
      put("quality.frameRate", rate === undefined ? undefined : Math.round(rate));
    if (out["convert.missing"] !== true)
      put(
        "quality.codec",
        codec === "hevc"
          ? "h265"
          : codec === "h264" || codec === "vp9" || codec === "av1"
            ? codec
            : undefined,
      );
    put("quality.hdr", f === undefined ? undefined : f.hdr === true ? "prefer" : "auto");
  }
  put("soundTracks", soundTracksOf(formats, offer));
  return out;
};

/**
 * The sound tracks exact formats take, as the `soundTracks` value that
 * names them: their languages, as the offer has them; none when they take
 * no sound track with a language.  A write that sets the formats records it
 * beside them, so a download's choices say which tracks it takes.
 */
export const soundTracksOf = (formats: ExactFormats, offer: Offer): SoundTracks | undefined => {
  const languages = formats
    .flatMap((p) => p.parts)
    .flatMap((id) => offer.parts.filter((x) => x.id === id && x.kind === "sound"))
    .flatMap((x) => (x.language === undefined ? [] : [x.language]));
  return languages.length === 0
    ? undefined
    : { _tag: "selected", languages: [...new Set(languages)] };
};

// Exact subtitle tracks as the rule that names them: their languages, and
// who made them, as `subtitles.sources` says it: automatic when every one
// is, uploaded when none is, both when they mix.  Each track is read from
// the offer, else from its id, so tracks a re-offer lost still count.
export const tracksRule = (
  tracks: ReadonlyArray<string>,
  offer: Offer | undefined,
): {
  readonly "subtitles.languages"?: ReadonlyArray<string>;
  readonly "subtitles.sources"?: SubtitleSources;
} => {
  // One spelling per language, BCP 47's, whether the offer or an id says it.
  const canonical = (l: string) => {
    try {
      return Intl.getCanonicalLocales(l)[0] ?? l;
    } catch {
      return l;
    }
  };
  const ts = tracks.flatMap((id) => {
    const p = offer?.parts.find((x) => x.id === id && x.kind === "subtitle");
    if (p?.language !== undefined)
      return [{ language: p.language, automatic: p.automatic === true }];
    const t = subtitleOfPartId(id);
    return t === undefined ? [] : [t];
  });
  if (ts.length === 0) return {};
  const auto = ts.filter((t) => t.automatic).length;
  return {
    "subtitles.languages": [...new Set(ts.map((t) => canonical(t.language)))],
    "subtitles.sources": auto === ts.length ? "automatic" : auto === 0 ? "uploaded" : "both",
  };
};

// ---- A download's change list (ARCHITECTURE.md, Choices, profiles and
// settings, "A profile is a stable key"): each choice its own layers (the
// add's, an entry's lists', the task's, the highest winning) set apart from
// what `baseline`, a profile and the user's defaults with no own layers,
// gives on `offer`.  A value that only matches Automatic is a change, since
// saving it makes it binding; one equal to a user-set or built-in value
// isn't.  Exact formats count through the rule `strip` turns them into,
// each attribute only where it differs from what the format the baseline
// alone picks on `offer` would give.  The folder and duplicates are left
// out until ticked; every `ask`, where the link leads and the choices about
// one input are never rows (`downloadOnly`), so no save, Update or Back
// carries them.  Nor is a `none`, which no profile holds: it hides the own
// value beneath it.
export interface Change {
  readonly choice: string;
  readonly before: { readonly value?: unknown; readonly source: Source };
  readonly after: unknown;
  readonly leftOut?: true;
  // It doesn't act on what the download makes, or gives way to its exact
  // formats or tracks: no save takes it, as it would change nothing.  Back
  // does, or it would act again once what holds it back is gone.
  readonly idle?: true;
  // The own key and layer that give `after` (`quality.formats` for an
  // attribute of exact formats): what Back to ‹profile› unsets.
  readonly from: string;
  readonly layer: "add" | "list" | "task";
  readonly listTask?: string;
}
const leftOutKeys: ReadonlySet<string> = new Set(["folder", "duplicates"]);
interface Given {
  readonly value: unknown;
  readonly from: string;
  readonly layer: Change["layer"];
  readonly listTask?: string;
}
const placeActs = (full: Plan, k: string) => {
  const why = full.inactive?.[k]?.why.code;
  return why === undefined || why === "replaced";
};
// The rows of where a download's subtitles go: each switch that differs from
// what the layers beneath come to, and, where the layer saved into would come
// to another place with those alone, the rest too, such as text alone, which
// holds only with the other two off, or a switch that layer itself holds.
// None where the switches the download sets (`given`) come to the same place,
// or act on nothing it makes.
const placeRows = (
  given: ReadonlyMap<string, Given | undefined>,
  own: ReadonlyArray<{ readonly layer: Change["layer"]; readonly values: Obj | undefined }>,
  full: Plan,
  beneath: Plan,
  baseline: Layers,
  others: ReadonlyArray<Change>,
  offer: Offer | undefined,
  known: Known,
): ReadonlyArray<Change> => {
  const set = [...given].filter(([k, g]) => g !== undefined && placeActs(full, k));
  if (set.length === 0) return [];
  // Only those this core has, text alone only where it is all there is.
  const keys = subtitleSwitches.filter((k) => !known.off.choices.has(k));
  const placeOf = (p: Plan): Readonly<Record<string, boolean>> => {
    const on = (k: string) => (p.choices[k] ?? p.inactive?.[k]?.choice)?.value === true;
    const besides = on("extras.subtitles") || on("embed.subtitles");
    return Object.fromEntries(
      keys.map((k) => [k, on(k) && (k !== "extras.subtitleText" || !besides)]),
    );
  };
  const [before, after] = [placeOf(beneath), placeOf(full)];
  const differ = keys.filter((k) => before[k] !== after[k]);
  if (differ.length === 0) return [];
  const saved: Obj = Object.fromEntries([
    ...others.filter((c) => c.leftOut !== true && c.idle !== true).map((c) => [c.choice, c.after]),
    ...differ.map((k) => [k, after[k]]),
  ]);
  const { profile } = baseline;
  const into: Layers =
    profile === undefined
      ? { ...baseline, defaults: { ...baseline.defaults, ...saved } }
      : { ...baseline, profile: { ...profile, values: { ...profile.values, ...saved } } };
  const rows = same(placeOf(resolve(into, offer, known)), after) ? differ : keys;
  // A switch the download doesn't set itself comes of the topmost it does.
  const top = own.findLast((l) => subtitleSwitches.some((k) => l.values?.[k] !== undefined));
  const by = set.find(([k]) => top?.values?.[k] !== undefined)?.[1] ?? set[0]![1]!;
  return rows.map((k) => {
    const { from, layer, listTask } = given.get(k) ?? by;
    const b = beneath.choices[k] ?? beneath.inactive?.[k]?.choice;
    return {
      choice: k,
      before: { value: before[k], source: b?.source ?? "automatic" },
      after: after[k],
      from,
      layer,
      ...(listTask === undefined ? {} : { listTask }),
    };
  });
};
export const changes = (
  own: Some<Layers, "add" | "list" | "task">,
  baseline: Layers,
  offer: Offer | undefined,
  known: Known,
): ReadonlyArray<Change> => {
  const bp = resolve(baseline, offer, known);
  const given = new Map<string, Given>();
  // What the download makes, its own layers included, says what acts.
  const full = resolve({ ...baseline, ...own }, offer, known);
  const levels = [
    { layer: "add" as const, values: own.add },
    ...(own.list ?? []).map((l) => ({
      layer: "list" as const,
      listTask: l.task,
      values: l.values,
    })),
    { layer: "task" as const, values: own.task },
  ];
  for (const l of levels)
    for (const [k, v] of Object.entries(l.values ?? {}))
      if (isNone(k, v)) given.delete(k);
      else if (sets(v) && isBuilt(k, v))
        given.set(k, {
          value: v,
          from: k,
          layer: l.layer,
          ...("listTask" in l ? { listTask: l.listTask } : {}),
        });
  // Languages the download names turn subtitle files on, but not from a layer
  // that also sets a switch, as the one saved into may, or as a layer of the
  // download's own that the languages beat: the switch is then a row too.
  const files = full.choices["extras.subtitles"] ?? full.inactive?.["extras.subtitles"]?.choice;
  const into = baseline.profile?.values ?? baseline.defaults;
  const naming = given.get("subtitles.tracks") ?? given.get("subtitles.languages");
  if (
    naming !== undefined &&
    files?.reason.code === "subtitle_languages" &&
    subtitleSwitches.some((k) => given.has(k) || gives(k, into?.[k]))
  )
    given.set("extras.subtitles", { ...naming, value: true });
  // Where subtitles go is one answer over three switches, so its rows are
  // worked out together, once the others are (`placeRows`).
  const switches = new Map(subtitleSwitches.flatMap((k) => [[k, given.get(k)] as const]));
  for (const k of subtitleSwitches) given.delete(k);
  const out: Array<Change> = [];
  const push = (k: string, g: Given, after: unknown, givesWay = false) => {
    const off = full.inactive?.[k]?.why.code;
    const idle =
      givesWay ||
      full.inactive?.[g.from] !== undefined ||
      (off !== undefined && off !== "replaced");
    const b = bp.choices[k] ?? bp.inactive?.[k]?.choice;
    out.push({
      choice: k,
      before: {
        ...(b?.value === undefined ? {} : { value: b.value }),
        source: b?.source ?? "automatic",
      },
      after,
      ...(leftOutKeys.has(k) ? { leftOut: true as const } : {}),
      ...(idle ? { idle: true as const } : {}),
      from: g.from,
      layer: g.layer,
      ...(g.listTask === undefined ? {} : { listTask: g.listTask }),
    });
  };
  const formats = given.get("quality.formats");
  const tracks = given.get("subtitles.tracks");
  const exact = {
    ...(formats === undefined ? {} : { "quality.formats": formats.value }),
    ...(tracks === undefined ? {} : { "subtitles.tracks": tracks.value }),
  };
  const derived: Obj = offer === undefined ? {} : strip({ task: exact }, offer);
  const differs = (k: string, g: Given) => {
    const b = bp.choices[k] ?? bp.inactive?.[k]?.choice;
    return b === undefined || b.source === "automatic" || !same(g.value, b.value);
  };
  for (const [k, g] of given)
    if (!downloadOnly(k) && !(k in derived) && differs(k, g)) push(k, g, g.value);
  out.push(...placeRows(switches, levels, full, bp, baseline, out, offer, known));
  // A place that does nothing here is the download's own all the same.
  for (const [k, g] of switches)
    if (g !== undefined && !placeActs(full, k) && differs(k, g)) push(k, g, g.value);
  if (Object.keys(derived).length === 0) return out;
  // What the baseline alone picks on this offer, as the same rules: its
  // formats, and its subtitle tracks when exact ones are given.
  const baseTracks = (bp.subtitles?.tracks ?? []).map((t) => t.part);
  const picked = strip(
    {
      task: {
        ...(formats === undefined ? {} : { "quality.formats": bp.picks ?? [] }),
        ...(tracks === undefined ? {} : { "subtitles.tracks": baseTracks }),
      },
    },
    offer,
  );
  for (const [k, v] of Object.entries(derived)) {
    // Equal to the profile's own rule, though this offer's pick differs:
    // saving it changes nothing.
    const b = bp.choices[k];
    const ruleOwn = b !== undefined && b.source !== "automatic" && same(v, b.value);
    const by = k.startsWith("subtitles.") ? tracks : formats;
    const own = given.get(k);
    if (by !== undefined && !same(v, picked[k]) && !ruleOwn) push(k, { ...by, value: v }, v);
    else if (own !== undefined && !downloadOnly(k) && differs(k, own))
      push(k, own, own.value, true);
  }
  return out;
};

// ---- Lists (ARCHITECTURE.md, Lists).

// The layers an entry's task reads (ARCHITECTURE.md, Lists, "An entry's
// task reads its list's task's layers"): `"*"` is read as unset too, the
// list's question's preselection being what the layers below give, and
// its started values are left behind.  The list's task's own layer
// becomes the innermost `list` layer, named by `list`, the list's task; an
// add's only task has none, its answers being in the add's layer.  Built-in
// profile values keep their source.
export const forEntry = (layers: Layers, list: string): Layers => {
  const clean = (values: Obj | undefined): Obj | undefined => {
    if (values === undefined) return undefined;
    return Object.fromEntries(
      Object.entries(values).filter(([k, v]) => k !== "*" && v !== "ask" && !oneInput.has(k)),
    );
  };
  const own = clean(layers.task);
  const profile = layers.profile;
  const builtInValues = clean(profile?.builtInValues);
  const defaults = clean(layers.defaults);
  const add = clean(layers.add);
  const lists = [
    ...(layers.list ?? []).map((l) => ({ task: l.task, values: clean(l.values) ?? {} })),
    ...(own === undefined ? [] : [{ task: list, values: own }]),
  ];
  return {
    ...(profile === undefined
      ? {}
      : {
          profile: {
            values: clean(profile.values) ?? {},
            builtIn: profile.builtIn,
            ...(builtInValues === undefined ? {} : { builtInValues }),
          },
        }),
    ...(defaults === undefined ? {} : { defaults }),
    types: Object.fromEntries(Object.entries(layers.types).map(([t, v]) => [t, clean(v) ?? {}])),
    ...(add === undefined ? {} : { add }),
    ...(lists.length === 0 ? {} : { list: lists }),
    ofList: true,
  };
};

// Whether an entry's task would read a choice from the layer it is set in,
// were it set there: `from` is the add's layer, or a list task's own, with
// `inner` the list tasks between that one and the entry.  `layers` are the
// entry's, as `layersOf` in Tasks gives them; `list`: the entry's task is a
// list's, which reads what a walk and a list's own files read, where an
// item's reads neither.  False for a choice about one input, which
// `forEntry` leaves out of every list layer, and for one a layer above it
// sets.
export const readsFrom = (
  layers: Layers,
  from: { readonly layer: "add" } | { readonly layer: "list"; readonly inner: ReadonlySet<string> },
  list: boolean,
) => {
  const levels = levelsOf(layers, {}, "").filter((l) => l.layer !== "started");
  const above =
    from.layer === "add"
      ? levels.slice(
          0,
          levels.findIndex((l) => l.layer === "add"),
        )
      : levels.filter(
          (l) =>
            l.layer === "task" ||
            (l.layer === "list" && l.listTask !== undefined && from.inner.has(l.listTask)),
        );
  return (key: string) =>
    !oneInput.has(key) &&
    (list || !listTaskChoice(key)) &&
    !above.some((l) => decides(key, l.values?.[key]));
};

// The choices a list's own files, such as its `tvshow.nfo`, are named and
// placed by, and the one that turns them on (`listFilesPlan`, and where
// Tasks delivers them); a test pins them to the plan.
export const listFileChoice = (key: string) =>
  key === "folder" || key === "libraryType" || key === "extras.listFiles" || isNamesKey(key);
// The choices only a list's task reads: its walk's, and the one that turns
// its own files on.  An item's task reads none.
export const listTaskChoice = (key: string) => walkChoice(key) || key === "extras.listFiles";
// Whether a list task's walk is the first reader of a choice.
export const walkChoice = (key: string) => {
  const r = readerOf(key);
  return r === "probe" || r === "screen" || r === "tabs";
};

// One listed row as the walk screens it: what the listing said of it, and
// the offer once an entry probe gave one, which says more.  `position`
// counts from the list's top as it stands now.
export interface ScreenRow {
  readonly isList: boolean;
  readonly position: number;
  readonly listKind?: string; // a list entry's kind (the engine's `ListKind`)
  readonly tab?: string; // a tab entry's tab
  // The kind and the tab of the list this row is listed in, as that
  // list's header names them; `inTab` absent outside a tab.
  readonly inList?: string;
  readonly inTab?: string;
  readonly title?: string;
  readonly englishTitle?: string; // as the engine's `Entry`
  readonly date?: string; // RFC 3339 full-date
  readonly duration?: number; // ms
  readonly views?: number;
  readonly live?: string; // `live`, `upcoming` or `was_live`; absent: not shown
  readonly offer?: Offer;
  // The part kinds its listing says its item holds, which judge the kind
  // where no offer came yet.
  readonly holds?: ReadonlyArray<PartKind>;
  // The site would give only a preview of the item (`Sites.previewOnly`).
  readonly preview?: boolean;
}
// What a screen needs and the row lacks.
export type ScreenField = "title" | "date" | "duration" | "views" | "live" | "kind" | "offer";
// `about`: whether a turn-away is about the item, which another entry of
// the add leading to that item shares (`sameItemAs`), or about this entry
// alone: its position, a nested list's kind, which depends on where it
// sits, or a preview, which only a search's listing tells.
// `unsaid`: the filters that couldn't judge a kept entry, since neither its
// listing nor its offer says what they read.
export type Screened =
  | { readonly _tag: "kept"; readonly unsaid?: ReadonlyArray<ChoiceKey> }
  | {
      readonly _tag: "turned_away";
      readonly code: "filter" | "wrong_kind" | "preview_only";
      readonly params: { readonly [k: string]: unknown };
      readonly about: "item" | "entry";
    }
  | { readonly _tag: "probe"; readonly fields: ReadonlyArray<ScreenField> };

// A nested list's kind as `filter.tab` names it: a tab by its tab; a
// playlist or album inside a Podcasts or Releases tab as that tab, since
// yt-dlp lists their podcasts and albums as playlists; the albums of a
// releases shelf as releases, a channel's uploads as its videos, the
// channels a list holds as channels, and every other list a list holds as
// playlists.  A tab whose tab the listing doesn't say is none of them.
const tabOf = (row: ScreenRow): string | undefined => {
  if (row.tab !== undefined) return row.tab;
  if ((row.inTab === "podcasts" || row.inTab === "releases") && row.listKind === "playlist")
    return row.inTab;
  switch (row.listKind) {
    case "tab":
      return undefined;
    case "album":
      return "releases";
    case "uploads":
      return "videos";
    case "channel":
      return "channels";
    default:
      return "playlists";
  }
};

const fold = (s: string) => s.normalize("NFKC").toLowerCase();
// How a value misses a filter with two ends (contract `FilterMiss`).
type Miss = (typeof FilterMiss.strict)["Type"];
type Verdict =
  | "ok"
  | "fail"
  | { readonly miss: Miss }
  | "unsaid"
  | Exclude<ScreenField, "kind" | "offer">;
interface Bounds {
  readonly min?: number;
  readonly max?: number;
}
const within = (v: number, b: Bounds) =>
  (b.min === undefined || v >= b.min) && (b.max === undefined || v <= b.max);
const between = <A extends number | string>(
  v: A,
  least: A | undefined,
  most: A | undefined,
  less: Miss,
  more: Miss,
) =>
  least !== undefined && v < least
    ? { miss: less }
    : most !== undefined && v > most
      ? { miss: more }
      : ("ok" as const);

// The choices `screen` judges a list entry by: the tab filter alone.
// Keep it to what its list-entry branch reads.
export const listEntryKeys: ReadonlyArray<string> = ["filter.tab"];
// The choices `screen` judges an item entry by: its item filters, in the
// order it tries them, and the kind.  Keep it to what its item branch reads.
export const itemEntryKeys: ReadonlyArray<string> = [
  "filter.position",
  "filter.title",
  "filter.duration",
  "filter.date",
  "filter.views",
  "filter.live",
  "kind",
  "filter.language",
  "filter.size",
];
/**
 * Those of them no listing can judge: what a task for the entry would make of
 * its offer does (`EntryMaker.judges`), so an entry with none is looked up.
 * An item added by itself is judged by its size too, never by its language
 * (`Layers.ofList`).
 */
const byOffer: ReadonlyArray<ChoiceKey> = ["filter.language", "filter.size"];
export const isByOffer = (key: unknown): boolean => byOffer.some((k) => k === key);
/** Whether `screen` judges an item entry under `choices` by what its task would make of its offer. */
export const readsOffer = (choices: Plan["choices"]): boolean =>
  byOffer.some((k) => choices[k]?.value !== undefined);

/** What a task makes of an offer: the filters that keep it from making anything, and those that couldn't judge it (`Plan.unsaid`). */
export interface OfferJudged {
  readonly filteredBy: ReadonlyArray<ChoiceKey>;
  readonly unsaid: ReadonlyArray<ChoiceKey>;
}

// The one judge of a listed row (ARCHITECTURE.md, Lists, "Each entry
// filter is an ordinary choice"), under the list task's resolved choices.
// A nested list is judged by `filter.tab` alone, never a post, and by
// Arroxy's own value only in a list whose kind judges tabs (shipped.ts,
// `listKinds`).  An item the site would give only a preview of is turned
// away under any choice, unless an offer came, whose own probe judged that.
// Any other item entry by each item filter, its position and the
// binding kind, then by the language and the size of what its task would
// download: turned away by the first that fails, in that order of
// cost (position, title, length, date, views, live, kind, language, size), even while
// another lacks what it needs; otherwise sent to an entry probe for every
// field a filter needs and neither the listing nor an offer gave; otherwise
// kept.  Titles match as text, case and width folded: kept when they hold
// any of `matches`, turned away when they hold any of `excludes`.  Bounds
// are inclusive, days included.  Live is a stream on now or to come (a
// premiere), never a past stream's recording, from the listing's mark,
// else the offer's.  What neither the listing nor the offer says never turns
// an entry away: it is kept, naming the filter (`unsaid`).
// `atSite`: the fields whose filters the downloader applied at the site,
// which pass where the row doesn't show them.  An Automatic kind keeps
// every entry, its task steering (ARCHITECTURE.md, Tasks); a binding kind
// needs the item's offer.  So do a language and a size (`readsOffer`), which
// `made` judges, as a task for the entry would (`EntryMaker.judges`); one whose listing says it holds nothing a language is said
// of needs none for that.
export const screen = (
  row: ScreenRow,
  choices: Plan["choices"],
  atSite: ReadonlyArray<Filter["field"]> = [],
  off: OffParts = nothingOff,
  made: OfferJudged = { filteredBy: [], unsaid: [] },
): Screened => {
  const valueOf = <A>(key: string) => choices[key]?.value as A | undefined;
  const filter = (key: ChoiceKey, miss?: Miss): Screened => ({
    _tag: "turned_away",
    code: "filter",
    params: { filter: key, ...(miss === undefined ? {} : { miss }) },
    about: key === "filter.position" || key === "filter.tab" ? "entry" : "item",
  });
  if (row.isList) {
    const tabs = valueOf<ReadonlyArray<string>>("filter.tab");
    if (tabs === undefined) return { _tag: "kept" };
    if (kindValuesOf(row.listKind).tab === false) return { _tag: "kept" };
    const automatic = choices["filter.tab"]?.source === "automatic";
    if (automatic && kindValuesOf(row.inList).automaticTabs !== true) return { _tag: "kept" };
    const tab = tabOf(row);
    return tab !== undefined && tabs.includes(tab) ? { _tag: "kept" } : filter("filter.tab");
  }
  const o = row.offer;
  const probed = o !== undefined;
  if (row.preview === true && !probed)
    return { _tag: "turned_away", code: "preview_only", params: {}, about: "entry" };
  // The part kinds its offer, else its listing, says it holds.
  const holds = o?.parts.map((p) => p.kind) ?? row.holds;
  // A field the row lacks: probe for it unless an offer already came, which
  // doesn't say it either, or the site applied its filter.
  const lacking = (field: Exclude<ScreenField, "kind" | "offer">, at?: Filter["field"]): Verdict =>
    at !== undefined && atSite.includes(at) ? "ok" : probed ? "unsaid" : field;
  const checks: ReadonlyArray<readonly [ChoiceKey, () => Verdict]> = [
    [
      "filter.position",
      () => {
        const b = valueOf<Bounds>("filter.position");
        return b === undefined || within(row.position, b) ? "ok" : "fail";
      },
    ],
    [
      "filter.title",
      () => {
        const t = valueOf<{
          readonly matches?: ReadonlyArray<string>;
          readonly excludes?: ReadonlyArray<string>;
        }>("filter.title");
        const matches = t?.matches ?? [];
        const excludes = t?.excludes ?? [];
        if (matches.length === 0 && excludes.length === 0) return "ok";
        // Where the site translates a title, the one the list shows, the
        // English one and the item's own differ.  The filter reads each it
        // has: a person writes it by the titles they see, and one written
        // before the language of titles changed keeps matching.
        const titles = [row.title, row.englishTitle, o?.catalog.title].flatMap((x) =>
          x === undefined ? [] : [x],
        );
        if (titles.length === 0) return lacking("title");
        const has = (words: ReadonlyArray<string>) =>
          words.some((w) => titles.some((x) => fold(x).includes(fold(w))));
        return (matches.length === 0 || has(matches)) && !has(excludes) ? "ok" : "fail";
      },
    ],
    [
      "filter.duration",
      () => {
        const b = valueOf<Bounds>("filter.duration");
        if (b === undefined) return "ok";
        const d = o?.duration ?? row.duration;
        // Pictures and files have no length to say.
        if (
          d === undefined &&
          holds?.length &&
          !holds.some((h) => h === "picture" || h === "sound")
        )
          return "ok";
        return d === undefined
          ? lacking("duration", "length")
          : between(d, b.min, b.max, "short", "long");
      },
    ],
    [
      "filter.date",
      () => {
        const b = valueOf<{ readonly after?: string; readonly before?: string }>("filter.date");
        if (b === undefined) return "ok";
        const d = o?.catalog.date ?? row.date;
        if (d === undefined) return lacking("date", "date");
        return between(d, b.after, b.before, "old", "new");
      },
    ],
    [
      "filter.views",
      () => {
        const b = valueOf<Bounds>("filter.views");
        if (b === undefined) return "ok";
        const n = o?.views ?? row.views;
        return n === undefined
          ? lacking("views", "views")
          : between(n, b.min, b.max, "few", "many");
      },
    ],
    [
      "filter.live",
      () => {
        const l = valueOf<"include" | "exclude" | "only">("filter.live");
        if (l === undefined || l === "include") return "ok";
        const live =
          row.live !== undefined
            ? row.live === "live" || row.live === "upcoming"
            : probed
              ? o.live !== undefined
              : undefined;
        if (live === undefined) return "live";
        return live === (l === "only") ? "ok" : { miss: live ? "live" : "recorded" };
      },
    ],
  ];
  const needs: Array<ScreenField> = [];
  const unsaid: Array<ChoiceKey> = [];
  for (const [key, check] of checks) {
    const v = check();
    if (v === "fail") return filter(key);
    if (typeof v === "object") return filter(key, v.miss);
    if (v === "unsaid") unsaid.push(key);
    else if (v !== "ok") needs.push(v);
  }
  const k = choices["kind"];
  // What the kind is judged by: the offer's parts, else the part kinds
  // the listing says the item holds.
  const judged: Held | undefined =
    o !== undefined ? heldOf(o, off) : row.holds === undefined ? undefined : new Set(row.holds);
  if (k !== undefined && k.source !== "automatic") {
    if (judged === undefined) needs.push("kind");
    else {
      // Read as `resolveAll` reads it: choices arrive decoded.
      const u = under({ value: k.value as KindValue, source: k.source }, judged);
      if ("wrongKind" in u)
        return {
          _tag: "turned_away",
          code: "wrong_kind",
          params: wrongKindParams(u.wrongKind),
          about: "item",
        };
    }
  }
  const spoken =
    row.holds === undefined || row.holds.some((h) => h === "sound" || h === "subtitle");
  for (const key of byOffer) {
    if (choices[key]?.value === undefined || (key === "filter.language" && !spoken)) continue;
    if (!probed) {
      if (!needs.includes("offer")) needs.push("offer");
    } else if (made.filteredBy.includes(key)) return filter(key);
    else if (made.unsaid.includes(key)) unsaid.push(key);
  }
  if (needs.length > 0) return { _tag: "probe", fields: needs };
  return { _tag: "kept", ...(unsaid.length === 0 ? {} : { unsaid }) };
};

// The kind a task for an item would make under `kind` and the part
// filters in `choices`, judged from `holds`, the part kinds a listing says
// the item holds, before its offer is known: only `filter.media` judges
// them, since a part the listing says no more of stays under the others.
// `nothing` when the kind can't be made of them; undefined when the
// listing doesn't say.  Once the offer is known, its plan says.
const madeFor = (
  holds: ReadonlyArray<PartKind> | undefined,
  kind: { readonly value: KindValue; readonly source: Source },
  choices: Plan["choices"],
): Made | "nothing" | undefined => {
  const media = choices["filter.media"]?.value as ReadonlyArray<MediaFilter> | undefined;
  const held: Held | undefined =
    holds === undefined
      ? undefined
      : new Set(holds.filter((kind) => keepsMedia(media, holds.includes("picture"))({ kind })));
  if (held === undefined) return undefined;
  const u = under(kind, held);
  return "wrongKind" in u ? "nothing" : u.made;
};

// What a task for an entry would make, from the layers it reads
// (`forEntry`), as its plan works it out and `begin` judges its
// duplicates by: its choices and kind before its item is known, and per
// item, from the item's offer once known, the kind and parts its plan
// takes; before, the kind the part kinds its listing holds make
// (`madeFor`), of any parts.  `nothing` when it would make none;
// undefined while neither says what the item holds.  `alone`: the entry is
// taken as one added by itself is (`Layers.ofList`).
export const entryMaker = (layers: Layers, known: Known) => {
  const blind = resolve(layers, undefined, known);
  const taken = (offer: Offer, alone: boolean) =>
    resolve(alone ? { ...layers, ofList: false } : layers, offer, known);
  return {
    choices: blind.choices,
    kind: blind.kind,
    makes: (
      offer: Offer | undefined,
      holds: ReadonlyArray<PartKind> | undefined,
      alone: boolean,
    ): { readonly kind: Made; readonly parts?: ReadonlyArray<string> } | "nothing" | undefined => {
      if (offer === undefined) {
        const m = madeFor(holds, blind.kind, blind.choices);
        return m === undefined || m === "nothing" ? m : { kind: m };
      }
      const p = taken(offer, alone);
      return p.made === undefined ? "nothing" : { kind: p.made, parts: p.parts ?? [] };
    },
    judges: (offer: Offer, alone: boolean): OfferJudged => {
      const p = taken(offer, alone);
      return { filteredBy: p.filteredOut?.filters ?? [], unsaid: p.unsaid ?? [] };
    },
  };
};
export type EntryMaker = ReturnType<typeof entryMaker>;

// Whether a newest-first list's walk stops at the date filter's lower
// bound once `row`, the next row screened, joins `trail`, the rows screened
// before it, as the last call returned them, with `catalog`, its offer's,
// once its entry probe or its listing gave one: once five item entries in a
// row are dated before the bound, every one listed after them is older
// still, in whichever order their probes ended.  Five, so a pinned old trailer at the top never
// stops it; an entry dated on the bound or after it, or one its offer
// still leaves undated, breaks the run.  A nested list neither counts nor
// breaks it, nor does an undated entry still waiting on its entry probe,
// which its caller passes again with its offer once the probe ends.  The
// trail is the run so far, at most five rows, each kept to its date (and
// the position every row has); the caller stores it as returned, and an
// empty one starts a list's walk.
export const stopsWalk = (
  trail: ReadonlyArray<ScreenRow>,
  row: { readonly isList: boolean; readonly position: number; readonly date?: string },
  catalog: Catalog | undefined,
  choices: Plan["choices"],
  newestFirst: boolean,
): { readonly trail: ReadonlyArray<ScreenRow>; readonly stop: boolean } => {
  const after = newestFirst
    ? (choices["filter.date"]?.value as { readonly after?: string } | undefined)?.after
    : undefined;
  if (after === undefined) return { trail: [], stop: false };
  const d = catalog?.date ?? row.date;
  if (row.isList || (d === undefined && catalog === undefined)) return { trail, stop: false };
  if (d === undefined || d >= after) return { trail: [], stop: false };
  const run = [...trail, { isList: false, position: row.position, date: d }].slice(-5);
  return { trail: run, stop: run.length >= 5 };
};

// Whether a list task's kept entries take their turns in reverse list
// order; list order otherwise.
export const reversed = (choices: Plan["choices"]): boolean =>
  choices["order"]?.value === "reversed";

// Whether a task takes its link's list (ARCHITECTURE.md, Questions, "Item
// or list applies only to a link that names both"): a link `recognize`
// says names a list, or names both with item or list set to `list`, an
// asked one by its preselection until the answer sets it.  A link naming
// an item, or one `recognize` can't tell, takes its item, whose probe may
// still find a list.
export const takesList = (
  choices: Plan["choices"],
  names: "item" | "list" | "both" | undefined,
): boolean => names === "list" || (names === "both" && choices["itemOrList"]?.value === "list");

// The filters a walk asks the downloader to apply at the site, from the
// list task's resolved choices: the position, the date, the length and the
// view count, each bound as `at_least` or `at_most`, inclusive.  The title
// and live filters stay the screen's, which also judges again whatever the
// site applied.
export const siteFilters = (choices: Plan["choices"]): ReadonlyArray<Filter> => {
  const bounds = (key: string, field: Filter["field"], lo: string, hi: string) => {
    const b = choices[key]?.value as { readonly [k: string]: unknown } | undefined;
    return [
      ...(b?.[lo] === undefined ? [] : [{ field, op: "at_least" as const, value: b[lo] as never }]),
      ...(b?.[hi] === undefined ? [] : [{ field, op: "at_most" as const, value: b[hi] as never }]),
    ];
  };
  return [
    ...bounds("filter.position", "position", "min", "max"),
    ...bounds("filter.date", "date", "after", "before"),
    ...bounds("filter.duration", "length", "min", "max"),
    ...bounds("filter.views", "views", "min", "max"),
  ];
};

// How many entries of one list an add keeps across its walks
// (ARCHITECTURE.md, Questions, "Automatic, how many is all"), from the
// list task's resolved choices and the `load_limit` setting.  What only
// the caller knows of the list (`lists.ts`, `planned`):
// `kind`: its kind as its listing gave it (shipped.ts, `landingKind`), none before its header.
// `whole`: it is taken whole, as one whose question asks which entries or
// that lies below a list the add answered which entries of is.
// `page`: the count is the room of an asking walk's page, which a kind's
// own how many never cuts: its question preselects that many instead.
// No library type ships how many or the position filter, so a value of
// one is always a user's or a built-in profile's.
export const budgetOf = (
  choices: Plan["choices"],
  loadLimit: number,
  list: {
    readonly kind?: string | undefined;
    readonly whole?: boolean;
    readonly page?: true;
  } = {},
): number | "all" => {
  const howMany = choices["howMany"];
  if (howMany?.value !== undefined) return howMany.value as number | "all";
  if ((choices["filter.position"]?.value as Bounds | undefined)?.max !== undefined) return "all";
  const own = list.page === true ? undefined : kindValuesOf(list.kind).howMany;
  if (own !== undefined) return own;
  if (list.whole ?? choices["entries"]?.asked !== undefined) return "all";
  return loadLimit;
};

/**
 * The first choice of `choices` that is one download's own, which an add of
 * several links can't hold: `none`, which turns a choice off for one, and a
 * file name typed for one file.  Asking for a name is each download's own
 * question, so an add of several may.
 */
export const ofOneLink = (
  choices: Obj | null | undefined,
): { readonly key: string; readonly code: "none_one_link" | "file_name_one_link" } | undefined => {
  for (const [key, v] of Object.entries(choices ?? {})) {
    if (isNone(key, v)) return { key, code: "none_one_link" };
    if (key === "fileName" && v !== null && sets(v)) return { key, code: "file_name_one_link" };
  }
  return undefined;
};
/** Whether a choice names the file or a folder of it, so changing it moves the path. */
export const namesPath = (key: string) => isNamesKey(key) || key === "fileName";
/**
 * The choices the file's path comes from, as the plan reads them: with the
 * pattern a typed name stands in for, whose folders it still makes.
 */
export const pathChoices = (plan: Plan): ReadonlyArray<readonly [string, Choice]> =>
  [
    ...Object.entries(plan.choices),
    ...Object.entries(plan.inactive ?? {}).map(([k, i]) => [k, i.choice] as const),
  ].filter(([k, c]) => namesPath(k) && c.value !== undefined);
// A choice about one input (exact formats, which files, a section, a live
// end): a list asks it only for its own parts, on the task for the item
// alone (ARCHITECTURE.md, Questions).
export const aboutOneInput = (key: string) => oneInput.has(key);
export const oneInputKeys: ReadonlyArray<string> = [...oneInput];

// What a list's question asks besides its entries (ARCHITECTURE.md,
// Questions): every choice the plan asks that acts on
// its items, as `plan` resolved them against the library type's sample
// offer so they don't shift as entries fill in, but those about one
// input, then every choice its walk reads that a layer set to `ask`
// itself (the entry filters, the order, the tabs, the position), each with
// its preselection and options; which entries and how many are its entries
// prompt, never a choice prompt.  Each says, as the plan does, whether a
// layer's own `ask` raised it (`Prompt.own`), so a walk's choice, which
// nothing but its own `ask` asks, always does.  `items` resolves over
// `sample`, `list` over the list's own offer, or none before its probe: the
// plan that keeps what a walk reads.
export const listPrompts = (items: Plan, sample: Offer, list: Plan): ReadonlyArray<Prompt> => {
  // A prompt that acts only once a choice about one input is set, as the
  // cut of a part, is the item's to ask: the list's question never asks it.
  const needsOneInput = (p: Prompt) =>
    p.actsWhile !== undefined &&
    p.actsWhile.every((t) =>
      t.some((c) => oneInput.has(c.choice) && (c.values === undefined || !c.values.includes(null))),
    );
  const asked = (items.prompts ?? []).filter((p) => !oneInput.has(p.key) && !needsOneInput(p));
  const walk = [...walkKeys]
    .filter((k) => k !== "entries" && k !== "howMany")
    .flatMap((key): ReadonlyArray<Prompt> => {
      const c = list.choices[key];
      if (c?.asked === undefined) return [];
      // Of a walk's choices, which no off area owns.
      const options = optionsOf(key, sample, nothingOff);
      return [
        {
          key,
          ...(c.value === undefined
            ? {}
            : {
                preselected: {
                  value: c.value,
                  layer: c.layer,
                  ...(c.listTask === undefined ? {} : { listTask: c.listTask }),
                  source: c.source,
                },
              }),
          ...(options === undefined ? {} : { options }),
          why: c.asked.why,
          step: c.step,
          ...(c.asked.own === true ? { own: true as const } : {}),
        },
      ];
    });
  return [...asked, ...walk];
};

// A list's library type pick (ARCHITECTURE.md, Library types): the type Library first delivered the list under, when it
// keeps one; else the site rules'; else from its kind and catalog: a
// channel, its tabs and uploads are Channels, an album Music, a feed
// Podcasts, a show or a list whose catalog names a season Shows, any other
// list General.  Tasks stores the pick as the list task's `picked`, which
// its entries take.  A list whose entries land alone, a search, has only the
// site rules': without one each entry picks its own (`pickType`), whatever
// an entry of it was delivered as before.
export const listType = (
  list: { readonly kind: string; readonly catalog?: Catalog },
  known: { readonly delivered?: string; readonly siteType?: string },
): LibraryType | undefined => {
  if (landsAlone(list.kind)) return isLibraryType(known.siteType) ? known.siteType : undefined;
  if (isLibraryType(known.delivered)) return known.delivered;
  if (isLibraryType(known.siteType)) return known.siteType;
  switch (list.kind) {
    case "channel":
    case "tab":
    case "uploads":
      return "channels";
    case "album":
      return "music";
    case "feed":
      return "podcasts";
    case "show":
      return "shows";
    default:
      return list.catalog?.season !== undefined ? "shows" : "general";
  }
};

// Judges what arrived against the format the picture was fetched from: a
// smaller picture (`pictureSize`), or a slower frame rate, is below it.  A
// format that says no width may mean by its height the file's own (a
// portrait's 1280) or its size (a wide film's "1080p", 804 lines tall), so
// the file has to be below it by both.  One that doesn't say its height
// judges nothing.  `cap`: the frame rate Convert brings a faster picture down
// to (`Convert.frameRate`), whose slower file is then what was asked for.
export const judge = (
  offer: Offer,
  format: string,
  arrived: { readonly width?: number; readonly height?: number; readonly frameRate?: number },
  cap?: number,
): { readonly picked: string; readonly arrived: string } | undefined => {
  const f = offer.formats.find((x) => x.id === format);
  const picked = f === undefined ? undefined : pictureSize(f);
  const size = pictureSize(arrived);
  if (f === undefined || picked === undefined || size === undefined) return undefined;
  const got = f.width === undefined ? Math.max(size, arrived.height ?? 0) : size;
  const label = (h: number, r?: number) => `${h}p${r !== undefined && r > 31 ? Math.round(r) : ""}`;
  const rate = overCap(f.frameRate, cap) ? undefined : f.frameRate;
  const below =
    got < picked ||
    (rate !== undefined && arrived.frameRate !== undefined && arrived.frameRate + 1 < rate);
  return below
    ? { picked: label(picked, rate), arrived: label(got, arrived.frameRate) }
    : undefined;
};

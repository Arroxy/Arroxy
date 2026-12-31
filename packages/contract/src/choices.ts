// Choices.  One flat table of dotted keys, one per field, yields every
// shape that crosses the wire, so a new choice is one line here and reaches
// every layer, patch, preview, question and the served schema at once:
//
//   Layer            what one layer sets: a value, `ask`, or absent (unset);
//   LayerPatch       an edit to a layer: as Layer, plus `null` to unset;
//   ResolvedChoices  what a task gets: value, layer, source, reason, ….
//
// A layer's value may also be `ask` (a question at the step that first reads
// the choice), `"*": "ask"` (Interactive) and, in an add's or a task's layer
// only, `accepted` (ARCHITECTURE.md, Questions, "Only a choice set to `ask`
// asks").
//
// The layers, as `LayerCode` names them bottom to top: shipped, defaults,
// type_defaults, profile, add, `list` (one per level when lists nest), task,
// then `started` (ARCHITECTURE.md, Choices, profiles and settings, "Each of
// six layers"; ARCHITECTURE.md, Lists, "An entry's task reads its list's
// task's layers").  Merging is the planner's; no client merges.  The
// levels a library type names are keys of this table, `names.<level>`
// (ARCHITECTURE.md, Library types, "Each level a library type names").

import { Schema, SchemaAST } from "effect";
import { ChoiceSource, Folder, LayerCode, PartId, Stamp, StepId, TaskId } from "./base.ts";
import {
  annotate,
  checked,
  anyOf,
  literal,
  arr,
  type Field,
  OwnJson,
  lit,
  opt,
  optDescribed,
  struct,
  Yes,
  vstruct,
} from "./codec.ts";
import { takesNote } from "./takes.ts";
import {
  coded,
  EditableCode,
  editability,
  inactive,
  InactiveCode,
  ProblemCode,
  problems,
  ReasonCode,
  reasons,
  SkipCode,
  skips,
  Takes,
} from "./codes.ts";
import {
  AiUpscaled,
  AudioBitrate,
  AudioContainer,
  Channels,
  choiceMessages,
  CodecPreference,
  ConvertQuality,
  ConvertSpeed,
  CoverShape,
  EvenLoudness,
  DocumentsContainer,
  Duplicates,
  ExactFormats,
  filterFields,
  type NameLevel,
  nameLevels,
  FileName,
  FrameRateCap,
  Hdr,
  HeightCap,
  HowMany,
  ImagesContainer,
  ItemOrList,
  Kind,
  LibraryType,
  LiveEnd,
  ItemNameTemplate,
  Order,
  NameTemplate,
  Section,
  Cut,
  SeedLimit,
  SoundQuality,
  SoundTracks,
  SponsorBlockCategory,
  SponsorBlockMode,
  SubtitleFormat,
  SubtitleLanguages,
  SubtitlePlace,
  SubtitleSources,
  SubtitlesWhere,
  VideoContainer,
  WhichEntries,
} from "./values.ts";

// The value that makes a choice a question.
export const Ask = lit("AskValue", "ask", "Ask: a question at the step that uses it");
// In a built-in profile's user layer only, for a key that built-in sets:
// drops the built-in's value, so the layers below apply.  Anywhere else the
// core refuses it `invalid`.
export const Inherit = lit("Inherit", "inherit", "Give way: the layers below the built-in apply");
// In a task's own layer only (an add of one input's, where that task's
// edits land): the choice is off for this task, whatever the layers below
// set, and stays off when they change; unsetting it is the way back.  It
// resolves to no value, reported as `none`.  It exists only on a choice
// whose off is having no value (`takesNone`); a choice with an off value
// of its own takes that value instead, which already holds over the layers
// below, so a fix turning a choice off writes that value, or `none` where
// there is none.
export const None = lit(
  "NoneValue",
  "none",
  "None: off for this task, whatever the layers below set",
);
// In an add's or a task's layer only: a question's prompt left as
// preselected.  It asks no more and resolves to what the layers below the
// ask give, keeping their source, so an Accepted Interactive add makes the
// file a plain add makes and picks up a profile fix at Retry.
export const Accepted = lit(
  "Accepted",
  "accepted",
  "Accepted as asked: what the layers below the ask give",
);

// Each folder level's name template; the item's names its file and
// must hold its title or id.
const namesFields = Object.fromEntries(
  nameLevels.map((l) => [`names.${l}`, l === "item" ? ItemNameTemplate : NameTemplate]),
) as {
  readonly [L in NameLevel as `names.${L}`]: L extends "item"
    ? typeof ItemNameTemplate
    : typeof NameTemplate;
};

export const choiceFields = {
  libraryType: LibraryType,
  kind: Kind,
  "quality.height": HeightCap,
  "quality.frameRate": FrameRateCap,
  "quality.hdr": Hdr,
  "quality.codec": CodecPreference,
  "convert.missing": Schema.Boolean,
  "convert.quality": ConvertQuality,
  "convert.speed": ConvertSpeed,
  "quality.sound": SoundQuality,
  "quality.channels": Channels,
  "quality.aiUpscaled": AiUpscaled,
  "quality.formats": ExactFormats, // about one input
  files: arr(PartId), // about one input: a part copy, never had
  "container.video": VideoContainer,
  "container.audio": AudioContainer,
  "container.images": ImagesContainer,
  "container.documents": DocumentsContainer,
  soundTracks: SoundTracks,
  audioBitrate: AudioBitrate,
  "embed.subtitles": Schema.Boolean,
  "embed.showSubtitles": Schema.Boolean,
  "embed.chapters": Schema.Boolean,
  "embed.tags": Schema.Boolean,
  "embed.cover": Schema.Boolean,
  "cover.shape": CoverShape,
  loudness: EvenLoudness,
  "split.chapters": Schema.Boolean,
  "split.keepWhole": Schema.Boolean,
  "extras.subtitles": Schema.Boolean,
  "extras.thumbnail": Schema.Boolean,
  "extras.description": Schema.Boolean,
  "extras.nfo": Schema.Boolean,
  "extras.lyrics": Schema.Boolean,
  "extras.transcript": Schema.Boolean,
  "extras.subtitleText": Schema.Boolean,
  "extras.listFiles": Schema.Boolean,
  "extras.playlist": Schema.Boolean,
  // About one input: exactly these tracks, in place of the languages and
  // sources, which act only while it is unset; at least one (None is the
  // subtitles off).  Before them, as a switch comes before what it switches.
  "subtitles.tracks": checked(arr(PartId), Schema.isMinLength(1, takesNote("list_not_empty"))),
  "subtitles.languages": SubtitleLanguages,
  "subtitles.sources": SubtitleSources,
  "subtitles.format": SubtitleFormat,
  "subtitles.place": SubtitlePlace,
  "sponsorBlock.mode": SponsorBlockMode,
  "sponsorBlock.categories": arr(SponsorBlockCategory),
  "section.range": Section, // about one input: a part copy, like files
  cut: Cut,
  ...namesFields,
  fileName: FileName, // about one input: one file's own name
  folder: Folder,
  itemOrList: ItemOrList,
  entries: WhichEntries,
  howMany: HowMany,
  order: Order,
  duplicates: Duplicates,
  ...filterFields,
  liveEnd: LiveEnd, // about one input
  seedLimit: SeedLimit,
} as const;
type CF = typeof choiceFields;

// Each choice's description, served on its key (values.ts, `choiceMessages`).
const descriptions = choiceMessages satisfies { readonly [K in keyof CF]: string };

type Table = { readonly [k: string]: Field };
const each = <C extends Table>(c: C, g: (f: Field, d: string, k: string) => Field) =>
  Object.fromEntries(
    Object.entries(c).map(([k, v]) => [k, g(v, descriptions[k as keyof CF], k)]),
  ) as never;
type Opt<C extends Table, X extends ReadonlyArray<Field>, N extends PropertyKey = never> = {
  readonly [K in keyof C]: ReturnType<
    typeof optDescribed<
      ReturnType<
        typeof anyOf<readonly [C[K], typeof Ask, ...X, ...(K extends N ? [typeof None] : [])]>
      >
    >
  >;
};

/**
 * The choices that take `none`: those whose off is having no value, which
 * every reader already takes as off, so `none` there needs no reader of
 * its own: the entry filters, a section, and exact subtitle tracks, whose
 * off gives the languages' tracks.
 */
export const noneKeys: ReadonlySet<string> = new Set([
  ...Object.keys(filterFields),
  "section.range",
  "subtitles.tracks",
]);
type NoneKey = keyof typeof filterFields | "section.range" | "subtitles.tracks";
export const takesNone = (key: string): boolean => noneKeys.has(key);

// A layer and its patch over the choices that layer can set.  `"*": "ask"`
// is an interactive add.  A layer keeps on the read side the choices a newer core added, so writing it
// back or exporting it never unsets them.  `extra` is a value the layer
// takes beside each choice's own, such as `inherit`; `star`, what `"*"`
// takes beside `ask`, such as the `accepted` an Interactive answer writes.
const layerOf = <
  const C extends Table,
  const X extends ReadonlyArray<Field>,
  const S extends ReadonlyArray<Field> = readonly [],
  const N extends PropertyKey = never,
>(
  name: string,
  c: C,
  extra: X,
  star: S = [] as unknown as S,
  none?: ReadonlySet<N & string>,
) => {
  const off = (k: string) => (none?.has(k as N & string) === true ? [None] : []);
  const inLayer = (k: string, f: Field) => anyOf([f, Ask, ...extra, ...off(k)]);
  const inPatch = (k: string, f: Field) => anyOf([f, Ask, ...extra, ...off(k), Schema.Null]);
  return {
    layer: annotate(
      vstruct({
        "*": opt(anyOf([Ask, ...star])),
        ...(each(c, (f, d, k) => optDescribed(inLayer(k, f), d)) as Opt<C, X, N>),
      }),
      { identifier: name },
    ),
    patch: annotate(
      vstruct({
        "*": opt(anyOf([Ask, ...star, Schema.Null])),
        ...(each(c, (f, d, k) => optDescribed(inPatch(k, f), d)) as Opt<
          C,
          [...X, typeof Schema.Null],
          N
        >),
      }),
      { identifier: `${name}Patch` },
    ),
  };
};

// An add's and a task's layers take every choice and `accepted`, for
// `"*"` too, and `none` on the choices that take it.
const all = layerOf(
  "Layer",
  choiceFields,
  [Accepted],
  [Accepted],
  noneKeys as ReadonlySet<NoneKey>,
);
export const Layer = all.layer;
export const LayerPatch = all.patch;
// As Layer, without `none`: what a layer that is no task's own holds, such
// as a question's saved answer, a draft to save as a profile, or the
// choices an action on a result set.
const plain = layerOf("PlainLayer", choiceFields, [Accepted], [Accepted]);
export const PlainLayer = plain.layer;
export const PlainLayerPatch = plain.patch;

// A profile and the defaults outlive any one input: no choice about one
// input (some files, a section's range, exact formats or subtitle tracks,
// a file name, a live end).
const {
  files: _files,
  "section.range": _range,
  "quality.formats": _formats,
  "subtitles.tracks": _tracks,
  fileName: _fileName,
  liveEnd: _liveEnd,
  ...reusable
} = choiceFields;
export const profileFields = reusable;
/**
 * The choices about a list rather than its items: which entries, how many,
 * their order, and the filters on an entry's place and tab.  An entry given
 * a profile of its own still takes these from its list, so a profile never
 * stands in for them.
 */
export const listLevel: ReadonlySet<string> = new Set([
  "itemOrList",
  "entries",
  "howMany",
  "order",
  "filter.position",
  "filter.tab",
]);
/**
 * Whether a profile and the defaults can hold a choice: one of
 * `profileFields`. Any other choice is about one input, set only in an add
 * or a task.
 */
export const profileHolds = (key: string): boolean => key in profileFields;
// A profile's layer also takes `inherit`, which only a built-in's honors.
const profile = layerOf("ProfileLayer", profileFields, [Inherit]);
export const ProfileLayer = profile.layer;
export const ProfileLayerPatch = profile.patch;
const defaults = layerOf("DefaultsLayer", profileFields, []);
export const DefaultsLayer = defaults.layer;
export const DefaultsLayerPatch = defaults.patch;

// The defaults for one library type can't set the library type.
const { libraryType: _libraryType, ...typed } = profileFields;
const type = layerOf("TypeLayer", typed, []);
export const TypeLayer = type.layer;
export const TypeLayerPatch = type.patch;

// ---- What a task, a draft or a profile resolves to.

export const Reason = annotate(coded("ReasonCode", reasons, ReasonCode), { identifier: "Reason" });
export const Editable = annotate(coded("EditableCode", editability, EditableCode), {
  identifier: "Editable",
});
export const Inactive = annotate(coded("InactiveCode", inactive, InactiveCode), {
  identifier: "Inactive",
});
// The skip an edit setting the value would meet.
export const Refused = annotate(coded("SkipCode", skips, SkipCode), { identifier: "Refused" });

// One resolved choice.  Absent when nothing acts on it for this item and
// no layer gives it a value; `value` absent with
// the reason `not_built` when this core knows the choice but doesn't act on
// it yet.  An asked choice's value, layer and source are its preselection:
// what the layers below the ask give, which stands if the prompt is left.
//   asked     a question asks it: the layer that set `ask`, or `"*": "ask"`;
//   listTask  on the `list` layer: the list's task whose own layer it is;
//   source    set (a user layer), built_in or automatic, whatever `layer`;
//   beneath   in a draft of one layer that sets it, what unsetting it
//             there would give;
//   own       on a task: the layer its edits write (its `spec.choices`)
//             sets it, rather than handing it to its profile, so
//             Clear unsets it; `later` is that value when a started step
//             read another, which applies when that step runs again;
//   pending   the value waits on Arroxy looking the link up;
//   editable  on a task: whether it can change now, and how;
//   invalid   the value a draft gave that this core refuses, so `plan`
//             answers the rest; `value` is then what applies without it.
//   inactive  once the offer is known, a choice a layer gives that doesn't
//             act under what the download makes now (a height for audio
//             only), and why: its value stays, for an answer or edit that
//             makes it act again, and it is no change;
//   refused   this item can't take the value, and an edit setting it now
//             is refused with this code; one that reached a layer before
//             the offer said so runs as the item allows: a part past the
//             item's end is cut at the end, no sound track takes the
//             original with a `not_honored` notice.
// Why a draft's value is refused: the problem the strict decode gave, a
// code with its params, and the value it refused.  Named, so the served
// schema holds it once, not once for each choice.
const InvalidChoice = annotate(
  coded("ProblemCode", problems, ProblemCode, {
    value: OwnJson,
    allowed: opt(arr(OwnJson)), // the values this core accepts, when they are few
    expected: opt(arr(Takes)), // otherwise what kind or kinds of value it takes
  }),
  { identifier: "InvalidChoice" },
);
// `value` is `none` where the highest layer naming the choice holds
// `none`; so may `beneath`'s be, under a value a started step read.
// What every choice about subtitles comes to, on `subtitles.languages`, so
// no client works it out from the switches: `off`, or their languages as that
// choice says them (`auto`, the add's language).  `tracks`: exact tracks
// stand in for the languages.  `layer`, `source`: the first layer, from the
// download down, that says whether subtitles come or in which languages.
// `where`: whether they go into files, inside the video, both or only in Transcripts, absent where
// they are off or are all the download makes; its own `layer` is the first that
// sets a switch, and its `beneath` what unsetting every switch there gives.
const whereFields = {
  value: SubtitlesWhere,
  layer: LayerCode,
  listTask: opt(TaskId),
  source: ChoiceSource,
};
const subtitlesFields = {
  value: anyOf([
    literal("SubtitlesOff", "off", "No subtitles come with the download"),
    choiceFields["subtitles.languages"],
  ] as const),
  tracks: opt(Yes),
  layer: LayerCode,
  listTask: opt(TaskId),
  source: ChoiceSource,
};
const Subtitles = annotate(
  struct({
    ...subtitlesFields,
    where: opt(struct({ ...whereFields, beneath: opt(struct(whereFields)) })),
    // What unsetting the languages and exact tracks gives, where that layer names either: `off`
    // where only the layer's own switches would keep subtitles on, which go with them.
    beneath: opt(struct(subtitlesFields)),
  }),
  { identifier: "Subtitles" },
);
const resolvedOf = <F extends Field>(f: F, none: boolean) => {
  const v = none ? anyOf([f, None]) : f;
  return struct({
    value: opt(v),
    asked: opt(struct({ layer: LayerCode, listTask: opt(TaskId) })),
    layer: LayerCode,
    listTask: opt(TaskId),
    source: ChoiceSource,
    reason: Reason,
    setBy: opt(Stamp), // the session that wrote it, for a user layer
    step: opt(StepId),
    beneath: opt(
      struct({
        value: opt(v),
        layer: LayerCode,
        listTask: opt(TaskId),
        source: ChoiceSource,
      }),
    ),
    pending: opt(Yes),
    subtitles: opt(Subtitles), // on `subtitles.languages` alone
    own: opt(struct({ later: opt(v) })),
    editable: opt(Editable),
    inactive: opt(Inactive),
    refused: opt(Refused),
    // Why the value fails its check: the problem the strict decode gave,
    // a code with its params, and the value it refused.
    invalid: opt(InvalidChoice),
  });
};

// What a task gets, every choice resolved.  Read-only, yet it keeps a
// choice a newer core added, so an older client can still show it raw.
export const ResolvedChoices = annotate(
  vstruct(
    each(choiceFields, (f, _d, k) => opt(resolvedOf(f, takesNone(k)))) as {
      readonly [K in keyof CF]: ReturnType<typeof opt<ReturnType<typeof resolvedOf<CF[K]>>>>;
    },
  ),
  { identifier: "ResolvedChoices" },
);

// A profile's own layer as it resolves: each value it sets, the user's
// changes over a built-in's own values.  A built-in's value the user gave
// way with reads `inherit`, source `set`: the layers below the profile
// give that choice ("Follows your defaults"), and unsetting it brings the
// built-in's value back.  Clients show summaries and fields from it
// without merging.
const profileValueOf = <F extends Field>(f: F) =>
  struct({ value: anyOf([f, Ask, Inherit]), source: ChoiceSource }); // set or built_in
type PF = typeof profileFields;
export const ProfileResolved = annotate(
  vstruct(
    each(profileFields, (f) => opt(profileValueOf(f))) as {
      readonly [K in keyof PF]: ReturnType<typeof opt<ReturnType<typeof profileValueOf<PF[K]>>>>;
    },
  ),
  { identifier: "ProfileResolved" },
);

// ---- What a question offers for a choice with few values.

// Each value of a choice whose schema is a closed set (an enum, a boolean),
// with its English message, in the schema's order; undefined for one with
// open values (a folder, a height, a list), whose options, if any, come
// from the offer.
type Option = { readonly value: string | number | boolean; readonly message: string };
const valuesOf = (ast: SchemaAST.AST, messages?: { readonly [v: string]: string }) => {
  const own = (ast.annotations as { readonly "x-values"?: { readonly [v: string]: string } })?.[
    "x-values"
  ];
  const m = own ?? messages;
  if (SchemaAST.isBoolean(ast))
    return [
      { value: true, message: "Yes" },
      { value: false, message: "No" },
    ];
  if (SchemaAST.isLiteral(ast)) {
    const l = ast.literal;
    if (typeof l !== "string" && typeof l !== "number" && typeof l !== "boolean") return undefined;
    return [{ value: l, message: m?.[String(l)] ?? String(l) }];
  }
  if (!SchemaAST.isUnion(ast)) return undefined;
  const out: Array<Option> = [];
  for (const t of ast.types) {
    const x: ReadonlyArray<Option> | undefined = valuesOf(t, m);
    if (x === undefined) return undefined;
    out.push(...x);
  }
  return out;
};
const strictOf = (f: Field) => ("strict" in f ? (f.strict as Schema.Top) : f);
export const choiceOptions: { readonly [key: string]: ReadonlyArray<Option> | undefined } =
  Object.fromEntries(
    Object.entries(choiceFields).map(([k, f]) => [k, valuesOf(strictOf(f as Field).ast)]),
  );

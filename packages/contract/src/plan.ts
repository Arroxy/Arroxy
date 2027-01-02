// `plan`: what the core would make, asking no site.  It takes links, or a
// write call as data (an add, or an edit of a task, an add, a profile or
// defaults), so "what is this link?", the profile preview and "what would
// this edit give?" are one call with one answer.  The same answer is what a
// question carries for its add's choices and what `get` returns as a task's
// resolved choices (ARCHITECTURE.md, Choices, profiles and settings, "The
// preview is the contract's `plan`").

import { Schema } from "effect";
import {
  Bytes,
  Count,
  Day,
  EntryId,
  OwnFolderId,
  LiveKind,
  FormatId,
  Instant,
  ItemKey,
  LayerCode,
  Offset,
  PartId,
  Path,
  Pin,
  ProfileKey,
  ProfileState,
  ResultId,
  ResultState,
  SearchKey,
  SiteKey,
  Tallied,
  TaskId,
  ProfileFrom,
  SitePath,
} from "./base.ts";
import { ResolvedChoices } from "./choices.ts";
import {
  annotate,
  arr,
  enumOf,
  nullOr,
  OwnJsonObject,
  OwnText,
  oneOf,
  opt,
  optDescribed,
  reqDescribed,
  struct,
  tagged,
  Yes,
  SiteText,
} from "./codec.ts";
import {
  coded,
  draftTurnedAway,
  DraftTurnedAwayCode,
  FolderStateCode,
  folderStates,
  ignored,
  IgnoredCode,
  NeedCode,
  needs,
  RankReasonCode,
  rankReasons,
} from "./codes.ts";
import { Action, Notice } from "./outcomes.ts";
import { FoundFileOne, TaskOne } from "./refs.ts";
import {
  Catalog,
  ConvertTarget,
  EntryWord,
  FormatLabels,
  Input,
  Kind,
  LibraryType,
  ListKind,
  NameField,
  ChoiceKey,
  OutputCode,
  PartKind,
  AudioCodec,
  VideoCodec,
} from "./values.ts";
import { AddDraft, EditDraft, serverOk } from "./writes.ts";

// ---- An offer, in Arroxy's terms.

// One encoding the site offers, carrying one or more of the item's parts.
export const Format = annotate(
  struct({
    id: FormatId,
    carries: arr(PartId),
    container: opt(SiteText),
    width: opt(Schema.Int),
    height: opt(Schema.Int),
    // The picture's size (GLOSSARY.md, picture size): what a height cap
    // holds, and the `1080p` a client names it by, never its height.
    pictureSize: opt(Schema.Int),
    frameRate: opt(Schema.Finite),
    hdr: opt(Schema.Boolean),
    videoCodec: opt(VideoCodec),
    audioCodec: opt(AudioCodec),
    bitrate: opt(Schema.Int),
    audioBitrate: opt(Schema.Int),
    channels: opt(Schema.Int),
    sampleRate: opt(Schema.Int), // the sound's, in Hz, when the site says
    size: opt(Bytes),
    // An estimate where the site gives no exact size, from its bitrate over
    // the item's length or the site's own; clients mark it as one.
    sizeApprox: opt(Bytes),
    drc: opt(Schema.Boolean),
    aiUpscaled: opt(Schema.Boolean),
    ...FormatLabels,
  }),
  { identifier: "Format" },
);

export const Part = struct({
  id: PartId,
  kind: PartKind,
  language: opt(SiteText),
  original: opt(Schema.Boolean),
  siteDefault: opt(Yes), // the sound track the site plays first, when it says
  title: opt(SiteText),
  size: opt(Bytes),
  // A sound track's labels, shown only: dubbed by the site's AI, or
  // describing the picture for blind and low-vision listeners.
  aiDubbed: opt(Yes),
  audioDescription: opt(Yes),
  // A subtitle track's source: made by the site's speech recognition, or
  // machine-translated from another track, which Arroxy never takes.
  // Neither: made by people, or not a subtitle track.
  automatic: opt(Yes),
  translated: opt(Yes),
});

// An entry's numbers (ARCHITECTURE.md, Lists, "An entry's numbers are
// fixed").
export const EntryNumbers = annotate(
  struct({
    site: opt(SiteText),
    date: opt(struct({ day: Day, count: opt(Count) })), // the count open until its day is counted
    place: opt(Count),
  }),
  { identifier: "EntryNumbers" },
);

export const Offer = annotate(
  struct({
    item: ItemKey,
    link: SiteText,
    catalog: Catalog,
    signInNeeded: Schema.Boolean,
    live: opt(LiveKind),
    availableAt: opt(Instant), // a premiere's end
    parts: arr(Part),
    // Among the formats that carry a part, in the site's own order, its
    // best last.
    formats: arr(Format),
    // Set when the link is a list.  `changes`: different at each listing,
    // as a Mix is; `total` only when the site says.
    entries: opt(
      struct({
        kind: ListKind,
        newestFirst: Schema.Boolean,
        changes: opt(Yes),
        total: opt(Schema.Int),
      }),
    ),
    outputs: arr(OutputCode),
    vr: opt(Yes), // a 360° or VR picture, shown only
    // How long the item runs, in ms, when the site says; its chapters only
    // then, in order, each with its end (the next one's start, or the
    // item's end, when the site gives none), absent when it has none.
    duration: opt(Offset),
    chapters: opt(arr(struct({ title: opt(SiteText), start: Offset, end: Offset }))),
    // Where the task's link starts playing (YouTube's `t=`, a link's
    // `#t=`), which a client offers as the part's start, never applies.
    start: opt(Offset),
  }),
  { identifier: "Offer" },
);

// ---- The answer.

/**
 * The profile a link gets with no pick for it, and the line that gives it,
 * which a client offers to change where a person picked another.  `site`: the
 * key whose record holds its site's line, which may be a part of the site it
 * is signed in at, as YouTube Music is of YouTube.
 */
export const LinkLine = annotate(
  struct({ site: SiteKey, profile: ProfileKey, from: ProfileFrom }),
  { identifier: "LinkLine" },
);

// What `recognize` says of one input: no request is made.
export const InputPlan = struct({
  input: Input,
  cleaned: opt(SiteText), // the link as kept; for a search, its words
  site: opt(SiteKey),
  // For a search, or text that isn't a link: the search it goes to, the
  // input's own, else the device's, and every search there is, that one first.
  on: opt(SearchKey),
  searches: opt(arr(struct({ key: SearchKey, name: OwnText }))),
  taken: Schema.Boolean, // a downloader takes it
  // What the link names; `unsaid` when it doesn't say whether it is an item
  // or a list, as a link of a site no rule claims or a path its site's rule
  // doesn't know, which the core reads as one item until its look-up finds
  // out, or as a gallery where `list` says so.
  names: opt(
    enumOf("LinkNames", {
      item: "An item",
      list: "A list",
      both: "An item in a list",
      unsaid: "The link doesn't say whether it is an item or a list",
    }),
  ),
  // For a link that names a list, or that doesn't say and is read as one:
  // its kind, what its site calls its entries and, when the link shows it,
  // its key.
  list: opt(struct({ kind: ListKind, entryWord: EntryWord, key: opt(ItemKey) })),
  ignored: opt(coded("IgnoredCode", ignored, IgnoredCode)),
  repeatOf: opt(Schema.Int), // index of an earlier input leading to the same download
  // No known site claims it, so it belongs to the generic site for its host,
  // and its ending doesn't say that it is a file, as an `.iso` does: a client that takes a text or a file of links (Several links, the
  // CLI's `--from`) leaves these out unless the person keeps them, since
  // most such pages hold nothing to download.
  unclaimed: opt(Yes),
  // For a link whose item `recognize` names: what the library and the queue
  // already hold for it, quiet look-ups' tasks included; `verdict` says
  // what that means for a new add.
  item: opt(
    struct({
      key: ItemKey,
      results: arr(struct({ kind: Kind, state: ResultState })),
      tasks: arr(TaskId), // unended
    }),
  ),
  // What a new add of the link would repeat, which a client shows as the
  // core says and never works out from `item`: `in_downloads`, an unended
  // task of the item that Downloads shows (`task`, the earliest), which a
  // look-up waiting for its Download, the asking paste's own row among
  // them, never is, or `continues` where this very link of that task stopped
  // working, so its bytes wait for it, unless a person paused it or gave it
  // another link that is still asked; else `had`, the library has a result of it, as a page
  // row's `downloaded` (`RowHave`) counts one: `result`, the newest whose
  // files are there, else the newest on a drive that is away, and the
  // `title` of what it is, so a client can name it with no look-up; an
  // older core gives neither.  With no such result, `inFolder` is the
  // person's own file in a folder of theirs, there when that was last
  // synced.  A second add still goes by its duplicates choice; this only says
  // so first.  A light plan gives it too, though not `item`.
  verdict: opt(
    oneOf([
      tagged("in_downloads", { task: TaskId }),
      tagged("continues", { task: TaskId }),
      tagged("had", {
        result: opt(ResultId),
        inFolder: opt(struct({ folder: OwnFolderId, file: FoundFileOne, path: SitePath })),
        title: opt(SiteText),
      }),
    ]),
  ),
  // Where the answer's links share plans (`PlanPayload.alike`): its plan's place
  // in `PlanAnswer.plans`, and what its line gives it, which that plan can't say.
  plan: opt(Schema.Int),
  line: opt(LinkLine),
  // The adds a person can make of this link alone, none when no
  // downloader takes it: Download, or the item and the list each said
  // outright; Download again where `verdict` is set; then Choose first and
  // Add paused.
  actions: arr(Action),
});

export const FolderState = struct({
  path: Path,
  state: coded("FolderStateCode", folderStates, FolderStateCode),
  free: opt(Bytes),
  need: opt(Bytes),
});

// The profile an add or a draft resolved, at the version its pin reads; a
// removed one included, which an add naming it still uses.
export const ProfileUsed = annotate(
  struct({ key: ProfileKey, version: Pin, state: ProfileState }),
  { identifier: "ProfileUsed" },
);

// One piece of a rendered name: literal text, `/` included, or a field.  A
// field is present, missing (rendered empty, and its level dropped when
// every field in it is) or unknown, waiting on the offer.
export const NameSegment = struct({
  text: SiteText,
  field: opt(NameField),
  state: opt(
    enumOf("NameFieldState", {
      present: "The offer has it",
      missing: "The offer lacks it",
      unknown: "Not known until Arroxy looks the link up",
    }),
  ),
});

// One reason in the quality rule's order, judged for this link.
//   choice   the choice it serves; absent: no choice's, such as the site's
//            demotion and order or Arroxy's own tie-break
//   verdict  met; outranked by a reason above it, which `by` names (only
//            then); not offered by any format; unknown, the format
//            doesn't say
//   decided  the pick beats a format that tied with it on every reason
//            above: what a client marks, folding the rest
// Over a sample, before Arroxy looks the link up, only the order and the
// choices: no `verdict`, `by` nor `decided`.
export const PickReason = annotate(
  coded("RankReasonCode", rankReasons, RankReasonCode, {
    choice: opt(ChoiceKey),
    verdict: opt(
      enumOf("ReasonVerdict", {
        met: "The pick has it",
        outranked: "A reason above it won",
        not_offered: "No format offers it",
        unknown: "The format doesn't say",
      }),
    ),
    by: opt(RankReasonCode),
    decided: opt(Yes),
  }),
  { identifier: "PickReason" },
);

// One part's pick and why: `format` absent over a sample.  `by`:
// ranked by the quality rule, its reasons listed, or the format the person
// picked, matched by its id or by what they were shown (a notice says so),
// with no reasons; one not found is ranked.  `thumbnail`: the pick is the
// item's thumbnail, `part` its id among the offer's thumbnails.
export const PartPick = annotate(
  struct({
    part: PartId,
    kind: PartKind,
    thumbnail: opt(Yes),
    format: opt(FormatId),
    by: enumOf("PickedBy", {
      ranked: "Ranked by the quality rule",
      id: "The format the person picked",
      seen: "Matched by what the person was shown",
    }),
    reasons: arr(PickReason),
  }),
  { identifier: "PartPick" },
);

// What a draft answer to a list's which-entries question keeps under the
// profiles it gives entries, counted and judged as the answer would
// be.  `byProfile`: one group first for the entries no row of the draft
// gives a profile (no `profile`), which read the draft's `profile` for all
// of them, else the download's; then one per profile its rows give, in
// their order; each with how many entries it starts there, within
// the list's budget and the how many the answer applies, as the Accept's
// `size` counts them less the ones its `skipped` names, so the groups add up
// to what Download starts (`count` absent and `known` false when nothing
// bounds it); `gone`, a profile removed since the draft gave it, which the
// answer refuses (`not_found`) and which counts and judges nothing, the
// first group's when it is the draft's `profile`.  The first group also
// holds the entries not listed yet that the answer takes.  `entries`: each
// entry the question shows that the draft gives a profile, by a row or
// `profile`, kept or not, with its verdict under that profile (`out`
// absent: that profile keeps it, and `unsaid` the filters that then can't
// judge it, as a listed record's) and whether its result is one the add's
// duplicates choice skips there (`had`); and each other the question shows
// that the draft's choices judge otherwise than its listed record says,
// with that verdict.  An entry the draft keeps that
// the question doesn't show counts one in its profile's group, whose count
// is then not known, since the walk may never list it and its filters
// judge it only then.
// `preselected`, when the draft gives entries profiles: the shown entries
// its preselection keeps, with the entries it gives profiles judged under
// them and each taking a place of the list's how many, in listing order, so
// a client ticks those and not what the listed records' `preselected` says,
// which judges every entry under the download's profile; `preselectsRest`
// then says whether that preselection also takes the entries not listed
// yet, and `preselectsRestUpTo` the most of them it takes, as the question's
// prompt does without profiles.  The total stays the Accept's `size`.
export const Screened = annotate(
  struct({
    byProfile: arr(
      struct({
        profile: opt(ProfileKey),
        count: opt(Tallied),
        known: Schema.Boolean,
        gone: opt(Yes),
      }),
    ),
    entries: arr(
      struct({
        entry: EntryId,
        out: opt(coded("DraftTurnedAwayCode", draftTurnedAway, DraftTurnedAwayCode)),
        unsaid: opt(arr(ChoiceKey)),
        had: opt(Yes),
      }),
    ),
    preselected: opt(arr(EntryId)),
    preselectsRest: opt(Yes),
    preselectsRestUpTo: opt(Tallied),
  }),
  { identifier: "Screened" },
);

// One task the input or draft would make, or one a draft changes.
/** What a remake in place can't do yet, by `plan`'s `notBuilt` code, in the core's words. */
export const remakeNotBuilt = {
  untag_loudness: "Taking the loudness tags out of the file",
  embed_subtitles: "Embedding subtitles the file doesn't hold",
  embed_cover: "Embedding a cover the file doesn't hold",
  embed_chapters: "Embedding chapters the file doesn't hold",
  unsquare_cover: "Turning a square cover back to its shape as served",
  repack: "A container that would re-encode or drop one of the file's streams",
} as const;

// What a list's choices make each of its downloads, said before any is looked
// up: a video's picture size at most (`height`, absent for the best the site
// has), and the codec and file format it is sure to have.  A preference the
// site may not meet is left out, such as a codec without Convert.  `message`
// says it all in English.
export const Each = annotate(
  struct({
    kind: Kind, // video, picture or audio
    height: opt(Schema.Int),
    codec: opt(ConvertTarget),
    container: opt(
      enumOf("EachContainer", {
        mp4: "MP4",
        mkv: "MKV",
        m4a: "M4A",
        mp3: "MP3",
        opus: "Opus",
        flac: "FLAC",
        wav: "WAV",
      }),
    ),
    message: OwnText,
  }),
  { identifier: "Each" },
);

export const Planned = annotate(
  struct({
    input: opt(InputPlan),
    task: opt(TaskOne),
    // Where the offer judged came from.
    offer: enumOf("PlanOffer", {
      sample: "The sample offer the core ships for the library type",
      fresh: "A fresh offer Sites already holds for the item",
      task: "The task's own offer",
      none: "No offer: what recognize names only",
    }),
    sample: opt(LibraryType),
    // For an action on a result: what the core would make of it from its
    // choices, which also decide whether `add` takes it (ARCHITECTURE.md,
    // Library): a copy beside the file, the file remade in place, nothing,
    // the choices changing nothing of it, or a remake this core can't make
    // yet, which `add` refuses `not_built`; `notBuilt` says what, which a
    // client words.
    outcome: opt(
      enumOf("ActionOutcome", {
        copy: "A copy made beside the file",
        in_place: "The file remade in place, the old one sent to the trash",
        nothing: "The choices change nothing of the file",
        not_built: "A remake in place this core can't make yet",
      }),
    ),
    notBuilt: opt(enumOf("RemakeNotBuilt", remakeNotBuilt)),
    // For an action on a result: each pass a layer beyond the action's own
    // choices adds to a copy, such as a profile that converts, with the choices
    // that ask for it.  The dialog names it ("also from the profile"), and
    // turning it off writes `off` in the add's own layer alone, never in
    // the layer they come from.
    also: opt(
      arr(
        struct({
          pass: enumOf("PlanPass", {
            cut: "Cuts a section",
            audio: "Makes the sound alone",
            convert: "Converts the picture or sound",
            loudness: "Tags or adjusts the loudness",
            split: "Splits at the chapters",
            embed: "Embeds tags, subtitles or a cover",
          }),
          from: LayerCode,
          choices: arr(ChoiceKey),
          // What the add's own layer writes to turn the pass off: a value
          // for each of `choices`, to merge into the draft's choices.
          off: OwnJsonObject,
          // Present when the add's own layer turns the pass off now (an
          // action named for a change to this file turns its layers'
          // passes off): what it writes to turn the pass on again.
          on: opt(OwnJsonObject),
        }),
      ),
    ),
    profile: nullOr(ProfileUsed), // null: a draft of your defaults, which no profile reads
    // For a link of an add's draft: where its profile came from.
    profileFrom: opt(ProfileFrom),
    // For a link of an add's draft: what its line gives it.
    line: opt(LinkLine),
    // The versions it read every layer at, which `add` takes as `pin`.
    pin: Pin,
    choices: ResolvedChoices,
    // Each output's name in segments; `path` once every field is known.
    // `stem`, the file's name without its ending, once the fields are known,
    // and `ending`, without its dot, once the plan knows it, so no client
    // splits a path of the core's OS.  Where `fileName` names the file,
    // `pattern` is the stem the file would have without it, and why it isn't
    // called what was typed: `cleaned`, a character no file name holds was
    // replaced or dropped; `shortened`, it was too long; `taken`, a file has
    // that name now or another delivery holds it, so `stem` and `path` carry
    // a number.  `taken` is a forecast from the names the core can look up
    // without listing the folder, absent when it gives no answer: the
    // delivery decides, and may number a name this found free.
    names: arr(
      struct({
        output: OutputCode,
        segments: arr(NameSegment),
        path: opt(SitePath),
        stem: opt(SiteText),
        pattern: opt(SiteText),
        ending: opt(SiteText),
        cleaned: opt(Yes),
        shortened: opt(Yes),
        taken: opt(Yes),
      }),
    ),
    folder: opt(FolderState),
    // What it still needs before it can make this: a probe, an answer, a
    // sign-in, a folder, a tool.
    needs: arr(coded("NeedCode", needs, NeedCode)),
    notices: arr(Notice), // what it would report: not honored, container forced, …
    // What its picks come to once the offer is known, the picture, each
    // sound track, the subtitle tracks and a section's share included:
    // `estimate`, some figure is the site's estimate or a section's share
    // ("about"); `partial`, a picked picture or sound format says no size,
    // so it is at least this; `another`, what is fetched isn't the file the
    // choices name: its picture is of another size or codec than they ask for, or
    // the file is made from it, as a sound out of a video, so these bytes aren't
    // that file's.
    size: opt(struct({ bytes: Bytes, estimate: opt(Yes), partial: opt(Yes), another: opt(Yes) })),
    // The item has no such part, so the kind its choices name can't be made of
    // it: a download under them asks what to make instead.
    lacks: opt(Kind),
    // Under Convert, once the offer is known: the file each height and
    // range gives in the codec Convert makes, which the picker shows in
    // place of the site's streams.  A card's height is its picture size, so
    // a 720 by 1280 portrait video's card is 720.  Highest first, SDR before HDR; none HDR
    // for H.264, whose file is SDR.  `source`, the format the card's pick
    // takes, the target's own where the site serves it there, and `parts`,
    // what that pick takes, as `quality.formats` names it; `converts`,
    // it isn't, or it is above the frame-rate cap; `size`, what the picks come
    // to with it, counted as `size`.  A card's `codec` is its file's where
    // that isn't the cards' own, and its `frameRate` the cap it is brought
    // down to.  Under a cap alone the cards show only where some picture is
    // above it (`frameRate`), and `codec` is what those are made in.  `slow`:
    // no graphics card on this computer makes it, so the processor does.
    converted: opt(
      struct({
        codec: ConvertTarget,
        frameRate: opt(Schema.Int),
        slow: opt(Yes),
        cards: arr(
          struct({
            height: opt(Schema.Int),
            hdr: opt(Yes),
            codec: opt(VideoCodec),
            frameRate: opt(Schema.Int),
            source: FormatId,
            parts: arr(PartId),
            converts: opt(Yes),
            size: struct({ bytes: Bytes, estimate: opt(Yes), partial: opt(Yes) }),
          }),
        ),
      }),
    ),
    // Each part's format and why, in the offer's part order.
    picks: opt(arr(PartPick)),
    // Save as new profile, Update ‹profile› and Back to ‹profile›, each
    // with its change list.  A list task's draft that answers its
    // open question (`pick`) adds its Accept, the draft as it stands, with
    // the size it starts, each entry counted only when the profile the
    // draft gives it, else the download's, keeps it; none for a draft the
    // answer would refuse.
    actions: arr(Action),
    // A list task's draft that answers its open question: what the answer
    // keeps under each profile it gives entries.  Absent for a draft
    // the answer refuses for any reason but naming entries the question
    // doesn't show or a removed profile.
    screened: opt(Screened),
    // For a list's download: what each of the list's downloads is made as,
    // under the profile the draft's answer gives them all, else the list's.
    // Absent where that isn't one thing: the kind takes everything a link
    // has, the answer gives some entries other profiles, or the kind has no
    // quality, such as images.
    each: opt(Each),
  }),
  { identifier: "Planned" },
);

// `actions`: Look up, one interactive add of every link, which skips each
// one it leaves out with its reason, marked a look-up; planned
// from an add's draft, with the draft's profile and choices.  Its tasks
// read the current versions until their Download, whatever pin it names.
// Absent when no link is taken, and for a subscription's draft.
// `inputs`: a light plan's (`light`) and one's whose links share plans
// (`alike`), each link as `recognize` and an add's skip rules see it, with no
// adds of its own (its `actions` hold a search of words alone) and not what the
// library holds of it beyond its `verdict` (`item`); `planned` is then empty, but
// for a draft with no link, which has its one plan there.
// `plans`: for `alike`, the plans the links come to, each once, without
// `input` or `line`; each of `inputs` names its own (`InputPlan.plan`), also one
// an add leaves out.  How many there are goes by the profiles, the sorts of link
// and what Arroxy knows of their sites, never by how many links there are; only
// an action on a result has one of its own.
export const PlanAnswer = struct({
  planned: arr(Planned),
  inputs: opt(arr(InputPlan)),
  plans: opt(arr(Planned)),
  actions: opt(arr(Action)),
});

// Without `offer`: an offer Sites already holds or the task's own, else the
// sample of the resolved library type.
const PlanOffer = oneOf([
  tagged("sample", { libraryType: opt(LibraryType) }),
  tagged("input", { input: Input }),
]);

// Links, as a client picked them out of a text (the rest of the text never
// leaves the device), or the add or edit call it is about to send.  `light`,
// of links or an add draft: only what each link is (its site, whether a
// known site claims it, whether an add would take or skip it) and the Look
// up, in `inputs`, with no plan per link, for a text or file of thousands
// of links (Several links, the CLI's `--from`); refused beside an edit.
export const PlanPayload = struct({
  of: reqDescribed(
    oneOf([tagged("links", { inputs: arr(Input) }), AddDraft, EditDraft]),
    "What to plan: links, or the add or edit call a client is about to send",
  ),
  light: optDescribed(
    Yes,
    "true: only what each link is and the Look up, for thousands of links; refused beside an edit",
  ),
  alike: optDescribed(
    Yes,
    "true: links that come to the same plan share one, for thousands of links; refused beside light or an edit",
  ),
  offer: optDescribed(
    PlanOffer,
    "What to plan against: a library type's sample, or one input; absent, what is known, else the sample",
  ),
  serverOk,
});

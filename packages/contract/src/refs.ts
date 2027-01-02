// Refs (ARCHITECTURE.md, Contract and handshake, "The contract is eight
// calls over refs").  A ref's _tag is its record type; a find query is a
// ref.  `get` takes one record's; `find`, `watch`, `edit`, `remove` and
// `wait` take either.
//
// Each record type has its own `where` and its own `groupBy` keys, each
// defined once, so a field or value that doesn't apply to the type fails
// the strict codec with its path, and a set never silently widens.
//
// A set is a set however it is spelled: `where.ids` names records one by
// one, a filter names them by what they are, and `where.reach` names the
// records a set's action counted when it was read (ARCHITECTURE.md,
// Contract and handshake, "An action is a code and one call").  A write
// through a set is a write on each record it reaches.
//
// A ref the core composes (a count's, a group's, a report's) is opaque on
// the client, like an action's call: the client sends it back as it came,
// so it never widens a set by dropping a `where` field it doesn't know.

import { Schema } from "effect";
import {
  AddKey,
  Cause,
  ClientKind,
  DeviceId,
  EntryId,
  BesideFileId,
  FoundFileId,
  OwnFolderId,
  GroupWant,
  Instant,
  ItemId,
  ItemKey,
  Mover,
  Offset,
  Owner,
  PausedBy,
  TaskSection,
  ProfileGroupId,
  ProfileKey,
  ProfileState,
  ReachId,
  ResultId,
  ResultState,
  SignInState,
  SiteKey,
  SubscriptionState,
  StepKind,
  Tallied,
  TaskId,
  TaskState,
  TaskWant,
} from "./base.ts";
import {
  AiAnswerId,
  AiServiceId,
  AiState,
  AskKind,
  TextDoes,
  TextModelId,
  TextState,
} from "./texts.ts";
import { TorrentCategoryId, TorrentId, TorrentState } from "./torrents.ts";
import {
  annotate,
  anyOf,
  arr,
  enumOf,
  type Field,
  type Fields,
  OwnJsonObject,
  SiteJson,
  lit,
  opaque,
  oneOf,
  opt,
  optDescribed,
  Yes,
  reqDescribed,
  struct,
  tagged,
  OwnText,
  SiteText,
} from "./codec.ts";
import {
  FailureCode,
  HoldCode,
  LeftOutCode,
  NoticeCode,
  SignInWhy,
  TurnedAwayCode,
  WaitCode,
} from "./codes.ts";
import {
  CatalogIs,
  CatalogWhere,
  catalogFields,
  Chip,
  Kind,
  LibraryType,
  Shown,
  SettingKey,
  SignInMode,
  ListGroup,
} from "./values.ts";

// One walk of a list task: its first walk, a walk on for more entries, or a
// subscription's check, each a restart in a new attempt epoch.
export const WalkKey = Schema.Struct({
  task: TaskId.annotateKey({ description: "The list's task" }),
  epoch: Schema.Int.annotateKey({
    description:
      "Which time the list was looked through: 1 for the first and one more at each restart, such as a Retry",
  }),
}).annotate({
  identifier: "WalkKey",
});

// A span of time: from `after`, included, up to `before`, not included.
const Between = annotate(
  struct({
    after: optDescribed(Instant, "From this RFC 3339 time, included"),
    before: optDescribed(Instant, "Up to this RFC 3339 time, not included"),
  }),
  { identifier: "Between" },
);
// An entry's numbers are three (ARCHITECTURE.md, Lists, "An entry's numbers
// are fixed"): `by` says which one the range filters.
const Numbered = annotate(
  struct({
    by: reqDescribed(
      enumOf("Numbering", {
        site: "The site's own number",
        date: "The date, with a same-day count",
        place: "Its place among the list's item entries",
      }),
      "Which of its numbers the range is of",
    ),
    from: optDescribed(OwnText, "From this number, included; for a date, a day such as 2026-11-17"),
    to: optDescribed(OwnText, "Up to this number, included; for a date, a day such as 2026-11-17"),
  }),
  { identifier: "Numbered" },
);
// A filter's description is what a client shows beside its field: a person
// new to Arroxy reads it, so it says what the filter keeps, in their words.
const where = <const I extends Field, const F extends Fields>(type: string, ids: I, f: F) =>
  annotate(
    struct({
      ids: optDescribed(arr(ids), "Only these, by their keys"),
      text: optDescribed(OwnText, "Whose title, key or link contains this"),
      ...f,
    }),
    { identifier: `${type}Where` },
  );

// The codes a task or an add carries now, by kind, since one code can be
// both a notice and a failure (`wrong_kind`).
const carried = {
  notice: optDescribed(arr(NoticeCode), "With one of these notices"),
  failure: optDescribed(arr(FailureCode), "Failed with one of these failures"),
};
const managedBy = optDescribed(arr(Owner), "Written by this configuration file or tool");
// Filters several record types share, worded once.
const atSites = optDescribed(
  arr(SiteKey),
  "At these sites, by key, name or host, such as youtube, Vimeo or vimeo.com",
);
const forLibraryType = optDescribed(arr(LibraryType), "For this library type");
const becauseOf = optDescribed(arr(Cause), "Held or failed because of this");
const addedFrom = optDescribed(arr(ClientKind), "Added from this app or tool");
const readingProfile = optDescribed(arr(ProfileKey), "Reading this profile");
const makingKind = optDescribed(arr(Kind), "Making this kind");
const ofKind = optDescribed(arr(Kind), "Of this kind");
const filesIn = optDescribed(arr(ResultState), "Its files are in this state");
const itemGone = optDescribed(Schema.Boolean, "Its item was removed at its site");

// A task's trouble (GLOSSARY.md, trouble): what holds it while it waits,
// or what it failed with, and the one thing it is about: the first its
// params name of a site, a tool, a folder (`path`), a route, a resource or
// an engine (`about`), absent for a code that names none.  Tasks with one trouble wait on one thing and take
// one fix, so the queue counts them once.
export const Trouble = annotate(
  oneOf([
    struct({
      of: lit("TroubleHold", "hold", "Held"),
      code: HoldCode,
      about: opt(OwnText),
    }),
    struct({
      of: lit("TroubleFailure", "failure", "Failed"),
      code: FailureCode,
      about: opt(OwnText),
    }),
  ]),
  { identifier: "Trouble" },
);

// All fields AND together; each array ORs its values.  `ids` takes the
// record type's own keys; `text` matches titles, keys and links (a task's
// says more).
export const TaskWhere = where("Task", TaskId, {
  text: optDescribed(
    OwnText,
    "Whose title, artist or uploader, the title of a list it came from or site's name contains this, or, from 4 characters on, whose link or id at its site does or whose key starts with it",
  ),
  add: optDescribed(arr(AddKey), "Made by these adds"),
  // Tasks whose origin leads to this list, or to this list's task, at any
  // depth; never the list's own task.
  origin: optDescribed(
    arr(anyOf([ItemKey, TaskId])),
    "From this list, at any depth, its own task left out",
  ),
  // These tasks and every task whose origin leads to them: what `wait` on a
  // task waits for.  `origin` leaves the list's task out, so "a list's
  // failed entries" never includes the list task itself.
  under: optDescribed(arr(TaskId), "These tasks and every task from their lists"),
  item: opt(arr(ItemKey)),
  site: atSites,
  number: opt(Numbered), // its entry's, in its origin
  client: addedFrom,
  state: optDescribed(arr(TaskState), "In this state"),
  pausedBy: optDescribed(arr(PausedBy), "Paused by itself, its add or the whole queue"),
  // The tasks a set's action counted when it was read, which its call
  // reaches less those changed since; opaque, and held for this start only.
  reach: optDescribed(ReachId, "The tasks an offered command counted, as it printed them"),
  ...carried,
  hold: optDescribed(arr(HoldCode), "Held for one of these reasons"),
  trouble: optDescribed(
    arr(Trouble),
    "Held or failed for one of these troubles: the same hold or failure about the same site, tool or folder",
  ),
  wait: optDescribed(arr(WaitCode), "Waiting for one of these reasons"),
  // `seed` finds what seeds now.
  step: optDescribed(arr(StepKind), "With a step of this kind running"),
  live: optDescribed(Schema.Boolean, "Live recordings and premieres"),
  cause: becauseOf,
  movedBy: optDescribed(arr(Mover), "Waiting on Arroxy, or on a person"),
  // The task's own `needsPerson`: the tasks the queue counts in Needs you,
  // beside the core's own notices that need a person, on the queue's
  // record.
  needsPerson: optDescribed(
    Schema.Boolean,
    "Needs you: failed, asks a question, or waits on a hold only you can lift; Arroxy's own notices that need you are on the queue",
  ),
  // The task's own `section`, which the queue's `sections` count.
  section: optDescribed(arr(TaskSection), "In this section of Downloads"),
  // The rows of Downloads' finished part (ARCHITECTURE.md, Waits, "Each
  // finished or cancelled task has one row"): a finished or cancelled download
  // by itself, or the outermost list above it, once nothing of that list is to
  // come, unless that list's own task failed.  The other filters match a list by the finished and cancelled
  // downloads under it, one of which must match them all; `ids` names the rows.
  // For `find` and `watch`: the set's total counts the rows, and its actions
  // reach the downloads that match, by their own refs, so a write or a `wait` names no such set.  Counted by
  // a key, a row counts once for each value a download it stands for has: how many rows a filter by it leaves.
  finishedRow: optDescribed(
    Yes,
    "Finished and cancelled downloads as Downloads shows them, a list's as one row once nothing of it is to come",
  ),
  // The task's own `quietLookUp`: the queue counts by state only the tasks
  // that are not, its downloads.
  quietLookUp: optDescribed(
    Schema.Boolean,
    "A pasted link's look-up, waiting for its paste's Download rather than downloading",
  ),
  // A list's own task, which walks its list and starts a task for each entry it keeps: no
  // download itself, so what counts downloads leaves it out (`false`).
  listTask: optDescribed(
    Schema.Boolean,
    "A list's own task, which starts a download for each entry it keeps, rather than a download",
  ),
  want: optDescribed(arr(TaskWant), "What you asked of it itself, not of its add or the queue"),
  kind: makingKind,
  // As the result filter of that name says it of what they made.
  transcript: optDescribed(
    Schema.Boolean,
    "Finished, with a transcript kept, or, false, a video or sound with none",
  ),
  libraryType: forLibraryType,
  profile: readingProfile,
  // Unended tasks whose still-editable choices would differ at the current
  // versions: what Use current versions reaches.
  versions: optDescribed(
    lit("VersionsFilter", "older", "Reads an older version that would change it"),
    "Reading a profile or defaults version that has changed since",
  ),
  added: optDescribed(Between, "Added in this span"),
  ended: optDescribed(Between, "Ended in this span; a task that hasn't ended matches none"),
});

export const AddWhere = where("Add", AddKey, {
  subscription: optDescribed(Schema.Boolean, "Subscriptions only, or none of them"),
  list: optDescribed(arr(ItemKey), "Of these lists"),
  state: optDescribed(arr(SubscriptionState), "A subscription in this state"),
  want: optDescribed(arr(GroupWant), "Paused or going"),
  ...carried,
  cause: becauseOf,
  client: addedFrom,
  device: optDescribed(
    arr(DeviceId),
    "Added from these devices, by the ids their device records give",
  ),
  // Whether the add is a paste waiting for its Download: some link of it
  // still looked up that no Download covered, ticked or not.  It offers
  // Download (`accept`) while one of those is ticked.
  offersDownload: optDescribed(
    Schema.Boolean,
    "True: a paste with links still looked up that no Download covered yet; false: every other add",
  ),
  kind: makingKind,
  libraryType: forLibraryType,
  profile: readingProfile,
  managedBy,
  added: optDescribed(Between, "Added in this span"),
});

export const EntryWhere = where("Entry", EntryId, {
  text: optDescribed(
    OwnText,
    "Whose title contains this, or, from 4 characters on, whose item's id at its site does or whose key starts with it",
  ),
  list: optDescribed(arr(ItemKey), "Of these lists, nested lists included"),
  item: opt(arr(ItemKey)), // entries that lead to these items
  add: optDescribed(arr(AddKey), "As these adds decided them"),
  walk: opt(arr(WalkKey)), // entries these walks or checks found undecided
  decision: optDescribed(
    arr(
      enumOf("DecisionKind", {
        kept: "Kept",
        turned_away: "Turned away",
        undecided: "Not decided yet",
      }),
    ),
    "Kept, turned away or not decided yet",
  ),
  reason: optDescribed(arr(TurnedAwayCode), "Turned away for this reason"),
  // records.ts, TaskRecord.leftOut
  leftOut: optDescribed(
    arr(LeftOutCode),
    "Left out of its list for this, as the list's leftOut counts it",
  ),
  duplicate: optDescribed(Schema.Boolean, "Kept, and its download ended as a duplicate"),
  result: optDescribed(arr(ResultState), "Its kept item's files are in this state"),
  gone: itemGone,
  taskRemoved: optDescribed(Schema.Boolean, "Kept, and its task removed before making anything"),
  // records.ts, Decision
  counts: optDescribed(Schema.Boolean, "Counts toward its add being complete"),
  kind: ofKind,
  number: opt(Numbered),
  catalog: optDescribed(CatalogIs, "Whose catalog field is exactly this, as read from its site"),
});

// Where a `text` is looked for in what the Library keeps.
export const TextIn = enumOf("TextIn", {
  name: "Titles, artists and other catalog fields, links and ids",
  transcript: "What transcripts say",
  description: "What its site says of it",
});
// Whether any words of a thing are kept, whichever of its files says them.
export const TranscriptKept = enumOf("TranscriptKept", {
  kept: "A file of it, downloaded or in a folder of the person's own, has a transcript",
  none: "It has a video or sound, downloaded or the person's own, and none of its files has a transcript, a translation aside",
});
// Whose a thing's file is.
export const FileFrom = enumOf("FileFrom", {
  downloads: "Arroxy downloaded it, and it isn't removed",
  own: "The person's own",
});
export const ItemWhere = where("Item", ItemKey, {
  text: optDescribed(
    OwnText,
    "Whose title, artist or other catalog field or file name contains this, or, from 4 characters on, whose link or id at its site does; a shorter one skips that id in a file name too",
  ),
  textIn: optDescribed(
    arr(TextIn),
    "With text: looked for in these; absent: in names alone, those of its files among them",
  ),
  transcript: optDescribed(arr(TranscriptKept), "With a transcript, or without one"),
  site: atSites,
  transcriptWithin: optDescribed(
    arr(TranscriptKept),
    "With a transcript, or without one, a list judged by what it holds, nested lists included: with one where anything in it has one",
  ),
  isList: optDescribed(Schema.Boolean, "Lists only, or none of them"),
  listGroup: optDescribed(arr(ListGroup), "Lists of these kinds only"),
  gone: optDescribed(Schema.Boolean, "Removed at its site"),
  following: optDescribed(Schema.Boolean, "Followed by the person, or not"),
  found: optDescribed(
    arr(FoundFileId),
    "With one of these files of the person's own, by their ids",
  ),
  opened: optDescribed(Yes, "With a file the person opened by itself"),
  read: optDescribed(Yes, "With a file whose text the person opened"),
  // The latest played first, a few at most.  Of a course, album, playlist, show
  // or podcast, and with `list` of any list: the one part to go on with, the one
  // played last, or, once that was played to its end, the next that has a file to
  // play and isn't taken out; of a list so asked for with none, its first that
  // has one (`ItemRecord.goOn`, `first`).  Of anything else: itself, where it is long enough
  // to be left midway and was.
  goOn: optDescribed(Yes, "What the person can go on with: left midway, or next in its list"),
  fileFrom: optDescribed(arr(FileFrom), "With a file from here, whether it is there now or not"),
  list: optDescribed(
    arr(ItemKey),
    "Held by one of these lists, nested lists included; what the person took out of one is left out unless shown names taken_out",
  ),
  makingText: optDescribed(arr(TextState), "With a file whose text stands so"),
  textUnwritten: optDescribed(
    Yes,
    "Left without the transcript or translation asked for, and not tried again or dismissed since",
  ),
  inFolder: optDescribed(
    arr(OwnFolderId),
    "With a file in one of these folders of the person's own, or a course made of one in it",
  ),
  result: filesIn,
  kind: optDescribed(arr(Kind), "Having a result of this kind"),
  catalog: optDescribed(CatalogIs, "Whose catalog field is exactly this, as read from its site"),
  shown: optDescribed(arr(Shown), "Where the Library shows it; none of these without files"),
  chip: optDescribed(arr(Chip), "Under one of these in the Library"),
  newest: optDescribed(
    Between,
    "Whose newest file, a list's of all it holds, was made in this span",
  ),
});

export const ResultWhere = where("Result", ResultId, {
  text: optDescribed(
    OwnText,
    "Whose title, artist, album or other catalog field contains this, or whose transcripts or description say these words, or, from 4 characters on, whose link or id at its site contains it or whose key starts with it",
  ),
  item: opt(arr(ItemKey)),
  site: optDescribed(
    arr(SiteKey),
    "From these sites, by key, name or host, such as youtube, Vimeo or vimeo.com",
  ),
  state: filesIn,
  kind: ofKind,
  libraryType: forLibraryType,
  gone: itemGone,
  catalog: optDescribed(
    CatalogWhere,
    "Whose catalog field is exactly this, or null for those without it",
  ),
  made: optDescribed(Between, "Made in this span"),
  from: optDescribed(arr(ResultId), "Made by an action on one of these results"),
  list: optDescribed(arr(ItemKey), "Of items these lists hold, nested lists included"),
  transcript: optDescribed(
    Schema.Boolean,
    "With a transcript kept, or, false, a video or sound with none",
  ),
  gettingText: optDescribed(Yes, "Whose subtitles or transcript are being got from its site now"),
  textMissing: optDescribed(
    Yes,
    "Left without some of its subtitles by the last Get subtitles for several",
  ),
  textIn: optDescribed(arr(TextIn), "With text: looked for in these alone; absent: in all"),
});

export const ProfileWhere = where("Profile", ProfileKey, {
  // Removed profiles show only when asked.
  state: optDescribed(arr(ProfileState), "In use or removed"),
  builtIn: optDescribed(Schema.Boolean, "Arroxy's own, or yours"),
  // The group it is in now, its starting group when it names none.
  group: optDescribed(arr(ProfileGroupId), "In this group"),
  managedBy,
});
export const ProfileGroupWhere = where("ProfileGroup", ProfileGroupId, { managedBy });
export const DefaultsWhere = where("Defaults", LibraryType, { managedBy });
export const SettingWhere = where("Setting", SettingKey, { managedBy });
// With no `ids`, the sites you set: signed in, signed out by the site, or
// with a source, a use or a profile of their own; `every` adds every other
// site Arroxy knows a sign-in for.  `ids` names any site, set or not.
export const SignInWhere = where("SignIn", SiteKey, {
  every: optDescribed(
    Schema.Boolean,
    "Every site Arroxy knows a sign-in for, not only the ones you set",
  ),
  state: optDescribed(arr(SignInState), "In this state"),
  source: optDescribed(arr(SignInMode), "Where its cookies come from"),
  managedBy,
});
// The sites with a profile of their own (a site's record answers by its
// key whether or not it has one).
export const SiteWhere = where("Site", SiteKey, {
  profile: optDescribed(arr(ProfileKey), "Whose profile is one of these"),
});
// The rows of one site page, paged by `find`'s own `page.after`, which is
// the token the page's last answer gave.
// Or, with `following`, the newest videos of the channels the person
// follows, newest first (ARCHITECTURE.md, Site pages): the first page checks
// the channels whose last check is over 30 minutes old, and `refresh` checks
// them now.
export const CommentOrder = enumOf("CommentOrder", {
  top: "Top comments",
  newest: "Newest first",
});
// A watch page's comments, read only when asked; top first unless `order`
// says newest (a search's filters name their order alike; `sort` is find's
// own).  Paged by find's `page.after`, as a page's rows are.
export const SiteCommentWhere = struct({
  page: reqDescribed(OwnText, "The video's page, as any link to it may be written"),
  order: optDescribed(CommentOrder, "Top comments first, or the newest"),
});
// What a site answered Arroxy lately, the newest first, paged by find's
// `page.after`.
export const SiteAnswerWhere = struct({
  site: reqDescribed(SiteKey, "The site, by its key"),
});
export const SitePageRowWhere = struct({
  page: optDescribed(OwnText, "The site page, as any link to it may be written"),
  following: optDescribed(Yes, "The followed channels' newest videos"),
  refresh: optDescribed(Yes, "Check the followed channels now"),
});
export const DeviceWhere = where("Device", DeviceId, {
  profile: optDescribed(arr(ProfileKey), "Using this profile"),
  paired: optDescribed(Schema.Boolean, "Paired from another device"),
  thisSession: optDescribed(Schema.Boolean, "The device asking"),
});
export const GateWhere = annotate(
  struct({
    sites: optDescribed(arr(SiteKey), "Only these sites, by their keys"),
    closed: optDescribed(Schema.Boolean, "Closed to all or some on the connection in use, or not"),
    every: optDescribed(
      Schema.Boolean,
      "Every site Arroxy knows or has asked, not only those in use now",
    ),
  }),
  { identifier: "GateWhere" },
);
export const OwnFolderWhere = annotate(
  struct({ ids: optDescribed(arr(OwnFolderId), "Only these, by their keys") }),
  { identifier: "OwnFolderWhere" },
);

// An entry is one place in a list: by id once Arroxy recorded it, by the
// site's number before (to ask why an entry no check reached isn't here),
// or by the item it leads to.  When several of the list's entries lead to
// that item, `get` answers absent with each as nearest.  `add` scopes its
// decisions to one add; without it every add's show.
export const EntryAt = anyOf([
  struct({ id: EntryId }),
  struct({ number: SiteText }),
  struct({ item: ItemKey }),
]);

export const TaskOne = tagged("task", { id: TaskId });
export const AddOne = tagged("add", { key: AddKey });
// The queue is a singleton and also carries the core's own record.
export const QueueOne = tagged("queue", {});
export const EntryOne = tagged("entry", { list: ItemKey, at: EntryAt, add: opt(AddKey) });
// One entry as a walk listed it for its which-entries question, the
// question's own row, not the library's entry, which every add shares.
export const ListedOne = tagged("listed", { walk: WalkKey, entry: EntryId });
export const ItemOne = tagged("item", { site: SiteKey, id: ItemId });
export const ResultOne = tagged("result", { id: ResultId });
// One of the transcripts a result has, one per source and language
// (records.ts, `Transcript`).
export const TranscriptSource = enumOf("TranscriptSource", {
  uploaded: "The uploader's captions",
  automatic: "The site's automatic captions",
  file: "The subtitles a file of the person's own came with",
  speech: "What Arroxy heard in the sound",
  translated: "A translation Arroxy or an AI made of another transcript",
});
// A file a kept transcript is saved as.
export const TranscriptFormat = enumOf("TranscriptFormat", {
  text: "Text",
  timed_text: "Text, each paragraph led by its time",
  markdown: "Markdown, each paragraph led by its time",
  srt: "SubRip subtitles",
  vtt: "WebVTT subtitles",
  ass: "ASS subtitles",
  lrc: "LRC, lyrics with a time a line",
});
// A field that takes one is on the list in areas.ts (`whichKeys`), so that a call
// naming a source an off area owns is refused.
export const WhichTranscript = struct({ source: TranscriptSource, language: opt(SiteText) });
// One passage of a transcript, by when it starts in its file.
export const PassageOne = tagged("passage", {
  result: reqDescribed(
    ResultId,
    "Whose transcript: a result's id, or that of a file of the person's own",
  ),
  at: Offset,
  transcript: optDescribed(WhichTranscript, "Of this transcript; absent: its current one"),
});
export const ProfileOne = tagged("profile", { key: ProfileKey });
export const ProfileGroupOne = tagged("profile_group", { key: ProfileGroupId });
// Without libraryType, the user's global defaults.
export const DefaultsOne = tagged("defaults", { libraryType: opt(LibraryType) });
export const SettingOne = tagged("setting", { key: SettingKey });
export const SignInOne = tagged("signin", { site: SiteKey });
// A site's own settings, apart from its sign-in.  A write may name the
// site by a link or a host as well as its key: the core reads it through
// the site rules, and its report names the key (settings.ts, "A site's
// record").
export const SiteOne = tagged("site", { site: SiteKey });
export const DeviceOne = tagged("device", { id: DeviceId });
export const GateOne = tagged("gate", { site: SiteKey });
export const OwnFolderOne = tagged("own_folder", { id: OwnFolderId });
// A file found in one, or opened by itself, which only a write and a wait
// name: its thing's record says the rest (records.ts, `found`).
export const FoundFileOne = tagged("found_file", { id: FoundFileId });
// A document beside a course's lessons, which only a write names: the record of
// what it goes with says the rest (records.ts, `beside`).
export const BesideFileOne = tagged("beside_file", { id: BesideFileId });
// Whose text, chat or playback: a download's or a file of the person's own.
export const TextOwner = anyOf([ResultOne, FoundFileOne]);
export const TextModelOne = tagged("text_model", { id: TextModelId });
export const AiServiceOne = tagged("ai_service", { id: AiServiceId });
// Every file Arroxy can read has one chat, empty until something is asked.
// Removing it begins a new one: its questions and their answers are forgotten,
// and the file's summary stays.
export const AiChatOne = tagged("ai_chat", { of: TextOwner });
export const AiAnswerOne = tagged("ai_answer", { id: AiAnswerId });
export const TorrentOne = tagged("torrent", { id: TorrentId });
export const TorrentCategoryOne = tagged("torrent_category", { id: TorrentCategoryId });
// What a site shows at an address, as the core reads it (ARCHITECTURE.md,
// Site pages): the address any link to it may be written as, which the
// record's canonical form keys.  Only `get` takes it, and a read writes
// nothing.
// `recognize`: only whether the address has a page and which kind, with no
// request to the site and no rows (what a switch between views asks).
export const SitePageOne = tagged("site_page", { address: OwnText, recognize: opt(Yes) });
// One row of a site page, by the page's canonical address and the row's link.
export const SitePageRowOne = tagged("site_page_row", { page: OwnText, link: OwnText });
// What a site answered one request: its record's ref alone, as a comment's is.
export const SiteAnswerOne = tagged("site_answer", { site: SiteKey, id: OwnText });
// A comment of a watch page, by the site's own id for it: its record's ref
// alone, since a comment is found with its page's, never got by itself.
export const SiteCommentOne = tagged("site_comment", { page: OwnText, id: OwnText });
// The search box's suggestions for what a person has typed so far.
export const SearchSuggestionsOne = tagged("search_suggestions", {
  site: SiteKey,
  words: OwnText,
});
// The whole contract as JSON Schema, codes and choices included (served.ts).
export const SchemaOne = tagged("schema", {});
// An item's thumbnail, the picture a client shows for it, which the core
// fetches on the user's route and keeps (see docs/adr/0011-every-request-on-the-users-route.md), or makes of the person's own
// file of it.  Only `get` takes it: it is never found, watched or written.
// Interrupting the call ends the core's work on it.
// With `note`, the picture saved with the person's note at that moment of it
// (records.ts, `notes`), as it is in their folder.
export const ThumbnailOne = tagged("thumbnail", { item: ItemKey, note: opt(Offset) });
// A song's words, as its lyrics file holds them now.  Only `get` takes it,
// and it asks no site: a result's `lyrics` says how they were looked up.
export const LyricsOne = tagged("lyrics", { result: ResultId });
// What a person sends to get help with the core: versions, this
// machine, the tools, recent tool setups and clients' recent crashes,
// redacted.  `get` shows it; `edit` only records a client's crash
// (writes.ts, `DiagnosticsW`).  Never found or removed.
export const DiagnosticsOne = tagged("diagnostics", {});
// What a report to Arroxy's maintainers would carry beside the person's own
// words, and the one write that sends it.  `get` shows it, absent
// where this core has no feedback address; `edit` sends a report and stores
// only the contact it carried.
// `about`: a report about that download, whose row leads the record's
// `recent`, however old it is; one that is gone leaves the ordinary record.
// Never found or removed.
export const FeedbackOne = tagged("feedback", {
  about: optDescribed(TaskId, "The download the report is about, whose row then comes first"),
});
// The votes this core sent to Arroxy's maintainers through its feedback
// address, and the one write that sends another (writes.ts, `VoteSend`).
// `get` shows what went, from any client, absent where this core has no
// feedback address; `edit` sends one.  Never found, watched or removed.
export const VoteOne = tagged("vote", {});
// What old Arroxy's settings and profiles would become in this core, read
// from its file as it is when asked, and the one write that answers which
// of them come over.  `get` shows it while the question is open, and after
// the answer as long as it covered old downloads or Explore's sign-ins, with
// how each went; absent otherwise.  `edit` answers it, once.  Never found,
// watched or removed.
export const ImportOne = tagged("import", {});
// How to go back to old Arroxy from this install, step by step: only `get`
// takes it, absent unless this core's database was built beside old
// Arroxy's folder.  Never found, watched or written.
export const GoBackOne = tagged("rollback", {});
// What Reset Arroxy would put back, part by part, and the one write that does
// it: `get` shows it, `edit` resets the parts a person said yes to.  Never
// found, watched or removed.
export const ResetOne = tagged("reset_arroxy", {});
// The release notes of the running version and of those a person has not
// been told, and of an update on offer: only `get` takes it.  Never found, watched or written.
// `language`: the language the client shows, as a BCP 47 tag; the notes come
// in the best of the languages the build has them in, else English.
// `readOffered`: where Arroxy holds no notes of the update on offer, it reads
// its release's page before it answers, which takes up to 10 seconds; the
// answer has no `offered` where that page didn't give them.
export const NotesOne = tagged("notes", { language: opt(OwnText), readOffered: opt(Yes) });

export const TaskMany = tagged("task", { where: TaskWhere });
export const AddMany = tagged("add", { where: AddWhere });
export const EntryMany = tagged("entry", { where: EntryWhere });
// The entries a walk's which-entries question lists, in listing order.
export const ListedMany = tagged("listed", {
  where: annotate(
    struct({
      walk: WalkKey.annotateKey({ description: "The look through the list that found them" }),
    }),
    { identifier: "ListedWhere" },
  ),
});
export const ItemMany = tagged("item", { where: ItemWhere });
export const ResultMany = tagged("result", { where: ResultWhere });
// The passages of the named results' current transcripts, each result's in
// time order, in the order the results are named.  `from` and `to` keep
// the passages that overlap that stretch; `text` keeps those that say the
// words, as a search of results does (ResultWhere's `text`), each with
// where they are marked.
export const PassageWhere = annotate(
  struct({
    result: reqDescribed(arr(ResultId), "Of the transcripts of these, by their ids"),
    from: optDescribed(Offset, "Ending after this time, in milliseconds from the start"),
    to: optDescribed(Offset, "Starting before this time, in milliseconds from the start"),
    text: optDescribed(OwnText, "Saying these words"),
    transcript: optDescribed(
      WhichTranscript,
      "Of this one of each result's transcripts; absent: its current one",
    ),
    // For a page that shows a text line by line: a passage is a paragraph, and
    // whoever reads one for its words needs neither.  Both are part of what is
    // asked, never of a passage's ref; its revision moves with either.
    lines: optDescribed(Yes, "Each with its lines and their times"),
    under: optDescribed(
      OwnText,
      "With lines: under each its translation into this language, made from that transcript",
    ),
  }),
  { identifier: "PassageWhere" },
);
export const PassageMany = tagged("passage", { where: PassageWhere });
export const ProfileMany = tagged("profile", { where: ProfileWhere });
// In the groups' order, the starting groups shipped before the user's.
export const ProfileGroupMany = tagged("profile_group", { where: ProfileGroupWhere });
export const DefaultsMany = tagged("defaults", { where: DefaultsWhere });
export const SettingMany = tagged("setting", { where: SettingWhere });
export const SignInMany = tagged("signin", { where: SignInWhere });
export const SiteMany = tagged("site", { where: SiteWhere });
export const DeviceMany = tagged("device", { where: DeviceWhere });
export const GateMany = tagged("gate", { where: GateWhere });
export const OwnFolderMany = tagged("own_folder", { where: OwnFolderWhere });
export const TextModelMany = tagged("text_model", {
  where: annotate(
    struct({ does: optDescribed(arr(TextDoes), "Those that make transcripts, or translate") }),
    { identifier: "TextModelWhere" },
  ),
});
export const AiServiceMany = tagged("ai_service", {
  where: annotate(struct({ state: optDescribed(arr(AiState), "In one of these states") }), {
    identifier: "AiServiceWhere",
  }),
});
export const AiAnswerMany = tagged("ai_answer", {
  where: annotate(
    struct({
      of: reqDescribed(TextOwner, "About this download or file of the person's own"),
      kind: optDescribed(arr(AskKind), "Of these kinds"),
    }),
    { identifier: "AiAnswerWhere" },
  ),
});
export const TorrentMany = tagged("torrent", {
  where: annotate(
    struct({
      ids: optDescribed(arr(TorrentId), "These"),
      state: optDescribed(arr(TorrentState), "In one of these states"),
      category: optDescribed(arr(OwnText), "In one of these categories, by id or name"),
      tag: optDescribed(arr(OwnText), "With one of these tags"),
    }),
    { identifier: "TorrentWhere" },
  ),
});
export const TorrentCategoryMany = tagged("torrent_category", {
  where: annotate(struct({ ids: optDescribed(arr(TorrentCategoryId), "These") }), {
    identifier: "TorrentCategoryWhere",
  }),
});
export const SitePageRowMany = tagged("site_page_row", { where: SitePageRowWhere });
export const SiteAnswerMany = tagged("site_answer", { where: SiteAnswerWhere });
export const SiteCommentMany = tagged("site_comment", { where: SiteCommentWhere });

export const OneRef = annotate(
  oneOf([
    TaskOne,
    AddOne,
    QueueOne,
    EntryOne,
    ListedOne,
    ItemOne,
    ResultOne,
    PassageOne,
    ProfileOne,
    ProfileGroupOne,
    DefaultsOne,
    SettingOne,
    SignInOne,
    SiteOne,
    DeviceOne,
    OwnFolderOne,
    TextModelOne,
    AiServiceOne,
    AiChatOne,
    AiAnswerOne,
    TorrentOne,
    TorrentCategoryOne,
    GateOne,
    SitePageOne,
    SearchSuggestionsOne,
    SchemaOne,
    ThumbnailOne,
    LyricsOne,
    DiagnosticsOne,
    FeedbackOne,
    VoteOne,
    ImportOne,
    GoBackOne,
    ResetOne,
    NotesOne,
  ]),
  { identifier: "OneRef" },
);

// Members with `where` come first: they need it, so a one-ref never decodes as a set.
export const Ref = annotate(
  oneOf([
    TaskMany,
    AddMany,
    EntryMany,
    ListedMany,
    ItemMany,
    ResultMany,
    PassageMany,
    ProfileMany,
    ProfileGroupMany,
    DefaultsMany,
    SettingMany,
    SignInMany,
    SiteMany,
    DeviceMany,
    OwnFolderMany,
    TextModelMany,
    AiServiceMany,
    AiAnswerMany,
    TorrentMany,
    TorrentCategoryMany,
    GateMany,
    SitePageRowMany,
    SiteCommentMany,
    TaskOne,
    AddOne,
    QueueOne,
    EntryOne,
    ListedOne,
    ItemOne,
    ResultOne,
    PassageOne,
    ProfileOne,
    ProfileGroupOne,
    DefaultsOne,
    SettingOne,
    SignInOne,
    SiteOne,
    DeviceOne,
    OwnFolderOne,
    TextModelOne,
    AiServiceOne,
    AiChatOne,
    AiAnswerOne,
    TorrentOne,
    TorrentCategoryOne,
    GateOne,
    SitePageOne,
    SearchSuggestionsOne,
    SchemaOne,
    DiagnosticsOne,
    FeedbackOne,
    VoteOne,
    ImportOne,
    GoBackOne,
    ResetOne,
    NotesOne,
  ]),
  { identifier: "Ref" },
);

// What `remove` can name.  What removing each does is its owner's: a
// task's (core, tasks.ts, "Removal"), an add's (tasks.ts, "Removing an
// add"), a result's (library.ts, "Removes a result"), a profile's
// (ARCHITECTURE.md, Choices, profiles and settings, "Removing a profile
// hides it"), a profile group's (settings.ts, "Removing a profile group")
// and a sign-in's (signins.ts, "Removes a sign-in"); removing a device
// drops its token.  An item's is Move to trash of a thing of the Library or
// of a whole list, which asks first (core, library-trash.ts): a dry run
// answers the question, `RefReport.trash`, and only a call that sends its
// `listed` back removes anything.  A folder's forgets it and what was found
// in it, and leaves its files as they are (core, own-folders.ts).  A found
// file's takes one the person opened by itself off their list, and leaves the
// file.  Either forgets the texts Arroxy made of those files and what was
// asked about them, which a dry run counts (`RefReport.forgets`).  An AI
// service's forgets its key and what the person set; one Arroxy ships stays
// on the list, turned off.  A chat's begins a new one
// (`AiChatOne`).
export const RemovableRef = annotate(
  oneOf([
    TaskMany,
    AddMany,
    ResultMany,
    ProfileMany,
    ProfileGroupMany,
    SignInMany,
    DeviceMany,
    TaskOne,
    AddOne,
    ResultOne,
    ProfileOne,
    ProfileGroupOne,
    SignInOne,
    DeviceOne,
    OwnFolderOne,
    FoundFileOne,
    AiServiceOne,
    AiChatOne,
    ItemOne,
    TorrentOne,
    TorrentCategoryOne,
  ]),
  { identifier: "RemovableRef" },
);

// What `wait` can name: anything whose tasks can settle, and a file, whose
// transcript being got, made or translated can, and torrents.
export const WaitableRef = oneOf([
  TaskMany,
  AddMany,
  TaskOne,
  AddOne,
  ResultOne,
  FoundFileOne,
  TorrentOne,
  TorrentMany,
]);

// ---- groupBy, per record type.  `levels` is the library type's own levels
// (show, season; artist, album; …), which the core resolves per library
// type, so the library view needs no client knowledge.
const by = (what: string) => `Group by ${what}`;
const catalogKeys = Object.fromEntries(
  Object.keys(catalogFields).map((k) => [`catalog.${k}`, by(`the catalog field ${k}`)]),
) as {
  readonly [K in `catalog.${keyof typeof catalogFields}`]: string;
};
const levels = {
  levels: "Group by the library type's own next level, such as artist, then album",
};
export const TaskGroupKey = enumOf("TaskGroupKey", {
  state: by("state"),
  notice: by("notice code"),
  failure: by("failure code"),
  hold: by("hold code"),
  trouble: by("trouble: the same hold or failure about the same site, tool or folder"),
  wait: by("wait code"),
  cause: by("cause"),
  movedBy: by("who moves it next"),
  add: by("add"),
  origin: by("the outermost list it came from"),
  kind: by("kind"),
  libraryType: by("library type"),
  site: by("site"),
  client: by("the client that added it"),
  want: by("its own want"),
});
export const AddGroupKey = enumOf("AddGroupKey", {
  state: by("a subscription's state"),
  want: by("want"),
  notice: by("notice code"),
  failure: by("failure code"),
  cause: by("cause"),
  client: by("the client that added it"),
  kind: by("kind"),
  libraryType: by("library type"),
  profile: by("profile"),
  subscription: by("whether it is a subscription"),
});
export const EntryGroupKey = enumOf("EntryGroupKey", {
  list: by("list"),
  add: by("add"),
  walk: by("look through a list, or check"),
  decision: by("decision"),
  reason: by("why it was turned away"),
  duplicate: by("whether its task ended as a duplicate"),
  counts: by("whether it counts as had for completeness"),
  taskRemoved: by("whether its task was removed without a result"),
  result: by("result state"),
  gone: by("whether its item is gone"),
  kind: by("kind"),
  ...levels,
  ...catalogKeys,
});
export const ItemGroupKey = enumOf("ItemGroupKey", {
  site: by("site"),
  isList: by("whether it is a list"),
  gone: by("whether it is gone"),
  result: by("result state"),
  kind: by("kind"),
  shown: by("where the Library shows it"),
  chip: by("what the Library sorts it under"),
  listGroup: by("kind of list, things that are no list left out"),
  transcriptWithin: by("whether it, or anything a list holds, has a transcript"),
  ...levels,
  ...catalogKeys,
});
export const ResultGroupKey = enumOf("ResultGroupKey", {
  state: by("state"),
  kind: by("kind"),
  libraryType: by("library type"),
  site: by("site"),
  gone: by("whether its item is gone"),
  ...levels,
  ...catalogKeys,
});
export const ProfileGroupKey = enumOf("ProfileGroupKey", {
  state: by("state"),
  builtIn: by("whether it is built in"),
  group: by("group"),
  managedBy: by("owner"),
});
export const ProfileGroupGroupKey = enumOf("ProfileGroupGroupKey", { managedBy: by("owner") });
export const DefaultsGroupKey = enumOf("DefaultsGroupKey", {
  libraryType: by("library type"),
  managedBy: by("owner"),
});
export const SettingGroupKey = enumOf("SettingGroupKey", { managedBy: by("owner") });
export const SignInGroupKey = enumOf("SignInGroupKey", {
  site: by("site"),
  state: by("state"),
  source: by("source in use"),
  managedBy: by("owner"),
});
export const SiteGroupKey = enumOf("SiteGroupKey", { profile: by("profile") });
export const DeviceGroupKey = enumOf("DeviceGroupKey", {
  profile: by("active profile"),
  paired: by("whether it is paired"),
});

// A ref the core composed, sent back unread.
export const CoreRef = opaque(Ref);
// A count with the ref of its records, so every count leads to them.
export const Tally = annotate(struct({ count: Tallied, of: CoreRef }), { identifier: "Tally" });
// The records of a set that share `key` (group field to value).
// With `groupBy: levels` of results, a group is of one library type's next
// level: the first of its levels (artist, album; show, season) that the
// set's own `where` has not fixed, and `levels` names that level with this
// group's value, `null` when its results have none, such as an album with
// no artist.  A type with no level left, such as Films, has no group.
// `key` holds the other group fields.  `latest`, for tasks: the group's task that
// ended last, such as a site's latest finished download; absent while none
// has ended.  `until`, on the queue's record's `troubles`: when the
// soonest of the group's holds lifts by time, absent when none says.
// `newest`, for results: the group's result made last, whose item's
// thumbnail a client shows for the group.
// A level's value, such as an artist, is the site's text.
export const LevelsKey = annotate(
  struct({
    libraryType: LibraryType,
    levels: arr(struct({ level: OwnText, value: SiteJson })),
  }),
  { identifier: "LevelsKey" },
);
// A group's key: each value the core's own (a state, a site, a code), but a
// catalog field's, such as an artist, which is the site's text.
const GroupKeyValues = Schema.StructWithRest(
  Schema.Struct(
    Object.fromEntries(Object.keys(catalogKeys).map((k) => [k, Schema.optionalKey(SiteJson)])),
  ),
  [OwnJsonObject],
  // Typed as the record of JSON values it decodes, as every other key is
  // read: the named keys differ only in their mark.
) as unknown as typeof OwnJsonObject;
export const Group = annotate(
  struct({
    key: GroupKeyValues,
    levels: opt(LevelsKey),
    count: Tallied,
    of: CoreRef,
    latest: opt(struct({ task: TaskId, ended: Instant })),
    until: opt(Instant),
    // Of tasks that wait for one sign-in: why, where all of them say the same,
    // so a client can word them all by it; `link_refused` for refused links
    // with a sign-in at their site and without alike.
    why: opt(SignInWhy),
    newest: opt(struct({ result: ResultId, item: ItemKey, made: Instant })),
  }),
  { identifier: "Group" },
);

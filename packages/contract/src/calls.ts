// The eight calls, served with effect/rpc once a session is open.
//
// Refusals (ARCHITECTURE.md, Contract and handshake, "`edit` takes a
// batch").  A call refused whole fails with one `Refusal` (below); what
// goes wrong for one ref is that ref's entry in the report, a stale
// revision included (`changed_since`), so no client needs a second error
// path for per-ref problems.

import { Layer, Schema } from "effect";
import { Rpc, RpcGroup, RpcSerialization } from "effect/rpc";
import {
  Count,
  Cursor,
  Duration,
  Instant,
  LayerCode,
  Offset,
  PageToken,
  Bytes,
  Revision,
  SitePath,
  Tallied,
  TrashId,
  View,
} from "./base.ts";
import {
  annotate,
  anyOf,
  arr,
  checked,
  type Def,
  enumOf,
  type Field,
  Json,
  JsonObject,
  OwnJson,
  oneOf,
  opaque,
  opt,
  optDescribed,
  reqDescribed,
  struct,
  tagged,
  OwnText,
  SiteText,
  Yes,
} from "./codec.ts";
import {
  coded,
  NoticeCode,
  notices,
  ProblemCode,
  problems,
  SkipCode,
  skips,
  Takes,
  turnedAway,
  TurnedAwayCode,
} from "./codes.ts";
import { takesNote } from "./takes.ts";
import { FileSort } from "./values.ts";
import { Action, Notice, PathIn } from "./outcomes.ts";
import { PlanAnswer, PlanPayload, ProfileUsed } from "./plan.ts";
import {
  AddField,
  DefaultsField,
  DeviceField,
  GateField,
  OwnFolderField,
  TextModelField,
  AiServiceField,
  AiChatField,
  AiAnswerField,
  TorrentCategoryField,
  TorrentField,
  EntryField,
  ItemField,
  ProfileField,
  ProfileGroupField,
  Projected,
  GotProjected,
  AnyRecord,
  QueueField,
  SchemaField,
  ResultField,
  SitePageProblem,
  SettingField,
  SignInField,
  SiteField,
  TaskField,
  ListedTaskState,
  MakingTexts,
  MadeResult,
  ListedField,
  PassageField,
  SitePageField,
  SearchSuggestionsField,
  ThumbnailField,
  LyricsField,
  DiagnosticsField,
  FeedbackField,
  VoteField,
  ImportField,
  GoBackField,
  ResetField,
  NotesField,
} from "./records.ts";
import {
  AddGroupKey,
  AddMany,
  AddOne,
  CoreRef,
  DefaultsGroupKey,
  DefaultsMany,
  DefaultsOne,
  DeviceGroupKey,
  DeviceMany,
  GateMany,
  GateOne,
  OwnFolderMany,
  TextModelMany,
  TextModelOne,
  AiServiceMany,
  AiServiceOne,
  AiChatOne,
  AiAnswerMany,
  AiAnswerOne,
  TorrentCategoryMany,
  TorrentCategoryOne,
  TorrentMany,
  TorrentOne,
  DeviceOne,
  OwnFolderOne,
  VoteOne,
  EntryGroupKey,
  EntryMany,
  EntryOne,
  Group,
  ItemGroupKey,
  ItemMany,
  ListedMany,
  ListedOne,
  PassageMany,
  PassageOne,
  ItemOne,
  QueueOne,
  SchemaOne,
  ProfileGroupGroupKey,
  ProfileGroupKey,
  ProfileGroupMany,
  ProfileGroupOne,
  ProfileMany,
  ProfileOne,
  Ref,
  ResultGroupKey,
  ResultMany,
  ResultOne,
  SettingGroupKey,
  SettingMany,
  SettingOne,
  SignInGroupKey,
  SignInMany,
  SignInOne,
  SiteAnswerMany,
  SiteCommentMany,
  SitePageRowMany,
  SiteGroupKey,
  SiteMany,
  SiteOne,
  Tally,
  TaskGroupKey,
  TaskMany,
  TaskOne,
  WaitableRef,
  SitePageOne,
  SearchSuggestionsOne,
  ThumbnailOne,
  LyricsOne,
  DiagnosticsOne,
  FeedbackOne,
  FoundFileOne,
  BesideFileOne,
  ImportOne,
  GoBackOne,
  ResetOne,
  NotesOne,
} from "./refs.ts";
import {
  AddPayload,
  DeviceNew,
  EditItem,
  EditPayload,
  OwnFolderNew,
  FoundFileNew,
  AiServiceNew,
  TorrentCategoryNew,
  TorrentNew,
  ProfileGroupNew,
  ProfileNew,
  RemovePayload,
} from "./writes.ts";

// ---- Refusals.

// What a refusal found at one path: a code with its params, which a client
// words from its catalog.  `expected` names what the field takes the same way
// (takes.ts), one code for each kind it may be, which a client words as
// alternatives.
export const Problem = annotate(
  coded("ProblemCode", problems, ProblemCode, {
    path: PathIn,
    allowed: opt(arr(OwnJson)), // the values this core accepts at `path`, when they are few
    expected: opt(arr(Takes)), // otherwise what kind or kinds of value it takes
  }),
  { identifier: "Problem" },
);

// Every problem the call has, the invalid ones beside the unsupported ones;
// the tag is `unsupported` when any field or method is unknown, which a
// client turns into the update offer as it does `invalid` of a value its
// own schema accepts (ARCHITECTURE.md, Contract and handshake, "One integer
// contract version").  `not_built`: this core knows each field its problems
// name but doesn't act on it yet, so no update helps.
export const Refusal = annotate(
  oneOf([
    tagged("unsupported", { message: OwnText, problems: arr(Problem) }),
    tagged("invalid", { message: OwnText, problems: arr(Problem) }),
    tagged("not_built", { message: OwnText, problems: arr(Problem) }),
    tagged("stale", {
      message: OwnText,
      changed: arr(struct({ ref: CoreRef, revision: Revision })),
    }),
    // A write the disk with the core's data had no room for.  Of a call that
    // names several things, some may be stored.
    tagged("disk_full", { message: OwnText }),
    // An AI agent's call names servers, by their own address, that this
    // Arroxy has never used, or its Get all that is missing goes to them:
    // nothing was looked at, and only the person's yes lets it through
    // (`serverOk`).  `command`: the same call, for the person
    // to run; none for a call longer than a command line takes.
    tagged("server_unconfirmed", {
      message: OwnText,
      servers: arr(OwnText),
      command: opt(OwnText),
    }),
  ]),
  { identifier: "Refusal" },
);

// ---- Reports.

// A ref a write named: any ref, or a found file or a document beside one, which only a write names.
// Named in the schema, or every skip would hold it whole.
const Named = annotate(anyOf([Ref, FoundFileOne, BesideFileOne]), { identifier: "NamedRef" });

// What one ref of a write didn't do: a code, how many records it covers and
// the ref that lists them, whatever the code; an add's own skip, of an
// input or of the call, lists none.  A one ref is the same with count 1, so
// a client reads one list whatever it named.  A record the skip is about
// besides those has a field of its own, by code.
// `inputs`: only on an add's answer to a call that asked for a page
// (`AddPayload.page`), whose client can't take one skip per input, such as
// 150 copies of a link: the inputs, by index, that were left out for this
// one reason with these params and these records, `path` naming the first.
// Absent on a skip of one input, and on every skip of a call without a page,
// which a client reads one by input (Paste, the CLI).
export const Skip = annotate(
  coded("SkipCode", skips, SkipCode, {
    path: opt(PathIn),
    inputs: opt(arr(Schema.Int)),
    count: Tallied,
    of: opaque(Named),
    // not_found, on every one: the record that isn't there, `of` itself
    // when it is the one named.
    missing: opt(opaque(Named)),
    nearest: opt(arr(CoreRef)), // not_found: the keys closest to `missing`
    // changed_since, on every one: the record that changed since it was
    // read, `of` itself when it is the one written.
    changed: opt(CoreRef),
    // in_downloads, repeat: the task that already makes the skipped item.
    copy: opt(CoreRef),
    holder: opt(CoreRef), // key_taken: the add that has the key
    remaking: opt(CoreRef), // remake_underway: the remake of the same file that hasn't ended
    removed: opt(CoreRef), // profile_removed: the profile that was removed
  }),
  { identifier: "Skip" },
);

// Where a session plays an item, as its `play` answers: paths on the
// daemon's loopback server (the port its handshake gave), each beginning
// with a playback id that only this session knows (ARCHITECTURE.md,
// Security).  Never in a record.  `manifest` is a DASH or HLS manifest, for a
// player that reads one; `media` is the one file of a format that can only
// play whole, for a plain video element.  `live`: the item is a live
// stream, whose manifest moves as it goes on: it has no length, so
// `duration` is 0, and a player seeks only within the stretch its manifest
// holds now.  `pictures`: what to call each picture of the manifest, found
// there by its own height: its picture size (GLOSSARY.md).
export const PlaybackPaths = struct({
  manifest: opt(OwnText),
  media: opt(OwnText),
  duration: Offset, // the item's length; 0 for a live stream
  live: opt(Yes),
  pictures: opt(arr(struct({ height: Schema.Int, pictureSize: Schema.Int }))),
  captions: arr(struct({ language: SiteText, label: SiteText, path: OwnText })),
});

// The ref an item named: as `Named`, or a create under a generated key.
const ItemRef = opaque(
  anyOf([
    Named,
    ProfileNew,
    ProfileGroupNew,
    DeviceNew,
    OwnFolderNew,
    FoundFileNew,
    AiServiceNew,
    TorrentNew,
    TorrentCategoryNew,
  ]),
);

// The question before an item's files go to the trash, a list's among them
// (core, standing.ts): how many files go, of how many things, with those no
// longer found among them.  A list's own cover and playlist file go too, once
// it holds nothing, and aren't counted.
// A file that several items of one call would take is counted for the first.
const Going = {
  things: Schema.Int,
  files: Schema.Int,
  notFound: Schema.Int,
};
export const TrashQuestion = struct({
  listed: TrashId, // the yes sends it back
  ...Going,
  // Things from before Arroxy recorded how each came, so it can't tell
  // whether the person got them by themselves too: they stay unless the
  // yes says `unknownToo`.  There with none too, when the trash won't take
  // the files of the only such: that yes then has the report offer them.
  unknown: opt(struct(Going)),
  // What stays, the first of them by name; `staying` counts them all.
  stays: arr(
    struct({
      item: ItemOne,
      title: SiteText,
      why: enumOf("Stays", {
        direct: "The person got it by itself too",
        unknown: "It is in a list that may be the person's own",
        taken_out: "The person took it out by itself",
        held: "Another list has it",
        busy: "It is still downloading",
        offline: "Its drive isn't connected",
        unseen: "Its file wasn't found, and Arroxy can't look into the folder it was in",
        folder_gone: "The folder its file was in isn't there",
        changed: "Its file changed since Arroxy made it, and the trash won't take it",
        no_trash: "The trash takes no files from its folder",
        trash_off: "Its drive's trash is turned off",
        too_large: "Its file is too large for its drive's trash",
        long_path: "Its file's path is too long for the trash",
        odd_name: "A name in its file's path ends in a dot or a space, which the trash can't take",
      }),
    }),
  ),
  staying: Schema.Int,
});

// `texts`: the transcripts Arroxy made.  `chats`: the files an AI was asked
// about, for a summary alone too, which a client that knows no `apart` calls
// chats; `apart`, beside it where there is any: how many of those files have a
// summary and how many a chat.
const Forgets = {
  texts: Schema.Int,
  chats: Schema.Int,
  apart: opt(struct({ summaries: Schema.Int, chats: Schema.Int })),
};
// One per batch item, in order.
export const RefReport = struct({
  // As the item named it, opaque like every ref the core composes: a
  // create under a generated key names no key, and `created` gives it.
  ref: ItemRef,
  // The record's revision now; after a dry run, the one to send with this item.
  revision: opt(Revision),
  outcome: enumOf("RefOutcome", {
    changed: "Changed",
    unchanged: "Already so",
    created: "Created",
    // A feedback report that went out; it makes no record, so there is no ref,
    // and its notice `feedback_sent` carries the report id.
    sent: "Sent",
    adopted: "Adopted into the batch's owner",
    removed: "Removed",
    hidden: "Hidden from pickers",
    refused: "Not changed; skipped says why",
  }),
  created: opt(opaque(Named)), // the key a create under a generated key got, or the file one opened by its path is; a feedback send, which makes no record, answers `sent`
  changed: arr(PathIn),
  layer: opt(LayerCode), // where choices landed (an only task's go to its add)
  skipped: arr(Skip),
  trash: opt(TrashQuestion), // a dry run's, for an item's removal
  // Of a removal, and of forgetting an own folder's missing files, where it
  // takes any: the transcripts Arroxy made of those files and the summaries
  // and chats about them, which can't come back.  A dry run says what would go.  Beside them,
  // and not counted in them, what goes along only on another yes: `forGood`, on
  // the report's `delete_for_good`, and `unknownToo`, on its `trash_unknown_too`.
  forgets: opt(
    struct({ ...Forgets, forGood: opt(struct(Forgets)), unknownToo: opt(struct(Forgets)) }),
  ),
  // A `play`'s paths, to the session that asked alone.
  playback: opt(PlaybackPaths),
  // Beside the `playback` of a file from the disk, which plays whole as its
  // `media`: where the person left it; absent for one never played, or played
  // to its end.
  leftAt: opt(Offset),
  // A `show`'s, to the session that asked alone: the document's path on the
  // daemon's loopback server, as `PlaybackPaths` has them, and its size.
  document: opt(struct({ path: OwnText, size: Bytes })),
  reach: struct({ tasks: Tally, adds: Tally }), // how far the change reaches
  notices: arr(Notice),
  // What applies to the change just made, such as Remove's, Update's,
  // Reset's and a site's Forget's Undo, each carrying the revisions the
  // write produced so it is skipped where anything changed since.
  actions: opt(arr(Action)),
});

export const WriteReport = struct({
  dryRun: Schema.Boolean,
  results: arr(RefReport),
  // For the call as a whole: records a managedBy batch owns but no longer
  // names, each with the action that removes it; a filter edit's offer of a
  // one-off add of the earlier entries; a dry run's live-recording gap.
  notices: arr(Notice),
});

// Each task `add` made, with its state (ARCHITECTURE.md, Adds and
// subscriptions, "`add` answers each task's state").
// An input that is a torrent, which no task makes and none of the add's choices but
// its folder is for.  `joined`: it was there already.
// An add of torrents alone keeps no key: sent again, it joins those that are there.
export const AddedTorrent = struct({
  ref: TorrentOne,
  input: Schema.Int,
  joined: opt(Yes),
});
export const AddedTask = struct({
  ref: TaskOne,
  input: Schema.Int, // its input's index in the call
  state: ListedTaskState,
});

// `refused`: nothing was added, such as a repeating schedule with two
// inputs (`one_input`) or a key already taken; `skipped` says why.
// `partial`: some inputs became tasks and `skipped` names the rest by path
// (`["inputs", 2]`).  `existing`: the call named a subscription's cleaned
// link and kind, and this is that subscription, with a notice that applies
// the new choices.
export const AddReport = struct({
  outcome: enumOf("AddOutcome", {
    created: "Added",
    partial: "Added in part; skipped names the rest",
    existing: "The existing subscription",
    refused: "Nothing added; skipped says why",
  }),
  add: opt(AddOne), // absent when refused, or when all it added are torrents
  revision: opt(Revision),
  // The profile it resolved, a removed one included.
  profile: opt(ProfileUsed),
  // The first `page.limit` of the add's tasks when the call asked for a page
  // and the add made more; else every task.
  tasks: arr(AddedTask),
  torrents: opt(arr(AddedTorrent)),
  // With a page that cut `tasks`: how many tasks the add made from its
  // inputs, and the ref that lists the add's tasks, a page at a time through
  // `find`; a list's entries, once walked, are listed after those.
  made: opt(Tally),
  skipped: arr(Skip),
  notices: arr(Notice),
});

// ---- find, watch, wait: one query shape per record type, so a field,
// `where` field or group key that doesn't apply to the type is refused.

// A field `find` or `get` may name, or a part of one by a dotted path
// (`state.question.prompts`): the path's first name is one of the type's own
// fields, a later one a key of letters, digits, `_` and `-`, and a part the
// record lacks is left out of the answer.  A key that holds dots itself is named
// as it is, as a choice's is in `resolved.quality.height.value`; where a path
// fits two ways, the longest key wins at each step.  It reaches only into
// objects, never an array's entries.  A refusal names the type's own fields in its
// note, since the pattern can't list them as an enum does.
const KEY = "[A-Za-z0-9_-]+";
/** Whether a dotted path can name `key` as a part, after a field's name. */
export const isPartKey = (key: string) => new RegExp(`^${KEY}(?:\\.${KEY})*$`).test(key);
const fieldOrPart = <F extends Field>(fields: F) => {
  const names = (
    fields as unknown as { readonly strict: { readonly literals: ReadonlyArray<string> } }
  ).strict.literals;
  const part = Schema.String.check(
    Schema.isPattern(
      new RegExp(`^(?:${names.join("|")})(?:\\.${KEY})+$`),
      takesNote("field_or_part", { fields: names.join(", "), example: `${names[0]}.key` }),
    ),
  );
  return anyOf([fields, part]);
};

const FIND_OF = "Which records: a type with a where of its filters, or one record's ref";
const ofRecords = <R extends Field>(of: R) => reqDescribed(of, FIND_OF);
const onlyFields = <F extends Field>(fields: F) =>
  optDescribed(
    arr(fieldOrPart(fields)),
    "Only these fields of each record, or parts of them by a dotted path such as state.question.prompts",
  );
const query = <R extends Field, F extends Field, G extends Field>(
  of: R,
  fields: F,
  groupBy: G,
) => ({
  of: ofRecords(of),
  // Only these fields, or parts of them, of each record, beside its type, ref and revision.
  fields: onlyFields(fields),
  groupBy: optDescribed(arr(groupBy), "Count the records by these keys, instead of listing them"),
});
const queries = [
  query(oneOf([TaskMany, TaskOne]), TaskField, TaskGroupKey),
  query(oneOf([AddMany, AddOne]), AddField, AddGroupKey),
  { of: ofRecords(QueueOne), fields: onlyFields(QueueField) }, // the queue: updates, tools, counts
  query(oneOf([EntryMany, EntryOne]), EntryField, EntryGroupKey),
  { of: ofRecords(oneOf([ListedMany, ListedOne])) }, // a question's listed entries: whole records only
  query(oneOf([ItemMany, ItemOne]), ItemField, ItemGroupKey),
  query(oneOf([ResultMany, ResultOne]), ResultField, ResultGroupKey),
  { of: ofRecords(oneOf([PassageMany, PassageOne])) }, // a transcript's passages: whole records only
  query(oneOf([ProfileMany, ProfileOne]), ProfileField, ProfileGroupKey),
  query(oneOf([ProfileGroupMany, ProfileGroupOne]), ProfileGroupField, ProfileGroupGroupKey),
  query(oneOf([DefaultsMany, DefaultsOne]), DefaultsField, DefaultsGroupKey),
  query(oneOf([SettingMany, SettingOne]), SettingField, SettingGroupKey),
  query(oneOf([SignInMany, SignInOne]), SignInField, SignInGroupKey),
  query(oneOf([SiteMany, SiteOne]), SiteField, SiteGroupKey),
  query(oneOf([DeviceMany, DeviceOne]), DeviceField, DeviceGroupKey),
  { of: ofRecords(VoteOne) }, // the votes sent: whole record only
] as const;

// One answer per mode: whole records, projected records (`fields`), counts
// (`groupBy`) or exports (`export`).  A query naming two modes is refused
// with `conflict`.
const oneMode = Schema.makeFilter(
  (q: { readonly [k: string]: unknown }) =>
    ["fields", "groupBy", "export"].filter((k) => q[k] !== undefined).length <= 1,
  {
    ...takesNote("at_most_one_of", { names: "fields, groupBy and export" }),
    "x-problem": "conflict",
  } as never,
);
const Paging = optDescribed(
  struct({ after: opt(PageToken), limit: opt(Count) }),
  "after: the cursor the last page gave, for the next; limit: at most how many records a page holds. Large records make a page hold fewer, so another page follows only where the answer has a next",
);
const findExtras = {
  sort: optDescribed(
    enumOf("Sort", {
      added: "When added, oldest first",
      number: "By entry number",
      updated: "When last changed",
      ended:
        "When ended, newest first; tasks that haven't ended come last. A task that ends while you page won't appear on later pages: watch the set to catch it",
      ended_oldest: "When ended, oldest first; tasks that haven't ended come last",
      largest:
        "By the size of the files a finished task made, or of an item's, a list's of all it holds, largest first; those without files, and tasks that haven't finished, come last",
      name: "By name, A to Z, numbers in it by their value",
      relevance:
        "Of items found by a text: those whose name holds it, then those whose transcript says it, then those whose site's description does, the best match first in each",
      listed:
        "Of items a list holds: by their numbers in it, then those of the lists it holds, newest first",
      site: "By the site it is from, A to Z as by name; tasks from no site come last",
      channel:
        "By who made it, such as its channel, A to Z as by name, a link's own file by its host; tasks that name no one come last",
      quality:
        "By the quality of the file an ended task's record shows (its result's media), best first: videos by picture size, then sounds by bitrate; tasks whose file doesn't say, or that have none, come last",
      status:
        "By how it stands: what needs a person, what runs, what is in line, what is paused, then what finished, first what lacks something or whose file is gone, and what was cancelled last; a finished list by itself, whatever became of its downloads' files",
      folder:
        "By the folder an ended task's files are in, A to Z as by name, a list by the one that holds all of its downloads'; tasks without a file come last",
      progress:
        "By how much of it is downloaded, the furthest along first; lists, and tasks that haven't begun, whose size isn't known, or that ended, come last",
      read: "By when the person last opened an item's text, latest first; those never opened come last",
      newest:
        "By when an item's newest file was made, a list's of all it holds, newest first; items without files come last",
    }),
    "The order of the records",
  ),
  reverse: optDescribed(
    Yes,
    "Turns the order around; the records it leaves for last still come last",
  ),
  page: Paging,
  // Each writable record as the edit item that recreates it: its spec
  // only, so no want and no status.  `portable` strips every field that
  // names a path on this machine and keeps the record, leaving out only a
  // record that can't exist without its path, such as a file input, with
  // a `left_out_of_export` notice naming it.
  export: optDescribed(
    enumOf("Export", {
      spec: "As this machine holds it",
      portable: "For another machine: no machine paths",
    }),
    "Each writable record as the edit item that makes it again",
  ),
};
type Queries = typeof queries;
// Last in both calls, after what a release serves: the check of the contract
// (scripts/contract-check.ts) knows a member by its place.
const folderQuery = {
  of: ofRecords(oneOf([OwnFolderMany, OwnFolderOne])),
  fields: onlyFields(OwnFolderField),
} as const;
const gateQuery = {
  of: ofRecords(oneOf([GateMany, GateOne])),
  fields: onlyFields(GateField),
} as const;
const textQueries = [
  { of: ofRecords(oneOf([TextModelMany, TextModelOne])), fields: onlyFields(TextModelField) },
  { of: ofRecords(oneOf([AiServiceMany, AiServiceOne])), fields: onlyFields(AiServiceField) },
  { of: ofRecords(AiChatOne), fields: onlyFields(AiChatField) },
  { of: ofRecords(oneOf([AiAnswerMany, AiAnswerOne])), fields: onlyFields(AiAnswerField) },
  { of: ofRecords(oneOf([TorrentMany, TorrentOne])), fields: onlyFields(TorrentField) },
  {
    of: ofRecords(oneOf([TorrentCategoryMany, TorrentCategoryOne])),
    fields: onlyFields(TorrentCategoryField),
  },
] as const;
type Query = Queries[number] | typeof folderQuery | typeof gateQuery | (typeof textQueries)[number];
const findOf = <Qx extends Query>(q: Qx) =>
  checked(struct({ ...q, ...findExtras }), oneMode as never);
const watchOf = <Qx extends Query>(q: Qx) =>
  checked(
    struct({
      ...q,
      cursor: opt(Cursor),
      paged: optDescribed(
        Yes,
        "For a set of items or entries: the start sends none of it, for a client that reads it with find, page by page. Counts (groupBy) come whole all the same",
      ),
    }),
    oneMode as never,
  );
type Finds<T extends ReadonlyArray<unknown>> = {
  readonly [K in keyof T]: T[K] extends Queries[number] ? ReturnType<typeof findOf<T[K]>> : never;
};
type Watches<T extends ReadonlyArray<unknown>> = {
  readonly [K in keyof T]: T[K] extends Queries[number] ? ReturnType<typeof watchOf<T[K]>> : never;
};
const finds = queries.map(findOf) as unknown as Finds<Queries>;
const watches = queries.map(watchOf) as unknown as Watches<Queries>;
// The schema record by `find` alone, since it never changes while a core
// runs, so no watch of it is offered.  `fields` takes a part of it, such as
// the sites' and tools' names, without the whole contract.
const schemaFind = struct({ of: ofRecords(SchemaOne), fields: onlyFields(SchemaField) });

// A site page's rows: read from the site as a page is, so `find` pages them
// with the token the page's last answer gave and no more (no fields, groups,
// sort, export or watch).
const rowsFind = struct({
  of: ofRecords(SitePageRowMany),
  page: Paging,
});

// A video's comments: read from the site as its page's rows are, and paged alike.
const commentsFind = struct({
  of: ofRecords(SiteCommentMany),
  page: Paging,
});

// What a site answered lately: read as it stands and paged, never watched, since
// each request to the site adds one.
const answersFind = struct({
  of: ofRecords(SiteAnswerMany),
  page: Paging,
});

export const FindQuery = annotate(
  anyOf([
    ...finds,
    schemaFind,
    findOf(gateQuery),
    rowsFind,
    commentsFind,
    findOf(folderQuery),
    answersFind,
    findOf(textQueries[0]),
    findOf(textQueries[1]),
    findOf(textQueries[2]),
    findOf(textQueries[3]),
    findOf(textQueries[4]),
    findOf(textQueries[5]),
  ]),
  {
    identifier: "FindQuery",
  },
);

const next = opt(PageToken);
// On a set's first page: how many records the set holds, and its actions,
// each a verb with its reach (outcomes.ts, Action).  The core works out
// which verbs apply to which records; a client shows them and sends their
// calls unread.  Of a set of things that names lists, `makingText`: the queue's
// figure of the texts being made, of that set alone.
const setPage = {
  total: opt(Tallied),
  actions: opt(arr(Action)),
  makingText: opt(MakingTexts),
};
export const FindPage = oneOf([
  // `problem`: a site page's rows that this read couldn't give, such as a
  // next page the site held or refused, which is no end of the rows.
  tagged("records", {
    records: arr(AnyRecord),
    next,
    problem: opt(SitePageProblem),
    // Following's rows: when the newest check of its channels ended.
    checked: opt(Instant),
    // A video's comments, on their first page: how many the site says the
    // video has, its replies counted, which this set doesn't hold as
    // records; absent where the site shows none.  Not `total`, the set's
    // own count.
    siteCount: opt(Tallied),
    ...setPage,
  }),
  tagged("projected", { projected: arr(Projected), next, ...setPage }),
  tagged("groups", { groups: arr(Group) }),
  // Opaque: apply as they came with `edit({ managedBy, batch: exports })`,
  // so a newer core's fields survive the round trip.
  tagged("exports", { exports: arr(opaque(EditItem)), notices: arr(Notice), next }),
]);

// `find` kept live, less paging, sorting and export (ARCHITECTURE.md,
// Contract and handshake, "`watch` is `find` kept live").  Without a
// cursor, or with one from another start or older than the log: `reset`,
// then the snapshot as `record` events, then `live`.  With groupBy,
// `counts` instead of records.  On a set, `actions` after the snapshot and
// whenever the set's total or a verb's reach changes, each with a fresh reach, so a label and
// its call always agree.  Every event carries the cursor to resume from.
// A client that reads too slowly for the log gets the same `reset`,
// snapshot and `live` mid-stream, then goes on.
//
// With `paged`, on a set of items or entries, which may hold thousands, the
// snapshot is empty.  Its client pages the set with `find`, after `live`, and
// the watch sends each record that changes, or `left` for one that isn't in the
// set, whether the client has it or not.
export const WatchPayload = annotate(
  anyOf([
    ...watches,
    watchOf(gateQuery),
    watchOf(folderQuery),
    watchOf(textQueries[0]),
    watchOf(textQueries[1]),
    watchOf(textQueries[2]),
    watchOf(textQueries[3]),
    watchOf(textQueries[4]),
    watchOf(textQueries[5]),
  ]),
  {
    identifier: "WatchPayload",
  },
);

// A watch sends these until its session ends.  It ends by itself only
// when its core stops, once it sent the queue's record saying so if it
// watches the queue: a client reads that end as the core stopping.
export const WatchEvent = oneOf([
  tagged("reset", { cursor: Cursor }),
  tagged("record", { cursor: Cursor, view: View, record: AnyRecord }),
  // `view`: as a whole record's, absent from one with no fields.
  tagged("projected", { cursor: Cursor, view: opt(View), record: Projected }),
  // Removed, no longer in the set, or one the core can't send (ARCHITECTURE.md,
  // Contract and handshake, "One record the contract refuses").  After a resume it may name a record
  // the client doesn't hold, since the core can't tell which records the
  // client was sent before the cursor; the client ignores it.
  tagged("left", { cursor: Cursor, ref: CoreRef }),
  tagged("counts", { cursor: Cursor, groups: arr(Group) }),
  // Of a set of tasks alone: another set's are read with its first page.
  tagged("actions", { cursor: Cursor, total: Tallied, actions: arr(Action) }),
  tagged("live", { cursor: Cursor }),
]);

export const WaitPayload = struct({
  ref: reqDescribed(
    WaitableRef,
    "The download or add to wait for, or a set of downloads by a where; or one file, until its transcript is no longer being got",
  ),
  // Answer after this long, settled or not, measured on the core's clock
  // from when the call arrives, so no client's clock matters.
  timeout: optDescribed(
    Duration,
    "At most this many milliseconds: it answers sooner once settled; absent, only once settled",
  ),
  limit: optDescribed(Count, "How many of the downloads that need someone it lists; absent: 20"),
});

// Waiting on a list waits for its tasks: settled once the ref's own tasks
// (a task itself, or an add's tasks and the unfinished downloads its links
// went on with, `AddRecord.repeats`; for a set of adds, the tasks of the
// adds it names when the call arrives) and every task whose origin leads to
// them (`where.under`) have ended, wait on a person, or wait for what may
// take hours or weeks: a newer downloader (`page_unread`), a site that
// refused them (`turned_away`), or one that lets nobody in for another half
// hour or more (`cooldown`, `blocked`, `quota`); unsettled once the payload's
// `timeout` passes first.  Groups by state and the failure's or
// hold's code, else the wait's kind ({state: done}, {state: failed,
// failure: gone}, {state: active, hold: sign_in}, {state: queued, wait:
// paused}), each with the ref that lists its tasks.  They count downloads: a
// done list's own task is in none once its entries' tasks stand for it, while
// one that kept nothing, failed, was cancelled or still goes on is in its
// group.  So a wait can settle with no group at all, as on a done list whose
// downloads were all removed.  `onPerson` lists the first `limit` tasks that
// need someone: those that failed, with their failure, and those that wait on
// a person, with what they wait on.  Why: an
// agent that adds a playlist wants its files, not its expansion, a caller
// with its own time limit, such as an MCP tool call, still gets the
// answer, and a 300-task add answers in one page.  A ref that names one
// task or add the core has none of is refused as `invalid`, `not_found` at
// `ref`: a mistyped id must not read as a wait that ended.
//
// Waiting on a result or a found file waits for its `makingText` too, until all
// of it has ended or waits for a person: for a language, or for Resume.
// Waiting on a result waits for `transcriptGetting` to go, at once where none
// goes on, or where the queue's pause holds it, which `onPerson` counts.  It
// has no groups, and waits on a person for nothing more: what only one can
// lift ends the getting, and the result's record says so (`transcriptChecked`).
//
// Waiting on torrents waits until each is downloaded, shared or not, is gone, or goes
// on only with a person: one that is paused, needs them, or whose files are to be
// picked, as one only looked at is once its files are known.  Its groups are by
// `state` alone, `onPerson` counts and names them and lists none, and it has no `made`.
// A set is those it names when the call arrives.
//
// `made`, once settled: what the downloads that are done brought, for whoever
// waited to say with no record read, in a size that doesn't grow with their
// number.  Its counts leave out a list's own task, as it makes no file.
//
// `leftOut`: the one task waited for was a list's file that turned out not to
// fit it, so its list left it out: settled, with no group and no file.
// `list` is the list's task, `entry` what it was there, and `reason` why;
// absent where the entry leads to a site Arroxy doesn't download from.
export const WaitAnswer = struct({
  settled: Schema.Boolean,
  leftOut: opt(
    struct({
      title: SiteText,
      list: TaskOne,
      entry: CoreRef,
      reason: opt(coded("TurnedAwayCode", turnedAway, TurnedAwayCode)),
    }),
  ),
  groups: arr(Group),
  onPerson: struct({
    count: Schema.Int,
    of: opaque(Named),
    tasks: arr(
      struct({
        ref: TaskOne,
        title: SiteText, // the task's `name`
        message: SiteText,
        state: ListedTaskState,
      }),
    ),
  }),
  made: opt(
    struct({
      count: reqDescribed(Tallied, "How many downloads are done and brought files of their own"),
      had: reqDescribed(
        Tallied,
        "How many more ended without downloading anything, as the person already had the item; count leaves them out",
      ),
      size: reqDescribed(Bytes, "The bytes of what those in count brought, together"),
      folder: optDescribed(
        SitePath,
        "The deepest folder that holds every main file of those in count, itself or in folders inside it; absent where none does, such as on two drives",
      ),
      folders: reqDescribed(
        Tallied,
        "How many folders those files are in: past 1, folder isn't the only one",
      ),
      // Each download, where they are `MADE_LISTED` or fewer in `count` and `had`
      // together; else `notices` says what they lack.
      each: optDescribed(
        arr(
          struct({
            ref: TaskOne,
            title: SiteText,
            had: opt(Yes),
            // Its first files, the main ones first, and how many more it has;
            // none unless its result is `present`, whose `state` says why.
            files: arr(SitePath),
            moreFiles: opt(Count),
            sort: opt(FileSort), // what a link's own file is, such as a disk image
            // For one already had, the result the person has.
            result: opt(MadeResult),
            notices: arr(Notice), // those of `endingNotices` it has
          }),
        ),
        "Each of these downloads, only where they are few",
      ),
      // The commonest first, at most `MADE_NOTICES`, those with the same code
      // and params counted together; `of` lists every download with any.
      notices: optDescribed(
        struct({
          count: Tallied,
          of: CoreRef,
          most: arr(coded("NoticeCode", notices, NoticeCode, { count: Tallied })),
        }),
        "Where they are many: how many of them, those already had included, lack something asked for or want a second look, the ref that lists them, and what they lack",
      ),
      // At most `limit` lists, each with those of `listEndingNotices` it has.
      lists: arr(struct({ ref: TaskOne, title: SiteText, notices: arr(Notice) })),
    }),
  ),
});
/** The most downloads a wait's `made` lists one by one. */
export const MADE_LISTED = 10;
/** The most files it names of each. */
export const MADE_FILES = 3;
/** The most different notices it counts where the downloads are more. */
export const MADE_NOTICES = 10;

// One record by its ref, whole; or only the fields or parts of them
// `fields` names, as `find`'s `fields` takes them, answered as
// `GotProjected`.  A get-only field, such as a download's offer, is read in
// parts this way, which no `find` reaches.
const getOf = <R extends Field, F extends Field>(ref: R, fields: F) =>
  struct({
    ref: reqDescribed(ref, "The record to read: its ref, as an answer or describe gives it"),
    fields: optDescribed(
      arr(fieldOrPart(fields)),
      "Only these fields of the record, or parts of them by a dotted path such as state.question.prompts",
    ),
  });
export const GetPayload = annotate(
  anyOf([
    getOf(TaskOne, TaskField),
    getOf(AddOne, AddField),
    getOf(QueueOne, QueueField),
    getOf(EntryOne, EntryField),
    getOf(ListedOne, ListedField),
    getOf(ItemOne, ItemField),
    getOf(ResultOne, ResultField),
    getOf(PassageOne, PassageField),
    getOf(ProfileOne, ProfileField),
    getOf(ProfileGroupOne, ProfileGroupField),
    getOf(DefaultsOne, DefaultsField),
    getOf(SettingOne, SettingField),
    getOf(SignInOne, SignInField),
    getOf(SiteOne, SiteField),
    getOf(DeviceOne, DeviceField),
    getOf(OwnFolderOne, OwnFolderField),
    getOf(TextModelOne, TextModelField),
    getOf(AiServiceOne, AiServiceField),
    getOf(AiChatOne, AiChatField),
    getOf(AiAnswerOne, AiAnswerField),
    getOf(TorrentOne, TorrentField),
    getOf(TorrentCategoryOne, TorrentCategoryField),
    getOf(GateOne, GateField),
    getOf(SitePageOne, SitePageField),
    getOf(SearchSuggestionsOne, SearchSuggestionsField),
    getOf(SchemaOne, SchemaField),
    getOf(ThumbnailOne, ThumbnailField),
    getOf(LyricsOne, LyricsField),
    getOf(DiagnosticsOne, DiagnosticsField),
    getOf(FeedbackOne, FeedbackField),
    getOf(VoteOne, VoteField),
    getOf(ImportOne, ImportField),
    getOf(GoBackOne, GoBackField),
    getOf(ResetOne, ResetField),
    getOf(NotesOne, NotesField),
  ]),
  { identifier: "GetPayload" },
);
// The cut record first: `AnyRecord` takes a tag it doesn't know as a newer
// core's record, so it would read a cut one as unknown.  An absent record
// comes whole, with or without `fields`.
export const GetAnswer = annotate(oneOf([GotProjected, AnyRecord]), { identifier: "GetAnswer" });

// ---- The calls.
//
// Two rpcs carry the eight calls as JSON: `call {method, payload}` and the
// stream `watch {payload}`, so effect/rpc's own decoding never refuses or
// strips anything and the front sees every method name (ARCHITECTURE.md,
// Contract and handshake, "One integer contract version"): `decodeRequest`
// (decode.ts) decodes the payload with that method's strict codec and
// refuses a method not in `methods` as `unsupported`.  The client decodes
// each answer and refusal with the lenient codec.

interface Method {
  readonly payload: Def;
  readonly success: Def;
  readonly stream: boolean;
}
export const methods = {
  plan: { payload: PlanPayload, success: PlanAnswer, stream: false },
  add: { payload: AddPayload, success: AddReport, stream: false },
  edit: { payload: EditPayload, success: WriteReport, stream: false },
  remove: { payload: RemovePayload, success: WriteReport, stream: false },
  get: { payload: GetPayload, success: GetAnswer, stream: false },
  find: { payload: FindQuery, success: FindPage, stream: false },
  wait: { payload: WaitPayload, success: WaitAnswer, stream: false },
  watch: { payload: WatchPayload, success: WatchEvent, stream: true },
} as const satisfies { readonly [name: string]: Method };
export type MethodName = keyof typeof methods;

export const CallRpc = Rpc.make("call", {
  payload: { method: Schema.String, payload: Json },
  success: Json,
  error: JsonObject,
});
export const WatchRpc = Rpc.make("watch", {
  payload: { payload: Json },
  success: Json,
  error: JsonObject,
  stream: true,
});

export class Contract extends RpcGroup.make(CallRpc, WatchRpc) {}

/**
 * The longest line either side of a session reads, in characters.  A longer
 * one ends the session, so the core keeps every answer within it.  A client
 * on a WebSocket may send less (the daemon's `loopback.ts`).
 */
export const MESSAGE_LIMIT = 16 * 1024 * 1024;
/** How `effect/rpc` packs a session's lines, on both sides. */
export const serialization = Layer.succeed(RpcSerialization.RpcSerialization)(
  RpcSerialization.makeNdjson({ maxBufferSize: MESSAGE_LIMIT }),
);

// ARCHITECTURE.md, Contract and handshake, "One integer contract version".
export const CONTRACT_VERSION = 1;

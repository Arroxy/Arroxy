// Records: what `get` returns for one ref, what `find` pages and what
// `watch` keeps live.  One union for all three, so a client renders a record
// the same way whichever call brought it.
//
// Every record has the same envelope: its ref, its revision (ARCHITECTURE.md,
// Contract and handshake, "A revision counts changes to what a user can
// write"), its one-line message (a site's text or the core's own words, as
// each record type declares it at `record`), the notices it carries and
// the actions that apply now.  A writable record adds its `spec`
// (writes.ts) and, where it has one, its own want.  The rest is read-only
// status, worked out when asked where the notes say so (completeness, a
// subscription's state).
//
// `get` of a ref that names nothing answers `absent`, never an error: one
// place for "not found", with the nearest keys.

import {
  AsksFirst,
  ProgressMessage,
  QuietHours,
  TelegramState,
  TelegramTrouble,
  WebhookOutcome,
  WritesAbout,
} from "./telegram.ts";
import { Schema } from "effect";
import {
  AddKey,
  ClientKind,
  LayerCode,
  LiveKind,
  Resource,
  TaskSection,
  StepKind,
  ByteRate,
  Bytes,
  Count,
  DaemonState,
  DeviceId,
  OwnFolderId,
  EntryId,
  GroupWant,
  Instant,
  ItemKey,
  Duration,
  Offset,
  Owner,
  PageToken,
  PartId,
  Path,
  Pin,
  PlaceName,
  ProfileGroupId,
  ProfileKey,
  ProfileState,
  Progress,
  RecordedState,
  ResultState,
  Revision,
  SignInState,
  SiteKey,
  Stamp,
  StepId,
  StepState,
  SubscriptionState,
  Tallied,
  TaskId,
  TaskWant,
  ProfileFrom,
  SitePath,
  SleepUnavailable,
  SleepWaitsFor,
  WhenDone,
} from "./base.ts";
import { DefaultsLayer, PlainLayer, ProfileResolved, ResolvedChoices } from "./choices.ts";
import {
  annotate,
  arr,
  enumOf,
  type Field,
  type Fields,
  OwnJson,
  literal,
  nullOr,
  oneOf,
  opt,
  struct,
  tagged,
  Yes,
  OwnText,
  SiteText,
  OwnJsonObject,
  SiteJsonObject,
} from "./codec.ts";
import { Feature } from "./features.ts";
import {
  AiColour,
  AiKind,
  AiModel,
  AiModelPick,
  AiState,
  AiServiceId,
  AiTrouble,
  AnswerState,
  AskKind,
  ModelMark,
  ModelState,
  TextDoes,
  TextState,
  TextUnwritten,
  Translator,
} from "./texts.ts";
import {
  CatalogKind,
  coded,
  ifStopped,
  turnedAway,
  leftOutFor,
  LeftOutCode,
  TurnedAwayCode,
  IfStoppedCode,
  updateHow,
  UpdateHowCode,
  actionOn,
  TextReason,
  noticePlaces,
  goBack,
  GoBackCode,
  ImportDownloads,
  ImportFailed,
  ImportGroup,
  ResetPart,
  ImportLeft,
  ImportLeftLine,
  ImportSignIns,
  Tried,
  TryAnswer,
} from "./codes.ts";
import { Action, Failure, GateKind, Hold, Notice, Wait } from "./outcomes.ts";
import { EntryNumbers, Format, LinkLine, Offer, PartPick } from "./plan.ts";
import { Question } from "./questions.ts";
import {
  AddOne,
  CoreRef,
  DeviceOne,
  GateOne,
  OwnFolderOne,
  FoundFileOne,
  BesideFileOne,
  EntryOne,
  Group,
  ItemOne,
  ListedOne,
  PassageOne,
  ProfileGroupOne,
  ProfileOne,
  QueueOne,
  Ref,
  ResultMany,
  ResultOne,
  WhichTranscript,
  SchemaOne,
  ThumbnailOne,
  LyricsOne,
  DiagnosticsOne,
  FeedbackOne,
  ImportOne,
  GoBackOne,
  ResetOne,
  TelegramBotOne,
  WebhookOne,
  NotesOne,
  VoteOne,
  SignInOne,
  SiteOne,
  SitePageOne,
  SitePageRowOne,
  SiteAnswerOne,
  SiteCommentOne,
  SearchSuggestionsOne,
  Tally,
  TaskOne,
  TranscriptSource,
  Trouble,
  WalkKey,
  TextOwner,
  TextModelOne,
  AiServiceOne,
  AiChatOne,
  AiAnswerOne,
} from "./refs.ts";
import {
  BuiltInCode,
  Catalog,
  ChoiceKey,
  ComputerProxy,
  FilterKey,
  IconCode,
  Chip,
  TaskInput,
  Kind,
  LibraryType,
  Shown,
  EntryWord,
  FileSort,
  ListGroup,
  ListKind,
  OutputCode,
  SettingKey,
  SignInMode,
  StartingGroupCode,
  settingFields,
  settingKeyMessages,
  AudioCodec,
  ConvertTarget,
  EncoderId,
  VideoCodec,
} from "./values.ts";
import {
  AddFacts,
  AddW,
  DefaultsGlobal,
  DefaultsTyped,
  DefaultsW,
  DeviceShipped,
  DeviceW,
  ProfileGroupW,
  ProfileW,
  PushSource,
  SettingW,
  SignInW,
  SiteW,
  TaskW,
  TypeDefaultsW,
  SavedLayer,
  Size,
  ComingFeature,
} from "./writes.ts";
import { Area } from "./areas.ts";

// Every action code a record carries, its own or on a notice, failure, hold
// or question of its (a question's composed answer too), with the record
// type it sits on; a nested record's actions are its own, an entry's
// decision's `taskState` carries its task's (a failure's fixes call the
// task), the notices of a type in `noticePlaces` sit on its place, and an action outside
// any record (a report's Undo) is left out.
const carried = (
  tag: string | undefined,
  v: unknown,
  out: Array<readonly [string, string]>,
): Array<readonly [string, string]> => {
  if (Array.isArray(v)) {
    for (const x of v) carried(tag, x, out);
    return out;
  }
  if (typeof v !== "object" || v === null) return out;
  const o = v as { readonly [k: string]: unknown };
  const here = typeof o["_tag"] === "string" && "ref" in o && "actions" in o ? o["_tag"] : tag;
  for (const [k, x] of Object.entries(o))
    if ((k === "actions" || k === "profileActions") && Array.isArray(x)) {
      for (const a of x as ReadonlyArray<{ readonly code?: unknown }>)
        if (here !== undefined && typeof a?.code === "string") out.push([a.code, here]);
    } else if (k === "answer" && "prompts" in o) {
      const code = (x as { readonly code?: unknown } | undefined)?.code;
      if (here !== undefined && typeof code === "string") out.push([code, here]);
    } else
      carried(
        k === "taskState"
          ? "task"
          : k === "notices" && here !== undefined && here in noticePlaces
            ? noticePlaces[here as keyof typeof noticePlaces]
            : here,
        x,
        out,
      );
  return out;
};

// Where an update's download stands: the core downloads it on Install, and
// once it is ready the app installs from that copy (see docs/adr/0011-every-request-on-the-users-route.md).
export const updateStates = {
  offered: "Not downloaded",
  downloading: "Downloading",
  ready: "Downloaded",
  // The portable version's new file, which the person opens.
  saved: "In the Downloads folder",
} as const;

// What each tool state means, which a client shows beside the tool.
export const toolStates = {
  ready: "Ready",
  // The version that runs is ready; a newer one waits for Resume.
  update_held: "Updates when downloads resume",
  // None is ready, and its setup waits for Resume.
  setup_held: "Set up when downloads resume",
  setting_up: "Being set up",
  // An older version runs while the newest is set up.
  updating: "Updating",
  // Its download got no answer; tried again shortly.
  offline: "Waiting for an internet connection",
  missing: "Not installed",
  failed: "Setting up failed",
} as const;

// The actions in any answer that sit on a record whose type their
// code's `on` doesn't list.  The core's bug, which the front refuses to
// serve; a client never judges it, so an older client still reads a newer
// core.  A plain function, not a schema check: a check on every record makes
// building the served JSON Schema take seconds.
export const strayActions = (answer: unknown) =>
  carried(undefined, answer, []).filter(
    ([code, on]) =>
      !((actionOn as { readonly [c: string]: ReadonlyArray<string> })[code] ?? [on]).includes(on),
  );

type Sent = { readonly [k: string]: unknown };
/**
 * `answer` with each action as `as` gives it, left out where that is none,
 * wherever an action stands: in a record's, notice's, failure's or hold's
 * `actions`, in `profileActions`, or as a question's composed answer, for which
 * `composed` is true.  Nothing else is touched, so a code that only names an
 * action (a schema's catalog) stays.  Returns `answer` itself when `as` gave
 * each action back as it was.
 */
export const withActions = (
  answer: unknown,
  as: (action: Sent, composed: boolean) => Sent | undefined,
): unknown => {
  if (Array.isArray(answer)) {
    const out = answer.map((x) => withActions(x, as));
    return out.some((y, i) => y !== answer[i]) ? out : answer;
  }
  if (typeof answer !== "object" || answer === null) return answer;
  const o = answer as Sent;
  const given = (a: unknown, composed: boolean) =>
    typeof a === "object" && a !== null ? as(a as Sent, composed) : a;
  let changed = false;
  const out: { [k: string]: unknown } = {};
  for (const [k, x] of Object.entries(o)) {
    let y = x;
    if ((k === "actions" || k === "profileActions") && Array.isArray(x)) {
      const all = x.map((a) => given(a, false));
      if (all.some((a, i) => a !== x[i])) y = all.filter((a) => a !== undefined);
    } else if (k === "answer" && "prompts" in o) {
      y = given(x, true);
      if (y === undefined) {
        changed = true;
        continue;
      }
    } else y = withActions(x, as);
    if (y !== x) changed = true;
    out[k] = y;
  }
  return changed ? out : answer;
};
/** `answer` without the actions `drop` says so of (`withActions`). */
export const withoutActions = (answer: unknown, drop: (action: Sent) => boolean): unknown =>
  withActions(answer, (a) => (drop(a) ? undefined : a));

// `message` is `SiteText` where the core makes a record's message from a
// site's text, such as a task's title, and `OwnText` where it is the core's
// own words or the person's, such as a setting's or a profile's name
// (ARCHITECTURE.md, Contract and handshake, "Every string the core sends").
const record = <
  const T extends string,
  M extends typeof SiteText | typeof OwnText,
  R extends Field,
  const F extends Fields,
>(
  tag: T,
  message: M,
  ref: R,
  fields: F,
) =>
  tagged(tag, {
    ref,
    revision: Revision,
    message,
    notices: arr(Notice),
    actions: arr(Action),
    ...fields,
  });

const Identity = enumOf("Identity", {
  anonymous: "Anonymous",
  signed_in: "With the site's sign-in",
});

// ---- Tasks.

const EncoderPlace = enumOf("EncoderPlace", { cpu: "The processor", gpu: "The graphics card" });
const PassFile = enumOf("PassFile", { mp4: "MP4", mkv: "Matroska", webm: "WebM" });

const RouteKind = enumOf("RouteKind", { direct: "Direct", proxy: "Through a proxy" });
export const Step = struct({
  id: StepId,
  kind: StepKind,
  state: StepState,
  outputs: arr(OutputCode),
  // Of a pass that makes files of their own, which of the output's parts
  // it makes: a list's `nfo` or `image`, a subtitle track, the tracks of a
  // subtitles-only task included, whose output is its media.  A pass making
  // several tracks names the first, which tells a client what kind of file
  // it makes, not that it makes only that one.  Absent for a step that
  // makes none of these.
  part: opt(PartId),
  resource: opt(Resource),
  // What a pass does, once Media has read its inputs, and once it has
  // ended, what it did; kept while the daemon runs, as `encoder` is.
  op: opt(
    enumOf("PassOp", {
      merge: "Merging picture and sound",
      extract: "Taking out the sound or picture",
      convert: "Converting the sound",
      convert_picture: "Converting the picture",
      embed: "Embedding subtitles, chapters, tags or a cover",
      cut: "Cutting out a section or SponsorBlock's segments",
      split: "Splitting into chapters",
      inspect: "Reading the files",
    }),
  ),
  progress: opt(Progress),
  // What converts the picture, once a pass running `convert_picture` has
  // chosen: the processor or the graphics card, and the encoder by its
  // name for people, such as x264 or Apple VideoToolbox.  The one that
  // ran, after any fallback, kept while the daemon runs, as `attempt` is.
  encoder: opt(struct({ on: EncoderPlace, name: OwnText })),
  // A pass that converted the picture, once it has ended, kept after a
  // restart: how long it ran in milliseconds, the bytes of the files it read
  // and of the file it made, whether it made HDR into SDR, and whether the
  // processor converted because the graphics card failed.
  converted: opt(
    struct({
      took: opt(Duration),
      before: Bytes,
      after: Bytes,
      sdr: opt(Yes),
      fellBack: opt(Yes),
    }),
  ),
  // A pass converting the picture: the codec it makes the picture in, and
  // for a video, the file format it puts the picture and the sound into.
  to: opt(ConvertTarget),
  into: opt(PassFile),
  // While a pass converts the picture again, for a smaller file, as the one
  // before came out above the download's picture rate: its progress starts
  // again from nothing.
  secondRun: opt(Yes),
  // The attempt running or last ended: whether it went out signed in, on
  // which route, with which engine and the engine's own strategy, and
  // whether the site proof it asked for went with it (absent: it asked for
  // none).  Kept while the daemon runs: after a restart a step shows none
  // until it runs again.
  attempt: opt(
    struct({
      n: Schema.Int,
      engine: OwnText,
      identity: Identity,
      route: RouteKind,
      strategy: opt(OwnText),
      siteProof: opt(
        enumOf("SiteProof", {
          sent: "Sent the site's proof",
          none: "Went without the site's proof",
        }),
      ),
    }),
  ),
  // The downloaders' turns before the attempt shown, at a probe's ladder,
  // each with what it answered; kept while the daemon runs, as `attempt` is.
  tried: opt(arr(Tried)),
  hold: opt(Hold),
  // The hold the step is trying to get past now, from when it leaves that
  // hold to the end of its try, whatever it runs or waits on meanwhile, its
  // turn included: a page no downloader could read, or a site that turned
  // Arroxy away.  Failed, the try brings it back.  Of a running fetch or pass, its
  // folder's hold: its file is made and kept, and waits for a drive still
  // writing it (`drive_writing`) or one that gives no answer (`folder_offline`).
  again: opt(Hold),
});

export const Output = struct({
  output: OutputCode,
  // Which part, when an output has several, such as one subtitle track of three.
  part: opt(PartId),
  language: opt(SiteText),
  required: Schema.Boolean,
  state: enumOf("OutputState", {
    pending: "Not delivered yet",
    delivered: "Delivered",
    not_made: "Ended without it, as a notice",
  }),
  files: arr(SitePath),
});

export const OriginLevel = struct({
  list: ItemKey,
  task: TaskId,
  entry: EntryId,
  numbers: EntryNumbers,
});

// A task's state with exactly its own fields: while it hasn't ended,
// what of why it isn't moving and its open question the view carries; once
// ended, when, a failed task's failure, and what a view adds to a done one.
const stateForms = <const U extends Fields, const D extends Fields>(unended: U, done: D) =>
  oneOf([
    tagged("queued", unended),
    tagged("active", unended),
    tagged("done", { ended: Instant, ...done }),
    tagged("failed", { ended: Instant, failure: Failure }),
    tagged("cancelled", { ended: Instant }),
  ]);
// On the task's record: its wait and its question.
export const TaskStateForm = annotate(
  stateForms({ wait: opt(Wait), question: opt(Question) }, {}),
  { identifier: "TaskStateForm" },
);
// In an answer that lists tasks (`add`'s, `wait`'s): the wait alone, which
// says a question is open.
export const ListedTaskState = annotate(stateForms({ wait: opt(Wait) }, {}), {
  identifier: "ListedTaskState",
});

// What one add decided about one entry, final for that add, naming the walk
// or check that made it.  One kept before its look-up, as its list's page
// doesn't say what a filter reads, has its download at once and is turned away
// after all where the look-up shows that it doesn't fit (`TaskRecord.leftOut`).
const decided = { walk: WalkKey, check: Schema.Boolean, at: Instant };
export const Decision = annotate(
  oneOf([
    tagged("kept", {
      ...decided,
      // Its task, or that it was removed and whether it left a result.
      task: oneOf([TaskOne, tagged("removed", { withResult: Schema.Boolean })]),
      // On an entry's record, while its task exists: the task's state, as
      // the task's own record shows it but for its wait and question, and on
      // a done one its duplicate notice when it ended as one, so "why isn't
      // this here?" is one read.
      taskState: opt(
        annotate(stateForms({}, { duplicate: opt(Notice) }), { identifier: "EntryTaskState" }),
      ),
      // The kind it was kept under: its list task's resolved kind choice,
      // which a list's completeness groups by.
      kind: Kind,
      // Once its task passed `begin`: the concrete kind it made and its
      // plan's parts, which having compares.
      made: opt(Kind),
      parts: opt(arr(PartId)),
      // The filters that couldn't judge it: neither its list nor its own page
      // says what they read, so it was kept.
      unsaid: opt(arr(ChoiceKey)),
      // The item's result for the kind made (else the kind kept under) and
      // those parts, so a find grouped by catalog field answers
      // completeness for any slice.
      result: ResultState,
      // Whether it counts as had for its add's completeness, as the core
      // works it out: a result of its kind and decided parts present or
      // offline, deleted too for a subscription or "ever had", or its item
      // gone at its site.  No client applies that rule itself.
      counts: Schema.Boolean,
    }),
    tagged("turned_away", {
      ...decided,
      reason: coded("TurnedAwayCode", turnedAway, TurnedAwayCode),
    }),
  ]),
  { identifier: "Decision" },
);

// A layer the task reads at an older version than current, where reading
// it at current would change a choice still editable on the task.
const OlderLayer = struct({
  layer: LayerCode,
  profile: opt(ProfileKey),
  libraryType: opt(LibraryType), // a type's defaults
  choices: arr(ChoiceKey),
});

// What a task's row shows of its item on every read, which the offer itself
// is not: its offer's once probed; before any probe answers, a list's
// video's as its listing gave it; between a Retry and the probe that
// answers it, what Library knows of its item.  Its link at its site, its
// title and who made it
// when the site says (the artist, else the uploader unless it only repeats
// the title, as a channel's does; never an email address, which some sites
// give for a name), how long it runs when the site says
// (`duration`; never on a list, nor on a live stream, whose length is still
// growing), and `list` when it is a list, with how many entries
// the site says it has when it says, its `kind` as Library recorded it from
// its listing, which a link doesn't always show, what its site calls its
// entries (`entryWord`) and, once any are listed, how many of the listed
// ones the library already has (`had`, as the add's duplicates choice counts
// them), so a row says "you have M" without an open question. The item's key and whether it is live
// stay the record's own fields, which a task has whether or not a row
// shows them. `named`: on a list's row whose link also names an item in it
// (a video in a playlist), before the list could be read too, that item: its key, whose thumbnail ref gives its
// picture, and its title, who made it and how long it runs, as Library knows
// them or a listing of the list gave them, each once known.
// `embeddedFrom`: where the media's own link is at another site than the
// link pasted, as a page's embedded video is, that site, its host as a
// person reads it and what it calls its media, and the pasted page's own
// host (`page`); the page's site stays the link's, whose profile applies.
// `sort`: what sort of file it is, where the link leads straight to one, a
// document or any other; `title` is then the file's own name, its ending
// included.  Absent for media and for a post's attached files.
// `size`: that file's, in bytes, as its site gave it at the look-up; absent
// where the site gave none, which a client leaves out rather than shows as 0
// or unknown.
// `restarts`: the file's site can't start in the middle, or gives nothing to
// tell by whether it is still the same file, so a pause or a lost connection
// begins its download again; absent where it can or isn't known.
export const TaskSummary = annotate(
  struct({
    link: SiteText,
    title: opt(SiteText),
    by: opt(SiteText),
    sort: opt(FileSort),
    size: opt(Bytes),
    restarts: opt(Yes),
    duration: opt(Offset),
    list: opt(
      struct({
        total: opt(Schema.Int),
        kind: opt(ListKind),
        entryWord: EntryWord,
        had: opt(Schema.Int),
      }),
    ),
    named: opt(
      struct({
        item: ItemKey,
        title: opt(SiteText),
        by: opt(SiteText),
        duration: opt(Offset),
      }),
    ),
    // The one result a search takes: the entry its question preselects or its
    // saved answer picked, or the one it kept, as its listing gave it.
    // `item`'s thumbnail ref gives its picture, `place` where the site listed
    // it, from 1; `had`, while its question is open, that the library has it,
    // as the add's duplicates choice skips; `others`, then too, that another
    // listed result can be taken in its place.  Absent for a search that
    // takes several, or none yet.
    taking: opt(
      struct({
        entry: EntryId,
        item: ItemKey,
        place: Schema.Int,
        had: opt(Yes),
        others: opt(Yes),
        title: opt(SiteText),
        by: opt(SiteText),
        duration: opt(Offset),
      }),
    ),
    embeddedFrom: opt(
      struct({ site: SiteKey, host: SiteText, entryWord: EntryWord, page: SiteText }),
    ),
    // The results an action's task acts on; `did` says what it does to them.
    of: opt(arr(ResultOne)),
    // What the action does to them, in the order a title names it ("Trim of
    // Title"), which a client says in its own words.
    did: opt(
      arr(
        enumOf("ActionDid", {
          trim: "Cuts a stretch of the media",
          extract_audio: "Keeps the sound alone",
          convert: "Converts the picture to another codec",
          loudness: "Evens the loudness by adjusting the sound",
          split: "Splits it into a file for each chapter",
        }),
      ),
    ),
  }),
  { identifier: "TaskSummary" },
);

// Whom a change to a download's own choices (its `spec.choices`) reaches.
export const ChoicesReach = enumOf("ChoicesReach", {
  task: "Only this download",
  entries: "This download and every download its list adds",
  unknown: "Not known until its link is looked up: every download it adds too, if it is a list",
});

// A choice of a record's own layer handed over to `to`.  `waits`: the task
// still reads its own value, as it is pinned before the hand-over, until it
// takes the current versions or a Retry; its row is its own until then.
export const Handed = struct({ choice: ChoiceKey, to: SavedLayer, waits: opt(Yes) });

// A result as its task shows it: its state, its files' sizes and how good its
// media file is.  `size`: the bytes of the result's files as Library records
// them, extras included (a later task's too), kept after the files are deleted
// or removed.  `images`: how many of its main output's files are each one
// image, as a post's are, its attached files and videos aside, which a client
// says with `imagesSize`, their bytes, not `size`'s; absent below two, where
// the size alone says it.  `hasTranscript`: one is kept of it, a translation
// aside, so a client can lead from the download to its text.
export const MadeResult = struct({
  ref: ResultOne,
  state: RecordedState,
  hasTranscript: opt(Yes),
  size: opt(Bytes),
  images: opt(Count),
  imagesSize: opt(Bytes),
  // The one media file the result holds, as it arrived, read from the
  // file itself: its bytes and its codec, and as `height` its picture
  // size, what `1080p` names, beside the picture's own `width` and
  // `lines`, its height in pixels: a wide film at 1920 by 804 says 1080,
  // 1920 and 804.  `audioBitrate`: its sound's, in bits a second; of a file
  // with no picture that names none for its sound, the whole file's.  Absent
  // for a result of several files, such as a post's images or a split's
  // chapters.
  media: opt(
    struct({
      size: Bytes,
      height: opt(Schema.Int),
      width: opt(Schema.Int),
      lines: opt(Schema.Int),
      codec: opt(VideoCodec),
      audioBitrate: opt(Schema.Int),
    }),
  ),
});

export const TaskRecord = record("task", SiteText, TaskOne, {
  // `choices`: the layer this task's own answers, actions and edits write,
  // as stored, which is its add's when it is its add's only task
  // (writes.ts, TaskW).  Composing an edit from it round-trips.
  spec: TaskW.spec,
  choicesReach: ChoicesReach, // whom a change to `spec.choices` reaches
  // The profile it reads its choices under: its own (`spec.profile`), else its
  // list's, else its add's (never none).  A client names it by this, never
  // by guessing it from the add.
  readsProfile: ProfileKey,
  // Which line gave it that profile, or that it was picked for this download;
  // absent from a core older than the lines.
  profileFrom: opt(ProfileFrom),
  // What its link's line gave it, or while it hasn't started, gives it with
  // no pick; absent for a list's entry and for what is no link.
  line: opt(LinkLine),
  // The speed limit it follows: its own (`spec.speedLimit`), else that of the
  // nearest list task above it that has one (`task`), else its add's; absent
  // with none, and once a download has ended.  A download goes at the lower of
  // it and its share of the speed limit for downloads together.
  followsSpeedLimit: opt(
    struct({
      limit: ByteRate,
      from: enumOf("SpeedLimitFrom", {
        own: "Its own",
        list: "The list it came from",
        add: "Its add's",
      }),
      task: opt(TaskId),
    }),
  ),
  // It downloads on at the limit it began with, and until when: a change of a
  // speed limit holds within seconds, but for these.
  speedLimitLater: opt(
    enumOf("SpeedLimitLater", {
      next_start: "Until it next starts: what fetches it can't change its speed while it runs",
    }),
  ),
  // The `spec.choices` keys that Update or Make this your default handed to
  // another layer, and that layer: their values stay stored, and
  // the layer reads them as unset, so an editor shows those rows as `to`'s.
  handed: opt(arr(Handed)),
  want: TaskWant,
  wantStamp: opt(Stamp),
  input: TaskInput,
  // Its input's index in its add's `spec.inputs`, for each of an add's own
  // tasks; absent on one a list added.  The input is stored cleaned, a
  // search as its link,
  // so a client matches a pasted link to its task by this, never by text.
  inputIndex: opt(Schema.Int),
  // On a look-up of a link to one file: the unfinished download of the same
  // file, by name and size, that its Download goes on with, instead of
  // fetching the file again.  Its Download again makes another copy.
  continues: opt(TaskId),
  add: AddKey,
  // Its site and the kind it makes, as `find`'s `site` and `kind` match them:
  // the site its link's until its item is known, absent for a file's.
  site: opt(SiteKey),
  kind: opt(Kind),
  item: opt(ItemKey),
  origin: arr(OriginLevel), // outermost list first; empty when added directly
  live: opt(LiveKind), // a live recording or premiere, as its offer marks it
  decision: opt(Decision), // its entry decision, for a task a list added
  // On an ended list's task its entries' tasks stand for, `ended` is when the
  // last task under it ended, at any depth, once that is later than its
  // walk's end: the list is done when its last download is.  `find`'s
  // `ended` filter and order read the same end.
  state: TaskStateForm,
  // Whether a person must act on it (ARCHITECTURE.md, Waits, "A task needs
  // a person").
  needsPerson: Schema.Boolean,
  // Its section of Downloads (ARCHITECTURE.md, Waits, "The core puts each
  // task in one section"); absent where no section shows it, and
  // `quietLookUp` tells which of the two cases that is.
  section: opt(TaskSection),
  // On a list's task that ended and didn't fail, its entries' tasks standing for it:
  // the downloads under it, at any depth, that haven't ended, the lists
  // under it left out, with the ref that lists them; and `own`, how many
  // downloads its own entries have, ended ones too.  Absent once no
  // download is left.  A client says the list goes on while it is present,
  // never Finished.
  going: opt(struct({ count: Tallied, own: Tallied, of: CoreRef })),
  // On a list's task from the first download it adds, whatever became of
  // the task since, and before that while its walk asks nothing: how many
  // downloads it has done, at any depth, of how many it keeps, those it
  // still has to look up counted in, so
  // every client says how far the list is ("14 of 60").  A download that
  // ended having the item already is done; one that failed stays in
  // `total` alone; one cancelled, turned away by a filter or as had, or
  // removed with nothing made is in neither.  No `total` while the entries
  // can't be counted, as a channel's whose site gives no number, or while a
  // question or its task's failure leaves open which it keeps.
  // `section`: where Downloads shows the list as one row: Paused, Downloading
  // or In line (ARCHITECTURE.md, Waits, "A list is one row in Downloads");
  // absent where it has none, each download that needs a person standing
  // for itself.
  // `size`: the files its done downloads made, together, as the order
  // `largest` places its row, and `folder` the deepest folder that holds all
  // their files, by which `folder` does; on an ended list nothing of which is
  // to come alone, and absent where none was made, or no one folder holds them.
  downloads: opt(
    struct({
      done: Tallied,
      total: opt(Tallied),
      section: opt(TaskSection),
      size: opt(Bytes),
      folder: opt(SitePath),
    }),
  ),
  // On a list's task: how many entries it left out, and why, counting up as
  // its files are looked up; absent while there are none.  An entry counts
  // that its filters, its kind or its subscription's start turned away, and,
  // where a date ended the list, a file in line past that date, as too old.
  // One a person's own pick left out doesn't, nor a list among its entries.
  // `reasons`: the commonest first, each counted in words (codes.ts,
  // `leftOutFor`); `message`: the whole in one line, such as "12 left out:
  // 8 too short, 4 too old".  Each `of` finds the entries it counts.
  leftOut: opt(
    struct({
      count: Tallied,
      message: OwnText,
      of: CoreRef,
      reasons: arr(coded("LeftOutCode", leftOutFor, LeftOutCode, { of: CoreRef })),
    }),
  ),
  // Its trouble (GLOSSARY.md, trouble): on a held task, the hold it waits
  // on, and on a failed one, the failure it ended with, each with the one
  // thing it is about, as `TaskWhere.trouble` matches it and the queue's
  // `troubles` counts it (keyed with its `section`, where it has one);
  // absent on any other task.  A client folds tasks by it and never compares hold or failure
  // params itself.
  trouble: opt(Trouble),
  // A quiet look-up's task: a pasted link's, set until its
  // add's Download covers it, an answer beyond item or list decides it, or
  // it is removed, failed or held included, so never `needsPerson`.  A
  // client shows it with its paste, not among downloads.
  quietLookUp: opt(Yes),
  // A quiet look-up unticked in its paste (`ticked`), which its add's
  // Download leaves out and removes.
  unticked: opt(Yes),
  // Its add came from a private window of a browser (`AddFacts.privately`), so
  // a browser doesn't list it in its ordinary windows.
  privately: opt(Yes),
  added: Stamp,
  epoch: Schema.Int,
  steps: arr(Step),
  outputs: arr(Output),
  // The newest result it made, once it has ended, with that result's state,
  // which may change after it ended; absent for a task that made none, such
  // as one that ended as a duplicate.
  result: opt(MadeResult),
  // The formats Arroxy picked for it (`picks` says why): their picture size, as
  // `result.media`'s `height` counts it, and their sound's bitrate, in bits a
  // second, each where the site says it.  From when it begins until it ends:
  // then `result.media` says what the file itself is, which may be smaller
  // where Arroxy converted it.  Absent for what downloads no video and no
  // sound, as a list, subtitles alone or a change to a file already made.
  picked: opt(struct({ height: opt(Schema.Int), audioBitrate: opt(Schema.Int) })),
  // The bytes it downloads in all, what is here already included, from its
  // look-up until it ends: `result.size` then says what its files are, which
  // Arroxy may have put together or converted.  Only where its site gives the
  // exact size of everything it takes, never a guess or a part: absent
  // otherwise, as for a part of a video, while it asks a question, whose answer
  // may change it, and for a list.  The cover, and subtitles without a size,
  // tiny beside the rest, aren't counted.
  size: opt(Bytes),
  // Every choice resolved, the library type the planner picked included.
  resolved: ResolvedChoices,
  // The pin it reads every layer at, and the layers newer versions would
  // change it in (Use current versions); worked out on `get`.
  versions: opt(struct({ pin: Pin, older: arr(OlderLayer) })),
  // What every client shows for the download: its title once probed, else
  // the link or file path it was added from.
  name: SiteText,
  // Of a download the browser had begun (`AddFacts.tookOver`): whether the
  // browser may give its own up for it.  Absent while the core can't tell, and
  // where its site gives Arroxy another file or a page: the browser's goes on.
  tookOver: opt(
    enumOf("TookOver", {
      same_file: "Its link gives Arroxy a file of the browser's size and ending",
      has_part: "Arroxy has part of that file, of the size its site named as it came",
      whole: "Arroxy has all of that file, and it is there",
    }),
  ),
  // Once probed; while a restart or a reprobe probes again, from what the
  // library knows of its item, if it knows it.
  summary: opt(TaskSummary),
  offer: opt(Offer), // on `get` only
  picks: opt(arr(PartPick)), // on `get` only, once probed
  // Save as new, Update ‹profile› and Back to ‹profile›, each with its
  // change list; on `get` only.
  profileActions: opt(arr(Action)),
});

// ---- Adds and subscriptions.

// Each count with the ref of its entries.
export const Completeness = annotate(
  struct({
    complete: Schema.Boolean,
    kept: Tally,
    have: Tally,
    gone: Tally, // counted apart
    removedWithoutResult: Tally, // counted apart
    missing: Tally, // kept without a result, to list and ask why
    undecided: Tally, // listed by the walk, no decision yet: not in `kept`; the add isn't complete
    listing: Schema.Boolean, // its walk has a list with more to list: the add isn't complete
    notWalked: Tally, // the entries leading to a nested list its walk failed to list: the add isn't complete
  }),
  { identifier: "Completeness" },
);

// One check: the entries it found that its add hadn't decided, how many it
// kept, turned away by reason and left undecided, and how many of its kept
// entries' tasks ended as duplicates, each count with the ref of its entries.
export const Check = struct({
  walk: WalkKey,
  at: Instant,
  ended: opt(Instant),
  found: Tally,
  kept: Tally,
  turnedAway: arr(Group), // key {reason}
  undecided: Tally,
  duplicates: Tally,
});

export const SubscriptionStatus = struct({
  state: SubscriptionState,
  failure: opt(Failure), // when stopped
  start: Instant,
  every: Duration, // the effective interval
  adaptive: Schema.Boolean,
  nextCheck: opt(Instant),
  checks: arr(Check), // newest first
  // Each earlier value of an entry filter, stamped, as profiles keep versions.
  filterHistory: arr(
    struct({ at: Instant, layer: LayerCode, choice: FilterKey, value: nullOr(OwnJson) }),
  ),
});

// A paste's figures, on a look-up add: every count its pane, its bar row
// and its toasts show, so no client sums its rows (ARCHITECTURE.md, Adds
// and subscriptions, "A paste is one look-up add").  `links`: every link
// pasted, those not added included; `ticked`, `lookingUp`, `signIn`: of
// its links still looked up, those ticked, those whose look-up hasn't
// ended (one waiting for a sign-in left out) and those waiting for a
// sign-in; `notAdded`: how many links the add
// left out (a repeat, a link Arroxy doesn't download), and `notAddedInputs`:
// which ones, by their index in its `spec.inputs`, in order, so a client
// lists those, never the links it holds no row of.  `downloads`: what
// its Download starts, as that action's size says; `biggest`, the list that
// gives the most of them; `word`, what they are, for "videos and tracks".
// `lists`: per link that is a list, what Download takes of it (`takes`) of
// how many it has (`of`, when known), for its row's "20 of 24" or "All 312";
// `first`: those are exactly the list's first `takes.count` entries.  Absent,
// they may be any of its entries, as where a filter leaves some out or the
// person ticked others, or the core can't tell yet, so of `takes` a client
// says only the counts, never "the first".
// `keeps`: how many of each list its Download keeps at most, the same
// for every link: the load limit, or 1 for a search, unless a how many was
// set; absent when it keeps every entry, or its links keep different numbers.
export const PasteFigures = struct({
  links: Tallied,
  ticked: Tallied,
  lookingUp: Tallied,
  signIn: Tallied,
  notAdded: Tallied,
  notAddedInputs: arr(Tallied),
  downloads: Size,
  biggest: opt(struct({ task: TaskId, count: Tallied })),
  word: enumOf("PasteWord", {
    videos: "Videos",
    tracks: "Tracks",
    videos_and_tracks: "Videos and tracks",
    downloads: "Downloads of any other kind",
  }),
  lists: arr(struct({ task: TaskId, takes: Size, of: opt(Tallied), first: opt(Yes) })),
  keeps: opt(Tallied),
});

export const AddRecord = record("add", OwnText, AddOne, {
  spec: AddW.spec,
  // The `spec.choices` keys handed to another layer, as a task's `handed`.
  handed: opt(arr(Handed)),
  list: opt(ItemKey), // the list its one input names, once probed
  want: GroupWant,
  managedBy: opt(Owner),
  added: Stamp,
  facts: AddFacts,
  // Where its profile came from: `download`, picked for it by the add or an
  // edit of it, unless one site's or kind's line gives it to every one of
  // its links; else the line its one link came
  // by, else `yours`.  A link of several that came by a line of its own has it
  // on its task.
  profileFrom: ProfileFrom,
  // The add, or an edit of it, named its profile, which then stays whatever
  // its sites' and the device's profiles do; a client planning the add's
  // links sends `spec.profile` only then.
  profileNamed: opt(Yes),
  // The language it resolved (ARCHITECTURE.md, Adds and subscriptions, "An
  // add is one stored request"): what `soundTracks: auto` and subtitles'
  // `auto` take.
  language: opt(OwnText),
  // Each input whose download another task makes (ARCHITECTURE.md, Adds
  // and subscriptions, "An add is one stored request"), known from the
  // links as the add is made or from their probes once answered, by its
  // index in `spec.inputs`: `task` makes it, and `of` is that task's
  // input's index when the task is this add's.  `of` is missing
  // only from a repeat of another add's task: one whose link had stopped
  // working, which goes on with this input's, or one that a paste joining the
  // one still waiting recorded before a new paste replaced it.
  repeats: arr(struct({ input: Schema.Int, of: opt(Schema.Int), task: TaskId })),
  tasks: arr(Group), // by state
  listTask: opt(TaskOne),
  completeness: opt(Completeness), // on `get`
  // Back to ‹profile› for the choices this add's own layer sets, while a
  // task reading it can still change; on `get` only.
  profileActions: opt(arr(Action)),
  subscription: opt(SubscriptionStatus),
  paste: opt(PasteFigures), // on a look-up add with a link still looked up
});

// ---- The queue, which also carries the core's own record.

// A tool Arroxy runs, with its state, the version that runs now (absent
// while none does) and the newest listed when that isn't it, such as the one an
// update held for Resume waits to install.  For the user's own
// file, `version` is the one it says it is, absent when it told none, and
// there is no `newest`.
// One encoder Convert may run on this computer: the processor's for each
// codec, and each graphics card's FFmpeg has, with its trial's result
// (kept until FFmpeg or the computer changes, Test again or a failed
// conversion, and one cut off for its time until the core stops), which way its quality scale runs, and Arroxy's numbers for
// each word, which a row of the `encoders` setting replaces.
const EncoderRow = struct({
  encoder: EncoderId,
  codec: ConvertTarget,
  on: EncoderPlace,
  test: enumOf("EncoderTest", {
    passed: "Passed Arroxy's test",
    failed: "Failed Arroxy's test, so the processor converts",
    untested: "Not tested yet",
  }),
  higherIsBetter: opt(Yes), // a higher number is a better picture, as VideoToolbox's
  quality: struct({ higher: Schema.Finite, auto: Schema.Finite, smaller: Schema.Finite }),
  speed: opt(struct({ faster: OwnText, auto: OwnText, slower: OwnText })),
});

// `version` runs, and `newest` is the one the list names, when that isn't it:
// each this computer's own, as a person reads it, such as FFmpeg's "9.1", so
// the two may read the same where only the build is newer.  `setups` of the
// diagnostics record names the builds whole.
const ToolRow = struct({
  tool: OwnText,
  version: opt(OwnText),
  newest: opt(OwnText),
  state: enumOf("ToolState", toolStates),
  progress: opt(Progress),
  // The user's own file, run instead of the version Arroxy lists.
  path: opt(OwnText),
});

// A folder the core reaches at a path that isn't the folder's own on the
// computer, as Arroxy's Flatpak reaches one picked in the desktop's dialog:
// `/run/user/1000/doc/1f932f54/FAT` for `/media/ann/FAT`.  A client shows
// `at`, and any path under it, as `own` with the same rest; what it opens
// or sends back keeps the path as the core gave it.  `own` is where the
// folder was when it was picked, so it is no proof that it is still there,
// or that the core can write to that path.
export const PickedFolder = struct({ at: Path, own: Path });

// Work on one text of a file (core, texts/): a file has one for its
// transcript and one for each language it is translated into.
export const TextWork = struct({
  does: TextDoes,
  to: opt(OwnText), // a translation's language
  // Whom a translation was asked of, never `main`, and for an AI its name then; absent where that is nobody.
  by: opt(Translator),
  byName: opt(SiteText),
  byCosts: opt(Yes), // whether the person was told that it can cost money
  state: TextState,
  since: Instant,
  done: opt(Schema.Finite), // while `writing`, the share done, 0 to 1
  // `asking_site`: what the asking waits for, if anything, as `transcriptGetting`'s.
  wait: opt(Wait),
  // `language_needed`: Arroxy's guess from the sound, always shown as one.
  guess: opt(OwnText),
  why: opt(TextUnwritten), // `unwritten`
  failure: opt(TextReason),
  ai: opt(AiTrouble),
  // The language spoken, once it is known or a person said it; of `no_model`, the one none knows.
  language: opt(OwnText),
});

const TextsDone = { asked: Schema.Int, done: Schema.Int };
/** How the making of texts goes, all of it on the queue or that of a set of things alone (below, `makingText`). */
export const MakingTexts = annotate(
  struct({
    together: struct({ ...TextsDone, translations: opt(struct(TextsDone)) }),
    now: opt(struct({ of: TextOwner, title: SiteText, work: TextWork })),
    held: opt(Yes),
    paused: opt(Tally), // those that wait for Resume
    languageNeeded: opt(Tally),
    unwritten: opt(Tally),
  }),
  { identifier: "MakingTexts" },
);

// The queue and the core's own state.  Its `revision` is the queue's: it
// moves with the queue's want and what its tasks' writes change, never
// with the core's own notices, which stand and lift as a hold does; a
// client reads those from each record a watch sends, not by revision.
export const QueueRecord = record("queue", OwnText, QueueOne, {
  want: GroupWant,
  daemon: struct({
    app: OwnText,
    contract: Schema.Int,
    startId: OwnText,
    state: DaemonState,
  }),
  thisDevice: DeviceId,
  tasks: arr(Group), // by state: counts, never one event per step
  // The tasks that need a person (each one's `needsPerson`), with the ref
  // that lists them.  The core's own notices that need a person are this
  // record's `notices` with `needsPerson`.
  needsPerson: Tally,
  // Each section's tasks counted, every section in Downloads' display
  // order (`TaskSection`'s), keyed `{section}`, with the ref that lists it
  // (ARCHITECTURE.md, Waits, "The core puts each task in one section").
  // Its Needs you is `needsPerson.count`, tasks only, never `needsYou`.
  sections: arr(Group),
  // Needs you: the tasks that need a person plus the core's own notices
  // that do (ARCHITECTURE.md, Waits, "A task needs a person").
  needsYou: Tallied,
  // The tray's and the taskbar's one figure: bytes downloaded over every
  // task added since the queue was last idle, or since none of its
  // unfinished tasks went on, each paused or waiting on a person, finished
  // ones counting as done and cancelled or failed ones left out, a paused
  // one with the bytes it has.  Its `eta`, while a download runs, is the bytes left over the
  // speed, absent beside `unsized`.  Its `share` stops at 0.99 while a pass, such as a merge or a
  // conversion, is still to run, so it never reads finished before them.
  // Absent while idle, and while every unended download is left out of it
  // (progress.ts); `done` and `total` absent while it is unknown, which a
  // client shows as indeterminate.
  progress: opt(Progress),
  // How many downloads `progress` leaves out because their size isn't known
  // while they wait, on a person or on a hold that may last, which a
  // client says after the figure; present only beside a figure with its
  // `total`, and absent when it leaves none out.
  unsized: opt(Tallied),
  // Why nothing in the queue goes on, while none of its unfinished
  // downloads does: `paused` when each is paused, by its own button, its
  // add's or Pause downloads, `you` when each waits and some need a person.
  // Absent while one goes on, or none is unfinished.  `progress`'s batch ends
  // by the same rule, so a client that says Paused beside it says it of the
  // downloads it counts.
  waiting: opt(enumOf("QueueWaiting", { paused: "All paused", you: "Waiting for you" })),
  // Each section's held and failed tasks counted by trouble, keyed
  // `{section, trouble}`, with when the soonest lifts, the reason all of them
  // share (`why`) and the ref that lists them, so hundreds held by one site's cooldown read as one line:
  // sections in `sections`' order, the larger count first within one.
  troubles: arr(Group),
  tools: arr(ToolRow),
  // Convert's encoders on this computer, the processor's first; each row's
  // Test again and Restore are this record's actions naming its encoder.
  encoders: opt(arr(EncoderRow)),
  // The folders the core reaches at another path than their own, one row for
  // each path it may give one by.  Absent when there are none, and where the
  // desktop is too old to say.
  picked: opt(arr(PickedFolder)),
  update: opt(
    struct({
      version: OwnText,
      // Its release's page.  Absent from a core that doesn't say.
      page: opt(OwnText),
      how: coded("UpdateHowCode", updateHow, UpdateHowCode),
      // Where Install's download stands (see docs/adr/0011-every-request-on-the-users-route.md): its progress while it
      // runs, and its hold while the route is down.
      state: enumOf("UpdateState", updateStates),
      progress: opt(Progress),
      hold: opt(Hold),
    }),
  ),
  // This is Windows' portable version, which never updates itself: of a
  // newer release it offers the installed version, which does, or the new
  // file (`switch_to_installed`, `download_new_file`).  Present whether or
  // not one is out, so a client can always say so.
  portable: opt(Yes),
  // What the core's latest finished look at its update feeds found while
  // `update` offers nothing: `current`, a feed answered with nothing newer
  // for this computer; `unanswered`, none answered, as on a network that
  // blocks them, so no client can say this is the newest version.  The
  // core looks again about every hour, at once when the route changes and
  // when a person asks (action `look_for_update`); while the route is held,
  // the last look's answer stands.  Absent before the first look ends, and
  // for an install that reads no feed, such as a checkout's or a server's.
  updateCheck: opt(
    enumOf("UpdateCheck", {
      current: "Up to date",
      unanswered: "No update feed answered",
    }),
  ),
  // When that look ended, whatever it found, an update that `update` offers
  // included: `updateCheck` says how things stood then.  Absent as that is,
  // and from a core that doesn't say.
  updateLookedAt: opt(Instant),
  // Done for now (ARCHITECTURE.md, Waits, "Sleep when done"): nothing goes
  // on, and nothing Arroxy starts by itself is due within the hour.  Absent:
  // not done, or a core older than Sleep when done.  Told when the queue
  // changes or while Sleep when done is on; else time alone may have ended
  // it since this record was read.
  doneForNow: opt(Yes),
  // Sleep when done, while on (QueueW's `whenDone`), or why it isn't
  // offered.
  whenDone: opt(WhenDone),
  whenDoneUnavailable: opt(SleepUnavailable),
  // While it is on, one of these: what still goes on, with how many
  // downloads where it is downloads or their start time; or, once the queue
  // is done for now, when the app puts the computer to sleep, which clients
  // count down to.
  sleepWaitsFor: opt(struct({ what: SleepWaitsFor, count: opt(Schema.Int) })),
  sleepAt: opt(Instant),
  // The app on the core's computer holds off idle sleep (never the display
  // or a closed lid): a start time waits, a video plays in Arroxy, or Sleep
  // when done is on and the queue isn't done for now.
  keepAwake: opt(Yes),
  // The text being got for finished downloads, such as transcripts
  // (`get_transcript`): how many go on, since when the first of them, and
  // `wait`, what the first in line waits for while none runs.  They are no
  // downloads, so no other count, figure or section here has them, but they
  // take slots and sites' limits as downloads do, so a client shows this beside
  // the downloads: else nothing says where a slot went.  `stop_text` ends them
  // all.  Named for the text, not for transcripts, as other text got for
  // finished downloads counts here too, but none that `makingText` asked for,
  // which counts them itself.  Absent while none goes on.
  // `together`: of those asked for at once, how many there were and how many
  // have ended.  `paused`: the queue's pause holds all that is left of them,
  // and nothing else goes on.
  gettingText: opt(
    struct({
      count: Schema.Int,
      together: opt(struct({ asked: Schema.Int, done: Schema.Int })),
      since: Instant,
      wait: opt(Wait),
      paused: opt(Yes),
      of: ResultMany,
    }),
  ),
  // The texts Arroxy makes and translates, in a line of their own beside
  // downloads: they take no download's slot, and Pause downloads stops none but
  // those that still have to ask a site.  It tells of one round, which begins
  // as a text is asked for while none was left but what waits for a language,
  // and ends as none is.
  // `together`: how many it has and how many have ended, those a person stopped
  // in neither; one left from an older round counts once its language is said.
  // `translations`: how many of those are translations, absent for none.
  // `now`: the one being made.
  // `held`: something is left, and all of it waits for a person, to say a
  // language or to resume downloads.  `unwritten`: those that ended without
  // their text, any a person stopped aside, which stay counted after the round
  // until the next begins or a person dismisses them.  Each count is of things,
  // with the ref that lists them.  Absent when there is nothing of this to tell.
  // `find`'s first page of what lists hold tells the same of that alone.
  makingText: opt(MakingTexts),
  // The features used on the core's computer, which the page that lists what
  // Arroxy can do ticks: told to a person's own client alone, and sent nowhere.
  usedFeatures: opt(arr(Feature)),
  // What a `stop` would cost now, which Quit shows first: checks that stop
  // until Arroxy runs again, live recordings that get a gap, ….
  ifStopped: arr(coded("IfStoppedCode", ifStopped, IfStoppedCode, { onUpdate: Schema.Boolean })),
});
/**
 * What of the queue's record the core tells only once it has found where each
 * download stands, which takes seconds for thousands after a start.  A read cut
 * to other fields is answered at once; a paused queue's Resume then may come
 * without its `reach`, and Retry may not come at all, nor the day's tip among its
 * notices, which gives way to what the counts say.
 */
export const queueCounted: ReadonlyArray<string> = [
  "message",
  "needsPerson",
  "sections",
  "needsYou",
  "progress",
  "unsized",
  "waiting",
  "troubles",
  "ifStopped",
];

// ---- The library.

export const EntryRecord = record("entry", SiteText, EntryOne, {
  list: ItemKey,
  numbers: EntryNumbers,
  leadsTo: ItemKey,
  isList: Schema.Boolean,
  catalog: opt(Catalog),
  reached: Schema.Boolean,
  decisions: arr(struct({ add: AddKey, decision: Decision })),
  gone: Schema.Boolean,
  // An entry no check has recorded: the filters the add's downloader applied
  // at the site, which may have left it unlisted, and when the next check runs.
  notReached: opt(struct({ filtersAtSite: arr(FilterKey), nextCheck: opt(Instant) })),
});

// One entry as its walk listed it for a which-entries question (ARCHITECTURE.md,
// Questions), while the question lists it: `position`, its place in the
// listing, which changes as the list does; what its listing or its entry
// probe told of it; `result`, what the library holds of its item for the
// kind the task makes, absent on a list entry; `had`, that result is one
// the add's duplicates choice skips, a prediction until its task begins,
// and while its file is there `actions` are a finished download's, Open and
// Show in folder, whose path says where;
// `out`, why the add's filters, as they stand now, would leave it out, so
// a client shows it unticked with why: an answer that keeps it anyway
// screens it under the choices it gives it (its own profile, else the
// add's), where the filters win over the pick; `unsaid`, the filters that can't judge
// it, since neither its list nor its own page says what they read, so they
// keep it (a language or a size is told only once it is looked up); `preselected`,
// the answer's preselection keeps it, within the list's how many, so a
// client ticks it until the person picks (once the draft gives entries
// profiles, `Screened.preselected` says it instead).  Its revision is its
// task's, which stays put while a probe fills the entry in: `watch` sends
// each change.  Its thumbnail is `get` on the `thumbnail` ref of `leadsTo`.
export const ListedRecord = record("listed", SiteText, ListedOne, {
  list: ItemKey,
  numbers: EntryNumbers,
  position: Count,
  leadsTo: ItemKey,
  isList: Schema.Boolean,
  title: opt(SiteText),
  catalog: opt(Catalog),
  // Who made it, as `TaskSummary.by` names an item's maker: from `catalog`,
  // left out where its uploader only repeats its title.
  by: opt(SiteText),
  duration: opt(Offset), // milliseconds
  probing: Schema.Boolean, // its entry probe is filling it in
  result: opt(ResultState),
  had: opt(Yes),
  out: opt(coded("TurnedAwayCode", turnedAway, TurnedAwayCode)),
  unsaid: opt(arr(ChoiceKey)),
  preselected: opt(Yes),
  // In a paste, another ticked link of it, `input` (its index), that leads
  // to this entry's item alone: the entry isn't preselected, so the item
  // is made once, and goes back to being preselected once that link is
  // unticked.  Kept anyway by an answer (named, or left in by an all-but
  // on the page), the duplicates choice decides.
  pastedAs: opt(struct({ input: Schema.Int })),
});

// The quality a delivered file holds, read from the file itself, never
// from what the fetch asked for.
export const Arrived = struct({
  width: opt(Schema.Int),
  height: opt(Schema.Int),
  frameRate: opt(Schema.Finite),
  hdr: opt(Schema.Boolean),
  videoCodec: opt(VideoCodec),
  audioCodec: opt(AudioCodec),
  bitrate: opt(Schema.Int),
  audioBitrate: opt(Schema.Int),
  channels: opt(Schema.Int),
  languages: opt(arr(SiteText)),
  duration: opt(Schema.Finite),
});

// One transcript a result or a found file has.  `current` is the one search
// and passages read.  First comes speech the person asked for (`byYou`), then
// one in the language spoken before one that isn't; within that, the uploader's
// captions or a file's own subtitles, then other speech, then the site's
// automatic captions.  A translation is current only where nothing else is left.
// `inSpokenLanguage`: its downloader said its track is in the language the
// item is spoken in; false when it was the item's one track and no one
// said.  `duration`, in milliseconds, runs to its last line's end, on the
// item's own clock, which its file's is not once it is cut.
// `of`: of a translation, the transcript it was made from, whose lines and
// times it has; absent once that one is gone or replaced.  `byYou`: heard in
// the sound because the person asked for that, so it is shown before any
// other.  `untranslated`: of a translation, how many lines that say something
// have none, each marked where it stands; asked for again, those alone are done.
// `earlier`: a translation of a text that is gone or no longer the current
// one, whose lines stand under no text now, so it reads alone: asking for its
// language leaves it, and only `again` puts one of the current text in its place.
// `madeWith`: the model, or the service and its model, that made it, by
// the name it had then.
export const Transcript = struct({
  source: TranscriptSource,
  language: opt(SiteText),
  of: opt(WhichTranscript),
  byYou: opt(Yes),
  madeWith: opt(SiteText),
  untranslated: opt(Schema.Int),
  earlier: opt(Yes),
  inSpokenLanguage: Schema.Boolean,
  made: Instant,
  current: Schema.Boolean,
  duration: Offset,
});

// Where a text found something: `from` and `to` count UTF-16 code units
// in `text`, `to` not included.
const Marked = struct({ from: Tallied, to: Tallied });
// A moment a transcript says what a search asked: from its first line's
// start to its last line's end, in milliseconds, with the words around it.
export const Hit = struct({
  at: Offset,
  end: Offset,
  text: SiteText,
  matches: arr(Marked),
});
// How many moments a result's transcript says the words in, and
// the first few in time order, those a few seconds apart told as one: the
// core chooses them, so every client shows the same.  `transcript`: the one
// that says them, where the current one doesn't.
export const Hits = struct({
  count: Tallied,
  top: arr(Hit),
  transcript: opt(WhichTranscript),
});

export const ItemRecord = record("item", SiteText, ItemOne, {
  link: SiteText,
  catalog: Catalog,
  gone: Schema.Boolean,
  // When the person followed it (Follow channel); absent when they don't.
  followingSince: opt(Instant),
  // When the newest video its feed kept was put up, as far as the site's
  // words tell: given where the followed are listed, so Following's rail
  // can show the channel with the newest upload first.
  newestUpload: opt(Instant),
  results: arr(struct({ kind: Kind, state: ResultState, results: arr(ResultOne) })),
  // Its results that hold only a part of it, as a clip does, newest first,
  // those removed aside: files to open, though it isn't had by them.
  parts: opt(arr(struct({ kind: Kind, state: ResultState, result: ResultOne }))),
  // Its files in the person's own folders, as each folder's last sync left
  // them: Arroxy only reads them.
  found: opt(
    arr(
      struct({
        ref: FoundFileOne,
        // One at least: the folder of theirs it is in, and when the person
        // opened it by itself.
        folder: opt(OwnFolderId),
        opened: opt(Instant),
        path: SitePath,
        kind: Kind,
        size: Bytes,
        state: ResultState,
        readable: Schema.Boolean, // whether FFmpeg could read it
        arrived: Arrived,
        // Its own subtitles: `beside`, a file next to it; else a stream of its.
        subtitles: arr(struct({ beside: opt(Yes), language: opt(SiteText), forced: opt(Yes) })),
        // What they say, on the file's own clock; absent until they were read, and for none.
        transcripts: opt(arr(Transcript)),
        actions: arr(Action), // Open, Open with… and Show in folder, while it is there
      }),
    ),
  ),
  // The documents that lie beside it in a course made of a folder of the person's
  // own, such as PDFs, by their names as its folder's last sync saw them: a
  // lesson's own; of a section and of the course, those that are no lesson's.  A
  // `get` and a watch of the item alone have it, and any other read only where its
  // `fields` name it, since it takes a look at the whole folder for each.
  beside: opt(
    struct({
      count: Schema.Int, // how many there are, of which `files` names the first
      files: arr(
        struct({
          ref: BesideFileOne,
          name: SiteText,
          path: SitePath,
          size: Bytes,
          shows: opt(Yes), // Arroxy can show it itself (writes.ts, `BesideFileW.show`)
          // Show in folder, and before it Open and Open with… for a kind this computer's
          // opener takes; none while its drive is away.
          actions: arr(Action),
        }),
      ),
    }),
  ),
  // The person's notes on it, read from the one note Arroxy keeps for it in their
  // folder (writes.ts, `saveNote`), with what they changed there themselves; absent
  // while there is no such note.  Only a `get` has it, and only where its `fields`
  // leave it in, since it reads their folder; an AI agent's only where they name it,
  // as they are the person's own words.  Nothing tells of a change of it.
  notes: opt(
    struct({
      path: SitePath,
      // By their moment, the first 500: each what the person wrote at it, or, `said`,
      // a line of its transcript they saved.
      all: arr(
        struct({
          at: Offset,
          text: SiteText,
          said: opt(Yes),
          // A picture was saved with it, which a `get` of the thumbnail with this `at` reads.
          picture: opt(Yes),
        }),
      ),
      actions: arr(Action), // opens it
    }),
  ),
  // The work on the texts of its files, a result's own (`ResultRecord`,
  // `makingText`) and that of a file of the person's own: each with whose it is.
  makingText: opt(arr(struct({ of: TextOwner, work: TextWork }))),
  // On a `find` whose `where.text` is looked for beyond names (`textIn`): which
  // of its files say it, each a result or one in the person's own folders, the
  // one that says it most often first, a clip after a whole that says it as
  // often, and where; or, `described`, the words around the first place its site's
  // description says it.
  said: opt(
    arr(
      struct({
        result: opt(ResultOne),
        found: opt(FoundFileOne),
        hits: opt(Hits),
        described: opt(struct({ text: SiteText, matches: arr(Marked) })),
      }),
    ),
  ),
  // On a `find` of things with a transcript (`where.transcript`), or whose text
  // the person opened (`where.read`), that looks for
  // no text: the first words of what it says, enough to know it by.
  begins: opt(SiteText),
  // On a `find` of things whose text the person opened (`where.read`): the file
  // whose text that was last, and when; where its player was left, absent once it
  // was played to its end; and how long it plays.
  read: opt(struct({ of: TextOwner, at: Instant, leftAt: opt(Offset), length: opt(Offset) })),
  // Of a single thing the person played: when they last did, and where its
  // player was left, absent once it was played to its end.  `done`: it was played
  // to its end, or said to be, which playing it again changes nothing of.
  played: opt(struct({ at: Instant, leftAt: opt(Offset), done: opt(Yes) })),
  // Of a list: how many of the videos and songs it holds, those of the lists in
  // it included and taken out ones aside, were played to their end, of how many
  // it has a file of, and how long those not played to their end still go on, one
  // left midway by what is left of it.  Absent for a list with none, and while
  // nothing of it was played.  A place moves no record, as with `played`.
  progress: opt(struct({ played: Schema.Int, of: Schema.Int, left: Offset })),
  // On a `find` of what to go on with (`where.goOn`): the list it goes on in,
  // which its `number` is of; absent for a thing played by itself.  `whole`: the
  // show or course that list is a season or section of, where it is one.
  // `first`, of a list asked for alone: nothing of it was left to go on with, as
  // none of it was played, or all was, so this is its first part that plays.
  goOn: opt(struct({ list: opt(ItemKey), whole: opt(ItemKey), first: opt(Yes) })),
  // Of one the Library shows: one of its files, or of those of all it holds,
  // taken out things aside, has a transcript, a translation aside.
  hasTranscript: opt(Yes),
  // On a `find` of what one list holds (`where.list`): its number in that list
  // itself, which one of a nested list's has none in.
  number: opt(Schema.Int),
  // How the Library shows it; absent while it has no files, its own or, for
  // a list, of what it holds.
  library: opt(
    struct({
      shown: Shown,
      chip: Chip,
      newest: Instant, // when its newest file was made
      // A list's: how many things it holds that have files as it keeps them,
      // a list of songs their sound, and aren't taken out, those of the lists
      // it holds included and lists not counted; then those the person took
      // out, and those whose files they removed.
      things: Schema.Int,
      takenOut: opt(Schema.Int),
      removed: opt(Schema.Int),
      // When the person took it out itself.
      takenOutSince: opt(Instant),
      // A list's, besides `things`: how many things it kept that never had
      // such a file, those of the lists it holds included.  `get_missing` gets
      // those `missing`; those `coming` have a download under way or
      // queued, and those `gone` left their site first.
      missing: opt(Schema.Int),
      coming: opt(Schema.Int),
      gone: opt(Schema.Int),
      // Of its files, and those of all it holds, taken out things aside: how
      // much they take together, how long they play, how many of its things
      // (itself alone, when no list) are not found, and how many wait for a
      // drive that isn't connected, with the name of one such drive.
      size: opt(Bytes),
      length: opt(Offset),
      notFound: opt(Schema.Int),
      offline: opt(Schema.Int),
      drive: opt(SiteText),
    }),
  ),
  tasks: arr(TaskOne), // unended
  list: opt(
    struct({
      entries: Tally,
      nested: arr(ItemKey),
      newestFirst: Schema.Boolean,
      group: opt(ListGroup), // absent from a core older than it
      libraryType: opt(LibraryType), // first delivered under
      // Per kind its adds kept; one without a kind for a list that has
      // undecided entries, more to list or a nested list not walked and has kept none yet.
      completeness: arr(struct({ kind: opt(Kind), of: CoreRef, completeness: Completeness })),
      // The list's own folder, where its own files and its entries go, one
      // per library type and folder choice it was placed under, oldest
      // first: as Library keeps it, its names rendered once and kept.
      folders: arr(struct({ libraryType: LibraryType, folder: SitePath })),
    }),
  ),
});

// ---- Transcripts (core, transcripts.ts): what an item says, as text with
// when each line was said, kept by the library.

// Why a result has no transcript: an outcome, never an error, which
// making a transcript again asks the site about anew.
export const TranscriptMissing = enumOf("TranscriptMissing", {
  no_captions: "The site has no captions for this item",
  no_spoken_captions: "No captions in the language it's spoken in",
  captions_not_sent: "The site didn't send its captions; try again later",
  no_language: "None in `languages`, which were asked for",
  too_large: "The captions are too large to read",
  failed: "They couldn't be got, as `failure` says",
  had: "It has all that was asked for already",
  not_inside: "They couldn't be put inside its file, as `failure` says",
});
// How a song's lyrics were last looked up: at its own site, where that serves
// them, else at lrclib.net by its title, artist and length.
export const LyricsState = enumOf("LyricsState", {
  timed: "Lyrics timed line by line",
  plain: "Lyrics without times",
  instrumental: "Instrumental: it has no lyrics",
  none: "lrclib.net has no lyrics for this song",
  unreachable: "Couldn't get the lyrics",
  refused: "Arroxy doesn't get lyrics from lrclib.net now",
  unasked: "Not looked up: its title, artist or length is missing, or it's longer than an hour",
});
export const LyricsSource = enumOf("LyricsSource", {
  lrclib: "lrclib.net",
  site: "The song's own site",
});

export const ResultRecord = record("result", SiteText, ResultOne, {
  item: ItemKey,
  kind: opt(Kind), // absent until it holds a main output
  sort: opt(FileSort), // as its task's summary has it; absent on one made before it was kept
  parts: arr(PartId),
  partCopy: Schema.Boolean, // a section or some files: never had
  libraryType: LibraryType,
  state: ResultState,
  gone: Schema.Boolean,
  files: arr(
    struct({
      output: OutputCode,
      path: SitePath,
      volume: OwnText,
      size: Bytes,
      hash: OwnText,
      // As the core last checked it: Library checks a file at the start, when
      // its drive mounts, before every act on it, and at a read of its
      // record once its last check is a minute old, so a file changed
      // meanwhile shows at the next of those.
      state: ResultState,
      arrived: opt(Arrived), // read from the file once delivered
      seen: opt(Instant), // last seen at its path, to within an hour; absent: never checked
      notFoundSince: opt(Instant), // missing from its path since; absent: not missing
      // While offline, the drive it waits for, by the name a person knows it
      // by (core's host.ts, `driveName`), such as `Media` for
      // `/Volumes/Media`; absent while it isn't offline, or the core has no
      // name for its drive.
      drive: opt(OwnText),
      relocated: opt(Instant), // when Arroxy relocated it to this path; absent: never moved
      // Relocated by Arroxy's key in it, by the user's pick, or by its file
      // ID with another hash: rework and Remove treat it as changed since
      // Arroxy made it, as they do a file whose size or modified time moved.
      changed: opt(Yes),
    }),
  ),
  formats: arr(struct({ output: OutputCode, formats: arr(Format) })), // each with its properties
  // The item's chapters as delivered, in ms of the media file's own time:
  // shifted and trimmed by any cut, each with its end, in the offer's
  // shape, which Trim offers as parts.  Absent for an item with none and
  // for a result delivered before they were kept.
  chapters: opt(arr(struct({ title: opt(SiteText), start: Offset, end: Offset }))),
  // A song's look-up for its lyrics, whose words are `get` on the `lyrics` ref
  // of this result; absent for one never looked up, or whose lyrics the person
  // removed.
  lyrics: opt(struct({ state: LyricsState, source: LyricsSource, at: Instant })),
  fetched: opt(struct({ engine: OwnText, identity: Identity })), // absent: a file on disk needing no pass
  leftOut: arr(PartId),
  made: Instant,
  task: opt(TaskOne),
  // The results an action made this from and the choices it set; absent for
  // one a link's download made.  A list of results, so that merging several
  // needs no new field.
  from: opt(struct({ results: arr(ResultOne), set: PlainLayer })),
  // The languages of the subtitles inside its media file; absent for none.
  subtitlesInside: opt(arr(SiteText)),
  // Always sent, empty for none: a client of 1.3.0 fails to read a result without it.
  transcripts: opt(arr(Transcript)),
  // What asking for its transcript or subtitles last came to, when that
  // brought none, or not in each language asked, and when; absent where all of
  // it came, and as it was where the person stopped it.  `languages`: those the
  // site has none in, for `no_language`, or beside another reason.  `failure`:
  // what stopped it, for `failed` and `not_inside`.  `notSent`: the languages
  // that didn't come though the site has them, beside any reason.
  transcriptChecked: opt(
    struct({
      reason: TranscriptMissing,
      at: Instant,
      languages: opt(arr(SiteText)),
      notSent: opt(arr(SiteText)),
      failure: opt(TextReason),
    }),
  ),
  // They are being got (`get_transcript`, `get_subtitles`), since when, and
  // what that waits for, if anything; `stop_text` ends it.
  transcriptGetting: opt(struct({ since: Instant, wait: opt(Wait) })),
  // What Arroxy makes of its text now, and what ended without one until it is
  // asked for again or got another way; absent for neither.  While it asks the
  // site, `transcriptGetting` stands too: a client shows this one of the two.
  makingText: opt(arr(TextWork)),
  // On a `find` whose `where.text` a transcript of it says.
  hits: opt(Hits),
  // On a `find` whose `where.text` its site's description of it says: the
  // words around the first place, marked.
  described: opt(struct({ text: SiteText, matches: arr(Marked) })),
  // What its site says of it, whole, on a `get` alone; absent for one with
  // none, or downloaded before it was kept.
  description: opt(SiteText),
});

// A paragraph of a result's current transcript: from its first line's
// start to its last line's end, in milliseconds, broken where the speaker
// pauses.  `matches`, on a `find` whose `where.text`
// it says, marks the words in `text`.  Its revision changes when the
// transcript it was read from is replaced.
export const PassageRecord = record("passage", SiteText, PassageOne, {
  result: ResultOne,
  // Of a file in a folder of the person's own, whose id `result` holds: no result has it.
  found: opt(FoundFileOne),
  at: Offset,
  end: Offset,
  text: SiteText,
  matches: opt(arr(Marked)),
  // On a `find` whose `where.lines` asks: its lines in order, by their times
  // on the file's clock.  `words`: when each is said, where that is known, by
  // where it stands in `text`.  `under`: its translation; absent for a line
  // that has none, which a client marks and never fills with the original.
  lines: opt(
    arr(
      struct({
        at: Offset,
        end: Offset,
        text: SiteText,
        words: opt(arr(struct({ at: Offset, end: Offset, from: Tallied, to: Tallied }))),
        under: opt(SiteText),
      }),
    ),
  ),
});

// ---- What the user keeps between tasks.

// A layer's latest version: its place in the one sequence, and when it was made.
export const Version = annotate(struct({ seq: Pin, at: Instant }), { identifier: "Version" });

export const ProfileRecord = record("profile", OwnText, ProfileOne, {
  spec: ProfileW.spec,
  managedBy: opt(Owner),
  state: ProfileState,
  builtIn: opt(BuiltInCode), // absent: the user's own
  modified: Schema.Boolean, // a built-in the user changed, which Reset undoes
  // The icon it shows: the user's (`spec.icon`), else its built-in's own.
  // Read-only, so configuration as code never exports a built-in's icon as
  // the user's.
  icon: opt(IconCode),
  layer: ProfileResolved, // what it sets or gives way (`inherit`), each with its source
  // Its place in the one global order: a key the core keeps, compared as a
  // string; a `place` intent moves it.
  order: OwnText,
  // The group it is in now: `spec.group` where it names one, else the
  // group it starts in.
  group: ProfileGroupId,
  version: Version,
  followers: struct({ adds: Tally, devices: Tally }), // devices whose active profile it is
});

// A named group of profiles (settings.ts, "Profile groups"); which
// profiles it holds is theirs to say (`ProfileWhere.group`).  A group has
// a revision and no version: nothing a task reads lives in it.
export const ProfileGroupRecord = record("profile_group", OwnText, ProfileGroupOne, {
  spec: ProfileGroupW.spec,
  managedBy: opt(Owner),
  starting: opt(StartingGroupCode), // absent: the user's own
  // Its place in the groups' one order: a key the core keeps, compared as
  // a string; a `place` intent moves it.
  order: OwnText,
});

// The rows of a defaults record's `spec.choices` that the profile of the
// session's device sets too, so its downloads never read these defaults'
// value for them; `value` is the profile's.  Absent where none is.
const Overridden = opt(arr(struct({ choice: ChoiceKey, profile: ProfileKey, value: OwnJson })));
// Every profile shown that sets one of the rows, the session's device's own
// included, so a client can say which profiles these defaults don't reach.
// In no order; absent where none does.
const SetBy = opt(arr(struct({ choice: ChoiceKey, profile: ProfileKey, value: OwnJson })));
export const DefaultsRecord = record("defaults", OwnText, DefaultsGlobal, {
  spec: DefaultsW.spec,
  managedBy: opt(Owner),
  version: Version,
  overridden: Overridden,
  setBy: SetBy,
});
export const TypeDefaultsRecord = record("defaults", OwnText, DefaultsTyped, {
  spec: TypeDefaultsW.spec,
  managedBy: opt(Owner),
  version: Version,
  overridden: Overridden,
  setBy: SetBy,
});

// Why the app can't apply a setting on this computer, which the core
// works out as the app does: Start at login's, and the app menu's.
const SettingUnsupported = enumOf("SettingUnsupported", {
  checkout: "Arroxy runs from its source code here, which no login can start",
  not_moved: "Move Arroxy to Applications and open it from there, so a login can start it",
  sandboxed: "In a Flatpak or a Snap, Arroxy can't add itself to what starts at login",
  data_folder:
    "This Arroxy keeps its data in another folder, which a login doesn't open: open Arroxy with its usual data folder to start it at login",
  not_appimage: "Arroxy adds itself to the app menu only when it runs as an AppImage",
  other_data_folder:
    "This Arroxy keeps its data in another folder: open Arroxy with its usual data folder to change its place in the app menu",
  browsers_checkout: "Arroxy runs from its source code here, which no browser can find",
  browsers_no_app: "Arroxy runs here without its app, which is what browsers look for",
  browsers_not_moved: "Move Arroxy to Applications and open it from there, so browsers can find it",
  browsers_data_folder:
    "This Arroxy keeps its data in another folder: open Arroxy with its usual data folder, which browsers use",
});

/** The browsers Arroxy's extension is made for, by the names their makers give. */
export const ExtensionBrowser = enumOf("ExtensionBrowser", {
  firefox: "Firefox",
  librewolf: "LibreWolf",
  waterfox: "Waterfox",
  floorp: "Floorp",
  zen: "Zen",
  chrome: "Chrome",
  chromium: "Chromium",
  edge: "Microsoft Edge",
  brave: "Brave",
  vivaldi: "Vivaldi",
  opera: "Opera",
});
// Whether the extension can reach Arroxy from a browser, by how the two were
// installed.
const BrowserReach = enumOf("BrowserReach", {
  yes: "It can use Arroxy's extension",
  asks: "Your system may ask whether this browser can open Arroxy: say yes, or the extension can't reach it",
  sandboxed:
    "Installed as a Flatpak or a Snap, this browser lets no extension reach other apps, so Arroxy's can't work in it",
  unshared: "It can't reach Arroxy until you share its folder with Arroxy's Flatpak",
  coming: "Arroxy's extension hasn't come to this browser yet",
});
const BrowserSandbox = enumOf("BrowserSandbox", { flatpak: "Flatpak", snap: "Snap" });
// What holds for every browser, by how Arroxy itself was installed.
const ExtensionLimit = enumOf("ExtensionLimit", {
  while_open: "With the portable Arroxy, the extension works only while Arroxy is open",
  from_flatpak:
    "As a Flatpak, Arroxy can't see your browsers, and none can reach it until you share that browser's folder with Arroxy and restart Arroxy. Know what sharing means: a program inside Arroxy's sandbox could then make that browser run something outside the sandbox",
});
/**
 * Arroxy's browser extension on this computer, whatever the setting says now:
 * a client first says why no browser can reach Arroxy (`unsupported`, or the
 * setting off).
 */
const ExtensionHere = struct({
  // The browsers of `ExtensionBrowser` that have run here, one for each way
  // it is installed; none, where Arroxy knows none of those here.
  browsers: arr(
    struct({
      browser: ExtensionBrowser,
      reach: BrowserReach,
      sandbox: opt(BrowserSandbox), // how it was installed, where that is a sandbox
      unsure: opt(Yes), // Arroxy can't see whether this one is here
      // Where it is added from, to be opened in that browser; absent where it
      // can't work or hasn't come yet, or this browser's store doesn't have it yet.
      page: opt(OwnText),
      // That page is another store's than the browser's own, which the browser
      // asks the person to allow once.
      otherStore: opt(Yes),
      // `unshared`'s: the folders to add to Flatseal's Other files, and the
      // command that shares them; either holds once Arroxy is restarted.
      share: opt(struct({ files: arr(OwnText), command: OwnText })),
    }),
  ),
  limit: opt(ExtensionLimit),
  // A browser here can be given the extension now and would find Arroxy: what
  // a client goes by to point a person who didn't ask at it.
  canAdd: opt(Yes),
});

// `browser_extension`'s record alone: read with the record, so a browser
// installed since shows at the next read; absent while no store has the
// extension.  On that one record, since a part every setting's had would be
// served once for each.
const extensionField = { extension: opt(ExtensionHere) };

// What a setting left unset means where no shipped value says it, as the
// core acts on it, so every client words it alike.
const UnsetMeaning = enumOf("UnsetMeaning", {
  no_limit: "No limit",
  automatic: "Automatic",
  arroxys: "Arroxy's own",
  shared: "Shared key",
  arroxys_language: "The language Arroxy is shown in",
  none: "None",
  until_picked: "The first one you pick",
  unanswered: "Not answered yet",
});

type SK = keyof typeof settingFields;
const settingRecord = <K extends SK>(k: K) =>
  record(
    "setting",
    OwnText,
    tagged("setting", { key: literal("SettingKey", k, settingKeyMessages[k]) }),
    {
      spec: SettingW[k].spec,
      managedBy: opt(Owner),
      shipped: opt(settingFields[k]), // absent: ships unset, such as no speed limit
      // What leaving it unset means where `shipped` doesn't say it, or not
      // all of it: present on each setting Arroxy ships unset, whatever the
      // user set, and on usage reports that ship off until the user answers
      // (`unanswered`, gone once they do).  A setting this core doesn't act
      // on (`notBuilt`) has neither.
      unset: opt(UnsetMeaning),
      automatic: opt(Schema.Int), // how many Automatic is now, on the settings that count what runs at once
      userSet: Schema.Boolean,
      notBuilt: opt(Yes), // this core knows the setting but doesn't act on it yet
      // Why the app can't apply it on this computer.
      unsupported: opt(SettingUnsupported),
      // The route's: the proxy this computer is set to use now, which the
      // `system` route follows.
      computer: opt(ComputerProxy),
      // What the record offers isn't known yet; its actions may change when it
      // is, as the browser profiles before the core's first look ends.
      pending: opt(Yes),
      // What it may be set to, in the order a client lists them, where the
      // core offers a closed list a newer core may grow: sign_in_mode's
      // sources, as a site record's `modes` are its own.
      values: opt(arr(settingFields[k])),
      ...((k === "browser_extension" ? extensionField : {}) as typeof extensionField),
    },
  );
export const SettingRecords = (Object.keys(settingFields) as Array<SK>).map(settingRecord) as Array<
  { [K in SK]: ReturnType<typeof settingRecord<K>> }[SK]
>;

// A site's own settings (writes.ts, `SiteW`), with the hosts its rule
// gives, the first the one a person knows it by.  Any site's record
// answers by its key, with no profile when it has none.
export const SiteRecord = record("site", OwnText, SiteOne, {
  spec: SiteW.spec,
  hosts: arr(OwnText),
});

// Never the sign-in's values.
export const SignInRecord = record("signin", OwnText, SignInOne, {
  spec: SignInW.spec,
  hosts: arr(OwnText), // the site's hosts, whose cookies a push carries
  managedBy: opt(Owner),
  state: SignInState,
  source: opt(SignInMode), // the source in use
  // Signed in by cookies that any visitor of the site may have, since Arroxy
  // doesn't know which of them are its session's: downloads use them as a
  // sign-in, but whether they are one can't be told, so a client says they
  // are the source's cookies.
  maybeVisit: opt(Yes),
  // What this site's mode may be set to, in the order a client lists them.
  modes: arr(SignInMode),
  // When the state, its source or the site's session cookies last changed:
  // a fresh sign-in, another account's included, moves it, but not where
  // `maybeVisit`, whose session cookies Arroxy doesn't know.
  changed: opt(Instant),
  // The pushed sources asked to clear the site's cookies, after its
  // sign-in was removed or turned Off, whose pushes keep none for it until
  // one carries none (skip `cleared_here`).
  clearing: opt(arr(PushSource)),
});

export const DeviceRecord = record("device", OwnText, DeviceOne, {
  spec: DeviceW.spec,
  // What each preference the spec leaves unset is: Arroxy's shipped value.
  shipped: DeviceShipped,
  activeProfileStamp: opt(Stamp), // who last changed its active profile, and when
  thisSession: Schema.Boolean,
  paired: Schema.Boolean,
  bot: opt(Yes), // the Telegram bot's, no computer or phone of the person's
  lastSeen: opt(Instant),
  // The language this device's person asked for that Arroxy has no words
  // for, by the rule that picks the language shown (language.ts): its
  // Language when set, else the locale its app reports; by its language
  // and script alone (`pl`, `zh-Hant`).  Absent when Arroxy has words for
  // it, or nothing names a language.  While no vote for it went and this
  // core has a feedback address, the record offers `ask_for_language`.
  lacking: opt(OwnText),
});

/** Why a site turned Arroxy away. */
export const GateWhy = enumOf("GateWhy", {
  slow_down: "It asked Arroxy to slow down",
  blocked: "It refused this network",
  bot_check: "It asked whether Arroxy is a bot",
  unclear: "It refused several downloads in a row and didn't say why",
});
/** What holds a line of downloads at a site. */
export const GateHolds = enumOf("GateHolds", {
  closed: "The site turned Arroxy away",
  trying: "The site turned Arroxy away, and one download tries it for all",
  pause: "The pause between two requests",
  hour: "The account's requests of the last hour",
  full: "As many downloads as may run at once",
});
const GateClosed = struct({
  why: GateWhy,
  since: Instant,
  until: Instant, // when it may be tried, which is past while one tries it then
  named: Schema.Boolean, // the site named the time; else Arroxy guessed it
  tries: opt(TaskId), // the download that tries it now for all who wait
});
/** Whose number a limit is, where it isn't Arroxy's. */
export const LimitBy = enumOf("LimitBy", {
  person: "The person's, set for this one",
  other_sites: "The person's, set for all other sites",
});
// A limit now, the one Arroxy sets by itself, and whose it is, which may be a
// person's though it is the same.  An hour's is 0 where any number may go.
// `over`: it asks more of the site than Arroxy would, which may have it refuse
// sooner, or lock an account.
const limit = { most: Schema.Int, own: Schema.Int, over: opt(Yes), by: opt(LimitBy) };
const GatePause = struct(limit); // milliseconds, about, from one request to the next
const GateCount = struct({ used: Schema.Int, ...limit });
// One site's door (core, site-gates.ts): whether it lets Arroxy in, what of
// its limits is used, and who waits there.  All in one line wait for the same
// thing, so what holds the line is what holds each of them.  Every site has
// one, open with nothing waiting where nothing was asked of it.
export const GateRecord = record("gate", OwnText, GateOne, {
  waiting: Schema.Int, // the steps of downloads in all its lines
  atOnce: GateCount, // Start now's and those a person waits on may go past `most`
  pause: GatePause, // between look-ups
  // The look-ups of the last hour on the connection in use.
  hour: opt(GateCount),
  // Arroxy has no numbers for it, so what the person didn't set here is as the
  // setting `other_sites` says.
  shared: opt(Yes),
  // The downloads that wait their turn there, the next first: `first` holds at
  // most 100 of them.
  inLine: opt(struct({ count: Schema.Int, first: arr(TaskId) })),
  // The one signed in as now (`current`), but where its cookies may be a visit's
  // alone (a sign-in's `maybeVisit`); those asked as within the last hour; and
  // those with numbers of the person's.  Their limits hold beside the site's.
  accounts: arr(
    struct({
      account: OwnText,
      current: opt(Yes),
      atOnce: opt(GateCount),
      pause: GatePause,
      hour: GateCount,
    }),
  ),
  // The one its requests go out on now, then any other, direct or through a
  // proxy, where the site is closed or some still wait.
  connections: arr(
    struct({
      route: RouteKind,
      current: Schema.Boolean,
      closed: opt(GateClosed), // to all
      // To one account there; `anonymous`: signed out.
      // `downloader`: only what that one looks up.
      closedAccounts: arr(
        struct({ account: OwnText, downloader: opt(OwnText), closed: GateClosed }),
      ),
      extrasClosed: opt(GateClosed), // to subtitles and pictures alone
      lines: arr(
        struct({
          kind: GateKind,
          account: OwnText, // or `anonymous`
          waiting: Schema.Int,
          next: opt(TaskId), // the download that goes first
          held: opt(struct({ by: GateHolds, since: Instant, until: opt(Instant) })),
        }),
      ),
    }),
  ),
});

/** What came of a request to a site. */
export const SiteAnswer = enumOf("SiteAnswer", {
  served: "It let Arroxy in",
  slow_down: "It asked Arroxy to slow down",
  blocked: "It refused this network",
  bot_check: "It asked whether Arroxy is a bot",
  unclear: "It refused and didn't say why",
  file_refused: "The server of the file refused it, which holds that download alone",
  error: "An error, or no answer",
});
// One request to a site and what came of it (core, site-gates.ts), for a person
// who asks why a site is closed.  The newest 1,000 of a site are kept, for 30
// days, and nothing is decided by them.
export const SiteAnswerRecord = record("site_answer", OwnText, SiteAnswerOne, {
  at: Instant,
  answer: SiteAnswer,
  // When what the answer holds may go on, and whether the site named that time;
  // else Arroxy guessed it.  Absent where the answer held nothing.
  until: opt(Instant),
  named: opt(Yes),
  route: RouteKind,
  account: OwnText, // an account's id as in the site's `gate`, or `anonymous`
  kind: opt(GateKind), // absent: a video played, or a page opened, in Arroxy
  downloader: opt(OwnText),
  task: opt(TaskId), // the download that asked, while it is there
});

/** What a folder of the person's own is doing. */
export const OwnFolderState = enumOf("OwnFolderState", {
  idle: "Nothing",
  looking: "Looking for new and changed files in it",
  reading: "Reading the files it found",
  stopped: "Stopped by the person; Sync goes on from there",
});
/** Why a sync couldn't see all of its folder. */
export const OwnFolderTrouble = enumOf("OwnFolderTrouble", {
  drive_away: "Its drive isn't connected",
  not_there: "The folder isn't there",
  failed: "The folder couldn't be read, or something went wrong; Sync tries again",
  parts_unseen: "Some folders in it couldn't be read, or are drives of their own",
});
// A folder the person added to the Library, whose video and music files show
// there (core, own-folders.ts).  Arroxy looks in it as it is added and at
// Sync, and changes nothing in it.  What a sync couldn't see is never counted
// as `gone`.
export const OwnFolderRecord = record("own_folder", SiteText, OwnFolderOne, {
  path: SitePath,
  driveAway: Schema.Boolean,
  state: OwnFolderState,
  synced: opt(Instant), // when a sync last went through the whole of it
  // What the sync going on has found so far, or the last one found.
  lastSync: struct({ seen: Schema.Int, new: Schema.Int, changed: Schema.Int, gone: Schema.Int }),
  files: Schema.Int,
  toRead: Schema.Int, // of `files`, those still to be read
  // Of `files`, those whose own subtitles are still to be read, which goes on
  // behind the sync.
  subtitlesToRead: Schema.Int,
  notFound: Schema.Int, // of `files`, those not there when last looked for
  unreadable: Schema.Int, // of `files`, those FFmpeg couldn't read
  trouble: opt(
    struct({
      code: OwnFolderTrouble,
      // `parts_unseen`: the first of them, from the folder.
      unread: opt(arr(SiteText)),
      drives: opt(arr(SiteText)),
    }),
  ),
  // The folders in it that are courses, each with its list, and those the person
  // said are none, without one; `path` from this folder, "" itself.  A folder whose
  // videos, or whose folders of videos, are numbered is one by itself, a season's
  // aside, until the person says otherwise (writes.ts, `OwnFolderW.course`).
  courses: opt(arr(struct({ path: SiteText, item: opt(ItemKey) }))),
});

// One code of the catalog (codes.ts) as served.
// ---- Texts and answers (ARCHITECTURE.md, Texts and answers).

// A language of a model; of a translator, how well it translates into it, and
// its files for both ways.  `with`: its other languages whose files are the
// same ones, so they come and go together.
export const ModelLanguage = struct({
  language: OwnText,
  with: opt(arr(OwnText)),
  mark: ModelMark,
  wrong: opt(Schema.Finite), // words in 100, where that was measured
  state: ModelState,
  failure: opt(TextReason), // why it is `failed`
  size: Bytes, // what getting it takes, or takes on the disk
});
// A model Arroxy gets by its signed list and runs on this computer.  `message`
// is its name.
export const TextModelRecord = record("text_model", OwnText, TextModelOne, {
  does: TextDoes,
  by: OwnText, // who made it
  licence: OwnText,
  measured: opt(OwnText), // whose measurement `languages` go by, and when
  // Every language it was measured in, one it doesn't know among them, so a
  // client can say so before anything is got.
  languages: arr(ModelLanguage),
  size: Bytes, // what it takes on the disk now
  progress: opt(Progress), // while files of it are being got
});

// A service that can answer.  `message` is its name.  Never with its key.
export const AiServiceRecord = record("ai_service", OwnText, AiServiceOne, {
  kind: AiKind,
  state: AiState,
  trouble: opt(AiTrouble),
  until: opt(Instant), // `limit`: when it answers again, where it says
  checked: opt(Instant), // when it was last looked at
  account: opt(OwnText), // who is signed in, and the plan, as the program says; never told an AI agent
  // An agent program's: which one, by the id of the person's own account of it.
  // One with another id is an account only Arroxy uses; the program's own is the
  // person's everywhere, so signing that one out does so outside Arroxy too.
  program: opt(AiServiceId),
  colour: opt(AiColour),
  version: opt(OwnText),
  address: opt(OwnText),
  elsewhere: opt(Yes), // a `computer` one's address isn't this computer's own
  // What goes to `address` is readable on the way, and on another network goes to
  // whatever answers there: another computer's, over plain http.  A client says
  // so wherever a key for it is typed.
  unencrypted: opt(Yes),
  hasKey: Schema.Boolean,
  costs: opt(Yes), // an answer can cost money, by any of its models (`AiModel`, `elsewhere`)
  // How many models it offers.  They come whole on a `get` alone, as a service
  // may have hundreds.
  offers: Schema.Int,
  models: opt(arr(AiModel)),
});

// What was asked about one file.  Its answers are read by `find` on
// `ai_answer`, a page at a time, and the one being written is watched by its
// own ref, so this record never grows.
export const AiChatRecord = record("ai_chat", SiteText, AiChatOne, {
  summary: opt(AiAnswerOne), // the newest that is whole
  // A summary asked for since then: being written, or ended without being whole.
  summaryNow: opt(AiAnswerOne),
  answers: Tally, // its questions' answers, oldest first
  answering: opt(AiAnswerOne), // of those, the one being written
});

// One answer.  `text` is an AI's words about a site's, so a stranger may have
// had a hand in them: a client shows it as words, never as links or pictures to
// load.  It is plain text with a little Markdown: paragraphs, `## ` headings,
// `- ` lists and **bold**.  A moment of the video stands in it as [1:23], on the
// clock the file's passages are read on, and is where a line begins.  Its
// revision moves as it is written.
export const AiAnswerRecord = record("ai_answer", SiteText, AiAnswerOne, {
  of: TextOwner,
  kind: AskKind,
  question: opt(SiteText), // the person's words; an explanation's word or line
  language: opt(OwnText),
  text: SiteText,
  state: AnswerState,
  trouble: opt(AiTrouble),
  until: opt(Instant),
  // `too_long`: a model the person has that can read it, where there is one.
  instead: opt(struct({ model: AiModelPick, name: SiteText })),
  madeWith: SiteText, // the service and its model, by the names they had then
  at: Instant,
});

export const CodeInfo = struct({
  code: OwnText,
  kind: CatalogKind,
  cause: opt(OwnText), // a Cause, or `of_reason`
  enum: opt(OwnText), // a value's: the enum it belongs to
  carries: opt(
    enumOf("Carries", {
      call: "Carries a call",
      input: "Carries a call with slots to fill",
      none: "Only a person can do it",
    }),
  ), // actions only
  on: opt(arr(OwnText)), // actions only: the record types that offer it
  // Actions only: those of `on` that offer it only on their notices, never
  // as their own action (`noticePlaces`).
  onNotice: opt(arr(OwnText)),
  message: OwnText,
  params: OwnJson, // the parameters' JSON Schema
});

// The whole contract as this core serves it (served.ts; ARCHITECTURE.md,
// Contract and handshake, "Everything the core names is a code with
// parameters"): every method's payload and answer as JSON Schema, closed on
// input, with every code, its parameters and message, and the choices with
// the shipped values per library type; beside it, this core's sites',
// tools' and own engines' names for people.  The record is built once per core, so those
// names stay fixed per build.
export const SchemaRecord = record("schema", OwnText, SchemaOne, {
  contract: Schema.Int,
  jsonSchema: OwnJson,
  codes: arr(CodeInfo),
  shipped: arr(struct({ libraryType: LibraryType, choices: DefaultsLayer })),
  // What this core knows but doesn't act on yet, which it answers `not_built`.
  notBuilt: struct({ choices: arr(ChoiceKey), settings: arr(SettingKey) }),
  // The areas this core turns off (areas.ts), whose screens a client
  // leaves out; what they own is already missing from the rest of this
  // record.
  off: opt(arr(Area)),
  // The choices that can act on what each explicit kind makes, by the kind
  // alone, which a profile's editor narrows to: a choice not listed for a
  // kind never acts on its output. One entry per kind a profile can name
  // that makes one kind of output; Everything, an unset kind and Ask have
  // none, since they show every choice.
  uses: arr(struct({ kind: Kind, choices: arr(ChoiceKey) })),
  // The sites with a rule of their own; the generic site's key is its
  // host, its name but for the dot one of one label ends in, and its home
  // that host's root.  `home`: the page a client opens to visit the site,
  // absent for a key no person visits, as SponsorBlock's API.
  sites: arr(struct({ site: SiteKey, name: OwnText, home: opt(OwnText) })),
  // The sites Explore's Home offers past the ones a person downloads from,
  // in order, each keyed as a link at its host is; a site without a rule
  // of its own is among them with its name for people.
  popular: arr(struct({ site: SiteKey, name: OwnText, home: OwnText })),
  // `about`: what the tool does for the user.
  tools: arr(struct({ tool: OwnText, name: OwnText, about: OwnText })),
  // The engines that are no tool and no site, the work Arroxy does itself,
  // such as following a share link, which an `engine` param may name.
  engines: arr(struct({ engine: OwnText, name: OwnText })),
  // The places a folder choice names, each with its folder on the
  // core's computer, which a client's Save to offers before Custom….
  places: arr(struct({ place: PlaceName, path: Path })),
  // The core user's home, which `~` in a folder choice names, as the core's
  // computer writes it.
  home: Path,
  // The values of the enums a client lists on their own, in the order a
  // client lists them, each with its English message, which a client shows
  // for a value its own catalog has no words for (served.ts, `listedEnums`).
  enums: arr(
    struct({
      enum: OwnText,
      values: arr(struct({ value: OwnText, message: OwnText })),
    }),
  ),
});

// An item's thumbnail as served (see docs/adr/0011-every-request-on-the-users-route.md): its bytes, base64, and their
// content type.  Its revision is the bytes' SHA-256, so two answers with
// the same revision hold the same picture.
export const ThumbnailRecord = record("thumbnail", OwnText, ThumbnailOne, {
  type: enumOf("ThumbnailType", {
    "image/jpeg": "A JPEG image",
    "image/png": "A PNG image",
    "image/webp": "A WebP image",
    "image/gif": "A GIF image",
    "image/avif": "An AVIF image",
  }),
  bytes: OwnText,
});

// A song's words from its lyrics file, which another app may have changed
// since, line by line in the order they are sung: `at`, when a line is, in ms
// from the song's start, absent for one with no time.  A line sung several
// times is there once for each.
export const LyricsRecord = record("lyrics", OwnText, LyricsOne, {
  lines: arr(struct({ at: opt(Offset), text: SiteText })),
});

// ---- Site pages (ARCHITECTURE.md, Site pages).

export const SitePageKind = enumOf("SitePageKind", {
  search: "Search results",
  channel: "A channel's tab",
  playlist: "A playlist",
  watch: "A video's page",
});
// Why an address has no page: a normal answer, not an error.
export const NoPageReason = enumOf("NoPageReason", {
  no_page: "The address names no page Arroxy reads",
  music: "A YouTube Music page",
  short: "A Short's own page",
});
export const SitePageRowKind = enumOf("SitePageRowKind", {
  video: "A video",
  live: "A live stream",
  upcoming: "A premiere or stream that hasn't started",
  channel: "A channel",
  playlist: "A playlist",
});
export const SearchFilters = struct({
  type: opt(enumOf("SearchType", { video: "Videos", channel: "Channels", playlist: "Playlists" })),
  uploaded: opt(
    enumOf("SearchUploaded", {
      today: "Today",
      week: "This week",
      month: "This month",
      year: "This year",
    }),
  ),
  duration: opt(
    enumOf("SearchDuration", {
      under_3: "Under 3 minutes",
      "3_to_20": "3 to 20 minutes",
      over_20: "Over 20 minutes",
    }),
  ),
  features: opt(
    arr(
      enumOf("SearchFeature", {
        live: "Live",
        "4k": "4K",
        hd: "HD",
        subtitles: "Subtitles",
        creative_commons: "Creative Commons",
        hdr: "HDR",
      }),
    ),
  ),
  order: opt(enumOf("SearchOrder", { relevance: "By relevance", popularity: "By popularity" })),
});
const PageNamed = struct({ name: SiteText, link: opt(SiteText) });
// What Arroxy already has of a row's item, from the library and the tasks
// the core keeps, never asked of the site. A task on its way outranks a
// result, and a moving task a paused one: `downloading`, a task of it is
// active; `queued`, one waits its turn; `paused`, one is paused, by itself,
// its add or the whole queue; `downloaded`, the library has a result of it,
// as the shipped duplicates choice counts one; `none`, neither. Quiet
// look-ups (paste and watch) are no download and count for nothing; a
// cancelling task counts until it ends; a task not yet looked up has no
// item to match; and a list's row never reads `downloaded`, since a list
// has no result of its own.
export const RowHave = enumOf("RowHave", {
  downloaded: "The library has a result of it",
  downloading: "A task of it is downloading",
  queued: "A task of it waits its turn",
  paused: "A task of it is paused",
  none: "Neither",
});
// A row is a link with what the site shows of it, never an offer.  `item`
// keys it by the site's id where the site rules know the link, which a
// thumbnail ref takes; `have` is absent on a row with no `item`, which
// Arroxy can't match.
const pageRow = {
  kind: SitePageRowKind,
  link: SiteText,
  item: opt(ItemKey),
  title: SiteText,
  channel: opt(PageNamed),
  length: opt(Schema.Finite), // seconds
  published: opt(SiteText), // the site's words, such as "3 weeks ago"
  views: opt(Schema.Int),
  count: opt(Schema.Int), // a playlist's videos, a channel's subscribers
  description: opt(SiteText),
  have: opt(RowHave),
};
export const SitePageRow = struct(pageRow);
export const SitePageHeader = oneOf([
  tagged("search", {
    words: OwnText,
    filters: SearchFilters,
    estimated: opt(Schema.Int),
  }),
  tagged("channel", {
    title: SiteText,
    link: SiteText, // its own address, by its id: what Follow channel keeps
    handle: opt(SiteText),
    subscribers: opt(Schema.Int),
    description: opt(SiteText),
    tab: OwnText,
    tabs: arr(OwnText),
  }),
  tagged("playlist", {
    title: SiteText,
    owner: opt(PageNamed),
    count: opt(Schema.Int),
    updated: opt(SiteText),
    description: opt(SiteText),
  }),
  tagged("watch", {
    title: SiteText,
    channel: opt(PageNamed),
    published: opt(SiteText),
    views: opt(Schema.Int),
    description: opt(SiteText),
    chapters: arr(struct({ title: SiteText, start: Schema.Finite })),
    live: Schema.Boolean,
    starts: opt(SiteText),
  }),
]);
// Why a read gave no page.  `unreadable`: the site changed it, with the
// reader's version; `gone`: the page's own alert, `private` where an
// anonymous read can't tell a private page from a missing one; `held`: the
// site's cooldown or the pacing, with its hold; `empty`: an answer the
// site didn't mark that held nothing, which backs off that read alone;
// `route`: the route is down; `comments_off`: a video whose
// channel turned its comments off has none to read.
export const SitePageProblem = oneOf([
  tagged("comments_off", {}),
  tagged("unreadable", { version: OwnText }),
  tagged("gone", { text: SiteText, private: Schema.Boolean }),
  tagged("held", { hold: Hold }),
  tagged("empty", {}),
  tagged("route", {}),
]);
// `get` of a page: its kind, header and first rows, the token for the
// rest (`find` of its rows takes it), and why it is no page when it isn't.
// `unread`: mapped nodes that failed to parse, which makes it a page
// partly read.
export const SitePageRecord = record("site_page", OwnText, SitePageOne, {
  viewable: Schema.Boolean,
  reason: opt(NoPageReason),
  kind: opt(SitePageKind),
  canonical: opt(OwnText),
  header: opt(SitePageHeader),
  // The item a channel's page is of, and when the person followed it
  // (absent when they don't); the record offers Follow channel or
  // Unfollow channel.  A video's page offers them for the channel its
  // header names, which the action's own item says.
  item: opt(ItemKey),
  followingSince: opt(Instant),
  rows: arr(SitePageRow),
  next: opt(PageToken),
  unread: Schema.Int,
  problem: opt(SitePageProblem),
});
export const SitePageRowRecord = record("site_page_row", OwnText, SitePageRowOne, pageRow);
// A comment as the site shows it, every text the site's: `link` opens the
// video at the comment; `published` is the site's words ("3 days ago");
// `replies`, how many it has, which this record doesn't carry; `pinned`
// by the video's channel, `hearted` by it.
export const SiteCommentRecord = record("site_comment", OwnText, SiteCommentOne, {
  link: SiteText,
  author: PageNamed,
  text: SiteText,
  published: opt(SiteText),
  likes: opt(Schema.Int),
  replies: opt(Schema.Int),
  pinned: opt(Yes),
  hearted: opt(Yes),
});
// `get` of what a site suggests for the words typed so far, cached per
// words as pages are; `problem` when the site held or refused the read,
// with no suggestions.
export const SearchSuggestionsRecord = record("search_suggestions", OwnText, SearchSuggestionsOne, {
  suggestions: arr(SiteText),
  problem: opt(SitePageProblem),
});

// What a person sends to get help (ARCHITECTURE.md, Daemon, "The
// diagnostics record"), redacted: the home folder reads `~` and a link's
// password is left out.  `told`: the core record's notices, in words, each
// with only the params its message puts in, so it says no more than its
// words do: the upgrade's notice holds the whole import report, with the
// names a person gave, which a report to Arroxy leaves out.
// `setups`: Host's recent tool setups, oldest first, each as it started and
// as it ended, with the last error its downloads met; kept in memory, so a
// restart starts them afresh.  `recent`: how the last downloads went.
// `log`: the newest lines of what Arroxy did and what went wrong, the newest
// first, from a file of limited size that anyone may delete, so it may hold
// little or nothing.  A line never holds a title, a link, a file's name or a
// folder: its words put "…" where they'd name one.  While the core runs, the
// same trouble is told once an hour at most.  A line a client has no words for reads as its
// `message`.
export const LogLine = struct({
  at: Instant,
  of: enumOf("LogKind", {
    failure: "A download or a part of one failed, by its failure's code",
    hold: "A download waits on trouble, by its hold's code",
    tool: "A tool was set up or updated, or couldn't be",
    crash: "A part of a client crashed",
    site: "A site closed to Arroxy, stayed closed after a try, or let it in again",
    start: "Arroxy started",
  }),
  problem: opt(Yes),
  code: opt(OwnText),
  params: opt(OwnJsonObject),
  message: OwnText,
});
const RecentDownload = struct({
  at: Instant, // when it ended, or began to wait for the person
  // Only a site Arroxy or a downloader names itself; none for any other,
  // which may be someone's own server.
  site: opt(OwnText),
  list: opt(Yes), // a whole list or channel, not a download of its own
  kind: opt(Kind),
  state: enumOf("RecentState", {
    done: "Finished",
    failed: "Failed",
    cancelled: "Cancelled",
    held: "Waits on what holds it",
    asking: "Asks a question",
    unfinished: "In line or running",
  }),
  code: opt(OwnText), // its failure's or its hold's, without the params, which name folders and sites
  downloader: opt(OwnText), // the one that served it, or the last that tried; forgotten by a restart unless it finished
  tried: opt(arr(struct({ downloader: OwnText, answer: TryAnswer }))), // each downloader's turn, in order, where more than one was needed or none served it
  // The choices that are not Arroxy's own, each with the layer that set it.
  // `value` is absent where it could hold the person's words, an id or a folder.
  choices: arr(struct({ choice: OwnText, layer: LayerCode, value: opt(OwnJson) })),
  // The file name pattern in force, "…" for any words typed into it, which
  // can be the file's name, a folder's or a person's.
  names: opt(struct({ pattern: OwnText, layer: LayerCode })),
  renamed: opt(Yes), // delivered under another name, its own being taken
});
export const DiagnosticsRecord = record("diagnostics", OwnText, DiagnosticsOne, {
  app: OwnText,
  contract: Schema.Int,
  // `release`: the OS's version, macOS's product version and Linux's kernel.
  platform: struct({
    os: OwnText,
    release: OwnText,
    arch: OwnText,
    runtime: OwnText,
  }),
  tools: arr(ToolRow),
  told: arr(struct({ code: OwnText, params: opt(OwnJsonObject), message: OwnText, at: Instant })),
  setups: arr(
    struct({
      at: Instant,
      tool: OwnText,
      version: OwnText,
      kind: enumOf("SetupKind", {
        first: "Its first version on this machine",
        update: "A newer version beside an older one",
      }),
      outcome: enumOf("SetupOutcome", {
        started: "Its first download began",
        ok: "Set up",
        failed: "Failed until a person acts",
        stopped: "Stopped: nothing wanted it, or a newer version replaced it",
        quit: "The core stopped first",
      }),
      tries: Schema.Int, // its downloads so far
      seconds: Schema.Finite, // since its first download began
      error: opt(SiteText),
    }),
  ),
  // Clients' recent crashes, the oldest first, from this run of the core:
  // `at` is the last time, `times` how often that client threw the same.
  crashes: opt(
    arr(
      struct({
        at: Instant,
        client: ClientKind,
        part: opt(OwnText),
        message: OwnText,
        stack: opt(OwnText),
        componentStack: opt(OwnText),
        times: Schema.Int,
      }),
    ),
  ),
  // The last ten downloads that ended or wait for the person, of the last
  // week, newest first: never a title, a link, a file's name or a folder.
  recent: opt(arr(RecentDownload)),
  log: opt(arr(LogLine)),
  // What the upgrade from old Arroxy brought over and left behind,
  // as codes and counts: no profile's name and no path.
  imported: opt(
    struct({
      settings: Schema.Int,
      profiles: Schema.Int,
      signInSource: Schema.Boolean,
      folder: Schema.Boolean,
      left: arr(ImportLeft),
      failed: opt(ImportFailed),
    }),
  ),
});

// What a report to Arroxy's maintainers carries beside the person's own
// words: the app and the machine, the language of the device that
// asks, and, when sent with the diagnostics, `diagnostics`, the redacted
// diagnostics record, with only the last lines of its log, as the exact text
// that leaves.  A send names its
// revision and sends the record as it was then, whatever changed since, so
// what was shown is what goes (writes.ts, `FeedbackSend`).  `lineRevision`
// is the same revision, which clients of 1.0.1 name.
// `images`: what a send's screenshots may be: `count` of them at most, each
// `bytes` at the most and `side` pixels on its long side at the most.
// `sites`: the sites the diagnostics name, which every client shows where the
// person sends, since a site beside a contact can say what they'd rather
// not: each once, the newest download's first and then the log's, and
// `others` when either tells of a site it doesn't name; absent when they tell
// of none.
// `links`: the downloads the diagnostics tell of whose link a report may
// carry, of a report about one that one alone, each with the link as it
// would go, without what could be a key; a
// client asks the person about them and never sends them unasked
// (`send_report_with_links`); absent when there are none.
// `contact`: the contact the last report carried, which a form opens with;
// absent when that report had none or none was sent.  Neither it nor `images`
// is part of the revision.
export const FeedbackRecord = record("feedback", OwnText, FeedbackOne, {
  app: OwnText,
  platform: struct({ os: OwnText, release: OwnText, arch: OwnText }),
  language: OwnText,
  diagnostics: OwnText,
  sites: opt(struct({ named: arr(OwnText), others: opt(Yes) })),
  links: opt(arr(struct({ task: TaskOne, title: SiteText, link: SiteText }))),
  lineRevision: Revision,
  contact: opt(OwnText),
  images: struct({ count: Schema.Int, bytes: Schema.Int, side: Schema.Int }),
});

// The votes this core sent to Arroxy's maintainers (writes.ts, `VoteSend`),
// whichever client sent them, so every client shows the same ones as sent:
// the coming features by id, and the languages by their language and script
// (`pl`, `zh-Hant`), each in the order it went.
export const VoteRecord = record("vote", OwnText, VoteOne, {
  features: arr(ComingFeature),
  languages: arr(OwnText),
});

// What old Arroxy's settings and profiles become here, read from its file
// as it is when asked (ARCHITECTURE.md, Updates, "The import from old
// Arroxy waits for the user's answer").  `groups`: the settings by group,
// each change as where it lands (`on`), its key there and its value, with
// what of that group stays behind.  `profiles`: each old profile with
// something to bring, by its old id, as the user knew it (`name`): the
// profile it changes or makes (`made`), whether it ends hidden, and
// whether old Arroxy downloaded with it (`active`), which makes it this
// device's only if it comes over; with its own lines left behind.  Its
// `over`: each download choice the groups bring that the profile sets
// otherwise, with the profile's value, which a download with it reads;
// absent where none is.  `left`:
// what stays behind whatever is ticked.  `failed`: why old Arroxy's file
// can't be read now, so none of its settings or profiles is listed; an
// answer goes on without them.
// The groups `old_downloads` and `explore_sign_ins` have no `changes`: what
// they bring is in `downloads` and `signIns`.  `unticked`: a client that
// ticks for the person starts with this group off, as they had turned what
// made it off.  `second`: the question asks
// a person who answered it before those two could come over, and lists them
// alone.  `answered`: nothing is asked any more; `groups` then holds those
// two alone, as far as each is, so a client asks only while it is absent.
export const ImportRecord = record("import", OwnText, ImportOne, {
  groups: arr(
    struct({
      group: ImportGroup,
      changes: arr(
        struct({
          on: enumOf("ImportOn", {
            setting: "A setting",
            defaults: "Your defaults",
            general: "General's defaults, which other library types don't read",
            device: "This device's preferences",
          }),
          key: OwnText,
          value: OwnJson,
          // On the device's `language`: the language it names that Arroxy
          // has no words for, as a device's `lacking` says it, and `asked`
          // once a vote for it went.
          lacking: opt(OwnText),
          asked: opt(Yes),
        }),
      ),
      left: arr(ImportLeftLine),
      downloads: opt(ImportDownloads),
      signIns: opt(ImportSignIns),
      unticked: opt(Yes),
    }),
  ),
  profiles: arr(
    struct({
      id: OwnText,
      name: OwnText,
      profile: ProfileKey,
      made: Schema.Boolean,
      // A built-in it changes the choices, name or icon of; one old Arroxy
      // only hid (`hidden`) or showed again (`shown`) under the name it
      // shipped with changes nothing of Arroxy's own.
      changes: Schema.Boolean,
      hidden: Schema.Boolean,
      shown: Schema.Boolean,
      active: Schema.Boolean,
      over: opt(arr(struct({ key: OwnText, value: OwnJson }))),
      left: arr(ImportLeftLine),
    }),
  ),
  left: arr(ImportLeftLine),
  failed: opt(ImportFailed),
  second: opt(Yes),
  answered: opt(Yes),
});

// How to go back to old Arroxy from this install: its steps in order, as
// codes a client words (codes.ts, `goBack`), with what each names.  None
// is done for the person; the record's actions are the controls of this
// core that the steps name, such as Don't start at login.
export const GoBackRecord = record("rollback", OwnText, GoBackOne, {
  steps: arr(coded("RollbackCode", goBack, GoBackCode)),
});

// What changed in the running version and in every release since the one
// the person last saw, as the core ships it: plain text, newest release
// first, the running version's own first.  To a person who comes from old
// Arroxy it is one release, the running version's, whose highlights are
// every release's so far but those old Arroxy had.  Once What's new is
// dismissed only the running version's stay, the way back to them.
// `page`: the running version's release page.  A client words each kind and
// shows the text as it is.
//
// `offered`: what the newer Arroxy the queue's `update` offers brings, with
// its release's page: that page's own words as the core last read them there,
// in English whatever the language asked, a line at a time, each plain text
// and a `lead` its first words, which stand out, a space between the two.  They come off the network,
// so they are a site's text.  Absent while nothing is offered, or where the
// page didn't answer (`readOffered` on the ref asks for it again).  They change with no change of the queue's, as when the
// page is edited, so a client reads them again as it shows them.
export const NoteKind = enumOf("NoteKind", {
  highlight: "Highlights",
  fix: "Fixes",
  note: "Good to know",
});
export const NotesRelease = struct({
  version: OwnText,
  intro: arr(OwnText),
  sections: arr(
    struct({
      kind: NoteKind,
      entries: arr(struct({ lead: opt(OwnText), text: OwnText })),
    }),
  ),
});
export const OfferedLine = struct({
  kind: enumOf("OfferedLineKind", {
    heading: "A heading",
    point: "A point of a list",
    paragraph: "A paragraph",
  }),
  lead: opt(SiteText),
  text: SiteText,
});
export const NotesRecord = record("notes", OwnText, NotesOne, {
  version: OwnText,
  // The language whose catalog the notes are worded from: the best the build has for the one asked, else English. A note that catalog lacks is English's.
  language: OwnText,
  page: OwnText,
  releases: arr(NotesRelease),
  offered: opt(struct({ version: OwnText, page: OwnText, lines: arr(OfferedLine) })),
});

// Reset Arroxy: every part it may put back, in the order it does (codes.ts,
// `resetParts`), each with its `count`: how many go, 0 where nothing would.
// Of the downloads, `running`, those that would stop, and `unfinished`, those
// whose files so far would go with them.  Of the sign-ins, `settings`, the
// settings of theirs that go too, such as where they come from or a site's
// key, `services`, the AI services set up, with their keys, and `telegram`, that
// the person's bot is one of them, its key with it, and `webAddress`, that the
// address the core calls is; the rest of the count is sites.  Its `revision` stands for exactly what
// it counts, which a yes names (writes.ts, `ResetAnswer`).
export const ResetRecord = record("reset_arroxy", OwnText, ResetOne, {
  parts: arr(
    struct({
      part: ResetPart,
      count: Tallied,
      running: opt(Tallied),
      unfinished: opt(Tallied),
      settings: opt(Tallied),
      services: opt(Tallied),
      telegram: opt(Yes),
      webAddress: opt(Yes),
    }),
  ),
});

// The person's own Telegram bot.  Never with its key.
export const TelegramBotRecord = record("telegram_bot", OwnText, TelegramBotOne, {
  state: TelegramState,
  trouble: opt(TelegramTrouble),
  username: opt(OwnText), // the bot's own, which opens it as `t.me/<username>`
  // Who it answers, by the name and the username they have at Telegram.
  person: opt(struct({ name: OwnText, username: opt(OwnText) })),
  // `connecting`: what the person's Start must carry, which works once, until
  // then.  Whoever sends it is who the bot answers, so no agent is told it over MCP.
  code: opt(struct({ code: OwnText, until: Instant })),
  asksFirst: AsksFirst,
  about: WritesAbout,
  progress: ProgressMessage,
  night: QuietHours,
});

// The web address the core calls, a JSON body by POST, as a download ends or
// needs the person.
export const WebhookRecord = record("webhook", OwnText, WebhookOne, {
  hasAddress: Schema.Boolean,
  address: opt(OwnText), // it often holds a secret, so no agent is told it over MCP
  // What goes there is readable on the way: another computer's, over plain http.
  unencrypted: opt(Yes),
  done: Schema.Boolean,
  failed: Schema.Boolean,
  needsYou: Schema.Boolean,
  waiting: Tallied, // calls that are still to arrive, each tried for a day
  last: opt(struct({ at: Instant, outcome: WebhookOutcome, status: opt(Schema.Int) })),
});

export const Absent = tagged("absent", {
  ref: oneOf([Ref, ThumbnailOne, LyricsOne]),
  message: OwnText,
  nearest: arr(CoreRef),
});

const known = [
  TaskRecord,
  AddRecord,
  QueueRecord,
  EntryRecord,
  ListedRecord,
  ItemRecord,
  ResultRecord,
  PassageRecord,
  ProfileRecord,
  ProfileGroupRecord,
  // A library type's defaults before the global ones: both are tagged
  // `defaults`, and the global ref, its `libraryType` dropped as an excess
  // field, would match a library type's record and lose which type it is.
  TypeDefaultsRecord,
  DefaultsRecord,
  ...SettingRecords,
  SignInRecord,
  SiteRecord,
  DeviceRecord,
  OwnFolderRecord,
  TextModelRecord,
  AiServiceRecord,
  AiChatRecord,
  AiAnswerRecord,
  GateRecord,
  SchemaRecord,
  ThumbnailRecord,
  LyricsRecord,
  SitePageRecord,
  SitePageRowRecord,
  SiteCommentRecord,
  SiteAnswerRecord,
  SearchSuggestionsRecord,
  DiagnosticsRecord,
  FeedbackRecord,
  VoteRecord,
  ImportRecord,
  GoBackRecord,
  ResetRecord,
  TelegramBotRecord,
  WebhookRecord,
  NotesRecord,
] as const;
export const AnyRecord = annotate(oneOf([...known, Absent]), { identifier: "AnyRecord" });

// The fields `find` may name, one list per record type, closed on input;
// a projected record always carries its type, ref and revision.
const fieldsOf = (
  name: string,
  ...rs: ReadonlyArray<{ readonly strict: { readonly fields: object } }>
) => {
  const names = [...new Set(rs.flatMap((r) => Object.keys(r.strict.fields)))].filter(
    (k) => !["_tag", "ref", "revision"].includes(k),
  );
  return enumOf(
    name,
    Object.fromEntries(names.map((n) => [n, `Its ${n} field`])) as { readonly [k: string]: string },
  );
};
export const TaskField = fieldsOf("TaskField", TaskRecord);
export const AddField = fieldsOf("AddField", AddRecord);
export const QueueField = fieldsOf("QueueField", QueueRecord);
export const EntryField = fieldsOf("EntryField", EntryRecord);
export const ItemField = fieldsOf("ItemField", ItemRecord);
export const ResultField = fieldsOf("ResultField", ResultRecord);
export const ProfileField = fieldsOf("ProfileField", ProfileRecord);
export const ProfileGroupField = fieldsOf("ProfileGroupField", ProfileGroupRecord);
export const DefaultsField = fieldsOf("DefaultsField", DefaultsRecord, TypeDefaultsRecord);
export const SettingField = fieldsOf("SettingField", ...SettingRecords);
export const SignInField = fieldsOf("SignInField", SignInRecord);
export const SiteField = fieldsOf("SiteField", SiteRecord);
export const DeviceField = fieldsOf("DeviceField", DeviceRecord);
export const GateField = fieldsOf("GateField", GateRecord);
export const OwnFolderField = fieldsOf("OwnFolderField", OwnFolderRecord);
export const TextModelField = fieldsOf("TextModelField", TextModelRecord);
export const AiServiceField = fieldsOf("AiServiceField", AiServiceRecord);
export const AiChatField = fieldsOf("AiChatField", AiChatRecord);
export const AiAnswerField = fieldsOf("AiAnswerField", AiAnswerRecord);
export const SchemaField = fieldsOf("SchemaField", SchemaRecord);
// The fields `get` alone may name, of the records `find` doesn't list.
export const ListedField = fieldsOf("ListedField", ListedRecord);
export const PassageField = fieldsOf("PassageField", PassageRecord);
export const SitePageField = fieldsOf("SitePageField", SitePageRecord);
export const SearchSuggestionsField = fieldsOf("SearchSuggestionsField", SearchSuggestionsRecord);
export const ThumbnailField = fieldsOf("ThumbnailField", ThumbnailRecord);
export const LyricsField = fieldsOf("LyricsField", LyricsRecord);
export const DiagnosticsField = fieldsOf("DiagnosticsField", DiagnosticsRecord);
export const FeedbackField = fieldsOf("FeedbackField", FeedbackRecord);
export const VoteField = fieldsOf("VoteField", VoteRecord);
export const ImportField = fieldsOf("ImportField", ImportRecord);
export const GoBackField = fieldsOf("GoBackField", GoBackRecord);
export const ResetField = fieldsOf("ResetField", ResetRecord);
export const TelegramBotField = fieldsOf("TelegramBotField", TelegramBotRecord);
export const WebhookField = fieldsOf("WebhookField", WebhookRecord);
export const NotesField = fieldsOf("NotesField", NotesRecord);

export const recordTypes = {
  task: [TaskRecord],
  add: [AddRecord],
  queue: [QueueRecord],
  entry: [EntryRecord],
  listed: [ListedRecord],
  item: [ItemRecord],
  result: [ResultRecord],
  passage: [PassageRecord],
  profile: [ProfileRecord],
  profile_group: [ProfileGroupRecord],
  defaults: [TypeDefaultsRecord, DefaultsRecord], // in this order, as in `known`
  setting: SettingRecords,
  signin: [SignInRecord],
  site: [SiteRecord],
  device: [DeviceRecord],
  own_folder: [OwnFolderRecord],
  text_model: [TextModelRecord],
  ai_service: [AiServiceRecord],
  ai_chat: [AiChatRecord],
  ai_answer: [AiAnswerRecord],
  gate: [GateRecord],
  schema: [SchemaRecord],
  site_page: [SitePageRecord],
  site_page_row: [SitePageRowRecord],
  site_comment: [SiteCommentRecord],
  site_answer: [SiteAnswerRecord],
  search_suggestions: [SearchSuggestionsRecord],
  thumbnail: [ThumbnailRecord],
  lyrics: [LyricsRecord],
  diagnostics: [DiagnosticsRecord],
  feedback: [FeedbackRecord],
  vote: [VoteRecord],
  import: [ImportRecord],
  rollback: [GoBackRecord],
  reset_arroxy: [ResetRecord],
  telegram_bot: [TelegramBotRecord],
  webhook: [WebhookRecord],
  notes: [NotesRecord],
} as const;
export const RecordType = enumOf("RecordType", {
  task: "A task",
  add: "An add",
  queue: "The queue",
  entry: "An entry",
  listed: "An entry a question lists",
  item: "An item",
  result: "A result",
  passage: "A passage of a transcript",
  profile: "A profile",
  profile_group: "A group of profiles",
  defaults: "The user's defaults",
  setting: "A setting",
  signin: "A sign-in",
  site: "A site's own settings",
  device: "A device",
  own_folder: "A folder of the person's own",
  text_model: "A model that makes or translates transcripts",
  ai_service: "Where an AI's answers come from",
  ai_chat: "What was asked of an AI about one video",
  ai_answer: "One answer of an AI",
  gate: "Whether a site lets Arroxy in now",
  schema: "The served contract",
  site_page: "A page a site shows at an address",
  site_page_row: "A row of a site page",
  site_comment: "A comment on a video's page",
  site_answer: "What a site answered one request",
  search_suggestions: "What a site's search box suggests",
  thumbnail: "An item's thumbnail",
  lyrics: "A song's lyrics",
  diagnostics: "What a person sends to get help",
  feedback: "What a feedback report may carry",
  vote: "The votes this core sent",
  import: "What old Arroxy's data would bring over",
  rollback: "How to go back to old Arroxy",
  reset_arroxy: "What Reset Arroxy would put back",
  telegram_bot: "The person's own Telegram bot",
  webhook: "The web address the core calls as downloads end",
  notes: "The release notes",
} satisfies { readonly [K in keyof typeof recordTypes]: string });

// A record cut to the fields a `find` named, beside its type and envelope;
// `readProjected` (decode.ts) reads each value with its record type's codec.
const projection = {
  type: RecordType,
  ref: Ref,
  revision: Revision,
  fields: SiteJsonObject,
};
export const Projected = struct(projection);

// `get` with `fields`: its one record cut as a `find` with fields cuts each,
// a get-only field such as a download's offer included.
export const GotProjected = tagged("projected", projection);

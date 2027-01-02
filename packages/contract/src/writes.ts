// What a client can write: specs, patches, edit items and the payloads of
// the three write calls.
//
// Every record a user can write is a `writable`: rows, each giving its spec
// field and its patch field, plus intents.  The spec is what the record
// declares, which `find` returns and an export carries.  The patch is every
// row made optional (`null` unsetting where the spec's field is optional)
// plus the intents, the one-time wishes that travel beside the spec (a want,
// `tryAt`, a question's answer as a `pick`, `new`, `adopt`, `push`, …).  So
// a writable record's spec is exactly its patch less its intents by
// construction, an export can't carry a want, and a client that writes back
// what it read never restarts a task.

import { Schema } from "effect";
import { takesNote } from "./takes.ts";
import {
  AddKey,
  ByteRate,
  Count,
  Duration,
  EntryId,
  FEEDBACK_IMAGE_BYTES,
  FEEDBACK_IMAGES_COUNT,
  GroupWant,
  Instant,
  NoticeId,
  Now,
  Owner,
  Folder,
  Path,
  Pause,
  Pin,
  ProfileGroupId,
  ProfileKey,
  Revision,
  SearchKey,
  SiteKey,
  Tallied,
  TaskId,
  TaskWant,
  TrashId,
  WhenDone,
  Offset,
} from "./base.ts";
import {
  DefaultsLayer,
  DefaultsLayerPatch,
  Layer,
  LayerPatch,
  PlainLayer,
  PlainLayerPatch,
  ProfileLayer,
  ProfileLayerPatch,
  TypeLayer,
  TypeLayerPatch,
} from "./choices.ts";
import {
  annotate,
  anyOf,
  arr,
  checked,
  enumOf,
  type Field,
  type Fields,
  SiteJson,
  OwnJsonObject,
  literal,
  reqDescribed,
  nullOr,
  oneOf,
  opt,
  optDescribed,
  pair,
  struct,
  tagged,
  vstruct,
  vtagged,
  No,
  Yes,
  OwnText,
  SiteText,
} from "./codec.ts";
import { TipId } from "./features.ts";
import { AiAnswerId, AiColour, AiTold, TextsOk, Translator } from "./texts.ts";
import { TorrentPriority, TorrentSharing, TorrentTracker } from "./torrents.ts";
import {
  AddMany,
  AddOne,
  DefaultsMany,
  DeviceOne,
  OwnFolderOne,
  FoundFileOne,
  BesideFileOne,
  TextModelOne,
  AiServiceOne,
  AiChatOne,
  AiAnswerOne,
  TorrentCategoryOne,
  TorrentOne,
  ItemMany,
  ItemOne,
  DiagnosticsOne,
  FeedbackOne,
  ImportOne,
  ResetOne,
  VoteOne,
  ProfileGroupMany,
  ProfileGroupOne,
  ProfileMany,
  ProfileOne,
  QueueOne,
  RemovableRef,
  ResultOne,
  SignInMany,
  SignInOne,
  GateOne,
  SiteOne,
  TaskMany,
  TaskOne,
  TranscriptFormat,
  WhichTranscript,
} from "./refs.ts";
import { ImportFailed, ImportGroup, ResetPart } from "./codes.ts";
import {
  ChoiceKey,
  type HotkeyRefusal,
  HowMany,
  IconCode,
  Input,
  LibraryType,
  OutputCode,
  SignInMode,
  SignInUse,
  settingFields,
  settingKeyMessages,
  EncoderId,
  Kind,
  ThemeId,
  AccentHue,
  Contrast,
  Glass,
  TextSize,
} from "./values.ts";

// ---- Rows and writables.

interface Row {
  readonly spec: Field;
  readonly patch: Field;
}
type Rows = { readonly [k: string]: Row };
// Each row may carry the description a client shows beside its field.
// Required in the spec; a patch may leave it out but never unset it.
const req = <F extends Field>(f: F, d?: string) => ({
  spec: reqDescribed(f, d),
  patch: optDescribed(f, d),
});
// Optional in the spec; `null` in a patch unsets it.
const unsettable = <F extends Field>(f: F, d?: string) => ({
  spec: optDescribed(f, d),
  patch: optDescribed(nullOr(f), d),
});
// Set once: a patch that changes it is refused for that ref; one equal to
// the stored value is unchanged, so writing back what was read is never refused.
const fixed = <F extends Field>(f: F, d?: string) => ({
  spec: optDescribed(f, d),
  patch: optDescribed(f, d),
});
// A layer of choices: `null` clears the whole layer, `null` inside unsets one choice.
const layer = <L extends Field, P extends Field>(l: L, p: P) => ({
  spec: opt(l),
  patch: opt(nullOr(p)),
});

type Specs<R extends Rows> = { readonly [K in keyof R]: R[K]["spec"] };
type Patches<R extends Rows> = { readonly [K in keyof R]: R[K]["patch"] };
type Opts<I extends Fields> = { readonly [K in keyof I]: ReturnType<typeof opt<I[K]>> };

const writable = <const R extends Rows, const I extends Fields>(rows: R, intents: I) => {
  const rowsOf = (k: "spec" | "patch") =>
    Object.fromEntries(Object.entries(rows).map(([n, r]) => [n, r[k]]));
  const opts = Object.fromEntries(Object.entries(intents).map(([n, f]) => [n, opt(f)])) as Opts<I>;
  const specFields = rowsOf("spec") as Specs<R>;
  const patchFields = { ...(rowsOf("patch") as Patches<R>), ...opts };
  // Both keep, on the read side, what a newer core added, so an older
  // client's write-back (decode.ts, `writeBack`) loses nothing.
  return {
    spec: vstruct(specFields),
    patch: vstruct(patchFields),
    specFields,
    patchFields,
    intents: Object.keys(intents) as Array<keyof I & string>,
  };
};

// Use current versions: the unended tasks reached read every layer at the
// current versions, up to `to`, the pin the caller was shown, so a version
// made since it looked is never read without being seen.  Nothing lowers a pin.
const UseCurrent = struct({ to: Pin });
// Clears notices this record carries, such as the import's; the queue's also
// takes `star_ask:starred`, Star on GitHub's own id, which ends star asks for good,
// and `tip:<id>` of any tip, due or not, as a page that told of its feature sends.
const dismiss = { dismiss: arr(NoticeId) };
// ARCHITECTURE.md, Choices, profiles and settings, "Configuration as code".
const created = { new: Yes, adopt: Yes };
// Opens a file in its usual app, or, as `ask`, in one the person at the computer picks.
const OpenHow = anyOf([Yes, tagged("ask", {})]);

// `once`, or a subscription: `every` fixes the interval, absent adapts it.
// `at`: the add's start time, before which none of its tasks starts making
// anything, one tried again included; null or absent, none.  Its links are
// still looked up at once, so a question or a sign-in asks while the person
// is there.  Its tasks wait on the hold `starts_at`, which Start now passes;
// a task that is active when it is set goes on, and a time already past
// holds nothing.
const startTime =
  "The start time: none of its downloads starts before it, though their links are looked up at once";
export const Schedule = oneOf([
  vtagged("once", { at: optDescribed(nullOr(Instant), startTime) }),
  vtagged("repeat", { every: opt(Duration) }),
]);

// How many entries a write that takes a list keeps, as the core can tell
// before it runs (ARCHITECTURE.md, Contract and handshake, "A write that
// takes a list past what the person saw"): `count`, at most that many,
// each list it keeps counting its entries, had ones included, since each
// kept entry gets its task; absent when nothing bounds it.  `skipped`: how
// many of the entries already listed and counted the add's duplicates
// choice skips, since Library has them under that choice, of the kind and
// parts their tasks would make, so each ends as a duplicate; absent when
// none, as under download again, so the downloads are `count` less
// `skipped`.  `known`: the count is exact, every entry it counts already
// listed, none counted from a site's total, a list's recorded total or a
// how many.  `ask`: the write needs the person's yes in its `sizeOk` slot
// (`SizeOk`).  `paused`: true when the downloads it adds wait paused
// rather than start, as the core judges what the yes does (Add without
// starting, or a pause of their add or list that holds them), so a client
// asks to add them, not to start them; absent or false, they start.
export const Size = annotate(
  struct({
    count: opt(Tallied),
    skipped: opt(Tallied),
    known: Schema.Boolean,
    ask: opt(Yes),
    paused: opt(Schema.Boolean),
  }),
  { identifier: "Size" },
);

// The person's yes to a write's size, in its `sizeOk` slot: the `Size` the
// person was shown, echoed, which covers a count at most the one seen, and
// any count when the size seen had none, since that yes was to an unknown
// number; or `true`, a yes to any size, for a client that asks without
// showing one.
export const SizeOk = anyOf([Yes, Size]);

// Entries a list's answer names: by id, or by a range of positions in the
// walk's listing, `from` and `to` inclusive, which the core resolves over
// the entries its question shows.  A range is refused past the listing
// and on a list whose positions change at each listing, such as a Mix or
// a channel (`pick_refused`).  An id may name an entry the question doesn't
// show, such as one a filter change listed past the page: the core applies
// what the answer says of it when the walk lists it, its filters still
// turning it away as any kept entry's, and lists on for the entries it keeps
// as far as the listings before that change reached, so a client keeps its
// names across a relisting instead of dropping them.
export const PickEntries = arr(anyOf([EntryId, struct({ from: Count, to: Count })]));

// An answer about which entries and how many.  Which entries are recorded
// as entry decisions, never as a choice a restart would carry; how many
// sets the `howMany` choice, which every list of the walk reads.  `keep` is
// a starting point and the entries turned from it, the entries not listed
// yet following the starting point.  The preselection: absent, or
// `{preselected}`, less `but`, which still take their places of the how
// many, and with `also`, kept outside them; the core works the
// preselection out again as the list is listed, so its how many caps the
// entries listed later, and naming one entry in both is refused.
// Everything: `{allBut}`, every entry but those named, with no how many.
// Nothing: a list of entries, only those, or `none`.  The entries it
// doesn't keep are "not picked".  `again`: kept entries to download again
// though the library has them, whose tasks take `duplicates: again` in
// their own layer; naming one the answer doesn't keep is refused.
// `howMany` answers a question that asks how many, the count left as
// prefilled where absent.  `profile` is the profile every entry the answer
// keeps reads, one for all of them: those entries, the ones listed later
// too, have tasks that read it in place of their add's,
// whichever list the add's other tasks belong to, and are screened by it;
// absent changes nothing.
// `profiles` gives shown entries another profile than that, the unticked
// ones too: a row wins over
// `profile`, and `plan` over a draft judges each shown entry by its row's,
// else by `profile` (`screened`).  `missing` is the profile the shown entries
// that the list's kind leaves none of read (the question's `missing` prompt,
// on a list); a `profiles` row wins over it, and absent or `null`, which
// takes back one a saved answer held, they are turned away.
// `sizeOk`: the person's yes
// to the answer's size, which it needs when that size asks (`SizeOk`,
// `size_unconfirmed`).  Seeing
// more of the list is the `list` intent's, never the answer's.
export const Pick = struct({
  keep: opt(
    anyOf([
      PickEntries,
      struct({ allBut: PickEntries }),
      struct({ preselected: struct({ but: opt(PickEntries), also: opt(PickEntries) }) }),
      enumOf("PickKeep", { none: "None of them" }),
    ]),
  ),
  again: opt(PickEntries),
  howMany: opt(HowMany),
  profile: opt(ProfileKey),
  profiles: opt(arr(struct({ entries: PickEntries, profile: ProfileKey }))),
  missing: opt(Schema.NullOr(ProfileKey)),
  sizeOk: opt(SizeOk),
});

// Facts the adding client states.  The session adds its device and client kind.
export const AddFacts = vstruct({
  page: opt(SiteText), // the page the extension added from
  // Which of the app's ways in made the add, where it isn't the paste box
  // alone: what usage reports count as used (core, uses.ts).
  from: opt(
    enumOf("AddFrom", {
      hotkey: "The global keyboard shortcut",
      tray: "The tray's menu",
      clipboard: "A link the clipboard watch offered",
      explore: "The built-in browser",
      explore_downloads: "The built-in browser, with Downloads open beside its page",
    }),
  ),
  // Add it again: the entry it came from, whose list's folder and library
  // type pick its task takes.
  entry: opt(EntryId),
  // A look-up: a link looked up at once to show what it holds
  // before any choice, an interactive add whose tasks wait quietly until
  // their question's first answer (ARCHITECTURE.md, Adds and
  // subscriptions, "A look-up is an add marked so").
  lookUp: opt(Yes),
  // Who a look-up is for: the pasted links (absent), the one video the
  // player plays, or a caller that shows no paste, such as the CLI or an
  // agent; the core removes the last two when their session ends
  // (ARCHITECTURE.md, Adds and subscriptions, "A look-up has one holder").
  // A client asks only for `watch`: the core decides between the paste and
  // the caller's by the session's client.
  holder: opt(
    enumOf("LookUpHolder", {
      watch: "The look-up of a video the player plays",
      caller: "The look-up of a caller that shows no paste, such as the CLI or an agent",
    }),
  ),
});

// The add's Download, on a look-up add (ARCHITECTURE.md, Adds and
// subscriptions, "A paste is one look-up add"): every top-level task of it
// that no answer beyond item or list decided gets its question's Accept,
// keeping what it preselects.  Add without starting is the same with the
// add's `want: paused` beside it; choices, a profile, versions or Back
// beside it are refused `conflict`, since it covers what the tasks ask as
// they stand.  `sizeOk`: the person's yes to the size the add's action
// showed (`SizeOk`), which stands in for the yes each list's Accept needs
// when it opens (ARCHITECTURE.md, Contract and handshake, "A write that
// takes a list past what the person saw").  An Accept refused, now or when
// its question opens, leaves that task's question to the person, in Needs
// you: now, the task's skip in the report.  With no such task, it is
// skipped `no_question`, and a write that changes nothing else is refused.
// `howMany`: how many entries each list it takes keeps, its first, or all,
// written as the add's how many in the same write, so every list of it,
// one whose question opens later included, keeps that many; absent, each
// keeps what its question preselects.  `again`: as an add's, a look-up
// whose item a task in Downloads already makes starts too, and one whose
// item is in Downloads or had makes another copy; absent, the first is
// skipped `in_downloads` and stays looked up.  `startAt` and `speedLimit`:
// the add's own (`schedule`, `speedLimit`), null for none, written in the
// same write, so a Download refused, or that covers nothing, moves neither.
// They are the add's, so they reach a download of it another Download
// started before too.
const AddAccept = struct({
  sizeOk: opt(SizeOk),
  howMany: opt(HowMany),
  again: opt(Yes),
  startAt: opt(nullOr(Instant)),
  speedLimit: opt(nullOr(ByteRate)),
});

// Back to ‹profile›: unsets, in the layer this record's edits
// write, the choices of the action's change list, less those in `omit`.
const Back = struct({ omit: opt(arr(ChoiceKey)) });

// ---- Texts (core, texts/): what a download and a file of the person's own
// take alike.  Each names one file, or as a set's edit every video and sound in
// it, once each: a task names its result.
//
// `makeText` starts a transcript, or joins the work under way: from the site's
// captions first, then from the sound.  One that has a text is `unchanged`,
// unless `fromSound` asks for the sound's own, which then is the one shown
// first.  `language`: what is spoken, as the person says.  Beside `fromSound`
// it stands above the site's word, and has a text that was heard in another
// language made again, the earlier one staying until the new one is there;
// else it holds only for those whose site doesn't say, and answers those that
// wait as `language_needed`.  `stop` ends all work on its texts, translations
// too.
//
// `translate` makes its shown transcript's translation into `to`, absent the
// first language, by the translator `by` or else the setting names.  One that has it whole
// is `unchanged`, so asking for many again pays for none twice; `again` makes
// it anew.  One said in that language already is `unchanged` too, its skip
// (`no_text_from`, `same_language`) saying so, and so is a text of either kind that
// is being made already (`under_way`); one of those that goes before others from
// now on is `changed` with no field named, as nothing was begun.  Where a service of the person's translates, an AI agent's is skipped
// `person_only`.
//
// Either, where it would do much (texts.ts, `TextsSize`), does nothing and is
// skipped `texts_unconfirmed` with that size, until `textsOk` covers it.  A
// size counts one item of a call, so a client sends one press as one item: a
// selection of things, or a list's, is an `item` set.  The core picks which
// file of a thing it is: the newest that has a text, else the newest.
const TextAct = enumOf("TextAct", { stop: "Stop making its text" });
const making = {
  makeText: anyOf([
    TextAct,
    vstruct({
      fromSound: optDescribed(Yes, "From the sound, whatever captions its site has"),
      language: optDescribed(OwnText, "The language spoken in it, as a BCP 47 tag"),
      textsOk: opt(TextsOk),
    }),
  ]),
  translate: vstruct({
    to: optDescribed(OwnText, "Into this language, a BCP 47 tag; absent: your first language"),
    again: optDescribed(
      Yes,
      "Anew, in place of the translation it has, one of an earlier text too",
    ),
    by: optDescribed(Translator, "By this one, whoever the `translator` setting names"),
    told: optDescribed(AiTold, "Who the person was told translates it"),
    textsOk: opt(TextsOk),
  }),
};
// Lines of a transcript, by when the first starts and the last ends, on the
// clock its passages are read on.  `to` the same as `from` is a moment: the line
// that begins in that second, else the one said last before it.
// What is said between two times: every line that reaches into them, or, where
// a line begins at `from` and one ends at `to`, those from the one to the other.
const LinesOf = struct({
  transcript: optDescribed(WhichTranscript, "Of this transcript; absent: its current one"),
  from: Offset,
  to: Offset,
});
const FilePlay = enumOf("FilePlay", { stop: "Stop playing it, which ends its paths" });
// Of the texts Arroxy makes and translates, all of the queue's (the record's
// `makingText`) or those of a set of things, such as what a list holds: `stop`
// ends them.  `again` begins anew those `unwritten` counts, no others, with a
// yes where an AI of the person's would translate (`texts_unconfirmed`);
// `dismiss` leaves them be, and the count goes.
const MakingTexts = anyOf([
  enumOf("MakingTextAct", {
    stop: "Stop making all texts",
    dismiss: "Leave those that ended without their text",
  }),
  vstruct({ again: Yes, textsOk: opt(TextsOk) }),
]);
/** How long a note of the person's own may be, in characters. */
const NOTE_MOST = 10_000;
const fileText = {
  ...making,
  // Forgets one transcript Arroxy made, from the sound or as a translation;
  // any other is skipped `not_made_here`.  It can't come back, so `noDelete`
  // refuses it.
  removeText: WhichTranscript,
  // Adds to the video's note in the folder the `notes_folder` setting names:
  // lines with their time, an answer, or a whole transcript, a translation
  // alone among them, or one with its translation; or the person's own words at a
  // moment, with the picture shown there.  Only ever adds.
  // The report's `note_saved` says where.
  saveNote: anyOf([
    struct({
      at: Offset,
      text: OwnText.check(
        Schema.isMaxCodePoints(NOTE_MOST, takesNote("note_at_most_characters", { max: NOTE_MOST })),
      ),
      picture: optDescribed(Yes, "With the video's picture at that moment, saved beside the note"),
    }),
    struct({ lines: LinesOf }),
    struct({ answer: AiAnswerId }),
    struct({
      whole: WhichTranscript,
      under: optDescribed(
        OwnText,
        "With its translation into this language, such as de, under each paragraph",
      ),
    }),
  ]),
  // Plays the file from this computer's disk for the session that asks: the
  // report gives that session alone its paths, and where it was left
  // (`RefReport`, `playback` and `leftAt`).  A file that is gone, or whose drive
  // isn't connected, is skipped `not_opened`, as is any for a client on another
  // computer; an AI agent, which has the file's path, is told `person_only`.
  // A session plays one file at a time, so another's `play` ends the one
  // before.  `stop`, as the player goes, ends it, and its paths with it.
  play: anyOf([FilePlay, Yes]),
  // Where it is left, as its player says now and then and as it stops, its
  // length once it played to the end.  Close to its end it counts as played to
  // it, and at its start as never played.  It moves no record, so nothing on a
  // list moves with it.
  leftAt: Offset,
  // false: it, or the list it is played in, is no more among what to go on with
  // (refs.ts, `ItemWhere.goOn`), until it is played again.
  goOn: No,
  // The person opened its text, which then leads what they read last
  // (refs.ts, `ItemWhere.read`); false: its thing is no more among what they read.
  // An AI agent's is skipped `person_only`.
  read: Schema.Boolean,
};

// ---- The writable records.

const taskProfile = "The profile it reads in place of its list's, else its add's";
const addProfile = "The profile its tasks read";
const taskSpeedLimit =
  "This download's own speed limit, in bytes per second, within the speed limit for downloads together";
const addSpeedLimit =
  "Its downloads' speed limit, in bytes per second, within the speed limit for downloads together";

export const TaskW = writable(
  // `choices`: the layer the task's answers, actions and edits write: its
  // add's on an add's only task (core, tasks.ts, "An add of one input"),
  // else its own.  Its record reads that same layer back.
  // `profile`: the profile the task reads in place of its list's, else its
  // add's, at the task's pin, as a list's answer gives an entry; absent,
  // the profile of the nearest list task above it that has one, else the
  // add's.  It is always the task's own: an add's
  // only task takes the add's, and setting one there is `not_settable`.
  {
    choices: layer(Layer, LayerPatch),
    profile: {
      spec: optDescribed(ProfileKey, taskProfile),
      patch: optDescribed(ProfileKey, taskProfile),
    },
    // Its own speed limit, which the tasks under a list's task follow
    // unless they have one, those the list adds later included; the add's
    // on an add's only task, as `choices`.  No choice: a profile describes
    // the result, and a speed limit isn't part of it.
    speedLimit: unsettable(ByteRate, taskSpeedLimit),
  },
  {
    want: TaskWant,
    // Retry: restarts an ended task, a cancelled one included, in a new
    // attempt epoch that makes only what is missing, and writes go.  Only
    // this restarts: go on an ended task changes nothing, so Resume over a
    // view or an agent's own write to a set never restarts what ended, and
    // every action that makes an ended task go again, Check again and
    // Download again included, sends `retry`.  A paused task keeps its
    // epoch.  A task that hasn't ended is skipped as `not_ended`, except
    // beside a new folder (`choices.folder`), which carries it on there:
    // it takes the folder now while the folder still changes, and starts
    // over there, discarding its downloaded part, only where the write
    // also sends `startOver`, so a `noDelete` call never loses a part.
    retry: Yes,
    // Get it signed in, with `retry` or `startOver`: the task's item is made
    // again going out signed in, once, which the task waits for a sign-in
    // to the site for where it has none; alone, it is skipped `not_settable`.
    signedIn: Yes,
    // Start over: on a task holding files, stops it, discards its files and
    // restarts it in a new epoch, in the folder its choices now give.
    startOver: Yes,
    // Play: the task's item, looked up and not yet fetched, played by the
    // core on its loopback server for the session that asks; the report
    // gives that session alone its playback's paths (`RefReport.playback`).
    // Only a task the player holds is playable; any other is skipped with
    // the reason: `play_not_watched`, `play_covered`, `play_lookup_failed`,
    // `play_not_a_video`, `play_no_format`, `play_not_ready` or
    // `play_too_soon`; `not_settable` where it comes beside another change
    // or from a session with no id.
    play: Yes,
    // Inherit its profile: the task reads its list's profile again, else its
    // add's, in place of the profile of its own it was given (`profile`),
    // so a later change to either reaches it.  No
    // change for a task with no profile of its own.  Beside `profile` in one
    // item the call is refused, as `conflict`.
    inheritProfile: Yes,
    // Take its skipped entries again, on an ended list task whose walks
    // turned entries away `wrong_kind`: those entries, as the kind given,
    // in a new add of the same list, which lands them in the list's folder
    // with its numbering.  Entries the walks kept aren't touched, so none
    // is fetched again.  A press takes only the entries no add an earlier
    // press made, while it exists, takes: `unchanged` when there are none,
    // and after a Retry that skipped new entries, those alone.
    // If the list changed meanwhile, an entry it no longer lists simply
    // isn't kept, and its new entries aren't taken.  On any other task,
    // `not_settable`.
    again: struct({ kind: Kind }),
    // Rework, with `retry` on a done task: a new epoch that makes the named
    // outputs again (ARCHITECTURE.md, Library, "Rework remakes").  Its
    // plan is what the result recorded it embeds and cuts, plus what the
    // task's container, embedding and SponsorBlock choices now change.
    rework: arr(OutputCode),
    tryAt: Now, // Try now
    // With `tryAt`: the sites where the person said yes to it going out as
    // their account though the site is closed to that, which may get the account
    // locked.  A download such a site holds is skipped as `account_unconfirmed`
    // where its site isn't among them, so a set's yes counts for the sites it
    // was asked for; empty, it asks for that Try now without a yes.
    accountOk: arr(SiteKey),
    // A new link to the same file, on a file's download that isn't
    // downloading now (its action's code is `new_link`).  The write answers at
    // once and the link is looked up next: the download goes on from what it
    // has, or is left as it was and holds `link_stopped`, whose `refused`
    // says why.  Where no look-up found the file yet, since its site refused
    // the link (`link_refused`, `link_refused_signed_in`), the new one takes the
    // old one's place, until one leads to the file.  Skipped as `ignored_input`
    // for what is no link Arroxy downloads, and there for one that names a list
    // too, as `ended` on a download that is done, and as `not_settable`
    // on any other or beside a Retry.
    newLink: SiteText,
    // Open: a done task's main file in its app, on the computer the core runs
    // on alone: the daemon starts the computer's own opener for a kind an app
    // only shows or plays, else reveals the file in its folder (ARCHITECTURE.md,
    // Subprocesses and files, "Open starts the computer's own opener on a
    // done task's file, for a client on the core's own computer only"); a
    // client elsewhere, or a file that can't be opened, gets `not_opened` and
    // its reason.  Beside another intent, or in an atomic call, it is refused.
    // As `ask`, Open with…: the computer asks the person at its screen which app
    // opens the file, for the same kinds alone, and `asked_on_screen` says so.
    // No client names an app, so none can pick a program for a file a site wrote.
    open: OpenHow,
    // Get subtitles for a finished download's video, as `ResultW`'s
    // `subtitles` does for its result: what a set's read offers over the
    // finished videos it holds.  Several go on as one work, which the
    // queue's pause holds, whose outcome the queue's notice
    // `subtitles_incomplete` tells; what isn't a finished video is
    // left alone.  Beside another intent, or in an atomic call, it is refused.
    subtitles: struct({ get: PlainLayer }),
    // Of the results the tasks brought (`making`).
    ...making,
    // Stop seeding, End recording: stamped on the task's current epoch, so a
    // Retry (Seed again) seeds afresh; the limit and end stay as set.
    stop: enumOf("Stop", {
      seeding: "Stop seeding now",
      recording: "End the recording now, delivering what it recorded",
    }),
    pick: Pick, // with `choices`, a question's answer
    // Save: a question's answer, its `choices` and `pick`, kept as the
    // question's saved answer (`Question.savedAnswer`) in place of what was
    // saved before, on a quiet look-up's task only (ARCHITECTURE.md, Adds
    // and subscriptions, "A paste is one look-up add").  A choice sent as the
    // question composed it, or as `accepted`, isn't kept: it follows later
    // changes.  Nothing is decided:
    // the add's Download sends it as the answer, judged then, so it reads no
    // revision and changes none.  Beside another intent, `not_settable`.
    savedAnswer: struct({ choices: opt(PlainLayerPatch), pick: opt(Pick) }),
    // A quiet look-up's tick in its paste: false leaves it out of its add's
    // Download, which removes it as Clear does.  In a paste of several, a
    // link you have or have in Downloads starts unticked; true downloads it
    // again.  On any other task, `not_settable`.
    ticked: Schema.Boolean,
    // Download the rest, on a list's task: lifts one list's budget and
    // walks it on past the entries its add decided, within the current walk
    // while the task hasn't ended, with `retry` once it has.  `entry` names
    // a nested list; absent, the task's own list.  `sizeOk`, as on a
    // list's answer: the yes it needs when its size asks.
    rest: struct({ entry: opt(EntryId), sizeOk: opt(SizeOk) }),
    // How far an open which-entries question lists its list, a look that
    // decides nothing and changes no revision: to a position (List more),
    // to its end (List all), or no further than it has (Stop listing).
    // List more and List all list again after a page failed, and Stop
    // listing clears it.  While the first page lists, skipped as
    // `question_pending`; beside an answer, Retry or Start over, as
    // `not_settable`.  With no such question
    // open, skipped as `no_question`.
    list: anyOf([
      struct({ to: Count }),
      enumOf("ListTo", { all: "List to the list's end", stop: "List no further" }),
    ]),
    // A question's Discard, which the core decides when it runs: before any
    // answer and before any output started, it removes the task, and its
    // add once no task of it is left; after either, it is the answer that
    // leaves every prompt as preselected, turns the asked extras off and,
    // on a list, keeps none of the page.  Beside another intent,
    // `not_settable`.
    discard: Yes,
    versions: UseCurrent,
    back: Back,
    ...dismiss,
  },
);

// A result's writable side: no spec, since what it holds is what Arroxy
// delivered and relocated, only intents.
const GettingTextAct = enumOf("GettingTextAct", {
  stop: "Stop getting all of it",
  again: "Ask again for those that didn't get all their subtitles",
});

export const ResultW = writable(
  {},
  {
    // Find it, on a result whose file isn't where Arroxy recorded it:
    // without `file`, the core searches the folders it looks in now
    // (`find_it`); with one, the file on the core's computer the user
    // points at (`pick_result_file`) or picks from the candidates
    // (`use_this_file`), which the core checks and relocates the result's
    // missing media file to, and whose folder it looks in from then on
    // (`look_in_added`).  A file is taken from a session of the core's own
    // computer only (`this_device_only`).  The report answers each file it
    // relocated with `file_relocated`, how it matched, and `file_differs`
    // beside a file that matched only the user's pick; one it didn't with
    // `not_located`, its name's candidates or why it couldn't look, and
    // offers `pick_result_file` and a `use_this_file` per candidate.
    // Refused in an atomic call: a relocation writes outside its rollback.
    locate: struct({ file: opt(Path) }),
    // Get the transcript: asks the item's site for its captions in the
    // language spoken, no picture or sound, and keeps their text with the
    // result.  It shows in no list of downloads: the result's
    // `transcriptGetting` says how it goes, and `transcripts` or
    // `transcriptChecked` how it ended.  One goes on at a time, so a second
    // `get` is `unchanged`, as is a `stop` with none going on.  `stop` ends
    // Get subtitles too (action `stop_text`).
    //
    // Save writes the kept text beside the result's file, asking no site:
    // `file_saved` says where, and `not_saved` why it couldn't.  The same
    // text in the same format has one file, however often it is asked.
    transcript: anyOf([
      enumOf("TranscriptAct", {
        get: "Get it from the item's site",
        stop: "Stop getting it",
      }),
      struct({
        save: TranscriptFormat,
        which: optDescribed(WhichTranscript, "Of this transcript; absent: its current one"),
        under: optDescribed(
          OwnText,
          "With its translation into this language, such as de, under each line or paragraph; in lrc, which holds one line at a time, after it",
        ),
      }),
    ]),
    // Get subtitles: asks the item's site for subtitles alone, as Get the
    // transcript does, whose text is kept too, and puts files of them beside
    // the result's.  `get` holds choices about subtitles only, any other
    // skipped `not_settable`; what it leaves out is as the profile its
    // download used and your defaults say, whatever that download chose for
    // itself.  Where those have subtitles off, or inside the file, they come
    // as files: only `embed.subtitles` said here puts them inside, which makes
    // the finished file again from itself and deletes the one before
    // (`noDelete`).  A file that can't be made again, as one another program
    // changed, stays as it is, and the rest that was asked still comes.
    // The download's own choices stay as they are.  A file it has
    // in the format asked isn't got again.  `unchanged` while its file is
    // away, as the action's `unavailable` says.
    subtitles: struct({ get: PlainLayer }),
    // Open: the result's media file in its app, as `TaskW`'s `open` opens a
    // done task's, so a result whose task was removed still opens; on the
    // core's own computer only, with `not_opened` and its reason otherwise.
    // Beside another intent, or in an atomic call, it is refused.
    open: OpenHow,
    ...fileText,
  },
);
// Of a set of things, whichever of them have a file Arroxy can read.
// The person's word that they played a thing to its end, or, false, that they
// never did; on a list, of all it holds.  It says how far they are, not what
// they played last, so what to go on with passes it over (refs.ts,
// `ItemWhere.goOn`).  It moves no record.
const played = { played: Schema.Boolean };
export const ItemsW = writable({}, { ...making, makingText: MakingTexts, ...played });

export const AddW = writable(
  {
    inputs: req(arr(Input), "What to download, such as a link"), // never changed once created
    // The profile the add resolved when it was made; `add` without one
    // gives each link its site's profile, else the session device's
    // (ARCHITECTURE.md, Adds and subscriptions, "Which profile a link
    // gets").  Writing it covers every link, a site's profile included,
    // and moves its tasks' pins to current, as `versions` does.
    profile: {
      spec: reqDescribed(ProfileKey, addProfile),
      patch: optDescribed(ProfileKey, addProfile),
    },
    choices: layer(Layer, LayerPatch),
    // The speed limit its tasks follow unless they, or a list's task above
    // them, have one (TaskW's `speedLimit`).  A paste's goes, as its start
    // time does, once its last download is removed.
    speedLimit: unsettable(ByteRate, addSpeedLimit),
    schedule: unsettable(
      Schedule,
      "Once, or repeat: a subscription, checked every `every` milliseconds, or at a pace the core adapts",
    ), // absent or null: once
    // Absent: when it became a subscription.
    start: fixed(Instant, "A subscription's start: entries from before it are left out"),
  },
  {
    want: GroupWant,
    versions: UseCurrent,
    back: Back,
    accept: AddAccept,
    // Takes back the profile it was given: each link gets what its line
    // gives, as an add that names none, and follows it while the paste waits
    // for its Download.  Refused as `not_settable` once any of it is past
    // that, and beside `profile`, `remember` or `accept` as `conflict`.
    inheritProfile: Yes,
    // Remember for its sites: the add's profile, the one this patch names
    // or else the one it has, becomes the profile of each site its links
    // are at, in this same write, so the add and its sites never disagree
    // halfway (settings.ts, "A site's record").
    remember: Yes,
    // On a paste: removes its links still looked up, its started
    // downloads kept, the add going with its last task; a paste the person
    // changed (a link unticked, one they have ticked, an answer saved) is
    // set aside instead, and the report offers its Undo (`restore_paste`)
    // until a time the core sets (ARCHITECTURE.md, Adds and subscriptions,
    // "A paste is one look-up add").  Beside another intent, `conflict`.
    clear: Yes,
    // Undo, on a paste set aside: brings it back as it was, and removes the
    // links of the device's paste waiting now, as Clear would.  Once its
    // time ran out, skipped `undo_expired`.  Beside another intent,
    // `conflict`.
    restore: Yes,
    ...created,
    ...dismiss,
  },
);

// `retryTool` clears a tool's repeated failures and sets it up again, which
// releases every step waiting on it (codes.ts, action `retry_tool`).
// `update`: a version downloads that offered update for the app to install
// (action `update`), null stops its download (`cancel_update`).
// `lookForUpdate` looks for a newer Arroxy now (action `look_for_update`); a
// client sends it when a person opens the page that says whether Arroxy is up
// to date.  `unchanged`, with no new look, for ten minutes after a look
// some feed answered, a minute after any other; asked for during a look, it is
// that look; on a route that is down it looks once that is up.  What it finds
// comes on the queue's record, whose `updateLookedAt` then moves.
// `switchToInstalled` and `newFile`: that version for Windows' portable
// version, which takes no `update` (actions `switch_to_installed`,
// `download_new_file`).
export const QueueW = writable(
  {
    // Sleep when done: once the queue is done for now, the app on the
    // core's own computer puts it to sleep after a countdown any client can
    // cancel by unsetting it.  Kept for this run of the core only, so a
    // relaunch never sleeps the computer; offered only while that app is
    // connected (the record's `whenDoneUnavailable`).
    whenDone: unsettable(WhenDone, "What the computer does once downloads are done"),
  },
  {
    want: GroupWant,
    // Sent by the app when the record's `sleepAt` comes: taken only while
    // `whenDone` is `sleep`, the queue is done for now and `sleepAt` came
    // less than half a minute ago.  Taking it unsets `whenDone` in the same
    // step, so a Cancel sent a moment earlier always wins, and one
    // countdown sleeps the computer once.  The app puts its computer to
    // sleep only once it is taken; otherwise skipped `not_sleeping`.
    sleep: Yes,
    // Sent by the app while a video plays in it, not while it is paused,
    // and null once none does: the queue isn't done for now meanwhile.  It
    // goes with the app's session.
    playing: nullOr(Yes),
    // `stop` ends the getting of every finished download's text (action
    // `stop_text`).  `again` asks once more, with the choices given then, for
    // the videos the last Get subtitles for several left without some
    // (notice `subtitles_incomplete`); `unchanged` where it left none.
    gettingText: GettingTextAct,
    makingText: MakingTexts,
    retryTool: OwnText,
    // Tests a graphics card's encoder again (action `test_encoder`).
    testEncoder: EncoderId,
    // Drops an encoder's row from the `encoders` setting as it is when the
    // write arrives, giving back Arroxy's numbers (action `restore_encoder`).
    restoreEncoder: EncoderId,
    update: nullOr(OwnText),
    lookForUpdate: Yes,
    // Sent as a window shows the due tip (codes.ts, notice `tip`): its day is
    // spent from then, never before a person could see it.
    tipShown: TipId,
    switchToInstalled: OwnText,
    newFile: OwnText,
    ...dismiss,
  },
);

type SK = keyof typeof settingFields;
const settingW = <K extends SK>(k: K) =>
  writable(
    { value: unsettable(settingFields[k], settingKeyMessages[k]) },
    { adopt: Yes, ...dismiss },
  );
// `routeOk`: the person's yes to this change, without which an AI agent's
// write over MCP is skipped as `route_unconfirmed`.  The MCP adapter
// gives it once the person says yes in the host's form, never on the agent's
// word; no other client needs it.
// `ifAnswers`: a link whose site is asked once through the new route, which is
// set only if it answers.  `goBack`: the route as it was before such a write
// changed it, which the core keeps, so no action carries an earlier proxy's
// password.
const routeW = writable(
  { value: unsettable(settingFields.route, settingKeyMessages.route) },
  {
    adopt: Yes,
    routeOk: Yes,
    goBack: Yes,
    ifAnswers: OwnText.annotate({
      description:
        "A link: its site is asked once through this route, which is set only if the site answers",
    }),
    ...dismiss,
  },
);
// `reportsOk`: the same for a write of `usage_reports` that may let usage
// reports go out, skipped as `reports_unconfirmed` without it.
const reportsW = writable(
  { value: unsettable(settingFields.usage_reports, settingKeyMessages.usage_reports) },
  { adopt: Yes, reportsOk: Yes, ...dismiss },
);
// `termsOk`: the same for any write of `terms`, skipped as `terms_unconfirmed`
// without it.
const termsW = writable(
  { value: unsettable(settingFields.terms, settingKeyMessages.terms) },
  { adopt: Yes, termsOk: Yes, ...dismiss },
);
// `limitsOk`: the same for a write that has a site asked for more than now,
// skipped as `limits_unconfirmed` without it.
const otherSitesW = writable(
  { value: unsettable(settingFields.other_sites, settingKeyMessages.other_sites) },
  { adopt: Yes, limitsOk: Yes, ...dismiss },
);
// `foundOk`: the same for a write that sets a tool's own file, which the core
// takes only for a copy it found and offers, skipped as `person_sets_tool`
// without it.
const toolW = <K extends ToolKey>(k: K) =>
  writable(
    { value: unsettable(settingFields[k], settingKeyMessages[k]) },
    { adopt: Yes, foundOk: Yes, ...dismiss },
  );
type ToolKey = Extract<SK, `tools.${string}`>;
// `routeOk`: as `routeW`'s, for the way torrents go out by, skipped as
// `torrent_way_unconfirmed` without it.
const torrentWayW = <K extends TorrentWayKey>(k: K) =>
  writable(
    { value: unsettable(settingFields[k], settingKeyMessages[k]) },
    { adopt: Yes, routeOk: Yes, ...dismiss },
  );
type TorrentWayKey = "torrents.connection" | "torrents.proxy";
// The person's yes to what an AI agent's change ends, skipped as `sharing_unconfirmed`
// without it: how many they were shown, which covers that many at most.
const SharingOk = annotate(Tallied, {
  description: "How many torrents the person agreed to stop sharing",
});
const torrentSharingW = writable(
  {
    value: unsettable(settingFields["torrents.sharing"], settingKeyMessages["torrents.sharing"]),
  },
  { adopt: Yes, sharingOk: SharingOk, ...dismiss },
);
export const SettingW = {
  ...(Object.fromEntries(
    (Object.keys(settingFields) as Array<SK>).map((k) => [k, settingW(k)]),
  ) as {
    readonly [
      K in Exclude<
        SK,
        "route" | "usage_reports" | "terms" | ToolKey | TorrentWayKey | "torrents.sharing"
      >
    ]: ReturnType<typeof settingW<K>>;
  }),
  "tools.yt-dlp": toolW("tools.yt-dlp"),
  "tools.gallery-dl": toolW("tools.gallery-dl"),
  "tools.ffmpeg": toolW("tools.ffmpeg"),
  "torrents.connection": torrentWayW("torrents.connection"),
  "torrents.proxy": torrentWayW("torrents.proxy"),
  "torrents.sharing": torrentSharingW,
  route: routeW,
  other_sites: otherSitesW,
  usage_reports: reportsW,
  terms: termsW,
};

export const Cookie = struct({
  name: OwnText,
  value: OwnText,
  domain: OwnText,
  path: OwnText,
  expires: opt(Instant),
  secure: opt(Schema.Boolean),
  httpOnly: opt(Schema.Boolean),
});
// The sources that push their cookies to the core.
export const PushSource = enumOf("PushSource", {
  explore: "Explore, in the desktop app",
});
// Which source a site's sign-in comes from; the sources themselves (the
// cookies.txt file, the Browser and its profile) are global settings.
export const SignInW = writable(
  {
    // Absent: the sign_in_mode setting.
    mode: unsettable(SignInMode, "Where its cookies come from"),
    // When downloads from the site go out signed in; absent: the
    // sign_in_use setting.
    use: unsettable(SignInUse, "When downloads from this site use the sign-in"),
  },
  {
    // Write-only: values go in here and out only to a run's copy; no read
    // returns them.  A push replaces its source's cookies for the hosts of
    // the sign-ins its ref names: one site's, a set's `ids`, or with no
    // `ids` every host, as Explore hands over its whole jar; each site's
    // sign-in reads the cookies for its hosts.  A site whose sign-in was
    // removed or turned Off since keeps none of Explore's, and the report
    // skips it `cleared_here` until Explore pushes none for it.
    push: struct({
      source: PushSource,
      cookies: arr(Cookie),
      userAgent: opt(OwnText),
    }),
    adopt: Yes,
    ...dismiss,
  },
);

// A global keyboard shortcut, the same on every OS: `primary` is Cmd on
// macOS and Ctrl elsewhere, `alt` is Option on macOS.  The key is a letter,
// a digit, F1 to F24 or one of the named keys.
const namedKeys = [
  "Space",
  "Tab",
  "Enter",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Up",
  "Down",
  "Left",
  "Right",
];
export const HotkeyKey = OwnText.check(
  Schema.makeFilter(
    (k: string) => /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4]))$/.test(k) || namedKeys.includes(k),
    takesNote("hotkey_key", { keys: namedKeys.join(", ") }),
  ),
);
// Keys the system or other apps already use with primary and shift alone,
// which the other rules in `hotkeyRefusal` let through: Cmd on macOS, Ctrl
// elsewhere.
// `os`: only on that OS.
const otherAppsKeys: Readonly<Record<string, { why: HotkeyRefusal; os?: HotkeyOs }>> = {
  Z: { why: "redo" },
  "3": { why: "screenshot", os: "mac" },
  "4": { why: "screenshot", os: "mac" },
  "5": { why: "screenshot", os: "mac" },
  T: { why: "reopenTab" },
  V: { why: "plainPaste" },
};
/** The OS a global shortcut is for, where it decides what the shortcut may take. */
export type HotkeyOs = "mac" | "windows" | "other";
/**
 * What may join primary in a global shortcut on `os`: Shift, and Alt or
 * Option except on Windows, where Ctrl with Alt types as AltGr.
 */
export const hotkeyCompanions = (os?: HotkeyOs): ReadonlyArray<"shift" | "alt"> =>
  os === "windows" ? ["shift"] : ["shift", "alt"];
/**
 * Why a global shortcut would take keys other apps need, since it takes
 * its keys from every app: `typing`, a key with Shift or
 * nothing; `primaryAlone`, Cmd or Ctrl alone with a key, as other apps'
 * own commands are, such as copy and paste; `altAlone`, Alt or Option
 * without Cmd or Ctrl, which types characters on macOS and opens menus
 * elsewhere; `redo`, `reopenTab` and `plainPaste`, Cmd or Ctrl and Shift
 * with Z, T and V; on macOS, `screenshot`, Cmd, Shift and 3 to 5; on
 * Windows, `altGr`, Ctrl and Alt together. Undefined for keys it may
 * take: F1 to F24 with anything or nothing, any other key with primary
 * and its `hotkeyCompanions` but those. With no `os`, only the rules every
 * OS shares.
 */
export const hotkeyRefusal = (
  h: { readonly key: string; readonly modifiers: ReadonlyArray<string> },
  os?: HotkeyOs,
): HotkeyRefusal | undefined => {
  if (/^F\d+$/.test(h.key)) return undefined;
  const primary = h.modifiers.includes("primary");
  const alt = h.modifiers.includes("alt");
  const shift = h.modifiers.includes("shift");
  if (!primary) return alt ? "altAlone" : "typing";
  if (!shift && !alt) return "primaryAlone";
  if (alt) return hotkeyCompanions(os).includes("alt") ? undefined : "altGr";
  const taken = otherAppsKeys[h.key];
  return taken !== undefined && (taken.os === undefined || taken.os === os) ? taken.why : undefined;
};
export const Hotkey = annotate(
  checked(
    struct({
      // A client reads a key a newer core takes as it came.
      key: pair(HotkeyKey, OwnText),
      modifiers: arr(
        enumOf("HotkeyModifier", {
          primary: "Cmd on macOS, Ctrl elsewhere",
          shift: "Shift",
          alt: "Alt, Option on macOS",
        }),
      ),
    }),
    Schema.makeFilter(
      (h: { readonly key: string; readonly modifiers: ReadonlyArray<string> }) =>
        hotkeyRefusal(h) === undefined,
      takesNote("hotkey"),
    ) as never,
  ),
  { identifier: "Hotkey" },
);

const Theme = enumOf("Theme", { system: "As the system", light: "Light", dark: "Dark" });
// The search engine Explore sends a typed search to; the addresses
// are the window's.
const SearchEngine = enumOf("SearchEngine", {
  duckduckgo: "DuckDuckGo",
  brave: "Brave Search",
  google: "Google",
  bing: "Bing",
  youtube: "YouTube",
});
const DownloadsSide = enumOf("DownloadsSide", { right: "On the right", left: "On the left" });
const DownloadsPosition = enumOf("DownloadsPosition", {
  beside: "Beside the site, which narrows",
  over: "Over the site, which keeps its width",
});
const sidebarScreenNames = {
  downloads: "Downloads",
  torrents: "Torrents",
  library: "Library",
  transcripts: "Transcripts",
  profiles: "Profiles",
  sites: "Sites",
  explore: "Explore",
  agents: "Agents",
} as const;
// The screens a window's sidebar lists, by id, in the order Arroxy ships.
export const SidebarScreen = enumOf("SidebarScreen", sidebarScreenNames);
export const sidebarScreens = Object.keys(sidebarScreenNames) as ReadonlyArray<
  typeof SidebarScreen.strict.Type
>;
const { downloads: _downloads, ...hideableScreens } = sidebarScreenNames;
// What a sidebar can hide: never Downloads, which counts what waits for the
// person, nor Settings, which shows an entry again.
export const SidebarHideable = enumOf("SidebarHideable", {
  ...hideableScreens,
  coming: "Coming soon",
  can_do: "What Arroxy can do",
  feedback: "Feedback",
  community: "Discord and Telegram",
});
const Zoom = Schema.Int.check(
  Schema.isBetween({ minimum: 50, maximum: 300 }, takesNote("zoom_percent", { min: 50, max: 300 })),
);
// The most a device keeps on the download bar: with its own that is four in a
// row, as many names as a narrow window still shows.
export const QUICK_PROFILES = 3;
const QuickProfiles = checked(
  arr(ProfileKey),
  Schema.isMaxLength(QUICK_PROFILES, takesNote("quick_profiles", { most: QUICK_PROFILES })),
);
// What a device's preferences are when unset, as Arroxy ships them.
export const DeviceShipped = struct({
  theme: opt(Theme),
  lightTheme: opt(ThemeId),
  darkTheme: opt(ThemeId),
  contrast: opt(Contrast),
  textSize: opt(TextSize),
  clipboardWatch: opt(Schema.Boolean),
  closeToTray: opt(Schema.Boolean),
  hotkeyOn: opt(Schema.Boolean),
  hotkey: opt(Hotkey),
  zoom: opt(Zoom),
  notifications: opt(Schema.Boolean),
  searchEngine: opt(SearchEngine),
  downloadsSide: opt(DownloadsSide),
  downloadsPosition: opt(DownloadsPosition),
  sidebarOrder: opt(arr(SidebarScreen)),
  sidebarHidden: opt(arr(SidebarHideable)),
  searchOn: opt(SearchKey),
  namesOn: opt(SearchKey),
  quickProfiles: opt(QuickProfiles),
});

// A device's own preferences; settings are only the core's.  Unset, each
// is the value Arroxy ships, which the device's record shows.
export const DeviceW = writable(
  {
    name: req(OwnText, "Its name"),
    // Never a removed profile: making one active is refused per ref.  A
    // device always has one, so it is set, never unset.
    activeProfile: req(ProfileKey, "Its profile, which new downloads use"),
    theme: unsettable(Theme, "Light, dark or as the system"),
    lightTheme: unsettable(ThemeId, "The theme its windows take while light"),
    darkTheme: unsettable(ThemeId, "The theme its windows take while dark"),
    contrast: unsettable(Contrast, "How far words and lines stand out"),
    // Unset, the theme's own accent, so nothing is shipped for it.
    accent: unsettable(AccentHue, "The hue of its own accent colour, in place of the theme's"),
    // Unset, the theme's own: all of it in Aurora, none in another.
    glass: unsettable(Glass, "How much its windows are made of glass"),
    // Unset, Arroxy's own, Inter, so nothing is shipped for it; a letter the
    // font lacks is drawn in Arroxy's own fonts, as is all text where the
    // device has no such font.
    font: unsettable(OwnText, "Its font: system, or the name of one installed on the device"),
    textSize: unsettable(
      TextSize,
      "The size of its text, in pixels, without its buttons and icons",
    ),
    // BCP 47; the user's own pick.
    language: unsettable(OwnText, "Its language, such as en or uk"),
    // The OS locale the device's own app reports at session start, which an
    // add resolves when no language is set; the CLI and MCP send none.
    locale: unsettable(OwnText, "The locale its app reports, such as en-US"),
    clipboardWatch: unsettable(Schema.Boolean, "Watch the clipboard for links"),
    closeToTray: unsettable(Schema.Boolean, "Closing the window keeps the app in the tray"),
    hotkeyOn: unsettable(Schema.Boolean, "Its global keyboard shortcut adds the copied link"),
    hotkey: unsettable(Hotkey, "Its global keyboard shortcut"),
    zoom: unsettable(Zoom, "The window's zoom, in percent"),
    notifications: unsettable(Schema.Boolean, "Notify when downloads need a person"),
    searchEngine: unsettable(SearchEngine, "Explore's search engine"),
    // Its profile for every link, each line of the sites' and kinds' asleep.
    oneProfile: unsettable(
      Schema.Boolean,
      "Every link gets its profile, but where that takes nothing of what the link holds",
    ),
    downloadsSide: unsettable(DownloadsSide, "The side of Explore's page its Downloads stand on"),
    downloadsPosition: unsettable(
      DownloadsPosition,
      "Whether its Downloads stand beside Explore's page or over it",
    ),
    // A screen it doesn't name, such as one a later version brings, stands
    // after the one it follows as Arroxy ships them.
    sidebarOrder: unsettable(
      arr(SidebarScreen),
      "The screens its window's sidebar lists, from the top",
    ),
    // A hidden one still opens from wherever something leads to it.
    sidebarHidden: unsettable(arr(SidebarHideable), "What its window's sidebar leaves out"),
    searchOn: unsettable(SearchKey, "The search its typed words go to"),
    namesOn: unsettable(SearchKey, "The search a list of names goes to"),
    // The profiles the download bar shows beside its own, in this order, each
    // picked with one press; empty for none.  A removed one is refused, and
    // one removed later is left out until it is back.  Its own may be among
    // them, for the day it has another.
    quickProfiles: unsettable(
      QuickProfiles,
      "The profiles kept on the download bar beside its own, in order, at most 3",
    ),
  },
  {
    ...dismiss,
    // What the core can't see and usage reports name, as `AddFacts.from` is
    // for an add: it changes nothing, so its report says `unchanged`.
    opened: optDescribed(
      enumOf("DeviceOpened", {
        explore: "Explore, the desktop app's browser",
        go_on: "Something the Library says to go on with",
      }),
      "What its person just opened, for usage reports, if they are on; nothing keeps it",
    ),
  },
);

// A site's own settings, apart from its sign-in, so signing out never
// forgets them and forgetting them never signs out.  `profile`: the profile
// its links get when an add names none, above the device's own profile;
// `null` forgets it.  `off`: its links go by the next line, and it keeps its
// profile, a removed one too.  A removed profile is refused per ref while it
// is on; removing a profile switches it off on every site that named it
// (settings.ts, "Removing a profile").
export const SiteW = writable(
  {
    profile: unsettable(ProfileKey, "The profile its links get when an add names none"),
    // The profile is kept but its links go by the next line.  Off by itself
    // once its profile is removed; set again with a profile, it is on.
    off: unsettable(Yes, "Keep its profile, but don't use it"),
  },
  {},
);

// ---- Payloads of the write calls.

// The add's spec, as AddW declares it, plus what only `add` takes.  Each
// input becomes a task at once; a subscription's `start` defaults to this
// call's time; `profile` absent gives each link what its line gives
// (`ProfileFrom`).
const { profile: _profile, ...addSpec } = AddW.specFields;
// The person's yes to each server that a folder or file of the call, or of what
// its Get all that is missing adds again, is on by the server's own address
// (`\\server\share`), by the name the refusal `server_unconfirmed` (calls.ts)
// gave.  An AI agent's call over MCP needs it
// on Windows, which signs in to a server at the first look, for one Arroxy
// has never used; the MCP adapter drops one the agent wrote and asks the
// person.  No other call takes notice of it.  A call's own, never an action's.
export const serverOk = optDescribed(
  arr(OwnText),
  "The servers, by name, that the person allowed this call to use; one an agent writes itself is dropped",
);
export const addPayload = {
  key: optDescribed(
    AddKey,
    "Your own key for this add: the same key again never adds twice; absent, the core makes one",
  ),
  ...addSpec,
  profile: optDescribed(
    ProfileKey,
    "Name one only when the person picked it: it holds for every link here; absent, each link gets its site's, its kind's or else the device's",
  ),
  want: optDescribed(GroupWant, "Whether its downloads run or wait paused; absent: run"), // the add's own
  // Written on each task it creates: Download now in one call.
  taskWant: optDescribed(Now, "now: each download it makes starts at once, beside the queue"),
  facts: optDescribed(
    AddFacts,
    "What the client knows of its links: the page they came from, a list's entry, or that it is a look-up and whose",
  ),
  // Remember for its sites, as the add's edit takes it: the add's profile
  // becomes each of its links' sites' own, in the same call.
  remember: optDescribed(Yes, "true: each link's site keeps the add's profile as its own"),
  // The pin `plan` showed, so the add reads what the card showed; at most
  // current.  Absent: current.
  pin: optDescribed(
    Pin,
    "The pin plan showed, so the add reads profiles and defaults as the plan did; absent: current",
  ),
  // For an action's add (Add it again, Add the earlier entries): the
  // revision of the record it was read from, so a stale button is refused.
  revision: optDescribed(
    Revision,
    "For an action's add: the revision of the record it was read from, so a stale one is refused",
  ),
  // Add it again: a link whose item a task in Downloads already makes
  // (`InputPlan.verdict`'s `in_downloads`) is added all the same; absent,
  // such a link is skipped `in_downloads`, naming that task, unless the add
  // is a look-up, which starts nothing.  A link whose item is in Downloads
  // or had gets its own duplicates choice `again`, so its task makes another
  // copy, a link naming both while its task's plan takes its item or asks
  // which; a list's entries keep theirs.
  again: optDescribed(
    Yes,
    "true: a link a download in Downloads already makes, or that you have, is downloaded again as another copy; absent, one in Downloads is skipped and one you have follows the duplicates choice. A list's entries follow the duplicates choice either way: set duplicates to again to copy them all, or set entries to ask and name some in the again of the list question's answer",
  ),
  // As `edit`'s: refused whole, as `would_delete` at each input, when the
  // add remakes a downloaded file in place, sending the old one to the
  // trash (an action on a result the core sorts in place).  A copy goes.
  noDelete: optDescribed(
    Yes,
    "true: refused whole, as would_delete, if the add changes a downloaded file in place",
  ),
} as const;
// `page`: a client that can't take every task of a big add asks for its
// first `limit` (the MCP adapter, whose result is kept small), in `find`'s
// words.  The answer's `made` then counts them all and gives the ref that
// lists them.  Without `page` the answer holds every task, since the CLI,
// the tray and Paste follow each one of them, and nothing changes for them.
export const AddPayload = struct({
  ...addPayload,
  page: optDescribed(
    struct({ limit: Count }),
    "Answer only its first limit downloads; made counts them all, with the ref that lists them",
  ),
  serverOk,
});
export const AddCall = tagged("add", addPayload);

// ---- Profiles and the defaults: written after the add, since a profile
// can be made from one.

// Where a record goes in an order the core keeps, beside another of its
// type, by `key`, or at an end; the core keeps the order as a key no
// client computes.  Profiles share one global order, and so do groups.
const PlaceEnd = enumOf("PlaceEnd", { first: "First", last: "Last" });
const placeAmong = <K extends Field>(key: K) =>
  anyOf([struct({ before: key }), struct({ after: key }), PlaceEnd]);
export const Place = placeAmong(ProfileKey);
export const GroupPlace = placeAmong(ProfileGroupId);
// Save as new profile (`new`) or Update (an existing one), from a task or
// a draft add: the rows of the action's change list, less those in `omit`.
// `draft`: over a task, the choices its question's answer or an
// edit would write to the layer its edits write, so a question's planned
// view offers the save too.  Save as new copies the rows over the profile
// as the download used it; Update writes them onto the profile's current
// version.  Duplicate (`profile`): a copy of that profile's current
// version, a built-in's own values and its asks included.
const downloadCopy = [
  struct({ task: TaskId, draft: opt(PlainLayerPatch), omit: opt(arr(ChoiceKey)) }),
  struct({ add: AddCall, omit: opt(arr(ChoiceKey)) }),
] as const;
export const CopyOf = anyOf([...downloadCopy, struct({ profile: ProfileKey })]);
// Make this your default: the rows of a download's change list,
// less those in `omit`, written onto the user's defaults, the download's own
// value handed over to them where nothing between reads another.  On a
// profile (`profile`): the values its current version gives that your
// defaults don't hold, less those in `omit`, judged when the core writes:
// your defaults take them, and the profile gives up each that no library
// type's defaults read another value for.
export const DefaultsCopyOf = anyOf([
  ...downloadCopy,
  struct({ profile: ProfileKey, omit: opt(arr(ChoiceKey)) }),
]);

// A name: some text, never only spaces.
const NameWithText = OwnText.check(Schema.isPattern(/\S/, takesNote("name_with_text")));

// A profile's name may be unset on a built-in, showing its code's name; a
// user's may not, and a `new` with none is named by the core ("New
// profile", then "New profile 2").
export const ProfileW = writable(
  {
    name: unsettable(NameWithText, "Its name"),
    icon: unsettable(IconCode, "Its icon"),
    choices: layer(ProfileLayer, ProfileLayerPatch),
    // Unset: the group it starts in, the record's `group` saying which.  A
    // write naming that group stores it unset, so a release that moves a
    // built-in to another starting group moves it.  Where it sorts, not
    // what it makes: Reset leaves it, and Duplicate copies it.
    group: unsettable(ProfileGroupId, "Its group"),
  },
  {
    copyOf: CopyOf,
    place: Place,
    // Clears the choices, name and icon a user set, never the removed
    // state; a built-in's only.
    reset: Yes,
    restore: Yes, // undo a removal, a built-in's included; it goes last unless `place` says where
    ...created,
    ...dismiss,
  },
);

// A group's name: some text, which no other group's name matches, case
// and the spaces around it aside (the core refuses one taken,
// `group_name_taken`).
const GroupName = NameWithText;
// A named group of profiles in the order the core keeps.  A starting
// group's name may be unset, showing its code's name; a user's may not, and
// a `new` with none is named by the core ("New group", then "New group 2").
export const ProfileGroupW = writable(
  { name: unsettable(GroupName, "Its name") },
  { place: GroupPlace, ...created },
);

// The global defaults take what a profile takes, less `inherit`; a library
// type's can't set the library type.
export const DefaultsW = writable(
  { choices: layer(DefaultsLayer, DefaultsLayerPatch) },
  { adopt: Yes, copyOf: DefaultsCopyOf, ...dismiss },
);
export const TypeDefaultsW = writable(
  { choices: layer(TypeLayer, TypeLayerPatch) },
  { adopt: Yes, ...dismiss },
);

// ---- Edit items: `{ref, patch, revision}`, the ref's type deciding the patch.

// `revision` is the one the record was read at, or a dry run's for the item
// (ARCHITECTURE.md, Contract and handshake, "`edit` takes a batch").  A
// set's item leaves it out: a set by `where.reach` already skips what
// changed since its read.
// The layer a download's own value was handed over to:
// `profile:<key>` or `defaults`, the user's defaults.
export const SavedLayer = OwnText.check(
  Schema.makeFilter(
    (s) => s === "defaults" || (s.startsWith("profile:") && s.length > 8),
    takesNote("saved_layer"),
  ),
);
// A profile action's rows as the person reviewed them: such a call
// carries `review` in place of a revision, and the core refuses it as
// `changed_since` only when those rows' changes differ now, never for
// another row or a lifecycle write.  The core writes it; no client does.
// On a `choices` patch without Back, such as each choice Update's Undo
// restates, `before` is each key's stored value when the core built
// the item, and `saved` the marker the Update or Make this your default left
// beside it: the item is
// skipped `changed_since` at `["review"]` once a key holds another value,
// or its layer no longer holds that marker, gone to a later write or a
// later Update.
export const Reviewed = struct({
  choice: ChoiceKey,
  before: opt(SiteJson), // may name a site's tracks, as `ChoiceChange`'s do
  after: SiteJson,
  saved: opt(struct({ layer: SavedLayer, version: Pin })),
});
const item = <R extends Field, P extends Field>(ref: R, patch: P) =>
  struct({ ref, patch, revision: opt(Revision), review: opt(arr(Reviewed)) });

// The send of a report to Arroxy's maintainers: not a patch of a
// stored record but one act, so `message` is required: the core refuses a
// send without one as `missing` at its path.  The schema leaves it optional
// only so the record's `send_report` can offer the call before the person
// has written a word.  The item's
// `revision` is that of the feedback record the person was shown, and the
// send carries the record as it was then: the app, the machine and the
// language always, and its diagnostics unless `diagnostics` is `false`,
// which may name the same revision or be `true`.  With no revision, the
// current record goes.  One the core no longer has, as after a restart,
// skips the send as `changed_since`, so text the person was shown is never
// sent changed, and `dryRun` checks the same.  `contact` is kept as the next form's contact;
// a send with none clears it, unless `keepContact` is true, which leaves the
// kept contact as it is whatever `contact` says (a report that must carry
// nothing of the person, such as a vote, sends none and keeps theirs).  A send is
// never `atomic`: a call that marks it so is refused whole, since its check
// would run twice.  `images`: up to FEEDBACK_IMAGES_COUNT screenshots, each a
// base64 WebP of at most FEEDBACK_IMAGE_BYTES decoded, which the core checks
// and strips of metadata before it sends them ahead of the report; one it
// can't take refuses the send, naming its place in the list.  Three at the
// most keep the call under the loopback socket's 8 MiB message: 3 x 2 000 000
// bytes is 8 000 004 characters of base64, a sum a core test holds.
// `links`: the downloads, among the record's `links`, whose link goes with
// the report; none when absent.  A link says what a person watched, so it
// never goes on a client's or an agent's word alone: `linksOk` is the
// person's yes and holds the same downloads, else the send is skipped as
// `links_unconfirmed`, naming them, and one the record doesn't offer is
// `changed_since`.
const FeedbackImage = OwnText.check(
  Schema.isPattern(
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/,
    takesNote("base64_picture"),
  ),
  Schema.makeFilter(
    (s: string) =>
      Math.floor((s.length * 3) / 4) - (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0) <=
      FEEDBACK_IMAGE_BYTES,
    takesNote("picture_at_most_bytes", { max: FEEDBACK_IMAGE_BYTES }),
  ),
);
export const FeedbackSend = vstruct({
  message: opt(
    OwnText.check(
      Schema.isPattern(/\S/, takesNote("message_with_text")),
      Schema.isMaxCodePoints(5000, takesNote("message_at_most_characters", { max: 5000 })),
    ),
  ),
  contact: opt(
    OwnText.check(
      Schema.isMaxCodePoints(200, takesNote("contact_at_most_characters", { max: 200 })),
    ),
  ),
  keepContact: opt(Schema.Boolean),
  diagnostics: opt(Schema.Union([Revision, Schema.Boolean])),
  images: opt(
    Schema.Array(FeedbackImage).check(
      Schema.isMaxLength(
        FEEDBACK_IMAGES_COUNT,
        takesNote("at_most_screenshots", { max: FEEDBACK_IMAGES_COUNT }),
      ),
    ),
  ),
  links: opt(arr(TaskOne)),
  linksOk: opt(arr(TaskOne)),
});

// The features Arroxy plans, which the window lists as Coming, by the id a
// vote names; an id never changes once released, so a maintainer counts one
// feature's votes across versions.
export const ComingFeature = enumOf("ComingFeature", {
  library: "Library",
  subscriptions: "Subscriptions",
  live: "Live",
  remoteAccess: "Remote access",
  selfHosting: "Self-hosting",
  browserExtension: "Browser extension",
  studio: "Studio",
  automations: "Automations",
  plugins: "Plugins",
  vocalSeparation: "Vocal separation",
  songIdentification: "Song identification",
  textSearch: "Search",
  scheduler: "Scheduled downloads",
  aiSummary: "Summaries",
  openFiles: "Open your own files",
  makeTranscripts: "Transcripts from the sound",
  translateTexts: "Translating transcripts",
  askVideo: "Ask about a video",
  artists: "Artists",
  favourites: "Favourites",
  fromOtherApps: "Libraries of other apps",
  everyFormat: "Play every format",
  musicServices: "Music services",
  themes: "Your own themes",
  torrents: "Torrents",
  cloudDrives: "Cloud drives",
  telegram: "Telegram",
  fileHosts: "File hosting sites",
  usenet: "Usenet",
  subtitleEditor: "Subtitle editor",
  videoDetails: "Video details",
  editByAsking: "Edit by asking",
  listen: "Listen",
  speechModels: "Bigger speech models",
  severalVideos: "Several videos on one page",
  speakers: "Who is speaking",
  noteApps: "Anki and SiYuan",
  documents: "Word and PDF",
  playlistSummary: "Summary of a whole playlist",
  dubbing: "A video in another language",
  recordCalls: "Record a call",
  voiceNote: "Voice note",
  watchFolder: "Watch a folder",
  typeByVoice: "Type by voice",
  findMistakes: "Finding mistakes",
});

// A vote to Arroxy's maintainers: for a coming feature, by its id, or for a
// language Arroxy has no words for, by its BCP 47 tag (`pl`, `zh-Hant`).
// Not a patch of a stored record but one act, as a feedback send is: the
// core sends it through its feedback address carrying the id or the
// language alone, beside the app and machine line every report has, with
// no diagnostics and no contact, and leaves the contact the feedback form
// remembers as it is.  The core keeps that it went (VoteRecord), so a
// second vote for the same is `unchanged` and sends nothing.  A language
// counts by its language and script, never its region (`pl-PL` is `pl`),
// and one Arroxy has words for, by the rule that picks the language shown
// (language.ts), is skipped as `language_shipped`.  Running the write is
// the person's yes: asking first is each client's (a window asks per
// device; a command line or an agent's tool asks nothing more).  Never
// `atomic`, as a feedback send isn't.
export const VoteSend = anyOf([
  vstruct({
    kind: literal("VoteKind", "feature", "A coming feature"),
    id: ComingFeature,
  }),
  vstruct({
    kind: literal("VoteKind", "language", "A language Arroxy has no words for"),
    // The core refuses one that names no language, by the one rule a
    // language vote is counted by (core, votes.ts).
    code: OwnText,
  }),
]);

// A client's crash, which the core keeps among the diagnostics' recent
// crashes (DiagnosticsRecord, `crashes`) for a person to send with
// feedback: what a client couldn't draw or run, as it was thrown.  `part`
// names what failed as a code of the client's, such as a screen's name,
// never text a person wrote.  Never refused for its length: the core keeps
// the head of each field, where an error's top frames are, and cuts the
// rest (core, crashes.ts).
export const CrashReport = vstruct({
  message: OwnText,
  stack: opt(OwnText),
  componentStack: opt(OwnText),
  part: opt(OwnText),
});
// The diagnostics take one intent: `crash` records a client's crash.  Its
// report's revision is the diagnostics' after it.
export const DiagnosticsW = writable({}, { crash: CrashReport });

// An item the person follows or stops following (Follow channel, Unfollow
// channel): `follow` carries the link and name the person saw, from which
// the core makes the item's record when no task found it yet; the page read
// that showed them wrote nothing.
export const FollowItem = vstruct({ link: OwnText, title: opt(OwnText) });
// Take out hides an item from the Library and keeps its files; Put back
// shows it again.  `getMissing`, on a list: downloads each thing it kept
// that never arrived, retrying what failed or was cancelled and adding
// again what was removed from Downloads; never what is downloading, gone at
// its site or removed from the Library, nor what has a file that isn't
// where it was, which Find it is for.  `sizeOk`: the yes it needs when its
// size asks.
export const ItemW = writable(
  {},
  {
    follow: FollowItem,
    unfollow: Yes,
    takeOut: Yes,
    putBack: Yes,
    getMissing: struct({ sizeOk: opt(SizeOk) }),
    // Of the file `making` says.
    ...making,
    ...played,
    // Opens the note Arroxy keeps of it (records.ts, `notes`): in Obsidian where it
    // lies in a vault of its, and else shown in its folder; on the core's own
    // computer only.
    openNote: Yes,
  },
);

// The answer to the import's question (ImportRecord): the groups and the
// old profiles, by their old ids, to bring over, or `everything`, every one
// the file has, whatever the two lists say; none of them starts fresh.
// Explore's sign-ins come over only where `groups` names them, beside
// `everything` too, and only from the core's own computer
// (`this_device_only`): an answer from another device, one that starts
// fresh too, leaves them asked about.  Not a patch of a stored record
// but one act, read against old Arroxy's file as it is when it comes, so a
// group or profile the file no longer has brings nothing.
//
// `signIns` is no answer but the desktop app's word on how its copy of
// Explore's sign-ins ended, while the record says they are `waiting`; sent
// again after, it changes nothing.  `spared`, with `copied`: the hosts whose
// cookies it left as they are here, so no site of theirs is said to have come.
export const ImportAnswer = vstruct({
  groups: opt(arr(ImportGroup)),
  profiles: opt(arr(OwnText)),
  everything: opt(Yes),
  signIns: opt(vstruct({ copied: opt(Yes), spared: opt(arr(OwnText)), failed: opt(ImportFailed) })),
});

// Reset Arroxy: puts back each part `parts` names, in the core's own order,
// whatever order they come in.  Not a patch but one act.  `shown`: the
// person's yes, as the `revision` of the record they were shown (ResetRecord).
// Without it, with one the core no longer remembers, or where a part holds
// anything that record didn't, or that somebody changed since, nothing changes
// in the whole call, which is refused `reset_unconfirmed` with the counts as
// they are now: read the record again and ask again.  Only what a list the
// record had has added since by itself, nobody having written to it, goes
// unasked, and its reading stops.  Each part is looked at once more as its turn
// comes, and stays whole with something new by then, but for the downloads,
// where only those somebody changed stay.  Refused under `noDelete`, whatever
// its parts, and in an atomic call.  What fails to go stays, and the rest go
// on: the report's `changed` names each part done, `skipped` each that wasn't.
export const ResetAnswer = vstruct({ parts: arr(ResetPart), shown: opt(Revision) });

// Creating under a generated key: a profile, a profile group, or pairing a device.
export const ProfileNew = tagged("profile", {});
export const ProfileGroupNew = tagged("profile_group", {});
export const DeviceNew = tagged("device", {});
// A folder of the person's own: `path`, on the core's machine, is added to the
// Library and looked through at once.  Refused where it is there already, by
// itself or in another, holds one that is, or can't be read.
export const OwnFolderNew = tagged("own_folder", {});
export const OwnFolderAdd = vstruct({ path: OwnText });
// `sync` looks through it again, or goes on with a sync the person stopped;
// `forgetNotFound` drops the files its last whole sync missed.  Neither
// touches a file.  `readAgain` tries again to read those it couldn't, and
// `stopSync` ends a sync, or the reading of subtitles behind it.  One of
// these at a time.  What `forgetNotFound` takes along of the texts Arroxy made,
// of summaries and of chats, a dry run counts (`RefReport.forgets`), and `noDelete` refuses.
// `course`: the folder at `path`, from this one, is a course or isn't, whatever its
// names say: its files then show as one list, its folders as the sections, or one
// by one again.
export const OwnFolderW = writable(
  {},
  {
    sync: Yes,
    stopSync: Yes,
    forgetNotFound: Yes,
    readAgain: Yes,
    course: struct({ path: OwnText, is: Schema.Boolean }),
  },
);
// A person's own limits of a site, or with `account`, by the id its `gate`
// record names, of that account there: only the numbers named change, and null,
// for one or for all, gives Arroxy's back.  `limitsOk`: as `otherSitesW`'s.
const siteLimits = "Downloads at once, milliseconds between look-ups and look-ups an hour";
export const GatePatch = vstruct({
  account: optDescribed(OwnText, "An account there, by its id; none: the site in all"),
  limits: reqDescribed(
    nullOr(
      vstruct({
        atOnce: opt(nullOr(Count)),
        pause: opt(nullOr(Pause)),
        hour: opt(nullOr(Tallied)), // 0: any number
      }),
    ),
    `${siteLimits}; null gives Arroxy's back`,
  ),
  limitsOk: opt(Yes),
});
// `open` as a result's.
export const FoundFileW = writable({}, { open: OpenHow, ...fileText });
// A document beside the person's videos.  `open` as a result's.  `show` is for a
// client that shows it itself: the report gives the session that asks, alone, an
// address it reads the file from by byte ranges (`RefReport.document`).  Only one
// its record says Arroxy `shows` has one; any other, one that is gone or whose drive
// isn't connected, and any for a client on another computer, is skipped
// `not_opened`, and an AI agent, which has the file's path, is told `person_only`.
// A session shows one document at a time, beside what it plays, so another's
// `show` ends the one before.  `stop` ends it, and its address with it.
const ShowFile = enumOf("ShowFile", { stop: "Stop showing it, which ends its address" });
export const BesideFileW = writable({}, { open: OpenHow, show: anyOf([ShowFile, Yes]) });
// Opens a video or sound of the person's own by its path on the core's
// computer, from there only (`this_device_only`): Arroxy reads it and never
// changes it.  The report's `created` is what it opened as: a `found_file`, the
// same one each time, or the `result` where Arroxy downloaded that file.  Any
// other kind of file is skipped `not_playable_file`.
export const FoundFileNew = tagged("found_file", {});
export const FoundFileAdd = vstruct({ path: Path });
// Gets a model's files for a language ahead of need, a translator's both ways,
// into it and from it; `stop` ends that, and `remove` takes them off the disk,
// where the next need gets them again.  Languages that share their files
// (texts.ts, `ModelLanguage.with`) come and go together.  Without a language:
// all that are being got for `stop`, all that are here for `remove`.
const ModelFiles = struct({ language: opt(OwnText) });
const ModelNeeded = struct({ language: OwnText });
export const TextModelW = writable({}, { get: ModelNeeded, stop: ModelFiles, remove: ModelFiles });
// A service that answers.  `key` is a secret: kept in a file only the person
// can read, never served back (`hasKey`), and in no log, report or
// diagnostics; null forgets it.  The core sends it to the service's own address
// alone, so another `address` forgets it too.  An address with a sign-in or a
// query in it is skipped `not_settable`, since every client is told a service's.  An AI agent, a session over MCP,
// changes no service, setting that picks one, or chat: `person_only`.
// `check` looks at the service again.  `signIn` has an agent program begin its own
// sign-in, which opens in the browser of the core's computer, so only from
// there (`this_device_only`); `stop` ends that.  Begun by one who is signed in
// it switches the account, and `signOut` ends the sign-in, from there too.
// `addAccount` makes a second account of an agent program, with a name and a
// colour of its own, which the report's `created` names; its sign-in lies apart
// from the person's own.  `name` and `colour` are how a service shows, null its
// own again.
const serviceRows = {
  on: opt(Schema.Boolean),
  address: opt(nullOr(OwnText)),
  key: opt(nullOr(OwnText)),
  name: opt(nullOr(OwnText)),
  colour: opt(nullOr(AiColour)),
};
export const AiServicePatch = vstruct({
  ...serviceRows,
  check: opt(Yes),
  addAccount: opt(Yes),
  signOut: opt(Yes),
  signIn: opt(anyOf([Yes, enumOf("SignInAct", { stop: "Stop signing in" })])),
});
// One at an address the person gives, that speaks as OpenAI's does.
export const AiServiceNew = tagged("ai_service", {});
export const AiServiceAdd = vstruct({
  address: OwnText,
  name: opt(OwnText),
  key: opt(OwnText),
});
// Asks the AI the `answers_model` setting names about one file's text.  The
// report's `created` is the answer, which a client watches as it is written:
// the one under way, where the same is asked again, on another device too, and
// then nothing of the chat is `changed`.  One question's answer is written at a
// time, and one summary (`answer_underway`); either may go beside the other, and
// beside explanations.  The chat's last question asked again, where its answer
// isn't whole, takes its place.  A summary and an explanation come in
// `language`, absent the first language; a question's answer in its own.  An
// explanation is no turn of the chat, and is kept only while Arroxy runs: until
// then the same one asked again of the same model is given as it is, and a
// question `about` it goes with what was explained and what was said of it.
const told = optDescribed(AiTold, "Who the person was told answers");
export const Ask = anyOf([
  vstruct({ summary: Yes, language: opt(OwnText), told }),
  vstruct({
    question: OwnText,
    about: optDescribed(AiAnswerOne, "The explanation it asks more about"),
    told,
  }),
  vstruct({
    explain: struct({
      line: LinesOf,
      word: optDescribed(SiteText, "The word in it; absent: the whole line"),
    }),
    language: opt(OwnText),
    told,
  }),
]);
export const AiChatW = writable({}, { ask: Ask });
export const AiAnswerW = writable({}, { stop: Yes });
// One torrent.  Its `sharing` and limits hold in place of the settings'.  What is
// wanted is stored, then done, so each answers at once.
// `want`: goes on or is paused.  `share`: its sharing stops, or begins again.
// `line`: where it waits.  `check` reads its files through; `mend` fetches what of
// a finished one is gone or was changed.  `folder` moves its files, and the one it has
// calls a move off.  `files`: each by
// its place in the torrent.  `take`: one that was only looked at, or waits for a
// pick, is wanted, with what else the write says.  `there`: its files lie in its
// folder already, and are read through before anything is fetched.  `glance`: this
// session looks at it no more, and it goes unless another does or somebody wants it.
// `saveTo`: its torrent file is written into this folder, and the notice `file_saved`
// says where; a person's alone, as it names the trackers.
// `openFile`: one that is whole, by its place in the torrent, in its app, or shown in its
// folder where it may be a program.
// `category`: by its id or its name; null takes it out of the one it is in.  `addTags`, `removeTags`: never
// the whole list, so two who tag at once lose nothing.  Upper and lower case are one tag.
export const TorrentW = writable(
  {
    name: unsettable(NameWithText, "What it is called here, in place of its own name"),
    sharing: unsettable(TorrentSharing, "What happens once it is downloaded"),
    down: unsettable(ByteRate, "How fast it downloads, at most"),
    up: unsettable(ByteRate, "How fast it uploads, at most"),
    connections: unsettable(Count, "How many peers it is connected to"),
    uploads: unsettable(Count, "How many peers it sends to at once"),
    inOrder: unsettable(Yes, "From its start to its end"),
    endsFirst: unsettable(Yes, "Each file's first and last part before the rest"),
    first: unsettable(Yes, "Never waits in line"),
    superSeed: unsettable(Yes, "Gives each peer other pieces, to spread something only it has"),
    dht: unsettable(No, "Finds no peers through DHT, whatever the settings say"),
    peerExchange: unsettable(No, "Asks its peers for no others, whatever the settings say"),
  },
  {
    want: enumOf("TorrentWant", { go: "Goes on", pause: "Is paused" }),
    share: enumOf("TorrentShare", { stop: "Stops its sharing", again: "Shares it again" }),
    line: enumOf("TorrentLine", {
      front: "To the front of the line",
      up: "Before the one that waits before it",
      down: "After the one that waits after it",
      end: "To its end",
    }),
    check: Yes,
    mend: Yes,
    take: Yes,
    glance: No,
    there: Yes,
    folder: Folder,
    // With `name`: its folder on the drive, or its only file, is called so too.
    renameFiles: Yes,
    files: arr(struct({ n: Schema.Int, priority: TorrentPriority })),
    trackers: arr(TorrentTracker),
    saveTo: Folder,
    openFile: Schema.Int,
    category: nullOr(OwnText),
    addTags: arr(NameWithText),
    removeTags: arr(OwnText),
    // Of one that runs: asks everyone for more peers now, and connects to these, each
    // `address:port`.
    askAgain: Yes,
    addPeers: arr(OwnText),
  },
);
// A category of torrents.  A torrent's own `sharing` holds before its category's, and
// that before the settings'; its folder is for torrents added to it from then on.
// `move`: with another folder, those of its torrents that lie in the old one go to it.
// `sharingOk`: as the setting `torrents.sharing` takes it.
// `restore`: one that was removed is back, until Arroxy's next start, with what the
// removal took from its torrents.
export const TorrentCategoryW = writable(
  {
    name: unsettable(NameWithText, "Its name"),
    folder: unsettable(Path, "Where its torrents are saved"),
    sharing: unsettable(TorrentSharing, "What happens once one of them is downloaded"),
  },
  { move: Yes, restore: Yes, sharingOk: SharingOk },
);
export const TorrentCategoryNew = tagged("torrent_category", {});
export const TorrentNew = tagged("torrent", {});
// A torrent added: by a link, or by a torrent file's bytes, one of the two.
// One that is there already is joined: its report says `unchanged`, and `created` is
// its ref all the same.  An address is fetched before anything is written, by a dry
// run too.  One only looked at, or held up on its way out, is added by it.
// `glance`: only looked at, for its files, until `take`, and gone once no session that
// looks at it is left.
// `asks`: waits for a pick once its files are known.
export const TorrentAdd = vstruct({
  link: optDescribed(OwnText, "A magnet link, or the web address of a torrent file"),
  file: optDescribed(OwnText, "A torrent file's bytes, in base64"),
  folder: optDescribed(Path, "Where its files go"),
  paused: opt(Yes),
  front: opt(Yes),
  glance: opt(Yes),
  asks: opt(Yes),
  there: opt(Yes),
  sharing: opt(TorrentSharing),
  category: optDescribed(OwnText, "By its id or its name; its folder is used where none is named"),
  tags: opt(arr(NameWithText)),
  leaveOut: optDescribed(arr(Schema.Int), "The files of a torrent file that aren't wanted"),
});
// The defaults' two ref forms, each taking its own layer.
export const DefaultsGlobal = tagged("defaults", {});
export const DefaultsTyped = tagged("defaults", { libraryType: LibraryType });

// One member per setting key, so the schema checks each value's type.
const settingItem = <K extends SK>(k: K) =>
  item(
    tagged("setting", { key: literal("SettingKey", k, settingKeyMessages[k]) }),
    SettingW[k].patch,
  );
const settingItems = (Object.keys(settingFields) as Array<SK>).map(settingItem) as Array<
  { [K in SK]: ReturnType<typeof settingItem<K>> }[SK]
>;

export const EditItem = annotate(
  anyOf([
    item(TaskOne, TaskW.patch),
    item(TaskMany, TaskW.patch),
    item(ResultOne, ResultW.patch),
    item(AddOne, AddW.patch),
    item(AddMany, AddW.patch),
    item(QueueOne, QueueW.patch),
    item(ProfileOne, ProfileW.patch),
    item(ProfileNew, ProfileW.patch),
    item(ProfileMany, ProfileW.patch),
    item(ProfileGroupOne, ProfileGroupW.patch),
    item(ProfileGroupNew, ProfileGroupW.patch),
    item(ProfileGroupMany, ProfileGroupW.patch),
    item(DefaultsGlobal, DefaultsW.patch),
    item(DefaultsTyped, TypeDefaultsW.patch),
    item(DefaultsMany, TypeDefaultsW.patch),
    ...settingItems,
    item(SignInOne, SignInW.patch),
    item(SignInMany, SignInW.patch),
    item(SiteOne, SiteW.patch),
    item(GateOne, GatePatch),
    item(DeviceOne, DeviceW.patch),
    item(DeviceNew, DeviceW.patch),
    item(OwnFolderOne, OwnFolderW.patch),
    item(FoundFileOne, FoundFileW.patch),
    item(BesideFileOne, BesideFileW.patch),
    item(OwnFolderNew, OwnFolderAdd),
    item(FoundFileNew, FoundFileAdd),
    item(TextModelOne, TextModelW.patch),
    item(AiServiceOne, AiServicePatch),
    item(AiServiceNew, AiServiceAdd),
    item(AiChatOne, AiChatW.patch),
    item(AiAnswerOne, AiAnswerW.patch),
    item(TorrentOne, TorrentW.patch),
    item(TorrentNew, TorrentAdd),
    item(TorrentCategoryOne, TorrentCategoryW.patch),
    item(TorrentCategoryNew, TorrentCategoryW.patch),
    item(ItemOne, ItemW.patch),
    item(DiagnosticsOne, DiagnosticsW.patch),
    item(FeedbackOne, FeedbackSend),
    item(VoteOne, VoteSend),
    item(ImportOne, ImportAnswer),
    item(ResetOne, ResetAnswer),
    item(ItemMany, ItemsW.patch),
  ]),
  { identifier: "EditItem" },
);

// An edit's batch.  One that names tasks by id answers once each step it
// readied for them has been offered, or after a short limit when none is,
// so a record read back after Start now, Resume or Try now says the
// download runs, ended or what holds it, never its place in line; one over
// a set (`where`), an add or the queue answers once its wants are stored,
// and an edit of an add's choices with many downloads once those are, never
// waiting on thousands of offers: a download it pauses starts nothing more,
// and one that runs, or was just starting, stops within moments, as does a
// step for an extra it turns off, which the records' `steps` show.
export const editPayload = {
  batch: reqDescribed(
    arr(EditItem),
    "Each record to change: its ref, the revision it was read at, and its patch",
  ),
  // Changes nothing and asks no site; each item's report carries the revision to send.
  dryRun: optDescribed(Schema.Boolean, "true: say what it would change, changing nothing"),
  // Configuration as code: creates what it names, changes only what it
  // names, never writes wants, and reports what it owns but no longer names.
  managedBy: optDescribed(
    Owner,
    "Configuration as code: creates and changes only what it names, and reports what it owns but no longer names",
  ),
  // All or nothing (ARCHITECTURE.md, Contract and handshake, "`edit` takes
  // a batch"): an item that would be skipped as changed since it was read
  // refuses the whole call `stale`, and an add's Download left out as
  // already in Downloads, judged with the choices the call's earlier items
  // write, leaves every item unwritten: that add says why, the rest are
  // `unchanged`.  Without it each such item is skipped and the rest apply.
  atomic: optDescribed(
    Yes,
    "true: all or nothing; an item changed since it was read refuses the whole call, and a Download left out as already in Downloads leaves every item unwritten",
  ),
  // Refused whole, as `would_delete`, when any part of the call deletes
  // something that can't come back (a cancel, a start over, a clear, a
  // removal): for a client that must not delete through this call, such as an
  // agent's tool the host has not asked the person about.  It is no
  // confirmation and tells a person from nobody (ARCHITECTURE.md, Contract
  // and handshake, "An action is a code and one call").
  noDelete: optDescribed(
    Yes,
    "true: refused whole, as would_delete, if any part deletes what can't come back",
  ),
} as const;
export const EditPayload = struct({ ...editPayload, serverOk });

export const removePayload = {
  batch: reqDescribed(
    // `forGood`: on a result, a `where` of them or an item, the paths of the
    // files the person agreed to have deleted for good, since the trash won't
    // take them, as a `goes_for_good` skip named each.  A yes is to those
    // files alone: a result with any other such file stays, and is skipped.
    // Every other file goes to the trash all the same.  Any other record's
    // removal takes no notice of it.
    arr(
      struct({
        ref: RemovableRef,
        revision: opt(Revision),
        forGood: opt(arr(SiteText)),
        listed: optDescribed(
          TrashId,
          "Moving an item to the trash: what its dry run listed, which this may remove",
        ),
        files: optDescribed(
          enumOf("TorrentFiles", {
            keep: "Its files stay",
            trash: "The files Arroxy made go to the trash",
            for_good: "The files Arroxy made are deleted",
          }),
          "A torrent's: what becomes of its files; absent, they stay",
        ),
        unknownToo: optDescribed(
          Yes,
          "Moving a list to the trash: also what nobody knows the person got by itself or not; only when the person says so",
        ),
      }),
    ),
    "Each record to remove: its ref, the revision it was read at, and, for a result, forGood: the paths of its files that the person agreed to have deleted for good, where the trash won't take them",
  ),
  dryRun: editPayload.dryRun,
  atomic: editPayload.atomic,
  // As `edit`'s: every removal deletes, so it refuses them all.
  noDelete: editPayload.noDelete,
} as const;
export const RemovePayload = struct(removePayload);

// A write, as data: what an action carries and a plan's draft is.  The
// client forwards an action's call unread (decode.ts, `forward`): `_tag`
// names the method, the rest is its payload as the core wrote it.
export const EditCall = tagged("edit", editPayload);
export const RemoveCall = tagged("remove", removePayload);
export const Call = annotate(oneOf([AddCall, EditCall, RemoveCall]), { identifier: "Call" });

// `plan`'s drafts: an add, or an edit of a task, an add, a profile, the
// defaults or a result's `subtitles`, as `add` and `edit` take them except that `choices` is any
// object, which the core checks key by key, answering `not_built` and
// `invalid` per choice, so one bad value never refuses the call.
const draftChoices = { choices: opt(nullOr(OwnJsonObject)) };
const draft = <F extends Fields>(w: { readonly patchFields: F }) =>
  vstruct({ ...w.patchFields, ...draftChoices });
export const AddDraft = tagged("add", { ...addPayload, choices: opt(OwnJsonObject) });
export const EditDraft = tagged("edit", {
  ...editPayload,
  batch: arr(
    anyOf([
      item(TaskOne, draft(TaskW)),
      item(AddOne, draft(AddW)),
      item(ProfileOne, draft(ProfileW)),
      item(ProfileNew, draft(ProfileW)),
      item(DefaultsGlobal, draft(DefaultsW)),
      item(DefaultsTyped, draft(TypeDefaultsW)),
      item(ResultOne, vstruct({ subtitles: struct({ get: OwnJsonObject }) })),
      item(TaskMany, vstruct({ subtitles: struct({ get: OwnJsonObject }) })),
    ]),
  ),
});

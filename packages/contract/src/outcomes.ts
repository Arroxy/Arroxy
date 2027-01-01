// Actions, notices, failures, holds and waits: the coded things a record
// carries.  Each is a code with parameters and the core's English message,
// checked per code against the catalog on the strict side (codes.ts,
// `coded`), plus what it alone needs.

import { Schema } from "effect";
import {
  Cause,
  ChoiceSource,
  Instant,
  Mover,
  NoticeId,
  PausedBy,
  Progress,
  ResultState,
  SiteKey,
  Stamp,
  StepId,
} from "./base.ts";
import {
  annotate,
  arr,
  enumOf,
  SiteJson,
  lit,
  oneOf,
  opaque,
  opt,
  pair,
  struct,
  tagged,
  Yes,
  OwnText,
  SiteText,
} from "./codec.ts";
import {
  ActionCode,
  actions,
  coded,
  FailureCode,
  failures,
  HoldCode,
  holds,
  NoticeCode,
  notices,
  SuggestionCode,
  suggestions,
} from "./codes.ts";
import { Refused } from "./choices.ts";
import { Tally } from "./refs.ts";
import { ChoiceKey } from "./values.ts";
import { Call, Size } from "./writes.ts";

export const PathIn = Schema.Array(Schema.Union([OwnText, Schema.Int])).annotate({
  identifier: "PathIn",
});

// One value a client puts into a call before sending it, at `at` (a path
// into the call): a picked folder or file, or a question's answer to one
// prompt.  The core composed the rest, and wrote at each slot the value
// that stands when the client leaves it, such as the preselection.
// `suggested`: for a name, what the core suggests, which the client words
// in its language and writes there unless the person types another.
export const Slot = annotate(
  struct({
    at: PathIn,
    need: opt(
      enumOf("SlotNeed", {
        folder: "A folder on the core's machine",
        file: "A file on the core's machine",
        link: "A new link to the file the download holds part of",
        answer: "A prompt's answer",
        // List more: the listing position to list to, holding a page more.
        to: "A position in the list's listing",
        // A list's answer: the one profile every kept entry reads in place
        // of its add's, for all of them.
        profile: "The profile every kept entry takes in place of the add's",
        // A list's answer: `[{entries, profile}]`, kept entries' own profiles.
        profiles: "Kept entries and the profile each takes in place of the add's",
        // A list's answer: kept entries to download again though they are had.
        again: "Kept entries to download again",
        // A list's answer, Download the rest and an add's Download: once
        // the person said yes, the size they were shown, the action's `size`
        // or a `size_unconfirmed` skip's (`SizeOk`).
        sizeOk: "A yes to the number of downloads the action's size gives",
        // An add's Download: how many entries each list it takes keeps.
        howMany: "How many entries each list keeps, its first: a number, or all",
        // The choices of the action's `changes` to leave out; the
        // core pre-writes exactly the rows marked `leftOut`.
        omit: "A subset of the listed choices, those to leave out",
        name: "A name",
        // Reset Arroxy's `patch`: `parts`, those the person ticked, and
        // `shown`, the record they were shown (writes.ts, `ResetAnswer`).
        reset: "The parts to put back, with the person's yes to them as shown",
        // An action on a result: the call's `choices`, the action's own
        // already in it; a dialog fills the rest, after `plan` previews them.
        choices: "The choices the action makes, to add to",
        // A feedback send's parts (writes.ts, `FeedbackSend`).
        message: "The person's words, which a report needs",
        contact:
          "How the maintainers may reach the person; as written, the contact the record shows, if any; empty sends none",
        diagnostics:
          "false sends no diagnostics; as written, the diagnostics the record shows go with the report",
        images: "Screenshots, each a base64 WebP within the record's images limits",
        // `linksOk` beside it is the person's yes to the same ones.
        links:
          "The tasks of the record's links the person said may go, as refs; as written, none goes",
        // A speed, such as Limit speed's limit: the call as composed
        // holds none there, and the core refuses it unfilled.
        byteRate: "A speed in bytes per second, or null for none",
        // A language, as a BCP 47 tag; as written, the one Arroxy would take.
        language: "A language, as a BCP 47 tag",
        // Once the person said yes, the size a `texts_unconfirmed` skip gave.
        textsOk: "A yes to how many texts it makes, and to what it may cost",
        // What a transcript is saved as (refs.ts, `TranscriptFormat`).
        format: "The file's format; as written, text with times",
        // An add's Download and its change_start_time.
        startAt: "The time its downloads start, or null for at once",
      }),
    ),
    prompt: opt(Schema.Int), // for an answer: the prompt's index in the question
    suggested: opt(coded("SuggestionCode", suggestions, SuggestionCode)),
    // For `choices`: the choices this action is about, which a client offers
    // first, in this order; every other choice that fits the result stays
    // one step away.
    keys: opt(arr(ChoiceKey)),
  }),
  { identifier: "Slot" },
);

// One row of a profile action's change list: a choice this download
// sets apart from what its profile gives.  `before`: what the profile and
// the user's defaults give, and from where, `value` absent where nothing
// does; `after`: this download's value; `leftOut`: written only once the
// person ticks it, such as the folder.  A client draws the review from the
// rows and fills the action's `omit` slot with the ones unticked.  On a
// profile's Make this your default, a row is a value the profile gives,
// `before` what your defaults give and `after` the profile's.  On Make
// this your default, `stays` says the download (or the profile) keeps its
// own value, though your defaults take it, because giving it up would
// change what the download gets, or what a library type reads.  A row the download's profile sets has none: it isn't
// offered.
// It isn't exhaustive: a row for an attribute of a hand-picked format, or
// from a question's draft, stays the download's own without it.
export const ChoiceChange = annotate(
  struct({
    choice: ChoiceKey,
    // A value may name a site's tracks, formats or languages, so it is its text.
    before: struct({ value: opt(SiteJson), source: ChoiceSource }),
    after: SiteJson,
    leftOut: opt(Yes),
    stays: opt(
      enumOf("ChangeStays", {
        type_defaults: "A library type's defaults set another value",
        subtitles: "Given up alone, it would turn subtitles on or off",
      }),
    ),
  }),
  { identifier: "ChoiceChange" },
);

// Every action holds every call, and Effect goes through all that a type with
// a check holds, each time anew, when it derives another type from it, as for
// the served contract (served.ts).  Some notices have a check and hold every
// action, so with the call named outright the first build of that contract
// takes many times longer.  Named lazily, a call ends the walk.  The codecs
// keep those notices' check; `Schema.toEncoded` of one drops it.
const ActionCall = pair(
  Schema.suspend(() => Call.strict),
  Call.lenient,
);

// A code and one call, with the revision of the record it was read from
// inside the call (ARCHITECTURE.md, Contract and handshake, "An action is a
// code and one call").  On the client's side `call` is opaque JSON
// (decode.ts, `forward`).  An action only a person can do, such as signing
// in at a site, has no call: the catalog marks it `none`.
//
// A set's action (`find` and `watch` over a set) has `reach`: how many of
// the set's records it applies to, with the ref that lists them, which its
// call writes to.  A download's Resume its add has it too: how many of the
// add's downloads that call lets go, with the ref that lists them.
// `leftOut`: on a set's Retry, Check again or Download again, how many of the
// set's tasks it leaves out because another remake of their result hasn't ended
// (`remake_underway`), with the ref that lists them; absent when it leaves out
// none.  Such an action is listed, `unavailable` as `being_made` and with a
// `reach` of 0, when every task it would reach is left out.
// `confirm`: every client asks the person before it sends the call, since it
// deletes and reaches more than one task, or a failed one with some of its
// download kept, or takes a result's files to the trash (`remove`, which asks
// nothing once none of them is left) or deletes
// them for good (`delete_for_good`); or since it makes a person's own file run in place of
// Arroxy's tool, asks a site again as the account it turns away, or signs an agent
// program out of, or into another than, the account the person uses outside Arroxy
// too.  Those aren't marked `deletes`, and what to ask is the notices their dry run
// reports.  `deletes`: the call deletes
// something that can't come back, such as a download's unfinished files,
// its record or a sign-in's cookies, so a client sets it apart from the
// other actions and lists it last.  `changes`: what a profile action
// (Save as new, Update, Back, Make this your default) writes, row by row.
// `size`: how many downloads a list's answer, as composed, or its Download
// the rest starts (`Size`).
export const Action = annotate(
  coded("ActionCode", actions, ActionCode, {
    call: opt(opaque(ActionCall)),
    slots: opt(arr(Slot)),
    reach: opt(Tally),
    leftOut: opt(Tally),
    size: opt(Size),
    confirm: opt(Yes),
    deletes: opt(Yes),
    changes: opt(arr(ChoiceChange)),
    // On a result's action: what the core would make of it as listed, a copy
    // beside the file, the file remade in place, or more of what its link
    // has, the file left as it is; `plan` answers it again
    // for the choices a dialog adds (plan.ts, `outcome`).
    outcome: opt(
      enumOf("ActionSort", {
        copy: "A copy made beside the file",
        in_place: "The file remade in place, the old one sent to the trash",
      }),
    ),
    // On a result's action: the file's state that keeps it from acting now.
    // The result's own actions (Find it) are its fixes.  On a remake task's
    // Retry, Check again or Download again, or a fix of its failure that runs it again: `being_made`, while another remake of its
    // result hasn't ended; on a set's one of them, when that leaves it nothing to reach.
    unavailable: opt(ResultState),
    // On a finished task's Rework: the skip its call would be refused with
    // now, as when its file was changed by another program since.  Its choices
    // still ask for the remake, so a client says why it can't be made, with
    // the task's Download again and its result's Find it as the ways on.
    refused: opt(Refused),
  }),
  { identifier: "Action" },
);

// Why the core names no command that installs a user's own tool: on
// a tool a user may run their own of, no way to install it; on any other,
// that Arroxy runs only its own, and what can't run without it.
export const noInstallReasons = {
  no_manager:
    "Can't install your own: no package manager Arroxy can use is on the computer Arroxy runs on",
  // A manager is there, but none that ships a current build of the tool.
  not_shipped:
    "Can't install your own: no package manager on the computer Arroxy runs on ships a current build; Homebrew or pipx would",
  sandboxed:
    "Can't install your own: Arroxy runs in a sandbox, which can't use the computer's package managers",
  // BgUtils, which makes the site proofs some sites demand.
  site_proofs:
    "Can't install your own: Arroxy runs only its own BgUtils; without it, sites such as YouTube may refuse downloads",
};

// `needsPerson`: on the core's record, something only a person can get
// past, such as a tool that can't be set up, which the desktop app also
// notifies.  `tool`: the tool the notice is about, the key of its
// `ToolRow.tool`, by which a client groups a tool's notices; a
// notice of the core's record about a tool Arroxy's own can't set up or
// run always names it, with Install among its actions or
// `noInstall`, why the core names no command that installs the user's own.
export const Notice = annotate(
  coded("NoticeCode", notices, NoticeCode, {
    id: NoticeId,
    cause: Cause,
    at: Instant,
    actions: arr(Action),
    needsPerson: opt(Yes),
    tool: opt(OwnText),
    noInstall: opt(enumOf("NoInstall", noInstallReasons)),
  }),
  {
    identifier: "Notice",
  },
);

// A person must act: no attempt or hold is left.  Its actions are the fixes.
export const Failure = annotate(
  coded("FailureCode", failures, FailureCode, {
    cause: Cause,
    movedBy: lit("PersonMoves", "person", "Waits for a person"),
    at: Instant,
    step: opt(StepId),
    actions: arr(Action),
  }),
  { identifier: "Failure" },
);

/** What a request asks a site for, as its limits tell them apart. */
export const GateKind = enumOf("GateKind", {
  look_up: "Looking a link up",
  search: "Searching for a name",
  download: "Downloading a file",
  extra: "Subtitles or a picture",
});

// What the module running a step answered.  `until` is when it lifts by
// time, when known; the event keys it also lifts on stay inside the core.
// A hold only a person lifts (a full folder, a missing sign-in) carries the
// actions that lift it.
export const Hold = annotate(
  coded("HoldCode", holds, HoldCode, {
    cause: Cause,
    movedBy: Mover,
    since: Instant,
    until: opt(Instant),
    // The line at its site that holds it, as the site's `gate` record names it,
    // which says more: such as whether the pause does or the hour.
    line: opt(struct({ kind: GateKind, account: OwnText })),
    // What Arroxy does by itself about a site it can't read or that turned it
    // away, which goes on in rounds while the hold stands: when it last tried
    // the site or looked for newer tools, when it next does, and whether it
    // does now.  A look is no try, so it lifts nothing at `next`, as `until`
    // would.  None where no look helps, as with a downloader of the user's own,
    // which is tried again at `until` all the same.
    check: opt(struct({ last: Instant, next: opt(Instant), now: opt(Yes) })),
    passes: struct({
      startNow: Schema.Boolean, // Start now passes it
      tryNow: Schema.Boolean, // Try now passes it
    }),
    progress: opt(Progress), // a tool or model being set up
    // The way past it every client offers first: the code of one of `actions`,
    // or `try_now`, the task's own, which no hold lists.  Absent where nothing
    // a person does ends it sooner without deleting what is downloaded, where a
    // try made too soon makes the wait longer (Try now, still the task's, is
    // then the person's to choose), where nothing is wrong, as with a start time, and where another task holds it,
    // whose own hold says it there.  One that `deletes` is for a wait only a
    // person ends, and a client offers it beside what it deletes.
    firstFix: opt(ActionCode),
    actions: arr(Action),
  }),
  { identifier: "Hold" },
);

// Why a task isn't moving: the first of an open question, its want, the hold
// its first waiting step last got (a required output's before an extra's),
// and that step's turn; or, with a look-up running, that its site has gone
// quiet.  Each says who moves it next and its cause; a held
// wait says them once, in its hold.  A pause is moved by a person too, so
// "what needs me?" is the task's own `needsPerson`, not `movedBy`.
export const Wait = annotate(
  oneOf([
    tagged("question", {
      message: OwnText,
      movedBy: lit("PersonMoves", "person", "Waits for a person"),
      cause: lit("ChoiceCause", "choice", "What the user's choices ask for"),
      step: StepId,
    }),
    // A look-up's task before its first answer: its question waits
    // for Download or Discard, quietly, outside Needs you.
    tagged("looked_up", {
      message: OwnText,
      movedBy: lit("PersonMoves", "person", "Waits for a person"),
      cause: lit("ChoiceCause", "choice", "What the user's choices ask for"),
      step: StepId,
    }),
    tagged("paused", {
      message: OwnText,
      movedBy: lit("PersonMoves", "person", "Waits for a person"),
      cause: lit("WantCause", "want", "What the user wants, such as a pause"),
      by: PausedBy,
      stamp: Stamp,
    }),
    tagged("held", {
      message: SiteText,
      step: StepId,
      output: enumOf("HeldOutput", { main: "The main output's step", extra: "An extra's step" }),
      hold: Hold,
      // A step waiting for a free slot of the processor or the graphics
      // card: how many conversions run or wait for it ahead of this one;
      // absent when none does, and on any other hold.
      ahead: opt(Schema.Int),
    }),
    // A look-up running whose site has stopped answering it: its tool has
    // said nothing since `since`, well past the spacing it keeps and any
    // wait it announced (core, sites.ts, "A probe's ceilings"), so it is a
    // stalled listing, never a slow site that still answers.  It goes on
    // by itself when the site answers again, else the look-up is stopped
    // and tried again later, as a hold says.
    tagged("quiet", {
      message: SiteText,
      movedBy: lit("ArroxyMoves", "arroxy", "Goes on by itself"),
      cause: lit("NetworkCause", "network", "The route or the connection"),
      step: StepId,
      site: SiteKey,
      since: Instant,
    }),
    // `position` is filled on `get` only, never sent as an event, so one
    // step starting doesn't move 10,000 records.
    tagged("turn", {
      message: OwnText,
      movedBy: lit("ArroxyMoves", "arroxy", "Goes on by itself"),
      cause: lit("QueueCause", "queue", "The task's turn"),
      step: StepId,
      position: opt(Schema.Int),
    }),
  ]),
  { identifier: "Wait" },
);

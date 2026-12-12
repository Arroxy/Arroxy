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
  Stamp,
  StepId,
} from "./base.ts";
import {
  annotate,
  arr,
  enumOf,
  OwnJson,
  lit,
  oneOf,
  opaque,
  opt,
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
        // The choices of the action's `changes` to leave out; the
        // core pre-writes exactly the rows marked `leftOut`.
        omit: "A subset of the listed choices, those to leave out",
        name: "A name",
      }),
    ),
    prompt: opt(Schema.Int), // for an answer: the prompt's index in the question
    suggested: opt(coded("SuggestionCode", suggestions, SuggestionCode)),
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
// own value, though your defaults take it, because the layer named reads
// another value for it.  A row the download's profile sets has none: it isn't
// offered.
// It isn't exhaustive: a row for an attribute of a hand-picked format, or
// from a question's draft, stays the download's own without it.
export const ChoiceChange = annotate(
  struct({
    choice: ChoiceKey,
    before: struct({ value: opt(OwnJson), source: ChoiceSource }),
    after: OwnJson,
    leftOut: opt(Yes),
    stays: opt(
      enumOf("ChangeStays", {
        type_defaults: "A library type's defaults set another value",
      }),
    ),
  }),
  { identifier: "ChoiceChange" },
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
// `confirm`: the call deletes and reaches more than one task, so it comes
// only on an action marked `deletes`.  `deletes`: the call deletes
// something that can't come back, such as a download's unfinished files,
// its record or a sign-in's cookies, so a client sets it apart from the
// other actions and lists it last.  `changes`: what a profile action
// (Save as new, Update, Back, Make this your default) writes, row by row.
// `size`: how many downloads a list's answer, as composed, or its Download
// the rest starts (`Size`).
export const Action = annotate(
  coded("ActionCode", actions, ActionCode, {
    call: opt(opaque(Call)),
    slots: opt(arr(Slot)),
    reach: opt(Tally),
    size: opt(Size),
    confirm: opt(Yes),
    deletes: opt(Yes),
    changes: opt(arr(ChoiceChange)),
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
    passes: struct({
      startNow: Schema.Boolean, // Start now passes it
      tryNow: Schema.Boolean, // Try now passes it (never for a signed-in step)
    }),
    progress: opt(Progress), // a tool or model being set up
    actions: arr(Action),
  }),
  { identifier: "Hold" },
);

// Why a task isn't moving: the first of an open question, its want, the hold
// its first waiting step last got (a required output's before an extra's),
// and that step's turn.  Each says who moves it next and its cause; a held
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

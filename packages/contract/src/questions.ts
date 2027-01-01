// Questions (ARCHITECTURE.md, Questions).  A question is a field of its
// task's record, not a record of its own: it is that task's wait, any
// client answers it, and its answer is an action like any other, whose
// call the core composed.

import { Schema } from "effect";
import { Instant, ItemKey, StepId, Tallied } from "./base.ts";
import { Reason } from "./choices.ts";
import { WalkReason } from "./codes.ts";
import { ChoiceKey, EntryWord, Kind, ListKind, ListTab } from "./values.ts";
import {
  annotate,
  arr,
  enumOf,
  OwnJsonObject,
  oneOf,
  opt,
  struct,
  tagged,
  Yes,
  OwnText,
  SiteText,
  SiteJson,
  SiteJsonObject,
} from "./codec.ts";
import { Action } from "./outcomes.ts";
import { Offer, PlanAnswer } from "./plan.ts";
import { Pick } from "./writes.ts";
import { Tally } from "./refs.ts";

// When a choice acts: while the answer's draft meets any one of these terms,
// each met when all its conditions are.
const ActsWhile = arr(arr(struct({ choice: ChoiceKey, values: opt(arr(SiteJson)) })));

// One thing a question asks.
export const Prompt = oneOf([
  // Any choice set to `ask`: item or list (asked before the probe, from what
  // `recognize` names), formats (quality as `formats`), files, a section, ….
  // `choice` is open: a newer core may ask a choice this client doesn't
  // know, and the client still answers it with one of `options`.
  tagged("choice", {
    message: OwnText,
    choice: ChoiceKey,
    // Absent when any value of the choice's schema will do, such as a folder.
    // A value may name the site's own tracks and formats, so it is a site's text.
    options: opt(arr(struct({ value: SiteJson, message: SiteText, detail: opt(SiteJsonObject) }))),
    preselected: opt(SiteJson),
    why: Reason,
    // When the prompt acts: while the answer's draft meets any one of these
    // terms, each met when all its conditions are; absent: under every answer.
    // A condition names an earlier prompt of this question by its choice, and
    // the answers it acts under (`values`, compared as JSON, a choice not set
    // reading as `null`, so `[null]` is a section not taken; absent: any
    // answer that sets it, such as a section taken). A condition on a choice
    // not in the question counts as met. What a client does with a prompt
    // no term meets: ARCHITECTURE.md, Questions, "A question that asks a
    // switch".
    actsWhile: opt(ActsWhile),
    // A layer set the choice itself to `ask`, as a profile that asks for the
    // HDR at each download does (a part's cut, asked with the part, goes by
    // the part's), so a look-up's Download waits for the person's answer.
    // Absent, only `"*": "ask"` asks it, as a look-up and Choose first ask all
    // they can, or the core is one that doesn't say.
    own: opt(Yes),
  }),
  // A kind the link has none of: a layer asked it (`from`: `profile`, a
  // profile's or Your defaults', or `choice`, the add's or the task's own) and
  // the link has only `has`.  The task waits instead of failing.  `options`
  // are what the answer may be: for `profile`, the keys of profiles that fit
  // what the link has, each with the words for what it makes; for `choice`,
  // the kinds the link has.  The answer is a one-time change, its profile or
  // its kind, written to this task's own layer, or to its add's when the
  // add is this one task's (an add of one input has no task layer): it never
  // changes the profile itself, Your defaults or the device's profile.
  // `preselected` is the best fit, which no Accept takes for the person: the
  // question has no Accept.
  // On a list's question, where the shown entries the list's kind leaves none
  // of are held until the answer: `entries` is how many, `from` is always
  // `profile` (a kind the add or the task set turns them away), the answer
  // is a profile they read (`Pick.missing`), and `skip` marks that leaving
  // it unanswered, which fills nothing, turns them away as before, the choice
  // a client words beside the options; `preselected` is the best fit to
  // suggest, never chosen for the person.
  tagged("missing", {
    message: OwnText,
    kind: Kind,
    has: arr(Kind),
    from: enumOf("MissingFrom", {
      profile: "A profile or your defaults asked for it",
      choice: "The add or the task asked for it",
    }),
    options: arr(struct({ value: OwnText, message: OwnText, detail: opt(OwnJsonObject) })),
    preselected: opt(OwnText),
    entries: opt(Schema.Int),
    skip: opt(Yes),
    why: Reason,
  }),
  // Which entries or how many, of `list`, the list that asks: the task's
  // own, or a list in it, such as a channel's tab.  The entries are records
  // of their own, `listed.of`, in listing order, which `watch` keeps live:
  // the load limit's first, and as many more as List more and List all
  // listed.  `had`: how many listed entries the library has as the add's
  // duplicates choice skips.  `hadRest`: how many of the entries not
  // listed yet it has, as the library recorded them of this list before;
  // absent when none, and when the core can't tell, as for a list whose
  // site counts none or one never listed past what is listed now.
  // `positions`: a position names the same
  // entry at every listing, so an answer's range may name it; `dated`:
  // every listed entry has a date.
  tagged("entries", {
    message: OwnText,
    list: struct({
      item: ItemKey,
      kind: opt(ListKind),
      entryWord: EntryWord, // what the list's site calls its entries
      tab: opt(ListTab), // which tab, of a list that is one of a channel's
      title: opt(SiteText),
      newestFirst: opt(Yes),
      changes: opt(Yes), // different at each listing, as a Mix is
    }),
    listed: Tally,
    had: Tallied,
    hadRest: opt(Tallied),
    total: opt(Schema.Int), // only when the site reports one
    more: Schema.Boolean, // more of the list can be listed
    listing: opt(Yes), // listing more of it runs now
    // The answer's preselection also keeps the entries not listed yet: the
    // list's how many, less what the add kept, outlasts the listed entries
    // the filters leave in (a how many within what is listed does not).
    preselectsRest: opt(Yes),
    // With `preselectsRest`, the most entries not listed yet that the
    // preselection takes: the places the list's how many leaves once the
    // listed entries it keeps have theirs, so a client counts the smaller
    // of this and the rest, not the whole rest.  Absent, no how many caps
    // the rest and the preselection takes all of it.  It counts places, not
    // downloads: an entry not listed yet that the filters leave out takes
    // none, and the rest may hold fewer.  A client that ignores it counts
    // the whole rest, which only overstates what the preselection keeps.
    preselectsRestUpTo: opt(Tallied),
    // How many `list` intents (List more, List all, Stop listing, List
    // again) the core has taken on this question's list in this attempt
    // epoch: 0 before any and in a restart's new epoch, kept when the list
    // is listed again from its top.  A client saves it, with `list`, as it
    // sends one, and shows that control busy until it changes for that
    // list, which it does even when the
    // intent repeats an extent already asked for, as a List more after a
    // Stop listing that came before any row of it listed.
    looked: Tallied,
    // Why listing it stopped short: a page past the first failed.  What is
    // listed stays, the question stays answerable, and List again lists on.
    failed: opt(WalkReason),
    positions: opt(Yes),
    dated: opt(Yes),
    howMany: Schema.Boolean, // asks how many rather than which
  }),
]);

// A question exists as soon as the task's choices make one certain, and
// is `pending` until its prompts are known: before the probe, with no offer
// and no prompts, its answer and Accept refused (the client shows "Looking
// it up"), while the task's wait stays its probe's hold or turn. It is also
// pending, with no offer, prompts or answer, in the moment between the write
// that made it and the opening of its round, when the task has no `wait`
// yet: `opened`, which a client keys a person's picks on, changes only then.
// And one the add's Download has answered already stays pending until that
// answer is written or refused, so no client asks it.
export const Question = annotate(
  struct({
    step: StepId, // the one step that waits for the answer (the earliest of its readers)
    opened: Instant, // kept across a restart of the daemon; stable once the question is not pending
    pending: opt(Yes),
    offer: opt(Offer), // absent while pending, or while only item or list is asked
    prompts: arr(Prompt),
    // Each choice the prompts leave out that acts under only some answers to
    // them, or under none, with its terms as a prompt's `actsWhile` has them;
    // no term means under no answer. No answer to the prompts changes whether
    // a choice not named acts. A client reads them as it reads a prompt's, so
    // what it shows of a choice it doesn't ask, such as a formats picker's
    // sections, follows the picks without waiting for a plan of the answer.
    unasked: opt(arr(struct({ choice: ChoiceKey, actsWhile: ActsWhile }))),
    // What the add's own choices give with the preselection, as `plan` answers.
    plan: PlanAnswer,
    // The answer, composed by the core: an edit of this task whose `slots`
    // name, per prompt, where its value goes (a choice in the layer, a pick
    // of entries), each already holding the preselection.  The client puts
    // the user's picks there with `forward(call, fills)`, sends it unread,
    // and builds no patch, so a choice a newer core asks about is answered
    // too.  The call names the task and carries the task's revision, which
    // covers the layer its answers land in: for an add's only task, the
    // add's, so another client's answer or an edit to the add's choices makes
    // it stale.  Each slot holds, as composed, what leaving the prompt
    // writes: `accepted`, what the layers below the ask give, or the
    // preselection itself when the answer's own layer gives it.  Absent
    // while pending.
    answer: opt(Action),
    // The answer saved without answering (the `save_answer` action), on a
    // quiet look-up's task, until its round closes: what its choices and
    // pick set, which `answer`'s slots and the Accept already hold, so the
    // add's Download sends it.  A client reopening the question starts from
    // it.  Absent when none was saved in this round.
    savedAnswer: opt(struct({ choices: opt(SiteJsonObject), pick: opt(Pick) })),
    // `discard`, the question's Discard (ARCHITECTURE.md, Questions, "A
    // question's Discard"), and `accept`, which is `answer` as it stands,
    // once not pending; on a quiet look-up's task, `save_answer` too, the
    // answer's `choices` and `pick` sent as `savedAnswer`, with the same
    // slots under it.
    actions: arr(Action),
  }),
  { identifier: "Question" },
);

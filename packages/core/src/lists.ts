// Lists, part of Tasks (ARCHITECTURE.md, Lists; Questions,
// "how many"): a list task's walk.  Which task is a list task is Tasks' rule
// (`isListTask`, tasks.ts), from what this module says its walk listed
// (`ownListed`).  The walk is probe steps (`StepRef.on`): the task's own
// link's, which lists its own list page by page, one on each list entry
// it keeps (that list's walk), and one on each item entry its listing
// can't judge (an entry probe).  This module is the only reader and
// writer of `tasks_walked`, `tasks_decisions`, `tasks_budgets` and `tasks_list_layers`, and owns a
// list task's walk steps: `steps` is their one source, `offer` starts one
// (which step it is, its link and its probe, through Sites) and its end
// lands here (through Tasks' landing).  Tasks reaches the tables only
// through the functions below; lists.ts calls back into Tasks to add a
// task, to ready or fail a step, and to bring the list task in line.
//
// The walk's rules, which are its contract:
//  * Every row a listing returns is recorded by Library, kept or not, and
//    written here in listing order, in one transaction with the decisions
//    its screen made, the tasks they add and the listing's cursor.  A batch
//    of an older epoch, or of an ended task, is dropped; a batch listed
//    again writes nothing twice, since rows are keyed by entry.
//  * An add decides an entry once, for good: one decision per add and
//    entry, with the walk or check that made it, which outlives its task
//    being cleared.  Kept, with its task, made with it or soon after
//    (`makeKept`), the kind it was kept under (its
//    list's task's resolved kind) and, once its task has passed `begin`,
//    the kind that task made and its plan's parts; or turned away and why
//    (a filter; dated before its subscription's start; `wrong_kind`, with
//    the failure's parameters; not picked).  An answer about which entries
//    is recorded as decisions, never as a choice a restart would carry;
//    one about how many sets the how many choice.  "Already had" is no
//    decision: the kept entry's task ends as a duplicate.  A kept entry
//    whose task was removed without a result of its kind shows so, with
//    the action that adds its item again as a one-off add with its list's
//    task's layers (entries.ts).  Why: "why isn't this entry here?" reads
//    the same records for an add and a subscription, an item in two
//    subscriptions downloads once, and clearing the history never changes
//    whether a show is complete.
//    A walk passes an item entry the add decided and walks again each list
//    entry it kept, once per walk; an add walks each list once, so a list
//    entry leading to a list another walk of the add walks, or to one on
//    its own origin, is kept and not walked again.
//  * Rows are screened in listing order by the planner's `screen`: kept (an
//    item entry's task is added, a list entry is walked), turned
//    away with the filter's code, or held for an entry probe, which counts
//    as kept toward the budget until it ends.  An item entry leading to an
//    item another entry of the add was turned away for, for a reason about
//    the item (an item filter, `wrong_kind`), under the same choices about
//    items (`itemChoicesOf`), is turned away with that reason and
//    `sameItemAs`; position and `not_picked` are about the entry.
//  * Each list of an add keeps at most its budget across all the add's
//    walks (`budgetOf`, unless the add's row in `tasks_budgets` says
//    otherwise).  The walk lists on while the budget leaves room, and once
//    it is met until it has seen one row past it, so it knows more is left:
//    it then stops that list with `kept_first`, keeping the rows past the
//    stop unscreened, which are screened before the walk lists on again
//    (Download the rest, a reopened budget, a restart).  An entry probe
//    that turns its entry away reopens the budget.
//  * A date bound stops a list once `stopsWalk` says so, with no notice.
//  * Under `order: reversed` a kept item row waits, counted, until the list
//    is listed to its budget or its end and no row after it is still probed,
//    then is decided, with its task, so its last entries take their turns
//    first and none waits for the look-ups of entries that go after it.
//  * A row to look up is in line at once: it is kept with its task, as any
//    kept row is, and stays `checking` while that task looks itself up,
//    counted toward the budget and holding the walk open.  Then the row is
//    judged by what the look-up found (`judgeChecked`): it fits, and its
//    task goes on; or it doesn't, and it is turned away after all, its task
//    leaving the line, which gives its place to the next row.  A look-up
//    that ends without an offer, or in a long wait (`waitedOut`), keeps it.  A
//    date bound takes the rows past it that aren't judged yet out of the
//    line, undecided again.  Under `order: reversed` that waits until the
//    list is listed to its budget or its end; until then, and for a look-up
//    that fills in a question, the look-up is an entry probe of the walk.
//    Why: a list of thousands shows whole as soon as it is read, and each of
//    its files can be paused, moved or cancelled before its look-up.
//  * An entry probe that ends without an offer, failed or gone, or gets a
//    hold that doesn't pass by itself soon whatever the item (`waitedOut`),
//    keeps its entry, whose task then ends or waits the same way: the
//    probe's outcome, an offer included, becomes that task's probe.  Why:
//    no list waits days on one entry's premiere, and the entry is probed
//    once, its task asking the site nothing again.
//  * A nested list that fails or is gone gives the list task a notice with
//    Look through it again, never a failure; a page of the task's own list that
//    fails fails the task (Tasks does that), unless it is past an open
//    question's first page (below), and Retry goes on from where it
//    stopped.
//  * A restart is a new walk that carries each list's walk over: its cursor
//    (none for a list listed to its end, or one that changes at each
//    listing) and its undecided rows, so a Retry goes on where the last
//    walk stopped and no row past a stop is lost.
//  * A list's rows and cursor belong to the site filters its listing began
//    under (`ListData.filters`): whenever the walk's choices give other
//    ones, whether by an edit before its first rows, an answer, a profile
//    switch or a restart, the list is listed again from its top, its
//    undecided rows dropped and its decided entries staying decided
//    (`relist`).  Why: no row passes a bound the site never applied to it,
//    and no cursor past a loosened bound misses what the bound now lets in.
//    Ruled out: refusing the edit while the first listing runs, since the
//    core can't tell an item from a list until its header comes, and every
//    link gets a walk.
//    A pause holds that listing as it holds any, so what an answer picked
//    while paused waits for Resume, and what an answer gave an entry still
//    undecided (a pick, its profile, a Download again) survives the second
//    listing (`ListData.picks`).
//  * An entry at a site the manifest refuses is left undecided before any
//    screen, entry probe or question, and so is one refused later, by its
//    entry probe, or while it waits under `order: reversed`, or once an
//    answer picks it from a question's page.  It takes no task and counts
//    toward nothing, the budget included: the list task's `sites_refused`
//    notice counts them per list.  A restart carries them on unscreened
//    like any undecided row, so a site lifted since is screened then, at a
//    check or a Retry.  Why: a refusal may be lifted, which a turned-away
//    decision, final for its add, would never see, and a failed task per
//    entry would ask a person to act where none can.
//  * The walk is complete when no list has anything left to list, screen
//    or probe within its budget, and no question holds it.
//
// The list's question (ARCHITECTURE.md, Questions), the
// screen that adds entries' tasks, is the walk's own: what it asks Tasks
// works out (`WalkContext.asks`), what it holds and how its answer lands
// are here.
//  * A list asks while its task asks a choice about its items, a filter,
//    the order, tabs or position (every list, until the answer sets them),
//    or how many, until the answer sets it for every list, or which
//    entries, until the add answers that about it, about a list above it,
//    or about one below it that it passed straight through to
//    (`answeredNear`): each list below the answered one is taken whole, a
//    user-set how many holding, but below a look-up's preselection, as its
//    Download takes it, keeps that how many (`planned`), while a list a
//    Retry finds beside them, such as a tab the channel gained since,
//    asks.  One list
//    asks at a time, the first in walk order with rows to show; the others
//    that would ask wait, so a nested list neither lists nor asks before
//    its parent's answer, which takes it whole, or as many of it as a
//    how-many answer says.  A page with nothing to choose, listed to its
//    end with one row (rows at a refused site aside), a list entry, and no
//    tab filter asked, passes straight through (`fillPage`), so a channel
//    whose tab filter keeps its Videos tab alone asks over its videos; one
//    whose tab filter keeps several tabs asks which tabs, as a list of
//    playlists asks which playlists.
//  * A how-many answer writes its number, the prefilled one when left, as
//    the how many choice, which every list the walk keeps reads, the asked
//    one included, and which overrides any count an earlier answer or
//    Download the rest gave a list of the walk: 5 over an artist's albums
//    keeps 5 albums and 5 tracks of each, 10 over a channel's tabs, or over
//    its one tab while the tab filter is asked, 10 videos of each tab; a
//    Retry, a check and a tab gained since read the same number and ask
//    nothing.  Why: the chooser is one screen, ten playlists picked from a
//    list of playlists open no ten more questions, a list the person never
//    saw is never taken unasked, and a number typed over a page of lists
//    means as many of each, as a profile's how many does.
//  * The asking list holds one page, the load limit's entries within its
//    budget, each screened only by the choices no prompt asks: on a page
//    that asks which entries, which reads those choices as they stand
//    (Tasks records them at the answer), an item entry they would turn
//    away, or whose item another entry of the add was turned away for, is
//    shown unticked with why (`out`), counting toward the page but not the
//    budget, and judged again at a settle once a choice that judges it
//    changed, a profile switch included, or the add turned its item away.
//    Where every choice is asked at once, as a look-up asks them, an item
//    entry is judged by them all, as its Download would take them
//    (`shownUnder`): why, a pasted list says what one added at once does,
//    but that no entry is looked up for a choice still asked, so one whose
//    listing doesn't say what it holds stays unmarked.  Nor is any looked
//    up for a language or a size, which would ask the site about every
//    entry: one they leave out is shown as kept until the answer's screen
//    turns it away.  A change to the filters the site applies lists the
//    list again from its top (`relist`).  A list
//    entry the tab filter turns away is decided, tabs being fixed when the
//    listing starts.  On any other page one they turn away is decided.  No
//    other entry's task exists before the answer.  The question is pending
//    until the first page is listed and whether more is left is known.
//  * A which-entries page grows only by its question's `list` intents (a
//    look, `Look`, kept in the list row until the answer): to a position,
//    to the end, or no further; List more and List all list one row past
//    the page.  Listing past the first page leaves the question
//    answerable; a date bound stops it as it stops a walk, a fill-in's
//    date included; a page past the first that fails stops it, keeping
//    what is listed, until the next intent lists again, while a first page
//    that fails fails the task, or gives a nested list's notice, as in a
//    walk.
//  * While a page asks which entries, each entry its listing leaves
//    without its title or length is filled in by an entry probe in the
//    question lane, behind what opens a question: on the first page, and
//    up to a load limit's past what was listed at each List more.
//    Filling in never makes an answer stale.
//  * A shown item row holds Library's verdict on its item (`lib`): whether
//    the library has it, as the add's duplicates choice judges, a
//    prediction until its task begins.  It is judged as it is shown, again
//    when a task begins, ends or delivers that item or its result changes,
//    when the add's kind or duplicates choice changes, and at each start of
//    the core and restart of the task.  A read never judges, so a file
//    deleted outside Arroxy or a drive unplugged shows only at the row's
//    next judging, a reopened question included, and no read or change
//    re-reads every entry's files.
//  * The answer decides the page whatever the task's want.  Under which
//    entries, `pickOutcome` reads what it keeps, names to download again
//    and refuses, ids the page doesn't show applying as the walk lists them
//    (ARCHITECTURE.md, Lists, "An answer may name entries its question
//    doesn't show"; `seeks`); the preselection keeps the first the list's how many
//    leaves room for, a user-set count holding, in listing order, each
//    under its own profile, and leaves the rest of the page undecided.
//    An answer that edits it leaves out entries that still keep the place
//    they took (`but`) and also keeps entries outside the places (`also`);
//    `placesOver` is the one reading of the places, which the question,
//    the answer and its Accept share, and the list's stored budget is its
//    how many plus that reading's shift, so the room left for the entries
//    listed later is the how many less what the preselection took and the
//    add kept before.
//    Those it doesn't keep are turned away by a filter that leaves them out
//    under the answer's choices, else `not_picked`, and their probes stop.
//    Those it keeps are screened by every filter, each under the profile
//    the answer gives it, a pick whose probe still runs decided when it
//    ends (filters winning), through a Retry too; one the library has ends
//    as a duplicate unless the answer names it to download again, which
//    its task's own layer takes as `duplicates: again`.  Otherwise the page
//    is screened as any rows are, within the budget, which a howMany answer
//    sets as every list's how many.  The preselection leaves the list its
//    resolved how many and everything-but no limit, both listing on past
//    the page, while a list of entries or none closes it, stopping it with
//    `kept_first` while more is left.  A list's own parts' task is added
//    with the walk's first answer, whichever list it is about.  Why:
//    "Download all" stays true past the first page, a video listed while
//    the person picks is never lost, and one that finished meanwhile never
//    downloads twice, since again is named, never inferred.
//  * An add made to take a list's skipped entries again (`facts.keepOnly`,
//    the core's own) judges every item entry outside that set `not_picked`,
//    on every page, and asks no entries question; `wrongKindOf` reads the
//    set from the old walk's decisions, so no id goes to a client.
//  * An entry the answer gives a profile, one for all of them (`profile`)
//    or another by a `profiles` row, which wins, is screened, judged and
//    kept under that profile, the choices about its list (which entries,
//    how many, order, position and tab) staying the list's.  `profile` is
//    the kept entries' tasks' own, never the add's or the list task's: a
//    paste's other links read the add's profile still, and entries the
//    list shows or lists after the answer, in the walk it answered and in
//    the later walks of that list, a Retry's or a subscription's check's,
//    take it too, reading the pick until an answer to that list names
//    another `profile`.  Such an entry reads that profile's choices, except
//    those the answer changed: a choice about items that the question
//    asks, left at its preselection (`accepted`), follows the profile, and
//    one the person changed holds over it, as does one the add itself sets
//    (written back as it stands), as any add's value holds over any
//    profile; the list-level ones, such as
//    the order and the filters on an entry's place and tab, it still takes
//    from its list.
//  * The walk's screen reads its choices as they stand only while no
//    which-entries answer was given in it (`screensLive`): Tasks fixes them
//    at the first such answer, at the first probe of a walk one of whose
//    lists was answered (a Retry), or once no question would ask which
//    entries, so a later list that asks which entries reads them fixed.
//
// An entry's origin is worked out, never stored: its task's kept decision
// names the walk (the list task) and the entry, whose list Library knows,
// and a nested list is reached through the kept decision of the entry that
// leads to it, so removing a list's task removes only it.

import { nothingOff, type OffParts } from "@arroxy/contract/areas";
import type { holds, LeftOutCode, TurnedAwayCode } from "@arroxy/contract/codes";
import { listLevel } from "@arroxy/contract/choices";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { asEntry } from "@arroxy/engine/files";
import type {
  Catalog,
  Json as EngineJson,
  Filter,
  ListHeader,
  ListKind,
  Offer,
  Tab,
} from "@arroxy/engine/values";
import { sameData } from "./db.ts";
import type {
  Duplicates,
  EntryNumbers,
  EntryRow,
  HadBy,
  ItemKey,
  Library,
  ListedRow,
  ListFacts,
  NumberRange,
  ResultState,
} from "./library.ts";
import { heldWhole, isOfKindSql } from "./library.ts";
import { type Ended, type Failed, goneAt, type Hold, type StepRef } from "./model.ts";
import { type Doubt, LOOKED_AT, matchOf, type Named } from "./match.ts";
import { makerOf } from "./media-text.ts";
import type { OldFiles } from "./old-files.ts";
import {
  budgetOf,
  canon,
  listEntryKeys,
  itemEntryKeys,
  type EntryMaker,
  type Plan,
  type Prompt,
  readsOffer,
  reversed,
  type ScreenRow,
  type Screened as Verdict,
  screen,
  siteFilters,
  stopsWalk,
  takesList,
  convertCodecOf,
  wrongKindParams,
} from "./planner.ts";
import { landingKind, landsAlone } from "./shipped.ts";
import type {
  FetchData,
  Probed,
  SiteEnded,
  SiteOffer,
  Sites,
  SitesWalk,
  Started,
} from "./sites.ts";
import { offerIsList } from "./migrations/damaged-words.ts";
import { randomId } from "./ids.ts";
import { now, type Micros } from "./time.ts";
import type { TaskWant } from "./verbs.ts";

type Json = unknown;
type Obj = { readonly [k: string]: Json };

// ---- What Tasks gives the walk.

// The list task as its walk reads it: its plan carries the values its
// steps started with, so what the walk reads stays fixed while it runs;
// while its screen reads live (`screensLive`), those choices are carried
// as they stand.
export interface WalkContext {
  readonly task: string;
  readonly epoch: number;
  readonly add: string;
  readonly link: string; // the task's own link, which its own list's pages list
  readonly ended: boolean;
  // Paused by the pause rule: its walk records what it lists but decides
  // nothing, so no entry's task copies a paused want.  `pausedAsking`:
  // whether a pause holds the lane its question's steps run in (Tasks
  // decides the lane); only that stops the list that asks and its page.
  readonly paused: boolean;
  readonly pausedAsking: boolean;
  readonly plan: Plan;
  readonly language?: string; // the one its add was made in
  readonly device?: string; // the one its add came from
  readonly loadLimit: number; // the setting, which Automatic how many takes
  // A look-up's walk (ARCHITECTURE.md, Adds and subscriptions, "A look-up
  // is an add"), whose preselection keeps the load limit (`preselecting`).
  readonly lookUp: boolean;
  // When the person asked for the walk's own list itself; none for a list
  // an entry led to, or one brought from old Arroxy.
  readonly askedAt?: Micros;
  // The name its task's search stands for (the contract's
  // `Input.search.match`): its own list gives its one place to the result
  // that fits the name (match.ts), whatever how many its choices say, until
  // Download the rest lifts that budget.
  readonly match?: Named;
  // Its task is another list's entry, which turned out to be a list.
  readonly ofEntry?: true;
  // Its task was made of words typed to search for (`Input.search`), not of a
  // pasted link (shipped.ts, `landingKind`).
  readonly typed?: true;
  // The how many it reads is the one the last how-many answer to the
  // task's question wrote, whose size that answer asked (`planned`); an
  // edit of how many since makes it false.
  readonly howManyAnswered: boolean;
  // The settings' version its layers are read at: with `plan`, all a row's
  // had mark reads of them, under whatever profile.
  readonly pin: number;
  // In a copy judging by fewer choices than its walk's (`unaskedOf`): the
  // walk's own choices about items (`itemChoicesOf`), under which a
  // turn-away about an item is written and shared.
  readonly judgedUnder?: string;
  // In a copy judging as an entry's own profile has it (`underMaker`): what a
  // task for the entry would make.  Its walk's own otherwise.
  readonly maker?: EntryMaker;
  // In a copy judging rows whose standing is known already, as a decision or
  // an answer not yet written has it: `takenAlone`'s answer for them.
  readonly alone?: boolean;
  // What its question asks: its choice prompts (the planner's
  // `listPrompts`) and their keys, which a page's screen leaves unset, and
  // whether it asks which entries (`entries: ask`, or Interactive) or how
  // many (`howMany: ask`), and which of the two a layer set to `ask` itself.
  readonly asks: {
    readonly prompts: ReadonlyArray<Prompt>;
    readonly keys: ReadonlySet<string>;
    readonly which: boolean;
    readonly howMany: boolean;
    readonly entriesOwn: ReadonlyArray<"entries" | "howMany">;
  };
  // The task's own probe's outcome once it found a list, whose own parts
  // the list's own entry keeps.
  readonly own?: Probed;
  // Its first probe hasn't ended this epoch: that probe, which lists its
  // own list, comes first among the walk's steps whatever the list
  // answers, and the walk isn't complete, since only its end writes the
  // list's offer.
  readonly probing: boolean;
}

// The list's question as its walk holds it, for Tasks to show and answer.
// `pending` while its page is listed (no list known yet included); `via`,
// the entry that leads to the asking list ('' for the task's own);
// `shown`, its page's entries in listing order as an answer names them
// (the picker's rows are `listedEntries`); `had`, how many of them lead to
// an item the library has as the add's duplicates choice skips; `dated`,
// whether every one has a date; `more`, whether more of the list can be
// listed; `listing`, whether listing more of it runs now; `looks`, the
// `list` intents that apply to it; `looked`, how many `list` intents the
// core took in this epoch (the contract's `looked`); `failed`, why a
// page past the first failed; `entries`, whether this list asks which
// entries or how many, with the count that stands; `stable`, whether a position names the same entry at every
// listing (never on a list that changes at each listing or lists newest
// first), and `reach`, the last position its listing reached, which the
// answer's ranges are held to.  `header`: what the asking list's listing
// said of it.
export interface ListQuestion {
  readonly pending: boolean;
  readonly via: string;
  readonly list?: ItemKey;
  readonly header?: ListFacts;
  // Which of a channel's tabs the list is, as its listing says.
  readonly tab?: Tab;
  readonly shown: ReadonlyArray<PageEntry>;
  readonly had: number;
  readonly dated: boolean;
  // The site's count of the list, else what a list listed to its end holds.
  readonly total?: number;
  // While pending, at most how many downloads its Download starts: `total`
  // within its how many, set only while every entry listed so far leads to
  // an item, since a list of lists, as a channel's tabs, holds more.
  readonly atMost?: number;
  readonly more: boolean;
  readonly listing: boolean;
  readonly looks: Looks;
  readonly looked: number;
  readonly failed?: Failed;
  readonly entries?: EntriesAsked;
  // On a which-entries page: the shown item entries the list's kind leaves
  // none of, which a profile or Your defaults set, so the answer may give
  // them a profile (`ListPick.missing`) instead of turning them away: `kind`
  // is the kind asked, `lacks` what they lack where they all lack the same,
  // else the kind asked, `has` the kinds they hold, `ids` them.  Absent when
  // none, and when the add or the task set the kind.
  readonly kindless?: {
    readonly kind: string;
    readonly lacks: string;
    readonly has: ReadonlyArray<string>;
    readonly ids: ReadonlyArray<string>;
  };
  // Whether the preselection also takes the entries not listed yet: what
  // its how many leaves room for once the page's entries have their places
  // (`preselection`); set whenever `entries` is.  `preselectsRestUpTo`: how
  // many of them at most, while it does and a how many caps it.
  readonly preselectsRest?: boolean;
  readonly preselectsRestUpTo?: number;
  readonly stable: boolean;
  readonly reach: number;
}
// The `list` intents a which-entries question offers: `more`, List more's
// position, a page past what is shown, while more can be listed, its how
// many leaves room and no List all lists on; `all`, List all, unless it
// lists to the end now; `stop`, Stop listing, while a listing it can stop
// runs; `again`, List again's intent after a page failed, on to the same
// place.
export interface Looks {
  readonly more?: number;
  readonly all: boolean;
  readonly stop: boolean;
  readonly again?: { readonly to: number } | "all";
}
const noLooks: Looks = { all: false, stop: false };

// What a list's entries prompt asks: which of the page's entries, or how
// many, with the count that stands if it is left.
export type EntriesAsked =
  | { readonly _tag: "which" }
  | { readonly _tag: "howMany"; readonly preselected: number | "all" };
// One entry of a page as an answer names it: Library's entry and its
// place in the walk's listing.
export interface PageEntry {
  readonly id: string;
  readonly position: number;
  readonly isList: boolean;
}
// One entry of a page as the picker shows it: Library's entry, its place
// in the walk's listing, what the listing and any probe told of it, its
// result for the task's kind (none on a list entry), whether that result
// is one the add's duplicates choice skips, whether its entry probe is
// filling it in, and whether the answer's preselection keeps it.
export interface ShownEntry {
  readonly id: string;
  readonly position: number;
  readonly leadsTo: ItemKey;
  readonly isList: boolean;
  readonly numbers: EntryNumbers;
  readonly title?: string;
  readonly catalog?: Catalog;
  readonly duration?: number;
  readonly live?: string; // "live" while it streams, as its probe or listing said
  readonly result?: string;
  readonly had: boolean;
  readonly hadBy?: HadBy; // the result it is had by, while its files are there
  readonly probing: boolean;
  readonly preselected: boolean;
  readonly out?: Why; // why its filters would leave it out, as they stand now
  readonly unsaid?: ReadonlyArray<string>; // the filters that can't judge it, as `RowData.unsaid`
  // The input of another ticked link of its paste that downloads its item
  // alone (`ListsDeps.pastedAs`).
  readonly pastedAs?: number;
}

// An answer to a list's question, as the contract's `Pick` gives it:
// `keep`, `again` and each profile's `entries` name shown entries by id or
// by an inclusive range of listing positions.  `keep` absent is the
// preselection, as `{preselected: {}}` is.
export type PickEntries = ReadonlyArray<string | { readonly from: number; readonly to: number }>;
export interface ListPick {
  readonly keep?:
    | PickEntries
    | { readonly allBut: PickEntries }
    | { readonly preselected: { readonly but?: PickEntries; readonly also?: PickEntries } }
    | "none";
  readonly again?: PickEntries;
  readonly howMany?: number | "all";
  // The profile every entry the answer keeps reads, unless a `profiles` row
  // names it.
  readonly profile?: string;
  readonly profiles?: ReadonlyArray<{
    readonly entries: PickEntries;
    readonly profile: string;
  }>;
  // The profile the shown entries its kind leaves none of read
  // (`ListQuestion.kindless`); `foldMissing` turns it into a `profiles` row.
  readonly missing?: string | null;
  readonly sizeOk?: SizeOk;
}

// Whether a kind came from a layer a profile can override, so a profile it is
// given changes it: not the add's or the task's own, which the person set for
// this link, nor a list task's or a started task's above them.
const profileKind = (layer: string) =>
  layer === "profile" || layer === "defaults" || layer === "type_defaults";

// An answer's `missing` as a `profiles` row for the entries its question holds
// for want of the kind (`ListQuestion.kindless`), placed first so a row naming
// one of them wins.  Everything after reads `profiles` alone.
export const foldMissing = (q: ListQuestion, pick: ListPick): ListPick => {
  if (pick.missing === undefined) return pick;
  const { missing, ...rest } = pick;
  const ids = q.kindless?.ids ?? [];
  return ids.length === 0 || missing === null
    ? rest
    : { ...rest, profiles: [{ entries: ids, profile: missing }, ...(rest.profiles ?? [])] };
};

// How an entry's probe came out, which its task's probe takes.
export type EntryOutcome =
  | { readonly _tag: "offer"; readonly probed: Probed }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed"; readonly failure: Failed }
  | { readonly _tag: "hold"; readonly hold: Hold };

// Whether a list is listed to its end, a stop or its budget, so its last
// entries are known, as `order: reversed` needs.  `left`: what its budget
// leaves (`leftOf`).
const listedEnough = (state: ListState, left: number): boolean => state !== "open" || left <= 0;

// Where an entry's look-up and its task take their turn among their add's
// steps (tasks.ts, `turnOrderOf`): by its place in its list, negated under
// `order: reversed`; one of the files a post of that list holds, at the
// post's place there and `inPost`, its place in the post, which no order
// reverses.  Every other list a walk found in its own gives its entries their
// places in itself, so such lists take turns: what lies between two places
// holds a post's files, not a playlist's thousands.
export interface TurnPlace {
  readonly entry: number;
  readonly inPost?: number;
}
// `list`: the walk's row for the list that holds the entries asked about.
const turnOrderIn = (c: WalkContext, list: WalkedDb | undefined) => {
  const placed = (position: number) => (reversed(c.plan.choices) ? -position : position);
  const isPost = list !== undefined && listDataOf(list).header?.kind === "post";
  return (r: { readonly position: number }): TurnPlace => {
    if (isPost && list.entry !== "") return { entry: placed(list.position), inPost: r.position };
    return { entry: isPost && c.ofEntry === true ? r.position : placed(r.position) };
  };
};

// A task the walk adds, in the walk's transaction: it reads its list
// task's layers, pin, library type pick and a copy of its want record.
// `self`: the task for the list's own parts, which probes its link as an
// item and never walks it.
export interface NewEntryTask {
  readonly list: string;
  readonly link: string;
  // What its entry leads to, by which the task knows its item (a feed
  // episode by its GUID), whatever link its offer names.
  readonly item: ItemKey;
  readonly turnOrder: TurnPlace;
  // The outermost list it came through whose entries don't land alone, none
  // when every one does: the list whose library type it takes where the list
  // task has no pick.
  readonly landsIn: Effect.Effect<ItemKey | undefined, unknown>;
  // Its own look-up is still to say whether it fits its list (`judgeChecked`).
  readonly toJudge?: true;
  readonly probe?: EntryOutcome;
  // The profile an answer gave its entry, read in place of the add's,
  // under the choices that answer changed.
  readonly profile?: string;
  // An answer named it to download again: its own layer sets
  // `duplicates: again`.
  readonly again?: true;
}

// A walk step that may run now; `question`, when it opens or fills in the
// list's question, which puts it in the question lane.
export interface WalkStep {
  readonly step: StepRef;
  readonly question?: "opens" | "fills";
  // The entry probe of a row an answer kept: it decides the entry when it
  // ends, so a pause doesn't hold it (tasks.ts, "A paused list still
  // finishes").
  readonly answered?: true;
  // When Download the rest was last asked of its list in this walk (`rest`), which passes
  // its add's pause asked before (tasks.ts, `pausedOf`).
  readonly restAt?: number;
  // An entry probe's place among its add's steps, its entry's own
  // (`NewEntryTask.turnOrder`); none for a list's own listing, or for one
  // that fills in a question, whose entry has no download yet.
  readonly turnOrder?: TurnPlace;
}

// A task the walk added, with the hold its probe is readied with when its
// entry probe met one the entry keeps.
export interface Added {
  readonly id: string;
  readonly hold?: Hold;
}

export type LookedUp =
  | { readonly _tag: "offer"; readonly probed: Probed }
  | { readonly _tag: "kept"; readonly ended: boolean }
  | { readonly _tag: "cancelled" }
  | { readonly _tag: "refused"; readonly failure: Failed };
export interface ListsDeps {
  readonly sql: SqlClient.SqlClient;
  readonly library: Library;
  readonly sites: () => Sites;
  readonly off?: OffParts; // what the core's off areas own; nothing when absent
  // The most a plain add keeps of a list no one has seen (`plannedAt`),
  // `sizeAsksPast` by default; a test sets its own.
  readonly unseenKeeps?: number;
  readonly context: (task: string) => Effect.Effect<WalkContext | undefined, unknown>;
  // The walk's screen is about to judge rows: Tasks fixes the tab filter the
  // walk reads, if it has not (`context` then reads it as fixed).
  readonly fixTabs: (task: string) => Effect.Effect<void, unknown>;
  // Inserts the task in the caller's transaction and answers its id.
  readonly addTask: (t: NewEntryTask) => Effect.Effect<string, unknown>;
  // Once the transaction that added them committed: readies each.
  readonly added: (tasks: ReadonlyArray<Added>) => Effect.Effect<void, unknown>;
  // The unended tasks of an add, each at its current epoch: the walks that
  // may walk a list already.
  readonly walksOf: (
    add: string,
  ) => Effect.Effect<ReadonlyArray<{ readonly task: string; readonly epoch: number }>, unknown>;
  // How a step's end lands: under its task's lock, after the offer that
  // started it, a defect failing the task.
  readonly landing: <E>(
    step: StepRef,
    body: (e: E) => Effect.Effect<void, unknown>,
  ) => (e: E) => Effect.Effect<void>;
  // Readies a walk step again with the hold it ended with, unless its task
  // is paused.
  readonly readyHeld: (step: StepRef, hold: Hold) => Effect.Effect<void, unknown>;
  // Ends the list task failed: a later page of its own list failed.
  readonly fail: (task: string, failure: Failed) => Effect.Effect<void, unknown>;
  // The task's walk listed its own list's header for the first time this
  // epoch, before any of its rows: it is a list task from now on.  Under
  // its lock.
  readonly found: (task: string, list: ItemKey, header: ListHeader) => Effect.Effect<void, unknown>;
  readonly notice: (
    task: string,
    epoch: number,
    code: string,
    params: Obj,
  ) => Effect.Effect<void, unknown>;
  // Dismisses the task's notices of `code` whose params hold `match` (a
  // key absent from `match`'s values, undefined, is absent from theirs).
  readonly dismiss: (
    task: string,
    epoch: number,
    code: string,
    match: Obj,
  ) => Effect.Effect<void, unknown>;
  // The doubt a name's search takes its result with, none where it has none:
  // the task's one `check_match` says it.
  readonly doubted: (
    task: string,
    epoch: number,
    doubt: Doubt | undefined,
  ) => Effect.Effect<void, unknown>;
  // Whether the open question's saved answer picks its entries itself.
  readonly picked: (task: string, epoch: number) => Effect.Effect<boolean, unknown>;
  readonly locked: (task: string) => <A, E>(self: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  // What a kept entry's task of the list task would make, as its plan
  // works it out and `begin` judges its duplicates by: under the add's
  // profile, or under `profile`, which an answer gave the entry, without
  // what the list's answers set.  What the screen judges a row an answer
  // gave a profile by, and every row's had mark.
  readonly entryMaker: (task: string, profile?: string) => Effect.Effect<EntryMaker, unknown>;
  // Whether the step runs now.
  readonly runs: (step: StepRef) => boolean;
  // What the look-up of a task still to judge came to, as `judgeChecked`
  // reads it: `kept`, one that ended with no offer or in a long wait;
  // `cancelled`, before it had one; `refused`, at a site the manifest
  // refuses; undefined while it goes on.
  readonly lookedUp: (task: string) => Effect.Effect<LookedUp | undefined, unknown>;
  // The task is its list's for good: it goes on past its look-up once readied.
  readonly judged: (task: string) => Effect.Effect<void, unknown>;
  // Removes tasks their list took out of the line, once that is written.
  readonly leave: (tasks: ReadonlyArray<string>) => Effect.Effect<void, unknown>;
  // Under the list task's lock: brings its steps in line after a write.
  readonly advance: (task: string) => Effect.Effect<void, unknown>;
  // The same as a step's end lands, but once for all those ended by now: it
  // reads the whole walk, and look-ups of a long list end many at a time.
  readonly advanceLanded: (task: string) => Effect.Effect<void, unknown>;
  // Of a paste's add, the items its ticked links lead to alone, each with
  // that link's input, the first link's where two do: an entry leading to
  // one isn't preselected (`overlapsOf`).  None for any other add.
  readonly pastedAs: (
    add: string,
  ) => Effect.Effect<ReadonlyArray<{ readonly item: ItemKey; readonly input: number }>, unknown>;
  // The files old Arroxy downloaded, which a list's entries may be had by
  // (old-files.ts).  Absent where this core looks for none.
  readonly oldFiles?: OldFiles;
}

// One entry decision, as `decisionsOf` and `decisionOf` read it.
export interface DecisionRow {
  readonly add: string;
  readonly entry: string;
  readonly list: ItemKey;
  readonly leadsTo: ItemKey;
  readonly isList: boolean;
  readonly link: string;
  readonly walk: { readonly task: string; readonly epoch: number };
  readonly at: Micros;
  readonly decision: "kept" | "turned_away";
  readonly task?: string;
  readonly position: number;
  // A kept decision's: the kind it was kept under (its list task's
  // resolved kind choice, or that of the profile an answer gave its
  // entry), and, once its task passed `begin`, the concrete kind that task
  // made and its plan's parts.
  readonly kind?: string;
  readonly made?: string;
  readonly parts?: ReadonlyArray<string>;
  // The filters that couldn't judge it, since its site doesn't say.
  readonly unsaid?: ReadonlyArray<string>;
  readonly reason?: { readonly code: string; readonly params?: Obj };
  readonly removed?: { readonly at: Micros; readonly withResult: boolean };
  // The list its task walks, once that task's probe found its link is a
  // list: completeness counts that list's entries, never this entry.
  readonly walks?: ItemKey;
  // The profile its list's task gave its entries, kept once that task is
  // removed, so the entry is still judged and added again under it.
  readonly profile?: string;
}

// A thing kept that has no file as its list keeps it, by a decision that kept
// it.  `came`: it had one, since removed; `gone`: it is no longer at its site;
// `otherwise`: the list holds a file of it all the same, of another kind or of
// a part of it.
export interface NotThere {
  readonly decision: DecisionRow;
  readonly came: boolean;
  readonly gone: boolean;
  readonly otherwise: boolean;
}

// One level of a task's origin, outermost list first: the list, the list
// task whose walk decided the entry, the entry and its numbers.
export interface OriginLevel {
  readonly list: ItemKey;
  readonly task: string;
  readonly entry: string;
  readonly numbers: EntryNumbers;
}

// `ended`: listed to its end; `stopped`: at its budget, with more left;
// `bounded`: a date bound stopped it; `failed`: a nested list that failed.
type ListState = "open" | "ended" | "stopped" | "bounded" | "failed";
// `shown`: on the page an open or pending question holds.
// `refused`: at a site the manifest refuses, left undecided (see the walk's
// rules above).
// `kept`: decided so, its task not made yet (`MADE_AT_ONCE`).
// `checking`: kept, its task in line, until that task's look-up says whether
// it fits (`judgeChecked`).
// `off`: as `checking`, but its task was cancelled: the walk no longer waits
// for it, and should a Retry look it up after all, it is judged then.
type RowState =
  | "unscreened"
  | "probing"
  | "waiting"
  | "shown"
  | "refused"
  | "kept"
  | "checking"
  | "off";
// Whether a row's decision is written: a restart and a new listing leave it.
const decidedRow = (r: { readonly state: string }) =>
  r.state === "kept" || r.state === "checking" || r.state === "off";
// As rows are counted: `out`, a shown row its filters would leave out
// (`RowData.out`), which counts toward its page, a load limit's listed
// entries, but not toward its budget, as a row they turned away doesn't;
// `shown`, the rest of the page.
type Counted = RowState | "out";

// One listing of a list, from where it began to its end, a listing resumed
// from its cursor included: the id Library tells its batches apart by, the
// cursor after its last batch, and whether it began at the list's top with
// no position range at the site.  Carried and dropped as one.
interface Listing {
  readonly id: string;
  readonly cursor?: EngineJson;
  readonly fromTop: boolean;
}
// A list row's data.
interface ListData {
  readonly link?: string;
  readonly parent?: ItemKey;
  readonly header?: ListFacts;
  readonly tab?: string; // the tab its listing says it is
  readonly heard?: true; // a listing of this epoch gave its header
  // A restart carried it over, and no listing of this epoch has begun:
  // its listing and rows are those of the site filters `filters` names,
  // which `relist` compares with this epoch's.
  readonly carried?: true;
  readonly listing?: Listing;
  // What the walk answered the listing's last batch, `more` for a batch no
  // row follows (`SitesWalk.entries`' `last`), which an `enough` can't
  // stop; a probe that returns after `more` listed the list to its end.
  readonly answered?: "more" | "enough";
  readonly noticed?: boolean; // its `kept_first` is written
  readonly refused?: number; // the count its `sites_refused` says
  readonly unrecognized?: number; // the count its `entries_unrecognized` says
  // Listed to its end: what is left is screened from its rows, with no
  // listing, through a stop and Download the rest.
  readonly toEnd?: boolean;
  readonly listed?: number;
  readonly reach?: number; // the last position its listings reached
  readonly trail?: ReadonlyArray<ScreenRow>; // the last rows screened, for the date stop
  // The profile its entries read: a nested list's, as an answer gave its
  // entry, or the page list's, as its answer's `profile` gave all of its
  // entries, those listed later included.
  readonly profile?: string;
  // While it asks: how far the question's `list` intents asked it to list
  // (absent: its first page), why a later page failed, which stops it
  // until the next intent, and the position of the row at which a date
  // bound stopped it, past which nothing is screened once its question
  // is over.  None of them outlives its epoch.
  readonly look?: Look;
  readonly failed?: Failed;
  // A nested list the site says is gone: not walked, yet no failure to retry.
  readonly gone?: boolean;
  // When the person last asked Download the rest of it of this walk
  // (`rest`), until the walk's task ends: its listing and its rows' probes
  // list through a pause asked before it (`WalkStep.restAt`), and no other
  // walk of the add, which the person didn't ask, does.  An older core kept
  // the stamp on the add's budget row for the list
  // (`tasks_budgets.rest_at`), which every walk of the add reads, as that
  // core did, until a walk that walks the list ends (tasks.ts, `end`).
  readonly restAt?: number;
  // On the task's own list's row: Download the rest asked of this walk of
  // a list it has no row for yet, by the entry that leads to it, which
  // stamps that list once the walk reaches it (`restsOf`).
  readonly restsBelow?: { readonly [entry: string]: number };
  readonly bound?: number;
  // How many `list` intents its questions took in this epoch: the
  // contract's `looked`, which says what keeps it and what drops it.
  readonly looked?: number;
  // The filters its listing asks the site to apply, as the listing began:
  // whenever the walk's choices give other ones the list is listed again
  // from its top, and `relist` says the listing running under the old ones
  // is to stop, with the entry probes of the rows that went (`probes`,
  // their entries).  `own`: that listing found it out itself, in its own
  // batch, and ends by answering `enough`, so `steps` doesn't stop it.
  readonly filters?: ReadonlyArray<Filter>;
  readonly relist?: { readonly probes: ReadonlyArray<string>; readonly own?: true };
  // What an answer gave entries no row of the list holds, which the rows
  // listed later take: those still undecided when the list was listed
  // again, since their rows went with the old listing (a pick whose entry
  // probe was still running, a profile of its own, a Download again), and
  // those an answer named that its page didn't show (`RowData.unshown`).
  readonly picks?: {
    readonly [entry: string]: {
      readonly picked?: true;
      readonly profile?: string;
      readonly again?: true;
      readonly left?: true;
      readonly unshown?: true;
      readonly outside?: true;
    };
  };
  // How far the listings of this list reached before it was last listed
  // again: while the listing since is short of it, the walk lists on for
  // the entries an answer keeps that no row holds yet (`seeks`), so what
  // the person picked before a filter change is found again, and a name it
  // never reaches waits without walking the whole list.
  readonly heldTo?: number;
  // An everything-but answer took it: an entry another link of the paste
  // downloads is kept wherever the walk lists it, unless that answer named
  // it (`overlapsOf`).
  readonly keepsPasted?: true;
  // Whether what was last asked of it takes one entry of it (`takenAlone`): as
  // its which-entries answer landed (`answersOne`), since the budget moves as
  // rows are decided, and never once Download the rest was asked.  Absent
  // before either, when its how many says.
  readonly one?: boolean;
  // What its which-entries page's rows were last judged under (`rejudge`):
  // a digest of the choices they read and of the add's entries turned away
  // for their item, so they are judged again only when either changes.
  readonly judged?: string;
  // What its shown rows' `lib` was last judged under (`libUnderOf`): when
  // a choice it digests moves, every one is judged again.
  readonly libUnder?: string;
}
// How far a which-entries question lists its list: `to`, the listing
// position the last List more asked for, and `fill`, the last position it
// fills in, at most a load limit's past what was listed when it asked;
// `all`, on to its end, filling in nothing more; `stop`, no further for
// now, the rows listed meanwhile still shown under `to` or `all`.
interface Look {
  readonly to?: number;
  readonly fill?: number;
  readonly all?: true;
  readonly stop?: true;
}

// A look-up as an entry row keeps it: the item it found and what the page
// shows of its offer.  The offer and the downloader's data live apart, in
// `tasks_walked_probes`, since every read of a walk reads its rows, on each
// pass and each read of a page that waits for its answer, and a look-up can
// be megabytes: the offer is read where the row is judged (`offerOf`), the
// data only for the row's task (`outcomeOf`).
type RowProbed = {
  readonly item: ItemKey;
  readonly catalog: Catalog;
  readonly duration?: number;
  readonly live?: string;
};
type RowOutcome =
  | Exclude<EntryOutcome, { readonly _tag: "offer" }>
  | { readonly _tag: "offer"; readonly probed: RowProbed };
// An entry row's data: the row as listed, and its entry probe's outcome.
interface RowData {
  readonly link: string;
  // As its listing gave it, and whether it was only a preview then: a page
  // and its answer judge it alike, though the person signs in between.
  readonly row: ListedRow & Pick<ScreenRow, "preview">;
  readonly probed?: RowProbed; // the listing's whole offer, as a gallery's
  readonly outcome?: RowOutcome;
  readonly atSite?: ReadonlyArray<Filter["field"]>; // the filters its listing applied at the site
  // Shown: whether its entry probe is wanted now, to fill it in.
  readonly probe?: true;
  readonly profile?: string; // the profile an answer gave it, until its task is added
  readonly again?: true; // an answer named it to download again
  // An answer picked it while its entry probe ran, or named it to keep
  // before the walk listed it: kept once that probe ends or the walk lists
  // it, whatever the budget, unless a filter turns it away, through a Retry
  // too.
  readonly picked?: true;
  // An answer left it out before the walk listed it: turned away when
  // listed, by a filter that leaves it out, else `not_picked`.
  readonly left?: true;
  // The answer that picked it or left it out didn't show it, so where it
  // falls among the list's places is worked out as the walk lists it, as
  // `placesOver` works it out for the page: one left out takes the place it
  // would have taken; one kept with no place left is kept outside them.
  readonly unshown?: true;
  // An answer kept it outside the list's places, which added one to the
  // list's stored budget (`placesOver`'s shift, `screenOne`): turned away
  // later, by its entry probe's outcome say, or set aside at a refused site,
  // it takes that one back (`decide`, `setAside`), so the room for the
  // entries listed later stays the how many less what was kept.
  readonly outside?: true;
  // An answer kept it while its entry probe ran, which decides it when that
  // ends, a paused walk included: its task copies the pause as any the answer
  // adds does, so deciding it downloads nothing.
  readonly answered?: true;
  // Shown on a which-entries page: why its filters would leave it out, as
  // they stand now, which the answer decides it by (`Screened`'s code and
  // params, `sameItemAs` naming another entry of the add turned away for
  // its item).
  readonly out?: Why;
  // Shown, or waiting for the list's end: the filters that keep it only
  // since its site doesn't say what they read (`Screened`).  Never a
  // language or a size a look-up is still to say.
  readonly unsaid?: ReadonlyArray<string>;
  // Shown, an item entry: Library's verdict on its item under the walk's
  // choices (`libOf`), as last judged (`judgeShown`), which the page shows
  // and its prompt counts.  It decides nothing: `begin` judges
  // duplicates as they stand.
  readonly lib?: Lib;
}
// `by`: the result it is had by, while its files are there; none in a row
// an older core judged.
type Lib = { readonly state: ResultState; readonly had: boolean; readonly by?: HadBy };
const sameLib = (a: Lib | undefined, b: Lib) =>
  a?.state === b.state && a.had === b.had && isDeepStrictEqual(a.by, b.by);
// Why a row is, or would be, turned away.
type Why = { readonly code: string; readonly params?: Obj };
// What the screen says of a row, as its page shows it (`RowData`).
type Said = { readonly out?: Why; readonly unsaid?: ReadonlyArray<string> };
const unsaidOf = (s: { readonly unsaid?: ReadonlyArray<string> }): Pick<Said, "unsaid"> =>
  s.unsaid === undefined ? {} : { unsaid: s.unsaid };
const saidOf = (
  s:
    | { readonly _tag: "turned_away"; readonly reason: Why }
    | Exclude<Verdict, { readonly _tag: "turned_away" }>,
): Said => (s._tag === "turned_away" ? { out: s.reason } : s._tag === "kept" ? unsaidOf(s) : {});
// Why an entry was turned away, as a decision is written: a known code,
// with `params` always.  Rows written before may lack `params`.
type LeftOut = (typeof LeftOutCode.strict)["Type"];
// How a list words what each filter left out (contract `leftOutFor`).
const leftOutByMiss: { readonly [miss: string]: LeftOut } = {
  short: "too_short",
  long: "too_long",
  old: "too_old",
  new: "too_new",
  few: "few_views",
  many: "many_views",
  live: "live",
  recorded: "not_live",
};
const leftOutByFilter: { readonly [filter: string]: LeftOut } = {
  "filter.duration": "length",
  "filter.date": "date",
  "filter.views": "views",
  "filter.title": "title",
  "filter.position": "position",
  "filter.language": "language",
  "filter.size": "size",
};
/**
 * What a list says it left an entry out for (contract `TaskRecord.leftOut`), from
 * its turn-away's reason; none where a person's own pick left it out, or for one
 * at a refused site, which has a notice of its own.
 */
export const leftOutAs = (reason: {
  readonly code: string;
  readonly params?: Obj | undefined;
}): LeftOut | undefined => {
  const { filter, miss } = reason.params ?? {};
  switch (reason.code) {
    case "filter":
      return leftOutByMiss[String(miss)] ?? leftOutByFilter[String(filter)] ?? "other";
    case "before_start":
    case "wrong_kind":
    case "preview_only":
      return reason.code;
    default:
      return undefined;
  }
};
type TurnedAway = { readonly code: (typeof TurnedAwayCode.strict)["Type"]; readonly params: Obj };
interface WalkedDb {
  readonly task: string;
  readonly add_key: string;
  readonly epoch: number;
  readonly row: "list" | "entry";
  readonly list_site: string;
  readonly list_id: string;
  readonly entry: string;
  readonly seq: number;
  readonly position: number;
  readonly state: string;
  readonly data: string;
}
const listDataOf = (r: WalkedDb) => JSON.parse(r.data) as ListData;
// Where a shown row is: its walk, list and entry.
type ShownAt = Pick<WalkedDb, "task" | "epoch" | "list_site" | "list_id" | "entry">;
interface DecisionDb {
  readonly add_key: string;
  readonly entry: string;
  readonly list_site: string;
  readonly list_id: string;
  readonly leads_site: string;
  readonly leads_id: string;
  readonly is_list: number;
  readonly link: string;
  readonly walk_task: string;
  readonly via: string;
  readonly walk_epoch: number;
  readonly at: number;
  readonly decision: "kept" | "turned_away";
  readonly task: string | null;
  readonly judged_under: string | null;
  readonly position: number;
  readonly kind: string | null;
  readonly made: string | null;
  readonly parts: string | null;
  readonly unsaid: string | null;
  readonly alone: number;
  readonly reason: string | null;
  readonly removed: number | null;
  readonly removed_with_result: number | null;
  readonly walks_site: string | null;
  readonly walks_id: string | null;
  readonly profile: string | null;
}

// Whether an entry probe waits out a hold itself, for every hold code, so a
// new one is decided here: those that pass by themselves soon, whatever the
// item, as a slot, pacing, a cooldown (a quota, a site's allowance, hours
// long, included), a backoff, a tool being set up and another lookup of the
// same item do.  Any other, such as a premiere days
// away or a sign-in, keeps its entry and becomes its task's (the walk's
// rules, "An entry probe that ends").  A probe meets no folder, delivery
// or processor hold; they keep the entry too.
const waitsOut = {
  slot: true,
  pacing: true,
  cooldown: true,
  blocked: true,
  after_trial: true,
  quota: true,
  allowance: true,
  backoff: true,
  no_answer: true,
  failing: true,
  site_failing: true,
  tool_setup: true,
  tool_retry: true,
  no_connection: true,
  looking_up: true,
  sign_in: false,
  page_unread: false,
  turned_away: false,
  account_check: false,
  browser_sign_in: true,
  link_stopped: false,
  not_yet: false,
  not_yet_untimed: false,
  starts_at: false,
  terms_unread: false,
  live_processing: false,
  route_down: false,
  proxy_refused: false,
  proxy_unusable: false,
  system_proxy_down: false,
  folder_offline: false,
  folder_full: false,
  drive_error: false,
  drive_writing: false,
  same_parts: false,
  earlier_delivery: false,
  replace_unfinished: false,
  day_open: false,
  processor_backoff: false,
} satisfies { readonly [code in keyof typeof holds]: boolean };
export const waitedOut = (code: Hold["code"]) => waitsOut[code];

// A probe's end as a probe can end: Sites' type admits `reprobe`, which no
// probe answers (until Sites types it so, a defect of Sites' own).
export const probeEnd = (e: SiteEnded<Probed>): Ended<Probed> =>
  e._tag === "reprobe"
    ? {
        _tag: "failed",
        failure: {
          code: "engine_error",
          params: { engine: "arroxy", output: "a probe asked to probe again" },
        },
      }
    : e;

// Whether a link's first probe walks the list it finds: one that takes its
// list, and one naming an item, whose probe may find a list; not one naming
// both whose item it takes (ARCHITECTURE.md, Questions, "Item or list").
const walksFirst = (choices: Plan["choices"], names: "item" | "list" | "both") =>
  names === "item" || takesList(choices, names);

const keyOf = (site: string, id: string): ItemKey => ({ site, id });
// A list's key as one string, for maps.
const nearKey = (k: ItemKey) => `${k.site}\u0000${k.id}`;
// Where the walk's answers stand toward its lists (`nearOf`).
type Near = ReadonlyMap<string, "below" | "bounded" | "above">;
// The choices about items a row is judged under, as one fingerprint: the
// kind and each choice's value, wherever it came from.  Another entry of
// an item shares a turn-away about the item only under the same (`judge`),
// so neither a profile an answer gives one entry nor a profile edited
// before a later walk carries another's verdict.
const itemChoicesOf = (plan: Plan) =>
  createHash("sha256")
    .update(
      canon([
        plan.kind.value,
        Object.fromEntries(
          Object.entries(plan.choices)
            .filter(([k]) => !listLevel.has(k))
            .map(([k, choice]) => [k, choice.value]),
        ),
      ]),
    )
    .digest("base64url");
// A listing's header as Library records the list.
const factsOf = (header: ListHeader): ListFacts => ({
  link: header.link,
  kind: header.kind,
  newestFirst: header.newestFirst,
  ...(header.changes === undefined ? {} : { changes: header.changes }),
  ...(header.total === undefined ? {} : { total: header.total }),
  ...(header.title === undefined ? {} : { title: header.title }),
  ...(header.catalog === undefined ? {} : { catalog: header.catalog }),
});
// The look-up a row keeps, its entry probe's, else the whole offer its
// listing gave.
const keptProbed = (d: RowData): RowProbed | undefined =>
  d.outcome?._tag === "offer" ? d.outcome.probed : d.probed;
const rowProbedOf = (p: Probed): RowProbed => ({
  item: p.item,
  catalog: p.offer.catalog,
  ...(p.offer.duration === undefined ? {} : { duration: p.offer.duration }),
  ...(p.offer.live === undefined ? {} : { live: p.offer.live }),
});
const sameKey = (a: ItemKey | undefined, b: ItemKey | undefined) =>
  a !== undefined && b !== undefined && a.site === b.site && a.id === b.id;
const sameRow = (a: WalkedDb, b: WalkedDb) =>
  a.row === b.row && a.list_site === b.list_site && a.list_id === b.list_id && a.entry === b.entry;
const parse = <A>(s: string | null): A | undefined =>
  s === null ? undefined : (JSON.parse(s) as A);

const decisionOfDb = (d: DecisionDb): DecisionRow => ({
  add: d.add_key,
  entry: d.entry,
  list: keyOf(d.list_site, d.list_id),
  leadsTo: keyOf(d.leads_site, d.leads_id),
  isList: d.is_list === 1,
  link: d.link,
  walk: { task: d.walk_task, epoch: d.walk_epoch },
  at: d.at,
  decision: d.decision,
  ...(d.task === null ? {} : { task: d.task }),
  position: d.position,
  ...(d.kind === null ? {} : { kind: d.kind }),
  ...(d.made === null ? {} : { made: d.made }),
  ...(d.parts === null ? {} : { parts: JSON.parse(d.parts) as ReadonlyArray<string> }),
  ...(d.unsaid === null ? {} : { unsaid: JSON.parse(d.unsaid) as ReadonlyArray<string> }),
  ...(d.reason === null ? {} : { reason: JSON.parse(d.reason) as DecisionRow["reason"] & {} }),
  ...(d.removed === null
    ? {}
    : { removed: { at: d.removed, withResult: d.removed_with_result === 1 } }),
  ...(d.walks_site === null || d.walks_id === null
    ? {}
    : { walks: keyOf(d.walks_site, d.walks_id) }),
  ...(d.profile === null ? {} : { profile: d.profile }),
});

// The task for a list's own parts: its entry leads to the list it is in.
const leadsToOwnList = (d: DecisionDb | undefined) =>
  d !== undefined && d.leads_site === d.list_site && d.leads_id === d.list_id;

// A list's offer as its own parts' task takes it, at its first epoch and
// at each probe after: an item's, whatever the list's link probes as.
export const itemOffer = ({ list: _list, ...item }: Offer): Offer => item;

// The page's rows an answer names, by id or by a range of positions.
const namedOf = (
  rows: ReadonlyArray<{ readonly entry: string; readonly position: number }>,
  sel: PickEntries,
) => {
  const ids = new Set(sel.filter((x) => typeof x === "string"));
  const ranges = sel.filter((x) => typeof x !== "string");
  return new Set(
    rows
      .filter(
        (r) => ids.has(r.entry) || ranges.some((x) => r.position >= x.from && r.position <= x.to),
      )
      .map((r) => r.entry),
  );
};
const isAllBut = (k: ListPick["keep"]): k is { readonly allBut: PickEntries } =>
  typeof k === "object" && k !== null && !Array.isArray(k) && "allBut" in k;
// The preselection, edited: absent `keep` is the same with nothing named.
const editedOf = (k: ListPick["keep"]) =>
  k === undefined
    ? {}
    : typeof k === "object" && !Array.isArray(k) && "preselected" in k
      ? k.preselected
      : undefined;

// Why a list's answer can't be taken, if it can't (`pick_refused`).
export type PickRefused =
  | "past_listing"
  | "range_reversed"
  | "positions_change"
  | "again_not_kept"
  | "again_list"
  | "but_also";
// What an answer about which entries does to a page, its one reading:
// the rows it keeps (every one for the preselection, less those it leaves
// out, `but`; all but those named; only those named; or none), the rows it
// keeps beyond the preselection's places (`also`), those it names to
// download again, each
// row's own profile (`profile` is the answer's one for all, which `profiles`
// rows win over, and which a caller reads beside this), and the list's budget once answered (`resolved`, the
// how many the list's choices resolve to, for the preselection; `open`, no
// limit; `closed`, nothing more); `later`, the ids it names that the page
// doesn't show, each applied when the walk lists it (`RowData.unshown`): those
// it keeps (a list of entries', `also`'s, and Download again's under the
// preselection), leaves out (`allBut`'s, `but`'s), names to download again
// and gives profiles; or why it can't be taken: a range of
// positions on a list whose positions shift, one that counts backwards (3-1),
// or past what its listing reached; Download again naming an entry the
// answer doesn't keep, or a list entry, which has no task of its own,
// whether the page shows it or not (`lists`, the ids it names that the page
// doesn't show which Library knows lead to lists); an entry both left out
// of the preselection and also kept.
export const pickOutcome = (
  page: {
    readonly shown: ReadonlyArray<{
      readonly id: string;
      readonly position: number;
      readonly isList: boolean;
    }>;
    readonly stable: boolean;
    readonly reach: number;
    readonly lists: ReadonlySet<string>;
  },
  pick: ListPick,
):
  | { readonly _tag: "refused"; readonly why: PickRefused }
  | {
      readonly _tag: "taken";
      readonly kept: ReadonlySet<string>;
      readonly but: ReadonlySet<string>;
      readonly also: ReadonlySet<string>;
      readonly again: ReadonlySet<string>;
      readonly profiles: ReadonlyMap<string, string>;
      readonly budget: "resolved" | "open" | "closed";
      readonly later: Later;
    } => {
  const rows = page.shown.map((e) => ({ entry: e.id, position: e.position }));
  const keep = pick.keep;
  const edited = editedOf(keep);
  const named = [
    ...(Array.isArray(keep) ? [keep as PickEntries] : []),
    ...(isAllBut(keep) ? [keep.allBut] : []),
    ...(edited?.but === undefined ? [] : [edited.but]),
    ...(edited?.also === undefined ? [] : [edited.also]),
    ...(pick.again === undefined ? [] : [pick.again]),
    ...(pick.profiles ?? []).map((p) => p.entries),
  ].flat();
  const ids = new Set(rows.map((r) => r.entry));
  if (named.some((x) => typeof x !== "string") && !page.stable)
    return { _tag: "refused", why: "positions_change" };
  if (named.some((x) => typeof x !== "string" && x.to < x.from))
    return { _tag: "refused", why: "range_reversed" };
  if (named.some((x) => typeof x !== "string" && x.to > page.reach))
    return { _tag: "refused", why: "past_listing" };
  // The ids among `es` the page doesn't show.
  const unshown = (es: PickEntries | undefined) =>
    new Set((es ?? []).filter((x): x is string => typeof x === "string" && !ids.has(x)));
  const but = namedOf(rows, edited?.but ?? []);
  const also = namedOf(rows, edited?.also ?? []);
  const butLater = unshown(edited?.but);
  const alsoLater = unshown(edited?.also);
  if ([...but].some((e) => also.has(e)) || [...butLater].some((e) => alsoLater.has(e)))
    return { _tag: "refused", why: "but_also" };
  const leftOut = isAllBut(keep) ? namedOf(rows, keep.allBut) : but;
  const kept =
    edited !== undefined || isAllBut(keep)
      ? new Set([...ids].filter((e) => !leftOut.has(e)))
      : keep === "none"
        ? new Set<string>()
        : namedOf(rows, keep as PickEntries);
  const again = namedOf(rows, pick.again ?? []);
  const againLater = unshown(pick.again);
  // What the answer keeps of the ids the page doesn't show.
  const keptLater =
    edited !== undefined
      ? new Set([...alsoLater, ...[...againLater].filter((e) => !butLater.has(e))])
      : Array.isArray(keep)
        ? unshown(keep as PickEntries)
        : new Set<string>();
  const leftLater = isAllBut(keep) ? unshown(keep.allBut) : butLater;
  if (
    [...again].some((e) => !kept.has(e)) ||
    [...againLater].some((e) => (isAllBut(keep) ? leftLater.has(e) : !keptLater.has(e)))
  )
    return { _tag: "refused", why: "again_not_kept" };
  if (
    page.shown.some((e) => e.isList && again.has(e.id)) ||
    [...againLater].some((e) => page.lists.has(e))
  )
    return { _tag: "refused", why: "again_list" };
  const profiles = new Map<string, string>();
  const profilesLater = new Map<string, string>();
  for (const p of pick.profiles ?? []) {
    for (const id of namedOf(rows, p.entries)) profiles.set(id, p.profile);
    for (const id of unshown(p.entries)) profilesLater.set(id, p.profile);
  }
  return {
    _tag: "taken",
    kept,
    but,
    also,
    again,
    profiles,
    budget: edited !== undefined ? "resolved" : isAllBut(keep) ? "open" : "closed",
    later: { kept: keptLater, left: leftLater, again: againLater, profiles: profilesLater },
  };
};
// An answer's ids its page doesn't show (`pickOutcome`'s `later`).
export interface Later {
  readonly kept: ReadonlySet<string>;
  readonly left: ReadonlySet<string>;
  readonly again: ReadonlySet<string>;
  readonly profiles: ReadonlyMap<string, string>;
}
// How many entries a write that takes a list keeps: the contract's `Size`,
// whose comment says what each field means; it asks past `sizeAsksPast`.
export interface Size {
  readonly count?: number;
  readonly skipped?: number;
  readonly known: boolean;
  readonly ask?: true;
  readonly paused?: true; // set by Tasks, which knows what the yes does (`addsPaused`)
}
const sizeAsksPast = 1000;
export const sized = (count: number | undefined, known: boolean, skipped = 0): Size => ({
  ...(count === undefined ? {} : { count }),
  known: count !== undefined && known,
  ...(count === undefined || skipped === 0 ? {} : { skipped }),
  ...(count === undefined || count > sizeAsksPast ? { ask: true as const } : {}),
});
// The person's yes to a size (the contract's `SizeOk`): the size they
// saw, or `true`, a yes to any size.
export type SizeOk = true | Size;
// Whether the yes `ok` covers the size `now` the core counts as the write
// runs: `true` any; a size seen with no count any, its yes being to an
// unknown number; else a count at most the one seen.
export const sizeCovered = (ok: SizeOk | undefined, now: Size): boolean =>
  ok === true ||
  (ok !== undefined &&
    (ok.count === undefined || (now.count !== undefined && now.count <= ok.count)));
// A size as a how many bounds it (`cap`, a look-up's Download keeping
// its preselection, `preselecting`): the count within it, and with no
// count no yes, as for a plain add's list, which keeps that many of each
// list it walks without asking.
export const capped = (s: Size, cap: number | "all"): Size =>
  cap === "all" || (s.count !== undefined && s.count <= cap)
    ? s
    : s.count === undefined
      ? { known: false }
      : sized(cap, false);
// What several writes keep together, such as an add's Download over the
// questions of its tasks: unknown once any part is, and then asking only
// where a part asks, since a part unknown but bounded by a how many, as a
// look-up's list not listed yet is, needs no yes.
export const sumSizes = (sizes: ReadonlyArray<Size>): Size => {
  const s = sized(
    sizes.every((s) => s.count !== undefined) ? sizes.reduce((n, s) => n + s.count!, 0) : undefined,
    sizes.every((s) => s.known),
    sizes.reduce((n, s) => n + (s.skipped ?? 0), 0),
  );
  if (s.count !== undefined || sizes.some((p) => p.ask)) return s;
  const { ask: _ask, ...bounded } = s;
  return bounded;
};

// The how many a how-many answer sets, the choice every list of the walk
// reads: the count it names, the preselected one where it names
// none, as the prompt promises; none for an answer that keeps none of the
// page, or one to a question that asks no how many.  Tasks writes it with
// the answer's choices.
export const answeredHowMany = (
  asked: EntriesAsked | undefined,
  pick: ListPick,
): number | "all" | undefined =>
  asked?._tag === "howMany" && pick.keep !== "none"
    ? (pick.howMany ?? asked.preselected)
    : undefined;
// The walk's context as a how-many answer of `n` leaves it: its how many
// set, no longer asked, as Tasks writes it.  Its question asked how many,
// so the plan has the choice.
const withHowMany = (c: WalkContext, n: number | "all"): WalkContext => {
  const { asked: _asked, ...was } = c.plan.choices["howMany"]!;
  return {
    ...c,
    plan: { ...c.plan, choices: { ...c.plan.choices, howMany: { ...was, value: n } } },
  };
};

// The add's row an answer writes for its list, its budget once answered
// (`budget` null, no limit): an answer that keeps none of the page, as
// Discard after an answer, closes the list whatever its question asked; a
// which-entries answer's outcome (`pickOutcome`) is the how many the
// list's choices resolve to with the list taken whole, a user-set count
// holding, for the preselection, no limit for everything-but, closed for
// a list of entries.  Any other answer, a how-many one included, writes
// none, and the list keeps the budget its plan resolves.
// How many a which-entries question's preselection keeps of its list:
// all, as a question that asks which entries takes it whole, but a
// look-up's the load limit, since its Download takes the preselection
// with no one having chosen, as a plain add of the link would; its `kind`'s
// own how many, as a search's top result, holds over both, and a user-set
// how many over that.
const preselecting = (c: Bounded, kind: string | undefined) =>
  budgetIn(c, { kind, whole: !c.lookUp });
type Bounded = Pick<WalkContext, "plan" | "loadLimit" | "lookUp" | "match">;
// `budgetOf` in this walk: a name's search keeps one, but its page is bounded
// by nothing, so the results beside the one taken can be shown and picked.
const budgetIn = (c: Omit<Bounded, "lookUp">, list: Parameters<typeof budgetOf>[2]) =>
  c.match === undefined
    ? budgetOf(c.plan.choices, c.loadLimit, list)
    : list?.page === true
      ? "all"
      : 1;

// Whether an answer's budget row bounds the lists below it: a look-up's
// answered by its preselection under a how many (`preselecting`), as a
// plain add's lists keep that many, never one a person chose entries of.
// Decided as the answer lands and recorded with it, so Download the rest,
// which lifts the row's budget, leaves the lists below as they were.
const boundsBelow = (
  c: Pick<WalkContext, "lookUp">,
  b: { readonly budget: number | null; readonly closed: boolean } | undefined,
) => c.lookUp && b?.budget != null && !b.closed;

const answeredBudget = (
  c: Bounded,
  kind: string | undefined,
  asked: EntriesAsked | undefined,
  pick: ListPick,
  outcome: "resolved" | "open" | "closed",
  shift = 0,
): { readonly budget: number | null; readonly closed: boolean } | undefined => {
  if (pick.keep === "none") return { budget: null, closed: true };
  if (asked?._tag !== "which") return undefined;
  if (outcome !== "resolved") return { budget: null, closed: outcome === "closed" };
  const b = preselecting(c, kind);
  // `shift`: `placesOver`'s, for an edited preselection ("The answer decides the page").
  return { budget: b === "all" ? null : b + shift, closed: false };
};

// An answer not yet written, as `answerSize` reads it: the choices it
// sets beside its pick, as the walk resolves them, one it unsets that
// nothing beneath sets undefined; what an entry it gives
// a profile would make, that profile read without them as once written;
// and `gone`, the profiles it gives that the user no longer has.
export interface AnswerDraft {
  readonly choices: { readonly [key: string]: Plan["choices"][string] | undefined };
  readonly maker: (profile?: string) => Effect.Effect<EntryMaker, unknown>;
  readonly gone?: ReadonlySet<string>;
}
// What a draft answer keeps under each profile it gives entries: the
// contract's `Planned.screened`, whose comment says what each field means.
export interface Screened {
  readonly byProfile: ReadonlyArray<{
    readonly profile?: string;
    readonly count?: number;
    readonly known: boolean;
    readonly gone?: true;
  }>;
  readonly entries: ReadonlyArray<{
    readonly entry: string;
    readonly out?: Why;
    readonly unsaid?: ReadonlyArray<string>;
    readonly had?: true;
  }>;
  readonly preselected?: ReadonlyArray<string>;
  readonly preselectsRest?: true;
  readonly preselectsRestUpTo?: number;
}

// The places a list's budget leaves, which the preselection gives out in
// listing order: `take(out)` gives one to a row unless the filters leave it
// out or none is left, `left` says whether any remain, for the entries not
// listed yet, and `upTo` how many, absent when none remain or the budget is
// all.  A row the library has takes one too.
const placesOf = (budget: number | "all", already: number) => {
  let room = budget === "all" ? Number.POSITIVE_INFINITY : Math.max(0, budget - already);
  return {
    take: (out: boolean) => {
      if (out || room <= 0) return false;
      room -= 1;
      return true;
    },
    left: () => room > 0,
    upTo: () => (room > 0 && Number.isFinite(room) ? room : undefined),
  };
};

// How the list's how many places fall on the page's rows, in listing order,
// under the preselection and, with `edit`, an answer that edits it: the one
// reading the question's preselection, an answer and its Accept share.
// A row takes a place unless its filters leave it out (`out`), another
// link of the paste downloads it (`pasted`) or a name's search takes another
// result (`only`, the one it takes, null while it can't tell yet), while
// places are left (`placesOf`); those are the preselection (`placed`), and `rest`/`upTo`
// say what the places left give the entries not listed yet.  The answer
// keeps (`kept`) every row but those it leaves out (`but`), which keep the
// place they took, a pasted row it doesn't name, and those past the places
// (`beyond`), which wait undecided; a row the filters leave out stays
// kept, for its filters to turn away.  One it also keeps (`also`) or
// names to download again is kept wherever it is.  `shift` is those kept
// past the places (`outside`) less the left-out within them, which the
// list's stored budget adds so the room for the entries listed later stays
// its how many less what the preselection took and the add kept before.
export const placesOver = (
  budget: number | "all",
  already: number,
  rows: ReadonlyArray<{ readonly entry: string; readonly out: boolean; readonly pasted: boolean }>,
  edit: {
    readonly but?: ReadonlySet<string>;
    readonly also?: ReadonlySet<string>;
    readonly again?: ReadonlySet<string>;
  } = {},
  only?: string | null,
) => {
  const places = placesOf(budget, already);
  const placed: Array<string> = [];
  const kept = new Set<string>();
  const beyond = new Set<string>();
  const outside = new Set<string>();
  let shift = 0;
  for (const r of rows) {
    const at = !r.pasted && (only === undefined || only === r.entry) && places.take(r.out);
    if (at) placed.push(r.entry);
    if (edit.but?.has(r.entry)) {
      if (at) shift -= 1;
    } else if (edit.also?.has(r.entry)) {
      kept.add(r.entry);
      if (!at && !r.out) outside.add(r.entry);
    } else if (at || r.out || edit.again?.has(r.entry)) {
      if (!r.pasted || edit.again?.has(r.entry)) kept.add(r.entry);
      if (!at && !r.out) outside.add(r.entry);
    } else if (!r.pasted) beyond.add(r.entry);
  }
  shift += outside.size;
  return { placed, kept, beyond, outside, shift, rest: places.left(), upTo: places.upTo() };
};

/**
 * Joins `f` to a task `t` (SQL): `f.size` and `f.list` of the offer it has
 * this epoch, both NULL while it has none.  The index it names holds both, so
 * a look at thousands of tasks reads none of their offers, tens of KB each.
 */
export const offerSaid = `LEFT JOIN (SELECT task, epoch, size, ${offerIsList} AS list
    FROM tasks_offers INDEXED BY tasks_offers_light) f ON f.task = t.id AND f.epoch = t.epoch`;

// The most tasks one write makes for entries it keeps: a write holds every
// other client's (front.ts, `writes`), and an answer that kept 5,000 entries
// took a second and a half to decide them and eleven more to make and ready
// their tasks.  The rest are made as many at a time after it, others having
// their turn between (`makeKept`).
const MADE_AT_ONCE = 150;

/** What an answer to a list's question takes, as `answerSize` counts it. */
export interface AnswerSize {
  readonly size: Size;
  readonly first?: true;
}

export const makeLists = (deps: ListsDeps) => {
  const { sql, library, unseenKeeps = sizeAsksPast } = deps;

  // ---- Reading the walk.

  const listRowOf = (task: string, epoch: number, via: string) =>
    Effect.map(
      sql<WalkedDb>`SELECT * FROM tasks_walked
        WHERE task = ${task} AND epoch = ${epoch} AND row = 'list' AND entry = ${via}`,
      (r) => r[0],
    );
  const listDataAt = (c: WalkContext, list: ItemKey) =>
    Effect.map(
      sql<WalkedDb>`SELECT * FROM tasks_walked
        WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'list'
          AND list_site = ${list.site} AND list_id = ${list.id}`,
      (r) => (r[0] === undefined ? undefined : listDataOf(r[0])),
    );
  const listRowsOf = (task: string, epoch: number) =>
    sql<WalkedDb>`SELECT * FROM tasks_walked
      WHERE task = ${task} AND epoch = ${epoch} AND row = 'list' ORDER BY seq`;
  // `after`: only those listed after that `seq`.
  const entryRowsOf = (
    task: string,
    epoch: number,
    list?: ItemKey,
    state?: RowState,
    after?: number,
  ) =>
    sql<WalkedDb>`SELECT * FROM tasks_walked
      WHERE task = ${task} AND epoch = ${epoch} AND row = 'entry'
        AND (${list?.site ?? null} IS NULL OR (list_site = ${list?.site ?? null} AND list_id = ${list?.id ?? null}))
        AND (${state ?? null} IS NULL OR state = ${state ?? null})
        AND seq > ${after ?? -1}
      ORDER BY seq`;
  // Where the rows of `list` whose look-up is still to come stand, those
  // an open question shows included, since its answer may ask for one: their
  // first and last position and their last `seq`, none when no row does.  One
  // paused while the list isn't, maybe for weeks, isn't waited for: the others'
  // days are counted and their turns come, and its own day is once it is judged.
  const toProbeOf = (c: WalkContext, list: ItemKey) =>
    Effect.map(
      sql<{ first: number | null; last: number | null; seq: number | null }>`
        SELECT min(position) AS first, max(position) AS last, max(seq) AS seq FROM tasks_walked
        WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
          AND state IN ('probing', 'checking', 'shown')
          AND list_site = ${list.site} AND list_id = ${list.id}
          AND NOT ((SELECT want FROM tasks_tasks WHERE id = ${c.task}) IS NOT 'paused' AND state = 'checking' AND entry IN (SELECT d.entry FROM tasks_tasks t
            JOIN tasks_decisions d ON d.task = t.id
            WHERE t.to_judge = 1 AND t.want = 'paused' AND d.walk_task = ${c.task}))`,
      ([r]) => ({
        first: r?.first ?? undefined,
        last: r?.last ?? undefined,
        lastSeq: r?.seq ?? undefined,
      }),
    );
  const nextSeq = (task: string, epoch: number) =>
    Effect.map(
      sql<{ n: number }>`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM tasks_walked
        WHERE task = ${task} AND epoch = ${epoch}`,
      (r) => r[0]!.n,
    );
  // The Download the rest stamps of a walk (`ListData.restAt`), from its
  // list rows `lists`: what a step reads, for the list it lists or whose
  // row it probes (`site`, `id`), the newest of that list's own, an older
  // core's stamp for it on the add's budget row, and the walk's ask by the
  // entry that leads to it before it had a row (`ListData.restsBelow`);
  // none when none was asked.
  const restsOf = (add: string, lists: ReadonlyArray<WalkedDb>) =>
    Effect.gen(function* () {
      const asked = new Map<string, number>();
      const ask = (k: string, at: number | undefined) => {
        if (at !== undefined) asked.set(k, Math.max(at, asked.get(k) ?? at));
      };
      const below = lists.find((l) => l.entry === "");
      const own = below === undefined ? {} : (listDataOf(below).restsBelow ?? {});
      for (const l of lists) {
        ask(`${l.list_site}\0${l.list_id}`, listDataOf(l).restAt);
        ask(`${l.list_site}\0${l.list_id}`, own[l.entry]);
      }
      if (lists.length > 0)
        for (const r of yield* sql<{ site: string; id: string; at: number }>`
          SELECT list_site AS site, list_id AS id, rest_at AS at FROM tasks_budgets
          WHERE add_key = ${add} AND rest_at IS NOT NULL`)
          ask(`${r.site}\0${r.id}`, r.at);
      const of = (site: string, id: string) => asked.get(`${site}\0${id}`);
      return { of, newest: Math.max(-1, ...asked.values(), ...Object.values(own)) };
    });
  const offParts = deps.off ?? nothingOff;
  const landingOf = (c: Pick<WalkContext, "typed">, site: string, kind: string | undefined) =>
    landingKind(kind, { site, typed: c.typed === true, off: offParts });
  const ownKindOf = (c: Pick<WalkContext, "typed">, site: string, d: ListData) =>
    d.parent === undefined ? landingOf(c, site, d.header?.kind) : undefined;
  // What a walked list's site calls its entries, by its kind and tab.  A
  // channel's own rows are its tabs and pages, never its videos: items.
  const entryWordOfList = (l: WalkedDb, data: ListData) =>
    data.header?.kind === "channel" && data.tab === undefined
      ? "items"
      : deps
          .sites()
          .rules.entryWordOf(
            l.list_site,
            data.header?.kind as ListKind | undefined,
            data.tab as Tab | undefined,
          );
  const rowDataOf = (r: Pick<WalkedDb, "data">) => JSON.parse(r.data) as RowData;
  const setListData = (r: WalkedDb, data: ListData, state?: ListState) =>
    sql`UPDATE tasks_walked SET data = ${JSON.stringify(data)}, state = ${state ?? r.state}
      WHERE task = ${r.task} AND epoch = ${r.epoch} AND row = 'list'
        AND list_site = ${r.list_site} AND list_id = ${r.list_id} AND entry = ${r.entry}`;
  // A row's look-up apart (`RowProbed`): written with the outcome or the
  // listing that brought it, none when that brought no offer.
  const keepProbe = (r: ShownAt, p: Probed | undefined) =>
    p === undefined
      ? sql`DELETE FROM tasks_walked_probes WHERE task = ${r.task} AND epoch = ${r.epoch}
          AND row = 'entry' AND list_site = ${r.list_site} AND list_id = ${r.list_id}
          AND entry = ${r.entry}`
      : sql`INSERT OR REPLACE INTO tasks_walked_probes
          (task, epoch, row, list_site, list_id, entry, offer, fetch)
          VALUES (${r.task}, ${r.epoch}, 'entry', ${r.list_site}, ${r.list_id}, ${r.entry},
            ${JSON.stringify(p.offer)}, ${JSON.stringify(p.fetchData)})`;
  const probeRowOf = <A extends object>(r: ShownAt, columns: Statement.Fragment) =>
    Effect.map(
      sql<A>`SELECT ${columns} FROM tasks_walked_probes WHERE task = ${r.task}
        AND epoch = ${r.epoch} AND row = 'entry' AND list_site = ${r.list_site}
        AND list_id = ${r.list_id} AND entry = ${r.entry}`,
      (rows) => rows[0],
    );
  // The offer of the look-up a row keeps, for judging it.
  const offerOf = (r: ShownAt, d: RowData) =>
    keptProbed(d) === undefined
      ? Effect.succeed(undefined)
      : Effect.map(probeRowOf<{ offer: string }>(r, sql.literal("offer")), (p) =>
          p === undefined ? undefined : (JSON.parse(p.offer) as SiteOffer),
        );
  // What a row's task takes as its probe's outcome: its entry probe's, else
  // the whole offer its listing gave, read whole; none for a look-up whose
  // offer and data aren't kept, so its task probes.
  const outcomeOf = (r: ShownAt, d: RowData) =>
    Effect.gen(function* () {
      if (d.outcome !== undefined && d.outcome._tag !== "offer") return d.outcome;
      const kept = keptProbed(d);
      if (kept === undefined) return undefined;
      const p = yield* probeRowOf<{ offer: string; fetch: string }>(r, sql.literal("offer, fetch"));
      if (p === undefined) return undefined;
      return {
        _tag: "offer",
        probed: {
          item: kept.item,
          offer: JSON.parse(p.offer) as SiteOffer,
          fetchData: JSON.parse(p.fetch) as FetchData,
        },
      } satisfies EntryOutcome;
    });
  const setRow = (r: WalkedDb, state: RowState, data: RowData) =>
    Effect.andThen(
      sql`UPDATE tasks_walked SET state = ${state}, data = ${JSON.stringify(data)}
        WHERE task = ${r.task} AND epoch = ${r.epoch} AND row = 'entry'
          AND list_site = ${r.list_site} AND list_id = ${r.list_id} AND entry = ${r.entry}`,
      Effect.sync(() => {
        if (state === "shown" && !data.row.isList) noteShown(r, data.row.leadsTo);
        if (r.state === "shown" && state !== "shown") leaving.add(r.task);
      }),
    );

  // The shown item rows by the item each leads to (`nearKey`), so a change
  // at the library finds the rows it touches without reading every walk's.
  // Each row is noted as it is shown; a walk whose rows may have left is
  // marked `leaving` as they leave, and read again from the database
  // before the next look (`reindexLeaving`), since the transaction they
  // leave in may roll back.  So it holds every shown item row, and maybe
  // some that left since the last look.  `indexShown` reads it afresh.
  const showing = new Map<string, Map<string, ShownAt>>();
  const leaving = new Set<string>();
  // The walks with shown rows Library hasn't judged yet (`lib`), or judged
  // under other choices (`libUnderOf`): `judgePending` judges them
  // once the transaction that showed them is over, so no file is looked
  // at inside a write.
  const unjudged = new Set<string>();
  const rowKeyOf = (r: ShownAt) =>
    `${r.task}\u0000${r.epoch}\u0000${r.list_site}\u0000${r.list_id}\u0000${r.entry}`;
  // Shown item rows (`rowKeyOf`) whose entry probe brought an offer after
  // Library judged them: judged again with the pending ones, keeping their
  // verdict meanwhile, so a question's had count never dips and `watch`
  // resends a row only when its verdict changes.
  const stale = new Set<string>();
  const noteShown = (r: ShownAt, item: ItemKey) => {
    const k = nearKey(item);
    const rows = showing.get(k) ?? new Map<string, ShownAt>();
    showing.set(k, rows);
    rows.set(rowKeyOf(r), {
      task: r.task,
      epoch: r.epoch,
      list_site: r.list_site,
      list_id: r.list_id,
      entry: r.entry,
    });
  };
  const forgetShown = (r: ShownAt, item: ItemKey) => {
    const k = nearKey(item);
    const rows = showing.get(k);
    rows?.delete(rowKeyOf(r));
    if (rows?.size === 0) showing.delete(k);
  };
  const dropRow = (r: WalkedDb) =>
    Effect.andThen(
      sql`DELETE FROM tasks_walked WHERE task = ${r.task} AND epoch = ${r.epoch} AND row = ${r.row}
        AND list_site = ${r.list_site} AND list_id = ${r.list_id} AND entry = ${r.entry}`,
      Effect.sync(() => {
        if (r.state === "shown") leaving.add(r.task);
      }),
    );
  // The walk's index entries read again from its shown rows, for each walk
  // marked `leaving`.
  const reindexLeaving = Effect.gen(function* () {
    for (const task of leaving) {
      leaving.delete(task);
      forgetTask(task);
      for (const r of yield* sql<ShownAt & { leads_site: string; leads_id: string }>`
        SELECT task, epoch, list_site, list_id, entry,
          json_extract(data, '$.row.leadsTo.site') AS leads_site,
          json_extract(data, '$.row.leadsTo.id') AS leads_id
        FROM tasks_walked WHERE task = ${task} AND row = 'entry' AND state = 'shown'
          AND coalesce(json_extract(data, '$.row.isList'), 0) = 0`)
        noteShown(r, keyOf(r.leads_site, r.leads_id));
    }
  });
  const forgetTask = (task: string) => {
    for (const [k, rows] of showing) {
      for (const [r, at] of rows) if (at.task === task) rows.delete(r);
      if (rows.size === 0) showing.delete(k);
    }
    for (const k of stale) if (k.startsWith(`${task}\u0000`)) stale.delete(k);
    unjudged.delete(task);
  };

  const decisionDb = (add: string, entry: string) =>
    Effect.map(
      sql<DecisionDb>`SELECT * FROM tasks_decisions WHERE add_key = ${add} AND entry = ${entry}`,
      (r) => r[0],
    );
  // The entries the add kept of the list, every walk counted, its own
  // entry (the list's own parts) left out.
  const keptOf = (add: string, list: ItemKey) =>
    Effect.map(
      sql<{ n: number }>`SELECT count(*) AS n FROM tasks_decisions
        WHERE add_key = ${add} AND list_site = ${list.site} AND list_id = ${list.id}
          AND decision = 'kept' AND NOT (leads_site = list_site AND leads_id = list_id)`,
      (r) => r[0]!.n,
    );
  // The list's rows in `states`.  A row's data is read only where the shown
  // rows count apart from those left out, as a page may hold thousands.
  const rowsIn = (task: string, epoch: number, list: ItemKey, states: ReadonlyArray<Counted>) => {
    const whole = states.includes("shown") === states.includes("out");
    const plain = states.filter((s) => s !== "out" && (whole || s !== "shown"));
    const apart = whole
      ? sql``
      : sql` OR (state = 'shown' AND (json_extract(data, '$.out') IS NOT NULL) = ${
          states.includes("out") ? 1 : 0
        })`;
    return sql`FROM tasks_walked
      WHERE task = ${task} AND epoch = ${epoch} AND row = 'entry'
        AND list_site = ${list.site} AND list_id = ${list.id}
        AND (state IN ${sql.in(plain)}${apart})`;
  };
  const countRows = (task: string, epoch: number, list: ItemKey, states: ReadonlyArray<Counted>) =>
    Effect.map(
      sql<{ n: number }>`SELECT count(*) AS n ${rowsIn(task, epoch, list, states)}`,
      (r) => r[0]!.n,
    );
  const anyRows = (task: string, epoch: number, list: ItemKey, states: ReadonlyArray<Counted>) =>
    Effect.map(sql`SELECT 1 ${rowsIn(task, epoch, list, states)} LIMIT 1`, (r) => r.length > 0);
  // The add's row for the list, if any.
  const budgetRow = (add: string, list: ItemKey) =>
    Effect.map(
      sql<{ budget: number | null; closed: number; asked: number }>`
        SELECT budget, closed, asked FROM tasks_budgets
        WHERE add_key = ${add} AND list_site = ${list.site} AND list_id = ${list.id}`,
      (r) => r[0],
    );
  // The lists of this walk the add answered which entries of, kept none
  // of, or, in a database written before how-many answers counted each
  // kept list's entries, how many of.
  // The lists of this walk the add answered, each with whether its answer
  // bounds the lists below it (`boundsBelow`).
  const answeredLists = (c: WalkContext) =>
    Effect.map(
      sql<{ list_site: string; list_id: string; bounds_below: number }>`SELECT b.list_site,
          b.list_id, b.bounds_below
        FROM tasks_budgets b JOIN tasks_walked w
        ON w.task = ${c.task} AND w.epoch = ${c.epoch} AND w.row = 'list'
          AND w.list_site = b.list_site AND w.list_id = b.list_id
        WHERE b.add_key = ${c.add} AND b.asked = 1`,
      (r) => r.map((x) => ({ list: keyOf(x.list_site, x.list_id), bounds: x.bounds_below === 1 })),
    );
  // Whether the add answered a list of this walk (`answeredLists`): its
  // screen then reads its choices fixed (`screensLive`).
  const walkAnswered = (c: WalkContext) => Effect.map(answeredLists(c), (r) => r.length > 0);
  // The walk's lists' chains, from each one's `parent`: `chain(k)` is the
  // list keyed `k` (`nearKey`) and the lists above it, the walk's own
  // last; `lists`, the walk's list rows, when the caller has them.
  const chainsOf = (c: WalkContext, lists?: ReadonlyArray<WalkedDb>) =>
    Effect.gen(function* () {
      const parent = new Map<string, ItemKey | undefined>();
      if (lists === undefined)
        for (const r of yield* sql<{
          site: string;
          id: string;
          ps: string | null;
          pi: string | null;
        }>`
          SELECT list_site AS site, list_id AS id, json_extract(data, '$.parent.site') AS ps,
            json_extract(data, '$.parent.id') AS pi FROM tasks_walked
          WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'list'`)
          parent.set(
            nearKey(keyOf(r.site, r.id)),
            r.ps === null || r.pi === null ? undefined : keyOf(r.ps, r.pi),
          );
      else
        for (const l of lists)
          parent.set(nearKey(keyOf(l.list_site, l.list_id)), listDataOf(l).parent);
      const chain = (k: string) => {
        const out: Array<string> = [];
        for (let at: string | undefined = k; at !== undefined && !out.includes(at);) {
          out.push(at);
          const p = parent.get(at);
          at = p === undefined ? undefined : nearKey(p);
        }
        return out;
      };
      return { lists: [...parent.keys()], chain };
    });
  // Where the walk's answers stand toward its lists, by key (`nearKey`):
  // `below`, the add answered the list or a list above it, so it asks
  // nothing and a list below the answered one takes the answer's budget
  // (`planned`); `bounded`, the same where the nearest of those answers
  // bounds the lists below it (`boundsBelow`), whatever another answer of
  // the walk does; `above`, the add answered a list below it, one it
  // passed straight through to, so it asks nothing again, as at a Retry;
  // absent, neither, as for a list a Retry found beside the answered one,
  // which asks.  Worked out at once for every list of the walk, so a
  // caller that asks about many lists reads it once; `lists`, the walk's
  // list rows, when the caller has them.
  const nearOf = (c: WalkContext, lists?: ReadonlyArray<WalkedDb>) =>
    Effect.gen(function* () {
      const near = new Map<string, "below" | "bounded" | "above">();
      const answered = yield* answeredLists(c);
      if (answered.length === 0) return near as Near;
      const { lists: all, chain } = yield* chainsOf(c, lists);
      for (const a of answered)
        for (const k of chain(nearKey(a.list))) if (!near.has(k)) near.set(k, "above");
      const bounds = new Map(answered.map((a) => [nearKey(a.list), a.bounds] as const));
      for (const k of all) {
        const at = chain(k).find((x) => bounds.has(x));
        if (at !== undefined) near.set(k, bounds.get(at) ? "bounded" : "below");
      }
      return near as Near;
    });
  const answeredNear = (c: WalkContext, list: ItemKey) =>
    Effect.map(nearOf(c), (near) => near.get(nearKey(list)));
  // The list's budget as its plan resolves it, the add's row aside: all
  // below an answered list, which takes it whole unless that answer bounds
  // the lists below it (`nearOf`'s `bounded`), whether or not its own
  // question would ask which entries, since below an answer it asks
  // nothing; else all while its question asks which entries; a user-set how
  // many holding.  A list no one has seen keeps at most `sizeAsksPast`
  // where nothing the person typed bounds it: with no answer near it, no
  // question of its own, no how-many answer in force
  // (`WalkContext.howManyAnswered`) and no look-up's Download, under the
  // load limit or how many all, with no position range's end.  So a plain
  // add never starts more of a list unseen, and past it Download the rest
  // asks the person's yes (ARCHITECTURE.md, Contract and handshake); a how
  // many typed as a number, or a position range's end, holds, since the
  // person named it.
  // A kind's own how many (planner.ts, `budgetOf`) never cuts the room of
  // the page a walk asks about, which preselects that many of it instead.
  const planned = (c: WalkContext, list: ItemKey) =>
    Effect.gen(function* () {
      const b = plannedAt(c, yield* answeredNear(c, list), {
        kind: yield* kindOf(c, list),
        ...(c.asks.which || c.asks.howMany ? { page: true as const } : {}),
      });
      return b === "all" ? Number.POSITIVE_INFINITY : b;
    });
  // `planned` for a list that stands as `at` says to the walk's answers
  // (`nearOf`'s), as a write that answers reads the lists it leaves below
  // (`answerCount`).  `list`: what `budgetOf` reads of the list itself.
  const plannedAt = (
    c: WalkContext,
    at: "below" | "bounded" | "above" | undefined,
    list: { readonly kind?: string | undefined; readonly page?: true } = {},
  ) => {
    const whole = at === "below" ? true : at === "bounded" ? false : c.asks.which;
    const b = budgetIn(c, { ...list, whole });
    const typed =
      typeof c.plan.choices["howMany"]?.value === "number" ||
      (c.plan.choices["filter.position"]?.value as { readonly max?: number } | undefined)?.max !==
        undefined;
    const unseen =
      at === undefined &&
      !c.lookUp &&
      !c.howManyAnswered &&
      !c.asks.which &&
      !c.asks.howMany &&
      !typed;
    return unseen ? (b === "all" ? unseenKeeps : Math.min(b, unseenKeeps)) : b;
  };
  // The list's budget for the add: its row's, else `planned`.  A row holds
  // a which-entries answer's budget (an edited preselection's being its how
  // many plus the shift `placesOver` reads), Download the rest's none, or, in a
  // database written before how-many answers counted each kept list's
  // entries, a how-many answer's count for that list alone, its lists below
  // budgeted as below any answer (`planned`), until a how-many answer drops the
  // walk's open rows (`answer`).
  const budgetFor = (c: WalkContext, list: ItemKey) =>
    Effect.gen(function* () {
      const row = yield* budgetRow(c.add, list);
      if (row !== undefined) return row.budget ?? Number.POSITIVE_INFINITY;
      return yield* planned(c, list);
    });
  // What the list's budget leaves to keep: kept entries and rows that
  // count as kept (waiting for a probe, for `reversed`, or shown on a
  // question's page, but one its filters would leave out) counted; nothing
  // once an answer closed it.
  const leftOf = (c: WalkContext, list: ItemKey) =>
    Effect.gen(function* () {
      // One still to judge has its kept decision, but may yet be turned away.
      const checking = yield* countRows(c.task, c.epoch, list, ["checking"]);
      const kept = (yield* keptOf(c.add, list)) - checking;
      const pending =
        checking + (yield* countRows(c.task, c.epoch, list, ["probing", "waiting", "shown"]));
      const closed = (yield* budgetRow(c.add, list))?.closed === 1;
      const budget = yield* budgetFor(c, list);
      return { left: closed ? 0 : budget - kept - pending, kept, pending, checking };
    });
  /**
   * Whether an entry of `list` is taken as a link added by itself is, which
   * `filter.language` never judges (planner.ts, `Layers.ofList`): the person
   * asked for that one, not for whichever of many fit.  So are a pasted post's
   * parts, and the entry of a search that takes one, by its how many or as the
   * person answered.  A list below either is judged as itself.  `data`: the
   * list's, when the caller has it.
   */
  const takenAlone = (c: WalkContext, list: ItemKey, data?: ListData) =>
    Effect.gen(function* () {
      if (c.alone !== undefined) return c.alone;
      const l = data ?? (yield* listDataByKey(c, list));
      if (l === undefined) return false;
      const kind = ownKindOf(c, list.site, l);
      if (kind === "post") return true;
      if (!landsAlone(kind)) return false;
      if (l.one !== undefined) return l.one;
      // One an older core answered, whose row says no more than its budget.
      if ((yield* budgetRow(c.add, list)) !== undefined) return false;
      return budgetIn(c, { kind }) === 1;
    });
  // Whether there is room for one row more, asked of rows screened or shown
  // one after another: `free` answers it, and `after` follows each row done,
  // `away` when it was turned away.  `left` counts the room.  A row takes at
  // most one place, and one turned away none, so the list is counted again
  // only once every place it last had may be gone.
  const roomBy = (left: Effect.Effect<number, unknown>) => {
    let sure = 0;
    return {
      free: Effect.gen(function* () {
        if (sure <= 0) sure = yield* left;
        return sure > 0;
      }),
      after: (d: RowData, away: boolean) => {
        // One an answer named may move its list's budget (`moveBudget`).
        if (namedBy(d)) sure = 0;
        else if (!away) sure -= 1;
      },
    };
  };
  const budgetRoom = (c: WalkContext, list: ItemKey) =>
    roomBy(Effect.map(leftOf(c, list), (l) => l.left));
  const turnedAway = (c: WalkContext, r: WalkedDb) =>
    Effect.map(decisionDb(c.add, r.entry), (x) => x?.decision === "turned_away");

  // ---- The list's question.

  // Whether the list asks: a choice prompt asks on every list until the
  // answer sets it; which entries or how many on each the walk's answers
  // leave asking (`nearOf`).
  // `near`: `nearOf`, when the caller has it.
  const asksOn = (c: WalkContext, l: WalkedDb, near?: Near) =>
    Effect.gen(function* () {
      if (c.asks.keys.size > 0) return true;
      return (yield* entriesAsked(c, keyOf(l.list_site, l.list_id), near)) !== undefined;
    });
  // Whether the list has rows a page could show: shown or unscreened ones,
  // or more to list.
  const hasRows = (c: WalkContext, l: WalkedDb) =>
    Effect.gen(function* () {
      if (l.state !== "open" && l.state !== "ended") return false;
      if (l.state === "open" && listDataOf(l).toEnd !== true) return true;
      const list = keyOf(l.list_site, l.list_id);
      return yield* anyRows(c.task, c.epoch, list, ["shown", "out", "unscreened"]);
    });
  // Whether a row is screened whatever its list's budget: one the add
  // decided, which keeps nothing new, or one an answer picked or left out.
  const passes = (c: WalkContext, r: WalkedDb) =>
    Effect.map(decisionDb(c.add, r.entry), (d) => d !== undefined || namedBy(rowDataOf(r)));
  // Whether an answer named the row to keep or leave out.
  const namedBy = (d: RowData) => d.picked === true || d.left === true;
  // Whether a row is at a refused site: its link, or what its entry probe
  // found, which ended `site_refused`.
  const atRefused = (d: RowData) =>
    deps.sites().refuses(d.link) ||
    (d.outcome?._tag === "failed" && d.outcome.failure.code === "site_refused");
  // Sets an undecided row at a refused site aside, answering whether it did.
  // It counts toward nothing, so a place it was kept outside of goes back.
  const setAside = (c: WalkContext, r: WalkedDb) =>
    Effect.gen(function* () {
      const d = rowDataOf(r);
      if ((yield* decisionDb(c.add, r.entry)) !== undefined || !atRefused(d)) return false;
      const { outside, ...rest } = d;
      if (outside === true) yield* moveBudget(c.add, keyOf(r.list_site, r.list_id), -1);
      yield* setRow(r, "refused", rest);
      return true;
    });
  // The list's `sites_refused` notice, kept to the count of its rows set
  // aside.
  const noticeRefused = (c: WalkContext, l: WalkedDb, data: ListData) =>
    Effect.gen(function* () {
      const list = keyOf(l.list_site, l.list_id);
      const count = yield* countRows(c.task, c.epoch, list, ["refused"]);
      if (count === (data.refused ?? 0)) return data;
      const entry = l.entry === "" ? undefined : l.entry;
      yield* deps.dismiss(c.task, c.epoch, "sites_refused", { entry });
      if (count > 0)
        yield* deps.notice(c.task, c.epoch, "sites_refused", {
          count,
          entryWord: entryWordOfList(l, data),
          ...(entry === undefined ? {} : { entry }),
        });
      return { ...data, refused: count };
    });
  // The list's `entries_unrecognized` notice, kept to the count of rows its
  // listings left out as leading to no page Arroxy downloads.
  const noticeUnrecognized = (c: WalkContext, l: WalkedDb, data: ListData, more: number) =>
    Effect.gen(function* () {
      if (more === 0) return data;
      const count = (data.unrecognized ?? 0) + more;
      const entry = l.entry === "" ? undefined : l.entry;
      yield* deps.dismiss(c.task, c.epoch, "entries_unrecognized", { entry });
      yield* deps.notice(c.task, c.epoch, "entries_unrecognized", {
        count,
        entryWord: entryWordOfList(l, data),
        ...(entry === undefined ? {} : { entry }),
      });
      return { ...data, unrecognized: count };
    });
  // The list that asks now: the first in walk order that asks and has rows
  // to show.
  const askingList = (c: WalkContext) =>
    Effect.gen(function* () {
      const lists = yield* listRowsOf(c.task, c.epoch);
      const near = yield* nearOf(c, lists);
      for (const l of lists) if ((yield* asksOn(c, l, near)) && (yield* hasRows(c, l))) return l;
      return undefined;
    });
  // The list whose page a question shows: the one with shown rows.
  const pageList = (c: WalkContext) =>
    Effect.gen(function* () {
      for (const l of yield* listRowsOf(c.task, c.epoch))
        if (yield* anyRows(c.task, c.epoch, keyOf(l.list_site, l.list_id), ["shown", "out"]))
          return l;
      return undefined;
    });
  // The rows the walk's question lists: its page's, the shown rows of the
  // one list that has them, in listing order, as its question counts them
  // and its answer decides them; `columns`, what is read of each.
  const pageRowsOf = <A extends object>(c: WalkContext, columns: Statement.Fragment) =>
    Effect.gen(function* () {
      const l = yield* pageList(c);
      if (l === undefined) return [];
      return yield* sql<A>`SELECT ${columns} FROM tasks_walked
        WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
          AND list_site = ${l.list_site} AND list_id = ${l.list_id} AND state = 'shown'
        ORDER BY seq`;
    });
  const listedRowsOf = (c: WalkContext) => pageRowsOf<WalkedDb>(c, sql.literal("*"));
  // The same rows as an answer names them, with the item each leads to,
  // read without the rows' data, which a probed one fills with its offer.
  const pageEntriesOf = (c: WalkContext) =>
    Effect.map(
      pageRowsOf<{
        entry: string;
        position: number;
        is_list: number;
        leads_site: string;
        leads_id: string;
        had: number | null;
        out: number;
        out_code: string | null;
        out_params: string | null;
      }>(
        c,
        sql.literal(`entry, position, json_extract(data, '$.row.isList') AS is_list,
          json_extract(data, '$.row.leadsTo.site') AS leads_site,
          json_extract(data, '$.row.leadsTo.id') AS leads_id,
          json_extract(data, '$.lib.had') AS had,
          json_extract(data, '$.out') IS NOT NULL AS out,
          json_extract(data, '$.out.code') AS out_code,
          json_extract(data, '$.out.params') AS out_params`),
      ),
      (rows) =>
        rows.map((r) => ({
          id: r.entry,
          position: r.position,
          isList: r.is_list === 1,
          leadsTo: keyOf(r.leads_site, r.leads_id),
          had: r.had === 1,
          out: r.out === 1,
          ...(r.out_code === null
            ? {}
            : {
                why: {
                  code: r.out_code,
                  ...(r.out_params === null ? {} : { params: JSON.parse(r.out_params) as Obj }),
                } as Why,
              }),
        })),
    );
  // What the preselection keeps of the page's rows, in listing order, and
  // whether it also takes the entries not listed yet, and how many at most.
  // An entry another link of the paste downloads is left out of it as one
  // its filters leave out is (`overlapsOf`).
  const preselection = (
    c: WalkContext,
    list: ItemKey,
    rows: ReadonlyArray<{
      readonly entry: string;
      readonly out: boolean;
      readonly leadsTo: ItemKey;
      readonly isList: boolean;
    }>,
    edit: Parameters<typeof placesOver>[3] = {},
  ) =>
    Effect.gen(function* () {
      const kind = yield* kindOf(c, list);
      const overlap = yield* overlapsOf(c);
      const p = placesOver(
        c.asks.which ? preselecting(c, kind) : budgetIn(c, { kind, whole: false }),
        yield* keptOf(c.add, list),
        rows.map((r) => ({ entry: r.entry, out: r.out, pasted: overlap(r) !== undefined })),
        edit,
        (yield* matched(c, list, rows))?.entry,
      );
      const out = new Set(rows.flatMap((r) => (r.out ? [r.entry] : [])));
      return {
        // A row its filters leave out counts as kept in `placesOver`, for them to turn away.
        kept: new Set([...p.kept].filter((e) => !out.has(e))),
        rest: p.rest,
        upTo: p.upTo,
      };
    });
  // Which of `rows`, a list's rows in listing order, a name's search takes,
  // with the doubt it was taken with; `entry` null where none is, or, with
  // `more`, while more are to be listed than tell.  Undefined for any other list, and once Download the rest took
  // its budget off.  Worked out when read, never stored, so it follows what
  // the filters leave out.
  const matched = (
    c: WalkContext,
    list: ItemKey,
    rows: ReadonlyArray<{
      readonly entry: string;
      readonly out: boolean;
      readonly isList: boolean;
    }>,
  ): Effect.Effect<
    { readonly entry: string | null; readonly doubt?: Doubt; readonly more?: true } | undefined,
    unknown
  > =>
    Effect.gen(function* () {
      if (c.match === undefined) return undefined;
      const l = yield* listRowOf(c.task, c.epoch, "");
      if (l === undefined || l.list_site !== list.site || l.list_id !== list.id) return undefined;
      const b = yield* budgetRow(c.add, list);
      if (b !== undefined && b.budget === null) return undefined;
      const first = rows.filter((r) => !r.out && !r.isList).slice(0, LOOKED_AT);
      const data = listDataOf(l);
      const goesOn =
        l.state === "open" && data.toEnd !== true && !halted(data) && rows.length < c.loadLimit;
      if (first.length < LOOKED_AT && goesOn) return { entry: null, more: true };
      const said = new Map(
        (yield* sql<{
          entry: string;
          title: string | null;
          catalog: string | null;
          duration: number | null;
        }>`
          SELECT entry, json_extract(data, '$.row.title') AS title,
            json_extract(data, '$.row.catalog') AS catalog,
            json_extract(data, '$.row.duration') AS duration
          FROM tasks_walked WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
            AND list_site = ${list.site} AND list_id = ${list.id}
            AND entry IN ${sql.in(first.map((r) => r.entry))}`).map((r) => [r.entry, r]),
      );
      const m = matchOf(
        c.match,
        first.map((r) => {
          const x = said.get(r.entry);
          const by = makerOf(x?.catalog == null ? undefined : (JSON.parse(x.catalog) as Catalog));
          return {
            ...(x?.title == null ? {} : { title: x.title }),
            ...(by === undefined ? {} : { by }),
            ...(x?.duration == null ? {} : { duration: x.duration }),
          };
        }),
      );
      if (m === undefined) return { entry: null };
      return {
        entry: first[m.at]!.entry,
        ...(m.doubt === undefined ? {} : { doubt: m.doubt }),
      };
    });
  // The same of the rows a name's search has yet to screen, for a walk no
  // question holds: those its filters leave out are not among them.
  const matchedNext = (c: WalkContext, l: WalkedDb) =>
    Effect.gen(function* () {
      if (c.match === undefined || l.entry !== "") return undefined;
      const list = keyOf(l.list_site, l.list_id);
      const rows = [];
      let fit = 0;
      for (const r of yield* entryRowsOf(c.task, c.epoch, list, "unscreened")) {
        const d = rowDataOf(r);
        const out = d.row.isList ? false : (yield* judge(c, r, d))._tag === "turned_away";
        rows.push({ entry: r.entry, out, isList: d.row.isList });
        if (!out && !d.row.isList && ++fit === LOOKED_AT) break;
      }
      return yield* matched(c, list, rows);
    });
  // The page's rows the preselection keeps, read from their `out` column
  // alone, never their data.
  // An entry a ticked link of the same paste downloads alone isn't
  // preselected, and takes no place of the list's how many, so its item is
  // made once whatever the profiles (ARCHITECTURE.md, Adds and
  // subscriptions, "A paste is one look-up add").  Worked out when read,
  // never stored, so unticking that link preselects the entry again; an
  // answer that names it keeps it all the same.
  const overlapsOf = (c: WalkContext) =>
    Effect.map(deps.pastedAs(c.add), (pasted) => {
      const by = new Map<string, number>();
      for (const p of pasted) if (!by.has(nearKey(p.item))) by.set(nearKey(p.item), p.input);
      return (e: { readonly leadsTo: ItemKey; readonly isList: boolean }) =>
        e.isList ? undefined : by.get(nearKey(e.leadsTo));
    });
  const keptByPreselection = (c: WalkContext) =>
    Effect.gen(function* () {
      const l = yield* pageList(c);
      if (l === undefined) return new Set<string>();
      const rows = yield* pageEntriesOf(c);
      const p = yield* preselection(
        c,
        keyOf(l.list_site, l.list_id),
        rows.map((e) => ({ ...e, entry: e.id })),
      );
      return p.kept;
    });
  // How a list stands toward the question: `asking` lists its page;
  // `waiting` would ask but another list asks first, so it does nothing;
  // `free` walks as any list does.
  // `asking`: the asking list, when the caller already knows it; `near`,
  // `nearOf`, when it has it.
  const standing = (c: WalkContext, l: WalkedDb, asking?: WalkedDb | null, near?: Near) =>
    Effect.gen(function* () {
      if (!(yield* asksOn(c, l, near))) return "free" as const;
      const first = asking === undefined ? yield* askingList(c) : (asking ?? undefined);
      return first !== undefined && sameRow(first, l) ? ("asking" as const) : ("waiting" as const);
    });
  // The choices a page's screen judges by: what no prompt asks, each asked
  // one read as unset, so the rows it would decide stay shown.
  const unasked = (c: WalkContext): Plan["choices"] =>
    Object.fromEntries(
      Object.entries(c.plan.choices).filter(
        ([k, x]) => !c.asks.keys.has(k) && x.asked === undefined,
      ),
    );
  // The walk judging by `unasked` choices, its turn-aways about items still
  // written and shared under its own.
  const unaskedOf = (c: WalkContext): WalkContext => ({
    ...c,
    plan: { ...c.plan, choices: unasked(c) },
    judgedUnder: judgedUnderOf(c),
  });
  const judgedUnderOf = (c: WalkContext) => c.judgedUnder ?? itemChoicesOf(c.plan);

  // The walk a which-entries page's item entry is judged by: its choices as
  // its Download would take them now.  Where every choice is asked at once
  // (`"*": "ask"`, as a look-up does), each stands at its preselected value,
  // so the page says of an entry what a list added with none asked says; one
  // a layer set to `ask` itself (`Prompt.own`) is undecided until the person
  // answers, and reads as unset there too.  Its turn-away only marks the row
  // (`RowData.out`), where a list entry's hides it, which no choice still
  // asked may do (`unaskedOf`).
  const shownUnder = (c: WalkContext): WalkContext => ({
    ...c,
    plan: {
      ...c.plan,
      choices: Object.fromEntries(
        Object.entries(c.plan.choices).filter(
          ([k]) => !c.asks.prompts.some((p) => p.key === k && p.own === true),
        ),
      ),
    },
    judgedUnder: judgedUnderOf(c),
  });

  // Whether its question asks a choice that judges list entries (the
  // planner's `listEntryKeys`), so a page of one list entry still has
  // something to choose.
  const asksListEntries = (c: WalkContext) => listEntryKeys.some((k) => c.asks.keys.has(k));

  // ---- Deciding.

  // Writes a decision, once per add and entry: a kept item entry's task is
  // added with it, in the same transaction, only when this call wrote the
  // decision, so a second walk of the list in the add, or a repeated
  // flush, adds no second task.  Past `MADE_AT_ONCE` the row stays, `kept`,
  // until `makeKept` makes its task; else it goes.  `profile`: the profile an
  // answer gave the entry, its task reading the choices the answer changed
  // over it.  `probe`: what `outcomeOf` reads of the row.
  const decide = (
    c: WalkContext,
    r: WalkedDb,
    d: RowData,
    decision:
      | {
          readonly _tag: "kept";
          readonly probe?: EntryOutcome;
          readonly unsaid?: ReadonlyArray<string>;
          // Its task's look-up is still to say whether it fits.
          readonly check?: true;
        }
      // `about`: whether the reason is about the item, which another entry
      // of the add leading to it shares, or about this entry (the planner's).
      | {
          readonly _tag: "turned_away";
          readonly reason: TurnedAway;
          readonly about: "item" | "entry";
        },
    added: Array<Added>,
  ) =>
    Effect.gen(function* () {
      if (c.paused) return;
      const at = yield* now;
      const kind = c.plan.kind.value;
      // The entry that led this walk to the row's list, for the origin.
      const list = keyOf(r.list_site, r.list_id);
      const l = yield* listByKey(c, list);
      const via = l?.entry ?? "";
      const alone =
        decision._tag === "kept" &&
        (yield* takenAlone(c, list, l === undefined ? undefined : listDataOf(l)));
      const wrote = yield* sql<{ entry: string }>`
        INSERT OR IGNORE INTO tasks_decisions (add_key, entry, list_site, list_id, leads_site, leads_id,
          is_list, link, walk_task, via, walk_epoch, at, decision, task, position, kind, reason, about,
          judged_under, unsaid, alone)
        VALUES (${c.add}, ${r.entry}, ${r.list_site}, ${r.list_id}, ${d.row.leadsTo.site},
          ${d.row.leadsTo.id}, ${d.row.isList ? 1 : 0}, ${d.link}, ${c.task}, ${via}, ${c.epoch}, ${at},
          ${decision._tag}, NULL, ${r.position}, ${decision._tag === "kept" ? kind : null},
          ${decision._tag === "turned_away" ? JSON.stringify(decision.reason) : null},
          ${decision._tag === "turned_away" ? decision.about : null},
          ${decision._tag === "turned_away" && decision.about === "item" ? judgedUnderOf(c) : null},
          ${decision._tag === "kept" && decision.unsaid !== undefined ? JSON.stringify(decision.unsaid) : null},
          ${alone ? 1 : 0})
        RETURNING entry`;
      if (wrote.length > 0) yield* library.entryChanged(r.entry);
      if (wrote.length > 0 && decision._tag === "turned_away" && d.outside === true)
        yield* moveBudget(c.add, keyOf(r.list_site, r.list_id), -1);
      if (wrote.length === 0 || decision._tag !== "kept") return void (yield* dropRow(r));
      yield* library.hold(r.entry, undefined, c.askedAt ?? at);
      // Its add keeps something: the list itself is the person's, again
      // even after a trash of it while its add still listed.
      if (c.askedAt !== undefined) {
        const own = (yield* sql<{ list_site: string; list_id: string }>`
          SELECT list_site, list_id FROM tasks_walked
          WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'list' AND entry = ''`)[0];
        if (own !== undefined)
          yield* library.own(keyOf(own.list_site, own.list_id), "added", c.askedAt);
      }
      if (!d.row.isList && added.length >= MADE_AT_ONCE) return void (yield* setRow(r, "kept", d));
      if (decision.check === true) {
        yield* setRow(r, "checking", d);
        return yield* makeTask(c, r, d, undefined, added, true);
      }
      yield* dropRow(r);
      if (!d.row.isList) yield* makeTask(c, r, d, decision.probe, added);
    });
  // Adds a kept item entry's task.
  const makeTask = (
    c: WalkContext,
    r: WalkedDb,
    d: RowData,
    probe: EntryOutcome | undefined,
    added: Array<Added>,
    toJudge = false,
  ) =>
    Effect.gen(function* () {
      const task = yield* deps.addTask({
        list: c.task,
        link: d.link,
        item: d.row.leadsTo,
        turnOrder: turnOrderIn(c, yield* listByKey(c, keyOf(r.list_site, r.list_id)))(r),
        landsIn: landsIn(c, keyOf(r.list_site, r.list_id)),
        ...(probe === undefined ? {} : { probe }),
        ...(d.profile === undefined ? {} : { profile: d.profile }),
        ...(d.again === true ? { again: true as const } : {}),
        ...(toJudge ? { toJudge: true as const } : {}),
      });
      yield* sql`UPDATE tasks_decisions SET task = ${task} WHERE add_key = ${c.add} AND entry = ${r.entry}`;
      added.push({ id: task, ...(probe?._tag === "hold" ? { hold: probe.hold } : {}) });
    });
  // The entries whose entry probe the walk runs now, not filling in a question.
  const probesOn = (c: WalkContext) =>
    Effect.map(probedRows(c.task, c.epoch), (rows) =>
      rows.flatMap((r) =>
        r.state === "probing" &&
        deps.runs({ task: c.task, epoch: c.epoch, kind: "probe", on: r.entry })
          ? [r.entry]
          : [],
      ),
    );
  // The lists of the walk whose rows to look up may go in line: under
  // `reversed`, only one listed to its budget or its end, so its last
  // entries take their turns first.
  const inLineNow = (c: WalkContext) =>
    Effect.gen(function* () {
      const lists = yield* listRowsOf(c.task, c.epoch);
      if (!reversed(c.plan.choices)) return lists;
      return yield* Effect.filter(lists, (l) =>
        Effect.map(leftOf(c, keyOf(l.list_site, l.list_id)), ({ left }) =>
          listedEnough(l.state as ListState, left),
        ),
      );
    });
  // Makes the tasks of entries kept before, then of those to look up
  // (`checking`), but one whose entry probe runs, which that decides; each in
  // listing order, the last first under `order: reversed`, up to
  // `MADE_AT_ONCE` with those `added` holds; and answers whether more are left.
  // Under a pause too: each copies it, as those the answer made did.
  const makeKept = (c: WalkContext, added: Array<Added>) =>
    Effect.gen(function* () {
      const room = Math.max(0, MADE_AT_ONCE - added.length);
      const rows = yield* sql<WalkedDb>`SELECT * FROM tasks_walked
        WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry' AND state = 'kept'
        ORDER BY ${sql.literal(reversed(c.plan.choices) ? "seq DESC" : "seq")} LIMIT ${room + 1}`;
      for (const r of rows.slice(0, room)) {
        const d = rowDataOf(r);
        const probe = yield* outcomeOf(r, d);
        yield* dropRow(r);
        yield* makeTask(c, r, d, probe, added);
      }
      if (c.ended || rows.length > room) return rows.length > room;
      const free = Math.max(0, MADE_AT_ONCE - added.length);
      const order = sql.literal(reversed(c.plan.choices) ? "seq DESC" : "seq");
      const toCheck = yield* sql<WalkedDb>`SELECT * FROM tasks_walked
        WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry' AND state = 'probing'
          AND entry NOT IN (SELECT value FROM json_each(${JSON.stringify(yield* probesOn(c))}))
          AND (list_site, list_id) IN (SELECT value ->> 'site', value ->> 'id'
            FROM json_each(${JSON.stringify(
              (yield* inLineNow(c)).map((l) => keyOf(l.list_site, l.list_id)),
            )}))
        ORDER BY ${order} LIMIT ${free + 1}`;
      const unpaused = { ...c, paused: false };
      for (const r of toCheck.slice(0, free)) {
        const { answered: _a, ...d } = rowDataOf(r);
        yield* decide(
          d.profile === undefined ? unpaused : yield* underProfile(unpaused, d.profile),
          r,
          d,
          { _tag: "kept", check: true },
          added,
        );
      }
      return toCheck.length > free;
    });
  const leftTheLine = (task: string) =>
    Effect.map(sql`SELECT 1 FROM tasks_left WHERE task = ${task}`, (rows) => rows.length > 0);
  // Judges the rows whose tasks looked themselves up, as an entry probe's end
  // judges its row (the walk's rules, "A row to look up is in line at once"),
  // whether or not the walk is paused or ended: the look-up ran.  Tasks that
  // leave the line go into `out`, for `ListsDeps.leave`; answers whether a
  // date bound stopped a listing.
  const judgeChecked = (
    c: WalkContext,
    tasks: ReadonlyArray<string>,
    added: Array<Added>,
    out: Array<string>,
  ) =>
    Effect.gen(function* () {
      let stops = false;
      const leaves = (
        task: string,
        r: WalkedDb,
        reason: { readonly code: string; readonly params: Obj },
      ) =>
        Effect.andThen(
          sql`INSERT OR IGNORE INTO tasks_left (task, list, entry, reason)
            VALUES (${task}, ${c.task}, ${r.entry}, ${JSON.stringify(reason)})`,
          Effect.sync(() => void out.push(task)),
        );
      const undecide = (r: WalkedDb) =>
        Effect.andThen(
          sql`DELETE FROM tasks_decisions WHERE add_key = ${c.add} AND entry = ${r.entry}`,
          library.entryChanged(r.entry),
        );
      for (const task of tasks) {
        const [r] = yield* sql<
          WalkedDb & { alone: number }
        >`SELECT w.*, d.alone FROM tasks_decisions d
          JOIN tasks_walked w ON w.task = d.walk_task AND w.epoch = ${c.epoch} AND w.row = 'entry'
            AND w.list_site = d.list_site AND w.list_id = d.list_id AND w.entry = d.entry
          WHERE d.task = ${task} AND d.walk_task = ${c.task} AND w.state IN ('checking', 'off')`;
        // Out of the line already, past a date bound another met.
        if (r === undefined && (yield* leftTheLine(task))) continue;
        const found = yield* deps.lookedUp(task);
        if (found === undefined) continue;
        if (found._tag === "cancelled") {
          if (r !== undefined) yield* setRow(r, "off", rowDataOf(r));
          continue;
        }
        if (r === undefined || found._tag === "kept") {
          if (r !== undefined) yield* dropRow(r);
          yield* deps.judged(task);
          if (found._tag !== "kept" || !found.ended) added.push({ id: task });
          continue;
        }
        const d = rowDataOf(r);
        if (found._tag === "refused") {
          yield* undecide(r);
          yield* setRow(r, "unscreened", {
            ...d,
            outcome: { _tag: "failed", failure: found.failure },
          });
          yield* leaves(task, r, { code: "site_refused", params: {} });
          continue;
        }
        const { offer } = found.probed;
        yield* library.fillEntry(r.entry, {
          ...(offer.catalog.date === undefined ? {} : { date: offer.catalog.date }),
          ...(offer.catalog.title === undefined ? {} : { title: offer.catalog.title }),
          ...(offer.duration === undefined ? {} : { duration: offer.duration }),
          catalog: offer.catalog,
        });
        yield* keepProbe(r, found.probed);
        const judgedRow: RowData = {
          ...d,
          row: {
            ...d.row,
            ...(offer.catalog.date === undefined ? {} : { date: offer.catalog.date }),
            ...(offer.duration === undefined ? {} : { duration: offer.duration }),
          },
          outcome: { _tag: "offer", probed: rowProbedOf(found.probed) },
        };
        const own = d.profile === undefined ? c : yield* underProfile(c, d.profile);
        // As it was kept, whatever its list takes since.
        const under: WalkContext = { ...own, alone: r.alone === 1 };
        const s = yield* judge(under, r, judgedRow);
        if (s._tag === "turned_away") {
          yield* sql`UPDATE tasks_decisions SET decision = 'turned_away', kind = NULL, task = NULL,
              at = ${yield* now}, reason = ${JSON.stringify(s.reason)}, about = ${s.about},
              judged_under = ${s.about === "item" ? judgedUnderOf(under) : null}
            WHERE add_key = ${c.add} AND entry = ${r.entry}`;
          if (d.outside === true) yield* moveBudget(c.add, keyOf(r.list_site, r.list_id), -1);
          yield* leaves(task, r, s.reason);
        } else {
          if (s._tag === "kept" && s.unsaid !== undefined)
            yield* sql`UPDATE tasks_decisions SET unsaid = ${JSON.stringify(s.unsaid)}
              WHERE add_key = ${c.add} AND entry = ${r.entry}`;
          yield* deps.judged(task);
          added.push({ id: task });
        }
        yield* library.entryChanged(r.entry);
        yield* dropRow(r);
        const l = yield* listByKey(c, keyOf(r.list_site, r.list_id));
        // No later walk may come to count an ended one's day.
        if (c.ended && offer.catalog.date !== undefined)
          yield* library.fixDay(
            keyOf(r.list_site, r.list_id),
            (yield* library.entry(r.entry))?.numbers.date?.day ?? offer.catalog.date,
          );
        if (l === undefined || (l.state !== "open" && l.state !== "ended")) continue;
        // The walk went on without one cancelled, whose turn is past.
        if (r.state === "off") continue;
        const walked = extendTrail(c, l, judgedRow);
        stops ||= walked.stop && l.state === "open";
        yield* setListData(
          l,
          { ...listDataOf(l), trail: walked.trail },
          walked.stop ? "bounded" : undefined,
        );
        if (!walked.stop) continue;
        // Those past the bound leave the line too, their look-ups unasked.
        for (const x of yield* sql<WalkedDb & { of: string | null }>`SELECT w.*, d.task AS of
          FROM tasks_walked w LEFT JOIN tasks_decisions d
            ON d.add_key = w.add_key AND d.entry = w.entry
          WHERE w.task = ${c.task} AND w.epoch = ${c.epoch} AND w.row = 'entry'
            AND w.list_site = ${r.list_site} AND w.list_id = ${r.list_id}
            AND w.state IN ('checking', 'probing') AND w.position > ${r.position}`) {
          const { of, ...past } = x;
          const data = rowDataOf(past);
          if (namedBy(data)) continue;
          if (of !== null) {
            yield* undecide(past);
            yield* leaves(of, past, {
              code: "filter",
              params: { filter: "filter.date", miss: "old" },
            });
          }
          yield* setRow(past, "unscreened", data);
        }
      }
      return stops;
    });

  // The lists on the list task's own origin, and its own list: a list
  // entry leading to one of them is never walked again (a cycle).
  const originLists = (task: string) =>
    Effect.gen(function* () {
      const out: Array<ItemKey> = [];
      for (const l of yield* originOf(task)) out.push(l.list);
      return out;
    });

  // A kept list entry: walked by this walk unless a walk of the add walks
  // its list already, in this task or another unended one, or it is on
  // this task's origin.
  const walkList = (c: WalkContext, r: WalkedDb, d: RowData) =>
    Effect.gen(function* () {
      const to = d.row.leadsTo;
      for (const w of yield* deps.walksOf(c.add)) {
        const walking = yield* sql<{ n: number }>`
          SELECT count(*) AS n FROM tasks_walked WHERE task = ${w.task} AND epoch = ${w.epoch}
            AND row = 'list' AND list_site = ${to.site} AND list_id = ${to.id}`;
        if ((walking[0]?.n ?? 0) > 0) return;
      }
      if ((yield* originLists(c.task)).some((l) => sameKey(l, to))) return;
      yield* sql`
        INSERT OR IGNORE INTO tasks_walked (task, add_key, epoch, row, list_site, list_id, entry, seq, position, state, data)
        VALUES (${c.task}, ${c.add}, ${c.epoch}, 'list', ${to.site}, ${to.id}, ${r.entry},
          ${yield* nextSeq(c.task, c.epoch)}, ${r.position}, 'open',
          ${JSON.stringify({ link: d.link, parent: keyOf(r.list_site, r.list_id), ...(d.profile === undefined ? {} : { profile: d.profile }) } satisfies ListData)})`;
    });

  // The walk as a row an answer gave `profile` is screened and decided:
  // that profile's choices and kind, as the entry's task would read them
  // (`ListsDeps.entryMaker`), or as `underMaker`'s maker gives them, but
  // the choices about the list rather than its items (`listLevel`), which
  // stay the list's.
  const underProfile = (c: WalkContext, profile: string | undefined) =>
    Effect.map(deps.entryMaker(c.task, profile), (p) => underMaker(c, p));
  const underMaker = (c: WalkContext, p: EntryMaker): WalkContext => {
    const { judgedUnder: _judgedUnder, ...walk } = c;
    return {
      ...walk,
      maker: p,
      plan: {
        ...c.plan,
        kind: p.kind,
        choices: {
          ...Object.fromEntries(Object.entries(p.choices).filter(([k]) => !listLevel.has(k))),
          ...Object.fromEntries(Object.entries(c.plan.choices).filter(([k]) => listLevel.has(k))),
        },
      },
    };
  };

  // A row as its list of `kind` holds it, with whether it is only a preview
  // as things stand now.
  const asListed = (
    { preview: _preview, ...row }: RowData["row"],
    kind: string | undefined,
  ): Effect.Effect<RowData["row"]> =>
    Effect.map(deps.sites().previewOnly(row.leadsTo.site, kind, row.duration), (preview) =>
      preview ? { ...row, preview } : row,
    );
  // A row as the planner screens it: what its listing said, its offer once
  // an entry probe or the listing gave one, and the kind and tab of the
  // list it sits in, as that list's header says.
  const screenRowOf = (
    d: RowData,
    list: ListData | undefined,
    offer: SiteOffer | undefined,
  ): ScreenRow => {
    return {
      ...d.row,
      ...(offer === undefined ? {} : { offer }),
      ...(list?.header === undefined ? {} : { inList: list.header.kind }),
      ...(list?.tab === undefined ? {} : { inTab: list.tab }),
    };
  };
  // The walk's row for one list, by its key.
  const listByKey = (c: WalkContext, list: ItemKey) =>
    Effect.map(
      sql<WalkedDb>`SELECT * FROM tasks_walked WHERE task = ${c.task} AND epoch = ${c.epoch}
        AND row = 'list' AND list_site = ${list.site} AND list_id = ${list.id}`,
      (r) => r[0],
    );
  const listDataByKey = (c: WalkContext, list: ItemKey) =>
    Effect.map(listByKey(c, list), (l) => (l === undefined ? undefined : listDataOf(l)));
  // `NewEntryTask.landsIn`, for an entry of `list`, by the lists the walk
  // came through.  None is reached twice: a cycle is never walked.
  const landsIn = (c: WalkContext, list: ItemKey) =>
    Effect.gen(function* () {
      let found: ItemKey | undefined;
      for (let at: ItemKey | undefined = list; at !== undefined;) {
        const d: ListData | undefined = yield* listDataByKey(c, at);
        if (!landsAlone(landingOf(c, at.site, d?.header?.kind))) found = at;
        at = d?.parent;
      }
      return found;
    });
  // The kind a walked list's how many reads (planner.ts, `budgetOf`): its
  // header's, for the list the task names itself; none before its header,
  // nor for a list another list holds, which is part of what that list
  // lists.
  const kindOf = (c: WalkContext, list: ItemKey) =>
    Effect.map(listDataByKey(c, list), (d) =>
      d === undefined ? undefined : ownKindOf(c, list.site, d),
    );

  // The entries an add takes alone, when Tasks made it to take a list's
  // skipped entries again (`facts.keepOnly`, the core's own, which no
  // client's add can set): every other item entry of its walk, on every
  // page, is turned away `not_picked`, and no entries question is asked.
  // Undefined for any other add.  An add's facts never change, so a read is
  // kept.
  const keepOnlyOf = (add: string) =>
    Effect.gen(function* () {
      const known = keepers.get(add);
      if (known !== undefined) return known ?? undefined;
      const row = (yield* sql<{ keep: string | null }>`
        SELECT json_extract(facts, '$.keepOnly') AS keep FROM tasks_adds WHERE key = ${add}`)[0];
      if (row === undefined) return undefined;
      const only =
        row.keep === null ? null : new Set(JSON.parse(row.keep) as ReadonlyArray<string>);
      keepers.set(add, only);
      return only ?? undefined;
    });
  // `null`: an add read that takes no list's entries alone.
  const keepers = new Map<string, ReadonlySet<string> | null>();
  const wrongKindOf = (task: string) =>
    Effect.map(
      sql<{ entry: string }>`
        SELECT entry FROM tasks_decisions
        WHERE walk_task = ${task} AND decision = 'turned_away'
          AND json_extract(reason, '$.code') = 'wrong_kind'
        ORDER BY at, position`,
      (rows) => rows.map((r) => r.entry),
    );
  // The entries that adds the list task's `again` edit made take, those
  // adds still standing: Tasks names them in the task's add's facts
  // (`again`, by task), each with its own `keepOnly`.
  const againTaken = (task: string) =>
    Effect.map(
      sql<{ entry: string }>`
        SELECT k.value AS entry FROM tasks_tasks t
        JOIN tasks_adds o ON o.key = t.add_key
        JOIN json_each(o.facts, '$.again.' || t.id) g
        JOIN tasks_adds n ON n.key = g.value
        JOIN json_each(n.facts, '$.keepOnly') k
        WHERE t.id = ${task}`,
      (rows) => new Set(rows.map((r) => r.entry)),
    );

  const entryMakerOf = (c: WalkContext) =>
    c.maker === undefined ? deps.entryMaker(c.task) : Effect.succeed(c.maker);
  // `c` with the maker `judge` reads, read once for a caller that judges many
  // rows, where its choices need one.
  const withMaker = (
    c: WalkContext,
    maker = entryMakerOf(c),
  ): Effect.Effect<WalkContext, unknown> =>
    readsOffer(c.plan.choices) ? Effect.map(maker, (m) => ({ ...c, maker: m })) : Effect.succeed(c);

  const withoutLanguage = (c: WalkContext): WalkContext => {
    const { judgedUnder: _judgedUnder, ...walk } = c;
    const { "filter.language": _language, ...choices } = c.plan.choices;
    return { ...walk, plan: { ...c.plan, choices } };
  };

  // How the screen judges a row under `walk`'s choices: turned away, with
  // the same reason, when another entry of the add leading to its item was
  // turned away for a reason about the item under the same choices about
  // items; otherwise the planner's verdict.
  // `list`: the row's list's data, when the caller already read it.
  // `awayUnder`: those turn-aways, when the caller judges many rows under `walk`
  // (`awayOf`).
  const judge = (
    walk: WalkContext,
    r: WalkedDb,
    d: RowData,
    list?: { readonly data: ListData | undefined },
    awayUnder?: ReadonlyMap<string, ReadonlyArray<DecisionDb>>,
  ) =>
    Effect.gen(function* () {
      const key = keyOf(r.list_site, r.list_id);
      const data = list === undefined ? yield* listDataByKey(walk, key) : list.data;
      // One taken alone is judged without a language, and shares no turn-away
      // of the entries judged with it.
      const alone =
        !d.row.isList &&
        walk.plan.choices["filter.language"]?.value !== undefined &&
        (yield* takenAlone(walk, key, data));
      const c = alone ? withoutLanguage(walk) : walk;
      const away = alone ? undefined : awayUnder;
      if (!d.row.isList) {
        const only = yield* keepOnlyOf(c.add);
        if (only !== undefined && !only.has(r.entry))
          return {
            _tag: "turned_away",
            reason: { code: "not_picked", params: {} },
            about: "entry",
          } as const;
        const other =
          away === undefined
            ? (yield* sql<DecisionDb>`
          SELECT * FROM tasks_decisions WHERE add_key = ${c.add} AND entry <> ${r.entry}
            AND leads_site = ${d.row.leadsTo.site} AND leads_id = ${d.row.leadsTo.id}
            AND decision = 'turned_away' AND about = 'item'
            AND judged_under = ${judgedUnderOf(c)} ORDER BY at`)[0]
            : away
                .get(JSON.stringify([d.row.leadsTo.site, d.row.leadsTo.id]))
                ?.find((x) => x.entry !== r.entry);
        if (other !== undefined) {
          const reason = JSON.parse(other.reason!) as TurnedAway;
          return {
            _tag: "turned_away",
            reason: { code: reason.code, params: { ...reason.params, sameItemAs: other.entry } },
            about: "item",
          } as const;
        }
      }
      const offer = yield* offerOf(r, d);
      const { choices } = c.plan;
      const s = screen(
        screenRowOf(d, data, offer),
        choices,
        d.atSite ?? [],
        offParts,
        d.row.isList || offer === undefined || !readsOffer(choices)
          ? undefined
          : (yield* entryMakerOf(c)).judges(offer, alone),
      );
      return s._tag === "turned_away"
        ? ({
            _tag: "turned_away",
            reason: { code: s.code, params: s.params as Obj },
            about: s.about,
          } as const)
        : s;
    });

  // The add's turn-aways about items under `c`'s choices about items, by
  // the item, oldest first: what `judge` reads of each row, read once.
  const awayOf = (c: WalkContext) =>
    Effect.map(
      sql<DecisionDb>`SELECT * FROM tasks_decisions WHERE add_key = ${c.add}
        AND decision = 'turned_away' AND about = 'item'
        AND judged_under = ${judgedUnderOf(c)} ORDER BY at`,
      (rows) => {
        const by = new Map<string, Array<DecisionDb>>();
        for (const x of rows) {
          const k = JSON.stringify([x.leads_site, x.leads_id]);
          by.set(k, [...(by.get(k) ?? []), x]);
        }
        return by as ReadonlyMap<string, ReadonlyArray<DecisionDb>>;
      },
    );
  const noneAway: ReadonlyMap<string, ReadonlyArray<DecisionDb>> = new Map();
  // Screens one unscreened or probed row.
  // A row an answer picked (`RowData.picked`) is screened the same way, the
  // filters winning over the pick; one it left out (`RowData.left`) is
  // turned away by a filter that leaves it out, else `not_picked`.  One
  // the answer named without showing it (`RowData.unshown`) falls among the
  // places as `placesOver` says: left out, it takes the place it would have
  // taken, and kept with none left, it is kept outside them, the list's
  // budget moving by one either way.
  const screenOne = (list: WalkContext, r: WalkedDb, added: Array<Added>) =>
    Effect.gen(function* () {
      const { unshown, unsaid: _u, ...data } = rowDataOf(r);
      let d: RowData = data;
      const c = d.profile === undefined ? list : yield* underProfile(list, d.profile);
      const decided = yield* decisionDb(c.add, r.entry);
      if (decided !== undefined) {
        if (d.row.isList && decided.decision === "kept") yield* walkList(c, r, d);
        yield* dropRow(r);
        return;
      }
      if (yield* setAside(c, r)) return;
      const key = keyOf(r.list_site, r.list_id);
      const pasted = (yield* overlapsOf(list))(d.row);
      if (d.left === true) {
        const s = yield* judge(c, r, d);
        if (s._tag !== "turned_away" && pasted === undefined && (yield* leftOf(c, key)).left > 0)
          yield* moveBudget(c.add, key, -1);
        return yield* decide(
          c,
          r,
          d,
          s._tag === "turned_away"
            ? s
            : { _tag: "turned_away", reason: { code: "not_picked", params: {} }, about: "entry" },
          added,
        );
      }
      if (unshown === true && d.picked === true) {
        const s = yield* judge(c, r, d);
        if (
          s._tag !== "turned_away" &&
          (pasted !== undefined || (yield* leftOf(c, key)).left <= 0)
        ) {
          yield* moveBudget(c.add, key, 1);
          d = { ...d, outside: true };
        }
      }
      // Kept by no answer that named it, one another link of the paste
      // downloads is left to that link, unless an everything-but answer took
      // the list.
      const pastedAs =
        d.picked === true || (yield* listDataAt(c, key))?.keepsPasted === true ? undefined : pasted;
      if (pastedAs !== undefined)
        return yield* decide(
          c,
          r,
          d,
          {
            _tag: "turned_away",
            reason: { code: "pasted_as", params: { input: pastedAs } },
            about: "entry",
          },
          added,
        );
      const s = yield* judge(c, r, d);
      const outcome = d.outcome;
      if (s._tag === "turned_away") return yield* decide(c, r, d, s, added);
      // An entry probe that found no offer keeps its entry, whose task
      // takes that outcome.
      if (s._tag === "probe" && outcome === undefined && d.probed === undefined) {
        yield* setRow(r, "probing", d);
        return;
      }
      if (d.row.isList) {
        yield* decide(c, r, d, { _tag: "kept" }, added);
        return yield* walkList(c, r, d);
      }
      const unsaid = s._tag === "kept" ? unsaidOf(s) : {};
      if (reversed(list.plan.choices)) {
        yield* setRow(r, "waiting", { ...d, ...unsaid });
        return;
      }
      const probe = yield* outcomeOf(r, d);
      yield* decide(
        c,
        r,
        d,
        { _tag: "kept", ...(probe === undefined ? {} : { probe }), ...unsaid },
        added,
      );
    });

  // One row of a question's page, screened only by the choices no prompt
  // asks.  On a page that asks which entries nothing is decided before the
  // answer: an item entry those choices would turn away (or whose item
  // another entry of the add was turned away for) is shown with why
  // (`out`), and its entry probe is wanted only within the page's fill-in
  // bound (`fill`), when its listing lacks what the picker needs (its title
  // or length) or what a filter judges.  A list entry its tab filter turns
  // away is decided, since tabs are fixed before the question.  On any
  // other page a row those choices turn away is decided, and its entry
  // probe is wanted when a filter needs it.  A decided row, or one an
  // earlier answer picked, is screened as any row.  Answers whether the row
  // is shown with why it is out, which takes no place of the list's budget.
  // What holds for the whole page is read once for it: the list's `data`, the
  // walk under its unasked choices (`at`), and as its item entries are judged
  // (`shown`).
  const showOne = (
    c: WalkContext,
    r: WalkedDb,
    page: {
      readonly which: boolean;
      readonly fill: boolean;
      readonly data: ListData;
      readonly at: WalkContext;
      readonly shown: WalkContext;
    },
    added: Array<Added>,
  ) =>
    Effect.gen(function* () {
      const d = rowDataOf(r);
      if (namedBy(d) || (yield* decisionDb(c.add, r.entry)) !== undefined) {
        yield* screenOne(c, r, added);
        return false;
      }
      const { at, shown } = page;
      const s = yield* judge(at, r, d, page);
      if (s._tag === "turned_away" && (!page.which || d.row.isList)) {
        yield* screenOne(at, r, added);
        return false;
      }
      const row = d.row;
      // Judged by the unasked choices, a list entry is kept here.  One those
      // keep has no other entry turned away for its item, which both read alike.
      const said =
        !page.which || row.isList
          ? {}
          : itemEntryKeys.every((k) => at.plan.choices[k] === shown.plan.choices[k])
            ? saidOf(s)
            : yield* saysOf(shown, r, d, page, s._tag === "turned_away" ? undefined : noneAway);
      const known = d.outcome !== undefined || d.probed !== undefined;
      // An entry is looked up for what an unasked choice needs of it, never
      // for one still asked: a paste would ask its site about each entry
      // before the person decided anything.  Nor for a language or a size,
      // which would do the same to every entry: the answer's screen does.
      const needs = s._tag === "probe" && s.fields.some((f) => f !== "offer");
      const lacks =
        !d.row.isList &&
        !known &&
        (page.which
          ? page.fill &&
            said.out === undefined &&
            (needs || row.title === undefined || row.duration === undefined)
          : needs);
      const { probe: _p, out: _o, unsaid: _u, lib: _l, ...rest } = d;
      yield* setRow(r, "shown", {
        ...rest,
        ...(lacks ? { probe: true as const } : {}),
        ...said,
      });
      if (!d.row.isList) unjudged.add(c.task);
      return said.out !== undefined;
    });
  // Library's verdict on a row's item, as `begin` would judge its task
  // (`m`, its `entryMaker`): under its duplicates choice, of the kind and
  // parts it would make; while nothing says what the item holds, of its
  // kind, the best of any kind under "as served"; none when it would make
  // nothing.  `alone`: `takenAlone`'s answer for the row.  `libUnderOf` digests the walk's kind, every choice and the pin, as any
  // may steer it.
  const libOf = (
    m: EntryMaker,
    r: ShownAt,
    d: RowData,
    alone: boolean,
  ): Effect.Effect<Lib, unknown> =>
    Effect.gen(function* () {
      const made = m.makes(yield* offerOf(r, d), d.row.holds, alone);
      return made === "nothing"
        ? ({ state: "none", had: false } as Lib)
        : yield* library.judgeEntry(
            d.row.leadsTo,
            made?.kind ?? String(m.kind.value),
            m.choices["duplicates"]?.value as Duplicates | undefined,
            made?.parts,
            convertCodecOf(m.choices, made?.kind ?? String(m.kind.value)),
          );
    });
  const libUnderOf = (c: WalkContext) =>
    createHash("sha256")
      .update(JSON.stringify([c.plan.kind, c.plan.choices, c.pin]))
      .digest("base64url");
  // Marks the walk's rows to be judged again when the list's were judged
  // under other choices.
  const checkUnder = (c: WalkContext, l: WalkedDb) => {
    if (listDataOf(l).libUnder !== libUnderOf(c)) unjudged.add(c.task);
  };
  // The walk's shown rows not judged yet, judged under other choices
  // (`unjudged`) or marked `stale`, judged: answers whether any changed.
  // A verdict only shows, so Library failing to judge never fails the walk
  // step that called this: the rows stay marked and are judged again later.
  const judgePending = (c: WalkContext) =>
    Effect.gen(function* () {
      if (!unjudged.delete(c.task)) return false;
      const l = yield* pageList(c);
      return l === undefined ? false : yield* judgeShown(c, l, "pending");
    }).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          unjudged.add(c.task);
          return false;
        }),
      ),
    );
  // The list's shown item rows judged again by Library (`lib`): those
  // leading to `items`; those not judged yet or marked `stale`
  // (`pending`); every one when `items` is absent or the choices `libOf`
  // reads moved since they were judged (`libUnder`).  They are judged
  // outside any transaction, as a drive may be slow to answer, and written
  // in a short one, each only where its verdict changed, so `watch`
  // resends only those; a row that left or changed meanwhile keeps its
  // own.  Answers whether any was written.
  const judgeShown = (c: WalkContext, l: WalkedDb, which?: ReadonlyArray<ItemKey> | "pending") =>
    Effect.gen(function* () {
      const under = libUnderOf(c);
      const moved = listDataOf(l).libUnder !== under;
      const list = keyOf(l.list_site, l.list_id);
      const rows =
        which === undefined || moved
          ? yield* entryRowsOf(c.task, c.epoch, list, "shown")
          : which === "pending"
            ? [
                ...(yield* sql<WalkedDb>`SELECT * FROM tasks_walked
                  WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
                    AND list_site = ${list.site} AND list_id = ${list.id} AND state = 'shown'
                    AND json_extract(data, '$.lib') IS NULL ORDER BY seq`),
                ...(yield* staleOf(c, list)),
              ]
            : yield* shownLeadingTo(c, list, which);
      const verdicts: Array<{ readonly r: WalkedDb; readonly lib: Lib }> = [];
      const alone = yield* takenAlone(c, list, listDataOf(l));
      // Each profile's maker, read once for the pass.
      const makers = new Map<string | undefined, EntryMaker>();
      for (const r of rows) {
        const d = rowDataOf(r);
        if (d.row.isList) continue;
        let m = makers.get(d.profile);
        if (m === undefined) {
          m = yield* deps.entryMaker(c.task, d.profile);
          makers.set(d.profile, m);
        }
        const lib = yield* libOf(m, r, d, alone);
        if (!sameLib(d.lib, lib)) verdicts.push({ r, lib });
      }
      // Each row judged leaves `stale` once its verdict is written.
      const judged = () =>
        Effect.sync(() => {
          for (const r of rows) stale.delete(rowKeyOf(r));
        });
      if (verdicts.length === 0 && !moved) return yield* Effect.as(judged(), false);
      return yield* Effect.tap(
        sql.withTransaction(
          Effect.gen(function* () {
            let changed = false;
            for (const v of verdicts) {
              const r = (yield* sql<WalkedDb>`SELECT * FROM tasks_walked
              WHERE task = ${v.r.task} AND epoch = ${v.r.epoch} AND row = 'entry'
                AND list_site = ${v.r.list_site} AND list_id = ${v.r.list_id}
                AND entry = ${v.r.entry}`)[0];
              if (r === undefined || r.state !== "shown") continue;
              const d = rowDataOf(r);
              if (!sameKey(d.row.leadsTo, rowDataOf(v.r).row.leadsTo)) continue;
              if (sameLib(d.lib, v.lib)) continue;
              yield* setRow(r, "shown", { ...d, lib: v.lib });
              changed = true;
            }
            const now = yield* listRowOf(l.task, l.epoch, l.entry);
            if (moved && now !== undefined)
              yield* setListData(now, { ...listDataOf(now), libUnder: under });
            return changed;
          }),
        ),
        judged,
      );
    });
  // The list's shown rows marked `stale`, each read by its key; a mark on
  // a row no longer shown is dropped.
  const staleOf = (c: WalkContext, list: ItemKey) =>
    Effect.gen(function* () {
      const out: Array<WalkedDb> = [];
      const prefix = `${c.task}\u0000${c.epoch}\u0000${list.site}\u0000${list.id}\u0000`;
      for (const key of [...stale].filter((k) => k.startsWith(prefix))) {
        const entry = key.slice(prefix.length);
        const r = (yield* sql<WalkedDb>`SELECT * FROM tasks_walked
          WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
            AND list_site = ${list.site} AND list_id = ${list.id} AND entry = ${entry}`)[0];
        if (r?.state === "shown") out.push(r);
        else stale.delete(key);
      }
      return out;
    });
  // The walk's shown rows of the list that lead to `items`, by the index,
  // each read by its key; an indexed row no longer shown is forgotten.
  const shownLeadingTo = (c: WalkContext, list: ItemKey, items: ReadonlyArray<ItemKey>) =>
    Effect.gen(function* () {
      const out: Array<WalkedDb> = [];
      for (const item of items)
        for (const at of showing.get(nearKey(item))?.values() ?? []) {
          if (at.task !== c.task || at.epoch !== c.epoch) continue;
          if (at.list_site !== list.site || at.list_id !== list.id) continue;
          const r = (yield* sql<WalkedDb>`SELECT * FROM tasks_walked
            WHERE task = ${at.task} AND epoch = ${at.epoch} AND row = 'entry'
              AND list_site = ${at.list_site} AND list_id = ${at.list_id} AND entry = ${at.entry}`)[0];
          if (r === undefined || r.state !== "shown" || !sameKey(rowDataOf(r).row.leadsTo, item))
            forgetShown(at, item);
          else out.push(r);
        }
      return out;
    });
  // A which-entries page's shown rows judged again under the choices as
  // they stand (`shownUnder`), as after a profile switch, when one that
  // judges them or the add's entries turned away for their item under the
  // same choices changed
  // since the last time (`judged`): each row's `out` follows them, written only where it changed, so
  // `watch` resends only those.  A row that would be kept now gets no
  // entry probe; the answer's screen probes it if a filter needs it.
  const rejudge = (c: WalkContext, l: WalkedDb) =>
    Effect.gen(function* () {
      const at = shownUnder(c);
      const away = (yield* sql<{ n: number }>`SELECT count(*) AS n FROM tasks_decisions
        WHERE add_key = ${c.add} AND decision = 'turned_away' AND about = 'item'
          AND judged_under = ${judgedUnderOf(at)}`)[0]!.n;
      const alone = yield* takenAlone(at, keyOf(l.list_site, l.list_id), listDataOf(l));
      const judged = createHash("sha256")
        .update(
          JSON.stringify([
            itemEntryKeys.map((k) => at.plan.choices[k] ?? null),
            // What a download comes to is every choice's.
            ...(readsOffer(at.plan.choices) ? [itemChoicesOf(at.plan)] : []),
            ...(away === 0 ? [] : [away, judgedUnderOf(at)]),
            // Its how many says whether a language judges it.
            ...(at.plan.choices["filter.language"]?.value === undefined ? [] : [alone]),
          ]),
        )
        .digest("base64url");
      const data = listDataOf(l);
      if (data.judged === judged) return;
      const others = yield* awayOf(at);
      const under = yield* withMaker(at);
      for (const r of yield* entryRowsOf(c.task, c.epoch, keyOf(l.list_site, l.list_id), "shown")) {
        const d = rowDataOf(r);
        if (d.row.isList || d.picked === true) continue;
        const { out, unsaid, ...rest } = d;
        const said = yield* saysOf(under, r, d, { data }, others);
        if (isDeepStrictEqual([said.out, said.unsaid], [out, unsaid])) continue;
        yield* setRow(r, "shown", { ...rest, ...said });
      }
      yield* setListData(l, { ...data, judged });
    });
  // What the screen says of a shown row under `at`'s choices: why it would
  // turn it away, or the filters that can't judge it.
  const saysOf = (
    at: WalkContext,
    r: WalkedDb,
    d: RowData,
    list?: { readonly data: ListData | undefined },
    away?: ReadonlyMap<string, ReadonlyArray<DecisionDb>>,
  ) => Effect.map(judge(at, r, d, list, away), saidOf);
  // A which-entries page follows its choices as they stand: listed again
  // from its top when the filters the site applies changed (`relist`), its
  // rows judged again otherwise.  It decides nothing and starts no listing,
  // so a paused page follows them too, and an answer given while paused
  // lands on what the choices then show.  Answers the list's row as it now
  // stands, or undefined once it is to be listed again.
  const follow = (c: WalkContext, l: WalkedDb) =>
    Effect.gen(function* () {
      if (yield* relist(c, l)) return undefined;
      yield* rejudge(c, l);
      return (yield* listRowOf(c.task, c.epoch, l.entry))!;
    });
  // A list listed under site filters its choices no longer give, as after
  // an edit before its first rows, an answer or a profile switch, or a list
  // a restart that changed them carried over: its rows go, and its list is listed again
  // from its top, a question pending until the first page, so a paused
  // page that must list again can't be answered before its Resume; how far
  // it was asked to list goes too.  Its decided entries stay decided,
  // passed as the new listing reaches them.  `relist` stops the listing of
  // this epoch still running under the old filters, and the entry probes
  // of the rows that went (`steps`).  `own`: the caller is that listing's
  // own batch handler, which `Sites.stop` would cut after its transaction
  // and before its `advance`, so it answers `enough` itself.  Answers
  // whether it did relist.
  const relist = (c: WalkContext, l: WalkedDb, own = false) =>
    Effect.gen(function* () {
      const data = listDataOf(l);
      if (data.filters === undefined) return false;
      if (JSON.stringify(data.filters) === JSON.stringify(siteFilters(c.plan.choices)))
        return false;
      const probes = (yield* probedRows(c.task, c.epoch))
        .filter((r) => sameKey(keyOf(r.list_site, r.list_id), keyOf(l.list_site, l.list_id)))
        .map((r) => r.entry);
      const picks: { [entry: string]: NonNullable<ListData["picks"]>[string] } = {
        ...data.picks,
      };
      for (const r of yield* entryRowsOf(c.task, c.epoch, keyOf(l.list_site, l.list_id))) {
        const d = rowDataOf(r);
        // A profile the list's own already gives every entry needs no stash.
        const own = d.profile !== undefined && d.profile !== data.profile ? d.profile : undefined;
        // Its row says what it holds now, so an older stash of it goes.
        delete picks[r.entry];
        if (
          (namedBy(d) || own !== undefined || d.again === true) &&
          (yield* decisionDb(c.add, r.entry)) === undefined
        )
          picks[r.entry] = {
            ...(d.picked === true ? { picked: true as const } : {}),
            ...(own === undefined ? {} : { profile: own }),
            ...(d.again === true ? { again: true as const } : {}),
            ...(d.left === true ? { left: true as const } : {}),
            ...(d.unshown === true ? { unshown: true as const } : {}),
            ...(d.outside === true ? { outside: true as const } : {}),
          };
      }
      yield* sql`DELETE FROM tasks_walked WHERE task = ${c.task} AND epoch = ${c.epoch}
        AND row = 'entry' AND list_site = ${l.list_site} AND list_id = ${l.list_id}
        AND state NOT IN ('kept', 'checking', 'off')`;
      leaving.add(c.task);
      const entry = l.entry === "" ? undefined : l.entry;
      yield* deps.dismiss(c.task, c.epoch, "sites_refused", { entry });
      yield* deps.dismiss(c.task, c.epoch, "entries_unrecognized", { entry });
      const {
        listing: _listing,
        toEnd: _toEnd,
        answered: _answered,
        refused: _refused,
        unrecognized: _unrecognized,
        trail: _trail,
        listed: _listed,
        reach: _reach,
        look: _look,
        failed: _failed,
        bound: _bound,
        filters: _filters,
        judged: _judged,
        libUnder: _libUnder,
        relist: before,
        picks: _picks,
        carried,
        ...rest
      } = data;
      const reached = Math.max(data.heldTo ?? 0, data.reach ?? 0);
      const kept = { ...rest, ...(reached === 0 ? {} : { heldTo: reached }) };
      // A carried list has no listing or entry probe of this epoch to
      // stop.  `enough`: the old listing's end, should it come, lists
      // nothing to its end.
      yield* setListData(
        l,
        carried === true
          ? { ...kept, picks }
          : {
              ...kept,
              picks,
              answered: "enough",
              relist: {
                probes: [...(before?.probes ?? []), ...probes],
                ...(own && (before === undefined || before.own === true)
                  ? { own: true as const }
                  : {}),
              },
            },
        "open",
      );
      return true;
    });

  // A list under site filters the walk's choices no longer give is listed
  // again from its top (`relist`; the walk's rules, "A list's rows and
  // cursor belong to the site filters").  Its first walk step or its first
  // settle, whichever comes first, does it, so an edit between a restart
  // and the walk's first step counts too.  Answers the list's row as it
  // now stands.
  const currentOf = (c: WalkContext, l: WalkedDb) =>
    Effect.gen(function* () {
      if (!(yield* relist(c, l))) return l;
      return (yield* listRowOf(c.task, c.epoch, l.entry))!;
    });

  // A listing's probe returned: it reached the list's end unless the walk's
  // `enough` to its last batch stopped it (`ListData.answered`).
  const listingEnded = (l: WalkedDb) =>
    listDataOf(l).answered === "enough"
      ? Effect.void
      : setListData(l, { ...listDataOf(l), toEnd: true }, l.state === "open" ? "ended" : undefined);
  // A row decided extends its list's run toward the date bound, which
  // bounds the list once the planner says so.
  const extendTrail = (c: WalkContext, l: WalkedDb, d: RowData) => {
    const data = listDataOf(l);
    return stopsWalk(
      data.trail ?? [],
      d.row,
      keptProbed(d)?.catalog,
      c.plan.choices,
      data.header?.newestFirst === true,
    );
  };

  // Brings one list's walk in line: screens its unscreened rows in listing
  // order while its budget leaves room, stops it at its budget once a row
  // past it is known, and under `reversed` decides its waiting rows, once it
  // is listed to its budget or its end, down to the last it still probes.
  // A list that asks fills its page instead, or, paused, only follows its
  // choices, and one waiting for another list's question does nothing.  A
  // list under other site filters is first listed again (`currentOf`).
  // `near`: `nearOf`, when the caller has it.
  const settle = (c: WalkContext, row: WalkedDb, added: Array<Added>, near?: Near) =>
    Effect.gen(function* () {
      const l = yield* currentOf(c, row);
      const st = yield* standing(c, l, undefined, near);
      if (st === "waiting") return;
      if (st === "asking" && c.pausedAsking) {
        const at = (yield* asksWhich(c, l)) ? yield* follow(c, l) : l;
        if (at !== undefined) checkUnder(c, at);
        return;
      }
      if (st === "asking") return yield* fillPage(c, l, added);
      const list = keyOf(l.list_site, l.list_id);
      // A page no question holds any more, as after an edit unset its ask,
      // is screened as any rows are, even while the walk is paused.
      const unshown = yield* sql`UPDATE tasks_walked SET state = 'unscreened'
        WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
          AND list_site = ${list.site} AND list_id = ${list.id} AND state = 'shown'
        RETURNING entry`;
      if (unshown.length > 0) leaving.add(c.task);
      if (c.paused) return;
      // A row waiting under `reversed` whose site was refused since it was
      // screened is set aside first, so its place in the budget goes on.
      for (const r of yield* entryRowsOf(c.task, c.epoch, list, "waiting")) yield* setAside(c, r);
      let data = listDataOf(l);
      let state = l.state as ListState;
      let full = false;
      const budget = budgetRoom(c, list);
      const next = (yield* budget.free) ? yield* matchedNext(c, l) : undefined;
      if (next !== undefined) yield* deps.doubted(c.task, c.epoch, next.doubt);
      // A list listed to its end may still hold rows a stop left, which its
      // budget may have room for now.
      if (state === "open" || state === "ended")
        for (const r of yield* entryRowsOf(c.task, c.epoch, list, "unscreened")) {
          // Past where its question's listing met a date bound.
          if (data.bound !== undefined && r.position > data.bound) {
            state = "bounded";
            break;
          }
          // A decided row is passed whatever the budget: it keeps nothing;
          // a pick is kept and a row an answer left out is turned away
          // whatever the budget, so they are screened past the rows that
          // wait for room.
          if (full && !(yield* passes(c, r))) continue;
          if (yield* setAside(c, r)) continue;
          const decided = yield* passes(c, r);
          if (!decided && !(yield* budget.free)) {
            full = true;
            continue;
          }
          const d = rowDataOf(r);
          // A result a name's search passes over waits as one past the budget
          // does, unless its filters leave it out.
          if (!decided && next !== undefined && next.entry !== r.entry) {
            if (d.row.isList || (yield* judge(c, r, d))._tag !== "turned_away") continue;
          }
          yield* screenOne(c, r, added);
          budget.after(d, yield* turnedAway(c, r));
          if (decided) continue;
          const walked = extendTrail(c, { ...l, data: JSON.stringify(data) }, d);
          data = { ...data, trail: walked.trail };
          if (walked.stop) {
            state = "bounded";
            break;
          }
        }
      if (state === "open" && data.bound !== undefined) state = "bounded";
      const { left, kept, pending } = yield* leftOf(c, list);
      const unscreened = yield* countRows(c.task, c.epoch, list, ["unscreened"]);
      if (
        (state === "open" || state === "ended") &&
        // No more is taken of a name whose results are all left out, or lists.
        (left <= 0 || (next?.entry === null && next.more !== true)) &&
        pending === 0 &&
        unscreened > 0 &&
        !(yield* seeks(c, l))
      ) {
        state = "stopped";
        // The rest of a name's results are other things than the one it names.
        if (data.noticed !== true && c.match === undefined) {
          // `entry`: the list Download the rest names, absent for the task's own.
          yield* deps.notice(c.task, c.epoch, "kept_first", {
            count: kept,
            ...(data.header?.total === undefined ? {} : { of: data.header.total }),
            entryWord: deps
              .sites()
              .rules.entryWordOf(
                list.site,
                data.header?.kind as ListKind | undefined,
                data.tab as Tab | undefined,
              ),
            ...(l.entry === "" ? {} : { entry: l.entry }),
          });
          data = { ...data, noticed: true };
        }
      }
      // Listed to its end, with nothing left to screen: the list is done.
      if (state === "open" && data.toEnd === true && unscreened === 0 && pending === 0)
        state = "ended";
      if (reversed(c.plan.choices) && listedEnough(state, left)) {
        const { lastSeq } = yield* toProbeOf(c, list);
        // The last first, as they take their turn.
        for (const r of (yield* entryRowsOf(
          c.task,
          c.epoch,
          list,
          "waiting",
          lastSeq,
        )).toReversed()) {
          const d = rowDataOf(r);
          const probe = yield* outcomeOf(r, d);
          yield* decide(
            d.profile === undefined ? c : yield* underProfile(c, d.profile),
            r,
            d,
            { _tag: "kept", ...(probe === undefined ? {} : { probe }), ...unsaidOf(d) },
            added,
          );
        }
      }
      yield* setListData(l, yield* noticeRefused(c, l, data), state);
    });
  // The asking list's page: its unscreened rows shown in listing order
  // until it holds the load limit's entries, or reaches the position its
  // last List more asked for, or, under List all, its end, within what its
  // budget leaves.  Entries are filled in only within the first page and
  // each List more.  A date bound stops the page as it stops a walk.  A
  // page listed to its end whose one row is a list entry, rows at a
  // refused site aside, as a channel's Videos tab the tab filter kept
  // alone, has nothing to choose unless its question asks the tab filter:
  // that entry is kept, writing no answer, and its list asks in its
  // place; never for a name, which stands for no list.  The page decides as its question's lane runs
  // (`pausedAsking`), so a pause that doesn't hold that lane doesn't hold
  // its decisions.
  const fillPage = (walk: WalkContext, asking: WalkedDb, added: Array<Added>) =>
    Effect.gen(function* () {
      const c = { ...walk, paused: walk.pausedAsking };
      const which = yield* asksWhich(c, asking);
      // What the page shows follows its choices as they stand.
      const l = which ? yield* follow(c, asking) : asking;
      if (l === undefined) return;
      checkUnder(c, l);
      const list = keyOf(l.list_site, l.list_id);
      let data = listDataOf(l);
      const at = unaskedOf(c);
      const shown = shownUnder(c);
      const budget = budgetRoom(c, list);
      const page = roomBy(
        Effect.map(
          countRows(c.task, c.epoch, list, ["shown", "out"]),
          (shown) => c.loadLimit - shown,
        ),
      );
      // Whether the page holds the load limit's entries: none leaves it
      // here, so it stays so.
      let full = false;
      for (const r of yield* entryRowsOf(c.task, c.epoch, list, "unscreened")) {
        if (data.bound !== undefined) break;
        if (yield* setAside(c, r)) continue;
        const d = rowDataOf(r);
        const show = (fill: boolean) =>
          Effect.gen(function* () {
            const out = yield* showOne(c, r, { which, fill, data, at, shown }, added);
            const away = yield* turnedAway(c, r);
            budget.after(d, away || out);
            page.after(d, away);
          });
        if (yield* passes(c, r)) {
          yield* show(false);
          continue;
        }
        full ||= !(yield* page.free);
        // A list that changes at each listing is listed whole, so its page holds every row.
        const within =
          data.header?.changes === true ||
          (data.look?.to === undefined ? !full : r.position <= data.look.to);
        if (!(within || data.look?.all === true) || !(yield* budget.free)) break;
        const fill =
          data.look?.to === undefined ? within : r.position <= (data.look.fill ?? data.look.to);
        yield* show(fill);
        const walked = extendTrail(at, { ...l, data: JSON.stringify(data) }, d);
        data = { ...data, trail: walked.trail, ...(walked.stop ? { bound: r.position } : {}) };
      }
      if (data.toEnd === true && c.match === undefined && !asksListEntries(c)) {
        // Two tell that there is more than one.
        const rows = yield* sql<WalkedDb>`SELECT * FROM tasks_walked
          WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
            AND list_site = ${list.site} AND list_id = ${list.id} AND state <> 'refused' LIMIT 2`;
        const only = rows.length === 1 ? rows[0]! : undefined;
        if (only?.state === "shown" && rowDataOf(only).row.isList)
          yield* screenOne(at, only, added);
      }
      const rest = yield* countRows(c.task, c.epoch, list, [
        "unscreened",
        "probing",
        "waiting",
        "shown",
        "out",
      ]);
      const ended = l.state === "open" && data.toEnd === true && rest === 0;
      yield* setListData(l, yield* noticeRefused(c, l, data), ended ? "ended" : undefined);
      yield* doubt(c, list);
    });
  // Says on the task what to check of the result a name's search takes on its
  // question's page, unless a saved answer picks for itself.
  const doubt = (c: WalkContext, list: ItemKey) =>
    Effect.gen(function* () {
      if (c.match === undefined) return;
      const rows = (yield* pageEntriesOf(c)).map((e) => ({ ...e, entry: e.id }));
      const m = yield* matched(c, list, rows);
      if (m === undefined || m.entry === null) return;
      yield* deps.doubted(
        c.task,
        c.epoch,
        (yield* deps.picked(c.task, c.epoch)) ? undefined : m.doubt,
      );
    });
  const settleAll = (c: WalkContext, added: Array<Added>) =>
    Effect.gen(function* () {
      yield* keepOwn(c, added);
      // Settling a list adds no answer, so where the answers stand holds
      // for every list read here.
      const lists = yield* listRowsOf(c.task, c.epoch);
      const near = yield* nearOf(c, lists);
      for (const l of lists) yield* settle(c, l, added, near);
    });

  // Whether the list's walk lists on now: it is open, nothing listed waits
  // to be screened, and its budget leaves room, or is met with nothing
  // pending and no row past it seen yet; or it is the asking list, whose
  // page lists one row past itself, unless Stop listing, a failed page or
  // a date bound stopped it.  `asking` and `near` as `standing` takes them.
  const listsOn = (c: WalkContext, l: WalkedDb, asking?: WalkedDb | null, near?: Near) =>
    Effect.gen(function* () {
      if (l.state !== "open" || listDataOf(l).toEnd === true) return false;
      const list = keyOf(l.list_site, l.list_id);
      const waits = yield* anyRows(c.task, c.epoch, list, ["unscreened"]);
      // A page lists until a row past it shows whether more is left.
      const st = yield* standing(c, l, asking, near);
      if (st !== "free") return !waits && st === "asking" && !halted(listDataOf(l));
      if (yield* seeks(c, l)) return true;
      const { left, pending } = yield* leftOf(c, list);
      // A name's search lists on until it can tell which result fits.
      if (waits) return left > 0 && (yield* matchedNext(c, l))?.more === true;
      return left > 0 || pending === 0;
    });
  // Whether the list lists on for what an answer keeps that no row holds
  // yet, whatever its budget: while its listing since it was last listed
  // again is short of how far the ones before reached (`ListData.heldTo`).
  const seeks = (c: WalkContext, l: WalkedDb) =>
    Effect.gen(function* () {
      const data = listDataOf(l);
      if (data.heldTo === undefined || (data.reach ?? 0) >= data.heldTo) return false;
      if (data.toEnd === true) return false;
      for (const [e, p] of Object.entries(data.picks ?? {})) {
        if (p.picked !== true || (yield* decisionDb(c.add, e)) !== undefined) continue;
        const [row] = yield* sql<{ n: number }>`SELECT 1 AS n FROM tasks_walked
          WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
            AND list_site = ${l.list_site} AND list_id = ${l.list_id} AND entry = ${e}`;
        if (row === undefined) return true;
      }
      return false;
    });

  const halted = (d: ListData) =>
    d.look?.stop === true || d.failed !== undefined || d.bound !== undefined;
  // Whether a List all stands, not stopped, failed or bounded: a List more
  // then asks for less than it.
  const listingAll = (d: ListData) => d.look?.all === true && !halted(d);

  // Runs `body` in one transaction, then readies the tasks it added and
  // brings the list task in line.  Under the list task's lock, which every
  // caller holds: Tasks for a step's end or a write, the handler its own.
  const writing = <A>(
    task: string,
    body: (added: Array<Added>) => Effect.Effect<A, unknown>,
    advance = deps.advance,
  ): Effect.Effect<A, unknown> =>
    Effect.gen(function* () {
      const added: Array<Added> = [];
      const a = yield* sql.withTransaction(library.settledOnce(body(added)));
      yield* written(task, added, advance);
      return a;
    });
  const written = (task: string, added: ReadonlyArray<Added>, advance = deps.advance) =>
    Effect.andThen(deps.added(added), advance(task));

  // ---- The walk's listing handler, which Sites calls for each page.

  const walkOf = (step: StepRef, c: WalkContext, l: WalkedDb | undefined): SitesWalk => {
    const via = step.on ?? "";
    const data = l === undefined ? {} : listDataOf(l);
    const filters = siteFilters(c.plan.choices);
    return {
      filters,
      ...(data.listing?.cursor === undefined || data.header?.changes === true
        ? {}
        : { cursor: data.listing.cursor }),
      ...(c.language === undefined ? {} : { language: c.language }),
      ...(c.device === undefined ? {} : { device: c.device }),
      list: (list, header) =>
        Effect.gen(function* () {
          const facts = factsOf(header);
          yield* deps.locked(step.task)(
            Effect.gen(function* () {
              const cur = yield* deps.context(step.task);
              if (cur === undefined || cur.ended || cur.epoch !== step.epoch) return;
              // A list the walk already knows keeps that key: a nested
              // list's is what the entry leading to it named, which its
              // header may name otherwise (a channel's `@handle` tab under
              // its `/channel/` root), and its entries are recorded under it.
              const known = yield* listRowOf(step.task, step.epoch, via);
              // The task becomes a list at its own list's first header this
              // epoch, a list a Retry carried included.
              const becomes =
                via === "" && (known === undefined || listDataOf(known).heard !== true);
              yield* library.noteList(
                known === undefined ? list : keyOf(known.list_site, known.list_id),
                facts,
                yield* now,
              );
              if (known === undefined) {
                yield* sql`
                  INSERT INTO tasks_walked (task, add_key, epoch, row, list_site, list_id, entry, seq, position, state, data)
                  VALUES (${step.task}, ${cur.add}, ${step.epoch}, 'list', ${list.site}, ${list.id}, ${via},
                    ${yield* nextSeq(step.task, step.epoch)}, 0, 'open',
                    ${JSON.stringify({ link: header.link, header: facts, ...(header.tab === undefined ? {} : { tab: header.tab }), heard: true, answered: "more", filters } satisfies ListData)})`;
              } else
                yield* setListData(known, {
                  ...listDataOf(known),
                  header: facts,
                  ...(header.tab === undefined ? {} : { tab: header.tab }),
                  heard: true,
                  ...(listDataOf(known).link === undefined ? { link: header.link } : {}),
                });
              // A list that a search found is the person's own, which the
              // library can say only once it has the list.
              const from = via === "" ? undefined : yield* decisionDb(cur.add, via);
              if (
                from !== undefined &&
                landsAlone((yield* library.keptList(keyOf(from.list_site, from.list_id)))?.kind)
              )
                yield* sql.withTransaction(
                  library.hold(via, undefined, cur.askedAt ?? (yield* now)),
                );
              // Its row first: the task is a list from here on.
              if (becomes) yield* deps.found(step.task, list, header);
            }),
          );
        }).pipe(Effect.orDie),
      entries: (rows, cursor, applied, unrecognized, last) =>
        Effect.gen(function* () {
          const at = yield* now;
          const cur = yield* deps.context(step.task);
          if (cur === undefined || cur.ended || cur.epoch !== step.epoch) return "enough" as const;
          const l0 = yield* listRowOf(step.task, step.epoch, via);
          if (l0 === undefined) return "enough" as const;
          const list = keyOf(l0.list_site, l0.list_id);
          // A listing begins with its first batch.
          const listing: Listing = listDataOf(l0).listing ?? {
            id: randomId("l"),
            fromTop: rows[0]?.position === 1 && !applied.includes("position"),
          };
          const noted = yield* library.noteEntries(list, rows, at, {
            id: listing.id,
            fromTop: listing.fromTop,
          });
          // Before the rows are screened, so each is judged with its file.
          if (deps.oldFiles !== undefined) yield* deps.oldFiles.bring(list, rows);
          return yield* deps.locked(step.task)(
            writing(step.task, (added) =>
              Effect.gen(function* () {
                // A listing that began under filters the walk's choices no
                // longer give, as one an edit changed before its header,
                // writes none of its rows and is ended by its own answer.
                const now0 = yield* deps.context(step.task);
                if (now0 === undefined || now0.ended || now0.epoch !== step.epoch)
                  return "enough" as const;
                const fresh = yield* listRowOf(step.task, step.epoch, via);
                if (fresh === undefined || (yield* relist(now0, fresh, true)))
                  return "enough" as const;
                yield* deps.fixTabs(step.task);
                const c = yield* deps.context(step.task);
                if (c === undefined || c.ended || c.epoch !== step.epoch) return "enough" as const;
                let seq = yield* nextSeq(step.task, step.epoch);
                const seen = new Set<string>();
                // A list an answer gave a profile gives it to its entries.
                const profile = listDataOf(l0).profile;
                const kind = listDataOf(l0).header?.kind;
                for (const [i, row] of rows.entries()) {
                  const e = noted[i];
                  if (e === undefined || seen.has(e.id)) continue;
                  seen.add(e.id);
                  const { link, probed, ...given } = row;
                  const listed = yield* asListed(given, kind);
                  const pick = listDataOf(l0).picks?.[e.id];
                  yield* sql`
                  INSERT OR IGNORE INTO tasks_walked (task, add_key, epoch, row, list_site, list_id, entry, seq, position, state, data)
                  VALUES (${c.task}, ${c.add}, ${c.epoch}, 'entry', ${list.site}, ${list.id}, ${e.id}, ${seq++},
                    ${row.position}, 'unscreened',
                    ${JSON.stringify({ link, row: listed, ...(probed === undefined ? {} : { probed: rowProbedOf(probed) }), atSite: applied, ...(profile === undefined ? {} : { profile }), ...pick } satisfies RowData)})`;
                  if (probed !== undefined)
                    yield* sql`INSERT OR IGNORE INTO tasks_walked_probes
                      (task, epoch, row, list_site, list_id, entry, offer, fetch)
                      VALUES (${c.task}, ${c.epoch}, 'entry', ${list.site}, ${list.id}, ${e.id},
                        ${JSON.stringify(probed.offer)}, ${JSON.stringify(probed.fetchData)})`;
                }
                const l1 = (yield* listRowOf(step.task, step.epoch, via))!;
                yield* setListData(l1, {
                  ...(yield* noticeUnrecognized(c, l1, listDataOf(l1), unrecognized)),
                  listing: { ...listing, cursor },
                  listed: (listDataOf(l1).listed ?? 0) + seen.size,
                  reach: Math.max(listDataOf(l1).reach ?? 0, ...rows.map((x) => x.position)),
                });
                yield* settle(c, (yield* listRowOf(step.task, step.epoch, via))!, added);
                const l2 = (yield* listRowOf(step.task, step.epoch, via))!;
                // A list that changes at each listing is listed to its end
                // in one call, never resumed: its rows past the budget wait.
                const whole =
                  listDataOf(l2).header?.changes === true &&
                  l2.state !== "bounded" &&
                  listDataOf(l2).bound === undefined;
                const paused = (yield* standing(c, l2)) === "free" ? c.paused : c.pausedAsking;
                const answer =
                  !paused && (whole || (yield* listsOn(c, l2)))
                    ? ("more" as const)
                    : ("enough" as const);
                // An `enough` to a batch no row follows stops nothing.
                yield* setListData(l2, {
                  ...listDataOf(l2),
                  answered: last === true ? "more" : answer,
                });
                return answer;
              }),
            ),
          );
        }).pipe(Effect.orDie),
    };
  };

  // ---- Steps.

  // The walk's probe steps that may run now: each list's listing that lists
  // on, then each entry probe that fills in a question, in listing order,
  // then each other one in listing order, the last first under `order:
  // reversed`, since Tasks readies only the first few; and whether the walk is
  // complete.  `question`: a step that opens the list's question (its page's
  // listing) or fills one in (a shown entry's probe), which runs in the question
  // lane.
  const listSteps = (c: WalkContext) =>
    Effect.gen(function* () {
      const steps: Array<WalkStep> = [];
      const ref = (on: string): StepRef => ({
        task: c.task,
        epoch: c.epoch,
        kind: "probe",
        ...(on === "" ? {} : { on }),
      });
      const asking = (yield* askingList(c)) ?? null;
      const lists = yield* listRowsOf(c.task, c.epoch);
      const near = yield* nearOf(c, lists);
      // Each list's last Download the rest of this walk: its listing and its
      // own rows' probes list through its add's pause, not the other lists
      // of the walk, which the person didn't ask for.
      const rests = yield* restsOf(c.add, lists);
      const restAt = (site: string, id: string) => {
        const at = rests.of(site, id);
        return at === undefined ? {} : { restAt: at };
      };
      for (const l of lists)
        if (yield* listsOn(c, l, asking, near))
          steps.push({
            step: ref(l.entry),
            ...(asking !== null && sameRow(asking, l) ? { question: "opens" as const } : {}),
            ...restAt(l.list_site, l.list_id),
          });
      if (c.probing) {
        const i = steps.findIndex((s) => s.step.on === undefined);
        steps.unshift(i < 0 ? { step: ref("") } : steps.splice(i, 1)[0]!);
      }
      // A row that leads to a list of the walk probes as that list, as
      // `stepOf` reads it: its own list's Download the rest, not its parent's.
      const listed = new Map(lists.map((l) => [l.entry, l]));
      const byKey = new Map(lists.map((l) => [nearKey(keyOf(l.list_site, l.list_id)), l]));
      const placeIn = new Map<string, ReturnType<typeof turnOrderIn>>();
      const placeOf = (r: { list_site: string; list_id: string; position: number }) => {
        const k = nearKey(keyOf(r.list_site, r.list_id));
        const of = placeIn.get(k) ?? turnOrderIn(c, byKey.get(k));
        placeIn.set(k, of);
        return of(r);
      };
      const rows = yield* probedRows(c.task, c.epoch);
      const shown = rows.filter((r) => r.state === "shown");
      // The others wait for their tasks (`makeKept`).
      const running = new Set(yield* probesOn(c));
      const going = new Set(
        (yield* inLineNow(c)).map((l) => nearKey(keyOf(l.list_site, l.list_id))),
      );
      const probing = rows.filter(
        (r) =>
          r.state === "probing" &&
          (running.has(r.entry) || !going.has(nearKey(keyOf(r.list_site, r.list_id)))),
      );
      if (reversed(c.plan.choices)) probing.reverse();
      for (const r of [...shown, ...probing]) {
        const own = listed.get(r.entry) ?? r;
        steps.push({
          step: ref(r.entry),
          ...(r.state === "shown" ? { question: "fills" as const } : { turnOrder: placeOf(r) }),
          ...(r.answered === 1 ? { answered: true as const } : {}),
          ...restAt(own.list_site, own.list_id),
        });
      }
      // Undecided: a row held for `reversed` or a question, one a paused
      // walk left to screen in a list it still screens, or its own entry; or
      // kept, its task still to make.
      const undecided = yield* sql<{ n: number }>`SELECT count(*) AS n FROM tasks_walked e
        JOIN tasks_walked l ON l.task = e.task AND l.epoch = e.epoch AND l.row = 'list'
          AND l.list_site = e.list_site AND l.list_id = e.list_id
        WHERE e.task = ${c.task} AND e.epoch = ${c.epoch} AND e.row = 'entry'
          AND (e.state IN ('waiting', 'shown', 'kept', 'checking')
            OR (e.state = 'unscreened' AND l.state IN ('open', 'ended')))`;
      return {
        steps,
        // Every step of the walk that may be running, as `candidates`.
        all: probesOf(c.task, c.epoch, [...lists, ...rows]),
        complete:
          !c.probing &&
          steps.length === 0 &&
          (undecided[0]?.n ?? 0) === 0 &&
          (yield* ownToKeep(c)) === undefined,
      };
    });
  // The entry rows whose entry probe is wanted: to screen them, or to fill
  // in a shown one.  Every step of the walk reads them, so without their data.
  const wantsProbe = sql.literal(
    `(state = 'probing' OR (state = 'shown' AND json_extract(data, '$.probe') = 1))`,
  );
  const probedRows = (task: string, epoch: number) =>
    sql<{
      entry: string;
      list_site: string;
      list_id: string;
      position: number;
      state: string;
      answered: number | null;
    }>`SELECT entry, list_site, list_id, position, state,
        CASE WHEN state = 'probing' THEN json_extract(data, '$.answered') END AS answered
      FROM tasks_walked
      WHERE task = ${task} AND epoch = ${epoch} AND row = 'entry' AND ${wantsProbe}
      ORDER BY seq`;

  const probesOf = (
    task: string,
    epoch: number,
    rows: ReadonlyArray<{ readonly entry: string }>,
  ): ReadonlyArray<StepRef> =>
    rows.map((r) => ({
      task,
      epoch,
      kind: "probe",
      ...(r.entry === "" ? {} : { on: r.entry }),
    }));
  // Every probe step the walk may have running, for a pause or a cancel.
  const candidates = (task: string, epoch: number) =>
    Effect.gen(function* () {
      const lists = yield* listRowsOf(task, epoch);
      return probesOf(task, epoch, [...lists, ...(yield* probedRows(task, epoch))]);
    });

  // What a walk step of the list task is about: its own list's next page
  // (`on` absent), a nested list's walk, or an item entry's probe, with
  // the link it goes to.
  const stepOf = (step: StepRef) =>
    Effect.gen(function* () {
      const via = step.on ?? "";
      const l = yield* listRowOf(step.task, step.epoch, via);
      if (l !== undefined) return { _tag: "walk", row: l, link: listDataOf(l).link ?? "" } as const;
      if (step.on === undefined) return undefined;
      const [r] = yield* sql<WalkedDb>`SELECT * FROM tasks_walked
        WHERE task = ${step.task} AND epoch = ${step.epoch} AND row = 'entry'
          AND entry = ${step.on} AND ${wantsProbe}
        ORDER BY seq LIMIT 1`;
      return r === undefined
        ? undefined
        : ({ _tag: "entry", row: r, link: rowDataOf(r).link } as const);
    });

  // A walk step about to start: its listing handler, with the list's
  // cursor; for the task's first probe, before its list is known, one
  // that learns it from the listing.
  const startWalk = (step: StepRef, c: WalkContext) =>
    Effect.gen(function* () {
      const walked = yield* listRowOf(step.task, step.epoch, step.on ?? "");
      if (walked === undefined) return walkOf(step, c, walked);
      const l = yield* currentOf(c, walked);
      // A list that changes at each listing is listed afresh each time.
      const { listing, carried: _carried, ...data } = listDataOf(l);
      yield* setListData(l, {
        ...data,
        ...(listing === undefined || data.header?.changes === true ? {} : { listing }),
        answered: "more",
        filters: siteFilters(c.plan.choices),
      });
      return walkOf(step, c, (yield* listRowOf(step.task, step.epoch, step.on ?? ""))!);
    });

  // A walk step's end, as Sites reported it: `held` when the step waits
  // out a hold, which Tasks readies it with; `failed` when the task's own
  // list failed past its first page, which fails the task; otherwise the
  // walk is written and the list task brought in line, after an entry's
  // look-up perhaps a moment later (`advanceLanded`).
  const onEnd = (step: StepRef, e: Ended<Probed>) =>
    Effect.gen(function* () {
      const c = yield* deps.context(step.task);
      if (c === undefined || c.ended || c.epoch !== step.epoch) return { _tag: "gone" } as const;
      const what = yield* stepOf(step);
      if (what === undefined) return { _tag: "gone" } as const;
      if (what._tag === "walk") {
        if (e._tag === "hold") return { _tag: "held", hold: e.hold } as const;
        if (e._tag === "done") {
          yield* writing(step.task, (added) =>
            Effect.gen(function* () {
              yield* listingEnded((yield* listRowOf(step.task, step.epoch, step.on ?? ""))!);
              yield* settle(c, (yield* listRowOf(step.task, step.epoch, step.on ?? ""))!, added);
            }),
          );
          return { _tag: "advanced" } as const;
        }
        const failure: Failed = e._tag === "gone" ? goneAt(what.row.list_site) : e.failure;
        // A page past an open question's first stops its listing, keeping
        // what is listed: the question shows why, and List again lists on.
        const shown = yield* countRows(
          c.task,
          c.epoch,
          keyOf(what.row.list_site, what.row.list_id),
          ["shown", "out"],
        );
        if (
          listDataOf(what.row).look !== undefined &&
          shown > 0 &&
          (yield* standing(c, what.row)) === "asking"
        ) {
          yield* writing(step.task, () =>
            Effect.gen(function* () {
              const l = (yield* listRowOf(step.task, step.epoch, step.on ?? ""))!;
              yield* setListData(l, {
                ...listDataOf(l),
                failed: failure,
              });
            }),
          );
          return { _tag: "advanced" } as const;
        }
        if (step.on === undefined) return { _tag: "failed", failure } as const;
        yield* writing(step.task, () =>
          Effect.gen(function* () {
            const l = (yield* listRowOf(step.task, step.epoch, step.on!))!;
            yield* setListData(l, { ...listDataOf(l), gone: failure.code === "gone" }, "failed");
            yield* deps.notice(c.task, c.epoch, "list_not_walked", {
              entry: l.entry,
              reason: { code: failure.code, params: failure.params },
            });
          }),
        );
        return { _tag: "advanced" } as const;
      }
      // An entry probe.
      if (e._tag === "hold" && waitedOut(e.hold.code))
        return { _tag: "held", hold: e.hold } as const;
      const outcome: EntryOutcome =
        e._tag === "done"
          ? { _tag: "offer", probed: { ...e.value, offer: asEntry(e.value.offer) } }
          : e._tag === "gone"
            ? { _tag: "gone" }
            : e._tag === "hold"
              ? { _tag: "hold", hold: e.hold }
              : { _tag: "failed", failure: e.failure };
      if (outcome._tag === "offer") {
        const o = outcome.probed.offer;
        yield* library.fillEntry(what.row.entry, {
          ...(o.catalog.date === undefined ? {} : { date: o.catalog.date }),
          ...(o.catalog.title === undefined ? {} : { title: o.catalog.title }),
          ...(o.duration === undefined ? {} : { duration: o.duration }),
          catalog: o.catalog,
        });
      }
      let stops = false;
      yield* writing(
        step.task,
        (added) =>
          Effect.gen(function* () {
            const r = (yield* stepOf(step))!;
            if (r._tag !== "entry") return;
            const d = rowDataOf(r.row);
            yield* keepProbe(r.row, outcome._tag === "offer" ? outcome.probed : undefined);
            const kept: RowOutcome =
              outcome._tag === "offer"
                ? { _tag: "offer", probed: rowProbedOf(outcome.probed) }
                : outcome;
            const row =
              outcome._tag === "offer"
                ? {
                    ...d.row,
                    ...(outcome.probed.offer.catalog.date === undefined
                      ? {}
                      : { date: outcome.probed.offer.catalog.date }),
                    ...(outcome.probed.offer.duration === undefined
                      ? {}
                      : { duration: outcome.probed.offer.duration }),
                  }
                : d.row;
            // A shown entry is filled in, its outcome kept on its row until
            // the answer decides it, and on a which-entries page judged
            // again by what it learned, as is Library's verdict once an
            // offer says what its task would make.
            if (r.row.state === "shown") {
              const { probe: _p, out: _o, ...rest } = d;
              const rejudge = !d.row.isList && outcome._tag === "offer";
              const filled: RowData = { ...rest, row, outcome: kept };
              const l = yield* listByKey(c, keyOf(r.row.list_site, r.row.list_id));
              const at = unaskedOf(c);
              const said =
                l !== undefined && !d.row.isList && d.picked !== true && (yield* asksWhich(c, l))
                  ? yield* saysOf(shownUnder(c), r.row, filled, { data: listDataOf(l) })
                  : {};
              yield* setRow(r.row, "shown", { ...filled, ...said });
              if (rejudge) {
                if (d.lib !== undefined) stale.add(rowKeyOf(r.row));
                unjudged.add(c.task);
              }
              // The date it learned joins the asking list's run toward the
              // date bound, which stops its listing as it stops a walk.
              if (l === undefined || (yield* standing(c, l)) !== "asking") return;
              const data = listDataOf(l);
              const walked = extendTrail(at, l, filled);
              stops = walked.stop && data.bound === undefined;
              return yield* setListData(l, {
                ...data,
                trail: walked.trail,
                ...(stops ? { bound: r.row.position } : {}),
              });
            }
            yield* sql`UPDATE tasks_walked SET state = 'unscreened',
              data = ${JSON.stringify({ ...d, row, outcome: kept } satisfies RowData)}
            WHERE task = ${r.row.task} AND epoch = ${r.row.epoch} AND row = 'entry'
              AND list_site = ${r.row.list_site} AND list_id = ${r.row.list_id} AND entry = ${r.row.entry}`;
            const again = (yield* sql<WalkedDb>`SELECT * FROM tasks_walked
            WHERE task = ${r.row.task} AND epoch = ${r.row.epoch} AND row = 'entry'
              AND list_site = ${r.row.list_site} AND list_id = ${r.row.list_id}
              AND entry = ${r.row.entry}`)[0]!;
            // Screened now, ahead of the rows past it: it already counted,
            // unless an answer lowered the budget below it since, which
            // leaves it to wait like the rows past it.  The date it learned
            // joins the run toward the date bound.  A paused walk leaves it to
            // `settle` on Resume, unless an answer kept it while its probe ran:
            // the answer decided it, so it is decided now, its task held back
            // by the pause it copies.
            if (!c.paused || d.answered === true) {
              const room =
                (yield* passes(c, again)) ||
                (yield* leftOf(c, keyOf(again.list_site, again.list_id))).left > 0;
              if (room)
                yield* screenOne(d.answered === true ? { ...c, paused: false } : c, again, added);
              const l = yield* listByKey(c, keyOf(r.row.list_site, r.row.list_id));
              if (l !== undefined && (l.state === "open" || l.state === "ended")) {
                const walked = extendTrail(c, l, rowDataOf(again));
                stops = walked.stop && l.state === "open";
                yield* setListData(
                  l,
                  { ...listDataOf(l), trail: walked.trail },
                  walked.stop ? "bounded" : undefined,
                );
              }
            }
            yield* settleAll(c, added);
          }),
        // A listing its date ended stops at once, before it asks for a page more.
        (task) => (stops ? deps.advance(task) : deps.advanceLanded(task)),
      );
      return { _tag: "advanced" } as const;
    });

  // The list's own entry while the add hasn't decided it, with the offer
  // its task takes (ARCHITECTURE.md, Lists, "A list's task screens its
  // entries"): a list whose item has parts of its own keeps them once per
  // add, unless a binding kind leaves none (`wrong_kind`, which the first
  // probe's end notes), or its own list asks, whose answer keeps them
  // (`answered`).
  const ownToKeep = (c: WalkContext, answered = false) =>
    Effect.gen(function* () {
      const probed = c.own;
      const header = probed?.offer.list;
      if (probed === undefined || header === undefined || probed.offer.parts.length === 0) return;
      if (c.plan.wrongKind !== undefined) return;
      if (!answered && (yield* askingList(c)) !== undefined) return;
      const self = yield* library.selfEntry(probed.item);
      if ((yield* decisionDb(c.add, self)) !== undefined) return;
      return { probed, header, self };
    });
  const keepOwn = (c: WalkContext, added: Array<Added>, answered = false) =>
    Effect.gen(function* () {
      const own = yield* ownToKeep(c, answered);
      if (own === undefined) return;
      const { probed, header, self } = own;
      const list = probed.item;
      const row: WalkedDb = {
        task: c.task,
        add_key: c.add,
        epoch: c.epoch,
        row: "entry",
        list_site: list.site,
        list_id: list.id,
        entry: self,
        seq: 0,
        position: 0,
        state: "unscreened",
        data: "{}",
      };
      // It has no row that could wait for its task (`makeKept`).
      const made: Array<Added> = [];
      yield* decide(
        c,
        row,
        { link: header.link, row: { leadsTo: list, isList: false, position: 0 } },
        {
          _tag: "kept",
          probe: { _tag: "offer", probed: { ...probed, offer: itemOffer(probed.offer) } },
        },
        made,
      );
      added.push(...made);
    });

  // The list task's first probe ended with its list's offer, `c.own`, in
  // the caller's transaction: its own row is the walk's (made here when the
  // listing showed no row), listed to its end unless `enough` stopped it,
  // and its own parts kept (`keepOwn`).
  const onListOffer = (c: WalkContext, added: Array<Added>) =>
    Effect.gen(function* () {
      const probed = c.own;
      const header = probed?.offer.list;
      if (probed === undefined || header === undefined) return;
      const list = probed.item;
      if ((yield* listRowOf(c.task, c.epoch, "")) === undefined) {
        const facts = factsOf(header);
        yield* library.noteList(list, facts, yield* now);
        yield* sql`
          INSERT OR IGNORE INTO tasks_walked (task, add_key, epoch, row, list_site, list_id, entry, seq, position, state, data)
          VALUES (${c.task}, ${c.add}, ${c.epoch}, 'list', ${list.site}, ${list.id}, '',
            ${yield* nextSeq(c.task, c.epoch)}, 0, 'open',
            ${JSON.stringify({ link: header.link, header: facts, answered: "more" } satisfies ListData)})`;
      }
      yield* listingEnded((yield* listRowOf(c.task, c.epoch, ""))!);
      if (probed.offer.parts.length > 0 && c.plan.wrongKind !== undefined)
        yield* deps.notice(c.task, c.epoch, "wrong_kind", wrongKindParams(c.plan.wrongKind));
      yield* settleAll(c, added);
    });

  // Every list the task's walk listed, in this epoch's rows or by an entry
  // it decided, counts its open days (`fixDays`), each list once.
  const countDays = (task: string, epoch?: number) =>
    Effect.gen(function* () {
      const lists = new Map<string, ItemKey>();
      if (epoch !== undefined)
        for (const l of yield* listRowsOf(task, epoch))
          lists.set(`${l.list_site}\u0000${l.list_id}`, keyOf(l.list_site, l.list_id));
      for (const d of yield* sql<{ list_site: string; list_id: string }>`
        SELECT DISTINCT list_site, list_id FROM tasks_decisions WHERE walk_task = ${task}`)
        lists.set(`${d.list_site}\u0000${d.list_id}`, keyOf(d.list_site, d.list_id));
      for (const l of lists.values()) yield* library.fixDays(l);
    });

  // The days the look-ups of the walk's newest-first lists have now passed
  // are counted (`fixPassedDays`), so an entry named by its date number is
  // delivered while the rest of its list is still looked up.  They pass from
  // the list's end under `order: reversed`, once it is listed that far.  A
  // paused walk counts none, since it leaves rows unscreened.
  const passDays = (c: WalkContext) =>
    Effect.gen(function* () {
      if (c.paused) return;
      for (const l of yield* listRowsOf(c.task, c.epoch)) {
        const { header, listing, reach = 0 } = listDataOf(l);
        if (header?.newestFirst !== true || listing === undefined) continue;
        const list = keyOf(l.list_site, l.list_id);
        const toProbe = yield* toProbeOf(c, list);
        if (!reversed(c.plan.choices))
          yield* library.fixPassedDays(list, listing.id, {
            // Library may already hold a page this walk is yet to take.
            before: Math.min(toProbe.first ?? Number.MAX_SAFE_INTEGER, reach + 1),
          });
        else if (listedEnough(l.state as ListState, (yield* leftOf(c, list)).left))
          yield* library.fixPassedDays(list, listing.id, { after: toProbe.last ?? 0 });
      }
    });

  // ---- The Dispatcher's two events for a walk step.

  // A walk step offered: its own list's next page, a nested list's walk,
  // or an entry probe, which probes its entry's item alone.  `ended` when
  // the step is no longer the walk's, as after a pause or a restart.
  // `retriedAt`: when a person last sent the walk again.
  const offer = (
    step: StepRef,
    extra: number,
    tryAt?: Micros,
    retriedAt?: Micros,
  ): Effect.Effect<Started, unknown> =>
    Effect.gen(function* () {
      const c = yield* deps.context(step.task);
      const what = yield* stepOf(step);
      if (c === undefined || c.ended || what === undefined) return { _tag: "ended" } as const;
      const onEnd_ = deps.landing(step, (e: SiteEnded<Probed>) => stepEnded(step, probeEnd(e)));
      const asked = retriedAt === undefined ? {} : { retriedAt };
      // An entry's probe is for the item the row leads to, which may be
      // one inside its link, as a post's video.
      if (what._tag === "entry")
        return yield* deps
          .sites()
          .probe(
            step,
            { link: what.link, item: rowDataOf(what.row).row.leadsTo, ...asked },
            onEnd_,
            extra,
            tryAt,
          );
      const walk = yield* startWalk(step, c);
      const link = step.on === undefined ? c.link : what.link;
      return yield* deps.sites().probe(step, { link, walk, ...asked }, onEnd_, extra, tryAt);
    });
  // A walk step's end: held, readied with its hold; a later page of the
  // task's own list that failed fails the task; otherwise the walk is
  // written and the list task brought in line.
  const stepEnded = (step: StepRef, e: Ended<Probed>) =>
    Effect.gen(function* () {
      const r = yield* onEnd(step, e);
      if (r._tag === "held") return yield* deps.readyHeld(step, r.hold);
      if (r._tag === "failed") return yield* deps.fail(step.task, r.failure);
    });

  // The walk a task's first probe lists the link's list with, or none when
  // it takes the item alone: a link naming both under item, or the task for
  // a list's own parts.
  const firstWalk = (step: StepRef, c: WalkContext, names: "item" | "list" | "both") =>
    Effect.gen(function* () {
      if (leadsToOwnList(yield* decisionOfTask(c.task))) return undefined;
      if (!walksFirst(c.plan.choices, names)) return undefined;
      // The site takes a moment to answer, in which the look goes on.
      if (names === "list" && deps.oldFiles !== undefined) yield* deps.oldFiles.look;
      return yield* startWalk(step, c);
    });

  // ---- The list's question: what it shows, and its answer.

  // The question the walk holds now, or none: pending while the asking
  // list lists its page, or before the task's first probe found its list.
  const question = (c: WalkContext): Effect.Effect<ListQuestion | undefined, unknown> =>
    Effect.gen(function* () {
      if (c.ended) return undefined;
      const asks = c.asks.keys.size > 0 || c.asks.which || c.asks.howMany;
      if ((yield* listRowsOf(c.task, c.epoch)).length === 0)
        return asks
          ? {
              pending: true,
              via: "",
              shown: [],
              had: 0,
              dated: false,
              more: true,
              listing: false,
              looks: noLooks,
              looked: 0,
              stable: false,
              reach: 0,
            }
          : undefined;
      const l = (yield* pageList(c)) ?? (yield* askingList(c));
      if (l === undefined) return undefined;
      const list = keyOf(l.list_site, l.list_id);
      const data = listDataOf(l);
      const page = yield* pageEntriesOf(c);
      const shown = page.map((p) => {
        const { leadsTo: _leadsTo, had: _had, out: _out, why: _why, ...e } = p;
        return e;
      });
      // As its rows were last judged (`judgeShown`).
      const had = page.filter((e) => e.had).length;
      const dated = shown.length > 0 && (yield* library.allDated(shown.map((e) => e.id)));
      const unscreened = yield* countRows(c.task, c.epoch, list, ["unscreened"]);
      const entries = yield* entriesAsked(c, list);
      const preselected =
        entries === undefined
          ? undefined
          : yield* preselection(
              c,
              list,
              page.map((e) => ({ ...e, entry: e.id })),
            );
      const preselectsRest = preselected?.rest;
      const preselectsRestUpTo = preselected?.upTo;
      // Pending while the first page lists, or while rows it would show
      // wait, as they do while the task is paused; a `list` intent's
      // listing past it leaves the question answerable.
      const left = (yield* leftOf(c, list)).left > 0;
      const room = (shown.length < c.loadLimit || data.header?.changes === true) && left;
      const lists = yield* listsOn(c, l);
      const pending =
        data.look === undefined && (lists || (unscreened > 0 && room && !halted(data)));
      const more =
        data.bound === undefined && (unscreened > 0 || (l.state === "open" && data.toEnd !== true));
      const listing = !pending && lists && !c.pausedAsking;
      const reach = Math.max(data.reach ?? 0, ...shown.map((e) => e.position));
      // The site's count; else, for a list listed to its end that no site
      // counts, such as a channel's tab, the rows its listing read, the page
      // and those past it, when they hold every position listed.  A listing
      // a date bound stopped is not its end, nor one a position filter cut.
      const total =
        data.header?.total ??
        (!pending &&
        data.toEnd === true &&
        data.bound === undefined &&
        !(data.filters ?? []).some((f) => f.field === "position") &&
        shown.length > 0 &&
        shown.length + unscreened === reach
          ? reach
          : undefined);
      const budget =
        entries?._tag === "which"
          ? preselecting(c, ownKindOf(c, list.site, data))
          : budgetIn(c, { kind: ownKindOf(c, list.site, data), whole: false });
      const unfit =
        entries?._tag === "which" && profileKind(c.plan.kind.layer)
          ? page.filter(
              (e) =>
                !e.isList &&
                e.why?.code === "wrong_kind" &&
                ((e.why.params?.["has"] ?? []) as ReadonlyArray<string>).length > 0,
            )
          : [];
      const kindless =
        unfit.length === 0
          ? undefined
          : {
              kind: String(c.plan.kind.value),
              lacks: ((lacked) =>
                lacked.size === 1 ? [...lacked][0]! : String(c.plan.kind.value))(
                new Set(unfit.map((e) => String(e.why!.params?.["kind"]))),
              ),
              has: [
                ...new Set(unfit.flatMap((e) => (e.why!.params?.["has"] ?? []) as Array<string>)),
              ],
              ids: unfit.map((e) => e.id),
            };
      const atMost =
        pending && total !== undefined && shown.length > 0 && shown.every((e) => !e.isList)
          ? budget === "all"
            ? total
            : Math.min(total, budget)
          : undefined;
      const look = data.look ?? {};
      // The page's last position: a listing may have read past it.
      const end = Math.max(0, ...shown.map((e) => e.position));
      const looks: Looks =
        pending || entries?._tag !== "which"
          ? noLooks
          : {
              // A page past what is shown, and past what a List more not
              // stopped already asks for, so a second one asks for more
              // than the first.
              ...(more && left && !listingAll(data)
                ? {
                    more: Math.max(end, look.stop === true ? 0 : (look.to ?? 0)) + c.loadLimit,
                  }
                : {}),
              all: more && left && (look.all !== true || look.stop === true),
              // A list that changes at each listing is listed whole at once.
              stop: listing && data.header?.changes !== true,
              ...(data.failed === undefined
                ? {}
                : { again: look.all === true ? "all" : { to: look.to ?? end + c.loadLimit } }),
            };
      return {
        pending,
        via: l.entry,
        list,
        ...(data.header === undefined ? {} : { header: data.header }),
        ...(data.tab === undefined ? {} : { tab: data.tab as Tab }),
        shown,
        had,
        dated,
        ...(total === undefined ? {} : { total }),
        ...(atMost === undefined ? {} : { atMost }),
        more,
        listing,
        looks,
        looked: data.looked ?? 0,
        ...(data.failed === undefined ? {} : { failed: data.failed }),
        ...(entries === undefined ? {} : { entries }),
        ...(kindless === undefined ? {} : { kindless }),
        ...(preselectsRest === undefined ? {} : { preselectsRest }),
        ...(preselectsRestUpTo === undefined ? {} : { preselectsRestUpTo }),
        stable:
          data.header !== undefined && !data.header.newestFirst && data.header.changes !== true,
        // A walk listed before `reach` was kept reaches at least its page.
        reach,
      };
    });
  // What the list's entries prompt asks, if this list asks one.
  const entriesAsked = (c: WalkContext, list: ItemKey, near?: Near) =>
    Effect.gen(function* () {
      if (!c.asks.which && !c.asks.howMany) return undefined;
      if ((yield* keepOnlyOf(c.add)) !== undefined) return undefined;
      const at = near === undefined ? yield* answeredNear(c, list) : near.get(nearKey(list));
      if (at !== undefined) return undefined;
      return c.asks.which
        ? ({ _tag: "which" } as const)
        : ({
            _tag: "howMany",
            preselected: budgetIn(c, {
              kind: yield* kindOf(c, list),
              whole: false,
            }),
          } as const);
    });
  // Whether the list's question asks which of its entries.
  const asksWhich = (c: WalkContext, l: WalkedDb) =>
    Effect.map(entriesAsked(c, keyOf(l.list_site, l.list_id)), (e) => e?._tag === "which");
  // One shown row as the page shows it: what its probe or listing told of
  // it, and the library's state of its item as last judged (`lib`).
  // `e`: the library's row of its entry.
  const shownOf = (r: WalkedDb, e: EntryRow | undefined) => {
    const d = rowDataOf(r);
    const kept = keptProbed(d);
    // A title in the person's language stays once the look-up brings the
    // item's own, so none changes while they choose.
    const translated = d.row.englishTitle === undefined ? undefined : d.row.title;
    const title = translated ?? kept?.catalog.title ?? d.row.title ?? e?.title;
    const catalog = kept?.catalog ?? e?.catalog;
    const duration = kept?.duration ?? d.row.duration;
    const live = kept === undefined ? d.row.live : kept.live;
    const result = d.lib?.state;
    const had = d.lib?.had === true;
    return {
      id: r.entry,
      position: r.position,
      leadsTo: d.row.leadsTo,
      isList: d.row.isList,
      numbers: e?.numbers ?? {},
      ...(title === undefined ? {} : { title }),
      ...(catalog === undefined || Object.keys(catalog).length === 0 ? {} : { catalog }),
      ...(duration === undefined ? {} : { duration }),
      ...(live === undefined ? {} : { live }),
      ...(result === undefined ? {} : { result }),
      had,
      ...(had && d.lib?.by !== undefined ? { hadBy: d.lib.by } : {}),
      probing: d.probe === true,
      ...(d.out === undefined ? {} : { out: d.out }),
      ...unsaidOf(d),
    } satisfies Omit<ShownEntry, "preselected">;
  };

  // `pickOutcome` over the question `q`, with the ids the answer names to
  // download again that the page doesn't show and Library recorded as
  // lists when an earlier listing gave them their ids.
  const pickOutcomeOf = (q: ListQuestion, pick: ListPick) =>
    Effect.gen(function* () {
      const shown = new Set(q.shown.map((e) => e.id));
      const lists = new Set<string>();
      for (const e of pick.again ?? [])
        if (typeof e === "string" && !shown.has(e) && (yield* library.entry(e))?.isList === true)
          lists.add(e);
      return pickOutcome({ ...q, lists }, pick);
    });
  type Taken = Extract<ReturnType<typeof pickOutcome>, { readonly _tag: "taken" }>;
  // The walk as an entry's profile has it, none being the download's own.
  type Under = (profile: string | undefined) => Effect.Effect<WalkContext, unknown>;
  // Where the preselection `pick` edits (`o`, its outcome) puts the rows of
  // the page of the list `l` (`placesOver`), each judged as `under` has its profile.
  const placesBy = (
    c: WalkContext,
    l: WalkedDb,
    rows: ReadonlyArray<WalkedDb>,
    pick: ListPick,
    o: Taken,
    under: Under,
  ) =>
    Effect.gen(function* () {
      const list = keyOf(l.list_site, l.list_id);
      const page = { data: yield* listDataByKey(c, list) };
      const overlap = yield* overlapsOf(c);
      // Each profile's walk, read once.
      const unders = new Map<string | undefined, WalkContext>();
      const judged = [];
      for (const r of rows) {
        const d = rowDataOf(r);
        const profile = o.profiles.has(r.entry) ? o.profiles.get(r.entry) : pick.profile;
        const at = unders.get(profile) ?? (yield* under(profile));
        unders.set(profile, at);
        const s = d.row.isList ? undefined : yield* judge(at, r, d, page);
        const out = s === undefined ? d.out : s._tag === "turned_away" ? s.reason : undefined;
        judged.push({
          entry: r.entry,
          out: out !== undefined,
          pasted: overlap(d.row) !== undefined,
          isList: d.row.isList,
        });
      }
      return placesOver(
        preselecting(c, yield* kindOf(c, list)),
        yield* keptOf(c.add, list),
        judged,
        o,
        (yield* matched(c, list, judged))?.entry,
      );
    });
  // Whether an answer takes one entry of the search `l` (`ListData.one`):
  // it names one, or its preselection, as the answer edits it, comes to one.
  // Undefined for any other list, and for an answer that names no entries,
  // whose how many says.
  const answersOne = (
    c: WalkContext,
    l: WalkedDb,
    asked: EntriesAsked | undefined,
    rows: ReadonlyArray<WalkedDb>,
    pick: ListPick,
    o: Taken,
    under: Under,
  ) =>
    Effect.gen(function* () {
      const kind = ownKindOf(c, l.list_site, listDataOf(l));
      if (!landsAlone(kind) || asked?._tag !== "which" || pick.keep === "none") return undefined;
      const later = o.later.kept.size;
      if (editedOf(pick.keep) === undefined)
        return !isAllBut(pick.keep) && o.kept.size + later === 1;
      const budget = preselecting(c, kind);
      if (budget === "all") return false;
      if (o.but.size + o.also.size + o.again.size + later === 0) return budget === 1;
      // Its places, were it one: what a language leaves out would only take
      // more to fill them.
      const p = yield* placesBy(c, l, rows, pick, o, (profile) =>
        Effect.map(under(profile), (at) => ({ ...at, alone: true })),
      );
      return budget + p.shift + later === 1;
    });
  // Answers the walk's question, in the caller's transaction whatever the
  // task's want, as the module's comment says: decides the asking list's page,
  // writes its budget row, or for a how-many answer (`setsHowMany`, whose
  // count Tasks wrote with its choices) drops the walk's open rows, adds
  // the task for the list's own parts with its first answer and brings the
  // walk in line.  Answers the tasks it added, which the caller readies
  // (`answered`), and the entry probes it made needless, which the caller
  // stops, both once that transaction committed; and, where it kept more
  // than it made tasks for, how many entries it took (`taken`).  Tasks calls it once
  // the answer's choices are written and its round closed, and refuses
  // first what `pickRefusal` refuses.  `asked`: what the question asked of
  // the entries when the answer was read, which the answer answers even
  // where its own choices unset that ask or set another.
  const answer = (
    task: string,
    pick: ListPick,
    setsHowMany: boolean,
    asked: EntriesAsked | undefined,
  ) =>
    Effect.gen(function* () {
      const added: Array<Added> = [];
      const stop: Array<StepRef> = [];
      const out: {
        readonly added: typeof added;
        readonly stop: typeof stop;
        taken?: number;
      } = { added, stop };
      const read = yield* deps.context(task);
      if (read === undefined || read.ended) return out;
      const c: WalkContext = { ...read, paused: false, pausedAsking: false };
      // The list whose page is shown, which may ask nothing more once the
      // answer's choices are written: the one the question shows.
      const l = (yield* pageList(c)) ?? (yield* askingList(c));
      if (l === undefined) return out;
      const list = keyOf(l.list_site, l.list_id);
      const had = yield* keptOf(c.add, list);
      const rows = yield* listedRowsOf(c);
      const which = asked?._tag === "which";
      const page = yield* question(c);
      const o = page === undefined ? undefined : yield* pickOutcomeOf(page, pick);
      // Tasks refused it before writing anything.
      if (o === undefined || o._tag === "refused") return out;
      const { again, profiles, also } = o;
      const edited = editedOf(pick.keep) !== undefined;
      const under = (profile: string | undefined) =>
        profile === undefined ? Effect.succeed(c) : underProfile(c, profile);
      // Written first: every row it decides is judged by it.
      const takesOne = yield* answersOne(c, l, asked, rows, pick, o, under);
      const { one: _one, ...standing } = listDataOf(l);
      if (takesOne !== undefined) yield* setListData(l, { ...standing, one: takesOne });
      else if (setsHowMany) yield* setListData(l, standing);
      // Whoever names what to keep has looked.
      if (c.match !== undefined && pick.keep !== undefined)
        yield* deps.doubted(c.task, c.epoch, undefined);
      // Named by no answer, an entry another link of the paste downloads
      // isn't kept (`overlapsOf`).
      const overlap = yield* overlapsOf(c);
      const pastedAs = new Map<string, number>();
      if (edited)
        for (const r of rows) {
          const i = overlap(rowDataOf(r).row);
          if (i !== undefined && !again.has(r.entry) && !also.has(r.entry))
            pastedAs.set(r.entry, i);
        }
      let keep: ReadonlySet<string> = new Set([...o.kept].filter((e) => !pastedAs.has(e)));
      const probeOf = (entry: string): StepRef => ({
        task: c.task,
        epoch: c.epoch,
        kind: "probe",
        on: entry,
      });
      // The preselection, edited or not, keeps as `placesOver` reads the
      // page, each entry judged under its own profile and the choices the
      // answer leaves.  The rest of the page waits undecided, as rows
      // past any budget do.
      let beyond: ReadonlySet<string> = new Set<string>();
      let outside: ReadonlySet<string> = new Set<string>();
      let shift = 0;
      if (which && edited) {
        const p = yield* placesBy(c, l, rows, pick, o, under);
        keep = p.kept;
        beyond = p.beyond;
        outside = p.outside;
        shift = p.shift;
      }
      for (const r of rows) {
        const { probe, out: _out, ...rest } = rowDataOf(r);
        const profile = profiles.has(r.entry) ? profiles.get(r.entry) : pick.profile;
        const d: RowData = {
          ...rest,
          ...(profile === undefined ? {} : { profile }),
          ...(again.has(r.entry) ? { again: true as const } : {}),
          ...(outside.has(r.entry) ? { outside: true as const } : {}),
        };
        if (beyond.has(r.entry)) {
          if (probe === true) stop.push(probeOf(r.entry));
          yield* setRow(r, "unscreened", d);
          continue;
        }
        // One it doesn't keep is turned away by a filter that leaves it
        // out under the choices the answer leaves, else not picked.
        if (!keep.has(r.entry)) {
          if (probe === true) stop.push(probeOf(r.entry));
          const under = profile === undefined ? c : yield* underProfile(c, profile);
          const s = d.row.isList ? undefined : yield* judge(under, r, d);
          const i = pastedAs.get(r.entry);
          yield* decide(
            under,
            r,
            d,
            s?._tag === "turned_away"
              ? s
              : {
                  _tag: "turned_away",
                  reason:
                    i === undefined
                      ? { code: "not_picked", params: {} }
                      : { code: "pasted_as", params: { input: i } },
                  about: "entry",
                },
            added,
          );
          continue;
        }
        // A pick is kept whatever the budget: decided now, or, while its
        // probe runs, when that ends.  Without a pick the page is screened
        // as any rows are, within the budget.
        const kept: RowData = which ? { ...d, picked: true } : d;
        if (probe === true) {
          yield* setRow(r, "probing", { ...kept, answered: true });
          continue;
        }
        yield* setRow(r, "unscreened", kept);
        if (which) yield* screenOne(c, (yield* rowOf(r))!, added);
      }
      // The list's rows past the page, which the walk screens as it goes on,
      // read the profile the answer gave all of its entries too.
      if (pick.profile !== undefined) {
        const onPage = new Set(rows.map((r) => r.entry));
        for (const r of yield* entryRowsOf(c.task, c.epoch, list))
          if (!onPage.has(r.entry))
            yield* setRow(r, r.state as RowState, { ...rowDataOf(r), profile: pick.profile });
      }
      const b = answeredBudget(c, yield* kindOf(c, list), asked, pick, o.budget, shift);
      if (b !== undefined) yield* setBudget(c.add, list, b, boundsBelow(c, b));
      // A how-many answer's count is every list's how many: the walk's
      // rows that held another, open ones, go, a closed list staying
      // closed.
      if (setsHowMany)
        yield* sql`DELETE FROM tasks_budgets WHERE add_key = ${c.add} AND closed = 0
            AND (list_site, list_id) IN (SELECT list_site, list_id FROM tasks_walked
              WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'list')`;
      // The ids it names that the page doesn't show: a row the list holds
      // past the page takes what it gives now in place of what an earlier
      // answer marked on it, any other row once listed; an entry the add
      // decided stays decided.
      const later = o.later;
      const stash: { [entry: string]: NonNullable<ListData["picks"]>[string] } = {};
      const held = new Map(
        (yield* entryRowsOf(c.task, c.epoch, list)).map((r) => [r.entry, r] as const),
      );
      for (const e of new Set([
        ...later.kept,
        ...later.left,
        ...later.again,
        ...later.profiles.keys(),
      ])) {
        if ((yield* decisionDb(c.add, e)) !== undefined) continue;
        const profile = later.profiles.get(e);
        const mark = {
          ...(later.kept.has(e) ? { picked: true as const, unshown: true as const } : {}),
          ...(later.left.has(e) ? { left: true as const, unshown: true as const } : {}),
          ...(later.again.has(e) ? { again: true as const } : {}),
          ...(profile === undefined ? {} : { profile }),
        };
        const r = held.get(e);
        if (r === undefined) stash[e] = mark;
        else {
          // Its listing and profile only: what an earlier answer marked
          // on it goes, `outside` included, whose place the budget this
          // answer wrote no longer holds.
          const d = rowDataOf(r);
          yield* setRow(r, r.state as RowState, {
            link: d.link,
            row: d.row,
            ...(d.probed === undefined ? {} : { probed: d.probed }),
            ...(d.outcome === undefined ? {} : { outcome: d.outcome }),
            ...(d.atSite === undefined ? {} : { atSite: d.atSite }),
            ...(d.profile === undefined ? {} : { profile: d.profile }),
            ...mark,
          });
        }
      }
      // Its listing's look is over with its question.
      const decided = (yield* listRowOf(c.task, c.epoch, l.entry))!;
      const {
        look: _look,
        failed: _failed,
        keepsPasted: _keepsPasted,
        ...rest
      } = listDataOf(decided);
      // Its entries listed later, under an answer that keeps them, read the
      // profile it gave all of them.
      yield* setListData(decided, {
        ...rest,
        ...(pick.profile === undefined ? {} : { profile: pick.profile }),
        ...(Object.keys(stash).length === 0 ? {} : { picks: { ...rest.picks, ...stash } }),
        ...(isAllBut(pick.keep) ? { keepsPasted: true as const } : {}),
      });
      // The walk's answer keeps the task's own parts, whichever list it
      // is about: one that passed straight through asks in its place.
      yield* keepOwn(c, added, true);
      // Only the page's list is decided whatever the want; the walk's
      // other lists follow it as the task's want lets them.
      yield* settle(c, (yield* listRowOf(c.task, c.epoch, l.entry))!, added);
      if (yield* anyRows(c.task, c.epoch, list, ["kept"])) {
        const { kept, pending } = yield* leftOf(c, list);
        out.taken = kept - had + pending;
      }
      return out;
    });
  // Writes the add's row for a list: its question over, its budget, and
  // whether the answer bounds the lists below it (`boundsBelow`).
  const setBudget = (
    add: string,
    list: ItemKey,
    b: { readonly budget: number | null; readonly closed: boolean },
    bounds: boolean,
  ) =>
    sql`INSERT INTO tasks_budgets (add_key, list_site, list_id, budget, closed, asked,
        bounds_below)
      VALUES (${add}, ${list.site}, ${list.id}, ${b.budget}, ${b.closed ? 1 : 0}, 1,
        ${bounds ? 1 : 0})
      ON CONFLICT (add_key, list_site, list_id) DO UPDATE SET budget = excluded.budget,
        closed = excluded.closed, asked = 1, bounds_below = excluded.bounds_below`;
  // Moves the add's open budget for a list by `by`, for an entry an answer
  // named without showing it (`screenOne`); no limit stays none.
  const moveBudget = (add: string, list: ItemKey, by: number) =>
    sql`UPDATE tasks_budgets SET budget = budget + ${by}
      WHERE add_key = ${add} AND list_site = ${list.site} AND list_id = ${list.id}
        AND budget IS NOT NULL AND closed = 0`;
  // ---- Sizes: how many entries a write that takes a list keeps (`Size`).

  // How many entries a kept list entry takes: the list's total as Library
  // last recorded it, within `budget`, the how many it would take; `budget`
  // alone when no total is recorded. Unknown when the list holds lists of
  // its own, each taking a budget of its own that nothing bounds, or when
  // Library has never listed it, so it may.
  const wholeOf = (list: ItemKey, budget: number | "all") =>
    Effect.gen(function* () {
      const l = yield* library.listOf(list);
      if (l === undefined || l.nested.length > 0) return undefined;
      const total = l.total;
      if (total === undefined) return budget === "all" ? undefined : budget;
      return budget === "all" ? total : Math.min(budget, total);
    });
  // How many of a list's entries past its page (whose rows, `shown`, the
  // caller counts) a write takes, at most `room`: the rows the walk listed
  // and hasn't decided, then the entries not listed yet, none once listed to its
  // end or stopped at a date bound, else by the site's total.  Unknown
  // (`count` absent) where it may take a list, whose entries no one has
  // counted, or entries not listed yet that no total counts and no room
  // bounds; any row of the list ever listed as a list, decided or not, means
  // one not listed yet may be one too.  Counted in one query, never by
  // reading the rows.  `skipped`: how many of the rows it takes, in listing
  // order, Library has (`hadBeyond`), 0 without `judging`; none for the
  // entries not listed yet, which no one has judged.
  const beyond = (
    c: WalkContext,
    l: WalkedDb,
    room: number,
    judging?: Judging,
  ): Effect.Effect<{ count?: number; known: boolean; skipped: number }, unknown> =>
    Effect.gen(function* () {
      if (room <= 0) return { count: 0, known: true, skipped: 0 };
      const [n] = yield* sql<{ listed: number; lists: number; anyList: number }>`
        SELECT
          COALESCE(SUM(CASE WHEN state IN ('unscreened', 'probing', 'waiting')
            THEN 1 ELSE 0 END), 0) AS listed,
          COALESCE(MAX(CASE WHEN state IN ('unscreened', 'probing', 'waiting')
            AND json_extract(data, '$.row.isList') = 1 THEN 1 ELSE 0 END), 0) AS lists,
          COALESCE(MAX(json_extract(data, '$.row.isList') = 1), 0)
            OR EXISTS (SELECT 1 FROM tasks_decisions WHERE add_key = ${c.add}
              AND list_site = ${l.list_site} AND list_id = ${l.list_id} AND is_list = 1)
            AS anyList
        FROM tasks_walked WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
          AND list_site = ${l.list_site} AND list_id = ${l.list_id}`;
      const data = listDataOf(l);
      const ended =
        data.toEnd === true || data.bound !== undefined || ["ended", "bounded"].includes(l.state);
      const total = data.header?.total;
      const unlisted = ended
        ? 0
        : total === undefined
          ? Number.POSITIVE_INFINITY
          : Math.max(0, total - (data.reach ?? 0));
      const take = Math.min(room, n!.listed + unlisted);
      if (take === 0) return { count: 0, known: true, skipped: 0 };
      const past = take > n!.listed;
      if (n!.lists === 1 || (past && n!.anyList === 1) || take === Number.POSITIVE_INFINITY)
        return { known: false, skipped: 0 };
      return {
        count: take,
        known: !past,
        skipped:
          judging === undefined ? 0 : yield* hadBeyond(c, l, Math.min(take, n!.listed), judging),
      };
    });
  // How Library judges the rows past a page: the profile an answer gives all
  // of them (`profile`), else the one each row has, and `maker` reads its
  // entry maker.
  type Judging = {
    readonly profile?: string;
    readonly maker: (profile: string | undefined) => Effect.Effect<EntryMaker, unknown>;
  };
  // How many of the first `upTo` item rows the walk listed and left undecided
  // past the page Library has, as their tasks' `begin` would judge them
  // (`libOf`): rows no page showed carry no `lib` mark.  A verdict only
  // shows, so Library failing to judge counts the row as a download.
  const hadBeyond = (c: WalkContext, l: WalkedDb, upTo: number, judging: Judging) =>
    Effect.gen(function* () {
      const rows = yield* sql<ShownAt & Pick<WalkedDb, "data">>`
        SELECT task, epoch, list_site, list_id, entry, data FROM tasks_walked
        WHERE task = ${c.task} AND epoch = ${c.epoch} AND row = 'entry'
          AND list_site = ${l.list_site} AND list_id = ${l.list_id}
          AND state IN ('unscreened', 'probing', 'waiting') ORDER BY seq LIMIT ${upTo}`;
      const makers = new Map<string | undefined, EntryMaker>();
      const alone = yield* takenAlone(c, keyOf(l.list_site, l.list_id), listDataOf(l));
      let had = 0;
      for (const r of rows) {
        const d = rowDataOf(r);
        if (d.row.isList) continue;
        const profile = judging.profile !== undefined ? judging.profile : d.profile;
        let m = makers.get(profile);
        if (m === undefined) {
          m = yield* judging.maker(profile);
          makers.set(profile, m);
        }
        const lib = yield* libOf(m, r, d, alone).pipe(
          Effect.catch(() => Effect.succeed({ state: "none", had: false } as Lib)),
        );
        if (lib.had) had += 1;
      }
      return had;
    });
  // The size of an answer to the walk's question (`q`, as `question` read
  // it), as `answer` would take it: the page's rows it keeps, in listing
  // order, within the list's budget once answered, a row the answer gives a
  // profile of its own judged under that profile (`underProfile`), as
  // `answer` screens it, and any other by what its page last showed; a row
  // turned away aside, each kept list as a list below an answer is taken;
  // then, unless it closes the list, the rest of the list that budget
  // takes.  `draft`, for an answer not yet written, whose choices neither
  // the walk nor its entries read yet: `choices`, those it sets beside
  // `pick`, as the walk resolves them; `maker`, what an entry it gives a
  // profile would make, that profile read without them as once written.
  // `first`: what it takes is exactly the list's first entries, that many;
  // absent too where only the walk's going on can tell, as past the page.
  const answerSize = (
    c: WalkContext,
    q: ListQuestion,
    pick: ListPick,
    draft?: AnswerDraft,
  ): Effect.Effect<AnswerSize, unknown> => answerCount(c, q, pick, draft, false);
  // The same count, and what the answer keeps under each profile it gives
  // entries (the contract's `Planned.screened`): each group's share
  // of it, and each shown entry it gives a profile judged under it, kept or
  // not, with its had mark there.  An entry it keeps that the page doesn't
  // show counts one, in the group of the profile it gives it, which no
  // longer knows its count, since the walk may never list that entry and
  // its filters judge it only then; one it leaves out leaves its count
  // unknown too.  A profile in `draft.gone` counts and judges nothing.  No
  // `screened` for an answer refused.
  const answerScreened = (c: WalkContext, q: ListQuestion, pick: ListPick, draft?: AnswerDraft) =>
    answerCount(c, q, pick, draft, true);
  const answerCount = (
    c: WalkContext,
    q: ListQuestion,
    pick: ListPick,
    draft: AnswerDraft | undefined,
    screening: boolean,
  ): Effect.Effect<AnswerSize & { readonly screened?: Screened }, unknown> =>
    Effect.gen(function* () {
      const taken = pick;
      const o = yield* pickOutcomeOf(q, taken);
      if (o._tag === "refused") return { size: sized(0, true) };
      if (pick.keep === "none" && !screening) return { size: sized(0, true) };
      const l = q.list === undefined ? undefined : yield* listRowOf(c.task, c.epoch, q.via);
      if (q.list === undefined || l === undefined) return { size: sized(undefined, false) };
      // The walk as the answer leaves it: its choices written, and a
      // how-many answer sets how many and drops the walk's open rows
      // (`answer`).
      const set: WalkContext = {
        ...c,
        plan: {
          ...c.plan,
          choices: Object.fromEntries(
            Object.entries({ ...c.plan.choices, ...draft?.choices }).flatMap(([k, v]) =>
              v === undefined ? [] : [[k, v] as const],
            ),
          ),
        },
      };
      const makerOf = draft?.maker ?? ((p?: string) => deps.entryMaker(c.task, p));
      const howMany = answeredHowMany(q.entries, taken);
      const counting = howMany === undefined ? set : withHowMany(set, howMany);
      const page = yield* listedRowsOf(c);
      const gone = draft?.gone ?? new Set<string>();
      const takesOne = yield* answersOne(counting, l, q.entries, page, taken, o, (profile) =>
        profile === undefined || gone.has(profile)
          ? Effect.succeed(counting)
          : Effect.map(makerOf(profile), (m) => underMaker(counting, m)),
      );
      const kind = ownKindOf(c, l.list_site, listDataOf(l));
      // A how-many answer lets go of what an earlier one took (`answer`).
      const standsAlone =
        takesOne ??
        (howMany !== undefined && landsAlone(kind)
          ? budgetIn(counting, { kind }) === 1
          : undefined);
      const after: WalkContext =
        standsAlone === undefined ? counting : { ...counting, alone: standsAlone };
      const b = answeredBudget(after, kind, q.entries, taken, o.budget);
      const budget =
        b === undefined
          ? yield* (howMany === undefined ? budgetFor : planned)(after, q.list)
          : (b.budget ?? Number.POSITIVE_INFINITY);
      const already = yield* keptOf(c.add, q.list);
      // Where the draft gives entries profiles, which shown entries its
      // preselection (no pick) keeps: each in listing order that its own
      // profile, the one for all of them or the download's, doesn't leave
      // out takes a place of the
      // how many the draft's choices resolve to.  Without profiles the
      // listed records say it.
      // Whether the draft's choices leave the walk other than as written:
      // then every shown entry is judged under them, not by the verdict
      // its page stored.
      const differs = Object.entries(draft?.choices ?? {}).some(
        ([k, v]) => JSON.stringify(c.plan.choices[k]?.value) !== JSON.stringify(v?.value),
      );
      // So is an item entry under an item filter or the kind its question
      // asks and the page's verdict leaves out (`shownUnder`), which the
      // answer judges by.
      const shown = shownUnder(c).plan.choices;
      const asksItems = itemEntryKeys.some((k) => k in c.plan.choices && !(k in shown));
      // Read once for every row judged afresh, a look-up's whole page among them.
      // And so is every one where the answer takes one entry of the search and
      // its page was judged as taking several, or the other way round.
      const own = { data: listDataOf(l) };
      const alone = yield* takenAlone(after, q.list, own.data);
      const turns =
        after.plan.choices["filter.language"]?.value !== undefined &&
        alone !== (yield* takenAlone(c, q.list, own.data));
      const away = differs || asksItems || turns ? yield* awayOf(after) : undefined;
      const judging =
        away === undefined ? after : yield* withMaker(after, draft?.maker() ?? entryMakerOf(after));
      const givenAll = [
        ...o.profiles.values(),
        ...(taken.profile === undefined ? [] : [taken.profile]),
      ];
      const preBudget =
        screening &&
        (givenAll.length > 0 || differs) &&
        !givenAll.some((p) => p !== null && gone.has(p)) &&
        q.entries?._tag === "which"
          ? preselecting(after, kind)
          : undefined;
      // Each list it keeps as `planned` reads one below the answer once
      // written: the answer's budget row is what makes a list answered.
      const below = plannedAt(
        after,
        b === undefined ? undefined : boundsBelow(c, b) ? "bounded" : "below",
      );
      // Each group's count: the rest first, the entries no row gives a
      // profile, which read the answer's one for all of them or, without it,
      // the download's; then the rows' profiles in the answer's order, a
      // each distinct row's profile being a group of its own.
      const rest = { count: 0 as number | undefined, known: true, skipped: 0 };
      const groups = new Map<
        string,
        { count: number | undefined; known: boolean; skipped: number }
      >();
      for (const p of taken.profiles ?? [])
        if (!groups.has(p.profile)) groups.set(p.profile, { count: 0, known: true, skipped: 0 });
      const entries: Array<Screened["entries"][number]> = [];
      // Each profile's walk and maker, read once.
      const unders = new Map<string, { readonly c: WalkContext; readonly m: EntryMaker }>();
      const overlap = yield* overlapsOf(c);
      const edited = editedOf(taken.keep) !== undefined;
      // Each row as the answer reads it: judged under its profile, and its
      // had mark there, for the rows it keeps and, screening, every row.
      const read: Array<{
        readonly entry: string;
        readonly position: number;
        readonly d: RowData;
        readonly given: string | undefined;
        readonly out: Why | undefined;
        readonly had: boolean;
        readonly pasted: boolean;
      }> = [];
      for (const r of page) {
        const given = o.profiles.get(r.entry);
        const profile = o.profiles.has(r.entry) ? given : taken.profile;
        const d = rowDataOf(r);
        const at = { entry: r.entry, position: r.position };
        const pasted = overlap(d.row) !== undefined;
        const kept = o.kept.has(r.entry);
        let out: Why | undefined = d.out;
        if (
          profile === undefined &&
          (differs || ((asksItems || turns) && !d.row.isList)) &&
          (edited || kept || screening)
        ) {
          const said = yield* saysOf(judging, r, d, own, away);
          out = said.out;
          if (screening && !isDeepStrictEqual([said.out, said.unsaid], [d.out, d.unsaid]))
            entries.push({
              entry: r.entry,
              ...said,
              ...(d.lib?.had === true ? { had: true as const } : {}),
            });
        }
        // Named by no answer, one another link of the paste downloads
        // counts nowhere (`overlapsOf`).
        if (edited && pasted && !o.also.has(r.entry) && !o.again.has(r.entry)) {
          read.push({ ...at, d, given, out, had: false, pasted });
          continue;
        }
        if (profile !== undefined && gone.has(profile)) continue;
        // Library's verdict on the entry's item as it stands, for the entries
        // the answer keeps: the page's own mark, or under the profile it gives.
        let had = d.lib?.had === true;
        if (profile !== undefined && (edited || kept || screening)) {
          let under = unders.get(profile);
          if (under === undefined) {
            const m = yield* makerOf(profile);
            under = { c: underMaker(after, m), m };
            unders.set(profile, under);
          }
          const said = yield* saysOf(under.c, r, d, own);
          out = said.out;
          // A had mark only shows, so Library failing to judge leaves none.
          had =
            out === undefined && !d.row.isList
              ? yield* Effect.map(libOf(under.m, r, d, alone), (x) => x.had).pipe(
                  Effect.catch(() => Effect.succeed(false)),
                )
              : false;
          if (screening) {
            entries.push({
              entry: r.entry,
              ...said,
              ...(had ? { had: true as const } : {}),
            });
          }
        }
        read.push({ ...at, d, given, out, had, pasted });
      }
      const placing = read.map((x) => ({
        entry: x.entry,
        out: x.out !== undefined,
        pasted: x.pasted,
        isList: x.d.row.isList,
      }));
      const only = (yield* matched(after, q.list, placing))?.entry;
      // The rows the answer keeps, within the list's budget once answered,
      // and the room that budget leaves the entries not listed yet: the
      // preselection's places, edited or not (`placesOver`), else in
      // listing order as far as the budget goes.
      const keeps = new Set<string>();
      let room = Math.max(0, budget - already);
      if (edited && q.entries?._tag === "which") {
        const p = placesOver(budget, already, placing, o, only);
        for (const x of read) if (p.kept.has(x.entry) && x.out === undefined) keeps.add(x.entry);
        room = p.upTo ?? (Number.isFinite(budget) ? 0 : Number.POSITIVE_INFINITY);
      } else
        for (const x of read)
          if (o.kept.has(x.entry) && x.out === undefined && room > 0) {
            keeps.add(x.entry);
            room -= 1;
          }
      for (const x of read) {
        if (!keeps.has(x.entry)) continue;
        const g = x.given === undefined ? rest : groups.get(x.given)!;
        if (!x.d.row.isList) {
          g.count = g.count === undefined ? undefined : g.count + 1;
          if (x.had) g.skipped += 1;
        } else {
          g.known = false;
          const w = yield* wholeOf(x.d.row.leadsTo, below);
          g.count = g.count === undefined || w === undefined ? undefined : g.count + w;
        }
      }
      // What it keeps of the entries the page doesn't show, one each, a
      // removed profile's aside.  A profile it gives one it may keep, as
      // everything-but keeps all it doesn't name, no longer knows its count.
      for (const e of o.later.kept) {
        const p = o.later.profiles.get(e);
        if (p !== undefined && gone.has(p)) continue;
        const g = p === undefined ? rest : groups.get(p)!;
        g.count = g.count === undefined ? undefined : g.count + 1;
        g.known = false;
      }
      for (const [e, p] of o.later.profiles)
        if (!o.later.left.has(e) && !gone.has(p)) groups.get(p)!.known = false;
      if (o.later.left.size > 0) rest.known = false;
      // Where the draft gives entries profiles or changes choices, the
      // shown entries its preselection keeps.
      const pre =
        preBudget === undefined ? undefined : placesOver(preBudget, already, placing, {}, only);
      if (b?.closed !== true) {
        const t = yield* beyond(c, l, room, {
          ...(taken.profile === undefined ? {} : { profile: taken.profile }),
          maker: (p) => (p === undefined ? deps.entryMaker(c.task, p) : makerOf(p)),
        });
        rest.known = rest.known && t.known;
        rest.skipped += t.skipped;
        rest.count =
          rest.count === undefined || t.count === undefined ? undefined : rest.count + t.count;
      }
      // A removed profile counts and judges nothing, the one for all of
      // them included.
      const restGone = taken.profile !== undefined && gone.has(taken.profile);
      const counted = [
        ...(restGone ? [] : [rest]),
        ...[...groups].filter(([p]) => !gone.has(p)).map(([, g]) => g),
      ];
      const size = sized(
        counted.every((g) => g.count !== undefined)
          ? counted.reduce((n, g) => n + g.count!, 0)
          : undefined,
        counted.every((g) => g.known),
        counted.reduce((n, g) => n + g.skipped, 0),
      );
      // Every entry counted is a shown one, and none of theirs is past that many.
      const first =
        keeps.size > 0 &&
        size.count === keeps.size &&
        read.every((x) => !keeps.has(x.entry) || x.position <= keeps.size);
      const answered = { size, ...(first ? { first } : {}) };
      if (!screening) return answered;
      return {
        ...answered,
        screened: {
          byProfile: [
            restGone
              ? { known: false, gone: true as const }
              : {
                  ...(rest.count === undefined ? {} : { count: rest.count - rest.skipped }),
                  known: rest.count !== undefined && rest.known,
                },
            ...[...groups].map(([profile, g]) =>
              gone.has(profile)
                ? { profile, known: false, gone: true as const }
                : {
                    profile,
                    ...(g.count === undefined ? {} : { count: g.count - g.skipped }),
                    known: g.count !== undefined && g.known,
                  },
            ),
          ],
          entries,
          ...(pre === undefined ? {} : { preselected: pre.placed }),
          ...(pre === undefined || !pre.rest ? {} : { preselectsRest: true as const }),
          ...(pre?.upTo === undefined ? {} : { preselectsRestUpTo: pre.upTo }),
        },
      };
    });
  // The list Download the rest takes (its entry, or the task's own list):
  // the walk's row for it, and its key, from the entry's item when the walk
  // has no row for it.
  const restTarget = (c: WalkContext, entry?: string) =>
    Effect.gen(function* () {
      const l = yield* listRowOf(c.task, c.epoch, entry ?? "");
      if (l !== undefined) return { l, list: keyOf(l.list_site, l.list_id) };
      const list = entry === undefined ? undefined : (yield* library.entry(entry))?.leadsTo;
      return list === undefined ? undefined : { list };
    });
  // The size of Download the rest: the rows the walk listed and left
  // undecided, and the entries not listed yet, by the site's total; a list
  // the walk has no row for, by the total Library recorded, less what the
  // add kept of it; unknown when neither says.
  const restSize = (c: WalkContext, entry?: string) =>
    Effect.gen(function* () {
      const t = yield* restTarget(c, entry);
      if (t === undefined) return sized(undefined, false);
      if (t.l === undefined) {
        const w = yield* wholeOf(t.list, "all");
        return sized(
          w === undefined ? undefined : Math.max(0, w - (yield* keptOf(c.add, t.list))),
          false,
        );
      }
      const b = yield* beyond(c, t.l, Number.POSITIVE_INFINITY, {
        maker: (p) => deps.entryMaker(c.task, p),
      });
      return sized(b.count, b.known, b.skipped);
    });
  const rowOf = (r: WalkedDb) =>
    Effect.map(
      sql<WalkedDb>`SELECT * FROM tasks_walked WHERE task = ${r.task} AND epoch = ${r.epoch}
        AND row = 'entry' AND list_site = ${r.list_site} AND list_id = ${r.list_id}
        AND entry = ${r.entry}`,
      (x) => x[0],
    );

  // ---- Origin and decisions.

  // The last one read is kept while the data stays the same (db.ts,
  // `sameData`), since what is asked of one task asks for it several times.
  let lastDecision:
    | { readonly data: object; readonly task: string; readonly d: DecisionDb | undefined }
    | undefined;
  const decisionOfTask = (task: string) =>
    Effect.flatMap(sameData, (data) =>
      data !== undefined && lastDecision?.data === data && lastDecision.task === task
        ? Effect.succeed(lastDecision.d)
        : Effect.map(
            sql<DecisionDb>`SELECT * FROM tasks_decisions WHERE task = ${task} ORDER BY at LIMIT 1`,
            ([d]) => {
              if (data !== undefined) lastDecision = { data, task, d };
              return d;
            },
          ),
    );

  // The item an item entry's task is for, which its probe asks for: the
  // one its entry leads to, which may be inside its link, as a post's
  // video; none for a task added directly or a list entry's.
  const itemOfTask = (task: string) =>
    Effect.map(decisionOfTask(task), (d): ItemKey | undefined =>
      d === undefined || d.is_list !== 0 ? undefined : keyOf(d.leads_site, d.leads_id),
    );

  // A task's origin, outermost list first; empty for a task added directly.
  const originOf = (task: string): Effect.Effect<ReadonlyArray<OriginLevel>, unknown> =>
    Effect.gen(function* () {
      const levels: Array<OriginLevel> = [];
      const seen = new Set<string>();
      let d = yield* decisionOfTask(task);
      while (d !== undefined && !seen.has(`${d.add_key}\u0000${d.entry}`)) {
        seen.add(`${d.add_key}\u0000${d.entry}`);
        const e = yield* library.entry(d.entry);
        levels.unshift({
          list: keyOf(d.list_site, d.list_id),
          task: d.walk_task,
          entry: d.entry,
          numbers: e?.numbers ?? {},
        });
        // The list was a nested list of the same walk, reached through the
        // entry that led the walk to it, or the walk's own list.
        d = d.via === "" ? yield* decisionOfTask(d.walk_task) : yield* decisionDb(d.add_key, d.via);
      }
      return levels;
    });

  // These tasks and every task whose origin leads to them, at any depth,
  // tasks added later included, worked out afresh each time from the
  // decisions alone, so a list task removed between them breaks no chain;
  // the ids of tasks removed since are the caller's to leave out.
  const under = (ids: ReadonlyArray<string>) =>
    Effect.map(
      sql<{ id: string }>`WITH RECURSIVE sub(id) AS (
          SELECT value FROM json_each(${JSON.stringify(ids)})
          UNION
          SELECT d.task FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
          WHERE d.task IS NOT NULL)
        SELECT id FROM sub`,
      (rows) => rows.map((r) => r.id),
    );

  // The list each of these tasks lists itself, none nested in it; none for a
  // task that listed nothing.
  const listedBy = (tasks: ReadonlyArray<string>) =>
    sql<ItemKey>`SELECT DISTINCT list_site AS site, list_id AS id FROM tasks_decisions
      WHERE walk_task IN (SELECT value FROM json_each(${JSON.stringify(tasks)})) AND via = ''`;

  // The tasks whose origin leads to a list, at any depth, the list tasks
  // walking it left out; removed tasks' ids included, as for `under`.
  const fromList = (list: ItemKey) =>
    Effect.gen(function* () {
      const out = new Set<string>();
      const lists = [list];
      const seen = new Set<string>();
      while (lists.length > 0) {
        const l = lists.pop()!;
        const k = `${l.site}\u0000${l.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const d of yield* sql<DecisionDb>`SELECT * FROM tasks_decisions
          WHERE list_site = ${l.site} AND list_id = ${l.id} AND decision = 'kept'`)
          if (d.is_list === 1) lists.push(keyOf(d.leads_site, d.leads_id));
          else if (d.task !== null) out.add(d.task);
      }
      return yield* under([...out]);
    });

  return {
    offer,
    firstWalk,
    itemOfTask,
    onListOffer,
    question,
    // Why the list's question can't take this answer, if it can't: what
    // Tasks refuses the answer whole with, before it writes anything.  An
    // entry named before the walk lists it is judged by what Library
    // recorded of it when an earlier listing gave it its id.
    pickRefusal: (q: ListQuestion, pick: ListPick) =>
      Effect.map(pickOutcomeOf(q, pick), (o) => (o._tag === "refused" ? o.why : undefined)),
    answer,
    // Readies the tasks an answer added and brings its list in line, once
    // the transaction that held it committed.
    answered: written,
    answerSize,
    answerScreened,
    restSize,
    // The entries the walk's question lists (`listedRowsOf`), in listing
    // order: each one's id, its place in that order, and a stamp that
    // changes whenever what its listed record shows may: its place, its
    // row, which holds the library's verdict on its item (`lib`), judged
    // again as the library or the choices `libOf` reads change, or whether
    // the preselection keeps it, which depends on the rows before it and on
    // the how many, and which other link of its paste downloads it.
    // A watch compares stamps to tell which entries to send again.
    listedRows: (c: WalkContext) =>
      Effect.gen(function* () {
        const rows = yield* listedRowsOf(c);
        const kept = yield* keptByPreselection(c);
        const overlap = yield* overlapsOf(c);
        return rows.map((r) => ({
          entry: r.entry,
          seq: r.seq,
          stamp: createHash("sha1")
            .update(
              `${r.position}\0${kept.has(r.entry)}\0${overlap(rowDataOf(r).row) ?? ""}\0${r.data}`,
            )
            .digest("base64"),
        }));
      }),
    // Every shown item row read into the index afresh, as at a start or
    // once a reader fell behind Library's changes: answers the tasks whose
    // walks show any.  Cleared first, so a row a transaction shows
    // meanwhile is noted after the clear, or committed before the read.
    indexShown: Effect.gen(function* () {
      showing.clear();
      leaving.clear();
      const rows = yield* sql<ShownAt & { leads_site: string; leads_id: string }>`
        SELECT task, epoch, list_site, list_id, entry,
          json_extract(data, '$.row.leadsTo.site') AS leads_site,
          json_extract(data, '$.row.leadsTo.id') AS leads_id
        FROM tasks_walked WHERE row = 'entry' AND state = 'shown'
          AND coalesce(json_extract(data, '$.row.isList'), 0) = 0`;
      for (const r of rows) noteShown(r, keyOf(r.leads_site, r.leads_id));
      return [...new Set(rows.map((r) => r.task))];
    }),
    // Whether any walk may show an item row, so a change can be passed
    // over without a look.
    showsAny: () => showing.size > 0 || leaving.size > 0,
    // The walks whose shown rows lead to `items`, each with the items it
    // shows, by the index: each indexed row is read by its key first,
    // outside any lock, and forgotten once it is shown no more, so a walk
    // whose rows left takes no lock for them.
    walksShowing: (items: ReadonlyArray<ItemKey>) =>
      Effect.gen(function* () {
        yield* reindexLeaving;
        const out = new Map<string, Array<ItemKey>>();
        for (const item of items)
          for (const at of showing.get(nearKey(item))?.values() ?? []) {
            const r = (yield* sql<{ state: string; leads_site: string; leads_id: string }>`
              SELECT state, json_extract(data, '$.row.leadsTo.site') AS leads_site,
                json_extract(data, '$.row.leadsTo.id') AS leads_id
              FROM tasks_walked WHERE task = ${at.task} AND epoch = ${at.epoch}
                AND row = 'entry' AND list_site = ${at.list_site} AND list_id = ${at.list_id}
                AND entry = ${at.entry}`)[0];
            if (
              r === undefined ||
              r.state !== "shown" ||
              !sameKey(keyOf(r.leads_site, r.leads_id), item)
            )
              forgetShown(at, item);
            else if (!(out.get(at.task) ?? []).includes(item))
              out.set(at.task, [...(out.get(at.task) ?? []), item]);
          }
        return out as ReadonlyMap<string, ReadonlyArray<ItemKey>>;
      }),
    // The task's walk shows nothing any more, as once it ended or went.
    forgetWalk: (task: string) => Effect.sync(() => forgetTask(task)),
    // The walk's shown item rows that lead to `items` (every one when
    // absent) judged again by Library (`judgeShown`), so its page and its
    // prompt's count follow what other tasks make and deliver: answers
    // whether any row changed.  Under the list task's lock.
    judgeLibrary: (c: WalkContext, items?: ReadonlyArray<ItemKey>) =>
      Effect.gen(function* () {
        if (items === undefined) {
          unjudged.delete(c.task);
          const l = yield* pageList(c);
          return l === undefined ? false : yield* judgeShown(c, l);
        }
        const lists = new Map<string, ItemKey>();
        for (const item of items)
          for (const at of showing.get(nearKey(item))?.values() ?? [])
            if (at.task !== c.task) continue;
            else if (at.epoch !== c.epoch) forgetShown(at, item);
            else
              lists.set(nearKey(keyOf(at.list_site, at.list_id)), keyOf(at.list_site, at.list_id));
        let changed = false;
        for (const list of lists.values()) {
          const l = yield* listByKey(c, list);
          if (l !== undefined && (yield* judgeShown(c, l, items))) changed = true;
        }
        return changed;
      }),
    // The entries the walk's question lists, in listing order: each one's
    // id and its place in that order, without the stamps `listedRows` works out.
    listedOrder: (c: WalkContext) =>
      Effect.map(listedRowsOf(c), (rows) => rows.map((r) => ({ entry: r.entry, seq: r.seq }))),
    // The entries of `entries` the walk's question still lists, every one
    // without it, as the question shows them, with their list, in listing
    // order.
    listedEntries: (c: WalkContext, entries?: ReadonlySet<string>) =>
      Effect.gen(function* () {
        const out: Array<ShownEntry & { readonly list: ItemKey }> = [];
        const rows = (yield* listedRowsOf(c)).filter(
          (r) => entries === undefined || entries.has(r.entry),
        );
        const keeps = yield* keptByPreselection(c);
        const overlap = yield* overlapsOf(c);
        // In one read: a list may show thousands.
        const known = new Map(
          (yield* library.entriesById(rows.map((r) => r.entry))).map((e) => [e.id, e]),
        );
        for (const r of rows) {
          const shown = shownOf(r, known.get(r.entry));
          const pastedAs = overlap(shown);
          out.push({
            list: keyOf(r.list_site, r.list_id),
            ...shown,
            preselected: keeps.has(r.entry),
            ...(pastedAs === undefined ? {} : { pastedAs }),
          });
        }
        return out;
      }),
    // The walk's steps that may run now and whether it is complete, once
    // what it left unscreened that its budgets leave room for, as a restart
    // carried over or a lifted budget left, is screened (readying the tasks
    // that added) and the days its look-ups passed are counted; every step
    // it may have running, for a pause or a cancel, and the listings to
    // stop, which list under site filters a which-entries page no longer has
    // (`relist`); and whether it kept entries whose tasks are still to make
    // (`more`), which another call goes on with.  Under the list task's lock.
    steps: (c: WalkContext) =>
      Effect.gen(function* () {
        const added: Array<Added> = [];
        let more = false;
        const stop = yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* library.settledOnce(settleAll(c, added));
            more = yield* makeKept(c, added);
            const out: Array<StepRef> = [];
            const probe = (on: string): StepRef => ({
              task: c.task,
              epoch: c.epoch,
              kind: "probe",
              ...(on === "" ? {} : { on }),
            });
            for (const l of yield* listRowsOf(c.task, c.epoch)) {
              const { relist: r, ...data } = listDataOf(l);
              if (r === undefined) continue;
              yield* setListData(l, data);
              out.push(...(r.own === true ? [] : [probe(l.entry)]), ...r.probes.map(probe));
            }
            return out;
          }),
        );
        yield* deps.added(added);
        // Once for the look-ups that ended and after an answer, which settles
        // the rows its question showed: both take the walk's steps again.
        yield* passDays(c);
        // The rows it showed, judged now that its transaction is over.
        const judged = yield* judgePending(c);
        return {
          ...(yield* listSteps(c)),
          stop,
          judged,
          more,
        };
      }),
    // The tasks of the walk's rows still to judge whose look-up came to an
    // end, or that went, as a core that stopped in between leaves them.
    unjudged: (task: string, epoch: number) =>
      Effect.map(
        sql<{ task: string }>`SELECT d.task AS task FROM tasks_walked w
          JOIN tasks_decisions d ON d.add_key = w.add_key AND d.entry = w.entry
          LEFT JOIN tasks_tasks t ON t.id = d.task
          LEFT JOIN tasks_offers f ON f.task = t.id AND f.epoch = t.epoch
          WHERE w.task = ${task} AND w.epoch = ${epoch} AND w.row = 'entry' AND w.state = 'checking'
            AND d.task IS NOT NULL AND (t.id IS NULL OR t.ended IS NOT NULL OR f.task IS NOT NULL)`,
        (rows) => rows.map((r) => r.task),
      ),
    // Those of `among` whose look-up the walk still waits for.
    awaited: (task: string, epoch: number, among: ReadonlyArray<string>) =>
      Effect.map(
        sql<{ task: string }>`SELECT d.task AS task FROM json_each(${JSON.stringify(among)}) j
          JOIN tasks_decisions d ON d.task = j.value AND d.walk_task = ${task}
          JOIN tasks_walked w ON w.task = ${task} AND w.epoch = ${epoch} AND w.row = 'entry'
            AND w.list_site = d.list_site AND w.list_id = d.list_id AND w.entry = d.entry
          WHERE +w.state = 'checking'`,
        (rows) => rows.map((r) => r.task),
      ),
    // The unended tasks the list task's walk added, in the order they take
    // their turns.
    unendedOf: (task: string) =>
      Effect.map(
        sql<{ id: string }>`SELECT t.id FROM tasks_decisions d JOIN tasks_tasks t ON t.id = d.task
          WHERE d.walk_task = ${task} AND t.ended IS NULL ORDER BY t.turn_order`,
        (rows) => rows.map((r) => r.id),
      ),
    // Whether one of `tasks` came from the list task `list`, at any depth.
    anyFrom: (list: string, tasks: ReadonlyArray<string>) =>
      Effect.map(
        sql`WITH RECURSIVE up(id) AS (
            SELECT d.walk_task FROM json_each(${JSON.stringify(tasks)}) j
              JOIN tasks_decisions d ON d.task = j.value
            UNION
            SELECT d.walk_task FROM tasks_decisions d JOIN up ON d.task = up.id)
          SELECT 1 FROM up WHERE id = ${list} LIMIT 1`,
        (rows) => rows.length > 0,
      ),
    // The look-ups of `tasks`, still to judge, came to an end: judged, those
    // that fit go on and the others leave the line.  Under the lock of their
    // list task `task`, never under a task's own: it readies and removes them.
    judgeLookedUp: (task: string, tasks: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const c = yield* deps.context(task);
        if (c === undefined || (tasks.length === 0 && (c.ended || c.paused))) return;
        const out: Array<string> = [];
        let stops = false;
        yield* writing(
          task,
          (added) =>
            Effect.gen(function* () {
              stops = yield* judgeChecked(c, tasks, added, out);
              if (!c.ended) yield* settleAll(c, added);
            }),
          (id) => (c.ended ? Effect.void : stops ? deps.advance(id) : deps.advanceLanded(id)),
        );
        yield* deps.leave(out);
      }),
    // Makes a part of the tasks still to make (`makeKept`) for a list that
    // ended meanwhile, readies them, and answers whether more are left.
    makeRest: (c: WalkContext) =>
      Effect.gen(function* () {
        const added: Array<Added> = [];
        const more = yield* sql.withTransaction(makeKept(c, added));
        yield* deps.added(added);
        return more;
      }),
    owesTasks: (task: string) =>
      Effect.map(
        sql`SELECT 1 FROM tasks_walked
          WHERE task = ${task} AND row = 'entry' AND state = 'kept' LIMIT 1`,
        (rows) => rows.length > 0,
      ),
    // The failed lists a stop of the core kept from making every task they owe.
    owing: Effect.map(
      // By its failure, which has an index: a start looks at no other task.
      sql<{ id: string }>`SELECT id FROM tasks_tasks t
        WHERE failure_code IS NOT NULL AND end_state = 'failed' AND EXISTS (
          SELECT 1 FROM tasks_walked WHERE task = t.id AND epoch = t.epoch AND state = 'kept')
        ORDER BY added`,
      (rows) => rows.map((r) => r.id),
    ),
    // The walk's steps that may run now, as the last `steps` left them,
    // read without settling anything: each with whether it opens or fills
    // in its question, for how a step readied on its own, after a hold or
    // by Try now, goes in its lane.
    readySteps: (c: WalkContext) => Effect.map(listSteps(c), (w) => w.steps),
    // When Download the rest was last asked, of `step`'s walk, of the list
    // `step` lists, or whose row it probes (`WalkStep.restAt`).
    restAtOf: (step: StepRef) =>
      Effect.gen(function* () {
        const s = yield* stepOf(step);
        if (s === undefined) return undefined;
        const rests = yield* restsOf(s.row.add_key, yield* listRowsOf(step.task, step.epoch));
        return rests.of(s.row.list_site, s.row.list_id);
      }),
    // Of `tasks`, those whose walk, at its current epoch, holds a Download
    // the rest (`restsOf`).
    stampedWalks: (tasks: ReadonlyArray<{ readonly id: string; readonly epoch: number }>) =>
      Effect.map(
        tasks.length === 0
          ? Effect.succeed([])
          : sql<{ task: string }>`SELECT DISTINCT w.task AS task FROM tasks_walked w
              WHERE w.row = 'list' AND (w.task, w.epoch) IN (
                SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
                FROM json_each(${JSON.stringify(tasks.map((t) => [t.id, t.epoch]))}))
              AND (json_extract(w.data, '$.restAt') IS NOT NULL
                OR json_extract(w.data, '$.restsBelow') IS NOT NULL
                OR EXISTS (SELECT 1 FROM tasks_budgets b WHERE b.add_key = w.add_key
                  AND b.list_site = w.list_site AND b.list_id = w.list_id
                  AND b.rest_at IS NOT NULL))`,
        (rows) => new Set(rows.map((r) => r.task)),
      ),
    // The newest Download the rest asked of the walk, for any of its lists.
    restAtOfWalk: (task: string, epoch: number) =>
      Effect.gen(function* () {
        const lists = yield* listRowsOf(task, epoch);
        const newest = (yield* restsOf(lists[0]?.add_key ?? "", lists)).newest;
        return newest < 0 ? undefined : newest;
      }),
    // Whether `step` is the entry probe of a row an answer kept.
    answeredProbe: (step: StepRef) =>
      Effect.map(
        step.on === undefined ? Effect.succeed(undefined) : stepOf(step),
        (s) => s?._tag === "entry" && rowDataOf(s.row).answered === true,
      ),
    // Whether the walk's screen reads its choices as they stand: while its
    // question asks which entries, or will once its first page is listed,
    // until a which-entries answer is given in it.  A walk one of whose
    // lists the add answered, as after a Retry, reads them fixed from its
    // start, and so does a list a Retry found beside the answered one;
    // another walk's answer doesn't fix them.
    screensLive: (c: WalkContext) =>
      Effect.gen(function* () {
        if (!c.asks.which || c.ended || (yield* walkAnswered(c))) return false;
        if ((yield* listRowsOf(c.task, c.epoch)).length === 0) return true;
        const l = (yield* pageList(c)) ?? (yield* askingList(c));
        return l !== undefined && (yield* asksWhich(c, l));
      }),
    candidates,
    // The tasks under a list task's walk, at any depth, unended unless
    // `ended`: first those none of whose steps started (only a walk's `tabs`
    // and `screen` recorded, no work folder), then by when they were added.
    // `lists`: 1 when the task is a list's task: its offer names a list, or
    // its probe hasn't ended and its walk heard one.  The recursive part is a
    // UNION, so a task under two decisions counts once.
    readersUnder: (task: string, ended: boolean) =>
      sql.unsafe<{ id: string; lists: number }>(
        `WITH RECURSIVE sub(id) AS (
        SELECT d.task FROM tasks_decisions d WHERE d.walk_task = ? AND d.task IS NOT NULL
        UNION
        SELECT d.task FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
        WHERE d.task IS NOT NULL)
      SELECT t.id AS id,
        (coalesce(f.list, 0) = 1 OR (f.size IS NULL AND EXISTS (
          SELECT 1 FROM tasks_walked w WHERE w.task = t.id AND w.epoch = t.epoch
            AND w.row = 'list' AND w.entry = '' AND json_extract(w.data, '$.heard') = 1))) AS lists
      FROM tasks_tasks t LEFT JOIN tasks_work_folders w ON w.task = t.id
        ${offerSaid}
      WHERE t.id IN (SELECT id FROM sub) ${ended ? "" : "AND t.ended IS NULL"}
      ORDER BY (t.started IS NULL AND w.folder IS NULL AND NOT EXISTS (
        SELECT 1 FROM json_each(t.started_values, '$."' || t.epoch || '"') k
        WHERE k.key NOT IN ('tabs', 'screen'))) DESC, t.added, t.id`,
        [task],
      ),
    // The unended tasks under a list's task, at any depth, those started first.
    unendedUnder: (task: string) =>
      sql<{
        id: string;
        epoch: number;
        add_key: string;
        want: TaskWant | null;
        want_at: number | null;
        rest_at: number | null;
        ended: number | null;
      }>`
        WITH RECURSIVE sub(id) AS (
          SELECT d.task FROM tasks_decisions d WHERE d.walk_task = ${task} AND d.task IS NOT NULL
          UNION
          SELECT d.task FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
          WHERE d.task IS NOT NULL)
        SELECT id, epoch, add_key, want, want_at, rest_at, ended FROM tasks_tasks
        WHERE id IN (SELECT id FROM sub) AND ended IS NULL ORDER BY started IS NULL`,
    // Those of the list's tasks `tasks` with an unended task under them, at any
    // depth, that isn't one of `but`.
    goingOf: (tasks: ReadonlyArray<string>, but: ReadonlyArray<string>) =>
      Effect.map(
        tasks.length === 0
          ? Effect.succeed([])
          : sql<{ list: string }>`
        WITH RECURSIVE sub(list, id) AS (
          SELECT d.walk_task, d.task FROM tasks_decisions d
          WHERE d.walk_task IN (SELECT value FROM json_each(${JSON.stringify(tasks)}))
            AND d.task IS NOT NULL
          UNION
          SELECT sub.list, d.task FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
          WHERE d.task IS NOT NULL)
        SELECT DISTINCT sub.list AS list FROM sub JOIN tasks_tasks t ON t.id = sub.id
        WHERE t.ended IS NULL
          AND t.id NOT IN (SELECT value FROM json_each(${JSON.stringify(but)}))`,
        (rows): ReadonlySet<string> => new Set(rows.map((r) => r.list)),
      ),
    // How many downloads a list's task has done, at any depth, of how many it
    // keeps (contract `TaskRecord.downloads`): those its walks kept, less
    // the cancelled, the removed that left no result and the lists among
    // them, which are no downloads; and, while `c`, the unended walk's, has
    // entries to decide, those it still takes.  `total` is absent while a
    // list's entries can't be counted: one its site gives no number for and
    // that isn't listed to its end, or a list under it still walked by a
    // task of its own.  Only an entry noted to walk a list (`noteWalks`) has
    // its offer read, which is tens of kilobytes: by CASE, since SQLite works
    // out both sides of an AND.
    downloadsUnder: (task: string, c?: WalkContext) =>
      Effect.gen(function* () {
        const [n] = yield* sql<{ done: number; kept: number; walking: number }>`
          WITH RECURSIVE sub(id) AS (
            SELECT ${task}
            UNION
            SELECT d.task FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
            WHERE d.task IS NOT NULL),
          own AS (SELECT t.end_state AS state, d.removed, d.removed_with_result AS made,
              t.id IS NOT NULL AND (
                (d.walks_site IS NOT NULL AND coalesce(f.list, 0) = 1)
                OR EXISTS (SELECT 1 FROM tasks_decisions k WHERE k.walk_task = t.id)) AS list
            FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
            LEFT JOIN tasks_tasks t ON t.id = d.task
            ${sql.literal(offerSaid)}
            WHERE d.decision = 'kept' AND d.is_list = 0)
          SELECT
            COALESCE(SUM(NOT list AND (state = 'done' OR (removed IS NOT NULL AND made = 1))), 0) AS done,
            COALESCE(SUM(NOT list AND state IS NOT 'cancelled'
              AND (removed IS NULL OR made = 1)), 0) AS kept,
            COALESCE(SUM(list AND state IS NULL), 0) AS walking
          FROM own`;
        const { done, kept, walking } = n!;
        if (walking > 0) return { done };
        let toCome = 0;
        for (const l of c === undefined ? [] : yield* listRowsOf(c.task, c.epoch)) {
          // Those still to judge are among the kept.
          const { left, pending, checking } = yield* leftOf(c!, keyOf(l.list_site, l.list_id));
          const more = yield* beyond(c!, l, Math.max(0, left) + pending - checking);
          // A how many alone is a most, not a count.
          if (
            more.count === undefined ||
            (!more.known && listDataOf(l).header?.total === undefined)
          )
            return { done };
          toCome += more.count;
        }
        return { done, total: kept + toCome };
      }),
    // When the last task under each list's task of `tasks` ended, at any
    // depth, the lists under it included; none for one while none has ended.
    lastEndsUnder: (tasks: ReadonlyArray<string>) =>
      Effect.map(
        tasks.length === 0
          ? Effect.succeed([])
          : sql<{ root: string; ended: Micros | null }>`WITH RECURSIVE sub(root, id) AS (
              SELECT d.walk_task, d.task FROM tasks_decisions d
              WHERE d.walk_task IN (SELECT value FROM json_each(${JSON.stringify(tasks)}))
                AND d.task IS NOT NULL
              UNION
              SELECT sub.root, d.task FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
              WHERE d.task IS NOT NULL)
            SELECT sub.root AS root, max(t.ended) AS ended
            FROM sub JOIN tasks_tasks t ON t.id = sub.id GROUP BY sub.root`,
        (rows) =>
          new Map(rows.flatMap((r) => (r.ended === null ? [] : [[r.root, r.ended] as const]))),
      ),
    // The outermost lists' tasks still there above each of `tasks`, reached
    // through the removed ones too; none for a task with no list left above it.
    outermostOver: (tasks: ReadonlyArray<string>) =>
      Effect.map(
        tasks.length === 0
          ? Effect.succeed([])
          : sql<{ task: string; walk: string; there: number }>`WITH RECURSIVE up(id) AS (
              SELECT value FROM json_each(${JSON.stringify(tasks)})
              UNION
              SELECT d.walk_task FROM tasks_decisions d JOIN up ON d.task = up.id)
            SELECT DISTINCT d.task AS task, d.walk_task AS walk,
              EXISTS (SELECT 1 FROM tasks_tasks t WHERE t.id = d.walk_task) AS there
            FROM tasks_decisions d JOIN up ON d.task = up.id`,
        (rows) => {
          const above = new Map<
            string,
            Array<{ readonly walk: string; readonly there: boolean }>
          >();
          for (const r of rows) {
            const one = { walk: r.walk, there: r.there === 1 };
            if (above.get(r.task)?.push(one) === undefined) above.set(r.task, [one]);
          }
          const known = new Map<string, ReadonlySet<string>>();
          const over = (id: string): ReadonlySet<string> => {
            const was = known.get(id);
            if (was !== undefined) return was;
            const out = new Set<string>();
            for (const { walk, there } of above.get(id) ?? []) {
              const higher = over(walk);
              if (higher.size > 0) for (const x of higher) out.add(x);
              else if (there) out.add(walk);
            }
            known.set(id, out);
            return out;
          };
          return new Map(
            tasks.flatMap((id) => {
              const lists = over(id);
              return lists.size === 0 ? [] : [[id, [...lists]] as const];
            }),
          );
        },
      ),
    // The ended tasks still there under a list's task with none still there
    // between: what a removed list leaves standing by itself.
    nextUnder: (task: string) =>
      Effect.map(
        sql<{ id: string }>`WITH RECURSIVE sub(id) AS (
            SELECT d.task FROM tasks_decisions d WHERE d.walk_task = ${task} AND d.task IS NOT NULL
            UNION
            SELECT d.task FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
            WHERE d.task IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM tasks_tasks x WHERE x.id = sub.id))
          SELECT t.id FROM tasks_tasks t WHERE t.id IN (SELECT id FROM sub) AND t.ended IS NOT NULL`,
        (rows) => rows.map((r) => r.id),
      ),
    // The pins of the unended tasks under a list's task, at any depth.
    readerPins: (task: string) =>
      Effect.map(
        sql<{ pin: number }>`WITH RECURSIVE sub(id) AS (
            SELECT d.task FROM tasks_decisions d WHERE d.walk_task = ${task} AND d.task IS NOT NULL
            UNION
            SELECT d.task FROM tasks_decisions d JOIN sub ON d.walk_task = sub.id
            WHERE d.task IS NOT NULL)
          SELECT DISTINCT t.pin FROM tasks_tasks t
          WHERE t.id IN (SELECT id FROM sub) AND t.ended IS NULL`,
        (rows) => rows.map((r) => r.pin),
      ),
    // Whether the add answered a list the task ever walked, in any epoch:
    // a Retry reads which entries, how many and the order fixed then, as a
    // Retry whose probe failed before listing again would too (the add's
    // answer outlives the epoch's rows).
    walkAnswered: (task: string) =>
      Effect.map(
        sql<{ one: number }>`SELECT 1 AS one FROM tasks_tasks t
          JOIN tasks_budgets b ON b.add_key = t.add_key AND b.asked = 1
          WHERE t.id = ${task} AND EXISTS (SELECT 1 FROM tasks_walked w
            WHERE w.task = t.id AND w.row = 'list'
              AND w.list_site = b.list_site AND w.list_id = b.list_id)
          LIMIT 1`,
        (r) => r.length > 0,
      ),

    // The task's kept decision, if a list added it.
    decisionOf: (task: string) =>
      Effect.map(decisionOfTask(task), (d) => (d === undefined ? undefined : decisionOfDb(d))),
    // The entry that gave each of `tasks`, by task, in one read; none for one
    // added directly, nor for a list entry's.
    entriesOfTasks: (tasks: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const rows =
          tasks.length === 0
            ? []
            : yield* sql<{ task: string; entry: string; is_list: number }>`
                SELECT task, entry, is_list FROM tasks_decisions
                WHERE task IN (SELECT value FROM json_each(${JSON.stringify(tasks)}))
                ORDER BY at DESC`;
        // The first decision is the task's own, as `decisionOf` reads it.
        const own = [...new Map(rows.map((d) => [d.task, d])).values()].filter(
          (d) => d.is_list === 0,
        );
        const entries = new Map(
          (yield* library.entriesById(own.map((d) => d.entry))).map((e) => [e.id, e]),
        );
        return new Map(
          own.flatMap((d) => {
            const e = entries.get(d.entry);
            return e === undefined ? [] : [[d.task, e] as const];
          }),
        );
      }),
    originOf,
    under,
    listedBy,
    fromList,

    // The add's decision about one entry.
    decision: (add: string, entry: string) =>
      Effect.map(decisionDb(add, entry), (d) => (d === undefined ? undefined : decisionOfDb(d))),

    // The add's tasks whose walk lists anything, in any epoch.
    walkersOf: (add: string) =>
      Effect.map(
        sql<{ task: string }>`SELECT DISTINCT task FROM tasks_walked
          WHERE add_key = ${add} AND row = 'list'`,
        (rows): ReadonlyArray<string> => rows.map((r) => r.task),
      ),
    // The tasks among `walks` whose walk has listed its own list in their
    // epoch: a listing of that epoch gave its header.  A list a Retry
    // carried counts once listed again, so a probe that finds an item
    // there never made it a list.
    ownListed: (walks: ReadonlyArray<{ readonly task: string; readonly epoch: number }>) =>
      walks.length === 0
        ? Effect.succeed(new Set<string>() as ReadonlySet<string>)
        : Effect.map(
            sql<{ task: string }>`SELECT w.task FROM json_each(${JSON.stringify(
              walks.map((x) => [x.task, x.epoch]),
            )}) j JOIN tasks_walked w ON w.task = json_extract(j.value, '$[0]')
                AND w.epoch = json_extract(j.value, '$[1]') AND w.row = 'list' AND w.entry = ''
              WHERE json_extract(w.data, '$.heard') = 1`,
            (rows): ReadonlySet<string> => new Set(rows.map((r) => r.task)),
          ),
    // `ownList` of each of `walks` that has one, by task, in one read.
    ownLists: (walks: ReadonlyArray<{ readonly task: string; readonly epoch: number }>) =>
      Effect.map(
        walks.length === 0
          ? Effect.succeed([])
          : sql<{ task: string; site: string; id: string }>`
              SELECT w.task, w.list_site AS site, w.list_id AS id
              FROM json_each(${JSON.stringify(walks.map((x) => [x.task, x.epoch]))}) j
                CROSS JOIN tasks_walked w ON w.task = j.value ->> '$[0]'
                  AND w.epoch = j.value ->> '$[1]' AND w.row = 'list' AND w.entry = ''`,
        (rows): ReadonlyMap<string, ItemKey> =>
          new Map(rows.map((r) => [r.task, keyOf(r.site, r.id)])),
      ),
    // The task's own list, as its listing named it.
    ownList: (task: string, epoch: number) =>
      Effect.map(listRowOf(task, epoch, ""), (l) =>
        l === undefined ? undefined : keyOf(l.list_site, l.list_id),
      ),

    // The one entry a search's walk takes and where the site listed it: what
    // its question preselects or `pick`, its saved answer, keeps, else the one
    // the walk kept; none where that is several, or nothing yet.
    taken: (c: WalkContext, pick?: ListPick) =>
      Effect.gen(function* () {
        const page = (yield* pageEntriesOf(c)).map((e) => ({ ...e, entry: e.id }));
        const l = page.length === 0 ? undefined : yield* pageList(c);
        if (l === undefined) {
          const kept = yield* sql<{ entry: string; position: number }>`
            SELECT entry, position FROM tasks_decisions
            WHERE walk_task = ${c.task} AND decision = 'kept' AND is_list = 0 LIMIT 2`;
          return kept.length === 1
            ? { entry: kept[0]!.entry, place: kept[0]!.position }
            : undefined;
        }
        const keep = pick?.keep;
        const edit = editedOf(keep);
        const kept =
          edit === undefined
            ? isAllBut(keep) || !Array.isArray(keep)
              ? new Set<string>()
              : namedOf(page, keep as PickEntries)
            : (yield* preselection(c, keyOf(l.list_site, l.list_id), page, {
                but: namedOf(page, edit.but ?? []),
                also: namedOf(page, edit.also ?? []),
              })).kept;
        if (kept.size !== 1) return undefined;
        const e = page.find((x) => kept.has(x.entry))!;
        return {
          entry: e.entry,
          place: e.position,
          ...(e.had ? { had: true as const } : {}),
          ...(page.some((x) => x !== e && !x.out && !x.isList) ? { others: true as const } : {}),
        };
      }),
    // Says what to check of a name's result anew, once its saved answer changed.
    noteDoubt: (task: string) =>
      Effect.gen(function* () {
        const c = yield* deps.context(task);
        const l = c?.match === undefined ? undefined : yield* listRowOf(task, c.epoch, "");
        if (c !== undefined && l !== undefined) yield* doubt(c, keyOf(l.list_site, l.list_id));
      }),

    // The tasks whose own entry, the innermost level of their origin, has
    // its number of `range.by` in the range.
    byNumber: (range: NumberRange) =>
      Effect.gen(function* () {
        const out: Array<string> = [];
        const lists = yield* sql<{ list_site: string; list_id: string }>`
          SELECT DISTINCT list_site, list_id FROM tasks_decisions WHERE task IS NOT NULL`;
        for (const l of lists) {
          const ids = new Set(
            (yield* library.entriesOf(keyOf(l.list_site, l.list_id), { number: range })).map(
              (e) => e.id,
            ),
          );
          for (const d of yield* sql<{ entry: string; task: string }>`
            SELECT entry, task FROM tasks_decisions
            WHERE task IS NOT NULL AND list_site = ${l.list_site} AND list_id = ${l.list_id}`)
            if (ids.has(d.entry)) out.push(d.task);
        }
        return out;
      }),

    // The list task whose walk added the task, if any.
    parentOf: (task: string) => Effect.map(decisionOfTask(task), (d) => d?.walk_task),
    // `parentOf` as `list`, and whether the list took the task as one added by
    // itself is (`takenAlone`); undefined for one no list added.
    broughtBy: (task: string) =>
      Effect.map(decisionOfTask(task), (d) =>
        d === undefined ? undefined : { list: d.walk_task, alone: d.alone === 1 },
      ),
    // `parentOf` of each of `tasks` a list added, in one read.
    parentsOf: (tasks: ReadonlyArray<string>) =>
      Effect.map(
        tasks.length === 0
          ? Effect.succeed([])
          : sql<{ task: string; walk: string }>`SELECT j.value AS task,
              (SELECT d.walk_task FROM tasks_decisions d WHERE d.task = j.value
                ORDER BY d.at LIMIT 1) AS walk
            FROM json_each(${JSON.stringify(tasks)}) j WHERE walk IS NOT NULL`,
        (rows): ReadonlyMap<string, string> => new Map(rows.map((r) => [r.task, r.walk])),
      ),

    // Whether the task is the one for its list's own parts, which probes
    // its link as an item and never walks it.
    isSelf: (task: string) => Effect.map(decisionOfTask(task), leadsToOwnList),

    // Decisions in the order decided, what `find` of entries and
    // completeness read: every field ANDs, an absent one doesn't narrow.
    // One query, which names only the conditions given, since one written for
    // all three reads every decision even for one add or entry.
    decisionsOf: (w: {
      readonly adds?: ReadonlyArray<string>;
      readonly lists?: ReadonlyArray<ItemKey>;
      readonly entries?: ReadonlyArray<string>;
    }) => {
      const given = (
        [
          [w.adds, `d.add_key IN (SELECT value FROM json_each(?))`],
          [w.entries, `d.entry IN (SELECT value FROM json_each(?))`],
          [
            w.lists,
            `(d.list_site, d.list_id) IN (
              SELECT l.value ->> 'site', l.value ->> 'id' FROM json_each(?) l)`,
          ],
        ] as const
      ).filter(([these]) => these !== undefined);
      return Effect.map(
        sql.unsafe<DecisionDb>(
          `SELECT d.* FROM tasks_decisions d
          ${given.length === 0 ? "" : `WHERE ${given.map(([, one]) => one).join(" AND ")}`}
          ORDER BY d.at, d.position`,
          given.map(([these]) => JSON.stringify(these)),
        ),
        (rows) => rows.map(decisionOfDb),
      );
    },

    // The lists tasks found where entries of `list` that an add kept led.
    walkedIn: (list: ItemKey) =>
      sql<ItemKey>`SELECT DISTINCT walks_site AS site, walks_id AS id FROM tasks_decisions
        WHERE list_site = ${list.site} AND list_id = ${list.id}
          AND decision = 'kept' AND walks_site IS NOT NULL`,

    // What these lists kept that has no file of a kind they kept it under,
    // in the person's own folders neither,
    // whatever became of its task, in the order decided: each that never had
    // one, and of those whose every one was removed, each a list holds
    // `otherwise`.  No list, nor one whose download found another item than
    // its entry leads to.  A file not found stands all the same.
    notThere: (lists: ReadonlyArray<ItemKey>) =>
      Effect.suspend(() => {
        const asKept = sql`SELECT 1 FROM library_results r
          CROSS JOIN tasks_decisions o
            ON (o.list_site, o.list_id) IN asked AND o.decision = 'kept'
            AND o.leads_site = r.item_site AND o.leads_id = r.item_id
          WHERE r.item_site = d.leads_site AND r.item_id = d.leads_id AND r.part_copy = 0
            AND ${sql.literal(isOfKindSql("r", "coalesce(o.made, o.kind)"))}`;
        return Effect.map(
          sql<
            DecisionDb & {
              readonly came: number;
              readonly gone: number;
              readonly otherwise: number;
            }
          >`
          WITH asked (site, id) AS (
            SELECT l.value ->> 'site', l.value ->> 'id' FROM json_each(${JSON.stringify(lists)}) l),
          lacked AS (
            SELECT d.*, d.removed_with_result IS 1 OR EXISTS (${asKept}) AS came,
              EXISTS (SELECT 1 FROM library_items i
                WHERE i.site = d.leads_site AND i.id = d.leads_id AND i.gone IS NOT NULL) AS gone,
              EXISTS (SELECT 1 FROM library_results r
                  WHERE r.item_site = d.leads_site AND r.item_id = d.leads_id AND r.deleted IS NULL)
                AND EXISTS (SELECT 1 FROM library_holds h
                  JOIN library_items i ON i.site = h.site AND i.id = h.id AND i.taken_out IS NULL
                  WHERE h.site = d.leads_site AND h.id = d.leads_id
                    AND (h.list_site, h.list_id) IN asked) AS otherwise
            FROM tasks_decisions d
            WHERE (d.list_site, d.list_id) IN asked
              AND d.decision = 'kept' AND d.is_list = 0 AND d.walks_site IS NULL
              AND ((d.leads_site = d.list_site AND d.leads_id = d.list_id)
                OR NOT EXISTS (SELECT 1 FROM library_lists l
                  WHERE l.site = d.leads_site AND l.id = d.leads_id))
              AND NOT EXISTS (${asKept} AND r.deleted IS NULL)
              AND NOT EXISTS (SELECT 1 FROM library_found_files f
                WHERE f.item_site = d.leads_site AND f.item_id = d.leads_id
                  AND ${sql.literal(heldWhole("f"))}
                  AND f.kind IN (SELECT coalesce(o.made, o.kind) FROM tasks_decisions o
                    WHERE (o.list_site, o.list_id) IN asked AND o.decision = 'kept'
                      AND o.leads_site = d.leads_site AND o.leads_id = d.leads_id)))
          SELECT * FROM lacked WHERE NOT came OR otherwise ORDER BY at, position`,
          (rows) =>
            rows.map((d): NotThere => ({
              decision: decisionOfDb(d),
              came: d.came === 1,
              gone: d.gone === 1,
              otherwise: d.otherwise === 1,
            })),
        );
      }),

    // Every list some add decided entries of, oldest decided first.
    decidedLists: () =>
      Effect.map(
        sql<{ list_site: string; list_id: string }>`SELECT list_site, list_id FROM tasks_decisions
          GROUP BY list_site, list_id ORDER BY min(at)`,
        (rows) => rows.map((r) => keyOf(r.list_site, r.list_id)),
      ),

    // The entries a walk listed that its add hasn't decided yet, in listing
    // order: rows waiting to be screened, for an entry probe, under
    // `reversed`, on a question's page or picked while their probe runs.
    // Empty once the walk has decided them, or for a walk whose epoch a
    // restart replaced, which carries its rows over.
    undecided: (walk: { readonly task: string; readonly epoch: number }) =>
      Effect.map(
        sql<{
          entry: string;
        }>`SELECT w.entry FROM tasks_walked w
          WHERE w.task = ${walk.task} AND w.epoch = ${walk.epoch} AND w.row = 'entry'
            AND NOT EXISTS (SELECT 1 FROM tasks_decisions d
              WHERE d.add_key = w.add_key AND d.entry = w.entry)
          ORDER BY w.seq`,
        (rows) => rows.map((r) => r.entry),
      ),

    // The entries a walk of an add listed that it hasn't decided, while the
    // walk runs or has failed (a Retry goes on with them): what keeps the add
    // from being complete.  Entries a walk leaves when it ends done or
    // cancelled (past its budget, or at a site the manifest refuses) no
    // longer count, and a restart's new epoch carries the rest on.
    undecidedOfAdd: (add: string) =>
      Effect.map(
        sql<{
          entry: string;
        }>`SELECT DISTINCT w.entry FROM tasks_walked w
          JOIN tasks_tasks t ON t.id = w.task AND t.epoch = w.epoch
            AND (t.ended IS NULL OR t.end_state = 'failed')
          WHERE w.add_key = ${add} AND w.row = 'entry'
            AND NOT EXISTS (SELECT 1 FROM tasks_decisions d
              WHERE d.add_key = w.add_key AND d.entry = w.entry)
          ORDER BY w.seq`,
        (rows) => rows.map((r) => r.entry),
      ),

    // The entries of a list that a walk listed, as those of
    // `undecidedOfAdd`, that the add of that walk hasn't decided.
    undecidedInList: (list: ItemKey) =>
      Effect.map(
        sql<{
          entry: string;
        }>`SELECT DISTINCT w.entry FROM tasks_walked w
          JOIN tasks_tasks t ON t.id = w.task AND t.epoch = w.epoch
            AND (t.ended IS NULL OR t.end_state = 'failed')
          WHERE w.list_site = ${list.site} AND w.list_id = ${list.id} AND w.row = 'entry'
            AND NOT EXISTS (SELECT 1 FROM tasks_decisions d
              WHERE d.add_key = w.add_key AND d.entry = w.entry)
          ORDER BY w.seq`,
        (rows) => rows.map((r) => r.entry),
      ),

    // Whether a walk of an add, running or failed, has a list with more to
    // list: entries of a page that has no rows yet.
    listingOfAdd: (add: string) =>
      Effect.map(
        sql<{ n: number }>`SELECT count(*) AS n FROM tasks_walked w
          JOIN tasks_tasks t ON t.id = w.task AND t.epoch = w.epoch
            AND (t.ended IS NULL OR t.end_state = 'failed')
          WHERE w.add_key = ${add} AND w.row = 'list' AND w.state = 'open'
            AND COALESCE(json_extract(w.data, '$.toEnd'), 0) <> 1`,
        (r) => (r[0]?.n ?? 0) > 0,
      ),

    // The same for a list, whichever add's walk it is.
    listingInList: (list: ItemKey) =>
      Effect.map(
        sql<{ n: number }>`SELECT count(*) AS n FROM tasks_walked w
          JOIN tasks_tasks t ON t.id = w.task AND t.epoch = w.epoch
            AND (t.ended IS NULL OR t.end_state = 'failed')
          WHERE w.list_site = ${list.site} AND w.list_id = ${list.id} AND w.row = 'list'
            AND w.state = 'open' AND COALESCE(json_extract(w.data, '$.toEnd'), 0) <> 1`,
        (r) => (r[0]?.n ?? 0) > 0,
      ),

    // The entries that lead to a nested list an add's walk failed to list,
    // until it is walked again: a list the site says is gone isn't one, nor
    // is one a walk of the same add listed, nor one of a cancelled walk.
    notWalkedOfAdd: (add: string) =>
      Effect.map(
        sql<{
          entry: string;
        }>`SELECT DISTINCT w.entry FROM tasks_walked w
          JOIN tasks_tasks t ON t.id = w.task AND t.end_state IS NOT 'cancelled'
          WHERE w.add_key = ${add} AND w.row = 'list' AND w.state = 'failed' AND w.entry <> ''
            AND COALESCE(json_extract(w.data, '$.gone'), 0) <> 1
            AND NOT EXISTS (SELECT 1 FROM tasks_walked o
              WHERE o.add_key = w.add_key AND o.row = 'list' AND o.state <> 'failed'
                AND o.list_site = w.list_site AND o.list_id = w.list_id)`,
        (rows) => rows.map((r) => r.entry),
      ),

    // The same for the nested lists whose entry is in a list, none of them
    // listed by a walk of any add.
    notWalkedInList: (list: ItemKey) =>
      Effect.map(
        sql<{
          entry: string;
        }>`SELECT DISTINCT w.entry FROM tasks_walked w
          JOIN tasks_tasks t ON t.id = w.task AND t.end_state IS NOT 'cancelled'
          WHERE json_extract(w.data, '$.parent.site') = ${list.site}
            AND json_extract(w.data, '$.parent.id') = ${list.id}
            AND w.row = 'list' AND w.state = 'failed' AND w.entry <> ''
            AND COALESCE(json_extract(w.data, '$.gone'), 0) <> 1
            AND NOT EXISTS (SELECT 1 FROM tasks_walked o
              WHERE o.row = 'list' AND o.state <> 'failed'
                AND o.list_site = w.list_site AND o.list_id = w.list_id)`,
        (rows) => rows.map((r) => r.entry),
      ),

    // The lists an add walked, oldest first: those its decisions are about
    // and those its unended walks list now.
    listsOf: (add: string) =>
      Effect.map(
        sql<{ list_site: string; list_id: string }>`
          SELECT list_site, list_id FROM (
            SELECT list_site, list_id, min(at) AS at FROM tasks_decisions
              WHERE add_key = ${add} GROUP BY list_site, list_id
            UNION ALL
            SELECT list_site, list_id, NULL AS at FROM tasks_walked
              WHERE add_key = ${add} AND row = 'list')
          GROUP BY list_site, list_id ORDER BY min(at) IS NULL, min(at)`,
        (rows) => rows.map((r) => keyOf(r.list_site, r.list_id)),
      ),

    // The walk's steps for the list task's record, in listing order: each
    // list's listing (its own list's first), with whether it is over or
    // failed, then each entry probe, at most `limit`.
    walkSteps: (task: string, epoch: number, limit = 100) =>
      Effect.map(
        sql<{
          entry: string;
          row: string;
          state: string;
        }>`SELECT entry, row, state FROM tasks_walked
          WHERE task = ${task} AND epoch = ${epoch} AND (row = 'list' OR state = 'probing'
            OR (state = 'shown' AND json_extract(data, '$.probe') = 1))
          ORDER BY row = 'entry', seq LIMIT ${limit}`,
        (rows) =>
          rows.map((r) => ({
            ref: {
              task,
              epoch,
              kind: "probe",
              ...(r.entry === "" ? {} : { on: r.entry }),
            } satisfies StepRef as StepRef,
            listing: r.row === "list",
            state:
              r.row === "entry" || r.state === "open"
                ? ("open" as const)
                : r.state === "failed"
                  ? ("failed" as const)
                  : ("done" as const),
          })),
      ),

    // A kept decision's task found its link is a list, which it walks.
    noteWalks: (task: string, list: ItemKey) =>
      Effect.gen(function* () {
        for (const r of yield* sql<{ entry: string }>`UPDATE tasks_decisions
          SET walks_site = ${list.site}, walks_id = ${list.id} WHERE task = ${task} RETURNING entry`) {
          yield* library.became(r.entry, list, yield* now);
          yield* library.entryChanged(r.entry);
        }
      }),

    // A kept decision's parts and kind, once its task passed `begin`.
    noteParts: (task: string, kind: string, parts: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        for (const r of yield* sql<{ entry: string }>`UPDATE tasks_decisions
          SET made = ${kind}, parts = ${JSON.stringify(parts)} WHERE task = ${task} RETURNING entry`)
          yield* library.entryChanged(r.entry);
      }),

    // A `list` intent on the list task's which-entries question: how far
    // its asking list lists, which decides nothing, a List more never
    // cutting short a List all that lists on; and a failed page is listed
    // again.  False when no such question is open.
    look: (task: string, to: number | "all" | "stop") =>
      writing(task, (added) =>
        Effect.gen(function* () {
          const c = yield* deps.context(task);
          if (c === undefined || c.ended) return false;
          const l = (yield* pageList(c)) ?? (yield* askingList(c));
          if (l === undefined) return false;
          if ((yield* entriesAsked(c, keyOf(l.list_site, l.list_id)))?._tag !== "which")
            return false;
          const was = listDataOf(l);
          const { failed: _f, look = {}, ...data } = was;
          const { stop: _s, ...going } = look;
          yield* setListData(l, {
            ...data,
            looked: (data.looked ?? 0) + 1,
            look:
              to === "all"
                ? { ...going, all: true }
                : to === "stop"
                  ? { ...look, stop: true }
                  : listingAll(was)
                    ? look
                    : { to, fill: Math.min(to, (data.reach ?? 0) + c.loadLimit) },
          });
          yield* settle(c, (yield* listRowOf(c.task, c.epoch, l.entry))!, added);
          return true;
        }),
      ),

    // Whether Download the rest names a list the walk knows: one it has
    // listed, or a list entry Library knows.
    hasRest: (c: WalkContext, entry?: string) =>
      Effect.map(restTarget(c, entry), (t) => t !== undefined),
    // Download the rest of one list (its entry, or the task's own list),
    // asked at `at`: the add's budget for it is lifted, and the walk lists
    // it on, through a pause asked before (`ListData.restAt`), or, with no
    // row for it yet, once it reaches it (`ListData.restsBelow`), since the
    // person asked it of this walk whether or not the walk got there yet.
    rest: (c: WalkContext, at: number, entry?: string) =>
      writing(c.task, () =>
        Effect.gen(function* () {
          const t = yield* restTarget(c, entry);
          if (t === undefined) return;
          const { l, list } = t;
          yield* sql`
            INSERT INTO tasks_budgets (add_key, list_site, list_id, budget)
            VALUES (${c.add}, ${list.site}, ${list.id}, NULL)
            ON CONFLICT (add_key, list_site, list_id) DO UPDATE SET budget = NULL, closed = 0`;
          if (l === undefined) {
            const own = entry === undefined ? undefined : yield* listRowOf(c.task, c.epoch, "");
            if (own === undefined) return;
            const data = listDataOf(own);
            yield* setListData(own, {
              ...data,
              restsBelow: { ...data.restsBelow, [entry!]: at },
            });
            return;
          }
          const stopped = l.state === "stopped";
          yield* setListData(
            l,
            { ...listDataOf(l), restAt: at, one: false, ...(stopped ? { noticed: false } : {}) },
            stopped ? "open" : undefined,
          );
          // Its kept_first goes as it lists on: the notice's own params.
          if (stopped)
            yield* deps.dismiss(c.task, c.epoch, "kept_first", {
              entry: l.entry === "" ? undefined : l.entry,
            });
        }),
      ),

    // A restart's new epoch carries the walk over: every list row (a list
    // listed to its end, or one that changes at each listing, from its top
    // again), the rows not decided yet, unscreened, and those kept whose
    // tasks are still to make, each list marked
    // `carried` with the site filters they were listed under.  The old
    // epoch's rows go.
    restarted: (task: string, from: number, to: number) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const kinds = new Map<string, string | undefined>();
          for (const l of yield* listRowsOf(task, from)) {
            const data = listDataOf(l);
            kinds.set(JSON.stringify([l.list_site, l.list_id]), data.header?.kind);
            const fresh =
              l.state === "ended" || l.state === "bounded" || data.header?.changes === true;
            const {
              listing: _listing,
              toEnd: _toEnd,
              answered: _answered,
              noticed: _noticed,
              refused: _refused,
              unrecognized: _unrecognized,
              trail: _trail,
              listed: _listed,
              look: _look,
              looked: _looked,
              failed: _failed,
              bound: _bound,
              relist: _relist,
              judged: _judged,
              libUnder: _libUnder,
              heard: _heard,
              ...kept
            } = data;
            yield* sql`
              INSERT OR IGNORE INTO tasks_walked (task, add_key, epoch, row, list_site, list_id, entry, seq, position, state, data)
              VALUES (${task}, ${l.add_key}, ${to}, 'list', ${l.list_site}, ${l.list_id}, ${l.entry}, ${l.seq},
                ${l.position}, 'open',
                ${JSON.stringify({ ...kept, carried: true, ...(fresh || data.listing === undefined ? {} : { listing: data.listing }) } satisfies ListData)})`;
          }
          for (const r of yield* entryRowsOf(task, from)) {
            const d = rowDataOf(r);
            const { outcome: _o, probe: _p, ...undecided } = d;
            const kind = kinds.get(JSON.stringify([r.list_site, r.list_id]));
            // Judged afresh, as after a sign-in, but one kept already.
            const kept: RowData = decidedRow(r)
              ? d
              : { ...undecided, row: yield* asListed(d.row, kind) };
            yield* sql`
              INSERT OR IGNORE INTO tasks_walked (task, add_key, epoch, row, list_site, list_id, entry, seq, position, state, data)
              VALUES (${task}, ${r.add_key}, ${to}, 'entry', ${r.list_site}, ${r.list_id}, ${r.entry}, ${r.seq},
                ${r.position}, ${decidedRow(r) ? r.state : "unscreened"}, ${JSON.stringify(kept)})`;
            // The whole offer its listing gave stays its look-up.
            if (kept.probed !== undefined)
              yield* sql`INSERT OR IGNORE INTO tasks_walked_probes
                (task, epoch, row, list_site, list_id, entry, offer, fetch)
                SELECT task, ${to}, row, list_site, list_id, entry, offer, fetch
                FROM tasks_walked_probes
                WHERE task = ${task} AND epoch = ${r.epoch} AND row = 'entry'
                  AND list_site = ${r.list_site} AND list_id = ${r.list_id} AND entry = ${r.entry}`;
          }
          yield* sql`DELETE FROM tasks_walked WHERE task = ${task} AND epoch < ${to}`;
          leaving.add(task);
        }),
      ),

    // The walk ended with its task: each list it walked counts its open
    // days, and its Download the rest passes no pause any more.
    walkEnded: (task: string, epoch: number) =>
      Effect.gen(function* () {
        yield* countDays(task, epoch);
        yield* sql`UPDATE tasks_walked SET data = json_remove(data, '$.restAt', '$.restsBelow')
          WHERE task = ${task} AND epoch = ${epoch} AND row = 'list'
            AND (json_extract(data, '$.restAt') IS NOT NULL
              OR json_extract(data, '$.restsBelow') IS NOT NULL)`;
      }),
    // An item entry whose listing gave it no date takes the one its own
    // task's look-up found, and its day's count at once: a listing that
    // dates no row (a channel's Shorts tab) can't order a day, and the walk
    // whose end would count it has usually ended.  Never changes a date the
    // entry has.
    entryLookedUp: (task: string, date: string | undefined) =>
      Effect.gen(function* () {
        if (date === undefined) return;
        const d = yield* decisionOfTask(task);
        if (d === undefined || d.is_list !== 0) return;
        // Its list dates it as it judges it, and counts its day in turn.
        const [judging] = yield* sql`SELECT 1 FROM tasks_tasks WHERE id = ${task} AND to_judge = 1`;
        if (judging !== undefined) return;
        if ((yield* library.entry(d.entry))?.numbers.date !== undefined) return;
        const numbers = yield* library.fillEntry(d.entry, { date });
        if (numbers?.date !== undefined)
          yield* library.fixDay(keyOf(d.list_site, d.list_id), numbers.date.day);
      }),
    // The entries any walk of `task` turned away `wrong_kind`, as Library's
    // entry ids.  Ids go no further than the core.
    wrongKindOf,
    // Those of them for Tasks to take again as the kind they have
    // (`TaskPatch.again`): all but those a standing add an earlier press
    // made takes (`againTaken`), the ones `walkComplete`'s notice counts, so
    // the edit takes exactly the entries the notice counted.
    // Records `add` as one the list task's `again` edit made, in the task's
    // add's facts (`again`, by task), which `againTaken` reads.  Appended in
    // the row as it stands, since a press on another list task of the add
    // may record one meanwhile.
    tookAgain: (task: string, add: string) =>
      Effect.asVoid(sql`UPDATE tasks_adds SET facts = json_set(facts, '$.again.' || ${task},
        json_insert(coalesce(json_extract(facts, '$.again.' || ${task}), json('[]')), '$[#]', ${add}))
        WHERE key = (SELECT add_key FROM tasks_tasks WHERE id = ${task})`),
    wrongKindLeft: (task: string) =>
      Effect.gen(function* () {
        const taken = yield* againTaken(task);
        return (yield* wrongKindOf(task)).filter((e) => !taken.has(e));
      }),

    // The walk is complete: it ends, and notices on its task count what
    // it turned away, each decided on its own.
    // `entries_wrong_kind`: the entries any walk of the task turned away
    // `wrong_kind`, since a decision is written once, in the epoch that
    // first judged the entry, so a Retry's walk decides none of them again
    // and a walk that broke midway never reaches here; less those a
    // standing add its `again` edit made takes (`againTaken`), and none
    // when they take them all.  It gives what they
    // lack, where they all lack the same, else the kind asked, and the kinds
    // they have, whether or not the walk kept others; `keptNone` says no
    // walk of the task ever added a task.  Its fix, in both cases, is the
    // `again` edit, which takes exactly the entries counted here.
    // `nothing_kept`: when no walk of the task ever added a task while
    // filters turned entries away, those entries and the filters, in the
    // order they first turned one away, whatever the nesting.  Only entries
    // a filter turned away count, never `wrong_kind`, `not_picked`,
    // `before_start` or undecided ones.  Its fix is the filter edit, which
    // offers the list again.
    // `only_previews`: when no walk of the task ever added a task and the
    // site gives only a preview of results of it (`preview_only`), those
    // results, unless an answer left one out or the paste's own link takes one.
    // `kept_unsaid`: the entries any walk of the task kept that a filter
    // couldn't judge, since neither their listing nor their look-up says what
    // it reads, and those filters, in the order they judge; whatever the kind
    // or the nesting.  No fix: a filter that turned them away would leave
    // out every entry of a site that never says it.
    // Why: under Music, a channel with no Releases tab ended Done with
    // nothing and no word why, and a Retry can't help, since its decisions
    // are final; under the default video kind, so did an album of songs.
    walkComplete: (c: WalkContext) =>
      Effect.gen(function* () {
        yield* countDays(c.task, c.epoch);
        // The site's word for the entries `which` finds among this walk's
        // decisions, when it is one: items that sit in lists with the same
        // word, never a list turned away (a channel's tabs, a search's
        // channels), which are items.
        const wordOf = (which: Statement.Fragment) =>
          Effect.gen(function* () {
            const from = yield* sql<{ is_list: number; list_site: string; list_id: string }>`
              SELECT DISTINCT is_list, list_site, list_id FROM tasks_decisions
              WHERE add_key = ${c.add} AND walk_task = ${c.task} AND ${which}`;
            const lists = yield* listRowsOf(c.task, c.epoch);
            const words = new Set(
              from.map((d) => {
                const l = lists.find((x) => x.list_site === d.list_site && x.list_id === d.list_id);
                return d.is_list === 1 || l === undefined
                  ? "items"
                  : entryWordOfList(l, listDataOf(l));
              }),
            );
            return words.size === 1 ? [...words][0]! : "items";
          });
        const turnedAwayAs = (code: string) =>
          sql`decision = 'turned_away' AND json_extract(reason, '$.code') = ${code}`;
        // A kept list entry counts as kept too when another walk of the add
        // walks its list, or walked it and kept entries in it, so this one
        // added nothing for it.
        const added = yield* sql`SELECT 1 FROM tasks_decisions d
          WHERE d.add_key = ${c.add} AND d.walk_task = ${c.task}
            AND (d.task IS NOT NULL OR (d.decision = 'kept' AND d.is_list = 1
              AND NOT EXISTS (SELECT 1 FROM tasks_walked w WHERE w.task = ${c.task}
                AND w.epoch = ${c.epoch} AND w.row = 'list'
                AND w.list_site = d.leads_site AND w.list_id = d.leads_id)
              OR EXISTS (SELECT 1 FROM tasks_decisions o WHERE o.add_key = d.add_key
                AND o.list_site = d.leads_site AND o.list_id = d.leads_id
                AND o.walk_task <> ${c.task} AND o.decision = 'kept')))
          LIMIT 1`;
        const taken = yield* againTaken(c.task);
        const wrong = (yield* sql<{ entry: string; params: string }>`
          SELECT entry, json_extract(reason, '$.params') AS params FROM tasks_decisions
          WHERE add_key = ${c.add} AND walk_task = ${c.task}
            AND decision = 'turned_away' AND json_extract(reason, '$.code') = 'wrong_kind'
          ORDER BY walk_epoch DESC, at DESC`).filter((w) => !taken.has(w.entry));
        if (wrong.length > 0) {
          const ps = wrong.map((w) => JSON.parse(w.params) as { kind: string; has: Array<string> });
          const lacked = new Set(ps.map((p) => p.kind));
          yield* deps.notice(c.task, c.epoch, "entries_wrong_kind", {
            count: wrong.length,
            kind: lacked.size === 1 ? ps[0]!.kind : c.plan.kind.value,
            has: [...new Set(ps.flatMap((p) => p.has))].sort(),
            keptNone: added.length === 0,
            entryWord: yield* wordOf(turnedAwayAs("wrong_kind")),
          });
        }
        const unsaid = yield* sql<{ unsaid: string; n: number }>`
          SELECT unsaid, count(*) AS n FROM tasks_decisions
          WHERE add_key = ${c.add} AND walk_task = ${c.task} AND unsaid IS NOT NULL
          GROUP BY unsaid`;
        if (unsaid.length > 0) {
          const by = new Set(unsaid.flatMap((u) => JSON.parse(u.unsaid) as ReadonlyArray<string>));
          yield* deps.notice(c.task, c.epoch, "kept_unsaid", {
            count: unsaid.reduce((n, u) => n + u.n, 0),
            filters: itemEntryKeys.filter((k) => by.has(k)),
            entryWord: yield* wordOf(sql`unsaid IS NOT NULL`),
          });
        }
        if (added.length > 0) return;
        const reasons = new Map(
          (yield* sql<{ code: string; site: string; n: number }>`
            SELECT json_extract(reason, '$.code') AS code, min(leads_site) AS site, count(*) AS n
            FROM tasks_decisions
            WHERE add_key = ${c.add} AND walk_task = ${c.task} AND decision = 'turned_away'
            GROUP BY code`).map((r) => [r.code, r]),
        );
        const previews = reasons.get("preview_only");
        if (previews !== undefined && !reasons.has("not_picked") && !reasons.has("pasted_as"))
          yield* deps.notice(c.task, c.epoch, "only_previews", {
            site: previews.site,
            count: previews.n,
            entryWord: yield* wordOf(turnedAwayAs("preview_only")),
          });
        const away = yield* sql<{ filter: string; n: number }>`
          SELECT json_extract(reason, '$.params.filter') AS filter, count(*) AS n
          FROM tasks_decisions
          WHERE add_key = ${c.add} AND walk_task = ${c.task} AND decision = 'turned_away'
            AND json_extract(reason, '$.code') = 'filter'
          GROUP BY filter ORDER BY min(at), min(position)`;
        if (away.length === 0) return;
        yield* deps.notice(c.task, c.epoch, "nothing_kept", {
          count: away.reduce((n, a) => n + a.n, 0),
          filters: away.map((a) => a.filter),
          entryWord: yield* wordOf(turnedAwayAs("filter")),
        });
      }),

    // A list task's own layer: its one home, from when the task first
    // became a list's (`adopt`), which its entries' tasks read as their
    // `list` layer (ARCHITECTURE.md, Lists, "An entry's task") and which
    // stays, after the task goes, until its add goes.  `home`: whether the
    // layer lives here, so the task's edits write it here (`setLayer`).
    // `saved`: Tasks' markers beside it, stored as Tasks wrote them.
    layerOf: (task: string) =>
      Effect.map(
        sql<{
          layer: string | null;
          saved: string | null;
        }>`SELECT layer, saved FROM tasks_list_layers WHERE task = ${task}`,
        (r) =>
          r[0] === undefined
            ? { home: false as const }
            : {
                home: true as const,
                layer: parse<Obj>(r[0].layer),
                saved: r[0].saved,
              },
      ),
    setLayer: (task: string, layer: Obj | undefined, saved: string | null, at: Micros) =>
      sql`UPDATE tasks_list_layers SET layer = ${layer === undefined ? null : JSON.stringify(layer)},
        layer_at = ${layer === undefined ? null : at},
        saved = ${saved} WHERE task = ${task}`,
    setSaved: (task: string, saved: string | null) =>
      sql`UPDATE tasks_list_layers SET saved = ${saved} WHERE task = ${task}`,
    // The task became a list's: its own layer moves here, its markers with it.
    adopt: (
      task: string,
      add: string,
      layer: string | null,
      at: number | null,
      saved: string | null,
    ) =>
      sql`INSERT OR IGNORE INTO tasks_list_layers (task, add_key, layer, layer_at, saved)
        VALUES (${task}, ${add}, ${layer}, ${at}, ${saved})`,

    // What the list task left out, the commonest first (contract
    // `TaskRecord.leftOut`): the entries its walks turned away, and those a date
    // bound took out of the line undecided.
    leftOut: (task: string) =>
      Effect.map(
        sql<{
          code: string;
          filter: string | null;
          miss: string | null;
          kind: string | null;
          n: number;
        }>`
          SELECT reason ->> '$.code' AS code, reason ->> '$.params.filter' AS filter,
            reason ->> '$.params.miss' AS miss, reason ->> '$.params.kind' AS kind, count(*) AS n
          FROM (
            SELECT reason FROM tasks_decisions
            WHERE walk_task = ${task} AND decision = 'turned_away' AND is_list = 0
            UNION ALL
            SELECT min(l.reason) FROM tasks_left l JOIN tasks_tasks t ON t.id = l.list
            WHERE l.list = ${task} AND NOT EXISTS (SELECT 1 FROM tasks_decisions d
              WHERE d.add_key = t.add_key AND d.entry = l.entry)
            GROUP BY l.entry)
          GROUP BY 1, 2, 3, 4`,
        (rows) => {
          const by = new Map<string, { code: LeftOut; kind?: string; count: number }>();
          for (const r of rows) {
            const code = leftOutAs({ code: r.code, params: { filter: r.filter, miss: r.miss } });
            if (code === undefined) continue;
            const kind = code === "wrong_kind" && r.kind !== null ? { kind: r.kind } : {};
            const k = JSON.stringify([code, kind]);
            by.set(k, { code, ...kind, count: (by.get(k)?.count ?? 0) + r.n });
          }
          return [...by.values()].toSorted((a, b) => b.count - a.count);
        },
      ),
    // The entries a date bound took out of the line, which no add decided, by
    // why: of the lists of these adds, or of every one.
    leftUndecided: (adds?: ReadonlyArray<string>) =>
      Effect.map(
        sql<{ entry: string; reason: string }>`
          SELECT l.entry, l.reason FROM tasks_left l JOIN tasks_tasks t ON t.id = l.list
          WHERE (${adds === undefined ? null : JSON.stringify(adds)} IS NULL
              OR t.add_key IN (SELECT value FROM json_each(${JSON.stringify(adds ?? [])})))
            AND NOT EXISTS (SELECT 1 FROM tasks_decisions d
              WHERE d.add_key = t.add_key AND d.entry = l.entry)`,
        (rows) => new Map(rows.map((r) => [r.entry, JSON.parse(r.reason) as TurnedAway] as const)),
      ),
    // The list that took this download out of the line, what entry it was and
    // why; none for one that never left one, or whose list was removed.
    leftOf: (task: string) =>
      Effect.map(
        sql<{ list: string; entry: string; reason: string }>`
          SELECT list, entry, reason FROM tasks_left WHERE task = ${task}`,
        ([r]) =>
          r === undefined
            ? undefined
            : {
                list: r.list,
                entry: r.entry,
                reason: JSON.parse(r.reason) as { readonly code: string; readonly params: Obj },
              },
      ),
    // Those taken out of the line, or gone with their list, whose task a stop
    // of the core left there.
    leftBehind: Effect.map(
      sql<{ id: string }>`SELECT t.id FROM tasks_left l CROSS JOIN tasks_tasks t ON t.id = l.task
        UNION SELECT id FROM tasks_tasks WHERE to_judge = 2`,
      (rows) => rows.map((r) => r.id),
    ),
    // The unended tasks of the list task's files still to judge, which go with
    // it, since no one is left to judge them, and of those it left out that
    // are still to go.
    stillToJudge: (task: string) =>
      Effect.map(
        sql<{ id: string }>`SELECT t.id FROM tasks_decisions d JOIN tasks_tasks t ON t.id = d.task
          WHERE d.walk_task = ${task} AND t.to_judge = 1 AND t.ended IS NULL
          UNION ALL SELECT t.id FROM tasks_left l CROSS JOIN tasks_tasks t ON t.id = l.task
          WHERE l.list = ${task} AND t.ended IS NULL`,
        (rows) => rows.map((r) => r.id),
      ),
    // A task is about to be removed: a kept decision naming it says it
    // went, and whether it left a result.
    removing: (task: string, withResult: boolean) =>
      Effect.gen(function* () {
        // A list task going counts its lists' open days, so no entry's
        // delivery waits on a day only a later walk would count.
        yield* countDays(task);
        // An entry it kept whose task it never made is decided by none, so
        // another list of its add may still keep it.
        for (const r of yield* sql<{ entry: string }>`DELETE FROM tasks_decisions
          WHERE decision = 'kept' AND task IS NULL AND (add_key, entry) IN (
            SELECT add_key, entry FROM tasks_walked
            WHERE task = ${task} AND row = 'entry' AND state = 'kept')
          RETURNING entry`)
          yield* library.entryChanged(r.entry);
        const at = yield* now;
        for (const r of yield* sql<{ entry: string }>`UPDATE tasks_decisions SET removed = ${at},
          removed_with_result = ${withResult ? 1 : 0} WHERE task = ${task} AND removed IS NULL
          RETURNING entry`)
          yield* library.entryChanged(r.entry);
      }),

    // A removed task whose main output was still being delivered, so it
    // counted as made (`removing`), ended with none.  Tells the hub of each
    // entry whose decision changed and answers their adds.
    removedWithoutResult: (task: string) =>
      Effect.gen(function* () {
        const rows = yield* sql<{ add_key: string; entry: string }>`UPDATE tasks_decisions
          SET removed_with_result = 0
          WHERE task = ${task} AND removed_with_result = 1 RETURNING add_key, entry`;
        for (const r of rows) yield* library.entryChanged(r.entry);
        return rows.map((r) => r.add_key);
      }),
  };
};
export type Lists = ReturnType<typeof makeLists>;

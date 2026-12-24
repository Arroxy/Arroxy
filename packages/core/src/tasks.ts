// Tasks: what the user asked for and what's happening.  It owns adds,
// tasks, wants and each output's delivery; it works a task's steps out
// from what it knows, never storing them (ARCHITECTURE.md, Tasks, "Steps
// are worked out"); and it builds a task's, an add's and the queue's
// records from its own state, the Dispatcher's holds and Sites' progress.
//
// For the front: `add`, the writes and removals of tasks and adds,
// `preview`, which serves `plan`, and the records (`taskRecord`,
// `addRecord`), which answer a task's wait and actions, and an add's or a
// list's completeness and what no check has reached, from the Dispatcher's
// `lastHold` and `position` and Library's `state`.  For the Dispatcher:
// `offer`, which passes the step to the module that runs it
// (Library's `begin` first for a step that makes the main output; a link's
// probe, an entry probe included, and fetches to Sites; passes to Media)
// and answers `started`, a hold, or `ended` when the step finished at
// once, as `had` does, or `wait` while it looks at the step's work folder
// ("Looks").  It hides adds, wants, schedules, entry decisions,
// questions (what each holds, its rounds, its answer and Discard), pins,
// started values, editability and `copyOf`, the state machine, the pause
// rule and the verb table (verbs.ts), sets' reaches, each output's
// delivery and checks.
//
// A task is one link: the probe, the fetch of the main output's picks,
// each extra's own step (its subtitle tracks, its thumbnail, SponsorBlock's
// segments), Media's pass when the media needs one, Media's files of their
// own (subtitle files, the thumbnail as JPEG, the description, NFO) and the
// deliveries, each worked out from the offer, the files the epoch's steps
// recorded and how the steps that leave none ended.  Several steps of one
// task may run at once; an extra's never costs the media.  A rework epoch
// remakes a done task's media file from itself (ARCHITECTURE.md, Library,
// "Rework remakes").
// Wants are written on tasks, adds and the queue (ARCHITECTURE.md, Tasks,
// "Wants are stored on their own records"); the verbs that write them,
// and which apply to which task, are in verbs.ts.  A want's stamp on a
// task is written even when the value is unchanged, and a write through a
// set stamps each task it reaches as a write on that task would.  Why:
// only a stamp newer than an end or a hold acts, so a want written again
// acts on one that came since.
//
// Which choices a task reads (ARCHITECTURE.md, Choices, profiles and
// settings, "A task reads the profile's"), and on top the values its steps
// started with ("Started values", below).  One `editability` says, per
// choice, whether an edit changes it now, and `get`, `plan` and `edit` all
// read it.
//
// A task's question (questions.ts) is worked out with its steps
// (ARCHITECTURE.md, Questions, "A question holds back only the step that
// uses its answer"), and its answer is an edit like any other.

import { isPersonsClient } from "./asks.ts";
import * as os from "node:os";
import * as path from "node:path";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Latch,
  Option,
  References,
  Semaphore,
  Stream,
} from "effect";
import type { SqlClient } from "effect/sql";
import {
  actions,
  rankReasons,
  causeOfReason,
  suggestions,
  editability,
  failures,
  folderStates,
  holds,
  draftTurnedAway,
  ignored as ignoredCodes,
  needs,
  notices,
  reasons,
  inactive as inactiveCodes,
  skips,
  turnedAway,
  waits as waitCodes,
} from "@arroxy/contract/codes";
import { mark, oldestView, sameData, type Snapshot, startOf } from "./db.ts";
import { clearsWords, english, fixWords, said } from "./english.ts";
import { choiceMessages, settingFields } from "@arroxy/contract/values";
import type { FixSource } from "./signins.ts";
import { BUILT_IN_PREFIX, TaskSection as TaskSectionSchema } from "@arroxy/contract/base";
import { choiceOptions, noneKeys, profileHolds } from "@arroxy/contract/choices";
import { compareNames } from "@arroxy/contract/order";
import type { remakeNotBuilt } from "@arroxy/contract/plan";
import { asEntry } from "@arroxy/engine/files";
import type { Chapter, Container, Kept as KeptStretch } from "@arroxy/engine/processor";
import {
  bytesOf,
  counted,
  type Fetched,
  type ListHeader,
  type ListKind,
  type Offer,
  type Pick as FetchPick,
  type ThumbnailPick,
} from "@arroxy/engine/values";
import type { Dispatcher, Lane, Offered, Reply } from "./dispatcher.ts";
import { type Files, isFull, isOffline, orOffline } from "./files.ts";
import {
  folderFailure,
  type FolderState,
  folderOffline,
  type Host,
  joinRecorded,
  slotKey,
} from "./host.ts";
import { type Change, type Hub, isBehind, itemKeyOf, itemOfKey } from "./hub.ts";
import { meant, randomId } from "./ids.ts";
import {
  type Added,
  answeredHowMany,
  itemOffer,
  type EntriesAsked,
  type ListPick,
  type ListQuestion,
  type Lists,
  makeLists,
  offerSaid,
  type NewEntryTask,
  foldMissing,
  probeEnd,
  type Size,
  type SizeOk,
  sized,
  capped,
  sizeCovered,
  sumSizes,
  type WalkContext,
  type WalkStep,
} from "./lists.ts";
import {
  type Delivered,
  type DeliveredToList,
  type DeliveryFile,
  type DeliveryRequest,
  type Duplicates,
  type EntryNumbers,
  type ItemKey,
  type Landed,
  type Library,
  type ListTarget,
  mayOpen,
  type ReplaceAnswer,
  type ResultRecord,
  type MadeFrom,
} from "./library.ts";
import {
  asksFor,
  bytesCame,
  cannotGoOn,
  givenLink,
  goesOn,
  linkRefused,
  type LinkState,
  linkStopped,
  newLinkRefused,
  onItsOwn,
  personAsks,
  type RefusedLink,
  restartedLink,
  startsOver,
  type StartOverWhy,
} from "./link-state.ts";
import { offerOfResult } from "./actions.ts";
import {
  audioContainers,
  fits as containerFits,
  holdsCover,
  holdsLoudnessTags,
  videoContainers,
} from "./containers.ts";
import { alsoOf, didOf, offAlsoOf, outcomeOf, packagesOnly, rewritesSound } from "./kindUses.ts";
import {
  albumArtistOf,
  type Made as MadeFiles,
  madeByPass,
  type Media,
  type PassEnded,
  type PassInput,
  passes,
  type Split,
  type SplitInput,
} from "./media.ts";
import { artistLine } from "./media-text.ts";
import {
  type NamingPlan,
  type OutputFacts,
  type OutputKey,
  outputKeyOf,
  outputKeys,
  outputMakers,
} from "./media-outputs.ts";
import {
  filledChapters,
  keptOf as keptStretches,
  orderSegments,
  type Segment as CutSegment,
  shiftChapters,
} from "./media-cuts.ts";
import {
  contractStepOf,
  type Ended,
  type Failed,
  goneAt,
  type Hold,
  type Progress,
  nameOf,
  refOf,
  type ReworkRefused,
  type StepKey,
  type StepKind,
  stepKinds,
  type StepRef,
  stepId,
} from "./model.ts";
import { numbered, type Segment } from "./names.ts";
import { placeOfToken, tokenOf } from "./page-token.ts";
import {
  type Homes,
  isBuilt,
  builtChoices,
  judge as judgeQuality,
  endsEarly,
  entryMaker,
  forEntry,
  readsFrom,
  listFileChoice,
  walkChoice,
  listTaskChoice,
  type Known,
  type OriginList,
  listType as listTypeOf,
  takesList,
  type Layers,
  listPrompts,
  aboutOneInput,
  budgetOf,
  type Change as ChangeRow,
  changes as changeRows,
  namesPath,
  ofOneLink,
  oneInputKeys,
  pathChoices,
  lackedOf,
  madeFrom,
  wrongKindParams,
  type PartWhy,
  type Plan,
  type Refusal,
  type PlannedOutput,
  type PlannedStep,
  type Prompt,
  type Reader,
  walkReaders,
  readerOf,
  resolve,
  soundTracksOf,
  type ExactFormats,
  type Source,
  sampleItem,
  sampleOffer,
  subtitleLanguages,
  subtitlesWrite,
  walkKeys,
  strip,
  subtitlesHeld,
  tracksRule,
  canon,
  decides,
  gives,
  isNone,
  joinLayers,
  turnedOff,
  same,
  convertCodecOf,
  convertsPicture,
  copyFileOf,
  planSize,
} from "./planner.ts";
import { pictureSize } from "./ranking.ts";
import { type Entries, makeEntries } from "./entries.ts";
import {
  type Asked,
  decidedWhere,
  leftToPerson,
  decidesTask,
  listQuestionOf,
  makeRounds,
  type Missing,
  missingOf,
  questionOf,
  pickedOf,
  savedAnswerOf,
} from "./questions.ts";
import {
  resetToolAction,
  type Settings,
  type SettingsLayers,
  type SettingKey,
  shippedSettings,
  typesDiffer,
} from "./settings.ts";
import { STARTING_PROFILE } from "./shipped.ts";
import { isOwnTool } from "./tools.ts";
import {
  type FetchData,
  type Probed,
  type Recognized,
  type Segments,
  type LookedAgain,
  type OwnEnded,
  type SiteEnded,
  type SiteOffer,
  type Sites,
  resourceOf,
  siteName,
  siteKeysOf,
  siteKeyOfWord,
} from "./sites.ts";
import type { PlayRefusal, PlayTask, PlaybackPaths, Playing } from "./playing.ts";
import { isDownloaded, isNote } from "./partials.ts";
import { makeBatch, unsizedOf, type Waits, waitingOf, type Weighed } from "./progress.ts";
import { holdView as holdViewOf, type Mover } from "./hold-view.ts";
import { fromRfc3339, now, rfc3339, type Micros } from "./time.ts";
import type { Downloaded } from "./uses.ts";
import {
  type Facts,
  isCancelling,
  isEnded,
  live,
  pausedBy,
  type PausedBy,
  type TaskState,
  type TaskWant,
  type Verb,
  type VerbCode,
  verbOf,
  verbs,
  verbsFor,
} from "./verbs.ts";
import {
  type DeleteFacts,
  deletesMark,
  deletesMarkOver,
  deletingParts,
  namingTask,
} from "./deletes.ts";

type TaskSection = typeof TaskSectionSchema.strict.Type;
// Downloads' sections in their display order, the contract enum's, which
// the queue's record counts them in.
const sectionOrder = TaskSectionSchema.strict.literals;
// The section a task sits in (ARCHITECTURE.md, Waits, "The core puts each
// task in one section"); `headed`: a list's task its entries' tasks stand
// for (`headedWhere`).
const sectionOf = (t: {
  readonly quiet: boolean;
  readonly needsPerson: boolean;
  readonly ended: boolean;
  readonly headed: boolean;
  readonly paused: boolean;
  readonly started: boolean;
}): TaskSection | undefined =>
  t.quiet
    ? undefined
    : t.needsPerson
      ? "needsYou"
      : t.ended
        ? t.headed
          ? undefined
          : "done"
        : t.paused
          ? "paused"
          : t.started
            ? "downloading"
            : "inLine";
type Json = unknown;
type Obj = { readonly [k: string]: Json };
type Path = ReadonlyArray<string | number>;

export interface Session {
  readonly device: string;
  readonly client: string;
  // One per connection, made by the daemon: what a watch or caller look-up
  // is bound to so it ends with the session that made it.  Absent for a
  // session no daemon opened.
  readonly id?: string;
  // The agent app's own name, which an MCP session's client gives.
  readonly agent?: string;
}
// The add filters Tasks answers (contract `AddWhere`); the front refuses
// the others as not built.
export interface AddSet {
  readonly ids?: ReadonlyArray<string>;
  readonly list?: ReadonlyArray<ItemKey>;
  readonly device?: ReadonlyArray<string>;
  readonly offersDownload?: boolean;
}
export const addSetFields: ReadonlySet<string> = new Set<keyof AddSet>([
  "ids",
  "list",
  "device",
  "offersDownload",
]);

// A look-up add, `a` (SQL) (ARCHITECTURE.md, Adds and subscriptions, "A
// look-up is an add marked so").  The fact on an add that isn't
// interactive marks nothing, so no task waits for an answer that never
// comes.  Never NULL, so its negation holds for every other add.  The
// add's own layer need not set `"*"`: a look-up asks unless an answer wrote
// another value there (`lookUpLayer`).
const lookUpAdd = `json_extract(a.facts, '$.lookUp') IS 1
  AND coalesce(json_extract(a.choices, '$."*"'), 'ask') = 'ask'`;
// The choices a look-up add (`facts.lookUp`) reads as its own layer: what
// the core sets for a look-up, under the client's own `choices`, which
// alone the add stores.
const lookUpLayer = (choices: Obj | undefined): Obj => ({
  itemOrList: "list",
  "*": "ask",
  ...choices,
});
// A top-level task, `t` (SQL), not one an answer added; of a look-up add,
// a look-up's task.
const topTask = `NOT EXISTS (SELECT 1 FROM tasks_decisions d WHERE d.task = t.id)`;
const lookUpTop = `${lookUpAdd} AND ${topTask}`;
// A top-level task that no answer beyond item or list decided yet: of a
// look-up add, it stays queued until then, and its add's Download covers
// it.
const undecidedTop = `${topTask} AND NOT ${decidedWhere("t.id")}`;
const lookingUpWhere = `${lookUpAdd} AND ${undecidedTop}`;
// A device keeps one look-up per holder: the paste, the add bar's, which
// has the ticks, the set-aside, Undo and the figures; and each session one
// of the player's or one of a caller's (a CLI's or an agent's), which have
// only the quiet wait, Download and removal (ARCHITECTURE.md, Adds and
// subscriptions).  Absent, it is the paste's.
const holderOf = (alias: string) => `coalesce(json_extract(${alias}.facts, '$.holder'), 'paste')`;
// The holders a session holds, which end with it.
type Holder = "paste" | SessionHolder;
type SessionHolder = "watch" | "caller";
const sessionHeld = (alias: string) =>
  `json_extract(${alias}.facts, '$.holder') IN ('watch', 'caller')`;
/**
 * Whether a look-up from this kind of client goes to its device's paste:
 * a person's own client's (`isPersonsClient`, an allow-list, since
 * ClientKind is open).  Any other client's look-up is its caller's, held by
 * its session.
 */
export const keepsPaste = isPersonsClient;
// The session a watch or caller look-up is bound to: two windows of one
// device each keep their own, so a second never takes the first's Download away.
const watchSession = (alias: string) => `json_extract(${alias}.facts, '$.session')`;
const pasteAdd = `${lookUpAdd} AND ${holderOf("a")} = 'paste'`;
const pasteLookingUp = `${pasteAdd} AND ${undecidedTop}`;
// Of a look-up add, one waiting for its Download: still looked up,
// covered by no Download yet, and unended or failed, since a failed one
// then needs a person rather than waiting quietly.  The Download covers
// the ticked ones and removes the unticked ones (`untickedOf`).
const waitingTask = `(t.ended IS NULL OR t.end_state = 'failed') AND t.covered IS NULL
  AND ${undecidedTop}`;
const coverableTask = `${waitingTask} AND t.unticked IS NULL`;
const coverableWhere = `${lookUpAdd} AND ${coverableTask}`;
// An add that is no paste set aside nor on its way out, `a` (SQL): every
// read of a device's paste goes through it (tasks.ts, "A paste set aside").
// Nor one a newer paste of its device replaces: the replace (`clearPasteOf`)
// removes or sets it aside under its tasks' locks after the new paste is
// stored, and until then no reader may see both.  So an add's place in its
// device's paste depends on newer adds: whoever tells of a change that
// makes an add a paste waiting, or no longer one, tells of the older
// pastes it hides or shows again too.  Asked only of a paste
// waiting, and only of the adds stored after it, by rowid, so a read over
// every add the device made looks at a few.
const livePasteAdd = `a.removing IS NOT 1 AND a.shelved_until IS NULL
  AND (NOT (${lookUpAdd}
      AND EXISTS (SELECT 1 FROM tasks_tasks t WHERE t.add_key = a.key AND ${waitingTask}))
    OR NOT EXISTS (SELECT 1 FROM tasks_adds n WHERE n.rowid > a.rowid AND n.device IS a.device
    AND n.removing IS NOT 1 AND n.shelved_until IS NULL
    AND json_extract(n.facts, '$.lookUp') IS 1 AND ${holderOf("n")} = 'paste'
    AND coalesce(json_extract(n.choices, '$."*"'), 'ask') = 'ask'
    AND EXISTS (SELECT 1 FROM tasks_tasks t WHERE t.add_key = n.key AND ${waitingTask})))`;
// A paste waiting for its Download, `a` (SQL): a look-up add not on its way
// out with a task waiting for it, ticked or not, so a paste whose every link
// is unticked still shows; it offers Download (`acceptActions`) while one
// of them is ticked.
const offersDownloadWhere = `${livePasteAdd} AND ${pasteAdd}
  AND EXISTS (SELECT 1 FROM tasks_tasks t WHERE t.add_key = a.key AND ${waitingTask})`;
// One that waits quietly, a row of its add's paste (`quietLookUp`), until
// Download, an answer or its removal (ARCHITECTURE.md, Adds and
// subscriptions, "A look-up is an add marked so"): its add's Download
// takes it out of the quiet wait though its question hasn't opened yet.
// Cancel never applies to it, since cancelled it would stay quiet in no
// section: its Remove clears the row.
const quietWhere = `t.covered IS NULL
  AND EXISTS (SELECT 1 FROM tasks_adds a WHERE a.key = t.add_key AND ${lookingUpWhere})`;
// A list's task done or cancelled whose walk kept an entry as a task, `t`
// (SQL): those tasks stand for it in Downloads, from its own entry decisions,
// which are final, so removing the tasks never brings it back.
const headedWhere = `(t.end_state IN ('done', 'cancelled') AND EXISTS (SELECT 1 FROM tasks_decisions d
  WHERE d.walk_task = t.id AND d.decision = 'kept' AND d.task IS NOT NULL))`;
// A task in the section `done`, `t` (SQL), as `sectionOf` puts an ended one.
const inDoneWhere = `(t.end_state IN ('done', 'cancelled') AND NOT (${quietWhere})
  AND NOT ${headedWhere})`;
// A task of the open paste of the device `?`, `t` (SQL): a
// top-level task of one of its look-up adds not on its way out, no answer
// beyond item or list having decided it, covered by no Download, not ended
// or being cancelled, as the paste bar shows it waiting for Download (an
// add with one offers Download).  A look-up the device makes replaces
// the paste (`clearPasteOf`).
const pasteWhere = `t.ended IS NULL AND t.want IS NOT 'cancelled' AND t.covered IS NULL
  AND EXISTS (SELECT 1 FROM tasks_adds a WHERE a.key = t.add_key AND ${livePasteAdd}
    AND a.device = ? AND ${pasteLookingUp})`;
// A Download again, kept until the task's item is known (`copyOnceKnown`),
// with the duplicates choice that stood as it was sent: another one by then
// was chosen since, and wins.
interface Copies {
  readonly duplicates: unknown;
}
// A task's mark once its add's Download covered it (`tasks_tasks.covered`),
// which its own deciding answer clears, so a restart keeps it: the yes
// that Download got, as far as it reaches this task, who pressed it, as
// whom its question's Accept is sent once it opens (`runCovered`), and,
// once that Accept was refused, why.  The yes is this task's own size as
// the Download counted it, or `true`, a yes to any size.
interface Covered {
  readonly sizeOk?: SizeOk;
  readonly copies?: Copies;
  readonly by: Session;
  readonly refused?: string;
}
// The Accept a task's mark sends on its question (`runCovered`): the open
// question's own, while the mark stands unrefused.  Until it is sent, in
// the write after its round opens, that question waits on no person.
// None for a question with no Accept, as one asking for a kind the link
// lacks, nor for one left to the person (`leftToPerson`): each waits for
// the person's answer.  The Download's own how many is on the add's layer
// by then, so a how many it answered is no longer asked.
const coveredAccept = (covered: string | null, asked: Asked | undefined) => {
  const mark = parse<Covered>(covered);
  if (mark === undefined || mark === null || mark.refused !== undefined) return undefined;
  const accept = asked?.pending === false && !leftToPerson(asked) ? asked.accept : undefined;
  return accept === undefined ? undefined : { mark, accept };
};
// An offer as it is without the parts its files turned out not to hold:
// those parts, and the formats that then carry nothing.
const withoutParts = (offer: Offer, lost: ReadonlySet<string>): Offer => ({
  ...offer,
  parts: offer.parts.filter((p) => !lost.has(p.id)),
  formats: offer.formats
    .map((f) => ({ ...f, carries: f.carries.filter((p) => !lost.has(p)) }))
    .filter((f) => f.carries.length > 0),
});
// A size's refusal's params (`size_unconfirmed`).
const sizeParams = (size: Size) => ({
  ...(size.count === undefined ? {} : { count: size.count }),
  known: size.known,
  paused: size.paused === true,
});
// A size marked as adding paused where `paused` (`Size.paused`).
const pausedSize = (s: Size, paused: boolean): Size => (paused ? { ...s, paused: true } : s);
// The action with `value` in its slot that needs `need`.
const filled = (action: Obj, need: string, value: Json): Obj => {
  const slot = (action["slots"] as ReadonlyArray<Obj>).find((x) => x["need"] === need);
  if (slot === undefined) return action;
  const put = (o: Json, [k, ...rest]: ReadonlyArray<Json>): Json => {
    if (k === undefined) return value;
    if (Array.isArray(o)) return o.map((x, i) => (i === k ? put(x, rest) : x));
    const r = (o ?? {}) as Obj;
    return { ...r, [k as string]: put(r[k as string], rest) };
  };
  return { ...action, call: put(action["call"], slot["at"] as ReadonlyArray<Json>) };
};

// What Tasks knows of the core's machine: the OS folders the shipped
// folders sit in, the OS locale, the language an add resolves when its
// device has none, and a folder's state, which `plan` shows without making
// the folder, where the folder choice is now (`follow`).
export interface TasksEnv {
  readonly home: string; // the core user's home folder, which `~/` names
  readonly homes: Homes;
  readonly locale: string;
  readonly folderState: (folder: string, at: Micros, need?: number) => Effect.Effect<FolderState>;
  readonly follow: (folder: string) => Effect.Effect<string>;
  // A work folder is kept as its volume and its path within it, which `at`
  // puts where the volume is mounted now, and `volumeOf` takes apart.
  readonly volumeOf: Host["volumeOf"];
  readonly at: Host["at"];
  // What a tool made under a work folder's gone volume, taken back.
  readonly takeBack: Host["takeBack"];
  // Host's file service, for work folders and what is in them.
  readonly files: Files;
  // The playback of a watch look-up, made after Tasks.
  readonly playing?: () => Playing;
  // Whether this core can send feedback, which a failed task then offers.
  readonly feedback?: boolean;
  // The queue's want, as it stands at start and after each change.
  readonly queueWant?: (want: "go" | "paused") => Effect.Effect<void>;
  // An item task's end, called inside its end transaction when the task made
  // a finished download, which Asks counts once toward its milestones; what
  // it was made with is read only if `made` is run.
  readonly itemDone?: (made: Effect.Effect<Downloaded | undefined, unknown>) => Effect.Effect<void>;
  // How far a hold has come where its owner shows any, as a tool being
  // set up does, read each time the task's view is built.
  readonly holdProgress?: (hold: Hold) => Progress | undefined;
  // The tools found on the core's computer of each tool the user has
  // set no file of their own for, which a task that failed for want of one
  // offers.
  readonly found?: () => ReadonlyArray<{ tool: string; path: string; version?: string }>;
  // Reads as one view of the database (db.ts), as `wait` reads its records.
  readonly snapshot: Snapshot;
}
export const machineEnv = (
  host: Pick<
    Host,
    | "homes"
    | "folderState"
    | "follow"
    | "volumeOf"
    | "at"
    | "takeBack"
    | "files"
    | "holdProgress"
    | "foundUnset"
  >,
  snapshot: Snapshot,
): Effect.Effect<TasksEnv> =>
  Effect.map(host.homes, (homes) => ({
    home: os.homedir(),
    homes,
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    folderState: host.folderState,
    follow: host.follow,
    volumeOf: host.volumeOf,
    at: host.at,
    takeBack: host.takeBack,
    files: host.files,
    holdProgress: host.holdProgress,
    found: host.foundUnset,
    snapshot,
  }));

// A task's row, without what its probe found (`tasks_offers`): what a read
// of a whole set takes of each task (`readLight`).
interface LightRow {
  readonly id: string;
  readonly add_key: string;
  readonly input: string;
  readonly input_index: number | null; // its input's in its add; null for one a list added
  readonly choices: string | null;
  readonly choices_at: number | null;
  readonly saved: string | null; // `Saved`, the task layer's
  readonly want: string | null;
  readonly want_at: number | null;
  readonly want_device: string | null;
  readonly want_client: string | null;
  // When the person last asked its list to walk while it hadn't ended since
  // (`pausedOf`): Download the rest, or a Retry that walks a list, as Walk
  // it again and Download the list send.
  readonly rest_at: number | null;
  readonly epoch: number;
  readonly own_from: number; // the first epoch whose results are its own
  readonly library_type: string | null; // the planner's stored pick
  readonly pin: number;
  readonly started_values: string | null;
  readonly item_site: string | null;
  readonly item_id: string | null;
  readonly link_state: string | null; // `LinkState` (link-state.ts)
  readonly try_at: number | null; // Try now's stamp
  readonly rework: string | null; // a rework epoch's target
  readonly added: number;
  readonly started: number | null;
  readonly ended: number | null;
  readonly end_state: string | null;
  readonly failure_code: string | null;
  readonly failure_params: string | null;
  readonly revision: number;
  readonly turn_order: number; // its place among its add's tasks' turns (`turnOrderOf`)
  // The profile it reads in place of its add's (a list's answer gave its
  // entry one, or an edit), when `profile_own` is 1, `null` then being Your
  // defaults.  With `profile_own` 0 it reads the profile of the nearest
  // list task above it that has one of its own (`Follow`), else its add's.
  readonly profile: string | null;
  readonly profile_own: number;
  // 1 when its own profile is its link's site's, which its add gave it
  // ("Which profile a link gets"), so a profile its add names takes it back.
  readonly profile_site: number;
  // Its add's Download covered it (`Covered`, as JSON), until its own
  // answer decides it.
  readonly covered: string | null;
  readonly unticked: number | null; // 1 when unticked in its paste (`ticked`)
}
interface TaskRow extends LightRow {
  readonly speed_limit: number | null; // its own, in bytes per second (`speedLimitOf`)
  readonly offer: string | null;
  readonly fetch_data: string | null;
}
// Where a task takes its turn among its add's (the dispatcher's `order`):
// an input's task by the input's place in the add, so a paste's downloads
// start in the order its links were pasted; a list's entry at its list's
// link, after it, by its place in the listing (`entry`, negated under
// `order: reversed`), each `ENTRY` apart; an entry of a list an entry
// turned out to be, after that entry and, one level down, before the next,
// by its own place, of which the first `ENTRY / 2` stay in order.  Why: a
// later link of one paste never starts before an earlier one because its
// look-up ended first, a list's entries start where its link was pasted,
// and all of it stays an exact integer for up to a million inputs and a
// million entries each.
const LINK = 2 ** 32;
const ENTRY = 2 ** 11;
const turnOrderOf = (input: number | null, listOrder = 0, entry?: number): number =>
  entry === undefined
    ? (input ?? 0) * LINK
    : input === null
      ? listOrder + ENTRY / 2 + Math.max(-(ENTRY / 2 - 1), Math.min(ENTRY / 2 - 1, entry))
      : input * LINK + LINK / 2 + entry * ENTRY;

// A task with what its state is worked out from, and the folder and the
// library type its work folder fixed.
interface LightFacts extends LightRow {
  readonly wf: string | null; // within its volume
  readonly wf_volume: string | null;
  readonly wf_folder: string | null;
  readonly wf_type: string | null;
  readonly delivered: number; // this epoch's outputs ended, delivered or not made
  readonly media_delivered: number; // 1 once this epoch delivered its main output
  readonly state: TaskState; // `STATE`
  readonly quiet: number; // 1 while it waits quietly as a look-up's (`quietWhere`)
  readonly headed: number; // 1 once its entries' tasks stand for it (`headedWhere`)
  // 1 once its probe found a list (`listOffer`), which every read of a set
  // asks of each task: an offer is tens of KB, so parsing thousands to tell
  // took most of such a read.
  readonly found_list: number;
  readonly offered: number; // 1 once its probe ended this epoch (`probed`)
  readonly offer_size?: number | null; // its offer's length, where a set's read left the offer out
  readonly listed: boolean; // its walk listed its own list this epoch (lists.ts, `ownListed`)
  readonly follow: Follow | undefined; // the profile it reads in its add's place, when none is its own
}
type TaskFacts = LightFacts &
  TaskRow & {
    // The nearest list task above it with a speed limit of its own, its
    // `{id, limit}` as JSON, valid for the read alone, as `follow` is.
    readonly speed_follows: string | null;
  };
// A row as the database gives it, before what Lists says of it is added.
type Stored<R extends LightFacts> = Omit<R, "listed" | "follow"> & {
  readonly follows: string | null;
};
// How long every task's facts, read for a set (`everyTask`), stay after the
// last read that used them, in ms: past the pauses of someone typing.
const KEPT_FOR = 60_000;
// `LightRow`'s columns, by name, so a set's read names each.
const lightColumns = Object.keys({
  id: 0,
  add_key: 0,
  input: 0,
  input_index: 0,
  choices: 0,
  choices_at: 0,
  saved: 0,
  want: 0,
  want_at: 0,
  want_device: 0,
  want_client: 0,
  rest_at: 0,
  epoch: 0,
  own_from: 0,
  library_type: 0,
  pin: 0,
  started_values: 0,
  item_site: 0,
  item_id: 0,
  link_state: 0,
  try_at: 0,
  rework: 0,
  added: 0,
  started: 0,
  ended: 0,
  end_state: 0,
  failure_code: 0,
  failure_params: 0,
  revision: 0,
  turn_order: 0,
  profile: 0,
  profile_own: 0,
  profile_site: 0,
  covered: 0,
  unticked: 0,
} satisfies Record<keyof LightRow, 0>);
// What a search matches of a task, beside its ids and its site.
interface Words {
  readonly url: string; // its input's link
  readonly link: string | undefined; // its offer's
  readonly title: string | undefined;
  readonly by: string | undefined;
}
/** A download as a yes to Reset Arroxy holds it. */
export interface Removable {
  readonly id: string;
  /** Another once it was started again. */
  readonly epoch: number;
  /** How often a person wrote to it or its add, an answer and Download the rest included (`touch`). */
  readonly touched: number;
  /** When a person last paused or resumed its add or the queue. */
  readonly paused: number;
  /**
   * The link given since in place of its own, maybe by an add: one pasted
   * goes on with a download whose link stopped working, under that one's id.
   */
  readonly link?: string;
  /** The list that added it, in which epoch of that. */
  readonly from?: { readonly task: string; readonly epoch: number };
}
/** Whether `now` is the download as it was shown: nobody wrote to it since. */
const asShown = (was: Removable, now: Removable): boolean =>
  now.epoch === was.epoch && now.touched === was.touched && now.link === was.link;
/**
 * Whether a person shown `shown` was told of each of `now`, none of which
 * anybody wrote to since: it was there; or a list that was there, and still
 * is, has added it since, at any depth, by itself, the add and the queue it is
 * in neither paused nor resumed meanwhile.
 */
export const toldOf = (shown: ReadonlyArray<Removable>, now: ReadonlyArray<Removable>): boolean => {
  const then = new Map(shown.map((t) => [t.id, t]));
  const at = new Map(now.map((t) => [t.id, t]));
  const told = (t: Removable): boolean => {
    const itself = then.get(t.id);
    if (itself !== undefined) return asShown(itself, t);
    const list = t.from === undefined ? undefined : at.get(t.from.task);
    if (t.touched > 0 || t.from === undefined || list === undefined) return false;
    const was = then.get(list.id);
    if (was === undefined) return told(list);
    return t.from.epoch === was.epoch && asShown(was, list) && list.paused === was.paused;
  };
  return now.every(told);
};
// The nearest list task above a task that has a profile of its own, up the
// chain `lists.parentOf` gives (each task's earliest decision), as the rows
// stand when read, so valid only for that read.  A list's edit, or its Follow,
// reaches the entries under it with no write to them.
interface Follow {
  readonly id: string;
  readonly profile: string;
  readonly site: 0 | 1; // its profile is its link's site's (`profile_site`)
}
// What the pause rule reads of a task (`heldIn`).
interface WantRow {
  readonly add_key: string;
  readonly want: string | null;
  readonly want_at: number | null;
  readonly ended: number | null;
}
// Inside `toldOnce`: the adds whose pause its writes moved a download into or
// out of, the pastes whose links are told of another's change, and the lists
// above what they changed.
interface ToTell {
  readonly pastes: Set<string>;
  readonly adds: Set<string>;
  readonly lists: Set<string>;
}
const ToldOnce = Context.Reference<ToTell | undefined>("arroxy/tasks/ToldOnce", {
  defaultValue: () => undefined,
});
// The client an add names that no client made: the core's own, which only
// a download brought over from old Arroxy has (`addEarlier`).
const BROUGHT = "core";
interface AddRow {
  readonly key: string;
  readonly inputs: string;
  readonly profile: string;
  readonly profile_from: ProfileFrom; // "Which profile a link gets"
  readonly profile_named: number; // 1 when the add or an edit of it named its profile
  readonly language: string | null;
  readonly choices: string | null;
  readonly saved: string | null; // `Saved`, the add layer's
  readonly facts: string;
  readonly device: string | null;
  readonly client: string;
  readonly added: number;
  readonly want: string | null;
  readonly want_at: number | null;
  readonly want_device: string | null;
  readonly want_client: string | null;
  readonly revision: number;
  readonly removing: number | null; // a removal under way
  readonly shelved_until: number | null; // set aside for Undo until then
  readonly shelved_by: string | null; // the paste that set it aside, if any
  readonly repeats: string; // `Repeat[]`, each input another task makes
  readonly speed_limit: number | null; // its tasks', in bytes per second (`speedLimitOf`)
}
// An input of an add whose download another task makes, as
// `AddRecord.repeats` says.
interface Repeat {
  readonly input: number;
  readonly of?: number;
  readonly task: string;
}
interface QueueRow {
  readonly want: string | null;
  readonly want_at: number | null;
  readonly want_device: string | null;
  readonly want_client: string | null;
  readonly revision: number;
}
// A task's work folder and what `begin` fixed with it.
interface WorkFolder {
  readonly path: string; // from its volume's mount point
  readonly volume: string;
  readonly made_by: string;
  readonly folder: string | null;
  readonly library_type: string | null;
}

// The orders a task set is listed in (contract `Sort`), the others refused
// as not built.
const taskSorts = ["added", "ended", "ended_oldest", "largest", "name"] as const;
export type TaskSort = (typeof taskSorts)[number];
export const isTaskSort = (s: unknown): s is TaskSort =>
  (taskSorts as ReadonlyArray<unknown>).includes(s);
// Where a task stands in a set listed in one of those orders, compared field
// by field: whether the order leaves it last, what the order is by, then the
// newest ended first where that is another thing, and what sets apart tasks
// alike in both: when added, and one add's tasks added at once by their turns
// (`turnOrderOf`).  Reversed, what the order is by runs the other way, in
// `added` the turns of one add's tasks with it, and the rest as before.  A page's token is its last row's, under its order's name.
type Place = readonly [
  last: number,
  by: number | string,
  newest: number,
  added: number,
  turn: number,
  id: string,
];
const comparePlaces = (p: Place, q: Place, sort: TaskSort, reverse: boolean): number => {
  const back = reverse ? -1 : 1;
  const by =
    p[0] - q[0] ||
    (typeof p[1] === "string" || typeof q[1] === "string"
      ? compareNames(String(p[1]), String(q[1]))
      : p[1] - q[1]) * back ||
    p[2] - q[2] ||
    p[3] - q[3] ||
    (p[4] - q[4]) * (sort === "added" ? back : 1);
  return by !== 0 ? by : p[5] < q[5] ? -1 : p[5] > q[5] ? 1 : 0;
};
const orderName = (sort: TaskSort, reverse: boolean) => (reverse ? `-${sort}` : sort);
const placeIn = (sort: TaskSort, reverse: boolean, token: string): Place | undefined => {
  const given = placeOfToken(token);
  if (given?.length !== 7 || given[0] !== orderName(sort, reverse)) return undefined;
  const [, last, by, newest, added, turn, id] = given;
  return [last, newest, added, turn].every((n) => typeof n === "number") &&
    typeof by === (sort === "name" ? "string" : "number") &&
    typeof id === "string"
    ? ([last, by, newest, added, turn, id] as Place)
    : undefined;
};
// A task's trouble (contract refs.ts, `Trouble`; GLOSSARY.md, trouble):
// the hold its waiting step met, or its failure, about the first of these
// its params name, so tasks one site's cooldown holds, or one tool failed,
// count as one.  `until`: when that hold lifts by time, when it says.
export interface Trouble {
  readonly of: "hold" | "failure";
  readonly code: string;
  readonly about?: string;
}
export interface Troubled {
  readonly trouble: Trouble;
  readonly until?: string;
}
const troubleAbout = ["site", "tool", "path", "route", "resource", "engine"] as const;
const aboutOf = (params: unknown) => {
  const p = (params ?? {}) as Record<string, unknown>;
  const k = troubleAbout.find((k) => typeof p[k] === "string");
  return k === undefined ? {} : { about: p[k] as string };
};
export const troubleOf = (state: {
  readonly _tag?: unknown;
  readonly failure?: { readonly code: string; readonly params?: unknown };
  readonly wait?: {
    readonly _tag?: unknown;
    readonly hold?: { readonly code: string; readonly params?: unknown; readonly until?: string };
  };
}): Troubled | undefined => {
  if (state._tag === "failed" && state.failure !== undefined)
    return {
      trouble: { of: "failure", code: state.failure.code, ...aboutOf(state.failure.params) },
    };
  const hold = state.wait?._tag === "held" ? state.wait.hold : undefined;
  if (hold === undefined) return undefined;
  return {
    trouble: { of: "hold", code: hold.code, ...aboutOf(hold.params) },
    ...(hold.until === undefined ? {} : { until: hold.until }),
  };
};
// Whether a hold's fixes sign in to a site, so follow where its sign-in comes from.
const offersSignIn = (h: Hold) =>
  h.code === "sign_in" ||
  h.code === "account_check" ||
  (h.params as { readonly signIn?: unknown }).signIn === true;
// A block on a look-up whose next try goes signed in once the site's sign-in is
// always used, at a site that demands no proof a request is a person's: one
// that does refuses the signed-in request too, and doubts the account.
const mayWantSignIn = (h: Hold): h is Hold & { readonly code: "blocked" } =>
  h.code === "blocked" && h.followsUse === true && h.params.proof !== true;
// The holds nothing is at work on, however long they last: a download on one
// keeps no list going, no batch open and no caller waiting, and a stop loses
// nothing of it (ARCHITECTURE.md, Waits, "A download waiting for a newer
// downloader").
const restingHolds: ReadonlySet<string> = new Set(["page_unread"]);
// The holds a `wait` settles on as it does on a person: Arroxy goes on by
// itself, but hours or weeks on, and what may help sooner is the caller's to
// hear of now.
const slowHolds: ReadonlySet<string> = new Set([...restingHolds, "turned_away"]);
// The failures a tool's fix (Set up again, Use Arroxy's own, Use your
// tool) fixes, each naming its tool: every task one of them failed is
// retried by that tool's fix (ARCHITECTURE.md, Failures, "A tool's fix").
const toolFailures = [
  "tool_blocked",
  "tool_changed",
  "tool_check_failed",
  "tool_refused",
  "no_tool_for_platform",
  "own_tool_missing",
] as const;
export const sameTrouble = (a: Trouble, b: Trouble) =>
  a.of === b.of && a.code === b.code && a.about === b.about;

// The keys a task set is counted by (contract `TaskGroupKey`), the others
// refused as not built: each is a `TaskWhere` field, so a count's ref is
// its set narrowed to the count's values.
const taskGroupKeys = ["state", "want", "add", "origin", "kind", "site", "trouble"] as const;
export type TaskGroupKey = (typeof taskGroupKeys)[number];
export const isTaskGroupKey = (k: unknown): k is TaskGroupKey =>
  (taskGroupKeys as ReadonlyArray<unknown>).includes(k);
// A task set as `find`, `edit` and `remove` name it, less the fields not
// built yet, which the front refuses by path.
export interface TaskWhere {
  readonly ids?: ReadonlyArray<string>;
  readonly add?: ReadonlyArray<string>;
  readonly state?: ReadonlyArray<string>;
  readonly want?: ReadonlyArray<string>;
  readonly pausedBy?: ReadonlyArray<string>;
  readonly needsPerson?: boolean;
  readonly section?: ReadonlyArray<TaskSection>;
  readonly trouble?: ReadonlyArray<Trouble>;
  readonly finishedRow?: true;
  readonly quietLookUp?: boolean;
  readonly listTask?: boolean;
  readonly failure?: ReadonlyArray<string>;
  readonly profile?: ReadonlyArray<string>;
  readonly versions?: "older";
  readonly reach?: string;
  // Its item, unknown until probed; its site (`siteOfTask`), each named by
  // its key, a host, a link or its name for people (`siteKeyOfWord`); the kind
  // its plan makes; when it was added and when it ended, `after` included and
  // `before` not, an unended task matching no `ended`; and text in its title,
  // who made it, the title of any list task above it, its site's
  // name, or, where it is long enough to mean them, its id, item's id or links
  // (`meant`), case aside, as the window's search of its rows finds it.  A trouble's `about` that names a site takes it the
  // same ways, so `cooldown` about "Bramble Clips" is its site key's
  // cooldown.
  readonly item?: ReadonlyArray<{ readonly site: string; readonly id: string }>;
  readonly site?: ReadonlyArray<string>;
  readonly kind?: ReadonlyArray<string>;
  readonly added?: { readonly after?: string; readonly before?: string };
  readonly ended?: { readonly after?: string; readonly before?: string };
  readonly text?: string;
  // Tasks whose origin leads to these lists or list tasks, at any depth,
  // the list's own task left out; and these tasks with every such task.
  readonly origin?: ReadonlyArray<string | { readonly site: string; readonly id: string }>;
  readonly under?: ReadonlyArray<string>;
  // Tasks whose own entry's number lies in the range.
  readonly number?: {
    readonly by: "site" | "date" | "place";
    readonly from?: string;
    readonly to?: string;
  };
}
export const taskWhereFields = new Set([
  "ids",
  "trouble",
  "origin",
  "under",
  "number",
  "add",
  "state",
  "want",
  "pausedBy",
  "needsPerson",
  "section",
  "finishedRow",
  "quietLookUp",
  "listTask",
  "failure",
  "profile",
  "versions",
  "reach",
  "site",
  "item",
  "kind",
  "added",
  "ended",
  "text",
]);

export type TaskRef =
  | { readonly _tag: "task"; readonly id: string }
  | { readonly _tag: "task"; readonly where: TaskWhere };

// What one write to tasks asks, applied in this order: the task's layer of
// choices (an add's only task writes its add's), the move to current
// versions, a restart (`retry`, or `startOver`, which discards the files),
// Try now (`tryAt`), a want; or the task's removal alone.
// Back to ‹profile›, with the rows its caller reviewed, which the
// front takes from the edit item; a row's `saved` means nothing here.
export interface BackPatch {
  readonly omit?: ReadonlyArray<string>;
  readonly review?: ChoicesReview;
}

// With `choices`: the rows the core read them from, when it built the
// write (Update's Undo), with the marker each row's Update left,
// skipped `changed_since` once one differs (`reviewStale`).
type ChoicesReview = ReadonlyArray<{
  readonly choice: string;
  readonly before?: unknown;
  readonly after: unknown;
  readonly saved?: { readonly layer: string; readonly version: number };
}>;

export interface TaskPatch {
  readonly choices?: Obj | null;
  readonly review?: ChoicesReview;
  readonly back?: BackPatch;
  readonly versions?: { readonly to: number };
  readonly retry?: true;
  readonly startOver?: true;
  // Play the watch look-up's item for the session that writes it: nothing
  // about the task changes, and the write's answer gives the session its
  // playback's paths.
  readonly play?: true;
  // With `retry` or `startOver`: the restarted epoch's steps for the task's
  // item go out signed in, once (Sites' `goSignedIn`).
  readonly signedIn?: true;
  // With `retry` on a done task: remake these outputs from the result's
  // own file (ARCHITECTURE.md, Library, "Rework remakes").
  readonly rework?: ReadonlyArray<string>;
  readonly tryAt?: true;
  // This link in place of the one that stopped working (`takeLink`).
  readonly newLink?: string;
  readonly want?: TaskWant;
  readonly remove?: true;
  // With `choices`, a question's answer, which marks its round answered.
  // An item's question picks no entries (`{}`).
  readonly pick?: Obj;
  // Download the rest, on a list task: lifts the add's budget for one list
  // (the entry leading to it, or the task's own list when absent), inside
  // the walk while the task hasn't ended, with `retry` once it has.
  readonly rest?: { readonly entry?: string; readonly sizeOk?: SizeOk };
  // A look on a list task's which-entries question: how far it lists.
  readonly list?: { readonly to: number } | "all" | "stop";
  // A question's Discard, which the write decides (see `writeItem`).
  readonly discard?: true;
  // The profile the task reads in place of its add's.
  readonly profile?: string;
  // The task reads its add's profile again.
  readonly inheritProfile?: true;
  // Take the ended list task's skipped entries again as `kind`, in a new add
  // of its list that skips the entries its walk kept (contract `again`).
  readonly again?: { readonly kind: string };
  // A question's answer kept without answering (questions.ts, `SavedAnswer`).
  readonly savedAnswer?: { readonly choices?: Obj | null; readonly pick?: Obj };
  // A quiet look-up's tick in its paste.
  readonly ticked?: boolean;
  // Its own speed limit, null to clear it (contract, `TaskW`).
  readonly speedLimit?: number | null;
}

// An add's own fields a write can change.
export interface AddPatch {
  readonly want?: "go" | "paused";
  readonly choices?: Obj | null;
  readonly review?: ChoicesReview;
  readonly back?: BackPatch;
  readonly profile?: string;
  readonly versions?: { readonly to: number };
  readonly inputs?: ReadonlyArray<Obj>;
  // The add's Download (contract, `AddAccept`).
  readonly accept?: {
    readonly sizeOk?: SizeOk;
    readonly howMany?: number | "all";
    readonly again?: true;
  };
  // A paste's Clear, and the Undo of one set aside (`pasteWrite`).
  readonly clear?: true;
  readonly restore?: true;
  // Remember for its sites (contract, `AddW`).
  readonly remember?: true;
  // Its tasks' speed limit, null to clear it (contract, `AddW`).
  readonly speedLimit?: number | null;
}

type SkipCode =
  | "changed_since"
  | "no_longer_applies"
  | "ended"
  | "not_ended"
  | "not_found"
  | "expired"
  | "started"
  | "outcome_fixed"
  | "remake_underway"
  | "not_settable"
  | "path_too_long"
  | "rework_refused"
  | "undo_expired"
  | "question_pending"
  | "no_question"
  | "play_too_soon"
  | "play_not_watched"
  | "play_covered"
  | "play_lookup_failed"
  | "play_not_a_video"
  | "play_no_format"
  | "play_not_ready"
  | "pick_refused"
  | "pick_both"
  | "size_unconfirmed"
  | "profile_removed"
  | "ignored_input"
  | "in_downloads"
  | Refusal["code"];

// A choice an edit wrote to a layer but couldn't make for a task now.
interface NotMade {
  readonly key: string;
  readonly why: "started" | "downloaded_part" | "delivered" | "outcome";
  // What was already delivered: the media, or a list's own files.
  readonly output?: "list_files";
}

// How one task of a write came out.
type Outcome =
  | {
      readonly _tag: "changed" | "unchanged";
      readonly paths?: ReadonlyArray<Path>;
      readonly layer?: "add" | "task";
      readonly notMade?: ReadonlyArray<NotMade>;
      // A `play`'s paths, for the session that asked alone.
      readonly playback?: PlaybackPaths;
      // Back on a list's task: the entries under it that keep their values.
      readonly readersNotMade?: ReadonlyArray<readonly [string, ReadonlyArray<NotMade>]>;
      readonly startedFixed?: boolean; // use current: a choice it moved is fixed here
      readonly kept?: boolean; // use current: its old names kept, the new ones too long
      readonly rework?: boolean; // a done task's change that rework makes, offered, not run
      // Parts of the patch skipped while others applied, such as Try now
      // beside a want on a task no hold of which Try now passes.
      readonly partSkips?: ReadonlyArray<{
        readonly code: SkipCode;
        readonly params?: Obj;
        readonly path: Path;
        readonly about?: Obj; // as a skipped ref's
      }>;
      readonly notices?: ReadonlyArray<Obj>; // the ref's own, such as `filter_edited`
    }
  | {
      readonly _tag: "skipped";
      readonly code: SkipCode;
      readonly params?: Obj;
      readonly path?: Path; // the part of the item it was skipped at
      // The record it is about besides the item, such as the task in
      // Downloads that makes it (`in_downloads`).
      readonly about?: Obj;
      // in_downloads: the write that makes the copy all the same once it
      // says to download again (`copyAgain`).
      readonly again?: TaskPatch;
    };

export interface Skipped {
  readonly code: string;
  readonly ids: ReadonlyArray<string>;
  readonly path?: Path;
  readonly params?: Obj;
  readonly about?: Obj; // the record it is about besides those skipped, such as the task in Downloads
}
type WriteOutcome = "changed" | "unchanged" | "refused";
// What a write did, for the front to report: its outcome (`refsOutcome`,
// `withSkippedParts`), the tasks changed, unchanged and skipped (by code,
// and by path for a choice not made), the paths it changed, the layer
// choices landed in, and its notices and actions.
export interface WriteResult {
  readonly outcome: WriteOutcome;
  readonly changed: ReadonlyArray<string>;
  readonly unchanged: ReadonlyArray<string>;
  readonly skipped: ReadonlyArray<Skipped>;
  readonly revision?: string; // a single task's or the add's, after the write
  readonly paths?: ReadonlyArray<Path>;
  readonly layer?: "add" | "task";
  readonly notices?: ReadonlyArray<Obj>;
  readonly actions?: ReadonlyArray<Obj>;
  readonly playback?: PlaybackPaths;
}

// How a write that reached its refs came out (calls.ts, `RefReport`),
// before its skipped parts (`withSkippedParts`): `changed` once it changed
// any; `refused` when it skipped whole each one it reached, so no client
// reads a write that did none of what it asked as done; else `unchanged`:
// what it asked already holds on each ref it didn't skip, or a set matched
// nothing.  A ref refused whole before the write, such as an add not found,
// is refused where it is.
export const refsOutcome = (refs: {
  readonly changed: number;
  readonly unchanged: number;
  readonly skipped: number;
}): WriteOutcome =>
  refs.changed > 0 ? "changed" : refs.skipped > 0 && refs.unchanged === 0 ? "refused" : "unchanged";
// A write that changed nothing is refused when it skipped a part of what it
// asked with a code that refuses (codes.ts, `skips`): it asked for what this
// core can't do, such as a choice not built.  A part whose code doesn't,
// such as a Remember skipped because its profile was removed, leaves it
// unchanged.  Every write of an add or of tasks applies it, and so does the
// front to the parts it skips itself, a profile's choices not built among
// them, so one rule decides the outcome clients read.
export const withSkippedParts = (
  outcome: WriteOutcome,
  parts: ReadonlyArray<{ readonly code: string }>,
): WriteOutcome =>
  outcome === "unchanged" && parts.some((x) => skipRefusesWrite(x.code)) ? "refused" : outcome;
const skipRefusesWrite = (code: string) =>
  (skips[code as keyof typeof skips] as { readonly refuses?: true } | undefined)?.refuses === true;

// A preview request, as the front decoded it: links, an add draft, or the
// items of an edit draft, each with the choices the front found invalid
// (dropped from the draft) and the ones this core doesn't act on yet.
export interface Checked {
  readonly invalid: { readonly [key: string]: Obj };
  readonly notBuilt: ReadonlyArray<string>;
}
export type PreviewOf =
  | { readonly _tag: "links"; readonly inputs: ReadonlyArray<Obj>; readonly light?: true }
  | { readonly _tag: "add"; readonly draft: Obj; readonly checked: Checked; readonly light?: true }
  | {
      readonly _tag: "edit";
      readonly items: ReadonlyArray<{
        readonly ref: Obj;
        readonly patch: Obj;
        readonly checked: Checked;
      }>;
    };

// A notice's cause: its code's, or, for one that reports another code
// (an extra not made), that code's (ARCHITECTURE.md, Failures).
const noticeCause = (code: string, params: { readonly [k: string]: unknown }): string => {
  const entry = notices[code as keyof typeof notices];
  if (entry === undefined) return "library";
  if (entry.cause !== "of_reason") return entry.cause;
  return causeOfReason(params["reason"]) ?? "library";
};

// An offer's length and chapters as the contract carries them: the
// chapters only with a length (a length of 0 says none), so a client that
// shows them has an end to place them against, each ending where the site
// says, else at the next one's start, else at the item's end, and never
// past it; one left with no length is dropped, and so is the list when
// none is left.
const offerTimeline = (o: SiteOffer) => {
  const duration = o.duration;
  if (duration === undefined || duration <= 0) return {};
  const chapters = (o.chapters ?? []).flatMap((c, i, all) => {
    const end = Math.min(c.end ?? all[i + 1]?.start ?? duration, duration);
    const start = Math.max(0, c.start);
    return end <= start ? [] : [{ ...(c.title === "" ? {} : { title: c.title }), start, end }];
  });
  return { duration, ...(chapters.length === 0 ? {} : { chapters }) };
};

// "{site} asked …" with each parameter put in.
const parse = <A>(s: string | null): A | undefined =>
  s === null ? undefined : (JSON.parse(s) as A);
const nonEmpty = (o: Obj | undefined) =>
  o === undefined || Object.keys(o).length === 0 ? undefined : o;

// `null` clears the whole layer; inside, `null` unsets one choice.
const applyPatch = (base: Obj, patch: Obj | null): Obj => {
  if (patch === null) return {};
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
};
// A person's patch of a layer holding `base`, whole (`subtitlesWrite`).
const edited = (base: Obj, patch: Obj | null) =>
  patch === null ? null : subtitlesWrite(base, patch);
const changedKeys = (a: Obj, b: Obj) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]));

// A choices patch with `set` written over it, for a layer holding
// `before`.  A `null` patch unsets the whole layer; with `set` beside it,
// that comes to an unset of each key the layer holds, so `set` lands on
// the emptied layer instead of the unset being lost.
const setOver = (before: Obj, patch: Obj | null | undefined, set: Obj): Obj => ({
  ...(patch === null ? Object.fromEntries(Object.keys(before).map((k) => [k, null])) : patch),
  ...set,
});
// A patch's choices this core can't act on yet (a key whose feature isn't
// built), which an edit skips `not_built`, and the rest.  `ask`, `"*"` and
// `accepted` are written like any value of a choice this core acts on.
export const splitChoices = (patch: Obj | null) => {
  if (patch === null) return { write: null, notBuilt: [] as Array<string> };
  const write: Record<string, unknown> = {};
  const notBuilt: Array<string> = [];
  for (const [k, v] of Object.entries(patch))
    if (v !== null && k !== "*" && !isBuilt(k, v)) notBuilt.push(k);
    else write[k] = v;
  return { write, notBuilt };
};

// ---- Started values (ARCHITECTURE.md, Tasks, "Whether a choice can still
// change"): what each step of the current epoch read when it started, by
// step, and the folder and library type the work folder fixed, held as the
// layer `started`, on top of the task's layers through edits, a crash and
// a pause that leaves a file.  They go with the empty work folder when the
// step that fetches the main output holds longer than a minute, is paused
// or is replaced leaving no file in it (`settleEmpty`; a hold that lifts
// sooner keeps them, `offerIn`), and when the task ends other than done with no files to
// carry; a restart keeps only the fetch's, while its files carry, but for a
// choice it read as off.  An action's copy, which fetches nothing, loses what its pass read when that
// pass stops or holds with no complete file (`unreadByPass`).
// Why: a fetch held in a cooldown before its first byte can still change
// its quality.

type StartedSteps = { readonly [step: string]: Obj };
const startedSteps = (t: TaskRow): StartedSteps =>
  (parse<{ readonly [epoch: string]: StartedSteps }>(t.started_values) ?? {})[String(t.epoch)] ??
  {};
// Names a change couldn't fit past `begin` keep what they were, as the
// core's started value under `kept`, with the source they had: by choice,
// `{value, source}`.
const KEPT = "kept";
type Kept = { readonly [key: string]: { readonly value: unknown; readonly source: Source } };
const keptOf = (t: TaskRow) => (startedSteps(t)[KEPT] ?? {}) as Kept;
// The started values; `kept: false` leaves the kept names out, as a fit of
// the names the user's layers give needs.
const startedLayer = (t: TaskFacts, kept = true): Obj | undefined => {
  const values: ReadonlyArray<Obj> = [
    ...Object.entries(startedSteps(t)).flatMap(([step, v]) => (step === KEPT ? [] : [v])),
    ...(t.wf_folder === null ? [] : [{ folder: t.wf_folder, libraryType: t.wf_type }]),
    ...(kept
      ? [Object.fromEntries(Object.entries(keptOf(t)).map(([k, v]) => [k, v.value] as const))]
      : []),
  ].filter((v) => Object.keys(v).length > 0);
  return values.length === 0 ? undefined : Object.assign({}, ...values);
};
// The step a choice's first reader is, when it is one Tasks records.
const stepOfReader: Partial<Record<Reader, string>> = {
  // A list task's walk: what it reads is fixed from its first rows on
  // (a Retry's from its first probe), its screen's from its question's
  // answer when that asks which entries.
  screen: "screen",
  tabs: "tabs",
  begin: "begin",
  fetch: "fetch",
  subtitles: "subtitles",
  thumbnail: "thumbnail",
  segments: "segments",
  pass: "pass",
  deliver: "deliver",
};
const readerStep = (key: string) => {
  const r = readerOf(key);
  return r === undefined ? undefined : stepOfReader[r];
};
// What `step` records as started: the values of the choices it first
// reads, but an asked one, which its answer sets, and a switch.  A choice
// that `none` turns off and that had no value is recorded as `none`, so a
// section set too late doesn't name a whole file as a part; one set that
// doesn't act on the item (`inactive`) isn't, and a list's walk reads one
// missing from its record as unset instead (`walkContext`).
const startedValues = (plan: Plan, step: string): Obj => {
  // A path is fixed whole, the folders of a pattern a typed name stands in
  // for included.
  const choices = new Map([...pathChoices(plan), ...Object.entries(plan.choices)]);
  const set = [...choices].flatMap(([k, c]) =>
    readerStep(k) === step && c.value !== undefined && c.asked === undefined && !switches(k)
      ? [[k, c.value] as const]
      : [],
  );
  const unset = walkReaders.has(step as Reader)
    ? []
    : [...noneKeys].filter(
        (k) =>
          readerStep(k) === step &&
          plan.inactive?.[k] === undefined &&
          choices.get(k)?.value === undefined &&
          choices.get(k)?.asked === undefined,
      );
  return Object.fromEntries([...set, ...unset.map((k) => [k, "none"] as const)]);
};
// The step each first reader is in a task's plan, `main` being its main
// output's step.  Total, so a new reader names its step here.  A list's
// screen is its walk's probe steps; seeding, not built, runs after delivery.
const readerSteps: Readonly<Record<Reader, StepKind | "main">> = {
  probe: "probe",
  screen: "probe",
  tabs: "probe",
  begin: "main",
  fetch: "main",
  subtitles: "subtitles",
  thumbnail: "thumbnail",
  segments: "segments",
  pass: "pass",
  own: "output",
  deliver: "deliver",
  seed: "deliver",
};
// Every step a task can have, by name: each of Media's outputs is a step of
// its own, after the split and before the delivery, in the order they start.
const outputSteps: ReadonlyArray<StepKey> = outputKeys.map((k) => `output:${k}` as const);
const stepKeys: ReadonlyArray<StepKey> = stepKinds.flatMap((k) =>
  k === "output" ? outputSteps : [k],
);
// Whether a work-folder file row is an output's, made by its `output` step.
const isOutputRow = (f: { readonly step: string }) => f.step === "output";
// Where each step stands in the order a task's steps run, which `stepsOf`
// readies them in: the probe, the main output's fetch, the extras' own
// steps, which run side by side, the pass, Media's outputs and the delivery.
const placeOfStep = (k: StepKey): number =>
  k.startsWith("output:")
    ? 4
    : {
        probe: 0,
        fetch: 1,
        subtitles: 2,
        thumbnail: 2,
        segments: 2,
        pass: 3,
        split: 4,
        deliver: 5,
      }[k as Exclude<StepKind, "output">];
// The steps a choice read by Media's outputs holds back: every output
// step, those the plan makes first, in its order.  A subtitles-only task's
// media is its subtitle files; any other task's media is no output step.
const ownStepsOf = (plan: Plan): ReadonlyArray<StepKey> => {
  const made = (plan.outputs ?? [])
    .filter((o) => o.output !== "media" || plan.made === "subtitles")
    .map((o) => outputKeyOf(o));
  return [...new Set([...made, ...outputKeys])].map((k) => `output:${k}` as const);
};

// The main output's step: its fetch, or a subtitles-only task's subtitles.
export const mainStepOf = (plan: Plan): StepKey =>
  plan.steps?.find((x) => x.main)?.step ?? (plan.made === "subtitles" ? "subtitles" : "fetch");
// The slot role a step's request takes (sites.ts, `resourceOf`): the main
// output's step fetches as the main one, whatever the epoch, a rework's or
// an action's included, so its hold and its record's `resource` agree.
const roleOf = (plan: Plan, kind: StepKey): "main" | "extra" =>
  kind === mainStepOf(plan) ? "main" : "extra";
interface Moves {
  readonly actions: ReadonlyArray<Obj>;
  readonly movedBy: Mover;
}
// The param naming the task a hold of this code waits on, if it waits on one.
const waitsOnOf = (code: Hold["code"]) => holds[code].waitsOn;
// The task a hold waits on, whose mover and moves it takes.
const heldOn = (h: Hold | undefined) => {
  const p = h === undefined ? undefined : waitsOnOf(h.code);
  const v = p === undefined ? undefined : (h!.params as { readonly [k: string]: unknown })[p];
  return typeof v === "string" ? v : undefined;
};

// The earliest of the planned steps that `readers` name, in the order a
// task's steps run, which `stepsOf` readies them in: what a question
// about their choices holds back.  The outputs the plan makes and the
// delivery always stand, what an answer may turn on joining them; a switch
// whose fetched extra is off names a step no plan runs, and holds the
// delivery, which that extra would join.
export const heldBy =
  (plan: Plan) =>
  (readers: ReadonlyArray<Reader>): ReadonlyArray<StepKey> => {
    const main = mainStepOf(plan);
    const own = ownStepsOf(plan);
    const planned = new Set<StepKey>([
      "probe",
      main,
      ...(plan.steps ?? []).map((x) => x.step),
      ...(passes(plan.made) ? (["pass"] as const) : []),
      ...(plan.split === undefined ? [] : (["split"] as const)),
      ...own,
      "deliver",
    ]);
    const kinds = [
      ...new Set(
        readers.flatMap((r): ReadonlyArray<StepKey> => {
          const k = readerSteps[r];
          if (k === "output") return own;
          const kind: StepKey = k === "main" ? main : k;
          return [planned.has(kind) ? kind : "deliver"];
        }),
      ),
    ];
    const placeOf = (k: StepKey) => (k === main ? placeOfStep("fetch") : placeOfStep(k));
    const first = Math.min(...kinds.map(placeOf));
    // Equals in the order the task's steps are listed (`stepKeys`), the
    // outputs in the plan's order.
    const rank = (k: StepKey) => {
      const i = own.indexOf(k);
      return i < 0 ? stepKeys.indexOf(k) : stepKeys.indexOf("output:subtitles") + i / 100;
    };
    return kinds.filter((k) => placeOf(k) === first).sort((x, y) => rank(x) - rank(y));
  };

// The task's own step that a choice's first reader runs as, for `step`.
const readerKind: Partial<Record<Reader, StepKey>> = {
  fetch: "fetch",
  subtitles: "subtitles",
  thumbnail: "thumbnail",
  segments: "segments",
  pass: "pass",
  deliver: "deliver",
  probe: "probe",
};

// What editability reads of a task besides its state: the steps that
// started this epoch, whether its work folder holds files, and, to tell
// what turning an extra off would stop, its plan and which steps run.
interface Ctx {
  readonly steps: StartedSteps;
  readonly files: boolean;
  // A done task's result is one it made, which rework alone remakes; a
  // duplicate's is another task's.
  readonly owns?: boolean;
  // An action's remake of its result's file in place, whose sort its add
  // fixed: it takes packaging alone (`packagesOnly`).
  readonly remake?: true;
  // Its media was delivered this epoch: what is left goes beside its files.
  readonly delivered?: boolean;
  readonly plan?: Plan;
  readonly running?: (step: "fetch" | "subtitles" | "thumbnail" | "segments" | "pass") => boolean;
  // Unended, still looking up what its input is: nothing has started and no
  // answer beyond item or list decided it, so item or list may still move
  // the look-up (`lookUpAgain`). Past that it is fixed.
  readonly lookUp?: true;
  // A list's task: what the tasks under it make of its choices.
  readonly list?: {
    // Its question was answered, so a Retry reads which entries, how many
    // and the order fixed.
    readonly answered: boolean;
    // It made list files of its own, or, unended, began making them: they
    // read the choices they are named and placed by (`listFileChoice`).
    readonly files: boolean;
    // Unended, its walk complete (`Lists`: nothing left to list, screen or
    // probe, no question holding it): no entry is still to come.
    readonly walked: boolean;
    // The choices some unended task under it would take now from its layer.
    readonly takes: ReadonlySet<string>;
  };
}
type Why = "started" | "downloaded_part" | "delivered" | "outcome";
export type Editable =
  | { readonly code: "changes_now" | "at_retry" | "rework" }
  | {
      readonly code: "stops_step";
      readonly params: { readonly step: string; readonly output?: string };
    }
  | { readonly code: "fixed"; readonly params: { readonly why: Why } };

// Ending early always applies: an extra or embedding turned off, the one
// change to a choice that stops a running step, its own or a fetch that
// only feeds it (planner.ts, `endsEarly`).  A dropped extra delivers
// nothing and ends as a notice whose action makes it again.  Dropping an
// extra whose running step another output also needs drops only its
// delivery, and dropping one a running pass makes, such as the cover in a
// merge pass, is refused with the started-step code.  No other change to
// a choice stops a running step; a pause or Cancel does ("What pauses a
// task"; "Cancel: the running step stops").
//
// The switches that turn an extra on or off, SponsorBlock's included,
// whose turning off ends early.  Its step never holds it as a started
// value.
const switches = (key: string) => key.startsWith("extras.") || key === "sponsorBlock.mode";

// The sorts of file a system checks for the mark of a download before they
// open; an archive's files take its mark on as it is unpacked.
const checkedOnOpening: ReadonlySet<string | undefined> = new Set(["app", "disk_image", "archive"]);

// The site's chapters as a result's file holds them: shifted and trimmed to
// the stretches its cut kept (a part's included), else, for a record from
// before they were recorded, to the ones its segments asked for.  Every end
// known, since a ranged file's own length says none.
const chaptersHeld = (offer: Offer, record: ResultRecord | undefined): ReadonlyArray<Chapter> => {
  if (offer.chapters === undefined) return [];
  const cutBefore = record?.cut?.segments;
  const keptBefore =
    record?.cut?.kept ??
    (cutBefore === undefined ? undefined : keptStretches({ segments: cutBefore }, offer.duration));
  return shiftChapters(filledChapters(offer.chapters, offer.duration), keptBefore);
};
// A pass's record with the shape its cover was cropped to, which a pass
// reports only as embedded.
const withShape = (record: ResultRecord, square: boolean | undefined): ResultRecord =>
  record.embedded?.cover === true && square === true
    ? { ...record, embedded: { ...record.embedded, square: true } }
    : record;
// What a done task's rework remakes: its container, embedding, SponsorBlock,
// and the picture's codec, which Convert makes from the delivered file.
const reworked = (key: string) =>
  key === "container.video" ||
  key === "container.audio" ||
  key === "quality.codec" ||
  key === "convert.missing" ||
  key.startsWith("embed.") ||
  key === "cover.shape" ||
  key.startsWith("sponsorBlock.");

// Whether an edit to `key` changes it on the task now, and how
// (ARCHITECTURE.md, Tasks, "Whether a choice can still change"): before
// its first reader starts it changes now; once it has, it is fixed.  On an
// unended task holding downloaded parts, a changed fetch choice (or the
// folder or the library type) is fixed by them until Start over, and once
// its media is delivered the folder is fixed as delivered: what is left
// goes beside the result's files.  Turning an extra off stops its own
// running step, or is refused while a running pass makes it (`endsEarly`).
// On a done task what made the media is fixed as delivered, with Download
// again; a change to the container, embedding or SponsorBlock is made by
// rework when the task made the result; and extras apply at Retry.  On a
// failed or cancelled task everything applies at Retry, but the fetch's
// choices and the folder while its files carry.
// A list's task is judged by what the planner says its entries' tasks
// read: a choice changes now while a task under it that has not ended
// reads it from its layer and can still take it (a choice about one input
// is read by none, and an item's task reads neither a walk's choices nor
// the one that turns list files on, which a list's task under it does).
// An ended list's task reads its walk's choices at a Retry, except which
// entries, how many and the order once its question was answered, which
// stay fixed; its other choices apply at a Retry or check once no task
// under it would take them, and so do an unended one's once its walk is
// complete (nothing left to list, screen or probe, no question holding it)
// and none would; an ended list's task that has a list's task under it
// which has not walked takes its walk's choices now, an answered list's
// which entries, how many and order aside.  What its own list files are
// named and placed by, the folder, the library type and the names, follow
// its own verdict beside that: the edit changes now for the tasks that
// take it, and reports that the files keep theirs.
// Undefined for a choice this core doesn't act on.
export const editabilityOf = (state: TaskState, key: string, ctx: Ctx): Editable | undefined => {
  if (!isBuilt(key)) return undefined;
  const l = ctx.list;
  if (l === undefined) return ownEditability(state, key, ctx);
  const ended = isEnded(state);
  // An ended list's task reads the walk's choices only when it is retried,
  // which reads those an answer decided as it left them; a list's task
  // under it that has not walked reads them from its layer now.
  if (ended && walkChoice(key)) {
    const locked = l.answered && (key === "entries" || key === "howMany" || key === "order");
    if (locked) return { code: "fixed", params: { why: "started" } };
    // A list's task under it that has not walked takes them now.
    return l.takes.has(key) ? { code: "changes_now" } : { code: "at_retry" };
  }
  const own = ownEditability(state, key, ctx);
  // The rest its entries' tasks read from its layer: a task under it that
  // takes the choice now makes the edit change now, whatever the list's own
  // files do with it (`notMadeOf` says what they keep).  Otherwise an ended
  // list's own verdict stands for its own files and a Retry or check for
  // the rest.
  if (l.takes.has(key) && (ended || own?.code === "fixed")) return { code: "changes_now" };
  // Its walk complete and nothing under it takes the choice: what it reads
  // of its own is its walk's and its files', so a Retry or check does.
  if (
    l.walked &&
    !l.takes.has(key) &&
    own?.code === "changes_now" &&
    !walkChoice(key) &&
    !listFileChoice(key)
  )
    return { code: "at_retry" };
  return ended && !(l.files && listFileChoice(key)) ? { code: "at_retry" } : own;
};
const ownEditability = (state: TaskState, key: string, ctx: Ctx): Editable | undefined => {
  const reader = readerOf(key);
  const fixed = (why: Why): Editable => ({ code: "fixed", params: { why } });
  const byFiles = reader === "fetch" || key === "folder" || key === "libraryType";
  // A remake stays the sort its add gave it: an edit can't turn it into a
  // cut of the whole file, so what isn't packaging is fixed.
  if (ctx.remake === true && state !== "done" && !packagesOnly(key)) return fixed("outcome");
  if (state === "failed" || state === "cancelled")
    return ctx.files && byFiles ? fixed("downloaded_part") : { code: "at_retry" };
  if (state === "done")
    return reworked(key)
      ? ctx.owns === false
        ? fixed("delivered")
        : { code: "rework" }
      : key.startsWith("extras.") || key.startsWith("subtitles.")
        ? { code: "at_retry" }
        : fixed("delivered");
  // Names kept past `begin` hold until a restart.
  if (key in ((ctx.steps[KEPT] ?? {}) as Kept)) return fixed("started");
  // Item or list is read by the look-up alone: once a step has started or an
  // answer decided the task, it is the one it is until a Retry.
  if (key === "itemOrList") return ctx.lookUp === true ? { code: "changes_now" } : fixed("started");
  if (ctx.delivered === true && key === "folder") return fixed("delivered");
  const ends =
    ctx.plan === undefined || ctx.running === undefined
      ? undefined
      : endsEarly(ctx.plan, key, ctx.running);
  if (ends?.code === "fixed") return fixed("started");
  if (ends?.code === "stops_step") {
    const c = contractStepOf(ends.step);
    return {
      code: "stops_step",
      params: { step: c.kind, ...(c.output === undefined ? {} : { output: c.output }) },
    };
  }
  if (ends?.code === "changes_now" || switches(key)) return { code: "changes_now" };
  const step = readerStep(key);
  if (step === undefined || !(step in ctx.steps)) return { code: "changes_now" };
  return ctx.files && byFiles ? fixed("downloaded_part") : fixed("started");
};

// A task's state as an answer that lists tasks (`add`'s, `wait`'s) shows
// it, the contract's ListedTaskState (records.ts): an unended one's wait
// alone, which says a question is open.
export const listedState = <
  S extends { readonly _tag: string; readonly wait?: unknown; readonly question?: unknown },
>(
  s: S,
) => {
  if (s._tag !== "queued" && s._tag !== "active") return s;
  return { _tag: s._tag, ...(s.wait === undefined ? {} : { wait: s.wait }) };
};

// A task's state: queued until the epoch's first step that makes an output
// starts, or it has an output this attempt epoch, such as a result `begin`
// finds it already has, and active from then until it ends, whatever it
// waits on; a list's task, which makes no output of its own, is active
// once its walk starts, a look-up's once it is answered (`becameList`).
// In SQL, so every task row carries it.  Why: a task held after it began
// downloading never reads as not started.
const STATE = `CASE WHEN t.end_state IS NOT NULL THEN t.end_state
  WHEN t.started IS NOT NULL OR EXISTS (
    SELECT 1 FROM tasks_outputs o WHERE o.task = t.id AND o.epoch = t.epoch) THEN 'active'
  ELSE 'queued' END`;
const stateOf = (t: LightFacts): TaskState => t.state;

// The lane the steps that open or fill in a question run in, a list's
// asking page included (ARCHITECTURE.md, Questions, "A question holds back
// only the step that uses its answer"): the question lane, since every add
// is once until subscriptions.
const askingLane: Lane = "question";

// What pauses a task, or its step in `lane` (verbs.ts, "One pause rule").
// A task that becomes paused stops its running step, keeping its
// work folder, or has its waiting step withdrawn from the Dispatcher, and is
// readied when nothing pauses it.  An entry's task copies its list's task's
// want record, stamp included (`addEntryTask`); a list's task paused by its
// own want doesn't end until it is resumed.  Its Pause and Cancel go to the
// tasks under it too, and its Resume or Start now to each still holding the
// pause it copied (`writeWant`).  A paused list still finishes looking up what its answer
// kept: the entry probes of the rows the answer kept run through the pause,
// or start after it, and decide their entries when they end, since deciding
// is not downloading; every other probe of the walk stays held until Resume.
// Why: an answer given while a list is paused adds tasks that hold back with
// it and go with its Resume.
// `rest`: for a probe alone, the stamp of the person's last ask to look up
// or walk what it leads to (`walkRestOf`; verbs.ts, `TaskWantNow.rest`),
// which passes a pause asked before it; never for a step that makes a
// download, so no Retry, switch or Download lets an item through its add's
// pause.
const pausedOf = (t: LightRow, a: AddRow, q: QueueRow, lane: Lane = "turn", rest?: number) =>
  t.ended !== null
    ? undefined
    : pausedBy(
        { want: t.want, at: t.want_at, ...(rest === undefined ? {} : { rest }) },
        { want: a.want, at: a.want_at },
        lane === "question" ? undefined : { want: q.want, at: q.want_at },
      );

// Whether the downloads a write's yes adds wait paused (`Size.paused`); every
// size the core offers, or skips a write for, reads this one rule: the
// write's own Add without starting (`own`); else, under the task `t`, its
// add's pause or its own, which a list's entries copy with its want record,
// unless a newer Start now on it lets them go, and once it ended, its add's
// pause alone, since its Retry writes it going.  The queue's pause is a
// switch over every download, not what this yes does.
type WantFacts = {
  readonly want: string | null;
  readonly want_at: number | null;
  readonly ended: number | null;
};
const addsPaused = (t: WantFacts, a: AddRow, own: boolean) =>
  own ||
  (t.ended !== null
    ? a.want === "paused"
    : pausedBy({ want: t.want, at: t.want_at }, { want: a.want, at: a.want_at }) !== undefined);
// The same for an add's Download over the tasks it covers: paused only when
// every one of them adds paused, else some of what it adds starts.
const coverAddsPaused = (
  covered: ReadonlyArray<{ readonly t: WantFacts }>,
  a: AddRow,
  own: boolean,
) =>
  own ||
  (covered.length === 0 ? a.want === "paused" : covered.every((c) => addsPaused(c.t, a, false)));

// A task's own want, go when none was written.
const wantOf = (t: LightRow): TaskWant => (t.want as TaskWant | null) ?? "go";

const factsOf = (
  t: LightFacts,
  a: AddRow,
  q: QueueRow,
  more: {
    readonly older?: boolean;
    readonly tryable?: boolean;
    readonly ownStepRuns?: boolean;
  } = {},
): Facts => ({
  state: stateOf(t),
  want: wantOf(t),
  pausedBy: pausedOf(t, a, q),
  failure: t.failure_code ?? undefined,
  ...(isListTask(t) ? { list: true } : {}),
  ...(t.quiet === 1 ? { quiet: true } : {}),
  ...(t.quiet === 1 && t.unticked === 1 ? { unticked: true } : {}),
  // A profile its link's site gave it is no one's pick.
  ...(t.profile_own === 1 && t.profile_site === 0 ? { ownProfile: true } : {}),
  ...more,
});

// The profile a task reads: its own, else its list's, else its add's.
const profileOf = (t: LightFacts, a: AddRow): string =>
  (t.profile_own === 1 ? t.profile : t.follow?.profile) ?? a.profile;

// The speed limit a task's downloads follow, as `profileOf` follows a
// profile: its own, else the nearest list task's above it that has one, else
// its add's.  An add's only task has none of its own: a write of one goes to
// its add (`landsOnAdd`).  A download that ended follows none, so a change
// tells no one of the thousands a list has made.
const speedLimitOf = (
  t: TaskFacts,
  a: AddRow,
):
  | { readonly limit: number; readonly from: "own" | "list" | "add"; readonly task?: string }
  | undefined => {
  if (t.ended !== null && !isListTask(t)) return undefined;
  if (t.speed_limit !== null) return { limit: t.speed_limit, from: "own" };
  const list = parse<{ readonly id: string; readonly limit: number }>(t.speed_follows);
  if (list !== undefined) return { limit: list.limit, from: "list", task: list.id };
  return a.speed_limit === null ? undefined : { limit: a.speed_limit, from: "add" };
};

// Which profile a link gets (ARCHITECTURE.md, Adds and subscriptions,
// "Which profile a link gets"): the add's own pick, else its link's site's,
// else the device's, resolved per link when the add is made and kept on
// it (`profilesFor`).  Where it came from is what was stored, but a pick
// equal to what the link's site remembers is the site's, since the site's
// profile is then the one that shows.
type ProfileFrom = "download" | "site" | "yours";
// An add's Remember met a removed profile, which no site keeps: the add's
// transaction rolls back.
class RememberRemoved {
  readonly profile: string;
  constructor(profile: string) {
    this.profile = profile;
  }
}

// Every link of an add was left out as in Downloads once its task was made
// (a link naming both whose task takes its item): the add's transaction
// rolls back.
class AllLeftOut {
  readonly _tag = "AllLeftOut";
}

// An add's result input named a revision the result has moved past: the add's
// transaction rolls back, nothing is made.
class ResultMoved {
  readonly i: number;
  constructor(i: number) {
    this.i = i;
  }
}

// An add's remake of a result that another remake of it hasn't ended: the
// add's transaction rolls back, nothing is made.
class RemakeUnderway {
  readonly _tag = "RemakeUnderway";
  readonly i: number;
  readonly remake: string; // the remake that hasn't ended
  constructor(i: number, remake: string) {
    this.i = i;
    this.remake = remake;
  }
}

// ---- Saved choices.  Update ‹profile› and Make this your default record,
// beside the layer a value lives on, each choice they handed over, the
// layer it went to (`profile:<key>` or `defaults`) and the version that
// write made.  For a task that reads that layer at a pin at or after the
// version, the download's own value for the choice yields to the layers
// below it: that layer's and every own layer's below it, so later edits of
// that layer reach it once a Retry, a check or Use current versions moves
// its pin.  The profile's layer is read by the tasks reading that profile;
// your defaults' by the tasks reading the profile the hand-over was judged
// for (`profile`, none for no profile), since a task reading another could
// have a value between that the judgement didn't see.  A task pinned
// before, or reading another profile, keeps its own value.  Any later write
// of the key on that layer, Back's or an edit's, even one restating its
// value, drops its marker, so the value is the download's own again; the
// Undo of either, and a later hand-over of the key, are such writes.
// Nothing is deleted from a layer, and only the layer the value lived on is
// marked: other tasks read the layers below it, and their values weren't
// handed over.
interface Hand {
  readonly layer: string;
  readonly version: number;
  readonly profile?: string;
}
type Saved = { readonly [key: string]: Hand };
// Where `copyOf` writes: a new profile (Save as new), a profile's next
// version (Update) or your defaults (Make this your default).
type CopyTarget =
  | { readonly to: "new" }
  | { readonly to: "profile"; readonly key: string }
  | { readonly to: "defaults" };
interface LayerReader {
  readonly profile: string | null;
  readonly pin: number;
}
const savedOf = (json: string | null | undefined): Saved | undefined =>
  json == null ? undefined : parse<Saved>(json);
const savedFor = (m: Hand | undefined, r: LayerReader) =>
  m !== undefined &&
  r.pin >= m.version &&
  (m.layer === "defaults" ? (m.profile ?? null) === r.profile : m.layer === `profile:${r.profile}`);
// One of a download's own layers as stored, or as a write would leave it:
// its values and their markers.
interface OwnLayer {
  readonly values: Obj | undefined;
  readonly saved: Saved | undefined;
}
const addLayerOf = (a: AddRow): OwnLayer => ({
  values: parse<Obj>(a.choices),
  saved: savedOf(a.saved),
});
// The keys a layer's markers hand to another layer while their values stay stored,
// for a download on `profile`: a marker judged for another profile hands nothing.
// With `pin`, a task's: one pinned before the hand-over still reads its own
// value, so its entry says it `waits`.
const handedKeys = (l: OwnLayer, profile: string | null, pin?: number) =>
  Object.entries(l.saved ?? {})
    .filter(
      ([k, m]) =>
        l.values !== undefined &&
        k in l.values &&
        (m.layer === "defaults"
          ? (m.profile ?? null) === profile
          : m.layer === `profile:${profile}`),
    )
    .map(([choice, m]) => ({
      choice,
      to: m.layer,
      ...(pin !== undefined && pin < m.version ? { waits: true as const } : {}),
    }));
// Whether the add is marked a look-up in its facts (`lookUpAdd` also asks
// that it still asks).
const markedLookUp = (a: AddRow) => parse<Obj>(a.facts)?.["lookUp"] === true;
// Whether `howMany`, the how many list task `task` reads, is the one its
// last how-many answer wrote (`factsOfAdd`'s `howManyAnswered`).
const howManyAnswered = (a: AddRow, task: string, howMany: unknown) => {
  const by = parse<Obj>(a.facts)?.["howManyAnswered"] as Obj | undefined;
  const answered = by?.[task];
  return answered !== undefined && howMany !== undefined && answered === howMany;
};
// The add's facts as a client reads them.  `keepOnly` (the entries an add
// takes alone, lists.ts, `keepOnlyOf`), `again` (the adds an edit made,
// by list task, lists.ts, `tookAgain`), `howManyAnswered` (the how many
// each list task's how-many answer wrote, `WalkContext.howManyAnswered`)
// and `copies` (its Download again, `Copies`) are the core's own, never a
// client's: they stay in the core, whose records stay small however many
// entries a list turned away.
const factsOfAdd = (a: AddRow) => {
  const {
    keepOnly: _keep,
    again: _again,
    howManyAnswered: _howMany,
    copies: _copies,
    ...facts
  } = parse<Obj>(a.facts) ?? {};
  return facts;
};
// The add's layer as its task reads it: of a look-up add, with the look-up's
// own choices under the stored ones (`lookUpLayer`).  `own`: the layer as
// a write would leave it, when not the stored one.  Reads that plan, ask or
// screen from the add's layer take this; those that echo or write the
// stored layer take `addLayerOf`.
const addLayerRead = (a: AddRow, own: OwnLayer = addLayerOf(a)): OwnLayer =>
  markedLookUp(a) ? { ...own, values: lookUpLayer(own.values) } : own;
// A download's own layers as `r` reads them: its add's, its list tasks'
// (outermost first) and its task's, each without the keys that a marker on
// it or on an own layer above it hands to a layer `r` reads.
const ownAs = (
  r: LayerReader,
  own: {
    readonly add: OwnLayer;
    readonly list: ReadonlyArray<OwnLayer>;
    readonly task?: OwnLayer;
  },
) => {
  const handed = new Set<string>();
  const read = (l: OwnLayer | undefined) => {
    for (const [k, m] of Object.entries(l?.saved ?? {})) if (savedFor(m, r)) handed.add(k);
    const values = l?.values;
    if (values === undefined || handed.size === 0) return values;
    const kept = Object.entries(values).filter(([k]) => !handed.has(k));
    return kept.length === Object.keys(values).length
      ? values
      : kept.length === 0
        ? undefined
        : Object.fromEntries(kept);
  };
  // Top down, so a marker reaches every layer below its own.
  const task = read(own.task);
  const list: Array<Obj | undefined> = [];
  for (let i = own.list.length - 1; i >= 0; i--) list[i] = read(own.list[i]);
  return { task, list, add: read(own.add) };
};
// Whether the layer a task's edits write sets `key` for reader `r`, rather
// than handing it to another layer: the contract's `own`, with
// the value there when the plan applies another that a started step read.
// A value the merge passes over (`decides`) is no value of its own; a
// `none` is one.
const ownOf = (l: OwnLayer, r: LayerReader, plan: Plan) => (key: string) => {
  const v = l.values?.[key];
  if (!decides(key, v) || savedFor(l.saved?.[key], r)) return undefined;
  const c = plan.choices[key];
  return c?.layer === "started" && !same(c.none === true ? "none" : c.value, v) ? { later: v } : {};
};
// A layer's markers once a write sets or unsets `keys`.
const unmarked = (saved: Saved | undefined, keys: Iterable<string>): Saved | undefined => {
  if (saved === undefined) return undefined;
  const out: Record<string, Saved[string]> = { ...saved };
  for (const k of keys) delete out[k];
  return Object.keys(out).length === 0 ? undefined : out;
};
// The keys a patch writes, `null` unsetting the whole layer.
const writtenKeys = (before: Obj, write: Obj | null) =>
  write === null ? Object.keys(before) : Object.keys(write);
const inputUrl = (t: Pick<TaskRow, "input">) => parse<{ url?: string }>(t.input)?.url ?? "";
// The result an action's task acts on, when its input is one.
// Whether a call edits a task to run again: a Retry or a Start over.
const restartsTask = (call: { readonly [k: string]: unknown }): boolean =>
  (
    (call["batch"] as ReadonlyArray<{ readonly patch?: { readonly [k: string]: unknown } }>) ?? []
  ).some((b) => b.patch?.["retry"] === true || b.patch?.["startOver"] === true);

const resultOf = (t: { readonly input: string }): string | undefined => {
  const i = parse<{ _tag?: string; id?: string }>(t.input);
  return i?._tag === "result" ? i.id : undefined;
};
// Whether a task's rework is an action's remake of its result: a task of its
// own, ending as any, not a done task's rework epoch.  `remakesWhere` asks
// the same in SQL.
const remakes = (t: { readonly rework: string | null }) =>
  t.rework !== null && parse<{ action?: true }>(t.rework)?.action === true;
// What a call naming task `t` deletes beyond its payload: a remake's run
// again, wherever its batch names `t`.
const deleteFactsOf = (
  t: { readonly id: string; readonly rework: string | null },
  call: { readonly [k: string]: unknown },
): DeleteFacts => (remakes(t) ? { remaking: namingTask(call, t.id) } : {});
// The file an action's probe found its source in, which the task's fetch data
// holds, so that every read of the plan is a read of the row, never of the
// disk; the pass reads the disk again before it starts (`sourceNow`).
interface ActionSource {
  readonly result: string;
  readonly path: string;
  readonly parts: ReadonlyArray<string>;
  readonly stem: string;
  readonly own?: ResultRecord["own"]; // the tags that came with its item's file
}
const sourceOf = (t: {
  readonly input: string;
  readonly fetch_data: string | null;
}): ActionSource | undefined =>
  resultOf(t) === undefined
    ? undefined
    : ((parse<FetchData>(t.fetch_data)?.data as { source?: ActionSource } | null)?.source ??
      undefined);
// What a task is called, which its record's `name` says and every client
// shows for it: its offer's title, else the link or file path it was added from.
const taskNameOf = (summary: { readonly title?: string | undefined } | undefined, t: LightRow) => {
  const input = parse<{ url?: string; path?: string }>(t.input);
  const title = summary?.title;
  return title !== undefined && title !== "" ? title : (input?.url ?? input?.path ?? "");
};
// An entry filter a list task's walk reads, rather than one on parts.
const isEntryFilter = (key: string) =>
  key.startsWith("filter.") && (readerOf(key) === "screen" || readerOf(key) === "tabs");
// An entry filter the task's walk already reads fixed, so an edit to it
// leaves what the walk decided: one an open which-entries question reads
// live decides nothing before the answer.
const refilters = (t: TaskRow) => (key: string) =>
  isEntryFilter(key) && readerStep(key)! in startedSteps(t);
// Its probe ended this epoch, writing its offer.
const probed = (t: TaskRow) => t.offer !== null;
// The list a task's probe found, once that probe ended.
const listOffer = (t: TaskRow) => parse<Offer>(t.offer)?.list;
// Whether the task's link is the person's own, straight to one file: the one
// kind of download whose link may stop working, take a new one or start over
// (ARCHITECTURE.md, Failures, "A link that stopped working").
const ownFile = (t: TaskRow) => {
  const file = parse<Offer>(t.offer)?.file;
  return file !== undefined && file.listed !== true;
};
const linkStateOf = (t: TaskRow): LinkState => parse<LinkState>(t.link_state) ?? {};
// Its link is looked up again before its fetch goes on.
const asksLink = (t: TaskRow) => linkStateOf(t).asks === true;
// The link it goes on from: its own, or the new one that took its place.
const linkNow = (t: TaskRow) => linkStateOf(t).link ?? inputUrl(t);
// The size an offer of one file says it has.
const fileSize = (o: Offer | undefined) => o?.formats[0]?.size;
// The task's first probe, while it runs this epoch.
const firstProbe = (t: TaskRow, step: StepRef) =>
  step.kind === "probe" && step.on === undefined && !probed(t);
// A probe step of a list task's walk, its first probe included.
const walkProbe = (t: TaskFacts, step: StepRef) =>
  step.kind === "probe" && (step.on !== undefined || isListTask(t));
// A list task, which its walk lists (lists.ts): its probe found a list, or,
// until that probe ends, its walk has listed its own list this epoch.  It
// is one from its first listing on, everywhere, not only to its question
// (`walksList`).
const isListTask = (t: LightFacts) => t.found_list === 1 || (t.offered === 0 && t.listed);
// What download an input of an add leads to as far as `recognize` tells
// before any probe: two inputs repeat when theirs are the same ("Two
// inputs that turn out", below).  A link naming both an item and a list
// leads to the item alone or to the list as its answer says, so it is the
// same only as another naming both of them; the rest, by the item they
// name, else by the cleaned link.
const downloadKey = (r: Extract<Recognized, { _tag: "link" }>) =>
  r.item === undefined
    ? r.cleaned
    : r.names !== "both"
      ? `${r.item.site}\u0000${r.item.id}`
      : `${r.item.site}\u0000${r.item.id}\u0000${
          r.list?.key === undefined ? r.cleaned : `${r.list.key.site}\u0000${r.list.key.id}`
        }`;
type Link = Extract<Recognized, { _tag: "link" }>;
// How an add takes one of its inputs (`takings`), which `plan` shows before
// it: left out as one Arroxy doesn't download, with its reason, or as a
// repeat of input `of`, an earlier kept one; else kept.  `link` is what
// `recognize` says of a link, where it says anything.
type Taking =
  | { readonly _tag: "file" }
  | { readonly _tag: "result"; readonly id: string }
  | {
      readonly _tag: "ignored";
      readonly code: keyof typeof ignoredCodes;
      readonly params?: Obj;
      readonly link?: Link;
    }
  | { readonly _tag: "repeat"; readonly of: number; readonly link: Link }
  | { readonly _tag: "kept"; readonly link: Link };
// Whom a change to a task's own choices reaches: every download its
// list adds read a list task's layer too, wherever it is stored.  Before
// its walk lists, only a link that takes its list says so (`takesList`):
// one that names an item may still turn out to be a list (sites.ts,
// `Recognized`).  A subscription's list task adds `checks` once
// subscriptions are built.
const choicesReachOf = (t: TaskFacts, takesItsList: boolean) =>
  isListTask(t) || (!probed(t) && takesItsList) ? "entries" : !probed(t) ? "unknown" : "task";

const PROGRESS_EVERY = 200_000; // µs between a task's progress events
const REMOVE_DONE_AFTER = 5_000_000; // µs from a task's done end to its removal
// The most sets' reaches this start holds, and the keys they may hold in
// all (`keepReach`).  Beside them, those a live watch last sent are
// pinned, counting against neither limit (`liveActions`).
const KEEP_REACHES = 1_000;
// How often a task whose end couldn't be written looks whether the database
// takes a write again (`failOrWait`), and the longest it waits, in ms.
const WRITE_AGAIN = 30_000;
const WRITE_AGAIN_MOST = 3_600_000;
const KEEP_KEYS = 200_000;
const FOUND_FOR = 60_000_000; // µs a hold may last for its step to keep the folder its look found (`offer`)
const START_NOW_EXTRA = 3; // how far past the network's and probe's slots Start now and the question lane run
// How many new tasks are readied with the thread held (`readiedTogether`),
// and how many turns others then get before the next ones: one read of a long
// queue takes hundreds, so with a turn a chunk it would wait out the list.
// Smaller chunks answer no sooner and ready a long list later, since the
// dispatcher looks over every step between them.
const READY_CHUNK = 64;
const READY_TURNS = 256;

// A task's work folder, hidden inside the folder it delivers to, which no
// other task touches.  Why: the folder hold and the room check watch one
// drive, delivering is a rename rather than a copy across drives, and the
// system drive never fills.
// It is deleted once its task is done and has no step left to run, a
// paused one counting as left, or when the task is cancelled (`cancel`) or
// removed from the history; a failed task keeps only what its fetch steps
// wrote, finished or partial, which its restart reuses or resumes.  Tasks
// records each work folder, by its volume and the path within it, until it
// is deleted, and deletes one on an offline drive when the drive comes
// back; at each start it deletes every recorded work folder no task owns.
// Why: a crash or a cleared history never leaves partial downloads behind,
// and a paused torrent seeds again from its own copy.
// One that can't be deleted, as while another program holds a file in it,
// stays recorded for a later sweep, and nothing fails for it.  Its task,
// run again, makes its next one under this name and a number
// (`newWorkFolder`).
const workPathOf = (folder: string, task: string) => path.join(folder, `.arroxy-${task}`);

export const makeTasks = (
  sql: SqlClient.SqlClient,
  // The core's stamp clock (clock.ts).
  stamp: Effect.Effect<Micros, unknown>,
  events: Hub,
  library: Library,
  settings: Settings,
  sites: () => Sites,
  media: () => Media,
  dispatcher: () => Dispatcher,
  env: TasksEnv,
  // Of a site's sign-in, as its record shows it: whether it works, and
  // whether the user turned it Off.
  signIns: {
    readonly signedIn: (site: string) => Effect.Effect<boolean>;
    readonly isOff: (site: string) => Effect.Effect<boolean>;
    // Whether it works and downloads may go out without it.
    readonly unused: (site: string) => Effect.Effect<boolean>;
    // Where its sign-in comes from, which a fix for it follows.
    readonly fixSourceOf: (site: string) => Effect.Effect<FixSource>;
    // The ways in beside its fix that need no Explore.
    readonly offersOf: (site: string) => Effect.Effect<ReadonlyArray<Obj>>;
  },
) => {
  const files = env.files;
  // A task held on another shows that task's moves and who moves it next.
  // `waiting`: by task, the tasks whose step got such a hold on
  // it, while that is its last hold; `shown`: what their holds last showed
  // of it.  A change of the task (a pause of its add or the queue is one)
  // works that out again, and only a change of it is a change of its
  // waiters, and so on down a chain of them.
  const waiting = new Map<string, Set<string>>();
  const shown = new Map<string, { readonly at: number; readonly moves: Moves }>();
  const holdsOn = (waiter: string, task: string) =>
    dispatcher()
      .readyOf(waiter)
      .some((s) => heldOn(dispatcher().lastHold(s)) === task);
  // New tasks being readied (`readiedTogether`): a change of one waits
  // for their batch, which logs it.
  const readying = new Set<string>();
  const tell = (k: string, told: ReadonlySet<string>): Effect.Effect<void> =>
    Effect.gen(function* () {
      const waiters = waiting.get(k);
      if (waiters === undefined || told.has(k)) return;
      for (const w of waiters) if (!holdsOn(w, k)) waiters.delete(w);
      const before = shown.get(k)?.moves;
      if (waiters.size === 0) {
        shown.delete(k);
        return void waiting.delete(k);
      }
      const after = yield* movesShown(k, new Set());
      if (before !== undefined && canon(before) === canon(after)) return;
      const next = new Set([...told, k]);
      for (const w of waiters) {
        // A change of the moves its hold shows is a change of its record;
        // a task being readied is logged, and tells, with its batch.
        if (readying.has(w)) continue;
        changes.set(w, yield* mark);
        yield* events.publish({ type: "task", key: w });
        yield* tell(w, next);
      }
    }).pipe(Effect.orDie);
  // Set below, with the sections it reads.
  let listsTold: (id: string) => Effect.Effect<void> = () => Effect.void;
  const lookUpAddOf = (task: string) =>
    Effect.map(
      sql.unsafe<{ key: string }>(
        `SELECT a.key FROM tasks_tasks t JOIN tasks_adds a ON a.key = t.add_key
        WHERE t.id = ? AND ${lookUpTop}`,
        [task],
      ),
      (r) => r[0]?.key,
    ).pipe(Effect.orDie);
  // Whether an add not stored yet, with these facts and choices, is a
  // look-up (`lookUpAdd`).
  const wouldLookUp = (facts: Obj | undefined, choices: Obj | undefined) =>
    Effect.map(
      sql.unsafe<{ n: number }>(
        `SELECT 1 AS n FROM (SELECT ? AS facts, ? AS choices) a WHERE ${lookUpAdd}`,
        [JSON.stringify(facts ?? {}), choices === undefined ? null : JSON.stringify(choices)],
      ),
      (r) => r.length > 0,
    ).pipe(Effect.orDie);
  // Each task's last change, as a number that only grows across all tasks,
  // which the queue's record reads to work a task's sizes and its section
  // out again only when it changed: a task whose entry was
  // dropped and that changes again never gets back a number it had.  It is
  // on db.ts' `mark` order, so a read tells whether its view holds a change.
  const changes = new Map<string, number>();
  // Whether a value worked out now may be kept under `at`, the task's change
  // number read before working it out: what it read holds every change
  // marked up to `at`, and nothing that may roll back.  A snapshot's view
  // holds a change marked before it; outside one each query sees every
  // commit, and a change is marked after its commit, but a write
  // transaction's own writes may roll back.
  const keeps = (at: number) => Effect.map(keepsHere, (may) => may(at));
  // `keeps` for a read of many tasks, asked once.
  const keepsHere = Effect.gen(function* () {
    const view = yield* startOf;
    const outside = Option.isNone(yield* Effect.serviceOption(sql.transactionService));
    return (at: number) => (view === undefined ? outside : at < view);
  });
  // The items task `id` stands for in Downloads, as a look-up's verdict
  // may name it: the one its probe keyed it as and the one its link names,
  // so a paste of either hears when a probe keys it elsewhere.  One read
  // of its row.
  const itemsOfTask = (id: string) =>
    Effect.map(
      sql.unsafe<{ input: string; item_site: string | null; item_id: string | null }>(
        `SELECT input, item_site, item_id FROM tasks_tasks WHERE id = ?`,
        [id],
      ),
      ([t]) => {
        if (t === undefined) return [];
        const r = sites().rules.recognize(parse<{ url?: string }>(t.input)?.url ?? "");
        const linked = r._tag === "link" ? r.item : undefined;
        const keyed = t.item_site === null || t.item_id === null ? undefined : itemOfTaskRow(t);
        return [
          ...new Set([keyed, linked].flatMap((k) => (k === undefined ? [] : [itemKeyOf(k)]))),
        ];
      },
    ).pipe(Effect.orDie);
  // The look-up adds whose verdict names one of `items` (keys as
  // `itemKeyOf` gives them), by item, with their task: each quiet
  // top-level task waiting for its add's Download (`waitingTask`, a failed
  // one included) by the item its record's in-Downloads verdict judges, a
  // link naming an item as its probe keyed it and one naming both as its
  // link reads, whether or not it takes its list.  Read through the item
  // index, and `tasks_tasks_unkeyed` for the tasks no probe keyed yet, which
  // hold a link naming both that takes its list; never a scan of every task,
  // so each index is named: SQLite can't use the item index for a list of
  // pairs, and reads every pasted link's task instead.
  const lookUpsOf = (items: ReadonlySet<string>) =>
    Effect.gen(function* () {
      const by = new Map<string, Array<{ readonly id: string; readonly key: string }>>();
      if (items.size === 0) return by;
      const keys = [...items].map((k) => {
        const i = itemOfKey(k);
        return [i.site, i.id];
      });
      const rows = yield* sql.unsafe<{
        id: string;
        key: string;
        input: string;
        item_site: string | null;
        item_id: string | null;
      }>(
        `WITH named(at) AS (
          SELECT i.rowid FROM json_each(?) k CROSS JOIN tasks_tasks i INDEXED BY tasks_tasks_by_item
            ON i.item_site = k.value ->> '$[0]' AND i.item_id = k.value ->> '$[1]'
          UNION ALL
          SELECT rowid FROM tasks_tasks INDEXED BY tasks_tasks_unkeyed
          WHERE item_site IS NULL AND input_index IS NOT NULL
            AND (ended IS NULL OR end_state = 'failed'))
        SELECT t.id, a.key, t.input, t.item_site, t.item_id FROM named
        CROSS JOIN tasks_tasks t ON t.rowid = named.at JOIN tasks_adds a ON a.key = t.add_key
        WHERE +t.input_index IS NOT NULL AND (t.ended IS NULL OR t.end_state = 'failed')
          AND ${lookUpTop} AND ${quietWhere}`,
        [JSON.stringify(keys)],
      );
      for (const q of rows) {
        const r = sites().rules.recognize(parse<{ url?: string }>(q.input)?.url ?? "");
        if (r._tag !== "link") continue;
        const item = r.names === "both" ? r.item : itemOfTaskRow(q);
        if (item === undefined || !items.has(itemKeyOf(item))) continue;
        const k = itemKeyOf(item);
        by.set(k, [...(by.get(k) ?? []), { id: q.id, key: q.key }]);
      }
      return by;
    }).pipe(Effect.orDie);
  // Once what they tell is committed, so a read an event wakes, on a
  // reader of its own, finds it; counted before the events go out, so that
  // read never finds the count it cached under.
  // A look-up's top-level task's change is its add's too: the add's
  // Download sums their questions.  So is another task's of the item a
  // look-up's quiet task names (`lookUpsOf`): whether that item is in
  // Downloads is part of the look-up's add's record, so its start or end is
  // the add's change.
  const publishAll = (cs: Iterable<Change>) =>
    Effect.gen(function* () {
      const all: Array<Change> = [];
      const counted: Array<string> = [];
      const given = [...cs].filter((c) => c.type !== "task" || !readying.has(c.key));
      const adds = new Set(given.filter((c) => c.type === "add").map((c) => c.key));
      const itemsOf = new Map<string, ReadonlyArray<string>>();
      for (const c of given) {
        all.push(c);
        if (c.type !== "task" || c.progress === true) continue;
        counted.push(c.key);
        itemsOf.set(c.key, yield* itemsOfTask(c.key));
      }
      const quiet = yield* lookUpsOf(new Set([...itemsOf.values()].flat()));
      for (const k of counted) {
        const same = (itemsOf.get(k) ?? []).flatMap((i) => quiet.get(i) ?? []);
        const lookUp = yield* lookUpAddOf(k);
        for (const add of [lookUp, ...same.filter((q) => q.id !== k).map((q) => q.key)])
          if (add !== undefined && !adds.has(add)) {
            adds.add(add);
            all.push({ type: "add", key: add });
          }
      }
      yield* sql.afterCommit(
        Effect.gen(function* () {
          for (const k of counted) changes.set(k, yield* mark);
          yield* events.publishAll(all);
          for (const k of counted) {
            yield* tell(k, new Set());
            yield* listsTold(k);
          }
        }),
      );
      return true;
    });
  const hub: Hub = { ...events, publish: (c) => publishAll([c]), publishAll };

  // Takes the offer of the epoch task `id` just left into the one it is in,
  // in the transaction that moved it.
  const offerCarried = (id: string) =>
    sql`UPDATE tasks_offers SET epoch = epoch + 1
      WHERE task = ${id} AND epoch + 1 = (SELECT epoch FROM tasks_tasks WHERE id = ${id})`;
  const factsOver = (
    columns: string,
    offer = "LEFT JOIN tasks_offers f ON f.task = t.id AND f.epoch = t.epoch",
  ) => `SELECT ${lightColumns.map((c) => `t.${c}`).join(", ")}, ${columns}, w.path AS wf, w.volume AS wf_volume, w.folder AS wf_folder, w.library_type AS wf_type,
      (SELECT count(*) FROM tasks_outputs o WHERE o.task = t.id AND o.epoch = t.epoch) AS delivered,
      (SELECT count(*) FROM tasks_outputs o WHERE o.task = t.id AND o.epoch = t.epoch
        AND o.output = 'media' AND o.state = 'delivered') AS media_delivered,
      ${STATE} AS state, ${quietWhere} AS quiet, ${headedWhere} AS headed,
      f.size IS NOT NULL AS offered, coalesce(f.list, 0) AS found_list,
      (
        WITH RECURSIVE up(task, depth) AS (
          SELECT (SELECT d.walk_task FROM tasks_decisions d WHERE d.task = t.id
                  ORDER BY d.at LIMIT 1), 1
          UNION ALL
          SELECT (SELECT d.walk_task FROM tasks_decisions d WHERE d.task = up.task
                  ORDER BY d.at LIMIT 1), up.depth + 1
          FROM up WHERE up.task IS NOT NULL AND up.depth < 64
            AND NOT EXISTS (SELECT 1 FROM tasks_tasks o WHERE o.id = up.task AND o.profile_own = 1)
        )
        SELECT json_object('id', p.id, 'profile', p.profile, 'site', p.profile_site)
        FROM up JOIN tasks_tasks p ON p.id = up.task
        WHERE p.profile_own = 1 ORDER BY up.depth LIMIT 1
      ) AS follows
    FROM tasks_tasks t LEFT JOIN tasks_work_folders w ON w.task = t.id
      ${offer}`;
  // The nearest list task above task `t` with a speed limit of its own, up the
  // chain `follows` goes up.  In no light read, since no section, count or set
  // asks for it.
  const speedFollows = `(
        WITH RECURSIVE up(task, depth) AS (
          SELECT (SELECT d.walk_task FROM tasks_decisions d WHERE d.task = t.id
                  ORDER BY d.at LIMIT 1), 1
          UNION ALL
          SELECT (SELECT d.walk_task FROM tasks_decisions d WHERE d.task = up.task
                  ORDER BY d.at LIMIT 1), up.depth + 1
          FROM up WHERE up.task IS NOT NULL AND up.depth < 64
            AND NOT EXISTS (SELECT 1 FROM tasks_tasks o
              WHERE o.id = up.task AND o.speed_limit IS NOT NULL)
        )
        SELECT json_object('id', p.id, 'limit', p.speed_limit)
        FROM up JOIN tasks_tasks p ON p.id = up.task
        WHERE p.speed_limit IS NOT NULL ORDER BY up.depth LIMIT 1
      )`;
  const withFacts = factsOver(
    `t.speed_limit, f.offer, f.fetch_data, ${speedFollows} AS speed_follows`,
  );
  const withLight = factsOver("f.size AS offer_size", offerSaid);
  // Tasks with their facts, from a query over `withFacts`: whether a walk
  // listed its own list is Lists' to say, for those not probed yet.
  const readFacts = (query: string, params: ReadonlyArray<string | number> = []) =>
    Effect.flatMap(sql.unsafe<Stored<TaskFacts>>(query, params), withLists);
  // The parts of a stored row the database doesn't say.
  const withLists = <R extends LightFacts>(rows: ReadonlyArray<Stored<R>>) =>
    Effect.map(
      lists.ownListed(
        rows.filter((r) => r.offered === 0).map((r) => ({ task: r.id, epoch: r.epoch })),
      ),
      (listed) =>
        // In place: a set's read may hold thousands, each with some forty columns to copy.
        rows.map((r) => {
          const row = r as unknown as { listed: boolean; follow: Follow | undefined };
          row.listed = listed.has(r.id);
          row.follow = r.follows === null ? undefined : parse<Follow>(r.follows);
          return row as unknown as R;
        }),
    );

  // What a set's read keeps of each task's offer from one read to the next,
  // so that searching thousands reads none of them again: the words a
  // search matches.  `of` says which offer it was read from: a change of the
  // task gives it another change number.
  interface KeptOffer {
    readonly of: string;
    readonly words: Words;
  }
  const keptOffers = new Map<string, KeptOffer>();
  // Tasks with their facts less their offers, from a query over `withLight`.
  const readLight = (query: string, params: ReadonlyArray<string | number> = []) =>
    Effect.flatMap(sql.unsafe<Stored<LightFacts>>(query, params), withLists<LightFacts>);
  const offerOf = (t: Pick<LightFacts, "id" | "epoch" | "revision" | "offer_size">) =>
    `${t.epoch} ${t.revision} ${t.offer_size} ${changedAt(t.id)}`;
  const changedAt = (id: string) => changes.get(id) ?? 0;
  // What is kept of the offer `t` was read with; undefined once the task changed since.
  const keptOfferOf = (t: LightFacts) => {
    const kept = keptOffers.get(t.id);
    return kept?.of === offerOf(t) ? kept : undefined;
  };
  // Every task there is, as added, and every add, which a set's read picks
  // from, kept until the database changes: a search asks for them at each
  // letter, and a page, its count, its actions and its watch ask for them
  // together.  `kept`: only when they need no reading.  Undefined outside a
  // snapshot, so inside a write transaction, which sees what no one else does
  // yet.  Let go once no one asked for a while, since they hold a few KB of
  // each task.
  interface EveryTask {
    readonly rows: ReadonlyArray<LightFacts>;
    readonly byId: ReadonlyMap<string, LightFacts>;
    readonly adds: ReadonlyMap<string, AddRow>;
  }
  let lastEvery: { readonly data: object; readonly every: EveryTask } | undefined;
  const letGo = setTimeout(() => {
    lastEvery = undefined;
    lastFinished = undefined;
  }, KEPT_FOR).unref();
  const everyTask = (kept = false) =>
    Effect.gen(function* () {
      const data = yield* sameData;
      if (data === undefined) return undefined;
      if (lastEvery?.data === data) {
        letGo.refresh();
        return lastEvery.every;
      }
      if (kept) return undefined;
      const rows = asAdded(yield* readLight(withLight));
      const adds = yield* sql<AddRow>`SELECT * FROM tasks_adds`;
      const every: EveryTask = {
        rows,
        byId: new Map(rows.map((t) => [t.id, t])),
        adds: new Map(adds.map((a) => [a.key, a])),
      };
      lastEvery = { data, every };
      letGo.refresh();
      for (const id of keptOffers.keys()) if (!every.byId.has(id)) keptOffers.delete(id);
      return every;
    });
  const asAdded = (ts: ReadonlyArray<LightFacts>) =>
    ts.toSorted(
      (x, y) => x.added - y.added || x.turn_order - y.turn_order || (x.id < y.id ? -1 : 1),
    );
  // The light facts of `ids`, from every task where those are read already.
  const lightOf = (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const every = yield* everyTask(true);
      return every === undefined
        ? yield* readLight(`${withLight} WHERE t.id IN (SELECT value FROM json_each(?))`, [
            JSON.stringify(ids),
          ])
        : ids.flatMap((id) => every.byId.get(id) ?? []);
    });
  // The whole facts of `ids`, offers included, for the few of a set that need them.
  const wholeOf = (ids: ReadonlyArray<string>) =>
    Effect.map(
      ids.length === 0
        ? Effect.succeed([])
        : readFacts(`${withFacts} WHERE t.id IN (SELECT value FROM json_each(?))`, [
            JSON.stringify(ids),
          ]),
      (rows) => new Map(rows.map((r) => [r.id, r])),
    );
  // When each ended task of `ts` ended, as its record, `find`'s `ended`
  // filter and order, its groups' `latest` and a watch's start read it:
  // for a list's task its entries' tasks stand for (`headedWhere`), when
  // the last task under it ended, at any depth, where that is later than
  // its walk's end, which stays its stored end; for any other, its stored
  // end, so it is never before that.  Read only where an end is shown,
  // since it walks the tree under each such list.  Why: the list finished
  // when its last download did.
  const shownEndsOf = (ts: ReadonlyArray<LightFacts>) =>
    Effect.gen(function* () {
      const last = yield* lists.lastEndsUnder(ts.filter((t) => t.headed === 1).map((t) => t.id));
      const out = new Map<string, number>();
      for (const t of ts)
        if (t.ended !== null) out.set(t.id, Math.max(t.ended, last.get(t.id) ?? t.ended));
      return out;
    });
  // The tasks whose sign-in fixes follow where a sign-in comes from
  // are told when it may have changed, for `site` or every site: a failed
  // task whose failure the site's mode or sources decide, and an open task
  // held for a sign-in or its account's check, or by a block that may offer
  // the sign-in.
  const fixesChanged = (site?: string) =>
    Effect.gen(function* () {
      for (const code of signInFailures) {
        const rows = yield* sql<{ id: string }>`SELECT id FROM tasks_tasks
          WHERE ended IS NOT NULL AND failure_code = ${code}
          ${site === undefined ? sql`` : sql`AND json_extract(failure_params, '$.site') = ${site}`}`;
        for (const r of rows) yield* hub.publish({ type: "task", key: r.id });
      }
      // Only an open task a step of which, a walk's look-up included, is
      // held on a sign-in there, or by a block one may get past, by its
      // hold's own site, since a link not looked up yet has none: its holds
      // are in memory, so no row is read per task.
      const open = yield* sql<{ id: string }>`SELECT id FROM tasks_tasks WHERE ended IS NULL`;
      for (const { id } of open)
        if (
          dispatcher()
            .readyOf(id)
            .some((step) => {
              const h = dispatcher().lastHold(step);
              return (
                h !== undefined &&
                (offersSignIn(h) || mayWantSignIn(h)) &&
                (site === undefined || (h.params as Obj)["site"] === site)
              );
            })
        )
          yield* hub.publish({ type: "task", key: id });
    }).pipe(Effect.orDie);
  const taskRow = (id: string) =>
    Effect.map(readFacts(`${withFacts} WHERE t.id = ?`, [id]), (r) => r[0]);
  // Whether the rework record in column `col` is an action's remake, as
  // `remakes` reads one.  A done task keeps its last rework's record, which
  // names no action: `IS 1` reads that as no, where `= 1` would give NULL,
  // which a NOT keeps NULL and so matches no row.
  const remakesWhere = (col: "rework" | "o.rework" = "rework") =>
    sql.literal(`json_extract(${col}, '$.action') IS 1`);
  // The remake of result `id` that hasn't ended, other than task `except`
  // (an action's, `remakesWhere`: an edit's rework of the download that made
  // it is none): its id, or undefined when there is none.
  const remakingOf = (id: string, except?: string) =>
    Effect.map(
      sql<{
        id: string;
      }>`SELECT id FROM tasks_tasks WHERE ended IS NULL AND id IS NOT ${except ?? null}
          AND ${remakesWhere()} AND json_extract(rework, '$.result') = ${id}
          LIMIT 1`,
      (rows): string | undefined => rows[0]?.id,
    );
  // Every remake that hasn't ended, by its result: what `remakingOf` asks of
  // one result, for a read of many rows in one query.
  const unendedRemakes = Effect.map(
    sql<{ id: string; result: string }>`SELECT id, json_extract(rework, '$.result') AS result
      FROM tasks_tasks WHERE ended IS NULL AND ${remakesWhere()}`,
    (rows) => {
      const by = new Map<string, Array<string>>();
      for (const r of rows) {
        const ids = by.get(r.result);
        if (ids === undefined) by.set(r.result, [r.id]);
        else ids.push(r.id);
      }
      return by;
    },
  );
  const addRow = (key: string) =>
    Effect.map(sql<AddRow>`SELECT * FROM tasks_adds WHERE key = ${key}`, (r) => r[0]);
  const addsOf = (keys: ReadonlyArray<string>) =>
    Effect.map(
      sql<AddRow>`SELECT * FROM tasks_adds
        WHERE key IN (SELECT value FROM json_each(${JSON.stringify([...new Set(keys)])}))`,
      (rows): ReadonlyMap<string, AddRow> => new Map(rows.map((a) => [a.key, a])),
    );
  const queueRow = Effect.map(
    sql<QueueRow>`SELECT want, want_at, want_device, want_client, revision FROM tasks_queue WHERE one = 1`,
    (r) => r[0] ?? { want: null, want_at: null, want_device: null, want_client: null, revision: 0 },
  );
  const delivered = (id: string, epoch: number) =>
    Effect.map(
      sql<{ output: string; part: string; state: string; result: string | null }>`
        SELECT output, part, state, result FROM tasks_outputs WHERE task = ${id} AND epoch = ${epoch}`,
      (r) => r,
    );
  // The media's own row, not one of a subtitles-only task's tracks, which
  // are its media too, each under its part.
  const mediaRowOf = <O extends { readonly output: string; readonly part: string }>(
    outs: ReadonlyArray<O>,
  ) => outs.find((o) => o.output === "media" && o.part === "");
  const workFolderOf = (id: string) =>
    Effect.map(
      sql<WorkFolder>`SELECT path, volume, made_by, folder, library_type
        FROM tasks_work_folders WHERE task = ${id}`,
      (r) => r[0],
    );
  // Where a work folder is now: its path where its volume is
  // mounted, or the offline hold of its path under the volume's last mount
  // point.  `fresh` reads the mount table again, as a gate or a sweep must.
  const workAt = (w: Pick<WorkFolder, "volume" | "path">, fresh = true) =>
    Effect.flatMap(now, (at) => env.at(w.volume, w.path, at, fresh));
  // Its path as a read joins the files in it, where nothing is touched: the
  // last mount point's while its volume isn't mounted.
  const workPathNow = (w: Pick<WorkFolder, "volume" | "path">) =>
    Effect.map(workAt(w, false), (r) => r.path);
  const workDirOf = (id: string) =>
    Effect.flatMap(workFolderOf(id), (w) =>
      w === undefined ? Effect.succeed(undefined) : workPathNow(w),
    );
  // A task's file in its work folder, as `tasks_files` keeps it: the path
  // from the folder, whichever mount point the folder was at when the file
  // was made.  Undefined for a file outside the task's work folder.  An
  // engine may join a name with `/` on Windows, as yt-dlp's subtitles and
  // thumbnails do, so the path is taken apart in the OS's own form.
  const relInWork = (task: string, file: string) => {
    const name = path.basename(workPathOf("", task));
    const dirs = path.normalize(file).split(path.sep);
    const i = dirs.findLastIndex(
      (d, n) => n < dirs.length - 1 && (d === name || d.startsWith(`${name}-`)),
    );
    return i < 0 ? undefined : dirs.slice(i + 1).join(path.sep);
  };
  const inWork = (task: string, file: string) => {
    const rel = relInWork(task, file);
    if (rel === undefined) throw new Error(`${file} is not in task ${task}'s work folder`);
    return rel;
  };
  // The result's media file a rework remakes, where its volume is mounted
  // now, else under the last mount point: Library's record gives it each
  // time.
  const reworkMediaOf = (result: string) =>
    Effect.gen(function* () {
      const f = yield* library.mediaFileOf(result);
      if (f === undefined) return yield* Effect.die(`result ${result} has no media file to rework`);
      return yield* workPathNow(f);
    });
  // A task's work folder as its facts name it, for a read.
  const workPathOfFacts = (t: TaskFacts) =>
    t.wf === null || t.wf_volume === null
      ? Effect.succeed(undefined)
      : workPathNow({ volume: t.wf_volume, path: t.wf });
  const idsOfAdd = (key: string) => sql<{ id: string }>`SELECT id FROM tasks_tasks
    WHERE add_key = ${key} ORDER BY added, turn_order, rowid`;
  // Its order read apart, for SQLite's sorter carries each row whole, tens
  // of KB of offer with it, and one paste may add thousands.
  const tasksOfAdd = (key: string) =>
    Effect.gen(function* () {
      const order = yield* idsOfAdd(key);
      const at = new Map(order.map((r, i) => [r.id, i]));
      const found = yield* readFacts(`${withFacts} WHERE t.add_key = ?`, [key]);
      // One added between the two reads comes last.
      const place = (t: TaskFacts) => at.get(t.id) ?? order.length;
      return found.toSorted((x, y) => place(x) - place(y));
    });
  // An add of one input has no task layer on its task: that task's
  // answers, actions and edits write the add's layer, while its want stays
  // on the task (ARCHITECTURE.md, Choices, profiles and settings, "Each of
  // six layers").  Why: an input added alone keeps its answers in the add,
  // which a subscription's edits reach and which outlives the task, while a
  // Retry still restarts the task.  Worked out from the inputs the add was
  // given, which never change, so removing a task never moves where
  // another's go.
  const oneInput = (a: AddRow) => (JSON.parse(a.inputs) as ReadonlyArray<unknown>).length === 1;
  // Where a task's own edits and answers land: its add's layer when the add
  // has one input and no list added the task, else its own (ARCHITECTURE.md,
  // Lists, "An entry's task").
  const landsOnAdd = (t: TaskRow, a: AddRow) =>
    oneInput(a) ? Effect.map(lists.parentOf(t.id), (p) => p === undefined) : Effect.succeed(false);

  // The profile each of an add's links gets ("Which profile a link gets"),
  // given the add's own pick (`named`), each link's site (none for an input
  // that names none) and the device whose profile is the last resort.  The
  // add's own profile is the pick, else, for an add of one input, its
  // link's; else the device's, each link whose site remembers one taking
  // it as its task's own (`own`), so a profile the add names later covers
  // them all.  `remembered`: what each site remembers.
  // The site an input's link is at, as the site rules read it; none for an
  // input that names no site.
  const siteOfInput = (input: Obj | undefined): string | undefined => {
    if (input?.["_tag"] !== "link" || typeof input["url"] !== "string") return undefined;
    const r = sites().rules.recognize(input["url"]);
    return r._tag === "link" ? r.site : undefined;
  };
  // A task's site: its item's once a probe knows it, else its link's, as its
  // holds name it; none for a task added from a file.
  const siteOfTask = (t: LightRow) => t.item_site ?? siteOfInput(parse<Obj>(t.input));
  const profilesFor = (
    named: string | undefined,
    sitesOf: ReadonlyArray<string | undefined>,
    device: string | undefined,
    oneInputAdd: boolean,
  ) =>
    Effect.gen(function* () {
      const remembered = yield* settings.siteProfiles(
        sitesOf.filter((s): s is string => s !== undefined),
      );
      const siteOf = (s: string | undefined) => (s === undefined ? undefined : remembered.get(s));
      const yours = device === undefined ? STARTING_PROFILE : yield* settings.activeProfile(device);
      const one = oneInputAdd ? siteOf(sitesOf[0]) : undefined;
      const unnamed =
        one !== undefined
          ? {
              add: one,
              from: "site" as ProfileFrom,
              each: [{ profile: one, from: "site" as ProfileFrom, own: false }],
            }
          : {
              add: yours,
              from: "yours" as ProfileFrom,
              each: sitesOf.map((s) => {
                const r = siteOf(s);
                return r === undefined
                  ? { profile: yours, from: "yours" as ProfileFrom, own: false }
                  : { profile: r, from: "site" as ProfileFrom, own: !oneInputAdd };
              }),
            };
      if (named === undefined) return { ...unnamed, remembered };
      // A pick is the download's own unless it is what each link would get
      // anyway, as a link's Download names the profile its plan showed: a
      // link then keeps where its profile came from.
      const each = unnamed.each.map((e) => ({
        profile: named,
        from: e.profile === named ? e.from : ("download" as ProfileFrom),
        own: false,
      }));
      const froms = new Set(each.map((e) => e.from));
      const from: ProfileFrom = froms.size === 1 ? [...froms][0]! : "download";
      return { add: named, from, remembered, each };
    });

  // ---- The layers a task reads and what the planner knows of it.

  // `own`: the add's and task layers as the task reads them (`ownAs`).
  const layersFrom = (
    s: SettingsLayers,
    t: TaskFacts,
    own: { readonly add: Obj | undefined; readonly task: Obj | undefined },
    kept = true,
  ): Layers => {
    const { add, task } = own;
    const started = startedLayer(t, kept);
    const sources = kept
      ? Object.fromEntries(Object.entries(keptOf(t)).map(([k, v]) => [k, v.source] as const))
      : {};
    return {
      ...(s.profile === undefined ? {} : { profile: s.profile }),
      ...(s.defaults === undefined ? {} : { defaults: s.defaults }),
      types: s.types,
      ...(add === undefined ? {} : { add }),
      ...(task === undefined ? {} : { task }),
      ...(started === undefined ? {} : { started }),
      ...(Object.keys(sources).length === 0 ? {} : { startedSources: sources }),
    };
  };
  // The add's and task layers as a write would leave them, with their
  // markers once written (`unmarked`).
  interface OwnLayers {
    readonly add: OwnLayer;
    readonly task: OwnLayer;
  }
  // Settings' layers at the task's pin (or `at`), its add's and its own,
  // and the started values on top, kept names included unless `noKept`.
  // An entry's task reads its list task's layers through `forEntry`
  // (ARCHITECTURE.md, Lists, "An entry's task").
  const layersOf = (
    t: TaskFacts,
    a: AddRow,
    at: {
      readonly pin?: number;
      // Settings' layers already read for this profile and pin.
      readonly settings?: SettingsLayers;
      readonly profile?: string;
      readonly own?: OwnLayers;
      readonly noKept?: true;
    } = {},
  ) =>
    Effect.gen(function* () {
      // A task with a profile of its own keeps it whatever its list's or its add's,
      // and one with none reads its list's before its add's.
      const r: LayerReader = {
        profile:
          t.profile_own === 1 || t.follow !== undefined
            ? profileOf(t, a)
            : at.profile !== undefined
              ? at.profile
              : a.profile,
        pin: at.pin ?? t.pin,
      };
      const s = at.settings ?? (yield* settings.layers(r.profile, r.pin));
      const parent = yield* lists.parentOf(t.id);
      const chain = parent === undefined ? [] : yield* chainOf(parent);
      const read = ownAs(r, {
        add: addLayerRead(a, at.own?.add),
        list: chain.map((c) => c.own),
        task: at.own?.task ?? (yield* storedLayerOf(t.id, t)),
      });
      const mine = layersFrom(s, t, read, at.noKept !== true);
      if (parent === undefined) return mine;
      const theirs = listedLayers(s, read.add, chain, read.list);
      const listed = forEntry(theirs, parent);
      // The task for the list's own parts (ARCHITECTURE.md, Lists, "A
      // list's task screens its entries") keeps under its own layer what
      // the add's and the list task's layers set about its one input and
      // `forEntry` dropped, an ask included; under an Interactive list it
      // asks each of them.  A file name is left out: under a list no file
      // takes it.
      const self = yield* lists.isSelf(t.id);
      const star = [theirs.task, theirs.add, theirs.profile?.values, theirs.defaults].find(
        (l) => l?.["*"] !== undefined,
      )?.["*"];
      const kept = self
        ? {
            ...(star === "ask"
              ? Object.fromEntries(
                  oneInputKeys.filter((k) => k !== "fileName").map((k) => [k, "ask"] as const),
                )
              : {}),
            ...Object.fromEntries(
              Object.entries({ ...theirs.add, ...theirs.task }).filter(
                ([k, v]) =>
                  k !== "*" &&
                  k !== "fileName" &&
                  (v !== "ask" || aboutOneInput(k)) &&
                  !(k in (listed.add ?? {})) &&
                  !(listed.list ?? []).some((l) => k in l.values),
              ),
            ),
          }
        : {};
      const task = Object.keys(kept).length === 0 ? mine.task : { ...kept, ...mine.task };
      return {
        ...listed,
        ...(task === undefined ? {} : { task }),
        ...(mine.started === undefined ? {} : { started: mine.started }),
        ...(mine.startedSources === undefined ? {} : { startedSources: mine.startedSources }),
      } satisfies Layers as Layers;
    });
  // A task's own layer: a list task's lives in lists.ts (its one home,
  // which outlives the task), any other task's on its row.
  const layerOfTask = (id: string, row?: TaskRow): Effect.Effect<Obj | undefined, unknown> =>
    Effect.map(storedLayerOf(id, row), (l) => l.values);
  const storedLayerOf = (id: string, row?: TaskRow) =>
    Effect.gen(function* () {
      const home = yield* lists.layerOf(id);
      if (home.home) return { values: home.layer, saved: savedOf(home.saved) } satisfies OwnLayer;
      const t = row ?? (yield* taskRow(id));
      return {
        values: parse<Obj>(t?.choices ?? null),
        saved: savedOf(t?.saved),
      } satisfies OwnLayer;
    });
  // The layer a task's own edits and answers write, as stored: where they
  // land (`landsOnAdd`) and what it holds.  Its record reads this layer back
  // as `spec.choices`, so a patch composed from it round-trips.
  const ownLayerOf = (t: TaskRow, a: AddRow) =>
    Effect.gen(function* () {
      const at = (yield* landsOnAdd(t, a)) ? ("add" as const) : ("task" as const);
      return { at, layer: at === "add" ? addLayerOf(a) : yield* storedLayerOf(t.id, t) };
    });
  // Download again's copy: task `t`'s own layer (`ownLayerOf`) with the
  // duplicates choice `again`, so it makes another copy of what it repeats
  // and its record says so; `at`, where that layer is.
  const copyWrite = (t: TaskRow, a: AddRow) =>
    Effect.map(ownLayerOf(t, a), (own) => ({
      at: own.at,
      ...writeOf(own.layer.values ?? {}, { duplicates: "again" }, own.layer.saved),
    }));
  // Stores that write as part of making the task or of learning its item,
  // not as an edit: no revision moves.  Answers which layer it went to.
  const markCopy = (t: TaskRow, a: AddRow) =>
    Effect.gen(function* () {
      const w = yield* copyWrite(t, a);
      const at = yield* stamp;
      const json = JSON.stringify(w.after);
      const marks = w.saved === undefined ? null : JSON.stringify(w.saved);
      yield* w.at === "add"
        ? sql`UPDATE tasks_adds SET choices = ${json}, choices_at = ${at}, saved = ${marks}
            WHERE key = ${a.key}`
        : sql`UPDATE tasks_tasks SET choices = ${json}, choices_at = ${at}, saved = ${marks}
            WHERE id = ${t.id}`;
      return w.at;
    });
  // The duplicates choice of the nearer of the layer task `t`'s edits write
  // and its add's that sets one.
  const ownDuplicates = (t: TaskRow, a: AddRow) =>
    Effect.map(
      ownLayerOf(t, a),
      (own): unknown =>
        own.layer.values?.["duplicates"] ?? addLayerOf(a).values?.["duplicates"] ?? null,
    );
  // Whether task `t`'s add or its Download said Download again, with nothing
  // told since of what it repeats.
  const asksCopy = (t: TaskRow, a: AddRow) =>
    Effect.gen(function* () {
      const asked =
        parse<Covered>(t.covered)?.copies ??
        (parse<Obj>(a.facts)?.["copies"] as Copies | undefined);
      return asked !== undefined && (yield* ownDuplicates(t, a)) === asked.duplicates;
    });
  // Marks task `t`, whose probe has just found `item`, a copy, where its add
  // or its Download said Download again and nothing told yet that it would
  // repeat one, as of a link the site leads elsewhere, and you have that
  // item or have it in Downloads.  Nothing its own add made counts, such as
  // an entry of a list added beside it.
  const copyOnceKnown = (t: TaskFacts, a: AddRow, item: ItemKey) =>
    Effect.gen(function* () {
      if (t.input_index === null || t.item_site !== null || !(yield* asksCopy(t, a))) return;
      const v = (yield* verdictsOf([item], a.key)).verdict(item);
      if (v === undefined) return;
      if (v._tag === "had") {
        const by = yield* library.madeBy(v.result);
        if (by !== undefined && (yield* taskRow(by))?.add_key === a.key) return;
      }
      if ((yield* markCopy(t, a)) === "add") yield* hub.publish({ type: "add", key: a.key });
    });
  // A task's own layers once `draft` is written to its add's layer
  // (`onAdd`) or its own, the markers of the keys it writes dropped.
  const draftedOwn = (t: TaskRow, a: AddRow, onAdd: boolean, draft: Obj | null | undefined) =>
    Effect.gen(function* () {
      const drafted = (l: OwnLayer, here: boolean): OwnLayer =>
        here && draft !== undefined
          ? {
              values: nonEmpty(applyPatch(l.values ?? {}, edited(l.values ?? {}, draft))),
              saved: unmarked(l.saved, writtenKeys(l.values ?? {}, edited(l.values ?? {}, draft))),
            }
          : l;
      return {
        add: drafted(addLayerOf(a), onAdd),
        task: drafted(yield* storedLayerOf(t.id, t), !onAdd),
      } satisfies OwnLayers;
    });
  // The list tasks an entry's task reads, outermost first, ending with
  // `list`, each with its own layer as stored.
  const chainOf = (list: string) =>
    Effect.gen(function* () {
      const chain: Array<{ readonly task: string; readonly own: OwnLayer }> = [];
      for (let id: string | undefined = list; id !== undefined; id = yield* lists.parentOf(id))
        chain.unshift({ task: id, own: yield* storedLayerOf(id) });
      return chain;
    });
  // The layers of `chain`'s innermost list task as its entries read them,
  // before `forEntry` on it: Settings' layers `s`, the add's layer `add`,
  // and each list task's own layer (`read`, outermost first) over the
  // layers it reads itself.  `add` and `read` are as `ownAs` gives them.
  const listedLayers = (
    s: SettingsLayers,
    add: Obj | undefined,
    chain: ReadonlyArray<{ readonly task: string }>,
    read: ReadonlyArray<Obj | undefined>,
  ): Layers => {
    let layers: Layers = {
      ...(s.profile === undefined ? {} : { profile: s.profile }),
      ...(s.defaults === undefined ? {} : { defaults: s.defaults }),
      types: s.types,
      ...(add === undefined ? {} : { add }),
    };
    chain.forEach((c, i) => {
      const base = i === 0 ? layers : forEntry(layers, chain[i - 1]!.task);
      const own = read[i];
      layers = { ...base, ...(own === undefined ? {} : { task: own }) };
    });
    return layers;
  };
  // The layers an entry of `list` with no task layer of its own reads from
  // its list tasks (`listedLayers`), its own layers read as `r` reads them.
  const entryListLayers = (
    list: string,
    s: SettingsLayers,
    a: AddRow | undefined,
    r: LayerReader,
    drafted?: OwnLayers,
  ) =>
    Effect.gen(function* () {
      const chain = yield* chainOf(list);
      // `drafted`: the layers once an answer not yet written is (`draftedOwn`).
      const own = chain.map((c, i) => (i === chain.length - 1 && drafted ? drafted.task : c.own));
      const read = ownAs(r, {
        add:
          a === undefined ? { values: undefined, saved: undefined } : addLayerRead(a, drafted?.add),
        list: own,
      });
      return listedLayers(s, read.add, chain, read.list);
    });
  // The profile a kept entry of list task `l` reads in place of the add's:
  // `given`, the one an answer gave the entry, else the one `l` reads
  // itself, which the entry follows (`Follow`) rather than copies; none when
  // neither has one; `null` is Your defaults.
  const entryProfileOf = (l: TaskFacts, given?: string): string | null | undefined => {
    if (given !== undefined) return given;
    return l.profile_own === 1 ? l.profile : l.follow?.profile;
  };
  // What a kept entry's task of list task `id` would make (lists.ts,
  // `entryMaker`), from the layers `layersOf` gives it before any layer of
  // its own: its list tasks' layers under its profile (`entryProfileOf`),
  // `profile` being one an answer gave it, which reads the choices that
  // answer changed over it, `draft` being the choices of an
  // answer not yet written, which the layers read as written (`answerDraft`),
  // `null` clearing the task's own layer.
  const entryMakerOf = (id: string, profile?: string, draft: Obj | null = {}) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      const a = t === undefined ? undefined : yield* addRow(t.add_key);
      if (t === undefined || a === undefined)
        return yield* Effect.die(new Error(`list task ${id} went`));
      const own = entryProfileOf(t, profile);
      const r: LayerReader = { profile: own === undefined ? a.profile : own, pin: t.pin };
      const drafted =
        (yield* answerWrites(t, a, draft)).length === 0
          ? undefined
          : yield* draftedOwn(t, a, yield* landsOnAdd(t, a), draft);
      const theirs = yield* entryListLayers(
        id,
        yield* settings.layers(r.profile, t.pin),
        a,
        r,
        drafted,
      );
      const layers = forEntry(theirs, id);
      return entryMaker(layers, knownOf(t, a));
    });
  // A look-up's task before its question's first answer beyond item or
  // list (`lookingUpWhere`), whether or not its add's Download covered it
  // (unlike `quietWhere`).
  const lookingUp = (id: string) =>
    Effect.map(
      sql.unsafe<{ n: number }>(
        `SELECT count(*) AS n FROM tasks_tasks t JOIN tasks_adds a ON a.key = t.add_key
        WHERE t.id = ? AND ${lookingUpWhere}`,
        [id],
      ),
      (r) => (r[0]?.n ?? 0) > 0,
    );
  // The home folders, the add's language, the site rules' library type for
  // the link, the stored pick and the item's key, which names read.
  const knownOf = (t: TaskFacts, a: AddRow): Known => {
    const r = sites().rules.recognize(inputUrl(t));
    const siteType = r._tag === "link" ? r.libraryType : undefined;
    const src = sourceOf(t);
    return {
      homes: env.homes,
      home: env.home,
      ...(isListTask(t) ? { list: true as const } : {}),
      ...(sourceOf(t) === undefined || remakes(t) ? {} : { copies: true as const }),
      language: a.language ?? env.locale,
      ...(siteType === undefined ? {} : { siteType }),
      ...(r._tag === "link" ? { names: r.names } : {}),
      ...(r._tag === "link" && r.guessed ? { guessed: true as const } : {}),
      ...(t.library_type === null ? {} : { picked: t.library_type }),
      ...(a.client === BROUGHT ? { brought: true } : {}),
      // Whether SponsorBlock covers the item's site, or the link's before the
      // probe.  A copy an action makes fetches no segments; a remake does.
      sponsorBlock:
        (src === undefined || remakes(t)) &&
        sites().rules.sponsorBlockCovers(t.item_site ?? (r._tag === "link" ? r.site : "")),
      ...(src === undefined ? {} : { beside: { stem: src.stem } }),
      ...(t.item_site === null || t.item_id === null
        ? {}
        : {
            item: {
              site: t.item_site,
              id: t.item_id,
              named: sites().rules.namedId({ site: t.item_site, id: t.item_id }),
            },
          }),
    };
  };
  const rounds = makeRounds(sql);
  // The kind a task makes: what its offer made of it, such as a video from
  // as served's picture and sound, else its plan's.
  const kindOf = (plan: { readonly made?: string; readonly kind: { readonly value: string } }) =>
    plan.made ?? plan.kind.value;
  const planOf = (t: TaskFacts, a: AddRow, offer: Offer | undefined = parse<Offer>(t.offer)) =>
    Effect.gen(function* () {
      const l = yield* layersOf(t, a);
      const target = parse<ReworkOf>(t.rework);
      if (target?.action === true)
        return resolve(
          {
            types: {},
            defaults: recordChoices(target.kind ?? "video", target.record),
            ...(l.add === undefined ? {} : { add: l.add }),
          } as Layers,
          offer,
          // SponsorBlock's segments as the site's rules cover it: the
          // SponsorBlock action fetches them.
          { ...knownOf(t, a), beside: { stem: sourceOf(t)?.stem ?? "" } },
        );
      const origin = yield* originLists(t.id);
      return resolve(l, offer, {
        ...knownOf(t, a),
        ...(origin.length === 0 ? {} : { origin }),
      });
    });
  // The kind of each done task of `ts` that made its file, as its result
  // has it from the plan that made it (`library.begin`), in one read: planning
  // each of thousands again takes seconds.
  const noKinds: ReadonlyMap<string, string> = new Map();
  const kindsMade = (ts: ReadonlyArray<LightFacts>) =>
    Effect.gen(function* () {
      const done = ts.flatMap((t) => (t.state === "done" ? [[t.id, t.epoch]] : []));
      if (done.length === 0) return noKinds;
      const made = yield* sql<{ task: string; kind: string }>`
        SELECT o.task, r.kind FROM json_each(${JSON.stringify(done)}) j
          CROSS JOIN tasks_outputs o ON o.task = j.value ->> '$[0]'
            AND o.epoch = j.value ->> '$[1]' AND o.output = 'media'
          CROSS JOIN library_results r ON r.id = o.result AND r.task = o.task AND r.epoch = o.epoch
        ORDER BY r.made`;
      return new Map(made.map((r) => [r.task, r.kind]));
    });
  // A task's kind, from `made` (`kindsMade`) or else its plan.
  const kindOfTask = (t: LightFacts, a: AddRow, made: ReadonlyMap<string, string>) =>
    Effect.gen(function* () {
      const kind = made.get(t.id);
      if (kind !== undefined) return kind;
      const whole = yield* taskRow(t.id);
      return whole === undefined ? undefined : kindOf(yield* planOf(whole, a));
    });
  // What a finished download was made with, for usage reports (uses.ts).
  const madeWith = (t: TaskFacts): Effect.Effect<Downloaded | undefined, unknown> =>
    Effect.gen(function* () {
      const a = yield* addRow(t.add_key);
      if (a === undefined) return undefined;
      const profile = profileOf(t, a);
      return {
        choices: (yield* planOf(t, a)).choices,
        ownProfile: profile !== "" && !profile.startsWith(BUILT_IN_PREFIX),
        fromList: (yield* lists.originOf(t.id)).length > 0,
      };
    });
  // The lists on a task's origin as its names read them (ARCHITECTURE.md,
  // Library types), outermost first: what Library keeps of each and the
  // entry's numbers in it.
  const originLists = (id: string) =>
    Effect.gen(function* () {
      const out: Array<OriginList> = [];
      for (const o of yield* lists.originOf(id)) {
        const l = yield* library.keptList(o.list);
        if (l === undefined) continue;
        out.push({
          list: o.list,
          kind: l.kind,
          newestFirst: l.newestFirst,
          ...(l.title === undefined ? {} : { title: l.title }),
          catalog: l.catalog,
          numbers: {
            ...(o.numbers.place === undefined ? {} : { place: o.numbers.place }),
            ...(o.numbers.date === undefined ? {} : { date: o.numbers.date }),
          },
        });
      }
      return out as ReadonlyArray<OriginList>;
    });

  // Whether the task's work folder holds files: one a step recorded, from
  // any epoch, or a partial one a running or stopped step left in it.  One
  // on a drive that is offline may hold any, so it counts as holding some.
  const holdsFiles = (id: string) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        n: number;
      }>`SELECT count(*) AS n FROM tasks_files WHERE task = ${id}`;
      if ((rows[0]?.n ?? 0) > 0) return true;
      const wf = yield* workFolderOf(id);
      if (wf === undefined) return false;
      // A volume that isn't mounted may hold any.
      const at = yield* workAt(wf);
      if (at._tag === "offline") return true;
      const names = yield* orOffline(files.readdir(at.path), undefined);
      return names === undefined || names.some((n) => !isNote(n));
    });
  // Whether Remove of the task, which failed, deletes some of its download: a
  // file a step recorded, or one a downloader left with bytes in it.  One that
  // can't be looked at may hold any.  `holds`: what `holdsFiles` said.
  const losesFiles = (t: { readonly id: string; readonly state: TaskState }, holds: boolean) =>
    Effect.gen(function* () {
      if (t.state !== "failed" || !holds) return false;
      const rows = yield* sql<{
        n: number;
      }>`SELECT count(*) AS n FROM tasks_files WHERE task = ${t.id}`;
      if ((rows[0]?.n ?? 0) > 0) return true;
      const wf = yield* workFolderOf(t.id);
      const at = wf === undefined ? undefined : yield* workAt(wf);
      if (at === undefined || at._tag === "offline") return true;
      const names = yield* orOffline(files.readdir(at.path), undefined);
      if (names === undefined) return true;
      for (const name of names) {
        if (!isDownloaded(name)) continue;
        const size = yield* files.stat(path.join(at.path, name)).pipe(
          Effect.map((st) => Number(st?.size ?? 0)),
          Effect.orElseSucceed(() => Infinity),
        );
        if (size > 0) return true;
      }
      return false;
    });
  // A queued task none of whose making steps started: the choices it reads
  // from its layers are all still its to take.  Its first probe, which
  // records the walk's steps when its link may name a list, starts none.
  // What `editabilityOf` says of a queued task whose only started steps are
  // those: every choice it reads but a list's walk's changes now.
  const untouched = (r: TaskFacts) =>
    stateOf(r) === "queued" &&
    r.wf_folder === null &&
    Object.keys(startedSteps(r)).every((k) => k === "tabs" || k === "screen");

  // `alone`: without what the tasks under a list's task make of its choices;
  // `list`: that, already worked out.
  const ctxOf = (
    t: TaskFacts,
    only: { readonly alone?: true; readonly list?: NonNullable<Ctx["list"]> } = {},
  ): Effect.Effect<Ctx, unknown> =>
    Effect.gen(function* () {
      const files = yield* holdsFiles(t.id);
      const a = yield* addRow(t.add_key);
      const plan = a === undefined || t.ended !== null ? undefined : yield* planOf(t, a);
      const owns = t.end_state === "done" ? yield* ownsResult(t) : undefined;
      const lookUp =
        t.ended === null && t.started === null
          ? ((yield* sql.unsafe<{ n: number }>(
              `SELECT count(*) AS n FROM tasks_tasks t WHERE t.id = ? AND ${undecidedTop}`,
              [t.id],
            ))[0]?.n ?? 0) > 0
          : false;
      const list =
        only.list ??
        (only.alone === true || a === undefined || !isListTask(t)
          ? undefined
          : yield* listCtxOf(t, a));
      return {
        steps: startedSteps(t),
        files,
        ...(owns === undefined ? {} : { owns }),
        ...(remakes(t) ? { remake: true as const } : {}),
        ...(t.ended === null && t.media_delivered > 0 ? { delivered: true } : {}),
        ...(plan === undefined ? {} : { plan }),
        ...(lookUp ? { lookUp: true as const } : {}),
        ...(list === undefined ? {} : { list }),
        running: (s) => runningStep({ task: t.id, epoch: t.epoch, kind: s }),
      } satisfies Ctx as Ctx;
    });

  const READER_PAGE = 8;
  // Whether `r` would read a choice from the layer an edit to the list
  // task's changes: the planner's answer (`readsFrom`) over the layers `r`
  // reads, worked out only when asked.
  const readsOf = (list: TaskFacts, a: AddRow, onAdd: boolean, r: TaskFacts) =>
    Effect.gen(function* () {
      const inner = new Set<string>();
      for (
        let p = yield* lists.parentOf(r.id);
        p !== undefined && p !== list.id;
        p = yield* lists.parentOf(p)
      )
        inner.add(p);
      return readsFrom(
        yield* layersOf(r, a),
        onAdd ? { layer: "add" } : { layer: "list", inner },
        isListTask(r),
      );
    });

  // What the tasks under a list's task make of an edit to its layer's
  // choices `keys`: those some unended one takes now, and, when `keeping`,
  // each task under it that can't take some, with why.  A task none of whose
  // making steps started takes every key it reads from the layer, a list's
  // task's walk choices apart, which its own steps fix.  The search for
  // takers stops at the first such task that takes every key, so with
  // entries still to start a call costs one page and one task's layers, not
  // the list's size; only when every task under the list has started does
  // it look at each, so a record costs as many reads as the unended tasks
  // that have.  The choices only a list's task reads are searched among the
  // list tasks alone, which an item's tasks, however many, never hold up.
  // An ended list task's own walk choices wait for its Retry.
  const readersOn = (list: TaskFacts, a: AddRow, keys: ReadonlyArray<string>, keeping: boolean) =>
    Effect.gen(function* () {
      const items = keys.filter((k) => !aboutOneInput(k));
      const takes = new Set<string>();
      const keeps: Array<readonly [string, ReadonlyArray<NotMade>]> = [];
      if (items.length === 0) return { takes, keeps };
      const ids = yield* lists.readersUnder(list.id, keeping);
      const onAdd = yield* landsOnAdd(list, a);
      const scan = (todo: ReadonlyArray<string>, listsOnly: boolean) =>
        Effect.gen(function* () {
          const mine = ids.filter((r) => !listsOnly || r.lists === 1).map((r) => r.id);
          for (let at = 0; at < mine.length; at += READER_PAGE) {
            if (!keeping && todo.every((k) => takes.has(k))) return;
            const page = mine.slice(at, at + READER_PAGE);
            const rows = yield* readFacts(
              `SELECT * FROM (${withFacts}) f WHERE f.id IN (SELECT value FROM json_each(?))`,
              [JSON.stringify(page)],
            );
            rows.sort((x, y) => page.indexOf(x.id) - page.indexOf(y.id));
            for (const r of rows) {
              if (!keeping && todo.every((k) => takes.has(k))) return;
              const reads = yield* readsOf(list, a, onAdd, r);
              const state = stateOf(r);
              const walks = isListTask(r);
              const wanted = todo.filter(
                (k) =>
                  reads(k) &&
                  (keeping || !takes.has(k)) &&
                  !(isEnded(state) && walks && walkChoice(k)),
              );
              const quick = untouched(r) ? wanted.filter((k) => !(walks && walkChoice(k))) : [];
              for (const k of quick) takes.add(k);
              const rest = wanted.filter((k) => !quick.includes(k));
              if (rest.length === 0) continue;
              // A done task whose edit isn't one rework remakes needs nothing
              // of its record beyond its state.
              const ctx =
                state === "done" && !rest.some(reworked)
                  ? ({ steps: {}, files: false } satisfies Ctx as Ctx)
                  : yield* ctxOf(r, { alone: true });
              const kept: Array<NotMade> = [];
              for (const k of rest) {
                const e = editabilityOf(state, k, ctx);
                if (!isEnded(state) && e?.code === "changes_now") takes.add(k);
                if (e?.code === "fixed") kept.push({ key: k, why: e.params.why });
              }
              if (keeping && kept.length > 0) keeps.push([r.id, kept]);
            }
          }
        });
      if (keeping) yield* scan(items, false);
      else {
        yield* scan(
          items.filter((k) => !listTaskChoice(k)),
          false,
        );
        const only = items.filter(listTaskChoice);
        if (only.length > 0) yield* scan(only, true);
      }
      return { takes, keeps };
    });

  // A list's task as editability reads it: whether its walk's question was
  // answered, whether it has list files of its own (made, or begun), whether
  // its walk is complete so no entry is still to come, and the choices among
  // `scope` that an unended task under it would take now.  While it is
  // unended and may still add entries, they take everything, so only what
  // its own files read is asked.
  const listCtxOf = (
    t: TaskFacts,
    a: AddRow,
    scope?: ReadonlyArray<string>,
    known?: ReadonlySet<string>,
  ) =>
    Effect.gen(function* () {
      const ended = isEnded(stateOf(t));
      const files = ended
        ? (yield* delivered(t.id, t.epoch)).some((o) => o.state === "delivered")
        : "begin" in startedSteps(t);
      const walked = !ended && (yield* stepEnds(t.id, t.epoch)).has("walk");
      const keys = scope ?? [...builtChoices];
      const asked = ended || walked ? keys : files ? keys.filter(listFileChoice) : [];
      const takes =
        known ??
        (asked.length === 0 ? new Set<string>() : (yield* readersOn(t, a, asked, false)).takes);
      const answered = ended && (yield* lists.walkAnswered(t.id));
      return { answered, files, walked, takes } satisfies NonNullable<Ctx["list"]>;
    });

  // Whether the task made the result its media was delivered as, which
  // rework alone may remake (ARCHITECTURE.md, Library, "Rework remakes").
  const ownsResult = (t: TaskFacts) =>
    Effect.gen(function* () {
      const result = (yield* delivered(t.id, t.epoch)).find(
        (o) => o.output === "media" && o.state === "delivered",
      )?.result;
      return result != null && (yield* library.madeBy(result)) === t.id;
    });

  const writeStarted = (id: string, epoch: number, steps: StartedSteps | undefined) =>
    sql`UPDATE tasks_tasks SET started_values = ${
      steps === undefined || Object.keys(steps).length === 0
        ? null
        : JSON.stringify({ [String(epoch)]: steps })
    } WHERE id = ${id}`;
  // Before an engine call: the values of the choices `step` first reads,
  // once per epoch, so a resumed or re-offered step keeps what it started
  // with.  An asked one is left to its answer, which a list's walk reads
  // when it comes (`answerList`).  A restart that carries the file lets go of
  // what the fetch read as off, and fetches nothing: the first step after it
  // reads that again, for the fetch.
  const recordStarted = (id: string, step: string, plan: Plan) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined) return;
      const steps = startedSteps(t);
      if (step in steps) return;
      const { fetch } = steps;
      const off =
        fetch === undefined || (step !== "pass" && step !== "deliver")
          ? {}
          : Object.fromEntries(
              Object.entries(startedValues(plan, "fetch")).filter(
                ([k]) => noneKeys.has(k) && !(k in fetch),
              ),
            );
      yield* writeStarted(id, t.epoch, {
        ...steps,
        ...(Object.keys(off).length === 0 ? {} : { fetch: { ...fetch, ...off } }),
        [step]: startedValues(plan, step),
      });
      yield* listsAbove(id);
    });
  // A list's task says what the tasks under it take from its layer
  // (`readersOn`), so its record goes out again when one of them starts a
  // step or ends.
  // A record costs about one task's layers while some task under it has not
  // started (`readersOn`), and a read of each unended one once all have, so
  // a long list's events cost what its watchers' records do, not its size.
  const ancestorsOf = (id: string) =>
    Effect.gen(function* () {
      const up: Array<string> = [];
      for (let p = yield* lists.parentOf(id); p !== undefined; p = yield* lists.parentOf(p))
        up.push(p);
      return up;
    });
  const publishTasks = (ids: ReadonlyArray<string>) =>
    Effect.forEach(ids, (key) => hub.publish({ type: "task", key }), { discard: true });
  // Tells the lists above a task (`ancestorsOf`): at once, or, inside
  // `toldOnce`, once its writes are done, since each tells its watchers its
  // whole record.
  const tellLists = (up: ReadonlyArray<string>) =>
    Effect.flatMap(ToldOnce, (later) => {
      if (later === undefined) return publishTasks(up);
      for (const id of up) later.lists.add(id);
      return Effect.void;
    });
  const listsAbove = (id: string) => Effect.flatMap(ancestorsOf(id), tellLists);

  const lastProgress = new Map<string, Micros>();
  const progressDue = new Set<string>(); // tasks whose last report waits for its window
  // Whether each task read an older version that would change it, as last
  // worked out, so a watch gets its record again when that flips.
  const olderKnown = new Map<string, boolean>();

  // One task's changes run one at a time: a want write, an offer and a
  // step's end never interleave, so a Cancel can't land between an offer's
  // check and its fetch starting.  Internal steps call the unlocked forms.
  // A change logs its event before its lock goes, and the task is marked
  // changing while its lock is held (`Hub.changing`).
  // The fiber holding a lock takes it again at once, as an atomic call's
  // writes do (`atomically`); work it hands to a child fiber waits for the
  // lock like any other, so a write never waits on such work.  A fiber that
  // holds several takes a list's task before the tasks its walk added, as a
  // walk does, and the front's writes take them in that order too
  // (`lockingAll`), so no two fibers wait on each other.  A task's lock is
  // kept while a fiber holds or waits for it, and dropped after the last.
  // Each entry also holds the task's add, read once (a task never changes
  // add), which its lock marks changing too: a task's change may be its
  // add's, a look-up's sums or a removal that takes the add, so a watch of
  // adds resumed meanwhile holds that add as a watch of tasks holds the
  // task.  A task not written yet has none to mark.
  const locks = new Map<
    string,
    { readonly lock: Semaphore.Semaphore; users: number; add?: string }
  >();
  const holders = new Map<string, number>(); // by task, the fiber holding its lock
  const addOfLocked = (id: string, l: { add?: string }) =>
    l.add !== undefined
      ? Effect.succeed(l.add)
      : Effect.map(
          sql<{ add_key: string }>`SELECT add_key FROM tasks_tasks WHERE id = ${id}`,
          (r) => {
            const add = r[0]?.add_key;
            if (add !== undefined) l.add = add;
            return add;
          },
        ).pipe(Effect.orDie);
  const locked =
    (id: string) =>
    <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.flatMap(Effect.fiberId, (fiber) => {
        if (holders.get(id) === fiber) return self;
        return Effect.acquireUseRelease(
          Effect.sync(() => {
            const l = locks.get(id) ?? { lock: Semaphore.makeUnsafe(1), users: 0 };
            locks.set(id, l);
            l.users++;
            return l;
          }),
          (l) =>
            l.lock.withPermits(1)(
              Effect.flatMap(addOfLocked(id, l), (add) => {
                const held = Effect.ensuring(
                  Effect.andThen(
                    Effect.sync(() => holders.set(id, fiber)),
                    self,
                  ),
                  Effect.sync(() => holders.delete(id)),
                );
                return hub.changing(
                  { type: "task", key: id },
                  add === undefined ? held : hub.changing({ type: "add", key: add }, held),
                );
              }),
            ),
          (l) =>
            Effect.sync(() => {
              if (--l.users === 0) locks.delete(id);
            }),
        );
      });
  // `self` under the task's lock, or `busyAnswer` at once while a look at a
  // work folder (`lookAt`) holds or waits for it; the task's last look to
  // end then wakes its lock key, for an offer to answer `wait` on.  Behind
  // any other holder an offer waits its turn, keeping the lock's order:
  // their work is the task's own, and only a look waits on a drive that
  // may not answer for long.
  const looksOn = new Map<string, number>();
  const busy = new Set<string>();
  const lockKey = (id: string) => `lock:${id}`;
  const lockedUnlessLooked =
    <B>(id: string, busyAnswer: B) =>
    <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A | B, E, R> =>
      Effect.suspend((): Effect.Effect<A | B, E, R> => {
        if (!looksOn.has(id)) return locked(id)(self);
        busy.add(id);
        return Effect.succeed(busyAnswer);
      });

  // ---- Working out the steps from the offer and what the epoch's steps
  // left (ARCHITECTURE.md, Tasks, "Steps are worked out"): the files they
  // wrote, how the steps that leave none ended, and the outputs delivered.

  interface FileRow {
    readonly step: string;
    readonly path: string;
    readonly parts: string;
    readonly format: string | null;
    readonly container: string | null;
    readonly output: string | null;
    readonly starts: number | null;
    readonly complete: number;
    readonly arrived: string | null;
  }
  const filesOf = (id: string, epoch: number) =>
    sql<FileRow>`SELECT step, path, parts, format, container, output, starts, complete, arrived
      FROM tasks_files WHERE task = ${id} AND epoch = ${epoch}`;
  // A step's end as `tasks_steps` keeps it: besides what its table's comment
  // lists (migrations/first.ts), `probe`, for a link naming both, which way
  // its probe went (`{ list }`, `onProbeEnd`), read by `probeTook`; and
  // `fetch:kept`, no end but what a stopped download had (`KeptBytes`).
  interface StepEnd {
    readonly step: string;
    readonly state: string; // done, not_made, without
    readonly data: string | null;
  }
  const stepEnds = (id: string, epoch: number) =>
    Effect.map(
      sql<StepEnd>`SELECT step, state, data FROM tasks_steps WHERE task = ${id} AND epoch = ${epoch}`,
      (rows) => new Map(rows.map((r) => [r.step, r])),
    );
  // What a stopped download had, kept in its task's `fetch:kept` row so a
  // restart still shows it: the bytes and size its downloader last said, and
  // the picks that run fetched, as `fetchRuns` names them.
  interface KeptBytes {
    readonly run: string;
    readonly done: number;
    readonly total?: number;
    readonly estimate?: true;
  }
  const setStepEnd = (id: string, epoch: number, step: string, state: string, data?: Obj) =>
    sql`INSERT OR REPLACE INTO tasks_steps (task, epoch, step, state, data)
      VALUES (${id}, ${epoch}, ${step}, ${state}, ${data === undefined ? null : JSON.stringify(data)})`;

  // A rework epoch's target: the result and what it records, as the
  // `rework` write found them (ARCHITECTURE.md, Library, "Rework remakes").
  interface ReworkOf {
    readonly outputs: ReadonlyArray<string>;
    readonly result: string;
    readonly parts: ReadonlyArray<string>;
    readonly record: ResultRecord;
    // The delivered picture's codec, as the file arrived.
    readonly codec?: string;
    readonly soundCodec?: string;
    // The kind its file holds, which it is remade as; absent in a target
    // stored before it was kept.
    readonly kind?: string;
    // An action's remake, which the add fixed (`actionSort`).
    readonly action?: true;
    // The hash Library recorded for the media file when the target was
    // read: at an action's probe, or at the edit that sends a rework.  A
    // replace refuses the remade file once another replace has changed it
    // (`replace`'s `from`), since the target is then stale.  A record from
    // an older core has none, and its replace checks only the file's whole
    // hash.
    readonly hash?: string;
  }
  // The target with its media file as the work reads it (`reworkMediaOf`).
  interface ReworkWork extends ReworkOf {
    readonly path: string;
  }
  // What a rework must do to the result's media file to reach what the
  // task's container, embedding and SponsorBlock choices give now: the
  // steps that feed it (each required), and whether anything changes.
  const reworkNeeds = (plan: Plan, offer: Offer, r: ReworkOf) => {
    const rec = r.record;
    const emb = plan.embed;
    const had = rec.embedded;
    const cutDone = rec.cut?.segments !== undefined || rec.cut?.section !== undefined;
    const sb = plan.sponsorBlock;
    const made = r.kind ?? plan.made;
    const subtitles =
      made !== "audio" &&
      emb?.subtitles === true &&
      (had?.subtitles.length ?? 0) === 0 &&
      (plan.subtitles?.tracks.length ?? 0) > 0;
    // A square cover turned back to as served is the thumbnail again.
    const thumbnail =
      emb?.cover === true &&
      (had?.cover !== true || (had.square === true && emb.square !== true)) &&
      plan.thumbnail !== undefined;
    const segments =
      sb !== undefined && !cutDone && (sb.mode === "cut" || rec.cut?.marked === undefined);
    const set = made === "audio" ? plan.container.audio : plan.container.video;
    const container = set !== undefined && set !== "auto" && set !== rec.container;
    const toggles =
      emb !== undefined &&
      ((emb.chapters && rec.cut?.marked === undefined && chaptersHeld(offer, rec).length > 0) !==
        (had?.chapters === true) ||
        emb.tags !== (had?.tags === true) ||
        (emb.cover && had?.cover === true && (emb.square === true) !== (had.square === true)) ||
        (!emb.cover && had?.cover === true) ||
        (!emb.subtitles && (had?.subtitles.length ?? 0) > 0));
    const unmark = sb === undefined && rec.cut?.marked !== undefined;
    const steps = (plan.steps ?? []).filter(
      (s) =>
        (s.step === "subtitles" && subtitles) ||
        (s.step === "thumbnail" && thumbnail) ||
        (s.step === "segments" && segments),
    );
    // Convert's codec, where the delivered picture isn't in it.
    const convert = convertsPicture(plan.choices, plan.made, r.codec);
    return {
      steps,
      convert,
      changes: subtitles || thumbnail || segments || container || toggles || unmark || convert,
      // A cut asked of a result already cut, and nothing else.
      cutAgain: sb?.mode === "cut" && cutDone,
    };
  };

  // What an action's remake does to its file, read from the result's own
  // record and the action's own choices alone, never from the layers: a
  // profile or a default that differs from how the file was made would
  // otherwise remake it, and trash the original, unasked.  Only what needs no
  // fetch is built: the file's own subtitles, chapters and cover are carried
  // as they are, its tags written again from the item's catalog, and even
  // loudness's tags measured again, since a container holds them its own way.
  interface Remake {
    readonly changes: boolean;
    // What it can't do yet, as `plan`'s `notBuilt` codes it; `repack` is
    // `repackable`'s.
    readonly notBuilt?: Exclude<keyof typeof remakeNotBuilt, "repack">;
    // The container change carries every stream of the file whole: a sound
    // that would be re-encoded, a cover a container holds none of, or a
    // picture it holds poorly is not built as a remake.
    readonly repackable: boolean;
    // Carried or written by the pass, as the file has them now.
    readonly subtitles: boolean;
    readonly chapters: boolean;
    readonly tags: boolean;
    readonly cover: boolean;
    readonly square: boolean;
    readonly loudness: boolean;
  }
  const remakeOf = (
    plan: Plan,
    rec: ResultRecord,
    own: Obj,
    // The file's own: its codecs and its parts, every one the pass carries.
    codecs: {
      readonly picture?: string;
      readonly sound?: string;
      readonly parts: ReadonlyArray<string>;
    },
  ): Remake => {
    const had = rec.embedded;
    const flag = (key: string) =>
      typeof own[key] === "boolean" ? (own[key] as boolean) : undefined;
    const set = plan.made === "audio" ? plan.container.audio : plan.container.video;
    const container = set !== undefined && set !== "auto" && set !== rec.container;
    const hadSubtitles = (had?.subtitles.length ?? 0) > 0;
    const subtitles = hadSubtitles && flag("embed.subtitles") !== false;
    const tags = flag("embed.tags") ?? had?.tags === true;
    const hadCover = had?.cover === true;
    const cover = hadCover && flag("embed.cover") !== false;
    const shape = own["cover.shape"];
    const square = cover && (shape === "square" || (shape === undefined && had?.square === true));
    const repackable =
      !container ||
      (containerFits(
        set as Container,
        plan.made === "audio" ? undefined : (codecs.picture as never),
        codecs.sound as never,
      ) === "copy" &&
        (!cover || holdsCover(set as Container)));
    const hadChapters = had?.chapters === true;
    const chapters = hadChapters && flag("embed.chapters") !== false;
    const hadLoudness = had?.loudness === true;
    // Tags the file's own pass was asked for and wrote none of are asked
    // again, as tags it holds are kept.
    const askedLoudness = hadLoudness || had?.loudnessNotTagged === true;
    // Even loudness's tags only where the file's container holds them for
    // as many sound tracks as it has: tags asked of any other file change
    // nothing.
    const into = (container ? set : rec.container) ?? "";
    const sounds = codecs.parts.filter((p) => p.startsWith("sound")).length;
    const taggable = holdsLoudnessTags(into, sounds);
    const loudness =
      taggable && (own["loudness"] === "tags" || (askedLoudness && own["loudness"] === undefined));
    const changes =
      container ||
      tags !== (had?.tags === true) ||
      subtitles !== hadSubtitles ||
      cover !== hadCover ||
      square !== (had?.square === true) ||
      chapters !== hadChapters ||
      loudness !== hadLoudness;
    const notBuilt =
      hadLoudness && own["loudness"] === "off"
        ? "untag_loudness"
        : !hadSubtitles && flag("embed.subtitles") === true
          ? "embed_subtitles"
          : !hadCover && flag("embed.cover") === true
            ? "embed_cover"
            : !hadChapters && flag("embed.chapters") === true
              ? "embed_chapters"
              : had?.square === true && cover && shape !== undefined && shape !== "square"
                ? "unsquare_cover"
                : undefined;
    return {
      changes,
      ...(notBuilt === undefined ? {} : { notBuilt }),
      repackable,
      subtitles,
      chapters,
      tags,
      cover,
      square,
      loudness,
    };
  };
  // What a remake reads of the layers: the container the file has, where it
  // is one of its kind's.  A sound alone in a video's container has none, so
  // a remake picks one that holds the sound as it is.
  const recordChoices = (kind: string, rec: ResultRecord): Obj => {
    const [key, containers]: readonly [string, ReadonlyArray<string>] =
      kind === "audio"
        ? ["container.audio", audioContainers]
        : ["container.video", videoContainers];
    return rec.container !== undefined && containers.includes(rec.container)
      ? { [key]: rec.container }
      : {};
  };

  // The offer an action's plan resolves over: Library's record of the
  // result, with no site asked and no file read.  `parts`: what its file
  // holds (`library.recordOf`).
  const resultOffer = (
    rec: NonNullable<Effect.Success<ReturnType<typeof library.resultRecord>>>,
    parts: ReadonlyArray<string>,
    container: string,
  ) =>
    Effect.gen(function* () {
      const known = yield* library.known(rec.item);
      const media = rec.files.find((f) => f.output === "media");
      return offerOfResult(
        {
          parts,
          formats: rec.formats.flatMap((f) => (f.output === "media" ? f.formats : [])) as never,
          ...(media?.arrived === undefined ? {} : { arrived: media.arrived as never }),
          container,
        },
        { link: known?.link ?? "", catalog: known?.catalog ?? {} },
      );
    });
  // Where an action on result `id` lands: beside the file it acts on, in
  // the folder that file is in now, under the result's library type, unless
  // the add's `choices` set either (ARCHITECTURE.md, Library).  `choices`
  // with what the core writes in the add's own layer, and the planner's
  // `beside`: the file's stem and what was written.  Undefined for a result
  // Library doesn't hold.
  const besideSource = (id: string, choices: Obj | undefined) =>
    Effect.gen(function* () {
      const rec = yield* library.resultRecord(id);
      if (rec === undefined) return undefined;
      const main = yield* library.mainFile(id);
      const at = main !== undefined && "path" in main ? main.path : undefined;
      const set = {
        ...(choices?.["libraryType"] === undefined ? { libraryType: rec.libraryType } : {}),
        ...(at === undefined || choices?.["folder"] !== undefined
          ? {}
          : { folder: path.dirname(at) }),
      };
      return {
        choices: { ...set, ...choices } as Obj,
        beside: { stem: at === undefined ? "" : path.basename(at, path.extname(at)), set },
      };
    });
  // The sort of the action `choices` ask of result `id` under `profile`, and
  // the plan it is sorted on, which lands beside the file (`besideSource`).
  const actionOutcome = (
    profile: string,
    pin: number,
    asked: Obj | undefined,
    language: string,
    id: string,
  ) =>
    Effect.gen(function* () {
      const src = yield* library.recordOf(id);
      const rec = yield* library.resultRecord(id);
      const place = yield* besideSource(id, asked);
      if (src === undefined || rec === undefined || place === undefined) return undefined;
      const choices = place.choices;
      const s = yield* settings.layers(profile, pin);
      const add = nonEmpty(choices);
      const layers = {
        ...(s.profile === undefined ? {} : { profile: s.profile }),
        ...(s.defaults === undefined ? {} : { defaults: s.defaults }),
        types: s.types,
        ...(add === undefined ? {} : { add }),
      } as Layers;
      const offer = yield* resultOffer(rec, src.parts, src.record.container ?? "");
      const known = {
        homes: env.homes,
        home: env.home,
        language,
        sponsorBlock: false,
        beside: place.beside,
        item: rec.item,
      };
      const plan = resolve(layers, offer, { ...known, copies: true });
      // A remake is planned over the file's own record and the add alone,
      // its segments fetched where SponsorBlock covers the site.
      const remade = resolve(
        {
          types: {},
          defaults: recordChoices(src.kind, src.record),
          ...(add === undefined ? {} : { add }),
        } as Layers,
        offer,
        { ...known, sponsorBlock: sites().rules.sponsorBlockCovers(rec.item.site) },
      );
      const sorted = actionSort(plan, remade, offer, src, choices);
      // What the file made would lack of what was asked, said before it is made.
      // Only a copy runs the layers' plan; any other outcome is of the action's
      // own choices, and where nothing is made, only what it asked is said.
      const copies = sorted.outcome === "copy";
      const runs = copies ? plan : remade;
      const made = copyFileOf(runs, offer);
      const evens =
        runs.loudness !== undefined &&
        (copies || sorted.outcome === "in_place" || choices["loudness"] !== undefined);
      const lacks: Plan["notices"] = [
        ...(copies ? (plan.notices ?? []).filter((n) => n.code === "one_sound_track") : []),
        ...(evens && made?.loudness === "off"
          ? [{ code: "loudness_not_tagged" as const, params: { container: made.container } }]
          : []),
      ];
      return { src, plan, remade, choices, lacks, ...sorted };
    });

  // Whether `plan` would only even out the loudness of `src` where it is an
  // action's copy that is evened already, or a file no evening reaches, as an
  // MP4 of several sound tracks: the copy it would make is that file again.
  // Why: an action sent over every finished file meets the copies it made the
  // last time, and would make one more of each at every round.
  const evenedAlready = (
    plan: Plan,
    offer: Offer,
    src: {
      readonly kind: string;
      readonly parts: ReadonlyArray<string>;
      readonly record: ResultRecord;
      readonly from?: MadeFrom;
    },
    own: Obj,
  ): boolean => {
    const { from, record } = src;
    if (plan.loudness !== "adjust") return false;
    if (plan.section !== undefined || plan.split !== undefined || plan.made !== src.kind)
      return false;
    if (plan.parts?.length !== src.parts.length) return false;
    const next = copyFileOf(plan, offer);
    // One that converts, or encodes the sound, makes another file.
    if (next === undefined || next.convert !== undefined || next.loudness === "adjust")
      return false;
    // Packaging the action sets of its own still changes a download's file, but
    // for what is compared below.
    const compared = ["loudness", "container.video", "container.audio", "embed.tags"];
    const packed = Object.entries(own).flatMap(([key, value]) =>
      compared.includes(key) ? [] : [{ key, value }],
    );
    if (from === undefined && (next.loudness !== "off" || outcomeOf(packed) === "in_place"))
      return false;
    // A copy of 1.1.0 or older says it by the choices its add set.
    const is = from?.made ?? {
      container: record.container,
      tags: record.embedded?.tags === true,
      loudness: from?.set["loudness"] ?? (record.embedded?.loudness === true ? "tags" : "off"),
    };
    return (
      next.container === is.container &&
      next.tags === is.tags &&
      (next.loudness === "off" || is.loudness === "tags" || is.loudness === "adjust")
    );
  };

  // What an action on a result comes to, read from the plan its choices
  // resolve to over the result's own offer, layers included: a copy when
  // anything the plan does cuts, drops or re-encodes a stream, so a profile
  // that converts makes a copy and never a remake that re-encodes; the
  // file remade in place only when the action's own choices set packaging
  // (`own`) and change how the file is packed (`remakeOf`, which reads no
  // layer); else nothing.
  const actionSort = (
    plan: Plan,
    remade: Plan,
    offer: Offer,
    src: {
      readonly kind: string;
      readonly parts: ReadonlyArray<string>;
      readonly record: ResultRecord;
      readonly codec?: string;
      readonly soundCodec?: string;
      readonly asFetched: boolean;
      readonly from?: MadeFrom;
    },
    own: Obj,
  ) => {
    const needs = reworkNeeds(plan, offer, {
      outputs: ["media"],
      result: "",
      parts: src.parts,
      record: src.record,
      ...(src.codec === undefined ? {} : { codec: src.codec }),
    });
    if (evenedAlready(plan, offer, src, own)) return { outcome: "nothing" } as const;
    // A picture whose codec nobody recorded may need the Convert the action
    // itself asks for, by its codec or its switch, whichever layer gives the
    // other: the pass reads it, for a copy, never a remake in place
    // that would trash the file as if it had been converted.
    const convertUnknown =
      src.codec === undefined &&
      (own["convert.missing"] === true || own["quality.codec"] !== undefined) &&
      convertCodecOf(plan.choices, plan.made) !== undefined;
    if (
      plan.section !== undefined ||
      (plan.made !== undefined && plan.made !== src.kind) ||
      plan.split !== undefined ||
      plan.loudness === "adjust" ||
      needs.convert ||
      convertUnknown
    )
      return {
        outcome: "copy",
        // A layer's convert or sound-only choice adds a pass only where this file
        // needs it, or may, where its codec is unknown.
        // A file that holds its loudness tags keeps them: a layer's tags add
        // nothing, and turning its adjustment off is tags, never off, which a
        // remake can't do.
        also: alsoOf(plan.choices)
          .filter(
            (r) =>
              (r.pass !== "convert" || needs.convert || convertUnknown) &&
              (r.pass !== "audio" || (plan.made !== undefined && plan.made !== src.kind)) &&
              (r.pass !== "loudness" ||
                src.record.embedded?.loudness !== true ||
                plan.choices["loudness"]?.value !== "tags"),
          )
          .map((r) =>
            r.pass === "loudness" && src.record.embedded?.loudness === true
              ? { ...r, off: { ...r.off, loudness: "tags" } }
              : r,
          )
          .concat(
            // And those the add turned off, where this file would need them,
            // so a remake made a copy says what its copy leaves out.
            offAlsoOf(plan.choices).filter(
              (r) =>
                (r.pass !== "audio" || r.on["kind"] !== src.kind) &&
                (r.pass !== "loudness" ||
                  src.record.embedded?.loudness !== true ||
                  r.on["loudness"] !== "tags") &&
                (r.pass !== "convert" ||
                  convertsPicture(
                    { ...plan.choices, "convert.missing": { value: true } },
                    plan.made,
                    src.codec,
                  )),
            ),
          ),
      } as const;
    // A picture already in the codec asked for needs no Convert, so the rest
    // of what was picked, such as a container, still may change the file.
    const others = Object.entries(own).filter(([key]) => key !== "convert.missing");
    if (outcomeOf(others.map(([key, value]) => ({ key, value }))) !== "in_place")
      return { outcome: "nothing" } as const;
    const remake = remakeOf(remade, src.record, own, {
      parts: src.parts,
      ...(src.codec === undefined ? {} : { picture: src.codec }),
      ...(src.soundCodec === undefined ? {} : { sound: src.soundCodec }),
    });
    if (remake.notBuilt !== undefined)
      return { outcome: "not_built", what: remake.notBuilt } as const;
    if (!remake.repackable || src.asFetched)
      return { outcome: "not_built", what: "repack" } as const;
    // SponsorBlock's segments to fetch and cut or mark change the file too.
    const segments = reworkNeeds(remade, offer, {
      outputs: ["media"],
      result: "",
      parts: src.parts,
      record: src.record,
    }).steps.some((x) => x.step === "segments");
    return remake.changes || segments
      ? ({ outcome: "in_place" } as const)
      : ({ outcome: "nothing" } as const);
  };

  // An output the plan names, by output and part.
  const outKey = (output: string, part?: string | null) => `${output}|${part ?? ""}`;

  // What a conversion's pass recorded when it ended (the step's `converted`).
  interface Converted {
    readonly took?: number;
    readonly before: number;
    readonly after: number;
    readonly sdr?: true;
    readonly fellBack?: true;
  }
  // A task's plan and the work it still has: the main step's picks left to
  // fetch (a complete file of this epoch keeps serving its parts whatever
  // the plan picks now, so a reprobe never throws a finished file away),
  // the fetched files a pass reads, each extra's own step and how it
  // stands, the pass's output once there is one, and each output's state.
  // A list's task (`list`) has its list's own files as its extras, and its
  // walk stands in for the main output: made and delivered once complete,
  // which its epoch records as the step end `walk`.
  const workOf = (t: TaskFacts) =>
    Effect.gen(function* () {
      const a = yield* addRow(t.add_key);
      const offer = parse<Offer>(t.offer);
      if (a === undefined || offer === undefined) return undefined;
      const plan = yield* planOf(t, a, offer);
      // The files as paths where the work folder is now.
      const base = yield* workDirOf(t.id);
      const files = (yield* filesOf(t.id, t.epoch)).map((f) => ({
        ...f,
        path: base === undefined ? f.path : joinRecorded(base, f.path),
      }));
      const ends = yield* stepEnds(t.id, t.epoch);
      const outs = yield* delivered(t.id, t.epoch);
      const target = parse<ReworkOf>(t.rework);
      const rework: ReworkWork | undefined =
        target === undefined ? undefined : { ...target, path: yield* reworkMediaOf(target.result) };
      // An action's remake asks no site and converts nothing: it does what
      // `remakeOf` says of the file.
      const remake =
        rework?.action === true
          ? remakeOf(plan, rework.record, (yield* layersOf(t, a)).add ?? {}, {
              parts: rework.parts,
              ...(rework.codec === undefined ? {} : { picture: rework.codec }),
              ...(rework.soundCodec === undefined ? {} : { sound: rework.soundCodec }),
            })
          : undefined;
      const needs =
        rework === undefined
          ? undefined
          : remake === undefined
            ? reworkNeeds(plan, offer, rework)
            : ((n) => {
                // An action's remake fetches SponsorBlock's segments alone.
                const steps = n.steps.filter((x) => x.step === "segments");
                return {
                  ...n,
                  steps,
                  convert: false,
                  changes: remake.changes || steps.length > 0,
                  cutAgain: false,
                };
              })(reworkNeeds(plan, offer, rework));
      const list = offer.list !== undefined;
      const walked = list && ends.get("walk")?.state === "done";
      const complete = (step: string) =>
        files
          .filter((f) => f.step === step && f.complete === 1)
          .map((f) => ({
            path: f.path,
            parts: JSON.parse(f.parts) as ReadonlyArray<string>,
            format: f.format ?? "",
            ...(f.starts === null ? {} : { starts: f.starts }),
          }));
      // An action reads the file it acts on, so it fetches no main output.
      const source = sourceOf(t);
      const main =
        rework === undefined && source === undefined ? plan.steps?.find((s) => s.main) : undefined;
      const mainFiles =
        source !== undefined
          ? [{ path: source.path, parts: [...source.parts], format: "" }]
          : main === undefined
            ? []
            : complete(main.step);
      const have = new Set(mainFiles.flatMap((f) => f.parts));
      const picksOf = (s: PlannedStep | undefined) =>
        s === undefined || !("picks" in s) ? [] : s.picks;
      const remaining = picksOf(main)
        .map((p) => ({ format: p.format, parts: p.parts.filter((x) => !have.has(x)) }))
        .filter((p) => p.parts.length > 0);
      const needed = new Set(plan.parts ?? []);
      // In the item's own order, as a post's files are numbered when delivered.
      const place = new Map(offer.parts.map((p, i) => [p.id, i]));
      const placeOf = (f: { readonly parts: ReadonlyArray<string> }) =>
        Math.min(...f.parts.map((x) => place.get(x) ?? Number.MAX_SAFE_INTEGER));
      const inputs = mainFiles
        .filter((f) => f.parts.some((x) => needed.has(x)))
        .sort((a, b) => placeOf(a) - placeOf(b));
      const passRow = files.find((f) => f.step === "pass" && f.complete === 1);
      const mediaOut = mediaRowOf(outs);
      const mediaDelivered = mediaOut !== undefined && mediaOut.state === "delivered";
      const needsPass = rework !== undefined || (passes(plan.made) && !list);
      // What the ended pass did and on which encoder (`onPassEnd`).
      const passShown = parse<{
        op?: string;
        encoder?: { readonly on: "cpu" | "gpu"; readonly name: string };
        converted?: Converted;
      }>(ends.get("pass:shown")?.data ?? null);
      // The bytes its stopped download had (`keepBytes`), while the picks
      // left are those that run fetched.
      const had = parse<KeptBytes>(ends.get("fetch:kept")?.data ?? null);
      const fetchKept = had?.run === JSON.stringify(remaining) ? had : undefined;
      const { unchanged, ...passEnd } =
        parse<{ embedded?: unknown; cut?: Obj; container?: string; unchanged?: true }>(
          ends.get("pass")?.data ?? null,
        ) ?? {};
      // A rework pass that changed nothing returns the result's own file,
      // outside the work folder: its end records it as unchanged.
      const pass =
        passRow !== undefined
          ? {
              path: passRow.path,
              container: passRow.container ?? "",
              arrived: parse<Obj>(passRow.arrived),
            }
          : rework !== undefined && unchanged === true && ends.get("pass")?.state === "done"
            ? { path: rework.path, container: passEnd.container ?? "", arrived: undefined }
            : undefined;
      // Each extra's own step and how it stands.
      const extras = (
        rework === undefined ? (plan.steps ?? []).filter((s) => !s.main) : (needs?.steps ?? [])
      ).map((s) => {
        const end = ends.get(s.step);
        const got = complete(s.step);
        const fetchedParts = new Set(got.flatMap((f) => f.parts));
        const left =
          s.step === "subtitles"
            ? s.picks.filter((p) => !p.parts.every((x) => fetchedParts.has(x)))
            : [];
        const state: "pending" | "done" | "not_made" =
          end?.state === "not_made"
            ? "not_made"
            : s.step === "segments"
              ? end?.state === "done"
                ? "done"
                : "pending"
              : s.step === "thumbnail"
                ? got.length > 0
                  ? "done"
                  : "pending"
                : left.length === 0
                  ? "done"
                  : "pending";
        return {
          step: s,
          state,
          files: got,
          left,
          data: parse<Obj>(end?.data ?? null),
          without: ends.get(`without:${s.step}`) !== undefined,
        };
      });
      const extraOf = (name: StepKey) => extras.find((e) => e.step.step === name);
      const mainDone = list
        ? walked
        : source !== undefined || (main !== undefined && remaining.length === 0);
      // The outputs of their own: files Media makes beside the media, and a
      // subtitles-only task's media, its tracks as files.
      const own = (rework === undefined ? (plan.outputs ?? []) : []).flatMap(
        (o): ReadonlyArray<PlannedOutput> =>
          o.output !== "media"
            ? [o]
            : plan.made !== "subtitles"
              ? []
              : (plan.subtitles?.tracks ?? []).map((tr) => ({
                  ...o,
                  part: tr.part,
                  language: tr.language,
                })),
      );
      const ownMade = (o: PlannedOutput) =>
        files.find(
          (f) =>
            isOutputRow(f) &&
            f.complete === 1 &&
            f.output === o.output &&
            (o.part === undefined || (JSON.parse(f.parts) as Array<string>).includes(o.part)),
        );
      const rowOf = (o: PlannedOutput) =>
        outs.find((x) => x.output === o.output && x.part === (o.part ?? ""));
      // Split into chapters, after the pass, from its file: what it made,
      // once it ended, each file with its chapter (an empty list: not split).
      const splitting = rework === undefined && needsPass && plan.split !== undefined;
      const splitEnd = ends.get("split");
      const split =
        splitting && splitEnd?.state === "done"
          ? (
              parse<{ files?: ReadonlyArray<{ path: string; number: number; title: string }> }>(
                splitEnd.data,
              )?.files ?? []
            ).map((c) => {
              const at = base === undefined ? c.path : joinRecorded(base, c.path);
              const row = files.find(
                (f) => f.step === "split" && f.complete === 1 && f.path === at,
              );
              return { ...c, path: at, arrived: parse<Obj>(row?.arrived ?? null) };
            })
          : undefined;
      const mediaMade =
        walked ||
        mediaDelivered ||
        (rework !== undefined
          ? pass !== undefined
          : mainDone &&
            (plan.made === "subtitles"
              ? own
                  .filter((o) => o.output === "media")
                  .every((o) => ownMade(o) !== undefined || rowOf(o)?.state === "not_made")
              : (!needsPass || passRow !== undefined) && (!splitting || split !== undefined)));
      const outputs = own.map((o) => {
        const row = rowOf(o);
        const made = ownMade(o);
        const source = o.from[0] === undefined ? undefined : extraOf(o.from[0]);
        const state: "delivered" | "not_made" | "made" | "ready" | "waiting" | "blocked" =
          row?.state === "delivered"
            ? "delivered"
            : row?.state === "not_made"
              ? "not_made"
              : made !== undefined
                ? "made"
                : o.output === "media"
                  ? mainDone
                    ? "ready"
                    : "waiting"
                  : source?.state === "not_made"
                    ? "blocked"
                    : (source === undefined || source.state === "done") &&
                        (!outputMakers[outputKeyOf(o)].afterMedia || mediaMade)
                      ? "ready"
                      : "waiting";
        return { o, state, made };
      });
      return {
        a,
        offer,
        plan,
        list,
        rework,
        remake,
        needs,
        source,
        main,
        inputs,
        remaining,
        needsPass,
        mainDone,
        mediaMade,
        mediaDelivered: walked || mediaDelivered,
        mediaResult: mediaOut?.result ?? undefined,
        extras,
        extraOf,
        outputs,
        passEnd,
        passShown,
        fetchKept,
        files,
        pass,
        splitting,
        split,
      };
    });
  type Work = NonNullable<Effect.Success<ReturnType<typeof workOf>>>;

  // The holds an extra waits out (ARCHITECTURE.md, Failures, "A task's
  // main output is required"): a slot, pacing, a backoff, Sites' or
  // Media's, or a tool being set up.  Held on anything else, a pass that
  // embeds it waits no more and delivers without it, with a notice whose
  // action is Embed now, and once its task has nothing left to make but
  // extras, it ends as a notice whose action makes it again
  // (`notMadeOutputs`): Retry while the extra is still among the task's
  // resolved extras, else turning that extra on with `retry`, leaving the
  // other extras as they were (`noticeActions`).  Why: a short outage heals
  // by itself, and making a failed extra again never stops a profile's
  // later extras reaching a subscription.
  const extraWaitsOut = new Set([
    "slot",
    "pacing",
    "backoff",
    "processor_backoff",
    "tool_setup",
    "tool_retry",
    "no_connection",
    "no_answer",
    "failing",
  ]);
  const stepRef = (t: LightRow, name: StepKey): StepRef => refOf(t.id, t.epoch, name);
  // Whether an extra's step stands where the pass, or the task's end,
  // waits for it: running, ready and not held yet, or held on what lifts by
  // itself soon.  SponsorBlock's segments are always waited for: Sites
  // bounds their outage.  In a rework every step it needs is waited for.
  const worthWaiting = (t: TaskRow, w: Work, e: Work["extras"][number]) => {
    if (w.rework !== undefined || e.step.step === "segments") return true;
    const ref = stepRef(t, e.step.step);
    if (runningStep(ref)) return true;
    const hold = dispatcher().lastHold(ref);
    return hold === undefined || extraWaitsOut.has(hold.code);
  };
  // The embedded extras the pass reads, each with whether it is settled
  // (made, ended without its file, or gone without).
  const embeddedOf = (w: Work) =>
    w.extras.filter(
      (e) =>
        w.rework !== undefined ||
        (e.step.step === "subtitles" && w.plan.embed?.subtitles === true) ||
        (e.step.step === "thumbnail" && w.plan.embed?.cover === true) ||
        e.step.step === "segments",
    );
  // Whether an extra's step is still wanted: an output of its own waits on
  // it, or the pass that embeds it hasn't run.
  const extraWanted = (w: Work, e: Work["extras"][number]) => {
    if (e.state !== "pending") return false;
    const passWaits =
      w.needsPass &&
      w.pass === undefined &&
      !w.mediaDelivered &&
      !e.without &&
      embeddedOf(w).includes(e);
    const feeds = w.outputs.some(
      (x) => x.o.from.includes(e.step.step) && (x.state === "waiting" || x.state === "ready"),
    );
    return passWaits || feeds;
  };

  // ---- The task's question (questions.ts), from its facts and its plan,
  // its offer's once known; none for an ended task or a rework epoch.
  const askOf = (t: TaskFacts, a: AddRow, plan: Plan) =>
    Effect.gen(function* () {
      if (t.ended !== null || t.rework !== null) return undefined;
      const steps = startedSteps(t);
      const main = mainStepOf(plan);
      const started = (r: Reader): boolean => {
        switch (r) {
          case "probe":
            return probed(t);
          // A work folder carried into a restart fixes the folder and the
          // library type, which its started values already hold; `begin`
          // reads the rest again in this epoch, so they may still be asked.
          case "begin":
            return "begin" in steps;
          case "own":
            return outputSteps.some((k) => runningStep(stepRef(t, k)));
          // A list task's question asks none of the walk's filters, order,
          // how many and tabs once its first probe runs, though they are
          // recorded as started only from its first rows (`fixTabs`); the
          // screen's may still read live, as they stand, until its
          // which-entries answer (`walkContext`).
          case "screen":
          case "tabs":
            return probed(t) || runningStep(stepRef(t, "probe"));
          case "seed":
            return false;
          // Once the media is delivered, as a `begin` that found it had
          // delivers it, its fetch and pass will never run this epoch.
          case "fetch":
          case "pass":
            return (
              t.media_delivered > 0 ||
              r in steps ||
              runningStep(stepRef(t, r === "fetch" ? main : r))
            );
          default:
            return r in steps || runningStep(stepRef(t, r));
        }
      };
      // A kind the link lacks is asked first, before any choice a layer
      // asks: what is made under it depends on the answer, and a look-up
      // (`"*": "ask"`) says so before its Download, whose Accept would
      // take the kind blind.
      const missing = probed(t) ? yield* missingAsk(t, a, plan, started) : undefined;
      if (missing !== undefined) return missing;
      return questionOf(
        {
          task: t.id,
          revision: t.revision,
          lands: (yield* landsOnAdd(t, a)) ? "add" : "task",
          started,
          heldBy: heldBy(plan),
          ...(yield* savedFacts(t)),
        },
        plan,
        probed(t),
      );
    });
  // The profiles a task that has only `has` may read instead of the one
  // that asked its kind, each with its words, and the best fit: the built-in
  // that makes what it has, else Everything.
  const missingProfiles = (plan: Plan, has: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      // A profile with no kind of its own leaves the kind to the layers
      // beneath it, which fix it again when they are where it came from.
      const fits = (k: unknown) =>
        k === undefined
          ? plan.kind.layer === "profile"
          : k === "as_served" || has.includes(String(k));
      const options: Array<{ value: string; message: string; detail?: Obj }> = [];
      for (const key of yield* settings.profileKeys({ state: ["active"] })) {
        const rec = yield* settings.profileRecord(key);
        if (rec === undefined || !fits(rec.layer["kind"]?.value)) continue;
        options.push({
          value: key,
          message: rec.message,
          ...(rec.builtIn === undefined ? {} : { detail: { builtIn: rec.builtIn } }),
        });
      }
      const only = has.length === 1 ? has[0] : undefined;
      const best =
        only === "audio" || only === "images" || only === "documents" || only === "subtitles"
          ? `builtin.${only}`
          : "builtin.everything";
      const preselected = options.some((o) => o.value === best) ? best : options[0]?.value;
      return { options, preselected };
    });
  // A kind the link has none of, asked by a layer, is a question of its own
  // and not a failure, while the task has made nothing: the link has other
  // parts, so a person says which profile or which kind it is made under
  // (ARCHITECTURE.md, Tasks, "A choice no engine honors").  The profiles
  // offered are the active ones whose kind the link can make, the built-ins
  // first, each as the window words what it makes; the preselection is the
  // built-in that makes what the link has.  The questions of an add that
  // runs on its own, which don't exist yet, never ask.
  const missingAsk = (t: TaskFacts, a: AddRow, plan: Plan, started: (r: Reader) => boolean) =>
    Effect.gen(function* () {
      const w = plan.wrongKind;
      if (w === undefined || w.has.length === 0 || started("begin") || t.media_delivered > 0)
        return undefined;
      const has = w.has as ReadonlyArray<string>;
      const from = plan.kind.layer === "task" || plan.kind.layer === "add" ? "choice" : "profile";
      const options: Array<{ value: string; message: string; detail?: Obj }> = [];
      let preselected: string | undefined;
      if (from === "profile") {
        const found = yield* missingProfiles(plan, has);
        options.push(...found.options);
        preselected = found.preselected;
      } else {
        for (const o of choiceOptions["kind"] ?? [])
          if (o.value === "as_served" || has.includes(String(o.value)))
            options.push({ value: String(o.value), message: o.message });
        preselected = has.length === 1 ? has[0] : "as_served";
      }
      if (options.length === 0) return undefined;
      const missing = {
        kind: String(w.kind),
        has,
        from,
        options,
        ...(preselected === undefined ? {} : { preselected }),
      } as const;
      return missingOf(
        { task: t.id, revision: t.revision },
        missing,
        heldBy(plan)(["begin", "fetch", "pass"]),
        (yield* landsOnAdd(t, a))
          ? { ref: { _tag: "add", key: a.key }, revision: String(a.revision) }
          : undefined,
      );
    });
  // Whether a task's answer may be saved, a quiet look-up's, and what was
  // saved in its open round (questions.ts, `SavedAnswer`), which still
  // counts once its add's Download covered it, so that Download sends it.
  const savedFacts = (t: TaskFacts) =>
    Effect.gen(function* () {
      const saved = yield* rounds.saved(t.id, t.epoch);
      return { saves: t.quiet === 1, ...(saved === undefined ? {} : { saved }) };
    });

  // Whether a task's question is its walk's: a list task's, or, before its
  // probe has ended, a task that walked a list in an earlier epoch or whose
  // link takes its list.  A write that answers that question or acts on
  // the walk reads this too, never the offer alone, which a list still
  // listing its first page doesn't have yet.
  const walksList = (t: TaskFacts, a: AddRow, plan?: Plan) =>
    Effect.gen(function* () {
      if (isListTask(t)) return true;
      if (probed(t)) return false;
      const r = sites().rules.recognize(inputUrl(t));
      // A link naming both walks only while item or list says its list,
      // whatever an earlier epoch walked.
      if (r._tag !== "link" || r.names !== "both")
        if ((yield* lists.layerOf(t.id)).home) return true;
      return r._tag === "link" && takesList((plan ?? (yield* planOf(t, a))).choices, r.names);
    });
  // Whether a Retry of `t`, as read before the write, walks a list: a link
  // naming both by item or list as the write sets it (`set`), else as its
  // plan reads it, any other task as it walked before.  Never a task that
  // makes an item, whose Retry its add's pause holds.
  const walksAgain = (t: TaskFacts, a: AddRow, set: unknown) =>
    Effect.gen(function* () {
      const r = sites().rules.recognize(inputUrl(t));
      if (r._tag !== "link" || r.names !== "both") return isListTask(t);
      if (set === "list" || set === "item") return set === "list";
      return takesList((yield* planOf(t, a)).choices, r.names);
    });
  // Where item or list, as written now, leads a task that names both
  // elsewhere than its probe went, its look-up so far goes, a listing still
  // running included, and starts again (ARCHITECTURE.md, Questions, "A
  // question holds back only the step that uses its answer").  A probe
  // still running read item or list as it was.  `t` and `a` are the task
  // and its add as read before the write.  It is the person's ask to look
  // the link up, as a Retry that walks its list is (`rest_at`), so it goes
  // through a pause asked before it.
  const lookUpAgain = (t: TaskFacts, a: AddRow, session: Session) =>
    Effect.gen(function* () {
      if (!(yield* leadsElsewhere(t, a))) return;
      yield* stopAll(t.id, t.epoch);
      yield* sql`UPDATE tasks_tasks SET rest_at = ${yield* stamp} WHERE id = ${t.id}`;
      yield* restart(t.id, session, false);
    });
  // Whether the probe that ended this epoch of a link naming both took its
  // list, whatever it found, as its end recorded it (`onProbeEnd`).
  const probeTook = (t: TaskFacts) =>
    Effect.map(
      stepEnds(t.id, t.epoch),
      (ends) => parse<{ list?: boolean }>(ends.get("probe")?.data ?? null)?.list,
    );
  const leadsElsewhere = (t: TaskFacts, a: AddRow) =>
    Effect.gen(function* () {
      if (t.ended !== null || t.started !== null) return false;
      const r = sites().rules.recognize(inputUrl(t));
      if (r._tag !== "link" || r.names !== "both") return false;
      const [row] = yield* sql.unsafe<{ n: number }>(
        `SELECT count(*) AS n FROM tasks_tasks t WHERE t.id = ? AND ${undecidedTop}`,
        [t.id],
      );
      if ((row?.n ?? 0) === 0) return false;
      // As written: the edit may have landed in either layer.
      const written = (yield* taskRow(t.id)) ?? t;
      const plan = yield* planOf(written, (yield* addRow(a.key)) ?? a);
      // Where its probe went, or, still running, where it is going.
      const before = (yield* planOf(t, a)).choices;
      // A list its probe found to be just its video, as a Mix can be,
      // leads to that video taken as either way.  Which way the probe went
      // is its end's record (`probeTook`); a probe ended by an older core
      // has none, and then the choices before the write say it.
      if (probed(t))
        return isListTask(t)
          ? !takesList(plan.choices, "both")
          : !((yield* probeTook(t)) ?? takesList(before, "both")) &&
              takesList(plan.choices, "both");
      // One that asks item or list waits for the answer, so the answer
      // moves nothing.
      const was = before["itemOrList"];
      if (was?.asked !== undefined && was.value === undefined) return false;
      return takesList(plan.choices, "both") !== takesList(before, "both");
    });
  // A task's question: an item's (`askOf`), or its walk's, with the page it
  // holds and the prompts it asks (ARCHITECTURE.md, Questions; lists.ts).
  interface TaskQuestion {
    readonly asked: Asked;
    readonly list?: { readonly q: ListQuestion; readonly prompts: ReadonlyArray<Prompt> };
  }
  const questionOfTask = (
    t: TaskFacts,
    a: AddRow,
    plan: Plan,
    sized = false,
  ): Effect.Effect<TaskQuestion | undefined, unknown> =>
    Effect.gen(function* () {
      const tq = yield* questionOfTaskU(t, a, plan, sized);
      // A question is offered only once its round is open (`rounds.settle`, in `advance`, which
      // follows the write that made it): its `opened` keys what a client's person has picked, so
      // one read before the round has no stamp to give that a later read would keep. Until
      // then it is pending, as before its prompts are known: no prompts, offer or answer, its
      // picks, Discard, Save and List more refused as for any pending one.
      if (tq === undefined || tq.asked.pending || (yield* rounds.open(t.id, t.epoch)) !== undefined)
        return tq;
      const { holds, discard, declined, declinedPick } = tq.asked;
      return {
        asked: { pending: true, prompts: [], holds, discard, declined, declinedPick },
        ...(tq.list === undefined
          ? {}
          : { list: { ...tq.list, q: { ...tq.list.q, pending: true } } }),
      };
    });
  const questionOfTaskU = (
    t: TaskFacts,
    a: AddRow,
    plan: Plan,
    sized: boolean,
  ): Effect.Effect<TaskQuestion | undefined, unknown> =>
    Effect.gen(function* () {
      if (t.ended !== null || t.rework !== null) return undefined;
      if (!(yield* walksList(t, a, plan))) {
        const asked = yield* askOf(t, a, plan);
        return asked === undefined ? undefined : { asked };
      }
      const c = yield* walkContext(t.id);
      const q = c === undefined ? undefined : yield* lists.question(c);
      if (c === undefined || q === undefined) return undefined;
      const prompts = c.asks.prompts;
      const saving = yield* savedFacts(t);
      // What the composed answer keeps: the preselection, or what was saved.
      const saved = savedAnswerOf(saving.saved, prompts);
      return {
        asked: listQuestionOf({
          task: t.id,
          revision: t.revision,
          lands: (yield* landsOnAdd(t, a)) ? "add" : "task",
          pending: q.pending,
          more: q.more,
          looks: q.looks,
          prompts,
          ...(q.entries === undefined ? {} : { entries: q.entries }),
          entriesOwn: c.asks.entriesOwn,
          ...(q.kindless === undefined ? {} : { kindless: true }),
          ...(addsPaused(t, a, false) ? { held: true } : {}),
          // The composed answer's size, only where the record shows it.
          ...(sized && !q.pending
            ? {
                size:
                  saved === undefined
                    ? yield* lists.answerSize(c, q, {})
                    : yield* lists.answerSize(
                        c,
                        q,
                        foldMissing(q, (saved.pick ?? {}) as ListPick),
                        yield* answerDraft(t, saved.choices),
                      ),
              }
            : {}),
          ...saving,
        }),
        list: { q, prompts },
      };
    });

  // The Accept the add's Download left on a task (`covered`), run
  // once the task's question is open, as the person's Download of its row
  // would: the question's composed `accept`, which carries the answer
  // saved in its round, if any (questions.ts, "A saved answer is a
  // deferred answer"), through the answer's path,
  // sent as whoever pressed Download, the yes that Download got put in the
  // action's own slot where its size asks one, so the answer's path judges
  // it against the size now.  Refused, as when a link counted as one video
  // turned out a list past 1,000, the mark keeps the
  // refusal: nothing runs it again, and the task's own question waits for
  // the person in Needs you, never quietly.  Undefined while no question
  // is open, else the Accept's outcome; its write advanced the task.  An
  // Accept of item or list alone leaves the mark, so the question that
  // opens next, in that write's advance or a later one, is accepted too;
  // the next answer decides the task and clears it, which ends the chain.
  const runCovered = (id: string): Effect.Effect<Outcome | undefined, unknown> =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      const mark = t === undefined ? undefined : parse<Covered>(t.covered);
      if (t === undefined || mark === undefined || mark === null || mark.refused !== undefined)
        return undefined;
      const a = yield* addRow(t.add_key);
      if (a === undefined) return undefined;
      const tq = yield* questionOfTask(t, a, yield* planOf(t, a), true);
      const accept = coveredAccept(t.covered, tq?.asked)?.accept;
      if (accept === undefined) return undefined;
      const asks = (accept["size"] as Size | undefined)?.ask === true;
      const call = (
        asks && mark.sizeOk !== undefined ? filled(accept, "sizeOk", mark.sizeOk) : accept
      )["call"] as { readonly batch: ReadonlyArray<Obj> };
      const item = call.batch[0] as {
        readonly ref: TaskRef;
        readonly revision: string;
        readonly patch: TaskPatch;
      };
      const out = yield* writeItem(item.ref, item.patch, item.revision, mark.by, false, true);
      const o = out.outcomes.get(id);
      if (o?._tag === "skipped") {
        const refused = JSON.stringify({ ...mark, refused: o.code });
        yield* sql`UPDATE tasks_tasks SET covered = ${refused}, revision = revision + 1
          WHERE id = ${id}`;
        yield* hub.publish({ type: "task", key: id });
        return o;
      }
      // After item or list alone, the Accept of the question that opened
      // next in this write's advance may have been refused.
      const after = parse<Covered>((yield* taskRow(id))?.covered ?? null);
      return after?.refused === undefined
        ? o
        : ({ _tag: "skipped", code: after.refused as SkipCode } as const);
    });
  // What Library knows of the list a task listed in an earlier epoch, which
  // a switch to its item looked up again as that item alone: the
  // title, kind and count its row and its Download all read as before.
  const rememberedList = (t: { readonly id: string; readonly epoch: number }) =>
    Effect.gen(function* () {
      for (let epoch = t.epoch; epoch >= 1; epoch--) {
        const key = yield* lists.ownList(t.id, epoch);
        if (key === undefined) continue;
        const known = yield* library.known(key);
        return known === undefined ? undefined : { ...known, key };
      }
      return undefined;
    });
  // What the add's Download covers (`coverableWhere`), with each task's
  // question if one is shown, for the size; a failed one's Retry is
  // accepted when its question opens.  An add that isn't a look-up has
  // none: each of its questions waits in Needs you for its own answer.
  // `howMany`: the how many the Download sets (`AddAccept.howMany`), which
  // each task's size is counted under in its place.
  const coverableOf = (a: AddRow, howMany?: number | "all") =>
    Effect.gen(function* () {
      const ts = yield* readFacts(
        `${withFacts} JOIN tasks_adds a ON a.key = t.add_key
        WHERE t.add_key = ? AND ${coverableWhere}
        ORDER BY t.added`,
        [a.key],
      );
      return yield* Effect.forEach(ts, (t) =>
        Effect.gen(function* () {
          const plan = yield* planOf(t, a);
          const r = sites().rules.recognize(inputUrl(t));
          // A link naming both that item or list leads to its list counts the
          // list as it was last listed, else as unknown.
          const remembered =
            r._tag === "link" && r.names === "both" && takesList(plan.choices, "both")
              ? (yield* rememberedList(t))?.list?.total
              : undefined;
          const tq = yield* questionOfTask(t, a, plan, true);
          // The Download's how many, written on the add's layer, reaches the
          // task where no layer above the add's names one.
          const l = yield* layersOf(t, a);
          const names = (o: Obj | undefined) =>
            o?.["howMany"] !== undefined && o["howMany"] !== "inherit";
          const answersHowMany =
            howMany !== undefined && !names(l.task) && !(l.list ?? []).some((x) => names(x.values));
          // An open list question under the Download's own how many counts
          // as its answer would under it, lists of lists included.
          const c =
            howMany !== undefined && tq?.list !== undefined && !tq.asked.pending
              ? yield* walkContext(t.id)
              : undefined;
          const under =
            c === undefined || tq?.list === undefined
              ? undefined
              : yield* lists.answerSize(c, tq.list.q, {}, yield* answerDraft(t, { howMany }));
          return {
            t,
            tq,
            answersHowMany,
            remembered: remembered === undefined ? undefined : sized(remembered, true),
            // Read with no offer: an item's drops what a walk reads, and a
            // link taken as its item still counts its list by it.
            cap:
              howMany ??
              budgetOf(resolve(l, undefined, knownOf(t, a)).choices, yield* loadLimit, false),
            ...(under === undefined ? {} : { under }),
          };
        }),
      );
    });
  // How many downloads the add's Download starts of a task it covers: a
  // shown list question's own Accept's size, or while it lists its page
  // at most its site's count (`atMost`); one for a video, or a link not
  // probed yet that names one; unknown for any other, such as a list not
  // listed yet; none for a failed one.  The add's Download starts their sum
  // (`coveredSize`).
  // `cap`: the how many its list keeps when the Download takes the
  // preselection, the load limit unless the person set one (`lists.ts`,
  // `preselecting`).  Under a number a list not listed yet asks no yes:
  // what it keeps is bounded as any plain add's list is, so a Download
  // before the look-up answers goes at once.  None for a task whose open
  // question the Download leaves to the person (`leftToPerson`), its own
  // how many answering one that asks how many (`answersHowMany`).
  const taskSize = ({
    t,
    tq,
    answersHowMany,
    remembered,
    cap,
    under,
  }: {
    readonly t: TaskFacts;
    readonly tq: TaskQuestion | undefined;
    readonly answersHowMany?: boolean;
    readonly remembered?: Size | undefined;
    readonly cap: number | "all";
    readonly under?: Size;
  }): Size => {
    if (t.ended !== null || leftToPerson(tq?.asked, answersHowMany)) return sized(0, true);
    const unknown = capped(remembered ?? sized(undefined, false), cap);
    // `under`: an open list's answer size under the Download's own how many.
    if (under !== undefined) return under;
    if (tq?.list !== undefined)
      return tq.asked.pending
        ? tq.list.q.atMost === undefined
          ? unknown
          : sized(tq.list.q.atMost, false)
        : ((tq.asked.accept?.["size"] as Size | undefined) ?? unknown);
    if (isListTask(t)) return unknown;
    if (probed(t)) return sized(1, true);
    if (remembered !== undefined) return remembered;
    const r = sites().rules.recognize(inputUrl(t));
    return r._tag === "link" && r.item !== undefined ? sized(1, true) : sized(undefined, false);
  };
  const coveredSize = (
    covered: ReadonlyArray<{
      readonly t: TaskFacts;
      readonly tq: TaskQuestion | undefined;
      readonly answersHowMany?: boolean;
      readonly remembered?: Size | undefined;
      readonly cap: number | "all";
      readonly under?: Size;
    }>,
  ) => sumSizes(covered.map(taskSize));

  // The lane a step is readied in (ARCHITECTURE.md, Waits, "Start now
  // jumps the queue", and Questions, "A question holds back only the step
  // that uses its answer"): a task started now runs beside the turns; the
  // probe of a task with an ask whose question isn't answered yet runs in
  // its question's lane (`askingLane`); every other step in turn.
  // `ahead`, when the caller has it: whether the task has such an ask.
  const laneOf = (t: TaskFacts, a: AddRow, kind: StepKey, ahead?: boolean) =>
    Effect.gen(function* () {
      if (t.want === "now") return "now" as const;
      if (kind !== "probe" || probed(t)) return "turn" as const;
      return (ahead ?? (yield* questionAhead(t, a))) ? askingLane : ("turn" as const);
    });
  // Whether a task not probed yet has an ask its probe would open: one a
  // layer sets on a choice, or a question its choices already make certain.
  const questionAhead = (t: TaskFacts, a: AddRow, plan?: Plan) =>
    Effect.gen(function* () {
      const p = plan ?? (yield* planOf(t, a));
      // A walk's asks are its question's, which a closed one no longer asks.
      if (yield* walksList(t, a, p)) return (yield* questionOfTask(t, a, p)) !== undefined;
      return (
        Object.values(p.choices).some((c) => c.asked !== undefined) ||
        (yield* askOf(t, a, p)) !== undefined
      );
    }).pipe(Effect.orDie);

  // The steps that may run now, each worked out from the plan and what the
  // epoch's steps left, less what the task's question holds.  `w` when the
  // caller has it.  A list task's are its own files' (`stepsOf`); its
  // walk's are lists.ts's.
  const nextSteps = (t: TaskFacts, have?: Work): Effect.Effect<ReadonlyArray<StepKey>> =>
    Effect.gen(function* () {
      // Only item or list, which the planner asks only of a link naming
      // both, holds a probe: any other unprobed task skips its plan.
      if (t.ended === null && !probed(t)) {
        const r = sites().rules.recognize(inputUrl(t));
        if (r._tag !== "link" || r.names !== "both") return ["probe"];
      }
      return (yield* stepsAsked(t, have)).kinds;
    });
  // The same, with the task's question, which its steps hold to: a probed
  // task's, and an unprobed one's probe, which item or list, asked before
  // the probe, holds (ARCHITECTURE.md, Questions).  `blind`: an unprobed
  // task's add and plan, when the caller worked them out.
  const stepsAsked = (
    t: TaskFacts,
    have?: Work,
    blind?: { readonly a: AddRow; readonly plan: Plan },
  ): Effect.Effect<{ readonly kinds: ReadonlyArray<StepKey>; readonly asked?: Asked }> =>
    Effect.gen(function* () {
      if (t.ended !== null) return { kinds: [] };
      if (!probed(t)) {
        const a = blind?.a ?? (yield* addRow(t.add_key).pipe(Effect.orDie));
        if (a === undefined) return { kinds: [] };
        const plan = blind?.plan ?? (yield* planOf(t, a).pipe(Effect.orDie));
        // Before `advance` has opened the round, which it does from this very question.
        const asked = (yield* questionOfTaskU(t, a, plan, false).pipe(Effect.orDie))?.asked;
        const kinds: ReadonlyArray<StepKey> = asked?.holds.includes("probe") ? [] : ["probe"];
        return asked === undefined ? { kinds } : { kinds, asked };
      }
      const w = have ?? (yield* workOf(t).pipe(Effect.orDie));
      if (w === undefined) return { kinds: [] };
      const all = stepsOf(t, w);
      // A list's own picture whose fetch data went stale probes its list again first.
      if (w.list)
        return {
          kinds:
            t.fetch_data === null && all.includes("thumbnail")
              ? [...all.filter((k) => k !== "thumbnail"), "probe"]
              : all,
        };
      // A file's link that may have stopped working is looked up before its
      // fetch goes on; no look-up helps a plan that makes nothing of the file.
      if (asksLink(t) && all.includes("fetch") && !makesNothing(w.plan))
        return { kinds: all.map((k) => (k === "fetch" ? "probe" : k)) };
      const asked = yield* askOf(t, w.a, w.plan).pipe(Effect.orDie);
      return asked === undefined
        ? { kinds: all }
        : { kinds: all.filter((k) => !asked.holds.includes(k)), asked };
    });
  // Whether the item can't give what the plan asks of it: its first step fails
  // the task with why (`begin`), unless a question asks first.
  const makesNothing = (plan: Plan) =>
    plan.wrongKind !== undefined ||
    plan.filteredOut !== undefined ||
    plan.subtitlesMissing !== undefined ||
    plan.tracksGone !== undefined ||
    plan.sectionPastEnd !== undefined ||
    plan.sectionNoPart !== undefined;
  const stepsOf = (t: TaskFacts, w: Work): ReadonlyArray<StepKey> => {
    const out: Array<StepKey> = [];
    if (w.rework === undefined && !w.list) {
      if (makesNothing(w.plan)) return [w.main?.step ?? "fetch"];
      if (w.main !== undefined && !w.mediaDelivered && w.remaining.length > 0)
        out.push(w.main.step);
    }
    // An extra's step runs once the main output's folder is fixed (its
    // work folder made at `begin`, or the video found already had), or in a
    // rework; a list's, once its walk is complete, the folder it keeps placed
    // by its first own step.
    const begun = w.list ? w.mainDone : t.wf !== null || w.mediaDelivered || w.rework !== undefined;
    if (begun) for (const e of w.extras) if (extraWanted(w, e)) out.push(e.step.step);
    const passReady =
      w.needsPass &&
      w.pass === undefined &&
      !w.mediaDelivered &&
      (w.rework !== undefined || w.mainDone) &&
      embeddedOf(w).every((e) => e.state !== "pending" || e.without || !worthWaiting(t, w, e));
    if (passReady) out.push("pass");
    if (w.splitting && w.pass !== undefined && w.split === undefined && !w.mediaDelivered)
      out.push("split");
    const toMake = w.outputs.some((x) => x.state === "ready");
    // A subtitles-only task's media is its tracks as files of their own.
    if (w.mediaMade || (w.plan.made === "subtitles" && w.mainDone))
      for (const key of outputKeys)
        if (w.outputs.some((x) => x.state === "ready" && outputKeyOf(x.o) === key))
          out.push(`output:${key}`);
    const toDeliver =
      (w.mediaMade && !w.mediaDelivered) || w.outputs.some((x) => x.state === "made");
    if (w.mediaMade && toDeliver && !toMake) out.push("deliver");
    return out;
  };

  // Rework replaces running now, by task: Pause and Cancel never interrupt
  // one.  Every other delivery is Library's own once it starts.
  const replacing = new Set<string>();
  // Tasks removed while their rework's replace ran, removed once it ends.
  const removing = new Set<string>();
  const removeLater = (id: string) => (removing.delete(id) ? removeNow(id) : Effect.void);
  // Deliveries' fibers, and those of work folders whose drive is waited for,
  // which a drain interrupts.
  const deliveries = new Set<Fiber.Fiber<void, unknown>>();
  // For a step held for a free slot of the processor or the graphics card:
  // how many conversions run on it, and how many steps of any kind wait for
  // it ahead of this one, which come before it in the Dispatcher's order.
  const conversionsAhead = (step: StepRef): { readonly ahead?: number } => {
    const hold = dispatcher().lastHold(step);
    if (hold === undefined || hold.code !== "slot") return {};
    const on = hold.params.resource;
    if (on !== "cpu" && on !== "gpu") return {};
    // The Dispatcher's order decides who gets the slot, not when each hold
    // was last taken: a step offered again is held anew with a later time.
    const mine = dispatcher().position(step);
    const queued =
      mine === undefined
        ? 0
        : dispatcher()
            .heldOn(slotKey(on))
            .filter((s) => {
              const at = dispatcher().position(s);
              return at !== undefined && at < mine;
            }).length;
    const ahead = media().convertingOn(on) + queued;
    return ahead > 0 ? { ahead } : {};
  };
  // Steps whose end was reported and hasn't landed yet.
  const landingSteps = new Map<string, number>();
  // When each pass this process started began, to say how long a conversion
  // ran; a pass a restart interrupted runs again from its start.
  const passStarted = new Map<string, Micros>();
  const runningStep = (step: StepRef) =>
    landingSteps.has(stepId(step)) ||
    (step.kind === "deliver"
      ? replacing.has(step.task) || library.carrying(step.task)
      : step.kind === "pass" || step.kind === "split" || step.kind === "output"
        ? media().running(step)
        : sites().running(step));
  const stopStep = (step: StepRef) =>
    step.kind === "pass" || step.kind === "split" || step.kind === "output"
      ? media().stop(step)
      : step.kind === "deliver"
        ? library.stopDelivery(step.task)
        : Effect.andThen(sites().stop(step), keepBytes(step));
  // A step held for the room its last run lacked asks for it no more: what
  // it makes may take less now, or a person made what room they could.
  const waitsNoMore = (step: StepRef) =>
    Effect.suspend(() =>
      !runningStep(step) && media().roomFor(step) > 0 ? media().stop(step) : Effect.void,
    );
  // Takes a step out of line, as a pause does.  A try held between its
  // requests, as on its site's spacing, gives its turn up, as a running one
  // does when stopped.
  const takeBack = (step: StepRef) =>
    Effect.gen(function* () {
      yield* dispatcher().withdraw(step);
      if (!runningStep(step) && sites().othersWaitOn(step)) yield* sites().stop(step);
      yield* waitsNoMore(step);
    });
  // The wait a step is trying to get past (contract `Step.again`): from when
  // it leaves its hold, in line for its turn, and then as its try says; or the
  // folder's, while a pass waits out a silent drive with the file it made.
  const againOf = (step: StepRef): Hold | undefined => {
    const past = dispatcher().pastHold(step);
    return (
      sites().againOf(step) ??
      media().waitOf(step) ??
      (past !== undefined && slowHolds.has(past.code) ? past : undefined)
    );
  };
  // The bytes each kept row says, by task, as this process wrote or read it.
  const keptDone = new Map<string, number>();
  // Keeps what a main download that just stopped has: Sites holds a step's
  // progress in memory alone, and a paused download would read as having
  // none after a restart.  A crash leaves what the last stop kept, which is
  // no more than the disk holds: the row goes once a run says less
  // (`onProgress`) or ends (`onFetchEnd`), or once the work folder does
  // (`disownWorkFolder`).
  const keepBytes = (step: StepRef) =>
    Effect.suspend(() => {
      const run = fetchRuns.get(step.task);
      const p = step.kind === "fetch" ? sites().progressOf(step) : undefined;
      if (run === undefined || p?.unit !== "bytes" || p.done === undefined) return Effect.void;
      const kept: KeptBytes = {
        run,
        done: p.done,
        ...(p.total === undefined ? {} : { total: p.total }),
        ...(p.estimate === true ? { estimate: true } : {}),
      };
      return Effect.andThen(
        setStepEnd(step.task, step.epoch, "fetch:kept", "done", { ...kept }),
        Effect.sync(() => void keptDone.set(step.task, kept.done)),
      );
    });
  const dropKeptBytes = (id: string) =>
    Effect.andThen(
      Effect.sync(() => void keptDone.delete(id)),
      sql`DELETE FROM tasks_steps WHERE task = ${id} AND step = 'fetch:kept'`,
    );
  // The epoch's first making step started: the task is active from now.
  const markStarted = (t: TaskRow) =>
    Effect.gen(function* () {
      yield* sql`UPDATE tasks_tasks SET started = coalesce(started, ${yield* now})
        WHERE id = ${t.id} AND epoch = ${t.epoch}`;
      yield* hub.publish({ type: "task", key: t.id });
    });

  // Lets the making record go once the work folder holds no complete file
  // of the task's picks (ARCHITECTURE.md, Library, "A task keeps its making
  // record").
  const releaseIfEmpty = (id: string, epoch: number) =>
    Effect.gen(function* () {
      const files = yield* filesOf(id, epoch);
      if (files.some((f) => f.complete === 1)) return;
      yield* library.abandon(id);
      yield* unreadByPass(id);
    });
  // An action's copy whose pass stopped or held begins it again from nothing,
  // so what the pass read ("Started values", above) can change until then.
  const unreadByPass = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined || t.rework !== null || sourceOf(t) === undefined) return;
      const steps = Object.entries(startedSteps(t));
      const left = steps.filter(([step]) => step !== "fetch" && step !== "pass");
      if (left.length < steps.length) yield* writeStarted(id, t.epoch, Object.fromEntries(left));
    });
  // A step that held, or ended, leaving no file: what its epoch's steps
  // started with is dropped with the empty work folder ("Started values",
  // above).
  const settleEmpty = (step: StepRef) =>
    Effect.gen(function* () {
      const t = yield* current(step);
      if (t === undefined) return;
      yield* releaseIfEmpty(t.id, t.epoch);
      if (yield* holdsFiles(t.id)) return;
      // An extra's step runs only once `begin` fixed the folder, which an
      // extra's hold leaves fixed.
      if (step.kind !== "fetch" && step.kind !== "subtitles") return;
      const w = yield* workOf(t);
      if (w !== undefined && w.main?.step !== step.kind) return;
      yield* dropWorkFolder(t.id);
      if (Object.keys(startedSteps(t)).length === 0) return;
      yield* writeStarted(t.id, t.epoch, undefined);
      yield* hub.publish({ type: "task", key: t.id });
      yield* listsAbove(t.id);
    });

  // An extra's outputs that won't be made this epoch, each a notice whose
  // action makes it again (ARCHITECTURE.md, Failures, "A task's main output
  // is required"), with the hold or failure that ended its step.
  const notMadeOutputs = (
    t: TaskRow,
    w: Work,
    which: ReadonlyArray<Work["outputs"][number]>,
    reason: Obj,
  ) =>
    Effect.gen(function* () {
      const at = yield* now;
      for (const x of which) {
        yield* sql`
          INSERT OR REPLACE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
          VALUES (${t.id}, ${t.epoch}, ${x.o.output}, ${x.o.part ?? ""}, 0, 'not_made', NULL, ${at})`;
        yield* notice(t.id, t.epoch, "extra_not_made", {
          output: x.o.output,
          ...(x.o.part === undefined ? {} : { part: x.o.part }),
          ...(x.o.language === undefined ? {} : { language: x.o.language }),
          reason,
        });
      }
    });
  // An extra's step that ended without its file, or that the task stops
  // waiting for: its outputs not made, its own record kept for the epoch.
  const extraEnded = (t: TaskRow, step: StepKey, reason: Obj) =>
    Effect.gen(function* () {
      yield* setStepEnd(t.id, t.epoch, step, "not_made", { reason });
      const w = yield* workOf(t as TaskFacts);
      if (w === undefined) return;
      yield* notMadeOutputs(
        t,
        w,
        w.outputs.filter(
          (x) =>
            x.o.from.includes(step as never) && x.state !== "delivered" && x.state !== "not_made",
        ),
        reason,
      );
    });
  const reasonOf = (h: { readonly code: string; readonly params: Obj }): Obj =>
    Object.keys(h.params).length === 0 ? { code: h.code } : { code: h.code, params: h.params };

  // What `advance` settles before working out the steps: an extra's output
  // whose step ended without its file is not made; once the task has
  // nothing left to make but extras, its media delivered, a step only
  // extras need (an extra's own, or the files and delivery of extras) held
  // on what an extra doesn't wait out ends them as notices, and one nothing
  // waits on any more is let go.
  const settleExtras = (t: TaskFacts, w: Work) =>
    Effect.gen(function* () {
      let changed = false;
      const blocked = w.outputs.filter((x) => x.state === "blocked");
      if (blocked.length > 0) {
        for (const x of blocked) {
          const e = w.extraOf(x.o.from[0]!);
          // `extraEnded` is the one writer of a step's `not_made` end, with its reason.
          const r = parse<{ reason: Obj }>(
            (yield* stepEnds(t.id, t.epoch)).get(e?.step.step ?? "")?.data ?? null,
          );
          if (r === undefined)
            return yield* Effect.die(
              `task ${t.id}: ${x.o.output} is blocked on a step that ended with no reason`,
            );
          yield* notMadeOutputs(t, w, [x], r.reason);
        }
        changed = true;
      }
      if (!w.mediaDelivered) return changed;
      for (const e of w.extras) {
        if (e.state !== "pending" || !extraWanted(w, e)) continue;
        if (worthWaiting(t, w, e)) continue;
        const hold = dispatcher().lastHold(stepRef(t, e.step.step));
        if (hold === undefined) continue;
        yield* dispatcher().withdraw(stepRef(t, e.step.step));
        yield* extraEnded(t, e.step.step, reasonOf(hold));
        changed = true;
      }
      // An output's step makes its outputs, the delivery those made.
      for (const [name, which] of [
        ...outputKeys.map(
          (k) =>
            [
              `output:${k}`,
              w.outputs.filter((x) => x.state === "ready" && outputKeyOf(x.o) === k),
            ] as const,
        ),
        ["deliver", w.outputs.filter((x) => x.state === "made")] as const,
      ]) {
        const ref = stepRef(t, name);
        const hold = dispatcher().lastHold(ref);
        if (hold === undefined || runningStep(ref) || extraWaitsOut.has(hold.code)) continue;
        if (which.length === 0) continue;
        yield* dispatcher().withdraw(ref);
        yield* notMadeOutputs(t, w, which, reasonOf(hold));
        changed = true;
      }
      return changed;
    });

  // A task is done when every required output is delivered, every kept
  // entry of its list has its task, and every extra is delivered or ended
  // as a notice: an item's task once its media is delivered, every extra
  // delivered or ended as a notice, nothing runs and no question is open,
  // since its answer may still turn an extra on.  Cancel on an ended task
  // is refused (verbs.ts).
  const finishU = (t: TaskFacts, w: Work) =>
    Effect.gen(function* () {
      if (!w.mediaDelivered) return false;
      if (w.outputs.some((x) => x.state !== "delivered" && x.state !== "not_made")) return false;
      if (stepKeys.some((k) => runningStep(stepRef(t, k)))) return false;
      if ((yield* askOf(t, w.a, w.plan)) !== undefined) return false;
      yield* end(t.id, "done");
      return true;
    });

  // Brings a task's steps in line with its wants: a cancelled task is
  // cancelled; a paused task's steps go as `pausedOf` says; otherwise each
  // step that may run is ready in the lane its want gives, and an extra's
  // step nothing wants any more is stopped.  Every other step is withdrawn,
  // as a list task's are by `advanceList`, so a task's ready steps are those
  // its plan has, which `tryable` reads instead of planning it.
  // `redoes`: the step whose turn the probe it readies redoes (a reprobe).
  const advanceU = (id: string, redoes?: StepRef): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      let t = yield* taskRow(id);
      if (t === undefined || t.ended !== null) return;
      if (t.want === "cancelled") return yield* cancel(id);
      if (isListTask(t)) return yield* advanceList(t);
      let w = probed(t) ? yield* workOf(t) : undefined;
      if (w !== undefined && (yield* settleCarried(t, w))) {
        t = (yield* taskRow(id))!;
        w = yield* workOf(t);
      }
      if (w !== undefined && (yield* settleExtras(t, w))) {
        t = (yield* taskRow(id))!;
        w = yield* workOf(t);
      }
      const a = yield* addRow(t.add_key);
      if (a === undefined) return;
      // Not probed yet, its plan is worked out once, for its question and its probe's lane.
      const blind = w === undefined ? yield* planOf(t, a) : undefined;
      const { kinds, asked } = yield* stepsAsked(
        t,
        w,
        blind === undefined ? undefined : { a, plan: blind },
      );
      const ahead = blind === undefined ? false : yield* questionAhead(t, a, blind);
      // A question that appeared opens a round, stamped now; one that went closes it.
      if (yield* rounds.settle(t.id, t.epoch, asked !== undefined, yield* now))
        yield* hub.publish({ type: "task", key: id });
      // One the add's Download covered is answered as it opens; that
      // answer's write advanced it.
      if (
        asked?.pending === false &&
        t.covered !== null &&
        (yield* runCovered(id))?._tag === "changed"
      )
        return;
      const d = dispatcher();
      for (const k of stepKeys) {
        if (kinds.includes(k)) continue;
        const step = stepRef(t, k);
        yield* d.withdraw(step);
        // An extra nothing wants any more, as after an edit turned it off.
        if (
          (k === "subtitles" || k === "thumbnail" || k === "segments" || k.startsWith("output:")) &&
          k !== w?.main?.step &&
          runningStep(step)
        ) {
          yield* stopStep(step);
          // A dropped extra ends as a notice ("Ending early always
          // applies").
          if (k === "subtitles" || k === "thumbnail")
            yield* notice(t.id, t.epoch, "extra_not_made", {
              output: k,
              reason: { code: "dropped" },
            });
        }
      }
      if (kinds.length === 0) {
        if (w !== undefined) yield* finishU(t, w);
        return;
      }
      const q = yield* queueRow;
      for (const kind of kinds) {
        const step = stepRef(t, kind);
        const lane = yield* laneOf(t, a, kind, ahead);
        // Its own probe lists what a Retry that walks its list asked for.
        if (
          pausedOf(t, a, q, lane, kind === "probe" ? (t.rest_at ?? undefined) : undefined) !==
          undefined
        ) {
          yield* takeBack(step);
          if (runningStep(step) && kind !== "deliver") {
            yield* stopStep(step);
            yield* releaseIfEmpty(id, t.epoch);
            yield* hub.publish({ type: "task", key: id });
          } else if (w?.main?.step === kind) yield* settleEmpty(step);
          // An action's copy has no main step: its pass, stopped as Arroxy
          // quit and not begun again, holds nothing either.
          else if (kind === "pass" && w?.source !== undefined && w.rework === undefined)
            yield* releaseIfEmpty(id, t.epoch);
          continue;
        }
        if (runningStep(step)) continue;
        if (d.isReady(step) && d.laneOf(step) === lane) continue;
        yield* d.ready(step, {
          turn: t.add_key,
          lane,
          order: t.turn_order,
          ...(redoes !== undefined && kind === "probe" ? { redoes } : {}),
        });
      }
    });
  const advance = (id: string) => locked(id)(advanceU(id));

  // A list task's steps are its walk's (lists.ts): what it carried over or a
  // budget left room for is screened first, then its probe steps are readied,
  // at most the probe slots plus 3 with those running, those that open or
  // fill in its question in the question lane (`walkReadied`, `pausedOf`).
  // While its first probe runs, the walk lists it first, whatever the list
  // answers, and is never complete (`WalkContext.probing`).  Once its walk is
  // complete, which counts its lists' open days at once, so no entry's
  // delivery waits on what follows, its list's own files are its extras
  // (`stepsOf`).  It is done once its walk is complete, no question holds it,
  // its own files are delivered or ended as notices, and nothing of it runs
  // (`finishU`).
  const ownKinds: ReadonlyArray<StepKey> = ["probe", "thumbnail", ...outputSteps, "deliver"];
  // A list task's walk reads its tab filter fixed from its first rows (a
  // Retry's from its first probe, `fixTabs`), and its screen the other entry
  // filters, how many, which entries and the order from then too, or, while its question asks which entries, from
  // the walk's first answer to which entries (`answerList`), or from when
  // no question would ask them any more, as after an edit that stopped
  // asking: until then the screen reads them as they stand and decides
  // nothing (`lists.screensLive`), so a profile switch in the chooser
  // changes what the page would leave out.  A later list of that walk that
  // asks which entries reads them fixed, and so does a Retry of a walk
  // whose list was answered.  `fixScreen` records them as they stand now
  // once they no longer read live.
  // Why: the chooser's switcher promises what Download then takes, and a
  // channel's tabs are decided before its question, since undoing a
  // decision breaks "an add decides an entry once".
  const fixScreen = (id: string, c: WalkContext) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined) return;
      const read = startedSteps(t);
      if (!("tabs" in read) || "screen" in read || (yield* lists.screensLive(c))) return;
      const a = yield* addRow(t.add_key);
      if (a !== undefined) yield* recordStarted(t.id, "screen", yield* planOf(t, a));
    });
  // A walk no answer came before reads its tab filter from when its screen
  // is first given rows to judge (`ListsDeps.fixTabs`), or its walk
  // completes with none, not from its first probe: a nested list task that
  // has listed and screened nothing still takes an edit above it, such as
  // its list's.
  const fixTabs = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined || "tabs" in startedSteps(t)) return;
      const a = yield* addRow(t.add_key);
      if (a !== undefined) yield* recordStarted(id, "tabs", yield* planOf(t, a));
    });
  const advanceList = (t: TaskFacts) =>
    Effect.gen(function* () {
      const c = yield* walkContext(t.id);
      if (c === undefined) return;
      const walk = yield* lists.steps(c);
      // Its shown rows' verdicts, judged after the walk's write.
      if (walk.judged) yield* hub.publish({ type: "task", key: t.id });
      for (const s of walk.stop) if (runningStep(s)) yield* stopStep(s);
      if (walk.complete) yield* fixTabs(t.id);
      yield* fixScreen(t.id, c);
      const asked = yield* lists.question(c);
      // A question that appeared opens a round, stamped now; one that went closes it.
      if (yield* rounds.settle(t.id, t.epoch, asked !== undefined, yield* now))
        yield* hub.publish({ type: "task", key: t.id });
      // One the add's Download covered is answered as it opens; that
      // answer's write advanced it.
      if (
        asked?.pending === false &&
        t.covered !== null &&
        (yield* runCovered(t.id))?._tag === "changed"
      )
        return;
      if (walk.complete && (yield* stepEnds(t.id, t.epoch)).get("walk") === undefined) {
        // One transaction: a crash between them would give the notice twice.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* lists.walkComplete(c);
            yield* setStepEnd(t.id, t.epoch, "walk", "done");
          }),
        );
      }
      let w = walk.complete ? yield* workOf(t) : undefined;
      if (w !== undefined && (yield* settleExtras(t, w))) w = yield* workOf(t);
      const own = w === undefined ? [] : yield* nextSteps(t, w);
      const a = yield* addRow(t.add_key);
      if (a === undefined) return;
      const steps: ReadonlyArray<WalkStep> = [
        ...walk.steps,
        ...own
          .map((k) => ({ step: stepRef(t, k) }))
          .filter((s) => !walk.steps.some((x) => stepId(x.step) === stepId(s.step))),
      ];
      const d = dispatcher();
      const running = [
        ...walk.all,
        ...ownKinds
          .map((k) => stepRef(t, k))
          .filter((s) => !walk.all.some((x) => stepId(x) === stepId(s))),
      ].filter(runningStep);
      const lanes = new Map<string, Readied>();
      const walked = byStep(walk.steps);
      for (const s of steps) lanes.set(stepId(s.step), yield* walkReadied(t, a, s.step, walked));
      for (const s of d.readyOf(t.id)) if (!lanes.has(stepId(s))) yield* takeBack(s);
      // Paused by its own want, it stays paused until Resume, as a task
      // whose step a pause stopped does, so that Resume reaches the tasks
      // that copied its pause.
      if (
        walk.complete &&
        asked === undefined &&
        own.length === 0 &&
        running.length === 0 &&
        t.want !== "paused"
      )
        return yield* end(t.id, "done");
      const q = yield* queueRow;
      // A pause holds the rest of the walk, not the probes of the entries an
      // answer kept, which only decide them: nothing downloads until Resume.
      const answeredIds = new Set(
        steps.filter((x) => x.answered === true).map((x) => stepId(x.step)),
      );
      // A probe of a list asked Download the rest lists through its add's
      // pause asked before (`WalkStep.restAt`); the list's own other steps
      // stay held (`pausedOf`).
      const restAts = new Map(steps.map((x) => [stepId(x.step), x.restAt ?? -1]));
      const paused = (s: StepRef) =>
        !answeredIds.has(stepId(s)) &&
        pausedOf(
          t,
          a,
          q,
          lanes.get(stepId(s))?.lane ?? "turn",
          s.kind === "probe" ? Math.max(t.rest_at ?? -1, restAts.get(stepId(s)) ?? -1) : undefined,
        ) !== undefined;
      const stopped = running.filter(paused);
      for (const s of stopped) yield* stopStep(s);
      if (stopped.length > 0) yield* hub.publish({ type: "task", key: t.id });
      // At most the probe slots, plus Start now's extra, ready or running;
      // the first probe, while it runs, past them, since only its end
      // writes the list's offer.
      const cap = (yield* probeSlots) + START_NOW_EXTRA;
      let n = running.length - stopped.length;
      for (const { step: s } of steps) {
        if (paused(s)) {
          yield* takeBack(s);
          continue;
        }
        if (runningStep(s)) continue;
        if (n >= cap && !firstProbe(t, s)) {
          yield* takeBack(s);
          continue;
        }
        n++;
        const as = lanes.get(stepId(s))!;
        if (d.isReady(s) && d.laneOf(s) === as.lane) continue;
        yield* d.ready(s, { turn: t.add_key, ...as });
      }
    });

  // A list task's offer, probed again for its own picture: its fetch data
  // only, with no walk, which lists nothing (ARCHITECTURE.md, Failures, "An
  // error's class stays inside").  A probe that fails ends the picture as a
  // notice, as its fetch's failure would.
  const probeListAgain = (t: TaskFacts, step: StepRef, extra: number, tryAt: Micros | undefined) =>
    Effect.gen(function* () {
      const link = parse<Offer>(t.offer)?.link ?? inputUrl(t);
      const r = yield* sites().probe(step, { link }, onListProbeEnd(step), extra, tryAt);
      if (r._tag === "started") yield* hub.publish({ type: "task", key: t.id });
      return r;
    });
  const onListProbeEnd = (step: StepRef) =>
    landing(step, (ended: SiteEnded<Probed>) =>
      Effect.gen(function* () {
        const t = yield* current(step);
        if (t === undefined) return;
        const e = probeEnd(ended);
        if (e._tag === "hold") return yield* readyHeld(t, step, e.hold);
        if (e._tag === "done") {
          // The list's offer as it is now; its fetch data in any case.
          if (e.value.offer.list !== undefined)
            yield* storeProbed(t, e.value.item, e.value.offer, e.value.fetchData);
          else
            yield* sql`UPDATE tasks_offers SET fetch_data = ${JSON.stringify(e.value.fetchData)}
              WHERE task = ${t.id} AND epoch = ${t.epoch}`;
        } else
          yield* extraEnded(
            t,
            "thumbnail",
            e._tag === "gone"
              ? { code: "gone", params: { site: t.item_site ?? "" } }
              : reasonOf(e.failure),
          );
        yield* hub.publish({ type: "task", key: t.id });
        yield* advanceU(t.id);
      }).pipe(failOnDefect(step.task), Effect.asVoid),
    );

  // Every step that may run or wait at a task's epoch: its own, and for a
  // list's task its walk's, one probe for each list and entry it looks up,
  // which `stepKeys` alone leaves out.
  const stepsAt = (id: string, epoch: number) =>
    Effect.map(lists.candidates(id, epoch), (walk): ReadonlyArray<StepRef> => [
      ...stepKeys.map((k) => refOf(id, epoch, k)),
      ...walk.filter((s) => s.on !== undefined),
    ]);

  // Withdraws and stops every step of a list task's walk but its own probe,
  // which the loops over a task's step kinds reach.
  const stopWalk = (id: string, epoch: number) =>
    Effect.gen(function* () {
      yield* dispatcher().withdrawTask(id);
      for (const s of yield* lists.candidates(id, epoch))
        if (s.on !== undefined && (runningStep(s) || sites().othersWaitOn(s))) yield* stopStep(s);
    });

  // After an edit: each held step is offered again at once, since the edit
  // may have changed what it holds on (another task's parts, the folder);
  // the module that runs it answers again any hold the edit didn't lift.
  // Then the task's steps are brought in line.  An ended task's record
  // changes too.
  // The tasks under a list task that read the profile it reads: with one of
  // its own, those that follow it; with none, those that follow what it
  // follows, which its write of one then makes them follow it instead.
  const followersOf = (t: TaskFacts) =>
    Effect.gen(function* () {
      if (!isListTask(t)) return [] as ReadonlyArray<string>;
      const under = (yield* lists.under([t.id])).filter((u) => u !== t.id);
      if (under.length === 0) return [] as ReadonlyArray<string>;
      const rows = yield* readFacts(
        `SELECT * FROM (${withFacts}) f WHERE f.id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(under)],
      );
      const owner = t.profile_own === 1 ? t.id : t.follow?.id;
      return rows.filter((r) => r.profile_own === 0 && r.follow?.id === owner).map((r) => r.id);
    });
  // Tells those a write of their list's profile reached: their revision
  // moves, their held steps are offered again and their watchers hear.
  const reachedBy = (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      if (ids.length === 0) return;
      yield* sql`UPDATE tasks_tasks SET revision = revision + 1
        WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
      for (const id of ids) yield* locked(id)(reofferU(id));
    });

  const reofferU = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined) return;
      if (t.ended !== null) return yield* hub.publish({ type: "task", key: id });
      for (const step of dispatcher().readyOf(id)) {
        yield* waitsNoMore(step);
        yield* dispatcher().reoffer(step);
      }
      yield* advanceU(id);
      yield* hub.publish({ type: "task", key: id });
    });

  // The tasks under a list whose choices were written, of which only those
  // that wait for the room their last run lacked don't read them by themselves.
  const roomUnder = (list: string) =>
    Effect.gen(function* () {
      const waiting = new Set(
        media()
          .waitingForRoom()
          .map((s) => s.task),
      );
      if (waiting.size === 0) return;
      for (const id of yield* lists.under([list]))
        if (id !== list && waiting.has(id)) yield* locked(id)(reofferU(id));
    });

  // Stores what a probe found for a task's epoch: its item, offer and
  // fetch data; Library records the item from here on, whether or not a
  // download of it begins (Library's `noteItem`).
  const storeProbed = (
    t: { readonly id: string; readonly epoch: number },
    item: ItemKey,
    offer: SiteOffer,
    fetchData: FetchData,
    // An action's probe asked no site, so it says nothing of the item (a
    // removed one stays gone until a probe gets it).
    record = true,
  ) =>
    Effect.gen(function* () {
      if (record) {
        yield* library.noteItem(item, offer.link, offer.catalog);
        yield* lists.entryLookedUp(t.id, offer.catalog.date);
      }
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE tasks_tasks SET item_site = ${item.site}, item_id = ${item.id}
            WHERE id = ${t.id} AND epoch = ${t.epoch}`;
          yield* sql`INSERT INTO tasks_offers (task, epoch, offer, fetch_data)
            SELECT id, epoch, ${JSON.stringify(offer)}, ${JSON.stringify(fetchData)} FROM tasks_tasks
            WHERE id = ${t.id} AND epoch = ${t.epoch}
            ON CONFLICT (task) DO UPDATE
              SET epoch = excluded.epoch, offer = excluded.offer, fetch_data = excluded.fetch_data`;
        }),
      );
      // Whatever way the offer reaches the task, a probe's or a listing's,
      // it says files its downloader left out.
      if (offer.skipped !== undefined && offer.skipped.length > 0)
        yield* noticeOnce(t.id, t.epoch, "files_skipped", {
          count: offer.skipped.length,
          names: offer.skipped.slice(0, 3).join(", "),
        });
      // What the downloader's tool left out for want of a site proof it
      // couldn't make, whoever the offer was made as.
      if (offer.lost !== undefined && offer.lost.length > 0)
        yield* noticeOnce(t.id, t.epoch, "site_proof_missing", { site: item.site });
      // What the site streamed only in a form the downloader's tool can't read.
      if (offer.streamedOnly === true)
        yield* noticeOnce(t.id, t.epoch, "formats_streamed_only", { site: item.site });
      // An offer made without the sign-in says what a signed-in account
      // would get beyond it, as the site's downloader told it.  A list says
      // it once for all its downloads: at some sites it holds for each.
      const gives = offer.signedInGives?.[0];
      if (gives !== undefined && fetchData.identity === "anonymous") {
        const list = yield* lists.parentOf(t.id);
        const told = list === undefined ? t : yield* taskRow(list);
        if (told !== undefined)
          yield* tellBetter(told, item.site, gives, list === undefined ? 0 : 1);
        if (list !== undefined) yield* hub.publish({ type: "task", key: list });
      }
    });
  // Says on `t` that a signed-in account would get `what` at `site`, once for
  // each site: at some, such as Bilibili, it holds for nearly every download,
  // and said on each it would be read on none.  A list says it apart from
  // single downloads, since only theirs has fixes.  The one that says it goes
  // on after a Retry, and one that goes before a person had it to read, such
  // as a link looked up and cleared, leaves it to the next (`removeNow`).
  const tellBetter = (t: Pick<TaskRow, "id" | "epoch">, site: string, what: string, list: 0 | 1) =>
    Effect.gen(function* () {
      yield* sql`INSERT INTO tasks_better_told (site, what, list, task)
        VALUES (${site}, ${what}, ${list}, ${t.id}) ON CONFLICT DO NOTHING`;
      const mine = yield* sql`SELECT 1 FROM tasks_better_told
        WHERE site = ${site} AND what = ${what} AND list = ${list} AND task = ${t.id}`;
      const said = yield* sql`SELECT 1 FROM tasks_notices
        WHERE task = ${t.id} AND epoch = ${t.epoch} AND code = 'better_signed_in'
          AND json_extract(params, '$.site') = ${site} AND json_extract(params, '$.what') = ${what}`;
      if (mine.length > 0 && said.length === 0)
        yield* notice(t.id, t.epoch, "better_signed_in", { site, what });
    });

  // A task ended `gone`: its item, by its key, the entry it was added for
  // or what its link names, is marked gone in the library until a later
  // probe gets it.
  const markGone = (t: TaskRow, at: Micros) =>
    Effect.gen(function* () {
      const r = sites().rules.recognize(inputUrl(t));
      const item =
        t.item_site !== null && t.item_id !== null
          ? { site: t.item_site, id: t.item_id }
          : ((yield* lists.decisionOf(t.id))?.leadsTo ?? (r._tag === "link" ? r.item : undefined));
      if (item !== undefined) yield* library.markGone(item, inputUrl(t), at);
    });

  // Ends the task as `ending` says, but a task whose want is cancelled ends
  // cancelled however its last step ended, as one cancelled while its files
  // moved does, and one removed meanwhile then goes.  A rework epoch always
  // ends done: one that fails or is cancelled leaves the delivered file as
  // it was, a failure becoming the notice that it wasn't made again
  // (ARCHITECTURE.md, Library, "Rework remakes"), and the epoch keeps what
  // the done one before it delivered.  A cancel drops only the rework: the
  // task's want reads go again, as the Retry that started the rework wrote
  // it, with the cancel's stamp, so no client reads a done task the user
  // cancelled.
  // Its database writes are one transaction, so a crash leaves the task
  // either unended, its making record and work folder its own, or ended
  // without them: a work folder it no longer owns goes at the next start.
  // What Library does to files as the record goes waits for the commit.
  const end = (
    id: string,
    ...[ending, failed]:
      | readonly ["done" | "cancelled"]
      | readonly ["failed", Failed | ReworkRefused]
  ) =>
    Effect.gen(function* () {
      const at = yield* now;
      const before = yield* taskRow(id);
      if (before !== undefined) {
        for (const k of stepKeys) {
          const step = stepRef(before, k);
          yield* dispatcher().withdraw(step);
          if (k !== "deliver" && runningStep(step)) yield* stopStep(step);
        }
        yield* stopWalk(id, before.epoch);
        if (before.ended === null) yield* lists.walkEnded(id, before.epoch);
      }
      // A rework epoch of a done task ends done whatever happens; a task
      // whose input is a result remakes its file as its own task, ending as any.
      const rework =
        before !== undefined && before.ended === null && before.rework !== null && !remakes(before);
      const cancelled = before?.want === "cancelled";
      // A remake cancelled while its replace ran ends done: the file is remade.
      const state =
        rework || (remakes(before ?? { rework: null }) && ending === "done")
          ? "done"
          : cancelled
            ? "cancelled"
            : ending;
      const failure = state === "failed" ? failed : undefined;
      // Its work folder goes as `workPathOf` says, a failed task's carrying
      // what its fetch wrote and with it what those files fix.  Ended, it
      // makes nothing any more for another task to wait on.  A done task
      // keeps what its steps started with: what it made.
      const carries = state === "failed" && (yield* holdsFiles(id));
      // What it holds goes before the end is committed, so no one reads the
      // task ended with its work folder still there, unless it can't go now;
      // the sweep after drops the record, or keeps it with the folder.
      if (!carries) {
        const going = yield* workFolderOf(id);
        if (going !== undefined) yield* workFolders.withPermits(1)(emptyWorkFolder(going));
      }
      const { wf, t, abandoned } = yield* sql.withTransaction(
        Effect.gen(function* () {
          if (rework) {
            if (cancelled) yield* sql`UPDATE tasks_tasks SET want = 'go' WHERE id = ${id}`;
            if (failed !== undefined && !cancelled)
              yield* notice(id, before.epoch, "rework_not_made", {
                output: "media",
                reason: reasonOf(failed),
              });
            yield* sql`
              INSERT OR IGNORE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
              SELECT task, ${before.epoch}, output, part, required, state, result, at
              FROM tasks_outputs WHERE task = ${id} AND epoch = (
                SELECT max(epoch) FROM tasks_outputs WHERE task = ${id} AND epoch < ${before.epoch})`;
          }
          // An older core's Download the rest stamp (lists.ts, `ListData.restAt`).
          yield* sql`
            UPDATE tasks_budgets SET rest_at = NULL
              WHERE add_key = (SELECT add_key FROM tasks_tasks WHERE id = ${id})
              AND EXISTS (SELECT 1 FROM tasks_walked w WHERE w.task = ${id} AND w.row = 'list'
                AND w.list_site = tasks_budgets.list_site AND w.list_id = tasks_budgets.list_id)`;
          yield* sql`
            UPDATE tasks_tasks SET ended = ${at}, end_state = ${state}, rest_at = NULL,
              failure_code = ${failure?.code ?? null},
              failure_params = ${failure === undefined ? null : JSON.stringify(failure.params)},
              revision = revision + 1
            WHERE id = ${id} AND ended IS NULL`;
          const abandoned = yield* library.abandonWrites(id);
          if (failure?.code === "gone" && before !== undefined) yield* markGone(before, at);
          const wf = carries ? undefined : yield* disownWorkFolder(id);
          const t = yield* taskRow(id);
          // A finished download is an item task that ends done, counted once;
          // a duplicate made nothing, so it isn't one.
          if (state === "done" && !rework && t !== undefined && !isListTask(t)) {
            const [dup] = yield* sql`SELECT 1 FROM tasks_notices
              WHERE task = ${id} AND epoch = ${t.epoch} AND code = 'duplicate' LIMIT 1`;
            if (dup === undefined) {
              const counted = yield* sql`UPDATE tasks_tasks SET counted = 1
                WHERE id = ${id} AND counted = 0 RETURNING id`;
              if (counted.length > 0) yield* env.itemDone?.(madeWith(t)) ?? Effect.void;
            }
          }
          if (t !== undefined && state !== "done" && !carries)
            yield* writeStarted(id, t.epoch, undefined);
          return { wf, t, abandoned };
        }),
      );
      yield* abandoned;
      yield* sites().taskEnded(id);
      if (wf !== undefined) yield* sweepWorkFolder(wf);
      // Its result's remake actions are offered again (`remaking`), a removal
      // that waited for its replace included.
      const remade = before !== undefined && remakes(before) ? resultOf(before) : undefined;
      if (remade !== undefined) yield* hub.publish({ type: "result", key: remade });
      // Ended, it is held by its add's pause no more.
      yield* heldMoved(before, id);
      if (removing.has(id)) {
        if (remade !== undefined) yield* remakeHeldChanged(remade, id);
        return yield* removeLater(id);
      }
      yield* hub.publish({ type: "task", key: id });
      const joined = t !== undefined && state === "failed" ? [t] : [];
      if (remade !== undefined) yield* remakeHeldChanged(remade, id, joined);
      else yield* toolSetChanged(joined);
      yield* listsAbove(id);
      if (t !== undefined) yield* hub.publish({ type: "add", key: t.add_key });
      if (state === "done") yield* nudgeRemoveDone;
    });

  const dropWorkFolder = (id: string) =>
    Effect.gen(function* () {
      const wf = yield* disownWorkFolder(id);
      if (wf !== undefined) yield* sweepWorkFolder(wf);
    });
  // The task's work folder becomes no task's, and what the epochs' steps
  // left goes with it; the folder's path, if it had one.
  const disownWorkFolder = (id: string) =>
    Effect.gen(function* () {
      const wf = yield* workFolderOf(id);
      if (wf !== undefined)
        yield* sql`UPDATE tasks_work_folders SET task = NULL
          WHERE volume = ${wf.volume} AND path = ${wf.path}`;
      yield* sql`DELETE FROM tasks_files WHERE task = ${id}`;
      yield* dropKeptBytes(id);
      return wf;
    });
  // Work folders are swept and made one at a time, so a sweep that found a
  // folder no task's never deletes one a task made at its path meanwhile.
  const workFolders = Semaphore.makeUnsafe(1);
  type WorkKey = Pick<WorkFolder, "volume" | "path" | "made_by">;
  // The folders waiting for a drive that gave no answer, by their paths.
  const sweepsWaiting = new Set<string>();
  const sweepWorkFolder = (wf: WorkKey): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      if (yield* workFolders.withPermits(1)(sweepWhileHeld(wf))) return;
      const at = yield* workAt(wf, false);
      if (sweepsWaiting.has(at.path)) return;
      sweepsWaiting.add(at.path);
      const fiber = yield* forkFree(
        files.answered(at.path).pipe(
          Effect.ensuring(Effect.sync(() => sweepsWaiting.delete(at.path))),
          Effect.flatMap((waited) => (waited ? sweepWorkFolder(wf) : Effect.void)),
          Effect.ignoreCause,
        ),
      );
      deliveries.add(fiber);
      fiber.addObserver(() => deliveries.delete(fiber));
    });
  // Deletes a work folder no task owns, and its record, unless it can't go
  // now (`emptyWorkFolder`): the record then stays, and the folder goes once
  // a drive that gives no answer, as one busy writing, answers again
  // (`sweepWorkFolder`), else at the next sweep, at the next start, after a
  // delivery lands or before its path is reused (`workPathOf`), never on the
  // return of a drive that left, which keeps no watch going for it.  Whether
  // no such folder is left there.  Its caller holds `workFolders`.
  const sweepWhileHeld = (wf: WorkKey) =>
    Effect.gen(function* () {
      const owner = yield* sql<{ task: string | null }>`
        SELECT task FROM tasks_work_folders WHERE volume = ${wf.volume} AND path = ${wf.path}`;
      if (owner[0] === undefined || owner[0].task !== null) return true;
      if (!(yield* emptyWorkFolder(wf))) return false;
      yield* sql`DELETE FROM tasks_work_folders
        WHERE volume = ${wf.volume} AND path = ${wf.path} AND task IS NULL`;
      return true;
    });
  // Deletes a work folder, its record kept, unless its volume isn't mounted
  // or is offline, Library still moves files out of it (the delivery of
  // the task that made it), which it goes once they land, or the system
  // refuses (`removed`).  Whether it is gone.  Its caller holds
  // `workFolders`.
  const emptyWorkFolder = (wf: WorkKey) =>
    Effect.gen(function* () {
      const at = yield* workAt(wf);
      if (at._tag === "offline") return false;
      if (yield* library.delivering(wf.made_by)) return false;
      return yield* removed(at.path);
    });
  // Deletes something of a work folder's.  Whether it is gone: false on a
  // drive that doesn't answer, or when the system refuses, as Windows does
  // while another program holds a file open, and then its record must stay
  // too.  Never a failure: what is left over stops no task and no start.
  const removed = (p: string) =>
    files.remove(p).pipe(
      Effect.as(true),
      Effect.catch((e) =>
        isOffline(e)
          ? Effect.succeed(false)
          : Effect.as(Effect.logWarning("a work folder's files can't be deleted yet", e), false),
      ),
    );
  const sweepUnowned = Effect.gen(function* () {
    for (const w of yield* sql<WorkKey>`
      SELECT volume, path, made_by FROM tasks_work_folders WHERE task IS NULL`)
      yield* sweepWorkFolder(w);
  });
  // Records a new work folder for a task, in `where`, made on a drive that
  // is there now, and answers its path: one an earlier attempt left at the
  // same path goes first, and where it can't, the new one takes the next
  // number, so no file left in it is ever taken for one this attempt
  // fetched.  A drive that doesn't answer answers its folder's offline
  // hold, the work folder recorded all the same: each step's gate makes it
  // again (`workFolderGate`).  A folder that takes none, though it read as
  // ready, answers its failure and records nothing: Windows tells of a
  // write-protected drive, or of permissions, only as something is made there.
  // A full drive isn't the folder's fault, and is no such refusal.
  const newWorkFolder = (task: string, where: string, folder: string, libraryType: string) =>
    Effect.gen(function* () {
      const first = workPathOf(where, task);
      let wf = first;
      let v = yield* env.volumeOf(wf);
      for (let n = 2; ; n++) {
        if (yield* sweepWhileHeld({ volume: v.key, path: v.within, made_by: task })) break;
        if (!(yield* orOffline(files.exists(wf), true))) break;
        wf = `${first}-${n}`;
        v = yield* env.volumeOf(wf);
      }
      const made = yield* orOffline(
        files.mkdir(wf).pipe(
          Effect.as("made" as const),
          Effect.catch((e) =>
            isOffline(e) || isFull(e)
              ? Effect.fail(e)
              : Effect.as(
                  Effect.logWarning("a download's folder takes no work folder", e),
                  "refused" as const,
                ),
          ),
        ),
        "offline" as const,
      );
      if (made === "refused")
        return {
          _tag: "failed",
          failure: folderFailure({ _tag: "failed", path: folder, state: "invalid" }),
        } as const;
      yield* sql`INSERT INTO tasks_work_folders (volume, path, task, made_by, folder, library_type)
        VALUES (${v.key}, ${v.within}, ${task}, ${task}, ${folder}, ${libraryType})
        ON CONFLICT (volume, path) DO UPDATE SET task = excluded.task, made_by = excluded.made_by,
          folder = excluded.folder, library_type = excluded.library_type`;
      if (made === "made") return { _tag: "go", work: wf } as const;
      return { _tag: "hold", hold: folderOffline(folder, yield* now) } as const;
    }).pipe(workFolders.withPermits(1));

  const current = (step: StepRef) =>
    Effect.map(taskRow(step.task), (t) =>
      t !== undefined && t.ended === null && t.epoch === step.epoch ? t : undefined,
    );

  const notice = (task: string, epoch: number, code: string, params: Obj) =>
    Effect.gen(function* () {
      yield* sql`
        INSERT INTO tasks_notices (id, task, epoch, code, params, at)
        VALUES (${randomId("n")}, ${task}, ${epoch}, ${code}, ${JSON.stringify(params)}, ${yield* now})`;
    });
  // Dismisses the task's notices of `code` in `epoch` whose params hold
  // `match`'s.
  const dismiss = (id: string, epoch: number, code: string, match: Obj) =>
    Effect.gen(function* () {
      const at = yield* now;
      for (const n of yield* sql<{ id: string; params: string }>`
        SELECT id, params FROM tasks_notices
        WHERE task = ${id} AND epoch = ${epoch} AND code = ${code} AND dismissed IS NULL`) {
        const p = JSON.parse(n.params) as Obj;
        if (Object.entries(match).every(([k, v]) => same(p[k], v)))
          yield* sql`UPDATE tasks_notices SET dismissed = ${at} WHERE id = ${n.id}`;
      }
    });
  // A notice a step that may run more than once an epoch reports once.
  const noticeOnce = (task: string, epoch: number, code: string, params: Obj) =>
    Effect.gen(function* () {
      const had = yield* sql`
        SELECT 1 FROM tasks_notices WHERE task = ${task} AND epoch = ${epoch} AND code = ${code}`;
      if (had.length === 0) yield* notice(task, epoch, code, params);
    });

  // A bug of the core's while it handles one task, or a delivery that
  // failed, fails that task with what went wrong, instead of leaving it, its
  // making record and the Dispatcher stuck.
  const failWith = (task: string, cause: Cause.Cause<unknown>) =>
    Effect.suspend(() => {
      replacing.delete(task);
      return end(task, "failed", {
        code: "engine_error",
        params: { engine: "arroxy", output: Cause.pretty(cause) },
      });
    });
  // Where that can't be written either, the database takes no write, as on a
  // full disk: once it does again, the task goes on from what it holds, so
  // the step whose end was lost runs again, and never before, which would
  // download the same file again and again.  `again` does what was lost
  // instead, for a replace whose file is in place: made again, it would cut
  // the remade file a second time; until then the replace counts as running.
  // Should it fail again though the database writes, each next time waits
  // twice as long.  Under the task's lock.
  const failOrWait = (
    task: string,
    cause: Cause.Cause<unknown>,
    again?: Effect.Effect<unknown, unknown>,
  ): Effect.Effect<void> =>
    failWith(task, cause).pipe(
      Effect.asVoid,
      Effect.catchCause((c) => {
        if (Cause.hasInterruptsOnly(c)) return Effect.interrupt;
        const had = unwritten.get(task);
        const next = again ?? (had?.waiting === true ? had.again : undefined);
        if (next !== undefined) replacing.add(task);
        const times = had === undefined ? 1 : had.waiting ? had.times : had.times + 1;
        unwritten.set(task, { times, waiting: true, again: next });
        if (had?.waiting === true) return Effect.void;
        return Effect.andThen(
          Effect.logWarning(`task ${task} waits for the database to take a write`, c),
          forkFree(
            Effect.andThen(
              Effect.sleep(Math.min(WRITE_AGAIN * 2 ** (times - 1), WRITE_AGAIN_MOST)),
              onceWritable(task),
            ),
          ),
        );
      }),
    );
  // The tasks whose end couldn't be written since the core started: how
  // often, whether one waits now, and what it does then (`failOrWait`).
  const unwritten = new Map<
    string,
    {
      readonly times: number;
      readonly waiting: boolean;
      readonly again: Effect.Effect<unknown, unknown> | undefined;
    }
  >();
  const onceWritable = (task: string): Effect.Effect<void> =>
    locked(task)(
      Effect.gen(function* () {
        yield* sql`UPDATE tasks_tasks SET want = want WHERE id = ${task}`;
        const w = unwritten.get(task);
        unwritten.set(task, { times: w?.times ?? 1, waiting: false, again: undefined });
        yield* Effect.asVoid(w?.again ?? advanceU(task)).pipe(
          Effect.catchCause((c) => failOrWait(task, c, w?.again)),
        );
      }),
    ).pipe(
      Effect.catchCause((c) =>
        Cause.hasInterruptsOnly(c)
          ? Effect.interrupt
          : Effect.andThen(Effect.sleep(WRITE_AGAIN), onceWritable(task)),
      ),
    );
  const failOnDefect =
    (task: string) =>
    <A>(self: Effect.Effect<A, unknown>): Effect.Effect<A | undefined> =>
      self.pipe(Effect.catchCause((cause) => Effect.as(failOrWait(task, cause), undefined)));

  // How a list task's walk step is readied (ARCHITECTURE.md, Questions,
  // and Waits): in Start now's lane; in the question lane for one that
  // opens or fills in its question, `fills` saying it fills in one already
  // open; for its first probe while that runs, in the lane an unprobed
  // task's takes; else in its turn.  `walk`: the walk's steps (`byStep`),
  // when the caller has them, as one that readies many does, since a list
  // may have thousands.
  // `order`: an entry probe's is its entry's place, any other step's its
  // task's.
  type Readied = { readonly lane: Lane; readonly fills: boolean; readonly order: number };
  type WalkSteps = ReadonlyMap<string, WalkStep>;
  const byStep = (steps: ReadonlyArray<WalkStep>): WalkSteps =>
    new Map(steps.map((s) => [stepId(s.step), s]));
  const walkReadied = (
    t: TaskFacts,
    a: AddRow,
    step: StepRef,
    walk?: WalkSteps,
  ): Effect.Effect<Readied, unknown> =>
    Effect.gen(function* () {
      const own = { fills: false, order: t.turn_order };
      if (t.want === "now") return { ...own, lane: "now" };
      const found = (walk ?? (yield* walkStepsOf(t))).get(stepId(step));
      const question = found?.question;
      if (question !== undefined) return { ...own, lane: askingLane, fills: question === "fills" };
      if (firstProbe(t, step)) return { ...own, lane: yield* laneOf(t, a, "probe") };
      return found?.turnOrder === undefined
        ? { ...own, lane: "turn" }
        : {
            ...own,
            lane: "turn",
            order: turnOrderOf(t.input_index, t.turn_order, found.turnOrder),
          };
    });
  const walkStepsOf = (t: TaskFacts) =>
    Effect.gen(function* () {
      const c = yield* walkContext(t.id);
      return byStep(c === undefined ? [] : yield* lists.readySteps(c));
    });
  // The `rest` a step reads the pause rule with (`pausedOf`): for a probe,
  // which lists or looks up and never downloads, the task's own stamp
  // (`rest_at`, verbs.ts `TaskWantNow.rest`), and for a step of its walk the newer of that
  // and its list's last Download the rest (`WalkStep.restAt`); none for any
  // other step, nor while nothing could pause it.  `walk`: the walk's
  // steps, when the caller has them (`walkReadied`).
  const walkRestOf = (t: TaskFacts, a: AddRow, step: StepRef, walk?: WalkSteps) =>
    Effect.gen(function* () {
      if (step.kind !== "probe" || (a.want !== "paused" && t.want !== "paused")) return undefined;
      const own = t.rest_at ?? -1;
      if (!walkProbe(t, step)) return own < 0 ? undefined : own;
      const asked =
        walk === undefined ? yield* lists.restAtOf(step) : walk.get(stepId(step))?.restAt;
      return Math.max(own, asked ?? -1);
    });
  // The one rule for the pause a person is shown on a task, which its
  // record's wait and section, its actions, `find`'s `pausedBy` and the
  // counts of Resume add and Resume all read: the one pause rule's answer
  // `raw` (`pausedOf`), unless the person asked the task's walk to list
  // through a pause (`walkRestOf`).  Then, while a step of the walk may
  // run, by the lane and the pass dispatch readies it with (`readiedAs`,
  // `walkRestOf`), none, since the task lists, its entries each showing
  // the pause they copied; once every step is held, the pause that holds
  // its first, which with the add and the queue both paused is the
  // queue's.  Answers that rule for `raw`, worked out once per task read;
  // `stamped`, whether the walk holds such an ask, when the caller read it
  // for many tasks at once (`stampedOf`).
  const pauseShown = (t: LightFacts, a: AddRow, q: QueueRow, stamped?: boolean) =>
    Effect.gen(function* () {
      let step: { readonly by: PausedBy | undefined } | undefined;
      // Nothing paused, the one pause rule answers none: no walk is read.
      const paused = t.want === "paused" || a.want === "paused" || q.want === "paused";
      if (
        t.ended === null &&
        paused &&
        (stamped ??
          (t.rest_at !== null || (yield* lists.restAtOfWalk(t.id, t.epoch)) !== undefined))
      ) {
        const whole = yield* taskRow(t.id);
        const walk = whole === undefined ? undefined : yield* walkStepsOf(whole);
        for (const s of walk?.values() ?? []) {
          const as = yield* readiedAs(whole!, a, s.step, walk);
          const by = pausedOf(t, a, q, as.lane, yield* walkRestOf(whole!, a, s.step, walk));
          if (by === undefined) {
            step = { by };
            break;
          }
          step ??= { by };
        }
      }
      return (raw: PausedBy | undefined) =>
        raw === undefined || step === undefined ? raw : step.by;
    });
  // Of `ts`, the ids of those whose walk holds an ask to list through a
  // pause (`pauseShown`), read at once.
  const stampedOf = (
    ts: ReadonlyArray<{
      readonly id: string;
      readonly epoch: number;
      readonly rest_at: number | null;
    }>,
  ) =>
    Effect.map(lists.stampedWalks(ts.filter((t) => t.rest_at === null)), (walks) => {
      for (const t of ts) if (t.rest_at !== null) walks.add(t.id);
      return walks;
    });
  // How a step is readied again on its own, after a hold or by Try now: a
  // walk's probe as its walk readies it (`walkReadied`), any other in its
  // lane.  `walk`: the walk's steps, when the caller has them.
  const readiedAs = (
    t: TaskFacts,
    a: AddRow,
    step: StepRef,
    walk?: WalkSteps,
  ): Effect.Effect<Readied, unknown> =>
    walkProbe(t, step)
      ? walkReadied(t, a, step, walk)
      : Effect.map(laneOf(t, a, nameOf(step)), (lane) => ({
          lane,
          fills: false,
          order: t.turn_order,
        }));
  // A step that ended held is readied with its hold, unless its task was
  // paused meanwhile: then `advance` has withdrawn it, and readying it would
  // keep Host fetching a tool for a paused task.
  const readyHeld = (t: TaskFacts, step: StepRef, hold: Hold) =>
    Effect.gen(function* () {
      const a = yield* addRow(t.add_key);
      if (a === undefined) return;
      const as = yield* readiedAs(t, a, step);
      if (pausedOf(t, a, yield* queueRow, as.lane, yield* walkRestOf(t, a, step)) !== undefined)
        return;
      yield* dispatcher().ready(step, { turn: t.add_key, ...as, hold });
    });

  // ---- Lists (lists.ts): a list task's walk, and the tasks it adds.

  // The library type pick an Add it again of `entry` takes: the pick of a
  // list task that decided it, while one is there, else the type Library
  // first delivered its list under.
  const typeOfEntry = (entry: string) =>
    Effect.gen(function* () {
      for (const d of yield* lists.decisionsOf({ entries: [entry] })) {
        const picked = (yield* taskRow(d.walk.task))?.library_type;
        if (picked != null) return picked;
      }
      const e = yield* library.entry(entry);
      return e === undefined ? undefined : yield* library.listType(e.list);
    });

  const probeSlots = Effect.map(settings.read("slots.probe"), (r) =>
    typeof r.value === "number" ? r.value : (shippedSettings["slots.probe"] as number),
  );
  const loadLimit = Effect.map(settings.read("load_limit"), (r) =>
    typeof r.value === "number" ? r.value : (shippedSettings["load_limit"] as number),
  );
  const walkContext = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined) return undefined;
      const a = yield* addRow(t.add_key);
      if (a === undefined) return undefined;
      // Once the walk started, it reads what it started with: its started
      // values, which the plan already holds, and none for a choice that
      // was unset then, which an edit since may have set.  Its screen's
      // choices read as they stand until `screen` is recorded, while they
      // read live (`fixScreen`).  A choice its question asks is read as the
      // answer sets it.
      const plan = yield* planOf(t, a);
      const read = startedSteps(t)["screen"];
      const choices =
        read === undefined
          ? plan.choices
          : Object.fromEntries(
              Object.entries(plan.choices).filter(
                ([k, c]) => readerStep(k) !== "screen" || k in read || c.asked !== undefined,
              ),
            );
      const q = yield* queueRow;
      // A list of this walk asked Download the rest after its pause lists, so
      // the walk decides what it lists (`WalkStep.restAt`).
      const rest = Math.max(t.rest_at ?? -1, (yield* lists.restAtOfWalk(t.id, t.epoch)) ?? -1);
      return {
        task: t.id,
        epoch: t.epoch,
        add: t.add_key,
        link: inputUrl(t),
        ended: t.ended !== null,
        paused: pausedOf(t, a, q, "turn", rest) !== undefined,
        pausedAsking: pausedOf(t, a, q, askingLane, rest) !== undefined,
        plan: { ...plan, choices },
        loadLimit: yield* loadLimit,
        lookUp: markedLookUp(a),
        howManyAnswered: howManyAnswered(a, t.id, choices["howMany"]?.value),
        pin: t.pin,
        asks: yield* listAsks(t, a, plan),
        probing: !probed(t),
        ...(listOffer(t) !== undefined &&
        t.item_site !== null &&
        t.item_id !== null &&
        t.fetch_data !== null
          ? {
              own: {
                item: { site: t.item_site, id: t.item_id },
                offer: parse<Offer>(t.offer)!,
                fetchData: parse<FetchData>(t.fetch_data)!,
              },
            }
          : {}),
      } satisfies WalkContext as WalkContext;
    });
  // What a list task's question asks (ARCHITECTURE.md, Questions): the
  // choices about its items over its library type's sample offer and the
  // walk's own asked choices (`listPrompts`), and whether it asks which
  // entries (`entries: ask`, or Interactive) or how many, and which of the
  // two a layer set to `ask` itself (`entriesOwn`, `leftToPerson`).  An
  // entry's task that found a list asks nothing: its list's question asked
  // for it.
  // Once an answer beyond item or list decided the task, a prompt whose
  // preselection is the value of the layer answers land in asks no more:
  // that value is what the answer left or chose, which only `accepted`
  // would otherwise settle, and Interactive, which a list's answer leaves
  // standing (`listQuestionOf`), would ask it again on each page after.
  const listAsks = (t: TaskFacts, a: AddRow, plan: Plan) =>
    Effect.gen(function* () {
      if ((yield* lists.parentOf(t.id)) !== undefined)
        return {
          keys: new Set<string>(),
          which: false,
          howMany: false,
          entriesOwn: [],
          prompts: [],
        };
      // No list added it: its answers land on its add's layer when the add has one input
      // (`landsOnAdd`).
      const lands = oneInput(a) ? "add" : "task";
      const answered = yield* rounds.decidedBefore(t.id);
      const prompts = (yield* listPromptsOf(t, a)).filter(
        (p) => !answered || p.preselected?.layer !== lands,
      );
      return {
        keys: new Set(prompts.map((p) => p.key)),
        which: plan.choices["entries"]?.asked !== undefined || plan.interactive !== undefined,
        howMany: plan.choices["howMany"]?.asked !== undefined,
        entriesOwn: (["entries", "howMany"] as const).filter(
          (k) => plan.choices[k]?.asked?.own === true,
        ),
        prompts,
      };
    });
  // A list task's choice prompts, over its library type's sample offer: a
  // list's from the start, though its task is known as one only once its walk
  // has begun.
  const listPromptsOf = (t: TaskFacts, a: AddRow) =>
    Effect.gen(function* () {
      const known = { ...knownOf(t, a), list: true as const };
      const sample = sampled(yield* layersOf(t, a), known, t.library_type ?? undefined);
      return listPrompts(sample.plan, sample.offer, yield* planOf(t, a));
    });

  // An entry's task: its list task's add, pin, library type pick and a copy
  // of its want record, stamp included (`pausedOf`); with the walk's outcome
  // of its probe, if it has one, and the profile its list's answer gave it,
  // else its list task's own, which it reads at that pin (a profile made
  // since reads its first version).
  const addEntryTask = (e: NewEntryTask) =>
    Effect.gen(function* () {
      const l = yield* taskRow(e.list);
      if (l === undefined) return yield* Effect.die(new Error(`list task ${e.list} went`));
      const id = randomId("t");
      const at = yield* stamp;
      // An entry probe, or the listing, that found a list gives no offer to
      // take: the task's own probe walks that list, as a list task's
      // (ARCHITECTURE.md, Lists).
      const probed =
        e.probe?._tag === "offer" && e.probe.probed.offer.list === undefined
          ? e.probe.probed
          : undefined;
      const site = sites().rules.recognize(e.link);
      const failed: Failed | undefined =
        e.probe?._tag === "gone"
          ? goneAt(site._tag === "link" ? site.site : "")
          : e.probe?._tag === "failed"
            ? e.probe.failure
            : undefined;
      // Only an answer's pick is the entry's own: it follows its list's profile otherwise.
      const own = e.profile;
      yield* sql`
        INSERT INTO tasks_tasks (id, add_key, input, want, want_at, want_device, want_client, added,
          pin, library_type, turn_order,
          ended, end_state, failure_code, failure_params, profile, profile_own, choices, choices_at)
        VALUES (${id}, ${l.add_key}, ${JSON.stringify({ _tag: "link", url: e.link })},
          ${l.want === "cancelled" ? null : l.want}, ${l.want === "cancelled" ? null : l.want_at},
          ${l.want === "cancelled" ? null : l.want_device},
          ${l.want === "cancelled" ? null : l.want_client}, ${at}, ${l.pin}, ${l.library_type},
          ${turnOrderOf(l.input_index, l.turn_order, e.turnOrder)}, ${failed === undefined ? null : at}, ${failed === undefined ? null : "failed"},
          ${failed?.code ?? null}, ${failed === undefined ? null : JSON.stringify(failed.params)},
          ${own ?? null}, ${own === undefined ? 0 : 1},
          ${e.again === true ? JSON.stringify({ duplicates: "again" }) : null}, ${e.again === true ? at : null})`;
      const t = yield* taskRow(id);
      if (t === undefined) return yield* Effect.die(new Error(`entry task ${id} went`));
      if (probed !== undefined) yield* storeProbed(t, e.item, probed.offer, probed.fetchData);
      if (e.probe?._tag === "gone") yield* markGone(t, at);
      if (e.probe?._tag === "hold") yield* sites().waitMoves(e.list, id, t.epoch, e.item);
      return id;
    });
  // Each task a walk added, once its transaction committed: readied, its
  // probe with the hold its entry probe met, when it kept one; one added
  // failed on a tool joins that tool's failures (`toolSetChanged`),
  // however readying ends.
  const entriesAdded = (added: ReadonlyArray<Added>) => {
    if (added.length === 0) return Effect.void;
    const holds = new Map(added.map((a) => [a.id, a.hold]));
    const ids = added.map((a) => a.id);
    return Effect.ensuring(
      Effect.andThen(
        readiedTogether(
          ids,
          (id) =>
            Effect.flatMap(taskRow(id), (t) => {
              const hold = holds.get(id);
              return t === undefined
                ? Effect.void
                : hold !== undefined
                  ? locked(id)(readyHeld(t, stepRef(t, "probe"), hold))
                  : advance(id);
            }),
          Effect.map(taskRow(added[0]!.id), (t) => t?.add_key),
        ),
        heldAdded(ids),
      ),
      Effect.flatMap(
        sql
          .unsafe<{
            id: string;
            failure_code: string | null;
            failure_params: string | null;
            rework: string | null;
          }>(
            `SELECT id, failure_code, failure_params, rework FROM tasks_tasks
            WHERE id IN (SELECT value FROM json_each(?)) AND end_state = 'failed'`,
            [JSON.stringify(ids)],
          )
          .pipe(Effect.orDie),
        toolSetChanged,
      ),
    );
  };
  // New tasks, once the transaction that wrote them committed: each
  // readied by `ready`, then all logged at once, after their add's change,
  // which `add` reads, so a watch reads them in one batch rather than each
  // task's record while the next is readied, inside the call that added
  // them.  A change of one of them meanwhile, as a hold its step gets or a
  // question it opens, waits for the batch (`readying`).  They are readied
  // a chunk at a time with the fiber's yields off, which holds the thread
  // about a millisecond a task, and others run between chunks, when a
  // dispatcher pass may start or hold the steps readied so far; a fiber
  // forked meanwhile turns yielding back on (`forkFree`).  They are logged
  // however readying ends, so a watch never misses a task committed.
  // `also`: other adds whose records the new one changed, told in the
  // same batch.
  const readiedTogether = <E>(
    ids: ReadonlyArray<string>,
    ready: (id: string) => Effect.Effect<void, E>,
    add: Effect.Effect<string | undefined, unknown>,
    also: ReadonlyArray<string> = [],
  ) =>
    // Uninterruptible, so a caller gone, as a client that disconnected,
    // leaves no task unreadied, nor kept back from the log.
    Effect.uninterruptible(
      Effect.suspend(() => {
        let logged = false;
        const log = Effect.suspend(() => {
          if (logged) return Effect.void;
          logged = true;
          for (const id of ids) readying.delete(id);
          return Effect.flatMap(Effect.exit(Effect.orDie(add)), (key) =>
            Effect.andThen(
              hub.publishAll([
                ...(Exit.isSuccess(key) && key.value !== undefined
                  ? [{ type: "add", key: key.value } as const]
                  : []),
                ...also.map((k) => ({ type: "add", key: k }) as const),
                ...ids.map((id) => ({ type: "task", key: id }) as const),
              ]),
              Exit.isFailure(key) ? Effect.failCause(key.cause) : Effect.void,
            ),
          );
        });
        for (const id of ids) {
          olderKnown.set(id, false);
          readying.add(id);
        }
        return Effect.gen(function* () {
          // More than a chunk goes in the order its tasks take their turns,
          // which `Order` may reverse: the first may start before the rest
          // are ready.
          const turns =
            ids.length <= READY_CHUNK
              ? ids
              : (yield* sql
                  .unsafe<{ id: string }>(
                    `SELECT id FROM tasks_tasks WHERE id IN (SELECT value FROM json_each(?))
                      ORDER BY turn_order, rowid`,
                    [JSON.stringify(ids)],
                  )
                  .pipe(Effect.orDie)).map((r) => r.id);
          for (let at = 0; at < turns.length; at += READY_CHUNK) {
            if (at > 0)
              yield* Effect.replicateEffect(Effect.yieldNow, READY_TURNS, { discard: true });
            const last = at + READY_CHUNK >= turns.length;
            // The last chunk logs them all before its thread is let go.
            yield* Effect.forEach(turns.slice(at, at + READY_CHUNK), ready, { discard: true }).pipe(
              Effect.onExit((exit) => (last || Exit.isFailure(exit) ? log : Effect.void)),
              Effect.provideService(References.PreventSchedulerYield, true),
            );
          }
        }).pipe(Effect.ensuring(log));
      }),
    );
  // `Effect.forkDetach`, its fiber yielding as any other though forked
  // where yielding is off (`readiedTogether`), which a child inherits, and
  // telling at once, since it may outlive `toldOnce`.
  const forkFree = <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.forkDetach(
      Effect.provideService(
        Effect.provideService(self, ToldOnce, undefined),
        References.PreventSchedulerYield,
        false,
      ),
    );
  // The library type a list's task picks, and its entries with it: the type
  // the list was first delivered under, else what the site says, by the
  // task's link, a list Library holds it in or a page of the site's, else
  // its kind's.
  const pickOfList = (
    t: { readonly input: string },
    list: ItemKey,
    facts: Parameters<typeof listTypeOf>[0],
  ) =>
    Effect.gen(function* () {
      const delivered = yield* library.listType(list);
      const siteType = sites().rules.typeOfList(list, inputUrl(t), yield* library.holdersOf(list));
      return listTypeOf(facts, {
        ...(delivered === undefined ? {} : { delivered }),
        ...(siteType === undefined ? {} : { siteType }),
      });
    });
  // The pick a link's task is stored with as it is added: the type a page
  // of the site's gave the list the link names, which a core started before
  // the task's look-up no longer knows.  A list delivered before keeps its
  // own (`pickOfList`).
  const pickAtAdd = (input: Obj) =>
    Effect.gen(function* () {
      if (input["_tag"] !== "link") return undefined;
      const r = sites().rules.recognize(String(input["url"]));
      const list = r._tag === "link" && r.names === "list" ? r.list?.key : undefined;
      if (list === undefined) return undefined;
      const type = sites().rules.pageTypeOf(list);
      if (type === undefined) return undefined;
      return (yield* library.listType(list)) === undefined ? type : undefined;
    });
  // A task's first probe found a list: it is active from its walk's start
  // (a look-up's from its answer; `STATE`), its own layer
  // moves to its one home in
  // lists.ts, and its library type pick is stored before any entry's task
  // takes it (`pickOfList`).
  const becameList = (t: TaskFacts, list: ItemKey, header: ListHeader) =>
    Effect.gen(function* () {
      // A look-up's stays queued until answered, though its walk lists.
      if (!(yield* lookingUp(t.id))) yield* markStarted(t);
      yield* lists.adopt(t.id, t.add_key, t.choices, t.choices_at, t.saved);
      yield* sql`UPDATE tasks_tasks SET choices = NULL, choices_at = NULL, saved = NULL
        WHERE id = ${t.id}`;
      yield* lists.noteWalks(t.id, list);
      const picked = yield* pickOfList(t, list, header);
      yield* sql`UPDATE tasks_tasks SET library_type = coalesce(library_type, ${picked})
        WHERE id = ${t.id}`;
    });
  const lists: Lists = makeLists({
    sql,
    library,
    sites,
    // A paste's links, the add's top-level tasks, read by the index on
    // them, so a walk that screens many entries reads only those few.
    pastedAs: (add) =>
      Effect.gen(function* () {
        if (!(yield* isLookUpAdd(add))) return [];
        const ts = yield* readFacts(
          `${withFacts} WHERE t.add_key = ? AND t.input_index IS NOT NULL
            AND t.unticked IS NULL AND t.item_site IS NOT NULL
            AND t.end_state IS NOT 'cancelled'
          ORDER BY t.input_index`,
          [add],
        );
        return ts.flatMap((t) =>
          isListTask(t)
            ? []
            : [{ item: { site: t.item_site!, id: t.item_id! }, input: t.input_index! }],
        );
      }),
    context: walkContext,
    fixTabs,
    addTask: addEntryTask,
    added: entriesAdded,
    walksOf: (add) =>
      Effect.map(
        sql<{ id: string; epoch: number }>`
          SELECT id, epoch FROM tasks_tasks WHERE add_key = ${add} AND ended IS NULL`,
        (rows) => rows.map((r) => ({ task: r.id, epoch: r.epoch })),
      ),
    landing: (step, body) =>
      landing(step, (e) => body(e).pipe(failOnDefect(step.task), Effect.asVoid)),
    readyHeld: (step, hold) =>
      Effect.flatMap(current(step), (t) =>
        t === undefined ? Effect.void : readyHeld(t, step, hold),
      ),
    fail: (id, failure) => end(id, "failed", failure),
    // Its add names this list from its first listing on, so a watch of
    // adds by list takes it in.
    found: (id, list, header) =>
      Effect.flatMap(taskRow(id), (t) =>
        t === undefined
          ? Effect.void
          : Effect.andThen(
              becameList(t, list, header),
              hub.publish({ type: "add", key: t.add_key }),
            ),
      ),
    notice,
    dismiss,
    locked,
    advance: (id) => Effect.andThen(advanceU(id), hub.publish({ type: "task", key: id })),
    entryMaker: (id, profile) => entryMakerOf(id, profile),
  });

  // ---- How each step's end lands.

  // A step's end lands under its task's lock, after the offer that started
  // it, which may still hold the lock when an engine ends at once.  Until
  // it lands the step counts as running, so nothing readies it again
  // before what it made is recorded.  `detach`: answer at once, landing in
  // a fiber of its own; Library's deliveries land in theirs.
  const landing =
    <E>(step: StepRef, body: (e: E) => Effect.Effect<void>, detach = true) =>
    (e: E): Effect.Effect<void> =>
      Effect.suspend(() => {
        const id = stepId(step);
        landingSteps.set(id, (landingSteps.get(id) ?? 0) + 1);
        // Landed once the lock is taken: what the body does sees it ended.
        const landed = Effect.sync(() => {
          const n = (landingSteps.get(id) ?? 1) - 1;
          if (n <= 0) landingSteps.delete(id);
          else landingSteps.set(id, n);
        });
        const land = locked(step.task)(Effect.andThen(landed, body(e)));
        return detach ? Effect.asVoid(forkFree(land)) : Effect.asVoid(land);
      });

  // Files an earlier epoch's fetch finished carry into a restart only when
  // the new plan picks their format: within one epoch a complete file serves
  // its parts whatever a reprobe offers, but a restart makes what its plan
  // picks.  With none left, nothing the files fixed stays fixed.  Settled
  // before the epoch's own fetch begins, and only by a plan that picks: while
  // a question holds that fetch, or where the plan makes nothing, they wait,
  // since the answer or an edit may still take them.  Says whether any moved
  // or went.
  const settleCarried = (t: TaskFacts, w: Work) =>
    Effect.gen(function* () {
      if (t.epoch === 1 || w.rework !== undefined || w.list || "begin" in startedSteps(t))
        return false;
      if (makesNothing(w.plan)) return false;
      if ((yield* askOf(t, w.a, w.plan))?.holds.includes(mainStepOf(w.plan)) === true) return false;
      // One that stayed on a drive that was away may be noted by a later epoch
      // too: the last one's word of it counts.
      yield* sql`DELETE FROM tasks_files AS f WHERE task = ${t.id} AND EXISTS (
        SELECT 1 FROM tasks_files g WHERE g.task = f.task AND g.step = f.step
          AND g.path = f.path AND g.epoch > f.epoch)`;
      const carried = yield* sql<{ path: string; format: string | null }>`
        SELECT path, format FROM tasks_files WHERE task = ${t.id} AND epoch < ${t.epoch}`;
      if (carried.length === 0) return false;
      const offer = parse<Offer>(t.offer);
      const picks = w.plan.picks ?? [];
      const picked = new Set(picks.map((p) => p.format));
      // A link straight to one file has one format of one part, which another
      // downloader may have named otherwise, as an older core's did.
      const [pick, ...others] = picks;
      const [only, ...more] = carried;
      if (
        offer?.file !== undefined &&
        pick !== undefined &&
        others.length + more.length === 0 &&
        only!.format !== null
      ) {
        yield* sql`UPDATE tasks_files SET epoch = ${t.epoch}, format = ${pick.format},
          parts = ${JSON.stringify(pick.parts)} WHERE task = ${t.id} AND path = ${only!.path}`;
        return true;
      }
      const wf = yield* workFolderOf(t.id);
      const at = wf === undefined ? undefined : yield* workAt(wf);
      let settled = false;
      for (const c of carried)
        if (c.format !== null && picked.has(c.format)) {
          yield* sql`UPDATE tasks_files SET epoch = ${t.epoch} WHERE task = ${t.id} AND path = ${c.path}`;
          settled = true;
        }
        // On a drive that doesn't answer or isn't mounted, or while the
        // system refuses, it and its record stay to be settled later.
        else if (at?._tag === "mounted" && (yield* removed(path.join(at.path, c.path)))) {
          yield* sql`DELETE FROM tasks_files WHERE task = ${t.id} AND path = ${c.path}`;
          settled = true;
        }
      // An extra's step may be at work in the folder already.
      if (!stepKeys.some((k) => runningStep(stepRef(t, k))) && !(yield* holdsFiles(t.id))) {
        yield* dropWorkFolder(t.id);
        yield* writeStarted(t.id, t.epoch, undefined);
      }
      return settled;
    });

  // ---- Two inputs that turn out to lead to the same download: two of one
  // add lead to the same download only when they lead to the same item
  // alone or the same list, before any probe as `recognize` names them
  // (`downloadKey`), then as their probes found.  One task makes it.  Of
  // the two, the one of the later input goes, unless it is committed, and
  // then the other; with both committed, both stay.  A look-up's one link
  // naming both leads to none while it can be switched (`switchOf`).
  // Why: a video the user asked for alone never disappears behind a
  // playlist answer.

  // Whether `u` and `t`, top-level tasks probed this epoch, lead to the
  // same download.  One that failed or was cancelled, or whose want is
  // cancelled, makes nothing the user keeps, so it takes no other's place
  // and none takes its; one done keeps its place, the download made.
  const standsIn = (t: TaskRow) =>
    t.want !== "cancelled" && (t.ended === null || t.end_state === "done");
  // Which way a look-up's one link, naming both, can still be switched, with
  // nothing decided (no answer, Download or start): `item` while it leads to
  // its list, `list` while it leads to its video alone, which its add offers
  // as the other.  One that leads to its list leads to no download, so the
  // paste's repeats leave it out, since its add still offers the item
  // alone; once an answer, one of item or list alone such as `keep_list`
  // included, a Download or a start leaves it no way to switch, it is
  // weighed as any of the paste's tasks, its probe having ended
  // (`othersLeadingToSame`).
  const switchOf = (t: TaskRow): Effect.Effect<"item" | "list" | undefined, unknown> =>
    Effect.gen(function* () {
      if (t.ended !== null || t.started !== null || t.covered !== null) return undefined;
      const r = sites().rules.recognize(inputUrl(t));
      if (r._tag !== "link" || r.names !== "both") return undefined;
      if ((yield* lookUpAddOf(t.id)) === undefined) return undefined;
      const [n] = yield* sql<{ links: number; answered: number }>`SELECT
        (SELECT json_array_length(inputs) FROM tasks_adds WHERE key = ${t.add_key}) AS links,
        EXISTS (SELECT 1 FROM tasks_questions WHERE task = ${t.id} AND answered = 1) AS answered`;
      if (n?.links !== 1 || n.answered === 1) return undefined;
      const a = yield* addRow(t.add_key);
      const task = yield* layerOfTask(t.id, t);
      const add = a === undefined ? undefined : addLayerRead(a).values;
      const way = task?.["itemOrList"] ?? add?.["itemOrList"];
      // A look-up that leads to its list but found only the video, as a Mix the site doesn't
      // build, has no list to switch from: the video is the link's download.
      if (way === "list" && t.offer !== null && listOffer(t) === undefined) return undefined;
      return way === "list" ? "item" : way === "item" ? "list" : undefined;
    });
  const leadsToSame = (t: TaskRow, u: TaskRow) =>
    t.id !== u.id &&
    t.input_index !== null &&
    u.input_index !== null &&
    t.offer !== null &&
    u.offer !== null &&
    t.item_site !== null &&
    t.item_site === u.item_site &&
    t.item_id === u.item_id &&
    (listOffer(t) !== undefined) === (listOffer(u) !== undefined) &&
    standsIn(t) &&
    standsIn(u);
  // The other tasks of `t`'s add that lead to its download, `t`'s input
  // first if `before`, whatever their own layers say: an answer writes a
  // task's own layer, and a task answered keeps its place over one that
  // isn't.  Only one add's: a paste is one add, since a new paste replaces
  // the one still waiting (`clearPasteOf`).
  const othersLeadingToSame = (t: TaskRow) =>
    Effect.gen(function* () {
      const own = yield* sql<TaskRow>`SELECT t.*, f.offer, f.fetch_data FROM tasks_tasks t
        JOIN tasks_offers f ON f.task = t.id AND f.epoch = t.epoch
        WHERE t.add_key = ${t.add_key} AND t.id <> ${t.id} AND t.input_index IS NOT NULL`;
      const others = own.map((u) => ({ u, before: t.input_index! < u.input_index! }));
      if ((yield* switchOf(t)) === "item") return [];
      const out: typeof others = [];
      for (const o of others)
        if (leadsToSame(t, o.u) && (yield* switchOf(o.u)) !== "item") out.push(o);
      return out;
    });
  // Committed: ended, in a rework (which clears a done task's end to remake
  // what it made), decided by an answer beyond item or list, or past its
  // probe this epoch, so removing it would undo what it did or was told.
  // Past its probe, an item's task started a step (a probe may fix the
  // `walkReaders`, no other), and a list's screened an entry: its walk,
  // which marks it started, runs within its probe.
  const committed = (t: TaskRow) =>
    Effect.gen(function* () {
      if (t.ended !== null || t.rework !== null || (yield* rounds.decidedBefore(t.id))) return true;
      // Probed, as every task the fold weighs is: its offer says what it is.
      if (listOffer(t) === undefined)
        return (
          t.started !== null ||
          Object.keys(startedSteps(t)).some((k) => !walkReaders.has(k as Reader))
        );
      const screened = yield* sql<{ n: number }>`SELECT 1 AS n FROM tasks_decisions
        WHERE walk_task = ${t.id} AND walk_epoch = ${t.epoch} LIMIT 1`;
      return screened.length > 0;
    });
  // A top-level task's probe ended, under its lock: it goes on, unless
  // another task leads to the same download (`othersLeadingToSame`), when
  // it goes on once `foldRepeat` has settled which of them makes it.  That
  // runs in a fiber of its own, which takes both tasks' locks in their
  // order (`lockingAll`), since this fiber holds one already.  Until then
  // an item's task starts no step of its own accord, so the fold finds it
  // as its probe left it, unless a write moved it meanwhile; a list's walk
  // started with its offer, as its probe ended.
  const probedTop = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      // Its item now known may lead an entry of another of its paste's
      // links to it (lists.ts, `overlapsOf`): their questions are read again.
      if (t !== undefined) yield* toldPaste(t);
      if (t === undefined || t.input_index === null || t.offer === null) return yield* advanceU(id);
      if ((yield* othersLeadingToSame(t)).length === 0) return yield* advanceU(id);
      yield* forkFree(foldRepeat(id).pipe(failOnDefect(id)));
    });
  const foldRepeat = (id: string): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const t0 = yield* taskRow(id);
      if (t0 === undefined) return;
      const others = (yield* othersLeadingToSame(t0)).map((r) => r.u.id);
      yield* lockingAll(
        [id, ...others],
        Effect.gen(function* () {
          yield* foldInto(id, others);
          const t = yield* taskRow(id);
          if (t === undefined || t.ended !== null) return;
          yield* hub.publish({ type: "task", key: id });
          yield* advanceU(id);
        }),
      );
    });
  // Folds the task and each of `others` into one, the caller holding all
  // their locks.
  const foldInto = (id: string, others: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      for (const other of others) {
        const t = yield* taskRow(id);
        if (t === undefined) return;
        // Read again under the locks: a write may have moved either out
        // of the paste meanwhile.
        const found = (yield* othersLeadingToSame(t)).find((r) => r.u.id === other);
        if (found === undefined) continue;
        const u = found.u;
        const [early, late] = found.before ? [t, u] : [u, t];
        const goes = !(yield* committed(late))
          ? late
          : !(yield* committed(early))
            ? early
            : undefined;
        if (goes === undefined) continue;
        const stays = goes === late ? early : late;
        // The one that stays takes the tick of either: what was ticked
        // is still downloaded.
        if (goes.unticked === null && stays.unticked === 1)
          yield* sql`UPDATE tasks_tasks SET unticked = NULL, revision = revision + 1
            WHERE id = ${stays.id}`;
        // Recorded before the removal, which a running step may defer.
        yield* repeated(goes, stays);
        yield* removeNow(goes.id);
        yield* hub.publish({ type: "task", key: stays.id });
      }
    });
  // Makes the folds among `ts`, one add's tasks, that their probes found and
  // `foldRepeat`'s fiber has yet to make, for a write that decides them all
  // at once and holds their locks: deciding both of a pair commits both, and
  // both would download.  Only tasks of one item are compared, since
  // comparing a task reads its whole add.
  const foldFound = (ts: ReadonlyArray<TaskRow>) =>
    Effect.gen(function* () {
      const by = new Map<string, Array<string>>();
      for (const t of ts) {
        if (t.input_index === null || t.offer === null || t.item_site === null) continue;
        const item = `${t.item_site}\u0000${t.item_id}`;
        by.set(item, [...(by.get(item) ?? []), t.id]);
      }
      for (const ids of by.values())
        for (const [i, id] of ids.entries()) yield* foldInto(id, ids.slice(i + 1));
    });
  // `goes`'s add records that its input's download is `stays`'s, and each
  // input `goes` stood in for, in any add, now has `stays` too.  What the
  // probes found is no change a person wrote, so no add's revision moves:
  // a Download read while the links were looked up is still the person's.
  const repeated = (goes: TaskRow, stays: TaskRow) =>
    Effect.gen(function* () {
      const to = (add: string, input: number): Repeat => ({
        input,
        ...(add === stays.add_key ? { of: stays.input_index! } : {}),
        task: stays.id,
      });
      const adds = yield* sql<AddRow>`SELECT * FROM tasks_adds WHERE key = ${goes.add_key}
        OR EXISTS (SELECT 1 FROM json_each(repeats) WHERE json_extract(value, '$.task') = ${goes.id})`;
      for (const a of adds) {
        const was = parse<ReadonlyArray<Repeat>>(a.repeats) ?? [];
        const now_ = [
          ...was.map((r) => (r.task === goes.id ? to(a.key, r.input) : r)),
          ...(a.key === goes.add_key ? [to(a.key, goes.input_index!)] : []),
        ];
        yield* sql`UPDATE tasks_adds SET repeats = ${JSON.stringify(now_)} WHERE key = ${a.key}`;
        yield* hub.publish({ type: "add", key: a.key });
      }
    });

  const onProbeEnd = (step: StepRef) =>
    landing(step, (ended: SiteEnded<Probed>) =>
      Effect.gen(function* () {
        const e = probeEnd(ended);
        const t = yield* current(step);
        if (t === undefined) return;
        if (e._tag === "done") {
          // The library type's Automatic pick is stored once per top-level
          // task, even when a set type beats it, and kept through restarts
          // (`typeKept`).
          const a = yield* addRow(t.add_key);
          if (a === undefined) return;
          // The task for a list's own parts is an item's task whatever its
          // probe finds, as at a Retry, which probes the list's link again
          // (ARCHITECTURE.md, Lists).
          const decision = yield* lists.decisionOf(t.id);
          const found = decision === undefined ? e.value.offer : asEntry(e.value.offer);
          const offer = (yield* lists.isSelf(t.id)) ? itemOffer(found) : found;
          const plan = yield* planOf(t, a, offer);
          // An entry's task knows its item by what its entry leads to (see docs/adr/0010-items-keyed-by-site-id.md),
          // a list it finds by its probe's key.
          const entry = offer.list === undefined ? decision : undefined;
          const item = entry?.leadsTo ?? e.value.item;
          // A list's offer and its walk's start are written together, so a
          // crash between them leaves the probe to run again.
          const added: Array<Added> = [];
          const named = sites().rules.recognize(inputUrl(t));
          // Judged before the offer, as the probe was.
          const took =
            named._tag === "link" && named.names === "both"
              ? takesList((yield* planOf(t, a, undefined)).choices, named.names)
              : undefined;
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* storeProbed(t, item, offer, e.value.fetchData);
              if (offer.list === undefined) yield* copyOnceKnown(t, a, item);
              // Of a link naming both, which way its probe went: a list it
              // found to be just its video reads as an item's offer, yet a
              // switch to the video and back to the list leads where it went
              // (`leadsElsewhere`).
              if (took !== undefined)
                yield* setStepEnd(t.id, t.epoch, "probe", "done", { list: took });
              yield* sql`
              UPDATE tasks_tasks
              SET library_type = coalesce(library_type, ${offer.list === undefined ? (plan.picked ?? null) : null})
              WHERE id = ${t.id} AND epoch = ${t.epoch}`;
              // A list whose listing showed no header is one from here on.
              if (offer.list === undefined) return;
              yield* becameList(t, e.value.item, offer.list);
              // Its add now names this list, so a watch of adds by list
              // takes it in, though its walk keeps nothing yet.
              yield* hub.publish({ type: "add", key: t.add_key });
              const c = yield* walkContext(t.id);
              if (c !== undefined) yield* lists.onListOffer(c, added);
            }),
          );
          // Automatic item or list took the item of a link naming both.
          if (offer.list === undefined && !probed(t) && took === false) {
            // Unset, it is Automatic.
            const c = (yield* planOf(t, a, undefined)).choices["itemOrList"];
            if (c === undefined || c.source === "automatic")
              yield* noticeOnce(t.id, t.epoch, "took_item", {});
          }
          if (offer.list !== undefined) yield* entriesAdded(added);
          else {
            // A walk this epoch started from carried lists found an item:
            // its add names no list now.
            if (isListTask(t)) yield* hub.publish({ type: "add", key: t.add_key });
          }
          yield* hub.publish({ type: "task", key: t.id });
          return yield* probedTop(t.id);
        }
        if (e._tag === "hold") return yield* readyHeld(t, step, e.hold);
        const site = sites().rules.recognize(inputUrl(t));
        yield* end(
          t.id,
          "failed",
          e._tag === "gone" ? goneAt(site._tag === "link" ? site.site : "") : e.failure,
        );
      }).pipe(failOnDefect(step.task), Effect.asVoid),
    );

  // The probe's data went stale or the site changed the formats: probe
  // again, keeping every complete file.  A list task keeps its offer, which
  // its walk reads, and probes its list again for fresh fetch data alone.
  // The probe redoes the turn `step` took for nothing, so the download
  // keeps its place in the queue.
  const reprobe = (t: TaskRow, step: StepRef) =>
    Effect.gen(function* () {
      if (ownFile(t) && (yield* holdsFiles(t.id)))
        yield* writeLinkState(t, { ...linkStateOf(t), asks: true });
      else if (listOffer(t) !== undefined)
        yield* sql`UPDATE tasks_offers SET fetch_data = NULL WHERE task = ${t.id} AND epoch = ${t.epoch}`;
      else yield* sql`DELETE FROM tasks_offers WHERE task = ${t.id} AND epoch = ${t.epoch}`;
      yield* hub.publish({ type: "task", key: t.id });
      yield* advanceU(t.id, step);
    });

  const needsPerson = (h: Hold) => holds[h.code].fixed?.["movedBy"] === "person";
  // The holds of a site that doesn't answer, or not now, which would keep a
  // person who gave a new link from giving a better one.
  const siteAway: ReadonlySet<Hold["code"]> = new Set([
    "backoff",
    "cooldown",
    "failing",
    "no_answer",
    "quota",
    "turned_away",
  ]);
  // Whether such a hold refuses the new link of `s`: a long one, or a second.
  const refusesNew = (s: LinkState, h: Hold, at: Micros) =>
    s.tries !== undefined &&
    siteAway.has(h.code) &&
    (s.silent === true || h.until === undefined || h.until - at > 60_000_000);
  const writeLinkState = (t: TaskRow, s: LinkState) =>
    sql`UPDATE tasks_tasks
      SET link_state = ${Object.keys(s).length === 0 ? null : JSON.stringify(s)}
      WHERE id = ${t.id} AND epoch = ${t.epoch}`;
  // New bytes of a file came: it goes on, or, begun again, has started over,
  // which is said only now, its old bytes gone.
  const newBytes = (step: StepRef, begunAgain: boolean) =>
    Effect.gen(function* () {
      const t = yield* current(step);
      if (t === undefined || t.link_state === null) return;
      const s = linkStateOf(t);
      const next = bytesCame(s);
      if (Object.keys(next).length === Object.keys(s).length) return;
      yield* writeLinkState(t, next);
      if (s.fresh !== undefined && s.fresh !== "asked" && begunAgain) {
        yield* dismiss(t.id, t.epoch, "started_over", {});
        yield* notice(t.id, t.epoch, "started_over", { why: s.fresh });
      }
      yield* hub.publish({ type: "task", key: t.id });
    });
  // A file that can't go on from what is here is asked for a second time a
  // little later, then starts over; past the limit it fails, keeping both.
  const notGoingOn = (t: TaskRow, s: LinkState, why: StartOverWhy) =>
    Effect.gen(function* () {
      const next = cannotGoOn(s, why, yield* now);
      if (next !== "too_often") {
        yield* writeLinkState(t, next);
        return next;
      }
      yield* end(t.id, "failed", {
        code: "started_over_often",
        params: { site: t.item_site ?? "", why, count: s.overs ?? 0 },
      });
      return undefined;
    });
  // The link a person gave changes nothing, and the download holds again on
  // the one before it, which its record shows.
  const refuseLink = (t: TaskRow, s: LinkState, refused: Omit<RefusedLink, "link">) =>
    Effect.gen(function* () {
      const next = newLinkRefused(s, refused, yield* stamp);
      yield* writeLinkState(t, next);
      if (s.tries === undefined)
        yield* sql`UPDATE tasks_offers
          SET offer = json_set(offer, '$.link', ${next.link ?? inputUrl(t)})
          WHERE task = ${t.id} AND epoch = ${t.epoch}`;
    });
  // Looks a file's link up again: the new one a person gave, else its own; an
  // added one (`LinkState.for`) against what the waiting download kept.  A
  // link that stopped working, with nobody asking it again since, holds.
  const lookLinkUp = (
    t: TaskFacts,
    step: StepRef,
    work: string,
    w: Work,
    extra: number,
    tryAt: Micros | undefined,
  ) =>
    Effect.gen(function* () {
      const s = linkStateOf(t);
      // Goes on as what was just written says.  This step leaves the line
      // first: `advance` would leave it there, and its end here then drops it.
      const goOn = Effect.gen(function* () {
        yield* hub.publish({ type: "task", key: t.id });
        yield* dispatcher().withdraw(step);
        yield* advanceU(t.id);
        return { _tag: "ended" } as const;
      });
      if (s.for !== undefined) {
        const u = yield* taskRow(s.for);
        const at = u === undefined ? undefined : yield* workFolderOf(u.id);
        const kept = at === undefined ? undefined : yield* workAt(at);
        const uw = u !== undefined && awaitsLink(u) ? yield* workOf(u) : undefined;
        const its = parse<FetchData>(u?.fetch_data ?? null)?.downloader;
        const alone = Effect.andThen(writeLinkState(t, onItsOwn(s)), goOn);
        if (kept?._tag !== "mounted" || uw === undefined || its === undefined) return yield* alone;
        const r = yield* sites().lookAgain(
          step,
          {
            link: linkNow(t),
            item: { site: t.item_site ?? "", id: t.item_id ?? "" },
            downloader: its,
            picks: uw.remaining,
            folder: kept.path,
            newLink: true,
          },
          onLinkLookedUp(step, t.link_state),
          extra,
          tryAt,
        );
        return r._tag === "hold" && needsPerson(r.hold) ? yield* alone : r;
      }
      const by = parse<FetchData>(t.fetch_data)?.downloader;
      // Nothing is left to go on with, or nobody knows what fetched it: the
      // link is looked up as any download's is.
      if (by === undefined || !(yield* holdsFiles(t.id))) {
        const link = s.tries ?? s.link;
        yield* sql.withTransaction(
          Effect.andThen(
            sql`DELETE FROM tasks_offers WHERE task = ${t.id} AND epoch = ${t.epoch}`,
            sql`UPDATE tasks_tasks
              SET link_state = ${link === undefined ? null : JSON.stringify({ link })}
              WHERE id = ${t.id} AND epoch = ${t.epoch}`,
          ),
        );
        return yield* goOn;
      }
      const r = yield* sites().lookAgain(
        step,
        {
          link: s.tries ?? linkNow(t),
          item: { site: t.item_site ?? "", id: t.item_id ?? "" },
          downloader: by,
          picks: w.remaining,
          folder: work,
          newLink: givenLink(s) !== undefined,
        },
        onLinkLookedUp(step, t.link_state),
        extra,
        tryAt,
      );
      if (r._tag !== "hold" || !refusesNew(s, r.hold, yield* now)) return r;
      yield* refuseLink(t, s, { why: "not_working" });
      return yield* goOn;
    });
  // The hold of a file's link: until a person acts, once it stopped working,
  // or for the wait before its site is asked again.
  const linkHold = (t: TaskFacts, tryAt: Micros | undefined) =>
    Effect.gen(function* () {
      const s = linkStateOf(t);
      const passed = (since: Micros) => tryAt !== undefined && tryAt > since;
      const common = { keys: [], startNow: false, tryNow: true } as const;
      const site = t.item_site ?? "";
      if (s.stopped !== undefined && s.tries === undefined && !passed(s.stopped)) {
        const kept = yield* keptBytes(t.id);
        const size = fileSize(parse<Offer>(t.offer));
        const page = parse<{ page?: string }>(t.input)?.page;
        // The refused link itself is the person's own to know.
        const { link: _, ...refused } = s.refused ?? { why: undefined };
        return {
          code: "link_stopped",
          params: {
            site,
            ...(kept === undefined ? {} : { kept }),
            ...(size === undefined ? {} : { size }),
            ...(page === undefined ? {} : { page }),
            ...(refused.why === undefined ? {} : { refused }),
          },
          since: s.stopped,
          ...common,
        } satisfies Hold;
      }
      const { wait } = s;
      return wait !== undefined && wait.until > (yield* now) && !passed(wait.since)
        ? ({ code: "backoff", params: { site }, ...wait, ...common } satisfies Hold)
        : undefined;
    });
  // What a task's work folder holds of its files, by their sizes; none when
  // its drive is away.
  const keptBytes = (id: string) =>
    Effect.gen(function* () {
      const wf = yield* workFolderOf(id);
      const at = wf === undefined ? undefined : yield* workAt(wf);
      if (at?._tag !== "mounted") return undefined;
      let sum = 0;
      for (const n of (yield* orOffline(files.readdir(at.path), undefined)) ?? [])
        if (!isNote(n))
          sum += (yield* orOffline(files.stat(path.join(at.path, n)), undefined))?.size ?? 0;
      return sum;
    });
  // What a second look-up of a file's link said (`Sites.lookAgain`), judged
  // for the link it asked: a new one that changes nothing leaves the download
  // as it was, saying why.  A stop is stamped, so a Try now or a new link asked
  // for before it is never taken for one asked after.  `asked`: the link's
  // state as it was asked: an answer that a new link overtook says nothing.
  const onLinkLookedUp = (step: StepRef, asked: string | null) =>
    landing(step, (e: OwnEnded<LookedAgain>) =>
      Effect.gen(function* () {
        const t = yield* current(step);
        if (t === undefined) return;
        if (t.link_state !== asked) return yield* advanceU(t.id);
        const s = linkStateOf(t);
        // Asked for another download, it waits for nobody: on its own, its
        // fetch says what it needs.
        if (
          e._tag === "hold" &&
          (s.for === undefined || !needsPerson(e.hold)) &&
          !refusesNew(s, e.hold, yield* now)
        ) {
          if (s.tries !== undefined && siteAway.has(e.hold.code))
            yield* writeLinkState(t, { ...s, silent: true });
          return yield* readyHeld(t, step, e.hold);
        }
        if (s.for !== undefined) {
          if (e._tag === "done" && e.value.continues === "yes")
            return yield* Effect.asVoid(
              forkFree(continueInto(t.id, s.for).pipe(failOnDefect(t.id))),
            );
          yield* writeLinkState(t, onItsOwn(s));
        } else if (e._tag === "failed" && s.tries === undefined)
          return yield* end(t.id, "failed", e.failure);
        else if (e._tag !== "done") yield* writeLinkState(t, linkStopped(s, yield* stamp));
        else {
          const had = parse<Offer>(t.offer);
          const { offer, fetchData, continues } = e.value;
          const size = fileSize(offer);
          const was = fileSize(had);
          const differs =
            continues === "another" ||
            (size !== undefined && was !== undefined && size !== was) ||
            offer.file?.name !== had?.file?.name;
          if (
            continues !== "yes" &&
            givenLink(s) !== undefined &&
            (s.fresh === undefined || differs)
          )
            yield* refuseLink(
              t,
              s,
              differs
                ? { why: "another_file", ...(size === undefined ? {} : { size }) }
                : { why: "cannot_continue" },
            );
          else {
            const next =
              continues === "yes" || s.fresh !== undefined
                ? goesOn(s)
                : yield* notGoingOn(
                    t,
                    s,
                    continues === "another" ? "file_changed" : "cannot_continue",
                  );
            if (next === undefined) return;
            yield* writeLinkState(t, next);
            // Going on, it stays the file it was, under its name, its link the
            // one that works now, its size learned; begun again, it is the file its link leads to now.
            if (next.asks !== true)
              yield* storeProbed(
                t,
                { site: t.item_site ?? "", id: t.item_id ?? "" },
                next.fresh === undefined && had !== undefined
                  ? {
                      ...had,
                      link: offer.link,
                      ...(was === undefined ? { formats: offer.formats, parts: offer.parts } : {}),
                    }
                  : offer,
                fetchData,
                false,
              );
          }
        }
        yield* hub.publish({ type: "task", key: t.id });
        yield* advanceU(t.id);
      }).pipe(failOnDefect(step.task), Effect.asVoid),
    );

  // A fetch's end: the main output's, or an extra's subtitle tracks or
  // thumbnail.  An extra's failure, or a removal at its site, is the
  // extra's alone: a notice, never the task's failure.
  const onFetchEnd = (step: StepRef) =>
    landing(step, (e: OwnEnded<ReadonlyArray<Fetched>>) =>
      Effect.gen(function* () {
        const t = yield* current(step);
        if (t === undefined) return;
        const w = yield* workOf(t);
        const isMain = w?.main?.step === step.kind;
        // A tool makes its own output folders, so with its work folder's
        // drive gone it made them on the disk beneath the drive's mount
        // point: what it wrote there goes, and the step waits for the
        // drive, whatever the tool said.
        const wf = yield* workFolderOf(t.id);
        const there = wf === undefined ? undefined : yield* workAt(wf);
        if (wf !== undefined && there?._tag === "offline") {
          yield* env.takeBack(wf.volume, wf.path);
          if (isMain) yield* settleEmpty(step);
          yield* readyHeld(t, step, there.hold);
          return isMain ? undefined : yield* advanceU(t.id);
        }
        if (e._tag === "hold") {
          if (isMain) yield* settleEmpty(step);
          yield* readyHeld(t, step, e.hold);
          // The pass may stop waiting for an extra held on what won't lift soon.
          return isMain ? undefined : yield* advanceU(t.id);
        }
        if (e._tag === "reprobe") {
          if (isMain) yield* settleEmpty(step);
          return yield* reprobe(t, step);
        }
        // Only a file's own fetch ends so, which keeps what is there.
        if (e._tag === "stopped" || e._tag === "start_over") {
          const s = linkStateOf(t);
          if (e._tag === "stopped") yield* writeLinkState(t, linkRefused(s, yield* stamp));
          else if (givenLink(s) !== undefined)
            yield* refuseLink(t, s, {
              why: e.why === "another" ? "another_file" : "cannot_continue",
            });
          else if (
            (yield* notGoingOn(t, s, e.why === "another" ? "file_changed" : "cannot_continue")) ===
            undefined
          )
            return;
          yield* hub.publish({ type: "task", key: t.id });
          return yield* advanceU(t.id, step);
        }
        if (!isMain && (e._tag === "gone" || e._tag === "failed")) {
          yield* extraEnded(
            t,
            nameOf(step),
            e._tag === "gone"
              ? { code: "gone", params: { site: t.item_site ?? "" } }
              : reasonOf(e.failure),
          );
          return yield* advanceU(t.id);
        }
        // What it had at its last pause says nothing of a run that ended.
        if (isMain) yield* dropKeptBytes(t.id);
        if (e._tag === "gone") {
          const site = t.item_site ?? "";
          return yield* end(t.id, "failed", { code: "gone", params: { site } });
        }
        if (e._tag === "failed") return yield* end(t.id, "failed", e.failure);
        yield* newBytes(step, linkStateOf(t).fresh !== undefined);
        for (const f of e.value)
          yield* sql`
            INSERT INTO tasks_files (task, epoch, step, path, parts, format, starts, complete)
            VALUES (${t.id}, ${t.epoch}, ${step.kind}, ${inWork(t.id, f.path)}, ${JSON.stringify(f.parts)}, ${f.format},
              ${f.starts ?? null}, 1)
            ON CONFLICT (task, epoch, step, path) DO UPDATE SET parts = excluded.parts,
              format = excluded.format, starts = excluded.starts, complete = 1`;
        yield* hub.publish({ type: "task", key: t.id });
        yield* advanceU(t.id);
      }).pipe(failOnDefect(step.task), Effect.asVoid),
    );

  // SponsorBlock's segments: what Sites got, kept for the pass.  None yet,
  // or none since SponsorBlock was out too long, delivers uncut with a
  // notice whose action cuts it again later; so does a failure.
  const onSegmentsEnd = (step: StepRef) =>
    landing(step, (e: SiteEnded<Segments>) =>
      Effect.gen(function* () {
        const t = yield* current(step);
        if (t === undefined) return;
        if (e._tag === "hold") {
          yield* readyHeld(t, step, e.hold);
          return yield* advanceU(t.id);
        }
        if (e._tag === "reprobe") return yield* reprobe(t, step);
        const got: Segments = e._tag === "done" ? e.value : { segments: [], none: "unreachable" };
        yield* setStepEnd(t.id, t.epoch, "segments", "done", {
          segments: got.segments,
          ...(got.none === undefined ? {} : { none: got.none }),
        });
        if (got.none !== undefined)
          yield* noticeOnce(t.id, t.epoch, "segments_missing", { why: got.none });
        yield* hub.publish({ type: "task", key: t.id });
        yield* advanceU(t.id);
      }).pipe(failOnDefect(step.task), Effect.asVoid),
    );

  const onPassEnd = (step: StepRef) =>
    landing(step, (e: PassEnded) =>
      Effect.gen(function* () {
        const t = yield* current(step);
        if (t === undefined) return;
        if (e._tag === "hold") {
          yield* unreadByPass(t.id);
          return yield* readyHeld(t, step, e.hold);
        }
        const rework = t.rework !== null;
        if (e._tag === "lacks") {
          // The file holds less than the offer said, as a direct link's
          // whose codecs its downloader couldn't name, and the pass couldn't
          // go on with the rest (`PassInput.leavesOut`).  The file is the
          // item.  A binding kind it lacks is asked as at the plan
          // (`missingAsk`), the offer becoming what the file holds and the
          // steps that read the kind reading it again, the file kept;
          // otherwise it is taken as served, as it is.  A rework's or an
          // action's file is its result's own, which no fetch makes: it fails.
          const w = yield* workOf(t);
          if (w === undefined || rework || w.source !== undefined)
            return yield* end(t.id, "failed", e.failure);
          // The offer's own parts among them: a kind named alone (`PassEnded`)
          // is the part of it that the fetched format carries.
          const carried = new Set(
            w.offer.formats
              .filter((f) => w.inputs.some((i) => i.format === f.id))
              .flatMap((f) => f.carries),
          );
          const has = e.has.flatMap((x) => {
            const own =
              w.offer.parts.find((p) => p.id === x) ??
              w.offer.parts.find((p) => p.kind === x && carried.has(p.id));
            return own === undefined ? [] : [own.id];
          });
          const made = madeFrom(has);
          if (made === undefined) return yield* end(t.id, "failed", e.failure);
          const lost = new Set(w.inputs.flatMap((f) => f.parts).filter((p) => !has.includes(p)));
          const asks = asksKind(w.plan);
          // Taken as served with some of what the plan takes, the file is all
          // there is of it, and its result stays recorded as what the plan
          // makes: the site goes on offering the rest, so a result of fewer
          // parts would never be had and its link would download again.  With
          // none of it, as a music download's silent clip, the plan is made
          // again from what the file holds.
          const replans = asks || !has.some((p) => w.plan.parts?.includes(p));
          // One write: an offer trimmed with its steps not yet read again would
          // fail the task `wrong_kind` after a crash.
          yield* sql.withTransaction(
            Effect.gen(function* () {
              if (replans) {
                yield* sql`UPDATE tasks_offers SET offer = ${JSON.stringify(withoutParts(w.offer, lost))}
                  WHERE task = ${t.id} AND epoch = ${t.epoch}`;
                // The one file is there for what it was fetched for and for what
                // it holds: else a plan that takes the latter fetches it again.
                if (w.inputs.length === 1)
                  yield* sql`UPDATE tasks_files
                    SET parts = ${JSON.stringify([...new Set([...w.inputs[0]!.parts, ...has])])}
                    WHERE task = ${t.id} AND epoch = ${t.epoch} AND path = ${inWork(t.id, w.inputs[0]!.path)}`;
                yield* library.narrow(t.id, made, has);
              }
              if (asks) {
                const { begin: _b, fetch: _f, pass: _p, ...steps } = startedSteps(t);
                yield* sql`UPDATE tasks_tasks SET started_values = ${
                  Object.keys(steps).length === 0
                    ? null
                    : JSON.stringify({ [String(t.epoch)]: steps })
                }
                  WHERE id = ${t.id} AND epoch = ${t.epoch}`;
                return;
              }
              // A plan made again gives this notice itself.
              if (!replans)
                yield* notice(t.id, t.epoch, "taken_as_served", {
                  kind: lackedOf(w.plan.made ?? "", [made]),
                });
              yield* sql`
                INSERT INTO tasks_files (task, epoch, step, path, parts, container, complete, arrived)
                VALUES (${t.id}, ${t.epoch}, 'pass', ${inWork(t.id, e.path)}, ${JSON.stringify(has)},
                  ${path.extname(e.path).slice(1)}, 1, ${JSON.stringify(e.arrived)})
                ON CONFLICT (task, epoch, step, path) DO UPDATE SET complete = 1`;
              yield* setStepEnd(t.id, t.epoch, "pass", "done", {});
            }),
          );
          if (asks) yield* hub.publish({ type: "task", key: t.id });
          return yield* advanceU(t.id);
        }
        // An input the pass found corrupt is fetched again once an epoch,
        // which its `refetched` row records; a second fails the pass.  A
        // rework's or an action's input is its result's own file, which
        // no fetch makes, so it is left as it is.  Bytes its downloader
        // never named, neither their type nor a codec, are more likely no
        // media than a broken file, so only the person's Retry fetches them
        // again.
        if (e._tag === "corrupt") {
          const w = yield* workOf(t);
          const unnamed =
            w !== undefined &&
            w.inputs.length > 0 &&
            w.inputs.every((i) => {
              const f = w.offer.formats.find((x) => x.id === i.format);
              return (
                f !== undefined &&
                f.container === undefined &&
                f.videoCodec === undefined &&
                f.audioCodec === undefined
              );
            });
          if (
            rework ||
            sourceOf(t) !== undefined ||
            (yield* stepEnds(t.id, t.epoch)).has("refetched")
          )
            return yield* end(t.id, "failed", e.failure);
          // Gone before its record, so a crash between never leaves it in
          // the folder unrecorded, where a downloader would take it as
          // fetched; on a drive that doesn't answer, the pass waits for it.
          // One the system refuses to delete can't be fetched again.
          const gone = yield* orOffline(
            Effect.catchIf(
              Effect.as(files.remove(e.path), true),
              (x) => !isOffline(x),
              () => Effect.succeed(undefined),
            ),
            false,
          );
          if (gone === undefined) return yield* end(t.id, "failed", e.failure);
          if (!gone)
            return yield* readyHeld(t, step, folderOffline(path.dirname(e.path), yield* now));
          yield* sql.withTransaction(
            Effect.andThen(
              unnamed ? Effect.void : Effect.asVoid(setStepEnd(t.id, t.epoch, "refetched", "done")),
              sql`DELETE FROM tasks_files WHERE task = ${t.id} AND epoch = ${t.epoch} AND path = ${inWork(t.id, e.path)}`,
            ),
          );
          if (unnamed) return yield* end(t.id, "failed", e.failure);
          return yield* advanceU(t.id);
        }
        if (e._tag === "gone")
          return yield* end(t.id, "failed", {
            code: "pass_failed",
            params: { tool: "ffmpeg", output: "media" },
          });
        if (e._tag === "failed") return yield* end(t.id, "failed", e.failure);
        const w = yield* workOf(t);
        // An action whose pass had nothing to change returns its source's
        // own file, which no work folder holds: there is nothing to deliver.
        if (w?.source !== undefined && e.value.unchanged === true)
          return yield* end(t.id, "failed", { code: "action_no_change", params: {} });
        // A rework pass that changed nothing returns the result's own file,
        // which no work folder holds: its end says so, with no row.
        const own = w?.rework !== undefined && e.value.unchanged === true;
        // One write: a pass's file alone counts as the pass done, so one kept
        // without its end would be delivered with nothing saying what was cut.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            if (!own)
              yield* sql`
            INSERT INTO tasks_files (task, epoch, step, path, parts, container, complete, arrived)
            VALUES (${t.id}, ${t.epoch}, 'pass', ${inWork(t.id, e.value.path)},
              ${JSON.stringify(w?.rework?.parts ?? w?.plan.parts ?? [])},
              ${e.value.container}, 1, ${JSON.stringify(e.value.arrived)})
            ON CONFLICT (task, epoch, step, path) DO UPDATE SET container = excluded.container,
              complete = 1, arrived = excluded.arrived`;
            yield* setStepEnd(t.id, t.epoch, "pass", "done", {
              container: e.value.container,
              embedded: e.value.embedded,
              cut: e.value.cut,
              own: e.value.own,
              ...(own ? { unchanged: true } : {}),
            });
            // What the pass did and on which encoder, which its step shows once
            // ended, after a restart too; apart from its end, which the result
            // records.
            const op = media().opOf(step);
            const encoder = media().encoderOf(step);
            const began = passStarted.get(stepId(step));
            passStarted.delete(stepId(step));
            const sizes = e.value.converted;
            const converted: Converted | undefined =
              sizes === undefined
                ? undefined
                : {
                    ...(began === undefined
                      ? {}
                      : { took: Math.max(1, Math.round(((yield* now) - began) / 1000)) }),
                    ...sizes,
                    ...(e.value.notices.some((n) => n.code === "made_sdr")
                      ? { sdr: true as const }
                      : {}),
                    ...(e.value.notices.some((n) => n.code === "encoder_fallback")
                      ? { fellBack: true as const }
                      : {}),
                  };
            if (op !== undefined || encoder !== undefined)
              yield* setStepEnd(t.id, t.epoch, "pass:shown", "done", {
                ...(op === undefined ? {} : { op }),
                ...(encoder === undefined ? {} : { encoder }),
                ...(converted === undefined ? {} : { converted }),
              });
            if (e.value.replaced !== undefined)
              yield* notice(t.id, t.epoch, "container_replaced", { ...e.value.replaced });
            for (const n of e.value.notices) {
              // Its own output is made from the same picture, and says so.
              if (
                n.code === "extra_not_made" &&
                w?.outputs.some((x) => x.o.output === n.params.output) === true
              )
                continue;
              yield* notice(t.id, t.epoch, n.code, n.params);
            }
            if (!rework && w !== undefined && lacksH264(w, e.value.arrived.videoCodec))
              yield* notice(t.id, t.epoch, "no_h264", {});
          }),
        );
        yield* hub.publish({ type: "task", key: t.id });
        yield* advanceU(t.id);
      }).pipe(failOnDefect(step.task), Effect.asVoid),
    );
  // Whether a finished video is in a codec other than H.264 because the site
  // serves no H.264 picture for it, with Convert off and the codec left to
  // Arroxy or asked as H.264, so it may not play on some TVs.  Never an
  // action's copy, whose offer is its source file, not the site.
  const lacksH264 = (w: Work, delivered: string | undefined) => {
    const codec = w.plan.choices["quality.codec"]?.value;
    return (
      w.source === undefined &&
      w.plan.made === "video" &&
      w.plan.convert === undefined &&
      (codec === "any" || codec === "h264") &&
      delivered !== undefined &&
      delivered !== "h264" &&
      !w.offer.formats.some((f) => f.videoCodec === "h264" && f.carries.includes("picture"))
    );
  };

  // The split into chapters ended: each file recorded as the step's, with
  // its chapter in the step's end, or none when it wasn't split.  A pass's
  // file it can't read fails it, as the pass would.
  const onSplitEnd = (step: StepRef) =>
    landing(
      step,
      (e: Ended<Split> | { readonly _tag: "corrupt" | "lacks"; readonly failure: Failed }) =>
        Effect.gen(function* () {
          const t = yield* current(step);
          if (t === undefined) return;
          if (e._tag === "hold") return yield* readyHeld(t, step, e.hold);
          if (e._tag === "failed") return yield* end(t.id, "failed", e.failure);
          if (e._tag === "gone")
            return yield* end(t.id, "failed", {
              code: "pass_failed",
              params: { tool: "ffmpeg", output: "media" },
            });
          if (e._tag !== "done") return yield* end(t.id, "failed", e.failure);
          const w = yield* workOf(t);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              for (const f of e.value.files)
                yield* sql`
            INSERT INTO tasks_files (task, epoch, step, path, parts, container, complete, arrived)
            VALUES (${t.id}, ${t.epoch}, 'split', ${inWork(t.id, f.path)},
              ${JSON.stringify(w?.plan.parts ?? [])}, ${path.extname(f.path).slice(1)}, 1,
              ${JSON.stringify(f.arrived)})
            ON CONFLICT (task, epoch, step, path) DO UPDATE SET complete = 1, arrived = excluded.arrived`;
              yield* setStepEnd(t.id, t.epoch, "split", "done", {
                files: e.value.files.map((f) => ({
                  path: inWork(t.id, f.path),
                  number: f.number,
                  title: f.title,
                })),
              });
              for (const n of e.value.notices) yield* notice(t.id, t.epoch, n.code, n.params);
            }),
          );
          yield* hub.publish({ type: "task", key: t.id });
          yield* advanceU(t.id);
        }).pipe(failOnDefect(step.task), Effect.asVoid),
    );

  // The step of one of Media's outputs ended, for the planned outputs it
  // makes (`outputKeyOf`).  A required output failing, such as a
  // subtitles-only task's media, fails the task; an extra's failure is its
  // notice.  `asked`: the outputs handed to Media.  Once it lands, each has
  // its file or is not made, or its step would run again for ever.
  const onOutputEnd = (step: StepRef, asked: ReadonlyArray<PlannedOutput>) =>
    landing(step, (e: Ended<MadeFiles>) =>
      Effect.gen(function* () {
        const t = yield* current(step);
        if (t === undefined) return;
        const w = yield* workOf(t);
        if (w === undefined) return;
        const key = step.output as OutputKey;
        const of = w.outputs.filter((x) => outputKeyOf(x.o) === key);
        if (e._tag === "hold") return yield* readyHeld(t, step, e.hold);
        if (e._tag === "gone" || e._tag === "failed") {
          const failure: Failed =
            e._tag === "failed"
              ? e.failure
              : { code: "pass_failed", params: { tool: "arroxy", output: key } };
          if (of.some((x) => x.o.required)) return yield* end(t.id, "failed", failure);
          yield* notMadeOutputs(
            t,
            w,
            of.filter((x) => x.state !== "delivered" && x.state !== "not_made"),
            reasonOf(failure),
          );
          return yield* advanceU(t.id);
        }
        // Each subtitle file is its track's; any other file is its one
        // output's.
        const fileOf = (o: PlannedOutput) =>
          e.value.files.find((f) => key !== "subtitles" || f.part === o.part);
        const partsOf = (o: PlannedOutput) => JSON.stringify(o.part === undefined ? [] : [o.part]);
        // Said once however often the step ran.
        for (const n of e.value.notices) {
          yield* sql`DELETE FROM tasks_notices WHERE task = ${t.id} AND epoch = ${t.epoch}
            AND code = ${n.code} AND params = ${JSON.stringify(n.params)}`;
          yield* notice(t.id, t.epoch, n.code, n.params);
        }
        // A subtitles-only task none of whose tracks made a file has no media.
        if (asked.some((o) => o.required) && !asked.some((o) => fileOf(o) !== undefined))
          return yield* end(t.id, "failed", {
            code: "pass_failed",
            params: { tool: "arroxy", output: key },
          });
        for (const o of asked)
          yield* sql`DELETE FROM tasks_files WHERE task = ${t.id} AND epoch = ${t.epoch}
            AND step = 'output' AND output = ${o.output} AND parts = ${partsOf(o)}`;
        const at = yield* now;
        for (const o of asked) {
          const f = fileOf(o);
          if (f === undefined)
            // Media's notice says why.
            yield* sql`
              INSERT OR REPLACE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
              VALUES (${t.id}, ${t.epoch}, ${o.output}, ${o.part ?? ""}, ${o.required ? 1 : 0},
                'not_made', NULL, ${at})`;
          else
            yield* sql`
              INSERT INTO tasks_files (task, epoch, step, path, parts, output, complete)
              VALUES (${t.id}, ${t.epoch}, 'output', ${inWork(t.id, f.path)}, ${partsOf(o)},
                ${o.output}, 1)
              ON CONFLICT (task, epoch, step, path) DO UPDATE SET complete = 1,
                parts = excluded.parts, output = excluded.output`;
        }
        yield* hub.publish({ type: "task", key: t.id });
        yield* advanceU(t.id);
      }).pipe(failOnDefect(step.task), Effect.asVoid),
    );

  const isLyrics = (file: string) => path.extname(file).toLowerCase() === ".lrc";
  // The task's media, as the delivery takes it, with how each output of
  // its own is named beside the result's stem: a subtitle track by its
  // code (a lone LRC file by none), beside the media or in a `subtitles`
  // folder; the thumbnail as `-thumb`; the description as text; NFO; and a
  // list's own files by their own names, each with the extension of the file
  // Media made.
  // `beside`: the files its result has already.
  const ownDelivering = (
    w: Work,
    x: Work["outputs"][number],
    beside: ReadonlyArray<{ readonly path: string; readonly part?: string }>,
  ): DeliveryFile | undefined => {
    if (x.made === undefined) return undefined;
    const parts = JSON.parse(x.made.parts) as ReadonlyArray<string>;
    const part = parts[0];
    const named = outputMakers[outputKeyOf(x.o)].lands(
      {
        output: x.o.output,
        ...(part === undefined ? {} : { part }),
        ...(x.o.language === undefined ? {} : { language: x.o.language }),
        lyrics:
          isLyrics(x.made.path) &&
          !w.outputs.some((o) => o !== x && o.made !== undefined && isLyrics(o.made.path)) &&
          // Its own earlier file, deleted since and made again, leaves it the name.
          !beside.some((f) => isLyrics(f.path) && f.part !== part),
      },
      namingOf(w),
    );
    return named === undefined
      ? undefined
      : {
          output: x.o.output,
          parts,
          from: x.made.path,
          ...(part === undefined ? {} : { part }),
          ...named,
        };
  };
  // What the outputs' naming reads of the plan.
  const namingOf = (w: Work): NamingPlan => ({
    subtitlesInFolder: w.plan.subtitles?.place === "folder",
    ...(w.plan.listFiles === undefined
      ? {}
      : {
          listFiles: {
            ...(w.plan.listFiles.nfo === undefined ? {} : { nfo: w.plan.listFiles.nfo }),
            ...(w.plan.listFiles.image === undefined ? {} : { image: w.plan.listFiles.image }),
          },
        }),
  });

  // The room a pass's output takes: about its inputs' size, as far as their
  // drive answers.
  const passRoom = (inputs: ReadonlyArray<{ readonly path: string }>) =>
    Effect.map(
      Effect.forEach(inputs, (f) => orOffline(files.stat(f.path), undefined)),
      (stats) => stats.reduce((sum, st) => sum + (st?.size ?? 0), 0),
    );
  // What the file's own tags said over its page's, from the pass that ended,
  // else from the one that made the file a rework starts from.
  const ownTagsOf = (w: Work) =>
    (w.passEnd as ResultRecord | undefined)?.own ?? w.rework?.record.own;
  // What the split into chapters reads: the pass's file, what it cut and
  // marked, the offer's chapters and the tracks it embedded from files.
  const splitInputOf = (w: Work, work: string): Omit<SplitInput, "room"> | undefined => {
    const split = w.plan.split;
    if (split === undefined || w.pass === undefined) return undefined;
    const cut = (w.passEnd?.cut ?? {}) as {
      kept?: ReadonlyArray<KeptStretch>;
      marked?: ReadonlyArray<CutSegment>;
    };
    const c = w.offer.catalog;
    const own = ownTagsOf(w);
    const album = own?.album ?? c.album ?? own?.title ?? c.title;
    const albumArtist = albumArtistOf(c, own);
    const subtitles = passInputOf(w, work)?.embed?.subtitles;
    return {
      path: w.pass.path,
      container: w.pass.container as Container,
      work,
      chapters: w.offer.chapters ?? [],
      ...(w.offer.duration === undefined ? {} : { duration: w.offer.duration }),
      ...(cut.kept === undefined ? {} : { kept: cut.kept }),
      ...(cut.marked === undefined ? {} : { marked: cut.marked }),
      cut: split.cut,
      ...(subtitles === undefined || subtitles.length === 0 ? {} : { subtitles }),
      ...(split.tracks
        ? {
            tracks: {
              ...(album === undefined ? {} : { album }),
              ...(albumArtist === undefined ? {} : { artist: albumArtist }),
            },
          }
        : {}),
      ...(w.plan.loudness === "tags" ? { loudness: true as const } : {}),
    };
  };
  // A SponsorBlock pass with nothing to cut or mark in a file `duration` ms
  // long: no segment lies inside it.
  const sponsorBlockChangesNothing = (
    sb: { readonly segments: ReadonlyArray<CutSegment> },
    duration: number | undefined,
  ) => orderSegments(sb.segments, duration).length === 0;
  // Whether a plan's kind is one a file that lacks it is asked about, rather
  // than taken as served.
  const asksKind = (plan: Plan) =>
    plan.kind.source !== "automatic" && plan.kind.value !== "as_served";
  // What a pass embeds and cuts, from the plan (or, in a rework, from what
  // the result records plus the change) and what the extras' steps got.
  // `item`: the task's item, whose key tagging marks the file with; `place`:
  // its place in the album it came from (`TagSource`).
  const passInputOf = (
    w: Work,
    work: string,
    item?: { readonly site: string; readonly id: string },
    place?: number,
  ): Omit<PassInput, "room"> | undefined => {
    const rm = w.remake;
    const made = (w.rework?.kind as Plan["made"]) ?? w.plan.made;
    if (!passes(made)) return undefined;
    const offer = w.offer;
    const emb = w.plan.embed;
    const subtitlesStep = w.extraOf("subtitles");
    const tracks = (w.plan.subtitles?.tracks ?? []).flatMap((tr) => {
      const f = subtitlesStep?.files.find((x) => x.parts.includes(tr.part));
      return f === undefined
        ? []
        : [{ path: f.path, language: tr.language, automatic: tr.automatic }];
    });
    const thumb = w.extraOf("thumbnail")?.files[0]?.path;
    const seg = w.extraOf("segments");
    const segments =
      seg?.state === "done"
        ? ((seg.data?.["segments"] ?? []) as ReadonlyArray<{
            readonly start: number;
            readonly end: number;
            readonly category: string;
          }>)
        : undefined;
    const rec = w.rework?.record;
    // In a rework the site's chapters follow the cut the file already had.
    const chapters =
      emb?.chapters === true && offer.chapters !== undefined ? chaptersHeld(offer, rec) : undefined;
    const sb = w.plan.sponsorBlock;
    const sponsorBlock =
      sb === undefined
        ? undefined
        : segments !== undefined
          ? { mode: sb.mode, segments, ...(sb.cut === undefined ? {} : { cut: sb.cut }) }
          : rec?.cut?.marked !== undefined && sb.mode === "mark"
            ? { mode: "mark" as const, segments: rec.cut.marked }
            : undefined;
    const picked = (w.plan.picks ?? []).flatMap((p) => p.parts);
    const partsFrom = w.rework === undefined ? picked : w.rework.parts;
    const parts = [
      ...partsFrom.filter((p) => p === "picture"),
      ...partsFrom.filter((p) => p !== "picture" && !p.startsWith("subtitle")),
    ];
    const languages = Object.fromEntries(
      offer.parts.flatMap((p) => (p.language === undefined ? [] : [[p.id, p.language] as const])),
    );
    const files =
      w.rework === undefined ? w.inputs : [{ path: w.rework.path, parts: w.rework.parts }];
    return {
      files,
      made,
      ...(w.rework === undefined && w.source === undefined
        ? {}
        : { own: (w.rework === undefined ? w.source?.own : rec?.own) ?? "unrecorded" }),
      parts,
      ...(w.rework === undefined && w.source === undefined && !asksKind(w.plan)
        ? { leavesOut: true as const }
        : {}),
      // Only a finished file that has a cover has one to lose.
      ...(w.rework?.record.embedded?.cover === true ? {} : { coverOptional: true as const }),
      languages,
      container: w.plan.container,
      bitrate: Number(w.plan.audioBitrate.value) * 1000,
      // A rework converts only to remake the picture in Convert's codec.
      ...(w.plan.soundCodec === undefined || (w.rework !== undefined && !w.needs?.convert)
        ? {}
        : { soundCodec: w.plan.soundCodec }),
      ...(w.plan.convert === undefined || (w.rework !== undefined && !w.needs?.convert)
        ? {}
        : { convert: w.plan.convert }),
      // A pass over a delivered file measures again the tags an action's remake
      // asks.  A rework that keeps the sound measures it again, since the tags
      // it holds don't survive a change of container or embedding tags off; a
      // sound the download adjusted is even already.  A record from before
      // loudness was kept says nothing, so that sound is measured: one that
      // was adjusted is tagged about 0 dB.
      ...(rm !== undefined
        ? rm.loudness
          ? { loudness: "tags" as const }
          : {}
        : w.plan.loudness === undefined
          ? {}
          : w.rework === undefined || w.needs?.convert
            ? { loudness: w.plan.loudness }
            : w.plan.loudness === "adjust" && rec?.embedded?.loudness === false
              ? {}
              : { loudness: "tags" as const }),
      work,
      ...(rm !== undefined
        ? {
            embed: {
              ...(rm.subtitles ? { subtitles: [] } : {}),
              // The file's own chapters, which Media carries only through no
              // cut: SponsorBlock's gets them from the record, the item's,
              // to move by what it cuts.  A cut whose segments all lie past
              // the file's end keeps the file whole, marks and all.
              ...(rm.chapters
                ? {
                    chapters:
                      sponsorBlock !== undefined &&
                      !sponsorBlockChangesNothing(sponsorBlock, offer.duration) &&
                      (rec?.chapters?.length ?? 0) > 0
                        ? rec!.chapters!
                        : ("own" as const),
                  }
                : {}),
              ...(rm.tags
                ? {
                    tags: {
                      catalog: offer.catalog,
                      ...(offer.description === undefined
                        ? {}
                        : { description: offer.description }),
                      link: offer.link,
                      ...(item === undefined ? {} : { item }),
                      ...(place === undefined ? {} : { place }),
                    },
                  }
                : {}),
              ...(rm.cover ? { cover: rm.square ? { square: true as const } : {} } : {}),
            },
          }
        : emb === undefined
          ? {}
          : {
              embed: {
                ...(emb.subtitles || (rec?.embedded?.subtitles.length ?? 0) > 0
                  ? { subtitles: emb.subtitles ? tracks : [] }
                  : {}),
                ...(chapters === undefined ? {} : { chapters }),
                ...(emb.tags
                  ? {
                      tags: {
                        catalog: offer.catalog,
                        ...(offer.description === undefined
                          ? {}
                          : { description: offer.description }),
                        link: offer.link,
                        ...(item === undefined ? {} : { item }),
                        ...(place === undefined ? {} : { place }),
                      },
                    }
                  : {}),
                ...(emb.cover
                  ? {
                      cover: {
                        ...(thumb === undefined ? {} : { path: thumb }),
                        ...(emb.square ? { square: true as const } : {}),
                      },
                    }
                  : {}),
              },
            }),
      ...(sponsorBlock === undefined || (w.rework !== undefined && rec?.cut?.section !== undefined)
        ? {}
        : { sponsorBlock }),
      ...(w.plan.section === undefined || w.rework !== undefined
        ? {}
        : { section: w.plan.section }),
    };
  };

  // What an entry's result owes its lists, for Library (`ListsOf`).
  const listsOfPlan = (id: string, plan: Plan) =>
    Effect.gen(function* () {
      const levels = yield* lists.originOf(id);
      if (levels.length === 0) return {};
      const under = plan.under;
      // The nearest list's, whose fields the name reads (planner.ts, "Names
      // per level"), whether or not it fills a level.
      const walk = levels.at(-1)?.task;
      return {
        lists: {
          origin: levels.map((o) => o.list),
          ...(under === undefined ? {} : { under }),
          ...(walk === undefined ? {} : { walk }),
          ...(plan.playlist === undefined ? {} : { playlist: plan.playlist }),
        },
      };
    });

  // Where a list task's own files go (Library's `ListTarget`): under the
  // folder choice and library type its work folder fixed, else its plan's.
  const listTarget = (t: TaskFacts, w: Work): ListTarget | undefined => {
    const lf = w.plan.listFiles;
    return lf === undefined
      ? undefined
      : {
          list: lf.list,
          link: w.offer.link,
          libraryType: t.wf_type ?? w.plan.libraryType.value,
          folder: t.wf_folder ?? w.plan.folder.value,
          under: lf.under,
        };
  };
  // A work folder whose volume isn't mounted holds its step, never read or
  // written at the point it was last mounted at; the same when its
  // drive doesn't answer.  On a drive that is there it is made, should a
  // quiet drive have kept it from being made.  Made only while it is still
  // the task's, under the lock sweeps take, so one its task just let go of
  // is never made again.  Where it is, as a step's `work`.  One with less than
  // `need` bytes free holds its step too.
  const workFolderGate = (w: WorkFolder, need = 0) =>
    Effect.gen(function* () {
      const at = yield* workAt(w);
      if (at._tag === "offline") return { _tag: "hold", hold: at.hold } as const;
      const s = yield* env.folderState(at.path, yield* now, need);
      if (s._tag === "hold") return { _tag: "hold", hold: s.hold } as const;
      // One a version that took such a folder left: its files would be lost.
      if (s._tag === "failed" && s.state === "not_shared")
        return {
          _tag: "hold",
          hold: folderOffline(path.dirname(at.path), yield* now),
        } as const;
      const made = yield* workFolders.withPermits(1)(
        Effect.gen(function* () {
          const owner = yield* sql<{ task: string | null }>`
            SELECT task FROM tasks_work_folders WHERE volume = ${w.volume} AND path = ${w.path}`;
          if (owner[0]?.task == null) return true;
          return yield* orOffline(Effect.as(files.mkdir(at.path), true), false);
        }),
      );
      if (made) return { _tag: "go", work: at.path } as const;
      return { _tag: "hold", hold: folderOffline(path.dirname(at.path), yield* now) } as const;
    });
  // A list task's `begin` for its own files (Library's `beginList`), at
  // its first own step: the folder the list keeps placed, and a work folder
  // made where the folder choice is now.  A hold is that step's, which its files wait
  // out or end as notices on, as any extra's (`settleExtras`); a failure
  // ends them all as notices.
  const listGate = (t: TaskFacts, w: Work, need: number) =>
    Effect.gen(function* () {
      const wf = yield* workFolderOf(t.id);
      if (wf !== undefined) return yield* workFolderGate(wf, need);
      const target = listTarget(t, w);
      if (target === undefined) return { _tag: "ended" } as const;
      const begun = yield* library.beginList(target, yield* now);
      if (begun._tag === "hold") return { _tag: "hold", hold: begun.hold } as const;
      const g =
        begun._tag === "failed"
          ? begun
          : yield* newWorkFolder(t.id, begun.where, target.folder, target.libraryType);
      if (g._tag === "failed") {
        yield* notMadeOutputs(
          t,
          w,
          w.outputs.filter((x) => x.state !== "delivered" && x.state !== "not_made"),
          g.failure,
        );
        yield* advanceU(t.id);
        return { _tag: "ended" } as const;
      }
      return g;
    });

  // `begin` before each step that makes the main output, so a resumed pass
  // or delivery is gated again; its own result, delivered before a crash
  // cut the task short, ends the task as it would have.  The folder and the
  // library type are fixed here, recorded with the work folder, and kept
  // while its files carry, across a restart too.  A result had by another
  // task gets the extras it lacks beside its files; a task had by its own
  // result goes on with the extras it hadn't delivered.
  // The choices an action's add set, without the folder and library type the
  // core wrote beside its source, nor a `none`, which sets nothing.
  const setOf = (w: Work) => {
    const { folder, libraryType, ...all } = parse<Obj>(w.a.choices) ?? {};
    const set = Object.fromEntries(Object.entries(all).filter(([k, v]) => !isNone(k, v)));
    return {
      ...set,
      ...(folder === undefined || folder === path.dirname(w.source?.path ?? "") ? {} : { folder }),
      ...(libraryType === undefined || libraryType === w.plan.libraryType.value
        ? {}
        : { libraryType }),
    };
  };
  // The copy a task's plan makes of its `source` (planner.ts, `CopyFile`),
  // and the one a copy of that source recorded without it, as 1.1.0 did:
  // the choices its add set over the layers as they are now, but in the type
  // its file is, where those would give another.  So a copy whose layers
  // changed since may count as this one, which ends with a notice that offers
  // Download again.  Why: counted as another, every copy made before would be
  // made a second time without a word.
  const copyMadeOf = (t: TaskFacts, w: Work, source: ActionSource) =>
    Effect.gen(function* () {
      const src = yield* library.recordOf(source.result);
      const { section, segments = [] } = src?.record.cut ?? {};
      const asItIs = {
        ...(w.plan.made === "audio" ? {} : { picture: src?.codec }),
        sound: src?.soundCodec,
        section,
        segments,
      };
      const fileOf = (plan: Plan) => {
        const file = copyFileOf(plan, w.offer);
        return file === undefined ? undefined : { ...file, source: asItIs };
      };
      const made = fileOf(w.plan);
      return {
        ...(made === undefined ? {} : { made }),
        before: (set: Obj, container: string | undefined) =>
          Effect.gen(function* () {
            const s = yield* settings.layers(profileOf(t, w.a), t.pin);
            const under = (type: Obj) =>
              fileOf(
                resolve(
                  {
                    ...(s.profile === undefined ? {} : { profile: s.profile }),
                    ...(s.defaults === undefined ? {} : { defaults: s.defaults }),
                    types: s.types,
                    add: {
                      ...(src === undefined ? {} : { libraryType: src.libraryType }),
                      ...set,
                      ...type,
                    },
                  },
                  w.offer,
                  knownOf(t, w.a),
                ),
              );
            const asked = under({});
            return container === undefined || asked?.container === container
              ? asked
              : under({
                  [w.plan.made === "audio" ? "container.audio" : "container.video"]: container,
                });
          }),
      };
    });
  const gate = (t: TaskFacts, w: Work, need: number, delivers: boolean) =>
    Effect.gen(function* () {
      const wf = yield* workFolderOf(t.id);
      const libraryType = wf?.library_type ?? w.plan.libraryType.value;
      const fixed = wf?.folder ?? w.plan.folder.value;
      const duplicates = w.plan.choices["duplicates"]?.value as Duplicates | undefined;
      const kind = kindOf(w.plan);
      const copy = w.source === undefined ? undefined : yield* copyMadeOf(t, w, w.source);
      const begun = yield* library.begin(
        {
          task: t.id,
          epoch: t.epoch,
          ownFrom: t.own_from,
          item: { site: t.item_site ?? "", id: t.item_id ?? "", link: w.offer.link },
          catalog: w.offer.catalog,
          kind,
          parts: w.plan.parts ?? [],
          libraryType,
          folder: fixed,
          need,
          ...(duplicates === undefined ? {} : { duplicates }),
          name: w.plan.name,
          work: wf === undefined ? workPathOf(fixed, t.id) : yield* workPathNow(wf),
          ...(w.plan.section === undefined ? {} : { partCopy: true }),
          ...(w.source === undefined || copy === undefined
            ? {}
            : {
                from: {
                  results: [w.source.result],
                  set: setOf(w),
                  ...(copy.made === undefined ? {} : { made: copy.made }),
                },
                madeBefore: copy.before,
              }),
          ...(w.plan.split === undefined ? {} : { split: true as const }),
          ...(w.plan.convert === undefined ? {} : { codec: w.plan.convert.to }),
          ...(yield* listsOfPlan(t.id, w.plan)),
          ...(delivers ? { delivers } : {}),
        },
        yield* now,
      );
      if (begun._tag === "hold") return { _tag: "hold", hold: begun.hold } as const;
      if (begun._tag === "failed") {
        yield* end(t.id, "failed", begun.failure);
        return { _tag: "ended" } as const;
      }
      // A list's entry decision records what its task passed `begin` for.
      yield* lists.noteParts(t.id, kind, w.plan.parts ?? []);
      if (begun._tag === "had") {
        const at = yield* now;
        // The extras the result lacks, made beside its files while they
        // are present; otherwise none, each a notice of an extra not made.
        const has = new Set(
          (yield* library.outputsOf(begun.result)).map((o) => outKey(o.output, o.part)),
        );
        const lacking = w.outputs.filter(
          (x) =>
            x.o.output !== "media" &&
            !has.has(outKey(x.o.output, x.o.part)) &&
            x.state !== "delivered" &&
            x.state !== "not_made",
        );
        const making = lacking.length > 0 && begun.present;
        // What `begin` read is as fixed as when it starts a fetch: the
        // result it had is the task's media, and so is each extra it has.
        const recordHad = Effect.gen(function* () {
          yield* recordStarted(t.id, "begin", w.plan);
          yield* sql`
            INSERT OR IGNORE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
            VALUES (${t.id}, ${t.epoch}, 'media', '', 1, 'delivered', ${begun.result}, ${at})`;
          // A subtitles-only task's media is its tracks: those the result
          // records are delivered, and one it was made without stays not made.
          const own = w.outputs.filter((x) => x.o.output === "media");
          const tracks = new Set(
            own.length === 0
              ? []
              : (yield* library.filesOf(begun.result)).map((f) => outKey(f.output, f.part)),
          );
          for (const x of own) {
            const made = tracks.has(outKey(x.o.output, x.o.part));
            yield* sql`
              INSERT OR IGNORE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
              VALUES (${t.id}, ${t.epoch}, 'media', ${x.o.part ?? ""}, 1,
                ${made ? "delivered" : "not_made"}, ${made ? begun.result : null}, ${at})`;
          }
          for (const x of w.outputs)
            if (x.o.output !== "media" && has.has(outKey(x.o.output, x.o.part)))
              yield* sql`
                INSERT OR IGNORE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
                VALUES (${t.id}, ${t.epoch}, ${x.o.output}, ${x.o.part ?? ""}, 0, 'delivered',
                  ${begun.result}, ${at})`;
        });
        // Every hold comes before the gate writes what `begin` read: a step
        // whose media is recorded delivered is not gated again when its
        // hold lifts, which would leave the extras unmade.
        let unmade: Obj | undefined = making ? undefined : { code: "had" };
        if (making) {
          // A work folder beside the result's files, which the extras go to,
          // so their delivery is a rename on one drive: a carried one on
          // another volume goes, with what its steps wrote, which the main
          // output doesn't need now.  Made before any notice, so the hold
          // of a drive that doesn't answer repeats none.
          const media = (yield* library.filesOf(begun.result)).find((f) => f.output === "media");
          const dir = media === undefined ? yield* env.follow(fixed) : path.dirname(media.path);
          const v = yield* env.folderState(dir, at);
          // A folder that isn't ready holds the step, or leaves its extras
          // unmade where it can't be used: they go beside the result's files,
          // so no other folder would do.  It never takes a work folder on no
          // volume.
          if (v._tag === "hold") return { _tag: "hold", hold: v.hold } as const;
          if (v._tag === "failed") unmade = folderFailure(v, dir);
          else {
            const elsewhere = wf !== undefined && wf.volume !== v.volume;
            if (elsewhere) {
              yield* stopAll(t.id, t.epoch);
              yield* dropWorkFolder(t.id);
            }
            if (wf === undefined || elsewhere) {
              const made = yield* newWorkFolder(t.id, dir, dir, libraryType);
              if (made._tag === "failed") unmade = made.failure;
              else if (made._tag === "hold") {
                // Kept, it would tie the task to this result's folder, though
                // by the next gate the task may download a file of its own.
                yield* dropWorkFolder(t.id);
                if (!elsewhere) return made;
                // What the steps started with goes with the folder it was for
                // ("Started values", above).  This very step was withdrawn
                // above, and its hold with it: it is readied again, and held
                // by its next gate.
                yield* writeStarted(t.id, t.epoch, undefined);
                yield* advanceU(t.id);
                return { _tag: "ended" } as const;
              }
            } else {
              const held = yield* workFolderGate(wf);
              if (held._tag === "hold") return held;
            }
          }
        }
        // In one write: with the media delivered and an extra neither made nor
        // given up, no step would ever go on.
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* recordHad;
            if (!begun.own) yield* notice(t.id, t.epoch, "duplicate", { kind });
            if (unmade !== undefined) yield* notMadeOutputs(t, w, lacking, unmade);
            else {
              // An extra the result records whose file isn't found any more is
              // made again with a notice (ARCHITECTURE.md, Tasks, "A restart").
              const recorded = new Set(
                (yield* library.filesOf(begun.result)).map((f) => outKey(f.output, f.part)),
              );
              const missing = new Set(
                lacking
                  .filter((x) => recorded.has(outKey(x.o.output, x.o.part)))
                  .map((x) => x.o.output),
              );
              for (const output of missing)
                yield* notice(t.id, t.epoch, "output_missing", { output });
            }
          }),
        );
        // The media is delivered now, though a question may keep the task
        // from ending, which would have told a watch.
        yield* hub.publish({ type: "task", key: t.id });
        yield* advanceU(t.id);
        return { _tag: "ended" } as const;
      }
      if (begun.notFound !== undefined)
        yield* noticeOnce(t.id, t.epoch, "result_not_found", { kind });
      // Its work folder (`workPathOf`).
      let folder: string;
      if (wf !== undefined) {
        const g = yield* workFolderGate(wf);
        if (g._tag === "hold") return g;
        folder = g.work;
      } else {
        const made = yield* newWorkFolder(t.id, begun.where, begun.folder, libraryType);
        if (made._tag === "hold") return made;
        if (made._tag === "failed") {
          yield* end(t.id, "failed", made.failure);
          return { _tag: "ended" } as const;
        }
        folder = made.work;
      }
      yield* recordStarted(t.id, "begin", w.plan);
      return { _tag: "go", work: folder } as const;
    });

  // A rework's gate: its work folder beside the result's file, on a volume
  // that is mounted, or the folder's hold.
  const reworkGate = (t: TaskFacts, r: ReworkWork, need: number) =>
    Effect.gen(function* () {
      const dir = path.dirname(r.path);
      const state = yield* env.folderState(dir, yield* now);
      if (state._tag === "hold") return { _tag: "hold", hold: state.hold } as const;
      if (state._tag === "failed") {
        yield* end(t.id, "failed", folderFailure(state, dir));
        return { _tag: "ended" } as const;
      }
      const wf = yield* workFolderOf(t.id);
      if (wf !== undefined) return yield* workFolderGate(wf, need);
      const made = yield* newWorkFolder(t.id, dir, dir, t.wf_type ?? t.library_type ?? "general");
      if (made._tag !== "failed") return made;
      yield* end(t.id, "failed", made.failure);
      return { _tag: "ended" } as const;
    });

  // The file an action reads, checked now (Library's `check` runs first):
  // where it is, or why the action can't go on: the result is gone or its
  // file isn't found, which fails the task with Find it and Download again,
  // or its drive isn't mounted, which holds it on the folder.
  const sourceNow = (id: string) =>
    Effect.gen(function* () {
      const main = yield* library.mainFile(id);
      if (main === undefined || main.state === "deleted" || main.state === "none")
        return { _tag: "gone" } as const;
      if (main.state === "not_found") return { _tag: "gone" } as const;
      if (main.state === "offline")
        return {
          _tag: "hold",
          hold: folderOffline(path.dirname(main.path), yield* now),
        } as const;
      if (main.split) return { _tag: "split" } as const;
      return { _tag: "present", path: main.path } as const;
    });
  // An action's task whose source isn't there fails at once, with Find it on
  // the result and Download again, an add of the item's own link.
  const notFound = (
    t: { readonly id: string; readonly item_site: string | null; readonly item_id: string | null },
    id: string,
  ) =>
    Effect.gen(function* () {
      const known =
        t.item_site === null || t.item_id === null
          ? undefined
          : yield* library.known({ site: t.item_site, id: t.item_id });
      yield* end(t.id, "failed", {
        code: "source_not_found",
        params: { result: id, link: known?.link ?? "" },
      });
    });

  // An action's probe reads no site: the result's file is checked, and the
  // offer is made from what Library records of the result (`offerOfResult`),
  // the file's place and parts kept in the fetch data for the plan and the
  // pass (`sourceOf`).
  const actionProbe = (t: TaskRow, id: string): Effect.Effect<Offered> =>
    Effect.gen(function* () {
      const source = yield* sourceNow(id);
      const rec = yield* library.resultRecord(id);
      const held = yield* library.recordOf(id);
      if (rec === undefined || held === undefined || source._tag === "gone") {
        yield* notFound(t, id);
        return { _tag: "ended" } as const;
      }
      if (source._tag === "hold") return { _tag: "hold", hold: source.hold } as const;
      if (source._tag === "split") {
        yield* end(t.id, "failed", { code: "result_split", params: {} });
        return { _tag: "ended" } as const;
      }
      // A remake runs only on the file Arroxy delivered: one the user changed
      // since, or its result removed, fails it where a copy would go on.
      const target = remakes(t) ? parse<ReworkOf>(t.rework) : undefined;
      if (target !== undefined) {
        const v = yield* library.reworkable(id, undefined);
        if (v._tag === "ready" || v._tag === "offline") {
          // What the file holds now is what the remake is made from.
          const { codec: _codec, soundCodec: _sound, ...kept } = target;
          yield* sql`UPDATE tasks_tasks SET rework = ${JSON.stringify({
            ...kept,
            parts: v.parts,
            record: v.record,
            kind: v.kind,
            hash: v.hash,
            ...(v.codec === undefined ? {} : { codec: v.codec }),
            ...(v.soundCodec === undefined ? {} : { soundCodec: v.soundCodec }),
          })} WHERE id = ${t.id}`;
        }
        if (v._tag === "refused") {
          if (v.why === "changed")
            yield* end(t.id, "failed", { code: "source_changed", params: { result: id } });
          else if (v.why === "split")
            yield* end(t.id, "failed", { code: "result_split", params: {} });
          else yield* notFound(t, id);
          return { _tag: "ended" } as const;
        }
      }
      const offer = yield* resultOffer(rec, held.parts, path.extname(source.path).slice(1));
      const stem = path.basename(source.path, path.extname(source.path));
      const own = held.record.own;
      const data = {
        source: {
          result: id,
          path: source.path,
          parts: held.parts,
          stem,
          ...(own === undefined ? {} : { own: { ...own } }),
        },
      };
      yield* sql.withTransaction(
        storeProbed(
          t,
          rec.item,
          offer,
          {
            downloader: "local",
            version: "1",
            route: "local",
            identity: "anonymous",
            who: "local",
            link: offer.link,
            data,
          },
          false,
        ),
      );
      yield* hub.publish({ type: "task", key: t.id });
      yield* advanceU(t.id);
      return { _tag: "ended" } as const;
    }).pipe(Effect.orDie);

  // ---- Looks: a step's work folder looked at away from the offer.
  //
  // The Dispatcher offers one step at a time and waits for each offer, so
  // an offer never looks at a work folder (ARCHITECTURE.md, Waits): it begins a
  // look and answers `wait`.  The look runs the offer again under the
  // task's lock, up to the work folder, which it looks at
  // (`workFolderFor`) once FFmpeg isn't known to be refused, which may start
  // it, and answers through the offer's `reply`, as the
  // offer would have: a hold it meets, its end, or the folder it can use,
  // which the step's next offer is given (`Found`) and takes while the
  // task's revision is as it was, so an edit meanwhile looks again; a new
  // epoch's step is another step.
  type Found = { readonly work: string; readonly revision: number };
  type Looked = { readonly _tag: "looked"; readonly found: Found };
  // When a person last asked for a task: its add, or what they pressed since.
  const askedAt = (t: TaskFacts) =>
    Effect.map(addRow(t.add_key), (a) =>
      Math.max(a?.added ?? 0, a?.want_at ?? 0, t.want_at ?? 0, t.try_at ?? 0),
    );
  const lookAt = (step: StepRef, reply: Reply): Effect.Effect<Offered> =>
    Effect.gen(function* () {
      looksOn.set(step.task, (looksOn.get(step.task) ?? 0) + 1);
      const look = locked(step.task)(
        offerIn<Looked>(step, (t, w, isMain) =>
          Effect.gen(function* () {
            // A pass that can't run fails the download before its bytes come:
            // a list would fetch every video whole for nothing.
            const refused =
              isMain && step.kind === "fetch" && w.needsPass
                ? yield* media().refused(yield* askedAt(t))
                : undefined;
            if (refused !== undefined) {
              yield* end(t.id, "failed", refused);
              return { _tag: "ended" } as const;
            }
            const g = yield* workFolderFor(t, w, step, isMain);
            return g._tag === "go"
              ? ({
                  _tag: "looked",
                  found: { work: g.work, revision: t.revision },
                } satisfies Looked)
              : g;
          }),
        ),
      );
      yield* forkFree(
        look.pipe(
          // A defect failed the task, which withdrew its steps.
          failOnDefect(step.task),
          Effect.flatMap((r) =>
            reply(
              r === undefined
                ? { _tag: "ended" }
                : r._tag === "looked"
                  ? { _tag: "again", found: r.found }
                  : // A look's own offer never answers `wait`.
                    r._tag === "wait"
                    ? { _tag: "again", found: undefined }
                    : r,
            ),
          ),
          // Answered first, so the step's next offer finds its task's lock
          // free.
          Effect.ensuring(
            Effect.suspend(() => {
              const n = (looksOn.get(step.task) ?? 0) - 1;
              if (n > 0) {
                looksOn.set(step.task, n);
                return Effect.void;
              }
              looksOn.delete(step.task);
              return busy.delete(step.task) ? dispatcher().wake(lockKey(step.task)) : Effect.void;
            }),
          ),
        ),
      );
      return { _tag: "wait" } as const;
    });

  // The work folder for the extras of a video the task found already had, when
  // it has none: every extra was there or given up when the video was found,
  // and an answer or an edit turned one on since.  An extra the result has by
  // now is delivered; the rest are made beside its file while that is
  // present, else each is a notice of an extra not made.
  const extrasOfHad = (t: TaskFacts, w: Work, step: StepRef) =>
    Effect.gen(function* () {
      const result = w.mediaResult;
      if (result === undefined) return { _tag: "ended" } as const;
      const open = w.outputs.filter(
        (x) => x.o.output !== "media" && x.state !== "delivered" && x.state !== "not_made",
      );
      const has = new Set((yield* library.outputsOf(result)).map((o) => outKey(o.output, o.part)));
      const there = open.filter((x) => has.has(outKey(x.o.output, x.o.part)));
      if (there.length > 0) {
        const at = yield* now;
        for (const x of there)
          yield* sql`
            INSERT OR REPLACE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
            VALUES (${t.id}, ${t.epoch}, ${x.o.output}, ${x.o.part ?? ""}, 0, 'delivered', ${result}, ${at})`;
        // This step may make another extra too: withdrawn, it is readied
        // again below and comes back here for that one.
        yield* dispatcher().withdraw(step);
      } else {
        const main = yield* library.mainFile(result);
        let reason: Obj = { code: "had" };
        if (main?.state === "present") {
          const dir = path.dirname(main.path);
          const v = yield* env.folderState(dir, yield* now);
          if (v._tag === "hold") return { _tag: "hold", hold: v.hold } as const;
          const made =
            v._tag === "failed"
              ? ({ _tag: "failed", failure: folderFailure(v, dir) } as const)
              : yield* newWorkFolder(t.id, dir, dir, w.plan.libraryType.value);
          if (made._tag !== "failed") return made;
          reason = made.failure;
        }
        yield* sql.withTransaction(notMadeOutputs(t, w, open, reason));
      }
      yield* hub.publish({ type: "task", key: t.id });
      yield* advanceU(t.id);
      return { _tag: "ended" } as const;
    });

  // Removes what an earlier pass or split of the task left, which would take
  // the room its next one, which asks this, is offered for: the files it made
  // that no end recorded, so never a fetched one of such a name.
  const dropUnfinished = (id: string) =>
    Effect.gen(function* () {
      const wf = yield* workFolderOf(id);
      if (wf === undefined) return;
      const at = yield* workAt(wf, false);
      if (at._tag === "offline") return;
      const kept = new Set(
        (yield* sql<{ path: string }>`SELECT path FROM tasks_files WHERE task = ${id}`).map(
          (r) => r.path,
        ),
      );
      for (const f of yield* files.entries(at.path))
        if (f.file && madeByPass(f.name) && !kept.has(f.name))
          yield* files.remove(path.join(at.path, f.name));
    }).pipe(Effect.ignore);

  // The work folder a step writes in: `begin`'s for a step that makes the
  // main output, the one it made for an extra's step (or `extrasOfHad`'s), a
  // rework's beside its file, and a list's in its folder choice, once the
  // folder it keeps for its own files is placed; or the hold that keeps the
  // step from it, or its end.  It looks at the drive, so it runs in a look
  // (`lookAt`), never in the Dispatcher's offer.
  const workFolderFor = (t: TaskFacts, w: Work, step: StepRef, isMain: boolean) =>
    Effect.gen(function* () {
      // More than its files say, where its last run found the drive full.
      const more = media().roomFor(step);
      if (w.list) return yield* listGate(t, w, more);
      if (step.kind === "pass" || step.kind === "split") yield* dropUnfinished(t.id);
      if (w.rework !== undefined) return yield* reworkGate(t, w.rework, more);
      if (
        isMain ||
        step.kind === "pass" ||
        step.kind === "split" ||
        (step.kind === "deliver" && !w.mediaDelivered)
      ) {
        // Room for what the step at hand writes: the fetch its files and
        // the pass's copy of them, the pass its output, the split a copy
        // of the pass's file, the delivery nothing (a rename on the same
        // drive), nor the look-up of a file's link: a new one must be known to
        // be the download's before a full drive offers another folder, which
        // would forget it.
        const sizeOf = (id: string) => {
          const f = w.offer.formats.find((x) => x.id === id);
          return bytesOf(f) ?? 0;
        };
        const onDisk = yield* passRoom(w.inputs);
        // A part fetches only the pieces that cover it: the planner's size
        // for it, not its formats' whole sizes.
        const range = w.main?.step === "fetch" ? w.main.range : undefined;
        const fetching =
          range === undefined
            ? w.remaining.reduce((sum, p) => sum + sizeOf(p.format), 0)
            : planSize(w.offer, w.remaining, [], range).bytes;
        // A person's own file goes on from what is here of it, or takes its place.
        const here = isMain && ownFile(t) ? ((yield* keptBytes(t.id)) ?? 0) : 0;
        const need =
          step.kind === "probe"
            ? 0
            : isMain
              ? Math.max(0, fetching - here) + (w.needsPass ? onDisk + fetching : 0)
              : step.kind === "pass"
                ? onDisk
                : step.kind === "split" && w.pass !== undefined
                  ? yield* passRoom([w.pass])
                  : 0;
        return yield* gate(t, w, Math.max(need, more), step.kind === "deliver");
      }
      const wf = yield* workFolderOf(t.id);
      if (wf !== undefined) return yield* workFolderGate(wf, more);
      if (!w.mediaDelivered) return { _tag: "ended" } as const;
      return yield* extrasOfHad(t, w, step);
    });

  // ---- What the Dispatcher offers: passed to the module that runs it.
  // An offer runs under its task's lock, and answers `wait` while a look
  // holds or waits for it (`lockedUnlessLooked`), so it never waits on a
  // look.
  // `found`: what its step's look found (`lookAt`), if anything; `reply`:
  // where that look answers.
  // The folder a look found holds across a hold that lifts within
  // `FOUND_FOR`, as the site's spacing does, so a step spaced out goes to
  // its site at its turn instead of spending it on another look while a
  // step that needs none takes it; a longer hold may outlast the drive's
  // state, so the step looks again (ARCHITECTURE.md, Waits, "An offer never
  // waits on a step's look").
  const offer = (step: StepRef, found: unknown, reply: Reply): Effect.Effect<Offered> => {
    // The Dispatcher gives an offer only what this module's look found.
    const f = found as Found | undefined;
    return lockedUnlessLooked(step.task, { _tag: "wait", key: lockKey(step.task) } as const)(
      offerIn<never>(step, (t) =>
        f !== undefined && f.revision === t.revision
          ? Effect.succeed({ _tag: "go", work: f.work } as const)
          : lookAt(step, reply),
      ),
    );
  };
  // Whether a hold lifts within `FOUND_FOR`: the step keeps the folder it
  // went to its site with across it (`offerIn`), and a main step its empty
  // work folder, its claim and the values it started with, which a longer
  // hold, or a pause, settles (`settleEmpty`).
  // What `offer` does under the lock, which a look does too (`lookAt`):
  // its reading of the task, with `folder` for its step's work folder,
  // whose answer other than `go` it answers.
  const offerIn = <X extends Looked>(
    step: StepRef,
    folder: (
      t: TaskFacts,
      w: Work,
      isMain: boolean,
    ) => Effect.Effect<{ readonly _tag: "go"; readonly work: string } | Offered | X, unknown>,
  ): Effect.Effect<Offered | X> =>
    Effect.gen(function* () {
      const t = yield* current(step);
      if (t === undefined) return { _tag: "ended" } as const;
      const a = yield* addRow(t.add_key);
      if (a === undefined) return { _tag: "ended" } as const;
      // Paused or cancelled since it was readied: `advance` has withdrawn
      // it, or will; but a cancelled task's move a crash cut short finishes.
      // A walk's probe runs in the lane its walk readied it in.  Until the
      // task's first probe ends, which writes the list's offer and starts
      // its walk's own handling (`onListOffer`), that probe goes to Sites
      // as its own.
      const walking = walkProbe(t, step) && !firstProbe(t, step);
      const lane = walkProbe(t, step)
        ? (dispatcher().laneOf(step) ?? (yield* walkReadied(t, a, step)).lane)
        : yield* laneOf(t, a, nameOf(step));
      if (
        t.want === "cancelled"
          ? step.kind !== "deliver" || !finishingMove(t)
          : pausedOf(t, a, yield* queueRow, lane, yield* walkRestOf(t, a, step)) !== undefined &&
            !(walkProbe(t, step) && (yield* lists.answeredProbe(step)))
      )
        return { _tag: "ended" } as const;
      // Start now and the question lane run past the slots and the request
      // cap (ARCHITECTURE.md, Waits, "Start now jumps the queue").
      const extra = lane === "turn" ? 0 : START_NOW_EXTRA;
      const tryAt = t.try_at ?? undefined;
      if (step.kind === "probe") {
        const acting = resultOf(t);
        if (acting !== undefined) return yield* actionProbe(t, acting);
        if (step.on === undefined && listOffer(t) !== undefined && t.fetch_data === null)
          return yield* probeListAgain(t, step, extra, tryAt);
        if (walking) return yield* lists.offer(step, extra, tryAt);
        if (probed(t)) {
          if (!asksLink(t)) return { _tag: "ended" } as const;
          const hold = yield* linkHold(t, tryAt);
          if (hold !== undefined) return { _tag: "hold", hold } as const;
          const w = yield* workOf(t);
          if (w === undefined) return { _tag: "ended" } as const;
          const g = yield* folder(t, w, true);
          if (g._tag !== "go") return g;
          const r = yield* lookLinkUp(t, step, g.work, w, extra, tryAt);
          if (r._tag === "started") yield* hub.publish({ type: "task", key: t.id });
          return r;
        }
        const c = yield* walkContext(t.id);
        const r = sites().rules.recognize(inputUrl(t));
        const walk =
          c === undefined || r._tag !== "link"
            ? undefined
            : yield* lists.firstWalk(step, c, r.names);
        // A walk that follows an answered one, as a Retry's, reads its
        // choices fixed from its start (`fixTabs`).
        if (walk !== undefined && (yield* lists.walkAnswered(t.id))) {
          yield* fixTabs(t.id);
          yield* fixScreen(t.id, c!);
        }
        // A fetch's fresh probe within the epoch (a making step started,
        // its offer dropped) asks for the item the task found, at its own
        // link, which `begin` recorded: no share link is followed again.
        const found =
          t.started !== null && t.item_site !== null && t.item_id !== null
            ? { site: t.item_site, id: t.item_id }
            : undefined;
        const own = found === undefined ? undefined : (yield* library.known(found))?.link;
        const item = own === undefined ? yield* lists.itemOfTask(t.id) : found;
        const begun = yield* sites().probe(
          step,
          {
            link: linkStateOf(t).link ?? own ?? inputUrl(t),
            ...(walk === undefined ? {} : { walk }),
            ...(item === undefined ? {} : { item }),
            ...((yield* lists.parentOf(t.id)) === undefined ? {} : { fromList: true }),
            // Only while a person waits on it: answered or downloaded, a
            // look-up's task is paced as any other.
            ...(t.covered === null && (yield* lookingUp(t.id)) ? { lookUp: true } : {}),
            // A watch look-up's probe plays a live stream; any other fails it,
            // as does one a Download covers while it waits to be probed.  A
            // probe already watching when the Download came may still find
            // it live: the engines never fetch a live offer's data.
            ...(parse<Obj>(a.facts)?.["holder"] === "watch" && t.covered === null
              ? { watching: true }
              : {}),
          },
          onProbeEnd(step),
          extra,
          tryAt,
        );
        // A start that lifts a hold is told as the hold goes (`held`); one
        // that met none is told here, or its record reads as in line still.
        if (begun._tag === "started" && dispatcher().lastHold(step) === undefined)
          yield* hub.publish({ type: "task", key: t.id });
        return begun;
      }
      const w = yield* workOf(t);
      if (w === undefined || !(yield* nextSteps(t, w)).includes(nameOf(step)))
        return { _tag: "ended" } as const;
      const fetchData = parse<FetchData>(t.fetch_data);
      if (fetchData === undefined || t.item_site === null || t.item_id === null)
        return { _tag: "ended" } as const;
      // What the item can't make fails its task; a list's own parts are
      // its task's for the item alone.
      const cannot: Failed | undefined =
        w.rework !== undefined || w.list
          ? undefined
          : w.plan.filteredOut !== undefined
            ? { code: "filtered_out", params: w.plan.filteredOut }
            : w.plan.wrongKind !== undefined
              ? { code: "wrong_kind", params: wrongKindParams(w.plan.wrongKind) }
              : w.plan.subtitlesMissing !== undefined
                ? { code: "subtitles_missing", params: w.plan.subtitlesMissing }
                : w.plan.tracksGone !== undefined
                  ? { code: "subtitle_tracks_gone", params: w.plan.tracksGone }
                  : w.plan.sectionPastEnd !== undefined
                    ? { code: "section_past_end", params: w.plan.sectionPastEnd }
                    : w.plan.sectionNoPart !== undefined
                      ? { code: "section_no_part", params: w.plan.sectionNoPart }
                      : undefined;
      if (cannot !== undefined) {
        yield* end(t.id, "failed", cannot);
        return { _tag: "ended" } as const;
      }
      // What the file holds now no longer lets the remake the add was sorted
      // as be made whole: the file changed since.
      if (
        step.kind === "pass" &&
        w.remake !== undefined &&
        (w.remake.notBuilt !== undefined || !w.remake.repackable)
      ) {
        yield* end(t.id, "failed", {
          code: "source_changed",
          params: { result: w.rework!.result },
        });
        return { _tag: "ended" } as const;
      }
      const isMain = w.main?.step === step.kind;
      const file = isMain && step.kind === "fetch" && ownFile(t);
      const waits = file ? yield* linkHold(t, tryAt) : undefined;
      if (waits !== undefined) return { _tag: "hold", hold: waits } as const;
      // Before its first byte, whichever way it was added: the file may be one
      // a download that waits for a new link holds part of.
      const continued = file ? yield* continuedBy(t) : undefined;
      if (continued !== undefined) {
        yield* forkFree(continueInto(t.id, continued.id).pipe(failOnDefect(t.id)));
        return { _tag: "ended" } as const;
      }

      // Its work folder, looked at away from the offer (`lookAt`).
      const g = yield* folder(t, w, isMain);
      if (g._tag !== "go") return g;
      const work = g.work;

      if (step.kind === "fetch" || step.kind === "subtitles" || step.kind === "thumbnail") {
        const planned = isMain ? w.main : w.extraOf(step.kind)?.step;
        if (planned === undefined || planned.step === "segments") return { _tag: "ended" } as const;
        // A list's own steps fix none of the choices its entries read.
        if (!w.list) yield* recordStarted(t.id, step.kind, w.plan);
        // What its picks already complete weigh, noted before the download
        // runs, whether or not anyone reads the queue meanwhile.
        if (isMain && !w.list) {
          yield* weigh(t);
          // The downloader's total for its last run counted the picks that
          // run fetched: once a run fetches others, it is no longer the
          // total, and the figure waits for this run's first line.
          const run = JSON.stringify(w.remaining);
          if (fetchRuns.get(t.id) !== run) {
            fetchRuns.set(t.id, run);
            sites().forgetRun(step);
          }
          if (w.fetchKept !== undefined) keptDone.set(t.id, w.fetchKept.done);
        }
        const picks: ReadonlyArray<FetchPick | ThumbnailPick> =
          planned.step === "thumbnail"
            ? [{ thumbnail: planned.thumbnail }]
            : isMain
              ? w.remaining
              : (w.extraOf(step.kind)?.left ?? []);
        const range = planned.step === "fetch" ? planned.range : undefined;
        const r = yield* sites().fetch(
          step,
          t.item_site,
          fetchData,
          picks,
          work,
          onFetchEnd(step),
          extra,
          tryAt,
          {
            ...(step.kind === "fetch" ? {} : { request: step.kind }),
            ...(range === undefined ? {} : { range }),
            ...(roleOf(w.plan, step.kind) === "main" ? {} : { role: "extra" as const }),
            ...(file
              ? {
                  own: {
                    kept: holdsFiles(t.id).pipe(Effect.orElseSucceed(() => true)),
                    fresh: linkStateOf(t).fresh !== undefined,
                    came: (begunAgain: boolean) =>
                      locked(t.id)(newBytes(step, begunAgain)).pipe(Effect.orDie),
                  },
                }
              : {}),
            speedLimit: speedLimitNow(t.id),
          },
        );
        if (r._tag === "started" && isMain) {
          yield* markStarted(t);
          // `begin` fixed the folder: the extras' own steps may run now.
          yield* advanceU(t.id);
        } else if (r._tag === "started") yield* hub.publish({ type: "task", key: t.id });
        if (r._tag !== "hold") return r;
        const at = yield* now;
        if (r.hold.until === undefined || r.hold.until - at > FOUND_FOR) {
          if (isMain) yield* settleEmpty(step);
          return r;
        }
        return { ...r, found: { work, revision: t.revision } satisfies Found };
      }

      if (step.kind === "segments") {
        const planned = w.extraOf("segments")?.step;
        if (planned === undefined || planned.step !== "segments") return { _tag: "ended" } as const;
        yield* recordStarted(t.id, "segments", w.plan);
        const r = yield* sites().segments(
          step,
          {
            site: t.item_site,
            id: t.item_id,
            ...(w.offer.duration === undefined ? {} : { duration: w.offer.duration }),
          },
          planned.categories,
          onSegmentsEnd(step),
          extra,
          tryAt,
        );
        if (r._tag === "started") yield* hub.publish({ type: "task", key: t.id });
        return r;
      }

      if (step.kind === "pass") {
        // Each embedded extra the pass goes without, which it never waits
        // for again this epoch: subtitles with Embed now, a cover with its
        // rework (`extraWaitsOut`).
        for (const e of embeddedOf(w)) {
          if (e.state === "done" || e.without || e.step.step === "segments") continue;
          yield* setStepEnd(t.id, t.epoch, `without:${e.step.step}`, "without");
          if (e.step.step === "subtitles")
            yield* noticeOnce(t.id, t.epoch, "subtitles_not_embedded", {});
          else if (!w.outputs.some((x) => x.o.output === "thumbnail")) {
            // A cover not made has its step's end; a pending one still has
            // the hold `nextSteps` let the pass go on: this offer holds the
            // task's lock and the Dispatcher offers one step at a time, so
            // nothing readied, withdrew or offered the cover's step since.
            const hold = dispatcher().lastHold(stepRef(t, "thumbnail"));
            const ended = parse<{ reason?: Obj }>(
              (yield* stepEnds(t.id, t.epoch)).get("thumbnail")?.data ?? null,
            )?.reason;
            const reason = ended ?? (hold === undefined ? undefined : reasonOf(hold));
            if (reason === undefined)
              return yield* Effect.die(
                `task ${t.id}: the pass goes without a cover that has no recorded reason`,
              );
            yield* notice(t.id, t.epoch, "extra_not_made", { output: "thumbnail", reason });
          }
        }
        // An action reads its source where it is now, checked again before
        // its pass starts: a file moved or lost since the probe is followed
        // or fails the task as at the probe.
        let reading = w;
        if (w.source !== undefined) {
          const s = yield* sourceNow(w.source.result);
          if (s._tag === "hold") return s;
          if (s._tag === "gone" || s._tag === "split") {
            if (s._tag === "gone") yield* notFound(t, w.source.result);
            else yield* end(t.id, "failed", { code: "result_split", params: {} });
            return { _tag: "ended" } as const;
          }
          reading = {
            ...w,
            inputs: w.inputs.map((f) => ({ ...f, path: s.path })),
          };
        }
        // A song's place in an album is its track number, as its name reads
        // it; its place in any other list says nothing of the song.
        const from = (yield* originLists(t.id)).at(-1);
        const input = passInputOf(
          reading,
          work,
          t.item_site === null || t.item_id === null
            ? undefined
            : { site: t.item_site, id: t.item_id },
          from?.kind === "album" ? from.numbers.place : undefined,
        );
        if (input === undefined) return { _tag: "ended" } as const;
        // An action's SponsorBlock that cuts or marks nothing, on a file whose
        // remake changes nothing else: its pass would only write the file
        // again, and trash the original for it.
        if (
          w.rework?.action === true &&
          w.remake?.changes === false &&
          input.sponsorBlock !== undefined &&
          sponsorBlockChangesNothing(input.sponsorBlock, reading.offer.duration)
        ) {
          yield* end(t.id, "failed", { code: "action_no_change", params: {} });
          return { _tag: "ended" } as const;
        }
        yield* recordStarted(t.id, "pass", w.plan);
        const room = yield* passRoom(input.files);
        passStarted.set(stepId(step), yield* now);
        const r = yield* media().pass(step, { ...input, room }, onPassEnd(step), tryAt);
        // An action's copy has no fetch step: its pass is what reads the
        // fetch's choices, such as the file type, once it runs.
        if (r._tag === "started" && w.source !== undefined && w.rework === undefined)
          yield* recordStarted(t.id, "fetch", w.plan);
        if (r._tag === "started") yield* markStarted(t);
        return r;
      }

      if (step.kind === "split") {
        const input = splitInputOf(w, work);
        if (input === undefined) return { _tag: "ended" } as const;
        const room = yield* passRoom([{ path: input.path }]);
        const r = yield* media().split(step, { ...input, room }, onSplitEnd(step), tryAt);
        if (r._tag === "started") yield* markStarted(t);
        return r;
      }

      if (step.kind === "output") {
        const maker = outputMakers[step.output as OutputKey];
        const mine = w.outputs.filter((x) => outputKeyOf(x.o) === step.output);
        if (!mine.some((x) => x.state === "ready")) return { _tag: "ended" } as const;
        // Every one not delivered yet, made ones again: one make names its
        // files by their place in it, and cores before 1.0.0 could record a
        // track's file as another's, which left a track ready for ever.
        const of = mine.filter((x) => x.state === "ready" || x.state === "made");
        // A subtitles-only task's own subtitle tracks are its media.
        const asMedia = of.some((x) => x.o.output === "media");
        // What the output reads, as its entry declares: the files a fetch
        // left (each subtitle track by the part the plan names), the
        // stretches the pass kept, and the offer.
        const got =
          maker.reads.fetched === undefined
            ? []
            : asMedia
              ? w.files
                  .filter((f) => f.step === "subtitles" && f.complete === 1)
                  .map((f) => ({
                    path: f.path,
                    parts: JSON.parse(f.parts) as ReadonlyArray<string>,
                  }))
              : (w.extraOf(maker.reads.fetched)?.files ?? []);
        const fetched =
          maker.reads.fetched === "subtitles"
            ? of.flatMap((x) => {
                const tr = w.plan.subtitles?.tracks.find((s) => s.part === x.o.part);
                const f = got.find((g) => g.parts.includes(x.o.part ?? ""));
                return tr === undefined || f === undefined
                  ? []
                  : [
                      {
                        path: f.path,
                        part: tr.part,
                        language: tr.language,
                        automatic: tr.automatic,
                      },
                    ];
              })
            : got.slice(0, 1).map((f) => ({ path: f.path }));
        // Subtitle files are cut by the stretches the pass kept, which the
        // picture's keyframes moved, never by the stretches asked.
        const kept = (w.passEnd?.cut as { readonly kept?: ReadonlyArray<KeptStretch> } | undefined)
          ?.kept;
        const header = w.offer.list;
        // One made for a file delivered before asks the file's record.
        const own =
          ownTagsOf(w) ??
          (w.mediaResult === undefined
            ? undefined
            : (yield* library.recordOf(w.mediaResult))?.record.own);
        const lf = w.plan.listFiles;
        const facts: OutputFacts = {
          work,
          fetched,
          subtitleFormat: w.plan.subtitles?.format ?? "srt",
          ...(maker.reads.kept === undefined || kept === undefined || asMedia ? {} : { kept }),
          offer: {
            libraryType: t.wf_type ?? w.plan.libraryType.value,
            catalog: w.offer.catalog,
            ...(own === undefined ? {} : { own }),
            ...(w.offer.description === undefined ? {} : { description: w.offer.description }),
            ...(w.offer.duration === undefined ? {} : { duration: w.offer.duration }),
            site: t.item_site,
            id: t.item_id,
            // A list's NFO, from the list's own offer.
            ...(header === undefined || lf === undefined
              ? {}
              : {
                  list: {
                    title: header.title ?? lf.list.id,
                    catalog: header.catalog ?? {},
                    ...(w.offer.description === undefined
                      ? {}
                      : { description: w.offer.description }),
                    site: lf.list.site,
                    // The id as its site shows it, as names read it.
                    id: sites().rules.namedId(lf.list),
                  },
                }),
          },
        };
        const input = maker.input(facts);
        if (input === undefined) return { _tag: "ended" } as const;
        if (asMedia) yield* recordStarted(t.id, "pass", w.plan);
        const r = yield* media().makeOutput(
          step,
          input,
          onOutputEnd(
            step,
            of.map((x) => x.o),
          ),
          tryAt,
        );
        if (r._tag === "started") yield* markStarted(t);
        return r;
      }

      // The delivery: the main output's files, each output of its own made
      // so far beside them; once the media is delivered, what is made later
      // goes beside the result's files.
      if (!w.list) yield* recordStarted(t.id, "deliver", w.plan);
      const beside =
        w.mediaDelivered && w.mediaResult !== undefined
          ? yield* library.filesOf(w.mediaResult)
          : [];
      const extras = w.outputs
        .filter((x) => x.state === "made" && x.o.output !== "media")
        .flatMap((x) => {
          const d = ownDelivering(w, x, beside);
          return d === undefined ? [] : [d];
        });
      if (w.rework !== undefined) return yield* deliverRework(t, w, step);
      if (w.list) {
        const target = listTarget(t, w);
        if (target === undefined || extras.length === 0) return { _tag: "ended" } as const;
        return yield* startDelivery(t, { to: "list", list: target, files: extras });
      }
      if (w.mediaDelivered) {
        const result = w.mediaResult;
        if (result === undefined || extras.length === 0) return { _tag: "ended" } as const;
        const media_ = beside.find((f) => f.output === "media");
        if (media_ !== undefined) {
          const state = yield* env.folderState(path.dirname(media_.path), yield* now);
          if (state._tag === "hold") return { _tag: "hold", hold: state.hold } as const;
        }
        return yield* startDelivery(t, { to: "beside", result, files: extras });
      }
      const mediaFiles: ReadonlyArray<DeliveryFile> =
        w.plan.made === "subtitles"
          ? w.outputs
              .filter((x) => x.o.output === "media")
              .flatMap((x) => {
                const d = ownDelivering(w, x, beside);
                return d === undefined ? [] : [d];
              })
          : w.pass !== undefined
            ? [
                // Split: each chapter's file, which Library names by its
                // chapter, and the whole file only when kept.
                ...(w.split ?? []).map((c): DeliveryFile => ({
                  output: "media",
                  parts: w.plan.parts ?? [],
                  from: c.path,
                  ext: w.pass!.container,
                  chapter: { number: c.number, of: w.split!.length, title: c.title },
                  ...(c.arrived === undefined ? {} : { arrived: c.arrived }),
                })),
                ...((w.split ?? []).length > 0 && w.plan.split?.keepWhole !== true
                  ? []
                  : [
                      {
                        output: "media",
                        parts: w.plan.parts ?? [],
                        from: w.pass.path,
                        ext: w.pass.container,
                        ...(w.pass.arrived === undefined ? {} : { arrived: w.pass.arrived }),
                      },
                    ]),
              ]
            : w.inputs.map((f, i) => ({
                output: "media",
                parts: f.parts,
                from: f.path,
                // A file keeps its own ending, whatever its downloader named it.
                ...(w.offer.file === undefined ? {} : { ext: w.offer.file.ending }),
                ...(i === 0 ? {} : { suffix: ` ${i + 1}` }),
              }));
      // The formats the files came from, as fetched, whatever a later
      // offer would pick.
      const formats = w.inputs.map((f) => ({
        parts: f.parts,
        format: { ...(w.offer.formats.find((x) => x.id === f.format) ?? { id: f.format }) },
      }));
      const passed = w.passEnd as ResultRecord | undefined;
      // The item's chapters as the file spans them, whether or not it
      // embedded them: an action's copy takes its source's, through its own
      // cut.
      const fromSource =
        w.source === undefined
          ? undefined
          : (yield* library.recordOf(w.source.result))?.record.chapters;
      const held = chaptersHeld(
        fromSource === undefined ? w.offer : { ...w.offer, chapters: fromSource },
        passed,
      );
      const record = withShape(
        {
          ...passed,
          ...(w.offer.file === undefined ? {} : { sort: w.offer.file.sort }),
          ...(held.length === 0 ? {} : { chapters: held }),
          ...((w.split ?? []).length > 0
            ? {
                split: {
                  chapters: w.split!.map((c) => ({ number: c.number, title: c.title })),
                  whole: w.plan.split?.keepWhole === true,
                },
              }
            : {}),
        } as ResultRecord,
        w.plan.embed?.square,
      );
      return yield* startDelivery(t, {
        to: "result",
        files: [...mediaFiles, ...extras],
        fetched: { ...sites().madeBy(fetchData), formats },
        at: yield* now,
        name: w.plan.name,
        ...(w.plan.label === undefined ? {} : { label: w.plan.label }),
        record,
      });
    }).pipe(
      failOnDefect(step.task),
      Effect.map((r): Offered | X => r ?? { _tag: "ended" }),
    );

  // Hands a delivery to Library, which carries it out on its own,
  // outside the task's lock: hashing a large file takes a while.  Its
  // outcome lands through `landDelivery`.
  type DeliveryOf = DeliveryRequest extends infer R
    ? R extends unknown
      ? Omit<R, "work">
      : never
    : never;
  // `request`'s files are read from where the work folder is mounted now;
  // Library gets each from the work folder and the folder as its volume's
  // key and path within it, so a drive that comes back elsewhere is found.
  const startDelivery = (t: TaskRow, request: DeliveryOf) =>
    Effect.gen(function* () {
      yield* markStarted(t);
      const w = yield* workFolderOf(t.id);
      if (w === undefined) return yield* Effect.die(`task ${t.id} delivers with no work folder`);
      const files = request.files.map((f) => ({ ...f, from: inWork(t.id, f.from) }));
      yield* library.startDelivery(t.id, t.epoch, {
        ...request,
        files,
        work: { volume: w.volume, within: w.path },
      } as DeliveryRequest);
      yield* hub.publish({ type: "task", key: t.id });
      return { _tag: "started" } as const;
    });
  // Where Library's deliveries land: on their task while it runs that
  // epoch, else on what is left of it.
  const landDelivery = (l: Landed): Effect.Effect<void> => {
    const step: StepRef = { task: l.task, epoch: l.epoch, kind: "deliver" };
    if (Exit.isSuccess(l.exit))
      return onDeliverEnd(
        step,
        new Set(l.request.files.map((f) => f.from)),
        l.request.to === "result",
      )(l.exit.value);
    const cause = l.exit.cause;
    return landing(
      step,
      () =>
        Effect.gen(function* () {
          if ((yield* current(step)) === undefined)
            return yield* landedAfterEnd(step, l.request.to === "result", undefined);
          yield* failOrWait(step.task, cause);
        }).pipe(Effect.ignore),
      false,
    )(undefined);
  };
  library.onLanded(landDelivery);
  // A delivery that landed after its task ended, went, or moved on to a
  // new epoch: a cancelled task's result counts as delivered; an ended or
  // gone task makes nothing now, and its work folder goes now that nothing
  // moves out of it; a restarted one goes on, its own `begin` finding what
  // landed.
  // A removed task whose main output's delivery counted as made made
  // nothing for its list entry unless Library records the result, which
  // a delivery can record and still fail after.  `main`: the delivery was
  // the main output's; `r`: what it landed, if it ended.
  const landedAfterEnd = (
    step: StepRef,
    main: boolean,
    r: Delivered | DeliveredToList | undefined,
  ) =>
    Effect.gen(function* () {
      const t = yield* taskRow(step.task);
      if (t !== undefined && t.ended === null) return yield* advanceU(t.id);
      if (
        t === undefined &&
        main &&
        r?._tag !== "offline" &&
        !(yield* library.madeIn(step.task, step.epoch))
      )
        for (const add of yield* lists.removedWithoutResult(step.task))
          yield* hub.publish({ type: "add", key: add });
      if (
        t !== undefined &&
        t.epoch === step.epoch &&
        main &&
        r?._tag === "delivered" &&
        "result" in r
      )
        yield* sql`
          INSERT OR IGNORE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
          VALUES (${t.id}, ${t.epoch}, 'media', '', 1, 'delivered', ${r.result}, ${yield* now})`;
      yield* library.abandon(step.task);
      yield* sweepUnowned;
      if (t !== undefined) yield* hub.publish({ type: "task", key: t.id });
      yield* removeLater(step.task);
    });

  // Runs a rework's replace outside the task's lock: hashing a large file
  // takes a while.  A drain interrupts it; its journal finishes the move at
  // the next start.
  const runDelivery = <A>(
    t: TaskRow,
    step: StepRef,
    move: Effect.Effect<A, unknown>,
    landed: (a: A) => Effect.Effect<void>,
  ) =>
    Effect.gen(function* () {
      replacing.add(t.id);
      yield* markStarted(t);
      const fiber = yield* forkFree(
        move.pipe(
          Effect.flatMap(landed),
          Effect.catchCause((cause) => locked(step.task)(failOrWait(step.task, cause))),
        ),
      );
      deliveries.add(fiber);
      fiber.addObserver(() => deliveries.delete(fiber));
      yield* hub.publish({ type: "task", key: t.id });
      return { _tag: "started" } as const;
    });

  // A rework's delivery: the remade file in place of the result's, or
  // nothing when the pass changed nothing, as segments still missing leave it.
  // The record takes what this pass embedded, cut and marked, keeping the
  // section or segments the file was cut by before, and that the file holds
  // no loudness tags when the pass measured none.
  const deliverRework = (t: TaskRow, w: Work, step: StepRef) =>
    Effect.gen(function* () {
      const r = w.rework!;
      const pass = w.pass;
      const now_ = (w.passEnd ?? {}) as ResultRecord;
      const before = r.record.cut;
      // This pass cut or marked SponsorBlock's segments.
      const sponsored = now_.cut?.segments !== undefined || now_.cut?.marked !== undefined;
      const cut = {
        ...(before?.section === undefined ? {} : { section: before.section }),
        ...(before?.segments === undefined ? {} : { segments: before.segments }),
        ...(before?.kept === undefined ? {} : { kept: before.kept }),
        ...now_.cut,
      };
      // The item's chapters as the remade file spans them: moved by what
      // this pass cut, where the offer says them.  An action's offer says
      // none: its SponsorBlock, listed only for a file no cut has touched,
      // moves the record's, which are then the item's, when this pass cut
      // or marked segments; any other leaves them.
      const held =
        w.offer.chapters !== undefined
          ? chaptersHeld(w.offer, { cut })
          : r.record.chapters === undefined || !sponsored
            ? undefined
            : chaptersHeld({ ...w.offer, chapters: r.record.chapters }, { cut });
      // A pass that measured no loudness leaves the record saying the file
      // holds no tags, which stays true of a sound the download adjusted;
      // tags it said the file held may not survive the pass.  A pass that
      // asked for no loudness tags leaves as it was the file's note that its
      // pass was asked for them and wrote none.
      const askedTags =
        w.remake === undefined ? r.record.embedded?.loudness === true : w.remake.loudness;
      const measuredNone =
        now_.embedded !== undefined &&
        now_.embedded.loudness === undefined &&
        r.record.embedded?.loudness === false;
      const notTagged =
        now_.embedded !== undefined && r.record.embedded?.loudnessNotTagged === true && !askedTags;
      const embedded =
        now_.embedded === undefined
          ? undefined
          : {
              ...now_.embedded,
              ...(measuredNone ? { loudness: false } : {}),
              ...(notTagged ? { loudnessNotTagged: true as const } : {}),
            };
      const record = withShape(
        {
          ...r.record,
          ...now_,
          ...(embedded === undefined ? {} : { embedded }),
          ...(held === undefined ? {} : { chapters: held }),
          cut: {
            ...(before?.section === undefined ? {} : { section: before.section }),
            ...(before?.segments === undefined ? {} : { segments: before.segments }),
            ...(before?.kept === undefined ? {} : { kept: before.kept }),
            // A remake carries the file's chapters, SponsorBlock's marks among
            // them, as they are.
            // SponsorBlock's own pass marks or cuts anew.
            ...(before?.marked === undefined || w.remake?.chapters !== true || sponsored
              ? {}
              : { marked: before.marked }),
            ...now_.cut,
          },
        },
        w.remake === undefined ? w.plan.embed?.square : w.remake.square,
      );
      if (pass === undefined || pass.path === r.path)
        return yield* runDelivery(
          t,
          step,
          Effect.succeed<ReplaceAnswer>({ _tag: "replaced", path: r.path }),
          onReworkEnd(step),
        );
      const wf = yield* workFolderOf(t.id);
      const rel = relInWork(t.id, pass.path);
      if (wf === undefined || rel === undefined)
        return yield* Effect.die("a rework's pass lies outside its task's work folder");
      return yield* runDelivery(
        t,
        step,
        library.replace(
          t.id,
          r.result,
          {
            volume: wf.volume,
            within: path.join(wf.path, rel),
            ext: pass.container,
            ...(pass.arrived === undefined ? {} : { arrived: pass.arrived }),
          },
          record,
          r.hash,
        ),
        onReworkEnd(step),
      );
    });

  // A finished file gone before it moved is made again once an epoch, which
  // its `removed:<file>` row records.  One gone a second time is removed by
  // something, as a virus scanner does, and would be made again without end.
  const removedAgain = (t: TaskFacts, file: string) =>
    Effect.map(stepEnds(t.id, t.epoch), (ends) => ends.has(`removed:${file}`));
  const noteRemoved = (t: TaskFacts, file: string) =>
    setStepEnd(t.id, t.epoch, `removed:${file}`, "done");
  const removedFailure = (file: string) => ({
    code: "engine_error" as const,
    params: {
      engine: "arroxy",
      output: `Something on this computer removed ${file} twice, or its drive lost it`,
    },
  });

  // How a rework's replace landed: done with the file in place, the old
  // one kept with a notice when the trash refused it; refused or failed,
  // done with the file as it was and the notice why; offline, waiting for
  // the folder; held, waiting for Library to finish an earlier replace or
  // another task's; lost, the pass made again.
  const onReworkEnd = (step: StepRef) =>
    landing(step, (r: ReplaceAnswer) => {
      const land = Effect.gen(function* () {
        replacing.delete(step.task);
        const t = yield* current(step);
        if (t === undefined) return yield* removeLater(step.task);
        yield* reworkLanded(t, r);
        yield* removeLater(t.id);
      });
      return land.pipe(Effect.catchCause((cause) => failOrWait(step.task, cause, land)));
    });
  const reworkLanded = (t: TaskFacts, r: ReplaceAnswer) =>
    Effect.gen(function* () {
      switch (r._tag) {
        case "replaced": {
          if (r.kept !== undefined) yield* notice(t.id, t.epoch, "old_file_kept", { path: r.kept });
          const target = parse<ReworkOf>(t.rework);
          yield* sql`
            INSERT OR IGNORE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
            VALUES (${t.id}, ${t.epoch}, 'media', '', 1, 'delivered', ${target?.result ?? null},
              ${yield* now})`;
          return yield* end(t.id, "done");
        }
        case "refused": {
          const target = parse<ReworkOf>(t.rework);
          // An action's remake fails as its probe does: the file changed
          // since, or is gone.
          if (target?.action === true)
            return r.why === "changed"
              ? yield* end(t.id, "failed", {
                  code: "source_changed",
                  params: { result: target.result },
                })
              : yield* notFound(t, target.result);
          return yield* end(t.id, "failed", { code: "rework_refused", params: { why: r.why } });
        }
        case "failed":
          return yield* end(t.id, "failed", r.failure);
        case "lost":
          // The remade file went before it moved: the pass makes it again.
          if (yield* removedAgain(t, "pass"))
            return yield* end(t.id, "failed", removedFailure("the remade file"));
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* noteRemoved(t, "pass");
              yield* sql`DELETE FROM tasks_files WHERE task = ${t.id} AND epoch = ${t.epoch} AND step = 'pass'`;
              yield* sql`DELETE FROM tasks_steps WHERE task = ${t.id} AND epoch = ${t.epoch}
                AND step IN ('pass', 'pass:shown')`;
            }),
          );
          return yield* advanceU(t.id);
        case "hold":
          return yield* readyHeld(t, stepRef(t, "deliver"), r.hold);
        case "offline": {
          // Held on the result's folder, never readied at once: the folder
          // check may still find the folder while Library finds no volume.
          const target = parse<ReworkOf>(t.rework);
          if (target === undefined) return yield* advanceU(t.id);
          const hold = folderOffline(path.dirname(yield* reworkMediaOf(target.result)), yield* now);
          return yield* readyHeld(t, stepRef(t, "deliver"), hold);
        }
      }
    });

  // `sources`: the work files, from the work folder, of the outputs of their own it moved; one
  // made while it ran waits for the next delivery.
  const onDeliverEnd = (step: StepRef, sources: ReadonlySet<string>, main: boolean) =>
    landing(
      step,
      (r: Delivered | DeliveredToList) =>
        Effect.gen(function* () {
          const t = yield* current(step);
          if (t === undefined) return yield* landedAfterEnd(step, main, r);
          if (r._tag === "offline")
            return yield* readyHeld(t, stepRef(t, "deliver"), folderOffline(r.folder, yield* now));
          if (r._tag === "missing") {
            if (t.want === "cancelled") return yield* end(t.id, "cancelled");
            const of = yield* sql<{ step: string }>`SELECT step FROM tasks_files
              WHERE task = ${t.id} AND epoch = ${t.epoch} AND path = ${inWork(t.id, r.from)}`;
            const w = yield* workOf(t);
            const rel = inWork(t.id, r.from);
            if (yield* removedAgain(t, rel)) {
              const failure = removedFailure(r.from);
              const extra = w?.outputs.find(
                (o) =>
                  o.state === "made" &&
                  !o.o.required &&
                  relInWork(t.id, o.made?.path ?? "") === rel,
              );
              if (w === undefined || extra === undefined)
                return yield* end(t.id, "failed", failure);
              yield* notMadeOutputs(t, w, [extra], failure);
              return yield* advanceU(t.id);
            }
            // A chapter's file gone: the split makes them all again, from
            // the pass's file, which the pass makes again when it's gone too.
            const steps: Array<string> = [];
            if (of[0]?.step === "split") {
              const whole = w?.pass?.path;
              const gone =
                whole === undefined || (yield* orOffline(files.exists(whole), true)) === false;
              steps.push(...(gone ? ["split", "pass", "pass:shown"] : ["split"]));
            }
            yield* sql.withTransaction(
              Effect.gen(function* () {
                yield* noteRemoved(t, rel);
                for (const s of steps) {
                  yield* sql`DELETE FROM tasks_files WHERE task = ${t.id} AND epoch = ${t.epoch} AND step = ${s}`;
                  yield* sql`DELETE FROM tasks_steps WHERE task = ${t.id} AND epoch = ${t.epoch} AND step = ${s}`;
                }
                yield* sql`DELETE FROM tasks_files WHERE task = ${t.id} AND epoch = ${t.epoch} AND path = ${rel}`;
              }),
            );
            return yield* advanceU(t.id);
          }
          const w = yield* workOf(t);
          const at = yield* now;
          const first = w !== undefined && !w.mediaDelivered;
          if (first)
            yield* sql`
            INSERT OR IGNORE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
            VALUES (${t.id}, ${t.epoch}, 'media', '', 1, 'delivered', ${"result" in r ? r.result : null}, ${at})`;
          // Each output of its own delivered, by the files it moved.
          if (w !== undefined)
            for (const x of w.outputs)
              if (x.state === "made" && sources.has(relInWork(t.id, x.made?.path ?? "") ?? ""))
                yield* sql`
                INSERT OR REPLACE INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
                VALUES (${t.id}, ${t.epoch}, ${x.o.output}, ${x.o.part ?? ""}, ${x.o.required ? 1 : 0},
                  'delivered', ${"result" in r ? r.result : null}, ${at})`;
          // What couldn't move beside the result ends as an extra not made.
          if (w !== undefined)
            for (const n of r.notMade ?? []) {
              const x = w.outputs.find(
                (o) =>
                  o.state === "made" &&
                  relInWork(t.id, o.made?.path ?? "") === relInWork(t.id, n.from),
              );
              if (x !== undefined) yield* notMadeOutputs(t, w, [x], reasonOf(n.reason));
            }
          for (const f of r.files)
            if (f.renamed)
              yield* notice(t.id, t.epoch, "name_taken", { name: path.basename(f.path) });
          if (r.shortened !== undefined)
            yield* notice(t.id, t.epoch, "name_shortened", { name: r.shortened });
          // Said only of what the system would have checked as it opens.
          if (r.unmarked === true && checkedOnOpening.has(w?.offer.file?.sort))
            yield* notice(t.id, t.epoch, "mark_not_kept", {
              system: process.platform === "win32" ? "windows" : "macos",
            });
          if (w !== undefined && first && w.rework === undefined) {
            for (const n of w.plan.notices ?? [])
              if (n.code !== "container_replaced") yield* notice(t.id, t.epoch, n.code, n.params);
            // Judged against the format the picture was actually fetched from.
            const picked = w.inputs.find((f) => f.parts.includes("picture"))?.format;
            const below =
              w.pass?.arrived === undefined || picked === undefined
                ? undefined
                : judgeQuality(
                    w.offer,
                    picked,
                    w.pass.arrived as { width?: number; height?: number; frameRate?: number },
                  );
            if (below !== undefined) yield* notice(t.id, t.epoch, "quality_below", below);
          }
          // A Cancel that landed during the move ends the task cancelled; the
          // delivered files stay.
          if (t.want === "cancelled") return yield* end(t.id, "cancelled");
          yield* hub.publish({ type: "task", key: t.id });
          yield* advanceU(t.id);
          yield* removeLater(t.id);
        }).pipe(failOnDefect(step.task), Effect.asVoid),
      false,
    );

  // ---- Older versions (ARCHITECTURE.md, Choices, profiles and settings, "A
  // profile is a stable key"): the layers a task's pin reads below `to`
  // (default: current) that would change a choice still editable on it.
  // `fixed` is whether a choice the move would change is fixed on it, which
  // `use current` counts.

  interface OlderLayer {
    readonly layer: "profile" | "defaults" | "type_defaults";
    readonly profile?: string;
    readonly libraryType?: string;
    readonly choices: ReadonlyArray<string>;
  }
  interface Older {
    readonly target: number;
    readonly older: ReadonlyArray<OlderLayer>;
    readonly fixed: boolean;
  }
  const olderOf = (t: TaskFacts, a: AddRow, to?: number) =>
    Effect.gen(function* () {
      const current = yield* settings.currentPin;
      const target = Math.min(to ?? current, current);
      const none: Older = { target, older: [], fixed: false };
      if (t.ended !== null || target <= t.pin) return none;
      const was = yield* settings.layers(profileOf(t, a), t.pin);
      const is = yield* settings.layers(profileOf(t, a), target);
      if (same(was, is)) return none;
      const offer = parse<Offer>(t.offer);
      const known = knownOf(t, a);
      // An entry's task reads its list task's layers too, which can mask
      // a change to the profile or give what it doesn't.
      const at = (pin: number, s: SettingsLayers) =>
        Effect.map(layersOf(t, a, { pin, settings: s }), (l) => resolve(l, offer, known));
      const before = yield* at(t.pin, was);
      const after = yield* at(target, is);
      const ctx = yield* ctxOf(t);
      const state = stateOf(t);
      const differ = [
        ...new Set([...Object.keys(before.choices), ...Object.keys(after.choices)]),
      ].filter((k) => !same(before.choices[k]?.value, after.choices[k]?.value));
      const editable = differ.filter((k) => editabilityOf(state, k, ctx)?.code === "changes_now");
      // Each layer names the choices it moved that differ; the one that
      // moved the library type also takes those its new type changed.
      const moved = (x: Obj | undefined, y: Obj | undefined) =>
        editable.filter((k) => !same(x?.[k], y?.[k]));
      const types = [...new Set([before.libraryType.value, after.libraryType.value])];
      const layers: Array<OlderLayer> = [
        ...(profileOf(t, a) === null
          ? []
          : [
              {
                layer: "profile" as const,
                profile: profileOf(t, a)!,
                choices: moved(was.profile?.values, is.profile?.values),
              },
            ]),
        { layer: "defaults", choices: moved(was.defaults, is.defaults) },
        ...types.map((type) => ({
          layer: "type_defaults" as const,
          libraryType: type,
          choices: moved(was.types[type], is.types[type]),
        })),
      ];
      const named = new Set(layers.flatMap((l) => l.choices));
      const rest = editable.filter((k) => !named.has(k));
      const older = layers
        .map((l) =>
          l.choices.includes("libraryType") ? { ...l, choices: [...l.choices, ...rest] } : l,
        )
        .filter((l) => l.choices.length > 0);
      // A remake never reads what it keeps from a layer (`planOf`), so a move
      // of its pin that changes only choices outside its outcome fixes nothing.
      const outcomeFixed = (k: string) => {
        const e = editabilityOf(state, k, ctx);
        return e?.code === "fixed" && e.params.why === "outcome";
      };
      return {
        target,
        older,
        fixed: differ.some((k) => !editable.includes(k) && !outcomeFixed(k)),
      } satisfies Older;
    });
  // Whether the task reads an older version, with the cheap test first: a
  // pin at or past every layer's newest version reads none.
  const isOlder = (t: LightFacts, a: AddRow, newest?: number) =>
    Effect.gen(function* () {
      if (t.ended !== null) return false;
      if (t.pin >= (newest ?? (yield* settings.newest(profileOf(t, a))))) return false;
      const whole = yield* taskRow(t.id);
      return whole !== undefined && (yield* olderOf(whole, a)).older.length > 0;
    });

  // ---- Actions: a code and one call, built from the verb table.

  // A verb's entry in the actions table, which `english` words it from.
  const actionEntry = (code: string) => actions[code as keyof typeof actions] ?? { message: code };
  const actionMessage = (code: string) => actionEntry(code).message;

  const patchOf = (v: Verb, pin: number): Obj => {
    switch (v.write._tag) {
      case "want":
        return { want: v.write.want };
      case "retry":
        return { retry: true };
      case "versions":
        return { versions: { to: pin } };
      case "tryAt":
        return { tryAt: "now" };
      case "again":
        return { choices: { duplicates: "again" }, retry: true };
      case "inheritProfile":
        return { inheritProfile: true };
      case "ticked":
        return { ticked: v.write.ticked };
      case "remove":
        return {};
    }
  };
  // A verb's action on task `t`, marked as the call deletes for this task:
  // a Retry of an action's remake trashes its file again.  `loses`: what
  // `losesFiles` says, for its Remove.
  const taskAction = (v: Verb, t: TaskRow, pin: number, loses = false) => {
    const ref = { _tag: "task", id: t.id };
    const call =
      v.write._tag === "remove"
        ? { _tag: "remove", batch: [{ ref, revision: String(t.revision) }] }
        : {
            _tag: "edit",
            batch: [{ ref, patch: patchOf(v, pin), revision: String(t.revision) }],
          };
    return {
      code: v.code,
      message: actionMessage(v.code),
      ...deletesMarkOver(call, 1, deleteFactsOf(t, call), v.code === "remove" && loses),
      call,
    };
  };

  const groupAction = (
    code: "pause" | "resume" | "pause_downloads" | "resume_downloads",
    ref: Obj,
    want: "paused" | "go",
    revision: number,
  ) => ({
    code,
    message: actionMessage(code),
    call: { _tag: "edit", batch: [{ ref, patch: { want }, revision: String(revision) }] },
  });
  // The add's Pause, or its Resume while it is paused, only while a task of
  // it is unended: on ended tasks neither changes anything, and a Retry,
  // which a paused add holds, brings them back.
  const addActions = (a: AddRow, ts: ReadonlyArray<TaskFacts>) =>
    !ts.some((t) => live({ state: stateOf(t), want: wantOf(t) }))
      ? []
      : a.want === "paused"
        ? [groupAction("resume", { _tag: "add", key: a.key }, "go", a.revision)]
        : [groupAction("pause", { _tag: "add", key: a.key }, "paused", a.revision)];
  // The add's Download and Add without starting, while some task of
  // it is left to cover (`coverableOf`), with the size they start and a
  // slot for the yes it needs.  An add whose one task is a link naming
  // both, which a look-up lists as its list from the paste on, also offers
  // its item alone: that task's item or list set to the item, which looks
  // it up again (`lookUpAgain`), then the same Download, which covers
  // its question once it opens (`download_item`, `download_item_paused`),
  // or that switch alone (`choose_item`), or the list kept (`keep_list`).
  // Once switched, it offers the way back the same way: its list, as
  // `download_list`, `download_list_paused` and `choose_list`.
  const acceptActions = (a: AddRow, ts: ReadonlyArray<TaskFacts>) =>
    Effect.gen(function* () {
      if (a.removing === 1 || a.shelved_until !== null) return [];
      const covered = yield* coverableOf(a);
      if (covered.length === 0) return [];
      const size = coveredSize(covered);
      const only = ts.length === 1 && covered.length === 1 ? covered[0]!.t : undefined;
      const way = only === undefined ? undefined : yield* switchOf(only);
      const alone = way === "item" ? only : undefined;
      const toList = way === "list" ? only : undefined;
      // The list's count as it was last listed, else unknown.
      const total = toList === undefined ? undefined : (yield* rememberedList(toList))?.list?.total;
      const listSize = capped(sized(total, true), covered[0]!.cap);
      // The task's switch to its item or list, which guards the actions that
      // carry it.
      const switchTo = (t: TaskFacts, to: "item" | "list") => ({
        ref: { _tag: "task", id: t.id },
        revision: String(t.revision),
        patch: { choices: { itemOrList: to } },
      });
      // The list's kind, as the plan's `download_list` words it.
      const kindOf = (t: TaskFacts) => {
        const r = sites().rules.recognize(inputUrl(t));
        return (r._tag === "link" ? r.list?.kind : undefined) ?? "playlist";
      };
      const switched = (
        t: TaskFacts,
        to: "item" | "list",
        codes: ReadonlyArray<string>,
        remembered: Size = sized(undefined, false),
        again?: true,
      ) =>
        codes.map((code) => {
          const params = to === "list" ? { kind: kindOf(t) } : undefined;
          return {
            code,
            ...(params === undefined ? {} : { params }),
            message:
              params === undefined ? actionMessage(code) : english(actionEntry(code), params),
            // The list isn't listed again yet, so its size is unknown: the
            // add's Download over it asks the person's yes first, as it
            // would over a link not looked up.
            ...(to === "list"
              ? {
                  slots: [
                    { at: ["batch", 1, "patch", "accept", "sizeOk"], need: "sizeOk" },
                    { at: ["batch", 1, "patch", "accept", "howMany"], need: "howMany" },
                  ],
                  size: pausedSize(
                    remembered,
                    coverAddsPaused(covered, a, code.endsWith("_paused")),
                  ),
                }
              : {}),
            // All or nothing: the add's Download never goes without the
            // switch, nor the switch without the Download (the front's
            // atomic `edit`).
            call: {
              _tag: "edit",
              atomic: true,
              batch: [
                switchTo(t, to),
                // No revision: the edit before it moves the add's on.
                // The task's guards the pair; the switched look-up asks its
                // size once it has looked up, as an add's Download does.
                {
                  ref: { _tag: "add", key: a.key },
                  patch: {
                    accept: again === undefined ? {} : { again },
                    ...(code.endsWith("_paused") ? { want: "paused" } : {}),
                  },
                },
              ],
            },
          };
        });
      const item =
        alone !== undefined
          ? switched(alone, "item", ["download_item", "download_item_paused"])
          : toList !== undefined
            ? switched(toList, "list", ["download_list", "download_list_paused"], listSize)
            : [];
      // The add's `accept` is its paste's Download, never a question's
      // Accept, so it says Download.
      const downloads = (
        codes: readonly [keyof typeof actions, keyof typeof actions],
        accept: Obj,
      ) =>
        codes.map((code) => ({
          code,
          message: actionMessage(code === "accept" ? "download" : code),
          call: {
            _tag: "edit",
            batch: [
              {
                ref: { _tag: "add", key: a.key },
                revision: String(a.revision),
                patch: { accept, ...(code.endsWith("_paused") ? { want: "paused" } : {}) },
              },
            ],
          },
          slots: [
            { at: ["batch", 0, "patch", "accept", "sizeOk"], need: "sizeOk" },
            { at: ["batch", 0, "patch", "accept", "howMany"], need: "howMany" },
          ],
          size: pausedSize(size, coverAddsPaused(covered, a, code.endsWith("_paused"))),
        }));
      const accepts = downloads(["accept", "answer_paused"], {});
      // Download again: the same Download with `again`, which makes another
      // copy, offered on a look-up of one link whose item Downloads already
      // makes or the library has (`verdictOfLookUp`), so a client's Download
      // again never meets the question the plain Download asks nor ends as a
      // duplicate.  A live stream's look-up is left out: its Download
      // starts nothing.  Of a link naming both that takes its list, it is
      // its video's, as the plan's is: switched to the video alone, as its
      // `download_item` is, whose verdict it judges.
      const link = only === undefined ? undefined : sites().rules.recognize(inputUrl(only));
      const agains =
        only === undefined || parse<Offer>(only.offer)?.live === "live"
          ? []
          : alone !== undefined
            ? link?._tag === "link" && (yield* verdictOfLink(link, false)) !== undefined
              ? switched(
                  alone,
                  "item",
                  ["download_again", "download_again_paused"],
                  undefined,
                  true,
                )
              : []
            : (yield* verdictOfLookUp(only, a)) !== undefined
              ? downloads(["download_again", "download_again_paused"], { again: true })
              : [];
      // A link that doesn't say whether it is an item or a list: one item,
      // the list's first if it is one, beside the Download that takes it as
      // whatever it turns out to be.
      const guessed = link?._tag === "link" && link.guessed === true;
      const one = guessed ? coveredSize(yield* coverableOf(a, 1)) : undefined;
      const ones = !guessed
        ? []
        : (["download_one", "download_one_paused"] as const).map((code) => ({
            code,
            message: actionMessage(code),
            call: {
              _tag: "edit",
              batch: [
                {
                  ref: { _tag: "add", key: a.key },
                  revision: String(a.revision),
                  patch: {
                    accept: { howMany: 1 },
                    ...(code === "download_one_paused" ? { want: "paused" } : {}),
                  },
                },
              ],
            },
            // None where it starts nothing, as over a look-up that failed.
            size: pausedSize(
              one?.known === true && one.count === 0 ? one : sized(1, false),
              coverAddsPaused(covered, a, code === "download_one_paused"),
            ),
          }));
      // The same switch alone, with nothing started: the add's Download
      // stays its own, once the person has set the video's choices.
      const choose =
        alone !== undefined
          ? [
              {
                code: "choose_item",
                message: actionMessage("choose_item"),
                call: { _tag: "edit", batch: [switchTo(alone, "item")] },
              },
            ]
          : toList !== undefined
            ? [
                {
                  code: "choose_list",
                  params: { kind: kindOf(toList) },
                  message: english(actionEntry("choose_list"), { kind: kindOf(toList) }),
                  call: { _tag: "edit", batch: [switchTo(toList, "list")] },
                },
              ]
            : [];
      // The list kept as what the link names: item or list answered as the
      // list, which no longer leaves the item to switch to, and nothing
      // started; the list's own question stays open. Offered once that
      // question is open, the round the answer closes.
      const kept =
        alone === undefined
          ? undefined
          : (yield* questionOfTask(alone, a, yield* planOf(alone, a)))?.asked;
      const keep =
        alone !== undefined && kept !== undefined && !kept.pending
          ? [
              {
                code: "keep_list",
                message: actionMessage("keep_list"),
                call: {
                  _tag: "edit",
                  batch: [
                    {
                      ref: { _tag: "task", id: alone.id },
                      revision: String(alone.revision),
                      patch: { pick: {}, choices: { itemOrList: "list" } },
                    },
                  ],
                },
              },
            ]
          : [];
      return [...accepts, ...agains, ...ones, ...item, ...choose, ...keep];
    });
  // The add's Clear, while a task of it waits looked up quietly
  // (`quietWhere`) and it isn't set aside (`pasteWrite`).
  const clearActions = (a: AddRow) =>
    Effect.gen(function* () {
      if (a.removing === 1 || a.shelved_until !== null) return [];
      if (!(yield* isPaste(a.key))) return [];
      if ((yield* quietOf(a.key)).length === 0) return [];
      const call = {
        _tag: "edit",
        batch: [
          {
            ref: { _tag: "add", key: a.key },
            revision: String(a.revision),
            patch: { clear: true },
          },
        ],
      };
      return [
        {
          code: "clear",
          message: actionMessage("clear"),
          ...deletesMark(call),
          call,
        },
      ];
    }).pipe(Effect.orDie);
  // The tasks of the add still looked up quietly, in their order.
  const quietOf = (key: string) =>
    sql.unsafe<{ id: string; revision: number }>(
      `SELECT t.id, t.revision FROM tasks_tasks t WHERE t.add_key = ? AND ${quietWhere}
      ORDER BY t.added, t.rowid`,
      [key],
    );
  // Removes each task of the add still looked up quietly, as its Remove
  // does, so the add goes with its last one and the downloads it started
  // stay.  The caller holds their locks.
  const clearQuiet = (key: string, session: Session) =>
    toldOnce(
      Effect.gen(function* () {
        for (const q of yield* quietOf(key)) {
          const t = yield* taskRow(q.id);
          if (t?.quiet === 1) yield* removeWithAdd(t, session);
        }
      }),
    );

  // ---- A paste set aside (ARCHITECTURE.md, Adds and subscriptions, "A
  // paste is one look-up add").  A paste the person changed, a link of it
  // unticked or an answer saved, isn't removed when a new paste or its
  // Clear replaces it: it is set aside, out of the device's paste and
  // offering nothing, its links' look-ups going on as they were, until its
  // Undo brings it back or `UNDO_FOR` passes and its links still looked up
  // go as Clear removes them, after a restart too.  One level: setting a
  // paste aside removes any other the device set aside.  Its Undo, on the
  // paste that replaced it or in its Clear's report, carries that time, so
  // every client offers it exactly as long.

  const UNDO_FOR: Micros = 15_000_000;
  // Whether the person changed the add's paste.
  const changedPaste = (key: string) =>
    Effect.map(
      sql.unsafe<{ n: number }>(
        `SELECT EXISTS (SELECT 1 FROM tasks_tasks t WHERE t.add_key = ? AND ${quietWhere}
          AND (t.unticked = 1 OR EXISTS (SELECT 1 FROM tasks_questions q WHERE q.task = t.id
            AND q.epoch = t.epoch AND q.closed IS NULL AND q.draft IS NOT NULL))) AS n`,
        [key],
      ),
      (r) => r[0]?.n === 1,
    );
  // Every task of the device's look-ups of a holder (of one session, for a
  // watch or a caller's) still looked up, set aside or not: what
  // replacing, clearing or bringing back one of them locks.
  const holderTasksOf = (device: string | null, holder: Holder, watcher: string | null = null) =>
    Effect.map(
      sql.unsafe<{ id: string }>(
        `SELECT t.id FROM tasks_tasks t JOIN tasks_adds b ON b.key = t.add_key
        WHERE b.device IS ? AND b.removing IS NOT 1 AND ${holderOf("b")} = ?
          AND (? = 'paste' OR ${watchSession("b")} IS ?) AND ${quietWhere}`,
        [device, holder, holder, watcher],
      ),
      (rs) => rs.map((r) => r.id),
    );
  const pasteTasksOf = (device: string | null) => holderTasksOf(device, "paste");
  // Every paste the device set aside but `except` goes: each replace,
  // Clear or Undo ends the Undo offered before it.
  const dropShelvedOf = (device: string | null, session: Session, except?: string) =>
    Effect.gen(function* () {
      for (const o of yield* sql<{ key: string }>`SELECT key FROM tasks_adds
        WHERE device IS ${device} AND shelved_until IS NOT NULL`)
        if (o.key !== except) yield* dropShelved(o.key, session);
    });
  // Sets the add aside, replaced by `by` (none for its Clear), until
  // `UNDO_FOR` from now, after removing any other paste the device set
  // aside.  The caller holds the locks of the device's pastes.
  const shelve = (a: AddRow, by: string | null, session: Session) =>
    Effect.gen(function* () {
      yield* dropShelvedOf(a.device, session, a.key);
      const until = (yield* now) + UNDO_FOR;
      yield* sql`UPDATE tasks_adds SET shelved_until = ${until}, shelved_by = ${by},
        revision = revision + 1 WHERE key = ${a.key}`;
      yield* hub.publish({ type: "add", key: a.key });
      if (by !== null) yield* hub.publish({ type: "add", key: by });
      yield* forkFree(expireShelved(a.key, until));
      return until;
    });
  // The paste set aside goes: its links still looked up as Clear removes
  // them, and the add, if any task of it is left, is no longer set aside.
  const dropShelved = (key: string, session: Session) =>
    Effect.gen(function* () {
      const a = yield* addRow(key);
      if (a === undefined || a.shelved_until === null) return;
      yield* clearQuiet(key, session);
      yield* sql`UPDATE tasks_adds SET shelved_until = NULL, shelved_by = NULL,
        revision = revision + 1 WHERE key = ${key}`;
      yield* hub.publish({ type: "add", key });
      if (a.shelved_by !== null) yield* hub.publish({ type: "add", key: a.shelved_by });
    });
  // Once `until` passes, the paste still set aside until then goes.
  const expireShelved = (key: string, until: Micros): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const wait = until - (yield* now);
      if (wait > 0) yield* Effect.sleep(Duration.micros(BigInt(wait)));
      const a = yield* addRow(key);
      if (a === undefined || a.shelved_until !== until) return;
      yield* lockingAll(
        yield* pasteTasksOf(a.device),
        Effect.gen(function* () {
          if ((yield* addRow(key))?.shelved_until !== until) return;
          yield* dropShelved(key, { device: "", client: "core" });
        }),
      );
    }).pipe(
      // Not a task's failure: the paste stays set aside until the next start.
      Effect.catchCause((cause) => Effect.logError("a paste set aside didn't go", cause)),
    );
  // The Undo of the paste `key` set aside, offered until its time.  It
  // reads no revision: the paste's look-ups go on while it is set aside,
  // and its time is what Undo checks.
  const restoreAction = (key: string, until: Micros) => ({
    code: "restore_paste",
    params: { until: rfc3339(until) },
    message: actionMessage("restore_paste"),
    call: {
      _tag: "edit",
      batch: [{ ref: { _tag: "add", key }, patch: { restore: true } }],
    },
  });
  // On the paste that replaced one set aside, that one's Undo.
  const restoreActions = (a: AddRow) =>
    Effect.gen(function* () {
      const at = yield* now;
      const rows = yield* sql<{ key: string; shelved_until: number }>`
        SELECT key, shelved_until FROM tasks_adds
        WHERE shelved_by = ${a.key} AND shelved_until > ${at}`;
      return rows.map((r) => restoreAction(r.key, r.shelved_until));
    }).pipe(Effect.orDie);
  // A paste's Clear and Undo (`clear`, `restore`), each alone, under the
  // locks of every task the device's pastes hold.
  const pasteWrite = (
    key: string,
    p: AddPatch,
    expected: string | undefined,
    session: Session,
    dry: boolean,
  ): Effect.Effect<WriteResult, unknown> =>
    Effect.gen(function* () {
      const refused = (code: string, path?: Path, revision?: number): WriteResult => ({
        outcome: "refused",
        ...(revision === undefined ? {} : { revision: String(revision) }),
        changed: [],
        unchanged: [],
        skipped: [{ code, ids: [], ...(path === undefined ? {} : { path }) }],
      });
      const a0 = yield* addRow(key);
      if (a0 === undefined) return refused("not_found");
      if (Object.keys(p).length !== 1) return refused("conflict", ["patch"]);
      if (!(yield* isPaste(key))) return refused("conflict", ["patch"]);
      return yield* lockingAll(
        [...(yield* pasteTasksOf(a0.device)), ...(yield* tasksOfAdd(key)).map((t) => t.id)],
        Effect.gen(function* () {
          const a = yield* addRow(key);
          if (a === undefined) return refused("not_found");
          if (expected !== undefined && expected !== String(a.revision))
            return refused("changed_since", undefined, a.revision);
          const done = (ids: ReadonlyArray<string>, path: string, acts: Array<Obj> = []) =>
            ({
              outcome: "changed",
              revision: String(a.revision + (dry ? 0 : 1)),
              changed: [...ids],
              unchanged: [],
              skipped: [],
              paths: [[path]],
              actions: acts,
            }) satisfies WriteResult as WriteResult;
          if (p.restore === true) {
            if (a.shelved_until === null || a.shelved_until <= (yield* now))
              return refused("undo_expired", ["patch", "restore"], a.revision);
            const ids = (yield* quietOf(key)).map((q) => q.id);
            if (!dry) {
              yield* sql`UPDATE tasks_adds SET shelved_until = NULL, shelved_by = NULL,
                revision = revision + 1 WHERE key = ${key}`;
              // The device's paste waiting now is replaced by it, as a new
              // paste replaces one: set aside in turn when changed, so Undo
              // swaps the two, else removed.  Told after, since that newer
              // paste hides it until then (`livePasteAdd`).
              yield* replaceWaiting(a.device, key, session);
              yield* hub.publish({ type: "add", key });
              if (a.shelved_by !== null) yield* hub.publish({ type: "add", key: a.shelved_by });
            }
            return done(ids, "restore");
          }
          const ids = (yield* quietOf(key)).map((q) => q.id);
          if (a.shelved_until !== null || ids.length === 0)
            return {
              outcome: "unchanged",
              revision: String(a.revision),
              changed: [],
              unchanged: ids,
              skipped: [],
            } satisfies WriteResult as WriteResult;
          const changed = yield* changedPaste(key);
          if (dry)
            return done(ids, "clear", changed ? [restoreAction(key, (yield* now) + UNDO_FOR)] : []);
          if (changed)
            return done(ids, "clear", [restoreAction(key, yield* shelve(a, null, session))]);
          yield* dropShelvedOf(a.device, session);
          yield* clearQuiet(key, session);
          return done(ids, "clear");
        }),
      );
    });
  // Whether the add is a paste, a look-up's (`pasteAdd`).
  const isPaste = (key: string) =>
    Effect.map(
      sql.unsafe<{ n: number }>(
        `SELECT count(*) AS n FROM tasks_adds a WHERE a.key = ? AND ${pasteAdd}`,
        [key],
      ),
      (r) => (r[0]?.n ?? 0) > 0,
    );
  // A paste's figures (contract `PasteFigures`), on a look-up add with a
  // link still looked up, from its tasks and what its Download covers
  // (`coverableOf`, `taskSize`), so a client shows them and sums nothing.
  // A list's word is what its site calls its entries; an item's, its kind.
  const pasteFigures = (a: AddRow, ts: ReadonlyArray<TaskFacts>) =>
    Effect.gen(function* () {
      if (a.removing === 1 || !(yield* isPaste(a.key))) return undefined;
      const top = ts.filter((t) => t.input_index !== null);
      const quiet = top.filter((t) => t.quiet === 1);
      if (quiet.length === 0) return undefined;
      const covered = yield* coverableOf(a);
      const lists: Array<{ task: string; takes: Size; of?: number }> = [];
      const words = new Set<"video" | "track" | "other">();
      for (const c of covered) {
        const size = taskSize(c);
        const q = c.tq?.list?.q;
        if (q !== undefined) {
          const of = q.total ?? (q.more ? undefined : q.shown.length);
          lists.push({ task: c.t.id, takes: size, ...(of === undefined ? {} : { of }) });
          const word =
            q.list === undefined
              ? undefined
              : sites().rules.entryWordOf(
                  q.list.site,
                  q.header?.kind as ListKind | undefined,
                  q.tab,
                );
          words.add(word === "videos" ? "video" : word === "tracks" ? "track" : "other");
        } else if (probed(c.t) && !isListTask(c.t)) {
          const made = (yield* planOf(c.t, a)).made;
          words.add(made === "audio" ? "track" : made === "video" ? "video" : "other");
        }
      }
      const known = lists.filter((l) => (l.takes.count ?? 0) > 0);
      // How many of each list the Download keeps, when one number holds
      // for every link it covers (`taskSize`'s `cap`).
      const caps = new Set(covered.map((c) => c.cap));
      const keeps = caps.size === 1 ? [...caps][0] : undefined;
      const biggest = known.reduce<(typeof known)[number] | undefined>(
        (b, l) => (b === undefined || l.takes.count! > b.takes.count! ? l : b),
        undefined,
      );
      const signing = new Set<string>();
      for (const t of quiet)
        if ((yield* signInNeed(t, parse<Offer>(t.offer) ?? undefined)) !== undefined)
          signing.add(t.id);
      const w = [...words];
      // What the add left out, a repeat a probe found included, never a
      // row removed since.
      const inputs = parse<ReadonlyArray<Obj>>(a.inputs) ?? [];
      const left = new Set(
        takings(inputs).flatMap((k, i) => (k._tag === "ignored" || k._tag === "repeat" ? [i] : [])),
      );
      for (const r of parse<ReadonlyArray<Repeat>>(a.repeats) ?? []) left.add(r.input);
      return {
        links: inputs.length,
        ticked: quiet.filter((t) => t.unticked !== 1).length,
        lookingUp: quiet.filter(
          (t) => t.ended === null && !probed(t) && !t.listed && !signing.has(t.id),
        ).length,
        signIn: signing.size,
        notAdded: left.size,
        notAddedInputs: [...left].sort((x, y) => x - y),
        // As the plain Download's size says (`acceptActions`).
        downloads: pausedSize(coveredSize(covered), coverAddsPaused(covered, a, false)),
        ...(biggest === undefined
          ? {}
          : { biggest: { task: biggest.task, count: biggest.takes.count! } }),
        word:
          w.length === 1 && w[0] === "video"
            ? "videos"
            : w.length === 1 && w[0] === "track"
              ? "tracks"
              : w.length === 2 && words.has("video") && words.has("track")
                ? "videos_and_tracks"
                : "downloads",
        lists,
        ...(typeof keeps === "number" ? { keeps } : {}),
      };
    });
  // Each other link of `t`'s paste is told, so a question of it, whose
  // preselection the links' ticks and items move (lists.ts,
  // `overlapsOf`), and its listed entries are read again: at once, or,
  // inside `toldOnce`, every link once its writes are done.
  const toldPaste = (t: TaskRow) =>
    Effect.gen(function* () {
      if (t.input_index === null || !(yield* isLookUpAdd(t.add_key))) return;
      const later = yield* ToldOnce;
      if (later !== undefined) later.pastes.add(t.add_key);
      else yield* publishLinks(t.add_key, t.id);
    });
  const publishLinks = (add: string, except?: string) =>
    Effect.gen(function* () {
      const links = yield* sql<{ id: string }>`SELECT id FROM tasks_tasks
        WHERE add_key = ${add} AND input_index IS NOT NULL AND id IS NOT ${except ?? null}`;
      yield* hub.publishAll(links.map((u) => ({ type: "task" as const, key: u.id })));
    });
  // Whether the add is a look-up's, a paste.
  const isLookUpAdd = (key: string) =>
    Effect.map(
      sql.unsafe<{ n: number }>(
        `SELECT count(*) AS n FROM tasks_adds a WHERE a.key = ? AND ${lookUpAdd}`,
        [key],
      ),
      (r) => (r[0]?.n ?? 0) > 0,
    );
  // The add's tasks still looked up quietly but unticked, which its
  // Download removes.
  const untickedOf = (key: string) =>
    Effect.gen(function* () {
      const ids = yield* sql.unsafe<{ id: string }>(
        `SELECT t.id FROM tasks_tasks t WHERE t.add_key = ? AND t.unticked = 1 AND ${quietWhere}
        ORDER BY t.added, t.rowid`,
        [key],
      );
      return (yield* Effect.forEach(ids, (r) => taskRow(r.id))).filter(
        (t): t is TaskFacts => t !== undefined,
      );
    });
  // A new paste, look-up add `kept`, replaces its device's paste still
  // waiting (ARCHITECTURE.md, Adds and subscriptions, "A paste is one
  // look-up add"): each task going as its add's Clear removes it, or, the
  // person having changed that paste, the paste set aside (`shelve`).  A
  // watch or caller look-up replaces only its session's own of the same
  // holder the same way (`holder`), never the paste.  Only adds stored before it, by rowid
  // as `livePasteAdd` hides a paste, so two look-ups made at once never
  // clear each other; under the locks of every task the holder's look-ups
  // hold, so a Download racing the replace takes the old one whole or none
  // of it.
  const clearPasteOf = (session: Session, kept: string, holder: Holder = "paste") =>
    Effect.gen(function* () {
      const ids = yield* holderTasksOf(session.device, holder, session.id ?? null);
      if (ids.length === 0) return;
      yield* lockingAll(ids, replaceWaiting(session.device, kept, session, true, holder));
    }).pipe(Effect.orDie);
  // The device's pastes waiting that were stored before add `key`, which it
  // replaces: those `livePasteAdd` hides once it is stored.
  const pastesBefore = (device: string | null, key: string) =>
    Effect.map(
      sql.unsafe<{ key: string }>(
        `SELECT a.key FROM tasks_adds a
        WHERE a.device IS ? AND a.rowid < (SELECT rowid FROM tasks_adds WHERE key = ?)
          AND a.removing IS NOT 1 AND a.shelved_until IS NULL AND ${pasteAdd}
          AND EXISTS (SELECT 1 FROM tasks_tasks t WHERE t.add_key = a.key AND ${waitingTask})`,
        [device, key],
      ),
      (rs) => rs.map((r) => r.key),
    ).pipe(Effect.orDie);
  // A watch or caller look-up ends with the session that made it, unless
  // its Download covered it (a covered task no longer waits quietly): the
  // core removes it, so no client has to remember to.
  const endWatchAdds = (keys: ReadonlyArray<string>, session: Session) =>
    Effect.forEach(
      keys,
      (key) =>
        Effect.flatMap(tasksOfAdd(key), (ts) =>
          lockingAll(
            ts.map((t) => t.id),
            clearQuiet(key, session),
          ),
        ),
      { discard: true },
    );
  const endWatchesOf = (session: Session) =>
    Effect.gen(function* () {
      if (session.id === undefined) return;
      const adds = yield* sql.unsafe<{ key: string }>(
        `SELECT key FROM tasks_adds a WHERE ${sessionHeld("a")}
          AND json_extract(a.facts, '$.session') = ? AND a.removing IS NOT 1`,
        [session.id],
      );
      yield* endWatchAdds(
        adds.map((a) => a.key),
        session,
      );
    }).pipe(Effect.orDie);
  // The task a session may play: a watch look-up it holds, its item looked
  // up and its offer one item's, not a list's.
  // Or why it may not: `not_watched` (no watch look-up this session holds),
  // `taken` (a Download took it, or it ended), `lookup_failed`, `looking_up`
  // (no offer yet) and `list` (the offer is a list's).
  const playableOf = (
    task: string,
    session: string,
  ): Effect.Effect<
    | { readonly _tag: "playable"; readonly play: PlayTask }
    | {
        readonly _tag: "not";
        readonly why: "not_watched" | "taken" | "lookup_failed" | "looking_up" | "list";
      }
  > =>
    Effect.gen(function* () {
      const no = (why: "not_watched" | "taken" | "lookup_failed" | "looking_up" | "list") =>
        ({ _tag: "not", why }) as const;
      const t = yield* taskRow(task);
      if (t === undefined) return no("not_watched");
      const a = yield* addRow(t.add_key);
      const facts = a === undefined ? undefined : parse<Obj>(a.facts);
      if (facts?.["holder"] !== "watch" || facts["session"] !== session) return no("not_watched");
      // Looked up and not yet fetched: a Download that covered it, or an end,
      // leaves the offer to the task's own steps.
      if (t.covered === null && t.ended !== null && t.end_state === "failed" && t.quiet === 1)
        return no("lookup_failed");
      if (t.offer !== null && listOffer(t) !== undefined) return no("list");
      if (t.quiet !== 1 || t.covered !== null || t.ended !== null) return no("taken");
      if (t.offer === null || t.fetch_data === null || t.item_site === null)
        return no("looking_up");
      return {
        _tag: "playable",
        play: {
          task,
          epoch: t.epoch,
          site: t.item_site,
          fetchData: parse<FetchData>(t.fetch_data)!,
          offer: parse<Offer>(t.offer)!,
        },
      } as const;
    }).pipe(Effect.orDie);
  const playTaskOf = (task: string, session: string): Effect.Effect<PlayTask | undefined> =>
    Effect.map(playableOf(task, session), (p) => (p._tag === "playable" ? p.play : undefined));
  // The task's offer cleared and probed again, for a playback whose data
  // the site refused as expired.
  const reprobeForPlay = (task: string) =>
    locked(task)(
      Effect.gen(function* () {
        const t = yield* taskRow(task);
        if (t !== undefined) yield* reprobe(t, stepRef(t, "probe"));
      }),
    ).pipe(Effect.orDie);
  // The task's playable offer once its probe lands again, after
  // `reprobeForPlay` cleared it: read first as it stands, then after each
  // change of the task.
  const awaitPlayOffer = (task: string, session: string) =>
    Effect.gen(function* () {
      const changes = (yield* hub.since(hub.current()))!;
      const now = yield* playTaskOf(task, session);
      if (now !== undefined) return now;
      const found = yield* changes.pipe(
        Stream.mapEffect(() => playTaskOf(task, session)),
        Stream.filter((p) => p !== undefined),
        Stream.runHead,
      );
      return found._tag === "Some" ? found.value : undefined;
    }).pipe(Effect.scoped, Effect.orDie);
  // The watch and caller look-ups a stop or a crash left: no session of
  // the new run has their id, so none of them is held any more.
  const endStaleWatches = Effect.gen(function* () {
    const adds = yield* sql.unsafe<{ key: string }>(
      `SELECT key FROM tasks_adds a WHERE ${sessionHeld("a")} AND a.removing IS NOT 1`,
    );
    yield* endWatchAdds(
      adds.map((a) => a.key),
      { device: "", client: "core" },
    );
  });
  // `kept` replaces the device's other pastes waiting, only those added
  // before it when `older`: each set aside when the person changed it,
  // else its links still looked up removed, and any paste set aside before
  // goes.  The caller holds the locks of the device's pastes.
  const replaceWaiting = (
    device: string | null,
    kept: string,
    session: Session,
    older = false,
    holder: Holder = "paste",
  ) =>
    Effect.gen(function* () {
      const waiting = yield* sql<{ key: string }>`
        SELECT b.key FROM tasks_adds b
        WHERE b.device IS ${device} AND b.key <> ${kept} AND b.removing IS NOT 1
          AND coalesce(json_extract(b.facts, '$.holder'), 'paste') = ${holder}
          AND (${holder} = 'paste' OR json_extract(b.facts, '$.session') IS ${session.id ?? null})
          AND b.shelved_until IS NULL
          AND (${older ? 0 : 1} = 1
            OR b.rowid < (SELECT rowid FROM tasks_adds WHERE key = ${kept}))
        ORDER BY b.added, b.rowid`;
      let shelved = false;
      for (const { key } of waiting) {
        const a = yield* addRow(key);
        if (a === undefined || (yield* quietOf(key)).length === 0) continue;
        // Only the paste is set aside for Undo; a watch look-up just goes.
        if (holder === "paste" && (yield* changedPaste(key))) {
          yield* shelve(a, kept, session);
          shelved = true;
        } else yield* clearQuiet(key, session);
      }
      if (holder === "paste" && !shelved) yield* dropShelvedOf(device, session, kept);
    });
  // The queue's switch.  Pause downloads applies whatever its tasks do: it
  // also holds links added later and Host's own downloads.
  const queueActions = (q: QueueRow) => [
    q.want === "paused"
      ? groupAction("resume_downloads", { _tag: "queue" }, "go", q.revision)
      : groupAction("pause_downloads", { _tag: "queue" }, "paused", q.revision),
  ];
  // The reach of each verb the queue's record last offered over every
  // task, Resume all's and Retry's (`A set's reach`), out of eviction while
  // it is the newest, and under one id while the tasks it names stand as
  // read, so the record changes only when they do.
  const queueReaches = new Map<string, { readonly id: string; readonly read: string }>();
  const queueReach = (verb: "resume" | "retry", keys: ReadonlyMap<string, number>) => {
    const read = [...keys].map(([id, revision]) => `${id}:${revision}`).join(",");
    const last = queueReaches.get(verb);
    if (last?.read === read) return last.id;
    // A call already on its way with the last one still lands.
    if (last !== undefined) unpin(new Set([last.id]));
    const id = randomId("r");
    pinned.set(id, { verb, keys });
    queueReaches.set(verb, { id, read });
    return id;
  };
  // Retry over every failed task the verb takes, those removed at their
  // site left out (`verbs.ts`), while any is; marked as deleting, and asking
  // first over more than one, when one it reaches remakes a result, as a
  // set's Retry is (`setActions`).
  const retryFailed = Effect.gen(function* () {
    const v = verbs.find((v) => v.code === "retry")!;
    const rows = (yield* withOlder((yield* select({ state: ["failed"] })).rows)).filter((r) =>
      v.applies(r.f),
    );
    if (rows.length === 0) return [];
    const ref = {
      _tag: "task",
      where: { reach: queueReach("retry", new Map(rows.map((r) => [r.t.id, r.t.revision]))) },
    };
    const call = { _tag: "edit", batch: [{ ref, patch: patchOf(v, yield* settings.currentPin) }] };
    return [
      {
        code: "retry",
        message: actionMessage("retry"),
        ...deletesMarkOver(
          call,
          rows.length,
          rows.some((r) => remakes(r.t)) ? { remaking: new Set([0]) } : {},
        ),
        reach: { count: rows.length, of: ref },
        call,
      },
    ];
  });
  // What the queue's record offers (ARCHITECTURE.md, Waits, "The queue's
  // pause has one way back").  Each `reach` counts the tasks its call lets
  // go: Resume downloads' those of the Paused section, so the section's
  // count less it is what stays paused there; Resume all's every unended
  // task its own or its add's pause holds, in any section.  Resume all's
  // call names what was read: the tasks paused by themselves as a reach,
  // written first so each still stands at its revision, then each paused
  // add of a task it counted, at its revision, so none of them stays paused.
  const pauseOffers = (q: QueueRow) =>
    Effect.gen(function* () {
      if (q.want === "paused") {
        const where = { section: ["paused"], pausedBy: ["queue"] } as const;
        const held = (yield* select(where)).rows.length;
        return queueActions(q).map((a) => ({
          ...a,
          reach: { count: held, of: { _tag: "task", where } },
        }));
      }
      const rows = yield* sql<{
        id: string;
        revision: number;
        want: string | null;
        want_at: number | null;
        add_key: string;
        add_want: string | null;
        add_at: number | null;
        add_revision: number;
        epoch: number;
        rest_at: number | null;
      }>`
        SELECT t.id, t.revision, t.want, t.want_at, a.key AS add_key, a.want AS add_want,
          a.want_at AS add_at, a.revision AS add_revision, t.epoch, t.rest_at
        FROM tasks_tasks t JOIN tasks_adds a ON a.key = t.add_key
        WHERE t.ended IS NULL AND (t.want = 'paused' OR a.want = 'paused')
        ORDER BY t.added, t.rowid`;
      const stamped = yield* stampedOf(rows);
      const own = new Map<string, number>();
      const adds = new Map<string, number>();
      let count = 0;
      for (const r of rows) {
        const by = pausedBy({ want: r.want, at: r.want_at }, { want: r.add_want, at: r.add_at });
        if (by === undefined) continue;
        // Counted as it shows (`pauseShown`), its pause still lifted: a
        // list listing through it is held by it again once that ends.
        const t = stamped.has(r.id) ? yield* taskRow(r.id) : undefined;
        const a = t === undefined ? undefined : yield* addRow(r.add_key);
        if (
          t === undefined ||
          a === undefined ||
          (yield* pauseShown(t, a, q, true))(by) !== undefined
        )
          count++;
        if (by === "task") own.set(r.id, r.revision);
        // Also the add of a task paused by itself, which would hold it next.
        if (r.add_want === "paused") adds.set(r.add_key, r.add_revision);
      }
      if (count === 0) return queueActions(q);
      const go = { want: "go" };
      return [
        {
          code: "resume_all",
          message: actionMessage("resume_all"),
          reach: { count, of: { _tag: "task", where: { pausedBy: ["task", "add"] } } },
          call: {
            _tag: "edit",
            batch: [
              ...(own.size === 0
                ? []
                : [
                    {
                      ref: { _tag: "task", where: { reach: queueReach("resume", own) } },
                      patch: go,
                    },
                  ]),
              ...[...adds].map(([key, revision]) => ({
                ref: { _tag: "add", key },
                patch: go,
                revision: String(revision),
              })),
            ],
          },
        },
        ...queueActions(q),
      ];
    });
  // ... and Retry, after them, while any download failed (ARCHITECTURE.md,
  // Failures, "Retry all failed").
  const queueOffers = (q: QueueRow) =>
    Effect.zipWith(pauseOffers(q), retryFailed, (pauses, retry) => [...pauses, ...retry]);

  // A task's own verbs, and the way past what pauses it when that is its add
  // or the queue.
  // `held`: another remake of the task's result hasn't ended, which holds
  // each way to make it again unavailable, as it does a result's remakes.
  // `loses`: `taskAction`'s.
  const actionsOfTask = (
    t: TaskFacts,
    a: AddRow,
    q: QueueRow,
    f: Facts,
    pin: number,
    resumes?: number,
    held = false,
    loses = false,
  ) => [
    ...verbsFor(f).map((v) => {
      const action = taskAction(v, t, pin, loses);
      return held && (v.code === "retry" || v.code === "check_again" || v.code === "download_again")
        ? { ...action, unavailable: "being_made" as const }
        : action;
    }),
    ...waysPast(a, q, f, resumes),
  ];
  // Whether a task is among the downloads its add's pause holds, by the
  // one pause rule.
  const heldIn = (t: WantRow | undefined, a: AddRow) =>
    t !== undefined &&
    t.ended === null &&
    pausedBy({ want: t.want, at: t.want_at }, { want: a.want, at: a.want_at }) === "add";
  const wantRow = (id: string) =>
    Effect.map(
      sql<WantRow>`SELECT add_key, want, want_at, ended FROM tasks_tasks WHERE id = ${id}`,
      (r) => r[0],
    );
  // The ids of the downloads an add's pause holds, as each shows it
  // (`pauseShown`); `heldByAdd`, how many.
  const heldIdsOf = (a: AddRow) =>
    Effect.gen(function* () {
      const held = (yield* sql<WantRow & { id: string; epoch: number; rest_at: number | null }>`
        SELECT id, add_key, want, want_at, ended, epoch, rest_at FROM tasks_tasks
        WHERE add_key = ${a.key} AND ended IS NULL`).filter((r) => heldIn(r, a));
      const stamped = yield* stampedOf(held);
      if (stamped.size === 0) return held.map((r) => r.id);
      const q = yield* queueRow;
      const out: Array<string> = [];
      for (const r of held) {
        const t = stamped.has(r.id) ? yield* taskRow(r.id) : undefined;
        if (t === undefined || (yield* pauseShown(t, a, q, true))("add") === "add") out.push(r.id);
      }
      return out;
    });
  const heldByAdd = (a: AddRow) => Effect.map(heldIdsOf(a), (ids) => ids.length);
  // Each download an add's pause holds counts them all (`heldByAdd`), so a
  // write that moves task `id`, as `was` read before it, into that pause or
  // out of it publishes them again: at once, or, inside `toldOnce`,
  // once its writes are done.
  const heldMoved = (was: WantRow | undefined, id: string) =>
    Effect.gen(function* () {
      if (was === undefined) return;
      const a = yield* addRow(was.add_key);
      if (a === undefined || heldIn(was, a) === heldIn(yield* wantRow(id), a)) return;
      yield* heldChanged(a.key);
    });
  // Tasks just added, as a list's entries: each add whose pause holds any
  // of them.
  const heldAdded = (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const rows = yield* sql<WantRow>`
        SELECT add_key, want, want_at, ended FROM tasks_tasks
        WHERE ended IS NULL AND id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
      for (const add of new Set(rows.map((r) => r.add_key))) {
        const a = yield* addRow(add);
        if (a !== undefined && rows.some((r) => r.add_key === add && heldIn(r, a)))
          yield* heldChanged(add);
      }
    });
  const heldChanged = (add: string) =>
    Effect.gen(function* () {
      const later = yield* ToldOnce;
      if (later !== undefined) later.adds.add(add);
      else yield* publishHeld(add);
    });
  // The count is on their own records alone and moves nothing worked out
  // from a task (its section, its size, what the lists above it or a hold on
  // it show), so they are only logged: as any other change of a task, each
  // would have its whole record read again, which counts them all.
  const publishHeld = (add: string) =>
    Effect.gen(function* () {
      const a = yield* addRow(add);
      if (a === undefined) return;
      const held = (yield* heldIdsOf(a)).filter((id) => !readying.has(id));
      yield* sql.afterCommit(events.publishAll(held.map((key) => ({ type: "task", key }))));
    });
  // Runs a write of many tasks so that what sums them is told once, at its
  // end, not once per task: each add whose pause it moves downloads into or
  // out of publishes its held downloads, each paste it changed its links,
  // and each list above a task it
  // changed its own record, which costs the list's length to read.  Never
  // inside a transaction: what is told after its commit would come too late.
  const toldOnce = <A, E, R>(write: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      if ((yield* ToldOnce) !== undefined) return yield* write;
      const later: ToTell = { adds: new Set(), pastes: new Set(), lists: new Set() };
      // What it wrote before a failure is written all the same.
      return yield* Effect.provideService(write, ToldOnce, later).pipe(
        Effect.ensuring(
          Effect.orDie(
            Effect.andThen(
              Effect.andThen(
                Effect.forEach(later.adds, publishHeld, { discard: true }),
                Effect.forEach(later.pastes, (add) => publishLinks(add), { discard: true }),
              ),
              Effect.suspend(() => publishTasks([...later.lists])),
            ),
          ),
        ),
      );
    });
  // A profile as Back and Follow name it: their params, with `removed` for
  // one removed, which a client words after its name, and their English,
  // its name, `(removed)` after one removed, its key when no record is left.
  const profileNamed = <C extends "back_to_profile" | "follow_profile">(code: C, profile: string) =>
    Effect.map(settings.profileRecord(profile), (rec) => {
      const removed = rec?.["state"] === "removed";
      const name = rec === undefined ? profile : rec.message;
      return {
        ...coded(actions, code, { profile, ...(removed ? { removed: true as const } : {}) }),
        message: english(actions[code], {
          profile: removed ? `${name} (removed)` : name,
        }),
      };
    });
  // The profile a link of an add of several gets with no pick of its own,
  // where its add named none: its site's, where the site remembers one, as
  // the add gave it when made and a waiting paste's follow gives it
  // (`followProfiles`); none where the link reads its list's or its add's.
  const sitePickOf = (
    t: { readonly input: string | null; readonly input_index: number | null },
    a: AddRow,
  ) =>
    Effect.gen(function* () {
      if (t.input_index === null || a.profile_named === 1 || oneInput(a)) return undefined;
      const site = siteOfInput(parse<Obj>(t.input));
      return site === undefined ? undefined : (yield* settings.siteProfiles([site])).get(site);
    });
  // Whether Follow changes a task: only one that reads a pick of its own;
  // one reading its list's, its site's or its add's already is left as it
  // is.  Its write and `plan`'s preview of it both ask.
  const followChanges = (t: { readonly profile_own: number; readonly profile_site: number }) =>
    t.profile_own === 1 && t.profile_site === 0;
  // What Follow leaves a task with, which its write and `plan`'s preview of
  // it both read: its site's profile as one the site gave it
  // (`sitePickOf`), else none of its own, so it reads its list's or its
  // add's.
  const followedOwn = (
    t: {
      readonly input: string | null;
      readonly input_index: number | null;
      readonly follow?: unknown;
    },
    a: AddRow,
  ) =>
    Effect.map(t.follow === undefined ? sitePickOf(t, a) : Effect.succeed(undefined), (site) =>
      site === undefined
        ? ({ profile: null, profile_own: 0, profile_site: 0 } as const)
        : ({ profile: site, profile_own: 1, profile_site: 1 } as const),
    );
  // Follow names where it goes back to, which the profile its list reads,
  // else its site's (`sitePickOf`), else its add's, says, so what a person
  // picks is what the link then reads: one a set of tasks that disagree
  // about keeps no name.
  const followNamed = (t: TaskFacts, acts: ReadonlyArray<Obj>) =>
    Effect.gen(function* () {
      const f = acts.find((x) => x["code"] === "inherit_profile");
      if (f === undefined) return acts;
      const a = yield* addRow(t.add_key);
      const to =
        t.follow !== undefined
          ? t.follow.profile
          : a === undefined
            ? undefined
            : ((yield* sitePickOf(t, a)) ?? a.profile);
      if (to === undefined || to === null) return acts;
      const named = { ...f, ...(yield* profileNamed("follow_profile", to)) };
      return acts.map((x) => (x === f ? named : x));
    });
  // `resumes`: how many downloads the add's Resume lets go, which a task's record says (`heldByAdd`).
  const waysPast = (a: AddRow, q: QueueRow, f: Facts, resumes?: number) => [
    ...(f.pausedBy === "add"
      ? [
          {
            ...groupAction("resume", { _tag: "add", key: a.key }, "go", a.revision),
            code: "resume_add",
            message: actionMessage("resume_add"),
            ...(resumes === undefined
              ? {}
              : {
                  reach: {
                    count: resumes,
                    of: { _tag: "task", where: { add: [a.key], pausedBy: ["add"] } },
                  },
                }),
          },
        ]
      : []),
    ...(f.pausedBy === "queue" ? queueActions(q) : []),
  ];

  // What a hold waiting on a task offers of it: its own actions that move it on.
  const movesOf = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined || t.ended !== null) return [];
      const a = yield* addRow(t.add_key);
      if (a === undefined) return [];
      const q = yield* queueRow;
      const raw = factsOf(t, a, q, { tryable: tryable(t), ownStepRuns: ownStepRuns(t) });
      const f = { ...raw, pausedBy: (yield* pauseShown(t, a, q))(raw.pausedBy) };
      const pin = yield* settings.currentPin;
      return [
        ...verbsFor(f)
          .filter((v) => v.moves === true)
          .map((v) => taskAction(v, t, pin)),
        ...waysPast(a, q, f),
      ];
    });

  // ---- Sets: the tasks a `where` names now, with their facts.
  //
  // A set's reach: the keys a set's action counted, each with the
  // revision it read them at, kept for this start of the daemon, the oldest
  // dropped first.  When the call runs, a key whose record changed since is
  // skipped as changed since, and one its add or the queue moved out of the
  // verb is skipped as no longer applying, so a call never reaches a task
  // added, retried or ended after the read; a reach this start no longer
  // holds is skipped as expired, and the client reads again.

  // `fix`: a set's fix (`setFixes`), which no verb rules, so only each
  // key's revision decides whether the call still reaches it.
  type Reach = { readonly verb: VerbCode | "fix"; readonly keys: ReadonlyMap<string, number> };
  let keptKeys = 0;
  // Oldest first, the order eviction drops them in.
  const reaches = new Map<string, Reach>();
  // Those a live watch last sent, out of eviction while it lives.
  const pinned = new Map<string, Reach>();
  const reachOf = (id: string) => reaches.get(id) ?? pinned.get(id);
  const keepReach = (id: string, r: Reach) => {
    reaches.set(id, r);
    keptKeys += r.keys.size;
    while (reaches.size > 1 && (reaches.size > KEEP_REACHES || keptKeys > KEEP_KEYS)) {
      const [oldest, o] = reaches.entries().next().value!;
      keptKeys -= o.keys.size;
      reaches.delete(oldest);
    }
  };
  // A watch's pinned reaches go back into eviction as its newest, so a
  // call already on its way with one still lands.
  const unpin = (ids: Set<string>) => {
    for (const id of ids) {
      const r = pinned.get(id);
      pinned.delete(id);
      if (r !== undefined) keepReach(id, r);
    }
    ids.clear();
  };

  // Each row's facts with whether it reads an older version, which the
  // verb Use current versions and `where.versions` read, whether Try now
  // passes its hold, which the verb Try now reads, and whether it runs in
  // its turn, which Start now reads.
  const withOlder = (
    rows: ReadonlyArray<{ readonly t: LightFacts; readonly a: AddRow; readonly f: Facts }>,
  ) =>
    Effect.gen(function* () {
      const newest = new Map<string, number>();
      let unended: Map<string, Array<string>> | undefined;
      return yield* Effect.forEach(rows, (r) =>
        Effect.gen(function* () {
          const k = profileOf(r.t, r.a) ?? "";
          let n = newest.get(k);
          if (n === undefined) {
            n = yield* settings.newest(profileOf(r.t, r.a));
            newest.set(k, n);
          }
          const older = yield* isOlder(r.t, r.a, n);
          const tryable_ = r.t.ended === null && tryable(r.t);
          // Another remake of its result hasn't ended (`remakingOf`), asked once per read.
          if (remakes(r.t)) unended ??= yield* unendedRemakes;
          const held =
            remakes(r.t) && (unended?.get(resultOf(r.t)!) ?? []).some((id) => id !== r.t.id);
          return {
            ...r,
            f: {
              ...r.f,
              older,
              tryable: tryable_,
              ownStepRuns: ownStepRuns(r.t),
              ...(held ? { held } : {}),
            },
          };
        }),
      );
    });

  // The tasks `origin` and `under` allow, worked out afresh at each call
  // so tasks a walk added since are in; undefined when neither is given.
  const lineOf = (w: TaskWhere) =>
    Effect.gen(function* () {
      if (w.origin === undefined && w.under === undefined && w.number === undefined)
        return undefined;
      let out: Set<string> | undefined;
      const meet = (ids: ReadonlyArray<string>) => {
        out = out === undefined ? new Set(ids) : new Set(ids.filter((x) => out!.has(x)));
      };
      if (w.under !== undefined) meet(yield* lists.under(w.under));
      if (w.origin !== undefined) {
        const ids: Array<string> = [];
        for (const o of w.origin)
          if (typeof o === "string") ids.push(...(yield* lists.under([o])).filter((x) => x !== o));
          else ids.push(...(yield* lists.fromList(o)));
        meet(ids);
      }
      if (w.number !== undefined) meet(yield* lists.byNumber(w.number));
      return out;
    });
  // What a search matches of each of `ts`, kept with its offer where the
  // offer alone says it: once it is no action's and no look-up's that can
  // still switch between its video and its list (`ownSummaryOf`).
  const wordsOf = (ts: ReadonlyArray<LightFacts>) =>
    Effect.gen(function* () {
      const out = new Map<string, Words>();
      const unread: Array<LightFacts> = [];
      const offerless: Array<LightFacts> = [];
      const others: Array<string> = [];
      const may = yield* keepsHere;
      for (const t of ts) {
        const settled = t.ended !== null || t.started !== null || t.covered !== null;
        if (!settled || (t.offered === 1 && resultOf(t) !== undefined)) {
          others.push(t.id);
          continue;
        }
        if (t.offered === 0) {
          offerless.push(t);
          continue;
        }
        const words = may(changedAt(t.id)) ? keptOfferOf(t)?.words : undefined;
        if (words === undefined) unread.push(t);
        else out.set(t.id, words);
      }
      if (unread.length > 0) {
        const offers = yield* sql.unsafe<{ id: string; link: string; catalog: string }>(
          `SELECT f.task AS id, f.offer ->> '$.link' AS link, f.offer -> '$.catalog' AS catalog
           FROM tasks_offers f WHERE f.task IN (SELECT value FROM json_each(?))`,
          [JSON.stringify(unread.map((t) => t.id))],
        );
        const by = new Map(offers.map((o) => [o.id, o]));
        for (const t of unread) {
          const o = by.get(t.id);
          const catalog = parse<SiteOffer["catalog"]>(o?.catalog ?? null);
          if (o === undefined || catalog === undefined) continue;
          const words = {
            url: inputUrl(t),
            link: o.link,
            title: catalog.title,
            by: makerOf(catalog),
          };
          if (may(changedAt(t.id))) keptOffers.set(t.id, { of: offerOf(t), words });
          out.set(t.id, words);
        }
      }
      if (offerless.length > 0) {
        // What its listing said of a list's video, or Library knows of the
        // item, as `ownSummaryOf` says it.
        const own = yield* lists.ownLists(
          offerless.flatMap((t) =>
            t.item_site === null || t.item_id === null ? [{ task: t.id, epoch: t.epoch }] : [],
          ),
        );
        const itemOf = (t: LightFacts) =>
          t.item_site === null || t.item_id === null
            ? own.get(t.id)
            : { site: t.item_site, id: t.item_id };
        const known = new Map(
          (yield* library.knownOf(offerless.flatMap((t) => itemOf(t) ?? []))).map((k) => [
            itemKeyOf(k.item),
            k.known.catalog,
          ]),
        );
        const listed = yield* lists.entriesOfTasks(
          offerless.flatMap((t) => (t.item_site === null && !own.has(t.id) ? [t.id] : [])),
        );
        for (const t of offerless) {
          const item = itemOf(t);
          const entry = listed.get(t.id);
          const catalog =
            entry === undefined
              ? item && known.get(itemKeyOf(item))
              : { ...entry.catalog, title: entry.catalog.title ?? entry.title };
          out.set(t.id, {
            url: inputUrl(t),
            link: undefined,
            title: catalog?.title,
            by: makerOf(catalog),
          });
        }
      }
      for (const [id, t] of yield* wholeOf(others)) {
        const offer = parse<SiteOffer>(t.offer);
        const s = yield* summaryOfTask(t, offer);
        out.set(id, { url: inputUrl(t), link: offer?.link, title: s?.title, by: s?.by });
      }
      return out;
    });
  // The tasks a set names, in the order they were added, with their facts.
  // What is its row's own column is filtered in the database, the ids a
  // set, a reach or a list line names as one list; the want, the profile and
  // the pause rule, text and kind, each with its one rule here, and
  // `versions` over the rows it leaves.  As one view, so a watch that asks
  // outside a snapshot never reads a task between two changes.
  const selectTasks = (w: Omit<TaskWhere, "finishedRow">) => env.snapshot(readTasks(w));
  const readTasks = (w: Omit<TaskWhere, "finishedRow">) =>
    Effect.gen(function* () {
      const q = yield* queueRow;
      const reach = w.reach === undefined ? undefined : reachOf(w.reach);
      const line = yield* lineOf(w);
      // The ids every naming allows, walking the smallest naming.
      const namings = [
        w.ids === undefined ? undefined : new Set(w.ids),
        w.reach === undefined ? undefined : (reach?.keys ?? new Map<string, number>()),
        line,
      ]
        .filter((x) => x !== undefined)
        .sort((x, y) => x.size - y.size);
      const ids =
        namings[0] === undefined
          ? undefined
          : new Set([...namings[0].keys()].filter((id) => namings.every((x) => x.has(id))));
      const where: Array<string> = [];
      const params: Array<string | number> = [];
      // A list of values, as one parameter whatever its length.
      const among = (expr: string, values: Iterable<string>) => {
        where.push(`${expr} IN (SELECT value FROM json_each(?))`);
        params.push(JSON.stringify([...values]));
      };
      const between = (
        column: string,
        b: { readonly after?: string; readonly before?: string } | undefined,
      ) => {
        if (b === undefined) return;
        where.push(`${column} IS NOT NULL`);
        if (b.after !== undefined) {
          where.push(`${column} >= ?`);
          params.push(fromRfc3339(b.after));
        }
        if (b.before !== undefined) {
          where.push(`${column} < ?`);
          params.push(fromRfc3339(b.before));
        }
      };
      if (w.add !== undefined) among("t.add_key", w.add);
      if (w.state !== undefined) among(`(${STATE})`, w.state);
      if (w.failure !== undefined) among("t.failure_code", w.failure);
      if (w.item !== undefined) {
        where.push(`t.item_site IS NOT NULL AND (t.item_site, t.item_id) IN (
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?))`);
        params.push(JSON.stringify(w.item.map((k) => [k.site, k.id])));
      }
      // A task whose item isn't known yet is at its link's site, read below.
      const siteKeys = w.site === undefined ? undefined : siteKeysOf(sites().rules, w.site);
      if (siteKeys !== undefined) {
        where.push(`(t.item_site IS NULL OR t.item_site IN (SELECT value FROM json_each(?)))`);
        params.push(JSON.stringify([...siteKeys]));
      }
      const troubles = w.trouble?.map((x) => ({
        x,
        site: x.about === undefined ? undefined : siteKeyOfWord(sites().rules, x.about),
      }));
      if (w.quietLookUp !== undefined)
        where.push(w.quietLookUp ? `(${quietWhere})` : `NOT (${quietWhere})`);
      between("t.added", w.added);
      // The shown end is never before the stored one (`shownEndsOf`), so
      // the stored one rules out what it can here, and the rows read below.
      if (w.ended !== undefined) {
        where.push("t.ended IS NOT NULL");
        if (w.ended.before !== undefined) {
          where.push("t.ended < ?");
          params.push(fromRfc3339(w.ended.before));
        }
      }
      const text = w.text?.toLowerCase();
      // Picked from every task, read for it only where nothing the database
      // answers may leave few.
      const every = yield* everyTask(ids !== undefined || where.length > 0);
      const read = () => {
        if (ids !== undefined) among("t.id", ids);
        return where.length === 0 ? "" : ` WHERE ${where.join(" AND ")}`;
      };
      let found: ReadonlyArray<LightFacts>;
      if (ids?.size === 0) found = [];
      else if (every === undefined)
        found = asAdded(yield* readLight(`${withLight}${read()}`, params));
      else {
        const left =
          where.length === 0
            ? ids
            : new Set(
                (yield* sql.unsafe<{ id: string }>(
                  `SELECT t.id FROM tasks_tasks t${read()}`,
                  params,
                )).map((r) => r.id),
              );
        found = left === undefined ? every.rows : every.rows.filter((t) => left.has(t.id));
      }
      const adds = every?.adds ?? (yield* addsOf(found.map((t) => t.add_key)));
      const newest = new Map<string, number>();
      const kinds = w.kind === undefined ? noKinds : yield* kindsMade(found);
      // Whether each list's title, or one above it, has the text.
      const titled = new Map<string, boolean>();
      const words = text === undefined ? undefined : yield* wordsOf(found);
      const parents =
        text === undefined ? undefined : yield* lists.parentsOf(found.map((t) => t.id));
      const rows: Array<{ readonly t: LightFacts; readonly a: AddRow; readonly f: Facts }> = [];
      const ends = w.ended === undefined ? undefined : yield* shownEndsOf(found);
      const stamped = w.pausedBy === undefined ? undefined : yield* stampedOf(found);
      const after = w.ended?.after === undefined ? undefined : fromRfc3339(w.ended.after);
      const before = w.ended?.before === undefined ? undefined : fromRfc3339(w.ended.before);
      for (const t of found) {
        const end = ends?.get(t.id);
        if (
          end !== undefined &&
          ((after !== undefined && end < after) || (before !== undefined && end >= before))
        )
          continue;
        const a = adds.get(t.add_key);
        if (a === undefined) continue;
        const f = factsOf(t, a, q);
        const profile = profileOf(t, a);
        if (w.want !== undefined && !w.want.includes(f.want)) continue;
        if (w.listTask !== undefined && isListTask(t) !== w.listTask) continue;
        if (w.profile !== undefined && !w.profile.includes(profile)) continue;
        if (w.pausedBy !== undefined) {
          const by =
            f.pausedBy === undefined
              ? undefined
              : (yield* pauseShown(t, a, q, stamped!.has(t.id)))(f.pausedBy);
          if (by === undefined || !w.pausedBy.includes(by)) continue;
        }
        if (w.needsPerson !== undefined && (yield* needsPersonOf(t)) !== w.needsPerson) continue;
        if (w.section !== undefined) {
          const section = yield* sectionOfFacts(t);
          if (section === undefined || !w.section.includes(section)) continue;
        }
        if (siteKeys !== undefined && t.item_site === null) {
          const site = siteOfTask(t);
          if (site === undefined || !siteKeys.has(site)) continue;
        }
        if (troubles !== undefined) {
          const tr = (yield* troubleOfFacts(t))?.trouble;
          if (
            tr === undefined ||
            !troubles.some(
              ({ x, site }) =>
                sameTrouble(x, tr) ||
                (site !== undefined && sameTrouble({ ...x, about: site }, tr)),
            )
          )
            continue;
        }
        // Text, then kind, each read only when asked: the title and the
        // plan cost more than the row's own fields.
        if (text !== undefined) {
          const has = (h: string | null | undefined) => h?.toLowerCase().includes(text) === true;
          const matches = function* () {
            const site = siteOfTask(t);
            const said = words!.get(t.id);
            if (meant(text, [t.item_id, said?.url, said?.link], t.id)) return true;
            if (site !== undefined && has(siteName(site))) return true;
            if (has(said?.title) || has(said?.by)) return true;
            // The lists above it: a channel's, for a video of one of its tabs.
            const read: Array<string> = [];
            let above = false;
            for (
              let up = parents!.get(t.id);
              up !== undefined && !above;
              up = yield* lists.parentOf(up)
            ) {
              const known = titled.get(up);
              if (known !== undefined) {
                above = known;
                break;
              }
              read.push(up);
              const head = yield* taskRow(up);
              if (head === undefined) continue;
              const title = (yield* summaryOfTask(head, parse<SiteOffer>(head.offer)))?.title;
              above = title === undefined ? meant(text, [inputUrl(head)]) : has(title);
            }
            for (const id of read) titled.set(id, above);
            return above;
          };
          if (!(yield* Effect.gen(matches))) continue;
        }
        if (w.kind !== undefined) {
          const kind = yield* kindOfTask(t, a, kinds);
          if (kind === undefined || !w.kind.includes(kind)) continue;
        }
        if (w.versions !== undefined) {
          let n = newest.get(profile ?? "");
          if (n === undefined) {
            n = yield* settings.newest(profile);
            newest.set(profile ?? "", n);
          }
          if (!(yield* isOlder(t, a, n))) continue;
        }
        rows.push({ t, a, f });
      }
      return { q, expired: w.reach !== undefined && reach === undefined, rows };
    });

  // Of the ended outermost lists `tops`, those with a download in line,
  // downloading or paused under them.  `every`: `tops` are all there are, so
  // the unended tasks are read without first asking what is under each.
  const goingOver = (tops: ReadonlySet<string>, every = false) =>
    Effect.gen(function* () {
      const going = new Set<string>();
      if (tops.size === 0) return going;
      const unended = yield* sql.unsafe<{ id: string; epoch: number }>(
        `SELECT t.id, t.epoch FROM tasks_tasks t
         WHERE t.ended IS NULL AND EXISTS (SELECT 1 FROM tasks_decisions d WHERE d.task = t.id)
         ${every ? "" : "AND t.id IN (SELECT value FROM json_each(?))"}`,
        every ? [] : [JSON.stringify(yield* lists.under([...tops]))],
      );
      const above = yield* lists.outermostOver(unended.map((t) => t.id));
      for (const u of unended) {
        const holds = (above.get(u.id) ?? []).filter((id) => tops.has(id) && !going.has(id));
        if (holds.length === 0) continue;
        const known = placed(u.id, u.epoch);
        const [f] =
          known === undefined ? yield* readFacts(`${withFacts} WHERE t.id = ?`, [u.id]) : [];
        const s = known !== undefined ? known.v : f && (yield* sectionOfFacts(f));
        if (s === "inLine" || s === "downloading" || s === "paused")
          for (const id of holds) going.add(id);
      }
      return going;
    });
  // The rows of Downloads' finished part (contract `TaskWhere.finishedRow`;
  // ARCHITECTURE.md, Waits, "Each finished or cancelled task has one row"),
  // in no order: each with the end its record shows and the tasks in the
  // section `done` it stands for that match `w`'s other filters, itself where
  // it is one.  Read from the tasks' facts less their offers, unless another
  // filter asks more; with `ids`, only of the tasks under those.
  interface FinishedRow {
    readonly id: string;
    readonly ended: number;
    readonly added: number;
    readonly turn_order: number;
    readonly finished: ReadonlyArray<string>;
    // Every task in `done` it stands for, whatever the other filters.
    readonly whole: ReadonlyArray<{ readonly id: string; readonly state: TaskState }>;
  }
  const finishedRows = (w: TaskWhere) => env.snapshot(finishedRowsHere(w));
  const finishedRowsHere = (w: TaskWhere) =>
    Effect.gen(function* () {
      // A set's first page reads them again for its actions, in the same snapshot.
      const read = yield* startOf;
      const of = JSON.stringify(w);
      if (read !== undefined && lastFinished?.read === read && lastFinished.of === of)
        return lastFinished.rows;
      const rows = yield* readFinishedRows(w);
      if (read !== undefined) {
        lastFinished = { read, of, rows };
        letGo.refresh();
      }
      return rows;
    });
  let lastFinished:
    | { readonly read: number; readonly of: string; readonly rows: ReadonlyArray<FinishedRow> }
    | undefined;
  const readFinishedRows = (w: TaskWhere) =>
    Effect.gen(function* () {
      const { finishedRow: _, ids, state, ...rest } = w;
      const scope =
        ids === undefined
          ? ((yield* everyTask())?.rows ?? (yield* readLight(withLight)))
          : yield* lightOf(yield* lists.under(ids));
      const finished = scope.filter((t) => t.ended !== null && endedSection(t) === "done");
      const over = yield* lists.outermostOver(finished.map((t) => t.id));
      const standing = new Map(
        (yield* lightOf([...new Set([...over.values()].flat())]))
          .filter((t) => t.ended !== null)
          .map((t) => [t.id, t]),
      );
      // Of the ended lists, those with nothing to come.
      for (const id of yield* goingOver(new Set(standing.keys()), ids === undefined))
        standing.delete(id);
      const failed = (id: string) => standing.get(id)?.state === "failed";
      const named = ids === undefined ? undefined : new Set(ids);
      type Light = (typeof finished)[number];
      const of = new Map<string, { readonly t: Light; readonly whole: Array<Light> }>();
      for (const t of finished) {
        const above = over.get(t.id) ?? [];
        // A failed list stands in Needs you alone, so what ended under it stands for itself.
        const rows = above.every(failed)
          ? [t]
          : above.flatMap((id) => (failed(id) ? [] : [standing.get(id)]));
        for (const row of rows) {
          if (row === undefined || (named !== undefined && !named.has(row.id))) continue;
          const r = of.get(row.id) ?? of.set(row.id, { t: row, whole: [] }).get(row.id)!;
          r.whole.push(t);
        }
      }
      // Their state is read already; any other filter reads the tasks left.
      const inState = state === undefined ? undefined : new Set<string>(state);
      const left = [...of.values()].flatMap((r) =>
        r.whole.flatMap((t) => (inState?.has(t.state) === false ? [] : [t.id])),
      );
      const matching = Object.values(rest).some((x) => x !== undefined)
        ? new Set((yield* selectTasks({ ...rest, ids: left })).rows.map((r) => r.t.id))
        : inState === undefined
          ? undefined
          : new Set(left);
      if (matching !== undefined)
        for (const [id, r] of of) if (!r.whole.some((t) => matching.has(t.id))) of.delete(id);
      const last = yield* lists.lastEndsUnder([...of.keys()].filter((id) => standing.has(id)));
      return [...of.values()].map(({ t, whole }): FinishedRow => ({
        id: t.id,
        ended: Math.max(t.ended!, last.get(t.id) ?? t.ended!),
        added: t.added,
        turn_order: t.turn_order,
        finished: whole.flatMap((x) => (matching?.has(x.id) === false ? [] : [x.id])),
        whole: whole.map((x) => ({ id: x.id, state: x.state })),
      }));
    });
  // The tasks a set names, `finishedRow`'s rows included.
  const select = (w: TaskWhere) =>
    w.finishedRow === true
      ? Effect.flatMap(finishedRows(w), (rows) => selectTasks({ ids: rows.map((r) => r.id) }))
      : selectTasks(w);
  // What a set's actions reach, and how many tasks it names: the tasks
  // themselves, but for `finishedRow`'s rows the finished tasks they stand for.
  // `removed`: what its Remove reaches, for a list named by its id what the
  // list's own Remove takes (`finishedStanding`), so it never drops a list and
  // leaves its downloads; the other verbs reach that list itself, whose Retry
  // looks it up again.
  const rowsReached = (w: TaskWhere) =>
    Effect.gen(function* () {
      if (w.finishedRow !== true) {
        const { rows } = yield* selectTasks(w);
        const heads = w.ids === undefined ? [] : rows.filter((r) => r.t.headed === 1);
        const under = new Map<string, ReadonlyArray<string>>();
        for (const { t } of heads) {
          const ids = (yield* finishedStanding(t.id)).map((x) => x.id);
          if (ids.length > 0) under.set(t.id, ids);
        }
        const named = yield* withOlder(rows);
        if (under.size === 0) return { total: rows.length, rows: named, removed: named };
        const reached = yield* selectTasks({
          ids: [...new Set(rows.flatMap((r) => under.get(r.t.id) ?? [r.t.id]))],
        });
        return { total: rows.length, rows: named, removed: yield* withOlder(reached.rows) };
      }
      const named = yield* finishedRows(w);
      const ids = [...new Set(named.flatMap((r) => r.finished))];
      const rows = yield* withOlder((yield* selectTasks({ ids })).rows);
      return { total: named.length, rows, removed: rows };
    });

  // A set's actions: per verb, the tasks it applies to now, kept as a reach
  // whose ref its call writes to.  `counts` alone keeps none, for a watch
  // that sends actions only when a count changes.
  // The rows a verb would reach but for another remake of their result that
  // hasn't ended (`withOlder`'s `held`): only a verb that reads `held` leaves any.
  const leftOutBy = (rows: ReadonlyArray<{ readonly t: LightFacts; readonly f: Facts }>, v: Verb) =>
    rows.filter((r) => r.f.held === true && !v.applies(r.f) && v.applies({ ...r.f, held: false }));
  const setCounts = (w: TaskWhere) =>
    Effect.gen(function* () {
      const { total, rows, removed } = yield* rowsReached(w);
      const read = outsideCounts(w);
      const outside = read === undefined ? undefined : yield* read;
      return {
        total,
        counts:
          [
            `total:${total}`,
            ...verbs.map((v) => {
              const of = v.code === "remove" ? removed : rows;
              const left = leftOutBy(of, v).length;
              return `${v.code}:${of.filter((r) => v.applies(r.f)).length}${left > 0 ? `+${left}` : ""}`;
            }),
          ].join(",") + (outside === undefined ? "" : `;${outside}`),
        outside,
      };
    });
  // What a set's actions count beyond its own tasks, a part of `setCounts`
  // that a change to a task outside the set can move: a set named by one
  // tool's failure offers that tool's fix, which reaches every task the
  // tool failed and runs again a remake among them (`fixMarks`).  Undefined
  // for a set whose actions count its own tasks alone.
  const outsideCounts = (w: TaskWhere) => {
    const first = w.trouble?.length === 1 ? w.trouble[0] : undefined;
    if (
      first?.of !== "failure" ||
      first.about === undefined ||
      !(toolFailures as ReadonlyArray<string>).includes(first.code)
    )
      return undefined;
    return Effect.map(
      toolFailedBy(first.about),
      (set) => `${first.about}:${set.length}${set.some(remakes) ? "+remake" : ""}`,
    );
  };
  // A set named by one trouble (`where.trouble`), as a trouble's count on
  // the queue's record names it, offers that trouble's fixes too, as its
  // first task's record words them, each reaching the whole set, so only
  // that one record is read: a fix's write on its own task becomes the
  // same write, with Retry, on the set, which carries each task on as it
  // needs (below, "Retry beside a new folder").  As the verbs do, a fix
  // leaves out a remake whose Retry another remake of its result holds
  // (`withOlder`'s `held`).  A fix that only a person
  // carries out, as a sign-in, keeps no call.  A fix that is a verb's, as
  // Retry, comes with the verbs.
  // The troubles whose fix depends on nothing but the trouble, its code
  // and what it is about (a site's sign-in, a folder, a tool, the route, a
  // site's key), so one task's fix is every task's; a fix built from one
  // task's own item, as the subtitle languages it offers or the filters
  // that left it out, is that task's alone.
  const setFixable: ReadonlySet<string> = new Set([
    "sign_in",
    "preview_only",
    "page_unread",
    "turned_away",
    "blocked",
    "account_check",
    "allowance",
    "folder_full",
    "folder_offline",
    "no_connection",
    "no_answer",
    "pick_folder",
    "folder_not_shared",
    "folder_never_shared",
    "path_too_long",
    "no_downloader_on_route",
    ...toolFailures,
  ]);
  const setFixes = (
    w: TaskWhere,
    rows: ReadonlyArray<{ readonly t: LightFacts; readonly f: Facts }>,
    keep: (r: Reach) => string,
  ) =>
    Effect.gen(function* () {
      const first = w.trouble?.length === 1 ? w.trouble[0] : undefined;
      const reached = rows.filter((r) => r.f.held !== true);
      if (first === undefined || rows.length === 0 || !setFixable.has(first.code)) return [];
      type Fixed = { readonly actions?: ReadonlyArray<Obj> } | undefined;
      const state = (yield* taskRecord(rows[0]!.t.id, false))?.state as
        | { readonly failure?: Fixed; readonly wait?: { readonly hold?: Fixed } }
        | undefined;
      const fixes =
        (first.of === "failure" ? state?.failure?.actions : state?.wait?.hold?.actions) ?? [];
      const own = rows[0]!.t.id;
      const keys = new Map(reached.map((r) => [r.t.id, r.t.revision]));
      let ref: Obj | undefined;
      const setRef = () =>
        (ref ??= { _tag: "task", where: { reach: keep({ verb: "fix", keys }) } });
      // A new folder starts a task over there once a downloaded part fixed
      // its folder, which deletes that part: where the set holds such a
      // task, its write says Start over, so the action's mark and a
      // `noDelete` call see what goes (below, "Retry beside a new folder").
      // Only a task holding files can have a part that fixes its folder,
      // so the rest cost no read of their context.
      const ownItem = (call: Obj | undefined) =>
        (call?.["batch"] as ReadonlyArray<Obj> | undefined)?.find(
          (item) => (item["ref"] as Obj | undefined)?.["id"] === own,
        );
      const movesFolder = (item: Obj | undefined) =>
        ((item?.["patch"] as Obj | undefined)?.["choices"] as Obj | undefined)?.["folder"] !==
        undefined;
      let startsOver = false;
      if (fixes.some((a) => movesFolder(ownItem(a["call"] as Obj | undefined))))
        for (const r of rows) {
          if (r.t.ended !== null || !(yield* holdsFiles(r.t.id))) continue;
          const whole = yield* taskRow(r.t.id);
          if (whole === undefined) continue;
          const restart = folderRestart(
            editabilityOf(stateOf(whole), "folder", yield* ctxOf(whole)),
          );
          if (restart?.["startOver"] === true) {
            startsOver = true;
            break;
          }
        }
      return yield* Effect.forEach(
        fixes.filter((a) => !verbs.some((v) => v.code === a["code"])),
        (a) =>
          Effect.gen(function* () {
            const call = a["call"] as Obj | undefined;
            const batch = call?.["batch"] as ReadonlyArray<Obj> | undefined;
            const set =
              call === undefined || batch === undefined
                ? call
                : {
                    ...call,
                    batch: batch.map((item) => {
                      if (item !== ownItem(call)) return item;
                      const { startOver: _, ...patch } = item["patch"] as Obj;
                      const over = startsOver && movesFolder(item);
                      return {
                        ref: setRef(),
                        patch: { ...patch, retry: true, ...(over ? { startOver: true } : {}) },
                      };
                    }),
                  };
            const { deletes: _, confirm: __, unavailable: ___, ...offered } = a;
            // Its Retry runs again a remake the group holds, or one a set of
            // a tool's failures in its batch holds.
            const fix =
              set === undefined
                ? undefined
                : yield* fixMarks(
                    a,
                    set,
                    reached.map((r) => r.t.id),
                    reached.some((r) => remakes(r.t))
                      ? ((set["batch"] as ReadonlyArray<Obj> | undefined) ?? []).flatMap(
                          (item, n) => (item["ref"] === ref ? [n] : []),
                        )
                      : [],
                  );
            // A group's tool fix retries the tool's set, which holds the
            // group, so it reaches that set.
            const reach =
              fix !== undefined && toolFixes.has(String(a["code"]))
                ? {
                    count: fix.count,
                    of: (set!["batch"] as ReadonlyArray<Obj>)[toolSetAt]!["ref"],
                  }
                : { count: reached.length, of: setRef() };
            return {
              ...offered,
              ...fix?.marks,
              reach,
              // Nothing to reach, every task held by another remake of its
              // result: sent, its call would change nothing.
              ...(reach.count === 0 && set !== undefined
                ? { unavailable: "being_made" as const }
                : {}),
              ...(set === undefined ? {} : { call: set }),
            } as Obj;
          }),
      );
    });
  const setActions = (w: TaskWhere, pins?: Set<string>) =>
    Effect.gen(function* () {
      const { total, rows, removed } = yield* rowsReached(w);
      const pin = yield* settings.currentPin;
      if (pins !== undefined) unpin(pins);
      const out: Array<Obj> = [];
      for (const v of verbs) {
        const members = v.code === "remove" ? removed : rows;
        const keys = new Map(
          members.filter((r) => v.applies(r.f)).map((r) => [r.t.id, r.t.revision]),
        );
        // The tasks it would reach but for another remake of their result
        // that hasn't ended (`withOlder`'s `held`).
        const left = new Map(leftOutBy(members, v).map((r) => [r.t.id, r.t.revision]));
        if (keys.size === 0 && left.size === 0) continue;
        const refOf = (of: ReadonlyMap<string, number>) => {
          const id = randomId("r");
          if (pins === undefined) keepReach(id, { verb: v.code, keys: of });
          else {
            pinned.set(id, { verb: v.code, keys: of });
            pins.add(id);
          }
          return { _tag: "task", where: { reach: id } };
        };
        const ref = refOf(keys);
        const call =
          v.write._tag === "remove"
            ? { _tag: "remove", batch: [{ ref }] }
            : { _tag: "edit", batch: [{ ref, patch: patchOf(v, pin) }] };
        const alone =
          v.code === "remove" && keys.size === 1
            ? members.find((r) => keys.has(r.t.id))?.t
            : undefined;
        // A Retry over a set deletes where a task it reaches is an action's remake.
        const marks = deletesMarkOver(
          call,
          keys.size,
          members.some((r) => keys.has(r.t.id) && remakes(r.t)) ? { remaking: new Set([0]) } : {},
          alone !== undefined && (yield* losesFiles(alone, yield* holdsFiles(alone.id))),
        );
        out.push({
          code: v.code,
          message: actionMessage(v.code),
          reach: { count: keys.size, of: ref },
          ...(left.size === 0 ? {} : { leftOut: { count: left.size, of: refOf(left) } }),
          // Nothing to reach: sent, it would change nothing.
          ...(keys.size === 0 ? { unavailable: "being_made" as const } : {}),
          call,
          ...marks,
        });
      }
      const keep = (r: Reach) => {
        const id = randomId("r");
        if (pins === undefined) keepReach(id, r);
        else {
          pinned.set(id, r);
          pins.add(id);
        }
        return id;
      };
      return { total, actions: [...(yield* setFixes(w, rows, keep)), ...out] };
    });
  // What an ended list's record offers over the tasks under it, at any
  // depth, that haven't ended, lists still walked included: Pause, Resume
  // and Cancel, each where it applies to some, counted now.  An ended task
  // has none of these of its own.
  // Its call names them by a `where`, never a reach as a set's read gives
  // (ARCHITECTURE.md, Waits, "An ended list's record").
  const actionsUnder = (id: string, pin: number) =>
    Effect.gen(function* () {
      const under = yield* lists.unendedUnder(id);
      // Such a task's facts but its want; these verbs read no more, only
      // whether it waits quietly, as none a list added does (`quietWhere`).
      const facts = { state: "queued", pausedBy: undefined, failure: undefined } as const;
      return verbs
        .filter((v) => v.code === "pause" || v.code === "resume" || v.code === "cancel")
        .flatMap((v): ReadonlyArray<Obj> => {
          const wants = (["go", "now", "paused"] as const).filter((want) =>
            v.applies({ ...facts, want }),
          );
          const count = under.filter((u) => wants.some((w) => w === (u.want ?? "go"))).length;
          if (count === 0) return [];
          // By their wants too: a Resume leaves one given Start now alone.
          const ref = {
            _tag: "task",
            where: { origin: [id], state: ["queued", "active"], want: wants },
          };
          const call = { _tag: "edit", batch: [{ ref, patch: patchOf(v, pin) }] };
          return [
            {
              code: v.code,
              message: actionMessage(v.code),
              reach: { count, of: ref },
              call,
              ...deletesMarkOver(call, count),
            },
          ];
        });
    });
  // The tasks in the section `done` under a list, at any depth.
  const finishedUnder = (id: string) =>
    Effect.flatMap(lists.under([id]), (ids) =>
      sql.unsafe<{ id: string; state: TaskState }>(
        `SELECT t.id, t.end_state AS state FROM tasks_tasks t
         WHERE t.id IN (SELECT value FROM json_each(?)) AND ${inDoneWhere}`,
        [JSON.stringify(ids)],
      ),
    );
  // Those an ended list's task stands for (`headed`) once nothing under it is
  // to come, which its Remove then takes; none while something is.
  const finishedStanding = (id: string) =>
    Effect.flatMap(listSection(id, undefined, 1), (toCome) =>
      toCome === undefined ? finishedUnder(id) : Effect.succeed([]),
    );
  // The Remove of those `count`.  Its call names them by a `where`, as
  // `actionsUnder`'s do.
  const removeFinishedUnder = (id: string, count: number): Obj => {
    const ref = { _tag: "task", where: { under: [id], section: ["done"] } };
    const call = { _tag: "remove", batch: [{ ref }] };
    return {
      code: "remove",
      message: actionMessage("remove"),
      reach: { count, of: ref },
      call,
      ...deletesMarkOver(call, count),
    };
  };
  // A live watch's actions, read in its scope: the reaches of those it
  // sent last stay out of eviction until it sends new ones or its scope
  // ends, since its client may send any of them however many sets others
  // read.
  const liveActions = Effect.map(
    Effect.acquireRelease(
      Effect.sync(() => new Set<string>()),
      (pins) => Effect.sync(() => unpin(pins)),
    ),
    (pins) => (w: TaskWhere) => setActions(w, pins),
  );

  // ---- Writes: choices, versions, restarts, wants and removal, on one
  // task, a set or an add.

  // A want written on a list's task also goes to the unended downloads under
  // it: Pause to each not paused already, Cancel to all, and a want lifting
  // its pause to those that copied that pause (`pausedOf`).
  const writeWant = (id: string, want: TaskWant, session: Session) =>
    Effect.gen(function* () {
      const was = yield* taskRow(id);
      const at = yield* stamp;
      yield* setWant(id, want, at, session);
      // One paused by itself stays paused past the list's Resume; one the
      // list paused takes each new pause of the list's, stamp included.
      const copied = (t: TaskRow) =>
        t.want === "paused" &&
        t.want_at === was?.want_at &&
        t.want_device === was.want_device &&
        t.want_client === was.want_client;
      const reaches = (t: TaskRow) =>
        want === "cancelled"
          ? t.want !== "cancelled"
          : want === "paused"
            ? t.want !== "cancelled" && (t.want !== "paused" || copied(t))
            : was?.want === "paused" && copied(t);
      for (const u of yield* lists.under([id])) {
        if (u === id) continue;
        const t = yield* taskRow(u);
        if (t !== undefined && t.ended === null && reaches(t))
          yield* locked(u)(setWant(u, want, at, session));
      }
    });
  const setWant = (id: string, want: TaskWant, at: Micros, session: Session) =>
    Effect.gen(function* () {
      const was = yield* wantRow(id);
      yield* sql`
        UPDATE tasks_tasks SET want = ${want}, want_at = ${at}, want_device = ${session.device},
          want_client = ${session.client}, revision = revision + 1
        WHERE id = ${id}`;
      // Going, it no longer waits because it had failed (`addEarlier`).
      if (want === "go" || want === "now")
        yield* sql`DELETE FROM tasks_notices WHERE task = ${id} AND code = 'failed_before'`;
      if (want === "cancelled") yield* cancel(id);
      else {
        const t = was?.want === "now" && want === "go" ? yield* taskRow(id) : undefined;
        if (t !== undefined) yield* sendBack(t);
        yield* advanceU(id);
      }
      // Cancelled, it may leave its add nothing to pause (`addActions`).
      const t = want === "cancelled" ? yield* taskRow(id) : undefined;
      yield* hub.publishAll([
        { type: "task", key: id },
        ...(t === undefined ? [] : [{ type: "add" as const, key: t.add_key }]),
      ]);
      yield* heldMoved(was, id);
    });

  // Back in line (ARCHITECTURE.md, Waits, "Start now jumps the queue"):
  // each step of its own running past the slots that its want now readies
  // in its turn moves into its turn while a slot and the site's cap have
  // room, and keeps running; otherwise it stops, and `advance` readies it in
  // its turn, where it goes on from what it wrote.  A look-up that opens a
  // question keeps the question lane, and a list's walk's look-ups aren't
  // its own steps: both finish where they are.
  const sendBack = (t: TaskFacts) =>
    Effect.gen(function* () {
      const a = yield* addRow(t.add_key);
      if (a === undefined) return;
      for (const k of stepKeys) {
        const step = stepRef(t, k);
        if (!sites().running(step)) continue;
        if ((yield* laneOf(t, a, k)) !== "turn") continue;
        if (!(yield* sites().intoTurn(step))) yield* sites().stop(step);
      }
    });
  // The limit a task's downloads follow now, as an attempt's call asks for it.
  const speedLimitNow = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      const a = t === undefined ? undefined : yield* addRow(t.add_key);
      return t === undefined || a === undefined ? undefined : speedLimitOf(t, a)?.limit;
    }).pipe(Effect.orDie);

  // Writes a speed limit: the task `t`'s own, or the add's when `t` is absent
  // or its add's only task.  Each task whose followed limit, or whose it is,
  // that changes moves its revision, and its watchers hear.
  const writeSpeedLimit = (a: AddRow, t: TaskRow | undefined, limit: number | null) =>
    Effect.gen(function* () {
      const onAdd = t === undefined || (yield* landsOnAdd(t, a));
      const ids = onAdd
        ? (yield* sql<{ id: string }>`SELECT id FROM tasks_tasks WHERE add_key = ${a.key}`).map(
            (x) => x.id,
          )
        : yield* lists.under([t.id]);
      // Whom `speedLimitOf` gives one, as it does.
      const limits = Effect.map(
        sql.unsafe<{ readonly id: string; readonly follows: string | null }>(
          `SELECT t.id, CASE WHEN t.speed_limit IS NOT NULL THEN 'own ' || t.speed_limit
             ELSE coalesce(${speedFollows},
               'add ' || (SELECT speed_limit FROM tasks_adds WHERE key = t.add_key)) END AS follows
           FROM tasks_tasks t ${offerSaid}
           WHERE (t.ended IS NULL OR f.list = 1)
             AND t.id IN (SELECT value FROM json_each(?))`,
          [JSON.stringify(ids)],
        ),
        (rows) => new Map(rows.map((r) => [r.id, r.follows])),
      );
      const before = yield* limits;
      if (onAdd)
        yield* sql`UPDATE tasks_adds SET speed_limit = ${limit}, revision = revision + 1
          WHERE key = ${a.key}`;
      else yield* sql`UPDATE tasks_tasks SET speed_limit = ${limit} WHERE id = ${t.id}`;
      const reached = new Set(
        [...(yield* limits)].flatMap(([id, l]) => (before.get(id) === l ? [] : [id])),
      );
      // The one written hears of it whatever it follows, as an add's only
      // task whose own limit is its add's.
      if (t !== undefined) reached.add(t.id);
      yield* sql`UPDATE tasks_tasks SET revision = revision + 1
        WHERE id IN (SELECT value FROM json_each(${JSON.stringify([...reached])}))`;
      // The events alone, without `hub`'s look at each one's section, sizes
      // and lists: a limit moves none of them, and it may reach thousands.
      yield* sql.afterCommit(
        events.publishAll([
          ...[...reached].map((key) => ({ type: "task" as const, key })),
          ...(onAdd ? [{ type: "add" as const, key: a.key }] : []),
        ]),
      );
    });

  const stopAll = (id: string, epoch: number) =>
    Effect.gen(function* () {
      const d = dispatcher();
      for (const name of stepKeys) {
        const step = refOf(id, epoch, name);
        yield* d.withdraw(step);
        if (runningStep(step)) yield* stopStep(step);
      }
      yield* stopWalk(id, epoch);
    });

  // Try now (ARCHITECTURE.md, Waits, "Try now is `tryAt`"): it applies to a
  // task whose waiting step's hold Try now passes; the stamp goes with the
  // step's next offers, which the module holding it reads.
  // A task's waiting steps are its attempt epoch's ready ones (see
  // `advanceU`), read without planning it, which a set's actions, worked
  // out again on each event a watch matches, rely on.
  const waitingSteps = (t: { readonly id: string; readonly epoch: number }) =>
    dispatcher()
      .readyOf(t.id)
      .filter((step) => step.epoch === t.epoch);
  // Whether a task only waits on a hold of `codes`: every step it has
  // waiting is on one, and none runs, a walk's look-up included.
  const onlyHeldOn = (codes: ReadonlySet<string>) => (id: string) =>
    Effect.gen(function* () {
      const steps = dispatcher().readyOf(id);
      // Nearly every task answers here, with no read of its walk.
      if (!steps.every((s) => codes.has(dispatcher().lastHold(s)?.code ?? ""))) return false;
      const [first] = steps;
      return first !== undefined && !(yield* stepsAt(id, first.epoch)).some(runningStep);
    }).pipe(Effect.orDie);
  const resting = onlyHeldOn(restingHolds);
  // The tasks the lists above were last told rest, and tells them where `id`
  // does otherwise now.
  const rests = new Set<string>();
  const restingTold = (id: string) =>
    Effect.gen(function* () {
      const now_ = yield* resting(id);
      if (now_ === rests.has(id)) return;
      if (now_) rests.add(id);
      else rests.delete(id);
      yield* Effect.orDie(listsAbove(id));
    });
  const slow = onlyHeldOn(slowHolds);
  const tryable = (t: { readonly id: string; readonly epoch: number }) =>
    waitingSteps(t).some((step) => dispatcher().lastHold(step)?.tryNow === true);
  // Started (`STATE`), a step of its own running: it runs in its turn.
  // Start now, which runs a task beside the queue, then has nothing to move
  // ahead.  A step of it still waiting counts for nothing: a real
  // download's thumbnail or subtitles may wait for a look-up slot while its
  // own fetch runs, and Start now would only run them past it.  A task
  // still looked up has its download ahead of it.
  const ownStepRuns = (t: LightFacts) =>
    stateOf(t) === "active" && stepKeys.some((k) => runningStep(stepRef(t, k)));
  const tryNow = (id: string) =>
    Effect.gen(function* () {
      const at = yield* stamp;
      yield* sql`UPDATE tasks_tasks SET try_at = ${at}, revision = revision + 1 WHERE id = ${id}`;
      const t = yield* taskRow(id);
      if (t === undefined) return;
      // Each step held on what Try now passes, readied without its hold:
      // offered at once, with the new stamp.
      const tried = waitingSteps(t).filter(
        (step) => !runningStep(step) && dispatcher().lastHold(step)?.tryNow === true,
      );
      const a = yield* addRow(t.add_key);
      const walk = tried.some((step) => walkProbe(t, step)) ? yield* walkStepsOf(t) : undefined;
      if (a !== undefined)
        for (const step of tried)
          yield* dispatcher().ready(step, {
            turn: t.add_key,
            ...(yield* readiedAs(t, a, step, walk)),
          });
      yield* hub.publish({ type: "task", key: id });
    });

  // "This download takes this link" (ARCHITECTURE.md, Tasks): a file's
  // download that isn't fetching now looks `link` up next, and goes on from
  // what it holds, or stays as it was with the reason
  // (`onLinkLookedUp`).  A failed one is tried again first, and one its own
  // want pauses goes.  Its own link given again is a given one too: where its
  // site can't go on, it is refused, never started over unasked.
  const takesLink = (t: TaskFacts) =>
    !ownFile(t) || t.rework !== null
      ? Effect.succeed(false)
      : t.ended === null
        ? Effect.succeed(!runningStep(stepRef(t, "fetch")) && t.delivered === 0)
        : t.end_state === "failed"
          ? holdsFiles(t.id)
          : Effect.succeed(false);
  // `over`: the file begins again from it, by the person's press.
  const takeLink = (id: string, link: string, session: Session, over = false) =>
    Effect.gen(function* () {
      const had = yield* taskRow(id);
      if (had === undefined) return;
      if (had.ended !== null && !(yield* restart(id, session, false))) return;
      const t = yield* taskRow(id);
      if (t === undefined) return;
      // The probe it waits with, or runs, asked about another link.
      const step = stepRef(t, "probe");
      yield* dispatcher().withdraw(step);
      if (runningStep(step)) yield* stopStep(step);
      const s = linkStateOf(t);
      yield* writeLinkState(t, over ? startsOver(s, link) : personAsks(s, link));
      // As Try now: what holds its site's next request is passed once.
      yield* sql`UPDATE tasks_tasks SET try_at = ${yield* stamp}, revision = revision + 1
        WHERE id = ${id}`;
      if (t.want === "paused") yield* writeWant(id, "go", session);
      yield* hub.publish({ type: "task", key: id });
      yield* advanceU(id);
    });

  // Whether a file's download waits for a new link, its own having stopped
  // working, with none on trial and nobody having paused it.
  const awaitsLink = (t: TaskFacts) => {
    const s = linkStateOf(t);
    return (
      t.ended === null &&
      t.want !== "paused" &&
      t.quiet !== 1 &&
      ownFile(t) &&
      t.rework === null &&
      t.delivered === 0 &&
      s.stopped !== undefined &&
      s.tries === undefined
    );
  };
  // The download an added link's file may go on with instead of being fetched
  // anew: the one that waits for a new link (`awaitsLink`) and holds part of a
  // file of its very name and size, both known.  Any other download of such a
  // file is let be, and two that wait are told apart by nobody.  None for a
  // task that began already, a Retry included, was asked for as another copy,
  // or can't go on from a middle.
  const continuedBy = (t: TaskFacts) =>
    Effect.gen(function* () {
      const offer = parse<Offer>(t.offer);
      const name = offer?.file?.name;
      const size = fileSize(offer);
      const s = linkStateOf(t);
      if (
        name === undefined ||
        size === undefined ||
        offer?.file?.restarts === true ||
        t.input_index === null ||
        t.started !== null ||
        t.epoch !== 1 ||
        s.alone === true ||
        (t.link_state !== null && s.for === undefined) ||
        !ownFile(t)
      )
        return undefined;
      const a = yield* addRow(t.add_key);
      if (a === undefined) return undefined;
      const waiting: Array<TaskFacts> = [];
      for (const u of yield* readFacts(
        `${withFacts} WHERE t.id <> ? AND t.ended IS NULL
          AND json_extract(t.link_state, '$.stopped') IS NOT NULL ORDER BY t.added DESC`,
        [t.id],
      )) {
        const o = parse<Offer>(u.offer);
        if (o?.file?.name !== name || fileSize(o) !== size || !awaitsLink(u)) continue;
        if (((yield* keptBytes(u.id)) ?? 0) > 0) waiting.push(u);
      }
      const one =
        waiting.find((u) => sameItem(t, u)) ?? (waiting.length === 1 ? waiting[0] : undefined);
      return one === undefined ||
        (yield* asksCopy(t, a)) ||
        (yield* planOf(t, a, offer)).choices["duplicates"]?.value === "again"
        ? undefined
        : one;
    });
  const sameItem = (t: TaskFacts, u: TaskFacts) =>
    t.item_site === u.item_site && t.item_id === u.item_id;
  // Look-ups whose download another one makes: they leave the queue's figure,
  // which would count a task removed as done.
  const gaveWay = new Set<string>();
  // Task `id` gives way to the waiting download its link continues
  // (`continuedBy`), which its add names in its place, once its link was asked
  // whether it goes on from what that one kept: else, or where that one waits
  // no more, both stay, this one a download of its own.  The very link that
  // stopped working is that download's to ask again.
  const continueInto = (id: string, target: string): Effect.Effect<void, unknown> =>
    lockingAll(
      [id, target],
      Effect.gen(function* () {
        const t = yield* taskRow(id);
        const a = t === undefined ? undefined : yield* addRow(t.add_key);
        if (t === undefined || a === undefined) return;
        const u = yield* continuedBy(t);
        const s = linkStateOf(t);
        if (u?.id !== target || (s.for !== target && !sameItem(t, u))) {
          yield* writeLinkState(t, u === undefined ? onItsOwn(s) : asksFor(s, u.id));
          yield* hub.publish({ type: "task", key: id });
          return yield* advanceU(id);
        }
        // Recorded before the removal, as a repeat's is (`foldInto`), and once
        // the other goes on, so a wait on the add never sees it still stopped.
        yield* takeLink(target, linkNow(t), { device: a.device, client: a.client } as Session);
        yield* repeated(t, u);
        gaveWay.add(id);
        yield* removeNow(id);
        yield* hub.publish({ type: "task", key: target });
      }),
    );

  // Cancel: the running step stops, the work folder and its partial files go,
  // and the task ends cancelled; files already delivered stay.  A delivery
  // still hashing its files stops; one Library is moving is past Cancel
  // (ARCHITECTURE.md, Tasks, "Each output is delivered").  A rework's
  // replace under way finishes first, then ends the task cancelled.
  const cancel = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined || t.ended !== null) return;
      const moving = finishingMove(t);
      const d = dispatcher();
      for (const kind of stepKeys) {
        if (moving && kind === "deliver") continue;
        const step = stepRef(t, kind);
        yield* d.withdraw(step);
        if (runningStep(step)) yield* stopStep(step);
      }
      yield* stopWalk(id, t.epoch);
      if (!moving) return yield* end(id, "cancelled");
      const deliver = stepRef(t, "deliver");
      if (!runningStep(deliver) && !d.isReady(deliver))
        yield* d.ready(deliver, { turn: t.add_key, lane: "now" });
    });
  // A rework's replace that runs, of a task cancelled meanwhile: it
  // finishes before the task ends.
  const finishingMove = (t: TaskFacts) => replacing.has(t.id);

  // A tool fix on a failed task's record counts every task the tool failed
  // (`fixMarks`), so when tasks `ts` join or leave the tool's failures, the
  // others are told, and the tasks that tool ran for and failed otherwise,
  // whose Use Arroxy's own retries the set too; only when what their fixes
  // show can change: the set going between one task and more (between none
  // and some, for the latter), or between holding no remake and some.
  // `ts` is every task one change moved, after it committed: each of two
  // calls would find the other's tasks already moved, and tell no one.
  const toolSetChanged = (
    ts: ReadonlyArray<{
      readonly id: string;
      readonly failure_code: string | null;
      readonly failure_params: string | null;
      readonly rework: string | null;
    }>,
  ) =>
    Effect.gen(function* () {
      const byTool = new Map<string, Array<(typeof ts)[number]>>();
      for (const t of ts) {
        if (!(toolFailures as ReadonlyArray<string>).includes(t.failure_code ?? "")) continue;
        const tool = aboutOf(parse(t.failure_params)).about;
        if (tool !== undefined) byTool.set(tool, [...(byTool.get(tool) ?? []), t]);
      }
      for (const [tool, moved] of byTool) {
        const ids = new Set(moved.map((t) => t.id));
        const others = (yield* toolFailedBy(tool)).filter((o) => !ids.has(o.id));
        const remade = moved.some(remakes) && !others.some(remakes);
        if (others.length === 1 || remade) yield* publishTasks(others.map((o) => o.id));
        // A task the user's own tool ran for and failed otherwise counts
        // itself beside the set (`andItsTask`): what it shows changes as the
        // set goes between none and some.
        if (others.length === 0 || remade) {
          const ran = yield* sql<{ id: string }>`
            SELECT id FROM tasks_tasks WHERE end_state = 'failed' AND (
              (failure_code = 'engine_error' AND json_extract(failure_params, '$.engine') = ${tool})
              OR (failure_code = 'pass_failed' AND json_extract(failure_params, '$.tool') = ${tool}))`.pipe(
            Effect.orDie,
          );
          yield* publishTasks(ran.map((r) => r.id));
        }
      }
    });
  // A remake of `result` going again or ending holds or lets go the Retry
  // of the result's other remakes (`remake_underway`), so those a tool
  // failed leave or join the tasks its fix retries (`toolFailedBy`), with
  // `also`, the remake's own move, as one change (`toolSetChanged`).
  const remakeHeldChanged = (
    result: string,
    except: string,
    also: ReadonlyArray<Parameters<typeof toolSetChanged>[0][number]> = [],
  ) =>
    Effect.flatMap(
      sql<{
        id: string;
        failure_code: string | null;
        failure_params: string | null;
        rework: string | null;
      }>`SELECT id, failure_code, failure_params, rework FROM tasks_tasks
        WHERE end_state = 'failed' AND id <> ${except} AND json_extract(rework, '$.action') IS 1
          AND json_extract(rework, '$.result') = ${result}`,
      (held) => toolSetChanged([...also, ...held]),
    );

  // Deletes the files the task's fetches finished, for a restart that must
  // fetch them again; one that can't go now stays, and is carried.
  const dropFetched = (id: string) =>
    Effect.gen(function* () {
      const wf = yield* workFolderOf(id);
      const at = wf === undefined ? undefined : yield* workAt(wf);
      if (at?._tag !== "mounted") return;
      for (const r of yield* sql<{ path: string }>`
        SELECT DISTINCT path FROM tasks_files WHERE task = ${id} AND step = 'fetch'`)
        yield* Effect.ignore(files.remove(path.join(at.path, r.path)));
    });
  // Whether the library type picked for a task still stands as it restarts
  // at `pin`: one picked for a list is none for the video a link naming
  // both leads to as its choices are now, nor the other way.  A Mix that
  // turned out to be its video was taken as a list (`probeTook`).
  const typeKept = (t: TaskFacts, pin: number) =>
    Effect.gen(function* () {
      const r = sites().rules.recognize(inputUrl(t));
      if (r._tag !== "link" || r.names !== "both") return true;
      const a = yield* addRow(t.add_key);
      if (a === undefined) return true;
      const list = isListTask(t) || (yield* probeTook(t)) === true;
      return probed(t) && list === takesList((yield* planOf({ ...t, pin }, a)).choices, "both");
    });
  // A restart (ARCHITECTURE.md, Tasks, "A restart is a fresh attempt
  // epoch", and "The folder is fixed at `begin`"), at the current versions,
  // Library's `begin` answering for what the task already delivered.  Retry
  // carries the files its fetches finished, with what they fix, but none
  // after `short_output`: one of them may have broken off where nothing says
  // which, and carried it would fail each Retry the same way.  Start over
  // (`fresh`) stops the task and discards them, so the new epoch takes what
  // its choices give now.  The stored library type pick stays, unless the
  // link now leads to the other of its item and its list (`typeKept`).  Download
  // again (`again`) makes what the task made before another copy, which
  // `begin` no longer has as the task's own.  It answers whether it began
  // the next epoch.  It doesn't when the task is gone, or when the task is
  // an action's remake and another remake of its result began while its
  // files were cleared (the guarded write is the check): the task stays
  // ended, and what it stopped and cleared stays gone.
  const restart = (id: string, session: Session, fresh: boolean, again = false) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined) return false;
      const was = yield* wantRow(id);
      const at = yield* stamp;
      const pin = Math.max(t.pin, yield* settings.currentPin);
      if (fresh) {
        yield* stopAll(id, t.epoch);
        yield* library.abandon(id);
        yield* dropWorkFolder(id);
      } else {
        // A pass's output goes with its record; one that is a fetched file
        // as it was stays as that file.  One that can't go now (`removed`)
        // stays with its record, so the folder never holds a file no record
        // names.
        // A volume that isn't mounted keeps its records too.
        // After a short output the fetched files go too, and their records
        // below, where their files are missed.
        if (t.failure_code === "short_output") yield* dropFetched(id);
        const kept: Array<string> = [];
        const wf = yield* workFolderOf(id);
        const at = wf === undefined ? undefined : yield* workAt(wf);
        for (const r of yield* sql<{ path: string }>`
          SELECT path FROM tasks_files f WHERE task = ${id} AND step <> 'fetch'
            AND NOT EXISTS (SELECT 1 FROM tasks_files g
              WHERE g.task = f.task AND g.step = 'fetch' AND g.path = f.path)`)
          if (at?._tag !== "mounted" || !(yield* removed(path.join(at.path, r.path))))
            kept.push(r.path);
        yield* sql`DELETE FROM tasks_files WHERE task = ${id} AND (step <> 'fetch' OR complete = 0)
          AND path NOT IN (SELECT value FROM json_each(${JSON.stringify(kept)}))`;
        for (const k of yield* sql<{
          path: string;
        }>`SELECT path FROM tasks_files WHERE task = ${id}`)
          if (
            at?._tag === "mounted" &&
            !(yield* orOffline(files.exists(path.join(at.path, k.path)), true))
          )
            yield* sql`DELETE FROM tasks_files WHERE task = ${id} AND path = ${k.path}`;
        // With nothing carried the folder isn't fixed any more.
        if (!(yield* holdsFiles(id))) yield* dropWorkFolder(id);
      }
      // A choice it read as off takes what was set since: no file carried says it.
      const read = startedSteps(t)["fetch"];
      const fetchValues =
        read && Object.fromEntries(Object.entries(read).filter(([k, v]) => !isNone(k, v)));
      const started =
        !fresh && fetchValues !== undefined && (yield* holdsFiles(id))
          ? JSON.stringify({ [String(t.epoch + 1)]: { fetch: fetchValues } })
          : null;
      // A file whose bytes are carried keeps what says how to go on with them
      // too: its link is looked up again, not as a new download's.
      const goesOnFrom =
        !fresh && !again && ownFile(t) && t.fetch_data !== null && (yield* holdsFiles(id)) ? 1 : 0;
      const linkLeft: LinkState = {
        ...restartedLink(linkStateOf(t), fresh),
        ...(goesOnFrom === 1 ? { asks: true as const } : {}),
      };
      // Only an action's remake waits while another remake of its result
      // hasn't ended.
      const move = sql`
        UPDATE tasks_tasks SET epoch = epoch + 1, ended = NULL, end_state = NULL, started = NULL,
          failure_code = NULL, failure_params = NULL,
          link_state = ${Object.keys(linkLeft).length === 0 ? null : JSON.stringify(linkLeft)},
          pin = ${pin}, started_values = ${started},
          library_type = ${(yield* typeKept(t, pin)) ? t.library_type : null},
          rework = CASE WHEN ${remakesWhere()} THEN rework END,
          own_from = ${again ? t.epoch + 1 : t.own_from}, revision = revision + 1
        WHERE id = ${id} AND NOT (${remakesWhere()} AND EXISTS (
          SELECT 1 FROM tasks_tasks o WHERE o.id <> tasks_tasks.id AND o.ended IS NULL
            AND ${remakesWhere("o.rework")}
            AND json_extract(o.rework, '$.result') = json_extract(tasks_tasks.rework, '$.result')))`;
      yield* goesOnFrom === 1 ? sql.withTransaction(Effect.andThen(move, offerCarried(id))) : move;
      // A remake added while the files above went stays the one remake of its
      // result: the write above is the check, so this one stays as it was.
      if (
        (yield* sql`SELECT 1 FROM tasks_tasks WHERE id = ${id} AND epoch = ${t.epoch + 1}`)
          .length === 0
      )
        return false;
      yield* lists.restarted(id, t.epoch, t.epoch + 1);
      // What makes an ended task go again writes go (the contract's `retry`).
      if (t.ended !== null)
        yield* sql`
          UPDATE tasks_tasks SET want = 'go', want_at = ${at}, want_device = ${session.device},
            want_client = ${session.client} WHERE id = ${id}`;
      // Its add may offer Pause or Resume again (`addActions`), and a list's
      // names no list until the new epoch's walk lists one (`listTasksOf`),
      // so a watch of adds by list lets it go meanwhile.
      yield* hub.publishAll([
        { type: "task", key: id },
        { type: "add", key: t.add_key },
        // A remake going again holds its result's remake actions (`remaking`).
        ...(remakes(t) ? [{ type: "result" as const, key: resultOf(t)! }] : []),
      ]);
      yield* heldMoved(was, id);
      const left = t.end_state === "failed" ? [t] : [];
      if (remakes(t)) yield* remakeHeldChanged(resultOf(t)!, id, left);
      else yield* toolSetChanged(left);
      yield* listsAbove(id);
      yield* advanceU(id);
      return true;
    });

  // Rework: a new epoch on a done task that remakes its result's media
  // file where it is, from what the result records plus what its choices
  // change, keeping the offer and moving no pin (ARCHITECTURE.md, Library,
  // "Rework remakes").  It waits, pauses and cancels as any epoch does.
  const restartRework = (id: string, session: Session, target: ReworkOf) =>
    Effect.gen(function* () {
      const at = yield* stamp;
      yield* dropWorkFolder(id);
      const move = sql`
        UPDATE tasks_tasks SET epoch = epoch + 1, ended = NULL, end_state = NULL, started = NULL,
          failure_code = NULL, failure_params = NULL, started_values = NULL,
          rework = ${JSON.stringify(target)}, revision = revision + 1,
          want = 'go', want_at = ${at}, want_device = ${session.device},
          want_client = ${session.client}
        WHERE id = ${id}`;
      yield* sql.withTransaction(Effect.andThen(move, offerCarried(id)));
      yield* hub.publish({ type: "task", key: id });
      const t = yield* taskRow(id);
      if (t !== undefined) yield* hub.publish({ type: "add", key: t.add_key });
      // Going again, it is one more download its lists wait on.
      yield* listsAbove(id);
      yield* advanceU(id);
    });

  // Removal: a task that hasn't ended is cancelled first; the record and its
  // work folder go, the library's results and its entry decision stay.  A
  // delivery Library is moving lands on its own, the work folder going once
  // it has; a task whose rework's replace runs is cancelled as a Cancel
  // from `session` would, and removed once the replace ends.
  const removeTask = (id: string, session: Session) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined) return;
      if (t.ended !== null || !finishingMove(t)) return yield* removeNow(id);
      removing.add(id);
      // It alone: what a removed list added goes on by itself.
      yield* setWant(id, "cancelled", yield* stamp, session);
    });
  // A task its cancel leaves unended, its move to finish, goes once it ends.
  const removeNow = (id: string): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined) return;
      const was = yield* wantRow(id);
      if (env.playing !== undefined) yield* env.playing().endTask(id);
      yield* cancel(id);
      if ((yield* taskRow(id))?.ended === null) return void removing.add(id);
      yield* dropWorkFolder(id);
      // A main output Library is still delivering counts as made.
      const made =
        (yield* delivered(id, t.epoch)).some(
          (o) => o.output === "media" && o.state === "delivered",
        ) || (yield* library.deliveringResult(id));
      const up = yield* ancestorsOf(id);
      // Its list's layer stays for the entries under it; so does the profile
      // they read through it, each taking it as its own once it goes.
      const reads = entryProfileOf(t);
      if (reads !== undefined) {
        const kept = yield* sql<{ id: string }>`
          UPDATE tasks_tasks SET profile = ${reads}, profile_own = 1, revision = revision + 1
          WHERE profile_own = 0 AND id IN (SELECT d.task FROM tasks_decisions d
            WHERE d.walk_task = ${id} AND d.task IS NOT NULL)
          RETURNING id`;
        yield* publishTasks(kept.map((k) => k.id));
        // So do the entries it turned away or whose tasks are gone.
        yield* sql`UPDATE tasks_decisions SET profile = ${reads} WHERE walk_task = ${id}`;
      }
      // The speed limit they follow through it stays theirs the same way.
      const held =
        t.speed_limit ?? parse<{ readonly limit: number }>(t.speed_follows)?.limit ?? null;
      if (held !== null) {
        const kept = yield* sql<{ id: string }>`
          UPDATE tasks_tasks SET speed_limit = ${held}, revision = revision + 1
          WHERE speed_limit IS NULL AND id IN (SELECT d.task FROM tasks_decisions d
            WHERE d.walk_task = ${id} AND d.task IS NOT NULL)
          RETURNING id`;
        yield* publishTasks(kept.map((k) => k.id));
      }
      yield* lists.removing(id, made);
      // Gone before a person had it to read, it leaves what it said to the next.
      if (t.ended === null || t.quiet === 1)
        yield* sql`DELETE FROM tasks_better_told WHERE task = ${id}`;
      yield* sql`DELETE FROM tasks_tasks WHERE id = ${id}`;
      lastProgress.delete(id);
      olderKnown.delete(id);
      media().forget(id);
      // The add a removal of it is under way for goes with its last task,
      // before either's watchers hear of it.
      yield* dropAddIfDone(t.add_key);
      yield* hub.publish({ type: "task", key: id });
      yield* tellLists(up);
      // With no list left above them, what ended under it has rows of its own,
      // whatever became of the list itself: one whose retry failed at its
      // first look-up no longer reads as a list.
      const next = yield* lists.nextUnder(id);
      if (next.length > 0 && !(yield* lists.outermostOver([id])).has(id)) yield* tellLists(next);
      yield* hub.publish({ type: "add", key: t.add_key });
      yield* heldMoved(was, id);
      if (t.end_state === "failed") yield* toolSetChanged([t]);
      // A link of a paste gone, its other links' questions are read again
      // (lists.ts, `overlapsOf`).
      yield* toldPaste(t);
    });

  // Remove finished downloads (`remove_done`): while it is on, a task
  // that ended done at or after it was last turned on goes
  // REMOVE_DONE_AFTER after it ended, as its Remove would, if it is one
  // Remove takes (the verb table), not a list's, not a rework epoch (which
  // ends done even when it failed, its notice saying so), carries no
  // notice of its epoch but "site_proof_missing", and isn't seeding; a
  // failed or cancelled task stays.  No author is recorded, as for any removal.  One remover, owned
  // by Tasks, sleeps until the earliest one due; the database is its only
  // queue.  A done end, a setting's write and the start nudge it.  `ended`
  // and the setting's time are both the wall clock's (`now`), so only a
  // clock stepped back between turning it on and a task's end could keep
  // that task.  Why: old Arroxy had this switch; a notice is something the
  // user should see, which a removal would hide, but that one can stand on
  // every download of a site and asks nothing; and with the database as
  // the queue, a stop or a crash loses no removal.
  const removeVerb = verbs.find((v) => v.code === "remove")!;
  // Seeding isn't built: whoever builds it replaces this, so a task that
  // seeds after done stays while it does.
  const seeding = (_t: TaskFacts) => false;
  const goesDone = (t: TaskFacts, since: Micros) =>
    Effect.gen(function* () {
      if (t.ended === null || t.ended < since || t.end_state !== "done") return false;
      if ((t.rework !== null && !remakes(t)) || isListTask(t) || seeding(t)) return false;
      const a = yield* addRow(t.add_key);
      if (a === undefined || !removeVerb.applies(factsOf(t, a, yield* queueRow))) return false;
      const noted = yield* sql`
        SELECT 1 FROM tasks_notices WHERE task = ${t.id} AND epoch = ${t.epoch}
          AND code <> 'site_proof_missing' LIMIT 1`;
      return noted.length === 0;
    });
  const removeDoneNudge = Latch.makeUnsafe(false);
  const nudgeRemoveDone = Effect.asVoid(removeDoneNudge.open);
  // Every done task that ended at or before this was judged, removed or
  // kept for good, so a pass reads only those after it; none at the start,
  // and a setting's write starts it over.
  let removeDoneJudged: Micros | undefined;
  // One pass: removes each task due by now, under its lock and read again
  // there, and answers when the next one is due.  A removal that fails
  // leaves its task due, and the pass goes on; the next nudge tries again.
  const removeDonePass = Effect.gen(function* () {
    const since = yield* settings.removeDoneSince;
    if (since === undefined) return undefined;
    const at = yield* now;
    let judged = removeDoneJudged;
    let open = true; // every row so far judged
    // A row not judged holds the mark below its end, with any it ties.
    const hold = (ended: Micros) => {
      if (open && judged !== undefined && judged >= ended) judged = ended - 1;
      open = false;
    };
    let next: Micros | undefined;
    for (const r of yield* sql<{ id: string; ended: number }>`
      SELECT id, ended FROM tasks_tasks
      WHERE end_state = 'done' AND ended >= ${since} AND ended > ${removeDoneJudged ?? -1}
      ORDER BY ended`) {
      const due = r.ended + REMOVE_DONE_AFTER;
      if (due <= at) {
        const done = yield* locked(r.id)(
          Effect.gen(function* () {
            const t = yield* taskRow(r.id);
            const on = yield* settings.removeDoneSince;
            if (t !== undefined && on !== undefined && (yield* goesDone(t, on)))
              yield* removeTask(t.id, { device: "", client: "core" });
          }),
        ).pipe(
          Effect.as(true),
          Effect.catchCause(() => Effect.succeed(false)),
        );
        if (!done) hold(r.ended);
        else if (open) judged = r.ended;
      } else {
        hold(r.ended);
        if (next === undefined) {
          const t = yield* taskRow(r.id);
          if (t !== undefined && (yield* goesDone(t, since))) next = due;
        }
      }
    }
    removeDoneJudged = judged;
    return next;
  });
  // A failed pass waits for the next nudge, never trying again at once.
  const removeFinished: Effect.Effect<never> = Effect.forever(
    Effect.gen(function* () {
      yield* removeDoneNudge.close;
      const next = yield* removeDonePass.pipe(Effect.catchCause(() => Effect.succeed(undefined)));
      if (next === undefined) return yield* removeDoneNudge.await;
      yield* Effect.timeoutOption(
        removeDoneNudge.await,
        Duration.micros(BigInt(Math.max(0, next - (yield* now)))),
      );
    }),
  );

  // Removing an add removes each of its tasks as a task's removal does,
  // cancelling it first, then the add once no task is left: one whose files
  // are moving goes once it ends, and the add with it.  The removal is
  // stored on the add, so a start after a crash finishes it (`resumeAll`).
  const dropAddIfDone = (key: string) =>
    Effect.gen(function* () {
      const a = yield* addRow(key);
      if (
        a?.removing !== 1 ||
        (yield* sql`SELECT 1 FROM tasks_tasks WHERE add_key = ${key} LIMIT 1`).length > 0
      )
        return;
      yield* sql`DELETE FROM tasks_adds WHERE key = ${key}`;
      yield* hub.publish({ type: "add", key });
    });
  // A task's removal that takes its add along once no task of the add is
  // left: what a question's Discard before any answer beyond item or list
  // and the Remove of a quiet look-up do, so a cleared paste leaves no add
  // behind.  Decided after the removal, so two removals of an add's last
  // tasks at once still take it; a removal that waits for its files to move
  // marks the add, which goes with it.
  const removeWithAdd = (t: TaskRow, session: Session) =>
    Effect.gen(function* () {
      yield* removeTask(t.id, session);
      yield* addGoesWithLast(t);
    });
  // `t`'s add goes once `t`, being removed, is its last task.
  const addGoesWithLast = (t: TaskRow) =>
    Effect.gen(function* () {
      const left = yield* sql<{
        id: string;
      }>`SELECT id FROM tasks_tasks WHERE add_key = ${t.add_key}`;
      if (left.some((u) => u.id !== t.id)) return;
      yield* sql`UPDATE tasks_adds SET removing = 1 WHERE key = ${t.add_key}`;
      yield* dropAddIfDone(t.add_key);
    });
  const removeAdd = (key: string, expected: string | undefined, session: Session, dry: boolean) =>
    Effect.gen(function* () {
      const a = yield* addRow(key);
      const refused = (code: string, revision?: number): WriteResult => ({
        outcome: "refused",
        ...(revision === undefined ? {} : { revision: String(revision) }),
        changed: [],
        unchanged: [],
        skipped: [{ code, ids: [] }],
      });
      if (a === undefined) return refused("not_found");
      if (expected !== undefined && expected !== String(a.revision))
        return refused("changed_since", a.revision);
      const ids = (yield* tasksOfAdd(key)).map((t) => t.id);
      if (!dry) {
        yield* sql`UPDATE tasks_adds SET removing = 1 WHERE key = ${key}`;
        yield* toldOnce(
          Effect.gen(function* () {
            for (const id of ids) yield* locked(id)(removeTask(id, session));
          }),
        );
        yield* dropAddIfDone(key);
      }
      return {
        outcome: "changed",
        changed: ids,
        unchanged: [],
        skipped: [],
        paths: [],
      } satisfies WriteResult as WriteResult;
    });

  // Reset Arroxy's downloads, `t` (SQL): each that has, or stands under a list
  // that has, a row in Downloads or Done.  A link still looked up in an add
  // box, here or on another device, has none, so it stays, and so does its add.
  const resetWhere = `NOT (${quietWhere})`;
  // Those downloads, all or one (`id`), as a yes holds them.
  const removables = (id?: string) =>
    Effect.gen(function* () {
      const rows = yield* sql.unsafe<{
        id: string;
        epoch: number;
        touched: number;
        paused: number;
        link_state: string | null;
        origin: string | null;
        counts: number;
        unfinished: number;
      }>(
        `
        SELECT t.id, t.epoch, t.touched, ifnull(a.want_at, 0) AS paused, t.link_state,
          (SELECT json_object('task', d.walk_task, 'epoch', d.walk_epoch) FROM tasks_decisions d
            WHERE d.task = t.id ORDER BY d.at LIMIT 1) AS origin,
          NOT ${headedWhere} AS counts,
          t.end_state IS NOT 'done' AND EXISTS (
            SELECT 1 FROM tasks_work_folders w WHERE w.task = t.id) AS unfinished
        FROM tasks_tasks t JOIN tasks_adds a ON a.key = t.add_key
        WHERE ${id === undefined ? "" : "t.id = ? AND "}${resetWhere} ORDER BY t.id`,
        id === undefined ? [] : [id],
      );
      const queued = (yield* queueRow).want_at ?? 0;
      return rows.map((t) => {
        const from = parse<Removable["from"]>(t.origin);
        const state = parse<LinkState>(t.link_state);
        const link = state?.tries ?? state?.link;
        return {
          counts: t.counts === 1,
          unfinished: t.unfinished === 1,
          row: {
            id: t.id,
            epoch: t.epoch,
            touched: t.touched,
            paused: Math.max(t.paused, queued),
            ...(link === undefined ? {} : { link }),
            ...(from === undefined || from === null ? {} : { from }),
          } satisfies Removable as Removable,
        };
      });
    });
  // The downloads `asked` go, as Remove takes each, with what a list among them
  // adds until it goes itself.  Each is looked at once more under its lock, so
  // one that a person wrote to since stays, and goes on.  What waits is out of
  // line before anything running stops, so no download starts in the place of
  // one that went, and the links go before what their lists added, so a list
  // being read stops at once.  Answers `new` where one stayed so, or where a
  // list somebody removed left some it added since; `failed` where one can't
  // go, which holds none of the others.
  const removeAll = (asked: ReadonlyArray<Removable>, session: Session) =>
    Effect.gen(function* () {
      const shown = new Map(asked.map((t) => [t.id, t]));
      const ids = JSON.stringify([...shown.keys()]);
      const rows = yield* sql.unsafe<{ id: string; ended: number | null }>(
        `SELECT t.id, t.ended FROM tasks_tasks t
          WHERE t.id IN (SELECT value FROM json_each(?)) AND ${resetWhere}
          ORDER BY t.input_index IS NULL, t.added, t.id`,
        [ids],
      );
      for (const t of rows) if (t.ended === null) yield* dispatcher().withdrawTask(t.id);
      let failed = false;
      let stayed = false;
      // Those that went, each with its epoch then.
      const went = new Map<string, number>();
      const goes = (id: string, was?: Removable) =>
        locked(id)(
          Effect.gen(function* () {
            const now = (yield* removables(id))[0]?.row;
            const t = yield* taskRow(id);
            if (now === undefined || t === undefined) return;
            if (was === undefined ? now.touched > 0 : !asShown(was, now)) {
              stayed = true;
              return yield* advanceU(id);
            }
            yield* removeWithAdd(t, session);
            went.set(id, t.epoch);
          }),
        ).pipe(
          Effect.catchCause((c) => {
            if (Cause.hasInterruptsOnly(c)) return Effect.failCause(c);
            failed = true;
            return Effect.andThen(
              Effect.logWarning("reset: a download stays", c),
              Effect.ignore(locked(id)(advanceU(id))),
            );
          }),
        );
      // What the lists `of` (JSON) names added.
      const added = (of: Iterable<string>) =>
        Effect.map(
          sql.unsafe<{ id: string; list: string; epoch: number }>(
            `SELECT t.id, d.walk_task AS list, d.walk_epoch AS epoch
              FROM tasks_decisions d JOIN tasks_tasks t ON t.id = d.task
              WHERE d.walk_task IN (SELECT value FROM json_each(?))`,
            [JSON.stringify([...of])],
          ),
          (found) => found.filter((t) => !shown.has(t.id)),
        );
      yield* toldOnce(
        Effect.gen(function* () {
          for (const t of rows) yield* goes(t.id, shown.get(t.id));
          const tried = new Set<string>();
          for (;;) {
            const left = (yield* added(went.keys())).filter(
              (t) => !tried.has(t.id) && t.epoch === went.get(t.list),
            );
            if (left.length === 0) break;
            for (const t of left) {
              tried.add(t.id);
              yield* goes(t.id);
            }
          }
          if ((yield* added(shown.keys())).some((t) => !tried.has(t.id))) stayed = true;
          // What a signed-in account gets more of is said anew.
          yield* sql`DELETE FROM tasks_better_told WHERE task NOT IN (SELECT id FROM tasks_tasks)`;
        }),
      );
      return failed ? ("failed" as const) : stayed ? ("new" as const) : ("whole" as const);
    });
  // What `removeAll` would take, as Reset Arroxy says it: `rows`, and of them
  // `count`, a list its own downloads stand for not counted beside them, as
  // Downloads counts them; `running`, those with a step running now; and
  // `unfinished`, those with files so far.
  const removable = Effect.gen(function* () {
    const rows = yield* removables();
    const begun = yield* readFacts(
      `${withFacts} WHERE t.ended IS NULL AND t.started IS NOT NULL AND ${resetWhere}`,
    );
    return {
      rows: rows.map((t) => t.row),
      count: rows.filter((t) => t.counts).length,
      running: begun.filter(ownStepRuns).length,
      unfinished: rows.filter((t) => t.unfinished).length,
    };
  });

  // The choices an edit changed that a task can't take now: fixed by a
  // started step, by its downloaded part, or by what it delivered.
  const notMadeOf = (state: TaskState, keys: ReadonlyArray<string>, ctx: Ctx) =>
    keys.flatMap((key): ReadonlyArray<NotMade> => {
      // A list's own files keep what they were made with, whatever the
      // tasks under it take.
      const own = ctx.list?.files === true && listFileChoice(key) && isBuilt(key);
      const e = own ? ownEditability(state, key, ctx) : editabilityOf(state, key, ctx);
      return e?.code === "fixed"
        ? [{ key, why: e.params.why, ...(own ? { output: "list_files" as const } : {}) }]
        : [];
    });

  // Where a layer of choices lives: an add's, or a task's own (a list
  // task's in lists.ts).
  type LayerAt = { readonly add: string } | { readonly task: string };
  // A layer of choices and its markers, as a write leaves them.
  const writeLayer = (to: LayerAt, after: Obj, saved: Saved | undefined) =>
    Effect.gen(function* () {
      const at = yield* stamp;
      const json = Object.keys(after).length === 0 ? null : JSON.stringify(after);
      const when = json === null ? null : at;
      const marks = saved === undefined ? null : JSON.stringify(saved);
      if ("add" in to) {
        yield* sql`UPDATE tasks_adds SET choices = ${json}, choices_at = ${when}, saved = ${marks},
          revision = revision + 1 WHERE key = ${to.add}`;
        // Each of its tasks reads this layer, so each moves on with it: a
        // question's answer read before this write is stale, and a client
        // that waits to see the write in the tasks it reached sees it.
        yield* sql`UPDATE tasks_tasks SET revision = revision + 1 WHERE add_key = ${to.add}`;
        yield* hub.publish({ type: "add", key: to.add });
      } else if ((yield* lists.layerOf(to.task)).home) {
        yield* lists.setLayer(to.task, json === null ? undefined : after, marks, at);
        yield* sql`UPDATE tasks_tasks SET revision = revision + 1 WHERE id = ${to.task}`;
        yield* listsAbove(to.task);
      } else {
        yield* sql`UPDATE tasks_tasks SET choices = ${json}, choices_at = ${when}, saved = ${marks},
          revision = revision + 1 WHERE id = ${to.task}`;
        yield* listsAbove(to.task);
      }
    });

  // The keys a write of `write` over `before` changes: those whose value
  // changes, and those whose marker it drops, which are the
  // download's own again.  `readingFor(r)`: the subset whose value changes
  // for a task reading as `r`, as its started steps judge them.
  const writeOf = (before: Obj, given: Obj | null, saved: Saved | undefined) => {
    const write = edited(before, given);
    const after = applyPatch(before, write);
    const left = unmarked(saved, writtenKeys(before, write));
    const freed = Object.keys(saved ?? {}).filter((k) => left?.[k] === undefined);
    const changed = changedKeys(before, after);
    return {
      after,
      saved: left,
      keys: [...new Set([...changed, ...freed])],
      readingFor: (r: LayerReader) => [
        ...new Set([...changed, ...freed.filter((k) => savedFor(saved?.[k], r))]),
      ],
    };
  };
  // A choices write the core built from the values it read, such as
  // Update's Undo restating the choices it saved: stale when one of
  // the reviewed keys holds another value on the layer now, or no longer
  // the marker the row names, which a later write dropped or a later
  // Update replaced.
  const reviewStale = (layer: OwnLayer, review: ChoicesReview | undefined) =>
    (review ?? []).some(
      (v) =>
        !same(layer.values?.[v.choice], v.before) ||
        (v.saved !== undefined &&
          (layer.saved?.[v.choice]?.layer !== v.saved.layer ||
            layer.saved[v.choice]?.version !== v.saved.version)),
    );

  // A task's own layer of choices, or its add's when it is the add's only
  // task.  An edit to the library type, set or unset, clears the stored
  // pick, so the type is picked again.
  // `readers`: for a list's task, also the tasks under it that can't take
  // what the edit changes, worked out with the task's own verdicts in one
  // pass over them.
  // What this task's item can't take of the values its own layers give
  // once `own` is written (`Plan.refused`), among the keys an edit sets:
  // before the offer is known, only what the kind alone says.
  // `refusedBy`: the last one `verdicts` found per task, which the write
  // reports with its params.
  const refusedBy = new Map<string, Refusal>();
  const refusalOf = (
    t: TaskFacts,
    a: AddRow,
    own: OwnLayers,
    keys: ReadonlyArray<string>,
  ): Effect.Effect<Refusal | undefined, unknown> =>
    Effect.gen(function* () {
      const plan = resolve(yield* layersOf(t, a, { own }), parse<Offer>(t.offer), knownOf(t, a));
      return keys.map((k) => plan.refused?.[k]).find((r) => r !== undefined);
    });
  // Exact formats written record the sound tracks they take as the
  // download's sound tracks, unless the write sets those itself, so its
  // choices say which tracks it takes rather than the rule they replace.
  const withSoundTracks = (write: Obj | null, offer: Offer | undefined): Obj | null => {
    const formats = write?.["quality.formats"];
    if (write === null || !Array.isArray(formats) || offer === undefined) return write;
    const set = write["soundTracks"];
    if (set !== undefined && set !== "accepted") return write;
    const tracks = soundTracksOf(formats as ExactFormats, offer);
    return tracks === undefined ? write : { ...write, soundTracks: tracks };
  };
  // Whether a write of choices would make an unended remake another sort
  // than its add fixed: a choice outside packaging, or a loudness that
  // rewrites the sound (`loudness`, the value it sets, if it sets one).
  const movesOutcome = (
    t: TaskFacts,
    notMade: ReadonlyArray<NotMade>,
    keys: ReadonlyArray<string>,
    loudness: unknown,
  ) =>
    remakes(t) &&
    stateOf(t) !== "done" &&
    (notMade.some((n) => n.why === "outcome") ||
      (keys.includes("loudness") && rewritesSound(loudness)));
  const writeTaskChoices = (
    t: TaskFacts,
    a: AddRow,
    write: Obj | null,
    dry: boolean,
    readers = false,
  ) =>
    Effect.gen(function* () {
      const { at: layer, layer: here } = yield* ownLayerOf(t, a);
      const stored = {
        add: addLayerOf(a),
        task: layer === "task" ? here : yield* storedLayerOf(t.id, t),
      };
      const w = writeOf(
        here.values ?? {},
        withSoundTracks(write, parse<Offer>(t.offer)),
        here.saved,
      );
      const { after, keys } = w;
      // The task's own layers once written, for what they would resolve to.
      const own: OwnLayers = {
        ...stored,
        [layer]: { values: nonEmpty(after), saved: w.saved },
      };
      if (keys.length === 0)
        return {
          applied: false,
          layer,
          keys,
          moved: keys,
          own,
          notMade: [] as Array<NotMade>,
          readers: [],
        };
      // A none written over layers that set nothing is stored, and leaves
      // what the choice resolves to as it was: no value.
      const offer = parse<Offer>(t.offer);
      const quiet = keys.filter((k) => isNone(k, after?.[k]));
      const was =
        quiet.length === 0 ? {} : resolve(yield* layersOf(t, a), offer, knownOf(t, a)).choices;
      const moved = keys.filter((k) => !quiet.includes(k) || was[k] !== undefined);
      const reading = w.readingFor({ profile: profileOf(t, a), pin: t.pin });
      const under = isListTask(t) ? yield* readersOn(t, a, keys, readers) : undefined;
      const notMade = notMadeOf(
        stateOf(t),
        reading,
        yield* ctxOf(
          t,
          under === undefined
            ? {}
            : { list: yield* listCtxOf(t, a, [...new Set([...keys, ...reading])], under.takes) },
        ),
      );
      if (!dry) {
        yield* writeLayer(layer === "add" ? { add: a.key } : { task: t.id }, after, w.saved);
      }
      return { applied: true, layer, keys, moved, own, notMade, readers: under?.keeps ?? [] };
    });

  // ---- Names after `begin` (ARCHITECTURE.md, Library, "Library owns every
  // file name"): the folder is fixed, so a
  // change that reaches a begun task's names is checked against it.

  // Whether the names the task's layers give at `at`, kept names aside,
  // fit its fixed folder; true for a task not begun, ended, or whose names
  // its delivery fixed.
  const namesFit = (
    t: TaskFacts,
    a: AddRow,
    at: { readonly pin?: number; readonly profile?: string; readonly own?: OwnLayers },
  ) =>
    Effect.gen(function* () {
      const offer = parse<Offer>(t.offer);
      if (t.ended !== null || t.wf === null || t.wf_folder === null || offer === undefined)
        return true;
      if ("deliver" in startedSteps(t)) return true;
      const origin = yield* originLists(t.id);
      const plan = resolve(yield* layersOf(t, a, { ...at, noKept: true }), offer, {
        ...knownOf(t, a),
        ...(origin.length === 0 ? {} : { origin }),
      });
      const placed = yield* library.placeOf({
        folder: t.wf_folder,
        libraryType: t.wf_type ?? plan.libraryType.value,
        ...(plan.under === undefined ? {} : { under: plan.under }),
        name: plan.name,
        work: (yield* workPathOfFacts(t))!,
        ...(plan.split === undefined ? {} : { split: true as const }),
      });
      return placed._tag === "fits";
    });

  // A change that reaches a begun task's names (an add's choices, a pin or
  // a profile) whose names can't fit its fixed folder: the task keeps the
  // names it has, as the core's started value with the source they had,
  // which only a restart drops; the change itself is made.  `kept` when it
  // keeps them now, `fits` when they fit or were kept before.  `moved`: the
  // task as a write of its own profile leaves it, judged in its place.
  const keepNames = (
    t: TaskFacts,
    a: AddRow,
    at: {
      readonly pin?: number;
      readonly profile?: string;
      readonly own?: OwnLayers;
      readonly moved?: TaskFacts;
    },
    dry: boolean,
  ) =>
    Effect.gen(function* () {
      // Every level's names, which together make the path.
      if (Object.keys(keptOf(t)).some(namesPath) || (yield* namesFit(at.moved ?? t, a, at)))
        return "fits" as const;
      if (!dry) {
        const names: Array<readonly [string, Kept[string]]> = pathChoices(yield* planOf(t, a)).map(
          ([k, c]) => [k, { value: c.value, source: c.source }] as const,
        );
        // No name typed before: an empty one keeps the pattern's.
        if (
          at.own?.add?.values?.["fileName"] !== undefined &&
          !names.some(([k]) => k === "fileName")
        )
          names.push(["fileName", { value: { text: "" }, source: "automatic" }]);
        if (names.length > 0) {
          const steps = startedSteps(t);
          yield* writeStarted(t.id, t.epoch, {
            ...steps,
            [KEPT]: {
              ...keptOf(t),
              ...Object.fromEntries(names),
            },
          });
        }
      }
      return "kept" as const;
    });
  const tooLong = (t: TaskFacts): Outcome => ({
    _tag: "skipped",
    code: "path_too_long",
    params: { path: t.wf_folder ?? "" },
  });
  const keptNotice = (ids: ReadonlySet<string>, at: Micros) =>
    noticeOf("path_too_long", { count: ids.size, of: idsRef([...ids]) }, at);

  const versionPaths = (older: ReadonlyArray<OlderLayer>): ReadonlyArray<Path> => [
    ...older.map((l): Path => [
      "versions",
      l.layer,
      ...(l.profile === undefined ? [] : [l.profile]),
      ...(l.libraryType === undefined ? [] : [l.libraryType]),
    ]),
    ...[...new Set(older.flatMap((l) => l.choices))].map((k): Path => ["choices", k]),
  ];

  // Use current versions on one unended task, up to `to`: only one an
  // older version would change, naming each layer and choice it moves.
  const moveToCurrent = (t: TaskFacts, a: AddRow, to: number, dry: boolean) =>
    Effect.gen(function* () {
      const o = yield* olderOf(t, a, to);
      if (o.older.length === 0) return undefined;
      if (!dry) {
        yield* sql`UPDATE tasks_tasks SET pin = max(pin, ${o.target}), revision = revision + 1
          WHERE id = ${t.id}`;
        const moved = (yield* taskRow(t.id)) ?? { ...t, pin: Math.max(t.pin, o.target) };
        olderKnown.set(t.id, (yield* olderOf(moved, a)).older.length > 0);
      }
      return { paths: versionPaths(o.older), fixed: o.fixed };
    });

  type Verdict = "apply" | "unchanged" | SkipCode;
  // Why each task's last rework verdict refused it, and the target it found.
  const reworkWhy = new Map<string, string>();
  const reworkTarget = new Map<string, ReworkOf>();
  // Whether a rework can run on a done task: its result's media file there
  // and unchanged, and something for it to remake once the patch's choices
  // apply; a cut asked of a result already cut is refused.
  const reworkCheck = (p: TaskPatch, t: TaskFacts, a: AddRow, state: TaskState) =>
    Effect.gen(function* () {
      type Check =
        | { readonly verdict: "not_settable" | "not_ended" }
        | { readonly verdict: "rework_refused"; readonly why: string }
        | { readonly verdict: "apply"; readonly target: ReworkOf };
      if (state !== "done")
        return {
          verdict: isEnded(state) ? ("not_settable" as const) : ("not_ended" as const),
        } satisfies Check as Check;
      if ((p.rework ?? []).some((o) => o !== "media"))
        return { verdict: "not_settable" as const } satisfies Check as Check;
      const refused = (why: string) =>
        ({ verdict: "rework_refused" as const, why }) satisfies Check as Check;
      const result = (yield* delivered(t.id, t.epoch)).find(
        (o) => o.output === "media" && o.state === "delivered",
      )?.result;
      const offer = parse<Offer>(t.offer);
      if (result == null || offer === undefined) return refused("not_found");
      const r = yield* library.reworkable(result, t.id);
      if (r._tag === "refused") return refused(r.why);
      const target: ReworkOf = {
        outputs: p.rework ?? ["media"],
        result,
        parts: r.parts,
        record: r.record,
        kind: r.kind,
        ...(r.codec === undefined ? {} : { codec: r.codec }),
        hash: r.hash,
      };
      {
        const c =
          p.choices === undefined
            ? undefined
            : yield* writeTaskChoices(t, a, splitChoices(p.choices).write, true);
        // What the done epoch's steps started with gives way: a rework
        // makes the change the task's choices ask for now.
        const {
          started: _started,
          startedSources: _sources,
          ...layers
        } = yield* layersOf(t, a, c === undefined ? {} : { own: c.own });
        const plan = resolve(layers, offer, knownOf(t, a));
        const needs = reworkNeeds(plan, offer, target);
        if (!needs.changes) return refused(needs.cutAgain ? "cut" : "nothing");
      }
      return { verdict: "apply" as const, target } satisfies Check as Check;
    });
  // `reworkCheck`, recording why it refused and the target it found for the
  // edit that runs under the task's lock; a plan, which holds none, calls
  // `reworkCheck` and records nothing.
  const reworkVerdict = (p: TaskPatch, t: TaskFacts, a: AddRow, state: TaskState) =>
    Effect.gen(function* () {
      reworkWhy.delete(t.id);
      reworkTarget.delete(t.id);
      const c = yield* reworkCheck(p, t, a, state);
      if (c.verdict === "rework_refused") reworkWhy.set(t.id, c.why);
      if (c.verdict === "apply") reworkTarget.set(t.id, c.target);
      return c.verdict;
    });
  // A list's answer, once its choices are written and its round closed: what
  // it set of what the walk reads is the walk's from now on, as if read when
  // it started, and a walk whose screen read live while its question asked
  // which entries takes every value as it stands now (`fixScreen`); its walk
  // decides the page (lists.ts), and the probes the answer made needless
  // stop.  `setsHowMany`: a how-many answer, whose count the choices carry;
  // `asked`: what its question asked of the entries before the write.
  const answerList = (
    id: string,
    keys: ReadonlyArray<string>,
    pick: Obj,
    setsHowMany: boolean,
    asked: EntriesAsked | undefined,
  ) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      const a = t === undefined ? undefined : yield* addRow(t.add_key);
      if (t === undefined || a === undefined) return;
      const steps = startedSteps(t);
      if (Object.keys(steps).some((k) => walkReaders.has(k as Reader))) {
        const plan = yield* answeredPlan(t, a, keys);
        const read: Record<string, unknown> = {
          ...(steps["screen"] ?? startedValues(plan, "screen")),
        };
        // A key the answer unset with nothing beneath it reads as unset.
        for (const k of keys)
          if (readerStep(k) === "screen") {
            const v = plan.choices[k]?.value;
            if (v === undefined) delete read[k];
            else read[k] = v;
          }
        yield* writeStarted(t.id, t.epoch, { ...steps, screen: read });
      }
      const stop = yield* lists.answer(id, pick as ListPick, setsHowMany, asked);
      for (const s of stop) if (runningStep(s)) yield* stopStep(s);
    });
  // Task `t`'s plan once an answer that writes `keys` is written, its own
  // layers being `own` (as stored when not given): the screen's started
  // values of those keys give way to what the layers now say.
  const answeredPlan = (t: TaskFacts, a: AddRow, keys: ReadonlyArray<string>, own?: OwnLayers) =>
    Effect.gen(function* () {
      const { started, ...layers } = yield* layersOf(t, a, own === undefined ? {} : { own });
      const kept = Object.entries(started ?? {}).filter(
        ([k]) => !(keys.includes(k) && readerStep(k) === "screen"),
      );
      return resolve(
        kept.length === 0 ? layers : { ...layers, started: Object.fromEntries(kept) },
        parse<Offer>(t.offer),
        knownOf(t, a),
      );
    });
  // The choices an answer whose patch holds `choices` sets on task `t`'s
  // own layer (`ownLayerOf`) as it stands, so read it before the write.  A
  // `null` patch unsets every choice: each the layer held (`writtenKeys`),
  // and `"*"` for all the rest, so a clear decides the task even when the
  // layer held item or list alone (`decidesTask`).  `"*"` as a choice,
  // Interactive's marker, is no key an answer writes.
  const answerWrites = (t: TaskRow, a: AddRow, choices: Obj | null | undefined) =>
    Effect.map(ownLayerOf(t, a), (own) => [
      ...writtenKeys(own.layer.values ?? {}, choices === undefined ? {} : choices).filter(
        (k) => k !== "*",
      ),
      ...(choices === null ? ["*"] : []),
    ]);
  // An answer with no pick that writes item or list alone: it closes the
  // question's round without answering the walk's own question, so it asks no
  // size, refuses no pick and starts nothing (`decidesTask`).
  const keepsWalk = (keys: ReadonlyArray<string>, pick: Obj) =>
    !decidesTask(keys) && Object.keys(pick).length === 0;
  // An answer whose patch holds `choices`, not yet written, as list task
  // `t`'s answer size reads it (`lists.answerSize`): those choices as its
  // walk reads them once written (`walkContext`), over its layers with the
  // patch on the one its answers land in, the screen's started values of
  // those keys giving way (`answerList`); and what an entry it gives a
  // profile would make, under that profile and the choices it changes.
  const answerDraft = (t: TaskFacts, choices: Obj | null | undefined) =>
    Effect.gen(function* () {
      const maker = (profile: string) =>
        entryMakerOf(t.id, profile, choices === undefined ? {} : choices);
      const a = yield* addRow(t.add_key);
      if (a === undefined) return { choices: {}, maker };
      const keys = yield* answerWrites(t, a, choices);
      if (keys.length === 0) return { choices: {}, maker };
      const own = yield* draftedOwn(t, a, yield* landsOnAdd(t, a), choices);
      const plan = yield* answeredPlan(t, a, keys, own);
      const drafted = Object.fromEntries(
        keys.flatMap((k) => (k === "*" ? [] : [[k, plan.choices[k]] as const])),
      );
      return { choices: drafted, maker };
    });
  // Whether every profile a list's answer names is one the user has.
  const profilesKnown = (pick: Obj) => Effect.map(goneProfiles(pick), (g) => g.size === 0);
  // The profiles a list's answer names, for all of its entries or for some,
  // that the user doesn't have.
  const goneProfiles = (pick: Obj) =>
    Effect.gen(function* () {
      const gone = new Set<string>();
      const named = [
        ...(typeof pick["profile"] === "string" ? [pick["profile"]] : []),
        ...((pick["profiles"] ?? []) as ReadonlyArray<{ readonly profile: string }>).map(
          (p) => p.profile,
        ),
      ];
      for (const key of named)
        if (!gone.has(key) && (yield* settings.used(key, 0))?.state !== "active") gone.add(key);
      return gone;
    });
  // The size a list's answer (`pick`, about the question `q`, beside the
  // patch's `choices`) or its Download the rest (`rest`) keeps,
  // when that size asks the person's yes and the write's yes doesn't cover
  // it (`sizeCovered`; ARCHITECTURE.md, Contract and handshake): the
  // verdict's `size_unconfirmed` and the skip's params alike.  A walk it
  // can't read asks, as an unknown size.
  // A pick that keeps none of the page, as Discard after an answer does,
  // never asks.
  const sizeAsks = (
    t: TaskFacts,
    w:
      | {
          readonly pick: ListPick;
          readonly q: ListQuestion;
          readonly choices: Obj | null | undefined;
        }
      | { readonly rest: { readonly entry?: string; readonly sizeOk?: SizeOk } },
  ) =>
    Effect.gen(function* () {
      const ok = ("pick" in w ? w.pick : w.rest).sizeOk;
      if (ok === true) return undefined;
      const c = yield* walkContext(t.id);
      const size: Size =
        c === undefined
          ? { known: false, ask: true }
          : "pick" in w
            ? yield* lists.answerSize(c, w.q, w.pick, yield* answerDraft(t, w.choices))
            : yield* lists.restSize(c, w.rest.entry);
      return size.ask === true && !sizeCovered(ok, size) ? size : undefined;
    });
  // What each part of a patch would do to a task as it is now, keyed by the
  // patch's field, in the order the write applies them (`parts`); `tq`, the
  // question its answer is about.  `size`: the size behind a
  // `size_unconfirmed` part, its answer's before its Download the rest's,
  // which the write reports, so the size refused is the size counted.
  const verdicts = (
    p: TaskPatch,
    t: TaskFacts,
    a: AddRow,
    q: QueueRow,
    tq: TaskQuestion | undefined,
  ) =>
    Effect.gen(function* () {
      const f = factsOf(t, a, q);
      const out = new Map<keyof TaskPatch, Verdict>();
      let size: Size | undefined;
      // A size verdict: `size_unconfirmed` when the size asks (`sizeAsks`).
      const sizeVerdict = (asks: Size | undefined): Verdict => {
        if (asks === undefined) return "apply";
        size ??= asks;
        return "size_unconfirmed";
      };
      if (p.remove === true)
        return { parts: new Map([["remove", "apply" as Verdict]]), size: undefined };
      if (p.choices !== undefined) {
        const write = splitChoices(p.choices).write;
        const c = yield* writeTaskChoices(t, a, write, true);
        // Only a value the edit sets is refused, never one it unsets.
        const setting = c.keys.filter((k) => write !== null && gives(k, write[k]));
        const refused = c.applied ? yield* refusalOf(t, a, c.own, setting) : undefined;
        refusedBy.delete(t.id);
        if (refused !== undefined) refusedBy.set(t.id, refused);
        out.set(
          "choices",
          !c.applied
            ? "unchanged"
            : movesOutcome(t, c.notMade, c.keys, write?.["loudness"])
              ? "outcome_fixed"
              : refused !== undefined
                ? refused.code
                : c.keys.some(namesPath) && !(yield* namesFit(t, a, { own: c.own }))
                  ? "path_too_long"
                  : "apply",
        );
      }
      // A profile of its own: only on a task with a layer of its own.
      const profile = p.profile;
      if (profile !== undefined)
        out.set(
          "profile",
          (yield* landsOnAdd(t, a))
            ? "not_settable"
            : t.profile_own === 1 && profile === t.profile
              ? "unchanged"
              : (yield* settings.used(profile, 0))?.state !== "active"
                ? "not_found"
                : "apply",
        );
      // Back to its list's, its site's or its add's profile: nothing to do
      // for a task that reads one already, an add's only task included.
      if (p.inheritProfile === true)
        out.set("inheritProfile", followChanges(t) ? "apply" : "unchanged");
      // Take its skipped entries again: an ended list task whose walks
      // turned entries away `wrong_kind`; unchanged while adds earlier
      // presses made still take them all.
      if (p.again !== undefined)
        out.set(
          "again",
          !isListTask(t) || !isEnded(f.state) || (yield* lists.wrongKindOf(t.id)).length === 0
            ? "not_settable"
            : (yield* lists.wrongKindLeft(t.id)).length === 0
              ? "unchanged"
              : "apply",
        );
      // A tick: only a quiet look-up's.
      if (p.ticked !== undefined)
        out.set(
          "ticked",
          f.quiet !== true || !(yield* isPaste(t.add_key))
            ? "not_settable"
            : (f.unticked === true) === !p.ticked
              ? "unchanged"
              : "apply",
        );
      // A question's answer: refused while the question is pending; with
      // no question left, nothing to close; a list's, when it names
      // entries it can't (`pickRefusal`).
      // A list's answer, and Download the rest, whose size asks the
      // person's yes, without it (`sizeAsks`).
      if (p.pick !== undefined) {
        const q = tq?.asked;
        const why =
          tq?.list === undefined
            ? undefined
            : yield* lists.pickRefusal(tq.list.q, p.pick as ListPick);
        out.set(
          "pick",
          q === undefined
            ? "unchanged"
            : q.pending
              ? "question_pending"
              : keepsWalk(yield* answerWrites(t, a, p.choices), p.pick)
                ? "apply"
                : why !== undefined
                  ? "pick_refused"
                  : !(yield* profilesKnown(p.pick))
                    ? "not_found"
                    : tq?.list === undefined
                      ? "apply"
                      : sizeVerdict(
                          yield* sizeAsks(t, {
                            pick: p.pick as ListPick,
                            q: tq.list.q,
                            choices: p.choices,
                          }),
                        ),
        );
      }
      // Download the rest: of a list the walk of the task's question names.
      if (p.rest !== undefined) {
        const c = (yield* walksList(t, a)) ? yield* walkContext(t.id) : undefined;
        out.set(
          "rest",
          c === undefined || !(yield* lists.hasRest(c, p.rest.entry))
            ? "not_settable"
            : !live(f) && p.retry !== true
              ? "ended"
              : sizeVerdict(yield* sizeAsks(t, { rest: p.rest })),
        );
      }
      // A look: only while a which-entries question is open past its
      // first page, and never beside what ends or restarts that question.
      if (p.list !== undefined) {
        const q = (yield* questionOfTask(t, a, yield* planOf(t, a)))?.list?.q;
        out.set(
          "list",
          p.pick !== undefined || p.retry === true || p.startOver === true
            ? "not_settable"
            : q?.pending === true
              ? "question_pending"
              : q?.entries?._tag === "which"
                ? "apply"
                : "no_question",
        );
      }
      // A task cancelled while its files move reads as ended to every
      // write but the removal and the cancel itself.
      const ended = !live(f);
      if (p.versions !== undefined) {
        const o = ended ? undefined : yield* olderOf(t, a, p.versions.to);
        out.set(
          "versions",
          o === undefined ? "ended" : o.older.length === 0 ? "unchanged" : "apply",
        );
      }
      // One restart at a time, Retry first, and no want or Try now beside
      // one: the restart decides what the task wants.  A rework is a Retry
      // of a done task that remakes what its result's file needs.
      if (p.retry === true)
        out.set(
          "retry",
          p.rework !== undefined
            ? yield* reworkVerdict(p, t, a, f.state)
            : isEnded(f.state)
              ? // An ended remake goes again only while no other remake of
                // its result hasn't ended, as an add of one (`remake_underway`).
                remakes(t) && (yield* remakingOf(resultOf(t)!, t.id)) !== undefined
                ? "remake_underway"
                : "apply"
              : "not_ended",
        );
      else if (p.rework !== undefined) out.set("rework", "not_settable");
      if (p.startOver === true)
        out.set(
          "startOver",
          p.retry === true
            ? "not_settable"
            : replacing.has(t.id)
              ? "started"
              : !(yield* holdsFiles(t.id))
                ? "not_settable"
                : remakes(t) && (yield* remakingOf(resultOf(t)!, t.id)) !== undefined
                  ? "remake_underway"
                  : "apply",
        );
      const restarting = p.retry === true || p.startOver === true;
      // Only with a restart that applies: beside one that is skipped, as a
      // Retry of a task that hasn't ended is, it changes nothing.
      if (p.signedIn === true)
        out.set(
          "signedIn",
          restarting && (out.get("retry") === "apply" || out.get("startOver") === "apply")
            ? "apply"
            : "not_settable",
        );
      if (p.tryAt === true) {
        const v: Verdict = restarting
          ? "not_settable"
          : ended
            ? "ended"
            : tryable(t)
              ? "apply"
              : "not_settable";
        out.set("tryAt", v);
      }
      if (p.newLink !== undefined)
        out.set(
          "newLink",
          restarting || !(yield* takesLink(t))
            ? t.end_state === "done"
              ? "ended"
              : "not_settable"
            : takings([{ _tag: "link", url: p.newLink }])[0]?._tag !== "kept"
              ? "ignored_input"
              : "apply",
        );
      if (p.want !== undefined && restarting) out.set("want", "not_settable");
      else if (p.want !== undefined) {
        // A task still looked up isn't cancelled, as Cancel doesn't apply
        // to it (`verbs`): its Remove clears it from its paste.
        if (p.want === "cancelled")
          out.set(
            "want",
            f.state === "cancelled" || isCancelling(f)
              ? "unchanged"
              : isEnded(f.state)
                ? "ended"
                : f.quiet === true
                  ? "not_settable"
                  : "apply",
          );
        else if (ended) out.set("want", "ended");
        else {
          // Judged on its effect: the task's own want and what pauses it after.
          const after = pausedBy(
            { want: p.want, at: Number.MAX_SAFE_INTEGER },
            { want: a.want, at: a.want_at },
            { want: q.want, at: q.want_at },
          );
          out.set("want", p.want === f.want && after === f.pausedBy ? "unchanged" : "apply");
        }
      }
      // A list's task takes one once ended too, for the tasks that follow it,
      // and any ended task beside a restart that applies.
      if (p.speedLimit !== undefined) {
        const own = (yield* landsOnAdd(t, a)) ? a.speed_limit : t.speed_limit;
        out.set(
          "speedLimit",
          ended &&
            !isListTask(t) &&
            out.get("retry") !== "apply" &&
            out.get("startOver") !== "apply"
            ? "ended"
            : p.speedLimit === own
              ? "unchanged"
              : "apply",
        );
      }
      return { parts: out, size };
    });
  const overall = (vs: ReadonlyArray<Verdict>): Verdict =>
    vs.includes("apply") ? "apply" : (vs.find((v) => v !== "unchanged") ?? "unchanged");

  // The service's own `add`, which the service fills once, when it is built
  // (`addLate = service.add`).  The `again` edit, which makes an add as a
  // client's add does, is its only reader.
  let addLate:
    | ((
        p: {
          readonly inputs: ReadonlyArray<{ readonly _tag: string; readonly url?: string }>;
          readonly profile?: string;
          readonly choices?: Obj;
          readonly facts?: Obj;
        },
        session: Session,
      ) => Effect.Effect<AgainMade, unknown>)
    | undefined;
  type AgainMade = {
    readonly _tag: string;
    readonly key?: string;
    readonly skipped?: ReadonlyArray<{ readonly code: string; readonly params?: Obj }>;
  };
  // Why the `again` edit's new add made nothing, as the edit's skip: its one
  // input refused (`ignored_input`, with the input's reason, as `add`
  // reports it), else `not_settable`.  Undefined when it was made.
  const againRefusal = (
    made: AgainMade,
  ): { readonly code: SkipCode; readonly params?: Obj; readonly path: Path } | undefined => {
    const path: Path = ["patch", "again"];
    if (made._tag === "created") return undefined;
    const why = made.skipped?.[0];
    return why === undefined
      ? { code: "not_settable", path }
      : {
          code: "ignored_input",
          params: {
            reason: { code: why.code, ...(why.params === undefined ? {} : { params: why.params }) },
          },
          path,
        };
  };

  // Counts a person's write to a download, or to all of an add's, under their
  // locks: how a yes to Reset Arroxy knows them as they were (`Removable`).
  const touch = (of: { readonly id: string } | { readonly add: string }) =>
    "id" in of
      ? Effect.asVoid(sql`UPDATE tasks_tasks SET touched = touched + 1 WHERE id = ${of.id}`)
      : Effect.asVoid(sql`UPDATE tasks_tasks SET touched = touched + 1 WHERE add_key = ${of.add}`);
  // One item of a write: a task, or a set's tasks.  `expected` is the
  // revision the item was read at, for a single task.  Nothing changes when
  // `dry`; the outcomes say what would.  `notBuilt`: the patch's choices
  // this core doesn't act on, skipped once for the item whatever it reached.
  // `byItself`: a Download pressed before, which no person writes now.
  const writeItem = (
    ref: TaskRef,
    p: TaskPatch,
    expected: string | undefined,
    session: Session,
    dry: boolean,
    byItself = false,
  ) =>
    Effect.gen(function* () {
      // `ended`: when a member of a `where` had ended as the set was read.
      type Member = { readonly id: string; readonly revision?: number; readonly ended?: number };
      let members: ReadonlyArray<Member>;
      let verb: Verb | undefined;
      const outcomes = new Map<string, Outcome>();
      const notBuilt = p.choices == null ? [] : splitChoices(p.choices).notBuilt;
      if ("id" in ref) {
        members = [
          { id: ref.id, ...(expected === undefined ? {} : { revision: Number(expected) }) },
        ];
      } else if (ref.where.reach !== undefined) {
        const reach = reachOf(ref.where.reach);
        if (reach === undefined)
          return {
            outcomes: new Map([["", { _tag: "skipped", code: "expired" } as Outcome]]),
            notBuilt,
            misfit: false,
          };
        verb = verbOf(reach.verb);
        members = [...reach.keys].map(([id, revision]) => ({ id, revision }));
      } else
        members = (yield* select(ref.where)).rows.map((r) => ({
          id: r.t.id,
          ...(r.t.ended === null ? {} : { ended: r.t.ended }),
        }));

      // A reach's call writes its own verb, and only that.
      if (verb !== undefined && !fits(verb, p)) return { outcomes, notBuilt, misfit: true };

      const asWritten = p;
      const body = (m: Member, p: TaskPatch): Effect.Effect<Outcome, unknown> =>
        Effect.gen(function* () {
          const q = yield* queueRow;
          const t = yield* taskRow(m.id);
          const a = t === undefined ? undefined : yield* addRow(t.add_key);
          if (t === undefined || a === undefined)
            return {
              _tag: "skipped",
              code: m.revision === undefined || "id" in ref ? "not_found" : "changed_since",
            } as const;
          // One of a set being removed that was tried again since goes on: what
          // had ended was named, never what runs.  By its end, since removing
          // its list may move its revision.
          if (p.remove === true && m.ended !== undefined && m.ended !== t.ended)
            return { _tag: "skipped", code: "changed_since" } as const;
          // A paste set aside takes no write to its links still looked up
          // but a removal until its Undo; what it started goes on as ever.
          if (a.shelved_until !== null && t.quiet === 1 && p.remove !== true)
            return { _tag: "skipped", code: "not_settable" } as const;
          // Back to ‹profile›: the edit that unsets its rows' keys, on one
          // task only.
          if (p.back !== undefined) {
            if (!("id" in ref)) return { _tag: "skipped", code: "not_settable" } as const;
            const r = yield* rowsOf({ task: t.id });
            const layer = (yield* landsOnAdd(t, a)) ? "add" : "task";
            const unset =
              r === undefined ? {} : backPatch(yield* taskBackRows(t, a, layer, r), p.back);
            if (unset === "stale")
              return { _tag: "skipped", code: "changed_since", path: ["review"] } as const;
            const { back: _b, ...rest } = p;
            // The choices path reports the entries under a list's task that
            // keep their values, as for any edit of its layer.
            return yield* body(m, {
              ...rest,
              choices: rest.choices === null ? null : { ...unset, ...rest.choices },
            });
          }
          if (p.choices !== undefined && reviewStale((yield* ownLayerOf(t, a)).layer, p.review))
            return { _tag: "skipped", code: "changed_since", path: ["review"] } as const;
          // A question's Discard, decided now (ARCHITECTURE.md, Questions,
          // "A question's Discard"): `discardRemoves` says whether the task
          // goes, and its add with its last top-level task; otherwise it is
          // the answer that declines what was asked.  Beside another field it
          // is refused whole, since it decides what the task is left with.
          if (p.discard === true) {
            if (Object.keys(p).length > 1)
              return { _tag: "skipped", code: "not_settable" } as const;
            if (m.revision !== undefined && m.revision !== t.revision)
              return { _tag: "skipped", code: "changed_since" } as const;
            const tq = yield* questionOfTask(t, a, yield* planOf(t, a));
            if (tq === undefined) return { _tag: "unchanged" } as const;
            const asked = tq.asked;
            if (yield* discardRemoves(t, tq.list !== undefined, asked.missing !== undefined)) {
              if (!dry) yield* removeWithAdd(t, session);
              return { _tag: "changed", paths: [["discard"]] } as const;
            }
            // As any answer, refused while the question is pending.
            return yield* body({ id: m.id }, { choices: asked.declined, pick: asked.declinedPick });
          }
          // Play: the watch look-up's item, for this session alone.
          if (p.play === true) {
            const playing = env.playing?.();
            if (Object.keys(p).length !== 1 || playing === undefined)
              return { _tag: "skipped", code: "not_settable" } as const;
            if (session.id === undefined) return { _tag: "skipped", code: "not_settable" } as const;
            // Why a play is refused, as a person can be told.
            const refusal = (why: PlayRefusal) =>
              Effect.gen(function* () {
                const no = why === "not_held" ? yield* playableOf(t.id, session.id!) : undefined;
                const code =
                  why === "no_format"
                    ? "play_no_format"
                    : why === "not_ready"
                      ? "play_not_ready"
                      : why === "too_soon"
                        ? "play_too_soon"
                        : no?._tag !== "not"
                          ? "play_not_watched"
                          : no.why === "taken"
                            ? "play_covered"
                            : no.why === "lookup_failed"
                              ? "play_lookup_failed"
                              : no.why === "looking_up"
                                ? "play_not_ready"
                                : no.why === "list"
                                  ? "play_not_a_video"
                                  : "play_not_watched";
                return { _tag: "skipped", code, path: ["play"] } as const;
              });
            if (dry) {
              const why = yield* playing.whyNot({ id: session.id }, t.id);
              return why === undefined
                ? ({ _tag: "changed", paths: [["play"]] } as const)
                : yield* refusal(why);
            }
            const opened = yield* playing.open({ id: session.id }, t.id);
            return opened._tag === "refused"
              ? yield* refusal(opened.why)
              : ({ _tag: "changed", paths: [["play"]], playback: opened.paths } as const);
          }
          // Save: the answer kept in the open round without answering
          // (questions.ts, `SavedAnswer`), on a quiet look-up's task.  It decides
          // nothing and is judged when the add's Download sends it, so it
          // reads no revision and changes none.
          if (p.savedAnswer !== undefined) {
            const { savedAnswer, ...rest } = p;
            const { pick = {}, choices } = savedAnswer;
            if (Object.keys(rest).length > 0 || t.quiet !== 1)
              return { _tag: "skipped", code: "not_settable" } as const;
            const tq = yield* questionOfTask(t, a, yield* planOf(t, a));
            if (tq === undefined) return { _tag: "skipped", code: "no_question" } as const;
            if (tq.asked.pending) return { _tag: "skipped", code: "question_pending" } as const;
            const { sizeOk: _ok, ...kept } = pick;
            const lands = (yield* landsOnAdd(t, a)) ? "add" : "task";
            const set = pickedOf((choices ?? {}) as Obj, tq.asked.prompts, lands);
            const saved = {
              ...(Object.keys(set).length === 0 ? {} : { choices: set }),
              ...(Object.keys(kept).length === 0 ? {} : { pick: kept }),
            };
            if (!dry) {
              if (!(yield* rounds.save(t.id, t.epoch, saved)))
                return { _tag: "skipped", code: "no_question" } as const;
              yield* hub.publish({ type: "task", key: t.id });
            }
            return { _tag: "changed", paths: [["savedAnswer"]] } as const;
          }
          // The question an answer is about, read once, before it lands.
          const tq =
            p.pick === undefined ? undefined : yield* questionOfTask(t, a, yield* planOf(t, a));
          // A `missing` answer is the profile of the entries the page holds
          // for want of the kind; the rest of the write reads `profiles`.
          if (p.pick !== undefined && tq?.list !== undefined && p.pick["missing"] !== undefined)
            p = { ...p, pick: foldMissing(tq.list.q, p.pick as ListPick) as Obj };
          // A how-many answer sets how many, a choice every list of its walk
          // reads, the asked one included, and a Retry too.
          const howMany =
            p.pick === undefined || tq?.list === undefined
              ? undefined
              : answeredHowMany(tq.list.q.entries, p.pick as ListPick);
          if (howMany !== undefined)
            p = {
              ...p,
              choices: setOver((yield* ownLayerOf(t, a)).layer.values ?? {}, p.choices, {
                howMany,
              }),
            };
          // Retry beside a new folder carries the task on there: one that
          // ended retries; one that hasn't takes the folder now while it
          // changes now, or starts over there once a downloaded part fixed
          // its folder, only where the write also says Start over, since
          // that deletes the part; Start over goes no further than that.
          if (p.retry === true && p.choices?.["folder"] !== undefined) {
            const restart =
              t.ended === null
                ? folderRestart(editabilityOf(stateOf(t), "folder", yield* ctxOf(t)))
                : undefined;
            const { retry: _, startOver: over, ...rest } = p;
            if (t.ended !== null) p = { ...rest, retry: true };
            else if (restart !== undefined && (restart["startOver"] === undefined || over === true))
              p = { ...rest, ...restart };
            else if (over !== true) p = { ...rest, retry: true };
          }
          // The choices an answer writes, read before the write empties the
          // layer a clear unsets.
          const answerKeys = p.pick === undefined ? [] : yield* answerWrites(t, a, p.choices);
          const { parts, size: sizeAsked } = yield* verdicts(p, t, a, q, tq);
          const all = [...parts.values()];
          const verdict = overall(all);
          // The task's new profile, which a part skipped `not_found` names.
          const newProfile =
            typeof p.profile === "string" ? { about: { _tag: "profile", key: p.profile } } : {};
          if (m.revision !== undefined && m.revision !== t.revision)
            return verdict === "unchanged"
              ? ({ _tag: "unchanged" } as const)
              : ({ _tag: "skipped", code: "changed_since" } as const);
          // Names that can't fit the task's fixed folder refuse the ref, as
          // a rework the result's file can't take does.
          if (all.includes("path_too_long")) return tooLong(t);
          if (all.includes("question_pending"))
            return { _tag: "skipped", code: "question_pending" } as const;
          if (all.includes("pick_refused")) {
            const why =
              tq?.list === undefined
                ? undefined
                : yield* lists.pickRefusal(tq.list.q, p.pick as ListPick);
            if (why === undefined)
              return yield* Effect.die(new Error("a refused answer without why"));
            if (why === "but_also") return { _tag: "skipped", code: "pick_both" } as const;
            return { _tag: "skipped", code: "pick_refused", params: { why } } as const;
          }
          const refused = refusedBy.get(t.id);
          refusedBy.delete(t.id);
          if (refused !== undefined && all.includes(refused.code))
            return {
              _tag: "skipped",
              code: refused.code,
              ...("params" in refused ? { params: refused.params } : {}),
              path: ["choices"],
            } as const;
          if (all.includes("size_unconfirmed")) {
            if (sizeAsked === undefined)
              return yield* Effect.die(new Error("a size refused unread"));
            return {
              _tag: "skipped",
              code: "size_unconfirmed",
              params: sizeParams(pausedSize(sizeAsked, addsPaused(t, a, p.want === "paused"))),
            } as const;
          }
          if (all.includes("outcome_fixed"))
            return { _tag: "skipped", code: "outcome_fixed", path: ["choices"] } as const;
          if (all.includes("remake_underway")) {
            const remake = yield* remakingOf(resultOf(t)!, t.id);
            return {
              _tag: "skipped",
              code: "remake_underway",
              ...(remake === undefined ? {} : { about: { _tag: "task", id: remake } }),
            } as const;
          }
          if (all.includes("ignored_input")) {
            const [k] = takings([{ _tag: "link", url: p.newLink }]);
            return {
              _tag: "skipped",
              code: "ignored_input",
              params: {
                reason: k?._tag === "ignored" ? { code: k.code, params: k.params } : {},
              },
              path: ["newLink"],
            } as const;
          }
          if (all.includes("rework_refused"))
            return {
              _tag: "skipped",
              code: "rework_refused",
              params: { why: reworkWhy.get(t.id) ?? "not_found" },
            } as const;
          // An answer under a profile the user doesn't have is no answer:
          // its choices alone would leave the question open, half answered.
          if (parts.get("pick") === "not_found") {
            const [key] = yield* goneProfiles(p.pick as Obj);
            return { _tag: "skipped", code: "not_found", about: { _tag: "profile", key } } as const;
          }
          if (
            verb !== undefined &&
            !verb.applies(
              factsOf(t, a, q, {
                ...(verb.write._tag === "versions" ? { older: yield* isOlder(t, a) } : {}),
                ...(verb.write._tag === "tryAt" ? { tryable: tryable(t) } : {}),
                ...(verb.code === "start_now" ? { ownStepRuns: ownStepRuns(t) } : {}),
              }),
            )
          )
            return { _tag: "skipped", code: "no_longer_applies" } as const;
          if (verdict !== "apply" && verdict !== "unchanged")
            return {
              _tag: "skipped",
              code: verdict,
              ...(verdict === "not_found" ? newProfile : {}),
            } as const;
          // Taking the video another task in Downloads makes asks first, as
          // an add taking it unasked does (ARCHITECTURE.md, Contract and
          // handshake, "An add of a link the verdict calls already in
          // Downloads"): nothing is written and its question stays open.
          const making =
            verdict === "apply"
              ? yield* copyStartedBy(t, a, p, (f) => parts.get(f) === "apply")
              : undefined;
          if (making !== undefined)
            return {
              _tag: "skipped",
              code: "in_downloads",
              about: { _tag: "task", id: making },
              ...(asWritten.choices === null ? {} : { again: asWritten }),
            } as const;
          if (verdict === "unchanged") {
            // The want's stamp, unchanged or not ("Wants are written", above).
            if (p.want !== undefined && !dry) yield* writeWant(m.id, p.want, session);
            return { _tag: "unchanged" } as const;
          }
          if (p.remove === true) {
            if (!dry) yield* t.quiet === 1 ? removeWithAdd(t, session) : removeTask(m.id, session);
            return { _tag: "changed" } as const;
          }
          const paths: Array<Path> = [];
          let layer: "add" | "task" | undefined;
          let notMade: ReadonlyArray<NotMade> = [];
          let readersNotMade: ReadonlyArray<readonly [string, ReadonlyArray<NotMade>]> = [];
          let startedFixed = false;
          let kept = false;
          // Whether it wrote its own item or list, or moved to the current
          // versions.
          let itemOrListWritten = false;
          let movedToCurrent = false;
          const partSkips: Array<{ code: SkipCode; params?: Obj; path: Path }> = [];
          const next = (field: keyof TaskPatch) => {
            const v = parts.get(field);
            if (v !== undefined && v !== "apply" && v !== "unchanged")
              partSkips.push({ code: v, path: ["patch", field] });
            return v;
          };
          let rework = false;
          // A restart its check let through and its write found another
          // remake of the result begun since (`restart`).
          let overtaken: "retry" | "startOver" | undefined;
          const refiltered: Array<Obj> = [];
          // An answer to its walk's question (`walksList`).
          const answering = p.pick !== undefined && (yield* walksList(t, a));
          if (p.choices !== undefined && next("choices") === "apply") {
            const c = yield* writeTaskChoices(t, a, splitChoices(p.choices).write, dry, !answering);
            // A list's answer sets what its walk asked, which it reads at
            // once: no filter edited, nothing left for a Retry.
            if (isListTask(t) && !answering && c.keys.some(refilters(t)))
              refiltered.push(yield* refilterNotice(t, a, c.own, yield* now));
            paths.push(...c.moved.map((k): Path => ["choices", k]));
            layer = c.layer;
            notMade = answering ? [] : c.notMade;
            readersNotMade = answering ? [] : c.readers;
            // A done task's change rework makes is offered, never run.
            rework =
              stateOf(t) === "done" &&
              p.rework === undefined &&
              c.keys.some(reworked) &&
              (yield* ownsResult(t));
            // Where the change would remake nothing, such as a codec with
            // Convert off or an audio download's, it is fixed as delivered
            // rather than offered and then refused.
            if (rework) {
              const v = yield* reworkCheck({ choices: p.choices, rework: ["media"] }, t, a, "done");
              if (v.verdict === "rework_refused" && v.why === "nothing") {
                rework = false;
                notMade = [
                  ...notMade,
                  ...c.keys.filter(reworked).map((key): NotMade => ({ key, why: "delivered" })),
                ];
              }
            }
            itemOrListWritten = c.keys.includes("itemOrList");
          }
          // A begun task moved to a profile whose names its fixed folder
          // can't fit keeps the names it has, as an add's switch does.
          const keepUnder = (profile: { readonly profile: string | null; readonly own: 0 | 1 }) =>
            Effect.gen(function* () {
              const now_ = (yield* taskRow(m.id)) ?? t;
              const pin = Math.max(now_.pin, yield* settings.currentPin);
              const moved = { ...now_, profile: profile.profile, profile_own: profile.own };
              if ((yield* keepNames(now_, a, { pin, moved }, dry)) === "kept") kept = true;
            });
          // Its own profile.
          if (p.profile !== undefined && next("profile") === "apply") {
            yield* keepUnder({ profile: p.profile, own: 1 });
            if (!dry) {
              const reached = yield* followersOf(t);
              // Which profile a task reads moves its pin forward, as its add's does.
              const current = yield* settings.currentPin;
              yield* sql`UPDATE tasks_tasks SET profile = ${p.profile}, profile_own = 1,
                profile_site = 0, pin = max(pin, ${current}), revision = revision + 1
                WHERE id = ${t.id}`;
              yield* reachedBy(reached);
            }
            paths.push(["profile"]);
          }
          if (p.inheritProfile === true && next("inheritProfile") === "apply") {
            // A link with no pick of its own reads its site's profile at once
            // where one applies (`sitePickOf`), as Follow named it, so no
            // later follow moves it.
            const to = yield* followedOwn(t, a);
            yield* keepUnder({ profile: to.profile, own: to.profile_own });
            if (!dry) {
              const reached = yield* followersOf(t);
              // Which profile a task reads moves its pin forward, as its add's does.
              const current = yield* settings.currentPin;
              yield* sql`UPDATE tasks_tasks SET profile = ${to.profile}, profile_own = ${to.profile_own},
                profile_site = ${to.profile_site}, pin = max(pin, ${current}), revision = revision + 1
                WHERE id = ${t.id}`;
              yield* reachedBy(reached);
            }
            paths.push(["inheritProfile"]);
          }
          if (p.again !== undefined && next("again") === "apply") {
            if (!dry) {
              const own: OwnLayers = { add: addLayerRead(a), task: yield* storedLayerOf(t.id, t) };
              // How many is the entries it takes, not the list's: those may
              // be more than the list's How many keeps, and its walk ends once
              // it kept them all.
              const keepOnly = yield* lists.wrongKindLeft(t.id);
              const { _tag, ...call } = listAgainCall(
                t,
                a,
                yield* againLayers(t, a, own),
                (yield* planOf(t, a)).libraryType,
                { kind: p.again.kind, howMany: keepOnly.length },
              );
              const made = yield* addLate!({ ...call, facts: { keepOnly } }, session);
              // A new add refused, as one at a site Arroxy no longer
              // downloads from is, made nothing: the edit says why instead
              // of a change.
              const refusal = againRefusal(made);
              if (refusal !== undefined) {
                if (Object.keys(p).length === 1) return { _tag: "skipped", ...refusal } as const;
                partSkips.push(refusal);
              } else {
                yield* lists.tookAgain(t.id, made.key!);
                // The notice counted the entries the new add now takes: it
                // goes, and a Retry's walk counts only those no standing add
                // takes (lists.ts, `walkComplete`).
                yield* dismiss(t.id, t.epoch, "entries_wrong_kind", {});
                yield* sql`UPDATE tasks_tasks SET revision = revision + 1 WHERE id = ${t.id}`;
                yield* hub.publish({ type: "task", key: t.id });
                paths.push(["again"]);
              }
            } else paths.push(["again"]);
          }
          // A tick counts in the task's revision alone, never its add's, so
          // it stales no client's Download of the paste, which covers what
          // is ticked when it runs.
          if (p.ticked !== undefined && next("ticked") === "apply") {
            if (!dry) {
              yield* sql`UPDATE tasks_tasks SET unticked = ${p.ticked ? null : 1},
                revision = revision + 1 WHERE id = ${t.id}`;
              yield* hub.publish({ type: "task", key: t.id });
              yield* toldPaste(t);
            }
            paths.push(["ticked"]);
          }
          // Every answer counts in the task's revision, one that changes no
          // choice too, so a Discard or another answer read before it is stale.
          // A want beside an answer is written first, so the entries' tasks
          // the answer adds copy it: Add without starting.
          let wanted = false;
          if (p.pick !== undefined && next("pick") === "apply") {
            if (!dry) {
              // Only a want its own verdict lets through; a Cancel beside an
              // answer is written after it, as any want is.
              const w = parts.get("want");
              if (
                p.want !== undefined &&
                p.want !== "cancelled" &&
                (w === "apply" || w === "unchanged")
              ) {
                yield* writeWant(m.id, p.want, session);
                wanted = true;
              }
              const keys = answerKeys;
              const undecided = yield* lookingUp(t.id);
              const decided = yield* rounds.answer(t.id, t.epoch, yield* now, keys);
              // An answer that decides the task is the one its add's
              // Download waited for; after item or list alone the
              // Download still covers what that answer asks next.
              yield* sql`UPDATE tasks_tasks SET revision = revision + 1,
                covered = ${decided ? null : t.covered},
                unticked = ${decided ? null : t.unticked} WHERE id = ${t.id}`;
              if (decided && t.unticked === 1) yield* toldPaste(t);
              // Its Discard may remove the add, by the add's revision.
              yield* sql`UPDATE tasks_adds SET revision = revision + 1 WHERE key = ${a.key}`;
              // Item or list alone leaves the walk's own question open.
              const walks = answering && !keepsWalk(keys, p.pick);
              // The how many it answered, whose size it asked: the walk
              // bounds the list no further while that is the how many in
              // force (lists.ts, `planned`).
              if (howMany !== undefined)
                yield* sql`UPDATE tasks_adds SET facts = json_set(facts,
                  '$.howManyAnswered.' || ${t.id}, json(${JSON.stringify(howMany)}))
                  WHERE key = ${a.key}`;
              if (walks)
                yield* answerList(t.id, keys, p.pick, howMany !== undefined, tq?.list?.q.entries);
              // A look-up's walk listed while it waited queued: it starts now.
              if (undecided && walks) yield* markStarted(t);
              // Item or list alone can bring a probed link naming both into
              // the fold, which `switchOf` kept it out of while its add
              // offered the video alone: its probe ended, so the fold
              // weighs it now, in a fiber of its own (`probedTop`).
              const now_ = yield* taskRow(t.id);
              if (
                undecided &&
                now_ !== undefined &&
                now_.input_index !== null &&
                now_.offer !== null &&
                (yield* othersLeadingToSame(now_)).length > 0
              )
                yield* forkFree(foldRepeat(now_.id).pipe(failOnDefect(now_.id)));
            }
            paths.push(["pick"]);
          }
          // Download the rest stamps the list it asks, whose walk then lists
          // through its add's pause (`WalkStep.restAt`); with a Retry, the
          // Retry stamps the whole walk too.
          if (p.rest !== undefined && next("rest") === "apply") {
            const c = yield* walkContext(m.id);
            if (!dry && c !== undefined) yield* lists.rest(c, yield* stamp, p.rest.entry);
            paths.push(["rest"]);
          }
          if (p.list !== undefined && next("list") === "apply") {
            // Taken only when the question took it, so its `looked` rose.
            const to = typeof p.list === "string" ? p.list : p.list.to;
            if (dry || (yield* lists.look(m.id, to))) paths.push(["list"]);
            else if (Object.keys(p).length === 1)
              return { _tag: "skipped", code: "no_question" } as const;
            else partSkips.push({ code: "no_question", path: ["patch", "list"] });
          }
          if (p.versions !== undefined && next("versions") === "apply") {
            // Worked out on the task as it was read, so the pin moves even
            // when the old names it keeps were the only change.
            const now_ = (yield* taskRow(m.id)) ?? t;
            const o = yield* olderOf(now_, a, p.versions.to);
            kept = (yield* keepNames(now_, a, { pin: o.target }, dry)) === "kept";
            const v = yield* moveToCurrent(now_, a, p.versions.to, dry);
            if (v !== undefined) {
              paths.push(...v.paths);
              startedFixed = v.fixed;
              movedToCurrent =
                !dry && ((yield* taskRow(m.id))?.pin ?? 0) >= (yield* settings.currentPin);
            }
          }
          // Item or list, as its own choices, its profile or the versions it
          // reads now say, may lead it elsewhere than its look-up went.  A
          // restart reads the current versions, so a move to older ones,
          // which only a stale offer sends, keeps its look-up.
          if (
            !dry &&
            (itemOrListWritten ||
              movedToCurrent ||
              paths.some(([k]) => k === "profile" || k === "inheritProfile"))
          )
            yield* lookUpAgain(t, a, session);
          // Before a restart, whose first call goes at it.
          if (p.speedLimit !== undefined && next("speedLimit") === "apply") {
            const written = dry ? undefined : yield* taskRow(m.id);
            if (written !== undefined) yield* writeSpeedLimit(a, written, p.speedLimit);
            paths.push(["speedLimit"]);
          }
          // A Rework without its Retry restarts nothing: it is only skipped.
          if (p.rework !== undefined && p.retry !== true) next("rework");
          if (p.retry === true && next("retry") === "apply") {
            const target = reworkTarget.get(m.id);
            if (p.rework !== undefined && target !== undefined) {
              if (!dry) yield* restartRework(m.id, session, target);
              paths.push(["rework"]);
              notMade = [];
            } else {
              // A Retry that walks a list, as Walk it again and Download the
              // list send, is the person's ask to list it, as Download the
              // rest is (`rest_at`): stamped first, so the restart readies its
              // walk through its add's pause.
              if (!dry && (yield* walksAgain(t, a, p.choices?.["itemOrList"]))) {
                yield* sql`UPDATE tasks_tasks SET rest_at = ${yield* stamp} WHERE id = ${m.id}`;
              }
              if (
                dry ||
                (yield* restart(m.id, session, false, p.choices?.["duplicates"] === "again"))
              ) {
                paths.push(["retry"]);
                // The restart makes what the edit changed, but what carried
                // files fix (Download again is this with `duplicates: again`).
                notMade = notMade.filter((n) => n.why === "downloaded_part");
              } else overtaken = "retry";
            }
          }
          if (p.startOver === true && next("startOver") === "apply") {
            // From a refused link, with nothing else changed, what is kept goes
            // only once that link answered, as with any start over of a file.
            const link =
              t.ended === null && p.choices === undefined && p.versions === undefined
                ? linkStateOf(t).refused?.link
                : undefined;
            if (!dry && link !== undefined) {
              yield* takeLink(m.id, link, session, true);
              paths.push(["startOver"]);
            } else if (dry || (yield* restart(m.id, session, true))) {
              paths.push(["startOver"]);
              notMade = [];
            } else overtaken = "startOver";
          }
          if (p.signedIn === true && overtaken === undefined && next("signedIn") === "apply") {
            const after = dry ? undefined : yield* taskRow(m.id);
            if (after?.item_site != null && after.item_id != null)
              yield* sites().goSignedIn(m.id, after.epoch, {
                site: after.item_site,
                id: after.item_id,
              });
            paths.push(["signedIn"]);
          }
          if (p.tryAt === true && next("tryAt") === "apply") {
            if (!dry) yield* tryNow(m.id);
            paths.push(["tryAt"]);
          }
          if (p.newLink !== undefined && next("newLink") === "apply") {
            const [k] = takings([{ _tag: "link", url: p.newLink }]);
            if (!dry && k?._tag === "kept") yield* takeLink(m.id, k.link.cleaned, session);
            paths.push(["newLink"]);
          }
          if (p.want !== undefined) {
            const v = next("want");
            if (v === "apply" || v === "unchanged") {
              if (!dry && !wanted) yield* writeWant(m.id, p.want, session);
              if (v === "apply") paths.push(["want"]);
            }
          }
          // A profile's change moves the choices a task resolves as a choice's does.
          if (
            !dry &&
            (p.choices !== undefined ||
              p.versions !== undefined ||
              p.pick !== undefined ||
              p.profile !== undefined ||
              p.inheritProfile === true)
          ) {
            yield* reofferU(m.id);
            yield* roomUnder(m.id);
          }
          if (overtaken !== undefined) {
            // Named as the check's refusal names it.
            const remake = yield* remakingOf(resultOf(t)!, t.id);
            const about = remake === undefined ? {} : { about: { _tag: "task", id: remake } };
            if (paths.length === 0)
              return { _tag: "skipped", code: "remake_underway", ...about } as const;
            partSkips.push({ code: "remake_underway", path: ["patch", overtaken], ...about });
            // As beside a restart its check skips.
            if (p.signedIn === true)
              partSkips.push({ code: "not_settable", path: ["patch", "signedIn"] });
          }
          return {
            // A write stored that changes no resolved choice, such as a
            // none over layers that set nothing, reports the task unchanged.
            _tag: paths.length > 0 ? "changed" : "unchanged",
            paths,
            ...(layer === undefined ? {} : { layer }),
            notMade,
            ...(readersNotMade.length === 0 ? {} : { readersNotMade }),
            startedFixed,
            kept,
            rework,
            partSkips: partSkips.map((s) => (s.code === "not_found" ? { ...s, ...newProfile } : s)),
            ...(refiltered.length === 0 ? {} : { notices: refiltered }),
          } as const;
        });
      const one = (m: Member) =>
        Effect.andThen(
          dry || byItself ? Effect.void : touch({ id: m.id }),
          body(m, asWritten),
        ).pipe(locked(m.id));
      yield* toldOnce(
        Effect.gen(function* () {
          for (const m of members) outcomes.set(m.id, yield* one(m));
        }),
      );
      return { outcomes, notBuilt, misfit: false };
    });

  const fits = (v: Verb, p: TaskPatch): boolean => {
    switch (v.write._tag) {
      case "remove":
        return p.remove === true;
      case "retry":
        return p.retry === true;
      case "versions":
        return p.versions !== undefined;
      case "tryAt":
        return p.tryAt === true;
      case "again":
        return p.retry === true && p.choices?.["duplicates"] === "again";
      case "want":
        return p.want === v.write.want;
      case "inheritProfile":
        return p.inheritProfile === true;
      case "ticked":
        return p.ticked === v.write.ticked;
    }
  };

  const noticeOf = (code: string, params: Obj, at: Micros, acts: ReadonlyArray<Obj> = []) => {
    const entry = notices[code as keyof typeof notices];
    return {
      id: randomId("n"),
      code,
      ...(Object.keys(params).length === 0 ? {} : { params }),
      message: english(entry ?? { message: code }, params),
      cause: entry?.cause ?? "choice",
      at: rfc3339(at),
      actions: acts,
    };
  };
  // An edit of an entry filter a list task's walk reads: its add decided
  // each entry for good, so nothing comes back by itself; the report
  // offers the list again as a one-off add of its own link under the add's
  // layer and the list task's own as the edit leaves them (`own`), skipping what is had.  Offered on any
  // change, not only one that loosens: nothing has to judge which does.
  const refilterNotice = (t: TaskFacts, a: AddRow, own: OwnLayers, at: Micros) =>
    Effect.zipWith(planOf(t, a), againLayers(t, a, own), (plan, layers) =>
      noticeOf("filter_edited", { task: t.id }, at, [
        {
          code: "add_list_again",
          message: actionMessage("add_list_again"),
          call: listAgainCall(t, a, layers, plan.libraryType),
        },
      ]),
    );
  // The layers `listAgainCall` puts together: the add's and the list task's
  // own (`own`) over the profile it names, as a new add reads that one.
  const againLayers = (t: TaskFacts, a: AddRow, own: OwnLayers) =>
    Effect.gen(function* () {
      const r: LayerReader = { profile: profileOf(t, a), pin: yield* settings.currentPin };
      const s = yield* settings.layers(r.profile, r.pin);
      return layersFrom(s, t, ownAs(r, { ...own, list: [] }), false);
    });
  // A one-off add of the list task's list under the profile it reads, its
  // add's layer and its own (`againLayers`), with `over` set on top, skipping what is
  // had: made while the list task may still run, so it is added again
  // whatever Downloads holds.  A library
  // type no user layer set (`type`, the task's resolved one) goes in its
  // layer too: the list's own link may be picked as another type, as a
  // YouTube Music channel's is General.
  const listAgainCall = (
    t: TaskFacts,
    a: AddRow,
    layers: Layers,
    type: Plan["libraryType"],
    over: Obj = {},
  ) => {
    const picked =
      type.source !== "set" && type.pending !== true ? { libraryType: type.value } : {};
    const choices: Record<string, unknown> = {
      ...joinLayers(layers, picked),
      ...over,
    };
    // What made the add a look-up isn't a choice of the new one.
    if (markedLookUp(a) && choices["*"] === "ask") delete choices["*"];
    if (choices["duplicates"] !== "skip_ever_had") choices["duplicates"] = "skip_present";
    return {
      _tag: "add",
      inputs: [{ _tag: "link", url: listOffer(t)?.link ?? inputUrl(t) }],
      profile: profileOf(t, a),
      choices,
      again: true,
    };
  };
  const idsRef = (ids: ReadonlyArray<string>) => ({ _tag: "task", where: { ids } });
  // Start over on the tasks whose downloaded part fixes a change.
  const startOverAction = (ids: ReadonlyArray<string>) => {
    const call = { _tag: "edit", batch: [{ ref: idsRef(ids), patch: { startOver: true } }] };
    return {
      code: "start_over",
      message: actionMessage("start_over"),
      ...deletesMarkOver(call, ids.length),
      call,
    };
  };
  // The choices not made, by choice and why: fixed by a started step or a
  // downloaded part (skipped `started`, Start over offered for the part),
  // or delivered (a notice that the change wasn't made for the media).
  const reportNotMade = (
    byTask: ReadonlyArray<readonly [string, ReadonlyArray<NotMade>]>,
    at: Micros,
  ) => {
    const skipped: Array<Skipped> = [];
    const out: Array<Obj> = [];
    const acts: Array<Obj> = [];
    const keys = [...new Set(byTask.flatMap(([, ns]) => ns.map((n) => n.key)))];
    const parted = new Set<string>();
    for (const key of keys) {
      const ofKey = (why: ReadonlyArray<Why>) =>
        byTask
          .filter(([, ns]) => ns.some((n) => n.key === key && why.includes(n.why)))
          .map(([id]) => id);
      const started = ofKey(["started", "downloaded_part"]);
      if (started.length > 0)
        skipped.push({ code: "started", ids: started, path: ["patch", "choices", key] });
      for (const id of ofKey(["downloaded_part"])) parted.add(id);
      for (const output of ["media", "list_files"] as const) {
        const ids = byTask
          .filter(([, ns]) =>
            ns.some(
              (n) => n.key === key && n.why === "delivered" && (n.output ?? "media") === output,
            ),
          )
          .map(([id]) => id);
        if (ids.length > 0)
          out.push(
            noticeOf(
              "change_not_made",
              { choice: key, output, count: ids.length, of: idsRef(ids) },
              at,
            ),
          );
      }
    }
    if (parted.size > 0) acts.push(startOverAction([...parted]));
    return { skipped, notices: out, actions: acts };
  };

  const summarize = (
    w: {
      readonly outcomes: ReadonlyMap<string, Outcome>;
      readonly notBuilt: ReadonlyArray<string>;
    },
    at: Micros = 0,
  ): WriteResult => {
    const by = new Map<
      string,
      { code: string; params?: Obj; path?: Path; about?: Obj; ids: Array<string> }
    >();
    const agains = new Map<string, { readonly patch: TaskPatch; readonly ids: Array<string> }>();
    const changed: Array<string> = [];
    const unchanged: Array<string> = [];
    const paths = new Map<string, Path>();
    let layer: "add" | "task" | undefined;
    const notMade: Array<readonly [string, ReadonlyArray<NotMade>]> = [];
    const fixedMoved: Array<string> = [];
    const kept = new Set<string>();
    const own: Array<Obj> = [];
    const reworks: Array<string> = [];
    const refused: Array<string> = [];
    let playback: PlaybackPaths | undefined;
    let skippedWhole = 0;
    const partCodes: Array<{ readonly code: string }> = [];
    for (const [id, o] of w.outcomes) {
      if (o._tag === "skipped" && o.code === "rework_refused" && id !== "") refused.push(id);
      if (o._tag !== "skipped" && o.rework === true) reworks.push(id);
      if (o._tag === "skipped") {
        skippedWhole += 1;
        const k = `${o.code} ${canon(o.params ?? {})} ${canon(o.path ?? [])} ${canon(o.about ?? {})}`;
        const g = by.get(k) ?? {
          code: o.code,
          ...(o.params === undefined ? {} : { params: o.params }),
          ...(o.path === undefined ? {} : { path: o.path }),
          ...(o.about === undefined ? {} : { about: o.about }),
          ids: [],
        };
        if (id !== "") g.ids.push(id);
        by.set(k, g);
        if (o.again !== undefined && id !== "") {
          const ak = canon(o.again);
          const x = agains.get(ak) ?? { patch: o.again, ids: [] };
          x.ids.push(id);
          agains.set(ak, x);
        }
        continue;
      }
      (o._tag === "changed" ? changed : unchanged).push(id);
      for (const p of o.paths ?? []) paths.set(canon(p), p);
      layer ??= o.layer;
      if ((o.notMade ?? []).length > 0) notMade.push([id, o.notMade!]);
      notMade.push(...(o.readersNotMade ?? []));
      if (o.startedFixed === true) fixedMoved.push(id);
      if (o.kept === true) kept.add(id);
      for (const x of o.partSkips ?? []) {
        partCodes.push(x);
        const k = `${x.code} ${canon(x.params ?? {})} ${canon(x.path)} ${canon(x.about ?? {})}`;
        const g = by.get(k) ?? {
          code: x.code,
          ...(x.params === undefined ? {} : { params: x.params }),
          path: x.path,
          ...(x.about === undefined ? {} : { about: x.about }),
          ids: [],
        };
        g.ids.push(id);
        by.set(k, g);
      }
      own.push(...(o.notices ?? []));
      playback ??= o.playback;
    }
    const nm = reportNotMade(notMade, at);
    const parts: ReadonlyArray<Skipped> = [
      ...nm.skipped,
      ...w.notBuilt.map((k) => ({
        code: "not_built",
        ids: [],
        path: ["patch", "choices", k] as Path,
      })),
      // Use current: tasks it moved where a choice it changes had started.
      ...(fixedMoved.length === 0
        ? []
        : [{ code: "started", ids: fixedMoved, path: ["patch", "versions"] as Path }]),
    ];
    return {
      outcome: withSkippedParts(
        refsOutcome({
          changed: changed.length,
          unchanged: unchanged.length,
          skipped: skippedWhole,
        }),
        [...partCodes, ...parts],
      ),
      changed,
      unchanged,
      skipped: [...by.values(), ...parts],
      paths: [...paths.values()],
      ...(layer === undefined ? {} : { layer }),
      ...(playback === undefined ? {} : { playback }),
      notices: [...nm.notices, ...(kept.size === 0 ? [] : [keptNotice(kept, at)]), ...own],
      actions: [
        ...nm.actions,
        ...[...agains.values()].map(({ patch, ids }) =>
          copyAgain(ids.length === 1 ? { _tag: "task", id: ids[0] } : idsRef(ids), patch),
        ),
        ...(reworks.length === 0
          ? []
          : [
              (() => {
                const call = {
                  _tag: "edit",
                  batch: [{ ref: idsRef(reworks), patch: { retry: true, rework: ["media"] } }],
                };
                return {
                  code: "rework",
                  params: { output: "media" },
                  message: english(actionEntry("rework"), { output: "media" }),
                  ...deletesMarkOver(call, reworks.length),
                  call,
                };
              })(),
            ]),
        ...(refused.length === 0
          ? []
          : [
              {
                code: "download_again",
                message: actionMessage("download_again"),
                call: {
                  _tag: "edit",
                  batch: [
                    {
                      ref: idsRef(refused),
                      patch: { choices: { duplicates: "again" }, retry: true },
                    },
                  ],
                },
              },
            ]),
      ],
    };
  };

  // An add's or the queue's want: written, then every task it can pause or
  // resume brought in line, by `align`: `advance`, or `advanceU` for a
  // caller that holds the tasks' locks.
  const writeGroupWant = (
    ref: { readonly _tag: "add"; readonly key: string } | { readonly _tag: "queue" },
    want: "go" | "paused",
    expected: string | undefined,
    session: Session,
    dry: boolean,
    align: (id: string) => Effect.Effect<void, unknown> = advance,
  ) =>
    Effect.gen(function* () {
      const row = ref._tag === "add" ? yield* addRow(ref.key) : yield* queueRow;
      if (row === undefined) return { outcome: "not_found" as const };
      if (
        expected !== undefined &&
        expected !== String(row.revision) &&
        (row.want ?? "go") !== want
      )
        return { outcome: "changed_since" as const, revision: String(row.revision) };
      const same_ = (row.want ?? "go") === want;
      // Equal changes nothing, and stamps nothing: a stale Pause downloads
      // never outweighs a Start now written since.
      if (same_) return { outcome: "unchanged" as const, revision: String(row.revision) };
      if (dry) return { outcome: "changed" as const, revision: String(row.revision) };
      // It moves every unended task's pause, and so its place in a set.
      return yield* hub.changing(
        { type: "task" },
        Effect.gen(function* () {
          const at = yield* stamp;
          if (ref._tag === "add")
            yield* sql`
              UPDATE tasks_adds SET want = ${want}, want_at = ${at}, want_device = ${session.device},
                want_client = ${session.client}, revision = revision + 1 WHERE key = ${ref.key}`;
          else
            yield* Effect.uninterruptible(
              Effect.gen(function* () {
                yield* sql`
                  UPDATE tasks_queue SET want = ${want}, want_at = ${at}, want_device = ${session.device},
                    want_client = ${session.client}, revision = revision + 1 WHERE one = 1`;
                // As stored, so writes that race tell it in their order.
                const stored = (yield* queueRow).want ?? "go";
                if (env.queueWant !== undefined)
                  yield* env.queueWant(stored === "paused" ? "paused" : "go");
              }),
            );
          // The want shows at once: aligning each unended task below waits
          // for every running step it pauses to stop, a tool's grace each.
          yield* hub.publish(
            ref._tag === "add" ? { type: "add", key: ref.key } : { type: "queue", key: "" },
          );
          const ids =
            ref._tag === "add"
              ? (yield* tasksOfAdd(ref.key)).filter((t) => t.ended === null).map((t) => t.id)
              : (yield* sql<{
                  id: string;
                }>`SELECT id FROM tasks_tasks WHERE ended IS NULL ORDER BY added`).map((r) => r.id);
          yield* toldOnce(
            Effect.gen(function* () {
              for (const id of ids) {
                yield* align(id);
                yield* hub.publish({ type: "task", key: id });
              }
            }),
          );
          yield* hub.publish(
            ref._tag === "add" ? { type: "add", key: ref.key } : { type: "queue", key: "" },
          );
          const after = ref._tag === "add" ? yield* addRow(ref.key) : yield* queueRow;
          return { outcome: "changed" as const, revision: String(after?.revision ?? row.revision) };
        }),
      );
    });

  // One add's write: its layer of choices, which reaches every task reading
  // it as far as each choice can still change there; Use current versions
  // over its unended tasks; its profile, whose switch moves every task's pin
  // to current; and its want.  Its inputs never change.  It holds each of
  // its tasks' locks, taken in id order, so no step of theirs starts
  // between what it reads and what it writes.  `as`: for a dry run, the
  // choices an atomic edit's earlier items write to its tasks, by task id,
  // which its Download judges what each copies by.
  const writeAdd = (
    key: string,
    p: AddPatch,
    expected: string | undefined,
    session: Session,
    dry: boolean,
    as?: ReadonlyMap<string, Obj>,
  ): Effect.Effect<WriteResult, unknown> =>
    p.clear === true || p.restore === true
      ? pasteWrite(key, p, expected, session, dry)
      : Effect.flatMap(tasksOfAdd(key), (ts) =>
          lockingAll(
            ts.map((t) => t.id),
            writeAddU(key, p, expected, session, dry, as),
          ),
        );
  // Runs `self` holding every task's lock, taken parents first: by how deep
  // each task sits in the lists it came from, then by id.
  const lockingAll = <A, E, R>(ids: Iterable<string>, self: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const depth = new Map<string, number>();
      for (const id of ids) depth.set(id, (yield* lists.originOf(id)).length);
      return yield* [...depth.keys()]
        .sort((a, b) => depth.get(a)! - depth.get(b)! || (a < b ? -1 : a > b ? 1 : 0))
        .reduceRight<Effect.Effect<A, E | unknown, R>>((inner, id) => locked(id)(inner), self);
    });
  const writeAddU = (
    key: string,
    patch: AddPatch,
    expected: string | undefined,
    session: Session,
    dry: boolean,
    as?: ReadonlyMap<string, Obj>,
  ): Effect.Effect<WriteResult, unknown> =>
    Effect.gen(function* () {
      let p0 = patch;
      const at = yield* now;
      const a = yield* addRow(key);
      const refused = (code: string, path?: Path, revision?: number): WriteResult => ({
        outcome: "refused",
        ...(revision === undefined ? {} : { revision: String(revision) }),
        changed: [],
        unchanged: [],
        skipped: [{ code, ids: [], ...(path === undefined ? {} : { path }) }],
      });
      if (a === undefined) return refused("not_found");
      if (!dry) yield* touch({ add: key });
      // A paste set aside offers no Download until its Undo.
      if (p0.accept !== undefined && a.shelved_until !== null)
        return refused("not_settable", ["patch", "accept"], a.revision);
      // The add's Download covers what its tasks ask as they stand, so it
      // comes alone, or with a want.
      if (
        p0.accept !== undefined &&
        (p0.choices !== undefined ||
          p0.profile !== undefined ||
          p0.versions !== undefined ||
          p0.back !== undefined)
      )
        return refused("conflict", ["patch", "accept"]);
      // An add of several links holds no choice of one download's own.
      const own1 = oneInput(a) ? undefined : ofOneLink(p0.choices);
      if (own1 !== undefined)
        return refused("not_settable", ["patch", "choices", own1.key], a.revision);
      // Back to ‹profile›: the edit that unsets its rows' keys.
      if (p0.back !== undefined) {
        const r = yield* addBackRows(a, yield* tasksOfAdd(key));
        if (r === undefined) return refused("not_settable", ["patch", "back"]);
        const unset = backPatch(r.rows, p0.back);
        if (unset === "stale") return refused("changed_since", ["review"], a.revision);
        const { back: _b, ...rest } = p0;
        p0 = { ...rest, choices: rest.choices === null ? null : { ...unset, ...rest.choices } };
      } else if (p0.choices !== undefined && reviewStale(addLayerOf(a), p0.review))
        return refused("changed_since", ["review"], a.revision);
      const p = p0;
      if (p.accept !== undefined && !dry) yield* foldFound(yield* tasksOfAdd(key));
      const ts = yield* tasksOfAdd(key);
      const current = yield* settings.currentPin;
      const skipped: Array<Skipped> = [];
      // A live stream's look-up only plays it: its Download is refused, and
      // nothing starts.
      const coverable = p.accept === undefined ? [] : yield* coverableOf(a, p.accept?.howMany);
      const live = coverable.filter((c) => parse<Offer>(c.t.offer)?.live === "live");
      // A look-up whose item a task in Downloads already makes stays looked
      // up, unless Add it again: the skip names that task.  The Download
      // decides each, and runs a failed one again (`restarted`).
      const making = new Map<string, string>();
      if (p.accept?.again !== true)
        for (const { t } of coverable) {
          // As the call's earlier items leave it: an item or list they
          // switch it to looks it up again, so its probe no longer says
          // which.  One they write that it already takes changes nothing,
          // so only its Download is left out then, and nothing is lost.
          const written = dry ? as?.get(t.id) : undefined;
          const judged = restarted(t, Math.max(t.pin, current));
          const task = yield* copiesInDownloads(
            written?.["itemOrList"] === undefined
              ? judged
              : { ...judged, offer: null, found_list: 0, offered: 0 },
            a,
            {
              decided: true,
              ...(written === undefined
                ? {}
                : { own: yield* draftedOwn(t, a, yield* landsOnAdd(t, a), written) }),
            },
          );
          if (task !== undefined) making.set(t.id, task);
        }
      const covered = coverable.filter((c) => !live.includes(c) && !making.has(c.t.id));
      // First N: the Download's how many is the add's, written with it,
      // only where the Download covers a task, so one that covers none
      // changes nothing.
      const firstN = covered.length > 0 ? p.accept?.howMany : undefined;
      const before = parse<Obj>(a.choices) ?? {};
      // `choices: null` unsets the add's layer, as a task's does; it never
      // comes with an accept (`conflict` above), so never with First N's how many.
      const asked =
        firstN === undefined ? p.choices : setOver(before, p.choices, { howMany: firstN });
      const split = asked === undefined ? undefined : splitChoices(asked);
      for (const k of split?.notBuilt ?? [])
        skipped.push({ code: "not_built", ids: [], path: ["patch", "choices", k] });
      // The keys are the add's; each task judges what reaches it at its
      // own pin (`readingFor`).
      const w = writeOf(before, split === undefined ? {} : split.write, savedOf(a.saved));
      const after: Record<string, unknown> = { ...w.after };
      const { saved, keys } = w;
      // A profile the add names covers each of its links: also the one it
      // has already, while it came from the device or a link's site took
      // another ("Which profile a link gets").
      let switching =
        p.profile != null &&
        (p.profile !== a.profile || a.profile_named !== 1 || ts.some((t) => t.profile_site === 1));
      // A profile it can't name refuses Remember with it, so the sites
      // never keep what the add didn't take.
      let unnamed = false;
      if (
        switching &&
        p.profile != null &&
        (yield* settings.used(p.profile, current)) === undefined
      ) {
        skipped.push({
          code: "not_found",
          ids: [],
          path: ["patch", "profile"],
          about: { _tag: "profile", key: p.profile },
        });
        switching = false;
        unnamed = true;
      }
      if (p.inputs !== undefined && !same(p.inputs, parse(a.inputs)))
        skipped.push({ code: "inputs_fixed", ids: [], path: ["patch", "inputs"] });
      const unended = ts.filter((t) => t.ended === null);
      let moves =
        p.versions === undefined
          ? []
          : (yield* Effect.forEach(unended, (t) =>
              Effect.map(olderOf(t, a, p.versions!.to), (o) => [t, o] as const),
            )).filter(([, o]) => o.older.length > 0);
      const wanting = p.want !== undefined && (a.want ?? "go") !== p.want;
      for (const { t } of live)
        skipped.push({ code: "live_download_later", ids: [t.id], path: ["patch", "accept"] });
      for (const [id, task] of making)
        skipped.push({
          code: "in_downloads",
          ids: [id],
          path: ["patch", "accept"],
          about: { _tag: "task", id: task },
        });
      // Remember for its sites: each input's site and the profile its task
      // reads once this write lands, those that differ from what the site
      // remembers.  A task's own pick removed since is never a site's: each
      // such profile is skipped by name, the same in a dry run, and keeps
      // its sites out of `remembering`, so a Remember that keeps nothing
      // changes nothing.
      const remembering: Array<{ site: string; profile: string }> = [];
      if (p.remember === true && unnamed)
        skipped.push({
          code: "not_found",
          ids: [],
          path: ["patch", "remember"],
          about: { _tag: "profile", key: p.profile },
        });
      else if (
        p.remember === true &&
        (yield* settings.used(switching && p.profile != null ? p.profile : a.profile, current))
          ?.state === "removed"
      )
        skipped.push({
          code: "profile_removed",
          ids: [],
          path: ["patch", "remember"],
          params: { key: switching && p.profile != null ? p.profile : a.profile },
          about: {
            _tag: "profile",
            key: switching && p.profile != null ? p.profile : a.profile,
          },
        });
      else if (p.remember === true) {
        const tops = ts.filter((t) => t.input_index !== null);
        const sitesNow = yield* settings.siteProfiles(
          tops.flatMap((t) => siteOfInput(parse<Obj>(t.input)) ?? []),
        );
        const gone = new Set<string>();
        // Each profile's state, read once.
        const states = new Map<string, string | undefined>();
        for (const t of tops) {
          const site = siteOfInput(parse<Obj>(t.input));
          const profile =
            switching && p.profile != null
              ? p.profile
              : t.profile_own === 1 && t.profile !== null
                ? t.profile
                : a.profile;
          if (site === undefined || sitesNow.get(site) === profile) continue;
          if (!states.has(profile))
            states.set(profile, (yield* settings.used(profile, current))?.state);
          const state = states.get(profile);
          if (state === undefined || state === "removed") gone.add(profile);
          else remembering.push({ site, profile });
        }
        for (const profile of gone)
          skipped.push({
            code: "profile_removed",
            ids: [],
            path: ["patch", "remember"],
            params: { key: profile },
            about: { _tag: "profile", key: profile },
          });
      }
      const limiting = p.speedLimit !== undefined && p.speedLimit !== a.speed_limit;
      const changes =
        keys.length > 0 ||
        switching ||
        moves.length > 0 ||
        wanting ||
        limiting ||
        covered.length > 0 ||
        remembering.length > 0;
      if (expected !== undefined && expected !== String(a.revision) && changes)
        return refused("changed_since", undefined, a.revision);
      // Its choices, profile or Use current versions making a task start
      // copying a video in Downloads ask first, as the task's own write
      // does: nothing is written.  A switch moves each task's pin forward
      // and takes back the profile a link's site gave it, and Use current
      // versions moves the pins of the tasks it names, as written below.
      const choices = p.choices;
      const movedTo = new Map(moves.map(([t, o]) => [t.id, o.target]));
      if (switching || movesCopy(choices) || movedTo.size > 0)
        for (const t of unended) {
          const pin = Math.max(t.pin, switching ? current : 0, movedTo.get(t.id) ?? 0);
          const moved: TaskFacts = switching
            ? {
                ...t,
                pin,
                ...(t.profile_site === 1 ? { profile: null, profile_own: 0, profile_site: 0 } : {}),
              }
            : { ...t, pin };
          const copying = yield* copyStarted(t, a, {
            t: moved,
            ...(switching
              ? {
                  a: {
                    ...a,
                    profile: p.profile!,
                    profile_from: "download" as const,
                    profile_named: 1,
                  },
                }
              : {}),
            ...(choices === undefined ? {} : { own: yield* draftedOwn(t, a, true, choices) }),
          });
          if (copying !== undefined)
            return {
              ...refused("in_downloads", undefined, a.revision),
              skipped: [
                { code: "in_downloads", ids: [t.id], about: { _tag: "task", id: copying } },
              ],
              // None where the task's own layer sets duplicates, which the
              // add's again wouldn't pass.
              ...(p.choices === null || (yield* ownsDuplicates(t, a))
                ? {}
                : { actions: [copyAgain({ _tag: "add", key: a.key }, p)] }),
            };
        }
      // The add's Download over a size that asks needs the person's yes
      // to it, which the whole write waits for, Add without starting's
      // pause too.
      const size = covered.length === 0 ? undefined : coveredSize(covered);
      if (size?.ask === true && !sizeCovered(p.accept?.sizeOk, size))
        return {
          ...refused("size_unconfirmed", ["patch", "accept"], a.revision),
          skipped: [
            {
              code: "size_unconfirmed",
              ids: [],
              path: ["patch", "accept"],
              params: sizeParams(
                pausedSize(size, coverAddsPaused(covered, a, p.want === "paused")),
              ),
            },
          ],
        };

      const notes: Array<Obj> = [];
      // A change reaching a begun task's names that its fixed folder can't
      // fit keeps the task's old names; the change itself is made.  Each
      // task is counted once, whatever of the write reached it.
      const kept = new Set<string>();
      const own = (t: TaskFacts) =>
        Effect.map(storedLayerOf(t.id, t), (task): OwnLayers => ({
          add: { values: nonEmpty(after), saved },
          task,
        }));
      const keep = (t: TaskFacts, at: { readonly pin?: number; readonly profile?: string }) =>
        Effect.gen(function* () {
          const now_ = (yield* taskRow(t.id)) ?? t;
          if ((yield* keepNames(now_, a, { ...at, own: yield* own(now_) }, dry)) === "kept")
            kept.add(t.id);
        });
      if (keys.some(namesPath)) for (const t of ts) yield* keep(t, {});
      for (const [t, o] of moves) yield* keep(t, { pin: o.target });
      if (switching)
        for (const t of ts)
          yield* keep(t, {
            pin: Math.max(t.pin, current),
            ...(p.profile === undefined ? {} : { profile: p.profile }),
          });
      if (kept.size > 0) notes.push(keptNotice(kept, at));

      const paths: Array<Path> = [];
      const reach = new Set<string>();
      const acts: Array<Obj> = [];
      if (keys.length > 0) {
        const notMade: Array<readonly [string, ReadonlyArray<NotMade>]> = [];
        const fixedOutcome: Array<string> = [];
        for (const t of ts) {
          reach.add(t.id);
          const n = notMadeOf(
            stateOf(t),
            w.readingFor({ profile: profileOf(t, a), pin: t.pin }),
            yield* ctxOf(t),
          );
          if (n.length > 0) notMade.push([t.id, n]);
          if (movesOutcome(t, n, keys, after["loudness"])) fixedOutcome.push(t.id);
        }
        // A remake's sort is fixed: the layer isn't written, so no task
        // under it takes a choice that would make another.
        if (fixedOutcome.length > 0) {
          skipped.push({ code: "outcome_fixed", ids: fixedOutcome, path: ["patch", "choices"] });
        } else {
          const nm = reportNotMade(notMade, at);
          skipped.push(...nm.skipped);
          notes.push(...nm.notices);
          acts.push(...nm.actions);
          // Each list one of the add's inputs names is offered again, once.
          const offered = new Set<string>();
          if (keys.some(isEntryFilter))
            for (const { t, list } of yield* listTasksOf(key))
              if (keys.some(refilters(t)) && !offered.has(`${list.site}\u0000${list.id}`)) {
                offered.add(`${list.site}\u0000${list.id}`);
                notes.push(yield* refilterNotice(t, a, yield* own(t), at));
              }
          if (!dry) {
            yield* writeLayer({ add: key }, after, saved);
          }
          paths.push(...keys.map((k): Path => ["choices", k]));
        }
      }
      if (moves.length > 0) {
        const fixed: Array<string> = [];
        for (const [t, o] of moves) {
          reach.add(t.id);
          if (o.fixed) fixed.push(t.id);
          if (!dry)
            yield* sql`UPDATE tasks_tasks SET pin = max(pin, ${o.target}), revision = revision + 1
              WHERE id = ${t.id}`;
        }
        const named = new Map<string, Path>();
        for (const [, o] of moves) for (const x of versionPaths(o.older)) named.set(canon(x), x);
        paths.push(...named.values());
        if (fixed.length > 0)
          skipped.push({ code: "started", ids: fixed, path: ["patch", "versions"] });
      }
      if (switching) {
        // Every layer the switch moves its tasks to, the new profile's included.
        const named = new Map<string, Path>([[canon(["profile"]), ["profile"]]]);
        for (const t of ts) {
          reach.add(t.id);
          for (const n of yield* settings.newer(p.profile, t.pin)) {
            const x: Path = [
              "versions",
              n.layer,
              ...(n.profile === undefined ? [] : [n.profile]),
              ...(n.libraryType === undefined ? [] : [n.libraryType]),
            ];
            named.set(canon(x), x);
          }
        }
        paths.push(...named.values());
        if (!dry) {
          yield* sql`UPDATE tasks_adds SET profile = ${p.profile ?? null},
            profile_from = 'download', profile_named = 1, revision = revision + 1
            WHERE key = ${key}`;
          yield* sql`UPDATE tasks_tasks SET profile = NULL, profile_own = 0, profile_site = 0
            WHERE add_key = ${key} AND profile_site = 1`;
          yield* sql`UPDATE tasks_tasks SET pin = max(pin, ${current}), revision = revision + 1
            WHERE add_key = ${key}`;
        }
      }
      if (remembering.length > 0) {
        if (!dry) {
          for (const r of remembering) {
            // Each profile was read above, in this transaction, so never "removed" here.
            const done = yield* settings.rememberSites([r.site], r.profile);
            if (done !== "removed")
              for (const site of done) yield* hub.publish({ type: "site", key: site });
          }
          yield* sql`UPDATE tasks_adds SET revision = revision + 1 WHERE key = ${key}`;
          yield* hub.publish({ type: "add", key });
        }
        paths.push(["remember"]);
      }
      // Before the Download, so the downloads it starts start under it.
      if (limiting && p.speedLimit !== undefined) {
        if (!dry) yield* writeSpeedLimit(a, undefined, p.speedLimit);
        paths.push(["speedLimit"]);
      }
      // A want sent with a Download goes with it, as Add without starting's
      // pause: a Download that covers nothing, as one another client sent
      // after this add's was taken, changes nothing, so neither does its
      // want, which would pause what the first started.  That pause holds
      // what the Download adds, never a look-up it covers: each one still
      // looking up that no pause holds before this write is stamped as
      // asked after the pause (`rest_at`), so it goes on, and one a pause
      // already holds, its own included, stays held.
      if (p.want !== undefined && !(p.accept !== undefined && covered.length === 0)) {
        const q = yield* queueRow;
        const lookingUp = new Set<string>();
        if (p.want === "paused" && p.accept !== undefined)
          for (const { t } of covered)
            if (
              !probed(t) &&
              pausedOf(t, a, q, yield* laneOf(t, a, "probe"), t.rest_at ?? undefined) === undefined
            )
              lookingUp.add(t.id);
        const g = yield* writeGroupWant(
          { _tag: "add", key },
          p.want,
          undefined,
          session,
          dry,
          (id) =>
            Effect.gen(function* () {
              if (lookingUp.has(id))
                yield* sql`UPDATE tasks_tasks SET rest_at = ${yield* stamp} WHERE id = ${id}`;
              yield* advanceU(id);
            }),
        );
        if (g.outcome === "changed") paths.push(["want"]);
      }
      // The add's Download, after its pause, so the downloads it
      // starts start paused: each task it covers is marked, under the locks
      // the write holds, and a question already open is answered now, as
      // its row's Download would; the rest when their questions open.  A
      // yes to a size reaches each task only as far as the size it counted
      // for that task (`taskSize`; ARCHITECTURE.md, Contract and handshake,
      // "A write that takes a list past").  An Accept refused now is that
      // task's skip, out of the write's reach.
      if (p.accept !== undefined && coverable.length === 0)
        skipped.push({ code: "no_question", ids: [], path: ["patch", "accept"] });
      if (covered.length > 0) {
        const yes = p.accept?.sizeOk;
        const by = { device: session.device, client: session.client };
        if (!dry) yield* sql`UPDATE tasks_adds SET revision = revision + 1 WHERE key = ${key}`;
        for (const c of covered) {
          const { t } = c;
          if (dry) {
            reach.add(t.id);
            continue;
          }
          const again = p.accept?.again === true;
          const mark: Covered = {
            ...(yes === undefined ? {} : { sizeOk: yes === true ? true : taskSize(c) }),
            ...(again
              ? { copies: { duplicates: yield* ownDuplicates(t, (yield* addRow(key)) ?? a) } }
              : {}),
            by,
          };
          // Download again makes another copy of an item Downloads makes or
          // the library has, as a done task's Download again does, in the
          // layer the task's own edits write.
          // The add's row is read afresh, as this write may have set its layer.
          if (again && (yield* verdictOfLookUp(t, a)) !== undefined) {
            const w = yield* copyWrite(t, (yield* addRow(key)) ?? a);
            yield* writeLayer(w.at === "add" ? { add: key } : { task: t.id }, w.after, w.saved);
          }
          yield* sql`UPDATE tasks_tasks SET covered = ${JSON.stringify(mark)},
            revision = revision + 1 WHERE id = ${t.id}`;
          const o = yield* runCovered(t.id);
          if (o === undefined) yield* reofferU(t.id);
          if (o?._tag === "skipped")
            skipped.push({
              code: o.code,
              ids: [t.id],
              path: ["patch", "accept"],
              ...(o.params === undefined ? {} : { params: o.params }),
              ...(o.about === undefined ? {} : { about: o.about }),
            });
          else reach.add(t.id);
        }
        // The links left unticked go, each as the add's Clear removes it.
        const left = yield* untickedOf(key);
        yield* toldOnce(
          Effect.gen(function* () {
            for (const u of left) {
              reach.add(u.id);
              if (!dry) yield* removeWithAdd(u, session);
            }
          }),
        );
        // What it started and left out, for the paste's toast: the sizes of
        // the tasks it reached, an Accept refused now leaving its task out.
        if (yield* isPaste(key)) {
          const started = sumSizes(covered.filter((c) => reach.has(c.t.id)).map(taskSize));
          notes.push(
            noticeOf(
              "paste_downloading",
              {
                // Entries that end as duplicates start nothing.
                ...(started.count === undefined
                  ? {}
                  : { count: started.count - (started.skipped ?? 0) }),
                known: started.known,
                leftOut: left.length,
              },
              at,
            ),
          );
        }
        if (!dry) yield* hub.publish({ type: "add", key });
        paths.push(["accept"]);
      }
      if (!dry && (keys.length > 0 || switching || moves.length > 0)) {
        // Item or list, which the add's layer, its profile or their
        // versions may set, may lead a task nothing decided elsewhere than
        // its look-up went, as a task's own edit may.  `unended` is as read
        // before the write.
        for (const t of unended) yield* lookUpAgain(t, a, session);
        for (const t of unended) yield* reofferU(t.id);
        for (const t of ts) if (t.ended !== null) yield* hub.publish({ type: "task", key: t.id });
        yield* hub.publish({ type: "add", key });
      }
      const now_ = (yield* addRow(key)) ?? a;
      return {
        // Each skip here is a part of the add, the one ref it reached.
        outcome: withSkippedParts(paths.length > 0 ? "changed" : "unchanged", skipped),
        revision: String(now_.revision),
        changed: [...reach],
        unchanged: [],
        skipped,
        paths,
        ...(keys.length > 0 ? { layer: "add" as const } : {}),
        notices: notes,
        actions: acts,
      };
    });

  // ---- Records.

  const stampOf = (at: number, device: string | null, client: string) => ({
    at: rfc3339(at),
    ...(device === null ? {} : { device }),
    client,
  });

  // A task's one-call fix: a folder picked into its choices with a Retry.
  const taskCall = (t: TaskRow, patch: Obj) => ({
    _tag: "edit",
    batch: [{ ref: { _tag: "task", id: t.id }, patch, revision: String(t.revision) }],
  });
  // A verb's action on one task, for a hold's or a notice's fix.
  const verbAction = (code: VerbCode, t: TaskRow) => taskAction(verbOf(code)!, t, 0);
  // `restart`: how the task starts again in the folder picked: a Retry on
  // an ended task (`folderRestart` says it for one that hasn't ended).
  const pickFolder = (t: TaskRow, folder: string, restart: Obj = { retry: true }) => {
    const call = taskCall(t, { choices: { folder }, ...restart });
    return {
      code: "pick_folder",
      message: actionMessage("pick_folder"),
      ...deletesMark(call, deleteFactsOf(t, call)),
      call,
      slots: [{ at: ["batch", 0, "patch", "choices", "folder"], need: "folder" }],
    };
  };

  // A new link to the file whose link stopped working, in the call's slot.
  const newLinkAction = (t: TaskRow) => ({
    code: "new_link",
    message: actionMessage("new_link"),
    call: taskCall(t, { newLink: "" }),
    slots: [{ at: ["batch", 0, "patch", "newLink"], need: "link" }],
  });

  // Start over from the new link last refused because its site can't continue
  // the file (`restartedLink`): what is kept goes, by the person's own press.
  const startOverLink = (t: TaskRow) => {
    const call = taskCall(t, { startOver: true });
    return {
      code: "start_over",
      message: actionMessage("start_over"),
      ...deletesMark(call, deleteFactsOf(t, call)),
      call,
    };
  };

  // What an edit of the folder takes on a task that hasn't ended to start
  // again there, by the folder's editability, which a full folder's hold
  // offers as Pick a folder: nothing while it changes now, as while the
  // task holds no file (a step held before its first byte drops what
  // `begin` fixed); Start over once a downloaded part fixes it; none once
  // it is fixed otherwise, as by delivered media.  Why: a full drive never
  // strands a download only a restart could move.
  const folderRestart = (e: Editable | undefined): Obj | undefined =>
    e?.code === "changes_now"
      ? {}
      : e?.code === "fixed" && e.params.why === "downloaded_part"
        ? { startOver: true }
        : undefined;

  // Where each site's sign-in comes from, as the view being built read it.
  type SourcesOf = (site: string) => FixSource;
  const exploreOf: SourcesOf = () => ({ _tag: "explore" });
  // The ways in beside a sign-in's fix that need no Explore, by site
  // (Sign-ins' `offersOf`), as the view being built read them.
  type OffersOf = (site: string) => ReadonlyArray<Obj>;
  // A sign-in's fix, which only a person carries out.  It follows where the
  // sign-in comes from, the `source` Sign-ins says: an Explore one
  // names the page the site rules name, which the client opens in Explore;
  // another source's is done there, so it names no page.  Each client
  // words the source, and what follows by where the fix sits, a hold or a
  // failure.  `get_access` and `confirm_at_site` open the site as
  // the signed-in account, the others its sign-in page.
  const signInAction = (
    code: "sign_in" | "sign_in_other_account" | "get_access" | "confirm_at_site",
    params: Obj,
    sources: SourcesOf,
  ) => {
    const site = String(params["site"]);
    const source = sources(site);
    const other =
      code === "sign_in_other_account" && source._tag === "explore"
        ? sites().rules.otherAccountOf(site)
        : undefined;
    return {
      code,
      params: {
        site: params["site"],
        source,
        ...(source._tag === "explore"
          ? {
              page: sites().rules.signInPageOf(
                site,
                code === "get_access" || code === "confirm_at_site",
              ),
              ...other,
            }
          : {}),
      },
      message:
        english(actionEntry(code), { site }) +
        fixWords(source) +
        (other === undefined ? "" : clearsWords(other.account)),
    };
  };
  // subtitles_missing's fix: the languages the item has, and a Retry.
  // filtered_out's fix: each filter it names `none` where the task's
  // choices land, off whatever the layers below set, and a Retry.
  const unsetFilters = (t: TaskRow, filters: ReadonlyArray<string>) => ({
    code: "unset_filters",
    params: { filters },
    message: actionMessage("unset_filters"),
    call: taskCall(t, {
      choices: Object.fromEntries(filters.map((f) => [f, "none"])),
      retry: true,
    }),
  });
  // section_no_part's fix: the section `none` where the task's choices
  // land, off whatever the layers below set, and a Retry; the whole file
  // can then be trimmed.
  const downloadWhole = (t: TaskRow) => ({
    code: "download_whole",
    params: {},
    message: actionMessage("download_whole"),
    call: taskCall(t, { choices: { "section.range": "none" }, retry: true }),
  });
  // A failed conversion's other fix: Convert off on the task, and a Retry,
  // which delivers what was downloaded.
  const keepUnconverted = (t: TaskRow) => ({
    code: "keep_unconverted",
    params: {},
    message: actionMessage("keep_unconverted"),
    call: taskCall(t, { choices: { "convert.missing": false }, retry: true }),
  });
  const takeLanguages = (t: TaskRow, languages: ReadonlyArray<string>) => ({
    code: "take_languages",
    params: { languages },
    message: english(actionEntry("take_languages"), { languages: languages.join(", ") }),
    call: taskCall(t, { choices: { "subtitles.languages": languages }, retry: true }),
  });
  // A picked subtitle track gone from the offer: Pick again asks the exact
  // tracks anew, from what the item serves now; Use their languages instead
  // turns the exact tracks off (`none`), whichever layer picked them, for
  // the rule that names them (`tracksRule`), so the languages' other tracks
  // are taken.  Each with a Retry on an ended
  // task, which makes only what is missing.
  const goneTrackFixes = (p: Obj, t: TaskRow, plan: Plan, retry: boolean): ReadonlyArray<Obj> => {
    const own = plan.choices["subtitles.tracks"]?.value;
    const picked = Array.isArray(own) ? (own as ReadonlyArray<string>) : undefined;
    const gone = ((p["tracks"] ?? []) as ReadonlyArray<{ readonly part: string }>).map(
      (x) => x.part,
    );
    const rule = tracksRule(picked ?? gone, parse<Offer>(t.offer));
    const again = retry ? { retry: true } : {};
    return [
      {
        code: "pick_tracks_again",
        message: actionMessage("pick_tracks_again"),
        // An ask names no track, so subtitles the tracks turned on stay on by
        // the switch.
        call: taskCall(t, {
          choices: {
            "subtitles.tracks": "ask",
            ...(plan.choices["extras.subtitles"]?.reason.code === "subtitle_languages"
              ? { "extras.subtitles": true }
              : {}),
          },
          ...again,
        }),
      },
      ...(rule["subtitles.languages"] === undefined
        ? []
        : [
            {
              code: "use_track_languages",
              params: { languages: rule["subtitles.languages"] },
              message: english(actionEntry("use_track_languages"), {
                languages: rule["subtitles.languages"].join(", "),
              }),
              call: taskCall(t, {
                choices: { "subtitles.tracks": "none", ...rule },
                ...again,
              }),
            },
          ]),
    ];
  };
  // Rework of the media from the delivered file: Embed now sets the
  // subtitles to be embedded; Cut again and a done task's edit need nothing
  // set (ARCHITECTURE.md, Library, "Rework remakes").
  const reworkAction = (t: TaskRow, choices?: Obj) => {
    const call = taskCall(t, {
      ...(choices === undefined ? {} : { choices }),
      retry: true,
      rework: ["media"],
    });
    return {
      code: "rework",
      params: { output: "media" },
      message: english(actionEntry("rework"), { output: "media" }),
      ...deletesMark(call),
      call,
    };
  };
  // The choice that turns each extra on.
  const extraChoice: { readonly [output: string]: string } = {
    subtitles: "extras.subtitles",
    thumbnail: "extras.thumbnail",
    description: "extras.description",
    metadata: "extras.nfo",
    list_files: "extras.listFiles",
  };
  // A notice's fixes: Download again for a duplicate; rework for what the
  // pass went without or SponsorBlock lacked, and for a rework that failed,
  // or Download again for one the delivered file refused; for an extra not
  // made, Retry while it is still on, else turning it on with a Retry.
  // `size`: Download the rest's, for `kept_first`.  `again`: the call that
  // adds the list again with the choices it is given set, for `nothing_kept`.
  // A setting a person looks at or may need to change, which the app opens
  // in Settings and other clients name, so it has no call.
  const showSetting = (setting: string) => ({
    code: "show_setting",
    params: { setting },
    message: english(actionEntry("show_setting"), { setting }),
  });
  const noticeActions = (
    code: string,
    params: Obj,
    t: TaskRow,
    plan: Plan,
    size?: Size,
    again?: (over: Obj) => Obj,
  ): ReadonlyArray<Obj> => {
    const ended = t.ended !== null;
    switch (code) {
      // Add the channel's videos: a channel never falls back to its Videos
      // tab by itself.  When the tab filter alone turned its entries away,
      // and that filter is not the user's but Music's Automatic Releases or
      // a built-in profile's, leaving the Videos tab out, as for a channel
      // with no Releases tab under Music, this adds the channel once as Add
      // the list again builds it (`listAgainCall`), with the tab filter on
      // Videos.  A tab filter the user set is fixed by editing it; a
      // subscription's own filter still needs its edit.  Why: a silent
      // fall-back would make Music mean "releases, or else videos" without
      // saying so, and a screen that waited on what other tabs hold would
      // make entry decisions no longer final.
      case "nothing_kept": {
        const tab = plan.choices["filter.tab"];
        const tabs = tab?.value as ReadonlyArray<string> | undefined;
        const filters = (params["filters"] ?? []) as ReadonlyArray<string>;
        return again !== undefined &&
          listOffer(t)?.kind === "channel" &&
          filters.length === 1 &&
          filters[0] === "filter.tab" &&
          tab?.source !== "set" &&
          tabs?.includes("videos") === false
          ? [
              {
                code: "add_channel_videos",
                message: actionMessage("add_channel_videos"),
                call: again({ "filter.tab": ["videos"] }),
              },
            ]
          : [];
      }
      // Download as the kind the entries have: the `again` edit of the list
      // task, which adds the list again as Add the list again builds it
      // (`listAgainCall`), with the kind set to the one kind they have, or as
      // served when they have several, for the turned-away entries alone, so
      // the entries the walk kept aren't fetched again.  Never when the
      // entries have no part of any kind, which as served would fail again.
      case "entries_wrong_kind": {
        const has = (params["has"] ?? []) as ReadonlyArray<string>;
        const k = has.length === 1 ? has[0]! : "as_served";
        return has.length === 0
          ? []
          : [
              {
                code: "take_kind",
                params: { kind: k },
                message: english(actionEntry("take_kind"), { kind: k }),
                call: taskCall(t, { again: { kind: k } }),
              },
            ];
      }
      // Get it signed in: the download made again, going out signed in.
      // Only once the task has ended, as a Retry applies; a done one is
      // downloaded again, a failed or cancelled one retried.
      // The site's own pick to `better`: its downloads use the sign-in
      // whenever the site gives signed-in people more.  A list's notice
      // offers neither: the one would make the list again, and `better`
      // never spends the account on a list's downloads.
      case "better_signed_in":
        if (listOffer(t) !== undefined) return [];
        return [
          ...(ended
            ? [
                {
                  code: "get_it_signed_in",
                  params: {},
                  message: actionMessage("get_it_signed_in"),
                  call: taskCall(t, {
                    signedIn: true,
                    retry: true,
                    choices: { duplicates: "again" },
                  }),
                },
              ]
            : []),
          {
            code: "always_for_site",
            params: { site: params["site"] },
            message: english(actionEntry("always_for_site"), { site: String(params["site"]) }),
            call: {
              _tag: "edit",
              batch: [{ ref: { _tag: "signin", site: params["site"] }, patch: { use: "better" } }],
            },
          },
        ];
      // Download the list: the item's task walks the list once it has ended.
      case "took_item":
        return ended
          ? [
              {
                code: "take_list",
                message: actionMessage("take_list"),
                call: taskCall(t, { choices: { itemOrList: "list" }, retry: true }),
              },
            ]
          : [];
      // Download the rest of the list it names, inside the walk while the
      // task hasn't ended, with its size and the slot for its yes.
      case "kept_first": {
        const rest = params["entry"] === undefined ? {} : { entry: params["entry"] };
        return [
          {
            code: "take_rest",
            message: actionMessage("take_rest"),
            call: taskCall(t, ended ? { rest, retry: true } : { rest }),
            slots: [{ at: ["batch", 0, "patch", "rest", "sizeOk"], need: "sizeOk" }],
            ...(size === undefined ? {} : { size }),
          },
        ];
      }
      // Walk it again: a Retry of the ended list task walks every kept list.
      case "list_not_walked":
        return ended
          ? [
              {
                code: "walk_again",
                message: actionMessage("walk_again"),
                call: taskCall(t, { retry: true }),
              },
            ]
          : [];
      case "duplicate":
        return [verbAction("download_again", t)];
      case "rework_not_made":
        return (params["reason"] as Obj | undefined)?.["code"] === "rework_refused"
          ? [verbAction("download_again", t)]
          : [reworkAction(t)];
      case "segments_missing":
        return [reworkAction(t)];
      case "subtitle_tracks_gone":
        return goneTrackFixes(params, t, plan, ended);
      case "subtitles_not_embedded":
        return [reworkAction(t, { "embed.subtitles": true })];
      // The delivered file made H.264 with the task's Convert on.
      case "no_h264":
        return ended
          ? [
              (() => {
                const call = taskCall(t, {
                  choices: { "quality.codec": "h264", "convert.missing": true },
                  retry: true,
                  rework: ["media"],
                });
                return {
                  code: "convert_it",
                  message: actionMessage("convert_it"),
                  ...deletesMark(call),
                  call,
                };
              })(),
            ]
          : [];
      // Where each Conversion quality and speed word's encoder numbers are kept.
      case "encoder_fallback":
        return [showSetting("encoders")];
      case "extra_not_made": {
        const output = String(params["output"] ?? "");
        const key = extraChoice[output];
        // Nothing makes an extra for a result the user deleted.
        if (key === undefined || (params["reason"] as Obj | undefined)?.["code"] === "deleted")
          return [];
        // A cover the pass went without is made again by rework.
        if (output === "thumbnail" && plan.choices[key]?.value !== true)
          return plan.choices["embed.cover"]?.value === true ? [reworkAction(t)] : [];
        const on = plan.choices[key]?.value === true;
        return [
          {
            code: "make_extra",
            params: { output },
            message: english(actionEntry("make_extra"), { output }),
            call: taskCall(t, on ? { retry: true } : { choices: { [key]: true }, retry: true }),
          },
        ];
      }
      default:
        return [];
    }
  };

  // Each hold's and each failure's fixes, by its code, decided here for
  // every code (ARCHITECTURE.md, Failures): what its view shows as its
  // actions.  A hold Try now passes shows Try now instead.  Notices' are
  // `noticeActions`'.  A fix another record carries, or one not built yet,
  // is named beside the code that gets none here.
  // `off`: whether the sign-in of the site the failure names is Off.
  // `offers`: the site's ways in beside a sign-in's fix.
  type Fixes = (
    params: Obj,
    t: TaskRow,
    plan: Plan,
    off: boolean,
    src: SourcesOf,
    offers: OffersOf,
  ) => ReadonlyArray<Obj>;
  const none = () => [];
  const folderPick: Fixes = (p, t, plan) => [pickFolder(t, String(p["path"] ?? plan.folder.value))];
  // A download that got no answer, which a VPN or proxy may be needed for:
  // the route, which the app opens in Settings and other clients name.
  const showRoute = () => [showSetting("route")];
  // What a hold's view reads beyond the task's row: what a hold waiting on
  // another task shows of it (`movesOf`), and the folder with the restart
  // its edit takes (`folderRestart`).
  interface HoldCtx {
    readonly sources: SourcesOf;
    readonly offers: OffersOf;
    // The sites a `sign_in` hold names whose sign-in is Off.
    readonly off: ReadonlySet<string>;
    // The sites whose block met a look-up without the sign-in they have, which
    // the next try would use if it were always used (`mayWantSignIn`).
    readonly unused: ReadonlySet<string>;
    readonly moving: (task: string) => Moves;
    readonly folder?: { readonly value: string; readonly restart: Obj };
  }
  const pickHeld = (t: TaskRow, c: HoldCtx) =>
    c.folder === undefined ? [] : [pickFolder(t, c.folder.value, c.folder.restart)];
  // The sign-in a wait offers where one may get past it too.
  const signInToo = (p: Obj, t: TaskRow, c: HoldCtx) =>
    p["signIn"] !== true
      ? []
      : c.off.has(String(p["site"]))
        ? [turnOnSignIn(p, t, false)]
        : [signInAction("sign_in", p, c.sources), ...c.offers(String(p["site"]))];
  const holdFixes: {
    readonly [code in keyof typeof holds]: (p: Obj, t: TaskRow, c: HoldCtx) => ReadonlyArray<Obj>;
  } = {
    // By why it waits: the site's sign-in turned Off is turned on; an
    // account the site refused the item is another account's to get past.
    // Beside each sign-in's fix, the site's ways in that need no Explore,
    // but where only a source that knows its browser helps.
    sign_in: (p, t, c) => {
      const site = String(p["site"]);
      if (c.off.has(site)) return [turnOnSignIn(p, t, false)];
      if (p["why"] === "user_agent") return [signInAction("sign_in", p, exploreOf)];
      const fixes =
        p["why"] === "refused"
          ? [
              signInAction("sign_in", p, c.sources),
              signInAction("sign_in_other_account", p, c.sources),
            ]
          : p["why"] === "no_access"
            ? [signInAction("sign_in_other_account", p, c.sources)]
            : p["why"] === "account_age" || p["why"] === "account_members"
              ? [
                  signInAction("get_access", p, c.sources),
                  signInAction("sign_in_other_account", p, c.sources),
                ]
              : [signInAction("sign_in", p, c.sources)];
      return [...fixes, ...c.offers(site)];
    },
    // Try now, the task's own action, comes first; a sign-in is the smaller
    // choice.  A user's own downloader is theirs to update or give up.
    page_unread: (p, t, c) => [
      ...(p["own"] === true ? [resetToolAction(String(p["tool"]))] : []),
      ...signInToo(p, t, c),
    ],
    turned_away: (p, t, c) => [...showRoute(), ...signInToo(p, t, c)],
    link_stopped: (_p, t) => [
      newLinkAction(t),
      ...(linkStateOf(t).refused?.link === undefined ? [] : [startOverLink(t)]),
    ],
    account_check: (p, _t, c) => [
      signInAction("confirm_at_site", p, c.sources),
      ...c.offers(String(p["site"])),
    ],
    // The shared key's allowance is spent: the user's own key for the site
    // ends the wait, where the user can set one (`site_key.<site>`), unless
    // it is already theirs that ran out.
    allowance: (p) =>
      p["own"] === true || !Object.hasOwn(settingFields, `site_key.${String(p["site"])}`)
        ? []
        : [
            {
              code: "use_own_key",
              params: { site: String(p["site"]) },
              message: english(actionEntry("use_own_key"), { site: String(p["site"]) }),
            },
          ],
    folder_full: (_p, t, c) => pickHeld(t, c),
    slot: none,
    tool_setup: none,
    tool_retry: none,
    no_connection: showRoute,
    // A drive gone for good; one that holds the user's own tool
    // takes Arroxy's own instead, which the step then runs.
    folder_offline: (p, t, c) =>
      typeof p["tool"] === "string" ? [resetToolAction(p["tool"])] : pickHeld(t, c),
    same_parts: none, // its task's moves (`heldOn`)
    earlier_delivery: none,
    replace_unfinished: none,
    day_open: none, // its task's moves (`heldOn`)
    route_down: none,
    proxy_unusable: showRoute,
    system_proxy_down: none,
    not_yet: none,
    not_yet_untimed: none,
    live_processing: none,
    cooldown: none,
    after_trial: none,
    quota: none,
    pacing: none,
    looking_up: none,
    backoff: none,
    no_answer: showRoute,
    failing: none,
    // A site that refuses whoever isn't signed in may read as one that
    // refuses the network.  Whether Sites tried the account by itself or not
    // (ARCHITECTURE.md, Failures, "A bare refusal tries the sign-in once"),
    // using it always is the person's to choose: at a site that did refuse the
    // network, it is a risk.
    blocked: (p, _t, c) => [
      ...(c.unused.has(String(p["site"]))
        ? [
            {
              code: "always_sign_in",
              params: { site: p["site"] },
              message: english(actionEntry("always_sign_in"), { site: String(p["site"]) }),
              call: {
                _tag: "edit",
                batch: [{ ref: { _tag: "signin", site: p["site"] }, patch: { use: "always" } }],
              },
            },
          ]
        : []),
      ...showRoute(),
    ],
    processor_backoff: none,
  };
  // A tool fix's edit: `first`, then the Retry of every task the tool its
  // `params.tool` names failed, its own and the others alike (ARCHITECTURE.md,
  // Failures, "A tool's fix"), at `toolSetAt`, then `rest`.  A fix built
  // with it joins `toolFixes`, so `toolSetOf` knows the set by the
  // action's code, whatever copies the action.  Kept beside `failureFixes`:
  // a tool failure added there whose fix sets its tool up again or changes
  // it builds its call here.
  const toolSetAt = 1;
  const toolFixCall = (first: Obj, tool: unknown, rest: ReadonlyArray<Obj> = []) => ({
    _tag: "edit",
    batch: [
      first,
      {
        ref: {
          _tag: "task",
          where: {
            state: ["failed"],
            trouble: toolFailures.map((code) => ({ of: "failure", code, about: String(tool) })),
          },
        },
        patch: { retry: true },
      },
      ...rest,
    ],
  });
  const toolFixes: ReadonlySet<string> = new Set([
    "set_up_again",
    "reset_tool_and_retry",
    "use_found_tool_and_retry",
  ]);
  // The tasks tool `tool` failed that a tool fix retries (`toolFixCall`):
  // not a remake while another remake of its result hasn't ended, whose
  // Retry it skips (`remake_underway`).  Read from the rows' own columns:
  // `select` tells a task's trouble from its record, and a failed task's
  // record reads this for its own fixes.  Its `about` is `troubleOf`'s;
  // were a tool's name also a site's word, `select` would match that
  // site's failures too, and this not.
  const toolFailedBy = (tool: string) =>
    Effect.map(
      sql
        .unsafe<{ id: string; failure_params: string | null; rework: string | null }>(
          `SELECT id, failure_params, rework FROM tasks_tasks t
          WHERE end_state = 'failed' AND failure_code IN (SELECT value FROM json_each(?))
            AND json_extract(failure_params, '$.tool') = ?
            AND NOT (json_extract(rework, '$.action') IS 1 AND EXISTS (
              SELECT 1 FROM tasks_tasks o WHERE o.ended IS NULL AND o.id <> t.id
                AND json_extract(o.rework, '$.action') IS 1
                AND json_extract(o.rework, '$.result') = json_extract(t.rework, '$.result')))`,
          [JSON.stringify(toolFailures), tool],
        )
        .pipe(Effect.orDie),
      (rows) => rows.filter((t) => aboutOf(parse(t.failure_params)).about === tool),
    );
  // Fix `a`'s set of a tool's failures, for a tool fix: the tasks it holds,
  // and the positions in `a`'s batch whose set holds an action's remake,
  // which its Retry runs again (`DeleteFacts`): its second, when the tool
  // failed such a remake.
  const toolSetOf = (a: Obj) =>
    Effect.gen(function* () {
      if (!toolFixes.has(String(a["code"])))
        return { ids: new Set<string>(), remaking: new Set<number>() };
      const held = yield* toolFailedBy(String((a["params"] as Obj | undefined)?.["tool"]));
      return {
        ids: new Set(held.map((t) => t.id)),
        remaking: new Set(held.some(remakes) ? [toolSetAt] : []),
      };
    });
  // Fix `a` sent as `call`: its marks (`deletesMarkOver`) and `count`,
  // how many tasks it reaches: `named`, the tasks its batch names apart
  // from a tool's set, and the tasks that set holds, each once.
  // `remaking`: the positions of its batch apart from that set's that run
  // a remake again.
  const fixMarks = (a: Obj, call: Obj, named: Iterable<string>, remaking: Iterable<number>) =>
    Effect.map(toolSetOf(a), (set) => {
      const count = new Set([...named, ...set.ids]).size;
      return {
        count,
        marks: deletesMarkOver(call, count, {
          remaking: new Set([...remaking, ...set.remaking]),
        }),
      };
    });
  // ... and the task the fix is offered on, when it failed otherwise, as
  // one the user's own tool ran for and failed (`ownRan`).
  const andItsTask = (t: TaskRow) =>
    (toolFailures as ReadonlyArray<string>).includes(t.failure_code ?? "")
      ? []
      : taskCall(t, { retry: true }).batch;
  // The tool's Set up again and the Retry of every task it failed, in one
  // edit; the tool's own stays on the core's record (front.ts).
  const setUpAgain: Fixes = (p) => [
    {
      code: "set_up_again",
      params: { tool: p["tool"] },
      message: english(actionEntry("set_up_again"), { tool: String(p["tool"]) }),
      call: toolFixCall({ ref: { _tag: "queue" }, patch: { retryTool: p["tool"] } }, p["tool"]),
    },
  ];
  // Set up again and retry, and the tools folder the failure names.
  const setUpAgainOrShow: Fixes = (p, t, plan, off, src, offers) => [
    ...setUpAgain(p, t, plan, off, src, offers),
    ...(typeof p["path"] === "string"
      ? [
          {
            code: "show_folder",
            params: { path: p["path"] },
            message: english(actionEntry("show_folder"), { path: p["path"] }),
          },
        ]
      : []),
  ];
  // The tool's own file unset, so Arroxy's runs, and the task's Retry, in
  // one edit.
  const resetToolAndRetry: Fixes = (p, t) => [
    {
      code: "reset_tool_and_retry",
      params: { tool: p["tool"] },
      message: english(actionEntry("reset_tool_and_retry"), { tool: String(p["tool"]) }),
      call: toolFixCall(
        { ref: { _tag: "setting", key: `tools.${String(p["tool"])}` }, patch: { value: null } },
        p["tool"],
        andItsTask(t),
      ),
    },
  ];
  // Each file found for the tool made the user's own, and the task's Retry,
  // in one edit; the front offers it only to the core's own computer.
  // `foundChanged` tells such a task again when its tool's finds change, by
  // what it last told of (each tool's finds, as one string).
  let toldFound = new Map<string, string>();
  const useFoundAndRetry: Fixes = (p) =>
    (env.found?.() ?? [])
      .filter((f) => f.tool === p["tool"])
      .map((f) => ({
        code: "use_found_tool_and_retry",
        params: {
          tool: f.tool,
          path: f.path,
          ...(f.version === undefined ? {} : { version: f.version }),
        },
        message: english(actionEntry("use_found_tool_and_retry"), {
          tool: f.tool,
          path: f.path,
        }),
        call: toolFixCall(
          { ref: { _tag: "setting", key: `tools.${f.tool}` }, patch: { value: f.path } },
          f.tool,
        ),
      }));
  // A site's sign-in mode to Auto and the task's Retry, in one edit.
  // A failed task's retries it too; a waiting one goes on by itself once
  // a sign-in comes (`retry` false).
  const turnOnSignIn = (p: Obj, t: TaskRow, retry = true) => ({
    code: "turn_on_sign_in",
    params: { site: p["site"] },
    message: english(actionEntry("turn_on_sign_in"), { site: String(p["site"]) }),
    call: {
      _tag: "edit",
      batch: [
        { ref: { _tag: "signin", site: p["site"] }, patch: { mode: "auto" } },
        ...(retry ? taskCall(t, { retry: true }).batch : []),
      ],
    },
  });
  const siteReasonFixes = (p: Obj, t: TaskRow, off: boolean, src: SourcesOf, offers: OffersOf) =>
    off
      ? [turnOnSignIn(p, t)]
      : p["signedIn"] === false
        ? []
        : [
            signInAction("get_access", p, src),
            signInAction("sign_in_other_account", p, src),
            ...offers(String(p["site"])),
          ];
  // An answer a sign-in may change, where none was tried: Retry, the task's
  // own verb, goes on signed in once there is one.
  const signInHere: Fixes = (p, t, _plan, off, src, offers) =>
    off ? [turnOnSignIn(p, t)] : [signInAction("sign_in", p, src), ...offers(String(p["site"]))];
  // The failures whose fixes are sign-in fixes, which follow the site's mode
  // and where its sign-in comes from: each is read with both, and told when
  // either changes (`fixesChanged`).
  const signInFailureFixes = {
    // The site's reason, and while its sign-in is Off the mode change that
    // lets a sign-in try.
    // A failure met with no account having tried offers only Retry, the
    // task's own verb, which goes signed in once the sign-in is on.
    age_restricted: (p, t, _plan, off, src, offers) => siteReasonFixes(p, t, off, src, offers),
    members_only: (p, t, _plan, off, src, offers) => siteReasonFixes(p, t, off, src, offers),
    site_answered: (p, ...rest) => (p["signIn"] === true ? signInHere(p, ...rest) : []),
    gone_or_closed: (p, ...rest) => (p["signIn"] === true ? signInHere(p, ...rest) : []),
    nothing_signed_out: signInHere,
    preview_only: (p, t, plan, off, src, offers) =>
      off || p["signedIn"] !== true
        ? signInHere(p, t, plan, off, src, offers)
        : [signInAction("sign_in_other_account", p, src), ...offers(String(p["site"]))],
  } satisfies { readonly [code in keyof typeof failures]?: Fixes };
  const signInFailures: ReadonlySet<string> = new Set(Object.keys(signInFailureFixes));
  const failureFixes: { readonly [code in keyof typeof failures]: Fixes } = {
    ...signInFailureFixes,
    wrong_kind: none, // take_kind: not built
    filtered_out: (p, t) => [unsetFilters(t, (p["filters"] ?? []) as ReadonlyArray<string>)],
    gone: none, // check_again: the task's own verb (verbs.ts)
    not_read: none, // retry is the task's verb
    host_not_found: none, // retry is the task's verb
    unsupported_link: none,
    already_subscribed: none, // remove: not built
    pick_folder: folderPick,
    folder_not_shared: folderPick,
    folder_never_shared: folderPick,
    no_downloader_on_route: none,
    // The tools folder too, for an antivirus exclusion.
    tool_blocked: setUpAgainOrShow,
    tool_changed: setUpAgainOrShow,
    tool_check_failed: setUpAgain,
    // Another build of it, which the system may know; Arroxy's own where the
    // user's was refused (`ownRan`).
    tool_refused: useFoundAndRetry,
    no_tool_for_platform: useFoundAndRetry,
    own_tool_missing: resetToolAndRetry,
    live_not_supported_yet: none,
    not_live: none, // retry is the task's verb
    geo_restricted: none,
    blocked_in_country: none,
    restricted_here: none,
    drm: none,
    streamed_only: none, // retry is the task's verb
    token_sign_in_not_supported_yet: none,
    password_needed: none, // a choice that takes one: not built
    reddit_list_refused: none,
    share_not_followed: none,
    no_files: none,
    files_unsupported: none,
    started_over_often: none, // retry is the task's verb, which begins again
    site_refused: none, // retry is the task's verb, which a lifted site lets through
    pass_failed: none, // retry is the task's verb; use_container: not built
    path_too_long: folderPick,
    subtitles_missing: (p, t) => {
      const offered = (p["offered"] ?? []) as ReadonlyArray<string>;
      return offered.length > 0 ? [takeLanguages(t, offered)] : [];
    },
    subtitle_tracks_gone: (p, t, plan) => goneTrackFixes(p, t, plan, true),
    section_past_end: none,
    section_no_part: (_p, t) => [downloadWhole(t)],
    link_not_recognized: none,
    engine_error: none,
    conversion_failed: (_p, t) => [keepUnconverted(t)],
    short_output: none, // retry is the task's verb
    action_no_change: none,
    source_changed: none,
    result_split: none,
    // Find it on the result the action reads, then Retry; or the item again.
    source_not_found: (p) => [
      {
        code: "find_it",
        message: actionMessage("find_it"),
        call: {
          _tag: "edit",
          batch: [{ ref: { _tag: "result", id: String(p["result"]) }, patch: { locate: {} } }],
        },
      },
      {
        code: "download_again",
        message: actionMessage("download_again"),
        call: {
          _tag: "add",
          inputs: [{ _tag: "link", url: String(p["link"]) }],
          choices: { duplicates: "again" },
          again: true,
        },
      },
    ],
  };

  const holdView = (h: Hold, t: TaskRow, c: HoldCtx) => {
    const task = heldOn(h);
    const on = task === undefined ? undefined : c.moving(task);
    return {
      ...holdViewOf(h),
      ...(on === undefined ? {} : { movedBy: on.movedBy }),
      passes: { startNow: h.startNow, tryNow: h.tryNow },
      ...((p) => (p === undefined ? {} : { progress: p }))(env.holdProgress?.(h)),
      // Try now is the task's own action (`passes.tryNow` says it passes this
      // hold), so no hold lists it: a hold's own fixes stand beside it, as a
      // guessed sign-in's or the route a download that got no answer may
      // need, and a hold on another task Try now passes lists none of that
      // task's moves.
      actions: on !== undefined ? (h.tryNow ? [] : on.actions) : holdFixes[h.code](h.params, t, c),
    };
  };

  const editableView = (e: Editable) => ({
    ...e,
    message: english(editability[e.code], "params" in e ? e.params : undefined),
  });

  // A resolved value as a record says it: a `none` as `none`.
  const valueView = (r: { readonly value?: unknown; readonly none?: true }) =>
    r.none === true ? { value: "none" } : r.value === undefined ? {} : { value: r.value };
  // The resolved choices as `get` and `plan` send them: each with its
  // editability on a task, the step that reads it, and, in a draft, the
  // value refused (`invalid`) or not acted on yet (`notBuilt`).
  const resolvedView = (
    p: Plan,
    o: {
      readonly editable?: (key: string) => Editable | undefined;
      readonly step?: (key: string) => string | undefined;
      readonly own?: (key: string) => { readonly later?: unknown } | undefined;
      readonly checked?: Checked;
    } = {},
  ) =>
    Object.fromEntries(
      [
        ...Object.entries(p.choices).map(([key, r]) => [key, r, undefined] as const),
        ...Object.entries(p.inactive ?? {}).map(([key, x]) => [key, x.choice, x.why] as const),
      ].map(([key, r, why]) => {
        const notBuilt = o.checked?.notBuilt.includes(key) === true;
        const e = o.editable?.(key);
        const s = o.step?.(key);
        const own = o.own?.(key);
        const invalid = o.checked?.invalid[key];
        const refused = p.refused?.[key];
        const reason = notBuilt ? { code: "not_built" as const } : r.reason;
        return [
          key,
          {
            ...(notBuilt ? {} : valueView(r)),
            layer: r.layer,
            source: r.source,
            reason: {
              ...reason,
              message: english(
                reasons[reason.code],
                "params" in reason ? reason.params : undefined,
              ),
            },
            ...(s === undefined ? {} : { step: s }),
            ...(r.asked === undefined ? {} : { asked: { layer: r.asked.layer } }),
            ...(r.pending === undefined ? {} : { pending: r.pending }),
            ...(r.subtitles === undefined ? {} : { subtitles: r.subtitles }),
            ...(r.beneath === undefined
              ? {}
              : {
                  beneath: {
                    ...valueView(r.beneath),
                    layer: r.beneath.layer,
                    ...(r.beneath.listTask === undefined ? {} : { listTask: r.beneath.listTask }),
                    source: r.beneath.source,
                  },
                }),
            ...(own === undefined ? {} : { own }),
            ...(e === undefined ? {} : { editable: editableView(e) }),
            ...(invalid === undefined ? {} : { invalid }),
            ...(why === undefined
              ? {}
              : {
                  inactive: {
                    ...why,
                    message: english(
                      inactiveCodes[why.code],
                      "params" in why ? why.params : undefined,
                    ),
                  },
                }),
            ...(refused === undefined
              ? {}
              : {
                  refused: {
                    ...refused,
                    message: english(
                      skips[refused.code],
                      "params" in refused ? refused.params : undefined,
                    ),
                  },
                }),
          },
        ];
      }),
    );
  const taskStep = (t: TaskRow) => (key: string) => {
    const r = readerOf(key);
    const kind = r === undefined ? undefined : readerKind[r];
    return kind === undefined ? undefined : stepId(refOf(t.id, t.epoch, kind));
  };

  // Who made an item, as a row names it (`TaskSummary.by`, `named.by`,
  // a listed entry's `by`): its artist, else its uploader, unless that only
  // repeats its title, as a channel's does; an artist never is left out, as
  // of a self-titled song.  An email address, as the Internet Archive gives
  // for one, is no name and no one's to show.
  const makerOf = (
    c:
      | {
          readonly title?: string | undefined;
          readonly artist?: string | undefined;
          readonly uploader?: string | undefined;
        }
      | undefined,
  ) => artistLine(c?.artist) ?? (c?.uploader === c?.title ? undefined : artistLine(c?.uploader));
  // What a task's row shows of its item (contract `TaskSummary`), its
  // maker as `makerOf` names it.  `pasted`: the link
  // the task was added by, whose site an embed's media's own link is not
  // at.
  const summaryOf = (
    link: string,
    catalog: SiteOffer["catalog"],
    list: { readonly total?: number; readonly kind?: ListKind } | undefined,
    site: string,
    pasted?: string,
  ) => {
    const title = catalog.title;
    const by = makerOf(catalog);
    const embeddedFrom =
      pasted === undefined ? undefined : sites().rules.embeddedFrom(pasted, link);
    return {
      link,
      ...(title === undefined ? {} : { title }),
      ...(by === undefined ? {} : { by }),
      ...(embeddedFrom === undefined ? {} : { embeddedFrom }),
      ...(list === undefined
        ? {}
        : {
            list: {
              ...(list.total === undefined ? {} : { total: list.total }),
              ...(list.kind === undefined ? {} : { kind: list.kind }),
              entryWord: sites().rules.entryWordOf(site, list.kind),
            },
          }),
    };
  };
  // How long an item runs, as `TaskSummary.duration`, `named.duration` and
  // a listed entry's `duration` say it, in whole milliseconds: none for a
  // list, nor for a stream still live, whose length is still to come, nor
  // where the site gave none or under half a second.
  const lengthOf = (isList: boolean, duration: number | undefined, live: string | undefined) =>
    isList || duration === undefined || duration < 500 || live === "live"
      ? {}
      : { duration: Math.round(duration) };
  // A task's summary: its offer's; else, for a list's video no probe has
  // answered yet, what its listing said of it; else, between a restart
  // or a reprobe and the probe that answers it, what Library knows of its
  // item, so its title stays while it is probed again; for a list task
  // before its first probe ends, what Library knows of the list its walk
  // is listing, as soon as its first header names it, so a list whose
  // question opened before the probe ended is named by it.  An item
  // Library never recorded has none.
  const summaryOfTask = (t: TaskRow, o: SiteOffer | undefined) =>
    Effect.gen(function* () {
      const s = yield* ownSummaryOf(t, o);
      if (s?.list === undefined) return s;
      // A list's row whose link names an item in it says which: the item,
      // with its title, who made it and its length as Library knows them,
      // else as an entry of that list gives them, which a listing records.
      const r = sites().rules.recognize(inputUrl(t));
      if (r._tag !== "link" || r.names !== "both" || r.item === undefined) return s;
      const item = r.item;
      const catalog = (yield* library.known(item))?.catalog;
      const entry = (yield* library.entriesLeadingTo(item)).find(
        (e) => e.list.site === t.item_site && e.list.id === t.item_id,
      );
      const title = catalog?.title ?? entry?.title;
      const by = makerOf(catalog) ?? makerOf(entry?.catalog);
      return {
        ...s,
        named: {
          item,
          ...(title === undefined ? {} : { title }),
          ...(by === undefined ? {} : { by }),
          ...lengthOf(false, entry?.duration, entry?.live),
        },
      };
    });
  const ownSummaryOf = (t: TaskRow, o: SiteOffer | undefined) =>
    Effect.gen(function* () {
      // An action on a result says which, and what it does to it.
      const acting = resultOf(t);
      if (acting !== undefined && o !== undefined) {
        const a = yield* addRow(t.add_key);
        // A remake in place rewrites no stream, whatever its choices ask for.
        const did = remakes(t) ? [] : didOf(Object.entries(parse<Obj>(a?.choices ?? null) ?? {}));
        return {
          ...summaryOf(o.link, o.catalog, undefined, t.item_site ?? ""),
          of: [{ _tag: "result" as const, id: acting }],
          ...(did.length === 0 ? {} : { did }),
        };
      }
      // A video looked up alone that its add can switch back to its list
      // reads as that list did, whose video it names.
      if ((yield* switchOf(t)) === "list") {
        const k = yield* rememberedList(t);
        if (k?.list !== undefined) return summaryOf(k.link, k.catalog, k.list, k.key.site);
      }
      const sized = fileSize(o);
      if (o !== undefined)
        return {
          ...summaryOf(o.link, o.catalog, o.list, t.item_site ?? "", inputUrl(t)),
          ...(o.file === undefined
            ? {}
            : { sort: o.file.sort, ...(sized === undefined ? {} : { size: sized }) }),
          ...(o.file?.restarts === true ? { restarts: true as const } : {}),
          ...lengthOf(o.list !== undefined, o.duration, o.live),
        };
      // A list's video no probe has answered yet, as one added paused, or
      // one whose look-up failed: what its listing said of it, unless its
      // probe found it is a list and is listing that.
      const walked = t.item_site === null ? yield* lists.ownList(t.id, t.epoch) : undefined;
      const kept =
        t.item_site === null && walked === undefined ? yield* lists.decisionOf(t.id) : undefined;
      const entry =
        kept === undefined || kept.isList ? undefined : yield* library.entry(kept.entry);
      if (kept !== undefined && entry !== undefined) {
        const title = entry.catalog.title ?? entry.title;
        return {
          ...summaryOf(
            inputUrl(t),
            title === undefined ? entry.catalog : { ...entry.catalog, title },
            undefined,
            kept.leadsTo.site,
            inputUrl(t),
          ),
          ...lengthOf(false, entry.duration, entry.live),
        };
      }
      const own =
        t.item_site !== null && t.item_id !== null ? { site: t.item_site, id: t.item_id } : walked;
      if (own === undefined) return undefined;
      const k = yield* library.known(own);
      return k === undefined
        ? undefined
        : {
            ...summaryOf(k.link, k.catalog, k.list, own.site, inputUrl(t)),
            ...lengthOf(k.list !== undefined, k.duration, undefined),
          };
    });

  // The list a task's summary says "list" of, when it does: the list its add
  // can switch it to, else its own item or the list its listing named.
  const summaryListOf = (t: TaskRow) =>
    Effect.gen(function* () {
      if ((yield* switchOf(t)) === "list") {
        const k = yield* rememberedList(t);
        if (k?.list !== undefined) return k.key;
      }
      return t.item_site !== null && t.item_id !== null
        ? { site: t.item_site, id: t.item_id }
        : yield* lists.ownList(t.id, t.epoch);
    });
  const offerView = (t: TaskRow, o: SiteOffer) => ({
    item: { site: t.item_site, id: t.item_id },
    link: o.link,
    catalog: o.catalog,
    signInNeeded: o.signInNeeded === true,
    ...(o.live === undefined ? {} : { live: o.live }),
    ...(o.availableAt === undefined ? {} : { availableAt: o.availableAt }),
    ...(o.list === undefined
      ? {}
      : {
          entries: {
            kind: o.list.kind,
            newestFirst: o.list.newestFirst,
            ...(o.list.changes === true ? { changes: true } : {}),
            ...(o.list.total === undefined ? {} : { total: o.list.total }),
          },
        }),
    parts: o.parts.map((p) => ({
      id: p.id,
      kind: p.kind,
      ...(p.language === undefined ? {} : { language: p.language }),
      ...(p.original === undefined ? {} : { original: p.original }),
      ...(p.siteDefault === true ? { siteDefault: true } : {}),
      ...(p.size === undefined ? {} : { size: p.size }),
      ...(p.aiDubbed === undefined ? {} : { aiDubbed: p.aiDubbed }),
      ...(p.audioDescription === undefined ? {} : { audioDescription: p.audioDescription }),
      ...(p.automatic === true ? { automatic: true } : {}),
      ...(p.translated === true ? { translated: true } : {}),
    })),
    // Each format's fields as the contract names them, absent when unknown;
    // the engine's own ranking data (`demoted`) stays in the core.
    formats: o.formats.map((f) =>
      Object.fromEntries(
        Object.entries({
          id: f.id,
          carries: f.carries,
          container: f.container,
          width: counted(f.width),
          height: counted(f.height),
          pictureSize: counted(pictureSize(f)),
          frameRate: f.frameRate,
          hdr: f.hdr,
          videoCodec: f.videoCodec,
          audioCodec: f.audioCodec,
          bitrate: counted(f.bitrate),
          audioBitrate: counted(f.audioBitrate),
          channels: counted(f.channels),
          sampleRate: counted(f.sampleRate),
          size: counted(f.size),
          sizeApprox: counted(f.sizeApprox),
          drc: f.drc,
          aiUpscaled: f.aiUpscaled,
          segmented: f.segmented,
          noPart: f.noPart,
          enhancedBitrate: f.enhancedBitrate,
          flaw: f.flaw,
          spatialAudio: f.spatialAudio,
        }).filter(([, v]) => v !== undefined),
      ),
    ),
    outputs: o.outputs.filter(
      (x) =>
        x === "media" ||
        x === "subtitles" ||
        x === "thumbnail" ||
        x === "description" ||
        x === "metadata",
    ),
    ...(o.vr === undefined ? {} : { vr: o.vr }),
    ...offerTimeline(o),
    // Where the link starts, for an item's offer, before its end when known.
    ...((r) =>
      r._tag !== "link" ||
      r.start === undefined ||
      o.list !== undefined ||
      (o.duration !== undefined && o.duration > 0 && r.start >= o.duration)
        ? {}
        : { start: r.start })(sites().rules.recognize(inputUrl(t))),
  });

  // A question as its task's record carries it: the step it holds, when it
  // opened, its prompts, what the add's choices give with the
  // preselections (over the sample while it is pending), and its answer,
  // Accept and Discard as the core composed them.
  const promptView = (p: Prompt) => ({
    _tag: "choice",
    message: choiceMessages[p.key as keyof typeof choiceMessages],
    choice: p.key,
    ...(p.options === undefined
      ? {}
      : {
          options: p.options.map((o) => ({
            value: o.value,
            message: o.message,
            ...(o.detail === undefined ? {} : { detail: o.detail }),
          })),
        }),
    ...(p.preselected === undefined ? {} : { preselected: p.preselected.value }),
    why: {
      ...p.why,
      message: english(reasons[p.why.code], "params" in p.why ? p.why.params : undefined),
    },
    ...(p.actsWhile === undefined ? {} : { actsWhile: p.actsWhile }),
    ...(p.own === true ? { own: true } : {}),
  });
  // The choices a question's composed answer writes: the draft its
  // planned view's profile offers copy.
  const nonEmptyActions = (key: string, acts: ReadonlyArray<Obj>) =>
    acts.length === 0 ? {} : { [key]: acts };
  // Whether a question's Discard removes its task now, which its action
  // marks `deletes`: before any answer beyond item or list and before any
  // output started; a list's task makes no output, so only an answer counts.
  // A question of a kind the link lacks (`missing`) has no answer to decline,
  // so an answer before it doesn't keep Discard from removing the task.
  const discardRemoves = (t: TaskFacts, list: boolean, missing = false) =>
    Effect.map(
      rounds.decidedBefore(t.id),
      (answered) =>
        (missing || !answered) && (list || (t.started === null && t.media_delivered === 0)),
    );
  const deleting = (a: Obj, yes: boolean) => (yes ? { ...a, deletes: true } : a);

  // The prompt of a kind the link lacks, as the record carries it.  Its
  // reason names what the link lacks (`lackedOf`), or `lacks`, what a
  // list's entries lack, which their merged `has` can't tell.
  const missingView = (m: Missing, lacks = lackedOf(m.kind, m.has)) => {
    const message = english(reasons.kind_missing, { kind: lacks });
    return {
      _tag: "missing",
      message,
      kind: m.kind,
      has: m.has,
      from: m.from,
      options: m.options,
      ...(m.preselected === undefined ? {} : { preselected: m.preselected }),
      why: { code: "kind_missing", params: { kind: lacks }, message },
    };
  };
  const questionView = (
    t: TaskFacts,
    a: AddRow,
    plan: Plan,
    q: Asked,
    offer: Offer | undefined,
    ctx: Ctx,
  ) =>
    Effect.gen(function* () {
      const at = yield* now;
      const open = yield* rounds.open(t.id, t.epoch);
      const sample =
        offer === undefined ? sampled(yield* layersOf(t, a), knownOf(t, a)) : undefined;
      const shown = sample?.plan ?? plan;
      const state = stateOf(t);
      const planned = yield* plannedOf({
        task: t.id,
        offer: offer === undefined ? "sample" : "task",
        ...(sample === undefined ? {} : { sample: sample.type }),
        profile: profileOf(t, a),
        pin: t.pin,
        plan: shown,
        editable: (k) => editabilityOf(state, k, ctx),
        step: taskStep(t),
        needsProbe: offer === undefined,
        ...(yield* Effect.map(signInNeed(t, offer), (site) =>
          site === undefined ? {} : { signIn: site },
        )),
        unknownNames: offer === undefined,
        work: (yield* workPathOfFacts(t)) ?? workPathOf(shown.folder.value, t.id),
        actions: yield* taskOffers(t, q.draft),
        at,
      });
      return {
        step: stepId(stepRef(t, q.holds[0]!)),
        opened: rfc3339(open?.opened ?? at),
        ...(q.pending ? { pending: true } : {}),
        ...(offer === undefined || q.pending ? {} : { offer: offerView(t, offer) }),
        prompts: q.missing === undefined ? q.prompts.map(promptView) : [missingView(q.missing)],
        ...(q.missing === undefined && q.unasked !== undefined ? { unasked: q.unasked } : {}),
        plan: { planned: [planned] },
        ...(q.answer === undefined ? {} : { answer: q.answer }),
        ...(q.saved === undefined ? {} : { savedAnswer: q.saved }),
        actions: [
          ...(q.accept === undefined ? [] : [q.accept]),
          ...(q.paused === undefined ? [] : [q.paused]),
          ...(q.save === undefined ? [] : [q.save]),
          deleting(q.discard, yield* discardRemoves(t, false, q.missing !== undefined)),
        ],
      };
    });

  // A list's question as its task's record carries it: the screen it
  // holds (the asking list's, on its entry for a nested list), its choice
  // prompts and its entries prompt, what an entry's task would get over the
  // library type's sample, and its answer, Accept and Discard.
  const screenIdOf = (t: TaskRow, via: string) =>
    `${t.id}.${t.epoch}.screen${via === "" ? "" : `.${via}`}`;
  // How many of the entries not listed yet the library has: what it
  // recorded of the list before, past the listed entries' own, never more
  // than the rest the site counts.  None where it can't tell, as without
  // that count.
  const restHadOf = (q: ListQuestion, plan: Plan) =>
    Effect.gen(function* () {
      const rest = q.total === undefined ? 0 : Math.max(0, q.total - q.shown.length);
      if (q.list === undefined || q.pending || rest === 0) return 0;
      const recorded = yield* library
        .hadIn(
          q.list,
          kindOf(plan),
          plan.choices["duplicates"]?.value as Duplicates | undefined,
          true,
        )
        .pipe(Effect.orElseSucceed(() => 0));
      return Math.min(rest, Math.max(0, recorded - q.had));
    });
  const listQuestionView = (t: TaskFacts, a: AddRow, tq: TaskQuestion, ctx: Ctx) =>
    Effect.gen(function* () {
      const at = yield* now;
      const open = yield* rounds.open(t.id, t.epoch);
      const { q, prompts } = tq.list!;
      const own = yield* planOf(t, a);
      const sample = sampled(yield* layersOf(t, a), knownOf(t, a), t.library_type ?? undefined);
      const state = stateOf(t);
      const planned = yield* plannedOf({
        task: t.id,
        offer: "sample",
        sample: sample.type,
        profile: profileOf(t, a),
        pin: t.pin,
        plan: sample.plan,
        editable: (k) => editabilityOf(state, k, ctx),
        step: taskStep(t),
        needsProbe: false,
        unknownNames: true,
        work: workPathOf(sample.plan.folder.value, t.id),
        actions: yield* taskOffers(t, tq.asked.draft),
        at,
      });
      const offer = parse<Offer>(t.offer);
      const hadRest = yield* restHadOf(q, own);
      // The entries the page holds for want of the kind, which an answer may
      // give a profile (`Pick.missing`) or leave to be turned away.
      const found =
        q.kindless === undefined || q.pending || q.entries?._tag !== "which"
          ? undefined
          : yield* missingProfiles(own, q.kindless.has);
      const missing =
        q.kindless === undefined || found === undefined
          ? []
          : [
              {
                ...missingView(
                  {
                    kind: q.kindless.kind,
                    has: q.kindless.has,
                    from: "profile",
                    options: found.options,
                    ...(found.preselected === undefined ? {} : { preselected: found.preselected }),
                  },
                  q.kindless.lacks,
                ),
                entries: q.kindless.ids.length,
                skip: true,
              },
            ];
      const entries =
        q.entries === undefined || q.pending || q.list === undefined
          ? []
          : [
              {
                _tag: "entries",
                message: choiceMessages[q.entries._tag === "which" ? "entries" : "howMany"],
                list: {
                  item: q.list,
                  entryWord: sites().rules.entryWordOf(
                    q.list.site,
                    q.header?.kind as ListKind | undefined,
                    q.tab,
                  ),
                  ...(q.header === undefined
                    ? {}
                    : {
                        kind: q.header.kind,
                        ...(q.tab === undefined ? {} : { tab: q.tab }),
                        ...(q.header.title === undefined ? {} : { title: q.header.title }),
                        ...(q.header.newestFirst ? { newestFirst: true } : {}),
                        ...(q.header.changes === true ? { changes: true } : {}),
                      }),
                },
                listed: {
                  count: q.shown.length,
                  of: {
                    _tag: "listed",
                    where: { walk: { task: t.id, epoch: t.epoch } },
                  },
                },
                had: q.had,
                ...(hadRest === 0 ? {} : { hadRest }),
                ...(q.total === undefined ? {} : { total: q.total }),
                more: q.more,
                ...(q.listing ? { listing: true } : {}),
                ...(q.preselectsRest ? { preselectsRest: true } : {}),
                ...(q.preselectsRestUpTo === undefined
                  ? {}
                  : { preselectsRestUpTo: q.preselectsRestUpTo }),
                looked: q.looked,
                ...(q.failed === undefined ? {} : { failed: q.failed }),
                ...(q.stable ? { positions: true } : {}),
                ...(q.dated ? { dated: true } : {}),
                howMany: q.entries._tag === "howMany",
              },
            ];
      return {
        step: screenIdOf(t, q.via),
        opened: rfc3339(open?.opened ?? at),
        ...(q.pending ? { pending: true } : {}),
        ...(offer === undefined || q.pending ? {} : { offer: offerView(t, offer) }),
        prompts: [...(q.pending ? [] : prompts.map(promptView)), ...entries, ...missing],
        plan: { planned: [planned] },
        ...(tq.asked.answer === undefined ? {} : { answer: tq.asked.answer }),
        ...(tq.asked.saved === undefined ? {} : { savedAnswer: tq.asked.saved }),
        actions: [
          ...(tq.asked.accept === undefined ? [] : [tq.asked.accept]),
          ...(tq.asked.paused === undefined ? [] : [tq.asked.paused]),
          ...(tq.asked.save === undefined ? [] : [tq.asked.save]),
          ...(tq.asked.looks ?? []),
          deleting(tq.asked.discard, yield* discardRemoves(t, true)),
        ],
      };
    });

  // What a record's one-line message says of a task with neither a wait nor
  // a failure to say it: a queued one is then being looked up.
  const stateWords: Readonly<Record<Exclude<TaskState, "failed">, string>> = {
    queued: "Looking up the link",
    active: "In progress",
    done: "Done",
    cancelled: "Cancelled",
  };

  // As the client catalog words `wait.paused`.
  const pausedMessage: Readonly<Record<PausedBy, string>> = {
    task: "Paused",
    add: "Paused with any downloads added with it",
    queue: "Paused with all downloads",
  };

  // An entry's numbers as the contract shows them: the date at once, its
  // same-day count once its day is counted.
  const numbersView = (n: EntryNumbers) => ({
    ...(n.site === undefined ? {} : { site: n.site }),
    ...(n.date === undefined ? {} : { date: n.date }),
    ...(n.place === undefined ? {} : { place: n.place }),
  });
  // A which-entries question's listed entries (the contract's `listed`),
  // by walk: none unless the walk is its task's current epoch.
  type WalkRef = { readonly task: string; readonly epoch: number };
  const currentWalk = (walk: WalkRef) =>
    Effect.gen(function* () {
      const c = yield* walkContext(walk.task);
      return c !== undefined && c.epoch === walk.epoch ? c : undefined;
    });
  const listed = {
    // Each listed entry's id, place in listing order and the stamp a watch
    // compares (`Lists.listedRows`), in listing order.
    rows: (walk: WalkRef) =>
      Effect.flatMap(currentWalk(walk), (c) =>
        c === undefined ? Effect.succeed([]) : lists.listedRows(c),
      ),
    // Each listed entry's id and place in listing order, which `find` pages by.
    order: (walk: WalkRef) =>
      Effect.flatMap(currentWalk(walk), (c) =>
        c === undefined ? Effect.succeed([]) : lists.listedOrder(c),
      ),
    // The records of `entries` the question still lists, every one's
    // without it, in listing order, read under one walk context.  Each
    // carries its task's revision, which stays put while a probe fills an
    // entry in: a client follows them with `watch`.
    records: (walk: WalkRef, entries?: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const c = yield* currentWalk(walk);
        const t = c === undefined ? undefined : yield* taskRow(c.task);
        if (c === undefined || t === undefined) return [];
        const es = yield* lists.listedEntries(c, entries && new Set(entries));
        return es.map((e) => {
          const by = makerOf({ ...e.catalog, title: e.catalog?.title ?? e.title });
          return {
            _tag: "listed",
            ref: { _tag: "listed", walk: { task: t.id, epoch: t.epoch }, entry: e.id },
            revision: String(t.revision),
            message: e.title ?? e.leadsTo.id,
            notices: [],
            actions: [],
            list: e.list,
            numbers: numbersView(e.numbers),
            position: e.position,
            leadsTo: e.leadsTo,
            isList: e.isList,
            ...(e.title === undefined ? {} : { title: e.title }),
            ...(e.catalog === undefined ? {} : { catalog: e.catalog }),
            ...(by === undefined ? {} : { by }),
            ...lengthOf(e.isList, e.duration, e.live),
            probing: e.probing,
            ...(e.result === undefined ? {} : { result: e.result }),
            ...(e.had ? { had: true } : {}),
            ...(e.out === undefined ? {} : { out: coded(turnedAway, e.out.code, e.out.params) }),
            ...(e.preselected ? { preselected: true } : {}),
            ...(e.pastedAs === undefined ? {} : { pastedAs: { input: e.pastedAs } }),
          };
        });
      }),
  };

  // Brings the rows open list questions show in line with Library, and tells
  // the look-ups whose links name what changed there, beside the tasks
  // for as long as the core runs.  It takes the log's changes as
  // they come, a batch at a time: each item changed (what is made or being
  // made of it, its gone mark) or whose result changed is looked up in the
  // shown rows' index, and each walk showing any of them is judged once
  // for the batch (`Lists.judgeLibrary`), under its task's lock, and its
  // task told once if its rows changed, so its record and its `listed`
  // watch follow.  A reader that fell behind, and the start, judge every
  // walk's shown rows, which a restart or an upgrade may have left judged
  // under another library; the look-ups wait for their next change.  A file
  // deleted outside Arroxy sends its change once Library's check finds it
  // gone (`library.ts`, `check`).
  const followLibrary: Effect.Effect<void> = Effect.gen(function* () {
    // Subscribed before the first look, so no change after it is missed.
    const changes = (yield* hub.since(hub.current()))!;
    const judge = (task: string, items?: ReadonlyArray<ItemKey>) =>
      locked(task)(
        Effect.gen(function* () {
          const c = yield* walkContext(task);
          if (c === undefined || c.ended) return yield* lists.forgetWalk(task);
          if (yield* lists.judgeLibrary(c, items)) yield* hub.publish({ type: "task", key: task });
        }),
      ).pipe(
        // One walk's look that fails leaves its rows as they were, to be
        // judged at their next change, and the others go on.
        Effect.catchCause(() => Effect.void),
      );
    const all = Effect.flatMap(lists.indexShown, (tasks) =>
      Effect.forEach(tasks, (task) => judge(task), { discard: true }),
    ).pipe(Effect.catchCause(() => Effect.void));
    yield* all;
    yield* changes.pipe(
      Stream.runForEachArray((batch) =>
        Effect.gen(function* () {
          if (batch.some(isBehind)) return yield* all;
          const items = new Map<string, ItemKey>();
          const results: Array<string> = [];
          for (const e of batch) {
            if (isBehind(e) || e.change.progress === true) continue;
            if (e.change.type === "item") items.set(e.change.key, itemOfKey(e.change.key));
            else if (e.change.type === "result") results.push(e.change.key);
          }
          for (const item of yield* library.itemsOfResults(results))
            items.set(itemKeyOf(item), item);
          if (items.size === 0) return;
          // Whether the library has its item is part of a look-up's task's
          // record and its add's, told with it: their Download again
          // (`verdictOfLookUp`).
          const lookUps = [...(yield* lookUpsOf(new Set(items.keys()))).values()].flat();
          yield* hub.publishAll(
            [...new Set(lookUps.map((q) => q.id))].map((key) => ({ type: "task", key })),
          );
          if (!lists.showsAny()) return;
          for (const [task, its] of yield* lists.walksShowing([...items.values()]))
            yield* judge(task, its);
        }).pipe(Effect.catchCause(() => Effect.void)),
      ),
    );
  }).pipe(Effect.scoped);

  // The duplicates choice by walk, add and their revisions: resolving a
  // list task's plan once per change rather than once per entry.
  const duplicatesMemo = new Map<
    string,
    { readonly duplicates?: Duplicates; readonly codec?: string }
  >();
  const entries: Entries = makeEntries({
    library,
    lists,
    siteKeys: (words) => siteKeysOf(sites().rules, words),
    entryLayers: (d) =>
      Effect.gen(function* () {
        const a = yield* addRow(d.add);
        const own = d.task === undefined ? undefined : yield* taskRow(d.task);
        const walker = yield* taskRow(d.walk.task);
        const pin = own?.pin ?? walker?.pin ?? (yield* settings.currentPin);
        // The profile the entry reads: its task's, else the one its list's
        // task gives its entries (`entryProfileOf`), else its add's.
        const followed = walker === undefined ? undefined : entryProfileOf(walker);
        const profile =
          own !== undefined && a !== undefined
            ? profileOf(own, a)
            : (followed ?? d.profile ?? a?.profile ?? null);
        const r: LayerReader = { profile, pin };
        const s = yield* settings.layers(r.profile, pin);
        const layers = forEntry(yield* entryListLayers(d.walk.task, s, a, r), d.walk.task);
        return { layers, pin, profile };
      }),
    addOf: (key) =>
      Effect.map(addRow(key), (a) =>
        a === undefined
          ? undefined
          : {
              profile: a.profile,
              ...(a.choices === null ? {} : { choices: parse<Obj>(a.choices)! }),
            },
      ),
    duplicatesOf: (walkTask, add, kept) =>
      Effect.gen(function* () {
        const a = yield* addRow(add);
        if (a === undefined) return {};
        const t = yield* taskRow(walkTask);
        // The profile its entries read, which the list's task gave them, else
        // kept when that task was removed, else the add's.
        const profile = t === undefined ? (kept ?? a.profile) : a.profile;
        // Every write that could change it counts in one of these: the
        // list task's revision, the add's, or, once the task is removed,
        // the pin the add's layers are read at now.
        const pin = t === undefined ? yield* settings.currentPin : t.pin;
        const key = `${walkTask}:${t?.revision ?? "-"}:${add}:${a.revision}:${pin}:${profile}`;
        const memo = duplicatesMemo.get(key);
        if (memo !== undefined) return memo;
        const plan =
          t === undefined
            ? resolve(
                yield* entryListLayers(walkTask, yield* settings.layers(profile, pin), a, {
                  profile,
                  pin,
                }),
                undefined,
                { homes: env.homes, home: env.home },
              )
            : yield* planOf(t, a);
        const duplicates = plan.choices["duplicates"]?.value as Duplicates | undefined;
        const codec = convertCodecOf(plan.choices, "video");
        const v = {
          ...(duplicates === undefined ? {} : { duplicates }),
          ...(codec === undefined ? {} : { codec }),
        };
        if (duplicatesMemo.size >= 1_000) duplicatesMemo.clear();
        duplicatesMemo.set(key, v);
        return v;
      }),
    reason: (code, params) => coded(turnedAway, code, params),
    taskView: (task) =>
      Effect.map(taskRecord(task, false), (r) => {
        if (r === undefined) return undefined;
        const s = r.state;
        if (s._tag === "queued" || s._tag === "active") return { _tag: s._tag };
        if (s._tag !== "done") return s;
        const duplicate = (r.notices as ReadonlyArray<Obj>).find((n) => n["code"] === "duplicate");
        return duplicate === undefined ? s : { ...s, duplicate };
      }),
    duplicates: (ids) => endedDuplicates(ids),
    itemTasks: (item) => Effect.map(unendedOf([item]), (tasks) => tasks(item).map((t) => t.id)),
    taskItem: (task) =>
      Effect.map(
        sql<{ input: string; item_site: string | null; item_id: string | null }>`
          SELECT input, item_site, item_id FROM tasks_tasks WHERE id = ${task}`,
        (r) => (r[0] === undefined ? undefined : itemOfTaskRow(r[0])),
      ),
    notice: noticeOf,
  });

  // What a task's layers give each choice beneath the values its started
  // steps read, which say no layer of their own: whose such a value is, as
  // long as the layer that gave it still does.
  const givenTo = (id: string) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      const a = t === undefined ? undefined : yield* addRow(t.add_key);
      if (t === undefined || a === undefined) return {};
      const { started: _started, startedSources: _sources, ...layers } = yield* layersOf(t, a);
      const plan = resolve(layers, parse<Offer>(t.offer), knownOf(t, a));
      return {
        ...plan.choices,
        ...Object.fromEntries(Object.entries(plan.inactive ?? {}).map(([k, x]) => [k, x.choice])),
      };
    });
  // What a hold on a task shows of it: its moves (`movesOf`) and who moves
  // it next, as its record's wait says, Arroxy when it has none.  Kept in
  // `shown` while tasks wait on it.  `via`: the tasks whose holds led here,
  // so it never loops.
  let movesShown: (id: string, via: ReadonlySet<string>) => Effect.Effect<Moves, unknown>;
  // The results of the main outputs each task's epochs delivered that it
  // made itself, not one it had; a remake's is the one its own task first
  // made.  A task that made none is absent.
  const resultsMade = (tasks: ReadonlyArray<string>) =>
    Effect.map(
      sql<{ task: string; result: string }>`
        SELECT DISTINCT o.task, o.result FROM tasks_outputs o
        JOIN tasks_tasks t ON t.id = o.task
        JOIN library_results r ON r.id = o.result
        WHERE o.task IN (SELECT value FROM json_each(${JSON.stringify(tasks)}))
          AND o.output = 'media' AND r.task = coalesce(
            (SELECT a.task FROM library_results a
              WHERE json_extract(t.rework, '$.action') = 1 AND a.id = json_extract(t.input, '$.id')),
            t.id)`,
      (rows): ReadonlyMap<string, ReadonlyArray<string>> => {
        const out = new Map<string, Array<string>>();
        for (const r of rows)
          if (out.get(r.task)?.push(r.result) === undefined) out.set(r.task, [r.result]);
        return out;
      },
    );
  // The size each finished task's record gives its result (`result.size`); one with none is absent.
  const sizesMade = (tasks: ReadonlyArray<Pick<TaskFacts, "id" | "state">>) =>
    Effect.gen(function* () {
      const made = yield* resultsMade(tasks.filter((t) => t.state === "done").map((t) => t.id));
      const sizes = yield* library.sizesOf([...made.values()].flat());
      const out = new Map<string, number>();
      // `sizesOf` gives them newest first.
      const newest = new Map([...sizes.keys()].map((id, i) => [id, i]));
      for (const [task, results] of made) {
        const first = results.toSorted((a, b) => newest.get(a)! - newest.get(b)!)[0]!;
        const size = sizes.get(first);
        if (size != null) out.set(task, size);
      }
      return out as ReadonlyMap<string, number>;
    });
  // The size of what each row's finished tasks made, added up; none for a row that made nothing.
  const sizesTogether = (rows: ReadonlyArray<Pick<FinishedRow, "id" | "whole">>) =>
    Effect.map(sizesMade(rows.flatMap((r) => r.whole)), (sizes) => {
      const out = new Map<string, number>();
      for (const { id, whole } of rows)
        for (const t of whole) {
          const size = sizes.get(t.id);
          if (size !== undefined) out.set(id, (out.get(id) ?? 0) + size);
        }
      return out as ReadonlyMap<string, number>;
    });
  // `added`: as `add` reports the task, whose wait is its question as soon
  // as one exists, pending included, so an agent learns of it before it
  // reports the add done (ARCHITECTURE.md, Adds and subscriptions, "An add
  // is one stored request"); a look-up's only once open, since its quiet
  // wait says it was looked up.
  const taskRecord = (id: string, withOffer: boolean, added = false) =>
    recordOf(id, withOffer, added, new Set());
  const recordOf = (id: string, withOffer: boolean, added: boolean, via: ReadonlySet<string>) =>
    Effect.gen(function* () {
      const t = yield* taskRow(id);
      if (t === undefined) return undefined;
      const a = yield* addRow(t.add_key);
      if (a === undefined) return undefined;
      const q = yield* queueRow;
      const offerOf = parse<Offer>(t.offer);
      const plan = yield* planOf(t, a, offerOf);
      const ctx = yield* ctxOf(t);
      const older = t.ended === null ? (yield* olderOf(t, a)).older : [];
      const pin = yield* settings.currentPin;
      const outs = yield* delivered(t.id, t.epoch);
      const mediaOut = mediaRowOf(outs);
      const resultFiles = mediaOut?.result == null ? [] : yield* library.filesOf(mediaOut.result);
      const made =
        t.ended === null
          ? undefined
          : yield* library.newestOf((yield* resultsMade([t.id])).get(t.id) ?? []);
      const d = dispatcher();
      const w = yield* workOf(t);
      const next = yield* nextSteps(t, w);
      const kept = yield* lists.decisionOf(t.id);
      const decision = kept === undefined ? undefined : yield* entries.decisionView(kept);
      // Its walk's look-ups, which its steps show too.
      const walkRows = isListTask(t) ? yield* lists.walkSteps(t.id, t.epoch) : undefined;
      const refs = [...stepKeys.map((k) => stepRef(t, k)), ...(walkRows ?? []).map((x) => x.ref)];
      // The tasks its steps' holds wait on, each with its actions that move
      // it and who moves it next, which is its own wait's.
      const waitedOn = new Map<string, Moves>();
      for (const ref of refs) {
        const other = heldOn(d.lastHold(ref));
        if (other !== undefined && !waitedOn.has(other))
          waitedOn.set(other, yield* movesShown(other, new Set([...via, t.id])));
      }
      const restart =
        t.ended === null ? folderRestart(editabilityOf(stateOf(t), "folder", ctx)) : undefined;
      // The plan's folder, not the hold's path, which may be the work folder.
      // Where each site a sign-in fix below is about gets its sign-in,
      // looked at only for a task that has such a fix.
      const holds = refs.flatMap((ref) => [d.lastHold(ref), againOf(ref)]);
      const signInFixes =
        holds.some((h) => h !== undefined && offersSignIn(h)) ||
        (t.failure_code !== null && signInFailures.has(t.failure_code));
      const fixSources = new Map<string, FixSource>();
      const fixOffers = new Map<string, ReadonlyArray<Obj>>();
      if (signInFixes)
        for (const site of new Set(
          [
            t.item_site,
            parse<Obj>(t.failure_params)?.["site"],
            ...holds.map((h) => (h?.params as Obj | undefined)?.["site"]),
          ].filter((x): x is string => typeof x === "string"),
        )) {
          fixSources.set(site, yield* signIns.fixSourceOf(site));
          fixOffers.set(site, yield* signIns.offersOf(site));
        }
      const sources: SourcesOf = (site) => fixSources.get(site) ?? { _tag: "explore" };
      const offers: OffersOf = (site) => fixOffers.get(site) ?? [];
      const off = new Set<string>();
      for (const h of holds)
        if (h !== undefined && offersSignIn(h) && "site" in h.params)
          if (yield* signIns.isOff(h.params.site)) off.add(h.params.site);
      const unused = new Set<string>();
      for (const step of refs)
        for (const h of [d.lastHold(step), againOf(step)])
          if (h !== undefined && mayWantSignIn(h) && (yield* signIns.unused(h.params.site)))
            unused.add(h.params.site);
      const held: HoldCtx = {
        sources,
        offers,
        off,
        unused,
        moving: (task) => waitedOn.get(task) ?? { actions: [], movedBy: "arroxy" },
        ...(restart === undefined ? {} : { folder: { value: plan.folder.value, restart } }),
      };

      // Each step's view: a fetch of an extra names the output it gets.
      const stepView = (
        name: StepKey,
        status: "done" | "not_made" | "open",
        outputs: ReadonlyArray<string>,
        part?: string,
      ) => {
        const ref = stepRef(t, name);
        const kind = ref.kind;
        const running = runningStep(ref);
        const hold = d.lastHold(ref);
        // Sites runs every step but Media's and the delivery.
        const byMedia = kind === "pass" || kind === "split";
        const bySites = !byMedia && kind !== "output" && kind !== "deliver";
        const progress =
          byMedia || kind === "output"
            ? media().progressOf(ref)
            : bySites
              ? (sites().progressOf(ref) ??
                (kind === "fetch" ? keptProgress(w?.fetchKept) : undefined))
              : undefined;
        const attempt = bySites ? sites().attemptOf(ref) : undefined;
        const tried = bySites ? sites().triedOf(ref) : [];
        const again = againOf(ref);
        const op = byMedia
          ? (media().opOf(ref) ?? (kind === "pass" ? w?.passShown?.op : undefined))
          : undefined;
        const encoder =
          kind === "pass" ? (media().encoderOf(ref) ?? w?.passShown?.encoder) : undefined;
        // A conversion names what it makes: the plan's codec and, for a
        // video, the file its end recorded, else the one Media chose for the
        // running pass (it may replace an Automatic choice), else the one the
        // plan expects.
        const into = w?.passEnd?.container ?? media().containerOf(ref) ?? plan.expected;
        const converts =
          kind !== "pass" || op !== "convert_picture" || plan.convert === undefined
            ? {}
            : {
                to: plan.convert.to,
                ...(plan.made === "video" && into !== undefined ? { into } : {}),
              };
        const state =
          status === "done"
            ? "done"
            : status === "not_made"
              ? "failed"
              : running
                ? "running"
                : t.end_state === "failed" && name === failedAt
                  ? "failed"
                  : next.includes(name)
                    ? "waiting"
                    : "planned";
        const c = contractStepOf(kind);
        // A conversion, or an exact cut, which re-encodes the picture,
        // takes a CPU slot; a picture's conversion, its encoder's.
        const resource =
          encoder?.on ??
          (op === "convert" ||
          (kind === "pass" && plan.section?.cut === "exact") ||
          (kind === "split" && plan.split?.cut === "exact")
            ? "cpu"
            : undefined);
        return {
          id: stepId(ref),
          kind: c.kind,
          state,
          outputs,
          ...(part === undefined ? {} : { part }),
          ...(kind === "probe" ||
          kind === "segments" ||
          kind === "fetch" ||
          kind === "subtitles" ||
          kind === "thumbnail"
            ? { resource: resourceOf(kind, roleOf(plan, kind)) }
            : resource !== undefined && (kind === "pass" || kind === "split")
              ? { resource }
              : {}),
          ...(op === undefined ? {} : { op }),
          ...(encoder === undefined ? {} : { encoder }),
          ...converts,
          ...(kind !== "pass" || w?.passShown?.converted === undefined
            ? {}
            : { converted: w.passShown.converted }),
          ...(progress === undefined ? {} : { progress }),
          ...(attempt === undefined ? {} : { attempt }),
          ...(tried.length === 0 ? {} : { tried }),
          ...(hold === undefined || running ? {} : { hold: holdView(hold, t, held) }),
          ...(again === undefined ? {} : { again: holdView(again, t, held) }),
          ref,
          // A rework's steps all feed the media.
          main:
            w?.rework !== undefined ||
            kind === "probe" ||
            name === w?.main?.step ||
            kind === "pass" ||
            kind === "split" ||
            kind === "deliver",
        };
      };
      const deliveredDone = mediaOut !== undefined && mediaOut.state !== "pending";
      // On a look-up alone, which a Download would continue with.
      const continues = t.quiet === 1 ? (yield* continuedBy(t))?.id : undefined;
      const probeDone = (probed(t) && (t.ended !== null || !asksLink(t))) || deliveredDone;
      const mainDone = deliveredDone || w?.mainDone === true || w?.rework !== undefined;
      const passDone = deliveredDone || w?.pass !== undefined;
      const splitDone = deliveredDone || w?.split !== undefined;
      const allOwnDelivered = (w?.outputs ?? []).every(
        (x) => x.state === "delivered" || x.state === "not_made",
      );
      const allDelivered = deliveredDone && allOwnDelivered;
      // Where a failed task stopped: the first step not done.
      const mainKind: StepKey =
        w?.main?.step ?? (plan.made === "subtitles" ? "subtitles" : "fetch");
      const failedAt: StepKey = !probeDone
        ? "probe"
        : !mainDone
          ? mainKind
          : w?.needsPass === true && !passDone
            ? "pass"
            : w?.splitting === true && !splitDone
              ? "split"
              : "deliver";
      const outputsOfStep = (name: string) =>
        (w?.outputs ?? []).filter((x) => x.o.from.includes(name as never)).map((x) => x.o.output);
      const ownOuts = w?.outputs ?? [];
      // A list task's steps are its walk's: each list's listing and each
      // entry probe, all feeding the walk.
      const walkViewed = walkRows?.map((x) => {
        const running = runningStep(x.ref);
        const hold = d.lastHold(x.ref);
        const progress = sites().progressOf(x.ref);
        const attempt = sites().attemptOf(x.ref);
        const tried = sites().triedOf(x.ref);
        const again = againOf(x.ref);
        return {
          id: stepId(x.ref),
          kind: x.listing ? "probe" : "entry_probe",
          state:
            x.state === "done"
              ? "done"
              : x.state === "failed"
                ? "failed"
                : running
                  ? "running"
                  : d.isReady(x.ref)
                    ? "waiting"
                    : "planned",
          outputs: [] as ReadonlyArray<string>,
          resource: "probe",
          ...(progress === undefined ? {} : { progress }),
          ...(attempt === undefined ? {} : { attempt }),
          ...(tried.length === 0 ? {} : { tried }),
          ...(hold === undefined || running ? {} : { hold: holdView(hold, t, held) }),
          ...(again === undefined ? {} : { again: holdView(again, t, held) }),
          ref: x.ref,
          main: true,
        };
      });
      // Each of Media's outputs is a step of its own, in the plan's order.
      const outputViews = [...new Set(ownOuts.map((x) => outputKeyOf(x.o)))].flatMap((k) => {
        const of = ownOuts.filter((x) => outputKeyOf(x.o) === k);
        return of.length === 0
          ? []
          : [
              stepView(
                `output:${k}`,
                of.every((x) => x.state !== "ready" && x.state !== "waiting") ? "done" : "open",
                [...new Set(of.map((x) => x.o.output))],
                of.find((x) => x.o.part !== undefined)?.o.part,
              ),
            ];
      });
      // Then its list's own files' steps, once its walk is complete.
      const listOwn =
        w?.list === true && w.mainDone && ownOuts.length > 0
          ? [
              ...w.extras.map((e) =>
                stepView(
                  e.step.step,
                  e.state === "pending" ? "open" : e.state,
                  outputsOfStep(e.step.step),
                ),
              ),
              ...outputViews,
              stepView("deliver", allOwnDelivered ? "done" : "open", ["list_files"]),
            ].map((v) => ({ ...v, main: false }))
          : [];
      const viewed =
        walkViewed !== undefined
          ? [...walkViewed, ...listOwn]
          : [
              stepView("probe", probeDone ? "done" : "open", []),
              ...(w?.rework !== undefined
                ? []
                : [stepView(mainKind, mainDone ? "done" : "open", ["media"])]),
              ...(w?.extras ?? []).map((e) =>
                stepView(
                  e.step.step,
                  e.state === "done"
                    ? "done"
                    : e.state === "not_made"
                      ? "not_made"
                      : passDone && !(w !== undefined && extraWanted(w, e))
                        ? "done"
                        : "open",
                  e.step.step === "segments"
                    ? ["media"]
                    : [
                        ...new Set([
                          ...outputsOfStep(e.step.step),
                          ...(e.step.wantedBy.some((k) => k.startsWith("embed.")) ? ["media"] : []),
                        ]),
                      ],
                ),
              ),
              ...(w === undefined || w.needsPass
                ? [stepView("pass", passDone ? "done" : "open", ["media"])]
                : []),
              ...(w?.splitting === true
                ? [stepView("split", splitDone ? "done" : "open", ["media"])]
                : []),
              ...outputViews,
              stepView("deliver", allDelivered ? "done" : "open", [
                "media",
                ...new Set(ownOuts.filter((x) => x.o.output !== "media").map((x) => x.o.output)),
              ]),
            ];

      const state = stateOf(t);
      // A probe in the question lane passes the queue's pause, as does a
      // walk while its question holds it.
      const tq = yield* questionOfTask(t, a, plan, true);
      const shown = yield* pauseShown(t, a, q);
      const by = shown(
        pausedOf(
          t,
          a,
          q,
          tq?.list !== undefined && t.want !== "now"
            ? "question"
            : t.ended === null && !probed(t)
              ? yield* laneOf(t, a, "probe", yield* questionAhead(t, a, plan))
              : "turn",
        ),
      );
      const asked = tq?.asked;
      const question =
        tq === undefined
          ? undefined
          : tq.list !== undefined
            ? yield* listQuestionView(t, a, tq, ctx)
            : yield* questionView(t, a, plan, tq.asked, offerOf, ctx);
      // A list's question holds its walk's screen, which waits on it.
      const steps = [
        ...viewed.map(({ ref: _ref, main: _main, ...v }) => v),
        ...(tq?.list === undefined
          ? []
          : [
              {
                id: screenIdOf(t, tq.list.q.via),
                kind: "screen",
                state: tq.list.q.pending ? "planned" : "waiting",
                outputs: [] as ReadonlyArray<string>,
              },
            ]),
      ];
      // A task with no step running waits on the first of: an open question
      // (a look-up's, before its answer, as looked up), its want (and who
      // set it), the hold last got by its first waiting step in step order,
      // a required output's before an extra's, and that step's turn.  A task
      // with a step running has no wait, each of its held steps showing its
      // own hold, unless every step running is a look-up its site has
      // stopped answering: a stalled listing says so, a slow one doesn't.
      const waiting = viewed.some((x) => x.state === "running")
        ? undefined
        : (viewed.find((x) => x.state === "waiting" && x.main) ??
          viewed.find((x) => x.state === "waiting"));
      const running = viewed.some((x) => x.state === "running");
      // Every step running is a look-up whose site stopped answering it
      // (`quietOf`): the first of them.
      const silent = viewed
        .filter((x) => x.state === "running")
        .map((x) => ({ x, q: sites().quietOf(x.ref) }));
      const stalled = silent.every((s) => s.q !== undefined) ? silent[0] : undefined;
      const quiet = t.quiet === 1;
      const wait =
        t.ended !== null
          ? undefined
          : // A list's question is its wait while its entries fill in.  A
            // pending one is the add's report's wait, except a look-up's,
            // which is looked up only once its question opens.
            question !== undefined &&
              (asked?.pending === true
                ? added && !quiet
                : added || !running || tq?.list !== undefined)
            ? {
                _tag: quiet ? "looked_up" : "question",
                message: quiet ? "Looked up, not started" : "Waiting for an answer",
                movedBy: "person",
                cause: "choice",
                step: question.step,
              }
            : by !== undefined
              ? {
                  _tag: "paused",
                  message: pausedMessage[by],
                  movedBy: "person",
                  cause: "want",
                  by,
                  stamp:
                    by === "task"
                      ? stampOf(t.want_at ?? t.added, t.want_device, t.want_client ?? "core")
                      : by === "add"
                        ? stampOf(a.want_at ?? a.added, a.want_device, a.want_client ?? "core")
                        : stampOf(q.want_at ?? 0, q.want_device, q.want_client ?? "core"),
                }
              : waiting === undefined
                ? stalled?.q === undefined
                  ? undefined
                  : {
                      _tag: "quiet",
                      message: english(waitCodes.quiet, { site: stalled.q.site }),
                      movedBy: "arroxy",
                      cause: "network",
                      step: stalled.x.id,
                      site: stalled.q.site,
                      since: rfc3339(stalled.q.since),
                    }
                : waiting.hold !== undefined
                  ? {
                      _tag: "held",
                      message: waiting.hold.message,
                      step: waiting.id,
                      output: waiting.main ? "main" : "extra",
                      hold: waiting.hold,
                      ...conversionsAhead(waiting.ref),
                    }
                  : {
                      _tag: "turn",
                      message: "Waiting for its turn",
                      movedBy: "arroxy",
                      cause: "queue",
                      step: waiting.id,
                      ...(withOffer
                        ? (() => {
                            const p = d.position(waiting.ref);
                            return p === undefined ? {} : { position: p };
                          })()
                        : {}),
                    };
      const failureSite = parse<Obj>(t.failure_params)?.["site"];
      const failureOff =
        t.failure_code !== null &&
        signInFailures.has(t.failure_code) &&
        typeof failureSite === "string" &&
        (yield* signIns.isOff(failureSite));
      // The tool an engine's or a pass's failure names, when the user runs it
      // as their own: an older file rejects flags Arroxy passes and fails as
      // a raw error, so each such failure offers Use Arroxy's own and retry.
      const ranTool = (() => {
        const p = parse<Obj>(t.failure_params);
        const tool =
          t.failure_code === "engine_error"
            ? p?.["engine"]
            : t.failure_code === "pass_failed" || t.failure_code === "tool_refused"
              ? p?.["tool"]
              : undefined;
        return typeof tool === "string" && isOwnTool(tool) ? tool : undefined;
      })();
      const ownRan =
        ranTool !== undefined &&
        typeof (yield* settings.read(`tools.${ranTool}` as SettingKey)).value === "string";
      // Another remake of its result hasn't ended: its Retry and each fix
      // that runs it again wait (`remake_underway`).
      const heldRemake = remakes(t) && (yield* remakingOf(resultOf(t)!, t.id)) !== undefined;
      const holdRestart = <A extends Obj>(a: A): A =>
        heldRemake && a["call"] !== undefined && restartsTask(a["call"] as Obj)
          ? { ...a, unavailable: "being_made" as const }
          : a;
      const unmarked =
        t.failure_code === null
          ? undefined
          : (() => {
              const params = parse<Obj>(t.failure_params) ?? {};
              const entry = failures[t.failure_code as keyof typeof failures];
              return {
                ...coded(failures, t.failure_code, params),
                cause: entry?.cause ?? "tool",
                movedBy: "person",
                at: rfc3339(t.ended ?? t.added),
                actions: (
                  failureFixes[t.failure_code as keyof typeof failures]?.(
                    params,
                    t,
                    plan,
                    failureOff,
                    sources,
                    offers,
                  ) ?? []
                )
                  .concat(
                    ownRan
                      ? resetToolAndRetry({ tool: ranTool }, t, plan, false, sources, offers)
                      : [],
                  )
                  .map(holdRestart),
              };
            })();
      // A fix that runs an action's remake again trashes its file again:
      // this task's, or one its set of a tool's failures holds.
      const failure =
        unmarked === undefined
          ? undefined
          : {
              ...unmarked,
              actions: yield* Effect.forEach(unmarked.actions, (a) =>
                a["call"] === undefined
                  ? Effect.succeed(a)
                  : Effect.map(
                      fixMarks(
                        a,
                        a["call"] as Obj,
                        [t.id],
                        deleteFactsOf(t, a["call"] as Obj).remaking ?? [],
                      ),
                      ({ marks }) => ({ ...a, ...marks }),
                    ),
              ),
            };
      // Each state with exactly its own fields, its end as `shownEndsOf`
      // says (contract `TaskRecord.state`).
      const end = (yield* shownEndsOf([t])).get(t.id);
      const ended = end === undefined ? undefined : rfc3339(end as Micros);
      const stateForm =
        state === "queued" || state === "active"
          ? {
              _tag: state,
              ...(wait === undefined ? {} : { wait }),
              ...(question === undefined ? {} : { question }),
            }
          : ended === undefined
            ? yield* Effect.die(`task ${t.id} is ${state} without its end`)
            : state === "failed"
              ? failure === undefined
                ? yield* Effect.die(`task ${t.id} failed without its failure`)
                : { _tag: state, ended, failure }
              : { _tag: state, ended };
      // Needs a person (ARCHITECTURE.md, Waits, "A task needs a person").
      // A look-up before its answer never does: the paste row shows it.
      // Nor does a question its add's Download answers (`coveredAccept`).
      const needsPerson =
        !quiet &&
        (state === "failed" ||
          (wait?._tag === "question" && coveredAccept(t.covered, asked) === undefined) ||
          (wait !== undefined &&
            "hold" in wait &&
            wait.hold.movedBy === "person" &&
            waitsOnOf(wait.hold.code) === undefined));
      const section = sectionOf({
        quiet,
        needsPerson,
        ended: ended !== undefined,
        headed: t.headed === 1,
        paused: wait?._tag === "paused",
        started: state === "active",
      });
      // Its trouble, as the queue's `troubles` counts it.
      const trouble = troubleOf(stateForm as Obj)?.trouble;
      // An ended list whose entries' tasks stand for it goes on while any
      // download under it, at any depth, hasn't ended; the lists under it
      // are no downloads (contract `TaskRecord.going`).
      const unended =
        t.headed !== 1 ? [] : (yield* lists.readersUnder(t.id, false)).filter((r) => r.lists === 0);
      const under = yield* Effect.filter(unended, (r) => Effect.map(resting(r.id), (x) => !x));
      // Named one by one where some rest, which no filter tells.
      const goingWhere: TaskWhere =
        under.length < unended.length
          ? { ids: under.map((r) => r.id) }
          : { origin: [t.id], state: ["queued", "active"], listTask: false };
      // Its own entries' downloads, ended ones too, as its rows in Downloads
      // together hold them: a nested list its own downloads stand for is in
      // none of them.
      const own =
        under.length === 0
          ? 0
          : (yield* sql<{ n: number }>`SELECT count(*) AS n FROM tasks_decisions d
              JOIN tasks_tasks x ON x.id = d.task
              WHERE d.walk_task = ${t.id} AND NOT (x.end_state IN ('done', 'cancelled') AND EXISTS (
                SELECT 1 FROM tasks_decisions k
                WHERE k.walk_task = x.id AND k.decision = 'kept' AND k.task IS NOT NULL))`)[0]!.n;
      // How far a list is and where its row stands (contract
      // `TaskRecord.downloads`), from the first download it adds, whatever
      // became of its own task since; before that, once nothing is asked of
      // it.  Its total is what its walk keeps, so none while a question or a
      // failure leaves that open.  Not on a record read for a
      // hold on it, as an entry's waiting for its day, which shows only its
      // moves: that section reads the entry's own hold.
      const walked =
        via.size === 0 && t.ended === null && !quiet && question === undefined && isListTask(t)
          ? yield* walkContext(t.id)
          : undefined;
      const settled =
        walked !== undefined || (via.size === 0 && t.headed === 1 && state === "done");
      const adds =
        settled ||
        (via.size === 0 &&
          (yield* sql`SELECT 1 FROM tasks_decisions
            WHERE walk_task = ${t.id} AND decision = 'kept' AND task IS NOT NULL LIMIT 1`).length >
            0);
      const counts = adds ? yield* lists.downloadsUnder(t.id, walked) : undefined;
      const far = settled || counts === undefined ? counts : { done: counts.done };
      const rowIn = far && (yield* listSection(t.id, section, far.done));
      // An ended list its downloads stand for, nothing of which is to come.
      const ofRow =
        t.headed === 1 && via.size === 0 && rowIn === undefined
          ? yield* finishedStanding(t.id)
          : [];
      const size =
        ofRow.length === 0
          ? undefined
          : (yield* sizesTogether([{ id: t.id, whole: ofRow }])).get(t.id);
      const downloads = far && {
        ...far,
        ...(rowIn === undefined ? {} : { section: rowIn }),
        ...(size === undefined ? {} : { size }),
      };
      const ns = yield* sql<{ id: string; code: string; params: string; at: number }>`
        SELECT id, code, params, at FROM tasks_notices
        WHERE task = ${t.id} AND epoch = ${t.epoch} AND dismissed IS NULL`;
      // A list no site counts, such as a channel's tab or a Mix, says what
      // it holds once it is listed to its end, as its question counts it:
      // the task's own list, never one asking beside it, but a tab.
      const listQ = tq?.list?.q;
      const counted = listQ?.via === "" || listQ?.tab !== undefined ? listQ.total : undefined;
      const plain = yield* summaryOfTask(t, offerOf);
      const withTotal =
        plain?.list === undefined || plain.list.total !== undefined || counted === undefined
          ? plain
          : { ...plain, list: { ...plain.list, total: counted } };
      // How many of a list's entries the library has, as the task's own
      // choices count them, which its row says whether or not a question is
      // open.
      const listKey = withTotal?.list === undefined ? undefined : yield* summaryListOf(t);
      // While its question is open the row counts what the question counts, the
      // source of Download all, so the two never disagree.
      const fromLibrary =
        tq?.list !== undefined && !tq.list.q.pending
          ? tq.list.q.had
          : listKey === undefined
            ? 0
            : yield* library
                .hadIn(
                  listKey,
                  kindOf(plan),
                  plan.choices["duplicates"]?.value as Duplicates | undefined,
                )
                .pipe(Effect.orElseSucceed(() => 0));
      // Never more than the list holds, where its site says how many.
      const hadHere = Math.min(fromLibrary, withTotal?.list?.total ?? Infinity);
      // The word of the channel's tab its question asks over, which the
      // list's kind alone doesn't say.
      const tab = tq?.list?.q.tab;
      const summary =
        withTotal?.list === undefined
          ? withTotal
          : {
              ...withTotal,
              list: {
                ...withTotal.list,
                ...(tab === undefined || t.item_site === null
                  ? {}
                  : {
                      entryWord: sites().rules.entryWordOf(
                        t.item_site,
                        withTotal.list.kind as ListKind | undefined,
                        tab,
                      ),
                    }),
                ...(hadHere === 0 ? {} : { had: hadHere }),
              },
            };
      const name = taskNameOf(summary, t);
      // A done list's own downloads may still go on.
      const said =
        state === "failed"
          ? `Failed: ${failure?.message}`
          : (wait?.message ??
            (state === "done" && under.length > 0
              ? "Done, its downloads still going"
              : stateWords[state]));
      const walk = ns.some((n) => n.code === "kept_first") ? yield* walkContext(t.id) : undefined;
      const mine = (yield* ownLayerOf(t, a)).layer;
      // As its edits write it: an add's only task shows its add's as its own.
      const onAdd = yield* landsOnAdd(t, a);
      const ownLimit = onAdd ? a.speed_limit : t.speed_limit;
      const followed = speedLimitOf(t, a);
      const facts = factsOf(t, a, q, {
        older: older.length > 0,
        tryable: t.ended === null && tryable(t),
        ownStepRuns: ownStepRuns(t),
      });
      const taskFacts = { ...facts, pausedBy: shown(facts.pausedBy) };
      const resumes = taskFacts.pausedBy === "add" ? yield* heldByAdd(a) : undefined;
      const offered = yield* followNamed(
        t,
        actionsOfTask(
          t,
          a,
          q,
          taskFacts,
          pin,
          resumes,
          heldRemake,
          yield* losesFiles(t, ctx.files),
        ),
      );
      // Once nothing of a list its downloads stand for is to come, its Remove
      // takes the finished ones it stands for, as its row's does (`finishedRow`),
      // rather than leave each a row of its own.
      const listRemove = ofRow.length === 0 ? undefined : removeFinishedUnder(t.id, ofRow.length);
      const ownActs =
        listRemove === undefined
          ? offered
          : offered.map((x) => (x["code"] === "remove" ? listRemove : x));
      const underActs = adds && t.ended !== null ? yield* actionsUnder(t.id, pin) : [];
      return {
        _tag: "task",
        ref: { _tag: "task", id: t.id },
        revision: String(t.revision),
        message: `${name === "" ? "A task" : name}: ${said}`,
        name,
        notices: yield* Effect.forEach(ns, (n) =>
          Effect.gen(function* () {
            const params = JSON.parse(n.params) as Obj;
            // Download the rest's size, read from the list's walk; unknown
            // where the walk can't be read, so the client asks.
            const size =
              n.code !== "kept_first"
                ? undefined
                : pausedSize(
                    walk === undefined
                      ? ({ known: false, ask: true } as const)
                      : yield* lists.restSize(walk, params["entry"] as string | undefined),
                    addsPaused(t, a, false),
                  );
            const layers =
              n.code !== "nothing_kept"
                ? undefined
                : yield* againLayers(t, a, {
                    add: addLayerRead(a),
                    task: yield* storedLayerOf(t.id, t),
                  });
            const again =
              layers === undefined
                ? undefined
                : (over: Obj) => listAgainCall(t, a, layers, plan.libraryType, over);
            return {
              ...coded(notices, n.code, params),
              id: n.id,
              cause: noticeCause(n.code, params),
              at: rfc3339(n.at),
              actions: noticeActions(n.code, params, t, plan, size, again).map(holdRestart),
            };
          }),
        ),
        // A done download leads with its main file, shown in its folder, while
        // its result is where the core put it: finding the file is the job after it.
        actions: [
          ...(state === "done" && made?.state === "present"
            ? resultFiles
                .filter((f) => f.output === "media")
                .slice(0, 1)
                .flatMap((f) => [
                  ...(mayOpen(made.sort)
                    ? [
                        {
                          code: "open_file",
                          message: english(actionEntry("open_file"), {}),
                          call: {
                            _tag: "edit",
                            batch: [{ ref: { _tag: "task", id: t.id }, patch: { open: true } }],
                          },
                        },
                      ]
                    : []),
                  {
                    code: "show_folder",
                    params: { path: f.path },
                    message: english(actionEntry("show_folder"), { path: f.path }),
                  },
                ])
            : []),
          // Those over its downloads lead, as on its rows, since its own Remove
          // keeps them; a failed list leads with what mends it.
          ...(state === "failed" ? [...ownActs, ...underActs] : [...underActs, ...ownActs]),
          // Paused, or held on what the new link last given asks for, such as
          // a sign-in, its wait for one that works has no hold to offer it.
          ...(t.ended === null &&
          linkStateOf(t).stopped !== undefined &&
          (wait?._tag === "paused" ||
            (wait !== undefined && "hold" in wait && wait.hold.code !== "link_stopped"))
            ? [newLinkAction(t)]
            : []),
          ...(tq?.list === undefined ? yield* answerAgain(t, a, asked) : []),
          // Last, after each way to get the file: most failures need no report.
          ...(state === "failed" && env.feedback === true
            ? [
                {
                  code: "report_download",
                  params: { about: t.id },
                  message: english(actionEntry("report_download"), {}),
                },
              ]
            : []),
        ],
        spec: {
          ...(mine.values === undefined ? {} : { choices: mine.values }),
          ...(t.profile_own === 0 ? {} : { profile: t.profile }),
          ...(ownLimit === null ? {} : { speedLimit: ownLimit }),
        },
        choicesReach: choicesReachOf(t, takesList(plan.choices, knownOf(t, a).names)),
        readsProfile: profileOf(t, a),
        ...(followed === undefined
          ? {}
          : { followsSpeedLimit: onAdd ? { limit: followed.limit, from: "own" } : followed }),
        ...(handedKeys(mine, profileOf(t, a), t.pin).length === 0
          ? {}
          : { handed: handedKeys(mine, profileOf(t, a), t.pin) }),
        want: t.want ?? "go",
        ...(t.want === null || t.want_at === null
          ? {}
          : { wantStamp: stampOf(t.want_at, t.want_device, t.want_client ?? "core") }),
        input: parse<Obj>(t.input),
        ...(t.input_index === null ? {} : { inputIndex: t.input_index }),
        ...(continues === undefined ? {} : { continues }),
        add: t.add_key,
        ...(siteOfTask(t) === undefined ? {} : { site: siteOfTask(t) }),
        kind: (yield* kindsMade([t])).get(t.id) ?? kindOf(plan),
        ...(t.item_site === null ? {} : { item: { site: t.item_site, id: t.item_id } }),
        origin: (yield* lists.originOf(t.id)).map((l) => ({
          list: l.list,
          task: l.task,
          entry: l.entry,
          numbers: numbersView(l.numbers),
        })),
        ...(offerOf?.live === undefined ? {} : { live: offerOf.live }),
        ...(decision === undefined ? {} : { decision }),
        state: stateForm,
        needsPerson,
        ...(section === undefined ? {} : { section }),
        ...(trouble === undefined ? {} : { trouble }),
        ...(under.length === 0
          ? {}
          : {
              going: {
                count: under.length,
                own,
                of: { _tag: "task", where: goingWhere },
              },
            }),
        ...(downloads === undefined ? {} : { downloads }),
        ...(quiet ? { quietLookUp: true as const } : {}),
        ...(quiet && t.unticked === 1 ? { unticked: true as const } : {}),
        added: stampOf(t.added, a.device, a.client),
        epoch: t.epoch,
        steps,
        outputs: [
          ...((plan.made === "subtitles" && w !== undefined) || isListTask(t)
            ? []
            : [
                {
                  output: "media",
                  required: true,
                  state:
                    mediaOut === undefined
                      ? t.end_state === "done"
                        ? "not_made"
                        : "pending"
                      : mediaOut.state,
                  files: resultFiles.filter((f) => f.output === "media").map((f) => f.path),
                },
              ]),
          ...(w?.outputs ?? []).map((x) => ({
            output: x.o.output,
            ...(x.o.part === undefined ? {} : { part: x.o.part }),
            ...(x.o.language === undefined ? {} : { language: x.o.language }),
            required: x.o.required,
            state:
              x.state === "delivered"
                ? "delivered"
                : x.state === "not_made"
                  ? "not_made"
                  : "pending",
            files: resultFiles
              .filter(
                (f) =>
                  f.output === x.o.output &&
                  x.state === "delivered" &&
                  (x.o.part === undefined || f.part === x.o.part),
              )
              .map((f) => f.path),
          })),
        ],
        ...(made === undefined
          ? {}
          : {
              result: {
                ref: { _tag: "result", id: made.id },
                state: made.state,
                ...(made.size === undefined ? {} : { size: made.size }),
                ...(made.images === undefined ? {} : { images: made.images }),
                ...(made.imagesSize === undefined ? {} : { imagesSize: made.imagesSize }),
                ...(made.media === undefined ? {} : { media: made.media }),
              },
            }),
        resolved: resolvedView(plan, {
          editable: (k) => editabilityOf(state, k, ctx),
          step: taskStep(t),
          own: ownOf(mine, { profile: profileOf(t, a), pin: t.pin }, plan),
        }),
        versions: { pin: t.pin, older },
        ...(summary === undefined ? {} : { summary }),
        ...(withOffer && offerOf !== undefined ? { offer: offerView(t, offerOf) } : {}),
        ...(withOffer && plan.why !== undefined ? { picks: picksView(plan.why, false) } : {}),
        ...(withOffer ? nonEmptyActions("profileActions", yield* taskOffers(t)) : {}),
      };
    });

  movesShown = (id, via) =>
    Effect.gen(function* () {
      const at = changes.get(id) ?? 0;
      const kept = shown.get(id);
      if (kept !== undefined && kept.at === at) return kept.moves;
      const r = via.has(id) ? undefined : yield* recordOf(id, false, false, via);
      const w = r === undefined || "ended" in r.state ? undefined : r.state.wait;
      const moves: Moves = {
        actions: yield* movesOf(id),
        movedBy: w === undefined ? "arroxy" : (("hold" in w ? w.hold.movedBy : w.movedBy) as Mover),
      };
      // Never over what a read of a later change kept.
      if (waiting.has(id) && (shown.get(id)?.at ?? -1) <= at && (yield* keeps(at)))
        shown.set(id, { at, moves });
      return moves;
    });

  const byState = (rows: ReadonlyArray<LightFacts>, where: Obj) => {
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(stateOf(r), (counts.get(stateOf(r)) ?? 0) + 1);
    return [...counts].map(([state, count]) => ({
      key: { state },
      count,
      of: { _tag: "task", where: { ...where, state: [state] } },
    }));
  };

  // The adds a set names, oldest first: by key, by the device that added
  // them, by whether they offer Download (`offersDownloadWhere`), all in
  // one query, then by the list their one input names once probed.  Each
  // comes with its place in that order, `[added, rowid]`, which holds once
  // the add is removed.
  const addPlaces = (w: AddSet) =>
    Effect.gen(function* () {
      const where: Array<string> = [];
      const params: Array<string> = [];
      const among = (column: string, values: ReadonlyArray<string>) => {
        where.push(`${column} IN (SELECT value FROM json_each(?))`);
        params.push(JSON.stringify(values));
      };
      if (w.ids !== undefined) among("a.key", w.ids);
      if (w.device !== undefined) among("a.device", w.device);
      if (w.offersDownload !== undefined)
        where.push(w.offersDownload ? `(${offersDownloadWhere})` : `NOT (${offersDownloadWhere})`);
      const rows = yield* sql.unsafe<{ key: string; added: number; rowid: number }>(
        `SELECT a.key, a.added, a.rowid FROM tasks_adds a${where.length === 0 ? "" : ` WHERE ${where.join(" AND ")}`}
        ORDER BY a.added, a.rowid`,
        params,
      );
      const out: Array<{ readonly key: string; readonly at: readonly [number, number] }> = [];
      for (const r of rows) {
        if (w.list !== undefined) {
          const ls = (yield* listTasksOf(r.key)).map((x) => x.list);
          if (!ls.some((l) => w.list!.some((x) => x.site === l.site && x.id === l.id))) continue;
        }
        out.push({ key: r.key, at: [r.added, r.rowid] });
      }
      return out;
    });
  const addKeys = (w: AddSet) => Effect.map(addPlaces(w), (rs) => rs.map((r) => r.key));

  // The add's list tasks: its top-level tasks that are lists, each with the
  // list its walk lists as its own, in the order added.  An add's `list` is its one input's; every one of them is
  // offered again on a filter edit and found by `where.list`.
  const listTasksOf = (key: string) =>
    Effect.gen(function* () {
      const out: Array<{ readonly t: TaskFacts; readonly list: ItemKey }> = [];
      for (const t of yield* tasksOfAdd(key)) {
        if (!isListTask(t) || (yield* lists.parentOf(t.id)) !== undefined) continue;
        const list = yield* lists.ownList(t.id, t.epoch);
        if (list !== undefined) out.push({ t, list });
      }
      return out;
    });

  // `full`: as `get` shows it, with the add's completeness, worked out now.
  const addRecord = (key: string, full = false) =>
    Effect.gen(function* () {
      const a = yield* addRow(key);
      if (a === undefined) return undefined;
      const ts = yield* tasksOfAdd(key);
      const choices = parse<Obj>(a.choices);
      const lt = oneInput(a) ? (yield* listTasksOf(key))[0] : undefined;
      const completeness = full ? yield* entries.ofAdd(key) : undefined;
      // Offered while a task reading the layer can still take one of its rows.
      const back = full ? yield* addBackRows(a, ts) : undefined;
      const open = back !== undefined && (yield* anyCanTake(ts, back.rows));
      const backs =
        back === undefined || !open
          ? []
          : yield* backOffer({ _tag: "add", key }, back.profile, back.rows);
      // A pick is the sites' when every one of its links' sites remembers
      // it; only a pick's links are read through the site rules.
      const linkSites =
        a.profile_from === "download"
          ? parse<Array<Obj>>(a.inputs)!.map((i) => siteOfInput(i))
          : undefined;
      const remembered =
        linkSites === undefined
          ? undefined
          : yield* settings.siteProfiles(linkSites.flatMap((s) => s ?? []));
      const profileFrom =
        linkSites !== undefined &&
        remembered !== undefined &&
        linkSites.every((s) => s !== undefined && remembered.get(s) === a.profile)
          ? "site"
          : a.profile_from;
      return {
        _tag: "add",
        ref: { _tag: "add", key },
        revision: String(a.revision),
        message: `${ts.length} task${ts.length === 1 ? "" : "s"}`,
        notices: [],
        actions: [
          ...addActions(a, ts),
          ...(yield* acceptActions(a, ts)),
          ...(yield* clearActions(a)),
          ...(yield* restoreActions(a)),
        ],
        spec: {
          inputs: parse<Array<Obj>>(a.inputs),
          profile: a.profile,
          ...(choices === undefined ? {} : { choices }),
          ...(a.speed_limit === null ? {} : { speedLimit: a.speed_limit }),
        },
        ...(handedKeys(addLayerOf(a), a.profile).length === 0
          ? {}
          : { handed: handedKeys(addLayerOf(a), a.profile) }),
        want: a.want ?? "go",
        added: stampOf(a.added, a.device, a.client),
        // The session a watch look-up is bound to is the core's, not a fact
        // a client reads or writes back.
        facts: (({ session: _session, ...rest }) => rest)(factsOfAdd(a)),
        profileFrom,
        ...(a.profile_named === 1 ? { profileNamed: true } : {}),
        ...(a.language === null ? {} : { language: a.language }),
        repeats: parse<ReadonlyArray<Repeat>>(a.repeats) ?? [],
        tasks: byState(ts, { add: [key] }),
        ...(lt === undefined ? {} : { list: lt.list, listTask: { _tag: "task", id: lt.t.id } }),
        ...(completeness === undefined ? {} : { completeness }),
        ...nonEmptyActions("profileActions", backs),
        ...(yield* Effect.map(pasteFigures(a, ts), (paste) =>
          paste === undefined ? {} : { paste },
        )),
      };
    });

  // ---- The queue's one progress figure (progress.ts).

  // What a task's plan says it weighs, worked out again only when the task
  // changed: its main fetch's bytes, if every pick's size is known, those
  // of its picks already complete, and whether a pass reads them.
  type Sized =
    | Exclude<Weighed, { readonly _tag: "known" }>
    | {
        readonly _tag: "sized";
        readonly fetch: StepRef;
        readonly pass: StepRef;
        readonly planned?: number;
        // `planned` holds an approximate size: the figure marks it an
        // estimate, and the downloader's total, which corrects it as the
        // pieces arrive, stands over it.
        readonly estimate?: true;
        readonly doneEstimate?: true;
        // A part: its downloader's estimate of its pieces is the figure,
        // where a whole download with no size has none.
        readonly part?: true;
        // What it had when it last stopped, for a start that heard nothing of it yet.
        readonly kept?: KeptBytes;
        readonly complete: number;
        readonly mainDone: boolean;
        readonly needsPass: boolean;
        readonly mediaMade: boolean;
      };
  // A stopped download's kept bytes as the progress they were.
  const keptProgress = (k: KeptBytes | undefined): Progress | undefined => {
    if (k === undefined) return undefined;
    const { run: _, ...said } = k;
    return { ...said, unit: "bytes" };
  };
  const batch = makeBatch();
  const sizes = new Map<
    string,
    { readonly at: number; readonly epoch: number; readonly s: Sized }
  >();
  // What a task's picks already complete weighed when its download last began
  // (`Sized.complete` and `doneEstimate` before it ended), which the downloader's
  // total leaves out once the download ended and no pick is left to tell it from.
  const beforeRun = new Map<
    string,
    { readonly epoch: number; readonly complete: number; readonly estimate: boolean }
  >();
  // The picks each task's last main fetch run went to fetch.
  const fetchRuns = new Map<string, string>();
  const sizeOf = (t: TaskFacts) =>
    Effect.gen(function* () {
      if (isListTask(t)) return { _tag: "out" } as const;
      if (!probed(t)) return { _tag: "unknown" } as const;
      const w = yield* workOf(t);
      // A rework, or a main step other than a fetch, such as a subtitles
      // task's, has no size in bytes, which would hold the figure unknown
      // for its whole life: left out, as a list's walk is.
      if (w?.main === undefined || w.main.step !== "fetch" || !("picks" in w.main))
        return { _tag: "out" } as const;
      const bytes = (picks: ReadonlyArray<{ readonly format: string }>) => {
        let sum = 0;
        for (const p of picks) {
          const f = w.offer.formats.find((x) => x.id === p.format);
          const n = bytesOf(f);
          if (n === undefined) return undefined;
          sum += n;
        }
        return sum;
      };
      // A part fetches only the pieces that cover it, so its formats' whole
      // sizes weigh nothing of it: it weighs what its downloader says.
      const part = w.main.range !== undefined;
      const planned = part ? undefined : bytes(w.main.picks);
      const left = part ? undefined : bytes(w.remaining);
      const estimate =
        planned !== undefined && planSize(w.offer, w.main.picks, []).estimate === true;
      // Whether the picks already complete hold an approximate size, which the
      // downloader's total for the rest doesn't cover.
      const doneEstimate =
        estimate &&
        planSize(
          w.offer,
          w.main.picks.filter((p) => !w.remaining.some((r) => r.format === p.format)),
          [],
        ).estimate === true;
      return {
        _tag: "sized",
        ...(part ? { part: true as const } : {}),
        ...(estimate ? { estimate: true as const } : {}),
        ...(doneEstimate ? { doneEstimate: true as const } : {}),
        fetch: stepRef(t, "fetch"),
        pass: stepRef(t, "pass"),
        ...(planned === undefined ? {} : { planned }),
        ...(w.fetchKept === undefined ? {} : { kept: w.fetchKept }),
        complete: planned === undefined || left === undefined ? 0 : planned - left,
        mainDone: w.mainDone,
        needsPass: w.needsPass,
        mediaMade: w.mediaMade,
      } as const;
    });
  // What a task weighs now: its sizes, with its running steps' progress.
  const weigh = (t: LightFacts) =>
    Effect.gen(function* () {
      const at = changes.get(t.id) ?? 0;
      const cached = sizes.get(t.id);
      const s =
        cached !== undefined && cached.at === at && cached.epoch === t.epoch
          ? cached.s
          : yield* Effect.flatMap(taskRow(t.id), (whole) =>
              whole === undefined ? Effect.succeed({ _tag: "out" } as const) : sizeOf(whole),
            );
      // Kept only when this read's view holds the task's last change.
      if (yield* keeps(at)) {
        sizes.set(t.id, { at, epoch: t.epoch, s });
        if (s._tag === "sized" && !s.mainDone)
          beforeRun.set(t.id, {
            epoch: t.epoch,
            complete: s.complete,
            estimate: s.doneEstimate === true,
          });
      }
      if (s._tag !== "sized") return s as Weighed;
      const p = sites().progressOf(s.fetch) ?? keptProgress(s.kept);
      const bytes = p?.unit === "bytes" ? p : undefined;
      const fetching = !s.mainDone && runningStep(s.fetch);
      let total: number;
      let done: number;
      let estimate = false;
      // The size the site gave while the download ran: for a task whose
      // offer gave none, which a whole download takes only when exact, and
      // for one whose offer gave only an approximate size, which it corrects
      // as the pieces arrive.  Its pass and delivery weigh by it, and so does
      // the download while it waits to go on, paused or retrying.  The
      // downloader's total covers the picks it fetched in its last run, so the
      // picks complete before it are added, and the figure stays it once the
      // download ended, below the plan's estimate or not.
      const site =
        sites().sizeOf(s.fetch) ??
        (s.kept?.total === undefined
          ? undefined
          : {
              bytes: s.kept.total,
              ...(s.kept.estimate === true ? { estimate: true as const } : {}),
            });
      const useSite =
        site !== undefined &&
        (s.planned === undefined ? site.estimate !== true || s.part === true : s.estimate === true);
      if (useSite) {
        const run = beforeRun.get(t.id);
        const before = !s.mainDone
          ? { complete: s.complete, estimate: s.doneEstimate === true }
          : run?.epoch === t.epoch
            ? run
            : { complete: 0, estimate: false };
        total = before.complete + site.bytes;
        done = s.mainDone ? total : s.complete + (bytes?.done ?? 0);
        estimate = site.estimate === true || before.estimate;
      } else if (s.planned !== undefined) {
        total = s.planned;
        // A download paused or waiting keeps the bytes it has (Sites keeps
        // its last attempt's).
        done = s.mainDone ? total : s.complete + Math.min(bytes?.done ?? 0, total - s.complete);
        estimate = s.estimate === true;
      } else return { _tag: "unknown" } as Weighed;
      return {
        _tag: "known",
        total,
        done,
        ...(s.needsPass && !s.mediaMade ? { passLeft: true } : {}),
        ...(estimate ? { estimate: true } : {}),
        ...(fetching && bytes?.rate !== undefined ? { rate: bytes.rate } : {}),
      } as Weighed;
    });
  // A quiet look-up (`quietWhere`) is no download until its Download, so
  // the queue's figures leave it out: its paste row shows it.
  const isDownload = (t: LightFacts) => t.quiet !== 1;
  // Which of these tasks ended as a duplicate, fetching nothing.
  const endedDuplicates = (ids: ReadonlyArray<string>) =>
    Effect.map(
      sql<{ task: string }>`SELECT n.task FROM tasks_notices n
        JOIN tasks_tasks t ON t.id = n.task AND t.epoch = n.epoch
        WHERE n.code = 'duplicate' AND t.ended IS NOT NULL
          AND n.task IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
      (r): ReadonlySet<string> => new Set(r.map((x) => x.task)),
    );
  // The holds a download with no size yet meets that pass by themselves as
  // other work ends or in moments: a free slot, the site's cap or spacing,
  // another look-up of the same item, a Try now's trial, a backoff, a tool
  // being set up.  Any other hold may last for good.
  const passingHolds: ReadonlySet<string> = new Set([
    "slot",
    "pacing",
    "looking_up",
    "after_trial",
    "backoff",
    "failing",
    "tool_setup",
    "tool_retry",
  ]);
  const figureOf = (rows: ReadonlyArray<LightFacts>) =>
    Effect.gen(function* () {
      const unended = new Map<string, Weighed>();
      const waits = new Map<string, Waits>();
      // Those whose bytes will never come leave the batch, and so do those
      // that ended as a duplicate, having fetched none (progress.ts).
      const dropped = new Set<string>();
      const endedDone: Array<string> = [];
      for (const t of rows)
        if (t.ended !== null && (t.end_state === "cancelled" || t.end_state === "failed"))
          dropped.add(t.id);
        else if (t.ended !== null && t.end_state === "done" && batch.holds(t.id))
          endedDone.push(t.id);
        else if (t.ended === null && isDownload(t) && (yield* resting(t.id))) dropped.add(t.id);
        else if (t.ended === null && isDownload(t)) {
          const w = yield* weigh(t);
          // One that waits on a person, paused or in Needs you, says so, and
          // with no size it is left out until it goes on, as is one held on
          // a hold that may last (progress.ts).
          const section = yield* sectionOfFacts(t);
          const why = section === "paused" ? "paused" : section === "needsYou" ? "you" : undefined;
          if (why !== undefined) waits.set(t.id, why);
          const held =
            w._tag === "unknown" && why === undefined
              ? (yield* troubleOfFacts(t))?.trouble
              : undefined;
          const waitsLong =
            why !== undefined || (held?.of === "hold" && !passingHolds.has(held.code));
          unended.set(t.id, waitsLong && w._tag === "unknown" ? { _tag: "unsized" } : w);
        }
      if (endedDone.length > 0) for (const id of yield* endedDuplicates(endedDone)) dropped.add(id);
      for (const id of sizes.keys()) if (!unended.has(id)) sizes.delete(id);
      for (const id of beforeRun.keys()) if (!unended.has(id)) beforeRun.delete(id);
      for (const id of fetchRuns.keys()) if (!unended.has(id)) fetchRuns.delete(id);
      for (const id of keptDone.keys()) if (!unended.has(id)) keptDone.delete(id);
      // Only a task gone from the database, as this view holds it, and gone
      // in every view still being read: one this view doesn't hold yet may
      // be newer than it, and a read whose view still holds it would keep
      // what it works out under no change.
      const oldest = yield* oldestView;
      const there = new Set(rows.map((t) => t.id));
      for (const [id, at] of changes) if (!there.has(id) && at < oldest) changes.delete(id);
      for (const id of gaveWay)
        if (!there.has(id)) {
          dropped.add(id);
          gaveWay.delete(id);
        }
      const figure = batch.figure(unended, dropped, waits, yield* now);
      return {
        figure,
        waiting: waitingOf(unended, waits),
        unsized: unsizedOf(unended, figure),
      };
    });

  // A task's section, as its record says: for an unended one, worked out
  // again only when it changed.  The queue's record drops the tasks gone
  // since.  Needs you comes first in every section's precedence, so a task
  // needs a person exactly when it sits there.
  const sectioned = new Map<
    string,
    {
      readonly at: number;
      readonly epoch: number;
      readonly v: TaskSection | undefined;
      readonly trouble: Troubled | undefined;
    }
  >();
  // An ended task's section, read from its row alone: it needs a person
  // when it failed (the record's rule).
  const endedSection = (t: LightFacts) => {
    const quiet = t.quiet === 1;
    const needsPerson = !quiet && stateOf(t) === "failed";
    return sectionOf({
      quiet,
      needsPerson,
      ended: true,
      headed: t.headed === 1,
      paused: false,
      started: false,
    });
  };
  // An ended task that only the finished part shows, which a fresh watch
  // leaves out: one in the section `done`, or a list's task its entries' tasks stand for.
  const inHistory = (t: LightFacts) => endedSection(t) === "done" || t.headed === 1;
  // An unended task's section and trouble, or a failed one's, read from
  // its record, again only when it changed.
  const placed = (id: string, epoch: number) => {
    const p = sectioned.get(id);
    return p !== undefined && p.at === (changes.get(id) ?? 0) && p.epoch === epoch ? p : undefined;
  };
  const placeOfFacts = (t: LightFacts) =>
    Effect.gen(function* () {
      const at = changes.get(t.id) ?? 0;
      const cached = placed(t.id, t.epoch);
      if (cached !== undefined) return cached;
      const r = yield* taskRecord(t.id, false);
      const place = {
        at,
        epoch: t.epoch,
        v: t.ended === null ? r?.section : endedSection(t),
        trouble: r === undefined ? undefined : troubleOf(r.state as Obj),
      };
      if (yield* keeps(at)) sectioned.set(t.id, place);
      return place;
    });
  const sectionOfFacts = (t: LightFacts) =>
    Effect.gen(function* () {
      if (t.ended !== null && stateOf(t) !== "failed") {
        sectioned.delete(t.id);
        return endedSection(t);
      }
      return (yield* placeOfFacts(t)).v;
    });
  // A task's trouble: an ended task has one only when it failed.
  const troubleOfFacts = (t: LightFacts) =>
    t.ended !== null && stateOf(t) !== "failed"
      ? Effect.succeed(undefined)
      : Effect.map(placeOfFacts(t), (p) => p.trouble);
  const needsPersonOf = (t: LightFacts) => Effect.map(sectionOfFacts(t), (s) => s === "needsYou");
  // Where the one row of a list whose own task is in `own` stands, `done`
  // of its downloads done (ARCHITECTURE.md, Waits, "A list is one row in
  // Downloads").
  const listSection = (
    id: string,
    own: TaskSection | undefined,
    done: number,
  ): Effect.Effect<TaskSection | undefined, unknown> =>
    Effect.gen(function* () {
      if (own === "downloading") return own;
      const toCome = new Set<TaskSection | undefined>(own === "done" ? [] : [own]);
      for (const u of yield* lists.unendedUnder(id)) {
        // Its facts are read only where its section isn't known: a list may
        // hold thousands, and changes with each of them.
        const known = placed(u.id, u.epoch);
        const [f] =
          known === undefined ? yield* readFacts(`${withFacts} WHERE t.id = ?`, [u.id]) : [];
        const s = known !== undefined ? known.v : f && (yield* sectionOfFacts(f));
        if (s === "downloading") return s;
        toCome.add(s);
      }
      if (toCome.has("inLine")) return done > 0 ? "downloading" : "inLine";
      return toCome.has("paused") ? "paused" : undefined;
    });
  // Each unended task a list added, by the section and the want the lists
  // above it were last told, and tells them where a change moves either:
  // their row's place and their Pause and Resume (`actionsUnder`) are read
  // from these.
  const toldIn = new Map<string, string>();
  listsTold = (id) =>
    Effect.gen(function* () {
      const up = yield* ancestorsOf(id);
      const t = up.length === 0 ? undefined : yield* taskRow(id);
      const now_ = t === undefined ? undefined : yield* sectionOfFacts(t);
      const told = t === undefined || t.ended !== null ? undefined : `${now_} ${t.want ?? "go"}`;
      if (told === toldIn.get(id)) return;
      if (told === undefined) toldIn.delete(id);
      else toldIn.set(id, told);
      yield* tellLists(up);
    }).pipe(Effect.orDie);

  // What the queue's record takes from Tasks: its want, its actions, the
  // tasks' counts by state and by section, quiet look-ups left out as the
  // figure leaves them, the tasks that need a person, the one progress figure and the
  // started tasks no pause holds, which a stop interrupts and the next
  // start resumes, but one that waits on a person with no step of its own
  // running, as a list asking which entries does: a look-up its walk runs is
  // made again at the next start and loses nothing.  The front adds the rest.
  const queueView = Effect.gen(function* () {
    const q = yield* queueRow;
    const rows = (yield* everyTask())?.rows ?? (yield* readLight(withLight));
    const sections = new Map<TaskSection, number>(sectionOrder.map((s) => [s, 0]));
    // Each section's tasks by trouble, with when the soonest lifts.
    const troubles = new Map<
      string,
      { key: { section: TaskSection; trouble: Trouble }; count: number; until?: string }
    >();
    const idle = new Set<string>();
    for (const t of rows) {
      const s = yield* sectionOfFacts(t);
      if (s === undefined) continue;
      sections.set(s, sections.get(s)! + 1);
      if (s === "needsYou" && !ownStepRuns(t)) idle.add(t.id);
      const tr = yield* troubleOfFacts(t);
      if (tr === undefined) continue;
      const key = { section: s, trouble: tr.trouble };
      const id = JSON.stringify(key);
      const g = troubles.get(id) ?? troubles.set(id, { key, count: 0 }).get(id)!;
      g.count++;
      if (
        tr.until !== undefined &&
        (g.until === undefined || Date.parse(tr.until) < Date.parse(g.until))
      )
        g.until = tr.until;
    }
    const ids = new Set(rows.map((t) => t.id));
    for (const id of sectioned.keys()) if (!ids.has(id)) sectioned.delete(id);
    const started = rows.filter((t) => t.state === "active");
    const adds = new Map<string, AddRow | undefined>();
    for (const t of started)
      if (!adds.has(t.add_key)) adds.set(t.add_key, yield* addRow(t.add_key));
    const running: Array<string> = [];
    for (const t of started) {
      const a = adds.get(t.add_key);
      if (a === undefined || pausedOf(t, a, q) !== undefined || idle.has(t.id)) continue;
      if (!(yield* resting(t.id))) running.push(t.id);
    }
    const { figure: progress, waiting, unsized } = yield* figureOf(rows);
    return {
      revision: String(q.revision),
      want: q.want ?? "go",
      actions: yield* queueOffers(q),
      tasks: byState(rows.filter(isDownload), { quietLookUp: false }),
      needsPerson: {
        count: sections.get("needsYou")!,
        of: { _tag: "task", where: { needsPerson: true } },
      },
      sections: [...sections].map(([section, count]) => ({
        key: { section },
        count,
        of: { _tag: "task", where: { section: [section] } },
      })),
      // In the sections' order, the larger count first within one.
      troubles: [...troubles.values()]
        .sort(
          (x, y) =>
            sectionOrder.indexOf(x.key.section) - sectionOrder.indexOf(y.key.section) ||
            y.count - x.count ||
            JSON.stringify(x.key.trouble).localeCompare(JSON.stringify(y.key.trouble)),
        )
        .map((g) => ({
          key: g.key,
          count: g.count,
          of: {
            _tag: "task",
            where: { section: [g.key.section], trouble: [g.key.trouble] },
          },
          ...(g.until === undefined ? {} : { until: g.until }),
        })),
      running,
      ...(progress === undefined ? {} : { progress }),
      ...(unsized === undefined ? {} : { unsized }),
      ...(waiting === undefined ? {} : { waiting }),
    };
  });

  type TaskRead = NonNullable<Effect.Success<ReturnType<typeof taskRecord>>>;
  const waitsOnPerson = (r: TaskRead) => {
    const w:
      | { readonly movedBy?: unknown; readonly hold?: { readonly movedBy: unknown } }
      | undefined =
      r.state._tag === "queued" || r.state._tag === "active" ? r.state.wait : undefined;
    return w !== undefined && (w.movedBy ?? w.hold?.movedBy) === "person";
  };
  // Whether a `wait` that covers the task goes on for it: it hasn't ended,
  // and waits neither on a person nor for long (`slowHolds`).
  const keepsWaiting = (r: TaskRead) =>
    "ended" in r.state || waitsOnPerson(r)
      ? Effect.succeed(false)
      : Effect.map(slow(r.ref.id), (x) => !x);
  const waitedFor = (id: string) =>
    Effect.flatMap(env.snapshot(taskRecord(id, false)), (r) =>
      r === undefined ? Effect.succeed(false) : keepsWaiting(r),
    );
  // A `wait` whose tasks were never more than this reads them all at each
  // change of one.
  const fewWaited = 20;
  // A task a `wait` goes on for, among the first of `ids` that haven't
  // ended.  Only a few are looked at: nearly always the first one goes on,
  // and where none of these does, `waitLook` reads them all anyway.  A list
  // comes last, for its record reads all its entries.
  const waitedForFirst = (ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const unended = yield* sql<{ id: string }>`
        SELECT t.id FROM json_each(${JSON.stringify(ids)}) j JOIN tasks_tasks t ON t.id = j.value
        WHERE t.ended IS NULL
        ORDER BY EXISTS (SELECT 1 FROM tasks_decisions d WHERE d.walk_task = t.id), j.key
        LIMIT ${fewWaited}`;
      for (const { id } of unended) if (yield* waitedFor(id)) return id;
      return undefined;
    });
  // Settled once each task has ended, waits on a person or waits for long
  // (`slowHolds`; `WaitAnswer`, contract calls.ts).  `goesOn`: the first
  // task it isn't settled for.
  const waitLook = (ids: ReadonlyArray<string>, limit: number) =>
    Effect.gen(function* () {
      // Read in one snapshot, as the front reads its records.  A done or
      // cancelled task is only counted, which its row alone tells, so its
      // record isn't built.
      const { over, recs } = yield* env.snapshot(
        Effect.gen(function* () {
          const over = new Map(
            (yield* sql<{ id: string; state: "done" | "cancelled" }>`
              SELECT id, end_state AS state FROM tasks_tasks
              WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
                AND end_state IN ('done', 'cancelled')`).map((t) => [t.id, t.state] as const),
          );
          const read = yield* Effect.forEach(
            ids.filter((id) => !over.has(id)),
            (id) => taskRecord(id, false),
          );
          return { over, recs: read.filter((r) => r !== undefined) };
        }),
      );
      // The tasks that need a person (ARCHITECTURE.md, Waits): those waiting on one, then the
      // failed, which have no wait to say what for and whose failure does. The failed go last, so
      // that the first `limit` always hold the questions a client asks before it settles.
      const onPerson = [
        ...recs.filter(waitsOnPerson),
        ...recs.filter((r) => r.state._tag === "failed" && r.needsPerson),
      ];
      // Keyed by state and, where it has one, the failure's or hold's code,
      // else what it waits on.
      const groups = new Map<string, { key: Obj; of: Array<string> }>();
      const byId = new Map(recs.map((r) => [r.ref.id, r]));
      for (const id of ids) {
        const s = byId.get(id)?.state ?? (over.has(id) ? { _tag: over.get(id)! } : undefined);
        if (s === undefined) continue;
        const w = s._tag === "queued" || s._tag === "active" ? s.wait : undefined;
        const key =
          s._tag === "failed"
            ? { state: s._tag, failure: s.failure.code }
            : w === undefined
              ? { state: s._tag }
              : "hold" in w
                ? { state: s._tag, hold: w.hold.code }
                : { state: s._tag, wait: w._tag };
        const k = JSON.stringify(key);
        const g = groups.get(k) ?? { key, of: [] as Array<string> };
        g.of.push(id);
        groups.set(k, g);
      }
      let goesOn: string | undefined;
      for (const r of recs)
        if (yield* keepsWaiting(r)) {
          goesOn = r.ref.id;
          break;
        }
      const answer = {
        settled: goesOn === undefined,
        groups: [...groups.values()].map((g) => ({
          key: g.key,
          count: g.of.length,
          of: { _tag: "task", where: { ids: g.of } },
        })),
        onPerson: {
          count: onPerson.length,
          of: { _tag: "task", where: { ids: onPerson.map((r) => r.ref.id) } },
          tasks: onPerson.slice(0, limit).map((r) => ({
            ref: r.ref,
            title: r.name,
            message: r.message,
            state: listedState(r.state),
          })),
        },
      };
      return { answer, goesOn };
    });
  const waitAnswer = (ids: ReadonlyArray<string>, limit: number) =>
    Effect.map(waitLook(ids, limit), (l) => l.answer);

  // ---- `plan` (ARCHITECTURE.md, Choices, profiles and settings, "The
  // preview is the contract's `plan`"): the same layers and `resolve` as
  // `begin`, over the task's own offer, else the sample of the library type
  // the layers give, asking no site.  What waits on the lookup (the type,
  // and every choice it alone would give) is `pending`.

  // A code as the contract shows it: `params` exactly when the code has
  // any, optional ones alone included, which the contract then requires.
  const coded = (
    table: { readonly [code: string]: { readonly message: string; readonly params: object } },
    code: string,
    params?: Obj,
  ) => ({
    code,
    ...(Object.keys(table[code]?.params ?? {}).length === 0 ? {} : { params: params ?? {} }),
    message: english(table[code] ?? { message: code }, params),
  });

  // Names as the plan renders them, fitted by Library under the folder as
  // `begin` fits them, its work folder keeping room for engines' names.
  // Over a sample of a link's type, each field waits on the lookup
  // (`unknown`); `path` comes once every field is known.  `work`: the
  // task's work folder, a begun one's or the one it would get.
  // `task`: the one whose file it is, none for a draft's.
  const namesOf = (
    plan: Plan,
    unknown: boolean,
    work: string | undefined,
    task: string | undefined,
  ) =>
    Effect.gen(function* () {
      const blind = (segs: ReadonlyArray<Segment>) =>
        segs.map((g): Segment =>
          // What the person typed is known before any lookup.
          unknown && g.field !== undefined && g.typed !== true
            ? { text: "", field: g.field, state: "unknown" }
            : g,
        );
      const below = blind(plan.name);
      const folder = plan.folder.value;
      // An entry's levels below its list's go under the folder Library
      // keeps for the list, shown as it is, or as its levels render before
      // any entry placed it.
      const workAt = work ?? workPathOf(folder, randomId("t"));
      const place = (name: ReadonlyArray<Segment>) =>
        library.placeOf({
          folder,
          libraryType: plan.libraryType.value,
          ...(plan.under === undefined
            ? {}
            : { under: { ...plan.under, name: blind(plan.under.name) } }),
          name,
          work: workAt,
          ...(plan.split === undefined ? {} : { split: true as const }),
        });
      const placed = yield* place(below);
      const instead =
        plan.typed === undefined || unknown ? undefined : yield* place(plan.typed.pattern);
      const segments =
        placed.shown.length === 0 ? below : [...placed.shown, { text: "/" }, ...below];
      const known = segments.every((g) => g.field === undefined || g.state !== "unknown");
      const at = known && placed._tag === "fits" ? placed.name : undefined;
      const dir = at === undefined ? "" : path.join((placed as { dir: string }).dir, ...at.dirs);
      const expected = unknown ? undefined : (plan.ending ?? plan.expected);
      const ending = expected === undefined ? "" : `.${expected}`;
      const number =
        // With the ending not known yet, only a folder of chapters says what to look for.
        at === undefined ||
        plan.typed === undefined ||
        (expected === undefined && plan.split === undefined)
          ? 1
          : yield* library.numberFor(dir, at.stem, ending, task);
      const stem = at === undefined ? undefined : numbered(at.stem, number ?? 1);
      return {
        fits: placed._tag === "fits",
        names: [
          {
            output: "media",
            segments: segments.map((g) =>
              g.field === undefined
                ? { text: g.text }
                : { text: g.text, field: g.field, state: g.state },
            ),
            ...(stem === undefined ? {} : { stem }),
            ...(expected === undefined ? {} : { ending: expected }),
            ...(stem === undefined || expected === undefined
              ? {}
              : { path: path.join(dir, `${stem}${ending}`) }),
            ...(plan.typed === undefined
              ? {}
              : {
                  ...(instead?._tag === "fits" && instead.name !== undefined
                    ? { pattern: instead.name.stem }
                    : {}),
                  ...(plan.typed.cleaned ? { cleaned: true } : {}),
                  ...(at?.shortened === true ? { shortened: true } : {}),
                  ...(number !== undefined && number > 1 ? { taken: true } : {}),
                }),
          },
        ],
      };
    });

  // The folder's state as `plan` shows it, read only: the folder is never
  // made until `begin`.
  const folderView = (folder: string, at: Micros, need: number) =>
    Effect.map(
      env.follow(folder).pipe(Effect.flatMap((f) => env.folderState(f, at, need))),
      (f) => ({
        path: folder,
        ...(f._tag === "ready"
          ? { state: coded(folderStates, "ready"), free: f.free }
          : f._tag === "hold"
            ? {
                state:
                  f.state === "full"
                    ? coded(folderStates, "full", { free: f.free ?? 0, need })
                    : coded(folderStates, f.state),
                ...(f.free === undefined ? {} : { free: f.free }),
                ...(f.state === "full" ? { need } : {}),
              }
            : { state: coded(folderStates, f.state) }),
      }),
    );

  // A plan over a sample: the type the layers give (the sample's, when
  // asked), its sample offer, and what the blind resolve leaves pending.
  const sampled = (layers: Layers, known: Known, sample?: string) => {
    const blind = resolve(layers, undefined, known);
    const type = sample ?? blind.libraryType.value;
    // Subtitle tracks in the languages the plan asks, whichever they are.
    const asked = blind.choices["subtitles.languages"]?.value;
    const offer = sampleOffer(
      type,
      asked === "auto" || Array.isArray(asked)
        ? subtitleLanguages(asked as ReadonlyArray<string> | "auto", known.language)
        : undefined,
    );
    const plan = resolve(layers, offer, {
      ...known,
      picked: known.picked ?? type,
      item: known.item ?? sampleItem,
    });
    const choices = Object.fromEntries(
      Object.entries(plan.choices).map(([k, c]) => [
        k,
        blind.choices[k]?.pending === true ? { ...c, pending: true as const } : c,
      ]),
    );
    // Over no item, what is planned is the layers themselves, which a list reads too: what its
    // walk would read stands beside the sample's own choices.
    if (known.item === undefined)
      for (const k of walkKeys) {
        const walks = blind.choices[k];
        if (walks !== undefined) choices[k] = walks;
      }
    return { plan: { ...plan, choices }, offer, type };
  };

  // A list task's sample plan, which is an item's and reads none of a walk's
  // choices, with those the list's own plan reads under the same layers.
  const withWalk = <S extends { readonly plan: Plan }>(
    s: S,
    list: Offer | undefined,
    layers: Layers,
    known: Known,
  ): S => {
    if (list === undefined) return s;
    const walked = resolve(layers, list, known).choices;
    const choices = { ...s.plan.choices };
    for (const k of walkKeys) if (walked[k] !== undefined) choices[k] = walked[k];
    return { ...s, plan: { ...s.plan, choices } };
  };

  // ---- Save as new and Update ‹profile› on a download.  One list of change
  // rows per action decides the offer, the review and the write, so no client
  // merges layers and a save can't be a no-op.  Save as new compares the
  // download's own choices with its profile as the download used it (its
  // pin), Update with the profile as it is now; both read the user's defaults
  // as they are now.  No save moves the download's choices or its pin.
  // `copy` names the download: a task, with `draft` (what a question's answer
  // or an edit would write) applied to the layer its edits write, or a draft
  // add.  Undefined when the task is gone.
  // A row of Make this your default: `stays` is the library type's defaults,
  // between your defaults and the download's own, that read another value
  // for the choice, so the download keeps its own though your defaults take
  // it; or `subtitles`, where handing it over would turn the download's
  // subtitles on or off (planner.ts, `subtitlesHeld`).  A row its profile sets is no row: your defaults can't change what
  // the download reads.
  interface DefaultsRow extends ChangeRow {
    readonly stays?: "type_defaults" | "subtitles";
  }
  interface Rows {
    readonly profile: string;
    readonly pinned: Layers; // the download's layers at its pin
    readonly fresh: ReadonlyArray<ChangeRow>; // Save as new's
    readonly stale: ReadonlyArray<ChangeRow>; // Update's
    // Make this your default's: the download's own rows that your
    // defaults would change, each saying, as `stays`, which layer between
    // reads another value.
    readonly defaults: ReadonlyArray<DefaultsRow>;
    // Back's: the rows that differ from the profile and the user's
    // defaults both at the pin, the values the download gets after Back,
    // and as they are now.
    readonly back: ReadonlyArray<ChangeRow>;
  }
  // `copy.pin`: the task's layers at that pin rather than its own.
  const rowsOf = (
    copy: {
      readonly task?: string;
      readonly pin?: number;
      readonly draft?: Obj;
      readonly add?: Obj;
    },
    session?: Session,
  ) =>
    Effect.gen(function* () {
      const current = yield* settings.currentPin;
      let pinned: Layers;
      let now: Layers;
      let offer: Offer | undefined;
      let known: Known;
      let profile: string;
      if (copy.task !== undefined) {
        const t = yield* taskRow(copy.task);
        const a = t === undefined ? undefined : yield* addRow(t.add_key);
        if (t === undefined || a === undefined) return undefined;
        let own: OwnLayers | undefined;
        if (copy.draft !== undefined) {
          own = yield* draftedOwn(t, a, yield* landsOnAdd(t, a), copy.draft);
        }
        const at = own === undefined ? {} : { own };
        pinned = yield* layersOf(t, a, {
          noKept: true,
          ...(copy.pin === undefined ? {} : { pin: copy.pin }),
          ...at,
        });
        now = yield* layersOf(t, a, { noKept: true, pin: current, ...at });
        offer = parse<Offer>(t.offer);
        known = knownOf(t, a);
        profile = profileOf(t, a);
      } else {
        const d = copy.add ?? {};
        profile =
          d["profile"] !== undefined
            ? (d["profile"] as string)
            : session === undefined
              ? STARTING_PROFILE
              : yield* settings.activeProfile(session.device);
        const pin = typeof d["pin"] === "number" ? Math.min(d["pin"], current) : current;
        const add = nonEmpty(d["choices"] as Obj | undefined);
        const s = yield* settings.layers(profile, pin);
        pinned = {
          ...(s.profile === undefined ? {} : { profile: s.profile }),
          ...(s.defaults === undefined ? {} : { defaults: s.defaults }),
          types: s.types,
          ...(add === undefined ? {} : { add }),
        };
        const n = yield* settings.layers(profile, current);
        now = n;
        offer = undefined;
        known = {
          homes: env.homes,
          home: env.home,
          language:
            (session === undefined ? undefined : yield* settings.languageOf(session.device)) ??
            env.locale,
        };
      }
      const baseline = (l: Layers): Layers => ({
        ...(l.profile === undefined ? {} : { profile: l.profile }),
        ...(now.defaults === undefined ? {} : { defaults: now.defaults }),
        types: now.types,
      });
      const own = {
        ...(pinned.add === undefined ? {} : { add: pinned.add }),
        ...(pinned.list === undefined ? {} : { list: pinned.list }),
        ...(pinned.task === undefined ? {} : { task: pinned.task }),
      };
      const stale = changeRows(own, baseline(now), offer, known);
      // Make this your default: against your defaults alone, as it writes
      // them, leaving out a row whose value they hold already.  A row is
      // handed over unless, with the new value in your defaults and the
      // download's own values for the handed keys gone, the profile or the
      // library type reads another for it.  Its own library type stays,
      // which decides the type's defaults it reads.
      const toDefaults = changeRows(
        own,
        { ...(now.defaults === undefined ? {} : { defaults: now.defaults }), types: now.types },
        offer,
        known,
        // Only a choice a profile and your defaults can hold (`profileHolds`).
      ).filter((x) => profileHolds(x.choice) && !same(now.defaults?.[x.choice], x.after));
      const handed = new Set(
        toDefaults
          .filter((x) => x.from === x.choice && x.choice !== "libraryType")
          .map((x) => x.choice),
      );
      const without = (l: Obj) =>
        Object.fromEntries(Object.entries(l).filter(([k]) => !handed.has(k)));
      const between = resolve(
        {
          ...baseline(now),
          defaults: {
            ...now.defaults,
            ...Object.fromEntries(toDefaults.map((x) => [x.choice, x.after])),
          },
          ...(own.add === undefined ? {} : { add: without(own.add) }),
          ...(own.list === undefined
            ? {}
            : { list: own.list.map((l) => ({ task: l.task, values: without(l.values) })) }),
          ...(own.task === undefined ? {} : { task: without(own.task) }),
        },
        offer,
        known,
      );
      // The marker is read by every task under the layer it sits on, whatever
      // library type each has, so a library type's defaults for the choice
      // set to another value keep the row too, not only the download's own.
      const kept = toDefaults.flatMap((x): ReadonlyArray<DefaultsRow> => {
        const c = between.choices[x.choice];
        // A profile that sets the choice keeps it whatever your defaults say,
        // so there is nothing to make default on its row.
        if (x.from === x.choice && c?.layer === "profile") return [];
        const stays: DefaultsRow["stays"] =
          x.from !== x.choice || c === undefined
            ? undefined
            : !same(c.value, x.after)
              ? c.layer === "type_defaults"
                ? c.layer
                : undefined
              : typesDiffer(Object.values(now.types), x.choice, x.after)
                ? "type_defaults"
                : undefined;
        return [stays === undefined ? x : { ...x, stays }];
      });
      const held = subtitlesHeld({ ...baseline(now), ...own }, kept);
      const defaults = kept.map((x): DefaultsRow =>
        x.from === x.choice && held.has(x.choice) ? { ...x, stays: "subtitles" } : x,
      );
      // By source key: Back unsets a key whole, so every row it gives is listed
      // while any of them still differs now.
      const differsNow = new Set(stale.map((x) => x.from));
      return {
        profile,
        pinned,
        fresh: changeRows(own, baseline(pinned), offer, known),
        stale,
        defaults,
        back: changeRows(
          own,
          {
            ...(pinned.profile === undefined ? {} : { profile: pinned.profile }),
            ...(pinned.defaults === undefined ? {} : { defaults: pinned.defaults }),
            types: pinned.types,
          },
          offer,
          known,
        ).filter((x) => differsNow.has(x.from)),
      } satisfies Rows;
    });

  // The offers, each with its rows; each call carries them as reviewed and
  // leaves out the rows marked so (`omit`, a slot the client fills).
  const profileOffers = (copy: Obj, r: Rows | undefined) =>
    Effect.gen(function* () {
      if (r === undefined) return [];
      const shown = (rows: ReadonlyArray<DefaultsRow>) =>
        rows.map((x) => ({
          choice: x.choice,
          before: x.before,
          after: x.after,
          ...(x.leftOut === true ? { leftOut: true } : {}),
          ...(x.stays === undefined ? {} : { stays: x.stays }),
        }));
      const reviewed = (rows: ReadonlyArray<ChangeRow>) =>
        rows.map((x) => ({
          choice: x.choice,
          ...(x.before.value === undefined ? {} : { before: x.before.value }),
          after: x.after,
        }));
      const copyFor = (rows: ReadonlyArray<ChangeRow>) => {
        const omit = rows.filter((x) => x.leftOut === true).map((x) => x.choice);
        return { ...copy, ...(omit.length === 0 ? {} : { omit }) };
      };
      const omitSlot = { at: ["batch", 0, "patch", "copyOf", "omit"], need: "omit" };
      const rec = yield* settings.profileRecord(r.profile);
      const out: Array<Obj> = [];
      if (r.fresh.length > 0) {
        // Named "‹profile› (edited)"; with no profile, a plain name.
        const name =
          rec === undefined
            ? "New profile"
            : english(suggestions.profile_edited, { profile: rec.message });
        // It names the download's profile, if any, as Update and Back do;
        // its params are there, empty, for one with none.
        out.push({
          code: "save_as_profile",
          params: { profile: r.profile },
          message: actionMessage("save_as_profile"),
          changes: shown(r.fresh),
          call: {
            _tag: "edit",
            batch: [
              {
                ref: { _tag: "profile" },
                patch: { copyOf: copyFor(r.fresh), name },
                review: reviewed(r.fresh),
              },
            ],
          },
          slots: [
            omitSlot,
            {
              at: ["batch", 0, "patch", "name"],
              need: "name",
              ...(rec === undefined
                ? {}
                : {
                    suggested: {
                      code: "profile_edited",
                      params: { profile: r.profile },
                      message: name,
                    },
                  }),
            },
          ],
        });
      }
      if (rec !== undefined && rec.state === "active" && r.stale.length > 0)
        out.push({
          ...coded(actions, "update_profile", { profile: r.profile }),
          message: english(actions.update_profile, { profile: rec.message }),
          changes: shown(r.stale),
          call: {
            _tag: "edit",
            batch: [
              {
                ref: { _tag: "profile", key: r.profile },
                patch: { copyOf: copyFor(r.stale) },
                review: reviewed(r.stale),
              },
            ],
          },
          slots: [omitSlot],
        });
      // Make this your default writes the rows onto your defaults, whatever
      // the download's profile.
      if (r.defaults.length > 0)
        out.push({
          ...coded(actions, "make_default", {}),
          message: actionMessage("make_default"),
          changes: shown(r.defaults),
          call: {
            _tag: "edit",
            batch: [
              {
                ref: { _tag: "defaults" },
                patch: { copyOf: copyFor(r.defaults) },
                review: reviewed(r.defaults),
              },
            ],
          },
          slots: [omitSlot],
        });
      return out;
    });
  type Drafted = { readonly actions: ReadonlyArray<Obj>; readonly screened?: Obj };
  // A task's draft that answers its list's question (`pick`): its Accept,
  // the draft sent as it stands, with the size it starts
  // (`lists.answerSize`) and a slot for the yes that size needs, and what
  // it keeps under each profile it gives entries (`screened`).
  // Neither while the question is pending or gone, nor for a draft the
  // answer refuses (`pickRefusal`); one naming a profile the user doesn't
  // have gets no Accept, and `screened` marks that profile gone.
  const draftAnswer = (t: TaskFacts, patch: Obj) =>
    Effect.gen(function* () {
      const none: Drafted = { actions: [] };
      const named = patch["pick"] as ListPick | undefined;
      if (named === undefined) return none;
      const c = yield* walkContext(t.id);
      const q = c === undefined ? undefined : yield* lists.question(c);
      if (c === undefined || q === undefined || q.pending) return none;
      const pick = foldMissing(q, named);
      if ((yield* lists.pickRefusal(q, pick)) !== undefined) return none;
      const gone = yield* goneProfiles(pick as unknown as Obj);
      const choices = patch["choices"] as Obj | null | undefined;
      const a = yield* lists.answerScreened(c, q, pick, {
        ...(yield* answerDraft(t, choices)),
        gone,
      });
      // What its Accept adds waits paused as the question's own Accept's does.
      const add = yield* addRow(t.add_key);
      const held = patch["want"] === "paused" || (add !== undefined && addsPaused(t, add, false));
      const screened =
        a.screened === undefined
          ? undefined
          : {
              ...a.screened,
              entries: a.screened.entries.map((e) =>
                e.out === undefined
                  ? e
                  : {
                      ...e,
                      out: coded(
                        draftTurnedAway,
                        e.out.code as keyof typeof draftTurnedAway,
                        e.out.params ?? {},
                      ),
                    },
              ),
            };
      const drafted: Drafted = {
        actions:
          gone.size > 0
            ? []
            : [
                {
                  code: "accept",
                  message: actionMessage("accept"),
                  call: {
                    _tag: "edit",
                    batch: [
                      { ref: { _tag: "task", id: t.id }, revision: String(t.revision), patch },
                    ],
                  },
                  slots: [{ at: ["batch", 0, "patch", "pick", "sizeOk"], need: "sizeOk" }],
                  size: pausedSize(a.size, held),
                },
              ],
        ...(screened === undefined ? {} : { screened }),
      };
      return drafted;
    });
  // A draft that clears the layer (`null`) travels in the call as that
  // layer's keys each unset, which `CopyOf` can carry.
  const taskOffers = (t: TaskFacts, draft?: Obj | null) =>
    Effect.gen(function* () {
      let d = draft;
      if (d === null) {
        const a = yield* addRow(t.add_key);
        const layer =
          a !== undefined ? (yield* ownLayerOf(t, a)).layer.values : yield* layerOfTask(t.id, t);
        d = Object.fromEntries(Object.keys(layer ?? {}).map((k) => [k, null]));
      }
      const copy = { task: t.id, ...(d === undefined ? {} : { draft: d }) };
      const r = yield* rowsOf(copy);
      const saves = yield* profileOffers(copy, r);
      // Back writes what is stored, so it isn't offered on a draft.
      const a = d === undefined && r !== undefined ? yield* addRow(t.add_key) : undefined;
      if (a === undefined) return saves;
      const layer = (yield* landsOnAdd(t, a)) ? "add" : "task";
      const rows = yield* taskBackRows(t, a, layer, r!);
      // A list's task shares its layer with the entries under it: offered
      // while one of them, or the list's task, can still take a row.
      if (isListTask(t)) {
        const { takes } = yield* readersOn(
          t,
          a,
          rows.map((x) => x.from),
          false,
        );
        if (takes.size === 0 && !(yield* anyCanTake([t], rows))) return saves;
      }
      return [...saves, ...(yield* backOffer({ _tag: "task", id: t.id }, r!.profile, rows))];
    });

  // The site whose sign-in an unended task still needs: the one a step of
  // it waits for, else its item's when its offer needed one there and the
  // site has no working sign-in now.
  const signInNeed = (t: TaskRow, offer: SiteOffer | undefined) =>
    Effect.gen(function* () {
      if (t.ended !== null) return undefined;
      const d = dispatcher();
      const held = d
        .readyOf(t.id)
        .map((r) => d.lastHold(r))
        .find((h) => h?.code === "sign_in");
      if (held !== undefined) return String(held.params["site"]);
      if (
        offer?.signInNeeded === true &&
        t.item_site !== null &&
        (parse<FetchData>(t.fetch_data)?.signedInAt ?? t.item_site) === t.item_site &&
        !(yield* signIns.signedIn(t.item_site))
      )
        return t.item_site;
      return undefined;
    });
  // Each part's pick and why, as the contract's PartPick; over a sample, the
  // order and the choices only, before Arroxy looks the link up.
  const picksView = (why: ReadonlyArray<PartWhy>, sample: boolean) =>
    why.map((w) => ({
      part: w.part,
      kind: w.kind,
      ...(w.thumbnail === true ? { thumbnail: true } : {}),
      ...(sample ? {} : { format: w.format }),
      by: w.by,
      reasons: w.reasons.map((r) => ({
        ...coded(rankReasons, r.code),
        ...(r.choice === undefined ? {} : { choice: r.choice }),
        ...(sample || r.verdict === undefined ? {} : { verdict: r.verdict }),
        ...(sample || r.by === undefined ? {} : { by: r.by }),
        ...(sample || r.decided !== true ? {} : { decided: true }),
      })),
    }));
  const plannedOf = (o: {
    readonly input?: Obj;
    readonly task?: string;
    readonly offer: "sample" | "task";
    readonly sample?: string;
    readonly profile?: string; // none for a draft of your defaults
    // For a link of an add's draft: where its profile came from.
    readonly profileFrom?: ProfileFrom;
    readonly pin: number;
    readonly plan: Plan;
    readonly editable?: (key: string) => Editable | undefined;
    readonly step?: (key: string) => string | undefined;
    readonly own?: (key: string) => { readonly later?: unknown } | undefined;
    readonly checked?: Checked;
    readonly needsProbe: boolean;
    // The site whose sign-in it still needs (`signInNeed`).
    readonly signIn?: string;
    readonly actions?: ReadonlyArray<Obj>;
    // A list task's draft answer: what it keeps under each profile it
    // gives entries (`draftAnswer`).
    readonly screened?: Obj;
    readonly at: Micros;
    // Over a sample of a link's type: the names wait on the lookup.
    readonly unknownNames?: boolean;
    readonly work?: string; // the task's work folder, once begun or as it would be
  }) =>
    Effect.gen(function* () {
      const used = o.profile === undefined ? undefined : yield* settings.used(o.profile, o.pin);
      const names = yield* namesOf(o.plan, o.unknownNames === true, o.work, o.task);
      const why = o.offer === "sample" ? o.plan.order : o.plan.why;
      const folder = yield* folderView(
        o.plan.folder.value,
        o.at,
        o.offer === "task" ? (o.plan.need ?? 0) : 0,
      );
      // A folder this machine can't use, or one its names can't fit, needs another.
      const usable =
        !["invalid", "never_seen", "not_shared"].includes(folder.state.code) && names.fits;
      return {
        ...(o.input === undefined ? {} : { input: o.input }),
        ...(o.task === undefined ? {} : { task: { _tag: "task", id: o.task } }),
        offer: o.offer,
        ...(o.sample === undefined ? {} : { sample: o.sample }),
        profile: used ?? null,
        ...(o.profileFrom === undefined ? {} : { profileFrom: o.profileFrom }),
        pin: o.pin,
        choices: resolvedView(o.plan, {
          ...(o.editable === undefined ? {} : { editable: o.editable }),
          ...(o.step === undefined ? {} : { step: o.step }),
          ...(o.own === undefined ? {} : { own: o.own }),
          ...(o.checked === undefined ? {} : { checked: o.checked }),
        }),
        names: names.names,
        folder,
        needs: [
          ...(o.needsProbe ? [coded(needs, "probe")] : []),
          ...(o.signIn === undefined ? [] : [coded(needs, "sign_in", { site: o.signIn })]),
          ...(usable ? [] : [coded(needs, "folder", { path: o.plan.folder.value })]),
        ],
        // A sample can't say what the item serves: what it would leave unmet
        // is known only after the lookup.
        notices:
          o.offer === "sample"
            ? []
            : (o.plan.notices ?? []).map((n) => noticeOf(n.code, n.params, o.at)),
        ...(o.offer === "sample" || o.plan.size === undefined ? {} : { size: o.plan.size }),
        ...(o.offer === "sample" || o.plan.converted === undefined
          ? {}
          : { converted: o.plan.converted }),
        ...(why === undefined ? {} : { picks: picksView(why, o.offer === "sample") }),
        actions: o.actions ?? [],
        ...(o.screened === undefined ? {} : { screened: o.screened }),
      };
    });

  // The item a task is for: the one it knows by its key, else, while it
  // waits on its probe, what its link alone names.
  const itemOfTaskRow = (t: {
    readonly input: string;
    readonly item_site: string | null;
    readonly item_id: string | null;
  }): ItemKey | undefined => {
    if (t.item_site !== null && t.item_id !== null) return { site: t.item_site, id: t.item_id };
    const r = sites().rules.recognize(parse<{ url?: string }>(t.input)?.url ?? "");
    return r._tag === "link" ? r.item : undefined;
  };

  // Whether a task whose link names both, waiting for the probe that keys
  // it, makes no copy of the link's item: it takes its list, or still asks
  // which it takes, so another of the link's tasks asking too may take the
  // item.
  const notItsItemYet = (t: {
    readonly id: string;
    readonly input: string;
    readonly item_site: string | null;
  }) =>
    Effect.gen(function* () {
      if (t.item_site !== null) return false;
      const r = sites().rules.recognize(parse<{ url?: string }>(t.input)?.url ?? "");
      if (r._tag !== "link" || r.names !== "both") return false;
      const f = yield* taskRow(t.id);
      const a = f === undefined ? undefined : yield* addRow(f.add_key);
      if (f === undefined || a === undefined) return false;
      const c = (yield* planOf(f, a)).choices;
      return takesList(c, "both") || c["itemOrList"]?.asked !== undefined;
    });

  // Each of `items`' unended tasks, oldest first, with whether Downloads
  // shows it (a look-up waiting for its Download, as the asking paste's
  // own row is, is quiet, and so is one that doesn't take its item yet,
  // `notItsItemYet`),
  // from one read for all of them. A task still waiting on its probe
  // counts by the item its link names.
  const unendedOf = (items: ReadonlyArray<ItemKey>) =>
    Effect.gen(function* () {
      const keyOf = (i: ItemKey) => JSON.stringify([i.site, i.id]);
      const wanted = new Set(items.map(keyOf));
      const tasks = new Map<
        string,
        Array<{
          readonly id: string;
          readonly add: string;
          readonly shown: boolean;
          readonly stopped: boolean;
        }>
      >();
      if (items.length > 0)
        for (const t of yield* sql.unsafe<{
          id: string;
          add_key: string;
          input: string;
          item_site: string | null;
          item_id: string | null;
          quiet: number;
          stopped: number | null;
          link: string | null;
        }>(
          `SELECT t.id, t.add_key, t.input, t.item_site, t.item_id, ${quietWhere} AS quiet,
            CASE WHEN t.want IS NOT 'paused' AND json_extract(t.link_state, '$.tries') IS NULL
              THEN json_extract(t.link_state, '$.stopped') END AS stopped,
            json_extract(t.link_state, '$.link') AS link FROM tasks_tasks t
          WHERE t.ended IS NULL
            AND ((t.item_site, t.item_id) IN (
                SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
                FROM json_each(?))
              OR t.item_site IS NULL
              OR json_extract(t.link_state, '$.link') IS NOT NULL)
          ORDER BY t.added`,
          [JSON.stringify(items.map((i) => [i.site, i.id]))],
        )) {
          // A file's download is found by the link that took its own's place
          // too, which leads to the file now.
          const now_ = t.link === null ? undefined : sites().rules.recognize(t.link);
          const keys = new Set(
            [itemOfTaskRow(t), now_?._tag === "link" ? now_.item : undefined].flatMap((k) =>
              k === undefined ? [] : [keyOf(k)],
            ),
          );
          for (const k of keys) {
            if (!wanted.has(k)) continue;
            const list = tasks.get(k) ?? [];
            list.push({
              id: t.id,
              add: t.add_key,
              shown: t.quiet !== 1 && !(yield* notItsItemYet(t)),
              stopped: t.stopped !== null,
            });
            tasks.set(k, list);
          }
        }
      return (i: ItemKey) => tasks.get(keyOf(i)) ?? [];
    });

  /**
   * What a new add of each of `items` would repeat (contract
   * `InputPlan.verdict`), and each one's unended task ids, oldest first,
   * asked of them all at once, so a light plan of thousands of links
   * answers it too: `in_downloads`, naming the earliest unended task of the
   * item that Downloads shows (`continues`, where that link of it stopped
   * working), else `had`, as a page row's `downloaded`
   * counts it (`hadItems`: "as served", Arroxy's shipped duplicates
   * choice). Its cost is one read of unended tasks and one of results,
   * then a judgement of each item, not in Downloads, that the library has
   * a result of.  `except`: an add whose tasks don't count, the judged
   * task's own, whose repeats the fold settles.
   */
  const verdictsOf = (items: ReadonlyArray<ItemKey>, except?: string) =>
    Effect.gen(function* () {
      const tasks = yield* unendedOf(items);
      const shown = (i: ItemKey) => tasks(i).find((t) => t.shown && t.add !== except);
      const had = yield* library.hadItems(items.filter((i) => shown(i) === undefined));
      return {
        tasks: (i: ItemKey) => tasks(i).map((t) => t.id),
        verdict: (i: ItemKey) => {
          const task = shown(i);
          if (task !== undefined)
            return {
              _tag: task.stopped ? ("continues" as const) : ("in_downloads" as const),
              task: task.id,
            };
          const one = had(i);
          return one === undefined ? undefined : ({ _tag: "had", ...one } as const);
        },
      };
    });

  // What the library holds for an item: each kind it has a result or a
  // making record of, with its state; with `tasks`, its unended tasks.
  const itemOf = (item: ItemKey, tasks: ReadonlyArray<string>) =>
    Effect.map(library.itemState(item), (held) => ({ key: item, results: held.results, tasks }));

  // The item an add of link `r` takes, which `plan`'s verdict judges and a
  // Download again copies: a link naming an item, or one naming both taken
  // as its item; none for a list, or a link naming both while whether it
  // takes its list isn't known.
  const takenItem = (r: Link, asList: boolean | undefined, keyed?: ItemKey) =>
    r.names === "list" || (r.names === "both" && asList !== false)
      ? undefined
      : r.names === "item"
        ? (keyed ?? r.item)
        : r.item;

  // What an add of link `r` repeats, as `plan`'s verdict says: the task in
  // Downloads that already makes it (`in_downloads`), which the add, or a
  // look-up's Download, skips unless the call says `again`, or `had`; with
  // `again`, either is a copy the add makes.  The verdict is about the
  // item the link takes (`takenItem`; `keyed`, the item its probe keyed it
  // as), never a list.
  const verdictOfLink = (
    r: Link,
    asList: boolean | undefined,
    keyed?: ItemKey,
    except?: string,
  ) => {
    const item = takenItem(r, asList, keyed);
    return item === undefined
      ? Effect.succeed(undefined)
      : Effect.map(verdictsOf([item], except), ({ verdict }) => verdict(item));
  };
  // Whether task `t` takes its link's list: as its choices say, except that
  // a list its probe found no list behind, as a Mix can turn out to be just
  // its video, is the item it found, as the task's record shows it.
  const takesItsList = (
    t: TaskFacts,
    c: Plan["choices"],
    names: "item" | "list" | "both" | undefined,
  ) => takesList(c, names) && (!probed(t) || isListTask(t));
  // Task `t` as a restart leaves it, making its item again at `pin`.
  const restarted = (t: TaskFacts, pin: number): TaskFacts => ({
    ...t,
    ended: null,
    started: null,
    pin,
  });
  // ---- A task that would copy a video in Downloads: the one judge every
  // route that makes a task start making an item asks, its add's and each
  // write of it (ARCHITECTURE.md, Contract and handshake, "An add of a link
  // the verdict calls already in Downloads").  The task in Downloads, of
  // another add, whose item `t` would make as planned (with `own`, its own
  // layers as a write leaves them): once it takes that item, a link naming
  // both that takes its list or still asks which making none, and once it
  // starts, a look-up's quiet task only once an answer decides it
  // (`decided`); none while the nearer of the layer its edits write and its
  // add's that sets duplicates says to download again, as `again` or the
  // add's write writes it.  Another
  // add's tasks only: those of its own that lead to the same download are
  // folded (`foldRepeat`).
  const copiesInDownloads = (
    t: TaskFacts,
    a: AddRow,
    as: { readonly own?: OwnLayers; readonly decided?: true } = {},
  ) =>
    Effect.gen(function* () {
      if (t.ended !== null || t.started !== null || t.input_index === null) return undefined;
      if (t.quiet === 1 && as.decided !== true && !(yield* rounds.decidedBefore(t.id)))
        return undefined;
      const r = sites().rules.recognize(inputUrl(t));
      if (r._tag !== "link") return undefined;
      const c =
        as.own === undefined
          ? (yield* planOf(t, a)).choices
          : resolve(yield* layersOf(t, a, { own: as.own }), parse<Offer>(t.offer), knownOf(t, a))
              .choices;
      if (
        r.names === "both" &&
        (takesItsList(t, c, "both") || c["itemOrList"]?.asked !== undefined)
      )
        return undefined;
      const mine = yield* ownLayerOf(t, a);
      const layers =
        as.own === undefined ? [mine.layer, addLayerOf(a)] : [as.own[mine.at], as.own.add];
      const duplicates = layers.find((l) => l.values?.["duplicates"] !== undefined);
      if (duplicates?.values?.["duplicates"] === "again") return undefined;
      const v = yield* verdictOfLink(r, false, itemOfTaskRow(t), t.add_key);
      return v === undefined || v._tag === "had" || (yield* goesOnWith(t, v)) ? undefined : v.task;
    });
  // Whether `t` goes on with the download whose very link stopped working,
  // which `v` names, rather than making its file a second time.
  const goesOnWith = (
    t: TaskFacts,
    v: { readonly _tag: "continues" | "in_downloads"; readonly task: string },
  ) =>
    v._tag === "continues"
      ? Effect.map(continuedBy(t), (u) => u?.id === v.task)
      : Effect.succeed(false);
  // The task in Downloads that a write would start `t` copying, judged
  // as written (`copiesInDownloads`): `to`, `t` and its add as the write
  // leaves them, its own layers and whether an answer of it decides it;
  // none when `t` copied it already.
  const copyStarted = (
    t: TaskFacts,
    a: AddRow,
    to: {
      readonly t?: TaskFacts;
      readonly a?: AddRow;
      readonly own?: OwnLayers;
      readonly decided?: true;
    },
  ) =>
    Effect.gen(function* () {
      const { own, decided } = to;
      const after = yield* copiesInDownloads(to.t ?? t, to.a ?? a, {
        ...(own === undefined ? {} : { own }),
        ...(decided === undefined ? {} : { decided }),
      });
      if (after === undefined) return undefined;
      return (yield* copiesInDownloads(t, a)) === undefined ? after : undefined;
    });
  // Whether a write of `choices` may change which item a task takes or
  // whether it copies it, so a folder edit judges none of an add's tasks.
  const movesCopy = (choices: Obj | null | undefined) =>
    choices === null ||
    (choices !== undefined && ["itemOrList", "duplicates", "*"].some((k) => k in choices));
  // Download again: the write `p` to `ref` saying to download again, which
  // a write skipped as in Downloads offers so it makes the copy all the
  // same; added without starting when the write adds it so.
  const copyAgain = <P extends { readonly choices?: Obj | null; readonly want?: unknown }>(
    ref: Obj,
    p: P,
  ) => {
    const code = p.want === "paused" ? "download_again_paused" : "download_again";
    return {
      code,
      message: actionMessage(code),
      call: {
        _tag: "edit",
        batch: [{ ref, patch: { ...p, choices: { ...p.choices, duplicates: "again" } } }],
      },
    };
  };
  // A look-up's question answered as Download again: its answer, and its
  // Add without starting, with duplicates `again` beside the choices it
  // writes, under the same slots but duplicates' own, offered on its task
  // (`download_again`, `download_again_paused`) while the verdict calls its
  // item had or in Downloads (`verdictOfLookUp`), as the look-up's add
  // offers its Download again, so Choose first's Download never ends as a
  // duplicate.  None where that write wouldn't make a copy: a live
  // stream's, or one landing on the add while the task's own layer sets
  // duplicates.
  const answerAgain = (t: TaskFacts, a: AddRow, q: Asked | undefined) =>
    Effect.gen(function* () {
      if (q === undefined || q.pending || q.missing !== undefined || q.answer === undefined)
        return [];
      if (t.quiet !== 1 || t.covered !== null || t.ended !== null) return [];
      if (parse<Offer>(t.offer)?.live === "live") return [];
      if ((yield* verdictOfLookUp(t, a)) === undefined) return [];
      if ((yield* landsOnAdd(t, a)) && (yield* ownsDuplicates(t, a))) return [];
      const again = (x: Obj, code: "download_again" | "download_again_paused") => {
        const [first, ...rest] = (x["call"] as { batch: ReadonlyArray<Obj> }).batch;
        const patch = first!["patch"] as Obj;
        return {
          code,
          message: actionMessage(code),
          call: {
            ...(x["call"] as Obj),
            batch: [
              {
                ...first,
                patch: { ...patch, choices: { ...(patch["choices"] as Obj), duplicates: "again" } },
              },
              ...rest,
            ],
          },
          slots: ((x["slots"] ?? []) as ReadonlyArray<Obj>).filter(
            (sl) => (sl["at"] as ReadonlyArray<unknown>).at(-1) !== "duplicates",
          ),
        };
      };
      return [
        again(q.answer, "download_again"),
        ...(q.paused === undefined ? [] : [again(q.paused, "download_again_paused")]),
      ];
    });
  // Whether task `t`'s own layer, under its add's, sets duplicates.
  const ownsDuplicates = (t: TaskRow, a: AddRow) =>
    Effect.map(
      ownLayerOf(t, a),
      (o) => o.at === "task" && o.layer.values?.["duplicates"] !== undefined,
    );
  // A task write's: its choices, profile, a move to its profiles' and
  // defaults' current versions, an answer that decides it or a
  // Retry or Start over of a task that ended, which makes its item again
  // (a Rework only remakes its result's file; a task that hasn't ended
  // counts as in Downloads already), as far as the write applies each
  // (`applies`), a profile, a restart or Use current versions moving its
  // pin forward as the write does.
  const copyStartedBy = (
    t: TaskFacts,
    a: AddRow,
    p: TaskPatch,
    applies: (field: keyof TaskPatch) => boolean,
  ) =>
    Effect.gen(function* () {
      const decides =
        p.pick !== undefined && !keepsWalk(yield* answerWrites(t, a, p.choices), p.pick);
      const profile = p.profile !== undefined && applies("profile");
      const inherit = p.inheritProfile === true && applies("inheritProfile");
      const choices = movesCopy(p.choices) && applies("choices");
      const restarts =
        t.ended !== null &&
        ((p.retry === true && p.rework === undefined && applies("retry")) ||
          (p.startOver === true && applies("startOver")));
      const versions = p.versions !== undefined && applies("versions");
      if (!profile && !inherit && !choices && !decides && !restarts && !versions) return undefined;
      const pin = Math.max(t.pin, yield* settings.currentPin);
      const versioned = versions
        ? { ...t, pin: Math.max(t.pin, (yield* olderOf(t, a, p.versions!.to)).target) }
        : t;
      const again = restarts ? restarted(t, pin) : versioned;
      const moved: TaskFacts = profile
        ? { ...again, profile: p.profile!, profile_own: 1, profile_site: 0, pin }
        : inherit
          ? { ...again, ...(yield* followedOwn(t, a)), pin }
          : again;
      const own =
        p.choices !== undefined && applies("choices")
          ? yield* draftedOwn(t, a, yield* landsOnAdd(t, a), p.choices)
          : undefined;
      return yield* copyStarted(t, a, {
        t: moved,
        ...(own === undefined ? {} : { own }),
        ...(decides ? { decided: true as const } : {}),
      });
    });

  // What look-up task `t` of add `a` repeats, judged as it takes its link
  // (`verdictOfLink`).
  const verdictOfLookUp = (t: TaskFacts, a: AddRow) =>
    Effect.gen(function* () {
      const r = sites().rules.recognize(inputUrl(t));
      if (r._tag !== "link") return undefined;
      const asList = takesItsList(t, (yield* planOf(t, a)).choices, r.names);
      const v = yield* verdictOfLink(r, asList, itemOfTaskRow(t));
      if (v?._tag === "in_downloads") return v;
      const u = yield* continuedBy(t);
      if (u !== undefined) return { _tag: "continues", task: u.id } as const;
      // The very link that stopped working, of a file that changed since.
      return v?._tag === "continues" ? ({ _tag: "in_downloads", task: v.task } as const) : v;
    });

  // How an add takes each of its inputs (`Taking`), by index, which `plan`
  // reports before it: a link Arroxy doesn't download, a known site's that
  // no downloader takes included (`not_taken`), is left out with its
  // reason; one leading to the same download as an earlier kept input
  // repeats it.
  const takings = (
    inputs: ReadonlyArray<{
      readonly _tag?: unknown;
      readonly url?: unknown;
      readonly id?: unknown;
    }>,
  ): ReadonlyArray<Taking> => {
    const seen = new Map<string, number>();
    return inputs.map((input, i): Taking => {
      if (input._tag === "result") return { _tag: "result", id: String(input.id ?? "") };
      if (input._tag !== "link") return { _tag: "file" };
      const r = sites().asInput(String(input.url ?? ""));
      if (r._tag === "ignored") return { _tag: "ignored", code: r.code, params: r.params as Obj };
      if (!r.taken) return { _tag: "ignored", code: "not_taken", link: r };
      const same = downloadKey(r);
      const first = seen.get(same);
      if (first !== undefined) return { _tag: "repeat", of: first, link: r };
      seen.set(same, i);
      return { _tag: "kept", link: r };
    });
  };
  // The tasks of `device`'s open paste (`pasteWhere`), in the paste's
  // order: its adds' by when each was made, then their inputs'.
  const pasteTasks = (device: string) =>
    readFacts(
      `${withFacts} JOIN tasks_adds b ON b.key = t.add_key
      WHERE ${pasteWhere} ORDER BY b.added, b.key, t.input_index`,
      [device],
    );
  // One task of each add of `device`'s open paste of `profile`: the adds
  // the bar's links and options stand for when a client plans them as a
  // draft, which carries no pin and drops the keys already handed over, so
  // the adds are found by the paste, not by what they read.  The hand-over
  // itself skips any layer that doesn't store the value it hands over.
  const pasteAddsOf = (device: string, profile: string | null) =>
    Effect.gen(function* () {
      const seen = new Set<string>();
      const out: Array<string> = [];
      for (const t of yield* pasteTasks(device)) {
        if (seen.has(t.add_key)) continue;
        seen.add(t.add_key);
        if ((yield* addRow(t.add_key))?.profile !== profile) continue;
        out.push(t.id);
      }
      return out;
    });
  // Each input's plan, with what a new add of it would repeat; `light`
  // leaves out what else the library and the queue hold for its item, which
  // reads the database per link.
  const inputPlans = (inputs: ReadonlyArray<Obj>, light = false) =>
    Effect.gen(function* () {
      const out: Array<Obj & { readonly taken: boolean; readonly libraryType?: string }> = [];
      const taken = takings(inputs);
      const verdicts = yield* verdictsOf(
        taken.flatMap((t) => ("link" in t && t.link?.item !== undefined ? [t.link.item] : [])),
      );
      for (const [i, t] of taken.entries()) {
        const input = inputs[i]!;
        const ignored =
          t._tag === "ignored" ? { ignored: coded(ignoredCodes, t.code, t.params) } : {};
        if (t._tag === "result") {
          // An action takes any result Library holds, whatever its file.
          const rec = yield* library.resultRecord(t.id);
          out.push(
            rec === undefined
              ? { input, taken: false, actions: [] }
              : { input, site: rec.item.site, taken: true, names: "item", actions: [] },
          );
          continue;
        }
        const r = t._tag === "file" ? undefined : t.link;
        if (r === undefined) {
          out.push({ input, taken: false, ...ignored, actions: [] });
          continue;
        }
        out.push({
          input,
          cleaned: r.cleaned,
          site: r.site,
          taken: r.taken,
          names: r.guessed === true ? "unsaid" : r.names,
          ...(r.list === undefined ? {} : { list: r.list }),
          ...ignored,
          ...(r.item === undefined || light
            ? {}
            : { item: yield* itemOf(r.item, verdicts.tasks(r.item)) }),
          ...(r.item === undefined || verdicts.verdict(r.item) === undefined
            ? {}
            : { verdict: verdicts.verdict(r.item) }),
          ...(t._tag === "repeat" ? { repeatOf: t.of } : {}),
          ...(r.unclaimed === true ? { unclaimed: true } : {}),
          ...(r.libraryType === undefined ? {} : { libraryType: r.libraryType }),
        });
      }
      return out;
    });

  // A link's adds (codes.ts, `download`…), each an add of that link alone
  // as the draft describes it, its choices under the add's own; the plan
  // passes a draft that names its profile and pin. None for a link no
  // downloader takes.
  const downloadsOf = (ip: Obj, draft: Obj) => {
    if (ip["taken"] !== true) return [];
    // Each is its own add, under a key of its own.
    const {
      inputs: _,
      key: __,
      choices,
      ...rest
    } = draft as {
      inputs?: unknown;
      key?: unknown;
      choices?: Obj;
    };
    const one = (code: string, own: Obj, params?: Obj, again?: true) => {
      const { want, ...mine } = own as { want?: string };
      const all = { ...choices, ...mine };
      return {
        code,
        ...(params === undefined ? {} : { params }),
        message: english(actionEntry(code), params),
        call: {
          _tag: "add",
          ...rest,
          inputs: [ip["input"]],
          ...(Object.keys(all).length === 0 ? {} : { choices: all }),
          ...(want === undefined ? {} : { want }),
          ...(again === undefined ? {} : { again }),
        },
      };
    };
    const kind = (ip["list"] as { kind?: string } | undefined)?.kind ?? "playlist";
    // Download again: an add with `again` of the item the link's verdict
    // judged, a link naming both taken as that item, offered wherever the
    // verdict says the add would repeat it, as a look-up's is, so a client
    // offers it before any look-up and never a Download that ends as a
    // duplicate.  None for a link that doesn't say whether it is an item,
    // whose add takes whatever it turns out to be.
    const item = ip["names"] === "both" ? { itemOrList: "item" } : {};
    const agains =
      ip["verdict"] === undefined || (ip["names"] !== "item" && ip["names"] !== "both")
        ? []
        : [
            one("download_again", item, undefined, true),
            one("download_again_paused", { ...item, want: "paused" }, undefined, true),
          ];
    return [
      ...(ip["names"] === "both"
        ? [
            one("download_item", { itemOrList: "item" }),
            one("download_list", { itemOrList: "list" }, { kind }),
          ]
        : [one("download", {})]),
      ...agains,
      one("download_ask", { "*": "ask" }),
      one("download_paused", { want: "paused" }),
    ];
  };

  // A paste's Look up of `ips`' links, a file on disk left out, since an
  // add doesn't take one yet, under the profile, pin and choices planned.
  // Its add names the draft's profile only when the draft does, so each
  // link gets its own ("Which profile a link gets").
  // Whether a draft has anything to look up: a link it takes, the only
  // input Look up keeps, so an action's draft (a result) offers none.
  const looksUp = (ips: ReadonlyArray<Obj & { readonly taken: boolean }>) =>
    ips.some((ip) => ip.taken && (ip["input"] as Obj)["_tag"] === "link");
  const lookUpOf = (
    ips: ReadonlyArray<Obj>,
    profile: string | undefined,
    pin: number,
    choices: Obj,
  ) => ({
    code: "look_up",
    message: actionMessage("look_up"),
    call: {
      _tag: "add",
      ...(profile === undefined ? {} : { profile }),
      pin,
      inputs: ips.filter((ip) => (ip["input"] as Obj)["_tag"] === "link").map((ip) => ip["input"]),
      ...(Object.keys(choices).length === 0 ? {} : { choices }),
      facts: { lookUp: true },
    },
  });
  const preview = (of: PreviewOf, session: Session, sample?: string) =>
    Effect.gen(function* () {
      const at = yield* now;
      const current = yield* settings.currentPin;
      const language = (yield* settings.languageOf(session.device)) ?? env.locale;
      const planned: Array<Obj> = [];

      if (of._tag === "links" || of._tag === "add") {
        const draft: Obj = of._tag === "add" ? of.draft : {};
        const inputs = of._tag === "links" ? of.inputs : (draft["inputs"] as ReadonlyArray<Obj>);
        const named = draft["profile"] as string | undefined;
        const profile = named ?? (yield* settings.activeProfile(session.device));
        const pin = typeof draft["pin"] === "number" ? Math.min(draft["pin"], current) : current;
        // A light plan: each link as `recognize` and the skip rules see it,
        // and the Look up, with no plan per link (contract `PlanPayload`).
        if (of.light === true) {
          const ips = yield* inputPlans(inputs, true);
          const { "*": _asks, ...kept } = nonEmpty(draft["choices"] as Obj | undefined) ?? {};
          const offered = looksUp(ips);
          return {
            planned,
            inputs: ips.map(({ libraryType: _t, ...ip }) => ({ ...ip, actions: [] })),
            ...(offered ? { actions: [lookUpOf(ips, named, pin, kept)] } : {}),
          };
        }
        const add = nonEmpty(draft["choices"] as Obj | undefined);
        // Each profile's layers, what an action sent later reads (codes.ts,
        // `download`, and the profile offers' change lists), and its offers.
        const under = new Map<
          string,
          { readonly layers: Layers; readonly pinned: Obj; readonly acts: ReadonlyArray<Obj> }
        >();
        const underOf = (q: string) =>
          Effect.gen(function* () {
            const known = under.get(q);
            if (known !== undefined) return known;
            const s = yield* settings.layers(q, pin);
            const pinned: Obj = { ...draft, profile: q, pin };
            const u = {
              layers: {
                ...(s.profile === undefined ? {} : { profile: s.profile }),
                ...(s.defaults === undefined ? {} : { defaults: s.defaults }),
                types: s.types,
                ...(add === undefined ? {} : { add }),
              } as Layers,
              pinned,
              acts:
                of._tag === "add"
                  ? yield* profileOffers(
                      { add: { _tag: "add", ...pinned } },
                      yield* rowsOf({ add: pinned }, session),
                    )
                  : [],
            };
            under.set(q, u);
            return u;
          });
        // The draft's choices the Look up's add keeps: a look-up always starts by
        // asking, so a draft's own `"*"` (an answer's `accepted`) is left out.
        const { "*": _asks, ...bar } = add ?? {};
        const ips = yield* inputPlans(inputs);
        // Each link's profile, as its add would resolve it.
        const resolved = yield* profilesFor(
          named,
          ips.map((ip) => ip["site"] as string | undefined),
          session.device,
          inputs.length === 1,
        );
        for (const [j, ip] of ips.entries()) {
          const { libraryType, ...seen } = ip as typeof ip & { libraryType?: string };
          const mine = resolved.each[j]!;
          const { layers, pinned, acts } = yield* underOf(mine.profile);
          const input: Obj = { ...seen, actions: downloadsOf(seen, pinned) };
          const known: Known = {
            homes: env.homes,
            home: env.home,
            language,
            sponsorBlock: sites().rules.sponsorBlockCovers(String(input["site"] ?? "")),
            ...(libraryType === undefined ? {} : { siteType: libraryType }),
          };
          // An action says what it would make of its result, as `add` sorts it,
          // planned over the result's own record beside its file, as its task
          // is: no lookup to wait on.
          const acting = input["input"] as { _tag?: string; id?: string } | undefined;
          const sorted =
            acting?._tag === "result"
              ? yield* actionOutcome(mine.profile, pin, bar, language, String(acting.id))
              : undefined;
          // A remake in place runs the plan of the file's own record and the
          // add alone, a copy the one of the layers.
          const acted =
            sorted === undefined
              ? undefined
              : sorted.outcome === "in_place"
                ? sorted.remade
                : sorted.plan;
          const p =
            acted === undefined
              ? sampled(layers, known, sample)
              : { type: acted.libraryType.value, plan: acted };
          const one = yield* plannedOf({
            input,
            offer: "sample",
            sample: p.type,
            profile: mine.profile,
            profileFrom: mine.from,
            pin,
            plan: p.plan,
            ...(of._tag === "add" ? { checked: of.checked } : {}),
            needsProbe: input.taken === true && sorted === undefined,
            actions: acts,
            at,
            unknownNames: sorted === undefined,
          });
          planned.push(
            acting?._tag !== "result"
              ? one
              : {
                  ...one,
                  // What the file holds is known, unlike what a sample's site
                  // would serve: what the action leaves out is said.
                  notices: (sorted?.lacks ?? []).map((n) => noticeOf(n.code, n.params, at)),
                  outcome:
                    sorted?.outcome === "copy" ||
                    sorted?.outcome === "in_place" ||
                    sorted?.outcome === "not_built"
                      ? sorted.outcome
                      : "nothing",
                  ...(sorted?.outcome === "not_built" ? { notBuilt: sorted.what } : {}),
                  also: sorted !== undefined && "also" in sorted ? sorted.also : [],
                },
          );
        }
        // A draft with no link yet, such as the paste bar's choices before a
        // paste, still plans: one task of the sample, which says what the
        // choices resolve to and carries the save offers, so they can be kept
        // before any link is given.
        if (of._tag === "add" && inputs.length === 0) {
          const { layers, acts } = yield* underOf(profile);
          const p = sampled(layers, { homes: env.homes, home: env.home, language }, sample);
          planned.push(
            yield* plannedOf({
              offer: "sample",
              sample: p.type,
              profile,
              profileFrom: named === undefined ? "yours" : "download",
              pin,
              plan: p.plan,
              checked: of.checked,
              needsProbe: false,
              actions: acts,
              at,
              unknownNames: true,
            }),
          );
        }
        // A paste's Look up (ARCHITECTURE.md, Adds and subscriptions, "A
        // paste is one look-up add"), its item one action away where a link
        // names both (`acceptActions`).  A file on disk stays out, since an
        // add doesn't take one yet.  Planned from a draft, it starts with the
        // draft's profile, pin and choices, and a draft's item or list isn't
        // asked.
        return looksUp(ips) ? { planned, actions: [lookUpOf(ips, named, pin, bar)] } : { planned };
      }

      for (const item of of.items) {
        const ref = item.ref;
        const choices = item.patch["choices"] as Obj | null | undefined;
        if (ref["_tag"] === "task" || ref["_tag"] === "add") {
          const one = ref["_tag"] === "task" ? yield* taskRow(String(ref["id"])) : undefined;
          const ts =
            ref["_tag"] === "task"
              ? one === undefined
                ? []
                : [one]
              : yield* tasksOfAdd(String(ref["key"]));
          for (const t of ts) {
            const a = yield* addRow(t.add_key);
            if (a === undefined) continue;
            const onAdd = ref["_tag"] === "add" || (yield* landsOnAdd(t, a));
            // A draft on several links' add takes no choice of one download's
            // own, which the edit refuses.
            const own1 = onAdd && !oneInput(a) ? ofOneLink(choices) : undefined;
            const own = yield* draftedOwn(
              t,
              a,
              onAdd,
              own1 === undefined
                ? choices
                : Object.fromEntries(Object.entries(choices ?? {}).filter(([k]) => k !== own1.key)),
            );
            // As the add's write switches it (`writeAddU`): a named profile
            // also takes back the one a link's site gave its task.
            const switched =
              ref["_tag"] === "add" &&
              item.patch["profile"] != null &&
              (item.patch["profile"] !== a.profile ||
                a.profile_named !== 1 ||
                t.profile_site === 1);
            // A task's own profile write, or its going back to following,
            // read as the write leaves the task.
            const ownWrite =
              ref["_tag"] !== "task" || onAdd
                ? undefined
                : item.patch["profile"] !== undefined
                  ? { profile: item.patch["profile"] as string, profile_own: 1 }
                  : item.patch["inheritProfile"] === true && followChanges(t)
                    ? yield* followedOwn(t, a)
                    : undefined;
            const read = ownWrite === undefined ? t : { ...t, ...ownWrite };
            // A task with a profile of its own keeps it whatever its add's,
            // and one that follows its list's does too.
            // What the switch takes back: a profile its link's site gave
            // this task, or the list task it follows.
            const sited =
              switched && (read.profile_own === 1 ? t.profile_site === 1 : read.follow?.site === 1);
            const profile =
              (read.profile_own === 1 || read.follow !== undefined) && !sited
                ? profileOf(read, a)
                : switched
                  ? (item.patch["profile"] as string)
                  : a.profile;
            const to = (item.patch["versions"] as { to?: number } | undefined)?.to;
            const pin =
              switched || ownWrite !== undefined
                ? Math.max(t.pin, current)
                : to === undefined
                  ? t.pin
                  : Math.max(t.pin, Math.min(to, current));
            const layers = yield* layersOf(read, a, { pin, profile, own });
            // Its names read what the task's own plan reads (`planOf`).
            const origin = yield* originLists(t.id);
            const src = sourceOf(t);
            const known = {
              ...knownOf(t, a),
              ...(origin.length === 0 ? {} : { origin }),
              ...(src === undefined ? {} : { beside: { stem: src.stem }, sponsorBlock: false }),
            };
            // A list task's draft is judged as its question's plan is: over
            // its library type's sample, which its entries' tasks resemble,
            // not the list's own offer.
            const offer = isListTask(t) ? undefined : parse<Offer>(t.offer);
            const p =
              offer === undefined
                ? withWalk(
                    sampled(layers, known, isListTask(t) ? (t.library_type ?? sample) : sample),
                    isListTask(t) ? parse<Offer>(t.offer) : undefined,
                    layers,
                    known,
                  )
                : { plan: resolve(layers, offer, known), offer, type: undefined };
            const ctx = yield* ctxOf(t);
            const state = stateOf(t);
            const drafted: Drafted =
              ref["_tag"] === "task" ? yield* draftAnswer(t, item.patch) : { actions: [] };
            // A done task's change that rework would remake nothing of is shown
            // fixed as delivered, as the edit will report it, not as a remake.
            const remakes =
              ref["_tag"] === "task" &&
              state === "done" &&
              ctx.owns !== false &&
              choices !== undefined &&
              choices !== null &&
              Object.keys(choices).some(reworked)
                ? yield* reworkCheck({ choices, rework: ["media"] }, t, a, "done")
                : undefined;
            const none = remakes?.verdict === "rework_refused" && remakes.why === "nothing";
            planned.push(
              yield* plannedOf({
                task: t.id,
                offer: offer === undefined ? "sample" : "task",
                ...(p.type === undefined ? {} : { sample: p.type }),
                profile,
                pin,
                plan: p.plan,
                editable: (k) =>
                  none && reworked(k) && k in (choices ?? {})
                    ? ({ code: "fixed", params: { why: "delivered" } } satisfies Editable)
                    : editabilityOf(state, k, ctx),
                step: taskStep(t),
                ...(ref["_tag"] === "task"
                  ? { own: ownOf(onAdd ? own.add : own.task!, { profile, pin }, p.plan) }
                  : {}),
                checked: item.checked,
                needsProbe: offer === undefined && !isListTask(t),
                ...(yield* Effect.map(signInNeed(t, parse<Offer>(t.offer)), (site) =>
                  site === undefined ? {} : { signIn: site },
                )),
                unknownNames: offer === undefined,
                work:
                  (isListTask(t) ? undefined : yield* workPathOfFacts(t)) ??
                  workPathOf(p.plan.folder.value, t.id),
                actions: [...(yield* taskOffers(t, choices)), ...drafted.actions],
                ...(drafted.screened === undefined ? {} : { screened: drafted.screened }),
                at,
              }),
            );
          }
          continue;
        }
        // A profile's, or the user's defaults' (global or a type's), draft
        // over the sample of the type it gives or names.
        const typed =
          ref["_tag"] === "defaults" ? (ref["libraryType"] as string | undefined) : undefined;
        const key = ref["_tag"] === "profile" ? (ref["key"] as string | undefined) : undefined;
        const patch = choices === undefined ? {} : choices;
        const s = yield* settings.layers(
          key ?? null,
          current,
          ref["_tag"] === "profile"
            ? { layer: "profile", patch }
            : typed === undefined
              ? { layer: "defaults", patch }
              : { layer: "type_defaults", libraryType: typed, patch },
        );
        const layers: Layers = {
          ...(s.profile === undefined ? {} : { profile: s.profile }),
          ...(s.defaults === undefined ? {} : { defaults: s.defaults }),
          types: s.types,
        };
        const p = sampled(
          layers,
          {
            homes: env.homes,
            home: env.home,
            language,
            ...(typed === undefined ? {} : { picked: typed }),
          },
          typed ?? sample,
        );
        const inherit = Object.fromEntries(
          (s.invalid ?? []).map((k) => [
            k,
            { value: "inherit", ...said("inherit_needs_built_in_value") },
          ]),
        );
        planned.push(
          yield* plannedOf({
            offer: "sample",
            sample: p.type,
            ...(key === undefined ? {} : { profile: key }),
            pin: current,
            plan: p.plan,
            checked: { ...item.checked, invalid: { ...item.checked.invalid, ...inherit } },
            needsProbe: false,
            at,
          }),
        );
      }
      return { planned };
    });

  // ---- A profile action's review: the indexes of the rows a caller
  // reviewed and kept (not in `omit`) whose before (with `before`) or
  // after differs now, or that are no longer rows.  Only those make the
  // write stale: another row changing, or a lifecycle write, never does.
  // Back's before is the profile at its readers' pins, which a Retry or a
  // reader ending moves, so Back compares only the after it unsets.
  type Review = NonNullable<BackPatch["review"]>;
  const staleRows = (
    rows: ReadonlyArray<ChangeRow>,
    review: Review | undefined,
    omit: ReadonlySet<string>,
    before = true,
  ) =>
    (review ?? []).flatMap((v, i) => {
      if (omit.has(v.choice)) return [];
      const x = rows.find((y) => y.choice === v.choice);
      return x === undefined ||
        !same(x.after, v.after) ||
        (before && !same(x.before.value, v.before))
        ? [i]
        : [];
    });
  // A write's skip of the item, as the front reports it.
  interface ItemSkip {
    readonly code: "not_found" | "changed_since";
    readonly path: Path;
    readonly about: Obj; // what the write read from: the task or profile copied
  }

  // ---- Back to ‹profile›: `Rows.back`, the rows whose source is
  // the layer the record's own edits write, none left out, as it undoes them
  // all.  `backPatch`: the choices patch it writes, unsetting each row's
  // source key whose rows are all kept (reviewed, when a review came, and
  // not in `omit`), so a hand-picked format goes only with every
  // attribute it gives; `stale` when a kept reviewed row changed since.
  // Written as any edit of those choices, its report says which tasks
  // can't take it now.
  const backRows = (r: Rows, layer: "add" | "task") =>
    r.back.filter((x) => x.layer === layer).map(({ leftOut: _l, ...x }): ChangeRow => x);
  const backPatch = (rows: ReadonlyArray<ChangeRow>, back: BackPatch) => {
    const omit = new Set(back.omit ?? []);
    if (staleRows(rows, back.review, omit, false).length > 0) return "stale" as const;
    const kept = (x: ChangeRow) =>
      !omit.has(x.choice) &&
      (back.review === undefined || back.review.some((v) => v.choice === x.choice));
    const keys = new Set(rows.map((x) => x.from));
    return Object.fromEntries(
      [...keys].filter((k) => rows.filter((x) => x.from === k).every(kept)).map((k) => [k, null]),
    );
  };
  // Back's rows on a layer its readers read at several pins: a row counts
  // when it differs at any of them, and shows the profile at the newest
  // pin it differs at; undefined when a pin's rows are.
  const backAcross = (
    pins: Iterable<number>,
    layer: "add" | "task",
    rowsAt: (pin: number) => Effect.Effect<Rows | undefined, unknown>,
  ) =>
    Effect.gen(function* () {
      const rows = new Map<string, ChangeRow>();
      let profile: string | undefined;
      for (const pin of [...new Set(pins)].sort((x, y) => y - x)) {
        const r = yield* rowsAt(pin);
        if (r === undefined) return undefined;
        profile ??= r.profile;
        for (const x of backRows(r, layer)) if (!rows.has(x.choice)) rows.set(x.choice, x);
      }
      return profile === undefined ? undefined : { profile, rows: [...rows.values()] };
    });
  // An add's own layer, shared by its inputs' tasks: a row counts when it
  // differs from the profile and the defaults as they are now and at the
  // pin of any of its unended tasks; undefined for an add of one
  // input, whose task offers it.
  const addBackRows = (a: AddRow, ts: ReadonlyArray<TaskFacts>) =>
    Effect.gen(function* () {
      if (oneInput(a)) return undefined;
      const pins = ts.filter((t) => t.ended === null).map((t) => t.pin);
      return yield* backAcross(
        pins.length === 0 ? [yield* settings.currentPin] : pins,
        "add",
        (pin) => {
          // The add's layer as its tasks at that pin read it.
          const choices = ownAs(
            { profile: a.profile, pin },
            { add: addLayerRead(a), list: [] },
          ).add;
          return rowsOf({
            add: { profile: a.profile, pin, ...(choices === undefined ? {} : { choices }) },
          });
        },
      );
    });
  // A task's Back rows (`r`, its rows at its pin) on its own layer, or its
  // add's when its edits land there: a list's task shares that layer with
  // the tasks under it, which a Retry may have moved to newer pins, so
  // their pins count too.
  const taskBackRows = (t: TaskFacts, a: AddRow, layer: "add" | "task", r: Rows) =>
    Effect.gen(function* () {
      if (!isListTask(t)) return backRows(r, layer);
      const pins = yield* lists.readerPins(t.id);
      const across = yield* backAcross([t.pin, ...pins], layer, (pin) =>
        pin === t.pin ? Effect.succeed(r) : rowsOf({ task: t.id, pin }),
      );
      return across?.rows ?? backRows(r, layer);
    });
  // Whether an unended task of `ts` can still take one of the rows' keys.
  const anyCanTake = (ts: ReadonlyArray<TaskFacts>, rows: ReadonlyArray<ChangeRow>) =>
    Effect.gen(function* () {
      for (const t of ts) {
        if (t.ended !== null) continue;
        // Alone: the tasks under a list's task are among `ts`, or asked
        // by the caller (`readersOn`).
        const ctx = yield* ctxOf(t, { alone: true });
        if (rows.some((x) => notMadeOf(stateOf(t), [x.from], ctx).length === 0)) return true;
      }
      return false;
    });
  // The Back action on `ref`, when it has rows.
  const backOffer = (ref: Obj, profile: string, rows: ReadonlyArray<ChangeRow>) =>
    Effect.gen(function* () {
      if (rows.length === 0) return [];
      const head = yield* profileNamed("back_to_profile", profile);
      return [
        {
          ...head,
          changes: rows.map((x) => ({ choice: x.choice, before: x.before, after: x.after })),
          call: {
            _tag: "edit",
            batch: [
              {
                ref,
                patch: { back: {} },
                review: rows.map((x) => ({
                  choice: x.choice,
                  ...(x.before.value === undefined ? {} : { before: x.before.value }),
                  after: x.after,
                })),
              },
            ],
          },
          slots: [{ at: ["batch", 0, "patch", "back", "omit"], need: "omit" }],
        },
      ];
    });

  // ---- Save as new and Update (`copyOf`, the contract's `CopyOf`): the
  // layer a profile gets from a download, built from the same rows its
  // offer showed, which Settings only writes.  `omit` leaves rows
  // out; absent, the rows the offer leaves out (the folder and
  // duplicates).  With `review`, it writes exactly the reviewed rows, and
  // is skipped `changed_since`, one skip per reviewed row that changed
  // since; without, every row.  Save as new (`creating`): the profile's
  // own values as the download used it, under the rows; Update: the rows,
  // which Settings writes onto the profile's current version.  A choice
  // this core doesn't act on is never saved.  Skipped `not_found` when the
  // task is gone.
  // `target`: Save as new, Update of a profile, or Make this your default:
  // the rows of `Rows.defaults`, each handed over except where
  // `stays` says another layer reads another value.  An Update or Make this
  // your default from a task also returns `saved`, the hand-over that
  // Settings completes with the version it made (`mark`) and that its Undo
  // undoes (`undo`).
  const copyOf = (copy: Obj, target: CopyTarget, session: Session, review?: Review) =>
    Effect.gen(function* () {
      const task = copy["task"] as string | undefined;
      const add = copy["add"] as Obj | undefined;
      const r = yield* rowsOf(
        task !== undefined
          ? { task, ...(copy["draft"] === undefined ? {} : { draft: copy["draft"] as Obj }) }
          : { add: add ?? {} },
        session,
      );
      if (r === undefined)
        return {
          _tag: "skipped" as const,
          skips: [
            {
              code: "not_found",
              path: ["patch", "copyOf", "task"],
              about: { _tag: "task", id: task },
            },
          ] satisfies ReadonlyArray<ItemSkip>,
        };
      const creating = target.to === "new";
      const all: ReadonlyArray<DefaultsRow> =
        target.to === "defaults" ? r.defaults : creating ? r.fresh : r.stale;
      const omit = new Set(
        (copy["omit"] as ReadonlyArray<string> | undefined) ??
          all.filter((x) => x.leftOut === true).map((x) => x.choice),
      );
      const rows = all.filter((x) => !omit.has(x.choice));
      // What the rows were read from: the task, or what the draft add reads.
      const about =
        task !== undefined ? { _tag: "task", id: task } : { _tag: "profile", key: r.profile };
      const stale = staleRows(rows, review, omit);
      if (stale.length > 0)
        return {
          _tag: "skipped" as const,
          skips: stale.map((i): ItemSkip => ({
            code: "changed_since",
            path: ["review", i],
            about,
          })),
        };
      const saving = rows.filter(
        (x) =>
          isBuilt(x.choice) && (review === undefined || review.some((v) => v.choice === x.choice)),
      );
      const written = Object.fromEntries(saving.map((x) => [x.choice, x.after]));
      // A choice another row came from stays the download's own when that row
      // is left out, such as the languages that turned its subtitles on.
      const halved = new Set(all.filter((x) => !saving.includes(x)).map((x) => x.from));
      // The profile's own values, less those the download turned off.
      const off = turnedOff(r.pinned);
      const own =
        creating && r.pinned.profile !== undefined
          ? Object.fromEntries(
              Object.entries(strip({ profile: r.pinned.profile }, undefined)).filter(
                ([k]) => !off.has(k),
              ),
            )
          : {};
      // The tasks whose own layers hand the rows over: the task's, or, for a
      // draft planned over the device's open paste, one of each of its adds'.
      const handers: ReadonlyArray<string> =
        task !== undefined
          ? [task]
          : target.to !== "defaults" || add === undefined
            ? []
            : yield* pasteAddsOf(session.device, r.profile);
      return {
        _tag: "layer" as const,
        layer: Object.fromEntries(
          Object.entries({ ...own, ...written }).filter(([k]) => isBuilt(k)),
        ),
        ...(target.to === "new" || (task === undefined && handers.length === 0)
          ? {}
          : {
              saved: yield* handOverAll(
                handers,
                // The library type is the download's own always: it decides
                // which library type's defaults every other choice reads.
                saving.filter(
                  (x) =>
                    x.stays === undefined && x.choice !== "libraryType" && !halved.has(x.choice),
                ),
                target.to === "defaults"
                  ? { layer: "defaults", profile: r.profile }
                  : { layer: `profile:${target.key}` },
              ),
            }),
      };
    });

  // What Update and Make this your default tell Settings of the rows they
  // write from a task: each choice handed over whole, whose
  // value the layer it lives on holds as stored (not a question's draft,
  // which its answer writes later, nor an attribute of a hand-picked format,
  // which stays the download's own), is marked there as handed to `to` with
  // the version Settings made; its Undo restates each on that layer, a write
  // that drops its marker, skipped once its value or its marker changed
  // since.
  const handOver = (task: string, rows: ReadonlyArray<ChangeRow>, hand: Omit<Hand, "version">) =>
    Effect.gen(function* () {
      const t = yield* taskRow(task);
      const a = t === undefined ? undefined : yield* addRow(t.add_key);
      const by = new Map<string, { to: LayerAt; values: Record<string, unknown> }>();
      if (t !== undefined && a !== undefined)
        for (const x of rows) {
          if (x.from !== x.choice) continue;
          const to: LayerAt = x.layer === "add" ? { add: a.key } : { task: x.listTask ?? t.id };
          const stored =
            "add" in to ? parse<Obj>(a.choices) : (yield* storedLayerOf(to.task)).values;
          if (!same(stored?.[x.choice], x.after)) continue;
          const id = "add" in to ? `a:${to.add}` : `t:${to.task}`;
          const g = by.get(id) ?? { to, values: {} };
          g.values[x.choice] = x.after;
          by.set(id, g);
        }
      const groups = [...by.values()];
      return {
        // The markers change what the records say is handed over, though no
        // revision moves, so a watch gets the add and the task again.
        mark: (version: number) =>
          Effect.gen(function* () {
            yield* Effect.forEach(
              groups,
              (g) => markLayer(g.to, Object.keys(g.values), { ...hand, version }),
              { discard: true },
            );
            if (groups.length === 0 || t === undefined) return;
            yield* hub.publish({ type: "add", key: t.add_key });
            yield* publishTasks(groups.map((g) => ("add" in g.to ? t.id : g.to.task)));
          }),
        undo: (version: number) =>
          groups.flatMap((g) =>
            Object.entries(g.values).map(([choice, v]) => ({
              ref: "add" in g.to ? { _tag: "add", key: g.to.add } : { _tag: "task", id: g.to.task },
              patch: { choices: { [choice]: v } },
              review: [{ choice, before: v, after: v, saved: { layer: hand.layer, version } }],
            })),
          ),
      };
    });
  // `handOver` over several tasks, as one: each add's rows marked once.
  const handOverAll = (
    tasks: ReadonlyArray<string>,
    rows: ReadonlyArray<ChangeRow>,
    hand: Omit<Hand, "version">,
  ) =>
    Effect.gen(function* () {
      const each = yield* Effect.forEach(tasks, (t) => handOver(t, rows, hand));
      return {
        mark: (version: number) => Effect.forEach(each, (e) => e.mark(version), { discard: true }),
        undo: (version: number) => each.flatMap((e) => e.undo(version)),
      };
    });
  // Marks `keys` on a layer as handed over.
  const markLayer = (at: LayerAt, keys: ReadonlyArray<string>, hand: Hand) =>
    Effect.gen(function* () {
      const was =
        "add" in at
          ? savedOf((yield* addRow(at.add))?.saved)
          : (yield* storedLayerOf(at.task)).saved;
      const marks = JSON.stringify({
        ...was,
        ...Object.fromEntries(keys.map((k) => [k, hand])),
      });
      if ("add" in at) yield* sql`UPDATE tasks_adds SET saved = ${marks} WHERE key = ${at.add}`;
      else if ((yield* lists.layerOf(at.task)).home) yield* lists.setSaved(at.task, marks);
      else yield* sql`UPDATE tasks_tasks SET saved = ${marks} WHERE id = ${at.task}`;
    });

  // A task's older-versions state, worked out again for every unended task
  // after a profile or defaults write; a flip publishes its record again,
  // with no revision change.
  // What `wait` on a ref waits for: the task, the add's tasks or the set's,
  // and every task whose origin leads to them, worked out afresh each time.
  type WaitRef =
    | { readonly _tag: "task"; readonly id: string }
    | { readonly _tag: "add"; readonly key: string }
    | { readonly _tag: "task"; readonly where: TaskWhere };
  const inSet = (id: string, w: TaskWhere) => {
    const one = { ...w, ids: w.ids === undefined || w.ids.includes(id) ? [id] : [] };
    return w.finishedRow === true
      ? Effect.map(finishedRows(one), (rows) => rows.length > 0)
      : Effect.map(select(one), ({ rows }) => rows.length > 0);
  };
  const waitIds = (ref: WaitRef) =>
    Effect.gen(function* () {
      const own =
        "where" in ref
          ? (yield* select(ref.where)).rows.map((r) => r.t.id)
          : ref._tag === "task"
            ? [ref.id]
            : (yield* idsOfAdd(ref.key)).map((x) => x.id);
      return yield* lists.under(own);
    });

  // A paste waiting quietly for its Download follows its links' sites'
  // profiles and its device's own, as it follows new versions
  // (`recheckVersions`), so what its rows show is what its Download
  // starts: each link gets what an add made now would give it ("Which
  // profile a link gets").  A profile its add named stays, as does one a
  // person gave a task of its own, and an add any of whose tasks is no
  // longer quiet is left as it is.
  const followProfiles = Effect.gen(function* () {
    const keys = new Set((yield* select({ quietLookUp: true })).rows.map(({ t }) => t.add_key));
    for (const key of keys) {
      const seen = yield* tasksOfAdd(key);
      yield* lockingAll(
        seen.map((t) => t.id),
        Effect.gen(function* () {
          const a = yield* addRow(key);
          const ts = yield* tasksOfAdd(key);
          if (a === undefined || a.profile_named === 1) return;
          if (ts.length === 0 || ts.some((t) => t.quiet !== 1)) return;
          const tops = ts.filter((t) => t.input_index !== null);
          const one = oneInput(a);
          const r = yield* profilesFor(
            undefined,
            tops.map((t) => siteOfInput(parse<Obj>(t.input))),
            a.device ?? undefined,
            one,
          );
          const current = yield* settings.currentPin;
          const moved = new Set<string>();
          // The add's record changes with where its profile came from
          // alone, so its watchers hear it whatever moved below.
          const added = r.add !== a.profile || r.from !== a.profile_from;
          if (added) {
            yield* sql`UPDATE tasks_adds SET profile = ${r.add}, profile_from = ${r.from},
              revision = revision + 1 WHERE key = ${key}`;
            if (r.add !== a.profile) for (const t of ts) moved.add(t.id);
          }
          for (const [j, t] of tops.entries()) {
            if (t.profile_own === 1 && t.profile_site === 0) continue;
            const e = r.each[j]!;
            const own = e.own ? e.profile : null;
            const had = t.profile_site === 1 ? t.profile : null;
            if (own === had) continue;
            yield* sql`UPDATE tasks_tasks SET profile = ${own}, profile_own = ${own === null ? 0 : 1},
              profile_site = ${own === null ? 0 : 1} WHERE id = ${t.id}`;
            moved.add(t.id);
          }
          if (!added && moved.size === 0) return;
          for (const id of moved) {
            yield* sql`UPDATE tasks_tasks SET pin = max(pin, ${current}), revision = revision + 1
              WHERE id = ${id}`;
            yield* reofferU(id);
          }
          yield* hub.publish({ type: "add", key });
        }),
      );
    }
  });
  const recheckVersions = Effect.gen(function* () {
    yield* followProfiles;
    // A paste's task waiting quietly for its Download (`quietWhere`)
    // follows the current versions of its profile and the user's defaults,
    // so what its row shows is what its Download starts, which then pins
    // it: the quiet wait ends there, and nothing moves it on after.
    // Moved under the task's lock, read afresh, and offered again as Use
    // current versions' write offers it, so a list's page is judged anew.
    const to = yield* settings.currentPin;
    for (const { t: seen } of (yield* select({ quietLookUp: true })).rows)
      yield* locked(seen.id)(
        Effect.gen(function* () {
          const t = yield* taskRow(seen.id);
          const a = t === undefined ? undefined : yield* addRow(t.add_key);
          if (t === undefined || a === undefined || !t.quiet) return;
          if ((yield* moveToCurrent(t, a, to, false)) !== undefined) yield* reofferU(t.id);
        }),
      );
    const { rows } = yield* select({ state: ["queued", "active"] });
    for (const r of yield* withOlder(rows)) {
      const is = r.f.older === true;
      if ((olderKnown.get(r.t.id) ?? false) === is) continue;
      olderKnown.set(r.t.id, is);
      yield* hub.publish({ type: "task", key: r.t.id });
    }
  });

  const service = {
    offer,
    waitAnswer,
    endWatches: endWatchesOf,
    playTaskOf,
    reprobeForPlay,
    awaitPlayOffer,
    // What a watch of set `w` starts, or starts over, with, by id
    // (ARCHITECTURE.md, Contract and handshake, "`watch` is `find` kept live"): the set's members,
    // which the client may hold, as Downloads pages its finished part with `find`; and the
    // tasks it sends: every member of a set naming tasks or adds; for any
    // other set, those outside the section `done` and those that ended at or after
    // `endedSince`, the time the client's last cursor carries, none on a
    // fresh watch.
    watchStart: (w: TaskWhere, endedSince: Micros | undefined) =>
      Effect.gen(function* () {
        const all = w.ids !== undefined || w.add !== undefined;
        if (w.finishedRow === true) {
          const rows = yield* finishedRows(w);
          return {
            members: rows.map((r) => r.id),
            send: rows
              .filter((r) => all || (endedSince !== undefined && r.ended >= endedSince))
              .map((r) => r.id),
          };
        }
        const { rows } = yield* select(w);
        const ends =
          endedSince === undefined ? new Map() : yield* shownEndsOf(rows.map((r) => r.t));
        return {
          members: rows.map(({ t }) => t.id),
          send: rows
            .filter(
              ({ t }) =>
                all ||
                t.ended === null ||
                !inHistory(t) ||
                (endedSince !== undefined && (ends.get(t.id) ?? -1) >= endedSince),
            )
            .map(({ t }) => t.id),
        };
      }),
    // How many of set `w`'s tasks share each combination of `keys`' values
    // that occurs, in the order the set lists its first task, each with the
    // ref of those tasks (`w` narrowed to those values) and the one that
    // ended last.  By site, a task's own (`siteOfTask`): its link's while
    // its item isn't known yet; a task at none, as a file's, is in no group.
    // By origin, the outermost list it came from; one from none is in no group.
    // Of the finished part's rows, how many a value leaves: a list's row counts
    // once for each value a download it stands for has.
    groups: (w: TaskWhere, keys: ReadonlyArray<TaskGroupKey>) =>
      Effect.gen(function* () {
        const out = new Map<
          string,
          {
            key: Record<string, unknown>;
            rows: Set<string>;
            of: { _tag: "task"; where: TaskWhere };
            latest?: { task: string; ended: number };
          }
        >();
        // The rows each finished task stands in, where the set is of rows.
        const standsIn = new Map<string, Array<string>>();
        if (w.finishedRow === true)
          for (const row of yield* finishedRows(w))
            for (const id of row.finished) standsIn.set(id, [...(standsIn.get(id) ?? []), row.id]);
        const all = (yield* selectTasks(w.finishedRow === true ? { ids: [...standsIn.keys()] } : w))
          .rows;
        const ends = yield* shownEndsOf(all.map((r) => r.t));
        const over = keys.includes("origin")
          ? yield* lists.outermostOver(all.map((r) => r.t.id))
          : undefined;
        const kinds = keys.includes("kind") ? yield* kindsMade(all.map((r) => r.t)) : noKinds;
        rows: for (const { t, a, f } of all) {
          const key: Record<string, unknown> = {};
          for (const k of keys) {
            const site = k === "site" ? siteOfTask(t) : undefined;
            if (k === "site" && site === undefined) continue rows;
            const list = k === "origin" ? over?.get(t.id)?.[0] : undefined;
            if (k === "origin" && list === undefined) continue rows;
            if (k === "trouble") {
              // A task with none, as one in line for its turn, is in no group.
              const tr = (yield* troubleOfFacts(t))?.trouble;
              if (tr === undefined) continue rows;
              key[k] = tr;
              continue;
            }
            key[k] =
              k === "state"
                ? t.state
                : k === "want"
                  ? f.want
                  : k === "add"
                    ? t.add_key
                    : k === "site"
                      ? site
                      : k === "origin"
                        ? list
                        : yield* kindOfTask(t, a, kinds);
          }
          const id = JSON.stringify(keys.map((k) => key[k]));
          const group =
            out.get(id) ??
            out
              .set(id, {
                key,
                rows: new Set(),
                of: {
                  _tag: "task",
                  where: { ...w, ...Object.fromEntries(keys.map((k) => [k, [key[k]]])) },
                },
              })
              .get(id)!;
          for (const row of standsIn.get(t.id) ?? [t.id]) group.rows.add(row);
          const ended = ends.get(t.id);
          if (ended !== undefined && (group.latest === undefined || ended > group.latest.ended))
            group.latest = { task: t.id, ended };
        }
        return [...out.values()].map(({ latest, rows, key, of: { where } }) => {
          const { origin } = key;
          // A list above the ones `w` names holds more than was counted.
          const wider = w.origin !== undefined && !w.origin.includes(origin as string);
          const of = {
            _tag: "task" as const,
            where:
              origin !== undefined && wider
                ? { ...where, origin: w.origin, ids: [...rows] }
                : where,
          };
          return latest === undefined
            ? { key, count: rows.size, of }
            : {
                key,
                count: rows.size,
                of,
                latest: { task: latest.task, ended: rfc3339(latest.ended as Micros) },
              };
        });
      }),
    // A page of a set's tasks in the order `sort` names, after the place a
    // page's token names, so a task that left or joined the set since never
    // shifts a page (a task whose own place moves, as a Retry moves its end
    // and a look-up its name, may show twice or not at all); undefined for
    // a token no page gave out, or one another sort gave out.  A list's row of
    // the finished part also moves as a download under it is removed, its end or
    // size read from those left: a watch of the rows sends it again then.
    page: (
      w: TaskWhere,
      sort: TaskSort,
      after: string | undefined,
      limit: number,
      reverse = false,
    ) =>
      Effect.gen(function* () {
        const from = after === undefined ? undefined : placeIn(sort, reverse, after);
        if (after !== undefined && from === undefined) return undefined;
        // A finished part's rows are placed before any is read whole.
        const finished = w.finishedRow === true ? yield* finishedRows(w) : undefined;
        const whole =
          finished === undefined
            ? (yield* select(w)).rows
            : sort === "name"
              ? (yield* selectTasks({ ids: finished.map((r) => r.id) })).rows
              : [];
        const facts = new Map(whole.map((r) => [r.t.id, r]));
        const rows = finished ?? whole.map((r) => r.t);
        const sizes =
          sort !== "largest"
            ? undefined
            : finished === undefined
              ? yield* sizesMade(whole.map((r) => r.t))
              : yield* sizesTogether(finished);
        const ends =
          sort === "added"
            ? new Map<string, number>()
            : finished === undefined
              ? yield* shownEndsOf(whole.map((r) => r.t))
              : new Map(finished.map((r) => [r.id, r.ended]));
        const named = sort === "name" ? yield* wordsOf(whole.map((r) => r.t)) : undefined;
        const placed: Array<{ readonly id: string; readonly at: Place }> = [];
        for (const t of rows) {
          const newest = -(ends.get(t.id) ?? 0);
          const by: readonly [0 | 1, number | string, number] =
            sort === "added"
              ? [0, t.added, 0]
              : sort === "name"
                ? [0, taskNameOf(named!.get(t.id), facts.get(t.id)!.t), newest]
                : sort === "largest"
                  ? [sizes!.has(t.id) ? 0 : 1, -(sizes!.get(t.id) ?? 0), newest]
                  : [t.ended === null ? 1 : 0, sort === "ended" ? newest : -newest, 0];
          placed.push({ id: t.id, at: [...by, t.added, t.turn_order, t.id] });
        }
        placed.sort((x, y) => comparePlaces(x.at, y.at, sort, reverse));
        const start =
          from === undefined
            ? 0
            : placed.findIndex((x) => comparePlaces(x.at, from, sort, reverse) > 0);
        const page = start < 0 ? [] : placed.slice(start, start + limit);
        const last = page.at(-1);
        const tokenAt = (at: Place) => tokenOf([orderName(sort, reverse), ...at]);
        if (finished !== undefined && sort !== "name")
          for (const r of (yield* selectTasks({ ids: page.map((x) => x.id) })).rows)
            facts.set(r.t.id, r);
        return {
          // Each with the token of a page after it, for one that ends early.
          rows: page.flatMap((x) => {
            const r = facts.get(x.id);
            return r === undefined ? [] : [{ ...r, token: tokenAt(x.at) }];
          }),
          ...(start >= 0 && start + limit < placed.length && last !== undefined
            ? { next: tokenAt(last.at) }
            : {}),
        };
      }),
    advance,
    givenTo,
    taskRecord,
    // The tasks whose record a change another module published may have
    // changed: a result's, the task that made it, whose record names it
    // (records.ts, TaskRecord's `result`), and each remake of it, whose
    // Retry and Download again are held while another remake of the result
    // hasn't ended; undefined for any other.
    touchedBy: (c: Change): Effect.Effect<ReadonlyArray<string> | undefined, unknown> =>
      c.type !== "result" || c.progress === true
        ? Effect.succeed(undefined)
        : Effect.gen(function* () {
            const made = yield* library.taskOfResult(c.key);
            const remakes = yield* sql<{ id: string }>`SELECT id FROM tasks_tasks
              WHERE ${remakesWhere()} AND json_extract(rework, '$.result') = ${c.key}`;
            return [
              ...new Set([...(made === undefined ? [] : [made]), ...remakes.map((r) => r.id)]),
            ];
          }),
    addRecord,
    entries,
    listed,
    followLibrary,
    // Remove finished downloads' remover, which the daemon runs beside
    // the tasks from their start, and its nudge on a setting's write.
    removeFinished,
    settingsChanged: Effect.andThen(
      Effect.sync(() => void (removeDoneJudged = undefined)),
      nudgeRemoveDone,
    ),
    addKeys,
    addPlaces,
    // Whether the add is in the set `w` names now, as `addKeys` reads it.
    addInSet: (key: string, w: AddSet) =>
      Effect.map(
        addKeys({ ...w, ids: (w.ids ?? [key]).filter((k) => k === key) }),
        (ks) => ks.length > 0,
      ),
    queueView,
    select,
    setActions: (w: TaskWhere) => setActions(w),
    liveActions,
    setCounts,
    outsideCounts,
    summarize,
    writeItem,
    writeGroupWant,
    writeAdd,
    removeAdd,
    removeAll,
    removable,
    preview,
    copyOf,
    recheckVersions,
    // Runs `self` holding the lock of every task the refs reach now, taken
    // parents first (`lockingAll`), with the refs narrowed to those tasks, so no engine
    // change lands between an atomic call's check and its writes, and its
    // writes reach no task added since (the front's atomic `edit`).
    atomically: <A, E, R>(
      refs: ReadonlyArray<TaskRef>,
      self: (narrowed: ReadonlyArray<TaskRef>) => Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        const ids = new Set<string>();
        const narrowed: Array<TaskRef> = [];
        for (const ref of refs) {
          if ("id" in ref) {
            ids.add(ref.id);
            narrowed.push(ref);
          } else if (ref.where.reach !== undefined) {
            for (const id of reachOf(ref.where.reach)?.keys.keys() ?? []) ids.add(id);
            narrowed.push(ref);
          } else {
            const found = (yield* select(ref.where)).rows.map((r) => r.t.id);
            for (const id of found) ids.add(id);
            narrowed.push({ _tag: "task", where: { ...ref.where, ids: found } });
          }
        }
        return yield* lockingAll(ids, self(narrowed));
      }),
    // A site's sign-in mode or use may have changed (`site`), or every site's
    // without one of its own: the tasks whose sign-in fixes follow it show
    // them again.
    signInModeChanged: (site?: string) => fixesChanged(site),
    // A step got a hold, or its hold lifted, which `record` records: its
    // record shows it, so the task is marked changing until that is logged,
    // and an extra's hold may let the pass, or the task's end, stop waiting
    // for it.
    // The lists above count it in or out of what still goes on as it starts
    // or stops resting (`resting`).
    held: (step: StepRef, record: Effect.Effect<void>) =>
      Effect.gen(function* () {
        yield* hub.changing(
          { type: "task", key: step.task },
          Effect.andThen(
            record,
            Effect.suspend(() => {
              const on = heldOn(dispatcher().lastHold(step));
              if (on !== undefined) waiting.set(on, (waiting.get(on) ?? new Set()).add(step.task));
              return hub.publish({ type: "task", key: step.task });
            }),
          ),
        );
        yield* restingTold(step.task);
        // An extra held may end as a notice (`settleExtras`).
        if (
          dispatcher().lastHold(step) !== undefined &&
          (step.kind === "subtitles" ||
            step.kind === "thumbnail" ||
            step.kind === "output" ||
            step.kind === "deliver")
        )
          yield* forkFree(advance(step.task).pipe(Effect.ignore));
      }),
    // How many adds name a profile, for its record's followers.
    addsOf: (profile: string) =>
      Effect.map(
        sql<{ n: number }>`SELECT count(*) AS n FROM tasks_adds WHERE profile = ${profile}`,
        (r) => r[0]?.n ?? 0,
      ),
    revisionOf: (id: string) => Effect.map(taskRow(id), (t) => t?.revision),
    // The task's kept decision, if a list added it.
    decisionOf: (id: string) => lists.decisionOf(id),
    // An add's entry as the entries' views show it (`entries.shown`), its
    // Add it again included.  Undefined for an entry the add never
    // decided.
    entryOf: (add: string, entry: string) =>
      Effect.gen(function* () {
        const d = yield* lists.decision(add, entry);
        if (d === undefined) return undefined;
        const s = yield* entries.shown(d, false);
        return { decision: s.view, notices: s.notices, actions: s.actions };
      }),
    addRevisionOf: (key: string) => Effect.map(addRow(key), (a) => a?.revision),
    // `wait` (`WaitAnswer`, contract calls.ts): the answer once
    // every task the ref leads to has ended or waits on a person, or at
    // `timeout` (ms) as it stands.  The tasks it waits for are worked out
    // again at task events, so a list's entries added after the call are
    // waited for too; an event of a task outside the set last looked at
    // works the set out again and looks again only when the task joined it.
    // Of more than `fewWaited` it keeps one: while that one is in the set and
    // goes on, nothing can have settled the wait, so an event, of any task,
    // reads one record in place of thousands, and the set's ids only where the
    // one is in it through its list.
    waitOn: (
      ref:
        | { readonly _tag: "task"; readonly id: string }
        | { readonly _tag: "add"; readonly key: string }
        | { readonly _tag: "task"; readonly where: TaskWhere },
      limit: number,
      timeout?: number,
    ) =>
      Effect.gen(function* () {
        const idsOf = Effect.gen(function* () {
          const own = yield* waitIds(ref);
          if (!("key" in ref)) return own;
          // An add waits for the downloads its links went on with too, in place
          // of its own tasks that gave way to them (`continueInto`).
          const on = (
            parse<ReadonlyArray<Repeat>>((yield* addRow(ref.key))?.repeats ?? null) ?? []
          ).flatMap((r) => (r.of === undefined ? [r.task] : []));
          return [...new Set([...own.filter((id) => !gaveWay.has(id)), ...on])];
        });
        let one: string | undefined;
        // Whether `id` is in the set by its own row, which its place under a
        // list isn't: false says nothing.
        const isOwn = (id: string) => {
          if (!("where" in ref))
            return ref._tag === "task"
              ? Effect.succeed(id === ref.id)
              : Effect.map(taskRow(id), (t) => t?.add_key === ref.key && !gaveWay.has(id));
          return inSet(id, ref.where);
        };
        const goesOn = (
          id: string | undefined,
          own: (id: string) => Effect.Effect<boolean, unknown>,
        ) =>
          id === undefined
            ? Effect.succeed(false)
            : Effect.flatMap(own(id), (x) => (x ? waitedFor(id) : Effect.succeed(false)));
        let ids = new Set<string>();
        // Once more than a few, for good: `ids` isn't kept up from there on.
        let many = false;
        const look = Effect.gen(function* () {
          let xs = yield* idsOf;
          many ||= xs.length > fewWaited;
          if (many) {
            if (yield* goesOn(one, (id) => Effect.succeed(xs.includes(id)))) return undefined;
            one = yield* waitedForFirst(xs);
            if (one !== undefined) return undefined;
            // Read again, for one may have joined while those were looked at.
            xs = yield* idsOf;
          }
          ids = new Set(xs);
          const all = yield* waitLook(xs, limit);
          one = all.goesOn;
          return all.answer;
        });
        const onEvent = (key: string | undefined) =>
          Effect.gen(function* () {
            if (many) return (yield* goesOn(one, isOwn)) ? undefined : yield* look;
            return key === undefined || ids.has(key) || (yield* idsOf).includes(key)
              ? yield* look
              : undefined;
          });
        // Subscribed before the first look, so no change between them is missed.
        const changes = (yield* hub.since(hub.current())) ?? Stream.empty;
        const settled = Stream.concat(
          Stream.make(undefined),
          changes.pipe(
            // Fallen behind the log, it looks again.
            Stream.filter((e) => isBehind(e) || e.change.type === "task"),
            Stream.map((e) => (isBehind(e) ? undefined : e.change.key)),
          ),
        ).pipe(
          Stream.mapEffect(onEvent),
          Stream.filter((a) => a !== undefined && a.settled),
          Stream.runHead,
        );
        const got =
          timeout === undefined
            ? yield* settled
            : yield* Effect.map(Effect.timeoutOption(settled, `${timeout} millis`), Option.flatten);
        return Option.isSome(got) && got.value !== undefined
          ? got.value
          : yield* Effect.flatMap(idsOf, (xs) => waitAnswer(xs, limit));
      }).pipe(Effect.scoped),
    taskIdsOf: waitIds,
    exists: (
      ref:
        | { readonly _tag: "task"; readonly id: string }
        | { readonly _tag: "add"; readonly key: string },
    ) =>
      ref._tag === "task"
        ? Effect.map(taskRow(ref.id), (t) => t !== undefined)
        : Effect.map(addRow(ref.key), (a) => a !== undefined),
    // For one watch of the finished part's rows: which rows a change of a task
    // moves beside its own.  Where a failed list's downloads begin or cease to
    // stand for themselves (`finishedRows`), by its own end, retry or removal or
    // by one of its downloads', that is every row under it.  `start` reads which
    // do, each time the watch starts over.
    rowsWatch: () => {
      const apart = new Set<string>();
      return {
        start: Effect.gen(function* () {
          const failed = (yield* sql<{ id: string }>`SELECT t.id FROM tasks_tasks t
            WHERE t.end_state = 'failed' AND EXISTS (
              SELECT 1 FROM tasks_decisions d WHERE d.walk_task = t.id AND d.task IS NOT NULL)`).map(
            (t) => t.id,
          );
          const over = yield* lists.outermostOver(failed);
          const tops = new Set(failed.filter((id) => !over.has(id)));
          const going = yield* goingOver(tops);
          apart.clear();
          for (const id of tops) if (!going.has(id)) apart.add(id);
        }),
        moved: (id: string) =>
          Effect.gen(function* () {
            const moved: Array<string> = [];
            for (const top of (yield* lists.outermostOver([id])).get(id) ?? [id]) {
              const now_ =
                (yield* taskRow(top))?.end_state === "failed" &&
                !(yield* goingOver(new Set([top]))).has(top);
              if (now_ === apart.has(top)) continue;
              if (now_) apart.add(top);
              else apart.delete(top);
              moved.push(top);
            }
            return moved.length === 0 ? [] : yield* lists.under(moved);
          }),
      };
    },
    // Whether one task is in a set now, for `watch`.
    inSet,
    // The ids of the tasks a set names.
    idsOf: (w: TaskWhere) =>
      w.finishedRow === true
        ? Effect.map(finishedRows(w), (rows) => rows.map((r) => r.id))
        : Effect.map(select(w), ({ rows }) => rows.map((r) => r.t.id)),

    // A notice Sites reports on a step's task, once its epoch, while the
    // epoch is current.
    onNotice: (step: StepRef, code: string, params: Obj) =>
      Effect.gen(function* () {
        if ((yield* current(step)) === undefined) return;
        yield* noticeOnce(step.task, step.epoch, code, params);
        yield* hub.publish({ type: "task", key: step.task });
      }).pipe(Effect.orDie),

    // The tools found on the core's computer changed: each task that failed
    // for want of a tool whose finds changed is told again, since its fix
    // offers them.
    foundChanged: Effect.gen(function* () {
      const now = new Map<string, string>();
      for (const f of env.found?.() ?? [])
        now.set(f.tool, `${now.get(f.tool) ?? ""}${JSON.stringify(f)}`);
      const changed = [...new Set([...now.keys(), ...toldFound.keys()])].filter(
        (t) => now.get(t) !== toldFound.get(t),
      );
      toldFound = now;
      if (changed.length === 0) return;
      const failed = yield* sql<{ readonly id: string }>`SELECT id FROM tasks_tasks
        WHERE failure_code IN ('no_tool_for_platform', 'tool_refused')
          AND json_extract(failure_params, '$.tool') IN ${sql.in(changed)}`;
      for (const t of failed) yield* hub.publish({ type: "task", key: t.id });
    }).pipe(Effect.orDie),

    // At most one progress event per task per window, and never the last
    // one lost: a report inside the window is sent when it closes, so a
    // download that stalls still shows where it stopped.
    onProgress: (step: StepRef) =>
      Effect.gen(function* () {
        // A run that says less than was kept began again.  A row that can't
        // be dropped, as on a full disk, never stops the download.
        const kept = step.kind === "fetch" ? keptDone.get(step.task) : undefined;
        if (kept !== undefined && (sites().progressOf(step)?.done ?? kept) < kept)
          yield* Effect.ignoreCause(dropKeptBytes(step.task));
        const at = yield* now;
        const wait = (lastProgress.get(step.task) ?? 0) + PROGRESS_EVERY - at;
        if (wait <= 0) {
          lastProgress.set(step.task, at);
          return yield* hub.publish({ type: "task", key: step.task, progress: true });
        }
        if (progressDue.has(step.task)) return;
        progressDue.add(step.task);
        yield* forkFree(
          Effect.gen(function* () {
            yield* Effect.sleep(Duration.micros(BigInt(wait)));
            progressDue.delete(step.task);
            lastProgress.set(step.task, yield* now);
            yield* hub.publish({ type: "task", key: step.task, progress: true });
          }),
        );
      }),

    // Waits, at most `within`, until each ready step of tasks `ids` that
    // shows no hold has been held, started, ended or withdrawn (Dispatcher
    // `offered`), so each record shows the step running, ended or held.
    offered: (ids: ReadonlyArray<string>, within: Duration.Input) =>
      Effect.forEach(
        ids.flatMap((id) => dispatcher().readyOf(id)),
        (s) => dispatcher().offered(s, within),
        { concurrency: "unbounded", discard: true },
      ),

    // The remake of result `id` that hasn't ended, if one (an action's: an
    // edit's rework of the download that made it is none): its record lists
    // the actions that remake it unavailable meanwhile, so no second one
    // queues.
    remaking: (id: string) => remakingOf(id),
    // Whether task `id` is an action's remake of a downloaded file in place,
    // whose run (a Retry too) sends the old file to the trash: the add's
    // sort fixed it (deletes.ts).  False for an id never made.
    isRemake: (id: string) => Effect.map(taskRow(id), (t) => t !== undefined && remakes(t)),

    // One stored request (ARCHITECTURE.md, Adds and subscriptions, "An add
    // is one stored request").  A repeat (`downloadKey`) is skipped naming
    // the first one's task, and the add records it in its `repeats`, as a
    // probe's end does a repeat it finds (`foldRepeat`).  A look-up
    // replaces its device's paste still waiting (`clearPasteOf`).  The add
    // records the profile it resolved (the one the client sent, `null` for
    // none, else the device's active one) and the language; each task reads
    // the versions at the pin `plan` showed, at most current, else current.
    // Returns the add's key, its tasks and, in input order, each input it
    // skipped with why, and the profile and pin.
    add: (
      given: {
        readonly key?: string;
        readonly inputs: ReadonlyArray<{
          readonly _tag: string;
          readonly url?: string;
          readonly id?: string;
          readonly revision?: string;
        }>;
        readonly profile?: string;
        readonly choices?: Obj;
        readonly want?: string;
        readonly taskWant?: string;
        readonly speedLimit?: number;
        readonly facts?: Obj;
        readonly pin?: number;
        readonly remember?: true;
        readonly noDelete?: true;
        readonly again?: true;
      },
      session: Session,
    ) =>
      Effect.gen(function* () {
        // An action lands beside its file: its add's own layer takes the
        // file's folder and library type unless it sets either.
        const acted = given.inputs.find((i) => i._tag === "result");
        const placed =
          acted === undefined ? undefined : yield* besideSource(String(acted.id), given.choices);
        const p = placed === undefined ? given : { ...given, choices: placed.choices };
        const key = p.key ?? randomId("a");
        // A result input's `revision` is a check made once, never kept: the
        // add and its task name the result alone.
        const seen = new Map<number, string>();
        const inputs = p.inputs.map(({ revision, ...input }, i) => {
          if (revision !== undefined) seen.set(i, revision);
          return input;
        });
        if ((yield* addRow(key)) !== undefined) return { _tag: "key_taken", key } as const;
        // Each kept input's task id is made here, so a repeat names it.
        const kept: Array<{ input: Obj; i: number; id: string; site: string }> = [];
        // An action's task knows its item from its result, before any probe.
        const actions = new Map<string, ItemKey>();
        const idOf = new Map<number, string>();
        const repeats: Array<Repeat> = [];
        // The inputs a task in Downloads already makes, with that task.
        const making = new Map<number, string>();
        const asksAgain = new Map<string, string>(); // a task and the link it asks again
        // The kept inputs a Download again copies, by index; the links
        // naming both whose item it copies if their task takes the item; and
        // those, without it, whose item a task in Downloads makes, left out
        // (`leftOut`) once made if the judge says their task copies it
        // (`copiesInDownloads`), which a link naming that item is before.
        const copies = new Set<number>();
        const copiesIfItem = new Set<number>();
        const judged = new Set<number>();
        const leftOut = new Map<number, string>();
        const skipped: Array<
          | { i: number; code: keyof typeof ignoredCodes; params?: Obj }
          | { i: number; code: "repeat"; params: { of?: number }; task: string }
          | { i: number; code: "in_downloads"; task: string }
        > = [];
        const current = yield* settings.currentPin;
        const lookUp = yield* wouldLookUp(p.facts, p.choices);
        // A look-up's tasks wait quietly at the current versions, which
        // they follow until their Download (`recheckVersions`).
        const pin = lookUp || p.pin === undefined ? current : Math.min(p.pin, current);
        for (const [i, t] of takings(inputs).entries()) {
          if (t._tag === "file")
            return yield* Effect.die(
              new Error("a file input reaches `add` before files are built"),
            );
          if (t._tag === "result") {
            const rec = yield* library.resultRecord(t.id);
            if (rec === undefined) skipped.push({ i, code: "not_taken" });
            else {
              const id = randomId("t");
              idOf.set(i, id);
              actions.set(id, rec.item);
              kept.push({ input: inputs[i]!, i, id, site: rec.item.site });
            }
          } else if (t._tag === "ignored")
            skipped.push({
              i,
              code: t.code,
              ...(t.params === undefined ? {} : { params: t.params }),
            });
          else if (t._tag === "repeat" && making.has(t.of))
            skipped.push({ i, code: "in_downloads", task: making.get(t.of)! });
          else if (t._tag === "repeat") {
            const task = idOf.get(t.of)!;
            repeats.push({ input: i, of: t.of, task });
            skipped.push({ i, code: "repeat", params: { of: t.of }, task });
          } else {
            // Unless Download again, a link already in Downloads asks first,
            // and so does each repeat of it; a look-up starts nothing, so
            // it never does.  Download again makes another copy of an item
            // Downloads makes or the library has, never of a list's entries.
            const taking = p.choices?.["itemOrList"];
            const asList = taking === "list" ? true : taking === "item" ? false : undefined;
            const repeated = lookUp ? undefined : yield* verdictOfLink(t.link, asList);
            // The very link of a download it stopped working for asks that
            // one again.
            if (p.again !== true && repeated?._tag === "continues")
              asksAgain.set(repeated.task, t.link.cleaned);
            const task =
              p.again !== true &&
              (repeated?._tag === "in_downloads" || repeated?._tag === "continues")
                ? repeated.task
                : undefined;
            if (p.again === true && repeated !== undefined) copies.add(i);
            // Whether a link naming both takes its item is its task's plan's
            // to say, read once the task is made; its verdict as its item is
            // read now, before that task counts as one in Downloads.
            const asItem =
              !lookUp && asList === undefined && t.link.names === "both"
                ? yield* verdictOfLink(t.link, false)
                : undefined;
            if (asItem !== undefined && p.again === true) copiesIfItem.add(i);
            else if (asItem?._tag === "in_downloads") judged.add(i);
            if (task !== undefined) {
              making.set(i, task);
              skipped.push({ i, code: "in_downloads", task });
            } else {
              const id = randomId("t");
              idOf.set(i, id);
              kept.push({ input: { ...inputs[i], url: t.link.cleaned }, i, id, site: t.link.site });
            }
          }
        }
        // A named profile that doesn't exist is the first thing to say, even
        // when every link was skipped, so a typo never hides behind a skip.
        if (p.profile !== undefined && (yield* settings.used(p.profile, pin)) === undefined)
          return { _tag: "no_profile", profile: p.profile } as const;
        for (const [id, link] of asksAgain)
          yield* forkFree(
            locked(id)(
              Effect.flatMap(taskRow(id), (t) =>
                t !== undefined && awaitsLink(t) ? takeLink(id, link, session) : Effect.void,
              ),
            ).pipe(failOnDefect(id)),
          );
        if (kept.length === 0) return { _tag: "refused", skipped } as const;
        const resolved = yield* profilesFor(
          p.profile,
          kept.map((k) => k.site),
          session.device,
          inputs.length === 1,
        );
        const profile = resolved.add;
        for (const q of new Set([profile, ...resolved.each.map((e) => e.profile)]))
          if ((yield* settings.used(q, pin)) === undefined)
            return { _tag: "no_profile", profile: q } as const;
        const language = (yield* settings.languageOf(session.device)) ?? env.locale;
        // An action is sorted here, on the plan its choices resolve to, and
        // the sort is fixed: a remake's task keeps its target, a copy has none.
        const remakes = new Map<string, ReworkOf>();
        for (const [j, k] of kept.entries()) {
          const acting = actions.get(k.id);
          if (acting === undefined) continue;
          const sorted = yield* actionOutcome(
            resolved.each[j]!.profile,
            pin,
            p.choices,
            language,
            (k.input as { id?: string }).id!,
          );
          if (sorted === undefined || sorted.outcome === "nothing") {
            skipped.push({ i: k.i, code: "nothing_to_change" });
            return { _tag: "refused", skipped } as const;
          }
          if (sorted.outcome === "not_built")
            return { _tag: "not_built", what: sorted.what } as const;
          if (sorted.outcome === "in_place")
            remakes.set(k.id, {
              outputs: ["media"],
              result: (k.input as { id?: string }).id!,
              parts: sorted.src.parts,
              record: sorted.src.record,
              ...(sorted.src.codec === undefined ? {} : { codec: sorted.src.codec }),
              ...(sorted.src.soundCodec === undefined ? {} : { soundCodec: sorted.src.soundCodec }),
              action: true,
              kind: sorted.src.kind,
            });
        }
        // A call that must not delete is refused whole before anything is
        // written: a remake sends the old file to the trash (deletes.ts).
        const deleting = deletingParts(
          { method: "add", payload: p as never },
          { remakes: new Set(kept.filter((k) => remakes.has(k.id)).map((k) => k.i)) },
        );
        if (p.noDelete === true && deleting.length > 0)
          return { _tag: "would_delete", paths: deleting } as const;
        // Add it again: its task takes the type pick of the entry's list.
        const fromEntry = p.facts?.["entry"];
        const picked = typeof fromEntry === "string" ? yield* typeOfEntry(fromEntry) : undefined;
        const at = yield* stamp;
        // An add whose own choices ask nothing is no look-up (`lookUpAdd`),
        // so its facts don't mark it one, nor give it a look-up's choices
        // (`addLayerRead`).  A look-up an answer ended keeps its mark, since
        // what it accepted was planned under them.
        const { lookUp: _lookUp, holder: _holder, ...plainFacts } = p.facts ?? {};
        // The player asks for a watch look-up; the core alone decides the
        // rest: the paste's for a client a person sees it in, else its
        // caller's (`keepsPaste`), whatever holder the call named.
        const holder: Holder =
          lookUp && p.facts?.["holder"] === "watch" && p.inputs.length === 1
            ? "watch"
            : keepsPaste(session.client)
              ? "paste"
              : "caller";
        // A watch or caller look-up carries the session that holds it, which
        // the core alone sets (no client names it) and ends it with.
        const copied: Copies = { duplicates: p.choices?.["duplicates"] ?? null };
        const facts = !lookUp
          ? { ...plainFacts, ...(p.again === true ? { copies: copied } : {}) }
          : holder === "paste"
            ? { ...plainFacts, lookUp: true }
            : {
                ...plainFacts,
                lookUp: true,
                holder,
                ...(session.id === undefined ? {} : { session: session.id }),
              };
        const remembered = new Set<string>();
        const made = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              // A result at the revision the input was read at, checked and
              // moved on in this one step: a remake in flight is a result
              // changed, so the same add sent again, however soon, is
              // refused.
              for (const k of kept) {
                if (!actions.has(k.id)) continue;
                const read = seen.get(k.i);
                const move = remakes.has(k.id);
                if (read === undefined && !move) continue;
                const id = (k.input as { id?: string }).id!;
                if (!(yield* library.takeAt(id, read, move)))
                  return yield* Effect.fail(new ResultMoved(k.i));
                // The record a call was built from after the first remake
                // began carries the revision it moved to, so the revision
                // can't refuse a second remake: the core does, here, in the
                // step two adds landing together can't both pass.
                const remake = move ? yield* remakingOf(id) : undefined;
                if (remake !== undefined)
                  return yield* Effect.fail(new RemakeUnderway(k.i, remake));
              }
              yield* sql`
              INSERT INTO tasks_adds (key, inputs, profile, profile_from, profile_named, language, choices, choices_at, facts,
                device, client, added, want, want_at, want_device, want_client, repeats,
                speed_limit)
              VALUES (${key}, ${JSON.stringify(inputs)}, ${profile}, ${resolved.from},
                ${p.profile === undefined ? 0 : 1}, ${language},
                ${p.choices === undefined ? null : JSON.stringify(p.choices)}, ${p.choices === undefined ? null : at},
                ${JSON.stringify(facts)}, ${session.device}, ${session.client}, ${at},
                ${p.want ?? null}, ${p.want === undefined ? null : at},
                ${p.want === undefined ? null : session.device}, ${p.want === undefined ? null : session.client},
                ${JSON.stringify(repeats)}, ${p.speedLimit ?? null})`;
              const made = yield* Effect.forEach(kept, ({ input, i, id }, j) =>
                Effect.gen(function* () {
                  const now_ = p.taskWant === "now";
                  const own = resolved.each[j]!.own ? resolved.each[j]!.profile : undefined;
                  const type = picked ?? (yield* pickAtAdd(input));
                  yield* sql`
                  INSERT INTO tasks_tasks (id, add_key, input, input_index, want, want_at, want_device, want_client, added, pin, library_type, turn_order,
                    profile, profile_own, profile_site)
                  VALUES (${id}, ${key}, ${JSON.stringify(input)}, ${i},
                    ${now_ ? "now" : null}, ${now_ ? at : null}, ${now_ ? session.device : null},
                    ${now_ ? session.client : null}, ${at}, ${pin}, ${type ?? null},
                    ${turnOrderOf(i)}, ${own ?? null}, ${own === undefined ? 0 : 1},
                    ${own === undefined ? 0 : 1})`;
                  // A link naming both is copied while its task takes its
                  // item or asks which it takes; without Download again,
                  // left out while it copies an item in Downloads, as a link
                  // naming that item is.
                  if (judged.has(i)) {
                    const copying = yield* copiesInDownloads(
                      (yield* taskRow(id))!,
                      (yield* addRow(key))!,
                    );
                    if (copying !== undefined) {
                      yield* sql`DELETE FROM tasks_tasks WHERE id = ${id}`;
                      leftOut.set(i, copying);
                      return undefined;
                    }
                  } else if (copies.has(i) || copiesIfItem.has(i)) {
                    const made = (yield* taskRow(id))!;
                    const c = copies.has(i)
                      ? undefined
                      : (yield* planOf(made, (yield* addRow(key))!)).choices;
                    if (
                      c === undefined ||
                      !takesList(c, "both") ||
                      c["itemOrList"]?.asked !== undefined
                    )
                      yield* markCopy(made, (yield* addRow(key))!);
                  }
                  const item = actions.get(id);
                  if (item !== undefined)
                    yield* sql`UPDATE tasks_tasks SET item_site = ${item.site}, item_id = ${item.id},
                      rework = ${remakes.has(id) ? JSON.stringify(remakes.get(id)) : null}
                      WHERE id = ${id}`;
                  return { id, i };
                }),
              ).pipe(Effect.map((xs) => xs.filter((x) => x !== undefined)));
              // Each left out is skipped as in Downloads, and so is each
              // repeat of it; with nothing left, nothing is added.
              if (leftOut.size > 0) {
                for (const [i, task] of leftOut) skipped.push({ i, code: "in_downloads", task });
                const ofLeftOut = (r: Repeat) => r.of !== undefined && leftOut.has(r.of);
                for (const r of repeats.filter(ofLeftOut)) {
                  const at = skipped.findIndex((x) => x.i === r.input);
                  skipped[at] = { i: r.input, code: "in_downloads", task: leftOut.get(r.of!)! };
                }
                skipped.sort((x, y) => x.i - y.i);
                if (made.length === 0) return yield* Effect.fail(new AllLeftOut());
                const rest = repeats.filter((r) => !ofLeftOut(r));
                yield* sql`UPDATE tasks_adds SET repeats = ${JSON.stringify(rest)} WHERE key = ${key}`;
              }
              // Remember for its sites: each link's site keeps the profile
              // that link got, in this same write, or nothing is added.
              if (p.remember === true)
                for (const [j, k] of kept.entries()) {
                  if (leftOut.has(k.i)) continue;
                  const r = yield* settings.rememberSites([k.site], resolved.each[j]!.profile);
                  if (r === "removed")
                    return yield* Effect.fail(new RememberRemoved(resolved.each[j]!.profile));
                  for (const site of r) remembered.add(site);
                }
              return made;
            }),
          )
          .pipe(
            Effect.map((tasks) => ({ _tag: "made" as const, tasks })),
            Effect.catchIf(
              (e): e is RememberRemoved => e instanceof RememberRemoved,
              (e) => Effect.succeed({ _tag: "removed" as const, profile: e.profile }),
            ),
            Effect.catchIf(
              (e): e is AllLeftOut => e instanceof AllLeftOut,
              () => Effect.succeed({ _tag: "left_out" as const }),
            ),
            Effect.catchIf(
              (e): e is RemakeUnderway => e instanceof RemakeUnderway,
              (e) => Effect.succeed({ _tag: "underway" as const, i: e.i, remake: e.remake }),
            ),
            Effect.catchIf(
              (e): e is ResultMoved => e instanceof ResultMoved,
              (e) => Effect.succeed({ _tag: "moved" as const, i: e.i }),
            ),
          );
        if (made._tag === "left_out") return { _tag: "refused", skipped } as const;
        if (made._tag === "moved") return { _tag: "changed_since", i: made.i } as const;
        if (made._tag === "underway")
          return { _tag: "remake_underway", i: made.i, remake: made.remake } as const;
        if (made._tag === "removed")
          return { _tag: "remember_removed", profile: made.profile } as const;
        const tasks = made.tasks;
        for (const site of remembered) yield* hub.publish({ type: "site", key: site });
        // The pastes it replaces leave every read as it is stored
        // (`livePasteAdd`), so they are told with it: no watch shows both.
        const replaced =
          holder === "paste" && lookUp ? yield* pastesBefore(session.device, key) : [];
        yield* readiedTogether(
          tasks.map((t) => t.id),
          advance,
          Effect.succeed(key),
          replaced,
        );
        // A remake added holds the Retry of its result's other remakes.
        for (const r of yield* sql.unsafe<{ id: string; result: string }>(
          `SELECT id, json_extract(rework, '$.result') AS result FROM tasks_tasks
          WHERE id IN (SELECT value FROM json_each(?)) AND json_extract(rework, '$.action') = 1`,
          [JSON.stringify(tasks.map((t) => t.id))],
        ))
          yield* remakeHeldChanged(r.result, r.id);
        if (lookUp) yield* clearPasteOf(session, key, holder);
        // A new add's revision is its first, 0.
        return { _tag: "created", key, tasks, skipped, revision: "0", profile, pin } as const;
      }),

    // The writes that put downloads of an earlier Arroxy here, for the
    // caller's transaction, each its own add of one link: with `ended`, done
    // then with the result `record` answers (Library's `recordEarlier`), or
    // none where it had no file; else paused, so nothing of it goes out
    // until the person resumes it, with the folder and kind it had, and why
    // it had failed as a notice.  One brought before is skipped, recording
    // nothing: its add is here, which outlives its removed task, or its
    // result is `known`.  So the same rows written twice are here once, and
    // none the person removed comes back.  Answers what tells every client
    // of them and readies the paused ones, which the caller runs once the
    // transaction has committed.
    //
    // A finished one counts as told (`counted`), so an old list never makes
    // Arroxy ask for a star.  Its profile is the one this computer's
    // device's downloads take, which Download again reads.
    addEarlier: (
      rows: ReadonlyArray<{
        readonly id: string;
        readonly add: string;
        readonly link: string;
        readonly item?: ItemKey;
        readonly added: Micros;
        /** Its place in the old list, which orders those added at one moment. */
        readonly place: number;
        readonly ended?: Micros;
        readonly record: Effect.Effect<
          { readonly result?: string; readonly known?: true },
          unknown
        >;
        readonly choices?: Obj;
        readonly failed?: { readonly reason?: Obj; readonly said?: string };
      }>,
    ): Effect.Effect<Effect.Effect<void, unknown>, unknown> =>
      Effect.gen(function* () {
        const device = yield* settings.thisDevice;
        const pin = yield* settings.currentPin;
        const profile = yield* settings.activeProfile(device);
        const language = (yield* settings.languageOf(device)) ?? env.locale;
        const made: Array<string> = [];
        for (const r of rows) {
          if ((yield* addRow(r.add)) !== undefined) continue;
          const { result, known } = yield* r.record;
          if (known === true) continue;
          const input = { _tag: "link", url: r.link };
          const at = yield* stamp;
          const paused = r.ended === undefined;
          yield* sql`
            INSERT INTO tasks_adds (key, inputs, profile, profile_from, language, choices, choices_at,
              device, client, added)
            VALUES (${r.add}, ${JSON.stringify([input])}, ${profile}, 'yours', ${language},
              ${r.choices === undefined ? null : JSON.stringify(r.choices)},
              ${r.choices === undefined ? null : at}, ${device}, ${BROUGHT}, ${r.added})`;
          yield* sql`
            INSERT INTO tasks_tasks (id, add_key, input, input_index, want, want_at, want_device,
              want_client, pin, item_site, item_id, added, turn_order, ended, end_state, counted)
            VALUES (${r.id}, ${r.add}, ${JSON.stringify(input)}, 0,
              ${paused ? "paused" : null}, ${paused ? at : null}, ${paused ? device : null},
              ${paused ? "core" : null}, ${pin}, ${r.item?.site ?? null}, ${r.item?.id ?? null},
              ${r.added}, ${r.place}, ${r.ended ?? null}, ${paused ? null : "done"},
              ${paused ? 0 : 1})`;
          if (r.ended !== undefined && result !== undefined)
            yield* sql`
              INSERT INTO tasks_outputs (task, epoch, output, part, required, state, result, at)
              VALUES (${r.id}, 1, 'media', '', 1, 'delivered', ${result}, ${r.ended})`;
          if (r.failed !== undefined) yield* notice(r.id, 1, "failed_before", { ...r.failed });
          made.push(r.id);
        }
        const paused = new Set(rows.filter((r) => r.ended === undefined).map((r) => r.id));
        return Effect.andThen(
          hub.publishAll([
            ...rows
              .filter((r) => made.includes(r.id))
              .map((r) => ({ type: "add", key: r.add }) as const),
            ...made.map((id) => ({ type: "task", key: id }) as const),
          ]),
          Effect.forEach(
            made.filter((id) => paused.has(id)),
            advance,
            { discard: true },
          ),
        );
      }),

    // A new route: every network step running on the old one, a walk's
    // look-ups included, stops and is readied again, spending no attempt, so
    // nothing keeps going out the way the user just turned off
    // (ARCHITECTURE.md, Waits).
    routeChanged: Effect.gen(function* () {
      const rows = yield* sql<{ id: string; epoch: number }>`
        SELECT id, epoch FROM tasks_tasks WHERE ended IS NULL`;
      for (const r of rows) {
        const on = Effect.map(stepsAt(r.id, r.epoch), (all) =>
          all.filter((step) => sites().running(step)),
        );
        if ((yield* on).length === 0) continue;
        yield* locked(r.id)(
          Effect.gen(function* () {
            for (const step of yield* on) yield* sites().stop(step);
            yield* advanceU(r.id);
          }),
        );
      }
    }).pipe(Effect.orDie),

    // On a drain, once Sites stopped its steps: keeps what each download
    // still running or waiting to go on had.  One it can't write shows what
    // was kept before, or nothing, after the restart, and holds up neither
    // the others nor the drain.
    keepAllBytes: Effect.flatMap(
      sql<{ id: string; epoch: number }>`
        SELECT id, epoch FROM tasks_tasks WHERE ended IS NULL AND started IS NOT NULL`,
      (rows) =>
        Effect.forEach(
          rows,
          (r) =>
            Effect.ignoreCause(keepBytes({ task: r.id, epoch: r.epoch, kind: "fetch" } as StepRef)),
          { discard: true },
        ),
    ).pipe(Effect.catchCause(() => Effect.void)),

    // On a drain: interrupts every delivery; its journal finishes the move
    // at the next start.
    drainDeliveries: Effect.andThen(
      Effect.suspend(() => Fiber.interruptAll([...deliveries])),
      library.drain,
    ),

    // At start, the machine is told the queue's want; each rework's replace a
    // crash cut short is finished first,
    // landing on its task; then every work folder no task owns goes, but one
    // on a drive still offline; then every unended task's next step is
    // readied once.
    resumeAll: Effect.gen(function* () {
      if (env.queueWant !== undefined)
        yield* env.queueWant((yield* queueRow).want === "paused" ? "paused" : "go");
      // Deliveries a stop or a crash cut short go on, before any work
      // folder they move out of could be swept.
      yield* library.resumeDeliveries;
      const reworking = new Set<string>();
      for (const t of yield* sql<{ rework: string }>`
        SELECT rework FROM tasks_tasks WHERE ended IS NULL AND rework IS NOT NULL`) {
        const r = parse<ReworkOf>(t.rework)?.result;
        if (r !== undefined) reworking.add(r);
      }
      for (const s of yield* library.settleReplacing(reworking))
        yield* locked(s.task)(
          Effect.gen(function* () {
            const t = yield* taskRow(s.task);
            if (t === undefined || t.ended !== null) return;
            if (parse<ReworkOf>(t.rework)?.result !== s.result) return;
            yield* reworkLanded(t, s.replaced);
          }),
        );
      yield* sweepUnowned;
      yield* endStaleWatches;
      const rows = yield* sql<{
        id: string;
      }>`SELECT id FROM tasks_tasks WHERE ended IS NULL ORDER BY added`;
      // Pastes set aside go once their time passes, now if it has.
      for (const s of yield* sql<{ key: string; shelved_until: number }>`
        SELECT key, shelved_until FROM tasks_adds WHERE shelved_until IS NOT NULL`)
        yield* forkFree(expireShelved(s.key, s.shelved_until));
      // Removals of adds a stop or a crash cut short first, so no task of
      // theirs is offered a step: each is cancelled, or, its files moving,
      // goes once its move finishes as `advance` resumes it.
      for (const r of yield* sql<{ key: string }>`SELECT key FROM tasks_adds WHERE removing = 1`) {
        yield* toldOnce(
          Effect.forEach(
            yield* tasksOfAdd(r.key),
            (t) => locked(t.id)(removeTask(t.id, { device: "", client: "core" })),
            { discard: true },
          ),
        );
        yield* dropAddIfDone(r.key);
      }
      // Each on its own: one that can't be resumed fails, where its user
      // sees it, and every task after it still goes on.  A drain's interrupt
      // ends this loop before any handler here runs, failing none.  A task's
      // own interrupt is that task's alone: it stays unended for the next
      // start, not failed, and the rest go on.
      for (const r of rows)
        yield* advance(r.id).pipe(
          Effect.catchCause((c) =>
            Cause.hasInterruptsOnly(c) ? Effect.void : locked(r.id)(failOrWait(r.id, c)),
          ),
        );
    }),
  };
  addLate = service.add;
  return service;
};
export type Tasks = ReturnType<typeof makeTasks>;

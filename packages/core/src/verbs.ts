// What pauses a task, and which verbs apply to it: the one copy of both
// rules, which a task's own actions, a set's actions and every write that
// reaches a task through a set all read (ARCHITECTURE.md, Contract and
// handshake, "An action is a code and one call").  Pure: it sees a task's
// facts, never the database.
//
// Which verb applies: Cancel takes the tasks that haven't ended, less a
// look-up's tasks still waiting quietly; Retry the failed and cancelled
// ones, and Check again those removed at their site; Remove every ended
// task (done, failed or cancelled) and a look-up's task still waiting
// quietly, so the History view's Remove clears the history and a paste
// row's Remove clears its row.  Tick and Untick take a look-up's tasks
// still waiting quietly, by whether their paste's Download leaves them out.
// Start now takes a task with something to move ahead of the queue: never
// a started one already running in its turn (`ownStepRuns`).

import { deletingParts, type WriteCall } from "./deletes.ts";

export type TaskState = "queued" | "active" | "done" | "failed" | "cancelled";
export type TaskWant = "go" | "now" | "paused" | "cancelled";
export type PausedBy = "task" | "add" | "queue";

// A want as stored: its value and the stamp it was written at, `null` for a
// record nothing has written (ARCHITECTURE.md, Tasks, "Wants are stored"),
// older than any pause.
export interface Want {
  readonly want: string | null;
  readonly at: number | null;
}
// A task's want, with `rest`, the stamp of the person's last ask to look up
// or walk what it leads to since it last ended, if any: Download the rest; a
// Retry that walks a list, as Look through it again and Download the list send; a
// switch of item or list that looks its link up again, its item's probe
// included; and a look-up's Download sent with a pause, as Add without
// starting, over a look-up still running that no pause held.
export interface TaskWantNow extends Want {
  readonly rest?: number | null;
}

// One pause rule.  A task is paused by its own want when that is paused,
// unless the person asked to look it up or walk it after that pause
// (`rest`); else by its add's when the add is paused, unless the task's own
// want is a now newer than that pause, or the person asked to look it up or
// walk it after it (`rest`); else by the queue's when that is paused, unless the
// task's own want is a now newer than it.  `rest` passes a pause until the
// task ends, and only for its probes, which list or look up and never
// download (tasks.ts, `pausedOf`); the entries they add copy the pause.  The
// rule covers every step; what pausing does to them is Tasks' (tasks.ts,
// `pausedOf`).  `queue` absent: a step in the question lane (ARCHITECTURE.md,
// Questions, "A question holds back only the step that uses its answer").
// Why: a paused night or a paused add holds links added later, Resume or
// Retry on one download of a paused add doesn't slip past the add, and
// Start now, which runs beside the turns, is the one way past either; an ask
// to look up a link or walk a list does so, which its add's pause, holding
// the downloads it adds, still honors.
export const pausedBy = (task: TaskWantNow, add: Want, queue?: Want): PausedBy | undefined => {
  if (task.want === "paused" && !((task.rest ?? -1) > (task.at ?? 0))) return "task";
  const passes = (pause: Want) => task.want === "now" && (task.at ?? -1) > (pause.at ?? 0);
  const restAfter = (task.rest ?? -1) > (add.at ?? 0);
  if (add.want === "paused" && !passes(add) && !restAfter) return "add";
  if (queue?.want === "paused" && !passes(queue)) return "queue";
  return undefined;
};

// What a verb needs to know of a task.
export interface Facts {
  readonly state: TaskState;
  readonly want: TaskWant; // its own, `go` when none was written
  readonly pausedBy: PausedBy | undefined;
  readonly failure: string | undefined; // the failure's code, when it failed
  // It reads an older profile or defaults version that would change a
  // choice still editable on it; worked out only where a verb needs it.
  readonly older?: boolean;
  // The hold its waiting step meets is one Try now passes (a backoff or a
  // cooldown on an anonymous step); worked out only where a verb needs it.
  readonly tryable?: boolean;
  // The sites whose closing holds it back from the person's account there,
  // which Try now passes only on their yes; worked out as `tryable` is.
  readonly asAccount?: ReadonlyArray<string>;
  // The sign-ins it asks the person about before it goes out with them
  // (spending.ts), by their names; worked out as `tryable` is.
  readonly asked?: ReadonlyArray<string>;
  // Started, a step of its own running: it runs in its turn, and Start now
  // has nothing to move ahead; worked out only where a verb needs it.
  readonly ownStepRuns?: boolean;
  // A list's task, which makes no output of its own to make again.
  readonly list?: boolean;
  // Nothing of it began: it has no work folder, so its files can still go to
  // another folder.  Never one whose files go beside a file already made: a
  // remake, or a download run again for what it lacks.
  readonly unstarted?: boolean;
  // A look-up's task still waiting quietly for Download:
  // Remove clears it from its paste before it ends.
  readonly quiet?: boolean;
  // Unticked in its paste, which only a quiet one is.
  readonly unticked?: boolean;
  // It reads a profile of its own in place of its add's.
  readonly ownProfile?: boolean;
  // A remake of a result whose other remake hasn't ended: it can't go
  // again meanwhile, so no set counts it for Retry or Download again; worked
  // out only where a set reads the verbs.
  readonly held?: boolean;
}

export const isEnded = (s: TaskState) => s === "done" || s === "failed" || s === "cancelled";

// What a verb writes: a want, the `retry` intent, the move to the current
// versions (`versions: {to}`, up to the pin the reader was shown), Try now
// (`tryAt: now`), `retry` with the duplicates choice set to download again
// (`again`), the `inheritProfile` intent, a quiet look-up's tick
// (`ticked`), its own speed limit (`speedLimit`, which the action's slot
// carries: its call as composed writes none), its folder (`folder`, alone
// among its choices, at the action's slot too), or the task's removal.
export type Write =
  | { readonly _tag: "want"; readonly want: TaskWant }
  | { readonly _tag: "retry" }
  | { readonly _tag: "versions" }
  // `account`: with the person's account, or, asked about it first, without.
  | { readonly _tag: "tryAt"; readonly account?: boolean }
  | { readonly _tag: "again" }
  | { readonly _tag: "inheritProfile" }
  | { readonly _tag: "ticked"; readonly ticked: boolean }
  | { readonly _tag: "speedLimit" }
  | { readonly _tag: "folder" }
  | { readonly _tag: "remove" };

export interface Verb {
  readonly code: VerbCode;
  readonly write: Write;
  // Deletes something, as the one judgment of which writes delete says
  // (deletes.ts): its actions say so (`deletes`), and the core marks one
  // that reaches more than one task `confirm`, and Remove of one that failed
  // and would lose what it had downloaded.
  readonly deletes: boolean;
  // Moves a waiting task on: what a hold waiting on that task offers.
  readonly moves?: true;
  // Every client asks the person first, though it deletes nothing.
  readonly confirm?: true;
  // The value its call leaves to the person (contract `Slot`), at this
  // path of the call, which the call as composed lacks.
  readonly slots?: ReadonlyArray<{
    readonly at: ReadonlyArray<string | number>;
    readonly need: string;
  }>;
  readonly applies: (f: Facts) => boolean;
}

// Cancelled while its files move: it ends cancelled once they have, and
// no verb or write changes that.
export const isCancelling = (f: Pick<Facts, "state" | "want">) =>
  !isEnded(f.state) && f.want === "cancelled";
// A task whose end isn't decided yet: what every verb and write for an
// unended task needs.
export const live = (f: Pick<Facts, "state" | "want">) => !isEnded(f.state) && !isCancelling(f);
const want = (w: TaskWant): Write => ({ _tag: "want", want: w });

// Each verb once, in the order a client lists them.  Seed again joins with
// torrents.
const defs = [
  {
    code: "pause",
    write: want("paused"),
    applies: (f) => live(f) && (f.want === "go" || f.want === "now"),
  },
  {
    code: "resume",
    write: want("go"),
    moves: true,
    applies: (f) => live(f) && f.want === "paused",
  },
  {
    code: "start_now",
    write: want("now"),
    moves: true,
    applies: (f) =>
      live(f) &&
      f.ownStepRuns !== true &&
      (f.want !== "now" || f.pausedBy === "add" || f.pausedBy === "queue"),
  },
  {
    code: "back_in_line",
    write: want("go"),
    applies: (f) => live(f) && f.want === "now",
  },
  {
    code: "try_now",
    write: { _tag: "tryAt" },
    moves: true,
    applies: (f) => live(f) && f.tryable === true,
  },
  {
    code: "try_with_account",
    write: { _tag: "tryAt", account: true },
    moves: true,
    confirm: true,
    applies: (f) => live(f) && (f.asAccount?.length ?? 0) > 0,
  },
  {
    code: "try_without_account",
    write: { _tag: "tryAt", account: false },
    moves: true,
    applies: (f) => live(f) && (f.asked?.length ?? 0) > 0,
  },
  // A task still looked up is never cancelled: it would stay quiet, in no
  // section, and its Remove already clears it from its paste.
  {
    code: "cancel",
    write: want("cancelled"),
    applies: (f) => live(f) && f.quiet !== true,
  },
  {
    code: "retry",
    write: { _tag: "retry" },
    applies: (f) =>
      f.held !== true &&
      ((f.state === "failed" && f.failure !== "gone") || f.state === "cancelled"),
  },
  {
    code: "check_again",
    write: { _tag: "retry" },
    applies: (f) => f.held !== true && f.state === "failed" && f.failure === "gone",
  },
  // What a done task made is fixed as delivered; this makes it again.
  {
    code: "download_again",
    write: { _tag: "again" },
    applies: (f) => f.held !== true && f.state === "done" && f.list !== true,
  },
  {
    code: "current_versions",
    write: { _tag: "versions" },
    applies: (f) => live(f) && f.older === true,
  },
  // Its own speed limit, or none, which the person gives at the action's
  // slot; a paste's look-up downloads nothing to limit.
  {
    code: "limit_speed",
    write: { _tag: "speedLimit" },
    slots: [{ at: ["batch", 0, "patch", "speedLimit"], need: "byteRate" }],
    applies: (f) => live(f) && f.quiet !== true,
  },
  // The folder it is saved to, which the person gives at the action's slot.  A
  // list still walked takes it for what it adds; a download that began keeps
  // its own, which only Start over would change.
  {
    code: "change_folder",
    write: { _tag: "folder" },
    slots: [{ at: ["batch", 0, "patch", "choices", "folder"], need: "folder" }],
    applies: (f) => live(f) && f.quiet !== true && (f.list === true || f.unstarted === true),
  },
  // A profile of its own, which a list's answer or an edit gave a task, goes
  // back to its list's, else its add's.
  {
    code: "inherit_profile",
    write: { _tag: "inheritProfile" },
    applies: (f) => f.ownProfile === true,
  },
  {
    code: "tick",
    write: { _tag: "ticked", ticked: true },
    applies: (f) => f.quiet === true && f.unticked === true,
  },
  {
    code: "untick",
    write: { _tag: "ticked", ticked: false },
    applies: (f) => f.quiet === true && f.unticked !== true,
  },
  {
    code: "remove",
    write: { _tag: "remove" },
    applies: (f) => isEnded(f.state) || f.quiet === true,
  },
] as const satisfies ReadonlyArray<{
  readonly code: string;
  readonly write: Write;
  readonly moves?: true;
  readonly confirm?: true;
  readonly slots?: ReadonlyArray<{
    readonly at: ReadonlyArray<string | number>;
    readonly need: string;
  }>;
  readonly applies: (f: Facts) => boolean;
}>;
type Defs = typeof defs;

// A verb's write as the call that sends it, so the one judgment of which
// writes delete (deletes.ts) reads it as it reads any other.  It must mirror
// what `patchOf` in tasks.ts sends (only `want` and `remove` reach the
// judgment today), which the check over real task records in tasks.test.ts
// guards.
const callOf = (w: Write): WriteCall => {
  const ref = { _tag: "task", id: "" };
  switch (w._tag) {
    case "remove":
      return { method: "remove", payload: { batch: [{ ref }] } };
    case "want":
      return { method: "edit", payload: { batch: [{ ref, patch: { want: w.want } }] } };
    default:
      return { method: "edit", payload: { batch: [{ ref, patch: {} }] } };
  }
};
export const verbs: ReadonlyArray<Verb> = defs.map((d) => ({
  ...d,
  deletes: deletingParts(callOf(d.write)).length > 0,
}));
export type VerbCode = Defs[number]["code"];

export const verbsFor = (f: Facts): ReadonlyArray<Verb> => verbs.filter((v) => v.applies(f));
export const verbOf = (code: string): Verb | undefined => verbs.find((v) => v.code === code);

// A machine-wide limit on heavy local work on a Mac, or a machine that opts
// in (below): type checks, test runs
// and VM starts.  However many agent sessions wake at once (a lid opened,
// a reboot), at most `ARROXY_HEAVY_SLOTS` (2) such jobs run, a small one
// (`--small`: one package's type check, one test file) taking half a slot, and a
// timing run (`--timing`) all of them, so nothing beside it changes its numbers.
// (A checkout from before sizes takes that for one slot, and may run beside it.)  A
// job starts only while the 1-minute load average is at most
// `ARROXY_HEAVY_LOAD` (18 on a Mac, 12 elsewhere) and at least
// `ARROXY_HEAVY_MEMORY` (15) percent of the memory is available.  A waiting
// job says what it waits for.
//
//   node scripts/heavy.ts run [--label <what>] [--small | --short | --timing] [--first] -- <program> [args…]   run it in a slot
//   node scripts/heavy.ts take --pid <pid> [--label <what>] [--small | --timing] [--first]   wait for a slot, then leave it held by <pid>; prints its ticket.  Stops waiting if <pid> ends
//   node scripts/heavy.ts pass <ticket> --pid <pid>             hand a held slot to <pid>; prints its new ticket
//   node scripts/heavy.ts give <ticket>                         free a ticket `take` printed
//   node scripts/heavy.ts status                                who holds the slots and who waits
//
// The type-check scripts take a slot through `run`, vitest in its global
// setup (heavy.setup.ts), `pnpm land` around its local checks, `pnpm red`
// around both its halves, and scripts whose work runs in a VM or the Linux dev
// sandbox, where this can't see the machine, through `take`: they hold the slot
// until they end or call `give`.
//
// What callers rely on:
// - Off a Mac's own system it does nothing (on Linux, on Windows, inside a
//   VM), unless the machine opts in with a file named `on` in its tickets'
//   folder: one where several agent sessions share the CPUs, such as a Linux
//   VM agents code on.  In CI (`CI` set) it does nothing even then, so a
//   runner's throughput never changes.  A file, not a variable, as the opt-in:
//   it holds for every process on the machine, whatever environment the
//   agent's harness gives its shells, and a runner, built fresh, never has it.
// - Re-entrant: a job's children (`pnpm land` → `pnpm check:static` → `tsc`)
//   find its ticket in `ARROXY_HEAVY_HOLDER` and run in its slot.
// - A slot whose holder died (a crash, `kill`, a reboot) is free: a ticket
//   names its holder's PID and start time, and a ticket whose process is gone
//   or started at another time is removed by whoever reads it next.
// - Slots go first come, first served, but for two sorts of job, which pass the
//   jobs that wait, never one that runs.  One goes first (`--first`, or
//   `ARROXY_HEAVY_FIRST=1` for all a script starts), such as a release's.  The
//   other is short (`--short`): it promises to end within 30 seconds, takes half a
//   slot, and passes none that goes first.  While one job waits at the front, at
//   most `SHORT_IN_A_ROW` short ones pass it, so it is never starved.  A small job
//   passes no one.
// - A timing run needs every slot, so a job that holds one for long, such as a
//   virtual machine's, would keep the whole line idle behind it.  While a job that
//   started before a timing run could stands in its way for over `LONG_MS`, the
//   jobs behind the timing run go past it.  Once that job ends none does, and the
//   timing run starts when those that run have ended.  A job that went past it
//   lets no other past, so there is an end to it.
// - A short job that still runs after 60 seconds is stopped, with every process it
//   started and still has, and `run` exits with `STOPPED` and says that the line stopped it, so
//   no one reads it as the job's own failure.
// - A job that runs and was seen to do no work for 10 minutes is named so by `status`
//   and to those that wait: it may hang.  Whoever waits or asks for `status` looks, so
//   the first look alone never says it.  Nothing stops it, and what it does in a VM or the
//   sandbox can't be seen from here.
//
// The tickets are files in ~/.local/state/arroxy-heavy (`ARROXY_HEAVY_DIR`),
// beside the opt-in.  Taking one follows
// Lamport's bakery: a taker raises a flag in `choosing/`, numbers its ticket
// one past the highest in `tickets/`, then lowers the flag; a waiter reads
// the flags first, waits while one is raised, and only then counts the
// tickets ordered before its own (number, then PID and start time).  So two
// takers that number at once are both counted by each other, and no more
// than the limit ever run, without a lock that a dead process could leave
// held.
//
// A job that goes first comes before tickets lower than its own, whose jobs
// may already run, so a job that starts says so by a mark in `running/`, named
// for its place in line.  It writes the mark, then reads the tickets again and
// takes the mark back if a job that goes first came in between; such a job
// writes its ticket before it reads the marks, so one of the two always sees
// the other.  A checkout from before the marks counts every ticket lower than
// its own as one whole slot; its tickets say no size, and a job goes first
// only once none of them is ahead, or each could wait for the other.
//
// A short job goes first by the same word in its ticket, and takes the word back
// while it may pass no one.  So every checkout, one from before short jobs too,
// reads the same order from the tickets, and no two wait for each other.  What has
// passed the job at the front is counted by files in `passed/`, each made by one
// short job alone.

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { launch } from "./launch.ts";

/** The variable that hands a slot's ticket to the holder's children. */
export const HOLDER = "ARROXY_HEAVY_HOLDER";
/** A waiter's own ticket was given away or removed, or the process it waits for has ended: it stops. */
class Gone extends Error {}

/** How long a waiter sleeps between reads of the tickets and the load. */
export const POLL_MS = 3_000;
/** How long a waiter sleeps while another taker numbers its ticket. */
const CHOOSING_MS = 100;
/** A waiter repeats what it waits for this often, so a long wait shows it is alive. */
const REPEAT_MS = 60_000;

/** How many short jobs in a row may pass the one that waits at the front. */
const SHORT_IN_A_ROW = 3;

/** How long a job runs before those behind a timing run that waits for its slot go past that run. */
const LONG_MS = 5 * 60_000;
/** When a short job that still runs is stopped, and how long its processes then have to end. */
const SHORT_LIMIT_MS = 60_000;
const SHORT_GRACE_MS = 5_000;
/** What `run` exits with for a short job the line stopped, as `timeout` does. */
export const STOPPED = 124;
/** How often who runs is looked at for work done, and when one is said to do none. */
const WORK_EVERY_MS = 60_000;
const NO_WORK_MS = 10 * 60_000;
/** After as long without a look, such as a night's sleep, a job's time without work starts anew. */
const LOOK_GAP_MS = 30 * 60_000;
/** The seconds of CPU between two looks that count as work: a process that only waits uses a little. */
const WORK_S = 1;

/** Each process's parent, and the seconds of CPU it has used. */
type Processes = ReadonlyMap<number, { readonly parent: number; readonly cpu: number }>;

/** `pid`, if it runs, and all it started, and they did, that they still have. */
const familyOf = (processes: Processes, pid: number): number[] => {
  const family = processes.has(pid) ? [pid] : [];
  // A process's children are added behind it, and looked at in their turn.
  for (const parent of family)
    for (const [child, p] of processes)
      if (p.parent === parent && child !== parent) family.push(child);
  return family;
};

/** What the limit reads and does beyond its own folder; the tests give their own. */
export interface World {
  /** The folder holding `choosing/` and `tickets/`. */
  readonly dir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  /** Whether this is a virtual machine. */
  readonly inVm: () => boolean;
  /** The 1-minute load average. */
  readonly load: () => number;
  /** How much of the memory is available, in percent. */
  readonly memory: () => number;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  /** The start time, in whole seconds, of each of `pids` that runs; one that doesn't is left out. */
  readonly starts: (pids: ReadonlyArray<number>) => ReadonlyMap<number, number>;
  readonly processes: () => Processes;
  /** This process's PID and working folder. */
  readonly pid: number;
  readonly cwd: string;
  readonly say: (line: string) => void;
}

/** What a job asks for: half a slot or all of them rather than one, and to pass the jobs that wait. */
export interface Ask {
  readonly small?: boolean;
  /** Half a slot, passing the jobs that wait as far as a short job may; `runIn` holds it to its time. */
  readonly short?: boolean;
  /** Every slot, so the job runs alone. */
  readonly timing?: boolean;
  readonly first?: boolean;
  /** The process the slot is for, if not this one: once it has ended, the wait stops with an error. */
  readonly pid?: number;
}

/** A slot held: its ticket's name, and how to free it or hand it to another process. */
export interface Slot {
  readonly ticket: string;
  /** Frees the slot; freeing it again does nothing. */
  readonly release: () => void;
  /** Hands the slot to `pid`, which must run, and returns the ticket's new name. */
  readonly pass: (pid: number) => string;
}

/**
 * A ticket read from its name and file.  Its place is its number, then its
 * taker's PID and start time, which never change; its holder (`pid`,
 * `start`) is its taker until `pass` names another.
 */
interface Ticket {
  readonly name: string;
  /** Its name without a later holder: the name of its mark in `running/`. */
  readonly place: string;
  /** In half slots; undefined for a checkout that knows no sizes, whose jobs take a whole one. */
  readonly halves: number | undefined;
  readonly first: boolean;
  /** A short job, whether or not it goes first now. */
  readonly short: boolean;
  readonly timing: boolean;
  /** A timing run that counts every job that runs, as `aheadOf` does: only such a one can be gone past. */
  readonly countsAll: boolean;
  readonly seq: number;
  readonly takerPid: number;
  readonly takerStart: number;
  readonly pid: number;
  readonly start: number;
  readonly label: string;
  readonly cwd: string;
  readonly since: number;
}

/** How far, in seconds, a holder's start as ps reads it now may be from its ticket's and still be it. */
const START_SLACK_S = 2;

/** `<number>-<taker pid>-<taker start>`, then `-<holder pid>-<holder start>` once passed. */
const NAME = /^(\d+)-(\d+)-(\d+)(?:-(\d+)-(\d+))?$/;

/** The file in the tickets' folder by which a machine other than a Mac's own system opts in to the limit. */
export const OPT_IN = "on";

/** Whether the limit is off here: in CI, and anywhere but a Mac's own system that hasn't opted in (`OPT_IN`). */
export const off = (w: World): boolean =>
  (w.env["CI"] ?? "") !== "" ||
  ((w.platform !== "darwin" || w.inVm()) && !fs.existsSync(join(w.dir, OPT_IN)));

const setting = (w: World, name: string, fallback: number): number => {
  const raw = w.env[name];
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const older = (a: Ticket, b: Ticket): boolean =>
  a.seq !== b.seq
    ? a.seq < b.seq
    : a.takerPid !== b.takerPid
      ? a.takerPid < b.takerPid
      : a.takerStart < b.takerStart;

/** Whether `t` goes before the jobs that wait: it asked to, and no ticket without a size is ahead of it. */
const passes = (t: Ticket, all: ReadonlyArray<Ticket>): boolean =>
  t.first && !all.some((o) => o.halves === undefined && older(o, t));

/** `all` in the order their jobs start. */
const inLine = (all: ReadonlyArray<Ticket>): Ticket[] =>
  all.toSorted((a, b) => Number(passes(b, all)) - Number(passes(a, all)) || (older(a, b) ? -1 : 1));

const readTickets = (w: World, folder: string): Ticket[] => {
  let names: string[];
  try {
    names = fs.readdirSync(join(w.dir, folder));
  } catch {
    return [];
  }
  const read: Ticket[] = [];
  for (const name of names) {
    const m = NAME.exec(name);
    if (m === null) continue;
    let about: Partial<Ticket> = {};
    try {
      about = JSON.parse(fs.readFileSync(join(w.dir, folder, name), "utf8") || "{}");
    } catch {
      // Gone since the listing, or not yet written: its name says enough.
    }
    read.push({
      name,
      place: `${m[1]}-${m[2]}-${m[3]}`,
      halves: about.halves,
      first: about.first ?? false,
      short: about.short ?? false,
      timing: about.timing ?? false,
      countsAll: about.countsAll ?? false,
      seq: Number(m[1]),
      takerPid: Number(m[2]),
      takerStart: Number(m[3]),
      pid: Number(m[4] ?? m[2]),
      start: Number(m[5] ?? m[3]),
      label: about.label ?? "?",
      cwd: about.cwd ?? "?",
      since: about.since ?? 0,
    });
  }
  return read;
};

/** The tickets in `folder` whose holders run; the others are removed. */
const live = (w: World, folder: string): Ticket[] => {
  const all = readTickets(w, folder);
  const starts = w.starts([...new Set(all.map((t) => t.pid))]);
  return all.filter((t) => {
    // Within a second or two: on Linux ps derives a start from the boot time,
    // which moves when the clock is stepped (NTP, a VM resumed).
    const s = starts.get(t.pid);
    if (s !== undefined && Math.abs(s - t.start) <= START_SLACK_S) return true;
    fs.rmSync(join(w.dir, folder, t.name), { force: true });
    return false;
  });
};

/**
 * The folder of the marks of the jobs that run.  A mark whose ticket is gone
 * counts for nothing, so one a crash left behind stays: who finds a ticket's
 * holder gone may have read its name just before it was passed on, and would
 * take the mark of a job that runs.  The next job to take a slot clears the
 * marks a day old (`sweep`).
 */
const RUNNING = "running";
const DAY_MS = 24 * 60 * 60_000;

/** The folder of what has passed the job at the front: `<its place>.<1 to SHORT_IN_A_ROW>`. */
const PASSED = "passed";

/**
 * Removes the marks over a day old that have no ticket: a job that becomes
 * another program, as sbx-test.sh does, frees its slot by its end alone and
 * leaves its mark, and every waiter lists them all at each look.  So too what
 * passed a job that no longer has a ticket.
 */
const sweep = (w: World): void => {
  try {
    // Removes the tickets of ended jobs.  The places are read afresh after the
    // marks, not taken from its answer, which can miss a ticket just handed on.
    live(w, "tickets");
    const marks = [...marked(w)];
    const places = new Set(readTickets(w, "tickets").map((t) => t.place));
    for (const name of marks) {
      if (places.has(name)) continue;
      const mark = join(w.dir, RUNNING, name);
      const at = fs.statSync(mark, { throwIfNoEntry: false })?.mtimeMs;
      if (at !== undefined && w.now() - at > DAY_MS) fs.rmSync(mark, { force: true });
    }
    for (const name of fs.readdirSync(join(w.dir, PASSED)))
      if (!places.has(name.replace(/\.\d+$/, "")))
        fs.rmSync(join(w.dir, PASSED, name), { force: true });
  } catch {
    // A later job clears them.
  }
};

/** The places of the jobs that run, as far as they say so. */
const marked = (w: World): ReadonlySet<string> => {
  try {
    return new Set(fs.readdirSync(join(w.dir, RUNNING)));
  } catch {
    return new Set();
  }
};

/** When the job at `place` started; undefined when it doesn't run. */
const startOf = (w: World, place: string): number | undefined => {
  try {
    const mark = join(w.dir, RUNNING, place);
    // A mark of a checkout that wrote no time in it has the file's own.
    const said = fs.readFileSync(mark, "utf8");
    return said === "" ? fs.statSync(mark).mtimeMs : Number(said);
  } catch {
    return undefined;
  }
};

/**
 * The jobs whose turn comes, in the order they start: `all` but the timing runs
 * that can't start for a long job, which the others go past.  A long job is one
 * that a timing run found running, never one that went past it.
 */
const takingTurns = (w: World, all: ReadonlyArray<Ticket>): Ticket[] => {
  const runs = all.flatMap((t) => {
    const start = startOf(w, t.place);
    return start === undefined ? [] : [{ t, start }];
  });
  const stuck = (t: Ticket) =>
    t.countsAll &&
    !runs.some((r) => r.t.name === t.name) &&
    runs.some(
      (r) =>
        w.now() - r.start > LONG_MS && (t.first ? r.start < t.since : r.t.first || older(r.t, t)),
    );
  return inLine(all).filter((t) => !stuck(t));
};

/**
 * The tickets `mine` waits behind: each that comes before it in line, and each
 * older one that runs, which a job that goes first would otherwise pass.  A
 * younger one that runs counted `mine` and found room beside it, so it needn't
 * be counted, and mustn't: with more slots of its own (`ARROXY_HEAVY_SLOTS`) it
 * may find room `mine` hasn't, and a row of such jobs would keep `mine` waiting
 * for ever.  Unless a younger job that goes first has passed `mine` since: it
 * took the room those had left, so every job that runs counts then.  And for a
 * short one and a timing run always: a younger job may have started while it
 * stood back.
 */
const aheadOf = (w: World, mine: Ticket, all: ReadonlyArray<Ticket>): Ticket[] => {
  const runs = marked(w);
  const turns = takingTurns(w, all);
  // A timing run that is stuck itself keeps its place.
  const line = turns.some((t) => t.name === mine.name) ? turns : inLine(all);
  const at = line.findIndex((t) => t.name === mine.name);
  const passed =
    mine.short || mine.timing || line.slice(0, Math.max(at, 0)).some((t) => older(mine, t));
  // Not `mine` itself, which has its mark once it is about to start.
  return line.filter(
    (t, i) => i < at || (i > at && (passed || older(t, mine)) && runs.has(t.place)),
  );
};

const halvesOf = (tickets: ReadonlyArray<Ticket>): number =>
  tickets.reduce((n, t) => n + (t.halves ?? 2), 0);

/** The job at the front of those `mine`, a short one, would pass; none where it passes no one. */
const frontOf = (w: World, mine: Ticket, all: ReadonlyArray<Ticket>): Ticket | undefined => {
  const runs = marked(w);
  return takingTurns(w, all)
    .filter((t) => !t.short && !t.first && !runs.has(t.place) && older(t, mine))
    .toSorted((a, b) => (older(a, b) ? -1 : 1))[0];
};

const passings = (w: World, front: Ticket): string[] =>
  Array.from({ length: SHORT_IN_A_ROW }, (_, i) => join(w.dir, PASSED, `${front.place}.${i + 1}`));

/** Whether `mine`, a short job, may go before the jobs that wait now. */
const mayPass = (w: World, mine: Ticket, all: ReadonlyArray<Ticket>): boolean => {
  const runs = marked(w);
  if (takingTurns(w, all).some((t) => t.first && !t.short && !runs.has(t.place))) return false;
  const front = frontOf(w, mine, all);
  return front === undefined || passings(w, front).some((f) => !fs.existsSync(f));
};

/** Counts one more short job as passing `front`, and returns the file that says so; undefined once enough have. */
const countPassing = (w: World, front: Ticket): string | undefined =>
  passings(w, front).find((f) => {
    try {
      fs.writeFileSync(f, "", { flag: "wx" });
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw e;
    }
  });

/** Writes `path` whole or not at all, for those that read it meanwhile. */
const writeWhole = (path: string, text: string): void => {
  const part = `${path}.${process.pid}.part`;
  fs.writeFileSync(part, text);
  fs.renameSync(part, path);
};

/** The CPU a job that runs had used, by its place, and when it was last seen to have done work. */
type Work = Readonly<Record<string, { readonly cpu: number; readonly at: number }>>;

/**
 * What each job that runs has done, looked at anew at most once a minute by whoever
 * asks first.  A job's CPU is its holder's and that of all it started and still has.
 */
const workOf = (w: World, all: ReadonlyArray<Ticket>): Work => {
  const kept = join(w.dir, "work.json");
  let was: { readonly at: number; readonly jobs: Work } = { at: -Infinity, jobs: {} };
  try {
    was = JSON.parse(fs.readFileSync(kept, "utf8"));
  } catch {
    // Never looked at yet.
  }
  const now = w.now();
  if (now - was.at < WORK_EVERY_MS) return was.jobs;
  try {
    const processes = w.processes();
    const runs = marked(w);
    const jobs: Record<string, Work[string]> = {};
    for (const t of all.filter((o) => runs.has(o.place))) {
      const cpu = familyOf(processes, t.pid).reduce(
        (sum, pid) => sum + (processes.get(pid)?.cpu ?? 0),
        0,
      );
      const before = was.jobs[t.place];
      // Less than before: a process of the job has ended, which is work too.
      jobs[t.place] =
        before !== undefined &&
        now - was.at < LOOK_GAP_MS &&
        cpu >= before.cpu &&
        cpu - before.cpu < WORK_S
          ? before
          : { cpu, at: now };
    }
    writeWhole(kept, JSON.stringify({ at: now, jobs }));
    return jobs;
  } catch {
    // What a job does is only told, so a look that fails holds nothing up.
    return was.jobs;
  }
};

const describe = (w: World, t: Ticket, work: Work): string => {
  const minutes = (since: number) => Math.round((w.now() - since) / 60_000);
  const at = work[t.place]?.at;
  const idle = at !== undefined && w.now() - at >= NO_WORK_MS;
  return `${t.label} in ${basename(t.cwd)} (pid ${t.pid}, ${minutes(t.since)} min${idle ? `, no work for ${minutes(at)} min` : ""})`;
};

/**
 * Waits for a slot, half of one or all of them, and takes it, for `label` (what the job
 * is, as `status` shows it), held by this process until `release` or its end.  Undefined,
 * at once, where the limit is off or this process already runs in a slot
 * (`HOLDER` names a ticket that is still held); otherwise it also sets
 * `HOLDER` in `w.env`, so children run in the slot.
 */
export const take = async (w: World, label: string, ask: Ask = {}): Promise<Slot | undefined> => {
  if (off(w)) return undefined;
  const inherited = w.env[HOLDER];
  if (inherited !== undefined && live(w, "tickets").some((t) => t.name === inherited))
    return undefined;
  const slots = Math.floor(setting(w, "ARROXY_HEAVY_SLOTS", 2));
  const maxLoad = setting(w, "ARROXY_HEAVY_LOAD", w.platform === "darwin" ? 18 : 12);
  const minMemory = setting(w, "ARROXY_HEAVY_MEMORY", 15);
  const timing = ask.timing === true;
  if (timing && (ask.small === true || ask.short === true))
    throw new Error("heavy: a timing run takes every slot, so it is neither small nor short");
  const halves = timing ? slots * 2 : ask.small === true || ask.short === true ? 1 : 2;
  let first = ask.first === true || w.env["ARROXY_HEAVY_FIRST"] === "1";
  // One that goes first passes all that wait already.
  const short = ask.short === true && !first;
  const choosing = join(w.dir, "choosing");
  const tickets = join(w.dir, "tickets");
  const running = join(w.dir, RUNNING);
  const start = w.starts([w.pid]).get(w.pid);
  if (start === undefined) throw new Error(`heavy: can't read the start time of pid ${w.pid}`);
  const id = `${w.pid}-${start}`;
  const flag = join(choosing, `0-${id}`);
  const write = ({ name, since }: Ticket, first: boolean) =>
    writeWhole(
      join(tickets, name),
      JSON.stringify({ label, cwd: w.cwd, since, halves, first, short, timing, countsAll: timing }),
    );
  let mine: Ticket;
  try {
    fs.mkdirSync(choosing, { recursive: true });
    fs.mkdirSync(tickets, { recursive: true });
    fs.mkdirSync(running, { recursive: true });
    fs.mkdirSync(join(w.dir, PASSED), { recursive: true });
    sweep(w);
    fs.writeFileSync(flag, "");
    const seq = 1 + Math.max(0, ...readTickets(w, "tickets").map((t) => t.seq));
    mine = {
      name: `${seq}-${id}`,
      place: `${seq}-${id}`,
      halves,
      first,
      short,
      timing,
      countsAll: timing,
      seq,
      takerPid: w.pid,
      takerStart: start,
      pid: w.pid,
      start,
      label,
      cwd: w.cwd,
      since: w.now(),
    };
    write(mine, first);
  } catch (e) {
    // A folder this process may not write, such as a sandboxed session's:
    // the job runs, as it did before the limit.
    w.say(`${label} runs without a heavy-work slot: ${(e as Error).message}`);
    return undefined;
  } finally {
    fs.rmSync(flag, { force: true });
  }
  const mark = join(running, mine.place);
  let said = "";
  let saidAt = 0;
  for (;;) {
    let all: Ticket[];
    let ahead: Ticket[];
    try {
      if (live(w, "choosing").length > 0) {
        await w.sleep(CHOOSING_MS);
        continue;
      }
      all = live(w, "tickets");
      if (!all.some((t) => t.name === mine.name))
        throw new Gone(`heavy: ticket ${mine.name} vanished while it waited`);
      if (ask.pid !== undefined && !w.starts([ask.pid]).has(ask.pid)) {
        fs.rmSync(join(tickets, mine.name), { force: true });
        throw new Gone(`heavy: pid ${ask.pid}, for which ${label} waited, has ended`);
      }
      if (short && mayPass(w, mine, all) !== first) {
        first = !first;
        write(mine, first);
        continue;
      }
      ahead = aheadOf(w, mine, all);
    } catch (e) {
      if (e instanceof Gone) throw e;
      // Who holds what can't be read now: wait, rather than run unlimited.
      w.say(`${label} waits: ${(e as Error).message}`);
      await w.sleep(POLL_MS);
      continue;
    }
    let kind: string;
    let why: string;
    if (halvesOf(ahead) + halves > slots * 2) {
      const runs = marked(w);
      const holders = ahead.filter((t) => runs.has(t.place) || t.halves === undefined);
      const waiting = ahead.length - holders.length;
      const work = workOf(w, all);
      kind = `slots ${ahead.map((t) => t.name).join(" ")}`;
      why = `${label} waits for a heavy-work slot, ${slots} in all: ${[
        ...holders.map((t) => describe(w, t, work)),
        ...(waiting > 0 ? [`${waiting} waiting ahead`] : []),
      ].join(", ")} (node scripts/heavy.ts status)`;
    } else {
      const load = w.load();
      const memory = w.memory();
      if (load <= maxLoad && memory >= minMemory) {
        const front = short && first ? frontOf(w, mine, all) : undefined;
        const passing = front === undefined ? undefined : countPassing(w, front);
        // Others passed it meanwhile, as many as may.
        if (front !== undefined && passing === undefined) continue;
        fs.writeFileSync(mark, String(w.now()));
        // Read again now that the mark is there: a job that goes first and came
        // in between either sees it, or is seen here.
        const still = halvesOf(aheadOf(w, mine, readTickets(w, "tickets"))) + halves <= slots * 2;
        if (still) break;
        fs.rmSync(mark, { force: true });
        if (passing !== undefined) fs.rmSync(passing, { force: true });
        await w.sleep(POLL_MS);
        continue;
      }
      if (load > maxLoad) {
        kind = "load";
        why = `${label} waits for this machine's load to fall: its 1-minute load average is ${load.toFixed(1)}, over ${maxLoad} (ARROXY_HEAVY_LOAD)`;
      } else {
        kind = "memory";
        why = `${label} waits for memory: ${Math.round(memory)}% of it is available, under ${minMemory}% (ARROXY_HEAVY_MEMORY)`;
      }
    }
    if (kind !== said || w.now() - saidAt >= REPEAT_MS) {
      w.say(why);
      said = kind;
      saidAt = w.now();
    }
    await w.sleep(POLL_MS);
  }
  if (said !== "") w.say(`${label} took a heavy-work slot`);
  let name = mine.name;
  w.env[HOLDER] = name;
  return {
    get ticket() {
      return name;
    },
    release: () => {
      fs.rmSync(join(tickets, name), { force: true });
      fs.rmSync(mark, { force: true });
      if (w.env[HOLDER] === name) delete w.env[HOLDER];
    },
    pass: (pid) => {
      const next = pass(w, name, pid);
      if (w.env[HOLDER] === name) w.env[HOLDER] = next;
      name = next;
      return name;
    },
  };
};

/**
 * Hands the slot of ticket `name` to `pid`, which must run, keeping its place:
 * the slot is then free when `pid` ends.  Returns the ticket's new name.
 */
export const pass = (w: World, name: string, pid: number): string => {
  const m = NAME.exec(name);
  if (m === null) throw new Error(`heavy: ${name} isn't a ticket`);
  const s = w.starts([pid]).get(pid);
  if (s === undefined) throw new Error(`heavy: pid ${pid} doesn't run`);
  const next = `${m[1]}-${m[2]}-${m[3]}-${pid}-${s}`;
  fs.renameSync(join(w.dir, "tickets", name), join(w.dir, "tickets", next));
  return next;
};

/** Frees the ticket `name` (one `take` printed), whoever holds it; a ticket already gone is left so. */
export const give = (w: World, name: string): void => {
  const m = NAME.exec(name);
  if (m === null) throw new Error(`heavy: ${name} isn't a ticket`);
  fs.rmSync(join(w.dir, "tickets", name), { force: true });
  fs.rmSync(join(w.dir, RUNNING, `${m[1]}-${m[2]}-${m[3]}`), { force: true });
};

/** Ends `pid` and all it started: asked to, then, those left after `SHORT_GRACE_MS`, killed. */
const endFamily = async (pid: number): Promise<void> => {
  const family = familyOf(psProcesses(), pid);
  const left = (signal: NodeJS.Signals | 0) =>
    family.filter((p) => {
      try {
        return process.kill(p, signal);
      } catch {
        return false; // it has ended
      }
    });
  left("SIGTERM");
  for (const until = Date.now() + SHORT_GRACE_MS; left(0).length > 0 && Date.now() < until;)
    await new Promise((r) => setTimeout(r, 100));
  left("SIGKILL");
};

/**
 * Runs `program` in `slot`, freed at its end, on this process's own input and
 * output, and resolves to its exit code.  A signal that ends this process goes
 * to the program, so none runs on outside its slot.  `short` names a short job:
 * one that still runs after `limitMs` is stopped, which `STOPPED` says.
 */
export const runIn = (
  slot: Slot | undefined,
  program: string,
  args: ReadonlyArray<string>,
  short?: string,
  limitMs = SHORT_LIMIT_MS,
): Promise<number> =>
  new Promise((resolve) => {
    const l = launch(program, args);
    // Held to its time only in a slot of its own.
    const held = short !== undefined && slot !== undefined && process.platform !== "win32";
    const child = spawn(l.file, [...l.args], { stdio: "inherit", shell: l.shell });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
      process.on(signal, () => child.kill(signal));
    const end = (code: number) => {
      clearTimeout(limit);
      slot?.release();
      resolve(code);
    };
    let stopped = false;
    const limit = held
      ? setTimeout(async () => {
          stopped = true;
          if (child.pid !== undefined) await endFamily(child.pid);
          console.error(
            `heavy: stopped by the line, not failed: ${short} still ran after ${limitMs / 1000} s, and --short promises 30. Run it without --short.`,
          );
          end(STOPPED);
        }, limitMs)
      : undefined;
    child.on("error", (e) => {
      console.error(`heavy: ${program}: ${e.message}`);
      end(127);
    });
    child.on("exit", (code, signal) => {
      if (!stopped) end(code ?? (signal === null ? 1 : 128 + (os.constants.signals[signal] ?? 0)));
    });
  });

/** Who holds the slots and who waits, in order, as lines. */
export const status = (w: World): ReadonlyArray<string> => {
  if (off(w))
    return [
      "the heavy-work limit is off here (CI, or neither a Mac's own system nor a machine that opted in)",
    ];
  const slots = Math.floor(setting(w, "ARROXY_HEAVY_SLOTS", 2));
  const all = inLine(live(w, "tickets"));
  if (all.length === 0) return [`no heavy work: ${slots} slots free`];
  const runs = marked(w);
  const work = workOf(w, all);
  // A ticket with no size is of a checkout that marks nothing: it runs once
  // fewer tickets than there are slots are older than it.
  const holds = (t: Ticket) =>
    t.halves === undefined ? all.filter((o) => older(o, t)).length < slots : runs.has(t.place);
  const size = (t: Ticket) =>
    t.timing ? "timing, " : t.short ? "short, " : t.halves === 1 ? "half a slot, " : "";
  return all.map(
    (t) =>
      `${holds(t) ? "holds" : "waits"}  ${size(t)}${t.first && !t.short ? "goes first, " : ""}${describe(w, t, work)}  ticket ${t.name}`,
  );
};

/**
 * The memory available, in percent: as macOS itself reckons its pressure; on
 * Linux the least of what the kernel estimates for the machine and what is left
 * under each limit set on a group this process is in, such as a user's slice.
 * All of it where that can't be read.
 */
const availableMemory = (): number => {
  if (process.platform === "darwin") {
    const r = spawnSync("sysctl", ["-n", "kern.memorystatus_level"], { encoding: "utf8" });
    const n = Number.parseInt(r.stdout ?? "", 10);
    return Number.isFinite(n) ? n : 100;
  }
  if (process.platform !== "linux") return 100;
  const read = (path: string): string => {
    try {
      return fs.readFileSync(path, "utf8");
    } catch {
      return "";
    }
  };
  const field = (text: string, name: string): number =>
    Number(new RegExp(`^${name}:?\\s+(\\d+)`, "m").exec(text)?.[1] ?? NaN);
  const machine = read("/proc/meminfo");
  const left = [(field(machine, "MemAvailable") / field(machine, "MemTotal")) * 100];
  let group = /^0::(\/.*)$/m.exec(read("/proc/self/cgroup"))?.[1] ?? "/";
  for (; group !== "/"; group = dirname(group)) {
    const at = join("/sys/fs/cgroup", group);
    const most = Number.parseInt(read(join(at, "memory.max")), 10);
    // What the kernel gives back when memory is asked for: files it read, and
    // its own caches.
    const stat = read(join(at, "memory.stat"));
    const back = ["inactive_file", "active_file", "slab_reclaimable"].map((n) => field(stat, n));
    const used = back.reduce(
      (left, n) => left - n,
      Number.parseInt(read(join(at, "memory.current")), 10),
    );
    left.push((1 - used / most) * 100);
  }
  return Math.min(100, ...left.filter(Number.isFinite));
};

/** Start times from `ps`, which reads every PID in one call. */
const psStarts = (pids: ReadonlyArray<number>): ReadonlyMap<number, number> => {
  const found = new Map<number, number>();
  if (pids.length === 0) return found;
  const r = spawnSync("ps", ["-o", "pid=,lstart=", "-p", [process.pid, ...pids].join(",")], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  // Read as "every holder is gone", a failed ps would free every slot at
  // once, in the overload the limit is for.  (ps exits 1 when a PID it was
  // given is gone, so its status says nothing; an answer without this process,
  // which runs, is a failed one.)
  if (r.error !== undefined || r.signal !== null)
    throw new Error(`heavy: ps failed: ${r.error?.message ?? r.signal}`);
  for (const line of (r.stdout ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (m === null) continue;
    const t = Date.parse(`${m[2]} UTC`);
    if (Number.isFinite(t)) found.set(Number(m[1]), Math.floor(t / 1000));
  }
  if (!found.has(process.pid)) throw new Error("heavy: ps failed: it doesn't list this process");
  return found;
};

/** Every process's parent and CPU time from `ps`, whose `time` is `[[days-]hours:]minutes:seconds`. */
const psProcesses = (): Processes => {
  const r = spawnSync("ps", ["-axo", "pid=,ppid=,time="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, LC_ALL: "C" },
  });
  return new Map(
    (r.stdout ?? "").split("\n").flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(?:(\d+)-)?([\d:.]+)\s*$/.exec(line);
      if (m === null) return [];
      const cpu = (m[4] as string).split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
      return [[Number(m[1]), { parent: Number(m[2]), cpu: Number(m[3] ?? 0) * 86_400 + cpu }]];
    }),
  );
};

/** This Mac, or wherever the process runs. */
export const realWorld = (): World => ({
  dir: process.env["ARROXY_HEAVY_DIR"] ?? join(os.homedir(), ".local", "state", "arroxy-heavy"),
  env: process.env,
  platform: process.platform,
  inVm: () =>
    spawnSync("sysctl", ["-n", "kern.hv_vmm_present"], { encoding: "utf8" }).stdout?.trim() === "1",
  load: () => os.loadavg()[0] ?? 0,
  memory: availableMemory,
  now: Date.now,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  starts: psStarts,
  processes: psProcesses,
  pid: process.pid,
  cwd: process.cwd(),
  say: (line) => console.error(`heavy: ${line}`),
});

const USAGE = `usage:
  node scripts/heavy.ts run [--label <what>] [--small | --short | --timing] [--first] -- <program> [args…]
  node scripts/heavy.ts take --pid <pid> [--label <what>] [--small | --timing] [--first]
  node scripts/heavy.ts pass <ticket> --pid <pid>
  node scripts/heavy.ts give <ticket>
  node scripts/heavy.ts status`;

// `import.meta.main`, not argv[1] against this file: started through a
// symlinked folder (/tmp is /private/tmp on a Mac), argv[1] keeps the link,
// and `run` exited 0 without running its program.
if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      label: { type: "string" },
      pid: { type: "string" },
      small: { type: "boolean", default: false },
      short: { type: "boolean", default: false },
      timing: { type: "boolean", default: false },
      first: { type: "boolean", default: false },
    },
  });
  const { small, short, timing, first } = values;
  const ask: Ask = { small, short, timing, first };
  const [act, ...rest] = positionals;
  const w = realWorld();
  if ([small, short, timing].filter(Boolean).length > 1) {
    console.error(`heavy: a job is small, short or a timing run, not two of them\n${USAGE}`);
    process.exit(2);
  }
  if (act === "run" && rest.length > 0) {
    const [program, ...args] = rest as [string, ...string[]];
    const label = values.label ?? [program, ...args].join(" ");
    const slot = await take(w, label, ask);
    process.exit(await runIn(slot, program, args, short ? label : undefined));
    // Only `run` can hold a short job to its time.
  } else if (act === "take" && !short && rest.length === 0 && /^\d+$/.test(values.pid ?? "")) {
    const slot = await take(w, values.label ?? `pid ${values.pid}`, {
      ...ask,
      pid: Number(values.pid),
    });
    // Off here, or in a slot already: nothing to hold, so nothing to give.
    console.log(slot === undefined ? "none" : slot.pass(Number(values.pid)));
  } else if (act === "pass" && rest.length === 1 && /^\d+$/.test(values.pid ?? "")) {
    console.log(rest[0] === "none" ? "none" : pass(w, rest[0] as string, Number(values.pid)));
  } else if (act === "give" && rest.length === 1) {
    if (rest[0] !== "none") give(w, rest[0] as string);
  } else if (act === "status" && rest.length === 0) {
    console.log(status(w).join("\n"));
  } else {
    console.error(USAGE);
    process.exit(2);
  }
}

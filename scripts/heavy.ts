// A machine-wide limit on heavy local work on a Mac, or a machine that opts
// in (below): type checks, test runs
// and VM starts.  However many agent sessions wake at once (a lid opened,
// a reboot), at most `ARROXY_HEAVY_SLOTS` (2) such jobs run, and a job
// starts only while the 1-minute load average is at most `ARROXY_HEAVY_LOAD`
// (12).  A waiting job says what it waits for.
//
//   node scripts/heavy.ts run [--label <what>] -- <program> [args…]   run it in a slot
//   node scripts/heavy.ts take --pid <pid> [--label <what>]   wait for a slot, then leave it held by <pid>; prints its ticket
//   node scripts/heavy.ts pass <ticket> --pid <pid>             hand a held slot to <pid>; prints its new ticket
//   node scripts/heavy.ts give <ticket>                         free a ticket `take` printed
//   node scripts/heavy.ts status                                who holds the slots and who waits
//
// The type-check scripts take a slot through `run`, vitest in its global
// setup (heavy.setup.ts), `pnpm land` around its local checks, and scripts
// outside the repo that boot a VM through `take` and `give`.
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
// - Slots go first come, first served.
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

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { launch } from "./launch.ts";

/** The variable that hands a slot's ticket to the holder's children. */
export const HOLDER = "ARROXY_HEAVY_HOLDER";
/** How long a waiter sleeps between reads of the tickets and the load. */
export const POLL_MS = 3_000;
/** How long a waiter sleeps while another taker numbers its ticket. */
const CHOOSING_MS = 100;
/** A waiter repeats what it waits for this often, so a long wait shows it is alive. */
const REPEAT_MS = 60_000;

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
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  /** The start time, in whole seconds, of each of `pids` that runs; one that doesn't is left out. */
  readonly starts: (pids: ReadonlyArray<number>) => ReadonlyMap<number, number>;
  /** This process's PID and working folder. */
  readonly pid: number;
  readonly cwd: string;
  readonly say: (line: string) => void;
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

const before = (a: Ticket, b: Ticket): boolean =>
  a.seq !== b.seq
    ? a.seq < b.seq
    : a.takerPid !== b.takerPid
      ? a.takerPid < b.takerPid
      : a.takerStart < b.takerStart;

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
    let about: { label?: string; cwd?: string; since?: number } = {};
    try {
      about = JSON.parse(fs.readFileSync(join(w.dir, folder, name), "utf8") || "{}");
    } catch {
      // Gone since the listing, or not yet written: its name says enough.
    }
    read.push({
      name,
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

const describe = (w: World, t: Ticket): string =>
  `${t.label} in ${basename(t.cwd)} (pid ${t.pid}, ${Math.round((w.now() - t.since) / 60_000)} min)`;

/**
 * Waits for a slot and takes it, for `label` (what the job is, as `status`
 * shows it), held by this process until `release` or its end.  Undefined,
 * at once, where the limit is off or this process already runs in a slot
 * (`HOLDER` names a ticket that is still held); otherwise it also sets
 * `HOLDER` in `w.env`, so children run in the slot.
 */
export const take = async (w: World, label: string): Promise<Slot | undefined> => {
  if (off(w)) return undefined;
  const inherited = w.env[HOLDER];
  if (inherited !== undefined && live(w, "tickets").some((t) => t.name === inherited))
    return undefined;
  const slots = Math.floor(setting(w, "ARROXY_HEAVY_SLOTS", 2));
  const maxLoad = setting(w, "ARROXY_HEAVY_LOAD", 12);
  const choosing = join(w.dir, "choosing");
  const tickets = join(w.dir, "tickets");
  const start = w.starts([w.pid]).get(w.pid);
  if (start === undefined) throw new Error(`heavy: can't read the start time of pid ${w.pid}`);
  const id = `${w.pid}-${start}`;
  const flag = join(choosing, `0-${id}`);
  let mine: Ticket;
  try {
    fs.mkdirSync(choosing, { recursive: true });
    fs.mkdirSync(tickets, { recursive: true });
    fs.writeFileSync(flag, "");
    const seq = 1 + Math.max(0, ...readTickets(w, "tickets").map((t) => t.seq));
    mine = {
      name: `${seq}-${id}`,
      seq,
      takerPid: w.pid,
      takerStart: start,
      pid: w.pid,
      start,
      label,
      cwd: w.cwd,
      since: w.now(),
    };
    fs.writeFileSync(
      join(tickets, mine.name),
      JSON.stringify({ label, cwd: w.cwd, since: mine.since }),
    );
  } catch (e) {
    // A folder this process may not write, such as a sandboxed session's:
    // the job runs, as it did before the limit.
    w.say(`${label} runs without a heavy-work slot: ${(e as Error).message}`);
    return undefined;
  } finally {
    fs.rmSync(flag, { force: true });
  }
  let said = "";
  let saidAt = 0;
  for (;;) {
    let all: Ticket[];
    try {
      if (live(w, "choosing").length > 0) {
        await w.sleep(CHOOSING_MS);
        continue;
      }
      all = live(w, "tickets");
    } catch (e) {
      // Who holds what can't be read now: wait, rather than run unlimited.
      w.say(`${label} waits: ${(e as Error).message}`);
      await w.sleep(POLL_MS);
      continue;
    }
    if (!all.some((t) => t.name === mine.name))
      throw new Error(`heavy: ticket ${mine.name} vanished while it waited`);
    const ahead = all.filter((t) => before(t, mine)).sort((a, b) => (before(a, b) ? -1 : 1));
    let kind: string;
    let why: string;
    if (ahead.length >= slots) {
      const queued = ahead.length - slots;
      kind = `slots ${ahead.map((t) => t.name).join(" ")}`;
      why = `${label} waits for a heavy-work slot: ${slots} of ${slots} taken by ${ahead
        .slice(0, slots)
        .map((t) => describe(w, t))
        .join(", ")}${queued > 0 ? `; ${queued} more ahead` : ""} (node scripts/heavy.ts status)`;
    } else {
      const load = w.load();
      if (load <= maxLoad) break;
      kind = "load";
      why = `${label} waits for this machine's load to fall: its 1-minute load average is ${load.toFixed(1)}, over ${maxLoad} (ARROXY_HEAVY_LOAD)`;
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
  if (!NAME.test(name)) throw new Error(`heavy: ${name} isn't a ticket`);
  fs.rmSync(join(w.dir, "tickets", name), { force: true });
};

/** Who holds the slots and who waits, in order, as lines. */
export const status = (w: World): ReadonlyArray<string> => {
  if (off(w))
    return [
      "the heavy-work limit is off here (CI, or neither a Mac's own system nor a machine that opted in)",
    ];
  const slots = Math.floor(setting(w, "ARROXY_HEAVY_SLOTS", 2));
  const all = live(w, "tickets").sort((a, b) => (before(a, b) ? -1 : 1));
  if (all.length === 0) return [`no heavy work: ${slots} slots free`];
  return all.map((t, i) => `${i < slots ? "holds" : "waits"}  ${describe(w, t)}  ticket ${t.name}`);
};

/** Start times from `ps`, which reads every PID in one call. */
const psStarts = (pids: ReadonlyArray<number>): ReadonlyMap<number, number> => {
  const found = new Map<number, number>();
  if (pids.length === 0) return found;
  const r = spawnSync("ps", ["-o", "pid=,lstart=", "-p", pids.join(",")], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  // Read as "every holder is gone", a failed ps would free every slot at
  // once, in the overload the limit is for.  (ps exits 1 when a PID it was
  // given is gone, so its status says nothing.)
  if (r.error !== undefined || r.signal !== null)
    throw new Error(`heavy: ps failed: ${r.error?.message ?? r.signal}`);
  for (const line of (r.stdout ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    if (m === null) continue;
    const t = Date.parse(`${m[2]} UTC`);
    if (Number.isFinite(t)) found.set(Number(m[1]), Math.floor(t / 1000));
  }
  return found;
};

/** This Mac, or wherever the process runs. */
export const realWorld = (): World => ({
  dir: process.env["ARROXY_HEAVY_DIR"] ?? join(os.homedir(), ".local", "state", "arroxy-heavy"),
  env: process.env,
  platform: process.platform,
  inVm: () =>
    spawnSync("sysctl", ["-n", "kern.hv_vmm_present"], { encoding: "utf8" }).stdout?.trim() === "1",
  load: () => os.loadavg()[0] ?? 0,
  now: Date.now,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  starts: psStarts,
  pid: process.pid,
  cwd: process.cwd(),
  say: (line) => console.error(`heavy: ${line}`),
});

const USAGE = `usage:
  node scripts/heavy.ts run [--label <what>] -- <program> [args…]
  node scripts/heavy.ts take --pid <pid> [--label <what>]
  node scripts/heavy.ts pass <ticket> --pid <pid>
  node scripts/heavy.ts give <ticket>
  node scripts/heavy.ts status`;

// `import.meta.main`, not argv[1] against this file: started through a
// symlinked folder (/tmp is /private/tmp on a Mac), argv[1] keeps the link,
// and `run` exited 0 without running its program.
if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { label: { type: "string" }, pid: { type: "string" } },
  });
  const [act, ...rest] = positionals;
  const w = realWorld();
  if (act === "run" && rest.length > 0) {
    const [program, ...args] = rest as [string, ...string[]];
    const slot = await take(w, values.label ?? [program, ...args].join(" "));
    const l = launch(program, args);
    const child = spawn(l.file, [...l.args], { stdio: "inherit", shell: l.shell });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
      process.on(signal, () => child.kill(signal));
    child.on("error", (e) => {
      slot?.release();
      console.error(`heavy: ${program}: ${e.message}`);
      process.exit(127);
    });
    child.on("exit", (code, signal) => {
      slot?.release();
      process.exit(code ?? (signal === null ? 1 : 128 + (os.constants.signals[signal] ?? 0)));
    });
  } else if (act === "take" && rest.length === 0 && /^\d+$/.test(values.pid ?? "")) {
    const slot = await take(w, values.label ?? `pid ${values.pid}`);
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

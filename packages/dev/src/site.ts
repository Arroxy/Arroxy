// The fixture site a scenario runs beside its dev daemon: a process of its
// own (siteMain.ts), on the catalog, which ends once its daemon has exited,
// so `arroxy daemon stop`, the app's Quit or a crash leave none behind.  It
// records itself in `site.json` in the scenario's folder, beside the data
// folder (the daemon's discovery file is the core's own): its PID with its
// start, the deny proxy for the route, and its levers' port and token.

import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { controlClient } from "@arroxy/fixture-site/control";
import { isDaemon } from "@arroxy/os/processes";
import { checkout, startLogged } from "./logged.ts";

/** What `site.json` holds. */
export interface SiteRecord {
  readonly pid: number;
  readonly pidStartedAt: string; // its runtime's start, by its own clock, epoch ms
  readonly image: string; // the runtime it runs, resolved
  readonly proxy: string; // the deny proxy's URL, for the route
  readonly control: string; // its levers' URL
  readonly token: string;
}

/** A running fixture site, reached from another process. */
export interface RunningSite {
  readonly proxy: string;
  // Pulls one of the site's levers (@arroxy/fixture-site/control).
  readonly pull: (lever: string, ...args: ReadonlyArray<string>) => Promise<unknown>;
}

const recordPath = (folder: string) => path.join(folder, "site.json");

/** Where the stand-in of Telegram beside the fixture site answers, known to its deny proxy alone. */
export const TELEGRAM_HOST = "telegram.fixture";

/** The folder whose files the scenario's fixture site serves under `/tools/`: a tools list and its packages. */
export const toolsSiteFolder = (folder: string) => path.join(folder, "tools-site");

/** Records this process as the site of `folder`, whole or not at all. */
export const writeRecord = (folder: string, record: SiteRecord) => {
  const temp = path.join(folder, `site.${record.pid}.json`);
  fs.writeFileSync(temp, JSON.stringify(record), { mode: 0o600 });
  fs.renameSync(temp, recordPath(folder));
};

const readRecord = (folder: string): SiteRecord | undefined => {
  try {
    const r = JSON.parse(fs.readFileSync(recordPath(folder), "utf8")) as Partial<SiteRecord>;
    return Number.isSafeInteger(r.pid) &&
      [r.pidStartedAt, r.image, r.proxy, r.control, r.token].every((s) => typeof s === "string")
      ? (r as SiteRecord)
      : undefined;
  } catch {
    return undefined;
  }
};

/** Removes `folder`'s record if it is still the one process `pid` wrote. */
export const removeRecord = (folder: string, pid: number) => {
  if (readRecord(folder)?.pid === pid) fs.rmSync(recordPath(folder), { force: true });
};

/** The site running in `folder`, or undefined when none does. */
export const runningSite = async (folder: string): Promise<RunningSite | undefined> => {
  const r = readRecord(folder);
  return r === undefined || !(await stillRuns(r))
    ? undefined
    : { proxy: r.proxy, pull: controlClient(r.control, r.token) };
};

// The sites this process started that it hasn't reaped yet, by PID.
const unreaped = new Map<number, ChildProcess>();

// Whether the record's PID still runs that site.  A site this process
// started and hasn't seen exit is that process, whose PID no other can hold
// yet; any other is asked of the OS, the check force stop makes of a daemon,
// which holds for any process that recorded its own start and costs a process
// to read: on Windows a PowerShell call of about a second, which every
// journey's start and end made.
const stillRuns = (r: SiteRecord) => {
  const mine = unreaped.get(r.pid);
  return mine === undefined
    ? isDaemon(r.pid, r.pidStartedAt, r.image)
    : Promise.resolve(mine.exitCode === null && mine.signalCode === null);
};

// How long a site gets to end on its own once its daemon has exited: it
// sees the daemon's lock go free within a few hundredths of a second.
const ENDS_MS = 10_000;

// Whether, within `ms`, `child` has exited and this process has reaped it.
const reapedWithin = async (child: ChildProcess, ms: number) => {
  child.ref(); // unref'd at start
  let timer: NodeJS.Timeout | undefined;
  const reaped = await Promise.race([
    once(child, "exit").then(() => true),
    new Promise<boolean>((done) => {
      timer = setTimeout(() => done(false), ms);
    }),
  ]);
  clearTimeout(timer);
  child.unref();
  return reaped;
};

// Whether, within `ms`, `folder`'s record stops being the one `pid` wrote:
// a site removes its own as it ends, once it has closed and said so.  For a
// site another process started, whose exit this one can't hear.
const recordGone = (folder: string, pid: number, ms: number) =>
  new Promise<boolean>((done) => {
    const gone = () => readRecord(folder)?.pid !== pid;
    let watcher: fs.FSWatcher | undefined;
    const finish = (ended: boolean) => {
      watcher?.close();
      clearTimeout(timer);
      done(ended);
    };
    const timer = setTimeout(() => finish(gone()), ms);
    try {
      watcher = fs.watch(folder, () => gone() && finish(true));
      watcher.on("error", () => finish(gone()));
    } catch {
      // Unwatchable (the folder is gone, or no watch is free): the bound decides.
    }
    if (gone()) finish(true);
  });

/**
 * Resolves once the site `folder` records has ended: it has closed, said
 * so in its log and removed its record, and, if this process started it,
 * exited and been reaped; one another process started may still be
 * exiting.  One that doesn't within a few seconds, such as one a run
 * killed outright left, is killed, but only while its PID still runs that
 * site.
 */
export const siteEnded = async (folder: string): Promise<void> => {
  const r = readRecord(folder);
  if (r === undefined) return;
  // Looked up as the wait begins, so an exit just before it can't be missed.
  const ended = () => {
    const child = unreaped.get(r.pid);
    return child === undefined ? recordGone(folder, r.pid, ENDS_MS) : reapedWithin(child, ENDS_MS);
  };
  if ((await stillRuns(r)) && !(await ended()) && (await stillRuns(r)))
    process.kill(r.pid, "SIGKILL");
  removeRecord(folder, r.pid);
};

/**
 * Ends the site `folder` records now, as for a scenario that failed while
 * the site waited for a later start: asks it to end, while its PID still
 * runs that site, then resolves as `siteEnded` does.
 */
export const endSite = async (folder: string): Promise<void> => {
  const r = readRecord(folder);
  if (r !== undefined && (await stillRuns(r))) process.kill(r.pid, "SIGTERM");
  await siteEnded(folder);
};

/** The site's script in this checkout, which `startSite` runs unless it is given another. */
export const siteSource = path.join(checkout, "packages/dev/src/siteMain.ts");

/**
 * Starts the fixture site in `folder`, for the dev daemon of `data`, which
 * may still be starting, as long as it listens within a minute: the site
 * is ready once it has a session with it, and ends once that daemon has exited, or, with
 * `boots`, the last of that many daemons started on `data` one after
 * another.  Its log, `site.log`, sits beside the record.  `program` is the
 * script it runs: the checkout's sources, or a bundle of them (`Programs`).
 */
export const startSite = async (
  folder: string,
  data: string,
  boots = 1,
  program: string = siteSource,
): Promise<RunningSite> => {
  await siteEnded(folder);
  const log = path.join(folder, "site.log");
  const { child, lines } = await startLogged(
    [program, "--folder", folder, "--data", data, "--boots", String(boots)],
    log,
    ["ready", "failed"],
    process.env,
  );
  if (child.exitCode === null && child.signalCode === null) {
    const pid = child.pid!;
    unreaped.set(pid, child);
    child.once("exit", () => unreaped.delete(pid));
  }
  const site = await runningSite(folder);
  if (lines.some((l) => l.event === "ready") && site !== undefined) return site;
  const failed = lines.find((l) => l.event === "failed");
  throw new Error(
    `The fixture site didn't start${failed === undefined ? "" : `: ${String(failed["error"])}`}. Its log: ${log}`,
  );
};

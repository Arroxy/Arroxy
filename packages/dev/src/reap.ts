// A reaper (reaper.ts) as a process of its own: `node reap.ts <folder>`.
// Its stdin is a pipe from the process it outlives, which writes nothing:
// once the pipe closes, it waits for each start still under way in
// <folder>, stops every dev daemon running there, as on Quit, says what it
// stopped in `<folder>/reaper.log` if anything ran, and keeps looking until
// no daemon has taken a folder there, nor started to, for `QUIET_MS`
// (`LINGER_MS` at most), stopping each that does and saying so in a line
// of its own, then exits: a start that left
// no starting marker (`startingOf`), such as the shell's own start of a
// daemon, under way in another process the owner started, takes its folder
// only a moment later.

import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { lockHeldSettled } from "@arroxy/os/lock";
import { startingOf, startSettled, stopDaemon } from "./daemon.ts";

// What `dir` holds, at any depth: the data folders a daemon holds, never
// looked into, those whose lock stays unreadable (said in the log, not
// stopped: whether a daemon runs there is unknown, and a stop could never see
// the lock let go, so it would wait out the drain for nothing), and those a
// start is under way on.  Bounded only as a guard.
const look = (
  dir: string,
  depth = 8,
): { held: Array<string>; unreadable: Array<string>; starting: Array<string> } => {
  const found = {
    held: [] as Array<string>,
    unreadable: [] as Array<string>,
    starting: [] as Array<string>,
  };
  const lock = lockHeldSettled(dir);
  if (lock === true) return { ...found, held: [dir] };
  if (lock === undefined) found.unreadable.push(dir);
  let entries: ReadonlyArray<fs.Dirent>;
  try {
    entries = depth === 0 ? [] : fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const e of entries) {
    const at = path.join(dir, e.name);
    const data = e.isFile() ? startingOf(at) : undefined;
    if (data !== undefined) found.starting.push(data);
    if (!e.isDirectory()) continue;
    const below = look(at, depth - 1);
    found.held.push(...below.held);
    found.unreadable.push(...below.unreadable);
    found.starting.push(...below.starting);
  }
  return found;
};

// How long the reaper keeps looking after the last daemon it found, and
// at most in all: far longer than a start takes to take its folder.
const QUIET_MS = 10_000;
const LINGER_MS = 60_000;
const LOOK_MS = 200;

// Stops the daemons of `held`, each getting its chance whatever another's
// does, and says so in the log, with `unreadable`.  Resolves to the folders
// a stop didn't free, which a later look leaves alone.
const stopAll = async (
  folder: string,
  held: ReadonlyArray<string>,
  unreadable: ReadonlyArray<string>,
) => {
  const stopped = await Promise.allSettled(held.map(stopDaemon));
  const line = {
    event: "reaped",
    stopped: held.map((data, i) => {
      const s = stopped[i]!;
      return { data, stopped: s.status === "fulfilled" ? s.value._tag : String(s.reason) };
    }),
    ...(unreadable.length === 0 ? {} : { unreadable }),
  };
  try {
    fs.appendFileSync(path.join(folder, "reaper.log"), `${JSON.stringify(line)}\n`);
  } catch {
    // The folder is gone, and with it whoever would read this.
  }
  return held.filter((_, i) => {
    const s = stopped[i]!;
    return s.status === "rejected" || (s.value._tag !== "stopped" && s.value._tag !== "none");
  });
};

const reap = async (folder: string) => {
  const { starting } = look(folder);
  await Promise.all(starting.map(startSettled));
  const { held, unreadable } = look(folder);
  const kept = new Set(
    held.length > 0 || unreadable.length > 0 || starting.length > 0
      ? await stopAll(folder, held, unreadable)
      : [],
  );
  const end = Date.now() + LINGER_MS;
  for (let quiet = Date.now() + QUIET_MS; Date.now() < Math.min(quiet, end);) {
    await delay(LOOK_MS);
    const now = look(folder);
    // A start under way takes its folder only once its code has loaded.
    if (now.starting.length > 0) quiet = Date.now() + QUIET_MS;
    const late = now.held.filter((data) => !kept.has(data));
    if (late.length === 0) continue;
    for (const data of await stopAll(folder, late, [])) kept.add(data);
    quiet = Date.now() + QUIET_MS;
  }
};

const folder = process.argv[2];
if (folder !== undefined) {
  process.stdin.on("error", () => {});
  process.stdin.once("close", () => void reap(folder));
  process.stdin.resume();
}

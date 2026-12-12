// A reaper (reaper.ts) as a process of its own: `node reap.ts <folder>`.
// Its stdin is a pipe from the process it outlives, which writes nothing:
// once the pipe closes, it waits for each start still under way in
// <folder>, stops every dev daemon running there, as on Quit, says what it
// stopped in `<folder>/reaper.log` if anything ran, and exits.

import * as fs from "node:fs";
import * as path from "node:path";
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

const reap = async (folder: string) => {
  const { starting } = look(folder);
  await Promise.all(starting.map(startSettled));
  // Each stop gets its chance, whatever another's does.
  const { held, unreadable } = look(folder);
  const stopped = await Promise.allSettled(held.map(stopDaemon));
  if (held.length === 0 && unreadable.length === 0 && starting.length === 0) return;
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
};

const folder = process.argv[2];
if (folder !== undefined) {
  process.stdin.on("error", () => {});
  process.stdin.once("close", () => void reap(folder));
  process.stdin.resume();
}

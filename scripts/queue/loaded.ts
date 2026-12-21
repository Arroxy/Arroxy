/**
 * How long a branch's Linux pre-check waits for its verdict while the landing
 * queue is loaded.  On a loaded queue a branch whose check has no verdict at
 * `TOOLS_WAIT_MS` waits on for it, out of the queue, instead of joining
 * unchecked: there are other branches for the next stack, and an unchecked
 * branch's red costs a whole stack its run.  On a queue that isn't, it joins
 * without the check, as the lane gains more from the branch than it risks.
 */

import { pinned } from "./decide.ts";
import type { State } from "./store.ts";
import { TOOLS_WAIT_MS } from "./tools-check.ts";

/** How many entries a stack could still take make the queue loaded. */
const LOADED_ENTRIES = 4;
/** The longest a loaded queue keeps a branch waiting for its Linux check. */
export const LOADED_WAIT_MS = 60 * 60_000;

/**
 * The waiting entries other than `branch`'s that no stack whose run can
 * still land them holds (`pinned`): those still to go into a stack, which
 * while a red stack is searched includes the ones that wait for the search
 * to end.
 */
const stackable = (s: State, branch: string): number =>
  s.entries.filter((e) => e.outcome === undefined && e.branch !== branch && !pinned(s, e.id))
    .length;

/**
 * The wait `toolsCheck` gets for `branch`'s Linux check started at `now`,
 * reading the queue with `read`: past `TOOLS_WAIT_MS` it waits on while
 * `LOADED_ENTRIES` or more entries are `stackable`, up to `LOADED_WAIT_MS`,
 * and never past `latest`, the landing's own last moment for it, so the
 * checks after it keep their time.  Undefined when the queue isn't loaded
 * now, or `latest` leaves no time past `TOOLS_WAIT_MS`.  A queue that can't
 * be read counts as not loaded.
 */
export const loadedWait = (
  read: () => State,
  branch: string,
  now: number,
  latest: number,
): { readonly until: number; readonly holds: () => boolean } | undefined => {
  const holds = () => {
    try {
      return stackable(read(), branch) >= LOADED_ENTRIES;
    } catch {
      return false;
    }
  };
  const until = Math.min(now + LOADED_WAIT_MS, latest);
  return until > now + TOOLS_WAIT_MS && holds() ? { until, holds } : undefined;
};

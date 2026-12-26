// How a driver of the landing queue waits where something tells its machine
// that a run ended: a line changes in a file, and it looks at once.  What the
// line says doesn't matter, so a wrong or doubled one costs a look, and a lost
// one costs the time to the next slow look (`TOLD_POLL_MS`).
import { readFileSync, statSync } from "node:fs";

/** How long a driver that would be told of a change waits before it looks for itself. */
export const TOLD_POLL_MS = 60_000;

/** How often the file is read: it is on this machine, so it costs no one an answer. */
const FILE_MS = 1_000;

/**
 * A wait of `most` ms that ends early once `file` changed since the wait
 * before ended, so a change during the work between two waits isn't missed.
 * The wait after a change is one of `ms` at most: the news can come a moment
 * before Forgejo's own answers show it.  A file that isn't there never changes,
 * nor does anything but a plain file, such as a pipe, whose read could hang.
 */
export const wakeable = (
  file: string,
  sleep: (ms: number) => Promise<void>,
): ((ms: number, most: number) => Promise<void>) => {
  const read = () => {
    try {
      return statSync(file).isFile() ? readFileSync(file, "utf8") : "";
    } catch {
      return "";
    }
  };
  let taken = read();
  let news = false;
  return async (ms, most) => {
    let left = news ? ms : most;
    while (left > 0 && read() === taken) {
      const step = Math.min(FILE_MS, left);
      await sleep(step);
      left -= step;
    }
    const now = read();
    news = now !== taken;
    taken = now;
  };
};

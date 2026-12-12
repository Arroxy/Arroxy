// One task's details as a client shows them: the record its watch keeps
// current, with what only `get` carries over it (contract `records.ts`: the
// offer, the picks and the profile actions). A record's revision moves only
// on writes, an ending or a restart, never on progress, holds or a probe
// filling details in, so the details read `get` again after every change
// the watch sends, one read at a time, and take only those fields from it:
// the rest stays the watch's, which is never older than the read.

const getOnly = ["offer", "picks", "profileActions"] as const;

/** The watched record with the get-only fields of the last read over it. */
export const withDetail = <T extends object>(watched: T, got: T | undefined): T => {
  if (got === undefined) return watched;
  const merged: Record<string, unknown> = { ...(watched as Record<string, unknown>) };
  for (const k of getOnly) if (k in got) merged[k] = (got as Record<string, unknown>)[k];
  return merged as T;
};

export type Rereader = {
  /** The watch sent a change: read again, after the read in flight if there is one. */
  readonly changed: () => void;
  /** No more reads, and no answer from one in flight. */
  readonly stop: () => void;
};

/**
 * Reads with `read` after each `changed`, one read at a time and each at
 * least `gap` after the one before (`wait`, a second unless given), since a
 * running download changes its record many times a second: changes that
 * come meanwhile cost one more read. Each answer goes to `answer`; a refused
 * read is dropped, and the next change reads again.
 */
export const rereader = <T>(
  read: () => Promise<T>,
  answer: (got: T) => void,
  wait: () => Promise<void> = () => new Promise((done) => setTimeout(done, 1000)),
): Rereader => {
  let reading = false;
  let again = false;
  let stopped = false;
  const go = () => {
    reading = true;
    again = false;
    const gap = wait();
    read()
      .then(
        (got) => {
          if (!stopped) answer(got);
        },
        () => {},
      )
      .then(() => gap)
      .finally(() => {
        reading = false;
        if (again && !stopped) go();
      });
  };
  return {
    changed: () => {
      if (stopped) return;
      if (reading) again = true;
      else go();
    },
    stop: () => {
      stopped = true;
    },
  };
};

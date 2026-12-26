// Where a list that changes above its view scrolls to, so that the rows a
// person reads stay where they are.

/** A row that was in view: its key, its index then, and where its top was, from the list's. */
export type Seen = { readonly key: string; readonly index: number; readonly start: number };

/**
 * How far the list moved under `seen`, the rows in view before it changed,
 * undefined with none of them left; `startOf` is where a row's top is now.  Of the
 * rows still there, the one that moved least decides: a row that went
 * elsewhere itself, as a download that ended, moved further than those it
 * left, so the view never goes after it.
 */
export const movedUnder = (
  seen: ReadonlyArray<Seen>,
  startOf: (row: Seen) => number | undefined,
): number | undefined => {
  let least: number | undefined;
  for (const row of seen) {
    const start = startOf(row);
    if (start === undefined) continue;
    const by = start - row.start;
    if (least === undefined || Math.abs(by) < Math.abs(least)) least = by;
  }
  return least;
};

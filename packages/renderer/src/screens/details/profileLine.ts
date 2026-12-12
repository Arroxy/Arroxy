/**
 * Which of the chooser footer's profile groups its one line shows when the
 * whole sentence doesn't fit: the biggest ones, kept in the sentence's order,
 * with the rest behind "+N more".
 */

/** A group's place in the sentence, and how many entries it counts (`undefined`: not known yet). */
export type Counted = { count?: number | undefined };

/** The positions of the `k` biggest groups, in the sentence's order; unknown counts rank last. */
export function biggest(groups: readonly Counted[], k: number): number[] {
  return groups
    .map((g, at) => ({ at, count: g.count ?? -1 }))
    .sort((a, b) => b.count - a.count || a.at - b.at)
    .slice(0, k)
    .map((g) => g.at)
    .sort((a, b) => a - b);
}

/**
 * The positions the line shows in `room`: all of them when the whole sentence
 * fits, else the most groups, biggest first, whose line with its "+N more"
 * fits; at least none, since "+N more" alone is always shown.
 * `widthOf(shown)` is the width of the line that shows exactly those positions.
 */
export function shownIn(
  groups: readonly Counted[],
  widthOf: (shown: readonly number[]) => number,
  room: number,
): number[] {
  for (let k = groups.length; k > 0; k--) {
    const shown = biggest(groups, k);
    if (widthOf(shown) <= room) return shown;
  }
  return [];
}

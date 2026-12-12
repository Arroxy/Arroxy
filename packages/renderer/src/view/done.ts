// Done's sets, which every screen that counts what Done holds reads, so
// none disagrees with Done's own counts.

/** What Done holds: every ended task but a quiet look-up, which a paste clears. */
export const inDone = { section: ["done"], quietLookUp: false } as const;

/**
 * Of a set of what Done holds, the downloads that finished: a list's own
 * row, finished with its videos, is no download of its own.
 */
export const finishedOf = <W extends object>(where: W) =>
  ({ ...where, state: ["done"], listTask: false }) as const;

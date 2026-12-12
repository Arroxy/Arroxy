// Where a selection's bar shows each action the core offers for it. Pure, so a
// test drives it without a screen.

/** The order the bar keeps its actions in, for one selection. */
export type Placing = { readonly selection: string; readonly codes: ReadonlyArray<string> };

/**
 * The placing after the core's answer for `selection` brings `offered`: each
 * action placed once per selection, as it arrives, the most reaching first: in
 * the place of one no longer offered, else after those placed. A button never
 * moves under the pointer as counts change, and one that goes leaves its place
 * to the next to arrive, as Pause's to Resume. A new selection starts empty.
 * `was` itself when the selection is the same and nothing new arrived.
 */
export const placeActions = (
  was: Placing,
  selection: string,
  offered: ReadonlyArray<{ readonly code: string; readonly reach?: { readonly count: number } }>,
): Placing => {
  const placed = was.selection === selection ? was.codes : [];
  const arrived = offered
    .filter((a) => !placed.includes(a.code))
    .sort((a, b) => (b.reach?.count ?? 0) - (a.reach?.count ?? 0))
    .map((a) => a.code);
  if (arrived.length === 0 && placed === was.codes) return was;
  const codes = new Set(offered.map((a) => a.code));
  const next = [...placed];
  for (const c of arrived) {
    const free = next.findIndex((p) => !codes.has(p));
    if (free >= 0) next[free] = c;
    else next.push(c);
  }
  return { selection, codes: next };
};

/** The first `room` placed actions still offered: those the bar shows as buttons. */
export const shownActions = (
  placing: Placing,
  offered: ReadonlyArray<{ readonly code: string }>,
  room: number,
): ReadonlySet<string> => {
  const codes = new Set(offered.map((a) => a.code));
  return new Set(placing.codes.filter((c) => codes.has(c)).slice(0, room));
};

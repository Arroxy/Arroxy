// The line of torrents that wait for a turn: who goes first, and who is to be moved
// for the picked ones to go somewhere in it.
// What of a torrent's record it goes by.
type Torrent = {
  readonly place: string;
  readonly state: string;
  readonly ref: { readonly id: string };
  readonly finished?: unknown;
  readonly spec: { readonly first?: unknown };
};

export const linePlaces = ["front", "up", "down", "end"] as const;
export type LinePlace = (typeof linePlaces)[number];

const waits = (t: Torrent) => t.state === "waiting";
const byPlace = (a: Torrent, b: Torrent) =>
  a.place === b.place ? (a.ref.id < b.ref.id ? -1 : 1) : a.place < b.place ? -1 : 1;
// Those to download wait for one another, and those to share do.
const isWith = (a: Torrent, b: Torrent) =>
  (a.finished === undefined) === (b.finished === undefined);

/** `ts` as they wait, the next to go first. */
export const inLine = <T extends Torrent>(ts: ReadonlyArray<T>): ReadonlyArray<T> =>
  [...ts].sort(byPlace);

/** The place in line, from 1, of each of `ts` that waits. */
export const placesOf = (ts: ReadonlyArray<Torrent>): ReadonlyMap<string, number> => {
  const line = inLine(ts.filter(waits));
  return new Map(
    [
      line.filter((t) => t.finished === undefined),
      line.filter((t) => t.finished !== undefined),
    ].flatMap((of) => of.map((t, i) => [t.ref.id, i + 1] as const)),
  );
};

/** Whether `t` can be put somewhere in line: it waits, or may do so again. */
export const hasPlace = (t: Torrent): boolean =>
  t.spec.first !== true &&
  (waits(t) ||
    (t.finished === undefined &&
      ["downloading", "finding", "paused", "retrying"].includes(t.state)));

/**
 * Which of `ts` are moved, and in which order, one after the other, so that all of them go
 * `to` and keep their own order.  `all`: every torrent.  Those at the edge already stay,
 * or they would change places among themselves.
 */
export const movedInLine = <T extends Torrent>(
  ts: ReadonlyArray<T>,
  to: LinePlace,
  all: ReadonlyArray<Torrent>,
): ReadonlyArray<T> => {
  const ids = new Set(ts.map((t) => t.ref.id));
  const its = inLine(ts.filter(hasPlace));
  const others = all.filter((t) => waits(t) && !ids.has(t.ref.id));
  const canPass = (t: Torrent) =>
    others.some((o) => isWith(o, t) && (to === "up" ? byPlace(o, t) < 0 : byPlace(o, t) > 0));
  const moved = to === "front" || to === "end" ? its : its.filter(canPass);
  return to === "front" || to === "down" ? moved.toReversed() : moved;
};

// What stands in the Library and what a trash takes: the rules alone, as
// functions over a graph of things, with no database and no disk.  Library
// reads the graph, writes what these answer and moves the files.
//
// A thing is an item the library records: a video, a song, a post, a file or
// a list.  A list holds what its adds kept, whatever its site lists now; a
// hold ends only when the list is trashed (`afterListTrash`).
//
// Two promises, which the tests try to break with random acts:
//   * A list's trash never takes a file of a thing the person got by itself,
//     may have (unknown, unless they said those go too), took out by itself,
//     or that a list which stays holds.
//   * Every thing with files shows in the Library or under Taken out, by
//     itself or inside a list that does.

/**
 * How a thing came: `direct`, the person added it itself or acted on its
 * file; `unknown`, nobody recorded it, which never reads as "not direct";
 * `held`, only through a list.
 */
export type Came = "direct" | "unknown" | "held";

export interface Thing {
  readonly came: Came;
  readonly takenOut: boolean; // the person's mark on this thing itself
  readonly hasResult: boolean; // a result of its own not removed, wherever its files are
  readonly busy: boolean; // a download of it hasn't ended
  readonly recorded: number; // the order things were first recorded in
  readonly holds: ReadonlySet<string>; // the things it holds, itself never one
}
/** Things by key.  Each thing held is in it, and each holder of a thing asked about. */
export type Things = ReadonlyMap<string, Thing>;

/**
 * Where a thing with files shows: `entry`, by itself in the Library;
 * `inside`, in a list that is in the Library; `taken_out`, under Taken out.
 */
export type Shown = "entry" | "inside" | "taken_out";

const holdersIn = (things: Things): ReadonlyMap<string, ReadonlyArray<string>> => {
  const out = new Map<string, Array<string>>();
  for (const [list, t] of things)
    for (const held of t.holds) {
      const there = out.get(held);
      if (there === undefined) out.set(held, [list]);
      else there.push(list);
    }
  return out;
};

// `from` and every key `next` leads to from them, at any depth.
const spread = (
  from: Iterable<string>,
  next: (key: string) => Iterable<string>,
): ReadonlySet<string> => {
  const seen = new Set(from);
  // A Set iterates what is added to it meanwhile.
  for (const key of seen) for (const n of next(key)) seen.add(n);
  return seen;
};

// The first recorded list of each loop, lists that hold each other straight
// or through others, that no list outside the loop holds, among the things
// `among` takes.  Without it, no list of such a loop would show.
const loopHeads = (
  things: Things,
  holders: ReadonlyMap<string, ReadonlyArray<string>>,
  among: (key: string) => boolean,
): ReadonlySet<string> => {
  const heads = new Set<string>();
  const done = new Set<string>();
  const down = (k: string) => [...things.get(k)!.holds].filter(among);
  const up = (k: string) => (holders.get(k) ?? []).filter(among);
  for (const [key, t] of things) {
    // Only a list that is held too can be in a loop, which spares every video.
    if (t.holds.size === 0 || done.has(key) || !among(key) || up(key).length === 0) continue;
    const below = spread([key], down);
    const loop = [...spread([key], up)].filter((k) => below.has(k));
    for (const k of loop) done.add(k);
    if (loop.length < 2) continue;
    const inLoop = new Set(loop);
    if (loop.some((k) => up(k).some((h) => !inLoop.has(h)))) continue;
    heads.add(loop.reduce((a, b) => (things.get(b)!.recorded < things.get(a)!.recorded ? b : a)));
  }
  return heads;
};

/** Where each thing with files shows; a thing with none is absent. */
export const shownOf = (things: Things): ReadonlyMap<string, Shown> => {
  const holders = holdersIn(things);
  const up = (k: string) => holders.get(k) ?? [];
  const keys = [...things.keys()];
  // A list has files when a thing it holds has some and isn't taken out.
  const files = spread(
    keys.filter((k) => things.get(k)!.hasResult),
    (k) => (things.get(k)!.takenOut ? [] : up(k)),
  );
  const heads = loopHeads(things, holders, () => true);
  const may = (k: string) => files.has(k) && !things.get(k)!.takenOut;
  const inLibrary = spread(
    keys.filter(
      (k) => may(k) && (things.get(k)!.came !== "held" || up(k).length === 0 || heads.has(k)),
    ),
    (k) => [...things.get(k)!.holds].filter(may),
  );
  const standing = loopHeads(things, holders, (k) => inLibrary.has(k));
  const out = new Map<string, Shown>();
  for (const k of files)
    out.set(
      k,
      !inLibrary.has(k)
        ? "taken_out"
        : standing.has(k) || !up(k).some((h) => inLibrary.has(h))
          ? "entry"
          : "inside",
    );
  return out;
};

/** Why a thing under a trashed list stays, the first that holds. */
export type Stays =
  | "direct"
  | "unknown"
  | "taken_out"
  | "held" // by a list the trash doesn't reach, or one that stays
  | "busy"; // nothing of it goes while its download hasn't ended

export interface ListTrash {
  /** The things whose results go, the list's own among them. */
  readonly takes: ReadonlySet<string>;
  /** Each thing with a result, or a download, that stays, with why. */
  readonly stays: ReadonlyMap<string, Stays>;
  /** The trashed list and each thing it reached that isn't kept (`afterListTrash`). */
  readonly loose: ReadonlySet<string>;
}

/**
 * What the trash of `list` takes.  `unknownToo`: the person said, in its
 * question, that things nobody knows the origin of go too.
 */
export const listTrash = (things: Things, list: string, unknownToo: boolean): ListTrash => {
  const holders = holdersIn(things);
  const reached = spread([list], (k) => things.get(k)!.holds);
  const why = new Map<string, Stays>();
  for (const k of reached) {
    if (k === list) continue;
    const t = things.get(k)!;
    if (t.came === "direct") why.set(k, "direct");
    else if (t.came === "unknown" && !unknownToo) why.set(k, "unknown");
    else if (t.takenOut) why.set(k, "taken_out");
    else if ((holders.get(k) ?? []).some((h) => !reached.has(h))) why.set(k, "held");
  }
  // What a list that stays holds stays with it; the trashed list never does.
  const kept = spread([...why.keys()], (k) =>
    [...things.get(k)!.holds].filter((held) => held !== list),
  );
  const takes = new Set<string>();
  const stays = new Map<string, Stays>();
  const loose = new Set<string>();
  for (const k of reached) {
    const t = things.get(k)!;
    if (kept.has(k)) {
      if (t.hasResult || t.busy) stays.set(k, why.get(k) ?? "held");
      continue;
    }
    loose.add(k);
    if (t.busy) stays.set(k, "busy");
    else if (t.hasResult) takes.add(k);
  }
  return { takes, stays, loose };
};

// A thing a trash left nothing of: no mark, and no longer the person's own.
const forgotten = (t: Thing): Thing => ({
  ...t,
  takenOut: false,
  came: t.busy ? t.came : "held",
});

/**
 * A thing that is no list once a trash left it no result: the mark is
 * lifted, and how it came is forgotten but while a download of it hasn't
 * ended.
 */
export const trashed = (t: Thing): Thing => forgotten({ ...t, hasResult: false });

/**
 * Each thing of `loose` as it is once a list's trash took what it could,
 * from `things` as that left them.  One that still has a result (its drive
 * away, the trash refused it) or a download keeps its lists' holds, so it
 * still shows inside them and trashing again finishes; every other hold of a
 * loose list ends.  One left with no result of its own and nothing it holds
 * is forgotten as a trashed thing is, the trashed list too: what an add or a
 * check brings to it later shows, and goes with the list that brought it.
 */
export const afterListTrash = (
  things: Things,
  loose: ReadonlySet<string>,
): ReadonlyMap<string, Thing> => {
  const holders = holdersIn(things);
  const left = spread(
    [...loose].filter((k) => things.get(k)!.hasResult || things.get(k)!.busy),
    (k) => (holders.get(k) ?? []).filter((h) => loose.has(h)),
  );
  return new Map(
    [...loose].map((k) => {
      const t = things.get(k)!;
      const now = { ...t, holds: new Set([...t.holds].filter((held) => left.has(held))) };
      return [k, now.hasResult || now.holds.size > 0 ? now : forgotten(now)];
    }),
  );
};

// A list question's ticks, as the playlist chooser shows them: every
// listed entry the answer would keep is ticked, and so is the rest of the
// list, the entries not listed yet, which one last row stands for. The ticks
// are a starting point plus the rows the person turned: the core's
// preselection, everything but what you have, or nothing. Untouched, the
// answer stays the core's preselection, so a profile's how many holds; once
// touched it says everything but the unticked ones while the rest is ticked,
// so an entry listed meanwhile still downloads, and only the ticked ones
// otherwise (ARCHITECTURE.md, Lists). A ticked entry you have downloads
// again, which the answer names. Pure, so a test drives it without a screen.

/** One listed entry, as the ticks read it. */
export type TickRow = {
  readonly id: string;
  /** The core's preselection keeps it, which it does with one you have too, as a duplicate it skips. */
  readonly preselected: boolean;
  /** You have it: it starts unticked, and ticked, it downloads again. */
  readonly had: boolean;
  /** The filters leave it out: never ticked, never named. */
  readonly out: boolean;
};

/** The key of the row standing for the entries not listed yet, which no entry id has: those hold no space. */
export const rest = " rest";

export type Ticks = {
  /** Where every row starts: the core's preselection, all but what you have, or none. */
  readonly from: "preselection" | "allButHad" | "none";
  /** The rows turned since, the rest's included, by key. */
  readonly turned: ReadonlyMap<string, boolean>;
  /**
   * The rows listed when the ticks were last touched; absent while untouched.
   * A row listed since came from the rest, so it starts as the rest is.
   */
  readonly listed?: ReadonlySet<string>;
};

export const untouched: Ticks = { from: "preselection", turned: new Map() };

/**
 * The rest of the list, when some of it isn't listed yet: how many it holds,
 * when the list's total says, and whether the core's preselection takes it.
 */
export type Rest = { readonly count: number | undefined; readonly preselected: boolean };

export const restTicked = (t: Ticks, r: Rest | undefined) =>
  r !== undefined &&
  (t.turned.get(rest) ?? (t.from === "preselection" ? r.preselected : t.from === "allButHad"));

// How a row starts before any turn of its own: one you have, unticked; one
// listed since the last touch, as the rest; any other, as `from` says.
const startOf = (t: Ticks, x: TickRow, r: Rest | undefined) => {
  if (x.had) return false;
  if (t.listed !== undefined && !t.listed.has(x.id))
    return (
      t.turned.get(rest) ??
      (t.from === "preselection" ? (r?.preselected ?? x.preselected) : t.from === "allButHad")
    );
  return t.from === "preselection" ? x.preselected : t.from === "allButHad";
};

export const isTicked = (t: Ticks, x: TickRow, r: Rest | undefined) =>
  !x.out && (t.turned.get(x.id) ?? startOf(t, x, r));

/**
 * Whether the person is why the row isn't ticked: they turned it off, or cleared the list
 * ticked only the first few, or unticked the rest it was listed out of. A row the filters leave out, one you have, or one the core's
 * own preselection leaves unticked isn't theirs to answer for.
 */
export const untickedByYou = (t: Ticks, x: TickRow, r: Rest | undefined) =>
  !x.out &&
  !x.had &&
  !isTicked(t, x, r) &&
  (t.turned.get(x.id) === false ||
    t.from === "none" ||
    // Listed since the rest was unticked, it starts as the rest does.
    (t.listed !== undefined && !t.listed.has(x.id) && t.turned.get(rest) === false));

/** Turns these rows, the rest's key included, ticked or not; a row the filters leave out stays as it is. */
export const turn = (
  t: Ticks,
  rows: ReadonlyArray<TickRow>,
  keys: ReadonlyArray<string>,
  on: boolean,
): Ticks => {
  const out = new Set(rows.flatMap((r) => (r.out ? [r.id] : [])));
  const turned = new Map(t.turned);
  for (const k of keys) if (!out.has(k)) turned.set(k, on);
  return { ...t, turned, listed: new Set([...(t.listed ?? []), ...rows.map((x) => x.id)]) };
};

/**
 * How many of the ticked Find or Show hide: ticked entries not `shown`, and
 * the rest's count when its row isn't shown either and it is ticked.
 */
export const tickedHidden = (
  t: Ticks,
  rows: ReadonlyArray<TickRow>,
  shown: ReadonlyArray<TickRow>,
  r: Rest | undefined,
  restShown: boolean,
) => {
  const on = (x: TickRow) => isTicked(t, x, r);
  const hiddenRest = !restShown && restTicked(t, r) ? (r?.count ?? 0) : 0;
  return rows.filter(on).length - shown.filter(on).length + hiddenRest;
};

/** Every row, the rest included, ticked but the ones you have, or none: the list as it started, without a how many. */
export const reset = (on: boolean, rows: ReadonlyArray<TickRow>): Ticks => ({
  from: on ? "allButHad" : "none",
  turned: new Map(),
  listed: new Set(rows.map((x) => x.id)),
});

export type Count = {
  /** Ticked listed entries, the ones that download again included. */
  readonly listed: number;
  /** Ticked entries you have, which download again. */
  readonly again: number;
  /** Whether the rest is ticked, and how many it holds when known. */
  readonly rest: boolean;
  /** Every entry the answer keeps, when it can be counted. */
  readonly total: number | undefined;
};

export const countOf = (t: Ticks, rows: ReadonlyArray<TickRow>, r: Rest | undefined): Count => {
  const ticked = rows.filter((x) => isTicked(t, x, r));
  const withRest = restTicked(t, r);
  return {
    listed: ticked.length,
    again: ticked.filter((x) => x.had).length,
    rest: withRest,
    total: !withRest ? ticked.length : r?.count === undefined ? undefined : ticked.length + r.count,
  };
};

/** The values for the answer's `keep` and `again` slots; none while untouched, so the preselection stands. */
export const answerOf = (
  t: Ticks,
  rows: ReadonlyArray<TickRow>,
  r: Rest | undefined,
): { readonly keep: unknown; readonly again: ReadonlyArray<string> } | undefined => {
  if (t.listed === undefined) return undefined;
  const again = rows.flatMap((x) => (x.had && isTicked(t, x, r) ? [x.id] : []));
  if (restTicked(t, r))
    return {
      keep: { allBut: rows.flatMap((x) => (x.out || isTicked(t, x, r) ? [] : [x.id])) },
      again,
    };
  const ids = rows.flatMap((x) => (isTicked(t, x, r) ? [x.id] : []));
  return { keep: ids.length ? ids : "none", again };
};

/**
 * Only the first `n` listed entries you don't have, in listing order, the
 * ones the filters leave out passed over, so `n` download; every other row
 * and the rest unticked. Fewer while fewer are listed.
 */
export const onlyFirst = (rows: ReadonlyArray<TickRow>, n: number): Ticks =>
  turn(
    reset(false, rows),
    rows,
    rows.flatMap((x) => (x.had || x.out ? [] : [x.id])).slice(0, n),
    true,
  );

/** How many entries you don't have, the filters keeping them, are listed: what Only the first can tick. */
export const fresh = (rows: ReadonlyArray<TickRow>) => rows.filter((x) => !x.had && !x.out).length;

/**
 * The profiles some entries take in place of the download's: by
 * entry id, the profile's key. An entry not
 * named takes the download's, and so does the rest not listed yet, which no
 * answer can name.
 */
export type Given = ReadonlyMap<string, string>;

/**
 * The `profiles` slot's value: each listed entry given a profile other than
 * the download's (`base`), ticked or not, grouped by it, in the order the
 * profiles were first given; empty while none is. An unticked one goes too,
 * so the core judges it under that profile: one the download's
 * profile turns away may be one its own keeps.
 */
export const profilesOf = (
  rows: ReadonlyArray<TickRow>,
  given: Given,
  base: string | undefined,
): ReadonlyArray<{ readonly entries: ReadonlyArray<string>; readonly profile: string }> => {
  const by = new Map<string, string[]>();
  for (const p of given.values()) if (p !== base && !by.has(p)) by.set(p, []);
  for (const x of rows) {
    const p = given.get(x.id);
    if (p !== undefined && p !== base) by.get(p)!.push(x.id);
  }
  return [...by].flatMap(([profile, entries]) => (entries.length ? [{ entries, profile }] : []));
};

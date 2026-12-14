// A list question's ticks, as the playlist chooser shows them: every
// listed entry the answer would keep is ticked, and so is the rest of the
// list, the entries not listed yet, which one last row stands for. The ticks
// are a starting point plus the rows the person turned: the core's
// preselection, everything but what you have, or nothing. From the
// preselection, the rows nobody turned and the rest read the core's
// preselection as it now stands, and the answer says the preselection less
// the unticked and with the ticked it left out, so a profile's how many
// still caps it, an unticked entry keeping its place; from everything, it
// says everything but the unticked, so an entry listed meanwhile still
// downloads; from nothing, only the ticked ones (ARCHITECTURE.md, Lists).
// Turning the rest itself makes it the person's: ticked, the whole rest;
// unticked, none of it. A ticked entry you have downloads again, which the
// answer names. Pure, so a test drives it without a screen.

/** One listed entry, as the ticks read it. */
export type TickRow = {
  readonly id: string;
  /** The core's preselection keeps it, which it does with one you have too, as a duplicate it skips. */
  readonly preselected: boolean;
  /** You have it: it starts unticked, and ticked, it downloads again. */
  readonly had: boolean;
  /**
   * Another link of the paste downloads it, so the core doesn't preselect
   * it (`pastedAs`): it starts unticked, as one you have, and ticked, the
   * answer keeps it, by name or by an all-but that leaves it in, the
   * duplicates choice deciding, never to download again.
   */
  readonly pasted: boolean;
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
   * The rows first listed between two touches while the person had turned
   * the rest, each with the start that rest gave it then; without this, a
   * row once in `known` would start as `from` says. `byYou`: that start
   * came from the person's untick of the rest.
   */
  readonly came?: ReadonlyMap<string, { readonly on: boolean; readonly byYou: boolean }>;
  /**
   * Every row listed at a touch, as it was last listed; absent while
   * untouched. A row listed since came from the rest, so it starts as the
   * rest is. One not listed now, as when the page was listed again from its
   * top, still reads as ticked or not as it did, so the answer and its
   * count go on keeping it.
   */
  readonly known?: ReadonlyMap<string, TickRow>;
  /**
   * What a saved answer named (`fromAnswer`): the entries it keeps by name
   * (its list, or its preselection's `also`), each ticked where listed
   * unless you have it, and those it downloads again, which `turned` ticks.
   * The answer goes on naming the ones not listed now, as when the page was
   * listed again from its top, until the person turns them.
   */
  readonly saved?: { readonly keeps: ReadonlySet<string>; readonly again: ReadonlySet<string> };
  /**
   * A saved "all but these" (`fromAnswer`), which keeps a row another link
   * of the paste downloads unless it names it, as the core reads it: such a
   * row starts as any other.
   */
  readonly keepsPasted?: true;
};

export const untouched: Ticks = { from: "preselection", turned: new Map() };

/**
 * You have it, or another link of the paste downloads it: it starts
 * unticked, and Tick all, Only the first and Invert leave it.
 */
export const hadOrPasted = (x: TickRow) => x.had || x.pasted;

const ids = (k: ReadonlyArray<unknown>) =>
  k.every((e) => typeof e === "string") ? (k as ReadonlyArray<string>) : undefined;

/**
 * The ticks a saved answer stands for, as the person left them: its `keep`
 * and its `again` (the entries you have it downloads again). The
 * preselection edited ticks what the core's preselection does, less its
 * `but` and with its `also`; "all but these" ticks every entry but those
 * and the ones you have, the rest and any the core's preselection leaves
 * out now included, as Tick all and those unticks would; a list ticks only
 * its entries; none, nothing. An entry you have is ticked only when
 * `again` names it, so one downloaded since the save, or kept by an answer
 * the CLI wrote without `again`, is skipped as the saved answer would skip
 * it, and never sent to download again. One another link of the paste
 * downloads is ticked where the answer keeps it: named, or left in by an
 * all-but. They count as touched, so the answer they make is the saved
 * one; the entries it names that aren't listed stay in it (`Ticks.saved`).
 * None when `keep` isn't one of them.
 */
export const fromAnswer = (keep: unknown, again: ReadonlyArray<string>): Ticks | undefined => {
  const had = again.map((id): [string, boolean] => [id, true]);
  const saved = (keeps: ReadonlyArray<string>) => ({
    saved: { keeps: new Set(keeps), again: new Set(again) },
  });
  if (keep === "none")
    return { from: "none", turned: new Map(had), known: new Map(), ...saved([]) };
  const edited = (keep as { readonly preselected?: unknown } | null)?.preselected as
    | { readonly but?: unknown; readonly also?: unknown }
    | undefined;
  if (typeof edited === "object" && edited !== null) {
    const off = ids(Array.isArray(edited.but) ? edited.but : []);
    const on = ids(Array.isArray(edited.also) ? edited.also : []);
    if (!off || !on) return undefined;
    // One it both leaves out and downloads again, which the core refuses; the chooser reads it as left out.
    const left = new Set(off);
    const again2 = again.filter((id) => !left.has(id));
    return {
      from: "preselection",
      turned: new Map([
        ...again2.map((id): [string, boolean] => [id, true]),
        ...off.map((id): [string, boolean] => [id, false]),
      ]),
      known: new Map(),
      saved: { keeps: new Set(on), again: new Set(again2) },
    };
  }
  if (Array.isArray(keep)) {
    const on = ids(keep);
    return on && { from: "none", turned: new Map(had), known: new Map(), ...saved(on) };
  }
  const allBut = (keep as { readonly allBut?: unknown } | null)?.allBut;
  const off = Array.isArray(allBut) ? ids(allBut) : undefined;
  return (
    off && {
      from: "allButHad",
      turned: new Map([...off.map((id): [string, boolean] => [id, false]), ...had]),
      known: new Map(),
      ...saved([]),
      keepsPasted: true,
    }
  );
};

/**
 * The rest of the list, when some of it isn't listed yet: how many it holds,
 * when the list's total says, whether the core's preselection takes it, and
 * the most of it the preselection takes when a how many caps it (`upTo`),
 * as the core says now.
 */
export type Rest = {
  readonly count: number | undefined;
  readonly preselected: boolean;
  readonly upTo?: number;
};

export const restTicked = (t: Ticks, r: Rest | undefined) =>
  r !== undefined &&
  (t.turned.get(rest) ?? (t.from === "preselection" ? r.preselected : t.from === "allButHad"));

// Whether the rest is the core's preselection of it: from the preselection,
// with the rest unturned or turned back to what the core says.
const follows = (t: Ticks, r: Rest) =>
  t.from === "preselection" && (t.turned.get(rest) ?? r.preselected) === r.preselected;

/**
 * How many of the rest the answer keeps, when the list's total says: none
 * unticked; while it follows the core's preselection, no more than its how
 * many leaves room for; else all of it, as everything-but carries no how
 * many (ARCHITECTURE.md, Lists).
 */
export const restCountOf = (t: Ticks, r: Rest | undefined): number | undefined => {
  if (r === undefined || !restTicked(t, r)) return 0;
  if (r.count === undefined || r.upTo === undefined || !follows(t, r)) return r.count;
  return Math.min(r.count, r.upTo);
};

/** Whether a how many keeps only part of the ticked rest. */
export const restCapped = (t: Ticks, r: Rest | undefined) =>
  r !== undefined &&
  restTicked(t, r) &&
  follows(t, r) &&
  r.upTo !== undefined &&
  (r.count === undefined || r.upTo < r.count);

// How a row starts before any turn of its own: one you have, unticked; one
// a saved answer keeps by name, ticked; one another link of the paste
// downloads, unticked, but under a saved all-but as any other; one listed
// since a touch while the person had turned the rest, as the rest was when
// the next touch came, else as it is now; any other, as `from` says, the
// core's preselection as it stands now.
const startOf = (t: Ticks, x: TickRow) => {
  if (x.had) return false;
  if (t.saved?.keeps.has(x.id)) return true;
  if (x.pasted && t.keepsPasted !== true) return false;
  const came = t.came?.get(x.id);
  if (came) return came.on;
  const turnedRest = t.turned.get(rest);
  if (t.known !== undefined && !t.known.has(x.id) && turnedRest !== undefined) return turnedRest;
  return t.from === "preselection" ? x.preselected : t.from === "allButHad";
};

export const isTicked = (t: Ticks, x: TickRow, _r?: Rest) =>
  !x.out && (t.turned.get(x.id) ?? startOf(t, x));

/**
 * Whether the person is why the row isn't ticked: they turned it off, or cleared the list
 * ticked only the first few, or unticked the rest it was listed out of. A row the filters leave out, one you have, or one the core's
 * own preselection leaves unticked isn't theirs to answer for.
 */
export const untickedByYou = (t: Ticks, x: TickRow, r: Rest | undefined) =>
  !x.out &&
  !hadOrPasted(x) &&
  !isTicked(t, x, r) &&
  (t.turned.get(x.id) === false ||
    t.from === "none" ||
    // Listed since the rest was unticked, it starts as the rest does.
    (t.known !== undefined && !t.known.has(x.id) && t.turned.get(rest) === false) ||
    t.came?.get(x.id)?.byYou === true);

/**
 * Turns these rows, the rest's key included, ticked or not; a row the
 * filters leave out stays as it is, and so does every row not named, those
 * listed since the last touch included.
 */
export const turn = (
  t: Ticks,
  rows: ReadonlyArray<TickRow>,
  keys: ReadonlyArray<string>,
  on: boolean,
  _r?: Rest,
): Ticks => {
  const out = new Set(rows.flatMap((x) => (x.out ? [x.id] : [])));
  const came = new Map(t.came);
  if (t.known !== undefined && t.turned.has(rest))
    for (const x of rows)
      if (!t.known.has(x.id))
        came.set(x.id, { on: startOf(t, x), byYou: t.turned.get(rest) === false });
  const turned = new Map(t.turned);
  for (const k of keys) if (!out.has(k)) turned.set(k, on);
  return {
    ...t,
    turned,
    came,
    known: new Map([...(t.known ?? []), ...rows.map((x): [string, TickRow] => [x.id, x])]),
  };
};

/**
 * Invert: each of these rows, the rest's key included, ticked if it was
 * unticked and unticked if it was ticked. The rest stands for the entries
 * not listed yet, so they turn with it: one listed later comes in as the
 * rest now is. A row `hadOrPasted` stays as it is, as Tick all leaves it, so
 * inverting twice gives the ticks back; so does a row the filters leave out.
 */
export const invert = (
  t: Ticks,
  rows: ReadonlyArray<TickRow>,
  keys: ReadonlyArray<string>,
  r: Rest | undefined,
): Ticks => {
  const byId = new Map(rows.map((x) => [x.id, x]));
  const [on, off] = [[] as string[], [] as string[]];
  for (const k of keys) {
    const x = byId.get(k);
    if (k === rest) (restTicked(t, r) ? off : on).push(k);
    else if (x && !hadOrPasted(x) && !x.out) (isTicked(t, x, r) ? off : on).push(k);
  }
  return turn(turn(t, rows, off, false, r), rows, on, true, r);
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
  const hiddenRest = restShown ? 0 : (restCountOf(t, r) ?? 0);
  return rows.filter(on).length - shown.filter(on).length + hiddenRest;
};

/** Every row, the rest included, ticked but those `hadOrPasted`, or none: the list as it started, without a how many. */
export const reset = (on: boolean, rows: ReadonlyArray<TickRow>): Ticks => ({
  from: on ? "allButHad" : "none",
  turned: new Map(),
  known: new Map(rows.map((x) => [x.id, x])),
});

export type Count = {
  /** Ticked listed entries, the ones that download again included. */
  readonly listed: number;
  /** Ticked entries you have, which download again, the ones not listed now included. */
  readonly again: number;
  /** Whether the rest is ticked, and how many it holds when known. */
  readonly rest: boolean;
  /** Entries the answer keeps by name that aren't listed now. */
  readonly unlisted: number;
  /** Every entry the answer keeps, when it can be counted. */
  readonly total: number | undefined;
};

// The rows the answer reads: those listed now, then those listed at a touch
// that aren't now (`Ticks.known`).
const rowsOf = (t: Ticks, rows: ReadonlyArray<TickRow>) => {
  const here = new Set(rows.map((x) => x.id));
  return { here, all: [...rows, ...[...(t.known?.values() ?? [])].filter((x) => !here.has(x.id))] };
};

// What the answer names that no row it reads (`rowsOf`) stands for: the
// entries a saved answer left out (`off`), and those it kept by name
// (`keeps`) or downloads again (`again`) that no turn took back.
const unlisted = (t: Ticks, all: ReadonlyArray<TickRow>) => {
  const read = new Set(all.map((x) => x.id));
  const named = (ids: Iterable<string>) =>
    [...ids].filter((id) => !read.has(id) && t.turned.get(id) !== false);
  return {
    off: [...t.turned].flatMap(([id, on]) => (on || id === rest || read.has(id) ? [] : [id])),
    keeps: named(t.saved?.keeps ?? []),
    again: named(t.saved?.again ?? []),
  };
};

// Whether the answer is the core's preselection edited: the ticked rest
// follows a preselection a how many caps.
const editsPreselection = (t: Ticks, r: Rest | undefined): r is Rest =>
  restTicked(t, r) && r?.upTo !== undefined && follows(t, r);

export const countOf = (t: Ticks, rows: ReadonlyArray<TickRow>, r: Rest | undefined): Count => {
  const { here, all } = rowsOf(t, rows);
  const on = all.filter((x) => isTicked(t, x, r));
  const withRest = restTicked(t, r);
  const edits = editsPreselection(t, r);
  const ofRest = restCountOf(t, r);
  const u = unlisted(t, all);
  // The rest holds the ones not listed now, but those the answer names
  // apart from it: every ticked one with the rest unticked, those the
  // preselection left out, as last listed, while it edits it.
  const gone = on.filter((x) => !here.has(x.id) && (!withRest || (edits && !x.preselected)));
  const named = !withRest || edits ? new Set([...u.keeps, ...u.again]).size + gone.length : 0;
  const listed = on.filter((x) => here.has(x.id)).length;
  return {
    listed,
    again: on.filter((x) => x.had).length + u.again.length,
    rest: withRest,
    unlisted: named,
    total: ofRest === undefined ? undefined : listed + named + ofRest,
  };
};

/**
 * The values for the answer's `keep` and `again` slots; none while
 * untouched, so the preselection stands. While the ticked rest follows a
 * preselection a how many caps, the preselection less the unticked and with
 * the ticked it leaves out; uncapped, everything but the unticked, which is
 * the same. The rows listed at a touch that aren't now read as they were
 * last listed, and the entries a saved answer named that no row stands for
 * stay named until turned, so listing less than before loses none.
 */
export const answerOf = (
  t: Ticks,
  rows: ReadonlyArray<TickRow>,
  r: Rest | undefined,
): { readonly keep: unknown; readonly again: ReadonlyArray<string> } | undefined => {
  if (t.known === undefined) return undefined;
  const { here, all } = rowsOf(t, rows);
  const { off: goneOff, keeps: goneKeeps, again: goneAgain } = unlisted(t, all);
  const again = [...all.flatMap((x) => (x.had && isTicked(t, x, r) ? [x.id] : [])), ...goneAgain];
  if (editsPreselection(t, r)) {
    const but = [
      ...all.flatMap((x) =>
        x.preselected && !x.out && !x.had && !isTicked(t, x, r) ? [x.id] : [],
      ),
      ...goneOff,
    ];
    // One not listed now that the person turned on goes in also whatever
    // the preselection said when it was listed, which a lower how many may
    // have changed since; an also the preselection holds costs no place.
    const also = [
      ...all.flatMap((x) =>
        !x.out &&
        isTicked(t, x, r) &&
        (!x.preselected || (!here.has(x.id) && t.turned.get(x.id) === true))
          ? [x.id]
          : [],
      ),
      ...goneKeeps,
    ];
    return {
      keep: {
        preselected: { ...(but.length ? { but } : {}), ...(also.length ? { also } : {}) },
      },
      again,
    };
  }
  if (restTicked(t, r))
    return {
      keep: {
        allBut: [...all.flatMap((x) => (x.out || isTicked(t, x, r) ? [] : [x.id])), ...goneOff],
      },
      again,
    };
  const ids = [
    ...new Set([
      ...all.flatMap((x) => (isTicked(t, x, r) ? [x.id] : [])),
      ...goneKeeps,
      ...goneAgain,
    ]),
  ];
  return { keep: ids.length ? ids : "none", again };
};

/**
 * Only the first `n` listed entries, in listing order, those
 * `hadOrPasted` and those the filters leave out passed over, so `n`
 * download; every other row and the rest unticked. Fewer while fewer are listed.
 */
export const onlyFirst = (rows: ReadonlyArray<TickRow>, n: number): Ticks =>
  turn(
    reset(false, rows),
    rows,
    rows.flatMap((x) => (hadOrPasted(x) || x.out ? [] : [x.id])).slice(0, n),
    true,
    undefined,
  );

/** How many entries Only the first can tick are listed: those it doesn't leave (`hadOrPasted`), the filters keeping them. */
export const fresh = (rows: ReadonlyArray<TickRow>) =>
  rows.filter((x) => !hadOrPasted(x) && !x.out).length;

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

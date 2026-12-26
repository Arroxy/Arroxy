// A list's multiple selection, by DESIGN.md's list rules: click, Cmd/Ctrl+
// click, Shift+click from the anchor, select all, clear. It holds items' ids,
// not rows' places, so it follows each item through updates and filters; a
// row may stand for several items (a list's entries in one section), which
// it selects together, and a row picked itself stays picked whole as items
// join it. Pure, so a test drives it without a screen.

/** One row, in order: its key and the ids of the items it stands for. */
export type Row = { readonly key: string; readonly ids: ReadonlyArray<string> };

export type Selection = {
  readonly picked: ReadonlySet<string>;
  /** The last row clicked without Shift: where a range starts. */
  readonly anchor?: string;
  /** What was picked when the anchor was set: a range adds to it, replacing the range before. */
  readonly base: ReadonlySet<string>;
  /**
   * The row a plain pick took alone, which `follow` keeps picked whole: one
   * that stands for several items, or not for its own key's item. A task's
   * own row isn't kept, so the task stays picked wherever it moves.
   */
  readonly whole?: string;
  /**
   * What Select all took while rows were still to come, and of which list
   * (`of`): each row that comes into it is picked too (`withComers`), but none of
   * `seen`, which the person may have taken out since.
   */
  readonly comes?: { readonly of: string; readonly seen: ReadonlySet<string> };
  /** The rows for several items picked beside others, by key, which `follow` keeps picked as items join them. */
  readonly rows?: ReadonlySet<string>;
};

export const none: Selection = { picked: new Set(), base: new Set() };

/** How a click or key changes the selection: plain replaces it, `toggle` adds or removes, `range` extends. */
export type How = "plain" | "toggle" | "range";

const idsOf = (rows: ReadonlyArray<Row>) => rows.flatMap((r) => r.ids);

/** The rows `s` holds whole, with those of `more` that stand for several items. */
const wholeWith = (s: Selection, more: ReadonlyArray<Row>): ReadonlySet<string> =>
  new Set([
    ...(s.rows ?? []),
    ...(s.whole === undefined ? [] : [s.whole]),
    ...more.flatMap((r) => (r.ids.length === 1 && r.ids[0] === r.key ? [] : [r.key])),
  ]);

/** Whether every item a row stands for is picked. */
export const isPicked = (s: Selection, row: Row) =>
  row.ids.length > 0 && row.ids.every((id) => s.picked.has(id));

/**
 * The selection after a click (or Space, or Shift+arrow) on the row `key`
 * among the rows shown.
 * A range runs from the anchor; with no anchor shown (none yet, or a filter
 * hides it), it runs from `from`, the row focus left, or else `key` alone,
 * and keeps everything picked so far: a range never drops the rest.
 */
export function choose(
  s: Selection,
  rows: ReadonlyArray<Row>,
  key: string,
  how: How,
  from?: string,
): Selection {
  const at = rows.findIndex((r) => r.key === key);
  const row = rows[at];
  if (!row) return s;
  if (how === "range") {
    const anchor = s.anchor === undefined ? -1 : rows.findIndex((r) => r.key === s.anchor);
    const start =
      anchor >= 0
        ? anchor
        : Math.max(
            0,
            rows.findIndex((r) => r.key === (from ?? key)),
          );
    const base = anchor >= 0 ? s.base : s.picked;
    const [a, b] = start < at ? [start, at] : [at, start];
    return {
      picked: new Set([...base, ...idsOf(rows.slice(a, b + 1))]),
      anchor: rows[start]!.key,
      base,
      rows: wholeWith(s, rows.slice(a, b + 1)),
    };
  }
  if (how === "toggle") {
    const picked = new Set(s.picked);
    if (isPicked(s, row)) row.ids.forEach((id) => picked.delete(id));
    else row.ids.forEach((id) => picked.add(id));
    return {
      picked,
      anchor: key,
      base: picked,
      rows: wholeWith(s, [row]),
      ...(s.comes ? { comes: s.comes } : {}),
    };
  }
  const picked = new Set(row.ids);
  if (row.ids.length === 1 && row.ids[0] === key) return { picked, anchor: key, base: new Set() };
  return { picked, anchor: key, base: new Set(), whole: key };
}

/**
 * The selection as it stands: a row a plain pick took alone stays picked
 * whole, the items it gains and loses with it, such as a list's entries
 * arriving. One picked beside others (`rows`) gains items the same way; what
 * leaves it stays picked where it went.
 * `existing` is every row that exists, shown or hidden by a filter or find,
 * which doesn't end the pick; the other functions take the rows shown.
 * While the row is gone, such as a section emptied between a list's
 * entries, nothing is picked, and the row comes back picked.
 */
export const follow = (s: Selection, existing: ReadonlyArray<Row>): Selection => {
  if (s.whole !== undefined) {
    const row = existing.find((r) => r.key === s.whole);
    return { ...s, picked: new Set(row?.ids ?? []) };
  }
  if (!s.rows?.size || s.picked.size === 0) return s;
  const picked = new Set(s.picked);
  const base = new Set(s.base);
  for (const r of existing) {
    if (!s.rows.has(r.key) || isPicked(s, r)) continue;
    // A range made anew keeps the row whole too, where it was picked before the range.
    if (r.ids.every((id) => !s.picked.has(id) || s.base.has(id)))
      for (const id of r.ids) base.add(id);
    for (const id of r.ids) picked.add(id);
  }
  return picked.size === s.picked.size ? s : { ...s, picked, base };
};

/**
 * `s` after a pick, holding whole only those of its `rows` that still are: not
 * one with an item unpicked, nor one a filter shows in part. `existing` as
 * `follow` takes it.
 */
export const stillWhole = (s: Selection, existing: ReadonlyArray<Row>): Selection =>
  s.rows === undefined
    ? s
    : {
        ...s,
        rows: new Set(
          existing.flatMap((r) => (s.rows!.has(r.key) && isPicked(s, r) ? [r.key] : [])),
        ),
      };

/** Every item the rows shown stand for; `coming`: the list they are of, while more of its rows are still to come. */
export const all = (s: Selection, rows: ReadonlyArray<Row>, coming?: string): Selection => {
  const ids = idsOf(rows);
  const picked = new Set([...s.picked, ...ids]);
  return {
    ...(s.anchor === undefined ? {} : { anchor: s.anchor }),
    picked,
    base: picked,
    rows: wholeWith(s, rows),
    ...(coming === undefined ? {} : { comes: { of: coming, seen: new Set(ids) } }),
  };
};

/**
 * The selection with the rows that came into list `of` since Select all took
 * it; `s` itself where none did, or where it took another list or no list that
 * was still filling.  A row the person took out, such as a playlist's, stays
 * out with all that comes into it; one taken is picked whole, as `all` takes it.
 */
export const withComers = (s: Selection, rows: ReadonlyArray<Row>, of: string): Selection => {
  if (s.comes?.of !== of) return s;
  const { seen } = s.comes;
  const fresh = idsOf(rows).filter((id) => !seen.has(id));
  if (fresh.length === 0) return s;
  const out = new Set(
    idsOf(
      rows.filter((r) => r.ids.some((id) => seen.has(id)) && !r.ids.some((id) => s.picked.has(id))),
    ),
  );
  const picked = new Set([...s.picked, ...fresh.filter((id) => !out.has(id))]);
  // Not one that was there: the person may have taken out what has left it since.
  const taken = rows.filter(
    (r) => isPicked({ ...s, picked }, r) && !r.ids.some((id) => seen.has(id)),
  );
  return {
    ...s,
    picked,
    base: picked,
    rows: wholeWith(s, taken),
    comes: { of, seen: new Set([...seen, ...fresh]) },
  };
};

/** The selection as it is, taking no more rows by itself. */
export const settled = ({ comes: _taken, ...s }: Selection): Selection => s;

/** Drops the items that no longer exist; returns `s` itself when nothing went. */
export function prune(s: Selection, exists: (id: string) => boolean): Selection {
  if ([...s.picked].every(exists)) return s;
  const picked = new Set([...s.picked].filter(exists));
  return { ...s, picked, base: new Set([...s.base].filter(exists)) };
}

/** How many picked items no row shown stands for, such as ones a filter hides. */
export const hidden = (s: Selection, rows: ReadonlyArray<Row>) => {
  const shown = new Set(idsOf(rows));
  return [...s.picked].filter((id) => !shown.has(id)).length;
};

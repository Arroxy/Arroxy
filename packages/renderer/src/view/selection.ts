// A list's multiple selection, by DESIGN.md's list rules: click, Cmd/Ctrl+
// click, Shift+click from the anchor, select all, clear. It holds items' ids,
// not rows' places, so it follows each item through updates and filters; a
// row may stand for several items (a list's entries in one section), which
// it selects together, and a row a plain pick took stays picked whole as its
// items change. Pure, so a test drives it without a screen.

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
};

export const none: Selection = { picked: new Set(), base: new Set() };

/** How a click or key changes the selection: plain replaces it, `toggle` adds or removes, `range` extends. */
export type How = "plain" | "toggle" | "range";

const idsOf = (rows: ReadonlyArray<Row>) => rows.flatMap((r) => r.ids);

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
    };
  }
  if (how === "toggle") {
    const picked = new Set(s.picked);
    if (isPicked(s, row)) row.ids.forEach((id) => picked.delete(id));
    else row.ids.forEach((id) => picked.add(id));
    return { picked, anchor: key, base: picked };
  }
  const picked = new Set(row.ids);
  if (row.ids.length === 1 && row.ids[0] === key) return { picked, anchor: key, base: new Set() };
  return { picked, anchor: key, base: new Set(), whole: key };
}

/**
 * The selection as it stands: a row a plain pick took alone stays picked
 * whole, the items it gains and loses with it, such as a list's entries
 * arriving; any other pick, Cmd/Ctrl, a range, all or none, ends that.
 * `existing` is every row that exists, shown or hidden by a filter or find,
 * which doesn't end the pick; the other functions take the rows shown.
 * While the row is gone, such as a section emptied between a list's
 * entries, nothing is picked, and the row comes back picked.
 */
export const follow = (s: Selection, existing: ReadonlyArray<Row>): Selection => {
  if (s.whole === undefined) return s;
  const row = existing.find((r) => r.key === s.whole);
  return { ...s, picked: new Set(row?.ids ?? []) };
};

/** Every item the rows shown stand for. */
export const all = (s: Selection, rows: ReadonlyArray<Row>): Selection => {
  const picked = new Set([...s.picked, ...idsOf(rows)]);
  return { ...(s.anchor === undefined ? {} : { anchor: s.anchor }), picked, base: picked };
};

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

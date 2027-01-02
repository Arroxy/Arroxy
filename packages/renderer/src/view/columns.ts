// Which blocks of a panel stand side by side: a rule for any width and any
// order, so no screen keeps a layout for each.
import { useLayoutEffect, useState, type RefObject } from "react";

/** One block, its sizes in units of the text (`useRoom`). */
export type Block<Id extends string> = {
  readonly id: Id;
  /** The least width it reads well in. */
  readonly needs: number;
  /** About how tall it is at a width, from what it holds and never from what is picked in it, so no press moves it to another column. */
  readonly tall: (width: number) => number;
  /** Others stand beside it, and a column beside it grows no taller than it. */
  readonly leads?: boolean;
  /** It reads better the wider it is, so what comes after it doesn't narrow it with a column of its own, unless that leads. */
  readonly spreads?: boolean;
};

export type Column<Id extends string> = { readonly ids: ReadonlyArray<Id>; readonly width: number };

/** Between two columns, and between two blocks of one. */
export const columnGap = 1.5;
const blockGap = 1.25;

/**
 * The rows of columns `blocks` make in `room`, in their order: each goes under
 * the one before it while that column stays no taller than the tallest block
 * that leads the row, else into a new column while there is room, else into a
 * row of its own below. A row's last column takes the width that is left.
 */
export const columnsOf = <Id extends string>(
  blocks: ReadonlyArray<Block<Id>>,
  room: number,
): ReadonlyArray<ReadonlyArray<Column<Id>>> => {
  const rows: Array<ReadonlyArray<Column<Id>>> = [];
  let at = 0;
  while (at < blocks.length) {
    const taken = rowFrom(blocks.slice(at), room);
    const row = taken.some((c) => c.some((b) => b.leads)) ? taken : [[blocks[at]!]];
    const widths = row.map((c) => Math.max(...c.map((b) => b.needs)));
    const others = widths.slice(0, -1).reduce((sum, w) => sum + w + columnGap, 0);
    rows.push(
      row.map((c, i) => ({
        ids: c.map((b) => b.id),
        width: i === row.length - 1 ? Math.max(0, room - others) : widths[i]!,
      })),
    );
    at += row.reduce((n, c) => n + c.length, 0);
  }
  return rows;
};

const rowFrom = <Id extends string>(
  blocks: ReadonlyArray<Block<Id>>,
  room: number,
): ReadonlyArray<ReadonlyArray<Block<Id>>> => {
  const row: Array<Array<Block<Id>>> = [[blocks[0]!]];
  const needs = (c: ReadonlyArray<Block<Id>>) => Math.max(...c.map((b) => b.needs));
  // The width the last column would take, holding `c`.
  const left = (before: ReadonlyArray<ReadonlyArray<Block<Id>>>) =>
    room - before.reduce((sum, c) => sum + needs(c) + columnGap, 0);
  const tall = (c: ReadonlyArray<Block<Id>>, width: number) =>
    c.reduce((sum, b) => sum + b.tall(width), blockGap * (c.length - 1));
  for (const b of blocks.slice(1)) {
    const last = row.at(-1)!;
    const most = Math.max(
      0,
      ...[...row.flat(), b].filter((k) => k.leads).map((k) => k.tall(k.needs)),
    );
    const under = [...last, b];
    const width = left(row.slice(0, -1));
    if (width >= needs(under) && tall(under, width) <= most) {
      last.push(b);
      continue;
    }
    const rest = left(row);
    if (rest < b.needs) break;
    if (!b.leads && (last.some((k) => k.spreads) || b.tall(rest) > most)) break;
    row.push([b]);
  }
  return row;
};

/** `ids` cut where `is` changes, each run with what it said. */
export const runsOf = <T>(
  ids: ReadonlyArray<T>,
  is: (id: T) => boolean,
): ReadonlyArray<{ readonly is: boolean; readonly ids: ReadonlyArray<T> }> => {
  const runs: Array<{ readonly is: boolean; readonly ids: Array<T> }> = [];
  for (const id of ids) {
    const last = runs.at(-1);
    if (last?.is === is(id)) last.ids.push(id);
    else runs.push({ is: is(id), ids: [id] });
  }
  return runs;
};

/** Two columns, each read down, so what opens in one moves only what is under it there; one where there is one thing. */
export const halves = <T>(of: ReadonlyArray<T>): ReadonlyArray<ReadonlyArray<T>> => {
  const first = Math.ceil(of.length / 2);
  return [of.slice(0, first), of.slice(first)].filter((half) => half.length > 0);
};

/**
 * The width of `at`, in units of 1 rem that grow with larger text
 * (`calc(1rem * var(--words))`), once it is drawn: 0 before.
 */
export function useRoom(at: RefObject<HTMLElement | null>): number {
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = at.current;
    if (!el) return;
    const measure = () => {
      const root = getComputedStyle(document.documentElement);
      const words = Math.max(1, parseFloat(root.getPropertyValue("--text-scale")) || 1);
      setRoom(el.clientWidth / ((parseFloat(root.fontSize) || 16) * words));
    };
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [at]);
  return room;
}

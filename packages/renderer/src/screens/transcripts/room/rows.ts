// How a text's lines stand on the page: a row for each sentence, with when it
// begins, as a sentence is what a person reads, hears again and has explained.
// A line that ends none goes on in its row, so captions with no full stops, as a
// site's automatic ones, read as the paragraphs the core tells apart.
import type { Passage } from "@/store";
import type { Line } from "./player";

export type Matches = NonNullable<Passage["matches"]>;
export interface Row {
  /** When it begins, which tells it from every other. */
  readonly at: number;
  /** The number of its first line among all the text's. */
  readonly first: number;
  readonly lines: ReadonlyArray<Line>;
  /** What a search found in each of its lines; none without a search. */
  readonly matches?: ReadonlyArray<Matches> | undefined;
}

const ENDS = /[.!?\u2026\u3002\uff01\uff1f\u061f\u0964]["'\u201d\u2019\u00bb)\]]*$/u;

/** Where each line begins in its passage's text, which the passage's matches count in. */
const startsIn = ({ text, lines = [] }: Passage): ReadonlyArray<number> => {
  let from = 0;
  return lines.map((l) => {
    const at = Math.max(from, text.indexOf(l.text, from));
    from = at + l.text.length;
    return at;
  });
};
const matchesOf = (p: Passage): ReadonlyArray<Matches> | undefined => {
  if (p.matches === undefined || p.lines === undefined) return undefined;
  const starts = startsIn(p);
  return p.lines.map((l, i) => {
    const [from, to] = [starts[i]!, starts[i]! + l.text.length];
    return p
      .matches!.filter((m) => m.to > from && m.from < to)
      .map((m) => ({ from: Math.max(0, m.from - from), to: Math.min(to, m.to) - from }));
  });
};

/**
 * The rows of `passages`, whose first lines `firstOf` numbers by when each
 * passage begins; `found`: those alone that hold what a search found.
 */
export const rowsOf = (
  passages: ReadonlyArray<Passage>,
  firstOf: ReadonlyMap<number, number>,
  found = false,
): ReadonlyArray<Row> =>
  passages.flatMap((p) => {
    const first = firstOf.get(p.at);
    const lines = p.lines ?? [];
    if (first === undefined) return [];
    const matches = matchesOf(p);
    const rows: Array<Row> = [];
    let from = 0;
    lines.forEach((l, i) => {
      if (i < lines.length - 1 && !ENDS.test(l.text)) return;
      const its = matches?.slice(from, i + 1);
      if (!found || its?.some((m) => m.length > 0))
        rows.push({
          at: lines[from]!.at,
          first: first + from,
          lines: lines.slice(from, i + 1),
          matches: its,
        });
      from = i + 1;
    });
    return rows;
  });
/** The number of each passage's first line, by when the passage begins. */
export const firstLines = (passages: ReadonlyArray<Passage>): ReadonlyMap<number, number> => {
  let first = 0;
  return new Map(
    passages.map((p) => {
      const at = first;
      first += p.lines?.length ?? 0;
      return [p.at, at];
    }),
  );
};

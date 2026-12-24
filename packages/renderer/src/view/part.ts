// The part to download as the part picker draws it: the item's chapters,
// a span of it, and how each control changes that span. A span is in ms
// from the item's start; with no length known its end may be `OPEN`, the
// end whatever it is. What the core is sent comes from `rangeOf`: nothing
// for the whole item, and no start at 0 or end at the length. Whether a
// part fits the item is the core's to say (its `refused`), never checked
// here: only whether typed text is a time, and the contract's own rule that
// a part ends after it starts.
import { Schema } from "effect";
import { Section } from "@arroxy/contract/values";
import { lengthTyped } from "@arroxy/client/length";

/** One of the offer's chapters: ms from the item's start, its end filled by the core. */
export type Chapter = {
  readonly title?: string | undefined;
  readonly start: number;
  readonly end: number;
};
export type Span = { readonly from: number; readonly to: number };
/** A part as the contract's `section.range` holds it. */
export type Range = { readonly from?: number; readonly to?: number };

/** The end of an item whose length isn't known. */
export const OPEN = Number.POSITIVE_INFINITY;
/** The shortest part the timeline makes: its edges stay this far apart. */
export const GAP = 1000;

const isSection = Schema.is(Section.strict);

// A chapter's own number where its title starts with one, as "02- Levels" does.
const leading = /^\s*(\d+)\s*[-.:)]\s*/u;

/**
 * Each chapter's number, title and label. When any title starts with a
 * number, each shows its own (none for one without, such as "Introduction")
 * and its title drops it; otherwise each is numbered by its place. A chapter
 * with no title reads `untitled(place)`. The label, which the summary, the
 * timeline's blocks and its tip use, is the number, else the title.
 */
export const chapterNames = (
  chapters: ReadonlyArray<Chapter>,
  untitled: (place: number) => string,
) => {
  const own = chapters.some((c) => leading.test(c.title ?? ""));
  return chapters.map((c, i) => {
    const number = own ? (leading.exec(c.title ?? "")?.[1] ?? "") : String(i + 1);
    const title = (c.title ?? "").replace(leading, "").trim() || untitled(i + 1);
    return { number, title, label: number || title };
  });
};

/** A span from a part as the core holds it; an absent end is the length, else `OPEN`. */
export const spanOf = (r: Range | undefined, length: number | undefined): Span | undefined =>
  r === undefined ? undefined : { from: r.from ?? 0, to: r.to ?? length ?? OPEN };

/** Whether a span is the whole item: from its start to its end. */
export const isWhole = (p: Span | undefined, length: number | undefined) =>
  p === undefined || (p.from <= 0 && (p.to === OPEN || p.to === length));

/** The part a `section.range` value names: none for `none`, which is the whole item. */
export const partIn = (v: unknown): Range | undefined =>
  v == null || v === "none" ? undefined : (v as Range);

/**
 * What the core is sent for a span: nothing for the whole item; a start
 * only above 0 and no end at the length, so a part to the end stays to the
 * end. An end typed past the length is sent, for the core to refuse.
 */
export const rangeOf = (p: Span | undefined, length: number | undefined): Range | undefined =>
  p === undefined || isWhole(p, length)
    ? undefined
    : {
        ...(p.from > 0 ? { from: p.from } : {}),
        ...(p.to === OPEN || p.to === length ? {} : { to: p.to }),
      };

/** How much of a chapter a span takes. */
export const shareOf = (c: Chapter, p: Span | undefined): "all" | "some" | "none" =>
  p === undefined || c.end <= p.from || c.start >= p.to
    ? "none"
    : c.start >= p.from && c.end <= p.to
      ? "all"
      : "some";

/** The first and last chapters a span touches, wholly or in part. */
export const touchedBy = (
  chapters: ReadonlyArray<Chapter>,
  p: Span | undefined,
): readonly [number, number] | undefined => {
  const on = chapters.flatMap((c, i) => (shareOf(c, p) === "none" ? [] : [i]));
  return on.length ? [on[0]!, on.at(-1)!] : undefined;
};

/** The run of chapters from `a` to `z`, either way round, as one span. */
export const runOf = (chapters: ReadonlyArray<Chapter>, a: number, z: number): Span => ({
  from: chapters[Math.min(a, z)]!.start,
  to: chapters[Math.max(a, z)]!.end,
});

/** A click on a chapter: it alone, or the whole item when it alone is the part already. */
export const aloneOf = (chapters: ReadonlyArray<Chapter>, p: Span | undefined, i: number) => {
  const c = chapters[i]!;
  return p !== undefined && p.from === c.start && p.to === c.end
    ? undefined
    : runOf(chapters, i, i);
};

/**
 * A tick on chapter `i` of the list: with no part, it alone; one before or
 * after the part takes every chapter up to it; one partly in becomes wholly
 * in; the only one in the part leaves it, the whole item again; the first
 * or last of a run leaves it, shrinking the part; one in the middle cuts
 * the part after it.
 */
export const tickOf = (
  chapters: ReadonlyArray<Chapter>,
  p: Span | undefined,
  i: number,
): Span | undefined => {
  const c = chapters[i]!;
  const r = touchedBy(chapters, p);
  if (p === undefined || r === undefined) return runOf(chapters, i, i);
  const [a, z] = r;
  if (i < a) return { from: c.start, to: p.to };
  if (i > z) return { from: p.from, to: c.end };
  if (shareOf(c, p) === "some")
    return { from: Math.min(p.from, c.start), to: Math.max(p.to, c.end) };
  if (a === z) return undefined;
  if (i === a) return { from: c.end, to: p.to };
  if (i === z) return { from: p.from, to: c.start };
  return { from: p.from, to: c.end };
};

/** The chapter a time falls in, the last one taking its own end; -1 in a gap. */
export const chapterAt = (chapters: ReadonlyArray<Chapter>, ms: number) =>
  chapters.findIndex((c, i) => ms >= c.start && (ms < c.end || i === chapters.length - 1));

/**
 * A time an edge is dragged to, stuck to the nearest of the item's start,
 * a chapter's start and its end when within `near` ms; `free` (Alt held)
 * leaves it where it is.
 */
export const stuck = (
  ms: number,
  chapters: ReadonlyArray<Chapter>,
  length: number,
  near: number,
  free: boolean,
) => {
  if (free) return ms;
  const edges = [0, ...chapters.map((c) => c.start), length];
  const best = edges.reduce((b, e) => (Math.abs(e - ms) < Math.abs(b - ms) ? e : b));
  return Math.abs(best - ms) <= near ? best : ms;
};

/** A span with one edge moved to `v`, held inside 0 and the length and `GAP` from the other. */
export const moved = (p: Span, edge: "from" | "to", v: number, length: number): Span => {
  const at = Math.max(0, Math.min(length, v));
  return edge === "from"
    ? { from: Math.max(0, Math.min(at, p.to - GAP)), to: p.to }
    : { from: p.from, to: Math.min(length, Math.max(at, p.from + GAP)) };
};

/** The nearest whole second to `ms`, but for the item's end, which seldom falls on one. */
export const second = (ms: number, length: number) =>
  ms >= length ? length : Math.min(length, Math.round(ms / 1000) * 1000);

/**
 * An edge dragged to `ms`, wherever between two seconds that is: `drawn`,
 * where it stands meanwhile, and `part`, the span it makes, which takes a
 * whole second or what the edge is `stuck` to.
 */
export const draggedTo = (
  p: Span,
  edge: "from" | "to",
  ms: number,
  chapters: ReadonlyArray<Chapter>,
  length: number,
  near: number,
  free: boolean,
): { readonly drawn: number; readonly part: Span } => {
  const to = stuck(ms, chapters, length, near, free);
  return {
    drawn: moved(p, edge, to, length)[edge],
    part: moved(p, edge, to === ms ? second(ms, length) : to, length),
  };
};

/**
 * Where a key moves an edge: Right or Up a second on, Left or Down a second
 * back, a minute with Shift; Page Up and Page Down a minute; Home and End
 * to the item's start and end. Undefined for any other key.
 */
export const stepped = (
  p: Span,
  edge: "from" | "to",
  key: string,
  shift: boolean,
  length: number,
): Span | undefined => {
  const v = p[edge];
  const step = shift ? 60_000 : 1000;
  const to: Readonly<Record<string, number>> = {
    ArrowRight: v + step,
    ArrowUp: v + step,
    ArrowLeft: v - step,
    ArrowDown: v - step,
    PageUp: v + 60_000,
    PageDown: v - 60_000,
    Home: 0,
    End: length,
  };
  return key in to ? moved(p, edge, to[key]!, length) : undefined;
};

/** The two fields' text, as typed. */
export type Typed = { readonly from: string; readonly to: string };

/**
 * What typed times say: a part; the whole item (both empty); or which field
 * is wrong and why, checked in this order: the start isn't a time, the end
 * isn't, the part doesn't end after it starts (the contract's rule; an empty
 * end is the length, unknown when `length` is).
 */
export const typedPart = (
  t: Typed,
  length: number | undefined,
):
  | { readonly whole: true }
  | { readonly span: Span }
  | { readonly wrong: "from" | "to"; readonly why: "notStart" | "notEnd" | "order" } => {
  const f = lengthTyped(t.from);
  const e = lengthTyped(t.to);
  if (!f.ok) return { wrong: "from", why: "notStart" };
  if (!e.ok) return { wrong: "to", why: "notEnd" };
  if (f.value === undefined && e.value === undefined) return { whole: true };
  const from = f.value ?? 0;
  const to = e.value ?? length;
  if (!isSection({ ...(from > 0 ? { from } : {}), ...(to === undefined ? {} : { to }) }))
    return { wrong: "from", why: "order" };
  return { span: { from, to: to ?? OPEN } };
};

/** How the summary names what a span takes, as a catalog key under `part.what` and its values. */
export type What =
  | { readonly key: "part" }
  | { readonly key: "chapter"; readonly title: string }
  | { readonly key: "partOf"; readonly label: string }
  | {
      readonly key: "chapters" | "partOfFirst" | "partOfLast" | "partOfBoth";
      readonly first: string;
      readonly last: string;
    };

/**
 * What a span takes in the chapters' words: one chapter whole by its title,
 * part of one by its label, a run by its end chapters' labels, each end
 * marked when only part of it is taken; with no chapter touched, a part.
 */
export const whatOf = (
  chapters: ReadonlyArray<Chapter>,
  names: ReadonlyArray<{ readonly title: string; readonly label: string }>,
  p: Span,
): What => {
  const r = touchedBy(chapters, p);
  if (r === undefined) return { key: "part" };
  const [a, z] = r;
  const some = (i: number) => shareOf(chapters[i]!, p) === "some";
  if (a === z)
    return some(a)
      ? { key: "partOf", label: names[a]!.label }
      : { key: "chapter", title: names[a]!.title };
  const key =
    some(a) && some(z)
      ? "partOfBoth"
      : some(a)
        ? "partOfFirst"
        : some(z)
          ? "partOfLast"
          : "chapters";
  return { key, first: names[a]!.label, last: names[z]!.label };
};

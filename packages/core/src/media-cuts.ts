// Media's time arithmetic: which stretches of the media a pass keeps, and
// how chapters, SponsorBlock's segments and subtitle cues move with them.
// Pure; every time is in milliseconds from the source's start.

import type { Chapter, Kept } from "@arroxy/engine/processor";
import type { Chapter as SiteChapter } from "@arroxy/engine/values";

export type { SiteChapter };

// A stretch SponsorBlock's users reported, by its category's contract name.
export interface Segment {
  readonly start: number;
  readonly end: number;
  readonly category: string;
}

// What a pass cuts: a section it keeps, or segments it cuts out; never
// both, since a section carries no SponsorBlock.
export interface Cut {
  readonly section?: { readonly from?: number; readonly to?: number };
  readonly segments?: ReadonlyArray<Segment>;
}

// SponsorBlock's own names for its categories, as its chapters' titles.
const categoryTitles: { readonly [category: string]: string } = {
  sponsor: "Sponsor",
  selfpromo: "Unpaid/Self Promotion",
  intro: "Intermission/Intro Animation",
  outro: "Endcards/Credits",
  preview: "Preview/Recap",
  music_offtopic: "Non-Music Section",
  filler: "Filler Tangent",
};
export const segmentTitle = (category: string): string => categoryTitles[category] ?? category;

// Segments in order, clamped to the media, the empty dropped, each overlap
// given to the one that starts first.
export const orderSegments = (
  segments: ReadonlyArray<Segment>,
  duration?: number,
): ReadonlyArray<Segment> => {
  const out: Array<Segment> = [];
  for (const s of [...segments].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const start = Math.max(s.start, out.at(-1)?.end ?? 0, 0);
    const end = duration === undefined ? s.end : Math.min(s.end, duration);
    if (end > start) out.push({ ...s, start, end });
  }
  return out;
};

// The stretches a pass keeps, or undefined when it keeps everything.
export const keptOf = (cut: Cut, duration?: number): ReadonlyArray<Kept> | undefined => {
  if (cut.section !== undefined) {
    const from = Math.max(0, cut.section.from ?? 0);
    const to =
      cut.section.to === undefined
        ? undefined
        : duration === undefined
          ? cut.section.to
          : Math.min(cut.section.to, duration);
    if (from === 0 && to === undefined) return undefined;
    return [to === undefined ? { from } : { from, to: Math.max(to, from) }];
  }
  const segments = orderSegments(cut.segments ?? [], duration);
  if (segments.length === 0) return undefined;
  const kept: Array<Kept> = [];
  let at = 0;
  for (const s of segments) {
    if (s.start > at) kept.push({ from: at, to: s.start });
    at = Math.max(at, s.end);
  }
  if (duration === undefined) kept.push({ from: at });
  else if (at < duration) kept.push({ from: at, to: duration });
  return kept;
};

// How long the kept stretches run; undefined when the last runs to an
// unknown end.
export const keptLength = (kept: ReadonlyArray<Kept>, duration?: number): number | undefined => {
  let total = 0;
  for (const k of kept) {
    const to = k.to ?? duration;
    if (to === undefined) return undefined;
    total += Math.max(0, to - k.from);
  }
  return total;
};

// How long the kept stretches of a stream `length` long run in all, and
// how much of that lies before `stopsAt`, where its data stops.
export const keptBefore = (
  kept: ReadonlyArray<Kept>,
  stopsAt: number,
  length: number,
): { readonly asked: number; readonly got: number } => {
  const upTo = (end: number) =>
    kept.reduce((sum, k) => sum + Math.max(0, Math.min(k.to ?? length, end) - k.from), 0);
  return { asked: upTo(length), got: upTo(stopsAt) };
};

/** Whether a file with these stretches of its item holds the whole of it, as far as anyone can say. */
export const holdsWhole = (
  held: { readonly kept?: ReadonlyArray<Kept> | undefined } | undefined,
): boolean =>
  held !== undefined &&
  (held.kept === undefined ||
    (held.kept.length === 1 && held.kept[0]!.from === 0 && held.kept[0]!.to === undefined));

// The stretches of an item a file holds that was cut to `inner` from a file
// holding `outer` of it, each undefined for whole.
export const through = (
  outer: ReadonlyArray<Kept> | undefined,
  inner: ReadonlyArray<Kept> | undefined,
): ReadonlyArray<Kept> | undefined => {
  if (outer === undefined || inner === undefined) return outer ?? inner;
  return inner.flatMap((i) => {
    let offset = 0;
    return outer.flatMap((o): ReadonlyArray<Kept> => {
      const at = offset;
      offset += (o.to ?? Number.POSITIVE_INFINITY) - o.from;
      const from = Math.max(i.from, at);
      const to = Math.min(i.to ?? Number.POSITIVE_INFINITY, offset);
      if (to <= from) return [];
      const start = o.from + from - at;
      return [Number.isFinite(to) ? { from: start, to: o.from + to - at } : { from: start }];
    });
  });
};

// Where a stretch of the source lands in the output: the kept pieces of
// it, which always meet in the output, since what lies between them is
// cut; undefined when nothing of it is kept.
export const mapSpan = (
  kept: ReadonlyArray<Kept> | undefined,
  start: number,
  end: number,
): { readonly start: number; readonly end: number } | undefined => {
  if (kept === undefined) return end > start ? { start, end } : undefined;
  let offset = 0;
  let first: number | undefined;
  let last: number | undefined;
  for (const k of kept) {
    const to = k.to ?? Number.POSITIVE_INFINITY;
    const a = Math.max(start, k.from);
    const b = Math.min(end, to);
    if (b > a) {
      first ??= a - k.from + offset;
      last = b - k.from + offset;
    }
    offset += to - k.from;
  }
  return first === undefined || last === undefined || last <= first
    ? undefined
    : { start: first, end: last };
};

// A site's chapters with every end known: the next one's start, else the
// media's end.
export const filledChapters = (
  chapters: ReadonlyArray<SiteChapter>,
  duration?: number,
): ReadonlyArray<Chapter> => {
  const sorted = [...chapters].sort((a, b) => a.start - b.start);
  return sorted.flatMap((c, i) => {
    const end = c.end ?? sorted[i + 1]?.start ?? duration;
    return end === undefined || end <= c.start ? [] : [{ start: c.start, end, title: c.title }];
  });
};

// Chapters as the output holds them once `kept` is cut: shifted, trimmed,
// and gone when nothing of them is kept.
export const shiftChapters = (
  chapters: ReadonlyArray<Chapter>,
  kept: ReadonlyArray<Kept> | undefined,
): ReadonlyArray<Chapter> =>
  chapters.flatMap((c) => {
    const span = mapSpan(kept, c.start, c.end);
    return span === undefined ? [] : [{ ...span, title: c.title }];
  });

// Chapters with SponsorBlock's segments marked: each segment a chapter of
// its category, the chapters around it trimmed or split, and stretches no
// chapter covers left untitled.
export const markSegments = (
  chapters: ReadonlyArray<Chapter>,
  segments: ReadonlyArray<Segment>,
  duration?: number,
): ReadonlyArray<Chapter> => {
  const ordered = orderSegments(segments, duration);
  if (ordered.length === 0) return chapters;
  const end = duration ?? Math.max(...ordered.map((s) => s.end), ...chapters.map((c) => c.end));
  const base: ReadonlyArray<Chapter> =
    chapters.length > 0 ? chapters : [{ start: 0, end, title: "" }];
  const pieces = base.flatMap((c) => {
    const out: Array<Chapter> = [];
    let at = c.start;
    for (const s of ordered) {
      if (s.end <= at || s.start >= c.end) continue;
      if (s.start > at) out.push({ start: at, end: s.start, title: c.title });
      at = Math.max(at, s.end);
    }
    if (at < c.end) out.push({ start: at, end: c.end, title: c.title });
    return out;
  });
  return [
    ...pieces,
    ...ordered.map((s) => ({ start: s.start, end: s.end, title: segmentTitle(s.category) })),
  ].sort((a, b) => a.start - b.start);
};

// How far outside a kept stretch a keyframe may lie and still start or end
// it, in ms.  SponsorBlock's times are people's, a few frames off the scene
// cut the site's encoder put a keyframe on: that keyframe, just inside the
// segment, is the cut they meant, and moving inward past it would drop up
// to a whole group of pictures of what they kept.
const SNAP_REACH = 250;

// Kept stretches moved onto the picture's keyframes, `keyframes` in order,
// so that a copied picture repeats no frame where two stretches meet and
// shows at most a quarter second at each edge of a cut segment, where that
// edge misses the keyframe the site cut on (a segment under half a second
// may show whole): each starts at the last keyframe at most
// `SNAP_REACH` before its start, else the first at or after it, and ends at
// the first at most `SNAP_REACH` after its end, else the last at or before
// it; one that runs to the media's end stays open, and one left empty goes.
// Unmoved when no keyframe is known.
export const snapKept = (
  kept: ReadonlyArray<Kept>,
  keyframes: ReadonlyArray<number>,
  duration?: number,
): ReadonlyArray<Kept> => {
  if (keyframes.length === 0) return kept;
  const out: Array<Kept> = [];
  for (const k of kept) {
    // Never back into the stretch before, which ends on a keyframe.
    const floor = out.at(-1)?.to ?? 0;
    const from =
      k.from <= 0
        ? 0
        : (keyframes.findLast(
            (t) => t <= k.from + 0.001 && t >= k.from - SNAP_REACH && t >= floor,
          ) ?? keyframes.find((t) => t >= k.from - 0.001));
    if (from === undefined) continue;
    const end =
      k.to === undefined || (duration !== undefined && k.to >= duration) ? undefined : k.to;
    if (end === undefined) {
      out.push({ from });
      continue;
    }
    const to =
      keyframes.find((t) => t >= end - 0.001 && t <= end + SNAP_REACH) ??
      keyframes.findLast((t) => t <= end + 0.001);
    if (to !== undefined && to > from) out.push({ from, to });
  }
  return out;
};

// The keyframe of `keyframes` nearest `t` among those more than a
// millisecond past `after`; undefined when none is.
export const nearestAfter = (
  keyframes: ReadonlyArray<number>,
  t: number,
  after: number,
): number | undefined =>
  keyframes
    .filter((k) => k > after + 1)
    .reduce<number | undefined>(
      (best, k) => (best === undefined || Math.abs(k - t) < Math.abs(best - t) ? k : best),
      undefined,
    );

// How far before a time the processor's `keyframes` finds keyframes.
const KEYFRAME_REACH = 20_000;

// The keyframe of `keyframes` a copy starting at `t` begins on: the last at
// or before it, within the reach the processor's `keyframes` looks back;
// undefined when none is known there.
export const keyframeAtOrBefore = (
  keyframes: ReadonlyArray<number>,
  t: number,
): number | undefined => keyframes.findLast((k) => k <= t + 1 && k >= t - KEYFRAME_REACH);

// One file a split into chapters makes: its number in order from 1, its
// chapter's title, and the stretch of the media it keeps; `to` absent runs
// to the end.
export interface ChapterFile {
  readonly number: number;
  readonly title: string;
  readonly from: number;
  readonly to?: number;
}

// The files a split makes of media holding `chapters`, in its own time:
// together they hold all of it, the first from its start, the last to its
// end, each next one from its chapter's start.  With `keyframes`, those of
// a copied picture, each start moves to the keyframe at or before it, which
// the file before ends on, so no frame repeats or goes missing (`Make.keep`
// starts a copied stretch there anyway); a chapter whose start finds none
// past the previous start, within the 20 s the processor's `keyframes`
// looks before it, joins the file before.  Unmoved when no keyframe is
// known.  Fewer than two files is no split: none.
export const chapterFiles = (
  chapters: ReadonlyArray<Chapter>,
  duration?: number,
  keyframes?: ReadonlyArray<number>,
): ReadonlyArray<ChapterFile> => {
  const sorted = [...chapters]
    .filter((c) => duration === undefined || c.start < duration)
    .sort((a, b) => a.start - b.start);
  const starts: Array<{ readonly at: number; readonly title: string }> = [];
  for (const [i, c] of sorted.entries()) {
    if (i === 0) {
      starts.push({ at: 0, title: c.title });
      continue;
    }
    const prev = starts.at(-1)!.at;
    const at =
      keyframes === undefined || keyframes.length === 0
        ? c.start
        : keyframes.findLast((t) => t <= c.start + 0.001 && t >= c.start - KEYFRAME_REACH);
    if (at === undefined || at <= prev + 1) continue;
    starts.push({ at, title: c.title });
  }
  if (starts.length < 2) return [];
  return starts.map((s, i) => {
    const next = starts[i + 1]?.at;
    return {
      number: i + 1,
      title: s.title,
      from: s.at,
      ...(next === undefined ? {} : { to: next }),
    };
  });
};

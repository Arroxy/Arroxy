// The queue's one progress figure: bytes downloaded over every task added
// since none of the batch's own tasks last went on (below), which Tasks weighs
// so no two clients disagree.  This is the batch's rule; Tasks says what each unended task
// weighs now.
//
// The batch is this start's: a restart begins it again from the tasks
// still unended.  It also ends once none of its unended tasks goes on, each
// waiting paused or on a person (`waitingOf`): a new one then begins from
// those, so the figure says the bytes of what is left, never those of
// downloads that finished before it stopped.  Why: a paused download may
// wait for good, and the figure beside "Paused" would otherwise count
// finished downloads for as long as it does.  The figure steps back when a
// task joins, and drops only when the batch ends so; it never drops when one
// ends done while others go on: such a task counts as done at the size it
// last had of its own.  A task that ends cancelled or failed leaves the batch, since
// its bytes will never come: the figure then counts only what still does.
// So does one that ends as a duplicate, which fetched none.
// A task removed from the list counts as one that ended done.
//
// Its numbers are the downloads' sizes, as each task's own record says,
// and `share`, how far the work is, which a bar and the percent show,
// follows them: `done` over `total`.  A pass, a merge or a conversion,
// reads its file's bytes again, but no client can tell how long it takes,
// so it counts in nothing but this: while any task has a pass still to
// run, the share stops at 99%, so a queue whose downloads are in never
// reads finished while their merges run.  `share` is sent only then.
// `finishing` says that the downloads are in: each one the figure counts has
// its bytes, a paused one too, and none without a size in bytes, such as
// subtitles or a list still walked, has something to fetch.  What is left is
// work on the files, such as a merge, a conversion or the move into their
// folder, and what a pass still takes along, such as a cover.  One without a
// size that waits on a person, on a hold that may last or for its start time
// doesn't keep it from being said.  An estimated size
// can't show it, since a download that passes its estimate raises the total
// to what it has.
// The time left is the bytes left over the downloads' speed, and absent
// while a download is left out for its size (`unsized`).  While
// any unended task has no size, as before its probe answers or while a
// download the site gave no size for runs, the figure is
// unknown, never a guess: so it steps back once, when the last size is
// known.  A downloader's own count, such as
// yt-dlp's from the fragments so far, is no size, and when the offer leaves
// out one format's size, neither is the approximate size it gave for another.
// A part of an item weighs only what its downloader says its pieces hold,
// never its formats' whole sizes.  An estimate is the one exception, the
// bitrate's over the pieces' length for a part or the offer's approximate
// size for a whole download: the figure then carries `estimate`, which a
// client shows as one, corrected as the pieces arrive, and drops once every
// task's bytes are counted.  A list's walk and a task whose main step has no
// size in bytes (subtitles, a rework) are left out, and a task that ends without
// ever having a size of its own, as a list's task or one cancelled before
// its probe answered, leaves the batch.
//
// A task with no size that waits on a person, paused (by its own want, its
// add's or the queue's) or needing them (held for a sign-in, asking), or
// that is held on a hold that may last (a site that refused this network, a
// cooldown, a route down), is left out too, until it goes on: it then
// joins, and the figure steps back once.  The queue's record counts the
// downloads left out so beside a known figure (`unsized`), which a client
// says after it.  One held on a hold that passes by itself as other work
// ends or in moments (a free slot, the site's cap or spacing, a short
// backoff, a tool being set up) keeps the figure waiting for its size, as
// one whose look-up runs does.  Why: such a wait may last for good, and one
// paused or blocked link that was never probed would leave every
// download's figure unknown until it went on.  A task that waits with a
// size keeps counting, with the bytes it has, so pausing a download moves
// the figure only when nothing else goes on and the batch ends.
//
// A look-up's task while it waits quietly is no download yet: the figure
// and the queue's counts by state and by section leave it out until its
// Download, as Needs you does, and each count's ref leaves it out (through
// the task filter `quietLookUp`, or by having no section), so the list a
// count opens holds what it counted.  A watch of the queue sends its record
// on each task change, a download's progress at most once a second.
//
// Why: every number shown is a real size, the bar and the percent say what
// the sizes beside them say, and the figure steps back only as tasks join,
// once per add and for a list as its walk adds its tasks, or as a person
// cancels a download or one fails, whose bytes it then stops promising, and
// drops only as the batch ends with nothing going on.

import type { Micros } from "./time.ts";
import { rfc3339 } from "./time.ts";

// What one unended task weighs now, as Tasks works it out.
export type Weighed =
  // The bytes it downloads in all, with those downloaded so far and its
  // download's speed while one runs; `passLeft` while a pass of it is
  // still to run or running; `fetched` once its download ended.
  | {
      readonly _tag: "known";
      readonly total: number;
      readonly done: number;
      readonly passLeft?: true;
      readonly fetched?: true;
      readonly rate?: number;
      // The total is an estimate, a part's or an approximate size's.
      readonly estimate?: true;
    }
  // No size yet: its probe hasn't answered, or a download of it runs whose
  // size the site never said.
  | { readonly _tag: "unknown" }
  // Left out: a list's task, whose walk isn't counted while the tasks it
  // adds are, or one whose main step has no size in bytes; `fetches` while
  // it has something to fetch and doesn't wait as an `unsized` one does.
  | { readonly _tag: "out"; readonly fetches?: true }
  // Left out and counted (`unsizedOf`): a download with no size yet that
  // waits on a person or on a hold that may last.
  | { readonly _tag: "unsized" };

export interface Figure {
  readonly done?: number;
  readonly total?: number;
  readonly unit: "bytes";
  readonly rate?: number;
  readonly eta?: string;
  readonly estimate?: true;
  readonly share?: number;
  readonly finishing?: true;
}

/** Why an unended task goes nowhere until a person acts: it is paused, by its own want, its add's or the queue's, or it needs them (Needs you). */
export type Waits = "paused" | "you";

/**
 * Why nothing in the queue goes on, from why each unended download waits
 * (`waits`, by id): `paused` when every one is paused, `you` when every one
 * waits and some need a person; undefined while one goes on, or none is
 * unended.  The batch ends whenever this is defined, so the figure never
 * counts finished downloads beside what clients say of it.
 */
export const waitingOf = (
  unended: ReadonlyMap<string, unknown>,
  waits: ReadonlyMap<string, Waits>,
): Waits | undefined => {
  if (unended.size === 0) return undefined;
  let you = false;
  for (const id of unended.keys()) {
    const w = waits.get(id);
    if (w === undefined) return undefined;
    if (w === "you") you = true;
  }
  return you ? "you" : "paused";
};

/**
 * How many downloads the figure leaves out for having no size while they
 * wait (`unsized`), said beside a figure that has its numbers; undefined
 * when none is, or the figure has none to say it beside.
 */
export const unsizedOf = (
  unended: ReadonlyMap<string, Weighed>,
  figure: Figure | undefined,
): number | undefined => {
  if (figure?.total === undefined) return undefined;
  let n = 0;
  for (const w of unended.values()) if (w._tag === "unsized") n++;
  return n === 0 ? undefined : n;
};

// A time left past this says only that the rate means nothing, as after the
// computer slept through most of a download: a year, in seconds.
const NEVER = 365 * 86_400;

/**
 * When work with this much of it done ends at its rate, which clients show as
 * its time left; none while how much is left or its rate isn't known, or
 * when it would take over a year.
 */
export const endsAt = (
  p: { readonly done?: number; readonly total?: number; readonly rate?: number },
  at: Micros,
): { readonly eta?: string } => {
  const left = p.total === undefined || p.done === undefined ? 0 : p.total - p.done;
  const seconds = p.rate !== undefined && p.rate > 0 ? left / p.rate : 0;
  return seconds > 0 && seconds < NEVER ? { eta: rfc3339(at + Math.round(seconds * 1e6)) } : {};
};

// The share while a pass is left, however far the downloads are.
const PASS_LEFT_SHARE = 0.99;

export const makeBatch = () => {
  // Each member, with the last size it had of its own, if any.
  const members = new Map<string, number | undefined>();
  return {
    // Whether a task is in the batch: only a member's end changes the figure.
    holds: (id: string) => members.has(id),
    // The figure, from what each unended task weighs now; undefined while
    // the queue is idle.  `waits` says why each unended task that waits on a
    // person does: a batch ends once none of its unended members goes on,
    // which holds whenever `waitingOf` is defined, and one begins from what
    // is unended.
    // `dropped` holds tasks that ended cancelled, failed or as a duplicate,
    // which leave the batch.  Any other member missing from `unended` has
    // ended done, or was removed, which counts the same.
    figure: (
      unended: ReadonlyMap<string, Weighed>,
      dropped: ReadonlySet<string>,
      waits: ReadonlyMap<string, Waits>,
      at: Micros,
    ): Figure | undefined => {
      for (const id of dropped) members.delete(id);
      // It ends once none of its own unended members goes on: whenever
      // `waitingOf` is defined, none does, and a download added since the
      // last read never keeps the finished ones in it.
      let going = false;
      for (const id of members.keys()) if (unended.has(id) && !waits.has(id)) going = true;
      if (!going) members.clear();
      for (const [id, w] of unended)
        if (w._tag === "out" || w._tag === "unsized") members.delete(id);
        else if (!members.has(id)) members.set(id, undefined);
      if (members.size === 0 || ![...members.keys()].some((id) => unended.has(id)))
        return undefined;

      let total = 0;
      let done = 0;
      let rate = 0;
      let unknown = false;
      let estimate = false;
      let passLeft = false;
      for (const [id, last] of members) {
        const w = unended.get(id);
        if (w === undefined) {
          // Ended: done, at the last size it had of its own.
          if (last === undefined) members.delete(id);
          else {
            total += last;
            done += last;
          }
        } else if (w._tag === "unknown") unknown = true;
        else if (w._tag === "known") {
          members.set(id, w.total);
          total += w.total;
          done += Math.min(w.done, w.total);
          rate += w.rate ?? 0;
          if (w.estimate === true) estimate = true;
          if (w.passLeft === true) passLeft = true;
        }
      }
      if (unknown) return { unit: "bytes" };
      const whole = [...unended.values()].every((w) => w._tag !== "unsized");
      const allIn = [...unended.values()].every((w) =>
        w._tag === "known"
          ? w.fetched === true || (w.estimate !== true && w.done >= w.total)
          : w._tag !== "out" || w.fetches !== true,
      );
      return {
        done,
        total,
        // Absent, a client reads `done` over `total` (contract `Progress`).
        ...(passLeft && total > 0 ? { share: Math.min(done / total, PASS_LEFT_SHARE) } : {}),
        ...(allIn && total > 0 ? { finishing: true as const } : {}),
        unit: "bytes",
        ...(estimate ? { estimate: true as const } : {}),
        ...(rate > 0 ? { rate } : {}),
        // With downloads left out for their sizes, when all of it ends would be a guess.
        ...(whole ? endsAt({ done, total, rate }, at) : {}),
      };
    },
  };
};

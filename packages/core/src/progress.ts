// The queue's one progress figure: bytes downloaded over every task added
// since the queue was last idle, which Tasks weighs so no two clients
// disagree.  This is the batch's rule; Tasks says what each unended task
// weighs now.
//
// The batch is this start's: a restart begins it again from the tasks
// still unended.  The figure steps back when a task joins and never drops
// when one ends: an ended task counts as done at the size it last had of
// its own.  A pass, a merge or a conversion, reads its file's bytes again:
// that counts in `share`, how far the work is, which a bar shows, and in
// the time left while a download runs, never in `done` or `total`, which
// are the sizes the downloads are, as each task's own record says.  So the
// sizes are whole once the downloads are, while the bar still moves with
// their passes; a pass that stops partway, paused or held, keeps its part.  While any unended task has no size, as before its probe
// answers or while a download the site gave no size for runs, the figure is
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
// add's or the queue's) or needing them (held for a sign-in, asking), is
// left out too, until it goes on: it then joins, and the figure steps back
// once.  Why: such a wait may last for good, and one paused link that was
// never probed would leave every download's figure unknown until someone
// acted on it.  A task that waits with a size keeps counting, so pausing a
// download never moves the figure on.
//
// A look-up's task while it waits quietly is no download yet: the figure
// and the queue's counts by state and by section leave it out until its
// Download, as Needs you does, and each count's ref leaves it out (through
// the task filter `quietLookUp`, or by having no section), so the list a
// count opens holds what it counted.  A watch of the queue sends its record
// on each task change, a download's progress at most once a second.
//
// Why: only bytes, the downloads' and the passes', track the time left,
// every number shown is a real size, and the figure steps back only as
// tasks join: once per add, and for a list as its walk adds its tasks.

import type { Micros } from "./time.ts";
import { rfc3339 } from "./time.ts";

// What one unended task weighs now, as Tasks works it out.
export type Weighed =
  // The bytes it downloads in all, with those downloaded so far and its
  // download's speed while one runs; `pass`, the bytes its pass reads in
  // all, and `passLeft`, those it has still to read, which only the share
  // of the work and the time left count.
  | {
      readonly _tag: "known";
      readonly total: number;
      readonly done: number;
      readonly pass?: number;
      readonly passLeft?: number;
      readonly rate?: number;
      // The total is an estimate, a part's or an approximate size's.
      readonly estimate?: true;
    }
  // No size yet: its probe hasn't answered, or a download of it runs whose
  // size the site never said.
  | { readonly _tag: "unknown" }
  // Left out: a list's task, whose walk isn't counted while the tasks it
  // adds are, or one with no size that waits on a person.
  | { readonly _tag: "out" };

export interface Figure {
  readonly done?: number;
  readonly total?: number;
  readonly unit: "bytes";
  readonly rate?: number;
  readonly eta?: string;
  readonly estimate?: true;
  readonly share?: number;
}

export const makeBatch = () => {
  // Each member, with the last size it had of its own, if any, and the
  // bytes its pass reads.
  const members = new Map<string, { readonly total: number; readonly pass: number } | undefined>();
  return {
    // The figure, from what each unended task weighs now; undefined while
    // the queue is idle.  A member missing from `unended` has ended, or
    // was removed, which counts the same.
    figure: (unended: ReadonlyMap<string, Weighed>, at: Micros): Figure | undefined => {
      let busy = false;
      for (const id of members.keys()) if (unended.has(id)) busy = true;
      if (!busy) members.clear();
      for (const [id, w] of unended)
        if (w._tag === "out") members.delete(id);
        else if (!members.has(id)) members.set(id, undefined);
      if (members.size === 0 || ![...members.keys()].some((id) => unended.has(id)))
        return undefined;

      let total = 0;
      let done = 0;
      let passLeft = 0;
      let pass = 0;
      let rate = 0;
      let unknown = false;
      let estimate = false;
      for (const [id, last] of members) {
        const w = unended.get(id);
        if (w === undefined) {
          // Ended: done, at the last size it had of its own.
          if (last === undefined) members.delete(id);
          else {
            total += last.total;
            done += last.total;
            pass += last.pass;
          }
        } else if (w._tag === "unknown") unknown = true;
        else if (w._tag === "known") {
          members.set(id, { total: w.total, pass: w.pass ?? 0 });
          total += w.total;
          done += Math.min(w.done, w.total);
          pass += w.pass ?? 0;
          passLeft += Math.min(w.passLeft ?? 0, w.pass ?? 0);
          rate += w.rate ?? 0;
          if (w.estimate === true) estimate = true;
        }
      }
      if (unknown) return { unit: "bytes" };
      const left = total - done + passLeft;
      return {
        done,
        total,
        ...(pass > 0 && total + pass > 0
          ? { share: (done + pass - passLeft) / (total + pass) }
          : {}),
        unit: "bytes",
        ...(estimate ? { estimate: true as const } : {}),
        ...(rate > 0 ? { rate } : {}),
        ...(rate > 0 && left > 0 ? { eta: rfc3339(at + Math.round((left / rate) * 1e6)) } : {}),
      };
    },
  };
};

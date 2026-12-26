// When the window shows what a press on Pause, Resume or Start now changed: with
// thousands of downloads, the core answers well before its records say so.
import { useEffect, useRef } from "react";
import { type Action, type Store, type Task, useStore, type WriteReport } from "@/store";

/** How long after the core's answer the window waits for its records to show the change. */
const longest = 30_000;

type Seen = {
  readonly tasks: ReadonlyArray<Task>;
  readonly queue: Store["queue"];
  /** Downloads are still being read, so one that comes may be an old one. */
  readonly coming: boolean;
};
/** An item of an `edit`, as far as what it writes of what runs. */
type Item = {
  readonly ref?: {
    readonly _tag?: string;
    readonly id?: string;
    readonly key?: string;
    readonly where?: unknown;
  };
  readonly patch?: { readonly want?: unknown };
  readonly revision?: string;
};

const itemsOf = (a: Action) =>
  (a.call as { readonly batch?: ReadonlyArray<Item> } | undefined)?.batch ?? [];

/** One download's, add's or the queue's call, by what it writes of what runs and the revision it is sent at. */
const callOf = ({ ref, patch, revision }: Item) =>
  JSON.stringify([ref?._tag, ref?.id, ref?.key, patch?.want, revision]);

/**
 * Whether `now` holds what `r` says `a` changed of what runs; `was`, from before the
 * press. True for a write of anything else. One download's, add's or the queue's
 * change shows once no record offers that same call at the revision it was sent at,
 * so one that another client has undone meanwhile shows too.
 */
const shows = (a: Action, r: WriteReport, was: Seen, now: Seen): boolean => {
  const made = itemsOf(a).flatMap((item, i) => {
    const result = r.results[i];
    return item.patch?.want !== undefined && result?.outcome === "changed"
      ? [{ item, count: result.reach.tasks.count }]
      : [];
  });
  const sets = made.filter((m) => m.item.ref?.where !== undefined);
  const ones = made.filter((m) => m.item.ref?.where === undefined);
  if (ones.length > 0) {
    const offered = new Set(
      [now.queue, ...now.tasks].flatMap((record) =>
        record.actions.flatMap((b) =>
          itemsOf(b).flatMap((item) => (item.patch?.want === undefined ? [] : [callOf(item)])),
        ),
      ),
    );
    if (ones.some((m) => offered.has(callOf(m.item)))) return false;
  }
  if (sets.length === 0) return true;
  // A set names none of its downloads, so as many as it changed must have moved, left or come;
  // one that comes already ended is an older one the person scrolled to.
  const before = new Map(was.tasks.map((t) => [t.ref.id, t.revision]));
  const after = new Set(now.tasks.map((t) => t.ref.id));
  const left = was.tasks.filter((t) => !after.has(t.ref.id)).length;
  const moved = now.tasks.filter((t) =>
    before.has(t.ref.id)
      ? before.get(t.ref.id) !== t.revision
      : !now.coming && !("ended" in t.state),
  ).length;
  return sets.every((m) => left + moved >= m.count);
};

/**
 * For the downloads a screen holds: called with an action before it is sent, gives
 * what settles its report once they and the queue show the change, or after
 * `longest`; at once for a call that failed.
 */
export function useShown(tasks: ReadonlyArray<Task>) {
  const { queue, downloadsComing } = useStore();
  const coming = downloadsComing !== undefined;
  const now = useRef<Seen>({ tasks, queue, coming });
  const waits = useRef(new Set<() => void>());
  useEffect(() => {
    now.current = { tasks, queue, coming };
    for (const look of waits.current) look();
  });
  return (a: Action) => {
    const was = now.current;
    return (r: WriteReport | undefined) =>
      r === undefined || shows(a, r, was, now.current)
        ? r
        : new Promise<WriteReport>((settle) => {
            const end = () => {
              clearTimeout(guard);
              waits.current.delete(look);
              settle(r);
            };
            const look = () => {
              if (shows(a, r, was, now.current)) end();
            };
            const guard = setTimeout(end, longest);
            waits.current.add(look);
          });
  };
}

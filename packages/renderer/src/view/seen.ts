// How many downloads finished since the user last looked at Done: the
// cue for where a finished download went once it left the queue. The core
// counts them: the finished downloads that ended after the last one
// seen; which one that was is this window's convenience, kept in its
// storage as the core's time just past its end (`ended.after` includes its
// own time), so no other clock is compared.  With nothing finished at the
// first look, it is when the daemon started, so downloads brought over from an
// earlier Arroxy later don't count as just finished.  Those that ended after
// the last look, as when the person went back to that Arroxy for a while, do:
// the core doesn't tell them from its own.
import { useEffect, useState } from "react";
import { type Task, useDaemonStarted, usePaged } from "@/store";

const key = "arroxy.done.seen";
// Just past the end of the last done download seen, or when the daemon
// started if none had finished then; undefined when never looked.  1.0.0 kept
// "" for none finished, which would count every one brought over, so it reads
// as never looked: what finished in 1.0.0 since goes uncounted that once.
const read = (): string | undefined => {
  try {
    return localStorage.getItem(key) || undefined;
  } catch {
    return undefined;
  }
};
const keep = (at: string) => {
  try {
    localStorage.setItem(key, at);
  } catch {
    // Not kept: the next start counts from the newest done download then.
  }
};
const doneAfter = (after: string | undefined) => ({
  _tag: "task",
  // A list's own task finishes with the downloads it started and counts as none of them.
  where: { ended: after ? { after } : {}, state: ["done"], quietLookUp: false, listTask: false },
});

/** The downloads that finished since Done was last shown; none while `looking`. */
export function useFinishedUnseen(looking: boolean): number {
  const [seen, setSeen] = useState(read);
  const started = useDaemonStarted();
  // The newest done download after the last seen, and how many there are.
  const after = usePaged<Task>(doneAfter(seen), "ended", 1);
  const ends = (after?.records ?? []).flatMap((t) =>
    t.state._tag === "done" ? [Date.parse(t.state.ended)] : [],
  );
  const past = ends.length ? new Date(Math.max(...ends) + 1).toISOString() : undefined;
  // Never looked: what had finished by this window's first start counts as seen.
  // A core that refuses the filter tells nothing, so the point stays.
  const settle =
    after !== undefined && after.refused === undefined && (looking || seen === undefined);
  const next = settle ? (past ?? seen ?? started) : seen;
  useEffect(() => {
    if (next !== undefined && next !== seen) {
      keep(next);
      setSeen(next);
    }
  }, [next, seen]);
  return looking || seen === undefined ? 0 : (after?.total ?? 0);
}

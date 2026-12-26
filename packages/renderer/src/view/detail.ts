// A task as its details show it: the watched record with what only `get`
// carries, kept current by the client's `rereader` (`@arroxy/client/detail`).
import { useEffect, useRef, useState } from "react";
import { type Rereader, rereader, withDetail } from "@arroxy/client/detail";
import { type Task, useStore, useWholeTask } from "@/store";

/** The task with its resolved choices, offer, picks and profile actions, which the store reads apart from its lists. */
export function useTaskDetail(listed: Task): Task {
  const t = useWholeTask(listed);
  const s = useStore();
  const [got, setGot] = useState<Task>();
  const reader = useRef<Rereader>(undefined);
  const id = t.ref.id;
  const getTask = s.getTask;
  useEffect(() => {
    const r = rereader(() => getTask(id), setGot);
    reader.current = r;
    return () => {
      r.stop();
      reader.current = undefined;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- one reader per task
  }, [id]);
  // Every change the watch sends, a probe filling details in included, and a
  // change to your defaults, which the offers to save read but no task record shows.
  const defaults = s.defaults.revision;
  useEffect(() => reader.current?.changed(), [t, defaults]);
  return got?.ref.id === id ? withDetail(t, got) : t;
}

/**
 * The task's offer, which only `get` carries, read again as the watch changes
 * the task, while `on`; none while off or before the first read answers.
 */
export function useTaskOffer(t: Task, on: boolean): Task["offer"] {
  const s = useStore();
  const [got, setGot] = useState<Task>();
  const reader = useRef<Rereader>(undefined);
  const id = t.ref.id;
  const getTask = s.getTask;
  useEffect(() => {
    if (!on) return;
    const r = rereader(() => getTask(id), setGot);
    reader.current = r;
    return () => {
      r.stop();
      reader.current = undefined;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- one reader per task while on
  }, [id, on]);
  // The first read, as `on` turns, and one after each change the watch sends.
  useEffect(() => reader.current?.changed(), [t, on]);
  return on && got?.ref.id === id ? got.offer : undefined;
}

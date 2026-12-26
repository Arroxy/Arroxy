// `plan` as a screen reads it: the core's answer for what it shows now, and
// how long the window has waited for it.
import { useEffect, useRef, useState } from "react";
import { type Plan, type PlanPayload, useStore } from "@/store";
import { problemsOf } from "./refused";
import { oneAtATime } from "./oneAtATime";
import { type Got, planState, type Refusal } from "./shown-plan";

type Tasks = ReturnType<typeof useStore>["tasks"];

/**
 * The core's answer for `p`. `also`: what else, changed, asks the core
 * again, such as a profile's revision. A change to your defaults always does. `keep`: while a new answer is on its
 * way, the last one stands in, so a draft being edited never flashes empty
 * A screen whose payload may name another thing (another profile)
 * passes that thing's name instead of `true`: the last answer stands in
 * only for the same thing, never one thing's answer for another.
 */
export function usePlan(p: PlanPayload, also?: string, keep?: boolean | string): Plan | undefined {
  return usePlanWait(p, also, keep).plan;
}

/**
 * The core's answer for `p`, as a screen waits for it (`planState`): the
 * answer shown, whether this payload's own is still on its way, and whether
 * the core refused it or couldn't answer, with a way to ask again. Refused,
 * it is no longer on its way: a screen says so, never a wait without end.
 */
export type PlanWait = ReturnType<typeof planState> & { readonly retry: () => void };

/**
 * `usePlan`, and how its answer for this payload stands (`PlanWait`). With
 * no payload it asks nothing: no answer, none on its way. `follow`: the
 * answer's verdicts (`InputPlan.verdict`) follow Downloads while the screen
 * shows them: once a task of an item the answer names starts, ends, goes or
 * stops being a look-up, as the window's tasks show, it asks again, the
 * answer before standing in meanwhile.  What the window holds no task of,
 * such as a result forgotten from the library, it doesn't follow.  It has one
 * question on its way at a time, the next for what the screen shows by then;
 * one the screen no longer shows the payload of stops in the core too.
 */
export function usePlanWait(
  p: PlanPayload | undefined,
  also?: string,
  keep?: boolean | string,
  o: { readonly follow?: boolean } = {},
): PlanWait {
  const s = useStore();
  // A plan reads the layers beneath what it plans, your defaults among them,
  // so a change to them (made on another device too) asks again, as a change
  // of `also` does: the answer made under the old defaults is not this
  // payload's own, and stands in only where `keep` says.
  const key = p === undefined ? "" : JSON.stringify([p, also, s.defaults.revision]);
  const [got, setGot] = useState<Got & { readonly under: Tasks }>();
  const [refused, setRefused] = useState<Refusal>();
  const [tries, setTries] = useState(0);
  // The tasks of the items the answer names, as the window holds them, by what may move a
  // verdict. A change since the answer was asked for asks again: the core may have answered before
  // it, however late the answer came.
  const items = new Set(
    o.follow
      ? (got?.plan.planned ?? []).flatMap((x) =>
          x.input?.item === undefined ? [] : [JSON.stringify(x.input.item.key)],
        )
      : [],
  );
  const ofItems = (tasks: Tasks) =>
    JSON.stringify(
      items.size === 0
        ? []
        : tasks.flatMap((t) =>
            t.item !== undefined && items.has(JSON.stringify(t.item))
              ? [[t.ref.id, t.state._tag, t.quietLookUp ?? false]]
              : [],
          ),
    );
  const itemTasks = ofItems(s.tasks);
  const seen = useRef<{ readonly got: Got; readonly tasks: string }>(undefined);
  const [moved, setMoved] = useState(0);
  useEffect(() => {
    if (got === undefined || items.size === 0) return;
    if (seen.current?.got !== got) seen.current = { got, tasks: ofItems(got.under) };
    if (seen.current.tasks !== itemTasks) {
      seen.current = { got, tasks: itemTasks };
      setMoved((n) => n + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [got, itemTasks]);
  const [ask] = useState(oneAtATime);
  // The question on its way, by its payload.
  const asking = useRef<{ readonly of: string; readonly stop: AbortController }>(undefined);
  useEffect(() => () => asking.current?.stop.abort(), []);
  useEffect(() => {
    const payload = key === "" ? undefined : (JSON.parse(key) as [PlanPayload])[0];
    const of = JSON.stringify(payload) ?? "";
    // One whose payload still shows goes on, though what it reads has changed and it is asked again:
    // stopped at each change, it might never answer.
    if (asking.current !== undefined && asking.current.of !== of) asking.current.stop.abort();
    if (payload === undefined) return;
    let live = true;
    const under = s.tasks;
    ask(async () => {
      if (!live) return;
      const stop = new AbortController();
      asking.current = { of, stop };
      await s.plan(payload, stop.signal).then(
        (plan) => !stop.signal.aborted && setGot({ key, plan, thing: keep ?? false, under }),
        (e: unknown) => live && setRefused({ key, problems: problemsOf(e) }),
      );
      asking.current = undefined;
    });
    return () => {
      live = false;
    };
    // `s` changes with every record; the answer depends on the payload alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tries, moved]);
  if (key === "") return { plan: undefined, waiting: false, failed: undefined, retry: () => {} };
  return {
    ...planState(got, refused, key, keep),
    retry: () => {
      setRefused(undefined);
      setTries((n) => n + 1);
    },
  };
}

/**
 * Whether `on` has held for `ms`, for a wait's next cue: nothing
 * under 0.1 s, then a cue on what started it, then a spinner after 1 s.
 */
export function useWaited(on: boolean, ms: number): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    if (!on) return void setPast(false);
    const t = setTimeout(() => setPast(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && past;
}

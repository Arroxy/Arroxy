// `plan` as a screen reads it: the core's answer for what it shows now, and
// how long the window has waited for it.
import { useEffect, useState } from "react";
import { type Plan, type PlanPayload, useStore } from "@/store";
import { problemsOf } from "./refused";
import { type Got, planState, type Refusal } from "./shown-plan";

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
 * no payload it asks nothing: no answer, none on its way.
 */
export function usePlanWait(
  p: PlanPayload | undefined,
  also?: string,
  keep?: boolean | string,
): PlanWait {
  const s = useStore();
  // A plan reads the layers beneath what it plans, your defaults among them,
  // so a change to them (made on another device too) asks again, as a change
  // of `also` does: the answer made under the old defaults is not this
  // payload's own, and stands in only where `keep` says.
  const key = p === undefined ? "" : JSON.stringify([p, also, s.defaults.revision]);
  const [got, setGot] = useState<Got>();
  const [refused, setRefused] = useState<Refusal>();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (key === "") return;
    let live = true;
    s.plan((JSON.parse(key) as [PlanPayload])[0]).then(
      (plan) => live && setGot({ key, plan, thing: keep ?? false }),
      (e: unknown) => live && setRefused({ key, problems: problemsOf(e) }),
    );
    return () => {
      live = false;
    };
    // `s` changes with every record; the answer depends on the payload alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tries]);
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

// Which `plan` answer a screen shows while a new one is on its way,
// and whether the core refused the payload the screen asks about now.
import type { UnsavedLines, Plan } from "../store.ts";

/** The last answer a screen got, for the payload `key`, of the thing `thing`. */
export type Got = { readonly key: string; readonly plan: Plan; readonly thing: boolean | string };
/**
 * The last refusal, for the payload `key`: `problems` where the core refused
 * it with coded problems the window can word; none where the call failed
 * on its way, such as a core gone.
 */
export type Refusal = { readonly key: string; readonly problems: UnsavedLines | undefined };

/** The answer a screen shows for the payload `key`: its own, or by `keep` the last one standing in. */
export function shownPlan(
  got: Got | undefined,
  key: string,
  keep: boolean | string | undefined,
): Plan | undefined {
  if (got?.key === key) return got.plan;
  return keep !== undefined && keep !== false && got?.thing === keep ? got.plan : undefined;
}

/**
 * How the answer for the payload `key` stands: the answer shown
 * (`shownPlan`), whether this payload's own is on its way, and whether the
 * core refused this payload, which a stand-in doesn't hide. A refusal of an
 * older payload, or one this payload's own answer came after, is not this
 * payload's.
 */
export function planState(
  got: Got | undefined,
  refused: Refusal | undefined,
  key: string,
  keep: boolean | string | undefined,
): {
  readonly plan: Plan | undefined;
  readonly waiting: boolean;
  readonly failed: { readonly problems: UnsavedLines | undefined } | undefined;
} {
  const failed =
    refused?.key === key && got?.key !== key ? { problems: refused.problems } : undefined;
  return {
    plan: shownPlan(got, key, keep),
    waiting: got?.key !== key && failed === undefined,
    failed,
  };
}

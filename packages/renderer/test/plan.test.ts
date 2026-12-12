// While a write's new `plan` answer is on its way, a screen keeps showing the
// last one, so a profile's sources and file-name preview never blink
// out on each change; it never shows one profile's answer for another's.
import { expect, it } from "vitest";
import type { Plan } from "../src/store.ts";
import { planState, shownPlan } from "../src/view/shown-plan.ts";

const plan = { planned: [] } as unknown as Plan;
const last = (thing: boolean | string) => ({ key: "revision 1", plan, thing });

it("the same profile's last answer stands in while the next is on its way; another profile's never does", () => {
  expect(shownPlan(last("podcasts"), "revision 2", "podcasts")).toBe(plan);
  expect(shownPlan(last("podcasts"), "another profile", "best")).toBeUndefined();
  expect(shownPlan(last(true), "revision 2", true)).toBe(plan);
  expect(shownPlan(last(false), "another link", undefined)).toBeUndefined();
  expect(shownPlan(last("podcasts"), "revision 1", "podcasts")).toBe(plan);
});

// A refused plan ends the wait (DESIGN.md, a wait shows by how long it
// lasts): a screen says so rather than wait without end.
it("a refusal of the payload asked about ends its wait, even with the last answer standing in; one of an older payload, or one its own answer came after, doesn't count", () => {
  const problems = [
    { kind: "problem" as const, code: "invalid", message: "Not a value this core accepts" },
  ];
  const refusal = (key: string) => ({ key, problems });
  // This payload refused, nothing standing in.
  expect(planState(undefined, refusal("revision 2"), "revision 2", "podcasts")).toEqual({
    plan: undefined,
    waiting: false,
    failed: { problems },
  });
  // This payload refused, the last answer standing in: still refused.
  expect(planState(last("podcasts"), refusal("revision 2"), "revision 2", "podcasts")).toEqual({
    plan,
    waiting: false,
    failed: { problems },
  });
  // Asked again, its own answer clears the refusal.
  const answered = { key: "revision 2", plan, thing: "podcasts" };
  expect(planState(answered, refusal("revision 2"), "revision 2", "podcasts")).toEqual({
    plan,
    waiting: false,
    failed: undefined,
  });
  // An older payload's refusal: this one is still on its way.
  expect(planState(last("podcasts"), refusal("revision 1"), "revision 2", "podcasts")).toEqual({
    plan,
    waiting: true,
    failed: undefined,
  });
});

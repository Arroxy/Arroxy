// What a write's answer says the core refused, which the window tells, beside
// a size the core asks the person to confirm, which the window asks about
// instead of telling.
import { expect, it } from "vitest";
import { unsavedBesideSize } from "../src/view/refused.ts";

const of = { _tag: "task", id: "t1" } as const;
const sizeAsk = {
  outcome: "refused",
  skipped: [{ code: "size_unconfirmed", message: "Confirm its size", params: { count: 40 }, of }],
};
const changed = {
  outcome: "refused",
  skipped: [{ code: "changed_since", message: "It changed since you saw it", of }],
};
const saved = { outcome: "saved", skipped: [] };

// Bug: an answer with a size to confirm beside a refusal for another reason
// told neither, and the refusal showed only after the yes.
it("a size to confirm is no refusal to tell, and a refusal beside it for another reason is told at once", () => {
  expect(unsavedBesideSize({ results: [sizeAsk, saved] })).toBeUndefined();
  expect(unsavedBesideSize({ results: [sizeAsk, changed] })).toEqual({
    lines: [{ ...changed.skipped[0], kind: "skip" }],
  });
  // One download's answer with both: its other reason is still told.
  const both = { outcome: "refused", skipped: [...sizeAsk.skipped, ...changed.skipped] };
  expect(unsavedBesideSize({ results: [both] })).toEqual({
    lines: [{ ...changed.skipped[0], kind: "skip" }],
  });
  expect(unsavedBesideSize({ results: [changed] })).toEqual({
    lines: [{ ...changed.skipped[0], kind: "skip" }],
  });
});

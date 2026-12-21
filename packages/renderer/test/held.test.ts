// Which actions the window shows disabled: the ones the core lists
// unavailable, as it does a remake task's Retry, Check again and Download
// again while another remake of its result hasn't ended.  Hand-written
// actions, shaped as the core lists them on a task's record.
import { expect, it } from "vitest";
import type { Action } from "../src/store.ts";
import { describedByHeld, heldWhyId } from "../src/view/held.ts";

const listed = (code: string, more: object = {}) =>
  ({
    code,
    message: code,
    call: { _tag: "edit", batch: [{ ref: { _tag: "task", id: "t1" }, patch: { retry: true } }] },
    ...more,
  }) as unknown as Action;

// What names the line is checked here; that each button carries it and the line renders
// waits on a screen journey, which needs the dev tools cache (a remake underway).
it("describedByHeld names the reason line for a held action and nothing for a plain one", () => {
  expect(describedByHeld(listed("retry", { unavailable: "being_made" }))).toBe(heldWhyId);
  expect(describedByHeld(listed("retry"))).toBeUndefined();
});

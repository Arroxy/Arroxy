// What a client puts in an action's slots, whichever client it is.

import { expect, test } from "vitest";
import { fillSlots } from "../src/slots.ts";

const action = (slots: ReadonlyArray<object>, extra: object = {}) => ({
  call: { method: "edit", payload: { left: ["c"] } },
  slots,
  ...extra,
});
const same = (p: string) => p;

test("an add's Download takes a how many when one is given, and goes without one when none is", () => {
  const a = action([
    { need: "sizeOk", at: ["batch", 0, "patch", "accept", "sizeOk"] },
    { need: "howMany", at: ["batch", 0, "patch", "accept", "howMany"] },
  ]);
  expect(fillSlots(a, {}, same)).toEqual({ fills: [] });
  expect(fillSlots(a, { howMany: 10 }, same)).toEqual({
    fills: [{ at: ["batch", 0, "patch", "accept", "howMany"], value: 10 }],
  });
});

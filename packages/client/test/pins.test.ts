import { expect, it } from "vitest";
import { pinnedFor, withPin, withPinOrder } from "../src/pins.ts";

it("keeps the person's order of the pinned choices through a pin and another kind's move, one it doesn't name after the one it usually follows", () => {
  const usual = pinnedFor("video", undefined);
  const turned = withPinOrder(undefined, usual.toReversed());
  expect(pinnedFor("video", turned)).toEqual(usual.toReversed());

  // Pinned later, so the order doesn't name it: after the last of the usual ones, which leads now.
  const more = withPin(turned, { choice: "duplicates", on: true, kind: "video" });
  expect(pinnedFor("video", more)).toEqual([
    usual.at(-1),
    "duplicates",
    ...usual.toReversed().slice(1),
  ]);

  // An audio download shows fewer of them: moving those leaves the others where they stood.
  const audio = pinnedFor("audio", more);
  const moved = withPinOrder(more, [...audio.slice(1), audio[0]!]);
  expect(pinnedFor("audio", moved)).toEqual([...audio.slice(1), audio[0]]);
  expect(new Set(pinnedFor("video", moved))).toEqual(new Set(pinnedFor("video", more)));

  expect(withPinOrder(turned, undefined)).toBeUndefined();
});

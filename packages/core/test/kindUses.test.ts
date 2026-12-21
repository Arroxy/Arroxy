// The kind's rule of which choices can act (kindUses.ts) and the planner's
// `actsOn` read the same table, so a profile's editor narrowed to a kind
// never hides a choice the plan would act on.

import { describe, expect, it } from "@effect/vitest";
import { alsoOf } from "../src/kindUses.ts";

// Spec, The task of an action: the preview names every pass a layer adds
// beyond the action ("also from the profile").
describe("alsoOf", () => {
  // A pass turned on again in an action's pane stays a row, so it can be turned off again.
  it("names an add's value that repeats a layer beneath it as that layer's, a range whose keys come in another order too", () => {
    const under = (layer: string, value: unknown, below: unknown) => ({
      layer: "add",
      value,
      beneath: { layer, value: below },
    });
    expect(
      alsoOf({
        "convert.missing": under("defaults", true, true),
        kind: under("profile", "audio", "audio"),
        loudness: under("defaults", "adjust", "tags"),
      }),
    ).toEqual([
      { pass: "audio", from: "profile", choices: ["kind"], off: { kind: "as_served" } },
      {
        pass: "convert",
        from: "defaults",
        choices: ["convert.missing"],
        off: { "convert.missing": false },
      },
    ]);
    expect(
      alsoOf({
        "section.range": under("defaults", { to: 5, from: 0 }, { from: 0, to: 5 }),
      }),
    ).toEqual([
      {
        pass: "cut",
        from: "defaults",
        choices: ["section.range"],
        off: { "section.range": null },
      },
    ]);
  });
});

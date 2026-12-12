// How the window orders profiles: by the order key the core keeps, compared
// as the core compares it (the profile record's `order`: "compared as a
// string"), byte by byte, so capitals come before small letters.
import { expect, it } from "vitest";
import type { Profile } from "../src/store.ts";
import { shownProfilesOf } from "../src/view/profile.ts";

const profile = (key: string, order: string) =>
  ({ ref: { _tag: "profile", key }, state: "active", order }) as unknown as Profile;

it("the profiles a picker offers come in the core's order, a key with a small letter after one with a capital", () => {
  // Keys as the core makes them: Arroxy's own from its digits and capitals,
  // a profile placed after the last of them one with a small letter.
  const shown = shownProfilesOf([profile("mine", "f"), profile("tv", "K"), profile("best", "1")]);
  expect(shown.map((p) => p.ref.key)).toEqual(["best", "tv", "mine"]);
});

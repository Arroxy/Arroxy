// Profiles by group, as a picker shows them: every group open, the empty
// ones left out, groups and profiles each in the core's order, compared as
// the core compares order keys (the records' `order`: "compared as a string").
import { expect, it } from "vitest";
import type { Profile, ProfileGroup } from "../src/store.ts";
import { profilesByGroup } from "../src/view/profileGroups.ts";

const group = (key: string, order: string) =>
  ({ ref: { _tag: "profile_group", key }, spec: {}, order }) as unknown as ProfileGroup;
const profile = (key: string, group: string, order: string) =>
  ({ ref: { _tag: "profile", key }, state: "active", group, order }) as unknown as Profile;

it("a picker's groups come in the core's order, each open with its profiles in the core's order, and hiding empty ones leaves out a group with none", () => {
  const groups = [group("yours", "4"), group("video", "1"), group("kids", "a"), group("tvs", "2")];
  const profiles = [
    profile("mine", "yours", "f"),
    profile("720p", "video", "5"),
    profile("best", "video", "1"),
    profile("tv", "tvs", "7"),
  ];
  const shown = (o?: Parameters<typeof profilesByGroup>[2]) =>
    profilesByGroup(groups, profiles, o).map((g) => [
      g.key,
      g.open,
      g.profiles.map((p) => p.ref.key),
    ]);
  expect(shown({ hideEmpty: true })).toEqual([
    ["video", true, ["best", "720p"]],
    ["tvs", true, ["tv"]],
    ["yours", true, ["mine"]],
  ]);
  // Profiles keeps an empty group, so a group just made can take a profile,
  // and a closed one with its profiles, which its header counts.
  expect(shown({ closed: new Set(["tvs"]) })).toEqual([
    ["video", true, ["best", "720p"]],
    ["tvs", false, ["tv"]],
    ["yours", true, ["mine"]],
    ["kids", true, []],
  ]);
});

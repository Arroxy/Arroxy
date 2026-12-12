// A profile or a starting group Arroxy ships reads by the catalog's name, and
// one a newer core sends, which the catalog has no words for, by the core's
// own name, never by its code.
import { expect, it } from "vitest";
import { catalogs } from "@arroxy/client/catalogs";
import { translator } from "@arroxy/client/text";
import type { Profile, ProfileGroup } from "../src/store.ts";
import { arroxyName, profileName } from "../src/view/profile.ts";
import { startingName } from "../src/view/profileGroups.ts";

const t = translator("en", catalogs) as Parameters<typeof arroxyName>[0];

it("names a shipped profile and group by the catalog and one a newer core sends by the core's message", () => {
  const profile = (builtIn: string, message: string) =>
    ({ ref: { _tag: "profile", key: builtIn }, builtIn, message }) as unknown as Profile;
  const group = (starting: string, message: string) =>
    ({
      ref: { _tag: "profile_group", key: starting },
      starting,
      message,
    }) as unknown as ProfileGroup;
  expect(arroxyName(t, profile("best", "core english"))).toBe("Best quality");
  expect(arroxyName(t, profile("best_4k", "Best 4K"))).toBe("Best 4K");
  expect(startingName(t, group("video", "core english"))).toBe("Video");
  expect(startingName(t, group("future", "Future picks"))).toBe("Future picks");
});

// Bug: the window named a profile by its own rule, which read a user's
// profile the core sends no name for, as one an older core kept, by its key.
it("names a user's profile with no name of its own by the core's message, never its key", () => {
  const p = {
    ref: { _tag: "profile", key: "p2" },
    spec: {},
    message: "New profile",
  } as unknown as Profile;
  expect(profileName(t, p)).toBe("New profile");
});

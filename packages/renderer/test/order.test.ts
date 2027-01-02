// A list in the person's own order, read by a version that has more in it.
import { expect, test } from "vitest";
import { sidebarScreens } from "@arroxy/contract/writes";
import { filledIn } from "@arroxy/client/order";

test("a page the person's order of the sidebar doesn't name, as one an update brought, stands after the page it usually follows", () => {
  expect(
    filledIn(["explore", "library", "downloads", "agents", "profiles"], sidebarScreens),
  ).toEqual([
    "explore",
    "library",
    "transcripts",
    "downloads",
    "agents",
    "telegram",
    "profiles",
    "sites",
  ]);
});

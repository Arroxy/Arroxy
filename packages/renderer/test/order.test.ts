// A list in the person's own order, read by a version that has more in it.
import { expect, test } from "vitest";
import { offIn, offInRelease, partsOff } from "@arroxy/contract/areas";
import { sidebarScreens } from "@arroxy/contract/writes";
import { filledIn } from "../src/lib/order.ts";
import { movedBy, screensIn, toldTo } from "../src/view/sidebarOrder.ts";

test("a page the person's order of the sidebar doesn't name, as one an update brought, stands after the page it usually follows", () => {
  expect(
    filledIn(["explore", "library", "downloads", "agents", "profiles"], sidebarScreens),
  ).toEqual([
    "explore",
    "library",
    "transcripts",
    "downloads",
    "torrents",
    "agents",
    "profiles",
    "sites",
  ]);
});

test("a page moved in a release's window is an order its core takes", () => {
  // Bug: the window named every page it knows, and a core that turns torrents off refused the whole.
  const order = movedBy(screensIn([]), sidebarScreens, "explore", 1);
  const patch = (off: ReadonlySet<string> | undefined) => [
    { ref: { _tag: "device", id: "d" }, patch: { sidebarOrder: toldTo(off, order) } },
  ];
  for (const off of [new Set<string>(offInRelease), undefined])
    expect(offIn(patch(off), partsOff([...new Set([...offInRelease, "torrents" as const])]))).toBe(
      undefined,
    );
  expect(toldTo(new Set(), order)).toEqual(order);
});

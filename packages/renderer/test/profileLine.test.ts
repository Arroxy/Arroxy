// The chooser footer's one line of profile counts: which groups it keeps when the sentence is too long.
import { expect, it } from "vitest";
import { shownIn } from "../src/screens/details/profileLine.ts";

const groups = [{ count: 290 }, { count: 1 }, { count: 8 }, { count: undefined }, { count: 5 }];
/** One unit of width per kept group, and 2 for the "+N more" that stands in for the rest. */
const widthOf = (shown: readonly number[]) => shown.length * 10 + (shown.length < 5 ? 2 : 0);

it("the footer line keeps every group when the sentence fits, else the biggest ones in the sentence's order", () => {
  expect(shownIn(groups, widthOf, 50)).toEqual([0, 1, 2, 3, 4]);
  expect(shownIn(groups, widthOf, 49)).toEqual([0, 1, 2, 4]);
  expect(shownIn(groups, widthOf, 32)).toEqual([0, 2, 4]);
  expect(shownIn(groups, widthOf, 22)).toEqual([0, 2]);
  expect(shownIn(groups, widthOf, 12)).toEqual([0]);
  expect(shownIn(groups, widthOf, 3)).toEqual([]);
});

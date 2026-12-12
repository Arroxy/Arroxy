// Whether an element is drawn, in a browser with `checkVisibility` and in
// Safari before 17.4, which has none.
import { expect, it } from "vitest";
import { isRendered } from "../src/lib/rendered.ts";

// An element as a browser without `checkVisibility` gives it: a box, or
// none under `display: none`; `fixed`: positioned fixed, which has no
// offset parent though it is drawn.
const safari16 = (o: { box: boolean; fixed?: boolean }) =>
  ({
    offsetParent: o.box && !o.fixed ? {} : null,
    getClientRects: () => (o.box ? [{}] : []),
  }) as unknown as HTMLElement;

it("an element is drawn when it has a box, in Safari before 17.4 too, which has no checkVisibility", () => {
  expect(isRendered(safari16({ box: true }))).toBe(true);
  expect(isRendered(safari16({ box: true, fixed: true }))).toBe(true);
  expect(isRendered(safari16({ box: false }))).toBe(false);
  // Where the browser has it, its answer stands.
  const hidden = { checkVisibility: () => false, offsetParent: {} } as unknown as HTMLElement;
  expect(isRendered(hidden)).toBe(false);
});

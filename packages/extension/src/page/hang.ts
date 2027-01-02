// What hangs in a page beside the button: its menu, pulled up where the
// window ends, and the card in a corner, the lower right one unless a button
// stands there: no card covers a button, and it goes to another corner only for
// that.  One of each at a time.

import type { Hung } from "../kinds.ts";
import type { Float } from "./float.ts";
import { EDGE } from "./float.ts";
import type { Layer } from "./layer.ts";
import { boxOf } from "./tree.ts";

/** As wide as the app's own menu; a narrower window gives it fewer columns. */
const WIDEST = 640;
/** As high as the menu ever is; a lower window gives it a list to scroll. */
const HIGHEST = 576;
/** What the menu's frame leaves around it for its edge and shadow. */
const SIDES = 12;
/** How far the card is from the window's edges. */
const SEAT = 12;
const ABOVE = 3;
const BELOW = 24;

const CORNERS = [
  ["right", "bottom"],
  ["left", "bottom"],
  ["right", "top"],
  ["left", "top"],
] as const;

interface Hanging {
  readonly frame: HTMLIFrameElement;
  readonly from: number | undefined;
  height: number;
  /** Of the card: the corner it is in. */
  corner: number;
}
export const makeHang = (layer: Layer, float: Float, closed: () => void) => {
  const hung = new Map<Hung, Hanging>();
  const seatCard = () => {
    const c = hung.get("card");
    if (!c || !c.height) return;
    const buttons = float.seen().map((f) => boxOf(f));
    const { width, height } = boxOf(c.frame);
    const isFree = (n: number) => {
      const [x, y] = CORNERS[n]!;
      const left = x === "left" ? SEAT : document.documentElement.clientWidth - SEAT - width;
      const top = y === "top" ? SEAT : innerHeight - SEAT - height;
      return buttons.every(
        (b) =>
          b.right <= left || b.left >= left + width || b.bottom <= top || b.top >= top + height,
      );
    };
    if (isFree(c.corner)) return;
    const to = CORNERS.findIndex((_, n) => isFree(n));
    if (to < 0) return;
    c.corner = to;
    const [x, y] = CORNERS[to]!;
    Object.assign(c.frame.style, { left: "auto", right: "auto", top: "auto", bottom: "auto" });
    Object.assign(c.frame.style, { [x]: `${SEAT}px`, [y]: `${SEAT}px` });
  };
  const seat = () => {
    seatCard();
    const m = hung.get("menu");
    const button = m?.from === undefined ? undefined : float.of(m.from);
    if (!m || !m.height || !button) return;
    const b = boxOf(button.frame);
    const right = b.right - EDGE;
    const bottom = b.bottom - EDGE;
    const width = Math.min(innerWidth - 16, WIDEST) + 2 * SIDES;
    const left = Math.max(8, Math.min(right + SIDES, innerWidth + 4) - width + SIDES) - SIDES;
    const high = Math.min(m.height - ABOVE - BELOW, innerHeight - 16);
    // Clear of the button's whole frame: one that touches it counts as a cover, and no press on the button would.
    const top = Math.max(8, Math.min(bottom + EDGE + ABOVE, innerHeight - 8 - high)) - ABOVE;
    const style = {
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${high + ABOVE + BELOW}px`,
      visibility: "visible",
    };
    for (const [k, v] of Object.entries(style))
      if (m.frame.style.getPropertyValue(k) !== v) m.frame.style.setProperty(k, v);
  };
  const close = (what: Hung) => {
    const h = hung.get(what);
    if (!h) return;
    hung.delete(what);
    layer.take(h.frame);
    if (what === "menu") float.hold(undefined);
  };
  return {
    seat,
    close,
    open: (what: Hung) => hung.has(what),
    hang: (what: Hung, url: string, dark: boolean, at?: number) => {
      close(what);
      const button = at === undefined ? undefined : float.of(at);
      if (what === "menu" && !button) return closed();
      const frame = layer.add(url, dark, button?.p, () => {
        close(what);
        if (what === "menu") closed();
      });
      if (!frame) return what === "menu" ? closed() : undefined;
      hung.set(what, { frame, from: at, height: 0, corner: 0 });
      if (what === "card")
        Object.assign(frame.style, {
          right: `${SEAT}px`,
          bottom: `${SEAT}px`,
          width: `min(420px, 100vw - ${2 * SEAT}px)`,
        });
      else {
        // Out of sight it has all the room there is, so its page says how much it needs.
        frame.style.width = `${Math.min(innerWidth - 16, WIDEST) + 2 * SIDES}px`;
        frame.style.height = `${Math.min(innerHeight - 16, HIGHEST) + ABOVE + BELOW}px`;
      }
      if (what === "menu") float.hold(at);
    },
    height: (what: Hung, height: number) => {
      const h = hung.get(what);
      if (!h) return;
      const first = !h.height;
      h.height = height;
      if (what === "menu") {
        seat();
        // Only now: Firefox gives no keyboard to a frame that is still out of sight.
        if (first) h.frame.focus({ preventScroll: true });
        return;
      }
      h.frame.style.height = `min(${height}px, 100vh - ${2 * SEAT}px)`;
      seatCard();
      h.frame.style.visibility = "visible";
    },
    still: (what: Hung): boolean => {
      const h = hung.get(what);
      return h !== undefined && layer.still(h.frame);
    },
    end: () => {
      for (const what of hung.keys()) close(what);
    },
  };
};

// The window's buttons, which the system lays over the app's top row and a
// browser doesn't: gives a page the room Electron says they take.

import type { Page } from "playwright";

/** How far the buttons come in from the window's left and right, and down. */
export interface Buttons {
  readonly left: number;
  readonly right: number;
  readonly height: number;
}

/** The init script by which a page finds the overlay as it loads, as the app's does, with no buttons until `lay`. */
export const overlaid = () =>
  Object.defineProperty(navigator, "windowControlsOverlay", {
    value: Object.assign(new EventTarget(), { visible: false }),
  });

/** Has the system lay its buttons over the page so, from now on (index.css, `--buttons-*`). */
export const lay = (p: Page, buttons: Buttons) =>
  p.evaluate(({ left, right, height }) => {
    const nav = navigator as unknown as { windowControlsOverlay: EventTarget };
    Object.assign(nav.windowControlsOverlay, {
      visible: true,
      getTitlebarAreaRect: () => new DOMRect(left, 0, window.innerWidth - left - right, height),
    });
    const root = document.documentElement;
    root.style.setProperty("--buttons-left", `${left}px`);
    root.style.setProperty("--buttons-right", `${right}px`);
    root.style.setProperty("--buttons-height", `${height}px`);
    nav.windowControlsOverlay.dispatchEvent(new Event("geometrychange"));
  }, buttons);

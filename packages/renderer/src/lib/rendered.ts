// Whether an element is drawn, in every browser the window and the phone
// web app run in.

/**
 * Whether `el` is drawn: in a box, under no `display: none`, as
 * `checkVisibility()` reads it; Safari before 17.4, which a phone may run
 * the phone web app in, has no `checkVisibility`, and there an element is
 * drawn when it has a box.
 */
export const isRendered = (el: HTMLElement): boolean =>
  el.checkVisibility?.() ?? (el.offsetParent !== null || el.getClientRects().length > 0);

// Which control a tip hangs on.  A control says only which tip is of it
// (`tipControl`); the tip finds it and marks it (screens/queue/DayTip.tsx),
// so the parts between them know of neither.
import type { TipId } from "@arroxy/contract/features";

type Tip = typeof TipId.strict.Type;

/** Spread on the control the tip `id` is of, wherever in the window it is drawn; of several, the tip takes the first in sight. */
export const tipControl = (id: Tip | undefined) => ({ "data-tip-control": id });

/** Whether the middle of `el` is in sight: in the window, and in each box that scrolls or cuts what it holds. */
const inSight = (el: Element) => {
  const at = el.getBoundingClientRect();
  if (at.width === 0 || at.height === 0) return false;
  const x = at.left + at.width / 2;
  const y = at.top + at.height / 2;
  if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
  for (let box = el.parentElement; box !== null; box = box.parentElement) {
    if (getComputedStyle(box).overflowY === "visible") continue;
    const r = box.getBoundingClientRect();
    if (x < r.left || y < r.top || x > r.right || y > r.bottom) return false;
  }
  return true;
};

/** The control the tip `id` is of, if a person sees it now; a demonstration's copy is none. */
export const controlOf = (id: Tip): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(`[data-tip-control="${id}"]`)].find(
    (el) => el.closest("[inert]") === null && inSight(el),
  );

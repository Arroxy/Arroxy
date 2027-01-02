// Whether a page of ours has stood long enough for a press in it to be meant: a
// site could have one come up under a pointer that is about to press, or a
// question could change under it.  A window of our own has to stand in front
// (`keepCalm`), the toolbar's window and the first page only to have shown
// (`calmAsShown`).

/** How long it must have stood so. */
const STOOD_MS = 500;

let calm = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const set = (now: boolean) => {
  clearTimeout(timer);
  calm = now;
  document.body.style.pointerEvents = "";
};
/** None counts from now until a moment has passed. */
const wait = () => {
  set(false);
  document.body.style.pointerEvents = "none";
  timer = setTimeout(() => set(true), STOOD_MS);
};
/** What may be pressed has just come, or changed in a way a press must not miss: none counts for a moment. */
export const unsettle = (): void => (document.hasFocus() ? wait() : set(false));
// Those of the keyboard too, and of a pointer that brings the window to the front.
const press = (e: MouseEvent) => {
  if (calm) return;
  e.preventDefault();
  e.stopImmediatePropagation();
};
/** From now on no press in the window does anything until it has stood in front, unchanged, for a moment. */
export const keepCalm = (): (() => void) => {
  const away = () => set(false);
  unsettle();
  window.addEventListener("focus", unsettle);
  window.addEventListener("blur", away);
  window.addEventListener("click", press, true);
  return () => {
    set(false);
    window.removeEventListener("focus", unsettle);
    window.removeEventListener("blur", away);
    window.removeEventListener("click", press, true);
  };
};
/**
 * No press does anything in the first moment after the page came into sight, or
 * its window to the front; after that each counts at once, whatever has the
 * focus, and one that only takes the focus back from the browser's own bar too.
 */
export const calmAsShown = (): (() => void) => {
  let down = false;
  const shown = () => (document.hidden ? set(false) : wait());
  const front = () => {
    if (!down) shown();
  };
  const goesDown = () => (down = true);
  const isUp = () => (down = false);
  shown();
  document.addEventListener("visibilitychange", shown);
  window.addEventListener("focus", front);
  window.addEventListener("pointerdown", goesDown, true);
  window.addEventListener("pointerup", isUp, true);
  window.addEventListener("pointercancel", isUp, true);
  window.addEventListener("click", press, true);
  return () => {
    set(false);
    document.removeEventListener("visibilitychange", shown);
    window.removeEventListener("focus", front);
    window.removeEventListener("pointerdown", goesDown, true);
    window.removeEventListener("pointerup", isUp, true);
    window.removeEventListener("pointercancel", isUp, true);
    window.removeEventListener("click", press, true);
  };
};

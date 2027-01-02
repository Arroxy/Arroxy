// Whether a press in a frame inside a site's page is the person's own.  A site
// can't press here or read what is here; it can only trick someone into it,
// by moving the frame under the pointer or laying something over it.  This is
// what the frame itself can tell; the page's script, which sees where the
// frame stands, tells the rest (page/layer.ts, `still`).
//
// Callers can rely on:
// - **A press counts only if it is real** and what it landed on has been wholly
//   in view for half a second.  Chrome's family also says whether anything
//   covers it or makes it faint, which then counts as out of view.
// - **The pointer came to it before it was pressed:** a window moved or raised
//   under the pointer between two clicks gets the second one too soon after.
//   A finger and the keys come with no pointer, and need none.

/** How long it must have been in view, and the pointer on it. */
const SEEN_MS = 500;
const THERE_MS = 300;

type Sees = IntersectionObserverEntry & { readonly isVisible?: boolean };

/** Watches `el`; says whether a press now counts. */
export const watchPress = (el: Element): ((e: Event) => boolean) => {
  let since: number | undefined;
  let there: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const canTell = "isVisible" in IntersectionObserverEntry.prototype;
  const lasts = (from: number | undefined, ms: number) =>
    from !== undefined && performance.now() - from >= ms;
  /** Says on the page when a press by the pointer counts. */
  const mark = () => {
    clearTimeout(timer);
    delete document.documentElement.dataset["ready"];
    if (since === undefined || there === undefined) return;
    const at = Math.max(since + SEEN_MS, there + THERE_MS);
    timer = setTimeout(
      () => {
        document.documentElement.dataset["ready"] = "";
      },
      Math.max(0, at - performance.now()) + 1,
    );
  };
  const seen = (is: boolean) => {
    if (is === (since !== undefined)) return;
    since = is ? performance.now() : undefined;
    mark();
  };
  const comes = (is: boolean) => () => {
    there = is ? performance.now() : undefined;
    mark();
  };
  el.addEventListener("pointerenter", comes(true));
  el.addEventListener("pointerleave", comes(false));
  /** Of a press by a mouse or a pen: whether it was there before. */
  const came = (e: Event) =>
    !(e instanceof MouseEvent) ||
    e.detail === 0 ||
    (e as Partial<PointerEvent>).pointerType === "touch" ||
    lasts(there, THERE_MS);
  const how = {
    threshold: [0, 0.5, 0.9, 0.95, 0.99, 1],
    ...(canTell ? { trackVisibility: true, delay: 100 } : {}),
  };
  new IntersectionObserver((all) => {
    const last = all.at(-1) as Sees;
    seen(last.intersectionRatio >= 0.95 && (!canTell || last.isVisible === true));
  }, how).observe(el);
  return (e) =>
    e.isTrusted && document.visibilityState === "visible" && lasts(since, SEEN_MS) && came(e);
};

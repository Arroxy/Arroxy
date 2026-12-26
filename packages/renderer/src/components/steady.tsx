import { Component, type ComponentProps, type RefObject } from "react";

/** What scrolls `at`, if anything does. */
export const scrollerOf = (at: Element): Element | null => {
  for (let e = at.parentElement; e !== null; e = e.parentElement)
    if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
  return null;
};

/**
 * Rows that stay where they are on screen as a line comes or goes above them,
 * such as what changed over a download's choices: what scrolls them scrolls by
 * as much, so a press lands on what was under it. Only while the pointer or the
 * focus is in them, or their start is scrolled out of view: else the person is
 * at what stands above, and that stays. A class, since only one can measure
 * right before React changes the page.
 */
export class Steady extends Component<
  Omit<ComponentProps<"div">, "ref"> & { readonly at: RefObject<HTMLDivElement | null> }
> {
  override getSnapshotBeforeUpdate(): number | null {
    return this.props.at.current?.getBoundingClientRect().top ?? null;
  }
  override componentDidUpdate(_props: unknown, _state: unknown, was: number | null) {
    const rows = this.props.at.current;
    if (rows === null || was === null) return;
    const moved = rows.getBoundingClientRect().top - was;
    const scroller = moved === 0 ? null : scrollerOf(rows);
    if (
      scroller !== null &&
      (rows.matches(":hover") ||
        rows.contains(document.activeElement) ||
        was < scroller.getBoundingClientRect().top)
    )
      scroller.scrollTop += moved;
  }
  override render() {
    const { at, ...div } = this.props;
    return <div ref={at} {...div} />;
  }
}

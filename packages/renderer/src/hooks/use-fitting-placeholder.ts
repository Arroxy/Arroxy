import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * `whole` while the field shows it uncut, else `short`: a placeholder can't
 * wrap, and how long its words are depends on the language.
 */
export function useFittingPlaceholder(
  field: RefObject<HTMLInputElement | null>,
  whole: string,
  short: string,
): string {
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const el = field.current;
    const ruler = document.createElement("canvas").getContext("2d");
    if (!el || !ruler) return;
    const measure = () => {
      const s = getComputedStyle(el);
      ruler.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const sides = [s.borderLeftWidth, s.paddingLeft, s.paddingRight, s.borderRightWidth];
      const room = el.offsetWidth - sides.reduce((sum, px) => sum + parseFloat(px), 0);
      setFits(ruler.measureText(whole).width <= room);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    // The app's font can come after the field.
    void document.fonts.ready.then(measure);
    return () => watch.disconnect();
  }, [field, whole]);
  return fits ? whole : short;
}

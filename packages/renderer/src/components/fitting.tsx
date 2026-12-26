import { useLayoutEffect, useRef, useState } from "react";

/**
 * `values` on one line, as many as fit whole, then "+N" for the rest; the
 * first always shows, cut short where even it doesn't fit. What stands
 * around it says them all to a screen reader. It takes no press of its own: a
 * value arriving as a button is pressed takes away the words under the
 * pointer, and the button around them would miss its click.
 */
export function Fitting({ values }: { values: ReadonlyArray<string> }) {
  // Every value and the "+N", laid out unseen, so what fits is measured without drawing it.
  const all = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(values.length);
  const words = values.join("\n");
  useLayoutEffect(() => {
    const line = all.current;
    const box = line?.parentElement;
    if (!line || !box) return;
    const measure = () => {
      const widths = [...line.children].map((c) => c.getBoundingClientRect().width);
      const more = widths.pop() ?? 0;
      let used = 0;
      const n = widths.findIndex((w, i) => {
        used += w;
        return used + (i < widths.length - 1 ? more : 0) > box.clientWidth;
      });
      setFits(n < 0 ? widths.length : Math.max(1, n));
    };
    measure();
    // The box changes with the window, the line with the size of the text.
    const seen = new ResizeObserver(measure);
    seen.observe(box);
    seen.observe(line);
    return () => seen.disconnect();
  }, [words]);
  const dot = <span className="px-1.5 opacity-60">·</span>;
  const rest = (n: number) => <span className="shrink-0 ps-1.5 tabular-nums">+{n}</span>;
  const hidden = values.length - fits;
  return (
    <span
      aria-hidden
      className="pointer-events-none relative flex min-w-0 flex-1 items-center overflow-hidden"
    >
      <span ref={all} className="invisible absolute flex whitespace-nowrap">
        {values.map((v, i) => (
          <span key={i} className="shrink-0">
            {i > 0 ? dot : null}
            <bdi>{v}</bdi>
          </span>
        ))}
        {rest(values.length)}
      </span>
      {values.slice(0, fits).map((v, i) => (
        <span key={i} className={i > 0 ? "shrink-0" : "min-w-0 truncate"}>
          {i > 0 ? dot : null}
          <bdi>{v}</bdi>
        </span>
      ))}
      {hidden > 0 ? rest(hidden) : null}
    </span>
  );
}

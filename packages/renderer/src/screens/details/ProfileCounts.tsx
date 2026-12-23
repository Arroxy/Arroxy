import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { shownIn } from "./profileLine";

/**
 * The chooser footer's note when a different profile is picked for some: how many
 * entries each profile gets, as a sentence. Where something hovers it stays one
 * line beside Download: when the sentence is too wide it shows the biggest groups,
 * then a "+N more" that takes keyboard focus and opens the whole sentence as its
 * hint. Screen readers get the whole sentence either way. Where nothing hovers
 * (a phone) the sentence wraps instead, since a hint can't be reached.
 */
export function ProfileCounts({
  groups,
  lang,
  more,
}: {
  /** Each group's text and count, in the sentence's order; `count` is unknown before the core counts. */
  groups: readonly { text: string; count?: number | undefined }[];
  lang: string;
  /** "+N more", for the N groups left out. */
  more: (left: number) => string;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState<number>();
  const [hovers] = useState(
    () => typeof matchMedia === "function" && matchMedia("(hover: hover)").matches,
  );
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !hovers) return;
    setRoom(el.clientWidth);
    const o = new ResizeObserver(([e]) => e && setRoom(e.contentRect.width));
    o.observe(el);
    return () => o.disconnect();
  }, [hovers]);

  const texts = groups.map((g) => g.text);
  const whole = new Intl.ListFormat(lang, { type: "conjunction" }).format(texts);
  const font = box.current ? getComputedStyle(box.current).font : "";
  const widthOf = (shown: readonly number[]) => {
    const line =
      shown.length === groups.length
        ? whole
        : new Intl.ListFormat(lang, { type: "unit", style: "short" }).format([
            ...shown.map((i) => texts[i]!),
            more(groups.length - shown.length),
          ]);
    return textWidth(line, font);
  };
  const shown =
    room === undefined || !font ? groups.map((_, i) => i) : shownIn(groups, widthOf, room);
  const lineClass = hovers ? "block whitespace-nowrap" : "block";
  if (shown.length === groups.length)
    return (
      <span ref={box} className={lineClass}>
        {whole}
      </span>
    );

  // The kept groups and the button laid out by the locale's own list punctuation.
  const marker = "\u0000";
  const parts = new Intl.ListFormat(lang, { type: "unit", style: "short" }).formatToParts([
    ...shown.map((i) => texts[i]!),
    marker,
  ]);
  return (
    <span ref={box} className={lineClass}>
      <span className="sr-only">{whole}</span>
      {parts.map((p, i) =>
        p.value === marker ? (
          <Hinted
            key={i}
            hint={whole}
            render={
              <Button
                variant="link"
                className="h-auto min-h-0 rounded-sm p-0 text-xs font-normal text-muted-foreground underline decoration-dotted hover:text-foreground"
              />
            }
          >
            {more(groups.length - shown.length)}
          </Hinted>
        ) : (
          <Fragment key={i}>
            <span aria-hidden>{p.value}</span>
          </Fragment>
        ),
      )}
    </span>
  );
}

let canvas: CanvasRenderingContext2D | null | undefined;
/** A line's width in pixels in `font` (CSS shorthand), as the browser would lay it out on one line. */
function textWidth(text: string, font: string) {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (!canvas) return 0;
  canvas.font = font;
  return canvas.measureText(text).width;
}

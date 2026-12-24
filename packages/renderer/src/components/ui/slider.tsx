// Sliders.  Which value a slider stands at, its keys and what a screen reader
// hears are Base UI's; what is drawn while a pointer holds the handle is this
// file's: the handle stays under the pointer, wherever the value's own place
// is, and glides there once let go.  `Slider` is the one to use; a slider with
// a look of its own is built of the parts, so that it moves the same.
import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import type { ComponentProps, PointerEvent } from "react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/** The most positions a slider shows a mark for: more would be a ruler, on which the handle hardly jumps. */
const MOST_MARKS = 8;

/**
 * What takes the pointer, around the track and one `SliderThumb`, for a
 * horizontal slider: the handle follows the pointer, held where it was
 * pressed.  Where it is drawn meanwhile is `--held`, set by hand for each frame
 * and not by React, so that the handle keeps up while what the slider changes
 * is drawn.  The pointer's own events are its to take.
 *
 * Until it is let go the slider stays where it was pressed, even where what it
 * changes moves the page under it: moved along, it would bring another value
 * under the pointer, which moves the page back, and so on.
 */
function SliderControl({
  className,
  ...props
}: Omit<
  ComponentProps<typeof SliderPrimitive.Control>,
  `onPointer${string}` | "onLostPointerCapture"
>) {
  // `grip`: how far from the handle's middle the pointer holds it; `left`:
  // where the slider was pressed, and `shift`, what keeps it there.
  const held = useRef<{ grip: number; x: number; left: number; shift: number; frame: number }>(
    undefined,
  );
  const thumbOf = (el: HTMLElement) => el.querySelector<HTMLElement>("[data-slot=slider-thumb]");
  const place = (el: HTMLElement) => {
    const now = held.current;
    const thumb = thumbOf(el);
    if (!now || !thumb) return;
    const { left, width } = el.getBoundingClientRect();
    if (Math.abs(left - now.left) > 0.5) {
      now.shift += now.left - left;
      el.style.translate = `${now.shift}px`;
    }
    const x = now.x - now.grip - now.left;
    const half = thumb.offsetWidth / 2;
    const at = Math.max(half, Math.min(width - half, el.matches(":dir(rtl)") ? width - x : x));
    el.style.setProperty("--held", `${(at / width) * 100}%`);
  };
  const follow = (el: HTMLElement) => {
    if (!held.current) return;
    place(el);
    held.current.frame = requestAnimationFrame(() => follow(el));
  };
  const drop = () => {
    if (held.current) cancelAnimationFrame(held.current.frame);
    held.current = undefined;
  };
  useEffect(() => drop, []);
  const letGo = (e: PointerEvent<HTMLDivElement>) => {
    drop();
    delete e.currentTarget.dataset["held"];
    e.currentTarget.style.removeProperty("--held");
    e.currentTarget.style.removeProperty("translate");
  };
  return (
    <SliderPrimitive.Control
      {...props}
      className={cn(
        "group/slider relative flex w-full touch-none items-center select-none",
        className,
      )}
      onPointerDown={(e) => {
        const el = e.currentTarget;
        const thumb = thumbOf(el);
        if (e.button !== 0 || !thumb || el.hasAttribute("data-disabled")) return;
        const { left, width } = thumb.getBoundingClientRect();
        const grip = thumb.contains(e.target as Node) ? e.clientX - left - width / 2 : 0;
        drop();
        held.current = {
          grip,
          x: e.clientX,
          left: el.getBoundingClientRect().left,
          shift: 0,
          frame: 0,
        };
        // Wherever the pointer goes, its moves and its letting go come here.
        el.setPointerCapture(e.pointerId);
        el.dataset["held"] = "";
        follow(el);
      }}
      // Before Base UI reads the value from where the slider stands.
      onPointerMove={(e) => {
        if (!held.current) return;
        held.current.x = e.clientX;
        place(e.currentTarget);
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
    />
  );
}

// The range and the handle stand at `--held` while the handle is held, and
// glide only while the slider has the focus: a value that is placed as the
// page opens doesn't.

/** The track's filled part, up to the handle. */
function SliderRange({ className, ...props }: ComponentProps<typeof SliderPrimitive.Indicator>) {
  return (
    <SliderPrimitive.Indicator
      data-slot="slider-range"
      className={cn(
        "h-full bg-primary select-none group-data-held/slider:w-(--held)! group-[:focus-within:not([data-held])]/slider:transition-[width] group-[:focus-within:not([data-held])]/slider:duration-200",
        className,
      )}
      {...props}
    />
  );
}

/** The handle.  `label`: the slider's name, which it speaks; `valueText`: the value in words, where the number alone says nothing. */
function SliderThumb({
  label,
  valueText,
  className,
  ...props
}: Omit<ComponentProps<typeof SliderPrimitive.Thumb>, "getAriaLabel" | "getAriaValueText"> & {
  label: string;
  valueText?: ((value: number) => string) | undefined;
}) {
  return (
    <SliderPrimitive.Thumb
      data-slot="slider-thumb"
      getAriaLabel={() => label}
      getAriaValueText={valueText ? (_, v) => valueText(v) : undefined}
      className={cn(
        "block shrink-0 transition-[color,box-shadow] duration-200 select-none group-data-held/slider:start-(--held)! group-[:focus-within:not([data-held])]/slider:transition-[inset-inline-start,color,box-shadow]",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A slider of one value.  One of few positions marks each on its track, since
 * its handle comes to rest only there; `label` and `valueText` as
 * `SliderThumb`'s.
 */
function Slider({
  label,
  valueText,
  className,
  min = 0,
  max = 100,
  step = 1,
  ...props
}: Omit<SliderPrimitive.Root.Props<number>, "orientation" | "thumbAlignment"> & {
  label: string;
  valueText?: (value: number) => string;
}) {
  const last = Math.floor((max - min) / step);
  return (
    <SliderPrimitive.Root
      className={cn("w-full", className)}
      data-slot="slider"
      min={min}
      max={max}
      step={step}
      thumbAlignment="edge"
      {...props}
    >
      <SliderControl className="data-disabled:opacity-50">
        {last < MOST_MARKS
          ? Array.from({ length: last + 1 }, (_, i) => (
              <span
                key={i}
                aria-hidden
                data-slot="slider-mark"
                className="absolute h-3 w-0.5 -translate-x-1/2 rounded-full bg-field rtl:translate-x-1/2"
                // The middle of the handle (`size-4`) as it stands there.
                style={{ insetInlineStart: `calc(0.5rem + (100% - 1rem) * ${i / last})` }}
              />
            ))
          : null}
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="relative h-1 w-full grow overflow-hidden rounded-2xl bg-field select-none"
        >
          <SliderRange />
        </SliderPrimitive.Track>
        <SliderThumb
          label={label}
          valueText={valueText}
          className="size-4 rounded-2xl border border-field bg-white shadow-md not-dark:bg-clip-padding hover:ring-4 hover:ring-ring/30 focus-visible:ring-4 focus-visible:ring-ring/30 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50"
        />
      </SliderControl>
    </SliderPrimitive.Root>
  );
}

export { Slider, SliderControl, SliderRange, SliderThumb };

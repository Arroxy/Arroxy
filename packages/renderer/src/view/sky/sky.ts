// Draws the Aurora theme's sky behind the window, on the graphics card, or
// says why it can't.  A slow or missing card must never slow Arroxy down, so
// the sky is painted ahead: each beat paints one strip of a picture that is
// shown later and fades between the two finished before it.  Nothing here
// waits for the card but one small measurement; each guard below answers a
// computer it once failed on.
import { isSoftwareRenderer } from "@arroxy/client/graphics";
import type { Pane } from "../panes";
import { makeCard, type Picture, rendererOf } from "./card";
import { BEATS, FINEST, type Limits, LIMITS, type Pace, paceFor } from "./pace";
import { fullScale, makePainter, type Size } from "./painter";

/** Why there is no sky: no graphics card draws, its driver refused the shader or gave the canvas up, or it is too slow. */
export type NoSky = "no_graphics" | "failed" | "slow";

export interface Sky {
  /** Told once the first picture shows, and each time the pace changes. */
  readonly drawn: (pace: Pace, renderer: string) => void;
  /** Told once, with nothing drawn from then on. */
  readonly gaveUp: (why: NoSky, detail: string) => void;
}

/** The pixel density past which more is not seen. */
const DENSEST = 1.5;
/** How many pixels are painted to measure the card: few enough not to hold a slow one up. */
const SAMPLE = 500_000;
// A card at idle clocks, or a busy moment, is not a slow card: the best of a
// few samples counts, and a poor one is taken again a while later, of more.
const FEW = 4;
const MORE = 12;
const SAMPLING_MS = 60;
const AGAIN_MS = 2_000;
/** How often a window not in use looks whether its panes moved. */
const RESTING_MS = 250;
/** Where the sky's clock starts, in seconds: the curtains stand full there. */
const START = 700;

const OPTIONS: WebGLContextAttributes = {
  alpha: false,
  antialias: false,
  powerPreference: "low-power",
};

const css = (): Size => [innerWidth, innerHeight];
const density = () => Math.min(devicePixelRatio, DENSEST);
/** The size of a picture for the window as it is now. */
const sizeAt = (scale: number): Size => {
  const side = (n: number) => Math.max(1, Math.floor(n * scale * density()));
  return [side(innerWidth), side(innerHeight)];
};
/** How many strips a picture is painted in: one a beat. */
const stripsOf = ({ seconds }: Pace) => Math.round(seconds * BEATS);

/**
 * Draws `mode`'s sky on `canvas`, as large as the window, blurred where
 * `panes` says there is glass, until the function it returns is called,
 * which also frees the card.  The canvas stays hidden until its first
 * picture.  It moves only while the window is in use, and stands still under
 * reduced motion; what lies over the panes stays blurred all the same.
 */
export const drawSky = (
  canvas: HTMLCanvasElement,
  mode: "light" | "dark",
  sky: Sky,
  panes: () => ReadonlyArray<Pane>,
  limits: Limits = LIMITS,
): (() => void) => {
  canvas.style.visibility = "hidden";
  const g = canvas.getContext("webgl", OPTIONS);
  let ended = false;
  let frame = 0;
  let waking: ReturnType<typeof setTimeout> | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  const off: Array<() => void> = [];
  const listen = (on: EventTarget, name: string, f: () => void, options = {}) => {
    on.addEventListener(name, f, options);
    off.push(() => on.removeEventListener(name, f, options));
  };
  const end = () => {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    clearTimeout(waking);
    clearTimeout(again);
    for (const f of off) f();
    g?.getExtension("WEBGL_lose_context")?.loseContext();
  };
  const giveUp = (why: NoSky, detail: string) => {
    if (ended) return;
    canvas.style.visibility = "hidden";
    end();
    sky.gaveUp(why, detail);
  };
  if (g === null) {
    giveUp("no_graphics", "no WebGL");
    return end;
  }
  const renderer = rendererOf(g);
  // Looked at here too: a window that had glass last time starts its sky before `graphics` has answered.
  if (isSoftwareRenderer(renderer)) {
    giveUp("no_graphics", renderer);
    return end;
  }
  listen(canvas, "webglcontextlost", () => giveUp("failed", `${renderer}: context lost`));
  const painter = makePainter(makeCard(g), mode);
  if (painter === undefined) {
    giveUp("failed", `${renderer}: no program`);
    return end;
  }

  const full = fullScale(mode);
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const shown: Picture = { texture: null, frame: null, w: 0, h: 0 };
  /** What the last measure allows; the picture being painted keeps the pace it was begun at. */
  let pace: Pace | undefined;
  let begun: Pace | undefined;
  let msPerPixel = Infinity;
  // Finished pictures so far, the strips painted of the next, and its moment.
  let pictures = 0;
  let strips = 0;
  let moment = START;
  let last = 0;
  /** Where the panes were when the sky was last shown. */
  let over = "";

  const show = (now = panes()) => {
    if (pictures === 0 || begun === undefined) return;
    const [w, h] = sizeAt(begun.scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    [shown.w, shown.h] = [w, h];
    // The first picture stands alone until there is one to fade into.
    painter.show(shown, pictures === 1 ? 1 : strips / stripsOf(begun), now, css());
    over = JSON.stringify(now);
    canvas.style.visibility = "";
  };
  /** Shows the sky anew where a pane has moved since it was last shown. */
  const follow = () => {
    const now = panes();
    if (JSON.stringify(now) !== over) show(now);
  };
  const beat = () => {
    if (strips === 0) begun = pace;
    if (begun === undefined) return;
    const all = stripsOf(begun);
    // Its size is the window's as it was when it was begun.
    painter.paint(strips, all, sizeAt(begun.scale), moment);
    strips++;
    if (strips === all) {
      painter.turn(css());
      strips = 0;
      pictures++;
      if (!still.matches) moment += begun.seconds;
      if (pictures === 1) sky.drawn(begun, renderer);
    }
    show();
  };
  /** Whether the sky has nothing new to paint: it is out of use, or stands still and was painted for the window as it is. */
  const rests = () =>
    !document.hasFocus() ||
    (still.matches &&
      strips === 0 &&
      pictures > 1 &&
      pace !== undefined &&
      painter.fits(sizeAt(pace.scale)));
  const wake = (ms: number) => {
    waking = setTimeout(() => (frame = requestAnimationFrame(tick)), ms);
  };
  const tick = (now: number) => {
    // The first picture comes as fast as the window draws, and even to a window behind another.
    if (pictures === 0) {
      beat();
      frame = requestAnimationFrame(tick);
      return;
    }
    if (document.hidden) return wake(RESTING_MS);
    if (now - last < 1000 / BEATS - 2) {
      frame = requestAnimationFrame(tick);
      return;
    }
    last = now;
    if (rests()) follow();
    else beat();
    // Asleep for most of the time to the next beat, and then on the window's own frames.
    wake(document.hasFocus() ? 500 / BEATS : RESTING_MS);
  };

  /** Takes the pace the last measure allows; false, keeping the one it had, when none does. */
  const settle = () => {
    const now = paceFor(msPerPixel, innerWidth * innerHeight * density() ** 2, full, limits);
    if (now === undefined) return false;
    const changed = now.seconds !== pace?.seconds || now.scale !== pace.scale;
    pace = now;
    if (changed && pictures > 0) sky.drawn(pace, renderer);
    return true;
  };
  const tooSlow = () =>
    giveUp(
      "slow",
      `${renderer}: ${(msPerPixel * 1e6).toFixed(1)} ms a million pixels, in a window of ${innerWidth} by ${innerHeight}`,
    );
  const measure = (times: number) => {
    again = undefined;
    const scale = Math.min(full, Math.sqrt(SAMPLE / (innerWidth * innerHeight)) / density());
    const ms = painter.cost(sizeAt(scale), START, times, SAMPLING_MS);
    msPerPixel = Math.min(msPerPixel, ms);
    const fits = settle();
    if (fits && pace?.scale === full && pace.seconds === FINEST) return;
    if (times === FEW) again = setTimeout(() => measure(MORE), AGAIN_MS);
    else if (!fits) tooSlow();
  };

  const run = () => {
    measure(FEW);
    if (ended) return;
    // A larger or denser window costs more: its pace comes from the measure, not from finding out.
    listen(window, "resize", () => {
      if (settle()) show();
      else if (again === undefined) tooSlow();
    });
    // A pane that scrolls takes its blur along at once; any other move is followed at the next beat.
    let following = 0;
    const scrolled = () => {
      if (following !== 0) return;
      following = requestAnimationFrame(() => {
        following = 0;
        if (!document.hidden) follow();
      });
    };
    listen(document, "scroll", scrolled, { capture: true, passive: true });
    // In use again: at once, not at the next look of a resting window.
    listen(window, "focus", () => {
      clearTimeout(waking);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    });
    off.push(() => cancelAnimationFrame(following));
    frame = requestAnimationFrame(tick);
  };

  const wait = () => {
    if (!painter.settled()) {
      frame = requestAnimationFrame(wait);
      return;
    }
    const said = painter.refused();
    if (said === undefined) run();
    else giveUp("failed", `${renderer}: ${said.slice(0, 300)}`);
  };
  wait();
  return end;
};

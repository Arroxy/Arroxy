// The full screen of the player.  It belongs to no one video: the pictures take
// their turns on it, so that the next lesson goes on in it, as the browser lets
// go of a full screen whose element leaves the page.
import { useEffect } from "react";
import { focusFromNowhere } from "@/lib/focus";
import { shared } from "@/lib/shared";

/** How long it waits, empty, for the next picture, before the window comes back. */
const EMPTY_MS = 1500;

const on = shared(false);
let made: HTMLElement | undefined;
/** What the picture draws itself into while it is on. */
export const fullGround = (): HTMLElement => {
  if (made !== undefined) return made;
  const el = document.createElement("div");
  el.className = "fixed size-0 bg-black";
  document.body.append(el);
  document.addEventListener("fullscreenchange", () => {
    on.set(document.fullscreenElement === el);
    if (!on.get()) focusFromNowhere(() => before);
    lookIfEmpty();
  });
  return (made = el);
};

let pictures = 0;
let waits: ReturnType<typeof setTimeout> | undefined;
const lookIfEmpty = () => {
  clearTimeout(waits);
  if (pictures > 0 || !on.get()) return;
  waits = setTimeout(() => {
    if (pictures === 0 && on.get()) void document.exitFullscreen().catch(() => {});
  }, EMPTY_MS);
};

// What had the focus as it was turned on, which gets it back.
let before: HTMLElement | null = null;
/** Turns it on, which takes a press of the person's, or off. */
export const toggleFull = () => {
  if (on.get()) void document.exitFullscreen().catch(() => {});
  else {
    before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void fullGround()
      .requestFullscreen()
      .catch(() => {});
  }
};

/** Whether it is on, over all the page. */
export const useIsFull = on.use;
/** Whether it is on; who asks is a picture that draws itself there, while it `shows` one. */
export const useFull = (shows: boolean): boolean => {
  const full = on.use();
  useEffect(() => {
    if (!shows) return;
    pictures += 1;
    lookIfEmpty();
    return () => {
      pictures -= 1;
      lookIfEmpty();
    };
  }, [shows]);
  return full && shows;
};

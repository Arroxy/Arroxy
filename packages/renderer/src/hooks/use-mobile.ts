import * as React from "react";

export const MOBILE_BREAKPOINT = 768;

const onResize = (heard: () => void) => {
  window.addEventListener("resize", heard);
  return () => window.removeEventListener("resize", heard);
};

/** Whether the window is narrower than `MOBILE_BREAKPOINT`, right from the first draw. */
export const useIsMobile = () =>
  React.useSyncExternalStore(onResize, () => window.innerWidth < MOBILE_BREAKPOINT);

/** Whether the window is narrower than `rem`, which larger words and a larger zoom come to sooner. */
export const useNarrower = (rem: number) =>
  React.useSyncExternalStore(
    onResize,
    () =>
      window.innerWidth <
      rem * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16),
  );

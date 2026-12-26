import * as React from "react";

export const MOBILE_BREAKPOINT = 768;

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined);

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    };
    mql.addEventListener("change", onChange);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return !!isMobile;
}

/** Whether the window is narrower than `rem`, which larger words and a larger zoom come to sooner. */
export const useNarrower = (rem: number) =>
  React.useSyncExternalStore(
    (heard) => {
      window.addEventListener("resize", heard);
      return () => window.removeEventListener("resize", heard);
    },
    () =>
      window.innerWidth <
      rem * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16),
  );

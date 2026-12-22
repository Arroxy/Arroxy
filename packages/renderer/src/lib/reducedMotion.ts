import { useSyncExternalStore } from "react";

const query = "(prefers-reduced-motion: reduce)";

/** Whether the system asks for less motion, kept up to date. */
export const useReducedMotion = () =>
  useSyncExternalStore(
    (on) => {
      const q = window.matchMedia(query);
      q.addEventListener("change", on);
      return () => q.removeEventListener("change", on);
    },
    () => window.matchMedia(query).matches,
  );

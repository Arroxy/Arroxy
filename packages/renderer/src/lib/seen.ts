import { type RefObject, useEffect, useState } from "react";

/** Whether the element can be seen: at least half of it in view, in a window that shows. */
export function useSeen(ref: RefObject<Element | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let inView = false;
    const tell = () => setSeen(inView && document.visibilityState === "visible");
    const watch = new IntersectionObserver(
      (es) => {
        inView = es.at(-1)?.isIntersecting ?? false;
        tell();
      },
      { threshold: 0.5 },
    );
    watch.observe(el);
    document.addEventListener("visibilitychange", tell);
    return () => {
      watch.disconnect();
      document.removeEventListener("visibilitychange", tell);
    };
  }, [ref]);
  return seen;
}

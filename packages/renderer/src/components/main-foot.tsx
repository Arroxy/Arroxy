// What sits at the main area's foot, such as a page's footer, the Profiles list's or first
// start's, which toasts rise above (DESIGN.md, Layout: "A toast shows at the bottom of the main
// area's start"): each such foot says so with `useMainFoot`, which measures it for as long as it
// is in the page, and the toasts' place reads the tallest with `useMainFootHeight`.
import {
  createContext,
  type ReactNode,
  type RefCallback,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

type Feet = { readonly report: (foot: Element, height: number | undefined) => void };
const FeetCtx = createContext<Feet>({ report: () => {} });
const HeightCtx = createContext(0);

/** Keeps the heights of the feet under it, for the toasts' place under it to read. */
export function MainFeet({ children }: { children: ReactNode }) {
  const [heights, setHeights] = useState<ReadonlyMap<Element, number>>(new Map());
  const feet = useMemo<Feet>(
    () => ({
      report: (foot, height) =>
        setHeights((was) => {
          if (height === undefined ? !was.has(foot) : was.get(foot) === height) return was;
          const now = new Map(was);
          if (height === undefined) now.delete(foot);
          else now.set(foot, height);
          return now;
        }),
    }),
    [],
  );
  return (
    <FeetCtx.Provider value={feet}>
      <HeightCtx.Provider value={Math.max(0, ...heights.values())}>{children}</HeightCtx.Provider>
    </FeetCtx.Provider>
  );
}

/** How far toasts rise: the tallest foot showing at the main area's foot, 0 with none. */
export const useMainFootHeight = () => useContext(HeightCtx);

/**
 * Says that the element given the ref sits at the main area's foot while `at`, so toasts rise
 * above it by its height. It is measured from the moment it is in the page until it leaves it,
 * however it grows, as when its note takes a line of its own; one not laid out, such as under a
 * page that hides it, counts as none.
 */
export function useMainFoot<T extends Element>(at = true): RefCallback<T> {
  const { report } = useContext(FeetCtx);
  return useCallback(
    (foot: T | null) => {
      if (foot === null || !at) return;
      const measure = () => {
        const box = foot.getClientRects()[0];
        report(foot, box === undefined ? undefined : box.height);
      };
      const sizes = new ResizeObserver(measure);
      sizes.observe(foot);
      measure();
      return () => {
        sizes.disconnect();
        report(foot, undefined);
      };
    },
    [at, report],
  );
}

// What sits at the main area's foot, such as a page's footer, the Profiles list's or first
// start's, which toasts rise above (DESIGN.md, Layout: "A toast shows at the bottom of the main
// area's start"): each such foot says so with `useMainFoot`, which measures it for as long as it
// is in the page, and the toasts' place reads the tallest with `useMainFootHeight`.  What stands
// at that start itself, such as the Downloads panel on Explore's left, says so with `useMainEdge`,
// and toasts stand past it.
import {
  createContext,
  type ReactNode,
  type RefCallback,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

// How much of the main area's foot and start each element takes, by the element.
type Taken = "foot" | "edge";
type Feet = {
  readonly report: (what: Taken, of: Element, size: number | undefined) => void;
};
const FeetCtx = createContext<Feet>({ report: () => {} });
const HeightCtx = createContext(0);
const EdgeCtx = createContext(0);

type Sizes = ReadonlyMap<Element, number>;
const none: Sizes = new Map();

/** Keeps the sizes of the feet and edges under it, for the toasts' place under it to read. */
export function MainFeet({ children }: { children: ReactNode }) {
  const [sizes, setSizes] = useState<Readonly<Record<Taken, Sizes>>>({ foot: none, edge: none });
  const feet = useMemo<Feet>(
    () => ({
      report: (what, of, size) =>
        setSizes((was) => {
          if (size === undefined ? !was[what].has(of) : was[what].get(of) === size) return was;
          const now = new Map(was[what]);
          if (size === undefined) now.delete(of);
          else now.set(of, size);
          return { ...was, [what]: now };
        }),
    }),
    [],
  );
  return (
    <FeetCtx.Provider value={feet}>
      <HeightCtx.Provider value={Math.max(0, ...sizes.foot.values())}>
        <EdgeCtx.Provider value={Math.max(0, ...sizes.edge.values())}>{children}</EdgeCtx.Provider>
      </HeightCtx.Provider>
    </FeetCtx.Provider>
  );
}

/** How far toasts rise: the tallest foot showing at the main area's foot, 0 with none. */
export const useMainFootHeight = () => useContext(HeightCtx);
/** How far in from the main area's start toasts stand: the widest edge there, 0 with none. */
export const useMainEdgeWidth = () => useContext(EdgeCtx);

// Measures the element given the ref while `at`, from the moment it is in the page until it leaves
// it, however it grows; one not laid out, such as under a page that hides it, counts as none.
function useTaken<T extends Element>(what: Taken, at: boolean): RefCallback<T> {
  const { report } = useContext(FeetCtx);
  return useCallback(
    (el: T | null) => {
      if (el === null || !at) return;
      const measure = () => {
        const box = el.getClientRects()[0];
        report(what, el, box === undefined ? undefined : what === "foot" ? box.height : box.width);
      };
      const sizes = new ResizeObserver(measure);
      sizes.observe(el);
      measure();
      return () => {
        sizes.disconnect();
        report(what, el, undefined);
      };
    },
    [what, at, report],
  );
}

/**
 * Says that the element given the ref sits at the main area's foot while `at`, so toasts rise
 * above it by its height, as when its note takes a line of its own.
 */
export const useMainFoot = <T extends Element>(at = true): RefCallback<T> => useTaken("foot", at);
/** Says that the element given the ref stands at the main area's start while `at`, so toasts stand past it, by its width. */
export const useMainEdge = <T extends Element>(at = true): RefCallback<T> => useTaken("edge", at);

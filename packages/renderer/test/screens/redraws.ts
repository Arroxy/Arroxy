// Which rows of a list the window draws again, told by React itself: its
// production build calls the hook React's DevTools install at each commit,
// with the tree it committed.  This reads three things of that tree that are
// React's own and no public API, as React 19.3 keeps them (react-dom's
// `createWorkInProgress`, `bailoutOnAlreadyFinishedWork` and
// `updateFunctionComponent`).  Should a later React keep them otherwise, no
// row is seen drawn, and a test that waits for one fails.
import type { Page } from "playwright";

/** A node of React's tree, as much of it as the count reads. */
type Fiber = {
  readonly key: string | null;
  readonly type: unknown;
  readonly flags: number;
  readonly stateNode: unknown;
  readonly child: Fiber | null;
  readonly sibling: Fiber | null;
  /** The same node as the commit before had it; none for one just mounted. */
  readonly alternate: Fiber | null;
};
/** The components drawn, by the `data-key` of the row they are in. */
type Drawn = Readonly<Record<string, ReadonlyArray<string>>>;
type Counting = { __drawn: Record<string, Array<string>> };

/**
 * Counts the rows drawn from here on, on a page it loads again with its clock
 * standing still: every row reads the clock for words such as "in 4 minutes",
 * so each second's first message from the core draws them all, whatever it
 * changed.  Timers still run.
 */
export async function countRedraws(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Counting & { __REACT_DEVTOOLS_GLOBAL_HOOK__: unknown };
    w.__drawn = {};
    // A row's component has for its key the `data-key` of the element it draws.
    const isRow = (f: Fiber) => {
      let at: Fiber | null = f;
      while (at !== null && typeof at.type !== "string") at = at.child;
      return f.key !== null && (at?.stateNode as HTMLElement | null)?.dataset?.["key"] === f.key;
    };
    const nameOf = (type: unknown): string => {
      const t = type as { readonly name?: string; readonly type?: unknown; render?: unknown };
      return t.name || (t.type || t.render ? nameOf(t.type ?? t.render) : "?");
    };
    const walk = (first: Fiber | null, within: string | undefined) => {
      for (let f = first; f !== null; f = f.sibling) {
        const row = isRow(f) ? f.key! : within;
        // PerformedWork: React called this component in this commit and used what it returned.
        // It clears the flag of each node it goes through, and of a component that bailed out.
        if (row !== undefined && (f.flags & 1) !== 0) {
          const names = (w.__drawn[row] ??= []);
          const name = nameOf(f.type);
          if (!names.includes(name)) names.push(name);
        }
        // Where nothing under a node was drawn, React keeps the children it had, whose flags are
        // an earlier commit's.
        if (f.child !== f.alternate?.child) walk(f.child, row);
      }
    };
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberRoot: (_: number, root: { readonly current: Fiber }) =>
        walk(root.current, undefined),
    };
  });
  await page.clock.setFixedTime(new Date());
  await page.reload();
  return {
    /** The rows drawn since the page loaded, or since `forget`, each with its components that were. */
    drawn: (): Promise<Drawn> => page.evaluate(() => (window as unknown as Counting).__drawn),
    forget: () => page.evaluate(() => void ((window as unknown as Counting).__drawn = {})),
  };
}

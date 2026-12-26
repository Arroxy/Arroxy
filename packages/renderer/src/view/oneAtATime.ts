/**
 * Runs what it is given one at a time: given more while one runs, it runs
 * the last of them once that one has ended, well or not, and never the
 * others.  For questions to the core that a long paste changes with each of
 * its links that arrives or ends: asked at each change, they pile up in the
 * core until its memory runs out.  One that never settles holds the rest, so
 * give it only calls that end with their session, as every call to the core
 * does (`rpcOver`).
 */
export const oneAtATime = () => {
  let running = false;
  let next: (() => Promise<unknown>) | undefined;
  const run = async (first: () => Promise<unknown>) => {
    running = true;
    for (let now: typeof next = first; now !== undefined; now = next) {
      next = undefined;
      try {
        await now();
      } catch {
        // Why it failed is its own to say; the next one runs all the same.
      }
    }
    running = false;
  };
  return (f: () => Promise<unknown>) => {
    if (running) next = f;
    else void run(f);
  };
};

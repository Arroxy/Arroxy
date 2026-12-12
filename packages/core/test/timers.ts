import { Effect } from "effect";
import { pathOps } from "../src/host.ts";

// Host's no-answer timers, fired by hand rather than by time.  `armed(n)`
// waits until `n` run; `waits`, how long each was set for.
export const manualTimers = () => {
  const live = new Set<() => void>();
  const waits: Array<number> = [];
  const real = pathOps.timer;
  let waiting: { n: number; go: () => void } | undefined;
  pathOps.timer = (ms, fire) => {
    waits.push(ms);
    const t = () => {
      live.delete(t);
      fire();
    };
    live.add(t);
    if (waiting !== undefined && live.size >= waiting.n) waiting.go();
    return () => void live.delete(t);
  };
  return {
    live,
    waits,
    armed: (n: number) =>
      Effect.promise(
        () => new Promise<void>((go) => (live.size >= n ? go() : (waiting = { n, go }))),
      ),
    fireAll: () => [...live].forEach((t) => t()),
    restore: () => void (pathOps.timer = real),
  };
};

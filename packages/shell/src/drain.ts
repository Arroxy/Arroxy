import { Duration, Effect, Exit, Schedule } from "effect";

/**
 * Waits for a draining daemon to let go of the data folder: true once `held`
 * answers false, false when it never does within `within`.  An answer of
 * `undefined` is a lock that can't be read, which proves nothing, so the wait
 * goes on, up to `within`: a folder that can't be read costs the whole wait,
 * and then no install, rather than an installer under a live daemon.
 */
export const draining = (
  held: () => boolean | undefined,
  within: Duration.Input = "1 minute",
): Effect.Effect<boolean> =>
  Effect.sync(held).pipe(
    Effect.repeat({ until: (x) => x === false, schedule: Schedule.spaced("100 millis") }),
    Effect.timeout(within),
    Effect.exit,
    Effect.map(Exit.isSuccess),
  );

/**
 * Runs the update's installer once the daemon has let go of the data folder,
 * so nothing runs on the binary it replaces; otherwise leaves it, the
 * downloaded update staying offered, and says so.  Whether it ran.
 */
export const installOnceDrained = (
  held: () => boolean | undefined,
  install: () => void,
  within?: Duration.Input,
): Effect.Effect<boolean> =>
  Effect.flatMap(draining(held, within), (drained) =>
    Effect.sync(() => (drained ? (install(), true) : false)),
  );

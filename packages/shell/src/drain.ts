import { Duration, Effect, Exit, Schedule } from "effect";
import type { ConnectError } from "@arroxy/client/session";

/**
 * `stop`, the app's Quit of its daemon, sent again while it fails with the
 * data folder still held, 10 seconds at most: a discovery file another
 * program reads that moment, or a daemon busy with other connections, would
 * otherwise leave the daemon running with no app.  A daemon that doesn't
 * answer is hung, and is left for Force stop at once.
 */
export const stopHeld = <A>(
  stop: Effect.Effect<A, ConnectError>,
  held: () => boolean | undefined,
): Effect.Effect<A, ConnectError> =>
  Effect.retry(stop, {
    while: (e) => e.code !== "not_answering" && held() !== false,
    schedule: Schedule.upTo(Schedule.spaced("250 millis"), { duration: "10 seconds" }),
  });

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

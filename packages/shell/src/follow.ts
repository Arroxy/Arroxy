// What the app's main process follows of the core: a watch that lasts as long
// as its session.

import { Cause, Clock, Effect, Exit, Option, type Scope, Stream } from "effect";
import { ConnectError, Refused } from "@arroxy/client/session";

// The waits between tries, the last repeating.  Longer than the window's
// (client/live.ts), which goes on from its cursor: each try here sends every
// record again, and some are applied to the system, such as Start at login.
const RETRY_MS = [250, 1000, 5000, 15_000];

/**
 * Gives `f` each record a watch of `of` sends, until the scope, the
 * session's, closes.  A watch that fails while its session lasts, as when the
 * core couldn't read a record, starts again and sends every record afresh; one
 * the core refuses doesn't, since asking again would get the same answer.  A
 * record `f` can't apply never ends the watch.  `left` gets the ref of a
 * record that leaves the watched set, but not of one that left while the watch
 * was starting again, so it can't keep a list of what is in the set.
 */
export const follow = (
  s: { readonly watch: (payload: unknown) => Stream.Stream<unknown, unknown> },
  of: object,
  f: (record: Record<string, unknown>) => void,
  left: (ref: unknown) => void = () => {},
): Effect.Effect<void, never, Scope.Scope> => {
  const once = () =>
    Stream.runForEach(s.watch({ of }), (e) =>
      Effect.sync(() => {
        const ev = e as {
          readonly _tag: string;
          readonly record?: Record<string, unknown>;
          readonly ref?: unknown;
        };
        if (ev._tag === "left") return left(ev.ref);
        if (ev._tag !== "record" || ev.record === undefined) return;
        try {
          f(ev.record);
        } catch (err) {
          console.error("Applying a record:", err);
        }
      }),
    );
  const lasting = Effect.gen(function* () {
    for (let tries = 0; ; tries++) {
      const began = yield* Clock.currentTimeMillis;
      const r = yield* Effect.exit(once());
      if (Exit.isSuccess(r)) return;
      const e = Option.getOrUndefined(Cause.findErrorOption(r.cause));
      if (e instanceof ConnectError || e instanceof Refused) return;
      // One that went well for a while fails anew.
      if ((yield* Clock.currentTimeMillis) - began > 60_000) tries = 0;
      if (tries === 0)
        console.error(`The watch of ${JSON.stringify(of)} failed:`, Cause.squash(r.cause));
      yield* Effect.sleep(RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]!);
    }
  });
  return Effect.asVoid(Effect.forkScoped(lasting));
};

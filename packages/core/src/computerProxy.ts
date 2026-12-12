// This computer's proxy, which the `system` route follows, read from the OS
// at most once every `FRESH` (`@arroxy/os/systemProxy`): a VPN app that
// turns its proxy on or off is followed by the next request after that,
// with no restart.
//
// A read runs on its own, never inside the request that started it, so
// every request offered meanwhile shares it and no request's end cuts it
// short.  A read that fails keeps the last answer for up to `STALE` after
// the OS last gave it, and is `unread` with none or past that, which holds
// every request on the route as the computer's proxy down: a request never
// goes directly for want of an answer, nor for long on an old one.  A read that
// finds the answer changed calls `changed`.

import { Deferred, Effect } from "effect";
import type { SystemProxy } from "@arroxy/os/systemProxy";
import type { Micros } from "./time.ts";

/** What the core knows of this computer's proxy: an answer, or none yet, the OS's reads having failed. */
export type ComputerProxy = SystemProxy | { readonly _tag: "unread" };

const UNREAD: ComputerProxy = { _tag: "unread" };

// How long a read stands, an answer or a failure.
export const FRESH = 5 * 1_000_000;
// How long an answer stands while the OS's reads fail.
export const STALE = 60 * 1_000_000;

export const cachedComputerProxy = (
  read: () => Promise<SystemProxy>,
  now: Effect.Effect<Micros>,
  changed: Effect.Effect<void> = Effect.void,
): Effect.Effect<ComputerProxy> => {
  let last: { readonly at: Micros; readonly proxy: ComputerProxy } | undefined;
  let answered: { readonly at: Micros; readonly proxy: SystemProxy } | undefined;
  let reading: Deferred.Deferred<ComputerProxy> | undefined;
  const readNow = (at: Micros, done: Deferred.Deferred<ComputerProxy>) =>
    Effect.gen(function* () {
      const got = yield* Effect.promise(() =>
        Promise.resolve()
          .then(read)
          .then(
            (p): SystemProxy | undefined => p,
            () => undefined,
          ),
      );
      const before = last?.proxy;
      if (got !== undefined) answered = { at, proxy: got };
      const proxy =
        got ?? (answered !== undefined && at < answered.at + STALE ? answered.proxy : UNREAD);
      last = { at, proxy };
      reading = undefined;
      yield* Deferred.succeed(done, proxy);
      if (before !== undefined && JSON.stringify(before) !== JSON.stringify(proxy)) yield* changed;
    });
  return Effect.gen(function* () {
    const at = yield* now;
    if (last !== undefined && at >= last.at && at < last.at + FRESH) return last.proxy;
    if (reading === undefined) {
      const mine = Deferred.makeUnsafe<ComputerProxy>();
      reading = mine;
      yield* Effect.forkDetach(readNow(at, mine));
    }
    return yield* Deferred.await(reading);
  });
};

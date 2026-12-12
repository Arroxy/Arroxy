// This computer's proxy as the `system` route follows it (computerProxy.ts):
// a VPN app turning its system proxy on or off is followed within `FRESH`,
// without restarting Arroxy, and the OS is asked at most once a `FRESH`.

import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import type { SystemProxy } from "@arroxy/os/systemProxy";
import { cachedComputerProxy, FRESH, STALE } from "../src/computerProxy.ts";
import type { Micros } from "../src/time.ts";

const clash: SystemProxy = { _tag: "proxy", url: "http://127.0.0.1:7890", bypass: [] };

it.effect(
  "follows a VPN app turning its proxy off and on again within seconds, asking the OS once in that time, and says when it changed",
  () =>
    Effect.gen(function* () {
      const os: { proxy: SystemProxy; asked: number } = { proxy: clash, asked: 0 };
      let clock = 1_000_000 as Micros;
      let changes = 0;
      const computer = cachedComputerProxy(
        async () => {
          os.asked++;
          return os.proxy;
        },
        Effect.sync(() => clock),
        Effect.sync(() => void changes++),
      );
      expect(yield* computer).toEqual(clash);
      // The VPN app turns its proxy off: the requests just after still read
      // the last answer, without asking the OS again.
      os.proxy = { _tag: "none" };
      clock = (clock + FRESH - 1) as Micros;
      expect(yield* computer).toEqual(clash);
      expect(os.asked).toBe(1);
      clock = (clock + 1) as Micros;
      expect(yield* computer).toEqual({ _tag: "none" });
      // The read's own fiber says it changed, once it has answered.
      yield* Effect.yieldNow;
      expect([os.asked, changes]).toEqual([2, 1]);
      // On again: followed the same way.
      os.proxy = clash;
      clock = (clock + FRESH) as Micros;
      expect(yield* computer).toEqual(clash);
      yield* Effect.yieldNow;
      expect([os.asked, changes]).toEqual([3, 2]);
      // The same answer again is no change.
      clock = (clock + FRESH) as Micros;
      expect(yield* computer).toEqual(clash);
      yield* Effect.yieldNow;
      expect([os.asked, changes]).toEqual([4, 2]);
    }),
);

it.effect("requests offered while the OS is asked share that one answer", () =>
  Effect.gen(function* () {
    const answer = yield* Deferred.make<SystemProxy>();
    let asked = 0;
    const computer = cachedComputerProxy(
      () => {
        asked++;
        return Effect.runPromise(Deferred.await(answer));
      },
      Effect.succeed(0 as Micros),
    );
    const first = yield* Effect.forkChild(computer);
    const second = yield* Effect.forkChild(computer);
    yield* Effect.yieldNow;
    yield* Deferred.succeed(answer, clash);
    expect([yield* Fiber.join(first), yield* Fiber.join(second), asked]).toEqual([clash, clash, 1]);
  }),
);

// Bug: the request that started a read carried it, so when that request
// ended early, a thumbnail a client dropped, every request waiting on the
// read was told the computer had no proxy and went out directly.
it.effect(
  "a read outlives the request that started it, and every request waiting on it gets its answer",
  () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<SystemProxy>();
      const computer = cachedComputerProxy(
        () => Effect.runPromise(Deferred.await(answer)),
        Effect.succeed(0 as Micros),
      );
      const first = yield* Effect.forkChild(computer);
      yield* Effect.yieldNow;
      const second = yield* Effect.forkChild(computer);
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(first);
      yield* Deferred.succeed(answer, clash);
      expect(yield* Fiber.join(second)).toEqual(clash);
    }),
);

it.effect(
  "a read the OS fails keeps the last answer for a minute, and past that or with none holds the route rather than go directly",
  () =>
    Effect.gen(function* () {
      const os: { answer: () => Promise<SystemProxy> } = { answer: async () => clash };
      let clock = 0 as Micros;
      let changes = 0;
      const computer = cachedComputerProxy(
        () => os.answer(),
        Effect.sync(() => clock),
        Effect.sync(() => void changes++),
      );
      os.answer = () => Promise.reject(new Error("reg.exe timed out"));
      expect(yield* computer).toEqual({ _tag: "unread" });
      // Tried again once the failure is `FRESH` old, and answered.
      os.answer = async () => clash;
      clock = (clock + FRESH) as Micros;
      expect(yield* computer).toEqual(clash);
      // A failure after an answer keeps it, and is no change, until the
      // answer is `STALE` old.
      os.answer = () => Promise.reject(new Error("reg.exe timed out"));
      const answeredAt = clock;
      clock = (clock + FRESH) as Micros;
      expect(yield* computer).toEqual(clash);
      yield* Effect.yieldNow;
      expect(changes).toBe(1);
      clock = (answeredAt + STALE) as Micros;
      expect(yield* computer).toEqual({ _tag: "unread" });
    }),
);

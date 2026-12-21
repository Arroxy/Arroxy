// This computer's proxy as the `system` route follows it (computerProxy.ts):
// a VPN app turning its system proxy on or off is followed within `FRESH`,
// without restarting Arroxy, and the OS is asked at most once a `FRESH`.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { SystemProxy } from "@arroxy/os/systemProxy";
import { cachedComputerProxy, FRESH, STALE } from "../src/computerProxy.ts";
import type { Micros } from "../src/time.ts";

const clash: SystemProxy = { _tag: "proxy", url: "http://127.0.0.1:7890", bypass: [] };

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

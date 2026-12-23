// What the app's main process follows of the core, on a scripted session.

import { expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { ConnectError, Refused } from "@arroxy/client/session";
import { follow } from "../src/follow.ts";

const record = (n: number) => ({ _tag: "record", record: { n } });

it.effect(
  "the app goes on following the core after a watch failed, as when the core couldn't read a record, so the tray, the settings it applies and an update's progress don't stand still; a watch the core refused, or whose session closed, isn't asked for again",
  () =>
    Effect.gen(function* () {
      const watched = (failure: Effect.Effect<never, unknown>) => {
        const seen: Array<unknown> = [];
        let asked = 0;
        // The first watch sends a record and fails; each later one goes on.
        const watch = () =>
          Stream.concat(
            Stream.make(record(++asked)),
            asked === 1 ? Stream.fromEffect(failure) : Stream.never,
          );
        return { seen, run: follow({ watch }, { _tag: "queue" }, (r) => void seen.push(r["n"])) };
      };
      const failed = watched(Effect.die(new Error("disk I/O error")));
      const refused = watched(Effect.fail(new Refused({ refusal: { _tag: "invalid" } })));
      const closed = watched(Effect.fail(new ConnectError({ code: "closed", message: "closed" })));
      for (const w of [failed, refused, closed]) yield* w.run;
      yield* TestClock.adjust("1 minute");
      expect([failed.seen, refused.seen, closed.seen]).toEqual([[1, 2], [1], [1]]);
    }),
);

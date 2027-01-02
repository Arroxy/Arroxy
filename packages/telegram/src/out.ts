// What the bot writes, one message after another: Telegram takes about one a
// second in a chat, and turns away a bot that hurries.
//
// What callers rely on:
// - What is written waits its turn and comes through once Telegram can be
//   reached again, so a caller only waits.  A message Telegram may have got
//   before the connection broke is sent again: twice is better than never.
// - A new message goes before the changes of older ones.
// - Once the person stopped the bot nothing is written, until they write again.

import { Clock, Duration, Effect, Latch, Semaphore } from "effect";
import type { Api, NotDone, Said } from "./api.ts";

export interface Out {
  /**
   * Sends a message, and gives its id; undefined where it can't be, as to a
   * person who stopped the bot.  One that is made as its turn comes, which may
   * be a day later, may by then be nothing to say.
   */
  readonly send: (
    said: Said | Effect.Effect<Said | undefined>,
    how?: { readonly quiet?: boolean; readonly to?: number },
  ) => Effect.Effect<number | undefined>;
  /** Puts in a message's place what `said` gives as its turn comes; `gone`: there is no such message any more. */
  readonly edit: (message: number, said: () => Said) => Effect.Effect<"done" | "not" | "gone">;
  /** Takes a message out of the chat; `not` where Telegram keeps it. */
  readonly remove: (message: number) => Effect.Effect<"done" | "not" | "gone">;
  /** The person wrote, so the bot can write to them. */
  readonly heard: () => void;
  /** Waits while the person has stopped the bot. */
  readonly open: Effect.Effect<void>;
  /** Nothing can be written now, as the person or Telegram stopped the bot. */
  readonly stopped: Effect.Effect<boolean>;
}

const SPACING = 1000;
/** How long to wait before the next try, in seconds: a minute at most, and the first ones come soon. */
export const pause = (tries: number) => Duration.seconds(Math.min(60, 2 ** tries));

export const makeOut = ({
  api,
  chat,
  stopped: tellStopped,
}: {
  readonly api: Api;
  /** The person's chat, as it is when something is written. */
  readonly chat: Effect.Effect<number | undefined>;
  readonly stopped: Effect.Effect<void>;
}): Effect.Effect<Out> =>
  Effect.gen(function* () {
    const turn = (yield* Semaphore.make(1)).withPermits(1);
    // One change at a time stands in line with the messages, so a new one
    // waits for a single change, however many there are.
    const change = (yield* Semaphore.make(1)).withPermits(1);
    let next = 0;
    const open = yield* Latch.make(true);
    let stopped = false;

    type Ended<A> = { readonly done: A } | "not" | "gone";
    const write = <A>(ask: (to: number) => Effect.Effect<A, NotDone>): Effect.Effect<Ended<A>> =>
      turn(
        Effect.gen(function* () {
          for (let tries = 0; ;) {
            const to = yield* chat;
            if (stopped || to === undefined) return "not";
            yield* Effect.sleep(Math.max(0, next - (yield* Clock.currentTimeMillis)));
            const did = yield* Effect.result(ask(to));
            next = (yield* Clock.currentTimeMillis) + SPACING;
            if (did._tag === "Success") return { done: did.success };
            const { why, method } = did.failure;
            switch (why._tag) {
              case "slow_down":
                yield* Effect.sleep(why.after);
                continue;
              case "unreachable":
                yield* Effect.sleep(pause(++tries));
                continue;
              case "stopped":
                stopped = true;
                open.closeUnsafe();
                yield* tellStopped;
                return "not";
              case "gone":
                return "gone";
              case "refused":
                yield* Effect.logWarning("telegram_refused", { method });
                return "not";
              default:
                // The key or the bot isn't ours now, which ends the bot itself:
                // what there is to tell waits for the next one.
                stopped = true;
                open.closeUnsafe();
                return "not";
            }
          }
        }),
      );
    return {
      send: (said, how) =>
        Effect.map(
          write((to) =>
            Effect.flatMap(Effect.isEffect(said) ? said : Effect.succeed(said), (now) =>
              now === undefined ? Effect.succeed(undefined) : api.send(to, now, how),
            ),
          ),
          (did) => (typeof did === "string" ? undefined : did.done),
        ),
      edit: (message, said) =>
        Effect.map(
          change(write((to) => Effect.suspend(() => api.edit(to, message, said())))),
          (did) => (typeof did === "string" ? did : "done"),
        ),
      remove: (message) =>
        Effect.map(change(write((to) => api.remove(to, message))), (did) =>
          typeof did === "string" ? did : "done",
        ),
      heard: () => {
        stopped = false;
        open.openUnsafe();
      },
      open: open.await,
      stopped: Effect.sync(() => stopped),
    };
  });

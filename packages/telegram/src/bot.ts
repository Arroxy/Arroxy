// The person's Telegram bot: a client of Arroxy's whose window is a chat.  It
// speaks the contract over the session it is given and knows nothing else of
// the core: what it needs besides, whoever runs it gives (`Home`).
//
// What callers rely on:
// - Only the person is answered, in their private chat.  What anyone else sends
//   is dropped before it is read, but for the code of a bot still to be
//   connected, and leaves no answer, no record and no log line.
// - Each message and each press is dealt with once, over restarts too.  It
//   keeps no place in Telegram's queue, whose numbers start anew after a quiet
//   week: each start asks for all Telegram holds, which is what no start has
//   dealt with and a few that one has.

import type { Duplex } from "node:stream";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import type Undici from "@effect/platform-node/Undici";
import { Duration, Effect, Layer, Redacted, type Scope } from "effect";
import { rpcOver } from "@arroxy/client/session";
import { type Message, makeApi, type Press, type Update, type Why } from "./api.ts";
import { makeChat } from "./chat.ts";
import { pause } from "./out.ts";

/** Someone at Telegram, whose number is their private chat's too. */
export interface Person {
  readonly id: number;
  readonly name: string;
  readonly username?: string;
}
/** The bot's key, which prints as nothing of itself. */
export interface Key {
  readonly open: () => string;
}
/** What a message shows: a download, and how it came to be shown. */
export interface Kept {
  readonly task: string;
  /** The person sent its link here; the others the bot told them of. */
  readonly asked: boolean;
  /** Their own message that sent it. */
  readonly link?: number;
}
/** What the bot remembers between starts. */
export interface Store {
  /** Whether the update of this number is still to be dealt with, which counts as a try; one tried too often isn't. */
  readonly begin: (update: number) => Effect.Effect<boolean>;
  readonly done: (update: number) => Effect.Effect<void>;
  /** Telegram sends none of the updates so far again. */
  readonly forgotten: Effect.Effect<void>;
  /**
   * The messages that show a download still to come, newest first, each with its
   * download's id, and those that show it no more, with what is to be done to them (`ends`).
   */
  readonly cards: Effect.Effect<
    ReadonlyArray<Kept & { readonly message: number; readonly ends?: string }>
  >;
  readonly follow: (message: number, card: Kept) => Effect.Effect<void>;
  readonly ends: (message: number, task: string, ends: string) => Effect.Effect<void>;
  readonly leave: (message: number) => Effect.Effect<void>;
  /** What waits for the person that they were told of, by a key of each. */
  readonly needs: Effect.Effect<ReadonlyArray<string>>;
  /** These, in place of those before. */
  readonly needed: (keys: ReadonlyArray<string>) => Effect.Effect<void>;
}
/** A download that ended, or a list nothing of which is to come; either may be gone from Downloads by now. */
export interface News {
  /** The attempt that ended. */
  readonly epoch: number;
  /** The person sent its link here. */
  readonly asked: boolean;
  /** None for one that was added from a file. */
  readonly link?: string;
  readonly id: number;
  readonly task: string;
  readonly what: "done" | "failed" | "list";
  readonly name: string;
}
/** What whoever runs the bot gives it, for as long as it runs. */
export interface Home {
  readonly key: Key;
  readonly dispatcher: Undici.Dispatcher;
  /** One end of a session of the contract's, as `device`. */
  readonly session: Effect.Effect<Duplex, never, Scope.Scope>;
  readonly device: string;
  /** Whom it answers now. */
  readonly person: Effect.Effect<Person | undefined>;
  /** Someone sent this code in a private chat.  `connected`: the bot answers them from now on; `passed`: it is the right one, but has run out. */
  readonly start: (code: string, from: Person) => Effect.Effect<"connected" | "passed" | "no">;
  /** What keeps it from working; undefined: Telegram answers, which says nothing of `stopped`. */
  readonly stands: (
    trouble: "key" | "taken" | "stopped" | "unreachable" | undefined,
  ) => Effect.Effect<void>;
  /** The person wrote, so the bot can write to them, if they had stopped it. */
  readonly heard: Effect.Effect<void>;
  /** What the person wants to hear of, waiting for the first; the same again until `told`. */
  readonly news: Effect.Effect<ReadonlyArray<News>>;
  readonly told: (ids: ReadonlyArray<number>) => Effect.Effect<void>;
  readonly store: Store;
}

const over = (dispatcher: Undici.Dispatcher) =>
  NodeHttpClient.layerUndiciNoDispatcher.pipe(
    Layer.provide(Layer.succeed(NodeHttpClient.Dispatcher, dispatcher)),
  );
const WHOSE = Duration.seconds(40);

// Who wrote or pressed, where it was themselves in their own private chat.
const writer = (m: Message): Person | undefined =>
  m.chat.type === "private" && m.from?.id === m.chat.id && !m.from.is_bot
    ? {
        id: m.from.id,
        name: m.from.first_name,
        ...(m.from.username === undefined ? {} : { username: m.from.username }),
      }
    : undefined;
const presser = (p: Press): number | undefined =>
  p.message?.chat.id === p.from.id && !p.from.is_bot ? p.from.id : undefined;
// A code by its link, `/start <code>`, or typed as Arroxy shows it, in two halves.
const codeIn = (text: string): string | undefined =>
  /^(?:\/start(?:@\w+)?\s+)?([\da-z]{5})[-\s]?([\da-z]{5})$/i.exec(text.trim())?.slice(1).join("");

/** The bot, whose requests go to `address`: Telegram's own, or a test's stand-in. */
export const makeBot = (address = "https://api.telegram.org") => ({
  address,

  whose: (key: Key, dispatcher: Undici.Dispatcher) =>
    Effect.gen(function* () {
      const api = yield* makeApi({ key: Redacted.make(key.open()), at: address });
      return yield* api.self;
    }).pipe(
      Effect.mapError((e): { readonly _tag: "refused" | "unreachable" } => ({
        _tag: e.why._tag === "key" || e.why._tag === "gone" ? "refused" : "unreachable",
      })),
      Effect.timeoutOrElse({
        duration: WHOSE,
        orElse: () => Effect.fail({ _tag: "unreachable" } as const),
      }),
      Effect.provide(over(dispatcher)),
    ),

  run: (home: Home): Effect.Effect<void> =>
    Effect.gen(function* () {
      const { store } = home;
      const end = yield* home.session;
      const session = yield* Effect.orDie(
        rpcOver({
          rpc: NodeSocket.fromDuplex(Effect.succeed(end)),
          close: Effect.sync(() => void end.destroy()),
          closed: Effect.callback<void>((gone) => void end.once("close", () => gone(Effect.void))),
        }),
      );
      const api = yield* Effect.orDie(
        makeApi({ key: Redacted.make(home.key.open()), at: address }),
      );
      const bot = home.key.open().split(":")[0]!;
      const chat = yield* makeChat({ api, session, home, bot });

      const deal = (u: Update) =>
        Effect.gen(function* () {
          const person = yield* home.person;
          const { message, callback_query: press } = u;
          if (message !== undefined) {
            const from = writer(message);
            if (from === undefined) return;
            if (person === undefined) {
              const code = codeIn(message.text ?? "");
              const did = code === undefined ? "no" : yield* home.start(code, from);
              if (did === "connected") yield* chat.welcome;
              // Only who had the code learns that a bot is here.
              else if (did === "passed") yield* chat.passed(from.id);
            } else if (from.id === person.id) {
              yield* home.heard;
              yield* chat.message(message);
            }
          } else if (press !== undefined && person !== undefined && presser(press) === person.id)
            yield* chat.press(press);
        });

      const listen = Effect.gen(function* () {
        let from: number | undefined;
        let tries = 0;
        for (;;) {
          const got = yield* Effect.result(api.updates(from));
          if (got._tag === "Failure") {
            const { why }: { readonly why: Why } = got.failure;
            if (why._tag === "key" || why._tag === "taken") return yield* home.stands(why._tag);
            if (why._tag === "slow_down") {
              yield* Effect.sleep(why.after);
              continue;
            }
            yield* home.stands("unreachable");
            yield* Effect.sleep(pause(++tries));
            continue;
          }
          tries = 0;
          yield* home.stands(undefined);
          // It was asked from there on, so all before it is gone.
          if (from !== undefined) yield* store.forgotten;
          for (const u of got.success) {
            if (yield* store.begin(u.update_id)) yield* deal(u);
            yield* store.done(u.update_id);
            from = u.update_id + 1;
          }
        }
      });
      yield* Effect.raceFirst(listen, chat.keep);
    }).pipe(Effect.scoped, Effect.provide(over(home.dispatcher))),
});

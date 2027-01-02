// The person's Telegram bot, connected: the core asks the stand-in of
// Telegram that runs beside the fixture site (`--telegram-url`), in which the
// `telegram` lever writes as the person.

import { Effect, Stream } from "effect";
import type { Scenario } from "../build.ts";
import { TELEGRAM_HOST } from "../site.ts";

const ref = { _tag: "telegram_bot" };

export const telegramBot: Scenario = {
  about: "a core with nothing added whose Telegram bot is connected and answers Sam",
  shows: { settings: "Telegram bot" },
  daemon: () => ["--telegram-url", `http://${TELEGRAM_HOST}`],
  build: (ctx) =>
    Effect.gen(function* () {
      const key = yield* ctx.pull("telegram", "key");
      yield* ctx.call("edit", { batch: [{ ref, patch: { key } }] });
      const bot = yield* ctx.call("get", { ref });
      yield* ctx.pull("telegram", "says", `/start ${bot["code"]["code"]}`);
      yield* ctx.watch({ of: ref }).pipe(
        Stream.filter((e) => e["_tag"] === "record" && e["record"]["state"] === "connected"),
        Stream.runHead,
      );
      return {
        refs: [],
        next: [{ site: ["telegram", "taken", "on"] }, { site: ["telegram", "stops"] }],
      };
    }),
};

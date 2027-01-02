// The person's own Telegram bot, and the web address the core calls, as their
// records say them (records.ts, `TelegramBotRecord`, `WebhookRecord`).

import { Schema } from "effect";
import { Hour } from "./base.ts";
import { enumOf, struct } from "./codec.ts";

/** How far connecting the bot has come. */
export const TelegramState = enumOf("TelegramState", {
  none: "No bot is connected",
  connecting: "Its key is in, and it waits for the person's Start in Telegram",
  connected: "It answers one person",
});

/** Why a bot with a key gets no messages now.  What is sent to it meanwhile waits at Telegram for a day. */
export const TelegramTrouble = enumOf("TelegramTrouble", {
  key: "Telegram takes its key no more: it was replaced, or the bot was deleted",
  taken: "Another program receives this bot's messages",
  stopped: "The person stopped the bot in Telegram, so it can't write to them",
  unreachable: "Telegram can't be reached, and is tried again by itself",
});

/** Which links the bot asks about before it downloads them. */
export const AsksFirst = enumOf("AsksFirst", {
  lists: "Only a playlist or channel, as to how many of it",
  always: "Every link",
  never: "None",
});

/** What becomes of a download's first message, which says how far it is, once another says that it is done. */
export const ProgressMessage = enumOf("ProgressMessage", {
  delete: "It goes from the chat",
  keep: "It stays, as what was downloaded",
});

/** Which downloads the bot writes about. */
export const WritesAbout = enumOf("WritesAbout", {
  sent: "What was sent to the bot",
  all: "Every download, so Telegram sees the titles of them all",
});

/** When the bot's messages come without a sound, by the clock of the core's computer: from `from` until `to`, over midnight where `to` is the smaller. */
export const QuietHours = struct({ on: Schema.Boolean, from: Hour, to: Hour });

/** What became of the last call to the person's web address. */
export const WebhookOutcome = enumOf("WebhookOutcome", {
  taken: "The address answered that it took it",
  refused: "The address answered with an error, or sent it on elsewhere",
  unreachable: "Nothing answered there",
});

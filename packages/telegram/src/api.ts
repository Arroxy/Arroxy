// The bot's way to Telegram: the few methods of its Bot API the bot uses, each
// answer read by a schema, each refusal by what it means for the bot.  This
// file alone knows the library under it, which its makers mark unstable.
//
// What callers rely on:
// - Requests go the way the `HttpClient` given goes, so on the person's route.
//   It must live as long as the api does, whose every call goes through it.
// - The bot's key is part of each address: no redirect is followed, and no
//   failure holds an address, a message's words or the key.
// - What changes something at Telegram, such as a message sent, is never sent
//   again once it may have arrived.
// - What Telegram sends that the bot doesn't know is left out, never a failure:
//   new sorts of updates come with Telegram's own releases.

import { Duration, Effect, type Redacted, Schema } from "effect";
import type { ChatError } from "effect/chat/ChatError";
import { type CallOptions, make } from "@effect/chat-telegram/TelegramBotApi";
import { picture } from "./picture.ts";
import { cut, untimed } from "./words.ts";

/**
 * Why Telegram didn't do it.
 * `key`: it takes this key no more, or never did.
 * `taken`: something else receives this bot's messages.
 * `stopped`: the person stopped the bot, which can't write to them.
 * `slow_down`: too many requests, `after` which the next may go.
 * `gone`: the message or chat meant isn't there any more.
 * `same`: the message reads so already.
 * `unreachable`: no answer, or Telegram is in trouble; `sent` where the request
 * may have been carried out all the same.
 * `refused`: anything else, which trying again won't change.
 */
export type Why =
  | { readonly _tag: "key" | "taken" | "stopped" | "gone" | "same" | "refused" }
  | { readonly _tag: "slow_down"; readonly after: Duration.Duration }
  | { readonly _tag: "unreachable"; readonly sent: boolean };
export class NotDone extends Schema.TaggedError<NotDone>()("NotDone", { method: Schema.String }) {
  why: Why = { _tag: "refused" };
}

// Telegram's own word is a few seconds; one it left out is this.
const SLOW = Duration.seconds(5);
const whyOf = (e: ChatError): Why => {
  const { reason } = e;
  switch (reason._tag) {
    case "Unauthenticated":
      return { _tag: "key" };
    case "Forbidden":
      // Two of them are about one message, not the chat, as Telegram deletes none older than two days.
      return {
        _tag:
          reason.detail === "cannot_edit"
            ? "gone"
            : reason.detail === "cannot_delete"
              ? "refused"
              : "stopped",
      };
    case "RateLimited":
      return { _tag: "slow_down", after: e.retryAfter ?? SLOW };
    case "NotFound":
      return { _tag: "gone" };
    case "InvalidRequest":
      return {
        _tag:
          reason.detail === "conflict"
            ? "taken"
            : reason.detail === "not_modified"
              ? "same"
              : "refused",
      };
    default:
      return e.retry === "denied"
        ? { _tag: "refused" }
        : { _tag: "unreachable", sent: e.retry === "uncertain" };
  }
};

// A person's and a chat's ids pass 32 bits, and stay within what a number holds.
const Id = Schema.Int;
const Person = Schema.Struct({
  id: Id,
  is_bot: Schema.Boolean,
  first_name: Schema.String,
  username: Schema.optionalKey(Schema.String),
});
const Chat = Schema.Struct({ id: Id, type: Schema.String });
/** A part of a text that means something, its place counted as JavaScript counts a string's. */
const Entity = Schema.Struct({
  type: Schema.String,
  offset: Schema.Int,
  length: Schema.Int,
  url: Schema.optionalKey(Schema.String),
});
const Message = Schema.Struct({
  message_id: Id,
  from: Schema.optionalKey(Person),
  chat: Chat,
  text: Schema.optionalKey(Schema.String),
  entities: Schema.optionalKey(Schema.Array(Entity)),
  // A picture's or a video's words, as where a post is shared with its link.
  caption: Schema.optionalKey(Schema.String),
  caption_entities: Schema.optionalKey(Schema.Array(Entity)),
  // One of several pictures sent together, each a message of its own.
  media_group_id: Schema.optionalKey(Schema.String),
});
const Press = Schema.Struct({
  id: Schema.String,
  from: Person,
  // Only the message's id and chat are there once it is old.
  message: Schema.optionalKey(Schema.Struct({ message_id: Id, chat: Chat })),
  data: Schema.optionalKey(Schema.String),
});
const Update = Schema.Struct({
  update_id: Id,
  message: Schema.optionalKey(Message),
  callback_query: Schema.optionalKey(Press),
});
export type Update = typeof Update.Type;
export type Message = typeof Message.Type;
export type Press = typeof Press.Type;
/** The bot itself: its `username` opens it as `t.me/<username>`. */
const Self = Schema.Struct({ id: Id, username: Schema.String, first_name: Schema.String });
export type Self = typeof Self.Type;

const Numbered = Schema.Struct({ update_id: Id });

/** What a message says: plain words, and which of them are bold, so a site's words never become markup. */
export interface Said {
  readonly text: string;
  readonly bold?: ReadonlyArray<{ readonly offset: number; readonly length: number }>;
  /** Rows of buttons; each gives `data`, at most 64 bytes, back as it is pressed. */
  readonly buttons?: ReadonlyArray<
    ReadonlyArray<{ readonly label: string; readonly data: string }>
  >;
  /**
   * Rows of words under the person's own field, each sent as their message as it
   * is pressed, which stay until a message brings others.  Only for a message
   * sent, and one with no `buttons`.
   */
  readonly menu?: ReadonlyArray<ReadonlyArray<string>>;
}
// The longest message and line over the chat that Telegram takes.
const LONGEST = 4096;
const LONGEST_LINE = 200;
const entitiesOf = ({ bold, times }: ReturnType<typeof untimed>) =>
  [
    ...bold.map((b) => ({ type: "bold", ...b })),
    ...times.map(({ unix, format, ...at }) => ({
      type: "date_time",
      ...at,
      unix_time: unix,
      date_time_format: format,
    })),
  ].filter((e) => e.offset + e.length < LONGEST);
const bodyOf = (said: Said, { text, ...parts } = untimed(said)) => ({
  text: cut(text, LONGEST),
  entities: entitiesOf({ text, ...parts }),
  // Telegram would fetch the link to show what is behind it.
  link_preview_options: { is_disabled: true },
  reply_markup:
    said.menu === undefined
      ? {
          inline_keyboard: (said.buttons ?? []).map((row) =>
            row.map((b) => ({ text: cut(b.label, LONGEST_LINE), callback_data: b.data })),
          ),
        }
      : {
          keyboard: said.menu.map((row) => row.map((text) => ({ text }))),
          resize_keyboard: true,
        },
});

/** How long Telegram holds a request for messages open while there is none. */
export const POLL = Duration.seconds(30);

export type Api = Effect.Success<ReturnType<typeof makeApi>>;
/** `at`: another server than Telegram's, such as a test's. */
export const makeApi = (options: {
  readonly key: Redacted.Redacted<string>;
  readonly at?: string;
}) =>
  Effect.gen(function* () {
    const done = (method: string) => (e: ChatError) => {
      const failed = new NotDone({ method });
      failed.why = whyOf(e);
      return failed;
    };
    const client = yield* make({
      token: options.key,
      ...(options.at === undefined ? {} : { apiUrl: options.at }),
    }).pipe(Effect.mapError(done("key")));
    const call = (
      method: string,
      params: Readonly<Record<string, unknown>>,
      how: {
        readonly write?: true;
        readonly retry?: false;
        readonly files?: CallOptions["files"];
      } = {},
    ) => client.call(method, params, how).pipe(Effect.mapError(done(method)));
    const read = <S extends Schema.Top & { readonly DecodingServices: never }>(
      method: string,
      schema: S,
      answer: Schema.Json,
    ) => Effect.mapError(Schema.decodeUnknownEffect(schema)(answer), () => new NotDone({ method }));
    return {
      self: Effect.flatMap(call("getMe", {}), (a) => read("getMe", Self, a)),
      /**
       * What came since `from`, waiting up to `POLL` for the first.  Asking from
       * a number tells Telegram that all before it is dealt with, and it forgets
       * that.  One the bot can't read comes with its number alone.
       */
      updates: (from: number | undefined, wait: Duration.Duration = POLL) =>
        Effect.gen(function* () {
          const answer = yield* call(
            "getUpdates",
            {
              ...(from === undefined ? {} : { offset: from }),
              timeout: Math.floor(Duration.toSeconds(wait)),
              allowed_updates: ["message", "callback_query"],
            },
            { retry: false },
          );
          const each = yield* read("getUpdates", Schema.Array(Schema.Json), answer);
          return yield* Effect.forEach(each, (u) =>
            read("getUpdates", Update, u).pipe(
              Effect.catch(() => read("getUpdates", Numbered, u)),
              Effect.map((known): Update => known),
            ),
          );
        }),
      /** Sends a message, and gives its id.  `quiet`: it comes without a sound. */
      send: (
        chat: number,
        said: Said,
        how: { readonly quiet?: boolean; readonly to?: number } = {},
      ) =>
        Effect.flatMap(
          call(
            "sendMessage",
            {
              chat_id: chat,
              ...bodyOf(said),
              ...(how.quiet === true ? { disable_notification: true } : {}),
              ...(how.to === undefined
                ? {}
                : {
                    reply_parameters: { message_id: how.to, allow_sending_without_reply: true },
                  }),
            },
            { write: true },
          ),
          (a) =>
            Effect.map(
              read("sendMessage", Schema.Struct({ message_id: Id }), a),
              (m) => m.message_id,
            ),
        ),
      /** Puts `said` in a message's place, its buttons too; one that reads so already stays. */
      edit: (chat: number, message: number, said: Said) =>
        call(
          "editMessageText",
          { chat_id: chat, message_id: message, ...bodyOf(said) },
          { write: true },
        ).pipe(
          Effect.asVoid,
          Effect.catchIf(
            (e) => e.why._tag === "same",
            () => Effect.void,
          ),
        ),
      /** Takes a message of the bot's out of the chat, which Telegram refuses two days after it was sent. */
      remove: (chat: number, message: number) =>
        Effect.asVoid(
          call("deleteMessage", { chat_id: chat, message_id: message }, { write: true }),
        ),
      /** Ends the wait a pressed button shows, with a line over the chat where there is one. */
      heard: (press: string, line?: string) =>
        Effect.asVoid(
          call(
            "answerCallbackQuery",
            {
              callback_query_id: press,
              ...(line === undefined
                ? {}
                : { text: cut(untimed({ text: line }).text, LONGEST_LINE) }),
            },
            { write: true, retry: false },
          ),
        ),
      /** Gives bot `id`, this one, Arroxy's picture where it has none. */
      pictured: (id: number) =>
        Effect.gen(function* () {
          const had = yield* call("getUserProfilePhotos", { user_id: id, limit: 1 });
          const { total_count } = yield* read(
            "getUserProfilePhotos",
            Schema.Struct({ total_count: Schema.Int }),
            had,
          );
          if (total_count > 0) return;
          const file = { name: "arroxy.jpg", contentType: "image/jpeg", content: picture() };
          yield* call(
            "setMyProfilePhoto",
            { photo: { type: "static", photo: "attach://picture" } },
            { write: true, files: [{ field: "picture", file }] },
          );
        }),
    };
  });

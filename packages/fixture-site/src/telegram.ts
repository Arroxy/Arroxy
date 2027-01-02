// A stand-in of Telegram for one bot: the few methods of its Bot API that
// Arroxy's bot calls, and the people who write to it.  Hand-written, modeled on
// core.telegram.org/bots/api (10.5) and on the words Telegram is known to
// refuse with; nothing of it is captured.
//
// It is as strict as Telegram where a mistake of the bot's would show only
// there: a button's 64 bytes, a message's 4096 characters, a place outside the
// text, an edit that changes nothing, and two programs asking for one bot's
// messages.  It holds updates until the bot says they are dealt with, so a bot
// that stops in the middle is given them again.

import * as http from "node:http";
import type { AddressInfo } from "node:net";

export interface Who {
  readonly id: number;
  readonly first_name: string;
  readonly username?: string;
}
export interface Shown {
  readonly id: number;
  readonly text: string;
  /** The words in bold, in order. */
  readonly bold: ReadonlyArray<string>;
  readonly buttons: ReadonlyArray<ReadonlyArray<string>>;
  /** It came without a sound. */
  readonly quiet: boolean;
  /** The message it answers. */
  readonly to?: number;
  readonly edits: number;
}
type Json = { readonly [k: string]: any };
interface Kept {
  readonly id: number;
  body: Json;
  readonly quiet: boolean;
  edits: number;
}
class Refused extends Error {
  readonly code: number;
  readonly more: Json;
  constructor(code: number, says: string, more: Json = {}) {
    super(says);
    this.code = code;
    this.more = more;
  }
}
const bad = (says: string) => new Refused(400, `Bad Request: ${says}`);

const checked = (b: Json): Json => {
  const text: unknown = b["text"];
  if (typeof text !== "string" || text.trim() === "") throw bad("message text is empty");
  if (text.length > 4096) throw bad("message is too long");
  if (!text.isWellFormed()) throw bad("strings must be encoded in UTF-8");
  for (const e of b["entities"] ?? [])
    if (e.offset < 0 || e.length < 1 || e.offset + e.length > text.length)
      throw bad(`entity at ${e.offset} is outside the text`);
    else if (
      e.type === "date_time" &&
      !(Number.isInteger(e.unix_time) && /^(?:r|w?[dD]?[tT]?)$/.test(e.date_time_format))
    )
      throw bad("a time that is none");
  for (const button of (b["reply_markup"]?.inline_keyboard ?? []).flat()) {
    if (typeof button.text !== "string" || button.text === "")
      throw bad("a button has no words on it");
    const bytes = Buffer.byteLength(button.callback_data ?? "");
    if (bytes < 1 || bytes > 64) throw bad("BUTTON_DATA_INVALID");
  }
  for (const button of (b["reply_markup"]?.keyboard ?? []).flat())
    if (typeof button.text !== "string" || button.text === "")
      throw bad("a button has no words on it");
  return b;
};
const looks = (b: Json) =>
  JSON.stringify([b["text"], b["entities"] ?? [], b["reply_markup"]?.inline_keyboard ?? []]);
const shown = (k: Kept): Shown => ({
  id: k.id,
  text: k.body["text"],
  bold: (k.body["entities"] ?? [])
    .filter((e: Json) => e["type"] === "bold")
    .map((e: Json) => k.body["text"].slice(e["offset"], e["offset"] + e["length"])),
  buttons: (k.body["reply_markup"]?.inline_keyboard ?? []).map((row: ReadonlyArray<Json>) =>
    row.map((b) => b["text"]),
  ),
  quiet: k.quiet,
  ...(k.body["reply_parameters"] === undefined
    ? {}
    : { to: k.body["reply_parameters"].message_id }),
  edits: k.edits,
});

// A call's parameters: JSON, or a form where files come with it, each file as its bytes.
const bodyOf = async (bytes: Buffer<ArrayBuffer>, type: string): Promise<Json> => {
  if (!type.startsWith("multipart/form-data"))
    return bytes.length === 0 ? {} : JSON.parse(bytes.toString());
  const form = await new Response(bytes, { headers: { "content-type": type } }).formData();
  const all = [...form.entries()].map(async ([k, v]) => [
    k,
    typeof v === "string" ? v : new Uint8Array(await v.arrayBuffer()),
  ]);
  return Object.fromEntries(await Promise.all(all)) as Json;
};

/** Listens on loopback until `close`; the bot is pointed at `at` with `key()`. */
export const startTelegram = async (bot: { readonly id: number; readonly username: string }) => {
  let keys = 1;
  const key = () => `${bot.id}:stand-in-key-${keys}`;
  let updates: Array<Json & { readonly update_id: number }> = [];
  let nextUpdate = 1000;
  let nextMessage = 1;
  // The one request for messages held open, and how it ends.
  let held: { readonly give: () => void; readonly end: (e: Refused) => void } | undefined;
  let trouble: "none" | "down" | "webhook" = "none";
  let slow: number | undefined;
  const chats = new Map<number, Map<number, Kept>>();
  const stopped = new Set<number>();
  const old = new Set<number>();
  const presses = new Map<string, (line: string | undefined) => void>();
  const asked: Array<{ readonly method: string; readonly body: Json }> = [];
  let pictures: ReadonlyArray<Uint8Array> = [];
  let waiting: Array<() => void> = [];
  const changed = () => {
    const all = waiting;
    waiting = [];
    for (const look of all) look();
  };

  const arrive = (update: Json) => {
    updates.push({ update_id: nextUpdate++, ...update });
    held?.give();
  };
  const reachable = (chat: number) => {
    const of = chats.get(chat);
    if (of === undefined)
      throw new Refused(403, "Forbidden: bot can't initiate conversation with a user");
    if (stopped.has(chat)) throw new Refused(403, "Forbidden: bot was blocked by the user");
    return of;
  };
  const limited = () => {
    if (slow === undefined) return;
    const after = slow;
    slow = undefined;
    throw new Refused(429, `Too Many Requests: retry after ${after}`, {
      parameters: { retry_after: after },
    });
  };

  const methods: { readonly [m: string]: (b: Json, gone: AbortSignal) => unknown } = {
    getMe: () => ({ id: bot.id, is_bot: true, first_name: "Arroxy", username: bot.username }),
    getUpdates: (b, gone) => {
      if (trouble === "webhook")
        throw new Refused(
          409,
          "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first",
        );
      held?.end(
        new Refused(
          409,
          "Conflict: terminated by other getUpdates request; make sure that only one bot instance is running",
        ),
      );
      const from: number = b["offset"] ?? 0;
      updates = updates.filter((u) => u.update_id >= from);
      if (updates.length > 0 || !(b["timeout"] > 0)) return updates.slice(0, 100);
      return new Promise((resolve, reject) => {
        const over = (f: () => void) => () => {
          clearTimeout(timer);
          if (held === mine) held = undefined;
          f();
        };
        const give = over(() => resolve(updates.slice(0, 100)));
        const timer = setTimeout(give, b["timeout"] * 1000);
        const mine = { give, end: (e: Refused) => over(() => reject(e))() };
        held = mine;
        gone.addEventListener("abort", give);
      });
    },
    sendMessage: (b) => {
      const chat = reachable(b["chat_id"]);
      limited();
      const body = checked(b);
      const id = nextMessage++;
      chat.set(id, { id, body, quiet: b["disable_notification"] === true, edits: 0 });
      return { message_id: id };
    },
    editMessageText: (b) => {
      const was = reachable(b["chat_id"]).get(b["message_id"]);
      if (was === undefined) throw bad("message to edit not found");
      limited();
      const body = checked(b);
      if (b["reply_markup"]?.keyboard !== undefined) throw bad("inline keyboard expected");
      if (looks(body) === looks(was.body))
        throw bad(
          "message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message",
        );
      // What it answers stays as it was sent.
      const to = was.body["reply_parameters"];
      was.body = { ...body, ...(to === undefined ? {} : { reply_parameters: to }) };
      was.edits++;
      return { message_id: was.id };
    },
    deleteMessage: (b) => {
      const chat = reachable(b["chat_id"]);
      if (old.has(b["message_id"])) throw bad("message can't be deleted for everyone");
      if (!chat.delete(b["message_id"])) throw bad("message to delete not found");
      return true;
    },
    answerCallbackQuery: (b) => {
      const answer = presses.get(b["callback_query_id"]);
      if (answer === undefined)
        throw bad("query is too old and response timeout expired or query ID is invalid");
      presses.delete(b["callback_query_id"]);
      answer(b["text"]);
      return true;
    },
    getUserProfilePhotos: (b) => {
      if (b["user_id"] !== bot.id) throw bad("user not found");
      return { total_count: pictures.length, photos: [] };
    },
    setMyProfilePhoto: (b) => {
      const { type, photo } = JSON.parse(b["photo"]) as Json;
      const sent: unknown = b[String(photo).replace(/^attach:\/\//, "")];
      if (type !== "static" || !(sent instanceof Uint8Array)) throw bad("PHOTO_INVALID");
      if (sent[0] !== 0xff || sent[1] !== 0xd8) throw bad("PHOTO_INVALID_DIMENSIONS");
      pictures = [sent, ...pictures];
      return true;
    },
  };

  const server = http.createServer((q, a) => {
    const gone = new AbortController();
    a.on("close", () => gone.abort());
    const answer = (status: number, body: Json) => {
      if (a.destroyed) return;
      a.writeHead(status, { "content-type": "application/json" });
      a.end(JSON.stringify(body));
      changed();
    };
    const parts: Array<Buffer> = [];
    q.on("data", (d: Buffer) => parts.push(d));
    q.on("end", () => {
      void (async () => {
        const [, of, method = ""] = (q.url ?? "").split("/");
        if (trouble === "down") throw new Refused(502, "Bad Gateway");
        if (of !== `bot${key()}`) throw new Refused(401, "Unauthorized");
        const does = methods[method];
        if (does === undefined) throw new Refused(404, "Not Found");
        const body = await bodyOf(Buffer.concat(parts), q.headers["content-type"] ?? "");
        asked.push({ method, body });
        return await does(body, gone.signal);
      })().then(
        (result) => answer(200, { ok: true, result }),
        (e: unknown) =>
          e instanceof Refused
            ? answer(e.code, { ok: false, error_code: e.code, description: e.message, ...e.more })
            : answer(500, { ok: false, error_code: 500, description: String(e) }),
      );
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));

  /** Someone with Telegram; their private chat with the bot has their own id. */
  const person = (who: Who) => {
    const from = { is_bot: false, ...who };
    const messages = (): ReadonlyArray<Shown> =>
      [...(chats.get(who.id)?.values() ?? [])].map(shown);
    return {
      /** Writes to the bot, in their own chat or in the group `group` names; gives the message's id. */
      says: (text: string, more: { readonly group?: number; readonly message?: Json } = {}) => {
        if (more.group === undefined) {
          stopped.delete(who.id);
          if (!chats.has(who.id)) chats.set(who.id, new Map());
        } else if (!chats.has(more.group)) chats.set(more.group, new Map());
        const message_id = nextMessage++;
        const chat =
          more.group === undefined
            ? { id: who.id, type: "private" }
            : { id: more.group, type: "group" };
        arrive({ message: { message_id, from, chat, date: 0, text, ...more.message } });
        return message_id;
      },
      /**
       * Presses the button `label` begins with, in the newest message that has
       * one or in message `of`; `data` in place of the button's own is what a
       * changed app could send.  Gives the line the bot answers with.
       */
      presses: (
        label: string,
        how: { readonly of?: number; readonly data?: string } = {},
      ): Promise<string | undefined> => {
        const on = [...(chats.get(who.id)?.values() ?? [])]
          .filter((m) => how.of === undefined || m.id === how.of)
          .reverse()
          .flatMap((m) =>
            (m.body["reply_markup"]?.inline_keyboard ?? [])
              .flat()
              .filter((b: Json) => b["text"].startsWith(label))
              .map((b: Json) => ({ m, data: b["callback_data"] as string })),
          )[0];
        if (on === undefined)
          throw new Error(`no button "${label}" in ${JSON.stringify(messages())}`);
        const id = `press-${nextUpdate}`;
        return new Promise((answered) => {
          presses.set(id, answered);
          arrive({
            callback_query: {
              id,
              from,
              chat_instance: "1",
              message: { message_id: on.m.id, chat: { id: who.id, type: "private" }, date: 0 },
              data: how.data ?? on.data,
            },
          });
        });
      },
      /** The words under their field, as the newest message that has some gave them. */
      menu: (): ReadonlyArray<string> =>
        [...(chats.get(who.id)?.values() ?? [])]
          .flatMap((m) => m.body["reply_markup"]?.keyboard ?? [])
          .slice(-2)
          .flat()
          .map((b: Json) => b["text"]),
      /** What the bot wrote to them, oldest first, as it reads now. */
      messages,
      /** Waits for a message of the bot's that reads so, and gives the newest. */
      sees: (so: (m: Shown) => boolean): Promise<Shown> =>
        new Promise((found) => {
          const look = () => {
            const m = messages().findLast(so);
            if (m === undefined) waiting.push(look);
            else found(m);
          };
          look();
        }),
      /** Stops the bot, until they write to it again. */
      stops: () => void stopped.add(who.id),
    };
  };

  return {
    at: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    key,
    person,
    /** Each call the bot made, in order. */
    asked,
    /** The bot's pictures, the newest first. */
    pictures: () => pictures,
    /** Its owner gives it one of their own. */
    pictured: (own: Uint8Array) => void (pictures = [own, ...pictures]),
    /** Updates the bot hasn't said it dealt with. */
    left: () => updates.length,
    /** BotFather makes another key, and the one before works no more. */
    newKey: () => {
      keys++;
      held?.end(new Refused(401, "Unauthorized"));
      return key();
    },
    /** Another program asks for the bot's messages, once. */
    takenOver: () =>
      held?.end(
        new Refused(
          409,
          "Conflict: terminated by other getUpdates request; make sure that only one bot instance is running",
        ),
      ),
    /** `webhook`: another program set an address on the bot; `down`: Telegram itself is in trouble. */
    trouble: (is: "none" | "down" | "webhook") => {
      trouble = is;
      if (is !== "none") held?.give();
    },
    /** Message `id` was sent more than two days ago, so Telegram deletes it no more. */
    ages: (id: number) => void old.add(id),
    /** The next message or edit is turned away, to come again after `seconds`. */
    slowDown: (seconds: number) => void (slow = seconds),
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
};
export type Telegram = Awaited<ReturnType<typeof startTelegram>>;
export type Person = ReturnType<Telegram["person"]>;

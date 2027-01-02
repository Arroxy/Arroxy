// The person's own Telegram bot, as the core keeps it: its key, whom it
// answers, how they want it to work, and whether it runs (ARCHITECTURE.md, The
// Telegram bot).  What it says and does in the chat is a client of its own,
// which the core starts through `Bot` and never imports.
//
// What callers rely on:
// - One person is answered: whoever sent, in a private chat, the code the core
//   made on its own computer.  The code works once, for `CODE_LIVES`, and is
//   kept nowhere but in memory.
// - The key lies in a file only the person can read, goes to the bot's address
//   alone, and is in no record, log, report or error.
// - A bot that another program uses, or whose key Telegram takes no more, stays
//   still until the person acts.

import { randomInt, timingSafeEqual } from "node:crypto";
import * as path from "node:path";
import type { Duplex } from "node:stream";
import type Undici from "@effect/platform-node/Undici";
import { Clock, Duration, Effect, Fiber, Scope, Semaphore } from "effect";
import type { SqlError as Sql } from "effect/sql";
import { makeKeys, type Secret, secretOf } from "@arroxy/os/keys";
import type { HostNotice } from "./host.ts";
import type { News, NewsDesk } from "./news.ts";
import { type Did, noRecords, type Offered, type OwnedRecords } from "./owned.ts";
import type { PartDeps } from "./parts.ts";
import { dispatcherFor } from "./routes.ts";
import { type Micros, now, rfc3339 } from "./time.ts";

type SqlError = Sql.SqlError;
type Obj = { readonly [k: string]: unknown };

/** What keeps the bot from working (the contract's `TelegramTrouble`). */
export type BotTrouble = "key" | "taken" | "stopped" | "unreachable";
/** Someone at Telegram.  Their number is their private chat's too. */
export interface BotPerson {
  readonly id: number;
  readonly name: string;
  readonly username?: string;
}

/** A message in the chat and the download it shows. */
export interface BotCard {
  readonly message: number;
  readonly task: string;
  /** The person sent its link to the bot; the others the bot told them of. */
  readonly asked: boolean;
  /** Their own message that sent it. */
  readonly link?: number;
  /** What is still to be done to the message, which shows the download no more. */
  readonly ends?: string;
}

/** What the bot remembers between starts, all of it gone with the bot. */
export interface BotStore {
  /**
   * Whether the update of this number is still to be dealt with, which counts
   * as a try.  One that broke the bot `TRIES` times is given up, so it can't
   * keep it from the rest.
   */
  readonly begin: (update: number) => Effect.Effect<boolean>;
  readonly done: (update: number) => Effect.Effect<void>;
  /** Telegram forgot every update sent so far, and sends none of them again. */
  readonly forgotten: Effect.Effect<void>;
  /** The messages that show a download still to come, or `ends` of which is to be done, newest first, each with its download's id. */
  readonly cards: Effect.Effect<ReadonlyArray<BotCard>>;
  /** Message `message` shows `task` from now on.  Past `CARDS` the oldest is let go. */
  readonly follow: (message: number, card: Omit<BotCard, "message">) => Effect.Effect<void>;
  /** Message `message` shows `task` no more, and `ends` is still to be done to it, until `leave`. */
  readonly ends: (message: number, task: string, ends: string) => Effect.Effect<void>;
  /** Message `message` stays as it is from now on. */
  readonly leave: (message: number) => Effect.Effect<void>;
  /** What waits for the person that they were told of, by a key of each. */
  readonly needs: Effect.Effect<ReadonlyArray<string>>;
  /** These, in place of those before. */
  readonly needed: (keys: ReadonlyArray<string>) => Effect.Effect<void>;
}

/** What the core gives the bot for as long as it runs. */
export interface BotHome {
  readonly key: Secret;
  /** The way of its requests, the person's route. */
  readonly dispatcher: Undici.Dispatcher;
  /** One end of a session of the contract's, as the bot's device, until the scope ends. */
  readonly session: Effect.Effect<Duplex, never, Scope.Scope>;
  readonly device: string;
  /** Whom it answers now.  Whatever anyone else sends gets no answer and is kept nowhere. */
  readonly person: Effect.Effect<BotPerson | undefined>;
  /** Someone sent this code in a private chat.  `connected`: the bot answers them from now on; `passed`: it is the right one, but has run out. */
  readonly start: (code: string, from: BotPerson) => Effect.Effect<"connected" | "passed" | "no">;
  /** What keeps it from working; undefined: Telegram answers, which says nothing of `stopped`. */
  readonly stands: (trouble: BotTrouble | undefined) => Effect.Effect<void>;
  /** The person wrote, so the bot can write to them, if they had stopped it. */
  readonly heard: Effect.Effect<void>;
  /** The downloads that ended and that the person wants to hear of, waiting for the first; the same again until `told`. */
  readonly news: Effect.Effect<ReadonlyArray<News>>;
  readonly told: (ids: ReadonlyArray<number>) => Effect.Effect<void>;
  readonly store: BotStore;
}

/** The bot itself, which whoever starts the core brings along (main.ts). */
export interface Bot {
  /** Where its requests go, and so what its key is kept for. */
  readonly address: string;
  /** Asks Telegram whose key this is. */
  readonly whose: (
    key: Secret,
    dispatcher: Undici.Dispatcher,
  ) => Effect.Effect<
    { readonly id: number; readonly username: string },
    { readonly _tag: "refused" | "unreachable" }
  >;
  /** Runs it; ends only once it stands `key` or `taken`. */
  readonly run: (home: BotHome) => Effect.Effect<void>;
}

export interface Telegram {
  readonly records: OwnedRecords;
  /** Starts the bot, if there is one, once the core can open a session for its device. */
  readonly begin: (
    session: (device: string) => Effect.Effect<Duplex, never, Scope.Scope>,
  ) => Effect.Effect<void>;
  /** Ends it, before the core ends what its session may ask for. */
  readonly end: Effect.Effect<void>;
  /** The person's route changed, so it goes by the new one. */
  readonly routeChanged: Effect.Effect<void>;
  /** What keeps the bot of a person it answers still until they act, for the queue's record, until they dismiss it. */
  readonly notice: Effect.Effect<HostNotice | undefined, SqlError>;
  /** Dismisses the notice where `ids` names it: whether it did. */
  readonly dismiss: (
    ids: ReadonlyArray<string>,
    dryRun: boolean,
  ) => Effect.Effect<boolean, SqlError>;
  /** What Reset Arroxy's sign-ins part would take: the bot, by its number, if there is one. */
  readonly held: Effect.Effect<ReadonlyArray<string>, SqlError>;
  /** Takes it: the bot, its key, its device and how it was set. */
  readonly forget: Effect.Effect<void, SqlError>;
}

const KEY = "";
const keyOf = () => KEY;
const refOf = () => ({ _tag: "telegram_bot" });
/** Where the area is off, or nobody brought a bot. */
export const noTelegram: Telegram = {
  records: noRecords(keyOf, refOf),
  begin: () => Effect.void,
  end: Effect.void,
  routeChanged: Effect.void,
  notice: Effect.succeed(undefined),
  dismiss: () => Effect.succeed(false),
  held: Effect.succeed([]),
  forget: Effect.void,
};

export const CODE_LIVES = Duration.minutes(10);
/** How many messages are kept as their downloads are: failed ones stay until they are removed. */
const CARDS = 200;
const TRIES = 3;
// Ten of 32 letters and digits, none easily taken for another: it may be typed.
const LETTERS = "0123456789abcdefghjkmnpqrstvwxyz";
const newCode = () => Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
// As long as the real one in every case, so its time tells nothing.
const sameCode = (real: string, given: string): boolean => {
  const as = (s: string) => Buffer.from(s.toLowerCase().padEnd(64).slice(0, 64));
  return timingSafeEqual(as(real), as(given));
};

/** What lasts until the person acts. */
type LastingTrouble = Exclude<BotTrouble, "unreachable">;
const noticeOf = {
  key: "telegram_key_gone",
  taken: "telegram_bot_taken",
  stopped: "telegram_bot_stopped",
} as const satisfies { readonly [T in LastingTrouble]: HostNotice["code"] };

interface Row {
  readonly bot: number | null;
  readonly username: string | null;
  readonly device: string | null;
  readonly person: number | null;
  readonly person_name: string | null;
  readonly person_username: string | null;
  readonly trouble: LastingTrouble | null;
  readonly trouble_at: Micros | null;
  readonly trouble_seen: number;
  readonly asks_first: string | null;
  readonly about: string | null;
  readonly progress: string | null;
  readonly night: string | null;
}
// How it works as shipped, until the person says otherwise.
const shipped = {
  asksFirst: "lists",
  about: "sent",
  progress: "delete",
  night: { on: false, from: 22, to: 8 },
} as const;
const settable = ["asksFirst", "about", "progress", "night"] as const;
const acts = ["key", "newCode", "tryNow", "disconnect"] as const;
const settingsOf = (row: Row) => ({
  asksFirst: row.asks_first ?? shipped.asksFirst,
  about: row.about ?? shipped.about,
  progress: row.progress ?? shipped.progress,
  night: row.night === null ? shipped.night : (JSON.parse(row.night) as unknown),
});

const skipped = (code: (Did & { _tag: "skipped" })["code"], params: Obj = {}): Did => ({
  _tag: "skipped",
  code,
  params,
});

/** What of `PartDeps` it stands on. */
export type TelegramDeps = Pick<PartDeps, "sql" | "hub" | "dataFolder"> & {
  readonly news: Pick<NewsDesk, "reader">;
  readonly settings: Pick<PartDeps["settings"], "routeTo" | "botDevice">;
};

/** Lives as long as the scope. */
export const makeTelegram = (
  core: TelegramDeps,
  bot: Bot,
): Effect.Effect<Telegram, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { sql, settings } = core;
    const scope = yield* Effect.scope;
    const keys = makeKeys(path.join(core.dataFolder, "telegram-key"));
    const key = Effect.promise(() => keys.get("bot", bot.address));
    const row = Effect.map(sql<Row>`SELECT * FROM telegram_bot`, (rows) => rows[0]!);
    // The queue's record has the notice of what keeps it still.
    const tell = Effect.andThen(
      core.hub.publish({ type: "telegram_bot", key: KEY }),
      core.hub.publish({ type: "queue", key: "" }),
    );
    const setTrouble = (trouble: LastingTrouble | null) =>
      Effect.flatMap(
        now,
        (at) => sql`UPDATE telegram_bot SET trouble = ${trouble},
          trouble_at = ${trouble === null ? null : at}, trouble_seen = 0`,
      );
    // One at a time of what changes the bot, its person or whether it runs.
    const turn = (yield* Semaphore.make(1)).withPermits(1);

    let code: { readonly code: string; readonly until: Micros } | undefined;
    let unreachable = false;
    let openSession: Parameters<Telegram["begin"]>[0] | undefined;
    let running: Fiber.Fiber<unknown, unknown> | undefined;

    const way = Effect.acquireRelease(
      Effect.map(Effect.orDie(settings.routeTo(bot.address)), (route) =>
        // Some lines to Telegram are slow, and nobody watches the bot connect.
        dispatcherFor(route, { connect: { timeout: 20_000 } }),
      ),
      (d) => Effect.promise(() => d.destroy().catch(() => {})),
    );

    const news = core.news.reader(
      "telegram",
      Effect.map(row, (r) =>
        r.person === null ? undefined : (r.about ?? shipped.about) === "all" ? "all" : "asked",
      ),
      {
        // Sent to the bot, though it was added elsewhere before.
        asked: Effect.map(
          sql<{ readonly task: string }>`SELECT task FROM telegram_cards WHERE asked = 1`,
          (rows) => {
            const shown = new Set(rows.map((r) => r.task));
            return ({ task, client }) => client === "telegram" || shown.has(task);
          },
        ),
      },
    );

    // ---- What the bot is given.

    const stands = (trouble: BotTrouble | undefined) =>
      Effect.gen(function* () {
        const was = (yield* row).trouble;
        const wasUnreachable = unreachable;
        unreachable = trouble === "unreachable";
        // Out of reach, or within it again, says nothing of a bot the person stopped.
        const is =
          trouble === undefined || trouble === "unreachable"
            ? was === "stopped"
              ? was
              : null
            : trouble;
        if (is !== was) yield* setTrouble(is);
        if (is !== was || unreachable !== wasUnreachable) yield* tell;
      }).pipe(Effect.orDie);
    const heard = Effect.gen(function* () {
      if ((yield* row).trouble !== "stopped") return;
      yield* setTrouble(null);
      yield* tell;
    }).pipe(Effect.orDie);
    const personOf = (r: Row): BotPerson | undefined =>
      r.person === null
        ? undefined
        : {
            id: r.person,
            name: r.person_name!,
            ...(r.person_username === null ? {} : { username: r.person_username }),
          };
    const start = (given: string, from: BotPerson) =>
      turn(
        Effect.gen(function* () {
          const real = code;
          if (real === undefined || !sameCode(real.code, given)) return "no" as const;
          if ((yield* now) >= real.until) return "passed" as const;
          code = undefined;
          yield* sql`UPDATE telegram_bot SET person = ${from.id}, person_name = ${from.name},
            person_username = ${from.username ?? null} WHERE bot IS NOT NULL`;
          yield* tell;
          return "connected" as const;
        }),
      ).pipe(Effect.orDie);
    const store: BotStore = {
      begin: (id) =>
        Effect.map(
          sql`INSERT INTO telegram_updates (id, tries) VALUES (${id}, 1)
              ON CONFLICT (id) DO UPDATE SET tries = tries + 1
              WHERE done = 0 AND tries < ${TRIES} RETURNING id`,
          (rows) => rows.length > 0,
        ).pipe(Effect.orDie),
      done: (id) =>
        Effect.asVoid(sql`UPDATE telegram_updates SET done = 1 WHERE id = ${id}`).pipe(
          Effect.orDie,
        ),
      forgotten: Effect.asVoid(sql`DELETE FROM telegram_updates`).pipe(Effect.orDie),
      cards: Effect.orDie(
        sql<{
          readonly message: number;
          readonly task: string;
          readonly asked: 0 | 1;
          readonly link: number | null;
          readonly ends: string | null;
        }>`SELECT message, task, asked, link, ends FROM telegram_cards ORDER BY message DESC`,
      ).pipe(
        Effect.map((rows) =>
          rows.map(({ link, ends, ...r }): BotCard => ({
            ...r,
            asked: r.asked === 1,
            ...(link === null ? {} : { link }),
            ...(ends === null ? {} : { ends }),
          })),
        ),
      ),
      follow: (message, { task, asked, link }) =>
        sql
          .withTransaction(
            Effect.andThen(
              sql`INSERT INTO telegram_cards (message, task, asked, link)
                  VALUES (${message}, ${task}, ${asked ? 1 : 0}, ${link ?? null})
                  ON CONFLICT (message) DO UPDATE SET
                    task = excluded.task, asked = excluded.asked, link = excluded.link,
                    ends = NULL`,
              sql`DELETE FROM telegram_cards WHERE message NOT IN
                  (SELECT message FROM telegram_cards ORDER BY message DESC LIMIT ${CARDS})`,
            ),
          )
          .pipe(Effect.orDie, Effect.asVoid),
      ends: (message, task, ends) =>
        Effect.asVoid(
          sql`INSERT INTO telegram_cards (message, task, asked, ends)
              VALUES (${message}, ${task}, 0, ${ends})
              ON CONFLICT (message) DO UPDATE SET asked = 0, ends = excluded.ends`,
        ).pipe(Effect.orDie),
      leave: (message) =>
        Effect.asVoid(sql`DELETE FROM telegram_cards WHERE message = ${message}`).pipe(
          Effect.orDie,
        ),
      needs: Effect.map(
        Effect.orDie(sql<{ readonly key: string }>`SELECT key FROM telegram_needs`),
        (rows) => rows.map((r) => r.key),
      ),
      needed: (now) =>
        sql
          .withTransaction(
            Effect.andThen(
              sql`DELETE FROM telegram_needs`,
              sql`INSERT OR IGNORE INTO telegram_needs (key)
                  SELECT value FROM json_each(${JSON.stringify(now)})`,
            ),
          )
          .pipe(Effect.orDie, Effect.asVoid),
    };

    // ---- Whether it runs.

    const stop = Effect.suspend(() => {
      const was = running;
      running = undefined;
      return was === undefined ? Effect.void : Effect.asVoid(Fiber.interrupt(was));
    });
    // One that breaks is started again, as an error in it is no reason for the
    // person to lose it, slower each time, until one has run that long.
    const SLOWEST = Duration.toMillis("5 minutes");
    const lasting = (once: Effect.Effect<void, unknown>) =>
      Effect.gen(function* () {
        for (let tries = 0; ; tries++) {
          const began = yield* Clock.currentTimeMillis;
          const broke = yield* Effect.as(once, false).pipe(
            Effect.catchCause((c) => Effect.as(Effect.logError("telegram_bot_broke", c), true)),
          );
          if (!broke) return;
          if ((yield* Clock.currentTimeMillis) - began >= SLOWEST) tries = 0;
          yield* Effect.sleep(Math.min(1000 * 2 ** tries, SLOWEST));
        }
      });
    const go = Effect.gen(function* () {
      yield* stop;
      const open = openSession;
      const r = yield* row;
      const { device } = r;
      if (open === undefined || r.bot === null || device === null) return;
      if (r.trouble === "key" || r.trouble === "taken") return;
      const secret = yield* key;
      // Another bot's, or none, as where the disk was put back from a copy.
      if (secret === undefined || !secret.open().startsWith(`${r.bot}:`))
        return yield* stands("key");
      const run = Effect.scoped(
        Effect.gen(function* () {
          yield* bot.run({
            key: secret,
            dispatcher: yield* way,
            session: open(device),
            device,
            person: Effect.map(Effect.orDie(row), personOf),
            start,
            stands,
            heard,
            news: news.next,
            told: news.told,
            store,
          });
        }),
      );
      running = yield* Effect.forkIn(lasting(run), scope);
    });

    // ---- Its record.

    const freshCode = Effect.map(now, (at) => {
      code = { code: newCode(), until: (at + Duration.toMillis(CODE_LIVES) * 1000) as Micros };
    });
    const forgetBot = Effect.gen(function* () {
      yield* stop;
      code = undefined;
      unreachable = false;
      yield* Effect.promise(() => keys.removeAll());
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE telegram_bot SET bot = NULL, username = NULL, person = NULL,
            person_name = NULL, person_username = NULL`;
          yield* setTrouble(null);
          yield* sql`DELETE FROM telegram_updates`;
          yield* sql`DELETE FROM telegram_cards`;
          yield* sql`DELETE FROM telegram_needs`;
          yield* news.forget;
        }),
      );
    });
    const connect = (typed: string, dryRun: boolean) =>
      Effect.gen(function* () {
        const secret = secretOf(typed);
        if (secret === undefined || !/^\d+:[\w-]+$/.test(secret.open()))
          return skipped("telegram_key_refused");
        if (dryRun) return { _tag: "changed", fields: ["state"] } as Did;
        const self = yield* Effect.scoped(
          Effect.flatMap(way, (dispatcher) => Effect.result(bot.whose(secret, dispatcher))),
        );
        if (self._tag === "Failure")
          return skipped(
            self.failure._tag === "refused" ? "telegram_key_refused" : "telegram_unreachable",
          );
        const { id, username } = self.success;
        const was = yield* row;
        yield* was.bot === id ? stop : forgetBot;
        yield* Effect.promise(() => keys.put("bot", bot.address, secret));
        const device = was.device ?? (yield* settings.botDevice.make);
        yield* sql`UPDATE telegram_bot SET bot = ${id}, username = ${username},
          device = ${device}`;
        yield* setTrouble(null);
        unreachable = false;
        if (was.bot !== id || was.person === null) yield* freshCode;
        yield* go;
        if (was.device === null) yield* core.hub.publish(settings.botDevice.change(device));
        yield* tell;
        return { _tag: "changed", fields: ["state", "username"] } as Did;
      });
    const act = (asked: (typeof acts)[number], patch: Obj, dryRun: boolean) =>
      Effect.gen(function* () {
        if (asked === "key") return yield* connect(String(patch["key"]), dryRun);
        const r = yield* row;
        if (r.bot === null || (asked === "newCode" && r.person !== null))
          return { _tag: "unchanged" } as Did;
        const did = (field: string): Did => ({ _tag: "changed", fields: [field] });
        switch (asked) {
          case "newCode":
            if (!dryRun) yield* Effect.andThen(freshCode, tell);
            return did("code");
          case "tryNow":
            if (!dryRun) {
              yield* setTrouble(null);
              unreachable = false;
              yield* go;
              yield* tell;
            }
            return did("trouble");
          case "disconnect":
            if (!dryRun) yield* Effect.andThen(forgetBot, tell);
            return did("state");
        }
      });
    const offer = (code: Offered["code"], patch: Obj): Offered => ({ code, patch });
    const notice = Effect.map(row, (r): HostNotice | undefined =>
      r.trouble === null || r.trouble_at === null || r.trouble_seen === 1 || r.person === null
        ? undefined
        : {
            id: `telegram_bot:${r.trouble_at}`,
            code: noticeOf[r.trouble],
            params: {},
            at: r.trouble_at,
            // Who stopped it in Telegram knows; the others lose links a day old.
            ...(r.trouble === "stopped" ? {} : { needsPerson: true as const }),
            showTelegram: true,
            dismiss: true,
          },
    );

    // A key no row tells of, as after an older database is put back.
    yield* Effect.ignore(
      Effect.flatMap(row, (r) =>
        r.bot === null ? Effect.tryPromise(() => keys.removeAll()) : Effect.void,
      ),
    );

    return {
      records: {
        keyOf,
        refOf,
        keys: () => Effect.succeed([KEY]),
        record: () =>
          Effect.map(row, (r) => {
            const person = personOf(r);
            const state =
              r.bot === null ? "none" : person === undefined ? "connecting" : "connected";
            const trouble = unreachable ? "unreachable" : r.trouble;
            return {
              message: "Telegram bot",
              fields: {
                state,
                ...(trouble === null || state === "none" ? {} : { trouble }),
                ...(r.username === null ? {} : { username: r.username }),
                ...(person === undefined
                  ? {}
                  : {
                      person: {
                        name: person.name,
                        ...(person.username === undefined ? {} : { username: person.username }),
                      },
                    }),
                ...(state !== "connecting" || code === undefined
                  ? {}
                  : { code: { code: code.code, until: rfc3339(code.until) } }),
                ...settingsOf(r),
              },
              persons: ["username", "person", "code"],
              actions: [
                ...(trouble === null || state === "none"
                  ? []
                  : [offer("telegram_try_now", { tryNow: true })]),
                ...(state === "connecting" ? [offer("new_telegram_code", { newCode: true })] : []),
                ...(state === "none" ? [] : [offer("disconnect_telegram", { disconnect: true })]),
              ],
            };
          }),
        write: (_, patch, by, dryRun) =>
          turn(
            Effect.gen(function* () {
              const asked = acts.filter((a) => patch[a] !== undefined);
              if (asked[0] !== undefined) {
                if (by.agent) return skipped("person_only");
                if (!by.here)
                  return skipped("this_device_only", { command: "arroxy telegram connect" });
                if (Object.keys(patch).length > 1) return skipped("not_settable");
                return yield* act(asked[0], patch, dryRun);
              }
              const were = settingsOf(yield* row) as Obj;
              const fields = settable.filter(
                (k) =>
                  patch[k] !== undefined && JSON.stringify(patch[k]) !== JSON.stringify(were[k]),
              );
              if (fields.length === 0) return { _tag: "unchanged" } as Did;
              if (!dryRun) {
                const { asksFirst, about, progress, night } = { ...were, ...patch } as Obj;
                yield* sql`UPDATE telegram_bot SET asks_first = ${String(asksFirst)},
                  about = ${String(about)}, progress = ${String(progress)},
                  night = ${JSON.stringify(night)}`;
                yield* tell;
              }
              return { _tag: "changed", fields } as Did;
            }),
          ),
      },
      begin: (session) =>
        turn(Effect.suspend(() => ((openSession = session), go))).pipe(Effect.orDie),
      end: Effect.suspend(() => ((openSession = undefined), stop)),
      routeChanged: turn(Effect.suspend(() => (running === undefined ? Effect.void : go))).pipe(
        Effect.orDie,
      ),
      notice,
      dismiss: (ids, dryRun) =>
        Effect.gen(function* () {
          const n = yield* notice;
          if (n === undefined || !ids.includes(n.id)) return false;
          if (!dryRun) {
            yield* sql`UPDATE telegram_bot SET trouble_seen = 1`;
            yield* tell;
          }
          return true;
        }),
      held: Effect.map(row, (r) => (r.bot === null ? [] : [`telegram ${r.bot}`])),
      forget: turn(
        Effect.gen(function* () {
          const { device } = yield* row;
          yield* forgetBot;
          yield* sql`UPDATE telegram_bot SET device = NULL, asks_first = NULL, about = NULL,
            progress = NULL, night = NULL`;
          if (device !== null) {
            yield* settings.botDevice.remove(device);
            yield* core.hub.publish(settings.botDevice.change(device));
          }
          yield* tell;
        }),
      ),
    };
  });

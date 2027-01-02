// The ends of downloads over a real database, with Tasks' two answers given by hand.

import { expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { tempFolder } from "@arroxy/dev/temp";
import { type DownloadEnd, makeNews } from "../src/news.ts";
import { openFresh } from "./fresh.ts";

// The desk over the database in `dir`, which the bot alone reads, of what was sent
// to it; opening it again over the same `dir` is a restart.
const open = (dir: string) =>
  Effect.gen(function* () {
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const { sql } = db;
    // What Tasks knows: each list still there, and the attempts begun since.
    const lists = new Map<string, boolean>();
    const epochs = new Map<string, number>();
    let moved = 0;
    let about: "sent" | "all" = "sent";
    const desk = yield* makeNews({
      sql,
      hub: { moved: () => moved },
      tasks: {
        listsGoing: () => Effect.succeed(lists),
        epochsOf: () => Effect.succeed(epochs),
      },
    });
    const bot = desk.reader(
      "telegram",
      Effect.sync(() => (about === "all" ? "all" : "asked")),
      { asked: Effect.succeed(({ client }) => client === "telegram") },
    );
    const webhook = desk.reader("webhook", Effect.succeed("all"), { each: true });
    const ends = (task: string, more: Partial<DownloadEnd> = {}) =>
      sql.withTransaction(
        desk.ended(
          Effect.succeed({
            task,
            epoch: 1,
            name: `Title of ${task}`,
            state: "done",
            client: "telegram",
            lists: [],
            ...more,
          }),
        ),
      );
    return {
      bot,
      webhook,
      ends,
      lists,
      epochs,
      change: () => void moved++,
      hears: (of: typeof about) => void (about = of),
    };
  });
const names = (rows: ReadonlyArray<{ readonly name: string }>) => rows.map((r) => r.name);

it.effect(
  "each end is told once, though it was written as another was, or just before a stop",
  () =>
    Effect.gen(function* () {
      const dir = tempFolder("news");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { bot, ends } = yield* open(dir);
          yield* ends("a");
          yield* ends("b");
          yield* ends("window", { client: "renderer" });
          const first = yield* bot.next;
          expect(names(first)).toEqual(["Title of a", "Title of b"]);
          yield* bot.told([first[0]!.id]);
          yield* ends("c");
        }),
      );
      const { bot, epochs, ends } = yield* open(dir);
      const left = yield* bot.next;
      expect(names(left)).toEqual(["Title of b", "Title of c"]);
      yield* bot.told(left.map((r) => r.id));
      // Begun again before it was told, it hasn't ended.
      epochs.set("d", 2);
      yield* ends("d");
      yield* ends("e");
      const [e] = yield* bot.next;
      expect(e).toMatchObject({ name: "Title of e", what: "done" });
      // It ended anew while that was being told, which says nothing of this end.
      epochs.set("e", 2);
      yield* ends("e", { epoch: 2, state: "failed" });
      yield* bot.told([e!.id]);
      expect(yield* bot.next).toMatchObject([{ name: "Title of e", what: "failed" }]);
    }).pipe(Effect.scoped),
);

it.effect(
  "a list is told as one, once nothing of it is to come, by an end or by a removal, but to the webhook each of its downloads as it ends",
  () =>
    Effect.gen(function* () {
      const { bot, webhook, ends, lists, change } = yield* open(tempFolder("news"));
      const list = { task: "l", epoch: 1, name: "A playlist" };
      lists.set("l", true);
      yield* ends("1", { lists: [list] });
      yield* ends("2", { lists: [list], state: "failed", code: "gone" });
      expect(yield* webhook.next).toMatchObject([
        { what: "done", task: "1" },
        { what: "failed", task: "2", code: "gone" },
      ]);
      const told = yield* Effect.forkChild(bot.next);
      yield* TestClock.adjust("1 minute");
      expect(told.pollUnsafe()).toBeUndefined();
      // Its last download is removed, which ends nothing.
      lists.set("l", false);
      change();
      yield* TestClock.adjust("5 seconds");
      expect(yield* Fiber.join(told)).toMatchObject([
        { what: "list", task: "l", name: "A playlist" },
      ]);
    }).pipe(Effect.scoped),
);

it.effect(
  "what the person chose meanwhile not to be told of isn't told, whether it ended before or is a list that ends after",
  () =>
    Effect.gen(function* () {
      const { bot, ends, lists, hears, change } = yield* open(tempFolder("news"));
      hears("all");
      yield* ends("window", { client: "renderer" });
      lists.set("l", true);
      yield* ends("1", {
        client: "renderer",
        lists: [{ task: "l", epoch: 1, name: "A playlist" }],
      });
      yield* TestClock.adjust("5 seconds");
      hears("sent");
      lists.set("l", false);
      change();
      yield* TestClock.adjust("5 seconds");
      yield* ends("sent");
      expect(names(yield* bot.next)).toEqual(["Title of sent"]);
    }).pipe(Effect.scoped),
);

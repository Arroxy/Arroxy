// Asks over a real database: the milestones of finished downloads, the
// one ask standing, and how an answer ends it.  The counts are written out,
// never computed.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { tempFolder } from "@arroxy/dev/temp";
import { type Asks, makeAsks, STAR_PAGE } from "../src/asks.ts";
import { openFresh } from "./fresh.ts";

const folder = () => tempFolder("asks");

// An Asks over the database in `dir`, with the changes it announced counted;
// opening it again over the same `dir` is a restart.
const open = (dir: string, enabled = true) =>
  Effect.gen(function* () {
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const changes = { n: 0 };
    const marks: Array<string> = [];
    const asks = makeAsks({
      sql: db.sql,
      enabled,
      onChange: Effect.sync(() => void changes.n++),
      note: (names) => Effect.sync(() => void marks.push(...names)),
    });
    const finish = (n: number) =>
      Effect.forEach(
        Array.from({ length: n }, () => asks.itemDone()),
        (e) => e,
        { discard: true },
      );
    const ids = (a: Parameters<Asks["notices"]>[0] = "person") =>
      Effect.map(asks.notices(a), (ns) => ns.map((n) => n.id));
    const row = Effect.map(
      db.sql<{
        star_answered: number;
        starred: number;
      }>`SELECT star_answered, starred FROM asks`,
      ([r]) => r!,
    );
    return { asks, finish, ids, row, changes, marks };
  });

// The star ask: the 25th finished download, once more at the 250th after
// Not now; never beside the feedback ask, which is answered first here.
it.effect(
  "asks for a star at the 25th finished download; Not now holds it until the 250th, and Not now there ends it",
  () =>
    Effect.gen(function* () {
      const { asks, finish, ids } = yield* open(folder());
      yield* finish(10);
      yield* asks.feedbackSent();
      yield* finish(14);
      expect(yield* ids()).toEqual([]);
      yield* finish(1);
      expect(yield* ids()).toEqual(["star_ask:25"]);
      expect(yield* asks.notices("person")).toMatchObject([
        { params: { milestone: 25 }, starAsk: { page: STAR_PAGE } },
      ]);
      expect(yield* ids("agent")).toEqual([]);
      expect(yield* asks.dismiss(["star_ask:250"], false)).toBe(false);
      expect(yield* asks.dismiss(["star_ask:25"], false)).toBe(true);
      expect(yield* ids()).toEqual([]);
      // The feedback asks of the 100th and the 200th, answered, never hide it.
      yield* finish(75);
      yield* asks.feedbackSent();
      yield* finish(100);
      yield* asks.feedbackSent();
      yield* finish(49);
      expect(yield* ids()).toEqual([]);
      yield* finish(1);
      expect(yield* ids()).toEqual(["star_ask:250"]);
      expect(yield* asks.dismiss(["star_ask:250"], false)).toBe(true);
      yield* finish(250);
      yield* asks.feedbackSent();
      yield* finish(1);
      expect(yield* ids()).toEqual([]);
    }).pipe(Effect.scoped),
);

// A person who wrote by themselves isn't asked to a moment later.
it.effect(
  "feedback sent in the 30 days before a milestone answers its ask, and sent earlier it doesn't",
  () =>
    Effect.gen(function* () {
      const { asks, finish, ids } = yield* open(folder());
      yield* finish(9);
      yield* asks.feedbackSent();
      yield* TestClock.adjust("29 days");
      yield* finish(1);
      expect(yield* ids()).toEqual([]);
      yield* TestClock.adjust("1 day");
      yield* finish(90);
      expect(yield* ids()).toEqual(["feedback_ask:100"]);
    }).pipe(Effect.scoped),
);

// What usage reports say of the asks: a person's own answers alone, since an
// agent answers the same ask and says nothing of the person.
it.effect(
  "marks what a person answered an ask with, a star's press or feedback sent as a yes and Not now as only asked, and nothing an agent or a script did",
  () =>
    Effect.gen(function* () {
      const { asks, finish, marks } = yield* open(folder());
      const taken = () => marks.splice(0).toSorted();
      yield* finish(9);
      yield* asks.feedbackSent("person");
      expect(yield* asks.upNow).toEqual([]);
      expect(taken()).toEqual([]);
      yield* TestClock.adjust("30 days");
      yield* finish(1);
      expect(yield* asks.upNow).toEqual(["feedback_ask"]);
      yield* asks.feedbackSent("person");
      expect(taken()).toEqual(["feedback_ask", "feedback_ask_yes"]);
      yield* finish(15);
      expect(yield* asks.upNow).toEqual(["star_ask"]);
      yield* asks.dismiss(["star_ask:starred"], true, "person");
      expect(taken()).toEqual([]);
      yield* asks.dismiss(["star_ask:25"], false, "person");
      expect(taken()).toEqual(["star_ask"]);
      yield* finish(75);
      yield* asks.feedbackSent("agent");
      yield* TestClock.adjust("30 days");
      yield* finish(150);
      yield* asks.dismiss(["feedback_ask:200"], false, "person");
      expect(taken()).toEqual(["feedback_ask"]);
      yield* finish(1);
      yield* asks.dismiss(["star_ask:starred"], false, "person");
      expect(taken()).toEqual(["star_ask", "star_ask_yes"]);
      const other = yield* open(folder());
      yield* other.asks.feedbackSent();
      yield* other.finish(25);
      yield* other.asks.feedbackSent("agent");
      yield* other.finish(1);
      yield* other.asks.dismiss(["star_ask:starred"], false, "agent");
      expect(other.marks).toEqual([]);
    }).pipe(Effect.scoped),
);

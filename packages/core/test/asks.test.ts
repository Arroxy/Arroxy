// Asks over a real database: the milestones of finished downloads, the
// one ask standing, and how an answer ends it.  The counts are written out,
// never computed.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { type Asks, makeAsks, STAR_PAGE } from "../src/asks.ts";
import { openDatabase } from "../src/db.ts";

const folder = () => tempFolder("asks");

// An Asks over the database in `dir`, with the changes it announced counted;
// opening it again over the same `dir` is a restart.
const open = (dir: string, enabled = true) =>
  Effect.gen(function* () {
    const db = yield* openDatabase(dir, 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const changes = { n: 0 };
    const asks = makeAsks({
      sql: db.sql,
      enabled,
      onChange: Effect.sync(() => void changes.n++),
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
    return { asks, finish, ids, row, changes };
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

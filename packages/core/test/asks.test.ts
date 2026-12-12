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

it.effect(
  "asks for feedback at the 10th finished download, for a person only, and Not now ends the ask until the 100th",
  () =>
    Effect.gen(function* () {
      const { asks, finish, ids, changes } = yield* open(folder());
      yield* finish(9);
      expect(yield* ids()).toEqual([]);
      const before = changes.n;
      yield* finish(1);
      expect(changes.n).toBeGreaterThan(before);
      expect(yield* ids()).toEqual(["feedback_ask:10"]);
      expect(yield* asks.notices("person")).toMatchObject([
        { params: { milestone: 10 }, feedbackAsk: true },
      ]);
      expect(yield* ids("agent")).toEqual([]);
      expect(yield* ids("none")).toEqual([]);
      // An ask not yet reached can't be answered; a dry run changes nothing.
      expect(yield* asks.dismiss(["feedback_ask:100"], false)).toBe(false);
      expect(yield* asks.dismiss(["feedback_ask:10"], true)).toBe(true);
      expect(yield* ids()).toEqual(["feedback_ask:10"]);
      expect(yield* asks.dismiss(["feedback_ask:10"], false)).toBe(true);
      expect(yield* ids()).toEqual([]);
      // The star ask, which waited for a download after the answer, stands now.
      yield* finish(89);
      expect(yield* ids()).toEqual(["star_ask:25"]);
      expect(yield* asks.dismiss(["star_ask:25"], false)).toBe(true);
      yield* finish(1);
      expect(yield* ids()).toEqual(["feedback_ask:100"]);
    }).pipe(Effect.scoped),
);

it.effect("asks once for the highest milestone a burst of finished downloads passes", () =>
  Effect.gen(function* () {
    const { asks, finish, ids } = yield* open(folder());
    yield* finish(205);
    expect(yield* ids()).toEqual(["feedback_ask:200"]);
    yield* asks.feedbackSent();
    expect(yield* ids()).toEqual([]);
    yield* finish(94);
    expect(yield* ids()).toEqual(["star_ask:250"]);
    expect(yield* asks.dismiss(["star_ask:250"], false)).toBe(true);
    yield* finish(1);
    expect(yield* ids()).toEqual(["feedback_ask:300"]);
  }).pipe(Effect.scoped),
);

it.effect(
  "a stale lower feedback id answers the current milestone; a higher or unknown id none",
  () =>
    Effect.gen(function* () {
      const { asks, finish, ids } = yield* open(folder());
      yield* finish(100);
      expect(yield* asks.dismiss(["feedback_ask:200"], false)).toBe(false);
      expect(yield* asks.dismiss(["feedback_ask:abc", "star_ask:x", "updated:1.0.0"], false)).toBe(
        false,
      );
      // Numbers that are no milestone of their ask answer nothing.
      expect(yield* asks.dismiss(["feedback_ask:0", "feedback_ask:50", "star_ask:7"], false)).toBe(
        false,
      );
      expect(yield* ids()).toEqual(["feedback_ask:100"]);
      expect(yield* asks.dismiss(["feedback_ask:10"], false)).toBe(true);
      expect(yield* ids()).toEqual([]);
    }).pipe(Effect.scoped),
);

it.effect("answers nothing where no ask stands", () =>
  Effect.gen(function* () {
    const { asks, finish } = yield* open(folder());
    expect(yield* asks.dismiss(["feedback_ask:10"], false)).toBe(false);
    yield* finish(9);
    expect(yield* asks.dismiss(["feedback_ask:10"], false)).toBe(false);
    expect(yield* asks.dismiss(["star_ask:25"], false)).toBe(false);
  }).pipe(Effect.scoped),
);

it.effect("a sent report answers the standing feedback ask, and nothing when none stands", () =>
  Effect.gen(function* () {
    const { asks, finish, ids, changes } = yield* open(folder());
    yield* finish(9);
    yield* asks.feedbackSent();
    expect(changes.n).toBe(0);
    yield* finish(1);
    expect(yield* ids()).toEqual(["feedback_ask:10"]);
    yield* asks.feedbackSent();
    expect(yield* ids()).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("never asks or answers where the core has no feedback address", () =>
  Effect.gen(function* () {
    const { asks, finish, ids, changes } = yield* open(folder(), false);
    yield* finish(300);
    expect(yield* ids()).toEqual([]);
    expect(yield* asks.dismiss(["feedback_ask:300"], false)).toBe(false);
    expect(changes.n).toBe(0);
  }).pipe(Effect.scoped),
);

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

it.effect(
  "Star on GitHub ends star asks for good, at the 250th and the 500th too, and leaves the answered milestone",
  () =>
    Effect.gen(function* () {
      const { asks, finish, ids, row } = yield* open(folder());
      yield* finish(10);
      yield* asks.feedbackSent();
      yield* finish(15);
      expect(yield* ids()).toEqual(["star_ask:25"]);
      expect(yield* asks.dismiss(["star_ask:starred"], true)).toBe(true);
      expect(yield* ids()).toEqual(["star_ask:25"]);
      expect(yield* asks.dismiss(["star_ask:starred"], false)).toBe(true);
      expect(yield* ids()).toEqual([]);
      expect(yield* row).toEqual({ star_answered: 0, starred: 1 });
      expect(yield* asks.dismiss(["star_ask:starred"], false)).toBe(false);
      yield* finish(225);
      yield* asks.feedbackSent();
      yield* finish(1);
      expect(yield* ids()).toEqual([]);
      yield* finish(249);
      yield* asks.feedbackSent();
      yield* finish(1);
      expect(yield* ids()).toEqual([]);
    }).pipe(Effect.scoped),
);

it.effect("Star on GitHub stars even where no star ask stands", () =>
  Effect.gen(function* () {
    const { asks, finish, ids, row } = yield* open(folder());
    expect(yield* asks.dismiss(["star_ask:starred"], false)).toBe(true);
    expect((yield* row).starred).toBe(1);
    yield* finish(25);
    yield* asks.feedbackSent();
    expect(yield* ids()).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect(
  "shows only the feedback ask when both are due, and the star ask waits for a download finished after the answer",
  () =>
    Effect.gen(function* () {
      const { asks, finish, ids } = yield* open(folder());
      yield* finish(30);
      expect(yield* ids()).toEqual(["feedback_ask:10"]);
      expect(yield* asks.dismiss(["feedback_ask:10"], false)).toBe(true);
      expect(yield* ids()).toEqual([]);
      yield* finish(1);
      expect(yield* ids()).toEqual(["star_ask:25"]);
    }).pipe(Effect.scoped),
);

it.effect("asks once for the 250th star milestone when a burst passes the 25th too", () =>
  Effect.gen(function* () {
    const { asks, finish, ids } = yield* open(folder());
    yield* finish(259);
    // The feedback ask of the 200th stands first.
    expect(yield* ids()).toEqual(["feedback_ask:200"]);
    yield* asks.feedbackSent();
    yield* finish(1);
    expect(yield* ids()).toEqual(["star_ask:250"]);
  }).pipe(Effect.scoped),
);

it.effect("keeps the counts and the answers across a restart", () =>
  Effect.gen(function* () {
    const dir = folder();
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { finish, ids } = yield* open(dir);
        yield* finish(10);
        expect(yield* ids()).toEqual(["feedback_ask:10"]);
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { asks, ids } = yield* open(dir);
        expect(yield* ids()).toEqual(["feedback_ask:10"]);
        yield* asks.feedbackSent();
      }),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { finish, ids } = yield* open(dir);
        expect(yield* ids()).toEqual([]);
        yield* finish(90);
        expect(yield* ids()).toEqual(["feedback_ask:100"]);
      }),
    );
  }),
);

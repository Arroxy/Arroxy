// The day's tip over a real database, on a clock the test sets: which tip is
// due, what spends its day, and what a use, an update and an answer do.
// Every tip expected is written out from the order `tips.ts` promises.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { tempFolder } from "@arroxy/dev/temp";
import { type Beside, makeTips } from "../src/tips.ts";
import type { Downloaded } from "../src/uses.ts";
import { openFresh } from "./fresh.ts";

const quiet: Beside = { needPerson: 0, notices: [], downloads: true, inLine: false };
const plain: Downloaded = { choices: {}, ownProfile: false, fromList: false, ofResult: false };

// The tips over the database in `dir`, started as version `version` starts;
// opening it again over the same `dir` is a restart.
const open = (dir: string, version = "1.4.0") =>
  Effect.gen(function* () {
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const setting = { on: true };
    const tips = makeTips({
      sql: db.sql,
      version,
      on: () => setting.on,
      off: [],
      onChange: Effect.void,
    });
    yield* tips.start;
    const due = (beside: Partial<Beside> = {}) =>
      Effect.map(tips.due("person", { ...quiet, ...beside }), ([n]) =>
        n === undefined ? undefined : `${n.params.tip}${n.params.fresh ? " (new)" : ""}`,
      );
    return { tips, due, setting, sql: db.sql };
  });
// Noon of a day, local time as the tips count days.
const noon = (day: number) => TestClock.setTime(new Date(2027, 0, day, 12).getTime());
const got = (id: string) => [`tip:${id}`];

it.effect("a new person's first tip comes on the second day, once Downloads lists something", () =>
  Effect.gen(function* () {
    yield* noon(1);
    const { due } = yield* open(tempFolder("tips"));
    expect(yield* due()).toBeUndefined();
    yield* noon(2);
    expect(yield* due({ downloads: false })).toBeUndefined();
    expect(yield* due()).toBe("file");
  }),
);

it.effect("one tip a day at most, each once: an answer or the day's end takes it for good", () =>
  Effect.gen(function* () {
    const dir = tempFolder("tips");
    yield* noon(1);
    yield* Effect.scoped(open(dir));
    yield* noon(2);
    const { tips, due } = yield* open(dir);
    // Not shown yet, as in a window nobody opened: it waits, its day unspent.
    yield* noon(3);
    expect(yield* due()).toBe("file");
    expect(yield* tips.shown("person", "shortcut")).toBe(false);
    expect(yield* tips.shown("person", "file")).toBe(true);
    expect(yield* due()).toBe("file");
    expect(yield* tips.dismiss(got("file"), false)).toBe(true);
    expect(yield* due()).toBeUndefined();
    // Left alone, it goes with its day.
    yield* noon(4);
    expect(yield* due()).toBe("shortcut");
    yield* tips.shown("person", "shortcut");
    yield* noon(5);
    expect(yield* due()).toBe("part");
    // Answered before the window's word that it showed came: its day is spent all the same.
    yield* tips.dismiss(got("part"), false);
    expect(yield* tips.shown("person", "explore")).toBe(false);
    expect(yield* due()).toBeUndefined();
    yield* noon(6);
    expect(yield* due()).toBe("explore");
  }),
);

it.effect("no tip for a feature used, or read about on the page", () =>
  Effect.gen(function* () {
    yield* noon(1);
    const { tips, due } = yield* open(tempFolder("tips"));
    yield* noon(2);
    yield* tips.finished({ ...plain, made: "files", files: ["setup.exe"] });
    yield* tips.called({
      method: "add",
      client: "renderer",
      payload: {
        inputs: [{ _tag: "link", url: "https://a.example/1" }],
        facts: { from: "hotkey" },
      },
      answer: { outcome: "changed" },
    });
    // The page told of one not due yet, which leaves the day to the one that is.
    expect(yield* tips.dismiss(got("explore"), false)).toBe(true);
    expect(yield* due()).toBe("part");
    yield* tips.shown("person", "part");
    yield* noon(3);
    expect(yield* due()).toBe("transcript");
    expect([...(yield* tips.used("person"))!].sort()).toEqual(["file", "shortcut"]);
    // A cut of a finished file is a change of it, no part downloaded.
    yield* tips.finished({ ...plain, ofResult: true, made: "audio" });
    expect([...(yield* tips.used("person"))!].sort()).toEqual(["change", "file", "shortcut"]);
  }),
);

it.effect(
  "after an update, a tip of what it brought comes first, New, over the days until it is answered",
  () =>
    Effect.gen(function* () {
      const dir = tempFolder("tips");
      yield* noon(1);
      yield* Effect.scoped(open(dir, "1.3.0"));
      yield* noon(2);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { tips, due } = yield* open(dir, "1.3.0");
          expect(yield* due()).toBe("file");
          yield* tips.shown("person", "file");
        }),
      );
      yield* noon(3);
      // Transcripts came in 1.3.1, any file before the version they came from.
      const { tips, due } = yield* open(dir, "1.4.0");
      expect(yield* due()).toBe("transcript (new)");
      yield* tips.shown("person", "transcript");
      yield* noon(4);
      expect(yield* due()).toBe("transcript (new)");
      yield* tips.shown("person", "transcript");
      yield* tips.dismiss(got("transcript"), false);
      expect(yield* due()).toBeUndefined();
      yield* noon(5);
      expect(yield* due()).toBe("shortcut");
    }),
);

it.effect("the tip of the queue by site waits for downloads in line, holding no other back", () =>
  Effect.gen(function* () {
    const dir = tempFolder("tips");
    yield* noon(1);
    yield* Effect.scoped(open(dir, "1.3.1"));
    yield* noon(2);
    const { tips, due } = yield* open(dir, "1.4.0");
    expect(yield* due()).toBe("file");
    expect(yield* due({ inLine: true })).toBe("line (new)");
    // One the window shows after the line has emptied still spends its day.
    expect(yield* tips.shown("person", "line")).toBe(true);
    expect(yield* due()).toBeUndefined();
    yield* noon(3);
    yield* tips.dismiss(got("line"), false);
    expect(yield* due({ inLine: true })).toBeUndefined();
    yield* noon(4);
    expect(yield* due({ inLine: true })).toBe("file");
  }),
);

it.effect("a feature used already isn't New after the update", () =>
  Effect.gen(function* () {
    const dir = tempFolder("tips");
    yield* noon(1);
    yield* Effect.scoped(
      Effect.flatMap(open(dir, "1.3.0"), ({ tips }) =>
        tips.called({ method: "find", client: "cli", payload: { of: { _tag: "passage" } } }),
      ),
    );
    yield* noon(2);
    const { due } = yield* open(dir, "1.4.0");
    expect(yield* due()).toBe("file");
  }),
);

it.effect(
  "a tip gives way to what needs the person, to a line over Downloads they can answer and to the setting, its day unspent",
  () =>
    Effect.gen(function* () {
      yield* noon(1);
      const { due, setting } = yield* open(tempFolder("tips"));
      yield* noon(2);
      expect(yield* due({ needPerson: 1 })).toBeUndefined();
      expect(yield* due({ notices: ["updated"] })).toBeUndefined();
      // The update's bar and the asks' card stand elsewhere, and some lines for good.
      expect(yield* due({ notices: ["update_available", "star_ask"] })).toBe("file");
      expect(yield* due({ notices: ["own_tool", "no_tool_for_platform"] })).toBe("file");
      setting.on = false;
      expect(yield* due()).toBeUndefined();
      setting.on = true;
      expect(yield* due()).toBe("file");
    }),
);

it.effect("going back a version and updating again tells nothing twice", () =>
  Effect.gen(function* () {
    const dir = tempFolder("tips");
    yield* noon(1);
    yield* Effect.scoped(open(dir));
    // Shown as an ordinary one, since what it tells of was here from the start.
    for (const [i, id] of (
      ["file", "shortcut", "part", "explore", "transcript"] as const
    ).entries()) {
      yield* noon(2 + i);
      yield* Effect.scoped(Effect.flatMap(open(dir), ({ tips }) => tips.shown("person", id)));
    }
    yield* noon(7);
    yield* Effect.scoped(open(dir, "1.3.0"));
    expect(yield* (yield* open(dir)).due()).toBe("sound");
  }),
);

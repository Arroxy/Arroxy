// Library's lists and their entries' numbers (ARCHITECTURE.md, Lists, "An
// entry's numbers are fixed").
// Expected values follow those rules; each listing is written out as a
// site would list it.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import type { SqlClient } from "effect/sql";
import { openDatabase } from "../src/db.ts";
import { dataFolderFiles as files } from "../src/files.ts";
import { daysKey, type ItemKey, type ListedRow, makeLibrary } from "../src/library.ts";
import { itemKeyOf } from "../src/hub.ts";
import { siteKeys } from "./rules.ts";

const unused = () => Effect.die("lists never reach Host");

// The keys the latest setup's Library emitted, which wake held steps: a
// delivery held on an open day waits on its list's `daysKey`.
const woken: Array<string> = [];
// The changes Library published, as a watch hears them.
const published: Array<{ readonly type: string; readonly key: string }> = [];
// The latest setup's database, for a test that opens a transaction around a call.
let database: SqlClient.SqlClient;

// A Library on a real, migrated database in a temp data folder.  Lists
// never touch Host or files, so Host isn't there.
const setup = Effect.gen(function* () {
  woken.length = 0;
  published.length = 0;
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-lists-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  database = db.sql;
  return makeLibrary(
    db.sql,
    {
      ensureFolder: unused,
      follow: unused,
      mountsSeen: () => 0,
      untilMountsChange: unused,
      volumeOf: unused,
      mountOf: unused,
      at: unused,
      present: unused,
      lowerNameLimit: unused,
      trash: unused,
      markDownloaded: unused,
      files,
    },
    (k) => Effect.sync(() => void woken.push(k)),
    (c) => Effect.sync(() => void published.push(c)),
    siteKeys,
  );
});

const list: ItemKey = { site: "fixture", id: "pl" };
const item = (id: string, position: number, more: Partial<ListedRow> = {}): ListedRow => ({
  leadsTo: { site: "fixture", id },
  isList: false,
  position,
  ...more,
});
const nested = (id: string, position: number): ListedRow => ({
  leadsTo: { site: "fixture", id },
  isList: true,
  position,
  listKind: "playlist",
});
const playlist = { link: "https://fixture.test/list/pl", kind: "playlist", newestFirst: false };
const feed = { link: "https://fixture.test/list/pl", kind: "uploads", newestFirst: true };

// The listing a batch belongs to, numbered by the test.
const listing = (n: number, fromTop: boolean) => ({ id: `listing ${n}`, fromTop });

type Library = Effect.Success<typeof setup>;
// Each entry's place, by the item it leads to.
const placesOf = (library: Library) =>
  Effect.map(library.entriesOf(list), (es) =>
    Object.fromEntries(es.map((e) => [e.leadsTo.id, e.numbers.place])),
  );
const countsOf = (library: Library) =>
  Effect.map(library.entriesOf(list), (es) =>
    Object.fromEntries(es.map((e) => [e.leadsTo.id, e.numbers.date?.count])),
  );

it.effect("a first walk from the top places item entries from 1; list entries take none", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    const noted = yield* library.noteEntries(
      list,
      [nested("inner", 1), item("a", 2), item("b", 3), nested("other", 4), item("c", 5)],
      1,
      listing(1, true),
    );
    expect(noted.map((n) => n.numbers.place)).toEqual([undefined, 1, 2, undefined, 3]);
    expect(noted.every((n) => n.isNew)).toBe(true);
  }),
);

// The range starts on a list entry, so its first item entry is the 4th
// item entry from the top, though it is the list's 5th row.
it.effect("a first walk that began at 4 reserves 1 to 3 for rows found later before it", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    const first = yield* library.noteEntries(
      list,
      [nested("inner", 4), item("d", 5), item("e", 6)],
      1,
      listing(1, false),
    );
    expect(first.map((n) => n.numbers.place)).toEqual([undefined, 4, 5]);
    yield* library.noteEntries(
      list,
      [
        item("a", 1),
        item("b", 2),
        item("c", 3),
        nested("inner", 4),
        item("d", 5),
        item("e", 6),
        item("g", 7),
      ],
      2,
      listing(2, true),
    );
    expect(yield* placesOf(library)).toEqual({
      inner: undefined,
      a: 1,
      b: 2,
      c: 3,
      d: 4,
      e: 5,
      g: 6,
    });
  }),
);

// The reserved places fill up: a row found later before the first placed
// entry whose position is already taken by an earlier such row.
it.effect("a row before the first placed entry takes its position only while it is free", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    yield* library.noteEntries(list, [item("d", 4)], 1, listing(1, false));
    yield* library.noteEntries(
      list,
      [item("a", 1), item("b", 2), item("c", 3), item("d", 4)],
      2,
      listing(2, true),
    );
    // One more row at the top: its position, 1, went to a.
    yield* library.noteEntries(
      list,
      [item("n", 1), item("a", 2), item("b", 3), item("c", 4), item("d", 5)],
      3,
      listing(3, true),
    );
    expect(yield* placesOf(library)).toEqual({ a: 1, b: 2, c: 3, d: 4, n: 5 });
  }),
);

// The list lost rows above the first placed entry: a row now after it
// isn't before it, so it gets no reserved place.
it.effect("a row after the first placed entry takes the place after the highest", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    yield* library.noteEntries(
      list,
      [item("d", 4), item("e", 5), item("f", 6)],
      1,
      listing(1, false),
    );
    yield* library.noteEntries(
      list,
      [item("x", 1), item("d", 2), item("y", 3), item("e", 4), item("f", 5)],
      2,
      listing(2, true),
    );
    expect(yield* placesOf(library)).toEqual({ x: 1, d: 4, y: 7, e: 5, f: 6 });
  }),
);

it.effect("an item listed twice in one list is one entry, at its first place", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    const noted = yield* library.noteEntries(
      list,
      [item("a", 1), item("b", 2), item("a", 3), item("c", 4)],
      1,
      listing(1, true),
    );
    expect(noted[2]!.id).toBe(noted[0]!.id);
    expect(noted.map((n) => n.isNew)).toEqual([true, true, false, true]);
    expect(noted.map((n) => n.numbers.place)).toEqual([1, 2, 1, 3]);
    const later = yield* library.noteEntries(list, [item("a", 5)], 2, listing(2, true));
    expect(later[0]).toMatchObject({ id: noted[0]!.id, isNew: false });
    expect((yield* library.entriesOf(list)).length).toBe(3);
  }),
);

// A newest-first list's entries take no place.
it.effect("same-day counts go oldest first in listing order once the walk lists an older day", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, feed, 1);
    const noted = yield* library.noteEntries(
      list,
      [
        item("n1", 1, { date: "2026-11-07" }),
        item("n2", 2, { date: "2026-11-07" }),
        item("n3", 3, { date: "2026-11-06" }),
        item("n4", 4, { date: "2026-11-06" }),
      ],
      1,
      listing(1, true),
    );
    // 7 November is past once a 6 November row is listed after it; the
    // 6th may go on in the next batch, so its count stays open.
    expect(noted.map((n) => n.numbers)).toEqual([
      { date: { day: "2026-11-07", count: 2 } },
      { date: { day: "2026-11-07", count: 1 } },
      { date: { day: "2026-11-06" } },
      { date: { day: "2026-11-06" } },
    ]);
    yield* library.fixDays(list);
    expect(yield* countsOf(library)).toEqual({ n1: 2, n2: 1, n3: 2, n4: 1 });
    // Entry-number order: newest first by date, then count.
    expect((yield* library.entriesOf(list)).map((e) => e.leadsTo.id)).toEqual([
      "n1",
      "n2",
      "n3",
      "n4",
    ]);
  }),
);

it.effect("a day's count stays open across batches until a later batch lists an older day", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, feed, 1);
    yield* library.noteEntries(
      list,
      [item("a", 1, { date: "2026-11-02" }), item("b", 2, { date: "2026-11-01" })],
      1,
      listing(1, true),
    );
    yield* library.noteEntries(
      list,
      [item("c", 3, { date: "2026-11-01" }), item("d", 4, { date: "2026-10-31" })],
      2,
      listing(1, true),
    );
    expect(yield* countsOf(library)).toEqual({ a: 1, b: 2, c: 1, d: undefined });
    // A day counted wakes the deliveries waiting on the list's days.
    expect(woken).toContain(daysKey(list));
  }),
);

it.effect("a pinned old row at the top of a newest-first list counts no day", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, feed, 1);
    yield* library.noteEntries(
      list,
      [
        item("trailer", 1, { date: "2019-05-01" }),
        item("a", 2, { date: "2026-11-07" }),
        item("b", 3, { date: "2026-11-07" }),
      ],
      1,
      listing(1, true),
    );
    expect(yield* countsOf(library)).toMatchObject({ a: undefined, b: undefined });
    yield* library.noteEntries(list, [item("c", 4, { date: "2026-11-06" })], 2, listing(1, true));
    expect(yield* countsOf(library)).toMatchObject({ a: 2, b: 1, c: undefined });
  }),
);

// An entry's place in the listing is its first row there, so a repeat
// further down never makes it count as older.
it.effect("a row an entry repeats later in its listing never moves it in a same-day count", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, feed, 1);
    // An earlier listing recorded a and b, so listing 1 moves known entries.
    yield* library.noteEntries(
      list,
      [item("b", 1, { date: "2026-11-07" }), item("a", 2, { date: "2026-11-07" })],
      0,
      listing(0, true),
    );
    yield* library.noteEntries(
      list,
      [
        item("a", 1, { date: "2026-11-07" }),
        item("b", 2, { date: "2026-11-07" }),
        item("a", 3),
        item("c", 4, { date: "2026-11-06" }),
      ],
      1,
      listing(1, true),
    );
    // In a later batch of the same listing.
    yield* library.noteEntries(
      list,
      [item("x", 5, { date: "2026-11-05" }), item("y", 6, { date: "2026-11-05" })],
      2,
      listing(1, true),
    );
    yield* library.noteEntries(
      list,
      [item("x", 7), item("z", 8, { date: "2026-11-04" })],
      3,
      listing(1, true),
    );
    expect(yield* countsOf(library)).toMatchObject({ a: 2, b: 1, x: 2, y: 1 });
  }),
);

// The first placed entry's row in this listing is the one before which a
// row may take a reserved place, even when it repeats further down.
it.effect(
  "a row before the first placed entry is judged by that entry's first row in the listing",
  () =>
    Effect.gen(function* () {
      const library = yield* setup;
      yield* library.noteList(list, playlist, 1);
      yield* library.noteEntries(list, [item("d", 5), item("e", 6)], 1, listing(1, false));
      // The list lost its first four rows; listing 2's second batch lists d again.
      yield* library.noteEntries(list, [item("d", 1), item("e", 2)], 2, listing(2, true));
      yield* library.noteEntries(list, [item("x", 3), item("d", 4)], 3, listing(2, true));
      // x comes after d's first row in listing 2, so it takes no reserved place.
      expect(yield* placesOf(library)).toEqual({ d: 5, e: 6, x: 7 });
    }),
);

// List entries known from older listings share a position, so counting
// them could put an item entry before the first; it takes place 1.
it.effect("a first placed entry never takes a place below 1", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    yield* library.noteEntries(list, [nested("one", 1)], 1, listing(1, true));
    yield* library.noteEntries(list, [nested("two", 1)], 2, listing(2, true));
    const [x] = yield* library.noteEntries(list, [item("x", 2)], 3, listing(3, false));
    expect(x?.numbers.place).toBe(1);
  }),
);

it.effect("same-day counts on a list not newest first go in listing order at the walk's end", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    yield* library.noteEntries(
      list,
      [
        item("a", 1, { date: "2026-11-01" }),
        item("b", 2, { date: "2026-11-01" }),
        item("old", 3, { date: "2020-01-01" }),
      ],
      1,
      listing(1, true),
    );
    // An older day listed after the 1st counts nothing on such a list.
    expect(yield* countsOf(library)).toEqual({ a: undefined, b: undefined, old: undefined });
    yield* library.fixDays(list);
    expect(yield* countsOf(library)).toEqual({ a: 1, b: 2, old: 1 });
  }),
);

it.effect("a same-day entry found later takes the next count", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, feed, 1);
    yield* library.noteEntries(
      list,
      [item("n1", 1, { date: "2026-11-07" }), item("n2", 2, { date: "2026-11-07" })],
      1,
      listing(1, true),
    );
    yield* library.fixDays(list);
    // A later check: two new rows of the same day at the top, the newer
    // listed first, then the day's known rows and an older day.
    yield* library.noteEntries(
      list,
      [
        item("x", 1, { date: "2026-11-07" }),
        item("y", 2, { date: "2026-11-07" }),
        item("n1", 3),
        item("n2", 4),
        item("z", 5, { date: "2026-11-06" }),
      ],
      2,
      listing(2, true),
    );
    expect(yield* countsOf(library)).toMatchObject({ n1: 2, n2: 1, y: 3, x: 4 });
  }),
);

it.effect("fixDays through a day counts that day and later ones only", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    yield* library.noteEntries(
      list,
      [
        item("a", 1, { date: "2026-11-03" }),
        item("b", 2, { date: "2026-11-02" }),
        item("c", 3, { date: "2026-11-01" }),
      ],
      1,
      listing(1, true),
    );
    woken.length = 0;
    yield* library.fixDays(list, "2026-11-02");
    expect(woken).toEqual([daysKey(list)]);
    expect(yield* countsOf(library)).toEqual({ a: 1, b: 1, c: undefined });
  }),
);

it.effect(
  "a wake for a list's counted day comes only once the change commits, never from a rolled-back one",
  () =>
    Effect.gen(function* () {
      const library = yield* setup;
      yield* library.noteList(list, playlist, 1);
      yield* library.noteEntries(list, [item("a", 1, { date: "2026-11-03" })], 1, listing(1, true));
      const sql = database;
      woken.length = 0;
      const during: Array<string> = [];
      const rolledBack = yield* Effect.exit(
        sql.withTransaction(
          Effect.andThen(
            library.fixDays(list),
            Effect.sync(() => during.push(...woken)).pipe(Effect.andThen(Effect.fail("rollback"))),
          ),
        ),
      );
      expect(rolledBack).toEqual(Exit.fail("rollback"));
      expect(woken).toEqual([]);

      yield* sql.withTransaction(
        Effect.andThen(
          library.fixDays(list),
          Effect.sync(() => during.push(...woken)),
        ),
      );
      expect(during).toEqual([]);
      expect(woken).toEqual([daysKey(list)]);
    }),
);

it.effect("a date an entry probe learns is filled in, and a known number never changes", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    const [a, b] = yield* library.noteEntries(
      list,
      [item("a", 1), item("b", 2, { date: "2026-10-01", siteNumber: "7" })],
      1,
      listing(1, true),
    );
    expect(yield* library.fillEntry(a!.id, { date: "2026-10-01", title: "A" })).toEqual({
      date: { day: "2026-10-01" },
      place: 1,
    });
    expect(yield* library.fillEntry(b!.id, { date: "2026-09-30" })).toEqual({
      site: "7",
      date: { day: "2026-10-01" },
      place: 2,
    });
    yield* library.fixDays(list);
    expect(yield* countsOf(library)).toEqual({ a: 1, b: 2 });
    expect((yield* library.entry(a!.id))?.title).toBe("A");
    expect(yield* library.fillEntry("e_never", { date: "2026-10-01" })).toBeUndefined();
  }),
);

it.effect("a later listing of a changed list never changes the numbers it gave", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    const rows = [
      item("a", 1, { date: "2026-11-01", siteNumber: "1" }),
      item("b", 2, { date: "2026-11-01", siteNumber: "2" }),
      item("c", 3, { date: "2026-11-02", siteNumber: "3" }),
      item("d", 4, { date: "2026-11-03", siteNumber: "4" }),
    ];
    const first = yield* library.noteEntries(list, rows, 1, listing(1, true));
    yield* library.fixDays(list);
    const before = yield* library.entriesOf(list);
    // Reordered, two removed, one inserted at the top, numbers relisted
    // differently by the site.
    yield* library.noteEntries(
      list,
      [
        item("e", 1, { date: "2026-11-01", siteNumber: "1" }),
        item("d", 2, { date: "2026-10-01", siteNumber: "9" }),
        item("b", 3),
      ],
      2,
      listing(2, true),
    );
    yield* library.fixDays(list);
    for (const e of before) expect((yield* library.entry(e.id))?.numbers).toEqual(e.numbers);
    expect(first.map((n) => n.numbers.place)).toEqual([1, 2, 3, 4]);
    expect(yield* placesOf(library)).toMatchObject({ e: 5 });
    expect(
      (yield* library.entriesOf(list, { leadsTo: { site: "fixture", id: "e" } }))[0]?.numbers,
    ).toEqual({ site: "1", date: { day: "2026-11-01", count: 3 }, place: 5 });
  }),
);

it.effect("a list's own entry is the same at every call and takes no number", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    yield* library.noteList(list, playlist, 1);
    const own = yield* library.selfEntry(list);
    expect(yield* library.selfEntry(list)).toBe(own);
    yield* library.noteEntries(list, [item("a", 1)], 2, listing(2, true));
    expect(yield* library.entry(own)).toMatchObject({
      self: true,
      leadsTo: list,
      isList: false,
      numbers: {},
    });
    expect((yield* library.entriesOf(list)).map((e) => [e.leadsTo.id, e.numbers.place])).toEqual([
      ["pl", undefined],
      ["a", 1],
    ]);
    expect((yield* library.listOf(list))?.entries).toBe(1);
  }),
);

it.effect(
  "a list keeps its nested lists and the type it was first delivered under, telling a watch of the list when it takes it; its header follows the latest listing",
  () =>
    Effect.gen(function* () {
      const library = yield* setup;
      const channel: ItemKey = { site: "fixture", id: "ch" };
      expect(yield* library.listOf(channel)).toBeUndefined();
      yield* library.noteList(
        channel,
        { link: "https://fixture.test/ch", kind: "channel", newestFirst: false, title: "Ch" },
        1,
      );
      yield* library.noteEntries(
        channel,
        [nested("videos", 1), nested("shorts", 2), nested("videos", 3)],
        1,
        listing(1, true),
      );
      expect(yield* library.listType(channel)).toBeUndefined();
      const told = () =>
        published.filter((c) => c.type === "item" && c.key === itemKeyOf(channel)).length;
      const before = told();
      yield* library.deliveredUnder(channel, "channels");
      expect(told()).toBe(before + 1);
      yield* library.deliveredUnder(channel, "music");
      expect(told()).toBe(before + 1);
      yield* library.noteList(
        channel,
        { link: "https://fixture.test/ch", kind: "channel", newestFirst: false, total: 2 },
        2,
      );
      expect(yield* library.listOf(channel)).toMatchObject({
        kind: "channel",
        newestFirst: false,
        total: 2,
        title: "Ch",
        libraryType: "channels",
        firstListed: 1,
        entries: 2,
        nested: [
          { site: "fixture", id: "videos" },
          { site: "fixture", id: "shorts" },
        ],
      });
      expect(yield* library.listType(channel)).toBe("channels");
    }),
);

it.effect("entries are found by the item they lead to, by kind and by a range of a number", () =>
  Effect.gen(function* () {
    const library = yield* setup;
    const other: ItemKey = { site: "fixture", id: "other" };
    yield* library.noteList(list, playlist, 1);
    yield* library.noteList(other, { ...playlist, link: "https://fixture.test/list/other" }, 1);
    yield* library.noteEntries(
      list,
      [
        item("a", 1, { date: "2026-11-01", siteNumber: "9" }),
        item("b", 2, { date: "2026-11-02", siteNumber: "10" }),
        item("c", 3, { date: "2026-11-03", siteNumber: "100" }),
        nested("inner", 4),
      ],
      1,
      listing(1, true),
    );
    yield* library.noteEntries(other, [item("b", 1)], 2, listing(2, true));
    const ids = (es: ReadonlyArray<{ readonly leadsTo: ItemKey }>) => es.map((e) => e.leadsTo.id);
    expect(ids(yield* library.entriesOf(list, { number: { by: "place", from: "2" } }))).toEqual([
      "b",
      "c",
    ]);
    expect(
      ids(
        yield* library.entriesOf(list, {
          number: { by: "date", from: "2026-11-01", to: "2026-11-02" },
        }),
      ),
    ).toEqual(["a", "b"]);
    // Site numbers that are numbers compare as numbers: "10" lies between 9 and 10.
    expect(
      ids(yield* library.entriesOf(list, { number: { by: "site", from: "9", to: "10" } })),
    ).toEqual(["a", "b"]);
    expect(ids(yield* library.entriesOf(list, { isList: true }))).toEqual(["inner"]);
    expect(ids(yield* library.entriesOf(list, { isList: false }))).toEqual(["a", "b", "c"]);
    expect(
      (yield* library.entriesLeadingTo({ site: "fixture", id: "b" })).map((e) => e.list.id),
    ).toEqual(["pl", "other"]);
  }),
);

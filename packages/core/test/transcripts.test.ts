// The transcript store on a real database (transcripts.ts): what it keeps,
// which transcript is current, and search through FTS5.  Results are rows
// seeded as Library records them; Library's own use of the store (removal,
// the result record, search through `find`) is tested with Library.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { migrations } from "../src/db.ts";
import { type Line, placedLines } from "../src/media-transcript.ts";
import { folders } from "../src/migrations/folders.ts";
import { type Held, makeTranscripts, onItemsClock, type Outcome } from "../src/transcripts.ts";
import type { Micros } from "../src/time.ts";
import { openFresh } from "./fresh.ts";

const setup = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-transcripts-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openFresh(dir);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const sql = db.sql;
  const store = makeTranscripts(sql);
  // A result of its own item, as Library records one.
  const result = (id: string) =>
    Effect.gen(function* () {
      yield* sql`INSERT INTO library_items (site, id, link) VALUES ('fake', ${id}, ${`https://fake.test/${id}`})`;
      yield* sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type, made, volume, stem)
        VALUES (${id}, 'fake', ${id}, 'video', 0, 'general', 1, 'mount:/', ${id})`;
    });
  // The index agrees with the table (FTS5's integrity check, rank 1,
  // which compares an external-content index with its content).
  const agrees = sql`INSERT INTO library_text (library_text, rank) VALUES ('integrity-check', 1)`;
  return { sql, store, result, agrees };
});

const captions = (lines: ReadonlyArray<Line>, more: Partial<Outcome> = {}): Outcome =>
  ({
    _tag: "made",
    source: "uploaded",
    language: "en",
    inSpokenLanguage: true,
    madeBy: { site: "fake", track: "en", format: "vtt" },
    lines,
    ...more,
  }) as Outcome;
const at = (n: number) => n as Micros;
const hits = (
  store: ReturnType<typeof makeTranscripts>,
  id: string,
  words: string,
  held: Held = {},
) => Effect.map(store.hits([{ id, held }], words), (all) => all.get(id));

// Sorted whole, as Unicode's normal form asks, these marks held the core for minutes.
it.effect("a letter under thousands of marks is kept at once, with the first 30 of them", () =>
  Effect.gen(function* () {
    const { store, result } = yield* setup;
    yield* result("r1");
    const text = `x${"\u0301".repeat(250_000)}${"\u0316".repeat(250_000)} fox`;
    yield* store.record("r1", captions([{ at: 0, end: 1000, text }]), at(1));
    expect(yield* hits(store, "r1", "fox")).toMatchObject({
      top: [{ text: `x${"\u0301".repeat(30)} fox` }],
    });
  }),
);

it.effect(
  "a phrase that runs on past a line break is one hit, marked on both lines, ending with the second",
  () =>
    Effect.gen(function* () {
      const { store, result } = yield* setup;
      yield* result("r1");
      yield* store.record(
        "r1",
        captions([
          { at: 0, end: 2000, text: "the quick brown" },
          { at: 2000, end: 4000, text: "fox jumps" },
        ]),
        at(1),
      );
      expect(yield* hits(store, "r1", '"brown fox"')).toEqual({
        count: 1,
        top: [
          {
            at: 0,
            end: 4000,
            text: "the quick brown fox jumps",
            matches: [
              { from: 10, to: 15 },
              { from: 16, to: 19 },
            ],
          },
        ],
      });
      const said = yield* store.passages("r1", { words: '"brown fox"' });
      expect(said.map((p) => p.record())).toMatchObject([
        {
          text: "the quick brown fox jumps",
          matches: [
            { from: 10, to: 15 },
            { from: 16, to: 19 },
          ],
        },
      ]);
    }),
);

it.effect(
  "a transcript is read and searched as its file holds the item: words said in a stretch cut out aren't found, and those after it have the file's times",
  () =>
    Effect.gen(function* () {
      const { store, result } = yield* setup;
      yield* result("r1");
      yield* store.record(
        "r1",
        captions([
          { at: 0, end: 2000, text: "hello" },
          { at: 10_000, end: 12_000, text: "our sponsor" },
          { at: 30_000, end: 32_000, text: "the fox" },
        ]),
        at(1),
      );
      const held = { kept: [{ from: 0, to: 5000 }, { from: 20_000 }] };
      const read = yield* store.passages("r1", {}, held);
      expect(read.map((p) => p.record())).toMatchObject([
        { at: 0, text: "hello" },
        { at: 15_000, end: 17_000, text: "the fox" },
      ]);
      expect(yield* hits(store, "r1", "sponsor", held)).toBeUndefined();
      expect((yield* hits(store, "r1", "fox", held))!.top).toMatchObject([
        { at: 15_000, text: "the fox", matches: [{ from: 4, to: 7 }] },
      ]);
    }),
);

it.effect(
  "a hit shows the words around its own match, though the line before marks an earlier one",
  () =>
    Effect.gen(function* () {
      const { store, result } = yield* setup;
      yield* result("r1");
      const filler = "word ".repeat(30).trim();
      yield* store.record(
        "r1",
        captions([
          { at: 0, end: 2000, text: `fox ${filler}` },
          { at: 9000, end: 11_000, text: `${filler} fox` },
        ]),
        at(1),
      );
      const top = (yield* hits(store, "r1", "fox"))!.top;
      expect(top.map((h) => h.at)).toEqual([0, 9000]);
      const second = top[1]!;
      expect(second.matches.map((m) => second.text.slice(m.from, m.to))).toContain("fox");
      expect(second.text.endsWith("fox")).toBe(true);
    }),
);

it.effect(
  "an upgrade to a schema that keeps what a person's own files say too carries every transcript over, found by a search as before, its index whole",
  () =>
    Effect.sync(() => {
      const old = new DatabaseSync(":memory:");
      const until = migrations.indexOf(folders);
      for (const s of migrations.slice(0, until).flat()) old.exec(s);
      old.exec(`INSERT INTO library_items (site, id, link) VALUES ('fake', 'a', 'x');
        INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type, made, volume, stem)
          VALUES ('r1', 'fake', 'a', 'video', 0, 'general', 1, 'mount:/', 'a')`);
      const add = old.prepare(`INSERT INTO library_transcripts
        (id, result, source, language, in_spoken_language, made_by, made, current, text, times)
        VALUES (?, 'r1', ?, 'en', 1, '{"track":"en"}', 5, ?, ?, x'0000000001000000')`);
      add.run(7, "uploaded", 1, "a quick fox");
      add.run(9, "automatic", 0, "a slow fox");
      for (const s of folders) old.exec(s);
      expect(
        old
          .prepare("SELECT id, owner, found, source, current, made_by FROM library_transcripts")
          .all(),
      ).toEqual([
        {
          id: 7,
          owner: "r1",
          found: null,
          source: "uploaded",
          current: 1,
          made_by: '{"track":"en"}',
        },
        {
          id: 9,
          owner: "r1",
          found: null,
          source: "automatic",
          current: 0,
          made_by: '{"track":"en"}',
        },
      ]);
      const said = old.prepare("SELECT rowid AS id FROM library_text WHERE library_text MATCH ?");
      expect(said.all("quick")).toEqual([{ id: 7 }]);
      old.exec("PRAGMA foreign_keys = ON; DELETE FROM library_results WHERE id = 'r1'");
      expect(said.all("fox")).toEqual([]);
      old.exec("INSERT INTO library_text (library_text, rank) VALUES ('integrity-check', 1)");
      old.close();
    }),
);

it.effect(
  "the text read first is the sound's own once a person asked for it, else a person's captions before what Arroxy heard, and that before automatic ones; a translation only where nothing else is left",
  () =>
    Effect.gen(function* () {
      const { store, result } = yield* setup;
      yield* result("r1");
      const said = [{ at: 0, end: 1000, text: "hello" }];
      const first = Effect.map(store.of("r1"), (all) => all[0]?.source);
      const heard = (byYou: boolean) =>
        store.heard(
          { result: "r1" },
          captions(said, {
            source: "speech",
            madeBy: { name: "tinyasr", ...(byYou ? { byYou: true } : {}) },
          }) as Extract<Outcome, { _tag: "made" }>,
          at(3),
          undefined,
        );
      yield* store.record("r1", captions(said, { source: "automatic" }), at(4));
      yield* heard(false);
      expect(yield* first).toBe("speech");
      yield* store.record("r1", captions(said), at(2));
      expect(yield* first).toBe("uploaded");
      yield* heard(true);
      expect((yield* store.of("r1"))[0]).toMatchObject({
        source: "speech",
        byYou: true,
        madeWith: "tinyasr",
      });

      const { id } = (yield* store.whole("r1"))!;
      yield* store.translated({ result: "r1" }, id, "uk", ["привіт"], { name: "x" }, at(9));
      expect(yield* store.remove("r1", { source: "uploaded", language: "en" }, false)).toBe(
        "not_made_here",
      );
      expect(yield* store.remove("r1", { source: "speech", language: "en" }, false)).toBe(
        "removed",
      );
      expect(yield* first).toBe("uploaded");
      // The translation outlives what it was made from, and says that it is of an earlier text.
      const translation = (yield* store.of("r1")).find((t) => t.source === "translated");
      expect(translation).toMatchObject({ language: "uk", current: false, earlier: true });
      expect(translation).not.toHaveProperty("of");
    }),
);

it.effect(
  "a translation stands under each line of its text, through a cut and the same captions got again, and parts from it only once the text is another",
  () =>
    Effect.gen(function* () {
      const { store, result, agrees } = yield* setup;
      yield* result("r1");
      const said = [
        { at: 0, end: 1000, text: "hello" },
        { at: 6000, end: 7000, text: "our sponsor" },
        { at: 10_000, end: 11_000, text: "the fox" },
        { at: 11_000, end: 12_000, text: "ran" },
      ];
      yield* store.record("r1", captions(said), at(1));
      const { id } = (yield* store.whole("r1"))!;
      const texts = ["привіт", "наш спонсор", "лисиця", ""];
      const translate = store.translated({ result: "r1" }, id, "uk", texts, { name: "x" }, at(2));
      expect(yield* translate).toBe(true);
      const read = Effect.map(
        store.passages(
          "r1",
          { lines: true, under: "uk" },
          { kept: [{ from: 0, to: 5000 }, { from: 9000 }] },
        ),
        (ps) => ps.flatMap((p) => p.record().lines ?? []),
      );
      const under = [
        { at: 0, end: 1000, text: "hello", under: "привіт" },
        { at: 6000, end: 7000, text: "the fox", under: "лисиця" },
        { at: 7000, end: 8000, text: "ran" },
      ];
      expect(yield* read).toEqual(under);
      yield* store.record("r1", captions(said), at(3));
      expect(yield* read).toEqual(under);

      yield* store.record("r1", captions([...said, { at: 0, end: 1, text: "more" }]), at(4));
      expect((yield* read).some((l) => "under" in l)).toBe(false);
      expect(yield* translate).toBe(false);
      expect((yield* store.of("r1")).map((t) => t.source)).toEqual(["uploaded", "translated"]);
      yield* agrees;
    }),
);

it.effect(
  "words heard in a cut file stand where the video says them, so the file has its own times again",
  () =>
    Effect.sync(() => {
      const kept = [
        { from: 2000, to: 5000 },
        { from: 9000, to: 12_000 },
      ];
      const line = { at: 2500, end: 4000, text: "the fox" };
      const words = [
        { at: 2500, end: 3000, from: 0, to: 3 },
        { at: 3000, end: 4000, from: 4, to: 7 },
      ];
      const [there] = onItemsClock([{ ...line, words }], kept);
      expect(there).toMatchObject({
        at: 4500,
        end: 10_000,
        words: [
          { at: 4500, end: 5000 },
          { at: 9000, end: 10_000 },
        ],
      });
      expect(placedLines([there!], kept)).toEqual([{ ...line, line: 0 }]);
    }),
);

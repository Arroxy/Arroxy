// The usage reports answer across an update (consent.ts): what a core reads
// from the database an earlier release left, and what answers it anew.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { makeConsent } from "../src/consent.ts";
import { openDatabase } from "../src/db.ts";
import { makeHub } from "../src/hub.ts";
import { makeSettings } from "../src/settings.ts";
import { wordsOf } from "../src/uses.ts";

const saved = path.join(import.meta.dirname, "captured", "databases");
// The releases whose question didn't name what was used: a later one's yes covers it.
const releases = ["1.0.0.db", "1.0.1.db"];

// The settings over a release's saved database whose user answered `answer`.
const updated = (release: string, answer: boolean | undefined) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-consent-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const file = path.join(dir, "arroxy.db");
    fs.copyFileSync(path.join(saved, release), file);
    if (answer !== undefined) {
      const db = new DatabaseSync(file);
      db.prepare(
        "INSERT INTO settings_values (key, value, at, revision) VALUES ('usage_reports', ?, 1, 1)",
      ).run(JSON.stringify(answer));
      db.close();
    }
    const db = yield* openDatabase(dir, 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    return makeSettings(db.sql, yield* makeHub);
  });

const consentIn = (place: string) =>
  Effect.gen(function* () {
    const consent = makeConsent({
      region: () => Promise.resolve({ locale: "de", regions: [place], timeZone: undefined }),
      listed: () => [],
    });
    yield* consent.load;
    return consent;
  });
const germany = consentIn("DE");

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(releases)(
  "after an update from %s in a place that asks, an earlier yes lets the earlier reports go and what was used wait for the new answer, a no stays a no, and none is asked everything",
  (release) =>
    Effect.gen(function* () {
      const consent = yield* germany;
      const read = (answer: boolean | undefined) =>
        Effect.gen(function* () {
          const { usageReports: a } = yield* (yield* updated(release, answer)).host;
          return [consent.permit(a), consent.permitMark(a, wordsOf("cli")), consent.notice(a)];
        });
      expect(yield* read(true)).toEqual(["answer", undefined, "ask_uses"]);
      expect(yield* read(false)).toEqual([undefined, undefined, undefined]);
      expect(yield* read(undefined)).toEqual([undefined, undefined, "ask"]);
    }).pipe(Effect.scoped),
);

// 1.1.0's words named what was used, 1.2.0's Arroxy's own asks too, and neither
// what was downloaded.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["1.1.0", "default"],
  ["1.2.0", "answer"],
] as const)(
  "after an update from %s, a yes goes on for all its words named, lets out what later words added only where no question is asked, and is asked or told nothing more anywhere",
  ([release, asks]) =>
    Effect.gen(function* () {
      const { usageReports: yes } = yield* (yield* updated(`${release}.db`, true)).host;
      for (const place of ["DE", "GB", "US"]) {
        const consent = yield* consentIn(place);
        const waits = (by: string) => (place === "DE" && by === "default" ? undefined : by);
        expect(
          {
            reports: consent.permit(yes),
            used: consent.permitMark(yes, wordsOf("cli")),
            failed: consent.permitMark(yes, wordsOf("failed.network")),
            asked: consent.permitMark(yes, wordsOf("star_ask")),
            made: consent.permitMark(yes, wordsOf("made.video")),
            madeOf: consent.permitMark(yes, wordsOf("download_done")),
            notice: consent.notice(yes),
          },
          place,
        ).toEqual({
          reports: "answer",
          used: "answer",
          failed: "answer",
          asked: waits(asks),
          made: waits("default"),
          madeOf: waits("default"),
          notice: undefined,
        });
      }
      // One who hasn't answered is under the place's rule, for these marks too.
      expect((yield* germany).permitMark(undefined, wordsOf("star_ask"))).toBeUndefined();
      expect((yield* consentIn("US")).permitMark(undefined, wordsOf("star_ask"))).toBe("default");
    }).pipe(Effect.scoped),
);

it.effect(
  "the same yes given again after an update is a new answer, which covers all that is counted now, and a dry run of it answers nothing",
  () =>
    Effect.gen(function* () {
      const consent = yield* germany;
      const settings = yield* updated("1.0.1.db", true);
      const yes = (dryRun: boolean) =>
        settings.write(
          [{ ref: { _tag: "setting", key: "usage_reports" }, patch: { value: true } }],
          {
            dryRun,
            who: { device: "", client: "cli" },
            at: 2,
          },
        );
      const uses = Effect.map(settings.host, (h) => [
        consent.permitMark(h.usageReports, wordsOf("cli")),
        consent.permitMark(h.usageReports, wordsOf("made.video")),
      ]);
      expect(yield* yes(true)).toMatchObject({ results: [{ outcome: "changed" }] });
      expect(yield* uses).toEqual([undefined, undefined]);
      expect(yield* yes(false)).toMatchObject({ results: [{ outcome: "changed" }] });
      expect(yield* uses).toEqual(["answer", "answer"]);
      // From here on it is any setting written as it stands.
      expect(yield* yes(false)).toMatchObject({ results: [{ outcome: "unchanged" }] });
    }).pipe(Effect.scoped),
);

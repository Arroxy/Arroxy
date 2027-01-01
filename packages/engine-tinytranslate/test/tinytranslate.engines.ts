// tinytranslate itself, on sentences written for these tests.

import { beforeAll, expect, it } from "vitest";
import { Effect } from "effect";
import type { Translated } from "@arroxy/engine/translator";
import { running, spawner, textEngine, type TextEngine } from "@arroxy/dev/textEngines";
import { tinytranslate } from "../src/tinytranslate.ts";

let engine: TextEngine;
beforeAll(async () => {
  engine = await textEngine("tinytranslate");
});

const translate = (lines: ReadonlyArray<string>, from: string, to: string) => {
  const reports: Array<Translated> = [];
  return tinytranslate(engine.tools, engine.model)
    .translate({
      lines,
      from,
      to,
      report: (t) => Effect.sync(() => void reports.push(t)),
    })
    .pipe(Effect.as(reports), Effect.provide(spawner));
};

it("each line gets its part of the translated sentence, and an empty one stays empty", async () => {
  const reports = await Effect.runPromise(
    translate(
      ["The black cat is sleeping", "on the old sofa in the kitchen.", "", "Good morning!"],
      "en-US",
      "uk",
    ),
  );
  const lines = reports.flatMap((r) => r.lines);
  expect(lines).toHaveLength(4);
  expect(lines[0]).toMatch(/кіт|кішка/iu);
  expect(`${lines[0]} ${lines[1]}`).toMatch(/диван/iu);
  expect(lines[1]).not.toBe("");
  expect(lines[2]).toBe("");
  expect(lines[3]).toMatch(/ранку|ранок/iu);
  expect(reports.at(-1)).toMatchObject({ done: 4, total: 4 });
  expect(running.count).toBe(0);
});

it.runIf(process.env["ARROXY_ENGINES_ALL"] === "1")(
  "each language listed can be translated into and from",
  async () => {
    const languages = Object.keys(engine.model.needs["to"]!).filter((l) => l !== "en");
    expect(languages.length).toBeGreaterThan(75);
    await Effect.runPromise(
      Effect.forEach(
        languages,
        (l) =>
          Effect.gen(function* () {
            const into = (yield* translate(["The water is cold."], "en", l))[0]!.lines[0]!;
            expect(into, l).not.toBe("");
            expect((yield* translate([into], l, "en"))[0]!.lines[0], l).toMatch(/[a-z]/i);
          }),
        { concurrency: 4 },
      ),
    );
  },
);

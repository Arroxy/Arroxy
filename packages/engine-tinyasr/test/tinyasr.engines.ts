// tinyasr itself, on sound the CI makes for it: `sound/<name>.wav` beside the
// engines, spoken by Flite's `slt` voice (engines.yml), 16 kHz, one channel.

import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, expect, it } from "vitest";
import { Effect, Fiber } from "effect";
import type { Line } from "@arroxy/engine/lines";
import type { Heard } from "@arroxy/engine/speech";
import { tempFolder } from "@arroxy/dev/temp";
import { running, spawner, textEngine, type TextEngine } from "@arroxy/dev/textEngines";
import { tinyasr } from "../src/tinyasr.ts";

let engine: TextEngine;
beforeAll(async () => {
  engine = await textEngine("tinyasr");
});

const spoken = (name: string) => {
  const wav = fs.readFileSync(path.join(engine.folder, "sound", `${name}.wav`));
  return wav.subarray(wav.indexOf("data") + 8);
};
const quiet = (seconds: number) => Buffer.alloc(seconds * 32_000);
const soundOf = (...parts: ReadonlyArray<Buffer>) => {
  const file = path.join(tempFolder("sound"), "sound.s16");
  fs.writeFileSync(file, Buffer.concat(parts));
  return file;
};
const hear = (
  sound: string,
  language = "en",
  o: { from?: number; seen?: (h: Heard) => void } = {},
) => {
  const lines: Array<Line> = [];
  return tinyasr(engine.tools, engine.model)
    .hear({
      sound,
      language,
      ...(o.from !== undefined && { from: o.from }),
      report: (h) =>
        Effect.sync(() => {
          lines.push(...h.lines);
          o.seen?.(h);
        }),
    })
    .pipe(Effect.as(lines), Effect.provide(spawner));
};
const wordsOf = (lines: ReadonlyArray<Line>) =>
  lines
    .map((l) => l.text)
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z ]/g, "")
    .split(" ");

it("a spoken sentence comes back as a line of its words, where it was said", async () => {
  const lines = await Effect.runPromise(
    hear(soundOf(quiet(3), spoken("garden"), quiet(2)), "en-US"),
  );
  const words = wordsOf(lines);
  for (const w of ["children", "played", "garden", "rain"]) expect(words).toContain(w);
  expect(Math.abs(lines[0]!.start - 3000)).toBeLessThan(700);
});

it("a stopped hearing ends its process, and goes on with no line lost or twice", async () => {
  const sound = soundOf(spoken("garden"), quiet(4), spoken("train"), quiet(12), spoken("garden"));
  const whole = await Effect.runPromise(hear(sound));
  const first: Array<Line> = [];
  let until = 0;
  const stopped = Effect.gen(function* () {
    let told!: () => void;
    const some = new Promise<void>((resolve) => (told = resolve));
    const f = yield* Effect.forkChild(
      hear(sound, "en", {
        seen: (h) => {
          first.push(...h.lines);
          until = h.until;
          if (first.length > 0) told();
        },
      }),
    );
    yield* Effect.promise(() => some);
    yield* Fiber.interrupt(f);
  });
  await Effect.runPromise(stopped);
  expect(running.count).toBe(0);
  expect(first.length).toBeLessThan(whole.length);
  const rest = await Effect.runPromise(hear(sound, "en", { from: until }));
  const both = [...first, ...rest];
  expect(wordsOf(both)).toEqual(wordsOf(whole));
  // Each where the whole hearing has it, within a step of the engine's or two.
  const off = both.map((l, i) => Math.abs(l.start - whole[i]!.start));
  expect(Math.max(...off)).toBeLessThan(200);
  expect(both.filter((l, i) => l.end > (both[i + 1]?.start ?? Infinity))).toEqual([]);
});

it("the language spoken is guessed among those asked about", async () => {
  const guess = (sound: string) =>
    Effect.runPromise(
      tinyasr(engine.tools, engine.model)
        .guess({
          sound,
          among: ["uk", "de", "en", "ckb"],
        })
        .pipe(Effect.provide(spawner)),
    );
  expect(await guess(soundOf(quiet(65), spoken("garden"), spoken("train")))).toMatchObject({
    language: "en",
  });
  expect(await guess(soundOf(quiet(5)))).toBeUndefined();
});

it("a damaged model is told apart from a crash, so it can be got again", async () => {
  const folder = tempFolder("damaged");
  for (const f of tinyasr(engine.tools, engine.model).files("en")!)
    fs.writeFileSync(
      path.join(folder, f),
      fs.readFileSync(path.join(engine.model.folder, f)).subarray(0, 1_000_000),
    );
  const e = await Effect.runPromise(
    tinyasr(engine.tools, { ...engine.model, folder })
      .hear({ sound: soundOf(quiet(1)), language: "en", report: () => Effect.void })
      .pipe(Effect.flip, Effect.provide(spawner)),
  );
  expect(e).toMatchObject({ why: "model" });
});

// Every language of the list, where the machine has every model.
it.runIf(process.env["ARROXY_ENGINES_ALL"] === "1")(
  "each language listed is one its model knows",
  async () => {
    const sound = soundOf(quiet(1));
    const languages = Object.keys(engine.model.needs["hear"]!);
    expect(languages.length).toBeGreaterThan(80);
    await Effect.runPromise(Effect.forEach(languages, (l) => hear(sound, l), { concurrency: 4 }));
  },
);

// How a hearing ends when its process doesn't do its work, and the lines made
// from its words, with a process the test plays.

import { expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Sink, Stream } from "effect";
import { TestClock } from "effect/testing";
import { linesOf, type Word } from "@arroxy/engine/lines";
import { SILENT_MINUTES } from "@arroxy/engine/textProgram";
import { Spawner } from "@arroxy/engine/values";
import { tinyasr } from "../src/tinyasr.ts";

const program = (
  says: Stream.Stream<string>,
  stderr: ReadonlyArray<string>,
  exit: Effect.Effect<number>,
) => {
  const p = { runs: false };
  const layer = Layer.succeed(Spawner, {
    spawn: () =>
      Effect.acquireRelease(
        Effect.sync(() => {
          p.runs = true;
          return { stdin: Sink.drain, stdout: says, stderr: Stream.fromIterable(stderr), exit };
        }),
        () => Effect.sync(() => void (p.runs = false)),
      ),
  });
  return { p, layer };
};
const tools = {
  runtime: { tool: "js-runtime", version: "24", dir: "/", files: { node: "/node" } },
  program: { dir: "/", files: { program: "/program.mjs", wasm: "/tinyasr.wasm" } },
} as const;
const model = { folder: "/", needs: { hear: { en: { pack: "en.gz" } } } };
const hear = tinyasr(tools, model).hear({
  sound: "/sound",
  language: "en-US",
  report: () => Effect.void,
});

it.effect("a process that ends in the middle fails the hearing with what it last said", () =>
  Effect.gen(function* () {
    const { layer } = program(
      Stream.make('{"told":{"words":[],"until":10000,"length":60000}}'),
      ["RuntimeError: unreachable"],
      Effect.succeed(1),
    );
    const e = yield* Effect.flip(hear.pipe(Effect.provide(layer)));
    expect(e).toMatchObject({ _tag: "text_engine_error", why: "crashed" });
    expect(e).toHaveProperty("raw", expect.stringContaining("unreachable"));
  }),
);

it.effect("a process that says nothing for minutes is stopped, and the hearing fails", () =>
  Effect.gen(function* () {
    const { p, layer } = program(Stream.never, [], Effect.never);
    const f = yield* Effect.forkChild(hear.pipe(Effect.provide(layer), Effect.exit));
    yield* TestClock.adjust(`${SILENT_MINUTES - 1} minutes`);
    expect(p.runs).toBe(true);
    yield* TestClock.adjust("1 minute");
    const exit = yield* Fiber.join(f);
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain("silent");
    expect(p.runs).toBe(false);
  }),
);

// Each word takes 300 ms, and `|` is a pause of a second.
const said = (text: string): ReadonlyArray<Word> => {
  let at = 0;
  return text.split(" ").flatMap((t) => {
    if (t === "|") {
      at += 1000;
      return [];
    }
    const w = { text: t, start: at, end: at + 300 };
    at += 300;
    return [w];
  });
};
const chinese: ReadonlyArray<Word> = [
  ..."今天天气很好我们一起去公园散步然后回家吃饭晚上再看一部有意思的电影明天早上还要去学校上课所以不能睡得太晚",
].map((text, i) => ({
  text,
  start: i * 100,
  end: i * 100 + 100,
  ...(i > 0 && { joins: true as const }),
}));

it("a line ends with its sentence or at a pause", () => {
  expect(linesOf(said("It rains. We stay | at home"), "en", 9000).map((l) => l.text)).toEqual([
    "It rains.",
    "We stay",
    "at home",
  ]);
});

it("a sentence too long for two rows is cut, sooner after a comma", () => {
  const words = said(
    "When the rain had finally stopped after three days, the children ran out into the garden to play",
  );
  expect(linesOf(words, "en", 9000).map((l) => l.text)).toEqual([
    "When the rain had finally stopped after three days,",
    "the children ran out into the garden to play",
  ]);
});

it("a long Chinese sentence is cut between words, though each letter comes by itself", () => {
  const lines = linesOf(chinese, "zh", 9000).map((l) => l.text);
  expect(lines.length).toBeGreaterThan(1);
  expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(42);
  const whole = new Intl.Segmenter("zh", { granularity: "word" }).segment(lines.join(""));
  const words = new Set(Array.from(whole, (s) => s.index));
  const starts = lines.map((_, i) => lines.slice(0, i).join("").length);
  expect(starts.filter((at) => !words.has(at))).toEqual([]);
});

it("a short line stays a second, but never over what is said next", () => {
  const yes = [{ text: "Yes.", start: 100, end: 400 }];
  const no = { text: "No.", start: 700, end: 900 };
  expect(linesOf([...yes, no], "en", 5000).map((l) => l.end)).toEqual([700, 1700]);
  expect(linesOf(yes, "en", 880)[0]!.end).toBe(880);
});

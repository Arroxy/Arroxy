import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { TestSpecification } from "vitest/node";
import config, { listedFirst, slowestFirst } from "../vitest.config.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

// A file as the sequencer gets it: its path and its project's group, with
// only what the sequencer reads of a `TestSpecification`.
const spec = (file: string, groupOrder = 0) =>
  ({
    moduleId: path.join(root, file),
    project: { name: "p", config: { root, isolate: true, sequence: { groupOrder } } },
  }) as unknown as TestSpecification;
const names = (specs: ReadonlyArray<{ moduleId: string }>) =>
  specs.map((s) => path.relative(root, s.moduleId).replaceAll("\\", "/"));

it("the listed files come first, in the list's order, each within its own group, and the rest in the order they came", () => {
  const specs = [
    spec("b.test.ts"),
    spec("slow-screen.test.ts", 1),
    spec("slow.test.ts"),
    spec("a.test.ts"),
    spec("screen.test.ts", 1),
    spec("slower.test.ts"),
  ];
  const list = ["slow-screen.test.ts", "slower.test.ts", "slow.test.ts"];
  expect(names(listedFirst(specs, list))).toEqual([
    "slower.test.ts",
    "slow.test.ts",
    "b.test.ts",
    "a.test.ts",
    "slow-screen.test.ts",
    "screen.test.ts",
  ]);
});

// The run's own sequencer, on the checkout's files, as vitest makes it from
// the config with or without `--sequence.shuffle --sequence.seed=<n>`.
const sorted = async (sequence: { shuffle: boolean; seed: number }) => {
  const Sequencer = config.test!.sequence!.sequencer!;
  const ctx = { config: { sequence }, cache: { getTestSpecificationResult: () => undefined } };
  const files = ["scripts/headroom.test.ts", ...slowestFirst.slice(0, 5), "scripts/red.test.ts"];
  return names(await new Sequencer(ctx as never).sort(files.map((f) => spec(f))));
};

it("a run starts the slowest files first, and a run that shuffles takes the order its seed picks instead", async () => {
  expect((await sorted({ shuffle: false, seed: 1 })).slice(0, 5)).toEqual(slowestFirst.slice(0, 5));
  const one = await sorted({ shuffle: true, seed: 1 });
  expect(await sorted({ shuffle: true, seed: 1 })).toEqual(one);
  expect(await sorted({ shuffle: true, seed: 2 })).not.toEqual(one);
  expect(one.slice(0, 5)).not.toEqual(slowestFirst.slice(0, 5));
});

it("every file vitest.config.ts starts first is one of the checkout's test files", () => {
  expect(slowestFirst.filter((f) => !existsSync(path.join(root, f)))).toEqual([]);
});

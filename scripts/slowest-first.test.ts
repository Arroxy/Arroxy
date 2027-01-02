import { existsSync, globSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { TestSpecification } from "vitest/node";
import config, { listedFirst, slowestFirst } from "../vitest.config.ts";
import { secondsOf } from "./shares.ts";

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

it("a run starts the slowest files first", async () => {
  // The run's own sequencer, on the checkout's files, as vitest makes it from the config.
  const Sequencer = config.test!.sequence!.sequencer!;
  const ctx = {
    config: { sequence: { shuffle: false, seed: 1 } },
    cache: { getTestSpecificationResult: () => undefined },
  };
  const files = ["scripts/headroom.test.ts", ...slowestFirst.slice(0, 5), "scripts/red.test.ts"];
  const sorted = await new Sequencer(ctx as never).sort(files.map((f) => spec(f)));
  expect(names(sorted).slice(0, 5)).toEqual(slowestFirst.slice(0, 5));
});

it("jobs that split a run take each test file exactly once between them, and about as long as each other", async () => {
  const Sequencer = config.test!.sequence!.sequencer!;
  const files = ["packages/*/test/**/*.test.ts", "scripts/**/*.test.ts"].flatMap((g) =>
    globSync(g, { cwd: root }).map((f) => f.replaceAll("\\", "/")),
  );
  const parts = await Promise.all(
    [1, 2, 3].map(async (index) => {
      // Each job finds the files for itself, in an order of its own.
      const found = index === 2 ? files.toReversed() : files;
      const ctx = { config: { shard: { index, count: 3 } } };
      return names(await new Sequencer(ctx as never).shard(found.map((f) => spec(f))));
    }),
  );
  expect(parts.flat().toSorted()).toEqual(files.toSorted());
  const times = parts.map((p) => p.reduce((t, f) => t + secondsOf(f), 0));
  expect(Math.max(...times) / Math.min(...times)).toBeLessThan(1.1);
});

it("every file vitest.config.ts starts first is one of the checkout's test files", () => {
  expect(slowestFirst.filter((f) => !existsSync(path.join(root, f)))).toEqual([]);
});

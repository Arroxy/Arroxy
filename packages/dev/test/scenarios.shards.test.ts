// The scenarios are reached by test files that share the list (`scenarios.shared.ts`):
// a scenario no file reaches, or one two files reach, would go unnoticed otherwise.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { scenarios } from "../src/scenarios.ts";
import { SHARDS, scenariosOfPart } from "./scenarios.shared.ts";

it("every scenario is reached by exactly one test file, and each part of the list by exactly one", () => {
  const dir = import.meta.dirname;
  const partsReached = fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".test.ts"))
    .flatMap((f) => {
      // A call in a comment reaches nothing.
      const code = fs
        .readFileSync(path.join(dir, f), "utf8")
        .replace(/\/\*[^]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      return [...code.matchAll(/\bscenariosOfPart\((\d+)\)/g)].map((m) => Number(m[1]));
    })
    .toSorted((a, b) => a - b);
  expect(partsReached).toEqual(Array.from({ length: SHARDS }, (_, part) => part));

  const reached = partsReached.flatMap(scenariosOfPart);
  expect(reached.toSorted()).toEqual(Object.keys(scenarios).toSorted());
});

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { RECIPE_CODE, WRITES_NO_BYTES } from "./inputs.ts";

const root = path.resolve(import.meta.dirname, "../..");

// A file's name changes with the code in RECIPE_CODE only, so code that
// writes bytes moved to a module outside it would let a publish take an
// old file for one that now builds to other bytes.
it("the recipe holds every module of the repository its code imports, but those that write no bytes", () => {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(path.join(root, file), "utf8");
    for (const m of text.matchAll(/from "(\.\.?\/[^"]+)"/g))
      // Paths from the root with `/`, as RECIPE_CODE gives them, on any OS.
      visit(path.posix.join(path.posix.dirname(file), m[1]!));
  };
  for (const file of RECIPE_CODE) visit(file);
  expect(
    [...seen].filter((f) => !RECIPE_CODE.includes(f) && WRITES_NO_BYTES[f] === undefined),
  ).toEqual([]);
});

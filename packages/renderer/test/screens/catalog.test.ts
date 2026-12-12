// The window the app ships holds no catalog page and none of a dev
// scenario's names.
// Shows: no screen folder.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, inject, test } from "vitest";

test("the window the app ships holds no screen catalog", () => {
  const shipped = inject("rendererBuild");
  const files = readdirSync(shipped, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => path.join(f.parentPath, f.name));
  expect(files.map((f) => path.relative(shipped, f))).toContain("index.html");
  expect(files.filter((f) => f.endsWith("catalog.html"))).toEqual([]);
  // A dev scenario's name.
  expect(files.filter((f) => /item-question/.test(readFileSync(f, "latin1")))).toEqual([]);
});

// How many tests start the real app, a table of cases counted as one.
import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const packages = new URL("../../", import.meta.url);
const count = (files: string) => {
  const found = globSync(`*/test/**/*.${files}.test.ts`, { cwd: packages });
  return found.flatMap((f) => [
    ...readFileSync(new URL(f.replaceAll("\\", "/"), packages), "utf8").matchAll(
      /^\s*(?:test|it)(?:\.\w+)*\(/gm,
    ),
  ]).length;
};

// Each starts the app, or installs it, among the slowest of all, and one false
// failure stops every change that lands with it.
it.each([
  ["open the app's real window", "journey", 43],
  // One that guards the update from an older release may raise it, with the maintainer's yes.
  ["install, update or remove the packaged app", "package", 19],
])(
  "the tests that %s are at most as many as agreed: a new one takes the place of one that guards less",
  (_, files, most) => {
    expect(count(files)).toBeGreaterThan(0);
    expect(count(files)).toBeLessThanOrEqual(most);
  },
);

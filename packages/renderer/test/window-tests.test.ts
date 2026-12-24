// What every window test (screens/) keeps to.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const folder = new URL("./screens/", import.meta.url);
const files = readdirSync(folder)
  .filter((f) => f.endsWith(".ts"))
  .map((name) => ({ name, text: readFileSync(new URL(name, folder), "utf8") }));

// Each starts a core, a site and a browser, and one false failure stops every
// change that lands with it, so they hold the everyday jobs alone.
const MOST = 64;

it("the window tests are at most 64, beside the pseudo-locale walks and those on the real tools: a new one takes the place of one that guards less", () => {
  const tests = files
    .filter((f) => f.name.endsWith(".test.ts") && !f.name.endsWith(".tools.test.ts"))
    .flatMap((f) => [...f.text.matchAll(/^\s*(?:test|it)(?:\.\w+)*\(/gm)]);
  expect(tests.length).toBeGreaterThan(0);
  expect(tests.length).toBeLessThanOrEqual(MOST);
});

// `expect(await row.count())` reads the window once, before a change on its
// way has drawn; `await expect(row).toHaveCount(…)` waits for it.
const once =
  /\bexpect\(\s*await [^;]*?\.(?:count|textContent|innerText|is[A-Z]\w+|inputValue|getAttribute)\([^()]*\),?\s*\)\s*\./g;

it("no window test's `expect` reads a count, a text or a state of the window once: it waits for what the window comes to show", () => {
  expect(`expect(await rows(p).count()).toBe(1);`).toMatch(once);
  const read = files.flatMap((f) => [...f.text.matchAll(once)].map((m) => `${f.name}: ${m[0]}`));
  expect(read).toEqual([]);
});

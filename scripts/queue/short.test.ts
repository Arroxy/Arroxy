import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { OUT_OF_REACH, shortFor } from "./short.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

it("a stack gets the short check only when the app can read none of the files it changed, and the full suite when one is unlisted or none was found", () => {
  expect(shortFor(["README.md", "docs/readme/list-dark.webp"]).short).toBe(true);
  expect(shortFor(["README.md", "packages/core/src/tasks.ts"])).toEqual({
    short: false,
    why: "the full suite runs: the app may read packages/core/src/tasks.ts",
  });
  // A name that only begins like a listed one, and a package's own README.
  expect(shortFor(["README.md.ts"]).short).toBe(false);
  expect(shortFor(["packages/renderer/README.md"]).short).toBe(false);
  expect(shortFor([]).short).toBe(false);
});

it("no shipped code, package build, CI step or release script names a file the short check lets through", () => {
  const shipped = globSync(
    [
      "packages/*/{src,package,assets}/**/*.{ts,tsx,mts,js,mjs,json,html,css,yml}",
      ".github/**/*.{yml,mjs}",
      ".forgejo/workflows/*.yml",
      "scripts/{ci-,release-}*.{sh,ts}",
    ],
    { cwd: root },
  ).filter((f) => !f.includes("node_modules") && !f.endsWith(".test.ts"));
  expect(shipped.length).toBeGreaterThan(200);
  const named = shipped.flatMap((f) => {
    // Without comments, which cite documents, and links, which open a page on the web.
    const text = readFileSync(join(root, f), "utf8")
      .replace(/https?:\/\/[^\s"'`)]+/g, "")
      .replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, "")
      .replace(/(^|\s)(?:\/\/|#).*$/gm, "$1");
    // At the root: a folder's own README is another file.
    return OUT_OF_REACH.filter((o) =>
      new RegExp(`(?<![\\w-])(?<![\\w-]/)${o.replace(/\./g, "\\.")}`).test(text),
    ).map((o) => `${f}: ${o}`);
  });
  expect(named).toEqual([]);
  for (const o of OUT_OF_REACH) expect(existsSync(join(root, o)), o).toBe(true);
});

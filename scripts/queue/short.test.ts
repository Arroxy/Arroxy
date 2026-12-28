import { existsSync, globSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { OUT_OF_REACH, outOfReach, shortFor } from "./short.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

it("a stack gets the short check only when the app can read none of the files it changed, and the full suite when one is unlisted or none was found", () => {
  expect(shortFor(["README.md", "docs/readme/list-dark.webp"]).short).toBe(true);
  expect(shortFor(["README.md", "packages/core/src/tasks.ts"])).toEqual({
    short: false,
    why: "the full suite runs: the app may read packages/core/src/tasks.ts",
  });
  // What takes the README's pictures, but not what Vite's config reads beside it.
  expect(shortFor(["README.md", "packages/renderer/dev/readme.ts"]).short).toBe(true);
  expect(shortFor(["packages/renderer/dev/core.ts"]).short).toBe(false);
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

it("no code the short check doesn't let through imports a file it does", () => {
  const code = globSync(["packages/**/*.{ts,tsx,mts,js,mjs,cjs}", "scripts/**/*.{ts,mjs}"], {
    cwd: root,
    exclude: (f) => /(?:^|[\\/])(?:node_modules|dist)$/.test(f),
  })
    .map((f) => f.replaceAll("\\", "/"))
    // A test that reads such a file runs in the short check too (join-tests.ts, `readersIn`).
    .filter((f) => !outOfReach(f) && !/\.test\.tsx?$/.test(f));
  expect(code.length).toBeGreaterThan(500);
  const importing = code.flatMap((f) =>
    [
      ...readFileSync(join(root, f), "utf8").matchAll(
        /(?:\bfrom|\bimport|\bimport\(|\brequire\(|\bnew URL\()\s*["'](\.{1,2}\/[^"']+)["']/g,
      ),
    ]
      .map(([, to]) => posix.join(posix.dirname(f), to!))
      .filter((to) => outOfReach(to) || outOfReach(`${to}.ts`))
      .map((to) => `${f}: ${to}`),
  );
  expect(importing).toEqual([]);
});

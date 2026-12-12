// What a test's title keeps of its row's value: a check that selects tests by
// name (`-t`, a flake check's pattern, a person's) matches only a title that
// keeps all of it, and rows that differ late in a long value keep titles of
// their own.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { expect, it } from "vitest";

// A value far past any limit a setting could plausibly keep.
const long = `a row's name, ${"far longer than the forty characters vitest keeps by default, ".repeat(8)}end`;

// Bug: vitest cut an interpolated `$name` at 40 characters, so a pattern
// written from a row's full value matched no test, and rows that differed
// after their 40th character shared one title.
it("a row's full title selects it with -t, whatever the length of the value its $name interpolates", () => {
  // Beside this file, so the nested run finds the packages `vitest` and the root config.
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, ".titles-"));
  try {
    // The root config's own test options, but for the file it picks and its
    // projects and global setups; hand-written case file.
    fs.writeFileSync(
      path.join(dir, "vitest.config.ts"),
      `import { defineConfig } from "vitest/config";
import root from ${JSON.stringify(path.join(import.meta.dirname, "../vitest.config.ts"))};

const { projects: _projects, globalSetup: _globalSetup, ...options } = root.test ?? {};

export default defineConfig({
  test: { ...options, root: import.meta.dirname, include: ["titles.case.ts"] },
});
`,
    );
    fs.writeFileSync(
      path.join(dir, "titles.case.ts"),
      `import { expect, it } from "vitest";

it.each([{ name: ${JSON.stringify(long)} }])("row $name", ({ name }) => {
  expect(name).toHaveLength(${long.length});
});
`,
    );
    const report = path.join(dir, "report.json");
    const run = spawnSync(
      process.execPath,
      [
        path.join(
          path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
          "vitest.mjs",
        ),
        "run",
        "--config",
        path.join(dir, "vitest.config.ts"),
        "--reporter=json",
        `--outputFile=${report}`,
        "-t",
        `row ${long}`,
      ],
      { encoding: "utf8", timeout: 25_000 },
    );
    expect(fs.existsSync(report), run.stderr).toBe(true);
    const { numPassedTests } = JSON.parse(fs.readFileSync(report, "utf8")) as {
      numPassedTests: number;
    };
    expect(numPassedTests).toBe(1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

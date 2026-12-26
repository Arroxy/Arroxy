import { describe, expect, it } from "vitest";
import { liftedQuarantines } from "./quarantine-lift.ts";

const WHY =
  "// quarantine: on Windows only, where it failed in two queue runs; not told apart yet.";
const skipped = (name: string, condition = 'process.platform === "win32"') =>
  `${WHY}\ntest.skipIf(${condition})(\n  "${name}",\n  async () => {\n    await run();\n  },\n);\n`;
const lifted = (name: string) => `test("${name}", async () => {\n  await run();\n});\n`;

describe("the quarantines a test file loses", () => {
  it("name no runner for a condition that isn't one platform, so the join can't prove it on the wrong one, and no test for a name the new file doesn't hold or isn't plain", () => {
    for (const condition of [
      'process.platform !== "win32"',
      'process.platform === "win32" && isCi()',
    ])
      expect(
        liftedQuarantines("a.test.ts", skipped("y", condition), lifted("y")).map((l) => l.runner),
      ).toEqual(["unknown"]);
    expect(
      liftedQuarantines(
        "a.test.ts",
        `// quarantine: x.\ndescribe.skipIf(process.platform === "win32")("suite", () => {});\n`,
        `describe("suite", () => {});\n`,
      ),
    ).toEqual([{ file: "a.test.ts", name: "suite", runner: "windows" }]);
    // Renamed in the lift: `-t` of the old name would run no test, and pass.
    expect(liftedQuarantines("a.test.ts", skipped("old"), lifted("new"))).toEqual([
      { file: "a.test.ts", runner: "windows" },
    ]);
    expect(
      liftedQuarantines(
        "a.test.ts",
        `// quarantine: x.\nit.skip(\`lists \${n} items\`, () => {});\n`,
        `it("lists", () => {});\n`,
      ),
    ).toEqual([{ file: "a.test.ts", runner: "docker" }]);
  });

  it("are none for a test deleted with its quarantine, where no test left could be it renamed", () => {
    const other = lifted("other");
    expect(liftedQuarantines("a.test.ts", `${skipped("old")}${other}`, other)).toEqual([]);
    expect(
      liftedQuarantines("a.test.ts", `${skipped("old")}${other}`, `${other}${lifted("new")}`),
    ).toEqual([{ file: "a.test.ts", runner: "windows" }]);
  });

  it("are none for a quarantine kept or moved in the file, or a file that isn't a test", () => {
    expect(liftedQuarantines("a.test.ts", skipped("y"), `// other\n${skipped("y")}`)).toEqual([]);
    expect(liftedQuarantines("a.test.ts", `const a = 1;\n`, skipped("y"))).toEqual([]);
    expect(liftedQuarantines("docs/notes.md", skipped("y"), "")).toEqual([]);
    expect(
      liftedQuarantines(
        "a.test.ts",
        `test.skipIf(process.platform === "win32")("y", () => {});`,
        "",
      ),
    ).toEqual([]);
  });
});

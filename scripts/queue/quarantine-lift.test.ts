import { describe, expect, it } from "vitest";
import { asPattern, liftedQuarantines } from "./quarantine-lift.ts";

// Hand-written, modeled on the Profiles test's Windows quarantine and the commit that lifted it:
// the comment above `test.skipIf`, the test's name on a line of its own under prettier's fold.
const NAME = "Profiles shows on a core that sends no profiles, listing none and saying so";
const WHY =
  "// quarantine: on Windows only, where it failed in two queue runs; not told apart yet.";
const skipped = (name: string, condition = 'process.platform === "win32"') =>
  `${WHY}\ntest.skipIf(${condition})(\n  "${name}",\n  async () => {\n    await run();\n  },\n);\n`;
const lifted = (name: string) => `test("${name}", async () => {\n  await run();\n});\n`;
const FILE = "packages/renderer/test/screens/profiles.test.ts";

describe("the quarantines a test file loses", () => {
  it("are each comment the file no longer has, with the test and runner kind of the skip under it in the old file, though the name sits on a line the change doesn't touch", () => {
    expect(liftedQuarantines(FILE, skipped(NAME), lifted(NAME))).toEqual([
      { file: FILE, name: NAME, runner: "windows" },
    ]);
    expect(
      liftedQuarantines(
        "a.test.ts",
        `// quarantine: on macOS.\nit.skipIf(process.platform === 'darwin')('opens a file', () => {});\n`,
        `it('opens a file', () => {});\n`,
      ),
    ).toEqual([{ file: "a.test.ts", name: "opens a file", runner: "macos" }]);
  });

  it("are on Linux's runner for a skip with no platform or the Linux one, and each of two in a file is its own", () => {
    const before = `// quarantine: one.\nit.skip('merges', () => {});\n// quarantine: two.\n${skipped("lists").replace(WHY + "\n", "")}`;
    const after = `it('merges', () => {});\ntest('lists', () => {});\n`;
    expect(liftedQuarantines("a.test.ts", before, after)).toEqual([
      { file: "a.test.ts", name: "merges", runner: "docker" },
      { file: "a.test.ts", name: "lists", runner: "windows" },
    ]);
    expect(
      liftedQuarantines(
        "a.test.ts",
        `// quarantine: x.\ntest.skipIf(process.platform === "linux")("y", () => {});\n`,
        `test("y", () => {});\n`,
      ).map((l) => l.runner),
    ).toEqual(["docker"]);
  });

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

  it("are none when the comment is only reworded over a test the file still skips, and a bare `windows` condition is Windows'", () => {
    const reworded = skipped(NAME).replace(
      "on Windows only, where it failed",
      "on Windows only, still failing",
    );
    expect(liftedQuarantines(FILE, skipped(NAME), reworded)).toEqual([]);
    expect(liftedQuarantines("a.test.ts", skipped("y", "windows"), lifted("y"))).toEqual([
      { file: "a.test.ts", name: "y", runner: "windows" },
    ]);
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

  it("are given to manual.yml as a pattern its -t reads literally, several as alternatives", () => {
    expect(asPattern(["lists (1) done.download [x]", "b"])).toBe(
      "lists \\(1\\) done\\.download \\[x\\]|b",
    );
  });
});

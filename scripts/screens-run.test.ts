import { describe, expect, it } from "vitest";
import { failingFiles, LINUX, planRows, redText, WINDOWS } from "./screens-run.ts";

describe("the full screens run", () => {
  it("runs on the systems it is asked for, Linux when asked for none", () => {
    expect(planRows("both")).toEqual([LINUX, WINDOWS]);
    expect(planRows("windows")).toEqual([WINDOWS]);
    expect(planRows("linux")).toEqual([LINUX]);
    expect(planRows(undefined)).toEqual([LINUX]);
  });

  it("names the files that failed, twelve at most, or says to read the run when its log names none", () => {
    const files = Array.from({ length: 14 }, (_, i) => `f${i}.test.ts`);
    expect(redText(files)).toBe(`failed: ${files.slice(0, 12).join(", ")} and 2 more`);
    expect(redText([])).toBe("failed: no failing test in its log: read the run");
  });

  it("reads the failing test files from vitest's log, each once", () => {
    // Hand-written, modeled on vitest 5.0.5's default reporter, whose Failed Tests
    // section heads each failure ` FAIL  |<project>| <file> > <test>` on a terminal,
    // coloured, and ` FAIL  <project>  <file> > <test>` in a CI job's log.
    const log = [
      " ✓ |screens| packages/renderer/test/screens/fonts.test.ts (5 tests) 4211ms",
      " ❯ |screens| packages/renderer/test/screens/finished.test.ts (14 tests | 1 failed) 61022ms",
      " FAIL  |screens| packages/renderer/test/screens/finished.test.ts > Clear finished…, confirmed",
      " FAIL  |screens| packages/renderer/test/screens/finished.test.ts > another",
      "\u001b[31m FAIL \u001b[39m |screens| packages/renderer/test/screens/queue.test.ts > a selection's bar",
      " FAIL  in process  scripts/land.test.ts > lands",
    ].join("\n");
    expect(failingFiles(log)).toEqual([
      "packages/renderer/test/screens/finished.test.ts",
      "packages/renderer/test/screens/queue.test.ts",
      "scripts/land.test.ts",
    ]);
  });
});

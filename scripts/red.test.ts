import { describe, expect, it } from "vitest";
import { outcome, resolveSpec, verdict } from "./red.ts";

type Result = { readonly name: string; readonly status: string; readonly failure?: string };
const report = (tests: ReadonlyArray<Result>, message?: string) =>
  outcome({
    testResults: [
      {
        ...(message === undefined ? {} : { message }),
        assertionResults: tests.map((t) => ({
          title: t.name,
          fullName: `the queue ${t.name}`,
          status: t.status,
          failureMessages: t.failure === undefined ? [] : [t.failure],
        })),
      },
    ],
  });
const fixed = { name: "holds a task", status: "passed" };

describe("verdict", () => {
  it("holds when a test that fails at the base passes here", () => {
    const red = report([{ name: "holds a task", status: "failed", failure: "expected 1 to be 2" }]);
    const { code, lines } = verdict(red, report([fixed]));
    expect(code).toBe(0);
    expect(lines.at(-1)).toBe(
      'proof holds: red without the fix, green with it: "the queue holds a task"',
    );
  });

  it("is inconclusive when the file fails to load or collect at the base", () => {
    expect(verdict(report([], "Cannot find module '../src/new.ts'"), report([fixed])).code).toBe(2);
    expect(
      verdict(report([{ name: "x", status: "failed" }], "Error in afterAll"), report([fixed])).code,
    ).toBe(2);
  });

  it("is inconclusive when the base couldn't run the test at all", () => {
    expect(verdict("pnpm install failed", report([fixed])).code).toBe(2);
  });

  it("is inconclusive when the base failed for a missing file or export", () => {
    for (const failure of [
      "Error: ENOENT: no such file or directory, open 'fixtures/new.json'",
      "SyntaxError: The requested module '../src/x.ts' does not provide an export named 'y'",
      "TypeError: (0 , __vite_ssr_import_1__.newHelper) is not a function",
    ]) {
      const red = report([{ name: "holds a task", status: "failed", failure }]);
      expect(verdict(red, report([fixed])).code).toBe(2);
    }
  });

  it("doesn't count a test that failed at the base unless it passes here", () => {
    const red = report([
      { name: "holds a task", status: "passed" },
      { name: "an unrelated one", status: "failed", failure: "boom" },
    ]);
    expect(verdict(red, report([fixed])).code).toBe(1);
  });
});

describe("resolveSpec", () => {
  const files = new Set([
    "packages/fixture-site/src/site.ts",
    "packages/fixture-site/src/index.ts",
    "packages/engine/src/main.ts",
    "packages/core/test/helper.ts",
  ]);
  const manifests: Record<string, unknown> = {
    "fixture-site": { exports: { "./*": "./src/*.ts" } },
    engine: { exports: { ".": "./src/main.ts", "./*": "./src/*.ts" } },
  };
  const resolve = (from: string, spec: string) =>
    resolveSpec(
      from,
      spec,
      (p) => files.has(p),
      (dir) => manifests[dir],
    );

  it("resolves relative, subpath and bare package imports", () => {
    expect(resolve("packages/core/test/a.test.ts", "./helper.ts")).toBe(
      "packages/core/test/helper.ts",
    );
    expect(resolve("packages/core/test/a.test.ts", "@arroxy/fixture-site/site")).toBe(
      "packages/fixture-site/src/site.ts",
    );
    expect(resolve("packages/core/test/a.test.ts", "@arroxy/engine")).toBe(
      "packages/engine/src/main.ts",
    );
    expect(resolve("packages/core/test/a.test.ts", "@arroxy/fixture-site")).toBe(
      "packages/fixture-site/src/index.ts",
    );
    expect(resolve("packages/core/test/a.test.ts", "effect")).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { pickNext } from "./git.ts";
import {
  compareFile,
  explain,
  type FileChange,
  type Finding,
  parseTests,
  pickBase,
  unnamed,
  watched,
} from "./tests-removed.ts";

const A = "packages/core/test/a.test.ts";
const B = "packages/core/test/b.test.ts";

const findings = (...changes: ReadonlyArray<FileChange>): Array<Finding> =>
  changes.flatMap((c) => compareFile(c, { before: undefined, after: undefined }) ?? []);

const tasks = `
import { describe, expect, it } from "@effect/vitest";
// it("a commented-out test", () => {})
describe("the queue", () => {
  it("pauses a task", () => {
    expect(pause()).toBe(true);
    expect(state()).toBe("paused");
  });
  it.effect("resumes a task", () =>
    Effect.gen(function* () {
      expect(yield* resume()).toMatch(/it\\("x"\\)/);
    }));
  it.each([1, 2])("keeps order %i", (n) => expect(n).toBeGreaterThan(0));
});
`;

describe("parseTests", () => {
  it("finds each test with its describe and its assertions, skipping comments, strings and regexes", () => {
    const parsed = parseTests(tasks);
    expect(
      parsed.entries.map((e) => [e.kind, [...e.context, e.title].join(" > "), e.assertions]),
    ).toEqual([
      ["describe", "the queue", 0],
      ["test", "the queue > pauses a task", 2],
      ["test", "the queue > resumes a task", 1],
      ["test", "the queue > keeps order %i", 1],
    ]);
    expect(parsed.entries[3]?.modifiers).toEqual(["each"]);
  });

  it("reads a `check` with a literal title as a test that is its own assertion", () => {
    const parsed = parseTests(`
      const check = (name: string, ok: boolean) => test(name, () => expect(ok).toBe(true));
      check("decodes a newer record", ok);
      check(\`keeps \${"an"} unknown code\`, ok);
    `);
    expect(parsed.entries.map((e) => [e.title, e.assertions])).toEqual([
      ["name", 1],
      ["decodes a newer record", 1],
      ['keeps ${"an"} unknown code', 1],
    ]);
  });
});

describe("compareFile", () => {
  it("lists a removed test, which the paragraph must name with its file", () => {
    const after = tasks.replace(/ {2}it\("pauses a task"[\s\S]*?\n {2}\}\);\n/, "");
    const found = findings({ path: A, before: tasks, after });
    expect(found.map((f) => f.removed.map((e) => e.title))).toEqual([["pauses a task"]]);
    expect(unnamed(found, "fix: x")).toEqual([{ path: A, titles: ["pauses a task"] }]);
    expect(
      unnamed(
        found,
        `fix: x\n\nTests removed:\n- ${A}: "pauses a task", now covered by\n  the journey.\n`,
      ),
    ).toEqual([]);
    expect(unnamed(found, `fix: x\n\nTests removed: "pauses a task"\n`)).toEqual([
      { path: A, titles: ["pauses a task"] },
    ]);
  });

  it("shows a renamed test as removed and added, and needs only the old title named", () => {
    const found = findings({
      path: A,
      before: tasks,
      after: tasks.replace('"pauses a task"', '"pauses a queued task"'),
    });
    expect(found.map((f) => [f.removed.map((e) => e.title), f.added.map((e) => e.title)])).toEqual([
      [["pauses a task"], ["pauses a queued task"]],
    ]);
    const message = `Tests removed:\n- ${A}: "pauses a\n  task" is now "pauses a queued task".`;
    expect(explain(found, message, "the push").ok).toBe(true);
  });

  it("moves no test when only its describe is renamed", () => {
    expect(
      findings({ path: A, before: tasks, after: tasks.replace('"the queue"', '"queue"') }),
    ).toEqual([
      expect.objectContaining({ removed: [], weakened: [], lostOutside: 0, disabled: [] }),
    ]);
  });

  it("hints where a test moved between files, and needs the file it left named", () => {
    const moved = `  it("pauses a task", () => {\n    expect(pause()).toBe(true);\n    expect(state()).toBe("paused");\n  });\n`;
    const found = findings(
      { path: A, before: tasks, after: tasks.replace(moved, "") },
      { path: B, before: undefined, after: `describe("pausing", () => {\n${moved}});\n` },
    );
    const { text, ok } = explain(found, "refactor: split", "the push");
    expect(ok).toBe(false);
    expect(text).toContain(`removed test "pauses a task" (in "the queue"), maybe moved to ${B}`);
    expect(unnamed(found, `Tests removed:\n- ${A}: "pauses a task" moved to ${B}.`)).toEqual([]);
  });

  it("lists a newly added skip, skipIf or ctx.skip(), each title to be named", () => {
    const after = tasks
      .replace('it("pauses a task"', 'it.skip("pauses a task"')
      .replace('describe("the queue"', 'describe.skipIf(isWindows)("the queue"')
      .replace("Effect.gen(function* () {", "Effect.gen(function* () {\n      ctx.skip();");
    const [f] = findings({ path: A, before: tasks, after });
    expect(f?.disabled.map((d) => [d.title, d.how])).toEqual([
      ["pauses a task", "skip"],
      ["resumes a task", "skip() in its body"],
      ["the queue", "skipIf"],
    ]);
    expect(unnamed(f === undefined ? [] : [f], `Tests removed:\n${A}: "pauses a task"`)).toEqual([
      { path: A, titles: ["resumes a task", "the queue"] },
    ]);
  });

  it("counts fewer assertions per test that stays, and needs only the file named", () => {
    const after = tasks.replace('    expect(state()).toBe("paused");\n', "");
    const found = findings({ path: A, before: tasks, after });
    expect(
      found.map((f) => f.weakened.map((w) => [w.entry.title, w.what, w.before, w.after])),
    ).toEqual([[["pauses a task", "assertions", 2, 1]]]);
    expect(unnamed(found, "")).toEqual([{ path: A, titles: [] }]);
    expect(explain(found, `Tests removed:\n${A}: one check was a duplicate.`, "the push").ok).toBe(
      true,
    );
  });

  it("lists a test checking more loosely with no more assertions, never a stricter one", () => {
    const after = tasks
      .replace("expect(pause()).toBe(true)", "expect(pause()).toBeTruthy()")
      .replace('expect(state()).toBe("paused")', 'expect(state()).toStrictEqual("paused")')
      .replace("toMatch(/it", "not.toMatch(/it")
      .replace("toBeGreaterThan(0)", "toBe(1)");
    const found = findings({ path: A, before: tasks, after });
    expect(found.map((f) => f.weakened.map((w) => [w.entry.title, w.what]))).toEqual([
      [
        ["pauses a task", "matchers"],
        ["resumes a task", "matchers"],
      ],
    ]);
    const { text } = explain(found, "", "the push");
    expect(text).toContain('test "pauses a task" checks more loosely: toBe -> toBeTruthy');
    expect(text).toContain('test "resumes a task" checks more loosely: toMatch -> not.toMatch');
    expect(unnamed(found, `Tests removed:\n${A}: a looser check.`)).toEqual([]);
  });

  it("lists a new early return straight in a test's callback or its Effect.gen, not in a nested function or one that fails the test", () => {
    const after = tasks
      .replace(
        "expect(pause()).toBe(true);",
        "if (done) return;\n    [1].forEach((n) => {\n      if (n) return;\n      log(n);\n    });\n    expect(pause()).toBe(true);",
      )
      .replace(
        "expect(yield* resume())",
        "if (!ok) return;\n      if (failed) return expect.fail(failed);\n      expect(yield* resume())",
      );
    const [f] = findings({ path: A, before: tasks, after });
    expect(f?.weakened.map((w) => [w.entry.title, w.what, w.before, w.after])).toEqual([
      ["pauses a task", "returns", 0, 1],
      ["resumes a task", "returns", 0, 1],
    ]);
  });

  it("counts fewer calls to an asserting helper the file declares, also through another helper, never to one the test declares", () => {
    const helpers =
      "const settled = (x: number) => {\n  expect(x).toBe(1);\n};\nfunction twice(x: number) {\n  settled(x);\n  settled(x);\n}\n";
    const calls =
      "settled(1);\n    twice(1);\n    const local = (n: number) => expect(n).toBe(1);\n    local(1);\n    ";
    const before = `${helpers}${tasks.replace("expect(pause())", `${calls}expect(pause())`)}`;
    const after = before.replace("    twice(1);\n", "").replace("    local(1);\n", "");
    const [f] = findings({ path: A, before, after });
    expect(f?.weakened.map((w) => [w.entry.title, w.what, w.before, w.after])).toEqual([
      ["pauses a task", "helper calls", 2, 1],
    ]);
  });

  it("lists every test of a deleted file", () => {
    const found = findings({ path: A, before: tasks, after: undefined });
    expect(found.map((f) => [f.deleted, f.removed.length])).toEqual([[true, 3]]);
  });

  it("passes a range that only adds tests", () => {
    const after = `${tasks}it("adds", () => expect(1).toBe(1));\n`;
    expect(explain(findings({ path: A, before: tasks, after }), "", "the push")).toEqual({
      text: "The push takes away no tests, assertions or test files.",
      ok: true,
    });
  });

  it("reports a test file renamed out of a test name as deleted, with its tests", () => {
    const found = findings({
      path: "packages/core/test/a.ts",
      from: A,
      before: tasks,
      after: tasks,
    });
    expect(found.map((f) => [f.path, f.deleted, f.removed.length])).toEqual([[A, true, 3]]);
  });

  it("reads a `.spec` file as a test file", () => {
    const after = tasks.replace(/ {2}it\("pauses a task"[\s\S]*?\n {2}\}\);\n/, "");
    const found = findings({ path: "scripts/a.spec.ts", before: tasks, after });
    expect(found.map((f) => f.removed.map((e) => e.title))).toEqual([["pauses a task"]]);
  });

  it("counts assertions lost outside the tests apart, never netted against added tests", () => {
    const helper =
      "const settled = (x: number) => {\n  expect(x).toBe(1);\n  expect(x).toBe(1);\n};\n";
    const after = `${tasks}it("adds", () => {\n  expect(1).toBe(1);\n  expect(2).toBe(2);\n});\n`;
    const [f] = findings({ path: A, before: `${helper}${tasks}`, after });
    expect(f?.lostOutside).toBe(2);
    expect(unnamed(f === undefined ? [] : [f], "")).toEqual([{ path: A, titles: [] }]);
  });

  it("counts fewer rows in an each table, of a test or a describe", () => {
    const before = `describe.each([["a"], ["b"]])("for %s", () => {\n${tasks.replace("[1, 2]", "[1, 2, 3] as const")}});\n`;
    const after = before.replace("[1, 2, 3] as const", "[1]").replace('[["a"], ["b"]]', '[["a"]]');
    const [f] = findings({ path: A, before, after });
    expect(f?.weakened.map((w) => [w.entry.title, w.what, w.before, w.after])).toEqual([
      ["keeps order %i", "rows", 3, 1],
      ["for %s", "rows", 2, 1],
    ]);
  });

  it("counts a test or describe made an each over an empty table as running no more", () => {
    const after = tasks
      .replace('it("pauses a task"', 'it.each([])("pauses a task"')
      .replace('describe("the queue"', 'describe.each(rows)("the queue"');
    const [f] = findings({ path: A, before: tasks, after });
    expect(f?.weakened.map((w) => [w.entry.title, w.what, w.before, w.after])).toEqual([
      ["pauses a task", "rows", 1, 0],
    ]);
  });

  it("counts a context's own expect as an assertion", () => {
    const before = 'it.concurrent("runs", ({ expect }) => {\n  ctx.expect(1).toBe(1);\n});\n';
    const [f] = findings({
      path: A,
      before,
      after: before.replace("  ctx.expect(1).toBe(1);\n", ""),
    });
    expect(f?.weakened.map((w) => [w.entry.title, w.what, w.before, w.after])).toEqual([
      ["runs", "assertions", 1, 0],
    ]);
  });

  it("lists a skip() newly called in a hook, as disabling its describe or the file", () => {
    const after = tasks
      .replace(
        'describe("the queue", () => {',
        'describe("the queue", () => {\n  beforeEach((ctx) => ctx.skip());',
      )
      .concat("beforeAll((ctx) => {\n  ctx.skip();\n});\n");
    const [f] = findings({ path: A, before: tasks, after });
    expect(f?.disabled.map((d) => [d.kind, d.title, d.how])).toEqual([
      ["describe", "the queue", "skip() outside its tests"],
      ["file", undefined, "skip() outside any describe"],
    ]);
    expect(unnamed(f === undefined ? [] : [f], `Tests removed:\n${A}: hooks.`)).toEqual([
      { path: A, titles: ["the queue"] },
    ]);
  });

  it("lists a change to how vitest runs or what it leaves out", () => {
    const pkg = (check: string) =>
      JSON.stringify({ scripts: { lint: "oxlint", "check:local": check } }, null, 2);
    const [p] = findings({
      path: "package.json",
      before: pkg("vitest run --exclude '**/*.tools.test.ts'"),
      after: pkg("vitest run --exclude '**/*.tools.test.ts' --exclude '**/core/**'"),
    });
    expect(p?.runner).toEqual([
      `script "check:local" was: vitest run --exclude '**/*.tools.test.ts'`,
      `script "check:local" is now: vitest run --exclude '**/*.tools.test.ts' --exclude '**/core/**'`,
    ]);
    const yml = (cmd: string) => `steps:\n  - name: check\n    run: ${cmd}\n`;
    const [w] = findings({
      path: ".forgejo/workflows/check.yml",
      before: yml("npx vitest run .tools.test."),
      after: yml("npx vitest run .tools.test. -t ffmpeg"),
    });
    expect(w?.runner).toEqual([
      "removed: check: run: npx vitest run .tools.test.",
      "added: check: run: npx vitest run .tools.test. -t ffmpeg",
    ]);
    expect(
      findings({
        path: "package.json",
        before: pkg("x"),
        after: pkg("x").replace("oxlint", "oxlint --fix"),
      }),
    ).toEqual([expect.objectContaining({ runner: [] })]);
    // Through the scripts a script or a workflow's step calls, as check.yml's are written.
    const root = (check: string) =>
      JSON.stringify({
        scripts: { lint: "oxlint", "test:local": "vitest run", "check:local": check },
      });
    const [through] = findings({
      path: "package.json",
      before: root("pnpm lint && pnpm test:local"),
      after: root("pnpm lint"),
    });
    expect(through?.runner).toEqual([
      `script "check:local" was: pnpm lint && pnpm test:local`,
      `script "check:local" is now: pnpm lint`,
    ]);
  });

  it("lists each changed line of a workflow job that runs vitest, of the jobs it needs and of the workflow above its jobs, by job and step, and no other job's", () => {
    // Hand-written, modeled on .forgejo/workflows/check.yml and the root package.json.
    const root = (testLocal: string) =>
      JSON.stringify({
        scripts: { lint: "oxlint", typecheck: "pnpm -r typecheck", "test:local": testLocal },
      });
    const was = {
      env: "CI: 1",
      setup: "docker",
      include: "[$linux,$windows]",
      lintRunsOn: "docker",
      runsOn: "${{ matrix.runner }}",
      timeout: 15,
      prepare: "${{ always() }}",
      when: "${{ matrix.part != 'journeys' }}",
      suite: "pnpm run -s test:local",
      tool: "yt-dlp",
      toolsWhen: "${{ steps.prepare.outcome == 'success' }}",
    };
    const yml = (o: typeof was) =>
      [
        "name: check",
        "env:",
        `  ${o.env}`,
        "jobs:",
        "  setup:",
        `    runs-on: ${o.setup}`,
        "    steps:",
        "      - run: echo ready",
        "  plan:",
        "    needs:",
        "      - setup",
        "    runs-on: docker",
        "    steps:",
        "      - name: runners",
        `        run: echo "include=${o.include}"`,
        "  lint:",
        `    runs-on: ${o.lintRunsOn}`,
        "    steps:",
        "    - name: lint",
        "      run: pnpm lint",
        "  check:",
        "    name: the suite",
        "    needs: [plan]",
        `    runs-on: ${o.runsOn}`,
        `    timeout-minutes: ${o.timeout}`,
        "    steps:",
        "      # The suite, in parts.",
        "      - name: prepare",
        "        id: prepare",
        `        if: ${o.prepare}`,
        "        env:",
        `          name: ${o.tool}`,
        "        run: echo prepared",
        "      - name: check",
        `        if: ${o.when}`,
        "        run: |",
        '          case "$PART" in',
        `            suite) ${o.suite} ;;`,
        "          esac",
        "      - name: real tools",
        `        if: ${o.toolsWhen}`,
        "        run: npx vitest run .tools.test.",
        "      - name: report",
        "        run: pnpm typecheck",
        "",
      ].join("\n");
    const path = ".forgejo/workflows/check.yml";
    const same = { before: root("vitest run"), after: root("vitest run") };
    const runner = (after: typeof was, scripts = same) =>
      compareFile({ path, before: yml(was), after: yml(after) }, scripts)?.runner;
    expect(
      runner({
        env: "CI: 0",
        setup: "windows",
        include: "[$linux]",
        lintRunsOn: "windows",
        runsOn: "docker",
        timeout: 25,
        prepare: "false",
        when: "${{ matrix.part != 'journeys' && matrix.runner != 'windows' }}",
        suite: "pnpm run -s test:local --project unit",
        tool: "ffmpeg",
        toolsWhen: "${{ matrix.runner == 'docker' }}",
      }),
    ).toEqual([
      "removed: workflow: CI: 1",
      "removed: setup: runs-on: docker",
      'removed: plan › runners: run: echo "include=[$linux,$windows]"',
      "removed: check: runs-on: ${{ matrix.runner }}",
      "removed: check › prepare: if: ${{ always() }}",
      "removed: check › prepare: name: yt-dlp",
      "removed: check › check: if: ${{ matrix.part != 'journeys' }}",
      "removed: check › check: suite) pnpm run -s test:local ;;",
      "removed: check › real tools: if: ${{ steps.prepare.outcome == 'success' }}",
      "added: workflow: CI: 0",
      "added: setup: runs-on: windows",
      'added: plan › runners: run: echo "include=[$linux]"',
      "added: check: runs-on: docker",
      "added: check › prepare: if: false",
      "added: check › prepare: name: ffmpeg",
      "added: check › check: if: ${{ matrix.part != 'journeys' && matrix.runner != 'windows' }}",
      "added: check › check: suite) pnpm run -s test:local --project unit ;;",
      "added: check › real tools: if: ${{ matrix.runner == 'docker' }}",
    ]);
    // A line moved to another step is a change to both.
    expect(runner({ ...was, when: was.toolsWhen, toolsWhen: was.when })).toEqual([
      "removed: check › check: if: ${{ matrix.part != 'journeys' }}",
      "removed: check › real tools: if: ${{ steps.prepare.outcome == 'success' }}",
      "added: check › check: if: ${{ steps.prepare.outcome == 'success' }}",
      "added: check › real tools: if: ${{ matrix.part != 'journeys' }}",
    ]);
    // A job whose only vitest step stops running it stops counting, and so do the jobs it needs.
    const lone = (testLocal: string) =>
      compareFile(
        {
          path,
          before: ["jobs:", "  unit:", "    steps:", "    - run: pnpm test:local", ""].join("\n"),
          after: ["jobs:", "  unit:", "    steps:", "    - run: pnpm test:local", ""].join("\n"),
        },
        { before: root("vitest run"), after: root(testLocal) },
      )?.runner;
    expect(lone("echo none")).toEqual(["removed: unit › step 1: - run: pnpm test:local"]);
    expect(lone("vitest run")).toEqual([]);
  });
});

describe("naming", () => {
  it("counts a title as named only inside double quotes", () => {
    const after = tasks.replace(/ {2}it\("pauses a task"[\s\S]*?\n {2}\}\);\n/, "");
    const found = findings({ path: A, before: tasks, after });
    expect(
      unnamed(found, `Tests removed:\n${A}: "unpauses a task" stays, pauses a task went`),
    ).toEqual([{ path: A, titles: ["pauses a task"] }]);
    expect(unnamed(found, `Tests removed:\n${A}x: "pauses a task"`)).toEqual([
      { path: A, titles: ["pauses a task"] },
    ]);
  });
});

describe("the range", () => {
  const ancestor = (sha: string) => sha === "b4";
  it("checks a branch all the way back to where it left next, whatever the push", () => {
    expect(pickBase({ branch: "tq-tools", before: "b4", isAncestor: ancestor })).toBe("next");
  });

  it("checks a push to next from its before, or HEAD~1 without a usable one", () => {
    expect(pickBase({ branch: "next", before: "b4", isAncestor: ancestor })).toBe("before");
    expect(pickBase({ branch: "next", before: "0000000", isAncestor: ancestor })).toBe("parent");
    expect(pickBase({ branch: "next", before: "", isAncestor: ancestor })).toBe("parent");
    expect(pickBase({ branch: "next", before: "f0", isAncestor: ancestor })).toBe("parent");
  });

  it("takes the remote's next over a local one that is behind or equal", () => {
    const local = "refs/heads/next";
    const remote = "refs/remotes/upstream/next";
    expect(pickNext([local, remote], () => true)).toBe(remote);
    expect(pickNext([local, remote], (s, r) => s === remote && r === local)).toBe(local);
  });

  it("diffs every test and spec file, the test folders, and what runs vitest", () => {
    expect(
      [
        "scripts/tests-removed.test.ts",
        "packages/shell/src/x.spec.tsx",
        "packages/core/test/helper.ts",
        "package.json",
        "packages/core/package.json",
        ".forgejo/workflows/check.yml",
        "vitest.config.ts",
        "packages/core/src/x.ts",
        "scripts/red.ts",
      ].filter(watched),
    ).toEqual([
      "scripts/tests-removed.test.ts",
      "packages/shell/src/x.spec.tsx",
      "packages/core/test/helper.ts",
      "package.json",
      "packages/core/package.json",
      ".forgejo/workflows/check.yml",
      "vitest.config.ts",
    ]);
  });
});

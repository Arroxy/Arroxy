// What a root `pnpm test` runs: the checkout's own tests, never copies of
// them that a tool left in the checkout.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, expect, it } from "vitest";
import { createVitest } from "vitest/node";
import { notOnWindows } from "../vitest.config.ts";

const root = path.join(import.meta.dirname, "..");
const planted: Array<string> = [];
afterAll(() => {
  for (const dir of planted) fs.rmSync(dir, { recursive: true, force: true });
});

// Bug: a Stryker run killed midway left its sandbox in `.stryker-tmp/`,
// and the next root run ran the stale copies of the tests in it too.
it("runs every test file the checkout holds, less pnpm land's own on Windows, and none a killed Stryker run left in .stryker-tmp", async () => {
  const sandbox = path.join(root, ".stryker-tmp", `sandbox-suite-${process.pid}`);
  planted.push(sandbox);
  for (const name of ["stale.test.ts", "stale.tools.test.ts"]) {
    const copy = path.join(sandbox, "packages", "core", "test", name);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.writeFileSync(copy, `import { it } from "vitest";\nit("stale", () => {});\n`);
  }
  // The checkout's own, staged or not: what `git status` shows, less what
  // .gitignore leaves out, such as `.stryker-tmp/`.
  const tracked = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "*.test.ts"],
    {
      cwd: root,
      encoding: "utf8",
    },
  )
    .split("\0")
    .filter((f) => f !== "" && fs.existsSync(path.join(root, f)))
    .filter(
      (f) => process.platform !== "win32" || !notOnWindows.some((g) => path.matchesGlob(f, g)),
    )
    .map((f) => path.join(root, f));
  const vitest = await createVitest("test", { root, watch: false });
  try {
    const files = (await vitest.globTestSpecifications()).map((s) => path.normalize(s.moduleId));
    expect([...new Set(files)].sort()).toEqual(tracked.sort());
  } finally {
    await vitest.close();
  }
});

// A queue run runs only the screens test files its stack calls for, which
// check.yml names in ARROXY_SCREENS (scripts/queue/screens.ts).
it("runs only the screens test files ARROXY_SCREENS names, and none with an empty list, whose run has no screens project to build the renderer for", async () => {
  const screensOf = async (picked: string | undefined) => {
    const was = process.env["ARROXY_SCREENS"];
    if (picked === undefined) delete process.env["ARROXY_SCREENS"];
    else process.env["ARROXY_SCREENS"] = picked;
    const vitest = await createVitest("test", { root, watch: false });
    try {
      const specs = await vitest.globTestSpecifications();
      return {
        projects: vitest.projects.map((p) => p.name),
        files: specs
          .filter((s) => s.project.name === "screens")
          .map((s) => path.relative(root, s.moduleId).split(path.sep).join("/"))
          .sort(),
      };
    } finally {
      await vitest.close();
      if (was === undefined) delete process.env["ARROXY_SCREENS"];
      else process.env["ARROXY_SCREENS"] = was;
    }
  };
  const two = [
    "packages/renderer/test/screens/done.test.ts",
    "packages/renderer/test/screens/queue.test.ts",
  ];
  expect((await screensOf(JSON.stringify(two))).files).toEqual(two);
  const none = await screensOf("[]");
  expect(none.projects).not.toContain("screens");
  expect(none.projects).toContain("in process");
  expect((await screensOf(undefined)).files.length).toBeGreaterThan(40);
});

// Bug: check.yml sets ARROXY_SCREENS for a queue run's job, and the run's own
// tests that start a vitest of their own (this file, the pre-check's
// `vitest related`) inherited it, so they saw only the stack's screens files.
it("narrows only the run that reads ARROXY_SCREENS: a vitest its tests start sees every screens file", async () => {
  const was = process.env["ARROXY_SCREENS"];
  process.env["ARROXY_SCREENS"] = JSON.stringify(["packages/renderer/test/screens/done.test.ts"]);
  const screensOf = async () => {
    const vitest = await createVitest("test", { root, watch: false });
    try {
      return (await vitest.globTestSpecifications()).filter((s) => s.project.name === "screens")
        .length;
    } finally {
      await vitest.close();
    }
  };
  try {
    expect(await screensOf()).toBe(1);
    expect(await screensOf()).toBeGreaterThan(40);
  } finally {
    if (was === undefined) delete process.env["ARROXY_SCREENS"];
    else process.env["ARROXY_SCREENS"] = was;
  }
});

// Bug: the heavy-work limit's global setup joined vitest.config.ts, but not
// Stryker's sandbox, so its first test run failed to load the file, and the
// release pass's whole mutation run failed within seconds.
it("keeps in Stryker's sandbox the files the config and the in-process tests' setups load, and the files those import", async () => {
  const { default: stryker } = (await import(
    pathToFileURL(path.join(root, "stryker.config.mjs")).href
  )) as { default: { ignorePatterns: ReadonlyArray<string> } };
  const { default: config } = await import("../vitest.stryker.config.ts");
  type Setups = {
    globalSetup?: string | ReadonlyArray<string>;
    setupFiles?: string | ReadonlyArray<string>;
  };
  const test = (config.test ?? {}) as Setups & {
    projects?: ReadonlyArray<{ test?: Setups & { name?: string } }>;
  };
  // The sandbox holds the tests of the "in process" project alone, so no
  // other project starts there.
  const inProcess = test.projects?.find((p) => p.test?.name === "in process")?.test;
  expect(inProcess).toBeDefined();
  const loaded = new Set<string>();
  const add = (file: string) => {
    if (loaded.has(file)) return;
    loaded.add(file);
    for (const m of fs
      .readFileSync(path.join(root, file), "utf8")
      .matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g))
      add(path.posix.join(path.posix.dirname(file), m[1] ?? ""));
  };
  add("vitest.stryker.config.ts");
  for (const setups of [test, inProcess ?? {}])
    for (const file of [setups.globalSetup ?? [], setups.setupFiles ?? []].flat()) add(file);
  expect(loaded).toContain("scripts/heavy.setup.ts");

  // Stryker's ignorePatterns, read the way it walks the tree: a folder an
  // earlier pattern ignores takes its files with it, and the last pattern
  // that matches a path decides it.
  const rules = stryker.ignorePatterns.map((p) => ({
    keep: p.startsWith("!"),
    glob: p.replace(/^!/, "").replace(/^\//, ""),
  }));
  const ignored = (file: string): boolean => {
    const parts = file.split("/");
    return parts.some((_, i) => {
      const prefix = parts.slice(0, i + 1).join("/");
      let out = false;
      for (const r of rules) if (path.matchesGlob(prefix, r.glob)) out = !r.keep;
      return out;
    });
  };
  expect([...loaded].filter(ignored)).toEqual([]);
});

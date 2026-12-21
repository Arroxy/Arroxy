import { describe, expect, it } from "vitest";
import { globSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  reachedBy,
  reaches,
  treeOf,
  readingTests,
  SCREENS_REACHED_MAX,
  screensTests,
  toolsTests,
} from "./join-tests.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("the renderer's source-scanning tests a change calls for", () => {
  it("are the ones that read the source from disk, for a change to the renderer's source only, as they exist in the folder", () => {
    const scan = "packages/renderer/test/controls.test.ts";
    expect(readingTests(root, ["packages/renderer/src/screens/done/DoneScreen.tsx"])).toContain(
      scan,
    );
    expect(readingTests(root, ["packages/renderer/src/index.css"])).toContain(scan);
    expect(
      readingTests(root, ["packages/core/src/sites.ts", "packages/renderer/test/view.test.ts"]),
    ).toEqual([]);
    const empty = mkdtempSync(join(tmpdir(), "scans-"));
    try {
      expect(readingTests(empty, ["packages/renderer/src/App.tsx"])).toEqual([]);
    } finally {
      rmSync(empty, { recursive: true });
    }
  });
});

describe("the tests a change calls for that read a file from disk instead of importing it", () => {
  it("include, for a change to README.md alone, the test that holds README's What's coming to the app's Coming list", () => {
    expect(readingTests(root, ["README.md"])).toContain("packages/renderer/test/coming.test.ts");
  });
});

describe("the screens tests a join runs", () => {
  // Each case asks a real vitest what a change reaches, a process start of its own,
  // so each is a test of its own: together they take the limit's third on a loaded runner.
  const screen = "packages/renderer/test/screens/addPaste.test.ts";

  it("for the Linux pre-check, are the screens files the branch changed, and none of those its changes reach when many are", () => {
    // A locale file is read by dozens of screens: left to the queue's run, counted.
    const many = screensTests(root, ["packages/client/src/locales/en.json", screen]);
    expect(many.run).toEqual([screen]);
    expect(many.left).toBeGreaterThan(SCREENS_REACHED_MAX);
  });

  it("for the Linux pre-check, count those that read a changed file as reached: the preload every journey reads is left to the queue's run, counted", () => {
    const preload = screensTests(root, ["packages/shell/src/preload.cjs"]);
    expect(preload.run).toEqual([]);
    expect(preload.left).toBeGreaterThan(SCREENS_REACHED_MAX);
  });

  it("for the Linux pre-check, are none for a change no screen reaches", () => {
    expect(screensTests(root, ["packages/core/src/tasks.ts"])).toEqual({ run: [], left: 0 });
  });

  it("for the Linux pre-check, are a changed screens file alone when it reaches no other", () => {
    expect(screensTests(root, [screen])).toEqual({ run: [screen], left: 0 });
  });

  it("for the Linux pre-check, are the files that show a changed screen's folder or the strings, whatever their names, and not the pseudo-locale walks", () => {
    // The renderer's source reaches no test through imports: the files that show a
    // screen's folder are its tests, whatever their names.
    const details = screensTests(root, ["packages/renderer/src/screens/details/EntryList.tsx"]).run;
    expect(details).toEqual(
      expect.arrayContaining([
        "packages/renderer/test/screens/details.test.ts",
        "packages/renderer/test/screens/chooser.test.ts",
        "packages/renderer/test/screens/picker.test.ts",
      ]),
    );
    expect(details).not.toContain("packages/renderer/test/screens/profiles.test.ts");
    // The pseudo-locale walks, which show every screen, are the queue's run's alone.
    expect(details.filter((f) => f.includes("/pseudoX"))).toEqual([]);
    // A change to the strings: the files that show them, such as the sidebar's
    // words, which a word too long for it fails, though the client's strings
    // reach too many screens for those imports reach to run.
    const strings = screensTests(root, [
      "packages/renderer/src/locales/de.json",
      "packages/client/src/locales/en.json",
    ]).run;
    expect(strings).toContain("packages/renderer/test/screens/sidebarWords.test.ts");
    expect(strings.filter((f) => f.includes("/pseudoX"))).toEqual([]);
  });

  it("where vitest can't be loaded, are only the screens the branch changed", () => {
    const bare = mkdtempSync(join(tmpdir(), "join-tests-"));
    try {
      expect(screensTests(bare, ["packages/renderer/test/screens/done.test.ts", "x.ts"])).toEqual({
        run: ["packages/renderer/test/screens/done.test.ts"],
        left: 0,
      });
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });
});

describe("the real-tool tests a join's pre-check runs", () => {
  // The black-box suite starts the daemon, and a screens test the daemon and
  // the dev site, as processes: a change to their code reaches those tests
  // though no import of theirs names it.
  const tools = (pattern: string) =>
    globSync(pattern, { cwd: root }).map((p) => p.split(sep).join(posix.sep));
  const blackbox = tools("packages/blackbox/**/*.tools.test.ts");
  const screens = tools("packages/renderer/test/screens/**/*.tools.test.ts");

  it("include every real-tool test that starts a program the change is part of, and no engine's", () => {
    expect(blackbox.length).toBeGreaterThan(0);
    expect(screens.length).toBeGreaterThan(0);
    const core = toolsTests(root, ["packages/core/src/planner.ts"]) ?? [];
    expect(core).toContain("packages/blackbox/test/media.tools.test.ts");
    expect(core).toEqual(expect.arrayContaining([...blackbox, ...screens]));
    expect(core.filter((p) => p.startsWith("packages/engine-"))).toEqual([]);
    expect(core.every((p) => p.endsWith(".tools.test.ts"))).toBe(true);
    expect(toolsTests(root, ["packages/dev/src/siteMain.ts"])).toEqual(
      expect.arrayContaining(screens),
    );
  });

  // A screens test drives the bundled renderer, which no import names.
  it("include the screens' real-tool tests for a change to what the renderer draws", () => {
    expect(toolsTests(root, ["packages/renderer/src/screens/details/FormatGrid.tsx"])).toEqual(
      expect.arrayContaining(screens),
    );
  });

  it("are none for a change to the docs alone", () => {
    expect(toolsTests(root, ["ARCHITECTURE.md"])).toEqual([]);
  });
});

describe("the tests a change reaches, for a rejoin's kept checks", () => {
  // The black-box suite and the screens start the daemon as a process, which
  // no import of theirs names: a change to the daemon's code reaches them.
  it("are those its imports reach and every test that starts a program the change is part of", () => {
    const core = reachedBy(root, ["packages/core/src/planner.ts"]);
    expect(core).toContain("packages/blackbox/test/media.tools.test.ts");
    expect(core).toContain("packages/renderer/test/screens/addPaste.test.ts");
    expect(reachedBy(root, ["packages/cli/src/main.ts"])).toContain(
      "packages/blackbox/test/cli.test.ts",
    );
    expect(reachedBy(root, ["packages/dev/src/siteMain.ts"])).toContain(
      "packages/renderer/test/screens/addPaste.test.ts",
    );
    const engine = reachedBy(root, ["packages/engine-gallerydl/test/gallerydl.tools.test.ts"]);
    expect(engine).toContain("packages/engine-gallerydl/test/gallerydl.tools.test.ts");
    expect(engine).not.toContain("packages/blackbox/test/media.tools.test.ts");
  });

  // A screens test drives the whole renderer in a browser, and a scan reads
  // all of its source from disk: no import names either.
  it("include every screens test and source scan for a change to what the renderer draws", () => {
    const drawn = reachedBy(root, ["packages/renderer/src/screens/details/FormatGrid.tsx"]);
    expect(drawn).toContain("packages/renderer/test/screens/addPaste.test.ts");
    expect(drawn).toContain("packages/renderer/test/controls.test.ts");
  });

  // A screens test reads a catalog's words from disk, which no import names.
  it("include a test that reads a changed file from disk", () => {
    expect(reachedBy(root, ["packages/core/src/locales/de.json"])).toContain(
      "packages/renderer/test/screens/settings.test.ts",
    );
  });
});

describe("whether a change can fail a failing test, for a red stack's search", () => {
  // Hand-written sources of one commit: x.test.ts imports scripts/a.ts, y.test.ts
  // scripts/c.ts; vitest's config runs scripts/setup.ts, which imports scripts/env.ts.
  const tree = () =>
    treeOf(
      new Map([
        ["vitest.config.ts", 'export default { test: { globalSetup: ["scripts/setup.ts"] } };'],
        ["scripts/setup.ts", 'import "./env.ts";'],
        ["scripts/env.ts", "export {};"],
        ["scripts/x.test.ts", 'import "./a.ts";'],
        ["scripts/y.test.ts", 'import "./c.ts";'],
        ["scripts/a.ts", "export {};"],
        ["scripts/c.ts", "export {};"],
        ["scripts/lone.ts", "export {};"],
        ["packages/blackbox/test/run.test.ts", "export {};"],
        ["packages/core/src/main.ts", 'import "./queue.ts";'],
        ["packages/core/src/queue.ts", "export {};"],
        ["packages/renderer/src/App.tsx", "export {};"],
      ]),
    );

  it.each<[string, string, string, boolean]>([
    ["the test file itself", "scripts/x.test.ts", "scripts/x.test.ts", true],
    ["a module the test imports", "scripts/x.test.ts", "scripts/a.ts", true],
    [
      "a module the daemon a black-box test starts imports",
      "packages/blackbox/test/run.test.ts",
      "packages/core/src/queue.ts",
      true,
    ],
    ["vitest.config.ts", "scripts/x.test.ts", "vitest.config.ts", true],
    ["a setup file vitest.config.ts names", "scripts/x.test.ts", "scripts/setup.ts", true],
    ["a module that setup file imports", "scripts/x.test.ts", "scripts/env.ts", true],
    ["a package.json", "scripts/x.test.ts", "packages/core/package.json", true],
    ["the lockfile", "scripts/x.test.ts", "pnpm-lock.yaml", true],
    ["a tsconfig", "scripts/x.test.ts", "packages/core/tsconfig.json", true],
    ["a source file no test reaches", "scripts/x.test.ts", "scripts/lone.ts", true],
    ["a deleted file, as a rename's old path is", "scripts/x.test.ts", "scripts/gone.ts", true],
    ["a fixture", "scripts/x.test.ts", "packages/core/test/fixtures/page.html", true],
    ["a module only another test imports", "scripts/x.test.ts", "scripts/c.ts", false],
    [
      "renderer source, for a test that neither draws nor scans it",
      "scripts/x.test.ts",
      "packages/renderer/src/App.tsx",
      false,
    ],
    ["a document no test reads", "scripts/x.test.ts", "docs/notes.md", false],
  ])("%s: %s", (_, test, changed, expected) => {
    expect(reaches(tree(), test, changed)).toBe(expected);
  });
});

import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseScreens, SCREENS_REACHED_MAX, screensTests, readingTests } from "./join-tests.ts";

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

  it("for the Linux pre-check, are the files that show a changed screen's folder, whatever their names, and not the pseudo-locale walks", () => {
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
  });

  it("for the Linux pre-check, always run the screens the branch changed and those its screen folders name, and those imports reach only when there are four or fewer", () => {
    const reach = (n: number) =>
      Array.from({ length: n }, (_, i) => `s/reached${String(i)}.test.ts`);
    const own = ["s/own.test.ts"];
    const named = ["s/named.test.ts"];
    expect(chooseScreens(own, named, reach(SCREENS_REACHED_MAX))).toEqual({
      run: [...own, ...named, ...reach(SCREENS_REACHED_MAX)],
      left: 0,
    });
    // Five reached, one of them also named, is four more than the sure ones: all run.
    expect(chooseScreens(own, named, [...reach(SCREENS_REACHED_MAX), "s/named.test.ts"]).left).toBe(
      0,
    );
    expect(chooseScreens(own, named, reach(SCREENS_REACHED_MAX + 1))).toEqual({
      run: [...own, ...named],
      left: SCREENS_REACHED_MAX + 1,
    });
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

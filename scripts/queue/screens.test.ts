import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isShared,
  readShows,
  SCREENS_SRC,
  screensFor,
  SHARED_WINDOW_CODE,
  type Shows,
  showsOf,
  STRINGS,
} from "./screens.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const shows = readShows(root);
const readFileText = (file: string) => readFileSync(join(root, file), "utf8");

/** Every file under `dir`, a path from the checkout's root, depth first. */
const filesUnder = (dir: string): ReadonlyArray<string> =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.name === "node_modules"
      ? []
      : e.isDirectory()
        ? filesUnder(posix.join(dir, e.name))
        : [posix.join(dir, e.name)],
  );

describe("the screens test files a change calls for", () => {
  it("are every one of them for a change to each path of the shared window code, each of which is real, every workspace package the window bundles among them", () => {
    for (const path of SHARED_WINDOW_CODE) {
      expect(existsSync(join(root, path)), path).toBe(true);
      const changed = path.endsWith("/") ? filesUnder(path.slice(0, -1)).find(isShared) : path;
      expect(changed, `a shared file under ${path}`).toBeDefined();
      expect(screensFor([changed!], shows).files, path).toEqual([...shows.keys()]);
    }
    // Every workspace package the window bundles: a change to any reaches every screen.
    const window = JSON.parse(readFileText("packages/renderer/package.json")) as {
      dependencies: Record<string, string>;
    };
    const bundled = Object.keys(window.dependencies)
      .filter((d) => d.startsWith("@arroxy/"))
      .map((d) => `packages/${d.slice("@arroxy/".length)}/src/`);
    expect(bundled.length).toBeGreaterThan(0);
    expect(SHARED_WINDOW_CODE).toEqual(expect.arrayContaining(bundled));
    // A folder new to the renderer's source is shared until it is said otherwise.
    expect(isShared("packages/renderer/src/widgets/Thing.tsx")).toBe(true);
    expect(isShared(`${SCREENS_SRC}Index.ts`)).toBe(true);
  });

  it("are those that show a screen folder it changes, with those that show every screen, those it changed, and those that read a file it changed", () => {
    const fake: ReadonlyMap<string, Shows> = new Map<string, Shows>([
      ["t/details.test.ts", ["details"]],
      ["t/chooser.test.ts", ["details", "queue"]],
      ["t/done.test.ts", ["done"]],
      ["t/pseudo.test.ts", "every screen"],
    ]);
    expect(screensFor([`${SCREENS_SRC}details/EntryList.tsx`], fake).files).toEqual([
      "t/details.test.ts",
      "t/chooser.test.ts",
      "t/pseudo.test.ts",
    ]);
    expect(screensFor(["t/done.test.ts", "packages/core/src/tasks.ts"], fake).files).toEqual([
      "t/done.test.ts",
    ]);
    // The core and docs call for none.
    expect(screensFor(["packages/core/src/tasks.ts", "CONTRIBUTING.md"], fake)).toEqual({
      files: [],
      why: "none: no screen folder, strings, screens test or shared window code changed, and no screens test reads a changed file",
    });
    // The desktop app's preload, which a helper of every journey reads from disk, calls
    // for those that read it (`reads`), however their folders.
    expect(
      screensFor(
        ["packages/shell/src/preload.cjs"],
        fake,
        new Set(["t/done.test.ts", "x.test.ts"]),
      ),
    ).toEqual({ files: ["t/done.test.ts"], why: "1 of 4: 1 more reading a changed file" });
    // Words call for the files that check them in every language and the walks of every
    // screen, whose pseudo-locales lengthen them: a test that reads a word changes with it.
    const words = new Map<string, Shows>([...fake, ["t/sidebar.test.ts", ["strings"]]]);
    expect(screensFor(["packages/renderer/src/locales/uk.json"], words).files).toEqual([
      "t/pseudo.test.ts",
      "t/sidebar.test.ts",
    ]);
  });

  it("are named by a line of each screens test file, which names only screen folders there are, or the strings", () => {
    const folders = new Set([
      STRINGS,
      ...readdirSync(join(root, SCREENS_SRC)).filter((f) =>
        statSync(join(root, SCREENS_SRC, f)).isDirectory(),
      ),
    ]);
    expect(shows.size).toBeGreaterThan(40);
    for (const [file, s] of shows) {
      expect(/^\/\/ Shows: .+\.$/m.test(readFileText(file)), `${file} has a Shows line`).toBe(true);
      if (s !== "every screen")
        for (const f of s) expect(folders.has(f), `${file} shows ${f}`).toBe(true);
    }
    // A file with no line runs for any screen's change.
    expect(showsOf("import x;\n")).toBe("every screen");
    expect(showsOf("// Shows: details, queue.\n")).toEqual(["details", "queue"]);
    expect(showsOf("// Shows: no screen folder.\n")).toEqual([]);
  });
});

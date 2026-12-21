import { afterEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { screensCommand } from "../ci-gate.ts";
import {
  isShared,
  readShows,
  SCREENS_SRC,
  SCREENS_TESTS,
  screensFor,
  SHARED_WINDOW_CODE,
  shardsOf,
  shareOf,
  SUITE_SHARE,
  type Shows,
  showsOf,
  STRINGS,
  weightIn,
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

describe("a queue run's two shares of its screens tests", () => {
  // Hand-written weights, a file's weight standing for its time as in the gate.
  const weight = (f: string) => Number(/(\d+)\.test\.ts$/.exec(f)?.[1] ?? 0);
  const every = [60, 39, 38, 30, 27, 23, 19, 19, 16, 12, 10, 9, 8, 6, 5, 4].map(
    (n, i) => `packages/renderer/test/screens/f${i}-${n}.test.ts`,
  );
  const total = every.reduce((t, f) => t + weight(f), 0);

  it("hold every file it is given once between them, whichever files the stack calls for", () => {
    for (const files of [every, every.slice(3, 9), every.slice(-2), []]) {
      const { a, b } = shardsOf(files, weight, every);
      expect([...a, ...b].toSorted()).toEqual([...files].toSorted());
    }
  });

  it("give the suite's own job less, so that with the rest of the suite it runs, both jobs end close together", () => {
    const { a, b } = shardsOf(every, weight, every);
    const work = (fs: ReadonlyArray<string>) => fs.reduce((t, f) => t + weight(f), 0);
    expect(work(a)).toBeLessThan(work(b));
    expect(Math.abs(work(a) + SUITE_SHARE * total - work(b))).toBeLessThanOrEqual(
      Math.max(...every.map(weight)),
    );
  });

  it("are the same split however often each job works it out, and a job that can't read the run's choice runs every file whatever its share", () => {
    const chosen = every.slice(2, 11);
    const a = shareOf(chosen, "a", weight, every);
    const b = shareOf(chosen, "b", weight, every);
    expect(shareOf([...chosen].reverse(), "a", weight, every)).toEqual(a);
    expect([...(a ?? []), ...(b ?? [])].toSorted()).toEqual([...chosen].toSorted());
    // Only one of the system's jobs can't read the choice: every file still runs.
    for (const [share, other] of [
      ["a", b],
      ["b", a],
    ] as const) {
      expect(shareOf(undefined, share, weight, every)).toBeUndefined();
      expect(other?.length).toBeLessThan(chosen.length);
    }
    expect(shareOf(chosen, undefined, weight, every)).toEqual(chosen);
  });

  it("give a few files all to the screens job, as the suite's job is busy with the rest of the suite", () => {
    expect(shardsOf(every.slice(-3), weight, every)).toEqual({ a: [], b: every.slice(-3) });
  });

  describe("as each job of a run works them out from its checkout", () => {
    let folder = "";
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
      rmSync(folder, { recursive: true, force: true });
    });

    // Hand-written, modeled on the screens folder: ten stubs that each run part of
    // a walk from a module they share, as the pseudo-locale walks do, two of them
    // through a module of their own, the walk in a cycle with a module it imports
    // with no extension; and twelve files whose journeys are their own, about half
    // as long as a walk's part.  Every file runs the harness, and the walk names
    // two heavy modules it doesn't run: one for its types, one in a comment.
    const checkout = (imports: "there" | "missing") => {
      folder = mkdtempSync(join(tmpdir(), "screens-shards-"));
      const tests = join(folder, SCREENS_TESTS);
      const write = (f: string, text: string) => writeFileSync(join(tests, f), text);
      mkdirSync(join(tests, "lib"), { recursive: true });
      write("harness.ts", "// the harness\n".repeat(3_000));
      write(
        "walk.ts",
        'import type { Step } from "./types.ts";\n// import "./old.ts";\n/* import { x } from "./old.ts"; */\nimport { loop } from "./loop";\n' +
          "// a journey\n".repeat(2_000),
      );
      write("loop.ts", 'import { walk } from "./walk.ts";\n');
      write("types.ts", "// types\n".repeat(5_000));
      write("old.ts", "// old\n".repeat(5_000));
      write("via.ts", 'export { walk } from "./walk.ts";\n');
      const harness = 'import { launch } from "./harness.ts";\n';
      const stubs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `walk${n}.test.ts`);
      for (const [n, f] of stubs.entries())
        write(
          f,
          `// Shows: every screen.\n${harness}import { walk } from "${n < 2 ? "./via" : "./walk.ts"}";\n\nwalk(${n});\n` +
            (imports === "missing" && n === 0 ? 'import "./gone";\n' : ""),
        );
      const own = Array.from({ length: 12 }, (_, n) => `own${n}.test.ts`);
      for (const f of own)
        write(f, `// Shows: queue.\n${harness}import "./lib";\n` + "// a step\n".repeat(1_200));
      const path = (f: string) => posix.join(SCREENS_TESTS, f);
      return { stubs: stubs.map(path), own: own.map(path), path };
    };
    /** What the job of `shard` sets ARROXY_SCREENS to, on `next`, which calls for every file; undefined when it sets nothing. */
    const share = (shard: string): ReadonlyArray<string> | undefined => {
      const envFile = join(folder, `env-${shard}`);
      writeFileSync(envFile, "");
      vi.stubEnv("GITHUB_REF_NAME", "next");
      vi.stubEnv("GITHUB_ENV", envFile);
      vi.stubEnv("SCREENS_SHARD", shard);
      vi.spyOn(console, "log").mockImplementation(() => {});
      expect(screensCommand(folder)).toBe(0);
      const set = /^ARROXY_SCREENS=(.*)$/m.exec(readFileSync(envFile, "utf8"))?.[1];
      return set === undefined ? undefined : (JSON.parse(set) as ReadonlyArray<string>);
    };

    it("weigh a file as itself and each module fewer than half the files run, once, through any chain of imports, cycles and imports with no extension included", () => {
      const { stubs, own, path } = checkout("there");
      const size = (f: string) => statSync(join(folder, f)).size;
      const weight = weightIn(folder);
      const walk = size(path("walk.ts")) + size(path("loop.ts"));
      expect(weight(stubs[2]!)).toBe(size(stubs[2]!) + walk);
      expect(weight(stubs[0]!)).toBe(size(stubs[0]!) + size(path("via.ts")) + walk);
      // The harness, which every file runs, and a folder with no index count nothing.
      expect(weight(own[0]!)).toBe(size(own[0]!));
    });

    it("put files that run a module a few of them share in both jobs, and every file in one job", () => {
      const { stubs } = checkout("there");
      const a = share("a") ?? [];
      const b = share("b") ?? [];
      expect([...a, ...b].toSorted()).toEqual([...readShows(folder).keys()].toSorted());
      expect(stubs.filter((f) => a.includes(f)).length).toBeGreaterThan(0);
      expect(stubs.filter((f) => b.includes(f)).length).toBeGreaterThan(0);
    });

    it("are every file in a job that can't weigh them, whatever its share", () => {
      checkout("missing");
      expect(share("a")).toBeUndefined();
      expect(share("b")).toBeUndefined();
    });
  });
});

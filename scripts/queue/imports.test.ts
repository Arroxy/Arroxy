import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import {
  importClosure,
  readersOf,
  RENDERER_SOURCE_SCANS,
  runsRenderer,
  sharedBeside,
  specifiersOf,
} from "./imports.ts";

// Hand-written sources, modeled on how this repo imports: explicit `.ts`
// extensions, `@arroxy/<package>/<name>` for workspace packages and the
// renderer's `@/` alias.
const reading = (files: Record<string, string>) => (path: string) => files[path];

describe("importClosure", () => {
  it("follows relative imports, workspace packages and the renderer's alias to every file a test reaches, and nothing else", () => {
    const read = reading({
      "packages/renderer/test/a.test.ts": `import { x } from "../src/x.ts";\nimport { c } from "@/c";`,
      "packages/renderer/src/x.ts": `export { y } from "@arroxy/client/y";\nexport * from "./z.ts";`,
      "packages/renderer/src/c.tsx": `import "./css.css";\nconst l = () => import("./lazy.ts");`,
      "packages/renderer/src/lazy.ts": ``,
      "packages/renderer/src/z.ts": `import { x } from "./x.ts";`,
      "packages/client/src/y.ts": `import { Effect } from "effect";\nimport fs from "node:fs";\nimport { k } from "./k.js";`,
      "packages/client/src/k.ts": ``,
      "packages/renderer/src/unrelated.ts": ``,
    });
    expect([...importClosure("packages/renderer/test/a.test.ts", read)].toSorted()).toEqual([
      "packages/client/src/k.ts",
      "packages/client/src/y.ts",
      "packages/renderer/src/c.tsx",
      "packages/renderer/src/lazy.ts",
      "packages/renderer/src/x.ts",
      "packages/renderer/src/z.ts",
      "packages/renderer/test/a.test.ts",
    ]);
  });

  it("finds an index file and a type-only import leaves no edge", () => {
    const read = reading({
      "a.test.ts": `import type { T } from "./types.ts";\nimport { v } from "./dir";\nimport {\n  w,\n} from "./multi.ts";`,
      "types.ts": ``,
      "dir/index.ts": ``,
      "multi.ts": ``,
    });
    expect([...importClosure("a.test.ts", read)].toSorted()).toEqual([
      "a.test.ts",
      "dir/index.ts",
      "multi.ts",
    ]);
  });
});

describe("specifiersOf", () => {
  it("lists what a file imports, exports from and imports dynamically", () => {
    expect(
      specifiersOf(
        `import a from "./a.ts"; export { b } from './b.ts'; await import("./c.ts"); import "./d.ts";`,
      ),
    ).toEqual(["./a.ts", "./b.ts", "./d.ts", "./c.ts"]);
  });
});

describe("sharedBeside", () => {
  const dir = "packages/renderer/test/screens";
  const files = new Map<string, string>([
    [`${dir}/harness.ts`, ``],
    [`${dir}/own.ts`, ``],
    ...["a", "b", "c", "d"].map((n): [string, string] => [
      `${dir}/${n}.test.ts`,
      `import "./harness.ts";${n === "a" ? '\nimport "./own.ts";' : ""}`,
    ]),
  ]);
  const shared = (file: string, changed: string, among = files) =>
    sharedBeside(file, changed, among.keys(), (t) => importClosure(t, (p) => among.get(p)));

  it("calls a file shared when nearly every test of the failing test's folder reaches it, and not one a few reach", () => {
    expect(shared(`${dir}/a.test.ts`, `${dir}/harness.ts`)).toBe(true);
    expect(shared(`${dir}/a.test.ts`, `${dir}/own.ts`)).toBe(false);
  });

  it("makes no share of a folder with fewer than four tests, and counts only its own folder's", () => {
    const small = new Map([...files].filter(([p]) => !/[cd]\.test\.ts$/.test(p)));
    expect(shared(`${dir}/a.test.ts`, `${dir}/harness.ts`, small)).toBe(false);
    const elsewhere = new Map(files).set("packages/x/test/z.test.ts", "");
    expect(shared("packages/x/test/z.test.ts", `${dir}/harness.ts`, elsewhere)).toBe(false);
  });
});

describe("readersOf", () => {
  // Hand-written sources, modeled on how this repo's tests read files: a URL
  // from the test's folder, a join from the repo's root or the test's folder,
  // a template, a shared screens helper, and a catalog product code imports.
  const texts = new Map(
    Object.entries({
      "packages/renderer/test/coming.test.ts": `const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");`,
      "scripts/donate.test.ts": `const donate = fs.readFileSync(path.join(root, "DONATE.md"), "utf8");`,
      "scripts/i18n.test.ts": `fs.readFileSync(path.join(import.meta.dirname, "..", "i18n", "strict.json"), "utf8");`,
      "packages/os/test/region.test.ts":
        "const read = (file: string) => readFileSync(new URL(`./captured/${file}`, import.meta.url));",
      "packages/renderer/test/screens/settings.test.ts": `import { open } from "./shell.ts";`,
      "packages/renderer/test/screens/shell.ts": `const preload = readFileSync(fileURLToPath(new URL("../../../shell/src/preload.cjs", import.meta.url)), "utf8");`,
      "packages/client/test/language.test.ts": `import { load } from "../src/language.ts";`,
      "packages/client/src/language.ts": `const fr = () => import("./locales/fr.json", { with: { type: "json" } });`,
      "scripts/land.test.ts": `import { land } from "./land.ts";\nimport { fake } from "./land.fake.ts";`,
      "scripts/land.ts": `const WORKFLOW = ".forgejo/workflows/check.yml";`,
      "scripts/land.fake.ts": `const run = { workflow: "check.yml" };`,
      "scripts/gate/cut.test.ts": 'const notes = readFileSync(`${root}/RELEASE.md`, "utf8");',
      "scripts/census.test.ts": `const licence = readFileSync("./LICENSE.md", "utf8");`,
      "scripts/open.test.ts":
        'const at = (dir: string, file: string, lang: string) => [`${dir}/${file}`, `${lang}fr.json`, "src"];',
      "scripts/tools/pins.test.ts": `const pins = readFileSync(path.join(import.meta.dirname, "pins.json"), "utf8");`,
    }),
  );

  it.each<[string, ReadonlyArray<string>, ReadonlyArray<string>]>([
    ["a URL from the test's folder", ["README.md"], ["packages/renderer/test/coming.test.ts"]],
    ["a join from the repo's root", ["DONATE.md"], ["scripts/donate.test.ts"]],
    ["a join from the test's folder", ["i18n/strict.json"], ["scripts/i18n.test.ts"]],
    [
      "a template naming a folder",
      ["packages/os/test/captured/windows-display-language.json"],
      ["packages/os/test/region.test.ts"],
    ],
    [
      "a helper the test imports",
      ["packages/shell/src/preload.cjs"],
      ["packages/renderer/test/screens/settings.test.ts"],
    ],
    [
      "a catalog the code it imports imports",
      ["packages/client/src/locales/fr.json"],
      ["packages/client/test/language.test.ts"],
    ],
    ["a template from an interpolated root", ["RELEASE.md"], ["scripts/gate/cut.test.ts"]],
    ["a path from the folder tests run in", ["LICENSE.md"], ["scripts/census.test.ts"]],
    [
      "none for a path product code names as data, or a bare name elsewhere than beside the namer or at the root",
      [".forgejo/workflows/check.yml"],
      [],
    ],
    ["a bare name beside the test", ["scripts/tools/pins.json"], ["scripts/tools/pins.test.ts"]],
    [
      "none for a template with no name, an interpolated name with no slash, or a bare word",
      ["src/a.json", "packages/x/src/b/fr.json"],
      [],
    ],
    ["none for source, which imports reach", ["packages/client/src/language.ts"], []],
  ])("finds the tests that read a changed file: %s", (_how, changed, readers) => {
    expect([...readersOf(texts, changed)].toSorted()).toEqual(readers);
  });
});

describe("runsRenderer", () => {
  const screens = "packages/renderer/test/screens/queue.test.ts";
  it.each<[string, string, string, boolean]>([
    ["the renderer's source", screens, "packages/renderer/src/view/row.tsx", true],
    ["the client's text, which every screen shows", screens, "packages/client/src/text.ts", true],
    ["the client's words in a language", screens, "packages/client/src/locales/en.json", true],
    [
      "but not their source with its notes, whose build is what a screen shows",
      screens,
      "packages/client/src/locales/en.source.json",
      false,
    ],
    [
      "but not the client's other code, which a screens test reaches only through what it imports",
      screens,
      "packages/client/src/session.ts",
      false,
    ],
    ["nor the renderer's own tests", screens, "packages/renderer/test/screens/journey.ts", false],
    [
      "and a test that scans the renderer's source reads all of it",
      "packages/renderer/test/controls.test.ts",
      "packages/renderer/src/screens/signins/SignInsScreen.tsx",
      true,
    ],
    [
      "but that test not the client's text, which it never reads",
      "packages/renderer/test/controls.test.ts",
      "packages/client/src/text.ts",
      false,
    ],
    [
      "and only for a screens test",
      "packages/renderer/test/view/row.test.ts",
      "packages/renderer/src/view/row.tsx",
      false,
    ],
  ])("a change to %s can fail a screens test it doesn't import", (_n, file, changed, can) => {
    expect(runsRenderer(file, changed)).toBe(can);
  });
});

describe("RENDERER_SOURCE_SCANS", () => {
  const tests = new URL("../../packages/renderer/test/", import.meta.url);
  const listed = RENDERER_SOURCE_SCANS.map((p) => p.replace("packages/renderer/test/", ""));

  it("names the renderer's tests that list its source folder from disk, each of which exists", () => {
    const scanning = readdirSync(tests)
      .filter((f) => f.endsWith(".test.ts"))
      .filter((f) => {
        const text = readFileSync(new URL(f, tests), "utf8");
        return /readdirSync\(/.test(text) && /new URL\(\s*["']\.\.\/src\/["']/.test(text);
      });
    // controls.test.ts and layout.test.ts walk the source folder; a test that lists
    // another folder of it (the locales) imports what it checks, which `related` names.
    expect(listed).toEqual(expect.arrayContaining(scanning.filter((f) => f !== "catalog.test.ts")));
    for (const f of listed) expect(readdirSync(tests)).toContain(f);
  });
});

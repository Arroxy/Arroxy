// The rule that decides which branches' joins run their real-tool tests on
// Windows too: a change is cleared only when every file it changes is
// plainly neutral.

import { describe, expect, it } from "vitest";
import { touchesWindows } from "./windows-matters.ts";

type Side = "before" | "after";
/** A change of `files`, each given its text before and after, undefined where absent. */
const needs = (
  files: Readonly<Record<string, readonly [string | undefined, string | undefined]>>,
): boolean =>
  touchesWindows(Object.keys(files), (p, side: Side) => files[p]?.[side === "before" ? 0 : 1]);

const same = (text: string): readonly [string, string] => [text, text];

describe("touchesWindows", () => {
  it("clears a change of docs, screen text and plain logic, which is what most branches are", () => {
    expect(
      needs({
        "docs/notes.md": same("# A decision"),
        "packages/renderer/src/screens/Queue.tsx": same("export const Queue = () => <p>Queue</p>;"),
        "packages/client/src/words.json": same('{"pause": "Pause"}'),
        "packages/core/src/pace.ts": same("export const next = (n: number) => n + 1;"),
      }),
    ).toBe(false);
  });

  it.each([
    ["a file path", "packages/core/src/where.ts", 'import { join } from "node:path";'],
    ["a Windows path", "packages/core/src/where.ts", 'const p = "C:\\\\tools\\\\yt-dlp";'],
    ["a platform check", "packages/shell/src/menu.ts", 'if (process.platform === "darwin") {}'],
    ["deleting files", "packages/core/src/clean.ts", "await rm(folder, { recursive: true });"],
    ["unpacking", "packages/engine/src/get.ts", 'run("tar", ["-xf", archive]);'],
    ["a spawned process", "packages/engine/src/run.ts", "const child = spawn(tool, args);"],
    ["a word about Windows", "packages/shell/src/end.ts", "// Windows ends the session itself"],
    ["a shell tool", "packages/core/src/sync.ts", 'run("git", ["fetch"]);'],
  ])("checks a change that adds %s", (_name, path, text) => {
    expect(needs({ [path]: ["export {};", `export {};\n${text}`] })).toBe(true);
  });

  it("checks a change that removes what Windows does differently, since the file's old text counts", () => {
    expect(needs({ "packages/core/src/run.ts": ["spawn(tool);\nexport {};", "export {};"] })).toBe(
      true,
    );
  });

  it("checks a deleted file by its old text and a renamed one by both names", () => {
    expect(needs({ "packages/core/src/run.ts": ["spawn(tool);", undefined] })).toBe(true);
    expect(needs({ "packages/core/src/old.ts": ["export {};", undefined] })).toBe(false);
    expect(
      needs({
        "packages/core/src/old.ts": ["export {};", undefined],
        "packages/core/src/new.ts": [undefined, "export {};"],
      }),
    ).toBe(false);
  });

  it("checks one such file among neutral ones", () => {
    expect(
      needs({
        "docs/x.md": same("words"),
        "packages/core/src/a.ts": same("export {};"),
        "packages/core/src/b.ts": same('import { rm } from "node:fs/promises";'),
      }),
    ).toBe(true);
  });

  it.each([
    "package.json",
    "packages/core/package.json",
    "packages/core/tsconfig.json",
    "packages/blackbox/test/pause.test.ts",
    "packages/os/src/processes.ts",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "scripts/land.ts",
    ".forgejo/workflows/queue.yml",
    "vitest.config.ts",
    "packages/renderer/public/icon.png",
    "packages/core/src/Makefile",
  ])("checks a change of %s, which is not plainly neutral, whatever its text says", (path) => {
    expect(needs({ [path]: same("export {};") })).toBe(true);
  });

  it("checks a file it couldn't read on either side", () => {
    expect(needs({ "packages/core/src/a.ts": [undefined, undefined] })).toBe(true);
  });
});

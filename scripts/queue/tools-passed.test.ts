import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { git } from "../git.ts";
import { stillCovered } from "./tools-passed.ts";

process.env["GIT_CONFIG_COUNT"] = "1";
process.env["GIT_CONFIG_KEY_0"] = "commit.gpgsign";
process.env["GIT_CONFIG_VALUE_0"] = "false";

let repo: string;

const commit = (files: Readonly<Record<string, string | null>>): string => {
  for (const [f, text] of Object.entries(files)) {
    if (text === null) git(["rm", "-q", f], repo);
    else {
      mkdirSync(dirname(join(repo, f)), { recursive: true });
      writeFileSync(join(repo, f), text);
      git(["add", f], repo);
    }
  }
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "c"], repo);
  return git(["rev-parse", "HEAD"], repo).trim();
};

const media = "packages/core/test/media.tools.test.ts";
const gallery = "packages/core/test/gallery.tools.test.ts";
const screen = "packages/renderer/test/screens/queue.test.ts";
const files = [media, gallery, screen];

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), "tools-passed-")));
  git(["init", "-q", "-b", "next", repo]);
  commit({
    "packages/core/src/media.ts": "m\n",
    "packages/core/test/fixtures/media.json": "{}\n",
    "notes.md": "n\n",
    "package.json": "{}\n",
    "scripts/tools/pins.json": "{}\n",
    "scripts/tools/build.ts": "b\n",
    "scripts/ci-gate.ts": "g\n",
    "scripts/queue/decide.ts": "d\n",
    "vitest.config.ts": "v\n",
  });
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("what a branch's last passed check still covers at a rejoin", () => {
  // `reached` stands in for vitest's imports: media.ts reaches the media test alone.
  const reached = (paths: ReadonlyArray<string>) =>
    paths.flatMap((p) => (p === "packages/core/src/media.ts" ? [media] : []));

  it.each([
    ["nothing changed", {}, files],
    ["only prose changed", { "notes.md": "more\n" }, files],
    [
      "a module one test imports changed",
      { "packages/core/src/media.ts": "m2\n" },
      [gallery, screen],
    ],
    ["a test file itself changed", { [gallery]: "g2\n" }, [media, screen]],
    ["a script's module changed", { "scripts/queue/decide.ts": "d2\n" }, files],
    ["a fixture changed", { "packages/core/test/fixtures/media.json": "[]\n" }, []],
    ["the tools' pins changed", { "scripts/tools/pins.json": '{"a":1}\n' }, []],
    ["the tools' build changed", { "scripts/tools/build.ts": "b2\n" }, []],
    ["a CI script changed", { "scripts/ci-gate.ts": "g2\n" }, []],
    ["the test config changed", { "vitest.config.ts": "v2\n" }, []],
    ["the package manifest changed", { "package.json": '{"a":1}\n' }, []],
    ["a module was deleted", { "packages/core/src/media.ts": null }, []],
  ] as const)(
    "after %s, the pass covers the files the change doesn't reach",
    (_, change, covered) => {
      const at = git(["rev-parse", "HEAD"], repo).trim();
      const now = Object.keys(change).length === 0 ? at : commit(change);
      expect(
        stillCovered({ pass: { sha: at, files, at: 0 }, files, sha: now, main: repo, reached }),
      ).toEqual(covered);
    },
  );
});

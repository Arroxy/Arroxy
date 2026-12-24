import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Source } from "../../packages/client/src/catalogSource.ts";
import { builtFrom, jsonText } from "../i18n.ts";
import { ensureDriver, mergeJson } from "./merge.ts";
import { git } from "../git.ts";

const STATE = "i18n/state/de.json";
const SOURCE = "packages/client/src/locales/en.source.json";
const EN = "packages/client/src/locales/en.json";

const record = (hash: string, back = "") => ({
  hash,
  meaning: `m${hash}`,
  review: "ok",
  ...(back === "" ? {} : { back }),
});

/** A state file as `pnpm i18n` writes it: each string recorded once reviewed, a new one last. */
const state = (client: Record<string, unknown>) =>
  jsonText({ client, renderer: {}, core: {}, models: { translate: "opus" } });

describe("the words' files merge by key", () => {
  it("a merged en.json is the build of the merged en.source.json, either order", () => {
    const leaf = (text: string) => ({ text, note: `Says ${text}.` });
    const src = (more: Record<string, unknown>, group: Record<string, unknown> = {}) =>
      ({ a: { one: leaf("One"), ...more, two: leaf("Two") }, ...group }) as unknown as Source;
    const sides = [
      src({ x: leaf("X") }, { g: { p: leaf("P") } }),
      src({ y: leaf("Y") }, { g: { q: leaf("Q") } }),
    ] as const;
    for (const [ours, theirs] of [sides, [sides[1], sides[0]]] as const) {
      const source = mergeJson(jsonText(src({})), jsonText(ours), jsonText(theirs), SOURCE);
      const en = mergeJson(builtFrom(src({})), builtFrom(ours), builtFrom(theirs), EN);
      expect(source).toBeDefined();
      expect(en).toBe(builtFrom(JSON.parse(source!) as Source));
    }
  });

  it("two records that name other models as the last ones run still merge, keeping this side's", () => {
    const file = (review: string, client: Record<string, unknown>) =>
      jsonText({ client, models: { translate: "t", review } });
    const merged = mergeJson(
      file("r1", {}),
      file("r2", { "a.a": record("a") }),
      file("r3", { "a.b": record("b") }),
      STATE,
    );
    expect(JSON.parse(merged ?? "null")).toEqual({
      client: { "a.a": record("a"), "a.b": record("b") },
      models: { translate: "t", review: "r2" },
    });
  });
});

// The definition `land` writes into a clone runs the checkout's own copy of
// the driver; where that can't run, git's line merge must still leave its
// markers, never one side's file.
describe("a clone's own merges, with the driver land writes into its config", () => {
  const base = { "a.one": record("1"), "a.two": record("2") };

  it.each([
    ["merge strings added beside each other", true, "added", "clean"],
    ["leave markers for one string changed both ways", true, "changed", "markers"],
    ["leave markers in a checkout that predates the driver", false, "added", "markers"],
  ] as const)("%s", (_, driver, change, outcome) => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), "words-merge-")));
    try {
      const run = (...args: ReadonlyArray<string>) =>
        git(
          ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
          repo,
        );
      run("init", "-q", "-b", "main");
      mkdirSync(join(repo, "i18n", "state"), { recursive: true });
      writeFileSync(join(repo, ".gitattributes"), "i18n/state/*.json merge=i18n\n");
      if (driver) {
        mkdirSync(join(repo, "scripts", "i18n"), { recursive: true });
        copyFileSync(
          join(import.meta.dirname, "merge.ts"),
          join(repo, "scripts", "i18n", "merge.ts"),
        );
      }
      ensureDriver(repo);
      const file = join(repo, STATE);
      const save = (client: Record<string, unknown>, message: string) => {
        writeFileSync(file, state(client));
        run("add", "-A");
        run("commit", "-q", "-m", message);
      };
      save(base, "base");
      run("checkout", "-q", "-b", "other");
      save(
        change === "added" ? { ...base, "a.b": record("b") } : { ...base, "a.one": record("b") },
        "b",
      );
      run("checkout", "-q", "main");
      save(
        change === "added" ? { ...base, "a.a": record("a") } : { ...base, "a.one": record("a") },
        "a",
      );
      const merged = spawnSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@t",
          "-c",
          "commit.gpgsign=false",
          "merge",
          "-q",
          "--no-edit",
          "other",
        ],
        { cwd: repo, encoding: "utf8" },
      );
      const text = readFileSync(file, "utf8");
      if (outcome === "clean") {
        expect(merged.status).toBe(0);
        expect(Object.keys((JSON.parse(text) as { client: object }).client).toSorted()).toEqual([
          "a.a",
          "a.b",
          "a.one",
          "a.two",
        ]);
      } else {
        expect(merged.status).not.toBe(0);
        expect(text).toMatch(/^<<<<<<< HEAD$[\s\S]*^=======$[\s\S]*^>>>>>>> other$/m);
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

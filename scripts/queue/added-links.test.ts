import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { newLinks } from "./added-links.ts";

it("lists each link a stack's commits add in a line or a message, one a later commit takes out too, but none to an example or fixture host or that the base holds", () => {
  const root = mkdtempSync(join(tmpdir(), "added-links-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: ReadonlyArray<string>) =>
    execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t.test", ...args], {
      encoding: "utf8",
    }).trim();
  const commit = (message: string, text: string) => {
    writeFileSync(join(root, "a.ts"), text);
    git("add", "a.ts");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  const base = commit("base", "see https://photos.site/p/1. https://photos.site/a_(1)\n");
  const own = `"https://photos.site/p/12"; // http://jo:pw@fixture.test:80/a https://www.example.org/b http://127.0.0.1:1/c,https://photos.site/a_(2)`;
  commit("add", `see https://photos.site/p/1 again\n${own}\n`);
  const tip = commit("fix: as in https://forum.site/t/7, gone\n", "nothing\n");
  expect(newLinks(root, base, tip)).toEqual([
    { link: "https://photos.site/p/12", where: "a.ts:2" },
    { link: "https://photos.site/a_(2", where: "a.ts:2" },
    { link: "https://forum.site/t/7", where: `message of ${git("rev-parse", "--short", tip)}` },
  ]);
});

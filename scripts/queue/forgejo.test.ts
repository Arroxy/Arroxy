import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../git.ts";
import { windowsRunCommand } from "./forgejo.ts";

describe("a Windows run on request", () => {
  let repo: string;
  beforeEach(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), "forgejo-")));
    git(["init", "-q", repo]);
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it("is a dispatch of manual.yml on the branch, runner windows, to the forgejo remote's API", () => {
    git(["remote", "add", "forgejo", "https://forgejo.example/antonio/arroxy.git"], repo);
    const command = windowsRunCommand("feat/a-change", repo);
    expect(command).toContain(
      "https://forgejo.example/api/v1/repos/antonio/arroxy/actions/workflows/manual.yml/dispatches",
    );
    expect(command).toContain(`'{"ref":"feat/a-change","inputs":{"runner":"windows"}}'`);
  });
});

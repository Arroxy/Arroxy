import { execFileSync, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Config } from "./config.ts";
import type { Row } from "./record.ts";
import { appendRow, create, openRecord } from "./vault.ts";

process.env["GIT_AUTHOR_NAME"] = process.env["GIT_COMMITTER_NAME"] = "t";
process.env["GIT_AUTHOR_EMAIL"] = process.env["GIT_COMMITTER_EMAIL"] = "t@example.com";

let root = "";
let c: Config;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "gate-vault-"));
  const workTree = path.join(root, "notes");
  fs.mkdirSync(path.join(workTree, "Releases"), { recursive: true });
  fs.mkdirSync(path.join(root, "store"));
  execFileSync("git", ["init", "-q", "--separate-git-dir", path.join(root, "notes.git"), workTree]);
  fs.rmSync(path.join(workTree, ".git"));
  c = {
    records: path.join(workTree, "Releases"),
    vault: { workTree, gitDir: path.join(root, "notes.git") },
    store: path.join(root, "store"),
    serve: { port: 8790 },
    machines: {},
  };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const ROW: Row = {
  key: "build/candidate",
  phase: "ended",
  where: "-",
  run: "1",
  start: "2026-11-17T20:00:00Z",
  end: "2026-11-17T21:00:00Z",
  verdict: "red",
  note: "-",
};
const HEADER = {
  version: "0.8.0",
  commit: "c".repeat(40),
  parent: "p".repeat(40),
  number: 1,
  dryRun: true,
  runner: "r".repeat(40),
  opened: "2026-11-17T19:00:00Z",
};
const git = (...args: ReadonlyArray<string>) =>
  execFileSync("git", ["--git-dir", c.vault.gitDir, "--work-tree", c.vault.workTree, ...args], {
    encoding: "utf8",
  });

describe("the records in the notes", () => {
  it("commits the record with each row, and with it only the files the row names", () => {
    const file = create(c, HEADER);
    const other = path.join(c.vault.workTree, "Other note.md");
    fs.writeFileSync(other, "someone's work in progress\n");
    git("add", other);
    const sums = path.join(c.records, "0.8.0 dry run 1 SHA256SUMS.txt");
    fs.writeFileSync(sums, "sums\n");
    appendRow(c, file, ROW, [sums]);
    expect(git("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort()).toEqual([
      "Releases/0.8.0 dry run 1 SHA256SUMS.txt",
      "Releases/0.8.0 dry run 1.md",
    ]);
    expect(git("status", "--porcelain", "--", other)).toMatch(/^A /);
    expect(openRecord(c)?.rows).toEqual([ROW]);
  });

  it.each([
    ["left uncommitted", () => {}],
    ["committed by hand", (file: string) => git("commit", "-q", "-m", "fix a row", "--", file)],
  ])("stops at a hand edit in the runner's format, %s", (_, after) => {
    const file = create(c, HEADER);
    appendRow(c, file, ROW);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("| red |", "| green |"));
    after(file);
    expect(() => appendRow(c, file, { ...ROW, key: "build/parent" })).toThrow(/by hand/);
  });

  it("takes a row back out when its commit fails, so the next append goes on", () => {
    const file = create(c, HEADER);
    const hook = path.join(c.vault.gitDir, "hooks", "pre-commit");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    expect(() => appendRow(c, file, ROW)).toThrow();
    fs.rmSync(hook);
    appendRow(c, file, ROW);
    expect(openRecord(c)?.rows).toEqual([ROW]);
  });

  it("waits while another git command holds the notes' index, then commits the row", async () => {
    const file = create(c, HEADER);
    const index = path.join(c.vault.gitDir, "index.lock");
    fs.writeFileSync(index, "");
    const vault = new URL("./vault.ts", import.meta.url).pathname;
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { appendRow } from ${JSON.stringify(vault)};
         appendRow(JSON.parse(process.argv[1]), process.argv[2], JSON.parse(process.argv[3]));`,
        JSON.stringify(c),
        file,
        JSON.stringify(ROW),
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let said = "";
    const exited = new Promise<number | null>((done) => child.on("close", done));
    child.stderr.on("data", (d: Buffer) => {
      said += d.toString();
      // Another agent's commit ends: its lock goes.
      if (said.includes("index.lock")) fs.rmSync(index, { force: true });
    });
    expect(await exited, said).toBe(0);
    expect(said).toMatch(/waiting/);
    expect(openRecord(c)?.rows).toEqual([ROW]);
    expect(git("status", "--porcelain", "--", file)).toBe("");
  });

  it("stages a row in the shared index only inside its own commit, where no other commit can take it", () => {
    const file = create(c, HEADER);
    const sums = path.join(c.records, "0.8.0 dry run 1 SHA256SUMS.txt");
    fs.writeFileSync(sums, "sums\n");
    // Runs inside the row's commit: what a plain commit by someone else would take from the shared index.
    const hook = path.join(c.vault.gitDir, "hooks", "pre-commit");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(
      hook,
      '#!/bin/sh\nGIT_INDEX_FILE="$(git rev-parse --absolute-git-dir)/index" git diff --cached --quiet\n',
      { mode: 0o755 },
    );
    appendRow(c, file, ROW, [sums]);
    expect(openRecord(c)?.rows).toEqual([ROW]);
    expect(git("show", "--name-only", "--format=", "HEAD").trim().split("\n").sort()).toEqual([
      "Releases/0.8.0 dry run 1 SHA256SUMS.txt",
      "Releases/0.8.0 dry run 1.md",
    ]);
  });

  it("clears a lock whose holder is gone", () => {
    const file = create(c, HEADER);
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    fs.mkdirSync(path.join(c.store, "record.lock"));
    fs.writeFileSync(path.join(c.store, "record.lock", "pid"), String(gone));
    appendRow(c, file, ROW);
    expect(openRecord(c)?.rows).toEqual([ROW]);
  });
});

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { messageScan, publicScan } from "./public-scan.ts";

// Hand-written: a stand-in for the maintainer's own list, which the
// repository can't hold.
const PATTERN = "# the maintainer's hosts\nhome-box\\.lan\n\n/Users/someone\\b\n";

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

/** A repository with a base commit, a pattern file beside it, and a way to commit on top. */
const repo = (pattern: string | null = PATTERN) => {
  dir = mkdtempSync(join(tmpdir(), "public-scan-"));
  const root = join(dir, "repo");
  mkdirSync(root);
  const file = join(dir, "pattern");
  if (pattern !== null) writeFileSync(file, pattern);
  const git = (...args: ReadonlyArray<string>) =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
      },
    }).trim();
  const write = (files: Readonly<Record<string, string | Buffer>>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  git("init", "-q");
  write({ "kept.txt": "home-box.lan was here\n" });
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const base = git("rev-parse", "HEAD");
  const commit = (message: string, files: Readonly<Record<string, string | Buffer>> = {}) => {
    write(files);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  /** The scan's hit lines without their commits' hashes, or its `unchecked` reason. */
  const scan = (): ReadonlyArray<string> | string => {
    const r = publicScan(root, base, "HEAD", file);
    return "hits" in r ? r.hits.map((l) => l.replace(/^[0-9a-f]{10} /, "")) : r.unchecked;
  };
  return { git, commit, scan, base, root, file };
};

describe("a stack bound for GitHub", () => {
  it("is refused for a message that names a record outside the repository or a private host", () => {
    const r = repo();
    r.commit("fix(core): pausing keeps the file\n\nAs D12 says.");
    r.commit("fix(core): retries reach home-box.lan");
    r.commit("fix(core): a plain message\n\nReviewed: a fresh review found nothing.");
    expect(r.scan()).toEqual(["its message: D12", "its message: home-box.lan"]);
  });

  it("has each message refused by the same rules when a message is read alone", () => {
    const r = repo();
    r.commit("fix(core): retries reach home-box.lan\n\nAs D12 says.");
    const file = join(dir!, "pattern");
    expect(messageScan("fix(core): retries reach home-box.lan\n\nAs D12 says.", file)).toEqual({
      hits: (r.scan() as ReadonlyArray<string>).map((l) => l.replace(/^its message: /, "")),
    });
    expect(
      messageScan(
        "fix(core): a plain message\n\nReviewed: a fresh review (agent a0c312b83bd591d0b, session 6ece44d2-5e37-4db5-aaf4-b2888e88f27d, call toolu_01AbC, thread mcp:launch:77adcea2) found nothing.",
        file,
      ),
    ).toEqual({
      hits: [
        "a0c312b83bd591d0b",
        "6ece44d2-5e37-4db5-aaf4-b2888e88f27d",
        "toolu_01AbC",
        "mcp:launch:77adcea2",
      ],
    });
    expect(
      messageScan(
        "fix(core): a plain message, as ce57aa8d13 and 3f7721b193a4c5d6e7f8 left it",
        file,
      ),
    ).toEqual({ hits: [] });
    expect(messageScan("fix(core): a plain message", join(dir!, "missing"))).toEqual({
      unchecked: expect.stringMatching(/is missing or unreadable/),
    });
  });

  it("is refused for a line it adds in any file, whatever its path's characters, and never for a line it removes", () => {
    const r = repo();
    // Git quotes a path with a quote mark, a tab or a non-ASCII letter in it;
    // Windows forbids the first two in a file name, so it checks the third.
    const quoted = process.platform === "win32" ? "ünï code.txt" : 'quo"te\tx.txt';
    r.commit("chore: one", {
      "kept.txt": "gone\n",
      "with space.txt": "at /Users/someone/x\n",
      "café.txt": "see O1234\n",
      [quoted]: "home-box.lan\n",
      "plus.txt": "++ looks like a header\nhome-box.lan after it\n",
    });
    expect((r.scan() as ReadonlyArray<string>).toSorted()).toEqual(
      [
        `${quoted}: home-box.lan`,
        "café.txt: O1234",
        "plus.txt: home-box.lan",
        "with space.txt: /Users/someone",
      ].toSorted(),
    );
  });

  it("is refused for a path it adds or renames to, and for private text inside a binary file", () => {
    const r = repo();
    r.commit("chore: one", { "docs/home-box.lan.md": "nothing here\n" });
    r.git("mv", "kept.txt", "moved.txt");
    r.commit("chore: two", {
      "fixture.db": Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from("/Users/someone/db")]),
    });
    expect(r.scan()).toEqual(["docs/home-box.lan.md: home-box.lan", "fixture.db: /Users/someone"]);
  });

  it("isn't refused for the references refs-check's own files name, nor for a rename that keeps a file's lines", () => {
    const r = repo();
    r.commit("test: refs-check names what it refuses", {
      "scripts/refs-check.test.ts": 'expect(refs({ a: "D12" }))\n',
    });
    r.git("mv", "kept.txt", "renamed.txt");
    r.commit("chore: rename");
    expect(r.scan()).toEqual([]);
  });

  it("is unchecked without a pattern file, with an empty one, or with one that isn't a regular expression; the pattern ignores case", () => {
    const missing = repo(null);
    missing.commit("chore: plain");
    expect(missing.scan()).toMatch(/^the private pattern .* is missing or unreadable/);
    const empty = repo("# nothing but comments\n");
    empty.commit("chore: plain");
    expect(empty.scan()).toMatch(/lists nothing/);
    const broken = repo("home-box(\n");
    broken.commit("chore: plain");
    expect(broken.scan()).toMatch(/isn't a regular expression/);
    const upper = repo();
    upper.commit("fix: HOME-BOX.LAN");
    expect(upper.scan()).toEqual(["its message: HOME-BOX.LAN"]);
  });

  it("is refused for a message citing a commit off the public history, and unchecked when the private history isn't there to tell", () => {
    const r = repo();
    // The private history: the base; the public one begins after it.  Each
    // git call is a process, slow to start on Windows, so a commit that
    // never landed is made without a checkout.
    const privateOne = r.base;
    r.git("update-ref", "refs/remotes/forgejo/archive/pre-release-1", privateOne);
    r.commit("fix: public", { "a.txt": "a\n" });
    const publicOne = r.git("rev-parse", "HEAD");
    const nowhere = r.git(
      "commit-tree",
      `${privateOne}^{tree}`,
      "-p",
      privateOne,
      "-m",
      "fix: never landed",
    );
    const scanFrom = (from: string) => {
      const out = publicScan(r.root, from, "HEAD", r.file);
      return "hits" in out ? out.hits.map((l) => l.replace(/^[0-9a-f]{10} /, "")) : out.unchecked;
    };
    // Whole hashes: a short one of a commit made now may by chance be all
    // digits, which the rule doesn't read as a hash.
    r.commit(
      `fix: as ${publicOne} left it, not ${privateOne} nor ${nowhere}, by agent a0c312b83bd591d0b, in 2026 and deadbeef`,
    );
    const hits = scanFrom(publicOne);
    expect(Array.isArray(hits) ? [...hits].toSorted() : hits).toEqual(
      [
        `its message cites a commit not on the public history: ${privateOne}`,
        `its message cites a commit not on the public history: ${nowhere}`,
        "its message: a0c312b83bd591d0b",
      ].toSorted(),
    );
    r.git("update-ref", "-d", "refs/remotes/forgejo/archive/pre-release-1");
    expect(scanFrom(publicOne)).toMatch(/archive\/pre-release-1 is missing/);
  });
});

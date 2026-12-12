import { describe, expect, it } from "vitest";
import { checkParent, type CutIo, openCut, openOptions, openParentCut } from "./cut.ts";

const CANDIDATE = "c".repeat(40);
const CUT = "u".repeat(40);

/** Git and GitHub as the cut's checks read them: `trees` by commit, `onMain` the cut's place, `diff` the name-status lines. */
const io = (
  o: {
    trees?: Readonly<Record<string, string>>;
    onMain?: boolean;
    diff?: string;
    onGitHub?: ReadonlyArray<string>;
    /** The files `ls-tree` finds under the folder left out, by commit. */
    kept?: Readonly<Record<string, string>>;
  } = {},
): CutIo & { readonly calls: Array<string> } => {
  const calls: Array<string> = [];
  const trees = o.trees ?? { [CANDIDATE]: "t1", [CUT]: "t1" };
  return {
    calls,
    git: (args) => {
      calls.push(args.join(" "));
      if (args[0] === "rev-parse" && args[1] === "--verify") return `${args[2]?.split("^")[0]}\n`;
      if (args[0] === "rev-parse") return `${trees[args[1]?.split("^")[0] ?? ""]}\n`;
      // The folder as a pathspec with its slash, below the cut, or the real command would find nothing.
      if (args[0] === "ls-tree")
        return args.slice(0, 3).join(" ") === "ls-tree -r --name-only" &&
          args.slice(4).join(" ") === "-- .forgejo/"
          ? (o.kept?.[args[3] ?? ""] ?? "")
          : "";
      if (args[0] === "diff")
        return args.slice(-2).join(" ") === `${CANDIDATE} ${CUT}` ? (o.diff ?? "") : "";
      return "";
    },
    gitOk: () => o.onMain ?? true,
    onGitHub: async (sha) => (o.onGitHub ?? []).includes(sha),
  };
};

describe("openCut", () => {
  it("fetches GitHub's main and names the cut with its tree when it is the candidate's", () => {
    const reads = io();
    expect(openCut(reads, CANDIDATE, CUT)).toEqual({ commit: CUT, tree: "t1" });
    expect(reads.calls[0]).toBe("fetch -q origin main");
  });

  it("refuses a cut that isn't on GitHub's main", () => {
    expect(() => openCut(io({ onMain: false }), CANDIDATE, CUT)).toThrow(/isn't on GitHub's main/);
  });

  it("refuses a cut whose tree differs from the candidate's, naming where", () => {
    const reads = io({ trees: { [CANDIDATE]: "t1", [CUT]: "t2" }, diff: "M\tsrc/a.ts\n" });
    expect(() => openCut(reads, CANDIDATE, CUT)).toThrow(/differ at src\/a\.ts/);
  });

  it("takes a cut that lacks only the folder it was told to leave out, and records it", () => {
    const reads = io({
      trees: { [CANDIDATE]: "t1", [CUT]: "t2" },
      diff: "D\t.forgejo/workflows/a.yml\n",
    });
    expect(openCut(reads, CANDIDATE, CUT, ".forgejo/")).toEqual({
      commit: CUT,
      tree: "t2",
      leavesOut: ".forgejo/",
    });
    expect(() => openCut(reads, CANDIDATE, CUT)).toThrow(/isn't the candidate's/);
  });
});

describe("checkParent", () => {
  it("refuses a parent GitHub's repository doesn't have, saying it must be pushed", async () => {
    await expect(checkParent(io(), "p".repeat(40))).rejects.toThrow(/has no commit .*pushed/);
    await expect(checkParent(io({ onGitHub: ["p".repeat(40)] }), "p".repeat(40))).resolves.toBe(
      undefined,
    );
  });
});

describe("openOptions", () => {
  const P = "a".repeat(40);
  const usage = { usage: expect.stringMatching(/^open <commit>/) };

  it("takes a dry run with no cut, and its own parent when named", () => {
    expect(openOptions(["abc", "--version", "1.0.0", "--dry-run"])).toEqual({
      commit: "abc",
      version: "1.0.0",
      dryRun: true,
    });
    expect(openOptions(["abc", "--version", "1.0.0", "--dry-run", "--parent", P])).toMatchObject({
      parent: P,
    });
  });

  it("takes a release with its cut and a parent, and names the folder --without-forgejo leaves out", () => {
    expect(
      openOptions(["abc", "--version", "1.0.0", "--cut", CUT, "--parent", P, "--without-forgejo"]),
    ).toEqual({
      commit: "abc",
      version: "1.0.0",
      dryRun: false,
      cut: CUT,
      parent: P,
      leavesOut: ".forgejo/",
    });
    expect(
      openOptions(["abc", "--version", "1.0.0", "--cut", CUT, "--parent", P]),
    ).not.toHaveProperty("leavesOut");
  });

  it.each([
    ["no version", ["abc", "--dry-run"]],
    ["no commit", ["--version", "1.0.0", "--dry-run"]],
    ["a release with no cut", ["abc", "--version", "1.0.0", "--parent", "a".repeat(40)]],
    [
      "--without-forgejo with no cut",
      ["abc", "--version", "1.0.0", "--parent", "a".repeat(40), "--without-forgejo"],
    ],
    [
      "a release with no parent, which `<commit>^` can't name for GitHub",
      ["abc", "--version", "1.0.0", "--cut", "u".repeat(40)],
    ],
    [
      "a release whose parent isn't a full sha",
      ["abc", "--version", "1.0.0", "--cut", "u".repeat(40), "--parent", "HEAD~1"],
    ],
    ["a dry run with a cut", ["abc", "--version", "1.0.0", "--dry-run", "--cut", "u".repeat(40)]],
    [
      "a dry run with --without-forgejo",
      ["abc", "--version", "1.0.0", "--dry-run", "--without-forgejo"],
    ],
    ["two commits", ["abc", "def", "--version", "1.0.0", "--dry-run"]],
  ])("answers the usage for %s", (_, args) => {
    expect(openOptions(args)).toEqual(usage);
  });
});

describe("--without-forgejo leaves the whole folder out", () => {
  const gone = "D\t.forgejo/a.yml\n";
  const trees = { [CANDIDATE]: "t1", [CUT]: "t2" };

  it("refuses a cut that still holds a file of the folder, naming it", () => {
    const reads = io({ trees, diff: gone, kept: { [CUT]: ".forgejo/b.yml\n" } });
    expect(() => openCut(reads, CANDIDATE, CUT, ".forgejo/")).toThrow(
      /still holds 1 file of \.forgejo\/.*b\.yml/,
    );
  });
});

describe("openParentCut", () => {
  const PARENT = "9".repeat(40);
  const PARENT_CUT = "8".repeat(40);
  // The candidate's parent and the parent cut, whose trees `diff` compares.
  const reads = (o: Parameters<typeof io>[0] = {}) => {
    const base = io({
      ...o,
      trees: { [PARENT]: "p1", [PARENT_CUT]: "p1", ...o.trees },
      onGitHub: [PARENT_CUT],
    });
    const git = base.git;
    return {
      ...base,
      git: (args: ReadonlyArray<string>) =>
        args[0] === "rev-parse" && args[2] === `${CANDIDATE}^`
          ? `${PARENT}\n`
          : args[0] === "diff"
            ? args.slice(-2).join(" ") === `${PARENT} ${PARENT_CUT}`
              ? (o.diff ?? "")
              : ""
            : git(args),
    };
  };

  it("names the parent cut's tree when it is the candidate's parent's, taken from GitHub by its sha", async () => {
    const r = reads();
    expect(await openParentCut(r, CANDIDATE, PARENT_CUT)).toEqual({ tree: "p1" });
    expect(r.calls).toContain(`fetch -q origin ${PARENT_CUT}`);
  });

  it("refuses a parent GitHub doesn't have, and a parent cut whose tree isn't the candidate's parent's", async () => {
    await expect(
      openParentCut({ ...reads(), onGitHub: async () => false }, CANDIDATE, PARENT_CUT),
    ).rejects.toThrow(/has no commit/);
    await expect(
      openParentCut(
        reads({ trees: { [PARENT_CUT]: "p2" }, diff: "M\tsrc/a.ts\n" }),
        CANDIDATE,
        PARENT_CUT,
      ),
    ).rejects.toThrow(
      /the parent cut's tree .* isn't the candidate's parent's .*differ at src\/a\.ts/,
    );
  });

  it("takes a parent cut that lacks only the folder, all of it, and refuses one that keeps a file of it", async () => {
    const lacking = { trees: { [PARENT_CUT]: "p2" }, diff: "D\t.forgejo/a.yml\n" };
    expect(await openParentCut(reads(lacking), CANDIDATE, PARENT_CUT, ".forgejo/")).toEqual({
      tree: "p2",
    });
    await expect(
      openParentCut(
        reads({ ...lacking, kept: { [PARENT_CUT]: ".forgejo/b.yml\n" } }),
        CANDIDATE,
        PARENT_CUT,
        ".forgejo/",
      ),
    ).rejects.toThrow(/still holds 1 file/);
  });
});

import { describe, expect, it } from "vitest";
import {
  checkParent,
  type CutIo,
  openCut,
  openOptions,
  openParentCut,
  queueTipRefusal,
  releaseBranchRefusal,
} from "./cut.ts";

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
  it("refuses a cut that isn't on GitHub's main", () => {
    expect(() => openCut(io({ onMain: false }), CANDIDATE, CUT)).toThrow(/isn't on GitHub's main/);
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

describe("queueTipRefusal", () => {
  const LANDING = { commit: CANDIDATE, tip: CANDIDATE, verdict: "going", failed: [] } as const;

  it("takes the queue's tip while its own run there may still pass", () => {
    expect(queueTipRefusal(LANDING)).toBeUndefined();
  });

  it.each([
    ["neither on next nor the queue's tip", { tip: "d".repeat(40) }, /isn't on next, nor/],
    ["on a Forgejo with no queue", { tip: undefined }, /isn't on next, nor/],
    ["with no run of its own", { verdict: "none" }, /no run of its own on queue/],
    ["whose run is red", { verdict: "red" }, /is red/],
    ["whose run was cancelled", { verdict: "cancelled" }, /was cancelled/],
    ["whose run goes on after a job failed", { failed: ["linux suite"] }, /red \(linux suite\)/],
  ] as const)("refuses a commit %s", (_, o, says) => {
    expect(queueTipRefusal({ ...LANDING, ...o })).toMatch(says);
  });
});

describe("releaseBranchRefusal", () => {
  const PARTS = [
    "linux suite",
    "linux journeys",
    "windows suite",
    "windows journeys",
    "windows packaged",
  ];
  // A full check.yml run as Forgejo lists it: a task per part, named as the
  // workflow's matrix names them (`check (2, linux suite, …)`).
  const full = (
    n: number,
    o: { ref?: string; status?: string; failed?: string; commit?: string } = {},
  ) => ({
    run: {
      index_in_repo: n,
      commit_sha: o.commit ?? CANDIDATE,
      prettyref: o.ref ?? "release-1",
      status: o.status ?? "success",
    },
    jobs: [
      { name: "plan", run_number: n, status: "success" },
      ...PARTS.map((part, i) => ({
        name: `check (${i + 2}, ${part}, x, runner, 40, 30)`,
        run_number: n,
        status: part === o.failed ? "failure" : "success",
      })),
    ],
  });
  const refusal = (
    runs: ReadonlyArray<ReturnType<typeof full>>,
    o: { branch?: string; tip?: string | undefined } = {},
  ) =>
    releaseBranchRefusal({
      commit: CANDIDATE,
      branch: o.branch ?? "release-1",
      tip: "tip" in o ? o.tip : CANDIDATE,
      runs: runs.map((r) => r.run),
      jobs: runs.flatMap((r) => r.jobs),
    });

  it.each([
    {
      case: "the branch has another tip",
      runs: [full(7)],
      o: { tip: "d".repeat(40) },
      says: /tip/,
    },
    {
      case: "Forgejo has no such branch",
      runs: [full(7)],
      o: { tip: undefined },
      says: /no branch/,
    },
    { case: "no run at all", runs: [], o: {}, says: /no green check\.yml run/ },
    {
      case: "the run is another branch's",
      runs: [full(7, { ref: "queue" })],
      o: {},
      says: /no green check\.yml run/,
    },
    {
      case: "the run failed",
      runs: [full(7, { status: "failure" })],
      o: {},
      says: /no green check\.yml run/,
    },
    {
      case: "the run is another commit's",
      runs: [full(7, { commit: "d".repeat(40) })],
      o: {},
      says: /no green check\.yml run/,
    },
    {
      case: "the green jobs are another run's",
      runs: [{ ...full(7), jobs: full(8).jobs }],
      o: {},
      says: /didn't pass linux suite, linux journeys, windows suite, windows journeys, windows packaged$/,
    },
    {
      case: "a part passed only on a rerun",
      runs: [
        {
          ...full(7),
          jobs: [
            ...full(7).jobs,
            {
              name: "check (5, windows journeys, x, runner, 40, 30)",
              run_number: 7,
              status: "failure",
            },
          ],
        },
      ],
      o: {},
      says: /didn't pass windows journeys$/,
    },
    {
      case: "a part failed in a run marked green",
      runs: [full(7, { failed: "windows journeys" })],
      o: {},
      says: /windows journeys/,
    },
    {
      case: "macOS alone ran (the gate's own step 1)",
      runs: [
        {
          ...full(7),
          jobs: [
            {
              name: "check (1, macos, suite and journeys, macos, 55, 45)",
              run_number: 7,
              status: "success",
            },
          ],
        },
      ],
      o: {},
      says: /linux suite/,
    },
    {
      case: "a branch not named release-<n>",
      runs: [full(7, { ref: "queue" })],
      o: { branch: "queue" },
      says: /release-/,
    },
  ])("refuses when $case", ({ runs, o, says }) => {
    expect(refusal(runs, o)).toMatch(says);
  });
});

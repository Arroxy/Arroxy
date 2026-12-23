import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  branchOf,
  clean,
  hosted,
  type Hosted,
  hostedCheck,
  type HostedRun,
} from "./hosted-check.ts";

const STACK = "1234567890abcdef1234567890abcdef12345678";
const TIP = "feedfacefeedfacefeedfacefeedfacefeedface";
/** The stack's branch for a check begun at 0, as `check` begins each. */
const BRANCH = "queue/1234567890ab-0";
const MINE = { id: 7, workflow: "check.yml", event: "workflow_dispatch", branch: BRANCH };

type Look = "going" | "passed" | "failed" | "cancelled" | "outage";

/**
 * GitHub as the check sees it: it holds `branches` and `others`' runs, and
 * answers each look at the check's own run with the next of `looks`, the last
 * one again after it.  `release` starts once that many looks were taken.
 */
const hub = ({
  looks = ["passed"],
  others = [],
  branches = [],
  failing = [],
  release,
  late = 0,
  onLook,
  deaf = 0,
}: {
  readonly looks?: ReadonlyArray<Look>;
  readonly others?: ReturnType<Hosted["going"]>;
  readonly branches?: ReadonlyArray<string>;
  readonly failing?: ReadonlyArray<"push" | "start" | "cancel">;
  readonly release?: number;
  /** When GitHub first lists the check's own run, and its branch after a push that failed, in ms. */
  readonly late?: number;
  /** How many times GitHub fails to remove a branch before it does. */
  readonly deaf?: number;
  /** Another check's branch and run, there from the first look on. */
  readonly onLook?: { readonly branch: string; readonly run: ReturnType<Hosted["going"]>[number] };
} = {}) => {
  const did: Array<string> = [];
  const there = new Set(branches);
  const runs = new Map(others.map((r) => [r.id, r]));
  let look = 0;
  let pushed = false;
  let refusals = deaf;
  const clock = { at: 0 };
  const act = (what: "push" | "start" | "cancel", line: string) => {
    did.push(line);
    if (failing.includes(what)) throw new Error(`${what} timed out`);
  };
  const fake: Hosted = {
    main: () => "a".repeat(40),
    going: () => [
      ...[...runs.values()].filter((x) => x.branch !== BRANCH || clock.at >= late),
      ...(release !== undefined && look >= release
        ? [{ id: 9, workflow: "release.yml", event: "workflow_dispatch", branch: "main" }]
        : []),
    ],
    branches: () =>
      [...there].filter(
        (b) => b !== BRANCH || !failing.includes("push") || !pushed || clock.at >= late,
      ),
    push: (tip, branch) => {
      there.add(branch);
      pushed = true;
      act("push", `push ${tip} ${branch}`);
    },
    start: (branch) => {
      runs.set(MINE.id, { ...MINE, branch });
      act("start", `start ${branch}`);
      return MINE.id;
    },
    run: (): HostedRun => {
      const now = looks[Math.min(look++, looks.length - 1)]!;
      if (onLook !== undefined) {
        there.add(onLook.branch);
        runs.set(onLook.run.id, onLook.run);
      }
      if (now === "outage") throw new Error("no answer");
      if (now !== "going") runs.delete(MINE.id);
      return {
        link: "https://github.example/7",
        ended: now !== "going",
        passed: now === "passed",
        failed: now === "failed",
      };
    },
    cancel: (id) => {
      act("cancel", `cancel ${id}`);
      runs.delete(id);
    },
    remove: (branch) => {
      did.push(`remove ${branch}`);
      if (refusals-- > 0) throw new Error("no answer");
      there.delete(branch);
    },
  };
  return { fake, did, clock, left: () => [...there, ...runs.keys()] };
};

const check = async (
  h: ReturnType<typeof hub>,
  { push = true, refused = "", stopAt = Infinity } = {},
) => {
  const said: Array<string> = [];
  const code = await hostedCheck(
    { stack: STACK, push, minutes: 5 },
    () => (refused === "" ? { tip: TIP, onto: "a".repeat(40), commits: 2 } : { refused }),
    h.fake,
    (l) => said.push(l),
    {
      now: () => h.clock.at,
      sleep: async (ms) => {
        if (h.clock.at + ms >= stopAt) throw new Error("stopped by SIGTERM");
        h.clock.at += ms;
      },
      rest: async (ms) => {
        h.clock.at += ms;
      },
    },
  );
  return { code, said: said.join("\n") };
};

describe("a landing stack's check on GitHub", () => {
  it("without --push says what it would push and changes nothing on GitHub", async () => {
    const h = hub({ branches: ["queue/older"] });
    expect(await check(h, { push: false })).toEqual({
      code: 0,
      said: expect.stringContaining(`would push ${TIP} to ${BRANCH}`),
    });
    expect(h.did).toEqual([]);
  });

  it.each(["release.yml", "publish.yml", "feed.yml"])(
    "pushes nothing for a stack that may not go public, or while GitHub runs %s",
    async (workflow) => {
      const refused = hub();
      expect((await check(refused, { refused: "it may not go public" })).code).toBe(2);
      const busy = hub({ others: [{ id: 1, workflow, event: "release", branch: "main" }] });
      expect(await check(busy)).toEqual({ code: 2, said: expect.stringContaining(workflow) });
      expect([...refused.did, ...busy.did]).toEqual([]);
    },
  );

  it.each([
    ["a run that passes, after an outage", { looks: ["going", "outage", "passed"] }, {}, 0],
    ["a run with a failed job", { looks: ["failed"] }, {}, 1],
    ["a run that passes just as GitHub stops answering", { deaf: 1 }, {}, 0],
    ["a run someone cancelled", { looks: ["cancelled"] }, {}, 2],
    ["a run still going at the time limit", { looks: ["going"] }, {}, 2],
    ["a release that starts meanwhile", { looks: ["going"], release: 2 }, {}, 2],
    ["a wait that is stopped", { looks: ["going"] }, { stopAt: 120_000 }, 2],
    [
      "a wait stopped before GitHub lists its run",
      { looks: ["going"], late: Infinity },
      { stopAt: 1000 },
      2,
    ],
    ["a push that times out, taken by GitHub later", { failing: ["push"], late: 60_000 }, {}, 2],
    ["a start that times out, taken by GitHub later", { failing: ["start"], late: 60_000 }, {}, 2],
    [
      "a push that a signal ends, taken by GitHub later",
      { failing: ["push"], late: 60_000 },
      { stopAt: 1000 },
      2,
    ],
  ] as const)(
    "%s gives its exit code and leaves neither a branch nor a run",
    async (_, github, how, code) => {
      const h = hub(github);
      expect((await check(h, how)).code).toBe(code);
      expect(h.did[0]).toBe(`push ${TIP} ${BRANCH}`);
      expect(h.left()).toEqual([]);
    },
  );

  it("first ends every older stack's check and removes its branch, and touches no other run", async () => {
    const other = { event: "workflow_dispatch", branch: "main" };
    const h = hub({
      branches: ["queue/older"],
      others: [
        { ...MINE, id: 3, branch: "queue/older" },
        { ...other, id: 4, workflow: "check.yml" },
        { ...other, id: 5, workflow: "tools.yml" },
        { id: 6, workflow: "check.yml", event: "pull_request", branch: "queue/a-forks-own" },
        { ...MINE, id: 10, workflow: "other.yml", branch: "queue/older" },
      ],
    });
    expect((await check(h)).code).toBe(0);
    expect(h.did.slice(0, 3)).toEqual(["remove queue/older", "cancel 3", `push ${TIP} ${BRANCH}`]);
    expect(h.left()).toEqual([4, 5, 6, 10]);
  });

  it("pushes nothing once it was told to stop, though the signal came while it was busy", async () => {
    const h = hub();
    expect(await check(h, { stopAt: 0 })).toEqual({
      code: 2,
      said: expect.stringContaining("stopped by SIGTERM"),
    });
    expect(h.did).toEqual([]);
  });

  it.each([
    ["a newer stack", "queue/newer"],
    ["the same stack, begun later", branchOf(STACK, 1)],
  ])("leaves the check of %s that ended its own alone", async (_, branch) => {
    const newer = { ...MINE, id: 8, branch };
    const h = hub({ looks: ["cancelled"], onLook: { branch: newer.branch, run: newer } });
    expect((await check(h)).code).toBe(2);
    expect(h.left()).toEqual([branch, 8]);
  });

  it("says what it couldn't end, and still removes the branch", async () => {
    const h = hub({ looks: ["going"], failing: ["cancel"] });
    expect((await check(h)).said).toContain("left on GitHub: run 7: cancel timed out");
    expect(h.left()).toEqual([7]);
    expect(clean(h.fake, () => {})).toBe(false);
  });
});

describe("the check's git on GitHub", () => {
  // Hand-written: a bare repository in the place of GitHub's.
  const server = () => {
    const dir = mkdtempSync(join(tmpdir(), "hosted-check-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const git = (at: string, ...args: ReadonlyArray<string>) =>
      execFileSync("git", ["-C", join(dir, at), ...args], { encoding: "utf8" }).trim();
    execFileSync("git", ["init", "-q", "--bare", join(dir, "public")]);
    execFileSync("git", ["init", "-q", "-b", "next", join(dir, "here")]);
    git("here", "config", "user.name", "Jo");
    git("here", "config", "user.email", "jo@example.com");
    const commit = (message: string) => {
      git("here", "commit", "-q", "--allow-empty", "-m", message);
      return git("here", "rev-parse", "HEAD");
    };
    const main = commit("one");
    git("here", "push", "-q", join(dir, "public"), `${main}:refs/heads/main`);
    const refs = () => git("public", "for-each-ref", "--format=%(refname) %(objectname)");
    return { git, commit, main, refs, hub: hosted(join(dir, "public"), join(dir, "here")) };
  };

  it("pushes a stack to its queue branch alone and takes it away again, main and tags as they were", () => {
    const { git, commit, main, refs, hub: github } = server();
    const tip = commit("two");
    git("here", "tag", "-a", "v9.9.9", "-m", "a tag on the way");
    git("here", "config", "push.followTags", "true");
    github.push(tip, BRANCH);
    expect(refs()).toBe(`refs/heads/main ${main}\nrefs/heads/${BRANCH} ${tip}`);
    expect(github.branches()).toEqual([BRANCH]);
    github.remove(BRANCH);
    expect(() => github.remove("main")).toThrow("is no queue/ branch");
    expect(() => github.push(tip, "main")).toThrow("is no queue/ branch");
    expect(refs()).toBe(`refs/heads/main ${main}`);
  });

  // FETCH_HEAD is every git process's in the checkout: read, it can be
  // another fetch's, and the private branch would pass for GitHub's main.
  it("takes main from GitHub's own answer and leaves FETCH_HEAD alone", () => {
    const { git, commit, main, hub: github } = server();
    const next = commit("private");
    git("here", "fetch", "-q", ".", "next");
    expect(github.main()).toBe(main);
    expect(git("here", "rev-parse", "FETCH_HEAD")).toBe(next);
  });

  it("takes only a full commit hash for a stack, so no caller can name a branch", () => {
    expect(branchOf(STACK, 0)).toBe(BRANCH);
    for (const name of ["main", "refs/heads/main", STACK.slice(1), `${STACK} `])
      expect(() => branchOf(name, 0)).toThrow("no full commit hash");
  });

  // Hand-written, after GitHub's REST answers for runs, a run and its jobs.
  it("reads which runs still go, tells a run with a failed job from a cancelled one, and starts and cancels its own", () => {
    const run = { event: "workflow_dispatch", head_branch: BRANCH, html_url: "link" };
    const answers: Readonly<Record<string, unknown>> = {
      "runs?per_page=100": {
        workflow_runs: [
          { ...run, id: 1, path: ".github/workflows/check.yml", status: "in_progress" },
          { ...run, id: 2, path: ".github/workflows/check.yml", status: "completed" },
          {
            ...run,
            id: 3,
            path: ".github/workflows/release.yml@refs/heads/main",
            status: "queued",
          },
        ],
      },
      "runs/1": { ...run, status: "in_progress", conclusion: null },
      "runs/2": { ...run, status: "completed", conclusion: "success" },
      "runs/4": { ...run, status: "completed", conclusion: "cancelled" },
      "runs/4/jobs?per_page=100": {
        jobs: [{ conclusion: "cancelled" }, { conclusion: "failure" }],
      },
      "runs/5": { ...run, status: "completed", conclusion: "cancelled" },
      "runs/5/jobs?per_page=100": { jobs: [{ conclusion: "cancelled" }, { conclusion: null }] },
      "workflows/check.yml/dispatches": { workflow_run_id: 6 },
      "runs/6/cancel": {},
    };
    const sent: Array<unknown> = [];
    const github = hosted("nowhere", undefined, (args, body) => {
      const path = args.at(-1)!.replace("repos/Arroxy/Arroxy/actions/", "");
      if (args.includes("POST")) sent.push([path, body]);
      if (!(path in answers)) throw new Error(`no answer for ${path}`);
      return JSON.stringify(answers[path]);
    });
    expect(github.going().map((r) => [r.id, r.workflow, r.branch])).toEqual([
      [1, "check.yml", BRANCH],
      [3, "release.yml", BRANCH],
    ]);
    const read = (id: number) => {
      const { ended, passed, failed } = github.run(id);
      return { ended, passed, failed };
    };
    expect(read(1)).toEqual({ ended: false, passed: false, failed: false });
    expect(read(2)).toEqual({ ended: true, passed: true, failed: false });
    expect(read(4)).toEqual({ ended: true, passed: false, failed: true });
    expect(read(5)).toEqual({ ended: true, passed: false, failed: false });
    expect(sent).toEqual([]);
    expect(github.start(BRANCH, "[]")).toBe(6);
    github.cancel(6);
    expect(sent).toEqual([
      ["workflows/check.yml/dispatches", { ref: BRANCH, inputs: { jobs: "[]" } }],
      ["runs/6/cancel", undefined],
    ]);
  });
});

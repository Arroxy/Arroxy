import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { type GitHub, gitHub, hostedCheck } from "./hosted-check.ts";
import type { Twin } from "./queue/public-twin.ts";

const STACK = "1234567890abcdef1234567890abcdef12345678";
const OTHER = "2234567890abcdef1234567890abcdef12345678";
const TIP = "feedfacefeedfacefeedfacefeedfacefeedface";
const MAIN = "a".repeat(40);
const BRANCH = "queue/1234567890ab-0";
const MINUTE = 60_000;

/**
 * GitHub as the module sees it.  A push starts a run once `list` is called, as
 * GitHub lists one some seconds later; `end` ends it.
 */
const world = ({ twin = { tip: TIP, onto: MAIN, commits: 2 } as Twin, movesMain = true } = {}) => {
  const state = {
    at: 0,
    main: MAIN,
    out: false,
    busy: [] as Array<string>,
    asks: 0,
    deaf: false,
    queue: undefined as string | undefined,
  };
  const branches = new Map<string, string>();
  const runs: Array<{
    id: number;
    branch: string;
    status: string;
    conclusion: string | null;
    created: number;
    updated: number;
  }> = [];
  let held: string | undefined;
  const up = () => {
    if (state.out) throw new Error("no answer");
  };
  const github: GitHub = {
    main: () => (up(), state.main),
    going: () => (
      up(),
      [
        ...state.busy.map((workflow) => ({ id: 90, workflow, event: "release", branch: "main" })),
        ...runs
          .filter((r) => r.status !== "completed")
          .map((r) => ({ id: r.id, workflow: "check.yml", event: "push", branch: r.branch })),
        // Not the queue's: a run by hand, and a fork's from a branch of a like name.
        { id: 91, workflow: "check.yml", event: "workflow_dispatch", branch: "main" },
        { id: 92, workflow: "check.yml", event: "pull_request", branch: "queue/a-forks-own" },
      ]
    ),
    runs: (b) => {
      up();
      state.asks += 1;
      return runs.filter((r) => r.branch === b).map((r) => ({ ...r, link: `run/${r.id}` }));
    },
    jobs: () => [
      {
        id: 1,
        name: "linux static",
        conclusion: "failure",
        steps: [{ name: "static checks", conclusion: "failure" }],
      },
    ],
    logs: async () => (up(), new Map([["static", "error TS1: no"]])),
    branches: () => (up(), [...branches.keys()]),
    push: (tip, b) => {
      up();
      if (branches.has(b)) return false;
      branches.set(b, tip);
      return true;
    },
    forward: (from, tip) => {
      up();
      if (state.main !== from) return false;
      state.main = tip;
      return true;
    },
    cancel: (id) => {
      if (state.deaf) throw new Error("no answer");
      const r = runs.find((x) => x.id === id)!;
      Object.assign(r, { status: "completed", conclusion: "cancelled" });
    },
    remove: (b) => void branches.delete(b),
  };
  const queue = {
    tests: (s: string) => state.queue === undefined || state.queue === s,
    stack: () => twin,
    next: () => twin,
    mainHeld: () => held,
  };
  const driver = () => hostedCheck(github, queue, () => state.at, movesMain);
  return {
    state,
    branches,
    runs,
    driver,
    check: driver(),
    list: () => {
      for (const b of branches.keys())
        if (!runs.some((r) => r.branch === b))
          runs.push({
            id: runs.length + 1,
            branch: b,
            status: "in_progress",
            conclusion: null,
            created: state.at,
            updated: state.at,
          });
      state.at += MINUTE;
    },
    end: (id: number, conclusion: string) => {
      const r = runs.find((x) => x.id === id)!;
      Object.assign(r, { status: "completed", conclusion, updated: state.at });
      state.at += MINUTE;
    },
    hold: (why: string) => {
      held = why;
    },
  };
};

describe("a stack's test on GitHub", () => {
  it("starts one run however often it is asked and by whom, and one more when asked for after that run", async () => {
    const w = world();
    expect(await w.check.look(STACK)).toEqual({ answer: "none" });
    expect(w.branches.size).toBe(0);
    await w.check.ask(STACK);
    // A driver that started between the push and GitHub's listing of the run.
    expect(await w.driver().ask(STACK)).toEqual({ answer: "none" });
    expect([...w.branches]).toEqual([[BRANCH, TIP]]);
    w.list();
    expect(await w.check.ask(STACK)).toEqual({ answer: "going", run: 1, link: "run/1" });
    w.end(1, "failure");
    const red = {
      answer: "red",
      run: 1,
      link: "run/1",
      failures: ["linux static failed:", "  error TS1: no"],
    };
    expect(await w.check.ask(STACK)).toEqual(red);

    await w.check.ask(STACK, { after: 1 });
    w.list();
    expect(await w.check.look(STACK, { after: 1 })).toMatchObject({ answer: "going", run: 2 });
    w.end(2, "success");
    expect(await w.driver().look(STACK, { after: 1 })).toMatchObject({ answer: "passed", run: 2 });
    // Its branch is gone by now; the first run's verdict isn't.
    expect(await w.driver().look(STACK)).toEqual(red);
  });

  it("ends another stack's run when it starts one, and its own when dropped, and leaves no branch", async () => {
    const w = world();
    await w.check.ask(OTHER);
    w.list();
    await w.check.ask(STACK);
    w.list();
    expect(w.runs.map((r) => r.conclusion)).toEqual(["cancelled", null]);
    await w.check.drop(STACK);
    expect(w.runs.map((r) => r.conclusion)).toEqual(["cancelled", "cancelled"]);
    expect(w.branches.size).toBe(0);
  });

  // A whole run left going holds 17 of the 20 machines for up to an hour.
  it("ends a run whose branch is gone already, as after a cancel GitHub didn't take", async () => {
    const w = world();
    await w.check.ask(OTHER);
    w.list();
    w.state.deaf = true;
    await expect(w.check.drop(OTHER)).rejects.toThrow("left on GitHub: run 1: no answer");
    expect(w.branches.size).toBe(0);
    w.state.deaf = false;
    await w.check.ask(STACK);
    expect(w.runs[0]!.conclusion).toBe("cancelled");

    // One that GitHub lists only once the next stack's run is there.
    w.list();
    w.runs.push({ ...w.runs[0]!, id: 9, status: "queued", conclusion: null });
    await w.check.ask(STACK);
    expect(w.runs.map((r) => r.conclusion)).toEqual(["cancelled", null, "cancelled"]);
  });

  it("starts nothing and ends no run for a stack the queue has moved on from while it was checked", async () => {
    const w = world();
    await w.check.ask(OTHER);
    w.list();
    w.state.queue = OTHER;
    expect(await w.driver().ask(STACK)).toEqual({ answer: "none" });
    expect(w.runs.map((r) => r.status)).toEqual(["in_progress"]);
    expect(w.branches.size).toBe(1);
    // Nor is a stack it has left recorded as one that may not go public.
    const left = world({ twin: { why: "private", refused: "the landing queue doesn't hold it" } });
    left.state.queue = OTHER;
    expect(await left.check.ask(STACK)).toEqual({ answer: "none" });
  });

  it("pushes nothing for a stack that may not go public, though a release has the machines, nor for any while it has them", async () => {
    const no = world({ twin: { why: "private", refused: "a hole" } });
    no.state.busy.push("release.yml");
    expect(await no.check.ask(STACK)).toEqual({
      answer: "unjudged",
      why: "private",
      said: "a hole",
    });
    expect(await no.check.look(STACK)).toMatchObject({ why: "private" });
    const w = world();
    w.state.busy.push("release.yml");
    expect(await w.check.ask(STACK)).toMatchObject({ answer: "unjudged", why: "busy" });
    expect([no.branches.size, w.branches.size]).toEqual([0, 0]);
  });

  it("says unknown while GitHub is out of reach, then what became of the run, and gives one up after an hour", async () => {
    const w = world();
    w.state.out = true;
    expect(await w.check.ask(STACK)).toEqual({ answer: "unknown", said: "no answer" });
    w.state.out = false;
    w.state.at += MINUTE;
    await w.check.ask(STACK);
    w.list();
    w.state.out = true;
    expect(await w.check.look(STACK)).toEqual({ answer: "unknown", said: "no answer" });
    w.state.out = false;
    w.state.at += 58 * MINUTE;
    expect(await w.check.look(STACK)).toMatchObject({ answer: "going" });
    w.state.at += MINUTE;
    const slow = { answer: "unjudged", why: "slow", run: 1 };
    expect(await w.check.look(STACK)).toMatchObject(slow);
    // Another driver, once the run has passed after all.
    w.end(1, "success");
    expect(await w.driver().look(STACK)).toMatchObject(slow);
  });

  it("asks GitHub about a stack once a minute, however often it is looked at", async () => {
    const w = world();
    for (let i = 0; i < 10; i++) await w.check.look(STACK);
    expect(w.state.asks).toBe(1);
    w.state.at += MINUTE;
    await w.check.look(STACK);
    expect(w.state.asks).toBe(2);
  });
});

describe("GitHub's main after a landing", () => {
  it("moves to next's twin, but not while landings don't move it, someone holds it or a landing may not go public", async () => {
    const off = world({ movesMain: false });
    expect(await off.check.moveMain()).toMatchObject({ main: "off" });
    const kept = world();
    kept.hold("Jo: a release");
    expect(await kept.check.moveMain()).toEqual({ main: "held", said: "Jo: a release" });
    const back = world({ twin: { why: "private", refused: "a hole" } });
    expect(await back.check.moveMain()).toEqual({ main: "needs a person", said: "a hole" });
    const away = world();
    away.state.out = true;
    expect(await away.check.moveMain()).toEqual({ main: "later", said: "no answer" });
    expect([off, kept, back, away].map((w) => w.state.main)).toEqual([MAIN, MAIN, MAIN, MAIN]);
    const w = world();
    expect(await w.check.moveMain()).toMatchObject({ main: "moved" });
    expect(w.state.main).toBe(TIP);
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
    return { git, commit, main, refs, hub: gitHub(join(dir, "public"), join(dir, "here")) };
  };

  it("pushes a stack to its queue branch alone, once, and takes it away again, main and tags as they were", () => {
    const { git, commit, main, refs, hub } = server();
    const tip = commit("two");
    git("here", "tag", "-a", "v9.9.9", "-m", "a tag on the way");
    git("here", "config", "push.followTags", "true");
    expect(hub.push(tip, BRANCH)).toBe(true);
    expect(refs()).toBe(`refs/heads/main ${main}\nrefs/heads/${BRANCH} ${tip}`);
    expect(hub.branches()).toEqual([BRANCH]);
    // Another driver's, whose main had moved meanwhile: the first push stands.
    expect(hub.push(commit("three"), BRANCH)).toBe(false);
    expect(refs()).toContain(`${BRANCH} ${tip}`);
    hub.remove(BRANCH);
    expect(() => hub.remove("main")).toThrow("is no queue/ branch");
    expect(() => hub.push(tip, "main")).toThrow("is no queue/ branch");
    expect(refs()).toBe(`refs/heads/main ${main}`);
  });

  it("moves main only forward, and only from the commit it was read at", () => {
    const { git, commit, main, refs, hub } = server();
    const two = commit("two");
    expect(hub.forward(main, two)).toBe(true);
    const three = commit("three");
    // Someone moved it since it was read.
    expect(hub.forward(main, three)).toBe(false);
    git("here", "checkout", "-q", "--detach", main);
    const aside = commit("aside");
    expect(() => hub.forward(two, aside)).toThrow("doesn't follow main's");
    expect(refs()).toBe(`refs/heads/main ${two}`);
  });

  // FETCH_HEAD is every git process's in the checkout: read, it can be
  // another fetch's, and the private branch would pass for GitHub's main.
  it("takes main from GitHub's own answer and leaves FETCH_HEAD alone", () => {
    const { git, commit, main, hub } = server();
    const next = commit("private");
    git("here", "fetch", "-q", ".", "next");
    expect(hub.main()).toBe(main);
    expect(git("here", "rev-parse", "FETCH_HEAD")).toBe(next);
  });

  // Hand-written, after GitHub's REST answers for a repository's and a workflow's runs.
  it("takes no approval that is waited for as a machine in use, and no fork's or hand-started run for a stack's", () => {
    const run = { html_url: "link", created_at: "2026-12-24T13:00:00Z", conclusion: null };
    const at = { ...run, updated_at: "2026-12-24T13:20:00Z", head_branch: BRANCH };
    const path = ".github/workflows/check.yml";
    const answers: Readonly<Record<string, unknown>> = {
      "runs?per_page=100": [
        { ...at, id: 1, path, event: "push", status: "queued" },
        { ...at, id: 2, path, event: "push", status: "completed" },
        {
          ...at,
          id: 3,
          path: ".github/workflows/publish.yml@main",
          event: "release",
          status: "waiting",
        },
        {
          ...at,
          id: 4,
          path: ".github/workflows/release.yml@main",
          event: "push",
          status: "queued",
        },
      ],
      [`workflows/check.yml/runs?per_page=20&branch=${encodeURIComponent(BRANCH)}`]: [
        { ...at, id: 5, event: "pull_request", status: "completed", conclusion: "success" },
        { ...at, id: 6, event: "workflow_dispatch", status: "completed", conclusion: "success" },
        { ...at, id: 1, event: "push", status: "queued" },
      ],
    };
    const hub = gitHub("nowhere", undefined, (args) =>
      JSON.stringify({
        workflow_runs: answers[args.at(-1)!.replace("repos/Arroxy/Arroxy/actions/", "")],
      }),
    );
    expect(hub.going().map((r) => [r.id, r.workflow])).toEqual([
      [1, "check.yml"],
      [4, "release.yml"],
    ]);
    expect(hub.runs(BRANCH)).toEqual([
      {
        id: 1,
        link: "link",
        status: "queued",
        conclusion: null,
        created: Date.parse(at.created_at),
        updated: Date.parse(at.updated_at),
      },
    ]);
  });
});

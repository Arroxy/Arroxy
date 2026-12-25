import { execFileSync, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportContext } from "../ci-gate.ts";
import type { Status } from "../ci-wait.ts";
import { DRAFT, MUTANTS_DRAFT, sumsText } from "../release-build.ts";
import { PACKAGES as SHIPPED } from "../../packages/shell/package/packages.ts";
import { PARENT_LATER } from "./answer.ts";
import type { Config } from "./config.ts";
import type { Draft, GateForgejo, GateRun } from "./forgejo.ts";
import { type GateGitHub, type GitHubRun, type NoRunner, publicInputsProblem } from "./github.ts";
import type { Asset, Release, ReleaseHost } from "../release-host.ts";
import type { HostedJob, HostedRun } from "./hosted.ts";
import { HOSTED_WORKFLOW, passedJobs } from "./hosted.fake.ts";
import { commands, type Reach, realSiteCommand, runCommand } from "./gate.ts";
import { inWork, type Machine } from "./machine.ts";
import { dispatchKey, type Header, type Row, standing, title } from "./record.ts";
import { appendRow, create, openRecord, records } from "./vault.ts";

process.env["GIT_AUTHOR_NAME"] = process.env["GIT_COMMITTER_NAME"] = "t";
process.env["GIT_AUTHOR_EMAIL"] = process.env["GIT_COMMITTER_EMAIL"] = "t@example.com";

/** Never run: the fake machine stands in for what the config's argv reach. */
const ARGV = { ssh: ["-"], copy: ["-"], hold: ["-"], fresh: ["-"], release: ["-"] };

let root = "";
let c: Config;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "gate-commands-"));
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
    reporting: { reports: "https://reports.test/c", feedback: "https://feedback.test/f" },
    machines: { "linux-x64": ARGV, "win-x64": ARGV, "mac-x64": ARGV, "mac-arm64": ARGV },
  };
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const COMMIT = "c".repeat(40);
const CUT = "u".repeat(40);
const PARENT = "p".repeat(40);
const T = "2026-11-17T20:00:00Z";
const HEADER: Header = {
  version: "0.8.0",
  commit: COMMIT,
  parent: PARENT,
  number: 1,
  dryRun: true,
  runner: "r".repeat(40),
  opened: "2026-11-17T19:00:00Z",
};

/** Forgejo in memory: runs per commit, each with its jobs, and drafts with their files. */
const fakeForgejo = () => {
  let next = 1;
  const runs: Array<{ run: GateRun; jobs: ReadonlyArray<string> }> = [];
  const drafts: Array<Draft> = [];
  const bytes = new Map<number, string>();
  const dispatched: Array<{
    workflow: string;
    commit: string;
    number: number;
    inputs: Readonly<Record<string, string>>;
  }> = [];
  /** `queue`: the commit a run dispatched on that branch tests. */
  const hooks: { onDelete: (gone: Draft) => void; queue: string } = {
    onDelete: () => {},
    queue: COMMIT,
  };
  // The commit's statuses, such as each screens.yml job's verdict (scripts/screens-run.ts).
  const posted: Array<Status> = [];
  const add = (
    workflow: string,
    commit: string,
    jobs: ReadonlyArray<string>,
    trigger = "workflow_dispatch",
    branch = commit,
  ): number => {
    const number = next++;
    runs.push({
      run: {
        id: number,
        index_in_repo: number,
        status: "running",
        workflow_id: workflow,
        html_url: `https://forgejo.example/run/${number}`,
        prettyref: branch,
        trigger_event: trigger,
        created: T,
        commit_sha: commit,
      },
      jobs,
    });
    return number;
  };
  const forgejo: GateForgejo = {
    runs: async (sha) => runs.filter((r) => r.run.commit_sha === sha).map((r) => r.run),
    tasks: async (of) =>
      runs
        .filter((r) => of.some((o) => o.index_in_repo === r.run.index_in_repo))
        .flatMap((r) =>
          r.jobs.map((name) => ({ name, run_number: r.run.index_in_repo, status: r.run.status })),
        ),
    statuses: async () => [...posted],
    dispatch: async (workflow, ref, inputs) => {
      const system = inputs["system"] === "macos" ? "macos" : "docker";
      const commit = ref === "queue" ? hooks.queue : ref;
      const jobs = [`${workflow.replace(".yml", "")} (${system})`];
      const number = add(workflow, commit, jobs, "workflow_dispatch", ref);
      dispatched.push({ workflow, commit, number, inputs });
      return number;
    },
    drafts: async () => [...drafts],
    download: async (asset, file) => fs.writeFileSync(file, bytes.get(asset.id) ?? ""),
    deleteDraft: async (id) => {
      const i = drafts.findIndex((d) => d.id === id);
      const [gone] = drafts.splice(i, 1);
      if (gone !== undefined) hooks.onDelete(gone);
    },
  };
  return {
    forgejo,
    add,
    dispatched,
    hooks,
    /** Posts screens.yml run `number`'s verdict on Linux and Windows, as its jobs do. */
    screensVerdicts: (number: number, state: string) => {
      for (const job of ["screens linux", "screens windows"])
        posted.push({
          context: `screens on next / ${job}`,
          status: state,
          target_url: `https://forgejo.example/owner/arroxy/actions/runs/${number}`,
          description: state,
        });
    },
    /** Records that `job` of run `number` failed test file `file`, as the job's report does. */
    failedTest: (number: number, job: string, file: string) =>
      posted.push({
        context: reportContext(job),
        status: "failure",
        target_url: `https://forgejo.example/run/${number}`,
        description: `FAIL  |core| ${file} > a race\n  AssertionError: expected 1 to be 2`,
      }),
    /** The tags of the drafts Forgejo holds now. */
    tags: () => drafts.map((d) => d.tag_name),
    removeDraft: (tag: string) => {
      const i = drafts.findIndex((d) => d.tag_name === tag);
      if (i < 0) throw new Error(`no draft ${tag}`);
      drafts.splice(i, 1);
    },
    /** Says which jobs run `number` has, and when it was made. */
    setJobs: (number: number, jobs: ReadonlyArray<string>, created = T) => {
      const r = runs.find((x) => x.run.index_in_repo === number);
      if (r !== undefined) Object.assign(r, { jobs, run: { ...r.run, created } });
    },
    end: (number: number, status: string) => {
      const r = runs.find((x) => x.run.index_in_repo === number);
      if (r !== undefined) r.run = { ...r.run, status };
    },
    draft: (tag: string, files: Readonly<globalThis.Record<string, string>>) => {
      const assets = Object.entries(files).map(([name, text]) => {
        const id = next++;
        bytes.set(id, text);
        return { id, name, size: text.length, browser_download_url: "" };
      });
      drafts.push({ id: next++, tag_name: tag, target_commitish: "", assets });
    },
  };
};
type Fake = ReturnType<typeof fakeForgejo>;

/** GitHub in memory: `release.yml`'s runs, each with the inputs it was dispatched with, and releases with their files. */
const fakeGitHub = () => {
  let next = 1000;
  const runs: Array<{ run: GitHubRun; inputs: Readonly<globalThis.Record<string, string>> }> = [];
  /** The jobs GitHub found no runner for, by run. */
  const noRunner = new Map<number, NoRunner>();
  /** The full suite's runs that tested the release's tree, each with its jobs. */
  const suites: Array<{ run: HostedRun; jobs: ReadonlyArray<HostedJob> }> = [];
  const releases: Array<Release & { files: Map<string, Asset & { text: string }> }> = [];
  const hooks: { onRemove: (name: string) => void; onDrop: (tag: string) => void } = {
    onRemove: () => {},
    onDrop: () => {},
  };
  const add = (inputs: Readonly<globalThis.Record<string, string>>) => {
    const id = next++;
    runs.push({
      run: {
        id,
        run_number: runs.length + 1,
        status: "in_progress",
        conclusion: null,
        run_attempt: 1,
        html_url: `https://github.example/run/${id}`,
        created_at: T,
      },
      inputs,
    });
    return id;
  };
  const found = (id: number) => {
    const r = releases.find((x) => x.id === id);
    if (r === undefined) throw new Error(`no release ${id}`);
    return r;
  };
  const host: ReleaseHost = {
    github: true,
    draft: async () => {
      throw new Error("the gate makes no draft");
    },
    byTag: async (tag) => releases.find((r) => r.tag === tag),
    tagExists: async () => false,
    assets: async (id) => [...found(id).files.values()],
    upload: async () => {
      throw new Error("the gate uploads nothing");
    },
    read: async (id, a) => new TextEncoder().encode(found(id).files.get(a.name)?.text ?? ""),
    remove: async (id, a) => {
      hooks.onRemove(a.name);
      found(id).files.delete(a.name);
    },
    drop: async (id) => {
      hooks.onDrop(found(id).tag);
      releases.splice(releases.indexOf(found(id)), 1);
    },
  };
  const github: GateGitHub = {
    // As GitHub's run page would show them: no private host among the inputs.
    dispatch: async (inputs) => {
      const problem = publicInputsProblem(inputs);
      if (problem !== undefined) throw new Error(problem);
      // As the run's own draft job would, for a version with a draft.
      if (releases.some((r) => r.tag === `v${inputs["version"]}`))
        throw new Error(`v${inputs["version"]} has a draft`);
      return add(inputs);
    },
    run: async (id) => {
      const r = runs.find((x) => x.run.id === id);
      if (r === undefined) throw new Error(`no run ${id}`);
      return r.run;
    },
    gotNoRunner: async (id) => noRunner.get(id),
    builtOn: async () => "macos-15-intel",
    has: async () => true,
    going: async () => runs.map((r) => r.run).filter((r) => r.status !== "completed"),
    checks: async (tree) => suites.map((s) => s.run).filter((r) => r.headTree === tree),
    checkJobs: async (id) => suites.find((s) => s.run.id === id)?.jobs ?? [],
    releases: host,
  };
  return {
    github,
    hooks,
    add,
    runs: () => runs,
    releases: () => releases,
    /** An ended run of the full suite at the release's cut, in which job `failed` ended as `how`. */
    suite: (id: number, failed?: string, created = T, how = "failure") => {
      suites.push({
        run: {
          id,
          run_number: id,
          status: "completed",
          conclusion: failed === undefined ? "success" : how,
          run_attempt: 1,
          html_url: `https://github.example/run/${id}`,
          created_at: created,
          run_started_at: created,
          tested: CUT,
          headTree: "t".repeat(40),
        },
        jobs: passedJobs(CUT).map((j) => (j.name === failed ? { ...j, conclusion: how } : j)),
      });
    },
    end: (
      id: number,
      conclusion: string,
      attempt = 1,
      without: ReadonlyArray<string> = [],
      whole = false,
    ) => {
      const r = runs.find((x) => x.run.id === id);
      if (without.length > 0) noRunner.set(id, { jobs: without, whole });
      else noRunner.delete(id);
      if (r !== undefined)
        r.run = { ...r.run, status: "completed", conclusion, run_attempt: attempt };
    },
    draft: (tag: string, files: Readonly<globalThis.Record<string, string>>) => {
      const id = next++;
      releases.push({
        id,
        tag,
        draft: true,
        commit: "",
        immutable: false,
        files: new Map(
          Object.entries(files).map(([name, text]) => [
            name,
            { id: next++, name, size: text.length, text },
          ]),
        ),
      });
    },
  };
};
type GitHub = ReturnType<typeof fakeGitHub>;

const gate = async (
  name: string,
  fake: Fake,
  {
    args = [],
    queueBusy = false,
    ancestor = () => true,
    machine,
    load = () => 0,
    pause = async () => {},
    github,
    realSite = () => {
      throw new Error("this test runs no real-site suite");
    },
    publishCheck = () => {
      throw new Error("this test runs no publish-check");
    },
    carriedProblems = () => [],
    macosProblems = () => [],
    runner = HEADER.runner,
    clean = true,
    landed = true,
    onNext = true,
    queueTip,
    changed = [],
    saved = [],
  }: {
    args?: ReadonlyArray<string>;
    queueBusy?: boolean;
    ancestor?: (commit: string, of: string) => boolean;
    machine?: Machine | Readonly<globalThis.Record<string, Machine>>;
    load?: () => number;
    pause?: (ms: number) => Promise<void>;
    github?: GitHub;
    realSite?: (
      commit: string,
      args: ReadonlyArray<string>,
      log: string,
      checkout: string,
    ) => number;
    publishCheck?: (tag: string, commit: string, folder: string) => { ok: boolean; said: string };
    carriedProblems?: Reach["carriedProblems"];
    macosProblems?: Reach["macosProblems"];
    /** The commit the gate runs from. */
    runner?: string;
    clean?: boolean;
    landed?: boolean;
    /** Whether `next` holds the candidate. */
    onNext?: boolean;
    queueTip?: string;
    /** What differs between any two commits. */
    changed?: ReadonlyArray<string>;
    /** The releases whose database the candidate's commit holds. */
    saved?: ReadonlyArray<string>;
  } = {},
) => {
  const reach: Reach = {
    forgejo: fake.forgejo,
    github: () => {
      if (github === undefined) throw new Error("this test reaches no GitHub");
      return github.github;
    },
    publishCheck,
    behind: () => [],
    carriedProblems,
    macosProblems,
    queueBusy: () => queueBusy,
    isAncestor: ancestor,
    saved: () => saved,
    hostedCheck: () => HOSTED_WORKFLOW,
    writeSaved,
    load,
    pause,
    machine: (name) => {
      const m = machine !== undefined && "hold" in machine ? machine : machine?.[name];
      if (m === undefined) throw new Error(`no machine ${name} in this test`);
      return m as Machine;
    },
    realSite,
    runner: () => ({ commit: runner, clean }),
    landed: () => landed,
    queueTip: () => queueTip,
    onNext: () => onNext,
    changed: () => changed,
    tests: async (folder) => {
      fs.mkdirSync(folder, { recursive: true });
      for (const n of fs.readdirSync(path.join(c.store, title(openRecord(c)!.header), "candidate")))
        fs.writeFileSync(path.join(folder, n), `${n} at ${runner}`);
    },
  };
  return runCommand(name, c, reach, args);
};

/** A saved database's two files, each naming the commit they were read from. */
const writeSaved: Reach["writeSaved"] = (commit, version, to) => {
  fs.mkdirSync(to, { recursive: true });
  const write = (x: string) => {
    fs.writeFileSync(path.join(to, `${version}.${x}`), `${version}'s ${x} at ${commit}`);
    return path.join(to, `${version}.${x}`);
  };
  const answered = path.join(to, `answered-${version}.json`);
  fs.writeFileSync(answered, `${version}'s answers at ${commit}`);
  return [write("db"), write("json"), answered];
};

const rowsOf = () => openRecord(c)?.rows ?? [];
const row = (key: string, phase: Row["phase"], verdict: Row["verdict"]): Row => ({
  key,
  phase,
  where: "-",
  run: "-",
  start: T,
  end: T,
  verdict,
  note: "-",
});

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const TABLE = JSON.stringify([{ name: "deb", file: "a.deb", os: "linux", install: { by: "apt" } }]);
/** The Mac's packages, as the build's table lists them. */
const MAC = SHIPPED.filter((p) => p.os === "mac");
/** A release build's draft once its sums are merged, by GitHub's sums job or the gate. */
const buildFiles = () => ({
  "a.deb": "built",
  "packages.json": TABLE,
  SHA256SUMS: sumsText([{ name: "a.deb", sha256: sha256("built") }]),
  "SHA256SUMS-gate": sumsText([{ name: "packages.json", sha256: sha256(TABLE) }]),
});

/** A record with every step green but step 1, which waits on check.yml runs at the commit. */
const allButRuns = (header: Header = HEADER) => {
  const file = create(c, header);
  const ended = ["build/candidate", "build/parent", "uninstall/a.deb", "8/a.deb"];
  for (const key of ended) appendRow(c, file, row(key, "ended", "green"));
  for (const key of ["2/a.deb", "3/a.deb/from-parent", "4/a.deb", "6/signed-in", "6/anonymous"]) {
    appendRow(c, file, row(key, "started", "-"));
    appendRow(c, file, row(key, "ended", "green"));
  }
  appendRow(c, file, row("5/none-older", "ended", "none_older"));
  appendRow(c, file, row("7/mutants", "ended", "read"));
  const folder = path.join(c.store, title(header), "candidate");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "packages.json"), TABLE);
  const fake = fakeForgejo();
  // The landing's own run.
  const queue = fake.add(
    "check.yml",
    COMMIT,
    ["check (docker)", "check (windows)", "check (macos)"],
    "push",
    "queue",
  );
  fake.end(queue, "success");
  const screens = fake.add("screens.yml", COMMIT, [
    "plan",
    "screens (docker)",
    "screens (windows-hunt)",
  ]);
  fake.screensVerdicts(screens, "success");
  fake.end(screens, "success");
  const going = fake.add("check.yml", COMMIT, ["check (macos)"]);
  return { fake, going, queue };
};

describe("the gate's commands", () => {
  it("holds step 1 until every screens test ran green at the commit on Linux and Windows, saying step1 starts that run, and a red one makes the candidate red", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    fake.end(
      fake.add("check.yml", COMMIT, ["check (docker)", "check (windows)", "check (macos)"]),
      "success",
    );
    await gate("status", fake);
    const said = () => log.mock.calls.map((x: ReadonlyArray<unknown>) => String(x[0])).join("\n");
    expect(said()).toMatch(/step 1: 1\/screens linux pending, 1\/screens windows pending/);
    expect(said()).toContain(
      "every screens test needs a green run at the commit on Linux and Windows: pnpm gate step1 starts it",
    );
    // A run that posted no verdict tested nothing, so it passes nothing.
    const idle = fake.add("screens.yml", COMMIT, ["plan", "screens (docker)"], "schedule");
    fake.end(idle, "success");
    await gate("step1", fake);
    const run = fake.dispatched.find((d) => d.workflow === "screens.yml")?.number ?? 0;
    fake.screensVerdicts(run, "failure");
    fake.end(run, "failure");
    log.mockClear();
    await gate("status", fake);
    expect(rowsOf()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: `ci/screens-${idle}`, verdict: "passed_over" }),
        expect.objectContaining({
          key: `ci/screens-${run}`,
          verdict: "red",
          where: "linux, windows",
        }),
      ]),
    );
    expect(said()).toMatch(/: red$/m);
    // Its own run started, the gate no longer says how to start one.
    expect(said()).not.toContain("pnpm gate step1 starts it");
  });

  it("takes every screens test on Linux from the landing's own run, so step1 starts them on Windows alone", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    const landing = fake.add(
      "check.yml",
      COMMIT,
      [
        "check (2, linux suite, checks, suite, queue, a, 50, 40)",
        "check (1, linux screens, screens, queue, b, 70, 60)",
        "check (1, linux screens 2, screens, queue, c, 70, 60)",
      ],
      "push",
      "queue",
    );
    fake.end(landing, "success");
    await gate("step1", fake);
    await gate("step1", fake);
    expect(fake.dispatched.map((d) => [d.workflow, d.inputs["system"]])).toEqual([
      ["check.yml", "macos"],
      ["screens.yml", "windows"],
    ]);
    const screens = standing(openRecord(c)!, undefined, new Set(), [])
      .steps.flatMap((s) => s.items)
      .filter((i) => i.key.startsWith("1/screens"));
    expect(screens).toEqual([
      { key: "1/screens linux", state: "green" },
      { key: "1/screens windows", state: "pending" },
    ]);
    expect(rowsOf().find((r) => r.key === `ci/check-${landing}`)?.where).toMatch(/screens linux/);
  });

  describe("a red suite whose one failed test may have raced", () => {
    const FILE = "packages/core/test/tasks.test.ts";
    const EVIDENCE = "it read the state before the write ended";
    const raced = async () => {
      const { fake, going } = allButRuns();
      fake.failedTest(going, "macos", FILE);
      fake.end(going, "failure");
      await gate("status", fake);
      const key = `ci/check-${going}`;
      const again = () =>
        gate("repeat", fake, { args: [key, "--cause", "race", "--evidence", EVIDENCE] });
      await again();
      const passes = fake.dispatched.filter((d) => d.workflow === "manual.yml");
      return { fake, again, passes, going };
    };
    const closes = (fake: Fake) => gate("close", fake);
    /** The same file failed on Linux and on Windows in the candidate's run. */
    const redOnBoth = () => {
      const { fake, going } = allButRuns();
      fake.setJobs(going, ["check (linux suite, docker)", "check (windows suite, windows-hunt)"]);
      fake.failedTest(going, "linux suite", FILE);
      fake.failedTest(going, "windows suite", FILE);
      fake.end(going, "failure");
      const run = (name: string, args: ReadonlyArray<string> = []) => gate(name, fake, { args });
      return { fake, queue: going, run };
    };

    it("runs that file alone three times on the candidate's commit, once however often it is asked", async () => {
      const { fake, again, passes } = await raced();
      expect(passes).toMatchObject([
        { commit: COMMIT, inputs: { runner: "macos", file: FILE, repeat: "3" } },
      ]);
      await again();
      expect(fake.dispatched).toHaveLength(1);
      expect(rowsOf().some((r) => r.key.startsWith("unsteady/"))).toBe(false);
    });

    it("starts again a run alone that was cancelled, and one more failure is a break for good, whatever cause is given but a fix", async () => {
      const { fake, again, passes, going } = await raced();
      fake.end(passes[0]!.number, "cancelled");
      await again();
      const second = fake.dispatched.at(-1)!.number;
      expect(second).not.toBe(passes[0]!.number);
      fake.failedTest(second, "manual macos", FILE);
      fake.end(second, "failure");
      await expect(again()).rejects.toThrow(/stays red/);
      await expect(again()).rejects.toThrow(/a break/);
      expect(fake.dispatched).toHaveLength(2);
      const args = [`ci/check-${going}`, "--cause", "machine", "--evidence", "x", "--fixed", "y"];
      await expect(gate("repeat", fake, { args })).rejects.toThrow(/only that says why/);
      await closes(fake);
      expect(records(c).at(-1)?.rows.at(-1)).toMatchObject({ key: "final", verdict: "red" });
    });

    it("a file that failed alone is a break though another's runs gave no verdict three times", async () => {
      const { fake, queue, run } = redOnBoth();
      const race = () =>
        run("repeat", [`ci/check-${queue}`, "--cause", "race", "--evidence", EVIDENCE]);
      const last = (runner: string) =>
        fake.dispatched.findLast((d) => d.inputs["runner"] === runner)!.number;
      await run("status");
      await race();
      fake.failedTest(last("windows"), "manual windows", FILE);
      for (let i = 0; i < 2; i++) {
        fake.end(last("docker"), "cancelled");
        await race();
      }
      fake.end(last("docker"), "cancelled");
      fake.end(last("windows"), "failure");
      await expect(race()).rejects.toThrow(/a break/);
      expect(rowsOf().at(-1)?.key).toBe(`race/${queue}/broke`);
    });

    it.each([
      ["test", "green"],
      ["blocks", "red"],
    ])(
      "read as %s, the candidate closes %s, which no later cause undoes",
      async (what, verdict) => {
        const { fake, again, passes, going } = await raced();
        fake.end(passes[0]!.number, "success");
        await again();
        expect(rowsOf().at(-1)).toMatchObject({
          key: `unsteady/1/ci/check-${going}`,
          where: "macos",
          run: String(passes[0]!.number),
          note: expect.stringContaining(EVIDENCE),
        });
        await expect(closes(fake)).rejects.toThrow(/pending/);
        await gate("read", fake, { args: ["1", what, "the trace shows it"] });
        const args = ["read/1", "--cause", "machine", "--evidence", "x", "--fixed", "y"];
        await expect(gate("repeat", fake, { args })).rejects.toThrow(/can't run again/);
        await closes(fake);
        expect(records(c).at(-1)?.rows.at(-1)).toMatchObject({ key: "final", verdict });
      },
    );
  });

  it("a red suite set aside for its test runs again at the fixed commit, and only that run counts there", async () => {
    const { fake, going } = allButRuns();
    const FIXED = "f".repeat(40);
    // The candidate's own dispatch, as `step1` names it.
    appendRow(c, openRecord(c)?.file ?? "", {
      ...row(dispatchKey("check-macos"), "ended", "dispatched"),
      run: String(going),
    });
    fake.end(going, "failure");
    await gate("status", fake);
    const said = [
      "--cause",
      "test",
      "--evidence",
      "it waits 5 s",
      "--fixed",
      "it waits for the event",
    ];
    await gate("repeat", fake, { args: [`ci/check-${going}`, ...said], runner: FIXED });
    const others = fake.add("check.yml", FIXED, ["check (macos)"]);
    fake.end(others, "failure");
    await gate("step1", fake, { runner: FIXED });
    const again = fake.dispatched.find((d) => d.workflow === "check.yml");
    expect(again?.commit).toBe(FIXED);
    fake.end(again?.number ?? 0, "success");
    await gate("status", fake, { runner: FIXED });
    expect(rowsOf().filter((r) => r.key.startsWith("ci/check-") && r.verdict !== "green")).toEqual(
      [],
    );
    expect(rowsOf().map((r) => r.key)).toContain(`ci/check-${again?.number}`);
  });

  it("close deletes the release drafts of the dry run it closes and of older runs no record names, keeping newer ones and the mutants' drafts, so they never fill the host's disk", async () => {
    const { fake } = allButRuns();
    const file = openRecord(c)?.file ?? "";
    for (const [label, run] of [
      ["release-candidate", 50],
      ["release-parent", 51],
    ] as const)
      appendRow(c, file, { ...row(dispatchKey(label), "ended", "dispatched"), run: String(run) });
    // 52 is between the record's own runs and named by none; "release-build-" has no run.
    for (const tag of [
      `${DRAFT}40`,
      `${DRAFT}50`,
      `${DRAFT}51`,
      `${DRAFT}52`,
      `${DRAFT}90`,
      DRAFT,
      `${MUTANTS_DRAFT}7`,
    ])
      fake.draft(tag, {});
    await gate("close", fake, { args: ["--abandon"] });
    expect(fake.tags()).toEqual([`${DRAFT}52`, `${DRAFT}90`, DRAFT, `${MUTANTS_DRAFT}7`]);
  });

  it("refuses to start Stryker's run while the landing queue is busy", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await expect(gate("step7", fake, { queueBusy: true })).rejects.toThrow(/landing queue/);
    expect(fake.dispatched).toEqual([]);
    expect(rowsOf()).toEqual([]);
  });

  it("starts Stryker's run again only once the last one ended with no report", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("step7", fake);
    await gate("step7", fake);
    expect(fake.dispatched).toHaveLength(1);
    fake.end(fake.dispatched[0]?.number ?? 0, "failure");
    await gate("step7", fake);
    expect(fake.dispatched).toHaveLength(2);
    expect(rowsOf().map((r) => [r.key, r.run])).toEqual([
      ["dispatch/mutants-1", String(fake.dispatched[0]?.number)],
      ["dispatch/mutants-2", String(fake.dispatched[1]?.number)],
    ]);
  });

  describe("step7 --cite", () => {
    const EARLIER = "e".repeat(40);
    // Hand-written, shaped as Stryker's JSON report: files, each with its mutants' statuses.
    const REPORT = JSON.stringify({
      files: {
        "a.ts": { mutants: ["Killed", "Survived", "Killed"].map((status) => ({ status })) },
      },
    });
    const cite = (number: number, at = EARLIER) => ["--cite", String(number), "--at", at];
    /** A green mutants.yml run of EARLIER, as Forgejo lists it. */
    const greenRun = (fake: Fake, workflow = "mutants.yml", status = "success") => {
      const number = fake.add(workflow, EARLIER, []);
      fake.end(number, status);
      return number;
    };
    /** A closed record whose step 7 recorded `run` and kept its report in the store. */
    const recordKeeping = (run: number, number = 3, report = REPORT) => {
      const earlier = create(c, { ...HEADER, version: "0.7.0", number, commit: PARENT });
      const where = path.join(root, "store", `0.7.0 dry run ${number}`, "mutants");
      fs.mkdirSync(where, { recursive: true });
      fs.writeFileSync(path.join(where, "mutants.json"), report);
      appendRow(c, earlier, { ...row("7/mutants", "ended", "read"), run: String(run), where });
      appendRow(c, earlier, row("final", "final", "green"));
      return where;
    };
    const folder = () => path.join(root, "store", "0.8.0 dry run 1", "mutants");

    it("records 7/mutants from a green mutants run at an ancestor commit, taking the report from another record's store", async () => {
      const fake = fakeForgejo();
      const run = greenRun(fake);
      // An older record keeping another run's report, listed first: only the cited run's is taken.
      recordKeeping(
        run + 100,
        2,
        JSON.stringify({ files: { "b.ts": { mutants: [{ status: "Timeout" }] } } }),
      );
      recordKeeping(run);
      create(c, HEADER);
      await gate("step7", fake, { args: cite(run), queueBusy: true });
      expect(fake.dispatched).toEqual([]);
      expect(rowsOf().filter((r) => r.key === "7/mutants")).toEqual([
        {
          key: "7/mutants",
          phase: "ended",
          where: folder(),
          run: String(run),
          start: T,
          end: expect.any(String),
          verdict: "read",
          note: `cited: run ${run} at ${EARLIER}; 2 Killed, 1 Survived; new survivors in changed modules become open items`,
        },
      ]);
      expect(fs.readFileSync(path.join(folder(), "mutants.json"), "utf8")).toBe(REPORT);
    });

    it("records nothing when no record and no draft has the report", async () => {
      create(c, HEADER);
      const fake = fakeForgejo();
      const run = greenRun(fake);
      await expect(gate("step7", fake, { args: cite(run) })).rejects.toThrow(/draft/);
      expect(rowsOf()).toEqual([]);
    });
  });

  it("records Stryker's report as read, with its mutants counted, once its run succeeded", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("step7", fake);
    const run = fake.dispatched[0]?.number ?? 0;
    fake.end(run, "success");
    // Hand-written, shaped as Stryker's JSON report: files, each with its mutants' statuses.
    const report = {
      files: {
        "a.ts": { mutants: ["Killed", "Survived", "Killed"].map((status) => ({ status })) },
      },
    };
    fake.draft(`${MUTANTS_DRAFT}${run}`, { "mutants.json": JSON.stringify(report) });
    await gate("step7", fake);
    expect(rowsOf().find((r) => r.key === "7/mutants")).toMatchObject({
      run: String(run),
      verdict: "read",
      note: expect.stringMatching(/^2 Killed, 1 Survived;/),
    });
  });

  it("a dry run built --without-mac asks both builds to leave the Mac out, records the Mac skipped, checks every package but the Mac's against the sums, and closes red naming the skip", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("build", fake, { args: ["--without-mac"] });
    expect(fake.dispatched.map((d) => d.inputs["without_mac"])).toEqual(["yes", "yes"]);
    // The table lists the Mac's packages, which the drafts lack; the parent's
    // a.deb fails its sums.  A later build of the record follows its row, flag or not.
    const table = JSON.stringify([...JSON.parse(TABLE), ...MAC]);
    for (const { number } of fake.dispatched) {
      fake.end(number, "success");
      fake.draft(`${DRAFT}${number}`, {
        ...buildFiles(),
        ...(number === fake.dispatched[1]?.number ? { "a.deb": "changed" } : {}),
        "packages.json": table,
        "SHA256SUMS-gate": sumsText([{ name: "packages.json", sha256: sha256(table) }]),
      });
    }
    await gate("build", fake);
    expect(
      rowsOf()
        .filter((r) => r.key.startsWith("build/"))
        .map((r) => [r.key, r.verdict]),
    ).toEqual([
      ["build/mac", "skipped"],
      ["build/candidate", "green"],
      ["build/parent", "red"],
    ]);
    // Red at once: no other step can make it pass.
    await gate("close", fake);
    expect(fs.readFileSync(path.join(c.records, `${title(HEADER)}.md`), "utf8")).toMatch(
      /^\| final \| final \|.*\| red \| skipped: build\/mac \|/m,
    );
  });

  it("a dry run's build is green though its packages hold no report or feedback address, which only a release's must", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("build", fake);
    for (const { number } of fake.dispatched) {
      fake.end(number, "success");
      fake.draft(`${DRAFT}${number}`, buildFiles());
    }
    await gate("build", fake, { carriedProblems: () => ["a.deb sends no reports"] });
    expect(rowsOf().find((r) => r.key === "build/candidate")).toMatchObject({ verdict: "green" });
  });

  it("build refuses --without-mac once the dry run's builds started with the Mac, writing no row", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("build", fake);
    const before = rowsOf();
    await expect(gate("build", fake, { args: ["--without-mac"] })).rejects.toThrow(
      /started with the Mac/,
    );
    expect(fake.dispatched).toHaveLength(2);
    expect(rowsOf()).toEqual(before);
  });

  it("records a dry run's build green from a draft whose sums each runner left apart, merged into one SHA256SUMS listing every runner's files", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("build", fake);
    // As Forgejo's release.yml leaves its draft: no sums job, one part per runner.
    const parts = (n: number) => ({
      "a.deb": "built",
      "a.exe": `built ${n}`,
      "packages.json": TABLE,
      "SHA256SUMS.linux": sumsText([{ name: "a.deb", sha256: sha256("built") }]),
      "SHA256SUMS.win": sumsText([{ name: "a.exe", sha256: sha256(`built ${n}`) }]),
      "SHA256SUMS-gate.linux": sumsText([{ name: "packages.json", sha256: sha256(TABLE) }]),
    });
    for (const { number } of fake.dispatched) {
      fake.end(number, "success");
      fake.draft(`${DRAFT}${number}`, parts(number));
    }
    await gate("build", fake);
    const candidate = rowsOf().find((r) => r.key === "build/candidate");
    expect(candidate?.verdict).toBe("green");
    expect(fs.readFileSync(path.join(candidate?.where ?? "", "SHA256SUMS"), "utf8")).toBe(
      sumsText([
        { name: "a.deb", sha256: sha256("built") },
        { name: "a.exe", sha256: sha256(`built ${fake.dispatched[0]?.number}`) },
      ]),
    );
    expect(rowsOf().find((r) => r.key === "build/parent")?.verdict).toBe("green");
  });

  it("records a dry run's build red when two runners' sums list the same file", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("build", fake);
    const part = sumsText([{ name: "a.deb", sha256: sha256("built") }]);
    for (const { number } of fake.dispatched) {
      fake.end(number, "success");
      fake.draft(`${DRAFT}${number}`, {
        "a.deb": "built",
        "packages.json": TABLE,
        "SHA256SUMS.linux": part,
        "SHA256SUMS.win": part,
        "SHA256SUMS-gate.linux": sumsText([{ name: "packages.json", sha256: sha256(TABLE) }]),
      });
    }
    await gate("build", fake);
    expect(rowsOf().find((r) => r.key === "build/candidate")).toMatchObject({
      verdict: "red",
      note: expect.stringMatching(/SHA256SUMS/),
    });
  });

  it.each([
    ["step7", "mutants.yml"],
    ["build", "release.yml"],
  ])(
    "%s refuses to start %s at the commit while a dispatch of it there that no record names is going",
    async (command, workflow) => {
      create(c, HEADER);
      const fake = fakeForgejo();
      fake.add("check.yml", COMMIT, ["check (docker)"]);
      const orphan = fake.add(workflow, COMMIT, [`${workflow} (docker)`]);
      await expect(gate(command, fake)).rejects.toThrow(new RegExp(`\\brun ${orphan}\\b.*Forgejo`));
      expect(fake.dispatched).toEqual([]);
      fake.end(orphan, "cancelled");
      await gate(command, fake);
      expect(fake.dispatched.map((d) => d.workflow)).toContain(workflow);
    },
  );
});

describe("a release's candidate, built on GitHub", () => {
  const RELEASE: Header = {
    ...HEADER,
    dryRun: false,
    cut: { commit: CUT, tree: "t".repeat(40) },
  };
  const buildRows = () => rowsOf().filter((r) => r.key.startsWith("build/"));

  /** Both builds dispatched, ended as given, each with its draft: the candidate's `v0.8.0`, the parent's its run's. */
  const built = async (candidate = "success", attempt = 1) => {
    create(c, RELEASE);
    const fake = fakeForgejo();
    const gh = fakeGitHub();
    await gate("build", fake, { github: gh });
    const [mine, parents] = gh.runs();
    if (mine === undefined || parents === undefined) throw new Error("both builds should start");
    gh.end(mine.run.id, candidate, attempt);
    gh.end(parents.run.id, "success");
    gh.draft("v0.8.0", buildFiles());
    gh.draft(`${DRAFT}${parents.run.run_number}`, buildFiles());
    return { fake, gh };
  };

  it.each([
    ["ended in failure", "failure", 1, /failure/],
    ["was cancelled", "cancelled", 1, /cancelled/],
    ["GitHub ran again, though it ended in success,", "success", 2, /2 times/],
  ])(
    "a release build that %s is red, nothing of it is recorded as built, and its draft is deleted whole",
    async (_, conclusion, attempt, why) => {
      const { fake, gh } = await built(conclusion, attempt);
      await gate("build", fake, { github: gh });
      expect(buildRows().map((r) => r.key)).toEqual(["build/parent"]);
      expect(rowsOf().find((r) => r.key === `ci/release-${gh.runs()[0]?.run.id}`)).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(why),
      });
      expect(gh.releases()).toEqual([]);
    },
  );

  it("a release build GitHub gave no runner is built again as a new run, as often as that happens, each on record, and a re-run of an earlier one is red", async () => {
    const { fake, gh } = await built();
    const first = gh.runs()[0]?.run.id ?? 0;
    gh.end(first, "failure", 1, ["mac (macos-15)"]);
    await gate("status", fake, { github: gh });
    await gate("build", fake, { github: gh });
    const second = gh.runs()[2]?.run.id ?? 0;
    expect(gh.runs()[2]?.inputs).toEqual(gh.runs()[0]?.inputs);
    expect(rowsOf().find((r) => r.key === `ci/release-${first}`)).toMatchObject({
      verdict: "passed_over",
      note: expect.stringMatching(/no runner for mac \(macos-15\)/),
    });
    await gate("build", fake, { github: gh });
    expect(gh.runs()).toHaveLength(3);
    gh.draft("v0.8.0", buildFiles());
    gh.end(second, "failure", 1, ["mac (macos-15)"]);
    await gate("build", fake, { github: gh });
    const third = gh.runs()[3]?.run.id ?? 0;
    gh.end(third, "success");
    gh.draft("v0.8.0", buildFiles());
    await gate("build", fake, { github: gh });
    expect(rowsOf().find((r) => r.key === "build/candidate")).toMatchObject({
      run: String(third),
      verdict: "green",
    });
    expect(rowsOf().filter((r) => r.verdict === "red")).toEqual([]);
    gh.end(first, "success", 2);
    await gate("status", fake, { github: gh });
    expect(rowsOf().filter((r) => r.verdict === "red")).toMatchObject([
      { key: `ci/release-${first}/rerun` },
    ]);
  });

  it("a release build whose Mac another one stood in for is recorded as built, on the Mac that built it, though GitHub calls the run failed", async () => {
    const { fake, gh } = await built();
    gh.end(gh.runs()[0]?.run.id ?? 0, "failure", 1, ["mac (macos-15)", "mac (macos-26)"], true);
    await gate("build", fake, { github: gh });
    expect(buildRows().map((r) => [r.key, r.verdict])).toEqual([
      ["build/candidate", "green"],
      ["build/parent", "green"],
    ]);
    expect(buildRows()[0]?.note).toMatch(/built on GitHub's macos-15-intel$/);
    expect(gh.runs()).toHaveLength(2);
  });

  it("a release's build whose Mac package needs a newer macOS than promised is red and its draft deleted whole", async () => {
    const { fake, gh } = await built();
    await gate("build", fake, { github: gh, macosProblems: () => ["a.zip needs macOS 26.0"] });
    expect(buildRows()[0]).toMatchObject({ verdict: "red", note: "a.zip needs macOS 26.0" });
    expect(gh.releases().map((r) => r.tag)).not.toContain("v0.8.0");
  });

  it("a release build GitHub gave no runner that someone re-runs gets no new run: it is going until the re-run ends, then red", async () => {
    const { fake, gh } = await built();
    const first = gh.runs()[0];
    if (first === undefined) throw new Error("the build should start");
    gh.end(first.run.id, "failure", 1, ["mac (macos-15)"]);
    await gate("status", fake, { github: gh });
    first.run = { ...first.run, status: "in_progress", conclusion: null, run_attempt: 2 };
    await gate("build", fake, { github: gh });
    expect(gh.releases().map((r) => r.tag)).toContain("v0.8.0");
    await expect(gate("close", fake, { github: gh })).rejects.toThrow(/runs going/);
    gh.end(first.run.id, "success", 2);
    await gate("build", fake, { github: gh });
    expect(gh.runs()).toHaveLength(2);
    expect(rowsOf().filter((r) => r.verdict === "red")).toMatchObject([
      { key: `ci/release-${first.run.id}/rerun` },
    ]);
  });

  it("a green full suite on GitHub's machines covers step 1 but macOS and Windows's screens tests, its row naming the run", async () => {
    create(c, RELEASE);
    const gh = fakeGitHub();
    gh.suite(77);
    await gate("status", fakeForgejo(), { github: gh });
    const step1 = standing(openRecord(c)!, undefined, new Set(), []).steps[0]?.items;
    expect(step1?.filter((i) => i.state !== "green").map((i) => i.key)).toEqual([
      "1/macos",
      "1/screens windows",
    ]);
    expect(rowsOf()).toMatchObject([
      { key: "ci/github-check-77", run: "77", note: expect.stringContaining(`run/77 of ${CUT}`) },
    ]);
  });

  it("a red full suite on GitHub's machines keeps step 1 red, a green one beside it, until step1's own run of it is green and repeat sets it aside, and so does each red one after it", async () => {
    create(c, RELEASE);
    const fake = fakeForgejo();
    const gh = fakeGitHub();
    gh.suite(76, "windows suite 1");
    gh.suite(77);
    const said = ["--cause", "machine", "--evidence", "its disk was full", "--fixed", "ours isn't"];
    const repeat = (id = 76) =>
      gate("repeat", fake, { github: gh, args: [`ci/github-check-${id}`, ...said] });
    const ours = () => fake.dispatched.filter((d) => d.inputs["system"] === "linux and windows");
    const passes = async (number: number, created?: string) => {
      fake.setJobs(number, ["check (docker)", "check (windows-hunt)"], created);
      fake.end(number, "success");
      await gate("status", fake, { github: gh });
    };
    const verdict = () => standing(openRecord(c)!, undefined, new Set(), []).verdict;
    await gate("step1", fake, { github: gh });
    expect(verdict()).toBe("red");
    await expect(repeat()).rejects.toThrow(/missing: linux, windows/);
    await passes(ours()[0]?.number ?? 0);
    await repeat();
    expect(verdict()).toBe("pending");
    await gate("step1", fake, { github: gh });
    expect(ours()).toHaveLength(1);
    gh.suite(78, "linux suite", "2026-11-17T21:00:00Z");
    await gate("step1", fake, { github: gh });
    await gate("step1", fake, { github: gh });
    expect(ours()).toHaveLength(2);
    await expect(repeat(78)).rejects.toThrow(/missing: linux, windows/);
    await passes(ours()[1]?.number ?? 0, "2026-11-17T21:30:00Z");
    await repeat(78);
    expect(verdict()).toBe("pending");
  });

  it("step1 repeats a red full suite of GitHub's at the candidate's own commit, though a fixed test's runs go to the fix's", async () => {
    const FIXED = "f".repeat(40);
    const file = create(c, RELEASE);
    appendRow(c, file, { ...row(`gate/${FIXED}`, "ended", "read") });
    appendRow(c, file, { ...row("repeat/1/test", "ended", "passed_over"), where: "ci/check-1" });
    const fake = fakeForgejo();
    const gh = fakeGitHub();
    gh.suite(76, "linux suite");
    await gate("step1", fake, { github: gh, runner: FIXED });
    expect(fake.dispatched.map((d) => [d.inputs["system"], d.commit])).toEqual([
      ["macos", FIXED],
      ["linux and windows", COMMIT],
      ["both", FIXED],
    ]);
  });

  it("status says why a run of GitHub's full suite counts for nothing", async () => {
    create(c, RELEASE);
    const gh = fakeGitHub();
    gh.suite(79, "linux app", T, "cancelled");
    await gate("status", fakeForgejo(), { github: gh });
    expect(log.mock.calls.map((x: ReadonlyArray<unknown>) => String(x[0]))).toContainEqual(
      expect.stringMatching(/ci\/github-check-79 counts for nothing: .*cancelled with no failure/),
    );
  });

  it("close keeps a release's red candidate open, its draft too, however often it is asked and while its repeat still goes, and only --abandon ends it red", async () => {
    const { fake, going } = allButRuns(RELEASE);
    fake.end(going, "success");
    const gh = fakeGitHub();
    gh.draft("v0.8.0", buildFiles());
    gh.suite(76, "linux suite");
    const github = { github: gh, publishCheck: () => ({ ok: true, said: "publish it" }) };
    // Another command may be the first to see the red run.
    await gate("status", fake, github);
    const refuses = async () => {
      await expect(gate("close", fake, github)).rejects.toThrow(
        /ci\/github-check-76: .*linux suite failed.*\npnpm gate repeat/,
      );
      expect(openRecord(c)).toBeDefined();
      expect(gh.releases().map((r) => r.tag)).toEqual(["v0.8.0"]);
    };
    await refuses();
    await gate("step1", fake, github);
    await refuses();
    await gate("close", fake, { ...github, args: ["--abandon"] });
    expect(openRecord(c)).toBeUndefined();
    expect(gh.releases()).toEqual([]);
  });

  describe("a candidate opened while it lands", () => {
    /** Every step green, GitHub's full suite too, with the landing's run ended as `ended`. */
    const landing = (ended: string) => {
      const { fake, going, queue } = allButRuns(RELEASE);
      fake.end(going, "success");
      fake.end(queue, ended);
      const gh = fakeGitHub();
      gh.suite(77);
      const run = (name: string, onNext: boolean, args: ReadonlyArray<string> = []) =>
        gate(name, fake, {
          github: gh,
          publishCheck: () => ({ ok: true, said: "publish it" }),
          onNext,
          landed: onNext,
          args,
        });
      return { fake, queue, run };
    };
    const finals = () =>
      fs
        .readFileSync(path.join(c.records, `${title(RELEASE)}.md`), "utf8")
        .match(/^\| final .*$/gm);

    it("closes green only once next holds it and its own run on queue passed, whatever GitHub's says, and status says its landing is open", async () => {
      const { fake, queue, run } = landing("running");
      await expect(run("close", false)).rejects.toThrow(/isn't on next, .*still going/);
      fake.end(queue, "cancelled");
      await expect(run("close", false)).rejects.toThrow(/isn't on next, .*was cancelled/);
      await expect(run("close", true)).rejects.toThrow(/is on next, .*was cancelled/);
      const again = fake.add("check.yml", COMMIT, ["check (docker)"], "push", "queue");
      fake.end(again, "success");
      await expect(run("close", false)).rejects.toThrow(/isn't on next, .*passed/);
      log.mockClear();
      await run("status", false);
      const said = log.mock.calls.map((x: ReadonlyArray<unknown>) => String(x[0]));
      expect(said).toContainEqual(expect.stringMatching(/\): pending$/));
      expect(said).toContainEqual(expect.stringMatching(/landing is still open: it isn't on next/));
      expect(finals()).toBeNull();
      await run("close", true);
      expect(finals()).toEqual([expect.stringContaining("| green |")]);
    });

    it("never closes green when its run on queue is red, though GitHub's is green, even with the red one set aside", async () => {
      const { fake, queue, run } = landing("failure");
      await expect(run("close", false)).rejects.toThrow(new RegExp(`ci/check-${queue}: .*failure`));
      // Our own later run, green on all the red one covered, is what `repeat` asks for.
      const own = fake.add("check.yml", COMMIT, [
        "check (docker)",
        "check (windows)",
        "check (macos)",
      ]);
      fake.end(own, "success");
      appendRow(c, openRecord(c)?.file ?? "", {
        ...row(dispatchKey("check-linux-windows"), "ended", "dispatched"),
        where: COMMIT,
        run: String(own),
      });
      await run("status", false);
      const said = ["--cause", "machine", "--evidence", "its disk was full", "--fixed", "it isn't"];
      await run("repeat", false, [`ci/check-${queue}`, ...said]);
      await expect(run("close", false)).rejects.toThrow(/isn't on next, .*is red/);
      await expect(run("close", true)).rejects.toThrow(/is on next, .*is red/);
      await run("close", false, ["--abandon"]);
      expect(finals()).toEqual([expect.stringContaining("| red |")]);
    });
  });

  describe("a release's branch that holds the candidate, which next doesn't", () => {
    const close = async (header: Header) => {
      const { fake, going, queue } = allButRuns(header);
      fake.end(going, "success");
      fake.end(queue, "cancelled");
      const gh = fakeGitHub();
      gh.suite(77);
      await gate("close", fake, {
        github: gh,
        publishCheck: () => ({ ok: true, said: "publish it" }),
        onNext: false,
        landed: true,
      });
    };

    it("lets a candidate opened on it close green", async () => {
      await close({ ...RELEASE, branch: "release-1" });
      expect(openRecord(c)).toBeUndefined();
    });

    it("doesn't stand in for the landing of one opened from the queue", async () => {
      await expect(close(RELEASE)).rejects.toThrow(/isn't on next, .*was cancelled/);
      expect(openRecord(c)).toBeDefined();
    });
  });

  describe("a red run on queue the gate didn't start", () => {
    /** Every step green but that run, on Linux and Windows, and `queue` at `tip`. */
    const red = (tip: string) => {
      const { fake, going, queue } = allButRuns(RELEASE);
      fake.end(going, "success");
      fake.setJobs(queue, ["check (queue)", "check (windows-suite)"]);
      fake.end(queue, "failure");
      const gh = fakeGitHub();
      gh.suite(77);
      const run = (name: string, args: ReadonlyArray<string> = []) =>
        gate(name, fake, {
          github: gh,
          publishCheck: () => ({ ok: true, said: "publish it" }),
          queueTip: tip,
          args,
        });
      const said = ["--cause", "machine", "--evidence", "it hung", "--fixed", "it does not here"];
      const setAside = () => run("repeat", [`ci/check-${queue}`, ...said]);
      const passes = () => {
        const own = fake.dispatched[0]?.number ?? 0;
        fake.setJobs(own, ["check (queue)", "check (windows-suite)"]);
        fake.end(own, "success");
      };
      return { fake, queue, run, setAside, passes };
    };

    it("is repeated once by step1 --repeat, on queue while the commit is its tip, and that one run, green, lets the red one be set aside and is the landing's own", async () => {
      const { fake, queue, run, setAside, passes } = red(COMMIT);
      await run("step1", ["--repeat"]);
      await run("step1", ["--repeat"]);
      expect(fake.dispatched).toMatchObject([
        { workflow: "check.yml", commit: COMMIT, inputs: { system: "as on queue" } },
      ]);
      await expect(setAside()).rejects.toThrow(/missing: linux, windows/);
      await expect(run("close")).rejects.toThrow(new RegExp(`ci/check-${queue}: .*failure`));
      passes();
      await expect(run("close")).rejects.toThrow(new RegExp(`ci/check-${queue}: .*failure`));
      await setAside();
      await run("close");
      expect(openRecord(c)).toBeUndefined();
    });

    it("counts as passed for the landing too once the test that failed it passed alone and was read", async () => {
      const { fake, queue, run } = red(COMMIT);
      fake.setJobs(queue, ["check (queue)"]);
      fake.failedTest(queue, "linux suite", "packages/core/test/tasks.test.ts");
      const race = [`ci/check-${queue}`, "--cause", "race", "--evidence", "it read too early"];
      await expect(run("close")).rejects.toThrow(/failure/);
      await run("repeat", race);
      fake.end(fake.dispatched.at(-1)!.number, "success");
      await run("repeat", race);
      await run("read", ["1", "test", "the trace shows it"]);
      await run("close");
      expect(records(c).at(-1)?.rows.at(-1)).toMatchObject({ key: "final", verdict: "green" });
    });

    it("is repeated at the commit once queue has moved on, which doesn't stand in for the landing's own", async () => {
      const { fake, run, setAside, passes } = red("d".repeat(40));
      await run("step1", ["--repeat"]);
      expect(fake.dispatched).toMatchObject([{ commit: COMMIT }]);
      passes();
      await run("status");
      await setAside();
      await expect(run("close")).rejects.toThrow(/its run on queue is red/);
      expect(openRecord(c)).toBeDefined();
    });

    it("is repeated again by step1 --repeat when its repeat on queue was cancelled and the commit is still queue's tip", async () => {
      const { fake, run, setAside } = red(COMMIT);
      await run("step1", ["--repeat"]);
      fake.end(fake.dispatched[0]?.number ?? 0, "cancelled");
      await run("status");
      await run("step1", ["--repeat"]);
      const again = fake.dispatched[1]?.number ?? 0;
      fake.setJobs(again, ["check (queue)", "check (windows-suite)"]);
      fake.end(again, "success");
      await run("status");
      await setAside();
      await run("close");
      expect(openRecord(c)).toBeUndefined();
    });

    it("isn't repeated by a run of another commit, should queue move on as step1 starts it", async () => {
      const { fake, run } = red(COMMIT);
      fake.hooks.queue = "d".repeat(40);
      await expect(run("step1", ["--repeat"])).rejects.toThrow(/queue moved on/);
      expect(rowsOf().filter((r) => r.key.startsWith("dispatch/"))).toEqual([]);
    });
  });

  describe("the round with the real app", () => {
    const notes = "14:02:11 | fat32 | failed | no reason shown\n14:09:40 | fat32 | done | whole\n";
    const sheet = (
      o: { sha256?: string; system?: string; notes?: string; result?: string } = {},
    ) => {
      const file = path.join(c.store, "sheet.txt");
      const head = `package: a.deb\nsha256: ${o.sha256 ?? sha256("built")}\nsystem: ${o.system ?? "linux"}\n`;
      fs.writeFileSync(file, `${head}${o.notes ?? notes}RESULT: ${o.result ?? "green"}\n`);
      return file;
    };
    /** Every step green but the round on Linux, the one system the build has a package for. */
    const candidate = () => {
      const { fake, going } = allButRuns({ ...RELEASE, asks: ["round/linux"] });
      fake.end(going, "success");
      const folder = path.join(c.store, title(RELEASE), "candidate");
      fs.writeFileSync(path.join(folder, "SHA256SUMS"), buildFiles().SHA256SUMS);
      const gh = fakeGitHub();
      gh.suite(77);
      return (name: string, args: ReadonlyArray<string> = []) =>
        gate(name, fake, {
          github: gh,
          publishCheck: () => ({ ok: true, said: "publish it" }),
          args,
        });
    };

    it("is what a release that asks for it can't close without: a finished one, on the candidate's own package", async () => {
      const run = candidate();
      await expect(run("close")).rejects.toThrow(/steps are pending/);
      const refused = async (file: string, why: RegExp) =>
        expect(run("round", ["linux", file])).rejects.toThrow(why);
      await refused(sheet({ sha256: "0".repeat(64) }), /used another a\.deb/);
      await refused(sheet({ system: "mac" }), /it is of mac, not linux/);
      await refused(sheet({ result: "" }), /last line/);
      await refused(
        sheet({ notes: "14:02:11 | yank | not-tried | no drive\n" }),
        /green with yank/,
      );
      await refused(sheet({ notes: "" }), /green with no step done/);
      await refused(
        sheet({ notes: `${notes}14:20:05 | yank: failed, no reason shown\n` }),
        /can't read its line "14:20:05 \| yank: failed, no reason shown"/,
      );
      await run("round", ["linux", sheet()]);
      expect(rowsOf().at(-1)?.note).toMatch(
        /1 steps done; at first fat32 failed \(no reason shown\)/,
      );
      await run("close");
      expect(openRecord(c)).toBeUndefined();
    });

    it("isn't recorded for a candidate that doesn't ask for it", async () => {
      create(c, RELEASE);
      const run = gate("round", fakeForgejo(), { args: ["linux", sheet()] });
      await expect(run).rejects.toThrow(/doesn't ask for round\/linux/);
      expect(rowsOf()).toEqual([]);
    });

    it("makes the candidate red when it is, and is done again once that is set aside", async () => {
      const run = candidate();
      const failed = "14:02:11 | yank | failed | no reason shown\n";
      await run("round", ["linux", sheet({ notes: failed, result: "red" })]);
      await expect(run("close")).rejects.toThrow(/round\/linux: .*yank failed \(no reason shown\)/);
      await expect(run("round", ["linux", sheet()])).rejects.toThrow(/is recorded/);
      const said = ["--cause", "machine", "--evidence", "the drive", "--fixed", "another one"];
      await run("repeat", ["round/linux", ...said]);
      await run("round", ["linux", sheet()]);
      await run("close");
      expect(openRecord(c)).toBeUndefined();
    });
  });

  it("steps 4 and 5 refuse a release's Intel Mac package before any row", async () => {
    create(c, RELEASE);
    const folder = path.join(c.store, title(RELEASE), "candidate");
    fs.mkdirSync(folder, { recursive: true });
    const dmg = { name: "dmg", os: "mac", arch: "x64", file: "a.dmg", install: { by: "x" } };
    fs.writeFileSync(path.join(folder, "packages.json"), JSON.stringify([dmg]));
    const github = fakeGitHub();
    const saved = ["0.7.9"];
    for (const [step, args] of [
      ["step4", ["a.dmg"]],
      ["step5", ["a.dmg", "0.7.9"]],
    ] as const)
      await expect(gate(step, fakeForgejo(), { github, saved, args })).rejects.toThrow(
        /don't ask for a\.dmg/,
      );
    expect(rowsOf()).toEqual([]);
  });

  it("build --parent starts and records the version to update from alone, and a later build the candidate", async () => {
    create(c, RELEASE);
    const fake = fakeForgejo();
    const gh = fakeGitHub();
    await gate("build", fake, { github: gh, args: ["--parent"] });
    expect(gh.runs().map((r) => r.inputs["commit"])).toEqual([PARENT]);
    const parents = gh.runs()[0]!.run;
    gh.end(parents.id, "success");
    gh.draft(`${DRAFT}${parents.run_number}`, buildFiles());
    await gate("build", fake, { github: gh, args: ["--parent"] });
    expect(buildRows()).toMatchObject([{ key: "build/parent", verdict: "green" }]);
    await gate("build", fake, { github: gh });
    expect(gh.runs().map((r) => r.inputs["commit"])).toEqual([PARENT, CUT]);
  });

  it("a release build set aside for its cause is built again by a new run", async () => {
    const { fake, gh } = await built("failure");
    const first = gh.runs()[0]?.run.id;
    await gate("status", fake, { github: gh });
    const said = ["--cause", "network", "--evidence", "the log's 502", "--fixed", "GitHub answers"];
    await gate("repeat", fake, { github: gh, args: [`ci/release-${first}`, ...said] });
    expect(gh.releases().map((r) => r.tag)).not.toContain("v0.8.0");
    await gate("build", fake, { github: gh });
    const second = gh.runs()[2]?.run.id ?? 0;
    gh.end(second, "success");
    gh.draft("v0.8.0", buildFiles());
    await gate("build", fake, { github: gh });
    expect(rowsOf().find((r) => r.key === "build/candidate")).toMatchObject({
      run: String(second),
      verdict: "green",
    });
    expect(rowsOf().filter((r) => r.verdict === "red")).toEqual([]);
  });

  it("a release build still going, re-run or not, is recorded neither built nor red", async () => {
    create(c, RELEASE);
    const fake = fakeForgejo();
    const gh = fakeGitHub();
    await gate("build", fake, { github: gh });
    const [mine] = gh.runs();
    if (mine === undefined) throw new Error("the build should start");
    mine.run = { ...mine.run, run_attempt: 2 };
    await gate("build", fake, { github: gh });
    expect(rowsOf().filter((r) => r.key.startsWith("build/") || r.key.startsWith("ci/"))).toEqual(
      [],
    );
  });

  it("a build recorded before its draft lost the gate's files loses them on the next build", async () => {
    const { fake, gh } = await built();
    gh.hooks.onRemove = () => {
      throw new Error("GitHub answered 502");
    };
    await expect(gate("build", fake, { github: gh })).rejects.toThrow(/502/);
    gh.hooks.onRemove = () => {};
    await gate("build", fake, { github: gh });
    expect(buildRows().map((r) => r.key)).toEqual(["build/candidate", "build/parent"]);
    expect(
      [
        ...(gh
          .releases()
          .find((r) => r.tag === "v0.8.0")
          ?.files.keys() ?? []),
      ].sort(),
    ).toEqual(["SHA256SUMS", "a.deb"]);
  });

  it("a release's build whose packages lack an address the config names is red and its draft deleted whole; the parent's, which carries none, isn't asked", async () => {
    const { fake, gh } = await built();
    const asked: Array<unknown> = [];
    await gate("build", fake, {
      github: gh,
      carriedProblems: (folder, packages, want) => {
        asked.push([path.basename(folder), packages.map((p) => p.file), want]);
        return ["a.deb sends no reports to https://reports.test/c"];
      },
    });
    expect(asked).toEqual([["candidate", ["a.deb"], c.reporting]]);
    expect(buildRows()).toMatchObject([
      { key: "build/candidate", verdict: "red", note: expect.stringMatching(/a\.deb sends no/) },
      { key: "build/parent", verdict: "green" },
    ]);
    expect(gh.releases().map((r) => r.tag)).not.toContain("v0.8.0");
  });

  it("build refuses a release whose config names no report and feedback addresses, before starting anything", async () => {
    const { reporting: _, ...without } = c;
    c = without;
    create(c, RELEASE);
    const gh = fakeGitHub();
    await expect(gate("build", fakeForgejo(), { github: gh })).rejects.toThrow(/"reporting"/);
    expect(gh.runs()).toEqual([]);
  });

  it("build refuses a release's record that names no cut, before starting anything", async () => {
    const { cut: _, ...headerWithoutCut } = RELEASE;
    create(c, headerWithoutCut);
    const gh = fakeGitHub();
    await expect(gate("build", fakeForgejo(), { github: gh })).rejects.toThrow(/names no cut/);
    expect(gh.runs()).toEqual([]);
  });

  it("build refuses --feed, since a release's packages name the shipping feed, before starting anything", async () => {
    create(c, RELEASE);
    const gh = fakeGitHub();
    await expect(
      gate("build", fakeForgejo(), { github: gh, args: ["--feed", "https://x.example/"] }),
    ).rejects.toThrow(/shipping feed/);
    expect(gh.runs()).toEqual([]);
  });

  it("build refuses --without-mac on a release's record, since a release publishes the Mac's packages, before starting anything", async () => {
    create(c, RELEASE);
    const gh = fakeGitHub();
    await expect(
      gate("build", fakeForgejo(), { github: gh, args: ["--without-mac"] }),
    ).rejects.toThrow(/only for dry runs/);
    expect(gh.runs()).toEqual([]);
    expect(rowsOf()).toEqual([]);
  });

  it("close checks draft v<version> against the commit and the candidate's folder before its final row, stays open while it fails, and published checks it again", async () => {
    const { fake, going } = allButRuns(RELEASE);
    fake.end(going, "success");
    const asked: Array<ReadonlyArray<string>> = [];
    const failing = (...a: Array<string>) => {
      asked.push(a);
      return { ok: false, said: "x.exe isn't a file the gate tested: delete it" };
    };
    const github = fakeGitHub();
    await expect(gate("close", fake, { github, publishCheck: failing })).rejects.toThrow(/x\.exe/);
    expect(openRecord(c)).toBeDefined();
    await gate("close", fake, { github, publishCheck: () => ({ ok: true, said: "publish it" }) });
    expect(openRecord(c)).toBeUndefined();
    const text = fs.readFileSync(path.join(c.records, `${title(RELEASE)}.md`), "utf8");
    expect(text).toMatch(/^\| publish\/draft \| ended \| v0\.8\.0 \|.*\| green \|/m);
    expect(text).toMatch(/^\| final \| final \|.*\| green \|/m);
    await expect(gate("published", fake, { publishCheck: failing })).rejects.toThrow(/x\.exe/);
    const folder = path.join(c.store, title(RELEASE), "candidate");
    expect(asked).toEqual([
      ["v0.8.0", CUT, folder],
      ["v0.8.0", CUT, folder],
    ]);
  });

  it("close of a release's record leaves Forgejo's drafts alone: its runs are GitHub's ids", async () => {
    const { fake, going } = allButRuns(RELEASE);
    fake.end(going, "success");
    const gh = fakeGitHub();
    gh.draft("v0.8.0", buildFiles());
    fake.draft(`${DRAFT}40`, {});
    await gate("close", fake, {
      args: ["--abandon"],
      github: gh,
      publishCheck: () => ({ ok: false, said: "a.deb isn't the file the gate tested" }),
    });
    expect(fake.tags()).toEqual([`${DRAFT}40`]);
  });
});

describe("step 2 and the uninstall on a clean machine", () => {
  // Hand-written, modeled on packages.ts: two Linux packages, which share
  // the one linux-x64 machine, and the Windows installer.
  const PACKAGES = [
    {
      name: "appimage",
      os: "linux",
      arch: "x64",
      file: "a.AppImage",
      install: { by: "making_executable" },
    },
    { name: "tar.gz", os: "linux", arch: "x64", file: "a.tar.gz", install: { by: "unpacking" } },
    { name: "installer", os: "win", arch: "x64", file: "a.exe", install: { by: "running" } },
    // Run under Rosetta on the gate's Mac.
    {
      name: "dmg",
      os: "mac",
      arch: "x64",
      file: "a.dmg",
      install: { by: "copying_from_disk_image" },
    },
  ];
  const BUILT = "the package's bytes";
  // Hand-written, shaped as journey.ts's report of a run with no link.
  const passing = {
    passed: true,
    steps: [
      { name: "start", verdict: "passed", ms: 900, detail: {} },
      { name: "ready", verdict: "passed", ms: 400, detail: {} },
      { name: "import", verdict: "skipped", ms: 0, detail: { why: "no old Arroxy" } },
      { name: "download", verdict: "skipped", ms: 0, detail: { why: "no link" } },
      { name: "quit", verdict: "passed", ms: 700, detail: {} },
      { name: "old_folder", verdict: "skipped", ms: 0, detail: { why: "no old Arroxy" } },
    ],
  };
  // Hand-written, shaped as journey.ts's report of a run given old Arroxy's folder.
  const passingOld = {
    passed: true,
    steps: [
      { name: "start", verdict: "passed", ms: 900, detail: {} },
      { name: "ready", verdict: "passed", ms: 400, detail: {} },
      {
        name: "import",
        verdict: "passed",
        ms: 300,
        detail: {
          came: { settings: 21, profiles: 6, signInSource: true },
          left: [{ code: "browser_sites" }],
          downloads: { state: "done", came: { finished: 4, unfinished: 2, missing: 1 } },
          signIns: { state: "done", sites: [{ site: "instagram", state: "came" }] },
        },
      },
      { name: "window", verdict: "passed", ms: 4000, detail: { done: 4, downloads: 2, sites: 1 } },
      { name: "download", verdict: "skipped", ms: 0, detail: { why: "no link" } },
      { name: "quit", verdict: "passed", ms: 700, detail: {} },
      {
        name: "old_folder",
        verdict: "passed",
        ms: 5,
        detail: { folder: "/home/gate/.config/arroxy", entries: 1 },
      },
    ],
  };
  const changedOld = {
    passed: false,
    steps: [
      ...passingOld.steps.slice(0, -1),
      {
        name: "old_folder",
        verdict: "failed",
        ms: 5,
        detail: { code: "changed", changed: ["Cookies", "settings.json"] },
      },
    ],
  };
  const failing = {
    passed: false,
    steps: [
      { name: "start", verdict: "passed", ms: 900, detail: {} },
      {
        name: "ready",
        verdict: "failed",
        ms: 60_000,
        detail: { code: "timed_out", message: "no core" },
      },
      { name: "download", verdict: "skipped", ms: 0, detail: { why: "ready failed" } },
      { name: "quit", verdict: "passed", ms: 700, detail: {} },
    ],
  };

  /** An open dry run whose candidate build is recorded green and downloaded. */
  const candidate = (header: Header = HEADER) => {
    const file = create(c, header);
    appendRow(c, file, row("build/candidate", "ended", "green"));
    const folder = path.join(c.store, title(header), "candidate");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "packages.json"), JSON.stringify(PACKAGES));
    fs.writeFileSync(path.join(folder, "journey.mjs"), "// the journey");
    fs.writeFileSync(
      path.join(folder, "SHA256SUMS"),
      sumsText(PACKAGES.map((p) => ({ name: p.file, sha256: sha256(BUILT) }))),
    );
    for (const p of PACKAGES) {
      fs.writeFileSync(path.join(folder, p.file), BUILT);
      const ext = p.os === "win" ? "ps1" : "sh";
      for (const which of ["install", "node", "uninstall", "left"])
        fs.writeFileSync(path.join(folder, `${p.file}.${which}.${ext}`), `# ${which}`);
    }
    return file;
  };

  // Where a fake machine fails: `no report` exits the journey 1 without
  // writing one, as a journey that never ran does; `malformed` writes one
  // that isn't a report.
  type Failure =
    | "fresh"
    | "copy"
    | "hash"
    | "install"
    | "journey"
    | "no report"
    | "fetch"
    | "malformed"
    | "uninstall"
    | "release";

  // Hand-written, shaped as cold.ts's report.
  const coldPassing = (phase: string) => ({
    passed: true,
    phase,
    command: "/home/gate/.local/bin/arroxy",
    checks: [
      { name: "help", verdict: "passed", argv: [], exit: 0, output: "" },
      ...(phase === "with-core"
        ? [
            {
              name: "everyday",
              verdict: "skipped",
              why: "no link",
              argv: [],
              exit: null,
              output: "",
            },
            { name: "stop", verdict: "passed", argv: [], exit: 1, output: "" },
          ]
        : []),
    ],
  });

  const DEFINITIONS = "definitions 1.467.152.0 of 12/24/2026 10:00:00, engine 1.1.26110.1";

  /** What the fake app prints, which a failed journey's note shows. */
  const SAID = "Error: Cannot find module 'arroxy-gate/journey.mjs'";

  /** A clean machine in memory: who holds it, its files, and what it was asked to do. */
  const fakeMachine = ({
    heldBy,
    failAt,
    report = passing,
    shell = "bash",
    cold = {},
    defender = () => ({ code: 0, output: DEFINITIONS }),
  }: {
    heldBy?: string;
    failAt?: Failure | undefined;
    report?: object;
    cold?: { [phase: string]: object };
    shell?: Machine["shell"];
    /** What scripts/defender.ps1 says of a path. */
    defender?: (path: string) => { readonly code: number; readonly output: string };
  } = {}) => {
    let holder = heldBy;
    const files = new Map<string, string>();
    const acts: Array<string> = [];
    const journeys: Array<ReadonlyArray<string>> = [];
    const machine: Machine = {
      shell,
      hold: (mark) => {
        if (holder !== undefined && holder !== mark)
          throw new Error(`holding linux-x64 exited 1: held by ${holder}`);
        holder = mark;
        acts.push("hold");
      },
      fresh: () => {
        acts.push("fresh");
        if (failAt === "fresh") throw new Error("making linux-x64 fresh exited 1: no snapshot");
        files.clear();
      },
      // As the config's act must: it frees only the hold of the mark it is given.
      release: (mark) => {
        acts.push("release");
        if (failAt === "release") throw new Error("releasing linux-x64 exited 1: VM locked");
        if (holder !== undefined && holder !== mark)
          throw new Error(`releasing linux-x64 exited 1: held by ${holder}`);
        holder = undefined;
      },
      put: (local) => {
        if (failAt === "copy") throw new Error("copying to linux-x64 exited 1: lost connection");
        for (const f of local) {
          const text = fs.readFileSync(f, "utf8");
          files.set(inWork(path.basename(f)), text);
        }
        acts.push("put");
      },
      start: () => ({ stop: () => {}, failed: () => undefined }),
      run: (file, args) => {
        acts.push(path.posix.basename(file));
        if (!files.has(file)) throw new Error(`${file} on linux-x64 exited 127: no such file`);
        if (/\.install\.(sh|ps1)$/.test(file)) {
          if (failAt === "install") throw new Error("install exited 1: tar: not in gzip format");
          return `unpacking\n/home/gate/${args[1]}/arroxy\n`;
        }
        if (/\.uninstall\.(sh|ps1)$/.test(file)) {
          if (failAt === "uninstall" || failAt === "release")
            throw new Error("uninstall exited 1: permission denied");
          return "";
        }
        return "/home/gate/.local/share/arroxy\n";
      },
      attempt: (file, args) => {
        acts.push(path.posix.basename(file));
        if (!files.has(file)) throw new Error(`${file} on linux-x64 exited 127: no such file`);
        if (file === inWork("defender.ps1")) return defender(args[0] ?? "");
        journeys.push(args);
        if (failAt === "journey") return { code: 2, output: `${SAID}\n` };
        if (failAt === "no report") return { code: 1, output: `${SAID}\n` };
        const at = args.indexOf("--report");
        const phase = args[args.indexOf("--cold") + 1] ?? "";
        if (args.includes("--cold")) {
          const made = cold[phase] ?? coldPassing(phase);
          files.set(args[at + 1] ?? "", JSON.stringify(made));
          return { code: (made as { passed: boolean }).passed ? 0 : 1, output: "" };
        }
        const text = failAt === "malformed" ? "<html>" : JSON.stringify(report);
        if (failAt !== "fetch") files.set(args[at + 1] ?? "", text);
        return { code: (report as { passed: boolean }).passed ? 0 : 1, output: "" };
      },
      sha256: (file) => sha256(files.get(file) ?? ""),
      read: (file) => {
        const text = files.get(file);
        if (text === undefined) throw new Error(`read on linux-x64 exited 1: no ${file}`);
        return text;
      },
    };
    return { machine, acts, journeys, files, holder: () => holder };
  };

  const ended = (key: string) => rowsOf().find((r) => r.key === key && r.phase === "ended");

  it.each<[Failure, string]>([
    ["copy", "copy"],
    ["hash", "hash"],
    ["install", "install"],
    ["journey", "journey"],
    ["no report", "journey"],
    ["fetch", "fetch"],
    ["malformed", "fetch"],
  ])(
    "a failure at %s ends 2/<file> red, its note naming stage %s, and keeps the machine held",
    async (failAt, stage) => {
      candidate();
      // Changed after its build was recorded: what is copied isn't what SHA256SUMS lists.
      if (failAt === "hash")
        fs.writeFileSync(path.join(c.store, title(HEADER), "candidate", "a.AppImage"), "changed");
      const m = fakeMachine({ failAt });
      await expect(
        gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine }),
      ).rejects.toThrow();
      expect(
        rowsOf()
          .filter((r) => r.key === "2/a.AppImage")
          .map((r) => r.phase),
      ).toEqual(["started", "ended"]);
      expect(ended("2/a.AppImage")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(new RegExp(`^${stage} failed: `)),
      });
      // A journey that failed to run shows what the app said.
      if (stage === "journey") expect(ended("2/a.AppImage")?.note).toContain(SAID);
      expect(m.acts).not.toContain("release");
    },
  );

  it("step2 refuses a second package on a machine another package holds until that one's uninstall is recorded, and then runs it, while a package on another machine runs, in SSH session 0 on Windows", async () => {
    candidate();
    const m = fakeMachine();
    const win = fakeMachine({ shell: "powershell" });
    const machines = { "linux-x64": m.machine, "win-x64": win.machine };
    await gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
    expect(rowsOf().find((r) => r.key === "2/a.AppImage")?.note).toBe(
      "on linux-x64, the logged-in desktop session",
    );
    await gate("step2", fakeForgejo(), { args: ["a.exe"], machine: machines });
    expect(rowsOf().find((r) => r.key === "2/a.exe")?.note).toBe("on win-x64, SSH session 0");
    expect(ended("2/a.exe")).toMatchObject({
      verdict: "green",
      note: expect.stringMatching(/; SSH session 0$/),
    });
    await expect(
      gate("step2", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine }),
    ).rejects.toThrow(/a\.AppImage.*pnpm gate uninstall a\.AppImage/);
    expect(rowsOf().some((r) => r.key === "2/a.tar.gz")).toBe(false);
    await gate("uninstall", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
    await gate("step2", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine });
    expect(ended("2/a.tar.gz")?.verdict).toBe("green");
    await expect(
      gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine }),
    ).rejects.toThrow(/has run/);
    // a.tar.gz now holds the machine, which a second uninstall of a.AppImage leaves held.
    const acts = m.acts.length;
    await expect(
      gate("uninstall", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine }),
    ).rejects.toThrow(/is recorded/);
    expect(m.acts.slice(acts)).not.toContain("release");
    expect(m.holder()).toBeDefined();
  });

  it("step 4 tells the journey it is emulated on the x64 Mac package alone, and its row says so when the import's count left the gone file out", async () => {
    candidate();
    // The same report with none counted, which only an emulated journey passes.
    const late = JSON.parse(
      JSON.stringify(passingOld).replace('"missing":1', '"missing":0'),
    ) as object;
    const run = async (file: string, machine: string, report: object) => {
      const m = fakeMachine({ report });
      await gate("step4", fakeForgejo(), { args: [file], machine: { [machine]: m.machine } });
      return {
        told: m.journeys.at(-1)?.includes("--emulated"),
        note: ended(`4/${file}`)?.note ?? "",
      };
    };
    const mac = await run("a.dmg", "mac-x64", late);
    expect(mac.told).toBe(true);
    expect(mac.note).toContain(
      "(0 with no file, which an emulated core's look at a file can miss; Downloads says",
    );
    const linux = await run("a.AppImage", "linux-x64", passingOld);
    expect(linux.told).toBe(false);
    expect(linux.note).toContain("(1 with no file) and");
  });

  it("on the x64 Mac package steps 2 and 4 wait while this Mac's load is 10 or more, at most an hour, run the app once in Node mode before the journey, and the row says both; other packages do neither", async () => {
    const file = candidate();
    const app = `/home/gate/${inWork("app")}/arroxy`;
    const run = async (step: string, loads: Array<number>, report: object) => {
      const m = fakeMachine({ report });
      const paused: Array<number> = [];
      const last = loads.at(-1) ?? 0;
      await gate(step, fakeForgejo(), {
        args: ["a.dmg"],
        machine: { "mac-x64": m.machine },
        load: () => loads.shift() ?? last,
        pause: async (ms) => void paused.push(ms),
      });
      expect(m.journeys[0]).toEqual([app, "--version"]);
      expect(m.journeys[1]?.slice(0, 2)).toEqual([app, inWork("journey.mjs")]);
      return paused;
    };
    expect(await run("step2", [10, 6.2], passing)).toEqual([30_000]);
    expect(ended("2/a.dmg")?.note).toMatch(
      /; Mac load 6\.2 after 1 min waiting; Rosetta warm-up \d+ s$/,
    );
    appendRow(c, file, { ...row("uninstall/a.dmg", "ended", "green"), where: "mac-x64" });
    // Gives up after an hour, saying the load is still high.
    expect(await run("step4", [30], passingOld)).toHaveLength(120);
    expect(ended("4/a.dmg")?.note).toMatch(
      /; Mac load 30\.0 after 60 min waiting, still at or over 10; Rosetta warm-up \d+ s; /,
    );
    const linux = fakeMachine();
    await gate("step2", fakeForgejo(), {
      args: ["a.AppImage"],
      machine: { "linux-x64": linux.machine },
      load: () => 30,
      pause: async () => {
        throw new Error("a native package waits for no load");
      },
    });
    expect(linux.journeys).toHaveLength(1);
    expect(ended("2/a.AppImage")?.note).not.toMatch(/Mac load|Rosetta/);
  });

  describe("step 5, an older release's saved database", () => {
    const NEXT = { ...HEADER, version: "1.0.1" };
    const at = NEXT.commit;
    const opened = (saved: object) => ({
      passed: (saved as { verdict: string }).verdict === "passed",
      steps: [...passingOld.steps.slice(0, 2), saved, ...passingOld.steps.slice(2)],
    });
    const kept = opened({
      name: "saved",
      verdict: "passed",
      ms: 80,
      detail: { tasks: 5, results: 2, profiles: 1, settings: 1 },
    });
    const lost = opened({
      name: "saved",
      verdict: "failed",
      ms: 80,
      detail: { code: "not_kept", message: "The upgrade didn't keep the profiles" },
    });
    const run = (args: ReadonlyArray<string>, report: object, saved = ["1.0.0", "1.0.1"]) => {
      const m = fakeMachine({ report });
      return { m, done: gate("step5", fakeForgejo(), { args, machine: m.machine, saved }) };
    };

    it("opens the older release's database with the candidate's own package on a fresh machine, and its row says what was kept", async () => {
      candidate(NEXT);
      const { m, done } = run(["a.AppImage", "1.0.0"], kept);
      await done;
      const argv = m.journeys[0] ?? [];
      expect(argv[argv.indexOf("--saved-database") + 1]).toBe(inWork("1.0.0.db"));
      expect(argv[argv.indexOf("--answered") + 1]).toBe("everything");
      expect(argv).toContain("--old-queue");
      expect(m.files.get(inWork("answered-1.0.0.json"))).toBe(`1.0.0's answers at ${at}`);
      expect(["db", "json"].map((x) => m.files.get(inWork(`1.0.0.${x}`)))).toEqual([
        `1.0.0's db at ${at}`,
        `1.0.0's json at ${at}`,
      ]);
      expect(m.acts.slice(0, 2)).toEqual(["hold", "fresh"]);
      expect(ended("5/a.AppImage/from-1.0.0")).toMatchObject({
        verdict: "green",
        note: expect.stringContaining(
          "1.0.0's database upgraded, all kept: 5 tasks, 2 results, 1 profiles, 1 settings",
        ),
      });
      expect(m.holder()).toBeUndefined();
    });

    it("on another machine that release's user had started fresh, and the row says the rest was left behind and never asked about again", async () => {
      candidate(NEXT);
      const report = {
        ...kept,
        steps: kept.steps.map((x) =>
          (x as { name: string }).name === "import"
            ? { ...x, detail: { leftBehind: ["old_downloads", "explore_sign_ins"] } }
            : x,
        ),
      };
      const m = fakeMachine({ report, shell: "powershell" });
      await gate("step5", fakeForgejo(), {
        args: ["a.exe", "1.0.0"],
        machine: { "win-x64": m.machine },
        saved: ["1.0.0", "1.0.1"],
      });
      const argv = m.journeys[0] ?? [];
      expect(argv[argv.indexOf("--answered") + 1]).toBe("startFresh");
      expect(ended("5/a.exe/from-1.0.0")).toMatchObject({
        verdict: "green",
        note: expect.stringContaining(
          "asked once more after starting fresh in 1.0.0; left behind: old_downloads, explore_sign_ins; after a restart the window shows none of it, and nothing asks again",
        ),
      });
    });

    it.each([
      [
        "lost a profile",
        lost,
        /journey failed at saved \(failed not_kept\).*didn't keep the profiles/,
      ],
      ["was never opened", passing, /didn't open the saved database/],
    ])("a database that %s ends its row red", async (_, report, note) => {
      candidate(NEXT);
      await run(["a.AppImage", "1.0.0"], report).done.catch(() => {});
      expect(ended("5/a.AppImage/from-1.0.0")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(note),
      });
    });

    it("on a real candidate the journey downloads the config's link too, and a row whose download didn't pass is red", async () => {
      c = { ...c, link: "https://media.example.com/clip.mp4" };
      candidate({ ...NEXT, dryRun: false });
      const { m, done } = run(["a.AppImage", "1.0.0"], kept);
      await done.catch(() => {});
      const argv = m.journeys[0] ?? [];
      expect(argv[argv.indexOf("--link") + 1]).toBe(c.link);
      expect(ended("5/a.AppImage/from-1.0.0")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(/failed at download/),
      });
    });

    it("never passes as having none older after 1.0.0, whether the candidate's commit holds its database or lost it", async () => {
      candidate(NEXT);
      await expect(run([], kept).done).rejects.toThrow(/a version of 1\.0\.0/);
      await expect(run([], kept, []).done).rejects.toThrow(/doesn't hold 1\.0\.0's/);
      await expect(run(["a.AppImage", "1.0.1"], kept).done).rejects.toThrow(/no older database/);
      expect(rowsOf().filter((r) => r.key.startsWith("5/"))).toEqual([]);
    });

    it("a red result set aside runs again, its first report kept", async () => {
      candidate(NEXT);
      const args = ["a.AppImage", "1.0.0"];
      await run(args, lost).done;
      expect(ended("5/a.AppImage/from-1.0.0")?.verdict).toBe("red");
      const why = ["--cause", "machine", "--evidence", "the VM's log", "--fixed", "a fresh VM"];
      await gate("repeat", fakeForgejo(), { args: ["5/a.AppImage/from-1.0.0", ...why] });
      await run(args, kept).done;
      expect(ended("5/a.AppImage/from-1.0.0")?.verdict).toBe("green");
      const saved = (folder: string) =>
        JSON.parse(
          fs.readFileSync(
            path.join(c.store, title(NEXT), folder, "step5/a.AppImage.from-1.0.0.report.json"),
            "utf8",
          ),
        ) as unknown;
      expect(saved("set-aside/repeat-1-machine")).toEqual(lost);
      expect(saved(".")).toEqual(kept);
    });
  });

  describe("step 4, a copy of old Arroxy's folder", () => {
    const FIXTURES = fileURLToPath(new URL("../../packages/core/test/old-arroxy", import.meta.url));
    const run = (m: ReturnType<typeof fakeMachine>, file = "a.AppImage") =>
      gate("step4", fakeForgejo(), { args: [file], machine: m.machine });

    it.each([
      ["a.AppImage", "settings-0.7.4-changed.json", "linux-x64"],
      ["a.exe", "settings-0.7.4-windows.json", "win-x64"],
    ])(
      "the journey of %s runs with the fixture %s on %s, a real old download list and Explore's cookies copied beside it, old Arroxy's folder is the journey's to stage, and the row says what came and what the window showed",
      async (file, fixture, machine) => {
        candidate();
        const m = fakeMachine({
          report: passingOld,
          shell: file === "a.exe" ? "powershell" : "bash",
        });
        await gate("step4", fakeForgejo(), { args: [file], machine: { [machine]: m.machine } });
        const argv = m.journeys[0] ?? [];
        expect(argv[argv.indexOf("--old-arroxy") + 1]).toBe(inWork(fixture));
        expect(argv[argv.indexOf("--old-queue") + 1]).toBe(inWork("queue-0.7.4.json"));
        expect(argv[argv.indexOf("--old-cookies") + 1]).toBe(inWork("Cookies"));
        expect(m.files.get(inWork("queue-0.7.4.json"))).toBe(
          fs.readFileSync(path.join(FIXTURES, "queue-0.7.4.json"), "utf8"),
        );
        expect(m.files.get(inWork("Cookies"))).toContain("SQLite format 3");
        expect(ended(`4/${file}`)?.note).toContain(
          "4 finished downloads (1 with no file) and 2 unfinished, sign-ins: instagram came; left: browser_sites; after a restart the window shows them, and nothing asks again",
        );
        expect(argv).toEqual(
          expect.arrayContaining([
            "--step-limit",
            "900",
            "--app-log",
            inWork("app.log"),
            "--report",
          ]),
        );
        expect(argv).not.toContain("--link");
        expect(m.files.get(inWork(fixture))).toBe(
          fs.readFileSync(path.join(FIXTURES, fixture), "utf8"),
        );
      },
    );

    it("on a real candidate, whose other journeys download the config's link, its journey runs with none, at the download's step limit, and the skipped download ends it green, its note saying steps 2 and 3 download", async () => {
      c = { ...c, link: "https://media.example.com/clip.mp4" };
      candidate({ ...HEADER, dryRun: false });
      const m = fakeMachine({ report: passingOld });
      await run(m);
      const argv = m.journeys[0] ?? [];
      expect(argv).not.toContain("--link");
      expect(argv[argv.indexOf("--step-limit") + 1]).toBe("900");
      expect(ended("4/a.AppImage")).toMatchObject({
        verdict: "green",
        note: expect.stringContaining(
          "download not run: its journey is given no link, steps 2 and 3 download",
        ),
      });
      expect(ended("4/a.AppImage")?.note).not.toMatch(/dry run/);
    });

    it("a folder the install changed ends 4/<file> red naming the entries, a run that skipped the import is no pass, and each releases the machine", async () => {
      candidate();
      const changed = fakeMachine({ report: changedOld });
      await run(changed);
      expect(ended("4/a.AppImage")).toMatchObject({
        verdict: "red",
        note: expect.stringContaining("old Arroxy's folder changed: Cookies, settings.json"),
      });
      expect(ended("4/a.AppImage")?.note).toMatch(
        /^journey failed at old_folder \(failed changed\)/,
      );
      expect(changed.acts.at(-1)).toBe("release");
      expect(changed.holder()).toBeUndefined();
      // A report whose import step was skipped leaves step 4 red, where step 2 passes it.
      const skippedImport = {
        passed: true,
        steps: passingOld.steps.map((x) =>
          x.name === "import" ? { ...x, verdict: "skipped", detail: { why: "ready failed" } } : x,
        ),
      };
      const other = fakeMachine({ report: skippedImport });
      await run(other, "a.tar.gz");
      expect(ended("4/a.tar.gz")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(/^journey failed at import \(skipped\)/),
      });
      expect(other.holder()).toBeUndefined();
    });

    it("a run that never looked at the app's window ends 4/<file> red, whatever else passed", async () => {
      candidate();
      const report = {
        ...passingOld,
        steps: passingOld.steps.filter((x) => x.name !== "window"),
      };
      await run(fakeMachine({ report })).catch(() => {});
      expect(ended("4/a.AppImage")).toMatchObject({
        verdict: "red",
        note: expect.stringContaining("didn't look at the app's window"),
      });
    });

    describe("set aside", () => {
      const FIXED = "f".repeat(40);
      const why = (cause: string) => [
        "4/a.AppImage",
        "--cause",
        cause,
        "--evidence",
        "the VM's log",
        "--fixed",
        "a fresh VM",
      ];
      const repeat = (cause: string, more: { runner?: string; changed?: ReadonlyArray<string> }) =>
        gate("repeat", fakeForgejo(), { args: why(cause), ...more });
      const failed = async (header = HEADER) => {
        candidate(header);
        await expect(run(fakeMachine({ failAt: "copy", report: passingOld }))).rejects.toThrow();
        expect(ended("4/a.AppImage")?.verdict).toBe("red");
      };

      it("a red check whose machine failed runs again on the same candidate, its first files kept", async () => {
        candidate();
        await run(fakeMachine({ report: changedOld }));
        await expect(run(fakeMachine({ report: passingOld }))).rejects.toThrow(
          /once per candidate/,
        );
        await repeat("machine", {});
        await run(fakeMachine({ report: passingOld }));
        expect(ended("4/a.AppImage")?.verdict).toBe("green");
        const store = path.join(c.store, title(HEADER));
        const saved = (folder: string) =>
          JSON.parse(
            fs.readFileSync(path.join(store, folder, "step4", "a.AppImage.report.json"), "utf8"),
          ) as unknown;
        expect(saved("set-aside/repeat-1-machine")).toEqual(changedOld);
        expect(saved(".")).toEqual(passingOld);
      });

      it.each([
        ["test", COMMIT],
        ["gate", HEADER.runner],
      ])(
        "a red check blamed on the %s runs again only from a newer commit",
        async (cause, same) => {
          await failed();
          await expect(repeat(cause, { runner: same })).rejects.toThrow(/lands first/);
          await repeat(cause, { runner: FIXED });
          expect(ended("4/a.AppImage")).toBeUndefined();
        },
      );

      it("a fixed test's journey runs against the candidate's own package", async () => {
        await failed();
        await repeat("test", { runner: FIXED, changed: ["packages/journey/src/take.ts"] });
        const m = fakeMachine({ report: passingOld });
        await gate("step4", fakeForgejo(), {
          args: ["a.AppImage"],
          machine: m.machine,
          runner: FIXED,
        });
        expect(m.files.get(inWork("journey.mjs"))).toBe(`journey.mjs at ${FIXED}`);
        expect(m.files.get(inWork("a.AppImage"))).toBe(BUILT);
        expect(ended("4/a.AppImage")?.verdict).toBe("green");
      });

      it("a fixed test whose commit also changes the app isn't the candidate's", async () => {
        await failed();
        await expect(
          repeat("test", { runner: FIXED, changed: ["packages/core/src/tasks.ts"] }),
        ).rejects.toThrow(/packages\/core\/src\/tasks.ts.*new candidate/);
        expect(ended("4/a.AppImage")?.verdict).toBe("red");
      });

      it.each([
        ["is older than the last one", { ancestor: () => false }, /doesn't come after/],
        ["hasn't landed", { landed: false }, /hasn't landed/],
        ["has changes of its own", { clean: false }, /has changes/],
      ])("a gate that %s can't go on with a release's candidate", async (_, how, said) => {
        create(c, { ...HEADER, dryRun: false });
        await expect(gate("status", fakeForgejo(), { runner: FIXED, ...how })).rejects.toThrow(
          said,
        );
        expect(rowsOf()).toEqual([]);
      });

      it("a check still running, or a package whose machine is still held, isn't set aside", async () => {
        candidate();
        const m = fakeMachine({ report: failing });
        await gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
        const args = ["2/a.AppImage", ...why("machine").slice(1)];
        await expect(gate("repeat", fakeForgejo(), { args })).rejects.toThrow(/gate uninstall/);
        await gate("uninstall", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
        const mark = path.join(
          c.store,
          title(HEADER),
          "running",
          encodeURIComponent("2/a.AppImage"),
        );
        fs.mkdirSync(path.dirname(mark), { recursive: true });
        fs.writeFileSync(mark, String(process.pid));
        await expect(gate("repeat", fakeForgejo(), { args })).rejects.toThrow(/is running/);
        fs.rmSync(mark);
        await gate("repeat", fakeForgejo(), { args });
        expect(rowsOf().filter((r) => r.key.endsWith("/a.AppImage"))).toEqual([]);
      });

      it("a landed newer gate goes on with a release's candidate, saying so once", async () => {
        create(c, { ...HEADER, dryRun: false });
        await gate("step5", fakeForgejo(), { runner: FIXED });
        await gate("status", fakeForgejo(), { runner: FIXED });
        expect(rowsOf().map((r) => r.key)).toEqual([`gate/${FIXED}`, "5/none-older"]);
      });
    });

    it.each<[Failure, string]>([
      ["copy", "copy"],
      ["hash", "hash"],
      ["install", "install"],
      ["journey", "journey"],
      ["no report", "journey"],
      ["fetch", "fetch"],
      ["malformed", "fetch"],
    ])(
      "a failure at %s ends 4/<file> red naming stage %s and still releases the machine",
      async (failAt, stage) => {
        candidate();
        if (failAt === "hash")
          fs.writeFileSync(path.join(c.store, title(HEADER), "candidate", "a.AppImage"), "changed");
        const m = fakeMachine({ failAt, report: passingOld });
        await expect(run(m)).rejects.toThrow();
        expect(ended("4/a.AppImage")).toMatchObject({
          verdict: "red",
          note: expect.stringMatching(new RegExp(`^${stage} failed: `)),
        });
        expect(m.acts.at(-1)).toBe("release");
        expect(m.holder()).toBeUndefined();
      },
    );

    it("a machine that can't be made fresh is released with no row, and a release that fails after a red run is reported with the red kept", async () => {
      candidate();
      const fresh = fakeMachine({ failAt: "fresh" });
      await expect(run(fresh)).rejects.toThrow(/no snapshot/);
      expect(fresh.acts).toEqual(["hold", "fresh", "release"]);
      expect(rowsOf().some((r) => r.key === "4/a.AppImage")).toBe(false);
      const stuck = fakeMachine({ failAt: "release", report: passingOld });
      await expect(run(stuck)).rejects.toThrow(/VM locked/);
      expect(ended("4/a.AppImage")?.verdict).toBe("green");
    });
  });

  describe("Microsoft Defender's scan of a Windows package", () => {
    const FLAG = "Threat                  : Trojan:Win32/Wacatac.B!ml";
    const scan = (defender?: (path: string) => { code: number; output: string }) => {
      const m = fakeMachine({
        shell: "powershell",
        ...(defender === undefined ? {} : { defender }),
      });
      return {
        m,
        ran: gate("defender", fakeForgejo(), {
          args: ["a.exe"],
          machine: { "win-x64": m.machine },
        }),
      };
    };
    const state = () => {
      return standing(openRecord(c)!, PACKAGES, new Set(), []).steps.find((x) => x.step === "asked")
        ?.items;
    };
    const ASKING: Header = { ...HEADER, asks: ["defender"] };

    it("is green on the package and what it installs, on a machine it gives back, and then holds no step of it", async () => {
      candidate(ASKING);
      expect(state()).toEqual([{ key: "defender/a.exe", state: "pending" }]);
      const asked: Array<string> = [];
      const { m, ran } = scan((at) => (asked.push(at), { code: 0, output: DEFINITIONS }));
      await ran;
      expect(asked).toEqual([inWork("a.exe"), `/home/gate/${inWork("app")}`]);
      expect(ended("defender/a.exe")).toMatchObject({
        verdict: "green",
        note: expect.stringContaining(DEFINITIONS),
      });
      expect(state()).toEqual([{ key: "defender/a.exe", state: "green" }]);
      expect(m.holder()).toBeUndefined();
    });

    it("a flagged file is red until the maintainer's call ships that very package, and no repeat sets it aside", async () => {
      candidate(ASKING);
      const { m, ran } = scan((at) =>
        at === inWork("a.exe")
          ? { code: 0, output: DEFINITIONS }
          : { code: 3, output: `${DEFINITIONS}\n${FLAG}` },
      );
      await ran;
      expect(m.holder()).toBeUndefined();
      expect(ended("defender/a.exe")).toMatchObject({ verdict: "red" });
      expect(ended("defender/a.exe")?.note).toContain(sha256(BUILT));
      expect(ended("defender/a.exe")?.note).toContain("Trojan:Win32/Wacatac.B!ml");
      await expect(
        gate("repeat", fakeForgejo(), {
          args: ["defender/a.exe", "--cause", "network", "--evidence", "e", "--fixed", "f"],
        }),
      ).rejects.toThrow(/the maintainer's call/);
      expect(state()).toEqual([{ key: "defender/a.exe", state: "red" }]);
      await gate("call", fakeForgejo(), {
        args: ["defender/a.exe", "known-issue", "Microsoft calls it a false positive"],
      });
      expect(state()).toEqual([{ key: "defender/a.exe", state: "green" }]);
    });

    it("a Defender that couldn't be asked is red for the machine or the network, which only a repeat sets aside, never a call", async () => {
      candidate(ASKING);
      const { ran } = scan(() => ({
        code: 1,
        output: "Defender couldn't be asked: its definitions are over a day old",
      }));
      await expect(ran).rejects.toThrow(/over a day old/);
      expect(ended("defender/a.exe")).toMatchObject({
        verdict: "red",
        note: expect.stringContaining("the machine or the network, not the package"),
        run: expect.stringMatching(/a\.exe\.txt$/),
      });
      await expect(
        gate("call", fakeForgejo(), { args: ["defender/a.exe", "known-issue", "why"] }),
      ).rejects.toThrow(/flagged nothing/);
      await gate("repeat", fakeForgejo(), {
        args: ["defender/a.exe", "--cause", "network", "--evidence", "e", "--fixed", "f"],
      });
      expect(state()).toEqual([{ key: "defender/a.exe", state: "pending" }]);
      const aside = path.join(c.store, title(ASKING), "set-aside");
      expect(fs.readdirSync(aside, { recursive: true }).map(String)).toContainEqual(
        expect.stringMatching(/a\.exe\.txt$/),
      );
      await scan().ran;
      expect(state()).toEqual([{ key: "defender/a.exe", state: "green" }]);
    });

    it("an install that fails because Defender took one of its files is red for that file, any other for the install", async () => {
      candidate(ASKING);
      const failing = (taken: { code: number; output: string }) =>
        gate("defender", fakeForgejo(), {
          args: ["a.exe"],
          machine: {
            "win-x64": fakeMachine({
              shell: "powershell",
              failAt: "install",
              defender: (at) => (at === "" ? taken : { code: 0, output: DEFINITIONS }),
            }).machine,
          },
        });
      await expect(failing({ code: 0, output: DEFINITIONS })).rejects.toThrow(/install exited 1/);
      expect(ended("defender/a.exe")?.note).toMatch(/^install failed: /);
      await gate("repeat", fakeForgejo(), {
        args: ["defender/a.exe", "--cause", "machine", "--evidence", "e", "--fixed", "f"],
      });
      await failing({ code: 3, output: FLAG });
      expect(ended("defender/a.exe")?.note).toContain("Trojan:Win32/Wacatac.B!ml");
    });

    it("can't be set aside while it runs", async () => {
      candidate(ASKING);
      let repeat: Promise<void> | undefined;
      const { m, ran } = scan(() => {
        repeat ??= gate("repeat", fakeForgejo(), {
          args: ["defender/a.exe", "--cause", "machine", "--evidence", "e", "--fixed", "f"],
        });
        // Read below; without this Node calls it unhandled.
        repeat.catch(() => {});
        return { code: 0, output: DEFINITIONS };
      });
      await ran;
      await expect(repeat).rejects.toThrow(/is running/);
      expect(m.holder()).toBeUndefined();
    });

    it("isn't asked of a record opened before the gate knew it", async () => {
      candidate();
      await expect(scan().ran).rejects.toThrow(/doesn't ask for defender/);
      expect(
        standing(openRecord(c)!, PACKAGES, new Set(), []).steps.some((x) => x.step === "asked"),
      ).toBe(false);
    });
  });

  describe("step 8, use it cold", () => {
    const ranStep2 = async (m: ReturnType<typeof fakeMachine>, file = "a.tar.gz") =>
      gate("step2", fakeForgejo(), { args: [file], machine: m.machine });
    const coldFailing = (phase: string) => ({
      passed: false,
      phase,
      command: "/home/gate/.local/bin/arroxy",
      checks: [
        { name: "help", verdict: "passed", argv: [], exit: 0, output: "" },
        {
          name: "typo",
          verdict: "failed",
          why: "it prints 7 lines, over 6",
          argv: [],
          exit: 2,
          output: "",
        },
      ],
    });

    it("on a package that installs no command, runs only the pass without the core, leaves no app running, and ends 8/<file> green", async () => {
      candidate();
      // As the pass reports a package with no command: nothing found, every check skipped.
      const none = {
        passed: true,
        phase: "without-core",
        command: null,
        checks: [
          { name: "help", verdict: "skipped", why: "this package installs no arroxy command" },
        ].map((x) => ({ ...x, argv: [], exit: null, output: "" })),
      };
      const m = fakeMachine({ cold: { "without-core": none } });
      await ranStep2(m, "a.AppImage");
      const before = m.journeys.length;
      await gate("step8", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
      const runs = m.journeys.slice(before);
      expect(runs).toHaveLength(1);
      expect(runs[0]?.slice(2, 6)).toEqual(["--cold", "without-core", "--expect-command", "no"]);
      expect(ended("8/a.AppImage")).toMatchObject({
        verdict: "green",
        note: expect.stringMatching(
          /^no arroxy command, as this package installs none; the window half isn't scripted; /,
        ),
      });
      expect(fs.readdirSync(path.join(c.store, title(HEADER), "step8"))).toEqual([
        "a.AppImage.without-core.json",
      ]);
    });

    it("a failed cold check ends 8/<file> red, naming its phase and name and why, and a failed start names its step", async () => {
      candidate();
      const m = fakeMachine({ cold: { "with-core": coldFailing("with-core") }, report: failing });
      await ranStep2(m);
      await gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine });
      const row = ended("8/a.tar.gz");
      expect(row?.verdict).toBe("red");
      expect(row?.note).toContain("with-core typo (it prints 7 lines, over 6)");
      expect(row?.note).toContain("start of the app ready");
      expect(row?.note).not.toContain("without-core");
    });

    it("stops the core after a failed step 8 as well, and adds a failed stop's error to the first", async () => {
      candidate();
      const m = fakeMachine();
      await ranStep2(m);
      const machine: Machine = {
        ...m.machine,
        attempt: (file, args) =>
          args.includes("with-core") || args.includes("--attach")
            ? { code: 2, output: "boom\n" }
            : m.machine.attempt(file, args),
      };
      const before = m.journeys.length;
      await expect(gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine })).rejects.toThrow(
        /exited 2: boom; and then stopping the core failed: it exited 2/,
      );
      expect(before).toBeGreaterThan(0);
      expect(ended("8/a.tar.gz")?.verdict).toBe("red");
    });

    it("refuses a second run once recorded", async () => {
      candidate();
      const m = fakeMachine();
      await ranStep2(m);
      await gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine });
      await expect(
        gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine }),
      ).rejects.toThrow(/is recorded/);
    });
  });

  it("close refuses, --abandon or not, while step 2 holds a machine, naming the uninstall that releases it", async () => {
    candidate();
    const m = fakeMachine();
    await gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
    await expect(gate("close", fakeForgejo(), { args: ["--abandon"] })).rejects.toThrow(
      /pnpm gate uninstall a\.AppImage/,
    );
    expect(rowsOf().some((r) => r.key === "final")).toBe(false);
    await gate("uninstall", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
    await gate("close", fakeForgejo(), { args: ["--abandon"] });
    expect(openRecord(c)).toBeUndefined();
  });

  it("when the uninstall fails and so does the release, its row is still recorded and the error names both", async () => {
    candidate();
    const m = fakeMachine({ failAt: "release" });
    await gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
    await expect(
      gate("uninstall", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine }),
    ).rejects.toThrow(/permission denied.*VM locked/);
    expect(ended("uninstall/a.AppImage")?.verdict).toBe("red");
  });
});

describe("step 6, the real-site suite", () => {
  // Hand-written, modeled on real-site.sh's sign-in lines, another script's `real-site-vm:` exit line and vitest 5's summary.
  const OUTPUT = [
    "real-site-vm: the VM's exit: UA IEV 203.0.113.9",
    "real-site: youtube: signed in from /cookies/youtube.txt",
    "real-site: x: not signed in: no x.txt in the store",
    " FAIL  packages/blackbox/test/youtube.real-site.ts > YouTube > downloads a members-only video",
    " FAIL  packages/blackbox/test/youtube.real-site.ts > YouTube > downloads a members-only video",
    "\u001b[2m      Tests \u001b[22m 1 failed | 4 passed (5)",
  ].join("\n");
  const cookies = process.env["ARROXY_DEV_COOKIES"];
  beforeEach(() => {
    const store = path.join(root, "cookies");
    fs.mkdirSync(store);
    fs.writeFileSync(path.join(store, "youtube.txt"), "");
    process.env["ARROXY_DEV_COOKIES"] = store;
  });
  afterEach(() => {
    if (cookies === undefined) delete process.env["ARROXY_DEV_COOKIES"];
    else process.env["ARROXY_DEV_COOKIES"] = cookies;
  });
  const ended = (key: string) => rowsOf().find((r) => r.key === key && r.phase === "ended");

  it("runs the checkout's own real-site.sh, or the script the environment names with the checkout first, given as an absolute path", () => {
    const tree = path.resolve("co");
    const own = path.join(tree, "scripts", "real-site.sh");
    expect(realSiteCommand(tree, ["--x"])).toEqual(["sh", own, "--x"]);
    expect(realSiteCommand(tree, [], "")).toEqual(["sh", own]);
    expect(realSiteCommand(tree, ["--x"], path.resolve("s", "vm.sh"))).toEqual([
      "bash",
      path.resolve("s", "vm.sh"),
      tree,
      "--x",
    ]);
    expect(realSiteCommand(tree, [], "vm.sh")).toEqual(["bash", path.resolve("vm.sh"), tree]);
  });

  it("runs the suite at the candidate's commit once per label, recording its failed tests and each site's sign-in", async () => {
    create(c, HEADER);
    const runs: Array<{ commit: string; args: ReadonlyArray<string> }> = [];
    const checkouts = new Set<string>();
    const realSite = (
      commit: string,
      args: ReadonlyArray<string>,
      log: string,
      checkout: string,
    ) => {
      checkouts.add(checkout);
      // The started row is in the record before the suite runs.
      expect(rowsOf().map((r) => `${r.key} ${r.phase}`)).toContain(
        `6/${args.length === 0 ? "signed-in" : "anonymous"} started`,
      );
      runs.push({ commit, args });
      fs.writeFileSync(log, OUTPUT);
      return args.length === 0 ? 1 : 0;
    };
    await gate("step6", fakeForgejo(), { args: ["signed-in"], realSite });
    await gate("step6", fakeForgejo(), { args: ["anonymous"], realSite });
    // One folder per label, kept across runs: the sandbox keeps a work folder per checkout path.
    expect([...checkouts]).toEqual(
      ["signed-in", "anonymous"].map((l) =>
        path.join(c.store, title(HEADER), `real-site-checkout-${l}`),
      ),
    );
    expect(runs).toEqual([
      { commit: COMMIT, args: [] },
      { commit: COMMIT, args: ["--tags-filter", "anonymous"] },
    ]);
    const red = ended("6/signed-in");
    expect(red?.verdict).toBe("red");
    expect(red?.note).toBe(
      "exit 1; tests: 1 failed, 4 passed (5); failed: packages/blackbox/test/youtube.real-site.ts > YouTube > downloads a members-only video; the VM's exit: UA IEV 203.0.113.9; youtube: signed in from /cookies/youtube.txt; x: not signed in: no x.txt in the store",
    );
    expect(fs.readFileSync(red?.run ?? "", "utf8")).toBe(OUTPUT);
    expect(ended("6/anonymous")?.verdict).toBe("green");
    await expect(gate("step6", fakeForgejo(), { args: ["signed-in"], realSite })).rejects.toThrow(
      /once per candidate/,
    );
    expect(runs).toHaveLength(2);
  });

  it("refuses a signed-in run with no dev cookie store named, before any row, and still runs the anonymous one", async () => {
    create(c, HEADER);
    delete process.env["ARROXY_DEV_COOKIES"];
    await expect(gate("step6", fakeForgejo(), { args: ["signed-in"] })).rejects.toThrow(
      /ARROXY_DEV_COOKIES is unset/,
    );
    expect(rowsOf()).toEqual([]);
    const realSite = (_commit: string, _args: ReadonlyArray<string>, log: string) => {
      fs.writeFileSync(log, "");
      return 0;
    };
    await gate("step6", fakeForgejo(), { args: ["anonymous"], realSite });
    expect(ended("6/anonymous")?.verdict).toBe("green");
  });

  it("a step 6 run killed between its started and ended rows has no verdict, so it runs again and ends that row; one that ended runs once", async () => {
    const file = create(c, HEADER);
    appendRow(c, file, {
      key: "6/anonymous",
      phase: "started",
      where: "the Linux dev sandbox",
      run: "-",
      start: "2026-12-05T11:30:53Z",
      end: "-",
      verdict: "-",
      note: "scripts/real-site.sh --tags-filter anonymous at the candidate",
    });
    expect(ended("6/anonymous")).toBeUndefined();
    // The killed run left its log and its lock, which names a process that is gone.
    const folder = path.join(c.store, title(HEADER), "step6");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "anonymous.log"), "the killed run's output");
    fs.writeFileSync(path.join(folder, "anonymous.lock"), String(spawnSync("true").pid));
    const realSite = (_commit: string, _args: ReadonlyArray<string>, log: string) => {
      fs.writeFileSync(log, "");
      return 0;
    };
    await gate("step6", fakeForgejo(), { args: ["anonymous"], realSite });
    expect(fs.readFileSync(path.join(folder, "anonymous.interrupted.log"), "utf8")).toBe(
      "the killed run's output",
    );
    expect(rowsOf().filter((r) => r.key === "6/anonymous")).toMatchObject([
      { phase: "started", start: "2026-12-05T11:30:53Z" },
      { phase: "ended", start: "2026-12-05T11:30:53Z", verdict: "green" },
    ]);
    await expect(gate("step6", fakeForgejo(), { args: ["anonymous"], realSite })).rejects.toThrow(
      /once per candidate/,
    );
  });

  it("refuses a step 6 run of a label while an earlier run of it still runs", async () => {
    create(c, HEADER);
    let again: Promise<void> | undefined;
    const during = (_commit: string, _args: ReadonlyArray<string>, log: string) => {
      fs.writeFileSync(log, "the run's output");
      // The run is blocked in its suite: a second one is started from here.
      again = gate("step6", fakeForgejo(), { args: ["anonymous"], realSite: () => 0 });
      return 0;
    };
    await gate("step6", fakeForgejo(), { args: ["anonymous"], realSite: during });
    await expect(again).rejects.toThrow(/is running/);
    expect(rowsOf().filter((r) => r.key === "6/anonymous")).toHaveLength(2);
  });

  it("a real-site run that couldn't start is red, not left started", async () => {
    create(c, HEADER);
    const realSite = () => {
      throw new Error("sbx: no sandbox arroxy");
    };
    await expect(gate("step6", fakeForgejo(), { args: ["anonymous"], realSite })).rejects.toThrow(
      /no sandbox/,
    );
    expect(ended("6/anonymous")?.verdict).toBe("red");
  });

  it("takes the maintainer's call only on a red run that names failed tests, and a known issue turns the step green", async () => {
    const file = create(c, HEADER);
    await expect(
      gate("call", fakeForgejo(), { args: ["signed-in", "known-issue", "X", "changed"] }),
    ).rejects.toThrow(/hasn't ended red/);
    appendRow(c, file, row("6/anonymous", "started", "-"));
    appendRow(c, file, {
      ...row("6/anonymous", "ended", "red"),
      // A run that never reached vitest, whose error text says "failed: ".
      note: "real-site.sh didn't run: Command failed: git worktree add -q --detach /x c",
    });
    await expect(
      gate("call", fakeForgejo(), { args: ["anonymous", "known-issue", "X", "changed"] }),
    ).rejects.toThrow(/names no failed test/);
    appendRow(c, file, row("6/signed-in", "started", "-"));
    appendRow(c, file, { ...row("6/signed-in", "ended", "red"), note: "exit 1; failed: a > b" });
    const state = () => {
      const record = openRecord(c);
      return record === undefined
        ? undefined
        : standing(record, undefined, new Set(), [])
            .steps.flatMap((x) => x.items)
            .find((i) => i.key === "6/signed-in")?.state;
    };
    expect(state()).toBe("pending");
    await gate("call", fakeForgejo(), {
      args: ["signed-in", "known-issue", "YouTube", "changed", "its", "page"],
    });
    expect(ended("6/signed-in/call")).toMatchObject({
      verdict: "known_issue",
      note: "the maintainer's call: ship it as a known issue; YouTube changed its page",
    });
    expect(state()).toBe("green");
    await expect(
      gate("call", fakeForgejo(), { args: ["signed-in", "fix", "after", "all"] }),
    ).rejects.toThrow(/has a ended row already/);
  });
});

describe("step 3, an update from the commit's parent", () => {
  // Hand-written, modeled on packages.ts's table: the parent's rows carry
  // what its package's update is, the candidate's the install.
  const PARENT_PACKAGES = [
    {
      name: "appimage",
      os: "linux",
      arch: "x64",
      file: "a.AppImage",
      install: { by: "making_executable" },
      update: "from_app",
    },
    {
      name: "tar.gz",
      os: "linux",
      arch: "x64",
      file: "a.tar.gz",
      install: { by: "unpacking" },
      update: "link",
    },
    {
      name: "rpm",
      os: "linux",
      arch: "x64",
      file: "a.rpm",
      install: { by: "rpm" },
      update: { command: "dnf upgrade x" },
    },
    {
      name: "flatpak",
      os: "linux",
      arch: "x64",
      file: "a.flatpak",
      install: { by: "flatpak" },
      update: { command: "flatpak update x.y.Z" },
    },
    {
      name: "dmg",
      os: "mac",
      arch: "arm64",
      file: "a.dmg",
      install: { by: "copying_from_disk_image" },
      update: "from_app",
    },
    // Run under Rosetta on the gate's Mac.
    {
      name: "dmg",
      os: "mac",
      arch: "x64",
      file: "b.dmg",
      install: { by: "copying_from_disk_image" },
      update: "from_app",
    },
  ];
  const CANDIDATE_PACKAGES = PARENT_PACKAGES.map(({ name, os, arch, file, install }) => ({
    name,
    os,
    arch,
    file,
    install,
  }));
  const FROM_APP = { code: "from_app" };
  const LINK = { code: "steps", params: { link: "https://example.test/releases" } };
  const report = (version: string, update?: object, downloaded = false) => ({
    passed: true,
    version,
    ...(update === undefined ? {} : { update: { version: "0.8.0", how: update } }),
    steps: [
      { name: "start", verdict: "passed", ms: 900, detail: {} },
      { name: "ready", verdict: "passed", ms: 400, detail: {} },
      downloaded
        ? { name: "download", verdict: "passed", ms: 9000, detail: { files: [] } }
        : { name: "download", verdict: "skipped", ms: 0, detail: { why: "no link" } },
      { name: "quit", verdict: "passed", ms: 700, detail: {} },
    ],
  });

  /** An open dry run with both builds recorded green and downloaded. */
  const open = (header: Header = HEADER) => {
    const file = create(c, header);
    for (const side of ["candidate", "parent"]) {
      appendRow(c, file, row(`build/${side}`, "ended", "green"));
      const folder = path.join(c.store, title(header), side);
      fs.mkdirSync(folder, { recursive: true });
      const table = side === "parent" ? PARENT_PACKAGES : CANDIDATE_PACKAGES;
      fs.writeFileSync(path.join(folder, "packages.json"), JSON.stringify(table));
      fs.writeFileSync(path.join(folder, "journey.mjs"), `// the ${side}'s journey`);
      if (side === "candidate") {
        for (const feedFile of ["latest.yml", "latest-linux.yml", "latest-mac.yml"])
          fs.writeFileSync(path.join(folder, feedFile), "version: 0.8.0\n");
        fs.writeFileSync(path.join(folder, "Arroxy-flatpak-repo.tar"), "the repo's tar");
      }
      fs.writeFileSync(
        path.join(folder, "SHA256SUMS"),
        sumsText(table.map((p) => ({ name: p.file, sha256: sha256(`${side} ${p.file}`) }))),
      );
      for (const p of table) {
        fs.writeFileSync(path.join(folder, p.file), `${side} ${p.file}`);
        for (const which of ["install", "node", "uninstall", "left"])
          fs.writeFileSync(path.join(folder, `${p.file}.${which}.sh`), `# ${side} ${which}`);
      }
    }
  };

  /**
   * A clean machine in memory, and the feed's open and close.  `answer` is
   * the update answer the parent's journey reports; `ends` the version the
   * candidate's journey finds running; `take` the window's Install, whose app
   * then took `quits` ms to quit and `reopens` ms to run again.
   */
  const run = ({
    answer = FROM_APP as object | undefined,
    ends = "0.8.0",
    take = true,
    quits = 1500,
    reopens = 2000,
    candidateReport = true,
    serverFails = false,
    unsigned = false,
    parentFails = false,
    updateFails = false,
    updateSaid = "",
    downloaded = false,
  }: {
    answer?: object | undefined;
    ends?: string;
    take?: boolean;
    quits?: number;
    reopens?: number;
    candidateReport?: boolean;
    serverFails?: boolean;
    unsigned?: boolean;
    /** The parent's journey fails its ready step, as a Rosetta-starved start does. */
    parentFails?: boolean;
    /** 0.7.4's Flatpak update exits 1. */
    updateFails?: boolean;
    /** What the Flatpak's update command printed as it passed. */
    updateSaid?: string;
    /** The candidate's journey passed its download, as a run given a link does. */
    downloaded?: boolean;
  } = {}) => {
    const files = new Map<string, string>();
    const acts: Array<string> = [];
    /** The words each journey ran with, by whose it was. */
    const words: {
      parent?: ReadonlyArray<string>;
      candidate?: ReadonlyArray<string>;
      warm?: ReadonlyArray<string>;
      /** The binary a feed server on the machine ran on. */
      server?: string;
    } = {};
    const machine: Machine = {
      shell: "bash",
      hold: () => void acts.push("hold"),
      fresh: () => void (acts.push("fresh"), files.clear()),
      release: () => void acts.push("release"),
      // A server on the machine: its start and stop are acts, the words it runs with kept.
      // It writes feed.ready once it listens, as the real one does.
      start: (_file, args) => {
        words.server = args[0] ?? "";
        acts.push(`serve ${args.slice(2).join(" ")}`);
        if (!serverFails) files.set(inWork("feed.ready"), "http://127.0.0.1:8790/feed/");
        return {
          stop: () => void acts.push("stop serving"),
          failed: () => (serverFails ? "exited 1: EADDRINUSE: address already in use" : undefined),
        };
      },
      put: (local) => {
        for (const f of local) files.set(inWork(path.basename(f)), fs.readFileSync(f, "utf8"));
        acts.push(`put ${local.map((f) => path.basename(f)).join(",")}`);
      },
      run: (file, args) => {
        acts.push(`${files.get(file)} ${args.join(" ")}`);
        return "/home/gate/arroxy-gate/app/a\n";
      },
      attempt: (file, args) => {
        if (file.endsWith("update-old.sh")) {
          acts.push(files.get(file) ?? "");
          return updateFails
            ? { code: 1, output: "error: Nothing to update" }
            : { code: 0, output: "" };
        }
        if (file.endsWith("update.sh")) {
          acts.push(`${files.get(file)} `);
          return unsigned
            ? { code: 3, output: "the Flatpak names no origin repository to update from" }
            : { code: 0, output: updateSaid };
        }
        if (args.at(-1) === "--version") {
          acts.push("warm-up");
          words.warm = args;
          return { code: 0, output: "" };
        }
        const at = args.indexOf("--report");
        const who = args[0] === undefined ? "" : (files.get(args[1]!) ?? "");
        let made: object;
        if (args.includes("--take-update")) {
          acts.push(
            args.includes("--update-of")
              ? `take-update --update-of ${args[args.indexOf("--update-of") + 1]} --feed ${args[args.indexOf("--feed") + 1]}`
              : "take-update",
          );
          made = {
            passed: take,
            steps: [
              {
                name: "install",
                verdict: take ? "passed" : "failed",
                ms: 1,
                detail: { message: "Install never took" },
              },
              ...(take
                ? [
                    { name: "exit", verdict: "passed", ms: quits, detail: { exit: "0" } },
                    { name: "relaunch", verdict: "passed", ms: reopens, detail: { held: true } },
                  ]
                : []),
            ],
          };
        } else if (who.includes("candidate")) {
          acts.push("candidate journey");
          // A journey that never ran writes nothing, and exits 1.
          words.candidate = args;
          if (!candidateReport) return { code: 1, output: "" };
          made = report(ends, undefined, downloaded);
        } else {
          acts.push("parent journey");
          words.parent = args;
          made = report("0.7.999", answer);
          if (parentFails)
            made = {
              ...made,
              passed: false,
              steps: [
                {
                  name: "ready",
                  verdict: "failed",
                  ms: 18_000,
                  detail: { code: "not_answering", message: "no proof within 10 seconds" },
                },
              ],
            };
        }
        files.set(args[at + 1]!, JSON.stringify(made));
        return { code: 0, output: "" };
      },
      sha256: (file) => sha256(files.get(file) ?? ""),
      read: (file) => {
        const text = files.get(file);
        if (text === undefined) throw new Error(`no ${file} on the machine`);
        return text;
      },
    };
    const step = (name: string) => (file: string) =>
      commands[name]!(
        c,
        {
          forgejo: fakeForgejo().forgejo,
          isAncestor: () => true,
          github: () => {
            throw new Error("this test reaches no GitHub");
          },
          publishCheck: () => ({ ok: true, said: "" }),
          behind: () => [],
          carriedProblems: () => [],
          macosProblems: () => [],
          queueBusy: () => false,
          queueTip: () => undefined,
          hostedCheck: () => HOSTED_WORKFLOW,
          saved: () => [],
          writeSaved,
          load: () => 0,
          pause: async () => {},
          machine: () => machine,
          realSite: () => 0,
          runner: () => ({ commit: HEADER.runner, clean: true }),
          landed: () => true,
          onNext: () => true,
          changed: () => [],
          tests: async () => {},
        },
        [file],
      );
    return { step3: step("step3"), step3old: step("step3old"), acts, words };
  };
  const ended = (key: string) => rowsOf().find((r) => r.key === key && r.phase === "ended");

  describe("on a real candidate, whose updated app downloads the config's link", () => {
    const REAL: Header = { ...HEADER, dryRun: false };
    const SITE = "https://media.example.com/clip.mp4";
    beforeEach(() => {
      c = { ...c, link: SITE };
    });

    it("step3 refuses when the config names no link, before touching the machine", async () => {
      c = { ...c };
      delete (c as { link?: string }).link;
      open(REAL);
      const t = run();
      await expect(t.step3("a.AppImage")).rejects.toThrow(/config names none/);
      expect(t.acts).toEqual([]);
    });
  });

  it("ends red naming the window's step when its Install never took, and when the app that runs after the update is still the parent", async () => {
    open();
    await run({ take: false }).step3("a.AppImage");
    expect(ended("3/a.AppImage/from-parent")?.note).toMatch(
      /^update failed: install failed: Install never took/,
    );
    await run({ ends: "0.7.999", answer: LINK }).step3("a.tar.gz");
    expect(ended("3/a.tar.gz/from-parent")?.note).toMatch(
      /^candidate journey failed: the app reports 0.7.999, where the candidate is 0.8.0/,
    );
  });

  it("a green update whose app took over 3 minutes to quit, or to run again, says so with the time, and one within them doesn't", async () => {
    open();
    await run({ quits: 212_400, reopens: 180_000 }).step3("a.AppImage");
    const from = ended("3/a.AppImage/from-parent");
    expect(from?.verdict).toBe("green");
    expect(from?.note).toContain("SLOW UPDATE: its exit took 213 s, over 180 s");
    expect(from?.note).not.toContain("relaunch");
  });

  it("an update that was slow and left the parent running is red, saying both", async () => {
    open();
    await run({ quits: 490_000, ends: "0.7.999" }).step3("a.AppImage");
    const row = ended("3/a.AppImage/from-parent");
    expect(row?.verdict).toBe("red");
    expect(row?.note).toContain("the app reports 0.7.999, where the candidate is 0.8.0");
    expect(row?.note).toContain("SLOW UPDATE: its exit took 490 s, over 180 s");
  });

  it.each(["3", "5"])(
    "a step %s that started and hasn't ended holds its machine: another package on it refuses, touching nothing, and runs once it ends",
    async (n) => {
      open();
      const file = openRecord(c)!.file;
      const key = `${n}/a.tar.gz/from-${n === "3" ? "parent" : "0.7.9"}`;
      appendRow(c, file, { ...row(key, "started", "-"), where: "linux-x64" });
      const t = run();
      await expect(t.step3("a.AppImage")).rejects.toThrow(
        `linux-x64 is running step ${n} of a.tar.gz, which releases it`,
      );
      expect(t.acts).toEqual([]);
      appendRow(c, file, { ...row(key, "ended", "red"), where: "linux-x64" });
      await t.step3("a.AppImage");
      expect(ended("3/a.AppImage/from-parent")?.verdict).toBe("green");
    },
  );

  it("never reads the parent's report as the candidate's journey's", async () => {
    open();
    await run({ candidateReport: false }).step3("a.AppImage");
    expect(ended("3/a.AppImage/from-parent")?.note).toMatch(
      /^candidate journey failed: the journey exited 1 and wrote no report/,
    );
  });

  describe("from old Arroxy 0.7.4", () => {
    // Old Arroxy's published package and sums, hand-written bytes in their place.
    const OLD = "old Arroxy's bytes";
    const fixtures = (bytes = OLD) => {
      const folder = path.join(root, "old-arroxy");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "a.AppImage"), bytes);
      fs.writeFileSync(path.join(folder, "a.flatpak"), OLD);
      fs.writeFileSync(
        path.join(folder, "SHA256SUMS"),
        sumsText([
          { name: "a.AppImage", sha256: sha256(OLD) },
          { name: "a.flatpak", sha256: sha256(OLD) },
        ]),
      );
      vi.stubEnv("ARROXY_GATE_OLD_ARROXY", folder);
    };
    afterEach(() => void vi.unstubAllEnvs());

    it("installs 0.7.4's package with the candidate's install, has the candidate's journey take old Arroxy's own Install from a feed on the machine, and ends green once the candidate's journey finds the candidate's version", async () => {
      open();
      fixtures();
      const t = run();
      await t.step3old("a.AppImage");
      expect(t.acts).toEqual([
        "hold",
        "fresh",
        "put a.AppImage,a.AppImage.install.sh,a.AppImage.node.sh,a.AppImage.uninstall.sh,a.AppImage.left.sh,candidate-journey.mjs,a.AppImage.node.sh",
        "# candidate install arroxy-gate/a.AppImage arroxy-gate/app",
        "put a.AppImage,latest-linux.yml,latest-mac.yml,latest.yml",
        "take-update --update-of old --feed .",
        "put a.AppImage.node.sh",
        "candidate journey",
        "release",
      ]);
      expect(ended("3/a.AppImage/from-0.7.4")).toMatchObject({
        verdict: "green",
        note: expect.stringContaining("from 0.7.4 to 0.8.0"),
      });
    });

    it("an update from 0.7.4 that was slow and left 0.7.4 running is red, saying both", async () => {
      open();
      fixtures();
      await run({ quits: 490_000, ends: "0.7.4" }).step3old("a.AppImage");
      const row = ended("3/a.AppImage/from-0.7.4");
      expect(row?.verdict).toBe("red");
      expect(row?.note).toContain("the app reports 0.7.4, where the candidate is 0.8.0");
      expect(row?.note).toContain("SLOW UPDATE: its exit took 490 s, over 180 s");
    });

    it("says of a green update from 0.7.4 when the app took over 3 minutes to run again", async () => {
      open();
      fixtures();
      await run({ reopens: 301_000 }).step3old("a.AppImage");
      expect(ended("3/a.AppImage/from-0.7.4")).toMatchObject({
        verdict: "green",
        note: expect.stringContaining("SLOW UPDATE: its relaunch took 301 s, over 180 s"),
      });
    });

    it.each([
      [
        "its take of the update fails",
        { take: false },
        /^update failed: install failed: Install never took/,
      ],
      [
        "the app that runs afterwards is still 0.7.4",
        { ends: "0.7.4" },
        /^candidate journey failed: the app reports 0\.7\.4, where the candidate is 0\.8\.0/,
      ],
      [
        "the candidate's journey never wrote a report",
        { candidateReport: false },
        /^candidate journey failed: the journey exited 1 and wrote no report/,
      ],
    ])("ends red, releasing the machine, when %s", async (_what, options, note) => {
      open();
      fixtures();
      const t = run(options);
      await t.step3old("a.AppImage");
      expect(ended("3/a.AppImage/from-0.7.4")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(note),
      });
      expect(t.acts.at(-1)).toBe("release");
    });

    it("ends red at the hash, installing nothing, when the copy isn't the package 0.7.4's sums list", async () => {
      open();
      fixtures("changed");
      const t = run();
      await t.step3old("a.AppImage");
      expect(ended("3/a.AppImage/from-0.7.4")?.note).toMatch(/^hash failed: /);
      expect(t.acts.at(-1)).toBe("release");
      expect(t.acts.some((a) => a.startsWith("# candidate install"))).toBe(false);
    });

    it("refuses, with no row, a package old Arroxy never shipped", async () => {
      open();
      fixtures();
      const t = run();
      await expect(t.step3old("a.tar.gz")).rejects.toThrow(/updates only .*not tar\.gz/);
      expect(t.acts).toEqual([]);
      expect(rowsOf().some((r) => r.key.startsWith("3/"))).toBe(false);
    });

    describe("0.7.4's Flatpak on a real candidate", () => {
      // A real candidate's build holds the redirect a release publishes, which a dry run's never does.
      const real = (redirect = true) => {
        c = { ...c, link: "https://media.example.com/clip.mp4" };
        const header = { ...HEADER, dryRun: false };
        open(header);
        fixtures();
        const folder = path.join(c.store, title(header), "candidate");
        if (redirect)
          fs.writeFileSync(path.join(folder, "Arroxy-flatpak-redirect.tar"), "the redirect's tar");
      };

      it("checks the redirect and the candidate's repository against the key 0.7.4 imported, signature checks on, and ends green once the candidate's journey finds the candidate's version", async () => {
        real();
        const t = run({ downloaded: true });
        await t.step3old("a.flatpak");
        expect(
          t.acts.some((a) =>
            a.startsWith("put Arroxy-flatpak-repo.tar,Arroxy-flatpak-redirect.tar,"),
          ),
        ).toBe(true);
        const unpack = t.acts.find((a) => a.includes("tar -xf") && a.includes("redirect")) ?? "";
        expect(unpack).toContain("Arroxy-flatpak-redirect.tar -C arroxy-gate/redirect");
        const check = t.acts.find((a) => a.includes("flatpak remote-modify")) ?? "";
        expect(check).toContain("arroxy-origin.trustedkeys.gpg");
        expect(check).toContain("xa\\.redirect-url");
        expect(check).toContain("'https://updates.arroxy.com/flatpak/repo/'");
        expect(check).toContain(
          "flatpak remote-modify --user --url=http://127.0.0.1:8790/feed/flatpak/repo/ arroxy-origin",
        );
        expect(check).not.toContain("--no-gpg-verify");
        expect(check).toContain("refs/heads/app/io.github.antonio_orionus.Arroxy/x86_64/master");
        expect(ended("3/a.flatpak/from-0.7.4")).toMatchObject({
          verdict: "green",
          note: expect.stringContaining("verifies against the key 0.7.4 imported"),
        });
      });
    });

    it.each([
      [
        "the machine's feed server ends before it listens",
        { serverFails: true },
        /^feed failed: the feed's server exited 1/,
      ],
      [
        "flatpak's update exits 1",
        { updateFails: true },
        /^update failed: update-old\.sh exited 1: error: Nothing to update/,
      ],
    ])(
      "ends the Flatpak's row red, stopping the server and releasing the machine, when %s",
      async (_what, options, note) => {
        open();
        fixtures();
        const t = run(options);
        await t.step3old("a.flatpak");
        expect(ended("3/a.flatpak/from-0.7.4")).toMatchObject({
          verdict: "red",
          note: expect.stringMatching(note),
        });
        expect(t.acts.slice(-2)).toEqual(["stop serving", "release"]);
        expect(t.acts).not.toContain("candidate journey");
      },
    );

    it("updates 0.7.4's Flatpak by flatpak, from the candidate's repository unpacked on the machine and served by 0.7.4's own binary, pointing its origin at it, and ends not_provable once the candidate's journey finds the candidate's version", async () => {
      open();
      fixtures();
      const t = run();
      await t.step3old("a.flatpak");
      expect(t.words.server).toBe("/app/arroxy.bin");
      const serve = t.acts.indexOf("serve --serve-feed . --port 8790");
      expect(
        t.acts.findIndex((a) => a.startsWith("put Arroxy-flatpak-repo.tar,unpack-repo.sh")),
      ).toBeLessThan(serve);
      expect(t.acts.findIndex((a) => a.includes("tar -xf"))).toBeLessThan(serve);
      expect(t.acts).toContain("serve --serve-feed . --port 8790");
      const update = t.acts.find((a) => a.includes("flatpak remote-modify")) ?? "";
      expect(update).toContain(
        "--no-gpg-verify --url=http://127.0.0.1:8790/feed/flatpak/repo/ arroxy-origin",
      );
      expect(update).toContain(
        "flatpak update --user --noninteractive -y io.github.antonio_orionus.Arroxy",
      );
      expect(t.acts.indexOf("serve --serve-feed . --port 8790")).toBeLessThan(
        t.acts.indexOf(update),
      );
      expect(t.acts.indexOf(update)).toBeLessThan(t.acts.indexOf("candidate journey"));
      expect(t.acts).not.toContain("take-update --update-of old --feed .");
      // The old app is not left serving while the candidate starts.
      expect(t.acts.indexOf(update)).toBeLessThan(t.acts.indexOf("stop serving"));
      expect(t.acts.indexOf("stop serving")).toBeLessThan(t.acts.indexOf("candidate journey"));
      expect(t.acts.at(-1)).toBe("release");
      expect(ended("3/a.flatpak/from-0.7.4")).toMatchObject({
        verdict: "not_provable",
        note: expect.stringContaining("from 0.7.4 to 0.8.0: flatpak update took the candidate"),
      });
    });
  });

  it.each([
    [
      "says that its parent was the later build and that the command named the commit",
      PARENT_LATER,
      "0.8.0",
      "green",
    ],
    ["says so too when the row then fails", PARENT_LATER, "0.7.999", "red"],
    ["says nothing of it when the update was the user's own", "Updating", "0.8.0", "green"],
  ])("the Flatpak's note %s", async (_, first, ends, verdict) => {
    open();
    const t = run({
      answer: { code: "steps", params: { command: "flatpak update x.y.Z" } },
      ends,
      updateSaid: `${first} (b, a)\nUpdates complete.`,
    });
    await t.step3("a.flatpak");
    const row = ended("3/a.flatpak/from-parent");
    expect(row).toMatchObject({ verdict });
    if (first === PARENT_LATER) {
      expect(row?.note).toContain(
        `${PARENT_LATER} (b, a), which Flatpak refuses, so the command also named the commit`,
      );
      expect(row?.note).not.toContain("run as its user would");
    } else expect(row?.note).not.toMatch(/which Flatpak refuses|named the commit/);
  });

  it("ends the Flatpak's row not_provable, with the reason, when its bundle names no origin repository, as a keyless dry run's doesn't", async () => {
    open();
    const t = run({
      answer: { code: "steps", params: { command: "flatpak update x.y.Z" } },
      unsigned: true,
    });
    await t.step3("a.flatpak");
    expect(ended("3/a.flatpak/from-parent")).toMatchObject({
      verdict: "not_provable",
      note: expect.stringContaining("not provable on a dry run"),
    });
    expect(t.acts).not.toContain("candidate journey");
    expect(t.acts.at(-1)).toBe("release");
  });

  it("serves beside a Mac bundle the zips its OS's feed names, which the app updates from, as well as the disk image, and ends the row red naming a zip the build lacks", async () => {
    open();
    const candidate = path.join(c.store, title(HEADER), "candidate");
    // Hand-written, modeled on electron-builder's: each arch's zip, the first also as `path`.
    fs.writeFileSync(
      path.join(candidate, "latest-mac.yml"),
      "version: 0.8.0\nfiles:\n  - url: b.zip\n    size: 1\n  - url: a.zip\n    size: 1\npath: b.zip\n",
    );
    for (const zip of ["a.zip", "b.zip"]) fs.writeFileSync(path.join(candidate, zip), zip);
    const t = run();
    await t.step3("a.dmg");
    const feed = t.acts.find((a) => a.startsWith("put latest-linux.yml,"))?.split(",") ?? [];
    expect(feed).toEqual(expect.arrayContaining(["a.dmg", "a.zip", "b.zip"]));
    // A zip the feed names that the build lacks fails the row naming it, not as the app's fetch.
    fs.rmSync(path.join(candidate, "b.zip"));
    await run().step3("b.dmg");
    expect(ended("3/b.dmg/from-parent")).toMatchObject({
      verdict: "red",
      note: expect.stringContaining(
        "latest-mac.yml names b.zip, which the candidate's build lacks",
      ),
    });
  });

  it("runs an x64 Mac package's installed parent once in Node mode before its journey, which Rosetta translates, says so in the row, and gives each of its steps the journey's own limit; a native package has no warm-up and 60 s a step", async () => {
    open();
    const x64 = run({ answer: LINK });
    await x64.step3("b.dmg");
    expect(x64.words.warm).toEqual(["/home/gate/arroxy-gate/app/a", "--version"]);
    expect(x64.acts.indexOf("warm-up")).toBeLessThan(x64.acts.indexOf("parent journey"));
    expect(ended("3/b.dmg/from-parent")?.note).toMatch(/; Mac load 0\.0; Rosetta warm-up \d+ s; /);
    const limitOf = (words: ReadonlyArray<string> = []) => words[words.indexOf("--step-limit") + 1];
    expect(limitOf(x64.words.parent)).toBe("900");
    const arm = run({ answer: LINK });
    await arm.step3("a.dmg");
    expect(arm.acts).not.toContain("warm-up");
    expect(limitOf(arm.words.parent)).toBe("60");
  });

  it("refuses a command that isn't the Flatpak's, with no row, and a package whose step has run", async () => {
    open();
    const t = run();
    await expect(t.step3("a.rpm")).rejects.toThrow(/doesn't follow the command dnf upgrade x/);
    expect(t.acts).toEqual([]);
    await t.step3("a.AppImage");
    await expect(run().step3("a.AppImage")).rejects.toThrow(/runs once per candidate/);
  });
});

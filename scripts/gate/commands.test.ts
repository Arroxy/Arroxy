import { execFileSync, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Status } from "../ci-wait.ts";
import { DRAFT, MUTANTS_DRAFT, sumsText } from "../release-build.ts";
import { PACKAGES as SHIPPED } from "../../packages/shell/package/packages.ts";
import type { Config } from "./config.ts";
import type { Draft, GateForgejo, GateRun } from "./forgejo.ts";
import { type GateGitHub, type GitHubRun, publicInputsProblem } from "./github.ts";
import type { Asset, Release, ReleaseHost } from "../release-host.ts";
import { flatpakUpdateScript } from "./answer.ts";
import { commands, realSiteCommand } from "./gate.ts";
import { inWork, type Machine } from "./machine.ts";
import { dispatchKey, type Header, type Row, standing, title } from "./record.ts";
import { appendRow, create, openRecord } from "./vault.ts";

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
  const hooks: { onDelete: (gone: Draft) => void } = { onDelete: () => {} };
  // The commit's statuses, such as each screens.yml job's verdict (scripts/screens-run.ts).
  const posted: Array<Status> = [];
  const add = (
    workflow: string,
    commit: string,
    jobs: ReadonlyArray<string>,
    trigger = "workflow_dispatch",
  ): number => {
    const number = next++;
    runs.push({
      run: {
        id: number,
        index_in_repo: number,
        status: "running",
        workflow_id: workflow,
        html_url: `https://forgejo.example/run/${number}`,
        prettyref: commit,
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
    dispatch: async (workflow, commit, inputs) => {
      const system = inputs["system"] === "macos" ? "macos" : "docker";
      const number = add(workflow, commit, [`${workflow.replace(".yml", "")} (${system})`]);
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
    /** The tags of the drafts Forgejo holds now. */
    tags: () => drafts.map((d) => d.tag_name),
    removeDraft: (tag: string) => {
      const i = drafts.findIndex((d) => d.tag_name === tag);
      if (i < 0) throw new Error(`no draft ${tag}`);
      drafts.splice(i, 1);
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
      return add(inputs);
    },
    run: async (id) => {
      const r = runs.find((x) => x.run.id === id);
      if (r === undefined) throw new Error(`no run ${id}`);
      return r.run;
    },
    has: async () => true,
    going: async () => runs.map((r) => r.run).filter((r) => r.status !== "completed"),
    releases: host,
  };
  return {
    github,
    hooks,
    add,
    runs: () => runs,
    releases: () => releases,
    end: (id: number, conclusion: string, attempt = 1) => {
      const r = runs.find((x) => x.run.id === id);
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

const gate = (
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
  } = {},
) => {
  const command = commands[name];
  if (command === undefined) throw new Error(`no command ${name}`);
  return command(
    c,
    {
      forgejo: fake.forgejo,
      github: () => {
        if (github === undefined) throw new Error("this test reaches no GitHub");
        return github.github;
      },
      publishCheck,
      queueBusy: () => queueBusy,
      isAncestor: ancestor,
      releases: () => [],
      load,
      pause,
      machine: (name) => {
        const m = machine !== undefined && "hold" in machine ? machine : machine?.[name];
        if (m === undefined) throw new Error(`no machine ${name} in this test`);
        return m as Machine;
      },
      realSite,
    },
    args,
  );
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
  fake.end(
    fake.add("check.yml", COMMIT, ["check (docker)", "check (windows)", "check (macos)"]),
    "success",
  );
  const screens = fake.add("screens.yml", COMMIT, [
    "plan",
    "screens (docker)",
    "screens (windows-hunt)",
  ]);
  fake.screensVerdicts(screens, "success");
  fake.end(screens, "success");
  const going = fake.add("check.yml", COMMIT, ["check (macos)"]);
  return { fake, going };
};

describe("the gate's commands", () => {
  it("starts a CI run once, though anyone's dispatch of check.yml is going at the commit, and run again follows the run its own dispatch row names, not another dispatch of the workflow there", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    fake.add("check.yml", COMMIT, ["check (macos)"]);
    await gate("step1", fake);
    fake.add("check.yml", COMMIT, ["check (macos)"]);
    await gate("step1", fake);
    expect(fake.dispatched).toEqual([
      { workflow: "check.yml", commit: COMMIT, number: 2, inputs: { system: "macos" } },
      { workflow: "screens.yml", commit: COMMIT, number: 3, inputs: { system: "both" } },
    ]);
    expect(rowsOf().filter((r) => r.key.startsWith("dispatch/"))).toMatchObject([
      { key: "dispatch/check-macos", run: "2" },
      { key: "dispatch/screens-both", run: "3" },
    ]);
    expect(String(log.mock.calls.at(-1)?.[0])).toMatch(/\brun 3\b/);
  });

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
    // A timer's run that found nothing to run tested nothing, so it passes nothing.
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

  it("refuses to close while a counted run is still going, and closes green once it ended green", async () => {
    const { fake, going } = allButRuns();
    await expect(gate("close", fake)).rejects.toThrow(/runs going/);
    expect(rowsOf().some((r) => r.phase === "final")).toBe(false);
    fake.end(going, "success");
    await gate("close", fake);
    expect(openRecord(c)).toBeUndefined();
    expect(fs.readFileSync(path.join(c.records, `${title(HEADER)}.md`), "utf8")).toMatch(
      /^\| final \| final \|.*\| green \|/m,
    );
  });

  it("closes red with --abandon while a counted run is still going", async () => {
    const { fake } = allButRuns();
    await gate("close", fake, { args: ["--abandon"] });
    expect(openRecord(c)).toBeUndefined();
    expect(fs.readFileSync(path.join(c.records, `${title(HEADER)}.md`), "utf8")).toMatch(
      /^\| final \| final \|.*\| red \|/m,
    );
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

    it("takes the report from the run's draft when no record keeps it, and drops the draft", async () => {
      create(c, HEADER);
      const fake = fakeForgejo();
      const run = greenRun(fake);
      fake.draft(`${MUTANTS_DRAFT}${run}`, { "mutants.json": REPORT });
      await gate("step7", fake, { args: cite(run) });
      expect(rowsOf().find((r) => r.key === "7/mutants")).toMatchObject({
        run: String(run),
        where: folder(),
        note: expect.stringMatching(
          new RegExp(`^cited: run ${run} at ${EARLIER}; 2 Killed, 1 Survived;`),
        ),
      });
      expect(fs.readFileSync(path.join(folder(), "mutants.json"), "utf8")).toBe(REPORT);
      expect(fake.tags()).toEqual([]);
    });

    it("records nothing when no record and no draft has the report", async () => {
      create(c, HEADER);
      const fake = fakeForgejo();
      const run = greenRun(fake);
      await expect(gate("step7", fake, { args: cite(run) })).rejects.toThrow(/draft/);
      expect(rowsOf()).toEqual([]);
    });

    it("refuses a run the commit has no run of", async () => {
      create(c, HEADER);
      const fake = fakeForgejo();
      await expect(gate("step7", fake, { args: cite(99) })).rejects.toThrow(/run 99/);
      expect(rowsOf()).toEqual([]);
    });

    it("refuses a run of another workflow", async () => {
      create(c, HEADER);
      const fake = fakeForgejo();
      const run = greenRun(fake, "check.yml");
      fake.draft(`${MUTANTS_DRAFT}${run}`, { "mutants.json": REPORT });
      await expect(gate("step7", fake, { args: cite(run) })).rejects.toThrow(/mutants\.yml/);
      expect(rowsOf()).toEqual([]);
    });

    it("refuses a run that isn't green", async () => {
      create(c, HEADER);
      const fake = fakeForgejo();
      const run = greenRun(fake, "mutants.yml", "failure");
      fake.draft(`${MUTANTS_DRAFT}${run}`, { "mutants.json": REPORT });
      await expect(gate("step7", fake, { args: cite(run) })).rejects.toThrow(/failure/);
      expect(rowsOf()).toEqual([]);
    });

    it("refuses a commit that isn't an ancestor of the candidate", async () => {
      create(c, HEADER);
      const fake = fakeForgejo();
      const run = greenRun(fake);
      fake.draft(`${MUTANTS_DRAFT}${run}`, { "mutants.json": REPORT });
      const asked: Array<[string, string]> = [];
      await expect(
        gate("step7", fake, {
          args: cite(run),
          ancestor: (commit, of) => (asked.push([commit, of]), false),
        }),
      ).rejects.toThrow(/ancestor/);
      expect(asked).toEqual([[EARLIER, COMMIT]]);
      expect(rowsOf()).toEqual([]);
    });

    it("refuses once 7/mutants is recorded", async () => {
      const file = create(c, HEADER);
      appendRow(c, file, row("7/mutants", "ended", "read"));
      const fake = fakeForgejo();
      const run = greenRun(fake);
      fake.draft(`${MUTANTS_DRAFT}${run}`, { "mutants.json": REPORT });
      await expect(gate("step7", fake, { args: cite(run) })).rejects.toThrow(/recorded/);
      expect(rowsOf().filter((r) => r.key === "7/mutants")).toHaveLength(1);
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

  it("records each build green from its draft, and deletes the draft only once its row is in the record; with no flag, both builds build the Mac", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("build", fake);
    expect(fake.dispatched.map((d) => d.inputs["without_mac"])).toEqual([undefined, undefined]);
    for (const { number } of fake.dispatched) {
      fake.end(number, "success");
      fake.draft(`${DRAFT}${number}`, buildFiles());
    }
    const seen: Array<[string, ReadonlyArray<string>]> = [];
    fake.hooks.onDelete = (d) =>
      seen.push([
        d.tag_name,
        rowsOf()
          .filter((r) => r.key.startsWith("build/"))
          .map((r) => r.key),
      ]);
    await gate("build", fake);
    expect(seen).toEqual([
      [`${DRAFT}1`, ["build/candidate"]],
      [`${DRAFT}2`, ["build/candidate", "build/parent"]],
    ]);
    expect(
      rowsOf()
        .filter((r) => r.key.startsWith("build/"))
        .map((r) => r.verdict),
    ).toEqual(["green", "green"]);
    expect(rowsOf().some((r) => r.key === "build/mac")).toBe(false);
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

  it("records a build from the folder already downloaded when a crash before its row left no draft", async () => {
    create(c, HEADER);
    const fake = fakeForgejo();
    await gate("build", fake);
    for (const { number } of fake.dispatched) {
      fake.end(number, "success");
      fake.draft(`${DRAFT}${number}`, buildFiles());
    }
    const hook = path.join(c.vault.gitDir, "hooks", "commit-msg");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\ngrep -q build/candidate "$1" && exit 1\nexit 0\n', {
      mode: 0o755,
    });
    await expect(gate("build", fake)).rejects.toThrow(/Command failed.*commit/s);
    fs.rmSync(hook);
    fake.removeDraft(`${DRAFT}1`);
    await gate("build", fake);
    expect(rowsOf().find((r) => r.key === "build/candidate")).toMatchObject({
      where: path.join(c.store, title(HEADER), "candidate"),
      verdict: "green",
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

  it("starts the parent's release build past the one an earlier candidate's record dispatched at that commit", async () => {
    const earlier = create(c, { ...HEADER, commit: PARENT, parent: "q".repeat(40) });
    const fake = fakeForgejo();
    const its = fake.add("release.yml", PARENT, ["build (docker)"]);
    appendRow(c, earlier, {
      ...row("dispatch/release-candidate", "ended", "dispatched"),
      where: PARENT,
      run: String(its),
    });
    appendRow(c, earlier, row("final", "final", "red"));
    create(c, { ...HEADER, number: 2 });
    await gate("build", fake);
    expect(fake.dispatched.map((d) => d.commit)).toEqual([COMMIT, PARENT]);
  });
});

describe("a release's candidate, built on GitHub", () => {
  const RELEASE: Header = {
    ...HEADER,
    dryRun: false,
    cut: { commit: CUT, tree: "t".repeat(40) },
  };
  // Each machine serves the feed itself, on its own loopback.
  const LAN = "http://127.0.0.1:8790";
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

  it("build starts GitHub's release.yml on main for the commit and its parent, never Forgejo's, the candidate naming the shipping feed", async () => {
    const { fake, gh } = await built();
    expect(fake.dispatched).toEqual([]);
    expect(JSON.stringify(gh.runs().map((r) => r.inputs))).not.toContain(COMMIT);
    expect(gh.runs().map((r) => r.inputs)).toEqual([
      { commit: CUT, version: "0.8.0", feed: "", test_feed: `${LAN}/test-feed/` },
      { commit: PARENT, version: "0.7.999", feed: `${LAN}/feed/`, test_feed: "" },
    ]);
  });

  it("records both builds green, leaves on draft v<version> only the files a release publishes, and deletes the parent's draft, each only once its row is in the record", async () => {
    const { fake, gh } = await built();
    const seen: Array<[string, ReadonlyArray<string>]> = [];
    const keys = () => buildRows().map((r) => r.key);
    gh.hooks.onRemove = (name) => seen.push([`remove ${name}`, keys()]);
    gh.hooks.onDrop = (tag) => seen.push([`drop ${tag}`, keys()]);
    await gate("build", fake, { github: gh });
    expect(buildRows().map((r) => [r.key, r.verdict])).toEqual([
      ["build/candidate", "green"],
      ["build/parent", "green"],
    ]);
    expect(seen.map(([what, rows]) => [what.split(" ")[0], rows])).toEqual([
      ["remove", ["build/candidate"]],
      ["remove", ["build/candidate"]],
      ["drop", ["build/candidate", "build/parent"]],
    ]);
    expect(gh.releases().map((r) => [r.tag, [...r.files.keys()].sort()])).toEqual([
      ["v0.8.0", ["SHA256SUMS", "a.deb"]],
    ]);
  });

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

  it("a build whose files fail their sums is recorded red, and the release's draft is deleted whole, not left looking publishable", async () => {
    const { fake, gh } = await built();
    const draft = gh.releases().find((r) => r.tag === "v0.8.0");
    const deb = draft?.files.get("a.deb");
    if (draft === undefined || deb === undefined) throw new Error("the draft should hold a.deb");
    draft.files.set("a.deb", { ...deb, text: "changed" });
    await gate("build", fake, { github: gh });
    expect(rowsOf().find((r) => r.key === "build/candidate")).toMatchObject({
      verdict: "red",
      note: expect.stringMatching(/a\.deb/),
    });
    expect(gh.releases().map((r) => r.tag)).toEqual([]);
  });

  it("a release's build whose draft lacks a Mac package its table lists is recorded red", async () => {
    const { fake, gh } = await built();
    const draft = gh.releases().find((r) => r.tag === "v0.8.0");
    const listed = draft?.files.get("packages.json");
    const gateSums = draft?.files.get("SHA256SUMS-gate");
    if (draft === undefined || listed === undefined || gateSums === undefined)
      throw new Error("the draft should hold its table and gate sums");
    const table = JSON.stringify([...JSON.parse(TABLE), ...MAC]);
    draft.files.set("packages.json", { ...listed, text: table });
    draft.files.set("SHA256SUMS-gate", {
      ...gateSums,
      text: sumsText([{ name: "packages.json", sha256: sha256(table) }]),
    });
    await gate("build", fake, { github: gh });
    expect(rowsOf().find((r) => r.key === "build/candidate")).toMatchObject({
      verdict: "red",
      note: expect.stringContaining(MAC[0]?.file ?? "a Mac package"),
    });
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

  it("build refuses to start GitHub's release build while a dispatch of it that no record names is going", async () => {
    create(c, RELEASE);
    const gh = fakeGitHub();
    const orphan = gh.add({ commit: COMMIT });
    await expect(gate("build", fakeForgejo(), { github: gh })).rejects.toThrow(
      new RegExp(`\\brun ${orphan}\\b.*GitHub`),
    );
    expect(gh.runs()).toHaveLength(1);
    gh.end(orphan, "cancelled");
    await gate("build", fakeForgejo(), { github: gh });
    expect(gh.runs()).toHaveLength(3);
  });

  it("close checks draft v<version> against the commit and the candidate's folder before its final row, stays open while it fails, and published checks it again", async () => {
    const { fake, going } = allButRuns(RELEASE);
    fake.end(going, "success");
    const asked: Array<ReadonlyArray<string>> = [];
    const failing = (...a: Array<string>) => {
      asked.push(a);
      return { ok: false, said: "x.exe isn't a file the gate tested: delete it" };
    };
    await expect(gate("close", fake, { publishCheck: failing })).rejects.toThrow(/x\.exe/);
    expect(openRecord(c)).toBeDefined();
    await gate("close", fake, { publishCheck: () => ({ ok: true, said: "publish it" }) });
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

  it("close --abandon ends the candidate red when its draft isn't what the gate tested, and deletes that draft whole", async () => {
    const { fake, going } = allButRuns(RELEASE);
    fake.end(going, "success");
    const gh = fakeGitHub();
    gh.draft("v0.8.0", buildFiles());
    await gate("close", fake, {
      args: ["--abandon"],
      github: gh,
      publishCheck: () => ({ ok: false, said: "a.deb isn't the file the gate tested" }),
    });
    const text = fs.readFileSync(path.join(c.records, `${title(RELEASE)}.md`), "utf8");
    expect(text).toMatch(/^\| publish\/draft \|.*\| red \|/m);
    expect(text).toMatch(/^\| final \| final \|.*\| red \|/m);
    expect(gh.releases()).toEqual([]);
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

  it.each(["green", "red"] as const)(
    "a close that stopped after recording the draft's check %s finishes %s on it, without running it again",
    async (verdict) => {
      const { fake, going } = allButRuns(RELEASE);
      fake.end(going, "success");
      const file = openRecord(c)?.file ?? "";
      appendRow(c, file, { ...row("publish/draft", "ended", verdict), where: "v0.8.0" });
      await gate("close", fake, { github: fakeGitHub() });
      expect(fs.readFileSync(path.join(c.records, `${title(RELEASE)}.md`), "utf8")).toMatch(
        new RegExp(`^\\| final \\| final \\|.*\\| ${verdict} \\|`, "m"),
      );
    },
  );

  it("published checks the newest release that passed the gate, never a dry run's, and says what the check said", async () => {
    const closed = (h: Header, verdict: "green" | "red") =>
      appendRow(c, create(c, h), row("final", "final", verdict));
    closed({ ...RELEASE, version: "0.7.9", commit: "a".repeat(40) }, "green");
    closed({ ...RELEASE, number: 1, opened: "2026-11-17T21:00:00Z" }, "green");
    closed({ ...RELEASE, version: "0.8.1", number: 1, opened: "2026-11-17T22:00:00Z" }, "red");
    closed({ ...HEADER, version: "0.9.0", opened: "2026-11-17T23:00:00Z" }, "green");
    const asked: Array<ReadonlyArray<string>> = [];
    await gate("published", fakeForgejo(), {
      publishCheck: (...a) => {
        asked.push(a);
        return { ok: true, said: "v0.8.0 is published, immutable and attested" };
      },
    });
    expect(asked).toEqual([["v0.8.0", CUT, path.join(c.store, title(RELEASE), "candidate")]]);
    expect(String(log.mock.calls.at(-1)?.[0])).toBe("v0.8.0 is published, immutable and attested");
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
          left: [{ code: "queue" }, { code: "browser_sites" }],
        },
      },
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

  /** What the fake app prints, which a failed journey's note shows. */
  const SAID = "Error: Cannot find module 'arroxy-gate/journey.mjs'";

  /** A clean machine in memory: who holds it, its files, and what it was asked to do. */
  const fakeMachine = ({
    heldBy,
    failAt,
    report = passing,
    shell = "bash",
    cold = {},
  }: {
    heldBy?: string;
    failAt?: Failure | undefined;
    report?: object;
    cold?: { [phase: string]: object };
    shell?: Machine["shell"];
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

  it("step2 refuses a real candidate's record when the config names no link for its journey to download, before touching the machine", async () => {
    candidate({ ...HEADER, dryRun: false });
    const m = fakeMachine();
    await expect(
      gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine }),
    ).rejects.toThrow(/release's.*config names none \("link"\)/);
    expect(m.acts).toEqual([]);
    expect(rowsOf().map((r) => r.key)).toEqual(["build/candidate"]);
  });

  describe("on a real candidate, whose packages carry the published tools list", () => {
    const LINK = "https://media.example.com/clip.mp4";
    // Hand-written, shaped as journey.ts's report of a run given a link that downloaded.
    const downloaded = {
      ...passing,
      steps: passing.steps.map((s) =>
        s.name === "download"
          ? { name: "download", verdict: "passed", ms: 9000, detail: { files: [] } }
          : s,
      ),
    };
    beforeEach(() => {
      c = { ...c, link: LINK };
    });

    it("step2's journey downloads the config's link with a step limit that lets the tools set up, and the row says the download passed", async () => {
      candidate({ ...HEADER, dryRun: false });
      const m = fakeMachine({ report: downloaded });
      await gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
      const argv = m.journeys[0] ?? [];
      expect(argv[argv.indexOf("--link") + 1]).toBe(LINK);
      expect(argv[argv.indexOf("--step-limit") + 1]).toBe("900");
      expect(ended("2/a.AppImage")).toMatchObject({
        verdict: "green",
        note: "start, ready, download, quit passed; the logged-in desktop session",
      });
    });

    it("step2 ends red when the download was skipped or failed, never passing a real candidate on a dry run's skipped download", async () => {
      candidate({ ...HEADER, dryRun: false });
      await gate("step2", fakeForgejo(), {
        args: ["a.AppImage"],
        machine: fakeMachine({ report: passing }).machine,
      });
      expect(ended("2/a.AppImage")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(/^journey failed at download \(skipped\)/),
      });
      const failedDownload = {
        passed: true,
        steps: downloaded.steps.map((s) =>
          s.name === "download"
            ? { name: "download", verdict: "failed", ms: 1, detail: { code: "task_failed" } }
            : s,
        ),
      };
      await gate("step2", fakeForgejo(), {
        args: ["a.exe"],
        machine: {
          "win-x64": fakeMachine({ report: failedDownload, shell: "powershell" }).machine,
        },
      });
      expect(ended("2/a.exe")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(/download \(failed task_failed\)/),
      });
    });

    it("step2 ends red when a real candidate's report has no download step at all", async () => {
      candidate({ ...HEADER, dryRun: false });
      const noDownload = { ...passing, steps: passing.steps.filter((s) => s.name !== "download") };
      await gate("step2", fakeForgejo(), {
        args: ["a.AppImage"],
        machine: fakeMachine({ report: noDownload }).machine,
      });
      expect(ended("2/a.AppImage")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(/download \(failed missing\)/),
      });
    });

    it("step4's journey also downloads the link, and its row is red when the download didn't pass", async () => {
      candidate({ ...HEADER, dryRun: false });
      const passedOld = {
        ...passingOld,
        steps: passingOld.steps.map((s) =>
          s.name === "download" ? { name: "download", verdict: "passed", ms: 1, detail: {} } : s,
        ),
      };
      const m = fakeMachine({ report: passedOld });
      await gate("step4", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
      const argv = m.journeys[0] ?? [];
      expect(argv[argv.indexOf("--link") + 1]).toBe(LINK);
      expect(ended("4/a.AppImage")?.verdict).toBe("green");
      const skipped = fakeMachine({ report: passingOld });
      await gate("step4", fakeForgejo(), { args: ["a.tar.gz"], machine: skipped.machine });
      expect(ended("4/a.tar.gz")?.verdict).toBe("red");
    });
  });

  it("step2 refuses a machine anyone else holds before any row, naming the holder, and leaves it as it was", async () => {
    candidate();
    const m = fakeMachine({ heldBy: "someone-else" });
    await expect(
      gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine }),
    ).rejects.toThrow(/someone-else/);
    expect(m.acts).toEqual([]);
    expect(m.holder()).toBe("someone-else");
    expect(rowsOf().map((r) => r.key)).toEqual(["build/candidate"]);
  });

  it("a machine that can't be made fresh is released, with no row, so nothing wedges it", async () => {
    candidate();
    const m = fakeMachine({ failAt: "fresh" });
    await expect(
      gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine }),
    ).rejects.toThrow(/no snapshot/);
    expect(m.acts).toEqual(["hold", "fresh", "release"]);
    expect(m.holder()).toBeUndefined();
    expect(rowsOf().map((r) => r.key)).toEqual(["build/candidate"]);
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

  it("a passing journey ends 2/<file> green on its machine, its download recorded as skipped for want of a tools list, and the machine stays held for step 8", async () => {
    candidate();
    const m = fakeMachine();
    await gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
    expect(rowsOf().find((r) => r.key === "2/a.AppImage")).toMatchObject({
      phase: "started",
      where: "linux-x64",
    });
    const row = ended("2/a.AppImage");
    expect(row).toMatchObject({ where: "linux-x64", verdict: "green" });
    expect(row?.note).toBe(
      "start, ready, quit passed; download skipped: a dry run's packages carry no tools; the logged-in desktop session",
    );
    expect(JSON.parse(fs.readFileSync(row?.run ?? "", "utf8"))).toEqual(passing);
    expect(m.journeys[0]).not.toContain("--link");
    expect(m.acts).toEqual(["hold", "fresh", "put", "a.AppImage.install.sh", "a.AppImage.node.sh"]);
    expect(m.holder()).toBeDefined();
  });

  it("a journey whose report failed ends 2/<file> red, naming the step that failed, with no word of a download skipped for want of a link", async () => {
    candidate();
    const m = fakeMachine({ report: failing });
    await gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
    expect(ended("2/a.AppImage")).toMatchObject({
      verdict: "red",
      note: expect.stringMatching(/^journey failed at ready\b/),
    });
    expect(ended("2/a.AppImage")?.note).not.toContain("download skipped");
  });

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

  describe("step 4, a copy of old Arroxy's folder", () => {
    const FIXTURES = fileURLToPath(new URL("../../packages/core/test/old-arroxy", import.meta.url));
    const run = (m: ReturnType<typeof fakeMachine>, file = "a.AppImage") =>
      gate("step4", fakeForgejo(), { args: [file], machine: m.machine });

    it("step4 refuses a real candidate's record when the config names no link, before touching the machine", async () => {
      candidate({ ...HEADER, dryRun: false });
      const m = fakeMachine({ report: passingOld });
      await expect(run(m)).rejects.toThrow(/config names none/);
      expect(m.acts).toEqual([]);
    });

    it("step4 refuses a machine step 2 holds, naming the package, and runs once step 2's uninstall is recorded, but not twice", async () => {
      candidate();
      const m = fakeMachine({ report: passingOld });
      await gate("step2", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
      const acts = m.acts.length;
      await expect(run(m, "a.tar.gz")).rejects.toThrow(
        /a\.AppImage.*pnpm gate uninstall a\.AppImage/,
      );
      expect(m.acts.length).toBe(acts);
      expect(rowsOf().some((r) => r.key === "4/a.tar.gz")).toBe(false);
      await gate("uninstall", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
      await run(m, "a.tar.gz");
      expect(ended("4/a.tar.gz")?.verdict).toBe("green");
      await expect(run(m, "a.tar.gz")).rejects.toThrow(/4\/a\.tar\.gz is recorded/);
    });

    it("a step 4 that started and hasn't ended holds its machine: step 2 and another step 4 on it refuse, touching nothing, and run once it ends", async () => {
      const file = candidate();
      appendRow(c, file, { ...row("4/a.AppImage", "started", "-"), where: "linux-x64" });
      const m = fakeMachine({ report: passingOld });
      await expect(
        gate("step2", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine }),
      ).rejects.toThrow(/linux-x64 is running step 4 of a\.AppImage/);
      await expect(run(m, "a.tar.gz")).rejects.toThrow(
        /linux-x64 is running step 4 of a\.AppImage/,
      );
      expect(m.acts).toEqual([]);
      appendRow(c, file, { ...row("4/a.AppImage", "ended", "green"), where: "linux-x64" });
      await run(m, "a.tar.gz");
      expect(ended("4/a.tar.gz")?.verdict).toBe("green");
    });

    it.each([
      ["a.AppImage", "settings-0.7.4-changed.json", "linux-x64"],
      ["a.exe", "settings-0.7.4-windows.json", "win-x64"],
    ])(
      "the journey of %s runs with the fixture %s on %s, copied beside it, and old Arroxy's folder is the journey's to stage",
      async (file, fixture, machine) => {
        candidate();
        const m = fakeMachine({
          report: passingOld,
          shell: file === "a.exe" ? "powershell" : "bash",
        });
        await gate("step4", fakeForgejo(), { args: [file], machine: { [machine]: m.machine } });
        const argv = m.journeys[0] ?? [];
        expect(argv[argv.indexOf("--old-arroxy") + 1]).toBe(inWork(fixture));
        expect(argv).toEqual(
          expect.arrayContaining([
            "--step-limit",
            "60",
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

    it("a passing run ends 4/<file> green saying what came over, what was left and that the folder is unchanged, keeps the report in the store and releases the machine after it", async () => {
      candidate();
      const m = fakeMachine({ report: passingOld });
      await run(m);
      expect(
        rowsOf()
          .filter((r) => r.key === "4/a.AppImage")
          .map((r) => r.phase),
      ).toEqual(["started", "ended"]);
      const done = ended("4/a.AppImage");
      expect(done).toMatchObject({ where: "linux-x64", verdict: "green" });
      expect(done?.note).toBe(
        "start, ready, import, quit, old_folder passed; download skipped: a dry run's packages carry no tools; came: 21 settings, 6 profiles, the sign-in source; left: queue, browser_sites; old Arroxy's folder unchanged; the logged-in desktop session",
      );
      expect(done?.run).toBe(path.join(c.store, title(HEADER), "step4", "a.AppImage.report.json"));
      expect(JSON.parse(fs.readFileSync(done?.run ?? "", "utf8"))).toEqual(passingOld);
      expect(m.acts).toEqual([
        "hold",
        "fresh",
        "put",
        "a.AppImage.install.sh",
        "a.AppImage.node.sh",
        "release",
      ]);
      expect(m.holder()).toBeUndefined();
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

    it.each([
      ["a.tar.gz", "yes"],
      ["a.exe", "yes"],
    ])(
      "runs the pass without the core, the app start left running, and the pass with it on the app step 2 installed, on %s expecting a command: %s, which step 2's run and the start wait for, and ends 8/<file> green",
      async (file, expects) => {
        candidate();
        const m = fakeMachine({ shell: file === "a.exe" ? "powershell" : "bash" });
        await ranStep2(m, file);
        const before = m.journeys.length;
        const waits = expects === "yes" ? ["--expect-command", "yes"] : [];
        const step2 = m.journeys[before - 1] ?? [];
        expect(step2.slice(step2.indexOf("--app-log") + 2)).toEqual(waits);
        await gate("step8", fakeForgejo(), { args: [file], machine: m.machine });
        const [a, b, d] = m.journeys.slice(before);
        const app = `/home/gate/${inWork("app")}/arroxy`;
        expect(a?.slice(0, 5)).toEqual([
          app,
          inWork("journey.mjs"),
          "--cold",
          "without-core",
          "--expect-command",
        ]);
        expect(a?.[5]).toBe(expects);
        expect(b).toEqual([
          app,
          inWork("journey.mjs"),
          "--leave-running",
          "--step-limit",
          "60",
          "--app-log",
          inWork("cold-app.log"),
          ...waits,
          "--report",
          inWork("cold-start.json"),
        ]);
        expect(d?.slice(2, 6)).toEqual(["--cold", "with-core", "--expect-command", expects]);
        expect(d).not.toContain("--link");
        expect(ended(`8/${file}`)).toMatchObject({
          verdict: "green",
          note: expect.stringMatching(
            /^every other check passed; with-core everyday skipped: no link; the window half isn't scripted; /,
          ),
        });
        expect(m.holder()).toBeDefined();
        expect(m.journeys).toHaveLength(before + 3);
        const saved = path.join(c.store, title(HEADER), "step8");
        expect(fs.readdirSync(saved).sort()).toEqual(
          ["without-core", "start", "with-core"].map((x) => `${file}.${x}.json`).sort(),
        );
      },
    );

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

    const stoppingRun = (args: ReadonlyArray<string>) => [
      ...args.slice(0, 2),
      "--attach",
      "--step-limit",
      "60",
      "--report",
      inWork("cold-stop.json"),
    ];

    it("stops the core through an attached journey when the with-core pass left it running, and not when its stop check passed", async () => {
      candidate();
      const m = fakeMachine({ cold: { "with-core": coldFailing("with-core") } });
      await ranStep2(m);
      const before = m.journeys.length;
      await gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine });
      const last = m.journeys.at(-1) ?? [];
      expect(m.journeys).toHaveLength(before + 4);
      expect(last).toEqual(stoppingRun(last));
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

    it("stops the core a cold pass may have started, even when the start never ran", async () => {
      candidate();
      const m = fakeMachine();
      await ranStep2(m);
      const seen: Array<ReadonlyArray<string>> = [];
      const machine: Machine = {
        ...m.machine,
        attempt: (file, args) => {
          seen.push(args);
          return args.includes("without-core")
            ? { code: 2, output: "boom\n" }
            : m.machine.attempt(file, args);
        },
      };
      await expect(gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine })).rejects.toThrow(
        /exited 2/,
      );
      // From the app, the cold pass's help and typo open it.
      expect(seen).toHaveLength(2);
      expect(seen[1]).toContain("--attach");
    });

    it("refuses while step 2 hasn't ended, touching nothing", async () => {
      const file = candidate();
      const m = fakeMachine();
      await expect(
        gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine }),
      ).rejects.toThrow(/step 2 of a\.tar\.gz hasn't ended/);
      appendRow(c, file, { ...row("2/a.tar.gz", "started", "-"), where: "linux-x64" });
      await expect(
        gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine }),
      ).rejects.toThrow(/hasn't ended/);
      expect(m.acts).toEqual([]);
    });

    it("refuses after the uninstall released the machine", async () => {
      candidate();
      const m = fakeMachine();
      await ranStep2(m);
      await gate("uninstall", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine });
      await expect(
        gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine: m.machine }),
      ).rejects.toThrow(/no longer held/);
      expect(rowsOf().some((r) => r.key === "8/a.tar.gz")).toBe(false);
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

    it("a pass that never ran ends the row red naming its stage, and leaves the machine held", async () => {
      candidate();
      const m = fakeMachine();
      await ranStep2(m);
      const machine: Machine = {
        ...m.machine,
        attempt: (file, args) =>
          args.includes("with-core")
            ? { code: 2, output: "boom\n" }
            : m.machine.attempt(file, args),
      };
      await expect(gate("step8", fakeForgejo(), { args: ["a.tar.gz"], machine })).rejects.toThrow(
        /exited 2/,
      );
      expect(ended("8/a.tar.gz")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(/^cold pass with the core failed: it exited 2: boom/),
      });
      expect(m.holder()).toBeDefined();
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

  it.each([
    ["works", undefined, "green", /^left: \/home\/gate\/\.local\/share\/arroxy;/],
    [
      "fails",
      "uninstall" as const,
      "red",
      /^uninstall failed: .*permission denied; left: \/home\/gate\/\.local\/share\/arroxy;/,
    ],
  ])(
    "uninstall after step 2 crashed mid-run (started, never ended) records what it did and what is left when the uninstall %s, and releases the machine",
    async (_, failAt, verdict, note) => {
      const file = candidate();
      appendRow(c, file, { ...row("2/a.AppImage", "started", "-"), where: "linux-x64" });
      const m = fakeMachine({ failAt });
      m.machine.put(
        ["a.AppImage.uninstall.sh", "a.AppImage.left.sh"].map((n) =>
          path.join(c.store, title(HEADER), "candidate", n),
        ),
      );
      const run = gate("uninstall", fakeForgejo(), { args: ["a.AppImage"], machine: m.machine });
      if (failAt === undefined) await run;
      else await expect(run).rejects.toThrow(/permission denied/);
      expect(ended("uninstall/a.AppImage")).toMatchObject({
        verdict,
        note: expect.stringMatching(note),
      });
      expect(m.acts.at(-1)).toBe("release");
      expect(m.holder()).toBeUndefined();
    },
  );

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

  it.each([
    ["names a folder that doesn't exist", () => path.join(root, "no-such-cookie-store")],
    [
      "holds no youtube.txt",
      () => {
        const store = path.join(root, "cookies-without-youtube");
        fs.mkdirSync(store);
        fs.writeFileSync(path.join(store, "tiktok.txt"), "");
        return store;
      },
    ],
  ])(
    "refuses a signed-in run when the dev cookie store %s, before any row",
    async (_what, store) => {
      create(c, HEADER);
      process.env["ARROXY_DEV_COOKIES"] = store();
      await expect(gate("step6", fakeForgejo(), { args: ["signed-in"] })).rejects.toThrow(
        /dev cookie store holds no youtube\.txt/,
      );
      expect(rowsOf()).toEqual([]);
    },
  );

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
        : standing(record, undefined, new Set())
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
   * candidate's journey finds running; `take` the window's Install.
   */
  const run = ({
    answer = FROM_APP as object | undefined,
    ends = "0.8.0",
    take = true,
    candidateReport = true,
    serverFails = false,
    unsigned = false,
    parentFails = false,
    updateFails = false,
    downloaded = false,
  }: {
    answer?: object | undefined;
    ends?: string;
    take?: boolean;
    candidateReport?: boolean;
    serverFails?: boolean;
    unsigned?: boolean;
    /** The parent's journey fails its ready step, as a Rosetta-starved start does. */
    parentFails?: boolean;
    /** 0.7.4's Flatpak update exits 1. */
    updateFails?: boolean;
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
            : { code: 0, output: "" };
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
          queueBusy: () => false,
          releases: () => [],
          load: () => 0,
          pause: async () => {},
          machine: () => machine,
          realSite: () => 0,
        },
        [file],
      );
    return { step3: step("step3"), step3old: step("step3old"), acts, words };
  };
  const ended = (key: string) => rowsOf().find((r) => r.key === key && r.phase === "ended");

  it("takes an update from the app through the window's Install when the parent's journey reports from_app, and ends green only once the candidate's journey finds the candidate's version", async () => {
    open();
    const t = run();
    await t.step3("a.AppImage");
    expect(t.acts).toEqual([
      "hold",
      "fresh",
      "put a.AppImage,journey.mjs,a.AppImage.install.sh,a.AppImage.node.sh,a.AppImage.uninstall.sh,a.AppImage.left.sh,candidate-journey.mjs",
      "# parent install arroxy-gate/a.AppImage arroxy-gate/app",
      // The machine serves the candidate's feed files and package on its own loopback, and stops serving before it is released.
      "put latest-linux.yml,latest-mac.yml,latest.yml,a.AppImage",
      "serve --serve-feed . --port 8790",
      "parent journey",
      "put a.AppImage.install.sh,a.AppImage.node.sh,a.AppImage.uninstall.sh,a.AppImage.left.sh",
      "take-update",
      "candidate journey",
      "stop serving",
      "release",
    ]);
    expect(
      rowsOf()
        .filter((r) => r.key === "3/a.AppImage/from-parent")
        .map((r) => r.phase),
    ).toEqual(["started", "ended"]);
    expect(ended("3/a.AppImage/from-parent")).toMatchObject({
      verdict: "green",
      note: expect.stringContaining(
        "from 0.7.999 to 0.8.0: the answer was from_app, and the window's Install took it",
      ),
    });
  });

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

    it("step3 gives the candidate's journey after the update the link and a step limit for the tools, not the parent's, and ends green once its download passed", async () => {
      open(REAL);
      const t = run({ downloaded: true });
      await t.step3("a.AppImage");
      const after = t.words.candidate ?? [];
      expect(after[after.indexOf("--link") + 1]).toBe(SITE);
      expect(after[after.indexOf("--step-limit") + 1]).toBe("900");
      expect(t.words.parent).not.toContain("--link");
      expect(ended("3/a.AppImage/from-parent")).toMatchObject({
        verdict: "green",
        note: expect.stringContaining("the updated app's download passed"),
      });
    });

    it("step3 ends red when the updated app's download was skipped, which only a dry run's packages may do", async () => {
      open(REAL);
      await run({ downloaded: false }).step3("a.AppImage");
      expect(ended("3/a.AppImage/from-parent")).toMatchObject({
        verdict: "red",
        note: expect.stringMatching(/the candidate's journey failed at download \(skipped\)/),
      });
    });
  });

  it("follows a link answer by putting the candidate's package where the parent's was, with the candidate's install", async () => {
    open();
    const t = run({ answer: LINK });
    await t.step3("a.tar.gz");
    expect(t.acts).toContain("# candidate install arroxy-gate/a.tar.gz arroxy-gate/app");
    expect(t.acts).not.toContain("take-update");
    expect(ended("3/a.tar.gz/from-parent")?.verdict).toBe("green");
  });

  it("ends red at the answer, following nothing, when the parent's journey reports another update answer than its table expects", async () => {
    open();
    const t = run({ answer: LINK });
    await t.step3("a.AppImage");
    expect(ended("3/a.AppImage/from-parent")).toMatchObject({
      verdict: "red",
      note: expect.stringMatching(
        /^answer failed: the update answer is a link, where the package says from_app/,
      ),
    });
    expect(t.acts).not.toContain("take-update");
    expect(t.acts.slice(-2)).toEqual(["stop serving", "release"]);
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

  it("a step 3 that started and hasn't ended holds its machine: another package on it refuses, touching nothing, and runs once it ends", async () => {
    open();
    const file = openRecord(c)!.file;
    appendRow(c, file, { ...row("3/a.tar.gz/from-parent", "started", "-"), where: "linux-x64" });
    const t = run();
    await expect(t.step3("a.AppImage")).rejects.toThrow(
      /linux-x64 is running step 3 of a\.tar\.gz, which releases it/,
    );
    expect(t.acts).toEqual([]);
    appendRow(c, file, { ...row("3/a.tar.gz/from-parent", "ended", "red"), where: "linux-x64" });
    await t.step3("a.AppImage");
    expect(ended("3/a.AppImage/from-parent")?.verdict).toBe("green");
  });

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

    it("step3old on a real candidate has the updated app download the config's link, and is red when it didn't", async () => {
      c = { ...c, link: "https://media.example.com/clip.mp4" };
      open({ ...HEADER, dryRun: false });
      fixtures();
      const t = run({ downloaded: true });
      await t.step3old("a.AppImage");
      const after = t.words.candidate ?? [];
      expect(after[after.indexOf("--link") + 1]).toBe("https://media.example.com/clip.mp4");
      expect(ended("3/a.AppImage/from-0.7.4")).toMatchObject({
        verdict: "green",
        note: expect.stringContaining("the updated app's download passed"),
      });
    });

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

      it("ends red, stopping its server and releasing the machine, when the check fails", async () => {
        real();
        const t = run({ updateFails: true, downloaded: true });
        await t.step3old("a.flatpak");
        expect(ended("3/a.flatpak/from-0.7.4")).toMatchObject({
          verdict: "red",
          note: expect.stringMatching(/^update failed: update-old\.sh exited 1/),
        });
        expect(t.acts.slice(-2)).toEqual(["stop serving", "release"]);
        expect(t.acts).not.toContain("candidate journey");
      });

      it("ends red before serving anything, releasing the machine, when the build holds no redirect", async () => {
        real(false);
        const t = run({ downloaded: true });
        await t.step3old("a.flatpak");
        expect(ended("3/a.flatpak/from-0.7.4")).toMatchObject({
          verdict: "red",
          note: expect.stringMatching(
            /^feed failed: the candidate's build has no Arroxy-flatpak-redirect\.tar/,
          ),
        });
        expect(
          t.acts.some((a) => a.startsWith("serve") || a.includes("Arroxy-flatpak-repo.tar")),
        ).toBe(false);
        expect(t.acts.at(-1)).toBe("release");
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

  it("updates the Flatpak by the command its parent shows, run as its user would, from the repo the candidate's build made unpacked on the machine", async () => {
    open();
    const t = run({ answer: { code: "steps", params: { command: "flatpak update x.y.Z" } } });
    await t.step3("a.flatpak");
    expect(t.acts).toContain(
      "put latest-linux.yml,latest-mac.yml,latest.yml,Arroxy-flatpak-repo.tar,unpack-repo.sh",
    );
    expect(t.acts).toContain(
      "#!/bin/bash\nset -eu\nmkdir -p arroxy-gate/flatpak\ntar -xf arroxy-gate/Arroxy-flatpak-repo.tar -C arroxy-gate/flatpak\n ",
    );
    expect(t.acts).toContain(`${flatpakUpdateScript("flatpak update x.y.Z")} `);
    expect(ended("3/a.flatpak/from-parent")).toMatchObject({
      verdict: "green",
      note: expect.stringContaining("flatpak update x.y.Z, run as its user would"),
    });
  });

  it("ends the row red at once, naming what the machine's feed server said, when it ends before it listens, and starts the parent's journey only after it listens", async () => {
    open();
    const bad = run({ serverFails: true });
    await bad.step3("a.AppImage");
    expect(ended("3/a.AppImage/from-parent")?.note).toMatch(
      /^feed failed: the feed's server exited 1: EADDRINUSE: address already in use/,
    );
    expect(bad.acts).not.toContain("parent journey");
    expect(bad.acts.slice(-2)).toEqual(["stop serving", "release"]);
    const good = run();
    await good.step3("a.tar.gz");
    expect(good.acts.indexOf("serve --serve-feed . --port 8790")).toBeLessThan(
      good.acts.indexOf("parent journey"),
    );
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

  it("ends a real candidate's Flatpak row red when its bundle names no origin, since a signed build always does", async () => {
    c = { ...c, link: "https://media.example.com/clip.mp4" };
    open({ ...HEADER, dryRun: false });
    const t = run({
      answer: { code: "steps", params: { command: "flatpak update x.y.Z" } },
      unsigned: true,
    });
    await t.step3("a.flatpak");
    expect(ended("3/a.flatpak/from-parent")).toMatchObject({
      verdict: "red",
      note: expect.stringMatching(/^update failed: .*no origin/),
    });
  });

  it("follows the link a keyless dry run's Mac bundle offers, where its package says from_app, and ends not_provable once the candidate's journey finds the candidate's version", async () => {
    open();
    const t = run({ answer: LINK });
    await t.step3("a.dmg");
    expect(ended("3/a.dmg/from-parent")).toMatchObject({
      verdict: "not_provable",
      note: expect.stringMatching(
        /^from 0\.7\.999 to 0\.8\.0: the answer was a link, since a keyless dry run's Mac build is unsigned/,
      ),
    });
    expect(t.acts).not.toContain("take-update");
    expect(t.acts).toContain("# candidate install arroxy-gate/a.dmg arroxy-gate/app");
    expect(t.acts).toContain("candidate journey");
    expect(t.acts.at(-1)).toBe("release");
  });

  it("runs an x64 Mac package's installed parent once in Node mode before its journey, which Rosetta translates, and says so in the row; a native package has no warm-up", async () => {
    open();
    const x64 = run({ answer: LINK });
    await x64.step3("b.dmg");
    expect(x64.words.warm).toEqual(["/home/gate/arroxy-gate/app/a", "--version"]);
    expect(x64.acts.indexOf("warm-up")).toBeLessThan(x64.acts.indexOf("parent journey"));
    expect(ended("3/b.dmg/from-parent")?.note).toMatch(/; Mac load 0\.0; Rosetta warm-up \d+ s; /);
    const arm = run({ answer: LINK });
    await arm.step3("a.dmg");
    expect(arm.acts).not.toContain("warm-up");
  });

  it("keeps the x64 Mac row's load and warm-up in its note when the parent's journey fails, once, before the session", async () => {
    open();
    await run({ parentFails: true }).step3("b.dmg");
    const note = ended("3/b.dmg/from-parent")?.note ?? "";
    expect(note).toMatch(
      /^parent journey failed: the parent's .*; Mac load 0\.0; Rosetta warm-up \d+ s; an SSH session$/,
    );
    expect(note.match(/an SSH session/g)).toHaveLength(1);
  });

  it("ends a Mac bundle's row red when the parent's answer is neither from_app nor a link", async () => {
    open();
    await run({ answer: { code: "steps", params: { command: "brew upgrade x" } } }).step3("a.dmg");
    expect(ended("3/a.dmg/from-parent")).toMatchObject({
      verdict: "red",
      note: expect.stringMatching(/^answer failed: the update answer is/),
    });
  });

  it("ends a real candidate's Mac row red when the parent offers a link, since a signed build offers from_app", async () => {
    c = { ...c, link: "https://media.example.com/clip.mp4" };
    open({ ...HEADER, dryRun: false });
    await run({ answer: LINK }).step3("a.dmg");
    expect(ended("3/a.dmg/from-parent")).toMatchObject({
      verdict: "red",
      note: expect.stringMatching(
        /^answer failed: the update answer is a link, where the package says from_app/,
      ),
    });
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

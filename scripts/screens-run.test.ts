import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import {
  blameOf,
  failingFiles,
  LINUX,
  NIGHT_HOUR,
  planRows,
  redText,
  verdictContext,
  verdicts,
  jobOfVerdict,
  WINDOWS,
} from "./screens-run.ts";

describe("the full screens run on next", () => {
  it("runs Linux at a firing when the commit has no verdict yet, Windows too at the night's, and a dispatch whatever the commit holds", () => {
    const none = new Set<string>();
    expect(planRows({ event: "schedule", hour: 14, done: none })).toEqual([LINUX]);
    expect(planRows({ event: "schedule", hour: NIGHT_HOUR, done: none })).toEqual([LINUX, WINDOWS]);
    // next didn't move since: nothing, not even the night's Windows run of a commit it already ran.
    expect(planRows({ event: "schedule", hour: 14, done: new Set([LINUX.job]) })).toEqual([]);
    expect(
      planRows({ event: "schedule", hour: NIGHT_HOUR, done: new Set([LINUX.job, WINDOWS.job]) }),
    ).toEqual([]);
    expect(planRows({ event: "schedule", hour: NIGHT_HOUR, done: new Set([LINUX.job]) })).toEqual([
      WINDOWS,
    ]);
    const done = new Set([LINUX.job, WINDOWS.job]);
    expect(planRows({ event: "workflow_dispatch", hour: 14, asked: "windows", done })).toEqual([
      WINDOWS,
    ]);
    expect(planRows({ event: "workflow_dispatch", hour: 14, asked: "both", done })).toEqual([
      LINUX,
      WINDOWS,
    ]);
    expect(jobOfVerdict(verdictContext(LINUX.job))).toBe(LINUX.job);
    expect(jobOfVerdict("failures / screens linux")).toBeUndefined();
  });

  it("blames a red on the landings from the last green run to the first red one, the oldest first, not those after the first red", () => {
    const history = [
      { sha: "f", subject: "feat: f" },
      { sha: "e", subject: "fix: e", state: "failure" },
      { sha: "d", subject: "fix: d" },
      { sha: "c", subject: "fix: c", state: "failure" },
      { sha: "b", subject: "fix: b" },
      { sha: "a", subject: "fix: a", state: "success" },
      { sha: "z", subject: "fix: z", state: "failure" },
    ];
    expect(blameOf(history)).toEqual({
      green: "a",
      firstRed: "c",
      suspects: [history[4], history[3]],
      since: 3,
    });
    // The first red after green is its own streak's first, and the only suspect.
    expect(blameOf([history[0]!, history[5]!])).toEqual({
      green: "a",
      firstRed: "f",
      suspects: [history[0]],
      since: 0,
    });
    // A run still going, or one that gave no verdict, says nothing; with no green
    // read, every landing read up to the first red is a suspect.
    const unknown = [
      { sha: "f", subject: "f" },
      { sha: "e", subject: "e", state: "pending" },
      { sha: "d", subject: "d", state: "error" },
    ];
    expect(blameOf(unknown)).toEqual({ firstRed: "f", suspects: unknown.toReversed(), since: 0 });
  });

  it("names the suspects the oldest first within a status's length, leaving the rest to the git log it names", () => {
    // 80 suspects, the oldest first, then the first red.
    const suspects = Array.from({ length: 80 }, (_, i) => ({
      sha: `${String(i).padStart(2, "0")}${"f".repeat(38)}`,
      subject: `fix(core): landing number ${i} with a title of some length`,
    }));
    const failed = Array.from(
      { length: 30 },
      (_, i) => `packages/renderer/test/screens/f${i}.test.ts`,
    );
    const text = redText(failed, {
      green: "a".repeat(40),
      firstRed: suspects.at(-1)!.sha,
      suspects,
      since: 4,
    });
    const lines = text.split("\n");
    expect(lines[0]).toMatch(
      /^failed: packages\/renderer\/test\/screens\/f0\.test\.ts, .*f11\.test\.ts and 18 more$/,
    );
    expect(lines.slice(1, 4)).toEqual([
      "red since 79ffffffff, 4 landings after it not blamed",
      "landings from the last green run, aaaaaaaaaa, to the first red, the oldest first:",
      "  00ffffffff fix(core): landing number 0 with a title of some length",
    ]);
    expect(text.length).toBeLessThanOrEqual(3000);
    expect(lines.at(-1)).toMatch(
      /^ {2}and \d+ more: git log --first-parent --oneline aaaaaaaaaa\.\.79ffffffff$/,
    );
    // A blame that couldn't be read names no one, not this run's own commit.
    expect(redText(["a.test.ts"], undefined)).toBe(
      "failed: a.test.ts\nred: the landings to blame couldn't be read: read the run's log",
    );
    expect(redText([], { firstRed: "b", suspects: [{ sha: "b", subject: "x" }], since: 0 })).toBe(
      "failed: no failing test in its log: read the run\nred since b\nlandings: no green run in the 1 read back to the first red, the oldest first:\n  b x",
    );
  });

  it("reads the failing test files from vitest's log, each once", () => {
    // Hand-written, modeled on vitest 5.0.5's default reporter, whose Failed Tests
    // section heads each failure ` FAIL  |<project>| <file> > <test>` on a terminal,
    // coloured, and ` FAIL  <project>  <file> > <test>` in a CI job's log.
    const log = [
      " ✓ |screens| packages/renderer/test/screens/fonts.test.ts (5 tests) 4211ms",
      " ❯ |screens| packages/renderer/test/screens/done.test.ts (14 tests | 1 failed) 61022ms",
      " FAIL  |screens| packages/renderer/test/screens/done.test.ts > Clear… in Done, confirmed",
      " FAIL  |screens| packages/renderer/test/screens/done.test.ts > another",
      "\u001b[31m FAIL \u001b[39m |screens| packages/renderer/test/screens/queue.test.ts > a selection's bar",
      " FAIL  in process  scripts/land.test.ts > lands",
    ].join("\n");
    expect(failingFiles(log)).toEqual([
      "packages/renderer/test/screens/done.test.ts",
      "packages/renderer/test/screens/queue.test.ts",
      "scripts/land.test.ts",
    ]);
  });
});

describe("the blame's reading of earlier full runs", () => {
  it("finds the job's verdicts on next's commits from the workflow's runs, as Forgejo 15 lists none for event=schedule, back to the first green, skipping newer runs and other branches", async () => {
    // A hand-written stand-in for Forgejo 15.0.11, modeled on its answers of 2026-12-02 read with curl:
    // `?event=schedule` lists nothing though the runs say schedule; `?workflow_id=` lists them.
    const runs = [
      { index_in_repo: 30, commit_sha: "newer", prettyref: "next" },
      { index_in_repo: 29, commit_sha: "self", prettyref: "next" },
      { index_in_repo: 28, commit_sha: "red", prettyref: "next" },
      { index_in_repo: 27, commit_sha: "gate", prettyref: "gate-sha" },
      { index_in_repo: 26, commit_sha: "green", prettyref: "next" },
      { index_in_repo: 25, commit_sha: "older", prettyref: "next" },
    ].map((r) => ({ ...r, workflow_id: "screens.yml", trigger_event: "schedule" }));
    const state: Record<string, string> = {
      newer: "success",
      red: "failure",
      gate: "failure",
      green: "success",
      older: "failure",
    };
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "", "http://x");
      if (url.pathname.endsWith("/actions/runs")) {
        const listed =
          url.searchParams.get("workflow_id") === "screens.yml" &&
          url.searchParams.get("event") === null &&
          url.searchParams.get("page") === "1";
        return void res.writeHead(200).end(JSON.stringify({ workflow_runs: listed ? runs : [] }));
      }
      const sha = /commits\/([^/]+)\/status/.exec(url.pathname)?.[1] ?? "";
      const st = state[sha];
      res.writeHead(200).end(
        JSON.stringify({
          statuses:
            st === undefined
              ? []
              : [
                  {
                    context: verdictContext(LINUX.job),
                    status: st,
                    target_url: "",
                    description: "",
                  },
                ],
        }),
      );
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const saved = { ...process.env };
    try {
      const address = server.address();
      Object.assign(process.env, {
        GITHUB_SERVER_URL: `http://127.0.0.1:${typeof address === "object" ? address?.port : 0}`,
        GITHUB_REPOSITORY: "o/r",
        GITHUB_TOKEN: "t",
        GITHUB_SHA: "self",
        GITHUB_RUN_NUMBER: "29",
      });
      expect([...(await verdicts(LINUX.job))]).toEqual([
        ["red", "failure"],
        ["green", "success"],
      ]);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
      await new Promise((ok) => server.close(ok));
    }
  });
});

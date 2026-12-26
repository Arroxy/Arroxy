import { describe, expect, it } from "vitest";
import { gateGitHub, publicInputsProblem, repoOf } from "./github.ts";

// Hand-written, modeled on GitHub's REST docs for "Create a workflow
// dispatch event" (200 with `workflow_run_id` when `return_run_details` is
// set; 204 and no body without it) and "List workflow runs for a workflow",
// 100 a page at most.
const fakeGitHub = () => {
  const calls: Array<{ method: string; url: string; body: unknown; auth: string | null }> = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    calls.push({ method, url, body, auth: new Headers(init?.headers).get("Authorization") });
    const api = "https://api.github.com/repos/o/r/actions";
    if (method === "POST" && url === `${api}/workflows/release.yml/dispatches`)
      return (body as { return_run_details?: boolean }).return_run_details === true
        ? Response.json({ workflow_run_id: 4242, run_url: "-", html_url: "-" })
        : new Response(null, { status: 204 });
    if (url.startsWith(`${api}/workflows/release.yml/runs?`)) {
      const asked = new URL(url).searchParams;
      const size = Math.min(100, Number(asked.get("per_page") ?? 30));
      const from = (Number(asked.get("page") ?? 1) - 1) * size;
      const runs = ["queued", ...Array.from({ length: 100 }, () => "completed"), "in_progress"];
      return Response.json({
        total_count: runs.length,
        workflow_runs: runs
          .map((status, i) => ({
            id: runs.length - i,
            run_number: runs.length - i,
            status,
            conclusion: status === "completed" ? "success" : null,
            run_attempt: 1,
            html_url: "-",
            created_at: "-",
          }))
          .slice(from, from + size),
      });
    }
    return Response.json({ message: "Not Found" }, { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
};

describe("the gate on GitHub", () => {
  it("dispatches release.yml on main with the commit among its inputs and answers the run GitHub started", async () => {
    const fake = fakeGitHub();
    const inputs = { commit: "c".repeat(40), version: "1.0.0", feed: "" };
    expect(await gateGitHub("o/r", "t0ken", fake.fetch).dispatch(inputs)).toBe(4242);
    expect(fake.calls).toEqual([
      {
        method: "POST",
        url: "https://api.github.com/repos/o/r/actions/workflows/release.yml/dispatches",
        body: { ref: "main", inputs, return_run_details: true },
        auth: "Bearer t0ken",
      },
    ]);
  });

  it("counts as going every dispatched run of release.yml that isn't completed", async () => {
    const fake = fakeGitHub();
    const going = await gateGitHub("o/r", "t", fake.fetch).going();
    expect(going.map((r) => r.status)).toEqual(["queued", "in_progress"]);
    expect(new URL(fake.calls[0]?.url ?? "").searchParams.get("event")).toBe("workflow_dispatch");
  });

  // Hand-written, modeled on GitHub's own answers for a run of release.yml
  // whose macOS job it cancelled after 15 minutes without a runner.
  const NO_RUNNER =
    "The job was not acquired by Runner of type hosted even after multiple attempts";
  // Its words as a trial run got them, with release.yml's name for the group.
  const SPARE =
    "Canceling since a higher priority waiting request for spare-mac-50-macos-15 exists";
  const ran = { conclusion: "success", runner_id: 7, steps: [{}] };
  const waited = { conclusion: "cancelled", runner_id: 0, steps: [] };
  it.each([
    [
      "gave one job no runner while the rest passed",
      {},
      NO_RUNNER,
      { jobs: ["mac (macos-15)"], whole: false },
    ],
    [
      "gave one Mac no runner while another built every package",
      { sums: "success" },
      NO_RUNNER,
      { jobs: ["mac (macos-15)"], whole: true },
    ],
    [
      "stopped waiting for a Mac as another built every package",
      { sums: "success" },
      SPARE,
      { jobs: ["mac (macos-15)"], whole: true },
    ],
    [
      "stopped a Mac that came late as another built every package",
      { sums: "success", mac: { runner_id: 9, steps: [{}] } },
      SPARE,
      { jobs: ["mac (macos-15)"], whole: true },
    ],
    [
      "waited for a Mac to the end, as the job that stops the wait broke",
      { sums: "success", arrived: "failure" },
      NO_RUNNER,
      { jobs: ["mac (macos-15)", "arrived"], whole: true },
    ],
    ["stopped waiting for a Mac while a build failed", { linux: "failure" }, SPARE],
    ["gave one job no runner while another failed", { linux: "failure" }, NO_RUNNER],
    ["gave one job no runner while another was cancelled", { linux: "cancelled" }, NO_RUNNER],
    ["had cancelled by someone before a runner came", {}, "The run was canceled by @o."],
    ["cancelled on its runner", { mac: { runner_id: 9 } }, NO_RUNNER],
    ["cancelled after a step", { mac: { steps: [{}] } }, NO_RUNNER],
    ["stopped at a job's time limit", { mac: { conclusion: "timed_out" } }, NO_RUNNER],
  ])(
    "names the jobs that got no runner only when nothing else kept the run from passing: a run GitHub %s",
    async (
      _,
      {
        linux = "success",
        mac = {},
        sums = "skipped",
        arrived = "success",
      }: Record<string, string | object>,
      said,
      answer?: object,
    ) => {
      const jobs = [
        { id: 1, name: "draft", ...ran },
        { id: 2, name: "build (linux)", ...ran, conclusion: linux },
        { id: 3, name: "mac (macos-15)", ...waited, ...(mac as object) },
        { id: 4, name: "sums", conclusion: sums, runner_id: null, steps: [] },
        { id: 5, name: "arrived", ...ran, conclusion: arrived },
      ];
      const get = (async (url: string) => {
        const { pathname } = new URL(url);
        if (pathname === "/repos/o/r/actions/runs/50/jobs")
          return Response.json({ total_count: jobs.length, jobs });
        const job = /^\/repos\/o\/r\/check-runs\/(\d)\/annotations$/.exec(pathname)?.[1];
        if (job !== undefined)
          return Response.json([
            {
              annotation_level: "failure",
              message: job === "3" ? said : "The run was canceled by @o.",
            },
            { annotation_level: "notice", message: "Due to capacity constraints, …" },
          ]);
        return Response.json({ message: "Not Found" }, { status: 404 });
      }) as typeof fetch;
      expect(await gateGitHub("o/r", "t", get).gotNoRunner(50)).toEqual(answer);
    },
  );

  // Hand-written, modeled on GitHub's answers for runs of check.yml: a run
  // started on `main` tests whichever commit its title names.
  it("takes a full suite's run by the commit it tested, not by the one it was started on", async () => {
    const [cut, other, head] = ["c", "d", "e"].map((x) => x.repeat(40)) as [string, string, string];
    const trees: Readonly<Record<string, string>> = { [cut]: "T", [other]: "U", [head]: "V" };
    const at = (id: number, head_sha: string, display_title: string) => ({
      id,
      head_sha,
      display_title,
      head_commit: { tree_id: trees[head_sha] },
    });
    const get = (async (url: string) => {
      const { pathname } = new URL(url);
      const sha = /\/git\/commits\/(.*)$/.exec(pathname)?.[1];
      if (sha !== undefined) return Response.json({ tree: { sha: trees[sha] } });
      if (pathname === "/repos/o/r/actions/workflows/check.yml/runs")
        return Response.json({
          workflow_runs: [
            at(1, cut, `check: ${cut}`),
            at(2, cut, `check: ${other}`),
            at(3, head, `check: ${cut}`),
            at(4, cut, `check: ${cut}, with planted failures`),
            // Listed again, as when a new run moves it onto the next page.
            at(3, head, `check: ${cut}`),
          ],
        });
      return Response.json({ message: "Not Found" }, { status: 404 });
    }) as typeof fetch;
    const found = await gateGitHub("o/r", "t", get).checks("T");
    expect(found.map((r) => [r.id, r.tested, r.headTree])).toEqual([
      [1, cut, "T"],
      [3, cut, "V"],
    ]);
  });

  it("refuses to judge a run by part of its jobs", async () => {
    const get = (async () =>
      Response.json({
        total_count: 2,
        jobs: [{ id: 3, name: "build", ...waited }],
      })) as typeof fetch;
    await expect(gateGitHub("o/r", "t", get).gotNoRunner(50)).rejects.toThrow(/1 of run 50's 2/);
  });

  it.each([
    ["a commit GitHub has", 200, true],
    ["a commit it lacks, answered 404", 404, false],
    ["a full sha it lacks, answered 422", 422, false],
  ])("says whether it has %s", async (_, status, has) => {
    const get = (async () =>
      status === 200
        ? Response.json({ sha: "x" })
        : new Response("no", { status })) as typeof fetch;
    expect(await gateGitHub("o/r", "t", get).has("a".repeat(40))).toBe(has);
  });

  it.each([
    ["http://192.168.1.10:8790/feed/"],
    ["http://10.1.2.3/x"],
    ["http://172.20.0.5:80/"],
    ["http://100.64.1.1/"],
    ["http://nas.local/feed/"],
    ["https://git.example.internal/x"],
    ["http://buildbox:8790/"],
    ["http://user@192.168.1.2/"],
    ["http://[fd00::1]:8790/"],
    ["http://[fe90::1]/"],
    ["http://[::ffff:192.168.1.1]/"],
    ["http://nas.local./feed/"],
    ["http://192.168.1.1./feed/"],
    ["http://u:p@ss@10.0.0.1/"],
    ["http://192.168.1.1\\feed"],
    ["http://3232235777/"],
    ['"http://10.0.0.1"'],
  ])("refuses an input naming %s, which a public run page would show", (value) => {
    expect(publicInputsProblem({ commit: "c", feed: value })).toMatch(
      /input feed names .* private/,
    );
  });

  it("refuses a remote that isn't on GitHub", () => {
    expect(() => repoOf("https://git.example/o/r.git")).toThrow(/isn't a GitHub repository/);
  });
});

import { describe, expect, it } from "vitest";
import { gateGitHub, publicInputsProblem, repoOf } from "./github.ts";

// Hand-written, modeled on GitHub's REST docs for "Create a workflow
// dispatch event" (200 with `workflow_run_id` when `return_run_details` is
// set; 204 and no body without it) and "List workflow runs for a workflow".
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
    if (url.startsWith(`${api}/workflows/release.yml/runs?`))
      return Response.json({
        total_count: 3,
        workflow_runs: ["queued", "in_progress", "completed"].map((status, i) => ({
          id: i + 1,
          run_number: i + 1,
          status,
          conclusion: status === "completed" ? "success" : null,
          run_attempt: 1,
          html_url: "-",
          created_at: "-",
        })),
      });
    return Response.json({ message: "Not Found" }, { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
};

describe("the gate on GitHub", () => {
  it("dispatches release.yml on main with the commit among its inputs and answers the run GitHub started", async () => {
    const fake = fakeGitHub();
    const inputs = { commit: "c".repeat(40), version: "1.0.0", feed: "", test_feed: "" };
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

  it("starts nothing when an input names a host of a private network, which a public run page would show", async () => {
    const fake = fakeGitHub();
    await expect(
      gateGitHub("o/r", "t", fake.fetch).dispatch({
        commit: "c".repeat(40),
        feed: "http://192.168.1.10:8790/feed/",
      }),
    ).rejects.toThrow(/input feed names 192\.168\.1\.10.*nothing was dispatched/);
    expect(fake.calls).toEqual([]);
  });

  it("counts as going every dispatched run of release.yml that isn't completed", async () => {
    const fake = fakeGitHub();
    const going = await gateGitHub("o/r", "t", fake.fetch).going();
    expect(going.map((r) => r.status)).toEqual(["queued", "in_progress"]);
    expect(new URL(fake.calls[0]?.url ?? "").searchParams.get("event")).toBe("workflow_dispatch");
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

  it("refuses an input with an address it can't read, which a shell might still read", () => {
    expect(publicInputsProblem({ feed: "http://[bad/" })).toMatch(/can't read/);
  });

  it("throws on any other answer when asked whether it has a commit", async () => {
    const get = (async () => new Response("down", { status: 500 })) as typeof fetch;
    await expect(gateGitHub("o/r", "t", get).has("a".repeat(40))).rejects.toThrow(/500/);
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

  it.each([
    ["http://127.0.0.1:8790/feed/"],
    ["http://localhost:8790/test-feed/"],
    ["http://[::1]:8790/"],
    ["http://[::ffff:203.0.113.9]/"],
    ["https://updates.arroxy.com/"],
    ["http://203.0.113.9/"],
    ["1.0.0"],
    [""],
  ])("accepts an input that is %s", (value) => {
    expect(publicInputsProblem({ feed: value })).toBeUndefined();
  });

  it.each([
    ["https://github.com/o/r.git", "o/r"],
    ["git@github.com:o/r.git", "o/r"],
    ["https://github.com/o/r", "o/r"],
  ])("reads the repository of remote %s as %s", (url, repo) => {
    expect(repoOf(url)).toBe(repo);
  });

  it("refuses a remote that isn't on GitHub", () => {
    expect(() => repoOf("https://git.example/o/r.git")).toThrow(/isn't a GitHub repository/);
  });
});

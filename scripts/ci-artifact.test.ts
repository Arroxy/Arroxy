// A file one CI job hands a later job of the same run (ci-artifact.ts), as
// the release's Windows build gets the shell's native module from the Linux
// one: through its command, against a fake Forgejo (ci-artifact.fake.ts).

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { forgejo, token } from "./ci-artifact.fake.ts";
import { download, unzip, upload, zip } from "./ci-artifact.ts";

// The client's waits before it sends a request again, each over at once.
const waits = vi.hoisted((): Array<number> => []);
vi.mock("node:timers/promises", () => ({
  setTimeout: async (ms: number) => void waits.push(ms),
}));

const script = path.join(import.meta.dirname, "ci-artifact.ts");
const made: Array<string> = [];
afterEach(() => {
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const folder = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ci-artifact-"));
  made.push(d);
  return d;
};

// The command as a job of run `run` runs it, against `url`; it runs beside
// the test, whose fake Forgejo answers it.
const ran = (run: string, url: string, args: ReadonlyArray<string>, env = {}) =>
  new Promise<{ status: number | null; stderr: string }>((done) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: {
        PATH: process.env["PATH"] ?? "",
        ACTIONS_RUNTIME_TOKEN: token(run),
        ACTIONS_RESULTS_URL: url,
        ...env,
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
    child.on("close", (status) => done({ status, stderr }));
  });

test("a file one job uploads reaches a later job of the same run byte for byte, and a job of another run gets no file", async () => {
  const dir = folder();
  // Past one request's share of the upload, so its pieces must arrive whole and in order.
  const module = randomBytes(9 * 1024 * 1024);
  fs.writeFileSync(path.join(dir, "session.node"), module);
  const server = await forgejo("21");

  expect(
    await ran("21", server.url, ["upload", "session-module", path.join(dir, "session.node")]),
  ).toEqual({
    status: 0,
    stderr: "",
  });
  const got = path.join(dir, "down", "session.node");
  expect(await ran("21", server.url, ["download", "session-module", got])).toEqual({
    status: 0,
    stderr: "",
  });
  expect(fs.readFileSync(got).equals(module)).toBe(true);

  const other = path.join(dir, "other", "session.node");
  expect((await ran("22", server.url, ["download", "session-module", other])).status).toBe(1);
  expect(fs.existsSync(other)).toBe(false);
});

// The token GitHub's own client is tested with (actions/toolkit 01538f29,
// packages/artifact 6.3.1, `__tests__/util.test.ts`): among other scopes, a run
// and a job by UUID.
const GITHUB_TOKEN =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwic2NwIjoiQWN0aW9ucy5FeGFtcGxlIEFjdGlvbnMuQW5vdGhlckV4YW1wbGU6dGVzdCBBY3Rpb25zLlJlc3VsdHM6Y2U3ZjU0YzctNjFjNy00YWFlLTg4N2YtMzBkYTQ3NWY1ZjFhOmNhMzk1MDg1LTA0MGEtNTI2Yi0yY2U4LWJkYzg1ZjY5Mjc3NCIsImlhdCI6MTUxNjIzOTAyMn0.XYnI_wHPBlUi1mqYveJnnkJhp4dlFjqxzRmISPsqfw8";
const GITHUB_RUN = "ce7f54c7-61c7-4aae-887f-30da475f5f1a";

test("on GitHub, a file goes up as an Azure blob's blocks and comes back to another job byte for byte, the latest of its name, past a passing outage", async () => {
  const data = randomBytes(17 * 1024 * 1024);
  const server = await forgejo(GITHUB_RUN, { github: true });
  const job = (jwt: string) => ({
    GITHUB_SERVER_URL: "https://github.com",
    ACTIONS_RESULTS_URL: server.url,
    ACTIONS_RUNTIME_TOKEN: jwt,
  });
  // An earlier attempt of the same job left one of the same name.
  const old = zip([{ name: "file", data: Buffer.from("old") }]);
  await upload("built", old, 1, job(token(GITHUB_RUN, "1a2b3c4d-0000-4e5f-8a9b-0")));
  await upload("built", zip([{ name: "file", data }]), 1, job(GITHUB_TOKEN));

  const later = job(token(GITHUB_RUN, "0b6e2f1a-3c4d-4e5f-8a9b-1c2d3e4f5a6b"));
  const [got] = unzip(await download("built", later));
  expect(got?.data.equals(data)).toBe(true);
  await expect(download("verdict", later)).rejects.toThrow("this run has no artifact verdict");
  // The outages: a create, a block and a download that broke off halfway.
  expect(waits).toEqual([1000, 1000, 1000]);
});

test("on GitHub, a file comes whole over a connection too slow to carry it in one try, past addresses that run out", async () => {
  const data = randomBytes(20 * 1024 * 1024);
  const slow = 9 * 1024 * 1024;
  const server = await forgejo(GITHUB_RUN, { github: true, slow });
  const env = {
    GITHUB_SERVER_URL: "https://github.com",
    ACTIONS_RESULTS_URL: server.url,
    ACTIONS_RUNTIME_TOKEN: GITHUB_TOKEN,
  };
  await upload("built", zip([{ name: "file", data }]), 1, env);
  const [got] = unzip(await download("built", env));
  expect(got?.data.equals(data)).toBe(true);
});

test("a runtime token that names no run fails the job naming its scopes, never their values", async () => {
  const [head, , sig] = GITHUB_TOKEN.split(".");
  const claims = { scp: "Actions.Example Actions.Results:ce7f54c7" };
  const env = {
    ACTIONS_RUNTIME_TOKEN: `${head}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${sig}`,
  };
  const { status, stderr } = await ran("1", "http://127.0.0.1:9", ["download", "x", "x"], env);
  expect(status).toBe(1);
  expect(stderr).toContain("its scopes are Actions.Example/1,Actions.Results/2");
  expect(stderr).not.toContain("ce7f54c7");
});

test("a download cut short, or one whose file came back changed, is refused rather than read as the file", () => {
  const data = Buffer.from("the shell's native module ".repeat(4000));
  const whole = zip([{ name: "session.node", data }]);
  expect(unzip(whole)).toEqual([{ name: "session.node", data }]);
  expect(() => unzip(whole.subarray(0, whole.length - 30))).toThrow("isn't a whole zip");
  expect(() => unzip(whole.subarray(0, 100))).toThrow("isn't a whole zip");
  expect(() => unzip(Buffer.alloc(0))).toThrow("isn't a whole zip");
  const changed = Buffer.from(whole);
  // A byte of the stored file's deflated body, past its 30-byte header and name.
  changed[30 + "session.node".length + 20]! ^= 0xff;
  expect(() => unzip(changed)).toThrow("the artifact's session.node is damaged");
});

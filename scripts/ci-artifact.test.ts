// A file one CI job hands a later job of the same run (ci-artifact.ts), as
// the release's Windows build gets the shell's native module from the Linux
// one: through its command, against a fake Forgejo (ci-artifact.fake.ts).

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, test } from "vitest";
import { forgejo, token } from "./ci-artifact.fake.ts";
import { unzip, zip } from "./ci-artifact.ts";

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

test("on GitHub, a file goes up as an Azure blob's blocks and comes back byte for byte", async () => {
  const dir = folder();
  const file = randomBytes(17 * 1024 * 1024);
  fs.writeFileSync(path.join(dir, "file"), file);
  const server = await forgejo("23", { github: true });
  const env = { GITHUB_SERVER_URL: "https://github.com" };
  const up = await ran("23", server.url, ["upload", "built", path.join(dir, "file")], env);
  expect(up).toEqual({ status: 0, stderr: "" });
  const got = path.join(dir, "down", "file");
  const down = await ran("23", server.url, ["download", "built", got], env);
  expect(down).toEqual({ status: 0, stderr: "" });
  expect(fs.readFileSync(got).equals(file)).toBe(true);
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

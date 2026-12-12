// A red job's evidence (ci-evidence.ts) as whoever triages the failure gets
// it: the run's artifact, unpacked by a real `unzip`, from a fake Forgejo
// (ci-artifact.fake.ts).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, test } from "vitest";
import { forgejo, token } from "./ci-artifact.fake.ts";
import { keepEvidence } from "./ci-evidence.ts";

const made: Array<string> = [];
afterEach(() => {
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const folder = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ci-evidence-"));
  made.push(d);
  return d;
};

const write = (file: string, data: string | Buffer) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};

test("a red job's traces and logs reach its run as one zip, each at its place, and nothing else of reports does", async () => {
  const reports = folder();
  // A trace with screenshots, past one request's share of the upload: its
  // pieces must reach the run whole and in order (the finalize's SHA-256).
  const trace = randomBytes(9 * 1024 * 1024);
  write(path.join(reports, "traces", "details-AbC1.zip"), trace);
  write(path.join(reports, "logs", "details-AbC1", "daemon.log"), "the daemon's start\n");
  write(path.join(reports, "logs", "details-AbC1", "site.log"), "the site's requests\n");
  write(path.join(reports, "mutants", "index.html"), "a mutation report");
  const server = await forgejo("21");

  await keepEvidence(reports, "windows journeys", {
    ACTIONS_RUNTIME_TOKEN: token("21"),
    ACTIONS_RESULTS_URL: server.url,
  });

  expect([...server.artifacts.keys()]).toEqual(["evidence-windows-journeys"]);
  const unpacked = folder();
  const zipped = path.join(unpacked, "evidence.zip");
  fs.writeFileSync(zipped, server.artifacts.get("evidence-windows-journeys")!);
  expect(
    execFileSync("unzip", ["-Z1", zipped], { encoding: "utf8" }).trim().split("\n").sort(),
  ).toEqual([
    "logs/details-AbC1/daemon.log",
    "logs/details-AbC1/site.log",
    "traces/details-AbC1.zip",
  ]);
  execFileSync("unzip", ["-q", zipped, "-d", unpacked]);
  expect(fs.readFileSync(path.join(unpacked, "traces", "details-AbC1.zip")).equals(trace)).toBe(
    true,
  );
  expect(fs.readFileSync(path.join(unpacked, "logs", "details-AbC1", "daemon.log"), "utf8")).toBe(
    "the daemon's start\n",
  );
  expect(fs.readFileSync(path.join(unpacked, "logs", "details-AbC1", "site.log"), "utf8")).toBe(
    "the site's requests\n",
  );
});

test("a red job with no journey's evidence keeps the logs of its steps, each under job/, but not an empty one or one of a step that passed", async () => {
  const reports = folder();
  const logs = folder();
  write(path.join(logs, "check.log"), "FAIL harness.test.ts > a daemon a killed run left behind\n");
  write(path.join(logs, "prepare.log"), "");
  write(path.join(logs, "tools.passed.log"), "all passed\n");
  const server = await forgejo("21");

  await keepEvidence(
    reports,
    "windows suite",
    { ACTIONS_RUNTIME_TOKEN: token("21"), ACTIONS_RESULTS_URL: server.url },
    ["check.log", "prepare.log", "tools.passed.log", "tools.log"].map((f) => path.join(logs, f)),
  );

  expect([...server.artifacts.keys()]).toEqual(["evidence-windows-suite"]);
  const unpacked = folder();
  const zipped = path.join(unpacked, "evidence.zip");
  fs.writeFileSync(zipped, server.artifacts.get("evidence-windows-suite")!);
  expect(execFileSync("unzip", ["-Z1", zipped], { encoding: "utf8" }).trim().split("\n")).toEqual([
    "job/check.log",
  ]);
  execFileSync("unzip", ["-q", zipped, "-d", unpacked]);
  expect(fs.readFileSync(path.join(unpacked, "job", "check.log"), "utf8")).toBe(
    "FAIL harness.test.ts > a daemon a killed run left behind\n",
  );
});

test("a red job that left no journey evidence and no log of a failed step uploads nothing", async () => {
  const reports = folder();
  write(path.join(reports, "mutants", "index.html"), "a mutation report");
  const logs = folder();
  write(path.join(logs, "empty.log"), "");
  write(path.join(logs, "check.passed.log"), "all passed\n");
  const server = await forgejo("21");

  await keepEvidence(
    reports,
    "linux suite",
    { ACTIONS_RUNTIME_TOKEN: token("21"), ACTIONS_RESULTS_URL: server.url },
    ["empty.log", "check.passed.log", "missing.log"].map((f) => path.join(logs, f)),
  );

  expect(server.artifacts.size).toBe(0);
  expect(server.created).toBe(0);
});

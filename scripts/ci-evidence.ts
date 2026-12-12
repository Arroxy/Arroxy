// What a red CI job keeps for whoever finds out why it failed: each
// failed journey's Playwright trace (`reports/traces/`) and the logs of its
// daemon and fixture site (`reports/logs/`), which the journeys' harnesses
// leave there, and those of the black-box suite's daemons (its `daemon.ts`),
// and the log of each step that failed (a step that passed
// renames its log `*.passed.log`), uploaded as one artifact of the run,
// `evidence-<job>`.  A job whose failure no journey recorded, a failed test
// of the suite, still keeps what its step printed.  The runner is thrown away
// after the job, and its files with it.
//
//   node scripts/ci-evidence.ts upload <job> [<log>...]
//
// The artifact (ci-artifact.ts) is on the run's page, and expires after
// `KEEP_DAYS`.

import * as fs from "node:fs";
import * as path from "node:path";
import { type Env, upload, zip } from "./ci-artifact.ts";

/** What a red job keeps: these folders of `reports/`. */
const KEPT = ["traces", "logs"];
const KEEP_DAYS = 90;
// What one red job may upload: a run whose every journey failed keeps a
// trace each, which mustn't fill the server's disk.
const MAX_BYTES = 400 * 1024 * 1024;

export interface Kept {
  readonly name: string; // its place in the zip, with `/` between folders
  readonly path: string;
}

/** Every file a red job keeps from `reports`, in a stable order. */
export const keptFiles = (reports: string): ReadonlyArray<Kept> =>
  KEPT.flatMap((dir) => {
    const from = path.join(reports, dir);
    if (!fs.existsSync(from)) return [];
    return fs
      .readdirSync(from, { recursive: true, encoding: "utf8" })
      .filter((f) => fs.statSync(path.join(from, f)).isFile())
      .sort()
      .map((f) => ({ name: `${dir}/${f.split(path.sep).join("/")}`, path: path.join(from, f) }));
  });

/** The logs of failed steps among `logs`, each under `job/`: those that exist, hold something, and are not a passed step's. */
const stepLogs = (logs: ReadonlyArray<string>): ReadonlyArray<Kept> =>
  logs
    .filter((l) => !l.endsWith(".passed.log") && fs.existsSync(l) && fs.statSync(l).size > 0)
    .map((l) => ({ name: `job/${path.basename(l)}`, path: l }));

/**
 * Uploads what `reports` keeps and the failed steps' `logs` as
 * `evidence-<job>`, up to `MAX_BYTES`, and says what it uploaded and what it
 * left out; uploads nothing when nothing was kept.
 */
export const keepEvidence = async (
  reports: string,
  job: string,
  env: Env = process.env,
  logs: ReadonlyArray<string> = [],
) => {
  const files: Array<{ name: string; data: Buffer }> = [];
  const left: Array<string> = [];
  let size = 0;
  // The logs first: a few MB, and the only record of a failure no journey made, which a
  // set of traces filling the budget must not leave out.
  for (const f of [...stepLogs(logs), ...keptFiles(reports)]) {
    const bytes = fs.statSync(f.path).size;
    if (size + bytes > MAX_BYTES) left.push(f.name);
    else {
      files.push({ name: f.name, data: fs.readFileSync(f.path) });
      size += bytes;
    }
  }
  if (files.length === 0) {
    console.log("ci-evidence: no journey kept a trace or a log, and no failed step a log");
    return;
  }
  const name = `evidence-${job.trim().replace(/[^A-Za-z0-9]+/g, "-")}`;
  const bytes = zip(files);
  await upload(name, bytes, KEEP_DAYS, env);
  console.log(
    `ci-evidence: the run's artifact ${name} (${Math.round(bytes.length / 1024)} KiB) holds:\n${files.map((f) => `  ${f.name}`).join("\n")}`,
  );
  if (left.length > 0)
    console.log(
      `ci-evidence: left out, past ${MAX_BYTES / 1024 / 1024} MiB:\n  ${left.join("\n  ")}`,
    );
};

if (import.meta.main) {
  const [verb, job, ...logs] = process.argv.slice(2);
  if (verb !== "upload" || job === undefined) {
    console.error("usage: ci-evidence.ts upload <job> [<log>...]");
    process.exit(2);
  }
  const reports = path.join(path.dirname(import.meta.dirname), "reports");
  keepEvidence(reports, job, process.env, logs).catch((e: unknown) => {
    console.error(`ci-evidence: this job's evidence wasn't kept: ${(e as Error).message}`);
    process.exit(1);
  });
}

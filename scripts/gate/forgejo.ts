// The release gate's calls to Forgejo, on the connection the landing
// scripts use (`forgejoCall`): a commit's runs and every task of them, a
// workflow dispatched at a commit or a branch, and the drafts the release build and the
// mutation run leave their files on (`scripts/release-build.ts`).

import * as fs from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { type ForgejoCall, forgejoCall, type Job, type Run, type Status } from "../ci-wait.ts";
import { commitRuns, commitStatuses, type Dated, runTasks } from "../forgejo-pages.ts";

/** A run as `actions/runs` lists it, with when it was made. */
export interface GateRun extends Run {
  readonly commit_sha: string;
}

/** A draft release and its files. */
export interface Draft {
  readonly id: number;
  readonly tag_name: string;
  readonly target_commitish: string;
  readonly assets: ReadonlyArray<{
    readonly id: number;
    readonly name: string;
    readonly size: number;
    readonly browser_download_url: string;
  }>;
}

/**
 * What the gate asks of Forgejo.  Each call throws as `forgejoCall` says:
 * `OutOfReach` when Forgejo can't answer now, `Refused` when it answered
 * no.
 */
export interface GateForgejo {
  /** Every run of commit `sha`, of any workflow and branch. */
  readonly runs: (sha: string) => Promise<ReadonlyArray<GateRun>>;
  /** Every task of `runs`: one per attempt of each of their jobs. */
  readonly tasks: (runs: ReadonlyArray<GateRun>) => Promise<ReadonlyArray<Job>>;
  /** Commit `sha`'s latest status per context, where `check.yml`'s jobs record their failures. */
  readonly statuses: (sha: string) => Promise<ReadonlyArray<Status>>;
  /** Starts `workflow` at `ref`, a commit or a branch, with `inputs`, answering the run's number. */
  readonly dispatch: (
    workflow: string,
    ref: string,
    inputs: Readonly<Record<string, string>>,
  ) => Promise<number>;
  /** Every draft release, with its files. */
  readonly drafts: () => Promise<ReadonlyArray<Draft>>;
  /** Writes `asset` to `file`. */
  readonly download: (asset: Draft["assets"][number], file: string) => Promise<void>;
  /** Deletes draft `id` and its files; it made no tag. */
  readonly deleteDraft: (id: number) => Promise<void>;
}

const PAGE = 50;

export const gateForgejo = (cwd: string, call: ForgejoCall = forgejoCall(cwd)): GateForgejo => ({
  runs: (sha) =>
    commitRuns(
      sha,
      async (path) =>
        (await call<{ workflow_runs: ReadonlyArray<GateRun> | null }>(path))?.workflow_runs,
    ),
  tasks: (runs) =>
    runTasks(
      runs,
      async (path) =>
        (await call<{ workflow_runs: ReadonlyArray<Job & Dated> | null }>(path))?.workflow_runs,
    ),
  statuses: (sha) =>
    commitStatuses(
      sha,
      async (path) => (await call<{ statuses: ReadonlyArray<Status> | null }>(path))?.statuses,
    ),
  dispatch: async (workflow, ref, inputs) => {
    const run = await call<{ run_number: number }>(`/actions/workflows/${workflow}/dispatches`, {
      method: "POST",
      body: JSON.stringify({ ref, inputs, return_run_info: true }),
    });
    if (run === undefined) throw new Error(`Forgejo started ${workflow} but named no run`);
    return run.run_number;
  },
  drafts: async () => {
    const all: Array<Draft> = [];
    for (let page = 1; ; page++) {
      const drafts =
        (await call<ReadonlyArray<Draft>>(`/releases?draft=true&limit=${PAGE}&page=${page}`)) ?? [];
      all.push(...drafts);
      if (drafts.length < PAGE) return all;
    }
  },
  download: async (asset, file) => {
    const res = await call(asset.browser_download_url, { raw: true });
    if (res.body === null) throw new Error(`Forgejo sent no body for ${asset.name}`);
    await pipeline(Readable.fromWeb(res.body as ReadableStream), fs.createWriteStream(file));
  },
  deleteDraft: async (id) => {
    await call(`/releases/${id}`, { method: "DELETE" });
  },
});

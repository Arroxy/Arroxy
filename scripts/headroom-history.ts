// What the latest queue runs recorded of their tests past 40% of their limit
// (headroom.ts, `encodeSeen`), read back from Forgejo for the gate job that
// judges by them (ci-gate.ts) and for `land --status`, which says which tests
// are slow for good and which exempt tests can leave the list.

import { decodeSeen, seenContext, seenCut } from "./headroom.ts";

/** A push's workflow run as `GET /repos/{owner}/{repo}/actions/runs?event=push` lists it. */
export interface PushedRun {
  readonly index_in_repo: number;
  readonly prettyref: string;
  readonly workflow_id: string;
  readonly commit_sha: string;
}

/** What a run recorded: its tests past 40%, as their keys, and whether the record was cut short of the whole list. */
export interface Seen {
  readonly keys: ReadonlySet<string>;
  readonly cut: boolean;
  /** The commit it ran on, whose `headroom / <job>` status names those tests. */
  readonly commit: string;
}

/** Forgejo's answers `recentSeen` reads; each throws when it can't answer. */
export interface SeenSource {
  /** A page of 50 runs of pushes, the newest first, from page 1. */
  readonly pushRuns: (page: number) => Promise<ReadonlyArray<PushedRun>>;
  /** The latest status of each context on commit `sha`. */
  readonly statuses: (
    sha: string,
  ) => Promise<ReadonlyArray<{ readonly context: string; readonly description: string }>>;
}

/** The pages of runs `recentSeen` reads at most; older history is left out. */
const PAGES = 6;

/**
 * What the latest queue runs of check.yml recorded for `job`, newest first,
 * at most `count` of them: one per commit, so a rerun of a stack counts once,
 * none on a commit in `skip`, numbered `before` or later, or that `accept` (when given) refuses.  A run that
 * recorded nothing (cancelled, or before this was recorded) is passed over,
 * as is one whose statuses can't be read (a commit the queue's force-push
 * dropped); a page that can't be read ends the search with what was found,
 * since a failure to read must not hide what the runs already read show.
 * `failed` hears each such failure.
 */
export const recentSeen = async (
  job: string,
  source: SeenSource,
  {
    count,
    skip,
    before = Infinity,
    accept,
    failed,
  }: {
    readonly count: number;
    readonly skip: ReadonlySet<string>;
    readonly before?: number;
    readonly accept?: (commit: string) => boolean;
    readonly failed: (what: string) => void;
  },
): Promise<ReadonlyArray<Seen>> => {
  const commits = new Set(skip);
  const found: Array<Seen> = [];
  for (let page = 1; page <= PAGES && found.length < count; page++) {
    let runs: ReadonlyArray<PushedRun>;
    try {
      runs = await source.pushRuns(page);
    } catch (e) {
      failed(
        `the earlier queue runs can't be listed past page ${page - 1}: ${(e as Error).message}`,
      );
      break;
    }
    if (runs.length === 0) break;
    for (const r of runs) {
      if (found.length >= count) break;
      if (
        r.prettyref !== "queue" ||
        r.workflow_id !== "check.yml" ||
        r.index_in_repo >= before ||
        commits.has(r.commit_sha) ||
        accept?.(r.commit_sha) === false
      )
        continue;
      commits.add(r.commit_sha);
      try {
        const record = (await source.statuses(r.commit_sha)).find(
          (s) => s.context === seenContext(job),
        );
        const keys = record === undefined ? undefined : decodeSeen(record.description);
        if (record !== undefined && keys !== undefined)
          found.push({ keys, cut: seenCut(record.description), commit: r.commit_sha });
      } catch (e) {
        failed(`run ${r.index_in_repo}'s headroom can't be read: ${(e as Error).message}`);
      }
    }
  }
  return found;
};

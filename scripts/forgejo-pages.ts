// Lists Forgejo answers one page at a time, read whole: a commit's runs
// (`GET /repos/{owner}/{repo}/actions/runs`), its statuses
// (`GET /repos/{owner}/{repo}/commits/{ref}/status`) and a run's tasks
// (`GET /repos/{owner}/{repo}/actions/tasks`).  A module of its own,
// so ci-wait.ts (from the Mac) and ci-gate.ts (in a CI job), which already
// imports the other way, both reach it.

/** How many items a page of a Forgejo list holds at most, as its server allows. */
const PAGE = 50;

/**
 * Every item of a list, its pages asked for through `get` (the API path of
 * `path(limit, page)`, answering that page's items), until a page comes back
 * short or brings no item not seen yet by `key`: an item made meanwhile
 * pushes the list down a place, so a page may repeat the last one's end,
 * which is kept once, and a server that ignores the page asked answers the
 * first again.  `get` throwing ends the read with its error.
 */
const everyPage = async <R>(
  path: (limit: number, page: number) => string,
  get: (path: string) => Promise<ReadonlyArray<R> | null | undefined>,
  key: (item: R) => string | number,
): Promise<ReadonlyArray<R>> => {
  const found = new Map<string | number, R>();
  for (let page = 1; ; page++) {
    const items = (await get(path(PAGE, page))) ?? [];
    const fresh = items.filter((r) => !found.has(key(r)));
    for (const r of fresh) found.set(key(r), r);
    if (items.length < PAGE || fresh.length === 0) return [...found.values()];
  }
};

/** Every run of commit `sha`, newest first (`everyPage`). */
export const commitRuns = <R extends { readonly id: number }>(
  sha: string,
  get: (path: string) => Promise<ReadonlyArray<R> | null | undefined>,
): Promise<ReadonlyArray<R>> =>
  everyPage(
    (limit, page) => `/actions/runs?head_sha=${sha}&limit=${limit}&page=${page}`,
    get,
    (r) => r.id,
  );

/**
 * The newest status of each context on commit `sha` (`everyPage`): Forgejo
 * answers 30 contexts when no limit is asked, and a commit the queue ran
 * holds more, its jobs' reports among them.
 */
export const commitStatuses = <S extends { readonly context: string }>(
  sha: string,
  get: (path: string) => Promise<ReadonlyArray<S> | null | undefined>,
): Promise<ReadonlyArray<S>> =>
  everyPage(
    (limit, page) => `/commits/${sha}/status?limit=${limit}&page=${page}`,
    get,
    (s) => s.context,
  );

/** When Forgejo made a task. */
export interface Dated {
  readonly created_at: string;
}

/**
 * Every task of `runs`, newest first: one per attempt of each of their jobs a
 * runner took up.  Forgejo lists the whole repository's, so its pages are read
 * until one reaches past the oldest run's start, as no task of a run predates
 * it, or `most` pages are read.
 * The page is always named: without one Forgejo 15 ignores the limit and
 * answers every task there ever was, and waits polling that ran the server out
 * of memory.
 */
export const runTasks = async <T extends Dated & { readonly run_number: number }>(
  runs: ReadonlyArray<{ readonly index_in_repo: number; readonly created: string }>,
  get: (path: string) => Promise<ReadonlyArray<T> | null | undefined>,
  most = Infinity,
): Promise<ReadonlyArray<T>> => {
  if (runs.length === 0) return [];
  const numbers = new Set(runs.map((r) => r.index_in_repo));
  const oldest = Math.min(...runs.map((r) => Date.parse(r.created)));
  const found: Array<T> = [];
  for (let page = 1; ; page++) {
    const tasks = (await get(`/actions/tasks?limit=${PAGE}&page=${page}`)) ?? [];
    found.push(...tasks.filter((t) => numbers.has(t.run_number)));
    if (page >= most || tasks.length < PAGE || tasks.some((t) => Date.parse(t.created_at) < oldest))
      return found;
  }
};

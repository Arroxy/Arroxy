// Lists Forgejo answers one page at a time, read whole: a commit's runs
// (`GET /repos/{owner}/{repo}/actions/runs`) and its statuses
// (`GET /repos/{owner}/{repo}/commits/{ref}/status`).  A module of its own,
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

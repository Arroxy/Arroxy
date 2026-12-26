// What the Arroxy view reads from the core: a site page with its rows, and
// Following. A page is not watched, so each is read when its screen opens
// and again when the person asks (`reload`, `refresh`).
import { useEffect, useRef, useState } from "react";
import { type Comment, type PageProblem, type PageRow, type SitePage, useStore } from "@/store";

/** Where a read stands: still asking, answered, or the core couldn't be asked. */
export type Read<T> =
  | { readonly state: "loading" }
  | { readonly state: "failed" }
  | ({ readonly state: "ready" } & T);

/** The rows read so far, and what is left to read. */
type Rows<R = PageRow> = {
  readonly rows: ReadonlyArray<R>;
  readonly next: string | undefined;
  /** Why the read of the rows after these gave none: not the end of them. */
  readonly more: PageProblem | undefined;
};

/** One read of the rows after a token: none and a problem where the site held them back. */
type More<R> = {
  readonly rows: ReadonlyArray<R>;
  readonly next: string | undefined;
  readonly problem: PageProblem | undefined;
};

type Listing<D> = {
  readonly read: Read<D>;
  /** Reads the rows after those shown; none while one is on its way or after the last. */
  readonly showMore: (() => void) | undefined;
  readonly loadingMore: boolean;
  /** An answer is on its way while the last one stays shown. */
  readonly reloading: boolean;
  /**
   * Reads again as many of the rows as are shown, keeping them shown until
   * the answer comes, so what the core says of each, such as what Arroxy
   * has of its item, is current.
   */
  readonly reread: () => void;
};

/**
 * A list read in pieces. `key` names this ask (`thing` and how often it was
 * asked again); `thing` is what it asks about, undefined for nothing. While a
 * new ask for the same `thing` is on its way, the last answer stays shown, so
 * what it holds, a focused button among it, is never taken away and put back.
 * `first` is told whether it reads again the rows shown (`reread`) rather
 * than anew.
 */
function useListing<R, D extends Rows<R>>(
  key: string,
  thing: string | undefined,
  first: (again: boolean) => Promise<D>,
  more: (after: string, shown: D) => Promise<More<R>>,
): Listing<D> {
  // `reads`: how many reads the rows took, which a read again repeats.
  const [got, setGot] = useState<{
    key: string;
    again: number;
    thing: string;
    read: Read<D>;
    reads: number;
  }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [again, setAgain] = useState({ key, n: 0 });
  const rereads = again.key === key ? again.n : 0;
  // Each run of the effect, one visit to what is asked, counts: only the newest run's answers are used,
  // though an earlier run of the same ask, before a Back and Forward, may answer late.
  const run = useRef(0);
  const last = useRef<{ thing: string; read: Read<D>; reads: number } | undefined>(undefined);
  useEffect(() => {
    const mine = ++run.current;
    if (thing === undefined) return;
    setLoadingMore(false);
    const want = rereads > 0 && last.current?.thing === thing ? last.current.reads : 1;
    const fill = async () => {
      let d = await first(rereads > 0);
      let reads = 1;
      while (reads < want && d.next !== undefined && run.current === mine) {
        const m = await more(d.next, d).catch(() => undefined);
        if (m === undefined || m.problem) {
          d = { ...d, more: m?.problem ?? { _tag: "route" } };
          break;
        }
        reads += 1;
        d = { ...d, rows: [...d.rows, ...m.rows], next: m.next };
      }
      return { d, reads };
    };
    fill().then(
      ({ d, reads }) =>
        run.current === mine &&
        setGot({ key, again: rereads, thing, read: { state: "ready", ...d }, reads }),
      () =>
        run.current === mine &&
        setGot({ key, again: rereads, thing, read: { state: "failed" }, reads: 1 }),
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` and `rereads` stand for what is asked and how often; the store changes with every record
  }, [key, rereads]);
  if (got?.read.state === "ready")
    last.current = { thing: got.thing, read: got.read, reads: got.reads };
  const current = got?.key === key && got.again === rereads ? got.read : undefined;
  const read: Read<D> = current ??
    (last.current?.thing === thing ? last.current?.read : undefined) ?? { state: "loading" };
  // A read again keeps Show more where it was, waiting, so a focus on it stays.
  const rereading = thing !== undefined && got?.key === key && got.again !== rereads;
  const showMore =
    current?.state === "ready" && current.next !== undefined && !loadingMore
      ? () => {
          setLoadingMore(true);
          const mine = run.current;
          const after = current.next!;
          const add = (more: More<R> | undefined) => {
            if (run.current !== mine) return;
            setLoadingMore(false);
            setGot((g) =>
              g?.key === key && g.again === rereads && g.read.state === "ready"
                ? {
                    ...g,
                    reads: more !== undefined && !more.problem ? g.reads + 1 : g.reads,
                    read: {
                      ...g.read,
                      rows: [...g.read.rows, ...(more?.rows ?? [])],
                      // A read the site held back is no end of the rows: Show more tries again.
                      next: more === undefined || more.problem ? after : more.next,
                      more: more === undefined ? { _tag: "route" } : more.problem,
                    },
                  }
                : g,
            );
          };
          more(after, current).then(add, () => add(undefined));
        }
      : undefined;
  return {
    read,
    showMore,
    loadingMore: loadingMore || (rereading && read.state === "ready" && read.next !== undefined),
    reloading: thing !== undefined && got?.key !== key,
    reread: () => setAgain((a) => ({ key, n: a.key === key ? a.n + 1 : 1 })),
  };
}

export type PageData = Rows & { readonly page: SitePage };
export type PageRead = Read<PageData> & {
  readonly reload: () => void;
  /** Reads again as many of the page's rows as are shown, keeping them shown meanwhile. */
  readonly reread: () => void;
  readonly showMore: (() => void) | undefined;
  readonly loadingMore: boolean;
};

/**
 * The page at `address`, its first rows and, on request, the rest; nothing
 * is asked for none. `reloads`: how often the toolbar's Reload read it again.
 */
export function usePageRead(address: string | undefined, reloads: number): PageRead {
  const s = useStore();
  const [tries, setTries] = useState(0);
  const l = useListing<PageRow, PageData>(
    `${reloads} ${tries} ${address}`,
    address,
    async () => {
      const page = await s.sitePage(address!);
      return { page, rows: page.rows, next: page.next, more: undefined };
    },
    // The rows after those shown are of the page shown: its own address, never another read's.
    (after, shown) => s.pageRows({ page: shown.page.canonical ?? address! }, after),
  );
  return {
    ...l.read,
    reload: () => setTries((n) => n + 1),
    reread: l.reread,
    showMore: l.showMore,
    loadingMore: l.loadingMore,
  };
}

type FollowingData = Rows & {
  /** When the followed channels were last checked (RFC 3339), once they have been. */
  readonly checked: string | undefined;
  /** Why the site holds the check back, while it does. */
  readonly held: PageProblem | undefined;
};

export type FollowingRead = Read<FollowingData> & {
  /** Checks the followed channels now. */
  readonly refresh: () => void;
  /** Whether a check the person asked for is on its way. */
  readonly refreshing: boolean;
  /** Reads again as many of the rows as are shown, from the last check, keeping them shown meanwhile. */
  readonly reread: () => void;
  readonly showMore: (() => void) | undefined;
  readonly loadingMore: boolean;
};

/** The newest videos of the followed channels; a check asked for keeps the last answer on show until its own comes. */
export function useFollowingRead(reloads: number): FollowingRead {
  const s = useStore();
  const [asked, setAsked] = useState({ n: 0, now: false });
  const l = useListing<PageRow, FollowingData>(
    `${reloads} ${asked.n}`,
    "following",
    async (again) => {
      const r = await s.pageRows(
        asked.now && !again ? { following: true, refresh: true } : { following: true },
      );
      return { rows: r.rows, next: r.next, more: undefined, checked: r.checked, held: r.problem };
    },
    (after) => s.pageRows({ following: true }, after),
  );
  return {
    ...l.read,
    showMore: l.showMore,
    loadingMore: l.loadingMore,
    refresh: () => setAsked((a) => ({ n: a.n + 1, now: true })),
    refreshing: l.reloading && asked.now,
    reread: l.reread,
  };
}

type CommentsData = Rows<Comment> & {
  /** Why the first read gave no comments, such as the channel having turned them off. */
  readonly problem: PageProblem | undefined;
  /** How many the site says the video has, replies counted, where its first read said. */
  readonly siteCount: number | undefined;
};

export type CommentsRead = Read<CommentsData> & {
  readonly showMore: (() => void) | undefined;
  readonly loadingMore: boolean;
  /** Reads the comments again from the first. */
  readonly tryAgain: () => void;
};

/**
 * The comments on the video's page at `page` in `order`, the first of them
 * and, on request, the rest. Nothing is asked until `opened` counts the
 * person asking, since each read is a request to the site; each time they
 * ask again, the comments are read afresh, none kept from before.
 */
export function useCommentsRead(
  page: string,
  order: "top" | "newest",
  opened: number | undefined,
): CommentsRead {
  const s = useStore();
  const [tries, setTries] = useState(0);
  const thing = opened === undefined ? undefined : `${opened} ${order} ${page}`;
  const l = useListing<Comment, CommentsData>(
    `${tries} ${thing}`,
    thing,
    async () => {
      const c = await s.comments(page, order);
      return {
        rows: c.comments,
        next: c.next,
        more: undefined,
        problem: c.problem,
        siteCount: c.siteCount,
      };
    },
    async (after) => {
      const c = await s.comments(page, order, after);
      return { rows: c.comments, next: c.next, problem: c.problem };
    },
  );
  return {
    ...l.read,
    showMore: l.showMore,
    loadingMore: l.loadingMore,
    tryAgain: () => setTries((n) => n + 1),
  };
}

/**
 * What the core recognizes `address` as, such as `watch`, and the page's
 * canonical address, asked with no request to the site; none for no
 * address, until it answers, or where it has no page.
 */
export function usePageKind(
  address: string | undefined,
): { readonly kind: string; readonly canonical: string } | undefined {
  const s = useStore();
  const [got, setGot] = useState<{
    readonly address: string;
    readonly page: { readonly kind: string; readonly canonical: string } | undefined;
  }>();
  useEffect(() => {
    if (address === undefined) return;
    let live = true;
    s.sitePage(address, { recognize: true }).then(
      (p) =>
        live &&
        setGot({
          address,
          page:
            p.viewable && p.kind !== undefined
              ? { kind: p.kind, canonical: p.canonical ?? address }
              : undefined,
        }),
      () => live && setGot({ address, page: undefined }),
    );
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `s` changes with every record; the answer depends on the address alone
  }, [address]);
  return got !== undefined && got.address === address ? got.page : undefined;
}

/**
 * Calls `reread` as each task given to the answer is looked up: the core
 * matches a row to a task by its item, which a task has only from its
 * look-up, so a read before it would show the row as before. A task that
 * ends unlooked-up changes no row.
 */
export function useRereadOnLookUp(reread: () => void) {
  const s = useStore();
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (waiting.size === 0) return;
    const byId = new Map<string, (typeof s.tasks)[number]>(s.tasks.map((t) => [t.ref.id, t]));
    const looked: Array<string> = [];
    const settled: Array<string> = [];
    for (const id of waiting) {
      const t = byId.get(id);
      if (t?.item !== undefined) looked.push(id);
      else if (t && ["done", "failed", "cancelled"].includes(t.state._tag)) settled.push(id);
    }
    if (looked.length + settled.length === 0) return;
    setWaiting(
      (w) => new Set([...w].filter((id) => !looked.includes(id) && !settled.includes(id))),
    );
    if (looked.length) reread();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `reread` reads the rows shown whichever render made it
  }, [s.tasks, waiting]);
  return (tasks: ReadonlyArray<string>) =>
    tasks.length && setWaiting((w) => new Set([...w, ...tasks]));
}

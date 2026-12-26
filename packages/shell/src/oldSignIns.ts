// The desktop app's side of bringing over the sign-ins made in old
// Arroxy's Explore: once the person said yes, the core's `import` record
// waits for this app, which copies them into Explore and says how it ended
// (ARCHITECTURE.md, Updates, "The import from old Arroxy waits for the
// user's answer").

import { read } from "@arroxy/contract/decode";
import { ImportRecord } from "@arroxy/contract/records";
import type { OldUnread } from "@arroxy/os/oldExplore";

/** What `oldSignIns` needs of Explore: to push its jar, and to take the old cookies. */
export interface TakesOld {
  /** Runs a copy, whole, while nothing clears Explore's data. */
  readonly copying: <A>(copy: () => Promise<A>) => Promise<A>;
  /** Rejects where the core couldn't be told. */
  readonly push: () => Promise<void>;
  readonly take: (from: string, keep: ReadonlyArray<string>) => Promise<OldUnread | undefined>;
  /**
   * The hosts a copy cut short left alone, kept over a restart for the next
   * one: once some of an account's cookies are in, the core takes it for one
   * signed in here, and the rest would stay out.  `spare` rejects where they
   * couldn't be kept, so no copy starts without them.
   */
  readonly spared: () => ReadonlyArray<string> | undefined;
  readonly spare: (hosts: ReadonlyArray<string> | undefined) => Promise<void>;
}

// How long until a copy that couldn't finish is made again: nothing tells
// when old Arroxy, which on Windows holds its cookies locked while it runs,
// quits.
const RETRY = 30_000;

// Whether the queue's record says the sign-ins wait to be copied: the
// notice that accounts for the import stands while they do.  Asked first,
// since the import's own record is costly to read and the queue's changes
// all the time.
const waits = (queue: unknown) =>
  ((queue as { readonly notices?: ReadonlyArray<unknown> }).notices ?? []).some(
    (n) =>
      (
        n as {
          readonly params?: {
            readonly imported?: { readonly signIns?: { readonly state?: unknown } };
          };
        }
      ).params?.imported?.signIns?.state === "waiting",
  );

/**
 * Looks as a session with the core (`call`) opens and once more `RETRY`
 * on, then follows the queue's record, each one given to `queue`, and
 * copies the sign-ins whenever they wait, one copy at a time.  A copy that
 * found the old cookies locked, or didn't reach the core, is made again
 * `RETRY` on, or by the next session; one that can't be read ends the wait,
 * with why.  `stop` ends it with the session.
 */
export const oldSignIns = (opts: {
  readonly call: (method: string, payload: unknown) => Promise<unknown>;
  readonly explore: TakesOld;
}) => {
  const { call, explore } = opts;
  let copying = false;
  // Asked for while a look was under way, which may have read the record before the yes.
  let more = false;
  let stopped = false;
  let retry: NodeJS.Timeout | undefined;
  const waiting = async () => {
    const record = (await call("get", { ref: { _tag: "import" } })) as { _tag?: unknown };
    if (record._tag !== "import") return undefined;
    const s = read(ImportRecord, record).groups.find((g) => g.signIns !== undefined)?.signIns;
    return s?.state === "waiting" && s.from !== undefined
      ? { from: s.from, keep: s.keep ?? [] }
      : undefined;
  };
  // Answers whether it is to be made again later.
  const once = async (): Promise<boolean> =>
    (await waiting()) !== undefined && explore.copying(copyNow);
  const copyNow = async (): Promise<boolean> => {
    // The core works `keep` out from Explore's jar as it holds it.
    await explore.push();
    const signIns = await waiting();
    if (signIns === undefined) return false;
    const cutShort = explore.spared();
    const keep = cutShort ?? signIns.keep;
    if (cutShort === undefined) await explore.spare(keep);
    const why = await explore.take(signIns.from, keep);
    // Unread, it set no cookie.  An earlier copy's hosts go too: until the
    // next try, however late, the person may sign in to another account.
    if (why !== undefined) await explore.spare(undefined);
    if (why === "locked") return true;
    await call("edit", {
      batch: [
        {
          ref: { _tag: "import" },
          patch: {
            signIns: why === undefined ? { copied: true, spared: keep } : { failed: why },
          },
        },
      ],
    });
    if (why === undefined) await explore.spare(undefined);
    return false;
  };
  const copy = async () => {
    if (copying) return void (more = true);
    copying = true;
    let again = false;
    do {
      more = false;
      again = await once().catch((e: unknown) => {
        console.error("old Arroxy's sign-ins:", e);
        return true;
      });
    } while (more && !again && !stopped);
    copying = false;
    if (again && !stopped)
      retry ??= setTimeout(() => {
        retry = undefined;
        void copy();
      }, RETRY);
  };
  // A person may have dismissed the notice `waits` reads; and the core has a
  // copy that failed made again only a moment after its start.
  void copy();
  const second = setTimeout(() => void copy(), RETRY);
  return {
    queue: (record: unknown) => {
      if (waits(record) && retry === undefined) void copy();
    },
    stop: () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(second);
    },
  };
};

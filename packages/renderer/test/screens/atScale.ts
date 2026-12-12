// The queue at scale (dev scenario `queue-at-scale`): about 150 downloads
// over eight fixture sites, each site's in a trouble of its own, as its
// journeys read them, through the window and through the contract.
import type { Page } from "playwright";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";

// oxlint-disable-next-line typescript/no-explicit-any -- the contract's records, read as JSON
type Rec = any;

/**
 * Whether this run skips the journeys on the scenario: on Windows, whose
 * gate runner is the slowest, where at about 300 downloads building them
 * alone took each journey past 40% of its limit.  What they check (how troubles group, their
 * fixes, how many actions a job takes, the words) doesn't depend on the OS,
 * and the other screens tests cover Edge and the Windows daemon.
 */
export const skipAtScale = process.platform === "win32";

/** The Downloads list. */
export const downloads = (page: Page) => page.getByRole("grid", { name: "Downloads" });

/**
 * The rows that each stand for the downloads one trouble holds: those with
 * a chevron that shows them.
 */
export const troubleRows = (page: Page) =>
  downloads(page)
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: /^(Show|Hide) these downloads$/ }) });

/** The trouble row whose words say `words`. */
export const troubleRow = (page: Page, words: string | RegExp) =>
  troubleRows(page).filter({ hasText: words });

/** The Needs you heading's Retry all failed, which says how many failed downloads it retries. */
export const retryFailed = (page: Page) =>
  downloads(page).getByRole("button", { name: /^Retry\b.*\bfailed\b/ });

const withCore = <A>(data: string, f: (c: Rec) => Effect.Effect<A, unknown, never>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        return yield* f(yield* connect(data, "cli"));
      }),
    ),
  );

/** The troubles the queue's record counts now: each one's key, count and the set of its tasks. */
export const troubles = (data: string): Promise<ReadonlyArray<Rec>> =>
  withCore(data, (c) =>
    Effect.map(
      c.call("get", { ref: { _tag: "queue" } }) as Effect.Effect<Rec>,
      (q) => q.troubles ?? [],
    ),
  );

/** The ids of the tasks the queue's trouble with this code holds now. */
export const troubleIds = async (data: string, code: string): Promise<ReadonlyArray<string>> => {
  const all = await troubles(data);
  const t = all.find((x) => x.key.trouble.code === code);
  if (t === undefined)
    throw new Error(`No trouble ${code} among ${JSON.stringify(all.map((x) => x.key))}`);
  return withCore(data, (c) =>
    Effect.map(c.call("find", { of: t.of }) as Effect.Effect<Rec>, (r) =>
      (r.records as ReadonlyArray<Rec>).map((x) => String(x.ref.id)),
    ),
  );
};

/**
 * The records of tasks `ids` once `ok` holds of each of them, as a watch of
 * them reports them; rejects after 10 s, as the window's waits do
 * (window.ts), naming each task `ok` doesn't hold of yet and its state.
 */
export const untilEach = (
  data: string,
  ids: ReadonlyArray<string>,
  ok: (task: Rec) => boolean,
  what: string,
): Promise<ReadonlyArray<Rec>> => {
  let latest = new Map<string, Rec>();
  return withCore(data, (c) =>
    (c.watch({ of: { _tag: "task", where: { ids } } }) as Stream.Stream<Rec, unknown>).pipe(
      Stream.filter((e) => e._tag === "record"),
      Stream.map((e) => (latest = new Map(latest).set(String(e.record.ref.id), e.record))),
      Stream.filter((m) => m.size === ids.length && [...m.values()].every(ok)),
      Stream.runHead,
      Effect.map((m) => [...(m._tag === "Some" ? m.value : latest).values()]),
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => {
          const not = ids.filter((id) => !latest.has(id) || !ok(latest.get(id)));
          return Effect.fail(
            new Error(
              `${not.length} of ${ids.length} tasks are not yet ${what}: ${not
                .slice(0, 5)
                .map(
                  (id) =>
                    `${id} ${JSON.stringify(latest.get(id)?.state)} epoch ${latest.get(id)?.epoch}`,
                )
                .join("; ")}`,
            ),
          );
        },
      }),
    ),
  );
};

/** The hold a task's record waits on, if it waits on one. */
export const holdOf = (t: Rec): Rec =>
  t.state?.wait?._tag === "held" ? t.state.wait.hold : undefined;

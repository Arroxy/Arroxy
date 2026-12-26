// How many downloads a write started again, or a Remove left where they were,
// which the window says after it.
import type { Action, WriteReport } from "@/store";

/**
 * How many tasks a write retried, as its report counts them: each item of
 * `a`'s call that retries (`patch.retry`), such as Retry, a tool's fix or
 * a trouble's fix on its whole set, by the tasks its report says it changed.
 * Making finished downloads again (`patch.rework`) is no retry.
 */
export const retriedBy = (a: Action, r: WriteReport | undefined): number => {
  const batch =
    (a.call as { readonly batch?: ReadonlyArray<{ readonly patch?: unknown }> } | undefined)
      ?.batch ?? [];
  return batch.reduce((n, item, i) => {
    const p = item.patch as { readonly retry?: unknown; readonly rework?: unknown } | undefined;
    return p?.retry === true && p.rework === undefined
      ? n + (r?.results[i]?.reach.tasks.count ?? 0)
      : n;
  }, 0);
};

/**
 * How many downloads a Remove that took others left in the list, as ones
 * started again since the set was read; one already gone isn't left.
 */
export const leftBy = (a: Action, r: WriteReport | undefined): number =>
  a.code !== "remove"
    ? 0
    : (r?.results ?? [])
        .flatMap((k) => k.skipped)
        .reduce((n, k) => (k.code === "not_found" ? n : n + (k.count ?? 1)), 0);

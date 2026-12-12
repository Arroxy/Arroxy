// How many downloads a write started again, which the window says after it.
import type { Action, WriteReport } from "@/store";

/**
 * How many tasks a write retried, as its report counts them: each item of
 * `a`'s call that retries (`patch.retry`), such as Retry, a tool's fix or
 * a trouble's fix on its whole set, by the tasks its report says it changed.
 */
export const retriedBy = (a: Action, r: WriteReport | undefined): number => {
  const batch =
    (a.call as { readonly batch?: ReadonlyArray<{ readonly patch?: unknown }> } | undefined)
      ?.batch ?? [];
  return batch.reduce(
    (n, item, i) =>
      (item.patch as { readonly retry?: unknown } | undefined)?.retry === true
        ? n + (r?.results[i]?.reach.tasks.count ?? 0)
        : n,
    0,
  );
};

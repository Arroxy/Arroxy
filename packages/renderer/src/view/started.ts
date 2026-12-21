// What a Download's write started, as the core reports it: a Download the
// core took is a write it didn't refuse, and one that covers no task, such
// as a list whose look-up failed or a link already in Downloads, it refuses,
// its skips saying why.
import type { WriteReport } from "@/store";

/** Whether a Download's write started or added any download: every item the core answered, none refused. */
export const startedAny = (r: WriteReport | undefined): boolean =>
  (r?.results ?? []).length > 0 && r!.results.every((q) => q.outcome !== "refused");

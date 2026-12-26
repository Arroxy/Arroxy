// What a Download's write started, as the core reports it: a Download the
// core took is a write it didn't refuse, and one that covers no task, such
// as a list whose look-up failed or a link already in Downloads, it refuses,
// its skips saying why.
import type { WriteReport } from "@/store";

/** Whether a Download's write started or added any download: every item the core answered, none refused. */
export const startedAny = (r: WriteReport | undefined): boolean =>
  (r?.results ?? []).length > 0 && r!.results.every((q) => q.outcome !== "refused");

/**
 * The downloads of Downloads that were taken and yet start nothing, none of
 * their links left out: each one's look-up failed as it was pressed. None
 * where any starts, or the core doesn't say.
 */
export const takenForNothing = (
  rs: ReadonlyArray<WriteReport | undefined>,
): ReadonlyArray<string> => {
  const results = rs.flatMap((r) => r?.results ?? []);
  const nothing = results.every((q) =>
    q.notices.some((n) => {
      const p = n.params as { count?: number; known?: boolean; leftOut?: number } | undefined;
      return n.code === "paste_downloading" && p?.known === true && !p.count && !p.leftOut;
    }),
  );
  return nothing
    ? results.flatMap((q) => {
        const of = q.reach.tasks.of as {
          readonly where?: { readonly ids?: ReadonlyArray<string> };
        };
        return of.where?.ids ?? [];
      })
    : [];
};

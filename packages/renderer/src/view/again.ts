// Add it again (ARCHITECTURE.md, Contract and handshake, "An add of a link
// the verdict calls already in Downloads asks first"): the core leaves such a link out of a Download
// with the skip `in_downloads`, its `copy` the task in Downloads, unless the call
// says `again`. A client shows that copy, or sends the same call with
// `again`; it never decides which link is a copy.
import type { Action, Fill, Task, Toast, WriteReport } from "@/store";

type Skips = WriteReport["results"][number]["skipped"];

/** The tasks in Downloads the `in_downloads` skips of a write, or of an add (`skipped`), name as their `copy`, each once. */
export const inDownloadsOf = (
  r: (WriteReport & { readonly skipped?: Skips }) | undefined,
): ReadonlyArray<Task["ref"]["id"]> => [
  ...new Set(
    [...(r?.results ?? []).flatMap((q) => q.skipped), ...(r?.skipped ?? [])].flatMap((k) =>
      k.code === "in_downloads" && k.copy?._tag === "task"
        ? [(k.copy as { readonly id: Task["ref"]["id"] }).id]
        : [],
    ),
  ),
];

/**
 * The fills that make `a`'s call add again (contract `again`): on each
 * accept of an edit's batch, as a look-up's Download carries it, or on an
 * add itself; none for a call that has neither, which can't be added again.
 */
export const againFills = (a: Action): ReadonlyArray<Fill> => {
  const call = a.call as {
    readonly _tag?: string;
    readonly batch?: ReadonlyArray<{ readonly patch?: { readonly accept?: unknown } }>;
  };
  if (call._tag === "add") return [{ at: ["again"], value: true }];
  if (call._tag !== "edit") return [];
  return (call.batch ?? []).flatMap((b, i) =>
    b.patch?.accept === undefined
      ? []
      : [{ at: ["batch", i, "patch", "accept", "again"], value: true }],
  );
};

/**
 * The toast for a write the core left as it was because it would download
 * again a video a task in Downloads makes: Show opens that copy (`show`), and
 * the core's own Download again, where it offers one, makes it all the same.
 * None for any other report.
 */
export const inDownloadsToast = (
  r: WriteReport | undefined,
  show: (task: Task["ref"]["id"]) => void,
): Omit<Toast, "id"> | undefined => {
  // Only what wasn't made at all, which the toast says was not changed.
  const refused = (r?.results ?? []).filter((q) => q.outcome === "refused");
  const of = inDownloadsOf(r && { ...r, results: refused })[0];
  if (of === undefined) return undefined;
  const again = refused
    .flatMap((k) => k.actions ?? [])
    .filter((a) => a.code === "download_again" || a.code === "download_again_paused");
  return { key: "toast.inDownloads", show: () => show(of), actions: again };
};

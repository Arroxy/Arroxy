// Where a download is at its site.
import type { Task } from "@/store";

/** A download's link at its site: its item's own once looked up, else the link it was added from; none for a file. */
export const siteLinkOf = (t: Task): string | undefined =>
  t.summary?.link ?? (t.input._tag === "link" ? t.input.url : undefined);

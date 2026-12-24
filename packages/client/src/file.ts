// What a client says of a download whose link leads straight to a file, a
// disk image or a PDF say: its sort, its size and where it is from, and that
// the profile in use wasn't made for it.

import { bytesText } from "./status.ts";
import { codeKey, type Translate } from "./text.ts";

/** The parts of a task's record these words read, as any client holds it. */
export interface FileTask {
  readonly summary?: { readonly sort?: string | undefined; readonly link: string } | undefined;
  readonly resolved?: { readonly [choice: string]: unknown };
  readonly offer?:
    | { readonly parts: ReadonlyArray<{ readonly size?: number | undefined }> }
    | undefined;
}

/** A link's host as a person reads it; none for a text that is no link. */
export const hostOf = (link: string): string | undefined => {
  const host = URL.parse(link)?.hostname.replace(/^www\./, "");
  return host === "" ? undefined : host;
};

/** "Disk image", in the client's language; a sort a newer core sends reads as any file. */
export const sortText = (t: Translate, sort: string): string =>
  t(codeKey("value", `FileSort.${sort}`), {
    defaultValue: t(codeKey("value", "FileSort.other"), { defaultValue: sort }),
  });

/**
 * What a file is, in order: its sort, its size once known, its host.
 * Undefined for a download that is no file of its link's own.
 */
export const fileFacts = (
  x: Parameters<typeof bytesText>[0],
  task: FileTask,
): ReadonlyArray<string> | undefined => {
  const { summary, offer } = task;
  if (summary?.sort === undefined) return undefined;
  const size = offer?.parts[0]?.size;
  const host = hostOf(summary.link);
  return [
    sortText(x.t, summary.sort),
    ...(size === undefined ? [] : [bytesText(x, size, false)]),
    ...(host === undefined ? [] : [host]),
  ];
};

/**
 * Whether the profile a file's download reads was made for something else, so
 * its kind, its folder and its names don't act on the file.
 */
export const profileUnused = (task: FileTask): boolean => {
  const kind = task.resolved?.["kind"] as
    | { readonly layer?: string; readonly inactive?: { readonly code?: string } }
    | undefined;
  return (
    task.summary?.sort !== undefined &&
    kind?.layer === "profile" &&
    kind.inactive?.code === "not_for_kind"
  );
};

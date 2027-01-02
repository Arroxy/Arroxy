// Which of the browser's own downloads are offered to Arroxy, and what the
// browser says of their files.  Whether Arroxy then finds the same file is the
// core's to say; what comes of that is in `takeover.ts`.
//
// Callers can rely on:
// - **What isn't sure stays with the browser:** an unknown size, a page that
//   doesn't say how it was reached.
// - **A file is whole only as the browser says so, at the size it began with,
//   and while it is there:** a page in its place is done too, under the file's own
//   name, and so is a file that a virus check took away.

import type { Item } from "../browser.ts";
import type { BigFiles } from "../kinds.ts";
import { isIn } from "./settings.ts";

/** The last address the browser was led to, which Firefox's family says as the only one. */
export const lastOf = (i: Item): string => i.finalUrl ?? i.url;
const addressOf = (x: string | null | undefined) => {
  const u = URL.parse(x ?? "");
  return u && /^https?:$/.test(u.protocol) ? u : undefined;
};

/**
 * Whether the browser's download `i` may go to Arroxy, by what the browser
 * says of it now.  `later`: it doesn't know the file's name or size yet.
 */
export const mayTake = (i: Item, s: BigFiles): "yes" | "no" | "later" => {
  const links = [i.url, lastOf(i)].map(addressOf);
  const page = addressOf(i.referrer);
  if (
    !s.on ||
    i.state !== "in_progress" ||
    i.paused ||
    i.incognito !== false ||
    i.byExtensionId !== undefined ||
    i.danger !== "safe" ||
    // A file of the browser's own making (`blob:`, `data:`) has no address to ask.
    links.some((l) => l === undefined) ||
    // Sent without encryption it goes over only from a page that had none: one
    // with encryption hides itself from such a link, so no page says nothing.
    (links.some((l) => l?.protocol === "http:") && page?.protocol !== "http:") ||
    [...links, page].some((u) => u !== undefined && isIn(s.not, u.hostname)) ||
    /^text\/html\b/i.test(i.mime ?? "")
  )
    return "no";
  // Chrome's family says 0 for a size it doesn't know, Firefox's -1, at first always.
  if (!i.filename || !(i.totalBytes > 0)) return "later";
  return i.totalBytes >= s.from && i.bytesReceived * 2 <= i.totalBytes ? "yes" : "no";
};

/**
 * How the browser's download `i` of a file of `size` bytes stands.  `waits`: the
 * person paused it, or this extension.  `broken`: it ended halfway and may go on;
 * `gone`: it can't, something of another size came, its file was taken away, or the browser has it no more.
 */
export const standsAs = (
  i: Item | undefined,
  size: number,
): "whole" | "goes" | "waits" | "broken" | "cancelled" | "gone" => {
  // Below 0 it isn't known.
  const isOther = (n: number | undefined) => n !== undefined && n >= 0 && n !== size;
  if (!i) return "gone";
  if (i.state === "interrupted" && i.error === "USER_CANCELED")
    return i.canResume === true ? "waits" : "cancelled";
  if (i.state === "complete")
    return i.totalBytes === size && !isOther(i.fileSize) && i.exists !== false ? "whole" : "gone";
  if (i.state === "interrupted") return i.canResume === true ? "broken" : "gone";
  return i.paused ? "waits" : "goes";
};

/** The ending of the file's name, as the browser saves it; none where it has none that could be one. */
export const endingOf = (i: Item): string | undefined =>
  /[^.\\/]\.([a-z0-9]{1,16})$/i.exec(i.filename)?.[1];

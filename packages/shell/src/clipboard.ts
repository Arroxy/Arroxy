// The clipboard watch, as the shell keeps it while the device's preference
// has it on: it reads the clipboard when the window gains focus, which is
// when a link copied in another app comes back with the person, and offers
// the window's page each new copy that is nothing but links
// (`copiedLinks`).  It never adds or looks up: the page shows the
// links by its link box, for the person to take.  Text that isn't links never leaves the shell.
// Plain Node, so tests run it without Electron.

import { copiedLinks } from "@arroxy/client/links";

/** What the watch reads and tells. */
export interface ClipboardHost {
  /** The clipboard's text now. */
  readonly read: () => Promise<string>;
  /** Whether the window has focus now. */
  readonly focused: () => boolean;
  /** Hands the window's page the links a new copy holds. */
  readonly offer: (links: ReadonlyArray<string>) => void;
}

/**
 * The watch.  `use` follows the preference; `load` is the window's page
 * loading, `listen` that page starting to listen, `focus` the window
 * gaining focus.  Each page is offered a copy once, until the watch turns
 * on again: the one there as the watch turns on or the page loads, if the
 * window has focus then, else at its next focus, and each new one after.
 * A copy read before the page listens waits for it.  Each resolves once
 * its read is done.
 */
export const clipboardWatch = (host: ClipboardHost) => {
  let on = false;
  // The last text read, links or not; undefined offers whatever is there.
  let seen: string | undefined;
  // Whether the page has listened since it loaded.
  let heard = false;
  // The links read before the page listened.
  let missed: ReadonlyArray<string> | undefined;
  // Counts reads begun, so only the latest one counts.
  let reads = 0;
  const look = async () => {
    if (!on) return;
    const n = ++reads;
    // A read that fails reads as no new copy.
    const text = await host.read().catch(() => seen);
    // Turned off meanwhile, or a later read supersedes this one.
    if (!on || n !== reads || text === undefined || text === seen) return;
    seen = text;
    const links = copiedLinks(text);
    if (links.length === 0) return;
    if (heard) host.offer(links);
    else missed = links;
  };
  const afresh = async () => {
    seen = undefined;
    if (host.focused()) await look();
  };
  return {
    use: async (want: boolean) => {
      if (want === on) return;
      on = want;
      if (!want) missed = undefined;
      await afresh();
    },
    load: async () => {
      heard = false;
      missed = undefined;
      await afresh();
    },
    listen: () => {
      heard = true;
      if (missed !== undefined) host.offer(missed);
      missed = undefined;
    },
    focus: look,
  };
};

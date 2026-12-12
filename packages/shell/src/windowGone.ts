// The window's page process ending, which no part of the page sees: a
// crash of the process itself, the OS killing it for memory, a GPU fault
// that takes it down.  It reaches the core's diagnostics as the shell's
// crash, as a crash the page catches does (core, crashes.ts), so a person's
// report says the window died and why.  The window then loads its page
// again, so it isn't left blank, but at most once in `AGAIN_MS`, so a page
// that dies on every load doesn't reload without end; a reload held back,
// and one after Chromium ended a hidden window's page to free memory, waits
// for the window to be shown, which a person's own way back to it is.
import type { RenderProcessGoneDetails } from "electron";

const AGAIN_MS = 60_000;

/**
 * What the shell does when the window's page process ends and when the
 * window is shown.  `report` tells the core of the crash; with no core to
 * tell, the crash is lost, as the core keeps crashes only in memory.  While
 * the app quits, the page ending is part of it: neither reported nor
 * reloaded.  So is a clean exit, as when the window closes.
 */
export const windowGone = (o: {
  readonly report: (crash: { readonly message: string; readonly part: string }) => unknown;
  readonly reload: () => void;
  readonly now: () => number;
  readonly quitting: () => boolean;
  readonly visible: () => boolean;
}) => {
  let reloaded = -Infinity;
  // A reload held back until the window is shown.
  let owed = false;
  const reload = () => {
    owed = false;
    reloaded = o.now();
    o.reload();
  };
  return {
    gone: (d: Pick<RenderProcessGoneDetails, "reason" | "exitCode">) => {
      if (d.reason === "clean-exit" || o.quitting()) return;
      void Promise.resolve()
        .then(() =>
          o.report({
            message: `The window's page process ended: ${d.reason}, code ${d.exitCode}`,
            part: "process",
          }),
        )
        .catch(() => undefined);
      if ((d.reason === "memory-eviction" && !o.visible()) || o.now() - reloaded < AGAIN_MS)
        owed = true;
      else reload();
    },
    shown: () => {
      if (owed && !o.quitting()) reload();
    },
  };
};

// Moves a dev scenario's desktop app to where its snapshot shows (`Shows`,
// packages/dev/src/build.ts): the app is opened with a debugging port, and
// this reaches its window through it and runs `show` (sheet.ts) on it, the
// one way a window is moved to a `Shows`, as the snapshots do.

import { type Browser, chromium, type Page } from "playwright";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import type { Shows } from "@arroxy/dev/build";
import { show } from "./sheet.ts";

/** How long the app has to start and show its window. */
const WAIT = 60_000;
const EVERY = 250;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * The app's own window, the page of `origin`, once it has one as the app
 * starts: its port may not listen yet, and its window may not have loaded; its
 * other pages (Explore's) are not it. Undefined when `gone` settles first;
 * rejects when it takes longer than `wait`.
 */
const windowOf = async (
  port: number,
  origin: string,
  gone: Promise<unknown>,
  wait: number,
): Promise<{ browser: Browser; page: Page } | undefined> => {
  let ended = false;
  void gone.then(() => (ended = true));
  const until = Date.now() + wait;
  let last = "its window didn't show";
  while (!ended && Date.now() < until) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${String(port)}`);
      const page = browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith(origin));
      if (page !== undefined) return { browser, page };
      await browser.close();
    } catch (e) {
      // Not listening yet, or not attachable: kept, to say if it never is.
      last = e instanceof Error ? (e.message.split("\n")[0] ?? last) : String(e);
    }
    await pause(EVERY);
  }
  if (ended) return undefined;
  throw new Error(`${last}, in ${String(Math.round(wait / 1000))} s`);
};

/**
 * Shows `where` in the window of the app opened with debugging port `port`.
 * `gone` settles when that app's process ends before it shows a window, as a
 * second launch does that hands over to the app already open: it is left as
 * it is. Rejects with why when the window can't be moved there. `origin` is
 * the app's window's, as the app serves it.
 */
export const showInApp = async (
  port: number,
  where: Shows,
  gone: Promise<unknown>,
  { origin = RENDERER_ORIGIN, wait = WAIT }: { origin?: string; wait?: number } = {},
): Promise<void> => {
  const found = await windowOf(port, origin, gone, wait);
  if (found === undefined) return;
  try {
    await show(found.page, where);
  } finally {
    // Closing a connection over the debugging port leaves the app running.
    await found.browser.close();
  }
};

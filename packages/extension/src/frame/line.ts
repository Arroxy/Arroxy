// The line from one of the extension's own pages to the background, which the
// browser may stop at any moment: it opens again by itself, and the page goes
// on with what it knew.

import { browser, type Port } from "../browser.ts";
import type { Ask, OwnKind, Told } from "../kinds.ts";

/** How soon a line that broke is opened again. */
const AGAIN_MS = 250;

/**
 * Opens the line of a frame in a page, which shows `key`, its one-time key,
 * or of a window of ours, whose `key` says what it is for.  `hear` is told all
 * that is known, each time something changes; `ended`, that this page is over.
 */
export const openLine = (
  name: "frame" | OwnKind,
  key: string,
  hear: (now: Told, news: Told) => void,
  ended: () => void = () => {},
) => {
  let port: Port | undefined;
  let token: string | undefined = name === "frame" ? undefined : key;
  let now: Told = {};
  const open = () => {
    try {
      port = browser.runtime.connect({ name });
    } catch {
      // The extension was loaded anew: another one's pages take over.
      return ended();
    }
    port.onMessage.addListener((m) => {
      const news = m as Told;
      token = news.token ?? token;
      now = { ...now, ...news };
      hear(now, news);
    });
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError;
      port = undefined;
      // Turned away before it was told anything: its key was no good.
      if (token === undefined) return ended();
      setTimeout(open, AGAIN_MS);
    });
    port.postMessage({ is: "key", key: token ?? key } satisfies Ask);
  };
  open();
  return (m: Ask): void => {
    try {
      port?.postMessage(m);
    } catch {
      // It opens again by itself; what was pressed as it broke is pressed anew.
    }
  };
};

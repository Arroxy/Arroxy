// The download the app's window is opened at, as a start of the app names it
// (`AT_DOWNLOAD`): a press in a browser opens Arroxy where it speaks of one.
// Plain Node, so tests run it without Electron.

import { AT_DOWNLOAD, isDownloadId } from "@arroxy/client/node/connect";

/**
 * Hands the window's page the download that `asks`, a start's arguments, names
 * last: at once, or as a page that is still loading starts to listen
 * (`listen`).  `load`: the window loads a page, which has yet to listen.
 */
export const atDownload = (tell: (task: string) => void) => {
  let task: string | undefined;
  let hears = false;
  const hand = () => {
    if (!hears || task === undefined) return;
    tell(task);
    task = undefined;
  };
  return {
    asks: (argv: ReadonlyArray<string>): void => {
      const named = argv.find((a) => a.startsWith(AT_DOWNLOAD))?.slice(AT_DOWNLOAD.length);
      if (named === undefined || !isDownloadId(named)) return;
      task = named;
      hand();
    },
    listen: (): void => {
      hears = true;
      hand();
    },
    load: (): void => {
      hears = false;
    },
  };
};

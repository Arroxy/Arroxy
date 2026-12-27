import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import type { ElectronApplication, Page } from "playwright";

/**
 * The app's own window, once it has begun loading the renderer, in place of
 * Playwright's `firstWindow()`.  Windows also has a hidden window, which hears
 * the end of the OS session (`quitOnSessionEnd`, main.ts).  It loads nothing
 * but the blank page journey.preload.cjs gives it, and may be reported first.
 *
 * The app's main process knows the window by the renderer's address by then
 * too, so a journey may look it up there at once.
 */
export const rendererPage = (app: ElectronApplication) =>
  new Promise<Page>((resolve, reject) => {
    const look = (p: Page) =>
      void p
        .waitForURL((u) => u.href.startsWith(RENDERER_ORIGIN), { timeout: 0, waitUntil: "commit" })
        .then(
          () => knownInMain(app).then(() => resolve(p), reject),
          // A window that closed, or the app that ended, before it loaded the renderer.
          () => {},
        );
    app.on("window", look);
    app.once("close", () => reject(new Error("The app ended before its window loaded")));
    for (const p of app.windows()) look(p);
  });

// `getURL()` is empty until the window's "did-navigate", and Playwright may
// report the page a moment before it.
const knownInMain = (app: ElectronApplication) =>
  app.evaluate(
    ({ BrowserWindow }, origin) =>
      new Promise<void>((known) => {
        const look = () => {
          const all = BrowserWindow.getAllWindows();
          if (all.some((w) => w.webContents.getURL().startsWith(origin))) known();
        };
        for (const w of BrowserWindow.getAllWindows()) w.webContents.on("did-navigate", look);
        look();
      }),
    RENDERER_ORIGIN,
  );

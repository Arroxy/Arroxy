// A made-up page in a browser without a window, for the tests of what the
// extension's script reads and does there, without the rest of the extension.

import path from "node:path";
import type { Page } from "playwright";
import { build } from "vite";

/** One of the scripts beside this file, as a page runs it; what it exports goes by `name` there. */
export const scriptOf = async (file: string, name: string): Promise<string> => {
  const made = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      minify: false,
      target: "esnext",
      lib: { entry: path.join(import.meta.dirname, file), formats: ["iife"], name },
    },
  });
  const [first] = [made].flat();
  const chunk = first && "output" in first ? first.output[0] : undefined;
  if (!chunk) throw new Error("the page's script wasn't built");
  return chunk.code;
};

const STYLE =
  "body{margin:0;font:14px sans-serif}video,iframe{display:block;border:0;background:#246}";
/** Opens `url` as this page.  Nothing is asked of any site, and its files are missing, but for pictures (`.svg`). */
export const openMade = async (
  page: Page,
  made: {
    readonly url: string;
    readonly head?: string;
    readonly css?: string;
    readonly body: string;
  },
): Promise<void> => {
  await page.route(/./, (route) => {
    const asked = route.request();
    if (asked.url().endsWith(".svg"))
      return route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"/>`,
      });
    if (!asked.isNavigationRequest()) return route.fulfill({ status: 404, body: "" });
    const body =
      asked.frame().parentFrame() === null
        ? `<!doctype html><title>The page</title>${made.head ?? ""}<style>${STYLE}${made.css ?? ""}</style><body>${made.body}`
        : "<p>A frame";
    return route.fulfill({ contentType: "text/html", body });
  });
  await page.goto(made.url, {
    waitUntil: made.body.includes(".svg") ? "load" : "domcontentloaded",
  });
};

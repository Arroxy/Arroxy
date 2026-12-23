// A shot of the app in the frame its system draws around a window
// (window-frame.html), on nothing, as PNG.

import * as fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import type { Rect, Scheme, Size } from "./shots.ts";

/** Room around what a picture is about, inside its light. */
const PAD = 14;

/** The side of the window its buttons are on: on a Mac in a right-to-left language, the right. */
export type Side = "left" | "right";

/** The room macOS tells the page its buttons take of the top row, where packages/shell/src/buttons.ts puts them. */
export const BUTTONS = { width: 88, height: 48 } as const;

const NO_SHADOW = ".window { box-shadow: none }";

/**
 * `png`, a shot of the whole window at `size`, framed for `scheme` at `scale`
 * times its pixels, its buttons on `side`: with the `shadow` the system casts and room for it, or
 * just the window, for a page that casts its own.  With `lit`, a part of the
 * shot, the window around it is dimmed, softly from its edge, and stays
 * readable.
 */
export const framed = async (
  b: Browser,
  png: Buffer,
  scheme: Scheme,
  {
    size,
    scale,
    shadow,
    side,
    lit,
  }: {
    readonly size: Size;
    readonly scale: number;
    readonly shadow: boolean;
    readonly side: Side;
    readonly lit?: Rect;
  },
): Promise<Buffer> => {
  const html = fs
    .readFileSync(path.join(import.meta.dirname, "window-frame.html"), "utf8")
    .replaceAll("{{SCHEME}}", scheme)
    .replaceAll("{{WIDTH}}", String(size.width))
    .replace("{{SIDE}}", side)
    .replace("{{SHOT}}", `data:image/png;base64,${png.toString("base64")}`)
    .replace("{{LIT}}", lit === undefined ? "" : '<div class="lit"></div>');
  const context = await b.newContext({
    viewport: { width: size.width + 200, height: size.height + 200 },
    deviceScaleFactor: scale,
  });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    await page.evaluate(
      async ([r, pad]) => {
        await Promise.all([...document.images].map((i) => i.decode()));
        const lit = document.querySelector<HTMLElement>(".lit");
        if (!lit || !r) return;
        lit.style.left = `${r.x - pad}px`;
        lit.style.top = `${r.y - pad}px`;
        lit.style.width = `${r.width + pad * 2}px`;
        lit.style.height = `${r.height + pad * 2}px`;
      },
      [lit, PAD] as const,
    );
    return await page
      .locator(shadow ? ".room" : ".window")
      .screenshot({ omitBackground: true, ...(shadow ? {} : { style: NO_SHADOW }) });
  } finally {
    await context.close();
  }
};

// The README's pictures that are pages of our own, with words that aren't the
// app's: its share card (readme-banner.html), the two boxes at its top
// (readme-ways.html) and the download shortcut (readme-hotkey.html).  This
// draws such a page in any of the app's languages, with its words from
// readme-words.json, one entry for each language.

import * as fs from "node:fs";
import path from "node:path";
import type { Browser, Page } from "playwright";
import { shippedLanguages } from "@arroxy/client/language";
import { appCss, type Scheme, type Size } from "./shots.ts";

/** The words of one language's pages. */
export type Words = Record<
  "paste" | "pasteLine" | "ask" | "request" | "used" | "answer" | "ctrl" | "shift" | "note",
  string
> & {
  /** What a person writes on a moment of a painting lesson; missing until it is translated. */
  readonly lessonNote?: string;
  /** The card's two lines, as arroxy.com has them. */
  readonly slogan: readonly [string, string];
};

const words: Record<string, Words> = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "readme-words.json"), "utf8"),
);
const wordless = shippedLanguages.filter((l) => !(l in words));
if (wordless.length > 0)
  throw new Error(`readme-words.json has no words for ${wordless.join(", ")}`);

/** The words of the pages in `language`, one the app has. */
export const wordsIn = (language: string): Words => words[language]!;

export const escaped = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

/** `bytes`, a picture, as an address a page can show it from. */
export const pictureUrl = (type: "png" | "webp", bytes: Buffer) =>
  `data:image/${type};base64,${bytes.toString("base64")}`;

// TypeScript's Intl.Locale has no getTextInfo yet; Node's does.
const directionOf = (language: string) =>
  (
    new Intl.Locale(language) as Intl.Locale & {
      getTextInfo(): { readonly direction: "ltr" | "rtl" };
    }
  ).getTextInfo().direction;

/**
 * Opens the page `file` of this folder in `language` and `scheme` at twice its
 * pixels, everything in it drawn, and answers what `use` makes of it.  Its
 * {{slots}} take `slots`, as HTML, and the page's own LANG, DIR and CSS, the
 * app's stylesheet and font, which it reaches on the window's server at `url`.
 */
export const onPage = async <A>(
  b: Browser,
  url: string,
  file: string,
  {
    language,
    scheme,
    size,
    slots,
  }: {
    readonly language: string;
    readonly scheme: Scheme;
    readonly size: Size;
    readonly slots: Readonly<Record<string, string>>;
  },
  use: (p: Page) => Promise<A>,
): Promise<A> => {
  const context = await b.newContext({
    viewport: size,
    deviceScaleFactor: 2,
    // The window sets the app's colours for the scheme it finds.
    colorScheme: scheme,
  });
  try {
    const page = await context.newPage();
    await page.goto(new URL("/404", url).href);
    const all: Readonly<Record<string, string>> = {
      LANG: language,
      DIR: directionOf(language),
      CSS: appCss(),
      ...slots,
    };
    await page.setContent(
      fs
        .readFileSync(path.join(import.meta.dirname, file), "utf8")
        .replace(/\{\{([A-Z]+)\}\}/g, (_, slot: string) => {
          const filled = all[slot];
          if (filled === undefined) throw new Error(`${file}: nothing for its slot ${slot}`);
          return filled;
        }),
    );
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => i.decode()));
    });
    return await use(page);
  } finally {
    await context.close();
  }
};

/** Refuses a page where a longer translation pushes anything out of what `selector` finds. */
export const wordsFit = async (p: Page, selector: string) => {
  const cut = await p.locator(selector).evaluateAll((all) =>
    all
      .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
      .filter((e) => getComputedStyle(e).display !== "inline")
      .map((e) => e.className || e.textContent),
  );
  if (cut.length > 0) {
    const language = await p.evaluate(() => document.documentElement.lang);
    throw new Error(`${language}: words that don't fit: ${cut.join(", ")}`);
  }
};

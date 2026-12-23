// The two boxes at the README's top, the two ways to get a video with Arroxy:
// `way-paste`, a link just pasted into the app's window, and `way-ask`, a
// request to an AI agent, the first sentence of its answer and what it got.
// The first is the `readme` dev scenario's window, as the README's other shots
// are (readme.ts).  The second is a recorded session of a real agent with a
// released Arroxy (agent-session/session.json says which and how), its words in
// the reader's language.
//
//   node packages/renderer/dev/readme-ways.ts [--lang <language>,...|all]
//
// Writes docs/readme/<way>-<light|dark>.webp in English, and
// docs/readme/<language>/<way>-dark.webp in each other language named, dark
// alone as all of a translation's pictures are.  The words are in
// readme-ways.json, one entry per language of the app's.

import * as fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Browser } from "playwright";
import { createServer } from "vite";
import { buildRenderer } from "@arroxy/dev/app";
import { shippedLanguages } from "@arroxy/client/language";
import { launch } from "../test/screens/window.ts";
import { pasteInList } from "./screens.ts";
import {
  appCss,
  languagesNamed,
  savePicture,
  type Scheme,
  schemes,
  take,
  withWindow,
} from "./shots.ts";

type Words = Record<"paste" | "pasteLine" | "ask" | "request" | "used" | "answer", string>;
type Film = {
  readonly title: string;
  readonly site: string;
  readonly bytes: number;
  readonly thumbnail: string;
};

const here = import.meta.dirname;
const read = (file: string) => fs.readFileSync(path.join(here, file));
const words: Record<string, Words> = JSON.parse(read("readme-ways.json").toString());
const session: {
  readonly request: string;
  readonly answer: string;
  readonly films: ReadonlyArray<Film>;
} = JSON.parse(read("agent-session/session.json").toString());
if (words.en!.request !== session.request || !session.answer.startsWith(words.en!.answer))
  throw new Error("readme-ways.json's English request or answer isn't the recorded session's");
// The agents the README names, by the name of its mark.
const agents = [
  ["Claude", "ClaudeMark"],
  ["Codex", "CodexMark"],
  ["VS Code", "VSCodeMark"],
  ["LM Studio", "LMStudioMark"],
] as const;

// The app's own marks for them, through Vite, since Node reads no JSX.
const agentsLine = async () => {
  const vite = await createServer({
    configFile: false,
    root: path.join(here, ".."),
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const marks = (await vite.ssrLoadModule("/src/components/brand-icons.tsx")) as Record<
      string,
      FunctionComponent
    >;
    return agents
      .map(
        ([name, mark]) =>
          `<span>${renderToStaticMarkup(createElement(marks[mark]!))}<bdi>${name}</bdi></span>`,
      )
      .join("");
  } finally {
    await vite.close();
  }
};

const escaped = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const data = (type: string, bytes: Buffer) =>
  `data:image/${type};base64,${bytes.toString("base64")}`;

const pasteBox = (w: Words, window: Buffer) =>
  `<h2>${escaped(w.paste)}</h2><p class="line">${escaped(w.pasteLine)}</p>` +
  `<img class="window" src="${data("png", window)}" alt="">`;

const askBox = (w: Words, language: string, line: string) => {
  const size = new Intl.NumberFormat(language, {
    style: "unit",
    unit: "megabyte",
    maximumFractionDigits: 0,
  });
  return (
    `<h2>${escaped(w.ask)}</h2><p class="request">${escaped(w.request)}</p>` +
    `<p class="used">${escaped(w.used)}</p><p>${escaped(w.answer)}</p><ul class="films">` +
    session.films
      .map(
        (f) =>
          `<li><img src="${data("webp", read(`agent-session/${f.thumbnail}`))}" alt=""><div>` +
          `<b><bdi>${escaped(f.title)}</bdi></b><small><bdi>${f.site}</bdi> · <bdi>${size.format(f.bytes / 1e6)}</bdi></small></div></li>`,
      )
      .join("") +
    `</ul><div class="agents">${line}</div>`
  );
};

// TypeScript's Intl.Locale has no getTextInfo yet; Node's does.
const directionOf = (language: string) =>
  (
    new Intl.Locale(language) as Intl.Locale & {
      getTextInfo(): { readonly direction: "ltr" | "rtl" };
    }
  ).getTextInfo().direction;

/** `box` drawn in `scheme` on the window's server at `url`, which has the app's stylesheet and font. */
const drawn = async (b: Browser, url: string, scheme: Scheme, language: string, box: string) => {
  const context = await b.newContext({
    viewport: { width: 720, height: 570 },
    deviceScaleFactor: 2,
    colorScheme: scheme,
  });
  try {
    const page = await context.newPage();
    await page.goto(new URL("/404", url).href);
    await page.setContent(
      read("readme-ways.html")
        .toString()
        .replace("{{LANG}}", language)
        .replace("{{DIR}}", directionOf(language))
        .replace("{{CSS}}", appCss())
        .replace("{{BOX}}", () => box),
    );
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => i.decode()));
    });
    const last = page.locator(".agents");
    // The agents' names are the box's last line: a longer translation must not push them out.
    if (
      (await last.count()) > 0 &&
      !(await last.evaluate((e) => {
        const [mine, around] = [e, e.parentElement!].map((x) => x.getBoundingClientRect());
        return mine!.bottom <= around!.bottom - 20 && e.scrollWidth <= e.clientWidth;
      }))
    )
      throw new Error(`${language}: the words of way-ask don't fit its box`);
    return await page.locator(".box").screenshot({ omitBackground: true });
  } finally {
    await context.close();
  }
};

const { values } = parseArgs({ options: { lang: { type: "string", default: "en" } } });
const languages = languagesNamed(
  values.lang === "all" ? shippedLanguages : values.lang.split(",").filter((l) => l !== ""),
);
const wordless = languages.filter((l) => !(l in words));
if (wordless.length > 0)
  throw new Error(`readme-ways.json has no words for ${wordless.join(", ")}`);

await buildRenderer();
const line = await agentsLine();
const browser = await launch();
try {
  for (const scheme of schemes) {
    const its = languages.filter((l) => scheme === "dark" || l === "en");
    if (its.length === 0) continue;
    // A window of its own for each theme: the paste stays in the box.
    await withWindow(browser, "readme", async ({ url, data: folder }) => {
      const pasted = await take(
        browser,
        { url, data: folder },
        scheme,
        { to: pasteInList },
        {
          languages: its,
          size: { width: 640, height: 520 },
          shadow: false,
        },
      );
      for (const language of its) {
        const w = words[language]!;
        for (const [name, box] of [
          ["way-paste", pasteBox(w, pasted.get(language)!)],
          ["way-ask", askBox(w, language, line)],
        ] as const)
          await savePicture(
            browser,
            name,
            scheme,
            language,
            await drawn(browser, url, scheme, language, box),
          );
      }
    });
  }
} finally {
  await browser.close();
}

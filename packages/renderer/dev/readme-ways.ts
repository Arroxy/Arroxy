// The two boxes at the README's top, the two ways to get a video with Arroxy:
// `way-ask`, the agents that can use it and a request to one, the first
// sentence of its answer and what it got; and `way-paste`, a link pasted into
// the app and the sizes it offers of the video there.
// The first is a recorded session of a real agent with a released Arroxy
// (agent-session/session.json says which and how), its words in the reader's
// language.  The second is cut from the window of the `readme-asks` dev
// scenario, as the README's other shots are (readme.ts).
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
import { readme, readmeAsked } from "@arroxy/dev/catalog";
import { launch } from "../test/screens/window.ts";
import { chooseVideo } from "./screens.ts";
import {
  appCss,
  held,
  languagesNamed,
  pointAway,
  savePicture,
  type Scheme,
  schemes,
  scrolledTo,
  type Shot,
  take,
  withWindow,
} from "./shots.ts";

type Words = Record<"paste" | "pasteLine" | "ask" | "request" | "used" | "answer", string>;
type Film = {
  /** What the request calls it. */
  readonly name: string;
  readonly title: string;
  readonly site: string;
  readonly thumbnail: string;
  /** Its terms, then whose it is. */
  readonly licence: string;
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

const askBox = (w: Words, line: string) =>
  `<h2>${escaped(w.ask)}</h2><div class="agents">${line}</div>` +
  `<p class="request">${escaped(w.request)}</p>` +
  `<div><p class="used">${escaped(w.used)}</p><p class="answer">${escaped(w.answer)}</p></div>` +
  `<ul class="films">${session.films.map(filmCard).join("")}</ul>`;

// A film by its name alone, the start of the title its site gives it, and its credit.
const filmCard = ({ name, thumbnail, licence }: Film) => {
  const [terms, owner] = licence.split(", ");
  return (
    `<li><img src="${data("webp", read(`agent-session/${thumbnail}`))}" alt="">` +
    `<bdi>${escaped(name)}</bdi><small><bdi>© ${owner}</bdi><br><bdi>${terms}</bdi></small></li>`
  );
};

const pasteBox = (w: Words, link: Buffer, sizes: Buffer) =>
  `<div><h2>${escaped(w.paste)}</h2><p class="line">${escaped(w.pasteLine)}</p></div>` +
  `<div class="link"><img src="${data("png", link)}" alt=""></div>` +
  `<div class="sizes"><img src="${data("png", sizes)}" alt=""></div>`;

// The add bar's field holding the link of the video whose sizes the box shows.
const LINK = `https://${readme.host}/item/${readmeAsked.quality.id}`;
const link: Shot = {
  cut: true,
  to: async (p) => {
    // So wide that the field shows the link at about the size of the box's words.
    await p.setViewportSize({ width: 480, height: 700 });
    await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await p.evaluate((l) => navigator.clipboard.writeText(l), LINK);
    await p.getByRole("button", { name: "Paste", exact: true }).click();
    await p.getByText(readmeAsked.quality.title).first().waitFor();
    await pointAway(p);
    const field = await held(p.locator("[data-link-field]"));
    return async () => (await field.boundingBox())!;
  },
};

// The video's sizes in SDR: the names of its first two codecs, and the rows
// down to the one the profile picks.
const ROWS = 4;
const sizes: Shot = {
  cut: true,
  to: async (p) => {
    await chooseVideo(p, readmeAsked.quality.title);
    const table = await held(p.locator("table[role=radiogroup]").first());
    const codecs = await held(p.locator("table[role=radiogroup] thead tr:last-child").first());
    return async () => {
      await scrolledTo(codecs);
      return table.evaluate((t, rows) => {
        const row = t.querySelectorAll("tbody tr")[rows - 1]!;
        const label = row.children[0]!.getBoundingClientRect();
        // The row's cards, not its cells: another codec's in it may be taller.
        const last = row.children[2]!.querySelector("button")!.getBoundingClientRect();
        const top = t.querySelector("thead tr:last-child")!.getBoundingClientRect().top;
        // Room for the pick's dot, which stands out of its card.
        const dot = 5;
        const x = Math.min(label.left, last.left - dot);
        return {
          x,
          y: top,
          width: Math.max(label.right, last.right + dot) - x,
          height: last.bottom + 2 - top,
        };
      }, ROWS);
    };
  },
};

// TypeScript's Intl.Locale has no getTextInfo yet; Node's does.
const directionOf = (language: string) =>
  (
    new Intl.Locale(language) as Intl.Locale & {
      getTextInfo(): { readonly direction: "ltr" | "rtl" };
    }
  ).getTextInfo().direction;

// The boxes' sizes: as high as each other, and at the README's widths for
// them (462 and 368) at the same scale.  Each of those widths fills a phone,
// so there the two stand one under the other, as wide as each other.
const SIZES = {
  "way-ask": { width: 720, height: 660 },
  "way-paste": { width: 574, height: 660 },
} as const;
type Way = keyof typeof SIZES;

/** The box `name` drawn in `scheme` on the window's server at `url`, which has the app's stylesheet and font. */
const drawn = async (
  b: Browser,
  url: string,
  scheme: Scheme,
  language: string,
  name: Way,
  box: string,
) => {
  const context = await b.newContext({
    viewport: SIZES[name],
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
        .replace("{{WAY}}", name)
        .replace("{{BOX}}", () => box),
    );
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => i.decode()));
    });
    // A longer translation must not push anything out of its box, or out of its line.
    const cut = await page.locator(".box, .box *:not(svg *)").evaluateAll((all) =>
      all
        .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
        .filter((e) => getComputedStyle(e).display !== "inline")
        .map((e) => e.className || e.textContent),
    );
    if (cut.length > 0)
      throw new Error(`${language}: the words of ${name} don't fit: ${cut.join(", ")}`);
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
    await withWindow(browser, "readme-asks", async (up) => {
      const look = { languages: its, size: { width: 766, height: 706 } };
      const offered = await take(browser, up, scheme, sizes, look);
      const pasted = await take(browser, up, scheme, link, look);
      for (const language of its) {
        const w = words[language]!;
        for (const [name, box] of [
          ["way-ask", askBox(w, line)],
          ["way-paste", pasteBox(w, pasted.get(language)!, offered.get(language)!)],
        ] as const)
          await savePicture(
            browser,
            name,
            scheme,
            language,
            await drawn(browser, up.url, scheme, language, name, box),
          );
      }
    });
  }
} finally {
  await browser.close();
}

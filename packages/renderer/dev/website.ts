// The pictures of the app on arroxy.com, as PNG at twice their pixels: the
// site's own script (arroxy-site, scripts/build_assets.py) runs this, scales
// them, crops its thumbnails and names each language as the site does.
//
//   node packages/renderer/dev/website.ts <folder> [--lang <language>,...] [<shot>...]
//
// Writes <folder>/<language>/<shot>.png, dark, in English or each language
// named: the whole window in its frame, what its row of the page speaks of
// lit, without a shadow, which the page casts.

import * as fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { buildRenderer } from "@arroxy/dev/app";
import { readme, readmeAsked } from "@arroxy/dev/catalog";
import { launch } from "../test/screens/window.ts";
import {
  explore,
  pasteInList,
  askedAt,
  profilePerLesson,
  profileEditor,
  chaptersPicked,
} from "./screens.ts";
import { held, languagesNamed, over, pointAway, row, type Shot, takeAll } from "./shots.ts";

// The page shows a picture about 470 pixels wide, so its window is the
// narrowest its words fit in.
const windowSize = { width: 640, height: 560 };
// The page's first picture lays its two windows over each other, so with their title bars they share one shape.
const TITLE_BAR = 32;
const front = (width: number) => ({ width, height: Math.round(width * 0.8425) - TITLE_BAR });

/** Each shot by the name the site gives it. */
const shots: Record<string, Shot> = {
  "home-screen": { size: front(680), alone: true, to: pasteInList },
  "explore-browsing": { size: front(1040), to: explore },
  "downloading-in-parallel": { size: { width: 640, height: 730 }, to: async () => {} },
  // One row of the queue, which the page lays over its first picture.
  "download-row": {
    cut: true,
    size: { width: 750, height: 760 },
    to: async (p) => over(await held(row(p, readme.runningList.title))),
  },
  "profile-editor": { size: { width: 766, height: 800 }, to: profileEditor },
  "per-item-playlist-profiles": { size: { width: 640, height: 600 }, to: profilePerLesson },
  "8k-hdr-video": {
    scenario: "readme-asks",
    size: { width: 766, height: 640 },
    to: (p) => askedAt(p, readmeAsked.quality.title, "Picture"),
  },
  "part-of-video": {
    scenario: "readme-asks",
    alone: true,
    size: { width: 640, height: 700 },
    to: chaptersPicked,
  },
  // The sound's languages, listed.
  "multi-lang-audio-support": {
    scenario: "readme-asks",
    to: async (p) => {
      const lights = await askedAt(p, readmeAsked.sound.title, "Sound");
      const languages = await held(
        p.locator("[data-pane] button").filter({ hasText: "English · Original" }),
      );
      const open = (yes: boolean) =>
        p.waitForFunction(([e, now]) => e.getAttribute("aria-expanded") === now, [
          languages,
          String(yes),
        ] as const);
      return async () => {
        // Closed first when the language before left it open: it lies where it opened.
        if ((await languages.getAttribute("aria-expanded")) === "true")
          await p.keyboard.press("Escape");
        await open(false);
        const sound = await lights();
        await languages.click();
        await open(true);
        await pointAway(p);
        const list = await languages.evaluate((e) =>
          document
            .getElementById(e.getAttribute("aria-controls")!)!
            .getBoundingClientRect()
            .toJSON(),
        );
        return { ...sound, height: Math.max(sound.height, list.y + list.height - sound.y) };
      };
    },
  },
  subtitles: {
    scenario: "readme-asks",
    alone: true,
    size: { width: 640, height: 537 },
    to: async (p) => {
      const lights = await askedAt(p, readmeAsked.sound.title, "Subtitles");
      for (const language of ["English", "Spanish", "Japanese"])
        await p.getByRole("checkbox", { name: language, exact: true }).first().click();
      await pointAway(p);
      return lights;
    },
  },
};

const { values, positionals } = parseArgs({
  options: { lang: { type: "string", default: "" } },
  allowPositionals: true,
});
const [folder, ...only] = positionals;
if (folder === undefined) throw new Error("Name the folder the pictures go to");
const unknown = only.filter((n) => !(n in shots));
if (unknown.length > 0)
  throw new Error(
    `No such shot: ${unknown.join(", ")}; the shots are ${Object.keys(shots).join(", ")}`,
  );
await buildRenderer();
const browser = await launch();
try {
  await takeAll(
    browser,
    Object.entries(shots).filter(([n]) => only.length === 0 || only.includes(n)),
    {
      themes: ["dark"],
      languages: languagesNamed(values.lang.split(",").filter((l) => l !== "")),
      size: windowSize,
      shadow: false,
      save: async (name, _, language, png) => {
        const file = path.join(folder, language, `${name}.png`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, png);
        console.log(file);
      },
    },
  );
} finally {
  await browser.close();
}

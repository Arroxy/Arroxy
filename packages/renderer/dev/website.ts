// The pictures of the app on arroxy.com, as PNG at twice their pixels: the
// site's own script (arroxy-site, scripts/build_assets.py) runs this, scales
// them and names each language as the site does.
//
//   node packages/renderer/dev/website.ts <folder> [--lang <language>,...] [<shot>...]
//
// Writes <folder>/<language>/<shot>-<light|dark>.png in English or each
// language named, since the page shows the pictures of its reader's theme: the
// whole window in its frame, nothing dimmed, since dimming looks like a smudge
// on the page's flat ground, and without a shadow, which the page casts.

import * as fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { buildRenderer } from "@arroxy/dev/app";
import { readme, readmeAsked } from "@arroxy/dev/catalog";
import { devToolsFolder } from "@arroxy/os/devTools";
import { launch } from "../test/screens/window.ts";
import {
  AGENTS_SIZE,
  agentsScreen,
  askedAt,
  chaptersPicked,
  EXPLORE_WIDTH,
  exploreBesideDownloads,
  pasteInList,
  profileEditor,
  profilePerLesson,
  VIDEO_MENU_SIZE,
  videoMenu,
} from "./screens.ts";
import {
  held,
  languagesNamed,
  pointAway,
  row,
  schemes,
  type Shot,
  sidebar,
  takeAll,
} from "./shots.ts";

// The page draws most pictures 660 pixels wide at most, so the window of a shot
// with no size of its own is the narrowest its words fit in.
const windowSize = { width: 640, height: 600 };

// The narrowest window that shows a question beside Downloads and the open
// sidebar with its words still read at the page's width, in the shape of the
// first picture's place.
const wide = { width: 1180, height: 787 };

/** Each shot by the name the site gives it. */
const shots: Record<string, Shot> = {
  // The page's first picture: one pasted link, looked up, its choices beside
  // Downloads.  The one it has instead on a phone, too narrow for that, shows
  // a video in a playlist, and its height ends the window between two rows.
  main: {
    size: wide,
    alone: true,
    sidebar: true,
    to: async (p) => {
      const box = p.getByLabel("Links to download, or words to search for", { exact: true });
      await box.fill(`https://${readme.host}/item/${readmeAsked.quality.id}`);
      await box.press("Enter");
      await p.getByText(/sound track.* · [\d.]+ [MG]B$/).waitFor();
      await pointAway(p);
    },
  },
  "home-screen": { size: { width: 680, height: 520 }, alone: true, to: pasteInList },
  "explore-browsing": {
    size: { width: EXPLORE_WIDTH, height: 851 },
    to: exploreBesideDownloads,
  },
  "downloading-in-parallel": {
    size: { width: 640, height: 710 },
    // The finished rows come last, and Feedback in the sidebar once the core says where it goes.
    to: async (p) => {
      await row(p, readme.done.at(-1)!.title).waitFor();
      await sidebar(p).getByRole("button", { name: "Feedback", exact: true }).waitFor();
    },
  },
  // Needs a dev tools cache (`ARROXY_DEV_TOOLS`), as its video is made with the real tools.
  "finished-video-menu": {
    scenario: "finished-video",
    size: VIDEO_MENU_SIZE,
    to: async (p) => {
      await videoMenu(p);
      await p.mouse.move(0, 0);
    },
  },
  "profile-editor": { size: { width: 766, height: 800 }, to: profileEditor },
  "per-item-playlist-profiles": {
    size: wide,
    alone: true,
    sidebar: true,
    to: async (p) => {
      await profilePerLesson(p);
      // Picking the profiles can scroll the list, or not.
      await p.evaluate(() => {
        for (const e of document.querySelectorAll("main *")) e.scrollTop = 0;
      });
    },
  },
  agents: { size: AGENTS_SIZE, to: agentsScreen },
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
  // The kinds of file Audio only can save, listed, MP3 picked.
  "audio-only-mp3": {
    alone: true,
    size: { width: 766, height: 696 },
    to: async (p) => {
      await profileEditor(p);
      await p.getByRole("row", { name: /^Audio only/ }).click();
      // Among the pinned choices, which lead the editor.
      const type = p.getByRole("combobox", { name: "Audio file type" });
      await type.click();
      await p.getByRole("option", { name: "MP3" }).click();
      const field = await held(type);
      const mp3 = p.getByRole("option", { name: "MP3" });
      return async () => {
        // Closed first when the language before left it open.
        if (await mp3.isVisible()) await p.keyboard.press("Escape");
        await mp3.waitFor({ state: "hidden" });
        // By key, the pointer away: the list opens under a pointer on its
        // field, and moving that off again can clear the picked row's highlight.
        await p.mouse.move(0, 0);
        await field.press("Enter");
        await p.waitForFunction((e) => e === document.activeElement, await held(mp3));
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
// Left out where there are no real tools to make its video with, unless named.
const missing = (s: Shot) =>
  only.length === 0 && s.scenario === "finished-video" && devToolsFolder() === undefined;
const left = Object.keys(shots).filter((n) => missing(shots[n]!));
if (left.length > 0)
  console.log(`Not taken, as they need a dev tools cache (ARROXY_DEV_TOOLS): ${left.join(", ")}`);
await buildRenderer();
const browser = await launch();
try {
  await takeAll(
    browser,
    Object.entries(shots).filter(
      ([n, s]) => (only.length === 0 || only.includes(n)) && !missing(s),
    ),
    {
      themes: schemes,
      languages: languagesNamed(values.lang.split(",").filter((l) => l !== "")),
      size: windowSize,
      shadow: false,
      dim: false,
      save: async (name, scheme, language, png) => {
        const file = path.join(folder, language, `${name}-${scheme}.png`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, png);
        console.log(file);
      },
    },
  );
} finally {
  await browser.close();
}

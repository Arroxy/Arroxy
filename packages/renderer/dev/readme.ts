// The README's screenshots and its share card, all but the two boxes at its top
// (readme-ways.ts) and the themes (readme-themes.ts), made from the window the app ships: the `readme` and
// `readme-asks` dev scenarios (@arroxy/dev/scenarios), and a finished video
// made with the real tools (finished.ts), each on its own daemon and fixture
// site, offline, its window opened headless (shots.ts).
//
// Each shot is in light and dark (docs/readme/<shot>-<theme>.webp, lossy
// WebP), which GitHub shows by the reader's theme through <picture>, dark
// where a viewer reads no theme.  A shot is of the whole window, with what the
// README's words beside it are about lit, except the download shortcut's
// (readme-hotkey.html), which lays a row of it beside the keys.  The card
// (readme-banner.html, 1200×630) is the README's banner and the site's: the
// mark, the name and the slogan beside two dark windows, as JPEG at
// build/banners/en-<its hash>.jpg, listed in build/banners/manifest.json
// ({ <language>: { image, slogan, sha256 } }), which the site imports; the
// reference to it in the README of each language is updated here.
//
//   node packages/renderer/dev/readme.ts [--lang <language>,...|all] [<shot>...]
//   node packages/renderer/dev/readme.ts --card <file.png>
//
// It builds the renderer first, and replaces the files of every shot, or of
// the shots named (`shots` below, and `banner`); without a dev tools cache
// (`ARROXY_DEV_TOOLS`), every shot is all but those of the finished video.
// Run it again after a change to what a shot shows, and commit the files.
// `--lang` takes the shots in other languages of the app's, `all` for every one and English, each
// into a folder of its own (docs/readme/<language>/), for the README in that
// language beside it: the window's words change, and the demo's titles stay.  Those are dark alone, which halves what fifteen languages add to the
// repository.  The shortcut's picture and the card have words of their own, so
// they are made in English alone.  `--card` writes only the card, as a PNG at
// twice its size, for a post of its own, and touches nothing of the README's.
// GitHub's social preview, 1280×640, is its middle:
//
//   magick <file.png> -resize 1280x -gravity center -crop 1280x640+0+0 +repage social.png

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { Browser, Locator, Page } from "playwright";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { buildRenderer } from "@arroxy/dev/app";
import { readme, readmeAsked } from "@arroxy/dev/catalog";
import { shippedLanguages } from "@arroxy/client/language";
import { devToolsFolder } from "@arroxy/os/devTools";
import { launch } from "../test/screens/window.ts";
import { finishedVideo } from "./finished.ts";
import {
  AGENTS_SIZE,
  agentsScreen,
  askedAt,
  chaptersPicked,
  choose,
  chooseVideo,
  editorGroup,
  explore,
  EXPLORE_WIDTH,
  lessons,
  pasteInList,
  profileEditor,
  profilePerLesson,
  sectionsLit,
} from "./screens.ts";
import {
  appCss,
  headed,
  held,
  languagesNamed,
  over,
  pointAway,
  row,
  savePicture,
  type Scheme,
  schemes,
  scrolledTo,
  sectionOf,
  type Shot,
  sidebar,
  take,
  takeAll,
  type Up,
  withWindow,
} from "./shots.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const checkout = path.join(root, "..", "..");
const out = path.join(checkout, "docs", "readme");
const banners = path.join(checkout, "build", "banners");
// The card's words, in English: it is the site's and every README's.
const SLOGAN = ["Paste a link,", "or just browse."] as const;
// Under 768 pixels a question or an open download has the whole window, and
// at this width the README shows the window at nearly its own size.
const windowSize = { width: 766, height: 740 };

// The app's narrowest window: the card's front window, and the shortcut
// picture's row, so it fits beside the keys.
const narrow = { width: 640, height: 700 };

// Picks `option` of the choice `name` in `at`, a page or a pane of it.
const picked = async (p: Page, at: Page | Locator, name: string, option: string) => {
  await at.getByRole("combobox", { name, exact: true }).click();
  await p.getByRole("option", { name: new RegExp(`^${option.replace(".", "\\.")}`) }).click();
};

// H.265 picked among the choices shown, and converting when the site doesn't
// have it, which a codec other than Best shows, turned on; answers those rows
// and the conversion's own.
const converting = async (p: Page) => {
  const convert = "Convert when the site doesn't have it";
  await picked(p, p, "Video codec", "H.265");
  await picked(p, p, convert, "On");
  const rowNamed = (name: string) => held(p.locator(`[data-choice][data-found="${name}"]`));
  const speed = await rowNamed("Conversion speed");
  await pointAway(p);
  return over(await rowNamed("Video codec"), await rowNamed(convert), speed);
};

// Downloads with only what finished.
const onlyFinished = (p: Page) => p.getByRole("button", { name: /^Finished/ }).click();

// Opens the menu of the finished video, all its actions on the file listed.
const videoMenu = async (p: Page) => {
  await onlyFinished(p);
  await row(p, finishedVideo.title)
    .getByRole("button", { name: `More for ${finishedVideo.title}` })
    .click();
  const menu = p.getByRole("menu");
  await menu.getByRole("menuitem", { name: "SponsorBlock" }).waitFor();
  return menu;
};

/** Each shot by its file's name. */
const shots: Record<string, Shot> = {
  // The README's one picture of the whole app, its sidebar open, tall enough
  // for some of the finished downloads.
  downloads: {
    sidebar: true,
    size: { width: 936, height: 800 },
    // The finished rows come last, and their thumbnails after them.
    to: (p) => row(p, readme.done.at(-1)!.title).waitFor(),
  },
  list: {
    to: async (p) => {
      await choose(p, readme.list);
      return lessons(p);
    },
  },
  // The finished downloads, the menu of the first open below it.
  done: {
    size: { width: 766, height: 680 },
    to: async (p) => {
      await onlyFinished(p);
      const title = readme.done.at(-1)!.title;
      await row(p, title)
        .getByRole("button", { name: `More for ${title}` })
        .click();
      await p.getByRole("menuitem", { name: "Show in folder" }).hover();
    },
  },
  // The same downloads as a table, which needs a window wider than the others.
  table: {
    size: { width: 1040, height: 740 },
    to: async (p) => {
      await p.getByRole("button", { name: "Table", exact: true }).click();
      await p.getByRole("columnheader", { name: "Size" }).waitFor();
      await pointAway(p);
    },
  },
  // What a finished video's menu does to its file, in a window tall enough for
  // the languages whose longer words take two lines in it.
  fileMenu: {
    scenario: "finished-video",
    size: { width: 766, height: 920 },
    to: async (p) => {
      const menu = over(await held(await videoMenu(p)));
      await p.mouse.move(0, 0);
      return menu;
    },
  },
  // Convert on that video, H.265 picked.
  fileConvert: {
    scenario: "finished-video",
    size: { width: 766, height: 560 },
    to: async (p) => {
      await (await videoMenu(p)).getByRole("menuitem", { name: "Convert", exact: true }).click();
      const pane = p.locator("[data-pane]");
      await picked(p, pane, "Video codec", "H.265");
      await pane.getByRole("button", { name: "Make copy", disabled: false }).waitFor();
      await pointAway(p);
    },
  },
  // The picker the add bar opens.
  profiles: {
    to: async (p) => {
      await p.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
      const picker = over(await held(p.getByRole("dialog")));
      await p.mouse.move(0, 0);
      return picker;
    },
  },
  // Several links: a few links on one site, looked up.
  several: {
    alone: true,
    to: async (p) => {
      await p.getByRole("button", { name: "Several links", exact: true }).click();
      const links = ["r-coast1", "r-coast2", "r-coast3", "r-coast4"].map(
        (id) => `https://${readme.host}/item/${id}`,
      );
      await p
        .getByRole("textbox", { name: "Links, or any text with links in it" })
        .fill(links.join("\n"));
      await p.getByRole("button", { name: /^Look up/ }).click();
      const pasted = p.getByRole("list", { name: "Pasted links" });
      await pasted.getByRole("listitem").filter({ hasText: "Tide pools at noon" }).waitFor();
      // Off Look up, whose place Download takes, so no hint covers the pane.
      await pointAway(p);
      return over(await held(pasted));
    },
  },
  // The download shortcut: its keys beside a running row of Downloads, cut
  // from a narrow window, so the row fits beside them (readme-hotkey.html).
  hotkey: {
    cut: true,
    english: true,
    to: async (p) => {
      await p.setViewportSize(narrow);
      const running = row(p, readme.running[0].title);
      await running.waitFor();
      await pointAway(p);
      const png = await running.screenshot();
      const html = fs
        .readFileSync(path.join(import.meta.dirname, "readme-hotkey.html"), "utf8")
        .replace("{{CSS}}", appCss())
        .replace("{{ROW}}", `data:image/png;base64,${png.toString("base64")}`)
        .replace("{{WIDTH}}", String((await running.boundingBox())!.width));
      // Wide enough for the picture, which takes its own width.
      await p.setViewportSize({ width: 1400, height: 760 });
      await p.setContent(html);
      return async () => (await p.locator(".frame").boundingBox())!;
    },
  },
  // A profile's picture choices, converting to H.265.
  codec: {
    alone: true,
    // Wide enough for each choice's words beside its control in every language.
    size: { width: 1040, height: 700 },
    to: async (p) => {
      const picture = await editorGroup(p, "1080p video", "Picture");
      const lights = await converting(p);
      return async () => {
        await scrolledTo(picture);
        return lights();
      };
    },
  },
  // Audio only's library type set to Music, and where its files go then, both in sight.
  library: {
    alone: true,
    size: { width: 766, height: 890 },
    to: async (p) => {
      await editorGroup(p, "Audio only", "Library");
      await p.getByRole("combobox", { name: "Library type" }).click();
      await p.getByRole("option", { name: /^Music/ }).click();
      await p
        .locator("main")
        .getByRole("button", { name: /^Where files go\b/ })
        .click();
      const files = await headed(p, "Where files go");
      await scrolledTo(files);
      await p.getByRole("button", { name: /^File name pattern:/ }).click();
      await p.getByText("An artist/An album/").waitFor();
    },
  },
  // The playlist's question, its list choices opened, at the filters that
  // keep only some of a list, below where the group starts.
  filters: {
    size: { width: 766, height: 880 },
    to: async (p) => {
      await choose(p, readme.list);
      await p.getByRole("button", { name: /^Playlists and channels/ }).click();
      await pointAway(p);
      const field = (name: string) => held(p.locator(`[data-found="${name}"]`));
      const length = await field("Length");
      const lights = over(length, await field("Size"));
      return async () => {
        await scrolledTo(length);
        return lights();
      };
    },
  },
  // Sites: Instagram and TikTok given a profile of their own, and YouTube,
  // whose sign-in comes from Explore, set to use it for a better file too.
  sites: {
    alone: true,
    size: { width: 766, height: 480 },
    to: async (p, { data }) => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.flatMap(connect(data, "cli"), (c) =>
            c.call("edit", {
              batch: [
                { ref: { _tag: "signin", site: "youtube" }, patch: { mode: "explore" } },
                { ref: { _tag: "signin", site: "youtube" }, patch: { use: "better" } },
              ],
            } as never),
          ),
        ),
      );
      await sidebar(p).getByRole("button", { name: "Sites" }).click();
      for (const [site, profile] of [
        ["instagram.com", "Images"],
        ["tiktok.com", "For sharing"],
      ] as const) {
        await p.getByRole("button", { name: "Give a site a profile…" }).click();
        const form = p.getByRole("dialog", { name: "Give a site a profile" });
        await form.getByRole("textbox", { name: "A link or a site's name" }).fill(site);
        await form.getByRole("combobox", { name: "Profile" }).click();
        await p.getByRole("option", { name: new RegExp(`^${profile}`) }).click();
        await form.getByRole("button", { name: "Set", exact: true }).click();
        await form.waitFor({ state: "detached" });
      }
      await pointAway(p);
      const siteRow = (name: string) =>
        held(p.getByRole("listitem").filter({ has: p.getByText(name, { exact: true }) }));
      return over(await siteRow("YouTube"), await siteRow("TikTok"));
    },
  },
  // The tools Arroxy uses, in Settings.
  tools: {
    to: async (p) => {
      await sidebar(p).getByRole("button", { name: "Settings" }).click();
      await p.getByRole("option", { name: "Updates and tools" }).click();
      const tools = await sectionOf(await headed(p, "Tools Arroxy uses"));
      await pointAway(p);
      return over(tools);
    },
  },
  // Your defaults' picture choices in Settings, converting to H.265.
  encoding: {
    alone: true,
    size: { width: 1040, height: 700 },
    to: async (p) => {
      await sidebar(p).getByRole("button", { name: "Settings" }).click();
      await p.getByRole("option", { name: "Downloads" }).click();
      const main = p.locator("main");
      await main.getByRole("button", { name: /^Picture\b/ }).click();
      const picture = await headed(p, "Picture");
      await scrolledTo(picture);
      const lights = await converting(p);
      return async () => {
        await scrolledTo(picture);
        return lights();
      };
    },
  },
  agents: { size: AGENTS_SIZE, to: agentsScreen },
  explore: { size: { width: EXPLORE_WIDTH, height: 740 }, to: explore },
  perItem: { to: profilePerLesson },
  // Wide enough for the links beside its choices in every language.
  editor: { size: { width: 980, height: 740 }, to: profileEditor },
  quality: {
    scenario: "readme-asks",
    size: { width: 766, height: 706 },
    to: (p) => askedAt(p, readmeAsked.quality.title, "Picture"),
  },
  // The same question with H.265 picked, which the site doesn't have, so each
  // size it offers is a file Arroxy converts.
  convert: {
    scenario: "readme-asks",
    alone: true,
    size: { width: 766, height: 706 },
    to: async (p) => {
      await chooseVideo(p, readmeAsked.quality.title);
      const picture = p.getByRole("group", { name: "Picture", exact: true });
      await picture
        .getByRole("group", { name: "Video codec" })
        .getByRole("button", { name: "H.265", exact: true })
        .click();
      await picture.getByRole("checkbox", { name: /^Convert to H\.265/ }).click();
      await picture.getByRole("radio").filter({ hasText: "converted" }).first().waitFor();
      await pointAway(p);
      return sectionsLit(p, "Picture");
    },
  },
  sound: {
    scenario: "readme-asks",
    to: (p) => askedAt(p, readmeAsked.sound.title, "Sound", "Subtitles"),
  },
  dolby: { scenario: "readme-asks", to: (p) => askedAt(p, readmeAsked.dolby.title, "Sound") },
  part: { scenario: "readme-asks", alone: true, to: chaptersPicked },
};

// The card, as JPEG, and `big`, the PNG at twice its size that is made from:
// the slogan's two ways in, as two dark windows of the app with the sidebar
// collapsed, so they show mostly what each is about: Downloads just after a
// paste of a video in a playlist, looked up, its row offering the video and
// the playlist; and Explore on a channel's page.  Drawn at twice its pixels,
// so small text stays sharp in the JPEG.
const cardOf = async (b: Browser, up: Up) => {
  const dark = async (shot: Shot, size: { readonly width: number; readonly height: number }) =>
    (await take(b, up, "dark", shot, { size })).get("en")!;
  const png = (data: Buffer) => `data:image/png;base64,${data.toString("base64")}`;
  // Down to the end of a row, so the card cuts none.
  const paste = await dark({ to: pasteInList }, { width: narrow.width, height: 672 });
  const browse = await dark({ to: explore }, { width: EXPLORE_WIDTH, height: 780 });
  const mascot = fs.readFileSync(path.join(root, "src", "assets", "mascot", "main.png"));
  const html = fs
    .readFileSync(path.join(import.meta.dirname, "readme-banner.html"), "utf8")
    .replace("{{CSS}}", appCss())
    .replace("{{MASCOT}}", png(mascot))
    .replace("{{HEAD}}", `${SLOGAN[0]}<br><em>${SLOGAN[1]}</em>`)
    .replace("{{BROWSE}}", png(browse))
    .replace("{{PASTE}}", png(paste));
  const context = await b.newContext({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 2,
    // The window sets the app's colours for the scheme it finds.
    colorScheme: "dark",
  });
  try {
    const page = await context.newPage();
    // On the window's server, so the card reaches its stylesheet and font.
    await page.goto(new URL("/404", up.url).href);
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    const big = await page.locator(".frame").screenshot();
    // At its own size, drawn down from twice it.
    const data = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 630;
      const g = canvas.getContext("2d")!;
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, 1200, 630);
      return canvas.toDataURL("image/jpeg", 0.88);
    }, png(big));
    return { big, jpg: Buffer.from(data.slice(data.indexOf(",") + 1), "base64") };
  } finally {
    await context.close();
  }
};

// Writes the card under its hash, drops the one it replaces, lists it in the
// manifest and points the README of each language at it.
const saveCard = (jpg: Buffer) => {
  const sha256 = createHash("sha256").update(jpg).digest("hex");
  const image = `build/banners/en-${sha256.slice(0, 10)}.jpg`;
  const readmes = [
    path.join(checkout, "README.md"),
    ...fs
      .readdirSync(out)
      .filter((f) => /^README\..+\.md$/.test(f))
      .map((f) => path.join(out, f)),
  ].map((file) => ({ file, text: fs.readFileSync(file, "utf8") }));
  for (const { file, text } of readmes)
    if (!/build\/banners\/en-[a-f0-9]{10}\.jpg/.test(text))
      throw new Error(
        `${path.relative(checkout, file)} shows no card (build/banners/en-<hash>.jpg) to update`,
      );
  fs.mkdirSync(banners, { recursive: true });
  for (const f of fs.readdirSync(banners))
    if (/^en-.*\.jpg$/.test(f)) fs.rmSync(path.join(banners, f));
  fs.writeFileSync(path.join(checkout, image), jpg);
  const manifest = { en: { image, slogan: SLOGAN.join("<br>"), sha256 } };
  fs.writeFileSync(path.join(banners, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  // A translation names the README.md it was made from by its git blob
  // (scripts/readme-check.ts); a new card leaves it nothing to translate.
  const blob = (text: string) =>
    createHash("sha1")
      .update(`blob ${Buffer.byteLength(text)}\0${text}`)
      .digest("hex");
  const pointed = (text: string) => text.replace(/build\/banners\/en-[a-f0-9]{10}\.jpg/g, image);
  const [was, is] = [blob(readmes[0]!.text), blob(pointed(readmes[0]!.text))];
  for (const { file, text } of readmes) fs.writeFileSync(file, pointed(text).replace(was, is));
  console.log(`${image}  ${Math.round(jpg.length / 1024)} kB`);
};

const { values, positionals: only } = parseArgs({
  options: { lang: { type: "string", default: "" }, card: { type: "string" } },
  allowPositionals: true,
});
const languages = languagesNamed(
  values.lang === "all" ? shippedLanguages : values.lang.split(",").filter((l) => l !== ""),
);
const unknown = only.filter((n) => !(n in shots) && n !== "banner");
if (unknown.length > 0)
  throw new Error(
    `No such shot: ${unknown.join(", ")}; the shots are ${[...Object.keys(shots), "banner"].join(", ")}`,
  );
const { card } = values;
if (card !== undefined && (only.length > 0 || values.lang !== ""))
  throw new Error("--card writes the card alone, in English: name no shot or language with it");
const wanted = (n: string) => only.length === 0 || only.includes(n);
const english = languages.includes("en");
const others = languages.filter((l) => l !== "en");
const inEnglish = only.filter((n) => n === "banner" || shots[n]?.english);
if (!english && inEnglish.length > 0)
  throw new Error(`${inEnglish.join(" and ")}: made in English alone`);
await buildRenderer();
const browser = await launch();
try {
  if (card !== undefined)
    await withWindow(browser, "readme", async (up) =>
      fs.writeFileSync(card, (await cardOf(browser, up)).big),
    );
  else {
    // Those that need the real tools are left out where there are none, unless named.
    const missing = (s: Shot) =>
      only.length === 0 && s.scenario === "finished-video" && devToolsFolder() === undefined;
    const taken = Object.entries(shots).filter(([n, s]) => wanted(n) && !missing(s));
    const left = Object.entries(shots).filter(([, s]) => missing(s));
    if (left.length > 0)
      console.log(
        `Not taken, as they need a dev tools cache (ARROXY_DEV_TOOLS): ${left.map(([n]) => n).join(", ")}`,
      );
    const save = (name: string, scheme: Scheme, language: string, png: Buffer) =>
      savePicture(browser, name, scheme, language, png);
    const look = { size: windowSize, save };
    if (english)
      await takeAll(browser, taken, {
        ...look,
        themes: schemes,
        languages: ["en"],
        ...(wanted("banner")
          ? { last: async (up: Up) => saveCard((await cardOf(browser, up)).jpg) }
          : {}),
      });
    if (others.length > 0)
      await takeAll(
        browser,
        taken.filter(([, s]) => !s.english),
        { ...look, themes: ["dark"], languages: others },
      );
  }
} finally {
  await browser.close();
}

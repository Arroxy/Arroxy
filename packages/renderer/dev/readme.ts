// The README's screenshots and its share card, all but the two boxes at its top
// (readme-ways.ts) and the themes (readme-themes.ts), made from the window the
// app ships: the `readme` and `readme-asks` dev scenarios
// (@arroxy/dev/scenarios), a finished video made with the real tools
// (finished.ts), and a Library with a person's own folders (ownLibrary.ts),
// each on its own daemon and fixture site, offline, its window opened headless
// (shots.ts).
//
// Each shot is in light and dark (docs/readme/<shot>-<theme>.webp, lossy
// WebP), which GitHub shows by the reader's theme through <picture>, dark
// where a viewer reads no theme.  A shot is of the whole window, with what the
// README's words beside it are about lit, except the download shortcut's
// (readme-hotkey.html), which lays a row of it beside the keys.  The card
// (readme-banner.html, 1200×630) is the README's banner and the site's: the
// mark, the name and the slogan beside two dark windows, as JPEG at
// build/banners/<language>-<its hash>.jpg, listed in
// build/banners/manifest.json ({ <language>: { image, slogan, sha256 } }),
// which the site imports; the README in its language is pointed at it here.
//
//   node packages/renderer/dev/readme.ts [--lang <language>,...|all] [<shot>...]
//   node packages/renderer/dev/readme.ts --card <file.png>
//
// It builds the renderer first, and replaces the files of every shot, or of
// the shots named (`shots` below, and `banner`); without a dev tools cache
// (`ARROXY_DEV_TOOLS`), every shot is all but those of the finished video, and
// without an FFmpeg either, those of the Library.
// Run it again after a change to what a shot shows, and commit the files;
// docs/readme/pictures.json says which version each was taken of.
// `--lang` takes them in other languages of the app's, `all` for every one and
// English, each into a folder of its own (docs/readme/<language>/), for the
// README in that language beside it: the window's words change, and the demo's
// titles stay.  Those are dark alone, which halves what fifteen languages add
// to the repository.  What the shortcut's picture and the card say beside the
// app's own words, and the note a person writes, is in readme-words.json.
// `--card` writes only the English
// card, as a PNG at twice its size, for a post of its own, and touches nothing
// of the README's.  GitHub's social preview, 1280×640, is its middle:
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
import { blobOf, readmeIn } from "../../../scripts/readme-check.ts";
import { oneAtATime, picturesWereTaken } from "../../../scripts/readme-pictures.ts";
import { launch } from "../test/screens/window.ts";
import { canMakeLibrary } from "./ownLibrary.ts";
import { escaped, onPage, pictureUrl, wordsIn } from "./readme-pages.ts";
import {
  AGENTS_SIZE,
  agentsScreen,
  askedAt,
  BESIDE_SIZE,
  chaptersPicked,
  choose,
  chooseVideo,
  coursePage,
  editorGroup,
  explore,
  EXPLORE_WIDTH,
  exploreBesideDownloads,
  lessons,
  libraryScreen,
  noteWritten,
  onlyFinished,
  pasteOne,
  playerSettings,
  profileEditor,
  profilePerLesson,
  sectionsLit,
  VIDEO_MENU_SIZE,
  videoMenu,
} from "./screens.ts";
import {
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
  type Size,
  sidebar,
  take,
  takeAll,
  type Up,
  withWindow,
} from "./shots.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const checkout = path.join(root, "..", "..");
const banners = path.join(checkout, "build", "banners");
// Under 768 pixels a question or an open download has the whole window, and
// at this width the README shows the window at nearly its own size.
const windowSize = { width: 766, height: 740 };

// Wide enough for a question beside Downloads and the open sidebar, for the
// pictures that show how the whole window is laid out.
const wide = { width: 1440, height: 860 };

// The app's narrowest window, for the shortcut picture's row, so it fits
// beside the keys.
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

// The windows of the features' table, all of one shape (fileConvert's), so its
// rows are of one height; the wider ones where a window is meant to be wide.
const inTable = (width: number): Size => ({ width, height: Math.round((width * 560) / 766) });

// The row of Downloads that the shortcut's pictures lay by its keys.
const startedRow = async (p: Page) => {
  const running = await held(row(p, readme.running[0].title));
  await pointAway(p);
  return async () => (await running.boundingBox())!;
};

/** Each shot by its file's name. */
const shots: Record<string, Shot> = {
  // Downloads with its sidebar open, tall enough for some of the finished
  // downloads.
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
    size: { width: 766, height: 700 },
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
  // What a finished video's menu does to its file.
  fileMenu: {
    scenario: "finished-video",
    size: VIDEO_MENU_SIZE,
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
  // One pasted link, looked up: its Download, its choices beside it, and the
  // downloads under way and finished below.
  paste: {
    alone: true,
    sidebar: true,
    size: wide,
    to: pasteOne,
  },
  // The download shortcut's running row of Downloads, cut from a narrow
  // window, so it fits beside the keys, where `besideKeys` lays it.
  hotkey: {
    cut: true,
    size: narrow,
    to: startedRow,
  },
  tableHotkey: { cut: true, size: narrow, to: startedRow },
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
      await p.mouse.move(0, 0);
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
      const lights = over(length, await field("Parts to keep"));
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
      // A site gets its profile in Settings, on the page Sites leads to.
      await p.getByRole("button", { name: "Profiles for links…" }).click();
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
      await sidebar(p).getByRole("button", { name: "Sites" }).click();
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
  // Your defaults' picture choices, on Settings' Video and sound, converting to H.265.
  encoding: {
    alone: true,
    size: { width: 1040, height: 760 },
    to: async (p) => {
      await sidebar(p).getByRole("button", { name: "Settings" }).click();
      await p.getByRole("option", { name: "Video and sound" }).click();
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
  // With Downloads in its panel beside the page.
  explore: { size: { width: EXPLORE_WIDTH, height: 740 }, to: exploreBesideDownloads },
  perItem: {
    alone: true,
    sidebar: true,
    size: wide,
    to: async (p) => {
      await profilePerLesson(p);
    },
  },
  // Wide enough for the links beside its choices in every language.
  editor: { size: { width: 980, height: 740 }, to: profileEditor },
  // The features' table: whole windows, nothing dimmed, since they are drawn small.
  tableList: {
    alone: true,
    sidebar: true,
    size: inTable(BESIDE_SIZE.width),
    to: async (p) => {
      await profilePerLesson(p);
    },
  },
  tableQuality: {
    scenario: "readme-asks",
    size: inTable(766),
    to: async (p) => {
      const lights = await askedAt(p, readmeAsked.quality.title, "Picture");
      return async () => {
        await lights();
      };
    },
  },
  tableExplore: { size: inTable(EXPLORE_WIDTH), to: exploreBesideDownloads },
  // Wide, so tall enough for the times to type in every language.
  tablePart: {
    scenario: "readme-asks",
    alone: true,
    size: inTable(920),
    to: async (p) => {
      const lights = await chaptersPicked(p);
      return async () => {
        await lights();
      };
    },
  },
  tableProfiles: { size: inTable(980), to: profileEditor },
  tableSound: {
    scenario: "readme-asks",
    size: inTable(766),
    to: async (p) => {
      const lights = await askedAt(p, readmeAsked.sound.title, "Sound", "Subtitles");
      return async () => {
        await lights();
      };
    },
  },
  // Audio only's library type set to Music, below where its files go then.
  tableLibrary: {
    alone: true,
    size: inTable(980),
    to: async (p) => {
      await editorGroup(p, "Audio only", "Library");
      await p.getByRole("combobox", { name: "Library type" }).click();
      await p.getByRole("option", { name: /^Music/ }).click();
      await p
        .locator("main")
        .getByRole("button", { name: /^Where files go\b/ })
        .click();
      await pointAway(p);
      const files = await headed(p, "Where files go");
      return async () => {
        await scrolledTo(files);
      };
    },
  },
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
  // The Library's two rows of the features' table: what to go on with and the
  // filters, and a course's page.
  tableShelf: { scenario: "own-library", size: inTable(1020), to: libraryScreen },
  tableCourse: { scenario: "own-library", size: inTable(900), to: coursePage },
  // Alone, both: a lesson that plays moves where it was left.
  // Tall enough for its settings where a long word takes a second line.
  player: {
    scenario: "own-library",
    alone: true,
    size: { width: 766, height: 766 },
    to: playerSettings,
  },
  note: {
    scenario: "own-library",
    alone: true,
    to: (p) =>
      noteWritten(p, (language) => {
        const { lessonNote } = wordsIn(language);
        if (lessonNote === undefined)
          throw new Error(`readme-words.json has no lessonNote in ${language}`);
        return lessonNote;
      }),
  },
};

// The download shortcut's picture: its keys beside `png`, the row it started, or `stacked` above it.
const besideKeys = (
  b: Browser,
  up: Up,
  scheme: Scheme,
  language: string,
  png: Buffer,
  stacked: boolean,
) => {
  const w = wordsIn(language);
  const { nav } = JSON.parse(
    fs.readFileSync(path.join(root, "src", "locales", `${language}.json`), "utf8"),
  ) as { readonly nav: { readonly queue: string } };
  return onPage(
    b,
    up.url,
    "readme-hotkey.html",
    {
      language,
      scheme,
      // Wide enough for the picture, which takes its own width.
      size: { width: 1600, height: 760 },
      slots: {
        SHAPE: stacked ? "stacked" : "",
        CTRL: escaped(w.ctrl),
        SHIFT: escaped(w.shift),
        DOWNLOADS: escaped(nav.queue),
        ROW: pictureUrl("png", png),
        NOTE: escaped(w.note),
      },
    },
    (p) => p.locator(".frame").screenshot({ omitBackground: true }),
  );
};

// The smallest the card's slogan may get, in pixels of its 54, to be read at a phone's width.
const SMALLEST = 40;

// The card in each of `languages`, as JPEG, and `big`, the PNG at twice its size that is made from:
// the slogan's two ways in, as two dark windows of the app: Downloads just
// after a paste of a video's link, looked up, its choices beside it; and behind
// it Explore on a channel's page.  The card's foot cuts both.  Drawn at twice its pixels,
// so small text stays sharp in the JPEG.
const cardsOf = async (
  b: Browser,
  up: Up,
  languages: ReadonlyArray<string>,
): Promise<ReadonlyMap<string, { readonly big: Buffer; readonly jpg: Buffer }>> => {
  const dark = (shot: Shot, size: Size) => take(b, up, "dark", shot, { size, languages });
  const paste = await dark({ sidebar: true, to: pasteOne }, BESIDE_SIZE);
  const browse = await dark({ to: explore }, { width: EXPLORE_WIDTH, height: 780 });
  const mascot = fs.readFileSync(path.join(root, "src", "assets", "mascot", "main.png"));
  const cards = new Map<string, { big: Buffer; jpg: Buffer }>();
  for (const language of languages) {
    const [first, second] = wordsIn(language).slogan;
    const slots = {
      MASCOT: pictureUrl("png", mascot),
      // Chinese and Japanese put no space between the slogan's halves.
      HEAD: `${escaped(first)}${/^(zh|ja)/.test(language) ? "" : " "}<em>${escaped(second)}</em>`,
      BROWSE: pictureUrl("png", browse.get(language)!),
      PASTE: pictureUrl("png", paste.get(language)!),
    };
    const size = { width: 1200, height: 630 };
    const card = await onPage(
      b,
      up.url,
      "readme-banner.html",
      { language, scheme: "dark", size, slots },
      async (page) => {
        // The slogan as large as the design has it, or as the card leaves room for.
        const fits = await page.locator(".head").evaluate((head) => {
          const full = parseFloat(getComputedStyle(head).fontSize);
          const copy = getComputedStyle(head.parentElement!);
          const room =
            head.parentElement!.clientWidth -
            parseFloat(copy.paddingLeft) -
            parseFloat(copy.paddingRight);
          const px = Math.min(full, Math.floor((full * room) / head.getBoundingClientRect().width));
          head.style.fontSize = `${px}px`;
          return px;
        });
        if (fits < SMALLEST)
          throw new Error(`${language}: the slogan fits the card only at ${fits} pixels`);
        const big = await page.locator(".frame").screenshot();
        // At its own size, drawn down from twice it.
        const data = await page.evaluate(
          async (src) => {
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
          },
          pictureUrl("png", big),
        );
        return { big, jpg: Buffer.from(data.slice(data.indexOf(",") + 1), "base64") };
      },
    );
    cards.set(language, card);
  }
  return cards;
};

const CARD = /build\/banners\/[A-Za-z-]+-[a-f0-9]{10}\.jpg/g;

// Writes each language's card under its hash, lists it in the manifest, points
// the README in its language at it, and last drops the one it replaces.
const saveCards = (cards: ReadonlyMap<string, { readonly jpg: Buffer }>) => {
  const listed = path.join(banners, "manifest.json");
  const manifest: Record<string, { image: string; slogan: string; sha256: string }> = JSON.parse(
    fs.readFileSync(listed, "utf8"),
  );
  const texts = new Map(
    shippedLanguages.map((l) => [l, fs.readFileSync(path.join(checkout, readmeIn(l)), "utf8")]),
  );
  for (const [language, { jpg }] of cards) {
    if (texts.get(language)!.match(CARD)?.length !== 1)
      throw new Error(
        `${readmeIn(language)} shows no card (build/banners/<language>-<hash>.jpg) to update`,
      );
    const sha256 = createHash("sha256").update(jpg).digest("hex");
    const image = `build/banners/${language}-${sha256.slice(0, 10)}.jpg`;
    fs.writeFileSync(path.join(checkout, image), jpg);
    manifest[language] = { image, slogan: wordsIn(language).slogan.join("<br>"), sha256 };
    console.log(`${image}  ${Math.round(jpg.length / 1024)} kB`);
  }
  fs.writeFileSync(listed, `${JSON.stringify(manifest, null, 2)}\n`);
  const pointed = (l: string) =>
    cards.has(l) ? texts.get(l)!.replace(CARD, manifest[l]!.image) : texts.get(l)!;
  // A translation names the README.md it was made from by its git blob
  // (scripts/readme-check.ts); a new card leaves it nothing to translate.
  const [was, is] = [blobOf(texts.get("en")!), blobOf(pointed("en"))];
  for (const [l, text] of texts) {
    const now = pointed(l).replace(was, is);
    if (now !== text) fs.writeFileSync(path.join(checkout, readmeIn(l)), now);
  }
  const kept = new Set(Object.values(manifest).map(({ image }) => path.basename(image)));
  for (const f of fs.readdirSync(banners))
    if (f.endsWith(".jpg") && cards.has(f.slice(0, -"-0123456789.jpg".length)) && !kept.has(f))
      fs.rmSync(path.join(banners, f));
  picturesWereTaken([...cards.keys()].map((l) => path.join(checkout, manifest[l]!.image)));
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
await buildRenderer();
const browser = await launch();
try {
  if (card !== undefined)
    await withWindow(browser, "readme", async (up) =>
      fs.writeFileSync(card, (await cardsOf(browser, up, ["en"])).get("en")!.big),
    );
  else {
    // Those that need the real tools are left out where there are none, unless named.
    const missing = (s: Shot) =>
      only.length === 0 &&
      ((s.scenario === "finished-video" && devToolsFolder() === undefined) ||
        (s.scenario === "own-library" && !canMakeLibrary()));
    const taken = Object.entries(shots).filter(([n, s]) => wanted(n) && !missing(s));
    const left = Object.entries(shots).filter(([, s]) => missing(s));
    if (left.length > 0)
      console.log(
        `Not taken, as they need a dev tools cache (ARROXY_DEV_TOOLS), or an FFmpeg for the Library's: ${left.map(([n]) => n).join(", ")}`,
      );
    const save = async (name: string, scheme: Scheme, language: string, png: Buffer, up: Up) =>
      savePicture(
        browser,
        `${name}-${scheme}`,
        language,
        name === "hotkey" || name === "tableHotkey"
          ? await besideKeys(browser, up, scheme, language, png, name === "tableHotkey")
          : png,
      );
    const look = { size: windowSize, save };
    if (english) await takeAll(browser, taken, { ...look, themes: schemes, languages: ["en"] });
    if (others.length > 0)
      await takeAll(browser, taken, { ...look, themes: ["dark"], languages: others });
    if (wanted("banner"))
      await withWindow(browser, "readme", async (up) => {
        const cards = await cardsOf(browser, up, languages);
        oneAtATime(() => saveCards(cards));
      });
  }
} finally {
  await browser.close();
}

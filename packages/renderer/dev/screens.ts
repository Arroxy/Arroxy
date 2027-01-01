// The ways to the screens that more than one set of pictures shows, for a
// shot's `to` (shots.ts): the demo's (`readme`, `readme-asks`), the finished
// video's (`finished-video`) and the Library's (`own-library`).

import * as fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { artwork, palettes } from "@arroxy/dev/artwork";
import { readme, readmeAsked } from "@arroxy/dev/catalog";
import { finishedVideo } from "./finished.ts";
import { course, lesson } from "./ownLibrary.ts";
import { headed, held, over, pointAway, row, scrolledTo, sectionOf, sidebar } from "./shots.ts";

/** Opens the pane of the download `title` asks about, once its Download says what it makes. */
export const choose = async (p: Page, title: string) => {
  await row(p, title).getByRole("button", { name: "Choose" }).click();
  await p
    .getByRole("button", { name: /^Download/ })
    .last()
    .waitFor();
  await pointAway(p);
};

/** The same of one video, whose Download says its size too. */
export const chooseVideo = async (p: Page, title: string) => {
  await choose(p, title);
  await p.getByText(/sound track.* · [\d.]+ [MG]B$/).waitFor();
};

/** The channel's page Explore shows, and the link to a video in that channel's playlist. */
export const PAGE = `https://${readme.host}/videos`;
export const PASTED = `https://${readme.host}/item/r-coast1?list=r-coast`;

/** Pastes `PASTED`, looked up, its playlist too: its card, with a Download for the video and one for the playlist. */
export const pasteInList = async (p: Page) => {
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await p.evaluate((l) => navigator.clipboard.writeText(l), PASTED);
  await p.getByRole("button", { name: "Paste", exact: true }).click();
  // The look-up answers in parts: the playlist, then the video.
  await p.getByText("Harbour at sunrise").first().waitFor();
  await p.getByText("In the playlist Along the coast · 4 videos").waitFor();
  await p.getByRole("button", { name: "The playlist", exact: true, disabled: false }).waitFor();
  await pointAway(p);
};

/** Pastes a link to one video, looked up: its Download, and in a window wide enough its choices beside it. */
export const pasteOne = async (p: Page) => {
  // Its name goes on where words are searched for, which a release may have off.
  const box = p.getByRole("textbox", { name: /^Links to download/ });
  await box.fill(`https://${readme.host}/item/${readmeAsked.quality.id}`);
  await box.press("Enter");
  // The choices are in once Download says what it gets.
  await p.getByText(/sound track.* · [\d.]+ [MG]B$/).waitFor();
  await pointAway(p);
};

/**
 * The narrowest window that shows a question beside Downloads and the open
 * sidebar, for a picture drawn smaller than the window, whose words must still
 * be read.
 */
export const BESIDE_SIZE = { width: 1180, height: 787 };

/** A window wide enough for Explore's bar, with the window's buttons in it, to keep to one line in every language. */
export const EXPLORE_WIDTH = 1100;

/**
 * Explore on the channel's page, invented (readme-channel.html) and drawn
 * where the window asks the app's shell to lay the page, as the shell lays
 * its page view.  Answers the shot, which lays the page again wherever the
 * window's language moves it.
 */
export const explore = (p: Page) => exploreWith(p, false);
/** The same, with Downloads in its panel beside the page. */
export const exploreBesideDownloads = (p: Page) => exploreWith(p, true);
const exploreWith = async (p: Page, downloads: boolean): Promise<() => Promise<void>> => {
  await sidebar(p).getByRole("button", { name: "Explore" }).first().click();
  if (downloads) await p.getByRole("button", { name: /^Show Downloads/ }).click();
  // Off the sidebar, where a button's hint would cover the page, and an
  // address opens nothing under one.
  await pointAway(p);
  const address = p.getByRole("textbox", { name: "Address" });
  // The home page opens first, over an address typed before it has.  The field
  // is a new one for each page, so each wait finds it anew.
  await p.waitForFunction(
    () => document.querySelector<HTMLInputElement>("input[name=address]")!.value !== "",
  );
  await address.fill(PAGE);
  await address.press("Enter");
  await pointAway(p);
  await p.waitForFunction((page) => {
    const field = document.querySelector<HTMLInputElement>("input[name=address]")!;
    // Typed, it says so before the shell has opened it.
    return field.value === page && field.defaultValue === page;
  }, PAGE);
  const page = fs
    .readFileSync(path.join(import.meta.dirname, "readme-channel.html"), "utf8")
    .replace(/\{\{art:([\w-]+):(\w+)\}\}/g, (_, seed: string, sky: keyof typeof palettes) => {
      if (!(sky in palettes)) throw new Error(`readme-channel.html names no such sky: ${sky}`);
      return `data:image/png;base64,${Buffer.from(artwork(seed, palettes[sky])).toString("base64")}`;
    });
  await p.evaluate((html) => {
    const frame = document.createElement("iframe");
    frame.id = "channel";
    frame.srcdoc = html;
    document.body.append(frame);
  }, page);
  await p.frameLocator("#channel").getByText("Slow Sky Films").waitFor();
  return async () => {
    // Where the window last asked the shell to lay the page, once that is
    // where its page's area is now.  A right-to-left language moves the area
    // without changing its size, which the window measures anew only on a
    // resize; between two polls it has a frame to.
    await p.waitForFunction(
      () => {
        window.dispatchEvent(new Event("resize"));
        const last = (globalThis as any).standIn.places.at(-1);
        if (last?._tag !== "show") return false;
        const frame = document.getElementById("channel")!;
        frame.style.display = "none";
        const at = last.bounds;
        for (let e = document.elementFromPoint(at.x + 2, at.y + 2); e; e = e.parentElement) {
          const r = e.getBoundingClientRect();
          if (r.x !== at.x || r.y !== at.y || r.width !== at.width || r.height !== at.height)
            continue;
          frame.style.cssText = `position: fixed; left: ${at.x}px; top: ${at.y}px; width: ${at.width}px; height: ${at.height}px; border: 0; z-index: 50`;
          return true;
        }
        return false;
      },
      undefined,
      { polling: 100 },
    );
  };
};

/** The question of the download `title`, its sections whose headings start `sections` lit, the first at the pane's top. */
export const askedAt = async (p: Page, title: string, ...sections: ReadonlyArray<string>) => {
  await chooseVideo(p, title);
  return sectionsLit(p, ...sections);
};

/** The shot of the open question at the first of `sections`, all of them lit. */
export const sectionsLit = async (p: Page, ...sections: ReadonlyArray<string>) => {
  const headings = await Promise.all(sections.map((s) => headed(p, s)));
  const lights = over(...(await Promise.all(headings.map(sectionOf))));
  return async () => {
    await scrolledTo(headings[0]!);
    return lights();
  };
};

/** The playlist's question, open, its rows lit. */
export const lessons = async (p: Page) => {
  const rows = await p
    .getByText(readme.lessons[0]!)
    .last()
    .evaluateHandle((e) => e.closest<HTMLElement>("[role=presentation]")!);
  return over(rows.asElement()!);
};

/** The playlist's question with a profile for each video: one lesson kept in 4K, two as sound only. */
export const profilePerLesson = async (p: Page) => {
  await choose(p, readme.list);
  await p.getByRole("button", { name: "A different profile for some" }).click();
  for (const [lesson, profile] of [
    [0, "4K video"],
    [2, "Audio only"],
    [3, "Audio only"],
  ] as const) {
    await p.getByRole("combobox", { name: `Profile for ${readme.lessons[lesson]}` }).click();
    await p.getByRole("option", { name: profile, exact: true }).click();
  }
  await pointAway(p);
  return lessons(p);
};

/** The profile new downloads use, in Profiles. */
export const profileEditor = async (p: Page) => {
  await sidebar(p)
    .getByRole("button", { name: /^Profiles/ })
    .click();
  await p.getByRole("button", { name: "New profile" }).waitFor();
  await pointAway(p);
};

/** Profiles on `profile`, its group of choices whose heading starts `group` opened; answers that heading. */
export const editorGroup = async (p: Page, profile: string, group: string) => {
  await sidebar(p)
    .getByRole("button", { name: /^Profiles/ })
    .click();
  await p.getByRole("row", { name: new RegExp(`^${profile}`) }).click();
  await p
    .locator("main")
    .getByRole("button", { name: new RegExp(`^${group}\\b`) })
    .click();
  const heading = await headed(p, group);
  await scrolledTo(heading);
  return heading;
};

/** A drawing course's question, two of its chapters picked: the first, and Shift on the last. */
export const chaptersPicked = async (p: Page) => {
  await chooseVideo(p, readmeAsked.part.title);
  await p.getByRole("button", { name: "Pick a part…" }).click();
  await p.getByRole("option", { name: /Lines and shapes/ }).click();
  await p.getByRole("option", { name: /Light and shadow/ }).click({ modifiers: ["Shift"] });
  await pointAway(p);
  const heading = await headed(p, "Part to download");
  const lights = over(await sectionOf(heading));
  return async () => {
    await scrolledTo(heading);
    return lights();
  };
};

/** Agents: the apps a click adds Arroxy to, and the prompt for a coding agent. */
export const agentsScreen = async (p: Page) => {
  await sidebar(p).getByRole("button", { name: "Agents" }).first().click();
  await p.locator('[data-found="Coding agents"]').waitFor();
  await pointAway(p);
};
/** The window for `agentsScreen`, down to the row after both. */
export const AGENTS_SIZE = { width: 766, height: 520 };

/** Leaves Downloads with only what finished. */
export const onlyFinished = (p: Page) => p.getByRole("button", { name: /^Finished/ }).click();

/** Opens the menu of the finished video (`finished-video`), all its actions on the file listed. */
export const videoMenu = async (p: Page) => {
  await onlyFinished(p);
  await row(p, finishedVideo.title)
    .getByRole("button", { name: `More for ${finishedVideo.title}` })
    .click();
  const menu = p.getByRole("menu");
  await menu.getByRole("menuitem", { name: "SponsorBlock" }).waitFor();
  return menu;
};
/**
 * The window for `videoMenu`, tall enough for the languages whose longer words
 * take two lines in it: a lower one cuts the menu off without an error.
 */
export const VIDEO_MENU_SIZE = { width: 766, height: 1000 };

const rowsOf = (p: Page, grid: string) => p.getByRole("grid", { name: grid }).getByRole("row");

/** The Library as pictures (`own-library`), what to go on with over it, every picture in. */
export const libraryScreen = async (p: Page) => {
  await sidebar(p).getByRole("button", { name: "Library", exact: true }).click();
  await rowsOf(p, "Library").filter({ hasText: course.title }).waitFor();
  // Each is made of its file as it is asked for: until then a tile has its icon.
  await p.waitForFunction(() => {
    const tiles = [...document.querySelectorAll("[role=grid] [role=row]")];
    return tiles.every((t) => t.querySelector("img") !== null);
  });
  await pointAway(p);
};

/** The page of the course in the Library, its lessons in their sections. */
export const coursePage = async (p: Page) => {
  await libraryScreen(p);
  await rowsOf(p, "Library").filter({ hasText: course.title }).focus();
  await p.keyboard.press("Enter");
  await rowsOf(p, course.title).first().waitFor();
  await pointAway(p);
};

/** The course's lesson that was left midway, gone on with and stopped at `lesson.at`, its subtitles on; answers its player. */
export const lessonPlayed = async (p: Page) => {
  await coursePage(p);
  await p
    .getByRole("button", { name: /^Go on/ })
    .first()
    .click();
  const player = p.getByRole("group", { name: "Video player" });
  await player.getByRole("button", { name: "Pause", exact: true }).click();
  await player.getByRole("button", { name: "Show the words on the video" }).click();
  // The same moment in every picture.
  await player.locator("video").evaluate(
    (v: HTMLVideoElement, at) =>
      new Promise<void>((done) => {
        v.addEventListener("seeked", () => done(), { once: true });
        v.currentTime = at;
      }),
    lesson.at,
  );
  return player;
};

/** That lesson at 1.5×, with the player's settings open and a second language under its subtitles. */
export const playerSettings = async (p: Page) => {
  const player = await lessonPlayed(p);
  await player.getByRole("button", { name: /^Speed: / }).click();
  await p.getByRole("menuitemradio", { name: "1.5×" }).click();
  await player.getByRole("button", { name: "Player settings" }).click();
  await p.getByRole("button", { name: "Second language: None" }).click();
  await p.getByRole("menuitemradio", { name: "Spanish" }).click();
  const panel = await held(p.getByRole("dialog", { name: "Player settings" }));
  await p.mouse.move(0, 0);
  return over(await held(player), panel);
};

/** A note being written at that moment of the lesson, its words by `said` in the window's language. */
export const noteWritten = async (p: Page, said: (language: string) => string) => {
  const player = await lessonPlayed(p);
  await player.getByRole("button", { name: "Note", exact: true }).click();
  const words = await held(p.getByRole("textbox", { name: /^Note at / }));
  const field = (
    await words.evaluateHandle((e) => e.parentElement!.parentElement as HTMLElement)
  ).asElement()!;
  await p.mouse.move(0, 0);
  const lights = over(await held(player), field);
  return async () => {
    await words.fill(said(await p.evaluate(() => document.documentElement.lang)));
    return lights();
  };
};

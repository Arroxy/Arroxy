// Which button stands as a page changes under a pointer at rest, over hand-made
// pages in a browser without a window, on a clock the test sets.

import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { withoutBanners } from "../../../scripts/mac-banners.ts";
import { openMade, scriptOf } from "./made.ts";
import type { Ask } from "./float.ask.ts";
import { chromiumProgram } from "./rig.ts";

let browser: Browser;
let script: string;
beforeAll(async () => {
  [script, browser] = await Promise.all([
    scriptOf("float.ask.ts", "ask"),
    withoutBanners(chromium).then((args) =>
      chromium.launch({ ...chromiumProgram(), args: [...args] }),
    ),
  ]);
});
afterAll(() => browser?.close());

const K = "https://kites.example";
const FILM = (id: string, w = 480) =>
  `<video id="${id}" src="/media/${id}.mp4" style="width:${w}px;height:270px"></video>`;
const PICTURE = `<img alt="" style="display:block;width:480px;height:270px">`;
/** A card with room around it, so its button stands beside the picture. */
const card = (n: number) =>
  `<div class="card" id="card${n}" style="width:480px;margin:80px 0 0 300px"><a href="/watch/${n}"><div class="screen">${FILM("v" + n)}</div></a><h3><a href="/watch/${n}">Film ${n}</a></h3></div>`;

/** What the site does to its page. */
const change = (page: Page, to: string, html: string) =>
  page.evaluate(([to, html]) => void (document.querySelector(to!)!.innerHTML = html!), [to, html]);

it.concurrent.each<{
  readonly name: string;
  readonly url?: string;
  readonly body: string;
  /** What happens once the button stands at the first film and the pointer rests there. */
  readonly does: (page: Page) => Promise<unknown>;
  readonly button: string | undefined;
}>([
  {
    name: "stays as a card puts another player in its video's place",
    body: card(1) + card(2),
    does: (page) => change(page, "#card1 .screen", FILM("again")),
    button: `1 ${K}/watch/1`,
  },
  {
    name: "stays as a card shows its picture once more",
    body: card(1) + card(2),
    does: (page) => change(page, "#card1 .screen", PICTURE),
    button: `1 ${K}/watch/1`,
  },
  {
    name: "stays as the card shows its picture once more the moment the pointer leaves it for the button",
    body: card(1) + card(2),
    does: async (page) => {
      await page.evaluate((picture) => {
        const screen = document.querySelector("#card1 .screen")!;
        screen.addEventListener("mouseleave", () => void (screen.innerHTML = picture));
      }, PICTURE);
      await page.mouse.move(660, 57, { steps: 10 });
    },
    button: `1 ${K}/watch/1`,
  },
  {
    name: "goes as the pointer leaves that card",
    body: card(1) + card(2),
    does: async (page) => {
      await change(page, "#card1 .screen", PICTURE);
      await page.mouse.move(1200, 20);
    },
    button: undefined,
  },
  {
    name: "goes as the card turns to a picture of something else",
    body: card(1) + card(2),
    does: (page) => change(page, "#card1", `<a href="/watch/3">${PICTURE}</a>`),
    button: undefined,
  },
  {
    name: "gives way to another film's as the card turns to that",
    body: card(1) + card(2),
    does: (page) => change(page, "#card1", `<a href="/watch/3">${FILM("v3")}</a>`),
    button: `2 ${K}/watch/3`,
  },
  {
    name: "stays as the site writes its film's address in another form",
    url: `${K}/watch/first`,
    body: `<div style="padding:80px 300px">${FILM("v1", 800)}<h1>Film 1</h1></div>`,
    does: (page) => page.evaluate(() => history.replaceState({}, "", "/watch/first?from=home")),
    button: `1 ${K}/watch/first`,
  },
  {
    name: "gives way to another film's as the site turns its player to that",
    url: `${K}/watch?v=first`,
    body: `<div style="padding:80px 300px">${FILM("v1", 800)}<h1>Film 1</h1></div>`,
    does: (page) => page.evaluate(() => history.replaceState({}, "", "/watch?v=second")),
    button: `2 ${K}/watch?v=second`,
  },
  {
    name: "gives way to that of another site's player put over its video",
    body: card(1) + card(2),
    does: (page) =>
      change(
        page,
        "#card1",
        `<iframe src="https://player.example/embed/kite-9" style="width:480px;height:270px"></iframe>`,
      ),
    button: "2 https://player.example/embed/kite-9",
  },
  {
    name: "comes to a film in a box without a place of its own, which the site's styles call fixed and cut off",
    url: `${K}/watch/first`,
    body: `<div style="display:contents;position:fixed;overflow:auto"><div style="padding:80px 300px">${FILM("v1", 800)}</div></div><h1>Film 1</h1>`,
    does: () => Promise.resolve(),
    button: `1 ${K}/watch/first`,
  },
  {
    name: "comes to the film that the wheel brings under it",
    body: card(1) + card(2) + `<div style="height:2000px"></div>`,
    does: (page) => page.mouse.wheel(0, 400),
    button: `2 ${K}/watch/2`,
  },
])("the button at a video under a resting pointer $name", async ({ url, body, does, button }) => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await page.clock.install();
  await openMade(page, { url: url ?? `${K}/`, body });
  await page.evaluate(script);
  const shown = () => page.evaluate(() => (globalThis as unknown as { ask: Ask }).ask());
  await page.mouse.move(5, 5);
  await page.mouse.move(500, 200);
  await page.clock.runFor(1000);
  const first = await shown();
  expect(first).toHaveLength(1);
  // Long after its last move, when nothing new that comes under the pointer is pointed at.
  await page.clock.runFor(5000);
  await does(page);
  await page.clock.runFor(4000);
  expect(await shown()).toEqual(button === undefined ? [] : [button]);
  await page.close();
});

it.concurrent("a press on the button counts in a window that a component of the site's has open, until something of the component's lies over it", async () => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  await page.clock.install();
  await openMade(page, {
    url: `${K}/film/first`,
    body: `<h1>Film 1</h1><kite-window></kite-window>`,
  });
  await page.evaluate(
    (film) => {
      const root = document.querySelector("kite-window")!.attachShadow({ mode: "open" });
      root.innerHTML = `<dialog style="padding:0;border:0;width:1390px;height:780px"><kite-player></kite-player></dialog>`;
      root.querySelector("kite-player")!.attachShadow({ mode: "open" }).innerHTML = film;
      root.querySelector("dialog")!.showModal();
    },
    FILM("v1", 1300),
  );
  await page.evaluate(script);
  const counts = () => page.evaluate(() => (globalThis as unknown as { ask: Ask }).ask.counts());
  await page.mouse.move(5, 5);
  await page.mouse.move(500, 200);
  await page.clock.runFor(1000);
  expect(await counts()).toEqual([true]);
  await page.evaluate(() => {
    const cover = Object.assign(document.createElement("div"), { popover: "manual" });
    cover.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh";
    document.querySelector("kite-window")!.shadowRoot!.querySelector("dialog")!.append(cover);
    cover.showPopover();
  });
  await page.clock.runFor(1000);
  expect(await counts()).toEqual([false]);
  await page.close();
});

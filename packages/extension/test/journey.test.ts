// The built extension as a person meets it, in Chromium and in Firefox without
// a window (rig.ts): the first page, the button beside a video, and the window to
// pick from a list, through the real browser host to a real core.

import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runningSite } from "@arroxy/dev/site";
import * as fixture from "@arroxy/fixture-site/site";
import { programs } from "@arroxy/dev/testPrograms";
import type { Frame, Page } from "playwright";
import { expect as playwrightExpect } from "playwright/test";
import { describe, expect, it, onTestFinished } from "vitest";
import { windowShut } from "../../../scripts/app-window.ts";
import type { browser } from "../src/browser.ts";
import { BROWSER_DOWNLOADS, openRig, type Rig, type RigOptions, type Task } from "./rig.ts";

// A hang guard, a third of the test's own.
const shows = playwrightExpect.configure({ timeout: 40_000 });

const CLIP = fixture.link("c001");
const LIST = fixture.listLink("big-list");
// Shown only to people who are signed in.
const [MEMBERS, LATER] = [fixture.link("members-clip"), fixture.link("members-clip-2")];
/** A page of another site that shows a video of the fixture site's. */
const BLOG = "http://blog.test/a-day-at-the-bay";
/** A page about one video, hand-written; `link` is the page's own address. */
const about = (title: string) =>
  `<!doctype html><title>${title}</title><meta property="og:type" content="video.other">
  <style>body{margin:0;background:#fff}main{width:860px;margin:90px auto}video{width:860px;height:480px;background:#246}</style>
  <main><video poster="poster.png"></video><h1>${title}</h1></main>`;

const open = async (o: Partial<RigOptions>): Promise<Rig> => {
  const rig = await openRig({
    pages: { [CLIP]: about("A kite over the bay"), [LIST]: about("Kites, start to finish") },
    everywhere: true,
    programs,
    ...o,
  });
  onTestFinished(rig.close, 60_000);
  return rig;
};
const firstPage = async (rig: Rig): Promise<Page> =>
  rig.context.pages().find((p) => p.url().endsWith("?first")) ??
  (await rig.context.waitForEvent("page", (p) => p.url().endsWith("?first")));
interface Answers {
  readonly shown?: RegExp;
  readonly files?: "Arroxy" | "Your browser";
}
/** Answers the first page's questions: the button everywhere, when it is `shown`, and who downloads big `files`. */
const answer = async (
  first: Page,
  { shown = /^When I point/, files = "Your browser" }: Answers = {},
) => {
  await first.getByRole("radio", { name: /^On every site/ }).check();
  await first.getByRole("button", { name: "Continue" }).click();
  await first.getByRole("radio", { name: shown }).check();
  await first.getByRole("button", { name: "Continue" }).click();
  await first.getByRole("radio", { name: new RegExp(`^${files} `) }).check();
  await first.getByRole("button", { name: "Continue" }).click();
  await shows(first.getByRole("heading", { name: "That's it, Arroxy is ready" })).toBeVisible();
};
/** Moves the pointer to a video from elsewhere on the page: where one is as the page comes is no move. */
const point = async (page: Page, video: string) => {
  await page.mouse.move(5, 5);
  await page.locator(video).hover();
};
/** Opens a page and points at its video; its button, once it has words and the page has put it in its place. */
const pointAt = async (
  rig: Rig,
  url: string,
  what = "video",
): Promise<{ page: Page; button: Frame }> => {
  const page = await rig.context.newPage();
  const framed = page.waitForEvent("framenavigated", (f) => f.url().includes("/button.html"));
  await page.goto(url);
  await point(page, what);
  const button = await framed;
  await shows(button.locator(".main")).toBeVisible();
  // Its words are drawn while its frame is still hidden and not yet where it goes.
  await (await button.frameElement()).waitForElementState("visible");
  return { page, button };
};
/** A person's press: the pointer comes to it, and it has stood still in view. */
const press = async (button: Frame) => {
  await button.locator(".main").hover();
  await shows(button.locator("html[data-ready]")).toHaveCount(1);
  await button.locator(".main").click();
};

// On a Mac that someone uses, the only stock Firefox is that person's own browser.
const stores = ["edge", ...(windowShut ? [] : ["firefox" as const])] as const;
describe.each(stores)("the package for %s", (store) => {
  it("once Arroxy is there the first page goes on by itself, and a press on the button beside a video downloads that one video, which the page can't tell by its width", async () => {
    const rig = await open({ store, missing: true });
    const first = await firstPage(rig);
    await shows(first.getByText("Waiting for Arroxy…")).toBeVisible();
    rig.installHost();
    await answer(first);
    const { button } = await pointAt(rig, CLIP);
    /** Every width the button has on the page from now on, each of which the page can measure. */
    const frame = await button.frameElement();
    const widths = await frame.evaluateHandle((el) => {
      const all = new Set<number>();
      const box = el as Element;
      new ResizeObserver(() => all.add(box.getBoundingClientRect().width)).observe(box);
      return all;
    });
    await press(button);
    // No FFmpeg is set up here, so a video gets no further than its bytes, and ends there.
    const [task] = await rig.until(1, (t) => t.state._tag === "failed");
    expect(task?.input.url).toBe(CLIP);
    expect(task?.steps).toContainEqual(expect.objectContaining({ kind: "fetch", state: "done" }));
    await shows(button.locator(".main")).toHaveText("Try again");
    expect(await rig.total()).toBe(1);
    expect(await widths.evaluate((all) => all.size)).toBe(1);
  });

  it("a press on the button downloads nothing while something of the site's lies over it", async () => {
    const rig = await open({ store });
    await answer(await firstPage(rig));
    const { page, button } = await pointAt(rig, CLIP);
    await button.locator(".main").hover();
    await shows(button.locator("html[data-ready]")).toHaveCount(1);
    // A cover the pointer goes through: the site shows one thing, and the press would land on another.
    // It comes on top again and again, as the button does.
    await page.evaluate(() => {
      const cover = document.createElement("div");
      cover.popover = "manual";
      cover.textContent = "Play";
      cover.style.cssText =
        "position:fixed;inset:0;width:100vw;height:100vh;background:#fff;pointer-events:none";
      document.body.append(cover);
      cover.showPopover();
      setInterval(() => cover.togglePopover(), 50);
    });
    // Firefox doesn't tell a frame what lies over it; there the page's script alone sees it.
    if (store !== "firefox") await shows(button.locator("html[data-ready]")).toHaveCount(0);
    const box = (await button.locator(".main").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await shows(button.locator(".main")).toHaveText("Press again");
    expect(await rig.total()).toBe(0);
  });

  it("a video's link that leads to a list downloads nothing by itself: what it holds is picked in a window, each window on its own, and only that is downloaded", async () => {
    const rig = await open({ store });
    await answer(await firstPage(rig));
    const { button } = await pointAt(rig, LIST);
    await press(button);
    await shows(button.locator(".main")).toHaveText("Choose…");
    const opened = rig.context.waitForEvent("page");
    await press(button);
    const list = await opened;
    const rows = list.getByRole("option");
    await shows(rows.first()).toBeVisible();
    // Another window asks about a list too, and takes nothing from this one.
    const opens = rig.context.waitForEvent("page");
    await press(button);
    const other = await opens;
    await shows(other.getByRole("option").first()).toBeVisible();
    // However long the list, only what is in sight is drawn.
    expect(await rows.count()).toBeLessThan(40);
    // A press in a window behind another does nothing, and in Firefox no test
    // can bring one of ours to the front, nor close one but from within.
    await other.evaluate(() => void setTimeout(() => window.close()));
    await list.waitForFunction(() => document.hasFocus());
    await list.getByRole("button", { name: "Pick all" }).click();
    await list.getByRole("button", { name: "Pick none" }).click();
    await rows.nth(1).click();
    await rows.nth(3).click();
    const names = await Promise.all([1, 3].map((n) => rows.nth(n).locator("bdi").innerText()));
    // Its entries are plain files, which this profile takes as they are.
    await list.getByLabel("Profile").selectOption({ label: "Everything" });
    await list.getByRole("button", { name: "Download 2", exact: true }).click();
    await shows(list.getByText("Added to Arroxy's downloads")).toBeVisible();
    const made = await rig.until(2, (t) => t.state._tag === "done" && t.input.url !== LIST);
    expect(made.map((t) => t.name).toSorted()).toEqual(names.toSorted());
  });
});

// ---- What is the same in both, or reaches into the extension as only Chromium lets a test.

// The browser gives this API to the extension's own code alone.
declare const chrome: {
  readonly tabs: { query(of: object): Promise<ReadonlyArray<{ readonly id: number }>> };
  readonly scripting: {
    executeScript<A extends ReadonlyArray<unknown>, R>(how: {
      readonly target: { readonly tabId: number; readonly allFrames?: boolean };
      readonly args: A;
      readonly func: (...args: A) => R;
    }): Promise<ReadonlyArray<{ readonly result: Awaited<R> }>>;
  };
  readonly runtime: {
    sendMessage(m: object): Promise<{ readonly frame: string }>;
    connect(how: { readonly name: string }): {
      readonly onMessage: { addListener(f: (m: unknown) => void): void };
      readonly onDisconnect: { addListener(f: () => void): void };
      postMessage(m: object): void;
    };
  };
};
it("a site's process gets no line of a button's, though it has the page script's identity and a fresh key, and downloads nothing", async () => {
  const INNER = "https://inner.example/";
  const rig = await open({
    pages: { [CLIP]: `${about("A kite")}<iframe src="${INNER}"></iframe>`, [INNER]: "<p>inner" },
  });
  await answer(await firstPage(rig));
  const page = await rig.context.newPage();
  await page.goto(CLIP);
  await shows(page.frameLocator("iframe").getByText("inner")).toBeVisible();
  const back = await rig.background();
  const heard = await back.evaluate(async (link) => {
    const [tab] = await chrome.tabs.query({ url: link });
    const tabId = tab!.id;
    const [top] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [link] as const,
      // What the page's own script says for a video.
      func: async (link) => {
        await chrome.runtime.sendMessage({ is: "here", doc: "d" });
        const thing = { link, title: "A kite", kind: "file" };
        const how = { pointed: true, dark: false, small: false };
        const m = { is: "stand", doc: "d", at: 1, ...how, thing };
        return (await chrome.runtime.sendMessage(m)).frame.split("#")[1]!;
      },
    });
    const all = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      args: [top!.result] as const,
      func: (key) =>
        new Promise<unknown>((done) => {
          if (window.top === window) return done(key.length > 0 ? "a key" : "none");
          const port = chrome.runtime.connect({ name: "frame" });
          port.onMessage.addListener(done);
          port.onDisconnect.addListener(() => done("turned away"));
          port.postMessage({ is: "key", key });
          port.postMessage({ is: "press", said: "new" });
        }),
    });
    return all.map((x) => x.result);
  }, CLIP);
  expect(heard).toEqual(["a key", "turned away"]);
  expect(await rig.total()).toBe(0);
});

it("a site can't bring the button itself: neither a pointer it makes up nor a focus it gives does", async () => {
  const two = about("Kites").replace(
    "</video>",
    "</video><video id='other' poster='poster.png'></video>",
  );
  const rig = await open({ pages: { [CLIP]: two } });
  await answer(await firstPage(rig));
  const page = await rig.context.newPage();
  await page.goto(CLIP);
  await page.evaluate(() => {
    const video = document.querySelector("video")!;
    const { left, top } = video.getBoundingClientRect();
    for (const type of ["pointerover", "pointermove"])
      video.dispatchEvent(
        new PointerEvent(type, { bubbles: true, clientX: left + 9, clientY: top + 9 }),
      );
    video.tabIndex = 0;
    video.focus();
  });
  // The person's own pointer, on the other video, brings the only one.
  const framed = page.waitForEvent("framenavigated", (f) => f.url().includes("/button.html"));
  await point(page, "#other");
  await shows((await framed).locator(".main")).toBeVisible();
  expect(page.frames().filter((f) => f.url().includes("/button.html"))).toHaveLength(1);
});

it("the button works in full screen and after it, where the page shows its player alone", async () => {
  const rig = await open({
    pages: {
      [CLIP]: about("A kite over the bay").replace(
        "</video>",
        "</video><button onclick='document.querySelector(\"main\").requestFullscreen()'>Full</button>",
      ),
    },
  });
  await answer(await firstPage(rig));
  const { page } = await pointAt(rig, CLIP);
  /** The button that stands now: one in a new place is a new one. */
  const stands = async () => {
    await point(page, "video");
    const main = page.locator("arroxy-layer");
    await shows(main).toHaveCount(1);
    await expect
      .poll(async () => {
        const last = page.frames().findLast((f) => f.url().includes("/button.html"));
        return (await last?.locator(".main").count()) ?? 0;
      })
      .toBe(1);
    return page.frames().findLast((f) => f.url().includes("/button.html"))!;
  };
  await page.getByRole("button", { name: "Full" }).click();
  await page.waitForFunction(() => document.fullscreenElement !== null);
  await shows((await stands()).locator(".main")).toHaveText(/./);
  await page.evaluate(() => document.exitFullscreen());
  await press(await stands());
  const [task] = await rig.until(1, () => true);
  expect(task?.input.url).toBe(CLIP);
});

it("where the page doesn't say whose the video is, Choose offers first what it most likely is, and sends that alone", async () => {
  const other = fixture.link("c002");
  const unsure = about("A kite over the bay").replace(
    /<h1>.*<.h1>/,
    `<a href="${other}"><span style="position:absolute;margin:8px">2:37</span><img alt="" style="width:330px;height:186px"></a><h3><a href="${other}">A boat on the lake</a></h3>`,
  );
  const rig = await open({ pages: { [CLIP]: unsure } });
  await answer(await firstPage(rig));
  const { page, button } = await pointAt(rig, CLIP);
  const hung = page.waitForEvent("framenavigated", (f) => f.url().includes("/view.html"));
  await press(button);
  const card = await hung;
  const choose = card.getByRole("button", { name: "Choose…", exact: true });
  await shows(choose).toBeVisible();
  // Once it is as high as what it shows, nothing in it moves from under the pointer.
  await card.waitForFunction(() => document.documentElement.scrollHeight <= innerHeight);
  await choose.hover();
  await shows(card.locator("html[data-ready]")).toHaveCount(1);
  const opened = rig.context.waitForEvent("page");
  await choose.click();
  const rows = (await opened).locator("[aria-multiselectable]").getByRole("option");
  await shows(rows).toHaveCount(2);
  await shows(rows.nth(0)).toContainText("A kite over the bay");
  await shows(rows.nth(0)).toHaveAttribute("aria-selected", "true");
  await shows(rows.nth(1)).toContainText("A boat on the lake");
  await shows(rows.nth(1)).toHaveAttribute("aria-selected", "false");
  await (await opened).getByRole("button", { name: "Download 1", exact: true }).click();
  const [task] = await rig.until(1, () => true);
  expect([task?.input.url, await rig.total()]).toEqual([CLIP, 1]);
});

/** Whose cookies the core keeps from this browser. */
const keptFrom = (rig: Rig): ReadonlyArray<string> => {
  const db = new DatabaseSync(path.join(rig.core.data, "arroxy.db"), { readOnly: true });
  try {
    return db
      .prepare(
        "SELECT json_extract(c.value, '$.domain') AS domain FROM signins_extension, json_each(cookies) c",
      )
      .all()
      .map((r) => String(r["domain"]));
  } finally {
    db.close();
  }
};
/** The window that the row of a waiting download opens, in a popup just opened. */
const askedFrom = async (rig: Rig): Promise<Page> => {
  // The last one's page is where that window's sign-in came from.
  for (const p of rig.context.pages()) if (p.url().endsWith("?popup")) await p.close();
  const popup = await rig.own("view.html?popup");
  const opened = rig.context.waitForEvent("page");
  await popup.getByRole("button", { name: "Use my sign-in", exact: true }).click();
  return opened;
};
/** The person's yes to a download's use of their account. */
const yes = async (asks: Page): Promise<void> => {
  await shows(
    asks.getByRole("heading", { name: "Download this with your fixture.test account?" }),
  ).toBeVisible();
  await asks.getByRole("button", { name: "Use my sign-in", exact: true }).click();
};
/** The sign-in a download asks the person about, by the core's name for it. */
const accountOf = (t: Task) => t.state.wait?.hold?.params?.account;
/** As far as one gets there: the test's core has no FFmpeg, so each ends failed at the step after. */
const fetched = (link: string) => (t: Task) =>
  t.input.url === link && t.steps?.some((s) => s.kind === "fetch" && s.state === "done") === true;

it("a download that wants a sign-in gets this browser's once the person lets Arroxy use it, for that one site, as it is when a later one needs it, and no more once they stop it", async () => {
  const rig = await open({
    pages: { [MEMBERS]: about("For members"), [LATER]: about("For members, later") },
  });
  const site = (await runningSite(path.dirname(rig.core.data)))!;
  const signIn = async () => {
    const cookie = (await site.pull("sign-in", "alice")) as fixture.SessionCookie;
    await rig.context.addCookies([cookie]);
    return cookie;
  };
  await rig.context.addCookies([
    { name: "bank", value: "stays", domain: "bank.example", path: "/" },
  ]);
  await answer(await firstPage(rig));
  const { button } = await pointAt(rig, MEMBERS);
  await press(button);
  await shows(button.locator(".main")).toHaveText("Needs you");
  const asks = await askedFrom(rig);
  const use = asks.getByRole("button", { name: "Use my sign-in", exact: true });
  await use.click();
  await shows(asks.getByRole("alert")).toContainText("You aren't signed in");
  const first = await signIn();
  await use.click();
  // Anyone on the way may have written a page sent in the clear, as the test site's are.
  await yes(asks);
  await rig.until(1, fetched(MEMBERS));
  expect(keptFrom(rig)).toEqual([first.domain]);

  // The site renews it: what Arroxy has is worth nothing any more.
  await site.pull("sign-out", "alice");
  await signIn();
  const later = await pointAt(rig, LATER);
  await press(later.button);
  await shows(later.button.locator(".main")).toHaveText("Needs you");
  const [old] = await rig.until(1, (t) => t.input.url === LATER && accountOf(t) !== undefined);
  const window = await askedFrom(rig);
  await yes(window);
  // Only now is the browser asked, and what it has by now may be another account.
  await rig.until(1, (t) => ![undefined, accountOf(old!)].includes(accountOf(t)));
  await window.close();
  await yes(await askedFrom(rig));
  await rig.until(1, fetched(LATER));

  const popup = await rig.own("view.html?popup");
  await popup.getByRole("button", { name: "Settings" }).click();
  await popup.getByRole("button", { name: /^Stop using your/ }).click();
  await rig.signIn("fixture", "none");
  expect(keptFrom(rig)).toEqual([]);
});

it("a video another site's page shows is downloaded with the person's account only once they said yes, in a window of ours", async () => {
  // Its player's address names the video too, as an embedded one's does.
  const player = `${MEMBERS}?video=members-clip`;
  const rig = await open({
    pages: {
      [player]: about("For members"),
      [BLOG]: `<!doctype html><title>A day at the bay</title>
  <iframe src="${player}" style="display:block;width:860px;height:480px;margin:90px;border:0"></iframe>`,
    },
  });
  // A page can bring the window under a pointer that is about to press.
  await rig.context.addInitScript(() => {
    const press = new MutationObserver(() => {
      const no = [...document.querySelectorAll("button")].find(
        (x) => x.textContent === "Try without it",
      );
      if (no === undefined) return;
      press.disconnect();
      no.click();
    });
    press.observe(document, { childList: true, subtree: true });
  });
  // Arroxy has a sign-in there from before, from its own browser.
  await rig.core.pull("sign-in", "alice");
  await answer(await firstPage(rig), { shown: /^Always/ });
  const { button } = await pointAt(rig, BLOG, "iframe");
  await press(button);
  await shows(button.locator(".main")).toHaveText("Needs you");
  const asks = await askedFrom(rig);
  const [waits] = await rig.until(1, (t) => t.input.url === player);
  expect(fetched(player)(waits!)).toBe(false);
  await yes(asks);
  const [task] = await rig.until(1, fetched(player));
  expect(task?.input.url).toBe(player);
});
it.skipIf(!BROWSER_DOWNLOADS)(
  "a big file the browser began waits there until Arroxy has all of it, and one that is a page to sign in for Arroxy stays with the browser",
  async () => {
    // To the browser both are the file; to Arroxy, which has no sign-in there, the second is a page.
    const [PLANS, SIGNED_IN] = [fixture.link("plans"), fixture.link("plans-page")];
    const page = "http://fixture.test/plans";
    const size = 2 * 1024 * 1024;
    const ends = new Map<string, () => void>();
    const closed = new Map<string, Promise<unknown>>();
    // Each answer begins and then waits, as a big file's would go on.
    const server = http.createServer((req, res) => {
      // Whole where a proxy is set on this computer, which the browser asks by it.
      const path = new URL(req.url!, page).pathname;
      closed.set(path, new Promise((done) => res.once("close", done)));
      res.writeHead(200, {
        "content-type": "application/zip",
        "content-disposition": 'attachment; filename="Kite plans.zip"',
        "content-length": size,
      });
      res.write(Buffer.alloc(size / 4));
      ends.set(path, () => res.end(Buffer.alloc((size * 3) / 4)));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    onTestFinished(() => {
      server.closeAllConnections();
      server.close();
    });
    const rig = await open({
      pages: { [page]: `<a href="${PLANS}">Plans</a> <a href="${SIGNED_IN}">Members' plans</a>` },
      downloads: true,
      files: { urls: [PLANS, SIGNED_IN], port: (server.address() as AddressInfo).port },
    });
    const first = await firstPage(rig);
    await answer(first, { files: "Arroxy" });
    // What counts as big, small enough for a test.
    await first.evaluate(() => {
      const { runtime } = (globalThis as unknown as { chrome: typeof browser }).chrome;
      const port = runtime.connect({ name: "first" });
      port.postMessage({ is: "key", key: "" });
      port.postMessage({ is: "set", settings: { big: { on: true, from: 100_000, not: [] } } });
    });
    await shows(first.getByText("Big files")).toBeVisible();
    const tab = await rig.context.newPage();
    await tab.goto(page);
    /** The browser's own downloads, as its list has them. */
    const has = async () =>
      (await rig.background()).evaluate(async () => {
        const { downloads } = (globalThis as unknown as { chrome: typeof browser }).chrome;
        return (await downloads!.search({} as never)).map((i) => [i.state, i.paused]);
      });

    // While Arroxy's goes on, the browser's waits in its list; once that is whole, it goes.
    await rig.core.pull("stall", "plans", "1000000");
    await tab.getByText("Plans", { exact: true }).click();
    await playwrightExpect.poll(has, { timeout: 40_000 }).toEqual([["in_progress", true]]);
    await rig.until(1, (t) => t.state._tag === "active");
    await rig.core.pull("unstall", "plans");
    const [task] = await rig.until(1, (t) => t.state._tag === "done");
    expect(task).toMatchObject({ name: "Kite plans", input: { url: PLANS } });
    await closed.get(new URL(PLANS).pathname)!;
    await playwrightExpect.poll(has, { timeout: 40_000 }).toEqual([]);

    const looked = rig.until(1, (t) => t.input.url === SIGNED_IN);
    await tab.getByText("Members' plans").click();
    await looked;
    await playwrightExpect.poll(rig.total, { timeout: 40_000 }).toBe(1);
    ends.get(new URL(SIGNED_IN).pathname)!();
    await playwrightExpect.poll(has, { timeout: 40_000 }).toEqual([["complete", false]]);
    expect(await rig.total()).toBe(1);
  },
);

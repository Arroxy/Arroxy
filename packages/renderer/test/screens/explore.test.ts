// Explore's toolbar as a user downloads the page they are on, on a real core,
// in a window with a stand-in for the desktop app's shell (`shell.ts`).
// Shows: choices, explore, profiles, settings, signins.
import type { Browser, Locator, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { openSettings } from "./settingsPage.ts";
import { connect } from "@arroxy/client/node/connect";
import {
  editPane,
  journey,
  openInProfiles,
  pasteLinks,
  routeCore,
  setDeviceLanguage,
  tabTo,
} from "./journey.ts";
import {
  answer,
  asked,
  hold,
  lastShown,
  noToastsOver,
  placedLast,
  release,
  revealed,
  tell,
  toastDid,
  toastOver,
  toastsOver,
} from "./shell.ts";
import { expect, expectFocus, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Size = { width: number; height: number };
const open = async (size?: Size) =>
  (await journey(browser, "fresh", { ...size, shell: true })).page;
// The downloads the list shows.
const rows = (p: Page) => p.locator("[role=row][data-key]");

test("on a video in a list at 800×600, Explore's toolbar keeps the address readable on a line of its own with the navigation buttons and every other control on one line below, the video's and the list's adds as icons and Choose… a wand beside them, and its picker, titled Profile for this download and saying it covers only this download, which names the profile, picks it, edits it, or your defaults, in the side pane and opens it in Profiles", async () => {
  const p = await open({ width: 800, height: 600 });
  await p.getByRole("button", { name: "Explore" }).first().click();
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill("https://www.youtube.com/watch?v=abcdefghijk&list=PL1");
  await address.press("Enter");
  const bar = p.getByRole("toolbar").first();
  // A narrow toolbar shows the two adds as icons, named as the catalog words them.
  const list = bar.getByRole("button", { name: "Download the playlist" });
  await list.waitFor();
  expect(await bar.getByRole("button", { name: "Download this item" }).count()).toBe(1);
  expect(await bar.getByRole("button", { name: "Choose…" }).count()).toBe(1);
  const boxes = await bar.evaluate((b) =>
    [...b.querySelectorAll("button, input")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.getAttribute("aria-label") ?? el.textContent,
        mid: r.y + r.height / 2,
        right: r.right,
        width: r.width,
      };
    }),
  );
  // Two lines: the navigation buttons and the address, wide enough to read, then the rest of the
  // controls on one line below, all inside the window.
  const addr = boxes.findIndex((b) => b.name?.startsWith("Address"));
  const first = boxes.slice(0, addr + 1);
  const rest = boxes.slice(addr + 1);
  expect(first.filter((b) => Math.abs(b.mid - first[0]!.mid) > 4).map((b) => b.name)).toEqual([]);
  expect(rest.filter((b) => Math.abs(b.mid - rest[0]!.mid) > 4).map((b) => b.name)).toEqual([]);
  expect(rest[0]!.mid).toBeGreaterThan(first[0]!.mid + 20);
  expect(boxes.filter((b) => b.right > 800).map((b) => b.name)).toEqual([]);
  expect(boxes[addr]!.width).toBeGreaterThan(350);
  // The picker after the two buttons picks the profile of the next download, and says which.
  const menu = bar.getByRole("button", { name: /^Profile: .*Switch profile$/ });
  await menu.click();
  const picker = p.getByRole("dialog", { name: "Profile for this download" });
  // Whole, not just within its name: the message's own source contains these words too.
  await expect(picker).toHaveAccessibleName("Profile for this download");
  await expect(picker.locator("[data-slot=popover-description]")).toHaveText(
    /^Only this download\.\s*Edit your defaults$/,
  );
  await picker.getByRole("button", { name: /^Audio only/ }).click();
  await bar.getByRole("button", { name: "Profile: Audio only. Switch profile" }).click();
  expect(
    await picker.getByRole("button", { name: /^Audio only/ }).getAttribute("aria-pressed"),
  ).toBe("true");
  await picker.getByRole("button", { name: "Edit Audio only" }).click();
  // The edit opens beside Explore; Open in Profiles goes on to the profile's own page.
  await editPane(p).getByRole("heading", { level: 2, name: "Audio only" }).waitFor();
  await openInProfiles(p);
  await p.getByRole("heading", { level: 2 }).filter({ hasText: "Audio only" }).waitFor();
  // Back on Explore, the pick went with the page left, as a one-time change
  // does, and the picker offers profiles only: a download always has one.
  await p.getByRole("button", { name: "Explore" }).first().click();
  await bar.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  expect(await picker.getByRole("button", { name: "Your defaults", exact: true }).count()).toBe(0);
  await picker.getByRole("button", { name: /^Audio only/ }).click();
  await bar.getByRole("button", { name: /^Profile: Audio only/ }).waitFor();
});

test("on a video at 800×600, Explore's toolbar keeps Download, its picker and Choose… on one line inside the window, below the address", async () => {
  const p = await open({ width: 800, height: 600 });
  await p.getByRole("button", { name: "Explore" }).first().click();
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill("https://www.youtube.com/watch?v=ten00000010");
  await address.press("Enter");
  const bar = p.getByRole("toolbar").first();
  await bar.getByRole("button", { name: "Download", exact: true }).waitFor();
  const edge = await bar.evaluate(
    (b) => b.getBoundingClientRect().right - parseFloat(getComputedStyle(b).paddingRight),
  );
  const boxes = await bar.evaluate((b) =>
    [...b.querySelectorAll("button, input")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.getAttribute("aria-label") ?? el.textContent,
        mid: r.y + r.height / 2,
        right: r.right,
        width: r.width,
      };
    }),
  );
  // Two lines: the navigation buttons and the address, wide enough to read, then the rest of the
  // controls on one line below, all inside the window.
  const addr = boxes.findIndex((b) => b.name?.startsWith("Address"));
  const first = boxes.slice(0, addr + 1);
  const rest = boxes.slice(addr + 1);
  expect(first.filter((b) => Math.abs(b.mid - first[0]!.mid) > 4).map((b) => b.name)).toEqual([]);
  expect(rest.filter((b) => Math.abs(b.mid - rest[0]!.mid) > 4).map((b) => b.name)).toEqual([]);
  expect(rest[0]!.mid).toBeGreaterThan(first[0]!.mid + 20);
  expect(boxes.filter((b) => b.right > edge).map((b) => b.name)).toEqual([]);
  expect(boxes[addr]!.width).toBeGreaterThan(350);
});

test("on a video, Explore's split Download button is one shape: its menu half the same height, square where the halves meet, with one line between them", async () => {
  const p = await open({ width: 800, height: 600 });
  await p.getByRole("button", { name: "Explore" }).first().click();
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill("https://www.youtube.com/watch?v=ten00000010");
  await address.press("Enter");
  const bar = p.getByRole("toolbar").first();
  await bar.getByRole("button", { name: "Download", exact: true }).waitFor();
  const halves = await bar
    .getByRole("button", { name: "Download", exact: true })
    .evaluate((download) => {
      const menu = download.nextElementSibling!;
      const [a, b] = [download, menu].map((el) => ({
        height: el.getBoundingClientRect().height,
        style: getComputedStyle(el),
      }));
      return {
        sameHeight: a!.height === b!.height,
        downloadRight: a!.style.borderTopRightRadius,
        menuLeft: b!.style.borderTopLeftRadius,
        line: b!.style.borderLeftWidth,
      };
    });
  expect(halves).toEqual({ sameHeight: true, downloadRight: "0px", menuLeft: "0px", line: "1px" });
});

test("on a wide toolbar the two adds read as the core's actions do in every client: Download this item and Download the playlist", async () => {
  const p = await open();
  await p.getByRole("button", { name: "Explore" }).first().click();
  const address = p.getByRole("textbox", { name: /^Address/ });
  await address.fill("https://www.youtube.com/watch?v=abcdefghijk&list=PL1");
  await address.press("Enter");
  const bar = p.getByRole("toolbar").first();
  await bar.getByRole("button", { name: "Download the playlist" }).waitFor();
  expect(await bar.getByRole("button", { name: "Download this item" }).count()).toBe(1);
});

// Waits until the address bar reads `url`.
const at = (p: Page, url: string) =>
  p.waitForFunction(
    (u) => document.querySelector<HTMLInputElement>("input[name=address]")?.value === u,
    url,
  );
const openExplore = async (p: Page) => {
  await p.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(p, "show");
  return p.getByRole("toolbar").first();
};
const visit = async (p: Page, url: string) => {
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill(url);
  await address.press("Enter");
};
// Shows the site's own page, the shell's, in place of the Arroxy view.
const original = async (p: Page) => {
  await p.getByRole("group", { name: "View" }).getByRole("button", { name: "Original" }).click();
  await placedLast(p, "show");
};

test("Explore opens first at the home of the search engine the user picked, and once Reset puts back Arroxy's, at its home, after a reload", async () => {
  const p = await open();
  await openSettings(p, "Explore");
  await p.getByRole("combobox", { name: "Search engine" }).click();
  await p.getByRole("option", { name: "YouTube" }).click();
  await openExplore(p);
  await at(p, "https://www.youtube.com/");
  // The shell opens it there itself: the screen sent no page to go to.
  expect((await asked(p)).verbs).toEqual([]);
  await openSettings(p, "Explore");
  await p.getByRole("button", { name: "Reset Search engine" }).click();
  await p.reload();
  await openSettings(p, "Explore");
  await p
    .getByRole("combobox", { name: "Search engine" })
    .filter({ hasText: "DuckDuckGo" })
    .waitFor();
  expect(await p.getByRole("button", { name: "Reset Search engine" }).count()).toBe(0);
  await openExplore(p);
  await at(p, "https://duckduckgo.com/");
});

test("the address bar opens a known site's own host, as the core lists it", async () => {
  const p = await open();
  await openExplore(p);
  await visit(p, "youtube.com");
  await at(p, "https://youtube.com");
  expect(await p.getByRole("textbox", { name: /^Address/ }).inputValue()).toBe(
    "https://youtube.com",
  );
});

test("a menu over the page hides it, sound on, with its picture in its place, until the menu closes; a page event moves nothing", async () => {
  const p = await open();
  const bar = await openExplore(p);
  // The page loading again redraws the toolbar only.
  const before = (await asked(p)).places;
  await tell(p, { loading: true });
  await bar.locator(".animate-spin").waitFor();
  expect((await asked(p)).places).toEqual(before);
  await bar.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
  await p.getByRole("dialog", { name: "Profile for this download" }).waitFor();
  const picture = p.locator('img.absolute[src^="data:"]');
  await picture.waitFor();
  await placedLast(p, "cover");
  await p.keyboard.press("Escape");
  await placedLast(p, "show");
  await picture.waitFor({ state: "detached" });
  expect((await asked(p)).places.slice(before.length)).not.toContain("leave");
});

test("Explore's Home and profile menus show over the page though no picture of it comes, whether the wait never ends or the picture is refused, and the page is back once Escape closes them", async () => {
  const p = await open();
  const bar = await openExplore(p);
  const before = (await asked(p)).places.length;
  for (const shots of ["never", "refused"] as const) {
    await answer(p, { shots });
    for (const name of ["Home", /^Profile: .*Switch profile$/]) {
      await bar.getByRole("button", { name }).click();
      await placedLast(p, "cover");
      await p.keyboard.press("Escape");
      await p.mouse.move(0, 0);
      await placedLast(p, "show");
    }
  }
  expect((await asked(p)).places.slice(before)).not.toContain("leave");
});

test("a popup that gets its place or grows after it is drawn hides Explore's page as soon as it lies over it, and lets it back as soon as it doesn't", async () => {
  const p = await open();
  await openExplore(p);
  // Hand-made in the shape of a popup's portal, so it moves by its style alone.
  const place = (style: string) =>
    p.evaluate((s) => {
      const popup =
        document.querySelector<HTMLElement>("#late > div") ??
        document.body
          .appendChild(
            Object.assign(document.createElement("div"), {
              id: "late",
              innerHTML: "<div></div>",
            }),
          )
          .querySelector<HTMLElement>("div")!;
      popup.parentElement!.setAttribute("data-base-ui-portal", "");
      popup.setAttribute("style", `position: fixed; left: 400px; ${s}`);
    }, style);
  const frames = () =>
    p.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0)))),
    );
  await place("top: 0; width: 40px; height: 20px");
  // A cover takes a frame to measure and two to show its picture.
  await frames();
  await frames();
  await frames();
  expect((await asked(p)).places.at(-1)).toBe("show");
  await place("top: 300px; width: 40px; height: 20px");
  await placedLast(p, "cover");
  await place("top: 0; width: 40px; height: 20px");
  await placedLast(p, "show");
  await place("top: 0; width: 40px; height: 400px");
  await placedLast(p, "cover");
});

test("switching the app to Arabic and back lays the page over its area again, on the other side of the sidebar and back, with the window's size as it was", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true });
  await openExplore(p);
  const left = await lastShown(p);
  await setDeviceLanguage(scenario.data, "ar");
  await expect.poll(() => lastShown(p)).toMatchObject({ x: 0, width: left?.width });
  await setDeviceLanguage(scenario.data, "en");
  await expect.poll(() => lastShown(p)).toEqual(left);
  expect(left?.x).toBeGreaterThan(0);
});

test("Download waits until Explore's sign-ins reach the core, adds the page once however often it is pressed, and says what it added in a toast over the page, never in the window beneath it or the toolbar", async () => {
  const p = await open();
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=one00000001");
  await at(p, "https://www.youtube.com/watch?v=one00000001");
  await original(p);
  await hold(p);
  const download = bar.getByRole("button", { name: "Download", exact: true });
  await download.dblclick();
  await bar.getByRole("button", { name: "Download", exact: true, disabled: true }).waitFor();
  expect((await asked(p)).verbs.filter((v) => v === "push")).toEqual(["push"]);
  // Nothing is added while the push is on its way.
  expect(await toastsOver(p)).toEqual([]);
  await release(p);
  await toastOver(p, "Added 1 download");
  // The window's own toasts lie beneath the page.
  expect(await p.locator("[data-sonner-toast]").count()).toBe(0);
  expect(await bar.textContent()).not.toContain("Added");
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await rows(p).first().waitFor();
  expect(await rows(p).count()).toBe(1);
});

test("Download of a page already in Downloads says so under the toolbar, never in a toast, with Show, which opens that copy, and Add it again, which adds a second with the one-time change Download carried, though pressed before the core planned it, focus back on Download", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true });
  const link = "https://www.youtube.com/watch?v=one00000001";
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: link }], want: "paused" } as never);
      }),
    ),
  );
  const core = await routeCore(p);
  const bar = await openExplore(p);
  await visit(p, link);
  await at(p, link);
  await bar.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
  await p
    .getByRole("dialog", { name: "Profile for this download" })
    .getByRole("button", { name: /^1440p video/ })
    .click();
  await expect(bar.getByRole("button", { name: /^Profile: 1440p video/ })).toBeVisible();
  // The core's plan of the change is held until Download is pressed.
  const planned = core.hold((sent) => sent.startsWith('{"method":"plan"'));
  await pickOnce(p, bar, "Highest quality", "720p");
  await expect.poll(() => planned.asked, { message: planned.describe() }).toBeGreaterThan(0);
  await bar.getByRole("button", { name: "Download with one-time changes" }).click();
  planned.release();
  const said = p.getByRole("status").filter({ hasText: "Already in Downloads" });
  await expect(said).toBeVisible();
  // The Arroxy view shows, so a toast would be the window's own.
  expect(await p.locator("[data-sonner-toast]").count()).toBe(0);
  await said.getByRole("button", { name: "Add it again" }).click();
  await expect(said).toHaveCount(0);
  const download = bar.getByRole("button", { name: "Download", exact: true });
  await expect(download).toBeFocused();
  await download.click();
  await said.getByRole("button", { name: "Show the copy in Downloads" }).click();
  const details = p.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details).toContainText("Paused");
  await expect(rows(p)).toHaveCount(2);
  await rows(p).filter({ hasNotText: "Paused" }).click();
  await details.getByRole("tab", { name: "Choices" }).click();
  await expect(
    details.getByRole("tabpanel").locator("div", { hasText: /^Highest quality/ }),
  ).toHaveText(/720p.*Set for this download/);
});

test("a Download of a page already in Downloads, answered once another page shows, says so in a toast that names it, never under that page's toolbar, and leaves that page's one-time changes", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true });
  const link = "https://www.youtube.com/watch?v=one00000001";
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: link }], want: "paused" } as never);
      }),
    ),
  );
  const core = await routeCore(p);
  const bar = await openExplore(p);
  await visit(p, link);
  await at(p, link);
  const added = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  await expect.poll(() => added.asked, { message: added.describe() }).toBeGreaterThan(0);
  const next = "https://www.youtube.com/watch?v=two00000002";
  await visit(p, next);
  await at(p, next);
  await pickOnce(p, bar, "Highest quality", "720p");
  added.release();
  await p
    .locator("[data-sonner-toast]")
    .filter({ hasText: /already in Downloads/i })
    .filter({ hasText: link })
    .waitFor();
  expect(await p.getByRole("status").filter({ hasText: "Already in Downloads" }).count()).toBe(0);
  await expect(bar.getByRole("button", { name: "Download with one-time changes" })).toBeVisible();
});

test("a Download with a one-time change that the core refuses says why and keeps the change for the next press", async () => {
  const p = await open();
  const core = await routeCore(p);
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=two00000002");
  await at(p, "https://www.youtube.com/watch?v=two00000002");
  await pickOnce(p, bar, "Highest quality", "720p");
  const refusal = core.refuse((sent) => sent.startsWith('{"method":"add"'), {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [],
  });
  const download = bar.getByRole("button", { name: "Download with one-time changes" });
  await download.click();
  await refusal.refused;
  await p.locator("[data-sonner-toast]").filter({ hasText: "Nothing added" }).waitFor();
  await expect(download).toBeEnabled();
});

test("Already in Downloads under Explore's toolbar goes once another window removes the copy it names", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true });
  const link = "https://www.youtube.com/watch?v=one00000001";
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: link }], want: "paused" } as never);
      }),
    ),
  );
  const bar = await openExplore(p);
  await visit(p, link);
  await at(p, link);
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  const said = p.getByRole("status").filter({ hasText: "Already in Downloads" });
  await expect(said).toBeVisible();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
        const batch = got.records.map((t: any) => ({ ref: t.ref }));
        yield* c.call("remove", { batch } as never);
      }),
    ),
  );
  await expect(said).toHaveCount(0);
});

// Bug: Download on a page of a video you have ended as a duplicate, the toolbar's own or the Watch
// screen's it presses once that screen's look-up offers it.
test("Download on a page of a video you have reads Download again and makes another copy, the toolbar's own and the Watch screen's", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true, everything: true });
  const link = "http://fixture.test/item/p001";
  // Each download's state, and whether it ended as a duplicate.
  const downloads = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
          // A look-up of the page waiting for its Download is none.
          return got.records
            .filter((t: any) => t.state.wait?._tag !== "looked_up")
            .map((t: any) => [t.state._tag, t.notices.some((n: any) => n.code === "duplicate")]);
        }),
      ),
    );
  const copies = (n: number) => Array.from({ length: n }, () => ["done", false]);
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: link }] } as never);
      }),
    ),
  );
  await expect.poll(downloads).toEqual(copies(1));
  const core = await routeCore(p);
  // The Watch screen's look-up waits for its answer, so the toolbar's Download is its own.
  const looking = core.hold((sent) => sent.includes('"holder":"watch"'));
  const bar = await openExplore(p);
  await visit(p, link);
  await at(p, link);
  await expect.poll(() => looking.asked).toBeGreaterThan(0);
  await bar.getByRole("button", { name: "Download again", exact: true }).click();
  await expect.poll(downloads).toEqual(copies(2));
  looking.release();
  // Its look-up answered, the Watch screen offers Download again, which the toolbar's presses,
  // the look-up becoming that download.
  const screen = p.getByRole("region", { name: "Download options" });
  await expect(screen.getByRole("button", { name: "Download again", exact: true })).toBeVisible();
  // The toolbar's Download is the screen's now, its profile picker gone.
  await expect(bar.getByRole("button", { name: /^Profile: .*Switch profile$/ })).toHaveCount(0);
  await bar.getByRole("button", { name: "Download again", exact: true }).click();
  await expect.poll(downloads).toEqual(copies(3));
  await expect(screen.getByRole("button", { name: "Download again", exact: true })).toHaveCount(0);
});

// Bug: a page's Download, pressed again once its download finished, ended as a duplicate: the page
// kept reading the video as one you don't have.
test("on the page of a video in a list, the toolbar's Download this item, once its download finishes, reads Download again, which makes another copy", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true, everything: true });
  const link = "http://fixture.test/item/p003?list=playlist";
  // Each download's state, and whether it ended as a duplicate.
  const downloads = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
          // A look-up of the page waiting for its Download is none.
          return got.records
            .filter((t: any) => t.state.wait?._tag !== "looked_up")
            .map((t: any) => [t.state._tag, t.notices.some((n: any) => n.code === "duplicate")]);
        }),
      ),
    );
  const bar = await openExplore(p);
  await visit(p, link);
  await at(p, link);
  await bar.getByRole("button", { name: /^Download this/ }).click();
  await expect.poll(downloads).toEqual([["done", false]]);
  await bar.getByRole("button", { name: "Download again", exact: true }).click();
  await expect.poll(downloads).toEqual([
    ["done", false],
    ["done", false],
  ]);
});

test("Download reads Download again when the page's download finished while the core's answer about the page was on its way", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true, everything: true });
  // Whether the window was sent the finished download.
  let finished = false;
  const core = await routeCore(p, undefined, (frame) => {
    finished ||= frame.includes('"state":{"_tag":"done"');
    return frame;
  });
  const link = "http://fixture.test/item/p003?list=playlist";
  const answer = core.hold((sent) => sent.includes('"_tag":"add"') && sent.includes(link));
  const bar = await openExplore(p);
  await visit(p, link);
  await expect.poll(() => answer.asked).toBeGreaterThan(0);
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const inputs = [{ _tag: "link", url: "http://fixture.test/item/p003" }];
        yield* c.call("add", { inputs } as never);
      }),
    ),
  );
  await expect.poll(() => finished).toBe(true);
  await core.answered();
  answer.release();
  await bar.getByRole("button", { name: "Download again", exact: true }).waitFor();
});

test("an add answered after the user left Explore says what it added in the window's own toast, none over the page", async () => {
  const p = await open();
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=four0000004");
  await at(p, "https://www.youtube.com/watch?v=four0000004");
  await hold(p);
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await release(p);
  const said = p.locator("[data-sonner-toast]").getByText("Added 1 download");
  await said.waitFor();
  expect(await said.count()).toBe(1);
  expect(await toastsOver(p)).toEqual([]);
});

// Hand-written, modeled on the notice the core gives an add whose link names
// a list too (`took_item`, codes.ts), given an action of the core's that
// the shell answers (`show_folder`): no scenario's add has a notice with an
// action, so the core's answer to an add carries it.
const tookItem = {
  id: "n_took_1",
  code: "took_item",
  message: "The link names a list too; took the item",
  params: {},
  cause: "want",
  at: "2026-12-13T10:00:00Z",
  actions: [{ code: "show_folder", params: { path: "/srv/media" }, message: "Show /srv/media" }],
};
const withTookItem = (frame: string) => {
  if (!frame.includes('"outcome":"created"')) return frame;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    const next = Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
    return o["outcome"] === "created" && Array.isArray(o["notices"])
      ? { ...next, notices: [...(o["notices"] as ReadonlyArray<unknown>), tookItem] }
      : next;
  };
  // A frame is one line of the core's NDJSON, its newline kept.
  return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
};

test("a toast over Explore's page carries its lines and buttons in the window's words; a button pressed there does what it does in the window and closes the toast, and a toast closed there leaves the window", async () => {
  const p = await open();
  await routeCore(p, undefined, withTookItem);
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=ten00000010");
  await at(p, "https://www.youtube.com/watch?v=ten00000010");
  await original(p);
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  const added = await toastOver(p, "Added 1 download");
  expect(added.lines).toEqual([{ text: "The link names a list too; took the item" }]);
  expect(added.buttons.map((b) => b.label)).toEqual(["Show in folder"]);
  await toastDid(p, { _tag: "press", toast: added.id, button: added.buttons[0]!.id });
  // The shell finds no such folder, which the window says over the page too.
  const missing = await toastOver(p, "/srv/media isn't there anymore.");
  expect(await revealed(p)).toEqual(["/srv/media"]);
  expect((await toastsOver(p)).map((t) => t.text)).toEqual([missing.text]);
  await toastDid(p, { _tag: "dismissed", toast: missing.id });
  await noToastsOver(p);
  // Gone from the window too: nothing of either shows once the page goes.
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await rows(p).first().waitFor();
  expect(await p.locator("[data-sonner-toast]").count()).toBe(0);
});

test("a toast raised while Explore's page doesn't show moves over the page once it shows, never left beneath it: one raised in the Arroxy view once the Original shows, one raised under a menu once the menu closes", async () => {
  const p = await open();
  const bar = await openExplore(p);
  const windowToasts = p.locator("[data-sonner-toast]");
  // The Arroxy view shows for a video, so the window's own toast says it.
  await visit(p, "https://www.youtube.com/watch?v=twe00000012");
  await at(p, "https://www.youtube.com/watch?v=twe00000012");
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  await windowToasts.getByText("Added 1 download").waitFor();
  await original(p);
  const first = await toastOver(p, "Added 1 download");
  await expect(windowToasts).toHaveCount(0, { timeout: SOON_MS });
  await toastDid(p, { _tag: "dismissed", toast: first.id });
  await noToastsOver(p);
  // Answered while the profile picker covers the page.
  await visit(p, "https://www.youtube.com/watch?v=thi00000013");
  await at(p, "https://www.youtube.com/watch?v=thi00000013");
  await original(p);
  await hold(p);
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  await bar.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
  await p.getByRole("dialog", { name: "Profile for this download" }).waitFor();
  await placedLast(p, "cover");
  await release(p);
  await windowToasts.getByText("Added 1 download").waitFor();
  expect(await toastsOver(p)).toEqual([]);
  await p.keyboard.press("Escape");
  await placedLast(p, "show");
  await toastOver(p, "Added 1 download");
  await expect(windowToasts).toHaveCount(0, { timeout: SOON_MS });
});

test("a toast raised on another screen moves over Explore's page once Explore shows it, never left beneath it", async () => {
  const p = await open();
  await pasteLinks(p, "http://fixture.test/item/q002");
  await p.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  const windowToasts = p.locator("[data-sonner-toast]");
  await windowToasts.getByText("Started 1 download").waitFor();
  await openExplore(p);
  await toastOver(p, "Started 1 download");
  await expect(windowToasts).toHaveCount(0, { timeout: SOON_MS });
});

test("a hint of Explore's toolbar never covers the page: under the pointer it is the computer's own, from the keyboard the usual one beside its button, and an add then says what it added over the page", async () => {
  const p = await open();
  const bar = await openExplore(p);
  await visit(p, "http://fixture.test/item/q001");
  await at(p, "http://fixture.test/item/q001");
  await p.getByText("Looked up, ready to download").waitFor();
  await original(p);
  const download = bar.getByRole("button", { name: "Download", exact: true });
  const hint = p.locator("[data-slot=tooltip-content][data-open]");
  await tabTo(p, bar.getByRole("button", { name: "Home" }), "Home");
  await expect(hint).toHaveText("Home");
  // Its longest hint, which elsewhere takes two lines.
  await tabTo(p, bar.getByRole("button", { name: "Choose…" }), "Choose…");
  await expect(hint).toHaveText(/^Look this page up first/);
  const end = async (l: typeof hint) => {
    const box = await l.boundingBox();
    return box === null ? NaN : box.y + box.height;
  };
  await expect.poll(async () => (await end(hint)) < (await end(bar))).toBe(true);
  await download.hover();
  await expect(download).toHaveAttribute("title", /^Download this page with/);
  await download.click();
  await expect(hint).toHaveCount(0);
  await toastOver(p, "Added 1 download");
  expect((await asked(p)).places).not.toContain("cover");
  expect(await p.locator("[data-sonner-toast]").count()).toBe(0);
});

test("the layer's page over Explore shows the toasts it is handed with their lines and buttons, tells a press and a close, updates a toast whose buttons change, drops one the window took away without telling, and gives the keyboard back on Escape", async () => {
  const p = await open();
  const layer = await p.context().newPage();
  // A stand-in for the layer's preload (packages/shell/src/toastsPreload.cjs).
  await layer.addInitScript(() => {
    const g = globalThis as any;
    g.told = [];
    g.left = 0;
    g.toastLayer = {
      on: (f: unknown) => ((g.show = f), () => {}),
      tell: (e: unknown) => g.told.push(e),
      height: () => {},
      focus: (f: unknown) => ((g.focus = f), () => {}),
      leave: () => g.left++,
    };
  });
  await layer.goto(new URL("/toasts.html", p.url()).href);
  await layer.waitForFunction(() => typeof (globalThis as any).show === "function");
  const show = (items: ReadonlyArray<object>) =>
    layer.evaluate(
      (items) =>
        (globalThis as any).show({
          items: items.map((i) => ({ lines: [], buttons: [], until: Date.now() + 60_000, ...i })),
          bounds: { x: 0, y: 0, width: 388, height: 600 },
          look: {
            theme: "light",
            lightTheme: "arroxy",
            darkTheme: "arroxy",
            contrast: "standard",
            textSize: 14,
            dir: "ltr",
            zoom: 100,
            label: "Notifications",
            close: "Dismiss",
          },
        }),
      items,
    );
  const told = () => layer.evaluate(() => (globalThis as any).told);
  const toast = (text: string) => layer.locator("[data-sonner-toast]").filter({ hasText: text });
  const added = {
    id: 1,
    text: "Added 1 download",
    lines: [{ text: "The link names a list too; took the item", about: "https://x.test/v" }],
    buttons: [{ id: "pause0", label: "Pause" }],
  };
  const failed = { id: 2, text: "Not saved" };
  // The newest in front, as the window hands them.
  await show([failed, added]);
  await expect(toast("Added 1 download")).toContainText("The link names a list too; took the item");
  await expect(toast("Added 1 download")).toContainText("https://x.test/v");
  // Its buttons change as the window's do.
  await show([failed, { ...added, buttons: [{ id: "resume0", label: "Resume" }] }]);
  await toast("Added 1 download").getByRole("button", { name: "Resume" }).click();
  await expect(toast("Added 1 download")).toHaveCount(0, { timeout: SOON_MS });
  await toast("Not saved").getByRole("button", { name: "Dismiss" }).click();
  await expect(toast("Not saved")).toHaveCount(0, { timeout: SOON_MS });
  expect(await told()).toEqual([
    { _tag: "press", toast: 1, button: "resume0" },
    { _tag: "dismissed", toast: 1 },
    { _tag: "dismissed", toast: 2 },
  ]);
  // One the window took away, as when it moves to the window's own toasts.
  await show([{ id: 3, text: "Moved" }]);
  await toast("Moved").waitFor();
  await show([]);
  await expect(toast("Moved")).toHaveCount(0, { timeout: SOON_MS });
  expect((await told()).length).toBe(3);
  // The shell gives it the keyboard: the toasts take the focus; Escape gives it back.
  await show([{ id: 4, text: "Focused" }]);
  await toast("Focused").waitFor();
  await layer.evaluate(() => (globalThis as any).focus());
  await layer.waitForFunction(() =>
    document.querySelector("[data-sonner-toaster]")?.contains(document.activeElement),
  );
  await layer.keyboard.press("Escape");
  await layer.waitForFunction(() => (globalThis as any).left === 1);
});

test("Download this item adds just the video, as the user's choice for this download", async () => {
  const p = await open();
  await p.getByRole("button", { name: "Explore" }).first().click();
  const bar = p.getByRole("toolbar").first();
  await visit(p, "https://www.youtube.com/watch?v=two00000002&list=PL2");
  await bar.getByRole("button", { name: "Download this item" }).click();
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await rows(p).click();
  const details = p.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await details.getByRole("tab", { name: "Choices" }).click();
  const choice = details
    .getByRole("tabpanel")
    .locator("div", { hasText: /^A video that's in a list/ });
  expect(await choice.textContent()).toMatch(/Just that video.*Set for this download/);
});

test("a problem's banner says what went wrong, with its fix: Open settings lands on the proxy's setting, Reload opens the page again, and lists Arroxy fetches again by itself offer none", async () => {
  const p = await open();
  await openExplore(p);
  const banner = p.getByRole("alert");
  await tell(p, { problem: { code: "no_site" } });
  // No such site: loading it again won't help.
  await banner.filter({ hasText: "no site has this address" }).waitFor();
  expect(await banner.getByRole("button").count()).toBe(0);
  await tell(p, { problem: { code: "offline", fix: "reload" } });
  await banner.getByRole("button", { name: "Reload" }).click();
  expect((await asked(p)).verbs).toContain("reload");
  await tell(p, { problem: { code: "ad_lists_failed" } });
  const status = p.getByRole("status").filter({ hasText: "Ads aren't blocked" });
  await status.waitFor();
  expect(await status.getByRole("button").count()).toBe(0);
  await tell(p, { problem: { code: "proxy_unreadable", fix: "proxy_settings" } });
  await banner.getByRole("button", { name: "Open settings" }).click();
  // Focus lands on the proxy's setting, Connect, in Settings.
  const route = p.getByRole("group", { name: "Connect" });
  await p.waitForFunction((g) => g?.contains(document.activeElement), await route.elementHandle());
});

test("a site's Sign in opens its page in Explore, saying which site to sign in to, and Sign in to another site opens Explore without it", async () => {
  const p = await open();
  await p.getByRole("button", { name: "Sites" }).first().click();
  const search = async () => {
    await p.getByRole("button", { name: "Sign in to a site…" }).click();
    return p.getByRole("dialog", { name: "Sign in to a site" });
  };
  await (
    await search()
  )
    .getByRole("listitem")
    .filter({ has: p.getByText("X", { exact: true }) })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await at(p, "https://x.com/");
  await p.getByText(/^Sign in to .* on this page/).waitFor();
  await p.getByRole("button", { name: "Back to Sites" }).click();
  // Leaving Explore hides the page and stops its sound.
  await placedLast(p, "leave");
  await (await search()).getByRole("button", { name: "Sign in to another site…" }).click();
  await placedLast(p, "show");
  expect(await p.getByText(/^Sign in to .* on this page/).count()).toBe(0);
});

test("Download still adds the page when Explore's sign-ins don't reach the core", async () => {
  const p = await open();
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=three000003");
  await at(p, "https://www.youtube.com/watch?v=three000003");
  await hold(p);
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  await release(p, true);
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await rows(p).first().waitFor();
  expect(await rows(p).count()).toBe(1);
});
test("Explore's zoom opens clear of its Download button", async () => {
  for (const width of [1100, 1500]) {
    const p = await open({ width, height: 760 });
    await p.getByRole("button", { name: "Explore" }).first().click();
    const address = p.getByRole("textbox", { name: /address/i });
    await address.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ");
    await address.press("Enter");
    await p.getByRole("button", { name: /Page zoom/ }).click();
    const popup = p.getByRole("dialog");
    await popup.waitFor();
    await p.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    const zoom = (await popup.boundingBox())!;
    const download = (await p
      .getByRole("button", { name: /^Download/ })
      .first()
      .boundingBox())!;
    const overlaps =
      zoom.x < download.x + download.width &&
      download.x < zoom.x + zoom.width &&
      zoom.y < download.y + download.height &&
      download.y < zoom.y + zoom.height;
    expect(overlaps, `at ${width}`).toBe(false);
  }
});

// Home's menu as a reader meets it: its groups, their labels and each row's name.
const homeMenu = (p: Page) => p.getByRole("menu").ariaSnapshot();
const popularRows = `
  - separator
  - group "Popular":
    - menuitem "YouTube"
    - menuitem "TikTok"
    - menuitem "Instagram"
    - menuitem "X"
    - menuitem "Reddit"
    - menuitem "SoundCloud"
    - menuitem "Bandcamp"
    - menuitem "Vimeo"`;

test("Home, for a new user, opens a menu of the start page and the eight popular sites, by keyboard as by pointer, and a row opens its page here and closes the menu", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  const bar = await openExplore(p);
  const home = bar.getByRole("button", { name: "Home", exact: true });
  // Right of the sidebar toggle, left of Back.
  const names = await bar.evaluate((b) =>
    [...b.querySelectorAll("button")].slice(0, 3).map((el) => el.getAttribute("aria-label")),
  );
  expect(names.slice(1)).toEqual(["Home", "Back"]);
  await home.focus();
  await p.keyboard.press("Enter");
  await p.getByRole("menuitem", { name: "Vimeo" }).waitFor();
  expect(await homeMenu(p)).toBe(
    `- menu "Home":\n  - menuitem "Following"\n  - separator\n  - menuitem "Start page DuckDuckGo"${popularRows}`,
  );
  await a11y("Home's menu for a new user");
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("ArrowDown");
  await expectFocus(p, p.getByRole("menuitem", { name: "TikTok" }), "the fourth row");
  await p.keyboard.press("Escape");
  await expectFocus(p, home, "Home, once its menu closes");
  // Opening it is no visit: only a row goes somewhere.
  expect((await asked(p)).verbs).toEqual([]);
  await home.click();
  await p.getByRole("menuitem", { name: "YouTube" }).click();
  await at(p, "https://youtube.com/");
  await p.getByRole("menu").waitFor({ state: "detached" });
  await home.click();
  await p.getByRole("menuitem", { name: /^Start page/ }).click();
  await at(p, "https://duckduckgo.com/");
});

// A finished add from the fixture site, as another client makes it.
const finish = (data: string, url: string, choices: object = {}) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const added: any = yield* s.call("add", { inputs: [{ _tag: "link", url }], choices });
        yield* s.call("wait", { ref: { _tag: "add", key: added.add.key } });
      }),
    ),
  );

test("Home's Your sites counts the downloads you finished from each site, a playlist's videos among them, read again each time it opens, and opens a site at its home", async () => {
  const { page: p, scenario } = await journey(browser, "ended-downloads", {
    shell: true,
    everything: true,
  });
  const home = (await openExplore(p)).getByRole("button", { name: "Home", exact: true });
  await home.click();
  // Two finished; the cancelled and the failed one count none.
  const fixture = p.getByRole("menuitem", { name: /^Fixture site/ });
  await fixture.waitFor();
  expect(await homeMenu(p)).toBe(
    `- menu "Home":
  - menuitem "Following"
  - separator
  - menuitem "Start page DuckDuckGo"
  - separator
  - group "Your sites":
    - menuitem "Fixture site 2 downloads"${popularRows}`,
  );
  // On screen the count is a number.
  expect(await fixture.locator("[aria-hidden]").textContent()).toBe("2");
  await p.keyboard.press("Escape");
  await finish(scenario.data, "http://fixture.test/item/file");
  // A playlist's one video counts; the playlist's own row is no download.
  await finish(scenario.data, "http://fixture.test/list/playlist", { howMany: 1 });
  await home.click();
  await p.getByRole("menuitem", { name: "Fixture site 4 downloads" }).click();
  await at(p, "https://fixture.test/");
});

/** Picks `value` for `setting` among the toolbar picker's one-time changes, and closes it. */
async function pickOnce(p: Page, bar: Locator, setting: string, value: string) {
  await bar.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
  const picker = p.getByRole("dialog", { name: "Profile for this download" });
  await picker.getByRole("button", { name: new RegExp(`^${setting}(?!:)`) }).click();
  await picker.getByRole("radio", { name: value, exact: true }).click();
  await p.keyboard.press("Escape");
  await picker.waitFor({ state: "detached" });
}

test("a one-time change in Explore's picker marks Download and reaches what it adds, even when Download is pressed before the core has planned the change, and it and a profile picked there go after it, the picker showing your profile and its value again", async () => {
  const p = await open();
  const core = await routeCore(p);
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=six00000006");
  await at(p, "https://www.youtube.com/watch?v=six00000006");
  await bar.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
  await p
    .getByRole("dialog", { name: "Profile for this download" })
    .getByRole("button", { name: /^1440p video/ })
    .click();
  await expect(bar.getByRole("button", { name: /^Profile: 1440p video/ })).toBeVisible();
  // The core's plan of the change is held until Download is pressed.
  const planned = core.hold((sent) => sent.startsWith('{"method":"plan"'));
  await pickOnce(p, bar, "Highest quality", "720p");
  await expect.poll(() => planned.asked, { message: planned.describe() }).toBeGreaterThan(0);
  // Download names its profile in its hint, and says it carries a change.
  const marked = bar.getByRole("button", { name: "Download with one-time changes" });
  await marked.click();
  planned.release();
  // The Arroxy view shows, so the window's own toast says it.
  await p.locator("[data-sonner-toast]").getByText("Added 1 download").waitFor();
  await bar.getByRole("button", { name: "Download", exact: true }).waitFor();
  await bar.getByRole("button", { name: /^Profile: 1080p video.*Switch profile$/ }).click();
  const picker = p.getByRole("dialog", { name: "Profile for this download" });
  await expect(picker.getByRole("button", { name: /^Highest quality(?!:)/ })).toContainText(
    "Up to 1080p",
  );
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await rows(p).click();
  const details = p.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await details.getByRole("tab", { name: "Choices" }).click();
  await expect(
    details.getByRole("tabpanel").locator("div", { hasText: /^Highest quality/ }),
  ).toHaveText(/720p.*Set for this download/);
});

test("Explore's one-time changes go when the page changes, and its picker's Save offers the core's ways to keep them", async () => {
  const p = await open();
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=sev00000007");
  await at(p, "https://www.youtube.com/watch?v=sev00000007");
  await pickOnce(p, bar, "Highest quality", "720p");
  await bar.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
  const picker = p.getByRole("dialog", { name: "Profile for this download" });
  await picker.getByRole("button", { name: /^Save/ }).click();
  await expect(p.getByRole("menu").getByRole("menuitem")).toHaveText([
    "Save as new profile…",
    "Update 1080p video…",
  ]);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Escape");
  await bar.getByRole("button", { name: "Download with one-time changes" }).waitFor();
  await visit(p, "https://www.youtube.com/watch?v=eig00000008");
  await at(p, "https://www.youtube.com/watch?v=eig00000008");
  await bar.getByRole("button", { name: "Download", exact: true }).waitFor();
  expect(await bar.getByRole("button", { name: "Download with one-time changes" }).count()).toBe(0);
});

test("Choose…, the wand beside Download, adds the page asking everything first", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true });
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=nin00000009");
  await at(p, "https://www.youtube.com/watch?v=nin00000009");
  await bar.getByRole("button", { name: "Choose…" }).click();
  // The Arroxy view shows, so the window's own toast says it.
  await p.locator("[data-sonner-toast]").getByText("Added 1 download").waitFor();
  const adds = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "add", where: {} } });
        // The Watch screen's own look-up of the video is no add of the toolbar's.
        return got.records
          .filter((r: any) => r.facts?.holder !== "watch")
          .map((r: any) => r.spec.choices ?? {});
      }),
    ),
  );
  expect(adds).toEqual([{ "*": "ask" }]);
});

test("the paste bar's picker and Explore's list the profiles in Profiles' groups, in the same order, an empty group left out", async () => {
  const p = await open();
  // Each group by its name, with what its profiles' rows say, as a picker lists them.
  const listed = async () => {
    const picker = p.getByRole("dialog", { name: "Profile for this download" });
    await picker.waitFor();
    const groups = picker.getByRole("region");
    const out: Array<[string | null, ReadonlyArray<string>]> = [];
    for (const g of await groups.all())
      out.push([
        await g.getAttribute("aria-label"),
        (await g.getByRole("listitem").allTextContents()).map((t) => t.trim()),
      ]);
    await p.keyboard.press("Escape");
    await picker.waitFor({ state: "detached" });
    return out;
  };
  await p.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
  const bar = await listed();
  expect(bar.map(([name]) => name)).toEqual(["Video", "For TVs", "Other"]);
  expect(bar[1]![1]).toEqual(["1080p for TVs", "720p for TVs", "480p for TVs"]);
  const toolbar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=ele00000011");
  await at(p, "https://www.youtube.com/watch?v=ele00000011");
  await toolbar.getByRole("button", { name: /^Profile: .*Switch profile$/ }).click();
  expect(await listed()).toEqual(bar);
});

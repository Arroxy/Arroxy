// A task's details as a side pane or a page with Back (DESIGN.md "A look
// or a decision opens in the side pane"), on a real core, as a user resizes
// the window and the pane: the details of a download asking which quality.
// Shows: choices, details, profiles.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { expect, expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const open = async (p: Page) => {
  await p.locator("[role=row][data-key]").first().focus();
  await p.keyboard.press("Enter");
};
const page = (p: Page) =>
  p.getByRole("region", { name: /^(Download details|Choose from the |Download this video)/ });
const beside = (p: Page) =>
  p.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });

test("a half-made pick, and focus on it, stay while the details move between beside the queue and a page", async () => {
  const p = (await journey(browser, "item-question")).page;
  await open(p);
  const pick = p.getByRole("radio", { name: "57 kB MP4" });
  await pick.click();
  await expect(pick).toBeFocused();
  for (const [size, shown] of [
    [{ width: 900, height: 700 }, page],
    [{ width: 1300, height: 760 }, beside],
  ] as const) {
    await p.setViewportSize(size);
    await shown(p).waitFor();
    expect(await pick.getAttribute("aria-checked"), `at ${size.width}`).toBe("true");
    await expectFocus(p, pick, `the picked format at ${size.width}`);
  }
});

test("as a page, the details cover the queue with Back where close was, named by the window's level-one heading; Tab never reaches the queue, and Back returns to it as it was", async () => {
  const j = await journey(browser, "item-question", { width: 800, height: 600 });
  const p = j.page;
  const needsYou = p.getByRole("button", { name: "Needs you", exact: true });
  await needsYou.click();
  await open(p);
  await page(p).waitFor();
  await expect(p.getByRole("button", { name: "Close details" })).toHaveCount(0);
  // The queue's own heading is under the page, out of reach.
  await expect(page(p).getByRole("heading", { level: 1, name: "Download details" })).toHaveCount(1);
  await j.a11y("the details as a page");
  // Wherever Tab goes in the window, never to the queue under the page.
  const queue: string[] = [];
  for (let i = 0; i < 30; i++) {
    await p.keyboard.press("Tab");
    const at = await p.evaluate(() => {
      const el = document.activeElement;
      return el?.closest("[data-slot=sidebar-inset]") &&
        !el.closest('section[aria-label="Download details"]')
        ? el.outerHTML.slice(0, 60)
        : null;
    });
    if (at) queue.push(at);
  }
  expect(queue).toEqual([]);
  await page(p).getByRole("button", { name: "Back to Downloads" }).click();
  await page(p).waitFor({ state: "detached" });
  await expect(needsYou).toHaveAttribute("aria-pressed", "true");
});

test("the details' border moves with the arrow keys, is remembered, and a double-click resets it", async () => {
  const p = (await journey(browser, "item-question")).page;
  const width = async () => (await beside(p).boundingBox())!.width;
  await open(p);
  const usual = await width();
  const border = p.getByRole("separator", { name: "Resize the side pane" });
  await border.focus();
  for (let i = 0; i < 5; i++) await p.keyboard.press("ArrowRight");
  await p.waitForFunction((u) => {
    const a = document.querySelector("aside[aria-label]");
    return a !== null && a.getBoundingClientRect().width < u;
  }, usual);
  const moved = await width();
  await p.reload();
  // By a click: the border's double-click is its own, not the row's.
  await p.locator("[role=row][data-key]").first().click();
  await beside(p).waitFor();
  expect(Math.round(await width())).toBe(Math.round(moved));
  await border.dblclick();
  await p.waitForFunction((u) => {
    const a = document.querySelector("aside[aria-label]");
    return a !== null && Math.round(a.getBoundingClientRect().width) === Math.round(u);
  }, usual);
});

test("choosing a field for a file name keeps the profile on screen as it is written", async () => {
  const p = (await journey(browser, "fresh")).page;
  await p.getByRole("button", { name: "Profiles" }).first().click();
  await p.getByRole("option", { name: /^1080p video/ }).click();
  const name = p.getByRole("heading", { level: 2 }).getByRole("button");
  await name.evaluate((el) => {
    const seen = { gone: false };
    (window as unknown as { seen: typeof seen }).seen = seen;
    new MutationObserver(() => {
      if (!el.isConnected) seen.gone = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  // The file name's editor is in a folded group, which opens once the core has answered.
  await p.getByRole("button", { name: /^Where files go/ }).click();
  await p
    .locator('[data-found="File name pattern"]')
    .getByRole("group", { name: "Fields you can put in the name" })
    .getByRole("button")
    .first()
    .click();
  await p.waitForFunction(() =>
    (
      document.querySelector('input[aria-label="File name pattern"]') as HTMLInputElement | null
    )?.value.includes("{"),
  );
  expect(await p.evaluate(() => (window as unknown as { seen: { gone: boolean } }).seen.gone)).toBe(
    false,
  );
});

test("focus outside the queue and the details, such as on the sidebar, stays there as the details become a page", async () => {
  const p = (await journey(browser, "item-question")).page;
  await open(p);
  await beside(p).waitFor();
  const nav = p.locator("[data-sidebar=sidebar]").getByRole("button", { name: "Settings" });
  await nav.focus();
  await p.setViewportSize({ width: 900, height: 700 });
  await page(p).waitFor();
  await expectFocus(p, nav, "Settings in the sidebar");
});

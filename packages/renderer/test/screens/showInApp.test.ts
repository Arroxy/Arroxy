// A scenario opened in the desktop app (`pnpm dev app`, from the contact sheet's
// card or the app's Scenarios menu) opens where its snapshot shows. The app
// is a Chromium whose debugging port the dev command knows: its window is a
// journey's, reached through that port as the command reaches the app's.
// Shows: details, settings.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { freePort } from "@arroxy/dev/app";
import { scenarios } from "@arroxy/dev/scenarios";
import { showInApp } from "../../dev/catalog/showInApp.ts";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
let port: number;
beforeAll(async () => {
  port = await freePort();
  browser = await launch([`--remote-debugging-port=${String(port)}`]);
});
afterAll(() => browser?.close());

// The journey's window is served over http, not the app's own scheme.
const originOf = (page: Page) => new URL(page.url()).origin;

const shows = (name: string) => {
  const where = scenarios[name]?.shows;
  if (where === undefined) throw new Error(`${name} shows nowhere`);
  return where;
};

test("an app opened on a scenario that shows a Settings section opens on that section, not on Downloads", async () => {
  const { page } = await journey(browser, "tool-update-held");
  await showInApp(port, shows("tool-update-held"), new Promise(() => {}), {
    origin: originOf(page),
    wait: 20_000,
  });
  await expect(
    page.getByRole("listbox", { name: "Settings sections" }).getByRole("option", {
      name: "Updates and tools",
      selected: true,
    }),
  ).toBeVisible();
});

test("an app opened on a scenario that shows a download's pane opens with that pane", async () => {
  const { page } = await journey(browser, "item-question");
  await showInApp(port, shows("item-question"), new Promise(() => {}), {
    origin: originOf(page),
    wait: 20_000,
  });
  await expect(
    page.getByRole("complementary", { name: /^(Download details|Choose from the )/ }),
  ).toBeVisible();
});

// The offered update on every screen (DESIGN.md, An update shows twice): the
// bar, which the core's notice shows and its Dismiss ends for that version,
// and the sidebar's item, on a real core that offers one.
// Shows: queue, details, done, explore, profiles, settings, nav.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore } from "./journey.ts";
import { restartedToUpdate } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const bar = (p: Page) => p.getByRole("region", { name: "Update", exact: true });
const item = (p: Page, name: string) => p.getByRole("navigation").getByRole("button", { name });
const screens = (p: Page) =>
  p.locator("[data-slot=sidebar-content] [data-sidebar=menu-button]:not([data-coming-menu])");
const versionRow = (p: Page) => p.locator('[data-found^="Version "]');

test("an update shows in a bar on every screen and not as a line of Downloads; × closes it for good, and the sidebar's item stays, which opens Settings where the update is", async () => {
  const { page: p, a11y } = await journey(browser, "update-command");
  await expect(bar(p)).toContainText(/Arroxy 99\.0\.0 is available; you have /);
  await expect(p.getByText(/^Arroxy 99\.0\.0 is available/)).toHaveCount(1);
  await a11y("Downloads under the update's bar");
  for (let i = 0; i < (await screens(p).count()); i++) {
    await screens(p).nth(i).click();
    await expect(bar(p)).toBeVisible();
  }
  await bar(p).getByRole("button", { name: "Dismiss" }).focus();
  await p.keyboard.press("Enter");
  await expect(bar(p)).toHaveCount(0);
  await expect(item(p, "Update to 99.0.0")).toBeFocused();
  // The core remembers it for that version: a window opened afresh doesn't show it again.
  await p.reload();
  await item(p, "Update to 99.0.0").click();
  await expect(versionRow(p)).toContainText("Version 99.0.0 is out.");
  await expect(bar(p)).toHaveCount(0);
  // From another of Settings' sections it leads there again.
  await p.getByRole("option", { name: "About" }).click();
  await expect(versionRow(p)).toHaveCount(0);
  await item(p, "Update to 99.0.0").click();
  await expect(versionRow(p)).toContainText("Version 99.0.0 is out.");
  await a11y("Settings with the sidebar's update item");
});

test("where a package manager updates Arroxy, the bar's How to update opens Settings at the command", async () => {
  const { page: p } = await journey(browser, "update-command");
  const how = bar(p).getByRole("button", { name: "How to update" });
  await expect(how).toBeVisible();
  await expect(bar(p).getByRole("button", { name: "Download the update" })).toHaveCount(0);
  await how.click();
  await expect(versionRow(p).locator("code")).toHaveText("scoop update arroxy");
});

// A Mac build without a Developer ID signature, as a dev one is, updates by hand.
test.skipIf(process.platform === "darwin")(
  "from the bar the update downloads and Restart to update restarts Arroxy, the sidebar's item saying it is ready; a browser's bar says to restart in the desktop app",
  async () => {
    const { page: p } = await journey(browser, "update-offer", { shell: true });
    await bar(p).getByRole("button", { name: "Download the update" }).click();
    await expect(bar(p)).toContainText("Version 99.0.0 is downloaded.");
    await expect(item(p, "99.0.0 is ready")).toBeVisible();
    await bar(p).getByRole("button", { name: "Restart to update" }).click();
    await restartedToUpdate(p, 1);
    const elsewhere = await journey(browser, "update-offer");
    await bar(elsewhere.page).getByRole("button", { name: "Download the update" }).click();
    await expect(bar(elsewhere.page)).toContainText(
      "Restart to update in the desktop app, on the computer Arroxy runs on.",
    );
    await expect(
      bar(elsewhere.page).getByRole("button", { name: "Restart to update" }),
    ).toHaveCount(0);
  },
);

// A download under way and one that failed, which the fixture feed's few bytes
// pass by: the core's own record, changed as the core words each (front.ts).
test("while the update downloads the bar and the sidebar's item say how far it is, with Stop; when it fails both say so, with a way to try again and ×, after which the item alone does", async () => {
  const { page: p, a11y } = await journey(browser, "update-command", { shell: true });
  // oxlint-disable-next-line typescript/no-explicit-any -- the contract's record, read as JSON
  type Rec = any;
  let change = (q: Rec): Rec => q;
  await routeCore(p, undefined, (frame) => {
    const now = JSON.parse(frame, (_, v: Rec) =>
      v !== null && v._tag === "queue" && v.update !== undefined ? change(v) : v,
    ) as unknown;
    // A frame is one line of the core's NDJSON, its newline kept.
    return `${JSON.stringify(now)}${frame.endsWith("\n") ? "\n" : ""}`;
  });
  const how = { code: "from_app", message: "Update from the app" };
  /** An action of the update's; the dismissal's own call stands in for its, which the test never sends. */
  const action = (q: Rec, code: string, message: string) => ({
    code,
    message,
    call: q.notices[0].actions[0].call,
  });
  change = (q) => ({
    ...q,
    update: {
      ...q.update,
      how,
      state: "downloading",
      progress: { done: 54_000_000, total: 100_000_000, unit: "bytes" },
    },
    actions: [action(q, "cancel_update", "Stop")],
  });
  await p.reload();
  await expect(bar(p)).toContainText("Downloading version 99.0.0…");
  await expect(bar(p)).toContainText("54 MB of 100 MB");
  await expect(bar(p).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "54");
  await expect(bar(p).getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(item(p, "Updating · 54%")).toBeVisible();
  change = (q) => ({
    ...q,
    update: { ...q.update, how },
    actions: [action(q, "update", "Download the update")],
    notices: [
      {
        ...q.notices[0],
        id: "update_not_downloaded:99.0.0",
        code: "update_not_downloaded",
        params: { version: "99.0.0", why: "fetch_failed" },
        message: "Arroxy 99.0.0 didn't download: it couldn't be fetched",
        actions: [action(q, "update", "Download the update"), ...q.notices[0].actions],
      },
    ],
  });
  await p.reload();
  await expect(bar(p)).toContainText("Arroxy 99.0.0 didn't download");
  await expect(bar(p).getByRole("button", { name: "Download the update" })).toBeVisible();
  await expect(bar(p).getByRole("button", { name: "Dismiss" })).toBeVisible();
  await expect(item(p, "Update failed")).toBeVisible();
  await a11y("a failed update's bar and item");
  // Settings' line stays, so it has no Dismiss, and its row's button alone tries again.
  await item(p, "Update failed").click();
  await expect(versionRow(p)).toContainText("Arroxy 99.0.0 didn't download");
  await expect(versionRow(p).getByRole("button", { name: "Dismiss" })).toHaveCount(0);
  await expect(versionRow(p).getByRole("button", { name: "Download the update" })).toHaveCount(1);
  // Dismissed, the bar goes; the item goes on saying it, and Settings why.
  const failed = change;
  change = (q) => {
    const now = failed(q);
    return { ...now, notices: [{ ...now.notices[0], actions: now.actions }] };
  };
  await p.reload();
  await item(p, "Update failed").click();
  await expect(versionRow(p)).toContainText("Arroxy 99.0.0 didn't download");
  await expect(bar(p)).toHaveCount(0);
});

/** The name of the button that opens a side pane with nothing added, in `locale`'s words. */
const severalLinks = (locale: string) =>
  (
    JSON.parse(
      readFileSync(new URL(`../../src/locales/${locale}.json`, import.meta.url), "utf8"),
    ) as { readonly several: { readonly button: string } }
  ).several.button;

/** What the bar covers, or leaves a gap under: it lies on no control or words, and right under each top row. */
const amiss = (p: Page) =>
  p.evaluate(() => {
    const main = document.querySelector("[data-slot=sidebar-inset]")!;
    const el = main.querySelector("[data-slot=update-bar]")!;
    const b = el.getBoundingClientRect();
    const out: Array<string> = [];
    const shown = [...main.querySelectorAll("button, a, input, h1, h2, h3, p, [role=row], img")]
      .filter((x) => !el.contains(x) && !x.closest("[inert]") && x.checkVisibility())
      .filter((x) => x.closest(".sr-only") === null);
    for (const x of shown)
      for (const r of x.getClientRects())
        if (
          r.width > 1 &&
          r.right > b.left + 1 &&
          r.left < b.right - 1 &&
          r.bottom > b.top + 1 &&
          r.top < b.bottom - 1
        )
          out.push(`${x.tagName} "${x.textContent?.trim().slice(0, 40)}" under the bar`);
    for (const row of main.querySelectorAll(".top-row")) {
      if (row.closest("[inert]")) continue;
      const r = row.getBoundingClientRect();
      if (r.height > 0 && Math.abs(r.bottom - b.top) > 1)
        out.push(`the bar at ${b.top}, a top row's foot at ${r.bottom}`);
    }
    if (el.scrollWidth > el.clientWidth) out.push("the bar's own words are cut off");
    if (b.right > window.innerWidth + 1 || b.left < 0) out.push("the bar runs out of the window");
    return out;
  });

test.each(["en", "ar"])(
  "in %s, the bar covers nothing and is whole on every screen, beside a side pane too, from a wide window to a phone's",
  async (locale) => {
    const { page: p } = await journey(browser, "update-command", { locale, shell: true });
    await expect(p.locator("[data-slot=update-bar]")).toBeVisible();
    const look = async (where: string) => {
      for (const width of [1100, 640, 360]) {
        await p.setViewportSize({ width, height: 760 });
        // Until the sidebar has closed for a small window and a row that wraps has said its height.
        await expect.poll(() => amiss(p), { message: `${where}, ${width} px` }).toEqual([]);
      }
      await p.setViewportSize({ width: 1100, height: 760 });
    };
    for (let i = 0; i < (await screens(p).count()); i++) {
      await screens(p).nth(i).click();
      await look(`screen ${i}`);
    }
    await p.locator("[data-slot=sidebar-footer] [data-sidebar=menu-button]").last().click();
    await look("Settings");
    await screens(p).first().click();
    await p.getByRole("button", { name: severalLinks(locale), exact: true }).click();
    await p.locator("[data-pane]").waitFor();
    await look("Downloads beside a side pane");
  },
);

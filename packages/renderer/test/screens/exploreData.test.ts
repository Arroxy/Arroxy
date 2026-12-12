// Explore's data in Sites, as a user clears or looks through it, in a
// window with a stand-in for the desktop app's shell (`shell.ts`).
// Shows: signins.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import type { ExploreCookie } from "@arroxy/client/explore";
import { journey } from "./journey.ts";
import { answer, asked } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const cookie = (name: string, domain: string): ExploreCookie => ({
  name,
  domain,
  path: "/",
  secure: true,
  httpOnly: false,
});

// Once a focused Remove button leaves the dialog, the dialog takes the
// focus to itself again on the next frame (Base UI 1.9's `restoreFocus`),
// so a box focused before that frame loses it there.  Base UI asks for
// that frame in the removal's own task and frames run in the order asked,
// so one frame asked for once the removal shows comes after it.
const settled = (p: Page) =>
  p.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

test("Explore's cookies list by site, a search narrows them, and Remove takes a cookie or a site, leaving the focus on the Remove after it, or on the search once none is left", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  await answer(p, {
    cookies: [
      cookie("session", "bank.example.com"),
      cookie("token", "pay.example.com"),
      cookie("SID", ".youtube.com"),
      cookie("PREF", ".youtube.com"),
    ],
  });
  await p.getByRole("button", { name: "Sites" }).first().click();
  await p.getByRole("button", { name: "Explore's cookies…" }).click();
  const dialog = p.getByRole("dialog");
  await expect(dialog.getByText("example.com")).toBeVisible();
  await expect(dialog.getByText("2 cookies")).toHaveCount(2);
  // A site opens to its cookies by name, never a value.
  await expect(dialog.getByText("SID")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Show the cookies of youtube.com" }).click();
  await expect(dialog.getByText("SID")).toBeVisible();
  // From the keyboard, as a person working down the list.
  await dialog.getByRole("button", { name: "Remove the cookie SID" }).focus();
  await p.keyboard.press("Enter");
  await expect(dialog.getByText("SID")).toHaveCount(0);
  await expect(dialog.getByText("PREF")).toBeVisible();
  await settled(p);
  await expect(dialog.getByRole("button", { name: "Remove the cookie PREF" })).toBeFocused();
  await dialog.getByRole("searchbox").fill("example");
  await expect(dialog.getByText("youtube.com")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Remove every cookie of example.com" }).focus();
  await p.keyboard.press("Enter");
  await expect(dialog.getByText("No cookie matches.")).toBeVisible();
  // Both of the site's cookies went, not only the first.
  await settled(p);
  await expect(dialog.getByRole("searchbox")).toBeFocused();
  await dialog.getByRole("searchbox").fill("");
  await expect(dialog.getByRole("searchbox")).toHaveValue("");
  await expect(dialog.getByText("example.com")).toHaveCount(0);
  await expect(dialog.getByText("youtube.com", { exact: true })).toBeVisible();
  expect((await asked(p)).verbs).toEqual(["removeCookies", "removeCookies"]);
});

test("Clear Explore's data asks first, then removes everything Explore holds", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  await answer(p, { cookies: [cookie("SID", ".youtube.com")] });
  await p.getByRole("button", { name: "Sites" }).first().click();
  await p.getByRole("button", { name: "Clear Explore's data" }).click();
  await p.getByRole("button", { name: "Cancel" }).click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect((await asked(p)).verbs).toEqual([]);
  await p.getByRole("button", { name: "Clear Explore's data" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Clear Explore's data" }).click();
  await expect(p.getByText("Explore's data is cleared.")).toBeVisible();
  expect((await asked(p)).verbs).toEqual(["clearData"]);
});

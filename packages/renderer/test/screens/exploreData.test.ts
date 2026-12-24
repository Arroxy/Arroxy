// Explore's data in Sites, as a user clears it, in a
// window with a stand-in for the desktop app's shell (`shell.ts`).
// Shows: signins.
import type { Browser } from "playwright";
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

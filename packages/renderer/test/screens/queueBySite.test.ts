// Downloads' In line view on a real core, at scale: about 150 downloads over
// eight sites, each site held by something else.
// Shows: queue, details, settings.
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { withCore } from "./atScale.ts";
import { journey } from "./journey.ts";
import { countRedraws } from "./redraws.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("In line shows each site with what holds its downloads and each one's place; a site's limit set with − is taken back by Reset, or set on Settings' page of every site's limits, which its box leads to, and where an account asks for more than Arroxy would only on the person's yes; a row opens the download's own way through the queue, whose Show in line leads back to it from the cards, whatever Find had left, and lists what the site answered lately, a new answer as it comes; Try now lets a site that asked to slow down in again once it answers; the view picked is kept, and a change at one site draws no row of another", async () => {
  const { page, scenario, a11y } = await journey(browser, "queue-at-scale", { width: 1400 });
  const view = (name: string) => page.getByRole("button", { name, exact: true });
  const site = (key: string) => page.locator(`[data-line-site="${key}"]`);
  const slow = site("fixture-b");
  const head = slow.locator("button[aria-expanded]");
  const rows = slow.locator("[data-line-row]");
  await view("In line").click();
  await expect(head).toHaveText(/Asked to slow down/);
  await expect(site("fixture-e")).toContainText(/No answer/);
  await expect(site("fixture-h")).toContainText("All slots are taken");
  await expect(site("fixture-h")).toContainText("15 paused");
  await expect(rows).toHaveCount(1);
  await head.click();
  await expect(rows).toHaveCount(7);
  await slow.getByRole("button", { name: /^Show more/ }).click();
  await expect(rows).toHaveCount(20);

  await expect(rows.nth(1)).toContainText("Number 2 in line");
  await slow.getByRole("button", { name: "Bramble Clips, At once: less" }).click();
  const reset = slow.getByRole("button", { name: "Reset" });
  await reset.click();
  await expect(reset).toHaveCount(0);
  await slow.getByRole("button", { name: "Limits of all sites" }).click();
  // The page of every site's limits, at this one's.
  const less = page.getByRole("button", { name: "Bramble Clips, At once: less" });
  await expect(less).toBeFocused();
  await a11y("Site limits in Settings");
  // Two presses, faster than the core says what the first made of it.
  await less.dblclick();
  await expect(page.locator('[data-found="Bramble Clips"]')).toContainText(/At once5/);
  const cookies = path.join(scenario.data, "cookies.txt");
  writeFileSync(
    cookies,
    ["# Netscape HTTP Cookie File"]
      .concat(
        ["LOGIN_INFO", "SID", "SAPISID", "__Secure-3PSID"].map((name) =>
          [".youtube.com", "TRUE", "/", "TRUE", "4102444800", name, "made-up"].join("\t"),
        ),
      )
      .join("\n"),
  );
  const set = (key: string, value: string) => ({ ref: { _tag: "setting", key }, patch: { value } });
  await withCore(scenario.data, (c) =>
    c.call("edit", {
      batch: [set("cookies_file", cookies), set("sign_in_mode", "file")],
    }),
  );
  const account = page.locator('[data-found="YouTube: your account"]');
  const more = account.getByRole("button", { name: "YouTube: your account, At once: more" });
  await more.click();
  await account.getByRole("button", { name: "Keep 2" }).click();
  await expect(more).toBeFocused();
  await expect(account).toContainText(/At once2/);
  await more.click();
  await account.getByRole("button", { name: "Change to 3" }).click();
  await expect(account).toContainText("the site may lock it");
  await expect(account).toContainText(/At once3/);
  await page.getByRole("button", { name: "Downloads" }).first().click();

  await rows.nth(18).click();
  const id = (await rows.nth(18).getAttribute("data-line-row"))!;
  const details = page.getByRole("tabpanel", { name: "In line" });
  await expect(details.locator("[aria-current=step]")).toHaveText(/Waits for the next try/);
  const answers = details.getByRole("region", { name: "What it answered lately" });
  await expect(answers.getByRole("listitem").first()).toContainText(
    /Asked to slow down.*Look-up, signed out.*Next try: .+, as it said/,
  );
  await expect(answers).not.toContainText("Let us in");
  await a11y("the queue by site, a download's In line tab beside it");

  await view("Cards").click();
  await expect(slow).toHaveCount(0);
  const find = page.getByRole("textbox", { name: "Find a download" });
  const showInLine = details.getByRole("button", { name: "Show in line" });
  const row = slow.locator(`[data-line-row="${id}"]`);
  await find.fill("h600");
  await showInLine.click();
  await expect(row).toBeInViewport();
  await expect(find).toHaveValue("");
  // Pressed before the list has changed for the words typed: they don't come back over it.
  await find.focus();
  await showInLine.evaluate(async (button) => {
    document.execCommand("insertText", false, "h600");
    if ((document.activeElement as HTMLInputElement).value !== "h600")
      throw new Error("Find took no words");
    await Promise.resolve();
    (button as HTMLElement).click();
  });
  await expect(find).toHaveValue("");
  await expect(row).toBeInViewport();

  await scenario.pull("rate-limit", "off", "--host", "b.fixture.test");
  await slow.getByRole("button", { name: "Try now" }).click();
  await expect(head).toHaveText(/Open/);
  await expect(answers).toContainText("Let us in");

  // Loaded anew, on the view picked.  The rows counted are of a site whose downloads all wait for a
  // slot, which the scenario's running ones keep: nothing of its own moves them, while the site
  // just opened goes on looking up its downloads.
  const redraws = await countRedraws(page);
  const still = site("fixture");
  await still.locator("button[aria-expanded]").click();
  const stillRows = still.locator("[data-line-row]");
  await expect(stillRows).toHaveCount(7);
  const others = site("fixture-h").locator("[data-line-row]");
  await site("fixture-h")
    .getByRole("button", { name: /^Harrowdale/ })
    .click();
  await expect(others).toHaveCount(7);
  const ids = await stillRows.evaluateAll((all) =>
    all.map((r) => (r as HTMLElement).dataset["lineRow"]!),
  );
  const seen = Object.keys(await redraws.drawn());
  expect(ids.slice(1).filter((k) => !seen.includes(k))).toEqual([]);
  await redraws.forget();
  const one = await others.nth(3).getAttribute("data-line-row");
  await withCore(scenario.data, (c) =>
    c.call("edit", { batch: [{ ref: { _tag: "task", id: one }, patch: { want: "paused" } }] }),
  );
  await expect(site("fixture-h")).toContainText("16 paused");
  const drawn = Object.keys(await redraws.drawn());
  expect(ids.filter((k) => drawn.includes(k))).toEqual([]);
});

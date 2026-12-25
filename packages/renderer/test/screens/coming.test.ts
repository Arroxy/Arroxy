// The sidebar's Coming soon entry and its preview pages, on a real core as a
// user meets them: "I want this" sends a vote as feedback only after the
// person's yes. The core is the feedback scenario's, `feedback-intake`, which
// takes feedback and keeps what the maintainers' intake would receive.
// Shows: coming.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const sidebar = (p: Page) => p.getByRole("navigation");
// The one sidebar entry, as wide or as an icon, that opens the menu of what is coming.
const coming = (p: Page) => sidebar(p).getByRole("button", { name: "Coming soon", exact: true });
const menu = (p: Page) => p.getByRole("menu");
// A voted entry's name goes on with its mark's ("Subscriptions Vote for Subscriptions sent").
const entry = (p: Page, name: string) =>
  menu(p).getByRole("menuitem", { name: new RegExp(`^${name}(?: Vote for .* sent)?$`) });
/** Opens the Coming soon menu and picks the feature `name`. */
const open = async (p: Page, name: string) => {
  await coming(p).click();
  await entry(p, name).click();
};
const page = (p: Page) => p.locator("#main");
const reports = async (scenario: { pull: (l: string) => Promise<unknown> }) =>
  (await scenario.pull("feedback-received")) as Array<string>;

// A vote is feedback, so it is the person's to send: nothing leaves before the yes.
test("I want this asks first, and a vote reaches Feedback only after the yes", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-intake");
  await open(p, "Subscriptions");
  const want = page(p).getByRole("button", { name: "I want this" });
  await want.click();
  // It says exactly what the vote carries, and has sent nothing.
  await expect(
    page(p).getByText(
      "Tell Arroxy's makers you want Subscriptions? It sends the feature's name, your Arroxy version, your system and your language, and nothing else.",
    ),
  ).toBeVisible();
  await a11y("the vote's question");
  expect(await reports(scenario)).toEqual([]);
  // Not now: nothing was sent, and the button is back where it was.
  await page(p).getByRole("button", { name: "Not now" }).click();
  await expect(want).toBeFocused();
  // Escape steps back the same way.
  await want.click();
  await p.keyboard.press("Escape");
  await expect(want).toBeVisible();
  // Leaving the question unanswered sends nothing either.
  await want.click();
  await open(p, "Your own themes");
  await open(p, "Subscriptions");
  await expect(want).toBeVisible();
  expect(await reports(scenario)).toEqual([]);
  // A held Enter opens the question, and its repeats never answer it.
  await want.focus();
  await p.keyboard.down("Enter");
  await p.keyboard.down("Enter");
  await p.keyboard.up("Enter");
  await expect(page(p).getByRole("button", { name: "Send my vote" })).toBeFocused();
  expect(await reports(scenario)).toEqual([]);
  await p.keyboard.press("Escape");
  // The yes sends it.
  await want.click();
  await page(p).getByRole("button", { name: "Send my vote" }).click();
  const noted = page(p).getByRole("status").filter({ hasText: "Noted. Thank you." });
  await expect(noted).toBeVisible();
  // No count, whatever the votes are.
  await expect(noted).not.toContainText(/\d/);
  await a11y("a vote noted");
  const sent = await reports(scenario);
  expect(sent).toHaveLength(1);
  const wire = JSON.parse(sent[0] ?? "{}");
  expect(wire).toMatchObject({ message: "I want this: subscriptions" });
  // Only the feature's name beside the app and machine line: no diagnostics, no contact.
  expect(wire).not.toHaveProperty("diagnostics");
  expect(wire).not.toHaveProperty("contact");
  // The page of another entry has its own vote, and a vote sent stays noted.
  await open(p, "Your own themes");
  await expect(page(p).getByRole("button", { name: "I want this" })).toBeVisible();
  await p.reload();
  await open(p, "Subscriptions");
  await expect(page(p).getByText("Noted. Thank you.")).toBeVisible();
  await expect(page(p).getByRole("button", { name: "I want this" })).toHaveCount(0);
  expect(await reports(scenario)).toHaveLength(1);
});

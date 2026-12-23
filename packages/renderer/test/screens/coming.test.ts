// The sidebar's Coming soon entry and its preview pages, on a real core as a
// user meets them: its menu lists what Arroxy plans under its stages, each
// entry opens its page by pointer and by keyboard (and from the one icon the
// collapsed sidebar has), and "I want this" or an entry's thumb sends a vote
// as feedback only after the person's yes. The cores are the feedback scenarios':
// `feedback-intake` takes feedback and keeps what the maintainers' intake
// would receive; `fresh` has no address for it.
// Shows: coming, settings.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore, tabTo } from "./journey.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const sidebar = (p: Page) => p.getByRole("navigation");
// The one sidebar entry, as wide or as an icon, that opens the menu of what is coming.
const coming = (p: Page) => sidebar(p).getByRole("button", { name: "Coming soon", exact: true });
const menu = (p: Page) => p.getByRole("menu");
// A voted entry's name goes on with its mark's ("Library Vote for Library sent").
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

test("Coming soon is one sidebar entry with the count, whose menu lists each stage's entries, and an entry opens its page by pointer", async () => {
  const { page: p, a11y } = await journey(browser, "feedback-intake");
  await expect(coming(p)).toContainText("16");
  // No entry of its own in the sidebar: the features are in the menu.
  await expect(sidebar(p).locator("[data-coming]")).toHaveCount(0);
  await coming(p).click();
  // A stage's entries, its thumbs (which have no words) left out.
  const names = (stage: string) =>
    menu(p).getByRole("group", { name: stage }).locator("[data-coming]");
  await expect(names("Soon")).toHaveText(["Library"]);
  await expect(names("Planned")).toHaveText([
    "Subscriptions",
    "Live",
    "Remote access",
    "Self-hosting",
    "Browser extension",
    "Search",
    "Scheduled downloads",
  ]);
  await expect(names("Later")).toHaveText([
    "Studio",
    "Automations",
    "Plugins",
    "Vocal separation",
    "Song identification",
    "Summaries",
    "Music services",
    "Your own themes",
  ]);
  await a11y("the Coming soon menu");
  // Self-hosting is a Planned entry, as its stage line says.
  await entry(p, "Self-hosting").click();
  await expect(page(p).getByText("Planned · in a later release")).toBeVisible();
  await expect(coming(p)).toHaveAttribute("data-active");
  await open(p, "Plugins");
  await coming(p).click();
  await expect(entry(p, "Plugins")).toHaveAttribute("aria-current", "page");
  await expect(menu(p).locator("[aria-current]")).toHaveCount(1);
  await p.keyboard.press("Escape");
  // The page says what it will do and when, never under the entry's own name.
  await expect(page(p).getByRole("heading", { name: "Add what Arroxy can do" })).toBeVisible();
  await expect(page(p).getByText("Later · no date yet")).toBeVisible();
  await expect(page(p).getByRole("heading", { level: 2, name: "Plugins" })).toHaveCount(0);
  await a11y("a coming entry's page");
  // Its links lead to the rest of its stage, and nowhere else.
  await page(p).getByRole("button", { name: "Studio" }).click();
  await expect(page(p).getByRole("heading", { name: "Edit what you downloaded" })).toBeVisible();
  await expect(page(p).getByText("Also later:")).toBeVisible();
  await expect(page(p).getByRole("button", { name: "Library" })).toHaveCount(0);
  // An entry is an item like any other: it never reads as disabled.
  await coming(p).click();
  await expect(entry(p, "Studio")).toHaveAttribute("aria-current", "page");
  await expect(entry(p, "Library")).not.toHaveAttribute("aria-disabled");
});

test("an entry opens from the keyboard alone, focus goes back to Coming soon, and its question takes focus", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  await tabTo(p, coming(p), "Coming soon");
  await p.keyboard.press("Enter");
  await expect(menu(p)).toBeVisible();
  // The menu finds an entry by its first letters.
  await p.keyboard.type("Sub");
  await expect(entry(p, "Subscriptions")).toBeFocused();
  await p.keyboard.press("Enter");
  await expect(
    page(p).getByRole("heading", { name: "Follow a channel or playlist and get what's new" }),
  ).toBeVisible();
  await expect(coming(p)).toBeFocused();
  // The page's own controls come after the sidebar's, in the order of the page.
  await tabTo(p, page(p).getByRole("button", { name: "I want this" }), "I want this");
  await p.keyboard.press("Enter");
  await expect(page(p).getByRole("button", { name: "Send my vote" })).toBeFocused();
});

test("collapsed to icons, the one Coming icon opens a menu of the same entries", async () => {
  const { page: p, a11y } = await journey(browser, "feedback-intake");
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await coming(p).click();
  await expect(menu(p).getByRole("group", { name: "Soon" })).toBeVisible();
  await a11y("the Coming menu of the collapsed sidebar");
  await entry(p, "Remote access").click();
  await expect(
    page(p).getByRole("heading", { name: "Use Arroxy from your phone or another computer" }),
  ).toBeVisible();
});

test("collapsed to icons, the Coming icon and its menu mark the open entry, and only it", async () => {
  const { page: p, a11y } = await journey(browser, "feedback-intake");
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await expect(coming(p)).not.toHaveAttribute("data-active");
  await open(p, "Remote access");
  await expect(coming(p)).toHaveAttribute("data-active");
  await coming(p).click();
  await expect(entry(p, "Remote access")).toHaveAttribute("aria-current", "page");
  await expect(menu(p).locator("[aria-current]")).toHaveCount(1);
  await a11y("the collapsed sidebar's Coming menu, marking the open entry");
});

// A vote is feedback, so it is the person's to send: nothing leaves before the yes.
test("I want this asks first, and a vote reaches Feedback only after the yes", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-intake");
  await open(p, "Library");
  const want = page(p).getByRole("button", { name: "I want this" });
  await want.click();
  // It says exactly what the vote carries, and has sent nothing.
  await expect(
    page(p).getByText(
      "Tell Arroxy's makers you want Library? It sends the feature's name, your Arroxy version, your system and your language, and nothing else.",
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
  await open(p, "Subscriptions");
  await open(p, "Library");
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
  expect(wire).toMatchObject({ message: "I want this: library" });
  // Only the feature's name beside the app and machine line: no diagnostics, no contact.
  expect(wire).not.toHaveProperty("diagnostics");
  expect(wire).not.toHaveProperty("contact");
  // The page of another entry has its own vote, and a vote sent stays noted.
  await open(p, "Subscriptions");
  await expect(page(p).getByRole("button", { name: "I want this" })).toBeVisible();
  await p.reload();
  await open(p, "Library");
  await expect(page(p).getByText("Noted. Thank you.")).toBeVisible();
  await expect(page(p).getByRole("button", { name: "I want this" })).toHaveCount(0);
  expect(await reports(scenario)).toHaveLength(1);
});

test("where the core takes no feedback, a page has no vote and no entry a thumb", async () => {
  const { page: p } = await journey(browser, "fresh");
  // Settings answers after the core has said whether it takes feedback, which is when the thumbs would come.
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  await expect(p.getByRole("listbox", { name: "Settings sections" })).toBeVisible();
  await sidebar(p).getByRole("button", { name: "Downloads" }).click();
  await coming(p).click();
  await expect(entry(p, "Library")).toBeVisible();
  await expect(menu(p).getByRole("menuitem", { name: /^Vote for / })).toHaveCount(0);
  await entry(p, "Library").click();
  await expect(
    page(p).getByRole("heading", { name: "Everything you've downloaded, in one place" }),
  ).toBeVisible();
  await expect(page(p).getByRole("button", { name: "I want this" })).toHaveCount(0);
});

test("a vote keeps the contact the feedback form remembers", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  await sidebar(p).getByRole("button", { name: "Feedback", exact: true }).click();
  await p.getByRole("textbox", { name: "Your message" }).fill("A report with a contact");
  await p.getByRole("textbox", { name: "How to reach you" }).fill("ann@example.com");
  await p.getByRole("button", { name: "Send", exact: true }).click();
  await expect(p.getByRole("status").filter({ hasText: "Thank you." })).toBeVisible();
  await p.getByRole("button", { name: "Close" }).first().click();
  await open(p, "Library");
  await page(p).getByRole("button", { name: "I want this" }).click();
  await page(p).getByRole("button", { name: "Send my vote" }).click();
  await expect(page(p).getByText("Noted. Thank you.")).toBeVisible();
  // A window opened afresh has the contact from the core.
  await p.reload();
  await sidebar(p).getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(p.getByRole("textbox", { name: "How to reach you" })).toHaveValue("ann@example.com");
});

const thumb = (p: Page, feature: string) =>
  menu(p).getByRole("menuitem", { name: `Vote for ${feature}`, exact: true });
// What a screen reader is told of a vote from a thumb, which also leaves a chip by its entry; the page's own line says "Noted. Thank you."
const noted = (p: Page) => p.getByRole("status").filter({ hasText: /^Noted$/ });
const question = (p: Page, feature: string) =>
  page(p).getByText(`Tell Arroxy's makers you want ${feature}?`, { exact: false });

test("Settings › Privacy turns asking before a vote back on, and off", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  const ask = p.getByRole("switch", { name: "Ask before sending a vote" });
  await expect(ask).toBeChecked();
  await ask.click();
  await expect(ask).not.toBeChecked();
  await sidebar(p).getByRole("button", { name: "Downloads" }).click();
  await coming(p).click();
  await thumb(p, "Library").click();
  await expect(noted(p)).toBeVisible();
  expect(await reports(scenario)).toHaveLength(1);
  await p.keyboard.press("Escape");
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  await ask.click();
  await expect(ask).toBeChecked();
  await sidebar(p).getByRole("button", { name: "Downloads" }).click();
  await coming(p).click();
  await thumb(p, "Subscriptions").click();
  await expect(question(p, "Subscriptions")).toBeVisible();
  expect(await reports(scenario)).toHaveLength(1);
});

test("the menu has a thumb beside each entry: it opens the entry's page with the question, again after Not now and from the keyboard, or, after Don't ask again, votes at once with Noted beside the entry", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  await coming(p).click();
  await thumb(p, "Subscriptions").click();
  await expect(question(p, "Subscriptions")).toBeVisible();
  // Not now, then the same thumb: it asks again.
  await page(p).getByRole("button", { name: "Not now" }).click();
  await expect(question(p, "Subscriptions")).toHaveCount(0);
  await coming(p).click();
  await thumb(p, "Subscriptions").click();
  await expect(question(p, "Subscriptions")).toBeVisible();
  await page(p).getByRole("button", { name: "Not now" }).click();
  // From the keyboard: the thumb follows its entry, and Enter on it hands focus to the question's yes.
  await tabTo(p, coming(p), "Coming soon");
  await p.keyboard.press("Enter");
  await expect(entry(p, "Library")).toBeFocused();
  for (const _ of ["Vote for Library", "Subscriptions", "Vote for Subscriptions"])
    await p.keyboard.press("ArrowDown");
  await expect(thumb(p, "Subscriptions")).toBeFocused();
  await p.keyboard.press("Enter");
  await expect(page(p).getByRole("button", { name: "Send my vote" })).toBeFocused();
  expect(await reports(scenario)).toEqual([]);
  await page(p).getByRole("checkbox").click();
  await page(p).getByRole("button", { name: "Send my vote" }).click();
  await expect(page(p).getByRole("status").filter({ hasText: "Noted. Thank you." })).toBeVisible();
  // One click now, collapsed to icons too: no question.
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await coming(p).click();
  await thumb(p, "Live").click();
  await expect(noted(p)).toBeVisible();
  expect(await reports(scenario)).toHaveLength(2);
  expect(JSON.parse((await reports(scenario))[1] ?? "{}")).toMatchObject({
    message: "I want this: live",
  });
  // The menu stays open to say Noted beside the entry, never in a toast, and the entries keep their marks.
  await expect(menu(p).getByRole("img", { name: "Vote for Live sent" })).toBeVisible();
  await expect(menu(p).getByText("Noted", { exact: true })).toBeVisible();
  await expect(p.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: SOON_MS });
  await expect(menu(p).getByRole("menuitem", { name: /^Live/ })).toBeFocused();
  await expect(menu(p).getByRole("img", { name: "Vote for Subscriptions sent" })).toBeVisible();
  // The page sends at once too, and says where asking comes back.
  await entry(p, "Studio").click();
  await page(p).getByRole("button", { name: "I want this" }).click();
  await expect(page(p).getByText("A click sends your vote at once.")).toBeVisible();
  await expect(page(p).getByRole("status").filter({ hasText: "Noted. Thank you." })).toBeVisible();
  expect(await reports(scenario)).toHaveLength(3);
});

// The window's vote write, as it goes to the core.
const isVote = (payload: string) => payload.includes('"kind":"feature"');

test("a vote goes once however the sidebar is remounted while it is on its way", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  const core = await routeCore(p);
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  await p.getByRole("switch", { name: "Ask before sending a vote" }).click();
  await sidebar(p).getByRole("button", { name: "Downloads" }).click();
  const held = core.hold(isVote);
  // The core's record of the votes sent, which says it went before the vote's answer does.
  const record = core.holdEvents((frame) => frame.includes('"features"'));
  await coming(p).click();
  await thumb(p, "Live").click();
  await expect(thumb(p, "Live")).toBeDisabled();
  // Closing and opening the menu, and collapsing and showing the sidebar, build its entries anew.
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await p.getByRole("button", { name: "Show the sidebar" }).first().click();
  await coming(p).click();
  await expect(thumb(p, "Live")).toBeDisabled();
  // The entry's page doesn't send it again either.
  await entry(p, "Live").click();
  await expect(page(p).getByRole("button", { name: "I want this" })).toBeDisabled();
  held.release();
  record.release();
  await coming(p).click();
  await expect(menu(p).getByRole("img", { name: "Vote for Live sent" })).toBeVisible();
  expect(await reports(scenario)).toHaveLength(1);
  expect(core.requests().filter(isVote)).toHaveLength(1);
});

test("the entries mounted anew, as the menu's are each time it opens, don't ask the core again whether it takes feedback", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  const core = await routeCore(p);
  const reads = () => core.requests().filter((r) => r.includes('"feedback"')).length;
  await coming(p).click();
  await expect(thumb(p, "Library")).toBeVisible();
  const before = reads();
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await coming(p).click();
  await expect(thumb(p, "Library")).toBeVisible();
  expect(reads()).toBe(before);
});

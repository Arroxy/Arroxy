// The sidebar's Coming group and its preview pages, on a real core as a user
// meets them: the group lists what Arroxy plans under its stages, folds and
// stays folded, each entry opens its page by pointer and by keyboard (and from
// the one icon the collapsed sidebar has), and "I want this" sends a vote as
// feedback only after the person's yes. The cores are the feedback scenarios':
// `feedback-intake` takes feedback and keeps what the maintainers' intake
// would receive; `fresh` has no address for it.
// Shows: coming, settings.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore, tabTo } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const sidebar = (p: Page) => p.getByRole("navigation");
// The group's label, which folds it: the one control that is a toggle, unlike the collapsed icon's menu.
const group = (p: Page) => sidebar(p).locator("[data-slot=collapsible-trigger]");
const entry = (p: Page, name: string) => sidebar(p).getByRole("button", { name, exact: true });
const page = (p: Page) => p.locator("#main");
const reports = async (scenario: { pull: (l: string) => Promise<unknown> }) =>
  (await scenario.pull("feedback-received")) as Array<string>;

test("the Coming group lists each stage's entries, and an entry opens its page by pointer", async () => {
  const { page: p, a11y } = await journey(browser, "feedback-intake");
  await expect(group(p)).toHaveAttribute("aria-expanded", "true");
  const names = (stage: string) =>
    sidebar(p).getByRole("list", { name: stage }).getByRole("button").allTextContents();
  expect(await names("Soon")).toEqual(["Library"]);
  expect(await names("Planned")).toEqual([
    "Subscriptions",
    "Live",
    "Remote access",
    "Self-hosting",
    "Browser extension",
  ]);
  expect(await names("Later")).toEqual([
    "Studio",
    "Automations",
    "Plugins",
    "Vocal separation",
    "Song identification",
  ]);
  await expect(group(p)).toContainText("11");
  // Self-hosting is a Planned entry, as its stage line says.
  await entry(p, "Self-hosting").click();
  await expect(page(p).getByText("Planned · in a later release")).toBeVisible();
  await entry(p, "Plugins").click();
  await expect(entry(p, "Plugins")).toHaveAttribute("aria-current", "page");
  // The page says what it will do and when, never under the entry's own name.
  await expect(page(p).getByRole("heading", { name: "Add what Arroxy can do" })).toBeVisible();
  await expect(page(p).getByText("Later · no date yet")).toBeVisible();
  await expect(page(p).getByRole("heading", { level: 2, name: "Plugins" })).toHaveCount(0);
  await a11y("a coming entry's page");
  // Its links lead to the rest of its stage, and nowhere else.
  await page(p).getByRole("button", { name: "Studio" }).click();
  await expect(entry(p, "Studio")).toHaveAttribute("aria-current", "page");
  await expect(page(p).getByRole("heading", { name: "Edit what you downloaded" })).toBeVisible();
  await expect(page(p).getByText("Also later:")).toBeVisible();
  await expect(page(p).getByRole("button", { name: "Library" })).toHaveCount(0);
  // An entry is a button like any screen's: it never reads as disabled.
  await expect(entry(p, "Library")).toBeEnabled();
  await expect(entry(p, "Library")).not.toHaveAttribute("aria-disabled");
});

test("an entry opens from the keyboard alone, focus stays on it, and its question takes focus", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  await tabTo(p, entry(p, "Subscriptions"), "the Subscriptions entry");
  await p.keyboard.press("Enter");
  await expect(
    page(p).getByRole("heading", { name: "Follow a channel or playlist and get what's new" }),
  ).toBeVisible();
  await expect(entry(p, "Subscriptions")).toBeFocused();
  // The page's own controls come after the sidebar's, in the order of the page.
  await tabTo(p, page(p).getByRole("button", { name: "I want this" }), "I want this");
  await p.keyboard.press("Enter");
  await expect(page(p).getByRole("button", { name: "Send my vote" })).toBeFocused();
});

test("the group folds and unfolds from its label, and stays as the person left it", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  await expect(entry(p, "Library")).toBeVisible();
  await group(p).click();
  await expect(group(p)).toHaveAttribute("aria-expanded", "false");
  await expect(entry(p, "Library")).toBeHidden();
  // Folded, it is still the one thing the sidebar says about what is coming.
  await p.reload();
  await expect(group(p)).toHaveAttribute("aria-expanded", "false");
  await expect(entry(p, "Library")).toBeHidden();
  // By keyboard: Enter on the label opens it again.
  await tabTo(p, group(p), "the Coming group");
  await p.keyboard.press("Enter");
  await expect(group(p)).toHaveAttribute("aria-expanded", "true");
  await expect(entry(p, "Library")).toBeVisible();
  await p.reload();
  await expect(entry(p, "Library")).toBeVisible();
});

test("collapsed to icons, the one Coming icon opens a menu of the same entries", async () => {
  const { page: p, a11y } = await journey(browser, "feedback-intake");
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await expect(group(p)).toHaveCount(0);
  await expect(entry(p, "Library")).toHaveCount(0);
  await sidebar(p).getByRole("button", { name: "Coming", exact: true }).click();
  const menu = p.getByRole("menu");
  await expect(menu.getByRole("group", { name: "Soon" })).toBeVisible();
  await a11y("the Coming menu of the collapsed sidebar");
  await menu.getByRole("menuitem", { name: "Remote access", exact: true }).click();
  await expect(
    page(p).getByRole("heading", { name: "Use Arroxy from your phone or another computer" }),
  ).toBeVisible();
  // The icon says where the person is.
  await expect(sidebar(p).getByRole("button", { name: "Coming", exact: true })).toHaveAttribute(
    "data-active",
  );
  // And so does the menu: it marks the open entry, and only it.
  await sidebar(p).getByRole("button", { name: "Coming", exact: true }).click();
  await expect(p.getByRole("menuitem", { name: "Remote access", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(p.getByRole("menu").locator("[aria-current]")).toHaveCount(1);
});

// A vote is feedback, so it is the person's to send: nothing leaves before the yes.
test("I want this asks first, and a vote reaches Feedback only after the yes", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-intake");
  await entry(p, "Library").click();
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
  await entry(p, "Subscriptions").click();
  await entry(p, "Library").click();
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
  await entry(p, "Subscriptions").click();
  await expect(page(p).getByRole("button", { name: "I want this" })).toBeVisible();
  await p.reload();
  await entry(p, "Library").click();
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
  await expect(sidebar(p).getByRole("button", { name: /^Vote for / })).toHaveCount(0);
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
  await entry(p, "Library").click();
  await page(p).getByRole("button", { name: "I want this" }).click();
  await page(p).getByRole("button", { name: "Send my vote" }).click();
  await expect(page(p).getByText("Noted. Thank you.")).toBeVisible();
  // A window opened afresh has the contact from the core.
  await p.reload();
  await sidebar(p).getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(p.getByRole("textbox", { name: "How to reach you" })).toHaveValue("ann@example.com");
});

const thumb = (p: Page, feature: string) =>
  sidebar(p).getByRole("button", { name: `Vote for ${feature}`, exact: true });
// What a screen reader is told of a vote from a thumb, which also leaves a chip by its entry; the page's own line says "Noted. Thank you."
const noted = (p: Page) => p.getByRole("status").filter({ hasText: /^Noted$/ });
const chip = (p: Page) => p.locator("[data-slot=tooltip-content]").filter({ hasText: "Noted" });
const question = (p: Page, feature: string) =>
  p
    .getByRole("dialog", { name: `Vote for ${feature}` })
    .getByText(`Tell Arroxy's makers you want ${feature}?`, { exact: false });

test("a thumb shows on hover or focus at the entry's end, and the first vote asks in a popover, sending nothing until the yes", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "feedback-intake");
  await expect(thumb(p, "Library")).toHaveCSS("opacity", "0");
  await entry(p, "Library").hover();
  await expect(thumb(p, "Library")).toHaveCSS("opacity", "1");
  await thumb(p, "Library").click();
  await expect(question(p, "Library")).toBeVisible();
  await a11y("the popover that asks before a first vote");
  expect(await reports(scenario)).toEqual([]);
  // Not now ignores the box: nothing sent, and the next vote asks again.
  await p.getByRole("dialog").getByRole("checkbox").click();
  await p.getByRole("dialog").getByRole("button", { name: "Not now" }).click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await entry(p, "Library").hover();
  await thumb(p, "Library").click();
  await expect(question(p, "Library")).toBeVisible();
  await expect(p.getByRole("dialog").getByRole("checkbox")).not.toBeChecked();
  // Escape steps back the same way.
  await p.keyboard.press("Escape");
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect(await reports(scenario)).toEqual([]);
  // The yes sends it: noted, and the entry keeps a small filled thumb, inert.
  await thumb(p, "Library").click();
  await p.getByRole("dialog").getByRole("button", { name: "Send my vote" }).click();
  await expect(noted(p)).toBeVisible();
  const mark = sidebar(p).getByRole("img", { name: "Vote for Library sent" });
  await expect(mark).toBeVisible();
  // It sits beside the entry, at its height and past the sidebar's edge, and is no toast.
  await expect(chip(p)).toBeVisible();
  const at = (await chip(p).boundingBox())!;
  const row = (await entry(p, "Library").boundingBox())!;
  expect(at.x).toBeGreaterThanOrEqual(row.x + row.width);
  expect(at.y + at.height).toBeGreaterThan(row.y);
  expect(at.y).toBeLessThan(row.y + row.height);
  await expect(p.locator("[data-sonner-toast]")).toHaveCount(0);
  await expect(chip(p)).toHaveCount(0);
  await expect(noted(p)).toHaveCount(0);
  await expect(thumb(p, "Library")).toHaveCount(0);
  const sent = await reports(scenario);
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0] ?? "{}")).toMatchObject({ message: "I want this: library" });
  expect(JSON.parse(sent[0] ?? "{}")).not.toHaveProperty("contact");
  await a11y("a voted entry");
});

test("a thumb is reached by Tab from its entry, and a held Enter that opens its question never answers it", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  // Once the core has said it takes feedback, which is when the thumbs come.
  await expect(thumb(p, "Subscriptions")).toHaveCount(1);
  await tabTo(p, entry(p, "Subscriptions"), "the Subscriptions entry");
  await p.keyboard.press("Tab");
  await expect(thumb(p, "Subscriptions")).toBeFocused();
  // The question moves focus to the yes on the next frame, and a slow machine's
  // next frame can come after a held key's repeat: hold the frames back until released.
  await p.evaluate(() => {
    const w = window as unknown as { release: () => void };
    const frame = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    // Held frames have negative ids, so a cancel of one never reaches a real frame.
    const held = new Map<number, FrameRequestCallback>();
    let last = 0;
    window.requestAnimationFrame = (cb) => {
      held.set(--last, cb);
      return last;
    };
    window.cancelAnimationFrame = (id) => (held.delete(id), cancel(id));
    w.release = () => {
      window.requestAnimationFrame = frame;
      window.cancelAnimationFrame = cancel;
      for (const cb of held.values()) frame(cb);
      held.clear();
    };
  });
  await p.keyboard.down("Enter");
  await expect(question(p, "Subscriptions")).toBeVisible();
  // The held Enter's repeat finds focus still on the thumb: it neither closes the question nor answers it.
  await p.keyboard.down("Enter");
  await expect(question(p, "Subscriptions")).toBeVisible();
  await p.evaluate(() => (window as unknown as { release: () => void }).release());
  const yes = p.getByRole("dialog").getByRole("button", { name: "Send my vote" });
  await expect(yes).toBeFocused();
  // The key is still held: its repeats now reach the yes, and stay off it.
  await p.keyboard.down("Enter");
  await p.keyboard.up("Enter");
  await expect(question(p, "Subscriptions")).toBeVisible();
  await expect(yes).toBeFocused();
  expect(await reports(scenario)).toEqual([]);
});

test("with Don't ask again ticked on a first vote, later votes go with one click and a brief Noted, and the page says where asking is turned back on", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  await entry(p, "Subscriptions").hover();
  await thumb(p, "Subscriptions").click();
  await p.getByRole("dialog").getByRole("checkbox").click();
  await p.getByRole("dialog").getByRole("button", { name: "Send my vote" }).click();
  await expect(noted(p)).toBeVisible();
  expect(await reports(scenario)).toHaveLength(1);
  // One click now: no question.
  await entry(p, "Live").hover();
  await thumb(p, "Live").click();
  await expect(sidebar(p).getByRole("img", { name: "Vote for Live sent" })).toBeVisible();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  expect(await reports(scenario)).toHaveLength(2);
  expect(JSON.parse((await reports(scenario))[1] ?? "{}")).toMatchObject({
    message: "I want this: live",
  });
  // The page sends at once too, and says where asking comes back.
  await entry(p, "Studio").click();
  await page(p).getByRole("button", { name: "I want this" }).click();
  await expect(page(p).getByText("A click sends your vote at once.")).toBeVisible();
  await expect(page(p).getByRole("status").filter({ hasText: "Noted. Thank you." })).toBeVisible();
  expect(await reports(scenario)).toHaveLength(3);
});

test("Settings › Privacy turns asking before a vote back on, and off", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  const ask = p.getByRole("switch", { name: "Ask before sending a vote" });
  await expect(ask).toBeChecked();
  await ask.click();
  await expect(ask).not.toBeChecked();
  await sidebar(p).getByRole("button", { name: "Downloads" }).click();
  await entry(p, "Library").hover();
  await thumb(p, "Library").click();
  await expect(noted(p)).toBeVisible();
  expect(await reports(scenario)).toHaveLength(1);
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  await ask.click();
  await expect(ask).toBeChecked();
  await sidebar(p).getByRole("button", { name: "Downloads" }).click();
  await entry(p, "Subscriptions").hover();
  await thumb(p, "Subscriptions").click();
  await expect(question(p, "Subscriptions")).toBeVisible();
  expect(await reports(scenario)).toHaveLength(1);
});

test("the collapsed menu has a thumb beside each entry: it opens the entry's page with the question, or votes where asking is off", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await sidebar(p).getByRole("button", { name: "Coming", exact: true }).click();
  await p
    .getByRole("menu")
    .getByRole("menuitem", { name: "Vote for Subscriptions", exact: true })
    .click();
  await expect(
    page(p).getByText("Tell Arroxy's makers you want Subscriptions?", { exact: false }),
  ).toBeVisible();
  expect(await reports(scenario)).toEqual([]);
  await page(p).getByRole("checkbox").click();
  await page(p).getByRole("button", { name: "Send my vote" }).click();
  await expect(page(p).getByRole("status").filter({ hasText: "Noted. Thank you." })).toBeVisible();
  await sidebar(p).getByRole("button", { name: "Coming", exact: true }).click();
  await p.getByRole("menuitem", { name: "Vote for Live", exact: true }).click();
  await expect(noted(p)).toBeVisible();
  expect(await reports(scenario)).toHaveLength(2);
  // The menu stays open to say Noted beside the entry, and the entries keep their marks.
  await expect(p.getByRole("menu").getByRole("img", { name: "Vote for Live sent" })).toBeVisible();
  await expect(p.getByRole("menuitem", { name: /^Live/ })).toBeFocused();
  await expect(
    p.getByRole("menu").getByRole("img", { name: "Vote for Subscriptions sent" }),
  ).toBeVisible();
});

const isVote = (payload: string) => payload.includes("I want this");

test("a vote goes once however the sidebar is remounted while it is on its way", async () => {
  const { page: p, scenario } = await journey(browser, "feedback-intake");
  const core = await routeCore(p);
  await sidebar(p).getByRole("button", { name: "Settings" }).click();
  await p.getByRole("switch", { name: "Ask before sending a vote" }).click();
  await sidebar(p).getByRole("button", { name: "Downloads" }).click();
  const held = core.hold(isVote);
  await entry(p, "Live").hover();
  await thumb(p, "Live").click();
  await expect(thumb(p, "Live")).toBeDisabled();
  // Collapsing and showing the sidebar again builds its entries anew.
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await p.getByRole("button", { name: "Show the sidebar" }).first().click();
  await expect(thumb(p, "Live")).toBeDisabled();
  // The entry's page doesn't send it again either.
  await entry(p, "Live").click();
  await expect(page(p).getByRole("button", { name: "I want this" })).toBeDisabled();
  held.release();
  await expect(sidebar(p).getByRole("img", { name: "Vote for Live sent" })).toBeVisible();
  expect(await reports(scenario)).toHaveLength(1);
  expect(core.requests().filter(isVote)).toHaveLength(1);
});

test("the entries mounted anew, as the collapsed menu's are, don't ask the core again whether it takes feedback", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  const core = await routeCore(p);
  const reads = () => core.requests().filter((r) => r.includes('"feedback"')).length;
  await expect(thumb(p, "Library")).toHaveCount(1);
  const before = reads();
  await p.getByRole("button", { name: "Hide the sidebar" }).click();
  await sidebar(p).getByRole("button", { name: "Coming", exact: true }).click();
  await expect(p.getByRole("menuitem", { name: "Vote for Library", exact: true })).toBeVisible();
  expect(reads()).toBe(before);
});

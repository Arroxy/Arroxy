// The window from the keyboard alone (DESIGN.md "Everything works
// from the keyboard alone"): after each key, focus is where the job goes on,
// never on nothing. On a real core, in the dev scenarios.
// Shows: choices, details, done, profiles, settings.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { journey, tabTo, pasteLinks, routeCore } from "./journey.ts";
import { expect as expectUi, expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Size = { width: number; height: number };
const open = async (scenario: string, size?: Size, everything = false) =>
  (await journey(browser, scenario, { ...size, everything })).page;
// The download asking which quality (item-question), a video with a picture and a sound.
const video = "Fixture video";
// By its title: a row's name also says its state, which an answer changes.
const rowOf = (p: Page, title: string) =>
  p.locator("[role=row][data-key]").filter({ hasText: title });

// Opens the item-question's details from its row and closes them each way in
// `closes`, focus returning to the row each time.
const closesToRow = async (
  size: Size | undefined,
  closes: ReadonlyArray<"escape" | "back" | "answer">,
) => {
  const p = await open("item-question", size);
  // Beside, a complementary pane; as a page, a region: both carry this name.
  const details = p.locator(
    '[aria-label^="Download details"], [aria-label^="Choose from the "], [aria-label="Download this video"]',
  );
  for (const close of closes) {
    await rowOf(p, video).focus();
    await p.keyboard.press("Enter");
    await details.waitFor();
    // Into the details by Tab, as a keyboard user goes: beside, past their border first; as a page, to Back.
    await p.keyboard.press("Tab");
    if (close === "escape") {
      await details.getByRole("button", { name: size ? "Back to Downloads" : "Close" }).focus();
      // The hint opens on focus and names Escape; it doesn't take the key.
      await p
        .locator("[data-slot=tooltip-content][data-open]", { hasText: /Esc/ })
        .filter({ hasText: size ? "Back to Downloads" : "Close" })
        .waitFor();
      await p.keyboard.press("Escape");
    } else if (close === "back") {
      await expectFocus(p, details.getByRole("button", { name: "Back to Downloads" }), "Back");
      await p.keyboard.press("Enter");
    } else {
      await details.getByRole("button", { name: "Download", exact: true }).focus();
      await p.keyboard.press("Enter");
    }
    await details.waitFor({ state: "detached" });
    await expectFocus(
      p,
      rowOf(p, video),
      `the download's row after ${close} at ${size?.width ?? 1100}`,
    );
  }
};

// oxlint-disable-next-line vitest/expect-expect -- the expects are in `closesToRow`
test("closing the details beside the queue, by answering or by Escape (close's hint open, naming Escape), returns focus to the download's row", () =>
  closesToRow(undefined, ["escape", "answer"]));

// oxlint-disable-next-line vitest/expect-expect -- the expects are in `closesToRow`
test("closing the details as a page, by answering, by Escape (Back's hint open, naming Escape) or by Back, returns focus to the download's row", () =>
  closesToRow({ width: 800, height: 600 }, ["escape", "back", "answer"]));

test("Escape closes a control's hint where nothing else takes it, focus staying on the control", async () => {
  const p = await open("fresh");
  const trigger = p.locator("[data-sidebar=trigger]");
  await tabTo(p, trigger, "the sidebar's button");
  const hint = p.locator("[data-slot=tooltip-content][data-open]", { hasText: "Hide the sidebar" });
  await hint.waitFor();
  await p.keyboard.press("Escape");
  await hint.waitFor({ state: "detached" });
  await expectFocus(p, trigger, "the sidebar's button");
});

test("while a toast shows, Tab goes on past it to the rest of the window, and dismissing it by keys puts focus back on a control, never on nothing", async () => {
  const p = await open("fresh", undefined, true);
  await pasteLinks(p, "http://fixture.test/item/q001");
  await p.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  // The pointer on a toast keeps it.
  await p.getByText("Started 1 download").hover();
  // Once finished, its row is no stop on the way, which could go with the focus it had.
  await p.getByRole("navigation").getByLabel("1 download finished since you last looked").waitFor();
  const dismiss = p.getByRole("button", { name: "Dismiss" });
  await tabTo(p, dismiss, "the toast's Dismiss");
  // The toasts come last in the window, so what follows them is its start.
  await tabTo(p, p.locator("[data-sidebar=trigger]"), "the sidebar's button, past the toast");
  await tabTo(p, dismiss, "the toast's Dismiss again");
  await p.keyboard.press("Enter");
  await dismiss.waitFor({ state: "detached" });
  expect(await p.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("Download, Cmd+Enter and Cmd+Alt+Enter (paused) in the link box start the links looked up, and leave focus there for the next", async () => {
  const p = await open("fresh", undefined, true);
  const box = p.getByRole("textbox", { name: "Links to download" });
  for (const [n, how] of (["button", "keys", "paused"] as const).entries()) {
    await pasteLinks(p, `http://fixture.test/item/q00${n + 1}`);
    // Once Arroxy is looking the link up, Download takes it.
    const download = p.getByRole("button", {
      name: "Download",
      exact: true,
      disabled: false,
    });
    await download.waitFor();
    if (how === "button") {
      await download.focus();
      await p.keyboard.press("Enter");
    } else await box.press(how === "keys" ? "ControlOrMeta+Enter" : "ControlOrMeta+Alt+Enter");
    // The paste empties once it is downloading, and the download shows: the
    // others go at once and, finished, leave for Done, whose entry counts
    // them; the paused one waits in the queue.
    await p.getByRole("list", { name: "Pasted links" }).waitFor({ state: "detached" });
    if (how === "paused") await p.locator("[role=row][data-key]", { hasText: "Paused" }).waitFor();
    else
      await p
        .getByRole("navigation")
        .getByLabel(`${n + 1} download${n ? "s" : ""} finished since you last looked`)
        .waitFor();
    await expectFocus(p, box, `the link box after adding with ${how}`);
  }
});

test("Choose first… and Cmd+Shift+Enter in the link box take focus to the question in the side pane, which once answered shows that download with focus on its title", async () => {
  const p = await open("fresh");
  const box = p.getByRole("textbox", { name: "Links to download" });
  for (const how of ["button", "keys"] as const) {
    await pasteLinks(p, "http://fixture.test/item/video");
    const choose = p.getByRole("button", { name: "Choose first…", disabled: false });
    await choose.waitFor();
    if (how === "button") {
      await choose.focus();
      await p.keyboard.press("Enter");
    } else await box.press("ControlOrMeta+Shift+Enter");
    const details = p.getByRole("complementary", {
      name: /^(Download details|Choose from the |Download this video)/,
    });
    const title = details.getByRole("heading", { name: "Fixture video" });
    await expectFocus(p, title, `the question's title, ${how} opened`);
    const download = details.getByRole("button", { name: "Download", exact: true });
    await download.focus();
    await p.keyboard.press("Enter");
    await download.waitFor({ state: "detached" });
    await expectFocus(p, title, `the download's title once answered, after ${how}`);
    await p.keyboard.press("Escape");
    await details.waitFor({ state: "detached" });
  }
});

test.each([
  { pressed: "while its link is looked up", early: true },
  { pressed: "once the box stands for the paste", early: false },
])(
  "Choose first…, pressed $pressed, keeps focus while the box stands for the paste before the window has read the paste's link, then takes focus to the question in the side pane",
  async ({ early }) => {
    const { page: p } = await journey(browser, "fresh");
    const core = await routeCore(p);
    // As on a loaded runner: the look-up answers before its paste shows, and the paste shows
    // before the window has its link's task, from the paste's own watch or any other.
    const own = core.hold(
      (sent) => sent.includes('"quietLookUp":true') && sent.includes('"add":['),
    );
    const pasted = core.holdRecord((r) => (r as { _tag?: string })._tag === "add");
    const tasks = core.holdRecord((r) => (r as { _tag?: string })._tag === "task");
    const answer = core.hold((sent) => sent.startsWith('{"method":"add"'));
    await pasteLinks(p, "http://fixture.test/item/video");
    await expectUi.poll(() => answer.asked).toBeGreaterThan(0);
    const choose = p.getByRole("button", { name: "Choose first…" });
    await choose.focus();
    if (early) await p.keyboard.press("Enter");
    answer.release();
    await expectUi.poll(() => pasted.asked).toBeGreaterThan(0);
    pasted.release();
    // The box stands for the paste, whose link the window hasn't read yet.
    await p.getByRole("button", { name: "Clear the pasted links" }).waitFor();
    await expectFocus(p, choose, "Choose first…, while the paste's link is read");
    if (!early) await p.keyboard.press("Enter");
    own.release();
    tasks.release();
    const details = p.getByRole("complementary", {
      name: /^(Download details|Choose from the |Download this video)/,
    });
    await expectFocus(
      p,
      details.getByRole("heading", { name: "Fixture video" }),
      "the question's title, once the paste's link is read",
    );
  },
);

test("Cmd+B hides the sidebar and shows it again, from the link box too", async () => {
  const p = await open("fresh");
  await p.getByRole("textbox", { name: "Links to download" }).focus();
  const sidebar = p.locator("[data-slot=sidebar][data-state]");
  const state = () => sidebar.getAttribute("data-state");
  expect(await state()).toBe("expanded");
  await p.keyboard.press("ControlOrMeta+b");
  await p.getByRole("button", { name: "Show the sidebar" }).first().waitFor();
  expect(await state()).toBe("collapsed");
  await p.keyboard.press("ControlOrMeta+b");
  await p.getByRole("button", { name: "Hide the sidebar" }).first().waitFor();
  expect(await state()).toBe("expanded");
});

test("in less room, the sidebar is its icon rail beside the screen, never a sheet over it: a window grown back shows it as it was kept, Cmd+B opens it beside the screen, and a pick leaves it open", async () => {
  const p = await open("fresh", { width: 1100, height: 700 });
  const sidebar = p.locator("[data-slot=sidebar][data-state]");
  const nav = p.getByRole("navigation", { name: "Arroxy" });
  await expectUi(sidebar).toHaveAttribute("data-state", "expanded");
  // A small window collapses it to its rail, its navigation on screen.
  await p.setViewportSize({ width: 480, height: 700 });
  await expectUi(sidebar).toHaveAttribute("data-state", "collapsed");
  await expectUi(nav.getByRole("button", { name: "Profiles" })).toBeVisible();
  await expectUi(p.getByRole("dialog")).toHaveCount(0);
  // That collapse isn't kept: grown back, it is open as it was.
  await p.setViewportSize({ width: 1100, height: 700 });
  await expectUi(sidebar).toHaveAttribute("data-state", "expanded");
  await p.setViewportSize({ width: 480, height: 700 });
  await expectUi(sidebar).toHaveAttribute("data-state", "collapsed");
  // Opened beside the screen, never a sheet, and a pick leaves it open.
  await p.getByRole("textbox", { name: "Links to download" }).focus();
  await p.keyboard.press("ControlOrMeta+b");
  await expectUi(sidebar).toHaveAttribute("data-state", "expanded");
  await expectUi(p.getByRole("dialog")).toHaveCount(0);
  await nav.getByRole("button", { name: "Profiles" }).click();
  await p.getByRole("group", { name: "Profiles" }).waitFor();
  expect(await sidebar.getAttribute("data-state")).toBe("expanded");
});

test("each part of the format grid is one Tab stop, and the arrow keys pick within it", async () => {
  const p = await open("item-question");
  await rowOf(p, video).focus();
  await p.keyboard.press("Enter");
  const details = p.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  // Each part's one stop: its picked format, else its first.
  const stop = (part: string) =>
    details.getByRole("group", { name: part, exact: true }).locator('[role=radio][tabindex="0"]');
  const parts = ["Picture", "Sound", "Picture and sound together"];
  await tabTo(p, stop(parts[0]!), "the picture's formats");
  for (const part of parts.slice(1)) {
    await p.keyboard.press("Tab");
    await expectFocus(p, stop(part), `the formats of ${part}`);
  }
  // The last part's stop hands Tab on, out of the grid.
  await p.keyboard.press("Tab");
  expect(await p.evaluate(() => !!document.activeElement?.closest("[role=radiogroup]"))).toBe(
    false,
  );
  for (const _ of parts) await p.keyboard.press("Shift+Tab");
  await expectFocus(p, stop(parts[0]!), "the picture's formats, back");
  const was = await stop(parts[0]!).getAttribute("id");
  await p.keyboard.press("ArrowDown");
  // The arrow picks another of the picture's formats, and focus goes with it.
  const next = details
    .getByRole("group", { name: "Picture", exact: true })
    .getByRole("radio", { checked: true });
  await expectFocus(p, next, "the next picture format");
  expect(await next.getAttribute("id")).not.toBe(was);
});

test("a done download's details show focus on their tab panel", async () => {
  const p = await open("fresh", undefined, true);
  await pasteLinks(p, "http://fixture.test/item/file");
  await p.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  await expectUi(p.getByText(/^(Started 1 download|1 download finished)/).first()).toBeVisible();
  // Once finished, it is in Done.
  await p.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await p
    .getByRole("rowgroup")
    .filter({ hasText: /^(Today|Yesterday)/ })
    .locator("[role=row][data-key]")
    .waitFor();
  await p
    .getByRole("rowgroup")
    .filter({ hasText: /^(Today|Yesterday)/ })
    .locator("[role=row][data-key]")
    .focus();
  await p.keyboard.press("Enter");
  const details = p.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const panel = details.getByRole("tabpanel");
  const look = () =>
    panel.evaluate((el) => {
      const c = getComputedStyle(el);
      return `${c.outlineStyle} ${c.outlineWidth} ${c.outlineColor} | ${c.boxShadow}`;
    });
  const resting = await look();
  await details.getByRole("tab", { selected: true }).focus();
  await p.keyboard.press("Tab");
  await expectFocus(p, panel, "the tab panel");
  expect(await look()).not.toBe(resting);
});

test("Profiles' rows are one Tab stop across its groups, and the arrow keys show each profile", async () => {
  const p = await open("fresh");
  await p.getByRole("button", { name: "Profiles" }).first().click();
  const list = p.getByRole("group", { name: "Profiles" });
  const shown = list.getByRole("option", { selected: true });
  await shown.focus();
  const first = await shown.textContent();
  await p.keyboard.press("ArrowDown");
  const next = list.getByRole("option", { selected: true });
  await expectFocus(p, next, "the next profile");
  const nextText = (await next.textContent())!;
  expect(nextText).not.toBe(first);
  // The profile shown beside the list is the one picked.
  await p.waitForFunction((text) => {
    const shown = document.querySelector("h2 bdi")?.textContent;
    return !!shown && text.includes(shown);
  }, nextText);
  // Tab goes past the other profiles, to the next group's header.
  await p.keyboard.press("Tab");
  expect(await p.evaluate(() => !!document.activeElement?.closest("[role=option]"))).toBe(false);
  expect(await p.evaluate(() => document.activeElement?.getAttribute("aria-expanded"))).toBe(
    "true",
  );
  await p.keyboard.press("Shift+Tab");
  await expectFocus(p, next, "the shown profile, the rows' one Tab stop");
  // From a group's last profile, the next arrow goes on into the next group.
  await list.getByRole("listbox", { name: "Video" }).getByRole("option").last().click();
  await p.keyboard.press("ArrowDown");
  await expectFocus(
    p,
    list.getByRole("listbox", { name: "For TVs" }).getByRole("option").first(),
    "the first profile for TVs",
  );
});

test("Settings' sections are one Tab stop moved by the arrow keys, Cmd+F goes to its find, and Enter there goes to the row found, on its control rather than its Reset", async () => {
  const p = await open("fresh");
  await p.getByRole("button", { name: "Settings" }).first().click();
  // A changed row has its Reset first; Enter skips it.
  await p.getByRole("radio", { name: "Dark", exact: true }).click();
  const sections = p.getByRole("listbox", { name: "Settings sections" });
  const at = sections.getByRole("option", { selected: true });
  const was = await at.textContent();
  await at.focus();
  await p.keyboard.press("ArrowDown");
  await expectFocus(p, sections.getByRole("option", { selected: true }), "the next section");
  expect(await sections.getByRole("option", { selected: true }).textContent()).not.toBe(was);
  await p.keyboard.press("Tab");
  expect(await sections.evaluate((l) => l.contains(document.activeElement))).toBe(false);
  const find = p.getByRole("searchbox", { name: /Find a setting/ });
  await p.keyboard.press("ControlOrMeta+f");
  await expectFocus(p, find, "Settings' find");
  await p.keyboard.type("theme");
  await p.keyboard.press("Enter");
  const row = p.locator('[data-found="Light or dark"]');
  await p.waitForFunction((r) => r?.contains(document.activeElement), await row.elementHandle(), {
    polling: "raf",
  });
  expect(
    await p
      .getByRole("button", { name: "Reset Light or dark" })
      .evaluate((b) => b === document.activeElement),
  ).toBe(false);
});

// In a list's question, with its details open on the entry picker: a pick is
// changed, Escape closes the details, and they open again with the pick kept.
// Beside the queue it also checks the picker's a11y and Escape in its find.
const escapeFromEntryPicker = async (size?: Size) => {
  const { page: p, a11y } = await journey(browser, "list-question", size);
  const details = p.locator(
    '[aria-label^="Download details"], [aria-label^="Choose from the "], [aria-label="Download this video"]',
  );
  await p.locator("[role=row][data-key]").first().focus();
  await p.keyboard.press("Enter");
  const entries = details.getByRole("grid", { name: "Which videos?" });
  const first = entries.getByRole("row").first();
  await first.waitFor();
  if (!size) await a11y("a list's entry picker");
  // Escape in a text field is the field's own.
  if (!size) {
    await details.getByRole("searchbox").first().focus();
    await p.keyboard.press("Escape");
  }
  // The picker goes on below; a closed pane would have no list to pick from.
  const was = await first.getAttribute("aria-selected");
  await entries.locator("[tabindex='0']").focus();
  await p.keyboard.press("Home");
  await p.keyboard.press("Space");
  await p.waitForFunction(([el, v]) => el?.getAttribute("aria-selected") !== v, [
    await first.elementHandle(),
    was,
  ] as const);
  await p.keyboard.press("Escape");
  await details.waitFor({ state: "detached" });
  await expectFocus(
    p,
    p.locator("[role=row][data-key]").first(),
    `the row at ${size?.width ?? 1100}`,
  );
  await p.keyboard.press("Enter");
  await entries.waitFor();
  return { was, now: await first.getAttribute("aria-selected") };
};

test("Escape from the entry picker closes the details beside the queue, but not from its find, and its unsent picks are there when they open again", async () => {
  const { was, now } = await escapeFromEntryPicker();
  expect(now, "at 1100").not.toBe(was);
});

test("Escape from the entry picker closes the details shown as a page, and its unsent picks are there when they open again", async () => {
  const { was, now } = await escapeFromEntryPicker({ width: 800, height: 600 });
  expect(now, "at 800").not.toBe(was);
});

test("in an 800×600 window, a question's Download in the details is on screen without scrolling", async () => {
  const p = await open("item-question", { width: 800, height: 600 });
  const onScreen = async (download: ReturnType<Page["getByRole"]>, where: string) => {
    await download.waitFor();
    await p.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    const box = (await download.boundingBox())!;
    expect(box.y + box.height, where).toBeLessThanOrEqual(600);
  };
  await rowOf(p, video).focus();
  await p.keyboard.press("Enter");
  const details = p.getByRole("region", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await onScreen(details.getByRole("button", { name: "Download", exact: true }), "details");
  await p.keyboard.press("Escape");
  await details.waitFor({ state: "detached" });
});

test("deleting a profile from its menu leaves focus on the profile in the list", async () => {
  const p = await open("fresh");
  await p.getByRole("button", { name: "Profiles" }).first().click();
  const list = p.getByRole("group", { name: "Profiles" });
  // A profile of the user's own: a copy of a built-in, which can't be deleted.
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Duplicate" }).click();
  // The contract's profile_copy names it "{profile} (copy)".
  const copy = list.getByRole("option", { selected: true, name: /^1080p video \(copy\)/ });
  await copy.waitFor();
  await p.getByRole("button", { name: "More for this profile" }).focus();
  await p.keyboard.press("Enter");
  await p.getByRole("menuitem", { name: "Delete" }).focus();
  await p.keyboard.press("Enter");
  await p.getByRole("menu").waitFor({ state: "detached" });
  await copy.getByRole("img", { name: "Deleted" }).waitFor();
  await expectFocus(p, copy, "the deleted profile in the list");
});

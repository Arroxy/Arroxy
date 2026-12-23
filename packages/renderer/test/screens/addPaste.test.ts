// The paste itself on a real core: Paste, a paste the core
// holds, and the bar saying what a look-up left out.
// Shows: queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import {
  editAddChoices,
  journey,
  linkBox,
  pasteLinks,
  pasteRow,
  routeCore,
  settingsLine,
  tabTo,
} from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("Paste, reached and pressed by keys alone, looks the copied links up into the paste, or where the page may not read the clipboard names the keys that paste; a paste of one link into the box or onto a button fills the box with it, in place of what was typed, its card showing what it is; the box's ✕, its hint saying so, clears the paste and the box, focus staying in the box", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const paste = page.getByRole("button", { name: "Paste", exact: true });
  await tabTo(page, paste, "Paste");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(/^Arroxy can't read the clipboard here\. Press (⌘V|Ctrl\+V)/),
  ).toBeVisible();
  await expect(box).toBeFocused();

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() =>
    navigator.clipboard.writeText("http://fixture.test/item/q001 http://fixture.test/item/q002"),
  );
  await tabTo(page, paste, "Paste");
  await page.keyboard.press("Enter");
  await expect(pasteRow(page, "q001")).toBeVisible();
  await expect(pasteRow(page, "q002")).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  await expect(page.getByRole("button", { name: "Download 2", disabled: false })).toBeVisible();

  // A paste of one link with focus in the box fills it, in place of what was typed, and
  // replaces the paste.
  await page.evaluate(() => navigator.clipboard.writeText("http://fixture.test/item/q003"));
  await box.focus();
  await page.keyboard.type("http://fixture.te");
  await page.keyboard.press("ControlOrMeta+V");
  await expect(pasteRow(page, "q003")).toBeVisible();
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  await expect(box).toHaveValue("http://fixture.test/item/q003");
  await expect(pasteRow(page, "q003")).toContainText("Looked up, ready to download");
  // A paste with focus on a button is the bar's too.
  await page.evaluate(() => navigator.clipboard.writeText("http://fixture.test/item/q004"));
  await settingsLine(page)
    .getByRole("button", { name: /^Profile: / })
    .focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(pasteRow(page, "q004")).toBeVisible();
  await expect(pasteRow(page, "q003")).toHaveCount(0);
  await expect(box).toHaveValue("http://fixture.test/item/q004");
  await expect(pasteRow(page, "q004")).toContainText("Looked up, ready to download");
  // The ✕ is the box's next stop.
  const clear = page.getByRole("button", { name: "Clear the pasted links" });
  await box.focus();
  await tabTo(page, clear, "Clear the pasted links");
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    "Clear the pasted links",
  );
  await page.keyboard.press("Enter");
  await expect(pasteRow(page, "q004")).toHaveCount(0);
  await expect(box).toHaveValue("");
  // Focus goes back to the box, where the next paste goes.
  await expect(box).toBeFocused();

  // The box's ✕, with a paste of several, takes out the paste.
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "q002")).toBeVisible();
  await tabTo(page, clear, "Clear the pasted links");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);
  await expect(box).toBeFocused();
  await a11y("the paste cleared");
});

test("a Clear of the paste that another client changed since the window read it says it wasn't saved and why, and leaves the paste and its link in the box, where the next Clear clears it", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = linkBox(page);
  await box.fill("http://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "q001")).toContainText("Looked up, ready to download");
  // The window keeps the add it read while another client changes it.
  const held = core.holdEvents((frame) => frame.includes('"record":{"_tag":"add"'));
  await editAddChoices(scenario.data, { "quality.height": 480 });
  const clear = page.getByRole("button", { name: "Clear the pasted links" });
  await clear.click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Not saved" });
  await expect(toast.getByText("Changed since it was read")).toHaveCount(1);
  held.release();
  await expect(pasteRow(page, "q001")).toBeVisible();
  await expect(box).toHaveValue("http://fixture.test/item/q001");
  await clear.click();
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  await expect(box).toHaveValue("");
});

// The `pasted` scenario's paste, opened from its bar row, in the order it was pasted.
const pastedInOrder = async (page: Page) => {
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(page.getByRole("list", { name: "Pasted links" }).getByRole("listitem")).toHaveText([
    /Fixture video/,
    /Fixture playlist/,
    /item\/missing/,
  ]);
};
const magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";

test("a paste the core holds is one row in the bar whose Choose… shows its links in their order, the one the site removed failed with why, none among downloads and the empty list saying what to press", async () => {
  const { page, a11y } = await journey(browser, "pasted");
  await pastedInOrder(page);
  await expect(pasteRow(page, "Fixture video")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "item/missing")).toContainText("Removed at Fixture site");
  // Not among downloads, nor waiting on the user; the empty list says what to press.
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
  await expect(page.getByText("Press Download to start what you pasted.")).toBeVisible();
  await a11y("a paste of three, one failed");
});

test("after a reload the paste is the same and the one the site removed is left out of Download; a link Arroxy doesn't open says why once typed and is left out, the bar saying what it left out and why until dismissed, while the rest replace the paste and the box empties; Download starts them, the box's ✕ off until the core answers", async () => {
  const { page, a11y } = await journey(browser, "pasted");
  const core = await routeCore(page);
  await pastedInOrder(page);
  // The video and the playlist's five; the failed one starts nothing.
  await page.getByRole("button", { name: "Download 6", disabled: false }).waitFor();

  // A second look-up replaces the paste; a link Arroxy doesn't open is left out, saying why.
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(`http://fixture.test/item/q001\nhttp://fixture.test/item/q002\n${magnet}`);
  // Typed, before any look-up, the link says why as the look-up will.
  await expect(page.getByText("Arroxy doesn't open magnet links")).toBeVisible();
  await box.press("Enter");
  await expect(pasteRow(page, "q001")).toBeVisible();
  await expect(pasteRow(page, "q002")).toBeVisible();
  await expect(pasteRow(page, "Fixture video")).toHaveCount(0);
  await expect(box).toHaveValue("");
  await expect(pasteRow(page, "magnet:")).toHaveCount(0);
  // Said in the bar, not in a toast that would cover the side pane.
  const said = page.getByRole("status").filter({ hasText: "1 link left out" });
  // Each reason first, then the link it is about.
  await expect(said).toHaveText(/Arroxy doesn't open magnet links.*magnet:\?xt=/s);
  await expect(said).toContainText(magnet);
  await a11y("a look-up that left a link out");
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: magnet })).toHaveCount(0);
  const download = page.getByRole("button", { name: "Download 2", disabled: false });
  await download.waitFor();
  const held = core.hold();
  await download.click();
  // While the Download is on its way, the paste it sends can't be cleared.
  await expect(page.getByRole("button", { name: "Clear the pasted links" })).toBeDisabled();
  held.release();
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Downloading 2" }),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);
  // It stays until dismissed, focus going back to the link box.
  await expect(said).toBeVisible();
  await said.getByRole("button", { name: "Dismiss" }).click();
  await expect(said).toHaveCount(0);
  await expect(box).toBeFocused();
});

test("the bar saying what a look-up left out is said again by the next look-up until the box's text changes, and a paste of only a failed link offers no Download", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const said = page.getByRole("status").filter({ hasText: "1 link left out" });
  const lookUp = async () => {
    await box.fill(`http://fixture.test/item/missing\n${magnet}`);
    await box.press("Enter");
    await expect(pasteRow(page, "item/missing")).toContainText("Removed at Fixture site");
    await expect(said).toBeVisible();
  };
  await lookUp();
  await said.getByRole("button", { name: "Dismiss" }).click();
  await expect(said).toHaveCount(0);
  // Said again by the next look-up, until the box's text changes.
  await lookUp();
  // The paste is the failed link alone, which the box shows: its Download has nothing to start.
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeDisabled();
  await box.pressSequentially("x");
  await expect(said).toHaveCount(0);
});

const first = "http://fixture.test/item/file";
const other = "http://fixture.test/item/p001";
const both = "http://fixture.test/item/p002?list=playlist";
const download = (page: Page, tile = "Download") =>
  page.getByRole("button", { name: tile, exact: true, disabled: false });
test.each([
  {
    second: "the same link",
    pasted: first,
    by: "box",
    pressed: "after",
    box: first,
    started: /^Started 1 download/,
  },
  ...[
    { second: "another link", pasted: other, by: "box", pressed: "after" },
    { second: "another link, after the press", pasted: other, by: "box", pressed: "before" },
    { second: "another link into the window", pasted: other, by: "window", pressed: "after" },
    { second: "both links", pasted: `${first} ${other}`, by: "box", pressed: "after" },
  ].map((r) => ({ ...r, box: `${first}\n${other}`, started: /^Downloading 2/ })),
  {
    second: "another link, deleted once the look-up ended",
    pasted: other,
    by: "box",
    pressed: "after deleting it",
    box: `${first}\n${other}`,
    started: /^Started 1 download/,
  },
  {
    second: "a short link to the same video, which the core folds into the first's row",
    link: other,
    pasted: "http://fixture.test/v/p001",
    by: "box",
    pressed: "before",
    box: `${other}\nhttp://fixture.test/v/p001`,
    // The fixture's p001 is small: its download may already have finished when the line is read.
    started: /^(Started 1 download|1 download finished)/,
  },
  {
    second: "another link, after the first's look-up was refused",
    pasted: other,
    by: "box",
    pressed: "before the refusal",
    box: other,
    started: undefined,
  },
])(
  "a tile pressed around a second paste of $second while the first was being looked up starts what the box holds once it is looked up, else says why, looking each link up once",
  async ({ link = first, pasted, by, pressed, box, started }) => {
    const { page } = await journey(browser, "fresh", { everything: true });
    const core = await routeCore(page);
    const refused = pressed === "before the refusal";
    // That link's adds, refused when asked, and the other links'.
    let adds = 0;
    let others = 0;
    if (refused)
      core.refuse(
        (sent) => {
          if (!sent.startsWith('{"method":"add"')) return false;
          if (!sent.includes(link)) {
            others++;
            return false;
          }
          adds++;
          return true;
        },
        { _tag: "invalid", message: "gone", problems: [] },
        { always: true },
      );
    // The first look-up held before its add is asked, when the add is refused, else its add.
    const held = core.hold((sent) =>
      refused ? sent.includes('"light":true') : sent.startsWith('{"method":"add"'),
    );
    await pasteLinks(page, link);
    await expect.poll(() => held.asked).toBeGreaterThan(0);
    if (pressed.startsWith("before")) await download(page).click();
    if (refused) {
      held.release();
      // Said once; a second look-up of the link, which would say it again, is counted below.
      await expect(page.getByText("Nothing added", { exact: true })).toHaveCount(1);
      await expect(linkBox(page)).toBeEditable();
      // A paste after it: once it is looked up, the first link's look-up has run its course.
      await pasteLinks(page, pasted);
      await expect(linkBox(page)).toHaveValue(box);
      await expect.poll(() => others).toBe(1);
      expect(adds).toBe(1);
      return;
    }
    // Pasted before the first look-up answered, into the box or, the tile focused, the window.
    if (by === "box") await pasteLinks(page, pasted);
    else {
      await download(page).focus();
      await page.evaluate((t) => {
        const data = new DataTransfer();
        data.setData("text/plain", t);
        document.activeElement!.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }, pasted);
    }
    await expect(linkBox(page)).toHaveValue(box);
    if (pressed === "after") await download(page).click();
    held.release();
    if (pressed === "after deleting it") {
      await expect(linkBox(page)).toBeEditable();
      await expect(linkBox(page)).toHaveValue(box);
      await linkBox(page).fill(first);
      await download(page).click();
    }
    await expect(page.getByText(started!)).toBeVisible();
  },
);

test("This video, pressed for a video and its playlist before another link was pasted after it, waits while the window holds the other link's look-up but not the video's, and says neither offers it once their paste's own watch has answered", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, both);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await download(page, "This video").click();
  await pasteLinks(page, other);
  await expect(linkBox(page)).toHaveValue(`${both}\n${other}`);
  // As on a loaded machine: the paste's own watch answers late, and the window's watch of every
  // download sends the other link's look-up before the video's.
  const own = core.hold((sent) => sent.includes('"quietLookUp":true') && sent.includes('"add":['));
  const video = core.holdRecord(
    (r) =>
      (r as { _tag?: string })._tag === "task" &&
      JSON.stringify((r as { input?: unknown }).input).includes("p002"),
  );
  held.release();
  await expect.poll(() => own.asked, { message: own.describe() }).toBeGreaterThan(0);
  // The other link's row shows, looked up, the video's not yet.
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up");
  expect(await pasteRow(page, "Fixture p002").count()).toBe(0);
  await expect(page.getByText(/^Nothing started/)).toHaveCount(0);
  own.release();
  video.release();
  await expect(pasteRow(page, "Fixture p002")).toBeVisible();
  await expect(
    page.getByText("Nothing started: these links don't offer that. Try another button."),
  ).toBeVisible();
  await expect(page.getByText(/^(Started|Downloading) /)).toHaveCount(0);
});

test("a Download pressed while its link is looked up starts it though the person went to Done, where it shows once finished", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await download(page).click();
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  held.release();
  await expect(
    page
      .getByRole("rowgroup")
      .filter({ hasText: /^(Today|Yesterday)/ })
      .locator("[role=row][data-key]"),
  ).toHaveCount(1);
});

test("back on Downloads while a pasted link is looked up, the box and its card show it looking; looked up, the box stands for its paste, whose Download starts it without looking it up again", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  const looking = page.getByText(/^Looking up the link/);
  await expect(looking).toBeVisible();
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(looking).toHaveCount(0);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Downloads", exact: true })
    .click();
  await expect(linkBox(page)).toHaveValue(first);
  await expect(looking).toBeVisible();
  held.release();
  await expect(pasteRow(page, "file")).toContainText("Looked up, ready to download");
  await expect(linkBox(page)).toHaveValue(first);
  await download(page).click();
  await expect(page.getByText(/^Started 1 download/)).toBeVisible();
  expect(
    core.requests().filter((r) => r.startsWith('{"method":"add"') && r.includes(first)),
  ).toHaveLength(1);
});

test("several links pasted and looked up while the person is on Done show in their pane once Downloads shows again", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, `${first} ${other}`);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  held.release();
  await core.answered();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Downloads", exact: true })
    .click();
  await expect(page.getByRole("complementary", { name: "Your paste" })).toBeVisible();
});

test("a Download pressed before its looked-up link's paste shows starts once the window has reconnected to the core", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  // The paste's watch held, so the press waits for the paste through the reconnect.
  const watch = (r: string) => r.includes('"offersDownload":true');
  const held = core.holdWatch(watch);
  await pasteLinks(page, first);
  await expect.poll(() => held.asked, { message: held.describe() }).toBeGreaterThan(0);
  await expect(linkBox(page)).toBeEditable();
  await download(page).click();
  // The startup screen takes the bar's place while the window reconnects.
  await linkBox(page).evaluate((box) => {
    const w = window as { boxGone?: boolean };
    new MutationObserver((_, o) => {
      if (box.isConnected) return;
      w.boxGone = true;
      o.disconnect();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await core.drop();
  await expect
    .poll(() => page.evaluate(() => (window as { boxGone?: boolean }).boxGone))
    .toBe(true);
  // Reconnected, the window watches the paste again; then the paste shows.
  await expect.poll(() => core.requests().filter(watch).length).toBe(2);
  held.release();
  await expect(page.getByText(/^Started 1 download/)).toBeVisible();
});

test("Clear, pressed after a Download while the pasted link is looked up, leaves the box empty, starts nothing and clears the paste the look-up made", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await download(page).click();
  await page.getByRole("button", { name: "Clear the box" }).click();
  await expect(linkBox(page)).toHaveValue("");
  held.release();
  const cleared = (r: string) => r.startsWith('{"method":"edit"') && r.includes('"clear":true');
  await expect.poll(() => core.requests().filter(cleared).length).toBe(1);
  await expect(linkBox(page)).toBeEditable();
  await expect(linkBox(page)).toHaveValue("");
  // Nothing started: no Download was sent for it, by the time a later paste is looked up.
  await pasteLinks(page, other);
  await expect(page.getByText("Looked up, ready to download")).toBeVisible();
  expect(
    core.requests().filter((r) => r.startsWith('{"method":"edit"') && r.includes('"accept"')),
  ).toEqual([]);
});

test("a link pasted again after Clear while its first paste was looked up goes into the box, is looked up, and its Download starts it", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked).toBe(1);
  await page.getByRole("button", { name: "Clear the box" }).click();
  await expect(linkBox(page)).toHaveValue("");
  await pasteLinks(page, first);
  await expect(linkBox(page)).toHaveValue(first);
  await expect.poll(() => held.asked).toBe(2);
  held.release();
  await expect(pasteRow(page, "file")).toContainText("Looked up, ready to download");
  await download(page).click();
  await expect(page.getByText(/^Started 1 download/)).toBeVisible();
});

test("a link pasted after Clear, while the cleared link's look-up was still being planned, is the paste, and its Download starts it", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  // The first link's look-up held before it asks for its add.
  let planned = 0;
  const held = core.hold((sent) => sent.includes('"light":true') && planned++ === 0);
  const adds = (url: string) =>
    core.requests().filter((r) => r.startsWith('{"method":"add"') && r.includes(url));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked).toBe(1);
  await page.getByRole("button", { name: "Clear the box" }).click();
  await pasteLinks(page, other);
  await download(page).click();
  await expect.poll(() => adds(other).length).toBe(1);
  held.release();
  await expect(page.getByText(/^Started 1 download/)).toBeVisible();
  expect(adds(first)).toEqual([]);
});

test("a Download pressed while its link's paste is on its way is dropped, saying so, once another window's paste replaces that paste, and the box follows the newer paste", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  // This window hears nothing of its paste until the other window's has replaced it.
  const held = core.holdWatch((r) => r.includes('"offersDownload":true'));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked, { message: held.describe() }).toBeGreaterThan(0);
  await expect(linkBox(page)).toBeEditable();
  await download(page).click();
  const elsewhere = await page.context().newPage();
  await elsewhere.goto(page.url());
  await pasteLinks(elsewhere, other);
  await expect(elsewhere.getByText("Looked up, ready to download")).toBeVisible();
  held.release();
  await expect(
    page.getByText(/^Nothing started: a link pasted in another window replaced/),
  ).toBeVisible();
  await expect(linkBox(page)).toHaveValue(other);
  expect(
    core.requests().filter((r) => r.startsWith('{"method":"edit"') && r.includes('"accept"')),
  ).toEqual([]);
});

test("a link pasted in another window while a cleared look-up hasn't answered fills the empty box once it has", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked).toBe(1);
  await page.getByRole("button", { name: "Clear the box" }).click();
  await expect(linkBox(page)).toHaveValue("");
  const elsewhere = await page.context().newPage();
  await elsewhere.goto(page.url());
  await pasteLinks(elsewhere, other);
  await expect(elsewhere.getByText("Looked up, ready to download")).toBeVisible();
  // This window has heard of the other's paste, while its own cleared look-up is unanswered.
  await core.answered();
  await expect(linkBox(page)).toHaveValue("");
  held.release();
  await expect(linkBox(page)).toHaveValue(other);
});

// Bug: the box and the list of its links grew with every link, so twenty of them pushed Download
// and everything after it out of the window.
test("with twenty links in the link box, Download, Choose first… and the downloads' filters stay in the window, at its default size and its smallest", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  await linkBox(page).fill(
    Array.from({ length: 20 }, (_, i) => `http://fixture.test/item/n${i + 1}`).join("\n"),
  );
  await expect(page.getByText("Download looks up these 20 links and starts them")).toBeVisible();
  for (const width of [1100, 640]) {
    await page.setViewportSize({ width, height: 760 });
    for (const name of ["Download", "Choose first…", "Needs you"])
      await expect(page.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  await a11y("twenty links in the link box");
});

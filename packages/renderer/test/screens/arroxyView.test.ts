// Explore's Arroxy view as a user meets it, on a real core with the fixture
// site's pages, in a window with a stand-in for the desktop app's shell
// (`shell.ts`): the switch beside the address, the rail, Following, channel,
// search and playlist pages, the view's own Back and Forward, and what is
// said when a page can't be read, and what Arroxy has of each row's video.
// Shows: explore.
import { Effect, Stream } from "effect";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, routeCore, useEverything } from "./journey.ts";
import { placedLast } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Size = { width: number; height: number };
const open = async (size?: Size) => {
  const j = await journey(browser, "fresh", { ...size, shell: true });
  await j.page.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(j.page, "show");
  return j;
};
const at = (p: Page, url: string) =>
  p.waitForFunction(
    (u) => document.querySelector<HTMLInputElement>("input[name=address]")?.value === u,
    url,
  );
const visit = async (p: Page, url: string) => {
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill(url);
  await address.press("Enter");
  await at(p, url);
};
const fixture = (path: string) => `http://fixture.test${path}`;

const view = (p: Page) => p.getByRole("group", { name: "View" });
const rail = (p: Page) => p.getByRole("navigation", { name: "Arroxy view" });
const videos = (p: Page) => p.getByRole("list", { name: "Videos", exact: true });
const items = (list: ReturnType<typeof videos>) => list.getByRole("listitem");
const showMore = (p: Page) => p.getByRole("button", { name: "Show more" });
const toolbar = (p: Page) => p.getByRole("toolbar").first();

/** What the window asked of the shell's page so far: each place's tag and each verb. */
type G = {
  standIn: { places: Array<{ _tag: string }>; verbs: Array<{ _tag: string; url?: string }> };
};
const asked = (p: Page) =>
  p.evaluate(() => {
    const s = (globalThis as unknown as G).standIn;
    return { places: s.places.map((q) => q._tag), verbs: s.verbs.map((v) => ({ ...v })) };
  });

/** Records the frames the window sends the core from now on, for `refreshesSent`. */
const watchSent = (p: Page) =>
  p.evaluate(() => {
    const log: Array<string> = [];
    Object.assign(window, { sentFrames: log });
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (d) {
      if (typeof d === "string") log.push(d);
      return send.call(this, d);
    };
  });
/** How many reads of Following that check the channels now the window has sent. */
const refreshesSent = (p: Page) =>
  p.evaluate(
    () =>
      (window as unknown as { sentFrames: Array<string> }).sentFrames.filter((f) =>
        f.includes('"refresh":true'),
      ).length,
  );

/** The link each download the core holds was added from. */
const downloadedLinks = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "task", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{ readonly input?: { readonly url?: string } }>;
        };
        return found.records.map((t) => t.input?.url);
      }),
    ),
  );

type Obj = { readonly [k: string]: any };
/** Does `act` on a connection to the scenario's core, as a user's agent does. */
const onCore = <A>(data: string, act: (c: Obj) => Effect.Effect<A, unknown>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        return yield* act(c as Obj);
      }),
    ),
  );
/** Adds a download of `link` with the profile the fixture's files take: its task's ref. */
const addVia = (data: string, link: string) =>
  onCore(data, (c) =>
    Effect.map(
      c.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: link }],
      }) as Effect.Effect<Obj>,
      (added) => added["tasks"][0]["ref"] as Obj,
    ),
  );
/** Waits until the download `ref` is as `done` wants it, as a watch of it reports: the task then. */
const untilTask = (data: string, ref: Obj, done: (t: Obj) => boolean) =>
  onCore(data, (c) =>
    (c.watch({ of: { _tag: "task", where: {} } }) as Stream.Stream<Obj, unknown>).pipe(
      Stream.filter(
        (e) => e["_tag"] === "record" && e["record"].ref.id === ref["id"] && done(e["record"]),
      ),
      Stream.map((e) => e["record"] as Obj),
      Stream.runHead,
      Effect.map((t) => (t._tag === "Some" ? t.value : undefined)),
    ),
  );
const fetching = (t: Obj) =>
  (t["steps"] as ReadonlyArray<Obj>).some((s) => s["kind"] === "fetch" && s["state"] === "running");

test("on a fixture channel Explore shows the channel's own screen in place of the page, and following it puts it in the rail and in Following, which says when it was checked and checks again when asked", async () => {
  const { page: p, a11y } = await open();
  await visit(p, fixture("/channel/alpha"));
  // The Arroxy view is the default, and the native page is left.
  await expect(view(p).getByRole("button", { name: "Arroxy" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await placedLast(p, "leave");
  await expect(p.getByRole("heading", { level: 2, name: "Channel alpha" })).toBeVisible();
  await expect(p.getByText("@alpha")).toBeVisible();
  await expect(p.getByText("12,300 subscribers")).toBeVisible();
  await expect(items(videos(p))).toHaveCount(12);
  await expect(items(videos(p)).first()).toContainText("Video 1 of alpha");
  // The channel's page shown is named in words: its other pages have no address to open yet.
  await expect(p.locator("header").getByText("Videos", { exact: true })).toBeVisible();
  await expect(p.getByRole("tab")).toHaveCount(0);
  await a11y("a channel's page");

  // Following it keeps the button, and the keyboard's focus on it, as it turns to Unfollow.
  await p.getByRole("button", { name: "Follow channel" }).click();
  const unfollow = p.getByRole("button", { name: "Unfollow channel" });
  await expect(unfollow).toBeFocused();
  await expect(rail(p).getByRole("button", { name: "Channel alpha" })).toBeVisible();
  await watchSent(p);
  await rail(p).getByRole("button", { name: "Following" }).click();
  await expect(p.getByText(/^Checked /)).toBeVisible();
  await expect(items(p.getByRole("list", { name: "Following", exact: true }))).not.toHaveCount(0);
  await expect(rail(p).getByRole("button", { name: "Following" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(await refreshesSent(p)).toBe(0);
  await a11y("Following with videos");
  // At 800×600 the toolbar keeps the address readable (the next journey measures it).
  await p.setViewportSize({ width: 800, height: 600 });
  await expect(view(p).getByRole("button", { name: "Arroxy" })).toBeVisible();
  await p.setViewportSize({ width: 1100, height: 760 });
  // Refresh asks the core to check the channels now.
  await p.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(() => refreshesSent(p)).toBe(1);
  await expect(p.getByText(/^Checked /)).toBeVisible();

  // The channel in the rail opens its screen and is marked as the one shown; its button now unfollows.
  const channel = rail(p).getByRole("button", { name: "Channel alpha" });
  await channel.click();
  await expect(channel).toHaveAttribute("aria-current", "page");
  await p.getByRole("button", { name: "Unfollow channel" }).click();
  await p.getByRole("button", { name: "Follow channel" }).waitFor();
  await expect(rail(p).getByRole("button", { name: "Channel alpha" })).toHaveCount(0);
  await rail(p).getByRole("button", { name: "Following" }).click();
  await p.getByText("Follow channels to see their new videos here").waitFor();
});

test("at 800×600 Explore's toolbar keeps the address wide enough to read beside the navigation buttons, and every other control on one line below", async () => {
  const { page: p } = await open({ width: 800, height: 600 });
  await visit(p, fixture("/channel/alpha"));
  await p.getByRole("heading", { level: 2, name: "Channel alpha" }).waitFor();
  const bar = toolbar(p);
  const edge = await bar.evaluate(
    (b) => b.getBoundingClientRect().right - parseFloat(getComputedStyle(b).paddingRight),
  );
  const boxes = await bar.evaluate((b) =>
    [...b.querySelectorAll("button, input")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.getAttribute("aria-label") ?? el.textContent,
        mid: r.y + r.height / 2,
        right: r.right,
        width: r.width,
      };
    }),
  );
  // Two lines: the navigation buttons and the address, wide enough to read, then the rest of the
  // controls on one line below, all inside the window.
  const addr = boxes.findIndex((b) => b.name?.startsWith("Address"));
  const first = boxes.slice(0, addr + 1);
  const rest = boxes.slice(addr + 1);
  expect(first.filter((b) => Math.abs(b.mid - first[0]!.mid) > 4).map((b) => b.name)).toEqual([]);
  expect(rest.filter((b) => Math.abs(b.mid - rest[0]!.mid) > 4).map((b) => b.name)).toEqual([]);
  expect(rest[0]!.mid).toBeGreaterThan(first[0]!.mid + 20);
  expect(boxes.filter((b) => b.right > edge).map((b) => b.name)).toEqual([]);
  expect(boxes[addr]!.width).toBeGreaterThan(350);
});

test("with nothing followed Following says what to do and the rail's search says it isn't available yet; a search address typed in the bar opens results that Show more reads 12 at a time", async () => {
  const { page: p, a11y } = await open();
  await visit(p, fixture("/channel/alpha"));
  await p.getByRole("heading", { level: 2, name: "Channel alpha" }).waitFor();
  await p.getByRole("button", { name: "Home" }).click();
  await p.getByRole("menuitem", { name: "Following" }).click();
  await p.getByText("Follow channels to see their new videos here").waitFor();
  const search = rail(p).getByRole("searchbox", { name: "Search" });
  await expect(search).toBeDisabled();
  await expect(rail(p).getByText("Search isn't available here yet")).toBeVisible();
  await a11y("Following with nothing followed");
  await visit(p, fixture("/results?q=jazz"));
  await p.getByRole("heading", { level: 2, name: "Results for “jazz”" }).waitFor();
  await expect(p.getByText("About 30 results")).toBeVisible();
  const results = p.getByRole("list", { name: "Results", exact: true });
  await expect(items(results)).toHaveCount(12);
  await a11y("search results");
  await visit(p, fixture("/results?q=blues"));
  await expect(items(results)).toHaveCount(12);
  await showMore(p).click();
  await expect(items(results)).toHaveCount(24);
  await showMore(p).click();
  await expect(items(results)).toHaveCount(30);
  await expect(showMore(p)).toHaveCount(0);
});

test("a playlist shows its header and every video, whose channel opens in the Arroxy view", async () => {
  const { page: p, a11y } = await open();
  await visit(p, fixture("/list/mix"));
  await p.getByRole("heading", { level: 2, name: "Playlist mix" }).waitFor();
  await expect(p.getByText("6 videos", { exact: true })).toBeVisible();
  await expect(items(videos(p))).toHaveCount(6);
  await expect(showMore(p)).toHaveCount(0);
  await a11y("a playlist's page");
  await p.getByRole("button", { name: "Channel mix" }).first().click();
  await at(p, fixture("/channel/mix"));
  await p.getByRole("heading", { level: 2, name: "Channel mix" }).waitFor();
});

test("browsing in the Arroxy view asks the shell for no page, Back and Forward move over the view's own places, and flipping to the Original loads the page at the view's address", async () => {
  const { page: p } = await open();
  const back = toolbar(p).getByRole("button", { name: "Back", exact: true });
  const forward = toolbar(p).getByRole("button", { name: "Forward", exact: true });
  // Explore opened on the search engine's page, which asked nothing of the shell.
  expect((await asked(p)).verbs).toEqual([]);
  await visit(p, fixture("/list/mix"));
  await p.getByRole("heading", { level: 2, name: "Playlist mix" }).waitFor();
  await placedLast(p, "leave");
  const shown = (await asked(p)).places.length;
  await expect(back).toBeDisabled();
  await visit(p, fixture("/channel/alpha"));
  await showMore(p).click();
  await expect(items(videos(p))).toHaveCount(24);
  await visit(p, fixture("/list/mix"));
  await p.getByRole("button", { name: "Channel mix" }).first().click();
  await at(p, fixture("/channel/mix"));
  await rail(p).getByRole("button", { name: "Following" }).click();
  await p.getByText("Follow channels to see their new videos here").waitFor();
  await toolbar(p).getByRole("button", { name: "Reload" }).click();

  // Back and Forward walk the places, each at its own address.
  await back.click();
  await at(p, fixture("/channel/mix"));
  await p.getByRole("heading", { level: 2, name: "Channel mix" }).waitFor();
  await back.click();
  await at(p, fixture("/list/mix"));
  await back.click();
  await at(p, fixture("/channel/alpha"));
  await forward.click();
  await at(p, fixture("/list/mix"));
  await expect(forward).toBeEnabled();

  // All of it without the shell's page being shown, sent anywhere or reloaded.
  expect(await asked(p)).toMatchObject({ verbs: [] });
  expect((await asked(p)).places).toHaveLength(shown);

  // The Original loads the page, once, at the address the view is at, and Back is the page's own.
  await view(p).getByRole("button", { name: "Original" }).click();
  await placedLast(p, "show");
  const flipped = await asked(p);
  expect(flipped.places.slice(shown)).toEqual(["show"]);
  expect(flipped.verbs).toEqual([{ _tag: "go", url: fixture("/list/mix") }]);
  await expect(back).toBeEnabled();
  await back.click();
  expect((await asked(p)).verbs.map((v) => v._tag)).toEqual(["go", "back"]);
});

test("the switch flips between the views at the same address, is disabled where the core has no Arroxy view, and the choice is kept for the next start", async () => {
  const { page: p, a11y } = await open();
  // Explore opens on the search engine's page, which has no Arroxy view.
  const none = p.getByRole("group", { name: "No Arroxy view of this page" });
  await expect(none.getByRole("button", { name: "Original" })).toBeDisabled();
  await expect(none.getByRole("button", { name: "Arroxy" })).toBeDisabled();
  await a11y("the switch disabled");
  await visit(p, fixture("/channel/alpha"));
  await expect(view(p).getByRole("button", { name: "Arroxy" })).toBeEnabled();
  await p.getByRole("heading", { level: 2, name: "Channel alpha" }).waitFor();
  await a11y("the switch enabled");

  await view(p).getByRole("button", { name: "Original" }).click();
  await placedLast(p, "show");
  await expect(p.getByRole("heading", { level: 2, name: "Channel alpha" })).toHaveCount(0);
  expect(await p.getByRole("textbox", { name: "Address" }).inputValue()).toBe(
    fixture("/channel/alpha"),
  );
  await view(p).getByRole("button", { name: "Arroxy" }).click();
  await placedLast(p, "leave");
  await p.getByRole("heading", { level: 2, name: "Channel alpha" }).waitFor();
  // The shell's page was sent to the channel once, by the flip to the Original.
  expect((await asked(p)).verbs).toEqual([{ _tag: "go", url: fixture("/channel/alpha") }]);

  // Original, then a new start of the window: the choice stands.
  await view(p).getByRole("button", { name: "Original" }).click();
  await p.reload();
  await p.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(p, "show");
  await visit(p, fixture("/channel/beta"));
  await expect(view(p).getByRole("button", { name: "Original" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(p.getByRole("heading", { level: 2, name: "Channel beta" })).toHaveCount(0);
});

test("a row's menu downloads that video, copies its link and opens it in the Original", async () => {
  const j = await journey(browser, "fresh", {
    shell: true,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const p = j.page;
  await p.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(p, "show");
  await visit(p, fixture("/channel/alpha"));
  await expect(items(videos(p))).toHaveCount(12);
  const menu = (n: number) =>
    p.getByRole("button", { name: `Actions for Video ${n} of alpha`, exact: true });
  await menu(1).click();
  await p.getByRole("menuitem", { name: "Copy link" }).click();
  await p.getByText("Copied the link.").waitFor();
  expect(await p.evaluate(() => navigator.clipboard.readText())).toBe(fixture("/item/alpha-0"));
  await menu(2).click();
  await p.getByRole("menuitem", { name: "Download" }).click();
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await expect(p.locator("[role=row][data-key]")).toHaveCount(1);
  // Explore's sign-ins reached the core first, as for the toolbar's Download.
  expect((await asked(p)).verbs.map((v) => v._tag)).toEqual(["push"]);
  // The second video, and no other.
  expect(await downloadedLinks(j.scenario.data)).toEqual([fixture("/item/alpha-1")]);
  await p.getByRole("button", { name: "Explore" }).first().click();
  await expect(items(videos(p))).toHaveCount(12);
  await menu(3).click();
  await p.getByRole("menuitem", { name: "Open in Original" }).click();
  await at(p, fixture("/item/alpha-2"));
  await expect(view(p).getByRole("button", { name: "Original" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await placedLast(p, "show");
  // Back from the video returns to the channel's place in the view, and asks the shell for nothing.
  await toolbar(p).getByRole("button", { name: "Back", exact: true }).click();
  await expect(view(p).getByRole("button", { name: "Arroxy" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(items(videos(p))).toHaveCount(12);
  await at(p, fixture("/channel/alpha"));
  expect((await asked(p)).verbs.map((v) => v._tag)).toEqual(["push", "go"]);
});

test("a page that is gone says so in the site's own words, with Open in Original", async () => {
  const { page: p, a11y } = await open();
  await visit(p, fixture("/channel/gone"));
  const bar = p.getByRole("status").filter({ hasText: "This channel does not exist." });
  await bar.waitFor();
  expect(await items(videos(p)).count()).toBe(0);
  await a11y("a problem bar");
  await bar.getByRole("button", { name: "Open in Original" }).click();
  await placedLast(p, "show");
  await expect(view(p).getByRole("button", { name: "Original" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

/** The window with the core's answers routed through the test, so one can be held back. */
const openRouted = async () => {
  const j = await journey(browser, "fresh", { shell: true });
  const core = await routeCore(j.page);
  await j.page.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(j.page, "show");
  return { ...j, core };
};
// The read of a page, not the question whether it has a view.
const readOf = (path: string) => (payload: string) =>
  payload.includes("site_page") && payload.includes(path) && !payload.includes("recognize");
const recognitionOf = (path: string) => (payload: string) =>
  payload.includes("site_page") && payload.includes(path) && payload.includes("recognize");

test("Show more on a page reads that page's rows, though another page's read answered late after Back", async () => {
  const { page: p, core } = await openRouted();
  await visit(p, fixture("/channel/alpha"));
  await expect(items(videos(p))).toHaveCount(12);
  // Beta's read is on its way when the person goes Back to alpha.
  const held = core.hold(readOf("channel/beta"));
  await visit(p, fixture("/channel/beta"));
  await toolbar(p).getByRole("button", { name: "Back", exact: true }).click();
  await at(p, fixture("/channel/alpha"));
  await expect(showMore(p)).toBeEnabled();
  // Beta's answer has come and is held: it is let through only after alpha's page is back.
  await expect.poll(() => held.describe()).toMatch(/[1-9]\d* frames held/);
  held.release();
  await showMore(p).click();
  await expect(items(videos(p))).toHaveCount(24);
  await expect(p.getByText("Video 13 of alpha")).toBeVisible();
  await expect(p.getByText("of beta")).toHaveCount(0);
});

test("an address typed while the view is asked about an earlier one opens only the later, and the choice made meanwhile decides where the earlier opens", async () => {
  const { page: p, core } = await openRouted();
  await visit(p, fixture("/channel/alpha"));
  await p.getByRole("heading", { level: 2, name: "Channel alpha" }).waitFor();
  // The playlist's answer is slow: the channel typed after it shows, and the playlist never does.
  const held = core.hold(recognitionOf("list/mix"));
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill(fixture("/list/mix"));
  await address.press("Enter");
  await visit(p, fixture("/channel/beta"));
  await p.getByRole("heading", { level: 2, name: "Channel beta" }).waitFor();
  held.release();
  await p.getByRole("heading", { level: 2, name: "Channel beta" }).waitFor();
  await expect(p.getByRole("heading", { level: 2, name: "Playlist mix" })).toHaveCount(0);
  expect(await address.inputValue()).toBe(fixture("/channel/beta"));
  expect((await asked(p)).verbs).toEqual([]);

  // A place the person chose while an answer is pending stays: a playlist's channel opened meanwhile.
  await visit(p, fixture("/list/mix"));
  await p.getByRole("heading", { level: 2, name: "Playlist mix" }).waitFor();
  const slow = core.hold(recognitionOf("channel/alpha"));
  await address.fill(fixture("/channel/alpha"));
  await address.press("Enter");
  await p.getByRole("button", { name: "Channel mix" }).first().click();
  await at(p, fixture("/channel/mix"));
  await p.getByRole("heading", { level: 2, name: "Channel mix" }).waitFor();
  slow.release();
  // The answer for alpha came before beta's, and Back from beta shows the channel opened, not alpha.
  await visit(p, fixture("/channel/beta"));
  await p.getByRole("heading", { level: 2, name: "Channel beta" }).waitFor();
  await toolbar(p).getByRole("button", { name: "Back", exact: true }).click();
  await at(p, fixture("/channel/mix"));

  // Flipped to the Original while an answer is pending, the flip is the newest thing asked for: it opens nowhere.
  const again = core.hold(recognitionOf("list/mix"));
  await address.fill(fixture("/list/mix"));
  await address.press("Enter");
  await view(p).getByRole("button", { name: "Original" }).click();
  await placedLast(p, "show");
  again.release();
  await expect
    .poll(async () => (await asked(p)).verbs.map((v) => v.url))
    .toEqual([fixture("/channel/mix")]);
  await expect(p.getByRole("heading", { level: 2, name: "Playlist mix" })).toHaveCount(0);
});

test("while the view shows, Alt+Left, Alt+Right, F5 and the mouse's back and forward buttons act on its places as on a page, and a text field keeps its keys", async () => {
  const j = await journey(browser, "fresh", { shell: true, platform: "Linux x86_64" });
  const p = j.page;
  await p.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(p, "show");
  await visit(p, fixture("/list/mix"));
  await p.getByRole("heading", { level: 2, name: "Playlist mix" }).waitFor();
  await visit(p, fixture("/channel/alpha"));
  await p.getByRole("heading", { level: 2, name: "Channel alpha" }).waitFor();
  await rail(p).getByRole("button", { name: "Following" }).click();
  await p.getByText("Follow channels to see their new videos here").waitFor();
  await p.keyboard.press("Alt+ArrowLeft");
  await at(p, fixture("/channel/alpha"));
  await p.keyboard.press("Alt+ArrowLeft");
  await at(p, fixture("/list/mix"));
  await p.keyboard.press("Alt+ArrowRight");
  await at(p, fixture("/channel/alpha"));
  const press = (button: number) =>
    p.evaluate(
      (b) => document.body.dispatchEvent(new MouseEvent("mouseup", { button: b, bubbles: true })),
      button,
    );
  await press(3);
  await at(p, fixture("/list/mix"));
  await press(4);
  await at(p, fixture("/channel/alpha"));
  // F5 reads the page again.
  await watchSent(p);
  const reads = () =>
    p.evaluate(
      () =>
        (window as unknown as { sentFrames: Array<string> }).sentFrames.filter(
          (f) => f.includes("site_page") && !f.includes("recognize"),
        ).length,
    );
  await p.keyboard.press("F5");
  await expect.poll(reads).toBe(1);
  // In the address field the keys are the field's own.
  const field = p.getByRole("textbox", { name: "Address" });
  await field.focus();
  await p.keyboard.press("Alt+ArrowLeft");
  await p.keyboard.press("F5");
  expect(await reads()).toBe(1);
  await at(p, fixture("/channel/alpha"));
  // Behind a dialog, or with focus in another part of the window, they are not Explore's.
  await toolbar(p)
    .getByRole("button", { name: /^Profile: .*Switch profile$/ })
    .click();
  const picker = p.getByRole("dialog", { name: "Profile for this download" });
  // The popup takes focus in the frame that first paints it; a key pressed before that goes to its
  // trigger, in Explore's toolbar.
  await expect(picker).toBeFocused();
  await p.keyboard.press("Alt+ArrowLeft");
  await p.keyboard.press("F5");
  await p.keyboard.press("Escape");
  await picker.waitFor({ state: "detached" });
  await p.getByRole("button", { name: "Settings" }).first().focus();
  await p.keyboard.press("Alt+ArrowLeft");
  await p.keyboard.press("F5");
  await at(p, fixture("/channel/alpha"));
  // Outside the field F5 reads the page again, once, and Alt+Left goes on to the playlist, whose own read
  // comes after the others: so the count says none of the keys above read anything.
  await p.getByRole("heading", { level: 2, name: "Channel alpha" }).click();
  await p.keyboard.press("F5");
  await p.keyboard.press("Alt+ArrowLeft");
  await p.getByRole("heading", { level: 2, name: "Playlist mix" }).waitFor();
  expect(await reads()).toBe(3);
  // None of it reached the shell's page.
  expect((await asked(p)).verbs).toEqual([]);

  // From a page the view opened in the Original, Back, by key or mouse, returns to the view as the toolbar's does.
  await p.keyboard.press("Alt+ArrowRight");
  await at(p, fixture("/channel/alpha"));
  const toVideo = async (n: number) => {
    await p.getByRole("button", { name: `Actions for Video ${n} of alpha`, exact: true }).click();
    await p.getByRole("menuitem", { name: "Open in Original" }).click();
    await at(p, fixture(`/item/alpha-${n - 1}`));
  };
  await toVideo(2);
  await p.keyboard.press("Alt+ArrowLeft");
  await expect(view(p).getByRole("button", { name: "Arroxy" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await at(p, fixture("/channel/alpha"));
  await toVideo(3);
  await press(3);
  await expect(view(p).getByRole("button", { name: "Arroxy" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await at(p, fixture("/channel/alpha"));
  expect((await asked(p)).verbs.map((v) => v._tag)).toEqual(["go", "go"]);
});

test("the rail lists the followed channels with the newest upload first, whichever was followed first", async () => {
  const { page: p } = await open();
  // Alpha's videos are days old and newcomer's are hours old; alpha is followed first.
  for (const id of ["alpha", "newcomer"]) {
    await visit(p, fixture(`/channel/${id}`));
    await p.getByRole("heading", { level: 2, name: `Channel ${id}` }).waitFor();
    await p.getByRole("button", { name: "Follow channel" }).click();
    await p.getByRole("button", { name: "Unfollow channel" }).waitFor();
  }
  // Following checks the channels, which tells the core when each last put a video up.
  await rail(p).getByRole("button", { name: "Following" }).click();
  await expect(p.getByText(/^Checked /)).toBeVisible();
  await expect(rail(p).getByRole("listitem")).toHaveText(["Channel newcomer", "Channel alpha"]);
});

test("the address keeps at least 350 px at every toolbar width, the controls wrapping below it instead", async () => {
  const { page: p } = await open();
  const bar = toolbar(p);
  // The toolbar is the window's width less the sidebar's.
  const width = async () => (await bar.boundingBox())!.width;
  const sidebar = 1100 - (await width());
  for (const target of [705, 760, 800, 1100]) {
    await p.setViewportSize({ width: Math.round(target + sidebar), height: 700 });
    await expect.poll(async () => Math.abs((await width()) - target)).toBeLessThan(2);
    const address = p.getByRole("textbox", { name: /^Address/ });
    const box = (await address.boundingBox())!;
    expect(box.width, `the address at a toolbar ${target} px wide`).toBeGreaterThanOrEqual(350);
    expect(box.x + box.width).toBeLessThanOrEqual(target + sidebar);
  }
});

test("a late answer to Show more, from before the person left the page and came back, adds no rows twice", async () => {
  const { page: p, core } = await openRouted();
  await visit(p, fixture("/channel/alpha"));
  await expect(items(videos(p))).toHaveCount(12);
  // The first Show more's answer is held.
  let first = true;
  const held = core.hold(
    (payload) =>
      payload.includes("site_page_row") && payload.includes("after") && first && !(first = false),
  );
  await showMore(p).click();
  await visit(p, fixture("/channel/beta"));
  await p.getByRole("heading", { level: 2, name: "Channel beta" }).waitFor();
  await toolbar(p).getByRole("button", { name: "Back", exact: true }).click();
  await at(p, fixture("/channel/alpha"));
  await expect(items(videos(p))).toHaveCount(12);
  await showMore(p).click();
  await expect(items(videos(p))).toHaveCount(24);
  await expect.poll(() => held.describe()).toMatch(/[1-9]\d* frames held/);
  // The old answer, rows 13 to 24 again, comes now: the next Show more shows rows 25 to 36 after the 24.
  held.release();
  await showMore(p).click();
  await expect(p.getByText("Video 36 of alpha")).toBeVisible();
  await expect(items(videos(p))).toHaveCount(36);
  await expect(p.getByText("Video 13 of alpha")).toHaveCount(1);
});

test("a channel's rows say what Arroxy has of each video: Have it, Downloading, In line or Paused, and nothing for the rest; a row's own Download says In line once the core has looked it up, with nothing asked, the rows Show more read staying shown while they are read again", async () => {
  const j = await journey(browser, "fresh", { shell: true });
  const p = j.page;
  const core = await routeCore(p);
  await p.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(p, "show");
  const data = j.scenario.data;
  await useEverything(data);
  // One download at a time: a stalled one holds the slot, so the next waits its turn.
  await onCore(
    data,
    (c) =>
      c.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "slots.network" }, patch: { value: 1 } }],
      }) as Effect.Effect<unknown>,
  );
  const have = await addVia(data, fixture("/item/watch-2"));
  await onCore(data, (c) => c.call("wait", { ref: have }) as Effect.Effect<unknown>);
  await j.scenario.pull("stall", "watch-3");
  const going = await addVia(data, fixture("/item/watch-3"));
  await untilTask(data, going, fetching);
  const paused = await addVia(data, fixture("/item/watch-4"));
  const held = await untilTask(
    data,
    paused,
    (t) =>
      t["item"] !== undefined &&
      (t["actions"] as ReadonlyArray<Obj>).some((a) => a["code"] === "pause"),
  );
  const pause = (held!["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "pause")!;
  await onCore(data, (c) => {
    const { _tag, ...payload } = pause["call"];
    return c.call(_tag, payload) as Effect.Effect<unknown>;
  });
  await untilTask(data, paused, (t) => t["state"]["wait"]?.["_tag"] === "paused");

  await visit(p, fixture("/channel/watch"));
  const rows = items(videos(p));
  await expect(rows).toHaveCount(12);
  const marks = ["Have it", "Downloading", "In line", "Paused"];
  const markOf = async (n: number) => {
    const text = (await rows.nth(n).textContent()) ?? "";
    return marks.filter((m) => text.includes(m));
  };
  await expect(rows.nth(3)).toContainText("Downloading");
  expect(await markOf(0)).toEqual([]);
  expect(await markOf(1)).toEqual([]);
  expect(await markOf(2)).toEqual(["Have it"]);
  expect(await markOf(3)).toEqual(["Downloading"]);
  expect(await markOf(4)).toEqual(["Paused"]);
  expect(await markOf(5)).toEqual([]);

  await showMore(p).click();
  await expect(rows).toHaveCount(24);
  // The read again after the Download waits, to see what shows meanwhile.
  const reread = core.hold((sent) => sent.includes('"site_page'));
  await p.getByRole("button", { name: "Actions for Video 14 of watch", exact: true }).click();
  await p.getByRole("menuitem", { name: "Download" }).click();
  await expect.poll(() => reread.asked).toBeGreaterThan(0);
  await expect(rows).toHaveCount(24);
  await expect(showMore(p)).toBeVisible();
  expect(await markOf(13)).toEqual([]);
  reread.release();
  await expect(rows.nth(13)).toContainText("In line");
  expect(await markOf(13)).toEqual(["In line"]);
  await expect(rows).toHaveCount(24);
  expect(await markOf(3)).toEqual(["Downloading"]);
});

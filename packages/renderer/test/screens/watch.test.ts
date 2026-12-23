// Explore's Watch screen as a user meets it, on a real core with the fixture
// site's pages, in a window with a stand-in for the desktop app's shell
// (`shell.ts`): a video opened from a list shows what its page says at once,
// then the player of its look-up, with the qualities and captions the core
// gives; Download from it downloads that video; leaving removes the look-up;
// a look-up that fails says why. The fixture's media is no picture a browser
// decodes, and on a loaded Linux runner a player given it has failed a second
// after a quality switch, before a chapter's seek: so the player's reads of it
// come back empty, and the player is checked up to its manifest, tracks,
// captions and seeking;
// a video the core won't play says the core's reason, with Try again and
// Download still there.
// Shows: explore.
import { Effect, Stream } from "effect";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, routeCore } from "./journey.ts";
import { placedLast } from "./shell.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Size = { width: number; height: number };
const open = async (size?: Size) => {
  const j = await journey(browser, "fresh", { ...size, shell: true });
  const core = await routeCore(j.page);
  // The player's reads of the media come back empty, so no byte reaches the decoder.
  await j.page.route("**/core/play/*/media/*", (r) => r.fulfill({ status: 200, body: "" }));
  await j.page.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(j.page, "show");
  return { ...j, core };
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
const player = (p: Page) => p.getByRole("group", { name: "Video player" });
const download = (p: Page) => p.getByRole("region", { name: "Download options" });

type Obj = { readonly [k: string]: any };
/**
 * Waits until the core's quiet look-ups, each task's id with its link, are
 * as `until` wants them, as a watch of them reports, and answers them.
 */
const lookUps = (data: string, until: (held: ReadonlyMap<string, string>) => boolean) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const held = new Map<string, string>();
        let live = false;
        yield* c.watch({ of: { _tag: "task", where: { quietLookUp: true } } } as never).pipe(
          Stream.takeUntil((e) => {
            const ev = e as Obj;
            if (ev["_tag"] === "reset") held.clear();
            if (ev["_tag"] === "record") held.set(ev["record"].ref.id, ev["record"].input?.url);
            if (ev["_tag"] === "left") held.delete(ev["ref"].id);
            if (ev["_tag"] === "live") live = true;
            return live && until(held);
          }),
          Stream.runDrain,
        );
        return held;
      }),
    ),
  );
/** Waits until the core's quiet look-ups are, by link, `links`. */
const lookUpsBecome = (data: string, links: ReadonlyArray<string>) =>
  lookUps(data, (held) => [...held.values()].sort().join(" ") === [...links].sort().join(" "));
/**
 * Waits until no download the core holds is still on its way, as a watch of
 * them reports, and answers each one's link and how it ended: its state, or
 * for one that failed its failure's code, or `removed` for one removed first.
 */
const downloadsEnd = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const held = new Map<string, readonly [string, string]>();
        let live = false;
        const going = ["queued", "active"];
        yield* c.watch({ of: { _tag: "task", where: {} } } as never).pipe(
          Stream.takeUntil((e) => {
            const ev = e as Obj;
            if (ev["_tag"] === "reset") held.clear();
            if (ev["_tag"] === "record" && ev["record"].quietLookUp !== true)
              held.set(ev["record"].ref.id, [
                ev["record"].input?.url,
                ev["record"].state.failure?.code ?? ev["record"].state._tag,
              ]);
            const was = ev["_tag"] === "left" ? held.get(ev["ref"].id) : undefined;
            if (was) held.set(ev["ref"].id, [was[0], "removed"]);
            if (ev["_tag"] === "live") live = true;
            return (
              live && held.size > 0 && [...held.values()].every(([, st]) => !going.includes(st))
            );
          }),
          Stream.runDrain,
        );
        return [...held.values()];
      }),
    ),
  );
/** Every task the core holds, as `find` gives them. */
const tasksOf = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "task", where: {} } } as never)) as Obj;
        return found["records"] as ReadonlyArray<Obj>;
      }),
    ),
  );

test("a video opened from a list shows its page at once, then its look-up's player with the core's qualities and captions, whose chapters move it, and its Download downloads that video with the player kept, and goes on after the screen is left", async () => {
  const { page: p, a11y, core, scenario } = await open();
  await visit(p, fixture("/channel/watch"));
  await p.getByRole("button", { name: "Video 1 of watch", exact: true }).waitFor();
  // The look-up's answer is held, so the screen is seen while it runs.
  const held = core.hold((payload) => payload.includes('"holder":"watch"'));
  await p.getByRole("button", { name: "Video 1 of watch", exact: true }).click();
  await at(p, fixture("/item/watch-0"));
  await expect(p.getByRole("heading", { level: 2, name: "Video 1 of watch" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Channel watch" }).first()).toBeVisible();
  await expect(p.getByText("48,213 views")).toBeVisible();
  await expect(p.getByText("Nov 1, 2026")).toBeVisible();
  await expect(p.getByRole("button", { name: "Follow channel" })).toBeVisible();
  const chapters = p.getByRole("region", { name: "Chapters" }).getByRole("listitem");
  await expect(chapters).toHaveText([/0:00\s*Intro/, /0:20\s*Workshop/, /1:30\s*Outro/]);
  const related = p.getByRole("list", { name: "Related videos" }).getByRole("listitem");
  await expect(related).toHaveCount(4);
  await expect(player(p).getByRole("status")).toHaveText("Getting the video…");
  await a11y("a video's page while its look-up runs");
  held.release();
  // Once looked up it plays through the core: the qualities are the video's heights.
  const quality = player(p).getByRole("button", { name: "Quality: Auto" });
  await expect(quality).toBeEnabled();
  await quality.click();
  await expect(p.getByRole("menuitemradio")).toHaveText(["Auto", "1080p", "720p"]);
  await a11y("the quality menu");
  await p.getByRole("menuitemradio", { name: "720p" }).click();
  await expect(player(p).getByRole("button", { name: "Quality: 720p" })).toBeVisible();
  // The captions are the core's, its own label telling the automatic ones.
  await player(p).getByRole("button", { name: "Captions: Off" }).click();
  await expect(p.getByRole("menuitemradio")).toHaveText([
    "Off",
    "English",
    "English (auto-generated)",
  ]);
  await p.getByRole("menuitemradio", { name: "English (auto-generated)" }).click();
  await expect(
    player(p).getByRole("button", { name: "Captions: English (auto-generated)" }),
  ).toBeVisible();
  await a11y("the player");
  // A chapter moves the player to its start.
  await p
    .getByRole("region", { name: "Chapters" })
    .getByRole("button", { name: /Workshop/ })
    .click();
  await p.waitForFunction(() => document.querySelector("video")?.currentTime === 20);

  // Download from the screen, as the paste's own row sends it.
  const get = download(p).getByRole("button", { name: "Download this video", exact: true });
  await expect(get).toBeEnabled();
  await get.click();
  await expect(download(p).getByText("Looked up, ready to download")).toHaveCount(0);
  // The look-up itself is downloaded, as the paste's Download sends it: one task, of this video.
  expect(
    (await tasksOf(scenario.data)).map((t) => [t["input"]?.["url"], t["quietLookUp"] ?? false]),
  ).toEqual([[fixture("/item/watch-0"), false]]);
  // What plays stays: the player and its choices are still there.
  await expect(player(p).getByRole("button", { name: "Quality: 720p" })).toBeVisible();
  // Leaving the screen at once leaves the download to finish: only a look-up nothing covered goes.
  await p
    .getByRole("navigation", { name: "Arroxy view" })
    .getByRole("button", { name: "Following" })
    .click();
  // It runs to its end, which here is the join of picture and sound: the window's core has no
  // FFmpeg to join them with.
  expect(await downloadsEnd(scenario.data)).toEqual([
    [fixture("/item/watch-0"), "no_tool_for_platform"],
  ]);
});

test("leaving a video's Watch screen removes its look-up, coming back looks it up again, and a look-up that fails or a play the core refuses says why in the player's place, the refusal with Try again", async () => {
  const { page: p, a11y, core, scenario } = await open();
  // The channel's second video isn't served: its look-up fails, worded as any task's.
  await visit(p, fixture("/item/watch-1"));
  await p.getByRole("heading", { level: 2, name: "Video 2 of watch" }).waitFor();
  const failed = player(p).getByRole("alert");
  await expect(failed).toContainText("Removed at Fixture site");
  await expect(player(p).getByText("Getting the video…")).toHaveCount(0);
  await a11y("a look-up that failed");
  // Another video replaces it.
  await visit(p, fixture("/item/watch-0"));
  await expect(player(p).getByRole("button", { name: "Quality: Auto" })).toBeEnabled();
  await lookUpsBecome(scenario.data, [fixture("/item/watch-0")]);
  // Leaving for Following removes the look-up; Back shows the video again, looked up afresh.
  await p
    .getByRole("navigation", { name: "Arroxy view" })
    .getByRole("button", { name: "Following" })
    .click();
  await p.getByText("Follow channels to see their new videos here").waitFor();
  await lookUpsBecome(scenario.data, []);
  await p.getByRole("toolbar").first().getByRole("button", { name: "Back", exact: true }).click();
  await at(p, fixture("/item/watch-0"));
  await expect(player(p).getByRole("button", { name: "Quality: Auto" })).toBeEnabled();
  await lookUpsBecome(scenario.data, [fixture("/item/watch-0")]);
  // So does flipping to the Original.
  await p.getByRole("group", { name: "View" }).getByRole("button", { name: "Original" }).click();
  await placedLast(p, "show");
  await lookUpsBecome(scenario.data, []);
  // A file Arroxy has no player for says why in the player's place, in the core's reason, its Download beside it.
  await p.getByRole("group", { name: "View" }).getByRole("button", { name: "Arroxy" }).click();
  await visit(p, fixture("/item/file"));
  const why = player(p).getByRole("status");
  await expect(why).toHaveText("Arroxy has no format of this video that it can play here");
  // Try again asks the core again, which decides again: its answer, held, is waited for.
  const again = core.hold((payload) => payload.includes('"play":true'));
  await player(p).getByRole("button", { name: "Try again" }).click();
  await expect(why).toHaveText("Getting the video…");
  again.release();
  await expect(why).toHaveText("Arroxy has no format of this video that it can play here");
  // A plain file, no video: its Download names no kind.
  await expect(download(p).getByRole("button", { name: "Download", exact: true })).toBeEnabled();
  await a11y("a video Arroxy can't play");
});

test("the Watch screen keeps its player through a page read that fails, through full screen with its menus, looks the video up again in a new session, and the toolbar's Download downloads that look-up", async () => {
  const { page: p, a11y, core, scenario } = await open();
  await visit(p, fixture("/item/watch-0"));
  await expect(player(p).getByRole("button", { name: "Quality: Auto" })).toBeEnabled();
  await player(p).getByRole("button", { name: "Quality: Auto" }).click();
  await p.getByRole("menuitemradio", { name: "720p" }).click();
  const kept = player(p).getByRole("button", { name: "Quality: 720p" });
  await expect(kept).toBeVisible();
  // Reload reads the page again; a read that fails says so above, and the player plays on.
  const refused = core.refuse(
    (payload) => payload.includes("site_page") && !payload.includes("recognize"),
    { _tag: "Unavailable", message: "no route" },
  );
  await p.getByRole("toolbar").first().getByRole("button", { name: "Reload" }).click();
  await refused.refused;
  await expect(p.getByRole("alert").filter({ hasText: "couldn't reach the site" })).toBeVisible();
  await expect(p.getByRole("heading", { level: 2, name: "Video 1 of watch" })).toBeVisible();
  await expect(kept).toBeVisible();

  // In full screen the player's menus open inside it, where the screen draws them.
  await player(p).getByRole("button", { name: "Full screen" }).click();
  await expect(player(p).getByRole("button", { name: "Leave full screen" })).toBeVisible();
  await kept.click();
  await expect(player(p).getByRole("menuitemradio")).toHaveText(["Auto", "1080p", "720p"]);
  await a11y("the quality menu in full screen");
  // Picked rather than closed with Escape, which a browser also takes to leave full screen.
  await player(p).getByRole("menuitemradio", { name: "1080p" }).click();
  await player(p).getByRole("button", { name: "Leave full screen" }).click();
  await expect(player(p).getByRole("button", { name: "Full screen" })).toBeVisible();
  await expect(player(p).getByRole("button", { name: "Quality: 1080p" })).toBeVisible();

  // A dropped connection ends the session and its look-up; the screen looks the video up anew.
  const [before] = (await lookUpsBecome(scenario.data, [fixture("/item/watch-0")])).keys();
  await core.drop();
  await lookUps(
    scenario.data,
    (held) =>
      held.size === 1 && !held.has(before!) && [...held.values()][0] === fixture("/item/watch-0"),
  );
  await expect(player(p).getByRole("button", { name: "Quality: Auto" })).toBeEnabled();
  await expect(download(p).getByText("Looked up, ready to download")).toBeVisible();
  // The toolbar's Download is the screen's: it downloads the look-up, and adds no second download.
  // Its profile and changes are the screen's line's, so the toolbar has no picker of its own.
  const bar = p.getByRole("toolbar").first();
  const picker = bar.getByRole("button", { name: /^Profile: .*Switch profile$/ });
  await expect(picker).toHaveCount(0);
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  await expect(download(p).getByText("Looked up, ready to download")).toHaveCount(0);
  expect(
    (await tasksOf(scenario.data)).map((t) => [t["input"]?.["url"], t["quietLookUp"] ?? false]),
  ).toEqual([[fixture("/item/watch-0"), false]]);
  // Downloaded, the look-up offers no Download, and the toolbar's picker is back.
  await expect(picker).toBeVisible();
});

test("a video's address that also names a list looks up the video alone, and the toolbar keeps its adds of the video and of the list", async () => {
  const { page: p, scenario } = await open();
  // Hand-written: the fixture site's address of a video in a list, as a site's watch-in-a-playlist
  // address is.
  await visit(p, fixture("/item/watch-0?list=watch"));
  await expect(player(p).getByRole("button", { name: "Quality: Auto" })).toBeEnabled();
  await expect(download(p).getByText("Looked up, ready to download")).toBeVisible();
  // The look-up is of the video's own address, without the list.
  await lookUpsBecome(scenario.data, [fixture("/item/watch-0")]);
  const bar = p.getByRole("toolbar").first();
  await expect(bar.getByRole("button", { name: "Download the playlist" })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^Profile: .*Switch profile$/ })).toBeVisible();
  // The video's add is the toolbar's own: a download of the video, the look-up left quiet.
  await bar.getByRole("button", { name: "Download this item" }).click();
  expect(await downloadsEnd(scenario.data)).toEqual([
    [fixture("/item/watch-0?list=watch"), "no_tool_for_platform"],
  ]);
  const tasks = (await tasksOf(scenario.data)).map((t) => [
    t["input"]?.["url"],
    t["quietLookUp"] ?? false,
  ]);
  expect(tasks).toContainEqual([fixture("/item/watch-0"), true]);
  expect(tasks.filter(([, quiet]) => !quiet)).toHaveLength(1);
});

test("a live stream's Watch screen plays it live, with a Live badge and no length, and its Download says downloading live comes later, starting nothing", async () => {
  const { page: p, a11y, scenario } = await open();
  await visit(p, fixture("/item/live"));
  await p.getByRole("heading", { level: 2, name: "Fixture live" }).waitFor();
  // The core's playback says live: the bar says so and gives no length.
  await expect(player(p).getByText("Live", { exact: true })).toBeVisible();
  await expect(player(p).getByText(/^\d+:\d+ \/ /)).toHaveCount(0);
  await lookUpsBecome(scenario.data, [fixture("/item/live")]);
  await expect(download(p).getByText("Live now: watch it")).toBeVisible();
  // Download is the core's to refuse: it says why, and the look-up is still only a look-up.
  await download(p).getByRole("button", { name: "Download this video", exact: true }).click();
  await expect(download(p).getByRole("alert")).toContainText(
    "Downloading a live stream comes in a later version of Arroxy",
  );
  expect(
    (await tasksOf(scenario.data)).map((t) => [t["input"]?.["url"], t["quietLookUp"] ?? false]),
  ).toEqual([[fixture("/item/live"), true]]);
  await a11y("a live stream");
});

test("a video already in Downloads, downloaded again from its Watch screen or the toolbar, says so on the screen, with Show, which opens that copy's details in Downloads, focus on them, and Add it again, which adds a second, focus staying on the screen's download line", async () => {
  const { page: p, scenario } = await open();
  const link = fixture("/item/watch-0");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: link }], want: "paused" } as never);
      }),
    ),
  );
  await visit(p, link);
  await lookUpsBecome(scenario.data, [link]);
  const copies = async () =>
    (await tasksOf(scenario.data)).filter((t) => t["input"]?.["url"] === link && !t["quietLookUp"])
      .length;
  const press = () =>
    download(p).getByRole("button", { name: "Download this video", exact: true }).click();
  const said = download(p).getByRole("status").filter({ hasText: "Already in Downloads" });
  await press();
  await expect(said).toBeVisible();
  expect(await copies()).toBe(1);
  await said.getByRole("button", { name: "Show the copy in Downloads" }).click();
  const details = p.getByRole("complementary", { name: /^Download details/ });
  await expect(details).toContainText("Paused");
  await expect.poll(() => details.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await p.getByRole("button", { name: "Explore" }).first().click();
  // The toolbar's Download is the screen's, its picker gone: the screen says the same, and no
  // toast does.
  const bar = p.getByRole("toolbar").first();
  await expect(bar.getByRole("button", { name: /^Profile: .*Switch profile$/ })).toHaveCount(0);
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  await expect(said).toBeVisible();
  await expect(p.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: SOON_MS });
  await said.getByRole("button", { name: "Add it again" }).click();
  await expect.poll(copies).toBe(2);
  await expect(said).toHaveCount(0);
  await expect
    .poll(() => download(p).evaluate((el) => el.contains(document.activeElement)))
    .toBe(true);
});

// Bug: the Watch screen showed Mod+Enter and Mod+Alt+Enter on its Download, and they did nothing.
test("on a video's Watch screen, the keys its Download shows work from its download line: Mod+Enter downloads the video, and Mod+Alt+Enter adds it without starting", async () => {
  const { page: p, scenario } = await open();
  const now = fixture("/item/watch-2");
  const later = fixture("/item/watch-3");
  // Each add that downloads, by its link and whether it goes or waits paused; a look-up is none.
  const adds = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const tasks = (yield* c.call("find", {
            of: { _tag: "task", where: {} },
          } as never)) as Obj;
          const downloading = new Set(
            (tasks["records"] as ReadonlyArray<Obj>)
              .filter((t) => !t["quietLookUp"])
              .map((t) => t["add"]),
          );
          const got = (yield* c.call("find", { of: { _tag: "add", where: {} } } as never)) as Obj;
          return (got["records"] as ReadonlyArray<Obj>)
            .filter((a) => downloading.has(a["ref"]["key"]))
            .map((a) => [a["spec"]["inputs"][0]["url"], a["want"]])
            .sort();
        }),
      ),
    );
  for (const [link, keys] of [
    [now, "ControlOrMeta+Enter"],
    [later, "ControlOrMeta+Alt+Enter"],
  ] as const) {
    await visit(p, link);
    await lookUpsBecome(scenario.data, [link]);
    const get = download(p).getByRole("button", { name: /^Download( this video)?$/ });
    await expect(get).toBeEnabled();
    await get.focus();
    await p.keyboard.press(keys);
    await expect.poll(async () => (await adds()).some(([url]) => url === link)).toBe(true);
  }
  expect(await adds()).toEqual([
    [now, "go"],
    [later, "paused"],
  ]);
});

test("in a narrow window the Watch screen stacks the player over its details, with nothing wider than the view", async () => {
  const { page: p, a11y } = await open({ width: 800, height: 600 });
  await visit(p, fixture("/item/watch-0"));
  const title = p.getByRole("heading", { level: 2, name: "Video 1 of watch" });
  await title.waitFor();
  await expect(player(p).getByRole("button", { name: "Quality: Auto" })).toBeEnabled();
  await a11y("the Watch screen in a narrow window");
  const box = async (l: ReturnType<Page["getByRole"]>) => (await l.boundingBox())!;
  expect((await box(player(p))).y + (await box(player(p))).height).toBeLessThanOrEqual(
    (await box(title)).y,
  );
  // The view's own scroller scrolls down only: nothing in it is wider than it.
  const wide = await p.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[class*='overflow-y-auto']")]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className),
  );
  expect(wide).toEqual([]);
  const related = p.getByRole("list", { name: "Related videos" });
  expect((await box(related)).y).toBeGreaterThan((await box(title)).y);
});

test("with Show related videos turned off in Settings, a video's Watch screen shows the video without its related videos", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Explore" })
    .click();
  // It ships on.
  const show = p.getByRole("switch", { name: "Show related videos" });
  await expect(show).toBeChecked();
  await show.click();
  await expect(show).not.toBeChecked();
  await a11y("Settings' Explore with Show related videos off");
  await p.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(p, "show");
  await visit(p, fixture("/item/watch-0"));
  await expect(p.getByRole("heading", { level: 2, name: "Video 1 of watch" })).toBeVisible();
  await expect(p.getByText("48,213 views")).toBeVisible();
  await expect(p.getByRole("list", { name: "Related videos" })).toHaveCount(0);
});

/** How many requests the window sent the core for a video's comments. */
const commentReads = (core: { requests: () => ReadonlyArray<string> }) =>
  core.requests().filter((r) => r.includes('"site_comment"')).length;

test("Show comments reads a video's comments only when asked, top first, with the site's count of them, each with its author, words, likes, replies and the channel's pin and heart; Show more and Newest first read the rest, an author opens their channel, Hide comments hides them, a video the site counts none for shows no count, and a video whose comments are off says so", async () => {
  const { page: p, core } = await open();
  await visit(p, fixture("/item/watch-0"));
  const section = p.getByRole("region", { name: "Comments" });
  const toggle = section.getByRole("button", { name: /^(Show|Hide) comments$/ });
  await expect(toggle).toHaveText("Show comments");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const comments = section.getByRole("list", { name: "Comments" }).getByRole("listitem");
  await expect(comments).toHaveCount(0);
  expect(commentReads(core)).toBe(0);

  await toggle.click();
  await expect(comments).toHaveCount(12);
  await expect(toggle).toHaveText("Hide comments");
  expect(commentReads(core)).toBe(1);
  // The fixture's 30 comments and their 30 replies, as the site counts them.
  await expect(section.getByText("60 comments", { exact: true })).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const first = comments.nth(0);
  for (const words of ["Viewer 1", "Pinned", "Comment 1 on watch-0.", "300 likes"])
    await expect(first).toContainText(words);
  await expect(first).not.toContainText("Hearted");
  await expect(first).not.toContainText("repl");
  const second = comments.nth(1);
  for (const words of ["Viewer 2", "Hearted by the channel", "290 likes", "1 reply"])
    await expect(second).toContainText(words);
  await expect(second).not.toContainText("Pinned");
  await expect(comments.nth(2)).toContainText("2 replies");

  const more = section.getByRole("button", { name: "Show more" });
  await more.click();
  await expect(comments).toHaveCount(24);
  await more.click();
  await expect(comments).toHaveCount(30);
  await expect(more).toHaveCount(0);
  await expect(comments.nth(29)).toContainText("Comment 30 on watch-0.");

  // The count is the video's: it stays while the other order is read.
  const newest = core.hold((sent) => sent.includes('"newest"'));
  await section.getByRole("button", { name: "Newest first" }).click();
  await expect.poll(() => newest.asked).toBeGreaterThan(0);
  await expect(section.getByText("60 comments", { exact: true })).toBeVisible();
  newest.release();
  await expect(comments).toHaveCount(12);
  await expect(comments.nth(0)).toContainText("Comment 30 on watch-0.");
  await expect(section.getByText("60 comments", { exact: true })).toBeVisible();
  await expect(section.getByRole("button", { name: "Newest first" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await toggle.click();
  await expect(comments).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(comments).toHaveCount(12);
  await section.getByRole("button", { name: "Viewer 30", exact: true }).click();
  await at(p, fixture("/channel/viewer30"));
  await expect(
    p.getByRole("list", { name: "Videos", exact: true }).getByRole("listitem"),
  ).toHaveCount(12);

  await visit(p, fixture("/item/uncounted-0"));
  await section.getByRole("button", { name: "Show comments" }).click();
  await expect(comments).toHaveCount(12);
  await expect(section.getByText(/^\d+ comments?$/)).toHaveCount(0);

  await visit(p, fixture("/item/quiet-0"));
  await section.getByRole("button", { name: "Show comments" }).click();
  await expect(section.getByText("Comments are turned off")).toBeVisible();
  await expect(section.getByRole("button", { name: "Newest first" })).toHaveCount(0);
  await expect(comments).toHaveCount(0);
});

test("a read of the comments the core couldn't answer says why with Reload, which reads them again, for the first comments and for Show more", async () => {
  const { page: p, core } = await open();
  await visit(p, fixture("/item/watch-0"));
  const section = p.getByRole("region", { name: "Comments" });
  const comments = section.getByRole("list", { name: "Comments" }).getByRole("listitem");
  const refusal = { _tag: "stale", message: "Changed since it was read", changed: [] };
  core.refuse((sent) => sent.includes('"site_comment"'), refusal);
  await section.getByRole("button", { name: "Show comments" }).click();
  const bar = section.getByRole("alert");
  await expect(bar).toContainText("Arroxy couldn't reach the site");
  await expect(comments).toHaveCount(0);
  await bar.getByRole("button", { name: "Reload" }).click();
  await expect(comments).toHaveCount(12);
  await expect(bar).toHaveCount(0);

  core.refuse((sent) => sent.includes('"site_comment"') && sent.includes('"after"'), refusal);
  await section.getByRole("button", { name: "Show more" }).click();
  await expect(bar).toContainText("Arroxy couldn't reach the site");
  await expect(comments).toHaveCount(12);
  await bar.getByRole("button", { name: "Reload" }).click();
  await expect(comments).toHaveCount(24);
  await expect(bar).toHaveCount(0);
});

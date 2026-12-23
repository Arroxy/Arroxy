// The queue on a real core: what it shows of the core's downloads, the
// queue's own Pause from the keyboard alone, and the selection as a
// user acts on several downloads at once.
// Shows: queue, settings, signins, upgrade.
import * as fs from "node:fs";
import * as path from "node:path";
import type { Browser } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { holdOf, troubleRow, untilEach } from "./atScale.ts";
import { journey, pasteLinks, routeCore, tabTo } from "./journey.ts";
import { bringEverythingOver, openAccount } from "./oldArroxy.ts";
import { doubleClickAt, expect, expectFocus, launch, middleOf } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("the second click of a double-click on a row of Downloads presses nothing else, though the first moved the rows: that row stays the one picked, not the one now under the pointer", async () => {
  const { page: p } = await journey(browser, "busy-queue");
  const row = p
    .getByRole("grid", { name: "Downloads" })
    .getByRole("row")
    .filter({ hasText: "Fixture p001" });
  const { x, y } = await middleOf(row);
  // On its title, over the part of the list the details leave in sight.
  await doubleClickAt(p, { x: x - 300, y }, async () => {
    await expect.poll(async () => (await middleOf(row)).y).toBeGreaterThan(y + 48);
  });
  // A key's round trip, so what the click did shows.
  await p.keyboard.press("Shift");
  await expect(p.locator("#main [data-key][aria-selected=true]")).toHaveText([/Fixture p001/]);
});

test("a selection's bar takes the filters' line at 800×600: ✕ and the count, two actions, the first taking fewer rows than are selected, saying how many and naming them in a hint, More, Cancel last; rows hide their own buttons, and one Escape, a hint open or not, gives the filters and the buttons back, but in More closes only More", async () => {
  const { page: p, a11y } = await journey(browser, "busy-queue", { width: 800, height: 600 });
  const grid = p.getByRole("grid", { name: "Downloads" });
  // The three its slot holds, open under their trouble's row, so the hint's titles show.
  await grid.getByRole("button", { name: "Show these downloads" }).click();
  await grid.locator("[role=row][data-key]").first().focus();
  await p.keyboard.press("ControlOrMeta+a");
  const bar = p.getByRole("toolbar", { name: "Selected downloads" });
  // The bar's actions are the core's for the selection, which come once it has answered.
  await bar.getByRole("button", { name: "More" }).waitFor();
  expect(await p.getByRole("group", { name: "Show" }).count()).toBe(0);
  // One line, inside the window.
  const boxes = await bar.evaluate((b) =>
    [...b.querySelectorAll("button")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.getAttribute("aria-label") ?? el.textContent,
        mid: r.y + r.height / 2,
        right: r.right,
      };
    }),
  );
  const off = boxes
    .filter((b) => Math.abs(b.mid - boxes[0]!.mid) > 4 || b.right > 800)
    .map((b) => b.name);
  expect(off).toEqual([]);
  const names = boxes.map((b) => b.name ?? "");
  expect(names[0]).toBe("Deselect");
  // Every one of busy-queue's six downloads, the three its slot holds under
  // their trouble's one row.
  const selected = 6;
  expect(Number(/(\d+) selected/.exec((await bar.textContent()) ?? "")?.[1])).toBe(selected);
  // ✕, two actions, More, then what deletes: Cancel last.
  expect(names).toContain("More");
  // Two actions beside the count, the first taking fewer than all and saying how many.
  const acts = names.slice(1, names.indexOf("More"));
  expect(acts).toHaveLength(2);
  expect(acts[0]).toMatch(/\d/);
  expect(names.at(-1)).toMatch(/^Cancel.*…$/);
  // An action that takes fewer rows than are selected names them in its hint:
  // the first three and how many more.
  await bar.getByRole("button", { name: "Deselect" }).focus();
  await p.keyboard.press("Tab");
  const first = (await p.evaluate(() => document.activeElement?.textContent)) ?? "";
  const count = Number(/\d+/.exec(first)?.[0]);
  expect(count).toBeGreaterThan(3);
  expect(count).toBeLessThan(selected);
  const tip = p
    .locator("[data-slot=tooltip-content][data-open]")
    .filter({ hasText: new RegExp(`and ${count - 3} more$`) });
  const hint = (await tip.textContent()) ?? "";
  const titles = await grid.locator("[role=row] bdi").allTextContents();
  expect(titles.some((t) => hint.startsWith(t))).toBe(true);
  // While the selection is on, rows show no buttons of their own.
  const own = grid.getByRole("button", { name: /^(More for|Choose|See why|Start)/ });
  expect(await own.count()).toBe(0);
  // Escape in More closes only More.
  await bar.getByRole("button", { name: "More" }).click();
  await p.getByRole("menu").waitFor();
  await a11y("a selection's More open");
  await p.keyboard.press("Escape");
  await p.getByRole("menu").waitFor({ state: "detached" });
  expect(await bar.isVisible()).toBe(true);
  await bar.getByRole("button", { name: "Deselect" }).focus();
  await p.keyboard.press("Escape");
  await p.getByRole("group", { name: "Show" }).waitFor();
  expect(await own.count()).toBeGreaterThan(0);
});

test("beside a task's open details, with a filter on, a selection's bar keeps every button inside it, Cancel going last under More, after a separator, when it doesn't fit", async () => {
  const { page: p, a11y } = await journey(browser, "busy-queue");
  const grid = p.getByRole("grid", { name: "Downloads" });
  // The filter's name in the count leaves the bar no room for Cancel apart.
  await p.getByRole("group", { name: "Show" }).getByRole("button", { name: "In progress" }).click();
  const row = grid.locator("[role=row][data-key]").first();
  await row.click();
  await row.focus();
  await p.keyboard.press("ControlOrMeta+a");
  const bar = p.getByRole("toolbar", { name: "Selected downloads" });
  await bar.getByRole("button", { name: "More" }).waitFor();
  await expect(
    p.getByRole("complementary", {
      name: /^(Download details|Choose from the |Download this video)/,
    }),
  ).toBeVisible();
  const out = await bar.evaluate((b) => {
    const edge = b.getBoundingClientRect();
    return [...b.querySelectorAll("button")]
      .filter((el) => el.getBoundingClientRect().right > edge.right + 0.5)
      .map((el) => el.textContent);
  });
  expect(out).toEqual([]);
  await expect(bar.getByRole("button", { name: /^Cancel/ })).toHaveCount(0);
  await bar.getByRole("button", { name: "More" }).click();
  const menu = p.getByRole("menu");
  await expect(menu.getByRole("menuitem").last()).toHaveText(/^Cancel.*…$/);
  await expect(menu.getByRole("separator")).toHaveCount(1);
  await a11y("a selection's More holding Cancel");
});

// Has another client read task sets until they keep more reaches than the
// core keeps of those no watch holds (1,000), each set one reach per action
// it answers with.  Answers what the core said to the action of the first
// set it read, which the reads after it pushed out.  Counting reaches, not
// sets, keeps the reads few enough for a loaded Windows runner.
const crowdOut = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const read = s.call("find", {
          of: { _tag: "task", where: {} },
          page: { limit: 1 },
        } as never) as Effect.Effect<{ actions: ReadonlyArray<{ call: { _tag: string } }> }>;
        const { _tag, ...payload } = (yield* read).actions[0]!.call;
        for (let kept = 0; kept <= 1000;) kept += (yield* read).actions.length;
        return (yield* s.call(_tag as never, payload as never)) as {
          results: ReadonlyArray<{ skipped: ReadonlyArray<{ code: string }> }>;
        };
      }),
    ),
  );

// Pauses the queue as another client does, such as the tray or the CLI.
const pauseQueue = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const queue = (yield* s.call("get", { ref: { _tag: "queue" } } as never)) as {
          actions: ReadonlyArray<{ code: string; call: { _tag: string } }>;
        };
        const { _tag, ...payload } = queue.actions.find((a) => a.code === "pause_downloads")!.call;
        yield* s.call(_tag as never, payload as never);
      }),
    ),
  );

test("a download's ⋯ menu stays open as its row moves to another section, as when another client pauses the queue", async () => {
  const { page: p, scenario } = await journey(browser, "held-step");
  const grid = p.getByRole("grid", { name: "Downloads" });
  const row = grid.locator("[role=row][data-key]").first();
  await row.getByRole("button", { name: /^More for / }).click();
  const menu = p.getByRole("menu");
  await expect(menu).toBeVisible();
  await pauseQueue(scenario.data);
  await expect(
    grid.getByRole("rowgroup").filter({ hasText: "Paused" }).locator("[role=row][data-key]"),
  ).toHaveCount(1);
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Resume/ }).first()).toBeVisible();
});

test("a selection's Resume resumes what it names even after other clients have read many sets of downloads", async () => {
  const { page: p, scenario } = await journey(browser, "busy-queue");
  const paused = p
    .getByRole("grid", { name: "Downloads" })
    .getByRole("rowgroup")
    .filter({ hasText: "Paused" });
  const rows = paused.locator("[role=row][data-key]");
  await expect(rows).toHaveCount(2);
  const other = await rows.last().getAttribute("data-key");
  await rows.first().click({ modifiers: ["ControlOrMeta"] });
  const resume = p
    .getByRole("toolbar", { name: "Selected downloads" })
    .getByRole("button", { name: /^Resume/ });
  await expect(resume).toBeVisible();
  const crowded = await crowdOut(scenario.data);
  expect(crowded.results.flatMap((r) => r.skipped.map((k) => k.code))).toEqual(["expired"]);
  await resume.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("data-key", other!);
});

test("the queue shows a download that failed under Needs you, its heading offering Retry 1 failed, counted on the sidebar, and Pause downloads, reached and pressed by keys alone, pauses downloads: the banner says so, with the one Resume downloads", async () => {
  const { page, a11y } = await journey(browser, "failed-download");
  const grid = page.getByRole("grid", { name: "Downloads" });
  const needsYou = grid.getByRole("rowgroup").filter({ hasText: "Needs you" });
  // Its rows, not its heading, whose Retry says "failed" too.
  await expect(needsYou.locator("[role=row][data-key]").filter({ hasText: "Failed" })).toHaveCount(
    1,
  );
  await expect(needsYou.getByRole("button", { name: "Retry 1 failed" })).toBeVisible();
  await expect(page.getByLabel("1 needs you")).toBeVisible();
  await a11y("the queue with a failed download");

  const pause = page.getByRole("button", { name: "Pause downloads" });
  await tabTo(page, pause, "Pause downloads");
  await page.keyboard.press("Enter");
  // The paused banner's alone: the queue's line holds no second one.
  await expect(page.getByText("Downloads are paused.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Resume downloads" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Pause downloads" })).toHaveCount(0);
  await a11y("the queue paused");
});

// The queue at scale with its troubles unfolded into over 150 rows: the
// last trouble row drawn unfolds below itself, so those above stay drawn.
// Unfolded in the page, each once the last has drawn: a click from the test,
// a round trip and a wait for its row to hold still, cost twice as long.
const unfoldedAtScale = async () => {
  const opened = await journey(browser, "queue-at-scale", { width: 1200, height: 600 });
  const grid = opened.page.getByRole("grid", { name: "Downloads" });
  await expect(grid.getByRole("button", { name: "Show these downloads" })).not.toHaveCount(0);
  await grid.evaluate(async (g) => {
    const count = () => Number(g.getAttribute("aria-rowcount"));
    while (count() <= 150) {
      const all = g.querySelectorAll<HTMLElement>('button[aria-label="Show these downloads"]');
      // Once the grid counts the rows it unfolded.
      const counted = new Promise<void>((done) => {
        const watch = new MutationObserver(() => {
          watch.disconnect();
          done();
        });
        watch.observe(g, { attributes: true, attributeFilter: ["aria-rowcount"] });
      });
      all[all.length - 1]!.click();
      await counted;
    }
  });
  return {
    ...opened,
    grid,
    rows: grid.locator("[role=row][data-key]"),
    listed: Number(await grid.getAttribute("aria-rowcount")),
  };
};

test("with its troubles unfolded into over 150 rows, the queue draws only those near the view and counts them all", async () => {
  const { rows, listed } = await unfoldedAtScale();
  expect(listed).toBeGreaterThan(150);
  expect(await rows.count()).toBeLessThan(listed / 4);
});

test("with its troubles unfolded into over 150 rows, End and Home from the keyboard still reach the queue's last row and its first", async () => {
  const { page, a11y, grid, rows, listed } = await unfoldedAtScale();
  const row = (index: number) => grid.locator(`[aria-rowindex="${index}"]`);
  await rows.first().focus();
  await page.keyboard.press("End");
  await expect(row(listed)).toBeFocused();
  await a11y("the queue at scale, scrolled to its end");
  await page.keyboard.press("Home");
  // The first row after the Needs you heading.
  await expect(row(2)).toBeFocused();
  await expect(grid.getByText("Needs you", { exact: true })).toBeInViewport();
});

test("Retry beside the Needs you heading says how many failed downloads it retries, and of how many where some failed ones can't be retried, and once pressed, how many it started again", async () => {
  const { page } = await journey(browser, "queue-at-scale");
  const retry = page
    .getByRole("grid", { name: "Downloads" })
    .getByRole("button", { name: /^Retry \d+ of \d+ failed$/ });
  const [count, total] = (/(\d+) of (\d+)/.exec((await retry.textContent()) ?? "") ?? [])
    .slice(1)
    .map(Number);
  // The scenario's 5 too deep for their file names, of 13 that failed: the
  // 8 others were removed at their site, which no retry brings back.
  expect([count, total]).toEqual([5, 13]);
  await retry.click();
  await expect(page.getByText(`Retrying ${count} downloads`)).toBeVisible();
});

test("a download its add pauses says so on its row, counting the others added with it, whose button resumes them all, and whose menu leads with that, then Start now, and offers its own Pause as Pause this one", async () => {
  const { page } = await journey(browser, "paused-add");
  const rows = page.getByRole("grid", { name: "Downloads" }).locator("[role=row][data-key]");
  await expect(rows).toHaveCount(3);
  const row = rows.first();
  await expect(row).toContainText("Paused with the 2 other downloads added with it");
  await row.getByRole("button", { name: "More for", exact: false }).click();
  await expect(page.getByRole("menuitem").first()).toHaveText("Resume the 3 added together");
  await expect(page.getByRole("menuitem").nth(1)).toHaveText("Start now");
  await expect(page.getByRole("menuitem", { name: "Pause this one" })).toBeVisible();
  await page.keyboard.press("Escape");
  // The button says how many downloads of the add it lets go, as the core counts them.
  await row.getByRole("button", { name: "Resume the 3 added together" }).click();
  await expect(page.getByText("Paused with the 2 other downloads added with it")).toHaveCount(0);
});

test("with every download paused by its add, the queue's line offers Resume all, saying how many, before Pause downloads; paused, the banner says the three stay paused beside the one Resume downloads, which leaves them paused; Resume all starts them", async () => {
  const { page, a11y } = await journey(browser, "paused-add");
  const held = page.getByText("Paused with the 2 other downloads added with it");
  await expect(held).toHaveCount(3);
  const resumeAll = page.getByRole("button", { name: "Resume all (3 downloads)" });
  const pause = page.getByRole("button", { name: "Pause downloads" });
  const resume = page.getByRole("button", { name: "Resume downloads" });
  // In the order a person reads them: what starts the rows first.
  await expect(page.getByRole("button", { name: /^(Resume all|Pause downloads)/ })).toHaveText([
    "Resume all",
    "Pause downloads",
  ]);
  await a11y("the queue with every download paused by its add");

  await pause.click();
  await expect(page.getByText("3 are paused separately and stay paused.")).toBeVisible();
  await expect(resume).toHaveCount(1);
  await expect(resumeAll).toHaveCount(0);
  await expect(pause).toHaveCount(0);
  await a11y("the queue paused over downloads paused by their add");

  await resume.click();
  await expect(page.getByText("Downloads are paused.")).toHaveCount(0);
  await expect(held).toHaveCount(3);
  await resumeAll.click();
  await expect(held).toHaveCount(0);
  await expect(resumeAll).toHaveCount(0);
});

test("a download the queue pauses says so on its row, whose button resumes the queue", async () => {
  const { page } = await journey(browser, "busy-queue");
  await page.getByRole("button", { name: "Pause downloads" }).click();
  const grid = page.getByRole("grid", { name: "Downloads" });
  const row = grid
    .locator("[role=row][data-key]")
    .filter({ hasText: "Paused with all downloads" })
    .first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Resume downloads" }).click();
  await expect(page.getByText("Paused with all downloads")).toHaveCount(0);
});

// Bug: the first draw drew every row, and each row asks for its picture, so
// an old Arroxy's thousands of unfinished downloads were all asked for.
test("opening Downloads with over 150 downloads waiting asks for the pictures of the rows near the view alone", async () => {
  const { page: p, scenario } = await journey(browser, "upgrade-downloads");
  const waiting = 200;
  // Old Arroxy's list, under the home the scenario's core runs in.
  const home = path.join(path.dirname(scenario.data), "home");
  const list = path.join(
    home,
    fs
      .readdirSync(home, { recursive: true, encoding: "utf8" })
      .find((f) => path.basename(f) === "queue.json")!,
  );
  const { items } = JSON.parse(fs.readFileSync(list, "utf8"));
  const one = items.find((r: { status: string }) => r.status === "paused-held");
  const many = Array.from({ length: waiting }, (_, i) => ({
    ...one,
    id: `many-${i}`,
    url: `http://fixture.test/item/many-${i}`,
  }));
  fs.writeFileSync(list, JSON.stringify({ items: many }));
  await bringEverythingOver(p);
  const grid = p.getByRole("grid", { name: "Downloads" });
  await expect
    .poll(async () => Number(await grid.getAttribute("aria-rowcount")))
    .toBeGreaterThan(waiting);
  await p.getByRole("button", { name: "Settings" }).first().click();
  await grid.waitFor({ state: "detached" });
  // The pictures the window asks the core for from here on.
  await p.evaluate(() => {
    const w = window as unknown as { asked: number };
    w.asked = 0;
    const { send } = WebSocket.prototype;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string") w.asked += data.split('"_tag":"thumbnail"').length - 1;
      send.call(this, data);
    };
  });
  const asked = () => p.evaluate(() => (window as unknown as { asked: number }).asked);
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await grid.locator("[role=row][data-key]").first().waitFor();
  await expect.poll(asked).toBeGreaterThan(0);
  expect(await asked()).toBeLessThan(waiting / 4);
});

test("a download's row shows its item's picture as the core serves it", async () => {
  const { page, a11y } = await journey(browser, "paused-add");
  await pasteLinks(page, "http://fixture.test/item/subtitled");
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  const row = page.locator("[role=row][data-key]").filter({ hasText: "subtitled" });
  // The fixture's best thumbnail is a WebP; the core serves its bytes.
  const picture = row.locator("img");
  await expect(picture).toHaveAttribute("src", /^blob:/);
  await expect
    .poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0);
  await a11y("a row with its picture");
});

test("on a Ukrainian layout, Ctrl or Cmd with the A key selects every download in the queue", async () => {
  const p = (await journey(browser, "busy-queue")).page;
  const rows = p.getByRole("grid", { name: "Downloads" }).locator("[role=row][data-key]");
  await rows.first().focus();
  // The key Latin layouts type as A types Ukrainian ф; the keyboard reports both.
  const mac = await p.evaluate(() => /Mac/.test(navigator.platform));
  await rows.first().dispatchEvent("keydown", {
    key: "ф",
    code: "KeyA",
    ctrlKey: !mac,
    metaKey: mac,
    bubbles: true,
  });
  // Every one of busy-queue's six downloads, the three its slot holds under
  // their trouble's one row.
  await expect(
    p.getByRole("toolbar", { name: "Selected downloads" }).getByText("6 selected"),
  ).toBeVisible();
});

test("the core's own notices show with the empty queue's hint, since they aren't downloads; those that need the user are marked Needs you and counted on the sidebar, and under Needs you only they show, in place of Nothing needs you", async () => {
  const { page: p, a11y } = await journey(browser, "tool-notices");
  const stale = p.getByText("Arroxy couldn't check for newer tools");
  const noBuild = p.getByText("yt-dlp has no build for this computer");
  await expect(stale).toBeVisible();
  await expect(noBuild).toBeVisible();
  await expect(p.getByText("Paste a link above to download it.")).toBeVisible();
  // yt-dlp's and BgUtils' notices.
  await expect(p.getByRole("img", { name: "Needs you" })).toHaveCount(2);
  await expect(p.getByLabel("2 need you")).toBeVisible();
  await a11y("the core's notices above an empty queue");
  await p.getByRole("group", { name: "Show" }).getByRole("button", { name: "Needs you" }).click();
  await expect(noBuild).toBeVisible();
  await expect(stale).toHaveCount(0);
  await expect(p.getByText("No download needs you.")).toHaveCount(0);
});

// The first start after old Arroxy says once, on What's new,
// that this is the new Arroxy, what came over and what didn't.
test("after an earlier Arroxy, What's new says in a line that the settings came over, with this being the new Arroxy, what came over and what didn't behind Details, and Choose sites opens Sites' search of every site, where a site's name opens its options, which set its source", async () => {
  const { page: p, a11y } = await journey(browser, "upgrade");
  await bringEverythingOver(p);
  // The scenario's old settings (dev/src/scenarios/upgrade.ts): a download
  // folder, profiles of which “Lectures” had a subfolder, and Firefox's sign-ins.
  await expect(p.getByText("Your settings came over.", { exact: true })).toBeVisible();
  const notice = await openAccount(p);
  await expect(notice.getByText(/^This is the new Arroxy/)).toBeVisible();
  // The folder is under the scenario's home, which the core serves.
  await expect(notice.getByText(/^Downloads still go to .+[\\/]Movies[\\/]Arroxy$/)).toBeVisible();
  await expect(
    notice.getByText(
      "Profiles no longer add a subfolder: “Lectures” now saves straight into the download folder",
      { exact: true },
    ),
  ).toBeVisible();
  // The old settings had their own numbers at once, and the journey core has a route of its own set.
  await expect(
    notice.getByText(
      "Not brought over: how many downloads at once and how gently (these start at Arroxy's own values) and Connect (already changed here, stays as you set it)",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await a11y("What's new after an earlier Arroxy");
  await p.getByRole("button", { name: "Choose sites that use Firefox" }).click();
  await p
    .getByRole("dialog", { name: "Sign in to a site" })
    .getByRole("button", { name: "Reddit", exact: true })
    .click();
  await expect(
    p
      .getByRole("dialog", { name: "Options for Reddit" })
      .getByRole("combobox", { name: "Where Reddit's sign-in comes from" }),
  ).toBeVisible();
});

test("What's new's release-notes button doesn't repeat the version its headline names", async () => {
  const { page: p } = await journey(browser, "upgrade");
  await bringEverythingOver(p);
  await openAccount(p);
  const headline = p.getByText(/^Arroxy .+ is installed$/);
  const version = /^Arroxy (.+) is installed$/.exec((await headline.textContent()) ?? "")?.[1];
  expect(version).toBeTruthy();
  const notes = headline
    .locator("xpath=ancestor::*[.//button][1]")
    .getByRole("button", { name: /^See what's new/ });
  await expect(notes).toBeVisible();
  await expect(notes).not.toContainText(version!);
});

test("a window set to a language Arroxy has no words for names it in Settings' Language box, says why the window shows English, and words its lists in English too", async () => {
  // Old Arroxy's settings in the scenario (dev/src/scenarios/upgrade.ts)
  // set this computer's language to Hungarian, which has no catalog.
  const { page: p } = await journey(browser, "upgrade");
  await bringEverythingOver(p);
  await p.getByRole("button", { name: "Settings" }).first().click();
  // Named in its own words and the window's, not by its bare code.
  await expect(p.getByRole("combobox", { name: "Language" })).toHaveText(/^magyar \(Hungarian\)/);
  await expect(
    p.getByText(/^Arroxy has no .?Hungarian.? words yet, so it shows English\.$/),
  ).toBeVisible();
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await openAccount(p);
  await expect(p.getByText(/^Brought over from your earlier Arroxy: /)).toHaveText(
    /, and where your sign-ins come from$/,
  );
});

test("a notice's Needs you mark is reached from the keyboard, and its hint opens there", async () => {
  const { page: p } = await journey(browser, "tool-notices");
  const mark = p.getByRole("img", { name: "Needs you" }).first();
  await expect(mark).toBeVisible();
  // From the control just before it, as Tab walks the window.
  await mark.evaluate((m) => {
    const all = [
      ...document.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled]), input, textarea, select, [tabindex]:not([tabindex='-1'])",
      ),
    ].filter((e) => e === m || e.checkVisibility());
    all[all.indexOf(m as HTMLElement) - 1]?.focus();
  });
  await p.keyboard.press("Tab");
  await expect(mark).toBeFocused();
  await expect(p.locator("[data-slot=tooltip-content][data-open]")).toHaveText("Needs you");
});

test("Cmd+F goes to Downloads' Find from anywhere in the window, which shows the keys, and Escape there clears what it holds", async () => {
  const { page: p } = await journey(browser, "busy-queue");
  const find = p.getByRole("textbox", { name: "Find a download" });
  await expect(find).toHaveAttribute("aria-keyshortcuts", "Control+F Meta+F");
  await p.getByRole("textbox", { name: "Links to download" }).focus();
  await p.keyboard.press("ControlOrMeta+f");
  await expectFocus(p, find, "Downloads' Find");
  await find.fill("q001");
  await p.keyboard.press("Escape");
  await expect(find).toHaveValue("");
});

test("Downloads' Find matches a download by its link as well as its title, as Done's search does, and says when nothing matches", async () => {
  const { page: p } = await journey(browser, "item-question");
  const find = p.getByRole("textbox", { name: "Find a download" });
  const row = p.locator("[role=row][data-key]").filter({ hasText: "Fixture video" });
  await row.waitFor();
  // The video's link, which its title doesn't say.
  await find.fill("item/video");
  await expect(row).toBeVisible();
  await find.fill("item/nothing-like-it");
  await expect(p.getByText("No download matches.")).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("a second download held for the same trouble as another folds with it into the trouble's row at once, before the window has read which downloads that trouble holds", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  await scenario.pull("rate-limit", "on");
  const held = async (id: string) => {
    const task = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* connect(scenario.data, "cli");
          // oxlint-disable-next-line typescript/no-explicit-any -- the contract's record, read as JSON
          const added: any = yield* s.call("add", {
            inputs: [{ _tag: "link", url: `http://fixture.test/item/${id}` }],
          });
          return String(added.tasks[0].ref.id);
        }),
      ),
    );
    await untilEach(scenario.data, [task], (t) => holdOf(t)?.code === "cooldown", "held");
  };
  await held("q001");
  // The window reads a trouble's downloads once it holds 2 or more, and
  // that read is never answered here.
  const unread = core.hold((payload) => payload.includes('"trouble"'));
  await held("q002");
  await expect.poll(() => unread.asked, { message: unread.describe() }).toBeGreaterThan(0);
  await expect(troubleRow(page, /slow down/)).toContainText("2 downloads");
  unread.release();
});

/** Each running download's progress in a frame of the core's, as one of known size and speed that ends in ten minutes. */
const tenMinutesLeft = (frame: string) => {
  const eta = new Date(Date.now() + 10 * 60_000).toISOString();
  const progress = { done: 2_900_000, total: 7_800_000, unit: "bytes", rate: 1_200_000, eta };
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    if (o["kind"] === "fetch" && o["state"] === "running") return { ...o, progress };
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
  };
  if (!frame.includes('"kind":"fetch"')) return frame;
  return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
};

// Italian's words for the time left are the longest: on a phone they take two lines.
test.each([
  ["en", "2.9 MB of 7.8 MB", "about 10 min left", "· 1.2 MB/s"],
  ["it", "2,9 MB di 7,8 MB", "tempo rimanente: circa 10 min", "· 1,2 MB/s"],
])(
  "in %s, a running download's row says how long is left, whole from a wide window to a phone's, and its sizes and speed, each whole or not at all, where there is room, while a paused one says neither",
  async (locale, sizesText, leftText, speedText) => {
    const { page } = await journey(browser, "busy-queue", { locale });
    await routeCore(page, undefined, tenMinutesLeft);
    const sizes = page.getByText(sizesText, { exact: true });
    const left = page.getByText(leftText, { exact: true });
    const speed = page.getByText(speedText, { exact: true });
    await expect(sizes).toBeVisible();
    // One row for the three that wait for its slot, and two paused.
    const rows = page.locator("[role=row][data-key]");
    await expect(rows).toHaveCount(4);
    const pauses = rows.filter({ has: left }).getByRole("button").first();
    await expect(page.getByText(/10 min/)).toHaveCount(1);
    await expect(page.getByText(/MB\/s/)).toHaveCount(1);
    // What the row's line draws of the three, rather than wrapping it out of sight.
    const drawn = async () => {
      const line = (await left.boundingBox())!;
      const pause = (await pauses.boundingBox())!;
      const out: Array<string> = [];
      for (const [name, el] of Object.entries({ sizes, left, speed })) {
        const at = await el.boundingBox();
        // Its words within its own box, and that box within the line that clips it.
        const whole = await el.evaluate((e) => {
          const box = e.getBoundingClientRect();
          const clip = e.closest(".overflow-hidden")!.getBoundingClientRect();
          return (
            e.scrollWidth <= Math.ceil(box.width) &&
            box.left >= clip.left - 1 &&
            box.right <= clip.right + 1
          );
        });
        if (at === null || Math.abs(at.y - line.y) > line.height / 2) continue;
        out.push(whole && at.x + at.width <= pause.x ? name : `${name}, cut`);
      }
      return out;
    };
    for (const [width, fits] of [
      [1100, ["sizes", "left", "speed"]],
      [640, ["sizes", "left", "speed"]],
      [360, ["left"]],
    ] as const) {
      await page.setViewportSize({ width, height: 760 });
      await expect.poll(drawn, { message: `${width} px` }).toEqual(fits);
    }
  },
);

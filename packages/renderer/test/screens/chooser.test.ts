// The playlist chooser on a real core: which videos of a list a
// person downloads, as the side pane shows a list's question, by mouse and
// by keys alone.
// Shows: choices, details, done.
import type { Browser, CDPSession, Locator, Page } from "playwright";
import { Effect, Fiber, Stream } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails, pasteRow, routeCore, tabTo, pasteLinks } from "./journey.ts";
import { openAll, panelOf, rowOf, sectionOf } from "./rows.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const planFailed = "Arroxy couldn't check this answer, so it can't offer to save it yet.";
const listOf = (details: Locator) => details.getByRole("grid", { name: "Which videos?" });
// Answering a queued list's question leaves its pane on that download's details.
const showsDetails = (details: Locator) =>
  expect(details.getByRole("tab", { name: "Choices" })).toBeVisible();
const restOf = (details: Locator) => listOf(details).getByRole("row", { name: /not listed yet/ });
/** An entry's row by its title, through the find box, as rows are drawn only near the scroll. */
const entryOf = async (details: Locator, title: string) => {
  await details.getByRole("searchbox", { name: "Find by title" }).fill(title);
  const r = listOf(details).getByRole("row", { name: new RegExp(title) });
  await r.waitFor();
  return r;
};
type Item = { readonly site: string; readonly id: string };
type Decided = {
  readonly records: ReadonlyArray<{
    readonly leadsTo: Item;
    readonly decisions: ReadonlyArray<{
      readonly decision: {
        readonly _tag: string;
        readonly reason?: { readonly code: string };
        readonly task?: { readonly _tag: string; readonly id?: string };
      };
    }>;
  }>;
};
type Session = Effect.Success<ReturnType<typeof connect>>;
/**
 * What `read` finds once `done` holds of it or the scenario's list task has
 * ended, read after that task's changes, at the newest each time. Each
 * entry the walk decides, by the answer, its listing or an entry probe, and
 * each task it adds for one, comes with a change of the list's task; entry
 * probes queue for their slots, so on a slow machine the last comes seconds
 * after Download.
 */
const walked = <A>(
  scenario: { readonly data: string; readonly refs: ReadonlyArray<object> },
  read: (s: Session) => Effect.Effect<A>,
  done: (a: A) => boolean,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        const seen = yield* s.watch({ of: scenario.refs[0] } as never).pipe(
          Stream.filter((e) => (e as { readonly _tag: string })._tag === "record"),
          // Only the newest change: `read` calls over this same session,
          // and while it runs the watch's events wait in its buffer of 16.
          // A burst that overflows it stops the session reading, so
          // `read`'s answer never arrives and the session ends as a daemon
          // that sent nothing.
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.mapEffect((e) =>
            Effect.map(read(s), (a) => ({
              a,
              ended: ["done", "failed", "cancelled"].includes(
                (e as { readonly record: { readonly state: { readonly _tag: string } } }).record
                  .state._tag,
              ),
            })),
          ),
          Stream.filter(({ a, ended }) => ended || done(a)),
          Stream.runHead,
        );
        return seen._tag === "Some" ? seen.value.a : yield* read(s);
      }),
    ),
  );
/**
 * What the core decided for each of the items `ids` names, on the list's
 * site, read as a user's agent does: `kept`, or the code it turned it away
 * with, once every item has its decision or the list's task has ended; an
 * item its walk never reached is missing.
 */
const decided = (
  scenario: { readonly data: string; readonly refs: ReadonlyArray<object> },
  ids: ReadonlyArray<string>,
) =>
  walked(
    scenario,
    (s) =>
      Effect.gen(function* () {
        const find = (where: object) =>
          s.call("find", { of: { _tag: "entry", where } } as never) as Effect.Effect<Decided>;
        // The site, as any entry leads to it.
        const site = (yield* find({})).records[0]?.leadsTo.site;
        if (site === undefined) return {};
        const these = yield* find({ item: ids.map((id) => ({ site, id })) });
        return Object.fromEntries(
          these.records.flatMap((e) =>
            e.decisions.map(({ decision: d }) => [e.leadsTo.id, d.reason?.code ?? d._tag]),
          ),
        ) as Record<string, string>;
      }),
    (d) => ids.every((id) => id in d),
  );
const toDone = (page: Page) =>
  page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
/** Every record of a type the core holds, read as a user's agent does. */
const found = <R>(data: string, type: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const r = yield* s.call("find", { of: { _tag: type, where: {} } } as never);
        return (r as { readonly records: ReadonlyArray<R> }).records;
      }),
    ),
  );
type Spec = { readonly spec: { readonly profile?: string | null } };
/**
 * The profile each of the items `ids` names downloads with, by the task its
 * entry decision keeps it with: the key an answer gave it, or `add`, its
 * add's; or the code it was turned away with. Once each has its decision,
 * or the list's task has ended.
 */
const profilesOfTasks = (
  scenario: { readonly data: string; readonly refs: ReadonlyArray<object> },
  ids: ReadonlyArray<string>,
) =>
  walked(
    scenario,
    (s) =>
      Effect.gen(function* () {
        const find = <R>(of: object) =>
          s.call("find", { of } as never) as Effect.Effect<{ readonly records: ReadonlyArray<R> }>;
        const entries = (where: object) =>
          find<Decided["records"][number]>({ _tag: "entry", where });
        const site = (yield* entries({})).records[0]?.leadsTo.site;
        if (site === undefined) return {};
        const these = yield* entries({ item: ids.map((id) => ({ site, id })) });
        // Only the tasks these entries' decisions keep them with, not the whole list's.
        const kept = these.records.flatMap((e) =>
          e.decisions.flatMap(({ decision: d }) => (d.task?.id === undefined ? [] : [d.task.id])),
        );
        const tasks = new Map(
          kept.length === 0
            ? []
            : (yield* find<Spec & { readonly ref: { readonly id: string } }>({
                _tag: "task",
                where: { ids: kept },
              })).records.map((t) => [
                t.ref.id,
                t.spec.profile === undefined ? "add" : t.spec.profile,
              ]),
        );
        return Object.fromEntries(
          these.records.flatMap((e) =>
            e.decisions.map(({ decision: d }) => [
              e.leadsTo.id,
              d.task?.id === undefined ? (d.reason?.code ?? d._tag) : tasks.get(d.task.id),
            ]),
          ),
        ) as Record<string, string | null>;
      }),
    (p) => ids.every((id) => id in p),
  );
/** The list's rows in Downloads or Done once its answer started downloads, one per section they are in. */
const started = (page: Page, title: string) =>
  page.locator("[role=row][data-key^='list:']").filter({ hasText: title });

test("a playlist's chooser starts with every video ticked, the rest not listed yet included", async () => {
  const { page, a11y } = await journey(browser, "big-list");
  const details = await openDetails(page);
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await expect(restOf(details)).toContainText("101–300: the other 200 videos · not listed yet");
  // Its words are all there, on a second line where the pane is narrow, never cut off with an
  // ellipsis, and its buttons stay.
  const words = restOf(details).getByText("101–300: the other 200 videos", { exact: false }).last();
  expect(await words.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(restOf(details).getByText("not listed yet")).toBeInViewport({ ratio: 1 });
  await expect(restOf(details).getByRole("button", { name: /^List \d+ more$/ })).toBeVisible();
  await expect(restOf(details).getByRole("button", { name: "List all" })).toBeVisible();
  // A playlist's rows read their position first.
  await expect(listOf(details).getByRole("row", { name: "1. Fixture b001" })).toBeVisible();
  await expect(restOf(details)).toHaveAttribute("aria-selected", "true");
  await expect(details.getByRole("button", { name: "Download 300 videos" })).toBeVisible();
  // The pane is named for what it does, says what the list is under its title, and opens its
  // choices, which answer the question, under the list, with the footer saying only when the
  // question was asked.
  await expect(details).toHaveAccessibleName("Choose from the playlist");
  await expect(details.locator("header p")).toHaveText(/^Playlist.* · 300 videos$/);
  await expect(details.getByRole("region", { name: "These downloads' choices" })).toBeVisible();
  await expect(details.locator("footer")).toContainText(/^Asked /);
  await details.getByRole("button", { name: "More ways to download" }).click();
  await expect(page.getByRole("menuitem", { name: /Add without starting/ })).toContainText(
    "They wait, paused, in Downloads",
  );
  await page.keyboard.press("Escape");
  await a11y("a playlist's chooser, the rest not listed yet");
});

test("a list's entries grid says how many rows it has, drawn or not, and a row drawn deep in it says its place, the row for the rest not listed yet last", async () => {
  const { page } = await journey(browser, "big-list");
  const details = await openDetails(page);
  const grid = listOf(details);
  // 100 videos listed, then the row for the other 200.
  await expect(grid).toHaveAttribute("aria-rowcount", "101");
  // Only rows near the scroll are drawn: the 100th says it is the 100th, not its place among the
  // drawn rows, and the rest row comes last.
  await grid.getByRole("row", { name: "1. Fixture b001" }).focus();
  await page.keyboard.press("End");
  await expect(restOf(details)).toBeFocused();
  await expect(restOf(details)).toHaveAttribute("aria-rowindex", "101");
  await page.keyboard.press("ArrowUp");
  await expect(grid.getByRole("row", { name: "100. Fixture b100" })).toHaveAttribute(
    "aria-rowindex",
    "100",
  );
});

test("a list's choices name the scope the bar names: its legend and its change banner say these 300 downloads, not these downloads or this download", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  await expect(details.getByText("These 300 downloads (editing)")).toBeVisible();
  await details.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "No limit" }).click();
  await expect(
    details.getByRole("status").filter({ hasText: "1 change, only for these 300 downloads" }),
  ).toBeVisible();
});

test("under a How many of 25 set in its choices, the chooser counts what the core's preselection keeps, the rest only as far as the how many leaves room, which its row says, the header tick mixed; unticking one keeps its place, so 24 download; Tick all drops the how many", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await openAll(details);
  await details.getByRole("combobox", { name: "How many" }).click();
  await page.getByRole("option", { name: "25", exact: true }).click();
  // 10 listed and ticked, and 15 of the 290 not listed yet.
  await expect(details.getByText("25 of 300 ticked")).toBeVisible();
  await expect(restOf(details)).toContainText("11–300: up to 15 of the other 290 videos");
  await expect(restOf(details)).toHaveAttribute("aria-selected", "true");
  const header = details.getByRole("checkbox", { name: "Tick every video" });
  await expect(header).toHaveAttribute("aria-checked", "mixed");
  await expect(details.getByRole("button", { name: "Download 25 videos" })).toBeVisible();
  await listOf(details)
    .getByRole("row", { name: /Fixture b001/ })
    .click();
  await expect(details.getByText("24 of 300 ticked")).toBeVisible();
  await expect(details.getByRole("button", { name: "Download 24 videos" })).toBeVisible();
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await page.getByRole("menuitem", { name: "Tick all, but the ones you have" }).click();
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await expect(restOf(details)).toContainText("11–300: the other 290 videos");
  await expect(header).toHaveAttribute("aria-checked", "true");
});

test("after Untick all, which unticks the rest too, Download starts only the ones ticked by hand", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  const list = listOf(details);
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "Tick all, but the ones you have" }),
  ).toBeDisabled();
  await page.getByRole("menuitem", { name: "Untick all" }).click();
  await expect(details.getByText("0 of 300 ticked")).toBeVisible();
  await expect(details.locator("footer")).toContainText("Nothing to download yet.");
  await expect(restOf(details)).toHaveAttribute("aria-selected", "false");
  await expect(list.getByRole("row", { name: /Fixture b002/ })).toContainText("Unticked by you");
  // With nothing ticked there is nothing to untick, and all can be ticked.
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Untick all" })).toBeDisabled();
  await expect(
    page.getByRole("menuitem", { name: "Tick all, but the ones you have" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await list.getByRole("row", { name: /Fixture b002/ }).click();
  await list.getByRole("row", { name: /Fixture b003/ }).click();
  await details.getByRole("button", { name: "Download 2 videos" }).click();
  await showsDetails(details);
  // Finished, they are in Done.
  await toDone(page);
  await expect(
    started(page, "Fixture playlist of 300").getByText(/^2 videos · Finished/),
  ).toBeVisible();
});

test("Invert, in the Tick menu, ticks the videos unticked and unticks the ticked, the rest not listed yet included; with a find on, only the videos it shows", async () => {
  const { page, a11y } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  const list = listOf(details);
  await list.getByRole("row", { name: /Fixture b001/ }).click();
  await expect(details.getByText("299 of 300 ticked")).toBeVisible();
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  const invert = page.getByRole("menuitem", { name: "Invert ticks, but the ones you have" });
  await expect(invert).toBeVisible();
  await a11y("the chooser's Tick menu");
  await invert.click();
  await expect(details.getByText(/^1 of 300 ticked/)).toBeVisible();
  await expect(list.getByRole("row", { name: /Fixture b001/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(list.getByRole("row", { name: /Fixture b002/ })).toHaveAttribute(
    "aria-selected",
    "false",
  );
  await expect(restOf(details)).toHaveAttribute("aria-selected", "false");
  await expect(details.getByRole("button", { name: "Download 1 video" })).toBeVisible();

  await details.getByRole("searchbox", { name: "Find by title" }).fill("b00");
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await page.getByRole("menuitem", { name: "Invert the 9 shown, but the ones you have" }).click();
  await expect(details.getByText(/^8 of 300 ticked/)).toBeVisible();
  await expect(list.getByRole("row", { name: /Fixture b001/ })).toHaveAttribute(
    "aria-selected",
    "false",
  );
  await expect(list.getByRole("row", { name: /Fixture b009/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("a video unticked stays out while the videos of the ticked rest, listed later, come in ticked", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  await listOf(details)
    .getByRole("row", { name: /Fixture b001/ })
    .click();
  await expect(details.getByText("299 of 300 ticked")).toBeVisible();
  // The row says who unticked it; the ticked ones say nothing.
  await expect(await entryOf(details, "Fixture b001")).toContainText("Unticked by you");
  await expect(await entryOf(details, "Fixture b002")).not.toContainText("Unticked by you");
  await restOf(details)
    .getByRole("button", { name: /^List \d+ more$/ })
    .click();
  await expect(await entryOf(details, "Fixture b015")).toHaveAttribute("aria-selected", "true");
  await expect(await entryOf(details, "Fixture b001")).toHaveAttribute("aria-selected", "false");
  await expect(restOf(details)).toHaveAttribute("aria-selected", "true");
});

test("the videos of the unticked rest, listed later, come in unticked and stay so when another video is ticked or unticked", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  const more = restOf(details).getByRole("button", { name: /^List \d+ more$/ });
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await restOf(details).click();
  await expect(details.getByText(/^10 of 300 ticked/)).toBeVisible();
  await more.click();
  await expect(await entryOf(details, "Fixture b015")).toHaveAttribute("aria-selected", "false");
  await (await entryOf(details, "Fixture b002")).click();
  await expect(details.getByText(/^9 of 300 ticked/)).toBeVisible();
  await expect(await entryOf(details, "Fixture b015")).toHaveAttribute("aria-selected", "false");
  await more.click();
  await expect(await entryOf(details, "Fixture b025")).toHaveAttribute("aria-selected", "false");
});

test("a find's Invert turns only the videos it shows, the unticked rest's videos listed later staying unticked", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  await restOf(details).click();
  await expect(details.getByText(/^10 of 300 ticked/)).toBeVisible();
  await restOf(details)
    .getByRole("button", { name: /^List \d+ more$/ })
    .click();
  await (await entryOf(details, "Fixture b002")).click();
  await expect(details.getByText(/^9 of 300 ticked/)).toBeVisible();
  // Invert of the 9 a find shows: b002 ticked again, the eight others unticked, b010 and b015
  // as they were.
  await details.getByRole("searchbox", { name: "Find by title" }).fill("b00");
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await page.getByRole("menuitem", { name: "Invert the 9 shown, but the ones you have" }).click();
  await expect(details.getByText(/^2 of 300 ticked/)).toBeVisible();
  await expect(details.getByRole("button", { name: "Download 2 videos" })).toBeVisible();
  await details.getByRole("searchbox", { name: "Find by title" }).fill("");
  await expect(await entryOf(details, "Fixture b010")).toHaveAttribute("aria-selected", "true");
  await expect(await entryOf(details, "Fixture b015")).toHaveAttribute("aria-selected", "false");
});

// A list's question in a tall window, and how far the pane's view reaches past the choices'
// search, once the list has measured its room.
const tallRoom = async (name: string) => {
  const { page } = await journey(browser, name, { width: 1100, height: 1500 });
  const details = await openDetails(page);
  await expect(listOf(details)).toBeVisible();
  await expect(sectionOf(details, "Library")).toBeVisible();
  return () =>
    details.evaluate((pane) => {
      const grid = pane.querySelector<HTMLElement>("[role=grid]")!;
      let host = grid.parentElement!;
      while (!/auto|scroll/.test(getComputedStyle(host).overflowY)) host = host.parentElement!;
      const inner = grid.querySelector<HTMLElement>("div[class*=overflow-y-auto]")!;
      return {
        list: grid.getBoundingClientRect().height,
        choicesIn:
          host.getBoundingClientRect().bottom -
          pane.querySelector("[type=search][aria-label='Search choices']")!.getBoundingClientRect()
            .bottom,
        innerScrolls: inner.scrollHeight - inner.clientHeight,
      };
    });
};

test("in a tall window a long list fills the room the pane leaves and scrolls inside it, the top of the choices under it in sight", async () => {
  const longNow = await tallRoom("big-list");
  await expect.poll(async () => (await longNow()).list).toBeGreaterThan(448);
  const long = await longNow();
  expect(long.choicesIn).toBeGreaterThan(0);
  expect(long.choicesIn).toBeLessThan(200);
  expect(long.innerScrolls).toBeGreaterThan(0);
});

test("in a tall window a short list takes only its rows", async () => {
  const shortNow = await tallRoom("list-question");
  await expect.poll(async () => (await shortNow()).innerScrolls).toBe(0);
});

test("a row redrawn while it holds focus takes focus back without scrolling the pane, so a press on List more lower in it still lands", async () => {
  // A window too short for the pane to hold the list's least room, so the pane scrolls.
  const { page } = await journey(browser, "big-list-short-pages", { width: 1100, height: 480 });
  const details = await openDetails(page);
  const row = listOf(details).getByRole("row", { name: /Fixture b001/ });
  const more = restOf(details).getByRole("button", { name: /^List \d+ more$/ });
  await expect(row).toBeVisible();
  await more.scrollIntoViewIfNeeded();
  const scrolled = () =>
    more.evaluate((el) => {
      let p = el.parentElement;
      while (
        p &&
        !(/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 40)
      )
        p = p.parentElement;
      return p?.scrollTop ?? -1;
    });
  const top = await scrolled();
  expect(top).toBeGreaterThan(0);
  const at = (await more.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  // Redrawn as the window draws a row that moved: the element is replaced, which fires no blur,
  // and the list gives the new one the focus.
  await row.evaluate((el) => {
    el.focus({ preventScroll: true });
    el.replaceWith(el.cloneNode(true));
  });
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(await scrolled()).toBe(top);
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __listMore: unknown[] }).__listMore.length),
    )
    .toBeGreaterThan(0);
});

test("Download keeps every video but the one unticked, once more are listed, the ones still not listed included", async () => {
  const { page, scenario } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  await listOf(details)
    .getByRole("row", { name: /Fixture b001/ })
    .click();
  await expect(details.getByText("299 of 300 ticked")).toBeVisible();
  await restOf(details)
    .getByRole("button", { name: /^List \d+ more$/ })
    .click();
  await expect(await entryOf(details, "Fixture b015")).toBeVisible();
  await details.getByRole("button", { name: "Download 299 videos" }).click();
  await showsDetails(details);
  // The walk lists the rest after the answer, deciding each entry it lists:
  // b021 wasn't listed when the answer was sent, the pane having listed to b020.
  expect(await decided(scenario, ["b001", "b002", "b021"])).toEqual({
    b001: "not_picked",
    b002: "kept",
    b021: "kept",
  });
});

test("the rest row keeps its words together while it lists, its buttons wrapping under them rather than the label breaking into short lines", async () => {
  const { page } = await journey(browser, "big-list-short-pages", { width: 1000, height: 760 });
  const details = await openDetails(page);
  // The listing's pages come one at a time, so the row is drawn listing many times: each draw's lines are kept.
  await page.evaluate(() => {
    const lines: number[] = [];
    (window as unknown as { restLines: number[] }).restLines = lines;
    new MutationObserver(() => {
      const row = [...document.querySelectorAll("[role=row]")].find((r) =>
        r.textContent?.includes("listing…"),
      );
      const label = row?.querySelector("[role=gridcell] > span:not(:first-child)");
      if (!label) return;
      lines.push(
        label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight),
      );
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await restOf(details).getByRole("button", { name: "List all" }).click();
  await expect(restOf(details)).toHaveCount(0);
  const lines = await page.evaluate(() => (window as unknown as { restLines: number[] }).restLines);
  expect(lines.length).toBeGreaterThan(0);
  expect(Math.max(...lines)).toBeLessThan(2);
});

test("a Mix longer than the load limit lists whole at once in its chooser, the load limit's first 100 ticked, as its Download keeps them: no rest row, no List more", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/mix-long");
  await expect(pasteRow(page, "Fixture long Mix")).toContainText("150 videos");
  await page.getByRole("button", { name: "Choose first…" }).click();
  const details = page.getByRole("complementary", { name: /^Choose from the / });
  await expect(details.getByText("100 of 150 ticked")).toBeVisible();
  await expect(details.getByRole("row", { name: /not listed yet|The rest/ })).toHaveCount(0);
  await expect(details.getByRole("button", { name: /^List / })).toHaveCount(0);
  await expect(details.getByRole("button", { name: "Download 100 videos" })).toBeVisible();
});

test("a playlist's rest row says how many of the videos not listed yet you have, once an earlier look listed them", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  type Rec = { readonly [k: string]: any };
  // As any client does it: one of the playlist's videos downloaded, then a look at the
  // playlist that listed it whole, so the library knows the video is in it.
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        const add = (url: string, choices?: Rec) =>
          Effect.map(
            s.call("add", {
              inputs: [{ _tag: "link", url }],
              ...(choices ? { choices } : {}),
            } as never),
            (r) => (r as Rec)["tasks"][0]["ref"] as Rec,
          );
        const video = yield* add("http://fixture.test/item/b150");
        yield* s.call("wait", { ref: video } as never);
        const list = yield* add("http://fixture.test/list/big-list", { "*": "ask" });
        yield* s.call("wait", { ref: list } as never);
        const asked = (yield* s.call("get", { ref: list } as never)) as Rec;
        const entries = (r: Rec) =>
          (r["state"]["question"]?.["prompts"] as ReadonlyArray<Rec> | undefined)?.find(
            (p) => p["_tag"] === "entries",
          );
        const all = (asked["state"]["question"]["actions"] as ReadonlyArray<Rec>).find(
          (x) => x["code"] === "list_all",
        )!;
        const { _tag, ...payload } = all["call"] as Rec;
        // Watched from before List all, so its end is seen however soon it comes.
        const listedWhole = yield* s.watch({ of: list } as never).pipe(
          Stream.filter((e) => (e as Rec)["_tag"] === "record"),
          Stream.map((e) => entries((e as Rec)["record"])),
          Stream.filter((p) => p !== undefined && p["more"] === false && p["listing"] !== true),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* s.call(_tag, payload as never);
        yield* Fiber.join(listedWhole);
      }),
    ),
  );
  // Pasted again, the list is looked up afresh, its first page listed.
  await pasteLinks(page, "http://fixture.test/list/big-list");
  await expect(pasteRow(page, "Fixture playlist of 300")).toContainText("300 videos");
  await page.getByRole("button", { name: "Choose first…" }).click();
  const details = page.getByRole("complementary", { name: /^Choose from the / });
  await expect(restOf(details)).toContainText(
    "101–300: the other 200 videos · not listed yet; you have 1 of them",
  );
});

test("a list of over a thousand reads every count with its thousands separator, and its rest row is readable whole", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/huge-list");
  await expect(pasteRow(page, "Fixture playlist of 1,100")).toContainText("1,100 videos");
  await page.getByRole("button", { name: "Choose first…" }).click();
  const details = page.getByRole("complementary", { name: /^Choose from the / });
  // The load limit's first 100, as the bar's Download takes them.
  await expect(details.getByText("100 of 1,100 ticked")).toBeVisible();
  await expect(restOf(details)).toContainText("the other 1,000 videos · not listed yet");
  await expect(restOf(details).getByText("not listed yet")).toBeInViewport({ ratio: 1 });
});

test("Choose, on a queued list's question, moves focus to the pane's title, where Cmd or Ctrl+Enter downloads what is ticked", async () => {
  const { page } = await journey(browser, "big-list");
  await page.getByRole("button", { name: "Choose", exact: true }).click();
  const details = page.getByRole("complementary", { name: /^Choose from the / });
  await expect(details.getByRole("heading", { name: "Fixture playlist of 300" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByRole("complementary", { name: /^Download details/ })).toBeVisible();
  await expect(page.getByText("Waiting for your choices")).toHaveCount(0);
});

test("Find looks only in what is listed and says so, offering to list all, which lists the rest into the find; the count says how many ticked videos a find hides", async () => {
  const { page } = await journey(browser, "big-list");
  const details = await openDetails(page);
  const find = details.getByRole("searchbox", { name: "Find by title" });
  // Its "/" key badge shows while Find is idle and goes while it has focus.
  const badge = details.locator("kbd", { hasText: "/" });
  await expect(badge).toBeVisible();
  await find.fill("b01");
  await expect(badge).toBeHidden();
  await expect(details.getByText("Found among the 100 listed so far.")).toBeVisible();
  await find.fill("b25");
  await expect(details.getByText("No video matches among the 100 listed so far.")).toBeVisible();
  await details.getByRole("button", { name: "List all 300" }).click();
  await expect(listOf(details).getByRole("row", { name: /Fixture b250/ })).toBeVisible();
  await expect(restOf(details)).toHaveCount(0);
  await expect(details.getByText(/listed so far/)).toHaveCount(0);
  await find.fill("b999");
  await expect(details.getByText("No video matches.", { exact: true })).toBeVisible();

  await find.fill("b00");
  await expect(details.getByText("300 of 300 ticked · 291 of them hidden by Find")).toBeVisible();
  // With a find on, the Tick menu acts on the videos it shows only.
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "Tick the 9 shown, but the ones you have" }),
  ).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Untick the 9 shown" })).toBeEnabled();
  await page.keyboard.press("Escape");
});

test("by keys alone: / goes to Find, from the list or the pane's footer, and Down arrow back to the list; Space unticks a video and Shift with an arrow carries that onto the next; End reaches the rest, Space turns it; Escape in a find clears it, the pane staying", async () => {
  const { page } = await journey(browser, "big-list");
  const details = await openDetails(page);
  const list = listOf(details);
  const find = details.getByRole("searchbox", { name: "Find by title" });
  const row = (t: string) => list.getByRole("row", { name: new RegExp(t) });
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await tabTo(page, list.locator("[role=row][tabindex='0']"), "the list");
  await page.keyboard.press("/");
  await expect(find).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(row("Fixture b001")).toBeFocused();

  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(row("Fixture b003")).toBeFocused();
  for (const t of ["b001", "b002", "b003"])
    await expect(row(`Fixture ${t}`)).toHaveAttribute("aria-selected", "false");
  await expect(row("Fixture b004")).toHaveAttribute("aria-selected", "true");

  await page.keyboard.press("End");
  await expect(restOf(details)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(restOf(details)).toHaveAttribute("aria-selected", "false");
  const download = details.getByRole("button", { name: "Download 97 videos" });
  await expect(download).toBeVisible();
  await tabTo(page, download, "Download");
  await page.keyboard.press("/");
  await expect(find).toBeFocused();
  await expect(find).toHaveValue("");

  await find.fill("b01");
  await find.press("Escape");
  await expect(find).toHaveValue("");
  await expect(details).toBeVisible();
});

const hintOf = (page: Page) => page.locator("[data-slot=tooltip-content][data-open]");
const longer = (id: string) => `Fixture ${id}, a title that runs longer`;
// Each row's profile menu and the narrowest pane leave a longer title too little room.
const narrowPane = async (page: Page, details: Locator) => {
  await details.getByRole("button", { name: "A different profile for some" }).click();
  await tabTo(
    page,
    page.getByRole("separator", { name: "Resize the side pane" }),
    "the pane's border",
  );
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
};

test("a title the pane is too narrow for shows whole in a hint while its row has keyboard focus, which moves on with focus and closes as it leaves the list; a title that fits shows none", async () => {
  const { page } = await journey(browser, "big-list-short-pages", { width: 1100, height: 760 });
  const details = await openDetails(page);
  const list = listOf(details);
  const hint = hintOf(page);
  await tabTo(page, list.locator("[role=row][tabindex='0']"), "the list");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("row", { name: /Fixture b006/ })).toBeFocused();
  await expect(hint).toHaveCount(0);
  await narrowPane(page, details);
  await tabTo(page, list.locator("[role=row][tabindex='0']"), "the list");
  await expect(list.getByRole("row", { name: /Fixture b006/ })).toBeFocused();
  await expect(hint).toHaveText(longer("b006"));
  await page.keyboard.press("ArrowDown");
  await expect(hint).toHaveText(longer("b007"));
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("row", { name: /Fixture b008/ })).toBeFocused();
  await expect(hint).toHaveCount(0);
  await page.keyboard.press("ArrowUp");
  await expect(hint).toHaveText(longer("b007"));
  await page.keyboard.press("Tab");
  // The next stop may open a hint of its own, as the layer legend's does.
  await expect(hint.filter({ hasText: longer("b007") })).toHaveCount(0);
});

test("a title the pane is too narrow for shows whole in a hint on hover", async () => {
  const { page } = await journey(browser, "big-list-short-pages", { width: 1100, height: 760 });
  const details = await openDetails(page);
  await narrowPane(page, details);
  await listOf(details)
    .getByRole("row", { name: /Fixture b007/ })
    .getByText(longer("b007"))
    .hover();
  await expect(hintOf(page)).toHaveText(longer("b007"));
});

test("by keys alone: a title typed after the wheel scrolls the focused video out of view moves to it, every letter counting while the list redraws for it", async () => {
  const { page } = await journey(browser, "big-list");
  const details = await openDetails(page);
  const list = listOf(details);
  const row = (t: string) => list.getByRole("row", { name: new RegExp(t) });
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await tabTo(page, list.locator("[role=row][tabindex='0']"), "the list");
  await expect(row("Fixture b001")).toBeFocused();
  const box = (await list.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 2500);
  await expect(row("Fixture b001")).not.toBeInViewport();

  // Each letter comes the moment the last is handled, faster than a frame, as
  // from a fast typist on a busy machine: the list redraws without b001, which
  // it drew only while it had focus, before b002, which the first letter goes
  // to, is drawn and focused.
  await page.evaluate(
    (text) =>
      new Promise<void>((done) => {
        let at = 0;
        const next = () => {
          if (at === text.length) return done();
          const on = document.activeElement!;
          const k = text[at++]!;
          on.dispatchEvent(
            new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }),
          );
          queueMicrotask(next);
        };
        next();
      }),
    "fixture b054",
  );
  await expect(row("Fixture b054")).toBeFocused();
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
});

// Keys that come the moment the last is handled, faster than a frame, then
// two frames, so the moves' late focus has run before the test looks.
const keysFasterThanAFrame = (page: Page, keys: ReadonlyArray<string>) =>
  page.evaluate(
    (keys) =>
      new Promise<void>((done) => {
        let at = 0;
        const next = () => {
          if (at === keys.length)
            return requestAnimationFrame(() => requestAnimationFrame(() => done()));
          const k = keys[at++]!;
          document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }),
          );
          queueMicrotask(next);
        };
        next();
      }),
    keys,
  );

test("by keys alone: arrows pressed the moment a typed title's row is found, before it is drawn, end on the row they lead to", async () => {
  const { page } = await journey(browser, "big-list");
  const details = await openDetails(page);
  const list = listOf(details);
  const row = (t: string) => list.getByRole("row", { name: new RegExp(t) });
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await tabTo(page, list.locator("[role=row][tabindex='0']"), "the list");
  await expect(row("Fixture b001")).toBeFocused();

  await keysFasterThanAFrame(page, [..."fixture b051", "ArrowDown", "ArrowUp"]);
  await expect(row("Fixture b051")).toBeFocused();
});

/**
 * Types `text` as a person does, each key 10 ms after the one before by the
 * key's own time, however long the page takes over each. The list's typeahead
 * joins keys typed within a second of each other, and Playwright's typing
 * sends a key only once the page has handled the last, so on a busy machine
 * its keys come seconds apart and a title's letters fall into separate finds.
 */
async function typeQuickly(page: Page, text: string) {
  // One session for the page, which ends with its context: opening one for
  // each typing took a visible part of a Windows runner's second.
  const cdp = await (inputSessions.get(page) ??
    inputSessions.set(page, page.context().newCDPSession(page)).get(page)!);
  const at = Date.now() / 1000;
  for (const [i, ch] of [...text].entries()) {
    const code = ch === " " ? "Space" : /\d/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`;
    // A space's, a digit's and a Latin letter's key codes are their capitals' character codes.
    const vk = ch.toUpperCase().charCodeAt(0);
    const key = { key: ch, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      text: ch,
      timestamp: at + i / 100,
      ...key,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      timestamp: at + i / 100 + 0.005,
      ...key,
    });
  }
}
const inputSessions = new WeakMap<Page, Promise<CDPSession>>();

test("by keys alone: typing a title's first letters, a space among them, moves to it", async () => {
  const { page } = await journey(browser, "big-list");
  const details = await openDetails(page);
  const list = listOf(details);
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await tabTo(page, list.locator("[role=row][tabindex='0']"), "the list");
  await typeQuickly(page, "fixture b05");
  await expect(list.getByRole("row", { name: /Fixture b050/ })).toBeFocused();
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
});

test("by keys alone: Shift+Space turns every video from the last one turned as the focused one turns", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  const list = listOf(details);
  const row = (t: string) => list.getByRole("row", { name: new RegExp(t) });
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await tabTo(page, list.locator("[role=row][tabindex='0']"), "the list");

  // Home, as any key but a letter, ends the typing; an arrow too, so Space ticks again.
  // Home focuses a row scrolled out of view a frame later, once it is drawn.
  const typeTo = async (t: string) => {
    await page.keyboard.press("Home");
    await expect(row("Fixture b001")).toBeFocused();
    await typeQuickly(page, `fixture ${t}`);
  };
  const space = async (t: string) => {
    await typeTo(t);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await expect(row(`Fixture ${t}`)).toBeFocused();
    await page.keyboard.press("Space");
  };
  await space("b007");
  await space("b004");
  await expect(details.getByText("298 of 300 ticked")).toBeVisible();
  await typeTo("b007");
  await expect(row("Fixture b007")).toBeFocused();
  await page.keyboard.press("Shift+Space");
  for (const t of ["b004", "b005", "b006", "b007"])
    await expect(row(`Fixture ${t}`)).toHaveAttribute("aria-selected", "true");
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
});

// Listed 10 at a time, so the first 12 lie past the first page, and Download
// waits only for their entry probes, which run two at a time.
test("Only the first 12 you don't have lists as far as it needs and ticks just those, the rest unticked, and Download keeps them", async () => {
  const { page, scenario } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  await expect(restOf(details)).toContainText("11–300");
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await page.getByRole("menuitem", { name: "Only the first… you don't have" }).click();
  await details.getByRole("textbox", { name: "How many to tick" }).fill("12");
  await details.getByRole("textbox", { name: "How many to tick" }).press("Enter");
  await expect(details.getByText("12 of 300 ticked")).toBeVisible();
  await expect(await entryOf(details, "Fixture b012")).toHaveAttribute("aria-selected", "true");
  await expect(restOf(details)).toHaveAttribute("aria-selected", "false");

  await details.getByRole("button", { name: "Download 12 videos" }).click();
  await showsDetails(details);
  expect(await decided(scenario, ["b001", "b012", "b013"])).toEqual({
    b001: "kept",
    b012: "kept",
    b013: "not_picked",
  });
});

/**
 * Unticks all, ticks b002 if `first`, and adds positions 5 to 25 to the
 * ticks: on a list listed 10 at a time, from the first page to two pages past it.
 */
const addPositions = async (page: Page, details: Locator, first: boolean) => {
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await page.getByRole("menuitem", { name: "Untick all" }).click();
  if (first)
    await listOf(details)
      .getByRole("row", { name: /Fixture b002/ })
      .click();
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await page.getByRole("menuitem", { name: "Positions…" }).click();
  await expect(details.getByRole("textbox", { name: "From position" })).toHaveAttribute(
    "placeholder",
    "from",
  );
  await expect(details.getByRole("textbox", { name: "To position" })).toHaveAttribute(
    "placeholder",
    "to",
  );
  await details.getByRole("textbox", { name: "From position" }).fill("5");
  await details.getByRole("textbox", { name: "To position" }).fill("25");
  await details.getByRole("textbox", { name: "To position" }).press("Enter");
};

test("Positions… adds a playlist's positions to the ticks, listing up to the last first", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  await addPositions(page, details, false);
  await expect(details.getByText("21 of 300 ticked")).toBeVisible();
  await expect(restOf(details)).toContainText("26–300");
  for (const [t, on] of [
    ["b004", "false"],
    ["b005", "true"],
    ["b025", "true"],
  ])
    await expect(await entryOf(details, `Fixture ${t}`)).toHaveAttribute("aria-selected", on!);
});

test("Positions… keeps the ticks made before it", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  await addPositions(page, details, true);
  await expect(details.getByText("22 of 300 ticked")).toBeVisible();
  await expect(await entryOf(details, "Fixture b002")).toHaveAttribute("aria-selected", "true");
});

test("a channel's uploads, listed newest first, offer no Positions…; Oldest first lists them all and shows the oldest by date at the top, the ticks kept", async () => {
  const { page } = await journey(browser, "uploads-question");
  const details = await openDetails(page);
  const list = listOf(details);
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Untick all" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Positions…" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await list.getByRole("row", { name: /Fixture b001/ }).click();

  await details.getByRole("button", { name: "Order: As listed (newest first)" }).click();
  // A list listed newest first still offers Newest first, beside the order it is listed in.
  await expect(page.getByRole("menuitemradio")).toHaveText([
    "As listed (newest first)",
    "Newest first",
    "Oldest first",
  ]);
  await page.getByRole("menuitemradio", { name: "Oldest first" }).click();
  await expect(restOf(details)).toHaveCount(0);
  // b149 is dated a day before b150, though listed above it.
  await expect(list.getByRole("row").first()).toContainText("Fixture b149");
  await expect(details.getByText("149 of 150 ticked")).toBeVisible();
  await expect(await entryOf(details, "Fixture b001")).toHaveAttribute("aria-selected", "false");
});

test("Add without starting, on Download's arrow, asks the yes to an unknown number of downloads as Download does, worded as adding them paused, then adds them paused", async () => {
  const { page } = await journey(browser, "uncounted-question");
  const details = await openDetails(page);
  await details.getByRole("button", { name: "More ways to download" }).click();
  await page.getByRole("menuitem", { name: "Add without starting" }).click();
  const ask = details.getByRole("group", { name: "Add an unknown number of downloads paused?" });
  await ask.getByRole("button", { name: "Add them paused" }).click();
  await showsDetails(details);
  await expect(
    page.getByRole("rowgroup", { name: /^Paused/ }).getByText("Fixture uncounted playlist"),
  ).toBeVisible();
});

test("List more says how many it lists only when the list's count is known, never more than is left: a list its site doesn't count offers it with no number", async () => {
  // 150 uploads, 100 listed: a page would be 100, but 50 are left.
  const counted = await openDetails((await journey(browser, "uploads-question")).page);
  await expect(restOf(counted).getByRole("button", { name: "List 50 more" })).toBeVisible();
  const { page } = await journey(browser, "uncounted-question");
  const details = await openDetails(page);
  await expect(restOf(details).getByRole("button", { name: "List more" })).toBeVisible();
  await expect(restOf(details).getByRole("button", { name: /^List \d+ more$/ })).toHaveCount(0);
});

test("a list's entry its filters would leave out shows why, and no click or Tick all ticks it", async () => {
  const { page, a11y } = await journey(browser, "list-question");
  const details = await openDetails(page);
  const list = listOf(details);
  const out = list.getByRole("row", { name: /Fixture p004/ });
  await expect(out).toContainText("Filtered out by “Title contains”");
  await expect(out).toHaveAttribute("aria-disabled", "true");
  await expect(list.getByRole("row", { selected: true })).toHaveCount(4);
  await expect(details.getByText("4 of 5 ticked")).toBeVisible();
  await a11y("a list's entries, one left out by a filter");

  // A person can still click it; the click must tick nothing.
  await out.click({ force: true });
  await expect(out).toHaveAttribute("aria-selected", "false");
  await expect(details.getByText("4 of 5 ticked")).toBeVisible();
  await details.getByRole("checkbox", { name: "Tick every video" }).click();
  await details.getByRole("checkbox", { name: "Tick every video" }).click();
  await expect(out).toHaveAttribute("aria-selected", "false");
  await expect(details.getByText("4 of 5 ticked")).toBeVisible();
});

test("with an entry its filters leave out, a list's Download keeps the ones ticked by hand", async () => {
  const { page } = await journey(browser, "list-question");
  const details = await openDetails(page);
  const list = listOf(details);
  await expect(list.getByRole("row", { name: /Fixture p004/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await list.getByRole("row", { name: /Fixture p002/ }).click();
  await details.getByRole("button", { name: "Download 3 videos" }).click();
  await showsDetails(details);
  // Once all are done, the playlist's row in Done counts the downloads its
  // answer kept.
  await toDone(page);
  await expect(
    started(page, "Fixture playlist").filter({ hasText: /3 videos · Finished/ }),
  ).toBeVisible();
  // The playlist's own row shows, and counts as none of the 3.
  await expect(
    page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Finished 3 downloads" }),
  ).toBeVisible();
});

test("a list's Download that would start an unknown number of downloads asks the yes in place first: Back or Escape steps back to the question", async () => {
  const { page, a11y } = await journey(browser, "uncounted-question");
  const details = await openDetails(page);
  const download = details.getByRole("button", { name: "Download", exact: true });
  const ask = details.getByRole("group", { name: "Start an unknown number of downloads?" });
  // The list can't be counted: its count says how many of the listed are ticked, and the rest.
  await expect(details.getByText(/^\d+ of \d+ listed ticked, and the rest/)).toBeVisible();
  await download.click();
  await expect(ask).toHaveAccessibleDescription("Arroxy can't count them before they start.");
  // Not Start them: a second Enter on Download must start nothing.
  await expect(ask.getByRole("button", { name: "Back" })).toBeFocused();
  await a11y("a list's answer asking the yes to its size");

  await ask.getByRole("button", { name: "Back" }).click();
  await expect(ask).toBeHidden();
  await expect(download).toBeFocused();
  await download.click();
  await expect(ask.getByRole("button", { name: "Back" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toBeHidden();
  await expect(listOf(details)).toBeVisible();
  await expect(download).toBeFocused();
});

test("a list's Download that would start an unknown number of downloads, said yes to with Start them, starts the downloads", async () => {
  const { page } = await journey(browser, "uncounted-question");
  const details = await openDetails(page);
  const ask = details.getByRole("group", { name: "Start an unknown number of downloads?" });
  // How many of its videos are done: its site says no count to be out of.
  const going = started(page, "Fixture uncounted playlist").getByText(/\d+ videos? · Downloading/);
  await expect(going).toHaveCount(0);
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await ask.getByRole("button", { name: "Start them" }).click();
  await showsDetails(details);
  await expect(going).toBeVisible();
});

test("a pick made while a list's answer asks the yes to its size drops the ask, which was of the picks before it", async () => {
  const { page } = await journey(browser, "uncounted-question");
  const details = await openDetails(page);
  const ask = details.getByRole("group", { name: "Start an unknown number of downloads?" });
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(ask).toBeVisible();
  await restOf(details).click();
  await expect(ask).toBeHidden();
  await expect(details.getByRole("button", { name: /^Download \d+ videos$/ })).toBeVisible();
});

test("two List more presses in a row each list further than the last, and List more keeps its focus while it waits for the core", async () => {
  const { page } = await journey(browser, "big-list-short-pages");
  const details = await openDetails(page);
  const more = restOf(details).getByRole("button", { name: /^List \d+ more$/ });
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  // How far each List more the window sends asks the core to list.
  await page.evaluate(() => {
    const w = window as unknown as { asked: number[] };
    w.asked = [];
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (d) {
      const to = typeof d === "string" ? /"list":\{"to":(\d+)\}/.exec(d)?.[1] : undefined;
      if (to !== undefined) w.asked.push(Number(to));
      return send.call(this, d);
    };
  });
  const asked = () => page.evaluate(() => (window as unknown as { asked: number[] }).asked);
  // A question drawn anew would forget the List more it sent, and so let the same one go twice.
  const grid = await listOf(details).elementHandle();

  // List more is busy until a record shows the core took the first, and keeps focus meanwhile, so
  // the second press, which waits for it to be enabled, asks for the next page.
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(more).toBeFocused();
  await expect(more).toBeEnabled();
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(asked).toHaveLength(2);
  const [first, second] = await asked();
  expect(second).toBeGreaterThan(first!);
  expect(await grid!.evaluate((h) => h.isConnected)).toBe(true);
});

test("a list question's folder name, labelled List folder, is an asked row of its choices with the file name's field buttons, each naming what it adds in a hint a keyboard user sees", async () => {
  const { page } = await journey(browser, "list-question");
  const details = await openDetails(page);
  await openAll(details);
  await expect(rowOf(details, "List folder")).toHaveAttribute("data-asked");
  const panel = await panelOf(rowOf(details, "List folder"));
  await expect(panel.getByRole("textbox", { name: "List folder" })).toHaveValue("{list}");
  const fields = panel.getByRole("group", { name: "Fields you can put in the name" });
  await expect(fields).toBeVisible();
  await tabTo(page, fields.getByRole("button").first(), "the first field button");
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    /^Adds \{\w+\} to the name$/,
  );
});

/**
 * b010 given 480p by its menu, which Right arrow reaches, and the ticked
 * videos a Find of b00 shows 720p by Set profile, the footer counting each
 * profile's after each.  On a list listed 10 at a time, b001 to b010 are
 * the first page.
 */
const profilesForSome = async (page: Page, details: Locator) => {
  const list = listOf(details);
  await details.getByRole("button", { name: "A different profile for some" }).click();
  // Right arrow reaches a row's profile menu, which opens from the keyboard.
  await list.getByRole("row", { name: /Fixture b010/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(list.getByRole("combobox", { name: "Profile for Fixture b010" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("option", { name: "480p video" }).click();
  await expect(details.getByText("299 with 1080p video and 1 with 480p video")).toBeVisible();

  await details.getByRole("searchbox", { name: "Find by title" }).fill("b00");
  await list.getByRole("row", { name: /Fixture b005/ }).click();
  await details.getByRole("button", { name: "Set profile" }).click();
  await expect(page.getByText("Give the 8 listed")).toBeVisible();
  await page.getByRole("menuitem", { name: "720p for TVs" }).click();
  await expect(
    details.getByText("290 with 1080p video, 1 with 480p video, and 8 with 720p for TVs"),
  ).toBeVisible();
  // Set profile gave the unticked one none: ticked again, it takes the download's.
  await list.getByRole("row", { name: /Fixture b005/ }).click();
  await expect(
    details.getByText("291 with 1080p video, 1 with 480p video, and 8 with 720p for TVs"),
  ).toBeVisible();
  await details.getByRole("searchbox", { name: "Find by title" }).fill("");
};

test("with a different profile for some, a ticked video's menu, which Right arrow reaches, and Set profile on the ticked videos Find shows give them another profile, the footer counts each profile's, and Download starts each video with its own", async () => {
  const { page, scenario } = await journey(browser, "big-clip-list-short-pages");
  const details = await openDetails(page);
  await profilesForSome(page, details);
  await details.getByRole("button", { name: "Download 300 videos" }).click();
  await showsDetails(details);
  expect(await profilesOfTasks(scenario, ["c003", "c005", "c010", "c012"])).toEqual({
    c003: "builtin.tv_720p",
    c005: "add",
    c010: "builtin.480p",
    c012: "add",
  });
});

test("with a different profile for some, four profiles' counts stay one line beside Download at the default window, the rest behind a +N more that takes focus and opens the whole sentence", async () => {
  const { page } = await journey(browser, "big-clip-list-short-pages");
  const details = await openDetails(page);
  const list = listOf(details);
  await profilesForSome(page, details);
  await list.getByRole("row", { name: /Fixture b001/ }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.getByRole("option", { name: "720p video", exact: true }).click();
  // The whole sentence, which screen readers read, names all four profiles.
  const sentence = details.locator("footer .sr-only");
  await expect(sentence).toContainText("1 with 720p video");
  await expect(sentence).toContainText("7 with 720p for TVs");
  const whole = (await sentence.textContent())!;
  const more = details.getByRole("button", { name: /^\+\d+ more$/ });
  await expect(more).toBeVisible();
  // One line: the line's text is no taller than a line of the footer's small type.
  const line = more.locator("..");
  expect(await line.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(20);
  // Beside Download, on its row, not above it.
  const mine = (await line.boundingBox())!;
  const download = (await details
    .getByRole("button", { name: "Download 300 videos" })
    .boundingBox())!;
  expect(mine.x + mine.width).toBeLessThanOrEqual(download.x);
  expect(mine.y).toBeLessThan(download.y + download.height);
  expect(mine.y + mine.height).toBeGreaterThan(download.y);
  await more.focus();
  await expect(hintOf(page)).toHaveText(whole);
  // Hover opens it as well, once focus has gone to Download.
  await details.getByRole("button", { name: "Download 300 videos" }).focus();
  await expect(hintOf(page).filter({ hasText: whole })).toHaveCount(0);
  await more.hover();
  await expect(hintOf(page).filter({ hasText: whole })).toHaveCount(1);
});

test("with a different profile for some, a row turned away by its profile shows its whole title and reason on their own lines, beside its profile menu, at the default window", async () => {
  const { page } = await journey(browser, "big-clip-list-short-pages");
  const details = await openDetails(page);
  const list = listOf(details);
  await details.getByRole("button", { name: "A different profile for some" }).click();
  await details.getByRole("button", { name: "Set profile" }).click();
  await page.getByRole("menuitem", { name: "Images" }).click();
  const row = list.getByRole("row", { name: /Fixture b002/ });
  await expect(row).toContainText("Has no image part");
  await expect(row.getByRole("combobox")).toBeVisible();
  for (const text of [
    row.getByText("Fixture b002", { exact: true }),
    row.getByText("Has no image part"),
  ]) {
    // By the text's laid-out width, which a cut under a pixel still shows as "…" in.
    expect(
      await text.evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        return r.getBoundingClientRect().width <= el.getBoundingClientRect().width;
      }),
    ).toBe(true);
  }
});

test("with a different profile for some, Show filters by one, the download's own with the rest, or shows all again", async () => {
  const { page, a11y } = await journey(browser, "big-clip-list-short-pages");
  const details = await openDetails(page);
  const list = listOf(details);
  await profilesForSome(page, details);
  await details.getByRole("button", { name: "Show", exact: true }).click();
  // Each profile in use with the listed videos it holds, after "Every video".
  await expect(page.getByRole("menuitemradio")).toHaveText([
    "Every video",
    "1080p video · 1",
    "480p video · 1",
    "720p for TVs · 8",
  ]);
  await page.getByRole("menuitemradio", { name: "480p video" }).click();
  await expect(list.getByRole("row", { name: /Fixture b\d+/ })).toHaveCount(1);
  await expect(
    details.getByText("300 of 300 ticked · 299 of them hidden by the profile filter"),
  ).toBeVisible();
  await a11y("a playlist's chooser, a different profile for some");
  // The download's own shows the rest too, which takes it; Every video shows every row again.
  await details.getByRole("button", { name: "Showing 480p video" }).click();
  await page.getByRole("menuitemradio", { name: "1080p video" }).click();
  await expect(restOf(details)).toBeVisible();
  await expect(list.getByRole("row", { name: /Fixture b010/ })).toHaveCount(0);
  await expect(
    details.getByText("300 of 300 ticked · 9 of them hidden by the profile filter"),
  ).toBeVisible();
  await details.getByRole("button", { name: "Showing 1080p video" }).click();
  await page.getByRole("menuitemradio", { name: "Every video" }).click();
  await expect(list.getByRole("row", { name: /Fixture b010/ })).toBeVisible();
  await expect(details.getByText(/hidden by/)).toHaveCount(0);
});

test("with a different profile for some, a video given a profile that can't download it says why, goes unticked and uncounted by the footer, and given one that can, is ticked and counted again", async () => {
  const { page } = await journey(browser, "big-clip-list-short-pages");
  const details = await openDetails(page);
  const list = listOf(details);
  const b002 = list.getByRole("row", { name: /Fixture b002/ });
  const menu = list.getByRole("combobox", { name: "Profile for Fixture b002" });
  await details.getByRole("button", { name: "A different profile for some" }).click();
  await menu.click();
  await page.getByRole("option", { name: "Images" }).click();
  await expect(b002).toContainText("Has no image part");
  // At the default window the row reads whole: the title and the reason keep their room, and the
  // profile menu shrinks before either is cut.
  for (const text of [
    b002.getByText("Fixture b002", { exact: true }),
    b002.getByText("Has no image part"),
  ]) {
    expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await expect(b002).toHaveAttribute("aria-selected", "false");
  await expect(details.getByText("299 of 300 ticked")).toBeVisible();
  await expect(details.getByText("299 with 1080p video", { exact: true })).toBeVisible();

  await menu.click();
  await page.getByRole("option", { name: "480p video" }).click();
  await expect(b002).toHaveAttribute("aria-selected", "true");
  await expect(details.getByText("299 with 1080p video and 1 with 480p video")).toBeVisible();
});

test("a video the download's profile turns away offers a profile of its own, which a click on the video focuses, and one that keeps it ticks it and downloads it with that profile", async () => {
  const { page, scenario } = await journey(browser, "profile-filter-question");
  const details = await openDetails(page);
  const list = listOf(details);
  const p004 = list.getByRole("row", { name: /Fixture p004/ });
  await expect(p004).toContainText("Filtered out by “Title contains”");
  await details.getByRole("button", { name: "A different profile for some" }).click();
  const menu = list.getByRole("combobox", { name: "Profile for Fixture p004" });
  await p004.click({ position: { x: 8, y: 8 } });
  await expect(menu).toBeFocused();
  await menu.click();
  await page.getByRole("option", { name: "Everything" }).click();
  await expect(p004).not.toContainText("Filtered out");
  await expect(p004).toHaveAttribute("aria-selected", "true");
  await expect(details.getByText("4 with Not p004 and 1 with Everything")).toBeVisible();
  await details.getByRole("button", { name: "Download 5 videos" }).click();
  await showsDetails(details);
  expect(await profilesOfTasks(scenario, ["p003", "p004"])).toEqual({
    p003: "add",
    p004: "builtin.everything",
  });
});

test("one for all of them: the chooser's profile switcher gives the kept entries another profile and the download's own takes the pick back; the ticks stay and the choices asked stay offered under a line saying the downloads read the profile's except for the choices changed, or, once that profile is hidden, that it was removed", async () => {
  const { page, scenario } = await journey(browser, "big-clip-list-short-pages");
  const details = await openDetails(page);
  await listOf(details)
    .getByRole("row", { name: /Fixture b001/ })
    .click();
  const choices = details.locator("[data-asked]").first();
  await expect(choices).toBeVisible();
  await details.getByRole("button", { name: "Profile: 1080p video. Switch profile" }).click();
  const grid = page.getByRole("dialog", { name: "Switch profile" });
  // The pick covers the 299 downloads the ticks make.
  await expect(grid).toContainText("Only for these 299 downloads.");
  await grid.getByRole("button", { name: /^480p video/ }).click();
  await expect(
    details.getByRole("button", { name: "Profile: 480p video. Switch profile" }),
  ).toBeVisible();
  // The entries read that profile's choices except those changed here, which stay offered.
  await expect(
    details.getByText(
      "These downloads read 480p video, except for the choices you change here or set on this download.",
    ),
  ).toBeVisible();
  await expect(choices).toBeVisible();
  // Picking the download's own profile again takes the pick back, and the line with it.
  await details.getByRole("button", { name: "Profile: 480p video. Switch profile" }).click();
  await grid.getByRole("button", { name: /^1080p video/ }).click();
  await expect(details.getByText(/These downloads read/)).toHaveCount(0);
  await expect(choices).toBeVisible();
  await details.getByRole("button", { name: "Profile: 1080p video. Switch profile" }).click();
  await grid.getByRole("button", { name: /^480p video/ }).click();
  await expect(details.getByText("299 of 300 ticked")).toBeVisible();
  // Hidden elsewhere, as Profiles' Hide does, while the question is open.
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "profile", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly builtIn?: string }>;
        };
        const ref = found.records.find((r) => r.builtIn?.startsWith("480p"))!.ref;
        yield* c.call("remove", { batch: [{ ref }] } as never);
      }),
    ),
  );
  await expect(
    details.getByText("These downloads read a profile since removed: give them another."),
  ).toBeVisible();
});

test("one for all of them: Download keeps the kept entries with the profile picked for all of them, dropping the profiles given to some rows before, and leaves the add's own profile and the one this device's new downloads use", async () => {
  const { page, scenario } = await journey(browser, "big-clip-list-short-pages");
  const details = await openDetails(page);
  await details.getByRole("button", { name: "A different profile for some" }).click();
  await listOf(details).getByRole("combobox", { name: "Profile for Fixture b002" }).click();
  await page.getByRole("option", { name: "720p video" }).click();
  await details.getByRole("button", { name: "One for all of them" }).click();
  await listOf(details)
    .getByRole("row", { name: /Fixture b001/ })
    .click();
  await details.getByRole("button", { name: "Profile: 1080p video. Switch profile" }).click();
  await page
    .getByRole("dialog", { name: "Switch profile" })
    .getByRole("button", { name: /^480p video/ })
    .click();
  await expect(details.getByText("299 of 300 ticked")).toBeVisible();
  await details.getByRole("button", { name: "Download 299 videos" }).click();
  await showsDetails(details);
  // b001, unticked, is turned away; b002 is kept with the profile picked for all of them.
  expect(await profilesOfTasks(scenario, ["c001", "c002"])).toEqual({
    c001: "not_picked",
    c002: "builtin.480p",
  });
  // The walk has run: it was the answer that gave the entries the profile, never an edit of the add's.
  expect((await found<Spec>(scenario.data, "add")).map((a) => a.spec.profile)).toEqual([
    "builtin.1080p",
  ]);
  type Device = { readonly spec: { readonly activeProfile?: string } };
  const devices = await found<Device>(scenario.data, "device");
  expect(devices.length).toBeGreaterThan(0);
  expect(devices.map((d) => d.spec.activeProfile)).toEqual(["builtin.1080p"]);
});

test("under a named profile, picking another profile for all of them gives every kept entry it and sends no edit of the add's profile", async () => {
  const { page, scenario } = await journey(browser, "profile-filter-question");
  const details = await openDetails(page);
  const before = (await found<Spec>(scenario.data, "add")).map((a) => a.spec.profile);
  await details.getByRole("button", { name: /^Profile: .* Switch profile/ }).click();
  const grid = page.getByRole("dialog", { name: "Switch profile" });
  await grid.getByRole("button", { name: /^Everything/ }).click();
  await details.getByRole("button", { name: /^Download \d+ videos?/ }).click();
  await showsDetails(details);
  expect(await profilesOfTasks(scenario, ["p003", "p004"])).toEqual({
    p003: "builtin.everything",
    p004: "builtin.everything",
  });
  expect((await found<Spec>(scenario.data, "add")).map((a) => a.spec.profile)).toEqual(before);
});

/**
 * The items of `ids` the core kept, read as a user's agent does, once each
 * is decided or the playlist's task has ended: `channel-how-many`'s second
 * ref, as its channel's task waits on its own question.
 */
const keptOf = async (
  scenario: { readonly data: string; readonly refs: ReadonlyArray<object> },
  ids: ReadonlyArray<string>,
) =>
  Object.entries(await decided({ data: scenario.data, refs: [scenario.refs[1]!] }, ids))
    .flatMap(([id, d]) => (d === "kept" ? [id] : []))
    .sort();
const fivePlaylist = ["p001", "p002", "p003", "p004", "p005"];

test("a list's question of how many: Download counts what the list keeps, not the number typed; a number typed and then emptied leaves nothing to download; All of them, picked after it, stays picked when the details reopen, and Download answers all, keeping every entry", async () => {
  const { page, scenario, a11y } = await journey(browser, "channel-how-many");
  const row = page.locator("[role=row][data-key]").filter({ hasText: "Fixture playlist" });
  let details = await openDetails(page, row);
  const box = details.getByRole("textbox", { name: "How many to download" });
  await box.fill("2");
  await expect(details.getByRole("button", { name: "Download 2 videos" })).toBeEnabled();
  // The playlist has five: the first 9 of it are those five.
  await box.fill("9");
  await expect(details.getByRole("button", { name: "Download 5 videos" })).toBeEnabled();
  await box.fill("");
  await expect(details.getByRole("button", { name: "Download", exact: true })).toBeDisabled();
  await details.getByRole("radio", { name: "All of them" }).click();
  await a11y("a list's question of how many, All of them picked");
  await details.getByRole("button", { name: "Close", exact: true }).click();
  details = await openDetails(page, row);
  await expect(details.getByRole("radio", { name: "All of them" })).toBeChecked();
  await details.getByRole("button", { name: "Download 5 videos" }).click();
  await showsDetails(details);
  expect(await keptOf(scenario, fivePlaylist)).toEqual(fivePlaylist);
  // Keeping all five can't tell all from a count of 5 or more: what was sent is all.
  const adds = await found<{ readonly spec: { readonly choices: { readonly howMany?: unknown } } }>(
    scenario.data,
    "add",
  );
  expect(adds.map((a) => a.spec.choices.howMany).sort()).toEqual(["all", "ask"]);
});

test("a list's question of how many: Only the first 2, picked after All of them, downloads only the list's first two entries", async () => {
  const { page, scenario } = await journey(browser, "channel-how-many");
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: "Fixture playlist" }),
  );
  await details.getByRole("radio", { name: "All of them" }).click();
  await details.getByRole("radio", { name: "Only the first" }).click();
  await details.getByRole("textbox", { name: "How many to download" }).fill("2");
  await details.getByRole("button", { name: "Download 2 videos" }).click();
  await showsDetails(details);
  // Its walk ends having listed only as far as it needed, and it is in Done.
  await toDone(page);
  await expect(started(page, "Fixture playlist").getByText(/^2 videos · Finished/)).toBeVisible();
  expect(await keptOf(scenario, fivePlaylist)).toEqual(["p001", "p002"]);
});

test("a list's question of how many, its plan failed, counts no download from the answer before: Download names no number, and Ask again brings the count back", async () => {
  const { page } = await journey(browser, "channel-how-many");
  const core = await routeCore(page);
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: "Fixture playlist" }),
  );
  const box = details.getByRole("textbox", { name: "How many to download" });
  await box.fill("2");
  await expect(details.getByRole("button", { name: "Download 2 videos" })).toBeEnabled();
  const refusal = core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  await box.fill("3");
  await expect(details.getByText(planFailed)).toBeVisible();
  await expect(details.getByRole("button", { name: "Download", exact: true })).toBeEnabled();
  await expect(details.getByRole("button", { name: /^Download \d/ })).toHaveCount(0);
  refusal.lift();
  await details.locator("footer").getByRole("button", { name: "Ask again" }).click();
  await expect(details.getByRole("button", { name: "Download 3 videos" })).toBeEnabled();
  await expect(details.getByText(planFailed)).toHaveCount(0);
});

test("with a different profile for some, a failed plan leaves the footer's profile counts out, which were the answer before's, and says so; Ask again counts them again", async () => {
  const { page } = await journey(browser, "big-clip-list-short-pages");
  const core = await routeCore(page);
  const details = await openDetails(page);
  await profilesForSome(page, details);
  const counts = "291 with 1080p video, 1 with 480p video, and 8 with 720p for TVs";
  await expect(details.getByText(counts)).toBeVisible();
  const refusal = core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  await listOf(details)
    .getByRole("row", { name: /Fixture b005/ })
    .click();
  await expect(details.getByText(planFailed)).toBeVisible();
  await expect(details.getByText(/ with 1080p video/)).toHaveCount(0);
  refusal.lift();
  await details.locator("footer").getByRole("button", { name: "Ask again" }).click();
  await expect(
    details.getByText("290 with 1080p video, 1 with 480p video, and 8 with 720p for TVs"),
  ).toBeVisible();
  await expect(details.getByText(planFailed)).toHaveCount(0);
});

test("a List more the core refuses says why in the pane's foot, instead of leaving the button as it was", async () => {
  const { page } = await journey(browser, "big-list");
  const core = await routeCore(page);
  const details = await openDetails(page);
  const more = restOf(details).getByRole("button", { name: /^List \d+ more$/ });
  await expect(more).toBeVisible();
  // The core's refusal of an edit whose revision moved, as `front` gives it.
  core.refuse((sent) => /"list":\{"to":\d+\}/.test(sent), {
    _tag: "stale",
    message: "Changed since it was read",
    changed: [],
  });
  await more.click();
  await expect(details.getByRole("alert")).toContainText("Changed since it was read");
});

test("a question's Download isn't held while the pane's watch has sent nothing for its download, the pane showing the window's copy of it, and the Download is taken", async () => {
  const { page, scenario } = await journey(browser, "list-question");
  const core = await routeCore(page);
  const details = await openDetails(page);
  const download = details.getByRole("button", { name: /^Download \d+ videos$/ });
  await expect(download).toBeEnabled();
  const edit = (frameRate: number) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } });
          const t = got.records.find((r: any) => r.state._tag !== "done");
          yield* c.call("edit", {
            batch: [{ ref: t.ref, patch: { choices: { "quality.frameRate": frameRate } } }],
          } as never);
        }),
      ),
    );
  // The pane's watch is held from sending the change to the download.
  const first = core.holdWatch(
    (p) => p.includes('"ids":["t_'),
    (frame) => frame.includes('"quality.frameRate":30'),
  );
  await edit(30);
  await expect.poll(() => first.asked, { message: first.describe() }).toBeGreaterThan(0);
  // Nothing of it has reached the pane's watch yet, so the pane shows the window's copy. It reads 1
  // change (the scenario's title filter) until it reads again after the edit, then 2: wait for that,
  // and the Download not held.
  await expect(
    details.getByRole("status").filter({ hasText: "2 changes, only for these 4 downloads" }),
  ).toBeVisible();
  await expect(download).toBeEnabled();
  first.release();
  await download.click();
  // Taken: the question is answered, so its Download goes.
  await expect(download).toHaveCount(0);
});

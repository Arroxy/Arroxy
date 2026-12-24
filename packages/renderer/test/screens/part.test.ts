// "Part to download" in a download's question, on a real core, for the
// `part-picker` scenario's four videos: the course, 3:22:50 in 19
// chapters, the first "Introduction" and the rest numbered 01 to 18 in
// their titles (02 "Levels & Sub Levels" from 37:19, 04 from 1:02:01 to
// 1:25:53, 05 "Nanite" from 1:25:53 to 1:30:54), pasted with `?t=232`;
// the talk, 42:17 with no chapters; a video whose site gives no length;
// and a clip, whose link names 1:30 to 1:45 of a 12:00 stream.
// "Recorded" is the task's own layer after Download.
// Shows: choices, details, queue.
import type { Browser, Locator, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails, pasteLinks, pasteRow, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const titles = {
  course: "Unreal Engine 5 for Beginners: full course",
  talk: "A talk with no chapters",
  nolength: "A video whose length its site doesn't say",
  clip: "A clip of a stream",
} as const;
type Which = keyof typeof titles;

/** The task's own layer for one of the scenario's videos, as a user's agent reads it, those an interactive add accepted left in. */
const recorded = (data: string, which: Which) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const found = (yield* s.call("find", { of: { _tag: "task", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{
            readonly input: { readonly url?: string };
            readonly spec: { readonly choices: Readonly<Record<string, unknown>> };
          }>;
        };
        return found.records.find((t) => t.input.url?.includes(`/item/${which}`))!.spec.choices;
      }),
    ),
  );

/** Opens the question of one of the scenario's videos in the side pane, and its part picker. */
async function partOf(page: Page, which: Which) {
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: titles[which] }),
  );
  const part = details.getByRole("region", { name: /^Part to download/ });
  await expect(part).toBeVisible();
  return { details, part };
}
const summaryOf = (part: Locator) => part.getByRole("status");
const optionOf = (part: Locator, n: string) =>
  part.getByRole("option").filter({ has: part.page().locator(`span:text-is("${n}")`) });
const tickOf = (part: Locator, n: string) => optionOf(part, n).locator("[data-tick]");
const startField = (part: Locator) => part.getByRole("textbox", { name: "Start" });
const endField = (part: Locator) => part.getByRole("textbox", { name: "End" });
const downloadOf = (details: Locator) =>
  details.getByRole("button", { name: "Download", exact: true });
async function download(details: Locator) {
  await downloadOf(details).click();
  await expect(details).toBeHidden();
}

/** Every `section.range` the window asked the core to plan from now on, in order, as JSON. */
function plansSent(page: Page) {
  const sent: Array<string> = [];
  page.on("websocket", (ws) =>
    ws.on("framesent", (f) => {
      const text = typeof f.payload === "string" ? f.payload : f.payload.toString();
      if (!text.includes('"method":"plan"')) return;
      sent.push(/"section\.range":(\{[^}]*\}|"[a-z]+")/.exec(text)?.[1] ?? "none");
    }),
  );
  return sent;
}

test("ticking a chapter and then one further away takes every chapter between, which the summary names and Download records, the cut left as the layers give it", async () => {
  const { page, scenario, a11y } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "course");
  await expect(part).toContainText("Whole video · 3:22:50 · 19 chapters");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await expect(summaryOf(part)).toHaveText("Whole video · 3:22:50");
  // The timeline says how to use it, and the chapters' own hint is its own.
  await expect(part).toContainText(
    "Click a chapter, drag across chapters for several, or drag the white edges to any second (they stick to chapter edges).",
  );
  await expect(part).not.toContainText("Drag across the bar to mark a part");
  await tickOf(part, "02").click();
  await expect(summaryOf(part)).toHaveText(
    /^Chapter “Levels & Sub Levels” · 37:19 to 48:07 · 10:48 of 3:22:50/,
  );
  await tickOf(part, "04").click();
  await expect(summaryOf(part)).toHaveText(
    /^Chapters 02 to 04 · 37:19 to 1:25:53 · 48:34 of 3:22:50 · about \S+ [kMG]B$/,
  );
  await expect(part.getByRole("option", { selected: true })).toHaveCount(3);
  await expect(startField(part)).toHaveValue("37:19");
  await expect(endField(part)).toHaveValue("1:25:53");
  await a11y("a run of chapters picked");
  // Ticking the run's last chapter again shrinks the run to end before it.
  await tickOf(part, "04").click();
  await expect(summaryOf(part)).toHaveText(/^Chapters 02 to 03 · 37:19 to 1:02:01 /);
  await tickOf(part, "04").click();
  await download(details);
  const choices = await recorded(scenario.data, "course");
  expect(choices["section.range"]).toEqual({ from: 2_239_000, to: 5_153_000 });
  expect(choices["cut"]).toBe("accepted");
});

test("a click on a chapter, in the list or on the timeline, takes it alone, a second click on it the whole video again, and a Shift-click every chapter from the one clicked before", async () => {
  const { page } = await journey(browser, "part-picker");
  const { part } = await partOf(page, "course");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await optionOf(part, "02").click();
  await expect(summaryOf(part)).toHaveText(/^Chapter “Levels & Sub Levels” · /);
  await optionOf(part, "04").click({ modifiers: ["Shift"] });
  await expect(summaryOf(part)).toHaveText(/^Chapters 02 to 04 · 37:19 to 1:25:53 /);
  // A click on another chapter's block takes it alone, replacing the run.
  const block = async (i: number, shift = false) => {
    const b = part.locator(`[data-timeline] [data-block='${i}']`);
    const box = (await b.boundingBox())!;
    await b.click({
      position: { x: box.width / 2, y: box.height / 2 },
      ...(shift ? { modifiers: ["Shift" as const] } : {}),
    });
  };
  await block(9);
  await expect(summaryOf(part)).toHaveText(/^Chapter “Landscape” · 2:02:01 to 2:15:13 · 13:12 of /);
  await expect(part.getByRole("option", { selected: true })).toHaveCount(1);
  await block(14, true);
  await expect(summaryOf(part)).toHaveText(/^Chapters 09 to 14 · 2:02:01 to 2:53:31 /);
  await block(14);
  await expect(summaryOf(part)).toHaveText(/^Chapter “Foliage Tools” · /);
  await block(14);
  await expect(summaryOf(part)).toHaveText("Whole video · 3:22:50");
});

test("a part typed in the middle names the chapters it cuts into, each half ticked, and Download records it", async () => {
  const { page, scenario } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "course");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await startField(part).fill("1:10:00");
  await endField(part).fill("1:28:00");
  await expect(summaryOf(part)).toHaveText(
    /^Part of 04 to part of 05 · 1:10:00 to 1:28:00 · 18:00 of 3:22:50/,
  );
  await expect(part.locator("[role=option][aria-description='partly picked']")).toHaveCount(2);
  await expect(part.getByRole("option", { selected: true })).toHaveCount(0);
  // The timeline draws the part, its edges at the times typed.
  await expect(part.getByRole("slider", { name: "Start of the part" })).toHaveAttribute(
    "aria-valuetext",
    "1:10:00",
  );
  await expect(part.getByRole("slider", { name: "End of the part" })).toHaveAttribute(
    "aria-valuetext",
    "1:28:00",
  );
  await download(details);
  expect((await recorded(scenario.data, "course"))["section.range"]).toEqual({
    from: 4_200_000,
    to: 5_280_000,
  });
});

test("a video with no chapters has a timeline and the fields; seconds typed read back as a time once left, and Download records the part", async () => {
  const { page, scenario } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "talk");
  await expect(part).toContainText("Whole video · 42:17");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await expect(part.getByRole("listbox")).toHaveCount(0);
  await expect(part.getByRole("slider")).toHaveCount(2);
  await expect(part).toContainText("Type the times");
  await expect(part).toContainText(
    "Drag across the bar to mark a part, then fine-tune the edges or type the times.",
  );
  await expect(part).not.toContainText("drag across chapters for several");
  await startField(part).fill("300");
  await startField(part).blur();
  await expect(startField(part)).toHaveValue("5:00");
  await endField(part).fill("10:00");
  await endField(part).blur();
  await expect(summaryOf(part)).toHaveText(
    /^Part · 5:00 to 10:00 · 5:00 of 42:17 · about \S+ [kMG]B$/,
  );
  await download(details);
  expect((await recorded(scenario.data, "talk"))["section.range"]).toEqual({
    from: 300_000,
    to: 600_000,
  });
});

test("a video whose length isn't known shows only the fields, which say a time that isn't one once left and hold Download off until it is", async () => {
  const { page, scenario, a11y } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "nolength");
  await expect(part.getByRole("button", { name: "Pick a part…" })).toHaveCount(0);
  await expect(part.getByRole("button", { name: "Whole video instead" })).toHaveCount(0);
  await expect(part.getByRole("slider")).toHaveCount(0);
  await expect(part.getByRole("status")).toHaveCount(0);
  await expect(part).toContainText("Optional");
  await expect(endField(part)).toHaveAttribute("placeholder", "end");
  // A label that is on the screen, not only the field's accessible name.
  await part.locator("label:visible", { hasText: "Start" }).click();
  await expect(startField(part)).toBeFocused();
  await a11y("the part's fields alone");
  await startField(part).fill("1:x");
  await expect(part).toContainText("h:mm:ss, m:ss or seconds");
  await startField(part).blur();
  await expect(part).toContainText("Type the start as h:mm:ss, m:ss or seconds");
  await expect(startField(part)).toHaveAttribute("aria-invalid", "true");
  await expect(downloadOf(details)).toBeDisabled();
  await startField(part).fill("1:00");
  await endField(part).fill("2:30");
  await expect(downloadOf(details)).toBeEnabled();
  await download(details);
  expect((await recorded(scenario.data, "nolength"))["section.range"]).toEqual({
    from: 60_000,
    to: 150_000,
  });
});

test("a start typed after the end, or an end past the video's, says so once left, the summary asking to fix the times, and holds Download off; the end's is the core's refusal in its words", async () => {
  const { page, a11y } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "talk");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await startField(part).fill("20:00");
  await endField(part).fill("10:00");
  // Still typing: nothing said yet, and no part stands.
  await expect(summaryOf(part)).toHaveText("");
  await endField(part).blur();
  await expect(summaryOf(part)).toHaveText("Fix the times");
  await expect(part).toContainText("The start must come before the end");
  await expect(startField(part)).toHaveAttribute("aria-invalid", "true");
  await expect(part.getByRole("checkbox", { name: /^Cut exactly/ })).toHaveCount(0);
  await expect(downloadOf(details)).toBeDisabled();
  await a11y("the part's times wrong");
  await startField(part).fill("10:00");
  await endField(part).fill("50:00");
  await endField(part).blur();
  await expect(part).toContainText("The part runs past the end of the video");
  await expect(endField(part)).toHaveAttribute("aria-invalid", "true");
  await expect(summaryOf(part)).toHaveText("Fix the times");
  await expect(downloadOf(details)).toBeDisabled();
  await endField(part).fill("40:00");
  await expect(downloadOf(details)).toBeEnabled();
  await expect(summaryOf(part)).toHaveText(/^Part · 10:00 to 40:00 · 30:00 of 42:17/);
});

test("with the plan failed, a part the core refused before doesn't hold Download off, and its press brings the core's own refusal, starting nothing", async () => {
  const { page, scenario } = await journey(browser, "part-picker");
  const core = await routeCore(page);
  const { details, part } = await partOf(page, "talk");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await startField(part).fill("10:00");
  await endField(part).fill("50:00");
  await endField(part).blur();
  await expect(part).toContainText("The part runs past the end of the video");
  await expect(downloadOf(details)).toBeDisabled();
  // Hand-written around the refusal's shape (`invalid` with no problems, the contract's own
  // test line): a core that refuses every plan from here on.
  const { refused } = core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  await endField(part).fill("45:00");
  await endField(part).blur();
  // While the plan of 45:00 is on its way Download is free too: look only once the window has
  // drawn the refusal.
  await refused;
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect(downloadOf(details)).toBeEnabled();
  await downloadOf(details).click();
  await expect(page.getByRole("alert")).toHaveText("The part runs past the end of the video");
  await expect(details).toBeVisible();
  expect((await recorded(scenario.data, "talk"))["section.range"]).toBeUndefined();
});

test("with a part picked, how it is cut is answered under the part and has no row of its own, and Download records both", async () => {
  const { page, scenario } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "course");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await optionOf(part, "05").click();
  const exact = part.getByRole("checkbox", {
    name: "Cut exactly (slower: re-encodes some or all of the picture) Off: each end lands on the nearest keyframe, up to a few seconds from your time.",
  });
  await exact.click();
  await expect(exact).toBeChecked();
  const editor = details.getByRole("region", { name: /^This download's choices/ });
  await expect(editor.locator('[data-found="How to cut"]')).toHaveCount(0);
  await download(details);
  const choices = await recorded(scenario.data, "course");
  expect(choices["section.range"]).toEqual({ from: 5_153_000, to: 5_454_000 });
  expect(choices["cut"]).toBe("exact");
});

test("Whole video instead clears the part and its cut together and closes to the one line, so Download records both as the layers give them", async () => {
  const { page, scenario } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "course");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await optionOf(part, "05").click();
  await part.getByRole("checkbox", { name: /^Cut exactly/ }).click();
  await part.getByRole("button", { name: "Whole video instead" }).click();
  await expect(part).toContainText("Whole video · 3:22:50 · 19 chapters");
  await expect(part.getByRole("button", { name: "Pick a part…" })).toBeVisible();
  await download(details);
  const choices = await recorded(scenario.data, "course");
  expect(choices["section.range"]).toBe("accepted");
  expect(choices["cut"]).toBe("accepted");
});

test("a clip opens on its stretch, and the whole video, typed or by Whole video instead, turns the part off, so Download records it off and the cut as the layers give it", async () => {
  const { page, scenario } = await journey(browser, "part-picker");
  const sent = plansSent(page);
  await page.reload();
  const { details, part } = await partOf(page, "clip");
  await expect(summaryOf(part)).toHaveText(
    /^Part · 1:30 to 1:45 · 0:15 of 12:00 · about \S+ [kMG]B$/,
  );
  await startField(part).fill("0:00");
  await startField(part).blur();
  await endField(part).fill("12:00");
  await endField(part).blur();
  await expect(summaryOf(part)).toHaveText("Whole video · 12:00");
  await expect.poll(() => sent.at(-1)).toBe('"none"');
  await startField(part).fill("1:00");
  await startField(part).blur();
  await expect(summaryOf(part)).toHaveText(/^Part · 1:00 to 12:00 · /);
  await part.getByRole("button", { name: "Whole video instead" }).click();
  await expect(part).toContainText("Whole video · 12:00");
  await download(details);
  const choices = await recorded(scenario.data, "clip");
  expect(choices["section.range"]).toBe("none");
  expect(choices["cut"]).toBe("accepted");
});

// A paste's saved answer can't turn a part off, so its pane never says the
// whole video is what comes.
test("a clip in a paste of several keeps its stretch: its pane offers no whole video, and times typed out to the whole leave the stretch as the part", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/clip\nhttp://fixture.test/item/q002");
  const row = pasteRow(page, titles.clip);
  await expect(row).toContainText("Looked up, ready to download");
  await row.getByRole("button", { name: /^Choose.*A clip of a stream/ }).click();
  const part = page.getByRole("region", { name: /^Part to download/ });
  await expect(summaryOf(part)).toHaveText(/^Part · 1:30 to 1:45 · 0:15 of 12:00/);
  await expect(part.getByRole("button", { name: "Whole video instead" })).toHaveCount(0);
  await startField(part).fill("0:00");
  await startField(part).blur();
  await expect(summaryOf(part)).toHaveText(/^Part · 0:00 to 1:45 · /);
  await endField(part).fill("12:00");
  await endField(part).blur();
  await expect(summaryOf(part)).toHaveText(/^Part · 1:30 to 1:45 · 0:15 of 12:00/);
  await expect(startField(part)).toHaveValue("1:30");
  await expect(endField(part)).toHaveValue("1:45");
});

test("the link's start, as the core reads it, is offered and never applied; Use as start takes the part from there to the end", async () => {
  const { page, scenario } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "course");
  await expect(part.getByText(/^Your link starts at 3:52/)).toHaveText(
    "Your link starts at 3:52·Use as start",
  );
  await part.getByRole("button", { name: "Use as start" }).click();
  await expect(summaryOf(part)).toHaveText(
    /^Part of 01 to 18 · 3:52 to 3:22:50 · 3:18:58 of 3:22:50/,
  );
  await expect(part.getByRole("button", { name: "Use as start" })).toHaveCount(0);
  await download(details);
  expect((await recorded(scenario.data, "course"))["section.range"]).toEqual({ from: 232_000 });
});

test("dragging an edge moves it to any second, sticking to a chapter's edge unless Alt is held, the summary and fields following without the last part's size, and asks the core only once it is let go", async () => {
  const { page } = await journey(browser, "part-picker");
  const sent = plansSent(page);
  await page.reload();
  const { part } = await partOf(page, "course");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  // Opened near the pane's end, it may lie under the footer, where a drag has to scroll first.
  await part.locator("[data-timeline]").evaluate((bar) => bar.scrollIntoView({ block: "center" }));
  const bar = (await part.locator("[data-timeline]").boundingBox())!;
  const L = 12_170;
  const x = (s: number) => bar.x + (s / L) * bar.width;
  const y = bar.y + bar.height / 2;
  const end = part.getByRole("slider", { name: "End of the part" });
  // Its target is 24 px wide, though 6 px are drawn.
  const box = (await end.boundingBox())!;
  const cx = box.x + box.width / 2;
  expect(
    await page.evaluate(
      ([px, py]) =>
        (document.elementFromPoint(px!, py!) as HTMLElement | null)
          ?.closest("[role=slider]")
          ?.getAttribute("aria-label"),
      [cx - 11, y],
    ),
  ).toBe("End of the part");
  const from = sent.length;
  await page.mouse.move(cx, y);
  await page.mouse.down();
  // 3 px past 05's start (1:25:53): stuck to it.
  await page.mouse.move(x(7000), y, { steps: 4 });
  await page.mouse.move(x(5153) + 3, y, { steps: 4 });
  await expect(endField(part)).toHaveValue("1:25:53");
  await expect(summaryOf(part)).toHaveText(
    /^Chapters Introduction to 04 · 0:00 to 1:25:53 · 1:25:53 of /,
  );
  await page.mouse.up();
  await expect(summaryOf(part)).toHaveText(/ · about \S+ [kMG]B$/);
  // Every plan asked since the press is of the part let go.
  expect([...new Set(sent.slice(from))]).toEqual(['{"to":5153000}']);
  // With Alt held it lands on the second under the pointer.
  await page.keyboard.down("Alt");
  await page.mouse.move(x(5153), y);
  await page.mouse.down();
  await page.mouse.move(x(5153) + 4, y, { steps: 2 });
  // While it is held the size the core gave the part before is no longer said.
  await expect(summaryOf(part)).toHaveText(/^Introduction to part of 05 · .* of 3:22:50$/);
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(endField(part)).not.toHaveValue("1:25:53");
  await expect(endField(part)).toHaveValue(/^1:2[67]:\d\d$/);
});

test("on a video with no chapters a drag across the bar marks a part, shown as it goes and asked of the core once let go", async () => {
  const { page } = await journey(browser, "part-picker");
  const sent = plansSent(page);
  await page.reload();
  const { part } = await partOf(page, "talk");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  // Opened near the pane's end, it may lie under the footer, where a drag has to scroll first.
  await part.locator("[data-timeline]").evaluate((bar) => bar.scrollIntoView({ block: "center" }));
  const bar = (await part.locator("[data-timeline]").boundingBox())!;
  const y = bar.y + bar.height / 2;
  const from = sent.length;
  await page.mouse.move(bar.x + bar.width * 0.25, y);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.4, y, { steps: 4 });
  await page.mouse.move(bar.x + bar.width * 0.5, y, { steps: 4 });
  await expect(summaryOf(part)).toHaveText(/^Part · 10:3\d to 21:0\d · /);
  await page.mouse.up();
  await expect(summaryOf(part)).toHaveText(/ · about \S+ [kMG]B$/);
  const asked = [...new Set(sent.slice(from))];
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatch(/^\{"from":6\d\d000,"to":12\d\d000\}$/);
});

test("each edge is a slider the keys move a second, a minute with Shift or Page keys, or to either end, never closer than a second to the other edge", async () => {
  const { page, a11y } = await journey(browser, "part-picker");
  const { part } = await partOf(page, "course");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  const end = part.getByRole("slider", { name: "End of the part" });
  const start = part.getByRole("slider", { name: "Start of the part" });
  await end.focus();
  await a11y("an edge of the part focused");
  await page.keyboard.press("ArrowLeft");
  await expect(endField(part)).toHaveValue("3:22:49");
  await expect(summaryOf(part)).toHaveText(/^Introduction to part of 18 · 0:00 to 3:22:49 /);
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(endField(part)).toHaveValue("3:21:49");
  await page.keyboard.press("PageDown");
  await expect(endField(part)).toHaveValue("3:20:49");
  await page.keyboard.press("ArrowUp");
  await expect(endField(part)).toHaveValue("3:20:50");
  await page.keyboard.press("Home");
  await expect(endField(part)).toHaveValue("0:01");
  await expect(end).toHaveAttribute("aria-valuetext", "0:01");
  await start.focus();
  await page.keyboard.press("End");
  await expect(startField(part)).toHaveValue("0:00");
  await end.focus();
  await page.keyboard.press("End");
  await expect(summaryOf(part)).toHaveText("Whole video · 3:22:50");
  await start.focus();
  await page.keyboard.press("PageUp");
  await expect(startField(part)).toHaveValue("1:00");
  await expect(endField(part)).toHaveValue("3:22:50");
});

test("the chapter list moves by Up, Down, Home and End, ticks with Space and takes one alone with Enter", async () => {
  const { page } = await journey(browser, "part-picker");
  const { part } = await partOf(page, "course");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await part.getByRole("listbox", { name: "Chapters" }).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(summaryOf(part)).toHaveText(/^Chapter “Levels & Sub Levels”/);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(summaryOf(part)).toHaveText(/^Chapters 02 to 04 /);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(summaryOf(part)).toHaveText(
    /^Chapter “Sequencer & Camera Movement” · 3:17:09 to 3:22:50 /,
  );
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(summaryOf(part)).toHaveText(/^Chapter “Introduction” · 0:00 to 1:04 /);
});

test("after Download the task's Choices show the part and how it is cut, and a download of the whole video shows neither", async () => {
  const { page } = await journey(browser, "part-picker");
  const first = await partOf(page, "course");
  await first.part.getByRole("button", { name: "Pick a part…" }).click();
  await optionOf(first.part, "02").click();
  await download(first.details);
  const second = await partOf(page, "talk");
  await download(second.details);
  // Both fail for want of FFmpeg, which folds them into that trouble's one row.
  await page
    .locator("[role=row][data-trouble]")
    .getByRole("button", { name: "Show these downloads" })
    .click();
  const choicesOf = async (title: string) => {
    await page.locator("[role=row][data-key]").filter({ hasText: title }).click();
    const details = page.getByRole("complementary", { name: /^Download details/ });
    await details.getByRole("tab", { name: "Choices" }).click();
    return details.getByRole("tabpanel");
  };
  const course = await choicesOf(titles.course);
  const row = (panel: Locator, name: string) =>
    panel.locator("div", { has: page.locator(`dt:text-is("${name}")`) }).last();
  await expect(row(course, "Part to download")).toHaveText(
    /^Part to download37:19 to 48:07.*Set for this download/,
  );
  await expect(row(course, "How to cut")).toHaveText(
    /^How to cutOn keyframes, near the times asked/,
  );
  const talk = await choicesOf(titles.talk);
  await expect(talk.locator("dt", { hasText: "Highest quality" })).toBeVisible();
  await expect(talk.locator("dt", { hasText: "Part to download" })).toHaveCount(0);
  await expect(talk.locator("dt", { hasText: "How to cut" })).toHaveCount(0);
});

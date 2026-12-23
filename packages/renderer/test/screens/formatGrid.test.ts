// The format grid in a download's question, on a real core: what its cells say
// of a format and how its headers, row labels and cells line up.
// Shows: details.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, openDetails } from "./journey.ts";
import { expect, launch, WAIT_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("an AI-upscaled 1080p H.264 file says so in its cell, which the plain one beside it doesn't", async () => {
  const { page, a11y } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const cell = (id: string) => details.locator(`[role=radio][title$="format ${id}"]`);
  await expect(cell("1080-h264-sr")).toContainText("AI-upscaled");
  await expect(cell("1080-h264")).not.toContainText("AI-upscaled");
  await a11y("the format grid with an AI-upscaled format");
});

test("in the picture grid the codec columns are equally wide and inside the pane, a codec's name and the SDR or HDR heading over it start where its cells' words do, and a height sits on the line of its first cell's size, in a pane of any width", async () => {
  const { page } = await journey(browser, "item-question", { width: 1100, height: 760 });
  await openDetails(page);
  // The pane beside the list, then the narrowest window, where it is a page.
  for (const width of [1100, 800]) {
    await page.setViewportSize({ width, height: 760 });
    const picture = page.getByRole("group", { name: "Picture", exact: true });
    await picture.waitFor();
    // The window lays the grid out again after a resize, so the measures are
    // taken until they hold, which fails with the last one when they never do.
    await expect(async () => {
      // Each measured edge, width or line, in pixels from the page's top left.
      const m = await picture.evaluate((root) => {
        const textBox = (el: Element) => {
          const r = document.createRange();
          r.selectNodeContents(el);
          return r.getBoundingClientRect();
        };
        const cardText = (cell: Element | undefined) =>
          cell?.querySelector("[role=radio] > span:not([role=img])");
        const heads = [...root.querySelectorAll("thead tr:last-child th")];
        const bodyRows = [...root.querySelectorAll("tbody tr")];
        const colCells = heads.map((h) => {
          const i = [...h.parentElement!.children].indexOf(h);
          const cell = cardText(bodyRows.map((r) => r.children[i]).find((c) => cardText(c)));
          return { head: textBox(h).left, cell: cell ? textBox(cell).left : null };
        });
        const range = root.querySelector("thead tr:first-child th");
        const first = bodyRows[0]!;
        const size = cardText(first)!;
        const label = textBox(first.querySelector("th")!);
        const table = root.querySelector("table")!.getBoundingClientRect();
        const pane = root.getBoundingClientRect();
        return {
          colCells,
          rangeLeft: range ? textBox(range).left : null,
          widths: heads.map((h) => h.getBoundingClientRect().width),
          labelMid: label.top + label.height / 2,
          sizeMid: textBox(size).top + textBox(size).height / 2,
          beyondPane: table.right - pane.right,
        };
      });
      for (const { head, cell } of m.colCells)
        if (cell !== null) expect(Math.abs(head - cell)).toBeLessThan(1.5);
      if (m.rangeLeft !== null)
        expect(Math.abs(m.rangeLeft - m.colCells[0]!.cell!)).toBeLessThan(1.5);
      expect(Math.max(...m.widths) - Math.min(...m.widths)).toBeLessThan(1.5);
      expect(Math.abs(m.labelMid - m.sizeMid)).toBeLessThan(2);
      expect(m.beyondPane).toBeLessThanOrEqual(0.5);
    }).toPass({ timeout: WAIT_MS });
  }
});

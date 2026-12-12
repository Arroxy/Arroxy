// The pseudo-locale journeys' check can fail: it names what spills.
// Shows: no screen folder.
import type { Browser } from "playwright";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";
import { barsHold, spills } from "./pseudo.ts";
import { launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(async () => {
  await browser?.close();
});

test("the check names text that a clipping box cuts off, an empty field's placeholder its box cuts, its padding and border included, ellipsis or not, or cuts once it opens on focus, a scroller that scrolls sideways and a page that does, and passes text that wraps, ends in an ellipsis or is for screen readers, and a placeholder that fits, within its padding too, opens wide enough or is replaced by a value, leaving focus where it was", async () => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.setContent(`<style>
    .opens { width: 32px }
    .opens:not(:focus)::placeholder { color: transparent }
    .wide:focus { width: 300px }
    .short:focus { width: 70px }
  </style><body style="margin:0"><div id="root">
  <p style="width:50px;overflow:hidden;margin:0"><span style="white-space:nowrap">cut inside a paragraph</span></p>
  <div style="display:flex;width:60px;overflow:hidden"><button style="white-space:nowrap">cut button in a row</button></div>
  <div style="display:flex;width:60px;overflow:hidden"><span style="flex:none;white-space:nowrap">cut flex item</span></div>
  <div style="width:60px;overflow-x:auto;white-space:nowrap">scrolls sideways</div>
  <div style="width:60px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><bdi>cut with an ellipsis</bdi></div>
  <div style="width:60px;overflow:hidden">wraps within its box</div>
  <span style="display:block;width:1px;height:1px;overflow:hidden;white-space:nowrap">read aloud only</span>
  <input style="width:60px" placeholder="a placeholder cut short">
  <input style="box-sizing:border-box;width:140px;padding:0 30px;font:10px monospace" placeholder="cut by its padding">
  <input style="box-sizing:border-box;width:140px;padding:0 30px;border:10px solid;font:10px monospace" placeholder="cut by border">
  <input style="width:60px;text-overflow:ellipsis" placeholder="cut though it has an ellipsis">
  <input class="opens wide" placeholder="hidden until it opens wide">
  <input class="opens short" placeholder="hidden and cut once open">
  <input style="width:300px" placeholder="fits">
  <input style="box-sizing:border-box;width:140px;padding:0 30px;border:2px solid;font:10px monospace" placeholder="fits padded">
  <input style="width:60px" placeholder="under a value" value="typed">
  <button id="was">focused before</button>
  <div style="width:3000px;height:1px"></div></div></body>`);
  await page.focus("#was");
  const found = await spills(page);
  expect(found.map((f) => f.replace(/^.*?(?= in | scrolls|the page| placeholder)/, ""))).toEqual([
    "the page scrolls sideways",
    expect.stringContaining('"cut inside a paragraph"'),
    expect.stringContaining('"cut button in a row"'),
    expect.stringContaining('"cut flex item"'),
    expect.stringContaining("scrolls sideways"),
    expect.stringContaining('placeholder "a placeholder cut short"'),
    expect.stringContaining('placeholder "cut by its padding"'),
    expect.stringContaining('placeholder "cut by border"'),
    expect.stringContaining('placeholder "cut though it has an ellipsis"'),
    expect.stringContaining('placeholder "hidden and cut once open"'),
  ]);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("was");
});

test("the bars check names two of a bar's controls overlapping at rest or one reaching past it, a title showing less than its first word, and a circle that opens past its bar, with no ground of its own or leaving a control of its bar showing, passes one that covers its bar, and leaves focus where it was, on nothing too", async () => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.setContent(`<style>
    .bar { container: bar / inline-size; position: relative; display: flex; gap: 8px; width: 300px; height: 32px; margin: 40px }
    [data-slot=find-box] { width: 32px }
    [data-slot=find-box]:focus-within { position: absolute; top: 0; bottom: 0; width: auto; background: white; z-index: 1 }
    .covers:focus-within { left: 0; right: 0 }
    .half:focus-within { left: 0; width: 40px }
    .past:focus-within { left: -20px; right: 0 }
    .bare:focus-within { left: 0; right: 0; background: transparent }
    .on { margin-inline-start: -40px }
    button { width: 80px }
  </style><body>
  <div class="bar @container/bar" id="covers"><div data-slot="find-box" class="covers"><input></div><button>covered</button></div>
  <div class="bar @container/bar" id="half"><div data-slot="find-box" class="half"><input></div><button>half shown</button></div>
  <div class="bar @container/bar" id="past"><div data-slot="find-box" class="past"><input></div><button>past</button></div>
  <div class="bar @container/bar" id="bare"><div data-slot="find-box" class="bare"><input></div><button>through</button></div>
  <div class="bar @container/bar" id="rest"><div data-slot="find-box" class="covers"><input></div><button>one</button><button class="on">on it</button></div>
  <div class="bar @container/bar" id="title"><h1 style="min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;flex:0 1 auto;width:20px">Downloads today</h1><button>beside</button></div>
  <div class="bar @container/bar" id="wide"><div data-slot="find-box" class="covers"><input></div><button style="width:400px;flex:none">too wide</button></div>
  </body>`);
  const found = await barsHold(page);
  expect(found).toEqual([
    expect.stringMatching(/^button\..* overlaps button\.on at rest$/),
    expect.stringMatching(/^h1\. shows less than its first word "Downloads" at rest$/),
    expect.stringMatching(/^button\. reaches past its bar \(div\.bar .*\) at rest$/),
    expect.stringMatching(/open \(.*\) leaves button\..* showing$/),
    expect.stringMatching(/opens past div\.bar /),
    expect.stringMatching(/opens with no ground of its own$/),
  ]);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  // Asked for the circles alone, as the narrow passes in every language are, it names what they
  // open past and leaves out what the bars hold at rest.
  expect(await barsHold(page, true)).toEqual([
    expect.stringMatching(/open \(.*\) leaves button\..* showing$/),
    expect.stringMatching(/opens past div\.bar /),
    expect.stringMatching(/opens with no ground of its own$/),
  ]);
});

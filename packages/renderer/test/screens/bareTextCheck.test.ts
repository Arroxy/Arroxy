// The screen journeys' bare-text check can fail: it names the buttons that
// are bare text and passes every kind DESIGN.md allows.
// Shows: no screen folder.
import type { Browser } from "playwright";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";
import { bareTextButtons } from "./bareText.ts";
import { launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(async () => {
  await browser?.close();
});

test("the check names a plain-text button under a section, at a row's end beside its words, muted or not, under a shadow that draws nothing, opening a menu, in a filled bar or in a pair with no fill of its own, and passes an outlined, ringed or filled one, two that share one fill, a link in a sentence, an icon whose words only a screen reader hears, a row of a list, a disclosure, a place in a nav, a name that opens what it names and DESIGN.md's two exceptions", async () => {
  const page = await browser.newPage();
  onTestFinished(() => page.close());
  await page.setContent(`<style>
    button { font: 14px sans-serif; color: black }
    .bare { border: 0; background: none; padding: 4px }
    .link { border: 0; background: none; padding: 0; color: blue }
    .text-primary { color: blue }
  </style><body style="margin:0;width:600px;color:black">
  <section><h3>A section</h3><button class="bare">Under a section</button></section>
  <div style="display:flex;gap:8px"><span>Folder name</span><button class="bare">At a row's end</button></div>
  <div style="display:flex;gap:8px"><span>1 cookie</span><button class="bare" style="color:gray">Muted at a row's end</button></div>
  <div><button class="bare" style="box-shadow:0 0 0 0 transparent">Under a clear shadow</button></div>
  <div><button class="bare" aria-haspopup="menu" aria-expanded="false">Opens a menu</button></div>
  <div style="display:flex;padding:8px;background:#ddd"><button class="bare">In a filled bar</button><button class="bare" aria-label="More"></button></div>
  <div style="display:flex;width:fit-content"><button class="bare">In a pair without a fill</button><button style="border:0;background:blue" aria-label="More">v</button></div>
  <div><button style="border:1px solid #888;background:none">Outlined</button></div>
  <div><button class="bare" style="box-shadow:0 0 0 1px #888">Ringed</button></div>
  <div><button style="border:0;background:rgb(0, 0, 0);color:white">Filled black</button></div>
  <div style="display:flex;width:fit-content;background:linear-gradient(blue, purple)"><button class="bare" style="color:white">On a shared fill</button><button class="bare" style="color:white">Its other half</button></div>
  <p>Some words, then <button class="link">a link in the sentence</button>, then more.</p>
  <p style="display:flex;gap:8px"><span>Your link starts at 3:52</span><button class="link">A link in a flex line</button></p>
  <div><button class="bare"><svg width="16" height="16"></svg><span style="position:absolute;width:1px;height:1px;overflow:hidden">Close</span></button></div>
  <ul style="list-style:none;padding:0;margin:0"><li><button class="bare" style="width:100%;text-align:start">A row of a list</button></li><li><button class="bare" style="width:100%;text-align:start">Another row</button></li></ul>
  <div><button class="bare" aria-expanded="false">Shows more</button></div>
  <nav><button class="bare">A place in a nav</button></nav>
  <div data-add-bar><button class="bare">In the add bar</button></div>
  <div><button class="bare" data-names>Channel name</button></div>
  </body>`);
  expect((await bareTextButtons(page)).map((b) => /^"([^"]*)"/.exec(b)?.[1])).toEqual([
    "Under a section",
    "At a row's end",
    "Muted at a row's end",
    "Under a clear shadow",
    "Opens a menu",
    "In a filled bar",
    "In a pair without a fill",
  ]);
});

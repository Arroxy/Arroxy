// The window from the keyboard alone (DESIGN.md "Everything works
// from the keyboard alone"): after each key, focus is where the job goes on,
// never on nothing. On a real core, in the dev scenarios.
// Shows: queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, pasteLinks } from "./journey.ts";
import { expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("Download, Cmd+Enter and Cmd+Alt+Enter (paused) in the link box start the links looked up, and leave focus there for the next", async () => {
  const { page: p } = await journey(browser, "fresh", { everything: true });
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

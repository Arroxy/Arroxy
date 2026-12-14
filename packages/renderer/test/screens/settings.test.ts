// Settings on a real core, as a user fills it in: what a field takes, what
// it says when it can't, and the way back to what Arroxy ships.
// Shows: choices, profiles, settings.
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, onTestFinished, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { type Mode, themeColours, type Tuning } from "@arroxy/client/themes";
import type { ThemeId } from "@arroxy/contract/values";
import { editPane, journey, routeCore, shippedShortcut } from "./journey.ts";
import { openSettings } from "./settingsPage.ts";
import { answer, hotkeyAsked, hotkeyPaused, installs, restartedToUpdate } from "./shell.ts";
import { doubleClickAt, expect, expectFocus, launch, middleOf } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const downloads = async (p: Page) => {
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  return p.getByRole("textbox", { name: "Speed limit" });
};

// The German words a person reads in the window, from the catalogs it shows.
const german = (pkg: "client" | "renderer", ...path: ReadonlyArray<string>): string => {
  const catalog = JSON.parse(
    readFileSync(new URL(`../../../${pkg}/src/locales/de.json`, import.meta.url), "utf8"),
  ) as unknown;
  const words = path.reduce<unknown>(
    (at, key) => (at as { readonly [k: string]: unknown } | undefined)?.[key],
    catalog,
  );
  if (typeof words !== "string") throw new Error(`No German words for ${pkg} ${path.join(".")}`);
  return words;
};

test("Settings, following a system in a language Arroxy has no words for, says why the window is English under Language, naming the system's language", async () => {
  const { page: p } = await journey(browser, "fresh", { locale: "hu-HU" });
  await p.getByRole("button", { name: "Settings" }).first().click();
  await expect(p.getByRole("combobox", { name: "Language" })).toHaveText(/^Like the system/);
  await expect(
    p.getByText(
      /^Arroxy has no \u2068?Hungarian\u2069? words yet, so it shows \u2068?English\u2069?\.$/,
    ),
  ).toBeVisible();
});

// A request for a language is a vote: asked once, then sent by the core with
// the language's code alone, and shown as asked on every client.
test("Settings, following a system in a language Arroxy has no words for, asks for it beside the line: the first ask says what it sends and sends only after the yes, then the button reads Asked, after a reload too", async () => {
  const {
    page: p,
    scenario,
    a11y,
  } = await journey(browser, "feedback-intake", {
    locale: "hu-HU",
  });
  const reports = async () => (await scenario.pull("feedback-received")) as Array<string>;
  await p.getByRole("button", { name: "Settings" }).first().click();
  const ask = p.getByRole("button", { name: "Ask for Hungarian" });
  await ask.click();
  const dialog = p.getByRole("dialog");
  await expect(
    dialog.getByText(
      /^Tell Arroxy's makers you want Arroxy in \u2068?Hungarian\u2069?\? It sends \u2068?Hungarian\u2069?'s code, your Arroxy version, your system and the language you use Arroxy in, and nothing else\.$/,
    ),
  ).toBeVisible();
  await a11y("asking for a language");
  expect(await reports()).toEqual([]);
  await dialog.getByRole("button", { name: "Not now" }).click();
  expect(await reports()).toEqual([]);
  await ask.click();
  await dialog.getByRole("button", { name: "Send my vote" }).click();
  await expect(p.getByRole("status").filter({ hasText: /^Noted$/ })).toBeVisible();
  const sent = await reports();
  expect(sent).toHaveLength(1);
  const wire = JSON.parse(sent[0] ?? "{}");
  expect(wire).toMatchObject({ message: "I want this language: hu" });
  expect(wire).not.toHaveProperty("diagnostics");
  expect(wire).not.toHaveProperty("contact");
  await p.reload();
  await p.getByRole("button", { name: "Settings" }).first().click();
  await expect(p.getByRole("status").filter({ hasText: /^Asked$/ })).toBeVisible();
  await expect(p.getByRole("button", { name: "Ask for Hungarian" })).toHaveCount(0);
  expect(await reports()).toHaveLength(1);
});

// The line and its Ask read the core's verdict on the language asked for, so
// they come together, whatever else the system's list holds.
test("Settings, on a system whose first language Arroxy has no words for and whose next it has, says so under Language beside Ask for it, as the core names it", async () => {
  const { page: p } = await journey(browser, "feedback-intake", { locale: "hu-HU" });
  await p.addInitScript({
    content: `Object.defineProperty(navigator, "languages", { get: () => ["hu-HU", "en-US"] });`,
  });
  await p.reload();
  await p.getByRole("button", { name: "Settings" }).first().click();
  await expect(p.getByRole("button", { name: "Ask for Hungarian" })).toBeVisible();
  await expect(
    p.getByText(
      /^Arroxy has no \u2068?Hungarian\u2069? words yet, so it shows \u2068?English\u2069?\.$/,
    ),
  ).toBeVisible();
});

// A core that has the language after all (a newer one, say) skips the ask:
// nothing failed, so nothing says so, and the Ask goes.
test("Settings, where the core answers an Ask that it has words for the language, says nothing failed and shows no Ask", async () => {
  const { page: p } = await journey(browser, "feedback-intake", { locale: "hu-HU" });
  const core = await routeCore(p, undefined, (frame) =>
    frame.includes('"_tag":"vote"') && frame.includes('"outcome":"sent"')
      ? frame
          .replace('"outcome":"sent"', '"outcome":"refused"')
          .replace(
            '"skipped":[]',
            '"skipped":[{"code":"language_shipped","message":"Arroxy has hu words already","params":{"language":"hu"},"count":1,"of":{"_tag":"vote"}}]',
          )
      : frame,
  );
  await p.getByRole("button", { name: "Settings" }).first().click();
  const ask = p.getByRole("button", { name: "Ask for Hungarian" });
  await expect(ask).toBeVisible();
  // The record of the votes sent stays as it was, so only the answer moves the button.
  core.holdEvents((frame) => frame.includes('"features"'));
  await ask.click();
  await p.getByRole("dialog").getByRole("button", { name: "Send my vote" }).click();
  await expect(p.getByRole("button", { name: "Ask for Hungarian" })).toHaveCount(0);
  await expect(p.getByText("Your vote wasn't sent. Try again once Arroxy is running.")).toHaveCount(
    0,
  );
});

// The phone web app on a flaky network, say: the window stays English, and Language says why.
test("Settings, picking a language whose words can't be fetched, says so under Language and offers to try again, which shows the window in it once they arrive", async () => {
  // A browser that remembers a module it failed to load, as Chromium before
  // 156 and Safari do (whatwg/html issue 6768): Chromium with the feature
  // that forgets them turned off.
  const remembers = await launch(["--disable-features=ModuleMapDoNotCacheFailedFetch"]);
  onTestFinished(() => remembers.close());
  const { page: p } = await journey(remembers, "fresh");
  await p.getByRole("button", { name: "Settings" }).first().click();
  const words = /\/assets\/de-[^/]*$/;
  await p.route(words, (r) => r.abort());
  await p.getByRole("combobox", { name: "Language" }).click();
  await p.getByRole("option", { name: /German|Deutsch/ }).click();
  const note = p.getByText(
    /^Arroxy couldn't fetch its \u2068?German\u2069? words, so it shows \u2068?English\u2069?\.$/,
  );
  await expect(note).toBeVisible();
  await p.unroute(words);
  await p.getByRole("button", { name: "Try again" }).click();
  await expect(p.locator("html")).toHaveAttribute("lang", "de");
  await expect(note).toHaveCount(0);
});

test("a language with no words brought over from an earlier Arroxy leaves a German system's window in German, and the import's line and Settings name both", async () => {
  // Old Arroxy's language in the scenario is Hungarian (dev/src/scenarios/upgrade.ts).
  const { page: p } = await journey(browser, "upgrade", { locale: "de-DE" });
  await expect(p.locator("html")).toHaveAttribute("lang", "de");
  await p.getByRole("button", { name: german("client", "action", "preview_import") }).click();
  const pane = p.locator("[data-pane]");
  await pane
    .getByRole("button", { name: german("client", "value", "ImportGroup", "preferences") })
    .click();
  // The window's names for them, in German, as the note's params give them.
  await expect(pane.getByText(/Ungarisch.*Deutsch/)).toBeVisible();
  await pane
    .getByRole("button", { name: german("renderer", "upgradeImport", "bring"), exact: true })
    .click();
  await expect(pane).toHaveCount(0);
  await p
    .getByRole("button", { name: german("renderer", "nav", "settings") })
    .first()
    .click();
  await expect(p.getByText(/Ungarisch.*Deutsch/)).toBeVisible();
  await expect(p.locator("html")).toHaveAttribute("lang", "de");
});

test("the speed limit takes a number with its unit, on Enter, which keeps the field focused, as on leaving it, and says why it refuses what isn't a number", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const limit = await downloads(p);
  const refused = p.getByText("Type a number, such as 5");
  for (const [typed, key, kept] of [
    ["5 MB/s", "Tab", "5"],
    ["7 MB/s", "Enter", "7"],
    ["fast", "Tab", "fast"],
  ] as const) {
    await limit.fill(typed);
    await limit.press(key);
    // A value the row took comes back from the core as the number alone.
    await expect(limit).toHaveValue(kept);
    if (key === "Enter") await expect(limit).toBeFocused();
    await expect(refused, typed).toHaveCount(typed === "fast" ? 1 : 0);
  }
  await a11y("Settings' Downloads, refusing a speed limit");
});

test("Converting video holds the graphics card's use and the conversions' slots, and each processor encoder's number per Conversion quality word, Arroxy's shown until the user types one, which the row's Restore takes back", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  await downloads(p);
  const setting = (key: string) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const r = (yield* c.call("get", { ref: { _tag: "setting", key } } as never)) as {
            readonly spec: { readonly value?: unknown };
          };
          return r.spec.value;
        }),
      ),
    );
  // The group's rows follow its heading, before More settings.
  const heading = p.getByRole("heading", { name: "Converting video" });
  const group = p.locator("section", { has: heading });
  const use = group.getByRole("group", { name: "Convert video on the graphics card" });
  await expect(use.getByRole("button", { name: "Automatic" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(group.getByRole("textbox", { name: "Conversions at once" })).toBeVisible();
  await expect(
    group.getByRole("textbox", { name: "Conversions on the graphics card at once" }),
  ).toBeVisible();
  await p.getByRole("button", { name: "More settings" }).click();
  await expect(p.getByRole("textbox", { name: "Conversions at once" })).toHaveCount(1);
  await use.getByRole("button", { name: "Never: the processor only" }).click();
  await expect.poll(() => setting("encoder")).toBe("cpu");
  await use.getByRole("button", { name: "Automatic" }).click();
  await expect.poll(() => setting("encoder")).toBe("auto");

  const table = p.locator("section", {
    has: p.getByRole("heading", { name: "Conversion quality on each encoder" }),
  });
  const x264 = p.locator('[data-found="Processor, H.264 (x264)"]').first();
  await expect(x264).toContainText("A lower number is a better picture and a larger file");
  const smaller = table.getByRole("textbox", {
    name: "Processor, H.264 (x264): Smaller files: some loss you can see",
  });
  await expect(smaller).toHaveValue("");
  await expect(smaller).toHaveAttribute("placeholder", "26");
  await smaller.fill("30");
  await smaller.press("Tab");
  await expect
    .poll(() => setting("encoders"))
    .toEqual([{ encoder: "libx264", quality: { smaller: 30 } }]);
  await expect(smaller).toHaveValue("30");
  await a11y("Settings' Converting video, an encoder's number changed");
  await x264.getByRole("button", { name: "Restore Arroxy's numbers" }).click();
  await expect(smaller).toHaveValue("");
  // The last changed row restored, nothing of the user's is left.
  await expect.poll(() => setting("encoders")).toBeUndefined();
});

test("a setting the user changed offers Reset, which puts back what Arroxy ships and goes", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const limit = await downloads(p);
  const reset = p.getByRole("button", { name: "Reset Speed limit" });
  // As shipped: no limit, and nothing to reset.
  await expect(limit).toHaveValue("");
  await expect(reset).toHaveCount(0);
  await limit.fill("5 MB/s");
  await limit.press("Tab");
  await a11y("a setting the user changed, with its Reset");
  await reset.click();
  await expect(limit).toHaveValue("");
  await expect(reset).toHaveCount(0);
});

// Bug: the window worded a setting left unset itself ("No limit" for the
// speed limit, "Automatic" for any other count), whatever the core said.
test("an empty count's, cookies file's or browser's field says what the core says leaving it unset means", async () => {
  const { page: p } = await journey(browser, "fresh");
  // Hand-written: a core that words the two otherwise than this one does,
  // as a newer one might.
  const means: Record<string, string> = {
    speed_limit: "automatic",
    "slots.network": "no_limit",
    cookies_file: "arroxys",
    browser: "shared",
  };
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    const key = (o["ref"] as { key?: string } | undefined)?.key;
    return o["_tag"] === "setting" && key !== undefined && key in means
      ? { ...o, unset: means[key] }
      : o;
  };
  // A frame is one line of the core's NDJSON, its newline kept.
  await routeCore(p, undefined, (frame) =>
    frame.includes('"_tag":"setting"')
      ? `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`
      : frame,
  );
  const limit = await downloads(p);
  await expect(limit).toHaveAttribute("placeholder", "Automatic");
  await p.getByRole("button", { name: "More settings" }).click();
  await expect(p.getByRole("textbox", { name: "Downloads at once" })).toHaveAttribute(
    "placeholder",
    "No limit",
  );
  await p.getByRole("button", { name: "Sites" }).first().click();
  await p.getByRole("button", { name: "Sign-in options…" }).click();
  const sources = p.getByRole("dialog");
  await expect(sources.getByRole("textbox", { name: "cookies.txt file" })).toHaveAttribute(
    "placeholder",
    "Arroxy's own",
  );
  await expect(sources.getByText("Shared key", { exact: true })).toBeVisible();
});

test("Downloads' two groups of choices, while the core hasn't said what the defaults give, are two loading regions with names of their own", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const core = await routeCore(p);
  await p.getByRole("button", { name: "Settings" }).first().click();
  const sections = p.getByRole("listbox", { name: "Settings sections" });
  await expect(sections).toBeVisible();
  const held = core.hold();
  await sections.getByRole("option", { name: "Downloads" }).click();
  await expect(p.getByRole("region", { name: /^Loading/ })).toHaveCount(2);
  await a11y("Downloads' choices waiting for the core");
  await expect(p.getByRole("region", { name: "Loading choices", exact: true })).toBeVisible();
  await expect(p.getByRole("region", { name: "Loading more choices" })).toBeVisible();
  held.release();
  await expect(p.getByRole("region", { name: /^Loading/ })).toHaveCount(0);
  await expect(p.getByRole("textbox", { name: "Speed limit" })).toBeVisible();
});

test("a theme picked before the window has its device record is kept, and applies once the record arrives", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  // The core's frames reach the window without this device's record until `strip` ends.
  let strip = true;
  let device: unknown;
  const withoutDevice = (frame: string) => {
    if (!strip || !frame.startsWith('{"_tag":"Chunk"')) return frame;
    const f = JSON.parse(frame) as {
      values: Array<{ _tag?: string; record?: { _tag?: string; ref?: unknown } }>;
    };
    const values = f.values.filter((v) => {
      if (v._tag !== "record" || v.record?._tag !== "device") return true;
      device = v.record.ref;
      return false;
    });
    return `${JSON.stringify({ ...f, values })}\n`;
  };
  await routeCore(p, undefined, withoutDevice);
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p.getByRole("radio", { name: "Dark", exact: true }).click();
  expect(device).toBeDefined();
  // The record arrives as it does once it changes: here another client sets the device's text size.
  strip = false;
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", { batch: [{ ref: device, patch: { zoom: 125 } }] } as never);
      }),
    ),
  );
  await expect(p.locator("html")).toHaveClass(/\bdark\b/);
});

test("a changed look or size offers Reset beside its name, and Restore this device's settings names what it puts back, puts all of it back, and leaves the shared settings", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const limit = await downloads(p);
  await limit.fill("5 MB/s");
  await limit.press("Tab");
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Appearance" })
    .click();
  const restore = p.getByRole("button", { name: "Restore this device's settings" });
  const resetTheme = p.getByRole("button", { name: "Reset Light or dark" });
  const resetZoom = p.getByRole("button", { name: "Reset Zoom" });
  const zoom = p.getByRole("combobox", { name: "Zoom" });
  // As shipped: nothing to put back.
  await expect(restore).toBeDisabled();
  await expect(resetTheme).toHaveCount(0);
  await p.getByRole("radio", { name: "Dark", exact: true }).click();
  await zoom.click();
  await p.getByRole("option", { name: "125%" }).click();
  await expect(p.locator("html")).toHaveClass(/\bdark\b/);
  await expect(zoom).toContainText("125%");
  await expect(resetZoom).toHaveCount(1);
  await a11y("Settings' Appearance with two of this device's settings changed");
  // One back: the other stays changed.
  await resetTheme.click();
  await expect(p.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(resetTheme).toHaveCount(0);
  await expect(resetZoom).toHaveCount(1);
  // All at once, after saying which it puts back.
  await p.getByRole("radio", { name: "Dark", exact: true }).click();
  await restore.click();
  const asks = p.getByRole("dialog");
  await expect(asks).toContainText("Light or dark");
  await expect(asks).toContainText("Zoom");
  await p.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(p.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(zoom).toContainText("100%");
  await expect(resetTheme).toHaveCount(0);
  await expect(resetZoom).toHaveCount(0);
  await expect(restore).toBeDisabled();
  // Focus stays on the page rather than falling out of it.
  await p.waitForFunction(() => document.activeElement !== document.body);
  // What every device shares stays.
  await expect(await downloads(p)).toHaveValue("5");
});

test("a theme picked for light and one for dark each colour the window in their own, a theme's name picks it for both, an accent, a contrast and a text size tune it, and each one's Reset puts it back", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Settings" }).first().click();
  const wears = async (id: ThemeId, mode: Mode, tuning: Tuning = {}) => {
    const colours = themeColours(id, mode, tuning);
    await expect(p.locator("body")).toHaveCSS("background-color", colours["background"]!);
    await expect(p.locator("body")).toHaveCSS("color", colours["foreground"]!);
    // The section shown wears the accent.
    await expect(p.getByRole("option", { name: "Appearance" })).toHaveCSS(
      "color",
      colours["primary"]!,
    );
  };
  const reset = p.getByRole("button", { name: "Reset Themes" });
  await p.emulateMedia({ colorScheme: "light" });
  await wears("arroxy", "light");
  await expect(reset).toHaveCount(0);
  await p.getByRole("radio", { name: "Sand when light" }).click();
  await wears("sand", "light");
  await p.getByRole("radio", { name: "Ocean when dark" }).click();
  await expect(p.getByText("Sand in light, Ocean in dark.")).toBeVisible();
  // The other side's pick changes nothing now, and shows once the system turns dark.
  await wears("sand", "light");
  await p.emulateMedia({ colorScheme: "dark" });
  await wears("ocean", "dark");
  await a11y("Settings' Appearance with a theme for light and one for dark");
  await p.getByRole("button", { name: "Rose in light and dark" }).click();
  await wears("rose", "dark");
  await p.emulateMedia({ colorScheme: "light" });
  await wears("rose", "light");
  await p.getByRole("radio", { name: "Violet" }).click();
  await wears("rose", "light", { accent: 293 });
  await p.getByRole("button", { name: "Your own…" }).click();
  await p.getByRole("slider", { name: "Accent colour" }).press("End");
  await wears("rose", "light", { accent: 345 });
  await p.keyboard.press("Escape");
  await p.getByRole("slider", { name: "Contrast" }).press("End");
  await expect(p.getByRole("slider", { name: "Contrast" })).toHaveAttribute(
    "aria-valuetext",
    "Strongest",
  );
  await wears("rose", "light", { accent: 345, contrast: "strongest" });
  await a11y("Settings' Appearance at the strongest contrast with an accent of the user's own");
  await p.getByRole("button", { name: "Reset Accent colour" }).click();
  await p.getByRole("button", { name: "Reset Contrast" }).click();
  await wears("rose", "light");
  await expect(p.getByRole("slider", { name: "Contrast" })).toHaveAttribute(
    "aria-valuetext",
    "Standard",
  );
  const words = p.getByRole("option", { name: "Appearance" });
  await expect(words).toHaveCSS("font-size", "14px");
  await p.getByRole("slider", { name: "Text size" }).press("End");
  await expect(words).toHaveCSS("font-size", "24px");
  await a11y("Settings' Appearance with the largest words");
  await p.getByRole("button", { name: "Reset Text size" }).click();
  await expect(words).toHaveCSS("font-size", "14px");
  await reset.click();
  await wears("arroxy", "light");
  await p.emulateMedia({ colorScheme: "dark" });
  await wears("arroxy", "dark");
  await expect(reset).toHaveCount(0);
});

test("a tool shows its name as the core says it, and one that can't be set up says so, and why, in the words of the core's notice about it", async () => {
  const { page: p, a11y } = await journey(browser, "tool-notices");
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Updates and tools" })
    .click();
  const row = p.locator(`[data-found="yt-dlp"]`);
  await expect(row).toContainText("yt-dlp has no build for this computer");
  // Only the notices about that tool.
  await expect(row).not.toContainText("Arroxy couldn't check for newer tools");
  // A tool with nothing but a notice about it has its line too.
  const bgutils = p.locator(`[data-found="BgUtils"]`);
  await expect(bgutils).toContainText("BgUtils has no build for this computer");
  await expect(bgutils).not.toContainText("bgutils");
  // No user may install their own BgUtils: what fails without it instead.
  await expect(bgutils).toContainText(
    "Arroxy runs only its own BgUtils; without it, sites such as YouTube may refuse downloads",
  );
  await a11y("Settings' tools, one that can't be set up");
});

const updatesAndTools = async (p: Page) => {
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Updates and tools" })
    .click();
  // Arroxy's own row, named for its version; a tool's row says its own.
  const arroxy = p.locator(`[data-found^="Version "]`);
  return (await arroxy.getAttribute("data-found"))!.replace("Version ", "");
};

test("What's new opens the running Arroxy's notes in the side pane, which says where a build ships none and links the release's page", async () => {
  const { page: p } = await journey(browser, "fresh");
  const version = await updatesAndTools(p);
  await p.getByRole("button", { name: "What's new" }).click();
  const pane = p.locator("[data-pane]");
  await expect(pane.getByRole("heading", { name: "What's new" })).toBeVisible();
  await expect(pane.getByText(`This Arroxy has no notes of its own for ${version}.`)).toBeVisible();
  // The page opens in a new window; nothing here reaches the real network.
  await expect(pane.getByRole("link", { name: `Open ${version}'s release page` })).toHaveAttribute(
    "href",
    `https://github.com/Arroxy/arroxy/releases/tag/v${version}`,
  );
  await pane.getByRole("button", { name: "Close What's new" }).click();
  await expect(pane).toHaveCount(0);
});

test("About offers the project's GitHub page and website, Discord and Donate, each with its mark and opening in the browser, beside the version, and no Diagnostics or Feedback row", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  await updatesAndTools(p);
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "About" })
    .click();
  const hrefs = {
    GitHub: "https://github.com/Arroxy/arroxy",
    Website: "https://arroxy.com",
    "Discord community": "https://discord.gg/ueGvXwQH8y",
    Donate: "https://github.com/Arroxy/arroxy/blob/main/DONATE.md",
  };
  for (const [name, href] of Object.entries(hrefs)) {
    const row = p.locator(`[data-found="${name}"]`);
    await expect(row.getByRole("link", { name: "Open" })).toHaveAttribute("href", href);
    await expect(row.getByRole("link", { name: "Open" })).toHaveAttribute("target", "_blank");
    // Each row's mark sits before its name.
    await expect(row.locator("svg, img").first()).toBeVisible();
  }
  await expect(p.locator('[data-found^="Arroxy "]').locator("img")).toBeVisible();
  await expect(p.locator('[data-found="Diagnostics"]')).toHaveCount(0);
  await expect(p.locator('[data-found="Feedback"]')).toHaveCount(0);
  await a11y("Settings' About in a browser");
});

// About names what the desktop app runs on, as its shell says.
test("in the app, About says Arroxy's version and the Electron, Chromium and Node it runs on", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  const version = await updatesAndTools(p);
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "About" })
    .click();
  await expect(p.locator(`[data-found="Arroxy ${version}"]`)).toContainText(
    "Runs on Electron 39.2.3, Chromium 142.0.7444.175 and Node 22.21.1",
  );
  await a11y("Settings' About in the app");
});

// The core downloads the update; only the app installs it, on the
// core's computer. A Mac build without a Developer ID signature, as a dev
// one is, can't replace itself: the user updates by hand there.
test("in the app, a newer Arroxy downloads on Update and installs on Restart to update, whose refusal says why; on a Mac that can't update itself, the window says where to get it", async () => {
  const { page: p, a11y } = await journey(browser, "update-offer", { shell: true });
  await updatesAndTools(p);
  const row = p.locator('[data-found^="Version "]');
  if (process.platform === "darwin") {
    await expect(row).toContainText("Version 99.0.0 is out. To update:");
    await expect(
      row.getByRole("link", { name: "https://github.com/Arroxy/arroxy/releases" }),
    ).toBeVisible();
    await expect(row.getByRole("button", { name: "Download the update" })).toHaveCount(0);
    return void (await a11y("Settings' Updates, by hand"));
  }
  await expect(row).toContainText("Version 99.0.0 is out.");
  await row.getByRole("button", { name: "Download the update" }).click();
  await expect(row).toContainText("Version 99.0.0 is downloaded.");
  const restart = row.getByRole("button", { name: "Restart to update" });
  // Hovered, the filled button's words keep their contrast.
  await restart.hover();
  await a11y("Settings' Updates, downloaded, Restart to update hovered");
  await answer(p, { updateRefused: "This Arroxy isn't an installed package" });
  await restart.click();
  await expect(
    p.getByText("Arroxy didn't restart to update: This Arroxy isn't an installed package"),
  ).toBeVisible();
  await answer(p, { updateRefused: undefined });
  await restart.click();
  // Carried out, the app quits to install: the window shows nothing more.
  await restartedToUpdate(p, 2);
});

test.skipIf(process.platform === "darwin")(
  "in a browser, a newer Arroxy downloads on Update, and the window says to restart to update in the desktop app",
  async () => {
    const { page: p } = await journey(browser, "update-offer");
    await updatesAndTools(p);
    const row = p.locator('[data-found^="Version "]');
    await row.getByRole("button", { name: "Download the update" }).click();
    await expect(row).toContainText("Version 99.0.0 is downloaded.");
    await expect(row).toContainText(
      "Restart to update in the desktop app, on the computer Arroxy runs on.",
    );
    await expect(row.getByRole("button", { name: "Restart to update" })).toHaveCount(0);
  },
);

// On a network that blocks the update feeds, a person must not be told
// they have the newest version.
test("when no update feed answered, Settings says the check got no answer, never that Arroxy is up to date", async () => {
  const { page: p } = await journey(browser, "update-unanswered");
  await updatesAndTools(p);
  const row = p.locator('[data-found^="Version "]');
  await expect(row).toContainText(
    "Couldn't check for updates: no update server answered. If you're online, a VPN or proxy may be needed; Arroxy tries again by itself.",
  );
  await expect(row).not.toContainText("Up to date");
});

// An install the app can't update yet says what a person does, one
// step: a signed Mac app still on its disk image moves into Applications
// first, the link left for clients that predate the move; Scoop's updates
// by Scoop's command, as old Arroxy said.
test("a Mac app still on its disk image says to move it into Applications", async () => {
  const { page: p, a11y } = await journey(browser, "update-move");
  await updatesAndTools(p);
  const row = p.locator('[data-found^="Version "]');
  await expect(row).toContainText("Version 99.0.0 is out. To update:");
  await expect(row).toContainText(
    "Move Arroxy to the Applications folder on the computer Arroxy runs on, then open it from there to update.",
  );
  await expect(row.getByRole("link")).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Download the update" })).toHaveCount(0);
  await a11y("Settings' Updates, move into Applications");
});

test("Scoop's install names Scoop's command", async () => {
  const { page: scoop } = await journey(browser, "update-command");
  await updatesAndTools(scoop);
  const scoopRow = scoop.locator('[data-found^="Version "]');
  await expect(scoopRow).toContainText("Version 99.0.0 is out. To update:");
  // Scoop won't replace a program that runs, and a phone's browser reads
  // the same Settings.
  await expect(scoopRow).toContainText(
    "Quit Arroxy, then run this in a terminal on the computer Arroxy runs on:",
  );
  await expect(scoopRow.locator("code")).toHaveText("scoop update arroxy");
  await expect(scoopRow.getByRole("link")).toHaveCount(0);
});

const thisComputer = async (p: Page) => {
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "This computer" })
    .click();
};

// Where the app can't apply Start at login, its switch says why, as
// the core works it out; a core run from its source code is such a place.
test("in the app, Start at login's switch, where the app can't apply it, says why and only turns off", async () => {
  const { page: p, a11y, scenario } = await journey(browser, "fresh", { shell: true });
  await thisComputer(p);
  const row = p.locator('[data-found="Open Arroxy when you log in"]');
  const on = row.getByRole("switch");
  await expect(on).toBeDisabled();
  await expect(row).toContainText(
    "Arroxy runs from its source code here, which no login can start",
  );
  await a11y("This computer, Start at login where the app can't apply it");
  // Turned on elsewhere, as a first subscription does (see docs/adr/0001-one-daemon-per-user.md): it still
  // turns off here.
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "setting", key: "start_at_login" }, patch: { value: true } }],
        } as never);
      }),
    ),
  );
  await expect(on).toBeChecked();
  await on.click();
  await expect(on).not.toBeChecked();
  await expect(on).toBeDisabled();
});

// The command a new terminal runs, as the app's shell says it stands.
test("in the app, This computer says where the arroxy command is and that the agent apps added from Agents use it, Remove and Install change it, leaving focus on the button that replaced the one pressed, and a refusal says why", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  await answer(p, { command: { _tag: "installed", where: "/home/user/.local/bin/arroxy" } });
  await thisComputer(p);
  const row = p.locator('[data-found="Command line"]');
  await expect(row).toContainText(
    "Installed at /home/user/.local/bin/arroxy. In a terminal, run arroxy --help. Agent apps added from Agents start Arroxy through this command, so removing it stops them until it is installed again.",
  );
  await a11y("This computer, the command installed");
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(row).toContainText("Not installed. Arroxy adds it again only when you install it.");
  await expect(row).not.toContainText("Agent apps");
  await expect(row.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Install the command line" })).toBeFocused();
  // What the shell refuses with reaches the user in its own words.
  await answer(p, { commandRefused: "/home/user/.local/bin isn't writable" });
  await row.getByRole("button", { name: "Install" }).click();
  await expect(
    p.getByText("The command line didn't change: /home/user/.local/bin isn't writable"),
  ).toBeVisible();
  await p.getByRole("button", { name: "Dismiss" }).click();
  await answer(p, { commandRefused: undefined });
  await row.getByRole("button", { name: "Install" }).click();
  await expect(row).toContainText("Installed at /home/user/.local/bin/arroxy.");
});

test.each([
  {
    command: { _tag: "unsupported", reason: "portable" },
    says: "The portable Arroxy has no command line. Install Arroxy to get it.",
  },
  // Another arroxy a terminal finds first is left alone.
  {
    command: { _tag: "elsewhere", where: "/usr/local/bin/arroxy" },
    says: "A terminal runs another arroxy first, at /usr/local/bin/arroxy, which Arroxy leaves alone. To use this Arroxy's command instead, remove that one, then open Settings again and choose Install.",
  },
] as const)(
  "in the app, a command line Arroxy can't install or doesn't own says why and offers neither Install nor Remove ($command._tag)",
  async ({ command, says }) => {
    const { page: p } = await journey(browser, "fresh", { shell: true });
    await answer(p, { command });
    await thisComputer(p);
    const row = p.locator('[data-found="Command line"]');
    await expect(row).toContainText(says);
    await expect(row.getByRole("button")).toHaveCount(0);
  },
);

// A disk-image install's own command stays behind once a package's comes
// first on the PATH, unseen unless Settings shows it.
test("in the app, where a package's command comes first, This computer says where the app's own command from an earlier install is, that agent apps may use it, and offers Remove, after which it offers nothing", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  await answer(p, {
    command: {
      _tag: "by_package",
      where: "/opt/homebrew/bin/arroxy",
      left: "/Users/user/.local/bin/arroxy",
    },
  });
  await thisComputer(p);
  const row = p.locator('[data-found="Command line"]');
  const package_ =
    "A terminal runs this Arroxy's arroxy from /opt/homebrew/bin/arroxy. The package you installed Arroxy with put it there, and uninstalling Arroxy removes it.";
  await expect(row).toContainText(
    `${package_} This Arroxy's own command is also at /Users/user/.local/bin/arroxy, from an earlier install. Remove deletes it and the lines Arroxy added to your shell's startup file. Agent apps added from Agents start Arroxy through this command, so removing it stops them until it is installed again.`,
  );
  await row.getByRole("button", { name: "Remove the command line" }).click();
  await expect(row).not.toContainText("earlier install");
  await expect(row).toContainText(package_);
  await expect(row.getByRole("button")).toHaveCount(0);
});

// Another program's command first: Remove takes this Arroxy's own, the one
// a terminal would run once the other is gone, so the row says which.
test("in the app, where another program's arroxy comes first, This computer says this Arroxy's own runs once that one is gone and that Remove deletes this Arroxy's own", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  await answer(p, {
    command: {
      _tag: "elsewhere",
      where: "/usr/local/bin/arroxy",
      left: "/Users/user/.local/bin/arroxy",
    },
  });
  await thisComputer(p);
  const row = p.locator('[data-found="Command line"]');
  await expect(row).toContainText(
    "A terminal runs another arroxy first, at /usr/local/bin/arroxy. This Arroxy's own is at /Users/user/.local/bin/arroxy and runs once that one is gone. Remove deletes this Arroxy's own and the lines Arroxy added to your shell's startup file. Agent apps added from Agents start Arroxy through this command, so removing it stops them until it is installed again.",
  );
  await expect(row.getByRole("button")).toHaveText(["Remove"]);
});

test.each([true, false])(
  "in the app, This computer offers to keep downloading after closing the window where the desktop shows the tray icon, which once turned off Reset turns on again, and says closing quits where it doesn't (tray: %s)",
  async (tray) => {
    const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
    await answer(p, { tray });
    await thisComputer(p);
    const keep = p.locator('[data-found="Keep downloading after closing the window"]');
    const quits = p.locator('[data-found="Closing the window quits Arroxy"]');
    if (tray) {
      const on = keep.getByRole("switch");
      const reset = p.getByRole("button", {
        name: "Reset Keep downloading after closing the window",
      });
      await expect(on).toBeChecked();
      await expect(quits).toHaveCount(0);
      // Turned off, it offers the way back to what Arroxy ships.
      await on.click();
      await expect(on).not.toBeChecked();
      await reset.click();
      await expect(on).toBeChecked();
      await expect(reset).toHaveCount(0);
      return;
    }
    await expect(quits).toContainText(
      "This desktop has no menu bar or notification area icon for Arroxy, so it can't keep running without its window.",
    );
    await expect(quits.getByRole("switch")).toHaveCount(0);
    await expect(keep).toHaveCount(0);
    await a11y("This computer with no tray icon");
  },
);

test.each([
  {
    where: "in the app",
    section: "This computer",
    name: "Tell me when Arroxy needs me",
    shipped: "on",
  },
  {
    where: "in any window",
    section: "About",
    name: "Send anonymous usage reports",
    shipped: "on",
  },
  {
    where: "in any window",
    section: "Downloads",
    name: "Remove finished downloads",
    shipped: "off",
  },
])(
  "$where, $name is $shipped as Arroxy ships it, changes alone, and Reset puts it back",
  async ({ where, section, name, shipped }) => {
    const { page: p } = await journey(browser, "fresh", { shell: where === "in the app" });
    await p.getByRole("button", { name: "Settings" }).first().click();
    await p
      .getByRole("listbox", { name: "Settings sections" })
      .getByRole("option", { name: section })
      .click();
    const on = p.getByRole("switch", { name });
    const reset = p.getByRole("button", { name: `Reset ${name}` });
    const checked = shipped === "on";
    await expect(on).toBeChecked({ checked });
    await expect(reset).toHaveCount(0);
    // The other switches on the page stay as they were.
    const others = p.getByRole("switch").and(p.locator(`:not([aria-label="${name}"])`));
    const before = await others.evaluateAll((ss) => ss.map((s) => s.ariaChecked));
    await on.click();
    await expect(on).toBeChecked({ checked: !checked });
    expect(await others.evaluateAll((ss) => ss.map((s) => s.ariaChecked))).toEqual(before);
    await reset.click();
    await expect(on).toBeChecked({ checked });
    await expect(reset).toHaveCount(0);
  },
);

test("a second press on a switch, before the window hears of the first, takes the first back", async () => {
  const { page: p } = await journey(browser, "fresh");
  const core = await routeCore(p);
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const on = p.getByRole("switch", { name: "Remove finished downloads" });
  const reset = p.getByRole("button", { name: "Reset Remove finished downloads" });
  await expect(on).toBeChecked({ checked: false });
  const records = core.holdRecord(
    (r) => (r as { ref?: { key?: unknown } }).ref?.key === "remove_done",
  );
  await on.click();
  await expect(on).toBeChecked();
  await on.click();
  await expect(on).toBeChecked({ checked: false });
  records.release();
  // The core has the second press as the user's own value, which Reset takes away.
  await expect(reset).toBeVisible();
  await expect(on).toBeChecked({ checked: false });
});

test("where the law asks first, Downloads asks about usage reports and Settings says they're not answered yet, with the switch off; Allow turns the switch on and takes the question away", async () => {
  const { page: p, a11y } = await journey(browser, "usage-reports-ask");
  const question = p.getByText(/^Allow anonymous usage reports\?/);
  await expect(question).toBeVisible();
  await a11y("Downloads asking about usage reports");
  await openSettings(p, "About");
  const reports = p.getByRole("switch", { name: "Send anonymous usage reports" });
  await expect(reports).toBeChecked({ checked: false });
  await expect(p.getByText(/^Not answered yet, so nothing is sent\./)).toBeVisible();
  await a11y("Settings' usage reports, not answered");
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await p.getByRole("button", { name: "Allow usage reports" }).click();
  await expect(question).toHaveCount(0);
  await openSettings(p, "About");
  await expect(reports).toBeChecked();
  await expect(p.getByText(/^Not answered yet/)).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Reset Send anonymous usage reports" })).toBeVisible();
});

test("where the law only asks that the user is told, Downloads says reports are on and Turn usage reports off answers with the switch off", async () => {
  const { page: p } = await journey(browser, "usage-reports-told");
  await expect(p.getByText(/^Anonymous usage reports are on\./)).toBeVisible();
  await p.getByRole("button", { name: "Turn usage reports off" }).click();
  await expect(p.getByText(/^Anonymous usage reports are on\./)).toHaveCount(0);
  await openSettings(p, "About");
  await expect(p.getByRole("switch", { name: "Send anonymous usage reports" })).toBeChecked({
    checked: false,
  });
});

test("in the app, Change records the download shortcut from the next keys pressed, with the app letting go of its keys meanwhile, refuses keys typing or other apps need and says why, keeps the old keys on Escape or on leaving, turns the shortcut on, and Reset puts back Arroxy's keys", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  await thisComputer(p);
  const mac = await p.evaluate(() => /Mac/.test(navigator.platform));
  // Windows takes no Ctrl with Alt, which types there as AltGr.
  const win = await p.evaluate(() => navigator.platform.startsWith("Win"));
  const orAlt = win ? "" : ` or ${mac ? "⌥" : "Alt"}`;
  const row = p.locator('[data-found="Download shortcut"]');
  const keys = row.locator("kbd kbd");
  const on = row.getByRole("switch");
  const change = row.getByRole("button", { name: "Change the download shortcut" });
  const reset = p.getByRole("button", { name: "Reset Download shortcut" });
  // As shipped: Cmd or Ctrl with Shift and D, on.
  const shipped = mac ? ["⇧", "⌘", "D"] : ["Ctrl", "Shift", "D"];
  await expect(keys).toHaveText(shipped);
  await expect(on).toBeChecked();
  await expect(reset).toHaveCount(0);
  const status = row.getByRole("status");
  const idle = "Downloads the copied link from any app, with the profile for new downloads.";
  await change.click();
  await expect(status).toHaveText("Press the new keys. Escape keeps the old ones.");
  // Its own keys reach the window rather than downloading.
  await hotkeyPaused(p, [true]);
  await a11y("This computer, recording the download shortcut");
  await p.keyboard.press("Shift+K");
  await expect(status).toHaveText(
    `Other apps need ${mac ? "⇧K" : "Shift+K"}. Hold ${mac ? "⌘" : "Ctrl"} with ${mac ? "⇧" : "Shift"}${orAlt}, or use an F key alone.`,
  );
  await p.keyboard.press("ControlOrMeta+C");
  await expect(status).toHaveText(
    `Other apps use ${mac ? "⌘" : "Ctrl"} with one key for their own commands, such as copy and paste. Add ${mac ? "⇧" : "Shift"}${orAlt}.`,
  );
  await p.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(status).toHaveText(
    `Other apps redo with ${mac ? "⇧⌘Z" : "Ctrl+Shift+Z"}. Try another letter.`,
  );
  await p.keyboard.press("ControlOrMeta+Shift+T");
  await expect(status).toHaveText(
    `Browsers reopen a closed tab with ${mac ? "⇧⌘T" : "Ctrl+Shift+T"}. Try another letter.`,
  );
  // What only this OS refuses.
  if (mac) {
    await p.keyboard.press("Meta+Shift+3");
    await expect(status).toHaveText("macOS takes screenshots with ⇧⌘3. Try another key.");
  } else if (win) {
    await p.keyboard.press("Control+Alt+K");
    await expect(status).toHaveText(
      "On Windows, Ctrl with Alt types characters such as @ and € on many keyboards. Hold Ctrl with Shift instead.",
    );
  }
  await p.keyboard.press("Alt+K");
  await expect(status).toHaveText(
    mac
      ? "⌥K types a character in other apps. Add ⌘."
      : "Other apps open a menu with Alt+K. Add Ctrl.",
  );
  // Control on macOS, the Windows key elsewhere.
  await p.keyboard.press(mac ? "Control+K" : "Meta+K");
  await expect(status).toHaveText(
    `The shortcut can't use ${mac ? "Control" : "the Windows key"}. Hold ${mac ? "⌘" : "Ctrl"} with ${mac ? "⇧" : "Shift"}${orAlt} instead.`,
  );
  await p.keyboard.press("Escape");
  await expect(status).toHaveText(idle);
  await expect(keys).toHaveText(shipped);
  await expect(change).toBeFocused();
  await hotkeyPaused(p, [true, false]);
  // Leaving it keeps them too.
  await change.click();
  await p.keyboard.press("Tab");
  await expect(status).toHaveText(idle);
  await expect(keys).toHaveText(shipped);
  await hotkeyPaused(p, [true, false, true, false]);
  // Recorded while off, the keys turn it on.
  await on.click();
  await expect(on).not.toBeChecked();
  await change.click();
  await p.keyboard.press("ControlOrMeta+Shift+K");
  await expect(keys).toHaveText(mac ? ["⇧", "⌘", "K"] : ["Ctrl", "Shift", "K"]);
  await expect(on).toBeChecked();
  await expect(change).toBeFocused();
  await hotkeyPaused(p, [true, false, true, false, true, false]);
  await reset.click();
  await expect(keys).toHaveText(shipped);
  await expect(reset).toHaveCount(0);
});

// What only one OS refuses is the core's, for its own device. A
// window told it runs on another OS takes those keys; the core refuses them
// by code, and the row says why in the catalog's words for that code, which
// name the core's OS and its keys. On a core whose OS refuses none of them,
// they become the shortcut.
test("in a window whose OS differs from its core's, keys only the core's OS refuses wait for others with the reason in the row, and keys it takes become the shortcut", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  const core = process.platform;
  const windowOs = core === "darwin" ? "Win32" : "MacIntel";
  await p
    .context()
    .addInitScript(
      `Object.defineProperty(Navigator.prototype, "platform", { get: () => ${JSON.stringify(windowOs)} })`,
    );
  await p.reload();
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  const keys = row.locator("kbd kbd");
  const status = row.getByRole("status");
  const change = row.getByRole("button", { name: "Change the download shortcut" });
  const shipped = core === "darwin" ? ["Ctrl", "Shift", "D"] : ["⇧", "⌘", "D"];
  await expect(keys).toHaveText(shipped);
  await change.click();
  if (core === "darwin") {
    await p.keyboard.press("Control+Shift+3");
    await expect(status).toHaveText(
      "Not keys this computer's shortcut may take: macOS takes screenshots with Cmd, Shift and 3, 4 or 5",
    );
  } else {
    await p.keyboard.press("Meta+Alt+K");
    if (core === "win32")
      await expect(status).toHaveText(
        "Not keys this computer's shortcut may take: Ctrl and Alt together type characters on Windows, as AltGr",
      );
    else {
      // A Linux core refuses none of a Mac window's keys, so only the
      // taking half runs here; the refusing half runs on macOS and
      // Windows, which the landing runs cover.
      await expect(keys).toHaveText(["⌥", "⌘", "K"]);
      return;
    }
  }
  // Still recording, for other keys.
  await expect(row.getByRole("button", { pressed: true })).toBeFocused();
  await expect(keys).toHaveText(shipped);
  await expect(p.getByText(/^Not saved/)).toHaveCount(0);
});

test("in the app, the download shortcut says when the OS refuses its keys, as the shell tells it, only while it is on with those keys", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  const mac = await p.evaluate(() => /Mac/.test(navigator.platform));
  // Arroxy's keys, taken before Settings opens.
  await answer(p, {
    hotkey: { _tag: "taken", keys: { key: "D", modifiers: ["primary", "shift"] } },
  });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  const status = row.getByRole("status");
  const on = row.getByRole("switch");
  const idle = "Downloads the copied link from any app, with the profile for new downloads.";
  const taken = (keys: string) =>
    `Another app may already use ${keys}, so this shortcut does nothing. Change it to other keys.`;
  await expect(status).toHaveText(taken(mac ? "⇧⌘D" : "Ctrl+Shift+D"));
  await a11y("This computer, the download shortcut's keys taken by another app");
  await on.click();
  await expect(status).toHaveText(idle);
  await on.click();
  await expect(status).toHaveText(taken(mac ? "⇧⌘D" : "Ctrl+Shift+D"));
  // New keys aren't the ones taken, until the shell says they are.
  await row.getByRole("button", { name: "Change the download shortcut" }).click();
  await p.keyboard.press("ControlOrMeta+Shift+K");
  await expect(status).toHaveText(idle);
  await answer(p, {
    hotkey: { _tag: "taken", keys: { key: "K", modifiers: ["primary", "shift"] } },
  });
  await expect(status).toHaveText(taken(mac ? "⇧⌘K" : "Ctrl+Shift+K"));
  await answer(p, {
    hotkey: { _tag: "registered", keys: { key: "K", modifiers: ["primary", "shift"] } },
  });
  await expect(status).toHaveText(idle);
});

test("in the app, a download shortcut whose keys the shell can't read says they need a newer Arroxy, showing no keys, and Change gives it keys the shell holds, which it shows", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { shell: true });
  // A newer core's shortcut with a modifier this Arroxy doesn't know.
  const core = await routeCore(
    p,
    undefined,
    shippedShortcut({ key: "D", modifiers: ["hyper", "shift"] }, true),
  );
  await core.drop();
  await answer(p, { hotkey: { _tag: "unreadable" } });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  const status = row.getByRole("status");
  await expect(status).toHaveText(
    "This shortcut's keys need a newer Arroxy, so it does nothing here. Update Arroxy, or change it to other keys.",
  );
  await expect(row.locator("kbd")).toHaveCount(0);
  await expect(row.getByRole("switch")).toBeChecked();
  await a11y("This computer, a download shortcut whose keys need a newer Arroxy");
  await row.getByRole("button", { name: "Change the download shortcut" }).click();
  await p.keyboard.press("ControlOrMeta+Shift+K");
  await answer(p, {
    hotkey: { _tag: "registered", keys: { key: "K", modifiers: ["primary", "shift"] } },
  });
  await expect(status).toHaveText(
    "Downloads the copied link from any app, with the profile for new downloads.",
  );
  await expect(row.locator("kbd").filter({ hasText: "K" })).not.toHaveCount(0);
});

// Turned off, the shell holds nothing and has nothing to say of the keys:
// the window's own reading of them says why they'd do nothing.
test("in the app, a download shortcut that is off, whose keys need a newer Arroxy, says so and shows no keys", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  const core = await routeCore(
    p,
    undefined,
    shippedShortcut({ key: "D", modifiers: ["hyper", "shift"] }, false),
  );
  await core.drop();
  await answer(p, { hotkey: { _tag: "off" } });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  await expect(row.getByRole("status")).toHaveText(
    "This shortcut's keys need a newer Arroxy, so it does nothing here. Update Arroxy, or change it to other keys.",
  );
  await expect(row.getByRole("switch")).not.toBeChecked();
  await expect(row.locator("kbd")).toHaveCount(0);
});

test("in the app, where no shortcut for every app can be had, the download shortcut's row says why with its switch off and disabled and no keys or Change, and the saved keys come back with a desktop that can", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  const keys = { key: "D", modifiers: ["primary", "shift"] } as const;
  await answer(p, { hotkey: { _tag: "registered", keys } });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  const on = row.getByRole("switch");
  const change = row.getByRole("button", { name: "Change the download shortcut" });
  await expect(on).toBeChecked();
  await expect(change).toBeVisible();
  await answer(p, { hotkey: { _tag: "unavailable", reason: "xwayland" } });
  await expect(row.getByRole("status")).toHaveText(
    /^On this desktop, a shortcut works only while an X11 app has focus\. .*tray menu\.$/,
  );
  await expect(on).not.toBeChecked();
  await expect(on).toBeDisabled();
  await expect(change).toHaveCount(0);
  await expect(row.locator("kbd")).toHaveCount(0);
  await answer(p, { hotkey: { _tag: "unavailable", reason: "no_portal" } });
  await expect(row.getByRole("status")).toHaveText(
    /^This desktop doesn't let apps have a shortcut that works in every app\./,
  );
  await expect(on).toBeDisabled();
  // Nothing was written: a desktop that can bring the shortcut back as it was.
  await answer(p, { hotkey: { _tag: "registered", keys } });
  await expect(on).toBeChecked();
  await expect(on).toBeEnabled();
  await expect(change).toBeVisible();
});

test("in the app, on KDE, the download shortcut's row names the System Settings page that lets X11 apps listen for keystrokes, with its switch off and disabled", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  await answer(p, { hotkey: { _tag: "unavailable", reason: "xwayland_kde" } });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  await expect(row.getByRole("status")).toContainText(
    "In System Settings, under Legacy X11 App Support, allow listening for keystrokes with Control, Alt, or Meta held, then restart Arroxy.",
  );
  await expect(row.getByRole("switch")).toBeDisabled();
  await expect(row.getByRole("switch")).not.toBeChecked();
});

test("in the app, on Plasma 5.27 where X11 apps see keys only with a modifier held, a function key alone as the download shortcut says so and keeps Change, and keys with a modifier say nothing", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true, platform: "Linux x86_64" });
  await answer(p, {
    hotkey: { _tag: "registered", keys: { key: "D", modifiers: ["primary", "shift"] } },
  });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  const status = row.getByRole("status");
  await row.getByRole("button", { name: "Change the download shortcut" }).click();
  await p.keyboard.press("F9");
  await answer(p, { hotkey: { _tag: "needs_modifier", keys: { key: "F9", modifiers: [] } } });
  await expect(status).toHaveText(
    "F9 works here only while an X11 app has focus. Change it to a function key with Ctrl, Alt, or Shift held, or to a letter with Ctrl and Shift, or in System Settings, under Legacy X11 App Support, set “Allow legacy X11 apps to read keystrokes typed in all apps” to “Always”, which lets any X11 app read what you type, then restart Arroxy.",
  );
  await expect(row.getByRole("switch")).toBeChecked();
  await row.getByRole("button", { name: "Change the download shortcut" }).click();
  await p.keyboard.press("Alt+F9");
  await answer(p, { hotkey: { _tag: "registered", keys: { key: "F9", modifiers: ["alt"] } } });
  await expect(status).toHaveText(
    "Downloads the copied link from any app, with the profile for new downloads.",
  );
});

test("in the app, on Plasma 5.27, the download shortcut's row gives the page's own words for the option that lets X11 apps listen for keystrokes", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  await answer(p, { hotkey: { _tag: "unavailable", reason: "xwayland_kde5" } });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  await expect(row.getByRole("status")).toContainText(
    "In System Settings, under Legacy X11 App Support, set “Allow legacy X11 apps to read keystrokes typed in all apps” to “All keys, but only while Meta, Ctrl, Alt, or Shift keys are pressed”, then restart Arroxy. Until then, paste a copied link in Arroxy, or use Download the copied link in the tray menu.",
  );
  await expect(row.getByRole("switch")).toBeDisabled();
});

test("in the app, Open Arroxy when you log in says the download shortcut works from the start only while the shell holds its keys", async () => {
  const { page: p } = await journey(browser, "installed", { shell: true });
  await thisComputer(p);
  const login = p.locator('[data-found="Open Arroxy when you log in"]');
  await expect(login.getByRole("switch")).toBeEnabled();
  const keys = { key: "D", modifiers: ["primary", "shift"] } as const;
  await answer(p, { hotkey: { _tag: "registered", keys } });
  await expect(login).toContainText("so the download shortcut works from the start.");
  // Every other state: the shortcut isn't working, so nothing is promised of it.
  for (const hotkey of [
    { _tag: "unavailable", reason: "no_portal" },
    { _tag: "unavailable", reason: "xwayland" },
    { _tag: "unavailable", reason: "xwayland_kde" },
    { _tag: "unavailable", reason: "xwayland_kde5" },
    { _tag: "taken", keys },
    { _tag: "unasked", keys },
    { _tag: "refused", keys },
    { _tag: "needs_modifier", keys: { key: "F9", modifiers: [] } },
  ] as const) {
    await answer(p, { hotkey });
    await expect(login).toContainText("Arroxy waits in the menu bar or notification area.");
    await expect(login).not.toContainText("download shortcut");
    await answer(p, { hotkey: { _tag: "registered", keys } });
    await expect(login).toContainText("so the download shortcut works from the start.");
  }
  // Off while the shortcut is on is the shell catching up with the preferences, as at start.
  await answer(p, { hotkey: { _tag: "off" } });
  await expect(login).toContainText("so the download shortcut works from the start.");
  // Off by the user's switch, it isn't working.
  await p.locator('[data-found="Download shortcut"]').getByRole("switch").click();
  await expect(login).toContainText("Arroxy waits in the menu bar or notification area.");
  await expect(login).not.toContainText("download shortcut");
});

test("in the app, where the shell can't say how the shortcut stands, the download shortcut's row says so, with its switch off and disabled and no Change", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  await answer(p, { hotkeyRead: "refused" });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  await expect(row.getByRole("status")).toHaveText(
    "Arroxy can't tell whether a shortcut works on this computer. Copy a link and paste it in Arroxy, or use Download the copied link in the tray menu.",
  );
  await expect(row.getByRole("switch")).toBeDisabled();
  await expect(row.getByRole("switch")).not.toBeChecked();
  await expect(row.getByRole("button", { name: "Change the download shortcut" })).toHaveCount(0);
  // A change the shell tells afterwards brings the row back.
  await answer(p, {
    hotkey: { _tag: "registered", keys: { key: "D", modifiers: ["primary", "shift"] } },
  });
  await expect(row.getByRole("switch")).toBeEnabled();
  await expect(row.getByRole("switch")).toBeChecked();
  await expect(row.getByRole("button", { name: "Change the download shortcut" })).toBeVisible();
});

test("in the app, a recording under way ends when the shell says the keys can't be had, lets the OS have the shortcut's keys back, and Change records again once the shortcut returns", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  const keys = { key: "D", modifiers: ["primary", "shift"] } as const;
  await answer(p, { hotkey: { _tag: "registered", keys } });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  await row.getByRole("button", { name: "Change the download shortcut" }).click();
  await expect(row.getByRole("status")).toContainText("Press the new keys");
  await hotkeyPaused(p, [true]);
  await answer(p, { hotkey: { _tag: "unavailable", reason: "xwayland" } });
  await hotkeyPaused(p, [true, false]);
  await answer(p, { hotkey: { _tag: "registered", keys } });
  const change = row.getByRole("button", { name: "Change the download shortcut" });
  await expect(change).toBeVisible();
  await expect(change).toHaveAttribute("aria-pressed", "false");
  await expect(row.getByRole("status")).not.toContainText("Press the new keys");
  await change.click();
  await expect(row.getByRole("status")).toContainText("Press the new keys");
  await hotkeyPaused(p, [true, false, true]);
});

test("in the app, Open Arroxy when you log in keeps its text while the shell hasn't said how the shortcut stands, and leaves the shortcut out when it can't say, until the shell tells a change", async () => {
  const { page: p } = await journey(browser, "installed", { shell: true });
  const login = p.locator('[data-found="Open Arroxy when you log in"]');
  const away = async () => {
    await p
      .getByRole("listbox", { name: "Settings sections" })
      .getByRole("option", { name: "Appearance" })
      .click();
    await p
      .getByRole("listbox", { name: "Settings sections" })
      .getByRole("option", { name: "This computer" })
      .click();
  };
  await answer(p, { hotkeyRead: "never" });
  await thisComputer(p);
  await expect(login).toContainText("so the download shortcut works from the start.");
  await answer(p, { hotkeyRead: "refused" });
  await away();
  await expect(login).toContainText("Arroxy waits in the menu bar or notification area.");
  await expect(login).not.toContainText("download shortcut");
  // A change the shell tells afterwards is newer than the failed read.
  await answer(p, {
    hotkey: { _tag: "registered", keys: { key: "D", modifiers: ["primary", "shift"] } },
  });
  await expect(login).toContainText("so the download shortcut works from the start.");
});

test("in the app, new keys are asked for after the shell holds them, never while the old keys are all it has", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  const old = { key: "D", modifiers: ["primary", "shift"] } as const;
  const recorded = { key: "K", modifiers: ["primary", "shift"] } as const;
  // Behind a portal the shell holds keys back until the user's act.
  await answer(p, { hotkey: { _tag: "unasked", keys: old } });
  await thisComputer(p);
  const row = p.locator('[data-found="Download shortcut"]');
  await row.getByRole("button", { name: "Change the download shortcut" }).click();
  await p.keyboard.press("ControlOrMeta+Shift+K");
  // The recorder let go of the old keys without asking for them.
  await hotkeyPaused(p, [true, false]);
  await expect(row.getByRole("button", { pressed: true })).toHaveCount(0);
  await hotkeyAsked(p, 0);
  // The shell now holds the new keys, waiting: that is when the user's act reaches it.
  await answer(p, { hotkey: { _tag: "unasked", keys: recorded } });
  await hotkeyAsked(p, 1);
});

test("in the app, turning the shortcut on asks for its keys once the shell holds them, not before", async () => {
  const { page: p } = await journey(browser, "fresh", { shell: true });
  const keys = { key: "D", modifiers: ["primary", "shift"] } as const;
  await answer(p, { hotkey: { _tag: "unasked", keys } });
  await thisComputer(p);
  const on = p.locator('[data-found="Download shortcut"]').getByRole("switch");
  await expect(on).toBeChecked();
  await on.click();
  await expect(on).not.toBeChecked();
  // The shell lets go of the keys it held back.
  await answer(p, { hotkey: { _tag: "off" } });
  await on.click();
  await expect(on).toBeChecked();
  await hotkeyAsked(p, 0);
  // Its keys reach the shell, which holds them back: now the act is sent.
  await answer(p, { hotkey: { _tag: "unasked", keys } });
  await hotkeyAsked(p, 1);
});

test("in a browser, Settings' Explore says Explore belongs to the app and offers no search engine", async () => {
  const { page: p } = await journey(browser, "fresh");
  await openSettings(p, "Explore");
  await expect(p.getByText("Explore belongs to the desktop app.")).toBeVisible();
  await expect(p.getByRole("combobox", { name: "Search engine" })).toHaveCount(0);
});

const tools = async (p: Page) => {
  await updatesAndTools(p);
  return (tool: string) => p.locator(`[data-found="${tool}"]`);
};

// What a tool does is the core's words; a notice about the tool
// takes that line, so what needs the user stays under the name.
test("a tool's row says what it does until a notice about it takes that line", async () => {
  const { page: p } = await journey(browser, "own-tools");
  const row = (await tools(p))("gallery-dl");
  const about = row.getByText("Downloads pictures and posts from galleries and social sites");
  await expect(about).toBeVisible();
  await row.getByRole("button", { name: /^Use your gallery-dl at / }).click();
  await row.getByRole("button", { name: "Use your gallery-dl", exact: true }).click();
  await expect(row).toContainText("Arroxy runs your own gallery-dl");
  await expect(about).toHaveCount(0);
});

test("a tool found on the computer is used only once Settings has shown what running it costs, and Use Arroxy's own puts Arroxy's back", async () => {
  const { page: p, a11y, scenario } = await journey(browser, "own-tools");
  const row = (await tools(p))("gallery-dl");
  // Where the scenario's computer has it.
  const file = path.join(
    path.dirname(scenario.data),
    "computer",
    "bin",
    process.platform === "win32" ? "gallery-dl.exe" : "gallery-dl",
  );
  const found = row.getByRole("button", { name: /^Use your gallery-dl at / });
  const cost = row.getByRole("group", {
    name: "Before using your own gallery-dl",
  });
  const ownFile = row.getByText(/^Your own file/);
  // Cancel leaves Arroxy's own.
  await found.click();
  await expect(cost).toContainText("Arroxy runs your own gallery-dl, which it didn't test");
  await a11y("a found tool's cost, before it is used");
  await cost.getByRole("button", { name: "Cancel" }).click();
  await expect(cost).toHaveCount(0);
  await expect(ownFile).toHaveCount(0);
  await found.click();
  await cost.getByRole("button", { name: "Use your gallery-dl" }).click();
  await expect(ownFile).toHaveText(`Your own file: ${file}`);
  await expect(found).toHaveCount(0);
  // What it costs stays told, with the way back.
  await expect(row).toContainText("Arroxy runs your own gallery-dl");
  await a11y("a tool run from the user's own file");
  await row.getByRole("button", { name: "Use Arroxy's own gallery-dl" }).click();
  await expect(ownFile).toHaveCount(0);
  await expect(found).toBeVisible();
});

test("in the app, a file the user chooses for a tool is checked by the core, which says why it can't run one, and one that runs is used only once its cost is shown", async () => {
  const { page: p, scenario } = await journey(browser, "own-tools", {
    shell: true,
  });
  const row = (await tools(p))("yt-dlp");
  const choose = row.getByRole("button", { name: "Use a file of your own…" });
  const missing = path.join(path.dirname(scenario.data), "nowhere", "yt-dlp");
  await answer(p, { pick: missing });
  await choose.click();
  const escaped = missing.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await expect(row.getByRole("alert")).toHaveText(
    new RegExp(`^Not saved\\s*${escaped} isn't a file Arroxy can run: nothing is there$`),
  );
  // A file that runs is used once the cost is shown.
  const mine = path.join(path.dirname(scenario.data), "my-yt-dlp");
  writeFileSync(mine, "");
  chmodSync(mine, 0o755);
  await answer(p, { pick: mine });
  await choose.click();
  await expect(row.getByRole("alert")).toHaveCount(0);
  await expect(row.getByRole("group", { name: "Before using your own yt-dlp" })).toContainText(
    "Arroxy runs your own yt-dlp, which it didn't test",
  );
  await expect(row.getByText(/^Your own file/)).toHaveCount(0);
  await row.getByRole("button", { name: "Use your yt-dlp" }).click();
  await expect(row).toContainText(`Your own file: ${mine}`);
});

test("in the app, Install opens a terminal that installs the tool, and copies the command where no terminal opens or the app refuses", async () => {
  const { page: p } = await journey(browser, "own-tools", {
    shell: true,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const install = (await tools(p))("yt-dlp").getByRole("button", {
    name: /^Install yt-dlp with /,
  });
  await install.click();
  await expect(p.getByText("A terminal opened to install yt-dlp.", { exact: false })).toBeVisible();
  expect(await installs(p)).toEqual(["yt-dlp"]);
  for (const terminal of [false, "refuse"] as const) {
    await answer(p, { terminal });
    await p.evaluate(() => navigator.clipboard.writeText(""));
    await install.click();
    const copied = p
      .getByText(/^Copied\. Run it in a terminal on the computer Arroxy runs on: /)
      .last();
    await expect(copied, String(terminal)).toBeVisible();
    // The command the toast shows is the one copied, before the toast shows.
    const command = await p.evaluate(() => navigator.clipboard.readText());
    expect(command).toMatch(/ install .*yt-dlp/);
    await expect(copied).toContainText(command);
  }
});

test("in a browser, Install copies the command to run on the computer Arroxy runs on, and Use a file of your own… asks for the file's path typed, the browser opening no files there, its dialog saying why the core can't run one", async () => {
  const { page: p, scenario } = await journey(browser, "own-tools", {
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const row = (await tools(p))("yt-dlp");
  await row.getByRole("button", { name: "Use a file of your own…" }).click();
  const dialog = p.getByRole("dialog", { name: "Choose your own yt-dlp" });
  await expect(dialog).toContainText(
    "This browser can't open files on the computer Arroxy runs on.",
  );
  const typed = dialog.getByRole("textbox", { name: "File path" });
  await expect(typed).toBeFocused();
  const missing = path.join(path.dirname(scenario.data), "nowhere", "yt-dlp");
  await typed.fill(missing);
  await typed.press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText(
    `${missing} isn't a file Arroxy can run: nothing is there`,
  );
  await expect(row.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await row.getByRole("button", { name: /^Install yt-dlp with / }).click();
  await expect(p.getByText(/^Copied\. Run it in a terminal/)).toBeVisible();
  expect(await p.evaluate(() => navigator.clipboard.readText())).toMatch(/ install .*yt-dlp/);
});

test("a tool's update shows which version it downloads and how much of it it has, until the row says the new version is ready", async () => {
  const { page: p, a11y, scenario } = await journey(browser, "tool-updating");
  const row = (await tools(p))("gallery-dl");
  const bar = row.getByRole("progressbar", { name: "Downloading gallery-dl 2" });
  // The scenario stalls the download halfway.
  await expect(bar).toHaveAttribute("aria-valuenow", "50");
  await expect(row).toContainText(/\d+ kB of \d+ kB/);
  await expect(row).toContainText("Downloading version 2");
  await expect(row).toContainText("Updating");
  await expect(row).toContainText("Version 1");
  await expect(row).not.toContainText("Newest");
  await a11y("a tool updating, with its progress");
  await scenario.pull("unstall", "/tools/gallery-dl-2.tar.br");
  await expect(row).toContainText("Version 2");
  await expect(row).toContainText("Ready");
  await expect(bar).toHaveCount(0);
  await expect(row).not.toContainText("Downloading");
});

test.each([
  ["tool-update-held", "Updates when downloads resume", "Version 2"],
  ["tool-setup-held", "Set up when downloads resume", "Version 1"],
])(
  "%s: a tool's download held while downloads are paused says so and offers Resume downloads, which resumes the queue and lets it finish",
  async (scenario, held, after) => {
    const { page: p, a11y } = await journey(browser, scenario);
    const row = (await tools(p))("gallery-dl");
    await expect(row).toContainText(held);
    await expect(row).toContainText("Downloads are paused.");
    await a11y(`a tool held: ${held}`);
    await row.getByRole("button", { name: "Resume downloads" }).click();
    await expect(row).toContainText(after);
    await expect(row).toContainText("Ready");
    await expect(row.getByRole("button", { name: "Resume downloads" })).toHaveCount(0);
    // The queue resumed, not only the tool.
    await p.getByRole("button", { name: "Downloads" }).first().click();
    await expect(p.getByRole("button", { name: "Pause downloads" })).toBeVisible();
  },
);

test("where no package manager can install a tool, its row says so and offers no Install", async () => {
  const { page: p, a11y } = await journey(browser, "no-package-manager");
  const row = (await tools(p))("yt-dlp");
  await expect(row).toContainText(
    "No package manager Arroxy can use to install it is on the computer Arroxy runs on",
  );
  await expect(row.getByRole("button", { name: /^Install / })).toHaveCount(0);
  await a11y("a tool with nothing to install it with");
});

test("in a window that shows Settings one level at a time, a double-click on a section opens its page and presses nothing there", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Settings", exact: true }).click();
  await p.setViewportSize({ width: 480, height: 700 });
  const back = p.getByRole("button", { name: "Back to Settings" });
  await expect(back).toHaveCount(0);
  const appearance = p.getByRole("option", { name: "Appearance" });
  await appearance.click();
  const { x } = await middleOf(back);
  await back.click();
  // The page covers the list, its Back over the section's own start.
  const at = { x, y: (await middleOf(appearance)).y };
  await doubleClickAt(p, at, async () => {
    await back.waitFor();
    const b = (await back.boundingBox())!;
    expect(at.y > b.y && at.y < b.y + b.height).toBe(true);
  });
  await p.keyboard.press("Shift");
  await expect(back).toBeVisible();
});

test("in less room, Settings lists its sections alone; a section opens as a page with Back, and a find shows what it found as one while the find keeps the typing, Escape in the find closes it and keeps focus there, and Back clears the find", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Settings" }).first().click();
  const list = p.getByRole("listbox", { name: "Settings sections" });
  await list.waitFor();
  await p.setViewportSize({ width: 480, height: 700 });
  const back = p.getByRole("button", { name: "Back to Settings" });
  const limit = p.getByRole("textbox", { name: "Speed limit" });
  const row = list.getByRole("option", { name: "Downloads" });
  await expect(list).toBeVisible();
  await expect(p.getByRole("combobox", { name: "Language" })).toBeHidden();
  await expect(back).toHaveCount(0);
  await row.click();
  await expectFocus(p, p.getByRole("region", { name: "Downloads" }), "the section's page");
  await expect(limit).toBeVisible();
  await expect(list).toBeHidden();
  await a11y("a Settings section as a page over the list");
  await back.click();
  await expectFocus(p, row, "the section's row");
  await expect(limit).toBeHidden();
  const find = p.getByRole("searchbox", { name: "Find a setting by its name or hint" });
  const found = p.getByRole("region", { name: "Found settings" });
  // Typed key by key: the page opens on the first letter, and the rest still goes to the find.
  await find.pressSequentially("speed");
  await expect(found.getByRole("textbox", { name: "Speed limit" })).toBeVisible();
  await expect(find).toHaveValue("speed");
  await expect(find).toBeFocused();
  // Emptied, the find closes the page and keeps focus.
  await find.press("Escape");
  await expect(list).toBeVisible();
  await expect(find).toBeFocused();
  await find.pressSequentially("speed");
  await expect(found).toBeVisible();
  await back.click();
  await expect(find).toHaveValue("");
  await expect(list).toBeVisible();
  await expect(limit).toBeHidden();
});

test("your defaults' What to download menu starts with where its value comes from, Automatic with Everything at the row's end, then a line before the kinds, each saying what it makes", async () => {
  const { page: p } = await journey(browser, "fresh", { width: 1280, height: 900 });
  await downloads(p);
  const kind = p.locator("[data-defaults]").getByRole("combobox", { name: "What to download" });
  await expect(kind).toHaveText(/^Automatic: Everything/);
  await kind.click();
  // The open select's own list, not Settings' list of sections.
  const menu = p.locator("[data-slot=select-content] [role=listbox]");
  const first = menu.getByRole("option").first();
  await expect(first).toHaveAccessibleName("Automatic: Everything");
  const word = first.getByText("Automatic", { exact: true });
  const value = first.getByText("Everything", { exact: true });
  const [row, w, v] = await Promise.all([first, word, value].map((l) => l.boundingBox()));
  // The source at the row's start, what it gives at its end, clear of each other.
  expect(w!.x - row!.x).toBeLessThan(16);
  expect(v!.x).toBeGreaterThan(w!.x + w!.width + 16);
  expect(row!.x + row!.width - (v!.x + v!.width)).toBeLessThan(40);
  // A listbox holds no separator role, so Base UI draws the line as presentation.
  await expect(first.locator("xpath=following-sibling::*[1]")).toHaveAttribute(
    "data-slot",
    "select-separator",
  );
  // Its name is the kind's, and what it makes is its description, as a screen reader says them.
  const video = menu.getByRole("option", { name: "Video", exact: true });
  await expect(video).toContainText("Picture and sound");
  await expect(video).toHaveAccessibleDescription("Picture and sound");
  await expect(menu.getByRole("option", { name: "Ask every time" })).toHaveAccessibleDescription(
    "Pick when you add a link",
  );
});

test("a select's menu is as wide as its longest item, at least its trigger, so the check beside the picked one never covers its words: Everything, with what it makes", async () => {
  const { page: p } = await journey(browser, "fresh", { width: 1280, height: 900 });
  await downloads(p);
  const kind = p.locator("[data-defaults]").getByRole("combobox", { name: "What to download" });
  const longest = "Video, sound, images or a file, as the link has them";
  const item = p.getByRole("option").filter({ hasText: longest });
  await kind.click();
  await item.click();
  await kind.click();
  await expect(item).toHaveAttribute("aria-selected", "true");
  const [words, check, trigger, menu] = await Promise.all(
    [
      item.getByText(longest, { exact: true }),
      item.locator("svg.lucide-check"),
      kind,
      p.locator("[data-slot=select-content]"),
    ].map((l) => l.boundingBox()),
  );
  expect(words!.x + words!.width).toBeLessThanOrEqual(check!.x);
  expect(menu!.width).toBeGreaterThanOrEqual(trigger!.width - 1);
});

test("Settings' Downloads picks this device's profile and shows your defaults under it, in place, with the folder once and a note while the profile in use has a folder of its own", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  await downloads(p);
  await expect(p.getByRole("button", { name: /^Profile: 1080p video/ })).toBeVisible();
  await expect(p.getByRole("heading", { name: "Your defaults" })).toBeVisible();
  // One folder field, the first of the everyday choices, which come in the order the page promises.
  await expect(p.locator('[data-found="Folder"]')).toHaveCount(1);
  const rows = p.locator("[data-defaults] [data-found]");
  expect(
    await rows.evaluateAll((r) => r.slice(0, 4).map((e) => e.getAttribute("data-found"))),
  ).toEqual(["Folder", "What to download", "Highest quality", "Subtitle languages"]);
  // The defaults' layers end at your defaults: no profile or download layer above them.
  const defaults = p.locator("[data-defaults]");
  await expect(defaults.getByText("Your defaults (editing)")).toBeVisible();
  await expect(defaults.getByText(/This download|Your changes to it/)).toHaveCount(0);
  await a11y("Settings' Downloads, showing your defaults");
  // A profile with a folder of its own says so, once it is the one in use.
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: /^Audio only/ }).click();
  await expect(p.getByRole("button", { name: /^Profile: Audio only/ })).toBeVisible();
  const setAudioFolder = (folder: string) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const found = (yield* c.call("find", {
            of: { _tag: "profile", where: {} },
          } as never)) as {
            readonly records: ReadonlyArray<{ readonly ref: unknown; readonly builtIn?: string }>;
          };
          const ref = found.records.find((r) => r.builtIn === "audio")!.ref;
          yield* c.call("edit", { batch: [{ ref, patch: { choices: { folder } } }] } as never);
        }),
      ),
    );
  // An absolute folder on every OS: the core refuses a POSIX path on Windows.
  await setAudioFolder(path.join(path.dirname(scenario.data), "arroxy-audio"));
  const note = p.getByText(/Audio only saves to its own folder: .*arroxy-audio/);
  await expect(note).toBeVisible();
  // A usual folder reads in the window's words, never as the stored place code,
  // with the folder the core has for it, then the folders under it as stored.
  await setAudioFolder("videos/Channels");
  await expect(
    p.getByText(/saves to its own folder: Videos folder \(.+\) \/ Channels$/),
  ).toBeVisible();
  // Back on the defaults, whose folder is the one above, the note goes.
  await p.getByRole("button", { name: /^Profile: Audio only/ }).click();
  await p.getByRole("button", { name: /^1080p video/ }).click();
  await expect(note).toHaveCount(0);
});

test("a profile that sets a library type and no folder says where its downloads go, as its type's folder, in the picker's button and not in Settings' note", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "profile", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly builtIn?: string }>;
        };
        const ref = found.records.find((r) => r.builtIn === "audio")!.ref;
        yield* c.call("edit", {
          batch: [{ ref, patch: { choices: { libraryType: "music" } } }],
        } as never);
      }),
    ),
  );
  await downloads(p);
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: /^Audio only/ }).click();
  // The type's own place in the library, which the core's plan names: the
  // picker's button says it as the paste bar's does. The profile sets no
  // folder, so Settings shows no line about one.
  const picker = p.getByRole("button", { name: /^Profile: Audio only, saves to / });
  await expect(picker).toBeVisible();
  await expect(p.getByText(/^Audio only saves to/)).toHaveCount(0);
});

test("Settings' Downloads notes a row of your defaults that this device's profile sets too, with the value it reads", async () => {
  const { page: p } = await journey(browser, "fresh");
  await downloads(p);
  const quality = p.locator('[data-defaults] [data-found="Highest quality"]');
  await expect(quality).not.toContainText("sets its own");
  await quality.getByRole("combobox", { name: "Highest quality" }).click();
  await p.getByRole("option", { name: "720p" }).click();
  await expect(quality).toContainText("1080p video sets its own: 1080p");
  // A row the profile leaves alone carries no such note.
  await expect(p.locator('[data-defaults] [data-found="Subtitle languages"]')).not.toContainText(
    "sets its own",
  );
});

test("Settings' picker offers no second way to edit your defaults, and edits a profile in the side pane beside Settings that Done leaves in place", async () => {
  const { page: p } = await journey(browser, "fresh");
  await downloads(p);
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  // Your defaults are on the page already.
  await expect(p.getByRole("button", { name: "Edit your defaults" })).toHaveCount(0);
  await p.getByRole("button", { name: /^Audio only/ }).click();
  await p.getByRole("button", { name: /^Profile: Audio only/ }).click();
  await p.getByRole("button", { name: "Edit Audio only" }).click();
  const pane = editPane(p);
  await expect(pane.getByRole("heading", { level: 2, name: "Audio only" })).toBeVisible();
  await pane.getByRole("button", { name: "Done" }).click();
  await expect(pane).toHaveCount(0);
  await expect(p.getByRole("heading", { name: "Your defaults" })).toBeVisible();
});

test("Settings' Downloads folds the rest of your defaults by group, each its title alone, never a list of its choices, saying how many it has changed only once it has, opens a group that sets one, and Find opens every group it searches, and by Enter the one it goes to, that once", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  await downloads(p);
  const fold = (title: string) =>
    p.locator("[data-defaults] [data-slot=collapsible-trigger]", { hasText: title });
  const subtitles = fold("Subtitles");
  // Closed: its title alone, none of its rows, and no count while it holds no change.
  await expect(subtitles).toHaveAttribute("aria-expanded", "false");
  await expect(subtitles).toHaveText("Subtitles");
  await expect(subtitles).not.toContainText("changed");
  await expect(subtitles).not.toContainText("None set");
  await expect(p.getByRole("group", { name: "Subtitles as separate files" })).toHaveCount(0);
  await a11y("Settings' Downloads, the rest of your defaults folded");
  await subtitles.click();
  await expect(subtitles).toHaveAttribute("aria-expanded", "true");
  await p
    .getByRole("group", { name: "Subtitles as separate files" })
    .getByRole("button", { name: "On" })
    .click();
  await expect(subtitles).toContainText("· 1 changed");
  // A default set stays visible: its group is open in a window where nobody opened it.
  await p.evaluate(() => localStorage.removeItem("arroxy.choices.sections"));
  await p.reload();
  await downloads(p);
  await expect(fold("Subtitles")).toHaveAttribute("aria-expanded", "true");
  await expect(fold("Subtitles")).toContainText("· 1 changed");
  await expect(fold("Picture")).toHaveAttribute("aria-expanded", "false");
  // Find reaches a row in a closed group.
  await p.getByRole("searchbox", { name: "Find a setting by its name or hint" }).fill("Frame rate");
  await expect(fold("Picture")).toHaveAttribute("aria-expanded", "true");
  const rate = p.getByRole("combobox", { name: "Highest frame rate" });
  await expect(rate).toBeVisible();
  // Enter goes to the row it found, in a group that is closed without the search.
  await p.keyboard.press("Enter");
  await expect(fold("Subtitles")).toBeVisible();
  await expectFocus(p, rate, "Highest frame rate, after Enter");
  await p.getByRole("button", { name: "Profiles" }).first().click();
  await downloads(p);
  await expect(fold("Picture")).toHaveAttribute("aria-expanded", "false");
});

test("Enter in Settings' search goes to what it found and brings it into view, however late the core says what your defaults read: a choice in a closed group, and a setting below them", async () => {
  const { page: p } = await journey(browser, "fresh");
  const core = await routeCore(p);
  await downloads(p);
  const find = p.getByRole("searchbox", { name: "Find a setting by its name or hint" });
  for (const [role, name] of [
    ["combobox", "Highest frame rate"],
    ["textbox", "Speed limit"],
  ] as const) {
    const control = p.getByRole(role, { name });
    await find.fill(name);
    await expect(control).toBeVisible();
    const held = core.hold();
    await p.keyboard.press("Enter");
    await expect(p.getByRole("region", { name: /^Loading/ })).toHaveCount(2);
    // More frames than a window needs to draw what it has.
    await p.evaluate(async () => {
      for (let i = 0; i < 20; i++) await new Promise(requestAnimationFrame);
    });
    held.release();
    await expectFocus(p, control, `${name}, after Enter`);
    await expect(control).toBeInViewport();
  }
});

test("on Settings' Downloads, a profile editor's From your defaults link closes the pane onto the page's own editor of your defaults, at that choice, its group closed or not, never a second editor", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [
            {
              ref: { _tag: "defaults" },
              patch: { choices: { "quality.height": 720, libraryType: "music" } },
            },
            { ref: { _tag: "profile" }, patch: { new: true, name: "Mine", choices: {} } },
          ],
        } as never);
      }),
    ),
  );
  await downloads(p);
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: /^Mine/ }).click();
  await p.getByRole("button", { name: /^Profile: Mine/ }).click();
  await p.getByRole("button", { name: "Edit Mine" }).click();
  const mine = editPane(p);
  await expect(mine.getByRole("heading", { level: 2, name: "Mine" })).toBeVisible();
  await mine
    .locator('[data-found="Highest quality"]')
    .getByRole("button", { name: "Edit your defaults" })
    .click();
  await expect(editPane(p)).toHaveCount(0);
  await expectFocus(
    p,
    p.locator('[data-defaults] [data-found="Highest quality"]').getByRole("combobox"),
    "Highest quality in the page's own defaults",
  );
  // Closed, a search opens Library in both editors; then it is closed again on the page alone.
  const library = p.locator("[data-defaults] [data-slot=collapsible-trigger]", {
    hasText: /^Library/,
  });
  await library.click();
  await expect(library).toHaveAttribute("aria-expanded", "false");
  await p.getByRole("button", { name: /^Profile: Mine/ }).click();
  await p.getByRole("button", { name: "Edit Mine" }).click();
  await mine.locator("[data-slot=collapsible-trigger]", { hasText: /^Library/ }).waitFor();
  await p
    .getByRole("searchbox", { name: "Find a setting by its name or hint" })
    .fill("Library type");
  await p.keyboard.press("Enter");
  const type = p.locator('[data-defaults] [data-found="Library type"]').getByRole("combobox");
  await expectFocus(p, type, "Library type, after Enter");
  await library.click();
  await expect(type).toHaveCount(0);
  await mine
    .locator('[data-found="Library type"]')
    .getByRole("button", { name: "Edit your defaults" })
    .click();
  await expect(editPane(p)).toHaveCount(0);
  await expectFocus(p, type, "Library type in the page's own defaults");
});

test("Network's Torrents group lists no setting of a feature this core doesn't build, such as the incoming port", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Network" })
    .click();
  await expect(p.getByText("Connection", { exact: true }).first()).toBeVisible();
  await expect(p.getByText("Incoming port")).toHaveCount(0);
  await expect(p.getByText("Coming in a later version.")).toHaveCount(0);
});

// Like this computer, which Arroxy ships, follows the proxy the computer's
// own settings name; a test core, under a home of its own, follows none.
test("Network's Connect offers Like this computer beside Directly and a proxy, and says how this computer goes out", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Network" })
    .click();
  const like = p.getByRole("button", { name: "Like this computer" });
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await expect(
    p.getByText("This computer uses no proxy, so Arroxy connects directly."),
  ).toBeVisible();
  const direct = p.getByRole("button", { name: "Directly" });
  await direct.click();
  await expect(direct).toHaveAttribute("aria-pressed", "true");
  await expect(p.getByText("This computer uses no proxy")).toHaveCount(0);
});

// A site's own key is a secret the row never reads back, so what the user
// typed stays in its field until the core has saved it: a save the core
// refuses loses nothing and says why under the row.
test("a site's own key stays in its field until the core saves it, and a refused save says why", async () => {
  const { page: p } = await journey(browser, "fresh");
  const core = await routeCore(p);
  await updatesAndTools(p);
  const field = p.getByLabel("Your key");
  await field.fill("S3CRET-KEY");
  // Hand-written on the refusal the contract's strict decode gives a value
  // it doesn't accept.
  core.refuse((sent) => sent.startsWith('{"method":"edit"'), {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [
      {
        path: ["batch", 0, "patch", "value"],
        code: "invalid",
        message: "Not a value this core accepts",
      },
    ],
  });
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.getByText("Not a value this core accepts")).toBeVisible();
  await expect(field).toHaveValue("S3CRET-KEY");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.getByRole("button", { name: "Replace", exact: true })).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(p.getByText("Not a value this core accepts")).toHaveCount(0);
});

// The folders Arroxy looks in for moved files (ARCHITECTURE.md, Library):
// the user's own list, which Find it also adds to, perhaps while the window
// is picking one.
test("Settings' Library lists the folders Arroxy looks in for moved files: Add folder adds a typed one beside one Find it added while the dialog was open, and Remove takes one away, focus going to Add folder, the core's setting holding what the list shows", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  // Full paths as this computer writes them, which the core keeps as given.
  const films = path.resolve("/srv/media/Films");
  const music = path.resolve("/srv/media/Music");
  const lookIn = Effect.fn(function* (set?: ReadonlyArray<string>) {
    const c = yield* connect(scenario.data, "cli");
    if (set)
      yield* c.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "library.look_in" }, patch: { value: set } }],
      } as never);
    const r = (yield* c.call("get", {
      ref: { _tag: "setting", key: "library.look_in" },
    } as never)) as { readonly spec: { readonly value?: ReadonlyArray<string> } };
    return r.spec.value ?? [];
  });
  const core = (set?: ReadonlyArray<string>) => Effect.runPromise(Effect.scoped(lookIn(set)));
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Library" })
    .click();
  await expect(p.getByText("No folders yet.")).toBeVisible();
  await p.getByRole("button", { name: "Add folder…" }).click();
  const dialog = p.getByRole("dialog", { name: "Add a folder to look in" });
  await dialog.getByRole("textbox", { name: "Folder path" }).fill(music);
  // Find it adds a folder while the dialog is open.
  await core([films]);
  await expect(p.getByText(films, { exact: true })).toBeAttached();
  await dialog.getByRole("button", { name: "Add a folder to look in" }).click();
  await expect(dialog).toBeHidden();
  const list = p.getByRole("list", { name: "Folders Arroxy looks in for moved files" });
  await expect(list.getByRole("listitem")).toHaveText([`${films}Remove`, `${music}Remove`]);
  expect(await core()).toEqual([films, music]);
  await list.getByRole("button", { name: `Remove ${films}` }).click();
  await expect(list.getByRole("listitem")).toHaveText([`${music}Remove`]);
  await expect(p.getByRole("button", { name: "Add folder…" })).toBeFocused();
  expect(await core()).toEqual([music]);
});

// First start on a real core: the wizard covers the window while the device's
// `welcome` notice stands, walks the steps the core lists, writes each choice
// when it changes, and ends with Start downloading, after which the queue shows
// and the wizard never returns.  A core where nothing reports (a dev core) lists
// three steps; after old Arroxy, in Germany, the import comes first and the
// usage reports question is a step.
// Shows: firstStart, settings, upgrade.
import { connect } from "@arroxy/client/node/connect";
import { themeColours } from "@arroxy/client/themes";
import { Effect } from "effect";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore, shippedShortcut } from "./journey.ts";
import { openRow } from "./oldArroxy.ts";
import { answer, hotkeyPaused } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("a first start on a system in a language Arroxy has no words for says why the window is English under Language, in place of its usual hint, until a language with words is picked", async () => {
  const { page: p } = await journey(browser, "first-start", { locale: "hu-HU" });
  await expect(p.getByRole("heading", { name: "Welcome to Arroxy" })).toBeVisible();
  await expect(
    p.getByText(
      /^Arroxy has no \u2068?Hungarian\u2069? words yet, so it shows \u2068?English\u2069?\.$/,
    ),
  ).toBeVisible();
  const usual = p.getByText("Arroxy's own words. Sites keep theirs.");
  await expect(usual).toHaveCount(0);
  await p.getByRole("combobox", { name: "Language" }).click();
  await p.getByRole("option", { name: "English", exact: true }).click();
  await expect(usual).toBeVisible();
  await expect(p.getByText(/^Arroxy has no /)).toHaveCount(0);
});

// Said once: the line stays on first start's steps until its Dismiss or an
// ask, and never comes back.
test("a first start on a system in a language Arroxy has no words for offers once to ask for it, in a line whose Dismiss ends it for good", async () => {
  const { page: p } = await journey(browser, "first-start-hungarian");
  await expect(p.getByRole("heading", { name: "Welcome to Arroxy" })).toBeVisible();
  const line = p.getByText(/^Want Arroxy in \u2068?Hungarian\u2069?\?$/);
  await expect(line).toBeVisible();
  await expect(p.getByRole("button", { name: "Ask for Hungarian" })).toBeVisible();
  // It stays across the steps.
  await p.getByRole("button", { name: "Next" }).click();
  await expect(line).toBeVisible();
  await p.getByRole("button", { name: "Dismiss" }).click();
  await expect(line).toHaveCount(0);
  await p.reload();
  await expect(p.getByRole("heading", { name: "Welcome to Arroxy" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Next" })).toBeVisible();
  await expect(line).toHaveCount(0);
});

test("a new user's first start walks language and look, downloads and while you work, writes each choice, and ends in the queue for good", async () => {
  const { page: p, a11y } = await journey(browser, "first-start");
  await expect(p.getByRole("heading", { name: "Welcome to Arroxy" })).toBeVisible();
  await expect(p.getByText("1 of 3")).toBeVisible();
  await a11y("first start's language and look");
  // Each step opens with focus inside it, on its first control.
  await expect(p.getByRole("combobox", { name: "Language" })).toBeFocused();
  // Nothing before the first step to go back to, and nothing to wait for.
  await expect(p.getByRole("button", { name: "Back" })).toHaveCount(0);
  await p.getByRole("button", { name: "Dark" }).click();
  await expect(p.locator("html")).toHaveClass(/dark/);
  await p.getByRole("radio", { name: "Ocean" }).click();
  await expect(p.locator("body")).toHaveCSS(
    "background-color",
    themeColours("ocean", "dark")["background"]!,
  );
  await a11y("first start's look in another theme");
  await p.getByRole("button", { name: "Next" }).click();

  await expect(p.getByRole("heading", { name: "Your downloads" })).toBeVisible();
  await expect(p.getByText("2 of 3")).toBeVisible();
  await expect(p.getByRole("radio", { name: /Sorted by kind/ })).toBeChecked();
  await expect(
    p.getByText(
      "Most into Downloads; music into Music, pictures into Pictures, and channels, shows and films into Videos",
    ),
  ).toBeVisible();
  await expect(p.getByRole("radio", { name: /1080p video/ })).toBeChecked();
  await a11y("first start's downloads");
  await p.getByRole("radio", { name: /All in one folder/ }).click();
  await expect(p.getByRole("radio", { name: /All in one folder/ })).toBeChecked();
  await p.getByRole("radio", { name: /720p video/ }).click();
  await p.getByRole("button", { name: "Next" }).click();

  await expect(p.getByRole("heading", { name: "While you work" })).toBeVisible();
  await expect(p.getByText("3 of 3")).toBeVisible();
  await expect(p.getByRole("switch", { name: "Open Arroxy when you log in" })).toBeVisible();
  await expect(p.getByRole("switch", { name: "Fill in links I copy" })).toBeChecked();
  await a11y("first start's while you work");
  await p.getByRole("button", { name: "Next" }).click();

  await expect(p.getByRole("heading", { name: "You're set" })).toBeVisible();
  // Done has nothing to press but its demonstration, which a person can't reach: its title takes focus.
  await expect(p.getByRole("heading", { name: "You're set" })).toBeFocused();
  await expect(p.getByText("Everything you chose is in Settings.")).toBeVisible();
  await a11y("first start's You're set");
  await p.getByRole("button", { name: /^Start downloading/ }).click();
  await expect(p.getByTestId("first-start")).toHaveCount(0);
  await expect(p.getByPlaceholder(/Paste links to download/)).toBeVisible();
  // The core holds that it ended: a new window of the same device starts in the queue.
  await p.reload();
  await expect(p.getByPlaceholder(/Paste links to download/)).toBeVisible();
  await expect(p.getByTestId("first-start")).toHaveCount(0);

  // What the wizard wrote is what Settings shows.
  await p.getByRole("button", { name: "Settings" }).click();
  await expect(p.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();
  await expect(p.getByRole("radio", { name: "Ocean when light" })).toBeChecked();
  await expect(p.getByRole("radio", { name: "Ocean when dark" })).toBeChecked();
});

test("Skip the rest goes to You're set, keeping the choices made, and Back walks back one step", async () => {
  const { page: p } = await journey(browser, "first-start");
  await p.getByRole("button", { name: "Next" }).click();
  await p.getByRole("button", { name: "Back" }).click();
  await expect(p.getByRole("heading", { name: "Welcome to Arroxy" })).toBeVisible();
  await p.getByRole("button", { name: "Skip the rest" }).click();
  await expect(p.getByRole("heading", { name: "You're set" })).toBeVisible();
  await p.getByRole("button", { name: /^Start downloading/ }).click();
  await expect(p.getByTestId("first-start")).toHaveCount(0);
});

test("after an earlier Arroxy, the import comes first with every box ticked, saying the earlier one's settings stay, and no way past it; Start fresh then walks the whole list, usage reports included", async () => {
  const { page: p, a11y } = await journey(browser, "first-start-upgrade");
  await expect(p.getByRole("heading", { name: "Welcome to the new Arroxy" })).toBeVisible();
  await openRow(p, "6 profiles");
  await expect(p.getByRole("checkbox", { name: "Lectures" })).toBeChecked();
  await a11y("first start's import");
  await expect(p.getByText("Your earlier Arroxy's settings stay as you left them.")).toBeVisible();
  await expect(p.getByRole("button", { name: "Skip the rest" })).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Back" })).toHaveCount(0);
  await expect(p.getByText(/^\d+ of \d+$/)).toHaveCount(0);
  await p.getByRole("button", { name: "Start fresh" }).click();
  await expect(p.getByRole("heading", { name: "Welcome to Arroxy" })).toBeVisible();
  await expect(p.getByText("2 of 5")).toBeVisible();
  // The way back never reaches the answered import.
  await expect(p.getByRole("button", { name: "Back" })).toHaveCount(0);
  await p.getByRole("button", { name: "Skip the rest" }).click();
  await expect(p.getByText("The usage reports question waits in Downloads.")).toBeVisible();
});

test("Bring over leaves what is new, then the usage reports question, whose answer never takes its step away", async () => {
  const { page: p, a11y } = await journey(browser, "first-start-upgrade");
  await p.getByRole("button", { name: "Bring over" }).click();
  await expect(p.getByRole("heading", { name: "New in this Arroxy" })).toBeVisible();
  await expect(p.getByText("2 of 3")).toBeVisible();
  await a11y("first start's news");
  await p.getByRole("button", { name: "Next" }).click();
  await expect(p.getByRole("heading", { name: "Usage reports" })).toBeVisible();
  await p.getByRole("radio", { name: "Don't allow" }).click();
  await expect(p.getByRole("radio", { name: "Don't allow" })).toBeChecked();
  await expect(p.getByRole("heading", { name: "Usage reports" })).toBeVisible();
  await a11y("first start's usage reports");
  await p.getByRole("button", { name: "Next" }).click();
  await expect(p.getByRole("heading", { name: "You're set" })).toBeVisible();
  await expect(p.getByText(/^Your settings came over\./)).toBeVisible();
  await a11y("an upgrade's You're set");
  await p.getByRole("button", { name: "Details", exact: true }).click();
  // The folder reads under the home the core serves, as `~/…`.
  await expect(p.getByText(/^Downloads still go to ~[\\/]Movies[\\/]Arroxy$/)).toBeVisible();
  // The answer reached the core: its question no longer waits in Downloads.
  await expect(p.getByText("The usage reports question waits in Downloads.")).toHaveCount(0);
});

test("in the app, the shortcut offers Try it while the OS gives its keys, and Change without it once another app holds them, until it has new keys the shell hasn't said are held", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, {
    hotkey: { _tag: "registered", keys: { key: "D", modifiers: ["primary", "shift"] } },
  });
  await p.getByRole("button", { name: "Next" }).click();
  await p.getByRole("button", { name: "Next" }).click();
  await expect(p.getByRole("heading", { name: "While you work" })).toBeVisible();
  // The app's four rows: notifications, login, copied links and the shortcut.
  // Notifications: Allow… where the OS asks (macOS), the plain switch elsewhere.
  await expect(
    p.getByRole("button", { name: /^Allow/ }).or(p.getByRole("switch", { name: /^Tell me when/ })),
  ).toBeVisible();
  await expect(p.getByRole("switch", { name: "Open Arroxy when you log in" })).toBeVisible();
  await expect(p.getByRole("switch", { name: "Fill in links I copy" })).toBeVisible();
  await expect(p.getByRole("switch", { name: "Download shortcut" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Try it" })).toBeVisible();
  // Change comes where the keys need it: not while they work.
  await expect(p.getByRole("button", { name: "Change the download shortcut" })).toHaveCount(0);
  await answer(p, {
    hotkey: { _tag: "taken", keys: { key: "D", modifiers: ["primary", "shift"] } },
  });
  await expect(p.getByRole("button", { name: "Try it" })).toHaveCount(0);
  const change = p.getByRole("button", { name: "Change the download shortcut" });
  await change.click();
  await p.keyboard.press("ControlOrMeta+Shift+K");
  // The shell's word is about the old keys: the new ones aren't taken.
  await expect(p.getByText(/^Another app already uses/)).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Try it" })).toBeVisible();
  await answer(p, {
    hotkey: { _tag: "taken", keys: { key: "K", modifiers: ["primary", "shift"] } },
  });
  await expect(p.getByText(/^Another app already uses .*K, so it does nothing/)).toBeVisible();
});

test("in the app, a shortcut whose keys the shell can't read says they need a newer Arroxy and offers Change, not Try it", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  // A newer core's shortcut with a modifier this Arroxy doesn't know.
  const core = await routeCore(
    p,
    undefined,
    shippedShortcut({ key: "D", modifiers: ["hyper", "shift"] }, true),
  );
  await core.drop();
  await answer(p, { hotkey: { _tag: "unreadable" } });
  await p.getByRole("button", { name: "Next" }).click();
  await p.getByRole("button", { name: "Next" }).click();
  await expect(p.getByRole("heading", { name: "While you work" })).toBeVisible();
  await expect(
    p.getByText(
      "This shortcut's keys need a newer Arroxy, so it does nothing here. Update Arroxy, or change it to other keys.",
    ),
  ).toBeVisible();
  await expect(p.getByRole("button", { name: "Change the download shortcut" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Try it" })).toHaveCount(0);
});

test("Done's demonstration and its shortcut card share one column, stacked from edge to edge", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, {
    hotkey: { _tag: "registered", keys: { key: "D", modifiers: ["primary", "shift"] } },
  });
  await p.getByRole("button", { name: "Skip the rest" }).click();
  await expect(p.getByRole("heading", { name: "You're set" })).toBeVisible();
  const demo = await p.locator("[inert]").first().boundingBox();
  const card = await p
    .getByText(/^Or press .+ in any app$/)
    .locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]")
    .boundingBox();
  expect(Math.round(card!.x)).toBe(Math.round(demo!.x));
  expect(Math.round(card!.width)).toBe(Math.round(demo!.width));
});

test("Done's demonstration shows its download under Downloading with its video's title, then gone from Downloads, which says it's in Done", async () => {
  const { page: p } = await journey(browser, "first-start");
  await p.clock.install();
  await p.getByRole("button", { name: "Skip the rest" }).click();
  await expect(p.getByRole("heading", { name: "You're set" })).toBeVisible();
  const demo = p.locator("[inert]").first();
  // Reduced motion shows the end: the download finished and left for Done.
  await expect(demo.getByText("1 download finished. It's in Done.")).toBeVisible();
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await expect(demo.getByText("Paste a link above to download it.")).toBeVisible();
  await p.clock.runFor(7_000);
  await expect(demo.getByText("Downloading", { exact: true })).toBeVisible();
  await expect(demo.getByText("Red Light, Honeycomb · Lo-fi Session")).toHaveCount(2);
  await p.clock.runFor(2_000);
  await expect(demo.getByText("1 download finished. It's in Done.")).toBeVisible();
});

test("See what's new at the end of an upgrade's first start leaves for the queue with What's new open", async () => {
  const { page: p } = await journey(browser, "first-start-upgrade");
  await p.getByRole("button", { name: "Start fresh" }).click();
  await p.getByRole("button", { name: "Skip the rest" }).click();
  await p.getByRole("button", { name: "See what's new" }).click();
  await expect(p.getByTestId("first-start")).toHaveCount(0);
  await expect(p.getByRole("heading", { name: "What's new" })).toBeVisible();
});

test("where the law asks before usage reports, first start has a fourth step for them, with neither answer picked, and Next doesn't wait for one", async () => {
  const { page: p } = await journey(browser, "first-start-eea");
  await expect(p.getByText("1 of 4")).toBeVisible();
  for (const heading of ["Welcome to Arroxy", "Your downloads", "While you work"]) {
    await expect(p.getByRole("heading", { name: heading })).toBeVisible();
    await p.getByRole("button", { name: "Next" }).click();
  }
  await expect(p.getByRole("heading", { name: "Usage reports" })).toBeVisible();
  await expect(p.getByText("4 of 4")).toBeVisible();
  await expect(p.getByRole("radio", { name: "Allow usage reports" })).not.toBeChecked();
  await expect(p.getByRole("radio", { name: "Don't allow" })).not.toBeChecked();
  await p.getByRole("button", { name: "Next" }).click();
  await expect(p.getByRole("heading", { name: "You're set" })).toBeVisible();
  // Unanswered, the question stays in Downloads.
  await expect(p.getByText("The usage reports question waits in Downloads.")).toBeVisible();
});

// Bug: the first answer took the question's notice away, and a later one was
// shown picked but never sent.
test("first start's usage reports step takes an answer changed either way, a quick change back too, shows the one the core holds, and leaves that one shown when the core refuses another", async () => {
  const { page: p, scenario } = await journey(browser, "first-start-eea");
  const core = await routeCore(p);
  for (const heading of ["Welcome to Arroxy", "Your downloads", "While you work"]) {
    await expect(p.getByRole("heading", { name: heading })).toBeVisible();
    await p.getByRole("button", { name: "Next" }).click();
  }
  const allow = p.getByRole("radio", { name: "Allow usage reports" });
  const decline = p.getByRole("radio", { name: "Don't allow" });
  const held = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const r = (yield* c.call("get", {
            ref: { _tag: "setting", key: "usage_reports" },
          } as never)) as { readonly spec: { readonly value?: unknown } };
          return r.spec.value;
        }),
      ),
    );
  for (const [radio, value] of [
    [allow, true],
    [decline, false],
    [allow, true],
  ] as const) {
    await radio.click();
    await expect(radio).toBeChecked();
    await expect.poll(held).toBe(value);
  }
  // Changed back before the window has heard of the change.
  const records = core.holdRecord(
    (r) => (r as { ref?: { key?: unknown } }).ref?.key === "usage_reports",
  );
  await decline.click();
  await expect.poll(held).toBe(false);
  await expect(decline).toBeChecked();
  await allow.click();
  await expect.poll(held).toBe(true);
  records.release();
  await expect(allow).toBeChecked();
  // Hand-written around a refusal's shape (`invalid` with no problems).
  const refusal = core.refuse((sent) => sent.startsWith('{"method":"edit"'), {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [],
  });
  await decline.click();
  await refusal.refused;
  await expect(p.getByText("Couldn't save that choice. Try again.")).toBeVisible();
  await expect(allow).toBeChecked();
  await expect(decline).not.toBeChecked();
  expect(await held()).toBe(true);
});

test("where users are told about usage reports instead of asked, first start has the three steps, and Downloads keeps the notice that turns them off", async () => {
  const { page: p } = await journey(browser, "first-start-britain");
  await expect(p.getByText("1 of 3")).toBeVisible();
  await p.getByRole("button", { name: "Skip the rest" }).click();
  await expect(p.getByText("The usage reports question waits in Downloads.")).toHaveCount(0);
  await p.getByRole("button", { name: /^Start downloading/ }).click();
  await expect(p.getByText(/^Anonymous usage reports are on\./)).toBeVisible();
  await expect(p.getByRole("button", { name: "Turn usage reports off" })).toBeVisible();
});

const KEYS = { key: "D", modifiers: ["primary", "shift"] } as const;
const toBackground = async (p: Page) => {
  await p.getByRole("button", { name: "Next" }).click();
  await p.getByRole("button", { name: "Next" }).click();
  await expect(p.getByRole("heading", { name: "While you work" })).toBeVisible();
};

test("in the app, Try it listens and says when it caught the shortcut, with Next never waiting", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, { hotkey: { _tag: "registered", keys: KEYS } });
  await toBackground(p);
  await p.getByRole("button", { name: "Try it" }).click();
  await expect(p.getByText(/^Press .+ now\./)).toBeVisible();
  await expect(p.getByRole("button", { name: "Next" })).toBeEnabled();
  await answer(p, { caught: true });
  await expect(p.getByText(/^Arroxy caught .+\./)).toBeVisible();
  await p.getByRole("button", { name: "Try again" }).click();
  await expect(p.getByText(/^Press .+ now\./)).toBeVisible();
});

test("in the app, a try that hears nothing says another app may use the keys, and offers Try again and Change", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, { hotkey: { _tag: "registered", keys: KEYS } });
  await toBackground(p);
  await p.getByRole("button", { name: "Try it" }).click();
  await p.getByRole("button", { name: "Nothing happens" }).click();
  await expect(p.getByText(/^Arroxy didn't catch it\./)).toBeVisible();
  await expect(p.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Change the download shortcut" })).toBeVisible();
  await p.getByRole("button", { name: "Try again" }).click();
  await expect(p.getByText(/^Press .+ now\./)).toBeVisible();
  await p.getByRole("button", { name: "Not now" }).click();
  await expect(p.getByRole("button", { name: "Try it" })).toBeVisible();
});

test("behind a Wayland portal, Try it says the desktop is asking, and after I allowed it a refusal says to allow it in the desktop's settings or change the keys", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, {
    hotkey: { _tag: "unasked", keys: KEYS },
    tried: { _tag: "refused", keys: KEYS },
  });
  await toBackground(p);
  await p.getByRole("button", { name: "Try it" }).click();
  await expect(p.getByText(/^Your desktop asks whether Arroxy may have /)).toBeVisible();
  await p.getByRole("button", { name: "I allowed it" }).click();
  await expect(p.getByText(/^Your desktop didn't give Arroxy /)).toBeVisible();
  await expect(p.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Change the download shortcut" })).toBeVisible();
});

test("Open Arroxy when you log in says the download shortcut works from the start only while the shell holds its keys, and says only that Arroxy waits in the menu bar or notification area otherwise", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, { hotkey: { _tag: "registered", keys: KEYS } });
  await toBackground(p);
  const hint = p.getByText(/^Arroxy waits in the menu bar or notification area/);
  await expect(hint).toHaveText(
    "Arroxy waits in the menu bar or notification area, so the download shortcut works from the start.",
  );
  for (const hotkey of [
    { _tag: "unavailable", reason: "no_portal" },
    { _tag: "unavailable", reason: "xwayland" },
    { _tag: "taken", keys: KEYS },
    { _tag: "needs_modifier", keys: { key: "F9", modifiers: [] } },
  ] as const) {
    await answer(p, { hotkey });
    await expect(hint).toHaveText("Arroxy waits in the menu bar or notification area.");
    await answer(p, { hotkey: { _tag: "registered", keys: KEYS } });
    await expect(hint).toHaveText(
      "Arroxy waits in the menu bar or notification area, so the download shortcut works from the start.",
    );
  }
});

test("Open Arroxy when you log in leaves the download shortcut out where the shell can't say how it stands, and where the window has no shell to hold one", async () => {
  const hint = (p: Page) => p.getByText(/^Arroxy waits in the menu bar or notification area/);
  const noShortcut = "Arroxy waits in the menu bar or notification area.";
  const { page: refused } = await journey(browser, "first-start", { shell: true });
  await answer(refused, { hotkeyRead: "refused" });
  await toBackground(refused);
  await expect(hint(refused)).toHaveText(noShortcut);
  // A browser's window has the core's Start at login and no shortcut of its own.
  const { page: browserWindow } = await journey(browser, "first-start");
  await toBackground(browserWindow);
  await expect(hint(browserWindow)).toHaveText(noShortcut);
});

test("in the app, where the shell can't say how the shortcut stands, the shortcut row says so, with no Try it and no switch", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, { hotkeyRead: "refused" });
  await toBackground(p);
  await expect(
    p.getByText(
      "Arroxy can't tell whether a shortcut works on this computer. Copy a link and paste it in Arroxy, or use Download the copied link in the tray menu.",
    ),
  ).toBeVisible();
  await expect(p.getByRole("button", { name: "Try it" })).toHaveCount(0);
  await expect(p.getByRole("switch", { name: "Download shortcut" })).toHaveCount(0);
  // A state the shell tells afterwards brings the row back.
  await answer(p, { hotkey: { _tag: "registered", keys: KEYS } });
  await expect(p.getByRole("button", { name: "Try it" })).toBeVisible();
});

test("on KDE, where System Settings can let X11 apps listen for keystrokes, the shortcut row says where, in KDE's own words for it, beside the other ways to download", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, { hotkey: { _tag: "unavailable", reason: "xwayland_kde" } });
  await toBackground(p);
  await expect(
    p.getByText(
      /^A shortcut works here only while an X11 app has focus\. In System Settings, under Legacy X11 App Support, allow listening for keystrokes with Control, Alt, or Meta held, then restart Arroxy\. Until then, paste a copied link in Arroxy, or use Download the copied link in the tray menu\.$/,
    ),
  ).toBeVisible();
  await expect(p.getByRole("switch", { name: "Download shortcut" })).toHaveCount(0);
});

test("in the app, on Plasma 5.27 where X11 apps see keys only with a modifier held, a function key alone as the shortcut says how to fix it beside Change, with no Try it", async () => {
  const { page: p } = await journey(browser, "first-start", {
    shell: true,
    platform: "Linux x86_64",
  });
  await answer(p, { hotkey: { _tag: "taken", keys: KEYS } });
  await toBackground(p);
  await p.getByRole("button", { name: "Change the download shortcut" }).click();
  await p.keyboard.press("F9");
  await answer(p, { hotkey: { _tag: "needs_modifier", keys: { key: "F9", modifiers: [] } } });
  await expect(
    p.getByText(
      /^F9 works here only while an X11 app has focus\. Change it to a function key with Ctrl, Alt, or Shift held, or to a letter with Ctrl and Shift, or in System Settings, under Legacy X11 App Support, set “Allow legacy X11 apps to read keystrokes typed in all apps” to “Always”, which lets any X11 app read what you type, then restart Arroxy\.$/,
    ),
  ).toBeVisible();
  await expect(p.getByRole("button", { name: "Change the download shortcut" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Try it" })).toHaveCount(0);
});

test("where no shortcut for every app can be had, because the desktop has no portal or Arroxy runs on XWayland, the row says why and to paste in Arroxy or use the tray menu, with no switch and no Try it", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, { hotkey: { _tag: "unavailable", reason: "no_portal" } });
  await toBackground(p);
  await expect(
    p.getByText(
      /^This desktop doesn't let apps have a shortcut.*Download the copied link in Arroxy's tray menu\.$/,
    ),
  ).toBeVisible();
  await expect(p.getByRole("switch", { name: "Download shortcut" })).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Try it" })).toHaveCount(0);
  // Run as an X11 app on a Wayland desktop, the reason is its own.
  await answer(p, { hotkey: { _tag: "unavailable", reason: "xwayland" } });
  await expect(
    p.getByText(
      /^On this desktop, a shortcut works only while an X11 app has focus\..*Download the copied link in the tray menu\.$/,
    ),
  ).toBeVisible();
  await expect(p.getByRole("switch", { name: "Download shortcut" })).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Try it" })).toHaveCount(0);
});

test("in the app, a recording under way in the shortcut row ends when the shortcut stops needing Change, and lets the OS have the keys back", async () => {
  const { page: p } = await journey(browser, "first-start", { shell: true });
  await answer(p, { hotkey: { _tag: "taken", keys: KEYS } });
  await toBackground(p);
  await p.getByRole("button", { name: "Change the download shortcut" }).click();
  await expect(p.getByText(/^Press the new keys/)).toBeVisible();
  await hotkeyPaused(p, [true]);
  await answer(p, { hotkey: { _tag: "unavailable", reason: "xwayland" } });
  await hotkeyPaused(p, [true, false]);
  await answer(p, { hotkey: { _tag: "taken", keys: KEYS } });
  const change = p.getByRole("button", { name: "Change the download shortcut" });
  await expect(change).toHaveAttribute("aria-pressed", "false");
  await expect(p.getByText(/^Press the new keys/)).toHaveCount(0);
});

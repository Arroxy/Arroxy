// The first start after old Arroxy on a real core: What's new asks before
// anything comes over, its Choose opens the question in the side pane
// beside the queue, and the answer brings only what is ticked.
// Shows: settings, upgrade.
import * as fs from "node:fs";
import * as path from "node:path";
import type { Browser, Page } from "playwright";
import { oldFolder } from "@arroxy/dev/scenarios/upgrade";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore, setDeviceLanguage, usePlainProfile } from "./journey.ts";
import { bringEverythingOver, openAccount, openRow } from "./oldArroxy.ts";
import { answer } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("after an earlier Arroxy, What's new asks in place of Dismiss, its Choose opens the question beside the queue with every box ticked, and bringing only the network settings tells just that under the notice", async () => {
  const { page: p, a11y } = await journey(browser, "upgrade");
  // The scenario's old settings (dev/src/scenarios/upgrade.ts): a proxy and
  // a speed limit, a download folder, and profiles such as “Lectures”.
  const notice = p
    .getByText(/^Arroxy .+ is installed(\.|$)/)
    .locator("xpath=ancestor::*[.//button][1]");
  await expect(notice.getByRole("button", { name: "Start fresh" })).toBeVisible();
  // The core's own words, which `queue show` says too.
  await expect(
    notice.getByText(/ What you had in your earlier Arroxy hasn't come over/),
  ).toBeVisible();
  await expect(notice.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
  await notice.getByRole("button", { name: "Choose what comes over…" }).click();
  const pane = p.locator("[data-pane]");
  await expect(pane.getByRole("heading", { name: "Your earlier Arroxy" })).toBeVisible();
  const network = pane.getByRole("checkbox", { name: "Proxy and speed limit" });
  await expect(network).toBeChecked();
  // A row says what it is; what it would change is behind its arrow.
  await expect(pane.getByText(/^Speed limit: /)).toHaveCount(0);
  for (const row of [
    "6 profiles",
    "Download folder and preferences",
    "Proxy and speed limit",
    "Look, language and behavior",
  ])
    await openRow(pane, row);
  await pane.getByRole("button", { name: "What stays behind" }).click();
  // A built-in old Arroxy only hid or showed changes nothing of Arroxy's own,
  // as its row says; the one it changed says so.
  await expect(pane.getByText("Changes Arroxy's built-in “1080p video”")).toBeVisible();
  await expect(
    pane.getByText("Arroxy's built-in “240p video”, its choices and name as they are"),
  ).toBeVisible();
  await expect(pane.getByText("Shown, as it was")).toBeVisible();
  await expect(pane.getByRole("checkbox", { name: "Lectures" })).toBeChecked();
  // Settings bring the uploader's folder, while Lectures' downloads, as in
  // the earlier Arroxy, use its own file name, which its row says.
  await expect(pane.getByText("File name pattern: ‹uploader›/‹title› [‹site id›]")).toBeVisible();
  await expect(
    pane.getByText(
      "Its downloads use its own File name pattern: ‹place in the list› - ‹title› [‹site id›]",
    ),
  ).toBeVisible();
  await expect(pane.getByText(/^Speed limit: /)).toBeVisible();
  // The old pick, Hungarian, has no words in this window yet, which the language line says as Settings' box does.
  const language = pane.getByRole("listitem").filter({ hasText: /^Language: / });
  await expect(language).toContainText(
    /Arroxy has no \u2068?Hungarian\u2069? words yet, so it shows English\./,
  );
  await expect(
    pane.getByText(
      /^how many downloads at once and how gently \(these start at Arroxy's own values\), which sites read your browser's sign-ins, and a profile's subfolder.* Your downloaded files stay where they are\.$/,
    ),
  ).toBeVisible();
  await expect(
    pane.getByText("Your earlier Arroxy's settings stay as you left them."),
  ).toBeVisible();
  await a11y("The import's question");
  // One profile left out shows on the row that ticks them all.
  const profiles = pane.getByRole("checkbox", { name: "6 profiles" });
  await pane.getByRole("checkbox", { name: "Lectures" }).uncheck();
  await expect(profiles).toHaveAttribute("aria-checked", "mixed");
  for (const box of await pane.getByRole("checkbox").all()) await box.uncheck();
  await expect(profiles).not.toBeChecked();
  await network.check();
  await pane.getByRole("button", { name: "Bring over", exact: true }).click();
  await expect(pane).toHaveCount(0);
  await expect(p.getByText(/^Your settings came over\./)).toBeVisible();
  const account = await openAccount(p);
  await expect(
    account.getByText(/^Brought over from your earlier Arroxy: your settings$/),
  ).toBeVisible();
  await expect(p.getByRole("button", { name: "Dismiss" })).toBeVisible();
});

// The scenario's earlier Arroxy had its download shortcut off, with keys of
// its own, CommandOrControl+Shift+K (dev/src/scenarios/upgrade.ts); a core
// that found it on lists the keys alone, as one that answered without the
// switch's change.
test.each([
  ["MacIntel", "⇧⌘K"],
  ["Linux x86_64", "Ctrl+Shift+K"],
])(
  "the import's question gives the download shortcut one row: Off where the earlier Arroxy had it off, whatever its keys, and where it was on its keys as the window shows them (%s: %s)",
  async (platform, keys) => {
    for (const on of [false, true]) {
      const { page: p } = await journey(browser, "upgrade", { platform });
      if (on)
        await routeCore(p, undefined, (frame) =>
          frame.replace(/\{"on":"device","key":"hotkeyOn","value":false\},?/g, ""),
        );
      await p.getByRole("button", { name: "Choose what comes over…" }).click();
      await openRow(p, "Look, language and behavior");
      const rows = p
        .locator("[data-pane]")
        .getByRole("listitem")
        .filter({ hasText: /^Download shortcut: / });
      await expect(rows).toHaveText([
        on
          ? new RegExp(`^Download shortcut: \u2066?${keys.replaceAll("+", "\\+")}\u2069?$`)
          : "Download shortcut: Off",
      ]);
    }
  },
);

test("after an earlier Arroxy, See what's new lists the running version's notes in the side pane, each kind under its heading with a highlight's lead-in first", async () => {
  const { page: p, a11y } = await journey(browser, "upgrade");
  const notice = p
    .getByText(/^Arroxy .+ is installed(\.|$)/)
    .locator("xpath=ancestor::*[.//button][1]");
  await notice.getByRole("button", { name: /^See what's new/ }).click();
  const pane = p.locator("[data-pane]");
  await expect(pane.getByRole("heading", { name: "What's new" })).toBeVisible();
  await expect(pane.getByRole("heading", { name: /^Version / })).toBeVisible();
  await expect(pane.getByText("This is the new Arroxy.")).toBeVisible();
  await expect(pane.getByRole("heading", { name: "Highlights" })).toBeVisible();
  await expect(pane.getByRole("listitem").filter({ hasText: "Pick a profile." })).toHaveText(
    "Pick a profile. Each download keeps its own choices.",
  );
  await expect(pane.getByRole("heading", { name: "Fixes" })).toBeVisible();
  await expect(pane.getByText("A stalled download fails and says why.")).toBeVisible();
  await expect(pane.getByRole("link", { name: /^Open .+'s release page$/ })).toBeVisible();
  // The notes scroll by keyboard: their body is a region that takes focus.
  await expect(pane.getByRole("region", { name: "What's new" })).toHaveAttribute("tabindex", "0");
  await a11y("What's new's notes");
  await pane.getByRole("button", { name: "Close What's new" }).click();
  await expect(pane).toHaveCount(0);
});

test("the import's question as a page over a queue too long for the window leaves no scrollable region that no key reaches", async () => {
  const { page: p, a11y } = await journey(browser, "upgrade", { width: 800, height: 600 });
  const notice = p
    .getByText(/^Arroxy .+ is installed(\.|$)/)
    .locator("xpath=ancestor::*[.//button][1]");
  await notice.getByRole("button", { name: "Choose what comes over…" }).click();
  await expect(p.locator("[data-page]")).toBeVisible();
  await a11y("the import's question as a page");
});

test("the notes in the side pane are asked for again when What's new is dismissed beside them and for no other change of the window's state", async () => {
  const j = await journey(browser, "upgrade");
  const p = j.page;
  await bringEverythingOver(p);
  const core = await routeCore(p);
  await openAccount(p);
  await p.getByRole("button", { name: /^See what's new/ }).click();
  const pane = p.locator("[data-pane]");
  await expect(pane.getByRole("heading", { name: /^Version / })).toBeVisible();
  const asked = core.hold((payload) => payload.includes('"notes"'));
  // A change the notes don't depend on, then the dismissal: the core sends them to the
  // window in this order, and each asks the pane again only if the notes depend on it.
  await usePlainProfile(j.scenario.data);
  await p.getByRole("button", { name: "Dismiss" }).click();
  await expect(p.getByText(/^Your settings came over\./)).toHaveCount(0);
  await expect
    .poll(() => asked.asked, { message: "the pane asked again after the dismissal" })
    .toBeGreaterThan(0);
  expect(asked.asked).toBe(1);
  asked.release();
});

test("Help's What's new opens the notes in the side pane, not Settings' About", async () => {
  const { page: p } = await journey(browser, "upgrade", { shell: true });
  await answer(p, { menu: "notes" });
  const pane = p.locator("[data-pane]");
  await expect(pane.getByRole("heading", { name: "What's new" })).toBeVisible();
  await expect(pane.getByRole("heading", { name: /^Version / })).toBeVisible();
  await expect(p.getByRole("listbox", { name: "Settings sections" })).toHaveCount(0);
});

test("the notes pane asks the core for the notes in the language the window shows", async () => {
  const { page: p } = await journey(browser, "upgrade");
  const core = await routeCore(p);
  const asked = core.hold(
    (payload) => payload.includes('"_tag":"notes"') && payload.includes('"language":"en"'),
  );
  const notice = p
    .getByText(/^Arroxy .+ is installed(\.|$)/)
    .locator("xpath=ancestor::*[.//button][1]");
  await notice.getByRole("button", { name: /^See what's new/ }).click();
  await expect
    .poll(() => asked.asked, { message: "the pane asked in the window's language" })
    .toBeGreaterThan(0);
  asked.release();
  await expect(p.locator("[data-pane]").getByRole("heading", { name: /^Version / })).toBeVisible();
});

test("on a first start after an earlier Arroxy in a place where the law asks first, the import's question shows alone, and the usage reports' question follows its answer", async () => {
  const { page: p } = await journey(browser, "upgrade");
  const reports = p.getByText(/^Allow anonymous usage reports\?/);
  const import_ = p.getByText(/ What you had in your earlier Arroxy hasn't come over/);
  await expect(import_).toBeVisible();
  await expect(reports).toHaveCount(0);
  await bringEverythingOver(p);
  await expect(p.getByText(/^Your settings came over\./)).toBeVisible();
  await expect(reports).toBeVisible();
  await p.getByRole("button", { name: "Allow usage reports" }).click();
  await expect(reports).toHaveCount(0);
  await expect(p.getByText(/^Your settings came over\./)).toBeVisible();
});

test("after an earlier Arroxy, About offers going back, whose steps in the side pane name the earlier Arroxy's folder first and end with the folder this one kept", async () => {
  const { page: p, a11y } = await journey(browser, "upgrade");
  await bringEverythingOver(p);
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "About" })
    .click();
  await p.getByRole("button", { name: "Show the steps" }).click();
  const pane = p.locator("[data-pane]");
  await expect(pane.getByRole("heading", { name: "Go back to your earlier Arroxy" })).toBeVisible();
  const steps = pane.getByRole("listitem");
  await expect(steps.first()).toContainText(
    /^Your earlier Arroxy's settings, profiles, queue, history and sign-ins in .+arroxy are as they were/,
  );
  await expect(steps.last()).toContainText(/^Once your earlier Arroxy runs, you can delete /);
  await expect(pane.getByText(/^Quit this Arroxy from its icon/)).toBeVisible();
  await a11y("Going back to an earlier Arroxy");
});

const refusal = {
  // Hand-written on the refusal the contract's strict decode gives a value it doesn't accept.
  _tag: "invalid",
  message: "Some values aren't ones this core accepts",
  problems: [],
};

const openAbout = async (p: Page) => {
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "About" })
    .click();
};

test("About asks for the steps for going back when it opens and for no change of the window's records, and the pane asks for them when it opens", async () => {
  const j = await journey(browser, "upgrade");
  const p = j.page;
  await bringEverythingOver(p);
  const core = await routeCore(p);
  await openAbout(p);
  const open = p.getByRole("button", { name: "Show the steps" });
  await expect(open).toBeVisible();
  const asked = core.hold((payload) => payload.includes('"rollback"'));
  const events = core.holdEvents();
  await usePlainProfile(j.scenario.data);
  await expect
    .poll(() => events.asked, { message: "the core told the window of the change" })
    .toBeGreaterThan(0);
  events.release();
  // The window takes the change in before it takes a click.
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "About" })
    .click();
  expect(asked.asked).toBe(0);
  await open.click();
  await expect
    .poll(() => asked.asked, { message: "the pane asked for the steps when it opened" })
    .toBeGreaterThan(0);
  asked.release();
  await expect(p.locator("[data-pane]").getByRole("listitem").first()).toBeVisible();
  // With the pane open too.
  const then = core.hold((payload) => payload.includes('"rollback"'));
  const later = core.holdEvents();
  await usePlainProfile(j.scenario.data);
  await expect
    .poll(() => later.asked, { message: "the core told the window of another change" })
    .toBeGreaterThan(0);
  later.release();
  await p
    .locator("[data-pane]")
    .getByRole("heading", { name: "Go back to your earlier Arroxy" })
    .click();
  expect(then.asked).toBe(0);
  then.release();
});

test("when the core can't give the steps for going back, the pane says so, and Try again, which keeps the focus, asks for them once more", async () => {
  const j = await journey(browser, "upgrade");
  const p = j.page;
  await bringEverythingOver(p);
  const core = await routeCore(p);
  await openAbout(p);
  const open = p.getByRole("button", { name: "Show the steps" });
  await expect(open).toBeVisible();
  const refusing = core.refuse((payload) => payload.includes('"rollback"'), refusal, {
    always: true,
  });
  await open.click();
  const pane = p.locator("[data-pane]");
  await expect(pane.getByText("Arroxy couldn't read the steps.")).toBeVisible();
  const again = pane.getByRole("button", { name: "Try again" });
  await again.click();
  await expect(again).toBeFocused();
  refusing.lift();
  const asked = core.hold((payload) => payload.includes('"rollback"'));
  await again.click();
  await expect(pane.getByText("Reading the steps for this computer…")).toBeVisible();
  await expect(again).toHaveCount(0);
  asked.release();
  await expect(pane.getByRole("listitem").first()).toBeVisible();
});

test("when the core can't give the notes, the pane says so, and Try again, which keeps the focus, asks for them once more", async () => {
  const { page: p } = await journey(browser, "upgrade");
  const core = await routeCore(p);
  const refusing = core.refuse((payload) => payload.includes('"_tag":"notes"'), refusal, {
    always: true,
  });
  const notice = p
    .getByText(/^Arroxy .+ is installed(\.|$)/)
    .locator("xpath=ancestor::*[.//button][1]");
  await notice.getByRole("button", { name: /^See what's new/ }).click();
  const pane = p.locator("[data-pane]");
  await expect(pane.getByText("Arroxy couldn't read what's new.")).toBeVisible();
  const again = pane.getByRole("button", { name: "Try again" });
  await again.click();
  await expect(again).toBeFocused();
  refusing.lift();
  const asked = core.hold((payload) => payload.includes('"_tag":"notes"'));
  await again.click();
  await expect(pane.getByText("Reading what's new…")).toBeVisible();
  await expect(again).toHaveCount(0);
  asked.release();
  await expect(pane.getByRole("heading", { name: /^Version / })).toBeVisible();
});

test("the import's question keeps what is unticked through a change of the window's records and an answer that fails, and when the core can't give it, or read the earlier Arroxy's settings, Try again, which keeps the focus, asks once more", async () => {
  const j = await journey(browser, "upgrade");
  const p = j.page;
  const core = await routeCore(p);
  const notice = p
    .getByText(/^Arroxy .+ is installed(\.|$)/)
    .locator("xpath=ancestor::*[.//button][1]");
  const refusing = core.refuse((payload) => payload.includes('"_tag":"import"'), refusal, {
    always: true,
  });
  await notice.getByRole("button", { name: "Choose what comes over…" }).click();
  const pane = p.locator("[data-pane]");
  await expect(pane.getByText("Arroxy couldn't read the question.")).toBeVisible();
  const again = pane.getByRole("button", { name: "Try again" });
  await again.click();
  await expect(again).toBeFocused();
  refusing.lift();
  const settings = path.join(oldFolder(path.dirname(j.scenario.data)), "settings.json");
  const readable = fs.readFileSync(settings);
  fs.writeFileSync(settings, "{");
  await again.click();
  await expect(pane.getByText(/^Your earlier Arroxy's settings can't be read now: /)).toBeVisible();
  await expect(again).toBeFocused();
  fs.writeFileSync(settings, readable);
  await again.click();
  await openRow(pane, "6 profiles");
  const lectures = pane.getByRole("checkbox", { name: "Lectures" });
  await expect(lectures).toBeChecked();
  await lectures.uncheck();
  const asked = core.hold((payload) => payload.includes('"_tag":"import"'));
  const events = core.holdEvents();
  await usePlainProfile(j.scenario.data);
  await expect
    .poll(() => events.asked, { message: "the core told the window of the change" })
    .toBeGreaterThan(0);
  events.release();
  // The window takes the change in before it takes a click.
  await pane.getByRole("checkbox", { name: "Proxy and speed limit" }).uncheck();
  expect(asked.asked).toBe(0);
  asked.release();
  await expect(lectures).not.toBeChecked();
  const bring = pane.getByRole("button", { name: "Bring over", exact: true });
  fs.writeFileSync(settings, "{");
  await bring.click();
  await expect(
    p.getByText(/earlier Arroxy: the file is damaged\. Try again, or choose what else/),
  ).toBeVisible();
  await expect(lectures).not.toBeChecked();
  fs.writeFileSync(settings, readable);
  await bring.click();
  await expect(pane).toHaveCount(0);
});

// The import's line and its Ask read the core's verdict on old Arroxy's
// language, as Settings' do; the language it says the window falls back to is
// this window's, from its own system's languages.
test.each([
  { name: "following an English system", locale: "en-US", set: undefined, shows: "English" },
  { name: "set to English on a German system", locale: "de-DE", set: "en", shows: "German" },
])(
  "after an earlier Arroxy whose language has no words, the import's language line says so beside Ask for it, naming the language this window will fall back to: $name",
  async ({ locale, set, shows }) => {
    const { page: p, scenario } = await journey(browser, "upgrade", { locale });
    if (set !== undefined) {
      await setDeviceLanguage(scenario.data, set);
      await p.reload();
    }
    const notice = p
      .getByText(/^Arroxy .+ is installed(\.|$)/)
      .locator("xpath=ancestor::*[.//button][1]");
    await notice.getByRole("button", { name: "Choose what comes over…" }).click();
    await openRow(p, "Look, language and behavior");
    const language = p
      .locator("[data-pane]")
      .getByRole("listitem")
      .filter({ hasText: /^Language: / });
    await expect(language).toContainText(
      new RegExp(
        `Arroxy has no \u2068?Hungarian\u2069? words yet, so it shows \u2068?${shows}\u2069?\\.`,
      ),
    );
    await expect(language.getByRole("button", { name: "Ask for Hungarian" })).toBeVisible();
  },
);

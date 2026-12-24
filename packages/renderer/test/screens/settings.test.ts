// Settings on a real core, as a user fills it in: what a field takes, what
// it says when it can't, and the updates and reports it governs.
// Shows: choices, settings.
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, onTestFinished, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey } from "./journey.ts";
import { openSettings } from "./settingsPage.ts";
import { answer, restartedToUpdate } from "./shell.ts";
import { expect, launch } from "./window.ts";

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

test("where the law only asks that the user is told, Downloads says reports are on and Turn usage reports off turns them off, as the switch then shows", async () => {
  const { page: p, scenario } = await journey(browser, "usage-reports-told");
  await expect(p.getByText(/^Anonymous usage reports are on\./)).toBeVisible();
  await p.getByRole("button", { name: "Turn usage reports off" }).click();
  await expect(p.getByText(/^Anonymous usage reports are on\./)).toHaveCount(0);
  await openSettings(p, "About");
  await expect(p.getByRole("switch", { name: "Send anonymous usage reports" })).toBeChecked({
    checked: false,
  });
  const held = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const r: any = yield* c.call("get", {
          ref: { _tag: "setting", key: "usage_reports" },
        } as never);
        return r.spec.value;
      }),
    ),
  );
  expect(held).toBe(false);
});

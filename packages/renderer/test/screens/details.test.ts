// A download's details on a real core: what a user reads after adding it,
// and what they do there from the keyboard alone: a hold and Try now,
// and a question's answer.
// Shows: choices, details, done, settings.
import path from "node:path";
import type { Browser, Locator, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { deep } from "@arroxy/dev/scenarios/failedDownload";
import { KEPT } from "@arroxy/dev/scenarios/keptFirst";
import {
  addAsking,
  allChoices,
  journey,
  openDetails,
  openPicker,
  routeCore,
  settingsLine,
  tabTo,
  pasteLinks,
} from "./journey.ts";
import { act, closePanel, offersOf, openAll, panelOf, pick, rowOf } from "./rows.ts";
import { answer, picks, revealed } from "./shell.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const subtitledLink = "http://fixture.test/item/subtitled";

/**
 * Adds the fixture's subtitled video as the paste does, with `quality` set
 * in the settings line's picker when given, and starts it; on a core with no tools it
 * fails with part of it downloaded. Returns its row and its open Choices.
 */
async function addSubtitled(p: Page, quality?: string) {
  await pasteLinks(p, subtitledLink);
  if (quality !== undefined) {
    // Changed once it is looked up, and downloaded with that choice.
    const picker = await openPicker(p);
    await picker.getByRole("button", { name: /^Highest quality/ }).click();
    await picker.getByRole("radio", { name: quality }).click();
    await p.keyboard.press("Escape");
    // With a choice changed, the settings line names it.
    await expect(
      settingsLine(p).getByRole("button", {
        name: `Highest quality: Up to ${quality}, changed for this download`,
      }),
    ).toBeVisible();
  }
  await p.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  // Its confirmation, offering Pause, would cover the details' foot.
  await p.getByText("Started 1 download").waitFor();
  await p.getByRole("button", { name: "Dismiss" }).click();
  const row = p.locator("[role=row][data-key]").filter({ hasText: "subtitled" });
  await row.click();
  const details = p.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await details.getByRole("tab", { name: "Choices" }).click();
  return { row, details };
}

test("a quality set for this download only shows in its Choices as its own, changed from your defaults when it has no profile, with no Clear once part of it is downloaded", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const { row, details } = await addSubtitled(p, "720p");
  const choice = (name: string) =>
    details.getByRole("tabpanel").locator("div", { hasText: new RegExp(`^${name}`) });
  await expect(choice("Highest quality")).toHaveText(/720p.*Set for this download/);
  await expect(details.getByRole("tabpanel").getByRole("status")).toContainText(
    "1 change, only for this download: Highest quality",
  );
  // The download failed (the scenario sets up no tools): its red status on the selected row.
  await expect(row).toContainText("Failed");
  await a11y("a failed download's Choices, its row selected");
  // Part of it is downloaded, so its quality can't change: nothing offers to clear it.
  await expect(details.getByRole("button", { name: "Clear Highest quality" })).toHaveCount(0);
});

test("Change for this download opens in the pane on its title, its groups headed under it, without what can't change, saying whom it reaches; a change not applied yet is marked and counted in the footer beside whom it reaches and its cost; Escape (which close's hint doesn't name there), or Back as a page, leaves it", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const { row, details } = await addSubtitled(p, "720p");
  // Part of it is downloaded once it has failed, so its quality can't change,
  // even with a value of its own.
  await expect(row).toContainText("Failed");
  const change = details.getByRole("button", { name: "Change for this download…" });
  await change.click();
  await expect(details.getByRole("heading", { name: "Choices for this download" })).toBeFocused();
  await expect(details.getByRole("heading", { level: 3 })).toHaveText([
    "Choices for this download",
  ]);
  await expect(details.getByRole("heading", { name: "All choices", level: 4 })).toBeVisible();
  await expect(details.locator("footer")).toContainText("Only this download");
  // Escape steps back out of the editor, not out of the details, so close's
  // hint doesn't name it; with that hint open, Escape still steps back.
  await p.keyboard.press("Shift+Tab");
  await expect(details.getByRole("button", { name: "Close details" })).toBeFocused();
  await expect(p.locator("[data-slot=tooltip-content][data-open]")).toHaveText("Close details");
  await p.keyboard.press("Escape");
  await expect(change).toBeFocused();
  await change.click();
  await openAll(details);
  await expect(details.getByRole("combobox", { name: "Highest quality" })).toHaveCount(0);
  await details.getByRole("combobox", { name: "Already downloaded" }).click();
  await p.getByRole("option", { name: "Download again" }).click();
  const editing = details.locator("[data-found='Already downloaded']");
  await expect(editing).toContainText("Not applied yet: Replaces Automatic");
  // What Apply will do stays in sight as the editor scrolls.
  await expect(details.locator("footer")).toContainText(
    "1 change · Only this download · Applies at Retry",
  );
  await a11y("the Choices editor in the pane");
  await p.keyboard.press("Escape");
  await expect(change).toBeFocused();
  // As a page, Back from the editor leads to the details, not out of them.
  await p.setViewportSize({ width: 480, height: 800 });
  await expect(p.getByRole("button", { name: "Back to Downloads" })).toBeVisible();
  const changeOnPage = p.getByRole("button", { name: "Change for this download…" });
  await changeOnPage.click();
  await p.getByRole("button", { name: "Back to Download details" }).click();
  await expect(changeOnPage).toBeFocused();
});

test("Apply returns to Change with the new value under the old one, waiting on Retry, and the editor opened again has nothing to apply until a value is undone, which All choices names while it is closed; Clear unsets it, focus going on to Change", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const { row, details } = await addSubtitled(p);
  // Applies at Retry once it has failed; while it runs a change would apply now.
  await expect(row).toContainText("Failed");
  const choice = (name: string) =>
    details.getByRole("tabpanel").locator("div", { hasText: new RegExp(`^${name}`) });
  const change = details.getByRole("button", { name: "Change for this download…" });
  await change.click();
  await openAll(details);
  await details.getByRole("combobox", { name: "Already downloaded" }).click();
  await p.getByRole("option", { name: "Download again" }).click();
  const editing = details.locator("[data-found='Already downloaded']");
  await details.getByRole("button", { name: "Apply" }).click();
  await expect(change).toBeFocused();
  const duplicates = choice("Already downloaded");
  // What its started step read stays until Retry, which takes the download's own.
  await expect(duplicates).toHaveText(
    /^Already downloadedSkip if I have itAutomaticDownload againSet for this download · Applies at Retry/,
  );
  await a11y("a download's own value with its Clear");
  // Opened again, the applied value is the download's own, with nothing left to apply.
  await change.click();
  await openAll(details);
  await expect(editing).toContainText("This download");
  await expect(editing).not.toContainText("Not applied yet");
  await expect(details.locator("footer")).not.toContainText(/\d+ changes?/);
  await expect(details.getByRole("button", { name: "Apply" })).toBeDisabled();
  // A button over a draft names the value the core would save, which is the applied one.
  await details.getByRole("combobox", { name: "Already downloaded" }).click();
  await p.getByRole("option", { name: "Skip if I have it", exact: true }).click();
  await expect.poll(() => offersOf(editing)).toContain("Make Download again your default");
  await details.getByRole("combobox", { name: "Already downloaded" }).click();
  await p.getByRole("option", { name: "Download again" }).click();
  // Undoing a value applied is a change too.
  await act(editing, "Undo this change");
  await expect(editing).toContainText("Not applied yet: Automatic");
  await expect(details.locator("footer")).toContainText("1 change");
  await expect(details.getByRole("button", { name: "Apply" })).toBeEnabled();
  // Closed, All choices names the change waiting for Apply.
  const all = details.getByRole("button", { name: "All choices", exact: true });
  await all.click();
  await expect(all).toHaveAccessibleDescription(/Already downloaded/);
  await p.keyboard.press("Escape");
  await expect(change).toBeFocused();
  await details.getByRole("button", { name: "Clear Already downloaded" }).click();
  await expect(duplicates).toHaveText(/Skip if I have it.*Automatic/);
  await expect(change).toBeFocused();
});

test("Change for this download says nothing of what applies until the core has answered: no Automatic, only placeholder rows where its choices will be", async () => {
  const { page, a11y } = await journey(browser, "failed-download", { everything: true });
  const core = await routeCore(page);
  const details = await openDetails(page);
  await details.getByRole("tab", { name: "Choices" }).click();
  const change = details.getByRole("button", { name: "Change for this download…" });
  await expect(change).toBeEnabled();
  const held = core.hold();
  await change.click();
  const waiting = details.getByRole("region", { name: "Loading choices" });
  await expect(waiting).toHaveAttribute("aria-busy", "true");
  await expect(waiting.locator("[data-slot=skeleton]").first()).toBeVisible();
  await expect(details.getByRole("combobox")).toHaveCount(0);
  await expect(details).not.toContainText("Automatic");
  await a11y("the Choices editor waiting for the core");
  held.release();
  await expect(waiting).toHaveCount(0);
  await expect(details.locator("[data-found='What to download']")).toContainText(
    "Built into Everything",
  );
});

test("a download held because its site said slow down shows why, and Try now, reached and pressed by keys alone, lets it through once the site allows it; it then reads finished a moment ago, as its fetch step does", async () => {
  const { page, scenario, a11y } = await journey(browser, "held-step");
  const details = await openDetails(page);
  await expect(
    details.getByText(/^Fixture site asked Arroxy to slow down \(tries again in 1 hour\)$/),
  ).toBeVisible();
  await a11y("a held download's details");

  await scenario.pull("rate-limit", "off");
  await tabTo(page, details.getByRole("button", { name: "Try now" }), "Try now");
  await page.keyboard.press("Enter");
  // Ended a moment ago, never "in" some seconds: the window's clock keeps up with the core's stamps.
  await expect(details.getByText(/^Finished (now|\d+ seconds? ago)( · .+)?$/)).toBeVisible();
  await a11y("the download finished");
  await details.getByRole("tab", { name: "Steps" }).click();
  const fetch = details
    .getByRole("tabpanel", { name: "Steps" })
    .getByRole("listitem")
    .filter({
      hasText: /^Download/,
    });
  await expect(fetch).toContainText("Finished");
});

test("a download held for a sign-in says in its details what to do and what follows, with the hold's Sign in beside those words and its own Pause, Start now and Cancel in the footer", async () => {
  const { page } = await journey(browser, "sign-in-wall");
  const details = await openDetails(page);
  await expect(details).toContainText(
    /Sign in to Fixture site, and the download goes on by itself/,
  );
  await expect(details).toContainText("the download goes on by itself");
  // What each downloader answered stays open under the reason; the site's own word
  // needs no Try without a sign-in.
  await expect(details).toContainText("What Arroxy tried");
  await expect(details).toContainText("was told by Fixture site to sign in.");
  await expect(details.getByRole("button", { name: "Try without a sign-in" })).toHaveCount(0);
  const hold = details.locator("div").filter({ hasText: "Waiting for a sign-in to" }).last();
  await expect(hold.getByRole("button", { name: "Sign in" })).toBeVisible();
  const foot = details.locator("footer");
  await expect(foot.getByRole("button", { name: "Sign in" })).toHaveCount(0);
  await expect(foot.getByRole("button").first()).toHaveText("Pause");
  await foot.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Start now", "Cancel"]);
});

test("a download held for a sign-in only guessed at, its site having refused without saying why, lists what the site's page said and offers Try without a sign-in beside Sign in, which looks the link up again signed out", async () => {
  const { page, scenario, a11y } = await journey(browser, "fresh", { everything: true });
  await addAsking(scenario.data, "http://fixture.test/item/quiet-members", {});
  const details = await openDetails(page);
  await expect(details).toContainText(
    "Arroxy couldn't get this from Fixture site without a sign-in. Fixture site may show it only to signed-in people.",
  );
  await expect(details).toContainText(
    "Not signed in, Fixture site was refused. Fixture site said: “403 Forbidden”",
  );
  const hold = details.locator("div").filter({ hasText: "Waiting for a sign-in to" }).last();
  // Sign in, its menu of the hold's other fixes, and Try without a sign-in.
  await expect(hold.getByRole("button")).toHaveCount(3);
  await expect(hold.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(hold.getByRole("button", { name: "More actions" })).toBeVisible();
  await expect(hold.getByRole("button", { name: "Try without a sign-in" })).toBeVisible();
  await a11y("a sign-in only guessed at");
  const lookUps = async () =>
    ((await scenario.pull("requests")) as ReadonlyArray<string>).filter(
      (r) => r === "GET /item/quiet-members",
    ).length;
  const before = await lookUps();
  await hold.getByRole("button", { name: "Try without a sign-in" }).click();
  await expect.poll(lookUps).toBeGreaterThan(before);
});

test.each([
  {
    wait: "whose page no downloader could read",
    item: "changed-page",
    title: "Can't read Fixture site yet",
    help: "Napping until fixture updates.",
    // This core has no list of tools to look for a newer one in.
    again: undefined,
    answer: "couldn't read Fixture site's page. Fixture site said: “Unable to extract the item”",
  },
  {
    wait: "whose site refused this connection",
    item: "turned-away",
    title: "Fixture site didn't let us in",
    help: "Try another network or VPN location.",
    again: /Tries again in (30|29) min/,
    answer:
      "was turned away by Fixture site. Fixture site said: “Sign in to confirm you're not a bot.”",
  },
])(
  "a download $wait says so and what may help, with the time until Arroxy tries again where it does by itself, leads with Try now, offers Sign in as the smaller choice, and leaves what Arroxy tried, with the downloader's own words, to the Steps tab; Try now looks the link up again and keeps its place and focus",
  async ({ item, title, help, again, answer }) => {
    const { page, scenario, a11y } = await journey(browser, "fresh", { everything: true });
    await addAsking(scenario.data, `http://fixture.test/item/${item}`, {});
    const details = await openDetails(page);
    await expect(details).toContainText(title);
    await expect(details).toContainText(help);
    const card = details.locator("div").filter({ hasText: title }).last();
    await expect(card.getByRole("button").filter({ visible: true })).toHaveText([
      "Try now",
      "Sign in",
    ]);
    await expect(card.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(details.locator("footer").getByRole("button", { name: "Try now" })).toHaveCount(0);
    if (again) await expect(card).toContainText(again);
    else await expect(card).not.toContainText(/Checks for an update|Any moment now/);
    await expect(details).not.toContainText(answer);
    await details.getByRole("tab", { name: "Steps" }).click();
    await expect(details).toContainText(answer);
    // The other ways to sign in are the footer's.
    await details.locator("footer").getByRole("button", { name: "More" }).click();
    await expect(page.getByRole("menuitem", { name: "Use a cookies.txt file" })).toBeVisible();
    await page.keyboard.press("Escape");
    await a11y(title);
    const lookUps = async () =>
      ((await scenario.pull("requests")) as ReadonlyArray<string>).filter(
        (r) => r === `GET /item/${item}`,
      ).length;
    const before = await lookUps();
    await card.getByRole("button", { name: "Try now" }).click();
    await expect.poll(lookUps).toBeGreaterThan(before);
    await expect(card.getByRole("button", { name: "Try now" })).toBeFocused();
  },
);

test("while Arroxy tries again at a site that turned it away, Try now is off, and the mascot knocks, except under reduced motion and in a hidden window", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  await holdsAs(page, (o) =>
    o["code"] === "turned_away" && "check" in o
      ? { ...o, params: { site: "fixture", tried: [] }, check: { last: o["since"], now: true } }
      : o,
  );
  await addAsking(scenario.data, "http://fixture.test/item/turned-away", {});
  const details = await openDetails(page);
  await expect(details).toContainText("Knocking…");
  await expect(details.getByRole("button", { name: "Try now" })).toBeDisabled();
  await page.clock.install();
  const scene = details.locator("[data-hand]");
  // The hands he shows over ten seconds, one entry for each change of pose.
  const hands = async () => {
    await scene.evaluate((el) => {
      const seen: Array<string> = [];
      Object.assign(window, { seen });
      new MutationObserver(() => seen.push(el.getAttribute("data-hand")!)).observe(el, {
        attributes: true,
      });
    });
    await page.clock.runFor(10_000);
    return page.evaluate(() => (window as unknown as { seen: ReadonlyArray<string> }).seen);
  };
  expect(await hands()).toEqual([]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(hands).toEqual(expect.arrayContaining(["knock", "door"]));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(hands).toEqual([]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(hands).toContain("knock");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(hands).toEqual([]);
  await expect(scene).toHaveAttribute("data-hand", "door");
});

test("a download waiting for a downloader's spent allowance, at a site where the user can't set a key of their own, says in its details whose allowance it is, until when, that the download goes on by itself then, and what Arroxy tried, in a card that offers no key", async () => {
  const { page, scenario, a11y } = await journey(browser, "fresh", { everything: true });
  const until = new Date(Date.now() + 10 * 60_000);
  until.setSeconds(0, 0);
  await scenario.pull("allowance", "on", until.toISOString());
  await addAsking(scenario.data, "http://fixture.test/item/q001", {});
  const details = await openDetails(page);
  const card = details
    .locator("div")
    .filter({ hasText: "Fixture site's allowance at Fixture site is used up until" })
    .last();
  await expect(card).toContainText(
    new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(until),
  );
  await expect(card).toContainText(
    "Fixture site reads Fixture site with a key everyone who uses it shares. The download goes on by itself when it resets.",
  );
  await expect(card).toContainText("What Arroxy tried");
  await expect(card.getByRole("listitem")).toHaveText([
    "—Not signed in, Fixture site has used up its own allowance at Fixture site.",
  ]);
  await expect(card).not.toContainText("key of your own");
  await expect(details.getByRole("button", { name: /key/ })).toHaveCount(0);
  await expect(details.locator("footer").getByRole("button").first()).toHaveText("Pause");
  await a11y("a download waiting for a spent allowance");
});

/**
 * Shows every spent allowance at the fixture site as one at Tumblr, a site
 * whose key the user can set, with the fix a core offers there: the fixture
 * site has no key setting, so its own allowance offers none.
 */
async function allowanceAtTumblr(page: Page) {
  await holdsAs(page, (o) => {
    const params = o["params"] as { site?: unknown } | undefined;
    return o["code"] === "allowance" && params?.site === "fixture"
      ? {
          ...o,
          params: { ...params, site: "tumblr" },
          actions: [
            { code: "use_own_key", params: { site: "tumblr" }, message: "Use your own tumblr key" },
          ],
        }
      : o;
  });
}

/** Reloads the window on a core whose every object it sends goes through `as` first, as a core that answered otherwise would. */
async function holdsAs(
  page: Page,
  as: (o: { readonly [k: string]: unknown }) => { readonly [k: string]: unknown },
) {
  const each = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(each);
    if (typeof v !== "object" || v === null) return v;
    return as(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, each(x)])));
  };
  await page.routeWebSocket(/\/core\/socket/, (ws) => {
    const core = ws.connectToServer();
    ws.onMessage((m) => core.send(m));
    core.onMessage((m) =>
      ws.send(
        String(m)
          .split("\n")
          .map((l) => (l === "" ? l : JSON.stringify(each(JSON.parse(l)))))
          .join("\n"),
      ),
    );
  });
  await page.reload();
}

// The fixture site's rate limit, sent as the wait a core gives a site that
// answers nothing, as a network that blocks it does (sites.ts): the core
// can't tell that from being offline, so the words stay conditional.
test("a download whose site gives no answer says in a card that, if the computer is online, a VPN or proxy may be needed, and its Settings opens the proxy's setting", async () => {
  const { page, scenario, a11y } = await journey(browser, "fresh", { everything: true });
  await holdsAs(page, (o) =>
    o["code"] === "cooldown" && (o["params"] as { site?: unknown } | undefined)?.site === "fixture"
      ? {
          ...o,
          code: "no_answer",
          message: "No answer from fixture",
          actions: [{ code: "show_setting", params: { setting: "route" }, message: "Settings" }],
        }
      : o,
  );
  await scenario.pull("rate-limit", "on");
  await addAsking(scenario.data, "http://fixture.test/item/q001", {});
  const details = await openDetails(page);
  const card = details.locator("div").filter({ hasText: "No answer from Fixture site" }).last();
  await expect(card).toContainText(
    "If you're online, a VPN or proxy may be needed to reach Fixture site: turn on its system proxy or TUN mode, or set a proxy in Arroxy's settings.",
  );
  await a11y("a download whose site gives no answer");
  await card.getByRole("button", { name: "Settings" }).click();
  const route = page.getByRole("group", { name: "Connect" });
  await page.waitForFunction(
    (g) => g?.contains(document.activeElement),
    await route.elementHandle(),
  );
});

test("a spent allowance at a site whose key the user can set offers Use your own key in its card, not in the footer, which opens Settings at that site's key with its field focused, where a saved key shows as set, never the key itself", async () => {
  const { page, scenario, a11y } = await journey(browser, "fresh", { everything: true });
  await allowanceAtTumblr(page);
  await scenario.pull("allowance", "on", new Date(Date.now() + 3 * 3600_000).toISOString());
  await addAsking(scenario.data, "http://fixture.test/item/q001", {});
  const details = await openDetails(page);
  const card = details
    .locator("div")
    .filter({ hasText: "allowance at Tumblr is used up until" })
    .last();
  await expect(card).toContainText("With a Tumblr key of your own, it goes on now.");
  const own = card.getByRole("button", { name: "Use your own Tumblr key" });
  await expect(own).toBeVisible();
  const foot = details.locator("footer");
  await expect(foot.getByRole("button", { name: "Use your own Tumblr key" })).toHaveCount(0);
  await expect(foot.getByRole("button").first()).toHaveText("Pause");
  await a11y("a download waiting for a spent allowance a key of the user's own lifts");

  await own.click();
  const field = page
    .locator("[data-found]", { hasText: "Your own Tumblr key" })
    .getByRole("textbox", { name: "Your key" });
  await expect(field).toBeFocused();
  await field.fill("a-key-of-mine");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Set", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace" })).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(page.locator("body")).not.toContainText("a-key-of-mine");
  await a11y("Settings with a key of the user's own");
});

test("a failed download leads its details' footer with its failure's fix, which its arrow doesn't repeat", async () => {
  const { page } = await journey(browser, "failed-download");
  const details = await openDetails(page);
  const foot = details.locator("footer");
  await expect(foot.getByRole("button").first()).toHaveText("Pick a folder");
  await foot.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Retry", "Remove from list"]);
});

/** The edits the window sends the core from now on, after the reload that routes them. */
async function editsSent(page: Page) {
  const core = await routeCore(page);
  const edits: Array<unknown> = [];
  core.hold((sent) => {
    const call = JSON.parse(sent) as { method?: string; payload?: unknown };
    if (call.method === "edit") edits.push(call.payload);
    return false;
  });
  return edits;
}

test("in the app, a failed download's Pick a folder opens the app's folder chooser at the folder that failed, a cancel leaving it failed, and retries it in the folder picked", async () => {
  const { page, scenario } = await journey(browser, "failed-download", { shell: true });
  const picked = path.join(path.dirname(scenario.data), "picked");
  const edits = await editsSent(page);
  const details = await openDetails(page);
  const pickFolder = details.locator("footer").getByRole("button", { name: "Pick a folder" });
  await answer(page, { pick: undefined });
  await pickFolder.click();
  await expect
    .poll(() => picks(page))
    .toEqual([{ need: "folder", title: "Pick a folder", at: deep }]);
  await expect(details.getByRole("alert")).toContainText(deep);

  await answer(page, { pick: picked });
  await pickFolder.click();
  await expect(details.getByText(/^Finished (now|\d+ seconds? ago)( · .+)?$/)).toBeVisible();
  // The cancel sent nothing; the pick, its one edit.
  expect(edits).toHaveLength(1);
  await details.getByRole("tab", { name: "Choices" }).click();
  await expect(
    details
      .locator("dl > div")
      .filter({ hasText: /^Folder/ })
      .locator("code"),
  ).toHaveText(picked);
});

test("in a browser, a failed download's Pick a folder says the browser can't open folders on the computer Arroxy runs on and takes the folder's path typed, starting at the one that failed; Cancel leaves it failed with focus back on Pick a folder, a path the core refuses keeps the dialog open saying why and what the path takes, and Pick a folder there retries it in the folder typed", async () => {
  const { page, scenario, a11y } = await journey(browser, "failed-download");
  const picked = path.join(path.dirname(scenario.data), "picked");
  const edits = await editsSent(page);
  const details = await openDetails(page);
  const pickFolder = details.locator("footer").getByRole("button", { name: "Pick a folder" });
  await pickFolder.click();
  const dialog = page.getByRole("dialog", { name: "Pick a folder" });
  await expect(dialog).toContainText(
    "This browser can't open folders on the computer Arroxy runs on. Type the full path of a folder on that computer.",
  );
  const typed = dialog.getByRole("textbox", { name: "Folder path" });
  await expect(typed).toHaveValue(deep);
  await a11y("Pick a folder asking for a typed path");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pickFolder).toBeFocused();
  await expect(details.getByRole("alert")).toContainText(deep);

  await pickFolder.click();
  // Relative, and no place's name.
  await typed.fill("Media/music");
  await typed.press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText(
    "Not a value this core accepts (takes one of the usual folders downloads, music, videos, pictures, documents or desktop, alone or with folders under it like videos/Channels; or a path, absolute or under ~/)",
  );
  await expect(typed).toHaveAttribute("aria-invalid", "true");
  await a11y("Pick a folder saying why the core refused the path");

  await typed.fill(picked);
  await dialog.getByRole("button", { name: "Pick a folder" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(details.getByText(/^Finished (now|\d+ seconds? ago)( · .+)?$/)).toBeVisible();
  // The cancel sent nothing; the refused path and the pick, an edit each.
  expect(edits).toHaveLength(2);
  await details.getByRole("tab", { name: "Choices" }).click();
  await expect(
    details
      .locator("dl > div")
      .filter({ hasText: /^Folder/ })
      .locator("code"),
  ).toHaveText(picked);
});

test("a failure naming a long folder shows it on one line in the code font, cut before its last name, and in its hint on keyboard focus, past a few lines its start and its last name cut in the middle, so it fits in the window; so does the download's Folder in its Choices", async () => {
  const { page, a11y } = await journey(browser, "failed-download");
  const details = await openDetails(page);
  const alert = details.getByRole("alert");
  // The hint of a path too long for a few lines: its start and its last
  // name, which tell it apart, inside the window, so it covers no more than
  // a hint does.
  const hinted = async () => {
    const hint = page.locator("[data-slot=tooltip-content][data-open]");
    await expect(hint).toContainText("…");
    const text = (await hint.textContent()) ?? "";
    expect(text.startsWith(deep.slice(0, 30))).toBe(true);
    expect(text.endsWith(`${path.sep}${"d".repeat(200)}`)).toBe(true);
    const box = (await hint.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  };
  // A path's box: one line in the code font, its folders giving way so its
  // last name starts in view, and where that name ends against `within`.
  const boxOf = (shown: Locator, within: string) =>
    shown.evaluate((el, within) => {
      const [head, tail] = [...el.children] as HTMLElement[];
      return {
        lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
        font: getComputedStyle(el).fontFamily,
        headCut: head!.scrollWidth > head!.clientWidth,
        tail: tail!.textContent,
        tailLeft: tail!.getBoundingClientRect().left - el.getBoundingClientRect().left,
        tailPast:
          tail!.getBoundingClientRect().right - el.closest(within)!.getBoundingClientRect().right,
      };
    }, within);
  const shown = alert.locator("code");
  await expect(shown).toHaveText(deep);
  const box = await boxOf(shown, "[role=alert]");
  expect(box.lines).toBe(1);
  expect(box.font).toMatch(/mono/i);
  // The folders give way, so the last name starts in view.
  expect(box.headCut).toBe(true);
  expect(box.tail).toBe("d".repeat(200));
  expect(box.tailLeft).toBeLessThan(80);
  // The last name gives way too, inside the alert.
  expect(box.tailPast).toBeLessThanOrEqual(0.5);
  await tabTo(page, shown, "the folder");
  await hinted();
  await a11y("a failure naming a long folder");
  await details.getByRole("tab", { name: "Choices" }).click();
  const chosen = details
    .locator("dl > div")
    .filter({ hasText: /^Folder/ })
    .locator("code");
  await expect(chosen).toHaveText(deep);
  const row = await boxOf(chosen, "dl > div");
  expect(row.lines).toBe(1);
  expect(row.font).toMatch(/mono/i);
  expect(row.headCut).toBe(true);
  expect(row.tail).toBe("d".repeat(200));
  expect(row.tailLeft).toBeLessThan(80);
  await tabTo(page, chosen, "the folder");
  await hinted();
});

test("Save as new profile on a download with a long folder shows the folder on one line beside a box named Folder, in a dialog that doesn't scroll sideways, its Cancel in view; Escape leaves it with focus back on Save as new profile…", async () => {
  const { page, a11y } = await journey(browser, "failed-download");
  const details = await openDetails(page);
  await details.getByRole("tab", { name: "Choices" }).click();
  const saveAsNew = details.getByRole("button", { name: "Save as new profile…" });
  await saveAsNew.click();
  const dialog = page.getByRole("dialog", { name: "Save as a new profile" });
  // Its folder as the profile would take it, after the one it replaces.
  const folder = dialog
    .locator("li")
    .filter({ hasText: /^Folder/ })
    .locator("code")
    .last();
  await expect(folder).toHaveText(deep);
  await expect(dialog.getByRole("checkbox", { name: "Folder" })).toBeVisible();
  expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
  expect(
    await folder.evaluate(
      (c) => c.getBoundingClientRect().height / parseFloat(getComputedStyle(c).lineHeight),
    ),
  ).toBe(1);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await a11y("Save as new profile with a long folder");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(saveAsNew).toBeFocused();
});

test("a question a task asked says when it was asked, where a video looked up alone says when it was looked up", async () => {
  const { page } = await journey(browser, "item-question");
  const details = await openDetails(page);
  await expect(details).toContainText(/Asked /);
  await expect(details).not.toContainText("Looked up");
});

test("a choice a question doesn't ask, set in its choices, lands on the download at once and shows what the paste's pane shows for a change: the one change only for this download, with Save as new profile and Make it your default above the rows and Make Music your default on its row, which saves it to your defaults, after which nothing offers it", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const mine = details.getByRole("region", { name: "This download's choices" });
  await openAll(mine);
  const row = mine.locator('[data-found="Library type"]');
  await expect(row).not.toHaveAttribute("data-asked");
  await expect(details.getByRole("button", { name: "Save as new profile…" })).toHaveCount(0);
  const music = async () => {
    await mine.getByRole("combobox", { name: "Library type" }).click();
    await page.getByRole("option", { name: "Music", exact: true }).click();
  };
  await music();
  // The core holds it as the download's own at once, and the question stays open.
  await expect
    .poll(async () => (await taskRecord(scenario.data)).spec.choices["libraryType"])
    .toBe("music");
  expect((await taskRecord(scenario.data)).state.question).toBeDefined();
  await expect(
    mine.getByRole("status").filter({ hasText: "1 change, only for this download" }),
  ).toContainText("Library type");
  await expect(details.getByRole("button", { name: "Save as new profile…" })).toBeVisible();
  await expect(details.getByRole("button", { name: "Make it your default" })).toBeVisible();
  await act(row, "Make Music your default");
  await expect(page.getByText("Saved to your defaults")).toBeVisible();
  // The question reads again over your new defaults, which have it now.
  await expect.poll(() => offersOf(row)).toEqual(["Undo this change"]);
  await expect(details.getByRole("button", { name: "Make it your default" })).toHaveCount(0);
  await expect(mine.getByRole("combobox", { name: "Library type" })).toHaveText(/Music/);
});

test("a row the download's profile sets offers no Make this your default, its … saying its profile sets its own, under a legend that keys a built-in's own values and your changes to it as the profile's screen does", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, subtitledLink);
  await allChoices(page);
  await page.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  const quality = page.locator('[data-found="Highest quality"]');
  await expect(quality).toContainText("Replaces Built in: 1080p");
  expect(await offersOf(quality)).toEqual(["Back to built in"]);
  await quality.getByRole("button", { name: "More for Highest quality" }).click();
  await expect(page.getByText("1080p video sets its own")).toBeVisible();
  await page.keyboard.press("Escape");
  // 1080p video is built in: its own values have their colour, keyed in the legend.
  for (const layer of ["Built into the profile", "Your changes to it", "This download (editing)"])
    await expect(page.getByText(layer, { exact: true })).toBeVisible();
});
test("changing Quality in a question's choices moves the grid to what that quality picks; after a format was ticked, the formats are picked again and the choices say so, until a format is ticked again", async () => {
  const { page } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const mine = details.getByRole("region", { name: "This download's choices" });
  const again = details.getByText("Quality changed to 720p, so the formats were picked again");
  // The suggested height's option also says it is suggested.
  const quality = async (name: string) => {
    await mine.getByRole("combobox", { name: "Highest quality" }).click();
    await page.getByRole("option", { name: new RegExp(`^${name}( Suggested)?$`) }).click();
  };
  // Nothing ticked: the grid follows the new quality, and says nothing of picking again.
  await expect(details.getByRole("radio", { name: "49 kB WEBM" })).toBeChecked();
  await quality("720p");
  await expect(details.getByRole("radio", { name: "23 kB WEBM" })).toBeChecked();
  await expect(again).toHaveCount(0);
  // A format ticked, then another quality: the tick goes.
  await quality("1080p");
  await expect(details.getByRole("radio", { name: "49 kB WEBM" })).toBeChecked();
  const tick = details.getByRole("radio", { name: "61 kB MP4" });
  await tick.click();
  await expect(tick).toBeChecked();
  await quality("720p");
  await expect(again).toBeVisible();
  await expect(details.getByRole("radio", { name: "23 kB WEBM" })).toBeChecked();
  await expect(tick).not.toBeChecked();
  // Changed again before ticking: the message names the quality it is now.
  await quality("1080p");
  await expect(
    details.getByText("Quality changed to 1080p, so the formats were picked again"),
  ).toBeVisible();
  await expect(again).toHaveCount(0);
  await tick.click();
  await expect(details.getByText(/so the formats were picked again/)).toHaveCount(0);
});

test("Cmd or Ctrl+Enter from the title of a download's question answers it, the Download button telling the key in its tooltip", async () => {
  const { page } = await journey(browser, "item-question");
  const details = await openDetails(page);
  await details.getByRole("button", { name: "Download", exact: true }).hover();
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toContainText(/↵|Enter/);
  await details.getByRole("heading", { name: "Fixture video" }).focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(details).toBeHidden();
  // Answered and started, not left waiting or added paused.
  const row = page.locator("[role=row][data-key]").first();
  await expect(row).not.toContainText("Waiting for your choices");
  await expect(row).not.toContainText("Paused");
});

test("a download's question keeps the download's own Pause, Start now and Cancel on its answer's arrow, and Don't download after them", async () => {
  const { page } = await journey(browser, "item-question");
  const details = await openDetails(page);
  await details.getByRole("button", { name: "More ways to download" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    /^Add without starting/,
    "Pause",
    "Start now",
    "Cancel",
    /^Don't download/,
  ]);
});

test("a download asking which quality shows its title from the site and its other choices as rows of This download's choices, open, and Download, reached and pressed by keys alone, answers it: the details close and the download no longer waits for choices", async () => {
  const { page, a11y } = await journey(browser, "item-question");
  const row = page.locator("[role=row][data-key]").first();
  await expect(row).toContainText("Waiting for your choices");
  const details = await openDetails(page);
  await expect(details.getByRole("heading", { name: "Fixture video" })).toBeVisible();
  await expect(details.getByText("Choose the quality")).toBeVisible();
  await expect(
    details.getByRole("button", { name: "This download's choices", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(details.locator('[data-found="Highest quality"]')).toHaveAttribute("data-asked");
  await a11y("a download's question");

  await tabTo(page, details.getByRole("button", { name: "Download", exact: true }), "Download");
  await page.keyboard.press("Enter");
  await expect(details).toBeHidden();
  // The scenario sets up no tools, so the download goes on past its question and no further.
  await expect(row).not.toContainText("Waiting for your choices");
  await a11y("the question answered");
});

test("a link with no video under a video profile asks what to download it with: what it has, the profiles that fit with the sound one suggested, and Download answers it for this download only", async () => {
  const { page, a11y } = await journey(browser, "no-video-question");
  const row = page.locator("[role=row][data-key]").first();
  await expect(row).toContainText("Waiting for your choices");
  const details = await openDetails(page);
  await expect(details.getByText("This link has no video")).toBeVisible();
  await expect(details.getByText(/It has sound\./)).toBeVisible();
  const options = details.getByRole("radio");
  await expect(options.first()).toBeVisible();
  await expect(details.getByRole("radio", { name: /Everything/ })).toBeVisible();
  await expect(details.getByRole("radio", { name: /Audio only/ })).toBeChecked();
  await expect(details.getByRole("radio", { name: /1080p/ })).toHaveCount(0);
  await a11y("a question about a link with no video");
  await details.getByRole("radio", { name: /Everything/ }).click();
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
  await expect(row).not.toContainText("Waiting for your choices");
});

test("a list whose entries have no video under a video profile asks once, with the entries' question, which profile they read, Skip them standing until one is picked, and the pick keeps them", async () => {
  const { page, a11y } = await journey(browser, "no-video-list");
  const row = page.locator("[role=row][data-key]").first();
  await expect(row).toContainText("Pick which items to download");
  const details = await openDetails(page);
  const asked = details.getByRole("group", { name: /of these have no video/ });
  await expect(asked).toBeVisible();
  await expect(asked.getByText(/They have files\./)).toBeVisible();
  await expect(asked.getByRole("radio", { name: "Skip them" })).toBeChecked();
  await expect(asked.getByRole("radio", { name: /Everything/ })).not.toBeChecked();
  await expect(asked.getByRole("radio", { name: /Documents/ })).toBeVisible();
  await expect(asked.getByRole("radio", { name: /1080p/ })).toHaveCount(0);
  // The listed entries the video profile leaves out stand unticked and skipped.
  await expect(details.getByText("290 of 300 ticked")).toBeVisible();
  await a11y("a list's question about entries with no video");
  await asked.getByRole("radio", { name: /Everything/ }).click();
  // Read under Everything the ten are kept: the draft counts them in.
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  // Skip them puts it back: the ten are left out again.
  await asked.getByRole("radio", { name: "Skip them" }).click();
  await expect(details.getByText("290 of 300 ticked")).toBeVisible();
  await asked.getByRole("radio", { name: /Documents/ }).click();
  await expect(details.getByText("300 of 300 ticked")).toBeVisible();
  await details.getByRole("button", { name: /^Download 300/ }).click();
  await expect(row).not.toContainText("Pick which items to download");
});

type Offered = {
  readonly id: string;
  readonly height?: number;
  readonly frameRate?: number;
  readonly videoCodec?: string;
  readonly audioCodec?: string;
  readonly audioBitrate?: number;
};
// The scenario's one download as the contract gives it, read as a user's agent does.
const taskRecord = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const found = (yield* s.call("find", { of: { _tag: "task", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{
            readonly spec: { readonly choices: Readonly<Record<string, unknown>> };
            readonly state: {
              readonly question?: { readonly offer?: { readonly formats: ReadonlyArray<Offered> } };
            };
          }>;
        };
        return found.records[0]!;
      }),
    ),
  );

test("a download's quality grid starts at the formats the quality rule picks; formats picked in it are its answer, each with what the grid showed of it, and read in its Choices as the grid words them, in one row of their own", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  // The grid starts at the core's preselection under the shipped rule
  // (Highest quality: 1080p; Best sound): the fixture video's 1080p
  // VP9, and its Opus sound at 160 kbps over AAC at 128. A hand pick differs
  // from it.
  // An item that isn't 360° says nothing of it, and one with no streamed
  // copy nothing of streaming.
  // The grid's own heading: the Choices editor below has a Picture group too,
  // which shows once its later groups load.
  await expect(
    details.getByRole("heading", { name: "Picture", exact: true, level: 4 }),
  ).toBeVisible();
  await expect(details.getByText(/usually downloads faster/)).toHaveCount(0);
  const preselected = { Picture: "1080-vp9", Sound: "audio-opus-en" };
  for (const [part, format] of Object.entries(preselected)) {
    const region = details.getByRole("group", { name: part, exact: true });
    const ticked = region.getByRole("radio", { checked: true });
    await expect(ticked).toHaveCount(1);
    await expect(ticked).toHaveAttribute("title", new RegExp(`· format ${format}$`));
    await region.getByRole("radio", { checked: false }).first().click();
  }
  const offered = (await taskRecord(scenario.data)).state.question!.offer!.formats;
  // What the grid showed of each pick: the picture's height, the sound's bitrate.
  const checked = (part: string) =>
    details.getByRole("group", { name: part, exact: true }).getByRole("radio", { checked: true });
  const pictureId = /format (\S+)$/.exec(
    (await checked("Picture").getAttribute("title")) ?? "",
  )![1];
  const height = `${offered.find((f) => f.id === pictureId)!.height}p`;
  const bitrate = /^\d+ kbit\/s/.exec(await checked("Sound").innerText())![0];
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.locator("[role=row][data-key]").first()).not.toContainText(
    "Waiting for your choices",
  );
  const again = await openDetails(page);
  await again.getByRole("tab", { name: "Choices" }).click();
  const rows = again.locator("dl > div").filter({ hasText: bitrate });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(height);
  await expect(rows).toContainText("Set for this download");
  await expect(again).not.toContainText("[object Object]");
  // Each pick carries what the grid showed of the format it names, as the
  // question's offer gave it, so a fresh offer that renamed it still finds it.
  const picks = (await taskRecord(scenario.data)).spec.choices["quality.formats"] as ReadonlyArray<{
    readonly format: string;
    readonly seen?: object;
  }>;
  expect(picks).toHaveLength(2);
  for (const pick of picks) {
    const f = offered.find((g) => g.id === pick.format)!;
    expect(pick.seen).toMatchObject(
      f.videoCodec
        ? { height: f.height, frameRate: f.frameRate, codec: f.videoCodec }
        : { codec: f.audioCodec, bitrate: f.audioBitrate },
    );
  }
});

test("a download's quality grid says in words what the site marks on each format, the site's best copy first, and nothing on a plain one, and a sound track's tags in its language menu; a streamed sound copy is left out while its track has a file, and the footer's line of what Download makes totals an estimated size as about and says why a streamed copy matters", async () => {
  const { page } = await journey(browser, "labelled-question");
  const details = await openDetails(page);
  await expect(details.getByRole("heading", { name: "Picture · 360° / VR" })).toBeVisible();
  const picture = details.getByRole("group", { name: "Picture", exact: true });
  const cell = (id: string) => details.locator(`[role=radio][title$="format ${id}"]`);
  // The fixture site lists its 1080p copies best first: premium, the file,
  // its streamed copy, the damaged one.
  const ids = await picture
    .locator("[role=radio]")
    .evaluateAll((rs) => rs.map((r) => /format (\S+)$/.exec(r.getAttribute("title") ?? "")?.[1]));
  expect(ids.filter((id) => id?.startsWith("1080"))).toEqual([
    "1080-premium",
    "1080-h264",
    "1080-hls",
    "1080-damaged",
  ]);
  await expect(cell("1080-premium")).toContainText("Streamed · Enhanced bitrate");
  await expect(cell("1080-hls")).toContainText("Streamed");
  // A size the site only estimates reads as one, and counts toward
  // the footer's total as "about".
  await expect(cell("1080-hls")).toContainText("~61 kB");
  await cell("1080-hls").click();
  await cell("audio-aac-en").click();
  // The fixture site's 60 KiB estimate and 6 KiB of sound: 67,584 bytes.
  await expect(details.locator("footer [aria-live=polite]")).toHaveText(
    "1080p H.264, 1 sound track (AAC) · about 68 kB",
  );
  // Streamed says why it matters, as old Arroxy's reason did.
  await expect(
    details.getByText(/a direct file of the same picture usually downloads faster/),
  ).toBeVisible();
  await expect(cell("1080-damaged")).toContainText("Damaged");
  await expect(cell("720-watermarked")).toContainText("Watermarked");
  await expect(cell("audio-spatial-en")).toContainText("Spatial audio");
  // The streamed sound copy, as YouTube's 233, while English has a file.
  await expect(cell("audio-hls-en")).toHaveCount(0);
  // A format or track the site marks nothing on says nothing more.
  await expect(cell("1080-h264")).not.toContainText(/Streamed|Enhanced|Damaged|Watermarked/);
  await expect(cell("audio-aac-en")).not.toContainText("Spatial audio");
  await details.getByRole("button", { name: /^Sound languages: English · Original$/ }).click();
  await expect(page.getByRole("group", { name: "Sound languages" }).locator("label")).toHaveText([
    /^English\s*Original$/,
    /^English\s*Audio description$/,
    /^German\s*AI-dubbed$/,
  ]);
});

test("a video with Dolby sound lists its Dolby Digital and Dolby Digital Plus tracks under their names with their bitrate and 5.1 channels beside the stereo ones, the quieter copy behind Stable volume, and asks Sound channels among its choices", async () => {
  const { page } = await journey(browser, "dolby-question");
  const details = await openDetails(page);
  const cell = (id: string) => details.locator(`[role=radio][title$="format ${id}"]`);
  // Each Dolby codec's cards sit under its own name.
  const under = (name: string) =>
    details
      .getByText(name, { exact: true })
      .locator("xpath=ancestor::*[.//*[@role='radio']][1]")
      .locator("[role=radio]");
  await expect(under("Dolby Digital Plus")).toHaveCount(1);
  await expect(under("Dolby Digital Plus")).toHaveAttribute("title", /format audio-eac3-en$/);
  await expect(under("Dolby Digital")).toHaveCount(1);
  await expect(under("Dolby Digital")).toHaveAttribute("title", /format audio-ac3-en$/);
  await expect(cell("audio-ac3-en")).toContainText("384 kbit/s");
  await expect(cell("audio-ac3-en")).toContainText("5.1");
  await expect(cell("audio-eac3-en")).toContainText("640 kbit/s");
  await expect(cell("audio-eac3-en")).toContainText("5.1");
  await expect(cell("audio-aac-en")).not.toContainText("5.1");
  // The Plus track's copy with loud parts quieter is no card of its own: Stable
  // volume swaps it in for that track's card alone.
  await expect(cell("audio-eac3-drc-en")).toHaveCount(0);
  await details.getByRole("switch", { name: "Stable volume" }).click();
  await expect(cell("audio-eac3-drc-en")).toHaveCount(1);
  await expect(cell("audio-eac3-en")).toHaveCount(0);
  await expect(cell("audio-ac3-en")).toHaveCount(1);
  const mine = details.getByRole("region", { name: "This download's choices" });
  await openAll(mine);
  await expect(mine.getByText("Sound channels", { exact: true })).toBeVisible();
});

test("a download asking its sponsor segment types offers a box for each type, ticked as preselected, and the types ticked are its answer, read in its Choices", async () => {
  const { page, a11y } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const mine = details.getByRole("region", { name: "This download's choices" });
  await openAll(mine);
  // Its types act only while segments are marked or cut, so they show once they are.
  await expect(mine.locator('[data-found="Sponsor segment types"]')).toHaveCount(0);
  await mine.getByRole("combobox", { name: "Sponsor segments" }).click();
  await page.getByRole("option", { name: /^Mark as chapters/ }).click();
  const types = await panelOf(rowOf(mine, "Sponsor segment types"));
  const box = (name: string) => types.getByRole("checkbox", { name, exact: true });
  // What Arroxy ships: sponsors and self-promotion.
  await expect(box("Sponsors")).toBeChecked();
  await expect(box("Self-promotion")).toBeChecked();
  await expect(box("Intros")).not.toBeChecked();
  await box("Intros").click();
  await expect(box("Intros")).toBeChecked();
  await a11y("a download's sponsor segment types, asked");
  await closePanel(types);
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.locator("[role=row][data-key]").first()).not.toContainText(
    "Waiting for your choices",
  );
  const again = await openDetails(page);
  await again.getByRole("tab", { name: "Choices" }).click();
  await expect(
    again.locator("dl > div").filter({ hasText: /^Sponsor segment types/ }),
  ).toContainText("Sponsors, Intros, and Self-promotion");
});

test("a channel's question of how many, over its tabs, says the count is kept from each of its lists, and a playlist's says nothing of lists", async () => {
  const { page, a11y } = await journey(browser, "channel-how-many");
  const rows = page.locator("[role=row][data-key]");
  let details = await openDetails(page, rows.filter({ hasText: "Fixture channel" }));
  await expect(details.getByRole("heading", { name: "How many to download?" })).toBeVisible();
  await expect(
    details.getByRole("textbox", { name: "How many to download" }),
  ).toHaveAccessibleDescription("From each of the 2 lists it holds, such as each album or tab.");
  await a11y("a channel's question of how many");
  // A playlist holds videos, not lists: no such hint.
  details = await openDetails(page, rows.filter({ hasText: "Fixture playlist" }));
  await expect(details.getByRole("heading", { name: "How many to download?" })).toBeVisible();
  await expect(details.getByText(/lists it holds/)).toHaveCount(0);
});

test("a link pasted by keys alone, its details opened while Arroxy looks it up, shows its title from the site in its row and its details once the site answers, with no one touching it", async () => {
  const { page, scenario, a11y } = await journey(browser, "item-question");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await tabTo(page, box, "the link box");
  await page.keyboard.type("http://fixture.test/item/slow");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).waitFor();
  await page.keyboard.press("ControlOrMeta+Enter");
  const row = page.locator("[role=row][data-key]").filter({ hasText: "item/slow" });
  const details = await openDetails(page, row);
  await expect(
    details.getByRole("heading", { name: "http://fixture.test/item/slow" }),
  ).toBeVisible();
  await a11y("a download's details while Arroxy looks it up");

  // Its file held, so it stays in Downloads once the site has answered.
  await scenario.pull("stall", "slow");
  await scenario.pull("release", "slow");
  await expect(details.getByRole("heading", { name: "Fixture slow" })).toBeVisible();
  const titled = page.locator("[role=row][data-key]").filter({ hasText: "Fixture slow" });
  await expect(titled).toHaveCount(1);
});

test("Show in folder on a done download's file asks the desktop app to show that file, and says so when it isn't there anymore", async () => {
  const { page, scenario } = await journey(browser, "held-step", { shell: true });
  const details = await openDetails(page);
  await scenario.pull("rate-limit", "off");
  await details.getByRole("button", { name: "Try now" }).click();
  await expect(details.getByText(/^Finished /)).toBeVisible();
  await details.getByRole("tab", { name: "Files" }).click();
  const files = details.getByRole("tabpanel", { name: "Files" });
  const file = await files.locator("bdi[dir=ltr]").first().textContent();
  await files.getByRole("button", { name: "Show in folder" }).first().click();
  await expect(page.getByText(`${file} isn't there anymore.`)).toBeVisible();
  expect(await revealed(page)).toEqual([file]);
});

test("a yes to a list's size that doesn't land keeps the ask, the window saying why, and the next yes starts them", async () => {
  const { page } = await journey(browser, "kept-first");
  const core = await routeCore(page);
  const row = page
    .locator("[role=row][data-key^='list:']")
    .filter({ hasText: "Fixture uncounted playlist" });
  // In Done, as the scenario's downloads are done.
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  const details = await openDetails(page, row);
  await details.getByRole("button", { name: "Download the rest" }).click();
  const ask = details.getByRole("group", { name: "Start an unknown number of downloads?" });
  // Hand-written on the refusal the contract's strict decode gives a value
  // it doesn't accept, here at the yes to the size.
  core.refuse((sent) => /^\{"method":"(edit|add)"/.test(sent), {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [
      {
        path: ["batch", 0, "patch", "rest", "sizeOk"],
        code: "invalid",
        message: "Not a value this core accepts",
      },
    ],
  });
  await ask.getByRole("button", { name: "Start them" }).click();
  await expect(page.locator("[data-sonner-toast]")).toHaveText(
    /^Not saved\s*Not a value this core accepts$/,
  );
  await expect(ask.getByRole("button", { name: "Start them" })).toBeEnabled();
  await ask.getByRole("button", { name: "Start them" }).click();
  await expect(ask).toHaveCount(0);
  await expect(details.getByRole("button", { name: "Download the rest" })).toHaveCount(0);
});

/**
 * Hand-written on the frames a core sends: an action's size that asks no
 * yes, so the window sends it unasked, and in the first report that skips a
 * write for its size, beside that skip, a refusal for a record changed
 * since it was read: two refusals in one result, a shape the core sends
 * only for a write over several records.
 */
function unaskedSizeBesideAChange() {
  let told = false;
  const walk = (v: unknown, key?: string): boolean => {
    if (Array.isArray(v)) {
      const size = v.find((k) => (k as { code?: unknown } | null)?.code === "size_unconfirmed") as
        | Record<string, unknown>
        | undefined;
      if (key === "skipped" && size && !told) {
        told = true;
        const { params: _, ...rest } = size;
        v.unshift({ ...rest, code: "changed_since", message: "Changed since it was read" });
        return true;
      }
      return v.map((x) => walk(x)).some(Boolean);
    }
    if (v === null || typeof v !== "object") return false;
    const o = v as Record<string, unknown>;
    let changed = false;
    if (key === "size" && "ask" in o) {
      delete o["ask"];
      changed = true;
    }
    for (const [k, x] of Object.entries(o)) changed = walk(x, k) || changed;
    return changed;
  };
  // A frame may hold several messages, one a line.
  return (frame: string) =>
    frame
      .split("\n")
      .map((line) => {
        if (!line.includes('"ask"') && !line.includes("size_unconfirmed")) return line;
        const f = JSON.parse(line) as unknown;
        return walk(f) ? JSON.stringify(f) : line;
      })
      .join("\n");
}

test("a write the core skips for its size beside another refusal says that refusal at once and asks the yes in place, whose yes starts them", async () => {
  const { page } = await journey(browser, "kept-first");
  await routeCore(page, undefined, unaskedSizeBesideAChange());
  const row = keptList(page);
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  const details = await openDetails(page, row);
  await details.getByRole("button", { name: "Download the rest" }).click();
  await expect(page.locator("[data-sonner-toast]")).toHaveText(
    /^Not saved\s*Changed since it was read$/,
  );
  const ask = details.getByRole("group", { name: "Start an unknown number of downloads?" });
  await ask.getByRole("button", { name: "Start them" }).click();
  await expect(ask).toHaveCount(0);
  await expect(details.getByRole("button", { name: "Download the rest" })).toHaveCount(0);
});

const keptList = (page: Page) =>
  page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture uncounted playlist" });
const selectedBar = (page: Page) => page.getByRole("toolbar", { name: "Selected downloads" });

/**
 * Opens kept-first's list in Done by a click on its row: one row there, as
 * the scenario's downloads are done and the list has no other.
 */
async function openKeptList(page: Page) {
  const row = keptList(page);
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(row).toContainText(`${KEPT} videos · Finished`);
  await row.click();
  return {
    row,
    details: page.getByRole("complementary", {
      name: /^(Download details|Choose from the |Download this video)/,
    }),
  };
}

test("a list whose downloads stand in its place shows its own details from its row, by Enter, which picks the row's downloads, with no bulk bar, and closing them drops the pick", async () => {
  const { page, a11y } = await journey(browser, "kept-first");
  const row = keptList(page);
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(row).toContainText(`${KEPT} videos · Finished`);
  const details = await openDetails(page, row);
  await expect(details.getByRole("heading", { name: "Fixture uncounted playlist" })).toBeVisible();
  await expect(details.getByText(`Kept ${KEPT} videos`)).toBeVisible();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(selectedBar(page)).toHaveCount(0);
  await a11y("a list's own details, from its row");

  await details.getByRole("button", { name: "Close" }).click();
  await expect(details).toBeHidden();
  await expect(row).toHaveAttribute("aria-selected", "false");
  await expect(row).toBeFocused();
});

test("a list's row clicked shows how many it kept and picks its downloads, with no bulk bar; its Download the rest asks the yes to its size in place, Back returning focus to it", async () => {
  const { page } = await journey(browser, "kept-first");
  const { row, details } = await openKeptList(page);
  await expect(details.getByText(`Kept ${KEPT} videos`)).toBeVisible();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(selectedBar(page)).toHaveCount(0);

  const rest = details.getByRole("button", { name: "Download the rest" });
  const ask = details.getByRole("group", { name: "Start an unknown number of downloads?" });
  await rest.click();
  await ask.getByRole("button", { name: "Back" }).click();
  await expect(ask).toHaveCount(0);
  await expect(rest).toBeFocused();
});

// Bug: under its add's pause, Download the rest asked to start downloads it
// then added paused, and listed nothing.
test("a list's Download the rest under its add's pause asks to add them paused, and said yes to lists on, the downloads it adds waiting paused", async () => {
  const { page, scenario } = await journey(browser, "kept-first");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const adds: any = yield* c.call("find", { of: { _tag: "add", where: {} } } as never);
        yield* c.call("edit", {
          batch: adds.records.map((a: any) => ({ ref: a.ref, patch: { want: "paused" } })),
        } as never);
      }),
    ),
  );
  const { details } = await openKeptList(page);
  await details.getByRole("button", { name: "Download the rest" }).click();
  const ask = details.getByRole("group", { name: "Add an unknown number of downloads paused?" });
  await expect(details.getByText("Arroxy can't count them before they're added.")).toBeVisible();
  await ask.getByRole("button", { name: "Add them paused" }).click();
  await expect(ask).toHaveCount(0);
  // Its row goes past the ones it kept, not paused while it looks more up,
  // and the downloads it adds wait paused.
  await page.getByRole("navigation").getByRole("button", { name: "Downloads" }).click();
  const row = page.locator("[role=row][data-key^='list:']");
  await expect
    .poll(async () =>
      Number(/of ([\d,]+) videos/.exec(await row.innerText())?.[1]?.replace(",", "") ?? 0),
    )
    .toBeGreaterThan(KEPT);
  await expect(row).not.toContainText("Paused");
  await row.getByRole("button", { name: "Show its downloads" }).click();
  await expect(
    page.locator("[role=row]:not([data-key^='list:'])").filter({ hasText: "Paused" }).first(),
  ).toBeVisible();
});

// quarantine: on Windows, where a loaded runner failed it again after the drive check's fix: its last click gave the list's first download, which started behind the list's look-ups, Playwright's 10 s; it now waits for no download to start, not yet tried on Windows; the flaky-test item for it names this test.
test.skipIf(process.platform === "win32")(
  "a list's Download the rest, said yes to, lists on; its row picked alone stays picked whole as its downloads come and go, until a pick of another makes a bulk selection",
  async () => {
    const { page } = await journey(browser, "kept-first");
    const { details } = await openKeptList(page);
    const bar = selectedBar(page);
    await details.getByRole("button", { name: "Download the rest" }).click();
    await details
      .getByRole("group", { name: "Start an unknown number of downloads?" })
      .getByRole("button", { name: "Start them" })
      .click();
    // The scenario holds this one list; its row is found by its kind, as its
    // title shows as its link while it looks the list up again.
    await page.getByRole("navigation").getByRole("button", { name: "Downloads" }).click();
    const row = page.locator("[role=row][data-key^='list:']");
    // A row picked alone stays picked whole as its downloads come and go: more
    // than the ones it kept are done as the list is listed and they start.
    await row.click();
    await expect
      .poll(async () =>
        Number(
          /([\d,]+)(?: of [\d,]+)? videos/.exec(await row.innerText())?.[1]?.replace(",", "") ?? 0,
        ),
      )
      .toBeGreaterThan(KEPT);
    await expect(row).toHaveAttribute("aria-selected", "true");
    await expect(bar).toHaveCount(0);
    // A Cmd/Ctrl pick of a download it finished, which its row's pick leaves
    // out, makes it a bulk selection.  The list is paused first: the fixture
    // site ends each download in a moment, so the rows under a running list
    // move on faster than a click lands.
    await row.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(row).toContainText("Paused");
    await expect(row).toHaveAttribute("aria-selected", "true");
    await row.getByRole("button", { name: "Show its downloads" }).click();
    await page
      .locator("[role=row][data-key]:not([data-key^='list:'])")
      .filter({ hasText: "Finished" })
      .first()
      .click({ modifiers: ["ControlOrMeta"] });
    await expect(bar).toBeVisible();
  },
);

test("a list's row whose list task ended, which left Downloads, names its list and, picked alone, opens its details with no bulk bar, which say how many of its downloads are done, and Find finds it by its list's name; once its last download is done the row is gone with no bulk bar, and its details stay open, saying Finished", async () => {
  const { page, scenario } = await journey(browser, "list-downloading");
  const bar = page.getByRole("toolbar", { name: "Selected downloads" });
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const find = page.getByRole("textbox", { name: "Find a download" });
  const downloading = page.locator("[role=row][data-key^='list:']");
  await expect(downloading).toContainText("Fixture playlist");
  await downloading.click();
  await expect(details.getByRole("heading", { name: "Fixture playlist" })).toBeVisible();
  // Its task ended once it listed them, but one of its downloads still runs.
  await expect(details.getByText("4 of 5 videos · Downloading")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await find.fill("Fixture playlist");
  await expect(downloading).toBeVisible();
  await find.fill("");
  // Its last download done, the list's Downloading row is gone.
  await scenario.pull("unstall", "p001");
  await expect(downloading).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  await expect(details.getByRole("heading", { name: "Fixture playlist" })).toBeVisible();
  await expect(details.getByText(/^5 videos · Finished /)).toBeVisible();
});

// Bug: one link's downloads split across Downloading and In line showed
// as two rows each saying "1 item", as if each were the whole list.
test("a list's one row in Downloads says how many of its downloads are done, and its row in Done how many it holds, out of all the list has, while one still goes", async () => {
  const { page, scenario } = await journey(browser, "list-downloading");
  const rows = page
    .locator("[role=row][data-key^='list:']")
    .filter({ hasText: "Fixture playlist" });
  await expect(rows).toContainText("4 of 5 videos · Downloading");
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(rows).toContainText(/4 of 5 videos · Finished/);
  // Once the last is done, its row in Done holds them all.
  await scenario.pull("unstall", "p001");
  await expect(rows).toContainText(/5 videos · Finished/);
  await expect(rows).not.toContainText(/ of 5 /);
});

test("in Done, a list's row picked alone shows no bulk bar while a search hides it, and shows picked once the search is cleared", async () => {
  const { page, scenario } = await journey(browser, "list-downloading");
  const bar = page.getByRole("toolbar", { name: "Selected downloads" });
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await scenario.pull("unstall", "p001");
  // Its five downloads are under one row in Done.
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  const done = page
    .locator("[role=row][data-key^='list:']")
    .filter({ hasText: "Fixture playlist" });
  await expect(done).toContainText("5 videos");
  await done.click();
  await expect(bar).toHaveCount(0);
  await expect(details.getByRole("heading", { name: "Fixture playlist" })).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search Done by title or link" });
  await search.fill("no download is called this");
  await expect(done).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  await search.fill("");
  await expect(done).toContainText("5 videos");
  await expect(done).toHaveAttribute("aria-selected", "true");
});

test("a list's row says how many of its downloads need the user, which stand for themselves in Needs you under its name, and once no other is left its details say what they wait for and its row comes back when they go on", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  // Two of the playlist's videos only an account sees.
  await scenario.pull("edit-list", "playlist", "insert", "s001", "s002");
  await scenario.pull("stall", "p001");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/list/playlist" }],
          profile: "builtin.everything",
          choices: { entries: "all" },
        } as never);
      }),
    ),
  );
  const row = page.locator("[role=row][data-key^='list:']");
  await expect(row).toContainText("4 of 7 videos · Downloading · 2 need you");
  const needsYou = page.getByRole("rowgroup", { name: /^Needs you/ });
  await expect(needsYou).toContainText("2 downloads");
  await row.click();
  const details = page.getByRole("complementary", { name: /^Download details/ });
  await scenario.pull("unstall", "p001");
  await expect(row).toHaveCount(0);
  await expect(needsYou).toContainText("2 downloads · Fixture playlist");
  await expect(details.getByText(/^5 of 7 videos · Waiting for a sign-in/)).toBeVisible();
  await needsYou.getByRole("button", { name: "Show these downloads" }).click();
  await expect(
    needsYou
      .locator("[data-key]:not([data-key^='trouble:'])")
      .filter({ hasText: /Waiting for a sign-in.*· Fixture playlist/ }),
  ).toHaveCount(2);
  await scenario.pull("stall", "s001");
  await scenario.pull("sign-in", "someone");
  await expect(row).toContainText("6 of 7 videos · Downloading");
  await expect(needsYou).toHaveCount(0);
});

// Bug: a list's downloads stood in a row for each section, so none of them
// paused or cancelled the whole list.
test("a list's row pauses the whole list by its button, moving to Paused still picked, and resumes it; Cancel in its details cancels what is left of it and keeps what is done", async () => {
  const { page, scenario } = await journey(browser, "list-downloading");
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const inSection = (name: string) =>
    page.getByRole("rowgroup", { name: new RegExp(`^${name}`) }).locator("[data-key^='list:']");
  const row = page.locator("[role=row][data-key^='list:']");
  await row.click();
  await expect(inSection("Downloading")).toBeVisible();
  await row.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(inSection("Paused")).toContainText("4 of 5 videos · Paused");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(details.getByText("4 of 5 videos · Paused")).toBeVisible();
  // The resumed request starts at or before the scenario's stall at 1024
  // bytes, which meets only a request sending past it: stall it further on.
  await scenario.pull("stall", "p001", "2048");
  await row.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(row).toContainText("4 of 5 videos · Downloading");
  await details.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /^Cancel/ }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(row).toContainText("4 videos · Finished");
});

// Bug: an open list read what it still had to download and what it had done
// apart, so a video's row went as it finished and came back as another, and
// what the user had open or focused there went with it.
test("a video's row under its open list stays that row as the video finishes, its menu open, though the list's finished videos are read late", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  for (const id of ["p001", "p002"]) await scenario.pull("stall", id);
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/list/playlist" }],
          profile: "builtin.everything",
          choices: { entries: "all" },
        } as never);
      }),
    ),
  );
  const list = page.locator("[role=row][data-key^='list:']");
  await expect(list).toContainText("3 of 5 videos · Downloading");
  await list.getByRole("button", { name: "Show its downloads" }).click();
  const videos = page.locator("[role=row][data-key]:not([data-key^='list:'])");
  await expect(videos).toHaveCount(5);
  const row = videos.filter({ hasText: "Fixture p001" });
  const shown = (await row.elementHandle())!;
  await row.getByRole("button", { name: "More for Fixture p001" }).click();
  await expect(page.getByRole("menuitem", { name: "Pause", exact: true })).toBeVisible();
  // What the list has done is read by a watch of its own, kept back from here on.
  const done = core.holdWatch(
    (p) => p.includes('"listTask":false') && p.includes('"state":["done"]'),
  );
  await scenario.pull("unstall", "p001");
  await expect(row).toContainText("Finished");
  await expect(list).toContainText("4 of 5 videos · Downloading");
  await expect.poll(() => done.asked, { message: done.describe() }).toBeGreaterThan(0);
  await expect(page.getByRole("menuitem", { name: "Remove from list" })).toBeVisible();
  expect(await row.evaluate((e, was) => e === was, shown)).toBe(true);
});

// Bug: until a list's own record was read, its downloads had a row under
// another name, so a list clicked as Downloads opened lost its highlight and
// the focus went to the row beside it.
test("a list's row clicked before the list's own record is read stays picked, open and focused as the record comes", async () => {
  const { page } = await journey(browser, "list-downloading");
  const core = await routeCore(page);
  const nav = page.getByRole("navigation");
  const row = page.locator("[role=row][data-key^='list:']");
  await expect(row).toContainText("Fixture playlist");
  await nav.getByRole("button", { name: "Profiles" }).click();
  await expect(row).toHaveCount(0);
  // Downloads reads the record of a list that ended before the window opened by its id.
  const record = core.hold((p) => p.includes('"where":{"ids":['));
  await nav.getByRole("button", { name: /^Downloads/ }).click();
  await expect(row).toContainText("A list");
  await row.getByRole("button", { name: "Show its downloads" }).click();
  await row.click();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => record.asked, { message: record.describe() }).toBeGreaterThan(0);
  record.release();
  await expect(row).toContainText("4 of 5 videos · Downloading");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(row).toBeFocused();
  await expect(row.getByRole("button", { name: "Hide its downloads" })).toBeVisible();
});

/** Removes each list's own task, its downloads going on. */
const removeLists = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const { records }: any = yield* c.call("find", {
          of: { _tag: "task", where: {} },
        } as never);
        yield* c.call("remove", {
          batch: records.flatMap((r: any) => (r.downloads ? [{ ref: r.ref }] : [])),
        } as never);
      }),
    ),
  );

test("a list's downloads still share one row once the list itself is removed", async () => {
  const { page, scenario } = await journey(browser, "list-downloading");
  const row = page.locator("[role=row][data-key^='list:']");
  await expect(row).toContainText("Fixture playlist");
  await removeLists(scenario.data);
  await expect(row).toContainText("A list");
  await expect(row).toContainText("1 download");
});

// A removed list has no record to wait for, though the lists' records are read
// again as another list comes and as Downloads is shown.
test("a removed list's row stays picked and focused as another list is added, and when clicked as Downloads is shown again", async () => {
  const { page, scenario } = await journey(browser, "list-downloading");
  const core = await routeCore(page);
  const nav = page.getByRole("navigation");
  const row = page.locator("[role=row][data-key^='list:']");
  await expect(row).toContainText("Fixture playlist");
  await removeLists(scenario.data);
  // Its own row in each section, unlike a list's one row.
  const removed = page.locator("[role=row][data-key^='list:downloading:']");
  await expect(removed).toHaveCount(1);
  await removed.click();
  const added = core.hold((p) => p.includes('"where":{"ids":['));
  await scenario.pull("stall", "b001");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/list/uncounted" }],
          profile: "builtin.everything",
          choices: { entries: "all" },
        } as never);
      }),
    ),
  );
  await expect(row).toHaveCount(2);
  const ids = await row.evaluateAll((rows) =>
    rows.map((r) => (r as HTMLElement).dataset["key"]!.split(":").at(-1)!),
  );
  await expect
    .poll(() => core.requests().some((p) => ids.every((id) => p.includes(id))))
    .toBe(true);
  await expect(removed).toHaveAttribute("aria-selected", "true");
  await expect(removed).toBeFocused();
  added.release();
  await nav.getByRole("button", { name: "Profiles" }).click();
  await expect(row).toHaveCount(0);
  const shown = core.holdWatch((p) => p.includes('"where":{"ids":['));
  await nav.getByRole("button", { name: /^Downloads/ }).click();
  await removed.click();
  await expect.poll(() => shown.asked, { message: shown.describe() }).toBeGreaterThan(0);
  shown.release();
  await core.answered();
  await expect(removed).toHaveAttribute("aria-selected", "true");
  await expect(removed).toBeFocused();
});

// Bug: Cancel over several downloads in a list's details ran without
// asking, though its row's asks, and once the list was removed, its
// downloads' rows read "A list".
test("Cancel over a list's downloads in its details asks first, Remove from list last there; removed, its rows and its downloads' details still name the list", async () => {
  const { page } = await journey(browser, "list-two-downloading");
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const downloading = page.locator("[role=row][data-key^='list:']");
  await downloading.click();
  await expect(details.getByRole("heading", { name: "Fixture playlist" })).toBeVisible();
  const foot = details.locator("footer");
  await foot.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /^Cancel 2/ }).click();
  const asked = page.getByRole("dialog");
  await expect(asked).toBeVisible();
  await asked.getByRole("button", { name: "Keep" }).click();
  await expect(asked).toHaveCount(0);
  await expect(details.getByRole("heading", { name: "Fixture playlist" })).toBeVisible();
  await expect(downloading).toContainText("of 5 videos");
  await foot.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem").last()).toHaveText("Remove from list");
  await page.getByRole("menuitem", { name: "Remove from list" }).click();
  await expect(details).toHaveCount(0);
  await expect(downloading).toHaveCount(1);
  await expect(downloading).toContainText("Fixture playlist");
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  const done = page.locator("[role=row][data-key^='list:']").filter({ hasText: "Finished" });
  await expect(done).toContainText("Fixture playlist");
  await done.getByRole("button", { name: "Show its downloads" }).click();
  const row = page.locator("[role=row][data-key]").filter({ hasText: "Fixture p003" });
  const item = await openDetails(page, row);
  await expect(item.getByText("Item 3 of Fixture playlist")).toBeVisible();
});

test("a download from a list names that list and its place in it in its details", async () => {
  const { page } = await journey(browser, "list-downloading");
  const row = page.locator("[role=row][data-key]").filter({ hasText: "Fixture p002" });
  // Its done downloads are under the list's row in Done, closed.
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await page
    .locator("[role=row][data-key^='list:']")
    .filter({ hasText: "Fixture playlist" })
    .filter({ hasText: "Finished" })
    .getByRole("button", { name: "Show its downloads" })
    .click();
  const details = await openDetails(page, row);
  await expect(details.getByRole("heading", { name: "Fixture p002" })).toBeVisible();
  await expect(details.getByText("Item 2 of Fixture playlist")).toBeVisible();
});

test("a download added without starting says in its Why this pick? which profile a choice comes from, by its name", async () => {
  const { page: p } = await journey(browser, "fresh");
  await pasteLinks(p, subtitledLink);
  await p.getByRole("button", { name: "Download", exact: true, disabled: false }).waitFor();
  await p.getByRole("button", { name: "More ways: Download" }).click();
  await p
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  await p.locator("[role=row][data-key]").filter({ hasText: "subtitled" }).click();
  const details = p.getByRole("complementary", { name: /^Download details/ });
  await details.getByRole("tab", { name: "Choices" }).click();
  await details.getByRole("button", { name: "Why this pick?" }).click();
  await expect(p.locator("[data-slot=popover-content]")).toContainText(
    "Highest quality: 1080p, from 1080p video",
  );
});

// The sections the question's headings name, with their icons, are the ones the popover's
// headings name for the same parts: a subtitle track is not a raw "subtitle".
test("a download's Why this pick? names its picture, sound and subtitle tracks as the question's sections, each with its icon", async () => {
  const { page: p } = await journey(browser, "fresh");
  await pasteLinks(p, subtitledLink);
  await p.getByRole("button", { name: "Download", exact: true, disabled: false }).waitFor();
  await p.getByRole("button", { name: "More ways: Download" }).click();
  await p
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  await p.locator("[role=row][data-key]").filter({ hasText: "subtitled" }).click();
  const details = p.getByRole("complementary", { name: /^Download details/ });
  await details.getByRole("tab", { name: "Choices" }).click();
  await details.getByRole("button", { name: "Change for this download…" }).click();
  // Subtitles as separate files, on: the plan then takes a track.
  const editor = p.locator("aside").last();
  await openAll(editor);
  await pick(rowOf(editor, "Subtitles as separate files"), "On");
  await editor.getByRole("button", { name: "Apply" }).click();
  await details.getByRole("button", { name: "Why this pick?" }).click();
  const why = p.locator("[data-slot=popover-content]");
  for (const [words, icon] of [
    ["Picture", "lucide-image"],
    ["Sound", "lucide-volume-2"],
    ["Subtitles", "lucide-captions"],
  ] as const)
    await expect(
      why.getByRole("heading", { name: new RegExp(`^${words}\\b`) }).locator(`svg.${icon}`),
    ).toBeVisible();
});

test("an answer taking a video another download in Downloads makes says Already in Downloads in the question, whose Show opens that copy and whose Download again makes a second", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  await expect(page.getByRole("button", { name: "Several links", exact: true })).toBeVisible();
  const video = "http://fixture.test/item/p001";
  // The downloads of the video, its list's left out.
  const copies = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
          return got.records.filter(
            (t: any) => t.input?.url?.startsWith(video) && t.state?.wait?._tag !== "question",
          ).length as number;
        }),
      ),
    );
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        yield* s.call("add", {
          inputs: [{ _tag: "link", url: video }],
          want: "paused",
        } as never);
      }),
    ),
  );
  await expect.poll(copies).toBe(1);
  await addAsking(scenario.data, `${video}?list=playlist`, { itemOrList: "ask" });
  const asking = page.locator("[role=row][data-key]").filter({ hasText: /Pick the video/ });
  // Answered with the video: the question says where its copy is, and stays open.
  const answered = async () => {
    const details = await openDetails(page, asking);
    await details.getByRole("radio", { name: "Just that video" }).check();
    await details.locator("footer").getByRole("button", { name: "Download", exact: true }).click();
    const said = details.getByRole("status").filter({ hasText: "Already in Downloads" });
    await expect(said).toBeVisible();
    return said;
  };
  await (await answered()).getByRole("button", { name: "Show the copy in Downloads" }).click();
  // That copy: the video, added paused on its own, so its pause reads as any pause.
  const copy = page.locator('[aria-label^="Download details"]');
  await expect(copy).toContainText(video);
  await expect(copy.getByText("Paused", { exact: true })).toBeVisible();
  expect(await copies()).toBe(1);
  await (await answered()).getByRole("button", { name: "Download again" }).click();
  await expect.poll(copies).toBe(2);
});

test("a change in a download's Choices that would download again a video another download in Downloads makes is not made and says so in a toast, whose Show opens that copy and whose Download again makes it all the same", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  await expect(page.getByRole("button", { name: "Several links", exact: true })).toBeVisible();
  const video = "http://fixture.test/item/p001";
  const tasks = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
          return got.records as ReadonlyArray<any>;
        }),
      ),
    );
  const add = (url: string, choices: Record<string, unknown>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          yield* c.call("add", {
            inputs: [{ _tag: "link", url }],
            choices,
            want: "paused",
          } as never);
        }),
      ),
    );
  await add(video, {});
  await add(`${video}?list=playlist`, { itemOrList: "list" });
  const listed = page.locator("[role=row][data-key]").filter({ hasText: /playlist/i });
  // Its Choices changed to take just the video, and applied: the toast that says it wasn't.
  const changed = async () => {
    const details = await openDetails(page, listed);
    await details.getByRole("tab", { name: "Choices" }).click();
    await details.getByRole("button", { name: "Change for this download…" }).click();
    await openAll(details);
    await details.getByRole("combobox", { name: /A video that's in a list/ }).click();
    await page.getByRole("option", { name: "Just that video" }).click();
    await details.getByRole("button", { name: "Apply" }).click();
    const toast = page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Not changed: that video is already in Downloads" });
    await expect(toast).toBeVisible();
    return toast;
  };
  const takesVideo = async () =>
    (await tasks()).filter(
      (t) => t.input?.url === `${video}?list=playlist` && t.spec?.choices?.itemOrList === "item",
    ).length;
  const toast = await changed();
  await toast.getByRole("button", { name: "Show" }).click();
  await expect(
    page.locator('[aria-label^="Download details"]').getByText(video, { exact: true }),
  ).toBeVisible();
  expect(await takesVideo()).toBe(0);
  // Show closes it, with a fade-out. Until it is off the page, Tab out of it goes back to what had
  // the focus before it, so the next walk by keys would go round and round.
  await expect(toast).toHaveCount(0, { timeout: SOON_MS });
  await (await changed()).getByRole("button", { name: "Download again" }).click();
  await expect.poll(takesVideo).toBe(1);
});

test("Apply in a download's Choices that the core refuses says why under the change and keeps it open, and applies it when pressed again", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  await expect(page.getByRole("button", { name: "Several links", exact: true })).toBeVisible();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/item/p001" }],
          want: "paused",
        } as never);
      }),
    ),
  );
  const details = await openDetails(page);
  await details.getByRole("tab", { name: "Choices" }).click();
  await details.getByRole("button", { name: "Change for this download…" }).click();
  await details.getByRole("combobox", { name: /Highest quality/ }).click();
  await page.getByRole("option").nth(1).click();
  // Hand-written on the refusal the contract's strict decode gives a value it doesn't accept.
  core.refuse((sent) => sent.startsWith('{"method":"edit"'), {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [
      {
        path: ["batch", 0, "patch", "choices", "quality.height"],
        code: "invalid",
        message: "Not a value this core accepts",
      },
    ],
  });
  const apply = details.getByRole("button", { name: "Apply" });
  await apply.click();
  await expect(details.getByRole("alert")).toContainText("Not a value this core accepts");
  await apply.click();
  await expect(apply).toHaveCount(0);
});

test("a download added to ask and paused opens its details on the paused status its row shows, not a Looking it up… spinner", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await expect(page.getByRole("button", { name: "Several links", exact: true })).toBeVisible();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        // Paused as it is added, so its look-up can never start before the pause lands.
        yield* s.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/item/q001" }],
          choices: { "*": "ask" },
          want: "paused",
        } as never);
      }),
    ),
  );
  const row = page.locator("[role=row][data-key]").first();
  // Alone in its add, it reads as any pause: there is no rest.
  await expect(row).toContainText("Paused");
  await expect(row).not.toContainText("added with it");
  await row.click();
  const details = page.getByRole("complementary", { name: "Download details" });
  await expect(details).toContainText("Paused");
  await expect(details.getByText("Looking it up…")).toHaveCount(0);
});

test("a download its add pauses, alone in that add, leads its details' footer with a plain Resume, its add's, the way past the pause, which resumes it, its own Pause and Start now on the arrow", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await expect(page.getByRole("button", { name: "Several links", exact: true })).toBeVisible();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        yield* s.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/item/q001" }],
          choices: { "*": "ask" },
          want: "paused",
        } as never);
      }),
    ),
  );
  const row = page.locator("[role=row][data-key]").first();
  await expect(row).toContainText("Paused");
  await row.click();
  const details = page.getByRole("complementary", { name: "Download details" });
  const foot = details.locator("footer");
  await expect(foot.getByRole("button").first()).toHaveText("Resume");
  await foot.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Start now", "Pause", "Cancel"]);
  await page.keyboard.press("Escape");
  await foot.getByRole("button").first().click();
  await expect(details).not.toContainText("Paused");
  await expect(row).not.toContainText("Paused");
});

test("a download added to ask while its site makes it wait keeps Looking it up… in its details, since Arroxy is still at that look-up, and offers Try now", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await expect(page.getByRole("button", { name: "Several links", exact: true })).toBeVisible();
  await scenario.pull("rate-limit", "on", "3600");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        yield* s.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/item/q001" }],
          choices: { "*": "ask" },
        } as never);
      }),
    ),
  );
  await page.locator("[role=row][data-key]").first().click();
  const details = page.getByRole("complementary", { name: "Download details" });
  await expect(details.locator("footer").getByRole("button", { name: "Try now" })).toBeVisible();
  await expect(details.getByText("Looking it up…")).toBeVisible();
});

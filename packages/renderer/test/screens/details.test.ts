// A download's details on a real core: what a user reads after adding it,
// and what they do there: a choice changed, a hold, a folder that failed, a
// question's answer and a whole list's buttons.
// Shows: choices, details, queue.
import path from "node:path";
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { deep } from "@arroxy/dev/scenarios/failedDownload";
import { journey, openDetails, pasteLinks, routeCore } from "./journey.ts";
import { act, offersOf, openAll, sectionOf } from "./rows.ts";
import { answer, picks } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const subtitledLink = "http://fixture.test/item/subtitled";

/**
 * Adds the fixture's subtitled video as the paste does and starts it; on a
 * core with no tools it fails with part of it downloaded. Returns its row and
 * its open Choices.
 */
async function addSubtitled(p: Page) {
  await pasteLinks(p, subtitledLink);
  await p.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  // Its confirmation, offering Pause, would cover the details' foot.
  await p.getByText("Started 1 download").waitFor();
  await p.getByRole("button", { name: "Dismiss" }).click();
  const row = p.locator("[role=row][data-key]").filter({ hasText: "subtitled" });
  await row.click();
  const details = p.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this)/,
  });
  await details.getByRole("tab", { name: "Choices" }).click();
  return { row, details };
}

test("Apply returns to Change with the new value under the old one, waiting on Retry, and the editor opened again has nothing to apply until a value is undone, which its section names while closed; Clear unsets it, focus going on to Change", async () => {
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
  await expect(editing).toContainText("Not applied yet · Automatic");
  await expect(details.locator("footer")).toContainText("1 change");
  await expect(details.getByRole("button", { name: "Apply" })).toBeEnabled();
  // Closed, the section names the change waiting for Apply.
  const all = sectionOf(details, "Basics");
  await all.click();
  await expect(all).toHaveAccessibleDescription(/Already downloaded/);
  await p.keyboard.press("Escape");
  await expect(change).toBeFocused();
  await details.getByRole("button", { name: "Clear Already downloaded" }).click();
  await expect(duplicates).toHaveText(/Skip if I have it.*Automatic/);
  await expect(change).toBeFocused();
});

// Bug: its row said Choose, with nothing to choose, and its details "Looking it up…"
// under the wait; a person added one video eight times and never signed in.
test("a pasted link held for a sign-in offers Sign in and See why on its row, its menu leading with Sign in too, and See why opens details that say what to do and what follows, with Sign in beside those words, and never that it is being looked up", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/members");
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  const row = page.locator("[role=row][data-key]").filter({ hasText: "Waiting for a sign-in" });
  await expect(row.getByRole("button")).toHaveText(["Sign in", "See why", ""]);
  // Its menu leads with the same way past.
  await row.click({ button: "right" });
  await expect(page.getByRole("menuitem").first()).toHaveText("Sign in");
  await page.keyboard.press("Escape");
  await row.getByRole("button", { name: "See why" }).click();
  const details = page.getByRole("complementary", { name: "Download details" });
  await expect(details).toContainText(
    /Sign in to Fixture site, and the download goes on by itself/,
  );
  await expect(details).not.toContainText("Looking");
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
  // Limit speed… is here while the question is open: its row is in the Choices, not shown yet.
  await expect(page.getByRole("menuitem")).toHaveText(["Start now", "Limit speed…", "Cancel"]);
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

test("a download's quality grid starts at the formats the quality rule picks; formats picked in it are its answer, each with what the grid showed of it, and read in its Choices as the grid words them, in one row of their own; its Download closes the details as its question goes, not when the core's answer comes, so they stay once opened again", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const core = await routeCore(page);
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
  const answer = core.hold((sent) => sent.startsWith('{"method":"edit"'));
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.locator("[role=row][data-key]").first()).not.toContainText(
    "Waiting for your choices",
  );
  await expect(details).toHaveCount(0);
  const again = await openDetails(page);
  await again.getByRole("tab", { name: "Choices" }).click();
  answer.release();
  await core.answered();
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

// Bug: a list's downloads stood in a row for each section, so none of them
// paused or cancelled the whole list.
test("a list's row pauses the whole list by its button, moving to Paused still picked, and resumes it; Cancel in its details cancels what is left of it and keeps what is done, which its row, opened and ticked, counts and Copy links copies without the list itself", async () => {
  const { page, scenario } = await journey(browser, "list-downloading");
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this)/,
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
  // What is done of it is one row, under the day it ended.
  await expect(row).toContainText("4 videos · Finished");
  await expect(inSection("Paused")).toHaveCount(0);
  await expect(inSection("Downloading")).toHaveCount(0);
  // Under it are the four done and the one cancelled.
  // Bug: ticked while open, it counted 6 for the 5, and copied its own link beside theirs.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await details.getByRole("button", { name: "Close" }).click();
  await expect(row).toHaveAttribute("aria-selected", "false");
  await row.getByRole("button", { name: "Show its downloads" }).click();
  await row.getByRole("checkbox").click();
  const bar = page.getByRole("toolbar", { name: "Selected downloads" });
  await expect(bar).toContainText("5 selected");
  await bar.getByRole("button", { name: "Copy links" }).click();
  await expect(page.getByText("Copied 5 links.")).toBeVisible();
  const links = (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/);
  expect(links.filter((l) => l.includes("/list/"))).toEqual([]);
  expect(new Set(links).size).toBe(5);
});

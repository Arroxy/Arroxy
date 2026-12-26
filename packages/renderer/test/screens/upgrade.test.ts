// The first start after old Arroxy on a real core: What's new asks before
// anything comes over, its Choose opens the question in the side pane
// beside the queue, and the answer brings only what is ticked.
// Shows: queue, upgrade.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey } from "./journey.ts";
import { openAccount, openRow } from "./oldArroxy.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** What the core holds of the old settings: the speed limit, the download folder set, and the names of the profiles a person made. */
const broughtOver = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const limit: any = yield* c.call("get", {
          ref: { _tag: "setting", key: "speed_limit" },
        } as never);
        const defaults: any = yield* c.call("get", { ref: { _tag: "defaults" } } as never);
        const found: any = yield* c.call("find", { of: { _tag: "profile", where: {} } } as never);
        return {
          limit: limit.spec.value,
          folder: defaults.spec.choices?.folder ?? "unset",
          made: found.records
            .filter((r: any) => r.builtIn === undefined)
            .map((r: any) => r.spec.name),
        };
      }),
    ),
  );

test("after an earlier Arroxy, What's new asks in place of Dismiss, above an empty list that still says how to add a link, its Choose opens the question beside the queue with every box ticked, and bringing only the network settings brings those alone, which the notice tells", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "upgrade");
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
  // The empty list under it still says how to add a link.
  await expect(p.getByText("Paste a link above to download it.")).toBeVisible();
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
  // Old Arroxy's "2M", as yt-dlp counts it.
  expect(await broughtOver(scenario.data)).toEqual({
    limit: 2 * 1024 * 1024,
    folder: "unset",
    made: [],
  });
});

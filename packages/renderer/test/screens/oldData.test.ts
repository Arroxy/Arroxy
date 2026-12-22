// Old downloads and Explore's sign-ins in the import's question, and how they
// went under the notice that tells it.
// Shows: upgrade, firstStart, queue, done, details.
import * as fs from "node:fs";
import * as path from "node:path";
import type { Browser, Page } from "playwright";
import { connect } from "@arroxy/client/node/connect";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore } from "./journey.ts";
import { openAccount } from "./oldArroxy.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// Hand-written in the contract's shape (`ImportDownloads`): this scenario's
// core has old sign-ins, and no old downloads list.
const downloads = (more: object) =>
  JSON.stringify({
    group: "old_downloads",
    changes: [],
    left: [],
    downloads: { state: "offered", finished: 214, unfinished: 3, unreadable: 1, ...more },
  });
const withDownloads = (frame: string) =>
  frame.replace(/\{"group":"explore_sign_ins"/, `${downloads({})},{"group":"explore_sign_ins"`);

// The captures of the window, when asked for: `CAPTURES=<folder>`.
const capture = async (page: Page, name: string) => {
  const folder = process.env["CAPTURES"];
  if (folder === undefined) return;
  fs.mkdirSync(folder, { recursive: true });
  const size = page.viewportSize()!;
  for (const [as, scheme, width] of [
    ["light", "light", size.width],
    ["dark", "dark", size.width],
    ["390", "light", 390],
  ] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: path.join(folder, `${name}-${as}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(size);
};

test("first start's import step lists old downloads and the sites whose sign-ins come over, each ticked with one line, one that has ended named as needing a new sign-in, and a site Arroxy knows no sign-in for never named", async () => {
  const { page: p } = await journey(browser, "first-start-upgrade-sign-ins", { shell: true });
  await routeCore(p, undefined, withDownloads);
  await expect(
    p.getByRole("checkbox", {
      name: "Sign-ins you made in Explore YouTube and other sites · Instagram: sign in again",
    }),
  ).toBeChecked();
  await expect(
    p.getByRole("checkbox", { name: "Your downloads 214 finished, 3 unfinished (paused)" }),
  ).toBeChecked();
  await expect(p.getByText("forum.test")).toHaveCount(0);
  await capture(p, "first-start");
});

// What the desktop app does once the sign-ins wait (packages/shell/src/oldSignIns.ts):
// Explore's jar with the cookies it took, then its word that they are in.
const copied = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "shell");
        const cookies = [
          { name: "SID", value: "invented", domain: ".youtube.com", path: "/", secure: true },
        ];
        for (const [ref, patch] of [
          [{ _tag: "signin", where: {} }, { push: { source: "explore", cookies } }],
          [{ _tag: "import" }, { signIns: { copied: true } }],
        ])
          yield* c.call("edit", { batch: [{ ref, patch }] } as never);
      }),
    ),
  );

test("someone who had turned Explore off finds the sign-ins unticked; ticked, the notice says they are coming, then in one line what came and which site needs signing in again, whose button opens it in Sites, with the rest behind Details", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "upgrade-sign-ins", { shell: true });
  await routeCore(p, undefined, (frame) =>
    frame.replace(/\{"group":"explore_sign_ins"/, '{"unticked":true,"group":"explore_sign_ins"'),
  );
  await p.getByRole("button", { name: "Choose what comes over…" }).click();
  const pane = p.locator("[data-pane]");
  const box = pane.getByRole("checkbox", { name: "Sign-ins you made in Explore" });
  await expect(box).not.toBeChecked();
  await expect(pane.getByRole("checkbox", { name: "6 profiles" })).toBeChecked();
  await a11y("The import's question with sign-ins");
  await capture(p, "pane");
  // The old theme and size stay behind, so the captures below are in the window's own.
  await pane.getByRole("checkbox", { name: /^Look, language/ }).uncheck();
  await box.check();
  await pane.getByRole("button", { name: "Bring over", exact: true }).click();
  await expect(pane).toHaveCount(0);
  await expect(
    p.getByText(/^Your settings came over\. Bringing over your sign-ins…/),
  ).toBeVisible();
  await copied(scenario.data);
  await expect(
    p.getByText("Your sign-ins and settings came over. Instagram needs a new sign-in.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(p.getByText(/^Not brought over: /)).toHaveCount(0);
  await capture(p, "notice");
  await openAccount(p);
  await expect(p.getByText("Sign-ins came over: YouTube", { exact: true })).toBeVisible();
  await expect(p.getByText(/^Not brought over: /)).toBeVisible();
  await a11y("The notice of what came over, with a site to sign in to again");
  await capture(p, "notice-details");
  await p.getByRole("button", { name: "Sign in to Instagram" }).click();
  await expect(p.getByRole("heading", { name: "Sites", exact: true })).toBeVisible();
  await expect(p.getByText("Instagram").first()).toBeVisible();
});

test("someone who answered before these could come over is asked for them alone, and may leave them behind", async () => {
  const { page: p } = await journey(browser, "upgrade-sign-ins", { shell: true });
  // As the core asks one who answered 1.0.0 (packages/core/src/old-data.ts): hand-written, since
  // no scenario has a database that release answered in.
  await routeCore(p, undefined, (frame) => {
    if (!frame.includes('"_tag":"import"') || !frame.includes('"profiles":[')) return frame;
    const f = JSON.parse(withDownloads(frame));
    const walk = (v: any): any =>
      Array.isArray(v)
        ? v.map(walk)
        : v === null || typeof v !== "object"
          ? v
          : v._tag === "import" && Array.isArray(v.groups)
            ? {
                ...v,
                second: true,
                profiles: [],
                left: [],
                groups: v.groups.filter((g: any) => g.downloads ?? g.signIns),
              }
            : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return `${JSON.stringify(walk(f))}\n`;
  });
  await p.getByRole("button", { name: "Choose what comes over…" }).click();
  const pane = p.locator("[data-pane]");
  await expect(
    pane.getByText("Your downloads and sign-ins can come over now too.", { exact: true }),
  ).toBeVisible();
  await expect(pane.getByRole("checkbox")).toHaveCount(2);
  await capture(p, "second");
  for (const box of await pane.getByRole("checkbox").all()) await box.uncheck();
  await pane.getByRole("button", { name: "Leave it behind", exact: true }).click();
  await expect(pane).toHaveCount(0);
});

// A real core over old Arroxy's own list, hand-written in 0.7.4's shape
// (dev/src/scenarios/upgrade.ts).
test("old downloads come over from the question to their places: the line says one file is gone, Done lists the finished, which its sidebar entry doesn't count as just finished, and the unfinished wait paused in Downloads", async () => {
  const { page: p } = await journey(browser, "upgrade-downloads");
  // What 1.0.0 kept as Done's last look when nothing had finished.
  await p.evaluate(() => localStorage.setItem("arroxy.done.seen", ""));
  await p.reload();
  await p.getByRole("button", { name: "Choose what comes over…" }).click();
  const pane = p.locator("[data-pane]");
  await expect(
    pane.getByRole("checkbox", { name: "Your downloads 3 finished, 3 unfinished (paused)" }),
  ).toBeChecked();
  await pane.getByRole("checkbox", { name: /^Look, language/ }).uncheck();
  await pane.getByRole("button", { name: "Bring over", exact: true }).click();
  await expect(
    p.getByText(/^Your downloads and settings came over\. The file of 1 download is gone\./),
  ).toBeVisible();
  await capture(p, "downloads");
  for (const title of ["A year in the orchard", "How tides work", "Evening concert, first half"])
    await expect(p.getByRole("row", { name: new RegExp(title) })).toContainText("Paused");
  await p.getByRole("navigation").getByRole("button", { name: "Done", exact: true }).click();
  for (const title of ["Harbour at dawn", "Turning a bowl on the lathe", "Walking the glacier"])
    await expect(p.getByText(title).first()).toBeVisible();
  await capture(p, "downloads-done");
});

test("a download that had failed in the earlier Arroxy says so in its details, with the reason in the window's words where Arroxy has them, else what the tool said, and one that was only unfinished says nothing", async () => {
  const { page: p, a11y } = await journey(browser, "old-downloads");
  const pane = p.locator("[data-pane]");
  for (const [title, why] of [
    ["How tides work", "unable to download video data: timed out"],
    ["Evening concert, first half", /country|region/],
    ["A year in the orchard", undefined],
  ] as const) {
    await p.getByText(title).first().click();
    await expect(pane.getByRole("heading", { name: title })).toBeVisible();
    const failed = pane.getByText("It failed in your earlier Arroxy", { exact: true });
    if (why === undefined) await expect(failed).toHaveCount(0);
    else {
      await expect(failed).toBeVisible();
      await expect(pane.getByText(why)).toBeVisible();
      await a11y(`the details of ${title}`);
      await capture(p, typeof why === "string" ? "failed-said" : "failed-reason");
    }
  }
});

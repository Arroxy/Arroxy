// Old downloads and Explore's sign-ins in the import's question, and how they
// went under the notice that tells it.
// Shows: done, queue, signins, upgrade.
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

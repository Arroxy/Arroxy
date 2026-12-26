// Explore's toolbar as a user downloads the page they are on, on a real core,
// in a window with a stand-in for the desktop app's shell (`shell.ts`).
// Shows: explore, profiles, queue, signins.
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, routeCore } from "./journey.ts";
import { answer, asked, hold, placedLast, release, toastOver, toastsOver } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const open = async () => (await journey(browser, "fresh", { shell: true })).page;
// Waits until the address bar reads `url`.
const at = (p: Page, url: string) =>
  p.waitForFunction(
    (u) => document.querySelector<HTMLInputElement>("input[name=address]")?.value === u,
    url,
  );
const openExplore = async (p: Page) => {
  await p.getByRole("button", { name: "Explore" }).first().click();
  await placedLast(p, "show");
  return p.getByRole("toolbar").first();
};
const visit = async (p: Page, url: string) => {
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill(url);
  await address.press("Enter");
};
// Shows the site's own page, the shell's, in place of the Arroxy view.
const original = async (p: Page) => {
  await p.getByRole("group", { name: "View" }).getByRole("button", { name: "Original" }).click();
  await placedLast(p, "show");
};

test("Explore's Home and profile menus show over the page though no picture of it comes, whether the wait never ends or the picture is refused, and the page is back once Escape closes them", async () => {
  const p = await open();
  const bar = await openExplore(p);
  const before = (await asked(p)).places.length;
  for (const shots of ["never", "refused"] as const) {
    await answer(p, { shots });
    for (const [name, menu, item] of [
      ["Home", p.getByRole("menu"), "menuitem"],
      [/^Profile: .*Switch profile$/, p.getByRole("dialog"), "button"],
    ] as const) {
      await bar.getByRole("button", { name }).click();
      await placedLast(p, "cover");
      // One a person can press: drawn, enabled and under nothing else.
      await menu.getByRole(item).first().click({ trial: true });
      await p.keyboard.press("Escape");
      await p.mouse.move(0, 0);
      await placedLast(p, "show");
    }
  }
  expect((await asked(p)).places.slice(before)).not.toContain("leave");
});

test("Download waits until Explore's sign-ins reach the core, adds the page once however often it is pressed, and shows it in Downloads, which the first one brings out beside the page; hidden, a toast over the page says it, never one in the window beneath it or the toolbar", async () => {
  const p = await open();
  const bar = await openExplore(p);
  await visit(p, "https://www.youtube.com/watch?v=one00000001");
  await at(p, "https://www.youtube.com/watch?v=one00000001");
  await original(p);
  await hold(p);
  const download = bar.getByRole("button", { name: "Download", exact: true });
  await download.dblclick();
  await bar.getByRole("button", { name: "Download", exact: true, disabled: true }).waitFor();
  expect((await asked(p)).verbs.filter((v) => v === "push")).toEqual(["push"]);
  // Nothing is added while the push is on its way.
  expect(await toastsOver(p)).toEqual([]);
  await release(p);
  // The first one brings out Downloads beside the page, whose new row says it, so no toast does.
  const panel = p.getByRole("complementary", { name: "Downloads" });
  await expect(panel.locator("[role=row][data-key]")).toHaveCount(1);
  expect(await toastsOver(p)).toEqual([]);
  // What a row opens shows in the panel, and the page stays.
  await panel.locator("[role=row][data-key]").click();
  await panel.getByRole("button", { name: /^Back/ }).click();
  await placedLast(p, "show");
  // Hidden, it stays so, and a toast over the page says what was added.
  await bar.getByRole("button", { name: "Hide Downloads" }).click();
  await visit(p, "https://www.youtube.com/watch?v=two00000002");
  await at(p, "https://www.youtube.com/watch?v=two00000002");
  await download.click();
  await toastOver(p, "Added 1 download");
  await expect(panel).toHaveCount(0);
  // The window's own toasts lie beneath the page. One that says only this leaves after 4 s, so the
  // check gives it less.
  await expect(p.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 1_000 });
  await expect(bar).not.toContainText("Added", { timeout: 1_000 });
});

// Bug: Download on a page of a video you have ended as a duplicate.
test("the toolbar's Download on a page of a video you have reads Download again and makes another copy", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { shell: true, everything: true });
  const link = "http://fixture.test/item/p001";
  // Each download's state, and whether it ended as a duplicate.
  const downloads = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
          // A look-up of the page waiting for its Download is none.
          return got.records
            .filter((t: any) => t.state.wait?._tag !== "looked_up")
            .map((t: any) => [t.state._tag, t.notices.some((n: any) => n.code === "duplicate")]);
        }),
      ),
    );
  const copies = (n: number) => Array.from({ length: n }, () => ["done", false]);
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: link }] } as never);
      }),
    ),
  );
  await expect.poll(downloads).toEqual(copies(1));
  const core = await routeCore(p);
  // The Watch screen's look-up waits for its answer, so the toolbar's Download is its own, not the screen's.
  const looking = core.hold((sent) => sent.includes('"holder":"watch"'));
  const bar = await openExplore(p);
  await visit(p, link);
  await at(p, link);
  await expect.poll(() => looking.asked).toBeGreaterThan(0);
  await bar.getByRole("button", { name: "Download again", exact: true }).click();
  await expect.poll(downloads).toEqual(copies(2));
});

test("a site's Sign in opens its page in Explore, saying which site to sign in to, and Sign in to another site opens Explore without it", async () => {
  const p = await open();
  await p.getByRole("button", { name: "Sites" }).first().click();
  const search = async () => {
    await p.getByRole("button", { name: "Sign in to a site…" }).click();
    return p.getByRole("dialog", { name: "Sign in to a site" });
  };
  await (
    await search()
  )
    .getByRole("listitem")
    .filter({ has: p.getByText("X", { exact: true }) })
    .getByRole("button", { name: "Sign in", exact: true })
    .click();
  await at(p, "https://x.com/");
  await p.getByText(/^Sign in to .* on this page/).waitFor();
  await p.getByRole("button", { name: "Back to Sites" }).click();
  // Leaving Explore hides the page and stops its sound.
  await placedLast(p, "leave");
  await (await search()).getByRole("button", { name: "Sign in to another site…" }).click();
  await placedLast(p, "show");
  await expect(p.getByText(/^Sign in to .* on this page/)).toHaveCount(0);
});

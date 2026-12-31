// First start on a real core: the wizard covers the window while the device's
// `welcome` notice stands, walks the steps the core lists, writes each choice
// when it changes, and ends with Start downloading, after which the queue shows
// and the wizard never returns.  A core where nothing reports (a dev core) lists
// four steps, the last of them what Arroxy is for; after old Arroxy, in Germany,
// the import comes first and the usage reports question is a step.  After an
// update that text is a page of its own over the window.
// Shows: firstStart, settings, upgrade.
import { connect } from "@arroxy/client/node/connect";
import { themeColours } from "@arroxy/client/themes";
import { Effect } from "effect";
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("a new user's first start walks language and look, downloads and while you work, writes each choice, can't skip what Arroxy is for, and ends in the queue for good; while nobody has read that, its page covers a window whose first start is over, over a reload too, until I understand", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "first-start");
  await expect(p.getByRole("heading", { name: "Welcome to Arroxy" })).toBeVisible();
  await expect(p.getByText("1 of 4")).toBeVisible();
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
  await expect(p.getByText("2 of 4")).toBeVisible();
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
  await expect(p.getByText("3 of 4")).toBeVisible();
  await expect(p.getByRole("switch", { name: "Open Arroxy when you log in" })).toBeVisible();
  await expect(p.getByRole("switch", { name: "Fill in links I copy" })).toBeChecked();
  await a11y("first start's while you work");

  // Skip the rest goes no further than what Arroxy is for, whose one button is the answer.
  await p.getByRole("button", { name: "Skip the rest" }).click();
  await expect(p.getByRole("heading", { name: "Before you start" })).toBeFocused();
  await expect(p.getByText("You are responsible for what you download")).toBeVisible();
  await a11y("what Arroxy is for");
  await expect(p.getByRole("button", { name: "Skip the rest" })).toHaveCount(0);
  await p.getByRole("button", { name: "Back" }).click();
  await p.getByRole("button", { name: "Next" }).click();
  await p.getByRole("button", { name: "I understand" }).click();

  await expect(p.getByRole("heading", { name: "You're set" })).toBeVisible();
  // The last step has nothing to press but its demonstration, which a person can't reach: its title takes focus.
  await expect(p.getByRole("heading", { name: "You're set" })).toBeFocused();
  await expect(p.getByText("Everything you chose is in Settings.")).toBeVisible();
  await a11y("first start's You're set");
  await p.getByRole("button", { name: /^Start downloading/ }).click();
  await expect(p.getByTestId("first-start")).toHaveCount(0);
  await expect(p.getByPlaceholder(/^Paste a link to nearly any file/)).toBeVisible();
  // The core holds that it ended: a new window of the same device starts in the queue.
  await p.reload();
  await expect(p.getByPlaceholder(/^Paste a link to nearly any file/)).toBeVisible();
  await expect(p.getByTestId("first-start")).toHaveCount(0);

  // Its first start over, a window nobody has read it for is covered by the page, as after an update.
  await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(scenario.data, "cli"), (c) =>
        c.call("edit", {
          batch: [{ ref: { _tag: "setting", key: "terms" }, patch: { value: null } }],
        } as never),
      ),
    ),
  );
  await expect(p.getByRole("heading", { name: "Before you start" })).toBeVisible();
  await p.reload();
  await expect(p.getByRole("heading", { name: "Before you start" })).toBeFocused();
  await a11y("what Arroxy is for, as a page of its own");
  await p.getByRole("button", { name: "I understand" }).click();
  await expect(p.getByPlaceholder(/^Paste a link to nearly any file/)).toBeVisible();

  // What the wizard wrote is what Settings shows.
  await p.getByRole("button", { name: "Settings" }).click();
  await expect(p.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();
  await expect(p.getByRole("radio", { name: "Ocean when light" })).toBeChecked();
  await expect(p.getByRole("radio", { name: "Ocean when dark" })).toBeChecked();
  // And what downloads take: one folder for all, and 720p.
  const taken = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const defaults: any = yield* c.call("get", { ref: { _tag: "defaults" } } as never);
        const devices: any = yield* c.call("find", { of: { _tag: "device", where: {} } } as never);
        return {
          folder: defaults.spec.choices.folder,
          profiles: devices.records.map((d: any) => d.spec.activeProfile),
        };
      }),
    ),
  );
  expect(taken.folder).toBe("downloads/Arroxy");
  expect(taken.profiles).toContain("builtin.720p");
});

test("Bring over leaves what is new, then the usage reports question, whose answer never takes its step away", async () => {
  const { page: p, a11y } = await journey(browser, "first-start-upgrade");
  await p.getByRole("button", { name: "Bring over" }).click();
  await expect(p.getByRole("heading", { name: "New in this Arroxy" })).toBeVisible();
  await expect(p.getByText("2 of 4")).toBeVisible();
  await a11y("first start's news");
  await p.getByRole("button", { name: "Next" }).click();
  await expect(p.getByRole("heading", { name: "Usage reports" })).toBeVisible();
  await p.getByRole("radio", { name: "Don't allow" }).click();
  await expect(p.getByRole("radio", { name: "Don't allow" })).toBeChecked();
  await expect(p.getByRole("heading", { name: "Usage reports" })).toBeVisible();
  await a11y("first start's usage reports");
  await p.getByRole("button", { name: "Next" }).click();
  await p.getByRole("button", { name: "I understand" }).click();
  await expect(p.getByRole("heading", { name: "You're set" })).toBeVisible();
  await expect(p.getByText(/^Your settings came over\./)).toBeVisible();
  await a11y("an upgrade's You're set");
  await p.getByRole("button", { name: "Details", exact: true }).click();
  // The folder reads under the home the core serves, as `~/…`.
  await expect(p.getByText(/^Downloads still go to ~[\\/]Movies[\\/]Arroxy$/)).toBeVisible();
  // The answer reached the core: its question no longer waits in Downloads.
  await expect(p.getByText("The usage reports question waits in Downloads.")).toHaveCount(0);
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

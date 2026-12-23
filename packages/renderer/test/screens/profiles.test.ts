// Profiles on a real core, as a user renames, reorders and resets one.
// Shows: choices, profiles, settings.
import type { Browser, Locator, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { allChoices, editPane, journey, openInProfiles, routeCore, tabTo } from "./journey.ts";
import { expect, expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const profiles = async (p: Page) => {
  await p.getByRole("button", { name: "Profiles" }).first().click();
  return p.getByRole("group", { name: "Profiles" });
};
/** The profiles of the group named `name` in the Profiles list, while it is open. */
const group = (list: Locator, name: string) => list.getByRole("listbox", { name, exact: true });
/** A group's header in the Profiles list: the button that opens or closes it. */
const header = (p: Page, name: string) =>
  p
    .getByRole("group", { name: "Profiles" })
    .locator("button[aria-expanded]")
    .filter({ hasText: new RegExp(`^${name}\\d+$`) });
// Renames the shown profile as a user does: a click on its heading, the new name, Enter.
const rename = async (p: Page, to: string) => {
  await p.getByRole("heading", { level: 2 }).getByRole("button").click();
  const name = p.getByRole("textbox", { name: "Profile name" });
  await name.fill(to);
  await name.press("Enter");
};

/** Opens the folded groups of the profile editor named `titles`, each a chevron button; a group that sets a choice is open already. */
const unfold = async (p: Page, ...titles: ReadonlyArray<string>) => {
  for (const title of titles) {
    // By the title its text starts with: a group's summary names its rows, such as Sound tracks.
    const fold = p.locator("[data-slot=collapsible-trigger]", { hasText: new RegExp(`^${title}`) });
    if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
    await expect(fold).toHaveAttribute("aria-expanded", "true");
  }
};

test("Profiles shows on a core that sends no profiles, listing none and saying so", async () => {
  const { page: p } = await journey(browser, "fresh");
  // Every watch's profile records dropped on their way to the window. A core sends the next
  // chunk of a watch only once the window acked the last, so a chunk the filter leaves empty
  // (a core sends none, and under load it sends the records in a chunk of their own) is not
  // forwarded, and the core is acked in the window's place.
  await p.routeWebSocket(/\/core\/socket/, (ws) => {
    const core = ws.connectToServer();
    ws.onMessage((m) => core.send(m));
    core.onMessage((m) => {
      const lines = String(m)
        .split("\n")
        .filter((l) => l !== "")
        .flatMap((l) => {
          const f = JSON.parse(l) as {
            _tag?: string;
            requestId?: unknown;
            values?: ReadonlyArray<unknown>;
          };
          if (f._tag !== "Chunk" || !f.values) return [l];
          const values = f.values.filter(
            (e) => (e as { record?: { _tag?: string } }).record?._tag !== "profile",
          );
          if (values.length > 0 || f.values.length === 0) return [JSON.stringify({ ...f, values })];
          core.send(`${JSON.stringify({ _tag: "Ack", requestId: f.requestId })}\n`);
          return [];
        });
      if (lines.length > 0) ws.send(lines.map((l) => `${l}\n`).join(""));
    });
  });
  await p.reload();
  const list = await profiles(p);
  await expect(p.getByText("No profiles yet.")).toBeVisible();
  await expect(list.getByRole("option")).toHaveCount(0);
});

test("a renamed built-in offers Use Arroxy's name beside its heading, which brings that name back, its rows name it by Arroxy's name, and focus returns to the heading", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await rename(p, "asdsad");
  const heading = p.getByRole("heading", { level: 2 });
  await heading.filter({ hasText: "asdsad" }).waitFor();
  await expectFocus(p, heading.getByRole("button"), "the heading, after Enter");
  expect(await p.getByText(/Built into asdsad|Use asdsad/).count()).toBe(0);
  expect(await p.getByText("Built into 1080p video").count()).toBeGreaterThan(0);
  await a11y("a renamed built-in profile");
  await p.getByRole("button", { name: "Use Arroxy's name: 1080p video" }).click();
  await heading.filter({ hasText: "1080p video" }).waitFor();
  expect(await p.getByRole("button", { name: /Use Arroxy's name/ }).count()).toBe(0);
  await expectFocus(p, heading.getByRole("button"), "the heading, after ↺");
});

test("renaming types into a field that holds the name as shown: Escape restores it, a built-in's own name or an empty one brings Arroxy's name back, and Enter or leaving the field saves", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  const heading = p.getByRole("heading", { level: 2 });
  const edit = async () => {
    await heading.getByRole("button").click();
    return p.getByRole("textbox", { name: "Profile name" });
  };
  let field = await edit();
  await expect(field).toHaveValue("1080p video");
  await a11y("the profile's name being renamed");
  await field.fill("typed then dropped");
  await field.press("Escape");
  await expect(heading.locator("bdi")).toHaveText("1080p video");
  expect(await p.getByRole("button", { name: /Use Arroxy's name/ }).count()).toBe(0);
  // Leaving the field saves, and the field then holds the new name.
  field = await edit();
  await field.fill("Mine");
  await p.getByText("The best picture up to 1080p, in whatever format the site serves.").click();
  await expect(heading.locator("bdi")).toHaveText("Mine");
  field = await edit();
  await expect(field).toHaveValue("Mine");
  await field.fill("1080p video");
  await field.press("Enter");
  await expect(heading.locator("bdi")).toHaveText("1080p video");
  await expect(p.getByRole("button", { name: /Use Arroxy's name/ })).toHaveCount(0);
  field = await edit();
  await field.fill("Mine again");
  await field.press("Enter");
  await expect(heading.locator("bdi")).toHaveText("Mine again");
  field = await edit();
  await field.fill("");
  await field.press("Enter");
  await expect(heading.locator("bdi")).toHaveText("1080p video");
});

test("a profile's heading has an icon button, whose grid of twelve icons marks the current one and saves the one clicked, a built-in's included", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await p.getByRole("button", { name: "Icon: Video. Change the icon" }).click();
  const grid = p.getByRole("dialog", { name: "Icons" });
  await expect(grid.getByRole("button")).toHaveCount(12);
  await expect(grid.getByRole("button", { pressed: true })).toHaveAccessibleName("Video");
  await a11y("the icon picker");
  await grid.getByRole("button", { name: "Music" }).click();
  await expect(grid).toHaveCount(0);
  const changed = p.getByRole("button", { name: "Icon: Music. Change the icon" });
  await expect(changed).toBeVisible();
  await expectFocus(p, changed, "the icon's tile, after the grid closes");
  // The core holds it: a new window reads the same, and the profile's own row wears it.
  await p.reload();
  await (await profiles(p)).getByRole("option", { name: /^1080p video/ }).click();
  await expect(p.getByRole("button", { name: "Icon: Music. Change the icon" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Icon: Video. Change the icon" })).toHaveCount(0);
});

test("an icon the core doesn't save, as the profile changed elsewhere before the click, says why in a toast and leaves the icon as it was", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  const core = await routeCore(p);
  await (await profiles(p)).getByRole("option", { name: /^1080p video/ }).click();
  // Changed from the command line, which this window hasn't heard of yet.
  const records = core.holdRecord(
    (r) => (r as { ref?: { _tag?: unknown } }).ref?._tag === "profile",
  );
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "profile", key: "builtin.1080p" }, patch: { name: "Mine" } }],
        } as never);
      }),
    ),
  );
  await p.getByRole("button", { name: "Icon: Video. Change the icon" }).click();
  await p.getByRole("dialog", { name: "Icons" }).getByRole("button", { name: "Music" }).click();
  await expect(p.locator("[data-sonner-toast]")).toContainText("Not saved");
  await expect(p.getByRole("button", { name: "Icon: Video. Change the icon" })).toBeVisible();
  records.release();
});

test("a built-in's row offers Follow your defaults, which reads Follows your defaults with Back to built in beside it, and Back to built in brings the built-in's value back", async () => {
  const { page: p } = await journey(browser, "fresh", { width: 1280, height: 1000 });
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  const row = p.locator('[data-found="Highest quality"]');
  await expect(row).toContainText("Built into 1080p video");
  await row.getByRole("button", { name: "Follow your defaults" }).click();
  await expect(row).toContainText("Follows your defaults");
  await expect(row.getByRole("button", { name: "Follow your defaults" })).toHaveCount(0);
  // The core holds it: a new window reads the same.
  await p.reload();
  await (await profiles(p)).getByRole("option", { name: /^1080p video/ }).click();
  await expect(row).toContainText("Follows your defaults");
  // A link with its words showing, not only the undo button's label.
  await expect(row.getByRole("button", { name: "Back to built in" })).toHaveText(
    "Back to built in",
  );
  await row.getByRole("button", { name: "Back to built in" }).click();
  await expect(row).toContainText("Built into 1080p video");
  await expect(row.getByRole("button", { name: "Follow your defaults" })).toBeVisible();
  await p.reload();
  await (await profiles(p)).getByRole("option", { name: /^1080p video/ }).click();
  await expect(row).toContainText("Built into 1080p video");
});

test("a built-in's row offers Make this your default, which gives your defaults its value and leaves the row following them; a row the built-in leaves Automatic has none", async () => {
  const { page: p } = await journey(browser, "fresh", { width: 1280, height: 1000 });
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  const row = p.locator('[data-found="Highest quality"]');
  const make = row.getByRole("button", { name: "Make 1080p your default" });
  await expect(make).toBeVisible();
  // A link: plain until it is pointed at.
  await expect(make).toHaveCSS("text-decoration-line", "none");
  await make.hover();
  await expect(make).toHaveCSS("text-decoration-line", "underline");
  const subtitles = p.locator('[data-found="Subtitle languages"]');
  await expect(subtitles).toContainText("Automatic");
  await expect(subtitles.getByRole("button", { name: /^Make .* your default$/ })).toHaveCount(0);
  await row.getByRole("button", { name: "Make 1080p your default" }).click();
  // Your defaults hold 1080p now, and the profile gives way to them.
  await expect(row).toContainText("Follows your defaults: 1080p");
  await expect(make).toHaveCount(0);
  await expect(p.getByText("Saved to your defaults")).toBeVisible();
  await p.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toContainText("Built into 1080p video");
  await expect(make).toBeVisible();
});

test("a built-in's row whose value is No limit offers Make this your default, naming no value", async () => {
  const { page: p } = await journey(browser, "fresh", { width: 1280, height: 1000 });
  const list = await profiles(p);
  await list.getByRole("option", { name: /^Best quality/ }).click();
  const row = p.locator('[data-found="Highest quality"]');
  await expect(row.getByRole("button", { name: "Make this your default" })).toBeVisible();
});

test("a built-in profile's rows name their source in the colour of its layer, with a stripe, under a legend that keys the colours to the layers, whose rule is a hint; a value you set takes the profile's, and one that follows your defaults theirs", async () => {
  const { page: p } = await journey(browser, "fresh", { width: 1280, height: 1000 });
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  // A layer's colour is its DESIGN.md token, drawn on whatever sets it.
  const colour = (variable: string) =>
    p.evaluate((v) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${v})`;
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    }, variable);
  const row = (choice: string) => p.locator(`[data-found="${choice}"]`);
  const source = (choice: string, words: RegExp) => row(choice).getByText(words).first();
  const quality = row("Highest quality");
  await expect(quality).toContainText("Built into 1080p video");
  // The legend's layers, lowest first, each in its colour.
  const legend = p
    .locator("div")
    .filter({ hasText: /^Automatic.*Your changes to it \(editing\)/ })
    .last();
  for (const [words, variable] of [
    ["Automatic", "--muted-foreground"],
    ["Your defaults", "--layer-defaults"],
    ["Built into the profile", "--layer-builtin"],
    ["Your changes to it (editing)", "--layer-profile"],
  ] as const)
    await expect(legend.getByText(words, { exact: true })).toHaveCSS(
      "color",
      await colour(variable),
    );
  // A built-in's own value is fuchsia; what nothing sets is Automatic's grey.
  await expect(source("Highest quality", /^Built into/)).toHaveCSS(
    "color",
    await colour("--layer-builtin"),
  );
  await expect(quality).toHaveCSS("border-inline-start-color", await colour("--layer-builtin"));
  await expect(quality.getByRole("combobox", { name: "Highest quality" })).toHaveCSS(
    "color",
    await colour("--layer-builtin"),
  );
  // Automatic's stripe is clear, so the rows a layer sets stand out.
  await expect(row("Subtitle languages")).toHaveCSS(
    "border-inline-start-color",
    "rgba(0, 0, 0, 0)",
  );
  await expect(source("Subtitle languages", /^Automatic/)).toHaveCSS(
    "color",
    await colour("--muted-foreground"),
  );
  // The rule is one tab stop away, in a hint that opens as keyboard focus reaches it.
  const rule = p.getByRole("button", {
    name: "Each one can set a choice; the last one that sets it wins.",
  });
  await rule.focus();
  await p.keyboard.press("Shift+Tab");
  await p.keyboard.press("Tab");
  await expect(rule).toBeFocused();
  await expect(p.locator("[data-slot=tooltip-content][data-open]")).toContainText(
    "the last one that sets it wins",
  );
  // A value you set is your change to the profile, in violet, not the built-in's fuchsia.
  await quality.getByRole("combobox", { name: "Highest quality" }).click();
  await p.getByRole("option", { name: "720p", exact: true }).click();
  await expect(source("Highest quality", /^Replaces/)).toHaveCSS(
    "color",
    await colour("--layer-profile"),
  );
  await expect(quality).toHaveCSS("border-inline-start-color", await colour("--layer-profile"));
  await expect(quality.getByRole("img", { name: "Changed here" })).toHaveCSS(
    "background-color",
    await colour("--layer-profile"),
  );
  await quality.getByRole("button", { name: "Undo the change to Highest quality" }).click();
  // A value given way to your defaults takes the defaults' colour.
  await quality.getByRole("button", { name: "Make 1080p your default" }).click();
  await expect(quality).toContainText("Follows your defaults: 1080p");
  await expect(source("Highest quality", /^Follows/)).toHaveCSS(
    "color",
    await colour("--layer-defaults"),
  );
});

test("Escape in the name's field takes the edit back and returns to the heading", async () => {
  const { page: p } = await journey(browser, "fresh");
  await profiles(p);
  const heading = p.getByRole("heading", { level: 2 });
  const before = (await heading.textContent())!;
  await heading.getByRole("button").focus();
  await p.keyboard.press("Enter");
  const name = p.getByRole("textbox", { name: "Profile name" });
  await name.fill("not kept");
  await name.press("Escape");
  await expectFocus(p, heading.getByRole("button"), "the heading");
  expect(await heading.textContent()).toBe(before);
});

test("in less room, Profiles lists the profiles alone: arrows move without opening one, Enter or a click opens it as a page, and Escape or Back returns to its row", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const list = await profiles(p);
  await p.setViewportSize({ width: 480, height: 700 });
  const heading = p.getByRole("heading", { level: 2 });
  await expect(heading).toHaveCount(0);
  await list.locator("[aria-selected=true]").focus();
  await p.keyboard.press("ArrowDown");
  // The row focus reached is not picked, so its page doesn't open.
  const reached = list.locator("[role=option][aria-selected=false]:focus");
  await expect(reached).toHaveCount(1);
  const second = list.locator(`[data-key="${await reached.getAttribute("data-key")}"]`);
  await expect(heading).toHaveCount(0);
  const reachedText = await second.innerText();
  await p.keyboard.press("Enter");
  // The page is named for the profile the reached row lists, not the one picked before.
  const page = p.getByRole("region").filter({ has: heading });
  await expectFocus(p, page, "the profile's page");
  const named = (await heading.innerText()).trim();
  expect(named).not.toBe("");
  expect(reachedText).toContain(named);
  await expect(page).toHaveAccessibleName(named);
  await expect(list).toBeHidden();
  await a11y("a profile as a page over the list");
  await p.keyboard.press("Escape");
  await expectFocus(p, second, "the row the page opened from");
  await expect(heading).toHaveCount(0);
  await second.click();
  await page.getByRole("button", { name: "Back to Profiles" }).click();
  await expectFocus(p, second, "the row, after Back");
  await expect(heading).toHaveCount(0);
});

test("a half-made rename, and focus on it, stay while the profile moves between beside the list and a page over it", async () => {
  const { page: p } = await journey(browser, "fresh", { width: 1100, height: 700 });
  await profiles(p);
  await p.getByRole("heading", { level: 2 }).getByRole("button").click();
  const name = p.getByRole("textbox", { name: "Profile name" });
  const list = p.getByRole("group", { name: "Profiles" });
  const back = p.getByRole("button", { name: "Back to Profiles" });
  await name.fill("half made");
  for (const width of [480, 1100]) {
    await p.setViewportSize({ width, height: 700 });
    // Wait for the room's own form first: a page over the list at 480, beside it at 1100.
    if (width === 480) {
      await expect(back).toBeVisible();
      await expect(list).toBeHidden();
    } else {
      await expect(back).toHaveCount(0);
      await expect(list).toBeVisible();
    }
    await expect(name, `at ${width}`).toHaveValue("half made");
    await expectFocus(p, name, `the name's field at ${width}`);
  }
});

test("Move up and Move down keep the profile's menu open, move it within its group, and each greys out at its group's end, past the deleted and hidden ones listed", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  const tvs = group(list, "For TVs");
  await tvs.getByRole("option", { name: /^720p for TVs/ }).click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  const up = p.getByRole("menuitem", { name: "Move up" });
  const down = p.getByRole("menuitem", { name: "Move down" });
  // From the keyboard: Enter on Move up, then on Move down, the menu still open.
  await up.focus();
  await p.keyboard.press("Enter");
  await tvs.getByRole("option").first().filter({ hasText: "720p for TVs" }).waitFor();
  // First in its group, though Video's profiles are listed above it.
  expect(await up.getAttribute("aria-disabled")).toBe("true");
  await down.focus();
  await p.keyboard.press("Enter");
  await tvs.getByRole("option").nth(1).filter({ hasText: "720p for TVs" }).waitFor();
  // And by mouse, still in the same menu.
  await up.click();
  await tvs.getByRole("option").first().filter({ hasText: "720p for TVs" }).waitFor();
  expect(await p.getByRole("menu").isVisible()).toBe(true);
  expect(await down.getAttribute("aria-disabled")).not.toBe("true");
  // Video's last profile in use can't go further down, though its hidden ones listed after it could be stepped past.
  await p.keyboard.press("Escape");
  const video = group(list, "Video");
  await expect(video.getByRole("option").last().getByRole("img", { name: "Hidden" })).toBeVisible();
  await video.getByRole("option", { name: /^AV1 video/ }).click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  expect(await down.getAttribute("aria-disabled")).toBe("true");
  expect(await up.getAttribute("aria-disabled")).not.toBe("true");
});

test("Move to group lists the groups, the profile's own picked, and moves the profile under the one picked", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const list = await profiles(p);
  await group(list, "Video")
    .getByRole("option", { name: /^480p video/ })
    .click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Move to group" }).click();
  const groups = p.getByRole("menuitemradio");
  await expect(groups).toHaveText(["Video", "For TVs", "Other", "Yours"]);
  await expect(p.getByRole("menuitemradio", { checked: true })).toHaveText("Video");
  await expect(p.getByRole("menuitem", { name: "New group…" })).toBeVisible();
  await a11y("a profile's Move to group");
  await p.getByRole("menuitemradio", { name: "For TVs" }).click();
  await group(list, "For TVs")
    .getByRole("option", { name: /^480p video/ })
    .waitFor();
  await expect(group(list, "Video").getByRole("option", { name: /^480p video/ })).toHaveCount(0);
  await expect(header(p, "For TVs")).toContainText("4");
  // The core holds it: a new window reads the same.
  await p.reload();
  await group(await profiles(p), "For TVs")
    .getByRole("option", { name: /^480p video/ })
    .waitFor();
});

test("in a right-to-left window, the left arrow key opens Move to group and the right arrow key closes it", async () => {
  const { page: p } = await journey(browser, "fresh", { locale: "ar-XB" });
  const list = await profiles(p);
  await list
    .getByRole("option", { name: /480p video/ })
    .first()
    .click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  const trigger = p.getByRole("menuitem", { name: "Move to group" });
  await trigger.focus();
  await p.keyboard.press("ArrowLeft");
  const groups = p.getByRole("menuitemradio");
  await expect(groups.first()).toBeFocused();
  await p.keyboard.press("ArrowRight");
  await expect(groups).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("New group in the list's foot is named in place, and a profile dragged onto its header goes into it, one dragged onto that profile's row goes before it there", async () => {
  const { page: p, a11y } = await journey(browser, "fresh", { width: 1280, height: 1000 });
  const list = await profiles(p);
  await p.getByRole("button", { name: "New group" }).click();
  const name = p.getByRole("textbox", { name: "Group name" });
  await expect(name).toBeFocused();
  // The core names it; the field holds that name, picked, for typing over.
  await expect(name).toHaveValue("New group");
  await a11y("a new group being named");
  await name.fill("Phone");
  await name.press("Enter");
  const phone = header(p, "Phone");
  await expect(phone).toContainText("0");
  await expect(phone).toBeFocused();
  // Onto the header: the profile goes into the group.
  await group(list, "Video")
    .getByRole("option", { name: /^720p video/ })
    .dragTo(phone);
  await group(list, "Phone")
    .getByRole("option", { name: /^720p video/ })
    .waitFor();
  await expect(phone).toContainText("1");
  // Onto a row of another group: into that group, in that row's place.
  await group(list, "Video")
    .getByRole("option", { name: /^1080p video/ })
    .dragTo(group(list, "Phone").getByRole("option", { name: /^720p video/ }));
  await expect(group(list, "Phone").getByRole("option")).toHaveText([
    /^1080p video/,
    /^720p video/,
  ]);
  await expect(group(list, "Video").getByRole("option", { name: /^1080p video/ })).toHaveCount(0);
});

test("a group is renamed in place from a double-click on its header or its menu's Rename: Enter saves, Escape takes the edit back, a name another group has is refused with why, and an empty name gives a starting group Arroxy's name back", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  await profiles(p);
  const name = p.getByRole("textbox", { name: "Group name" });
  await header(p, "Other").dblclick();
  await expect(name).toHaveValue("Other");
  await name.fill("Sound");
  await name.press("Enter");
  await expect(header(p, "Sound")).toBeFocused();
  await header(p, "Sound").hover();
  await p.getByRole("button", { name: "More for Sound" }).click();
  await expect(p.getByRole("menuitem")).toHaveText(["Rename", "Move group up", "Move group down"]);
  await a11y("a starting group's menu");
  await p.getByRole("menuitem", { name: "Rename" }).click();
  await expect(name).toBeFocused();
  await name.fill("not kept");
  await name.press("Escape");
  await expect(header(p, "Sound")).toBeFocused();
  await header(p, "Sound").dblclick();
  await name.fill("video");
  await name.press("Enter");
  await expect(p.getByText("Another group is named video")).toBeVisible();
  await expect(header(p, "Sound")).toBeVisible();
  await header(p, "Sound").dblclick();
  await name.fill("");
  await name.press("Enter");
  await expect(header(p, "Other")).toBeVisible();
});

test("a group of the user's own moves up from its menu, and Ungroup puts its profiles back in the groups they start in, with an Undo that brings the group and its profiles back", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await group(list, "For TVs")
    .getByRole("option", { name: /^720p for TVs/ })
    .click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Move to group" }).click();
  await p.getByRole("menuitem", { name: "New group…" }).click();
  const name = p.getByRole("textbox", { name: "Group name" });
  await expect(name).toBeFocused();
  await name.fill("Kids");
  await name.press("Enter");
  await group(list, "Kids")
    .getByRole("option", { name: /^720p for TVs/ })
    .waitFor();
  const heads = list.locator("button[aria-expanded]").filter({ hasText: /\d$/ });
  await expect(heads).toHaveText([/^Video/, /^For TVs/, /^Other/, /^Yours/, /^Kids/]);
  await header(p, "Kids").hover();
  await p.getByRole("button", { name: "More for Kids" }).click();
  await expect(p.getByRole("menuitem", { name: "Move group down" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await p.getByRole("menuitem", { name: "Move group up" }).click();
  await expect(heads).toHaveText([/^Video/, /^For TVs/, /^Other/, /^Kids/, /^Yours/]);
  await p.getByRole("menuitem", { name: "Ungroup" }).click();
  await expect(heads).toHaveText([/^Video/, /^For TVs/, /^Other/, /^Yours/]);
  await group(list, "For TVs")
    .getByRole("option", { name: /^720p for TVs/ })
    .waitFor();
  await expect(p.getByText("Ungrouped Kids")).toBeVisible();
  await p.getByRole("button", { name: "Undo" }).click();
  await expect(heads).toHaveText([/^Video/, /^For TVs/, /^Other/, /^Kids/, /^Yours/]);
  await group(list, "Kids")
    .getByRole("option", { name: /^720p for TVs/ })
    .waitFor();
});

test("a closed group shows its header alone, an empty one counts 0, and a closed group stays closed after a reload", async () => {
  const { page: p } = await journey(browser, "fresh");
  let list = await profiles(p);
  await expect(header(p, "Yours")).toContainText("0");
  await expect(header(p, "Video")).toHaveAccessibleName("Video 9");
  await expect(group(list, "Yours")).toHaveCount(0);
  await expect(header(p, "For TVs")).toHaveAttribute("aria-expanded", "true");
  await header(p, "For TVs").click();
  await expect(header(p, "For TVs")).toHaveAttribute("aria-expanded", "false");
  await expect(header(p, "For TVs")).toContainText("3");
  await expect(group(list, "For TVs")).toHaveCount(0);
  await p.reload();
  list = await profiles(p);
  await expect(header(p, "For TVs")).toHaveAttribute("aria-expanded", "false");
  await expect(group(list, "For TVs")).toHaveCount(0);
  await group(list, "Video").getByRole("option").first().waitFor();
  await header(p, "For TVs").click();
  await group(list, "For TVs")
    .getByRole("option", { name: /^720p for TVs/ })
    .waitFor();
});

test("under the pointer a profile's row shows a grip with the grab cursor in its icon's place, and a hidden profile's row none", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  const row = group(list, "Video").getByRole("option", { name: /^720p video/ });
  const grip = row.locator("[data-grip]");
  await expect(grip).toBeHidden();
  await row.hover();
  await expect(grip).toBeVisible();
  await expect(grip).toHaveCSS("cursor", "grab");
  await expect(row.locator("svg")).toHaveCount(2);
  await expect(row.locator("svg").nth(1)).toBeHidden();
  const hidden = group(list, "Video").getByRole("option", { name: /^240p video/ });
  await hidden.hover();
  await expect(hidden.getByRole("img", { name: "Hidden" })).toBeVisible();
  await expect(hidden.locator("[data-grip]")).toHaveCount(0);
});

test("a built-in's menu lists what applies to the whole profile, never Make this your default, which the core offers once per choice", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Duplicate" }).waitFor();
  expect(await p.getByRole("menuitem", { name: "Make this your default" }).count()).toBe(0);
});

test("clearing your own profile's name keeps it, and says the core didn't take an empty one", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Duplicate" }).click();
  const copy = list.getByRole("option", { name: /^1080p video \(copy\)/ });
  await copy.and(list.getByRole("option", { selected: true })).waitFor();
  await rename(p, "");
  await expect(p.getByText("Not settable here")).toBeVisible();
  await expect(p.getByRole("heading", { level: 2 }).locator("bdi")).toHaveText(
    "1080p video (copy)",
  );
});

test("a deleted profile stays in the list marked Deleted, since Show deleted and hidden profiles starts on, leaves it once that is turned off, and Restore brings it back", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Duplicate" }).click();
  // The contract's profile_copy names it "{profile} (copy)".
  const copy = list.getByRole("option", { name: /^1080p video \(copy\)/ });
  await copy.and(list.getByRole("option", { selected: true })).waitFor();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Delete" }).click();
  await copy.getByRole("img", { name: "Deleted" }).waitFor();
  const shows = p.getByRole("switch", { name: "Show deleted and hidden profiles" });
  await expect(shows).toBeChecked();
  // Another profile picked, the deleted one stays listed.
  await list
    .getByRole("option")
    .filter({ hasText: /^1080p video$/ })
    .click();
  await expect(copy.getByRole("img", { name: "Deleted" })).toBeVisible();
  await shows.click();
  await copy.waitFor({ state: "detached" });
  await shows.click();
  await copy.getByRole("img", { name: "Deleted" }).click();
  await p.getByRole("button", { name: "Restore", exact: true }).click();
  await copy.getByRole("img", { name: "Deleted" }).waitFor({ state: "detached" });
  await shows.click();
  await list
    .getByRole("option")
    .filter({ hasText: /^1080p video$/ })
    .click();
  expect(await copy.count()).toBe(1);
});

test("a new device starts on 1080p video; after Use for new downloads on another profile, hiding that profile puts the device back on 1080p video, and the hidden one stays listed, marked Hidden; a row's hint names its marks to a keyboard user", async () => {
  const { page: p } = await journey(browser, "fresh");
  const usesStart = async () => {
    await p.getByRole("button", { name: "Downloads" }).first().click();
    await p
      .getByRole("textbox", { name: "Links to download" })
      .fill("http://fixture.test/item/q001");
    await p.getByRole("button", { name: /^Profile: 1080p video/ }).waitFor();
  };
  await usesStart();
  let list = await profiles(p);
  const inUse = list.getByRole("img", { name: "Used for new downloads" });
  await expect(
    list
      .getByRole("option", { name: /^1080p video/ })
      .getByRole("img", { name: "Used for new downloads" }),
  ).toHaveCount(1);
  await list.getByRole("option", { name: /^720p video/ }).click();
  const using = list.getByRole("option", { selected: true });
  const name = (await using.locator("bdi").textContent())!;
  // The name's column: the heading, then what it is and whether new downloads use it.
  const header = p.locator("h2").locator("xpath=../..");
  await expect(header).not.toContainText("Used for new downloads");
  // In the header, only while the profile isn't in use.
  const use = p.getByRole("button", { name: "Use for new downloads" });
  await use.click();
  await using.getByRole("img", { name: "Used for new downloads" }).waitFor();
  await expect(header).toContainText("Used for new downloads");
  await expect(use).toHaveCount(0);
  // The list is one tab stop, on the row shown.
  await tabTo(p, using, "the profile shown");
  await expect(p.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    "Used for new downloads",
  );
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Hide" }).click();
  await using.getByRole("img", { name: "Hidden" }).waitFor();
  await usesStart();
  list = await profiles(p);
  await list.getByRole("option", { selected: true }).waitFor();
  await expect(inUse).toHaveCount(1);
  await expect(
    list
      .getByRole("option", { name: /^1080p video/ })
      .getByRole("img", { name: "Used for new downloads" }),
  ).toHaveCount(1);
  // Listed, marked Hidden: the list shows deleted and hidden profiles from the start.
  await expect(
    list
      .getByRole("option")
      .filter({ has: p.locator("bdi", { hasText: new RegExp(`^${name}$`) }) })
      .getByRole("img", { name: "Hidden" }),
  ).toBeVisible();
});

test("a yes/no choice is Automatic, On or Off: Off after On stays the user's own, and Automatic gives the row back", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await unfold(p, "Subtitles");
  const row = p.locator("[data-found='Subtitles inside the video file']");
  const part = (name: string | RegExp) => row.getByRole("button", { name, exact: true });
  const source = row.locator('[id^="source-"]');
  const own = row.getByRole("img", { name: "Changed here" });
  await part("On").click();
  await own.waitFor();
  // From the keyboard: the arrow moves to Off, Space picks it.
  await part("On").focus();
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("Space");
  await p.waitForFunction(
    (el) => el?.getAttribute("aria-pressed") === "true",
    await part("Off").elementHandle(),
  );
  expect(await own.count()).toBe(1);
  expect(await source.textContent()).toMatch(/^Replaces Automatic/);
  await part(/^Automatic/).click();
  await own.waitFor({ state: "detached" });
  expect(await source.textContent()).toMatch(/^Automatic/);
});

test("a profile's choices on the Profiles page are the everyday ones, then the rest folded by group, with no Show all options", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await expect(p.locator('[data-found="Highest quality"]')).toBeVisible();
  await expect(p.getByRole("button", { name: /^Show all options/ })).toHaveCount(0);
  const library = p.locator("[data-slot=collapsible-trigger]", { hasText: "Library" });
  await expect(library).toHaveAttribute("aria-expanded", "false");
  await library.click();
  await expect(library).toHaveAttribute("aria-expanded", "true");
});

test("a section of choices a person opened or closed is so for every profile and in your defaults, over a restart too, while one never touched is open where the profile sets something in it", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const choices = { "quality.codec": "h264", "container.video": "mp4" };
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "profile" }, patch: { new: true, name: "Mine", choices } }],
        } as never);
      }),
    ),
  );
  const section = (title: string) =>
    p.locator("[data-slot=collapsible-trigger]", { hasText: new RegExp(`^${title}`) });
  const expanded = (title: string, is: boolean) =>
    expect(section(title)).toHaveAttribute("aria-expanded", String(is));
  const pick = async (name: RegExp) => {
    await (await profiles(p)).getByRole("option", { name }).click();
    await section("Library").waitFor();
  };
  await pick(/^1080p video/);
  await expanded("Picture", false);
  await section("Picture").click();
  // Mine sets the picture's codec and the file's type.
  await pick(/^Mine/);
  await expanded("Picture", true);
  await expanded("File types", true);
  await section("File types").click();
  await pick(/^1080p video/);
  await expanded("Picture", true);
  await expanded("File types", false);

  await p.reload();
  await pick(/^Mine/);
  await expanded("Picture", true);
  await expanded("File types", false);
  await p.getByRole("button", { name: "Settings", exact: true }).click();
  await p.getByRole("option", { name: "Downloads" }).click();
  await expanded("Picture", true);
  await expanded("Library", false);
});

test("a link to a choice opens its section of your defaults, closed before, and the section stays closed in Settings and in every profile", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "defaults" }, patch: { choices: { libraryType: "music" } } }],
        } as never);
      }),
    ),
  );
  const library = (within: Locator | Page) =>
    within.locator("[data-slot=collapsible-trigger]:visible", { hasText: /^Library/ });
  const settings = async () => {
    await p.getByRole("button", { name: "Settings", exact: true }).click();
    await p.getByRole("option", { name: "Downloads" }).click();
  };
  await settings();
  await expect(library(p)).toHaveAttribute("aria-expanded", "true");
  await library(p).click();
  await expect(library(p)).toHaveAttribute("aria-expanded", "false");

  await p.getByRole("button", { name: "Downloads" }).first().click();
  await p.getByRole("textbox", { name: "Links to download" }).fill("http://fixture.test/item/q001");
  await allChoices(p);
  const mine = p.locator("[data-pane]");
  await library(mine).click();
  await mine
    .locator('[data-found="Library type"]')
    .getByRole("button", { name: "Edit your defaults" })
    .click();
  const defaults = editPane(p);
  await expect(library(defaults)).toHaveAttribute("aria-expanded", "true");
  await expect(defaults.getByRole("combobox", { name: "Library type" })).toBeVisible();
  await defaults.getByRole("button", { name: "Done" }).click();
  await settings();
  await expect(library(p)).toHaveAttribute("aria-expanded", "false");
  await (await profiles(p)).getByRole("option", { name: /^1080p video/ }).click();
  await expect(library(p)).toHaveAttribute("aria-expanded", "false");
});

// The two editors that write a layer of choices as each change is made.
const editors = [
  {
    name: "a profile's",
    narrowed: true,
    open: async (p: Page) => {
      const list = await profiles(p);
      await list.getByRole("option", { name: /^1080p video/ }).click();
      // The rest of its choices is folded by group, as the defaults' is.
      await unfold(p, "Where files go", "Subtitles");
    },
  },
  {
    name: "the defaults'",
    narrowed: false,
    open: async (p: Page) => {
      await p.getByRole("button", { name: "Settings" }).first().click();
      await p
        .getByRole("listbox", { name: "Settings sections" })
        .getByRole("option", { name: "Downloads" })
        .click();
      // The rest of the defaults is folded by group, a group that sets a choice open.
      for (const title of ["Where files go", "Subtitles"]) {
        const fold = p.locator("[data-defaults] [data-slot=collapsible-trigger]", {
          hasText: title,
        });
        if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
        await expect(fold).toHaveAttribute("aria-expanded", "true");
      }
    },
  },
];

test.each(editors)(
  "$name file name the core refuses stays in its field with the core's reason, a choice changed meanwhile is saved, and a name it takes is saved in its place",
  async ({ name, open }) => {
    const { page: p, a11y } = await journey(browser, "fresh");
    await open(p);
    const row = p.locator('[data-found="File name pattern"]');
    const field = row.getByRole("textbox", { name: "File name pattern" });
    const embed = p
      .locator("[data-found='Subtitles inside the video file']")
      .getByRole("button", { name: "Off", exact: true });
    await field.fill("{artist}");
    await expect(row.getByText("the file name names neither {title} nor {id}")).toBeVisible();
    await expect(field).toHaveValue("{artist}");
    await a11y(`${name} file name the core refuses`);

    await embed.click();
    await expect(embed).toHaveAttribute("aria-pressed", "true");
    await field.fill("{title} {artist}");
    await expect(row.getByText(/names neither/)).toHaveCount(0);
    // Saved: a new window reads both from the core.
    await p.reload();
    await open(p);
    await expect(field).toHaveValue("{title} {artist}");
    await expect(embed).toHaveAttribute("aria-pressed", "true");
  },
);

test.each(editors)(
  "$name editor groups Picture, Sound and File types apart, each row under its users' name with no File formats group, and AI-upscaled pictures set to allow reads back after a reload",
  async ({ open, narrowed }) => {
    const { page: p } = await journey(browser, "fresh");
    await open(p);
    await unfold(p, "Picture", "Sound", "File types");
    await expect(
      p.locator("[data-slot=collapsible-trigger]", { hasText: "File formats" }),
    ).toHaveCount(0);
    const rows = (group: string) =>
      p
        .getByRole("region", { name: group, exact: true })
        .locator("[data-found]")
        .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["found"]));
    // Convert's rows show only under a codec Convert makes, which neither editor has.
    expect(await rows("Picture")).toEqual([
      "Highest frame rate",
      "HDR",
      "Video codec",
      "AI-upscaled pictures",
    ]);
    expect(await rows("Sound")).toEqual([
      "Sound quality",
      "Sound channels",
      "Bitrate when converting",
    ]);
    // A profile that makes video shows only what can act on it; your defaults, every profile's
    // layer beneath, show every choice.
    expect(await rows("File types")).toEqual(
      narrowed
        ? ["Video file type"]
        : ["Video file type", "Audio file type", "Image file type", "Document file type"],
    );

    const upscaled = p.getByRole("combobox", { name: "AI-upscaled pictures" });
    await upscaled.click();
    await p.getByRole("option", { name: /^An AI-upscaled stream may be picked/ }).click();
    await expect(upscaled).toHaveText(/An AI-upscaled stream may be picked/);
    await p.reload();
    await open(p);
    await unfold(p, "Picture");
    await expect(upscaled).toHaveText(/An AI-upscaled stream may be picked/);
  },
);

// Built-in 1080p video's own layer as the core holds it, read as a user's agent does.
const layer1080 = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "profile", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{
            readonly builtIn?: string;
            readonly layer?: Readonly<Record<string, { readonly value?: unknown }>>;
          }>;
        };
        return found.records.find((r) => r.builtIn === "1080p")!.layer ?? {};
      }),
    ),
  );

test("a profile's Playlists and channels has a row for every entry filter: a length of at most 10:00 and two channel tabs set there read back after a reload, a length that isn't one says what to type, and Languages is picked from a searchable list of every language, two of them read back after a reload", async () => {
  const {
    page: p,
    scenario,
    a11y,
  } = await journey(browser, "fresh", { width: 1280, height: 1000 });
  const open = async () => {
    await (await profiles(p)).getByRole("option", { name: /^1080p video/ }).click();
    await unfold(p, "Playlists and channels");
  };
  await open();
  const group = p.getByRole("region", { name: "Playlists and channels", exact: true });
  expect(
    await group
      .locator("[data-found]")
      .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["found"])),
  ).toEqual([
    "Which items",
    "How many",
    "Order",
    "Already downloaded",
    "Place in the list",
    "Title contains",
    "Live streams",
    "Length",
    "Date",
    "Views",
    "Channel tabs",
    "Parts to keep",
    "Size",
    "Languages",
  ]);
  const most = group.getByRole("textbox", { name: "Length: At most" });
  await most.fill("10:");
  await expect(group.getByText("Type a length, such as 1:30 or 1:02:00")).toBeVisible();
  await expect(most).toHaveAttribute("aria-invalid", "true");
  await most.fill("10:00");
  await expect(group.getByText("Type a length, such as 1:30 or 1:02:00")).toHaveCount(0);
  await expect(group.locator('[data-found="Length"]')).toContainText("Replaces Automatic");
  // Automatic's tabs depend on the list a link names: none is ticked until the profile sets its own.
  const tab = (name: string) =>
    group.getByRole("group", { name: "Channel tabs" }).getByRole("checkbox", { name });
  await expect(
    group.getByRole("group", { name: "Channel tabs" }).getByRole("checkbox", { checked: true }),
  ).toHaveCount(0);
  await tab("Videos").click();
  await tab("Shorts").click();
  await expect(tab("Videos")).toBeChecked();
  await expect(tab("Shorts")).toBeChecked();
  // Every part kept while nothing sets it.
  await expect(
    group.getByRole("group", { name: "Parts to keep" }).getByRole("checkbox", { checked: false }),
  ).toHaveCount(0);
  const languages = group.locator('[data-found="Languages"]');
  const pick = (name: string) => languages.getByRole("checkbox", { name, exact: true });
  // The window's own language first, then the rest by name.
  await expect(languages.getByRole("checkbox").first()).toHaveAccessibleName("English");
  await languages.getByRole("searchbox", { name: "Search languages" }).fill("ukr");
  await expect(languages.getByRole("checkbox")).toHaveCount(1);
  await pick("Ukrainian").click();
  await languages.getByRole("searchbox", { name: "Search languages" }).fill("xyzzy");
  await expect(languages.getByText("No language matches.")).toBeVisible();
  await languages.getByRole("searchbox", { name: "Search languages" }).fill("german");
  await pick("German").click();
  await a11y("a profile's Playlists and channels, with a length and channel tabs set");
  await expect
    .poll(async () => {
      const l = await layer1080(scenario.data);
      return [l["filter.duration"]?.value, l["filter.tab"]?.value, l["filter.language"]?.value];
    })
    .toEqual([{ max: 600_000 }, ["videos", "shorts"], ["uk", "de"]]);
  await p.reload();
  await open();
  await expect(most).toHaveValue("10:00");
  await expect(group.getByRole("textbox", { name: "Length: At least" })).toHaveValue("");
  await expect(tab("Videos")).toBeChecked();
  await expect(tab("Shorts")).toBeChecked();
  await expect(tab("Past live streams")).not.toBeChecked();
  await expect(pick("Ukrainian")).toBeChecked();
  await expect(pick("German")).toBeChecked();
  await expect(pick("French")).not.toBeChecked();
  // Unticking the last language unsets the filter: a list of none would keep no track that has a language.
  await pick("Ukrainian").click();
  await pick("German").click();
  await expect
    .poll(async () => (await layer1080(scenario.data))["filter.language"])
    .toBeUndefined();
});

test("a profile lists the folder names of its own library type, each edited with the file name's field buttons, which start an empty one from the field alone, as typing does: General's List folder, Music's Album folder once it is Music, and a folder name it sets stays, with its Undo, after its library type changes", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await unfold(p, "Where files go", "Library");
  const where = p.getByRole("region", { name: "Where files go" });
  const listFolder = where.getByRole("textbox", { name: "List folder" });
  const album = where.getByRole("textbox", { name: "Album folder" });
  await expect(listFolder).toBeVisible();
  await expect(album).toHaveCount(0);
  await expect(
    p.locator('[data-found="List folder"]').getByRole("group", {
      name: "Fields you can put in the name",
    }),
  ).toBeVisible();

  const type = p.getByRole("combobox", { name: "Library type" });
  await type.click();
  await p.getByRole("option", { name: "Music" }).click();
  await expect(album).toBeVisible();
  await expect(listFolder).toHaveCount(0);
  await p
    .locator('[data-found="Album folder"]')
    .getByRole("button", { name: "album", exact: true })
    .click();
  // Not added to the placeholder's folder name, which empty would use.
  await expect(album).toHaveValue("{album}");
  await a11y("a Music profile's Album folder, set");

  // General names no album, yet the value stays the profile's: shown, so it can be undone.
  await type.click();
  await p.getByRole("option", { name: "Automatic", exact: false }).first().click();
  await expect(listFolder).toBeVisible();
  await expect(album).toHaveValue(/\{album\}/);
  await where.getByRole("button", { name: "Undo the change to Album folder" }).click();
  await expect(album).toHaveCount(0);
});

// Sets a built-in profile's choices as a user's agent does, through the contract.
const setChoices = (data: string, builtIn: string, choices: Record<string, unknown>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const page = (yield* s.call("find", { of: { _tag: "profile", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly builtIn?: string }>;
        };
        const ref = page.records.find((r) => r.builtIn === builtIn)!.ref;
        yield* s.call("edit", { batch: [{ ref, patch: { choices } }] } as never);
      }),
    ),
  );

// Sets the user's defaults' choices as a user's agent does, through the contract.
const setDefaults = (data: string, choices: Record<string, unknown>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        yield* s.call("edit", {
          batch: [{ ref: { _tag: "defaults" }, patch: { choices } }],
        } as never);
      }),
    ),
  );

test("a profile that makes one kind shows only the choices that can act on it, names the values it keeps for other kinds, and shows them on request; one that makes everything shows every choice, each saying which kinds it acts on", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  await setChoices(scenario.data, "audio", { "quality.codec": "av1" });
  const list = await profiles(p);
  const picture = p.locator("[data-slot=collapsible-trigger]", { hasText: /^Picture/ });
  await list.getByRole("option", { name: /^Audio only/ }).click();
  await expect(p.getByRole("heading", { level: 2, name: "Audio only" })).toBeVisible();
  await expect(p.getByText("Video codec is kept for other kinds of download.")).toBeVisible();
  await expect(picture).toHaveCount(0);
  await p.getByRole("button", { name: "Show", exact: true }).click();
  await expect(picture).toHaveCount(1);
  await p.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(picture).toHaveCount(0);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await expect(picture).toHaveCount(1);
  await expect(p.getByText(/kept for other kinds of download/)).toHaveCount(0);
  // A choice of one kind carries no line saying where it acts: the profile's kind says it.
  await expect(p.getByText(/^Acts when a download is /)).toHaveCount(0);
  await list.getByRole("option", { name: /^Everything/ }).click();
  await expect(picture).toHaveCount(1);
  // Everything holds every choice, each saying which kinds of download it acts on.
  await unfold(p, "Picture", "Sound");
  await expect(
    p.locator("[data-found='Video codec']").getByText("Acts when a download is Video"),
  ).toBeVisible();
  await expect(
    p
      .locator("[data-found='Sound quality']")
      .getByText("Acts when a download is Video or Audio only"),
  ).toBeVisible();
});

test("a profile shows SponsorBlock's mode as the layers beneath set it, and its segment types once it marks the segments, a box for each type ticked as the layers beneath say; ticks save the profile's own whole list, and Undo gives the inherited ticks back; set to Ask, it reads Ask with no boxes", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  await setDefaults(scenario.data, { "sponsorBlock.categories": ["intro", "outro"] });
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await unfold(p, "SponsorBlock");
  const group = p.getByRole("region", { name: "SponsorBlock" });
  const types = group.getByRole("group", { name: "Sponsor segment types" });
  const box = (name: string) => types.getByRole("checkbox", { name, exact: true });
  const row = p.locator("[data-found='Sponsor segment types']");
  const own = row.getByRole("img", { name: "Changed here" });
  const mode = async (to: string) => {
    await group.getByRole("combobox", { name: "Sponsor segments" }).click();
    await p.getByRole("option", { name: to, exact: true }).click();
    await expect(p.getByRole("option", { name: to, exact: true })).toHaveCount(0);
  };
  // Segments left in, as shipped, have no types to pick.
  await expect(group.getByRole("combobox", { name: "Sponsor segments" })).toContainText("Leave in");
  await expect(row).toHaveCount(0);
  await mode("Mark as chapters");
  await expect(row).toBeVisible();
  await mode("Leave in");
  await expect(row).toHaveCount(0);
  await mode("Mark as chapters");
  // The types the user's defaults beneath the profile set.
  await expect(types.locator("label")).toHaveText([
    "Sponsors",
    "Intros",
    "Outros",
    "Self-promotion",
    "Off-topic music",
    "Previews",
    "Filler",
  ]);
  await expect(box("Intros")).toBeChecked();
  await expect(box("Outros")).toBeChecked();
  await expect(box("Sponsors")).not.toBeChecked();
  await expect(box("Self-promotion")).not.toBeChecked();
  await expect(own).toHaveCount(0);
  await box("Sponsors").click();
  await expect(own).toBeVisible();
  await box("Outros").click();
  await expect(box("Outros")).not.toBeChecked();
  await a11y("a profile's sponsor segment types, set");
  // Saved: a new window reads them from the core.
  await p.reload();
  await (await profiles(p)).getByRole("option", { name: /^1080p video/ }).click();
  await unfold(p, "SponsorBlock");
  // The whole list: Outros, unticked, stays so over the defaults' tick.
  await expect(box("Sponsors")).toBeChecked();
  await expect(box("Intros")).toBeChecked();
  await expect(box("Outros")).not.toBeChecked();
  await expect(box("Self-promotion")).not.toBeChecked();
  await row.getByRole("button", { name: "Undo the change to Sponsor segment types" }).click();
  await expect(own).toHaveCount(0);
  await expect(box("Intros")).toBeChecked();
  await expect(box("Outros")).toBeChecked();
  await expect(box("Sponsors")).not.toBeChecked();
  // Asked, the types are no list yet: words, not boxes that would read as none.
  await setChoices(scenario.data, "1080p", { "sponsorBlock.categories": "ask" });
  await expect(own).toBeVisible();
  await expect(row).toContainText("Ask");
  await expect(row.getByRole("checkbox")).toHaveCount(0);
});

const tipOpen = (p: Page) => p.locator("[data-slot=tooltip-content][data-open]");

/** The profile picker open on a device with changed built-ins, and a profile that sets nothing. */
async function pickerOpen() {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  const patch = (builtIn: string, change: Record<string, unknown>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* connect(scenario.data, "cli");
          const found = (yield* s.call("find", {
            of: { _tag: "profile", where: {} },
          } as never)) as {
            readonly records: ReadonlyArray<{ readonly ref: unknown; readonly builtIn?: string }>;
          };
          const ref = found.records.find((r) => r.builtIn === builtIn)!.ref;
          yield* s.call("edit", { batch: [{ ref, patch: change }] } as never);
        }),
      ),
    );
  await patch("720p", { icon: "classes" });
  await patch("480p", { icon: "archive" });
  await patch("1440p", { choices: { "quality.height": 1000 } });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        yield* s.call("edit", {
          batch: [{ ref: { _tag: "profile" }, patch: { name: "Plain", choices: {} } }],
        } as never);
      }),
    ),
  );
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await p.getByRole("textbox", { name: "Links to download" }).fill("http://fixture.test/item/q001");
  const trigger = p.getByRole("button", { name: /^Profile: 1080p video/ });
  await trigger.click();
  const card = (name: RegExp) => p.getByRole("button", { name });
  return { p, a11y, card };
}

test("a profile's Video codec is a row of buttons after what the layers beneath give, and its Convert row shows only under a codec Convert makes, its quality and speed only while Convert is on; a TV built-in reads H.264 with Convert on, built in", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p for TVs/ }).click();
  await unfold(p, "Picture");
  const codec = p.getByRole("group", { name: "Video codec" });
  const button = (name: string | RegExp) => codec.getByRole("button", { name, exact: true });
  const convert = p.locator("[data-found='Convert when the site doesn\\'t have it']");
  const quality = p.locator("[data-found='Conversion quality']");
  const speed = p.locator("[data-found='Conversion speed']");
  await expect(codec.getByRole("button")).toHaveText([
    "Built in: H.264",
    "Best",
    "AV1",
    "VP9",
    "H.264",
    "H.265",
    "Ask",
  ]);
  await expect(button("Built in: H.264")).toHaveAttribute("aria-pressed", "true");
  await expect(convert.getByRole("button", { name: "Built in: On" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(p.getByRole("combobox", { name: "Conversion quality" })).toHaveText(
    /^Automatic: Looks the same as the download/,
  );
  await expect(p.getByRole("combobox", { name: "Conversion speed" })).toHaveText(
    /^Automatic: Balanced/,
  );
  await button("AV1").hover();
  await expect(p.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    "AV1 makes the smallest files; newer devices play it.",
  );
  await a11y("a TV built-in's video codec and Convert");

  // Best, as a plain profile has it: nothing to convert to.
  await (await profiles(p)).getByRole("option", { name: /^1080p video/ }).click();
  await unfold(p, "Picture");
  await expect(button("Automatic: Best")).toHaveAttribute("aria-pressed", "true");
  await expect(convert).toHaveCount(0);
  await button("VP9").click();
  await expect(button("VP9")).toHaveAttribute("aria-pressed", "true");
  await expect(convert).toHaveCount(0);
  await button("H.264").click();
  await expect(convert).toBeVisible();
  await expect(quality).toHaveCount(0);
  await expect(speed).toHaveCount(0);
  await convert.getByRole("button", { name: "On", exact: true }).click();
  await expect(quality).toBeVisible();
  await expect(speed).toBeVisible();
  // Set here, Convert stays under Best, saying why it does nothing.
  await button("Best").click();
  await expect(convert).toHaveAttribute("data-inactive", "no_convert_codec");
  await expect(convert).toContainText("Used only with AV1, H.264 or H.265 as the video codec");
  await expect(quality).toHaveCount(0);
  // The first button unsets the profile's codec.
  await button("Automatic: Best").click();
  await expect(button("Automatic: Best")).toHaveAttribute("aria-pressed", "true");
  await expect(
    p.locator("[data-found='Video codec']").getByRole("img", { name: "Changed here" }),
  ).toHaveCount(0);
});

test("the profile picker has no pencil beside it, shows a built-in profile as its icon and name alone and one of your own with what neither its name nor its group says, its name uncut, marks a changed built-in with a dot, and gives classes and archive icons of their own", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  const ownVideo = { kind: "video", "quality.height": 720 };
  const longName = "Lectures to watch on the train";
  const patch = (builtIn: string, change: Record<string, unknown>) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* connect(scenario.data, "cli");
          const found = (yield* s.call("find", {
            of: { _tag: "profile", where: {} },
          } as never)) as {
            readonly records: ReadonlyArray<{ readonly ref: unknown; readonly builtIn?: string }>;
          };
          const ref = found.records.find((r) => r.builtIn === builtIn)!.ref;
          yield* s.call("edit", { batch: [{ ref, patch: change }] } as never);
        }),
      ),
    );
  await patch("720p", { icon: "classes" });
  await patch("480p", { icon: "archive" });
  await patch("1440p", { choices: { "quality.height": 1000 } });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        yield* s.call("edit", {
          batch: [
            { ref: { _tag: "profile" }, patch: { name: "Plain", choices: {} } },
            {
              ref: { _tag: "profile" },
              patch: { name: "Trips", group: "builtin.video", choices: ownVideo },
            },
            {
              ref: { _tag: "profile" },
              patch: { name: longName, choices: ownVideo },
            },
          ],
        } as never);
      }),
    ),
  );
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await p.getByRole("textbox", { name: "Links to download" }).fill("http://fixture.test/item/q001");
  const trigger = p.getByRole("button", { name: /^Profile: 1080p video/ });
  await expect(p.getByRole("button", { name: "Edit 1080p video" })).toHaveCount(0);
  await trigger.click();
  // The footer is the one place to edit what the picker shows in use; your defaults are a link
  // in the intro line, never a card.
  await expect(p.getByRole("button", { name: "Edit 1080p video" })).toHaveCount(1);
  await expect(p.getByRole("button", { name: "Edit your defaults" })).toHaveCount(1);
  const card = (name: RegExp) => p.getByRole("button", { name });
  await expect(p.getByRole("button", { name: "Your defaults", exact: true })).toHaveCount(0);
  await expect(p.getByRole("button", { name: /^1080p video/, pressed: true })).toBeVisible();
  // Classes and archive no longer draw the same box.
  const iconOf = (name: RegExp) =>
    card(name)
      .locator("svg")
      .first()
      .evaluate((el) => el.getAttribute("class"));
  expect(await iconOf(/^720p/)).not.toBe(await iconOf(/^480p/));
  // A built-in's name and group say it, so its row is its name alone; one of your own adds what
  // neither its name nor the group it is listed under says, and is never cut for it.
  await expect(card(/^Audio only/)).toHaveText("Audio only");
  await expect(card(/^Best quality/)).toHaveText("Best quality");
  await expect(card(/^1080p for TVs/)).toHaveText("1080p for TVs");
  await expect(card(/^Trips/)).toHaveText(/^Trips\s*720p$/);
  await expect(card(new RegExp(`^${longName}`))).toHaveText(/Video · 720p$/);
  expect(
    await card(new RegExp(`^${longName}`))
      .getByText(longName, { exact: true })
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await expect(p.getByText("Built-in", { exact: true })).toHaveCount(0);
  // A built-in the user changed carries a dot; an untouched one doesn't.
  await expect(card(/^1440p/).getByRole("img", { name: "Modified" })).toHaveCount(1);
  await expect(card(/^1080p video/).getByRole("img")).toHaveCount(0);
  await a11y("the profile picker");
  await p.keyboard.press("Escape");
  // Settings' cards have no group headings, so one of your own says its kind too.
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await expect(card(/^Audio only/)).toHaveText("Audio only");
  await expect(card(/^Best quality/)).toHaveText("Best quality");
  await expect(card(/^Trips/)).toHaveText(/^Trips\s*Video · 720p$/);
  await expect(card(/^1440p/).getByRole("img", { name: "Modified" })).toHaveCount(1);
});

test("the add bar's profile picker, taller than the room below its button, opens below it and stays there, never beside it", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Downloads" }).first().click();
  // Every side the popup is placed on from the moment it mounts, so a first
  // placement that lasts a frame is seen however fast the machine is.
  await p.evaluate(() => {
    const sides: Array<string | null> = [];
    (window as unknown as { sides: typeof sides }).sides = sides;
    const popup = "[data-slot=popover-content]";
    new MutationObserver((changes) => {
      for (const c of changes)
        for (const el of c.type === "attributes" ? [c.target] : [...c.addedNodes])
          if (el instanceof Element)
            for (const found of el.matches(popup) ? [el] : el.querySelectorAll(popup))
              sides.push(found.getAttribute("data-side"));
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-side"],
    });
  });
  // With no link in the bar its button is at its narrowest, leaving the most room beside it.
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  const popup = p.locator("[data-slot=popover-content]");
  // Its list is cut to the room it was given and scrolls: the whole of it fits on neither
  // side. Seen once the popup is placed, which its first frame, already "bottom", isn't.
  const body = popup.locator(".overflow-y-auto").first();
  await expect.poll(() => body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(popup).toHaveAttribute("data-side", "bottom");
  const sides = await p.evaluate(() => (window as unknown as { sides: Array<string> }).sides);
  expect(new Set(sides)).toEqual(new Set(["bottom"]));
});

test("a tooltip is dark in the light theme and in the dark one", async () => {
  const { p, card } = await pickerOpen();
  for (const dark of [false, true]) {
    await p.evaluate((on) => document.documentElement.classList.toggle("dark", on), dark);
    await card(/^1080p video/).hover();
    // The painted red of the fill, whatever colour syntax the stylesheet uses.
    const red = await tipOpen(p)
      .first()
      .evaluate((el) => {
        const c = document.createElement("canvas").getContext("2d")!;
        c.fillStyle = getComputedStyle(el).backgroundColor;
        c.fillRect(0, 0, 1, 1);
        return c.getImageData(0, 0, 1, 1).data[0]!;
      });
    expect(red, `${dark ? "dark" : "light"} theme`).toBeLessThan(110);
    await p.mouse.move(0, 0);
    await expect(tipOpen(p)).toHaveCount(0);
  }
});

test("a profile card's tooltip lists what picking it sets, or says it sets nothing, and leaves with the pointer", async () => {
  const { p, a11y, card } = await pickerOpen();
  await card(/^Plain/).hover();
  await expect(tipOpen(p)).toContainText("Sets nothing: just your defaults");
  // The tooltip lists each choice the pick sets, then what stays the user's defaults.
  await card(/^1080p video/).hover();
  const tip = tipOpen(p);
  await expect(tip).toContainText("Highest quality");
  await expect(tip).toContainText("1080p");
  await expect(tip).toContainText("Everything else: your defaults");
  await a11y("a profile card's tooltip");
  // Moving the pointer off the card onto the tooltip closes it: it never stands over the cards.
  const box = (await tip.boundingBox())!;
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(tip.filter({ hasText: "1080p video" })).toHaveCount(0);
});

test("Edit your defaults and Edit a profile open the side pane beside the screen the user is on whose changes the core keeps, Done returns there and so does Escape, and Open in Profiles goes on to the profile's page", async () => {
  const { page: p, a11y } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Downloads" }).first().click();
  const link = p.getByRole("textbox", { name: "Links to download" });
  await link.fill("http://fixture.test/item/q001");
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: "Edit your defaults" }).click();
  const defaults = editPane(p);
  await expect(defaults.getByRole("heading", { level: 2, name: "Your defaults" })).toBeVisible();
  await expect(defaults.locator('[data-found="Folder"]')).toHaveCount(1);
  await a11y("the defaults editor in the side pane");
  // A change is the core's at once: it is there when the pane opens again.
  const height = defaults.locator('[data-found="Highest quality"]').getByRole("combobox");
  await height.click();
  await p.getByRole("option", { name: "720p" }).click();
  await expect(height).toContainText("720p");
  await defaults.getByRole("button", { name: "Done" }).click();
  await expect(defaults).toHaveCount(0);
  // Done leaves the user where they were, with what they typed.
  await expect(link).toHaveValue("http://fixture.test/item/q001");
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: "Edit your defaults" }).click();
  await expect(
    defaults.locator('[data-found="Highest quality"]').getByRole("combobox"),
  ).toContainText("720p");
  // Escape closes it as Done does, and a keyboard user is back on the picker.
  await p.keyboard.press("Escape");
  await expect(defaults).toHaveCount(0);
  await expectFocus(
    p,
    p.getByRole("button", { name: /^Profile: 1080p video/ }),
    "the picker, after Escape",
  );
  // The defaults editor's footer is Done alone: they are edited in the pane or in Settings.
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: "Edit your defaults" }).click();
  await expect(defaults.getByRole("button", { name: "Open in Settings" })).toHaveCount(0);
  await expect(defaults.getByRole("button", { name: "More ways to leave the editor" })).toHaveCount(
    0,
  );
  await expect(defaults.getByRole("button", { name: "Done" })).toBeVisible();
  await p.keyboard.press("Escape");
  await expect(defaults).toHaveCount(0);

  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: /^Audio only/ }).click();
  await p.getByRole("button", { name: /^Profile: Audio only/ }).click();
  await p.getByRole("button", { name: "Edit Audio only" }).click();
  const audio = editPane(p);
  await expect(audio.getByRole("heading", { level: 2, name: "Audio only" })).toBeVisible();
  await expect(audio.locator("[data-found]").first()).toBeVisible();
  await expect(audio).toContainText("A profile: changes here reach every download that uses it.");
  await openInProfiles(p);
  await expect(audio).toHaveCount(0);
  await expect(
    p.getByRole("heading", { level: 2 }).filter({ hasText: "Audio only" }),
  ).toBeVisible();
});

test("the editor opened from the paste's choices takes the side pane, and Done gives the choices back as they were", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Downloads" }).first().click();
  const link = p.getByRole("textbox", { name: "Links to download" });
  await link.fill("http://fixture.test/item/video");
  await allChoices(p);
  const edit = p.getByRole("button", { name: "Edit 1080p video" });
  // Each row the profile sets carries the link: the kind and the height.
  await expect(edit).toHaveCount(2);
  await edit.first().click();
  await expect(editPane(p).getByRole("heading", { level: 2, name: "1080p video" })).toBeVisible();
  await expect(edit).toHaveCount(0);
  await editPane(p).getByRole("button", { name: "Done" }).click();
  await expect(editPane(p)).toHaveCount(0);
  await expect(edit.first()).toBeVisible();
  await expect(link).toHaveValue("http://fixture.test/item/video");
});

test("the editor opened over the feedback form leaves the form as it was, its draft and a place for focus, when Done closes it", async () => {
  const { page: p } = await journey(browser, "feedback-intake");
  await p.getByRole("navigation").getByRole("button", { name: "Feedback", exact: true }).click();
  const message = p.getByRole("textbox", { name: "Your message" });
  await message.fill("Kept under the editor");
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: "Edit your defaults" }).click();
  await expect(editPane(p).getByRole("heading", { level: 2, name: "Your defaults" })).toBeVisible();
  await expect(message).toBeHidden();
  await editPane(p).getByRole("button", { name: "Done" }).click();
  await expect(editPane(p)).toHaveCount(0);
  await expect(message).toHaveValue("Kept under the editor");
  await expect.poll(() => p.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("the editor ends when the user goes to another screen, so Settings never shows a second editor of your defaults", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: "Edit your defaults" }).click();
  await expect(editPane(p)).toBeVisible();
  await p.getByRole("navigation").getByRole("button", { name: "Settings" }).click();
  await expect(editPane(p)).toHaveCount(0);
  await expect(p.getByRole("listbox", { name: "Settings sections" })).toBeVisible();
});

test("a profile's open editor reads its sources again when your defaults change elsewhere", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  const edit = (...batch: unknown[]) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          yield* c.call("edit", { batch } as never);
        }),
      ),
    );
  await edit({ ref: { _tag: "profile" }, patch: { new: true, name: "Mine", choices: {} } });
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await p.getByRole("textbox", { name: "Links to download" }).fill("http://fixture.test/item/q001");
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: /^Mine/ }).click();
  await p.getByRole("button", { name: /^Profile: Mine/ }).click();
  await p.getByRole("button", { name: "Edit Mine" }).click();
  const source = editPane(p).locator("#source-quality\\.height");
  await expect(source).not.toHaveText("From your defaults");
  await edit({ ref: { _tag: "defaults" }, patch: { choices: { "quality.height": 720 } } });
  await expect(source).toHaveText("From your defaults");
});

test("a value a profile takes from your defaults says so in a link that switches the open editor to your defaults, never stacking a second, at that choice, and Done returns to the screen beside it", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [
            { ref: { _tag: "defaults" }, patch: { choices: { "quality.height": 720 } } },
            { ref: { _tag: "profile" }, patch: { new: true, name: "Mine", choices: {} } },
          ],
        } as never);
      }),
    ),
  );
  await p.getByRole("button", { name: "Downloads" }).first().click();
  await p.getByRole("textbox", { name: "Links to download" }).fill("http://fixture.test/item/q001");
  await p.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await p.getByRole("button", { name: /^Mine/ }).click();
  await p.getByRole("button", { name: /^Profile: Mine/ }).click();
  await p.getByRole("button", { name: "Edit Mine" }).click();
  const mine = editPane(p);
  await expect(mine.getByRole("heading", { level: 2, name: "Mine" })).toBeVisible();
  const source = mine.locator("#source-quality\\.height");
  await expect(source).toHaveText("From your defaults");
  // The link is a line of its own under the label, never run on after it.
  const link = mine
    .locator('[data-found="Highest quality"]')
    .getByRole("button", { name: "Edit your defaults" });
  const label = mine.locator('[data-found="Highest quality"] .font-medium').first();
  const labelBox = await label.boundingBox();
  const linkBox = await link.boundingBox();
  expect(linkBox!.y).toBeGreaterThanOrEqual(labelBox!.y + labelBox!.height - 1);
  await link.click();
  // One pane, now editing your defaults, with the 720p it set.
  const defaults = editPane(p);
  await expect(defaults.getByRole("heading", { level: 2, name: "Your defaults" })).toBeVisible();
  await expect(p.locator('[data-found="Highest quality"]')).toHaveCount(1);
  const quality = defaults.locator('[data-found="Highest quality"]').getByRole("combobox");
  await expect(quality).toContainText("720p");
  // At the choice the link was under, not the editor's top.
  await expectFocus(p, quality, "Highest quality in your defaults");
  await defaults.getByRole("button", { name: "Done" }).click();
  await expect(editPane(p)).toHaveCount(0);
  await expect(p.getByRole("textbox", { name: "Links to download" })).toHaveValue(
    "http://fixture.test/item/q001",
  );
  // Focus is back on the picker that opened the editor, not on the link
  // that was clicked inside it and is gone.
  await expectFocus(
    p,
    p.getByRole("button", { name: /^Profile: Mine/ }),
    "the picker, after Done from the switched editor",
  );
  // The same link on the Profiles page, outside any pane, opens the
  // editor on your defaults, and Done leaves focus on the link.
  const list = await profiles(p);
  await list.getByRole("option", { name: /^Mine/ }).click();
  const page = p
    .locator('[data-found="Highest quality"]')
    .getByRole("button", { name: "Edit your defaults" });
  await page.click();
  await expect(editPane(p).getByRole("heading", { level: 2, name: "Your defaults" })).toBeVisible();
  await editPane(p).getByRole("button", { name: "Done" }).click();
  await expect(editPane(p)).toHaveCount(0);
  await expectFocus(p, page, "the link on the Profiles page, after Done");
});

test("an on/off choice, such as Chapters in the file, can be set to Ask every time, which the profile keeps", async () => {
  const { page: p } = await journey(browser, "fresh");
  const chapters = async () => {
    const list = await profiles(p);
    await list.getByRole("option", { name: /^1080p video/ }).click();
    await unfold(p, "Extras");
    return p.getByRole("group", { name: "Chapters in the file" });
  };
  await (await chapters()).getByRole("button", { name: "Ask every time" }).click();
  await p.reload();
  await expect((await chapters()).getByRole("button", { name: "Ask every time" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a profile's editor says what Conversion quality, Conversion speed, Split into chapters and Cover shape do, under each row", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p for TVs/ }).click();
  await unfold(p, "Picture", "Extras");
  const hint = (row: string) => p.locator(`[data-found='${row}']`).locator("[id^=hint-]");
  await expect(hint("Conversion quality")).toHaveText(
    "Arroxy turns this into each encoder's own setting, so it means the same on the graphics card and on the processor.",
  );
  await expect(hint("Conversion speed")).toHaveText(
    "Slower squeezes more out of the processor; the graphics card is fast either way.",
  );
  await expect(hint("Split into chapters")).toHaveText(
    "Copies each chapter into its own numbered file, named and tagged by the chapter's title. No quality lost.",
  );
  // The cover is an audio file's, so only an audio profile shows its row.
  await expect(p.locator("[data-found='Cover shape']")).toHaveCount(0);
  await list.getByRole("option", { name: /^Audio only/ }).click();
  await unfold(p, "Extras");
  await expect(hint("Cover shape")).toHaveText(
    "Players show a music or podcast cover square; a video thumbnail is wide, so it would show with bars.",
  );
});

test("a profile's editor lists no choice of a feature this core doesn't build, such as how long to share a torrent", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await unfold(p, "Extras");
  await expect(p.locator("[data-found='Split into chapters']")).toBeVisible();
  await expect(p.locator("[data-slot=collapsible-trigger]", { hasText: /^Torrents/ })).toHaveCount(
    0,
  );
  await expect(p.getByText("How long to share")).toHaveCount(0);
});

test("a built-in profile's line under its name says what it makes, and says so with your edits once it is changed", async () => {
  const { page: p } = await journey(browser, "fresh");
  const lines = [
    [/^Best quality/, "The best picture and sound the site serves, in whatever format it comes."],
    [/^1080p video/, "The best picture up to 1080p, in whatever format the site serves."],
    [
      /^AV1 video/,
      "Smaller files in AV1, at your default height. Converted where the site has none, which takes a while. Some devices can't play AV1.",
    ],
    [/^720p for TVs/, "H.264 and AAC in MP4, up to 720p, plays on any TV."],
    [/^For sharing/, "H.264 and AAC in MP4, up to 720p, plays in every chat app."],
    [/^Audio only/, "The best sound the site serves, with no picture."],
    [/^Subtitles only/, "Only the subtitles, no picture or sound."],
    [/^Everything/, "Every part the link has: video, sound, images and files."],
    [/^Images/, "The images only, at the best size the site serves."],
    [/^Documents/, "The files only, such as a book's or a post's."],
  ] as const;
  for (const [name, line] of lines) {
    const list = await profiles(p);
    await list.getByRole("option", { name }).click();
    await expect(p.getByText(line, { exact: true })).toBeVisible();
  }
  const list = await profiles(p);
  await list.getByRole("option", { name: /^1080p video/ }).click();
  await rename(p, "Big");
  await expect(
    p.getByText(
      "The best picture up to 1080p, in whatever format the site serves. With your edits.",
    ),
  ).toBeVisible();
});

// Sites on a real core, as a user picks where a site's sign-in comes from.
// Shows: settings, signins.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser, Locator, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { startDaemon } from "@arroxy/dev/daemon";
import { endScenario } from "@arroxy/dev/journey";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails } from "./journey.ts";
import { answer, picks } from "./shell.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// Opens a source list, once its opening slide has come to rest.
const open = async (p: Page, box: Locator) => {
  await box.click();
  const list = p.getByRole("listbox");
  await list.waitFor();
  await p.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  return list;
};
// The list's groups in order, each its items' names. A listbox's separator
// is a line drawn for the eye, with no role of its own.
const groups = (list: Locator) =>
  list.evaluate((l) =>
    [...l.querySelectorAll('[role="option"], [data-slot="select-separator"]')].reduce<string[][]>(
      (g, el) =>
        el.getAttribute("role") !== "option" ? [...g, []] : (g.at(-1)!.push(el.textContent!), g),
      [[]],
    ),
  );

// Edits the core as another client on its computer would.
const edit = (scenario: { readonly data: string }, batch: ReadonlyArray<object>) =>
  Effect.runPromise(
    Effect.scoped(Effect.flatMap(connect(scenario.data, "cli"), (s) => s.call("edit", { batch }))),
  );

// A site's row, by the name the core gives it.
const rowOf = (p: Page, site: string) =>
  p.getByRole("listitem").filter({ has: p.getByText(site, { exact: true }) });
// A site's options, opened from its row's "…".
const optionsOf = async (p: Page, site: string) => {
  await p.getByRole("button", { name: `Options for ${site}` }).click();
  return p.getByRole("dialog", { name: `Options for ${site}` });
};

test("a new user's Sites lists no site, saying so with Sign in to a site… and Give a site a profile…; a site given a setting of its own joins the list, and one with nothing left set leaves it", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Sites" }).first().click();
  await expect(p.getByText("No site has a sign-in or a profile of its own")).toBeVisible();
  await expect(p.getByRole("button", { name: "Sign in to a site…" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Give a site a profile…" })).toBeVisible();
  await expect(p.getByRole("button", { name: /^Options for / })).toHaveCount(0);
  await a11y("Sites with no site set");
  await edit(scenario, [{ ref: { _tag: "signin", site: "reddit" }, patch: { use: "always" } }]);
  await expect(rowOf(p, "Reddit")).toContainText("Not signed in · for every download");
  await expect(p.getByText("No site has a sign-in or a profile of its own")).toHaveCount(0);
  await edit(scenario, [{ ref: { _tag: "signin", site: "reddit" }, patch: { use: null } }]);
  await expect(rowOf(p, "Reddit")).toHaveCount(0);
  await expect(p.getByText("No site has a sign-in or a profile of its own")).toBeVisible();
});

// The window has no list of sites; it names each as the core does.
test("Sign in to a site… finds every site Arroxy knows a sign-in for by its name, as the core names it, each with its ways in", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Sites" }).first().click();
  await p.getByRole("button", { name: "Sign in to a site…" }).click();
  const search = p.getByRole("dialog", { name: "Sign in to a site" });
  await expect(search).toContainText("Use a spare account where you can");
  const sites = search.getByRole("list", { name: "Sites" });
  await expect(sites.getByText("Reddit", { exact: true })).toBeVisible();
  await expect(sites.getByText("reddit", { exact: true })).toHaveCount(0);
  await search.getByRole("searchbox", { name: "Find a site" }).fill("fixture site");
  const fixture = sites.getByRole("listitem");
  await expect(fixture).toHaveCount(1);
  await expect(fixture).toContainText("Fixture site");
  // Its name opens its row; beside it, its ways in.
  await expect(fixture.getByRole("button", { name: "Fixture site" })).toBeVisible();
  await expect(
    fixture.getByRole("button", { name: /^(Sign in|Use a cookies\.txt file)$/ }),
  ).toHaveText(["Sign in", "Use a cookies.txt file"]);
  await search.getByRole("searchbox", { name: "Find a site" }).fill("no such site");
  await expect(search.getByRole("status")).toHaveText("No site matches.");
});

test("a site's source list opens below its box, every item whole, in three groups: Default and what it is, the sources, Never sign in", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  await edit(scenario, [{ ref: { _tag: "signin", site: "reddit" }, patch: { use: "always" } }]);
  await p.getByRole("button", { name: "Sites" }).first().click();
  const options = await optionsOf(p, "Reddit");
  const box = options.getByRole("combobox", { name: "Where Reddit's sign-in comes from" });
  // The box shows the value alone.
  await expect(box).toHaveText(/^Whichever works\W?$/);
  const list = await open(p, box);
  const [first, sources, never] = await groups(list);
  expect(first).toEqual(["Default (Whichever works)"]);
  expect(sources).toContain("Browser profile");
  expect(never).toEqual(["Never sign in"]);
  // Below the box, so the row's own buttons beside it stay in sight.
  const [b, l] = [await box.boundingBox(), await list.boundingBox()];
  expect(l!.y).toBeGreaterThanOrEqual(b!.y + b!.height);
  // No item cut: each fits the list's width.
  const cut = await list
    .getByRole("option")
    .evaluateAll((els) =>
      els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
    );
  expect(cut).toEqual([]);
  await a11y("a site's source list open");
});

test("the every-site source list has the sources, then Never sign in after a separator, and no browser profile", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Sites" }).first().click();
  await p.getByRole("button", { name: "Sign-in options…" }).click();
  const list = await open(p, p.getByRole("combobox", { name: "Where sign-ins come from" }));
  const [sources, never] = await groups(list);
  expect(sources).not.toContain("Browser profile");
  expect(sources).toContain("Explore");
  expect(never).toEqual(["Never sign in"]);
});

const sources = async (p: Page) => {
  await p.getByRole("button", { name: "Sites" }).first().click();
  await p.getByRole("button", { name: "Sign-in options…" }).click();
  return p.getByRole("dialog");
};

test("in the app, Choose… sets the cookies.txt file to the file picked in its dialog, which opens at the file set, even straight after typing one; in a browser, Choose… takes the file's path typed, its dialog staying open saying why the core refused one", async () => {
  const app = await journey(browser, "fresh", { shell: true });
  const dialog = await sources(app.page);
  const field = dialog.getByRole("textbox", { name: "cookies.txt file" });
  await expect(field).toHaveValue("");
  // The core takes only a path where a file is.
  const made = (folder: string, name: string) => {
    const f = path.join(folder, name);
    writeFileSync(f, "# Netscape HTTP Cookie File\n");
    return f;
  };
  const file = made(path.dirname(app.scenario.data), "cookies.txt");
  await answer(app.page, { pick: file });
  // Chosen straight after typing another, the file chosen is the one kept.
  await field.fill(made(path.dirname(app.scenario.data), "typed.txt"));
  await dialog.getByRole("button", { name: "Choose the cookies.txt file" }).click();
  await expect(field).toHaveValue(file);
  await dialog.getByRole("button", { name: "Done" }).click();
  await sources(app.page);
  await expect(field).toHaveValue(file);
  await app.a11y("where sign-ins come from, a cookies.txt file chosen");
  // Chosen again, the dialog opens at the file set; a cancel keeps it.
  await answer(app.page, { pick: undefined });
  await dialog.getByRole("button", { name: "Choose the cookies.txt file" }).click();
  await expect
    .poll(() => picks(app.page))
    .toEqual([
      { need: "file", title: "Choose the cookies.txt file" },
      { need: "file", title: "Choose the cookies.txt file", at: file },
    ]);
  await expect(field).toHaveValue(file);
  const { page: p, scenario } = await journey(browser, "fresh");
  const typed = (await sources(p)).getByRole("textbox", { name: "cookies.txt file" });
  await p.getByRole("button", { name: "Choose the cookies.txt file" }).click();
  const ask = p.getByRole("dialog", { name: "Choose the cookies.txt file" });
  await expect(ask).toContainText("This browser can't open files on the computer Arroxy runs on.");
  // Not a whole path, which the core takes only.
  const filePath = ask.getByRole("textbox", { name: "File path" });
  await filePath.fill("cookies.txt");
  await filePath.press("Enter");
  await expect(ask.getByRole("alert")).toHaveText(
    "Not a value this core accepts (takes an absolute path, or one under ~/)",
  );
  const other = made(path.dirname(scenario.data), "other.txt");
  await filePath.fill(other);
  await ask.getByRole("button", { name: "Choose the cookies.txt file" }).click();
  await expect(ask).toHaveCount(0);
  await expect(typed).toHaveValue(other);
});

test("a cookies.txt path the core refuses stays in its field, which says why under it, with what the field takes, until a path the core takes", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  const field = (await sources(p)).getByRole("textbox", { name: "cookies.txt file" });
  // Not a whole path, which the core takes only.
  await field.fill("cookies.txt");
  await field.press("Tab");
  // The core's reason, in the window's words, with what the field takes,
  // named by the field it is about.
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(
    /^Not saved\s*Not a value this core accepts \(takes an absolute path, or one under ~\/\)$/,
  );
  await expect(field).toHaveValue("cookies.txt");
  await expect(p.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: SOON_MS });
  const file = path.join(path.dirname(scenario.data), "cookies.txt");
  writeFileSync(file, "# Netscape HTTP Cookie File\n");
  await field.fill(file);
  await field.press("Tab");
  await expect(field).not.toHaveAttribute("aria-invalid");
  await expect(p.getByText("Not a value this core accepts")).toHaveCount(0);
});

test("a download held for a sign-in offers, in Sign in's menu, a cookies.txt file and Sign in on Sites, which opens Sites at the site's row, though nothing is set for it, its options open with the file beside Sign in", async () => {
  const { page: p } = await journey(browser, "sign-in-wall");
  const details = await openDetails(p);
  const hold = details.locator("div").filter({ hasText: "Waiting for a sign-in to" }).last();
  await expect(hold.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  // The hold's other fixes are in Sign in's menu.
  await hold.getByRole("button", { name: "More actions" }).click();
  await expect(p.getByRole("menuitem")).toHaveText(["Use a cookies.txt file", "Sign in on Sites"]);
  await p.getByRole("menuitem", { name: "Sign in on Sites" }).click();
  await expect(rowOf(p, "Fixture site")).toBeInViewport();
  // The row is where Sign in on Sites leads, so its options show the rest.
  const options = p.getByRole("dialog", { name: "Options for Fixture site" });
  await expect(options.getByRole("button")).toHaveText(["Sign in", "Use a cookies.txt file"]);
});

test("a site signed in from Explore says, once signed out, that Explore's cookies are on their way out", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  // Explore's push.
  await scenario.pull("sign-in", "ann");
  await p.getByRole("button", { name: "Sites" }).first().click();
  const row = rowOf(p, "Fixture site");
  await expect(row).toContainText(/Signed in .*, from/);
  await (await optionsOf(p, "Fixture site")).getByRole("button", { name: "Sign out" }).click();
  // A site with nothing else set stays listed until Explore holds none of its cookies.
  await expect(row).toContainText("Removing Fixture site's cookies from Explore…");
  await a11y("a sign-in on its way out of Explore");
});

test("a site whose sign-in comes from a browser Arroxy can't read says so, naming the browser as its maker does there and in the browser setting, and Dismiss hides it, keeping focus in the row, on its options", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  const profile = path.join(path.dirname(scenario.data), "no-such-profile");
  await edit(scenario, [
    { ref: { _tag: "setting", key: "browser" }, patch: { value: { name: "firefox", profile } } },
    { ref: { _tag: "signin", site: "fixture" }, patch: { mode: "browser" } },
  ]);
  await p.getByRole("button", { name: "Sites" }).first().click();
  const row = rowOf(p, "Fixture site");
  // The setting names the browser by yt-dlp's id; a person reads its name.
  await expect(row).toContainText("Arroxy can't read the cookies of Firefox");
  await row.getByRole("button", { name: "Dismiss" }).click();
  await expect(row).not.toContainText("Arroxy can't read the cookies");
  await expect(row.getByRole("button", { name: "Options for Fixture site" })).toBeFocused();
  // Sign-in options names the browser setting's browser the same way.
  await p.getByRole("button", { name: "Sign-in options…" }).click();
  await expect(p.getByRole("dialog").getByText(`Firefox · ${profile}`)).toBeVisible();
});

// A journey on a computer whose only browser is a Firefox with the profiles
// named: its home, which the daemon runs in, holds them where Firefox keeps
// them on this platform.
const withFirefox = (profiles: ReadonlyArray<string>) => ({
  name: "fresh",
  open: async (folder: string) => {
    const home = path.join(folder, "home");
    const root =
      process.platform === "win32"
        ? path.join(home, "AppData", "Roaming", "Mozilla", "Firefox", "Profiles")
        : process.platform === "darwin"
          ? path.join(home, "Library", "Application Support", "Firefox", "Profiles")
          : path.join(home, ".config", "mozilla", "firefox");
    mkdirSync(root, { recursive: true });
    for (const f of profiles) {
      mkdirSync(path.join(root, f), { recursive: true });
      writeFileSync(path.join(root, f, "cookies.sqlite"), "");
    }
    const data = path.join(folder, "data");
    const started = await startDaemon(data);
    if (started._tag !== "ready") throw new Error(`the daemon didn't start: ${started._tag}`);
    return { data, stop: () => endScenario(folder) };
  },
});

test("the Browser source offers each Firefox profile on the core's computer, and picking one shows it as the browser profile in use", async () => {
  const { page: p } = await journey(browser, withFirefox(["abc.work", "def.play"]));
  const dialog = await sources(p);
  // None picked: what the core says no browser means.
  await expect(dialog.getByText("None", { exact: true })).toBeVisible();
  const pick = dialog.getByRole("combobox", { name: "Pick a browser profile" });
  const list = await open(p, pick);
  expect(await groups(list)).toEqual([["Firefox · abc.work", "Firefox · def.play"]]);
  await list.getByRole("option", { name: "Firefox · def.play" }).click();
  // The pick says it once; the row has no second line for the same fact.
  await expect(pick).toContainText("Firefox · def.play");
  await expect(dialog.getByText("Firefox · def.play")).toHaveCount(1);
  await expect(dialog).not.toContainText("None picked");
});

test("the Browser source says no browser profile was found where the computer has none", async () => {
  const { page: p } = await journey(browser, withFirefox([]));
  const dialog = await sources(p);
  await expect(dialog).toContainText("No browser profile to pick here");
  await expect(dialog).toContainText("arroxy setting show browser");
  await expect(dialog.getByRole("combobox", { name: "Pick a browser profile" })).toHaveCount(0);
});

// The browser setting's record as a core whose first look at the browser
// profiles hasn't ended sends it.  The core's own rule, pending until that
// look ends, is tested in process: a real look passes over a folder that
// doesn't answer within seconds, too soon for a window to be sure to see it.
const stillLooking = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(stillLooking);
  if (typeof node !== "object" || node === null) return node;
  const o = Object.fromEntries(
    Object.entries(node).map(([k, v]) => [k, stillLooking(v)]),
  ) as Record<string, unknown>;
  const ref = o["ref"] as { _tag?: unknown; key?: unknown } | undefined;
  return ref?._tag === "setting" && ref.key === "browser" ? { ...o, pending: true } : o;
};

test("the Browser source says it is still looking for browser profiles while the core's record says its look is pending, and only then that none was found", async () => {
  const { page: p } = await journey(browser, withFirefox([]));
  let looking = true;
  await p.routeWebSocket(/\/core\/socket/, (ws) => {
    const core = ws.connectToServer();
    ws.onMessage((m) => core.send(m));
    core.onMessage((m) => {
      const lines = String(m)
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => (looking ? JSON.stringify(stillLooking(JSON.parse(l))) : l));
      ws.send(lines.map((l) => `${l}\n`).join(""));
    });
  });
  await p.reload();
  let dialog = await sources(p);
  await expect(dialog).toContainText("Looking for browser profiles…");
  await expect(dialog).not.toContainText("No browser profile to pick here");
  looking = false;
  await p.reload();
  dialog = await sources(p);
  await expect(dialog).toContainText("No browser profile to pick here");
  await expect(dialog).not.toContainText("Looking for browser profiles");
});

test("the Browser source shows a browser set to a profile the core doesn't list as that value, with its picker still asking for a pick", async () => {
  const { page: p, scenario } = await journey(browser, withFirefox(["abc.work"]));
  const folder = path.join(path.dirname(scenario.data), "set-by-folder");
  await edit(scenario, [
    {
      ref: { _tag: "setting", key: "browser" },
      patch: { value: { name: "firefox", profile: folder } },
    },
  ]);
  const dialog = await sources(p);
  await expect(dialog.getByText(`Firefox · ${folder}`)).toBeVisible();
  await expect(dialog).not.toContainText("None picked");
  await expect(dialog.getByRole("combobox", { name: "Pick a browser profile" })).toContainText(
    "Pick one",
  );
});

// What a newer core's answer looks like to this window: a sign-in source it
// has no words for, in every site's modes and in the enums the core serves
// beside its names.
const withNewSource = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(withNewSource);
  if (typeof node !== "object" || node === null) return node;
  const o = Object.fromEntries(
    Object.entries(node).map(([k, v]) => [k, withNewSource(v)]),
  ) as Record<string, unknown>;
  if (Array.isArray(o["modes"]) && o["_tag"] === "signin")
    o["modes"] = [...(o["modes"] as unknown[]), "passkey"];
  if (Array.isArray(o["enums"]))
    o["enums"] = (o["enums"] as Array<{ values: unknown[] }>).map((e) => ({
      ...e,
      values: [...e.values, { value: "passkey", message: "A passkey on this computer" }],
    }));
  return o;
};

test("a sign-in source a newer core adds shows in a site's source list as the core's message, not its code", async () => {
  const { page: p, scenario } = await journey(browser, "fresh");
  await edit(scenario, [{ ref: { _tag: "signin", site: "reddit" }, patch: { use: "always" } }]);
  await p.routeWebSocket(/\/core\/socket/, (ws) => {
    const core = ws.connectToServer();
    ws.onMessage((m) => core.send(m));
    core.onMessage((m) => {
      const lines = String(m)
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => JSON.stringify(withNewSource(JSON.parse(l))));
      ws.send(lines.map((l) => `${l}\n`).join(""));
    });
  });
  await p.reload();
  await p.getByRole("button", { name: "Sites" }).first().click();
  const box = (await optionsOf(p, "Reddit")).getByRole("combobox", {
    name: "Where Reddit's sign-in comes from",
  });
  const list = await open(p, box);
  await expect(list.getByRole("option", { name: "A passkey on this computer" })).toBeVisible();
  await expect(list.getByRole("option", { name: "passkey", exact: true })).toHaveCount(0);
});

test("Use your sign-in is Only when a site requires it until another is picked, which stays after the dialog is opened again, and each site's own pick follows it by default", async () => {
  const { page: p, scenario, a11y } = await journey(browser, "fresh");
  await edit(scenario, [{ ref: { _tag: "signin", site: "reddit" }, patch: { mode: "explore" } }]);
  const dialog = await sources(p);
  const use = dialog.getByRole("radiogroup", { name: "Use your sign-in" });
  await expect(use.getByRole("radio", { name: /^Only when a site requires it/ })).toBeChecked();
  await a11y("use your sign-in, the default");
  await use.getByRole("radio", { name: /^For every download/ }).click();
  await expect(use.getByRole("radio", { name: /^For every download/ })).toBeChecked();
  await dialog.getByRole("button", { name: "Done" }).click();
  await sources(p);
  await expect(
    dialog
      .getByRole("radiogroup", { name: "Use your sign-in" })
      .getByRole("radio", { name: /^For every download/ }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "Done" }).click();
  // The site's own pick shows what it follows, as its value alone.
  const site = (await optionsOf(p, "Reddit")).getByRole("combobox", {
    name: "When Reddit's downloads use your sign-in",
  });
  await expect(site).toHaveText(/^For every download\W?$/);
  const list = await open(p, site);
  await expect(list.getByRole("option").first()).toHaveText("Default (For every download)");
});

test("Settings' search finds Sites' sign-in options, cookie its cookies.txt file", async () => {
  const { page: p } = await journey(browser, "fresh");
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p.getByRole("searchbox", { name: /Find/ }).fill("cookie");
  await expect(p.getByText("Sites › Sign-in options")).toBeVisible();
  await expect(p.getByRole("textbox", { name: "cookies.txt file" })).toBeVisible();
});

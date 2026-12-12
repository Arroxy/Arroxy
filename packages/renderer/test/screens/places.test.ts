// A folder choice that names a place, as the screens show it: the
// place's words, true on every OS, and the folder the core has for it.
// Shows: choices, settings.
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import type { Browser } from "playwright";
import { connect } from "@arroxy/client/node/connect";
import { journey, tabTo } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("a download's Choices read its folder, set to a place, as the place's words and the folders under it on one line, with the folder the core has for the place in a hint a keyboard user reaches", async () => {
  const long = "videos/Channels/A very long channel folder name/Season 1/Extras and more extras";
  const { page: p, scenario } = await journey(browser, "failed-download", {
    width: 800,
    height: 700,
  });
  const served = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const found = (yield* c.call("find", { of: { _tag: "task", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown }>;
        };
        yield* c.call("edit", {
          batch: [{ ref: found.records[0]!.ref, patch: { choices: { folder: long } } }],
        } as never);
        const schema = (yield* c.call("get", { ref: { _tag: "schema" } } as never)) as {
          readonly places: ReadonlyArray<{ readonly place: string; readonly path: string }>;
        };
        return schema.places.find((q) => q.place === "videos")!.path;
      }),
    ),
  );
  await p.locator("[role=row][data-key]").first().click();
  await p.getByRole("tab", { name: "Choices" }).click();
  const shown = p.getByRole("tabpanel").locator("bdi", { hasText: /^Videos folder \/ Channels/ });
  // The words and the folders as typed, never the stored place's code, on
  // one line and cut at its end.
  await expect(shown).toHaveText(/^Videos folder \/ Channels \/ /);
  expect(
    await shown.evaluate((el) => ({
      cut: el.scrollWidth > el.clientWidth,
      lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
    })),
  ).toEqual({ cut: true, lines: 1 });
  // Its whole is in the hint, as the core's folder for the place, then the
  // folders as typed, reached with Tab.
  await tabTo(p, shown, "the folder's value");
  const hint = p.locator("[data-slot=tooltip-content][data-open]");
  await expect(hint).toHaveText(
    `Videos folder (\u2066${served}\u2069) / Channels / A very long channel folder name / Season 1 / Extras and more extras`,
  );
});

test("Settings' Folder is one field that opens Save to: the usual places each with the folder the core serves for it, then Custom…, which a browser answers with a typed path, refusing a relative one in its dialog; a place is stored by its name and shows as its folder, a path as written", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { width: 1100, height: 800 });
  const served = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const schema = (yield* c.call("get", { ref: { _tag: "schema" } } as never)) as {
          readonly places: ReadonlyArray<{ readonly place: string; readonly path: string }>;
        };
        return new Map(schema.places.map((q) => [q.place, q.path]));
      }),
    ),
  );
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const field = p.locator("[data-defaults]").getByRole("button", { name: /^Folder: / });
  // Nothing set here: it reads, muted, the folder the layer below gives.
  await expect(field).toHaveText(served.get("downloads")!);
  await expect(field).toHaveAccessibleName(`Folder: ${served.get("downloads")}. Choose a folder`);
  await field.click();
  const saveTo = p.getByRole("group", { name: "Save to" });
  // Every place the core serves, each with the folder the core has for it, and Home, the path ~.
  await expect(saveTo.getByRole("button")).toHaveCount(served.size + 1);
  const movies = served.get("videos")!.endsWith("Movies") ? "Movies" : "Videos";
  for (const [place, name] of [
    ["downloads", "Downloads"],
    ["music", "Music"],
    ["videos", movies],
    ["desktop", "Desktop"],
    ["documents", "Documents"],
    ["pictures", "Pictures"],
  ] as const)
    await expect(saveTo.getByRole("button", { name: new RegExp(`^${name}`) })).toContainText(
      served.get(place)!,
    );
  await expect(saveTo.getByRole("button", { name: /^Home/ })).toContainText("~");
  await saveTo.getByRole("button", { name: new RegExp(`^${movies}`) }).click();
  await expect(field).toHaveText(served.get("videos")!);
  await expect(field).toHaveAccessibleName(`Folder: ${served.get("videos")}. Choose a folder`);
  // Stored by its name: it is pressed when the list opens again.
  await field.click();
  await expect(saveTo.getByRole("button", { name: new RegExp(`^${movies}`) })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await saveTo.getByRole("button", { name: /^Home/ }).click();
  await expect(field).toHaveText("~");
  await field.click();
  await expect(saveTo.getByRole("button", { name: /^Home/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Custom…, in a browser, asks for a path to type.
  await p.getByRole("button", { name: /^Custom/ }).click();
  const typed = p.getByRole("dialog", { name: "Save to" });
  // A relative path names no folder: refused where it was typed, the dialog staying.
  await typed.getByRole("textbox").fill("srv/media");
  await typed.getByRole("button", { name: "Save to" }).click();
  await expect(typed).toContainText("Not a value this core accepts");
  await typed.getByRole("textbox").fill("/srv/media");
  await typed.getByRole("button", { name: "Save to" }).click();
  await expect(field).toHaveText("/srv/media");
  // The popover and the dialog are gone; a keyboard user is back on the field.
  await expect(field).toBeFocused();
  await field.click();
  await expect(p.getByRole("button", { name: /^Custom/ })).toHaveAttribute("aria-pressed", "true");
});

test("a Folder naming a place with folders under it reads as that place's words and folders, and counts as Custom…, never as the bare place", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { width: 1100, height: 800 });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "defaults" }, patch: { choices: { folder: "videos/Channels" } } }],
        } as never);
      }),
    ),
  );
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const field = p.locator("[data-defaults]").getByRole("button", { name: /^Folder: / });
  await expect(field).toHaveText("Videos folder / Channels");
  await field.click();
  await expect(p.getByRole("button", { name: /^Custom/ })).toHaveAttribute("aria-pressed", "true");
  await expect(p.getByRole("button", { name: /^(Movies|Videos)/ })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("Custom… takes a folder under a usual place as that place with folders under it, the same folder on every computer, and opens at it to edit it", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { width: 1100, height: 800 });
  const videos = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const schema = (yield* c.call("get", { ref: { _tag: "schema" } } as never)) as {
          readonly places: ReadonlyArray<{ readonly place: string; readonly path: string }>;
        };
        return schema.places.find((q) => q.place === "videos")!.path;
      }),
    ),
  );
  const sep = videos.includes("\\") ? "\\" : "/";
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const field = p.locator("[data-defaults]").getByRole("button", { name: /^Folder: / });
  await field.click();
  await p.getByRole("button", { name: /^Custom/ }).click();
  const typed = p.getByRole("dialog", { name: "Save to" });
  await typed.getByRole("textbox").fill(`${videos}${sep}Channels${sep}Music videos`);
  await typed.getByRole("button", { name: "Save to" }).click();
  await expect(field).toHaveText("Videos folder / Channels / Music videos");
  const stored = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const d = (yield* c.call("get", { ref: { _tag: "defaults" } } as never)) as {
            readonly spec: { readonly choices?: { readonly folder?: unknown } };
          };
          return d.spec.choices?.folder;
        }),
      ),
    );
  expect(await stored()).toBe("videos/Channels/Music videos");
  // Custom… opens at the folder it names on this core's computer.
  await field.click();
  await p.getByRole("button", { name: /^Custom/ }).click();
  await expect(typed.getByRole("textbox")).toHaveValue(`${videos}${sep}Channels${sep}Music videos`);
  // The place's own folder is the place itself.
  await typed.getByRole("textbox").fill(videos);
  await typed.getByRole("button", { name: "Save to" }).click();
  await expect(field).toHaveText(videos);
  expect(await stored()).toBe("videos");
});

test("Save to offers Ask, as every choice's select does: a Folder set to Ask reads so, its row pressed", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { width: 1100, height: 800 });
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const field = p.locator("[data-defaults]").getByRole("button", { name: /^Folder: / });
  await field.click();
  await p.getByRole("button", { name: "Ask every time", exact: true }).click();
  await expect(field).toHaveText("Ask every time");
  await field.click();
  await expect(p.getByRole("button", { name: "Ask every time", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(p.getByRole("button", { name: /^Custom/ })).toHaveAttribute("aria-pressed", "false");
  const folder = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const d = (yield* c.call("get", { ref: { _tag: "defaults" } } as never)) as {
          readonly spec: { readonly choices?: { readonly folder?: unknown } };
        };
        return d.spec.choices?.folder;
      }),
    ),
  );
  expect(folder).toBe("ask");
});

/**
 * How a one-line path shows, `el` being the element that holds its text:
 * whether the box that clips it cuts it, whether its end is in view at that
 * box's right (a path reads left to right in every language), and its text
 * and hint.
 */
const pathShown = (el: Element) => {
  let clip: Element = el;
  while (getComputedStyle(clip).overflowX !== "hidden" && clip.parentElement)
    clip = clip.parentElement;
  const box = clip.getBoundingClientRect();
  // The text's own box, which overflows the clip where it is cut.
  const range = document.createRange();
  range.selectNodeContents(el);
  const text = range.getBoundingClientRect();
  return {
    cut: text.width > box.width + 1,
    endInView: Math.abs(text.right - box.right) <= 1,
    text: el.textContent,
    hint: el.closest("[title]")?.getAttribute("title"),
  };
};

test("Save to's places, Custom… and the Folder field each show a path too long for them on one line with its end in view, the start giving way, the whole path as its hint, in a right-to-left window too, at the tile's end", async () => {
  const custom = "/srv/media/A folder of downloads with a very long name/Season one/Music videos";
  const { page: p, scenario } = await journey(browser, "fresh", { width: 800, height: 700 });
  const served = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "defaults" }, patch: { choices: { folder: custom } } }],
        } as never);
        const schema = (yield* c.call("get", { ref: { _tag: "schema" } } as never)) as {
          readonly places: ReadonlyArray<{ readonly place: string; readonly path: string }>;
        };
        return schema.places.find((q) => q.place === "downloads")!.path;
      }),
    ),
  );
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const field = p.locator("[data-defaults]").getByRole("button", { name: /^Folder: / });
  await expect(field).toHaveText(custom);
  await field.click();
  const downloads = p
    .getByRole("group", { name: "Save to" })
    .getByRole("button", { name: /^Downloads/ });
  const shown = {
    field: field.getByText(custom, { exact: true }),
    downloads: downloads.getByText(served, { exact: true }),
    custom: p.getByRole("button", { name: /^Custom/ }).getByText(custom, { exact: true }),
  };
  for (const dir of ["ltr", "rtl"]) {
    if (dir === "rtl")
      await p.evaluate(() => {
        document.documentElement.dir = "rtl";
      });
    for (const [where, el] of Object.entries(shown))
      expect({ where, dir, ...(await el.evaluate(pathShown)) }).toEqual({
        where,
        dir,
        // A short home's Downloads folder may fit its tile; the long path never does.
        cut: where === "downloads" ? expect.any(Boolean) : true,
        endInView: true,
        text: where === "downloads" ? served : custom,
        hint: where === "downloads" ? served : custom,
      });
  }
  // At the tile's end, past its name: the left in a right-to-left window.
  const name = await downloads.getByText("Downloads", { exact: true }).boundingBox();
  const path = await shown.downloads.boundingBox();
  expect(path!.x + path!.width).toBeLessThanOrEqual(name!.x);
});

test("the profile's bar names a folder set to a path by the path's end, the start giving way, the whole path as its hint", async () => {
  // Absolute on the core's computer, so the bar shows it as typed: on Windows
  // the core reads a path from the root as one on the current drive.
  const root = process.platform === "win32" ? "C:/srv/media" : "/srv/media";
  const custom = `${root}/${"A folder with a very long name/".repeat(6)}Music videos`;
  const { page: p, scenario } = await journey(browser, "fresh", { width: 1100, height: 800 });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "defaults" }, patch: { choices: { folder: custom } } }],
        } as never);
      }),
    ),
  );
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const bar = p.getByRole("button", { name: /^Profile: .*Switch profile$/ });
  await expect(bar).toHaveAccessibleName(new RegExp(`saves to .*${custom}`));
  expect(await bar.getByText(custom, { exact: true }).evaluate(pathShown)).toEqual({
    cut: true,
    endInView: true,
    text: custom,
    hint: custom,
  });
});

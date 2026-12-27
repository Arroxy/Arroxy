// A folder choice that names a place, as the screens show it: the
// place's words, true on every OS, and the folder the core has for it.
// Shows: choices, settings.
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import type { Browser } from "playwright";
import { connect } from "@arroxy/client/node/connect";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("Settings' Folder is one field that opens Save to: the usual places each with the folder the core serves for it, then Custom…, which a browser answers with a typed path, refusing a relative one in its dialog; a place is stored by its name and shows as its folder, a path as written", async () => {
  const { page: p, scenario } = await journey(browser, "fresh", { width: 1100, height: 800 });
  const served = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        // These alone, as the window asks: the whole record takes the core
        // seconds to build on a slow machine, in which it answers no one.
        const { fields: schema } = (yield* c.call("get", {
          ref: { _tag: "schema" },
          fields: ["places", "home"],
        } as never)) as {
          readonly fields: {
            readonly places: ReadonlyArray<{ readonly place: string; readonly path: string }>;
            readonly home: string;
          };
        };
        // As the window shows a path: the home folder at its start as `~`
        // (DESIGN.md), a folder outside it, as a moved one on Windows, whole.
        const shown = (at: string) =>
          at.startsWith(schema.home) ? `~${at.slice(schema.home.length)}` : at;
        return new Map(schema.places.map((q) => [q.place, shown(q.path)]));
      }),
    ),
  );
  await p.getByRole("button", { name: "Settings" }).first().click();
  await p
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const field = p.getByRole("button", { name: /^Folder: / });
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

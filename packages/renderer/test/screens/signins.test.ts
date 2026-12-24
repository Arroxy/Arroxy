// Sites on a real core, as a user picks where a site's sign-in comes from.
// Shows: signins.
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { answer, picks } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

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

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { entries, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import { localesOf, PACKAGES } from "../i18n.ts";
import { loadScreens, namesScreen, screenProblems } from "./screens.ts";

const root = path.join(import.meta.dirname, "..", "..");

it("sees a screen named mid-sentence, and not a sentence's first word, a longer name or the Downloads folder", () => {
  expect(namesScreen("A download is removed from Done after 5 seconds", "Done")).toBe(true);
  expect(namesScreen("Pick other keys in Settings.", "Settings")).toBe(true);
  expect(namesScreen("{count} finished. They're in Done.", "Done")).toBe(true);
  expect(namesScreen("Done", "Done")).toBe(false);
  expect(namesScreen("Settings changes any later", "Settings")).toBe(false);
  expect(namesScreen("allow Arroxy in System Settings", "Settings")).toBe(false);
  expect(namesScreen("Download it to your Downloads folder", "Downloads")).toBe(false);
  expect(namesScreen("nothing is done yet", "Done")).toBe(false);
  // A name that is no everyday word names the screen wherever it stands.
  expect(namesScreen("Explore holds no cookies.", "Explore", false)).toBe(true);
  expect(namesScreen("Clear Explore's data", "Explore", false)).toBe(true);
  expect(namesScreen("explore sites", "Explore", false)).toBe(false);
});

it("refuses a translation that names a screen in any form but its label", () => {
  const labels = { Done: { label: "Завершені", everyday: true } };
  const english = "A download is removed from Done after 5 seconds";
  expect(screenProblems(english, "зникає зі списку «Завершені»", labels)).toEqual([]);
  expect(screenProblems(english, "зникає зі списку «Готово»", labels)).toEqual([
    "names the Done screen: write its label «Завершені» unchanged",
  ]);
  expect(screenProblems(english, "у Завершених", labels)).toHaveLength(1);
  // A form that starts with the label is another form of it.
  const explore = { Explore: { label: "Огляд", everyday: false } };
  expect(screenProblems("Sign in to it in Explore.", "Увійдіть в Огляді.", explore)).toHaveLength(
    1,
  );
  expect(screenProblems("Sign in to it in Explore.", "Увійдіть в «Огляд».", explore)).toEqual([]);
  expect(screenProblems(english, "зникає", {})).toEqual([]);
});

it("refuses a screen's own title or Open button that writes another word than its label", () => {
  // "Settings" alone, or after "Open", reads as an everyday word at a sentence's start.
  const settings = { label: "Configuración", everyday: true, named: true };
  expect(screenProblems("Settings", "Ajustes", { Settings: settings })).toEqual([
    "names the Settings screen: write its label «Configuración» unchanged",
  ]);
  expect(screenProblems("Open Settings", "Abrir Ajustes", { Settings: settings })).toHaveLength(1);
  expect(screenProblems("Open Settings", "Abrir Configuración", { Settings: settings })).toEqual(
    [],
  );
  // The same words in a string no list names are no naming of the screen.
  expect(
    screenProblems("Settings", "Ajustes", { Settings: { ...settings, named: false } }),
  ).toEqual([]);
});

it("writes each screen's label unchanged wherever a shipped language names the screen", () => {
  const screens = loadScreens(root);
  const read = (pkg: string, lang: string) => {
    const file = path.join(localesOf(pkg, root), `${lang}.json`);
    return new Map(
      fs.existsSync(file)
        ? entries(JSON.parse(fs.readFileSync(file, "utf8")) as Catalog).map((e) => [e.path, e.text])
        : [],
    );
  };
  // Each screen's English label is the name the English sentences use.
  for (const [name, screen] of Object.entries(screens)) {
    const [pkg, key] = screen.label.split(":") as [string, string];
    expect(read(pkg, "en").get(key), name).toBe(name);
    // Each string listed as its name exists and names it.
    for (const at of screen.names ?? []) {
      const [npkg, nkey] = at.split(":") as [string, string];
      expect(read(npkg, "en").get(nkey), `${name}: ${at}`).toMatch(new RegExp(name, "i"));
    }
  }
  const langs = fs
    .readdirSync(localesOf("renderer", root))
    .filter((f) => f.endsWith(".json") && !f.includes(".source.") && f !== "en.json")
    .map((f) => f.slice(0, -".json".length));
  expect(langs.length).toBeGreaterThan(0);
  const found = langs.flatMap((lang) => {
    const labels = Object.fromEntries(
      Object.entries(screens).flatMap(([name, screen]) => {
        const [pkg, key] = screen.label.split(":") as [string, string];
        const label = read(pkg, lang).get(key);
        return label === undefined ? [] : [[name, { label, everyday: screen.everyday === true }]];
      }),
    );
    return PACKAGES.flatMap((pkg) => {
      const english = read(pkg, "en");
      return [...read(pkg, lang)].flatMap(([key, text]) =>
        screenProblems(
          english.get(key) ?? "",
          text,
          Object.fromEntries(
            Object.entries(labels).map(([name, l]) => [
              name,
              { ...l, named: screens[name]!.names?.includes(`${pkg}:${key}`) === true },
            ]),
          ),
        ).map((w) => `${lang} ${pkg}:${key}: ${w}`),
      );
    });
  });
  expect(found).toEqual([]);
});

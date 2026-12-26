import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";
import { entries, type Catalog } from "../../packages/client/src/catalogCheck.ts";
import { localesOf, PACKAGES } from "../i18n.ts";
import { loadScreens, screenProblems, settingNames } from "./screens.ts";

const root = path.join(import.meta.dirname, "..", "..");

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
  const settings = settingNames(
    PACKAGES.flatMap((pkg) => [...read(pkg, "en")].map(([path, text]) => ({ path, text }))),
  );
  const found = langs.flatMap((lang) => {
    const labels = Object.fromEntries(
      Object.entries(screens).flatMap(([name, screen]) => {
        const [pkg, key] = screen.label.split(":") as [string, string];
        const label = read(pkg, lang).get(key);
        return label === undefined
          ? []
          : [[name, { label, everyday: screen.everyday === true, settings }]];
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

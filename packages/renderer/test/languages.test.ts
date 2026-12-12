// The languages a picker lists: the person's own and the link's first, any
// already picked next, then every other language by name; a search ignores
// case and accents.
import { describe, expect, it } from "vitest";
import { languageOptions } from "../src/view/languages.ts";

const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "code" });
const name = (tag: string) => names.of(tag) ?? tag;
const tags = (o: Partial<Parameters<typeof languageOptions>[1]>) =>
  languageOptions(name, { own: "en", site: [], picked: [], query: "", ...o }).map((l) => l.tag);

describe("The language picker's list", () => {
  it("lists the person's own language, then the link's, then those already picked, then every other by name, each once", () => {
    const all = tags({ own: "uk-UA", site: ["ja", "uk"], picked: ["pt-BR", "ja"] });
    expect(all.slice(0, 4)).toEqual(["uk", "ja", "pt-BR", "ab"]);
    expect(all.filter((t) => t === "uk" || t === "ja")).toHaveLength(2);
    expect(all).toContain("zu");
    expect(all.length).toBeGreaterThan(150);
  });

  it("finds a language by its name or its tag, ignoring case and accents, and a regional tag already picked by its regional name", () => {
    expect(tags({ query: "GERMAN" })).toContain("de");
    expect(tags({ query: "ukr" })).toEqual(["uk"]);
    expect(tags({ query: "fr", own: "de" }).slice(0, 2)).toContain("fr");
    expect(tags({ query: "brazil", picked: ["pt-BR"] })).toEqual(["pt-BR"]);
    expect(tags({ query: "xyzzy" })).toEqual([]);
  });
});

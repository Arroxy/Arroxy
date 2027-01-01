// The languages a picker lists: the person's own and the link's first, any
// already picked next, then every other language the window can name, by
// name; a search ignores case and accents.
import { describe, expect, it } from "vitest";
import { languageOptions } from "../src/view/languages.ts";

const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
const name = (tag: string) => names.of(tag);
const unnamed = (tag: string) => `Language \u201c${tag}\u201d`;
const tags = (o: Partial<Parameters<typeof languageOptions>[1]>) =>
  languageOptions(name, { own: "en", site: [], picked: [], query: "", unnamed, ...o }).map(
    (l) => l.tag,
  );

describe("The language picker's list", () => {
  it("finds a language by its name or its tag, ignoring case and accents, and a regional tag already picked by its regional name", () => {
    expect(tags({ query: "GERMAN" })).toContain("de");
    expect(tags({ query: "ukr" })).toEqual(["uk"]);
    expect(tags({ query: "fr", own: "de" }).slice(0, 2)).toContain("fr");
    expect(tags({ query: "brazil", picked: ["pt-BR"] })).toEqual(["pt-BR"]);
    expect(tags({ query: "xyzzy" })).toEqual([]);
  });
});

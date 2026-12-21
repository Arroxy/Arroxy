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

  it("leaves out a language the window can't name unless it is the person's own, the link's or picked, which read in words that show the tag, and tells two under one name apart by tag", () => {
    // As Chromium's smaller ICU names them: no name for aa, ab and ae, nor
    // for a rare one a link carries, such as Morisyen (mfe); Twi (tw) under
    // its macrolanguage's name, Akan, as CLDR does.
    const thin = (tag: string) => (["aa", "ab", "ae", "mfe"].includes(tag) ? undefined : name(tag));
    const of = (o: Partial<Parameters<typeof languageOptions>[1]>) =>
      languageOptions(thin, { own: "en", site: [], picked: [], query: "", unnamed, ...o });
    const all = of({});
    expect(all.filter((l) => l.name === l.tag)).toEqual([]);
    expect(all.map((l) => l.tag)).not.toContain("aa");
    expect(all.map((l) => l.tag)).not.toContain("ab");
    expect(all.map((l) => l.tag)).not.toContain("ae");
    expect(all.filter((l) => l.name.startsWith("Akan"))).toEqual([
      { tag: "ak", name: "Akan" },
      { tag: "tw", name: "Akan (tw)" },
    ]);
    expect(of({ query: "tw" }).map((l) => l.tag)).toContain("tw");
    // One the window can't name stays where the person, the link or a pick has it, in words.
    expect(of({ own: "ae", site: ["mfe", "ab"], picked: ["aa"] }).slice(0, 4)).toEqual([
      { tag: "ae", name: "Language \u201cae\u201d" },
      { tag: "mfe", name: "Language \u201cmfe\u201d" },
      { tag: "ab", name: "Language \u201cab\u201d" },
      { tag: "aa", name: "Language \u201caa\u201d" },
    ]);
    expect(of({ query: "mfe", site: ["mfe"] }).map((l) => l.tag)).toEqual(["mfe"]);
  });
});

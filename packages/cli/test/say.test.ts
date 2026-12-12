import { expect, it } from "vitest";
import { language, say } from "../src/say.ts";

it("speaks the first of LC_ALL, LC_MESSAGES and LANG that is set, matched to the shipped languages, and English for C and POSIX", () => {
  const shipped = ["en", "de", "pt-BR"];
  const speaks = (env: Record<string, string>) => language(env, shipped);
  expect(speaks({ LC_ALL: "de_DE.UTF-8", LC_MESSAGES: "pt_BR", LANG: "en_US" })).toBe("de");
  expect(speaks({ LC_ALL: "", LC_MESSAGES: "pt_PT.UTF-8", LANG: "de_DE" })).toBe("pt-BR");
  expect(speaks({ LANG: "de_DE.UTF-8" })).toBe("de");
  expect(speaks({ LC_ALL: "C", LANG: "de_DE.UTF-8" })).toBe("en");
  expect(speaks({ LC_MESSAGES: "POSIX", LANG: "de_DE" })).toBe("en");
  expect(speaks({ LANG: "fr_FR" })).toBe("en");
});

it("speaks English when the environment asks for C, POSIX, nothing or a language with no words", () => {
  for (const env of [
    {},
    { LANG: "C" },
    { LC_ALL: "POSIX", LANG: "de_DE.UTF-8" },
    { LANG: "xx_XX" },
  ])
    expect(language(env), JSON.stringify(env)).toBe("en");
  expect(language({ LANG: "en_GB.UTF-8" })).toBe("en");
});

it("says the key itself where the catalog has no words for it", () => {
  expect(say("no.such.sentence")).toBe("no.such.sentence");
});

it("says a report's screenshot limit in the singular for one and the plural for several", () => {
  const limit = (max: number) =>
    say("feedback.tooManyScreenshots", { max, given: 5, help: "arroxy feedback send --help" });
  expect(limit(1)).toContain("at most 1 screenshot,");
  expect(limit(3)).toContain("at most 3 screenshots,");
});

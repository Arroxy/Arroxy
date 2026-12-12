import { expect, it } from "vitest";
import { envLanguages, languageShown, matchLanguage } from "../src/language.ts";

// What release 1 ships.
const shipped = [
  "en",
  "es",
  "ru",
  "fr",
  "pt-BR",
  "zh-Hans",
  "de",
  "nl",
  "tr",
  "ja",
  "ar",
  "it",
  "ko",
  "uk",
];
const fit = (...system: string[]) => languageShown(undefined, system, shipped).shown;

it("gives the same language in another region to the shipped region", () => {
  expect(fit("pt-PT")).toBe("pt-BR");
  expect(fit("pt")).toBe("pt-BR");
  expect(fit("de-AT")).toBe("de");
  expect(fit("en-GB")).toBe("en");
  expect(fit("es-419")).toBe("es");
});

it("gives Simplified Chinese to every Chinese that is written in it, and no other script", () => {
  for (const tag of ["zh", "zh-CN", "zh-SG", "zh-Hans", "zh-Hans-CN"])
    expect(fit(tag), tag).toBe("zh-Hans");
  for (const tag of ["zh-TW", "zh-HK", "zh-Hant", "zh-Hant-TW", "zh-MO"])
    expect(fit(tag), tag).toBe("en");
});

it("takes the preferred languages in order, and English when none is shipped", () => {
  expect(fit("zh-TW", "ja")).toBe("ja");
  expect(fit("xx", "fr-CA", "de")).toBe("fr");
  expect(fit("sv", "fi")).toBe("en");
  expect(fit()).toBe("en");
  expect(matchLanguage(["sv"], shipped)).toBeUndefined();
  expect(fit("not a tag", "uk")).toBe("uk");
  expect(fit("und", "uk")).toBe("uk");
  expect(fit("pt_PT")).toBe("pt-BR");
});

it("keeps a language added later matched with no edit, the exact tag first among regions", () => {
  const later = [...shipped, "pt-PT", "zh-Hant"];
  const fitLater = (tag: string) => languageShown(undefined, [tag], later).shown;
  expect(fitLater("pt-PT")).toBe("pt-PT");
  expect(fitLater("pt-AO")).toBe("pt-BR");
  expect(fitLater("pt")).toBe("pt-BR");
  expect(fitLater("zh-TW")).toBe("zh-Hant");
  expect(fitLater("zh-CN")).toBe("zh-Hans");
});

it("shows a Language setting that has words whatever the system asks for, and one that has none gives way to the system's languages, naming its language as what has no words", () => {
  expect(languageShown("de-AT", ["fr"], shipped)).toEqual({ shown: "de" });
  expect(languageShown("pl", ["de-DE", "fr"], shipped)).toEqual({ shown: "de", lacking: "pl" });
  expect(languageShown("pl", ["sv", "fr"], shipped)).toEqual({ shown: "fr", lacking: "pl" });
  expect(languageShown("pl", ["pl-PL"], shipped)).toEqual({ shown: "en", lacking: "pl" });
  expect(languageShown("pl", [], shipped)).toEqual({ shown: "en", lacking: "pl" });
  expect(languageShown("sv-FI", ["de"], shipped)).toEqual({ shown: "de", lacking: "sv" });
  expect(languageShown("not a tag", ["de"], shipped)).toEqual({
    shown: "de",
    lacking: "not a tag",
  });
});

it("following the system, names the system's first language as what has no words only when none of its languages has words", () => {
  for (const setting of [undefined, ""]) {
    expect(languageShown(setting, ["pl-PL", "sv"], shipped)).toEqual({
      shown: "en",
      lacking: "pl",
    });
    expect(languageShown(setting, ["zh-TW"], shipped)).toEqual({ shown: "en", lacking: "zh-Hant" });
    expect(languageShown(setting, ["pl-PL", "de"], shipped)).toEqual({ shown: "de" });
    expect(languageShown(setting, ["pl-PL", "en-US"], shipped)).toEqual({ shown: "en" });
    expect(languageShown(setting, ["not a tag", "pl"], shipped)).toEqual({
      shown: "en",
      lacking: "pl",
    });
    expect(languageShown(setting, [], shipped)).toEqual({ shown: "en" });
  }
});

it("reads a command line's language from LC_ALL, then LC_MESSAGES, then LANG, and C and POSIX as English", () => {
  expect(envLanguages({ LC_ALL: "pt_BR.UTF-8", LC_MESSAGES: "de_DE", LANG: "fr_FR" })).toEqual([
    "pt-BR",
  ]);
  expect(envLanguages({ LC_ALL: "", LC_MESSAGES: "de_DE.UTF-8", LANG: "fr_FR" })).toEqual([
    "de-DE",
  ]);
  expect(envLanguages({ LANG: "uk_UA.UTF-8@euro" })).toEqual(["uk-UA"]);
  expect(envLanguages({ LC_ALL: "C", LANG: "de_DE" })).toEqual([]);
  expect(envLanguages({ LANG: "POSIX" })).toEqual([]);
  expect(envLanguages({ LANG: "C.UTF-8" })).toEqual([]);
  expect(envLanguages({})).toEqual([]);
});

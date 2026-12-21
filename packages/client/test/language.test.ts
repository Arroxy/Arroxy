import { expect, it } from "vitest";
import { languageShown, matchLanguage, shippedLanguages } from "../src/language.ts";

// A shipped list without Polish or Traditional Chinese, so the tests below can
// use them as languages with no words.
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

it("gives each Chinese the shipped Chinese of its own script, never the other, and Polish of any region Polish", () => {
  const real = (tag: string) => languageShown(undefined, [tag], shippedLanguages).shown;
  for (const tag of ["zh", "zh-CN", "zh-SG", "zh-Hans", "zh-Hans-CN"])
    expect(real(tag), tag).toBe("zh-Hans");
  for (const tag of ["zh-TW", "zh-HK", "zh-Hant", "zh-Hant-TW", "zh-MO"])
    expect(real(tag), tag).toBe("zh-Hant");
  expect(real("pl-PL")).toBe("pl");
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

it("shows a Language setting that has words whatever the system asks for, and one that has none gives way to the system's languages, naming its language as what has no words", () => {
  expect(languageShown("de-AT", ["fr"], shipped)).toEqual({ shown: "de" });
  expect(languageShown("pl", ["de-DE", "fr"], shipped)).toEqual({ shown: "de", lacking: "pl" });
  expect(languageShown("pl", ["sv", "fr"], shipped)).toEqual({ shown: "fr", lacking: "pl" });
  expect(languageShown("pl", ["pl-PL"], shipped)).toEqual({ shown: "en", lacking: "pl" });
  expect(languageShown("pl", [], shipped)).toEqual({ shown: "en", lacking: "pl" });
  expect(languageShown("sv-FI", ["de"], shipped)).toEqual({ shown: "de", lacking: "sv" });
});

// Whether a tag names a language is the same rule on every runtime: the
// desktop app's trimmed ICU names fewer languages than Node's, so the rule
// reads no language names.
it("a Language setting that names no language follows the system, with nothing to ask for, and one that does is asked for on any runtime", () => {
  for (const none of ["not a tag", "und", "polish", "qaa", "sgn", "mis", "mul", "zxx"])
    expect(languageShown(none, ["de"], shipped), none).toEqual({ shown: "de" });
  // Real languages a Chromium build's ICU has no name for.
  for (const real of ["bo", "se", "sat"])
    expect(languageShown(real, ["de"], shipped), real).toEqual({ shown: "de", lacking: real });
  expect(languageShown(undefined, ["se-NO", "nb-NO"], shipped)).toEqual({
    shown: "en",
    lacking: "se",
  });
});

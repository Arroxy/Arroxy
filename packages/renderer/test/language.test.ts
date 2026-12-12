import { expect, it } from "vitest";
import { languageName } from "../src/view/language.ts";

// What Settings' Language box and list show for a stored language tag.
it.each([
  ["de", "en", "Deutsch (German)"],
  ["en", "en", "English"],
  ["pt_BR", "en", "pt_BR"],
])("names %s in a %s window as %s", (tag, lang, shown) => {
  expect(languageName(tag, lang)).toBe(shown);
});

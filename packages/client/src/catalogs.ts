// Every shipped language's catalog, loaded up front, for a client that runs
// as one process from local files and may say anything in any language,
// such as the CLI and the shell.  A window loads only the language it shows
// (`catalogFile`, `language.ts`), which lists the same languages.

import ar from "./locales/ar.json" with { type: "json" };
import en from "./locales/en.json" with { type: "json" };
import uk from "./locales/uk.json" with { type: "json" };
import ko from "./locales/ko.json" with { type: "json" };
import ja from "./locales/ja.json" with { type: "json" };
import it from "./locales/it.json" with { type: "json" };
import nl from "./locales/nl.json" with { type: "json" };
import tr from "./locales/tr.json" with { type: "json" };
import de from "./locales/de.json" with { type: "json" };
import es from "./locales/es.json" with { type: "json" };
import ptBR from "./locales/pt-BR.json" with { type: "json" };
import fr from "./locales/fr.json" with { type: "json" };
import zhHans from "./locales/zh-Hans.json" with { type: "json" };
import ru from "./locales/ru.json" with { type: "json" };
import zhHant from "./locales/zh-Hant.json" with { type: "json" };
import pl from "./locales/pl.json" with { type: "json" };

/**
 * Each language's catalog, by its BCP 47 tag: English whole, the others as
 * `pnpm i18n` made them, holding only what was translated and passed its
 * checks, so a key one lacks reads as English.
 */
export const catalogs = {
  en,
  uk,
  ar,
  ru,
  "zh-Hans": zhHans,
  fr,
  "pt-BR": ptBR,
  es,
  de,
  tr,
  nl,
  it,
  ja,
  ko,
  "zh-Hant": zhHant,
  pl,
} as const;

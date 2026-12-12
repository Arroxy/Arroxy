// The command line's own sentences, in the language its environment asks for
// (ARCHITECTURE.md, Languages): the client catalog's `cli` words, found by
// `LC_ALL`, then `LC_MESSAGES`, then `LANG`.  Command names, flags, the help
// built from the core's schema and `--json` output never pass through here.

import { catalogs } from "@arroxy/client/catalogs";
import { envLanguages, languageShown, shippedLanguages } from "@arroxy/client/language";
import { codeKey, type Translate, translator } from "@arroxy/client/text";

type Env = { readonly [name: string]: string | undefined };

let forcedEnglish = false;

/** What `make` words, in English whatever the environment asks for, for the output that never changes with the language (`--json`). */
export const inEnglish = <T>(make: () => T): T => {
  const was = forcedEnglish;
  forcedEnglish = true;
  try {
    return make();
  } finally {
    forcedEnglish = was;
  }
};

/** The language `env` asks for among the shipped ones, English when none; the process's own by default. */
export const language = (
  env: Env = process.env,
  shipped: ReadonlyArray<string> = shippedLanguages,
): string => (forcedEnglish ? "en" : languageShown(undefined, envLanguages(env), shipped).shown);

/** The translator for that language, for the catalog's coded words. */
export const wordsFor = (env: Env = process.env): Translate => translator(language(env), catalogs);

/**
 * The words of `key` under the catalog's `cli` (`import.noQuestion` is
 * `cli.import.noQuestion`), with `values` for its params; the key itself
 * where the catalog has none.
 */
export const say = (
  key: string,
  values?: Readonly<Record<string, unknown>>,
  lang?: string,
): string =>
  (lang === undefined ? wordsFor() : translator(lang, catalogs))(codeKey("cli", key), {
    ...values,
    defaultValue: key,
  });

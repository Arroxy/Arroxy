// The desktop app's own sentences (menus, tray, dialogs, notices), in the
// language of its window: the device's Language setting when the catalogs
// have it, else the system's languages in order, matched to the nearest the
// catalogs have (ARCHITECTURE.md, Languages).  Plain Node, so tests run it without
// Electron.

import { catalogs } from "@arroxy/client/catalogs";
import { languageShown } from "@arroxy/client/language";
import { callFailureText } from "@arroxy/client/live";
import { codeKey, type Translate, translator } from "@arroxy/client/text";

type Lang = Parameters<typeof translator>[0];

let shown: Lang = "en";
let words: Translate = translator(shown, catalogs);

/**
 * Sets the language the shell speaks from the device's setting (empty or
 * none for the system's) and the system's languages; says whether it changed,
 * so what was built in the old one, such as a menu, is built again.
 */
export const speak = (setting: string | undefined, system: ReadonlyArray<string>): boolean => {
  const next = languageShown(setting, system).shown as Lang;
  if (next === shown) return false;
  shown = next;
  words = translator(next, catalogs);
  return true;
};

/** The language the shell speaks now. */
export const spoken = (): string => shown;

/** The translator for the language spoken now, for the catalog's coded words. */
export const translate = (): Translate => words;

/**
 * The words of `key` under the catalog's `shell` (`tray.quit` is
 * `shell.tray.quit`), with `values` for its params; the key itself where the
 * catalog has none.
 */
export const say = (key: string, values?: Readonly<Record<string, unknown>>): string =>
  words(codeKey("shell", key), { ...values, defaultValue: key });

/**
 * A failure as the shell hands it to its window: why, in the language spoken
 * now (`callFailureText`), so the window shows it as it comes.
 */
export const failureSaid = (e: unknown): Error => new Error(callFailureText(words, e));

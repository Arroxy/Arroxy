// The app's screens as its prose names them: "removed from Downloads", "Pick
// other keys in Settings".  A sentence that names a screen must write the
// screen's own label, as the language's catalog gives it, unchanged, so a
// person looks for the word the sidebar shows.  `i18n/screens.json` maps each
// screen's English name to the catalog key of its label
// (`renderer:nav.queue`), and says whether the name is also an everyday word
// ("Downloads"), which names the screen only mid-sentence; a name
// that is no everyday word ("Explore") names it wherever it stands.  A string
// that is the screen's name as a whole (its title, "Settings sections") or the
// object of "Open" ("Open Settings") reads as an everyday word at a
// sentence's start, so the screen lists its keys (`names`) and each names it
// whatever its English says.  The script takes the label from the language's
// catalog, gives it to the models with the glossary, and refuses a
// translation that names the screen without it.

import * as fs from "node:fs";
import * as path from "node:path";

/**
 * One screen: where its label is, `<package>:<dotted key>`, whether its
 * English name is also an everyday word, and the keys, in the same form, of
 * the strings that are its name (a title, an "Open" button) rather than a
 * sentence that mentions it.
 */
export type Screen = {
  readonly label: string;
  readonly everyday?: boolean;
  readonly names?: ReadonlyArray<string>;
};

/** `i18n/screens.json`, by the screens' English names, or none. */
export const loadScreens = (base: string): Readonly<Record<string, Screen>> => {
  const file = path.join(base, "i18n", "screens.json");
  return fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Screen>)
    : {};
};

/** A language's label for each screen whose label is translated, by the screen's English name; `named` when the string at hand is the screen's name, whatever its English says. */
export type Labels = Readonly<
  Record<
    string,
    {
      readonly label: string;
      readonly everyday: boolean;
      readonly named?: boolean;
      /** The English setting names and Settings' page names (`settingNames`), which name no screen though they hold its name. */
      readonly settings?: ReadonlyArray<string>;
    }
  >
>;

/**
 * The names in English of the app's settings and of Settings' own pages, from
 * every package's strings: those under `setting.` that are a name, not a hint
 * or a sentence ("Downloads at once"), and those under `settings.section.`
 * ("Profiles for links").
 */
export const settingNames = (
  english: ReadonlyArray<{ readonly path: string; readonly text: string }>,
): ReadonlyArray<string> =>
  english
    .filter(
      (e) =>
        /^(setting|settings\.section)\./.test(e.path) &&
        !e.path.endsWith("Hint") &&
        !/[.!?{]/.test(e.text) &&
        e.text.includes(" "),
    )
    .map((e) => e.text);

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether `text` names the screen `name`, written as it is, other than as
 * part of one of `settings`' names.  An everyday word names it only after a word in lower
 * case (not at a sentence's start, where it is a button's or a heading's
 * word, nor inside a longer name such as macOS's System Settings) and not as
 * a folder's name (your Downloads folder); any other name wherever it stands
 * as a word.
 */
export const namesScreen = (
  text: string,
  name: string,
  everyday = true,
  settings: ReadonlyArray<string> = [],
): boolean => {
  // Asked for every string, screen and language, and nearly always no: the patterns below cost far more.
  if (!text.includes(name)) return false;
  const word = (s: string) => `(?<![\\p{L}\\p{N}])${escaped(s)}(?![\\p{L}\\p{N}])`;
  const inSetting = settings.flatMap((s) =>
    [...text.matchAll(new RegExp(word(s), "gu"))].map((m) => [m.index, m.index + s.length]),
  );
  return [
    ...text.matchAll(
      new RegExp(
        everyday
          ? `(?<=(?:^|[\\s(«"“{}])\\p{Ll}[\\p{Ll}'’-]*[,;:]?\\s+)${escaped(name)}(?![\\p{L}\\p{N}-])(?!\\s+folder)`
          : `(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}-])`,
        "gu",
      ),
    ),
  ].some((m) => !inSetting.some(([from, to]) => m.index >= from! && m.index < to!));
};

/** Whether `text` names the screen `name` of `labels`: it is the screen's name, or says it as `namesScreen` reads. */
export const namesLabeled = (text: string, name: string, labels: Labels): boolean => {
  const screen = labels[name];
  return (
    screen !== undefined &&
    (screen.named === true || namesScreen(text, name, screen.everyday, screen.settings))
  );
};

/** Why `translation` of `english` names a screen wrong: one line for each screen named without its label, unchanged, nothing joined after it (a word joined before it, as Arabic joins a preposition, keeps the label whole). */
export const screenProblems = (
  english: string,
  translation: string,
  labels: Labels,
): ReadonlyArray<string> =>
  Object.entries(labels)
    .filter(
      ([name, { label }]) =>
        namesLabeled(english, name, labels) &&
        !new RegExp(`${escaped(label)}(?![\\p{L}\\p{N}])`, "u").test(translation),
    )
    .map(([name, { label }]) => `names the ${name} screen: write its label «${label}» unchanged`);

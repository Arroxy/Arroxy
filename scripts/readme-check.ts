// A step of `check:static`: the README in every language works from where it
// is.  README.md is the English one; docs/readme/README.<language>.md are its
// translations.  In each, every relative link and picture must name a file of
// the checkout, and every `#anchor` an id on its page.
//
// A translation's first line names the README.md it was made from, by its git
// blob.  While that is today's, the translation must also hold each link,
// picture and anchor of README.md as often as README.md does, the pictures and
// the anchors in its order, and each picture, the share card too,
// in its own language, but for the few that are English everywhere
// (`ENGLISH_EVERYWHERE`).  Once README.md has changed, the check says
// which translations are behind, with the command that shows what to
// translate, and passes: they may follow later.
//
//   node scripts/readme-check.ts [--release <version>]
//
// With a version, which the release build gives it (release-build.ts), each
// picture must also have been taken of that version (readme-pictures.ts), but
// for those no script takes, and no translation may be behind: a picture of an
// older Arroxy, or a page that lacks what is new, fails no other check.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { picturesTaken } from "./readme-pictures.ts";

const ENGLISH = "README.md";
const TRANSLATIONS = "docs/readme";

/** The app's code of a README's language, which names its pictures' folder, where the file keeps the shorter one it was first published under. */
const LANGUAGE: Readonly<Record<string, string>> = { pt: "pt-BR", zh: "zh-Hans" };

/** The README in `language`, one of the app's, from the checkout's root. */
export const readmeIn = (language: string): string => {
  if (language === "en") return ENGLISH;
  const [short] = Object.entries(LANGUAGE).find(([, code]) => code === language) ?? [language];
  return `${TRANSLATIONS}/README.${short}.md`;
};

/** The pictures a translation shows in English too, which no script of ours takes, and why. */
const ENGLISH_EVERYWHERE: Readonly<Record<string, string>> = {
  [`${TRANSLATIONS}/win-smartscreen-more-info.png`]: "Windows' own window, not Arroxy's",
  [`${TRANSLATIONS}/win-smartscreen-run-anyway.png`]: "Windows' own window, not Arroxy's",
};

/** The id git gives a file that holds `text`. */
export const blobOf = (text: string): string =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(text)}\0${text}`)
    .digest("hex");

/** Where the links and pictures of the page at `file` lead, from the checkout's root, code left out. */
const targets = (file: string, page: string): ReadonlyArray<string> => {
  const text = page.replace(/^ *```[\s\S]*?^ *```/gm, "");
  return [
    ...text.matchAll(/\]\(([^)\s]+)\)/g),
    ...text.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g),
  ].map(([, to = ""]) =>
    /^(?:#|https?:)/.test(to) ? to : path.posix.join(path.posix.dirname(file), to),
  );
};

/** The pictures the page at `file` shows from the checkout, from its root; the web's left out. */
export const picturesShown = (file: string, page: string): ReadonlyArray<string> => [
  ...new Set(targets(file, page).filter((to) => /^(?!https?:).*\.(?:webp|png|jpg)$/.test(to))),
];

const anchors = (page: string): ReadonlyArray<string> =>
  [...page.matchAll(/<a id="([^"]+)">/g)].map(([, id = ""]) => id);

/** The app's code of the language the page at `file` is in. */
const languageOf = (file: string): string => {
  const name = /README\.(.+)\.md$/.exec(file)?.[1] ?? "en";
  return LANGUAGE[name] ?? name;
};

/** The folder of a translation's own pictures; none for README.md. */
const folderOf = (file: string): string | undefined =>
  file === ENGLISH ? undefined : `${TRANSLATIONS}/${languageOf(file)}/`;

/** `to` as every page names it alike, where it is the share card in `language`, whose name is its own. */
const cardAlike = (language: string, to: string): string =>
  /^build\/banners\/(.+)-[a-f0-9]{10}\.jpg$/.exec(to)?.[1] === language
    ? "build/banners/<its language>.jpg"
    : to;

/**
 * What README.md and a translation of it hold alike, each as README.md names
 * it: the page itself stands for the link the others have to it.  Badges are
 * left out, since their words are translated, and so are light pictures, which
 * a translation has only where the picture is the English one.
 */
const shared = (file: string, page: string): ReadonlyArray<string> => {
  const own = folderOf(file);
  return [
    file,
    ...anchors(page).map((id) => `<a id="${id}">`),
    ...targets(file, page)
      .filter((to) => !to.startsWith("https://img.shields.io/") && !to.endsWith("-light.webp"))
      .map((to) => cardAlike(languageOf(file), to))
      .map((to) => (own && to.startsWith(own) ? `${TRANSLATIONS}/${to.slice(own.length)}` : to)),
  ];
};

/** What `all` holds more often than `some`. */
const beyond = (all: ReadonlyArray<string>, some: ReadonlyArray<string>): ReadonlyArray<string> => {
  const left = [...some];
  return all.filter((x) => {
    const at = left.indexOf(x);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
};

/** The pictures and anchors of `held`, whose order is the page's; a sentence's links may change places. */
const placed = (held: ReadonlyArray<string>): string =>
  held.filter((x) => /^<a id=|\.(?:webp|png|jpg)$/.test(x)).join("\n");

/**
 * What is wrong with the pages `files` (path to text, README.md among them),
 * and which translations are behind README.md; `exists` says whether the
 * checkout has a path.
 */
export const readmeFaults = (
  files: Readonly<Record<string, string>>,
  exists: (file: string) => boolean,
): { readonly wrong: ReadonlyArray<string>; readonly behind: ReadonlyArray<string> } => {
  const english = files[ENGLISH]!;
  const wrong: Array<string> = [];
  const behind: Array<string> = [];
  for (const [file, page] of Object.entries(files)) {
    const ids = anchors(page);
    for (const to of new Set(targets(file, page))) {
      if (to.startsWith("#")) {
        if (!ids.includes(to.slice(1))) wrong.push(`${file}: no anchor ${to}`);
      } else if (!/^https?:/.test(to) && !exists(to)) wrong.push(`${file}: no file ${to}`);
    }
    if (file === ENGLISH) continue;
    const from = /^<!-- Translated from README\.md at ([a-f0-9]{40})\. -->\n/.exec(page)?.[1];
    if (from === undefined)
      wrong.push(`${file}: its first line names no ${ENGLISH} it is made from`);
    else if (from !== blobOf(english)) behind.push(`${file}: git diff ${from} ${ENGLISH}`);
    else {
      const [here, there] = [shared(file, page), shared(ENGLISH, english)];
      for (const x of beyond(there, here)) wrong.push(`${file}: lacks ${ENGLISH}'s ${x}`);
      for (const x of beyond(here, there)) wrong.push(`${file}: ${ENGLISH} has no such ${x}`);
      if (placed(here) !== placed(there) && beyond(there, here).length === 0)
        wrong.push(`${file}: its pictures or anchors aren't in ${ENGLISH}'s order`);
      for (const to of targets(file, page))
        if (
          path.posix.dirname(to) === TRANSLATIONS &&
          !to.endsWith(".md") &&
          !(to in ENGLISH_EVERYWHERE)
        )
          wrong.push(`${file}: shows the English ${to}`);
    }
  }
  return { wrong, behind };
};

/** The pictures `files` (as in `readmeFaults`) show that weren't taken of `version`, each with what `taken` says it is of. */
export const picturesBehind = (
  files: Readonly<Record<string, string>>,
  taken: Readonly<Record<string, string>>,
  version: string,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(files)
      .flatMap(([file, page]) => picturesShown(file, page))
      .filter((p) => !(p in ENGLISH_EVERYWHERE) && taken[p] !== version)
      .map((p) => [p, taken[p] === undefined ? "of no known version" : `of ${taken[p]}`]),
  );

if (process.argv[1] === import.meta.filename) {
  const { values } = parseArgs({ options: { release: { type: "string" } } });
  const pages = [
    ENGLISH,
    ...fs
      .readdirSync(TRANSLATIONS)
      .filter((f) => /^README\..+\.md$/.test(f))
      .map((f) => `${TRANSLATIONS}/${f}`),
  ];
  // Line ends as git stores them, where a checkout on Windows changed them.
  const read = (f: string) => fs.readFileSync(f, "utf8").replaceAll("\r\n", "\n");
  const files = Object.fromEntries(pages.map((f) => [f, read(f)]));
  const { wrong, behind } = readmeFaults(files, fs.existsSync);
  const old =
    values.release === undefined
      ? []
      : Object.entries(picturesBehind(files, picturesTaken(), values.release)).map(
          ([picture, was]) => `${picture}: ${was}`,
        );
  if (behind.length > 0)
    console.log(
      `${ENGLISH} has changed since these were translated. Translate what changed, then name today's in the first line (git hash-object ${ENGLISH}):\n  ${behind.join("\n  ")}`,
    );
  if (wrong.length > 0) {
    console.error(`The README's links and pictures:\n  ${wrong.join("\n  ")}`);
  }
  if (old.length > 0)
    console.error(
      `Pictures not taken of ${values.release}. Take them again (node packages/renderer/dev/readme-all.ts) and look through its page:\n  ${old.join("\n  ")}`,
    );
  if (wrong.length > 0 || old.length > 0 || (values.release !== undefined && behind.length > 0))
    process.exit(1);
}

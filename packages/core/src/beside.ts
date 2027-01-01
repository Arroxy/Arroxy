// Which subtitle files belong to which video in a folder that Arroxy didn't
// fill, told by their names alone.

import * as path from "node:path";

/** Subtitles Arroxy can read as text; pictures of text, as VobSub's and PGS's, are none. */
const SUBTITLES: ReadonlySet<string> = new Set([".srt", ".vtt", ".ass", ".ssa"]);
/** Folders beside a video that people and programs keep its subtitles in. */
const FOLDERS: ReadonlySet<string> = new Set(["subtitles", "subs", "sub"]);
/** Whether `name`, a folder's, is one that holds the subtitles of the videos beside it. */
export const holdsSubtitles = (name: string) => FOLDERS.has(name.toLowerCase());
export const isSubtitle = (name: string) => SUBTITLES.has(path.extname(name).toLowerCase());

/** What a name says of its subtitles beside the language. */
const MARKS: ReadonlySet<string> = new Set(["forced", "sdh", "cc", "hi", "default", "full"]);

export interface Beside {
  /** The subtitle file, as given. */
  readonly file: string;
  /** The language its name says, as a BCP 47 tag; absent where it says none. */
  readonly language?: string;
  /** Whether it holds only the lines in a foreign language, which is no whole text. */
  readonly forced?: true;
}

const stemOf = (file: string) => path.basename(file, path.extname(file));
// Names come composed from one drive and decomposed from another, in any case.
const folded = (name: string) => name.normalize("NFC").toLowerCase();
/** A file's name without its ending, as names are compared here. */
export const foldedStem = (file: string) => folded(stemOf(file));
/**
 * The longest of `names` that `stem` is, or starts with up to a dot, a space, a
 * dash, an underscore or a bracket; "" for none.  All are as `foldedStem` gives them.
 */
export const longestStart = (
  stem: string,
  names: { readonly has: (name: string) => boolean },
): string => {
  let own = stem;
  while (own !== "" && !names.has(own)) {
    const cut = own.replace(/[.\s_\-[(][^.\s_\-[(]*$/, "");
    own = cut === own ? "" : cut;
  }
  return own;
};

// A tag this runtime knows a language's name for, so `.part1` or `.web` is
// never taken for one: `en`, `pt-BR`, `zh-Hans`, `eng`.
const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
const languageOf = (word: string): string | undefined => {
  if (!/^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(word)) return undefined;
  try {
    const [tag] = Intl.getCanonicalLocales(word.replaceAll("_", "-"));
    return tag !== undefined && names.of(tag) !== undefined ? tag : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The subtitle files that belong to each of `videos`, all files of one
 * folder, from `subtitles`, those beside them and in its folders of
 * subtitles.  A file belongs to the video whose whole name its own starts
 * with, up to a dot, a space, a dash, an underscore or a bracket; the
 * longest such name where several fit, so `Talk 2.en.srt` is never `Talk`'s.
 * One that fits none belongs to the only video there is when its name is a
 * language alone, as `English.srt` or `en.srt` in a folder of subtitles.
 */
export const pairSubtitles = (
  videos: ReadonlyArray<string>,
  subtitles: ReadonlyArray<string>,
): ReadonlyMap<string, ReadonlyArray<Beside>> => {
  const byStem = new Map<string, string>();
  for (const v of videos) if (!byStem.has(foldedStem(v))) byStem.set(foldedStem(v), v);
  const out = new Map<string, Array<Beside>>();
  for (const file of subtitles) {
    const stem = foldedStem(file);
    const own = longestStart(stem, byStem);
    const rest = own === "" ? stem : stem.slice(own.length);
    // `pt_BR` is one word, and `2_English` two.
    const words = rest
      .split(/[.\s[\]()]+/)
      .flatMap((w) => (languageNamed(w) === undefined ? w.split(/[_-]/) : [w]))
      .filter((w) => w !== "");
    // `hi` beside a language says "for the hard of hearing"; alone, Hindi.
    const language =
      words.map(languageNamed).find((l) => l !== undefined) ??
      (words.includes("hi") ? "hi" : undefined);
    const video =
      own !== ""
        ? byStem.get(own)
        : videos.length === 1 && language !== undefined && words.every(saysOfIt)
          ? videos[0]
          : undefined;
    if (video === undefined) continue;
    const one: Beside = {
      file,
      ...(language === undefined ? {} : { language }),
      ...(words.includes("forced") ? { forced: true } : {}),
    };
    const all = out.get(video);
    if (all === undefined) out.set(video, [one]);
    else all.push(one);
  }
  return out;
};

// English names of the languages, as `English.srt` says them.
let spelled: ReadonlyMap<string, string> | undefined;
const languageNamed = (word: string): string | undefined => {
  if (MARKS.has(word)) return undefined;
  spelled ??= new Map(
    "ar bg bn ca cs da de el en es et fa fi fr he hi hr hu id is it ja ko lt lv ms nb nl no pl pt ro ru sk sl sr sv ta te th tr uk ur vi zh"
      .split(" ")
      .map((tag) => [names.of(tag)!.toLowerCase(), tag]),
  );
  return spelled.get(word) ?? languageOf(word);
};
const saysOfIt = (word: string) =>
  MARKS.has(word) || /^\d+$/.test(word) || languageNamed(word) !== undefined;

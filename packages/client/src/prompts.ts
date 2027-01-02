// What a question asks, in words (contract questions.ts, `Prompt`): a prompt's
// title and each of its options, for a client that asks it as a short list, such
// as a form an agent's host shows or the buttons of a chat.  The window words its
// own, which show more of each option.

import { namer, noNames } from "./names.ts";
import { choiceValueText, codeKey, type Coded, text, type Translate } from "./text.ts";

type Obj = { readonly [k: string]: unknown };

/** How a client shows words a site wrote, `instead` where nothing is left of them. */
export type SiteWords = (words: string, instead: string) => string;
const asTheyAre: SiteWords = (words) => words;

/**
 * A prompt's title in the names the window gives what it asks: a
 * choice's name, which/how many by the choice they answer, a kind the
 * link lacks by its reason, and on a list's question how many entries
 * lack it, as the window and the CLI say it.  The prompt's `message` is the
 * contract's description of its choice, read only for a choice a newer core
 * asks that the catalog has no name for.
 */
export const promptTitle = (t: Translate, p: Obj): string => {
  const message = String(p["message"] ?? "");
  if (p["_tag"] === "missing" && typeof p["entries"] === "number")
    return t(codeKey("cli", "follow.missingEntriesTitle"), {
      count: p["entries"],
      // What they lack, as the core's reason names it.
      kind: t(codeKey("cli", "follow.missingKind"), {
        kind: String(
          ((p["why"] as Obj | undefined)?.["params"] as Obj | undefined)?.["kind"] ?? p["kind"],
        ),
        defaultValue: String(p["kind"]),
      }),
      defaultValue: message,
    });
  if (p["_tag"] === "missing" && typeof p["why"] === "object" && p["why"] !== null)
    return text(t, "reason", p["why"] as Coded);
  const choice =
    p["_tag"] === "entries" ? (p["howMany"] === true ? "howMany" : "entries") : p["choice"];
  return typeof choice === "string"
    ? t(codeKey("value", `ChoiceKey.${choice}`), { defaultValue: message })
    : message;
};

// A site's language that is no language's tag is its own words.
const tagShown = (tag: string, words: SiteWords): string => {
  try {
    Intl.getCanonicalLocales(tag);
    return tag;
  } catch {
    return words(tag, "a language");
  }
};
// A value that picks tracks names them by their languages: a list of them, or
// one in a value of its own.
const tagsShown = (choice: string, value: unknown, words: SiteWords): unknown => {
  if (choice === "subtitles.languages" || choice === "filter.language")
    return Array.isArray(value) ? value.map((l) => tagShown(String(l), words)) : value;
  const languages = (value as { readonly languages?: unknown } | null | undefined)?.languages;
  return Array.isArray(languages)
    ? { ...(value as Obj), languages: languages.map((l) => tagShown(String(l), words)) }
    : value;
};

/**
 * One option of a prompt in the words every client shares: a subtitle track
 * by its language and whether it is automatic, any other value of a choice
 * by its value; the core's message for a prompt of no choice.  `lang`: the
 * language `t` words in.
 */
export const promptOptionText = (
  t: Translate,
  lang: string,
  choice: string | undefined,
  o: Obj,
  words: SiteWords = asTheyAre,
): string => {
  const message = String(o["message"] ?? "");
  const detail = o["detail"] as Obj | undefined;
  if (choice === undefined) return message;
  return choice === "subtitles.tracks" && detail !== undefined
    ? namer(t, noNames, lang).track({
        ...(typeof detail["language"] === "string"
          ? { language: tagShown(detail["language"], words) }
          : {}),
        automatic: detail["automatic"] === true,
      })
    : choiceValueText(t, choice, tagsShown(choice, o["value"], words), message, lang);
};

// The texts sent to the models, as pure functions of what they are told, so a
// test reads exactly what a model would be asked.  Strings go as JSON, which
// keeps a quote, a brace or a newline inside one from breaking the frame.

/** One string to translate, with what a translator needs; a retry carries what was refused. */
export type Item = {
  readonly key: string;
  readonly text: string;
  readonly note: string;
  readonly limit?: number;
  readonly previous?: string;
  readonly errors?: ReadonlyArray<string>;
  /** What a reviewer would change in `previous` without changing what it says. */
  readonly notes?: string;
};

/** What a prompt says about the language. */
export type Target = {
  readonly tag: string;
  readonly name: string;
  /** The plural categories the language has, from `pluralCategories`. */
  readonly categories: ReadonlyArray<string>;
  /** How the language's own software speaks, where a model's default would miss it. */
  readonly style?: string;
};

const styleOf = (target: Target): ReadonlyArray<string> =>
  target.style === undefined ? [] : [`- ${target.style}`];

/** The prompt that asks for `items` in `target`, using the glossary and keeping the names. */
export const translatePrompt = (
  target: Target,
  glossary: Readonly<Record<string, string>>,
  keep: ReadonlyArray<string>,
  items: ReadonlyArray<Item>,
  /** Each screen's label in the language, by the screen's English name. */
  screens: Readonly<Record<string, string>> = {},
  /** The stems each glossary term must not be written as, in any form. */
  wrong: Readonly<Record<string, ReadonlyArray<string>>> = {},
): string =>
  [
    `You translate the interface strings of Arroxy, a video downloader, from English into ${target.name} (${target.tag}).`,
    "",
    "Rules:",
    "- Reply with one JSON object and nothing else: its keys are exactly the keys listed below, each with the translation as a string.",
    "- Every string is an ICU MessageFormat message. Keep every {placeholder} and every <tag> exactly as in English, with the same names. Translate only the words around and inside them.",
    "- Keep the argument names, the kinds and the options of every select exactly as in English (the word before each { }); translate only the text inside the braces.",
    `- Write every plural with all of ${target.name}'s plural forms: ${target.categories.join(", ")}. Keep exact branches such as =0 that English has. Add no form that is not in that list.`,
    `- An English one branch with no # may mean exactly one ("this download"), not the form for its count: where ${target.name}'s one also holds other numbers (such as 21), add an =1 branch with that wording and word one for those numbers.`,
    "- ICU quoting must stay valid: an apostrophe right before { or < starts quoted text, so write it doubled ('') or quote the brace ('{'), as in French l'{x} written l''{x}; keep a literal apostrophe elsewhere as it is. Keep # directly inside plural branches, where it stands for the number, and never inside a select within one, where it prints as the character: put the number before the select.",
    "- Put no invisible direction control characters in a string; the app sets the direction.",
    "- A string with a limit must be at most that many characters.",
    `- Product and tool names stay exactly as written: ${keep.join(", ")}.`,
    "- Use each glossary term's translation, in the grammar the sentence needs.",
    "- Where the English names one of the app's screens (listed below), write the screen's label exactly as given, unchanged and never inflected (in quotes where the sentence's grammar would change it), so it reads as the word the screen shows.",
    "- Each string's note says where it sits and what it does: use it, and do not translate it.",
    "- If a string has errors, your earlier translation of it was refused: write it again so none of them can happen.",
    "- If a string has notes, its earlier translation (previous) was read as saying the right thing and the notes are a reviewer's suggestions on how it reads: take each that makes it better, change nothing else, and answer with previous unchanged where none does.",
    ...styleOf(target),
    "",
    "Glossary (English term: translation):",
    JSON.stringify(glossary, null, 2),
    "",
    "Screens (English name: label):",
    JSON.stringify(screens, null, 2),
    "",
    ...(Object.keys(wrong).length === 0
      ? []
      : [
          "Words never to write for a glossary term, in any form, even where the English doesn't name the term (term: their stems); write the term's glossary word instead:",
          JSON.stringify(wrong, null, 2),
          "",
        ]),
    "Strings, as a JSON array:",
    JSON.stringify(items),
  ].join("\n");

/** One string to read back. */
export type Check = {
  readonly key: string;
  readonly text: string;
  readonly note: string;
  readonly limit?: number;
  readonly translation: string;
};

/**
 * The prompt that asks a reader to translate each translation back into
 * English and say whether a person would understand something different.
 * `reading` 2 is the independent second reading of a text the first found
 * different; its words differ, so its answer is a new one.  A reading blocks
 * only on the meaning: the notes hold everything else.
 */
export const reviewPrompt = (
  target: Target,
  glossary: Readonly<Record<string, string>>,
  keep: ReadonlyArray<string>,
  items: ReadonlyArray<Check>,
  /** Each screen's label in the language, by the screen's English name. */
  screens: Readonly<Record<string, string>> = {},
  reading: 1 | 2 = 1,
): string =>
  [
    `You read translations of the interface strings of Arroxy, a video downloader, from English into ${target.name} (${target.tag}), to find out whether each says the same thing.`,
    ...(reading === 2
      ? [
          "Reading 2 of 2: a first reader found a difference in these strings. Read them afresh and judge for yourself; do not assume that reader was right.",
        ]
      : []),
    "",
    "For each string: translate the translation back into English in your own words, without looking at the English first, then compare it with the English text and its note.",
    'Verdict "same": a person using the app would understand the same fact or be given the same instruction, in the place its note describes. Verdict "differs": a person would understand a different fact or instruction (a part dropped or added, a different action or object, an opposite, a different number or condition). Nothing else makes it "differs": wording that is stiff, a calque, the wrong tone or register, a clumsy phrase, a grammar nit at an edge count, or a word that is not the usual one are style, never "differs".',
    'Put style in "notes": one short sentence on what you would change so the string reads better, and nothing when there is nothing to change. A note must not change what the string says.',
    "Placeholders {like_this} and <tags> are not words: do not judge them.",
    `Read each plural branch for every number ${target.name} gives it (one may hold 21 as well as 1), not only for the English one.`,
    ...(target.style === undefined
      ? []
      : [
          `The translations are to follow this style; a departure from it is a note: ${target.style}`,
        ]),
    `Product and tool names stay as written in every language: ${keep.join(", ")}. The glossary is the agreed translation of each product term (English term: translation); it and the screens' labels are checked elsewhere, so read them as the words they stand for and never judge them.`,
    JSON.stringify(glossary, null, 2),
    "The app's screens (English name: label):",
    JSON.stringify(screens, null, 2),
    "A string with a limit has a box that can't grow: a translation within its limit that is a shorter label than the English is fine, so long as it still says the same thing.",
    "",
    'Reply with one JSON object and nothing else: for each key, {"back": the back-translation, "verdict": "same" or "differs", "why": for "differs" the fact or instruction that changes, in one short sentence, else "", "notes": the style note, else ""}.',
    "",
    "Strings, as a JSON array:",
    JSON.stringify(items),
  ].join("\n");

/** The prompt that asks for the glossary: each product term in `target`. */
export const glossaryPrompt = (
  target: Target,
  terms: Readonly<Record<string, string>>,
  keep: ReadonlyArray<string>,
): string =>
  [
    `You build the glossary of Arroxy, a video downloader, for its ${target.name} (${target.tag}) interface.`,
    `For each English term below, give the word or short phrase that ${target.name} users of video downloaders and browsers expect for it, the one every screen will use. The meaning says what the term is in Arroxy.`,
    `Names stay as written: ${keep.join(", ")}.`,
    ...styleOf(target),
    "",
    "Reply with one JSON object and nothing else: every English term below as a key, its translation as a non-empty string.",
    "",
    "Terms (English term: meaning):",
    JSON.stringify(terms, null, 2),
  ].join("\n");

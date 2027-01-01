// The values of texts and AI (ARCHITECTURE.md, Texts and answers): what the
// work on a video's text says of itself, the models that do it, and the
// services that answer by a person's own account, key or computer.  The refs,
// records and writes made of them are in refs.ts, records.ts and writes.ts.
//
// Three rules hold in all of it:
// - A language is a BCP 47 tag, such as `uk` or `zh-Hant`.
// - A video's text belongs to one file, a result or a person's own
//   (refs.ts, `TextOwner`), never to the item.
// - What did the work, a model or a service, is remembered by its name, so
//   removing it changes no text and no answer.

import { Schema } from "effect";
import { Offset, Path } from "./base.ts";
import {
  annotate,
  anyOf,
  arr,
  enumOf,
  opt,
  optDescribed,
  OwnText,
  reqDescribed,
  SiteText,
  struct,
  vstruct,
  Yes,
} from "./codec.ts";

/** What work on a text does. */
export const TextDoes = enumOf("TextDoes", {
  speech: "Makes a transcript: from the site's captions where it has them, else from the sound",
  translation: "Translates a transcript",
});

/**
 * Where work on one text stands.  `waiting` to `writing` go on by themselves;
 * `language_needed` waits for a person, and `unwritten` has ended.  Work that
 * ends with its text is gone: the transcript itself says so.
 */
export const TextState = enumOf("TextState", {
  waiting: "Waits its turn",
  paused: "Waits for Resume, since the site's captions are asked for first",
  asking_site: "The site is asked for its captions",
  getting_model: "The model it needs is being got",
  language_needed: "Waits for a person to say which language it is spoken in",
  writing: "Being written",
  unwritten: "Ended without a text",
});

/**
 * Why work on a text ended without one.  An outcome, never an error: Try again
 * begins it anew.
 */
export const TextUnwritten = enumOf("TextUnwritten", {
  stopped: "Stopped",
  restarted: "Arroxy closed meanwhile, and doing it again may cost money",
  ai_changed: "The AI moved to another address meanwhile, or can cost money now",
  site: "The site gave no answer, as `failure` says; it can be made from the sound",
  no_sound: "The file has no sound",
  no_speech: "Nothing is said in it",
  no_text: "There is no transcript to translate",
  no_model: "No model on this computer knows the language well enough",
  model_failed: "The model couldn't be got, as `failure` says",
  away: "The file isn't where it was, or its drive isn't connected",
  ai: "The AI didn't answer, as `ai` says",
  failed: "Something went wrong, as `failure` says",
});

/**
 * Why a service gives no answer.  What is a service's own (`missing` to
 * `unreachable`, and `no_such_model`) stops all work on many that it does;
 * `too_long` and `failed` are one text's alone.  `changed` is an answer's, for
 * which a translation has `ai_changed`.
 */
export const AiTrouble = enumOf("AiTrouble", {
  missing: "It isn't on this computer",
  outdated: "It is too old for Arroxy to ask it safely",
  signed_out: "It isn't signed in, or its key isn't taken",
  limit: "Its limit is reached",
  unreachable: "It can't be reached",
  no_such_model: "It no longer has this model",
  too_long: "The text is longer than this model can read",
  changed: "It moved to another address meanwhile, or can cost money now, so nothing was sent",
  failed: "It failed",
});

/** A service's id: `claude`, `ollama` and the like, or a generated one for an address or an account a person added. */
export const AiServiceId = OwnText.pipe(Schema.brand("AiServiceId"));
export const AiAnswerId = OwnText.pipe(Schema.brand("AiAnswerId"));
/** A model Arroxy gets and runs on this computer, by the signed list's name for it, such as `tinyasr`. */
export const TextModelId = OwnText.pipe(Schema.brand("TextModelId"));

/** How long a model thinks before it answers: longer is better at hard questions, slower and dearer. */
export const AiEffort = enumOf("AiEffort", {
  low: "Low",
  medium: "Medium",
  high: "High",
});

/**
 * One of a service's models, as a person picks it and a setting keeps it.  A
 * model's id and name are its server's words, which anyone may have written.
 */
export const AiModelPick = annotate(
  vstruct({
    service: reqDescribed(AiServiceId, "The service, by its id"),
    model: reqDescribed(SiteText, "The model, by the service's own id for it"),
    effort: optDescribed(
      AiEffort,
      "How long it thinks before it answers; absent: low. A model that takes none ignores it",
    ),
  }),
  { identifier: "AiModelPick" },
);
/**
 * What translates: Arroxy's own small model on this computer, a service's, or
 * whichever the `answers_model` setting names, followed as that changes; with
 * none named there, nothing translates, as with a service that is `missing`.
 */
export const Translator = anyOf([
  enumOf("OwnTranslator", {
    computer: "Arroxy's own model, on this computer",
    main: "The AI model that sums up videos and answers about them, whichever that is",
  }),
  AiModelPick,
]);
/**
 * Who a person was told gets what a video says, as they pressed.  A write that
 * names it has nothing sent where another would get it now, or where it can cost
 * money and they weren't told so: it is answered with the question anew
 * (`texts_unconfirmed`, `ask_unconfirmed`), and sent again with the yes to that.
 * A write that names nobody told of no cost: an AI that can cost money is asked
 * about first.
 */
export const AiTold = annotate(
  vstruct({
    pick: reqDescribed(Translator, "Whom they were told of; never `main`"),
    costs: optDescribed(Yes, "They were told that it can cost money"),
  }),
  { identifier: "AiTold" },
);

/**
 * How much a write that makes many texts would do, which it asks about before
 * it does: more than ten hours of sound that may have to be heard, a video of
 * unknown length counted as one, a translation of several by an AI that can cost
 * money, one by another than the person was told of or at a cost they weren't told
 * of (`AiTold`), or trying one again by any AI of the person's, which may be
 * another than it was.
 */
export const TextsSize = annotate(
  struct({
    videos: Schema.Int,
    // The length of them all, in milliseconds, those of unknown length aside.
    length: Offset,
    unknownLength: optDescribed(Schema.Int, "Of videos, those whose length isn't known"),
    ai: optDescribed(
      struct({
        pick: AiModelPick,
        name: reqDescribed(SiteText, "The model and its service, by name"),
        videos: reqDescribed(Schema.Int, "Of videos, those it translates the transcripts of"),
        costs: optDescribed(Yes, "It can cost money"),
      }),
      "An AI of the person's translates them, and what is said in them goes there",
    ),
  }),
  { identifier: "TextsSize" },
);
/**
 * The person's yes to it, in a write's `textsOk` slot: the size they were
 * shown, which covers no more videos, no greater length, no other model than it
 * names and no cost it doesn't; or `true`, a yes to any size, which tells of no
 * AI.  The one a size names is the one they were told of from then on, in place of
 * the write's `told`.
 */
export const TextsOk = anyOf([Yes, TextsSize]);

/** Who answers a question about a video, as one is asked about before it is sent (`ask_unconfirmed`). */
export const AiAsked = struct({
  pick: AiModelPick,
  name: reqDescribed(SiteText, "The model and its service, by name"),
  costs: optDescribed(Yes, "It can cost money"),
});

// ---- Models.

/** How well a model knows a language, by the signed list's published measurement. */
export const ModelMark = enumOf("ModelMark", {
  good: "Good: up to 14 words in 100 wrong",
  weak: "Weak: 15 words in 100 wrong, or more",
  none: "It doesn't know this language well enough, so Arroxy never uses it",
});
export const ModelState = enumOf("ModelState", {
  not_here: "Not on this computer; got when first needed",
  getting: "Being got",
  here: "On this computer",
  failed: "Couldn't be got; tried again when next needed",
});

// ---- Services.

export const AiKind = enumOf("AiKind", {
  agent: "An agent program the person has, by its own sign-in",
  computer: "An app that runs models, on this computer unless `elsewhere`",
  key: "A company's service, by the person's own key",
  address: "Any server that speaks as OpenAI's does, at an address the person gave",
});
export const AiState = enumOf("AiState", {
  off: "Turned off",
  unset: "Needs a key or an address first",
  checking: "Being looked at",
  signing_in: "Waits for a person to finish signing in, in their browser",
  ready: "Ready",
  trouble: "Can't answer now, as `trouble` says",
});
/** A model a service offers. */
export const AiModel = struct({
  id: SiteText,
  name: SiteText,
  // How much it reads at once, in tokens, where the service says.
  reads: opt(Schema.Int),
  effort: opt(Yes), // it takes an `AiEffort`
  // An app's that the app has run elsewhere, such as one of Ollama's cloud: what
  // is asked goes on there, and an answer can cost money whatever the service's
  // `costs` says.
  elsewhere: opt(Yes),
});
/** A mark a person tells two accounts apart by. */
export const AiColour = enumOf("AiColour", {
  blue: "Blue",
  green: "Green",
  orange: "Orange",
  pink: "Pink",
  purple: "Purple",
});

// ---- Answers.

export const AskKind = enumOf("AskKind", {
  summary: "A summary of the video",
  question: "An answer to a person's question",
  explanation: "What a word or a line means where it is said",
});
export const AnswerState = enumOf("AnswerState", {
  writing: "Being written",
  done: "Whole",
  stopped: "Stopped, by a person or as Arroxy closed; what was written stays",
  failed: "Failed, as `trouble` says; what was written stays",
});

/** How long a summary and an answer in the chat are; an explanation is always short. */
export const AnswerLength = enumOf("AnswerLength", {
  short: "Short: only what matters most",
  normal: "Normal",
  detailed: "Detailed: the smaller points too",
});
/** The ready questions Arroxy comes with; a client words each in its person's language. */
export const ReadyQuestion = enumOf("ReadyQuestion", {
  summary: "Summary",
  points: "Key points",
  chapters: "Chapters",
  quiz: "Quiz me",
});
/** A person's own ready question. */
export const OwnQuestion = vstruct({
  name: reqDescribed(OwnText, "What its button says"),
  ask: reqDescribed(OwnText, "What it asks"),
  off: optDescribed(Yes, "Kept, but not shown"),
});

/** The settings of texts and answers (values.ts, `settingFields`). */
export const textSettings = {
  // The languages a person reads, offered first wherever one is picked.  The
  // core adds each one picked for a translation, a summary or an explanation at
  // the end, from a write of a person's own client that names it, never an AI
  // agent's.  The first is the one a write that names none gets; while there is
  // none, a write that needs one is skipped `language_unset`, since Arroxy's own
  // language is never taken for the person's.  Each is kept once.  A word that is
  // no language's tag, such as `German`, is never kept: a write that names one is
  // skipped `not_a_language`.
  your_languages: arr(OwnText),
  translator: Translator,
  answers_model: AiModelPick,
  // Holds from the next answer on; nothing written is asked again for it.
  answer_length: AnswerLength,
  // The questions a press asks in the chat: of Arroxy's own those that show, and
  // the person's own, in their order.
  ready_questions: vstruct({ shown: arr(ReadyQuestion), own: opt(arr(OwnQuestion)) }),
  // A folder on the core's computer, such as an Obsidian vault or one in it.
  notes_folder: Path,
} as const;
export const textSettingMessages = {
  your_languages:
    "Your languages, offered first; summaries and explanations come in the first of them",
  translator: "What translates transcripts",
  answers_model: "The AI model that sums up videos and answers about them",
  answer_length: "How long summaries and answers are",
  ready_questions: "The ready questions over the chat about a video, Arroxy's and your own",
  notes_folder: "The folder your notes are saved in, such as an Obsidian vault",
} as const satisfies { readonly [K in keyof typeof textSettings]: string };

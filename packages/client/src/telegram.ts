// What every client that shows the person's Telegram bot says and sets alike:
// the questions of how it works for them, in the words of the catalog's
// `telegram` block (`<question>.title`, `<question>.<answer>`, and `botSays` for
// what these leave open), and the links into Telegram.

/** How the person wants the bot to work, as its record has it. */
export interface BotSettings {
  readonly asksFirst: string;
  readonly about: string;
  readonly progress: string;
  readonly night: { readonly on: boolean; readonly from: number; readonly to: number };
}

/** The questions, in the order they are asked and listed, each with its answers, the one Arroxy ships first. */
export const botQuestions = {
  asksFirst: ["lists", "always", "never"],
  about: ["sent", "all"],
  progress: ["delete", "keep"],
  night: ["off", "on"],
} as const;
export type BotQuestion = keyof typeof botQuestions;
export const botQuestionNames = Object.keys(botQuestions) as ReadonlyArray<BotQuestion>;

// The few that their names don't say all of: a question of itself (`says`), and single answers.
const says: { readonly [Q in BotQuestion]: ReadonlyArray<string> } = {
  asksFirst: ["says", "never_says"],
  about: ["all_says"],
  progress: ["says"],
  night: ["on_says"],
};
/** The key of what is to be said of `q`, or with `answer` of that answer; undefined where the name says it all. */
export const botSays = (q: BotQuestion, answer?: string): string | undefined => {
  const key = answer === undefined ? "says" : `${answer}_says`;
  return says[q].includes(key) ? `${q}.${key}` : undefined;
};

export const botAnswer = (s: BotSettings, q: BotQuestion): string =>
  q === "night" ? (s.night.on ? "on" : "off") : s[q];
/** The record's patch that answers `q` so; the quiet hours stay as they were. */
export const botAnswered = (
  s: Pick<BotSettings, "night">,
  q: BotQuestion,
  answer: string,
): Partial<BotSettings> =>
  q === "night" ? { night: { ...s.night, on: answer === "on" } } : { [q]: answer };

/** Telegram's own bot, where a person makes theirs and gets its key. */
export const BOT_FATHER = "https://t.me/BotFather";
/** Opens the bot; with `code`, the Start pressed there carries it. */
export const botLink = (username: string, code?: string): string =>
  `https://t.me/${username}${code === undefined ? "" : `?start=${code}`}`;

/** A whole hour of the day as `lang` says the time, as every other time in the chat and the window. */
export const hourText = (lang: string, hour: number): string =>
  new Date(2000, 0, 1, hour).toLocaleTimeString(lang, { timeStyle: "short" });

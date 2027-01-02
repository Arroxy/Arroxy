// What the bot says: the catalog's own sentences (the client package's
// `telegram` words), with a site's words, such as a title, put in as they are.
// No message is markup to Telegram, so a site's words can't hide where a link
// of theirs leads.  Telegram's apps still make an address they see written out a
// link, as they do in anyone's message.

import { codeKey, type Translate } from "@arroxy/client/text";
import type { Said } from "./api.ts";

/** A text with the parts of it that are bold. */
export type Text = Pick<Said, "text" | "bold">;

// Stands for a bold value while the sentence around it is made: a private
// character, which is taken out of every value.
const MARK = "\uE000";
// Around a time, as `timed` makes it: what the client is to show, then the words for one that can't.
const TIME = /\uE001(\d+)([a-zA-Z]+)\uE002([^\uE003]*)\uE003/g;
const NEAR = 20 * 3_600_000;
const LONGEST = 200;
/**
 * A time still to come, for a sentence: Telegram shows it in the time zone and
 * the way of the person's own phone, which the core's computer doesn't know.
 * `words`: the same by that computer's clock, for an app too old to do so.
 */
export const timed = (at: number, now: number, words: string): string =>
  `\uE001${Math.floor(at / 1000)}${at - now < NEAR ? "t" : "Dt"}\uE002${words}\uE003`;
/** A text as Telegram takes it, with the place of each of its times. */
export const untimed = ({ text, bold = [] }: Text) => {
  const times: Array<{
    readonly offset: number;
    readonly length: number;
    readonly unix: number;
    readonly format: string;
  }> = [];
  // Where something was taken out, and how much.
  const out: Array<readonly [at: number, much: number]> = [];
  let gone = 0;
  const plainText = text.replace(TIME, (all, unix, format, words: string, at: number) => {
    const before = all.length - words.length - 1;
    times.push({ offset: at - gone, length: words.length, unix: Number(unix), format });
    out.push([at, before], [at + all.length - 1, 1]);
    gone += before + 1;
    return words;
  });
  const now = (at: number) => out.reduce((n, [from, much]) => (from < at ? n - much : n), at);
  return {
    text: plainText,
    bold: bold.map((b) => {
      const offset = now(b.offset);
      return { offset, length: now(b.offset + b.length) - offset };
    }),
    times: times.filter((t) => t.length > 0),
  };
};
/**
 * At most `most` of `words`, cut between characters.  Half a character, as a
 * site's own cut of a title may leave, is made whole: Telegram turns away a
 * message that has one.
 */
export const cut = (words: string, most: number): string => {
  const whole = words.toWellFormed();
  return whole.length > most
    ? `${whole
        .slice(0, most - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()}…`
    : whole;
};
// Telegram's apps make `/pause` in any text a button that sends it as the
// person's own, so in a site's words a mark that shows nothing parts the two.
// Not in an address, which is a link whole and would lead elsewhere with it.
const NO_COMMAND = "\u2060";
const COMMAND =
  /(https?:\/\/[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+[^\s"'<>«»“”‘’`|{}\\^]*)|(?<![\p{L}\p{N}_/<>])\/(?=\w)/giu;
/** A value as a sentence carries it: one line, not too long, and nothing in it a command. */
export const plain = (words: string, mayBeTimed = false): string =>
  cut(
    words
      .replace(mayBeTimed ? /\uE000/g : /[\uE000-\uE003]/g, "")
      .replace(COMMAND, (_, address?: string) => address ?? `/${NO_COMMAND}`)
      .replace(/\s+/g, " ")
      .trim(),
    LONGEST,
  );

/** Texts under one another, each a line or more. */
export const lines = (...texts: ReadonlyArray<Text | undefined>): Text => {
  let text = "";
  const bold: Array<{ readonly offset: number; readonly length: number }> = [];
  for (const t of texts) {
    if (t === undefined) continue;
    if (text !== "") text += "\n";
    for (const b of t.bold ?? []) bold.push({ offset: text.length + b.offset, length: b.length });
    text += t.text;
  }
  return { text, bold };
};
/** A line that is bold whole. */
export const strong = (words: string): Text => {
  const text = plain(words);
  return { text, bold: text === "" ? [] : [{ offset: 0, length: text.length }] };
};

/**
 * The sentence of `key` under the catalog's `telegram`; `title` goes in bold, where the sentence has it.
 * `command`: one of the bot's own, to tap; no other value can become one.
 */
export type Say = (
  key: string,
  values?: Readonly<Record<string, string | number>> & {
    readonly title?: string;
    readonly command?: string;
  },
) => Text;
export const sayer =
  (t: Translate): Say =>
  (key, values = {}) => {
    const { title, ...rest } = values;
    const made = t(codeKey("telegram", key), {
      ...Object.fromEntries(
        Object.entries(rest).map(([k, v]) => [
          k,
          typeof v === "string" && k !== "command" ? plain(v, k === "at" || k === "how") : v,
        ]),
      ),
      ...(title === undefined ? {} : { title: MARK }),
      defaultValue: key,
    });
    const at = made.indexOf(MARK);
    if (title === undefined || at < 0) return { text: made };
    const name = plain(title);
    return {
      text: made.replace(MARK, () => name),
      bold: name === "" ? [] : [{ offset: at, length: name.length }],
    };
  };

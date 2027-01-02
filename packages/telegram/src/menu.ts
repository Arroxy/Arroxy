// The bot's menu: the buttons under the person's own field, and the same as
// commands to type.  Telegram isn't given these to list, as its list would
// stand right above the buttons and say the same.  A button sends its words as a
// message of the person's, as Telegram has it, so it is told by its icon, which
// stands through a change of language; one that changes the queue by all its
// words, as others' messages have such icons too.

import type { Said } from "./api.ts";
import type { Wording } from "./wording.ts";

/** What the person may write besides links. */
const commands = ["status", "settings", "profile", "pause", "resume"] as const;
export type Command = (typeof commands)[number];
// What people write for one without thinking of commands.
const words: { readonly [word: string]: Command } = {
  stop: "pause",
  continue: "resume",
  unpause: "resume",
  downloads: "status",
};
const icons: { readonly [c in Command]: string } = {
  status: "⬇️",
  settings: "⚙️",
  profile: "🎬",
  pause: "⏸️",
  resume: "▶️",
};
// Some apps send an emoji without the mark that gives it its colours.
const bare = (icon: string) => icon.replace("\uFE0F", "");

const label = (c: Command, w: Wording) => `${icons[c]} ${w.say(`menu.${c}`).text}`;
const changes: ReadonlySet<Command> = new Set(["pause", "resume"]);

/** The command a message with no link in it is, typed or by a button. */
export const commandOf = (message: string, w: Wording): Command | undefined => {
  const text = bare(message.trim());
  const pressed = (c: Command) =>
    changes.has(c) ? text === bare(label(c, w)) : text.startsWith(bare(icons[c]));
  const word =
    /^\/([a-z]+)(?:@\w+)?(?:\s|$)/i.exec(text)?.[1]?.toLowerCase() ??
    /^[a-z]+$/i.exec(text)?.[0].toLowerCase();
  return (
    commands.find((c) => c === word || pressed(c)) ??
    (word !== undefined && Object.hasOwn(words, word) ? words[word] : undefined)
  );
};

/** The command a mistyped one was to be: two letters apart at most, or the same ones in another order. */
export const nearly = (message: string): Command | undefined => {
  const word = /^\/([a-z]{3,})(?:@\w+)?$/i.exec(message.trim())?.[1]?.toLowerCase();
  if (word === undefined) return undefined;
  const letters = (s: string) => [...s].sort().join("");
  return commands.find((c) => letters(c) === letters(word) || apart(c, word) <= 2);
};
// How many letters are to be put in, taken out or changed to make one of the other.
const apart = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(
        Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)),
      );
    row = next;
  }
  return row[b.length]!;
};

/**
 * The menu's buttons, the last one the way out of how the queue stands.  They
 * stay as they are until another message brings them anew, so one that says how
 * the queue stands does.
 */
export const menuOf = (w: Wording, paused: boolean): NonNullable<Said["menu"]> =>
  (
    [
      ["status", "profile"],
      ["settings", paused ? "resume" : "pause"],
    ] as const
  ).map((row) => row.map((c) => label(c, w)));

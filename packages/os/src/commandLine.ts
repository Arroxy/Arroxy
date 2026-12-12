// A command for a person to run on their own computer, such as the
// `arroxy` command that sets what only that computer may set,
// or one the CLI prints: its words quoted for the shell a terminal there
// opens, PowerShell on Windows, a POSIX shell elsewhere.  A plain word
// stays bare, so the common command reads as typed.

// Safe bare in both shells: no `,` (a PowerShell array), no leading `@`,
// and a one-dash word only of letters and digits, since Windows PowerShell
// 5.1 splits `-x.y` at the dot.
const plain = /^(?:-[A-Za-z0-9]+|(--)?[A-Za-z0-9_:./\\][A-Za-z0-9_+=:./\\-]*)$/;

/**
 * A word as Windows programs split their command line (CommandLineToArgvW):
 * quoted when it holds a space or a `"` (or `always`), each `"` escaped and
 * the backslashes before it, or before the closing quote, doubled.  Also the
 * word of a command line a program is started with, not only one a person
 * pastes into a terminal.
 */
export const argv = (w: string, always = false) =>
  always || /[\s"]/.test(w) || w === ""
    ? `"${w.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`
    : w;

/**
 * One word, such as a key or a path in a sentence, as the terminal on
 * `platform` reads it back whole.  On Windows a word holding a `"` reads
 * back whole only in a line `commandLine` writes.
 */
export const shellWord = (w: string, platform: NodeJS.Platform = process.platform): string => {
  if (platform !== "win32")
    return plain.test(w) && !w.includes("\\") ? w : `'${w.replaceAll("'", "'\\''")}'`;
  // PowerShell's single quote also ends at a curly one.
  return plain.test(w) ? w : `'${w.replace(/['‘’‚‛]/g, "$&$&")}'`;
};

/** The words as one line to paste into a terminal on `platform`. */
export const commandLine = (
  words: ReadonlyArray<string>,
  platform: NodeJS.Platform = process.platform,
): string => {
  const word = (w: string) => shellWord(w, platform);
  if (platform !== "win32") return words.map(word).join(" ");
  const [first = "", ...rest] = words;
  // A quoted word at the line's start is a value PowerShell prints; its
  // call operator `&` runs it as the program.
  const program = word(first) === first ? first : `& ${word(first)}`;
  // Windows PowerShell 5.1 drops a `"` inside a quoted word on its way to
  // a program, and 7.3 keeps it, so the first word with one and the words
  // after it go after `--%`, which every PowerShell hands on as written,
  // but for ending the line at a `|` and expanding `%NAME%` (about_Parsing):
  // a word there must hold neither, as `jsonWord` writes JSON.
  const at = rest.findIndex((w) => w.includes('"'));
  if (at >= 0)
    return [
      program,
      ...rest.slice(0, at).map(word),
      "--%",
      ...rest.slice(at).map((w) => argv(w)),
    ].join(" ");
  return [program, ...rest.map(word)].join(" ");
};

/**
 * `value` as JSON for a word of a line `commandLine` writes for `platform`.
 * On Windows its `"` puts it after `--%`, where PowerShell ends the line at
 * a `|` and expands `%NAME%`, so there it writes both as JSON's escapes
 * (`\u007c`, `\u0025`), which only its strings can hold.
 */
export const jsonWord = (value: unknown, platform: NodeJS.Platform = process.platform): string => {
  const json = JSON.stringify(value);
  return platform === "win32"
    ? json.replace(/[|%]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`)
    : json;
};

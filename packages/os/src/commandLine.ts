// A command for a person to run on their own computer, such as the
// `arroxy` command that sets what only that computer may set,
// or one the CLI prints: its words quoted for the shell a terminal there
// opens, a POSIX shell, or on Windows PowerShell and Command Prompt, since
// nothing tells which one a person will paste it into.  A plain word
// stays bare, so the common command reads as typed.
//
// What no spelling carries through every Windows shell: a quoted program,
// which PowerShell runs only after a `&` that Command Prompt refuses; a word
// that must be in single quotes (`shellWord`), which Command Prompt doesn't
// know, so it breaks the word at a space and may act on an `&` in it; one with
// a `"`, which PowerShell 7.3 and later splits (`commandLine`), and after an
// odd number of which Command Prompt may act on an `&` too; and `%NAME%` of a
// set variable, which Command Prompt expands even in quotes.  JSON has a
// spelling without a `"` (`jsonWord`), and a link one without any character
// that needs single quotes (`linkWord`).

// Safe bare in every shell: no `,` (a PowerShell array), no leading `@`,
// and a one-dash word only of letters and digits, since Windows PowerShell
// 5.1 splits `-x.y` at the dot.
const plain = /^(?:-[A-Za-z0-9]+|(--)?[A-Za-z0-9_:./\\][A-Za-z0-9_+=:./\\-]*)$/;
// As `plain`, with every script's letters, which both of Windows' shells take
// bare: so a folder such as `C:\Відео\` needs no quote after its last `\`.
const plainOnWindows = /^(?:-[A-Za-z0-9]+|(--)?[\p{L}\p{N}_:./\\][\p{L}\p{M}\p{N}_+=:./\\-]*)$/u;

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

// A link for a Windows shell, any other word as it is: what PowerShell reads
// inside double quotes stands as its percent escape, the same link to nearly
// every site, so a link with its scheme never needs single quotes, where
// Command Prompt breaks it at `&`.
const linkWord = (w: string) =>
  /^https?:\/\//i.test(w) ? w.replace(/[$`"“”„]/g, encodeURIComponent) : w;

/**
 * One word, such as a key or a path in a sentence, as the terminal on
 * `platform` reads it back whole.  On Windows a word holding a `"` reads
 * back whole only in a line `commandLine` writes.  Command Prompt knows only
 * double quotes, so a word there takes them, unless it holds what PowerShell
 * reads inside them (`$`, a backtick, a `"` or a curly one), which a link has
 * as its percent escape instead.  A final backslash is doubled there, as
 * Command Prompt needs; where PowerShell hands on both, a folder is still the
 * same.
 */
export const shellWord = (typed: string, platform: NodeJS.Platform = process.platform): string => {
  if (platform !== "win32")
    return plain.test(typed) && !typed.includes("\\")
      ? typed
      : `'${typed.replaceAll("'", "'\\''")}'`;
  const w = linkWord(typed);
  if (plainOnWindows.test(w)) return w;
  // PowerShell's single quote also ends at a curly one.
  return /[$`"“”„]/.test(w) ? `'${w.replace(/['‘’‚‛]/g, "$&$&")}'` : argv(w, true);
};

/** The words as one line to paste into a terminal on `platform`. */
export const commandLine = (
  words: ReadonlyArray<string>,
  platform: NodeJS.Platform = process.platform,
): string => {
  const word = (w: string) => shellWord(w, platform);
  if (platform !== "win32") return words.map(word).join(" ");
  const [first = "", ...rest] = words.map(linkWord);
  // A quoted word at the line's start is a value PowerShell prints; its
  // call operator `&` runs it as the program.
  const program = word(first) === first ? first : `& ${word(first)}`;
  // Windows PowerShell 5.1 drops a `"` inside a quoted word on its way to
  // a program, so the first word with one and the words after it go after
  // `--%`, which hands them on as written, but for ending the line at a `|`
  // and expanding `%NAME%` (about_Parsing).  7.3 and later splits what follows
  // it at spaces instead (PowerShell issue 18664).  Command Prompt hands the
  // `--%` on as a word, which the CLI leaves out (`typedWords`).
  const at = rest.findIndex((w) => w.includes('"'));
  if (at >= 0)
    return [
      program,
      ...rest.slice(0, at).map(word),
      "--%",
      ...rest.slice(at).map((w) => (plainOnWindows.test(w) ? w : argv(w, true))),
    ].join(" ");
  return [program, ...rest.map(word)].join(" ");
};

/**
 * `value` as JSON for a word of a line `commandLine` writes for `platform`,
 * which the CLI reads back (`jsonTyped`).  No `"` inside a word gets through
 * every Windows shell, so there it is written with single quotes for JSON's
 * own, and what a shell would act on, in its strings alone, as JSON's escapes
 * (`\u0024`).
 */
export const jsonWord = (value: unknown, platform: NodeJS.Platform = process.platform): string => {
  const json = JSON.stringify(value);
  if (platform !== "win32") return json;
  const escaped = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
  return json.replace(/\\.|["'$`%“”„]/g, (c) =>
    c === '"' ? "'" : c === '\\"' ? escaped('"') : c.startsWith("\\") ? c : escaped(c),
  );
};

/**
 * What a person typed as JSON, or pasted from a line of `jsonWord`'s, as JSON:
 * with no `"` in it, its single quotes are JSON's.  Valid JSON is never
 * changed, since without a `"` it holds no text.
 */
export const jsonTyped = (text: string): string =>
  text.includes('"') ? text : text.replaceAll("'", '"');

/**
 * A path as a person typed it in quotes on `platform`.  Windows reads the last
 * `\"` of `"C:\films\"` as a quote in the word, and hands the program
 * `C:\films"`: no path there holds a `"`, so one at the end is the separator it
 * was typed as.
 */
export const pathTyped = (typed: string, platform: NodeJS.Platform = process.platform): string =>
  platform === "win32" ? typed.replace(/"$/, "\\") : typed;

/**
 * The words the CLI was started with, less the first `--%` on Windows: in a
 * line `commandLine` wrote it is PowerShell's, and Command Prompt hands it on.
 */
export const typedWords = (
  words: ReadonlyArray<string>,
  platform: NodeJS.Platform = process.platform,
): ReadonlyArray<string> => {
  const at = platform === "win32" ? words.indexOf("--%") : -1;
  return at < 0 ? words : words.toSpliced(at, 1);
};

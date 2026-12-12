import { expect, it } from "vitest";
import { commandLine, jsonWord } from "../src/commandLine.ts";

// Each shell's own quoting: a POSIX shell ends a single-quoted word at a
// `'` and keeps a `\` only quoted; PowerShell doubles a `'` inside one.
it("quotes a word with a space, a quote or a backslash as the computer's terminal reads it, leaving plain words bare", () => {
  const words = ["arroxy", "setting", "set", "tools.yt-dlp", "--value"];
  expect(commandLine([...words, "/Users/Jo's Mac/bin/yt-dlp"], "darwin")).toBe(
    "arroxy setting set tools.yt-dlp --value '/Users/Jo'\\''s Mac/bin/yt-dlp'",
  );
  expect(commandLine([...words, "/srv/a\\b"], "linux")).toBe(
    "arroxy setting set tools.yt-dlp --value '/srv/a\\b'",
  );
  expect(commandLine([...words, "C:\\Users\\Jo's PC\\yt-dlp.exe"], "win32")).toBe(
    "arroxy setting set tools.yt-dlp --value 'C:\\Users\\Jo''s PC\\yt-dlp.exe'",
  );
  // A curly quote ends a PowerShell single-quoted word as `'` does.
  expect(commandLine([...words, "C:\\Jo’s PC\\yt-dlp.exe"], "win32")).toBe(
    "arroxy setting set tools.yt-dlp --value 'C:\\Jo’’s PC\\yt-dlp.exe'",
  );
  // A `,` makes an array in PowerShell.
  expect(commandLine([...words, "C:\\a,b\\yt-dlp.exe"], "win32")).toBe(
    "arroxy setting set tools.yt-dlp --value 'C:\\a,b\\yt-dlp.exe'",
  );
  expect(commandLine([...words, "C:\\Tools\\yt-dlp.exe"], "win32")).toBe(
    "arroxy setting set tools.yt-dlp --value C:\\Tools\\yt-dlp.exe",
  );
  // A short flag stays bare; Windows PowerShell 5.1 splits `-x.y` at the
  // dot, so that word is quoted.
  expect(commandLine(["winget", "install", "-e", "-x.y"], "win32")).toBe(
    "winget install -e '-x.y'",
  );
});

// Windows PowerShell 5.1 drops a `"` inside a quoted word on its way to a
// program; after `--%` every PowerShell hands the rest on as written, and
// the program splits it by CommandLineToArgvW's rules.  Before `--%`,
// PowerShell's own quoting still keeps a `%` or `|` as typed.
it("on Windows puts --% just before the first word holding a double quote, the words before it quoted for PowerShell and the rest as a Windows program splits them", () => {
  const value = `value=${JSON.stringify({ name: "firefox", profile: "C:\\Pro files\\" })}`;
  expect(commandLine(["arroxy", "setting", "set", "browser", "--set", value], "win32")).toBe(
    String.raw`arroxy setting set browser --set --% "value={\"name\":\"firefox\",\"profile\":\"C:\\Pro files\\\\\"}"`,
  );
  expect(commandLine(["arroxy", "add", "C:\\50% off|x.mp4", "--set", 'title="a"'], "win32")).toBe(
    String.raw`arroxy add 'C:\50% off|x.mp4' --set --% "title=\"a\""`,
  );
});

// After `--%` PowerShell still ends the line at a `|` and expands `%NAME%`
// (about_Parsing; measured in Windows PowerShell 5.1), so JSON written
// there carries both as its own escapes, which read back as the same value.
it("writes JSON for a command line with | and % as JSON escapes on Windows, the same value read back, and as is elsewhere", () => {
  const value = { naming: "%(title)s|%PATH%", plain: "a b" };
  const win = jsonWord(value, "win32");
  expect(win).not.toMatch(/[|%]/);
  expect(JSON.parse(win)).toEqual(value);
  expect(jsonWord(value, "linux")).toBe(JSON.stringify(value));
});

// PowerShell reads a quoted word at a line's start as a value to print,
// not a program to run; its call operator `&` runs it (about_Operators).
it("on Windows runs a program named by a quoted path through PowerShell's call operator", () => {
  const pipx = "C:\\Program Files\\pipx\\pipx.exe";
  expect(commandLine([pipx, "install", "yt-dlp"], "win32")).toBe(
    "& 'C:\\Program Files\\pipx\\pipx.exe' install yt-dlp",
  );
  expect(commandLine(["C:\\Users\\Jo's PC\\pipx.exe", "install", "yt-dlp"], "win32")).toBe(
    "& 'C:\\Users\\Jo''s PC\\pipx.exe' install yt-dlp",
  );
  expect(commandLine([pipx, "install", '"yt-dlp"'], "win32")).toBe(
    String.raw`& 'C:\Program Files\pipx\pipx.exe' install --% "\"yt-dlp\""`,
  );
  expect(commandLine(["C:\\Tools\\pipx.exe", "install", "yt-dlp"], "win32")).toBe(
    "C:\\Tools\\pipx.exe install yt-dlp",
  );
  expect(commandLine(["/opt/my tools/pipx", "install", "yt-dlp"], "linux")).toBe(
    "'/opt/my tools/pipx' install yt-dlp",
  );
});

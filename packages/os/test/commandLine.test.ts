import { expect, it } from "vitest";
import { commandLine } from "../src/commandLine.ts";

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

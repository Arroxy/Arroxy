import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { commandLine, jsonTyped, jsonWord, typedWords } from "../src/commandLine.ts";
import { osProgram } from "../src/processes.ts";

// PowerShell reads a quoted word at a line's start as a value to print,
// not a program to run; its call operator `&` runs it (about_Operators).
it("on Windows runs a program named by a quoted path through PowerShell's call operator", () => {
  const pipx = "C:\\Program Files\\pipx\\pipx.exe";
  expect(commandLine([pipx, "install", "yt-dlp"], "win32")).toBe(
    '& "C:\\Program Files\\pipx\\pipx.exe" install yt-dlp',
  );
  expect(commandLine(["C:\\Users\\Jo's PC\\pipx.exe", "install", "yt-dlp"], "win32")).toBe(
    '& "C:\\Users\\Jo\'s PC\\pipx.exe" install yt-dlp',
  );
  expect(commandLine([pipx, "install", '"yt-dlp"'], "win32")).toBe(
    String.raw`& "C:\Program Files\pipx\pipx.exe" install --% "\"yt-dlp\""`,
  );
  expect(commandLine(["C:\\Tools\\pipx.exe", "install", "yt-dlp"], "win32")).toBe(
    "C:\\Tools\\pipx.exe install yt-dlp",
  );
  expect(commandLine(["/opt/my tools/pipx", "install", "yt-dlp"], "linux")).toBe(
    "'/opt/my tools/pipx' install yt-dlp",
  );
});

// Bug: a command Arroxy prints held single quotes and PowerShell's `--%`, so
// one with a spaced path, a link's `&` or JSON broke in Command Prompt, and
// one with JSON in PowerShell 7.3 and later.
it.runIf(process.platform === "win32")(
  "a command pasted into Command Prompt or Windows PowerShell, and the newer PowerShell where it is installed, hands the program the same words, and its JSON reads back whole",
  () => {
    const value = {
      name: `it's a & b | "c" <d> %PATH% ^ $e \`f “g” Відео`,
      to: "C:\\My Clips\\",
      n: [1, null],
    };
    const words = [
      "C:\\Відео\\",
      "C:\\Users\\Ann Lee\\My Clips",
      "https://site.test/watch?v=a&list=b%20c",
      "https://site.test/$a?v=a&list=b",
      "Jo's (1), 50% off; <b> ^",
      jsonWord(value),
      "--last",
    ];
    expect(JSON.parse(jsonTyped(jsonWord(value)))).toEqual(value);
    // Only a word with a double quote and those after it aren't for the newer one.
    const quoted = ["--names.item", '{title} "live"', "https://site.test/watch?v=a&list=b", "a|b"];
    const print =
      "process.stdout.write(Buffer.from(JSON.stringify(process.argv.slice(1))).toString('base64'))";
    const run = (words: ReadonlyArray<string>, newer: boolean) => {
      const line = commandLine(["node", "-e", print, "--", ...words]);
      const encoded = Buffer.from(line, "utf16le").toString("base64");
      const shells = [
        { file: "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`] },
        { file: osProgram("powershell"), args: ["-NoProfile", "-EncodedCommand", encoded] },
        ...(newer ? [{ file: "pwsh.exe", args: ["-NoProfile", "-EncodedCommand", encoded] }] : []),
      ];
      return shells.flatMap(({ file, args }) => {
        const r = spawnSync(file, args, { encoding: "utf8", windowsVerbatimArguments: true });
        if (file === "pwsh.exe" && r.error !== undefined) return [];
        return [{ file, words: JSON.parse(Buffer.from(r.stdout, "base64").toString("utf8")) }];
      });
    };
    const said = run(words, true);
    expect(said.length).toBeGreaterThanOrEqual(2);
    // A link's `$` goes as its percent escape.
    const handed = words.map((w) => w.replace("/$a?", "/%24a?"));
    expect(said).toEqual(said.map(({ file }) => ({ file, words: handed })));
    expect(run(quoted, false).map((s) => ({ ...s, words: typedWords(s.words) }))).toEqual(
      ["cmd.exe", osProgram("powershell")].map((file) => ({ file, words: quoted })),
    );
  },
);

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  chooserFor,
  launchFor,
  NotTaken,
  type Opener,
  openFile,
  openNote,
  runLaunch,
} from "../src/opening.ts";

// Hand-written, modeled on the system opener: what it was handed to start
// and to reveal, and `start` failing when no program takes the target.
const opener = (noApp = false, noManager = false, typed?: string) => {
  const started: Array<string> = [];
  const revealed: Array<string> = [];
  const asked: Array<string> = [];
  const to: Opener = {
    ...(typed === undefined ? {} : { typeOf: () => Promise.resolve(typed) }),
    start: (t) => (
      started.push(t),
      noApp ? Promise.reject(new NotTaken("no app", 4)) : Promise.resolve()
    ),
    reveal: (t) => (
      revealed.push(t),
      noManager ? Promise.reject(new Error("no file manager")) : Promise.resolve()
    ),
    ask: (t) => (asked.push(t), Promise.resolve()),
  };
  return { to, started, revealed, asked };
};

const words = { title: (name: string) => `Open ${name} with`, open: "Open", cancel: "Cancel" };

let folder = "";
beforeEach(() => {
  folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-open-")));
});
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));
const file = (name: string) => {
  const f = path.join(folder, name);
  fs.writeFileSync(f, "");
  return f;
};

it("a path at home opens; one not there is missing; a relative or network path is refused and never handed over", async () => {
  // This user's home, as `os.homedir()` reads it, is the test's folder.
  const was = { HOME: process.env["HOME"], USERPROFILE: process.env["USERPROFILE"] };
  process.env["HOME"] = process.env["USERPROFILE"] = folder;
  try {
    const f = file("a.mp4");
    const home = opener();
    expect(await openFile("~/a.mp4", home.to)).toBe("opened");
    expect(home.started).toEqual([f]);
  } finally {
    for (const [k, v] of Object.entries(was))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
  const o = opener();
  expect(await openFile(path.join(folder, "gone.mp4"), o.to)).toBe("missing");
  for (const given of [
    "Videos/a.mp4",
    "~someone/a.mp4",
    "//nas/share/a.mp4",
    // Absolute only on Windows, where it is a network path.
    "\\\\nas\\share\\a.mp4",
    42,
  ])
    expect(await openFile(given, o.to)).toBe("refused");
  expect(o.started).toEqual([]);
});

it.each([
  "setup.exe",
  "tool.AppImage",
  "install.sh",
  "os.iso",
  "app.dmg",
  "pack.zip",
  "letter.docm",
])(
  "a downloaded %s, which could run something, is shown in its folder, never started",
  async (name) => {
    const o = opener();
    const f = file(name);
    expect(await openFile(f, o.to)).toBe("shown");
    // Nor is the person asked for an app that opens it.
    expect(await openFile(f, o.to, words)).toBe("shown");
    expect([o.started, o.asked]).toEqual([[], []]);
    expect(o.revealed).toEqual([f, f]);
  },
);

// Hand-written, modeled on Linux's xdg-open without the `mimetype` tool,
// which types a file by `file --mime-type`: a download's text starting with
// `#!` is `text/x-shellscript` whatever its name says.
it.each([
  ["notes.txt", "text/x-shellscript"],
  ["clip.mp4", "text/x-shellscript"],
  ["clip.mp3", "application/x-desktop"],
  ["page.pdf", "application/x-executable"],
  ["talk.srt", "text/x-shellscript"],
  ["clip.mp4", "inode/x-empty"],
  ["notes.txt", "text/xml"],
  ["talk.ttml", "application/xml"],
  ["clip.jpg", "image/svg+xml"],
  ["clip.png", "image/x-eps"],
  ["clip.mp3", "audio/x-mpegurl"],
  ["notes.txt", "text/x-csrc"],
])("a %s the opener types as %s is revealed, never started", async (name, type) => {
  const o = opener(false, false, type);
  const f = file(name);
  expect(await openFile(f, o.to)).toBe("shown");
  expect(o.started).toEqual([]);
  expect(o.revealed).toEqual([f]);
});

// Hand-written, modeled on the types shared-mime-info 2.4 gives these names.
it.each([
  ["clip.mp4", "video/mp4"],
  ["clip.mkv", "video/x-matroska"],
  ["clip.webm", "video/webm"],
  ["song.mp3", "audio/mpeg"],
  ["song.m4a", "audio/mp4"],
  ["song.opus", "audio/x-opus+ogg"],
  ["cover.jpg", "image/jpeg"],
  ["cover.png", "image/png"],
  ["cover.webp", "image/webp"],
  ["book.pdf", "application/pdf"],
  ["about.txt", "text/plain"],
  ["talk.srt", "application/x-subrip"],
  ["talk.vtt", "text/vtt"],
])(
  "a %s the opener types as %s, as Linux types a real one, opens in its app",
  async (name, type) => {
    const o = opener(false, false, type);
    const f = file(name);
    expect(await openFile(f, o.to)).toBe("opened");
    expect(o.started).toEqual([f]);
  },
);

// Bug: on Linux, a file Open couldn't open said "the computer's opener
// couldn't be started", whether no app took the file or there was no
// display to open it on, which tells the person nothing to do.
it("says no app took a file when the opener's own exit says so, its folder shown instead, and no display where there is none to open or show it on", async () => {
  const f = file("clip.mkv");
  const shown: Array<string> = [];
  // The opener runs and exits 4, as `xdg-open` does when `gio` finds no
  // default app for the file's type.
  const noApp: Opener = {
    start: () =>
      runLaunch({ command: process.execPath, args: ["-e", "process.exit(4)"], reads: true }),
    reveal: async (t) => void shown.push(t),
    ask: () => Promise.reject(new NotTaken("no app", 4)),
  };
  expect(await openFile(f, noApp)).toBe("no_app");
  expect(await openFile(f, noApp, words)).toBe("no_app");
  expect(shown).toEqual([f, f]);
  // Nothing on this computer asks which app: there is no file to go looking for.
  const silent = { ...noApp, ask: () => Promise.reject(new Error("no portal")) };
  expect(await openFile(f, silent, words)).toBe("no_chooser");
  expect(shown).toEqual([f, f]);
  // A Linux computer with no display, as a server is.
  const headless: Opener = {
    start: (t) => runLaunch(launchFor("linux", "start", t, {})),
    reveal: (t) => runLaunch(launchFor("linux", "reveal", t, {})),
    ask: (t) => runLaunch(chooserFor("linux", t, words, {})),
  };
  expect(await openFile(f, headless)).toBe("no_display");
  expect(await openFile(f, headless, words)).toBe("no_display");
});

it("a note in an Obsidian vault opens in Obsidian by its path alone, and one in any other folder, or with no Obsidian here, is shown in its folder", async () => {
  fs.mkdirSync(path.join(folder, "Studies"));
  const note = file(path.join("Studies", "Skies & clouds.md"));
  const plain = opener();
  expect(await openNote(note, plain.to)).toBe("shown");
  expect(plain).toMatchObject({ started: [], revealed: [note] });

  fs.mkdirSync(path.join(folder, ".obsidian"));
  const vault = opener();
  expect(await openNote(note, vault.to)).toBe("opened");
  expect(vault).toMatchObject({
    started: [`obsidian://open?path=${encodeURIComponent(note)}`],
    revealed: [],
  });
  const none = opener(true);
  expect(await openNote(note, none.to)).toBe("no_app");
  expect(none.revealed).toEqual([note]);
});

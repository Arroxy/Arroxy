import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { inertOpener, type Opener, openFile } from "../src/opening.ts";

// Hand-written, modeled on the system opener: what it was handed to start
// and to reveal, and `start` failing when no program takes the target.
const opener = (noApp = false, noManager = false, typed?: string) => {
  const started: Array<string> = [];
  const revealed: Array<string> = [];
  const to: Opener = {
    ...(typed === undefined ? {} : { typeOf: () => Promise.resolve(typed) }),
    start: (t) => (
      started.push(t),
      noApp ? Promise.reject(new Error("no app")) : Promise.resolve()
    ),
    reveal: (t) => (
      revealed.push(t),
      noManager ? Promise.reject(new Error("no file manager")) : Promise.resolve()
    ),
  };
  return { to, started, revealed };
};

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

it.each([
  "clip.mp4",
  "clip.webm",
  "song.opus",
  "song.flac",
  "page.pdf",
  "clip.MKV",
  "talk.en.srt",
  "clip.jpg",
  "clip.webp",
  "clip.description.txt",
])("a downloaded %s opens in its app", async (name) => {
  const o = opener();
  const f = file(name);
  expect(await openFile(f, o.to)).toBe("opened");
  expect(o.started).toEqual([f]);
});

it.each([
  "setup.exe",
  "run.sh",
  "Run.command",
  "link.lnk",
  "page.url",
  "page.html",
  "photo.svg",
  "feed.xml",
  "clip.nfo",
  "launch.desktop",
  "no-extension",
  "clip.mp4.exe",
])("a downloaded %s is only revealed, never started", async (name) => {
  const o = opener();
  const f = file(name);
  expect(await openFile(f, o.to)).toBe("shown");
  expect(o.started).toEqual([]);
  expect(o.revealed).toEqual([f]);
});

it("a folder named like a video, and a video no app takes, are revealed, not opened", async () => {
  const dir = path.join(folder, "x.mp4");
  fs.mkdirSync(dir);
  const o = opener();
  expect(await openFile(dir, o.to)).toBe("shown");
  expect(o.started).toEqual([]);
  expect(o.revealed).toEqual([dir]);

  // No app takes it: the opener is asked to start it, then to reveal it.
  const f = file("clip.mp4");
  const none = opener(true);
  expect(await openFile(f, none.to)).toBe("shown");
  expect(none.started).toEqual([f]);
  expect(none.revealed).toEqual([f]);
});

it("a file no file manager can reveal either is failed", async () => {
  expect(await openFile(file("clip.mp4"), opener(true, true).to)).toBe("failed");
});

it("a package kind is revealed, never started, wherever it is: a .pkg folder, or a file inside an .app", async () => {
  const pkg = path.join(folder, "Install.pkg");
  fs.mkdirSync(pkg);
  const bundle = path.join(folder, "Some.app");
  fs.mkdirSync(bundle);
  const inside = path.join(bundle, "clip.nfo");
  fs.writeFileSync(inside, "");
  const video = path.join(bundle, "clip.mp4");
  fs.writeFileSync(video, "");
  const o = opener();
  expect(await openFile(pkg, o.to)).toBe("shown");
  expect(await openFile(inside, o.to)).toBe("shown");
  expect(o.revealed).toEqual([pkg, inside]);
  // A video inside a bundle is only a file: it opens.
  expect(await openFile(video, o.to)).toBe("opened");
  expect(o.started).toEqual([video]);
});

// A symbolic link to a file needs Developer Mode on Windows.
it.skipIf(process.platform === "win32")(
  "a link counts as what it leads to: a video named link to a program is shown, a link to a video opens the video",
  async () => {
    const program = file("setup.exe");
    const lure = path.join(folder, "clip.mp4");
    fs.symlinkSync(program, lure);
    const o = opener();
    expect(await openFile(lure, o.to)).toBe("shown");
    expect(o.started).toEqual([]);
    expect(o.revealed).toEqual([lure]);

    const video = file("real.mkv");
    const link = path.join(folder, "link");
    fs.symlinkSync(video, link);
    const v = opener();
    expect(await openFile(link, v.to)).toBe("opened");
    expect(v.started).toEqual([video]);

    fs.rmSync(video);
    expect(await openFile(link, opener().to)).toBe("missing");
  },
);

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

it("a dry run answers by the same policy: a kind that is only shown, a missing file and a network path are not opened", async () => {
  expect(await openFile(file("clip.mp4"), inertOpener)).toBe("opened");
  expect(await openFile(file("setup.exe"), inertOpener)).toBe("shown");
  expect(await openFile(path.join(folder, "gone.mp4"), inertOpener)).toBe("missing");
  expect(await openFile("//nas/share/a.mp4", inertOpener)).toBe("refused");
});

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
  ["clip.mp3", "audio/x-mpegurl"],
  ["notes.txt", "text/x-csrc"],
])("a %s the opener types as %s is revealed, never started", async (name, type) => {
  const o = opener(false, false, type);
  const f = file(name);
  expect(await openFile(f, o.to)).toBe("shown");
  expect(o.started).toEqual([]);
  expect(o.revealed).toEqual([f]);
});

it.each([
  ["clip.mp4", "video/mp4"],
  ["clip.m4a", "audio/mp4"],
  ["clip.ogg", "video/ogg"],
  ["clip.webp", "image/webp"],
  ["page.pdf", "application/pdf"],
  ["book.epub", "application/epub+zip"],
  ["comic.cbz", "application/zip"],
  ["notes.txt", "text/plain"],
  ["talk.vtt", "text/vtt"],
  ["clip.ts", "video/mp2t"],
])("a %s the opener types as %s opens in its app", async (name, type) => {
  const o = opener(false, false, type);
  const f = file(name);
  expect(await openFile(f, o.to)).toBe("opened");
  expect(o.started).toEqual([f]);
});

it("a file whose type can't be found is revealed, never started", async () => {
  const f = file("clip.mp4");
  const o = opener();
  const to: Opener = { ...o.to, typeOf: () => Promise.reject(new Error("no xdg-mime")) };
  expect(await openFile(f, to)).toBe("shown");
  expect(o.started).toEqual([]);
});

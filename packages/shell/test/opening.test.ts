import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type FileHandOff, reveal, showLogs, webPage } from "../src/opening.ts";

// Hand-written, modeled on Electron's `shell`: what it was asked to show.
const handOff = () => {
  const shown: Array<string> = [];
  const to: FileHandOff = { showItemInFolder: (f) => void shown.push(f) };
  return { to, shown };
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

it("a path at home is shown; one not there is missing; a relative or network path is refused and never handed over", () => {
  // This user's home, as `os.homedir()` reads it, is the test's folder.
  const was = { HOME: process.env["HOME"], USERPROFILE: process.env["USERPROFILE"] };
  process.env["HOME"] = process.env["USERPROFILE"] = folder;
  try {
    const f = file("a.mp4");
    const home = handOff();
    expect(reveal("~/a.mp4", home.to)).toBe("shown");
    expect(home.shown).toEqual([f]);
  } finally {
    for (const [k, v] of Object.entries(was))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
  const h = handOff();
  expect(reveal(path.join(folder, "gone.mp4"), h.to)).toBe("missing");
  for (const given of [
    "Videos/a.mp4",
    "~someone/a.mp4",
    "//nas/share/a.mp4",
    // Absolute only on Windows, where it is a network path.
    "\\\\nas\\share\\a.mp4",
    42,
  ])
    expect(reveal(given, h.to)).toBe("refused");
  expect(h.shown).toEqual([]);
});

it("the log is shown while it is there, and what is left of its folder once a person deleted it", () => {
  const h = handOff();
  showLogs(folder, h.to);
  const logs = path.join(folder, "logs");
  fs.mkdirSync(logs);
  showLogs(folder, h.to);
  const log = file(path.join("logs", "arroxy.log"));
  showLogs(folder, h.to);
  expect(h.shown).toEqual([folder, logs, log]);
});

it.each([
  { url: "https://example.com/watch?v=1", is: true },
  { url: "http://example.com/", is: true },
  { url: "HTTPS://EXAMPLE.COM/", is: true },
  { url: "file:///etc/passwd", is: false },
  { url: "javascript:alert(1)", is: false },
  { url: "data:text/html,<p>hi", is: false },
  { url: "magnet:?xt=urn:btih:abc", is: false },
  { url: "arroxy-app://renderer/", is: false },
  { url: "not a url", is: false },
])("$url is a web page for the system browser: $is", ({ url, is }) => {
  expect(webPage(url)).toBe(is);
});

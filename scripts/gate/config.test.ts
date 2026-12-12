import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readConfig } from "./config.ts";

let root = "";
let base: object;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "gate-config-"));
  for (const f of ["notes/Releases", "notes.git", "store"])
    fs.mkdirSync(path.join(root, f), { recursive: true });
  base = {
    records: path.join(root, "notes", "Releases"),
    vault: { workTree: path.join(root, "notes"), gitDir: path.join(root, "notes.git") },
    store: path.join(root, "store"),
    serve: { port: 8790 },
  };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const written = (config: object) => {
  const file = path.join(root, "config.json");
  fs.writeFileSync(file, JSON.stringify(config));
  return file;
};

const ACTS = {
  ssh: ["ssh", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=15", "gate@win-x64"],
  copy: ["machine-copy", "win-x64"],
  hold: ["machine-hold", "win-x64"],
  fresh: ["machine-fresh", "win-x64"],
  release: ["machine-release", "win-x64"],
};

it("loads a config that names no machines with none, and one that does with each machine's acts", () => {
  expect(readConfig(written(base)).machines).toEqual({});
  expect(readConfig(written({ ...base, machines: { "win-x64": ACTS } })).machines).toEqual({
    "win-x64": ACTS,
  });
});

it("refuses a machine whose act isn't an argv, naming it", () => {
  const file = written({
    ...base,
    machines: { "win-x64": { ...ACTS, fresh: "machine-fresh win-x64" } },
  });
  expect(() => readConfig(file)).toThrow(/machines\.win-x64\.fresh must be an argv/);
});

it("reads the link a real candidate's journey downloads, and has none when the config names none", () => {
  expect(readConfig(written(base)).link).toBeUndefined();
  const link = "https://media.example.com/clip.mp4?a=1&b=2";
  expect(readConfig(written({ ...base, link })).link).toBe(link);
});

it.each([
  ["not an address", "clip.mp4"],
  ["a space", "https://example.com/a b"],
  ["a quote, which a Windows machine's command line can't carry", 'https://example.com/a"b'],
  ["a percent sign", "https://example.com/a%20b"],
  ["a number", 5],
])("refuses a link that is %s, naming link", (_, link) => {
  expect(() => readConfig(written({ ...base, link }))).toThrow(/link must be an http or https/);
});

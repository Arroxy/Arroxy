// What the app takes of what the system hands it to open, and when the
// window's page gets it.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import type { Handed } from "@arroxy/client/bridge";
import { registration } from "../src/opener.ts";
import { givenIn, outside, wordsOf } from "../src/outside.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-outside-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const magnet = `magnet:?xt=urn:btih:${"a1".repeat(20)}`;

it("takes magnet links and torrent files from a command line, and nothing else that stands there", () => {
  const words = [
    "--hidden",
    "--x=a.torrent",
    magnet,
    "b.torrent",
    "https://example.com/c.torrent/",
  ];
  const address = pathToFileURL(path.join(dir, "d e.torrent")).href;
  expect(
    givenIn(
      [...words, "--data", "x.torrent", address, "file://%.torrent", "notes.txt", "MAGNET:?xt=1"],
      dir,
      ["--data"],
    ),
  ).toEqual([magnet, path.join(dir, "b.torrent"), path.join(dir, "d e.torrent"), "MAGNET:?xt=1"]);
});

// The words Windows starts a program with, as it splits its command line
// (`CommandLineToArgvW`), for a command without backslashes before a quote.
const split = (command: string) =>
  [...command.matchAll(/(?:"[^"]*"|[^\s"])+/g)].map(([w]) => w.replaceAll('"', ""));

it("a link that brings words of its own hands over itself alone: no switch, and no file", () => {
  const command = registration("C:/Arroxy.exe").find(([key]) => key.endsWith("command"))![2];
  const started = (link: string) => {
    const argv = split(command.replace("%1", link)).slice(1);
    // Chromium and Node read no switch after it.
    expect(argv[0]).toBe("--");
    const words = wordsOf(argv, ["--data"]);
    return { own: words.own, given: givenIn(words.all, dir, ["--data"]) };
  };
  for (const more of [
    "",
    '" --gpu-launcher="C:/Windows/notepad.exe',
    '" --no-sandbox "--inspect=0.0.0.0:9229',
    '" "//evil/a.torrent',
    '" -- --data "//evil/share',
  ])
    expect(started(`magnet:?xt=1${more}`)).toEqual({ own: [], given: ["magnet:?xt=1"] });
  expect(started('magnet:x" --data "//evil/share')).toEqual({ own: [], given: [] });
});

it("the app's own switches end where what it is to open begins, and a file named as a switch's value is none", () => {
  const words = (...argv: ReadonlyArray<string>) => wordsOf(argv, ["--data"]);
  expect(words("--data", "x.torrent", "--hidden", magnet, "--data", "y").own).toEqual([
    "--data",
    "x.torrent",
    "--hidden",
  ]);
  const plain = ["--data", "y"];
  expect(words(...plain)).toEqual({ own: plain, all: plain });
  // Several files opened at once, as a Linux desktop hands them over.
  expect(words("a.torrent", "b.torrent", "--", "c.torrent")).toEqual({
    own: [],
    all: ["a.torrent", "b.torrent"],
  });
});

const given = (got: ReadonlyArray<Handed>) => got.map((h) => h.given);

it("the page gets each once it listens, in the order they came, with why a file can't be read", async () => {
  const small = path.join(dir, "small.torrent");
  const big = path.join(dir, "big.torrent");
  fs.writeFileSync(small, "d4:infode");
  fs.writeFileSync(big, "");
  fs.truncateSync(big, 5_500_001);
  const files = [small, magnet, big, path.join(dir, "gone.torrent"), dir];
  // Nobody ever writes to it.
  if (process.platform !== "win32") {
    execFileSync("mkfifo", [path.join(dir, "pipe.torrent")]);
    files.push(path.join(dir, "pipe.torrent"));
  }
  const got: Array<Handed> = [];
  const o = outside((h) => got.push(h));
  expect(o.take(files)).toBe(true);
  // One that waits already is there.
  expect(o.take([magnet])).toBe(false);
  await new Promise((r) => setTimeout(r, 50));
  expect(got).toEqual([]);
  o.listen();
  await expect.poll(() => got.length).toBe(files.length);
  expect(given(got)).toEqual([
    { _tag: "file", name: "small.torrent", bytes: new TextEncoder().encode("d4:infode") },
    { _tag: "link", link: magnet },
    { _tag: "file", name: "big.torrent", why: "too_big" },
    { _tag: "file", name: "gone.torrent", why: "unread" },
    { _tag: "file", name: path.basename(dir), why: "unread" },
    ...(files.length > 5 ? [{ _tag: "file", name: "pipe.torrent", why: "unread" }] : []),
  ]);
});

it("what the person wasn't asked about yet comes again to a page that loads anew, and only so many wait", () => {
  const got: Array<Handed> = [];
  const o = outside((h) => got.push(h));
  const links = Array.from({ length: 60 }, (_, i) => `${magnet}&dn=${i}`);
  expect(o.take(links.slice(0, 2))).toBe(true);
  o.listen();
  o.done(got[0]!.id);
  o.load();
  o.listen();
  expect(given(got)).toEqual([0, 1, 1].map((i) => ({ _tag: "link", link: links[i] })));
  got.length = 0;
  o.take(links);
  expect(got).toHaveLength(50);
  expect(got.at(-1)).toEqual({ id: "", given: { _tag: "too_many" } });
  // None that is past them brings the window up, nor is it said again until one is asked about.
  const said = () => got.filter((h) => h.id === "").length;
  expect(o.take(["magnet:?xt=another"])).toBe(false);
  expect(said()).toBe(1);
  o.done(got[0]!.id);
  o.take(["magnet:?xt=another", "magnet:?xt=third"]);
  expect(said()).toBe(2);
  // Told while nobody on the page listened, they come again as it does.
  got.length = 0;
  o.listen();
  expect(got).toHaveLength(50);
});

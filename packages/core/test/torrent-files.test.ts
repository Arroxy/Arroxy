// What Arroxy takes from a stranger's torrent file or magnet link, and what it
// refuses, before the program that runs torrents sees any of it.

import { createHash } from "node:crypto";
import { Result } from "effect";
import { describe, expect, it } from "vitest";
import {
  fullTorrentFile,
  infoIn,
  LIMITS,
  notedPieces,
  notesWith,
  pieceHashes,
  readInfo,
  readTorrent,
  torrentFileOf,
} from "@arroxy/engine/torrentFile";
import { readMagnet, trackerOf, webSeedOf } from "@arroxy/engine/torrentLinks";

type Value = string | number | Buffer | ReadonlyArray<Value> | { readonly [key: string]: Value };
const text = (b: Buffer) => Buffer.concat([Buffer.from(`${b.length}:`), b]);
const encode = (v: Value): Buffer => {
  if (typeof v === "number") return Buffer.from(`i${v}e`);
  if (typeof v === "string") return text(Buffer.from(v));
  if (Buffer.isBuffer(v)) return text(v);
  if (Array.isArray(v))
    return Buffer.concat([Buffer.from("l"), ...v.map(encode), Buffer.from("e")]);
  const keys = Object.keys(v).toSorted();
  return Buffer.concat([
    Buffer.from("d"),
    ...keys.flatMap((k) => [encode(k), encode((v as { [key: string]: Value })[k]!)]),
    Buffer.from("e"),
  ]);
};
const PIECE = 16 * 1024;
const hashes = (bytes: number) => Buffer.alloc(Math.ceil(bytes / PIECE) * 20, 7);
const one = { name: "disk.iso", length: 40_000, "piece length": PIECE, pieces: hashes(40_000) };
const many = (files: ReadonlyArray<{ [key: string]: Value }>, bytes: number) => ({
  name: "set",
  files,
  "piece length": PIECE,
  pieces: hashes(bytes),
});
const leaf = (length: number, more: { [key: string]: Value } = {}) => ({
  "": { length, "pieces root": Buffer.alloc(32, 9), ...more },
});
const two = (tree: Value, name = "set") => ({
  name,
  "piece length": PIECE,
  "meta version": 2,
  "file tree": tree,
});
const read = (v: Value) => readTorrent(encode(v));
const taken = (v: Value) => Result.getOrThrow(read(v));
const why = (v: Value | Buffer) => {
  const r = Buffer.isBuffer(v) ? readTorrent(v) : read(v);
  return Result.isFailure(r) ? r.failure.why : "taken";
};

describe("a torrent file", () => {
  it("of one file", () => {
    const t = taken({
      info: one,
      comment: "hi",
      "created by": "me",
      "creation date": 1_700_000_000,
    });
    expect(t).toMatchObject({
      comment: "hi",
      madeBy: "me",
      madeAt: 1_700_000_000_000,
      content: {
        name: "disk.iso",
        size: 40_000,
        pieces: { count: 3, size: PIECE },
        entries: [{ path: ["disk.iso"], size: 40_000, link: false, at: 0 }],
        private: false,
        hashes: { v1: createHash("sha1").update(encode(one)).digest("hex") },
      },
    });
  });
  it("of several files, without what only fills up a piece", () => {
    const info = many(
      [
        { path: ["a", "b.txt"], length: 10 },
        { path: [".pad", "1"], length: PIECE - 10, attr: "p" },
        { path: ["c.txt"], length: 5 },
        { path: ["empty"], length: 0 },
        { path: ["to"], attr: "l", "symlink path": ["..", "..", "secret"] },
      ],
      PIECE + 5,
    );
    expect(taken({ info }).content.entries).toEqual([
      { path: ["set", "a", "b.txt"], size: 10, link: false, at: 0 },
      { path: ["set", "c.txt"], size: 5, link: false, at: PIECE },
      { path: ["set", "empty"], size: 0, link: false, at: PIECE + 5 },
      { path: ["set", "to"], size: 0, link: true, at: PIECE + 5 },
    ]);
  });
  it("of version 2, alone and beside version 1", () => {
    const tree = { a: { "b.txt": leaf(10) }, "c.txt": leaf(5) };
    const alone = taken({ info: two(tree), "piece layers": {} });
    expect(alone.content.hashes.v1).toBeUndefined();
    expect(alone.content.hashes.v2).toHaveLength(64);
    expect(alone.content.entries.map((e) => e.path)).toEqual([
      ["set", "a", "b.txt"],
      ["set", "c.txt"],
    ]);
    const files = [
      { path: ["a", "b.txt"], length: 10 },
      { path: ["p"], length: PIECE - 10, attr: "p" },
      { path: ["c.txt"], length: 5 },
    ];
    const both = taken({ info: { ...two(tree), ...many(files, PIECE + 5) }, "piece layers": {} });
    expect(Object.keys(both.content.hashes)).toEqual(["v1", "v2"]);
    expect(both.content.entries).toEqual(alone.content.entries);
    const single = taken({ info: two({ "x.iso": leaf(10) }, "x.iso"), "piece layers": {} });
    expect(single.content.entries[0]!.path).toEqual(["x.iso"]);
  });

  it("of both versions, with one file in a folder", () => {
    const info = { ...two({ "x.iso": leaf(10) }), ...many([{ path: ["x.iso"], length: 10 }], 10) };
    expect(taken({ info, "piece layers": {} }).content.entries[0]!.path).toEqual(["set", "x.iso"]);
  });

  it("reaches the program with its contents to the byte and nothing else", () => {
    const t = taken({
      info: one,
      announce: "https://tracker.example.org/a",
      "url-list": ["https://files.example.org/"],
      nodes: [["192.168.1.1", 53]],
      httpseeds: ["http://192.168.1.1/"],
    });
    expect(Buffer.from(t.bytes)).toEqual(encode({ info: one }));
    const again = Result.getOrThrow(readTorrent(t.bytes));
    expect(again.content).toEqual(t.content);
    expect(again.trackers).toEqual([]);
  });
  it("can be made of an info alone, which holds nothing after its end", () => {
    for (const info of [encode(one), encode(two({ a: leaf(5) }))]) {
      const t = Result.getOrThrow(readTorrent(torrentFileOf(info)));
      expect(t.content).toEqual(Result.getOrThrow(readInfo(info)));
      expect(Result.isFailure(readInfo(Buffer.concat([info, Buffer.from("\n")])))).toBe(true);
    }
  });
  it("may have a line break after it and a huge number nobody reads", () => {
    const t = encode({ info: one, "x-made": Number.MAX_SAFE_INTEGER });
    const odd = Buffer.from(
      `${t.toString("latin1").replace("9007199254740991", "99999999999999999999")}\n`,
      "latin1",
    );
    expect(Result.getOrThrow(readTorrent(odd)).content.name).toBe("disk.iso");
  });
  it("of an older app, without the files it fills pieces up with", () => {
    const files = [
      { path: ["a"], length: 10 },
      { path: ["_____padding_file_0_if you see this"], length: PIECE - 10 },
      { path: ["b"], length: 5 },
    ];
    expect(taken({ info: many(files, PIECE + 5) }).content.entries.map((e) => e.path[1])).toEqual([
      "a",
      "b",
    ]);
  });
  it("is private by any number but 0", () => {
    const is = (n: number) => taken({ info: { ...one, private: n } }).content.private;
    expect([is(0), is(1), is(2)]).toEqual([false, true, true]);
  });
  it("falls back on its one tracker where its list gives none", () => {
    const t = { info: one, announce: "https://a.example.org/x", "announce-list": [[""], []] };
    expect(taken(t).trackers).toEqual([{ url: "https://a.example.org/x", tier: 0 }]);
  });

  it("leaves no one and no key in a program's notes of it", () => {
    const notes = encode({
      "file-version": 2,
      info: one,
      peers: Buffer.alloc(6, 1),
      peers6: Buffer.alloc(18, 1),
      pieces: Buffer.from([0xc0]),
      trackers: [["https://t.example.org/key123/announce"]],
      "url-list": ["https://f.example.org/"],
    });
    const trackers = [
      { url: "https://b.example.org/x", tier: 3 },
      { url: "udp://a.example.org:80/", tier: 1 },
    ];
    expect(Buffer.from(notesWith(notes, { trackers: [], webSeeds: [] })!)).toEqual(
      encode({
        "file-version": 2,
        info: one,
        pieces: Buffer.from([0xc0]),
        trackers: [],
        "url-list": [],
      }),
    );
    const now = notesWith(notes, {
      pieces: Buffer.from([0x80]),
      trackers,
      webSeeds: ["https://x.example.org/"],
    })!;
    expect([...notedPieces(now)!]).toEqual([0x80]);
    expect(Buffer.from(now)).toEqual(
      encode({
        "file-version": 2,
        info: one,
        pieces: Buffer.from([0x80]),
        trackers: [["udp://a.example.org:80/"], ["https://b.example.org/x"]],
        "url-list": ["https://x.example.org/"],
      }),
    );
    expect(notesWith(Buffer.from("none"), { trackers, webSeeds: [] })).toBeUndefined();
    expect(notedPieces(encode({ "file-version": 1, pieces: "x" }))).toBeUndefined();
  });
  it("gives the hash of each piece", () => {
    expect(pieceHashes(taken({ info: one }).bytes)).toHaveLength(60);
    expect(pieceHashes(taken({ info: two({ a: leaf(5) }) }).bytes)).toBeUndefined();
  });
  it("has its info found in a program's notes", () => {
    expect(Buffer.from(infoIn(encode({ "file-version": 1, info: one, pieces: "x" }))!)).toEqual(
      encode(one),
    );
    expect(infoIn(Buffer.from("nothing"))).toBeUndefined();
  });

  it("names its trackers by tier, once each, and none at home", () => {
    const t = taken({
      info: one,
      announce: "https://left.example.org/a",
      "announce-list": [
        ["udp://a.example.org:80/announce", "http://192.168.1.1/announce"],
        [
          "https://b.example.org/x?user=1",
          "udp://a.example.org:80/announce",
          "wss://c.example.org",
        ],
      ],
      "url-list": "http://127.0.0.1:8080/x",
    });
    expect(t.trackers).toEqual([
      { url: "udp://a.example.org:80/announce", tier: 0 },
      { url: "https://b.example.org/x?user=1", tier: 1 },
    ]);
    expect(t.webSeeds).toEqual([]);
  });

  it.each<[string, Value | Buffer]>([
    ["nothing", Buffer.alloc(0)],
    ["a page", Buffer.from("<!doctype html>")],
    ["no info", { announce: "x" }],
    ["no pieces", { info: { name: "a", length: 5, "piece length": PIECE } }],
    ["pieces that don't add up", { info: { ...one, length: 400_000 } }],
    ["one file and a list", { info: { ...one, files: [{ path: ["a"], length: 40_000 }] } }],
    ["a size below nothing", { info: many([{ path: ["a"], length: -5 }], 0) }],
    ["a file of no name", { info: many([{ path: [], length: 5 }], 5) }],
    ["nothing in it", { info: many([{ path: ["a"], length: 0 }], 0) }],
    ["a version to come", { info: { ...one, "meta version": 3 } }],
    ["version 2 with version 1 by half", { info: { ...two({ a: leaf(5) }), length: 5 } }],
    ["a tree and no version", { info: { ...one, "file tree": { a: leaf(5) } } }],
    [
      "version 2 with odd pieces",
      { info: { ...two({ a: leaf(5) }), "piece length": 20_000 }, "piece layers": {} },
    ],
    [
      "two lists that differ",
      {
        info: { ...two({ a: leaf(5) }), ...many([{ path: ["b"], length: 5 }], 5) },
        "piece layers": {},
      },
    ],
    ["a key twice", Buffer.from("d4:infod4:name1:a4:name1:bee")],
    [
      "a tree out of order",
      Buffer.from(
        encode({ info: two({ a: leaf(5), b: leaf(5) }), "piece layers": {} })
          .toString("latin1")
          .replace("1:ad", "1:cd"),
        "latin1",
      ),
    ],
    ["a text past the end", Buffer.from("d4:info99999999:x")],
    ["a size too large", { info: { ...one, length: 1e19 } }],
    ["a number with a zero first", Buffer.from("d4:infod6:lengthi05eee")],
    ["no end", Buffer.from("d4:infod")],
  ])("is refused with %s", (_, v) => {
    expect(why(v)).toBe("not_a_torrent");
  });
  it.each<[string, () => Value | Buffer]>([
    ["of too many bytes", () => Buffer.alloc(LIMITS.bytes + 1, "d")],
    ["of lists without end", () => Buffer.alloc(1_000_000, "l")],
    ["of nothing but lists", () => Buffer.from(`l${"le".repeat(2_000_000)}e`)],
    [
      "of too many files",
      () => {
        const files = Array.from({ length: LIMITS.entries + 1 }, () => ({
          path: ["a"],
          length: 1,
        }));
        return { info: many(files, files.length) };
      },
    ],
    [
      "of too many folders in one another",
      () => ({ info: many([{ path: Array.from({ length: 33 }, () => "a"), length: 5 }], 5) }),
    ],
    ["of a name without end", () => ({ info: { ...one, name: "a".repeat(LIMITS.text + 1) } })],
  ])("is too big %s", (_, v) => {
    expect(why(v())).toBe("too_big");
  });
  it("of as many files as are let in is read at once", () => {
    const files = Array.from({ length: LIMITS.entries }, (_, i) => ({ path: [`${i}`], length: 1 }));
    expect(taken({ info: many(files, files.length) }).content.entries).toHaveLength(LIMITS.entries);
  });
});

it("a torrent file for other people says whom to ask, and is the same torrent", () => {
  const made = readTorrent(
    encode({
      announce: "https://one.example/announce",
      "announce-list": [["https://one.example/announce"], ["udp://two.example:1/announce"]],
      comment: "From the makers",
      "created by": "Somebody's app",
      "creation date": 1_700_000_000,
      info: one,
      "url-list": ["https://files.example/disk.iso"],
    }),
  );
  const t = Result.getOrThrow(made);
  const full = Result.getOrThrow(readTorrent(fullTorrentFile(t.bytes, t)));
  expect(full).toEqual(t);
  expect(full.trackers).toHaveLength(2);
  // Keys in the order of their bytes, or other programs refuse it.
  const keys = [
    ...Buffer.from(fullTorrentFile(t.bytes, t))
      .toString("latin1")
      .matchAll(
        /(?:8:announce|13:announce-list|7:comment|10:created by|13:creation date|4:info|8:url-list)/g,
      ),
  ].map(([k]) => k!.slice(k!.indexOf(":") + 1));
  expect(keys).toEqual(keys.toSorted());
  expect(keys).toHaveLength(7);
  const bare = { trackers: [], webSeeds: [] };
  expect(Result.getOrThrow(readTorrent(fullTorrentFile(t.bytes, bare)))).toMatchObject({
    ...bare,
    content: t.content,
  });
});

describe("a tracker", () => {
  it.each([
    ["https://t.example.org/announce", "https://t.example.org/announce"],
    ["UDP://T.example.org:80", "udp://t.example.org:80/"],
    ["udp://t.example.org:1337/announce", "udp://t.example.org:1337/announce"],
    ["http://[2606:4700::1]:80/a#b", "http://[2606:4700::1]/a"],
    ["http://8.8.8.8/announce", "http://8.8.8.8/announce"],
  ])("%s", (from, to) => {
    expect(trackerOf(from)).toBe(to);
  });
  it.each([
    "http://localhost/announce",
    "http://127.0.0.1/announce",
    "http://127.1/announce",
    "http://2130706433/announce",
    "http://0x7f.1/announce",
    "udp://0177.0.0.1:80",
    "udp://2130706433:80",
    "http://0.0.0.0/",
    "http://10.1.2.3/",
    "http://172.20.0.1/",
    "http://192.168.1.1/",
    "http://169.254.1.1/",
    "http://100.100.1.1/",
    "http://255.255.255.255/",
    "http://[::1]/",
    "http://[::ffff:192.168.1.1]/",
    "http://[64:ff9b::c0a8:101]/",
    "http://[2002:c0a8:101::1]/",
    "http://[fe80::1]/",
    "http://[fd00::1]/",
    "http://router/",
    "http://nas.local/",
    "http://nas.local./",
    "http://a@192.168.1.1/",
    "http://１２７.０.０.１/",
    "http://t.example.org\\@127.0.0.1/",
    "udp://t.example.org",
    "http://t.example.org/a,http://192.168.1.1/",
    "http://t.example.org/a\nhttp://192.168.1.1/",
    "wss://t.example.org/",
    "file:///etc/passwd",
    "",
  ])("%j is none to ask", (from) => {
    expect(trackerOf(from)).toBeUndefined();
  });
  it("by UDP is no web seed", () => {
    expect(webSeedOf("udp://t.example.org:80")).toBeUndefined();
  });
});

describe("a magnet link", () => {
  const V1 = "c12fe1c06bba254a9dc9f519b335aa7c1367a88a";
  const V2 = "a".repeat(64);
  it("gives its hashes, name, trackers and web seeds", () => {
    expect(
      readMagnet(
        `magnet:?xt=urn:btih:${V1}&xt=urn:btmh:1220${V2}&dn=A+film&tr=udp%3A%2F%2Ft.example.org%3A80&tr.1=http%3A%2F%2F10.0.0.1%2F&ws=https%3A%2F%2Ff.example.org%2Fx&x.pe=192.168.1.5:80&so=0`,
      ),
    ).toEqual({
      hashes: { v1: V1, v2: V2 },
      name: "A film",
      trackers: [{ url: "udp://t.example.org:80/", tier: 0 }],
      webSeeds: ["https://f.example.org/x"],
    });
  });
  it("may write its hash in letters", () => {
    expect(readMagnet("MAGNET:?xt=urn:btih:YEX6DQDLXISUVHOJ6UM3GNNKPQJWPKEK")).toEqual({
      hashes: { v1: V1 },
      trackers: [],
      webSeeds: [],
    });
  });
  it.each([
    "https://example.org/",
    "magnet:?dn=x",
    "magnet:?xt=urn:btih:123",
    "magnet:?xt=urn:ed2k:31d6cfe0d16ae931b73c59d7e0c089c0",
    `magnet:?xt=urn:btih:${V1}&xt=urn:btih:${"b".repeat(40)}`,
    `magnet:?xt=urn:btih:${V1}&dn=${"a".repeat(70_000)}`,
  ])("is none: %.60s", (link) => {
    expect(readMagnet(link)).toBeUndefined();
  });
});

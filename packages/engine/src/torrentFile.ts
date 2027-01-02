// Reads a torrent file, which is a stranger's from its first byte to its last.
//
// It is read here, before the program that runs torrents sees any of it, so that
// a file made to do harm meets limits and a strict reader first: more than these
// limits, a key given twice or a length that doesn't add up refuses the file
// whole.  Where two readers could take a file for two different torrents, this one
// refuses it, since the other reader is the program's.
//
// The program is then given a file written anew (`torrentFileOf`), which holds the
// contents to the byte, as the torrent's hashes need, and nothing else: no
// trackers, no web seeds, no addresses to start from.  Those reach it only as the
// core hands them on.

import { createHash } from "node:crypto";
import { Data, Result } from "effect";
import type { TorrentHashes, Tracker } from "./swarm.ts";
import { trackerOf, webSeedOf } from "./torrentLinks.ts";

/** What a torrent may hold at most. */
export const LIMITS = {
  bytes: 16 * 1024 * 1024, // of the torrent file
  entries: 50_000,
  depth: 32, // folders in one another
  text: 4096, // bytes of a name or a comment
  trackers: 200,
  webSeeds: 50,
} as const;
// How deep lists and dictionaries may lie in one another: a folder takes one.
const NESTED = LIMITS.depth + 8;

export class BadTorrent extends Data.TaggedError("BadTorrent")<{
  readonly why: "not_a_torrent" | "too_big";
  readonly raw: string;
}> {}

/**
 * A file, or a link to another entry, which is never made.  `path` is a
 * stranger's text, as it came: the core makes file names of it.  It begins with
 * the torrent's own name, its folder's; an only file's may be that name alone.
 */
export interface TorrentEntry {
  readonly path: ReadonlyArray<string>;
  readonly size: number;
  readonly link: boolean;
  readonly at: number; // where its bytes begin among all, which pieces are cut from
}
export interface TorrentContent {
  readonly name: string; // a stranger's text
  readonly hashes: TorrentHashes;
  readonly size: number;
  readonly pieces: { readonly count: number; readonly size: number };
  // In the torrent's order, without what only fills up a piece.
  readonly entries: ReadonlyArray<TorrentEntry>;
  // Found through its own trackers alone, whatever the settings say.
  readonly private: boolean;
}
export interface TorrentFile {
  readonly content: TorrentContent;
  readonly trackers: ReadonlyArray<Tracker>;
  readonly webSeeds: ReadonlyArray<string>;
  readonly comment?: string; // a stranger's text
  readonly madeBy?: string; // a stranger's text
  readonly madeAt?: number; // ms
  // To be handed to the program.
  readonly bytes: Uint8Array;
}

const bad = (raw: string) => new BadTorrent({ why: "not_a_torrent", raw });
const tooBig = (raw: string) => new BadTorrent({ why: "too_big", raw });

// ---- Bencode, the notation torrents are written in.

type Node =
  | { readonly is: "text"; readonly bytes: Buffer; readonly raw: Buffer }
  | { readonly is: "number"; readonly value: number; readonly raw: Buffer }
  | { readonly is: "list"; readonly items: ReadonlyArray<Node>; readonly raw: Buffer }
  | {
      readonly is: "dict";
      // By its key's bytes, a character each, in the order written.
      readonly items: ReadonlyMap<string, Node>;
      readonly raw: Buffer;
    };

const I = 0x69;
const L = 0x6c;
const D = 0x64;
const E = 0x65;
const COLON = 0x3a;
const isDigit = (b: number | undefined) => b !== undefined && b >= 0x30 && b <= 0x39;

// Throws `BadTorrent`, which `reading` catches.
// `more`: bytes after its end are passed over, as some programs leave a line break.
const decode = (all: Buffer, more: boolean): Node => {
  let at = 0;
  // Each takes more memory than its bytes did, so a file of nothing but empty
  // lists is refused.
  let left = LIMITS.entries * 24;
  const digits = (end: number): number => {
    const from = at;
    if (all[at] === 0x2d) at++;
    const first = at;
    while (isDigit(all[at])) at++;
    const text = all.toString("latin1", from, at);
    const value = Number(text);
    if (
      at === first ||
      all[at] !== end ||
      at - first > 20 ||
      (all[first] === 0x30 && at - from > 1)
    )
      throw bad(`no number at ${from}`);
    at++;
    // Refused only where it is used (`numberOf`).
    return value;
  };
  const text = (): Buffer => {
    if (!isDigit(all[at])) throw bad(`nothing known at ${at}`);
    const length = digits(COLON);
    if (length > all.length - at) throw bad(`a text past the end at ${at}`);
    at += length;
    return all.subarray(at - length, at);
  };
  const node = (deep: number): Node => {
    if (deep > NESTED) throw tooBig("too deep");
    if (--left < 0) throw tooBig("too many parts");
    const from = at;
    const raw = () => all.subarray(from, at);
    switch (all[at]) {
      case I: {
        at++;
        const value = digits(E);
        return { is: "number", value, raw: raw() };
      }
      case L: {
        at++;
        const items: Array<Node> = [];
        while (all[at] !== E) items.push(node(deep + 1));
        at++;
        return { is: "list", items, raw: raw() };
      }
      case D: {
        at++;
        const items = new Map<string, Node>();
        while (all[at] !== E) {
          const key = text().toString("latin1");
          if (items.has(key)) throw bad("a key twice");
          items.set(key, node(deep + 1));
        }
        at++;
        return { is: "dict", items, raw: raw() };
      }
      default: {
        const bytes = text();
        return { is: "text", bytes, raw: raw() };
      }
    }
  };
  const whole = node(0);
  if (at !== all.length && !more) throw bad("more after its end");
  return whole;
};

type Dict = Extract<Node, { is: "dict" }>;
const dictOf = (n: Node | undefined): Dict | undefined => (n?.is === "dict" ? n : undefined);
const listOf = (n: Node | undefined): ReadonlyArray<Node> | undefined =>
  n?.is === "list" ? n.items : undefined;
const numberOf = (n: Node | undefined): number | undefined =>
  n?.is === "number" && Number.isSafeInteger(n.value) ? n.value : undefined;
const bytesOf = (n: Node | undefined): Buffer | undefined =>
  n?.is === "text" ? n.bytes : undefined;
const utf8 = new TextDecoder("utf-8");
const textOf = (n: Node | undefined): string | undefined => {
  const bytes = bytesOf(n);
  if (bytes === undefined) return undefined;
  if (bytes.length > LIMITS.text) throw tooBig("a long text");
  return utf8.decode(bytes);
};

// ---- What it holds.

interface Found extends Omit<TorrentEntry, "at"> {
  readonly fills: boolean; // only fills up a piece
}
const attributes = (d: Dict) => {
  const said = bytesOf(d.items.get("attr"))?.toString("latin1") ?? "";
  return { link: said.includes("l"), fills: said.includes("p") };
};
const sizeOf = (d: Dict, link: boolean): number => {
  const size = link ? 0 : numberOf(d.items.get("length"));
  if (size === undefined || size < 0) throw bad("a file of no size");
  return size;
};

// What an older app that fills up pieces names the files it does so with.  Names
// that only the program takes for one show as a count that differs from its own.
const FILLER = "_____padding_file_";

// Version 1: a list of files, or the one file the torrent is named for.
const entries1 = (info: Dict, name: string): ReadonlyArray<Found> => {
  const files = info.items.get("files");
  if (files === undefined) {
    const { link, fills } = attributes(info);
    if (link || fills) throw bad("its one file is none");
    return [{ path: [name], size: sizeOf(info, false), link, fills }];
  }
  const list = listOf(files);
  if (list === undefined || list.length === 0) throw bad("no files");
  // Both would be two torrents in one.
  if (info.items.has("length")) throw bad("one file and a list of them");
  return list.map((f) => {
    const d = dictOf(f);
    if (d === undefined) throw bad("a file that is none");
    const { link, fills } = attributes(d);
    const parts = listOf(d.items.get("path.utf-8")) ?? listOf(d.items.get("path"));
    if (!fills && (parts === undefined || parts.length === 0)) throw bad("a file of no name");
    const path = (parts ?? []).map((p) => {
      const text = textOf(p);
      if (text === undefined) throw bad("a file of no name");
      return text;
    });
    if (path.length > LIMITS.depth) throw tooBig("too deep");
    return {
      path: [name, ...path],
      size: sizeOf(d, link),
      link,
      fills: fills || [name, ...path].join("/").includes(FILLER),
    };
  });
};

// Version 2: a tree of folders, whose leaves hold one key, which is empty.  One
// file alone in it is the torrent itself, unless version 1 `lists` it in a folder.
const entries2 = (tree: Dict, name: string, lists: boolean): ReadonlyArray<Found> => {
  const found: Array<Found> = [];
  const leafOf = (d: Dict) => (d.items.size === 1 ? dictOf(d.items.get("")) : undefined);
  const into = (d: Dict, above: ReadonlyArray<string>): void => {
    if (above.length > LIMITS.depth) throw tooBig("too deep");
    let before: string | undefined;
    for (const [key, n] of d.items) {
      const below = dictOf(n);
      if (key === "" || below === undefined) throw bad("a folder that is none");
      if (before !== undefined && before >= key) throw bad("files out of order");
      before = key;
      const path = [...above, utf8.decode(Buffer.from(key, "latin1"))];
      if (key.length > LIMITS.text) throw tooBig("a long text");
      const leaf = leafOf(below);
      if (leaf === undefined) {
        into(below, path);
        continue;
      }
      const { link, fills } = attributes(leaf);
      if (fills) throw bad("a filler in a tree");
      found.push({ path, size: sizeOf(leaf, link), link, fills });
    }
  };
  const only = tree.items.size === 1 ? dictOf([...tree.items.values()][0]) : undefined;
  into(tree, !lists && only !== undefined && leafOf(only) !== undefined ? [] : [name]);
  if (found.length === 0) throw bad("no files");
  return found;
};

const total = (entries: ReadonlyArray<Found>) => {
  const size = entries.reduce((n, e) => n + e.size, 0);
  if (!Number.isSafeInteger(size)) throw bad("it can't be so large");
  return size;
};
const SMALLEST = 16 * 1024;

const contentOf = (info: Dict): TorrentContent => {
  const get = (key: string) => info.items.get(key);
  const name = textOf(get("name.utf-8")) ?? textOf(get("name"));
  if (name === undefined) throw bad("no name");
  const pieceSize = numberOf(get("piece length"));
  if (pieceSize === undefined || pieceSize <= 0 || pieceSize > 2 ** 30) throw bad("no piece size");

  const version = numberOf(get("meta version"));
  if (version !== undefined && version !== 1 && version !== 2) throw bad(`version ${version}`);
  const tree = version === 2 ? dictOf(get("file tree")) : undefined;
  if (version === 2 && tree === undefined) throw bad("no files");
  if (version !== 2 && info.items.has("file tree")) throw bad("a tree of no version");
  if (tree !== undefined && (pieceSize < SMALLEST || !Number.isInteger(Math.log2(pieceSize))))
    throw bad("no piece size");
  const pieces = bytesOf(get("pieces"));
  // In a file of version 2 too: version 1 would be there by half, and the program
  // would have a hash of it.
  if (
    pieces === undefined &&
    (tree === undefined || info.items.has("length") || info.items.has("files"))
  )
    throw bad("no pieces");

  const first = pieces === undefined ? undefined : entries1(info, name);
  if (first !== undefined && (first.length > LIMITS.entries * 2 || pieces!.length % 20 !== 0))
    throw first.length > LIMITS.entries * 2 ? tooBig("too many files") : bad("its pieces");
  if (first !== undefined && Math.ceil(total(first) / pieceSize) * 20 !== pieces!.length)
    throw bad("its pieces don't add up");
  const second =
    tree === undefined
      ? undefined
      : entries2(tree, name, first !== undefined && info.items.has("files"));
  const named = (first ?? second!).filter((e) => !e.fills);
  // In a torrent of both versions each tells of the files, and both must say the same.
  if (
    first !== undefined &&
    second !== undefined &&
    (named.length !== second.length ||
      named.some((e, i) => {
        const o = second[i]!;
        return e.size !== o.size || e.link !== o.link || e.path.join("\0") !== o.path.join("\0");
      }))
  )
    throw bad("its two lists of files differ");
  if (named.length > LIMITS.entries) throw tooBig("too many files");
  // One after another in version 1, fillers too; in version 2 each at a piece's start.
  const placed: Array<TorrentEntry> = [];
  let at = 0;
  for (const { path, size, link, fills } of first ?? second!) {
    if (!fills) placed.push({ path, size, link, at });
    at += first === undefined ? Math.ceil(size / pieceSize) * pieceSize : size;
  }
  const size = total(named);
  if (size === 0) throw bad("nothing in it");

  const hash = (kind: "sha1" | "sha256") => createHash(kind).update(info.raw).digest("hex");
  return {
    name,
    hashes: {
      ...(first === undefined ? {} : { v1: hash("sha1") }),
      ...(second === undefined ? {} : { v2: hash("sha256") }),
    },
    size,
    pieces: {
      size: pieceSize,
      count:
        first === undefined
          ? second!.reduce((n, e) => n + Math.ceil(e.size / pieceSize), 0)
          : pieces!.length / 20,
    },
    entries: placed,
    private: (numberOf(get("private")) ?? 0) !== 0,
  };
};

const reading = <A>(read: () => A): Result.Result<A, BadTorrent> => {
  try {
    return Result.succeed(read());
  } catch (e) {
    if (e instanceof BadTorrent) return Result.fail(e);
    throw e;
  }
};
const whole = (bytes: Uint8Array, more = false) => {
  if (bytes.length > LIMITS.bytes) throw tooBig(`${bytes.length} bytes`);
  const d = dictOf(decode(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), more));
  if (d === undefined) throw bad("no dictionary");
  return d;
};

const LAYERS = "piece layers";
const fileWith = (info: Buffer, layers: Buffer | undefined): Uint8Array =>
  Buffer.concat([
    Buffer.from("d4:info"),
    info,
    ...(layers === undefined ? [] : [Buffer.from(`${LAYERS.length}:${LAYERS}`), layers]),
    Buffer.from("e"),
  ]);

/** What a torrent holds, by its `info` alone, as others send it for a magnet link. */
export const readInfo = (info: Uint8Array): Result.Result<TorrentContent, BadTorrent> =>
  reading(() => contentOf(whole(info)));

/**
 * The torrent file of an `info`, for the program.  One of version 2 lacks its
 * layers of hashes, which the program then asks of others with the pieces.
 */
export const torrentFileOf = (info: Uint8Array): Uint8Array =>
  fileWith(Buffer.from(info.buffer, info.byteOffset, info.byteLength), undefined);

/**
 * A torrent file for other programs, and for other people: `file`, as it was written
 * for the program, with whom to ask and what it says of itself.
 */
export const fullTorrentFile = (
  file: Uint8Array,
  of: Pick<TorrentFile, "trackers" | "webSeeds" | "comment" | "madeBy" | "madeAt">,
): Uint8Array => {
  const d = whole(file);
  const raw = (key: string) => d.items.get(key)?.raw;
  const text = (t: string | undefined) => (t === undefined ? undefined : textIn(t));
  // In the order of their bytes, as the format has it.
  const parts: ReadonlyArray<readonly [string, Uint8Array | undefined]> = [
    ["announce", text(of.trackers.toSorted((a, b) => a.tier - b.tier)[0]?.url)],
    ["announce-list", of.trackers.length > 1 ? tiersIn(of.trackers) : undefined],
    ["comment", text(of.comment)],
    ["created by", text(of.madeBy)],
    [
      "creation date",
      of.madeAt === undefined ? undefined : Buffer.from(`i${Math.floor(of.madeAt / 1000)}e`),
    ],
    ["info", raw("info")],
    [LAYERS, raw(LAYERS)],
    ["url-list", of.webSeeds.length > 0 ? listIn(of.webSeeds.map(textIn)) : undefined],
  ];
  return Buffer.concat([
    Buffer.from("d"),
    ...parts.flatMap(([key, value]) => (value === undefined ? [] : [textIn(key), value])),
    Buffer.from("e"),
  ]);
};

/** The `info` inside any dictionary, such as a program's notes of a torrent. */
export const infoIn = (bytes: Uint8Array): Uint8Array | undefined =>
  Result.getOrUndefined(reading(() => dictOf(whole(bytes, true).items.get("info"))?.raw));

const textIn = (text: string) => {
  const bytes = Buffer.from(text);
  return Buffer.concat([Buffer.from(`${bytes.length}:`), bytes]);
};
const listIn = (items: ReadonlyArray<Uint8Array>) =>
  Buffer.concat([Buffer.from("l"), ...items, Buffer.from("e")]);
const tiersIn = (trackers: ReadonlyArray<Tracker>) =>
  listIn(
    [...new Set(trackers.map((t) => t.tier))]
      .toSorted((a, b) => a - b)
      .map((n) => listIn(trackers.filter((t) => t.tier === n).map((t) => textIn(t.url)))),
  );

/** The hash of each piece, 20 bytes each; none in a torrent of version 2 alone. */
export const pieceHashes = (file: Uint8Array): Uint8Array | undefined =>
  Result.getOrUndefined(
    reading(() => bytesOf(dictOf(whole(file, true).items.get("info"))?.items.get("pieces"))),
  );

// What libtorrent notes of a torrent, which aria2-next keeps as it is.
const notesIn = (bytes: Uint8Array) =>
  Result.getOrUndefined(
    reading(() =>
      dictOf(decode(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), false)),
    ),
  );
/** Which pieces a program's notes claim: a bit each, the first one highest. */
export const notedPieces = (notes: Uint8Array): Uint8Array | undefined => {
  const all = notesIn(notes)?.items;
  // Notes of the version before held a byte each.  One that has none says nothing.
  return numberOf(all?.get("file-version")) === 2
    ? (bytesOf(all?.get("pieces")) ?? new Uint8Array())
    : undefined;
};
/**
 * `notes` with these claims, and with these to ask in place of any it held: who
 * had the torrent, and where a tracker knows the user by, are not kept.
 */
export const notesWith = (
  notes: Uint8Array,
  a: {
    readonly pieces?: Uint8Array;
    readonly trackers: ReadonlyArray<Tracker>;
    readonly webSeeds: ReadonlyArray<string>;
  },
): Uint8Array | undefined => {
  const all = notesIn(notes);
  if (all === undefined) return undefined;
  const parts = new Map<string, Uint8Array>();
  for (const [key, node] of all.items)
    if (!/^(?:trackers|url-list|httpseeds|(?:banned_)?peers6?|i2p_peers)$/.test(key))
      parts.set(key, node.raw);
  if (a.pieces !== undefined)
    parts.set("pieces", Buffer.concat([Buffer.from(`${a.pieces.length}:`), a.pieces]));
  parts.set("trackers", tiersIn(a.trackers));
  parts.set("url-list", listIn(a.webSeeds.map(textIn)));
  const order = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  return Buffer.concat([
    Buffer.from("d"),
    ...[...parts.keys()]
      .toSorted(order)
      .flatMap((key) => [
        Buffer.from(`${key.length}:`),
        Buffer.from(key, "latin1"),
        parts.get(key)!,
      ]),
    Buffer.from("e"),
  ]);
};

/** A torrent file, read through. */
export const readTorrent = (bytes: Uint8Array): Result.Result<TorrentFile, BadTorrent> =>
  reading(() => {
    const all = whole(bytes, true);
    const get = (key: string) => all.items.get(key);
    const info = dictOf(get("info"));
    if (info === undefined) throw bad("no info");
    const content = contentOf(info);
    const layers = dictOf(get(LAYERS));

    const trackers = new Map<string, Tracker>();
    const take = (n: Node | undefined, tier: number) => {
      const url = trackerOf(bytesOf(n)?.toString("utf8") ?? "");
      if (url !== undefined && !trackers.has(url) && trackers.size < LIMITS.trackers)
        trackers.set(url, { url, tier: Math.min(tier, 255) });
    };
    for (const [tier, urls] of (listOf(get("announce-list")) ?? []).entries())
      for (const n of listOf(urls) ?? []) take(n, tier);
    // Beside a list it is there for old apps, so it counts where the list gave none.
    if (trackers.size === 0) take(get("announce"), 0);
    const seeds = get("url-list");
    const webSeeds = new Set<string>();
    for (const n of listOf(seeds) ?? [seeds]) {
      const url = webSeedOf(bytesOf(n)?.toString("utf8") ?? "");
      if (url !== undefined && webSeeds.size < LIMITS.webSeeds) webSeeds.add(url);
    }

    const said = (key: string) => {
      const text = bytesOf(get(`${key}.utf-8`)) ?? bytesOf(get(key));
      // Only to be shown, so a long one is cut and holds nothing up.
      return text === undefined || text.length === 0
        ? undefined
        : utf8.decode(text.subarray(0, LIMITS.text));
    };
    const comment = said("comment");
    const madeBy = said("created by");
    const at = numberOf(get("creation date"));
    return {
      content,
      trackers: [...trackers.values()],
      webSeeds: [...webSeeds],
      ...(comment === undefined ? {} : { comment }),
      ...(madeBy === undefined ? {} : { madeBy }),
      // Before the year 10000, which is as far as a date is written as usual.
      ...(at === undefined || at <= 0 || at > 253_402_300_799 ? {} : { madeAt: at * 1000 }),
      bytes: fileWith(info.raw, content.hashes.v2 === undefined ? undefined : layers?.raw),
    };
  });

// Freeform iTunes items (`ilst` children of type `----`, such as
// REPLAYGAIN_TRACK_GAIN) in an MP4 or M4A, which FFmpeg can't write.
//
// A file can be gigabytes, so nothing here holds it: the caller lists the
// top-level boxes with `topBoxes`, reads the `moov` box (small), asks
// `freeformEdit` for a plan and streams the plan's pieces into a new file.
// Pure; the caller does all the I/O.
//
// Sample data is addressed by absolute offsets in the `stco` and `co64`
// tables of `moov`, so an edit that moves `mdat` must shift them. The plan
// avoids that whenever the file leaves room: `moov` after the sample data, or
// a `free` box right after `moov`.
//
// Layout: ISO/IEC 14496-12 (boxes, `stco`, `co64`, `free`) and the iTunes
// metadata layout (`moov/udta/meta/ilst`, `meta` a full box).

/** A top-level box of the file: its type, where it starts and its size in bytes, header included. */
export interface TopBox {
  readonly type: string;
  readonly offset: number;
  readonly size: number;
}

/** One piece of the new file, in order: the range `[start, end)` of the old file to copy, or new bytes. */
export type Piece =
  | { readonly copy: readonly [start: number, end: number] }
  | { readonly bytes: Uint8Array };

/** What `freeformEdit` answers. `moved` says the sample data's place in the file changed, so the chunk offsets in the new `moov` differ. */
export type FreeformEdit =
  | { readonly _tag: "edit"; readonly pieces: ReadonlyArray<Piece>; readonly moved: boolean }
  | { readonly _tag: "unsupported"; readonly why: "fragmented" | "no_moov" | "malformed" };

/** A freeform item to set: its text, or several, each a `data` box of the one item, as iTunes and Picard store a tag of several values. */
export interface FreeformTag {
  readonly name: string;
  readonly value: string | ReadonlyArray<string>;
}

const MAX_U32 = 0xffffffff;
const encoder = new TextEncoder();
const decoder = new TextDecoder("latin1");

// A box found in a buffer: `start` is its first byte, `head` the header's
// size (8, or 16 with a 64-bit size) and `end` the byte after it.
interface Sub {
  readonly type: string;
  readonly start: number;
  readonly head: number;
  readonly end: number;
}

// The header of the box at `at` in `view`, whose parent ends at `limit` (where a
// size of 0 leads); undefined when fewer bytes than a header remain or a 64-bit
// size is beyond what a number holds. Whether the box fits is for the caller.
const readHeader = (
  view: DataView,
  at: number,
  limit: number,
): { type: string; head: number; size: number } | undefined => {
  if (limit - at < 8) return undefined;
  const size32 = view.getUint32(at);
  const type = String.fromCharCode(
    view.getUint8(at + 4),
    view.getUint8(at + 5),
    view.getUint8(at + 6),
    view.getUint8(at + 7),
  );
  if (size32 === 1) {
    if (limit - at < 16) return undefined;
    const large = view.getBigUint64(at + 8);
    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
    return { type, head: 16, size: Number(large) };
  }
  if (size32 === 0) return { type, head: 8, size: limit - at };
  return { type, head: 8, size: size32 };
};

/**
 * The top-level boxes of a file of `size` bytes, in order, as `read(offset,
 * length)` gives its bytes (the caller wraps file reads; `read` is asked for at
 * most 16 bytes, always inside the file). A box of size 0 runs to the end of
 * the file; a 64-bit size is read as is. Undefined when a size doesn't fit the
 * file or stray bytes follow the last box: not an MP4 Arroxy edits.
 */
export const topBoxes = (
  size: number,
  read: (offset: number, length: number) => Uint8Array,
): ReadonlyArray<TopBox> | undefined => {
  const out: TopBox[] = [];
  let at = 0;
  while (at < size) {
    const box = boxAt(read(at, Math.min(16, size - at)), at, size);
    if (box === undefined) return undefined;
    out.push(box);
    at += box.size;
  }
  return out;
};

/**
 * The top-level box at `at` of a file of `size` bytes, from its first bytes
 * (`header`: up to 16, as many as the file holds there); undefined when it
 * doesn't fit the file. For a caller that reads the file a box at a time.
 */
export const boxAt = (header: Uint8Array, at: number, size: number): TopBox | undefined => {
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const h = readHeader(view, 0, size - at);
  if (h === undefined || h.size < h.head || at + h.size > size) return undefined;
  return { type: h.type, offset: at, size: h.size };
};

/**
 * The freeform items of `moov` (the bytes of a `moov` box), by name and
 * text, in file order, an item of several values once for each: what
 * `freeformEdit` set reads back. None where
 * `moov/udta/meta/ilst` doesn't exist or doesn't fit.
 */
export const freeformTags = (
  moov: Uint8Array,
): ReadonlyArray<{ readonly name: string; readonly value: string }> => {
  const child = (parent: Sub | undefined, type: string, skip = 0) =>
    parent === undefined
      ? undefined
      : kids(moov, parent.start + parent.head + skip, parent.end)?.find((c) => c.type === type);
  const root = kids(moov, 0, moov.length)?.find((c) => c.type === "moov");
  const ilst = child(child(child(root, "udta"), "meta"), "ilst", 4);
  if (ilst === undefined) return [];
  const utf8 = new TextDecoder();
  return (kids(moov, ilst.start + ilst.head, ilst.end) ?? []).flatMap((item) => {
    if (item.type !== "----") return [];
    const name = itemName(moov, item);
    if (typeof name !== "string") return [];
    return (kids(moov, item.start + item.head, item.end) ?? []).flatMap((data) =>
      data.type !== "data" || data.end - data.start < data.head + 8
        ? []
        : [{ name, value: utf8.decode(moov.subarray(data.start + data.head + 8, data.end)) }],
    );
  });
};

// The kinds of track a player reads as subtitles (`hdlr`).
const subtitleTracks: ReadonlySet<string> = new Set(["sbtl", "subt", "subp"]);
/**
 * The bytes to write over the same places of `moov` (the bytes of a `moov`
 * box), its size unchanged, so that a player shows none of its subtitle
 * tracks by itself: FFmpeg marks the first of them enabled (`tkhd`) whatever
 * it is told, since QuickTime once listed none otherwise. macOS 27 lists them
 * all without that mark. Undefined where a box doesn't fit.
 */
export const hidingEdits = (
  moov: Uint8Array,
): ReadonlyArray<{ readonly at: number; readonly byte: number }> | undefined => {
  const root = kids(moov, 0, moov.length)?.find((c) => c.type === "moov");
  const tracks = root && kids(moov, root.start + root.head, root.end);
  if (tracks === undefined) return undefined;
  const out: Array<{ at: number; byte: number }> = [];
  for (const trak of tracks) {
    if (trak.type !== "trak") continue;
    const inner = kids(moov, trak.start + trak.head, trak.end);
    const head = inner?.find((c) => c.type === "tkhd");
    const mdia = inner?.find((c) => c.type === "mdia");
    const hdlr =
      mdia && kids(moov, mdia.start + mdia.head, mdia.end)?.find((c) => c.type === "hdlr");
    if (head === undefined || hdlr === undefined) return undefined;
    // Both full boxes: a version, three bytes of flags, then the fields.
    const kind = hdlr.start + hdlr.head + 8;
    const at = head.start + head.head + 3;
    if (kind + 4 > hdlr.end || at >= head.end) return undefined;
    if (!subtitleTracks.has(decoder.decode(moov.subarray(kind, kind + 4)))) continue;
    if ((moov[at]! & 1) === 1) out.push({ at, byte: moov[at]! & ~1 });
  }
  return out;
};

// The boxes between `start` and `end` of `buf`; undefined when one doesn't fit.
const kids = (buf: Uint8Array, start: number, end: number): Sub[] | undefined => {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: Sub[] = [];
  let at = start;
  while (at < end) {
    const h = readHeader(view, at, end);
    if (h === undefined || h.size < h.head || at + h.size > end) return undefined;
    out.push({ type: h.type, start: at, head: h.head, end: at + h.size });
    at += h.size;
  }
  return out;
};

const u32 = (n: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n);
  return out;
};

const concat = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

// A header for `type` and `payload` bytes: 8 bytes, or 16 when the size needs 64 bits.
const header = (type: string, payload: number): Uint8Array => {
  const head = payload + 8 > MAX_U32 ? 16 : 8;
  const out = new Uint8Array(head);
  const view = new DataView(out.buffer);
  view.setUint32(0, head === 16 ? 1 : payload + head);
  out.set(encoder.encode(type), 4);
  if (head === 16) view.setBigUint64(8, BigInt(payload + head));
  return out;
};

// The header of a `free`-like box of `size` bytes in all, header included.
const freeHead = (type: string, size: number): Uint8Array => {
  const out = new Uint8Array(size > MAX_U32 ? 16 : 8);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length === 16 ? 1 : size);
  out.set(encoder.encode(type), 4);
  if (out.length === 16) view.setBigUint64(8, BigInt(size));
  return out;
};

const box = (type: string, ...parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const payload = concat(parts);
  return concat([header(type, payload.length), payload]);
};

// `parent` rebuilt with its children (after `skip` bytes of its own fields,
// kept as they are) replaced by what `edit` makes of them; undefined when a
// size doesn't fit or `edit` gives none.
const rewrite = (
  buf: Uint8Array,
  parent: Sub,
  skip: number,
  edit: (children: ReadonlyArray<Sub>) => ReadonlyArray<Uint8Array> | undefined,
): Uint8Array | undefined => {
  const from = parent.start + parent.head;
  if (from + skip > parent.end) return undefined;
  const children = kids(buf, from + skip, parent.end);
  if (children === undefined) return undefined;
  const parts = edit(children);
  if (parts === undefined) return undefined;
  return box(parent.type, buf.subarray(from, from + skip), ...parts);
};

const raw = (buf: Uint8Array, b: Sub): Uint8Array => buf.subarray(b.start, b.end);

// `children` as bytes, the first of `type` made by `make` (given it, or
// nothing when there is none) and, when there is none, `make`'s box added last.
const swap = (
  buf: Uint8Array,
  children: ReadonlyArray<Sub>,
  type: string,
  make: (existing: Sub | undefined) => Uint8Array | undefined,
): ReadonlyArray<Uint8Array> | undefined => {
  const at = children.findIndex((c) => c.type === type);
  const made = make(at < 0 ? undefined : children[at]);
  if (made === undefined) return undefined;
  const out = children.map((c) => raw(buf, c));
  if (at < 0) out.push(made);
  else out[at] = made;
  return out;
};

const hdlr = (): Uint8Array =>
  box(
    "hdlr",
    u32(0),
    u32(0),
    encoder.encode("mdir"),
    encoder.encode("appl"),
    u32(0),
    u32(0),
    new Uint8Array(1),
  );

const freeformItem = ({ name, value }: FreeformTag): Uint8Array =>
  box(
    "----",
    box("mean", u32(0), encoder.encode("com.apple.iTunes")),
    box("name", u32(0), encoder.encode(name)),
    ...[value].flat().map((v) => box("data", u32(1), u32(0), encoder.encode(v))),
  );

// The name of a `----` item, or undefined when it has none; `null` when its boxes don't fit.
const itemName = (buf: Uint8Array, item: Sub): string | undefined | null => {
  const inner = kids(buf, item.start + item.head, item.end);
  if (inner === null || inner === undefined) return null;
  const name = inner.find((c) => c.type === "name");
  if (name === undefined || name.end - name.start < name.head + 4) return undefined;
  return decoder.decode(buf.subarray(name.start + name.head + 4, name.end));
};

// `moov` with the freeform items `tags` set (names distinct, ignoring case).
const withTags = (
  buf: Uint8Array,
  root: Sub,
  tags: ReadonlyArray<FreeformTag>,
): Uint8Array | undefined => {
  const names = new Set(tags.map((t) => t.name.toLowerCase()));
  const added = tags.map(freeformItem);
  const items = (existing: Sub | undefined): Uint8Array | undefined => {
    if (existing === undefined) return box("ilst", ...added);
    return rewrite(buf, existing, 0, (children) => {
      const out: Uint8Array[] = [];
      for (const c of children) {
        if (c.type === "----") {
          const name = itemName(buf, c);
          if (name === null) return undefined;
          if (name !== undefined && names.has(name.toLowerCase())) continue;
        }
        out.push(raw(buf, c));
      }
      return [...out, ...added];
    });
  };
  const metaOf = (existing: Sub | undefined): Uint8Array | undefined =>
    existing === undefined
      ? box("meta", u32(0), hdlr(), items(undefined)!)
      : rewrite(buf, existing, 4, (children) => swap(buf, children, "ilst", items));
  const udtaOf = (existing: Sub | undefined): Uint8Array | undefined =>
    existing === undefined
      ? box("udta", metaOf(undefined)!)
      : rewrite(buf, existing, 0, (children) => swap(buf, children, "meta", metaOf));
  return rewrite(buf, root, 0, (children) => swap(buf, children, "udta", udtaOf));
};

// `moov` with `delta` added to every chunk offset. A `stco` whose entries
// would pass 2^32 - 1, or whose start (in `buf`) is in `wide`, becomes a
// `co64`; the starts that turn wide are added to `wide`. Undefined when a table
// doesn't fit its box or an offset would go below 0.
const shifted = (
  buf: Uint8Array,
  root: Sub,
  delta: number,
  wide: Set<number>,
): Uint8Array | undefined => {
  const table = (t: Sub): Uint8Array | undefined => {
    const base = t.start + t.head;
    if (t.end - base < 8) return undefined;
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const count = view.getUint32(base + 4);
    const entry = t.type === "stco" ? 4 : 8;
    if (8 + count * entry > t.end - base) return undefined;
    const old: bigint[] = [];
    for (let i = 0; i < count; i++) {
      const at = base + 8 + i * entry;
      old.push(entry === 4 ? BigInt(view.getUint32(at)) : view.getBigUint64(at));
    }
    const moved = old.map((v) => v + BigInt(delta));
    if (moved.some((v) => v < 0n)) return undefined;
    if (entry === 4 && (wide.has(t.start) || moved.some((v) => v > BigInt(MAX_U32)))) {
      wide.add(t.start);
      const out = new Uint8Array(8 + count * 8);
      const w = new DataView(out.buffer);
      w.setUint32(4, count);
      moved.forEach((v, i) => w.setBigUint64(8 + i * 8, v));
      return box("co64", out);
    }
    const out = new Uint8Array(8 + count * entry);
    const w = new DataView(out.buffer);
    w.setUint32(4, count);
    moved.forEach((v, i) =>
      entry === 4 ? w.setUint32(8 + i * 4, Number(v)) : w.setBigUint64(8 + i * 8, v),
    );
    return box(t.type, out);
  };
  const tables = (stbl: Sub): Uint8Array | undefined =>
    rewrite(buf, stbl, 0, (children) => {
      const out: Uint8Array[] = [];
      for (const c of children) {
        if (c.type !== "stco" && c.type !== "co64") out.push(raw(buf, c));
        else {
          const t = table(c);
          if (t === undefined) return undefined;
          out.push(t);
        }
      }
      return out;
    });
  const down = (parent: Sub, path: ReadonlyArray<string>): Uint8Array | undefined =>
    rewrite(buf, parent, 0, (children) => {
      const out: Uint8Array[] = [];
      for (const c of children) {
        if (c.type !== path[0]) out.push(raw(buf, c));
        else {
          const r = path.length === 1 ? tables(c) : down(c, path.slice(1));
          if (r === undefined) return undefined;
          out.push(r);
        }
      }
      return out;
    });
  return down(root, ["trak", "mdia", "minf", "stbl"]);
};

const copy = (start: number, end: number): Piece[] => (start < end ? [{ copy: [start, end] }] : []);

/**
 * How to make the file with each freeform iTunes item in `tags` set: an item
 * of the same name (ignoring case), under any mean, is replaced; every other
 * item is kept as it was. A name given twice keeps the last value. `top` is
 * `topBoxes` of the file and `moov` the bytes of the `moov` box it lists.
 *
 * `pieces` are the new file in order. Bytes outside `moov`, the `free` box
 * the growth is taken from or given to, and the chunk offsets of a plan with
 * `moved` are never changed. A plan that moves nothing (`moved` false) keeps
 * every chunk offset valid: `moov` lies after the sample data, or a `free`
 * box right after it absorbs the change. Otherwise every box after `moov`
 * moves, and the offsets in the new `moov` are shifted to follow (a `stco`
 * that outgrows 32 bits becomes a `co64`); the caller's stream is as long as
 * the old file plus the change in `moov`'s size.
 *
 * Unsupported: a fragmented file (its samples are addressed per fragment), no
 * `moov`, or a box inside `moov` whose size doesn't fit its parent.
 */
export const freeformEdit = (
  top: ReadonlyArray<TopBox>,
  moov: Uint8Array,
  tags: ReadonlyArray<FreeformTag>,
): FreeformEdit => {
  const no = (why: "fragmented" | "no_moov" | "malformed"): FreeformEdit => ({
    _tag: "unsupported",
    why,
  });
  if (top.some((b) => b.type === "moof")) return no("fragmented");
  const at = top.findIndex((b) => b.type === "moov");
  if (at < 0) return no("no_moov");
  const old = top[at]!;

  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const h = readHeader(view, 0, moov.length);
  if (h === undefined || h.size !== moov.length || h.head > h.size) return no("malformed");
  const root: Sub = { type: "moov", start: 0, head: h.head, end: moov.length };
  const children = kids(moov, h.head, moov.length);
  if (children === undefined) return no("malformed");
  if (children.some((c) => c.type === "mvex")) return no("fragmented");

  const lastWins = [...new Map(tags.map((t) => [t.name.toLowerCase(), t])).values()];
  const grown = withTags(moov, root, lastWins);
  if (grown === undefined) return no("malformed");

  const growth = grown.length - old.size;
  const fileSize = top[top.length - 1]!.offset + top[top.length - 1]!.size;
  const sampleDataAfter = top.some((b) => b.type === "mdat" && b.offset > old.offset);
  const next = top[at + 1];
  const done = (pieces: Piece[], moved: boolean): FreeformEdit => ({
    _tag: "edit",
    pieces,
    moved,
  });

  if (growth === 0 || !sampleDataAfter) {
    return done(
      [...copy(0, old.offset), { bytes: grown }, ...copy(old.offset + old.size, fileSize)],
      false,
    );
  }

  if (next !== undefined && (next.type === "free" || next.type === "skip")) {
    const after = next.offset + next.size;
    const size = next.size - growth;
    const head = freeHead(next.type, size);
    if (growth > 0 && size === 0) {
      return done([...copy(0, old.offset), { bytes: grown }, ...copy(after, fileSize)], false);
    }
    if (growth > 0 && size >= head.length) {
      // What is left of the `free` box is its tail: the bytes in it are padding.
      return done(
        [
          ...copy(0, old.offset),
          { bytes: grown },
          { bytes: head },
          ...copy(after - (size - head.length), fileSize),
        ],
        false,
      );
    }
    // A `free` box that grows keeps its old bytes after the zeros that make up the difference.
    const zeros = size - head.length - (next.size - 8);
    if (growth < 0 && zeros >= 0) {
      return done(
        [
          ...copy(0, old.offset),
          { bytes: grown },
          { bytes: concat([head, new Uint8Array(zeros)]) },
          ...copy(next.offset + 8, fileSize),
        ],
        false,
      );
    }
  } else if (growth <= -8) {
    return done(
      [
        ...copy(0, old.offset),
        { bytes: grown },
        { bytes: concat([freeHead("free", -growth), new Uint8Array(-growth - 8)]) },
        ...copy(old.offset + old.size, fileSize),
      ],
      false,
    );
  }

  // No room: every box after `moov` moves by the change in its size.
  const grownRoot: Sub = {
    type: "moov",
    start: 0,
    head: grown.length >= 8 ? headSize(grown) : 8,
    end: grown.length,
  };
  const wide = new Set<number>();
  let delta = growth;
  for (;;) {
    const next2 = shifted(grown, grownRoot, delta, wide);
    if (next2 === undefined) return no("malformed");
    const again = next2.length - old.size;
    if (again === delta) {
      return done(
        [...copy(0, old.offset), { bytes: next2 }, ...copy(old.offset + old.size, fileSize)],
        true,
      );
    }
    delta = again;
  }
};

const headSize = (buf: Uint8Array): number =>
  new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0) === 1 ? 16 : 8;

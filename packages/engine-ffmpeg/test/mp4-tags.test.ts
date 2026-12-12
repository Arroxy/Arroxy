import { expect, it } from "@effect/vitest";
import { freeformEdit, type Piece, topBoxes, type TopBox } from "../src/mp4-tags.ts";

// The MP4 files here are hand-written, modelled on the box layout of the ISO
// base media file format (ISO/IEC 14496-12: ftyp, moov, trak, stbl, stco,
// co64, mdat, free) and on how iTunes lays out its metadata (moov/udta/meta/
// ilst, with freeform `----` items of a mean, a name and a data box). They
// are not output of a real tool. The sample data is two 16-byte chunks in
// `mdat`, each filled with a different byte, so a chunk offset that moves is
// seen by reading what it points at.

const text = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const u32 = (n: number): Uint8Array =>
  Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const u64 = (n: number): Uint8Array => concat([u32(Math.floor(n / 2 ** 32)), u32(n % 2 ** 32)]);
const concat = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const box = (type: string, ...parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const body = concat(parts);
  return concat([u32(body.length + 8), text(type), body]);
};

const textItem = (type: string, value: string): Uint8Array =>
  box(type, box("data", u32(1), u32(0), new TextEncoder().encode(value)));
const freeform = (name: string, value: string): Uint8Array =>
  box(
    "----",
    box("mean", u32(0), text("com.apple.iTunes")),
    box("name", u32(0), text(name)),
    box("data", u32(1), u32(0), new TextEncoder().encode(value)),
  );
const hdlr = box(
  "hdlr",
  u32(0),
  u32(0),
  text("mdir"),
  text("appl"),
  u32(0),
  u32(0),
  Uint8Array.of(0),
);

const CHUNK_A = new Uint8Array(16).fill(0xa1);
const CHUNK_B = new Uint8Array(16).fill(0xb2);
const SAMPLES = concat([CHUNK_A, CHUNK_B]);

interface Spec {
  readonly moovFirst: boolean;
  readonly wide?: boolean; // co64 rather than stco
  readonly free?: number | undefined; // size of a `free` box right after `moov`
  readonly items?: ReadonlyArray<Uint8Array>; // the ilst; none means no udta at all
}

// The file and where its pieces are: `moov` holds chunk offsets that point
// at the two chunks in `mdat` as the file lies.
const build = (spec: Spec): Uint8Array => {
  const ftyp = box("ftyp", text("M4A "), u32(0), text("M4A "));
  const moovWith = (offsets: readonly [number, number]): Uint8Array => {
    const table = spec.wide
      ? box("co64", u32(0), u32(2), u64(offsets[0]), u64(offsets[1]))
      : box("stco", u32(0), u32(2), u32(offsets[0]), u32(offsets[1]));
    const trak = box(
      "trak",
      box("mdia", box("minf", box("stbl", box("stsd", u32(0), u32(0)), table))),
    );
    const udta =
      spec.items === undefined
        ? []
        : [box("udta", box("meta", u32(0), hdlr, box("ilst", ...spec.items)))];
    return box("moov", box("mvhd", new Uint8Array(20)), trak, ...udta);
  };
  const mdat = box("mdat", SAMPLES);
  const free = spec.free === undefined ? [] : [box("free", new Uint8Array(spec.free - 8))];
  if (!spec.moovFirst) {
    const at = ftyp.length + 8;
    return concat([ftyp, mdat, moovWith([at, at + 16])]);
  }
  const moovSize = moovWith([0, 0]).length;
  const at = ftyp.length + moovSize + (spec.free ?? 0) + 8;
  return concat([ftyp, moovWith([at, at + 16]), ...free, mdat]);
};

// A small reader for what the edit made.
interface Found {
  readonly type: string;
  readonly start: number;
  readonly end: number;
}
const u32At = (b: Uint8Array, at: number): number =>
  new DataView(b.buffer, b.byteOffset).getUint32(at);
const kidsOf = (b: Uint8Array, start: number, end: number): Found[] => {
  const out: Found[] = [];
  for (let at = start; at < end;) {
    const size = u32At(b, at);
    out.push({
      type: String.fromCharCode(...b.subarray(at + 4, at + 8)),
      start: at,
      end: at + size,
    });
    at += size;
  }
  return out;
};
const walk = (b: Uint8Array, path: ReadonlyArray<string>): Found | undefined => {
  let level: Found = { type: "", start: 0, end: b.length };
  let from = 0;
  for (const type of path) {
    const next = kidsOf(b, from, level.end).find((k) => k.type === type);
    if (next === undefined) return undefined;
    level = next;
    from = next.start + 8 + (type === "meta" ? 4 : 0);
  }
  return level;
};
const tops = (b: Uint8Array): Found[] => kidsOf(b, 0, b.length);
const itemsOf = (b: Uint8Array): string[] => {
  const ilst = walk(b, ["moov", "udta", "meta", "ilst"]);
  if (ilst === undefined) return [];
  return kidsOf(b, ilst.start + 8, ilst.end).map((k) => {
    const inner = kidsOf(b, k.start + 8, k.end);
    const data = inner.find((i) => i.type === "data")!;
    const value = new TextDecoder().decode(b.subarray(data.start + 16, data.end));
    const name = inner.find((i) => i.type === "name");
    return k.type === "----"
      ? `${new TextDecoder().decode(b.subarray(name!.start + 12, name!.end))}=${value}`
      : `${k.type}=${value}`;
  });
};
const chunkOffsets = (b: Uint8Array): { wide: boolean; offsets: number[] } => {
  const stbl = ["moov", "trak", "mdia", "minf", "stbl"];
  const wide = walk(b, [...stbl, "co64"]);
  const t = wide ?? walk(b, [...stbl, "stco"])!;
  const count = u32At(b, t.start + 12);
  const view = new DataView(b.buffer, b.byteOffset);
  return {
    wide: wide !== undefined,
    offsets: Array.from({ length: count }, (_, i) =>
      wide ? Number(view.getBigUint64(t.start + 16 + i * 8)) : view.getUint32(t.start + 16 + i * 4),
    ),
  };
};
// The sample bytes the chunk offsets of `b` lead to.
const chunksRead = (b: Uint8Array): Uint8Array =>
  concat(chunkOffsets(b).offsets.map((o) => b.subarray(o, o + 16)));
const mdatOf = (b: Uint8Array): Found => tops(b).find((t) => t.type === "mdat")!;

const topOf = (b: Uint8Array): ReadonlyArray<TopBox> =>
  topBoxes(b.length, (o, l) => b.subarray(o, o + l))!;
const moovOf = (b: Uint8Array): Uint8Array => {
  const m = topOf(b).find((t) => t.type === "moov")!;
  return b.subarray(m.offset, m.offset + m.size);
};
const plan = (b: Uint8Array, tags: ReadonlyArray<{ name: string; value: string }>) =>
  freeformEdit(topOf(b), moovOf(b), tags);
const apply = (old: Uint8Array, pieces: ReadonlyArray<Piece>): Uint8Array =>
  concat(pieces.map((p) => ("copy" in p ? old.subarray(p.copy[0], p.copy[1]) : p.bytes)));
// The new file for `tags`, with whether the plan moved the sample data.
const edited = (b: Uint8Array, tags: ReadonlyArray<{ name: string; value: string }>) => {
  const r = plan(b, tags);
  if (r._tag !== "edit") throw new Error(`unsupported: ${r.why}`);
  return { file: apply(b, r.pieces), moved: r.moved };
};

const GAIN = [{ name: "REPLAYGAIN_TRACK_GAIN", value: "-3.20 dB" }];
const BOTH = [...GAIN, { name: "REPLAYGAIN_TRACK_PEAK", value: "0.977112" }];
const KEPT = [textItem("©nam", "Song"), freeform("iTunNORM", " 00000000")];

it("adds the tags to a file whose moov is last, leaving mdat and the chunk offsets as they were", () => {
  const old = build({ moovFirst: false, items: KEPT });
  const { file, moved } = edited(old, BOTH);
  expect(moved).toBe(false);
  expect(itemsOf(file)).toEqual([
    "©nam=Song",
    "iTunNORM= 00000000",
    "REPLAYGAIN_TRACK_GAIN=-3.20 dB",
    "REPLAYGAIN_TRACK_PEAK=0.977112",
  ]);
  expect(file.subarray(0, mdatOf(old).end)).toEqual(old.subarray(0, mdatOf(old).end));
  expect(chunkOffsets(file)).toEqual(chunkOffsets(old));
  expect(chunksRead(file)).toEqual(SAMPLES);
});

it.each([
  { spare: 400, name: "a free box with room to spare" },
  { spare: 0, name: "a free box of exactly the growth" },
])(
  "takes the growth from $name, so mdat stays where it was and no chunk offset changes",
  ({ spare }) => {
    const probe = build({ moovFirst: false, items: KEPT });
    const growth = edited(probe, BOTH).file.length - probe.length;
    const free = spare === 0 ? growth : spare;
    const old = build({ moovFirst: true, free, items: KEPT });
    const { file, moved } = edited(old, BOTH);
    expect(moved).toBe(false);
    expect(file.length).toBe(old.length);
    expect(mdatOf(file).start).toBe(mdatOf(old).start);
    expect(file.subarray(mdatOf(file).start)).toEqual(old.subarray(mdatOf(old).start));
    expect(chunkOffsets(file)).toEqual(chunkOffsets(old));
    expect(itemsOf(file)).toContain("REPLAYGAIN_TRACK_PEAK=0.977112");
    const freeBoxes = tops(file).filter((t) => t.type === "free");
    expect(freeBoxes.map((f) => f.end - f.start)).toEqual(spare === 0 ? [] : [free - growth]);
  },
);

it.each([{ wide: false }, { wide: true }])(
  "moves mdat when no room is left (co64: $wide) and every chunk offset still reaches its samples",
  ({ wide }) => {
    for (const free of [undefined, 16]) {
      const old = build({ moovFirst: true, wide, free, items: KEPT });
      const { file, moved } = edited(old, BOTH);
      expect(moved).toBe(true);
      expect(mdatOf(file).start).toBeGreaterThan(mdatOf(old).start);
      expect(chunksRead(old)).toEqual(SAMPLES);
      expect(chunksRead(file)).toEqual(SAMPLES);
      expect(chunkOffsets(file).wide).toBe(wide);
      expect(file.subarray(mdatOf(file).start, mdatOf(file).end)).toEqual(
        old.subarray(mdatOf(old).start, mdatOf(old).end),
      );
    }
  },
);

it("turns a stco whose offset would pass 2^32 - 1 into a co64 with every offset moved by the new moov's growth", () => {
  const limit = 0xfffffff0;
  const old = box(
    "moov",
    box("mvhd", new Uint8Array(20)),
    box(
      "trak",
      box("mdia", box("minf", box("stbl", box("stco", u32(0), u32(2), u32(100), u32(limit))))),
    ),
  );
  const top: TopBox[] = [
    { type: "ftyp", offset: 0, size: 24 },
    { type: "moov", offset: 24, size: old.length },
    { type: "mdat", offset: 24 + old.length, size: 5_000_000_000 },
  ];
  const r = freeformEdit(top, old, GAIN);
  if (r._tag !== "edit") throw new Error("unsupported");
  expect(r.moved).toBe(true);
  const fresh = (r.pieces[1] as { bytes: Uint8Array }).bytes;
  const delta = fresh.length - old.length;
  const table = chunkOffsets(fresh);
  expect(table.wide).toBe(true);
  expect(walk(fresh, ["moov", "trak", "mdia", "minf", "stbl", "stco"])).toBeUndefined();
  expect(table.offsets).toEqual([100 + delta, limit + delta]);
  expect(delta).toBeGreaterThan(8);
});

it("creates udta, meta (with an mdir handler) and ilst in a file that has none", () => {
  const old = build({ moovFirst: false });
  const { file } = edited(old, GAIN);
  expect(itemsOf(file)).toEqual(["REPLAYGAIN_TRACK_GAIN=-3.20 dB"]);
  const h = walk(file, ["moov", "udta", "meta", "hdlr"])!;
  expect(new TextDecoder().decode(file.subarray(h.start + 16, h.start + 20))).toBe("mdir");
  expect(new TextDecoder().decode(file.subarray(h.start + 20, h.start + 24))).toBe("appl");
  expect(chunksRead(file)).toEqual(SAMPLES);
});

it("replaces a tag that was set under another case, leaving exactly one item of that name", () => {
  const old = build({
    moovFirst: false,
    items: [freeform("replaygain_track_gain", "-9.00 dB"), textItem("©nam", "Song")],
  });
  const { file } = edited(old, GAIN);
  expect(itemsOf(file)).toEqual(["©nam=Song", "REPLAYGAIN_TRACK_GAIN=-3.20 dB"]);
});

it("fills what a shorter value frees with a new free box, and moves nothing", () => {
  const old = build({
    moovFirst: true,
    items: [freeform("REPLAYGAIN_TRACK_GAIN", "-3.200000000000 dB")],
  });
  const { file, moved } = edited(old, [{ name: "REPLAYGAIN_TRACK_GAIN", value: "-3 dB" }]);
  expect(moved).toBe(false);
  expect(file.length).toBe(old.length);
  expect(tops(file).map((t) => t.type)).toEqual(["ftyp", "moov", "free", "mdat"]);
  expect(chunksRead(file)).toEqual(SAMPLES);
});

it("moves mdat back when a shorter value frees fewer than 8 bytes and no free box can take them", () => {
  const old = build({ moovFirst: true, items: [freeform("REPLAYGAIN_TRACK_GAIN", "-3.20 dB")] });
  const { file, moved } = edited(old, [{ name: "REPLAYGAIN_TRACK_GAIN", value: "-3.2 dB" }]);
  expect(moved).toBe(true);
  expect(file.length).toBe(old.length - 1);
  expect(chunksRead(file)).toEqual(SAMPLES);
});

it("gives the freed bytes to a free box already after moov", () => {
  const old = build({
    moovFirst: true,
    free: 16,
    items: [freeform("REPLAYGAIN_TRACK_GAIN", "-3.20 dB")],
  });
  const { file, moved } = edited(old, [{ name: "REPLAYGAIN_TRACK_GAIN", value: "-3.2 dB" }]);
  expect(moved).toBe(false);
  expect(file.length).toBe(old.length);
  expect(
    tops(file).find((t) => t.type === "free")!.end -
      tops(file).find((t) => t.type === "free")!.start,
  ).toBe(17);
  expect(chunksRead(file)).toEqual(SAMPLES);
});

it.each([
  {
    name: "a moof box",
    make: () => {
      const f = build({ moovFirst: false });
      return { top: [...topOf(f), { type: "moof", offset: f.length, size: 8 }], moov: moovOf(f) };
    },
    why: "fragmented",
  },
  {
    name: "an mvex box inside moov",
    make: () => {
      const f = build({ moovFirst: false });
      const m = moovOf(f);
      const moov = box("moov", m.subarray(8), box("mvex", box("trex", new Uint8Array(20))));
      return { top: [{ type: "moov", offset: 0, size: moov.length }], moov };
    },
    why: "fragmented",
  },
  {
    name: "no moov box",
    make: () => {
      const f = build({ moovFirst: false });
      return { top: topOf(f).filter((t) => t.type !== "moov"), moov: new Uint8Array(0) };
    },
    why: "no_moov",
  },
  {
    name: "a child box larger than its moov",
    make: () => {
      const f = build({ moovFirst: false });
      const m = moovOf(f).slice();
      new DataView(m.buffer).setUint32(8, 0x10000);
      return { top: [{ type: "moov", offset: 0, size: m.length }], moov: m };
    },
    why: "malformed",
  },
])("says it can't edit a file with $name", ({ make, why }) => {
  const { top, moov } = make();
  expect(freeformEdit(top, moov, GAIN)).toEqual({ _tag: "unsupported", why });
});

it("lists boxes with 64-bit sizes and a last box of size 0 that runs to the end of the file", () => {
  const wide = concat([u32(1), text("wide"), u64(16 + 5), new Uint8Array(5)]);
  const last = concat([u32(0), text("last"), new Uint8Array(7)]);
  const file = concat([box("ftyp", u32(0)), wide, last]);
  expect(topBoxes(file.length, (o, l) => file.subarray(o, o + l))).toEqual([
    { type: "ftyp", offset: 0, size: 12 },
    { type: "wide", offset: 12, size: 21 },
    { type: "last", offset: 33, size: 15 },
  ]);
});

it("lists nothing for a file whose box size runs past its end", () => {
  const file = concat([box("ftyp", u32(0)), u32(100), text("mdat")]);
  expect(topBoxes(file.length, (o, l) => file.subarray(o, o + l))).toBeUndefined();
});

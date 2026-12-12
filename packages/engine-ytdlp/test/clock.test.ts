import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  elapsed,
  firstDecodeTime,
  firstTimestamp,
  locate,
  since,
  timescalesOf,
  type Located,
} from "../src/clock.ts";

// Hand-written MPEG-TS packets of the shape an encoder makes (H.26x picture
// on PID 0x100, AAC sound on 0x101, a PAT and an ID3 stream between them),
// 188 bytes each, a PES starting in the packet that carries `pts`.
const ticks = (seconds: number) => Math.round(seconds * 90_000);
const pes = (pid: number, streamId: number, pts: number | undefined): Uint8Array => {
  const packet = new Uint8Array(188).fill(0xff);
  packet.set([0x47, 0x40 | (pid >> 8), pid & 0xff, 0x30]);
  // An adaptation field of stuffing, then the PES header.
  const header = [0, 0, 1, streamId, 0, 0, 0x80, pts === undefined ? 0 : 0x80, 5];
  const at = 188 - header.length - 5;
  packet[4] = at - 5;
  packet[5] = 0;
  const t = pts === undefined ? 0 : ticks(pts);
  const stamp = [
    0x21 | ((Math.floor(t / 2 ** 30) & 7) << 1),
    Math.floor(t / 2 ** 22) & 0xff,
    1 | ((Math.floor(t / 2 ** 15) & 0x7f) << 1),
    Math.floor(t / 2 ** 7) & 0xff,
    1 | ((t & 0x7f) << 1),
  ];
  packet.set([...header, ...stamp], at);
  return packet;
};
const filler = (): Uint8Array => {
  const packet = new Uint8Array(188).fill(0xff);
  packet.set([0x47, 0x00, 0x00, 0x10]);
  return packet;
};
const concat = (...parts: Array<Uint8Array>): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

describe("firstTimestamp", () => {
  it("is the earliest of the streams' first timestamps, in seconds", () => {
    const bytes = concat(
      filler(),
      pes(0x100, 0xe0, 10.08),
      pes(0x101, 0xc0, 10.0),
      pes(0x100, 0xe0, 10.12),
    );
    expect(firstTimestamp(bytes)).toBeCloseTo(10.0, 4);
  });

  it("is the earliest PES, which a picture's decode order doesn't make the first", () => {
    const bytes = concat(pes(0x100, 0xe0, 10.12), pes(0x100, 0xe0, 10.04), pes(0x100, 0xe0, 10.2));
    expect(firstTimestamp(bytes)).toBeCloseTo(10.04, 4);
  });

  it("reads a timestamp past 2^32 ticks, and finds packets that don't start at byte 0", () => {
    const bytes = concat(new Uint8Array(41), pes(0x100, 0xe0, 60_000.5), filler(), filler());
    expect(firstTimestamp(bytes)).toBeCloseTo(60_000.5, 4);
  });

  it("takes only a picture's or a sound's PES: not private data, not one with no timestamp", () => {
    expect(
      firstTimestamp(
        concat(
          filler(),
          pes(0x102, 0xbd, 1.0),
          pes(0x100, 0xe0, undefined),
          pes(0x101, 0xc0, 7.5),
          filler(),
        ),
      ),
    ).toBeCloseTo(7.5, 4);
    expect(firstTimestamp(concat(filler(), pes(0x102, 0xbd, 1.0), filler()))).toBeUndefined();
  });

  it("is nothing for bytes that are not TS: fMP4, or a segment that is encrypted", () => {
    const mp4 = new Uint8Array(1000);
    mp4.set([0, 0, 0, 24, 0x73, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x36]);
    expect(firstTimestamp(mp4)).toBeUndefined();
    const noise = Uint8Array.from({ length: 4096 }, (_, i) => (i * 2654435761) >>> 24);
    expect(firstTimestamp(noise)).toBeUndefined();
    expect(firstTimestamp(new Uint8Array(0))).toBeUndefined();
  });
});

// Hand-written boxes to the ISO base media file format's layout (ISO/IEC
// 14496-12): a box is its size, its type and its payload.
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const box = (type: string, ...payload: Array<ReadonlyArray<number>>): Array<number> => {
  const body = payload.flat();
  return [...u32(8 + body.length), ...[...type].map((c) => c.charCodeAt(0)), ...body];
};
const track = (id: number, scale: number, version = 0) =>
  box(
    "trak",
    box(
      "tkhd",
      [version, 0, 0, 3],
      Array.from({ length: version === 1 ? 16 : 8 }, () => 0),
      u32(id),
      Array.from({ length: 60 }, () => 0),
    ),
    box(
      "mdia",
      box(
        "mdhd",
        [version, 0, 0, 0],
        Array.from({ length: version === 1 ? 16 : 8 }, () => 0),
        u32(scale),
        [0, 0, 0, 0],
      ),
    ),
  );
const fragment = (id: number, ticks: number, version = 0) =>
  box(
    "moof",
    box("mfhd", [0, 0, 0, 0], u32(1)),
    box(
      "traf",
      box("tfhd", [0, 2, 0, 0], u32(id)),
      box(
        "tfdt",
        [version, 0, 0, 0],
        version === 1 ? [...u32(Math.floor(ticks / 2 ** 32)), ...u32(ticks >>> 0)] : u32(ticks),
      ),
    ),
  );

describe("fMP4 timestamps", () => {
  it("reads each track's timescale from its init", () => {
    const init = Uint8Array.from([
      ...box("ftyp", [105, 115, 111, 54], u32(0)),
      ...box("moov", track(1, 12800), track(2, 44100, 1)),
    ]);
    expect(timescalesOf(init)).toEqual(
      new Map([
        [1, 12800],
        [2, 44100],
      ]),
    );
    expect(timescalesOf(Uint8Array.from(box("ftyp", [0, 0, 0, 0])))).toBeUndefined();
  });

  it("is the earliest decode time of the fragment's tracks, in seconds, of either version of the box", () => {
    const scales = new Map([
      [1, 12800],
      [2, 44100],
    ]);
    const bytes = Uint8Array.from([
      ...box("styp", [0, 0, 0, 0]),
      ...fragment(1, 128_000),
      ...fragment(2, 441_000 - 441, 1),
      ...box("mdat", [1, 2, 3]),
    ]);
    expect(firstDecodeTime(bytes, scales)).toBeCloseTo(9.99, 6);
    expect(firstDecodeTime(Uint8Array.from(fragment(3, 5)), scales)).toBeUndefined();
    expect(firstDecodeTime(new Uint8Array(40), scales)).toBeUndefined();
  });
});

describe("elapsed", () => {
  it("is the nearer way round the clock's wrap, so a stream that starts just before it is not a day off", () => {
    const wrap = 2 ** 33 / 90_000;
    expect(elapsed(10, 12.5)).toBeCloseTo(2.5, 6);
    expect(elapsed(12.5, 10)).toBeCloseTo(-2.5, 6);
    expect(elapsed(wrap - 1, 2)).toBeCloseTo(3, 6);
  });
});

// The segments `locate` found, which a test of its choice of them expects it found.
const found = (located: Located | "past" | undefined): Located => {
  if (located === undefined || located === "past") throw new Error(`located ${located}`);
  return located;
};

describe("since", () => {
  it("counts forward from the stream's start, so a part 15 hours in is 15 hours in", () => {
    expect(since(10, 12.5)).toBeCloseTo(2.5, 6);
    expect(since(1.4, 15 * 3600 + 1.4 - 2 ** 33 / 90_000)).toBeCloseTo(15 * 3600, 3);
    // A stream with no wrap to count (fMP4's) is plain subtraction.
    expect(since(1.5, 3.5, false)).toBe(2);
    // A little before the start is a little negative, not a day.
    expect(since(10, 9.98)).toBeCloseTo(-0.02, 6);
  });
});

describe("locate", () => {
  // `n` segments the playlist says last `claimed` each, whose real starts are
  // `real(i)`; the reads `starts` is asked for are kept.
  const run = (
    n: number,
    claimed: number,
    real: (i: number) => number,
    from: number,
    to: number | undefined,
  ) => {
    const asked: Array<ReadonlyArray<number>> = [];
    const nominal = Array.from({ length: n + 1 }, (_, i) => i * claimed);
    return Effect.map(
      locate(
        nominal,
        (indices) => {
          asked.push(indices);
          return Effect.succeed(new Map(indices.map((i) => [i, real(i)] as const)));
        },
        from,
        to,
      ),
      (located) => ({ located, asked }),
    );
  };

  it.effect(
    "starts at the segment the stream really has at the start, where the lengths run short",
    () =>
      Effect.gen(function* () {
        // 2 s claimed, 2.08 s real: segment 9 starts at 18.72, 10 at 20.8.
        const { located, asked } = yield* run(30, 2, (i) => i * 2.08, 20, 23);
        expect(located).toEqual({ first: 9, last: 11, startsAt: 9 * 2.08 });
        // A few small reads, not one for each segment.
        expect(asked.flat().length).toBeLessThanOrEqual(8);
      }),
  );

  it.effect("starts at the segment the stream really has, where the lengths run long", () =>
    Effect.gen(function* () {
      // 2 s claimed, 1.9 s real: segment 10 starts at 19, 11 at 20.9.
      const { located } = yield* run(30, 2, (i) => i * 1.9, 20, 23);
      expect(located).toEqual({ first: 10, last: 12, startsAt: 19 });
    }),
  );

  it.effect("goes on past the claimed end while the stream hasn't reached the part's end", () =>
    Effect.gen(function* () {
      // 6.006 s real against 6 claimed: 100 segments in, the drift is 0.6 s.
      const { located } = yield* run(200, 6, (i) => i * 6.006, 600.3, 606.2);
      expect(found(located).first).toBe(99);
      expect(found(located).last).toBe(100);
      expect(found(located).startsAt).toBeCloseTo(594.594, 6);
    }),
  );

  it.effect("runs to the last segment for an open end, or an end past the stream's", () =>
    Effect.gen(function* () {
      const open = yield* run(10, 2, (i) => i * 2.1, 5, undefined);
      expect(open.located).toEqual({ first: 2, last: 9, startsAt: 4.2 });
      const past = yield* run(10, 2, (i) => i * 2.1, 5, 99);
      expect(found(past.located).last).toBe(9);
    }),
  );

  it.effect("agrees with every segment's real start, whatever drift the lengths have", () =>
    Effect.gen(function* () {
      // Seeded lengths that wander, so the drift is not constant.
      let seed = 7;
      const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
      for (let trial = 0; trial < 150; trial++) {
        const n = 5 + Math.floor(next() * 60);
        const starts = [0];
        for (let i = 0; i < n; i++) starts.push(starts[i]! + 1.5 + next());
        const claimed = 2;
        const from = next() * starts[n]!;
        const to = next() < 0.2 ? undefined : from + next() * 12;
        const { located } = yield* run(n, claimed, (i) => starts[i]!, from, to);
        const first = starts.findLastIndex((t, i) => i < n && t <= from);
        const last =
          to === undefined ? n - 1 : starts.findLastIndex((t, i) => i < n && t < to - 0.05);
        expect([found(located).first, found(located).last]).toEqual([first, Math.max(first, last)]);
        expect(found(located).startsAt).toBe(starts[first]);
      }
    }),
  );

  it.effect(
    "leaves out a segment that starts a few ms before the part's end, a sound packet's worth",
    () =>
      Effect.gen(function* () {
        // Segment 4 starts at 7.977, its picture at 8; the part ends at 8.
        const { located } = yield* run(10, 2, (i) => (i === 4 ? 7.977 : i * 2), 5, 8);
        expect(found(located)).toEqual({ first: 2, last: 3, startsAt: 4 });
        const { located: longer } = yield* run(10, 2, (i) => (i === 4 ? 7.9 : i * 2), 5, 8);
        expect(found(longer).last).toBe(4);
      }),
  );

  it.effect("says the part is past the stream when it starts after its last segment ends", () =>
    Effect.gen(function* () {
      const { located } = yield* run(10, 2, (i) => i * 2.1, 26, 30);
      expect(located).toBe("past");
      const inside = yield* run(10, 2, (i) => i * 2.1, 19, 30);
      expect(found(inside.located).first).toBe(9);
    }),
  );

  it.effect("gives up rather than read on and on, or trust a start that can't be one", () =>
    Effect.gen(function* () {
      // A stream that slows to a crawl after 12 segments is walked one segment
      // at a time to the part's end, a read each.
      const crawl = yield* run(100, 2, (i) => (i <= 12 ? i * 2 : 24 + (i - 12) * 0.01), 1, 40);
      expect(crawl.located).toBeUndefined();
      expect(crawl.asked.length).toBeLessThanOrEqual(10);
      const absurd = yield* run(10, 2, (i) => (i === 0 ? 0 : 1e6), 3, 9);
      expect(absurd.located).toBeUndefined();
    }),
  );

  it.effect(
    "says nothing when a start can't be read, so the part goes by the playlist's lengths",
    () =>
      Effect.gen(function* () {
        const located = yield* locate([0, 2, 4, 6], () => Effect.succeed(undefined), 3, 5);
        expect(located).toBeUndefined();
        const partly = yield* locate(
          [0, 2, 4, 6],
          (indices) => Effect.succeed(new Map(indices.slice(1).map((i) => [i, i * 2] as const))),
          3,
          5,
        );
        expect(partly).toBeUndefined();
      }),
  );
});

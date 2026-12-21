// YouTube's search filters in a results address's `sp`, a protobuf
// (YouTube.js's `SearchFilter`, protos/misc/params).  Written here, not
// taken from the library, which exports no way to read one: the reader
// recognises an address with no request, so it decodes `sp` itself.
//
//   SearchFilter  { 1: prioritize (varint; 3 popularity), 2: Filters }
//   Filters       { 1: uploaded (2 today, 3 week, 4 month, 5 year),
//                   2: type (1 video, 2 channel, 3 playlist),
//                   3: duration (2 over 20 min, 4 under 3, 5 3 to 20),
//                   4 hd, 5 subtitles, 6 creative commons, 8 live,
//                   14 4k, 25 hdr: each a bool }

import type { SearchFilters } from "@arroxy/pages/reader";

type Feature = NonNullable<SearchFilters["features"]>[number];

const UPLOADED = { today: 2, week: 3, month: 4, year: 5 } as const;
const TYPE = { video: 1, channel: 2, playlist: 3 } as const;
const DURATION = { over_20: 2, under_3: 4, "3_to_20": 5 } as const;
const FEATURE: { readonly [f in Feature]: number } = {
  hd: 4,
  subtitles: 5,
  creative_commons: 6,
  live: 8,
  "4k": 14,
  hdr: 25,
};
const POPULARITY = 3;

const varint = (n: number): Array<number> => {
  const out: Array<number> = [];
  let v = n;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return out;
};
const field = (no: number, value: number) => [...varint(no << 3), ...varint(value)];
const bytes = (no: number, body: ReadonlyArray<number>) => [
  ...varint((no << 3) | 2),
  ...varint(body.length),
  ...body,
];

/**
 * The `sp` of a search with these filters, or `undefined` when none is set
 * (a plain search has none).  Standard base64, as an address carries it.
 */
export const encodeFilters = (f: SearchFilters): string | undefined => {
  const inner = [
    ...(f.uploaded === undefined ? [] : field(1, UPLOADED[f.uploaded])),
    ...(f.type === undefined ? [] : field(2, TYPE[f.type])),
    ...(f.duration === undefined ? [] : field(3, DURATION[f.duration])),
    // By field number, so one set of filters is one address however it was given.
    ...[...(f.features ?? [])]
      .sort((a, b) => FEATURE[a] - FEATURE[b])
      .flatMap((x) => field(FEATURE[x], 1)),
  ];
  const outer = [
    ...(f.order === "popularity" ? field(1, POPULARITY) : []),
    ...(inner.length === 0 ? [] : bytes(2, inner)),
  ];
  return outer.length === 0 ? undefined : Buffer.from(outer).toString("base64");
};

const reader = (data: Uint8Array) => {
  let at = 0;
  const next = (): number => {
    let out = 0;
    let shift = 1;
    for (;;) {
      const b = data[at++];
      if (b === undefined) throw new Error("short");
      out += (b & 0x7f) * shift;
      if ((b & 0x80) === 0) return out;
      shift *= 128;
    }
  };
  return {
    done: () => at >= data.length,
    tag: next,
    varint: next,
    bytes: () => {
      const n = next();
      const out = data.subarray(at, at + n);
      if (out.length < n) throw new Error("short");
      at += n;
      return out;
    },
  };
};

const named = <K extends string>(table: { readonly [k in K]: number }, v: number): K | undefined =>
  (Object.keys(table) as Array<K>).find((k) => table[k] === v);

/**
 * The filters an `sp` carries, or `undefined` for one this reader doesn't
 * know whole: an address with a filter it can't name keeps its `sp`, which
 * the site reads, and shows no filters.
 */
export const decodeFilters = (sp: string): SearchFilters | undefined => {
  try {
    const top = reader(Buffer.from(sp, "base64"));
    let out: {
      -readonly [k in keyof SearchFilters]: SearchFilters[k];
    } = {};
    const features: Array<Feature> = [];
    while (!top.done()) {
      const tag = top.tag();
      if (tag === 8) {
        if (top.varint() === POPULARITY) out.order = "popularity";
      } else if (tag === 18) {
        const inner = reader(top.bytes());
        while (!inner.done()) {
          const t = inner.tag();
          const v = inner.varint();
          const no = t >> 3;
          if (t & 7) return undefined;
          if (no === 1) {
            const k = named(UPLOADED, v);
            if (k === undefined) return undefined;
            out.uploaded = k;
          } else if (no === 2) {
            const k = named(TYPE, v);
            if (k === undefined) return undefined;
            out.type = k;
          } else if (no === 3) {
            const k = named(DURATION, v);
            if (k === undefined) return undefined;
            out.duration = k;
          } else {
            const k = named(FEATURE, no);
            if (k === undefined) return undefined;
            features.push(k);
          }
        }
      } else return undefined;
    }
    if (features.length > 0) out = { ...out, features };
    return out;
  } catch {
    return undefined;
  }
};

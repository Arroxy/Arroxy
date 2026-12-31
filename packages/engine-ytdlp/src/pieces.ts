// The pieces of a format that cover one part of an item, found from the
// format's own index, so only they are downloaded.  Pure: no request, no
// process; the engine fetches the bytes this module reads and the list it
// builds, through yt-dlp's own downloader.
//
// A format has an index of one of three kinds:
// - a single MP4 or M4A file: the `sidx` box at its start, each entry one
//   fragment's bytes and time;
// - a single WebM: its Cues, each cue point one cluster's start and time;
// - a list of segments: an HLS media playlist or a DASH `fragments` list,
//   each entry one segment with its length.
// Anything else, such as a progressive MP4 with no `sidx`, a WebM with no Cues
// or a live playlist, has no index: nothing says which bytes hold a given
// time, and `none` says why.  A part is never fetched by downloading the
// whole.
//
// Every plan keeps the entries that overlap `[from, to)` in seconds, and says
// the item time its first piece starts at (`startsAt`): the pieces are joined
// back to back into one local file, whose own time 0 is that moment.  The
// part's start is a cut of that file, on the keyframe at or before it.

/** Why a format can't be fetched for a part. */
export type NoIndex =
  | "no_index" // a single file with no `sidx`, or a WebM with no Cues
  | "unsupported" // an index shape this module doesn't read, or an unreadable one
  | "live" // a playlist with no end
  | "uncovered"; // the index doesn't reach the part: a WebM's last span when the file's size or duration isn't known, or a part past the end

export type None = { readonly _tag: "none"; readonly reason: NoIndex };

/**
 * The index is longer than the bytes read: ask again for at least `bytes` from
 * the file's start.
 */
export type More = { readonly _tag: "more"; readonly bytes: number };

/** One entry of a file's index: its bytes, and when its media plays. */
export interface Entry {
  readonly start: number; // byte offset in the file
  readonly size: number; // bytes
  readonly time: number; // seconds
  readonly duration: number; // seconds
}

/** A single file's index: the bytes before its first entry, and its entries. */
export interface Index {
  readonly _tag: "index";
  readonly init: number; // bytes from 0 that every part needs
  readonly entries: ReadonlyArray<Entry>;
  // How far into the item the entries reach, in seconds, when they stop short
  // of its end (a WebM whose last cluster's end isn't known); absent when they
  // run to the end.  A part that goes past it can't be made from them.
  readonly reaches?: number;
}

/** What to download for a part. */
export interface Plan {
  readonly _tag: "plan";
  // An HLS media playlist for yt-dlp's own HLS downloader, as the format's
  // `hls_media_playlist_data`.
  readonly playlist: string;
  readonly startsAt: number; // seconds: where the first piece starts in the item
  readonly seconds: number; // the pieces' length in all
  readonly bytes?: number; // the pieces' length in all, when the index gives it
}

const none = (reason: NoIndex): None => ({ _tag: "none", reason });
const more = (bytes: number): More => ({ _tag: "more", bytes });

const FIRST_READ = 64 * 1024;
/** How many bytes of a file's start the first read asks for. */
export const HEAD_BYTES = FIRST_READ;
/** The most of a file's start that an index is read from. */
export const HEAD_LIMIT = 1024 * 1024;

// ---- MP4: boxes and the sidx.

interface Box {
  readonly type: string;
  readonly at: number;
  readonly size: number;
  readonly header: number;
}

// The boxes at `bytes`' top level that begin inside it.  A box whose size
// runs past the end is returned with its declared size.
const boxesOf = (bytes: Uint8Array): ReadonlyArray<Box> => {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: Array<Box> = [];
  let at = 0;
  while (at + 8 <= bytes.length) {
    let size = v.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    let header = 8;
    if (size === 1) {
      if (at + 16 > bytes.length) break;
      size = Number(v.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      boxes.push({ type, at, size: bytes.length - at, header });
      break;
    }
    if (size < header) break;
    boxes.push({ type, at, size, header });
    at += size;
  }
  return boxes;
};

/**
 * The index of an MP4 or M4A file from its first bytes: `moov`'s end and the
 * `sidx` entries.  An MP4 that isn't fragmented has no `sidx`.
 */
export const mp4Index = (head: Uint8Array): Index | More | None => {
  const boxes = boxesOf(head);
  const moov = boxes.find((b) => b.type === "moov");
  const sidx = boxes.find((b) => b.type === "sidx");
  if (moov === undefined || sidx === undefined) {
    // A `moov` or `sidx` cut short by the bytes read is read whole by a longer
    // read; any other box that runs past them (the media's `mdat`) means
    // neither comes before the media, so there is no index to find.
    const last = boxes[boxes.length - 1];
    return last !== undefined &&
      (last.type === "moov" || last.type === "sidx") &&
      last.at + last.size > head.length
      ? moreOrNone(last.at + last.size)
      : none("no_index");
  }
  if (moov.at + moov.size > head.length) return moreOrNone(moov.at + moov.size);
  if (sidx.at + sidx.size > head.length) return moreOrNone(sidx.at + sidx.size);
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const body = sidx.at + sidx.header;
  const version = v.getUint8(body);
  const timescale = v.getUint32(body + 8);
  if (timescale === 0) return none("unsupported");
  let at = body + 12;
  let time: number;
  let first: number;
  if (version === 0) {
    time = v.getUint32(at);
    first = v.getUint32(at + 4);
    at += 8;
  } else {
    time = Number(v.getBigUint64(at));
    first = Number(v.getBigUint64(at + 8));
    at += 16;
  }
  const count = v.getUint16(at + 2);
  at += 4;
  if (at + count * 12 > sidx.at + sidx.size) return none("unsupported");
  const entries: Array<Entry> = [];
  let position = sidx.at + sidx.size + first;
  for (let i = 0; i < count; i++) {
    const word = v.getUint32(at);
    const duration = v.getUint32(at + 4);
    at += 12;
    // A reference to another sidx, not to media: a hierarchy this module
    // doesn't read.
    if (word >= 0x80000000) return none("unsupported");
    entries.push({
      start: position,
      size: word,
      time: time / timescale,
      duration: duration / timescale,
    });
    position += word;
    time += duration;
  }
  if (entries.length === 0) return none("unsupported");
  return { _tag: "index", init: moov.at + moov.size, entries };
};

const moreOrNone = (bytes: number): More | None =>
  bytes <= HEAD_LIMIT ? more(bytes) : none("unsupported");

// ---- WebM: EBML elements and the Cues.

const ID = {
  segment: 0x18538067,
  info: 0x1549a966,
  timecodeScale: 0x2ad7b1,
  tracks: 0x1654ae6b,
  cues: 0x1c53bb6b,
  cluster: 0x1f43b675,
  cuePoint: 0xbb,
  cueTime: 0xb3,
  cueTrackPositions: 0xb7,
  cueClusterPosition: 0xf1,
} as const;

interface Element {
  readonly id: number;
  readonly data: number; // where its content starts
  readonly size: number; // its content's length, up to `end` when unknown
}

// A variable-length integer at `at`: its value (the marker bit kept for an
// id) and its length in bytes, or undefined past the end or malformed.
const vint = (b: Uint8Array, at: number, keepMarker: boolean) => {
  const first = b[at];
  if (first === undefined || first === 0) return undefined;
  let length = 1;
  while (!(first & (0x80 >> (length - 1)))) length++;
  if (at + length > b.length) return undefined;
  let value = keepMarker ? first : first & (0xff >> length);
  for (let i = 1; i < length; i++) value = value * 256 + b[at + i]!;
  return { value, length };
};

// The elements of `b` in `[from, end)`.  One whose content runs past `b` is
// still listed, with its declared size.
const elementsOf = (
  b: Uint8Array,
  from: number,
  end: number,
): ReadonlyArray<Element> | undefined => {
  const out: Array<Element> = [];
  let at = from;
  while (at < end) {
    const id = vint(b, at, true);
    if (id === undefined) return at >= b.length ? out : undefined;
    const size = vint(b, at + id.length, false);
    if (size === undefined) return at + id.length >= b.length ? out : undefined;
    const data = at + id.length + size.length;
    const unknown = size.value === 2 ** (7 * size.length) - 1;
    const length = unknown ? end - data : size.value;
    out.push({ id: id.value, data, size: length });
    at = data + length;
  }
  return out;
};

const uintOf = (b: Uint8Array, e: Element) => {
  let v = 0;
  for (let i = 0; i < e.size; i++) v = v * 256 + (b[e.data + i] ?? 0);
  return v;
};

/**
 * The index of a WebM file from its first bytes: the end of its `Tracks` and
 * its Cues.  Each cue point is one cluster's start and time; the last cluster
 * runs to the file's end (`fileSize`) and for as long as the item (`duration`,
 * seconds) says, so a WebM whose size or duration is unknown has no entry for
 * its last cluster, which a part that far in can't be fetched from.
 */
export const webmIndex = (
  head: Uint8Array,
  fileSize: number | undefined,
  duration: number | undefined,
): Index | More | None => {
  const top = elementsOf(head, 0, head.length);
  const segment = top?.find((e) => e.id === ID.segment);
  if (segment === undefined) return none("unsupported");
  const inside = elementsOf(head, segment.data, Math.min(head.length, segment.data + segment.size));
  if (inside === undefined) return none("unsupported");
  let scale = 1_000_000;
  let tracksEnd: number | undefined;
  let cues: Element | undefined;
  let reachedCluster = false;
  for (const e of inside) {
    if (e.id === ID.info) {
      const infoEnd = e.data + e.size;
      if (infoEnd > head.length) return moreOrNone(infoEnd);
      const t = elementsOf(head, e.data, infoEnd)?.find((x) => x.id === ID.timecodeScale);
      if (t !== undefined) scale = uintOf(head, t);
    } else if (e.id === ID.tracks) {
      tracksEnd = e.data + e.size;
    } else if (e.id === ID.cues) {
      cues = e;
    } else if (e.id === ID.cluster) {
      reachedCluster = true;
      break;
    }
  }
  if (tracksEnd === undefined)
    return reachedCluster || head.length >= HEAD_LIMIT
      ? none("unsupported")
      : more(Math.min(HEAD_LIMIT, head.length * 4));
  if (cues === undefined) {
    // Cues that follow the clusters (written last) are out of this read; a
    // file with no Cues in front of its first cluster is read as having none.
    return reachedCluster ? none("no_index") : more(Math.min(HEAD_LIMIT, head.length * 4));
  }
  if (cues.data + cues.size > head.length) return moreOrNone(cues.data + cues.size);
  if (tracksEnd > head.length) return moreOrNone(tracksEnd);
  const points = elementsOf(head, cues.data, cues.data + cues.size);
  if (points === undefined) return none("unsupported");
  // One cluster may be named by several cue points, one for each track.
  const byCluster = new Map<number, number>();
  for (const p of points) {
    if (p.id !== ID.cuePoint) continue;
    let time: number | undefined;
    let position: number | undefined;
    for (const f of elementsOf(head, p.data, p.data + p.size) ?? []) {
      if (f.id === ID.cueTime) time = uintOf(head, f);
      if (f.id === ID.cueTrackPositions)
        for (const g of elementsOf(head, f.data, f.data + f.size) ?? [])
          if (g.id === ID.cueClusterPosition) position = uintOf(head, g);
    }
    if (time === undefined || position === undefined) continue;
    const at = segment.data + position;
    const seconds = (time * scale) / 1e9;
    const before = byCluster.get(at);
    if (before === undefined || seconds < before) byCluster.set(at, seconds);
  }
  const clusters = [...byCluster].sort((a, b) => a[0] - b[0]);
  if (clusters.length === 0) return none("no_index");
  const entries: Array<Entry> = clusters.map(([start, time], i) => {
    const next = clusters[i + 1];
    return next === undefined
      ? { start, size: -1, time, duration: -1 }
      : { start, size: next[0] - start, time, duration: next[1] - time };
  });
  const last = entries[entries.length - 1]!;
  // The last cluster ends with the file, and its time with the item.
  const closed =
    fileSize === undefined || duration === undefined
      ? entries.slice(0, -1)
      : [
          ...entries.slice(0, -1),
          { ...last, size: fileSize - last.start, duration: duration - last.time },
        ];
  if (closed.length === 0) return none("uncovered");
  return {
    _tag: "index",
    init: tracksEnd,
    entries: closed,
    ...(closed.length < entries.length ? { reaches: last.time } : {}),
  };
};

// ---- A plan from an index.

const overlaps = (time: number, duration: number, from: number, to: number) =>
  time + duration > from && time < to;

/**
 * The bytes of a single file that a part needs: its start (the init) and each
 * entry that overlaps the part, as an HLS media playlist of byte ranges of
 * `url`, which yt-dlp's HLS downloader fetches one request each.  `undefined`
 * when no entry does, such as a part past what the index covers.
 */
export const rangesPlan = (
  url: string,
  index: Index,
  from: number,
  to: number | undefined,
): Plan | undefined => {
  const end = to ?? Number.POSITIVE_INFINITY;
  if (index.reaches !== undefined && end > index.reaches) return undefined;
  const kept = index.entries.filter((e) => overlaps(e.time, e.duration, from, end));
  if (kept.length === 0) return undefined;
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:6",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(...kept.map((e) => e.duration)))}`,
    `#EXT-X-MAP:URI="${url}",BYTERANGE="${index.init}@0"`,
  ];
  for (const e of kept)
    lines.push(`#EXTINF:${e.duration.toFixed(3)},`, `#EXT-X-BYTERANGE:${e.size}@${e.start}`, url);
  lines.push("#EXT-X-ENDLIST", "");
  const sizes = kept.map((e) => e.size);
  return {
    _tag: "plan",
    playlist: lines.join("\n"),
    startsAt: kept[0]!.time,
    seconds: kept.reduce((s, e) => s + e.duration, 0),
    bytes: index.init + sizes.reduce((s, n) => s + n, 0),
  };
};

// ---- HLS: a media playlist trimmed.

const EXTINF = /^#EXTINF:([0-9.]+)/;
// A playlist's lines as yt-dlp reads them: trimmed, the empty ones left out.
const linesOf = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
const sequenceOf = /^#EXT-X-MEDIA-SEQUENCE:(\d+)/;
const uriAttr = /URI="([^"]*)"/;
const absolute = (uri: string, base: string) => {
  try {
    return new URL(uri, base).href;
  } catch {
    return uri;
  }
};
// A tag's `URI="…"` attribute as an absolute URL.
const absoluteTag = (line: string, base: string) =>
  line.replace(uriAttr, (_, uri: string) => `URI="${absolute(uri, base)}"`);

// The bytes a tag says its segment, of the file `uri`, is.  One that names no
// offset goes on where the file's last ended (`ends`, kept up).
const rangeIn = (tag: string, uri: string, ends: Map<string, number>) => {
  const r = /^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?$/.exec(tag);
  if (r === null) return undefined;
  const size = Number(r[1]);
  const start = r[2] === undefined ? (ends.get(uri) ?? 0) : Number(r[2]);
  ends.set(uri, start + size);
  return { start, size };
};

/** One segment of an HLS media playlist, as `parseMedia` reads it. */
export interface Segment {
  readonly uri: string; // absolute
  readonly duration: number; // its `#EXTINF`, seconds
  // Its own tags, in the order the playlist gives them, byte ranges naming
  // their offset.
  readonly tags: ReadonlyArray<string>;
  // The byte range it is, when it is one.
  readonly range?: { readonly start: number; readonly size: number };
  // The key and map in force where it starts.
  readonly key?: string;
  readonly map?: string;
}

/**
 * A VOD media playlist yt-dlp's own downloader can take, read once.  `clock`
 * says whether its segments' own first timestamps say where each starts in
 * the item (`clock.ts`), and how they are read: `ts` for MPEG-TS segments,
 * `fmp4` for fragmented MP4 segments of the one init (`init`), each with no
 * key to open it and no discontinuity to restart the clock.
 */
export interface Media {
  readonly _tag: "media";
  readonly header: ReadonlyArray<string>;
  readonly sequence: number;
  readonly segments: ReadonlyArray<Segment>;
  readonly clock: "ts" | "fmp4" | undefined;
  // Where the init is, for `fmp4`.
  readonly init?: { readonly uri: string; readonly range?: { start: number; size: number } };
}

/**
 * An HLS media playlist (fetched from `base`) read into its segments, every
 * URL absolute and every byte range naming its offset, so any run of them
 * stands on its own, whatever the playlist was read from.  A playlist yt-dlp's
 * own downloader can't take (no end, so live; a key method other than
 * AES-128) is refused: yt-dlp would hand it to FFmpeg.
 */
export const parseMedia = (text: string, base: string): Media | None => {
  const lines = linesOf(text);
  if (!lines.some((l) => l.startsWith("#EXT-X-ENDLIST"))) return none("live");
  const header: Array<string> = [];
  const segments: Array<Segment> = [];
  let sequence = 0;
  let key: string | undefined;
  let map: string | undefined;
  let pending: Array<string> = [];
  let sawSegment = false;
  let clock = true;
  const maps = new Set<string>();
  // Past the first segment's `#EXTINF`, the tags are its own.
  let inSegment = false;
  // Where each file's last byte range ended: a range with no offset continues
  // from it.
  const ends = new Map<string, number>();
  for (const line of lines) {
    if (line.startsWith("#EXT-X-ENDLIST")) continue;
    if (line.startsWith("#")) {
      const m = sequenceOf.exec(line);
      if (m !== null) sequence = Number(m[1]);
      if (line.startsWith("#EXT-X-MEDIA-SEQUENCE")) continue;
      let tag = line;
      if (line.startsWith("#EXT-X-KEY")) {
        const method = /METHOD=([A-Z0-9-]+)/.exec(line)?.[1];
        if (method !== "NONE" && method !== "AES-128") return none("unsupported");
        if (method === "AES-128") clock = false;
        key = tag = absoluteTag(line, base);
      }
      if (line.startsWith("#EXT-X-MAP")) {
        map = tag = absoluteTag(line, base);
        maps.add(map);
      }
      if (line.startsWith("#EXT-X-DISCONTINUITY")) clock = false;
      // Before the first segment a key and a map are the state the first kept
      // segment starts in, kept apart from the header.
      const isState = tag === key || tag === map;
      if (isState && !sawSegment) continue;
      // A segment's tags may come before its `#EXTINF`.
      if (/^#EXT(?:INF|-X-BYTERANGE|-X-GAP)/.test(line)) inSegment = true;
      if (inSegment) pending.push(tag);
      else header.push(tag);
      continue;
    }
    // A segment's URI: the tags before it since the last one are its own.
    sawSegment = true;
    inSegment = true;
    const uri = absolute(line, base);
    const inf = pending.map((l) => EXTINF.exec(l)).find((m) => m !== null);
    if (inf === null || inf === undefined) return none("unsupported");
    let range: Segment["range"];
    pending = pending.map((l) => {
      const named = rangeIn(l, uri, ends);
      if (named === undefined) return l;
      range = named;
      return `#EXT-X-BYTERANGE:${named.size}@${named.start}`;
    });
    segments.push({
      uri,
      duration: Number(inf[1]),
      tags: pending,
      ...(range === undefined ? {} : { range }),
      ...(key === undefined ? {} : { key }),
      ...(map === undefined ? {} : { map }),
    });
    pending = [];
  }
  const only = maps.size === 1 ? [...maps][0]! : undefined;
  const uri = only === undefined ? undefined : uriAttr.exec(only)?.[1];
  const r = only === undefined ? null : /BYTERANGE="(\d+)@(\d+)"/.exec(only);
  const kind =
    !clock || segments.length === 0
      ? undefined
      : maps.size === 0
        ? ("ts" as const)
        : uri !== undefined
          ? ("fmp4" as const)
          : undefined;
  return {
    _tag: "media",
    header: header.filter((l) => !l.startsWith("#EXTM3U")),
    sequence,
    segments,
    clock: kind,
    ...(kind !== "fmp4" || uri === undefined
      ? {}
      : {
          init: {
            uri,
            ...(r === null ? {} : { range: { start: Number(r[2]), size: Number(r[1]) } }),
          },
        }),
  };
};

/**
 * The whole media playlist `text` (fetched from `base`) for yt-dlp's own HLS
 * downloader: as its site wrote it, its tags in their order, but every address
 * whole, every byte range naming its offset, which yt-dlp counts from the start
 * again after a pause, and without the segments it says it lacks (`#EXT-X-GAP`),
 * whose sequence numbers are `lacks`.  Each segment's own number stands before it,
 * and before an init, since an encrypted one with no IV is opened by it, and
 * yt-dlp counts an init as a segment.  The first init is written as the first
 * segment, in the place yt-dlp gives it: one named as an init it fetches at every
 * start, joins in the middle after a pause, and counts, so that after the next pause
 * it leaves out a segment.  Any later one stays an init, at which yt-dlp stops.  The
 * first stays one too where ads are marked, since yt-dlp leaves out a segment inside
 * an ad, and where it is a range and some segment is a whole file: after a range it
 * skips, yt-dlp asks for that same range of a whole file (yt-dlp 2026.12.12, `hls.py`
 * and `fragment.py`).  A stream that mixes the two so stays wrong after a pause.
 * `keepsLacking`: with the segments it says it lacks, for a download begun on the
 * site's own playlist, since yt-dlp goes on by a segment's place in the list.
 */
export const wholePlaylist = (
  text: string,
  base: string,
  keepsLacking = false,
): { readonly playlist: string; readonly lacks: ReadonlyArray<number> } => {
  const out: Array<string> = [];
  const lacks: Array<number> = [];
  const ends = new Map<string, number>();
  let number = 0;
  let own: Array<string> = [];
  const lines = linesOf(text);
  const ads = lines.some((l) => /^#(?:ANVATO-SEGMENT-INFO|UPLYNK-SEGMENT)/.test(l));
  // Whether an init or a segment came yet.
  let begun = false;
  const allRanged =
    lines.filter((l) => l.startsWith("#EXT-X-BYTERANGE")).length ===
    lines.filter((l) => !l.startsWith("#")).length;
  for (const line of lines) {
    const m = sequenceOf.exec(line);
    if (m !== null) number = Number(m[1]);
    else if (/^#EXT(?:INF|-X-BYTERANGE|-X-GAP)/.test(line)) own.push(line);
    else if (line.startsWith("#")) {
      const map = line.startsWith("#EXT-X-MAP");
      const init = map && !begun ? uriAttr.exec(line)?.[1] : undefined;
      const range = /BYTERANGE="?(\d+)(?:@(\d+))?/.exec(line);
      if (map) out.push(`#EXT-X-MEDIA-SEQUENCE:${number}`);
      if (init === undefined || ads || (range !== null && !allRanged))
        out.push(absoluteTag(line, base));
      else
        out.push(
          ...(range === null ? [] : [`#EXT-X-BYTERANGE:${range[1]}@${range[2] ?? 0}`]),
          absolute(init, base),
        );
      begun ||= map;
    } else {
      begun = true;
      const uri = absolute(line, base);
      const tags = own.map((l) => {
        const range = rangeIn(l, uri, ends);
        return range === undefined ? l : `#EXT-X-BYTERANGE:${range.size}@${range.start}`;
      });
      const lacking = own.includes("#EXT-X-GAP");
      if (lacking) lacks.push(number);
      if (!lacking || keepsLacking) out.push(`#EXT-X-MEDIA-SEQUENCE:${number}`, ...tags, uri);
      own = [];
      number++;
    }
  }
  return { playlist: [...out, ""].join("\n"), lacks };
};

/**
 * The playlist of segments `first` to `last` (inclusive) of `media`, for
 * yt-dlp's own HLS downloader: its header, the key and map in force where the
 * first starts, and the sequence number moved to it (the default IV of an
 * encrypted segment is its sequence number).  `startsAt` is where the first
 * starts in the item.
 */
export const hlsPlan = (media: Media, first: number, last: number, startsAt: number): Plan => {
  const kept = media.segments.slice(first, last + 1);
  const head = kept[0]!;
  const state = [
    ...(head.key !== undefined && !head.tags.includes(head.key) ? [head.key] : []),
    ...(head.map !== undefined && !head.tags.includes(head.map) ? [head.map] : []),
  ];
  return {
    _tag: "plan",
    playlist: [
      "#EXTM3U",
      ...media.header,
      `#EXT-X-MEDIA-SEQUENCE:${media.sequence + first}`,
      ...state,
      ...kept.flatMap((s) => [...s.tags, s.uri]),
      "#EXT-X-ENDLIST",
      "",
    ].join("\n"),
    startsAt,
    seconds: kept.reduce((sum, s) => sum + s.duration, 0),
  };
};

/**
 * Where each segment of `media` starts in the item by its playlist's own
 * lengths, and where the last ends: one more than its segments.
 */
export const nominalStarts = (media: Media): Array<number> => {
  const starts = [0];
  for (const s of media.segments) starts.push(starts[starts.length - 1]! + s.duration);
  return starts;
};

/**
 * The segments of `media` that overlap `[from, to)` by the playlist's own
 * lengths, which are the segments' real ones only when the packager makes them
 * so (`clock.ts` finds them when it doesn't): the indices of the first and
 * last, and where the first starts.  `undefined` when none overlaps.
 */
export const nominalCover = (media: Media, from: number, to: number | undefined) => {
  const end = to ?? Number.POSITIVE_INFINITY;
  const starts = nominalStarts(media);
  const hit = media.segments.flatMap((s, i) =>
    overlaps(starts[i]!, s.duration, from, end) ? [i] : [],
  );
  return hit.length === 0
    ? undefined
    : { first: hit[0]!, last: hit[hit.length - 1]!, startsAt: starts[hit[0]!]! };
};

/** The part of an HLS media playlist that covers `[from, to)` by its own lengths. */
export const trimPlaylist = (
  text: string,
  base: string,
  from: number,
  to: number | undefined,
): Plan | None | undefined => {
  const media = parseMedia(text, base);
  if (media._tag === "none") return media;
  const cover = nominalCover(media, from, to);
  return cover === undefined ? undefined : hlsPlan(media, cover.first, cover.last, cover.startsAt);
};

// ---- DASH: a fragment list as a playlist.

/** A DASH format's fragment, as yt-dlp lists it: a URL or path, and a length. */
export interface Fragment {
  readonly [key: string]: unknown;
  readonly duration?: number;
}

/**
 * The fragments of a DASH format that cover `[from, to)`, as an HLS media
 * playlist for yt-dlp's HLS downloader: the init (the entries before the
 * first that has a duration) as its map, and the fragments that overlap.
 * `base` is the format's `fragment_base_url`, else its URL.  `undefined` when
 * none overlaps, or the list has no media.
 */
export const fragmentsPlan = (
  fragments: ReadonlyArray<Fragment>,
  base: string,
  from: number,
  to: number | undefined,
): Plan | undefined => {
  const end = to ?? Number.POSITIVE_INFINITY;
  const urlOf = (f: Fragment) => {
    const u = f["url"] ?? f["path"];
    return typeof u === "string" ? absolute(u, base) : undefined;
  };
  const firstMedia = fragments.findIndex((f) => typeof f.duration === "number");
  if (firstMedia < 0) return undefined;
  const init = firstMedia > 0 ? urlOf(fragments[0]!) : undefined;
  let time = 0;
  let startsAt: number | undefined;
  let seconds = 0;
  const lines: Array<string> = [];
  let longest = 1;
  for (const f of fragments.slice(firstMedia)) {
    const duration = f.duration as number;
    const url = urlOf(f);
    if (url !== undefined && overlaps(time, duration, from, end)) {
      startsAt ??= time;
      lines.push(`#EXTINF:${duration.toFixed(3)},`, url);
      seconds += duration;
      longest = Math.max(longest, duration);
    }
    time += duration;
  }
  if (startsAt === undefined) return undefined;
  return {
    _tag: "plan",
    playlist: [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      `#EXT-X-TARGETDURATION:${Math.ceil(longest)}`,
      ...(init === undefined ? [] : [`#EXT-X-MAP:URI="${init}"`]),
      ...lines,
      "#EXT-X-ENDLIST",
      "",
    ].join("\n"),
    startsAt,
    seconds,
  };
};

// What a line of yt-dlp's `--print-traffic` (`send: b'GET /path HTTP/1.1\r\nHost: h…'`,
// `header: Location: …`) says of where requests go, and nothing else of it:
// the other lines carry cookies.
export type Hop = { readonly sent: string } | { readonly location: string };
export const hopOf = (line: string): Hop | undefined => {
  const request = /^send: b['"]GET (\S+) HTTP\/1\.[01]\\r\\n(?:.*?\\r\\n)*?Host: ([^\\]+)/.exec(
    line,
  );
  if (request !== null) {
    try {
      const path = request[1]!;
      const at = /^https?:\/\//.test(path) ? new URL(path) : undefined;
      return {
        sent: at === undefined ? `${request[2]}${path}` : `${at.host}${at.pathname}${at.search}`,
      };
    } catch {
      return undefined;
    }
  }
  const location = /^header: Location: (.+?)\s*$/i.exec(line);
  return location === null ? undefined : { location: location[1]! };
};

// Where a request for `url` ended up: the URL its redirects lead to, which a
// playlist's relative names are relative to.  Hops that show no redirect
// leave `url`.
export const finalUrl = (hops: ReadonlyArray<Hop>, url: string): string => {
  const keyOf = (u: URL) => `${u.host}${u.pathname}${u.search}`;
  const sent: Array<{ key: string; location?: string }> = [];
  for (const h of hops)
    if ("sent" in h) sent.push({ key: h.sent });
    else if (sent.length > 0) sent[sent.length - 1]!.location = h.location;
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return url;
  }
  for (let hops = 0; hops < 10; hops++) {
    // The last answer that sent it on: a request that failed and was tried
    // again is the retry's.
    const next = sent.findLast((r) => r.key === keyOf(at) && r.location !== undefined)?.location;
    if (next === undefined) break;
    try {
      at = new URL(next, at);
    } catch {
      break;
    }
  }
  return at.href;
};

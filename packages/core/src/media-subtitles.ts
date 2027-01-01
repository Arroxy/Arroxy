// Subtitle files as Media reads and writes them, with no tool: the text
// formats sites serve (WebVTT, SRT, ASS, YouTube's json3 and srv3, TTML)
// read into cues, rolling automatic captions de-duplicated, cut with the
// media, and written as SRT, WebVTT, ASS or LRC.  An ASS track written as
// ASS keeps its own styles; any other conversion keeps only italic, bold
// and underline, and LRC none of them.  Pure.
//
// The file is an uploader's, read on the core's one thread, so every reader
// takes time that grows with its length alone: no pattern here may scan the
// same text again from each place it could start.

import type { Kept } from "@arroxy/engine/processor";
import { mapSpan } from "./media-cuts.ts";

export type SubtitleFormat = "srt" | "vtt" | "ass" | "lrc";

// What a served file is, from its content first and its extension after:
// a site's extension may not say what it serves.
export type Served = Exclude<SubtitleFormat, "lrc"> | "json3" | "srv3" | "ttml" | "bitmap";

// One cue: milliseconds, and text whose lines are joined by `\n`, holding
// only `<i>`, `<b>` and `<u>` as markup.
export interface Cue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

// An ASS file kept whole: its sections before the events, and each event
// with the fields its Format line names.
interface Ass {
  readonly head: string;
  readonly format: ReadonlyArray<string>;
  readonly events: ReadonlyArray<{
    readonly kind: string; // Dialogue or Comment
    readonly start: number;
    readonly end: number;
    readonly fields: ReadonlyArray<string>;
  }>;
}

export interface Parsed {
  readonly cues: ReadonlyArray<Cue>;
  readonly ass?: Ass; // when the file was ASS or SSA: its styles
}

const bitmapExtensions = new Set(["sup", "sub", "idx", "pgs"]);

export const servedOf = (path: string, text?: string): Served => {
  const ext = path.toLowerCase().split(".").at(-1) ?? "";
  if (bitmapExtensions.has(ext)) return "bitmap";
  const head = (text ?? "").replace(/^﻿/, "").trimStart();
  if (head.startsWith("WEBVTT")) return "vtt";
  if (/^\[Script Info\]/i.test(head)) return "ass";
  if (head.startsWith("{")) return "json3";
  if (/<timedtext\b/.test(head.slice(0, 500))) return "srv3";
  if (/<tt\b/.test(head.slice(0, 2000))) return "ttml";
  if (/^\d+(\s+)\d/.exec(head)?.[1]?.includes("\n") === true) return "srt";
  if (ext === "vtt" || ext === "ass" || ext === "ssa" || ext === "srt")
    return ext === "ssa" ? "ass" : ext;
  if (ext === "json3" || ext === "srv3" || ext === "ttml") return ext;
  return "srt";
};

// ---- reading

// A served file's bytes as text: UTF-16, little- or big-endian, when its
// byte order mark says so, else UTF-8, a mark of its own dropped.
export const decodeText = (bytes: Uint8Array): string => {
  const [a, b] = bytes;
  const encoding =
    a === 0xff && b === 0xfe ? "utf-16le" : a === 0xfe && b === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
};

const entities: { readonly [name: string]: string } = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  lrm: "‎",
  rlm: "‏",
};
const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] !== "#") return entities[e.toLowerCase()] ?? all;
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

// `text` up to its last `end`, and what follows.  A pattern that runs from an
// opening mark to `end` finds one from every place it starts in the first
// part, so it never scans to the text's end in vain, once from each mark.
const upToLast = (text: string, end: string): readonly [string, string] => {
  const at = text.lastIndexOf(end) + 1;
  return [text.slice(0, at), text.slice(at)];
};

// Markup down to `<i>`, `<b>` and `<u>`: WebVTT's classes, voices,
// karaoke timestamps and the rest go, their text kept.
const keepBasic = (s: string): string => {
  const [tagged, rest] = upToLast(s, ">");
  return (
    tagged.replace(/<\/?([a-z0-9.]+)[^>]*>/gi, (tag, name: string) => {
      const n = name.split(".", 1)[0]?.toLowerCase();
      return n === "i" || n === "b" || n === "u"
        ? tag.startsWith("</")
          ? `</${n}>`
          : `<${n}>`
        : "";
    }) + rest
  );
};

const lines = (text: string): string => text.replace(/\r\n?/g, "\n");

// `HH:MM:SS.mmm`, `MM:SS.mmm` or SRT's `HH:MM:SS,mmm`.
const clock = (t: string): number | undefined => {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(t.trim());
  if (m === null) return undefined;
  const ms = (m[4] ?? "0").padEnd(3, "0");
  return ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(ms);
};

// WebVTT and SRT share their cues: a timing line, then the text, which
// ends at an empty line or at the next timing line.  A line of spaces
// doesn't end it: YouTube's automatic captions put one above a run's first
// line (and below a repeat), so it is read as part of the text, then dropped.
// In SRT an empty line before any words doesn't end it either: FFmpeg before 9
// makes an empty one of that line of spaces.  The number a cue with no words
// then runs into is the next cue's.
const readCueBlocks = (text: string, format: "vtt" | "srt"): ReadonlyArray<Cue> => {
  const cues: Array<Cue> = [];
  let open:
    | {
        readonly start?: number;
        readonly end?: number;
        readonly body: Array<string>;
        words: boolean;
        ranOn: boolean;
      }
    | undefined;
  const close = (atTiming = false) => {
    if (open === undefined) return;
    if (atTiming && open.ranOn && /^\d+$/.test(open.body.at(-1)?.trim() ?? "")) open.body.pop();
    const body = open.body
      .filter((l) => l.trim() !== "")
      .map((l) => decode(keepBasic(l)).trimEnd())
      .join("\n")
      .trim();
    if (open.start !== undefined && open.end !== undefined && body !== "")
      cues.push({ start: open.start, end: open.end, text: body });
    open = undefined;
  };
  for (const line of lines(text)
    .replace(/^\uFEFF/, "")
    .split("\n")) {
    if (line.includes("-->")) {
      close(true);
      const [from = "", rest = ""] = line.split("-->");
      const start = clock(from);
      const end = clock(rest.trim().split(/\s+/)[0] ?? "");
      open = {
        ...(start === undefined ? {} : { start }),
        ...(end === undefined ? {} : { end }),
        body: [],
        words: false,
        ranOn: false,
      };
    } else if (line === "") {
      if (format === "srt" && open?.words === false) open.ranOn = true;
      else close();
    } else if (open !== undefined) {
      open.body.push(line);
      open.words ||= line.trim() !== "";
    }
  }
  close();
  return cues;
};

// ASS's `H:MM:SS.cc`.
const assClock = (t: string): number | undefined => {
  const m = /^(\d+):(\d{2}):(\d{2})[.](\d{1,3})$/.exec(t.trim());
  if (m === null) return undefined;
  return (
    ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4]!.padEnd(3, "0"))
  );
};
// An ASS event's text as a cue's: override blocks go but italic, bold and
// underline; `\N` breaks the line.
const assText = (t: string): string => {
  const [blocks, rest] = upToLast(t, "}");
  const kept = blocks.replace(/\{([^}]*)\}/g, (_, codes: string) =>
    [...codes.matchAll(/\\([ibu])([01])/g)]
      .map(([, k, on]) => (on === "1" ? `<${k}>` : `</${k}>`))
      .join(""),
  );
  return (kept + rest)
    .replace(/\\[Nn]/g, "\n")
    .replace(/\\h/g, " ")
    .trim();
};

const readAss = (text: string): Parsed => {
  const all = lines(text).replace(/^﻿/, "");
  const at = all.search(/^\[Events\]/im);
  const head = at < 0 ? all : all.slice(0, at);
  let format = [
    "Layer",
    "Start",
    "End",
    "Style",
    "Name",
    "MarginL",
    "MarginR",
    "MarginV",
    "Effect",
    "Text",
  ];
  let startAt = format.indexOf("Start");
  let endAt = format.indexOf("End");
  const events: Array<Ass["events"][number]> = [];
  for (const line of (at < 0 ? "" : all.slice(at)).split("\n")) {
    const m = /^(Format|Dialogue|Comment):\s?(.*)$/.exec(line);
    if (m === null) continue;
    if (m[1] === "Format") {
      format = m[2]!.split(",").map((f) => f.trim());
      startAt = format.indexOf("Start");
      endAt = format.indexOf("End");
      continue;
    }
    const parts = m[2]!.split(",");
    const fields = [...parts.slice(0, format.length - 1), parts.slice(format.length - 1).join(",")];
    const start = assClock(fields[startAt] ?? "");
    const end = assClock(fields[endAt] ?? "");
    if (start === undefined || end === undefined) continue;
    events.push({ kind: m[1]!, start, end, fields });
  }
  const textAt = format.indexOf("Text");
  const cues = events
    .filter((e) => e.kind === "Dialogue")
    .map((e) => ({ start: e.start, end: e.end, text: assText(e.fields[textAt] ?? "") }))
    .filter((c) => c.text !== "")
    .sort((a, b) => a.start - b.start);
  return { cues, ass: { head: head.trimEnd(), format, events } };
};

interface Json3Event {
  readonly tStartMs?: number;
  readonly dDurationMs?: number;
  readonly aAppend?: number;
  readonly segs?: ReadonlyArray<{ readonly utf8?: string } | null>;
}
// Undefined for text that isn't JSON; an event not in its form is left out.
const readJson3 = (text: string): ReadonlyArray<Cue> | undefined => {
  let events: unknown;
  try {
    events = (JSON.parse(text) as { readonly events?: unknown } | null)?.events;
  } catch {
    return undefined;
  }
  if (!Array.isArray(events)) return [];
  return (events as ReadonlyArray<Json3Event | null>).flatMap((e) => {
    if (e === null || e.aAppend === 1 || !Array.isArray(e.segs) || !Number.isFinite(e.tStartMs))
      return [];
    const start = e.tStartMs!;
    const body = (e.segs as NonNullable<Json3Event["segs"]>)
      .map((s) => (typeof s?.utf8 === "string" ? s.utf8 : ""))
      .join("")
      .trim();
    return body === ""
      ? []
      : [{ start, end: start + (Number.isFinite(e.dDurationMs) ? e.dDurationMs! : 0), text: body }];
  });
};

const attr = (tag: string, name: string): string | undefined =>
  new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1];

const xmlText = (inner: string): string => {
  const [tagged, rest] = upToLast(inner.replace(/<br\s*\/?>/gi, "\n"), ">");
  const styled = tagged.replace(/<span[^>]*>/gi, (tag) =>
    /tts:fontStyle="italic"/i.test(tag) ? "<i>" : tag,
  );
  return decode(keepBasic(styled + rest))
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .trim();
};

// Each `<p …>…</p>` of an XML track: its attributes and what it holds.
const paragraphs = (text: string): ReadonlyArray<{ readonly a: string; readonly inner: string }> =>
  text
    .split("</p>")
    .slice(0, -1)
    .flatMap((part) => {
      const open = /<p\b([^>]*)>/.exec(upToLast(part, ">")[0]);
      return open === null ? [] : [{ a: open[1]!, inner: part.slice(open.index + open[0].length) }];
    });

const readSrv3 = (text: string): ReadonlyArray<Cue> =>
  paragraphs(text).flatMap(({ a, inner }) => {
    const t = Number(attr(a, "t"));
    const d = Number(attr(a, "d") ?? 0);
    const body = xmlText(inner);
    return Number.isFinite(t) && body !== "" ? [{ start: t, end: t + d, text: body }] : [];
  });

// TTML's times: a clock time, frames as 30 per second, or an offset in
// hours, minutes, seconds, milliseconds or ticks.
const ttmlTime = (t: string | undefined, tickRate: number): number | undefined => {
  if (t === undefined) return undefined;
  const offset = /^([\d.]+)(h|m|s|ms|t)$/.exec(t.trim());
  if (offset !== null) {
    const n = Number(offset[1]);
    const unit = offset[2];
    return unit === "h"
      ? n * 3_600_000
      : unit === "m"
        ? n * 60_000
        : unit === "s"
          ? n * 1000
          : unit === "ms"
            ? n
            : (n / tickRate) * 1000;
  }
  const frames = /^(\d+):(\d{2}):(\d{2}):(\d+)$/.exec(t.trim());
  if (frames !== null)
    return (
      ((Number(frames[1]) * 60 + Number(frames[2])) * 60 + Number(frames[3])) * 1000 +
      (Number(frames[4]) * 1000) / 30
    );
  return clock(t);
};
const readTtml = (text: string): ReadonlyArray<Cue> => {
  const tickRate = Number(
    attr(/<tt\b[^>]*>/.exec(upToLast(text, ">")[0])?.[0] ?? "", "ttp:tickRate") ?? 10_000_000,
  );
  return paragraphs(text).flatMap(({ a, inner }) => {
    const start = ttmlTime(attr(a, "begin"), tickRate);
    const dur = ttmlTime(attr(a, "dur"), tickRate);
    const end =
      ttmlTime(attr(a, "end"), tickRate) ??
      (start === undefined || dur === undefined ? undefined : start + dur);
    const body = xmlText(inner);
    return start === undefined || end === undefined || body === ""
      ? []
      : [{ start, end, text: body }];
  });
};

// A served file's cues; undefined for a bitmap track, which no text
// format can carry, or a JSON3 file that isn't JSON.
export const readSubtitles = (served: Served, text: string): Parsed | undefined => {
  switch (served) {
    case "bitmap":
      return undefined;
    case "ass":
      return readAss(text);
    case "json3": {
      const cues = readJson3(text);
      return cues === undefined ? undefined : { cues };
    }
    case "srv3":
      return { cues: readSrv3(text) };
    case "ttml":
      return { cues: readTtml(text) };
    case "vtt":
    case "srt":
      return { cues: readCueBlocks(text, served) };
  }
};

// ---- automatic captions

const plain = (line: string): string => line.replace(/<\/?[ibu]>/g, "").trim();
// Whether a cue's text shows anything once its markup and any invisible
// characters (zero-width, soft hyphens, direction marks) are gone.
const shows = (text: string): boolean =>
  plain(text)
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .trim() !== "";

const shownLines = (c: Cue) => c.text.split("\n").filter((l) => plain(l) !== "");
// The most lines of a cue looked for in the next one, far past what captions show.
const ROLLED = 20;
// How many of a cue's first lines the one before it ended with.
const shownAgain = (own: ReadonlyArray<string>, previous: ReadonlyArray<string>): number => {
  for (let n = Math.min(own.length, previous.length, ROLLED); n > 0; n--) {
    const tail = previous.slice(previous.length - n).map(plain);
    if (own.slice(0, n).every((l, i) => plain(l) === tail[i])) return n;
  }
  return 0;
};
/**
 * Whether cues are rolling captions: at least a third begin with what the one
 * before ended with and go on with a line of their own, which a person's
 * rarely do.  A sign drawn frame by frame repeats and never goes on.
 */
export const rolls = (cues: ReadonlyArray<Cue>): boolean => {
  const shown = [...cues].sort((a, b) => a.start - b.start).map(shownLines);
  const on = shown.filter((own, i) => {
    const again = i === 0 ? 0 : shownAgain(own, shown[i - 1]!);
    return again > 0 && again < own.length;
  });
  return cues.length > 2 && on.length >= cues.length / 3;
};
// Rolling automatic captions, as YouTube's are, show each line again in
// the next cue below the one that follows it, with a few milliseconds'
// cue repeating the last: each line is kept once, in the cue where it
// first appears, a cue that adds nothing stretching the one before it.
// Then no cue runs over the next one's start.
export const dedupeRolling = (cues: ReadonlyArray<Cue>): ReadonlyArray<Cue> => {
  const out: Array<{ start: number; end: number; lines: Array<string> }> = [];
  let previous: ReadonlyArray<string> = [];
  for (const c of [...cues].sort((a, b) => a.start - b.start)) {
    const own = shownLines(c);
    const added = own.slice(shownAgain(own, previous));
    previous = own;
    const last = out.at(-1);
    if (added.length === 0) {
      if (last !== undefined) last.end = Math.max(last.end, c.end);
      continue;
    }
    out.push({ start: c.start, end: c.end, lines: added });
  }
  return fixOverlaps(out.map((c) => ({ start: c.start, end: c.end, text: c.lines.join("\n") })));
};

// Each cue ends no later than the next starts; a cue left empty goes.
export const fixOverlaps = (cues: ReadonlyArray<Cue>): ReadonlyArray<Cue> => {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  return sorted.flatMap((c, i) => {
    const next = sorted[i + 1];
    const end = next !== undefined && next.start < c.end ? next.start : c.end;
    return end > c.start ? [{ ...c, end }] : [];
  });
};

// ---- writing

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, "0");
const stamp = (ms: number, sep: "," | "."): string => {
  const t = Math.max(0, Math.round(ms));
  return `${pad(t / 3_600_000)}:${pad((t / 60_000) % 60)}:${pad((t / 1000) % 60)}${sep}${pad(t % 1000, 3)}`;
};
const assStamp = (ms: number): string => {
  const t = Math.max(0, Math.round(ms / 10));
  return `${Math.floor(t / 360_000)}:${pad((t / 6000) % 60)}:${pad((t / 100) % 60)}.${pad(t % 100)}`;
};

const vttText = (t: string): string =>
  t
    .replace(/&/g, "&amp;")
    .replace(/<(?!\/?[ibu]>)/g, "&lt;")
    .replace(/(?<!<\/?[ibu])>/g, "&gt;")
    .replace(/\n{2,}/g, "\n");

const assHead = [
  "[Script Info]",
  "ScriptType: v4.00+",
  "PlayResX: 384",
  "PlayResY: 288",
  "WrapStyle: 0",
  "ScaledBorderAndShadow: yes",
  "",
  "[V4+ Styles]",
  "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
  "Style: Default,Arial,16,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1",
].join("\n");
const assFormat = "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text";
const assEventText = (t: string): string =>
  t
    .replace(/<([ibu])>/g, "{\\$11}")
    .replace(/<\/([ibu])>/g, "{\\$10}")
    .replace(/\n/g, "\\N");

// `[mm:ss.xx]`, its minutes past 59 as they are: players read no hours, and
// some no third decimal.
const lrcStamp = (hundredths: number): string =>
  `[${pad(hundredths / 6000)}:${pad((hundredths / 100) % 60)}.${pad(hundredths % 100)}]`;
// How long no words are sung before an LRC file says so.  A shorter pause
// leaves the last line up, as players show each empty stamp as a blank line.
const LRC_PAUSE_MS = 2000;
// LRC as most players read it: one line for each time, since of two at
// one time many show only the last, and no square brackets in the words,
// which some take for a tag.  A line lasts until the next, so an empty one
// marks where the words pause, and the end of the last.
const writeLrc = (cues: ReadonlyArray<Cue>): string => {
  const out: Array<{ at: number; end: number; words: string }> = [];
  for (const c of [...cues].sort((a, b) => a.start - b.start)) {
    const words = plain(
      c.text
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l !== "")
        .join(" "),
    )
      .replace(/\[/g, "(")
      .replace(/\]/g, ")");
    if (!shows(words)) continue;
    const at = Math.max(0, Math.round(c.start / 10));
    const last = out.at(-1);
    if (last?.at === at) {
      last.words += ` ${words}`;
      last.end = Math.max(last.end, c.end);
    } else out.push({ at, end: Math.max(c.end, last?.end ?? 0), words });
  }
  return out
    .flatMap((l, i) => {
      const next = out[i + 1];
      const end = Math.round(l.end / 10);
      // Never at the line's own time, where it would blank it.
      const pauses = end > l.at && (next === undefined || next.at * 10 - l.end >= LRC_PAUSE_MS);
      return [`${lrcStamp(l.at)}${l.words}\n`, ...(pauses ? [`${lrcStamp(end)}\n`] : [])];
    })
    .join("");
};

export const writeSubtitles = (format: SubtitleFormat, cues: ReadonlyArray<Cue>): string => {
  switch (format) {
    case "srt":
      return cues
        .map(
          (c, i) =>
            `${i + 1}\n${stamp(c.start, ",")} --> ${stamp(c.end, ",")}\n${c.text.replace(/\n{2,}/g, "\n")}\n`,
        )
        .join("\n");
    case "vtt":
      return [
        "WEBVTT",
        "",
        ...cues.map((c) => `${stamp(c.start, ".")} --> ${stamp(c.end, ".")}\n${vttText(c.text)}\n`),
      ].join("\n");
    case "ass":
      return [
        assHead,
        "",
        "[Events]",
        assFormat,
        ...cues.map(
          (c) =>
            `Dialogue: 0,${assStamp(c.start)},${assStamp(c.end)},Default,,0,0,0,,${assEventText(c.text)}`,
        ),
        "",
      ].join("\n");
    case "lrc":
      return writeLrc(cues);
  }
};

// An ASS file written again with its own styles, its events moved as the
// media is cut.
// `words`: whether a Dialogue event that shows any text is left.
const writeAss = (
  ass: Ass,
  kept: ReadonlyArray<Kept> | undefined,
): { readonly text: string; readonly words: boolean } => {
  const s = ass.format.indexOf("Start");
  const e = ass.format.indexOf("End");
  const said = ass.format.indexOf("Text");
  const events = ass.events.flatMap((ev) => {
    const span = mapSpan(kept, ev.start, ev.end);
    if (span === undefined) return [];
    const fields = ev.fields.map((f, i) =>
      i === s ? assStamp(span.start) : i === e ? assStamp(span.end) : f,
    );
    return [
      {
        kind: ev.kind,
        line: `${ev.kind}: ${fields.join(",")}`,
        shows: ev.kind === "Dialogue" && shows(assText(ev.fields[said] ?? "")),
      },
    ];
  });
  return {
    text: [
      ass.head,
      "",
      "[Events]",
      `Format: ${ass.format.join(", ")}`,
      ...events.map((ev) => ev.line),
      "",
    ].join("\n"),
    words: events.some((ev) => ev.shows),
  };
};

// Cues moved as the media is cut, those cut whole dropped.
export const cutCues = (
  cues: ReadonlyArray<Cue>,
  kept: ReadonlyArray<Kept> | undefined,
): ReadonlyArray<Cue> =>
  kept === undefined
    ? cues
    : cues.flatMap((c) => {
        const span = mapSpan(kept, c.start, c.end);
        return span === undefined ? [] : [{ ...span, text: c.text }];
      });

// A served subtitle file as `format`: an automatic track de-duplicated,
// every track cut as the media is.  `stylesDropped` when an ASS track's
// styles were dropped on the way.  `words`: whether any line is left to
// show, which a file with none, such as one cue of a space or of markup
// alone, or every cue cut out, lacks: such a track shows nothing, and
// FFmpeg can't read one of no cues at all.  Undefined for a bitmap track or
// a file `readSubtitles` can't read.
export const convertSubtitles = (
  served: Served,
  text: string,
  format: SubtitleFormat,
  options: { readonly automatic: boolean; readonly kept?: ReadonlyArray<Kept> | undefined },
):
  | { readonly text: string; readonly stylesDropped: boolean; readonly words: boolean }
  | undefined => {
  const parsed = readSubtitles(served, text);
  if (parsed === undefined) return undefined;
  if (format === "ass" && parsed.ass !== undefined)
    return { ...writeAss(parsed.ass, options.kept), stylesDropped: false };
  const cues = cutCues(options.automatic ? dedupeRolling(parsed.cues) : parsed.cues, options.kept);
  return {
    text: writeSubtitles(format, cues),
    stylesDropped: parsed.ass !== undefined,
    words: cues.some((c) => shows(c.text)),
  };
};

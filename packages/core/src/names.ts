// Library's file names (ARCHITECTURE.md, Library, "Library owns every file
// name"): one function fits a rendered name to every OS and to the volume
// it lands on, for `plan`, `begin`, later edits and delivery.  The planner
// renders the `names.<level>` templates into segments; this module makes
// them safe and short enough.  Pure: the volume's learned limit and the
// platform come in.
//
// The rules, in order: a field's runs of white space are one space, with none
// at its ends, except in a name a person typed, and its text loses what no
// file name holds on Windows, on every OS (`@arroxy/contract/base`,
// `isIllegalNameChar`), and the characters that turn its direction, which can
// disguise an ending; a level whose fields are all missing is dropped,
// literal text included; a missing field's separators collapse into the run
// before it, brackets the template wrote that it left empty go (a field's own
// text keeps its brackets), and each level is trimmed of separators at both
// ends.  Each component then fits 255 bytes and 255 UTF-16 units, or the
// volume's lower learned limit, the stem keeping 32 of them for suffixes and
// a clash number; the whole path fits the platform's limit with 32 more, and
// the work folder keeps 40 for engines' temporary names.  When it doesn't
// fit, fields shorten in the order `fit` gives, longest first within each
// step; the cut comes before trimming, and a Windows device name is checked
// on the part before the first dot.  An id is cut last, only for a name that
// fits no other way, such as a video's whose id is its long file name again:
// it keeps its start and ends in `~` and a hash of the whole id, so two ids
// that start alike stay two names.  Nothing reads such an id back: Library
// knows its files by their records.
//
// A new result whose name an earlier result of the same item already takes
// gets the label the planner renders for what sets it apart (` - H.264`),
// and the numbered name only when nothing does, so media servers group it
// as a version of the same item.

import { createHash } from "node:crypto";
import * as path from "node:path";
import { isDeviceName, isIllegalNameChar } from "@arroxy/contract/base";
import type { NameFieldName } from "@arroxy/contract/values";
import { endingAmongTools, savedEnding, withoutTurns } from "@arroxy/engine/files";

// One piece of a rendered name: literal text, where `/` separates levels,
// or a field's text.  A field is present, missing (its text empty) or
// unknown (waiting on the offer, its text empty).  Which fields shorten,
// and how far, is `fit`'s rule, by field.
export type Segment =
  | { readonly text: string; readonly field?: undefined }
  | {
      readonly text: string;
      readonly field: NameFieldName;
      readonly state: "present" | "missing" | "unknown";
      // The name a person typed for the file, which shortens as far as it
      // must, where a site's title keeps enough to tell it by.
      readonly typed?: true;
    };

export interface FitTo {
  readonly folder: string; // absolute: the folder the name goes under
  readonly platform: NodeJS.Platform; // the core's, whose whole-path limit applies
  readonly nameLimit?: number; // bytes: the volume's learned limit, below 255
  readonly work?: string; // the task's work folder, which must keep room for engines' names
  // The name is a folder, a split into chapters' files below it, which keep
  // `CHAPTER_ROOM` more of the whole path.
  readonly split?: true;
}

export type Fitted =
  | {
      readonly _tag: "fits";
      readonly dirs: ReadonlyArray<string>; // folders under `folder`
      readonly stem: string; // the file name without suffix or extension
      readonly shortened: boolean; // a field or the name was cut to fit
    }
  // Even the shortest rendering can't fit: `path_too_long`.
  | { readonly _tag: "too_long" };

// What a stem keeps for its suffixes (`.en-US.srt`, `-thumb.jpg`, ` (2)`).
export const SUFFIX_ROOM = 32;
// What a stem that is a folder keeps for the file of a split's chapter below
// it: `/`, the chapter's number and ` - ` (six at most), a short title and
// the extension.
export const CHAPTER_ROOM = 1 + 6 + 24 + 5;
// What a work folder keeps for engines' temporary names.
export const WORK_ROOM = 40;
const COMPONENT = 255;
const TITLE_FLOOR = 40;

const bytes = (s: string) => Buffer.byteLength(s);
// Whole paths, NUL excluded: MAX_PATH on Windows counts UTF-16 units,
// PATH_MAX elsewhere counts bytes.
export const pathLimit = (platform: NodeJS.Platform) =>
  platform === "win32" ? 259 : platform === "darwin" ? 1023 : 4095;
const pathUsed = (p: string, platform: NodeJS.Platform) =>
  platform === "win32" ? p.length : bytes(p);
const pathFits = (p: string, platform: NodeJS.Platform, room: number) =>
  pathUsed(p, platform) + room <= pathLimit(platform);
// The room a path of `dir` leaves a file below it (after `/`), in the bytes
// `chapterName` counts (UTF-16 units on Windows, which bytes never undercount).
export const roomBelow = (dir: string, platform: NodeJS.Platform) =>
  pathLimit(platform) - pathUsed(dir, platform) - 1;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const split = (s: string) => Array.from(graphemes.segment(s), (g) => g.segment);

const sep = "[ \\-_.,]";
const trimSeps = (s: string) => s.replace(new RegExp(`^${sep}+|${sep}+$`, "g"), "");
const leadingSeps = new RegExp(`^${sep}+`);
const endsInSep = new RegExp(`${sep}$`);
const emptyBrackets = new RegExp(`(${sep}*)[(\\[{]${sep}*[)\\]}](${sep}*)`, "g");

// What no file name holds on Windows: its reserved characters and control
// characters.  `/` is among them: in a field's text it never makes a folder.
const illegal = (c: string) => c === "/" || isIllegalNameChar(c);
const clean = (s: string) =>
  [...withoutTurns(s).normalize("NFC")].map((c) => (illegal(c) ? "_" : c)).join("");

// The longest prefix of `g` within both limits, by running sums, so a cut
// costs one pass whatever the length.
const within = (g: ReadonlyArray<string>, maxBytes: number, maxUnits: number) => {
  let b = 0;
  let u = 0;
  let n = 0;
  for (; n < g.length; n++) {
    b += bytes(g[n]!);
    u += g[n]!.length;
    if (b > maxBytes || u > maxUnits) break;
  }
  return g.slice(0, n).join("");
};

// Cuts `s` at a grapheme boundary until it fits, then trims what Windows
// can't end a name with, in that order; a device name gets a leading `_`.
const cut = (s: string, maxBytes: number, maxUnits: number) => {
  const out = trimSeps(within(split(s), maxBytes, maxUnits));
  if (!isDeviceName(out)) return out;
  return within(split(`_${out}`), maxBytes, maxUnits).replace(new RegExp(`${sep}+$`), "");
};

interface Tok {
  readonly literal: boolean;
  readonly field?: NameFieldName;
  readonly typed?: true;
  // What follows an id once it is cut (`idTail`).
  readonly tail?: string;
  graphemes: ReadonlyArray<string>;
  keep: number; // how many of its graphemes the rendering takes
}

// The ids, which are cut last, with a tail.
const ids: ReadonlySet<NameFieldName> = new Set(["id", "list_id"]);
// Of the id as the site gives it, as two may differ only in what `clean`
// replaces.  Hex, since names clash whatever their case; 48 bits.
const ID_TAIL = 1 + 12;
const idTail = (id: string) =>
  `~${createHash("sha256").update(id).digest("hex")}`.slice(0, ID_TAIL);

// The marks `clean` takes out may stand between two spaces, so they go first.
const oneSpaced = (text: string) =>
  withoutTurns(text.replace(/\s+/g, " ")).replace(/ +/g, " ").trim();

const levelsOf = (segments: ReadonlyArray<Segment>): Array<Array<Tok>> => {
  const levels: Array<Array<Tok>> = [[]];
  for (const s of segments) {
    if (s.field === undefined) {
      s.text.split("/").forEach((part, n) => {
        if (n > 0) levels.push([]);
        const g = split(clean(part));
        if (g.length > 0) levels.at(-1)!.push({ literal: true, graphemes: g, keep: g.length });
      });
      continue;
    }
    // An unknown field fits as a missing one: the shortest it can be.
    const text = s.typed === true ? s.text : oneSpaced(s.text);
    const g = s.state === "present" ? split(clean(text)) : [];
    levels.at(-1)!.push({
      literal: false,
      field: s.field,
      ...(s.typed === undefined ? {} : { typed: s.typed }),
      ...(ids.has(s.field) ? { tail: idTail(s.text) } : {}),
      graphemes: g,
      keep: g.length,
    });
  }
  return levels;
};

// A shortened field ends with no space, as a whole one does.
const textOf = (t: Tok) =>
  t.keep === t.graphemes.length
    ? t.graphemes.join("")
    : t.graphemes.slice(0, t.keep).join("").trimEnd() + (t.tail ?? "");

// One level's text, or undefined when every field in it is missing.
const renderLevel = (toks: ReadonlyArray<Tok>): string | undefined => {
  const fields = toks.filter((t) => !t.literal);
  if (fields.length > 0 && fields.every((t) => t.keep === 0)) return undefined;
  let out = "";
  // Per UTF-16 unit of `out`: whether the template wrote it.
  const literal: Array<boolean> = [];
  let gap = false;
  for (const t of toks) {
    let s = textOf(t);
    if (!t.literal && s === "") {
      gap = true;
      continue;
    }
    if (gap && t.literal && (out === "" || endsInSep.test(out))) s = s.replace(leadingSeps, "");
    gap = false;
    out += s;
    for (let i = 0; i < s.length; i++) literal.push(t.literal);
  }
  emptyBrackets.lastIndex = 0;
  for (let m = emptyBrackets.exec(out); m !== null; m = emptyBrackets.exec(out)) {
    const [whole, before = "", after = ""] = m;
    const open = m.index + before.length;
    const close = m.index + whole.length - after.length - 1;
    if (!literal[open] || !literal[close]) {
      emptyBrackets.lastIndex = m.index + 1;
      continue;
    }
    const [keep, from] = after.length > before.length ? [after, close + 1] : [before, m.index];
    out = out.slice(0, m.index) + keep + out.slice(m.index + whole.length);
    literal.splice(m.index, whole.length, ...literal.slice(from, from + keep.length));
    emptyBrackets.lastIndex = 0;
  }
  return trimSeps(out);
};

// Fields a name never shortens: the numbers and dates that order a library.
const uncut: ReadonlySet<NameFieldName> = new Set([
  "place",
  "track",
  "season",
  "episode",
  "year",
  "date",
]);
// A shortened field keeps at least this many characters, or all it has.
const FIELD_FLOOR = 12;

// What a minimum counts: UTF-16 units, or bytes on a volume whose learned
// name limit is below 255 bytes, such as eCryptfs's 143, where a CJK title
// at 40 characters could fill the whole name.
type Measure = (s: string) => number;
const units: Measure = (s) => s.length;

// How many of a field's graphemes fit in `n` of `measure`: whole
// graphemes only, and beside its tail where it has one and is cut.
const keepWithin = (t: Tok, n: number, measure: Measure) => {
  let used = t.tail === undefined || measure(t.graphemes.join("")) <= n ? 0 : measure(t.tail);
  let k = 0;
  for (; k < t.graphemes.length; k++) {
    used += measure(t.graphemes[k]!);
    if (used > n) break;
  }
  return k;
};

// Shortens `toks` as little as `ok` allows: every one keeps at most `cap`
// of `measure`, never less than its floor (and never nothing) nor more than
// it keeps now, with the largest `cap` that satisfies `ok` found by
// bisection, so a field's whole excess goes in one step and the longest
// fields even out.  Leaves them at their floors when even that doesn't
// satisfy `ok`.
const shrink = (
  toks: ReadonlyArray<Tok>,
  floor: number,
  measure: Measure,
  ok: () => boolean,
): void => {
  if (toks.length === 0 || ok()) return;
  const from = toks.map((t) => t.keep);
  const least = toks.map((t, i) => Math.min(from[i]!, Math.max(1, keepWithin(t, floor, measure))));
  const set = (cap: number) =>
    toks.forEach(
      (t, i) => (t.keep = Math.min(from[i]!, Math.max(least[i]!, keepWithin(t, cap, measure)))),
    );
  let lo = 0; // at the floors
  let hi = Math.max(...toks.map((t) => measure(t.graphemes.join("")))); // as it is, not ok
  set(lo);
  if (!ok()) return;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    set(mid);
    if (ok()) lo = mid;
    else hi = mid;
  }
  set(lo);
};

// Fits a rendered name under `to.folder`.  When it doesn't fit, the file
// level shortens first, its optional fields each down to 12 characters,
// then its title down to 40; then the folders' optional fields down to 12,
// and the folders' titles down to 40; last, the ids, the file's first, each
// down to 12 and its tail.  A name a person typed shortens as far as it
// must.  Those minimums count bytes on a volume with a learned limit.
// Numbers and dates never shorten, and no field shortens to nothing: what
// can't fit that way is too long.
export const fit = (segments: ReadonlyArray<Segment>, to: FitTo): Fitted => {
  if (to.work !== undefined && !pathFits(to.work + path.sep, to.platform, WORK_ROOM))
    return { _tag: "too_long" };
  const limit = Math.min(COMPONENT, to.nameLimit ?? COMPONENT);
  const measure = to.nameLimit === undefined ? units : bytes;
  const levels = levelsOf(segments);
  const last = levels.length - 1;
  const room = (i: number) => (i === last ? SUFFIX_ROOM : 0);
  const textAt = (i: number) => {
    const text = renderLevel(levels[i]!);
    return i === last && (text === undefined || text === "") ? "untitled" : text;
  };
  const over = (i: number) => {
    const text = textAt(i);
    return (
      text !== undefined && (bytes(text) > limit - room(i) || text.length > COMPONENT - room(i))
    );
  };
  const comps = () =>
    levels.flatMap((_, i) => {
      const text = textAt(i);
      return text === undefined || text === "" ? [] : [{ text, level: i }];
    });
  const finish = () =>
    comps().map((c) => cut(c.text, limit - room(c.level), COMPONENT - room(c.level)) || "_");
  const below = SUFFIX_ROOM + (to.split === true ? CHAPTER_ROOM : 0);
  const pathOk = () => pathFits(path.join(to.folder, ...finish()), to.platform, below);
  const allOk = () => levels.every((_, i) => !over(i)) && pathOk();

  const fieldsOf = (i: number, pick: (f: NameFieldName) => boolean) =>
    levels[i]!.filter((t) => t.field !== undefined && pick(t.field) && t.keep > 0);
  const optional = (f: NameFieldName) => f !== "title" && !ids.has(f) && !uncut.has(f);
  const folders = [...levels.keys()].filter((i) => i !== last);
  // Each phase: the fields it shortens, at one level, and their floor.
  const phases = [
    { level: last, toks: fieldsOf(last, optional), floor: FIELD_FLOOR },
    {
      level: last,
      toks: fieldsOf(last, (f) => f === "title"),
      floor: levels[last]!.some((t) => t.typed) ? 1 : TITLE_FLOOR,
    },
    ...folders.map((i) => ({ level: i, toks: fieldsOf(i, optional), floor: FIELD_FLOOR })),
    ...folders.map((i) => ({
      level: i,
      toks: fieldsOf(i, (f) => f === "title"),
      floor: TITLE_FLOOR,
    })),
    ...[last, ...folders].map((i) => ({
      level: i,
      toks: fieldsOf(i, (f) => ids.has(f)),
      floor: FIELD_FLOOR + ID_TAIL,
    })),
  ];
  const lengths = levels.flat().map((t) => t.keep);
  // Each component on its own, then the whole path.
  for (const i of levels.keys())
    for (const p of phases) if (p.level === i) shrink(p.toks, p.floor, measure, () => !over(i));
  for (const p of phases) shrink(p.toks, p.floor, measure, allOk);
  if (!allOk()) return { _tag: "too_long" };
  const final = finish();
  return {
    _tag: "fits",
    dirs: final.slice(0, -1),
    stem: final.at(-1)!,
    shortened: levels.flat().some((t, n) => t.keep < lengths[n]!),
  };
};

// Fits a list's levels under `to.folder` as folders only, such as a show's
// folder before any episode is placed in it: fitted over a one-character
// file below them, so the path keeps room for at least that file and no
// level of theirs is shortened as a file name would be.
export const fitFolders = (
  segments: ReadonlyArray<Segment>,
  to: FitTo,
):
  | { readonly _tag: "fits"; readonly dirs: ReadonlyArray<string> }
  | { readonly _tag: "too_long" } => {
  const f = fit([...segments, { text: "/" }, { text: "x" }], to);
  return f._tag === "fits" ? { _tag: "fits", dirs: f.dirs } : f;
};

// How two names compare for a clash: case-insensitively, after NFC.
export const clashKey = (name: string) => name.normalize("NFC").toLowerCase();

// A picture codec as a file name labels it, the way media servers read a
// version's label (`Title - H.264.mp4`); none for a codec it can't name.
export const codecLabels: Readonly<Record<string, string>> = {
  h264: "H.264",
  hevc: "H.265",
  vp9: "VP9",
  av1: "AV1",
  vp8: "VP8",
};

// The stem a clash numbers: `stem (2)`, within the room the stem kept.
export const numbered = (stem: string, n: number) => (n === 1 ? stem : `${stem} (${n})`);

// A plain stem as one title segment: the name a delivery falls back to
// when the rendered one can't fit.
export const titleOnly = (stem: string): ReadonlyArray<Segment> => [
  { text: stem, field: "title", state: "present" },
];

// The endings a download's main files have: what Arroxy makes, and what a
// site serves as an image or a document.
const endings: ReadonlySet<string> = new Set(
  (
    "mp4 m4v mov mkv webm ogv m4a mp3 opus ogg flac wav jpg jpeg jpe png gif webp avif heic " +
    "bmp jxl cbz zip pdf epub srt vtt ass lrc"
  ).split(" "),
);
// No file name comes near it, and a longer text costs only time.
const TYPED_MAX = 1000;
// The name a person typed for one file, as the one field of its level: its
// text less one ending such a file has, or `own`, a link's own file's, since
// the file gets its own, whose container only delivery knows for sure; and
// whether making it safe
// changes it.  None when nothing of it is left, which is the pattern's name.
export const typedName = (
  text: string,
  own?: string,
): { readonly text: string; readonly cleaned: boolean } | undefined => {
  const given = text.slice(0, TYPED_MAX).normalize("NFC").trim();
  const typed = withoutTurns(given).trim();
  const dot = typed.lastIndexOf(".");
  const lower = typed.toLowerCase();
  const written = (
    own === undefined || own === "" ? [] : [savedEnding(own), endingAmongTools(own), own]
  ).find((e) => lower.endsWith(`.${e.toLowerCase()}`));
  const name =
    written !== undefined
      ? typed.slice(0, -written.length - 1).trimEnd()
      : dot >= 0 && endings.has(lower.slice(dot + 1))
        ? typed.slice(0, dot).trimEnd()
        : typed;
  const safe = cut(clean(name), Infinity, Infinity);
  return safe === "" ? undefined : { text: name, cleaned: safe !== name || typed !== given };
};

// `name` with what follows its last `/` replaced by `stem`: the folders the
// pattern makes stay.
export const nameAs = (name: ReadonlyArray<Segment>, stem: string): ReadonlyArray<Segment> => {
  const last = name.findLastIndex((s) => s.field === undefined && s.text.includes("/"));
  const at = name[last]?.text.lastIndexOf("/") ?? -1;
  return [
    ...name.slice(0, Math.max(0, last)),
    ...(last < 0 ? [] : [{ text: name[last]!.text.slice(0, at + 1) }]),
    { text: stem, field: "title", state: "present", typed: true },
  ];
};

/**
 * A name a stranger gave, such as a torrent's file, changed only where a computer
 * couldn't hold it or would be fooled by it: what Windows refuses, signs that turn
 * the text, an ending that makes a file a shortcut.  At most `max` bytes long, its
 * ending kept; from `n` 2 on, numbered.  A folder's has no ending.
 */
export const givenName = (
  text: string,
  o: { readonly max?: number; readonly n?: number; readonly folder?: true } = {},
): string => {
  const safe = clean(text).replace(/^\s+|[\s.]+$/gu, "") || "_";
  const own = o.folder === true ? undefined : /(?<=[^.])\.([^.\s]{1,16})$/u.exec(safe);
  const ending = own == null ? "" : `.${savedEnding(own[1]!)}`;
  const mark = o.n === undefined || o.n < 2 ? "" : ` (${o.n})`;
  const room = Math.min(o.max ?? COMPONENT, COMPONENT) - bytes(ending) - bytes(mark) - 1;
  const stem = within(split(own == null ? safe : safe.slice(0, own.index)), room, room);
  const kept = stem.replace(/[\s.]+$/u, "") || "_";
  // What the cut left at the end may be such an ending, too.
  const left = o.folder === true || own != null ? undefined : /\.([^.\s]{1,16})$/u.exec(kept);
  const safely =
    left == null || savedEnding(left[1]!) === left[1]
      ? kept
      : `${kept.slice(0, left.index)}_${left[1]}`;
  // A Mac reads `._film.mkv` on some drives as what it knows of `film.mkv` beside it, such as
  // the app that opens that, so no stranger gives one.
  const whole = `${safely}${mark}${ending}`.replace(/^\._/u, "_");
  return isDeviceName(whole) ? `_${whole}` : whole;
};

// A chapter's file name, inside the folder named after its result's stem:
// its number, zero-padded to the width of the last (two digits at least),
// ` - ` and its title, made safe as a field's text is and cut to fit
// `maxBytes` with its extension; the number alone when no title fits.
export const chapterName = (
  chapter: { readonly number: number; readonly of: number; readonly title: string },
  ext: string,
  maxBytes: number,
): string => {
  const nn = String(chapter.number).padStart(Math.max(2, String(chapter.of).length), "0");
  const room = Math.min(maxBytes, COMPONENT) - bytes(`${nn} - ${ext}`);
  const title = room <= 0 ? "" : cut(clean(oneSpaced(chapter.title)), room, room);
  return title === "" ? `${nn}${ext}` : `${nn} - ${title}${ext}`;
};

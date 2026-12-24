// Arroxy's media vocabulary, shared by every engine: part ids and codec
// names.  Part ids are stored keys Library compares to judge having
// (ARCHITECTURE.md, Library, "A result has a kind"), so every downloader
// builds the same id for the same part, and a release never changes one.

import type { AudioCodec, PartKind, VideoCodec } from "./values.ts";

// A language tag as a part id holds it: BCP 47, lower-cased, `und` when
// the site doesn't say.
export const languageTag = (lang: string | undefined): string => {
  const t = (lang ?? "").trim().toLowerCase().replace(/_/g, "-");
  return /^[a-z]{2,3}(-[a-z0-9]{1,8})*$/.test(t) ? t : "und";
};

// ISO 639-1 codes replaced by newer ones, which sites still serve: YouTube
// lists Hebrew as `iw`.
const renamed: Readonly<Record<string, string>> = {
  in: "id",
  iw: "he",
  ji: "yi",
  jw: "jv",
  mo: "ro",
};
// Codes in use side by side for what people ask for as one language: YouTube
// lists Norwegian Bokmål as `no` and Filipino as `fil`, where computers and
// Arroxy's language list say `nb` and `tl`.
const alike: Readonly<Record<string, string>> = { nb: "no", tl: "fil" };
const withPrimary = (tag: string, codes: Readonly<Record<string, string>>) =>
  tag.replace(/^[^-]+/, (p) => codes[p] ?? p);

// A tag with its language's current code, as a part's `language` holds it
// (`iw-IL` is `he-il`).  Part ids keep the site's own: they are stored keys.
export const languageNow = (tag: string): string => withPrimary(languageTag(tag), renamed);

// What a tag is compared by, never shown: one spelling for each language,
// whichever of its codes the tag has.
export const languageKey = (tag: string): string => withPrimary(languageNow(tag), alike);

// Whether a tag asked for takes one served: a base code takes every region
// and script of its language (`pt` takes `pt-br`), a fuller tag itself alone.
export const takesLanguage = (asked: string, served: string): boolean => {
  const a = languageKey(asked);
  const s = languageKey(served);
  return a === s || (!a.includes("-") && s.startsWith(`${a}-`));
};

// `picture`; `sound:<lang>`; `subtitle:<lang>`; `image:<n>`, `document:<n>`
// and `file:<n>`, numbered from 1 in the item's own order.
export const partId = (
  kind: PartKind,
  by?: { readonly language?: string; readonly n?: number },
): string => {
  switch (kind) {
    case "picture":
      return "picture";
    case "sound":
    case "subtitle":
      return `${kind}:${languageTag(by?.language)}`;
    case "image":
    case "document":
    case "file":
      return `${kind}:${by?.n ?? 1}`;
  }
};

export const kindOfPart = (id: string): PartKind | undefined => {
  const k = id.split(":")[0];
  return k === "picture" ||
    k === "sound" ||
    k === "image" ||
    k === "document" ||
    k === "file" ||
    k === "subtitle"
    ? k
    : undefined;
};

// A tool's codec name, such as yt-dlp's `avc1.64001F` or ffprobe's `h264`,
// in Arroxy's vocabulary; absent for "none" or nothing.
export const videoCodec = (name: string | undefined): VideoCodec | undefined => {
  const n = (name ?? "").toLowerCase();
  if (n === "" || n === "none") return undefined;
  if (/^(avc|h264|h\.264)/.test(n)) return "h264";
  if (/^(hev|hvc|h265|h\.265|hevc)/.test(n)) return "hevc";
  if (/^(vp09|vp9)/.test(n)) return "vp9";
  if (/^(av01|av1)/.test(n)) return "av1";
  if (/^(vp08|vp8)/.test(n)) return "vp8";
  return "other";
};

export const audioCodec = (name: string | undefined): AudioCodec | undefined => {
  const n = (name ?? "").toLowerCase();
  if (n === "" || n === "none") return undefined;
  if (/^(mp3|mp4a\.40\.34|mp4a\.6b)/.test(n)) return "mp3";
  if (/^(mp4a|aac)/.test(n)) return "aac";
  if (n.startsWith("opus")) return "opus";
  if (n.startsWith("flac")) return "flac";
  if (n.startsWith("vorbis")) return "vorbis";
  if (n.startsWith("alac")) return "alac";
  if (/^(ec-3|eac3|e-ac-3)/.test(n)) return "eac3";
  if (/^(ac-3|ac3)/.test(n)) return "ac3";
  if (n.startsWith("pcm")) return "pcm";
  return "other";
};

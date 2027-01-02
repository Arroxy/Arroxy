// Values in Arroxy's terms: what a choice or a setting can be set to, an
// input, catalog fields and outputs.  Never an engine's option name
// (ARCHITECTURE.md, Choices, profiles and settings, "A profile holds typed
// choices").  Every struct a user writes is a `vstruct` or `vtagged`, so a
// client keeps and writes back the keys a newer core added (codec.ts).

import { Schema, SchemaIssue } from "effect";
import { takesNote, type Why, why as whyOf } from "./takes.ts";
import { textSettingMessages, textSettings } from "./texts.ts";
import {
  ByteRate,
  Bytes,
  Count,
  Day,
  Duration,
  FormatId,
  Instant,
  isIllegalNameChar,
  Offset,
  PartId,
  Path,
  Pause,
  Port,
  ProfileKey,
  ResultId,
  Revision,
  SearchKey,
  Tallied,
} from "./base.ts";
import {
  annotate,
  anyOf,
  arr,
  checked,
  enumOf,
  phrasesOf,
  lit,
  oneOf,
  opt,
  optDescribed,
  reqDescribed,
  vstruct,
  vtagged,
  Yes,
  type In,
  OwnText,
  SiteText,
} from "./codec.ts";

export const LibraryType = annotate(
  enumOf(
    "LibraryType",
    {
      general: "Anything; the fallback",
      channels: "A creator's videos, by channel",
      music: "Artists, albums and tracks",
      podcasts: "Shows and episodes of audio",
      shows: "Series, seasons and episodes",
      films: "One film per folder",
      courses: "Lessons in order",
      manga: "Series and chapters of images",
      books: "Books and audiobooks",
      pictures: "Images, by gallery or creator",
      files: "A link's own file, such as a disk image or an app, under its own name",
    },
    {
      general: "General",
      channels: "Channels",
      music: "Music",
      podcasts: "Podcasts",
      shows: "Shows",
      films: "Films",
      courses: "Courses",
      manga: "Manga",
      books: "Books",
      pictures: "Pictures",
      files: "Files",
    },
  ),
  { identifier: "LibraryType" },
);

/** What the Library sorts its things under, each under one: by library type, and one for anything by what its files are. */
export const Chip = enumOf("Chip", {
  videos: "Videos",
  music: "Music",
  podcasts: "Podcasts",
  shows: "Shows",
  films: "Films",
  courses: "Courses",
  books: "Books and manga",
  pictures: "Pictures",
  documents: "Documents",
  files: "Files",
});
export type Chip = typeof Chip.strict.Type;
/** Where the Library shows a thing it has files of (GLOSSARY.md, Library). */
export const Shown = enumOf("Shown", {
  entry: "By itself, as an entry of the Library",
  inside: "Inside a list that is in the Library",
  taken_out: "Taken out by the person",
  inside_taken_out: "Inside a list the person took out",
});
export type Shown = typeof Shown.strict.Type;

/**
 * Why a global shortcut can't take keys, since it takes them from every
 * app; `hotkeyRefusal` (writes.ts) says which keys each one
 * covers. The schema refuses what every OS refuses; the core refuses
 * `screenshot` and `altGr` for its own OS, as the `hotkey_os_keys`
 * problem. The window words each in its own catalog, with the keys as its
 * OS shows them.
 */
export const HotkeyRefusal = phrasesOf("HotkeyRefusal", {
  typing: "typing needs keys with Shift or nothing",
  primaryAlone: "other apps use Cmd or Ctrl with one key for their own commands",
  altAlone: "Alt or Option without Cmd or Ctrl types characters or opens menus",
  redo: "other apps redo with Cmd or Ctrl, Shift and Z",
  screenshot: "macOS takes screenshots with Cmd, Shift and 3, 4 or 5",
  reopenTab: "browsers reopen a closed tab with Cmd or Ctrl, Shift and T",
  plainPaste: "other apps paste as plain text with Cmd or Ctrl, Shift and V",
  altGr: "Ctrl and Alt together type characters on Windows, as AltGr",
});
export type HotkeyRefusal = In<typeof HotkeyRefusal>;

export const Kind = annotate(
  enumOf(
    "Kind",
    {
      as_served: "Everything: video, sound, images or a file, as the link has them",
      video: "Video: picture and sound",
      audio: "Audio only: the sound, as an audio file",
      picture: "Video without sound: the picture alone",
      images: "Images: a post's images",
      documents: "Documents: a book's or a post's files",
      files: "Files: a disk image, an app, an archive or any other file, as it is",
      subtitles: "Subtitles only: the subtitles, no video",
      transcript: "A transcript: text of what's said, from the site's captions",
    },
    {
      as_served: "media",
      video: "video",
      audio: "sound",
      picture: "picture",
      images: "image",
      documents: "document",
      files: "file",
      subtitles: "subtitle",
      transcript: "sound",
    },
  ),
  { identifier: "Kind" },
);

// `min` at most `max`, checked by the core.
const ordered = (lo: string, hi: string) =>
  Schema.makeFilter(
    (r: { readonly [k: string]: unknown }) => {
      const a = r[lo],
        b = r[hi];
      return (
        typeof a !== typeof b || a === undefined || (a as number | string) <= (b as number | string)
      );
    },
    takesNote("ordered", { low: lo, high: hi }),
  );
const Range = <S extends Schema.Top>(s: S) =>
  checked(
    vstruct({ min: optDescribed(s, "At least this"), max: optDescribed(s, "At most this") }),
    ordered("min", "max") as never,
  );

// ---- One choice per field (ARCHITECTURE.md, Choices, profiles and
// settings, "Kind is what the main output is"): a layer that sets one field
// never replaces another layer's value of a different field.

// A cap's absence: the best the offer has.
// What a question's options say where the core makes them from the offer
// (core planner, `optionsOf`), and the values they share with the schemas
// below.  `{height}` and `{frameRate}` are put in.
export const optionMessages = {
  height: "{height}p",
  frameRate: "{frameRate} fps",
  anyCap: "No cap: the best available",
  soundAuto: "The add's language when served, else the original",
  soundSingle: "The original track",
  soundAll: "Every track",
  subtitlesAuto: "The add's language when served, else the one spoken",
  subtitlesSpoken: "The language spoken",
  subtitleTrack: "{language}",
  subtitleTrackAutomatic: "{language}, made automatically",
} as const;
const AnyCap = lit("AnyCap", "any", optionMessages.anyCap);
// The quality rule's fields.  What a rule can't get is met by the closest
// stream, never a failure.
export const HeightCap = anyOf([Count, AnyCap]);
export const FrameRateCap = anyOf([Count, AnyCap]);
export const Hdr = enumOf("Hdr", {
  auto: "SDR when an SDR stream of the same height is offered, else HDR",
  prefer: "HDR when offered",
  avoid: "SDR, even at a lower height; HDR only when nothing else serves",
});
// Arroxy's themes: the colours a window takes.  The colours themselves are
// the clients' (packages/client/src/themes.ts).
export const ThemeId = enumOf("ThemeId", {
  arroxy: "Arroxy",
  aurora: "Aurora",
  graphite: "Graphite",
  ocean: "Ocean",
  forest: "Forest",
  lavender: "Lavender",
  rose: "Rose",
  sand: "Sand",
});
export type ThemeId = In<typeof ThemeId>;
// How far words and lines stand out from the page.
export const Contrast = enumOf("Contrast", {
  softest: "Softest",
  softer: "Softer",
  standard: "Standard",
  stronger: "Stronger",
  strongest: "Strongest",
});
export type Contrast = In<typeof Contrast>;
// How much light and blur a window is made of, from flat to all of it.
export const Glass = enumOf("Glass", {
  off: "Off",
  soft: "Soft",
  medium: "Medium",
  maximum: "Maximum",
});
export type Glass = In<typeof Glass>;
// What body text measures, in pixels at 100% zoom; every other size keeps its share of it.
export const TextSize = Schema.Int.check(
  Schema.isBetween({ minimum: 11, maximum: 24 }, takesNote("text_size", { min: 11, max: 24 })),
);
// An accent of the user's own, by its hue on OKLCH's wheel, from teal through
// blue and violet to rose.  Red, amber and green aren't on it: they mean
// failed, needs you and done.
export const AccentHue = Schema.Int.check(
  Schema.isBetween({ minimum: 195, maximum: 345 }, takesNote("accent_hue", { min: 195, max: 345 })),
);
// Which codec to pick from what the site serves, a preference that never
// converts by itself; `convert.missing` converts the picture to it where
// the site serves another.
export const CodecPreference = enumOf("CodecPreference", {
  any: "Whatever the best format is",
  av1: "Prefer AV1, the smallest",
  vp9: "Prefer VP9",
  h264: "Prefer H.264, which plays everywhere",
  h265: "Prefer H.265",
});
// The shape of the cover inside an audio file: as the site serves it, or
// cropped square to the middle, as music and podcast players show a cover.
export const CoverShape = enumOf("CoverShape", {
  served: "As served",
  square: "Square, cropped to the middle",
});
// Even loudness: off, ReplayGain track tags players even the sound out by,
// or the sound itself adjusted to the same level where it is converted anyway.
export const EvenLoudness = enumOf("EvenLoudness", {
  off: "Off",
  tags: "Tags only: players even it out",
  adjust: "Adjust the sound when converting it",
});
// How good a converted picture looks, and how long it may take, in words
// each encoder maps to its own numbers on the core's computer.
export const ConvertQuality = enumOf("ConvertQuality", {
  auto: "Looks the same as the download",
  higher: "Higher: a larger file",
  smaller: "Smaller files: some loss you can see",
});
export const ConvertSpeed = enumOf("ConvertSpeed", {
  auto: "Balanced",
  faster: "Faster: a larger file",
  slower: "Slower: a smaller file",
});
// A format's codecs, as the core names them for every downloader.
export const VideoCodec = phrasesOf("VideoCodec", {
  h264: "H.264 (AVC)",
  hevc: "H.265 (HEVC)",
  vp9: "VP9",
  av1: "AV1",
  vp8: "VP8",
  other: "another codec",
});
// The codecs Convert makes a picture in.
export const ConvertTarget = phrasesOf("ConvertTarget", {
  h264: "H.264 (AVC)",
  hevc: "H.265 (HEVC)",
  av1: "AV1",
});
// An encoder Convert may run, by FFmpeg's name for it: the processor's for
// each codec, and the graphics cards' it may have.  Its message is its name
// for people.
export const EncoderId = enumOf("EncoderId", {
  libx264: "Processor, H.264 (x264)",
  libx265: "Processor, H.265 (x265)",
  libsvtav1: "Processor, AV1 (SVT-AV1)",
  h264_videotoolbox: "Apple graphics card, H.264",
  hevc_videotoolbox: "Apple graphics card, H.265",
  h264_nvenc: "NVIDIA graphics card, H.264",
  hevc_nvenc: "NVIDIA graphics card, H.265",
  av1_nvenc: "NVIDIA graphics card, AV1",
  h264_qsv: "Intel graphics card, H.264",
  hevc_qsv: "Intel graphics card, H.265",
  av1_qsv: "Intel graphics card, AV1",
  h264_amf: "AMD graphics card, H.264",
  hevc_amf: "AMD graphics card, H.265",
  av1_amf: "AMD graphics card, AV1",
});
// What each Conversion quality and speed word means on one encoder of the
// core's computer, where the user changed Arroxy's numbers: its quality
// scale's number per quality word, its preset per speed word.  A word left
// out, or an encoder with no row, takes Arroxy's.
const ConvertNumbers = vstruct({
  higher: opt(Schema.Finite),
  auto: opt(Schema.Finite),
  smaller: opt(Schema.Finite),
});
const ConvertPresets = vstruct({
  faster: opt(OwnText),
  auto: opt(OwnText),
  slower: opt(OwnText),
});
export const EncoderNumbers = arr(
  vstruct({ encoder: EncoderId, quality: opt(ConvertNumbers), speed: opt(ConvertPresets) }),
);
export const AudioCodec = enumOf("AudioCodec", {
  aac: "AAC",
  opus: "Opus",
  mp3: "MP3",
  flac: "FLAC",
  vorbis: "Vorbis",
  alac: "ALAC",
  ac3: "Dolby Digital (AC-3)",
  eac3: "Dolby Digital Plus (E-AC-3)",
  pcm: "PCM",
  other: "Another codec",
});
export const SoundQuality = enumOf("SoundQuality", {
  best: "The best sound",
  smallest: "The smallest file",
  lossless: "Lossless when offered",
});
export const Channels = enumOf("Channels", {
  auto: "Whatever the best sound is",
  stereo: "Stereo when offered",
  surround: "Surround when offered",
});
export const AiUpscaled = enumOf("AiUpscaled", {
  avoid: "Never an AI-upscaled stream while another serves",
  allow: "An AI-upscaled stream may be picked",
});
// Labels a client only shows, as the site marks a format: on an
// offer's format and on what a client was shown of a picked one.  Absent
// means not marked, or a downloader that can't tell.  They never decide a
// pick.
export const FormatLabels = {
  segmented: opt(Yes), // streamed in pieces (HLS, DASH), not one file
  // Only the whole of it can be fetched, never a part of it: a part of an
  // item is made from formats that have an index of their pieces.
  noPart: opt(
    enumOf("FormatNoPart", {
      no_index: "A single file with no index to find the bytes of a time in",
      unsupported: "Its protocol or downloader doesn't fetch a part",
    }),
  ),
  enhancedBitrate: opt(Yes), // the site's premium copy, such as YouTube Premium's
  flaw: opt(
    enumOf("FormatFlaw", {
      damaged: "The site marks it damaged",
      watermarked: "Carries the site's watermark",
    }),
  ),
  spatialAudio: opt(Yes),
} as const;
// Exact formats, for one item: what an add or a task takes.  Each pick
// names a format, the parts it is taken for, and what the client was shown
// of it, so a pick whose id a fresh offer no longer has is matched by the
// height, frame rate and codec seen, then by the rule it implies; the
// labels seen only break a tie between copies that match that
// (ranking.ts, `closest`).  Parts no pick names fall to the rule.  Saving
// a task's choices as a profile turns exact formats into the rule that
// picks them.
export const Seen = vstruct({
  height: opt(Count),
  frameRate: opt(Schema.Finite),
  codec: opt(SiteText),
  language: opt(SiteText),
  bitrate: opt(Count),
  ...FormatLabels,
});
export const ExactFormats = annotate(
  arr(vstruct({ format: FormatId, parts: arr(PartId), seen: opt(Seen) })),
  { identifier: "ExactFormats" },
);

// The file format of each kind of main output; one a part can't go into by
// stream copy is a conversion for sound, and is replaced for a picture,
// which Arroxy re-encodes only for Convert or an exact cut.  `auto`, like
// unset, may be replaced for embedding, and is MP4 for H.264 with Convert;
// a concrete value stays and embedding adapts.
export const VideoContainer = enumOf("VideoContainer", {
  auto: "What the streams copy into best",
  mp4: "MP4",
  mkv: "Matroska",
  webm: "WebM",
});
export const AudioContainer = enumOf("AudioContainer", {
  auto: "The sound's own format",
  m4a: "M4A (AAC)",
  mp3: "MP3",
  opus: "Opus",
  flac: "FLAC",
  wav: "WAV",
});
export const ImagesContainer = enumOf("ImagesContainer", {
  auto: "As served",
  cbz: "A comic book archive",
});
export const DocumentsContainer = enumOf("DocumentsContainer", {
  auto: "As served",
  pdf: "PDF",
  epub: "EPUB",
});

// Which sound tracks a video or audio output takes, when an item has several.
// Of `selected`, a base code (`pt`) takes every region's track, and a full tag
// (`pt-BR`) that region's alone, else one that names no region, else other
// regions', with a notice.
export const SoundTracks = oneOf([
  vtagged("auto", {}), // the add's language when served, the original otherwise
  vtagged("single", {}), // the original track
  vtagged("selected", { languages: arr(SiteText) }),
  vtagged("all", {}),
]);
// What a sound conversion makes, in kbit/s.
export const AudioBitrate = enumOf("AudioBitrate", {
  "128": "128 kbit/s",
  "192": "192 kbit/s",
  "256": "256 kbit/s",
  "320": "320 kbit/s",
});

// Subtitle tracks, as files (`extras.subtitles`), embedded (`embed.subtitles`)
// or as the main output (`kind: subtitles`), or as text alone
// (`extras.subtitleText`); `SubtitlesWhere` is what the three switches come to
// together.  A base code takes its regional
// variants; machine-translated tracks are never taken.  `auto` takes the
// add's language, else the one spoken, as `soundTracks` does; `spoken` always
// the one spoken.  Where nothing says which is spoken, neither takes a guess.
// A layer that sets it, or `subtitles.tracks`, turns subtitles on, as files,
// where no switch (those two or `extras.subtitleText`) is on already;
// but not where that layer or one above it sets a switch, which then holds
// as set, so `embed.subtitles` alone puts them inside and makes no files.
// An empty list takes none.
export const SubtitleLanguages = anyOf([
  arr(OwnText),
  lit("SubtitlesAuto", "auto", optionMessages.subtitlesAuto),
  lit("SubtitlesSpoken", "spoken", optionMessages.subtitlesSpoken),
]);
// Applied per language.
export const SubtitleSources = enumOf("SubtitleSources", {
  uploaded_first: "Uploaded, else automatic",
  both: "Uploaded and automatic",
  uploaded: "Uploaded only",
  automatic: "Automatic only",
});
// For files; embedding converts to what the container holds, which is never
// LRC, the lyrics file music players read.
export const SubtitleFormat = enumOf("SubtitleFormat", {
  srt: "SRT",
  vtt: "WebVTT",
  ass: "ASS",
  lrc: "LRC",
});
export const SubtitlesWhere = enumOf("SubtitlesWhere", {
  files: "As separate files",
  inside: "Inside the video",
  both: "Both",
  transcripts:
    "Only in Transcripts, the app's page that finds what videos say: their text to read and search, no file",
});
export const SubtitlePlace = enumOf("SubtitlePlace", {
  beside: "Beside the media",
  folder: "In a subtitles folder beside it",
});

// SponsorBlock, on the sites it covers; silent elsewhere.
export const SponsorBlockMode = enumOf("SponsorBlockMode", {
  off: "Off",
  mark: "Mark the segments as chapters",
  cut: "Cut the segments out",
});
export const SponsorBlockCategory = enumOf("SponsorBlockCategory", {
  sponsor: "Sponsors",
  intro: "Intros",
  outro: "Outros",
  selfpromo: "Self-promotion",
  music_offtopic: "Off-topic music",
  preview: "Previews",
  filler: "Filler",
});

// How every cut is made, a section's and SponsorBlock's segments':
// on keyframes, which copies the picture, or exactly, which re-encodes it
// where it must.
export const Cut = enumOf("Cut", {
  keyframes: "On keyframes, near the times asked",
  exact: "Exactly, re-encoding where it must",
});

// The fields a template may name.  The list fields read the nearest list on
// an entry's origin, whether or not it lands under that list's folder
// (ARCHITECTURE.md, Library types): absent for an item added alone.
const nameFieldMessages = {
  title: "The title",
  id: "The site's id",
  uploader: "The uploader",
  date: "The date",
  year: "The year",
  resolution: "The picture's resolution",
  site: "The site",
  category: "The site's category",
  artist: "The artist",
  album: "The album",
  track: "The track number",
  show: "The show",
  season: "The season",
  episode: "The episode",
  list: "The list's title",
  list_id: "The list's id at its site",
  place:
    "The entry's place in the list, or its date number (20260102, 20260102.2 for a day's second) on a list its site lists newest first",
} as const;
export const NameField = enumOf("NameField", nameFieldMessages);
export type NameFieldName = keyof typeof nameFieldMessages;
const nameFields: ReadonlySet<string> = new Set(Object.keys(nameFieldMessages));

// One piece of a parsed template: literal text, `/` included, or a field
// group, `{a|b:02}`, which renders the first of its fields present,
// zero-padded to `pad` digits when it is a number.
export type TemplatePiece =
  | { readonly text: string }
  | { readonly fields: ReadonlyArray<NameFieldName>; readonly pad?: number };

// Parses a name template: `{field}`, `{field:02}`, `{a|b}`, `{{` and `}}`
// for braces, literal text otherwise, `/` between levels.  Refused, with
// why: an unknown field, an unmatched brace, a character no file name
// holds, an empty level or one of dots alone, and, for the item's level
// (`file`), a file name (the last level) naming neither the title nor the
// id: a group names one only when it is the group's first field, since
// `{uploader|title}` renders the uploader whenever there is one.
export const parseTemplate = (
  t: string,
  file = true,
):
  | { readonly _tag: "ok"; readonly pieces: ReadonlyArray<TemplatePiece> }
  | { readonly _tag: "invalid"; readonly why: Why } => {
  const pieces: Array<TemplatePiece> = [];
  let text = "";
  const bad = (why: Why) => ({ _tag: "invalid", why }) as const;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if ((c === "{" || c === "}") && t[i + 1] === c) {
      text += c;
      i++;
      continue;
    }
    if (c === "}") return bad(whyOf("template_unmatched_close"));
    if (c !== "{") {
      if (isIllegalNameChar(c))
        return bad(whyOf("template_illegal_character", { character: JSON.stringify(c) }));
      text += c;
      continue;
    }
    const end = t.indexOf("}", i);
    if (end < 0) return bad(whyOf("template_unmatched_open"));
    const body = t.slice(i + 1, end);
    const [names = "", spec, ...more] = body.split(":");
    if (more.length > 0 || (spec !== undefined && !/^0[1-9]$/.test(spec)))
      return bad(whyOf("template_padding", { part: `{${body}}` }));
    const fields = names.split("|");
    for (const f of fields)
      if (!nameFields.has(f))
        return bad(whyOf("template_no_field", { part: `{${body}}`, field: f }));
    if (text !== "") pieces.push({ text });
    text = "";
    pieces.push({
      fields: fields as Array<NameFieldName>,
      ...(spec === undefined ? {} : { pad: Number(spec) }),
    });
    i = end;
  }
  if (text !== "") pieces.push({ text });
  // Levels, split at each literal `/`.
  const levels: Array<Array<TemplatePiece>> = [[]];
  for (const p of pieces) {
    if ("fields" in p) {
      levels.at(-1)!.push(p);
      continue;
    }
    p.text.split("/").forEach((part, n) => {
      if (n > 0) levels.push([]);
      if (part !== "") levels.at(-1)!.push({ text: part });
    });
  }
  for (const l of levels)
    if (l.every((p) => "text" in p && /^[. ]*$/.test(p.text)))
      return bad(whyOf("template_empty_folder"));
  if (
    file &&
    !levels.at(-1)!.some((p) => "fields" in p && (p.fields[0] === "title" || p.fields[0] === "id"))
  )
    return bad(whyOf("template_no_title_or_id"));
  return { _tag: "ok", pieces };
};

// A name template in Arroxy's field vocabulary: `{field}`, `{field:02}`,
// `{a|b}` (the first present), `{{` and `}}` for braces, `/` for folders.
// `ItemNameTemplate`, the item's level, must name the title or the id.
const fieldList = [...nameFields].join(", ");
// Refused with `parseTemplate`'s reason, a code in the problem (decode.ts, `x-why`).
const refusedFor = (r: ReturnType<typeof parseTemplate>) =>
  r._tag === "ok"
    ? true
    : new SchemaIssue.InvalidValue({ message: r.why.message, "x-why": r.why } as never);
export const NameTemplate = OwnText.check(
  Schema.makeFilter(
    (t: string) => refusedFor(parseTemplate(t, false)),
    takesNote("name_template", { fields: fieldList }),
  ),
);
export const ItemNameTemplate = OwnText.check(
  Schema.makeFilter(
    (t: string) => refusedFor(parseTemplate(t)),
    takesNote("item_name_template", { fields: fieldList }),
  ),
);

/**
 * One download's own file name, as a person types it: `text` is never read as
 * a template, so `{title}` is those seven characters, nor as a word a choice
 * takes, so a file may be called `ask`. It replaces what the pattern gives
 * after its last `/`, so the folders the pattern makes stay. The core makes
 * it safe and short as it does any name, drops an ending the file has anyway,
 * and numbers it past a file already there; the plan's `names` say what
 * became of it. Text with nothing left, such as an empty one, means the
 * pattern's name, so none is refused.
 */
export const FileName = vstruct({ text: OwnText });

// ---- Entry filters (ARCHITECTURE.md, Lists, "Each entry filter is an
// ordinary choice").  The key is the choice's name in every layer, patch
// and question.
export const filterFields = {
  // item fields
  "filter.title": vstruct({ matches: opt(arr(OwnText)), excludes: opt(arr(OwnText)) }),
  "filter.duration": Range(Offset),
  "filter.date": checked(
    vstruct({
      after: optDescribed(Day, "From this day, included"),
      before: optDescribed(Day, "Up to this day, included"),
    }),
    ordered("after", "before") as never,
  ),
  "filter.views": Range(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0, takesNote("count")))),
  "filter.live": enumOf("LiveFilter", {
    include: "Keep live entries too",
    exclude: "Turn live entries away",
    only: "Keep only live entries",
  }),
  // file fields
  "filter.media": arr(
    enumOf("MediaFilter", {
      video: "Videos",
      audio: "Audio",
      image: "Images",
      document: "Documents",
    }),
  ),
  "filter.size": Range(Bytes),
  "filter.language": arr(OwnText),
  // An entry's position in the listing as it stands, counted from the
  // list's top: "51 to 100".  Applied at the site where the downloader can.
  "filter.position": Range(Count),
  // list fields: what kind of list a nested list is.  A tab is its own
  // kind; `releases` also takes the albums of a releases shelf, `playlists`
  // the playlists a list holds, `channels` the channels it holds, such as a
  // search's.
  "filter.tab": arr(
    enumOf("TabFilter", {
      videos: "Videos",
      shorts: "Shorts",
      streams: "Past live streams",
      podcasts: "Podcasts",
      playlists: "Playlists",
      releases: "Releases",
      channels: "Channels",
    }),
  ),
} as const;

// One stretch of the media: a part copy, never had.  It has a length: an
// end comes after its start, which is the beginning when absent.
export const Section = checked(
  vstruct({
    from: optDescribed(Offset, "Where it starts"),
    to: optDescribed(Offset, "Where it ends"),
  }),
  Schema.makeFilter(
    (r: { readonly from?: number; readonly to?: number }) =>
      r.to === undefined || r.to > (r.from ?? 0),
    takesNote("part_end_after_start"),
  ) as never,
);
// A recording's end and a seeding limit are what the user set; End
// recording and Stop seeding are intents on the task (writes.ts, `stop`),
// which leave them as they are.
export const LiveEnd = Instant;
// Tagged, so a limit a newer core adds reads as unknown, never as no limit.
export const SeedLimit = oneOf([
  vtagged("ratio", {
    ratio: Schema.Finite.check(Schema.isGreaterThan(0, takesNote("number_above_zero"))),
  }),
  vtagged("seeded", { seeded: Duration }),
]);
export const Duplicates = enumOf("Duplicates", {
  skip_present: "Skip what is present or offline",
  skip_ever_had: "Skip what was ever had, deleted included",
  again: "Download again",
});
export const ItemOrList = enumOf("ItemOrList", {
  item: "The item the link names",
  list: "The list it is in",
});
export const HowMany = anyOf([Count, lit("All", "all", "All of them")]);
// The order a list's kept entries take their turns in; never their numbers.
export const Order = enumOf("Order", {
  list: "List order",
  reversed: "Reversed: the list's last entries first",
});
// What a list is, from its link or its listing, so every client names it
// alike.  `uploads` is a channel's uploads, `tab` one of a channel's tabs,
// `feed` a podcast's or a site's feed.
export const ListKind = annotate(
  enumOf(
    "ListKind",
    {
      playlist: "A playlist",
      album: "An album",
      mix: "A Mix: different at each listing",
      uploads: "A channel's uploads",
      liked: "Liked videos",
      watch_later: "Watch later",
      channel: "A channel",
      tab: "One of a channel's tabs",
      search: "Search results",
      show: "A show, or one of its seasons",
      feed: "A podcast's or a site's feed",
      gallery: "A gallery",
      post: "A post",
    },
    {
      playlist: "playlist",
      album: "album",
      mix: "Mix",
      uploads: "channel",
      liked: "liked videos",
      watch_later: "list of videos to watch later",
      channel: "channel",
      tab: "channel",
      search: "search results",
      show: "show",
      feed: "feed",
      gallery: "gallery",
      post: "post",
    },
  ),
  { identifier: "ListKind" },
);
/** The kinds of list as a person tells them apart in the Library: each `ListKind` is in one. */
export const ListGroup = annotate(
  enumOf("ListGroup", {
    playlist:
      "Playlists, and every list that is no album or channel, such as a course, a show, a Mix, Liked videos, Watch later or search results",
    album: "Albums",
    channel: "Channels, their uploads and their tabs",
  }),
  { identifier: "ListGroup" },
);
export type ListGroup = typeof ListGroup.strict.Type;
// What a list's entries are in the site's own word, which the site's rules
// set and clients only label: `items` when Arroxy can't tell.
export const EntryWord = annotate(
  enumOf("EntryWord", {
    videos: "Videos, as a YouTube playlist's",
    tracks: "Tracks, as an album's",
    posts: "Posts, as a gallery's",
    items: "Items: the site's word isn't known",
  }),
  { identifier: "EntryWord" },
);
// Which of a channel's tabs a list of kind `tab` is, as its listing says.
export const ListTab = annotate(
  enumOf("ListTab", {
    videos: "A channel's Videos tab",
    shorts: "A channel's Shorts tab",
    streams: "A channel's past live streams",
    podcasts: "A channel's Podcasts tab",
    releases: "A channel's Releases tab",
    playlists: "A channel's Playlists tab",
  }),
  { identifier: "ListTab" },
);
// Which entries: all, or `ask`.  An answer records entry decisions instead.
export const WhichEntries = enumOf("WhichEntries", { all: "Every entry the filters keep" });

export const SEARCH_WORDS_MAX = 200;
// Words to search for: 1 to 200 code points, words of non-whitespace
// separated by single spaces, none at either end.  `searchWordsOf` makes
// typed text so.
export const SearchWords = SiteText.check(
  Schema.isPattern(/^\S+(?: \S+)*$/, takesNote("search_words")),
  Schema.isMaxCodePoints(
    SEARCH_WORDS_MAX,
    takesNote("search_words_at_most_characters", { max: SEARCH_WORDS_MAX }),
  ),
);
/** Typed text as search words: trimmed, each run of whitespace one space. The one cleaning clients and the core share, so both name the same search. */
export const searchWordsOf = (text: string): string => text.trim().replace(/\s+/g, " ");

// A link, a file on the core's machine, or a result Arroxy already made: an
// add of a result is an action on that finished download, which the core
// sorts into a copy beside it or the result's own file remade
// (ARCHITECTURE.md, Library).  A result's `revision` is the one it was read
// at: the add is skipped `changed_since` once the result has moved past it,
// so an action that remakes the file in place, sent twice, remakes it once.
// A remake of a result while another remake of it hasn't ended is skipped
// `remake_underway` when its revision is current or none is given.
const taskInputs = [
  // `page`: the page the link was found on, which its download shows and
  // offers to open, and which no report carries.
  vtagged("link", { url: SiteText, page: opt(SiteText) }),
  vtagged("file", { path: Path }),
  vtagged("result", { id: ResultId, revision: opt(Revision) }),
] as const;
// What a task was made from: an add's input, a search as its search's link.
export const TaskInput = annotate(oneOf(taskInputs), { identifier: "TaskInput" });
// What an add takes: any of those, or words to search a site for.  `on`: the
// search's key; absent, the device's `searchOn`, or `namesOn` with `match`,
// which the add then stores, so what it searched never changes.  `match`: the words name one video or
// song, such as a line of a pasted list, so the core takes the first of the
// top results that fits them, and with none that does the top one, saying
// what to check (the notice `check_match`); `length`, how long the named one
// runs, where that is known.  Absent, the search keeps its top result.
export const Input = annotate(
  oneOf([
    ...taskInputs,
    vtagged("search", {
      on: opt(SearchKey),
      words: SearchWords,
      match: opt(vstruct({ length: opt(Duration) })),
    }),
  ]),
  { identifier: "Input" },
);

// What an item or a list is, in Arroxy's terms; grows only by addition.
// A podcast's show is `show`; `category` is the site's own.  `date` is the
// day the site got it, `releaseDate` the day it was released.  `songTitle`
// is the song the site names, which a music video's `title` says more than;
// a video that only plays a song may have one too.  These are the fields
// with one value, which a filter names and a group is counted by.
export const catalogFields = {
  title: SiteText,
  artist: SiteText,
  album: SiteText,
  track: Schema.Int,
  show: SiteText,
  season: Schema.Int,
  episode: Schema.Int,
  year: Schema.Int,
  date: Day,
  uploader: SiteText,
  category: SiteText,
  albumArtist: SiteText,
  releaseDate: Day,
  songTitle: SiteText,
  genre: SiteText,
} as const;
const catalogIs = {
  title: Schema.optionalKey(catalogFields.title),
  artist: Schema.optionalKey(catalogFields.artist),
  album: Schema.optionalKey(catalogFields.album),
  track: Schema.optionalKey(catalogFields.track),
  show: Schema.optionalKey(catalogFields.show),
  season: Schema.optionalKey(catalogFields.season),
  episode: Schema.optionalKey(catalogFields.episode),
  year: Schema.optionalKey(catalogFields.year),
  date: Schema.optionalKey(catalogFields.date),
  uploader: Schema.optionalKey(catalogFields.uploader),
  category: Schema.optionalKey(catalogFields.category),
  albumArtist: Schema.optionalKey(catalogFields.albumArtist),
  releaseDate: Schema.optionalKey(catalogFields.releaseDate),
  songTitle: Schema.optionalKey(catalogFields.songTitle),
  genre: Schema.optionalKey(catalogFields.genre),
} as const;
// `artists`: each artist by itself, only where the site lists several apart;
// one line that may name several is `artist` alone, never split.
export const Catalog = Schema.Struct({
  ...catalogIs,
  artists: Schema.optionalKey(Schema.Array(SiteText)),
}).annotate({ identifier: "Catalog" });
// The catalog fields an entries or items filter names, each matching exactly.
export const CatalogIs = Schema.Struct(catalogIs).annotate({ identifier: "CatalogIs" });
// The catalog fields a results filter names: a value matches exactly, and
// null matches an item that has no value for the field, which a group of
// results missing that field is narrowed by.
export const CatalogWhere = Schema.Struct({
  title: Schema.optionalKey(Schema.NullOr(catalogFields.title)),
  artist: Schema.optionalKey(Schema.NullOr(catalogFields.artist)),
  album: Schema.optionalKey(Schema.NullOr(catalogFields.album)),
  track: Schema.optionalKey(Schema.NullOr(catalogFields.track)),
  show: Schema.optionalKey(Schema.NullOr(catalogFields.show)),
  season: Schema.optionalKey(Schema.NullOr(catalogFields.season)),
  episode: Schema.optionalKey(Schema.NullOr(catalogFields.episode)),
  year: Schema.optionalKey(Schema.NullOr(catalogFields.year)),
  date: Schema.optionalKey(Schema.NullOr(catalogFields.date)),
  uploader: Schema.optionalKey(Schema.NullOr(catalogFields.uploader)),
  category: Schema.optionalKey(Schema.NullOr(catalogFields.category)),
  albumArtist: Schema.optionalKey(Schema.NullOr(catalogFields.albumArtist)),
  releaseDate: Schema.optionalKey(Schema.NullOr(catalogFields.releaseDate)),
  songTitle: Schema.optionalKey(Schema.NullOr(catalogFields.songTitle)),
  genre: Schema.optionalKey(Schema.NullOr(catalogFields.genre)),
}).annotate({ identifier: "CatalogWhere" });

// An output's words in a message are lowercase and some plural ("the
// subtitles"), so a message never starts with `{output}`, and nothing in it
// agrees with the output in number: no verb of its own, no "it" pointing
// back.
export const OutputCode = annotate(
  enumOf(
    "OutputCode",
    {
      media: "The main output's files",
      subtitles: "A subtitle track",
      thumbnail: "The thumbnail",
      description: "The description",
      metadata: "An NFO file for media servers",
      lyrics: "The song's lyrics, as LRC when they are timed",
      transcript: "A transcript",
      list_files: "A list's own files, such as tvshow.nfo or an album's cover",
      playlist: "A list's .m3u",
    },
    {
      media: "the download",
      subtitles: "the subtitles",
      thumbnail: "the thumbnail",
      description: "the description",
      metadata: "the info file",
      lyrics: "the lyrics",
      transcript: "the transcript",
      list_files: "the list's own files",
      playlist: "the playlist file",
    },
  ),
  { identifier: "OutputCode" },
);
// What sort of file a link leads straight to, by the file's name or by what its
// site says of it: a client shows it and never guesses it from the name.  A
// document's kind is `documents`, every other's `files`.
export const FileSort = annotate(
  enumOf("FileSort", {
    document: "Document",
    disk_image: "Disk image",
    app: "App",
    archive: "Archive",
    other: "File",
  }),
  { identifier: "FileSort" },
);
export const PartKind = enumOf("PartKind", {
  picture: "A video's picture",
  sound: "A sound track",
  image: "One image",
  document: "A document",
  file: "Any other file, such as a disk image or an app",
  subtitle: "A subtitle track",
});

// ---- Profiles.

// Arroxy's built-in profiles, each under the key `builtin.<code>`; the
// message is its name in English, shown while the user sets none.  A
// built-in sets only what defines it; 240p and 144p ship removed.
export const BuiltInCode = annotate(
  enumOf("BuiltInCode", {
    best: "Best quality",
    "2160p": "4K video",
    "1440p": "1440p video",
    "1080p": "1080p video",
    "720p": "720p video",
    "480p": "480p video",
    av1: "AV1 video",
    tv_1080p: "1080p for TVs",
    tv_720p: "720p for TVs",
    tv_480p: "480p for TVs",
    share: "For sharing",
    audio: "Audio only",
    subtitles: "Subtitles only",
    transcript: "Transcript",
    everything: "Everything",
    images: "Images",
    documents: "Documents",
    no_sound: "Video without sound",
    "240p": "240p video",
    "144p": "144p video",
  }),
  { identifier: "BuiltInCode" },
);
// The groups profiles start in, each under the key `builtin.<code>`, in
// the order they list before the user's own groups: the built-ins by what
// they make, the user's profiles in Yours.  The message is its name in
// English, shown while the user sets none.
export const StartingGroupCode = annotate(
  enumOf("StartingGroupCode", {
    video: "Video",
    tvs: "For TVs",
    other: "Other",
    yours: "Yours",
  }),
  { identifier: "StartingGroupCode" },
);
export const IconCode = annotate(
  enumOf("IconCode", {
    controls: "Controls",
    download: "Download",
    video: "Video",
    captions: "Captions",
    audio: "Audio",
    music: "Music",
    podcast: "Podcast",
    classes: "Classes",
    clip: "Clip",
    archive: "Archive",
    images: "Images",
    documents: "Documents",
  }),
  { identifier: "IconCode" },
);

// ---- Settings: the core's, global; a device's own preferences are its
// record's spec.  One typed value per key, so an edit item names its key
// and the schema checks its value (writes.ts, EditItem).
// In the order a client lists them: the best source first, Never last.
const modes = {
  auto: "The best source with a working sign-in",
  explore: "Explore, the desktop app's browser",
  file: "The cookies.txt file the `cookies_file` setting names, never rewritten",
  off: "Never signed in",
};
// What every site uses: never the local browser, which is read only for
// the sites the user picks it for.
export const GlobalSignInMode = enumOf("GlobalSignInMode", modes);
// What one site's sign-in picks, the local browser included.  A client words
// a value a newer core adds from the schema record's `enums`, which serves
// this enum (served.ts, `listedEnums`; the global one shares its messages).
export const SignInMode = enumOf("SignInMode", {
  auto: modes.auto,
  explore: modes.explore,
  file: modes.file,
  browser: "The local browser the `browser` setting names",
  extension: "The browser Arroxy's extension is in, for the sites turned on there",
  off: modes.off,
});
// When a download goes out signed in (ARCHITECTURE.md, Sign-ins): only when
// the site requires it, also when the site gives signed-in people a better
// file, or from the start.
export const SignInUse = enumOf("SignInUse", {
  needed: "Only when a site requires it",
  better: "Also for a better file",
  always: "For every download",
});
// What a signed-in account would get beyond what Arroxy got without one.
export const SignedInGives = enumOf("SignedInGives", {
  quality: "A higher quality",
  original: "The original file",
  files: "More of the post's files",
  formats: "More formats",
});
// How a subtitle track is stored, which decides what a container can hold:
// plain text, text with styles (ASS), or pictures (a disc's).
export const SubtitleKind = enumOf(
  "SubtitleKind",
  {
    text: "Plain text",
    styled: "Text with styles",
    bitmap: "Pictures",
  },
  { text: "text", styled: "styled", bitmap: "bitmap" },
);
// The route setting: directly, through the proxy at `url`, the address as
// the person typed it or as old Arroxy's settings carried it (the core's
// `readProxyAddress`, core/src/proxyAddress.ts, says what it means), or
// through whatever proxy this computer is set to use at each request
// (`system`).
export const Route = oneOf([
  vtagged("direct", {}),
  vtagged("proxy", { url: OwnText }),
  vtagged("system", {}),
]);
/**
 * How this computer is set to go out, as the core reads it for the `system`
 * route: directly, through the proxy at `url`, or through one set by a
 * script (PAC), which Arroxy can't follow and so goes out directly.
 */
export const ComputerProxy = oneOf([
  vtagged("direct", {}),
  vtagged("proxy", { url: OwnText }),
  vtagged("script", {}),
]);
/**
 * Why a proxy address can't be used: the core refuses saving one
 * (`route_address`), and holds what needs the network on one that came
 * over from old Arroxy (`proxy_unusable`).
 */
export const RouteAddressRefusal = phrasesOf("RouteAddressRefusal", {
  socks4: "SOCKS4 isn't supported",
  kind: "not a kind of proxy Arroxy uses",
  unreadable: "not an address",
});
export type RouteAddressRefusal = In<typeof RouteAddressRefusal>;
/**
 * A browser's name as its maker writes it, for a person's words, from the
 * `browser` setting's `name`, which is yt-dlp's id for it
 * (`--cookies-from-browser`, cookies.py's SUPPORTED_BROWSERS): the core's
 * notices name it so, and a client showing the setting does too.  An id
 * this doesn't know stays as it is.
 */
export const browserName = (id: string): string => browserNames[id] ?? id;
// The ids every code's `browser` param can carry, and the core's English for
// them; the client's catalogs name each under `browser` (`code.browser.<id>`).
export const browserNames: Readonly<Record<string, string>> = {
  brave: "Brave",
  chrome: "Chrome",
  chromium: "Chromium",
  edge: "Microsoft Edge",
  firefox: "Firefox",
  opera: "Opera",
  safari: "Safari",
  vivaldi: "Vivaldi",
  whale: "Naver Whale",
};
// A browser profile as yt-dlp takes it (`--cookies-from-browser
// <browser>:<profile>`, cookies.py): a folder name, one with no separator,
// or, with one, a folder, which must be absolute, as every path is.
const BrowserProfile = OwnText.check(
  Schema.makeFilter(
    (p: string) =>
      Schema.is(Path)(p) || (/^[^\\/]+$/.test(p) && p !== "." && p !== ".." && p.trim() !== ""),
    takesNote("profile_folder"),
  ),
);
export const Browser = vstruct({
  name: reqDescribed(
    OwnText,
    `The browser, as yt-dlp names it: ${Object.keys(browserNames).join(", ")}`,
  ),
  profile: optDescribed(
    BrowserProfile,
    "Its profile: a folder name, which yt-dlp looks for in each folder it keeps the browser's profiles in, or a folder; without one, the profile whose cookies changed last",
  ),
});
/**
 * Limits of a person's own at a site, each in place of Arroxy's: downloads at
 * once, the milliseconds from one look-up to the next, about, and look-ups an
 * hour, 0 for any number.
 */
export const SiteLimits = vstruct({
  atOnce: optDescribed(Count, "Downloads at once"),
  pause: optDescribed(Pause, "The pause from one look-up to the next, about"),
  hour: optDescribed(Tallied, "Look-ups an hour; 0: any number"),
});
/**
 * Whether `most` of one of these limits asks more of a site than `than` does:
 * more at once, a shorter pause, or more an hour, where 0 is any number.
 */
export const asksMoreOf = (
  which: "atOnce" | "pause" | "hour",
  most: number,
  than: number,
): boolean =>
  which === "pause"
    ? most < than
    : which === "hour"
      ? than !== 0 && (most === 0 || most > than)
      : most > than;
// Go easy on sites, which slowed every site by a factor until each had limits
// of its own.  Kept so that a script which still sets it hears where it went.
export const Gentle = anyOf([
  enumOf("GentleLevel", {
    off: "The site rules' own spacing",
    balanced: "Three times the site rules' spacing",
    careful: "Eight times the site rules' spacing",
  }),
  vtagged("custom", {
    factor: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1, takesNote("number_one_or_more"))),
  }),
]);
// For how long a download that fails the same way every time is tried
// (ARCHITECTURE.md, Failures, "A download that keeps failing gives up").
export const GiveUpAfter = enumOf("GiveUpAfter", {
  hour: "Stop after an hour of trying",
  day: "Stop after a day of trying",
  week: "Stop after a week of trying",
  never: "Keep trying until it works",
});
// Where a file of the Library's plays.
export const PlayIn = enumOf("PlayIn", {
  arroxy: "In Arroxy, from where you left it",
  player: "In your own player, the app this computer opens such files with",
});
// The one answer the setting `terms` takes.
export const Terms = enumOf("Terms", {
  understood: "You have read what Arroxy is for and what is up to you",
});
// Every level a library type names (ARCHITECTURE.md, Library types, "Each
// level a library type names"): the choice `names.<level>`, its value the
// level's name template.  Adding one is a contract change.
const levelMessages = {
  list: "The folder of the list an entry came from, in General; `/` makes folders within it",
  channel: "The channel's folder, in Channels",
  album: "The album's folder, in Music; `/` makes folders within it",
  show: "The show's folder, in Shows and Podcasts",
  season: "The season's folder, in Shows",
  course: "The course's folder, in Courses",
  series: "The series' folder, in Manga and Books",
  uploader: "The uploader's folder, in Pictures",
  item: "The item's file name; `/` makes folders under the list's",
} as const;
export type NameLevel = keyof typeof levelMessages;
/** Every level a library type can name, its folders' outermost first, the item's last. */
export const nameLevels = Object.keys(levelMessages) as ReadonlyArray<NameLevel>;
/** A level's name template's choice. */
export type NamesKey = `names.${NameLevel}`;
const namesMessages = Object.fromEntries(
  Object.entries(levelMessages).map(([l, m]) => [`names.${l}`, m]),
) as { readonly [L in NameLevel as `names.${L}`]: (typeof levelMessages)[L] };
const namesKeys: ReadonlySet<string> = new Set(Object.keys(namesMessages));
/** Whether a choice is a level's name template: a folder's or the item's file name. */
export const isNamesKey = (key: string): key is NamesKey => namesKeys.has(key);

// What each choice is, served with the schema (served.ts) so an agent with
// no docs can write a profile against the core it talks to.  A question
// asks its prompts in this order, so a switch, such as the kind, a section
// or SponsorBlock's mode, comes before every setting it switches.
export const choiceMessages = {
  libraryType:
    "What the user is building, such as music or shows; steers names, numbers and grouping",
  kind: "What the main output is and the parts it is made from",
  "quality.height":
    "The cap on a picture's size, the height of the smallest 16:9 frame that holds it (1920x804 is 1080, and cinema's 4096x2160 is 2160), or any",
  "quality.frameRate":
    "The frame rate cap, or any; the height goes first, so only `convert.missing` keeps to it everywhere; an action on a finished download leaves the rate as it is, and an edit of the download brings it down with `convert.missing` on",
  "quality.hdr": "HDR: auto, prefer or avoid",
  "quality.codec": "Which video codec to pick from what the site serves; never converts by itself",
  "convert.missing":
    "Convert the picture to the codec picked when the site doesn't serve it, and down to the frame rate cap when it serves none under it at the height picked; a cap alone keeps H.264, H.265 and AV1, and makes any other codec one of them; for H.264 the sound becomes AAC too",
  "convert.quality": "How good a converted picture looks, in words each encoder maps",
  "convert.speed": "How long a picture conversion may take for a smaller file",
  "quality.sound": "The sound: best, smallest or lossless",
  "quality.channels": "Stereo or surround",
  "quality.aiUpscaled": "Whether an AI-upscaled stream may be picked",
  "quality.formats": "Exact formats of one item",
  files: "Some of one item's parts: makes a part copy, never had",
  "section.range": "One stretch of the media: makes a part copy, never had",
  "container.video": "The file format of a video",
  "container.audio": "The file format of audio",
  "container.images": "How images are packed",
  "container.documents": "The file format of documents",
  soundTracks:
    "Which sound tracks: auto (the add's language, else the original), single, selected or all",
  audioBitrate: "The bitrate a sound conversion makes",
  "embed.subtitles":
    "Embed subtitles in the media file; set alone, no subtitle files are made beside it, and with extras.subtitles they go to both",
  "embed.showSubtitles":
    "Mark the first embedded subtitle track as default, so that most players show it by themselves; when off, no track is marked",
  "embed.chapters": "Embed the site's chapters in the media file",
  "embed.tags": "Embed tags in the media file",
  "embed.cover": "Embed the cover in the media file; WebM and WAV hold none",
  "cover.shape": "The shape of the cover inside an audio file: as served, or square",
  loudness:
    "Even loudness: off, ReplayGain tags players read, or the sound adjusted where it is converted anyway",
  "split.chapters":
    "One file per chapter, named and tagged by its title, in a folder named after the item",
  "split.keepWhole": "Also keep the whole file, beside the chapters' folder",
  "extras.subtitles":
    "Subtitles as files of their own; for files alone, set embed.subtitles to false too, as a profile may have it on",
  "extras.thumbnail": "The thumbnail, as JPEG",
  "extras.description": "The description, as text",
  "extras.nfo": "An NFO file for media servers",
  "extras.lyrics":
    "A song's lyrics, in a file beside it and in its tags; none for a part of one, one split into chapters or a podcast. Sends its title, artist and length to lrclib.net, so ask the person before turning it on",
  "extras.transcript": "A transcript: text of what's said, from the site's captions",
  "extras.subtitleText":
    "Subtitles only in Transcripts, the app's page that finds what videos say: their text to read and search, no file; set extras.subtitles and embed.subtitles to false too, as either puts them elsewhere",
  "extras.listFiles":
    "A list's own files, such as tvshow.nfo or an album's cover; only the library types music, podcasts and shows have any",
  "extras.playlist": "A list's .m3u",
  "subtitles.tracks":
    "Exactly these subtitle tracks of one item, in place of the languages and sources; turns subtitles on as subtitles.languages does",
  "subtitles.languages":
    "Which subtitle languages; auto: the add's language, else the one spoken; spoken: always the one spoken; setting it turns extras.subtitles on unless the same layer or one above sets it, embed.subtitles or extras.subtitleText; an empty list means none",
  "subtitles.sources": "Which subtitle sources, per language",
  "subtitles.format": "The subtitle files' format",
  "subtitles.place": "Where subtitle files go",
  "sponsorBlock.mode": "SponsorBlock: off, mark segments as chapters, or cut them out",
  "sponsorBlock.categories": "Which SponsorBlock categories",
  cut: "How a section, SponsorBlock's segments and a split into chapters are cut: on keyframes or exactly",
  ...namesMessages,
  fileName: "One download's own file name, in place of the name the pattern gives",
  folder: "Where results go, on the core's machine",
  itemOrList: "For a link that names both: the item or its list",
  entries: "Which of a list's entries: all, or ask",
  howMany:
    "How many of each list's entries the add keeps: a number, or all; under all, a list no one has seen yet keeps at most 1,000, and its Download the rest then asks the person's yes",
  order: "The order a list's kept entries download in: list order or reversed",
  duplicates: "What to do when the item already has a result of this kind",
  "filter.title": "Keep entries whose title matches, turn away those it excludes",
  "filter.duration": "Keep entries within this length; one whose length no site says stays",
  "filter.date": "Keep entries dated within these days; one whose date no site says stays",
  "filter.views": "Keep entries within this view count; one whose views no site says stays",
  "filter.live": "Live streams and recordings: include, exclude or only",
  "filter.media": "Keep only these kinds of an item's parts",
  "filter.size":
    "Keep items whose download is within this size, in bytes, a site's estimate included; one whose size no site says stays",
  "filter.language":
    "Of a playlist, a channel or a search that takes several results, keep entries with sound in these languages, and of their tracks only those; one whose language no site says stays. A link added by itself, a post's videos and a search's one result download whatever this says: soundTracks picks the sound of every download",
  "filter.position":
    "Keep entries whose position in the listing, as it stands now, lies in this range",
  "filter.tab":
    "Look through only these kinds of nested list: a channel's tabs, playlists, releases or channels",
  liveEnd: "When a live recording ends; End recording stops one early and leaves this as set",
  seedLimit:
    "When seeding stops: a ratio or a seeded time; Stop seeding stops early and leaves this as set",
} as const;
// A choice's key: what a list of choices, or a code's parameter naming one,
// takes.
export const ChoiceKey = enumOf("ChoiceKey", choiceMessages);

/** The kinds of link with a line of their own in the list of which profile a link gets, each a `ProfileFrom`. */
export const kindLines = ["music", "podcasts"] as const;
/** What a link may hold alone that has a line of its own there, each a `ProfileFrom`. */
export const onlyLines = ["pictures", "sound"] as const;
/** The setting that holds each of those lines. */
export const lineSettings = {
  music: "music_profile",
  podcasts: "podcasts_profile",
  pictures: "pictures_profile",
  sound: "sound_profile",
} as const;
// A line that picks a profile, and whether it does.
const LinkProfile = vstruct({ profile: ProfileKey, on: Schema.Boolean });

// Unset means Arroxy's own value: what the machine can take for a
// resource's slots, no speed limit, this computer's proxy.
export const settingFields = {
  load_limit: Count, // entries a list's walk or question takes at a time
  // Bytes per second for the running downloads together, one alone taking all
  // of it; link lookups and a download's thumbnail and subtitles don't count.
  speed_limit: ByteRate,
  route: Route, // for every site and Host's own downloads
  gentle: Gentle, // gone (`Gentle`)
  other_sites: SiteLimits, // of each site Arroxy has no numbers for
  give_up_after: GiveUpAfter,
  sign_in_mode: GlobalSignInMode, // each site's sign-in spec may pick its own
  // When a site's downloads go out signed in; each site's sign-in spec may
  // pick its own.
  sign_in_use: SignInUse,
  // The sign-in sources themselves, global: a site's mode picks among them,
  // and old Arroxy's cookies.txt or Browser setting imports here.
  cookies_file: Path,
  browser: Browser,
  "slots.network": Count,
  "slots.probe": Count,
  "slots.cpu": Count,
  "slots.gpu": Count,
  "slots.upload": Count,
  // Pieces of one file fetched at once, capped by the site rules.
  connections: Count,
  start_at_login: Schema.Boolean,
  // Remove finished downloads: while on, a download that ends done leaves the
  // list 5 s after it ends.  One that ended before it went on stays, and so
  // does one whose notice tells of a problem, such as a part not made; one
  // that only confirms the user's choices, such as a picture converted to
  // H.264, doesn't keep it (core's tasks.ts, `removedAnyway`).
  remove_done: Schema.Boolean,
  // The tips above Downloads, one a day at most (core's tips.ts); off, an
  // update brings none either.
  show_tips: Schema.Boolean,
  // The language of a site's titles in lists and on site pages, by the
  // site's own code: one of the record's `values`, and any other is refused.
  // Unset, they come in the language Arroxy is shown in, else in English.
  title_language: OwnText,
  // A watch page in the Arroxy view of a site (ARCHITECTURE.md, Site pages)
  // lists the videos the site relates to it.
  related_videos: Schema.Boolean,
  // What a double-click on a video or sound in the Library does, in a client
  // that can play it itself; its other ways to open a file stay as they are.
  play_in: PlayIn,
  incoming_port: Port,
  // The core's daily anonymous heartbeat, its reports of tool setups, its
  // daily counts of each downloader's answers per site and its marks of what
  // was used, all by this one switch.
  usage_reports: Schema.Boolean,
  // The person's word that they read what Arroxy is for and what is up to them
  // (the client package's terms.ts has the text).  Until it is given once, in
  // any client, no download added since in the window or the phone web app
  // starts, and each waits as `terms_unread`; one any other client adds never
  // does.  It stays on the core's computer: nothing reports it.
  terms: Terms,
  // A tool's own file on the core's computer, run instead of the version
  // Arroxy lists, untested and never updated, until unset.  Set
  // only from that computer; FFmpeg's `ffprobe` sits beside it.
  "tools.yt-dlp": Path,
  "tools.gallery-dl": Path,
  "tools.ffmpeg": Path,
  // The user's own key for a site whose downloader shares one among
  // everyone who uses it, used instead of the shared one.  A secret: never
  // served back, only whether it is set (`SettingRecord.userSet`), and never
  // in a log, a report or a diagnostics record.  Tumblr's is gallery-dl's.
  "site_key.tumblr": OwnText,
  // Whether Convert may run on the graphics card: Automatic, when its
  // encoder passed Arroxy's trial on this computer, else the processor.
  encoder: enumOf("EncoderUse", {
    auto: "The graphics card when it passed Arroxy's test, else the processor",
    cpu: "The processor only",
  }),
  encoders: EncoderNumbers, // this computer's encoders' numbers per word
  // The look-in folders Find it searches beside those Arroxy downloads
  // into, which it learns from the results and lists themselves and never
  // stores: each folder the user added, or a file the user picked was in.
  // The core stores each folder resolved (a `~` one as written), once
  // however it was spelled: a slash or a `..` the same place, and on a
  // computer whose folders ignore case, another case too; the first spelling
  // is kept.  A client that sets the list whole decides nothing about what
  // is there already, and what it reads back is what it removes.
  "library.look_in": arr(Path),
  // The choices every choice editor leads with, as the user changed them:
  // `pinned`, those added, in the order pinned; `unpinned`, those taken away
  // from the ones an editor starts with, which follow what the download makes
  // (the client package's `pinnedFor`).  Unset, only those.  A choice this
  // core doesn't know, which a newer one stored, is kept until the setting is
  // unset, and never sent.
  pinned_choices: vstruct({
    pinned: opt(arr(ChoiceKey)),
    unpinned: opt(arr(ChoiceKey)),
    // The pinned ones from the top; one it doesn't name stands after the one it usually follows.
    order: opt(arr(ChoiceKey)),
  }),
  // An AppImage's own app-menu entry and icon, which the app writes in the
  // user's XDG data folder so the desktop lists Arroxy and names its
  // notifications; a package or installer adds its own instead.
  app_menu_entry: Schema.Boolean,
  // Whether the browser extension may reach this Arroxy: off, its calls are
  // refused, its watches end, and the app takes away the files by which
  // browsers find Arroxy.
  browser_extension: Schema.Boolean,
  // The lines that pick a link's profile by themselves (ARCHITECTURE.md, Adds
  // and subscriptions, "Which profile a link gets"): for a kind of link, off
  // it goes on to the next line; for a link that holds one thing the profile
  // it got takes nothing of, off it asks the person.
  music_profile: LinkProfile,
  podcasts_profile: LinkProfile,
  pictures_profile: LinkProfile,
  sound_profile: LinkProfile,
  ...textSettings,
} as const;
// The tools a user may run their own file of, each the `tools.<tool>`
// setting's, by their name for people: the core's tools table names them
// from here, so the setting's message and every notice name a tool alike.
export const ownToolWords = {
  "yt-dlp": "yt-dlp",
  "gallery-dl": "gallery-dl",
  ffmpeg: "FFmpeg",
} as const;
const ownToolMessage = (tool: keyof typeof ownToolWords) =>
  `Your own ${ownToolWords[tool]}, run instead of Arroxy's`;
/**
 * What usage reports send and what the server they reach adds, in the
 * core's words: the `usage_reports` setting's message and the notices that
 * ask and tell about it (codes.ts, `usage_reports_unanswered`,
 * `usage_reports_uses_unanswered`, `usage_reports_on`) each name it in these
 * words, so a change to what goes out changes them all.  It is read as the
 * whole list, so every field a report has is named here, and where the place
 * asks, a yes to older words doesn't cover a new sort of field.  Whether such
 * a yes is asked again is in consent.ts, when each part goes in reports.ts.
 */
export const usageReportsSend =
  "Arroxy sends its version, how and when it was installed, your system and language, how often downloads worked on each site, why some failed and whether you were signed in, how the site answered and whether Arroxy had what it asked for, and how setting up its tools went. It also sends how you use it, by name only: the features and buttons you used (command line and agent apps too), whether you downloaded videos, sound, pictures or other files (and the type of those other files, such as ZIP or PDF, never their names), the settings you changed, and whether its requests, such as for a star on GitHub or for feedback, came up and got a yes. Our server also counts your country. The reports never hold your links, files, sign-ins or a setting's value";
export const settingKeyMessages = {
  load_limit: "How many of a list's entries are looked up, or shown in its question, at a time",
  speed_limit: "The download speed limit, in bytes per second",
  route: "The route every site goes out on",
  gentle:
    "Go easy on sites, which is gone: each site has limits of its own now, and other_sites sets those of all other sites",
  other_sites:
    "The limits of all other sites, those Arroxy has no numbers for: downloads at once, the pause between look-ups and look-ups an hour",
  give_up_after:
    "When a download that keeps failing the same way gives up; sooner where the site's other downloads work, but with never",
  sign_in_mode: "Which sign-in source sites use",
  sign_in_use:
    "When downloads use the sign-in: only when a site requires it, also for a better file, or always",
  cookies_file:
    "The cookies.txt file the File source reads. To make one, sign in to the site in a browser and export its cookies with an extension that saves cookies.txt files; for YouTube, in a private window closed right after, or the file soon stops working. yt-dlp's help names the extensions it trusts: https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp",
  browser: "The browser and profile the Browser source reads",
  "slots.network": "How many downloads run at once",
  "slots.probe":
    "How many link lookups, and downloads' thumbnails and subtitles, run at once, beside up to 3 more at sites where none runs",
  "slots.cpu": "How many conversions run at once on the CPU",
  "slots.gpu": "How many steps run at once on the GPU",
  "slots.upload": "How many torrents seed at once",
  connections: "Download connections: pieces of one file fetched at once",
  start_at_login: "Start Arroxy at login",
  remove_done:
    "Remove downloads that finish after this is on from Downloads 5 seconds later, unless one ends with a problem; their files stay",
  show_tips:
    "Show a tip about something Arroxy can do above Downloads, one a day at most, and first one about what an update brought",
  title_language:
    "The language of the titles in a YouTube list, such as a playlist, a channel or a search, where the uploader wrote them in it, else the original; title filters use these titles too, and files keep the original title",
  related_videos: "List the videos a site relates to a video on its page: a watch page's rows",
  play_in: "Where a double-click on a video or song in the Library plays it",
  incoming_port: "The port torrents listen on",
  usage_reports: `Send anonymous usage reports. ${usageReportsSend}`,
  terms:
    "Whether you have read what Arroxy is for and what is up to you; until you have, downloads you add in Arroxy's window wait",
  "tools.yt-dlp": ownToolMessage("yt-dlp"),
  "tools.gallery-dl": ownToolMessage("gallery-dl"),
  "tools.ffmpeg": ownToolMessage("ffmpeg"),
  "site_key.tumblr": "Your own Tumblr key, used instead of the one gallery-dl shares",
  encoder: "Whether pictures convert on the graphics card",
  encoders: "What each Conversion quality and speed word means on this computer's encoders",
  "library.look_in": "Folders Arroxy looks in for moved files",
  pinned_choices:
    "The choices pinned to the top of every choice editor, the starting ones unpinned, and their order",
  app_menu_entry: "Show Arroxy in the app menu",
  browser_extension: "Let browsers reach Arroxy",
  music_profile: "The profile links to music get, unless their site has one",
  podcasts_profile: "The profile links to podcasts get, unless their site has one",
  pictures_profile:
    "The profile a link with only pictures gets, where its own takes none; off, Arroxy asks",
  sound_profile:
    "The profile a link with only sound gets, where its own takes none; off, Arroxy asks",
  ...textSettingMessages,
} as const satisfies { readonly [K in keyof typeof settingFields]: string };
export const SettingKey = enumOf("SettingKey", settingKeyMessages);

// A filter's key: one of the filter choices, described as they are.
export const FilterKey = enumOf(
  "FilterKey",
  Object.fromEntries(
    Object.keys(filterFields).map((k) => [k, choiceMessages[k as keyof typeof filterFields]]),
  ) as { readonly [K in keyof typeof filterFields]: string },
);

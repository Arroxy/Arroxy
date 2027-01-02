// Media: how a file is built and read, with no network request.
// The main output's one pass (`pass`), folded
// from what the fetched files hold, the container the choices call for and
// what is embedded and cut: merge picture and sound, extract or convert
// sound, embed subtitles, chapters, tags and a cover, mark or cut
// SponsorBlock's segments, cut a section.  Its split into chapters
// (`split`), a step after it that copies each chapter of its file into a
// file of its own.  And the files of their own, each an output made as
// `outputMakers` (media-outputs.ts) declares it: subtitles as SRT, WebVTT, ASS
// or LRC, the thumbnail as JPEG, the description and NFOs.  It hides FFmpeg (and, once built, `vibe-server`,
// taggers and `.cbz`), container quirks and the container table's use,
// folding work into few passes, tags, how subtitles are read and written,
// and when a pass needs a CPU slot.
//
// A pass writes temp files in the work folder and renames its output on
// success, so a stopped or failed pass leaves nothing; it runs again from
// its inputs.  FFmpeg exits 0 on a truncated source, so a pass fails
// `short_output` when its file is shorter than asked, and names a fetched
// file to be fetched again when FFmpeg met its end early and what the pass
// took from it came out short.

import * as os from "node:os";
import * as path from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import {
  Cause,
  Effect,
  Exit,
  type Fiber,
  FiberMap,
  Layer,
  Option,
  Schedule,
  Scope,
  Semaphore,
} from "effect";
import { languageKey, takesLanguage } from "@arroxy/engine/media";
import type {
  About,
  Chapter,
  Container,
  Encode,
  HardwareEncoder,
  Inspected,
  Kept,
  Make,
  Processor,
  ProcessorInstance,
  ProcessorRun,
  Stream,
  SubtitleCodec,
  SongTags,
  Tags,
} from "@arroxy/engine/processor";
import type { Read } from "./own-folders.ts";
import { artistLine, dayIn, named, songDate, yearIn } from "./media-text.ts";
import type {
  AudioCodec,
  Catalog,
  ProcessorError,
  SpawnError,
  ToolRef,
  VideoCodec,
} from "@arroxy/engine/values";
import { ffmpeg } from "@arroxy/engine-ffmpeg/ffmpeg";
import {
  containerFor,
  encodesSound,
  extensionOf,
  fits,
  holdsChapters,
  holdsCover,
  holdsOneSound,
  mp4First,
  soundCodecFor,
  type SubtitleKind,
  subtitleAs,
  subtitleFit,
} from "./containers.ts";
import { isFull, isOffline, Offline } from "./files.ts";
import { mountingOf } from "./mounting.ts";
import {
  folderFailure,
  folderFull,
  fullAgain,
  folderOffline,
  type FolderState,
  type Host,
  type Lease,
} from "./host.ts";
import { randomId } from "./ids.ts";
import {
  chapterFiles,
  type Cut,
  filledChapters,
  mapSpan,
  keptLength,
  keptOf,
  markSegments,
  type Segment,
  shiftChapters,
  type SiteChapter,
  keptBefore,
  keyframeAtOrBefore,
  nearestAfter,
  snapKept,
} from "./media-cuts.ts";
import {
  convertSubtitles,
  decodeText,
  type Served,
  servedOf,
  type SubtitleFormat,
} from "./media-subtitles.ts";
import { type Song, tagsHold, wordsOf } from "./lyrics.ts";
import {
  captionText,
  MAX_CAPTION_BYTES,
  isJpeg,
  type OutputInput,
  type OutputKey,
  outputMakers,
} from "./media-outputs.ts";
import { linesOf, type Transcribed } from "./media-transcript.ts";
import {
  type Ended,
  type Failed,
  type Hold,
  type Progress,
  type StepRef,
  stepId,
  taskOfStepId,
} from "./model.ts";
import { type Convert, lackedOf, rateCodec, type SoundTracks, tracks } from "./planner.ts";
import { endsAt } from "./progress.ts";
import { overCap } from "./ranking.ts";
import { type Micros, now, utcDay } from "./time.ts";
import { refusedTool, SpawnScope } from "./spawner.ts";
import { saidOf } from "./redaction.ts";

// A fetched subtitle track's file, to embed or to convert.
export interface SubtitleFile {
  readonly path: string;
  readonly language: string; // BCP 47
  readonly automatic: boolean; // machine-made
  readonly title?: string;
}

// What tags are made from: the item's catalog fields, its description, its
// own link and its key.  The key goes only where tags are embedded, so a
// file made with tags off carries none (`keyOf`).
export interface TagSource {
  readonly catalog: Catalog;
  readonly description?: string;
  readonly link?: string;
  readonly item?: { readonly site: string; readonly id: string };
  // Its place in the album it was downloaded from, its number where the
  // site gives none.
  readonly place?: number;
}

// Whether Media makes a main output of kind `made` through a pass: timed
// media, whose parts it merges, converts, cuts, embeds into and tags.
// Images, documents and subtitles go out as they were fetched.
export const passes = (made: string | undefined): made is PassInput["made"] =>
  made === "video" || made === "audio" || made === "picture";

// What a pass reads: the files a fetch left, each with the parts it holds,
// or a result's own file for a rework.  `starts`: the fetch took only a
// stretch of the item into it, and the item's time at its time 0 is this, in
// ms (before the item's own 0 when negative).
export interface PassInput {
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly parts: ReadonlyArray<string>;
    readonly starts?: number;
  }>;
  // The bytes the output takes, as Tasks reckons the room a pass needs:
  // what a disk the tool filled is asked to have again.
  readonly room: number;
  // Its one file is the output as it came, byte for byte, whatever else is asked
  // of it here: the pass only reads what it holds.
  readonly asItCame?: true;
  readonly made: "video" | "audio" | "picture";
  // Set exactly when the input is a delivered file: the tags that came with
  // the item's own file, as its result's record says (`Passed.own`), or
  // `unrecorded` where the record says nothing of them, as one an older
  // Arroxy wrote.
  readonly own?: SongTags | "unrecorded";
  // The order of the parts in the output: the picture, then each sound track.
  readonly parts: ReadonlyArray<string>;
  // A part its files lack is left out, with a notice, and the output made of
  // the rest, as the kind the rest is; only where the rest is every picture and
  // sound the files hold.  Absent, or where it isn't, the pass ends `lacks`;
  // but a finished file (`own`) is made again without a sound track it was to
  // have and lacks, as long as another is here and none it holds is dropped.
  readonly leavesOut?: true;
  // A cover the tool can't read is left out, with the notice
  // `extra_not_made`.  Absent, as for a finished file that has a cover, it
  // fails the pass, which leaves that file the one it has.
  readonly coverOptional?: true;
  readonly languages: { readonly [part: string]: string }; // BCP 47, per sound part
  // What becomes of the sound tracks a file holds beyond `parts`, which no
  // offer told of, as a direct link's: the choice picks among all the file
  // holds, as it does among a site's (the planner's `tracks`), in the add's
  // `language`, and a notice says how many it leaves out.  `replaces`: the
  // output takes the input's place, so where its type can't hold every track
  // the pass makes nothing.  Absent where the offer told of the tracks: only
  // `parts` are taken.
  readonly soundTracks?:
    | { readonly choice: SoundTracks; readonly language?: string }
    | { readonly replaces: true };
  // `auto` or unset may be replaced for embedding; a concrete value stays.
  readonly container: { readonly video?: string; readonly audio?: string };
  readonly bitrate: number; // bits/s a sound conversion makes
  // The sound codec the plan requires, converting what isn't it: AAC for
  // H.264 with Convert (the planner's `soundCodec`).
  readonly soundCodec?: "aac";
  // The picture Convert asks for (the planner's `convert`): re-encoded
  // when it isn't that codec, for H.264 isn't one every app plays, or is
  // above the frame-rate cap.
  readonly convert?: Convert;
  // Even loudness (the planner's `loudness`): each sound track's
  // ReplayGain tags, or its sound adjusted to the target where the pass
  // converts it, tags where it is copied.
  readonly loudness?: "tags" | "adjust";
  readonly work: string; // the work folder
  // What is embedded, each on when present.  Subtitles embed only into a
  // video or a picture, and each that goes in replaces the input's own track
  // in its language; a cover with no path is the input's own.  Off, the
  // input's own tracks, cover, chapters and tags are left out.
  readonly embed?: {
    readonly subtitles?: ReadonlyArray<SubtitleFile>;
    // The languages of the input's own tracks that are left out all the same,
    // each with every region of it, which a file doesn't tell apart.
    readonly without?: ReadonlyArray<string>;
    // The stretches of the item an input cut before holds, which `subtitles`
    // are cut to where the pass cuts nothing itself; absent for one never cut.
    readonly held?: ReadonlyArray<Kept>;
    // Which track a player shows by itself as the video starts: the first in
    // the file, or with `none` no track.  A finished file whose tracks this
    // pass doesn't change keeps the one it had, or none, unless `anew`.
    readonly shows?: { readonly none?: true; readonly anew?: true };
    // The site's, or `own`: the input's own, which a pass that cuts nothing
    // (a rework) carries over as they are.  The input is taken to hold
    // chapters, as its result's record says: a pass doesn't read them.
    readonly chapters?: ReadonlyArray<SiteChapter> | "own";
    readonly tags?: TagSource;
    // The thumbnail, any image format; `square`: cropped square to its middle.
    readonly cover?: { readonly path?: string; readonly square?: true };
  };
  // The song's words, from a text file, times and all where it has them, for
  // the tags; without times where players show them as text (MP3, M4A).
  // `left_out`: the input's own are taken out.  Absent, those stay, but
  // through a cut, whose times would no longer be the file's.  Nothing is
  // written while `embed.tags` is absent.
  readonly lyrics?: { readonly path: string } | "left_out";
  // Marked as chapters whatever `embed.chapters` says, or cut out with the
  // chapters shifted, as `cut` says, as a section's is cut.
  readonly sponsorBlock?: {
    readonly mode: "mark" | "cut";
    readonly segments: ReadonlyArray<Segment>;
    readonly cut?: "keyframes" | "exact";
  };
  // One stretch kept, with no SponsorBlock; the chapters it covers are
  // embedded, trimmed and shifted to where its file starts.  A file that
  // starts part way into the item is cut as a whole one is, the stretch
  // shifted.
  readonly section?: {
    readonly from?: number; // ms
    readonly to?: number;
    readonly cut: "keyframes" | "exact";
  };
}

// The quality a file holds, in the contract's `Arrived` terms.
export interface Arrived {
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
  readonly hdr?: boolean;
  readonly videoCodec?: string;
  readonly audioCodec?: string;
  readonly bitrate?: number;
  readonly audioBitrate?: number;
  readonly channels?: number;
  readonly languages?: ReadonlyArray<string>;
  readonly duration?: number;
}

// What Media tells its user about a pass or a file of its own: the
// contract's notice codes, and `styles_dropped`, an ASS track embedded or
// written as plain text.
export type MediaNotice =
  | {
      readonly code: "container_forced";
      readonly params: { readonly container: string; readonly kind: SubtitleKind };
    }
  | {
      readonly code: "track_dropped";
      readonly params: {
        readonly kind: SubtitleKind;
        readonly container: string;
        readonly language?: string;
      };
    }
  | {
      readonly code: "styles_dropped";
      readonly params: { readonly container: string; readonly language: string };
    }
  | { readonly code: "subtitle_too_large"; readonly params: { readonly language?: string } }
  | {
      readonly code: "subtitle_left_out";
      readonly params: { readonly language: string; readonly why: "no_words" | "unreadable" };
    }
  | {
      readonly code: "picture_converted";
      readonly params: { readonly from: VideoCodec; readonly to: Encode["codec"] };
    }
  | { readonly code: "picture_made_playable"; readonly params: Record<string, never> }
  | {
      readonly code: "frame_rate_converted";
      readonly params: {
        readonly to: number;
        readonly from: number;
        readonly why: "site" | "download";
        readonly height?: number;
        readonly motion: "even" | "uneven";
      };
    }
  | { readonly code: "taken_as_served"; readonly params: { readonly kind: PassInput["made"] } }
  | { readonly code: "not_honored"; readonly params: { readonly choice: "soundTracks" } }
  | {
      readonly code: "sound_tracks_left_out";
      readonly params: {
        readonly count: number;
        readonly languages: ReadonlyArray<string>;
        readonly named: "all" | "some" | "none";
        readonly why: "choice" | "type" | "both" | "empty";
        readonly container?: string;
      };
    }
  // The cover, left out (`PassInput.coverOptional`).
  | {
      readonly code: "extra_not_made";
      readonly params: { readonly output: "thumbnail"; readonly reason: Failed };
    }
  | { readonly code: "encoder_fallback"; readonly params: { readonly encoder: string } }
  | { readonly code: "made_sdr"; readonly params: Record<string, never> }
  | { readonly code: "picture_made_8bit"; readonly params: Record<string, never> }
  | { readonly code: "picture_made_8bit_sdr"; readonly params: Record<string, never> }
  | { readonly code: "picture_made_8bit_retagged"; readonly params: Record<string, never> }
  | { readonly code: "loudness_not_tagged"; readonly params: { readonly container: string } }
  | { readonly code: "not_split"; readonly params: Record<string, never> }
  | {
      readonly code: "not_split_on_keyframes";
      readonly params: { readonly choice: "cut"; readonly value: "exact" };
    }
  | {
      readonly code: "converted_larger" | "converted_smaller";
      readonly params: {
        readonly to: Encode["codec"];
        readonly before: number;
        readonly after: number;
      };
    };

/**
 * A subtitle track in a made file.  `site`: put in from the site's file; a
 * track the pass kept of its input has none, whoever's it was.
 */
export interface EmbeddedSubtitle {
  readonly language: string;
  readonly automatic: boolean;
  readonly site?: true;
}
// What a pass embedded and cut, for Library to record.
export interface Embedded {
  readonly subtitles: ReadonlyArray<EmbeddedSubtitle>;
  // Where it holds subtitles, whether a player shows some by itself as the
  // video starts; absent in a record from before it was kept.
  readonly showsSubtitles?: boolean;
  readonly chapters: boolean; // the site's, SponsorBlock's marks, or both, or the input's own
  readonly tags: boolean;
  readonly cover: boolean;
  // Asked for even loudness: whether the pass wrote its ReplayGain tags, for
  // each sound track it measured.  It writes none where it adjusted the
  // sound, nor with `loudness_not_tagged`.
  readonly loudness?: boolean;
  // The pass was asked for those tags and its file's container couldn't hold
  // them: a sound it adjusted, or one too quiet or odd to measure, has no
  // such mark, so a later remake into a file that holds tags knows to write
  // them, and one that measures nothing again isn't offered.
  readonly loudnessNotTagged?: true;
}
// `kept`: for any cut, the stretches of the item the media kept, in ms of
// the item's own time, after the picture's keyframes moved them for a cut
// on keyframes; the subtitle files beside it are cut by them.
export interface CutDone {
  readonly section?: { readonly from: number; readonly to?: number; readonly exact: boolean };
  readonly segments?: ReadonlyArray<Segment>; // cut out, as asked
  readonly marked?: ReadonlyArray<Segment>; // marked as chapters
  readonly kept?: ReadonlyArray<Kept>;
}

export interface Passed {
  readonly path: string; // the main output, in the work folder
  readonly container: Container;
  readonly arrived: Arrived;
  // What the file's own tags said over its page's, for what else tells of
  // the song: its info file and the files it is split into.  Empty where they
  // said nothing, so that a record without it is an older Arroxy's.
  readonly own: SongTags;
  // A set container the picture couldn't go into without re-encoding.
  readonly replaced?: { readonly asked: string; readonly used: Container };
  readonly embedded: Embedded;
  readonly cut: CutDone;
  readonly notices: ReadonlyArray<MediaNotice>;
  // A pass that converted the picture: the bytes of the files it read and of
  // the file it made.
  readonly converted?: { readonly before: number; readonly after: number };
  // Nothing was made: `path` is the input as it was, wherever it is.
  readonly unchanged?: true;
}

// What a split into chapters reads (the planner's `split`): the whole
// file the pass made, or the fetched file it left as it was, and what the
// pass cut and marked, in the item's own time.  Its tags are the whole
// file's, each file's chapter title and, as `tracks`, its number in an
// album, over them.
export interface SplitInput {
  readonly path: string;
  readonly container: Container;
  readonly work: string;
  readonly room: number; // the bytes the chapter files take
  readonly chapters: ReadonlyArray<SiteChapter>; // the offer's
  readonly duration?: number; // the item's, ms
  readonly kept?: ReadonlyArray<Kept>; // the pass's `cut.kept`
  readonly marked?: ReadonlyArray<Segment>; // SponsorBlock's segments it marked
  readonly cut: "keyframes" | "exact";
  // The tracks the pass embedded from files, written again for each file.
  readonly subtitles?: ReadonlyArray<SubtitleFile>;
  readonly hidesSubtitles?: true; // no track of them is shown by itself
  readonly tracks?: { readonly album?: string; readonly artist?: string };
  readonly loudness?: true; // even loudness's tags, each file measured on its own
}
// The files a split made in the work folder, in order; none when what the
// pass kept holds fewer than two chapters, with the notice `not_split`, or
// its picture has no keyframe to cut two on, `not_split_on_keyframes`.
export interface Split {
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly number: number;
    readonly title: string;
    readonly arrived: Arrived;
  }>;
  readonly notices: ReadonlyArray<MediaNotice>;
}

// How a step stops short of done.
type Stopped = Exclude<PassEnded, { readonly _tag: "done" }>;

// How a pass ends beyond a hold or a failure the user sees: a file its
// fetch made that the tool found corrupt, which Tasks deletes and fetches
// again once; or files that hold fewer parts than the offer said, as a
// direct link with unknown codecs may, with what they do hold.  Each
// carries `failure`, the pass's own failure for when Tasks can't do that,
// with the tool's words for it (`saidOf`).
export type PassEnded =
  | Ended<Passed>
  | { readonly _tag: "corrupt"; readonly path: string; readonly failure: Failed }
  // The file would take the place of one with more sound tracks than its type
  // holds (`PassInput.soundTracks`), so none was made.
  | { readonly _tag: "one_track"; readonly failure: Failed }
  | {
      readonly _tag: "lacks";
      // The parts asked for that the files hold.  With none of them, the kinds
      // of part the one file holds, `picture` or `sound`: a kind, which may be
      // no part's id (`sound:en`).  Empty when it holds neither, or when
      // several files hold nothing asked for.
      readonly has: ReadonlyArray<string>;
      readonly path: string; // the one input, delivered as it is
      readonly arrived: Arrived;
      readonly failure: Failed;
    };

// The files made, each subtitle file with its track, `part` being the one
// its input named.  A bitmap track, which no text format carries, is kept as
// served.  A track asked for with no file here was left out, and a notice
// says why.
export interface Made {
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly part?: string;
    readonly language?: string;
    readonly automatic?: boolean;
  }>;
  readonly notices: ReadonlyArray<MediaNotice>;
  // The transcripts made, one of each track with words, which Library keeps
  // whether or not a file of one is delivered (`files`).
  readonly transcripts?: ReadonlyArray<Transcribed>;
}

// The item a file's tags name: Arroxy's key for it, else its link's.
const itemIn = (
  about: About,
  itemOfLink: (link: string) => { readonly site: string; readonly id: string } | undefined,
) => {
  const at = about.item?.indexOf("/") ?? -1;
  if (at > 0 && at < about.item!.length - 1)
    return { site: about.item!.slice(0, at), id: about.item!.slice(at + 1) };
  return about.link === undefined ? undefined : itemOfLink(about.link);
};
// How long a look at one file's header may take, in ms.
const LOOK_MS = 60_000;
// How long a picture of one file may take, in ms, and how far in its frame is:
// past the titles of a long video, never far into a file with no index.
const PICTURE_MS = 20_000;
const pictureAt = (length: number | undefined) => Math.min((length ?? 0) * 0.1, 60);
// How long the words inside a file may take to come, in ms: a large one on a
// share is read whole for them.
const WORDS_MS = 60 * 60_000;
/** The words a file the person had already comes with, as `Media.ownText` reads them. */
export type OwnText =
  | { readonly _tag: "texts"; readonly texts: ReadonlyArray<Transcribed> }
  /** Nobody can say yet: FFmpeg isn't set up or can't run, or a file isn't there or can't be read. */
  | { readonly _tag: "later" };

export const arrivedOf = (i: Inspected): Arrived => {
  const pic = i.streams.find((s) => s.kind === "picture");
  const sounds = i.streams.filter((s) => s.kind === "sound");
  const first = sounds[0];
  const langs = sounds.flatMap((s) => (s.language === undefined ? [] : [s.language]));
  return {
    ...(pic?.width === undefined ? {} : { width: pic.width }),
    ...(pic?.height === undefined ? {} : { height: pic.height }),
    ...(pic?.frameRate === undefined ? {} : { frameRate: pic.frameRate }),
    ...(pic?.hdr === undefined ? {} : { hdr: pic.hdr }),
    ...(pic?.codec === undefined ? {} : { videoCodec: pic.codec }),
    ...(first?.codec === undefined ? {} : { audioCodec: first.codec }),
    ...(i.bitrate === undefined ? {} : { bitrate: i.bitrate }),
    ...(first?.bitrate === undefined ? {} : { audioBitrate: first.bitrate }),
    ...(first?.channels === undefined ? {} : { channels: first.channels }),
    ...(langs.length === 0 ? {} : { languages: langs }),
    ...(i.duration === undefined ? {} : { duration: i.duration }),
  };
};

// A name or a line as yt-dlp writes the line: a name's own commas
// full-width, so the `, ` between names reads as one.
const wide = (line: string): string => line.replaceAll(",", "\uff0c");
// The artists the site lists apart, where the line shown is made of just
// them: an item asked about again may have a newer line beside an older list.
const artistsApart = (c: Catalog): ReadonlyArray<string> | undefined =>
  c.artist !== undefined &&
  c.artists !== undefined &&
  c.artists.length > 1 &&
  wide(c.artist) === wide(c.artists.join(", "))
    ? c.artists
    : undefined;
// The day it is where on Earth it is latest, at `at` (`Facts.today`).
const latestDay = (at: Micros): string => utcDay(at + 14 * 3_600_000_000);
// Whether a file's date tag can be a song's: it names a year, none before
// 1000, as a blank one written `0000` or `0001` does, and none to come.
const isPast = (date: string, today = "9999-12-31"): boolean => {
  const year = yearIn(date) ?? "";
  return year >= "1000" && (dayIn(date) ?? year) <= today;
};
// What a sound file's own tags say of its song, which wins over its page's;
// the page fills in only what they lack.  An address for an artist counts as
// none: it is empty here, so that it is taken out where the page has none
// either.  Only for a file that came as sound alone: a video's tags are
// seldom a song's.  A file Arroxy made holds its page's among them, so there
// `input.own` says which came with it; where nobody recorded that, all the
// file has stays, since the page's can't be told from the person's.
// `today`: `Facts.today`, which no date of a song is after.
const ownSong = (
  input: Pick<PassInput, "own">,
  inspected: ReadonlyArray<Inspected>,
  today: string | undefined,
): SongTags | undefined => {
  const recorded = input.own === "unrecorded" ? undefined : input.own;
  const [file, another] = inspected;
  if (
    file?.song === undefined ||
    another !== undefined ||
    file.streams.some((s) => s.kind === "picture")
  )
    return recorded;
  const { artist, albumArtist, date, ...song } = file.song;
  const names = {
    ...(artist === undefined ? {} : { artist: artistLine(artist) ?? "" }),
    ...(albumArtist === undefined ? {} : { albumArtist: artistLine(albumArtist) ?? "" }),
  };
  return recorded === undefined
    ? { ...song, ...names, ...(date !== undefined && isPast(date, today) ? { date } : {}) }
    : { ...Object.fromEntries(Object.entries(names).filter(([, v]) => v === "")), ...recorded };
};
// The one artist an album is filed under, the same for each of its songs,
// or players split it: the site's own, else the song's first artist, so a
// guest on one song changes nothing.  That artist is written as the line of
// a song of its own writes it.
// `own`: the song's file's own tags (`ownSong`), whose artist's album it is
// unless the site names one for that same album; an artist line that is the
// page's too is read as the page lists it.
export const albumArtistOf = (page: Catalog, own: SongTags = {}): string | undefined => {
  const c = named(page);
  const first = artistsApart(c)?.[0];
  return (
    own.albumArtist ||
    (own.album === undefined || own.album === c.album ? c.albumArtist : undefined) ||
    (own.artist === c.artist ? undefined : own.artist) ||
    (first === undefined ? (c.artist ?? c.uploader) : wide(first))
  );
};
// The words sites add to a song's title that tell no version of it apart.
// Only what surely says nothing belongs here: any other word, in any
// language, may be all that tells a concert or a remix from the song.  A
// guest's name is one, unless the site lists the guest among the artists.
const EMPTY = new Set(
  "official music video mv audio lyric lyrics visualizer visualiser hd hq 4k feat ft featuring".split(
    " ",
  ),
);
// A song's own title for an item titled more, as a music video is: only on
// the artist's own channel or page, and only where the item's title is made
// of the song, its artists and `EMPTY` words, each whole.  Anywhere else the
// site may name a song a video only plays, reacts to or covers, or drop what
// tells a version of it, and the item's title says so.
const ownTitle = (c: Catalog): string | undefined => {
  // A symbol, such as an emoji, stays a word: it may say something.
  const plain = (x: string) =>
    x
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{S}]+|[|~]+/gu, " ")
      .trim();
  const artists = artistsApart(c) ?? (c.artist === undefined ? [] : [c.artist]);
  const squeezed = (x: string) => plain(x).replaceAll(" ", "");
  const artist = squeezed(artists[0] ?? "");
  const song = plain(c.songTitle ?? "");
  if (artist === "" || song === "" || !squeezed(c.uploader ?? "").includes(artist))
    return undefined;
  // The longest first, since a name may be part of the song's or hold it.
  let left = ` ${plain(c.title ?? "")} `;
  if (!left.includes(` ${song} `)) return undefined;
  for (const x of [song, ...artists.map(plain)].sort((a, b) => b.length - a.length))
    left = left.replace(` ${x} `, () => " ");
  return left.split(" ").every((w) => w === "" || EMPTY.has(w)) ? c.songTitle : undefined;
};

// The tags a catalog gives, in the processor's terms: the uploader stands
// in for an artist, the year for a date.  A song is dated by its release
// (`songDate`), anything else by the day its site got it.
// `own`: the file's own tags, where it came as a song (`ownSong`).
export const tagsOf = (t: TagSource, own: SongTags = {}): Tags => {
  const c = named(t.catalog);
  const artist = own.artist || c.artist || c.uploader || own.artist;
  const album = own.album ?? c.album;
  const year = c.year === undefined ? undefined : String(c.year);
  return Object.fromEntries(
    Object.entries({
      title: own.title ?? ownTitle(c) ?? c.title,
      artist,
      artists: artist === c.artist ? artistsApart(c) : undefined,
      albumArtist:
        album === undefined ? own.albumArtist : (albumArtistOf(c, own) ?? own.albumArtist),
      album,
      track: own.track ?? c.track ?? t.place,
      tracks: own.tracks,
      show: c.show,
      season: c.season,
      episode: c.episode,
      date: own.date ?? songDate(t.catalog) ?? c.date ?? year,
      genre: c.genre ?? c.category,
      description: t.description?.trim(),
      link: t.link,
      item: t.item === undefined ? undefined : `${t.item.site}/${t.item.id}`,
    }).filter(([k, v]) => v !== undefined && (v !== "" || k === "artist" || k === "albumArtist")),
  ) as Tags;
};

// What a pass does with the words in a song's tags (`Make.lyrics`): those of
// `PassInput.lyrics`, else the input's own, which are named here because an
// MP3's would be lost (engine-ffmpeg, lyrics-tag.ts), and only for a container
// whose tags hold them: any other carries them as it does each tag it has no
// name for.
const lyricsFor = (
  input: Pick<PassInput, "lyrics">,
  facts: Pick<Facts, "lyrics">,
  own: Inspected["lyrics"],
  container: Container,
  cuts: boolean,
): Make["lyrics"] => {
  const over = own === undefined ? {} : { over: own.key };
  const given = input.lyrics === "left_out" ? undefined : facts.lyrics;
  if (given !== undefined)
    return {
      text: container === "mp3" || container === "m4a" ? wordsOf(given) : given.trim(),
      ...over,
    };
  if (own === undefined) return undefined;
  if (input.lyrics === "left_out" || cuts) return over;
  return tagsHold(container) ? { text: own.text, ...over } : undefined;
};

// What an embedded track is written in: no container holds LRC.
type EmbedFormat = Exclude<SubtitleFormat, "lrc"> | "as_served";
// The format a subtitle track is written in to be embedded in `container`,
// which `fit` says it can hold; a bitmap track goes in as served.
const embedFormat = (
  container: Container,
  kind: SubtitleKind,
  fit: "keep" | "plain",
): EmbedFormat =>
  kind === "bitmap"
    ? "as_served"
    : container === "webm"
      ? "vtt"
      : kind === "styled" && fit === "keep"
        ? "ass"
        : "srt";

const subtitleKind = (served: Served): SubtitleKind =>
  served === "bitmap" ? "bitmap" : served === "ass" ? "styled" : "text";
const streamKind = (s: Stream): SubtitleKind =>
  s.codec === "bitmap" ? "bitmap" : s.codec === "ass" ? "styled" : "text";

// What a pass reads besides the inspected media: each subtitle file's
// served format, and whether the cover is a JPEG already.
export interface Facts {
  readonly served?: ReadonlyArray<Served>; // per `embed.subtitles`, in order
  // Each subtitle file's text, per `embed.subtitles`, undefined for one
  // that couldn't be read.  A text track with no words left in the stretch
  // kept, or with no text to read (absent here too), is left out and said.
  readonly texts?: ReadonlyArray<string | undefined>;
  readonly coverIsJpeg?: boolean;
  readonly lyrics?: string; // the text of `lyrics`' file; absent when it can't be read
  readonly today?: string; // the day the pass runs, where on Earth it is latest
  readonly cards?: ReadonlyArray<string>; // the codecs a graphics card here converts to
  // The picture's keyframes near a copied cut's ends, as `snap` asked.
  readonly keyframes?: ReadonlyArray<number>;
}

// One subtitle file the pass writes, cut, in the format its container
// takes, before it runs: `text`, what it writes; a bitmap track goes in as
// served, with none.
export interface SubtitleWrite {
  readonly from: SubtitleFile;
  readonly served: Served;
  readonly format: EmbedFormat;
  readonly to: string;
  readonly text?: string;
}

export interface Decided {
  readonly _tag: "make";
  readonly make: Omit<Make, "output">;
  // The pass keeps every picture and sound stream of its inputs.
  readonly whole: boolean;
  // Each picture and sound the pass takes, in the order its file holds each
  // kind, with its file and the seconds that file says it lasts, less what
  // the pass cuts; none where the file says nothing or holds a range.
  readonly taken: ReadonlyArray<{
    readonly path: string;
    readonly kind: "picture" | "sound";
    readonly seconds?: number;
  }>;
  readonly convert: boolean;
  // In bits/s: a converted picture that came out at a higher rate is made
  // again under it (`encodeOf`).  `soundRate`: the made file's sound, for a
  // made file that names no stream's rate, as Matroska's: a copied track
  // keeps the download's, a converted one the rate it is made at; absent
  // when a track's is unknown, and then the whole file's rate stands for the
  // picture's.
  readonly holdTo?: number;
  readonly soundRate?: number;
  readonly replaced?: Passed["replaced"];
  readonly writes: ReadonlyArray<SubtitleWrite>;
  // The cover to make a JPEG of first, at `make.cover`: an image file, or
  // an input's cover stream.  Absent when `make.cover` is the thumbnail.
  readonly cover?: { readonly from: string; readonly stream?: number; readonly square?: true };
  readonly embedded: Embedded;
  readonly cut: CutDone;
  readonly notices: ReadonlyArray<MediaNotice>;
  // The sound streams whose loudness the pass measures before it makes the
  // file, for even loudness, in the order the output's sound tracks come
  // out, and whether the make adjusts them.  Each is measured over the
  // stretches of its file the cut keeps, when it cuts.
  readonly measure?: {
    readonly tracks: ReadonlyArray<{
      readonly path: string;
      readonly stream: number;
      readonly keep?: ReadonlyArray<Kept>;
    }>;
    readonly adjust?: true;
  };
  // The picture whose keyframes near the ends of `keep`, the stretches asked
  // for in its file's own time, are read before deciding again: a cut of a
  // copied picture lands on them.  `length`: the picture's own, when known.
  readonly snap?: {
    readonly path: string;
    readonly index: number;
    readonly keep: ReadonlyArray<Kept>;
    readonly length?: number;
  };
}

// Every encoder Convert may run, by FFmpeg's name, with Arroxy's numbers
// for each Conversion quality word (the encoder's own quality scale) and
// speed word (its preset), its codec, where it runs, and its name for
// people.  The processor's (x264, x265 and SVT-AV1 CRF) come first;
// VideoToolbox's scale runs the other way, a higher number a better
// picture, and it has no preset.  Settings' `encoders` replaces any number
// on this computer.
//
// A word means one look per codec: the processor's numbers are the anchors
// (x264 18/22/26, x265 20/24/28, SVT-AV1 28/32/38, each at its Automatic
// preset), and each card's number for a word is the one whose VMAF (v0.6.1,
// against the source) matched the anchor's, interpolated over a sweep and
// averaged over three sources.  Measured on an RTX 4090 (driver 620.73,
// preset p4) with FFmpeg 9.0.2 jf8.1.3, 2026-12-18:
//   Dog Cart (archive.org DogCart1947, 640x480 H.264, 23.7 s),
//   Sintel (archive.org sintel-2048-stereo, 2048x872 H.264, 60 s from 2:00),
//   Tears of Steel (archive.org Tears-of-Steel 1080p mp4, 864x360 H.264,
//   60 s from 1:00).
//   Anchor VMAF at Automatic, by source:  SVT-AV1 61.6 78.0 82.5,
//   x265 60.1 78.9 82.1, x264 61.8 80.6 83.3.
//   Matched CQ on the three sources in order, and the number taken, for
//   Higher, Automatic and Smaller files:
//     av1_nvenc   27.8 35.7 33.6 -> 32,  30.3 37.4 35.7 -> 34,  34.4 40.0 38.8 -> 38
//     hevc_nvenc  22.6 24.9 26.0 -> 24,  26.3 28.9 29.4 -> 28,  30.2 32.8 32.9 -> 32
//     h264_nvenc  21.2 21.3 24.3 -> 22,  24.8 25.1 27.7 -> 26,  28.4 29.1 31.2 -> 30
// At Automatic on Sintel, NVENC's AV1 went from 2.88 times the download's
// picture (CQ 24, H.264's number on AV1's 0-63 scale) to 1.05 times, at
// 0.87 times SVT-AV1's size for the same VMAF.  Unmeasured, for want of the
// hardware: Quick Sync (ICQ, 1-51 for every codec, as x264's CRF), AMD
// (constant QP, 0-51 for H.264 and H.265, AV1's quantizer index 0-255 as
// SVT-AV1's CRF times 4) and VideoToolbox.
export interface EncoderSpec {
  readonly codec: Encode["codec"];
  readonly on: "cpu" | "gpu";
  readonly name: string;
  readonly quality: Readonly<Record<Convert["quality"], number>>;
  readonly speed?: Readonly<Record<Convert["speed"], string>>;
  readonly higherIsBetter?: true;
  // How a picture that came out too large is made smaller (`madeSmaller`):
  // `halves`, the steps of the quality number that halve its rate, and
  // `last`, the lowest quality the scale has.  Absent where that wasn't
  // measured, or did no better than a peak limit.
  readonly steps?: { readonly halves: number; readonly last: number };
}
const presets = { faster: "fast", auto: "medium", slower: "slow" } as const;
const gpu = (
  codec: Encode["codec"],
  name: string,
  quality: EncoderSpec["quality"],
  more: Partial<EncoderSpec> = {},
): EncoderSpec => ({ codec, on: "gpu", name, quality, ...more });
const nvenc = { speed: { faster: "p2", auto: "p4", slower: "p6" } } as const;
const qsv = { speed: { faster: "veryfast", auto: "medium", slower: "veryslow" } } as const;
const amf = { speed: { faster: "speed", auto: "balanced", slower: "quality" } } as const;
const videotoolbox = {
  higherIsBetter: true as const,
  steps: { halves: 15, last: 1 },
} as const;
// On a 0-51 scale like x264's and x265's CRF.
const qp51 = { higher: 18, auto: 22, smaller: 26 } as const;
const vt = { higher: 70, auto: 62, smaller: 50 } as const;
export const encoderSpecs: Readonly<Record<string, EncoderSpec>> = {
  libx264: {
    codec: "h264",
    on: "cpu",
    name: "x264",
    quality: { higher: 18, auto: 22, smaller: 26 },
    speed: presets,
    steps: { halves: 8.5, last: 51 },
  },
  libx265: {
    codec: "hevc",
    on: "cpu",
    name: "x265",
    quality: { higher: 20, auto: 24, smaller: 28 },
    speed: presets,
  },
  libsvtav1: {
    codec: "av1",
    on: "cpu",
    name: "SVT-AV1",
    quality: { higher: 28, auto: 32, smaller: 38 },
    speed: { faster: "10", auto: "8", slower: "5" },
    steps: { halves: 15, last: 63 },
  },
  h264_videotoolbox: gpu("h264", "Apple VideoToolbox", vt, videotoolbox),
  hevc_videotoolbox: gpu("hevc", "Apple VideoToolbox", vt, videotoolbox),
  h264_nvenc: gpu("h264", "NVIDIA NVENC", { higher: 22, auto: 26, smaller: 30 }, nvenc),
  hevc_nvenc: gpu(
    "hevc",
    "NVIDIA NVENC",
    { higher: 24, auto: 28, smaller: 32 },
    { ...nvenc, steps: { halves: 6.5, last: 51 } },
  ),
  // AV1's CQ runs 0-63, H.264's and H.265's 0-51.
  av1_nvenc: gpu(
    "av1",
    "NVIDIA NVENC",
    { higher: 32, auto: 34, smaller: 38 },
    { ...nvenc, steps: { halves: 10, last: 63 } },
  ),
  h264_qsv: gpu("h264", "Intel Quick Sync", { higher: 20, auto: 24, smaller: 28 }, qsv),
  hevc_qsv: gpu("hevc", "Intel Quick Sync", { higher: 20, auto: 24, smaller: 28 }, qsv),
  av1_qsv: gpu("av1", "Intel Quick Sync", { higher: 20, auto: 24, smaller: 28 }, qsv),
  h264_amf: gpu("h264", "AMD AMF", qp51, amf),
  hevc_amf: gpu("hevc", "AMD AMF", qp51, amf),
  // AV1's quantizer index, 0-255: SVT-AV1's CRF times 4.
  av1_amf: gpu("av1", "AMD AMF", { higher: 112, auto: 128, smaller: 152 }, amf),
};
// The processor's encoder for each codec.
export const softwareEncoder: Readonly<Record<Encode["codec"], string>> = {
  h264: "libx264",
  hevc: "libx265",
  av1: "libsvtav1",
};

// A user's numbers for some encoders (Settings' `encoders`), over Arroxy's.
export type EncoderNumbers = ReadonlyArray<{
  readonly encoder: string;
  readonly quality?: Partial<Readonly<Record<Convert["quality"], number>>>;
  readonly speed?: Partial<Readonly<Record<Convert["speed"], string>>>;
}>;
// An encode on `encoder`, in its numbers for Convert's words: the user's
// where they set one, else Arroxy's.
export const onEncoder = (
  e: Encode,
  encoder: string,
  c: Convert,
  numbers: EncoderNumbers = [],
): Encode => {
  const spec = encoderSpecs[encoder]!;
  const own = numbers.find((n) => n.encoder === encoder);
  const speed = own?.speed?.[c.speed] ?? spec.speed?.[c.speed];
  const { speed: _speed, encoder: _encoder, ...rest } = e;
  return {
    ...rest,
    ...(spec.on === "gpu" ? { encoder } : {}),
    quality: own?.quality?.[c.quality] ?? spec.quality[c.quality],
    ...(speed === undefined ? {} : { speed }),
  };
};

/**
 * `e` for a second run, after a first came out at `made` bits/s where at most
 * `rate` was wanted: at a lower quality, which takes from every scene alike,
 * or, where the encoder has no `steps` or its scale ends first, under a peak
 * limit (`Encode.maxRate`), which takes it all from the busy ones.
 *
 * Measured with FFmpeg 9.0.2 on Big Buck Bunny and camera clips (Xiph's
 * old_town_cross, in_to_tree and crowd_run), 1080p taken from 60 to 30 fps:
 * a rate halves every 11.1 to 14.1 of SVT-AV1's steps, 6.0 to 8.4 of x264's,
 * 12.1 to 15.0 of VideoToolbox's, and on an RTX 4090 every 5.4 to 6.2 of
 * NVENC's for H.265 and 7.9 to 9.6 for AV1.  The aim is 5 % under `rate`, so
 * that most pictures unlike these come out under it too.  It is a guess: one
 * whose rate falls slower, as a plain picture's does on Apple's H.265 and a busy
 * one's on x264, is above `rate` still, and then the peak limit is asked for.
 * Apple's H.264 has a floor nothing takes it under; a picture there stays
 * larger, and the pass's notice says so.  VMAF against the download, film and
 * clips, under a peak limit and as here:
 *   SVT-AV1 88.5 78.8 -> 95.5 89.3,  x264 92.7 90.6 -> 93.5 91.8,
 *   VideoToolbox's H.264 67.2 69.0 -> 79.6 74.1, its H.265 74.0 74.9 -> 85.5 77.1,
 *   NVENC's H.265 90.8 86.9 -> 92.8 88.0, its AV1 (the clips) 87.0 -> 91.1.
 * x265 keeps the peak limit, which cost it nothing (86.3 -> 85.4), and so does
 * NVENC's H.264, no better on both (89.8 88.1 -> 92.2 86.2).
 */
export const madeSmaller = (e: Encode, made: number, rate: number): Encode => {
  const spec = encoderSpecs[e.encoder ?? softwareEncoder[e.codec]];
  const capped = { ...e, maxRate: rate };
  if (spec?.steps === undefined) return capped;
  const down = Math.ceil(spec.steps.halves * Math.log2(made / (rate * 0.95)));
  const quality = spec.higherIsBetter ? e.quality - down : e.quality + down;
  const past = spec.higherIsBetter ? quality < spec.steps.last : quality > spec.steps.last;
  return past ? capped : { ...e, quality };
};

// The frame rates editors and players expect; a picture's average within
// 3 % of one takes the nearest.
const standardRates = [
  24000 / 1001,
  24,
  25,
  30000 / 1001,
  30,
  48,
  50,
  60000 / 1001,
  60,
  120000 / 1001,
  120,
];
const steadyRate = (avg: number): number => {
  const off = (r: number) => Math.abs(avg - r) / r;
  const near = standardRates.reduce((a, b) => (off(b) < off(a) ? b : a));
  return off(near) <= 0.03 ? near : Math.round(avg);
};

// The rate a picture at `from` is brought down to for the cap `cap`: the cap,
// or for a picture at a broadcast rate, 1000/1001 of a whole one, the cap's own
// such rate, which reads as the cap: 59.94 at 30 is 29.97, every second
// picture, where 30 would now and then keep two neighbours.
const broadcast = [24000 / 1001, 30000 / 1001, 60000 / 1001, 120000 / 1001];
const cappedRate = (from: number, cap: number): number =>
  broadcast.includes(from) && [24, 30, 48, 60].includes(cap) ? (cap * 1000) / 1001 : cap;

// How few bits a codec needs for the same look, by rank: the same rate in a
// codec ranked lower looks visibly worse.
const efficiency: Readonly<Record<VideoCodec, number>> = {
  av1: 3,
  hevc: 2,
  vp9: 2,
  h264: 1,
  vp8: 0,
  other: 0,
};

// A sound track's rate: its stream's own, else its file's when the file
// holds it alone; none otherwise.
const soundRateOf = (s: Stream, file: Inspected | undefined): number | undefined =>
  s.bitrate !== undefined && s.bitrate > 0
    ? s.bitrate
    : file?.bitrate !== undefined &&
        file.bitrate > 0 &&
        file.streams.filter((t) => t.kind === "picture" || t.kind === "sound").length === 1
      ? file.bitrate
      : undefined;

// The rate, in bits/s, of the picture `s` of the file `file` describes: the
// stream's own, else the file's less its sound streams' that say theirs; a
// Matroska file names no stream's rate, so there it holds the sound's too.
// None when neither says.
const pictureRate = (s: Stream, file: Inspected | undefined): number | undefined => {
  if (s.bitrate !== undefined && s.bitrate > 0) return s.bitrate;
  if (file?.bitrate === undefined || file.bitrate <= 0) return undefined;
  const sound = file.streams
    .filter((t) => t.kind === "sound")
    .reduce((sum, t) => sum + (t.bitrate ?? 0), 0);
  return file.bitrate > sound ? file.bitrate - sound : undefined;
};

// The encode Convert makes of `s`, the picture taken at `rate` bits/s, and
// why; none when it already is what Convert asks.  H.264 is a file every
// app plays: 8-bit 4:2:0, SDR, at a constant frame rate; H.265 and AV1 keep
// a picture's HDR and depth at 10 bits.  A fact the file doesn't say never
// converts.  `holdTo`: below Higher, a picture going into a codec no less
// efficient than its own is made again when it came out at a higher rate than
// the download's (`madeSmaller`); Higher, and a picture going into a less
// efficient codec, which the same rate would visibly spoil, may grow, and the
// pass's notice says so.  A picture above the cap
// `c.frameRate` is brought down to it, for that alone in the codec `rateCodec`
// gives.  `on`: what that reads of this computer and the output.
export const encodeOf = (
  c: Convert,
  s: Stream,
  rate?: number,
  on: { readonly cards: ReadonlyArray<string>; readonly container?: string } = { cards: [] },
):
  | {
      readonly encode: Encode;
      readonly notices: ReadonlyArray<MediaNotice>;
      readonly holdTo?: number;
    }
  | undefined => {
  const deep = s.hdr === true || (s.bitDepth ?? 8) > 8;
  const over = overCap(s.frameRate, c.frameRate);
  const to =
    c.to ??
    (over
      ? rateCodec(s.codec, {
          deep: deep || (s.chroma !== undefined && s.chroma !== "420"),
          cards: on.cards,
          container: on.container,
        })
      : undefined);
  if (to === undefined) return undefined;
  const spec = encoderSpecs[softwareEncoder[to]]!;
  const from = (s.codec ?? "other") as VideoCodec;
  const capped = c.quality !== "higher" && rate !== undefined && efficiency[to] >= efficiency[from];
  const base = { codec: to, quality: spec.quality[c.quality], speed: spec.speed![c.speed] };
  const held = capped ? { holdTo: rate } : {};
  const steady = s.frameRate === undefined ? undefined : steadyRate(s.frameRate);
  const lower = over ? cappedRate(steady!, c.frameRate!) : undefined;
  // A picture whose frames come at varying times has no steady rate of its own.
  const lowered =
    s.variableFrameRate === true || lower === undefined ? {} : { loweredFrom: steady! };
  const slowed: ReadonlyArray<MediaNotice> =
    lower === undefined
      ? []
      : [
          {
            code: "frame_rate_converted",
            params: {
              to: c.frameRate!,
              from: Math.round(steady!),
              ...(c.served === undefined ? { why: "download" } : { why: "site", height: c.served }),
              motion:
                Math.abs(steady! / lower - Math.round(steady! / lower)) < 0.01 ? "even" : "uneven",
            },
          },
        ];
  // Only a codec picked is a reason of its own to convert.
  const changed: ReadonlyArray<MediaNotice> =
    c.to === undefined || s.codec === to
      ? []
      : [{ code: "picture_converted", params: { from, to } }];
  if (to !== "h264") {
    if (s.codec === to && !over) return undefined;
    return {
      ...held,
      encode: {
        ...base,
        depth: deep ? 10 : 8,
        ...(lower === undefined ? {} : { frameRate: lower, ...lowered }),
      },
      notices: [...changed, ...slowed],
    };
  }
  const unplayable =
    s.hdr === true ||
    (s.bitDepth !== undefined && s.bitDepth !== 8) ||
    (s.chroma !== undefined && s.chroma !== "420") ||
    s.variableFrameRate === true;
  if (s.codec === "h264" && !unplayable && !over) return undefined;
  const sdr = s.hdr === true;
  return {
    ...held,
    encode: {
      ...base,
      depth: 8,
      ...(sdr ? { sdr: true as const } : {}),
      ...(steady === undefined ? {} : { frameRate: lower ?? steady }),
      ...lowered,
    },
    notices: [
      ...(s.codec === "h264" && unplayable && c.to !== undefined
        ? [{ code: "picture_made_playable", params: {} } as const]
        : changed),
      ...slowed,
      ...(sdr ? [{ code: "made_sdr", params: {} } as const] : []),
    ],
  };
};

// The longest a picture may start after its file, in ms, to count as the
// file's own shift: one LC-AAC frame, 1024 samples at 44.1 kHz and 23 ms.
const AAC_FRAME_MS = 24;

// Where a whole file's time 0 lies in the item's time, in ms, when the file's
// picture starts a little after the file does: a muxer's shift of the file's
// whole timeline (FFmpeg 8.1's Matroska moves everything later by the
// sound's priming, one AAC frame) shows as that and nothing else says it, so
// the picture's first frame within a frame, or within an AAC frame, of the
// file's start is the item's 0.  The file starts that much before the item.
const shiftOf = (i: Inspected | undefined): number | undefined => {
  const after = i?.pictureStart;
  const rate = i?.streams.find((t) => t.kind === "picture")?.frameRate;
  return after !== undefined && after < Math.max(AAC_FRAME_MS, rate === undefined ? 0 : 1000 / rate)
    ? -after
    : undefined;
};

// The most languages a notice names.
const NAMED = 5;
// How a notice names sound tracks left out, by the language of each.
const namedOf = (left: ReadonlyArray<string | undefined>) => {
  const all = [...new Set(left.flatMap((l) => l ?? []))];
  const languages = all.slice(0, NAMED);
  const named =
    languages.length === 0
      ? ("none" as const)
      : all.length === languages.length && !left.includes(undefined)
        ? ("all" as const)
        : ("some" as const);
  return { count: left.length, languages, named };
};

// The sound streams a pass takes of `held`, all its file holds, the planned
// ones first, by the choice of sound tracks (`PassInput.soundTracks`), and
// what its user is told of the rest.  Where the file type a stream put first
// makes (`typeOf`) holds one sound track, it is the one Automatic would take
// of those that come in that type, as the planner takes one.
const soundsOf = (
  held: ReadonlyArray<{ readonly stream: Stream; readonly language: string | undefined }>,
  choice: SoundTracks,
  language: string | undefined,
  typeOf: (first: Stream) => Container,
): { readonly take: ReadonlyArray<Stream>; readonly notices: ReadonlyArray<MediaNotice> } => {
  const parts = held.map(({ stream, language: l }) => ({
    id: String(stream.index),
    kind: "sound" as const,
    ...(l === undefined ? {} : { language: l }),
    ...(stream.plays === true ? { siteDefault: true as const } : {}),
    ...(stream.aside === true ? { audioDescription: true as const } : {}),
  }));
  const known = language === undefined ? {} : { language };
  const streamOf = (id: string) => held.find((h) => String(h.stream.index) === id)!.stream;
  const chosen = tracks(parts, choice, known);
  const typeOfPart = (p: { readonly id: string }) => typeOf(streamOf(p.id));
  const type = typeOfPart(chosen.take[0]!);
  const one = chosen.take.length > 1 && holdsOneSound(type);
  const take = one
    ? tracks(
        chosen.take.filter((p) => typeOfPart(p) === type),
        { _tag: "auto" },
        known,
      ).take
    : chosen.take;
  const left = parts.filter((p) => !take.some((x) => x.id === p.id));
  return {
    take: take.map((p) => streamOf(p.id)),
    notices: [
      ...(chosen.honored
        ? []
        : [{ code: "not_honored", params: { choice: "soundTracks" } } as const]),
      ...(left.length === 0
        ? []
        : [
            {
              code: "sound_tracks_left_out",
              params: {
                ...namedOf(left.map((p) => p.language)),
                ...(!holdsOneSound(type)
                  ? { why: "choice" as const }
                  : {
                      why:
                        chosen.take.length === parts.length ? ("type" as const) : ("both" as const),
                      container: type,
                    }),
              },
            } as const,
          ]),
    ],
  };
};

// What the pass makes from the inspected inputs: the streams it takes from
// each, the container, whether sound is copied or converted, and what it
// embeds and cuts.  `none` when one input already is the output: one file
// holding exactly the streams taken, in the container the choices call
// for, with nothing to embed or cut; or any one asked for as it came.
// `lacks` when the inputs hold less than
// was asked, with what they do hold (`PassEnded`).  `holds_one` when the
// output would take the place of a file with more sound tracks than its type
// holds.  Pure.
export const decide = (
  input: PassInput,
  inspected: ReadonlyArray<Inspected>,
  facts: Facts = {},
):
  | {
      readonly _tag: "none";
      readonly container: Container;
      readonly replaced?: Passed["replaced"];
      readonly embedded: Embedded;
      readonly cut: CutDone;
      readonly notices: ReadonlyArray<MediaNotice>;
    }
  | Decided
  | { readonly _tag: "holds_one"; readonly container: Container }
  | { readonly _tag: "lacks"; readonly has: ReadonlyArray<string> } => {
  const [came, ...beside] = input.files;
  if (input.asItCame === true && came !== undefined && beside.length === 0)
    return {
      _tag: "none",
      // A file of any type, such as a `.mov`, which no pass would write.
      container: path.extname(came.path).slice(1).toLowerCase() as Container,
      embedded: { subtitles: [], chapters: false, tags: false, cover: false },
      cut: {},
      notices: [],
    };
  const takes: Array<{ file: number; stream: Stream; part: string }> = [];
  const primary = (l: string) => languageKey(l).split("-")[0];
  // The stream of each part a file holds, whether or not it is taken: by its
  // language, two of one language in the file's order, then those left in it.
  const streamsIn = input.files.map((f, i) => {
    const found = new Map<string, Stream>();
    const free = [...(inspected[i]?.streams ?? [])];
    const match = (fits: (s: Stream, language: string | undefined) => boolean) => {
      for (const part of f.parts) {
        const kind = part === "picture" ? "picture" : "sound";
        if (found.has(part) || !(input.parts.includes(part) || part.startsWith("sound"))) continue;
        const at = free.findIndex((s) => s.kind === kind && fits(s, input.languages[part]));
        if (at >= 0) found.set(part, free.splice(at, 1)[0]!);
      }
    };
    match(
      (s, l) => l !== undefined && s.language !== undefined && primary(s.language) === primary(l),
    );
    match(() => true);
    return found;
  });
  for (const part of input.parts) {
    const file = input.files.findIndex((f) => f.parts.includes(part));
    const stream = streamsIn[file]?.get(part);
    if (stream !== undefined) takes.push({ file, stream, part });
  }
  const held = inspected
    .flatMap((i) => i.streams)
    .filter((s) => s.kind === "picture" || s.kind === "sound");
  const left = input.parts.filter((p) => !takes.some((t) => t.part === p));
  const lacking = left.length > 0;
  const sound = (s: { readonly kind: string }) => s.kind === "sound";
  const heard = takes.filter((t) => sound(t.stream)).length;
  const leaves =
    lacking &&
    ((input.leavesOut === true && takes.length > 0 && held.length === takes.length) ||
      (input.own !== undefined &&
        heard > 0 &&
        heard === held.filter(sound).length &&
        !left.includes("picture")));
  if (lacking && !leaves)
    return {
      _tag: "lacks",
      has:
        takes.length > 0
          ? takes.map((t) => t.part)
          : // A clip with no sound asked for its sound alone holds nothing
            // asked for: the task can then offer what it does hold.
            (["picture", "sound"] as const).filter(
              (kind) => inspected.length === 1 && held.some((s) => s.kind === kind),
            ),
    };

  const embed = input.embed ?? {};
  // The kind of what is left: a file with a picture and one of two sounds
  // asked for is still the video.
  const pictured = takes.some((t) => t.part === "picture");
  const output =
    !leaves || (pictured && takes.length > 1) ? input.made : pictured ? "picture" : "audio";
  const visual = output !== "audio";
  const supplied = visual ? (embed.subtitles ?? []) : [];
  const served = supplied.map((f, i) => facts.served?.[i] ?? servedOf(f.path));
  // The inputs' own subtitle tracks, kept while subtitles are embedded and
  // no file of their language replaces them.
  const heldTracks =
    visual && embed.subtitles !== undefined
      ? input.files.flatMap((_, file) =>
          (inspected[file]?.streams ?? [])
            .filter((s) => s.kind === "subtitle")
            .map((stream) => ({ file, stream })),
        )
      : [];
  // A file keeps a language without its region, so its tag may be the shorter.
  const ownTracks = heldTracks.filter(
    (o) => embed.without?.some((l) => takesLanguage(o.stream.language ?? "und", l)) !== true,
  );
  const keptBeside = (files: ReadonlyArray<SubtitleFile>) => {
    const languages = new Set(files.map((f) => languageKey(f.language)));
    return ownTracks.filter((o) => !languages.has(languageKey(o.stream.language ?? "und")));
  };
  const own = keptBeside(supplied);

  const picTake = takes.find((t) => t.part === "picture");
  const picStream = picTake?.stream;
  // The language a sound is tagged with: the one its offer knew, but for a
  // finished file's track, whose own tag was written when it was picked.
  const languageOf = (t: { readonly stream: Stream; readonly part: string }) => {
    const [known, own] = [input.languages[t.part], t.stream.language];
    return input.own !== undefined &&
      own !== undefined &&
      (known === undefined || primary(known) !== primary(own))
      ? own
      : known;
  };
  // The sounds, and those their file holds that no part names.
  const planned = takes.filter((t) => t.part !== "picture");
  const heardIn = planned[0]?.file;
  const unlisted =
    heardIn === undefined || input.soundTracks === undefined
      ? []
      : (inspected[heardIn]?.streams ?? []).filter(
          (s) =>
            s.kind === "sound" &&
            !takes.some((t) => t.file === heardIn && t.stream.index === s.index),
        );
  const typeOf = (first: Stream) =>
    containerFor(
      output,
      input.container,
      picStream?.codec as Parameters<typeof containerFor>[2],
      first.codec as AudioCodec | undefined,
      [],
    ).container;
  const tracksAsked = input.soundTracks;
  const replaces = tracksAsked !== undefined && "replaces" in tracksAsked;
  if (replaces && planned.length + unlisted.length > 1) {
    const type = typeOf(planned[0]!.stream);
    if (holdsOneSound(type)) return { _tag: "holds_one", container: type };
  }
  const chosen =
    tracksAsked === undefined || unlisted.length === 0
      ? undefined
      : soundsOf(
          [
            ...planned.map((t) => ({
              stream: t.stream,
              language: languageOf(t) ?? t.stream.language,
            })),
            ...unlisted.map((stream) => ({ stream, language: stream.language })),
          ],
          "replaces" in tracksAsked ? { _tag: "all" } : tracksAsked.choice,
          "replaces" in tracksAsked ? undefined : tracksAsked.language,
          typeOf,
        );
  if (chosen !== undefined)
    takes.splice(
      0,
      takes.length,
      ...takes.filter((t) => t.part === "picture"),
      ...chosen.take.map(
        (stream) =>
          planned.find((t) => t.stream.index === stream.index) ?? {
            file: heardIn!,
            stream,
            part: "",
          },
      ),
    );
  const conversion =
    picTake === undefined || input.convert === undefined
      ? undefined
      : encodeOf(
          input.convert,
          picTake.stream,
          pictureRate(picTake.stream, inspected[picTake.file]),
          {
            cards: facts.cards ?? [],
            ...(input.container.video === undefined ? {} : { container: input.container.video }),
          },
        );
  const encode = conversion?.encode;
  const pic = encode?.codec ?? picStream?.codec;
  const sounds = takes.filter((t) => t.part !== "picture");
  const firstSound = sounds[0]?.stream.codec as AudioCodec | undefined;
  const c = containerFor(
    output,
    input.convert?.to === "h264" ? mp4First(input.container) : input.container,
    pic as Parameters<typeof containerFor>[2],
    firstSound,
    [...served.map(subtitleKind), ...own.map((o) => streamKind(o.stream))],
  );
  const container = c.container;
  const notices: Array<MediaNotice> = [
    // A finished file made again lacks no more than it did.
    ...(!leaves || input.own !== undefined
      ? []
      : heard > 0 && !left.includes("picture")
        ? [
            {
              code: "sound_tracks_left_out",
              params: { ...namedOf(left.map((p) => input.languages[p])), why: "empty" },
            } as const,
          ]
        : [
            {
              code: "taken_as_served",
              params: {
                kind: lackedOf(
                  input.made,
                  takes.map((t) => t.part),
                ),
              },
            } as const,
          ]),
    ...(chosen?.notices ?? []),
    ...(conversion?.notices ?? []),
  ];
  if (c.forced !== undefined) notices.push({ code: "container_forced", params: c.forced });
  // A required codec the container holds is what every track becomes.
  const required =
    input.soundCodec !== undefined && fits(container, undefined, input.soundCodec) === "copy"
      ? input.soundCodec
      : undefined;
  const convert = sounds.some((t) =>
    encodesSound(container, t.stream.codec as AudioCodec | undefined, required),
  );
  const replaced = c.replaced === undefined ? {} : { replaced: c.replaced };
  const soundRate = convert
    ? input.bitrate === undefined
      ? undefined
      : input.bitrate * sounds.length
    : sounds.reduce<number | undefined>((sum, t) => {
        const r = soundRateOf(t.stream, inspected[t.file]);
        return sum === undefined || r === undefined ? undefined : sum + r;
      }, 0);

  // ---- the cut: a section's one stretch, or SponsorBlock's segments out,
  // in the item's time, which a ranged file's length doesn't tell

  // A ranged file's `starts` is its first keyframe's place in the item,
  // counted from the file's own start, as the keyframes are, so it has a
  // muxer's shift in it already.
  const startOf = (file: number) => input.files[file]?.starts ?? shiftOf(inspected[file]);
  const lengthOf = (files: ReadonlyArray<Inspected>) => {
    const longest = Math.max(0, ...files.map((i) => (i.duration ?? 0) * 1000));
    return longest > 0 ? longest : undefined;
  };
  // How long a stream taken runs, in seconds, as its file says.
  const secondsOf = (t: (typeof takes)[number]): number | undefined => {
    const { streams = [], duration } = inspected[t.file] ?? {};
    // A file's length is its longest stream's, so it stands for one alone.
    const alone = streams.filter((x) => x.kind === "picture" || x.kind === "sound").length === 1;
    return t.stream.duration ?? (alone ? duration : undefined);
  };
  const durationMs = lengthOf(
    inspected.filter((_, file) => input.files[file]?.starts === undefined),
  );
  const section = input.section;
  const sb = section === undefined ? input.sponsorBlock : undefined;
  const cutBy: Cut =
    section !== undefined
      ? {
          section: {
            ...(section.from === undefined ? {} : { from: section.from }),
            ...(section.to === undefined ? {} : { to: section.to }),
          },
        }
      : sb?.mode === "cut"
        ? { segments: sb.segments }
        : {};
  const asked = keptOf(cutBy, durationMs);
  const picture = takes.find((t) => t.part === "picture");
  // A copied picture is cut on its keyframes (ARCHITECTURE.md, Engines, "An
  // engine is a downloader"): SponsorBlock's stretches move onto them
  // (`snapKept`), and a section's start onto the keyframe the copy begins on,
  // at or before it, and its end onto the one nearest it past its start, so no
  // copy runs on past the end or stops mid-way, and the stretch kept is the
  // one the file holds.  The file's own end, where a copy stops as cleanly,
  // counts as one: no keyframe marks it, and the stretch after the last
  // keyframe would be lost.
  // Keyframes are read in the picture file's own time, which for a file
  // that starts part way into the item is shifted by where it starts.
  const sectionEnd = asked?.[0]?.to;
  const onKeyframes =
    picture !== undefined &&
    asked !== undefined &&
    ((sb?.mode === "cut" && sb.cut !== "exact") || section?.cut === "keyframes");
  const offset = (picture === undefined ? undefined : startOf(picture.file)) ?? 0;
  const end =
    section !== undefined &&
    onKeyframes &&
    facts.keyframes !== undefined &&
    sectionEnd !== undefined
      ? nearestAfter(facts.keyframes, sectionEnd - offset, asked![0]!.from - offset)
      : undefined;
  const ranged = picture !== undefined && input.files[picture.file]?.starts !== undefined;
  const pictureLength = picture === undefined ? undefined : secondsOf(picture);
  const wholeEnd = Math.round(durationMs ?? 0);
  // The other places a copy may stop, to the millisecond of the item's time:
  // a whole file's end and its picture's own, or of files that each hold a
  // stretch, where any of them ends, so no sound that ends before the picture
  // leaves a silent tail. Such a sound's end falls between keyframes, so of
  // its last few pictures some may be missing: less is lost than back to the
  // keyframe before.
  const stops = ranged
    ? takes.flatMap(({ file }) => {
        const [starts, length] = [startOf(file), inspected[file]?.duration];
        return starts === undefined || length === undefined
          ? []
          : [Math.round(starts + length * 1000)];
      })
    : [Math.round((pictureLength ?? 0) * 1000), wholeEnd];
  // The one nearest the end asked, the later of two as near.
  const nearest =
    end === undefined
      ? sectionEnd
      : [end + offset, ...stops.filter((s) => s > asked![0]!.from + 1)].reduce((best, s) => {
          const by = Math.abs(s - sectionEnd!) - Math.abs(best - sectionEnd!);
          return by < 0 || (by === 0 && s > best) ? s : best;
        });
  // A whole file cut to its end has no `to`, as one asked without an end.
  const to = end !== undefined && !ranged && nearest === wholeEnd ? undefined : nearest;
  const start =
    section !== undefined && onKeyframes && facts.keyframes !== undefined
      ? keyframeAtOrBefore(facts.keyframes, asked![0]!.from - offset)
      : undefined;
  const snapped =
    !onKeyframes || facts.keyframes === undefined
      ? asked
      : section === undefined
        ? snapKept(
            asked!,
            facts.keyframes.map((k) => k + offset),
            durationMs,
          )
        : [
            {
              from: start === undefined ? asked![0]!.from : start + offset,
              ...(to === undefined ? {} : { to }),
            },
          ];
  const kept = snapped === undefined || snapped.length === 0 ? undefined : snapped;
  // Each file's stretches in its own time: one that starts part way into the
  // item is cut as a whole one is, the stretches shifted by where it starts
  // (the keyframe it starts on is at or before the section's start, as a
  // whole file's copy would be).
  const keepOf = (file: number): ReadonlyArray<Kept> | undefined => {
    const starts = startOf(file);
    if (kept === undefined || starts === undefined) return kept;
    return kept.map((k) => ({
      from: Math.max(0, k.from - starts),
      ...(k.to === undefined ? {} : { to: k.to - starts }),
    }));
  };
  const cutsMedia = takes.some((t) => keepOf(t.file) !== undefined);
  const snap =
    onKeyframes && facts.keyframes === undefined
      ? {
          path: input.files[picture.file]!.path,
          index: picture.stream.index,
          keep: asked.map((k) => ({
            from: k.from - offset,
            ...(k.to === undefined ? {} : { to: k.to - offset }),
          })),
          ...(pictureLength === undefined ? {} : { length: pictureLength * 1000 }),
        }
      : undefined;
  const exact =
    (section?.cut === "exact" || (sb?.mode === "cut" && sb.cut === "exact")) && cutsMedia;
  const first = kept?.[0];
  const cut: CutDone =
    section !== undefined
      ? first === undefined
        ? {}
        : {
            section: {
              from: first.from,
              ...(first.to === undefined ? {} : { to: first.to }),
              exact: section.cut === "exact",
            },
            kept: [first],
          }
      : sb === undefined || (kept === undefined && sb.mode === "cut")
        ? {}
        : sb.mode === "cut"
          ? { segments: sb.segments, ...(kept === undefined ? {} : { kept }) }
          : sb.segments.length === 0
            ? {}
            : { marked: sb.segments };

  // ---- chapters: the site's, marked, or shifted and trimmed to the stretch
  // kept, a section's included, from where its file really starts
  let chapters: ReadonlyArray<Chapter> = [];
  if (holdsChapters(container)) {
    const site =
      embed.chapters === undefined || embed.chapters === "own"
        ? []
        : filledChapters(embed.chapters, durationMs);
    chapters =
      sb?.mode === "mark" ? markSegments(site, sb.segments, durationMs) : shiftChapters(site, kept);
  }

  // ---- subtitles: each file written in the format its container takes
  const writes: Array<SubtitleWrite> = [];
  const subInputs: Array<Make["inputs"][number]> = [];
  const embeddedSubs: Array<EmbeddedSubtitle> = [];
  const leftOut: Array<MediaNotice> = [];
  // What of the item the made file holds, by this pass's cut or an earlier one.
  const holds = cut.kept ?? embed.held;
  supplied.forEach((f, i) => {
    const kind = subtitleKind(served[i]!);
    const fit = subtitleFit(container, kind);
    // A bitmap track can't be cut apart from its media, so a cut drops it.
    if (fit === "no" || (kind === "bitmap" && holds !== undefined)) {
      leftOut.push({
        code: "track_dropped",
        params: { kind, container, language: f.language },
      });
      return;
    }
    const format = embedFormat(container, kind, fit);
    // A text track is written here, cut; one that holds nothing FFmpeg can
    // take is left out, never failing the file.
    let text: string | undefined;
    if (format !== "as_served") {
      const read = facts.texts?.[i];
      const made =
        read === undefined
          ? undefined
          : convertSubtitles(served[i]!, read, format, {
              automatic: f.automatic,
              kept: holds,
            });
      if (made === undefined || !made.words) {
        leftOut.push({
          code: "subtitle_left_out",
          params: { language: f.language, why: made === undefined ? "unreadable" : "no_words" },
        });
        return;
      }
      text = made.text;
    }
    if (fit === "plain")
      notices.push({ code: "styles_dropped", params: { container, language: f.language } });
    const to =
      format === "as_served" ? f.path : path.join(input.work, `embed.${i}.${f.language}.${format}`);
    writes.push({
      from: f,
      served: served[i]!,
      format,
      to,
      ...(text === undefined ? {} : { text }),
    });
    const codec = format === "as_served" ? undefined : subtitleAs(container, format);
    subInputs.push({
      path: to,
      streams: [
        {
          index: 0,
          kind: "subtitle",
          ...(codec === undefined ? {} : { codec }),
          language: f.language,
          ...(f.automatic
            ? { title: "Auto-generated" }
            : f.title === undefined
              ? {}
              : { title: f.title }),
        },
      ],
    });
    embeddedSubs.push({ language: f.language, automatic: f.automatic, site: true });
  });
  // A file left out replaces no track: the pass is decided again as though it
  // weren't here, so the container suits the track that stays.
  const written = writes.map((w) => w.from);
  if (keptBeside(written).length > own.length) {
    const goesIn = supplied.map((f) => written.includes(f));
    const again = decide({ ...input, embed: { ...embed, subtitles: written } }, inspected, {
      ...facts,
      served: served.filter((_, i) => goesIn[i]),
      ...(facts.texts === undefined ? {} : { texts: facts.texts.filter((_, i) => goesIn[i]) }),
    });
    return again._tag === "make" || again._tag === "none"
      ? { ...again, notices: [...again.notices, ...leftOut] }
      : again;
  }
  notices.push(...leftOut);
  const ownTaken = own.filter((o) => {
    const kind = streamKind(o.stream);
    const fit = subtitleFit(container, kind);
    if (fit === "no") {
      notices.push({
        code: "track_dropped",
        params: {
          kind,
          container,
          ...(o.stream.language === undefined ? {} : { language: o.stream.language }),
        },
      });
      return false;
    }
    if (fit === "plain")
      notices.push({
        code: "styles_dropped",
        params: { container, language: o.stream.language ?? "und" },
      });
    embeddedSubs.push({ language: o.stream.language ?? "und", automatic: false });
    return true;
  });

  // Which track a player shows by itself, in the order the file holds them:
  // the inputs' own, then those written into it.
  const newlyChosen =
    input.own === undefined ||
    embed.shows?.anew === true ||
    subInputs.length > 0 ||
    (embed.without?.length ?? 0) > 0;
  const playsAt = (n: number, had: boolean) =>
    (newlyChosen ? n === 0 && embed.shows?.none !== true : had) ? { plays: true as const } : {};
  const ownPlays = (o: (typeof ownTaken)[number]) =>
    playsAt(ownTaken.indexOf(o), o.stream.plays === true);

  // ---- the cover: the thumbnail, or the input's own; none where the
  // container holds none
  const ownCover = input.files
    .flatMap((f, file) =>
      (inspected[file]?.streams ?? [])
        .filter((s) => s.kind === "cover")
        .map((s) => ({ from: f.path, stream: s.index })),
    )
    .at(0);
  const coverFrom: { readonly from: string; readonly stream?: number } | undefined =
    embed.cover === undefined || !holdsCover(container)
      ? undefined
      : embed.cover.path !== undefined
        ? { from: embed.cover.path }
        : ownCover;
  const square = embed.cover?.square === true;
  const coverPath =
    coverFrom === undefined
      ? undefined
      : coverFrom.stream === undefined && facts.coverIsJpeg === true && !square
        ? coverFrom.from
        : path.join(input.work, "cover.jpg");

  const said =
    embed.tags === undefined
      ? undefined
      : tagsOf(embed.tags, ownSong(input, inspected, facts.today));
  // Beside the one the sound track brings, a description would stand twice.
  const brought =
    (container === "ogg" || container === "opus") &&
    said?.description !== undefined &&
    inspected[0]?.comment?.includes(said.description) === true;
  const { description: _, ...others } = said ?? {};
  const tags = brought ? others : said;
  const lyrics = lyricsFor(input, facts, inspected[0]?.lyrics, container, kept !== undefined);
  const ownChapters = embed.chapters === "own" && holdsChapters(container) && kept === undefined;
  const embedded: Embedded = {
    subtitles: embeddedSubs,
    ...(embeddedSubs.length === 0
      ? {}
      : {
          showsSubtitles: newlyChosen
            ? embed.shows?.none !== true
            : ownTaken.some((o) => o.stream.plays === true),
        }),
    chapters: chapters.length > 0 || ownChapters,
    tags: tags !== undefined,
    cover: coverPath !== undefined,
  };

  const only = input.files.length === 1 ? input.files[0] : undefined;
  // A track whose language the offer knows but its file doesn't say, as a
  // DASH stream's (the manifest says it), gets a pass that tags it.
  const untagged = sounds.some((t) => {
    const known = languageOf(t);
    return known !== undefined && known !== "und" && (t.stream.language ?? "und") === "und";
  });
  const nothingToEmbed =
    input.loudness === undefined &&
    tags === undefined &&
    chapters.length === 0 &&
    coverPath === undefined &&
    subInputs.length === 0 &&
    !cutsMedia &&
    // Embedding off leaves out the input's own tracks and cover.
    (inspected[0]?.streams ?? []).every(
      (s) =>
        s.kind === "picture" ||
        s.kind === "sound" ||
        s.kind === "other" ||
        (s.kind === "subtitle" &&
          ownTaken.some(
            (o) =>
              o.stream.index === s.index &&
              ownPlays(o).plays === s.plays &&
              subtitleAs(container, o.stream.codec as SubtitleCodec | undefined) === undefined,
          )),
    );
  if (
    only !== undefined &&
    !convert &&
    encode === undefined &&
    !untagged &&
    nothingToEmbed &&
    path.extname(only.path).slice(1).toLowerCase() === extensionOf(container) &&
    // As a stop during a downloader's last repair leaves a file that already
    // has its final name, which its next run takes as done.
    inspected[0]?.pieces !== true &&
    (inspected[0]?.streams.filter((s) => s.kind === "picture" || s.kind === "sound").length ??
      0) === takes.length
  )
    return { _tag: "none", container, ...replaced, embedded, cut, notices };

  const inputs = input.files
    .map((f, i) => ({
      path: f.path,
      ...(inspected[i]?.container === undefined ? {} : { format: inspected[i].container }),
      ...(takes.some((t) => t.file === i) && keepOf(i) !== undefined ? { keep: keepOf(i)! } : {}),
      streams: [
        ...takes
          .filter((t) => t.file === i)
          .map((t) => {
            const lang = t.part === "picture" ? undefined : languageOf(t);
            return {
              index: t.stream.index,
              kind: t.stream.kind,
              ...(lang === undefined || lang === "und" ? {} : { language: lang }),
            };
          }),
        ...ownTaken
          .filter((o) => o.file === i)
          .map((o) => {
            const codec = subtitleAs(container, o.stream.codec as SubtitleCodec | undefined);
            return {
              index: o.stream.index,
              kind: "subtitle" as const,
              ...(codec === undefined ? {} : { codec }),
              ...ownPlays(o),
            };
          }),
      ],
    }))
    .filter((x) => x.streams.length > 0);
  // How much of what a file holds is kept, in its own time.
  const heldOf = (file: number, end: number) => {
    const keep = keepOf(file)?.map((k) => ({ ...k, to: Math.min(k.to ?? end, end) }));
    return keep === undefined ? end : (keptLength(keep) ?? end);
  };
  // A subtitle left out can run past the picture and sound. Where the
  // remaining streams give their own lengths, check only what they cover.
  const ends = inspected.map((i, file) => {
    const dropped = i.streams.some(
      (s) => s.kind === "subtitle" && !ownTaken.some((o) => o.file === file && o.stream === s),
    );
    if (!dropped) return i.duration;
    const keptStreams = [...takes, ...ownTaken].filter((t) => t.file === file);
    const last = Math.max(0, ...keptStreams.map((t) => t.stream.duration ?? Infinity));
    return last > 0 && Number.isFinite(last) ? Math.min(last, i.duration ?? last) : i.duration;
  });
  // A ranged file starts before the section and may end before it.
  const mostKept = Math.max(
    0,
    ...ends.map((end, file) => (end === undefined ? 0 : heldOf(file, end * 1000))),
  );
  const limited = ends.some((end, file) => end !== inspected[file]?.duration);
  const length =
    (mostKept > 0 && (limited || durationMs === undefined)
      ? mostKept
      : kept === undefined
        ? durationMs
        : keptLength(kept, durationMs)) ?? lengthOf(inspected);
  // Whether the pass keeps every picture and sound stream of its inputs, so
  // its file is as long as the longest input unless it is cut: only then is a
  // shorter file a sign of a truncated source (`shortBy`).
  const whole = !inspected.some((i, file) =>
    i.streams.some(
      (s) =>
        (s.kind === "picture" || s.kind === "sound") &&
        !takes.some((t) => t.file === file && t.stream.index === s.index),
    ),
  );
  return {
    _tag: "make",
    whole,
    taken: input.files.flatMap((f, file) =>
      takes
        .filter((t) => t.file === file)
        .flatMap((t) => {
          const { kind } = t.stream;
          if (kind !== "picture" && kind !== "sound") return [];
          const seconds = secondsOf(t);
          if (seconds === undefined) return [{ path: f.path, kind }];
          return [{ path: f.path, kind, seconds: heldOf(file, seconds * 1000) / 1000 }];
        }),
    ),
    make: {
      inputs: [
        ...inputs,
        ...subInputs.map((x, n) => ({
          ...x,
          streams: x.streams.map((s) => ({ ...s, ...playsAt(ownTaken.length + n, false) })),
        })),
      ],
      container,
      sound: convert
        ? {
            codec: (required ?? soundCodecFor(container)) as Exclude<AudioCodec, "other">,
            bitrate: input.bitrate,
          }
        : "copy",
      ...(exact ? { exact: true } : {}),
      ...(encode === undefined ? {} : { picture: encode }),
      // Embedding tags off leaves none, not the input's own, but those an Ogg's
      // sound track brings with it.
      tags: tags ?? "none",
      ...(inspected.some((i) => i.artistsApart === true) ? { artists: "left_out" as const } : {}),
      ...(tags === undefined || lyrics === undefined ? {} : { lyrics }),
      ...(chapters.length > 0 ? { chapters } : ownChapters ? { chapters: "own" as const } : {}),
      ...(coverPath === undefined ? {} : { cover: coverPath }),
      ...(length === undefined ? {} : { duration: length / 1000 }),
    },
    convert,
    ...(conversion?.holdTo === undefined
      ? {}
      : {
          holdTo: conversion.holdTo,
          ...(soundRate === undefined ? {} : { soundRate }),
        }),
    ...replaced,
    writes,
    ...(coverFrom === undefined || coverPath === coverFrom.from
      ? {}
      : { cover: square ? { ...coverFrom, square: true as const } : coverFrom }),
    embedded,
    cut,
    notices,
    ...(input.loudness === undefined || sounds.length === 0
      ? {}
      : {
          measure: {
            // The order the make lists them in: by file, then as taken.
            tracks: input.files.flatMap((f, file) =>
              sounds
                .filter((t) => t.file === file)
                .map((t) => ({
                  path: f.path,
                  stream: t.stream.index,
                  ...(keepOf(file) === undefined ? {} : { keep: keepOf(file)! }),
                })),
            ),
            ...(input.loudness === "adjust" && convert ? { adjust: true as const } : {}),
          },
        }),
    ...(snap === undefined ? {} : { snap }),
  };
};

// How much shorter than the `asked` seconds a pass's file `got` is, when it
// is more than FFmpeg's rounding and a codec's last frame explain (half a
// second, or 1%).
export const shortBy = (asked: number | undefined, got: number | undefined) =>
  asked !== undefined && got !== undefined && asked - got > Math.max(0.5, asked * 0.01)
    ? { asked, got }
    : undefined;

// How much shorter than it was to be the first picture or sound taken from
// `path` came out in the pass's file, `out`, if one did.
const shortFrom = (path: string, taken: Decided["taken"], out: Inspected) => {
  for (const kind of ["picture", "sound"] as const) {
    const made = out.streams.filter((s) => s.kind === kind);
    for (const [i, t] of taken.filter((x) => x.kind === kind).entries()) {
      const by = t.path === path ? shortBy(t.seconds, made[i]?.duration) : undefined;
      if (by !== undefined) return by;
    }
  }
  return undefined;
};

// Why a pass's work stopped short, inside Media.
export type PassError =
  | ProcessorError
  | SpawnError
  // `short`: it was read, but ended early, leaving what it gave that much
  // shorter than it was to be.
  | {
      readonly _tag: "corrupt";
      readonly path: string;
      readonly said?: string;
      readonly short?: { readonly asked: number; readonly got: number };
    }
  | {
      readonly _tag: "lacks";
      readonly has: ReadonlyArray<string>;
      readonly path: string;
      readonly arrived: Arrived;
    }
  | { readonly _tag: "slot"; readonly hold: Hold }
  // The picture's conversion failed, `at` seconds in, as far as known.
  | { readonly _tag: "converting"; readonly at?: number }
  // The pass's file is shorter than it was asked to keep (`shortBy`).
  | { readonly _tag: "short"; readonly asked: number; readonly got: number }
  // A file Media writes itself couldn't be made, such as a subtitle file
  // that can't be read.
  | { readonly _tag: "unmade"; readonly output: string }
  // The file would take the place of one with sound tracks it can't hold.
  | { readonly _tag: "one_track" }
  // A call of Host's file service failed: on a drive that doesn't answer,
  // the folder's offline hold.
  | { readonly _tag: "file"; readonly error: unknown };

export interface MediaDeps {
  readonly onProgress: (step: StepRef) => Effect.Effect<void>;
  // Wakes the steps held on a key, as a processor's backoff ending.
  readonly onKey: (key: string) => Effect.Effect<void>;
  // The core's stamp time (Tasks' `stamp`), which Try now's `tryAt` is read on.
  readonly stamp: Effect.Effect<Micros, unknown>;
  // Convert's settings on this computer: whether the graphics card may
  // convert, and the user's numbers per encoder; absent, Automatic and
  // Arroxy's numbers.
  readonly settings?: Effect.Effect<{
    readonly encoder: "auto" | "cpu";
    readonly numbers: EncoderNumbers;
  }>;
  // Where the graphics cards' trial results are kept on this computer, so
  // each encoder is tested once; absent, they last while the daemon runs,
  // as one cut off for its time always does.
  readonly trials?: string;
  // The encoders' rows on the queue's record changed.
  readonly onChange?: Effect.Effect<void>;
}

// What a trial's result holds for: FFmpeg's version, and the computer and
// its OS release, which bring its graphics drivers.
const trialKey = (version: string | undefined) =>
  `${version ?? "?"}|${process.platform}-${process.arch}|${os.release()}`;
// One of Convert's encoders on this computer, as the queue's record lists it.
export interface EncoderRow {
  readonly encoder: string;
  readonly spec: EncoderSpec;
  readonly test: "passed" | "failed" | "untested";
}
// The order a codec's graphics cards are tried in, the first that passed
// converting.
const familyOrder = ["videotoolbox", "nvenc", "qsv", "amf"];
const familyRank = (encoder: string) => familyOrder.findIndex((f) => encoder.endsWith(`_${f}`));

// The waits of a processor's backoff, one longer for each failure in a row.
const BACKOFFS = [5, 30, 120, 600].map((s) => s * 1_000_000);

// Whether a file in a work folder has a name a pass or a split gives what it
// makes there: half made, or whole, as a pass's or a chapter's file is before
// its end is recorded.  Its run removes the half made, but not on a drive that
// gives no answer, nor when the core dies.  A fetched file may have such a name.
export const madeByPass = (name: string) =>
  /^(?:media(?:\.(?:pass|again))?|chapter\.\d+(?:\.(?:pass|tags))?)\.[^.]+$/.test(name);

// How a run of the processor passed its backoff: the backoff's
// `version` then, and its own number when it is Try now's trial.
// `ffmpeg`: the one it runs, kept on disk until it ends.
export interface Gated {
  readonly version: number;
  readonly trial?: number;
  readonly ffmpeg: ToolRef;
}

// The notice for each way a picture came out 8-bit.
const eightBitNotice = {
  hdr: "picture_made_8bit_sdr",
  retagged: "picture_made_8bit_retagged",
  sdr: "picture_made_8bit",
} as const;

/** What `soundOf` answers for a file read whole that has no sound. */
export const NO_SOUND = "none";

// `processor` is FFmpeg's unless a test passes its own.
export const makeMedia = Effect.fn(function* (
  host: Host,
  deps: MediaDeps,
  processor: Processor = ffmpeg,
) {
  const { onProgress } = deps;
  // Each step's fiber, by key, and the fibers that have begun reporting
  // their step's end.  A step runs while its fiber is in `fibers` and not
  // `reported`: from its start until just before its owner's `onEnd`, its
  // folder's check included.  A fiber leaves `fibers` only once `onEnd`
  // returns, so its owner would otherwise see the step running there.
  const fibers = yield* FiberMap.make<string>();
  const reported = new WeakSet<Fiber.Fiber<unknown, unknown>>();
  const progress = new Map<string, Progress>();
  // A call of Host's file service in a step's work: its failure ends the
  // step as its folder's (`failedEnd`).
  const disk = <A>(call: Effect.Effect<A, unknown>): Effect.Effect<A, PassError> =>
    Effect.mapError(call, (error) => ({ _tag: "file", error }) as const);
  const files = host.files;
  // A finished file's name, given once its drive has it: a drive slow to take
  // it is waited for, since the file made again would have as much to write.
  const rename = (from: string, to: string) => disk(files.finish(from, to));
  // Asked before a file is made in `folder`: what it answers, run once the file
  // is made, tells whether the folder is on the drive it was made on.  `waited`
  // makes each call on it.  One pulled out and put back meanwhile holds a shorter file,
  // which its tool was told no error of (partials.ts): the step is held as for a
  // drive that left, and makes the file again.
  const onOneDrive = (
    folder: string,
    waited: <A>(call: Effect.Effect<A, unknown>) => Effect.Effect<A, PassError>,
  ) =>
    Effect.map(
      // A stop doesn't wait for a drive that gives no answer.
      Effect.acquireRelease(waited(mountingOf(files, folder)), (on) => on.end, {
        interruptible: true,
      }),
      (on) =>
        Effect.flatMap(waited(on.another), (another) =>
          another
            ? Effect.fail<PassError>({ _tag: "file", error: new Offline({ path: folder }) })
            : Effect.void,
        ),
    );
  // The folder hold of a step that waits with the file it made for a drive still
  // writing it, or for a silent one, by its key, until the drive answers.
  const waits = new Map<string, Hold>();
  // The calls of `step`, whose folder is `folder`, once a tool has made a file
  // there: a drive that gives no answer, as one busy or asleep, is waited for,
  // and the step says so, since a step held for its folder would make the file
  // again.  A drive that left still holds it.
  const keeping = (step: StepRef, folder: string) => {
    const id = keyOf(step);
    const { begin, silent, over } = host.driveWait(folder, path.dirname(folder), (hold) => {
      if (hold === undefined) waits.delete(id);
      else waits.set(id, hold);
      return onProgress(step);
    });
    const waited = <A>(at: string, call: Effect.Effect<A, unknown>): Effect.Effect<A, PassError> =>
      disk(
        call.pipe(
          Effect.tapError((e) => (isOffline(e) ? silent : Effect.void)),
          Effect.retry({ while: files.askAgain(at) }),
          Effect.ensuring(over),
        ),
      );
    return {
      waited,
      onOneDrive: onOneDrive(folder, (call) => waited(folder, call)),
      rename: (from: string, to: string) =>
        disk(Effect.ensuring(Effect.andThen(begin, files.finish(from, to, silent)), over)),
    };
  };
  // A picture file's bytes, none when it can't be read; fails only `Offline`.
  const pictureOf = (file: string) =>
    files.read(file).pipe(
      Effect.catchIf(
        (e) => !isOffline(e),
        () => Effect.succeed(undefined),
      ),
    );
  const ops = new Map<
    string,
    "merge" | "extract" | "convert" | "convert_picture" | "embed" | "cut" | "split" | "inspect"
  >();
  // The passes whose conversion is over and that hold no slot any more, by
  // key: their file may be on its way to a slow drive for long.
  const converted = new Set<string>();
  // The container a pass makes its file in, by its key, as it decided it
  // (Matroska for a styled subtitle an Automatic choice would put in MP4),
  // kept as `ops` is.
  const containers = new Map<string, Container>();
  // The codec a pass converts its picture to, by its key, kept as `ops` is.
  const codecs = new Map<string, Encode["codec"]>();
  // The passes converting their picture again, for a file no larger than the
  // download's, by key: until the pass ends, however it does.
  const secondRuns = new Set<string>();
  // The encoder converting a pass's picture, by its key: the one that ran
  // last, kept as `ops` is.
  const encoders = new Map<string, { readonly on: "cpu" | "gpu"; readonly name: string }>();
  // A graphics card's encoder a pass's conversion fell back from, until
  // that pass delivers its notice.
  const fellBack = new Map<string, string>();
  // The graphics cards' encoders FFmpeg has, once listed, and each one's
  // trial result for the key it was tested under (`trialKey`).
  let found:
    | { readonly version: string | undefined; readonly cards: ReadonlyArray<HardwareEncoder> }
    | undefined;
  type Trials = {
    readonly key: string;
    readonly passed: Record<string, boolean>;
    // The encoders whose trial was cut off, which may only have been slow
    // while the computer was busy: failed while the daemon runs, and never
    // written, so the next start tests them again.
    readonly cutOff: Set<string>;
  };
  let results: Trials | undefined;
  const resultsFor = (key: string) =>
    Effect.gen(function* () {
      if (results?.key === key) return results;
      const text =
        deps.trials === undefined
          ? undefined
          : yield* files.read(deps.trials).pipe(Effect.orElseSucceed(() => undefined));
      let kept: { key?: unknown; passed?: unknown } = {};
      try {
        kept = text === undefined ? {} : (JSON.parse(text.toString("utf8")) as typeof kept);
      } catch {
        kept = {};
      }
      results = {
        key,
        passed:
          kept.key === key && typeof kept.passed === "object" && kept.passed !== null
            ? Object.fromEntries(
                Object.entries(kept.passed).filter(([, v]) => typeof v === "boolean"),
              )
            : {},
        cutOff: new Set(),
      };
      return results;
    });
  const keep = (r: Trials) =>
    Effect.gen(function* () {
      if (deps.trials !== undefined) {
        const json = JSON.stringify({
          key: r.key,
          passed: Object.fromEntries(Object.entries(r.passed).filter(([e]) => !r.cutOff.has(e))),
        });
        // A name of its own, so two writes at once never cross.
        const part = `${deps.trials}.${randomId("trials")}.part`;
        yield* files
          .write(part, json)
          .pipe(Effect.andThen(files.rename(part, deps.trials)), Effect.ignore);
      }
      if (deps.onChange !== undefined) yield* deps.onChange;
    });
  const listed = (inst: ProcessorInstance, run: ProcessorRun) =>
    Effect.gen(function* () {
      // Kept for the FFmpeg that listed them, so another version, or the
      // user's own file, lists again; a listing that failed is `undefined`,
      // read again next time.
      const version = run.tools.ffmpeg?.version;
      if (found !== undefined && found.version === version) return found.cards;
      const listing = yield* inst.encoders({ run }).pipe(Effect.option);
      if (Option.isNone(listing)) return undefined;
      const cards = listing.value.filter((e) => encoderSpecs[e.encoder] !== undefined);
      found = { version, cards };
      return cards;
    });
  // Whether `e` works here: its kept result, else a trial, kept.
  const works = (inst: ProcessorInstance, run: ProcessorRun, e: HardwareEncoder) =>
    Effect.gen(function* () {
      const r = yield* resultsFor(trialKey(run.tools.ffmpeg?.version));
      const kept = r.passed[e.encoder];
      if (kept !== undefined) return kept;
      // A driver that hangs fails the trial rather than holding it.
      const ended = yield* inst.trial({ encoder: e, run }).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
        Effect.timeoutOption("30 seconds"),
      );
      const ok = Option.getOrElse(ended, () => false);
      r.passed[e.encoder] = ok;
      if (Option.isNone(ended)) r.cutOff.add(e.encoder);
      else r.cutOff.delete(e.encoder);
      yield* keep(r);
      return ok;
    });
  // A card that failed one picture is tested again before the next
  // conversion, rather than kept as passed: one picture's failure may be
  // that picture's, such as a size the card can't make.
  const retest = (run: ProcessorRun, encoder: string) =>
    Effect.gen(function* () {
      const r = yield* resultsFor(trialKey(run.tools.ffmpeg?.version));
      delete r.passed[encoder];
      yield* keep(r);
    });
  // The cards' encoders Test again asked for whose trial hasn't ended: one
  // cut off with the conversion that ran it is still to be done.
  const asked = new Set<string>();
  // Tests those, in a GPU slot the caller holds.  One FFmpeg doesn't list,
  // or whose listing failed, keeps the result it had.
  const testAsked = (inst: ProcessorInstance, run: ProcessorRun) =>
    Effect.gen(function* () {
      if (asked.size === 0) return;
      const cards = (yield* listed(inst, run)) ?? [];
      const r = yield* resultsFor(trialKey(run.tools.ffmpeg?.version));
      for (const encoder of asked) {
        const e = cards.find((x) => x.encoder === encoder);
        if (e !== undefined) {
          delete r.passed[encoder];
          yield* works(inst, run, e);
        }
        asked.delete(encoder);
        if (deps.onChange !== undefined) yield* deps.onChange;
      }
    });
  const settingsNow = deps.settings ?? Effect.succeed({ encoder: "auto" as const, numbers: [] });
  let never = false;
  const readNever = Effect.map(settingsNow, (s) => {
    never = s.encoder === "cpu";
  });
  yield* readNever;
  // The codecs a graphics card on this computer may convert to: those whose
  // encoder hasn't failed its trial, which a conversion tries first; none
  // while the setting leaves the cards out, and `undefined` until FFmpeg has
  // listed them.
  const cards = (): ReadonlyArray<string> | undefined =>
    never
      ? []
      : found?.cards.filter((e) => results?.passed[e.encoder] !== false).map((e) => e.codec);
  // The encoder a conversion to `codec` runs on: the first graphics card's
  // that passed its trial, under Automatic, else the processor's.  A card
  // not known to have failed is tried in the GPU slot `gpu` leases, which
  // the conversion then holds (`lease`), so no trial runs beside the
  // card's work; with no card left, that slot goes back.  Whoever gets the
  // slot first runs the trials Test again asked for, so a queue of
  // conversions never keeps them waiting.
  const chooseEncoder = <E>(
    inst: ProcessorInstance,
    run: ProcessorRun,
    codec: Encode["codec"],
    gpu: Effect.Effect<Lease, E, Scope.Scope>,
  ): Effect.Effect<
    { readonly encoder: string; readonly numbers: EncoderNumbers; readonly lease?: Lease },
    E,
    Scope.Scope
  > =>
    Effect.gen(function* () {
      const set = yield* settingsNow;
      const processor = { encoder: softwareEncoder[codec], numbers: set.numbers };
      if (set.encoder === "cpu") return processor;
      const r = yield* resultsFor(trialKey(run.tools.ffmpeg?.version));
      const cards = ((yield* listed(inst, run)) ?? [])
        .filter((e) => e.codec === codec && r.passed[e.encoder] !== false)
        .toSorted((a, b) => familyRank(a.encoder) - familyRank(b.encoder));
      if (cards.length === 0) return processor;
      const lease = yield* gpu;
      yield* testAsked(inst, run);
      for (const e of cards)
        if (yield* works(inst, run, e)) return { encoder: e.encoder, numbers: set.numbers, lease };
      yield* lease.release;
      return processor;
    });
  // Runs `work` on a processor of its own, in a GPU slot, outside any
  // step; `undefined` while FFmpeg isn't ready or no GPU slot is free.
  const onCards = <A>(
    work: (inst: ProcessorInstance, run: ProcessorRun) => Effect.Effect<A, unknown, Scope.Scope>,
  ) =>
    onProcessor((inst, run) =>
      Effect.gen(function* () {
        const l = yield* host.lease("gpu", yield* now);
        if ("code" in l) return undefined;
        yield* Scope.addFinalizer(yield* Effect.scope, l.release);
        return yield* work(inst, run);
      }),
    );
  // Runs `work` on a processor of its own with this FFmpeg, outside any step.
  const processing = <A, E>(
    ffmpeg: ToolRef,
    work: (inst: ProcessorInstance, run: ProcessorRun) => Effect.Effect<A, E, Scope.Scope>,
    scope = "media:trial",
  ) =>
    Effect.scoped(
      Effect.andThen(
        host.inUse([ffmpeg]),
        Effect.flatMap(processor.open(), (inst) => work(inst, { tools: { ffmpeg } })),
      ),
    ).pipe(Effect.provide(layer), Effect.provideService(SpawnScope, scope));
  // `processing` with the newest FFmpeg, once it is set up: it never starts
  // its setup, which Host's setup ahead owns, so a paused queue downloads
  // nothing for it.
  const onProcessor = <A>(
    work: (inst: ProcessorInstance, run: ProcessorRun) => Effect.Effect<A, unknown, Scope.Scope>,
    scope = "media:encoders",
  ) =>
    Effect.gen(function* () {
      const ffmpeg = yield* host.readyTool("ffmpeg", yield* now);
      if (ffmpeg === undefined) return undefined;
      return yield* processing(ffmpeg, work, scope);
    }).pipe(Effect.orElseSucceed(() => undefined));
  // The least time between two trials of a refused FFmpeg: Windows shows the
  // person a message at each, and one Retry of hundreds of downloads asks for
  // each a moment after the last.
  const TRIAL_GAP = 10_000_000;
  const oneTrial = Semaphore.makeUnsafe(1).withPermits(1);
  // The FFmpeg the last pass was given, and what one failed with when the system
  // refused to run it, until a trial sees it run or another takes its place;
  // `seen`: when a trial last met the refusal, none before the first.
  let given: ToolRef | undefined;
  let refusal:
    | { readonly tool: ToolRef; readonly failure: Failed; readonly seen?: Micros }
    | undefined;
  // What a pass held for a CPU slot read of its inputs, by its key, for its
  // next wake: taken then, and used while the inputs are the same files,
  // by path, size and change time; its keyframes only while it cuts at the
  // times they were read near, since a pass that waits can have its section
  // changed.
  const looked = new Map<
    string,
    {
      readonly stamp: string;
      readonly inspected: ReadonlyArray<Inspected>;
      readonly keyframes?: { readonly near: string; readonly times: ReadonlyArray<number> };
    }
  >();
  const stampOf = (inputs: ReadonlyArray<{ readonly path: string }>) =>
    Effect.map(
      Effect.forEach(inputs, (f) =>
        Effect.map(disk(files.stat(f.path)), (st) => `${f.path}\0${st?.size}\0${st?.mtime}`),
      ),
      (parts) => parts.join("\0"),
    );
  let draining = false;
  // The processor's passing failure, which holds every step that would run
  // it until `until`: `since` and `until` on the core's clock,
  // `stamp` the core's stamp time as it began, which a Try now's `tryAt`
  // must be newer than to pass; `trial`: the number of the run Try now let
  // through, alone until it ends.  `version` counts its changes: a run
  // carries the version it passed (`Gated`), and only a run that passed
  // the backoff as it is now says whether the processor came back, so runs
  // that started together count as one failure, and one started before the
  // backoff began, or before it ran out, never ends or restarts it.
  let backoff:
    | {
        readonly since: Micros;
        readonly until: Micros;
        readonly stamp: Micros;
        readonly tries: number;
        trial?: number;
      }
    | undefined;
  let version = 0;
  let trials = 0;
  const backoffKey = `processor:${processor.id}`;
  const backoffHold = (b: NonNullable<typeof backoff>): Hold => ({
    code: "processor_backoff",
    params: { tool: processor.id },
    since: b.since,
    until: b.until,
    keys: [backoffKey],
    startNow: false,
    tryNow: true,
  });
  // Before a run of the processor: the backoff's hold, unless it ran out or
  // the run's Try now passes it, the only one then.  A backoff begun while
  // the clock ran ahead begins now instead, for as long as it was to last
  // (ARCHITECTURE.md, Waits, "A held step is offered again").
  const rebase = (at: Micros) => {
    if (backoff !== undefined && backoff.since > at)
      backoff = { ...backoff, since: at, until: at + (backoff.until - backoff.since) };
    return backoff;
  };
  const backedOff = (tryAt: Micros | undefined, ffmpeg: ToolRef) =>
    Effect.gen(function* () {
      const at = yield* now;
      const b = rebase(at);
      if (b === undefined || at >= b.until)
        return { _tag: "passed", passed: { version, ffmpeg } } as const;
      if (b.trial !== undefined || tryAt === undefined || tryAt <= b.stamp)
        return { _tag: "hold", hold: backoffHold(b) } as const;
      b.trial = ++trials;
      return { _tag: "passed", passed: { version, trial: b.trial, ffmpeg } } as const;
    });
  // A run failed in a way that passes by itself: the backoff starts again,
  // longer than the last or as long as the processor says, unless the run
  // passed an older one, which leaves it as it is now: that run waits it
  // out, or, with none left since a success, is offered again at once.  A
  // backoff that ends sooner than the one it replaces wakes the steps held
  // on that one.
  const backOff = (p: Gated, after: number | undefined) =>
    Effect.gen(function* () {
      const at = yield* now;
      const was = rebase(at);
      if (p.version !== version)
        return backoffHold(was ?? { since: at, until: at, stamp: at, tries: 0 });
      const tries = (was?.tries ?? 0) + 1;
      const delay =
        after === undefined ? BACKOFFS[Math.min(tries, BACKOFFS.length) - 1]! : after * 1000;
      version++;
      backoff = {
        since: at,
        until: at + delay,
        stamp: yield* deps.stamp.pipe(Effect.orDie),
        tries,
      };
      if (was !== undefined && backoff.until < was.until) yield* deps.onKey(backoffKey);
      return backoffHold(backoff);
    });
  // A run succeeded: one that passed the backoff as it is now ends it for
  // every step on it.
  const succeeded = (p: Gated) =>
    Effect.suspend(() => {
      if (backoff === undefined || p.version !== version) return Effect.void;
      backoff = undefined;
      version++;
      return deps.onKey(backoffKey);
    });
  // A run ended, however: a trial still the backoff's lets the next one
  // through.
  const released = (p: Gated) =>
    Effect.suspend(() => {
      if (p.trial === undefined || backoff?.trial !== p.trial) return Effect.void;
      delete backoff.trial;
      return deps.onKey(backoffKey);
    });
  const layer = Layer.merge(host.spawner, NodeFileSystem.layer);
  // A step runs under its own id: a file of its own runs beside its task's
  // pass, as a step of its own.
  const keyOf = stepId;

  // A pass's progress, with when it should end.
  const report = (step: StepRef, key: string) => ({
    progress: (p: Progress) =>
      Effect.flatMap(now, (at) => {
        progress.set(key, { ...p, ...endsAt(p, at) });
        return onProgress(step);
      }),
    notice: () => Effect.void,
  });

  // `said`: the tool's own words for the error, kept as `saidOf` bounds them.
  const failed = (
    output: string,
    container?: string,
    said?: string,
  ): { readonly _tag: "failed"; readonly failure: Failed } => {
    const words = saidOf(said);
    return {
      _tag: "failed",
      failure: {
        code: "pass_failed",
        params: {
          tool: processor.id,
          output,
          ...(container === undefined ? {} : { container }),
          ...(words === undefined ? {} : { said: words }),
        },
      },
    };
  };

  const shorter = (by: { readonly asked: number; readonly got: number }): Failed => ({
    code: "short_output",
    params: { tool: processor.id, asked: Math.round(by.asked), got: Math.round(by.got) },
  });

  // An error met while the folder is offline or full ends as that hold; in
  // a folder this machine can't use, with its own fix (ARCHITECTURE.md,
  // Failures).  Undefined while the folder is ready with `room` bytes.
  const folderEnd = (work: string, room: number): Effect.Effect<Stopped | undefined> =>
    Effect.gen(function* () {
      const state = yield* host.runFolderState(work, yield* now, room);
      return state._tag === "ready" ? undefined : heldBy(state);
    });
  const heldBy = (state: Exclude<FolderState, { readonly _tag: "ready" }>): Stopped =>
    state._tag === "hold"
      ? { _tag: "hold", hold: state.hold }
      : { _tag: "failed", failure: folderFailure(state) };

  // Whether a run ended for want of room on its drive.
  const ranOut = (e: PassError) =>
    e._tag === "engine_error" ? e.code === "no_space" : e._tag === "file" && isFull(e.error);
  // What each step that found its drive full waits for (`roomFor`), by its key,
  // until it ends or is stopped: `room` bytes free, and how many runs in a row
  // found it so.
  const full = new Map<
    string,
    { readonly step: StepRef; readonly room: number; readonly runs: number }
  >();
  // How a run that found its drive full ends: always as the hold for room,
  // though what it wrote is gone by now and may leave enough free to look
  // right.  It asks for `need`, the output's size, or a quarter more than the
  // run had written (`wrote`), if that is more: a cut's pieces and a
  // conversion may take more than their inputs.  With that much free already,
  // as once another program gave its own back, or on a drive that doesn't say
  // how much is free, only time says when to try
  // again: each such run waits twice as long as the last, up to an hour.
  const fullEnd = (step: StepRef, key: string, work: string, need: number, wrote: number) =>
    Effect.gen(function* (): Effect.fn.Return<Stopped> {
      const at = yield* now;
      const state = yield* host.runFolderState(work, at, 0);
      if (state._tag !== "ready") return heldBy(state);
      const room = Math.ceil(Math.max(need, wrote * 1.25, 1));
      const runs = (full.get(key)?.runs ?? 0) + 1;
      full.set(key, { step, room, runs });
      const hold = folderFull(work, at, room);
      return {
        _tag: "hold",
        hold: state.free !== undefined && state.free < room ? hold : fullAgain(hold, runs),
      };
    });
  // The bytes of the files in a work folder, as far as they can be read.
  const bytesIn = (work: string) =>
    Effect.gen(function* () {
      const sizes = yield* Effect.forEach(yield* files.entries(work), (f) =>
        f.file
          ? Effect.map(files.stat(path.join(work, f.name)), (st) => st?.size ?? 0)
          : Effect.succeed(0),
      );
      return sizes.reduce((sum, n) => sum + n, 0);
    }).pipe(Effect.orElseSucceed(() => 0));

  // A pass's error naming a file the tool couldn't read that is one of
  // `fetched`, the pass's media inputs: that file, to be fetched again
  // where its task has a fetch to redo.  Fetching mends none other, such
  // as a subtitle, a cover, a file the pass wrote itself or its output,
  // nor an error naming no file.
  const fetchAgain =
    (fetched: ReadonlySet<string>) =>
    (e: PassError): PassError => {
      if (e._tag !== "engine_error" || (e.code !== "corrupt_input" && e.code !== "unreadable"))
        return e;
      const named = e.params?.["path"];
      if (typeof named !== "string" || !fetched.has(named)) return e;
      const said = saidOf(e.said);
      return { _tag: "corrupt", path: named, ...(said === undefined ? {} : { said }) };
    };

  // A processor's error, as a step ends with it; a file the tool couldn't
  // read fails it, with the tool's words, unless the pass named it as one
  // to fetch again (`fetchAgain`).
  const endOf = (
    e: ProcessorError | SpawnError,
    passed: Gated | undefined,
    work: string,
    output: string,
  ): Effect.Effect<Stopped> =>
    Effect.gen(function* () {
      const held = yield* folderEnd(work, 1);
      if (held !== undefined) return held;
      // A tool whose file went missing, as antivirus quarantine does: the
      // next attempt's `ensureTool` checks it again and sets it up again.
      if (e._tag === "spawn_error") {
        const refused = refusedTool(e);
        if (refused !== undefined) {
          if (given !== undefined && refusal?.tool.version !== given.version)
            refusal = { tool: given, failure: refused };
          return { _tag: "failed", failure: refused } as const;
        }
        return e.reason.startsWith("missing") && passed !== undefined
          ? ({ _tag: "hold", hold: yield* backOff(passed, undefined) } as const)
          : failed(output);
      }
      // Only a run of the processor, which passed its backoff, meets one.
      if (e.class._tag === "backoff" && passed !== undefined)
        return { _tag: "hold", hold: yield* backOff(passed, e.class.after) } as const;
      if (e.code === "container")
        return failed(
          output,
          typeof e.params?.["container"] === "string" ? e.params["container"] : undefined,
          e.said,
        );
      if (e.code === "corrupt_input" || e.code === "unreadable")
        return failed(output, undefined, e.said);
      return {
        _tag: "failed",
        failure: {
          code: "engine_error",
          params: { engine: processor.id, output: e.raw ?? e.code },
        },
      } as const;
    });

  // Runs `work` as a step's fiber under `key`, ending it through `onEnd`.
  // `need`: the bytes its output takes, which a full disk is asked for;
  // `passed`: how a run of the processor passed its backoff.
  const start = <A>(
    step: StepRef,
    key: string,
    output: string,
    folder: string,
    work: Effect.Effect<A, PassError, Scope.Scope | Layer.Success<typeof layer>>,
    onEnd: (e: Ended<A> | Stopped) => Effect.Effect<void>,
    need = 1,
    passed?: Gated,
  ) =>
    Effect.gen(function* () {
      // What it did stays, for its step's name once it ends.
      const cleanup = Effect.sync(() => progress.delete(key));
      // Every end the step's fiber reports goes through here.
      const ended = (e: Ended<A> | Stopped) =>
        Effect.withFiber((f) => {
          reported.add(f);
          if (e._tag !== "hold") full.delete(key);
          return onEnd(e);
        });
      let wrote = 0;
      const run = Effect.gen(function* () {
        if (passed !== undefined) yield* host.inUse([passed.ffmpeg]);
        const before = yield* bytesIn(folder);
        // Before the scope closes, which deletes what the run wrote.
        return yield* Effect.tapError(work, (e) =>
          ranOut(e)
            ? Effect.map(bytesIn(folder), (after) => void (wrote = after - before))
            : Effect.void,
        );
      });
      // How a failed run ends, or nothing for one stopped.
      const failedEnd = (cause: Cause.Cause<PassError>): Effect.Effect<Stopped | undefined> => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.succeed(undefined);
        const fail = cause.reasons.find((r) => r._tag === "Fail");
        const e = fail?.error as PassError | undefined;
        if (e !== undefined && ranOut(e)) return fullEnd(step, key, folder, need, wrote);
        if (e?._tag === "engine_error" && e.code === "file_too_big")
          return Effect.succeed({
            _tag: "failed",
            failure: { code: "file_too_big", params: { path: path.dirname(folder) } },
          });
        if (e?._tag === "file")
          return isOffline(e.error)
            ? Effect.map(now, (at) => ({ _tag: "hold", hold: folderOffline(folder, at) }))
            : Effect.map(folderEnd(folder, 1), (s) => s ?? failed(output));
        if (e === undefined)
          return Effect.succeed({
            _tag: "failed",
            failure: {
              code: "engine_error",
              params: { engine: processor.id, output: Cause.pretty(cause) },
            },
          });
        if (e._tag === "corrupt") {
          const { said, short, ...corrupt } = e;
          return Effect.succeed({
            ...corrupt,
            failure: short === undefined ? failed(output, undefined, said).failure : shorter(short),
          });
        }
        if (e._tag === "lacks" || e._tag === "one_track")
          return Effect.succeed({ ...e, failure: failed(output).failure });
        if (e._tag === "slot") return Effect.succeed({ _tag: "hold", hold: e.hold });
        if (e._tag === "converting")
          return Effect.map(folderEnd(folder, need), (held) =>
            held !== undefined
              ? held
              : ({
                  _tag: "failed",
                  failure: {
                    code: "conversion_failed",
                    params: {
                      tool: processor.id,
                      ...(e.at === undefined ? {} : { at: Math.floor(e.at) }),
                    },
                  },
                } as const),
          );
        if (e._tag === "short") return Effect.succeed({ _tag: "failed", failure: shorter(e) });
        if (e._tag === "unmade")
          return Effect.succeed({
            _tag: "failed",
            failure: {
              code: "pass_failed",
              params: { tool: "arroxy", output: e.output },
            },
          });
        return endOf(e, passed, folder, output);
      };
      yield* FiberMap.run(
        fibers,
        key,
        Effect.scoped(run).pipe(
          Effect.provide(layer),
          Effect.provideService(SpawnScope, `media:${key}`),
          Effect.ensuring(cleanup),
          Effect.matchCauseEffect({
            onSuccess: (value) =>
              Effect.andThen(
                passed === undefined ? Effect.void : succeeded(passed),
                ended({ _tag: "done", value }),
              ),
            onFailure: (cause) =>
              Effect.flatMap(failedEnd(cause), (e) => (e === undefined ? Effect.void : ended(e))),
          }),
          // However the run ended, stopped included, its trial lets the
          // next one through.
          Effect.ensuring(passed === undefined ? Effect.void : released(passed)),
        ),
      );
      return { _tag: "started" } as const;
    });

  // FFmpeg readied, with how the run passed the processor's backoff, or
  // the hold or failure that keeps it from starting: FFmpeg being set up,
  // or the backoff.
  const toolFor = (
    tryAt: Micros | undefined,
    onEnd: (e: { readonly _tag: "failed"; readonly failure: Failed }) => Effect.Effect<void>,
  ) =>
    Effect.gen(function* () {
      const tool = yield* host.ensureTool("ffmpeg", yield* now, tryAt);
      if (tool._tag === "hold") return { _tag: "hold", hold: tool.hold } as const;
      if (tool._tag === "failed") {
        yield* onEnd(tool);
        return { _tag: "ended" } as const;
      }
      const gate = yield* backedOff(tryAt, tool.ref);
      if (gate._tag === "hold") return gate;
      given = tool.ref;
      const run: ProcessorRun = { tools: { ffmpeg: tool.ref } };
      return { _tag: "ready", run, passed: gate.passed } as const;
    });

  // Deletes each of `temps` when the scope closes, once the tool's process
  // is stopped; one Windows never lets go goes with the work folder.
  const removeAtEnd = (temps: Array<string>) =>
    Effect.flatMap(Effect.scope, (scope) =>
      Scope.addFinalizer(
        scope,
        Effect.forEach(temps, (t) => Effect.ignore(files.remove(t)), { discard: true }),
      ),
    );

  // Writes `text` into the work folder under `name`, whole or not at all.
  const writeWhole = (work: string, name: string, text: string) =>
    Effect.gen(function* () {
      const to = path.join(work, name);
      yield* disk(files.write(`${to}.part`, text));
      yield* rename(`${to}.part`, to);
      return to;
    });

  return {
    // The tools its processor runs, which Host sets up ahead:
    // FFmpeg, which the pass of every video, audio or picture download runs.
    tools: processor.tools,
    // Why a pass can't run now, for a download to ask before it fetches
    // gigabytes a pass then can't use: the refusal, once a pass met it and a
    // trial met it again, since one refusal alone may be a passing one.  A
    // download a person asked for (`asked`) after the last trial has FFmpeg
    // tried again, once `TRIAL_GAP` has passed since that trial, until when it
    // waits; any other takes the last trial's word.  A trial starts FFmpeg, so
    // ask this away from an offer.
    refused: (asked: Micros) =>
      oneTrial(
        Effect.gen(function* (): Effect.fn.Return<
          | { readonly _tag: "failed"; readonly failure: Failed }
          | { readonly _tag: "hold"; readonly hold: Hold }
          | undefined
        > {
          if (refusal === undefined) return undefined;
          const { tool, failure, seen } = refusal;
          // None is set up while a pass runs an older one than the newest.
          const next = yield* host.versionSetUp("ffmpeg");
          if (next !== undefined && next !== tool.version) return (refusal = undefined);
          if (seen !== undefined && asked <= seen) return { _tag: "failed", failure };
          if (seen !== undefined && (yield* now) - seen < TRIAL_GAP)
            return {
              _tag: "hold",
              hold: {
                code: "processor_backoff",
                params: { tool: "ffmpeg" },
                since: seen,
                until: seen + TRIAL_GAP,
                keys: [],
                startNow: false,
                tryNow: false,
              },
            };
          const still = yield* processing(tool, (inst, run) => inst.starts({ run })).pipe(
            Effect.timeoutOption("20 seconds"),
            Effect.map((r) => (Option.isNone(r) ? failure : undefined)),
            Effect.catch((e) => Effect.succeed(refusedTool(e))),
          );
          refusal = still === undefined ? undefined : { tool, failure: still, seen: yield* now };
          return still === undefined ? undefined : { _tag: "failed", failure: still };
        }),
      ),
    cards,
    // Convert's settings changed: whether a graphics card may convert is
    // read again, which `cards` says.
    settingsChanged: readNever,
    // Convert's encoders on this computer, as the queue's record lists
    // them: the processor's for each codec, then each graphics card's FFmpeg
    // has, with its trial's result under the key it was last tested.
    encoderRows: (): ReadonlyArray<EncoderRow> =>
      [...Object.values(softwareEncoder), ...(found?.cards ?? []).map((e) => e.encoder)].map(
        (encoder) => {
          const spec = encoderSpecs[encoder]!;
          const kept = asked.has(encoder) ? undefined : results?.passed[encoder];
          return {
            encoder,
            spec,
            test:
              spec.on === "cpu"
                ? "passed"
                : kept === undefined
                  ? "untested"
                  : kept
                    ? "passed"
                    : "failed",
          };
        },
      ),
    // Lists the graphics cards' encoders FFmpeg has, so the queue's record
    // shows them, and tests each one not yet tested under this computer's
    // key: at the daemon's start, once FFmpeg is ready.  A kept result costs
    // nothing; under Never, nothing is tested.  `true` once done,
    // `undefined` while FFmpeg isn't ready or its listing failed.
    warm: onCards((inst, run) =>
      Effect.gen(function* () {
        const cards = yield* listed(inst, run);
        if (cards === undefined) return undefined;
        // The kept results, which the rows show under Never too.
        yield* resultsFor(trialKey(run.tools.ffmpeg?.version));
        if ((yield* settingsNow).encoder !== "cpu")
          for (const e of cards) yield* works(inst, run, e);
        if (deps.onChange !== undefined) yield* deps.onChange;
        return true;
      }),
    ),
    // Test again: a graphics card's encoder tested now, whatever it kept, or
    // as soon as the conversions that hold the GPU slots let one go.  Its row
    // reads not tested until the trial ends.
    testEncoder: (encoder: string) =>
      Effect.gen(function* () {
        if (asked.has(encoder)) return;
        asked.add(encoder);
        if (deps.onChange !== undefined) yield* deps.onChange;
        yield* onCards(testAsked).pipe(
          Effect.repeat({
            until: () => !asked.has(encoder),
            schedule: Schedule.spaced("5 seconds"),
          }),
        );
      }),
    // What a look-up of a song's lyrics asks by (`Song`): the title and artist
    // the pass over `input` writes its tags with from `source`, but never an
    // uploader for an artist its site names none of, and its file's length.
    // `own`: its file has words already.  Undefined where its one file can't be
    // read, which the pass says, or FFmpeg isn't set up (`toolHold`).
    songOf: (
      input: Pick<PassInput, "files" | "own">,
      source: TagSource,
    ): Effect.Effect<(Song & { readonly own: boolean }) | undefined> =>
      onProcessor(
        (inst, run) =>
          Effect.gen(function* () {
            const [file, another] = input.files;
            if (file === undefined || another !== undefined) return undefined;
            const inspected = yield* inst.inspect({ path: file.path, run });
            const own = ownSong(input, [inspected], latestDay(yield* now));
            const tags = tagsOf(source, own);
            const site = named(source.catalog);
            // The uploader may stand for the artist in a file Arroxy tagged.
            const stood = input.own === "unrecorded" && own?.artist === site.uploader;
            return {
              title: tags.title ?? "",
              artist: ((stood ? undefined : own?.artist) || site.artist) ?? "",
              ...(tags.artists?.[0] === undefined ? {} : { first: tags.artists[0] }),
              seconds: inspected.duration ?? 0,
              own: inspected.lyrics !== undefined,
            };
          }),
        "media:lyrics",
      ),
    // The hold a pass would wait on for FFmpeg, none once it is ready.
    toolHold: (tryAt?: Micros): Effect.Effect<Hold | undefined> =>
      Effect.gen(function* () {
        const t = yield* host.ensureTool("ffmpeg", yield* now, tryAt);
        return t._tag === "hold" ? t.hold : undefined;
      }),
    // Runs the main output's pass, or answers the hold that keeps it from
    // starting: FFmpeg being set up, or a CPU slot for a conversion or an
    // exact cut.  Ends `done` with the output, what it holds and what was
    // embedded and cut; a pass that needs no work ends at once with its
    // input as the output.  `tryAt`: the task's Try now stamp, which lets
    // one attempt through FFmpeg's setup backoff or the processor's.
    pass: (
      step: StepRef,
      input: PassInput,
      onEnd: (e: PassEnded) => Effect.Effect<void>,
      tryAt?: Micros,
    ) =>
      Effect.gen(function* () {
        if (draining) return { _tag: "ended" } as const;
        const id = keyOf(step);
        const t = yield* toolFor(tryAt, onEnd);
        if (t._tag !== "ready") return t;
        const run = t.run;
        // Inspecting is quick and copies nothing, so it needs no slot; the
        // CPU slot is leased once a conversion is decided, before anything
        // is written, and a pass held for it keeps what it read.
        // `using`: the codecs the graphics cards may convert to.
        // None once one failed this picture, whose result `retest` clears.
        let using = fellBack.has(id) ? [] : (cards() ?? []);
        const work = Effect.gen(function* () {
          // Added first, so they run last: a pass that fails or is stopped
          // leaves no temp file, and counts as converting no more until then,
          // nor as in its second run.
          yield* Scope.addFinalizer(
            yield* Effect.scope,
            Effect.sync(() => {
              converted.delete(id);
              secondRuns.delete(id);
            }),
          );
          const temps: Array<string> = [];
          yield* removeAtEnd(temps);
          const { waited, onOneDrive, rename } = keeping(step, input.work);
          const inst = yield* processor.open();
          const stamp = yield* stampOf(input.files);
          const kept = looked.get(id);
          looked.delete(id);
          const known = kept?.stamp === stamp ? kept : undefined;
          ops.set(id, "inspect");
          const inspected: Array<Inspected> = [...(known?.inspected ?? [])];
          for (const f of known === undefined ? input.files : []) {
            // The file it couldn't read is named, for `fetchAgain`.
            const i = yield* inst
              .inspect({ path: f.path, run })
              .pipe(
                Effect.mapError((e) =>
                  e._tag === "engine_error" && e.class._tag !== "backoff"
                    ? { ...e, params: { ...e.params, path: f.path } }
                    : e,
                ),
              );
            inspected.push(i);
          }
          const subtitles = input.embed?.subtitles ?? [];
          const texts = yield* Effect.forEach(subtitles, (f) =>
            // One too large to read counts as one that can't be.
            Effect.map(disk(captionText(files, f.path)), (read) =>
              read === "too_large" ? undefined : read,
            ),
          );
          const cover = input.embed?.cover?.path;
          const lyrics =
            input.lyrics === undefined || input.lyrics === "left_out"
              ? undefined
              : yield* disk(files.read(input.lyrics.path));
          const facts: Facts = {
            served: subtitles.map((f, i) => servedOf(f.path, texts[i])),
            texts,
            today: latestDay(yield* now),
            ...(lyrics === undefined ? {} : { lyrics: decodeText(lyrics) }),
            cards: using,
            ...(cover === undefined ? {} : { coverIsJpeg: isJpeg(yield* disk(pictureOf(cover))) }),
          };
          let d = decide(input, inspected, facts);
          let keyframes = known?.keyframes;
          if (d._tag === "make" && d.snap !== undefined) {
            const { path, index, keep, length } = d.snap;
            const near = keep.flatMap(({ from, to = length }) =>
              to === undefined ? [from] : [from, to],
            );
            if (keyframes?.near !== near.join()) {
              const read = yield* inst.keyframes({
                path,
                index,
                near,
                ...(length === undefined ? {} : { length }),
                run,
              });
              // Keyframes from where the file broke off on are missing, so the
              // cut would move back before it and the lack not show in what
              // was made: it is measured here, against what was asked.  Not
              // without the picture's length: one that ends before its sound
              // may lack nothing.
              if (read.stopsAt !== undefined && length !== undefined) {
                const { asked, got } = keptBefore(keep, read.stopsAt, length);
                const by = shortBy(asked / 1000, got / 1000);
                if (by !== undefined)
                  return yield* Effect.fail({ _tag: "corrupt", path, short: by } as const);
              }
              keyframes = { near: near.join(), times: read.times };
            }
            d = decide(input, inspected, { ...facts, keyframes: keyframes.times });
          }
          if (d._tag === "lacks")
            return yield* Effect.fail({
              _tag: "lacks" as const,
              has: d.has,
              path: input.files[0]?.path ?? "",
              arrived: arrivedOf(inspected[0] ?? { streams: [] }),
            });
          if (d._tag === "holds_one") return yield* Effect.fail({ _tag: "one_track" } as const);
          const replaced = d.replaced === undefined ? {} : { replaced: d.replaced };
          const said = Object.entries(ownSong(input, inspected, facts.today) ?? {});
          const own = Object.fromEntries(said.filter(([, v]) => v !== "")) as SongTags;
          if (d._tag === "none")
            return {
              path: input.files[0]!.path,
              container: d.container,
              arrived: arrivedOf(inspected[0]!),
              own,
              unchanged: true,
              ...replaced,
              embedded: d.embedded,
              cut: d.cut,
              notices: d.notices,
            } satisfies Passed;
          // A slot it holds until it ends, or `undefined` with the hold it
          // waits on, keeping what it read for its next wake.  Start now runs
          // only into the next free CPU or GPU slot (ARCHITECTURE.md, Waits,
          // "Start now jumps the queue").
          const slot = (resource: "cpu" | "gpu") =>
            Effect.gen(function* () {
              const l = yield* host.lease(resource, yield* now);
              if ("code" in l) {
                looked.set(id, {
                  stamp,
                  inspected,
                  ...(keyframes === undefined ? {} : { keyframes }),
                });
                return yield* Effect.fail({ _tag: "slot" as const, hold: l });
              }
              yield* Scope.addFinalizer(yield* Effect.scope, l.release);
              return l;
            });
          // The picture's conversion on the encoder this computer gives it.
          const words = input.convert;
          const chosen =
            d.make.picture === undefined || words === undefined
              ? undefined
              : yield* chooseEncoder(inst, run, d.make.picture.codec, slot("gpu"));
          const encode =
            d.make.picture === undefined || chosen === undefined
              ? d.make.picture
              : onEncoder(d.make.picture, chosen.encoder, words!, chosen.numbers);
          const onCard = chosen !== undefined && encoderSpecs[chosen.encoder]?.on === "gpu";
          // A cap alone makes AV1 for its card, so where the card can't, the
          // picture is decided again without one, unless its file holds no other
          // codec, or is AV1 already.
          const processors =
            words?.to === undefined && encode?.codec === "av1" && using.includes("av1")
              ? decide(input, inspected, {
                  ...facts,
                  cards: [],
                  ...(keyframes === undefined ? {} : { keyframes: keyframes.times }),
                })
              : undefined;
          const forCard =
            processors?._tag === "make" && processors.make.picture?.codec !== encode?.codec;
          const withoutCard = Effect.suspend(() => {
            looked.set(id, {
              stamp,
              inspected,
              ...(keyframes === undefined ? {} : { keyframes }),
            });
            return Effect.fail({ _tag: "without_card" as const });
          });
          if (forCard && !onCard) return yield* withoutCard;
          if (onCard) fellBack.delete(id);
          let held: Lease | undefined =
            chosen?.lease !== undefined
              ? chosen.lease
              : d.convert || d.make.exact === true || encode !== undefined
                ? yield* slot("cpu")
                : undefined;
          // The subtitle files in the format the container takes, cut.
          for (const w of d.writes) {
            if (w.text === undefined) continue;
            temps.push(w.to);
            yield* disk(files.write(w.to, w.text));
          }
          if (d.cover !== undefined && d.make.cover !== undefined) {
            temps.push(d.make.cover);
            const unread = yield* inst
              .still({
                still: {
                  input: d.cover.from,
                  ...(d.cover.stream === undefined ? {} : { stream: d.cover.stream }),
                  ...(d.cover.square ? { square: true as const } : {}),
                  output: d.make.cover,
                },
                run,
              })
              .pipe(
                Effect.as(undefined),
                Effect.catch((e) =>
                  input.coverOptional === true &&
                  e._tag === "engine_error" &&
                  e.code === "unreadable"
                    ? Effect.succeed(failed("thumbnail", undefined, e.said).failure)
                    : Effect.fail(e),
                ),
              );
            if (unread !== undefined) {
              const { cover: _, ...make } = d.make;
              d = {
                ...d,
                make,
                embedded: { ...d.embedded, cover: false },
                notices: [
                  ...d.notices,
                  { code: "extra_not_made", params: { output: "thumbnail", reason: unread } },
                ],
              };
            }
          }
          const told = { embedded: d.embedded, cut: d.cut, notices: d.notices };
          if (chosen !== undefined) {
            const spec = encoderSpecs[chosen.encoder]!;
            encoders.set(id, { on: spec.on, name: spec.name });
          }
          containers.set(id, d.make.container);
          if (encode !== undefined) codecs.set(id, encode.codec);
          ops.set(
            id,
            encode !== undefined
              ? "convert_picture"
              : d.make.inputs.some((i) => i.keep !== undefined)
                ? "cut"
                : d.convert
                  ? "convert"
                  : input.files.length > 1
                    ? "merge"
                    : d.make.inputs.length > 1 ||
                        d.make.cover !== undefined ||
                        d.make.chapters !== undefined ||
                        d.embedded.tags
                      ? "embed"
                      : "extract",
          );
          const ext = extensionOf(d.make.container);
          const final = path.join(input.work, `media.${ext}`);
          const temp = path.join(input.work, `media.pass.${ext}`);
          const again = path.join(input.work, `media.again.${ext}`);
          temps.push(temp, again);
          for (const f of [temp, again]) yield* disk(files.remove(f));
          const stayed = yield* onOneDrive;
          // A sound too quiet to measure gets no tags and isn't adjusted; one
          // FFmpeg can't measure, such as a codec it copies but can't
          // decode, gets neither, with a notice: even loudness is an extra.
          let unmeasured = false;
          const measured =
            d.measure === undefined
              ? undefined
              : yield* Effect.forEach(d.measure.tracks, (t) =>
                  inst
                    .loudness({
                      path: t.path,
                      stream: t.stream,
                      ...(t.keep === undefined ? {} : { keep: t.keep }),
                      run,
                    })
                    .pipe(
                      Effect.catch(() =>
                        Effect.sync(() => {
                          unmeasured = true;
                          return undefined;
                        }),
                      ),
                    ),
                );
          const loudness =
            measured === undefined || measured.every((m) => m === undefined)
              ? {}
              : { loudness: { measured, ...(d.measure?.adjust ? { adjust: true as const } : {}) } };
          const make = (picture: Encode | undefined, output = temp) =>
            inst.make({
              make: {
                ...d.make,
                ...loudness,
                ...(picture === undefined ? {} : { picture }),
                output,
              },
              run,
              report: report(step, id),
            });
          let used = encode;
          const first = yield* make(used)
            .pipe(
              // A graphics card that passed its trial but fails this picture
              // is marked failed, and the processor converts it in a CPU
              // slot, with a notice.
              Effect.catchIf(
                (e) => onCard && e._tag === "engine_error" && e.code === "ffmpeg",
                () =>
                  Effect.gen(function* () {
                    yield* retest(run, chosen!.encoder);
                    fellBack.set(id, chosen!.encoder);
                    if (held !== undefined) yield* held.release;
                    if (forCard) {
                      yield* disk(files.remove(temp));
                      return yield* withoutCard;
                    }
                    held = yield* slot("cpu");
                    const software = softwareEncoder[encode!.codec];
                    encoders.set(id, { on: "cpu", name: encoderSpecs[software]!.name });
                    yield* disk(files.remove(temp));
                    used = onEncoder(used!, software, words!, chosen!.numbers);
                    return yield* make(used);
                  }),
              ),
            )
            .pipe(
              // A conversion that stops for any reason but a broken input or
              // the disk is the conversion's failure, which keeps the input.
              Effect.mapError((e): PassError | { readonly _tag: "without_card" } =>
                encode !== undefined && e._tag === "engine_error" && e.code === "ffmpeg"
                  ? {
                      _tag: "converting",
                      ...(progress.get(id)?.unit === "seconds" &&
                      progress.get(id)?.done !== undefined
                        ? { at: progress.get(id)!.done! }
                        : {}),
                    }
                  : e,
              ),
            );
          // A conversion held to a rate runs first at its word's number, and
          // once more, made smaller (`madeSmaller`), only when its picture came
          // out above the rate, on the encoder the first run ended on.  Where
          // that guessed a quality and the picture is above the rate still, it
          // runs a last time, under the peak limit.  The smallest file stands,
          // and what was made before a run that fails.
          let done = first;
          // Another conversion may run while this one's file is written.
          const slotFree = Effect.gen(function* () {
            if (held === undefined) return;
            converted.add(id);
            yield* held.release;
          });
          yield* stayed;
          // The rate of a made file's picture where it is above `holdTo`.
          const aboveRate = (file: string) =>
            Effect.map(inst.inspect({ path: file, run }), (made) => {
              const own = made.streams.find((t) => t.kind === "picture")?.bitrate;
              const rate =
                own !== undefined && own > 0
                  ? own
                  : made.bitrate === undefined
                    ? undefined
                    : made.bitrate - (d.soundRate ?? 0);
              return rate !== undefined && rate > d.holdTo! ? rate : undefined;
            });
          if (d.holdTo !== undefined && used !== undefined) {
            const limited: Encode = { ...used, maxRate: d.holdTo };
            const above = yield* aboveRate(temp);
            let next = above === undefined ? undefined : madeSmaller(used, above, d.holdTo);
            while (next !== undefined) {
              const guessed = next.maxRate === undefined;
              // Told before it begins, so the run before's progress never
              // stands for this one's.
              secondRuns.add(id);
              progress.delete(id);
              const smaller = yield* Effect.andThen(onProgress(step), make(next, again)).pipe(
                Effect.map((m): typeof first | undefined => m),
                Effect.catchIf(
                  (e) => e._tag === "engine_error",
                  () => Effect.succeed(undefined),
                ),
              );
              // A file that can't be looked at, as on a drive that falters, asks
              // for no further run: its size alone is compared, once the drive answers.
              const still =
                guessed && smaller !== undefined
                  ? yield* aboveRate(again).pipe(
                      Effect.catchIf(
                        (e) => e._tag === "engine_error",
                        () => Effect.succeed(undefined),
                      ),
                    )
                  : undefined;
              next = still === undefined ? undefined : limited;
              if (next === undefined) yield* slotFree;
              const sizeOf = (f: string) =>
                Effect.map(waited(f, files.stat(f)), (st) => st?.size ?? Infinity);
              if (smaller !== undefined && (yield* sizeOf(again)) < (yield* sizeOf(temp))) {
                yield* rename(again, temp);
                done = smaller;
                // Its room goes back before the first file gets its name, which a
                // full APFS drive refuses else.
              } else yield* waited(again, files.remove(again));
            }
          }
          const out = yield* inst.inspect({ path: temp, run });
          // A file that ended early may lack only its last bytes, so it is
          // fetched again only where what it gave came out short.
          for (const early of done.endedEarly ?? []) {
            const by = shortFrom(early, d.taken, out);
            if (by !== undefined && input.files.some((f) => f.path === early))
              return yield* Effect.fail({ _tag: "corrupt", path: early, short: by } as const);
          }
          // A FLAC cut before 1.2.0, or taken out of a cut video, says the
          // whole's length, so what a delivered one says of its length proves
          // nothing: one that gives less is cut from all it has.
          const delivered = input.own !== undefined;
          const overstates = delivered && input.files.every((f) => /\.flac$/i.test(f.path));
          const short = d.whole && !overstates ? shortBy(d.make.duration, out.duration) : undefined;
          if (short !== undefined) return yield* Effect.fail({ _tag: "short", ...short } as const);
          yield* slotFree;
          yield* stayed;
          yield* rename(temp, final);
          const untagged: ReadonlyArray<MediaNotice> =
            unmeasured || done.untagged === true
              ? [{ code: "loudness_not_tagged", params: { container: d.make.container } }]
              : [];
          const tagged =
            "loudness" in loudness && d.measure?.adjust !== true && untagged.length === 0;
          // An exact cut's picture the tool's encoder could only make 8-bit says
          // so, and says when HDR became SDR, converted or not.
          const shallow: ReadonlyArray<MediaNotice> =
            done.eightBit === undefined
              ? []
              : [{ code: eightBitNotice[done.eightBit], params: {} }];
          // A converted file larger than the files it came from says so, where
          // their drives answer: the file has its name, and waits for nothing
          // more here.
          const sizes =
            encode === undefined
              ? []
              : yield* Effect.forEach([...input.files.map((f) => f.path), final], (f) =>
                  Effect.map(files.stat(f), (st) => st?.size ?? 0),
                ).pipe(Effect.orElseSucceed(() => []));
          const after = sizes.at(-1) ?? 0;
          const before = sizes.slice(0, -1).reduce((a, b) => a + b, 0);
          const fell = fellBack.get(id);
          fellBack.delete(id);
          const sized: ReadonlyArray<MediaNotice> =
            encode !== undefined && before > 0 && after !== before
              ? [
                  {
                    code: after > before ? "converted_larger" : "converted_smaller",
                    params: { to: encode.codec, before, after },
                  },
                ]
              : [];
          return {
            path: final,
            container: d.make.container,
            arrived: arrivedOf(out),
            own,
            ...(encode !== undefined && before > 0 ? { converted: { before, after } } : {}),
            ...replaced,
            ...told,
            ...(d.measure === undefined
              ? {}
              : {
                  embedded: {
                    ...told.embedded,
                    loudness: tagged,
                    ...(!tagged && d.measure.adjust !== true && done.untagged === true
                      ? { loudnessNotTagged: true as const }
                      : {}),
                  },
                }),
            notices: [
              ...told.notices,
              ...sized,
              ...shallow,
              ...untagged,
              ...(fell === undefined
                ? []
                : [{ code: "encoder_fallback", params: { encoder: fell } } as const]),
            ],
          } satisfies Passed;
        });
        const fetched = new Set(input.files.map((f) => f.path));
        const passing = Effect.catchTag(work, "without_card", () => {
          using = [];
          return Effect.catchTag(work, "without_card", Effect.die);
        });
        return yield* start(
          step,
          id,
          "media",
          input.work,
          Effect.mapError(passing, fetchAgain(fetched)),
          onEnd,
          input.room,
          t.passed,
        );
      }),

    // Makes the file of the output `step` names, in the work folder, as
    // its `outputMakers` entry says, from the input that entry made of what
    // Tasks resolved.  It runs beside its task's pass, as a step of its
    // own; none takes a slot, and only a thumbnail that isn't a JPEG runs a
    // tool.
    makeOutput: (
      step: StepRef,
      input: OutputInput,
      onEnd: (e: Ended<Made>) => Effect.Effect<void>,
      tryAt?: Micros,
    ) =>
      Effect.gen(function* () {
        if (draining) return { _tag: "ended" } as const;
        const key: OutputKey = input.output;
        const maker = outputMakers[key];
        const ended = (e: Ended<Made> | Stopped): Effect.Effect<void> =>
          e._tag === "corrupt" || e._tag === "lacks" || e._tag === "one_track"
            ? onEnd(failed(key))
            : onEnd(e);
        return yield* maker.run(input, {
          start: (folder, work, passed) => {
            // Asked after a failure too: the drive that is back may lack the file.
            const whole = Effect.gen(function* () {
              const stayed = yield* onOneDrive(folder, disk);
              const made = yield* Effect.tapError(work, () => stayed);
              yield* stayed;
              return made;
            });
            return start(step, keyOf(step), key, folder, whole, ended, 1, passed);
          },
          toolFor: toolFor(tryAt, onEnd),
          processor,
          disk,
          files,
          rename,
          pictureOf,
          writeWhole,
          removeAtEnd,
          offlineHold: (folder) => Effect.map(now, (at) => folderOffline(folder, at)),
        });
      }),

    // Splits the pass's file into one file per chapter (the planner's
    // `split`): each a make of one stretch of it, copied and cut on its
    // keyframes or cut exactly as `cut` says, its tracks written again for
    // its stretch, tagged with its chapter's title, and measured on its own
    // for even loudness.  A file that broke off fails it as `short_output`
    // where FFmpeg says it ended early.  Only an exact cut takes a CPU slot.  It runs again
    // whole from the pass's file, which it never changes.
    split: (
      step: StepRef,
      input: SplitInput,
      onEnd: (e: Ended<Split> | Stopped) => Effect.Effect<void>,
      tryAt?: Micros,
    ) =>
      Effect.gen(function* () {
        if (draining) return { _tag: "ended" } as const;
        const id = keyOf(step);
        const t = yield* toolFor(tryAt, onEnd);
        if (t._tag !== "ready") return t;
        const run = t.run;
        const work = Effect.gen(function* () {
          const temps: Array<string> = [];
          yield* removeAtEnd(temps);
          const { waited, onOneDrive, rename } = keeping(step, input.work);
          const inst = yield* processor.open();
          ops.set(id, "inspect");
          const whole = yield* inst.inspect({ path: input.path, run });
          const length = whole.duration === undefined ? undefined : whole.duration * 1000;
          const filled = filledChapters(input.chapters, input.duration ?? length);
          const shifted = input.kept === undefined ? filled : shiftChapters(filled, input.kept);
          const pic = whole.streams.find((x) => x.kind === "picture");
          const exact = input.cut === "exact" && pic !== undefined;
          // The file's time against the item's, as a pass takes it.
          const starts = shiftOf(whole) ?? 0;
          const keyframes =
            pic === undefined || exact || shifted.length < 2
              ? undefined
              : (yield* inst.keyframes({
                  path: input.path,
                  index: pic.index,
                  near: shifted.slice(1).map((c) => c.start - starts),
                  run,
                })).times.map((k) => k + starts);
          const planned = chapterFiles(shifted, length, keyframes);
          if (planned.length === 0) {
            const exactly = chapterFiles(shifted, length).length > 0;
            const why: MediaNotice = exactly
              ? { code: "not_split_on_keyframes", params: { choice: "cut", value: "exact" } }
              : { code: "not_split", params: {} };
            return { files: [], notices: [why] } satisfies Split;
          }
          if (exact) {
            const l = yield* host.lease("cpu", yield* now);
            if ("code" in l) return yield* Effect.fail({ _tag: "slot" as const, hold: l });
            yield* Scope.addFinalizer(yield* Effect.scope, l.release);
          }
          const notices: Array<MediaNotice> = [];
          // The whole file's own subtitle streams aren't cut apart from its
          // media: each file takes the tracks written again for it, and
          // any other goes.
          const container = input.container;
          const sources = yield* Effect.forEach(input.subtitles ?? [], (f) =>
            Effect.map(disk(captionText(files, f.path)), (read) => {
              const text = read === "too_large" ? undefined : read;
              return { f, text, served: servedOf(f.path, text) };
            }),
          );
          const texts = sources.flatMap((x) => {
            const kind = subtitleKind(x.served);
            const fit = subtitleFit(container, kind);
            const format = fit === "no" ? "as_served" : embedFormat(container, kind, fit);
            if (format === "as_served" || x.text === undefined) return [];
            const cut = convertSubtitles(x.served, x.text, format, {
              automatic: x.f.automatic,
              kept: input.kept,
            });
            // As the pass left them out.
            return cut === undefined || !cut.words ? [] : [{ ...x, format, text: cut.text }];
          });
          // A pass puts the media's own tracks before the site's.
          const tracks = whole.streams.filter((x) => x.kind === "subtitle");
          for (const st of tracks.slice(0, Math.max(0, tracks.length - texts.length)))
            notices.push({
              code: "track_dropped",
              params: {
                kind: streamKind(st),
                container,
                ...(st.language === undefined ? {} : { language: st.language }),
              },
            });
          // SponsorBlock's marks in the whole file's time.
          const marks = (input.marked ?? []).flatMap((m) => {
            const at = mapSpan(input.kept, m.start, m.end);
            return at === undefined ? [] : [{ ...m, ...at }];
          });
          // A stream copied as it is, with its language and title.
          const taken = (x: Stream) => ({
            index: x.index,
            kind: x.kind,
            ...(x.language === undefined ? {} : { language: x.language }),
            ...(x.title === undefined ? {} : { title: x.title }),
            ...(x.kind === "subtitle" && x.plays === true ? { plays: true as const } : {}),
          });
          const quiet = { progress: () => Effect.void, notice: () => Effect.void };
          // Ogg holds its cover as a tag, which reads as a stream but can't be
          // copied as one: each file is given it as an image, as a pass is.
          const inTag = container === "ogg" || container === "opus";
          const held = inTag ? whole.streams.find((x) => x.kind === "cover") : undefined;
          const image = path.join(input.work, "split.cover.jpg");
          if (held !== undefined) temps.push(image);
          const unread =
            held === undefined
              ? undefined
              : yield* inst
                  .still({ still: { input: input.path, stream: held.index, output: image }, run })
                  .pipe(
                    Effect.as(undefined),
                    Effect.catch((e) =>
                      e._tag === "engine_error" && e.code === "unreadable"
                        ? Effect.succeed(failed("thumbnail", undefined, e.said).failure)
                        : Effect.fail(e),
                    ),
                  );
          if (unread !== undefined)
            notices.push({
              code: "extra_not_made",
              params: { output: "thumbnail", reason: unread },
            });
          const cover = held === undefined || unread !== undefined ? {} : { cover: image };
          const copied = (x: Stream) =>
            x.kind === "picture" || x.kind === "sound" || (x.kind === "cover" && !inTag);
          const streams = whole.streams.filter(copied).map(taken);
          const ext = extensionOf(container);
          ops.set(id, "split");
          const made: Array<Split["files"][number]> = [];
          // Whole or not at all: finished files would hold room the next run needs.
          yield* Effect.addFinalizer((exit) =>
            Exit.isSuccess(exit)
              ? Effect.void
              : Effect.forEach(made, (f) => Effect.ignore(files.remove(f.path)), { discard: true }),
          );
          let untagged = false;
          const stayed = yield* onOneDrive;
          for (const c of planned) {
            progress.set(id, { done: made.length, total: planned.length, unit: "entries" });
            yield* onProgress(step);
            const end = c.to ?? length;
            const span = end === undefined ? undefined : end - c.from;
            // A track with no words in the chapter stays out of its file.
            const subs = yield* Effect.forEach(texts, (x, i) =>
              Effect.gen(function* () {
                const to = path.join(input.work, `split.${c.number}.${i}.${x.format}`);
                const text = convertSubtitles(x.format, x.text, x.format, {
                  automatic: false,
                  kept: [c.to === undefined ? { from: c.from } : { from: c.from, to: c.to }],
                });
                if (text === undefined)
                  return yield* Effect.fail({ _tag: "unmade" as const, output: "media" });
                if (!text.words) return [];
                temps.push(to);
                yield* waited(to, files.write(to, text.text));
                const codec = subtitleAs(container, x.format);
                return [
                  {
                    path: to,
                    streams: [
                      {
                        index: 0,
                        kind: "subtitle" as const,
                        ...(codec === undefined ? {} : { codec }),
                        language: x.f.language,
                        ...(x.f.automatic
                          ? { title: "Auto-generated" }
                          : x.f.title === undefined
                            ? {}
                            : { title: x.f.title }),
                      },
                    ],
                  },
                ];
              }),
            ).pipe(
              // A player shows each file's first, as it does the whole file's.
              Effect.map((x) =>
                x.flat().map((sub, n) =>
                  n > 0 || input.hidesSubtitles === true
                    ? sub
                    : {
                        ...sub,
                        streams: sub.streams.map((s) => ({ ...s, plays: true as const })),
                      },
                ),
              ),
            );
            const inside = marks.flatMap((m) => {
              const from = Math.max(m.start, c.from) - c.from;
              const to = Math.min(m.end, end ?? m.end) - c.from;
              return to > from ? [{ ...m, start: from, end: to }] : [];
            });
            const chapters =
              inside.length === 0 || span === undefined || !holdsChapters(container)
                ? undefined
                : markSegments([{ start: 0, end: span, title: c.title }], inside, span);
            const tags: Tags = {
              ...(c.title === "" ? {} : { title: c.title }),
              ...(input.tracks === undefined
                ? {}
                : {
                    track: c.number,
                    ...(input.tracks.album === undefined ? {} : { album: input.tracks.album }),
                    ...(input.tracks.artist === undefined
                      ? {}
                      : { albumArtist: input.tracks.artist }),
                  }),
            };
            const final = path.join(input.work, `chapter.${c.number}.${ext}`);
            const temp = path.join(input.work, `chapter.${c.number}.pass.${ext}`);
            temps.push(temp);
            yield* waited(temp, files.remove(temp));
            const cut = yield* inst.make({
              make: {
                inputs: [
                  {
                    path: input.path,
                    keep: [
                      c.to === undefined
                        ? { from: Math.max(0, c.from - starts) }
                        : { from: Math.max(0, c.from - starts), to: c.to - starts },
                    ],
                    streams,
                  },
                  ...subs,
                ],
                container,
                sound: "copy",
                ...(exact ? { exact: true } : {}),
                tags,
                ...cover,
                // The whole file's own loudness tags don't hold for a chapter.
                ...(input.loudness === true ? { loudness: "left_out" as const } : {}),
                ...(chapters === undefined ? {} : { chapters }),
                output: temp,
                ...(span === undefined ? {} : { duration: span / 1000 }),
              },
              run,
              report: quiet,
            });
            yield* stayed;
            if (cut.endedEarly?.includes(input.path) === true) {
              const got = (yield* inst.inspect({ path: temp, run })).duration ?? 0;
              const by = shortBy(span === undefined ? undefined : span / 1000, got);
              if (by !== undefined) return yield* Effect.fail({ _tag: "short", ...by } as const);
            }
            // Even loudness: each sound track measured, then tagged in a copy
            // of the file; a chapter none can be measured of stays untagged.
            const own =
              input.loudness === true ? yield* inst.inspect({ path: temp, run }) : undefined;
            const measured =
              own === undefined
                ? undefined
                : yield* Effect.forEach(
                    own.streams.filter((x) => x.kind === "sound"),
                    (x) =>
                      inst
                        .loudness({ path: temp, stream: x.index, run })
                        .pipe(Effect.catch(() => Effect.succeed(undefined))),
                  );
            if (measured === undefined || measured.every((m) => m === undefined)) {
              if (measured !== undefined && measured.length > 0) untagged = true;
              yield* stayed;
              yield* rename(temp, final);
            } else {
              const tagged = path.join(input.work, `chapter.${c.number}.tags.${ext}`);
              temps.push(tagged);
              yield* waited(tagged, files.remove(tagged));
              const done = yield* inst.make({
                make: {
                  inputs: [
                    {
                      path: temp,
                      streams: own!.streams.filter((x) => x.kind !== "cover" || !inTag).map(taken),
                    },
                  ],
                  container,
                  sound: "copy",
                  ...cover,
                  loudness: { measured },
                  ...(chapters === undefined ? {} : { chapters }),
                  output: tagged,
                },
                run,
                report: quiet,
              });
              if (done.untagged === true) untagged = true;
              yield* stayed;
              yield* rename(tagged, final);
            }
            const out = yield* inst.inspect({ path: final, run });
            made.push({ path: final, number: c.number, title: c.title, arrived: arrivedOf(out) });
          }
          if (untagged) notices.push({ code: "loudness_not_tagged", params: { container } });
          return { files: made, notices } satisfies Split;
        });
        return yield* start(step, id, "media", input.work, work, onEnd, input.room, t.passed);
      }),

    // The bytes a step whose last run found its drive full needs free there
    // before its next, else 0.
    roomFor: (step: StepRef): number => full.get(keyOf(step))?.room ?? 0,
    // The steps that wait for such room.
    waitingForRoom: (): ReadonlyArray<StepRef> => [...full.values()].map((f) => f.step),
    // Stops a step if it runs, and forgets the room it waits for.
    stop: (step: StepRef) =>
      Effect.andThen(
        Effect.sync(() => {
          looked.delete(keyOf(step));
          full.delete(keyOf(step));
        }),
        FiberMap.remove(fibers, keyOf(step)),
      ),
    // From its start until its end is reported (see `fibers`).
    running: (step: StepRef) =>
      Option.match(FiberMap.getUnsafe(fibers, keyOf(step)), {
        onNone: () => false,
        onSome: (f) => !reported.has(f),
      }),
    // The tasks with a step running.
    runningTasks: (): ReadonlyArray<string> =>
      [...fibers].flatMap(([id, f]) => (reported.has(f) ? [] : [taskOfStepId(id)])),
    progressOf: (step: StepRef) => progress.get(keyOf(step)),
    // The hold a running step waits out with the file it made.
    waitOf: (step: StepRef) => waits.get(keyOf(step)),
    // How many passes converting the picture run now on the processor or the
    // graphics card, which a step waiting for that slot counts ahead of it.
    convertingOn: (on: "cpu" | "gpu"): number =>
      [...encoders].filter(
        ([k, e]) =>
          e.on === on &&
          !converted.has(k) &&
          ops.get(k) === "convert_picture" &&
          Option.match(FiberMap.getUnsafe(fibers, k), {
            onNone: () => false,
            onSome: (f) => !reported.has(f),
          }),
      ).length,
    // What a pass is doing, or last did, for the step's name: merging,
    // converting, …; kept while the daemon runs and the task is there, as
    // its encoder is.
    opOf: (step: StepRef) => ops.get(keyOf(step)),
    // The container a running pass makes its file in, for the step's name.
    containerOf: (step: StepRef) => containers.get(keyOf(step)),
    // The codec it converts its picture to, which a cap alone leaves to it.
    codecOf: (step: StepRef) => codecs.get(keyOf(step)),
    // Whether it converts the picture again now, for a smaller file.
    secondRunOf: (step: StepRef) => secondRuns.has(keyOf(step)),
    // What converts a running pass's picture: the processor or the
    // graphics card, and the encoder's name for people.
    encoderOf: (step: StepRef) => encoders.get(keyOf(step)),
    // A removed task's: what its steps did, which no row reads any more.
    forget: (task: string) => {
      for (const m of [ops, containers, codecs, encoders, fellBack, full])
        for (const k of m.keys()) if (k.startsWith(`${task}.`)) m.delete(k);
    },
    // The item a file's tags say it holds: Arroxy's key, which tagging writes
    // (`TagSource.item`), else its link as `itemOfLink` keys it, so a file
    // tagged before the key was written is known by the link tagging wrote
    // or yt-dlp's.  Undefined where no tag says, the file can't be read, or
    // FFmpeg isn't set up yet; it reads no more than the tags (no network).
    keyOf: (
      file: string,
      itemOfLink: (link: string) => { readonly site: string; readonly id: string } | undefined,
    ) =>
      Effect.map(
        onProcessor((inst, run) => inst.look({ path: file, run }), "media:tags"),
        (l) => (l === undefined ? undefined : itemIn(l.about, itemOfLink)),
      ),
    /**
     * What a file Arroxy didn't make holds and says of itself, from its
     * header alone: `later` while FFmpeg isn't set up, `unreadable` where it
     * can't read the file, be run on it, or answer within a minute.  `itemOfLink` keys the link its tags name; `fromComment`: a
     * comment alone names it, which may be any site's.
     */
    lookAt: (
      file: string,
      itemOfLink: (
        link: string,
        fromComment: boolean,
      ) => { readonly site: string; readonly id: string } | undefined,
    ): Effect.Effect<Read> =>
      Effect.gen(function* () {
        const ffmpeg = yield* host.readyTool("ffmpeg", yield* now);
        if (ffmpeg === undefined) return { _tag: "later" } as const;
        const looked = yield* processing(
          ffmpeg,
          (inst, run) => inst.look({ path: file, run }),
          "media:found",
        ).pipe(Effect.timeoutOption(LOOK_MS), Effect.result);
        if (looked._tag === "Failure" || Option.isNone(looked.success))
          return { _tag: "unreadable" } as const;
        const { about, inspected } = looked.success.value;
        const item =
          about.link === undefined
            ? undefined
            : itemIn(about, (l) => itemOfLink(l, about.fromComment === true));
        const { title, artist, album, albumArtist, track, date } = inspected.song ?? {};
        const said = date === undefined ? undefined : yearIn(date);
        const year = said === undefined ? undefined : Number(said);
        // A video's artist is whoever put it up, as yt-dlp writes it.
        const video = inspected.streams.some((s) => s.kind === "picture");
        const subtitles = inspected.streams.flatMap((s) =>
          s.kind !== "subtitle"
            ? []
            : [
                {
                  index: s.index,
                  ...(s.codec === undefined ? {} : { codec: s.codec }),
                  ...(s.language === undefined ? {} : { language: s.language }),
                },
              ],
        );
        return {
          _tag: "read",
          kind: video ? "video" : "audio",
          holds: {
            arrived: arrivedOf(inspected),
            ...(inspected.container === undefined ? {} : { container: inspected.container }),
            ...(subtitles.length === 0 ? {} : { subtitles }),
          },
          ...(item === undefined ? {} : { item: { ...item, link: about.link! } }),
          catalog: Object.fromEntries(
            Object.entries(
              video
                ? { title, uploader: artist, year }
                : { title, artist, album, albumArtist, track, year },
            ).filter(([, v]) => v !== undefined),
          ),
        } as const;
      }),
    /**
     * Makes a small JPEG at `to` of what a file the person had already shows: a
     * frame of a video, the one at `at` or one a little way in, or a sound's cover.  Answers `none`
     * where it has none FFmpeg can read, `slow` where that took too long, and
     * `later` while FFmpeg isn't set up.  It ends, and lets go of the file, when
     * interrupted.
     */
    pictureOf: (a: {
      readonly file: string;
      readonly kind: "video" | "audio";
      /** In seconds, where it is known. */
      readonly length: number | undefined;
      readonly to: string;
      readonly width: number;
      /** In seconds. */
      readonly at?: number;
    }): Effect.Effect<"made" | "none" | "slow" | "later"> =>
      Effect.gen(function* () {
        const ffmpeg = yield* host.readyTool("ffmpeg", yield* now);
        if (ffmpeg === undefined) return "later";
        const made = yield* processing(
          ffmpeg,
          (inst, run) =>
            inst.poster({
              poster: {
                input: a.file,
                output: a.to,
                width: a.width,
                ...(a.kind !== "video"
                  ? {}
                  : a.at === undefined
                    ? { at: pictureAt(a.length) }
                    : { at: a.at, exact: true }),
              },
              run,
            }),
          "media:found",
        ).pipe(Effect.timeoutOption(PICTURE_MS), Effect.result);
        if (made._tag === "Success") return Option.isSome(made.success) ? "made" : "slow";
        return (made.failure as { readonly code?: string }).code === "unreadable"
          ? "none"
          : "later";
      }),
    /**
     * What a file the person had already says, by its own subtitles: those
     * `beside` it, each of which is read whole, else those `inside` it, whose
     * read may go through the whole file.  The first says best what it says
     * (`Transcripts.keep`).  Those that can't be read, hold no words, are too
     * large or take over an hour are left out.  Fails with `Offline` once a
     * drive is away.
     */
    ownText: (a: {
      readonly file: string;
      readonly beside: ReadonlyArray<{ readonly file: string; readonly language?: string }>;
      readonly inside:
        | { readonly index: number; readonly codec?: string; readonly language?: string }
        | undefined;
      /** The languages of its sound. */
      readonly spoken: ReadonlyArray<string>;
    }): Effect.Effect<OwnText, unknown> =>
      Effect.gen(function* () {
        const base = (tag: string | undefined) => tag?.split("-")[0]!.toLowerCase();
        const spoken = new Set(a.spoken.map(base));
        const texts: Array<Transcribed> = [];
        const add = (
          language: string | undefined,
          format: string,
          lines: ReturnType<typeof linesOf>,
        ) => {
          if (lines === undefined || lines === "too_large" || lines.length === 0) return;
          texts.push({
            source: "file",
            ...(language === undefined ? {} : { language }),
            inSpokenLanguage: language !== undefined && spoken.has(base(language)),
            madeBy: { format },
            lines,
          });
        };
        for (const b of a.beside) {
          const got = yield* Effect.result(captionText(host.files, b.file));
          if (got._tag === "Failure" && isOffline(got.failure))
            return yield* Effect.fail(got.failure);
          const text = got._tag === "Success" ? got.success : undefined;
          // One gone, closed to Arroxy or in an old code page, which reads as
          // no words anyone wrote, holds up none of the others.
          if (text === undefined || text === "too_large" || text.includes("\uFFFD")) continue;
          const served = servedOf(b.file, text);
          add(b.language, served, linesOf(served, text, {}));
        }
        const { inside } = a;
        if (texts.length > 0 || inside === undefined) return { _tag: "texts", texts } as const;
        const ffmpeg = yield* host.readyTool("ffmpeg", yield* now);
        if (ffmpeg === undefined) return { _tag: "later" } as const;
        const words = yield* processing(
          ffmpeg,
          (inst, run) =>
            inst.words({
              path: a.file,
              stream: inside.index,
              codec: inside.codec as SubtitleCodec | undefined,
              most: MAX_CAPTION_BYTES,
              run,
            }),
          "media:found",
        ).pipe(Effect.timeoutOption(WORDS_MS), Effect.result);
        if (words._tag === "Success") {
          // One that takes longer is given up until it changes, or each start would take as long again.
          if (Option.isSome(words.success)) {
            const text = words.success.value;
            add(inside.language, "inside", linesOf(servedOf("", text), text, {}));
          }
        } else {
          const { code } = words.failure as { readonly code?: string };
          if (code !== "unreadable") return { _tag: "later" } as const;
          // Nothing reads one that went, nor one whose drive left.
          if ((yield* host.files.stat(a.file)) === undefined) return { _tag: "later" } as const;
        }
        return { _tag: "texts", texts } as const;
      }),
    /**
     * A checksum of a file's sound, whatever its tags and container, or
     * `NO_SOUND` for one that has none; undefined while FFmpeg isn't set up.  It
     * reads the file through, and lets go of it when interrupted.  `into`: also
     * writes its first sound at `to`, as what hears speech takes it, `most` ms of
     * it where given.  Fails where the file can't be read through, with `Offline`
     * once its drive is away, and with code `no_space` where `to` has no room.
     */
    soundOf: (
      file: string,
      into?: { readonly to: string; readonly most?: number },
    ): Effect.Effect<string | undefined, unknown> =>
      Effect.gen(function* () {
        const ffmpeg = yield* host.readyTool("ffmpeg", yield* now);
        if (ffmpeg === undefined) return undefined;
        const sum = yield* processing(
          ffmpeg,
          (inst, run) => inst.sound({ path: file, ...into, run }),
          "media:sound",
          // A drive that left fails the look, which says more than FFmpeg does.
        ).pipe(Effect.tapError(() => host.files.stat(file)));
        return sum ?? NO_SOUND;
      }),
    drain: Effect.suspend(() => {
      draining = true;
      return FiberMap.clear(fibers);
    }),
  };
});
export type Media = Effect.Success<ReturnType<typeof makeMedia>>;

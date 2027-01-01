// A processor: an engine that makes outputs from files a task already has,
// with no network request (ARCHITECTURE.md, Engines, "An engine is a
// downloader").  Media decides what each pass makes, in Arroxy's terms;
// the processor only knows how its tool makes it.  Interrupting `make`
// stops it (ARCHITECTURE.md, Engines, "Engines own no task's state") and
// leaves nothing Media must keep: a pass runs again from its inputs.

import type { Effect, FileSystem, Scope } from "effect";
import type { Report } from "./downloader.ts";
import type {
  AudioCodec,
  ProcessorError,
  SpawnError,
  Spawner,
  ToolName,
  ToolRef,
  VideoCodec,
} from "./values.ts";

// A subtitle stream's format, in Arroxy's terms: `timed_text` is MP4's own
// text format (3GPP Timed Text); `bitmap` is any picture-based format, such
// as PGS or VobSub, which no text format can carry.
export type SubtitleCodec = "srt" | "vtt" | "ass" | "timed_text" | "bitmap" | "other";

// One stream of a file, as the processor read it.  `cover` is a picture
// attached as cover art, never the item's picture.
export interface Stream {
  readonly index: number; // the file's own stream number, which `make` takes
  readonly duration?: number; // seconds, where the file says it of the stream
  readonly kind: "picture" | "sound" | "subtitle" | "cover" | "other";
  readonly codec?: VideoCodec | AudioCodec | SubtitleCodec;
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
  readonly hdr?: boolean; // a PQ or HLG transfer
  // A picture's bits per sample and chroma subsampling, as its pixel
  // format says; 4:2:0 at 8 bits is what every player decodes.
  readonly bitDepth?: number;
  readonly chroma?: "420" | "422" | "444" | "other";
  // The frames' timing varies, as a phone's recording's does: some frame
  // lies off the constant-rate grid the first and last frames set, read
  // from the picture's first packets; absent when they can't be read.
  readonly variableFrameRate?: boolean;
  readonly bitrate?: number; // bits/s, when the file says
  readonly channels?: number;
  readonly language?: string; // BCP 47; absent when the file says none or und
  readonly title?: string;
  // The sound or subtitles its file says to start with: a player shows no
  // subtitles by itself where none are marked so.
  readonly plays?: true;
  // A sound that is no plain one of the picture, as a commentary or a
  // description of it.
  readonly aside?: true;
}
// What a file's own tags say of a song: its artist as the one line they
// hold.  A blank one is absent, and so is one whose text can't be read; a
// track is 1 or more.
export interface SongTags {
  readonly title?: string;
  readonly artist?: string;
  readonly albumArtist?: string;
  readonly album?: string;
  readonly track?: number;
  readonly tracks?: number; // how many the album has, beside `track`
  readonly date?: string; // as the file writes it, such as a year alone
}
export interface Inspected {
  readonly container?: string; // the processor's own name for it, which `make` reads it as
  // A stream's pieces as they were served, whatever the file's name says:
  // MPEG-TS, or a sound with DASH's own brand, which some players refuse
  // until a pass rewrites them.
  readonly pieces?: true;
  readonly duration?: number; // seconds
  readonly bitrate?: number; // bits/s of the whole file
  readonly streams: ReadonlyArray<Stream>;
  readonly song?: SongTags; // absent when its tags say none of it
  // Its tags name several artists each by itself, which a copy joins into one.
  readonly artistsApart?: true;
  // The song's words its tags hold, and the tool's own key for the tag.
  readonly lyrics?: { readonly text: string; readonly key: string };
  // The comment its sound track brings into an Ogg copy, a description Arroxy
  // wrote included, which Ogg keeps there; set only for an Ogg file.
  readonly comment?: string;
  // In ms, how far the picture's first frame lies after the file's own start;
  // absent when it starts with the file.  A muxer's shift of the whole
  // timeline, as FFmpeg 8.1's Matroska gives a copy of AAC with priming,
  // shows here and nowhere else: the file doesn't say where the item's 0 is.
  readonly pictureStart?: number;
}
// What a file's tags say of the item it holds: Arroxy's key for it
// (`Tags.item`), and its page as a link, as `Tags.link` writes it or
// yt-dlp's `purl` does, or as a file's URL names it.  Absent where no tag says.
// `fromComment`: only a comment holds the link, as in an MP4, which may be any site's.
export interface About {
  readonly item?: string;
  readonly link?: string;
  readonly fromComment?: boolean;
}

export interface Looked {
  readonly about: About;
  readonly inspected: Inspected;
}

// The containers a pass can write, by Arroxy's names.  `m4a` holds only AAC
// or ALAC; a processor maps each to its own muxer.
export type Container = "mp4" | "mkv" | "webm" | "m4a" | "mp3" | "opus" | "ogg" | "flac" | "wav";

// A chapter as written into a file, in milliseconds from the output's start.
export interface Chapter {
  readonly start: number;
  readonly end: number;
  readonly title: string;
}

// Tags written into a file, in Arroxy's terms; the processor maps each to
// the container's own key.  `date` is an RFC 3339 full-date or a year;
// `link` is the item's own page, written as the file's comment and, where the
// container has one, its URL (`link-tag.ts` in engine-ffmpeg).  `item` is
// Arroxy's key for the item, in a tag of Arroxy's own that `about` reads back,
// so a file another app moved and retagged is still known as the item's.  MP4
// and M4A carry the item only as `link`: a tag of Arroxy's own there would
// cost a copy of the whole file after the pass.  WAV keeps neither.
// `artist` is the line a player shows; `artists`, two or more, each by
// itself, goes beside it where the container has a way to hold several
// (`artists-tag.ts` in engine-ffmpeg), and is left out elsewhere; also of an
// MP4 video without loudness tags, whose whole file it would copy.  Any other
// tag left out stays as the first input has it; `artist` and `albumArtist`
// given empty are taken out.
export interface Tags {
  readonly title?: string;
  readonly artist?: string;
  readonly artists?: ReadonlyArray<string>;
  readonly albumArtist?: string;
  readonly album?: string;
  readonly track?: number;
  readonly tracks?: number; // how many the album has, beside `track`
  readonly show?: string;
  readonly season?: number;
  readonly episode?: number;
  readonly date?: string;
  readonly genre?: string;
  readonly description?: string;
  readonly link?: string;
  readonly item?: string;
}

// A stretch of media kept, in milliseconds; `to` absent runs to the end.
export interface Kept {
  readonly from: number;
  readonly to?: number;
}

// The picture re-encoded whole, as Media decided (ARCHITECTURE.md, Engines,
// "An engine is a downloader"), in the encoder's own numbers, which Media
// looks up per computer: `quality` is the encoder's quality scale (x264's,
// x265's and SVT-AV1's CRF), `speed` its preset.  `depth` 8 is 4:2:0 at 8
// bits, which every player decodes; 10 is 4:2:0 at 10 bits, which keeps an
// HDR picture's range.  `sdr`: an HDR picture tone-mapped to SDR (BT.709).
// `frameRate`: every frame at this constant rate, frames dropped or
// repeated as the timing asks; `loweredFrom`: the picture's own steady rate,
// which `frameRate` is under, so the frames kept are spread evenly.
export interface Encode {
  readonly codec: "h264" | "hevc" | "av1";
  // A graphics card's encoder by the tool's own name, such as
  // `h264_videotoolbox`; absent, the processor's for the codec.  Its
  // `quality` is that encoder's own scale.
  readonly encoder?: string;
  readonly quality: number;
  readonly speed?: string;
  // In bits/s, the rate the whole picture comes out at no more than, held
  // each encoder's own way, which may spend less than `quality` would even
  // where the whole would come out under it: some hold it as a peak, and
  // some (AMD's, Intel's) as an average that drops or bounds the quality.
  readonly maxRate?: number;
  readonly depth: 8 | 10;
  readonly sdr?: true;
  readonly frameRate?: number;
  readonly loweredFrom?: number;
}

// What one pass makes: the given streams of its inputs, in order, in one
// file of `container`.  The picture is copied, but for an exact cut or an
// `Encode`; sound is copied or encoded, and a copy into FLAC may be written
// again, sample for sample; a subtitle stream is copied or written in the
// text format it names.  Written to `output`, which Media names inside the
// work folder and renames only on success.  Every file the processor writes
// beside it on the way is deleted before `make` ends.
export interface Make {
  readonly inputs: ReadonlyArray<{
    readonly path: string;
    readonly format?: string; // its `Inspected.container`: it is read as nothing else
    // The stretches of the input's picture and sound the output keeps, in
    // the input's own time, in order; absent, all of it.  Unless `exact`,
    // the picture is copied: a stretch starts at the keyframe at or before
    // its start, to the millisecond (`keyframes`), its frames before the
    // start hidden where the container can; an end that falls on a
    // keyframe, to the millisecond, ends before that keyframe's reordered
    // frames, and any other end is cut where asked.  Several stretches
    // start and end on keyframes, so no join holds hidden frames.
    readonly keep?: ReadonlyArray<Kept>;
    // The input's streams to take, as its `inspect` numbered them, each
    // with the language and title the output's stream is tagged with.
    readonly streams: ReadonlyArray<{
      readonly index: number;
      readonly kind: Stream["kind"];
      readonly language?: string; // BCP 47
      readonly title?: string;
      // A text subtitle stream written in this format; absent, copied.
      readonly codec?: "timed_text" | "vtt" | "srt";
      // The subtitles a player shows as the output starts; those without it
      // it only lists.
      readonly plays?: true;
    }>;
  }>;
  readonly container: Container;
  readonly sound:
    | "copy"
    | { readonly codec: Exclude<AudioCodec, "other">; readonly bitrate?: number }; // bits/s
  // Every kept stretch of the picture's input cut to the frame
  // (ARCHITECTURE.md, Engines, "An engine is a downloader"): the frames
  // from the first at or after the stretch's start to before its end, never
  // the frame on screen at its start when that began before it, unless the
  // stretch holds no frame, which shows that one.  The picture is
  // re-encoded in its own codec, only each stretch's head and end where the
  // codec allows, each stretch whole otherwise.
  readonly exact?: boolean;
  // The picture re-encoded whole, the cut, exact or on keyframes, made as
  // without it: the encode cuts each stretch itself, in one run, exactly
  // at both ends.
  readonly picture?: Encode;
  // Absent: the first input's own tags; present: those over them.
  // `none`: no tags but those a sound track brings with it, as Ogg's does.
  readonly tags?: Tags | "none";
  // The list of artists a sound track brings with it stays behind.  Always so
  // where `tags` isn't `none`.
  readonly artists?: "left_out";
  // The song's words, written into the file's tags as players look for them
  // there: over the first input's own, whose key as `inspect` gave it is
  // `over`.  No `text`: the first input's are taken out.  Absent, they stay
  // where the container holds them, but from or into an MP3, where they are
  // lost.  Nothing is written where `tags` is `none` or the container holds
  // none (Matroska, WebM, WAV).
  readonly lyrics?: { readonly text?: string; readonly over?: string };
  // Even loudness from each sound track's measured loudness, `measured` in
  // the order the output's sound tracks come out, none for a track too
  // quiet or too odd to measure, which is left as it is.  Each track's
  // ReplayGain track tags in the container's own form, on the track where
  // the container holds tags per track (Matroska, WebM), else on the file
  // as the container's one sound track; or, with `adjust` while the sound is
  // converted, each track itself brought to the target and no tags.  Where
  // the tags can't go into the file, such as a file of several sound tracks
  // in a container that holds tags only for the file, `make` answers
  // `untagged`.  `left_out`: the first input's own loudness tags are not
  // carried over, nor any made.
  readonly loudness?:
    | { readonly measured: ReadonlyArray<Loudness | undefined>; readonly adjust?: true }
    | "left_out";
  // The output's chapters; absent, none; `own`, the first input's, as they are.
  readonly chapters?: ReadonlyArray<Chapter> | "own";
  // A JPEG embedded as the cover, where the container holds one.
  readonly cover?: string;
  readonly output: string;
  readonly duration?: number; // seconds, for progress as a share of it
}

// A picture made into a JPEG: an image file, or a file's cover stream,
// cropped square to its middle when `square`.
export interface Still {
  readonly input: string;
  readonly stream?: number; // the input's stream, as `inspect` numbered it; absent, its first picture
  readonly output: string;
  readonly square?: true;
}

/** What `poster` makes: a small JPEG of what a file shows. */
export interface Poster {
  readonly input: string;
  readonly output: string;
  /** At most this wide, in px. */
  readonly width: number;
  /** Seconds in, where to look for a frame of its video; absent, its cover. */
  readonly at?: number;
  /** The frame shown at `at` itself, black or not, or the last there is. */
  readonly exact?: true;
}

// A sound's loudness as EBU R128 measures it: integrated loudness in LUFS,
// true peak in dBTP, loudness range in LU, and the gating threshold and the
// offset to the target that a second, adjusting pass reads.
export interface Loudness {
  readonly integrated: number;
  readonly truePeak: number;
  readonly range: number;
  readonly threshold: number;
  readonly offset: number;
}
// Even loudness's target, ReplayGain 2.0's reference level: a track's gain
// is this less its integrated loudness.
export const LOUDNESS_TARGET = -18;
// A sound's ReplayGain 2.0 track tags, by their names as players read them:
// its gain to the target in dB and its true peak as a linear sample value.
export const replayGain = (m: Loudness): ReadonlyArray<readonly [string, string]> => [
  ["REPLAYGAIN_TRACK_GAIN", `${(LOUDNESS_TARGET - m.integrated).toFixed(2)} dB`],
  ["REPLAYGAIN_TRACK_PEAK", (10 ** (m.truePeak / 20)).toFixed(6)],
];

export interface ProcessorRun {
  readonly tools: { readonly [T in ToolName]?: ToolRef };
  readonly threads?: number; // the cap on the tool's threads
}

// The graphics cards' encoders the tool has, by its own names, each with
// the codec it makes; whether one works on this computer only a trial says.
export interface HardwareEncoder {
  readonly encoder: string;
  readonly codec: Encode["codec"];
}

// How a deep picture was made 8-bit, its tool's encoder not keeping 10 bits.
// `hdr`: it was HDR and was tone-mapped to SDR; `retagged`: it was HDR and
// the tool couldn't convert its colours, so only its tags changed to SDR's,
// and it looks washed out; `sdr`: it was SDR and only lost its depth.
export type EightBit = "hdr" | "retagged" | "sdr";

// What `keyframes` answers.
export interface Keyframes {
  readonly times: ReadonlyArray<number>;
  readonly stopsAt?: number;
}

// What a make answers once its file is written: `untagged`, even
// loudness's tags couldn't go into the file, which stays as made;
// `eightBit`, an exact cut's picture came out 8-bit; `endedEarly`, the
// inputs, by path, whose end the tool met before they said it would come.
export interface MakeDone {
  readonly endedEarly?: ReadonlyArray<string>;
  readonly untagged?: true;
  readonly eightBit?: EightBit;
}

export interface ProcessorInstance {
  // Fails `final` on a file the tool can't read, with code `unreadable`.
  readonly inspect: (a: {
    readonly path: string;
    readonly run: ProcessorRun;
  }) => Effect.Effect<Inspected, ProcessorError, Scope.Scope>;
  // What `path`'s tags say of its item, and what it holds as `inspect` tells
  // it but for a varying frame rate: one look at the file's header, not its
  // media.  Fails `final` with code `unreadable` on a file the tool can't read.
  readonly look: (a: {
    readonly path: string;
    readonly run: ProcessorRun;
  }) => Effect.Effect<Looked, ProcessorError, Scope.Scope>;
  // A failure on an input the tool found corrupt has code `corrupt_input`,
  // and `params.path`, the file of `make`'s it is, when the tool's words say
  // which, so the fetch can make that file again.
  readonly make: (a: {
    readonly make: Make;
    readonly run: ProcessorRun;
    readonly report: Report;
  }) => Effect.Effect<MakeDone, ProcessorError, Scope.Scope>;
  // Fails `final` with code `unreadable` on an input the tool can't read.
  readonly still: (a: {
    readonly still: Still;
    readonly run: ProcessorRun;
  }) => Effect.Effect<void, ProcessorError, Scope.Scope>;
  // A frame of a video from a place in it on, one that isn't black where there
  // is one soon after, or the cover a file holds.  It reads little of the file.
  // Fails `final` with code `unreadable` on a file the tool can't read or that
  // has no such picture.
  readonly poster: (a: {
    readonly poster: Poster;
    readonly run: ProcessorRun;
  }) => Effect.Effect<void, ProcessorError, Scope.Scope>;
  // The words of `path`'s subtitle stream `stream`, of `codec`, as a subtitle
  // file holds them (SRT, WebVTT or ASS), on the file's own clock.  It may read
  // the whole file.  Fails `final`, code `unreadable`, on
  // a file the tool can't read, a stream of pictures, or more than `most`
  // characters.
  readonly words: (a: {
    readonly path: string;
    readonly stream: number;
    readonly codec: SubtitleCodec | undefined;
    readonly most: number;
    readonly run: ProcessorRun;
  }) => Effect.Effect<string, ProcessorError, Scope.Scope>;
  // A checksum of all the sound in `path` as the file holds it, the same
  // whatever its tags, its container and its picture; undefined for a file with
  // no sound.  It reads the file through.  `to`: also writes its first sound
  // there, as what hears speech takes it (speech.ts, `SoundFile`).  `most`: of
  // its first milliseconds alone.  Fails `final`, code `unreadable`, on a file
  // the tool can't read through, and `no_space` where `to` has no room.
  readonly sound: (a: {
    readonly path: string;
    readonly to?: string;
    readonly most?: number;
    readonly run: ProcessorRun;
  }) => Effect.Effect<string | undefined, ProcessorError, Scope.Scope>;
  // The loudness of `path`'s sound stream `stream` (absent, its first),
  // of its `keep` stretches only when given, in the input's own time;
  // none for a sound too quiet to measure, such as silence.  Fails `final`
  // with code `unreadable` on a file the tool can't read.
  readonly loudness: (a: {
    readonly path: string;
    readonly stream?: number;
    readonly keep?: ReadonlyArray<Kept>;
    readonly run: ProcessorRun;
  }) => Effect.Effect<Loudness | undefined, ProcessorError, Scope.Scope>;
  // Starts each of the tool's programs for a moment, for its version alone:
  // fails as a run of it would where the system refuses to run one.
  readonly starts: (a: {
    readonly run: ProcessorRun;
  }) => Effect.Effect<void, ProcessorError, Scope.Scope>;
  // The graphics cards' encoders the tool was built with.
  readonly encoders: (a: {
    readonly run: ProcessorRun;
  }) => Effect.Effect<ReadonlyArray<HardwareEncoder>, ProcessorError, Scope.Scope>;
  // Encodes a second of a made-up picture with `encoder` as a conversion
  // would, at each depth its codec may be asked for, writing nothing:
  // whether it works on this computer.  Fails `final` when it doesn't.
  readonly trial: (a: {
    readonly encoder: HardwareEncoder;
    readonly run: ProcessorRun;
  }) => Effect.Effect<void, ProcessorError, Scope.Scope>;
  // The times, in ms in order, of the keyframes of `path`'s picture stream
  // `index` within 20 s of each time in `near`.  `stopsAt`, in ms: where that
  // stream's data ends, when reading near those times met the end of a file
  // that broke off: one the tool says ended early, or whose stream ends over
  // 20 s before its `length`, in ms.  A break elsewhere goes unsaid.
  readonly keyframes: (a: {
    readonly path: string;
    readonly index: number;
    readonly near: ReadonlyArray<number>;
    readonly length?: number;
    readonly run: ProcessorRun;
  }) => Effect.Effect<Keyframes, ProcessorError, Scope.Scope>;
}

export interface Processor {
  readonly id: string;
  readonly tools: ReadonlyArray<ToolName>;
  readonly open: () => Effect.Effect<
    ProcessorInstance,
    SpawnError,
    Scope.Scope | Spawner | FileSystem.FileSystem
  >;
}

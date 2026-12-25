// Which streams go into which container: Media's container table, the
// one place Arroxy knows it.  The planner reads it to rank covers and
// name the main output's container; Media reads it to decide what a pass
// does.  Pure.  Facts as FFmpeg's muxers take them: MP4 accepts VP9, FLAC
// and Opus, but many players don't play them there (`copy_poorly`); `.m4a`
// is the ipod muxer, AAC and ALAC only; WebM takes only VP8, VP9, AV1,
// Vorbis and Opus; Matroska takes everything.  Of what is embedded: MP4
// holds text subtitles in its own format, WebM in WebVTT, Matroska any,
// styles and bitmaps included; a cover goes into every container but WebM
// and WAV; chapters into every one but WAV.

import type { Container, SubtitleCodec } from "@arroxy/engine/processor";
import type { AudioCodec, VideoCodec } from "@arroxy/engine/values";

export type Fit = "copy" | "copy_poorly" | "convert_sound" | "no";
const order: ReadonlyArray<Fit> = ["copy", "copy_poorly", "convert_sound", "no"];
const worst = (a: Fit, b: Fit): Fit => (order.indexOf(a) >= order.indexOf(b) ? a : b);

export const videoContainers = ["mp4", "mkv", "webm"] as const;
export const audioContainers = ["m4a", "mp3", "opus", "ogg", "flac", "wav"] as const;
export type VideoContainer = (typeof videoContainers)[number];
export type AudioContainer = (typeof audioContainers)[number];

const picture: Readonly<Record<VideoContainer, ReadonlyArray<VideoCodec>>> = {
  mp4: ["h264", "hevc", "av1"],
  webm: ["vp8", "vp9", "av1"],
  mkv: ["h264", "hevc", "av1", "vp8", "vp9", "other"],
};
const pictureRough: Readonly<Partial<Record<VideoContainer, ReadonlyArray<VideoCodec>>>> = {
  mp4: ["vp9"],
};
const sound: Readonly<Record<Container, ReadonlyArray<AudioCodec>>> = {
  mp4: ["aac", "mp3", "alac", "ac3", "eac3"],
  webm: ["opus", "vorbis"],
  mkv: ["aac", "opus", "mp3", "flac", "vorbis", "alac", "ac3", "eac3", "pcm", "other"],
  m4a: ["aac", "alac"],
  mp3: ["mp3"],
  opus: ["opus"],
  ogg: ["vorbis", "opus"],
  flac: ["flac"],
  wav: ["pcm"],
};
const soundRough: Readonly<Partial<Record<Container, ReadonlyArray<AudioCodec>>>> = {
  mp4: ["opus", "flac"],
};

// How the given streams go into `container`.  An unknown codec (the offer
// didn't say) is judged once the file is inspected; until then it counts
// as fitting.
export const fits = (
  container: Container,
  p?: VideoCodec | "unknown",
  s?: AudioCodec | "unknown",
): Fit => {
  let fit: Fit = "copy";
  if (p !== undefined && p !== "unknown") {
    const v = container as VideoContainer;
    fit =
      picture[v]?.includes(p) === true
        ? "copy"
        : pictureRough[v]?.includes(p) === true
          ? "copy_poorly"
          : "no";
  }
  if (s !== undefined && s !== "unknown")
    fit = worst(
      fit,
      sound[container].includes(s)
        ? "copy"
        : soundRough[container]?.includes(s) === true
          ? "copy_poorly"
          : "convert_sound",
    );
  return fit;
};

// What a sound conversion into `container` encodes to.
export const soundCodecFor = (container: Container): AudioCodec =>
  ({
    mp4: "aac",
    m4a: "aac",
    webm: "opus",
    mkv: "opus",
    mp3: "mp3",
    opus: "opus",
    ogg: "vorbis",
    flac: "flac",
    wav: "pcm",
  })[container] as AudioCodec;

// Whether a pass into `container` encodes a sound in codec `s` rather than
// copying it: the container doesn't take it, or takes the `required` one
// every sound is to be in, which it isn't.
export const encodesSound = (
  container: Container,
  s: AudioCodec | undefined,
  required?: AudioCodec,
): boolean =>
  fits(container, undefined, s) === "convert_sound" ||
  (required !== undefined && s !== required && fits(container, undefined, required) === "copy");

// Automatic: MP4 when both copy well, WebM when they copy there, Matroska otherwise.
export const autoVideo = (p?: VideoCodec | "unknown", s?: AudioCodec | "unknown"): VideoContainer =>
  fits("mp4", p, s) === "copy" ? "mp4" : fits("webm", p, s) === "copy" ? "webm" : "mkv";

// Automatic: the sound's own container.
export const autoAudio = (s?: AudioCodec | "unknown"): AudioContainer =>
  s === "opus"
    ? "opus"
    : s === "mp3"
      ? "mp3"
      : s === "flac"
        ? "flac"
        : s === "vorbis"
          ? "ogg"
          : s === "pcm"
            ? "wav"
            : "m4a";

// How an embedded subtitle track of a kind goes into a container: as it
// is, as plain text (an ASS track losing its styles), or not at all.
export type SubtitleKind = "text" | "styled" | "bitmap";
export const subtitleFit = (c: Container, k: SubtitleKind): "keep" | "plain" | "no" =>
  c === "mkv"
    ? "keep"
    : c === "mp4" || c === "webm"
      ? k === "text"
        ? "keep"
        : k === "styled"
          ? "plain"
          : "no"
      : "no";
// The text format a subtitle stream of `codec` is written in, in `c`;
// undefined when it goes in as it is.  MP4 holds only its own text format
// and WebM only WebVTT; Matroska holds any but MP4's own, written as SRT.
export const subtitleAs = (
  c: Container,
  codec: SubtitleCodec | undefined,
): "timed_text" | "vtt" | "srt" | undefined =>
  c === "mp4"
    ? codec === "timed_text"
      ? undefined
      : "timed_text"
    : c === "webm"
      ? codec === "vtt"
        ? undefined
        : "vtt"
      : codec === "timed_text"
        ? "srt"
        : undefined;
export const holdsCover = (c: Container): boolean => c !== "webm" && c !== "wav";
// Whether a file holds even loudness's tags for as many sound tracks as it
// has: MP4 holds them for the whole file only.
export const holdsLoudnessTags = (c: string, sounds: number): boolean =>
  sounds === 1 ? c !== "wav" : sounds > 1 && (c === "mkv" || c === "webm");
// Whether a file holds one sound track at most, which FFmpeg refuses to
// write a second into.
export const holdsOneSound = (c: Container): boolean => c === "mp3" || c === "flac" || c === "wav";
export const holdsChapters = (c: Container): boolean => c !== "wav";

// The extension a container's files take.
export const extensionOf = (c: Container): string => c;

// The container a main output of `made` takes under the user's choice,
// given its picture's and first sound's codecs; `replaced` when a set video
// container can't hold the picture without re-encoding it, which Arroxy
// never does, so Automatic's pick stands in.  An Automatic container is
// Matroska when the subtitles embedded need it (`embeds`), `forced` naming
// the kind; a set one stays, and embedding adapts to it.
// H.264 with Convert's container: MP4 when Automatic, which every app
// plays; a file type a layer set stays.
export const mp4First = <C extends { readonly video?: string }>(choice: C): C =>
  choice.video === undefined || choice.video === "auto" ? { ...choice, video: "mp4" } : choice;

export const containerFor = (
  made: "video" | "audio" | "picture",
  choice: { readonly video?: string; readonly audio?: string },
  p?: VideoCodec | "unknown",
  s?: AudioCodec | "unknown",
  embeds: ReadonlyArray<SubtitleKind> = [],
): {
  readonly container: Container;
  readonly replaced?: { readonly asked: string; readonly used: Container };
  readonly forced?: { readonly container: Container; readonly kind: SubtitleKind };
} => {
  if (made === "audio") {
    const set = choice.audio;
    return { container: set === undefined || set === "auto" ? autoAudio(s) : (set as Container) };
  }
  const sound = made === "video" ? s : undefined;
  const set = choice.video;
  if (set === undefined || set === "auto") {
    const auto = autoVideo(p, sound);
    const needs = embeds.find((k) => subtitleFit(auto, k) !== "keep");
    return needs === undefined
      ? { container: auto }
      : { container: "mkv", forced: { container: "mkv", kind: needs } };
  }
  if (fits(set as Container, p) === "no") {
    const used = autoVideo(p, sound);
    return { container: used, replaced: { asked: set, used } };
  }
  return { container: set as Container };
};

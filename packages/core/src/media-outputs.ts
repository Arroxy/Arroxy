// Media's outputs of their own: each file Media makes beside the main
// output, and the only place that knows how one is made (ARCHITECTURE.md,
// Tasks, "Media declares how each output is made").  The planner decides
// whether an output is made and what it reads, Tasks when it runs and
// which of its inputs it can have; an entry here holds the rest: the key
// its step runs under, what it reads, how it makes its file and how that
// file is named beside the result.
//
// An output is one step (`StepRef.output` is its key), so it holds,
// reports progress, fails and stops on its own.  Subtitles stay one
// output for every track a task wants, as one make writes them all.
//
// A maker that needs FFmpeg asks `MakeContext.toolFor` only when its input
// calls for it, so no step holds for a tool it doesn't run (a thumbnail
// that is a JPEG already is copied).  None takes a slot yet; a maker that
// will, leases it in the same way.

import * as path from "node:path";
import type { NodeFileSystem } from "@effect/platform-node";
import { Effect, type Layer, type Scope } from "effect";
import { jpegSize } from "@arroxy/engine-ffmpeg/ffmpeg";
import type { Kept, Processor, ProcessorRun } from "@arroxy/engine/processor";
import type { Host } from "./host.ts";
import type { Gated, Made, MediaNotice, PassError, SubtitleFile } from "./media.ts";
import { convertSubtitles, decodeText, servedOf, type SubtitleFormat } from "./media-subtitles.ts";
import { linesOf, type Transcribed, transcriptFile } from "./media-transcript.ts";
import { descriptionText, nfo, type NfoInput, showNfo, type ShowNfoInput } from "./media-text.ts";
import type { Hold } from "./model.ts";

// What a maker's work needs from its environment.
export type MakeEnv = Layer.Success<typeof NodeFileSystem.layer> | Layer.Success<Host["spawner"]>;

// The keys of Media's outputs of their own, in the order a task starts
// them: the description and NFOs first, the thumbnail, which may wait for
// FFmpeg, last.
export const outputKeys = [
  "subtitles",
  "transcript",
  "description",
  "metadata",
  "lyrics",
  "list_nfo",
  "thumbnail",
] as const;
export type OutputKey = (typeof outputKeys)[number];

// What Tasks resolves for an output from what it reads.
export interface OutputFacts {
  // The work folder the file is made in.
  readonly work: string;
  // The fetched files the output reads, in the planned order, each with its
  // track when it is a subtitle track.
  readonly fetched: ReadonlyArray<{
    readonly path: string;
    readonly part?: string;
    readonly language?: string;
    readonly automatic?: boolean;
    // A transcript's track: it is in the language spoken.
    readonly inSpokenLanguage?: boolean;
  }>;
  readonly subtitleFormat: SubtitleFormat;
  // The track a transcript's file is written of, beside the text Library
  // keeps of each; absent where no file is asked for.
  readonly fileOf?: string;
  // The stretches of the media the pass kept, when the output reads them.
  readonly kept?: ReadonlyArray<Kept>;
  // The offer's data.
  readonly offer: {
    readonly libraryType: string;
    readonly catalog: NfoInput["catalog"];
    readonly own?: NfoInput["own"];
    readonly description?: string;
    readonly duration?: number;
    readonly title?: string;
    readonly link?: string;
    // Where each of the item's chapters starts (ms).
    readonly chapters?: ReadonlyArray<number>;
    readonly site: string;
    readonly id: string;
    // A list's own header, when the task is a list's.
    readonly list?: ShowNfoInput;
  };
}

// What `OutputMaker.run` makes a file from: the facts, shaped for it.
export type OutputInput =
  | {
      readonly output: "subtitles";
      // Each with the offer's part it is, which its made file names.
      readonly tracks: ReadonlyArray<SubtitleFile & { readonly part: string }>;
      readonly format: SubtitleFormat;
      readonly kept?: ReadonlyArray<Kept>;
      readonly work: string;
    }
  | {
      readonly output: "transcript";
      readonly tracks: ReadonlyArray<{
        readonly path: string;
        readonly language?: string;
        readonly automatic: boolean;
        readonly inSpokenLanguage: boolean;
        readonly part: string;
      }>;
      readonly kept?: ReadonlyArray<Kept>;
      readonly fileOf?: string;
      readonly head: { readonly title: string; readonly link: string };
      readonly chapters?: ReadonlyArray<number>;
      readonly site: string;
      readonly work: string;
    }
  | { readonly output: "thumbnail"; readonly path: string; readonly work: string }
  | { readonly output: "description"; readonly text: string; readonly work: string }
  | { readonly output: "metadata"; readonly nfo: NfoInput; readonly work: string }
  // A song's words, the file its look-up left, as it is.
  | { readonly output: "lyrics"; readonly path: string; readonly work: string }
  // A list's own NFO, a show's `tvshow.nfo`.
  | { readonly output: "list_nfo"; readonly nfo: ShowNfoInput; readonly work: string };

// How a make is started, which Media gives a maker.  `start` runs `work` as
// the step's fiber, ending it as Media's steps end.
export interface MakeContext {
  readonly start: (
    folder: string,
    work: Effect.Effect<Made, PassError, Scope.Scope | MakeEnv>,
    passed?: Gated,
  ) => Effect.Effect<{ readonly _tag: "started" }>;
  // FFmpeg readied, or the hold that keeps the make from starting.
  readonly toolFor: Effect.Effect<
    | { readonly _tag: "ready"; readonly run: ProcessorRun; readonly passed: Gated }
    | { readonly _tag: "hold"; readonly hold: Hold }
    | { readonly _tag: "ended" }
  >;
  readonly processor: Processor;
  // A call of Host's file service: its failure ends the make as its
  // folder's.
  readonly disk: <A>(call: Effect.Effect<A, unknown>) => Effect.Effect<A, PassError>;
  readonly files: Host["files"];
  readonly rename: (from: string, to: string) => Effect.Effect<void, PassError>;
  // A picture file's bytes, none when it can't be read; fails only `Offline`.
  readonly pictureOf: (file: string) => Effect.Effect<Uint8Array | undefined, unknown>;
  // Writes `text` into the work folder under `name`, whole or not at all.
  readonly writeWhole: (
    work: string,
    name: string,
    text: string,
  ) => Effect.Effect<string, PassError>;
  readonly removeAtEnd: (temps: Array<string>) => Effect.Effect<void, never, Scope.Scope>;
  readonly offlineHold: (folder: string) => Effect.Effect<Hold>;
}

// How a file lands beside its result: the delivery's naming hints for it.
export interface Naming {
  readonly tag?: string; // a subtitle track's language tag
  readonly dir?: string;
  readonly suffix?: string;
  readonly ext?: string;
  readonly name?: string; // a list's own file, by its own name
}

// What naming reads of the plan.
export interface NamingPlan {
  readonly subtitlesInFolder: boolean;
  readonly listFiles?: { readonly nfo?: string; readonly image?: { readonly name: string } };
}

export interface OutputMaker {
  // Whether it waits for the media to be made: every output does but the
  // thumbnail, which only reads a fetched picture.
  readonly afterMedia: boolean;
  // Whether it waits for the media to be delivered, so the result it adds to
  // is known: the transcript, whose text Library keeps with the result.
  readonly afterDelivery?: true;
  // What it reads besides the offer's data, which every output is given:
  // a step's fetched files (the tracks a planned part names, or the one
  // picture) and what the pass kept.
  readonly reads: {
    readonly fetched?: "subtitles" | "thumbnail" | "lyrics";
    readonly kept?: true;
  };
  // The make's input from the facts, none when what it reads isn't there
  // (a picture not fetched yet, a list with no header).
  readonly input: (facts: OutputFacts) => OutputInput | undefined;
  readonly run: (
    input: OutputInput,
    ctx: MakeContext,
  ) => Effect.Effect<
    | { readonly _tag: "started" }
    | { readonly _tag: "hold"; readonly hold: Hold }
    | { readonly _tag: "ended" }
  >;
  // How the file is named beside its result, by the planned output it is.
  readonly lands: (
    o: {
      readonly output: string;
      readonly part?: string;
      readonly language?: string;
      // The one LRC file beside its media: most players look for lyrics only
      // under the song's own name, so it carries no language.
      readonly lyrics?: boolean;
    },
    plan: NamingPlan,
  ) => Naming | undefined;
}

// Whether a file is a JPEG that can be used as it is: one broken off before
// its size only starts like one, and FFmpeg fails the file it is embedded in,
// often without naming it.
export const isJpeg = (b: Uint8Array | undefined): boolean =>
  b !== undefined && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && jpegSize(b).width > 0;

const madeOf = (p: string): Made => ({ files: [{ path: p }], notices: [] });

/** The most bytes of a caption track a maker reads; a larger one is refused unread, so a hostile file can't exhaust the daemon. */
export const MAX_CAPTION_BYTES = 50 * 1024 * 1024;

// A caption track's text, measured before it is read: `too_large` past
// `MAX_CAPTION_BYTES`, undefined when nothing is there.
const captionText = (ctx: MakeContext, p: string) =>
  Effect.gen(function* () {
    const size = (yield* ctx.disk(ctx.files.stat(p)))?.size;
    if (size === undefined) return undefined;
    if (size > MAX_CAPTION_BYTES) return "too_large" as const;
    const bytes = yield* ctx.disk(ctx.files.read(p));
    return bytes === undefined ? undefined : decodeText(bytes);
  });

// The transcript file's line saying where its text came from.  English: the
// core keeps no catalog of its own for the words of a file it writes.
const sourceLine = (t: {
  readonly source: "uploaded" | "automatic";
  readonly language?: string | undefined;
  readonly inSpokenLanguage: boolean;
}) =>
  `From the ${t.source === "automatic" ? "site's automatic" : "uploader's"} captions` +
  `${t.language === undefined ? "" : `, ${t.language}`}` +
  `${t.inSpokenLanguage ? "" : " (not confirmed as the spoken language)"}`;

type Of<K extends OutputKey> = Extract<OutputInput, { readonly output: K }>;

// Writes a text file whole.
const textMaker =
  <I extends { readonly work: string }>(file: string, textOf: (input: I) => string) =>
  (input: I, ctx: MakeContext) =>
    ctx.start(input.work, Effect.map(ctx.writeWhole(input.work, file, textOf(input)), madeOf));

export const outputMakers: { readonly [K in OutputKey]: OutputMaker } = {
  subtitles: {
    afterMedia: true,
    reads: { fetched: "subtitles", kept: true },
    input: (f) => ({
      output: "subtitles",
      tracks: f.fetched.map((x) => ({
        path: x.path,
        part: x.part ?? "",
        language: x.language ?? "und",
        automatic: x.automatic ?? false,
      })),
      format: f.subtitleFormat,
      ...(f.kept === undefined ? {} : { kept: f.kept }),
      work: f.work,
    }),
    run: (i, ctx) => {
      const input = i as Of<"subtitles">;
      const { format, kept, work: folder } = input;
      const work = Effect.gen(function* () {
        const out: Array<Made["files"][number]> = [];
        const notices: Array<MediaNotice> = [];
        for (const [n, track] of input.tracks.entries()) {
          const bytes = yield* ctx.disk(ctx.files.read(track.path));
          if (bytes === undefined)
            return yield* Effect.fail({ _tag: "unmade" as const, output: "subtitles" });
          const text = decodeText(bytes);
          const served = servedOf(track.path, text);
          const base = `subtitle.${n}.${track.language}`;
          const converted =
            served === "bitmap"
              ? undefined
              : convertSubtitles(served, text, format, { automatic: track.automatic, kept });
          let to: string;
          if (served === "bitmap") {
            // A bitmap track, as served.
            to = path.join(folder, `${base}${path.extname(track.path)}`);
            yield* ctx.disk(ctx.files.copy(track.path, to));
          } else if (converted === undefined || !converted.words) {
            // A track with no words, or none it can read, makes no file.
            notices.push({
              code: "subtitle_left_out",
              params: {
                language: track.language,
                why: converted === undefined ? "unreadable" : "no_words",
              },
            });
            continue;
          } else {
            if (converted.stylesDropped)
              notices.push({
                code: "styles_dropped",
                params: { container: format, language: track.language },
              });
            to = yield* ctx.writeWhole(folder, `${base}.${format}`, converted.text);
          }
          out.push({
            path: to,
            part: track.part,
            language: track.language,
            automatic: track.automatic,
          });
        }
        return { files: out, notices } satisfies Made;
      });
      return ctx.start(folder, work);
    },
    lands: (o, plan) => {
      const code = (o.part ?? "").replace(/^subtitle:/, "") || (o.language ?? "und");
      return {
        ...(o.lyrics ? {} : { tag: code }),
        ...(plan.subtitlesInFolder ? { dir: "subtitles" } : {}),
      };
    },
  },
  transcript: {
    afterMedia: true,
    afterDelivery: true,
    reads: { fetched: "subtitles", kept: true },
    input: (f) =>
      f.fetched.length === 0
        ? undefined
        : {
            output: "transcript",
            tracks: f.fetched.map((x) => ({
              path: x.path,
              ...(x.language === undefined ? {} : { language: x.language }),
              automatic: x.automatic ?? false,
              inSpokenLanguage: x.inSpokenLanguage ?? false,
              part: x.part ?? "",
            })),
            ...(f.kept === undefined ? {} : { kept: f.kept }),
            ...(f.fileOf === undefined ? {} : { fileOf: f.fileOf }),
            head: { title: f.offer.title ?? f.offer.id, link: f.offer.link ?? "" },
            ...(f.offer.chapters === undefined ? {} : { chapters: f.offer.chapters }),
            site: f.offer.site,
            work: f.work,
          },
    // A track that can't be read or has no words leaves the others' text.
    run: (i, ctx) => {
      const input = i as Of<"transcript">;
      const work = Effect.gen(function* () {
        const transcripts: Array<Transcribed> = [];
        const notices: Array<MediaNotice> = [];
        const files: Array<Made["files"][number]> = [];
        for (const track of input.tracks) {
          const text = yield* captionText(ctx, track.path);
          if (text === undefined)
            return yield* Effect.fail({ _tag: "unmade" as const, output: "transcript" });
          const lines =
            text === "too_large"
              ? text
              : linesOf(servedOf(track.path, text), text, {
                  automatic: track.automatic,
                  kept: input.kept,
                });
          if (lines === "too_large") {
            notices.push({
              code: "subtitle_too_large",
              params: track.language === undefined ? {} : { language: track.language },
            });
            continue;
          }
          if (lines === undefined || lines.length === 0) continue;
          const transcript: Transcribed = {
            source: track.automatic ? "automatic" : "uploaded",
            ...(track.language === undefined ? {} : { language: track.language }),
            inSpokenLanguage: track.inSpokenLanguage,
            madeBy: {
              site: input.site,
              track: track.part,
              format: path.extname(track.path).slice(1),
            },
            lines,
          };
          transcripts.push(transcript);
          if (track.part !== input.fileOf) continue;
          const file = yield* ctx.writeWhole(
            input.work,
            "transcript.txt",
            transcriptFile(
              { ...input.head, source: sourceLine(transcript) },
              lines,
              input.kept === undefined ? input.chapters : undefined,
            ),
          );
          files.push({ path: file });
        }
        return { files, notices, transcripts } satisfies Made;
      });
      return ctx.start(input.work, work);
    },
    lands: () => ({ suffix: ".transcript", ext: "txt" }),
  },
  description: {
    afterMedia: true,
    reads: {},
    input: (f) => ({ output: "description", text: f.offer.description ?? "", work: f.work }),
    run: (i, ctx) =>
      textMaker<Of<"description">>("description.txt", (x) => descriptionText(x.text))(
        i as Of<"description">,
        ctx,
      ),
    lands: () => ({ suffix: ".description", ext: "txt" }),
  },
  metadata: {
    afterMedia: true,
    reads: {},
    input: (f) => ({
      output: "metadata",
      nfo: {
        libraryType: f.offer.libraryType,
        catalog: f.offer.catalog,
        ...(f.offer.own === undefined ? {} : { own: f.offer.own }),
        ...(f.offer.description === undefined ? {} : { description: f.offer.description }),
        site: f.offer.site,
        id: f.offer.id,
        ...(f.offer.duration === undefined ? {} : { duration: f.offer.duration }),
      },
      work: f.work,
    }),
    run: (i, ctx) =>
      textMaker<Of<"metadata">>("item.nfo", (x) => nfo(x.nfo))(i as Of<"metadata">, ctx),
    lands: () => ({ ext: "nfo" }),
  },
  lyrics: {
    afterMedia: true,
    reads: { fetched: "lyrics" },
    input: (f) =>
      f.fetched[0] === undefined
        ? undefined
        : { output: "lyrics", path: f.fetched[0].path, work: f.work },
    run: (i, ctx) => {
      const { path: from, work } = i as Of<"lyrics">;
      const to = path.join(work, `words${path.extname(from)}`);
      return ctx.start(work, Effect.as(ctx.disk(ctx.files.copy(from, to)), madeOf(to)));
    },
    // Under the song's own name, where players look for it.
    lands: () => ({}),
  },
  list_nfo: {
    afterMedia: true,
    reads: {},
    input: (f) =>
      f.offer.list === undefined
        ? undefined
        : { output: "list_nfo", nfo: f.offer.list, work: f.work },
    run: (i, ctx) =>
      textMaker<Of<"list_nfo">>("tvshow.nfo", (x) => showNfo(x.nfo))(i as Of<"list_nfo">, ctx),
    lands: (_o, plan) =>
      plan.listFiles?.nfo === undefined ? undefined : { name: plan.listFiles.nfo },
  },
  thumbnail: {
    afterMedia: false,
    reads: { fetched: "thumbnail" },
    input: (f) =>
      f.fetched[0] === undefined
        ? undefined
        : { output: "thumbnail", path: f.fetched[0].path, work: f.work },
    run: (i, ctx) =>
      Effect.gen(function* () {
        const { path: from, work: folder } = i as Of<"thumbnail">;
        const to = path.join(folder, "thumbnail.jpg");
        const picture = yield* Effect.result(ctx.pictureOf(from));
        if (picture._tag === "Failure")
          return { _tag: "hold", hold: yield* ctx.offlineHold(folder) } as const;
        if (isJpeg(picture.success))
          return yield* ctx.start(
            folder,
            Effect.gen(function* () {
              yield* ctx.disk(ctx.files.copy(from, `${to}.part`));
              yield* ctx.rename(`${to}.part`, to);
              return madeOf(to);
            }),
          );
        const t = yield* ctx.toolFor;
        if (t._tag !== "ready") return t;
        const work = Effect.gen(function* () {
          const temp = path.join(folder, "thumbnail.pass.jpg");
          yield* ctx.removeAtEnd([temp]);
          const inst = yield* ctx.processor.open();
          yield* inst.still({
            still: { input: from, output: temp },
            run: t.run,
          });
          yield* ctx.rename(temp, to);
          return madeOf(to);
        });
        return yield* ctx.start(folder, work, t.passed);
      }),
    // The thumbnail extra, or a list's own picture under the name its
    // library type gives it.
    lands: (o, plan) =>
      o.output === "list_files"
        ? plan.listFiles?.image === undefined
          ? undefined
          : { name: plan.listFiles.image.name }
        : { suffix: "-thumb", ext: "jpg" },
  },
};

// The maker that makes a planned output: a subtitles-only task's media is
// its subtitle tracks, a list's picture its thumbnail made a JPEG.
export const outputKeyOf = (o: { readonly output: string; readonly part?: string }): OutputKey =>
  o.output === "media"
    ? "subtitles"
    : o.output === "list_files"
      ? o.part === "nfo"
        ? "list_nfo"
        : "thumbnail"
      : (o.output as OutputKey);

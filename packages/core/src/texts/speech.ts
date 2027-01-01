// A transcript from a file's sound (work.ts, `Maker`): which language is
// spoken, the model that knows it, the sound taken out of the file, what is
// heard in it, and keeping that.
//
// The person's file is open only while its sound is taken out of it: what is
// heard is a copy in Arroxy's own folder, 115 MB for an hour, gone once its
// text is kept, and taken out only where its drive has the room.  A text is kept
// only of the recording it was heard in: a file that changed meanwhile is heard
// anew.

import * as path from "node:path";
import { Effect, type Scope } from "effect";
import type { Line } from "@arroxy/engine/lines";
import type { ModelNeeds } from "@arroxy/engine/modelFiles";
import { type Hearer, SAMPLES_A_SECOND } from "@arroxy/engine/speech";
import type { TextProgramError } from "@arroxy/engine/textProgram";
import { Spawner, type ToolName, type ToolRef } from "@arroxy/engine/values";
import { tinyasr } from "@arroxy/engine-tinyasr/tinyasr";
import { dataFolderFiles, isFull, isOffline } from "../files.ts";
import type { Library } from "../library.ts";
import { type Media, NO_SOUND } from "../media.ts";
import { type ModelReadied, type Models, SPARE } from "../models.ts";
import type { FileOwner, Offered } from "../owned.ts";
import type { PartDeps } from "../parts.ts";
import { SpawnScope } from "../spawner.ts";
import type { HeardLine, TranscriptMissing } from "../transcripts.ts";
import { now } from "../time.ts";
import {
  type End,
  ended,
  hasText,
  type Maker,
  type Needing,
  type Obj,
  READING,
  type Say,
  slowly,
  type TextFacts,
  type Why,
  type Work,
} from "./work.ts";

/**
 * Whether the sound is heard where asking the site brought no captions: only
 * where it has none, or none in the language spoken.  After any other answer,
 * such as a bot check, a limit or a sign-in, it may well have them, and hours of
 * listening are the person's to ask for.
 */
export const heardInstead = (told: {
  readonly reason: TranscriptMissing;
  readonly failure?: Obj;
}): boolean =>
  told.reason === "no_captions" ||
  told.reason === "no_spoken_captions" ||
  (told.reason === "failed" && told.failure?.["code"] === "no_speech");

/** Where a person's file is, with what tells it from another in its place. */
export type Place =
  | { readonly _tag: "there"; readonly path: string; readonly stamp: string }
  /** Not where it was, or its drive isn't connected. */
  | { readonly _tag: "away" }
  /** It lies in several files, as one split into chapters does. */
  | { readonly _tag: "in_parts" }
  | { readonly _tag: "gone" };
type Failed = NonNullable<Why["failure"]>;
/** The engine over a model that is there; its calls spawn by themselves. */
export interface Ears {
  readonly hear: (o: Parameters<Hearer["hear"]>[0]) => Effect.Effect<void, TextProgramError>;
  readonly guess: (
    o: Parameters<Hearer["guess"]>[0],
  ) => ReturnType<Hearer["guess"]> extends Effect.Effect<infer A, unknown, unknown>
    ? Effect.Effect<A, TextProgramError>
    : never;
}

export interface SpeechDeps {
  readonly facts: Library["textFacts"];
  readonly keep: Library["keepHeard"];
  readonly place: (of: FileOwner) => Effect.Effect<Place, unknown>;
  readonly soundOf: Media["soundOf"];
  readonly models: Pick<Models, "knows" | "ready" | "here" | "languageOf">;
  /** The engine, set up first where it isn't here, and in place until the scope ends. */
  readonly ears: (model: {
    readonly needs: ModelNeeds;
    readonly folder: string;
  }) => Effect.Effect<Ears | { readonly failure: Failed }, never, Scope.Scope>;
  /** A folder of its own for the sound taken out. */
  readonly folder: string;
  /** The bytes free there; none where nothing says. */
  readonly room: Effect.Effect<number | undefined>;
}

// What was heard so far, for one interrupted to go on.
interface Heard {
  readonly stamp: string;
  readonly language: string;
  readonly sum: string;
  readonly sound: string;
  readonly lines: Array<Line>;
  until: number;
}

// A guess is made from the first speech in this much of the sound.
const GUESSED_FROM = 10 * 60_000;
// The sound taken out, in samples of 16 bits.
const BYTES_A_MS = (SAMPLES_A_SECOND * 2) / 1000;
// How often a file that keeps changing is heard anew.
const STARTS = 3;
// Tags that name no language somebody speaks.
const NO_LANGUAGE = /^(und|zxx|mul|mis)\b/i;

// How getting a model fails for one of its files, where another language's may
// be got, so only who needs the same ends with it; any other way, such as with no
// connection, fails for them all.
export const ofOneFile: ReadonlySet<string> = new Set(["tool_retry", "tool_check_failed"]);

const brokeAt = (tool: ToolName) =>
  ended("failed", { failure: { code: "pass_failed", params: { tool, output: "transcript" } } });

/** Lines as the engine gives them, as a transcript keeps them. */
export const heardLines = (lines: ReadonlyArray<Line>): ReadonlyArray<HeardLine> =>
  lines.map((l) => {
    let from = 0;
    const words = l.words.map((w, i) => {
      if (i > 0 && !w.joins) from += 1;
      const at = from;
      from += w.text.length;
      return { at: w.start, end: w.end, from: at, to: from };
    });
    return { at: l.start, end: l.end, text: l.text, words };
  });

export const speechMaker = (d: SpeechDeps): Maker => {
  const files = dataFolderFiles;
  const remove = (file: string) => Effect.ignore(files.remove(file));
  const drop = (w: Work) =>
    Effect.suspend(() => {
      const heard = w.kept as Heard | undefined;
      delete w.kept;
      return heard === undefined ? Effect.void : remove(heard.sound);
    });
  const spokenIn = (w: Pick<Work, "language" | "fromSound">, spoken: string | undefined) => {
    const site = spoken === undefined || NO_LANGUAGE.test(spoken) ? undefined : spoken;
    return w.fromSound ? (w.language ?? site) : (site ?? w.language);
  };

  // As the model tells languages apart: `en-US` is its `en`, `ar-EG` not its `ar`.
  const as = (l = "") => d.models.languageOf("speech", { language: l }) ?? l;
  // Those a model has to be got for too; `like`: only those of that language, or
  // `guess`.
  const lacking =
    (like?: string): Needing =>
    (of) =>
      Effect.map(d.facts(of.map((w) => w.of)), (facts) =>
        of.filter((w) => {
          const language = spokenIn(w, facts.get(w.of.id)?.spoken);
          if (like !== undefined && like !== (language === undefined ? "guess" : as(language)))
            return false;
          return !d.models.here("speech", language === undefined ? "guess" : { language });
        }),
      );

  // The bytes its sound needs free: all of it, or only what its language is guessed from.
  const needed = (w: Work, facts: TextFacts | undefined) => {
    const most = spokenIn(w, facts?.spoken) === undefined ? GUESSED_FROM : Infinity;
    return SPARE + Math.min(facts?.length ?? 0, most) * BYTES_A_MS;
  };
  // No room for it, nor for `others`; one whose sound is out already needs no more.
  const noRoom = (need: number, others: Needing): End => ({
    ...ended("failed", { failure: { code: "folder_full", params: { path: d.folder, need } } }),
    others: (of) => others(of.filter((w) => w.kept === undefined)),
  });
  // The sound of a file written at `to`, or how the work ends without it.
  const takeOut = (w: Work, facts: TextFacts, file: string, to: string, say: Say, most?: number) =>
    Effect.gen(function* () {
      const need = needed(w, facts);
      const free = yield* d.room;
      if (free !== undefined && free < need)
        return noRoom(need, (of) =>
          Effect.map(d.facts(of.map((o) => o.of)), (all) =>
            of.filter((o) => free < needed(o, all.get(o.of.id))),
          ),
        );
      return yield* say
        .holding(d.soundOf(file, { to, ...(most === undefined ? {} : { most }) }))
        .pipe(
          Effect.map((sum): { readonly sum: string } | End =>
            sum === undefined ? brokeAt("ffmpeg") : sum === NO_SOUND ? ended("no_sound") : { sum },
          ),
          Effect.catch((e) =>
            Effect.succeed<End>(
              isOffline(e)
                ? ended("away")
                : (e as { readonly code?: string }).code === "no_space" || isFull(e)
                  ? noRoom(need, Effect.succeed)
                  : brokeAt("ffmpeg"),
            ),
          ),
        );
    });

  const once = (w: Work, say: Say): Effect.Effect<End | "again", unknown> =>
    Effect.gen(function* () {
      let facts = (yield* d.facts([w.of])).get(w.of.id);
      // A person's own subtitles come before their sound.
      for (let n = 0; !w.fromSound && facts?.reading === true && n < READING.times; n++) {
        yield* Effect.sleep(READING.every);
        facts = (yield* d.facts([w.of])).get(w.of.id);
      }
      if (facts === undefined) return { _tag: "gone" };
      if (!w.fromSound && hasText(facts)) return { _tag: "made" };
      const place = yield* d.place(w.of);
      if (place._tag === "gone") return { _tag: "gone" };
      if (place._tag === "away") return ended("away");
      if (place._tag === "in_parts")
        return ended("failed", { failure: { code: "result_split", params: {} } });
      const language = spokenIn(w, facts.spoken);
      if (language !== undefined && (yield* d.models.knows("speech", { language })) === "none")
        return ended("no_model", { language });
      const before = w.kept as Heard | undefined;
      if (before !== undefined && (before.stamp !== place.stamp || before.language !== language))
        yield* drop(w);
      return yield* Effect.scoped(
        Effect.gen(function* (): Effect.gen.Return<End | "again", unknown, Scope.Scope> {
          const getting = say.now({ state: "getting_model", ...(language && { language }) });
          const model: ModelReadied = yield* slowly(
            d.models.ready("speech", language === undefined ? "guess" : { language }),
            getting,
          );
          if (model._tag === "none") return ended("no_model", language ? { language } : {});
          if (model._tag === "stopped") return { ...ended("stopped"), others: lacking() };
          if (model._tag === "failed")
            return {
              ...ended("model_failed", { failure: model.failure }),
              others: lacking(
                !ofOneFile.has(model.failure.code)
                  ? undefined
                  : language === undefined
                    ? "guess"
                    : as(language),
              ),
            };
          const ears = yield* slowly(d.ears(model), getting);
          if ("failure" in ears)
            return { ...ended("model_failed", { failure: ears.failure }), others: Effect.succeed };
          const sound = path.join(d.folder, `${w.id}.s16`);

          if (language === undefined) {
            yield* Effect.addFinalizer(() => remove(sound));
            const took = yield* takeOut(w, facts, place.path, sound, say, GUESSED_FROM);
            if ("_tag" in took) return took;
            const among = Object.keys(model.needs["hear"] ?? {});
            const guess = yield* Effect.result(ears.guess({ sound, among }));
            if (guess._tag === "Failure") return brokeAt("tinyasr");
            if (guess.success !== undefined)
              return { _tag: "language", guess: guess.success.language };
            // Nobody speaks in what was listened to, which may be only its start.
            return facts.length !== undefined && facts.length <= GUESSED_FROM
              ? ended("no_speech")
              : { _tag: "language" };
          }

          yield* say.now({ state: "writing", done: 0, language });
          if (w.kept === undefined) {
            const took = yield* takeOut(w, facts, place.path, sound, say).pipe(
              Effect.onInterrupt(() => remove(sound)),
            );
            if ("_tag" in took) {
              yield* remove(sound);
              return took;
            }
            w.kept = {
              stamp: place.stamp,
              language,
              sum: took.sum,
              sound,
              lines: [],
              until: 0,
            } satisfies Heard;
          }
          const heard = w.kept as Heard;
          // A program that ended, or went silent, is started again where it was: one end
          // may be the system's doing, and only a second one at the same place is the
          // recording's.
          for (let broke: number | undefined; ;) {
            const done = yield* Effect.result(
              ears.hear({
                sound: heard.sound,
                language,
                from: heard.until,
                report: (h) =>
                  Effect.suspend(() => {
                    heard.lines.push(...h.lines);
                    heard.until = h.until;
                    const share = h.length === 0 ? 1 : Math.min(h.until / h.length, 1);
                    return say.now({ state: "writing", done: share, language });
                  }),
              }),
            );
            if (done._tag === "Success") break;
            yield* Effect.logWarning(`speech wasn't heard: ${JSON.stringify(done.failure)}`);
            const why = "why" in done.failure ? done.failure.why : undefined;
            if ((why !== "crashed" && why !== "silent") || broke === heard.until)
              return brokeAt("tinyasr");
            broke = heard.until;
          }
          if (heard.lines.length === 0) return ended("no_speech");
          const after = yield* d.place(w.of);
          if (after._tag === "gone") return { _tag: "gone" };
          if (after._tag === "there" && after.stamp !== heard.stamp) return "again";
          const kept = yield* d.keep(w.of, {
            language,
            name: model.model,
            byYou: w.fromSound,
            lines: heardLines(heard.lines),
            sound: w.of._tag === "found_file" ? heard.sum : undefined,
          });
          return kept ? { _tag: "made" } : { _tag: "gone" };
        }),
      );
    });

  return {
    judge: (of, facts, what) =>
      Effect.gen(function* () {
        if (what._tag !== "speech") return "has";
        if (!what.fromSound && hasText(facts)) return "has";
        const mine = facts.texts.find((t) => t.source === "speech");
        if (
          mine !== undefined &&
          (what.language === undefined || as(mine.language) === as(what.language))
        )
          return "has";
        // Told at once where only the sound is left to make it from.
        const heard = what.fromSound || of._tag === "found_file";
        const language = spokenIn(
          { fromSound: what.fromSound, language: what.language },
          facts.spoken,
        );
        if (heard && facts.split) return { code: "no_text_from", params: { why: "in_parts" } };
        if (!heard || language === undefined) return "begin";
        return (yield* d.models.knows("speech", { language })) === "none"
          ? { code: "no_text_from", params: { why: "no_model" } }
          : "begin";
      }),
    named: () => Effect.succeed("computer"),
    told: () => Effect.succeed(undefined),
    make: (w, say) =>
      Effect.gen(function* () {
        for (let n = 0; n < STARTS; n++) {
          const end = yield* once(w, say);
          if (end !== "again") return end;
          yield* drop(w);
        }
        return brokeAt("ffmpeg");
      }),
    drop,
    offers: ({ of, record }, work) => {
      const kind = record["kind"];
      if (kind !== "video" && kind !== "audio") return [];
      const mine = work.find((w) => w["does"] === "speech");
      const slot = (need: "language" | "textsOk") => ({ at: ["makeText", need], need });
      const slots = [slot("language"), slot("textsOk")];
      if (mine !== undefined && mine["state"] !== "unwritten") {
        const guess = mine["guess"];
        const answer: Offered = {
          code: "say_language",
          patch: { makeText: guess === undefined ? {} : { language: guess } },
          slots: [slot("language")],
        };
        return [
          ...(mine["state"] === "language_needed" ? [answer] : []),
          { code: "stop_making_text", patch: { makeText: "stop" } },
        ];
      }
      const texts = (record["transcripts"] ?? []) as ReadonlyArray<Obj>;
      const none = texts.every((t) => t["source"] === "translated");
      const there = record["state"] === "present";
      const own = of._tag === "found_file";
      const heard = texts.some((t) => t["source"] === "speech");
      // The language it was to be heard in anew, where that ended without a text.
      const failedIn = heard && mine?.["why"] !== "stopped" ? mine?.["language"] : undefined;
      return [
        ...(none && (there || !own)
          ? [{ code: "make_text", patch: { makeText: {} }, slots } satisfies Offered]
          : []),
        // Of a person's own file with no subtitles it is the same as the above.
        ...(there && !(own && none) && !heard
          ? [
              {
                code: "text_from_sound",
                patch: { makeText: { fromSound: true } },
                slots,
              } satisfies Offered,
            ]
          : []),
        // The same again, in place of the text that stayed.
        ...(there && failedIn !== undefined
          ? [
              {
                code: "text_from_sound",
                patch: { makeText: { fromSound: true, language: failedIn } },
                slots,
              } satisfies Offered,
            ]
          : []),
        // Heard in a language nobody speaks in it, it is made again in the one a person
        // says; until that is there, this one stays.
        ...(there && heard && !work.some((w) => w["state"] === "language_needed")
          ? [
              {
                code: "say_language",
                patch: { makeText: { fromSound: true } },
                slots,
              } satisfies Offered,
            ]
          : []),
      ];
    },
  };
};

// How long a tool whose download fails, or gets no answer, is waited for.
const TOOL_WAIT = { every: "2 seconds", failing: 30 } as const;

/** A tool of the core's, set up first where it isn't here, or why it can't be. */
export const textTool =
  (host: PartDeps["host"]) =>
  (
    name: ToolName,
  ): Effect.Effect<{ readonly ref: ToolRef } | { readonly failure: NonNullable<Why["failure"]> }> =>
    Effect.gen(function* () {
      for (let failing = 0; ;) {
        const r = yield* host.ensureTool(name, yield* now, undefined, { outsideSteps: true });
        if (r._tag === "ready") return { ref: r.ref };
        if (r._tag === "failed") return { failure: r.failure as Failed };
        if (r.hold.code !== "tool_setup" && ++failing > TOOL_WAIT.failing)
          return { failure: { code: r.hold.code, params: r.hold.params ?? {} } };
        yield* Effect.sleep(TOOL_WAIT.every);
      }
    });

/** What speech is made with in a running core. */
export const speechDeps = (
  core: PartDeps & { readonly models: Models },
  folder: string,
): SpeechDeps => {
  const { host, library, media, folders } = core;
  const tool = textTool(host);
  return {
    facts: library.textFacts,
    keep: library.keepHeard,
    place: (of) =>
      Effect.gen(function* () {
        let file: string;
        if (of._tag === "found_file") {
          const look = yield* folders?.look(of.id) ?? Effect.succeed(undefined);
          if (look === undefined) return { _tag: "gone" } as const;
          if (look.state !== "present") return { _tag: "away" } as const;
          file = look.path;
        } else {
          const at = yield* library.textFile(of.id);
          if (at === undefined) return { _tag: "in_parts" } as const;
          if (at.away) return { _tag: "away" } as const;
          file = at.path;
        }
        const st = yield* host.files.stat(file);
        return st === undefined
          ? ({ _tag: "away" } as const)
          : ({ _tag: "there", path: file, stamp: `${file}\0${st.size}\0${st.mtime}` } as const);
      }).pipe(Effect.catchIf(isOffline, () => Effect.succeed({ _tag: "away" } as const))),
    soundOf: media.soundOf,
    models: core.models,
    ears: (model) =>
      Effect.gen(function* () {
        const [ffmpeg, runtime, program] = yield* Effect.all([
          tool("ffmpeg"),
          tool("js-runtime"),
          tool("tinyasr"),
        ]);
        for (const t of [ffmpeg, runtime, program]) if ("failure" in t) return t;
        if (!("ref" in runtime) || !("ref" in program))
          return yield* Effect.die("a tool is ready or says why not");
        yield* host.inUse([program.ref]);
        const engine = tinyasr({ runtime: runtime.ref, program: program.ref }, model);
        const run = <A, E>(call: Effect.Effect<A, E, Spawner>) =>
          call.pipe(
            Effect.provide(host.spawner),
            Effect.provideService(SpawnScope, "texts:speech"),
          );
        return {
          hear: (o) => run(engine.hear(o)),
          guess: (o) => run(engine.guess(o)),
        } satisfies Ears;
      }),
    folder,
    room: host.listedModels?.room(folder) ?? Effect.succeed(undefined),
  };
};

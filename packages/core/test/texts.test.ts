// The line of texts (texts/texts.ts) with the maker of speech, over a real
// Library and real files.  Sites, the model and what hears are the test's own:
// it answers for the site, and lets each piece of ten minutes be heard.

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Queue, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import type { Heard } from "@arroxy/engine/speech";
import { tempFolder } from "@arroxy/dev/temp";
import { noAsk } from "../src/ask/ask.ts";
import { noTelegram } from "../src/telegram.ts";
import { noWebhook } from "../src/webhook.ts";
import { noFilePlay } from "../src/file-play.ts";
import { makeHost } from "../src/host.ts";
import { makeHub } from "../src/hub.ts";
import { makeLibrary } from "../src/library.ts";
import { NO_SOUND } from "../src/media.ts";
import { noModels } from "../src/models.ts";
import { noNotes } from "../src/notes.ts";
import { noAi, NoAnswer } from "../src/ai.ts";
import type { FileOwner } from "../src/owned.ts";
import { makeOwnedFront } from "../src/owned-front.ts";
import type { PartDeps } from "../src/parts.ts";
import { makeTextFiles } from "../src/text-files.ts";
import { type SpeechDeps, speechMaker } from "../src/texts/speech.ts";
import { lineOf, type Texts } from "../src/texts/texts.ts";
import { type TranslationDeps, translationMaker } from "../src/texts/translate.ts";
import { now } from "../src/time.ts";
import { openFresh } from "./fresh.ts";

type Obj = { readonly [k: string]: any };
const MINUTE = 60_000;
const PIECE = 10 * MINUTE;
const by = { session: "s", agent: false, here: true };
const file = (id: string): FileOwner => ({ _tag: "result", id });
const speech = (more: Obj = {}) => ({ _tag: "speech", fromSound: false, ...more }) as const;

const setup = Effect.gen(function* () {
  const root = fs.realpathSync(tempFolder("texts"));
  const db = yield* openFresh(path.join(root, "data"));
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const { sql } = db;
  const hub = yield* makeHub;
  const host = makeHost(() => Effect.void, undefined, { home: root });
  const library = makeLibrary(
    sql,
    host,
    () => Effect.void,
    (c) => Effect.asVoid(hub.publish(c)),
    () => new Set(),
  );
  // A video as Library records one, its file's words its recording.
  const video = (id: string, o: { length?: number; language?: string; site?: string } = {}) =>
    Effect.gen(function* () {
      const at = path.join(root, `${id}.mp4`);
      fs.writeFileSync(at, `recording of ${id}`);
      const v = yield* host.volumeOf(root);
      const { length = PIECE, language, site = "fake" } = o;
      yield* sql`INSERT INTO library_items (site, id, link, catalog)
        VALUES (${site}, ${id}, ${`https://fake.test/${id}`}, ${JSON.stringify({ title: id })})`;
      yield* sql`INSERT INTO library_results
          (id, item_site, item_id, kind, part_copy, library_type, made, volume, stem)
        VALUES (${id}, ${site}, ${id}, 'video', 0, 'general', 1, ${v.key}, ${id})`;
      const arrived = { duration: length / 1000, ...(language && { languages: [language] }) };
      yield* sql`INSERT INTO library_files (result, output, path, volume, size, hash, mtime, arrived)
        VALUES (${id}, 'media', ${path.join(v.within, `${id}.mp4`)}, ${v.key}, 1, 'h', 1,
          ${JSON.stringify(arrived)})`;
      return at;
    });

  // The sites: which results they are asked about, until the test answers.
  const asked = new Set<string>();
  const asks: Array<string> = [];
  const site = { paused: false };
  const answer = (id: string, reason?: string, failure?: Obj) =>
    Effect.gen(function* () {
      if (reason === undefined)
        yield* library.recordTranscript(
          id,
          {
            _tag: "made",
            source: "uploaded",
            language: "en",
            inSpokenLanguage: true,
            madeBy: {},
            lines: [{ at: 0, end: 1000, text: "captions" }],
          },
          yield* now,
        );
      else
        yield* library.recordTranscript(
          id,
          { _tag: "missing", reason: reason as "failed", ...(failure && { failure }) },
          yield* now,
        );
      asked.delete(id);
      yield* hub.publish({ type: "result", key: id });
    });

  // What hears: `pieces` lets it hear one more, `runs` tells whose sound it
  // was given and from when, `open` the files held open now.
  const pieces = yield* Queue.unbounded<void>();
  const runs: Array<readonly [string, number]> = [];
  const running = new Set<string>();
  const open = new Set<string>();
  const gate: {
    open?: Deferred.Deferred<void>;
    opened?: Deferred.Deferred<void>;
    guess?: Deferred.Deferred<void>;
    guessing?: Deferred.Deferred<void>;
  } = {};
  // The languages whose model isn't here, each fetch of which a person stops, or
  // which fails so, and how often one was begun.
  const model = { lacks: new Set<string>(), fetched: 0, fails: undefined as string | undefined };
  // Where the program that hears ends, in minutes, each once.
  const crashes: Array<number> = [];
  const folder = path.join(root, "sound");
  fs.mkdirSync(folder);
  const deps: SpeechDeps = {
    facts: library.textFacts,
    keep: library.keepHeard,
    place: (of) =>
      Effect.map(library.textFile(of.id), (at) => {
        const st = at && fs.statSync(at.path, { throwIfNoEntry: false });
        return st === undefined
          ? { _tag: "away" }
          : { _tag: "there", path: at!.path, stamp: fs.readFileSync(at!.path, "utf8") };
      }),
    soundOf: (from, into) =>
      Effect.acquireUseRelease(
        Effect.sync(() => void open.add(path.basename(from))),
        () =>
          Effect.gen(function* () {
            if (gate.opened !== undefined) yield* Deferred.succeed(gate.opened, undefined);
            if (gate.open !== undefined) yield* Deferred.await(gate.open);
            const said = fs.readFileSync(from, "utf8");
            if (into !== undefined) fs.writeFileSync(into.to, said);
            return said.includes("silent") ? NO_SOUND : `sum of ${said}`;
          }),
        () => Effect.sync(() => void open.delete(path.basename(from))),
      ),
    models: {
      knows: (_does, { language }) => Effect.succeed(language === "ca" ? "none" : "good"),
      ready: (_does, of) =>
        Effect.sync(() => {
          if (of === "guess" || !model.lacks.has(of.language))
            return { _tag: "ready", model: "tinyasr", needs: { hear: {} }, folder: "/" };
          model.fetched++;
          return model.fails === undefined
            ? { _tag: "stopped" }
            : { _tag: "failed", failure: { code: model.fails, params: { tool: "tinyasr" } } };
        }),
      here: (_does, of) => of === "guess" || !model.lacks.has(of.language),
      languageOf: (_does, { language }) => language,
    },
    ears: () =>
      Effect.succeed({
        guess: () =>
          Effect.gen(function* () {
            if (gate.guessing !== undefined) yield* Deferred.succeed(gate.guessing, undefined);
            if (gate.guess !== undefined) yield* Deferred.await(gate.guess);
            return { language: "uk", sure: 0.9 };
          }),
        hear: ({ sound, from = 0, report }) =>
          Effect.acquireUseRelease(
            Effect.sync(() => fs.readFileSync(sound, "utf8").replace("recording of ", "")),
            (id) =>
              Effect.gen(function* () {
                runs.push([id, from / MINUTE]);
                running.add(id);
                const [r] = yield* sql<{ s: number }>`SELECT arrived ->> '$.duration' AS s
                  FROM library_files WHERE result = ${id.split(" ")[0]!}`.pipe(Effect.orDie);
                const length = r!.s * 1000;
                for (let at = from; at < length; at += PIECE) {
                  yield* Queue.take(pieces);
                  if (crashes[0] === at / MINUTE) {
                    crashes.shift();
                    return yield* Effect.fail({
                      _tag: "text_engine_error",
                      why: "crashed",
                      raw: "",
                    } as const);
                  }
                  const text = `${id} ${at / MINUTE}`;
                  yield* report({
                    lines: [{ start: at, end: at + 1000, text, words: [] }],
                    until: at + PIECE,
                    length,
                  } satisfies Heard);
                }
              }),
            (id) => Effect.sync(() => void running.delete(id)),
          ),
      }),
    folder,
    room: Effect.succeed(undefined),
  };
  // What translates: a word for each line, one sentence a time, each once
  // `sentences` lets it.  `cant`: lines it has no translation for; `deadly`:
  // those that end the program.
  const sentences = yield* Queue.unbounded<void>();
  const given: Array<ReadonlyArray<string>> = [];
  const cant = new Set<string>();
  const deadly = new Set<string>();
  const translating = { on: false };
  // The AI, where the person picked one, what it was given, and as which model.
  const ai = {
    picked: "computer" as "computer" | { service: string; model: string; effort?: "high" },
    costs: true,
    // Whether it can be looked at now.
    seen: true,
    asked: [] as Array<string>,
    as: [] as Array<string>,
    answers: (_about: string): Stream.Stream<string, NoAnswer> => Stream.never,
  };
  const translation: TranslationDeps = {
    sql,
    facts: library.textFacts,
    text: library.wholeText,
    keep: library.keepTranslation,
    translator: (by) => Effect.sync(() => (by === "main" ? undefined : by) ?? ai.picked),
    ai: {
      look: () =>
        Effect.sync(() => ({
          name: "Model, Service",
          goesTo: "https://service.test",
          ...(ai.seen ? { costs: ai.costs } : { costs: false, trouble: "unreachable" }),
        })),
      answer: (pick, { about }, under) => {
        if (!under.costs && ai.costs) return Stream.fail(new NoAnswer("changed"));
        ai.asked.push(about);
        ai.as.push(pick.model);
        return ai.answers(about);
      },
    },
    models: {
      knows: (_does, { to }) => Effect.succeed(to === "ca" ? "none" : "good"),
      here: () => true,
      ready: () =>
        Effect.succeed({ _tag: "ready", model: "tinytranslate", needs: {}, folder: "/" }),
    },
    pen: () =>
      Effect.succeed({
        translate: ({ lines, to, report }) =>
          Effect.acquireUseRelease(
            Effect.sync(() => {
              translating.on = true;
              given.push(lines);
            }),
            () =>
              Effect.gen(function* () {
                for (const [n, line] of lines.entries()) {
                  yield* Queue.take(sentences);
                  if (deadly.has(line))
                    return yield* Effect.fail({
                      _tag: "text_engine_error",
                      why: "crashed",
                      raw: "",
                    } as const);
                  const text = line === "" ? "" : cant.has(line) ? undefined : `${to} ${line}`;
                  yield* report({ lines: [text], done: n + 1, total: lines.length });
                }
              }),
            () => Effect.sync(() => void (translating.on = false)),
          ),
      }),
  };
  /** What usage reports are told of. */
  const used: Array<string> = [];
  // A core's Texts, until it is started again.
  let scope = yield* Scope.make();
  let texts!: Texts;
  const start = Effect.gen(function* () {
    yield* Scope.close(scope, Exit.void);
    scope = yield* Scope.make();
    texts = yield* lineOf({
      sql,
      hub,
      facts: library.textFacts,
      told: library.transcriptTold,
      captions: {
        known: Effect.void,
        ask: (id) =>
          Effect.sync(() => {
            asks.push(id);
            asked.add(id);
            return "started" as const;
          }),
        alone: () => Effect.void,
        asking: (id) => asked.has(id),
        going: (id) => asked.has(id),
        paused: Effect.sync(() => site.paused),
        stop: (ids) =>
          Effect.forEach(ids, (id) => {
            asked.delete(id);
            return hub.publish({ type: "result", key: id });
          }).pipe(Effect.asVoid),
        waitOf: () => Effect.succeed(undefined),
      },
      makers: { speech: speechMaker(deps), translation: translationMaker(translation) },
      used: (does) => Effect.sync(() => void used.push(does)),
    }).pipe(Scope.provide(scope));
  });
  yield* start;
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));

  // Waits until `is` holds, looked at again after each change and piece heard.
  const until = (is: () => boolean) =>
    Effect.gen(function* () {
      const changes = (yield* hub.since(hub.current()))!;
      yield* Stream.concat(Stream.make(undefined), changes).pipe(
        Stream.mapEffect(() => Effect.yieldNow),
        Stream.filter(is),
        Stream.runHead,
      );
    }).pipe(Effect.scoped);
  const state = (id: string) => texts.work(file(id))[0]?.["state"] as string | undefined;
  const why = (id: string) => texts.work(file(id))[0]?.["why"] as string | undefined;
  const hear = (n: number) =>
    Effect.forEach(Array.from({ length: n }), () => Queue.offer(pieces, undefined));
  const saidIn = (id: string) =>
    Effect.map(library.wholeText(file(id)), (t) => t?.lines.map((l) => l.text));
  const make = (ids: ReadonlyArray<string>, more: Obj = {}) =>
    texts.make(ids.map(file), speech(more), by, false);
  // Its uploader's captions, a line each second.
  const captions = (
    id: string,
    lines: ReadonlyArray<string>,
    language: string | undefined = "en",
  ) =>
    Effect.gen(function* () {
      yield* library.recordTranscript(
        id,
        {
          _tag: "made",
          source: "uploaded",
          language,
          inSpokenLanguage: false,
          madeBy: {},
          lines: lines.map((text, n) => ({ at: n * 1000, end: n * 1000 + 900, text })),
        },
        yield* now,
      );
      yield* hub.publish({ type: "result", key: id });
    });
  // By whoever is picked, as a page that says who that is and what it costs asks for it.
  const told = () => ({ pick: ai.picked, ...(ai.costs && { costs: true }) });
  const translate = (ids: ReadonlyArray<string>, to: string, again = false, who = by) =>
    texts.make(ids.map(file), { _tag: "translation", to, again, told: told() }, who, false);
  const write = (n: number) =>
    Effect.forEach(Array.from({ length: n }), () => Queue.offer(sentences, undefined));
  const work = (id: string, to: string) => texts.work(file(id)).find((w) => w["to"] === to);
  // Each line as a page shows it: its time, its words and what stands under it.
  const under = (id: string, to: string) =>
    Effect.map(library.passages(id, { lines: true, under: to }), (all) =>
      all
        .flatMap((p) => p.record().lines ?? [])
        .map((l) => [l.at / 1000, l.text, l.under] as const),
    );
  return {
    get texts() {
      return texts;
    },
    sql,
    hub,
    library,
    video,
    site,
    asks,
    answer,
    runs,
    used,
    running,
    open,
    gate,
    model,
    crashes,
    folder,
    start,
    until,
    state,
    why,
    hear,
    saidIn,
    make,
    captions,
    translate,
    write,
    work,
    under,
    given,
    cant,
    deadly,
    translating,
    ai,
  };
});

// The join with the front (owned-front.ts), over the same texts and Library.
const frontOf = (h: Effect.Success<typeof setup>) =>
  makeOwnedFront({
    parts: {
      models: noModels,
      ai: noAi,
      ask: noAsk,
      notes: noNotes,
      play: noFilePlay,
      files: Effect.runSync(makeTextFiles({ library: h.library } as PartDeps) as never),
      texts: h.texts,
      telegram: noTelegram,
      webhook: noWebhook,
      news: { ended: () => Effect.void },
    },
    skip: (left) => ({ ...left }),
    noReach: {},
    taskIds: () => Effect.succeed([]),
    things: (where) => h.library.items.keys(where as never),
    firstLanguage: Effect.succeed(undefined),
  });

it.effect(
  "a video is heard only where its site has no captions: a sign-in, a limit or a bot check leaves it without a text and says why, until the person asks for its sound",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const heard = ["no_captions", "no_spoken_captions", "no_speech"];
      const kept = ["sign_in", "cooldown", "site_blocked", "too_large", "captions_not_sent"];
      const plain = ["no_captions", "no_spoken_captions", "too_large", "captions_not_sent"];
      const ids = [...heard, ...kept];
      for (const id of ids) yield* h.video(id, { language: "en", site: id });
      expect(yield* h.make(ids)).toMatchObject({ _tag: "changed" });
      yield* h.until(() => h.asks.length === ids.length);
      for (const id of ids)
        yield* plain.includes(id)
          ? h.answer(id, id)
          : h.answer(id, "failed", { code: id, params: { site: "fake" } });
      yield* h.hear(heard.length);
      yield* h.until(() => ids.every((id) => [undefined, "unwritten"].includes(h.state(id))));
      expect(h.runs.map(([id]) => id).sort()).toEqual([...heard].sort());
      // Usage reports count those made from the sound.
      expect(h.used).toEqual(heard.map(() => "speech"));
      for (const id of heard) expect(yield* h.saidIn(id)).toEqual([`${id} 0`]);
      for (const id of kept) expect([id, h.why(id)]).toEqual([id, "site"]);
      expect(h.texts.work(file("cooldown"))[0]).toMatchObject({
        failure: { code: "cooldown", params: { site: "fake" } },
      });
      expect(yield* h.texts.figure).toMatchObject({
        together: { asked: 8, done: 8 },
        unwritten: { count: kept.length },
      });
      yield* h.texts.dismiss();
      expect(ids.map(h.state)).toEqual(ids.map(() => undefined));

      yield* h.make(["sign_in"], { fromSound: true });
      yield* h.hear(1);
      yield* h.until(() => h.state("sign_in") === undefined);
      expect(yield* h.saidIn("sign_in")).toEqual(["sign_in 0"]);
      expect(h.asks).toHaveLength(ids.length);
    }),
);

it.effect(
  "Stop ends the hearing, what waits and what sites are asked for, and nothing of it begins again by itself, after a restart either",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["a", "b"]) yield* h.video(id, { language: "en", length: 6 * PIECE });
      yield* h.video("c");
      yield* h.make(["a", "b"], { fromSound: true });
      yield* h.make(["c"]);
      yield* h.until(() => h.running.has("a") && h.asks.length === 1);
      expect(h.texts.busy()).toBe(true);
      yield* h.texts.stop("all");
      yield* h.until(() => h.running.size === 0);
      expect(["a", "b", "c"].map(h.why)).toEqual(["stopped", "stopped", "stopped"]);
      expect(h.texts.busy()).toBe(false);
      expect(yield* h.texts.figure).toBeUndefined();

      yield* h.start;
      yield* h.video("d", { language: "en" });
      yield* h.make(["d"], { fromSound: true });
      yield* h.hear(20);
      yield* h.until(() => h.state("d") === undefined);
      expect(h.runs.map(([id]) => id)).toEqual(["a", "d"]);
      expect(h.asks).toEqual(["c"]);
      // Nor does the sound taken out of the one that was heard stay.
      expect(fs.readdirSync(h.folder)).not.toContain("1.s16");
    }),
);

it.effect(
  "a person's Stop of a model's download ends every text that would get it again, one whose site has no captions after all too, and leaves those whose model is here and those whose site has captions",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["half", "here"]) yield* h.video(id, { language: "en", length: 2 * PIECE });
      for (const id of ["a", "b", "silent", "captioned", "again"])
        yield* h.video(id, { language: "pl", site: id });
      h.model.lacks.add("pl");
      yield* h.make(["silent", "captioned", "again"]);
      yield* h.make(["half", "here", "b"], { fromSound: true });
      yield* h.until(() => h.running.has("half") && h.asks.length === 3);
      yield* h.make(["a"], { fromSound: true });
      yield* h.until(() => h.state("a") === "unwritten");
      expect(["a", "b"].map(h.why)).toEqual(["stopped", "stopped"]);
      yield* h.answer("silent", "no_captions");
      yield* h.answer("captioned");
      yield* h.hear(4);
      yield* h.until(() => ["half", "here", "captioned"].every((id) => h.state(id) === undefined));
      yield* h.until(() => h.state("silent") === "unwritten");
      expect(h.why("silent")).toBe("stopped");
      expect(yield* h.saidIn("half")).toEqual(["half 0", "half 10"]);
      expect(yield* h.saidIn("captioned")).toEqual(["captions"]);
      expect(h.model.fetched).toBe(1);

      // One the person asks for again after that Stop is heard with the model they then let come.
      yield* h.make(["again"]);
      // A write waits for what ended before it to let go of its sound.
      expect(fs.readdirSync(h.folder)).toEqual([]);
      h.model.lacks.clear();
      yield* h.answer("again", "no_captions");
      yield* h.hear(1);
      yield* h.until(() => [undefined, "unwritten"].includes(h.state("again")));
      expect(yield* h.saidIn("again")).toEqual(["again 0"]);
    }),
);

it.effect(
  "a model's download that fails is tried once for all the videos that need it, and still for those of another language",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids = ["a", "b", "c"];
      for (const id of ids) yield* h.video(id, { language: "pl" });
      yield* h.video("other", { language: "uk" });
      for (const l of ["pl", "uk"]) h.model.lacks.add(l);
      h.model.fails = "tool_retry";
      yield* h.make([...ids, "other"], { fromSound: true });
      yield* h.until(() => [...ids, "other"].every((id) => h.state(id) === "unwritten"));
      for (const id of ids) expect(h.why(id)).toBe("model_failed");
      expect(h.model.fetched).toBe(2);
    }),
);

it.effect(
  "after a restart what waited goes on, a text that is there isn't made again, and a site that had answered isn't asked again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids = ["done", "half", "answered", "waits"];
      for (const id of ids) yield* h.video(id, { language: "en", length: 2 * PIECE });
      yield* h.make(["done", "half"], { fromSound: true });
      h.site.paused = true;
      yield* h.hear(3);
      yield* h.until(() => h.runs.length === 2 && h.texts.work(file("half"))[0]?.["done"] === 0.5);
      expect(yield* h.saidIn("done")).toEqual(["done 0", "done 10"]);
      h.site.paused = false;
      yield* h.make(["answered", "waits"]);
      yield* h.until(() => h.asks.length === 2);
      yield* h.answer("answered", "no_captions");
      yield* h.until(() => h.state("answered") === "waiting");

      yield* h.start;
      yield* h.hear(4);
      yield* h.until(() => ["half", "answered"].every((id) => h.state(id) === undefined));
      expect(yield* h.saidIn("half")).toEqual(["half 0", "half 10"]);
      expect(h.runs.map(([id]) => id)).toEqual(["done", "half", "half", "answered"]);
      expect(h.asks).toEqual(["answered", "waits"]);
      yield* h.answer("waits");
      yield* h.until(() => h.state("waits") === undefined);
      expect(yield* h.saidIn("waits")).toEqual(["captions"]);
    }),
);

it.effect(
  "one video asked for alone is heard before those of many, and the one it interrupts goes on from there with no line lost or twice",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["m1", "m2", "one"])
        yield* h.video(id, { language: "en", length: 3 * PIECE });
      yield* h.make(["m1", "m2"], { fromSound: true });
      yield* h.hear(1);
      yield* h.until(() => (h.texts.work(file("m1"))[0]?.["done"] ?? 0) !== 0);
      yield* h.make(["one"], { fromSound: true });
      yield* h.until(() => h.running.has("one"));
      expect(h.state("m1")).toBe("waiting");
      yield* h.hear(8);
      yield* h.until(() => ["m1", "m2", "one"].every((id) => h.state(id) === undefined));
      expect(h.runs).toEqual([
        ["m1", 0],
        ["one", 0],
        ["m1", 10],
        ["m2", 0],
      ]);
      expect(yield* h.saidIn("m1")).toEqual(["m1 0", "m1 10", "m1 20"]);
    }),
);

it.effect(
  "listening that breaks off goes on from where it was with no line lost or twice, and only a second end at one place leaves the video without its text",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["a", "b"]) yield* h.video(id, { language: "en", length: 3 * PIECE });
      h.crashes.push(10, 20);
      yield* h.hear(5);
      yield* h.make(["a"], { fromSound: true });
      yield* h.until(() => [undefined, "unwritten"].includes(h.state("a")));
      expect(yield* h.saidIn("a")).toEqual(["a 0", "a 10", "a 20"]);

      h.crashes.push(10, 10);
      yield* h.hear(3);
      yield* h.make(["b"], { fromSound: true });
      yield* h.until(() => h.state("b") === "unwritten");
      expect(h.why("b")).toBe("failed");
      expect(h.runs.slice(3)).toEqual([
        ["b", 0],
        ["b", 10],
      ]);
    }),
);

it.effect(
  "more than ten hours of sound asked for at once begin only with a yes to as many videos and hours",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const hours = 3_600_000;
      for (const id of ["a", "b"]) yield* h.video(id, { language: "en", length: 5.5 * hours });
      const size = { videos: 2, length: 11 * hours };
      const asks = { _tag: "skipped", code: "texts_unconfirmed", params: { size } };
      expect(yield* h.make(["a", "b"])).toEqual(asks);
      expect(yield* h.make(["a", "b"], { ok: { videos: 2, length: 10 * hours } })).toEqual(asks);
      expect(h.texts.busy()).toBe(false);
      expect(yield* h.make(["a", "b"], { ok: size })).toMatchObject({ _tag: "changed" });
      expect(yield* h.texts.figure).toMatchObject({ together: { asked: 2, done: 0 } });
      // One of them alone is less.
      yield* h.texts.stop("all");
      expect(yield* h.make(["a"])).toMatchObject({ _tag: "changed" });
    }),
);

it.effect(
  "who is about to move a video's file waits only until it is let go of, and the text is then made of the file that lies there; none is kept of a file that changed while it was heard",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const at = yield* h.video("a", { language: "en" });
      h.gate.opened = yield* Deferred.make<void>();
      h.gate.open = yield* Deferred.make<void>();
      yield* h.make(["a"], { fromSound: true });
      yield* Deferred.await(h.gate.opened);
      expect([...h.open]).toEqual(["a.mp4"]);
      yield* h.texts.leaving(file("a"), false);
      expect(h.open.size).toBe(0);
      delete h.gate.open;
      expect(h.runs).toEqual([]);
      fs.writeFileSync(at, "recording of a remade");
      yield* h.hub.publish({ type: "result", key: "a" });
      yield* h.until(() => h.running.size === 1);

      fs.writeFileSync(at, "recording of a again");
      yield* h.hear(2);
      yield* h.until(() => h.state("a") === undefined);
      expect(h.runs.map(([id]) => id)).toEqual(["a remade", "a again"]);
      expect(yield* h.saidIn("a")).toEqual(["a again 0"]);

      // Where nothing says the move is over, it goes on by itself.
      yield* h.video("b", { language: "en" });
      h.gate.open = yield* Deferred.make<void>();
      h.gate.opened = yield* Deferred.make<void>();
      yield* h.make(["b"], { fromSound: true });
      yield* Deferred.await(h.gate.opened);
      yield* h.texts.leaving(file("b"), false);
      delete h.gate.open;
      yield* TestClock.adjust("1 minute");
      yield* h.hear(1);
      yield* h.until(() => h.state("b") === undefined);
      expect(yield* h.saidIn("b")).toEqual(["b 0"]);
    }),
);

it.effect(
  "videos whose site doesn't say what is spoken wait with a guess, and one answer goes for all of them but for one whose site says it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["a", "b"]) yield* h.video(id);
      yield* h.video("known", { language: "de" });
      yield* h.make(["a", "b"], { fromSound: true });
      yield* h.until(() => ["a", "b"].every((id) => h.state(id) === "language_needed"));
      expect(h.texts.work(file("a"))[0]).toMatchObject({ guess: "uk" });
      expect(h.texts.busy()).toBe(false);
      expect(yield* h.texts.figure).toMatchObject({ languageNeeded: { count: 2 } });

      yield* h.make(["a", "b", "known"], { language: "pl" });
      yield* h.until(() => h.asks.includes("known"));
      yield* h.answer("known", "no_captions");
      yield* h.hear(3);
      yield* h.until(() => ["a", "b", "known"].every((id) => h.state(id) === undefined));
      const languages = yield* h.sql<{ result: string; language: string }>`
        SELECT result, language FROM library_transcripts ORDER BY result`;
      expect(languages.map((l) => [l.result, l.language])).toEqual([
        ["a", "pl"],
        ["b", "pl"],
        ["known", "de"],
      ]);

      // Said while Arroxy still guesses, it is asked no more.
      yield* h.video("early");
      h.gate.guess = yield* Deferred.make<void>();
      h.gate.guessing = yield* Deferred.make<void>();
      yield* h.make(["early"], { fromSound: true });
      yield* Deferred.await(h.gate.guessing);
      yield* h.make(["early"], { fromSound: true, language: "pl" });
      yield* Deferred.succeed(h.gate.guess, undefined);
      yield* h.hear(1);
      yield* h.until(() => [undefined, "language_needed"].includes(h.state("early")));
      expect(yield* h.saidIn("early")).toEqual(["early 0"]);
    }),
);

it.effect(
  "a transcript from the sound whose language was said wrong can be made again in another, and stays until the new one is there; where that fails, trying again is in that language too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.video("a", { length: 2 * PIECE });
      yield* h.make(["a"], { fromSound: true, language: "fr" });
      yield* h.hear(2);
      yield* h.until(() => h.state("a") === undefined);
      const text = Effect.map(h.library.wholeText(file("a")), (t) => t?.language);
      const offered = (state: string, code = "say_language") =>
        h.texts
          .offers({
            of: file("a"),
            record: { kind: "video", state, transcripts: [{ source: "speech", language: "fr" }] },
            work: h.texts.work(file("a")),
          })
          .find((o) => o.code === code);
      // Not while its file is away: there is no sound to hear then.
      expect(offered("offline")).toBeUndefined();
      const again = offered("present");
      expect(again?.slots).toContainEqual({ at: ["makeText", "language"], need: "language" });
      h.crashes.push(0, 0);
      yield* h.hear(2);
      yield* h.make(["a"], { ...(again!.patch!["makeText"] as Obj), language: "en" });
      yield* h.until(() => h.state("a") === "unwritten");
      expect(yield* text).toBe("fr");
      yield* h.make(["a"], offered("present", "text_from_sound")!.patch!["makeText"] as Obj);
      yield* h.hear(1);
      yield* h.until(() => h.texts.work(file("a"))[0]?.["done"] === 0.5);
      expect(yield* text).toBe("fr");
      yield* h.hear(1);
      yield* h.until(() => h.state("a") === undefined);
      expect(yield* text).toBe("en");
    }),
);

it.effect(
  "the count starts over for texts asked for while an earlier video still waits for its language, takes that one in once it is said, tells its translations apart, and leaves out one a person stops",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const count = Effect.map(h.texts.figure, (f) => f?.["together"]);
      yield* h.video("asks");
      for (const id of ["a", "b", "c", "d"]) yield* h.video(id, { language: "en" });
      yield* h.make(["asks", "a"], { fromSound: true });
      yield* h.hear(1);
      yield* h.until(() => h.state("a") === undefined && h.state("asks") === "language_needed");
      // What waits with it starts nothing by itself either.
      yield* h.translate(["asks"], "de");
      yield* h.make(["b", "c", "d"], { fromSound: true });
      expect(yield* count).toEqual({ asked: 3, done: 0 });
      yield* h.hear(1);
      yield* h.until(() => h.state("b") === undefined);
      expect(yield* count).toEqual({ asked: 3, done: 1 });
      yield* h.texts.stop([file("d")]);
      expect(yield* count).toEqual({ asked: 2, done: 1 });
      yield* h.make(["asks"], { language: "pl" });
      // How many of them are translations, or one that is done would read as a transcript.
      expect(yield* count).toEqual({
        asked: 4,
        done: 1,
        translations: { asked: 1, done: 0 },
      });
      // Asked for alone, it is heard and translated before the one that was being heard goes on.
      yield* h.hear(1);
      yield* h.write(1);
      yield* h.until(() => h.texts.work(file("asks")).length === 0);
      expect(yield* count).toEqual({
        asked: 4,
        done: 3,
        translations: { asked: 1, done: 1 },
      });
      yield* h.hear(1);
      yield* h.until(() => h.state("c") === undefined);
      expect(yield* h.texts.figure).toBeUndefined();
    }),
);

it.effect(
  "on a list, or on some of what it holds, Stop ends the texts of those videos alone, and what it counts, begins again and dismisses is theirs too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["story", "other"])
        yield* h.video(id, { language: "en", length: 2 * PIECE });
      for (const id of ["l1", "l2"]) yield* h.video(id, { language: "en" });
      yield* h.sql`INSERT INTO library_items (site, id, link, catalog) VALUES ('fake', 'PL', '', '{}')`;
      yield* h.sql`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
        VALUES ('fake', 'PL', 'playlist', 0, 0, 1)`;
      for (const id of ["l1", "l2"])
        yield* h.sql`INSERT INTO library_holds (list_site, list_id, site, id, since)
          VALUES ('fake', 'PL', 'fake', ${id}, 1)`;
      const front = frontOf(h);
      // What a list's page says and offers, or one of some of its videos, and a press of it.
      const where = { list: [{ site: "fake", id: "PL" }] };
      const pageOf = (of: Obj) =>
        front.onItems(
          of,
          () => Effect.succeed(0),
          () => Effect.succeed({ kept: 0, none: 0 }),
        );
      const page = pageOf(where);
      const press = (code: string, on = page) =>
        Effect.gen(function* () {
          const a = (yield* on).actions.find((o: Obj) => o["code"] === code) as Obj | undefined;
          if (a === undefined) return undefined;
          return yield* front.write(a["call"].batch[0], false, by, false, false);
        });

      yield* h.make(["story", "other"], { fromSound: true });
      yield* h.hear(1);
      yield* h.until(() => h.texts.work(file("story"))[0]?.["done"] === 0.5);
      yield* h.make(["l1", "l2"], { fromSound: true });
      expect((yield* page).makingText).toEqual({ together: { asked: 2, done: 0 } });
      const some = pageOf({ ...where, ids: [{ site: "fake", id: "l1" }] });
      expect((yield* some).makingText).toEqual({ together: { asked: 1, done: 0 } });
      yield* press("stop_making_text", some);
      expect(["l1", "l2"].map(h.why)).toEqual(["stopped", undefined]);
      expect(yield* press("stop_making_text")).toMatchObject({ outcome: "changed" });
      expect(["l1", "l2"].map(h.why)).toEqual(["stopped", "stopped"]);
      expect((yield* page).makingText).toBeUndefined();
      yield* h.hear(3);
      yield* h.until(() => ["story", "other"].every((id) => h.state(id) === undefined));
      expect(yield* h.saidIn("story")).toEqual(["story 0", "story 10"]);

      // One of the list's and one that isn't end without a text.
      yield* h.video("apart", { language: "en" });
      h.crashes.push(0, 0, 0, 0);
      yield* h.hear(4);
      yield* h.make(["l1", "apart"], { fromSound: true });
      yield* h.until(() => ["l1", "apart"].every((id) => h.state(id) === "unwritten"));
      expect((yield* page).makingText).toMatchObject({ unwritten: { count: 1 } });
      yield* press("make_texts_again");
      yield* h.hear(1);
      yield* h.until(() => h.state("l1") === undefined);
      expect(h.why("apart")).toBe("failed");
      expect(yield* h.texts.figure).toMatchObject({ unwritten: { count: 1 } });
    }),
);

it.effect(
  "each line's translation stands under it at its time; a line that can't be translated has none and moves no other, and asked for again it is the only one done",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.video("a");
      yield* h.captions("a", ["one", "", "two", "three", "four"]);
      h.cant.add("two");
      h.deadly.add("three");
      yield* h.write(20);
      expect(yield* h.translate(["a"], "de")).toMatchObject({ _tag: "changed" });
      yield* h.until(() => h.work("a", "de") === undefined);
      expect(yield* h.under("a", "de")).toEqual([
        [0, "one", "de one"],
        [1, "", undefined],
        [2, "two", undefined],
        [3, "three", undefined],
        [4, "four", "de four"],
      ]);

      h.cant.clear();
      h.deadly.clear();
      h.given.length = 0;
      expect(yield* h.translate(["a"], "de")).toMatchObject({ _tag: "changed" });
      yield* h.until(() => h.work("a", "de") === undefined);
      expect(h.given).toEqual([["two", "three"]]);
      expect((yield* h.under("a", "de")).map((l) => l[2])).toEqual([
        "de one",
        undefined,
        "de two",
        "de three",
        "de four",
      ]);
      // Whole, it is done again only on the person's word.
      expect(yield* h.translate(["a"], "de")).toMatchObject({ _tag: "unchanged" });
      // In that language already it has nothing to do, and says so; what can't be done is still refused.
      const same = { code: "no_text_from", params: { why: "same_language" }, count: 1 };
      expect(yield* h.translate(["a"], "en")).toEqual({ _tag: "unchanged", left: [same] });
      yield* h.video("silent");
      const some = yield* h.translate(["a", "silent"], "en");
      expect(some).toMatchObject({ _tag: "skipped", params: { why: "no_text" }, others: [same] });
      yield* h.video("german");
      yield* h.captions("german", ["eins"], "de");
      yield* h.write(1);
      expect(yield* h.translate(["a", "german"], "en")).toMatchObject({
        _tag: "changed",
        count: 1,
        left: [same],
      });
      expect(yield* h.translate(["a"], "ca")).toMatchObject({ params: { why: "no_model" } });
      // Subtitles downloaded without their video have words all the same.
      yield* h.video("words");
      yield* h.sql`UPDATE library_results SET kind = 'subtitles' WHERE id = 'words'`;
      yield* h.captions("words", ["alone"]);
      yield* h.write(1);
      expect(yield* h.translate(["words"], "de")).toMatchObject({ _tag: "changed" });
      yield* h.until(() => h.work("words", "de") === undefined);
      expect(yield* h.under("words", "de")).toEqual([[0, "alone", "de alone"]]);
    }),
);

it.effect(
  "a translation that is there goes only as the person asks for it anew: done again it keeps its line where the new one has none, and once its text is replaced it stays, and nothing is translated again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const kept = (id: string) =>
        Effect.map(h.library.wholeText(file(id), { source: "translated", language: "de" }), (t) =>
          t?.lines.map((l) => l.text),
        );
      yield* h.video("a");
      yield* h.captions("a", ["one", "two"]);
      yield* h.write(20);
      yield* h.translate(["a"], "de");
      yield* h.until(() => h.work("a", "de") === undefined);
      h.ai.picked = claude;
      h.ai.answers = obeys(["one"]);
      yield* h.translate(["a"], "de", true);
      yield* h.until(() => h.work("a", "de") === undefined);
      expect(yield* kept("a")).toEqual(["de one", "AI two"]);

      h.ai.asked.length = 0;
      yield* h.captions("a", ["new one", "new two", "three"]);
      expect(yield* h.translate(["a"], "de")).toMatchObject({ _tag: "unchanged" });
      expect(h.ai.asked).toEqual([]);
      expect(yield* kept("a")).toEqual(["de one", "AI two"]);
      yield* h.translate(["a"], "de", true);
      yield* h.until(() => h.work("a", "de") === undefined);
      expect(yield* kept("a")).toEqual(["AI new one", "AI new two", "AI three"]);
    }),
);

it.effect(
  "Stop ends a translation at once, a restart goes on with one that wasn't stopped, and neither does a finished line again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.video("a");
      yield* h.captions("a", ["one", "two", "three", "four"]);
      yield* h.translate(["a"], "de");
      yield* h.write(1);
      yield* h.until(() => h.work("a", "de")?.["done"] === 0.25);
      // Asked for once more meanwhile, it says that it is under way, and that no line is there yet.
      const going = { code: "no_text_from", params: { why: "under_way" }, count: 1 };
      expect(yield* h.translate(["a"], "de")).toEqual({ _tag: "unchanged", left: [going] });
      yield* h.texts.stop([file("a")]);
      yield* h.until(() => !h.translating.on);
      expect(h.work("a", "de")).toMatchObject({ state: "unwritten", why: "stopped" });
      // What is translated already goes with the file, and is told of.
      expect(yield* h.library.forgets(["a"])).toEqual({ texts: 1, chats: 0 });
      yield* h.start;
      expect(h.texts.busy()).toBe(false);

      yield* h.translate(["a"], "de");
      yield* h.until(() => h.given.length === 2);
      yield* h.write(1);
      yield* h.until(() => h.work("a", "de")?.["done"] === 0.5);
      yield* h.start;
      yield* h.write(4);
      yield* h.until(() => h.work("a", "de") === undefined);
      expect(h.given).toEqual([
        ["one", "two", "three", "four"],
        ["two", "three", "four"],
        ["three", "four"],
      ]);
      expect((yield* h.under("a", "de")).map((l) => l[2])).toEqual([
        "de one",
        "de two",
        "de three",
        "de four",
      ]);
    }),
);

it.effect(
  "a text whose language nobody says waits for the person to say it, and is then translated",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.video("a");
      yield* h.captions("a", ["one"], undefined);
      yield* h.sql`UPDATE library_transcripts SET language = NULL`;
      yield* h.translate(["a"], "de");
      yield* h.until(() => h.work("a", "de")?.["state"] === "language_needed");
      expect(yield* h.make(["a"], { language: "fr" })).toMatchObject({ _tag: "changed" });
      yield* h.write(1);
      yield* h.until(() => h.work("a", "de") === undefined);
      expect((yield* h.under("a", "de")).map((l) => l[2])).toEqual(["de one"]);

      // Said to be in the very language it was to be translated into, it is done.
      yield* h.video("b");
      yield* h.captions("b", ["eins"], undefined);
      yield* h.sql`UPDATE library_transcripts SET language = NULL WHERE result = 'b'`;
      yield* h.translate(["b"], "de");
      yield* h.until(() => h.work("b", "de")?.["state"] === "language_needed");
      yield* h.make(["b"], { language: "de" });
      yield* h.until(() => h.work("b", "de")?.["state"] !== "language_needed" && !h.texts.busy());
      expect(h.work("b", "de")).toBeUndefined();
    }),
);

// What a well-behaved AI answers: each numbered line, but those `skip` names.
const obeys =
  (skip: ReadonlyArray<string> = []) =>
  (about: string) =>
    Stream.fromIterable(
      about.split("\n").flatMap((l) => {
        const [number, text = ""] = l.split("| ");
        return number === "-" || skip.includes(text) ? [] : [`${number}| AI `, `${text}\n`];
      }),
    );
const claude = { service: "claude", model: "m" };

it.effect(
  "an AI that leaves out lines, chats or answers for others moves no line: what it left out is asked for once more, then marked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.video("a");
      const lines = Array.from({ length: 50 }, (_, n) => `line ${n}`);
      yield* h.captions("a", lines);
      h.ai.picked = claude;
      h.ai.answers = (about) =>
        Stream.concat(
          Stream.make("Sure! Here you go:\n", "999| not asked for\n", "\n"),
          obeys(["line 3", "line 45"])(about),
        ).pipe(
          // To those it left out it has nothing to say, whatever it is asked.
          Stream.concat(/^2\|/m.test(about) ? Stream.empty : Stream.fail(new NoAnswer("failed"))),
        );
      yield* h.translate(["a"], "de");
      yield* h.until(() => h.work("a", "de") === undefined);
      expect((yield* h.under("a", "de")).map((l) => l[2])).toEqual(
        lines.map((l, n) => ([3, 45].includes(n) ? undefined : `AI ${l}`)),
      );
      expect(h.ai.asked).toHaveLength(4);
      expect(h.given).toEqual([]);
    }),
);

it.effect(
  "a limit ends every translation that waits for the AI, a restart begins none again by itself, and asked again only the lines not paid for are sent",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const lines = Array.from({ length: 50 }, (_, n) => `line ${n}`);
      for (const id of ["a", "b"]) {
        yield* h.video(id);
        yield* h.captions(id, lines);
      }
      h.ai.picked = claude;
      h.ai.answers = (about) =>
        h.ai.asked.length === 1 ? obeys()(about) : Stream.fail(new NoAnswer("limit"));
      const asksFor = (videos: number, pick: object, more: Obj = {}) => ({
        code: "texts_unconfirmed",
        params: { size: { videos, ai: { videos, pick, name: "Model, Service", ...more } } },
      });
      const asks = yield* h.translate(["a", "b"], "de");
      expect(asks).toMatchObject(asksFor(2, claude, { costs: true }));
      expect(h.ai.asked).toEqual([]);
      yield* h.texts.make(
        [file("a"), file("b")],
        { _tag: "translation", to: "de", again: false, ok: (asks as Obj).params.size },
        by,
        false,
      );
      yield* h.until(() => h.work("b", "de")?.["state"] === "unwritten");
      for (const id of ["a", "b"])
        expect(h.work(id, "de")).toMatchObject({ why: "ai", ai: "limit" });
      // It says whom it was asked of, whoever is picked since.
      const whom = { by: claude, byName: "Model, Service" };
      h.ai.picked = "computer";
      expect(h.work("a", "de")).toMatchObject(whom);
      h.ai.picked = claude;

      // Trying all again asks too; a yes to it covers no longer effort of it, which costs more.
      h.ai.asked.length = 0;
      expect(yield* h.texts.again(undefined, by, false)).toMatchObject(asksFor(2, claude));
      const ai = { pick: claude, name: "Model, Service", videos: 2, costs: true } as const;
      h.ai.picked = { ...claude, effort: "high" };
      expect(yield* h.texts.again({ videos: 2, length: 1e9, ai }, by, false)).toMatchObject(
        asksFor(2, h.ai.picked),
      );
      expect(h.ai.asked).toEqual([]);
      h.ai.picked = claude;

      h.ai.answers = () => Stream.never;
      h.ai.asked.length = 0;
      yield* h.translate(["a"], "de");
      yield* h.until(() => h.ai.asked.length === 1);
      expect(h.ai.asked[0]).not.toMatch(/\d\| line 39$/m);
      expect(h.ai.asked[0]).toMatch(/^1\| line 40$/m);
      yield* h.start;
      expect(h.work("a", "de")).toMatchObject({ why: "restarted", ...whom });
      expect(h.texts.busy()).toBe(false);

      // Back to the model on this computer, nothing goes to the AI any more.
      h.ai.picked = "computer";
      yield* h.write(200);
      yield* h.translate(["a"], "de");
      yield* h.until(() => h.work("a", "de") === undefined);
      expect(h.ai.asked).toHaveLength(1);
      expect((yield* h.under("a", "de")).map((l) => l[2])).toEqual(lines.map((l) => `de ${l}`));

      // One that was to be made anew still is when asked again, though the old one is whole.
      h.ai.picked = { service: "other", model: "m" };
      h.ai.answers = () => Stream.fail(new NoAnswer("limit"));
      yield* h.translate(["a"], "de", true);
      yield* h.until(() => h.work("a", "de")?.["why"] === "ai");
      h.ai.asked.length = 0;
      expect(yield* h.translate(["a"], "de")).toMatchObject({ _tag: "changed" });
      yield* h.until(() => h.ai.asked.length === 1 && h.work("a", "de")?.["why"] === "ai");
      // Trying again asks for one alone too, and where its AI costs nothing, since the words go there.
      h.ai.answers = obeys();
      h.ai.costs = false;
      h.ai.asked.length = 0;
      const one = yield* h.texts.again(undefined, by, false);
      expect(one).toMatchObject(asksFor(1, h.ai.picked));
      expect(h.ai.asked).toEqual([]);
      expect(yield* h.texts.again((one as Obj).params.size, by, false)).toMatchObject({
        _tag: "changed",
      });
      yield* h.until(() => h.work("a", "de") === undefined);
      expect((yield* h.under("a", "de")).map((l) => l[2])).toEqual(lines.map((l) => `AI ${l}`));
    }),
);

it.effect(
  "a piece an AI answers ends before a video asked for alone goes first, and a change of its file cuts none, so no line is paid for twice",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const lines = Array.from({ length: 50 }, (_, n) => `line ${n}`);
      for (const id of ["a", "b"]) {
        yield* h.video(id);
        yield* h.captions(id, lines);
      }
      yield* h.video("one");
      yield* h.captions("one", ["mine"]);
      h.ai.picked = claude;
      const answer = yield* Deferred.make<void>();
      h.ai.answers = (about) => Stream.unwrap(Effect.as(Deferred.await(answer), obeys()(about)));
      yield* h.texts.make(
        [file("a"), file("b")],
        {
          _tag: "translation",
          to: "de",
          again: false,
          told: { pick: claude, costs: true },
          ok: true,
        },
        by,
        false,
      );
      yield* h.until(() => h.ai.asked.length === 1);
      yield* h.texts.leaving(file("a"), false);
      yield* h.translate(["one"], "de");
      yield* Deferred.succeed(answer, undefined);
      yield* h.until(() => ["a", "b", "one"].every((id) => h.work(id, "de") === undefined));
      const asked = h.ai.asked.map((about) => about.split("\n").find((l) => l.startsWith("1| ")));
      expect(asked).toEqual(["1| line 0", "1| mine", "1| line 40", "1| line 0", "1| line 40"]);
    }),
);

it.effect(
  "a translation goes on with who was named as it was asked for, one or many, running or waiting and after a restart, whoever is picked meanwhile; a restart ends those the person was told can cost money, and no free one, though its AI can't be seen yet",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["a", "b", "one", "c", "d"]) {
        yield* h.video(id);
        yield* h.captions(id, ["x", "y"]);
      }
      const all = (did: string, ...ids: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          yield* h.until(() => ids.every((id) => h.work(id, "de") === undefined));
          for (const id of ids)
            expect((yield* h.under(id, "de")).map((l) => l[2])).toEqual([`${did} x`, `${did} y`]);
        });
      h.ai.answers = obeys();
      yield* h.translate(["a", "b"], "de");
      yield* h.until(() => h.translating.on);
      yield* h.translate(["one"], "de");
      h.ai.picked = claude;
      // Asked for again, one that waits is only moved ahead: nothing is begun by the new one.
      expect(yield* h.translate(["b"], "de")).toMatchObject({
        _tag: "changed",
        fields: [],
        left: [{ code: "no_text_from", params: { why: "under_way" }, count: 1 }],
      });
      yield* TestClock.adjust("2 seconds");
      yield* h.start;
      yield* h.write(20);
      yield* all("de", "a", "b", "one");
      expect(h.ai.asked).toEqual([]);

      const answer = yield* Deferred.make<void>();
      h.ai.answers = (about) => Stream.unwrap(Effect.as(Deferred.await(answer), obeys()(about)));
      yield* h.translate(["c"], "de");
      yield* h.translate(["d"], "de");
      yield* h.until(() => h.ai.asked.length === 1);
      h.ai.picked = { ...claude, model: "another" };
      yield* Deferred.succeed(answer, undefined);
      yield* all("AI", "c", "d");
      expect(h.ai.as).toEqual(["m", "m"]);

      // What ends one of an AI ends no other's, and each is as its own AI has it at a restart.
      h.ai.answers = () => Stream.never;
      yield* h.translate(["a"], "fr");
      yield* h.until(() => h.ai.asked.length === 3);
      h.ai.picked = "computer";
      yield* h.translate(["b"], "fr");
      yield* h.start;
      expect(h.work("a", "fr")).toMatchObject({ why: "restarted" });
      yield* h.until(() => h.work("b", "fr") === undefined);
      h.ai.picked = claude;
      const limit = yield* Deferred.make<void>();
      h.ai.answers = () =>
        Stream.unwrap(Effect.as(Deferred.await(limit), Stream.fail(new NoAnswer("limit"))));
      yield* h.translate(["a"], "fr");
      yield* h.until(() => h.ai.asked.length === 4);
      h.ai.picked = "computer";
      yield* h.translate(["c"], "fr");
      yield* Deferred.succeed(limit, undefined);
      yield* h.until(() => h.work("a", "fr")?.["ai"] === "limit");
      yield* h.until(() => h.work("c", "fr") === undefined);
      expect((yield* h.under("c", "fr")).map((l) => l[2])).toEqual(["fr x", "fr y"]);

      h.ai.picked = claude;
      h.ai.costs = false;
      h.ai.answers = () => Stream.never;
      yield* h.translate(["d"], "fr");
      yield* h.until(() => h.ai.asked.length === 5);
      h.ai.seen = false;
      h.ai.answers = obeys();
      yield* h.start;
      yield* h.until(() =>
        [undefined, "unwritten"].includes(h.work("d", "fr")?.["state"] as string),
      );
      expect(h.work("d", "fr")).toBeUndefined();
      expect((yield* h.under("d", "fr")).map((l) => l[2])).toEqual(["AI x", "AI y"]);
    }),
);

it.effect(
  "the words go to no AI the person wasn't told of, and at no cost they weren't: a press or a yes that names another is asked anew, and once their AI can cost money, what still waits for it ends unasked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["a", "b"]) {
        yield* h.video(id);
        yield* h.captions(id, ["x", "y"]);
      }
      const other = { service: "other", model: "m" };
      const ask = (ids: ReadonlyArray<string>, more: Obj) =>
        h.texts.make(
          ids.map(file),
          { _tag: "translation", to: "de", again: false, ...more },
          by,
          false,
        );
      const asksFor = (videos: number, more: Obj = {}) => ({
        code: "texts_unconfirmed",
        params: { size: { videos, ai: { videos, pick: other, name: "Model, Service", ...more } } },
      });
      // Another is picked since, and it is free: nothing would be asked about it by itself.
      h.ai.picked = other;
      h.ai.costs = false;
      const ai = { pick: claude, name: "Model, Service", costs: true };
      const yes = (videos: number) => ({ ok: { videos, length: 1e9, ai: { ...ai, videos } } });
      expect(yield* ask(["a", "b"], yes(2))).toMatchObject(asksFor(2));
      expect(yield* ask(["a"], yes(1))).toMatchObject(asksFor(1));
      expect(yield* ask(["a"], { told: { pick: claude, costs: true } })).toMatchObject(asksFor(1));
      expect(yield* ask(["a"], { told: { pick: "computer" } })).toMatchObject(asksFor(1));
      expect(h.ai.asked).toEqual([]);

      // One that says nothing of who or what it costs was told of no cost, one text alone too.
      h.ai.costs = true;
      for (const more of [{}, { ok: true }])
        expect(yield* ask(["a"], more)).toMatchObject(asksFor(1, { costs: true }));
      h.ai.costs = false;
      expect(h.ai.asked).toEqual([]);

      const answer = yield* Deferred.make<void>();
      h.ai.answers = (about) => Stream.unwrap(Effect.as(Deferred.await(answer), obeys()(about)));
      // A free one begins for many unasked.
      expect(yield* ask(["a", "b"], {})).toMatchObject({ _tag: "changed" });
      yield* h.until(() => h.ai.asked.length === 1);
      h.ai.costs = true;
      yield* Deferred.succeed(answer, undefined);
      yield* h.until(() => h.work("b", "de")?.["state"] === "unwritten");
      expect(h.work("a", "de")).toBeUndefined();
      expect(h.work("b", "de")).toMatchObject({ why: "ai_changed", by: other });
      expect(h.ai.asked).toHaveLength(1);

      const again = yield* ask(["b"], { told: { pick: other } });
      expect(again).toMatchObject(asksFor(1, { costs: true }));
      expect(h.ai.asked).toHaveLength(1);
      yield* ask(["b"], { told: { pick: other }, ok: (again as Obj).params.size });
      yield* h.until(() => h.work("b", "de") === undefined);
      expect((yield* h.under("b", "de")).map((l) => l[2])).toEqual(["AI x", "AI y"]);
    }),
);

it.effect(
  "lines that never reached an AI are sent once more after a pause, and none that it answered or that may be paid for; out of reach twice, every text that waits for it ends, and trying again names no cost it doesn't have",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const lost = (unsent: boolean) => Stream.fail(new NoAnswer("unreachable", undefined, unsent));
      const ids = ["a", "b"];
      for (const id of ids) {
        yield* h.video(id);
        yield* h.captions(id, ["x", "y"]);
      }
      h.ai.picked = claude;
      /** How often it is asked for "a", and how that ends, where the first time ends as `first`. */
      const once = (to: string, costs: boolean, first: Stream.Stream<string, NoAnswer>) =>
        Effect.gen(function* () {
          h.ai.costs = costs;
          h.ai.asked.length = 0;
          h.ai.answers = (about) => (h.ai.asked.length === 1 ? first : obeys()(about));
          yield* h.translate(["a"], to);
          yield* h.until(() => h.ai.asked.length === 1);
          yield* TestClock.adjust("1 minute");
          yield* h.until(() =>
            [undefined, "unwritten"].includes(h.work("a", to)?.["state"] as string),
          );
          return [h.ai.asked.length, h.work("a", to)?.["ai"]];
        });
      expect(yield* once("de", true, lost(true))).toEqual([2, undefined]);
      expect(yield* once("fr", false, lost(false))).toEqual([2, undefined]);
      expect(yield* once("es", true, lost(false))).toEqual([1, "unreachable"]);
      const said = Stream.concat(Stream.make("1| AI x\n"), lost(false));
      expect(yield* once("it", false, said)).toEqual([1, "unreachable"]);

      h.ai.asked.length = 0;
      h.ai.seen = false;
      h.ai.answers = () => lost(true);
      yield* h.translate(ids, "pl");
      yield* h.until(() => h.ai.asked.length === 1);
      yield* TestClock.adjust("1 minute");
      yield* h.until(() => h.work("b", "pl")?.["state"] === "unwritten");
      expect(h.ai.asked).toHaveLength(2);
      for (const id of ids) expect(h.work(id, "pl")).toMatchObject({ ai: "unreachable" });
      const again = (yield* h.texts.again(undefined, by, false)) as Obj;
      expect(again).toMatchObject({ code: "texts_unconfirmed" });
      expect(again.params.size.ai).not.toHaveProperty("costs");
    }),
);

it.effect(
  "texts that weren't written can be asked for again after the drive was full as they were, and stay counted meanwhile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids = ["silent a", "silent b"];
      for (const id of ids) yield* h.video(id, { language: "en" });
      yield* h.make(ids, { fromSound: true });
      const unwritten = h.until(() => ids.every((id) => h.why(id) === "no_sound"));
      yield* unwritten;
      const counted = yield* h.texts.figure;

      yield* h.sql`CREATE TRIGGER no_room BEFORE INSERT ON text_work
        BEGIN SELECT raise(ABORT, 'full'); END`;
      const again = h.texts.again(undefined, by, false);
      expect((yield* Effect.exit(again))._tag).toBe("Failure");
      expect(yield* h.texts.figure).toEqual(counted);
      yield* h.sql`DROP TRIGGER no_room`;
      expect(yield* again).toMatchObject({ _tag: "changed" });
      yield* unwritten;
      expect(yield* h.texts.figure).toEqual(counted);
    }),
);

it.effect(
  "an AI agent has Arroxy's own translator translate, and no AI of the person's: not by asking, asking again, nor as the person picks one before its turn comes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const agent = { ...by, agent: true };
      const onlyAPerson = { _tag: "skipped", code: "person_only" };
      for (const id of ["a", "b"]) {
        yield* h.video(id);
        yield* h.captions(id, ["one", "two"]);
      }
      h.ai.answers = obeys();
      expect(yield* h.translate(["a"], "de", false, agent)).toMatchObject({ _tag: "changed" });
      yield* h.until(() => h.translating.on);
      h.ai.picked = claude;
      yield* h.write(2);
      yield* h.until(() => h.work("a", "de") === undefined);
      expect((yield* h.under("a", "de")).map((l) => l[2])).toEqual(["de one", "de two"]);

      h.ai.answers = () => Stream.fail(new NoAnswer("limit"));
      yield* h.translate(["a"], "fr");
      yield* h.until(() => h.work("a", "fr")?.["ai"] === "limit");
      h.ai.answers = obeys();
      h.ai.asked.length = 0;
      expect(yield* h.texts.again(true, agent, false)).toMatchObject(onlyAPerson);
      expect(yield* h.translate(["b"], "de", false, agent)).toMatchObject(onlyAPerson);
      expect(h.ai.asked).toEqual([]);
      yield* h.translate(["b"], "de");
      yield* h.until(() => h.work("b", "de") === undefined);
      expect((yield* h.under("b", "de")).map((l) => l[2])).toEqual(["AI one", "AI two"]);

      // Asked again beside a transcript, which it may start, the translation stays told of.
      const limit = yield* Deferred.make<void>();
      h.ai.answers = () =>
        Stream.unwrap(Effect.as(Deferred.await(limit), Stream.fail(new NoAnswer("limit"))));
      yield* h.translate(["b"], "fr");
      yield* h.video("silent", { language: "en" });
      yield* h.make(["silent"], { fromSound: true });
      yield* Deferred.succeed(limit, undefined);
      yield* h.until(() => h.why("silent") === "no_sound");
      expect(yield* h.texts.again(true, agent, false)).toMatchObject({
        _tag: "changed",
        left: [{ code: "person_only" }],
      });
      yield* h.until(() => h.why("silent") === "no_sound");
      expect(h.texts.unwritten().map((i) => i.id)).toEqual(expect.arrayContaining(["b", "silent"]));
    }),
);

it.effect(
  "Sleep when done waits for no text that only a person moves on, nor for a translation of it, and leaves a site's answer to the asking itself",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const id of ["a", "b"]) yield* h.video(id);
      yield* h.make(["a"], { fromSound: true });
      yield* h.until(() => h.state("a") === "language_needed");
      yield* h.translate(["a"], "fr");
      expect(h.texts.busy()).toBe(false);
      expect(yield* h.texts.figure).toMatchObject({ held: true });

      yield* h.make(["b"]);
      yield* h.until(() => h.asks.length === 1 && h.state("b") === "asking_site");
      yield* h.translate(["b"], "fr");
      expect(h.texts.busy()).toBe(false);
      expect(yield* h.texts.figure).not.toHaveProperty("held");
      h.gate.guess = yield* Deferred.make<void>();
      h.gate.guessing = yield* Deferred.make<void>();
      yield* h.answer("b", "no_captions");
      expect(h.texts.busy()).toBe(true);
      yield* Deferred.await(h.gate.guessing);
      expect(h.texts.busy()).toBe(true);

      for (const id of ["c", "d"]) yield* h.video(id, { site: "other" });
      h.site.paused = true;
      yield* h.make(["c", "d"]);
      yield* h.until(() => h.state("c") === "paused");
      yield* h.translate(["c"], "fr");
      yield* Deferred.succeed(h.gate.guess, undefined);
      yield* h.until(() => h.state("b") === "language_needed");
      expect(h.texts.busy()).toBe(false);
      expect(yield* h.texts.figure).toMatchObject({ held: true });
    }),
);

it.effect(
  "whoever waits for a file's texts is told that a person is needed, also while its translation waits for that text",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.video("a");
      yield* h.make(["a"], { fromSound: true });
      yield* h.until(() => h.state("a") === "language_needed");
      yield* h.translate(["a"], "fr");
      expect(yield* h.texts.settled(file("a"), undefined)).toEqual({ settled: true, held: true });
    }),
);

// Models (ARCHITECTURE.md, Texts and answers): gets, checks, renews and
// removes the models that make and translate transcripts on this computer, and
// says how well each knows a language.
//
// What callers rely on:
// - What a model is good for, and its files with their sizes and checksums, come
//   from the signed list Arroxy gets its tools by, under `models`, so a better
//   measurement needs no release.
// - `ready` gets what is missing first, and its files stay in place until what
//   it gave is let go: a newer version replaces them at their next use.
// - A fetch goes on from the bytes it has, after a break, a Stop or a restart,
//   and none begins on a drive it would leave with less than `SPARE`.
// - A file is there only whole and checked: it gets its name last, and its name
//   holds its hash (manifest.ts, `ListedModel`), so what is on the disk is read
//   from the names alone, and no table holds it:
//
//     <models>/<model>/<name>      a file, as the engine reads it
//     <models>/.partial/<name>     a fetch in progress
//
// - Languages may share a file, as English, Russian and Ukrainian do in
//   tinyasr: they come together and go together (`with`).

import * as path from "node:path";
import { Deferred, Effect, type Scope, Semaphore } from "effect";
import type { SqlError as Sql } from "effect/sql";
import { type ModelNeeds, servedBy } from "@arroxy/engine/modelFiles";
import { tinyasrFiles } from "@arroxy/engine-tinyasr/tinyasr";
import { tinytranslateFiles } from "@arroxy/engine-tinytranslate/tinytranslate";
import type { ListedModel, Manifest } from "@arroxy/manifest/manifest";
import { diskFailure, isNoRoom, sizeOf } from "./checked-file.ts";
import { dataFolderFiles as files } from "./files.ts";
import type { Progress } from "./model.ts";
import { type Did, noneById, type Offered, type Owned, type OwnedRecords } from "./owned.ts";
import type { PartDeps } from "./parts.ts";
import { type Micros, now } from "./time.ts";
import type { Tools } from "./tools.ts";

type SqlError = Sql.SqlError;
type Obj = { readonly [k: string]: unknown };

export type Does = "speech" | "translation";
/** For speech, the language spoken; for a translation, from and into which. */
export interface Tongues {
  readonly language: string;
  readonly to?: string;
}
/** Why a model couldn't be got: a code of the catalog (codes.ts, `TextReason`). */
export interface ModelFailure {
  readonly code: string;
  readonly params: object;
}
export type ModelReadied =
  /** What an engine takes: `folder` holds each file `needs` names for what was asked. */
  | {
      readonly _tag: "ready";
      readonly model: string;
      readonly needs: ModelNeeds;
      readonly folder: string;
    }
  /** No model on this computer knows the language. */
  | { readonly _tag: "none" }
  /** A person stopped the fetch. */
  | { readonly _tag: "stopped" }
  | { readonly _tag: "failed"; readonly failure: ModelFailure };
export interface Models {
  /** The `text_model` records. */
  readonly records: OwnedRecords;
  /** How well the best model for it knows it; `none` where no model does. */
  readonly knows: (does: Does, of: Tongues) => Effect.Effect<"good" | "weak" | "none", SqlError>;
  /**
   * The model for it with its files, got first where they aren't here; `guess`:
   * what tells which language is spoken.
   */
  readonly ready: (
    does: Does,
    of: Tongues | "guess",
  ) => Effect.Effect<ModelReadied, SqlError, Scope.Scope>;
  /** Whether `ready` would have nothing to get for it; from memory. */
  readonly here: (does: Does, of: Tongues | "guess") => boolean;
  /** Which of its languages the best model for it takes `of.language` as; from memory. */
  readonly languageOf: (does: Does, of: Tongues) => string | undefined;
}

/** Where Host sets up no tools, and so no models: none knows any language. */
export const noModels: Models = {
  records: noneById("text_model"),
  knows: () => Effect.succeed("none"),
  ready: () => Effect.succeed({ _tag: "none" }),
  here: () => true,
  languageOf: () => undefined,
};

/**
 * Which files a model's engine needs: for a language, a pair, or a guess; a
 * translator's for a language alone are those of both ways.  Undefined where it
 * lacks one.
 */
export type EngineFiles = (
  needs: ModelNeeds,
  of: Tongues | "guess",
) => ReadonlyArray<string> | undefined;
/** The engines this Arroxy runs, by their models' ids; a listed model with none here isn't shown. */
export const textEngines: { readonly [model: string]: EngineFiles } = {
  tinyasr: (needs, of) => tinyasrFiles(needs, of === "guess" ? undefined : of.language),
  tinytranslate: (needs, of) =>
    of === "guess" ? undefined : tinytranslateFiles(needs, of.language, of.to ?? of.language),
};

/**
 * What a drive keeps free whatever is got, or made, for a text: Arroxy's
 * database, the person's downloads and the system need it more.
 */
export const SPARE = 500_000_000;
// How long a fetch the network cut waits before each further try; one that
// brought more bytes than any before it begins them anew.
const WAITS = ["5 seconds", "30 seconds"] as const;
// How often at most a fetch's progress is told, in µs.
const TOLD_EVERY: Micros = 300_000;

export interface ModelsDeps {
  readonly folder: string; // <data>/models
  /** The list in force's models, and what fetches their files (tools.ts). */
  readonly listed: Tools["models"];
  readonly fetch: Tools["fetchModelFile"];
  /** The bytes free where a folder is; none where nothing says. */
  readonly room: (folder: string) => Effect.Effect<number | undefined>;
  /** A model's record changed; `progress`: only how far a fetch is. */
  readonly changed: (id: string, progress?: true) => Effect.Effect<void>;
}

type Trouble =
  | { readonly _tag: "stopped" }
  | { readonly _tag: "failed"; readonly failure: ModelFailure };
const failed = (code: string, params: object): Trouble => ({
  _tag: "failed",
  failure: { code, params },
});

// A model as listed, by what its languages take, worked out once for each list.
interface Known {
  readonly id: string;
  readonly model: ListedModel;
  readonly files: EngineFiles;
  readonly languages: ReadonlyArray<KnownLanguage>;
}
interface KnownLanguage {
  readonly language: string;
  readonly names: ReadonlyArray<string>; // all it takes, a translator's both ways
  // Each set that is enough to use it: a translator's, into it or from it.
  readonly ways: ReadonlyArray<ReadonlyArray<string>>;
  readonly with: ReadonlyArray<string>; // the other languages of the same files
}
const knownOf = (id: string, model: ListedModel, files: EngineFiles): Known => {
  const all = Object.keys(model.marks).flatMap((language) => {
    const names = files(model.needs, { language });
    return names === undefined ? [] : [{ language, names: [...new Set(names)] }];
  });
  const languages = all.map(({ language, names }) => {
    const mine = new Set(names);
    const other = all.find((o) => o.language !== language)?.language;
    // Of a pair's files, those that are this language's or every language's.
    const way = (of: Tongues) => (files(model.needs, of) ?? []).filter((f) => mine.has(f));
    return {
      language,
      names,
      ways:
        model.does === "speech" || other === undefined
          ? [names]
          : [way({ language, to: other }), way({ language: other, to: language })],
      with: all
        .filter((o) => o.language !== language && o.names.join() === names.join())
        .map((o) => o.language),
    };
  });
  return { id, model, files, languages };
};

/** Models over `deps`, fetching for as long as the scope lasts. */
export const modelsOver = (deps: ModelsDeps): Effect.Effect<Models, never, Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const partials = path.join(deps.folder, ".partial");

    let from: Manifest["models"];
    let known: ReadonlyArray<Known> = [];
    const models = () => {
      const list = deps.listed();
      if (list !== from) {
        from = list;
        known = Object.entries(list).flatMap(([id, m]) =>
          Object.hasOwn(textEngines, id) ? [knownOf(id, m, textEngines[id]!)] : [],
        );
      }
      return known;
    };
    const byId = (id: string) => models().find((k) => k.id === id);

    // ---- The files.  All that is known of one is in its entry: what others
    // read of it changes with no wait between, and its bytes only under its lock.

    interface Entry {
      readonly id: string;
      readonly name: string;
      readonly path: string;
      readonly partial: string;
      readonly lock: Semaphore.Semaphore;
      onDisk: number; // its bytes under its name, 0 while it isn't there
      have: number; // the bytes a fetch, over or going on, has brought of it
      holders: number; // how many read it
      leaving: boolean; // to be deleted once nobody holds it
    }
    const all = new Map<string, Entry>(); // by path
    const entryOf = (id: string, name: string): Entry => {
      const p = path.join(deps.folder, id, name);
      let e = all.get(p);
      if (e === undefined) {
        const partial = path.join(partials, name);
        const lock = Semaphore.makeUnsafe(1);
        e = { id, name, path: p, partial, lock, onDisk: 0, have: 0, holders: 0, leaving: false };
        all.set(p, e);
      }
      return e;
    };
    const entriesOf = (id: string) => [...all.values()].filter((e) => e.id === id);
    const isThere = (e: Entry) => e.onDisk > 0 && !e.leaving;
    const has = (id: string) => (name: string) => isThere(entryOf(id, name));
    const isHere = (k: Known, l: KnownLanguage) => l.ways.some((w) => w.every(has(k.id)));

    const remove = (p: string) =>
      Effect.as(files.remove(p), true).pipe(
        Effect.catch((e) =>
          Effect.as(Effect.logWarning("a model's file wasn't deleted", e), false),
        ),
      );
    // Deletes those leaving that nobody holds.  One whose delete the disk refuses
    // is there again, to be seen and removed; one whose lock is taken is wanted
    // again, or being deleted already.
    const sweep = (entries: ReadonlyArray<Entry>) =>
      Effect.forEach(
        entries.filter((e) => e.leaving),
        (e) =>
          e.lock.withPermitsIfAvailable(1)(
            Effect.gen(function* () {
              if (!e.leaving || e.holders > 0) return;
              const gone = yield* remove(e.path);
              if (gone) e.onDisk = 0;
              if (yield* remove(e.partial)) e.have = 0;
              e.leaving = false;
              if (!gone) yield* deps.changed(e.id);
            }),
          ),
        { discard: true },
      );
    const letGo = (entries: ReadonlyArray<Entry>) =>
      Effect.uninterruptible(
        Effect.suspend(() => {
          for (const e of entries) e.leaving = true;
          return sweep(entries);
        }),
      );

    // A folder that can't be read has nothing: what is asked for is fetched
    // again, and a write there says what is wrong.
    const listing = (dir: string) => Effect.orElseSucceed(files.entries(dir), () => []);
    for (const f of yield* listing(partials)) {
      const id = Object.entries(deps.listed()).find(([, m]) => Object.hasOwn(m.files, f.name))?.[0];
      const partial = path.join(partials, f.name);
      if (id === undefined) yield* remove(partial);
      else entryOf(id, f.name).have = yield* sizeOf(partial);
    }
    for (const dir of yield* listing(deps.folder)) {
      if (!dir.dir || dir.name === ".partial") continue;
      for (const f of yield* listing(path.join(deps.folder, dir.name))) {
        const e = entryOf(dir.name, f.name);
        // Its size is all that is looked at: a file gets its name only once it
        // was checked.
        const size = yield* sizeOf(e.path);
        const listed = deps.listed()[dir.name]?.files[f.name];
        if (f.file && size > 0 && (listed === undefined || listed.size === size)) e.onDisk = size;
        else yield* remove(e.path);
      }
    }

    // ---- Getting them.

    interface Request {
      readonly id: string;
      readonly languages: ReadonlyArray<string>;
      readonly needs: ReadonlyArray<Entry>; // what is there already among them
      readonly missing: ReadonlyMap<Entry, number>; // each with its listed size
      readonly stop: Deferred.Deferred<never, Trouble>;
      readonly over: Deferred.Deferred<void>;
    }
    const requests = new Set<Request>();
    const failures = new Map<string, ModelFailure>(); // by `<model> <language>`
    const failureKey = (id: string, language: string) => `${id} ${language}`;
    const line = Semaphore.makeUnsafe(1);

    type Failed = Effect.Error<ReturnType<Tools["fetchModelFile"]>>;
    const troubleOf = (model: string, need: number, f: Failed): Trouble =>
      f._tag === "route"
        ? failed(f.hold.code, f.hold.params)
        : f._tag === "network"
          ? failed(f.answered ? "tool_retry" : "no_connection", { tool: model })
          : f._tag === "check"
            ? failed("tool_check_failed", { tool: model })
            : isNoRoom(f)
              ? failed("folder_full", { path: deps.folder, need })
              : failed("drive_failed", { path: deps.folder, output: f.reason });

    // Tries again after a cut, until tries bring nothing more.
    const patiently = (e: Entry, fetch: Effect.Effect<void, Failed>) => {
      let most = e.have;
      let tries = 0;
      const attempt: Effect.Effect<void, Failed> = Effect.catch(fetch, (f) =>
        Effect.gen(function* () {
          if (f._tag !== "network") return yield* Effect.fail(f);
          const held = yield* sizeOf(e.partial);
          if (held > most) {
            most = held;
            tries = 0;
          }
          const wait = WAITS[tries++];
          if (wait === undefined) return yield* Effect.fail(f);
          yield* Effect.sleep(wait);
          return yield* attempt;
        }),
      );
      return attempt;
    };
    // Puts a file in its place, going on from what is there of it.
    const bring = (k: Known, e: Entry) =>
      Effect.gen(function* () {
        // Where it was taken off while something read it, it is wanted again.
        e.leaving = false;
        if (e.onDisk > 0) return;
        const file = k.model.files[e.name]!;
        let told: Micros = 0;
        const have = (bytes: number) =>
          Effect.flatMap(now, (at) => {
            e.have = bytes;
            if (at - told < TOLD_EVERY) return Effect.void;
            told = at;
            return deps.changed(e.id, true);
          });
        yield* patiently(e, deps.fetch(e.name, file, e.partial, have)).pipe(
          // A drive that filled up meanwhile gets its room back.
          Effect.tapError((f) => (isNoRoom(f) ? remove(e.partial) : Effect.void)),
          Effect.ensuring(Effect.map(sizeOf(e.partial), (bytes) => void (e.have = bytes))),
        );
        const io = <A>(x: Effect.Effect<A, unknown>) => Effect.mapError(x, diskFailure);
        yield* io(files.mkdir(path.dirname(e.path)));
        yield* Effect.uninterruptible(
          Effect.map(io(files.rename(e.partial, e.path)), () => {
            e.onDisk = file.size;
            e.have = 0;
          }),
        );
      }).pipe(e.lock.withPermits(1));

    // Every file of `names` in its place, for the sake of `languages`, which
    // are all that share them.  One request at a time, so the room it finds is
    // its own; one that waited for the same files finds them there.
    const get = (k: Known, languages: ReadonlyArray<string>, names: ReadonlyArray<string>) =>
      Effect.gen(function* (): Effect.gen.Return<void, Trouble> {
        const needs = names.map((n) => entryOf(k.id, n));
        // One taken off while something reads it is wanted again, and needs no line.
        let back = false;
        for (const e of needs)
          if (e.leaving)
            yield* e.lock.withPermits(1)(
              Effect.sync(() => {
                if (e.onDisk === 0) return;
                e.leaving = false;
                back = true;
              }),
            );
        const missing = needs.filter((e) => !isThere(e));
        if (missing.length === 0) return back ? yield* deps.changed(k.id) : undefined;
        const request: Request = {
          id: k.id,
          languages,
          needs,
          missing: new Map(missing.map((e) => [e, k.model.files[e.name]!.size])),
          stop: Deferred.makeUnsafe(),
          over: Deferred.makeUnsafe(),
        };
        const fetching = Effect.gen(function* () {
          const need = [...request.missing].reduce(
            (sum, [e, size]) => sum + (e.onDisk > 0 ? 0 : size - e.have),
            SPARE,
          );
          yield* Effect.gen(function* () {
            yield* Effect.mapError(files.mkdir(partials), diskFailure);
            // Another request may have got them all, and then none needs room.
            if (need > SPARE && ((yield* deps.room(deps.folder)) ?? Infinity) < need)
              return yield* Effect.fail(diskFailure("ENOSPC"));
            for (const e of missing) yield* bring(k, e);
          }).pipe(Effect.mapError((f) => troubleOf(k.model.name, need, f)));
          // What only an older list named has its newer files now.
          const listed = deps.listed()[k.id]?.files ?? {};
          yield* letGo(entriesOf(k.id).filter((e) => isThere(e) && !Object.hasOwn(listed, e.name)));
        });
        yield* Effect.acquireUseRelease(
          Effect.suspend(() => {
            requests.add(request);
            for (const l of languages) failures.delete(failureKey(k.id, l));
            return deps.changed(k.id);
          }),
          () =>
            line
              .withPermits(1)(fetching)
              .pipe(
                Effect.raceFirst(Deferred.await(request.stop)),
                Effect.tapError((t) =>
                  Effect.sync(() => {
                    if (t._tag === "failed")
                      for (const l of languages) failures.set(failureKey(k.id, l), t.failure);
                  }),
                ),
              ),
          () =>
            Effect.suspend(() => {
              requests.delete(request);
              return Effect.andThen(deps.changed(k.id), Deferred.succeed(request.over, undefined));
            }),
        );
      });

    // ---- Which model, for what.

    const served = (k: Known, tag: string) =>
      servedBy(
        tag,
        k.languages.map((l) => l.language),
      );
    // The best for it: a good one before a weak one, else the first listed.
    const best = (does: Does, of: Tongues) => {
      const rated = models().flatMap((k) => {
        const [language, to] = [served(k, of.language), of.to && served(k, of.to)];
        const speaks = k.model.does === does && language !== undefined;
        if (!speaks || (does === "translation" && !to)) return [];
        const mark = k.model.marks[to || language]!.mark;
        const languages = to ? [language, to] : [language];
        return [{ k, mark, languages }];
      });
      return rated.find((r) => r.mark === "good") ?? rated[0];
    };

    // The model for it, and the files it takes; undefined where none knows it.
    const picked = (does: Does, of: Tongues | "guess") => {
      const found =
        of === "guess"
          ? models()
              .map((k) => ({ k, languages: [] as ReadonlyArray<string> }))
              .find(({ k }) => k.model.does === does && k.files(k.model.needs, of) !== undefined)
          : best(does, of);
      const names = found && found.k.files(found.k.model.needs, of);
      return found && names && { k: found.k, languages: found.languages, names };
    };
    const ready = (does: Does, of: Tongues | "guess") =>
      Effect.gen(function* (): Effect.gen.Return<ModelReadied, never, Scope.Scope> {
        const found = picked(does, of);
        if (found === undefined) return { _tag: "none" };
        const { k, languages, names } = found;
        const entries = [...new Set(names)].map((n) => entryOf(k.id, n));
        // Held before they are looked at, so none goes between the two.
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            for (const e of entries) e.holders++;
          }),
          () =>
            Effect.suspend(() => {
              for (const e of entries) e.holders--;
              return sweep(entries);
            }),
        );
        const both = k.languages.filter((l) => languages.includes(l.language));
        return yield* get(
          k,
          both.flatMap((l) => [l.language, ...l.with]),
          entries.map((e) => e.name),
        ).pipe(
          Effect.as<ModelReadied>({
            _tag: "ready",
            model: k.model.name,
            needs: k.model.needs,
            folder: path.join(deps.folder, k.id),
          }),
          Effect.catch((t) => Effect.succeed<ModelReadied>(t)),
        );
      });

    // ---- Records.

    const recordOf = (k: Known): Owned => {
      const bytes = (names: Iterable<string>, of: (name: string) => boolean) => {
        let sum = 0;
        for (const n of names) if (of(n)) sum += k.model.files[n]!.size;
        return sum;
      };
      const mine = [...requests].filter((r) => r.id === k.id);
      const getting = new Set(mine.flatMap((r) => r.languages));
      const languages = k.languages.map((l) => {
        const present = isHere(k, l);
        const failure = failures.get(failureKey(k.id, l.language));
        const state = present
          ? "here"
          : getting.has(l.language)
            ? "getting"
            : failure === undefined
              ? "not_here"
              : "failed";
        return {
          language: l.language,
          ...k.model.marks[l.language]!,
          state,
          size: bytes(l.names, (n) => has(k.id)(n) === present),
          ...(l.with.length === 0 ? {} : { with: l.with }),
          ...(state === "failed" ? { failure } : {}),
        };
      });
      // By the requests' own files: a newer list may name others.
      const wanted = new Map(mine.flatMap((r) => [...r.missing]));
      const sum = (of: Iterable<number>) => [...of].reduce((a, b) => a + b, 0);
      const progress: Progress | undefined =
        wanted.size === 0
          ? undefined
          : {
              done: sum([...wanted].map(([e, size]) => (isThere(e) ? size : e.have))),
              total: sum(wanted.values()),
              unit: "bytes",
            };
      const disk = sum(entriesOf(k.id).map((e) => (e.leaving ? 0 : e.onDisk + e.have)));
      const actions: ReadonlyArray<Offered> = [
        ...(mine.length > 0 ? [{ code: "stop_model", patch: { stop: {} } } as const] : []),
        ...(languages.some((l) => l.state === "not_here" || l.state === "failed")
          ? [
              {
                code: "get_model",
                patch: { get: { language: "" } },
                slots: [{ at: ["get", "language"], need: "language" }],
              } as const,
            ]
          : []),
        ...(disk > 0 ? [{ code: "remove_model", patch: { remove: {} } } as const] : []),
      ];
      const { does, name, by, licence, measured } = k.model;
      return {
        message: name,
        fields: {
          does,
          by,
          licence,
          ...(measured === undefined ? {} : { measured }),
          languages,
          size: disk,
          ...(progress === undefined ? {} : { progress }),
        },
        actions,
      };
    };

    // The languages a write names, with those their files bring along: all where
    // it names none, and none for one the model lacks.
    const named = (k: Known, { language }: Obj) => {
      if (typeof language !== "string") return k.languages;
      const tag = served(k, language);
      return k.languages.filter(
        (l) => tag !== undefined && (l.language === tag || l.with.includes(tag)),
      );
    };
    const changedAs = (...fields: ReadonlyArray<string>): Did => ({ _tag: "changed", fields });
    const write = (key: string | undefined, patch: Obj, dryRun: boolean): Effect.Effect<Did> =>
      Effect.suspend((): Effect.Effect<Did> => {
        const k = key === undefined ? undefined : byId(key);
        const unchanged: Did = { _tag: "unchanged" };
        if (k === undefined) return Effect.succeed(unchanged);
        const { get: getting, stop, remove: removing } = patch as { readonly [w: string]: Obj };
        if (getting !== undefined) {
          const wanted = named(k, getting);
          if (wanted.length === 0)
            return Effect.succeed({
              _tag: "skipped",
              code: "no_text_from",
              params: { why: "no_model" },
            });
          const names = [...new Set(wanted.flatMap((l) => l.names))];
          if (names.every(has(k.id))) return Effect.succeed(unchanged);
          return Effect.as(
            dryRun
              ? Effect.void
              : Effect.forkIn(
                  Effect.ignore(
                    get(
                      k,
                      wanted.map((l) => l.language),
                      names,
                    ),
                  ),
                  scope,
                  { startImmediately: true },
                ),
            changedAs("languages", "progress"),
          );
        }
        if (stop !== undefined) {
          const of = new Set(named(k, stop).map((l) => l.language));
          const stopped = [...requests].filter(
            (r) =>
              r.id === k.id &&
              (stop["language"] === undefined || r.languages.some((l) => of.has(l))),
          );
          if (stopped.length === 0) return Effect.succeed(unchanged);
          return Effect.as(
            dryRun
              ? Effect.void
              : // Answers once they have ended, so what a Remove after it finds is let go.
                Effect.forEach(
                  stopped,
                  (r) =>
                    Effect.andThen(
                      Deferred.fail(r.stop, { _tag: "stopped" }),
                      Deferred.await(r.over),
                    ),
                  { concurrency: "unbounded", discard: true },
                ),
            changedAs("languages", "progress"),
          );
        }
        if (removing !== undefined) {
          const going = named(k, removing);
          const stay = k.languages.filter((l) => !going.includes(l) && isHere(k, l));
          // What another language that is here needs, or a fetch going on, stays.
          const kept = new Set([
            ...stay.flatMap((l) => l.names.map((n) => entryOf(k.id, n))),
            ...[...requests].flatMap((r) => r.needs),
          ]);
          const mine = going.flatMap((l) => l.names.map((n) => entryOf(k.id, n)));
          // With the last language goes all of it, what belongs to none and an older list's included.
          const gone = (stay.length === 0 ? entriesOf(k.id) : [...new Set(mine)]).filter(
            (e) => !kept.has(e) && !e.leaving && e.onDisk + e.have > 0,
          );
          // A failure to get one says nothing once it was removed.
          const forgotten = going
            .map((l) => failureKey(k.id, l.language))
            .filter((f) => failures.has(f));
          if (gone.length + forgotten.length === 0) return Effect.succeed(unchanged);
          if (!dryRun) for (const f of forgotten) failures.delete(f);
          return Effect.as(
            dryRun ? Effect.void : Effect.andThen(letGo(gone), deps.changed(k.id)),
            changedAs("languages", "size"),
          );
        }
        return Effect.succeed(unchanged);
      });

    return {
      records: {
        keyOf: (ref) => String(ref["id"]),
        refOf: (id) => ({ _tag: "text_model", id }),
        record: (key) =>
          Effect.sync(() => {
            const k = byId(key);
            return k === undefined ? undefined : recordOf(k);
          }),
        keys: (where) =>
          Effect.sync(() => {
            const does = where["does"] as ReadonlyArray<string> | undefined;
            return models()
              .filter((k) => does === undefined || does.includes(k.model.does))
              .map((k) => k.id);
          }),
        write: (key, patch, _by, dryRun) => write(key, patch, dryRun),
      },
      knows: (does, of) => Effect.sync(() => best(does, of)?.mark ?? "none"),
      here: (does, of) => {
        const found = picked(does, of);
        return found === undefined || found.names.every(has(found.k.id));
      },
      languageOf: (does, of) => best(does, of)?.languages[0],
      ready,
    };
  });

/** Made once, for as long as the core runs (parts.ts). */
export const makeModels = ({
  host,
  hub,
  dataFolder,
}: PartDeps): Effect.Effect<Models, never, Scope.Scope> =>
  Effect.gen(function* () {
    if (host.listedModels === undefined) return noModels;
    const changed: ModelsDeps["changed"] = (id, progress) =>
      hub.publish({ type: "text_model", key: id, ...(progress && { progress }) });
    const { onChange, ...listed } = host.listedModels;
    // Those of the list before too, so one no longer listed leaves the page.
    let before = Object.keys(listed.listed());
    yield* onChange(
      Effect.suspend(() => {
        const ids = new Set([...before, ...Object.keys(listed.listed())]);
        before = Object.keys(listed.listed());
        return Effect.forEach(ids, (id) => changed(id), { discard: true });
      }),
    );
    return yield* modelsOver({ ...listed, folder: path.join(dataFolder, "models"), changed });
  });

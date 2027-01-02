// Models over a list the test makes and a fetch it plays: what is asked for,
// what is on the disk afterwards, and what a person is told.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Queue, Scope } from "effect";
import { TestClock } from "effect/testing";
import type { ListedModel } from "@arroxy/manifest/manifest";
import { modelFileName } from "@arroxy/manifest/manifest";
import { tempFolder } from "@arroxy/dev/temp";
import type { FileFailure } from "../src/checked-file.ts";
import { modelsOver, type Models, type ModelsDeps } from "../src/models.ts";
import type { Owned } from "../src/owned.ts";

// The bytes a host serves by the files' names, as the author names them; `v`,
// another version's.
const bytesOf = (name: string, v = "") => Buffer.from(`${name}${v} `.repeat(50));
const listedAs = (name: string, v = "") => {
  const bytes = bytesOf(name, v);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  return { name: modelFileName(name, sha256), file: { sha256, size: bytes.length }, bytes };
};
const said = { by: "Someone", licence: "Apache-2.0" };

// The two models as pins.json shapes them: one speech file for three
// languages, one for German; a translator with a pack and two halves a language.
const speech = (v = ""): ListedModel => {
  const [many, de, quiet, guesser] = ["many.gz", "de.gz", "quiet.gz", "guesser.gz"].map((n) =>
    listedAs(n, v),
  ) as [Listed, Listed, Listed, Listed];
  const hear = (l: Listed) => ({ pack: l.name, silence: quiet.name });
  return {
    ...said,
    does: "speech",
    name: "tinyasr",
    marks: {
      en: { mark: "good", wrong: 8 },
      ru: { mark: "good", wrong: 5 },
      uk: { mark: "good", wrong: 7 },
      de: { mark: "weak", wrong: 20 },
    },
    needs: {
      hear: { en: hear(many), ru: hear(many), uk: hear(many), de: hear(de) },
      guess: { "*": { guesser: guesser.name, silence: quiet.name } },
    },
    files: Object.fromEntries([many, de, quiet, guesser].map((l) => [l.name, l.file])),
  };
};
type Listed = ReturnType<typeof listedAs>;
const translator = (): ListedModel => {
  const core = listedAs("core.gz");
  const all = ["en", "ru", "ja"].map((l) => ({
    l,
    is: listedAs(`${l}.gz`),
    in: listedAs(`${l}_in.gz`),
    out: listedAs(`${l}_out.gz`),
  }));
  return {
    ...said,
    does: "translation",
    name: "tinytranslate",
    marks: { en: { mark: "good" }, ru: { mark: "good" }, ja: { mark: "weak" } },
    needs: {
      any: { "*": { core: core.name } },
      from: Object.fromEntries(all.map((x) => [x.l, { from: x.is.name, from_in: x.in.name }])),
      to: Object.fromEntries(all.map((x) => [x.l, { to: x.is.name, to_out: x.out.name }])),
    },
    files: Object.fromEntries(
      [core, ...all.flatMap((x) => [x.is, x.in, x.out])].map((l) => [l.name, l.file]),
    ),
  };
};
const both = () => ({ tinyasr: speech(), tinytranslate: translator() });

// Models in a folder of its own, over a fetch that writes what `serve` gives a
// name; `asked`: the names fetched, as the author spells them.
const open = (
  over: Partial<ModelsDeps> & { readonly serve?: ModelsDeps["fetch"] } = {},
  folder = tempFolder("models"),
) =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    const changes = yield* Queue.unbounded<string>();
    const plain = (name: string) => name.replace(/\.[0-9a-f]{8}/, "");
    const models = yield* modelsOver({
      folder,
      listed: both,
      room: () => Effect.succeed(undefined),
      changed: (id) => Effect.asVoid(Queue.offer(changes, id)),
      ...over,
      fetch: (name, file, partial, onBytes) =>
        Effect.gen(function* () {
          asked.push(plain(name));
          if (over.serve !== undefined) return yield* over.serve(name, file, partial, onBytes);
          const bytes = ["", " v2"]
            .map((v) => bytesOf(plain(name), v.trim()))
            .find((b) => crypto.createHash("sha256").update(b).digest("hex") === file.sha256)!;
          fs.writeFileSync(partial, bytes);
          yield* onBytes(bytes.length);
        }),
    });
    const onDisk = () =>
      ["tinyasr", "tinytranslate"]
        .flatMap((m) =>
          fs.existsSync(path.join(folder, m)) ? fs.readdirSync(path.join(folder, m)) : [],
        )
        .map(plain)
        .sort();
    return { models, folder, asked, onDisk, changes };
  });
const record = (m: Models, id: string) =>
  Effect.map(m.records.record(id, true), (r) => r as Owned & { fields: { [k: string]: any } });
const states = (r: Owned) =>
  Object.fromEntries(
    (r.fields["languages"] as ReadonlyArray<{ language: string; state: string }>).map((l) => [
      l.language,
      l.state,
    ]),
  );
const person = { session: "s", client: "renderer", agent: false, here: true };
const write = (m: Models, id: string, patch: object) =>
  m.records.write(id, patch as never, person, false);
// The record once a change has made it `ok`.
const until = (m: Models, changes: Queue.Queue<string>, id: string, ok: (r: Owned) => boolean) =>
  Effect.gen(function* () {
    for (;;) {
      const r = yield* record(m, id);
      if (ok(r)) return r;
      yield* Queue.take(changes);
    }
  });

it.effect("gets only what a language takes, once, and hands out the folder that holds it", () =>
  Effect.gen(function* () {
    const { models, folder, asked } = yield* open();
    const first = yield* models.ready("speech", { language: "uk-UA" });
    expect(first).toMatchObject({ _tag: "ready", model: "tinyasr" });
    expect(asked).toEqual(["many.gz", "quiet.gz"]);
    if (first._tag !== "ready") return;
    expect(first.folder).toBe(path.join(folder, "tinyasr"));
    for (const n of Object.values(first.needs["hear"]!["uk"]!))
      expect(fs.existsSync(path.join(first.folder, n)), n).toBe(true);
    // Another language of the same file, and a pair of the translator.
    yield* models.ready("speech", { language: "ru" });
    yield* models.ready("translation", { language: "en", to: "ru" });
    expect(asked.slice(2)).toEqual(["core.gz", "en.gz", "en_in.gz", "ru.gz", "ru_out.gz"]);
  }),
);

it.effect("knows a pair by the language translated into, and says none where it lacks one", () =>
  Effect.gen(function* () {
    const { models, asked } = yield* open();
    const knows = [
      yield* models.knows("speech", { language: "en-US" }),
      yield* models.knows("speech", { language: "de" }),
      yield* models.knows("speech", { language: "ca" }),
      yield* models.knows("translation", { language: "en", to: "ja" }),
      yield* models.knows("translation", { language: "ja", to: "en" }),
      yield* models.knows("translation", { language: "en", to: "ca" }),
    ];
    expect(knows).toEqual(["good", "weak", "none", "weak", "good", "none"]);
    expect(yield* models.ready("speech", { language: "ca" })).toEqual({ _tag: "none" });
    expect(asked).toEqual([]);
  }),
);

it.effect(
  "removes a language with those that share its file, and all of a model with its last",
  () =>
    Effect.gen(function* () {
      const { models, onDisk } = yield* open();
      for (const language of ["en", "de"])
        yield* Effect.scoped(models.ready("speech", { language }));
      yield* Effect.scoped(models.ready("speech", "guess"));
      const before = yield* record(models, "tinyasr");
      expect(states(before)).toEqual({ en: "here", ru: "here", uk: "here", de: "here" });
      expect(before.fields["languages"][1].with).toEqual(["en", "uk"]);
      yield* write(models, "tinyasr", { remove: { language: "ru" } });
      expect(onDisk()).toEqual(["de.gz", "guesser.gz", "quiet.gz"]);
      yield* write(models, "tinyasr", { remove: { language: "de" } });
      expect(onDisk()).toEqual([]);
    }),
);

it.effect("keeps a file someone reads through its removal, and deletes it once it is let go", () =>
  Effect.gen(function* () {
    const { models, onDisk, asked } = yield* open();
    const reading = yield* Scope.make();
    yield* models.ready("speech", { language: "en" }).pipe(Scope.provide(reading));
    yield* write(models, "tinyasr", { remove: {} });
    expect(onDisk()).toEqual(["many.gz", "quiet.gz"]);
    expect((yield* record(models, "tinyasr")).fields["size"]).toBe(0);
    yield* Scope.close(reading, Exit.void);
    expect(onDisk()).toEqual([]);
    expect(asked).toEqual(["many.gz", "quiet.gz"]);
  }),
);

it.effect("tells of a language asked for again while something still reads what was removed", () =>
  Effect.gen(function* () {
    const { models, changes } = yield* open();
    yield* models.ready("speech", { language: "en" });
    yield* write(models, "tinyasr", { remove: {} });
    expect(states(yield* record(models, "tinyasr"))["en"]).toBe("not_here");
    yield* Queue.clear(changes);
    yield* models.ready("speech", { language: "en" });
    expect(states(yield* record(models, "tinyasr"))["en"]).toBe("here");
    expect(yield* Queue.size(changes)).toBeGreaterThan(0);
  }),
);

it.effect(
  "fetches nothing where the drive would be left nearly full, and says how much it needs",
  () =>
    Effect.gen(function* () {
      let free = 400_000_000;
      const { models, asked, folder } = yield* open({ room: () => Effect.succeed(free) });
      const r = yield* models.ready("speech", { language: "en" });
      expect(r).toMatchObject({
        _tag: "failed",
        failure: { code: "folder_full", params: { path: folder } },
      });
      expect(asked).toEqual([]);
      expect(states(yield* record(models, "tinyasr"))).toMatchObject({
        en: "failed",
        de: "not_here",
      });
      free = 600_000_000;
      expect(yield* models.ready("speech", { language: "en" })).toMatchObject({ _tag: "ready" });
    }),
);

it.effect(
  "hands out what another request got meanwhile, though the drive has filled up since",
  () =>
    Effect.gen(function* () {
      let free = 600_000_000;
      const { models, changes, began, go } = yield* halted({ room: () => Effect.succeed(free) });
      const first = yield* Effect.forkChild(models.ready("speech", { language: "en" }));
      yield* began;
      yield* Queue.clear(changes);
      const second = yield* Effect.forkChild(models.ready("speech", { language: "en" }));
      yield* Queue.take(changes);
      free = 400_000_000;
      yield* go;
      for (const f of [first, second])
        expect(yield* Fiber.join(f)).toMatchObject({ _tag: "ready" });
    }),
);

const cut: FileFailure = { _tag: "network", reason: "cut short", answered: true };
it.effect("tries again after a cut, and gives up only once tries bring nothing more", () =>
  Effect.gen(function* () {
    let left = 4; // cuts, each a byte further, then none
    const { models, asked } = yield* open({
      serve: (name, file, partial) =>
        Effect.suspend(() => {
          if (left-- > 0) {
            fs.appendFileSync(partial, "x");
            return Effect.fail(cut);
          }
          if (left > -4) return Effect.fail({ ...cut, answered: false });
          return Effect.void;
        }),
    });
    const got = yield* Effect.forkChild(models.ready("speech", { language: "de" }));
    // Step by step, since a wait begins only once the partial was looked at.
    while (asked.length < 6) yield* TestClock.adjust("5 seconds");
    expect(yield* Fiber.join(got)).toMatchObject({
      _tag: "failed",
      failure: { code: "no_connection", params: { tool: "tinyasr" } },
    });
    // Four that brought something, and the last of them tried twice more.
    expect(asked).toHaveLength(6);
  }),
);

// A fetch that writes a file's first half, waits for `go`, then writes the rest;
// one ended before that takes a while to close its file, as a real one does.
const halting =
  (go: Deferred.Deferred<void>, began: Queue.Queue<string>): ModelsDeps["fetch"] =>
  (name, file, partial, onBytes) =>
    Effect.gen(function* () {
      const half = Math.floor(file.size / 2);
      if (!fs.existsSync(partial)) fs.writeFileSync(partial, Buffer.alloc(half, "a"));
      yield* onBytes(half);
      yield* Queue.offer(began, name);
      yield* Deferred.await(go);
      fs.appendFileSync(partial, Buffer.alloc(file.size - half, "b"));
      yield* onBytes(file.size);
    }).pipe(Effect.ensuring(Effect.promise(() => fs.promises.stat(path.dirname(partial)))));
const halted = (over: Partial<ModelsDeps> = {}) =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>();
    const began = yield* Queue.unbounded<string>();
    const it = yield* open({ ...over, serve: halting(go, began) });
    return { ...it, go: Deferred.succeed(go, undefined), began: Queue.take(began) };
  });

it.effect("stops a fetch for whoever waits, and goes on from what came when asked again", () =>
  Effect.gen(function* () {
    const { models, folder, changes, began, go } = yield* halted();
    const waits = yield* Effect.forkChild(models.ready("speech", { language: "en" }));
    const name = yield* began;
    const going = yield* record(models, "tinyasr");
    expect(states(going)).toMatchObject({ ru: "getting", de: "not_here" });
    expect(going.fields["progress"].done).toBeGreaterThan(0);
    yield* write(models, "tinyasr", { stop: { language: "ru" } });
    expect(yield* Fiber.join(waits)).toEqual({ _tag: "stopped" });
    expect(states(yield* record(models, "tinyasr"))).toMatchObject({ en: "not_here" });
    yield* go;
    yield* write(models, "tinyasr", { get: { language: "en" } });
    yield* until(models, changes, "tinyasr", (r) => states(r)["en"] === "here");
    // The first half is the one the stopped fetch wrote.
    const bytes = fs.readFileSync(path.join(folder, "tinyasr", name), "utf8");
    expect(bytes).toMatch(/^a+b+$/);
    expect(bytes).toHaveLength(speech().files[name]!.size);
  }),
);

it.effect("leaves nothing of a stopped fetch once its language is removed", () =>
  Effect.gen(function* () {
    const { models, folder, began } = yield* halted();
    yield* write(models, "tinyasr", { get: { language: "en" } });
    yield* began;
    yield* write(models, "tinyasr", { stop: {} });
    expect((yield* record(models, "tinyasr")).fields["size"]).toBeGreaterThan(0);
    yield* write(models, "tinyasr", { remove: { language: "en" } });
    expect(fs.readdirSync(path.join(folder, ".partial"))).toEqual([]);
    expect((yield* record(models, "tinyasr")).fields["size"]).toBe(0);
  }),
);

it.effect("fetches a file two languages need once, and stopping one leaves the other its own", () =>
  Effect.gen(function* () {
    const { models, asked, began, go, changes } = yield* halted();
    const en = yield* Effect.forkChild(models.ready("speech", { language: "en" }));
    yield* began;
    const uk = yield* Effect.forkChild(models.ready("speech", { language: "uk" }));
    const de = yield* Effect.forkChild(models.ready("speech", { language: "de" }));
    yield* until(models, changes, "tinyasr", (r) => states(r)["de"] === "getting");
    yield* write(models, "tinyasr", { stop: { language: "en" } });
    for (const f of [en, uk]) expect(yield* Fiber.join(f)).toEqual({ _tag: "stopped" });
    const again = yield* Effect.forkChild(models.ready("speech", { language: "en" }));
    yield* go;
    for (const f of [de, again]) expect(yield* Fiber.join(f)).toMatchObject({ _tag: "ready" });
    // The first is the one stopped.
    expect(asked.slice(1).toSorted()).toEqual(["de.gz", "many.gz", "quiet.gz"]);
  }),
);

it.effect("shows a language whose delete the disk refused as still here, to remove again", () =>
  Effect.gen(function* () {
    const { models, onDisk } = yield* open();
    yield* Effect.scoped(models.ready("speech", { language: "en" }));
    const { rm } = fs.promises;
    yield* Effect.sync(() => {
      fs.promises.rm = () => Promise.reject(Object.assign(new Error("EIO"), { code: "EIO" }));
    }).pipe(
      Effect.andThen(write(models, "tinyasr", { remove: { language: "en" } })),
      Effect.ensuring(Effect.sync(() => void (fs.promises.rm = rm))),
    );
    expect(states(yield* record(models, "tinyasr"))["en"]).toBe("here");
    yield* write(models, "tinyasr", { remove: { language: "en" } });
    expect(onDisk()).toEqual([]);
  }),
);

it.effect("forgets why a language couldn't be got once it is removed", () =>
  Effect.gen(function* () {
    const { models } = yield* open({
      serve: (name, file, partial) =>
        name.startsWith("ru_out")
          ? Effect.fail<FileFailure>({ _tag: "check", reason: "sha256" })
          : Effect.sync(() => fs.writeFileSync(partial, Buffer.alloc(file.size))),
    });
    const pair = { language: "en", to: "ru" };
    expect(yield* Effect.scoped(models.ready("translation", pair))).toMatchObject({
      failure: { code: "tool_check_failed" },
    });
    expect(states(yield* record(models, "tinytranslate"))).toMatchObject({
      en: "here",
      ru: "failed",
    });
    yield* write(models, "tinytranslate", { remove: {} });
    expect(new Set(Object.values(states(yield* record(models, "tinytranslate"))))).toEqual(
      new Set(["not_here"]),
    );
  }),
);

it.effect("keeps what a language being got needs when another is removed", () =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>();
    const began = yield* Queue.unbounded<string>();
    let halt = false;
    const { models, onDisk } = yield* open({
      serve: (name, file, partial, onBytes) =>
        halt
          ? halting(go, began)(name, file, partial, onBytes)
          : Effect.sync(() => fs.writeFileSync(partial, Buffer.alloc(file.size))),
    });
    yield* Effect.scoped(models.ready("speech", { language: "en" }));
    halt = true;
    yield* write(models, "tinyasr", { get: { language: "de" } });
    yield* Queue.take(began);
    yield* write(models, "tinyasr", { remove: { language: "en" } });
    expect(onDisk()).toEqual(["quiet.gz"]);
    yield* Deferred.succeed(go, undefined);
    expect(yield* models.ready("speech", { language: "de" })).toMatchObject({ _tag: "ready" });
    expect(onDisk()).toEqual(["de.gz", "quiet.gz"]);
  }),
);

it.effect(
  "reads right when a newer list comes during a fetch, and keeps what that list names",
  () =>
    Effect.gen(function* () {
      let list = { tinyasr: speech() };
      const { models, began, go } = yield* halted({ listed: () => list });
      const get = (language: string) =>
        Effect.forkChild(Effect.scoped(models.ready("speech", { language })));
      const en = yield* get("en");
      yield* began;
      list = { tinyasr: speech("v2") };
      expect((yield* record(models, "tinyasr")).fields["progress"].done).toBeGreaterThan(0);
      const de = yield* get("de");
      yield* go;
      for (const f of [en, de]) expect(yield* Fiber.join(f)).toMatchObject({ _tag: "ready" });
      expect(states(yield* record(models, "tinyasr"))).toMatchObject({
        de: "here",
        en: "not_here",
      });
    }),
);

it.effect("keeps an older list's files until the newer ones are there, across a restart", () =>
  Effect.gen(function* () {
    const folder = tempFolder("models");
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { models } = yield* open({}, folder);
        yield* Effect.scoped(models.ready("speech", { language: "en" }));
      }),
    );
    const { models, onDisk } = yield* open({ listed: () => ({ tinyasr: speech("v2") }) }, folder);
    expect(onDisk()).toEqual(["many.gz", "quiet.gz"]);
    expect(states(yield* record(models, "tinyasr"))["en"]).toBe("not_here");
    yield* Effect.scoped(models.ready("speech", { language: "en" }));
    expect(onDisk()).toEqual(["many.gz", "quiet.gz"]);
    expect(states(yield* record(models, "tinyasr"))["en"]).toBe("here");
  }),
);

it.effect(
  "shows a translator's language as here once it can be used one way, and gets both ways when asked",
  () =>
    Effect.gen(function* () {
      const { models, asked, onDisk, changes } = yield* open();
      yield* Effect.scoped(models.ready("translation", { language: "en", to: "ru" }));
      expect(states(yield* record(models, "tinytranslate"))).toEqual({
        en: "here",
        ru: "here",
        ja: "not_here",
      });
      asked.length = 0;
      yield* write(models, "tinytranslate", { get: { language: "ja" } });
      yield* until(models, changes, "tinytranslate", (r) => r.fields["progress"] === undefined);
      expect(asked).toEqual(["ja.gz", "ja_in.gz", "ja_out.gz"]);
      yield* write(models, "tinytranslate", { remove: { language: "ja" } });
      expect(onDisk()).toEqual(["core.gz", "en.gz", "en_in.gz", "ru.gz", "ru_out.gz"]);
    }),
);

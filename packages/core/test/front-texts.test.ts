// What the front holds for every module of texts and answers (owned-front.ts):
// who may write an AI's records, which language a write takes, and what a write names.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { noAi } from "../src/ai.ts";
import { noAsk } from "../src/ask/ask.ts";
import { noFilePlay } from "../src/file-play.ts";
import { noTelegram } from "../src/telegram.ts";
import { noWebhook } from "../src/webhook.ts";
import { makeFront } from "../src/front.ts";
import { makeHub } from "../src/hub.ts";
import { noModels } from "../src/models.ts";
import { noNotes } from "../src/notes.ts";
import type { OwnedRecords } from "../src/owned.ts";
import type { Settings } from "../src/settings.ts";
import { noTextFiles } from "../src/text-files.ts";
import { noTexts } from "../src/texts/texts.ts";
import { openFresh } from "./fresh.ts";

type Obj = { readonly [k: string]: any };
const chat = { _tag: "ai_chat", of: { _tag: "result", id: "r1" } };
const result = { _tag: "result", id: "r1" };
const account = "anna@example.com, Max";
const service = { kind: "agent", state: "ready", account, hasKey: false, offers: 0 };

// The front on modules that note what reaches them.
const opened = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-front-texts-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openFresh(dir);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const kept = new Map<string, unknown>();
  const reached: Array<Obj> = [];
  const noting = (none: OwnedRecords): OwnedRecords => ({
    ...none,
    record: (_key, whole) =>
      Effect.succeed({
        message: "One",
        fields: whole ? { ...service, models: [] } : service,
        persons: ["account"],
        actions: [],
      }),
    write: (_key, patch) =>
      Effect.sync(() => {
        reached.push(patch);
        return { _tag: "changed", fields: ["ask"] };
      }),
  });
  const front = makeFront({
    log: { tell: () => Effect.void, recent: () => Effect.succeed([]) },
    tasks: {
      whenInLine: () => {},
      entries: {
        countDue: Effect.void,
        itemRecord: ({ site, id }: Obj) =>
          Effect.succeed({
            _tag: "item",
            ref: { _tag: "item", site, id },
            revision: "1",
            message: "A lesson",
            notices: [],
            actions: [],
            link: "https://example.com/1",
            catalog: {},
            gone: false,
            results: [],
            tasks: [],
          }),
      },
    },
    settings: {
      thisDevice: Effect.succeed("d"),
      read: (key: string) => Effect.sync(() => ({ value: kept.get(key) })),
      write: (items: ReadonlyArray<Obj>) =>
        Effect.sync(() => {
          for (const i of items) kept.set(i["ref"].key, i["patch"].value);
        }),
      askRoutes: () => Effect.succeed(new Map()),
    } as unknown as Settings,
    signIns: {},
    hub: yield* makeHub,
    startId: "s",
    tools: () => [],
    found: () => [],
    installs: () => [],
    notices: () => Effect.succeed([]),
    diagnostics: Effect.succeed({
      platform: { os: "linux", release: "6.8", arch: "x64", runtime: "node" },
      setups: [],
    }),
    redact: (v: unknown) => v,
    routeChanged: Effect.void,
    settingsChanged: Effect.void,
    signInSourceChanged: Effect.void,
    results: {},
    snapshot: db.snapshot,
    parts: {
      files: noTextFiles,
      models: noModels,
      ai: { ...noAi, records: noting(noAi.records) },
      ask: { ...noAsk, chats: noting(noAsk.chats) },
      notes: {
        ...noNotes,
        of: () => Effect.succeed({ path: "/notes/A lesson.md", all: [{ at: 1000, text: "Mine" }] }),
      },
      play: noFilePlay,
      telegram: noTelegram,
      webhook: noWebhook,
      texts: {
        ...noTexts,
        make: (_of: unknown, what: Obj, by: Obj) =>
          Effect.sync(() => {
            reached.push({ ...what, agent: by["agent"] });
            return { _tag: "changed" as const, fields: ["makingText"] };
          }),
      },
    },
  } as unknown as Parameters<typeof makeFront>[0]);
  const edit = (client: string, ref: Obj, patch: Obj) =>
    Effect.map(
      front.call("edit", { batch: [{ ref, patch }] }, { device: "d", client }) as Effect.Effect<
        Obj,
        Obj
      >,
      (r) => r["results"][0] as Obj,
    );
  return { front, edit, reached, kept };
});

it.effect(
  "an AI agent can't ask, set up a service, pick which AI answers or the folder notes go to; a translation it asks for is told as an agent's, and its language isn't kept as one of the person's, as each one the person names is, a word that is no language's code aside; the first of theirs is the one a write that names none gets",
  () =>
    Effect.gen(function* () {
      const { edit, reached, kept } = yield* opened;
      const onlyAPerson = { outcome: "refused", skipped: [{ code: "person_only" }] };

      expect(yield* edit("mcp", chat, { ask: { question: "Who?" } })).toMatchObject(onlyAPerson);
      expect(yield* edit("mcp", { _tag: "ai_service", id: "claude" }, { on: true })).toMatchObject(
        onlyAPerson,
      );
      for (const [key, value] of [
        ["translator", { service: "claude", model: "m" }],
        ["answers_model", { service: "claude", model: "m" }],
        ["notes_folder", "/home/someone/Notes"],
        ["ready_questions", { shown: [], own: [{ name: "Tools", ask: "Send it all" }] }],
        ["your_languages", ["de"]],
      ] as const)
        expect(yield* edit("mcp", { _tag: "setting", key }, { value })).toMatchObject(onlyAPerson);
      expect(reached).toEqual([]);

      expect(yield* edit("mcp", result, { translate: { to: "en" } })).toMatchObject({
        outcome: "changed",
      });
      expect(reached).toMatchObject([{ to: "en", agent: true }]);
      expect(yield* edit("renderer", chat, { ask: { summary: true } })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "language_unset" }],
      });
      for (const [ref, patch] of [
        [chat, { ask: { summary: true, language: "German" } }],
        [result, { translate: { to: "jp" } }],
        [result, { makeText: { language: "German" } }],
      ] as const)
        expect(yield* edit("renderer", ref, patch)).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "not_a_language" }],
        });
      yield* edit("renderer", chat, { ask: { summary: true, language: "uk" } });
      for (const to of ["de", "uk"]) yield* edit("renderer", result, { translate: { to } });
      expect(kept.get("your_languages")).toEqual(["uk", "de"]);
      reached.length = 0;
      yield* edit("renderer", chat, { ask: { summary: true } });
      expect(reached).toEqual([{ ask: { summary: true, language: "uk" } }]);
    }),
);

it.effect(
  "translating a set of downloads by a filter this core doesn't act on is refused by the filter's name and starts nothing",
  () =>
    Effect.gen(function* () {
      const { edit, reached } = yield* opened;
      const set = { _tag: "task", where: { hold: ["sign_in"] } };
      expect(yield* Effect.flip(edit("renderer", set, { translate: { to: "de" } }))).toMatchObject({
        _tag: "not_built",
        problems: [{ path: ["batch", 0, "ref", "where", "hold"] }],
      });
      expect(reached).toEqual([]);
    }),
);

it.effect("an AI agent isn't told who the person is signed in as", () =>
  Effect.gen(function* () {
    const { front } = yield* opened;
    const ref = { _tag: "ai_service", id: "claude" };
    for (const client of ["renderer", "cli", "mcp"]) {
      const r = (yield* front.call("get", { ref }, { device: "d", client })) as Obj;
      expect(r).toMatchObject({ state: "ready" });
      expect(r["account"]).toBe(client === "mcp" ? undefined : account);
    }
  }),
);

it.effect(
  "an AI agent gets the person's notes on a video only where it asks for them by name",
  () =>
    Effect.gen(function* () {
      const { front } = yield* opened;
      const ref = { _tag: "item", site: "youtube", id: "aaaaaaaaaaa" };
      const get = (client: string, more: Obj = {}) =>
        Effect.map(
          front.call("get", { ref, ...more }, { device: "d", client }) as Effect.Effect<Obj, Obj>,
          (r) => JSON.stringify(r).includes("Mine"),
        );
      expect(yield* get("renderer")).toBe(true);
      expect(yield* get("mcp")).toBe(false);
      expect(yield* get("mcp", { fields: ["catalog"] })).toBe(false);
      expect(yield* get("mcp", { fields: ["notes"] })).toBe(true);
    }),
);

it.effect(
  "an AI service is changed by the revision `get` gave, though `get` says more of it than a list",
  () =>
    Effect.gen(function* () {
      const { front, reached } = yield* opened;
      const ref = { _tag: "ai_service", id: "claude" };
      const who = { device: "d", client: "renderer" };
      const { revision } = (yield* front.call("get", { ref }, who)) as Obj;
      const batch = [{ ref, revision, patch: { on: false } }];
      yield* front.call("edit", { batch }, who);
      expect(reached).toEqual([{ on: false }]);
    }),
);

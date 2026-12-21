// The `import` ref through the front: `get` shows the import's question
// while it is open, with Start fresh, and `edit` answers it, checked under
// the write lock and answered after it, after which what it wrote reaches
// the modules that read settings.  And the `rollback` ref, which `get`
// shows where old Arroxy was found.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { openDatabase } from "../src/db.ts";
import { makeFront } from "../src/front.ts";
import { makeVotes } from "../src/votes.ts";
import type { Feedback } from "../src/feedback.ts";
import type { GoBackStep } from "../src/go-back.ts";
import type { ReleaseNotes } from "../src/release-notes.ts";
import type { ImportQuestion } from "../src/host.ts";
import { makeHub } from "../src/hub.ts";
import type { SignIns } from "../src/signins.ts";
import type { Homes } from "../src/shipped.ts";
import type { Settings } from "../src/settings.ts";
import type { Tasks } from "../src/tasks.ts";
import { rules } from "./rules.ts";

type Obj = { readonly [k: string]: any };
const session = { device: "d", client: "renderer" };

// Hand-written: a question with one group and one profile.
const question: ImportQuestion = {
  groups: [
    {
      group: "network",
      changes: [{ on: "setting", key: "speed_limit", value: 2_097_152 }],
      left: [{ code: "socks4_proxy" }],
    },
  ],
  profiles: [
    {
      id: "3f6c2a9e",
      name: "Lectures",
      profile: "lectures" as ImportQuestion["profiles"][number]["profile"],
      made: true,
      changes: false,
      hidden: false,
      shown: false,
      active: true,
      left: [],
    },
  ],
  left: [{ code: "queue" }],
};

// A front over stubs, with an import whose state the test sets: `answers`
// records each answer it took, `took` counts each module told that settings
// changed.
const harness = (state: {
  open: "not_asked" | "asking" | "answered";
  question?: ImportQuestion;
  // The languages the core's votes went for; none where it takes no votes.
  voted?: ReadonlyArray<string>;
  goBack?: { steps: ReadonlyArray<GoBackStep>; startsAtLogin: boolean };
  notes?: (language: string | undefined) => {
    language: string;
    releases: ReadonlyArray<ReleaseNotes>;
  };
}) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-front-import-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openDatabase(dir, 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const hub = yield* makeHub;
    const answers: Array<unknown> = [];
    const took: Array<string> = [];
    const told = (what: string) => Effect.sync(() => void took.push(what));
    const front = makeFront({
      tasks: {
        recheckVersions: told("tasks"),
        atomically: (_refs: unknown, run: (narrowed: Array<never>) => Effect.Effect<unknown>) =>
          run([]),
      } as unknown as Tasks,
      settings: {
        languageOf: () => Effect.succeed("en-US"),
        thisDevice: Effect.succeed("d"),
        deviceIds: () => Effect.succeed(["d"]),
        profileKeys: () => Effect.succeed([]),
      } as unknown as Settings,
      signIns: {} as SignIns,
      hub,
      // A fixed list of the languages a build has words for, so no release that adds one moves these.
      votes: makeVotes({
        feedback: () =>
          state.voted === undefined
            ? undefined
            : ({
                voted: () => Effect.succeed({ features: [], languages: state.voted ?? [] }),
              } as unknown as Feedback),
        hub,
        languages: ["en", "de", "pt-BR", "zh-Hans"],
        devicesChanged: Effect.void,
      }),
      startId: "s",
      app: "1.2.3",
      contract: 1,
      homes: {} as Homes,
      home: "/home/u",
      sites: rules.names,
      popular: rules.popular,
      recognize: rules.recognize,
      tools: () => [],
      retryTool: () => Effect.void,
      found: () => [],
      installs: () => [],
      notices: () => Effect.succeed([]),
      releaseNotes: { version: "1.2.3", page: "https://example.test/notes/1.2.3" },
      notes: (language) =>
        Effect.succeed(state.notes?.(language) ?? { language: "en", releases: [] }),
      dismiss: () => Effect.succeed(false),
      ...(state.goBack === undefined ? {} : { goBack: Effect.succeed(state.goBack) }),
      upgradeImport: {
        state: Effect.sync(() => state.open),
        question: Effect.sync(() =>
          state.open === "asking" ? (state.question ?? question) : undefined,
        ),
        answer: (ticked) =>
          Effect.sync(() => {
            if (state.open !== "asking") return state.open;
            answers.push(ticked);
            state.open = "answered";
            return "done" as const;
          }),
      },
      diagnostics: Effect.succeed({
        platform: { os: "linux", release: "6.8", arch: "x64", runtime: "node" },
        setups: [],
      }),
      redact: (v) => v,
      update: () => undefined,
      routeChanged: told("route"),
      settingsChanged: told("settings"),
      signInSourceChanged: told("signIns"),
      thumbnail: () => Effect.succeed({ _tag: "absent" }),
      page: () => Effect.succeed({ _tag: "none", reason: "no_page" }),
      comments: () => Effect.succeed({ _tag: "none" }),
      suggestions: () => Effect.succeed({ _tag: "none" }),
      feed: () => Effect.succeed({ rows: [], gone: [], newlyGone: [] }),
      newestUpload: () => Effect.succeed(undefined),
      results: {} as never,
      snapshot: db.snapshot,
    });
    const call = (method: string, json: unknown) =>
      front.call(method, json, session) as Effect.Effect<Obj, Obj>;
    const answer = (patch: Obj, extra: Obj = {}) =>
      call("edit", { batch: [{ ref: { _tag: "import" }, patch }], ...extra });
    return { call, answer, answers, took };
  });

const all = { groups: ["network"], profiles: ["3f6c2a9e"] };

describe("the import record", () => {
  it.effect("says on old Arroxy's language that a vote for it went, once one did", () =>
    Effect.gen(function* () {
      const line = (voted: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const h = yield* harness({
            open: "asking",
            voted,
            question: {
              ...question,
              groups: [
                {
                  group: "preferences",
                  changes: [{ on: "device", key: "language", value: "hu-HU" }],
                  left: [],
                },
              ],
            },
          });
          return (yield* h.call("get", { ref: { _tag: "import" } }))["groups"][0]["changes"][0];
        });
      expect(yield* line(["hu"])).toMatchObject({ lacking: "hu", asked: true });
      const before = yield* line([]);
      expect(before).toMatchObject({ lacking: "hu" });
      expect(before).not.toHaveProperty("asked");
    }),
  );

  // The preview's language line and its Ask for the language read this, so
  // no client decides whether Arroxy has words for old Arroxy's language.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    { value: "hu-HU", lacking: "hu" },
    { value: "vi-VN", lacking: "vi" },
    { value: "pt-PT", lacking: undefined },
    { value: "", lacking: undefined },
  ])(
    "names on the language old Arroxy had the language Arroxy has no words for, as a device's record names it: $value",
    ({ value, lacking }) =>
      Effect.gen(function* () {
        const h = yield* harness({
          open: "asking",
          question: {
            ...question,
            groups: [
              {
                group: "preferences",
                changes: [
                  { on: "device", key: "language", value },
                  { on: "device", key: "theme", value: "pl" },
                ],
                left: [],
              },
            ],
          },
        });
        const r = yield* h.call("get", { ref: { _tag: "import" } });
        const [language, theme] = r["groups"][0]["changes"];
        expect(language["lacking"]).toBe(lacking);
        expect(theme).not.toHaveProperty("lacking");
      }),
  );

  it.effect(
    "is absent with no question open, and while one is shows it with Bring over everything and Start fresh, whose calls answer with everything and with nothing ticked",
    () =>
      Effect.gen(function* () {
        const none = yield* harness({ open: "not_asked" });
        expect((yield* none.call("get", { ref: { _tag: "import" } }))["_tag"]).toBe("absent");
        const answerBy = (code: string) =>
          Effect.gen(function* () {
            const h = yield* harness({ open: "asking" });
            const r = yield* h.call("get", { ref: { _tag: "import" } });
            expect(r).toMatchObject({ _tag: "import", ...question });
            const action = (r["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === code);
            const { _tag, ...payload } = (action?.["call"] ?? {}) as Obj;
            const sent = yield* h.call(_tag, payload);
            expect(sent["results"][0]["outcome"]).toBe("changed");
            return h.answers;
          });
        expect(yield* answerBy("bring_over_everything")).toEqual(["everything"]);
        expect(yield* answerBy("start_fresh")).toEqual([{ groups: [], profiles: [] }]);
      }),
  );

  it.effect(
    "an answer with no question open is not found, a dry run answers nothing, and one with a revision answers nothing",
    () =>
      Effect.gen(function* () {
        const none = yield* harness({ open: "not_asked" });
        expect((yield* none.answer(all))["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "not_found" }],
        });
        const h = yield* harness({ open: "asking" });
        expect((yield* h.answer(all, { dryRun: true }))["results"][0]["outcome"]).toBe("changed");
        const revised = yield* h.call("edit", {
          batch: [{ ref: { _tag: "import" }, patch: all, revision: "1" }],
        });
        expect(revised["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "not_built" }],
        });
        expect(h.answers).toEqual([]);
      }),
  );

  it.effect("an atomic call holding an answer is refused whole, and answers nothing", () =>
    Effect.gen(function* () {
      const h = yield* harness({ open: "asking" });
      const refused = yield* Effect.flip(h.answer(all, { atomic: true }));
      expect(refused).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["batch", 0, "ref"], code: "import_never_atomic" }],
      });
      expect(h.answers).toEqual([]);
    }),
  );
});

describe("the notes record", () => {
  it.effect(
    "carries the releases the core words in the language its ref names, with the running version's page, and the same revision for the same words in the same language",
    () =>
      Effect.gen(function* () {
        const release = (text: string): ReleaseNotes => ({
          version: "1.2.3",
          intro: [],
          sections: [{ kind: "fix", entries: [{ text }] }],
        });
        const on = yield* harness({
          open: "not_asked",
          notes: (language) =>
            language === "de"
              ? { language: "de", releases: [release("Behoben.")] }
              : language === "fr"
                ? { language: "fr", releases: [release("Fixed.")] }
                : { language: "en", releases: [release("Fixed.")] },
        });
        const english = yield* on.call("get", { ref: { _tag: "notes" } });
        const german = yield* on.call("get", { ref: { _tag: "notes", language: "de" } });
        expect(english).toMatchObject({
          _tag: "notes",
          ref: { _tag: "notes" },
          version: "1.2.3",
          language: "en",
          page: "https://example.test/notes/1.2.3",
          releases: [release("Fixed.")],
        });
        expect(german).toMatchObject({
          ref: { _tag: "notes", language: "de" },
          language: "de",
          releases: [release("Behoben.")],
        });
        expect(german["revision"]).not.toBe(english["revision"]);
        // The same words under another language's name are another record.
        const french = yield* on.call("get", { ref: { _tag: "notes", language: "fr" } });
        expect(french["revision"]).not.toBe(english["revision"]);
        expect((yield* on.call("get", { ref: { _tag: "notes" } }))["revision"]).toBe(
          english["revision"],
        );
      }),
  );
});

describe("the rollback record", () => {
  it.effect(
    "is absent where old Arroxy wasn't found, and else words each step in English and offers Don't start at login only while it is on",
    () =>
      Effect.gen(function* () {
        const none = yield* harness({ open: "not_asked" });
        expect((yield* none.call("get", { ref: { _tag: "rollback" } }))["_tag"]).toBe("absent");
        const steps = [
          { code: "kept", params: { folder: "/home/ann/.config/arroxy" } },
          { code: "turn_off_start_at_login" },
          {
            code: "flatpak_mask",
            params: { command: "flatpak mask io.github.antonio_orionus.Arroxy" },
          },
        ];
        const on = yield* harness({ open: "answered", goBack: { steps, startsAtLogin: true } });
        const r = yield* on.call("get", { ref: { _tag: "rollback" } });
        expect(r["steps"]).toEqual([
          {
            code: "kept",
            params: { folder: "/home/ann/.config/arroxy" },
            message:
              "Your earlier Arroxy's settings, profiles, queue, history and sign-ins in /home/ann/.config/arroxy are as they were before this Arroxy came: it only read them",
          },
          expect.objectContaining({ code: "turn_off_start_at_login" }),
          expect.objectContaining({
            message:
              "Then run flatpak mask io.github.antonio_orionus.Arroxy, or flatpak update brings this one back",
          }),
        ]);
        expect(r["actions"]).toEqual([
          expect.objectContaining({
            code: "turn_off_start_at_login",
            call: {
              _tag: "edit",
              batch: [{ ref: { _tag: "setting", key: "start_at_login" }, patch: { value: false } }],
            },
          }),
        ]);
        const off = yield* harness({
          open: "answered",
          goBack: { steps: [steps[0]!], startsAtLogin: false },
        });
        expect((yield* off.call("get", { ref: { _tag: "rollback" } }))["actions"]).toEqual([]);
      }),
  );
});

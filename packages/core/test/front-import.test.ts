// The `import` ref through the front: `get` shows the import's question
// while it is open, with Start fresh, and `edit` answers it, checked under
// the write lock and answered after it, after which what it wrote reaches
// the modules that read settings.  The `rollback` ref, which `get` shows
// where old Arroxy was found.  And what a write does once its client goes.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { makeFront } from "../src/front.ts";
import { makeVotes } from "../src/votes.ts";
import type { Feedback } from "../src/feedback.ts";
import type { GoBackStep } from "../src/go-back.ts";
import type { ReleaseNotes } from "../src/release-notes.ts";
import type { HostNotice, ImportQuestion } from "../src/host.ts";
import { makeHub } from "../src/hub.ts";
import type { SignIns } from "../src/signins.ts";
import type { Homes } from "../src/shipped.ts";
import type { Settings } from "../src/settings.ts";
import type { Tasks } from "../src/tasks.ts";
import { openFresh } from "./fresh.ts";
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
  // The core's own device, where the session's isn't it.
  computer?: string;
  // Host's notices.
  notices?: ReadonlyArray<HostNotice>;
  // The question lists Explore's sign-ins alone.
  onlySignIns?: true;
  // Runs before the word that they were copied is taken, as asking their sites does.
  copied?: Effect.Effect<void>;
  // Runs before the tasks are told that settings changed, as reading them again does.
  recheck?: Effect.Effect<unknown>;
  // Library's results, for a removal of some.
  results?: Pick<
    Parameters<typeof makeFront>[0]["results"],
    "removeResult" | "removing" | "forget" | "forgets"
  >;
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
    const db = yield* openFresh(dir);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const hub = yield* makeHub;
    const answers: Array<unknown> = [];
    const took: Array<string> = [];
    const told = (what: string) => Effect.sync(() => void took.push(what));
    const front = makeFront({
      log: { tell: () => Effect.void, recent: () => Effect.succeed([]) },
      unfit: undefined,
      tasks: {
        whenInLine: () => {},
        recheckVersions: Effect.andThen(state.recheck ?? Effect.void, told("tasks")),
        dues: () => [],
        // No subtitles are being got, and none were.
        transcript: {
          all: Effect.succeed(undefined),
          ended: Effect.succeed(undefined),
          stop: () => Effect.succeed(false),
        },
        // An empty queue.
        queueView: Effect.succeed({
          want: "go",
          revision: "1",
          actions: [],
          tasks: [],
          needsPerson: { count: 0, of: { _tag: "task", where: {} } },
          sections: [],
          troubles: [],
          running: [],
        }),
        atomically: (_refs: unknown, run: (narrowed: Array<never>) => Effect.Effect<unknown>) =>
          run([]),
      } as unknown as Tasks,
      settings: {
        languageOf: () => Effect.succeed("en-US"),
        thisDevice: Effect.succeed(state.computer ?? "d"),
        deviceIds: () => Effect.succeed(["d"]),
        profileKeys: () => Effect.succeed([]),
        ownToolActions: () => [],
        askRoutes: () => Effect.succeed(new Map()),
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
      ruled: rules.ruled,
      linkForReport: rules.linkForReport,
      tools: () => [],
      retryTool: () => Effect.void,
      found: () => [],
      installs: () => [],
      notices: () => Effect.succeed(state.notices ?? []),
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
        answer: (ticked, beside, own) =>
          Effect.sync(() => {
            if (state.open !== "asking") return state.open;
            if (state.onlySignIns && own === false) return "unchanged" as const;
            answers.push(ticked, ...(ticked === "everything" ? (beside ?? []) : []));
            if (own === false) answers.push("from another device");
            state.open = "answered";
            return "done" as const;
          }),
        leave: () => Effect.void,
        bringing: () => false,
        signInsCopied: (failed) =>
          Effect.andThen(
            state.copied ?? Effect.void,
            Effect.sync(() => answers.push(failed ?? "copied") === 1),
          ),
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
      results: (state.results ?? {}) as never,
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

  it.effect("says before it is answered what each tool of the person's own would cost", () =>
    Effect.gen(function* () {
      const told = (more: Obj) =>
        Effect.gen(function* () {
          const h = yield* harness({
            open: "asking",
            question: {
              ...question,
              groups: [
                {
                  group: "tools",
                  changes: [{ on: "setting", key: "tools.yt-dlp", value: "/opt/yt-dlp" }],
                  left: [],
                },
              ],
              ...more,
            },
          });
          const r = yield* h.call("get", { ref: { _tag: "import" } });
          return (r["notices"] as ReadonlyArray<Obj>).map((n) => [n["code"], n["params"]]);
        });
      expect(yield* told({})).toEqual([["own_tool", { tool: "yt-dlp", path: "/opt/yt-dlp" }]]);
      expect(yield* told({ answered: true })).toEqual([]);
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

  // Explore's sign-ins are the person's live accounts on the core's own
  // computer (contract writes.ts, `ImportAnswer`).
  describe("Explore's sign-ins", () => {
    const signIns = (computer: string, more: object = {}, onlySignIns?: true) =>
      harness({
        open: "asking",
        ...(onlySignIns === undefined ? {} : { onlySignIns }),
        computer,
        question: {
          groups: [
            {
              group: "explore_sign_ins",
              changes: [],
              left: [],
              signIns: { state: "waiting", sites: [], from: "/old", keep: ["vimeo.com"] },
            },
          ],
          profiles: [],
          left: [],
          second: true,
          ...more,
        },
      });
    const bring = (r: Obj) =>
      (r["actions"] as ReadonlyArray<Obj>).find((a) => a["code"] === "bring_over_everything")?.[
        "call"
      ]["batch"][0]["patch"] as Obj;

    it.effect(
      "are decided on the core's own computer only: Bring over everything names them, and an answer from another device says it is one, while naming them alone there is refused with the command to run here",
      () =>
        Effect.gen(function* () {
          const here = yield* signIns("d");
          const everything = bring(yield* here.call("get", { ref: { _tag: "import" } }));
          expect(everything).toEqual({ everything: true, groups: ["explore_sign_ins"] });
          yield* here.answer(everything);
          expect(here.answers).toEqual(["everything", "explore_sign_ins"]);

          const there = yield* signIns("another");
          const refused = yield* there.answer({ groups: ["explore_sign_ins"], profiles: [] });
          expect(refused["results"][0]).toMatchObject({
            outcome: "refused",
            skipped: [
              {
                code: "this_device_only",
                params: { command: "arroxy import bring --group explore_sign_ins" },
              },
            ],
          });
          expect(there.answers).toEqual([]);
          yield* there.answer(everything);
          expect(there.answers).toEqual(["everything", "explore_sign_ins", "from another device"]);
        }),
    );

    it.effect(
      "asked about alone, offer another device no answer it can't give, in the notice as in the question",
      () =>
        Effect.gen(function* () {
          const answers = (computer: string, signIns: true | "only") =>
            Effect.gen(function* () {
              const downloads = { state: "offered", finished: 1, unfinished: 0, unreadable: 0 };
              const h = yield* harness({
                open: "asking",
                computer,
                notices: [
                  {
                    id: "old_data",
                    code: "old_data_asks",
                    params: {},
                    at: 1,
                    importAsk: { second: true, signIns },
                  },
                ],
                question: {
                  groups: [
                    ...(signIns === "only"
                      ? []
                      : [{ group: "old_downloads", changes: [], left: [], downloads } as const]),
                    {
                      group: "explore_sign_ins",
                      changes: [],
                      left: [],
                      signIns: { state: "offered", sites: [] },
                    },
                  ],
                  profiles: [],
                  left: [],
                  second: true,
                } as ImportQuestion,
              });
              const codes = (r: Obj) => r["actions"].map((a: Obj) => a["code"]) as Array<string>;
              return {
                question: codes(yield* h.call("get", { ref: { _tag: "import" } })),
                notice: codes((yield* h.call("get", { ref: { _tag: "queue" } }))["notices"][0]),
              };
            });
          const both = ["bring_over_everything", "leave_behind"];
          const every = { question: both, notice: ["preview_import", ...both] };
          expect(yield* answers("d", "only")).toEqual(every);
          expect(yield* answers("another", true)).toEqual(every);
          expect(yield* answers("another", "only")).toEqual({
            question: [],
            notice: ["preview_import"],
          });
        }),
    );

    it.effect("hold up no other write while their sites are asked whether they stand", () =>
      Effect.gen(function* () {
        const asking = yield* Deferred.make<void>();
        const answered = yield* Deferred.make<void>();
        const h = yield* harness({
          open: "asking",
          copied: Effect.andThen(Deferred.succeed(asking, undefined), Deferred.await(answered)),
        });
        const copied = yield* Effect.forkChild(h.answer({ signIns: { copied: true } }));
        yield* Deferred.await(asking);
        expect((yield* h.answer(all))["results"][0]["outcome"]).toBe("changed");
        yield* Deferred.succeed(answered, undefined);
        yield* Fiber.join(copied);
        expect(h.answers.at(-1)).toBe("copied");
      }),
    );

    it.effect(
      "tell only the core's own computer where the old ones are, and take only its word that they were copied, once",
      () =>
        Effect.gen(function* () {
          const group = (r: Obj) => r["groups"][0]["signIns"] as Obj;
          const here = yield* signIns("d", { answered: true });
          const record = yield* here.call("get", { ref: { _tag: "import" } });
          expect(group(record)).toMatchObject({ from: "/old", keep: ["vimeo.com"] });
          expect(record["actions"]).toEqual([]);
          const outcome = (r: Obj) => r["results"][0]["outcome"] as string;
          expect(outcome(yield* here.answer({ signIns: { copied: true } }))).toBe("changed");
          expect(outcome(yield* here.answer({ signIns: { copied: true } }))).toBe("unchanged");

          const there = yield* signIns("another", { answered: true });
          expect(group(yield* there.call("get", { ref: { _tag: "import" } }))).toEqual({
            state: "waiting",
            sites: [],
          });
          expect(outcome(yield* there.answer({ signIns: { copied: true } }))).toBe("refused");
          expect(there.answers).toEqual([]);
        }),
    );

    it.effect(
      "asked about alone, aren't brought by Bring over everything from another device, which names the command to run on this computer",
      () =>
        Effect.gen(function* () {
          const there = yield* signIns("another", {}, true);
          const r = yield* there.answer({ everything: true, groups: ["explore_sign_ins"] });
          expect(r["results"][0]).toMatchObject({
            outcome: "refused",
            skipped: [
              {
                code: "this_device_only",
                params: { command: "arroxy import bring --group explore_sign_ins" },
              },
            ],
          });
        }),
    );

    it.effect("asked about again, are declined with Leave it behind in place of Start fresh", () =>
      Effect.gen(function* () {
        const h = yield* signIns("d");
        const r = yield* h.call("get", { ref: { _tag: "import" } });
        expect((r["actions"] as ReadonlyArray<Obj>).map((a) => a["code"])).toEqual([
          "bring_over_everything",
          "leave_behind",
        ]);
      }),
    );
  });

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

// Bug: the window closed right after Bring over kept the settings that came
// over from the running core, with the question already answered.
it.effect("an answer's settings reach every module though its client goes meanwhile", () =>
  Effect.gen(function* () {
    const reached = yield* Deferred.make<void>();
    const go = yield* Deferred.make<void>();
    const h = yield* harness({
      open: "asking",
      recheck: Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go)),
    });
    const edit = yield* Effect.forkChild(h.answer(all));
    yield* Deferred.await(reached);
    const gone = yield* Effect.forkChild(Fiber.interrupt(edit), { startImmediately: true });
    yield* Deferred.succeed(go, undefined);
    yield* Fiber.join(gone);
    expect(h.took).toEqual(["tasks", "settings", "route"]);
  }),
);

it.effect(
  "a removal whose client goes, as on Ctrl-C, takes nothing while it waits its turn, and no result after the one it is on",
  () =>
    Effect.gen(function* () {
      const gate = () => ({
        reached: Deferred.makeUnsafe<void>(),
        go: Deferred.makeUnsafe<void>(),
      });
      const checking = gate();
      const trashing = gate();
      const pass = (g: ReturnType<typeof gate>) =>
        Effect.andThen(Deferred.succeed(g.reached, undefined), Deferred.await(g.go));
      const gone: Array<string> = [];
      const h = yield* harness({
        open: "answered",
        results: {
          removing: () => ({
            together: new Set(),
            gone: [],
            trashTakes: () => Effect.succeed("takes"),
          }),
          forgets: () => Effect.succeed({ texts: 0, chats: 0 }),
          removeResult: (id, _revision, how) =>
            Effect.gen(function* () {
              if (id === "a" && how !== "look") yield* pass(how === "judge" ? checking : trashing);
              if (how !== "look") gone.push(how === "judge" ? `${id} checked` : id);
              return { _tag: "removed", revision: "1" } as const;
            }),
          forget: () => Effect.void,
        },
      });
      const remove = (...ids: ReadonlyArray<string>) =>
        h.call("remove", { batch: ids.map((id) => ({ ref: { _tag: "result", id } })) });
      const leave = (f: Fiber.Fiber<Obj, Obj>) =>
        Effect.forkChild(Fiber.interrupt(f), { startImmediately: true });
      const first = yield* Effect.forkChild(remove("a", "b"));
      yield* Deferred.await(checking.reached);
      const queued = yield* Effect.forkChild(remove("c"), { startImmediately: true });
      const queuedLeft = yield* leave(queued);
      yield* Deferred.succeed(checking.go, undefined);
      yield* Fiber.join(queuedLeft);
      yield* Deferred.await(trashing.reached);
      const firstLeft = yield* leave(first);
      yield* Deferred.succeed(trashing.go, undefined);
      yield* Fiber.join(firstLeft);
      expect(gone).toEqual(["a checked", "b checked", "a"]);
      // The turn each took is free again.
      expect((yield* remove("d"))["results"][0]).toMatchObject({ outcome: "removed" });
    }),
);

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
              "Your earlier Arroxy's settings, profiles, queue, history and sign-ins in /home/ann/.config/arroxy are as they were before this Arroxy came: it only read them. A site you have used here since may ask you to sign in there again",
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

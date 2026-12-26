// Old downloads and Explore's sign-ins as the import asks about them
// (old-data.ts): in the first question of a person who never answered, and
// in a second one for a person who answered in a release that couldn't
// bring them; and their old look, given back to those who answered before
// Aurora was here (old-look.ts).  Those start from 1.0.0's saved database (captured/databases)
// holding the row 1.0.0's own answer left (captured/answered-1.0.0.json).
// How each group is found and brought is a stand-in here; the real ones
// have their own tests.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Queue, type Scope } from "effect";
import { openDatabase } from "../src/db.ts";
import { dataFolderFiles } from "../src/files.ts";
import { type HostMachine, type ImportTicked, makeHost } from "../src/host.ts";
import { makeHub } from "../src/hub.ts";
import type { OldDataParts, OldSignInsFound, OldSites } from "../src/old-data.ts";
import { findOldArroxy, oldArroxyQuestion, oldStyle } from "../src/old-arroxy.ts";
import { oldLook } from "../src/old-look.ts";
import { plainNotes } from "../src/release-notes.ts";
import { hotkeyOsOf, makeSettings } from "../src/settings.ts";

const captured = path.join(import.meta.dirname, "captured");
const answered = JSON.parse(
  fs.readFileSync(path.join(captured, "answered-1.0.0.json"), "utf8"),
) as Record<
  "everything" | "startFresh" | "unanswered",
  { readonly told_version: string; readonly upgrade: string }
>;
const AT = 1_800_000_000_000_000; // 2027-01-15, in microseconds
const homes = Effect.succeed({
  downloads: "/Users/ann/Downloads",
  music: "/Users/ann/Music",
  videos: "/Users/ann/Movies",
  pictures: "/Users/ann/Pictures",
  documents: "/Users/ann/Documents",
  desktop: "/Users/ann/Desktop",
});

const tempDir = (prefix: string) =>
  Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), prefix))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );

const oldFolder = Effect.gen(function* () {
  const old = yield* tempDir("arroxy-old-");
  fs.copyFileSync(
    path.join(import.meta.dirname, "old-arroxy/settings-0.7.4-changed.json"),
    path.join(old, "settings.json"),
  );
  return old;
});

const FOUND = { finished: 40, unfinished: 3, unreadable: 1 };
const CAME = { finished: 40, unfinished: 3, missing: 5 };
const SITES: OldSignInsFound = {
  sites: [
    { site: "youtube", state: "brings" },
    { site: "vimeo", state: "ended" },
  ],
};
// Both groups found, and brought without a hitch.
const both: Required<OldDataParts> = {
  downloads: {
    look: () => Effect.succeed({ _tag: "found", found: FOUND }),
    bring: () => Effect.succeed({ came: CAME }),
  },
  signIns: {
    look: () => Effect.succeed(SITES),
    keep: Effect.succeed(["vimeo.com"]),
    copied: (_, { sites, ...found }) =>
      Effect.succeed({
        ...found,
        sites: sites.map((s) => (s.state === "brings" ? { ...s, state: "came" } : s)),
      }),
  },
};
const all = { everything: "everything" as const, beside: ["explore_sign_ins"] };

interface Core {
  readonly host: ReturnType<typeof makeHost>;
  readonly settings: ReturnType<typeof makeSettings>;
  readonly notice: (id: string) => Effect.Effect<Record<string, unknown> | undefined>;
  readonly tasks: Effect.Effect<ReadonlyArray<unknown>, unknown>;
  // What `is` answers once it answers something, asked again each time Host
  // says a notice changed.
  // What `act` answers, and whether Host said meanwhile that a notice changed.
  readonly told: <A>(act: Effect.Effect<A>) => Effect.Effect<readonly [A, boolean]>;
  readonly until: <A>(is: Effect.Effect<A | undefined>) => Effect.Effect<A>;
}
// A start of the core on `dir` with the groups `parts` can bring: its look
// for old data done, and its bringing running, while `f` does.
const start = <A>(
  dir: string,
  parts: OldDataParts,
  f: (c: Core) => Effect.Effect<A, unknown, Scope.Scope>,
  o: { readonly old?: string } = {},
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const db = yield* openDatabase(
        dir,
        AT,
        () => Effect.void,
        o.old === undefined
          ? {}
          : {
              onCreate: findOldArroxy({
                places: [o.old],
                platform: "darwin",
                homes,
                files: dataFolderFiles,
                at: AT,
              }),
            },
      );
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const { sql } = db;
      const settings = makeSettings(sql, yield* makeHub, {
        ownToolCheck: () => Effect.succeed(undefined),
        os: hotkeyOsOf("darwin"),
        firstStartFacts: () => Effect.suspend(() => host.firstStartFacts),
        firstStartDone: () => Effect.suspend(() => host.firstStartDone),
      });
      const changes = yield* Queue.unbounded<void>();
      const machine: HostMachine = {
        sql,
        routeTo: () => Effect.succeed({ _tag: "direct" }),
        wanted: () => Effect.succeed(false),
        stamp: Effect.succeed(AT),
        search: false,
        onChange: Effect.asVoid(Queue.offer(changes, undefined)),
      };
      const until = <B>(is: Effect.Effect<B | undefined>): Effect.Effect<B> =>
        Effect.flatMap(is, (b) =>
          b === undefined ? Effect.andThen(Queue.take(changes), until(is)) : Effect.succeed(b),
        );
      const host = makeHost(() => Effect.void, machine, {
        sql,
        version: "1.0.1",
        // Earlier releases' notes would keep What's new for a reason of their own (host.test.ts).
        notes: plainNotes([]),
        oldArroxy: oldArroxyQuestion({
          sql,
          settings,
          platform: "darwin",
          homes,
          files: dataFolderFiles,
        }),
        oldData: parts,
        oldLook: oldLook(settings, (place) => oldStyle(dataFolderFiles, place)),
      });
      yield* host.bringOldLook;
      yield* host.lookForOldData;
      yield* Effect.forkScoped(host.bringOldData);
      return yield* f({
        host,
        settings,
        notice: (id) =>
          Effect.map(
            host.notices("person"),
            (ns) => ns.find((n) => n.id === id) as Record<string, unknown> | undefined,
          ),
        tasks: sql`SELECT id FROM tasks_tasks ORDER BY id`,
        told: (act) =>
          Effect.gen(function* () {
            yield* Queue.clear(changes);
            const a = yield* act;
            return [a, (yield* Queue.clear(changes)).length > 0] as const;
          }),
        until,
      });
    }),
  );
const asks = (c: Core) => Effect.map(c.notice("old_data"), (n) => n?.["code"] === "old_data_asks");
const downloadsIn = (c: Core, state: string) =>
  c.until(
    Effect.map(c.host.importQuestion, (q) => {
      const d = q?.groups.find((g) => g.group === "old_downloads")?.downloads;
      return q?.answered === true && d?.state === state ? d : undefined;
    }),
  );
const answer = (c: Core, ticked: ImportTicked, beside?: ReadonlyArray<string>, own?: boolean) =>
  c.host.answerImport(ticked, beside, own);
const groupsOf = (c: Core) =>
  Effect.map(c.host.importQuestion, (q) =>
    (q?.groups ?? []).map((g) => [g.group, (g.downloads ?? g.signIns)?.state]),
  );

// A data folder 1.0.0 left: its saved database, with the person's answer
// as 1.0.0 stored it, and What's new dismissed there unless `told` says not.
// Old Arroxy's folder is still there, so a settings import that ran again
// would find what to bring.
const from100 = (state: keyof typeof answered, told = "1.0.0") =>
  Effect.gen(function* () {
    const dir = yield* tempDir("arroxy-old-data-");
    const old = yield* oldFolder;
    const upgrade = { ...(JSON.parse(answered[state].upgrade) as object), place: old };
    fs.copyFileSync(path.join(captured, "databases/1.0.0.db"), path.join(dir, "arroxy.db"));
    yield* Effect.scoped(
      Effect.gen(function* () {
        const db = yield* openDatabase(dir, AT, () => Effect.void);
        if (db._tag !== "open") return yield* Effect.die(db.failure);
        yield* db.sql`UPDATE host_heartbeat
          SET told_version = ${told}, upgrade = ${JSON.stringify(upgrade)}`;
      }),
    );
    return dir;
  });

describe.each(["everything", "startFresh"] as const)(
  "a person who answered 1.0.0's question with %s",
  (state) => {
    it.effect(
      "is asked once more, about their old downloads and sign-ins alone, keeps what they did since, and is told what came until they dismiss it",
      () =>
        Effect.gen(function* () {
          const dir = yield* from100(state);
          const theirs = (c: Core) =>
            Effect.all({
              tasks: c.tasks,
              gentle: c.settings.read("gentle"),
              // Settings the old file would bring.
              speedLimit: c.settings.read("speed_limit"),
              profiles: c.settings.profileKeys(),
            });
          const before = yield* start(dir, {}, theirs);
          expect(before.tasks.length).toBeGreaterThan(0);
          yield* start(dir, both, (c) =>
            Effect.gen(function* () {
              expect(yield* c.notice("old_data")).toMatchObject({
                code: "old_data_asks",
                importAsk: { second: true, signIns: true },
              });
              expect(yield* c.host.importQuestion).toEqual({
                groups: [
                  {
                    group: "old_downloads",
                    changes: [],
                    left: [],
                    downloads: { state: "offered", ...FOUND },
                  },
                  {
                    group: "explore_sign_ins",
                    changes: [],
                    left: [],
                    signIns: { state: "offered", ...SITES },
                  },
                ],
                profiles: [],
                left: [],
                second: true,
              });
              expect(yield* answer(c, all.everything, all.beside)).toBe("done");
              expect(yield* downloadsIn(c, "done")).toEqual({
                state: "done",
                ...FOUND,
                came: CAME,
              });
              expect(yield* c.host.signInsCopied()).toBe(true);
              expect(yield* c.notice("old_data")).toBeUndefined();
              expect(yield* c.notice("old_data_came")).toMatchObject({
                code: "old_data_came",
                dismiss: true,
                params: {
                  imported: {
                    downloads: { state: "done", came: CAME },
                    signIns: {
                      state: "done",
                      sites: [
                        { site: "youtube", state: "came" },
                        { site: "vimeo", state: "ended" },
                      ],
                    },
                  },
                },
              });
              expect(yield* answer(c, all.everything, all.beside)).toBe("answered");
              expect(yield* theirs(c)).toEqual(before);
            }),
          );
          // It stands over a restart, and ends for good once dismissed.
          yield* start(dir, both, (c) =>
            Effect.gen(function* () {
              expect(yield* c.notice("old_data_came")).toBeDefined();
              expect(yield* c.host.dismiss(["old_data_came"])).toBe(true);
              expect(yield* c.host.dismiss(["old_data_came"])).toBe(false);
            }),
          );
          yield* start(dir, both, (c) =>
            Effect.gen(function* () {
              expect(yield* c.notice("old_data")).toBeUndefined();
              expect(yield* c.notice("old_data_came")).toBeUndefined();
              expect(yield* c.host.importState).toBe("answered");
            }),
          );
        }),
    );

    it.effect("is never asked again after leaving it behind, and has no account to read", () =>
      Effect.gen(function* () {
        const dir = yield* from100(state);
        yield* start(dir, both, (c) =>
          Effect.gen(function* () {
            expect(yield* answer(c, { groups: [], profiles: [] })).toBe("done");
            expect(yield* c.notice("old_data")).toBeUndefined();
            expect(yield* c.notice("old_data_came")).toBeUndefined();
          }),
        );
        const again = yield* start(dir, both, (c) =>
          Effect.all({ notice: c.notice("old_data"), state: c.host.importState }),
        );
        expect(again).toEqual({ notice: undefined, state: "answered" });
      }),
    );
  },
);

it.effect(
  "the second question holds back nothing of first start, and What's new no longer says the old downloads stayed behind",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("everything", "predecessor");
      yield* start(dir, both, (c) =>
        Effect.gen(function* () {
          expect(yield* c.host.firstStartFacts).toMatchObject({
            importState: "answered",
            brought: true,
          });
          expect(yield* c.notice("updated:1.0.1")).toMatchObject({
            code: "updated",
            dismiss: true,
            params: { imported: { left: [{ code: "profile_subfolder", profile: "Lectures" }] } },
          });
        }),
      );
    }),
);

it.effect("sign-ins of a person who had turned Explore off start unticked", () =>
  Effect.gen(function* () {
    const dir = yield* from100("startFresh");
    const off: OldDataParts = {
      signIns: { ...both.signIns, look: () => Effect.succeed({ ...SITES, unticked: true }) },
    };
    const q = yield* start(dir, off, (c) => c.host.importQuestion);
    expect(q?.groups).toMatchObject([{ unticked: true, signIns: { state: "offered", ...SITES } }]);
  }),
);

it.effect("a person with nothing left in the old folder is asked nothing", () =>
  Effect.gen(function* () {
    const dir = yield* from100("startFresh");
    const none: OldDataParts = {
      downloads: { ...both.downloads, look: () => Effect.succeed({ _tag: "none" }) },
      signIns: { ...both.signIns, look: () => Effect.succeed(undefined) },
    };
    expect(yield* start(dir, none, asks)).toBe(false);
  }),
);

// A list that can't be read is offered by itself never, but beside sign-ins
// the person answers about both.
const failing: OldDataParts = {
  downloads: {
    look: () => Effect.succeed({ _tag: "failed", why: "permission" }),
    bring: () => Effect.succeed({ failed: "permission" }),
  },
  signIns: both.signIns,
};

it.effect(
  "a yes to an old list that can't be read then is kept, over a dismissal too: it comes over at the first start that can read it",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("everything");
      yield* start(dir, failing, (c) =>
        Effect.gen(function* () {
          yield* answer(c, all.everything, all.beside);
          expect((yield* downloadsIn(c, "failed")).failed).toBe("permission");
          expect(yield* c.notice("old_data_came")).toMatchObject({
            params: { imported: { downloads: { state: "failed", failed: "permission" } } },
          });
          yield* c.host.dismiss(["old_data_came"]);
        }),
      );
      expect(yield* start(dir, both, (c) => downloadsIn(c, "done"))).toMatchObject({ came: CAME });
    }),
);

it.effect(
  "a no to an old list that can't be read then is kept: it is never asked about again",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("everything");
      yield* start(dir, failing, (c) => answer(c, { groups: [], profiles: [] }));
      const later = yield* start(dir, both, (c) =>
        Effect.all({ asks: asks(c), account: c.notice("old_data_came") }),
      );
      expect(later).toEqual({ asks: false, account: undefined });
    }),
);

it.effect("an old list that can't be read asks no question by itself, until it can", () =>
  Effect.gen(function* () {
    const dir = yield* from100("everything");
    const alone = { downloads: failing.downloads! };
    expect(yield* start(dir, alone, asks)).toBe(false);
    expect(yield* start(dir, both, asks)).toBe(true);
  }),
);

it.effect(
  "Bring over everything leaves sign-ins the answer doesn't name undecided, and they alone are asked about again",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("unanswered", "predecessor");
      yield* start(dir, both, (c) =>
        Effect.gen(function* () {
          expect(yield* answer(c, "everything")).toBe("done");
          expect(yield* c.notice("old_data")).toMatchObject({
            code: "old_data_asks",
            importAsk: { second: true, signIns: "only" },
          });
          expect((yield* c.host.importQuestion)?.groups.map((g) => g.group)).toEqual([
            "explore_sign_ins",
          ]);
          // What did come is told meanwhile, in What's new.
          yield* c.until(
            Effect.map(c.notice("updated:1.0.1"), (n) => {
              const p = n?.["params"] as { imported?: { downloads?: { state: string } } };
              return p.imported?.downloads?.state === "done" ? true : undefined;
            }),
          );
          // Everything again, still without the name, changes nothing.
          expect(yield* answer(c, "everything")).toBe("unchanged");
          expect(yield* answer(c, { groups: ["explore_sign_ins"], profiles: [] })).toBe("done");
          const groups = (yield* c.host.importQuestion)?.groups ?? [];
          expect(groups.find((g) => g.signIns !== undefined)?.signIns?.state).toBe("waiting");
          expect(yield* downloadsIn(c, "done")).toMatchObject({ came: CAME });
        }),
      );
    }),
);

it.effect(
  "a core that can't bring a group yet never offers it, and one that can later asks about it",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("everything");
      expect(yield* start(dir, {}, asks)).toBe(false);
      yield* start(dir, { downloads: both.downloads }, (c) =>
        Effect.gen(function* () {
          expect((yield* c.host.importQuestion)?.groups.map((g) => g.group)).toEqual([
            "old_downloads",
          ]);
          yield* answer(c, "everything");
          yield* downloadsIn(c, "done");
          yield* c.host.dismiss(["old_data_came"]);
        }),
      );
      yield* start(dir, both, (c) =>
        Effect.gen(function* () {
          expect((yield* c.host.importQuestion)?.groups.map((g) => g.group)).toEqual([
            "explore_sign_ins",
          ]);
        }),
      );
    }),
);

it.effect("a quit while old downloads come over brings the rest at the next start", () =>
  Effect.gen(function* () {
    const dir = yield* from100("startFresh");
    const began = yield* Deferred.make<void>();
    yield* start(
      dir,
      {
        ...both,
        downloads: {
          ...both.downloads,
          bring: () => Effect.andThen(Deferred.succeed(began, undefined), Effect.never),
        },
      },
      (c) =>
        Effect.gen(function* () {
          yield* answer(c, { groups: ["old_downloads"], profiles: [] });
          yield* Deferred.await(began);
          expect((yield* downloadsIn(c, "waiting")).came).toBeUndefined();
        }),
    );
    const done = yield* start(dir, both, (c) => downloadsIn(c, "done"));
    expect(done.came).toEqual(CAME);
  }),
);

// Someone who resets the downloads list, as to hand the computer on, would
// find their old one in it days later.
it.effect(
  "old downloads a reset left behind stop coming over, and no later start brings them",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("startFresh");
      const began = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const bring = () =>
        Effect.andThen(Deferred.succeed(began, undefined), Effect.never).pipe(
          Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
        );
      yield* start(dir, { ...both, downloads: { ...both.downloads, bring } }, (c) =>
        Effect.gen(function* () {
          yield* answer(c, { groups: ["old_downloads"], profiles: [] });
          yield* Deferred.await(began);
          yield* c.host.leaveOldData("downloads");
          yield* Deferred.await(stopped);
          yield* downloadsIn(c, "left");
        }),
      );
      const again = yield* start(dir, both, (c) => downloadsIn(c, "left"));
      expect(again.came).toBeUndefined();
    }),
);

it.effect("old downloads that can't be brought over say why, and the account stays to say so", () =>
  Effect.gen(function* () {
    const brings = (bring: Required<OldDataParts>["downloads"]["bring"]) =>
      Effect.gen(function* () {
        const dir = yield* from100("startFresh");
        return yield* start(dir, { ...both, downloads: { ...both.downloads, bring } }, (c) =>
          Effect.gen(function* () {
            yield* answer(c, { groups: ["old_downloads"], profiles: [] });
            const d = yield* downloadsIn(c, "failed");
            return { why: d.failed, notice: (yield* c.notice("old_data_came"))?.["code"] };
          }),
        );
      });
    const told = { notice: "old_data_came" };
    expect(yield* brings(() => Effect.succeed({ failed: "gone" }))).toEqual({
      why: "gone",
      ...told,
    });
    expect(yield* brings(() => Effect.die(new Error("defect")))).toEqual({ why: "error", ...told });
  }),
);

describe("a person who never answered", () => {
  it.effect(
    "has one question holding the settings, the old downloads and the sign-ins, no longer named as left behind",
    () =>
      Effect.gen(function* () {
        const old = yield* oldFolder;
        yield* start(
          yield* tempDir("arroxy-old-data-"),
          both,
          (c) =>
            Effect.gen(function* () {
              const q = yield* c.host.importQuestion;
              const groups = q?.groups.map((g) => g.group) ?? [];
              expect(groups).toEqual(
                expect.arrayContaining(["network", "old_downloads", "explore_sign_ins"]),
              );
              expect(q).not.toHaveProperty("second");
              expect(q?.left.map((l) => l.code)).not.toEqual(
                expect.arrayContaining([expect.stringMatching(/queue|history|explore_sign_ins/)]),
              );
              expect(yield* c.notice("old_data")).toBeUndefined();
              yield* answer(c, all.everything, all.beside);
              yield* downloadsIn(c, "done");
              expect(yield* c.notice("updated:1.0.1")).toMatchObject({
                params: {
                  imported: {
                    came: { signInSource: true },
                    downloads: { state: "done", came: CAME },
                    signIns: { state: "waiting" },
                  },
                },
              });
              // The sign-ins are still coming, so finishing first start keeps the account.
              yield* c.host.firstStartDone;
              expect(yield* c.notice("updated:1.0.1")).toBeDefined();
              yield* c.host.signInsCopied();
              yield* c.host.firstStartDone;
              expect(yield* c.notice("updated:1.0.1")).toBeUndefined();
            }),
          { old },
        );
      }),
  );

  it.effect(
    "who ticks only their old downloads gets those, and is still asked at first start what the settings left open",
    () =>
      Effect.gen(function* () {
        // Its settings can't even be read.
        const old = yield* tempDir("arroxy-old-");
        fs.writeFileSync(path.join(old, "settings.json"), '{"common": {');
        yield* start(
          yield* tempDir("arroxy-old-data-"),
          both,
          (c) =>
            Effect.gen(function* () {
              yield* answer(c, { groups: ["old_downloads"], profiles: [] });
              expect(yield* downloadsIn(c, "done")).toMatchObject({ came: CAME });
              expect(yield* c.host.firstStartFacts).toMatchObject({
                importState: "answered",
                brought: true,
                unticked: expect.arrayContaining(["downloads", "preferences"]),
              });
            }),
          { old },
        );
      }),
  );
});

it.effect(
  "the copy of Explore's sign-ins is asked for once: what the app needs for it goes when it ends, a second word changes nothing, and a failed one says why",
  () =>
    Effect.gen(function* () {
      const signIns = (c: Core) =>
        Effect.map(
          c.host.importQuestion,
          (q) => q?.groups.find((g) => g.group === "explore_sign_ins")?.signIns,
        );
      const ended = (failed?: "io") =>
        Effect.gen(function* () {
          const dir = yield* from100("startFresh");
          return yield* start(dir, both, (c) =>
            Effect.gen(function* () {
              expect(yield* c.host.signInsCopied()).toBe(false);
              yield* answer(c, { groups: ["explore_sign_ins"], profiles: [] });
              expect(yield* signIns(c)).toMatchObject({
                state: "waiting",
                from: expect.stringContaining("arroxy-old-"),
                keep: ["vimeo.com"],
              });
              expect(yield* c.host.signInsCopied(failed)).toBe(true);
              expect(yield* c.host.signInsCopied()).toBe(false);
              return yield* signIns(c);
            }),
          );
        });
      expect(yield* ended()).toEqual({
        state: "done",
        sites: [
          { site: "youtube", state: "came" },
          { site: "vimeo", state: "ended" },
        ],
      });
      expect(yield* ended("io")).toEqual({ state: "failed", ...SITES, failed: "io" });
    }),
);

it.effect(
  "an account dismissed while old downloads still come over is told again only if they fail",
  () =>
    Effect.gen(function* () {
      const after = (r: { readonly came: typeof CAME } | { readonly failed: "io" }) =>
        Effect.gen(function* () {
          const dir = yield* from100("startFresh");
          const go = yield* Deferred.make<void>();
          const bring = () => Effect.as(Deferred.await(go), r);
          return yield* start(dir, { ...both, downloads: { ...both.downloads, bring } }, (c) =>
            Effect.gen(function* () {
              yield* answer(c, { groups: ["old_downloads"], profiles: [] });
              yield* c.host.dismiss(["old_data_came"]);
              expect(yield* c.notice("old_data_came")).toBeUndefined();
              yield* Deferred.succeed(go, undefined);
              yield* downloadsIn(c, "came" in r ? "done" : "failed");
              return (yield* c.notice("old_data_came")) !== undefined;
            }),
          );
        });
      expect(yield* after({ failed: "io" })).toBe(true);
      expect(yield* after({ came: CAME })).toBe(false);
    }),
);

it.effect(
  "an answer from another device decides the old downloads alone: the sign-ins it may not pick stay asked, on the computer that may",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("startFresh");
      yield* start(dir, both, (c) =>
        Effect.gen(function* () {
          const phone = (ticked: ImportTicked) => answer(c, ticked, all.beside, false);
          expect(yield* phone({ groups: [], profiles: [] })).toBe("done");
          expect(yield* groupsOf(c)).toEqual([["explore_sign_ins", "offered"]]);
          expect(yield* phone({ groups: [], profiles: [] })).toBe("unchanged");
          expect(yield* phone("everything")).toBe("unchanged");
          expect(yield* asks(c)).toBe(true);
          expect(yield* answer(c, all.everything, all.beside)).toBe("done");
          expect(yield* groupsOf(c)).toEqual([
            ["old_downloads", "left"],
            ["explore_sign_ins", "waiting"],
          ]);
        }),
      );
      // Beside no old downloads the answer decides nothing.
      const only: OldDataParts = {
        downloads: { ...both.downloads, look: () => Effect.succeed({ _tag: "none" }) },
        signIns: both.signIns,
      };
      yield* start(yield* from100("startFresh"), only, (c) =>
        Effect.gen(function* () {
          expect(yield* answer(c, "everything", [], false)).toBe("unchanged");
          expect(yield* asks(c)).toBe(true);
        }),
      );
    }),
);

it.effect("a question about old data that is gone since the core started ends when answered", () =>
  Effect.gen(function* () {
    const dir = yield* from100("everything");
    let gone = false;
    const going: OldDataParts = {
      downloads: {
        ...both.downloads,
        look: () => Effect.sync(() => (gone ? { _tag: "none" } : { _tag: "found", found: FOUND })),
      },
      signIns: { ...both.signIns, look: () => Effect.sync(() => (gone ? undefined : SITES)) },
    };
    yield* start(dir, going, (c) =>
      Effect.gen(function* () {
        expect(yield* asks(c)).toBe(true);
        gone = true;
        expect(yield* c.told(answer(c, { groups: [], profiles: [] }))).toEqual(["answered", true]);
        expect(yield* asks(c)).toBe(false);
        expect(yield* c.host.importState).toBe("answered");
      }),
    );
  }),
);

it.effect(
  "old downloads and sign-ins that failed are tried again at each start, told as failed once and once more when they come over after all",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("startFresh");
      const account = (c: Core) =>
        Effect.map(c.notice("old_data_came"), (n) => {
          const i = (n?.["params"] as { imported?: Record<string, { state: string }> } | undefined)
            ?.imported;
          return i === undefined ? undefined : [i["downloads"]?.state, i["signIns"]?.state];
        });
      let tries = 0;
      const io: OldDataParts = {
        ...both,
        downloads: {
          ...both.downloads,
          bring: () => Effect.sync(() => (tries++, { failed: "io" })),
        },
      };
      const failsAgain = (n: number) => (c: Core) =>
        Effect.gen(function* () {
          yield* c.until(Effect.sync(() => (tries === n ? true : undefined)));
          expect((yield* groupsOf(c))[1]).toEqual(["explore_sign_ins", "waiting"]);
          expect(yield* c.host.signInsCopied("io")).toBe(true);
          yield* downloadsIn(c, "failed");
          return yield* account(c);
        });
      yield* start(dir, io, (c) =>
        Effect.gen(function* () {
          yield* answer(c, all.everything, all.beside);
          expect(yield* failsAgain(1)(c)).toEqual(["failed", "failed"]);
          yield* c.host.dismiss(["old_data_came"]);
        }),
      );
      expect(yield* start(dir, io, failsAgain(2))).toBeUndefined();
      expect(yield* start(dir, io, failsAgain(3))).toBeUndefined();
      yield* start(dir, both, (c) =>
        Effect.gen(function* () {
          yield* downloadsIn(c, "done");
          expect(yield* account(c)).toEqual(["done", undefined]);
          yield* c.host.signInsCopied();
          expect(yield* account(c)).toEqual(["done", "done"]);
          const signIns = (yield* c.host.importQuestion)?.groups[1]?.signIns;
          expect(signIns?.state).toBe("done");
          expect(signIns).not.toHaveProperty("failed");
        }),
      );
    }),
);

it.effect("what fails for good is tried once: a damaged old list, and sign-ins that are gone", () =>
  Effect.gen(function* () {
    const dir = yield* from100("startFresh");
    const failed = (bring: Required<OldDataParts>["downloads"]["bring"]): OldDataParts => ({
      ...both,
      downloads: { ...both.downloads, bring },
    });
    yield* start(
      dir,
      failed(() => Effect.succeed({ failed: "unparsable" })),
      (c) =>
        Effect.gen(function* () {
          yield* answer(c, all.everything, all.beside);
          yield* downloadsIn(c, "failed");
          yield* c.host.signInsCopied("gone");
        }),
    );
    const again = yield* start(
      dir,
      failed(() => Effect.die("tried again")),
      (c) => Effect.andThen(Effect.yieldNow, c.host.importQuestion),
    );
    expect(again?.groups.map((g) => (g.downloads ?? g.signIns)?.failed)).toEqual([
      "unparsable",
      "gone",
    ]);
    expect(again?.groups.map((g) => (g.downloads ?? g.signIns)?.state)).toEqual([
      "failed",
      "failed",
    ]);
  }),
);

it.effect("old downloads that fail once What's new is gone are told in a notice of their own", () =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>();
    const bring = () => Effect.as(Deferred.await(go), { failed: "io" as const });
    yield* start(
      yield* from100("unanswered", "predecessor"),
      { downloads: { ...both.downloads, bring } },
      (c) =>
        Effect.gen(function* () {
          yield* answer(c, "everything");
          // Finishing first start leaves it up while they come over; the person's Dismiss doesn't.
          yield* c.host.firstStartDone;
          expect(yield* c.host.dismiss(["updated:1.0.1"])).toBe(true);
          yield* Deferred.succeed(go, undefined);
          yield* downloadsIn(c, "failed");
          expect(yield* c.notice("old_data_came")).toMatchObject({
            params: { imported: { downloads: { state: "failed", failed: "io" } } },
          });
        }),
    );
  }),
);

it.effect(
  "What's new stays past first start while something failed or a site needs signing in again",
  () =>
    Effect.gen(function* () {
      const stays = (parts: OldDataParts, state: "done" | "failed") =>
        Effect.gen(function* () {
          return yield* start(yield* from100("unanswered", "predecessor"), parts, (c) =>
            Effect.gen(function* () {
              yield* answer(c, all.everything, all.beside);
              yield* downloadsIn(c, state);
              yield* c.host.signInsCopied();
              yield* c.host.firstStartDone;
              return (yield* c.notice("updated:1.0.1")) !== undefined;
            }),
          );
        });
      const browserless = yield* stays(both, "done");
      const failed = { ...both.downloads, bring: () => Effect.succeed({ failed: "io" as const }) };
      expect(yield* stays({ ...both, downloads: failed }, "failed")).toBe(true);
      const again = {
        ...both.signIns,
        copied: () => Effect.succeed({ sites: [{ site: "youtube", state: "again" as const }] }),
      };
      expect(yield* stays({ ...both, signIns: again }, "done")).toBe(true);
      expect(browserless).toBe(false);
    }),
);

it.effect(
  "two answers to the second question at once write one, and two words that the sign-ins were copied change them once",
  () =>
    Effect.gen(function* () {
      // Both calls are past their first check before either may write.
      const together = Effect.gen(function* () {
        const inside = yield* Deferred.make<void>();
        let n = 0;
        return Effect.suspend(() =>
          ++n === 2 ? Effect.asVoid(Deferred.succeed(inside, undefined)) : Deferred.await(inside),
        );
      });
      const looks = yield* together;
      let answering = false;
      const slow: OldDataParts = {
        ...both,
        signIns: {
          ...both.signIns,
          look: () => Effect.as(answering ? looks : Effect.void, SITES),
        },
      };
      yield* start(yield* from100("startFresh"), slow, (c) =>
        Effect.gen(function* () {
          answering = true;
          const two = yield* Effect.all(
            [
              answer(c, { groups: [], profiles: [] }),
              answer(c, { groups: ["explore_sign_ins"], profiles: [] }),
            ],
            { concurrency: 2 },
          );
          expect(two.toSorted()).toEqual(["answered", "done"]);
          expect(yield* groupsOf(c)).toEqual([
            ["old_downloads", "left"],
            ["explore_sign_ins", two[0] === "done" ? "left" : "waiting"],
          ]);
        }),
      );
      const copies = yield* together;
      const copied = (_: string, found: OldSites) => Effect.as(copies, found);
      yield* start(
        yield* from100("startFresh"),
        { ...both, signIns: { ...both.signIns, copied } },
        (c) =>
          Effect.gen(function* () {
            yield* answer(c, { groups: ["explore_sign_ins"], profiles: [] });
            const two = yield* Effect.all([c.host.signInsCopied(), c.host.signInsCopied()], {
              concurrency: 2,
            });
            expect(two.toSorted()).toEqual([false, true]);
          }),
      );
    }),
);

// The themes this computer's window has, none where the person picked none.
const themesOf = (c: Core) =>
  Effect.gen(function* () {
    const id = yield* c.settings.thisDevice;
    const spec = (yield* c.settings.deviceRecord(id, id))?.spec;
    return [spec?.["lightTheme"], spec?.["darkTheme"]];
  });
const pickHere = (c: Core, patch: Record<string, unknown>) =>
  Effect.gen(function* () {
    const id = yield* c.settings.thisDevice;
    yield* c.settings.write([{ ref: { _tag: "device", id }, patch }], {
      dryRun: false,
      who: { device: id, client: "gui" },
      at: AT,
    });
  });
const lookNotice = (c: Core) => Effect.map(c.notice("old_look"), (n) => n?.["code"]);
const oldSettings = (dir: string) =>
  Effect.gen(function* () {
    const db = yield* openDatabase(dir, AT, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const [row] = yield* db.sql<{ upgrade: string }>`SELECT upgrade FROM host_heartbeat`;
    const place = (JSON.parse(row!.upgrade) as { readonly place: string }).place;
    return path.join(place, "settings.json");
  }).pipe(Effect.scoped);

it.effect(
  "someone who came over before Aurora was here gets it back by itself and is told once; the old folder stays as it was, and a theme they pick after stays",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("everything");
      const file = yield* oldSettings(dir);
      const before = fs.readFileSync(file);
      yield* start(dir, {}, (c) =>
        Effect.gen(function* () {
          expect(yield* themesOf(c)).toEqual(["aurora", "aurora"]);
          expect(yield* lookNotice(c)).toBe("aurora_back");
          // Its button would undo the pick, so it goes with it.
          yield* pickHere(c, { darkTheme: "ocean" });
          expect(yield* lookNotice(c)).toBeUndefined();
          yield* pickHere(c, { lightTheme: null, darkTheme: null });
          yield* c.host.dismiss(["old_look"]);
        }),
      );
      yield* start(dir, {}, (c) =>
        Effect.gen(function* () {
          expect(yield* themesOf(c)).toEqual([undefined, undefined]);
          expect(yield* lookNotice(c)).toBeUndefined();
        }),
      );
      expect(fs.readFileSync(file)).toEqual(before);
      expect(fs.readdirSync(path.dirname(file))).toEqual(["settings.json"]);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["started fresh", "startFresh", undefined],
  ["had Minimal there", "everything", "minimal"],
] as const)("someone who %s keeps Arroxy's own theme and is told nothing", ([, state, style]) =>
  Effect.gen(function* () {
    const dir = yield* from100(state);
    if (style !== undefined) {
      const file = yield* oldSettings(dir);
      const was = JSON.parse(fs.readFileSync(file, "utf8")) as { common: Record<string, unknown> };
      was.common["uiStyle"] = style;
      fs.writeFileSync(file, JSON.stringify(was));
    }
    yield* start(dir, {}, (c) =>
      Effect.gen(function* () {
        expect(yield* themesOf(c)).toEqual([undefined, undefined]);
        expect(yield* lookNotice(c)).toBeUndefined();
      }),
    );
  }),
);

it.effect(
  "someone whose import failed in an earlier release is asked again first, and their settings then bring Aurora over",
  () =>
    Effect.gen(function* () {
      const dir = yield* from100("startFresh");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const db = yield* openDatabase(dir, AT, () => Effect.void);
          if (db._tag !== "open") return yield* Effect.die(db.failure);
          const [row] = yield* db.sql<{ upgrade: string }>`SELECT upgrade FROM host_heartbeat`;
          const was = JSON.parse(row!.upgrade) as { report: object };
          // As that release wrote it: nothing brought, and every group named as unticked.
          const failed = {
            ...was,
            brought: false,
            unticked: ["preferences"],
            report: { ...was.report, failed: "timed_out" },
          };
          yield* db.sql`UPDATE host_heartbeat SET upgrade = ${JSON.stringify(failed)}`;
        }),
      );
      yield* start(dir, {}, (c) =>
        Effect.gen(function* () {
          expect(yield* themesOf(c)).toEqual([undefined, undefined]);
          expect(yield* answer(c, "everything")).toBe("done");
          expect(yield* themesOf(c)).toEqual(["aurora", "aurora"]);
          expect(yield* lookNotice(c)).toBeUndefined();
        }),
      );
    }),
);

it.effect("someone who picked a theme here before Aurora came keeps it", () =>
  Effect.gen(function* () {
    const dir = yield* from100("everything");
    yield* Effect.scoped(
      Effect.gen(function* () {
        const db = yield* openDatabase(dir, AT, () => Effect.void);
        if (db._tag !== "open") return yield* Effect.die(db.failure);
        yield* db.sql`UPDATE settings_devices SET dark_theme = 'ocean'`;
      }),
    );
    yield* start(dir, {}, (c) =>
      Effect.gen(function* () {
        expect(yield* themesOf(c)).toEqual([undefined, "ocean"]);
        expect(yield* lookNotice(c)).toBeUndefined();
      }),
    );
  }),
);

it.effect("with old Arroxy's folder gone, Aurora is offered and nothing changes", () =>
  Effect.gen(function* () {
    const dir = yield* from100("everything");
    fs.rmSync(path.dirname(yield* oldSettings(dir)), { recursive: true });
    yield* start(dir, {}, (c) =>
      Effect.gen(function* () {
        expect(yield* themesOf(c)).toEqual([undefined, undefined]);
        expect(yield* lookNotice(c)).toBe("aurora_offered");
        // Picking another look answers it, also once Arroxy's own is back.
        yield* pickHere(c, { darkTheme: "ocean" });
        yield* c.host.lookPicked;
        yield* pickHere(c, { darkTheme: null });
        expect(yield* lookNotice(c)).toBeUndefined();
      }),
    );
  }),
);

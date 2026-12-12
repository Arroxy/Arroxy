// Which writes delete something that can't come back, and the refusal of a
// call that said it must not delete (ARCHITECTURE.md, Contract and handshake,
// "An action is a code and one call").

import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { callDeletes, deletesMark, deletingParts } from "../src/deletes.ts";
import { makeFront } from "../src/front.ts";
import { makeHub } from "../src/hub.ts";
import type { Homes } from "../src/shipped.ts";
import type { Settings } from "../src/settings.ts";
import type { Tasks } from "../src/tasks.ts";
import { verbs } from "../src/verbs.ts";
import { rules } from "./rules.ts";

const task = { _tag: "task", id: "t1" };
const edit = (patch: object, ref: object = task) => ({ _tag: "edit", batch: [{ ref, patch }] });

describe("which writes delete", () => {
  it("is each write that deletes something that can't come back", () => {
    const deleting: ReadonlyArray<readonly [string, object]> = [
      ["a cancel, which deletes the partial files", edit({ want: "cancelled" })],
      ["a start over, which deletes the downloaded part", edit({ startOver: true })],
      ["a paste's clear", edit({ clear: true }, { _tag: "add", key: "a" })],
      ["a rework, which remakes the delivered file in place", edit({ retry: true, rework: ["x"] })],
      [
        "turning a site's sign-in off, which clears its cookies",
        edit({ mode: "off" }, { _tag: "signin", site: "x" }),
      ],
      [
        "a push, which replaces the stored cookies",
        edit({ push: { source: "explore" } }, { _tag: "signin", site: "x" }),
      ],
      ["a task's removal", { _tag: "remove", batch: [{ ref: task }] }],
      ["a sign-in's removal", { _tag: "remove", batch: [{ ref: { _tag: "signin", site: "x" } }] }],
      [
        "a profile group's removal",
        { _tag: "remove", batch: [{ ref: { _tag: "profile_group", key: "g" } }] },
      ],
      [
        "a result's removal, which trashes its files",
        { _tag: "remove", batch: [{ ref: { _tag: "result", id: "r" } }] },
      ],
    ];
    for (const [what, call] of deleting)
      expect([what, callDeletes(call as never)]).toEqual([what, true]);
  });

  it("is none of the writes that keep everything, though they share a ref with ones that delete", () => {
    const keeping: ReadonlyArray<readonly [string, object]> = [
      ["a pause", edit({ want: "paused" })],
      ["a resume", edit({ want: "go" })],
      ["a retry", edit({ retry: true })],
      ["a task's choices", edit({ choices: { quality: "best" } })],
      ["an add's pause", edit({ want: "paused" }, { _tag: "add", key: "a" })],
      [
        "a profile's removal, which a Restore undoes",
        { _tag: "remove", batch: [{ ref: { _tag: "profile", key: "p" } }] },
      ],
      ["a setting", edit({ value: 1 }, { _tag: "setting", key: "speed_limit" })],
      [
        "a question's discard, which removes only a task that made nothing",
        edit({ discard: true }),
      ],
      ["a sign-in turned to auto", edit({ mode: "auto" }, { _tag: "signin", site: "x" })],
      ["an empty rework", edit({ rework: [] })],
    ];
    for (const [what, call] of keeping)
      expect([what, callDeletes(call as never)]).toEqual([what, false]);
  });

  it("names each part of a batch that deletes, by its place in the call", () => {
    const call = {
      method: "edit",
      payload: {
        batch: [
          { ref: task, patch: { want: "paused" } },
          { ref: task, patch: { want: "cancelled", startOver: true } },
        ],
      },
    };
    expect(deletingParts(call)).toEqual([
      ["batch", 1, "patch", "want"],
      ["batch", 1, "patch", "startOver"],
    ]);
    expect(
      deletingParts({ method: "remove", payload: { batch: [{ ref: task }, { ref: task }] } }),
    ).toEqual([
      ["batch", 0, "ref"],
      ["batch", 1, "ref"],
    ]);
  });

  it("marks an action `deletes` by its call, and no other", () => {
    expect(deletesMark(edit({ want: "cancelled" }))).toEqual({ deletes: true });
    expect(deletesMark(edit({ want: "paused" }))).toEqual({});
  });

  it("makes Cancel and Remove the only task verbs that delete", () => {
    expect(verbs.filter((v) => v.deletes).map((v) => v.code)).toEqual(["cancel", "remove"]);
  });
});

describe("a call that must not delete", () => {
  // The stubs fail if the call reaches any module: it is refused before
  // anything is judged or written.
  const front = (tasks: Tasks = {} as Tasks) =>
    Effect.gen(function* () {
      const hub = yield* makeHub;
      return makeFront({
        tasks,
        settings: { thisDevice: Effect.succeed("d") } as unknown as Settings,
        signIns: {} as never,
        hub,
        startId: "s",
        app: "0.0.0",
        contract: 1,
        homes: {} as Homes,
        home: "/home/u",
        sites: rules.names,
        popular: rules.popular,
        tools: () => [],
        retryTool: () => Effect.void,
        found: () => [],
        installs: () => [],
        notices: () => Effect.succeed([]),
        releaseNotes: { version: "0.0.0", page: "https://example.test/notes/0.0.0" },
        notes: () => Effect.succeed({ language: "en", releases: [] }),
        dismiss: () => Effect.succeed(false),
        diagnostics: Effect.succeed({
          platform: { os: "", release: "", arch: "", runtime: "" },
          setups: [],
        }),
        redact: (v) => v,
        update: () => undefined,
        routeChanged: Effect.void,
        settingsChanged: Effect.void,
        signInSourceChanged: Effect.void,
        thumbnail: () => Effect.succeed({ _tag: "absent" }),
        results: {} as never,
        snapshot: {} as never,
      });
    });
  const session = { device: "d", client: "mcp" };

  const refusal = (method: "edit" | "remove", payload: object) =>
    Effect.gen(function* () {
      const f = yield* front();
      const exit = yield* Effect.exit(f.call(method, payload, session));
      if (!Exit.isFailure(exit)) return undefined;
      const failure = (exit.cause as { reasons?: ReadonlyArray<{ error?: unknown }> }).reasons?.[0]
        ?.error;
      return failure as { _tag: string; problems: ReadonlyArray<{ path: unknown; code: string }> };
    });

  it.effect("is refused whole as would_delete, naming the path of each deleting part", () =>
    Effect.gen(function* () {
      const r = yield* refusal("edit", {
        batch: [
          { ref: task, patch: { want: "cancelled" } },
          { ref: { _tag: "add", key: "a" }, patch: { clear: true } },
        ],
        noDelete: true,
      });
      expect(r?._tag).toBe("invalid");
      expect(r?.problems.map((p) => [p.path, p.code])).toEqual([
        [["batch", 0, "patch", "want"], "would_delete"],
        [["batch", 1, "patch", "clear"], "would_delete"],
      ]);
    }),
  );

  it.effect("reaches Tasks when nothing in it deletes", () =>
    Effect.gen(function* () {
      const touched: Array<string> = [];
      const tasks = new Proxy({} as Tasks, {
        get: (_, key) => () => {
          touched.push(String(key));
          return Effect.die("stub");
        },
      });
      const f = yield* front(tasks);
      yield* Effect.exit(
        f.call(
          "edit",
          { batch: [{ ref: task, patch: { want: "paused" } }], noDelete: true },
          session,
        ),
      );
      expect(touched.length).toBeGreaterThan(0);
    }),
  );

  it.effect("is refused when it removes anything", () =>
    Effect.gen(function* () {
      const r = yield* refusal("remove", { batch: [{ ref: task }], noDelete: true });
      expect(r?.problems.map((p) => [p.path, p.code])).toEqual([
        [["batch", 0, "ref"], "would_delete"],
      ]);
    }),
  );
});

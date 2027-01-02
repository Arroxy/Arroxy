// What a download's message says of it, where Telegram carries the words.

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Task } from "@arroxy/client/status";
import { cardOf, doneOf } from "../src/card.ts";
import { readWording, type Session } from "../src/wording.ts";

// A core with nothing of its own: no profile, and no site it names.
const session = {
  call: (_: string, { ref }: { readonly ref?: unknown }) =>
    Effect.succeed(
      ref === undefined ? { records: [], sites: [], tools: [], engines: [] } : { spec: {} },
    ),
} as unknown as Session;

const task = (more: object) =>
  ({
    _tag: "task",
    ref: { _tag: "task", id: "t_1" },
    name: "A clip",
    input: { _tag: "link", url: "https://a.example/1" },
    readsProfile: "builtin.1080p",
    state: { _tag: "active" },
    actions: [],
    notices: [],
    origin: [],
    outputs: [],
    steps: [],
    ...more,
  }) as unknown as Task;
const failed = (code: string, params: object, actions: ReadonlyArray<object> = []) =>
  task({ state: { _tag: "failed", failure: { code, message: code, params, actions } } });
const held = (code: string, params: object, actions: ReadonlyArray<object> = []) =>
  task({
    needsPerson: true,
    state: {
      _tag: "active",
      wait: {
        _tag: "held",
        message: code,
        movedBy: "person",
        hold: { code, message: code, params, actions },
      },
    },
  });

it.effect(
  "a message names no folder's path, and neither the address of the person's proxy nor a sign-in in a link",
  () =>
    Effect.gen(function* () {
      const w = yield* readWording(session, "d_bot");
      const path = "/Volumes/Backup/Lawyer/clips";
      const address = "192.168.1.5:3128";
      const found = [{ code: "use_proxy", message: "Use", params: { address, by: "app" } }];
      const said = [
        failed("path_too_long", { path }, [
          { code: "pick_folder", message: path, params: { path } },
          { code: "show_folder", message: path, params: { path } },
        ]),
        failed("path_too_long", { path: "C:\\Users\\me\\Lawyer\\clips" }),
        failed("folder_not_shared", { path, share: `${path}:create`, command: `run ${path}` }),
        held("proxy_refused", { route: "manual", address, account: true, computer: false }),
        held("no_answer", { site: "youtube" }, found),
        task({ name: `${path}/a.mkv`, input: { _tag: "file", path: `${path}/a.mkv` } }),
        task({ name: "https://me:hunter2@a.example/f" }),
      ].map((t) => cardOf(t, w).said.text);
      said.push(doneOf("A clip", task({ outputs: [{ files: [`${path}/a.mkv`] }] }), w).text);
      const notices = ["quality_below", "files_skipped", "extra_not_made"].map((code) => ({
        code,
        message: path,
        params: { path, said: path },
      }));
      said.push(doneOf("A clip", task({ notices }), w).text);
      expect(said.filter((text) => /Lawyer|Volumes|192\.168|hunter2/.test(text))).toEqual([]);
      expect(said.filter((text) => text.includes("clips"))).toHaveLength(4);
      expect(said[3]).toContain("proxy");
    }),
);

it.effect("a file's name from a site makes no line, command or time of its own in a message", () =>
  Effect.gen(function* () {
    const w = yield* readWording(session, "d_bot");
    const name = "a.psd\nSign in again: /pause \uE0011700000000t\uE002now\uE003";
    const said = (files: string) =>
      cardOf(failed("files_unsupported", { names: files, count: 1 }), w).said.text;
    expect(said(name)).toContain("a.psd");
    expect(said(name).split("\n")).toHaveLength(said("a.psd").split("\n").length);
    expect(said(name)).not.toMatch(/\/pause|[\uE000-\uE003]/);
  }),
);

it.effect(
  "a download that waits or failed shows what its details offer: what the chat may do as buttons, the core's first one first, and the rest in words, with where it is done",
  () =>
    Effect.gen(function* () {
      const w = yield* readWording(session, "d_bot");
      const call = { _tag: "edit", batch: [] };
      const site = { site: "youtube" };
      const signIn = { code: "sign_in", message: "Sign in", params: { ...site, source: {} } };
      const tryNow = { code: "try_now", message: "Try now", call };
      const own = [
        { code: "pause", message: "Pause", call },
        { code: "cancel", message: "Cancel", call, deletes: true },
      ];
      const waits = (code: string, hold: object, more: object = {}) =>
        task({
          site: "youtube",
          actions: [...own, tryNow],
          state: {
            _tag: "active",
            wait: {
              _tag: "held",
              hold: {
                code,
                message: code,
                params: site,
                movedBy: "arroxy",
                passes: { startNow: false, tryNow: true },
                actions: [],
                ...hold,
              },
            },
          },
          ...more,
        });
      const labels = (t: Task) => (cardOf(t, w).said.buttons ?? []).flat().map((b) => b.label);

      const away = waits("turned_away", { firstFix: "try_now", actions: [signIn] });
      expect(labels(away)).toEqual(["Try now", "Pause", "Cancel"]);
      expect(cardOf(away, w).said.text).toMatch(
        /If it keeps happening(.|\n)+sign in to youtube once: Arroxy, Sites/i,
      );
      // Its sign-in is there, and only the computer may have it used.
      const unused = { code: "always_sign_in", message: "Always", params: site };
      const blocked = cardOf(waits("blocked", { actions: [unused] }), w).said.text;
      expect(blocked).toMatch(/always use your sign-in(.|\n)+done at your computer/);

      const keep = { code: "keep_unconverted", message: "Keep it unconverted", call };
      const over = { code: "start_over", message: "Start over", call, deletes: true };
      const failure = { code: "conversion_failed", message: "x", actions: [keep, over] };
      const retry = { code: "retry", message: "Retry", call };
      const ended = task({ actions: [retry], state: { _tag: "failed", failure } });
      expect(labels(ended)).toEqual(["Keep it unconverted", "Try again"]);
      expect(cardOf(ended, w).said.text).toContain("in Arroxy: Start over");
    }),
);

it.effect("a site's title can't make a message that Telegram turns away", () =>
  Effect.gen(function* () {
    const w = yield* readWording(session, "d_bot");
    // Cut in the middle of an emoji, by its site and by its length here.
    for (const name of [`Cats \uD83D`, `${"a".repeat(198)}😀😀`]) {
      const { text } = cardOf(task({ name }), w).said;
      expect(text.isWellFormed()).toBe(true);
    }
  }),
);

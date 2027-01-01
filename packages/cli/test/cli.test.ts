// The CLI in process: its commands built from a served schema, run against
// a core that answers from a table, so a test sees each call the CLI sends.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PassThrough } from "node:stream";
import { NodeServices } from "@effect/platform-node";
import { Effect, Exit as EffectExit, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import type { Start } from "@arroxy/client/node/connect";
import { catalogs } from "@arroxy/client/catalogs";
import { ConnectError, Refused } from "@arroxy/client/session";
import { noNames } from "@arroxy/client/names";
import { readSchema } from "@arroxy/client/schema";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import { HANDSHAKE_SECONDS } from "@arroxy/contract/handshake";
import { served } from "@arroxy/contract/served";
import { type Area, areaParts, nothingOff } from "@arroxy/contract/areas";
import { resolve } from "@arroxy/core/planner";
import { commandLine, jsonWord, shellWord } from "@arroxy/os/commandLine";
import { hostPrompt } from "@arroxy/os/hostCommand";
import { Core } from "../src/fixed.ts";
import { fakeCore } from "./fakeCore.ts";
import { commandsOf, exitCode, online, program } from "../src/main.ts";
import { doneAsking } from "../src/out.ts";
import { language } from "../src/say.ts";
import { shownInTerminal } from "../src/report.ts";
import { plainWording, wordingOf } from "../src/words.ts";

// A test that times a daemon's start by the reads of the lock: while `read`
// is set, it answers in place of the real read.
const lockRead = vi.hoisted(() => ({
  read: undefined as ((dataFolder: string) => boolean | undefined) | undefined,
}));
vi.mock("@arroxy/os/lock", async (original) => {
  const real = await original<typeof import("@arroxy/os/lock")>();
  return {
    ...real,
    lockHeld: (dataFolder: string) =>
      lockRead.read === undefined ? real.lockHeld(dataFolder) : lockRead.read(dataFolder),
  };
});

type Obj = { readonly [k: string]: unknown };

// Every test here is in Kyiv's time zone, set before any of them formats a time:
// the client keeps a date formatter for a minute, in the zone it was built in.
const zone = process.env["TZ"];
beforeAll(() => void (process.env["TZ"] = "Europe/Kyiv"));
afterAll(() => {
  if (zone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = zone;
});

// What a test set up outside this process's mocks, undone last first.
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const c of cleanups.splice(0).reverse()) await c();
});

// The terminal asks for German, and German's catalog holds every one of the
// command line's sentences: one not translated yet reads as its English
// inside ⟦ ⟧, so a test sees which words the catalog gave and which never
// passed through it.
const germanEverywhere = () => {
  vi.stubEnv("LC_ALL", "de_DE.UTF-8");
  const de = catalogs.de as { cli: Obj };
  const was = de.cli;
  const fill = (en: Obj, own: Obj | undefined): Obj =>
    Object.fromEntries(
      Object.entries(en).map(([k, v]) => [
        k,
        typeof v !== "string"
          ? fill(v as Obj, own?.[k] as Obj | undefined)
          : typeof own?.[k] === "string"
            ? own[k]
            : `⟦${v}⟧`,
      ]),
    );
  de.cli = fill(catalogs.en.cli, was);
  cleanups.push(() => {
    de.cli = was;
  });
};

// A newer core: one choice and one action this CLI has never seen, and
// any further catalog entries given.
const newer = (...codes: ReadonlyArray<unknown>) => {
  const record = served() as unknown as {
    jsonSchema: { $defs: { Layer: { properties: Record<string, unknown> } } };
    codes: Array<unknown>;
  };
  record.jsonSchema.$defs.Layer.properties["quality.future"] = {
    anyOf: [{ type: "string", enum: ["calm", "loud"] }, { $ref: "#/$defs/AskValue" }],
  };
  record.codes.push(
    {
      code: "polish",
      kind: "action",
      carries: "call",
      on: ["task"],
      message: "Polish it",
      params: { type: "object", properties: {} },
    },
    ...codes,
  );
  return readSchema(record as never);
};
// With no further entries, made once: nothing changes a view, and the
// served schema takes far longer to make than most of these tests to run.
let plainNewer: ReturnType<typeof newer> | undefined;
const newerOnce = () => (plainNewer ??= newer());
// The contract as it is, served once, and the view read of it: a test that
// changes either serves its own.
let wholeContract: ReturnType<typeof served> | undefined;
const servedOnce = () => (wholeContract ??= served());
let wholeView: ReturnType<typeof readSchema> | undefined;
const viewOnce = () => (wholeView ??= readSchema(servedOnce()));

// A view's commands, built once for all the runs against it, as they are the
// most a run makes.  They are worded as they are built, so a test in another
// language gets its own.
const built = new WeakMap<ReturnType<typeof readSchema>, ReturnType<typeof commandsOf>>();
const commandsFor = (view: ReturnType<typeof readSchema>) => {
  if (language() !== "en") return commandsOf(view);
  const root = built.get(view) ?? commandsOf(view);
  built.set(view, root);
  return root;
};

// Runs `arroxy <args>` against a core answering `answer(method, payload)`,
// which refuses the call where the answer is a `Refused`, fails it
// where it is a `ConnectError`, and answers later where it is an effect.  Each watch sends `events`, or those
// `events(payload)` gives, each one a function makes when the CLI reads that
// far, or an effect that function gives once it is done, failing at a `ConnectError` among them, as a session that closed;
// one that sends them all ends, as a stopping core's does, unless it
// reaches `staysOpen`, where it sends nothing more, as a live core's does.
// `typed`: a terminal on both ends, where a person types each line once
// the prompt it answers is printed (the text it holds, or the pattern it
// matches), and ends input after the last, so a prompt no line was meant
// for takes an empty one rather than waiting.
const staysOpen = Symbol("stays open");
const run = async (
  args: ReadonlyArray<string>,
  answer: (method: string, payload: Obj) => unknown,
  events: ReadonlyArray<unknown> | ((payload: Obj) => ReadonlyArray<unknown>) = [],
  typed?: Array<readonly [prompt: string | RegExp, line: string]>,
  view = newerOnce(),
) => {
  const calls: Array<{ readonly method: string; readonly payload: Obj }> = [];
  const printed: Array<string> = [];
  const keyboard = typed === undefined ? undefined : terminal();
  const print = (s: unknown) => {
    printed.push(String(s));
    const next = typed?.[0];
    const text = String(s);
    if (
      next !== undefined &&
      (typeof next[0] === "string" ? text.includes(next[0]) : next[0].test(text))
    ) {
      typed!.shift();
      const last = typed!.length === 0;
      queueMicrotask(() => {
        keyboard!.write(`${next[1]}\n`);
        if (last) keyboard!.end();
      });
    }
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(print);
  vi.spyOn(process.stderr, "write").mockImplementation(print);
  const exit = await Effect.runPromiseExit(
    online(view, args, commandsFor(view)).pipe(
      Effect.provideService(Core, {
        hello: {} as never,
        device: "d",
        closed: Effect.never,
        call: (method, payload) => {
          calls.push({ method, payload: payload as Obj });
          const a = answer(method, payload as Obj);
          if (a === staysOpen) return Effect.never;
          if (Effect.isEffect(a)) return a as Effect.Effect<unknown>;
          return a instanceof Refused || a instanceof ConnectError
            ? Effect.fail(a)
            : Effect.succeed(a);
        },
        watch: (payload) => {
          calls.push({ method: "watch", payload: payload as Obj });
          // As the core does (front.ts, `watch`).
          const { of, groupBy } = payload as Obj;
          const tag = (of as Obj)["_tag"];
          if (groupBy !== undefined && tag !== "item" && tag !== "result")
            return Stream.fail(
              new Refused({
                refusal: {
                  _tag: "not_built",
                  message: "This core doesn't serve this yet",
                  problems: [{ path: ["groupBy"], code: "not_built", message: "grouped watches" }],
                },
              }),
            );
          return Stream.fromIterable(
            typeof events === "function" ? events(payload as Obj) : events,
          ).pipe(
            Stream.mapEffect((e) => {
              if (e === staysOpen) return Effect.never;
              const made = typeof e === "function" ? (e as () => unknown)() : e;
              if (Effect.isEffect(made)) return made as Effect.Effect<unknown>;
              return made instanceof ConnectError ? Effect.fail(made) : Effect.succeed(made);
            }),
          );
        },
      }),
      Effect.provide(NodeServices.layer),
      Effect.ensuring(keyboard === undefined ? Effect.void : doneAsking),
    ),
  );
  // What a run that forks, such as a wait, leaves for the event loop's next
  // turn holds the run's commands, and nothing else here would ever turn it:
  // gigabytes over this file.  A run that has ended does nothing more in it.
  const atEnd = [calls.length, printed.length];
  await new Promise((r) => setImmediate(r));
  expect([calls.length, printed.length], "a run went on after its end").toEqual(atEnd);
  return {
    code: exitCode(exit as EffectExit.Exit<unknown, unknown>),
    calls,
    printed: printed.join(""),
  };
};

// `arroxy <args>` in process against `view`, for what it prints, the
// console's lines first: effect/cli prints help through console.log, and a
// mistyped command's errors through console.error.  Far faster
// than `runMain`, which fetches the whole served schema (over a megabyte)
// through a socket on every run.
const helpOf = async (args: ReadonlyArray<string>, view: ReturnType<typeof readSchema>) => {
  const logged: Array<string> = [];
  const keep = (s: unknown) => void logged.push(`${s}\n`);
  const log = vi.spyOn(console, "log").mockImplementation(keep);
  const error = vi.spyOn(console, "error").mockImplementation(keep);
  try {
    const r = await run(args, () => ({}), [], undefined, view);
    return { code: r.code, printed: logged.join("") + r.printed };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
};

// Stdin and stdout as a terminal, until the test ends; what the person
// types goes in through the stream returned.  The CLI reads a terminal
// through one reader per run, which ends with the run (`doneAsking`).
const terminal = () => {
  const keyboard = Object.assign(new PassThrough(), { isTTY: true });
  vi.spyOn(process, "stdin", "get").mockReturnValue(keyboard as never);
  const was = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
  cleanups.push(() =>
    was === undefined
      ? delete (process.stdout as { isTTY?: boolean }).isTTY
      : Object.defineProperty(process.stdout, "isTTY", was),
  );
  return keyboard;
};

// The command that sends an edit of `batch`, quoted for this computer's
// terminal by the rule commandLine.test.ts checks per shell.
const editLine = (batch: unknown) => commandLine(["arroxy", "call", "edit", jsonWord({ batch })]);

// Hand-written, modeled on a task record whose action carries an edit call
// (records.ts, outcomes.ts), and on a WriteReport (calls.ts).
const polishCall = {
  _tag: "edit",
  batch: [{ ref: { _tag: "task", id: "7" }, patch: { polish: true }, revision: "3" }],
};
const task7 = {
  _tag: "task",
  ref: { _tag: "task", id: "7" },
  revision: "3",
  message: "Downloading",
  notices: [],
  actions: [{ code: "polish", message: "Polish it", call: polishCall }],
};
// One ref's report in a WriteReport (calls.ts, RefReport), every field the
// core always sends, reaching nothing beyond the record itself.
const refReport = (ref: Obj, outcome: string, more: Obj = {}) => ({
  ref,
  outcome,
  changed: [],
  skipped: [],
  reach: {
    tasks: { count: 0, of: { _tag: "task", where: {} } },
    adds: { count: 0, of: { _tag: "add", where: {} } },
  },
  notices: [],
  ...more,
});
const changed = {
  dryRun: false,
  notices: [],
  results: [refReport({ _tag: "task", id: "7" }, "changed")],
};

// Bug: a write's action that sets one record's fields printed as a raw
// `arroxy call edit '{…}'`, which no one types.
it("prints a write's action that sets one record's fields as that record's set command, and one guarded by a revision as the call", async () => {
  // Hand-written, modeled on Save as new's write report (settings.ts):
  // Use for new downloads sets this device's active profile.
  const use = {
    _tag: "edit",
    batch: [{ ref: { _tag: "device", id: "d1" }, patch: { activeProfile: "work-2" } }],
  };
  const undo = {
    _tag: "edit",
    batch: [{ ref: task7.ref, patch: { polish: false }, revision: "4" }],
  };
  const r = await run(["task", "polish", "7"], (method) =>
    method === "get"
      ? task7
      : {
          dryRun: false,
          notices: [],
          results: [
            refReport(task7.ref, "changed", {
              actions: [
                { code: "use_for_new_downloads", message: "Use for new downloads", call: use },
                { code: "undo", message: "Undo", call: undo },
              ],
            }),
          ],
        },
  );
  expect(r.printed).toContain(
    "Use for new downloads: arroxy device set d1 --active-profile work-2",
  );
  // A set command can't carry the revision that keeps an Undo from
  // undoing a change made since.
  expect(r.printed).toContain(`Undo: ${editLine(undo.batch)}`);
});

// Hand-written, modeled on the queue's troubles (records.ts `troubles`;
// refs.ts `Trouble`), a task each holds (records.ts, TaskRecord; codes.ts
// `folder_full`, `cooldown`, `after_trial`) and the actions the core offers
// on a trouble's set, its fixes first (core tasks.ts, `setFixes`).
const troubleOf = (of: string, code: string, about: string) => ({ of, code, about });
const full = troubleOf("hold", "folder_full", "/Volumes/Media");
const cooling = troubleOf("hold", "cooldown", "vimeo");
const troubleSet = (section: string, t: object) => ({
  _tag: "task",
  where: { section: [section], trouble: [t] },
});
const heldBy = (code: string, params: object, actions: ReadonlyArray<object> = []) => ({
  _tag: "task",
  ref: { _tag: "task", id: `t_${code}` },
  revision: "1",
  message: "held",
  notices: [],
  actions: [],
  steps: [],
  state: {
    _tag: "queued",
    wait: { _tag: "held", step: "fetch", hold: { code, message: code, params, actions } },
  },
});
const reached = { _tag: "task", where: { reach: "r1" } };
const pickFolder = {
  code: "pick_folder",
  message: "Pick a folder",
  call: { _tag: "edit", batch: [{ ref: reached, patch: { retry: true } }] },
};
const setActions = (fix: object) => [
  { ...fix, reach: { count: 20, of: reached } },
  {
    code: "pause",
    message: "Pause",
    reach: { count: 20, of: reached },
    call: { _tag: "edit", batch: [{ ref: reached, patch: { want: "paused" } }] },
  },
];
const tryNow = {
  code: "try_now",
  message: "Try now",
  reach: { count: 40, of: reached },
  call: { _tag: "edit", batch: [{ ref: reached, patch: { tryAt: "now" } }] },
};
// The core's answer to a `find` of one trouble's set, a page of one.
const troublePage = (where: Obj) =>
  JSON.stringify(where["trouble"]).includes("folder_full")
    ? {
        _tag: "records",
        records: [heldBy("folder_full", { path: "/Volumes/Media", need: 1 }, [pickFolder])],
        actions: setActions(pickFolder),
      }
    : {
        _tag: "records",
        records: [heldBy("cooldown", { site: "vimeo" })],
        actions: [tryNow],
      };

it("queue show and task list --count-by trouble say each trouble as one of its downloads does, with how many, the command that lists them by --trouble, and its fixes as commands, queue show the first; queue retry's help says it retries every failed download", async () => {
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    revision: "0",
    message: "Downloading",
    want: "go",
    notices: [],
    actions: [],
    tasks: [],
    needsPerson: { count: 20, of: { _tag: "task", where: { needsPerson: true } } },
    sections: [
      {
        key: { section: "needsYou" },
        count: 20,
        of: { _tag: "task", where: { section: ["needsYou"] } },
      },
      {
        key: { section: "inLine" },
        count: 40,
        of: { _tag: "task", where: { section: ["inLine"] } },
      },
    ],
    needsYou: 20,
    troubles: [
      { key: { section: "needsYou", trouble: full }, count: 20, of: troubleSet("needsYou", full) },
      {
        key: { section: "inLine", trouble: cooling },
        count: 40,
        of: troubleSet("inLine", cooling),
      },
    ],
    tools: [],
  };
  const answer = (method: string, p: Obj) =>
    method === "get"
      ? queue
      : p["groupBy"] !== undefined
        ? {
            _tag: "groups",
            groups: queue.troubles.map(({ key: { trouble }, count, of }) => ({
              key: { trouble },
              count,
              of: { _tag: "task", where: { trouble: of.where.trouble } },
            })),
          }
        : troublePage((p["of"] as Obj)["where"] as Obj);
  const shown = await run(["queue", "show"], answer);
  expect(shown.printed).toContain(
    [
      "  needs you: 20  arroxy task list --needs-person true",
      "    No room in /Volumes/Media: 20  arroxy task list --section needsYou --trouble folder_full:/Volumes/Media",
      "      arroxy task pick-folder --section needsYou --trouble folder_full:/Volumes/Media  Pick a folder",
      "  tasks:",
      "    in line: 40  arroxy task list --section inLine",
      "      vimeo asked Arroxy to slow down: 40  arroxy task list --section inLine --trouble cooldown:vimeo",
      "        arroxy task try-now --section inLine --trouble cooldown:vimeo  Try now",
    ].join("\n"),
  );
  const counted = await run(["task", "list", "--count-by", "trouble"], answer);
  expect(counted.printed).toContain(
    [
      "No room in /Volumes/Media: 20  (arroxy task list --trouble folder_full:/Volumes/Media)",
      "  arroxy task pick-folder --trouble folder_full:/Volumes/Media  Pick a folder",
      "vimeo asked Arroxy to slow down: 40  (arroxy task list --trouble cooldown:vimeo)",
      "  arroxy task try-now --trouble cooldown:vimeo  Try now",
    ].join("\n"),
  );
  // Its Pause is any selection's, not a fix.
  expect(counted.printed).not.toContain("Pause");
  const logged: Array<string> = [];
  vi.spyOn(console, "log").mockImplementation((s) => void logged.push(String(s)));
  await run(["queue", "retry", "--help"], answer);
  expect(logged.join("\n")).toContain(
    "Retry every download that failed, except those removed at their site",
  );
});

it("task pause pauses each task it is given, going on past one that is gone and ending as failed, and refuses names beside --ref", async () => {
  const task = (id: string) => {
    const ref = { _tag: "task", id };
    return {
      _tag: "task",
      ref,
      revision: "1",
      message: id,
      notices: [],
      steps: [],
      state: { _tag: "queued" },
      actions: [
        {
          code: "pause",
          message: "Pause",
          call: { _tag: "edit", batch: [{ ref, patch: { want: "paused" } }] },
        },
      ],
    };
  };
  const answer = (method: string, p: Obj) => {
    if (method === "edit") return { dryRun: false, notices: [], results: [] };
    const id = String((p["ref"] as Obj)["id"]);
    return id === "t_gone"
      ? { _tag: "absent", ref: p["ref"], reason: { code: "removed" } }
      : task(id);
  };
  const { calls, code } = await run(["task", "pause", "t_a", "t_gone", "t_b"], answer);
  expect(calls.filter((c) => c.method === "edit").map((c) => c.payload["batch"])).toEqual(
    ["t_a", "t_b"].map((id) => [{ ref: { _tag: "task", id }, patch: { want: "paused" } }]),
  );
  expect(code).toBe(1);
  const both = ["task", "pause", "--ref", '{"_tag":"task","id":"t_a"}', "t_b", "t_c"];
  expect((await run(both, answer)).calls).toEqual([]);
});

it("a set its --trouble or --site matches none of says so, then ends with the command that lists the troubles or sites the downloads have now, whether listed or acted on", async () => {
  const none = (total = 0) => ({ _tag: "records", records: [], total, actions: [] });
  const ends = (printed: string, command: string) =>
    expect(printed.trimEnd().split("\n").at(-1)).toMatch(new RegExp(`: ${command}$`));
  const listed = await run(["task", "list", "--trouble", "folder_full"], () => none());
  expect(listed.code).toBe(0);
  expect(listed.printed).toContain("No task matches");
  ends(listed.printed, "arroxy task list --count-by trouble");
  const paused = await run(["task", "pause", "--trouble", "sign_in:dunmoor"], () => none());
  expect(paused.code).toBe(0);
  expect(paused.calls.map((c) => c.method)).toEqual(["find"]);
  expect(paused.printed).toContain("No task matches");
  ends(paused.printed, "arroxy task list --count-by trouble");
  const site = await run(["task", "pause", "--site", "Ember Quy"], () => none());
  expect(site.printed).toContain("No task matches");
  ends(site.printed, "arroxy task list --count-by site");
  // Any other filter that matches none only says so.
  const state = await run(["task", "list", "--state", "failed"], () => none());
  expect(state.printed.trim()).toBe("No task matches");
});

it("Try now on a trouble's set says what the downloads it let go wait on now: one trying the site, the others following if it gets through, or, where they moved on before one was read, where they are now, never a trouble's code", async () => {
  const ids = { _tag: "task", where: { ids: ["t_1", "t_2"] } };
  const trial = troubleOf("hold", "after_trial", "vimeo");
  const tried = {
    dryRun: false,
    notices: [],
    results: [
      {
        ...refReport(reached, "changed"),
        reach: {
          tasks: { count: 40, of: ids },
          adds: { count: 0, of: { _tag: "add", where: {} } },
        },
      },
    ],
  };
  const r = await run(["task", "try-now", "--trouble", "cooldown:vimeo"], (method, p) =>
    method === "edit"
      ? tried
      : p["groupBy"] !== undefined
        ? {
            _tag: "groups",
            groups: [
              {
                key: { trouble: trial },
                count: 39,
                of: { _tag: "task", where: { trouble: [trial] } },
              },
            ],
          }
        : JSON.stringify(p).includes("after_trial")
          ? { _tag: "records", records: [heldBy("after_trial", { site: "vimeo" })] }
          : troublePage((p["of"] as Obj)["where"] as Obj),
  );
  expect(r.code).toBe(0);
  expect(
    r.calls.find((c) => c.method === "find" && c.payload["groupBy"] !== undefined)?.payload,
  ).toEqual({
    of: ids,
    groupBy: ["trouble"],
  });
  expect(r.printed).toContain(
    "One download is trying vimeo; the other 39 follow if it gets through: 39",
  );

  // The trial held again at once: the 39 waiting on it are back in the
  // cooldown before one of them is read, so they are counted again.
  let counts = 0;
  const raced = await run(["task", "try-now", "--trouble", "cooldown:vimeo"], (method, p) => {
    if (method === "edit") return tried;
    if (p["groupBy"] !== undefined) {
      counts++;
      const groups =
        counts === 1
          ? [
              { key: { trouble: trial }, count: 39 },
              { key: { trouble: cooling }, count: 1 },
            ]
          : [{ key: { trouble: cooling }, count: 40 }];
      return {
        _tag: "groups",
        groups: groups.map((g) => ({
          ...g,
          of: { _tag: "task", where: { trouble: [g.key.trouble] } },
        })),
      };
    }
    return JSON.stringify(p).includes("after_trial")
      ? { _tag: "records", records: [] }
      : troublePage((p["of"] as Obj)["where"] as Obj);
  });
  expect(raced.code).toBe(0);
  expect(raced.printed).not.toMatch(/after_trial|cooldown/);
  expect(raced.printed).toContain("vimeo asked Arroxy to slow down: 40");
});

it("words the queue's line as the window's tray does, from its want and the counts it carries, not from the core's message", async () => {
  // Hand-written, modeled on the queue record (records.ts): `message` is the
  // core's English line, which the words never read.
  const count = (key: string, n: number) => ({
    key: { section: key },
    count: n,
    of: { _tag: "task", where: { section: [key] } },
  });
  const queue = (want: string, downloading: number, needsYou: number) => ({
    _tag: "queue",
    ref: { _tag: "queue" },
    revision: "0",
    message: "the core's English line",
    want,
    notices: [],
    actions: [],
    tasks: [],
    needsPerson: { count: 0, of: { _tag: "task", where: { needsPerson: true } } },
    sections: [count("downloading", downloading)],
    needsYou,
    troubles: [],
    tools: [],
  });
  const line = async (q: object) => (await run(["queue", "show"], () => q)).printed;
  // Bytes all in with only merges and conversions left, as the core says.
  const allIn = { done: 40, total: 40, unit: "bytes", share: 0.99, finishing: true };
  expect(await line({ ...queue("go", 1, 1), progress: allIn })).toContain(
    "queue: 1 finishing · 1 needs you\n",
  );
  expect(await line(queue("go", 3, 2))).toContain("queue: 3 downloading · 2 need you\n");
  expect(await line(queue("go", 1, 1))).toContain("queue: 1 downloading · 1 needs you\n");
  expect(await line(queue("go", 0, 0))).toContain("queue: Nothing downloading\n");
  expect(await line(queue("paused", 2, 1))).toContain(
    "queue: All downloads paused · 1 needs you\n",
  );
});

it("shows the queue's one figure as the window does: the downloads' sizes, how far the work is (its share, else its sizes' ratio), how long is left and how many downloads it leaves out for their sizes, or that the sizes are not known yet", async () => {
  // Hand-written, modeled on the queue record's `progress` (records.ts, base.ts
  // `Progress`): absent while idle.
  const queue = (progress?: object, unsized?: number) => ({
    _tag: "queue",
    ref: { _tag: "queue" },
    revision: "0",
    message: "the core's English line",
    want: "go",
    notices: [],
    actions: [],
    tasks: [],
    needsPerson: { count: 0, of: { _tag: "task", where: { needsPerson: true } } },
    sections: [],
    troubles: [],
    tools: [],
    ...(progress === undefined ? {} : { progress }),
    ...(unsized === undefined ? {} : { unsized }),
  });
  const printed = async (progress?: object, unsized?: number) =>
    (await run(["queue", "show"], () => queue(progress, unsized))).printed;
  const sizes = { done: 12_000_000, total: 40_000_000, unit: "bytes" };
  const inFiveMinutes = new Date(Date.now() + 5 * 60_000 + 5_000).toISOString();
  // The share is how far the work is where a merge or conversion counts; the
  // words stay the downloads' sizes.
  expect(await printed({ ...sizes, share: 0.625, eta: inFiveMinutes })).toContain(
    "  progress: 12 MB of 40 MB · 62% · about 5 min left\n",
  );
  // Without a share, the sizes' ratio; an estimated total says it is one.
  expect(await printed({ ...sizes, estimate: true })).toContain(
    "  progress: 12 MB of about 40 MB · 30%\n",
  );
  expect(await printed({ done: 40_000_000, total: 40_000_000, share: 1 })).toContain(
    "  progress: 40 MB of 40 MB · 100%\n",
  );
  // Nearly done reads 99%, never 100% while work remains.
  expect(await printed({ done: 40_000_000, total: 40_000_000, share: 0.996 })).toContain(
    "  progress: 40 MB of 40 MB · 99%\n",
  );
  // Downloads whose size isn't known while they wait are counted after it.
  expect(await printed(sizes, 2)).toContain(
    "  progress: 12 MB of 40 MB · 30% · 2 more, sizes not known yet\n",
  );
  // A total not known yet.
  expect(await printed({ done: 12_000_000, unit: "bytes" })).toContain(
    "  progress: Finding out the sizes…\n",
  );
  // Idle: no figure.
  expect(await printed()).not.toContain("progress:");
});

it("shows only the fields or parts of a record its --field names, each by its path, reading them through the core's get, and names its flag in a refusal of one", async () => {
  // Hand-written, modeled on the core's get with fields (calls.ts, GotProjected).
  const ref = { _tag: "task", id: "7" };
  const shown = await run(
    ["task", "show", "7", "--field", "state._tag", "--field", "offer.formats"],
    () => ({
      _tag: "projected",
      type: "task",
      ref,
      revision: "1",
      fields: { "state._tag": "active", "offer.formats": [{ id: "v1" }] },
    }),
  );
  expect(shown.calls).toEqual([
    { method: "get", payload: { ref, fields: ["state._tag", "offer.formats"] } },
  ]);
  expect(shown.printed).toContain("state._tag: active");
  expect(shown.printed).toContain('offer.formats: [\n  {\n    "id": "v1"\n  }\n]');
  // Hand-written, modeled on the core's refusal of a name the record type lacks.
  const refused = await run(
    ["task", "show", "7", "--field", "nope"],
    () =>
      new Refused({
        refusal: {
          _tag: "invalid",
          message: "This call isn't valid",
          problems: [{ path: ["fields", 0], code: "field_or_part", message: "a field" }],
        },
      }),
  );
  expect(refused.printed).toContain("  field: ");
  expect(refused.printed).not.toMatch(/fields/);
});

it("names a task as its record names it, and words its line from its state and progress, as the window does, and a setting's by its name, the core's message only for a record this catalog can't read", async () => {
  // Hand-written, modeled on a downloading task's record (records.ts,
  // TaskRecord): its `message` is the core's English line.
  const downloading = {
    ...task7,
    message: "A talk: the core's English line",
    name: "A talk",
    input: { _tag: "link", url: "https://example.com/watch?v=1" },
    summary: { link: "https://example.com/watch?v=1", title: "A talk" },
    section: "downloading",
    state: { _tag: "active" },
    steps: [
      {
        kind: "fetch",
        state: "running",
        progress: { done: 12_000_000, total: 40_000_000, rate: 2_000_000 },
      },
    ],
  };
  const shown = await run(["task", "show", "7"], () => downloading);
  expect(shown.printed).toContain("task 7: A talk: 12 MB of 40 MB · 2 MB/s");
  // The name is the core's, whatever the record's summary and input say.
  expect(
    (await run(["task", "show", "7"], () => ({ ...downloading, name: "The core's name" }))).printed,
  ).toContain("task 7: The core's name: 12 MB of 40 MB · 2 MB/s");
  // Before the site names it, the link it was added by.
  const paused = {
    ...downloading,
    name: "https://example.com/watch?v=1",
    summary: { link: "https://example.com/watch?v=1" },
    state: { _tag: "active", wait: { _tag: "paused", by: "task" } },
  };
  expect((await run(["task", "show", "7"], () => paused)).printed).toContain(
    "task 7: https://example.com/watch?v=1: Paused",
  );
  // A list tells its downloads apart by name.
  const listed = await run(["task", "list"], () => ({
    _tag: "records",
    records: [
      downloading,
      { ...paused, ref: { _tag: "task", id: "8" } },
      {
        ...paused,
        ref: { _tag: "task", id: "9" },
        name: "/home/u/talk.torrent",
        input: { _tag: "file", path: "/home/u/talk.torrent" },
        summary: { title: "" },
      },
    ],
  }));
  expect(listed.printed).toContain("7  A talk: 12 MB of 40 MB · 2 MB/s\n");
  expect(listed.printed).toContain("8  https://example.com/watch?v=1: Paused");
  expect(listed.printed).toContain("9  /home/u/talk.torrent: Paused");
  // A record this catalog can't read, with no steps, keeps the core's line.
  const { steps: _, ...bare } = downloading;
  expect((await run(["task", "show", "7"], () => bare)).printed).toContain(
    "task 7: A talk: the core's English line\n",
  );
  const setting = (key: string) => ({
    _tag: "setting",
    ref: { _tag: "setting", key },
    message: "the core's English name",
    revision: "1",
    notices: [],
    actions: [],
    spec: {},
  });
  expect(
    (await run(["setting", "show", "speed_limit"], () => setting("speed_limit"))).printed,
  ).toContain("setting speed_limit: Speed limit");
  // The settings of a tool's own file and of the encoders' numbers have names too.
  expect(
    (await run(["setting", "show", "tools.ffmpeg"], () => setting("tools.ffmpeg"))).printed,
  ).toContain("setting tools.ffmpeg: Your own FFmpeg, run instead of Arroxy's");
  expect((await run(["setting", "show", "encoders"], () => setting("encoders"))).printed).toContain(
    "setting encoders: What each Conversion quality and speed word means on this computer's encoders",
  );
  expect((await run(["setting", "show", "next_one"], () => setting("next_one"))).printed).toContain(
    "setting next_one: the core's English name",
  );
});

it("task show lists a choice its own layer handed to your defaults under them, as the window does, and says a task pinned before still reads its own", async () => {
  // Hand-written, modeled on TaskRecord's `handed` (records.ts) after Make
  // this your default: the values stay stored in `spec.choices`.
  const shown = (handed: ReadonlyArray<object>) =>
    run(["task", "show", "7"], () => ({
      ...task7,
      spec: { choices: { "quality.height": 720, howMany: 25 } },
      handed,
    }));
  const given = await shown([{ choice: "howMany", to: "defaults" }]);
  expect(given.printed).toContain("  choices:\n    quality.height: 720\n");
  expect(given.printed).toContain("  from your defaults:\n    how-many: 25\n");
  expect(given.printed).not.toMatch(/choices:\n(    .*\n)*    how-many/);
  const pinned = await shown([{ choice: "howMany", to: "defaults", waits: true }]);
  expect(pinned.printed).toContain(
    "    how-many: 25  (this download reads its own until Use current versions)\n",
  );
});

// No command unset one default: Length's flags are its parts' alone, so
// "null unsets a value" reached no flag, and `defaults unset filter.duration`
// read the choice as a library type.
it("set --unset puts each choice it names back to the layer below, as the window's Undo does, and refuses one it also sets; defaults unset of a choice says that command, sending nothing", async () => {
  // Hand-written, modeled on the defaults record (records.ts) after Length
  // was set to at most 1:00 in Settings.
  const defaults = (ref: Obj) => ({
    _tag: "defaults",
    ref,
    revision: "3",
    message: "Your defaults",
    notices: [],
    actions: [],
    spec: { choices: { "filter.duration": { max: 60_000 }, "quality.height": 720 } },
  });
  const sent = async (...args: ReadonlyArray<string>) => {
    const r = await run(["defaults", "set", ...args], (m, p) =>
      m === "get" ? defaults(p["ref"] as Obj) : changed,
    );
    expect(r.code).toBe(0);
    return r.calls.find((c) => c.method === "edit")!.payload["batch"];
  };
  // A layer's patch: `null` inside unsets one choice (writes.ts).
  expect(await sent("--unset", "filter.duration")).toEqual([
    { ref: { _tag: "defaults" }, revision: "3", patch: { choices: { "filter.duration": null } } },
  ]);
  expect(await sent("general", "--unset", "filter.duration", "--unset", "quality.height")).toEqual([
    {
      ref: { _tag: "defaults", libraryType: "general" },
      revision: "3",
      patch: { choices: { "filter.duration": null, "quality.height": null } },
    },
  ]);
  const both = await run(
    ["defaults", "set", "--unset", "quality.height", "--quality.height", "1080"],
    (m, p) => (m === "get" ? defaults(p["ref"] as Obj) : changed),
  );
  expect(both.code).toBe(2);
  expect(both.calls.map((c) => c.method)).not.toContain("edit");
  expect(both.printed).toContain("quality.height");
  // `defaults unset` takes a library type; a choice there is the everyday
  // slip, and the layer `defaults show` lists is the one with no type.
  const slip = await run(["defaults", "unset", "filter.duration"], () => defaults({}));
  expect([slip.code, slip.calls]).toEqual([2, []]);
  expect(slip.printed).toContain("arroxy defaults set --unset filter.duration");
});

it("defaults show says beside a default the active profile sets too that its downloads use the profile's value, as the window does", async () => {
  // Hand-written, modeled on a library type's defaults record (records.ts,
  // `overridden`) after Bring over from old Arroxy 0.7.4 with Lectures active.
  const shown = await run(["defaults", "show", "general"], () => ({
    _tag: "defaults",
    ref: { _tag: "defaults", libraryType: "general" },
    revision: "1",
    message: "Your defaults for the library type general",
    notices: [],
    actions: [],
    spec: { choices: { "names.item": "{uploader}/{title} [{id}]", "quality.height": 720 } },
    version: { seq: 1, at: "2026-12-16T20:00:00Z" },
    overridden: [
      { choice: "names.item", profile: "lectures", value: "{place:03} - {title} [{id}]" },
    ],
  }));
  expect(shown.printed).toContain(
    "  choices:\n    names.item: {uploader}/{title} [{id}]  (profile lectures sets it too; downloads with it use {place:03} - {title} [{id}])\n    quality.height: 720\n",
  );
});

it("task show reads a part to download back as the times its flags take, not milliseconds", async () => {
  // Hand-written, modeled on TaskRecord: a part typed as 1:30 to 1:02:05.
  const shown = await run(["task", "show", "7"], () => ({
    ...task7,
    spec: { choices: { "section.range": { from: 90_000, to: 3_725_000 } } },
  }));
  expect(shown.printed).toContain("  choices:\n    section.range: from 1:30; to 1:02:05\n");
});

it("prints a notice's reason under it: the reading tool's own words, or a coded reason in the catalog's", async () => {
  // Hand-written, modeled on browser_unreadable (codes.ts) as a Linux server
  // core outside a desktop session raises it, and on extra_not_made with the
  // failure that stopped its pass.
  const view = {
    ...newer(),
    names: {
      sites: new Map<string, string>(),
      homes: new Map<string, string>(),
      tools: new Map([["ffmpeg", { name: "FFmpeg", about: "Merges video and sound" }]]),
      engines: new Map<string, string>(),
      places: new Map<string, string>(),
      profiles: noNames.profiles,
    },
  };
  const noticed = {
    ...task7,
    notices: [
      {
        code: "browser_unreadable",
        params: { browser: "chrome", reason: "the system's keyring gave no key" },
        message: "Arroxy can't read the cookies of chrome",
      },
      {
        code: "extra_not_made",
        params: {
          output: "thumbnail",
          reason: {
            code: "engine_error",
            params: { engine: "ffmpeg", output: "thumbnail" },
            message: "The processor broke",
          },
        },
        message: "thumbnail wasn't made",
      },
      // A hold that stopped the pass reads as a hold.
      {
        code: "extra_not_made",
        params: {
          output: "subtitles",
          reason: { code: "cooldown", params: { site: "youtube" }, message: "Too fast" },
        },
        message: "subtitles weren't made",
      },
      // The ends an extra has with no hold or failure in the way read in the catalog's words.
      ...(["dropped", "had", "deleted"] as const).map((code) => ({
        code: "extra_not_made",
        params: { output: "description", reason: { code, message: `The core's ${code}` } },
        message: "description wasn't made",
      })),
      // What a tool said, where Arroxy has no words of its own for it.
      {
        code: "failed_before",
        params: { said: "unable to download video data" },
        message: "It failed in your earlier Arroxy",
      },
      // A notice about a tool goes under the tool, its reason with it.
      {
        code: "browser_unreadable",
        tool: "ffmpeg",
        params: { browser: "firefox", reason: "its profile is locked" },
        message: "Arroxy can't read the cookies of firefox",
      },
    ],
  };
  const shown = await run(["task", "show", "7"], () => noticed, [], undefined, view);
  expect(shown.printed).toContain(
    "  notice: Arroxy can't read the cookies of Chrome\n    why: the system's keyring gave no key\n",
  );
  expect(shown.printed).toContain("  notice: The thumbnail wasn't made\n    why: FFmpeg failed\n");
  expect(shown.printed).toContain(
    "  notice: The subtitles weren't made\n    why: youtube asked Arroxy to slow down\n",
  );
  expect(shown.printed).toContain(
    "  notice: It failed in your earlier Arroxy\n    why: unable to download video data\n",
  );
  for (const why of [
    "You turned it off before it finished",
    "The main file was already downloaded",
    "The main file was deleted",
  ])
    expect(shown.printed).toContain(`  notice: The description wasn't made\n    why: ${why}\n`);
  expect(shown.printed).toContain(
    "  tool FFmpeg (ffmpeg)\n    notice: Arroxy can't read the cookies of Firefox\n      why: its profile is locked\n",
  );
  // Hand-written, modeled on PlanAnswer (plan.ts): the same notice on a plan.
  const planned = await run(["plan", "https://x.test/a"], () => ({
    planned: [
      {
        offer: "none",
        profile: null,
        pin: 0,
        choices: {},
        names: [],
        needs: [],
        notices: [
          {
            id: "n1",
            ...noticed.notices[0],
            cause: "sign_in",
            at: "2026-11-17T00:00:00Z",
            actions: [],
          },
        ],
        actions: [],
      },
    ],
  }));
  expect(planned.printed).toContain(
    "  notice: Arroxy can't read the cookies of Chrome\n    why: the system's keyring gave no key",
  );
});

// A user's own key for a site is a secret: no command takes it on the
// command line, where shell history and process lists keep it; `setting set`
// reads it piped with --stdin or typed at a prompt that shows nothing, sends
// it to the core and prints none of it.
it("sets a site's own key from stdin, never from the command line, and prints none of it", async () => {
  const key = "S3CRET-KEY";
  const piped = new PassThrough();
  piped.end(`${key}\n`);
  vi.spyOn(process, "stdin", "get").mockReturnValue(piped as never);
  const reply = (m: string) =>
    m === "get"
      ? {
          _tag: "setting",
          ref: { _tag: "setting", key: "site_key.tumblr" },
          revision: "1",
          message: "m",
          notices: [],
          actions: [],
          userSet: false,
        }
      : {
          dryRun: false,
          notices: [],
          results: [refReport({ _tag: "setting", key: "site_key.tumblr" }, "changed")],
        };
  const set = await run(["setting", "set", "site_key.tumblr", "--stdin"], reply);
  expect(set.code).toBe(0);
  const sent = set.calls.find((c) => c.method === "edit");
  expect(JSON.stringify(sent)).toContain(key);
  expect(set.printed).not.toContain(key);
  expect(JSON.stringify(set.calls.filter((c) => c.method !== "edit"))).not.toContain(key);
  // No flag takes it, nor --set, nor a raw call's JSON on the command line:
  // each sends nothing, says to pipe it, and prints none of it.
  expect((await run(["setting", "set", "site_key.tumblr", "--value", key], reply)).code).not.toBe(
    0,
  );
  for (const [args, piped] of [
    [["setting", "set", "site_key.tumblr", key], "arroxy setting set site_key.tumblr --stdin"],
    [["setting", "set", "site_key.tumblr", "--stdin", "--set", `value="${key}"`], "--stdin"],
    [["setting", "set", "site_key.tumblr", "--stdin", "--set", `value=${key}`], "--stdin"],
    [
      [
        "call",
        "edit",
        JSON.stringify({
          batch: [{ ref: { _tag: "setting", key: "site_key.tumblr" }, patch: { value: key } }],
        }),
      ],
      "arroxy call edit -",
    ],
  ] as const) {
    const more = new PassThrough();
    more.end("ANOTHER-KEY\n");
    vi.spyOn(process, "stdin", "get").mockReturnValue(more as never);
    const typed = await run(args, reply);
    expect(typed.code, args[0]).not.toBe(0);
    expect(
      typed.calls.filter((c) => c.method === "edit"),
      args[0],
    ).toEqual([]);
    expect(typed.printed, args[0]).toContain(piped);
    expect(typed.printed, args[0]).not.toContain(key);
  }
  // The raw call that the refusal names reads the key from stdin.
  const json = new PassThrough();
  json.end(
    JSON.stringify({
      batch: [{ ref: { _tag: "setting", key: "site_key.tumblr" }, patch: { value: key } }],
    }),
  );
  vi.spyOn(process, "stdin", "get").mockReturnValue(json as never);
  const raw = await run(["call", "edit", "-"], reply);
  expect(raw.code).toBe(0);
  expect(JSON.stringify(raw.calls.find((c) => c.method === "edit"))).toContain(key);
  // Piped with its quotes left off, it isn't JSON: the error says where it
  // broke, at the key's first letter, and quotes none of it.
  const unquoted = JSON.stringify(
    { batch: [{ ref: { _tag: "setting", key: "site_key.tumblr" }, patch: { value: key } }] },
    null,
    2,
  ).replace(`"${key}"`, key);
  for (const args of [
    ["call", "edit", "-"],
    ["call", "edit", "-", "--json"],
  ]) {
    const bad = new PassThrough();
    bad.end(unquoted);
    vi.spyOn(process, "stdin", "get").mockReturnValue(bad as never);
    const broken = await run(args, reply);
    expect(broken.code, args.join(" ")).not.toBe(0);
    expect(broken.calls, args.join(" ")).toEqual([]);
    expect(broken.printed, args.join(" ")).toContain("line 9, column 18");
    expect(broken.printed, args.join(" ")).not.toContain("S3CRET");
  }
  // An empty pipe sets nothing.
  const empty = new PassThrough();
  empty.end();
  vi.spyOn(process, "stdin", "get").mockReturnValue(empty as never);
  const none = await run(["setting", "set", "site_key.tumblr", "--stdin"], reply);
  expect(none.code).not.toBe(0);
  expect(none.calls.filter((c) => c.method === "edit")).toEqual([]);
});

it("sends a speed limit typed as 5M as 5000000 bytes per second, by its command and in a raw call", async () => {
  const ref = { _tag: "setting", key: "speed_limit" };
  const reply = (m: string) =>
    m === "get"
      ? unsetSetting("speed_limit")
      : { dryRun: false, notices: [], results: [refReport(ref, "changed")] };
  const batch = (value: unknown) => [{ ref, patch: { value } }];
  for (const args of [
    ["setting", "set", "speed_limit", "--value", "5M"],
    ["call", "edit", JSON.stringify({ batch: batch("5M") })],
  ]) {
    const sent = (await run(args, reply)).calls.find((c) => c.method === "edit");
    expect(sent?.payload, args.join(" ")).toMatchObject({ batch: batch(5_000_000) });
  }
});

// Kyiv is at +02:00 in December.
it("add --start-at sends a day and time on this computer as the add's start time, ends as done while its download waits for it, saying when it starts, and refuses what is no time or already past, adding nothing", async () => {
  const at = "2099-12-08T00:00:00.000Z";
  const ref = { _tag: "task", id: "t_a" };
  const of = { _tag: "task", where: { ids: ["t_a"] } };
  const wait = {
    _tag: "held",
    message: "Starts at",
    hold: { code: "starts_at", message: "Starts at", params: { at }, movedBy: "arroxy" },
  };
  const args = ["add", "https://x.test/a", "--start-at"];
  // Hand-written, modeled on AddReport and WaitAnswer (calls.ts).
  const added = await run([...args, "2099-12-08 02:00"], (m) =>
    m === "add"
      ? {
          outcome: "created",
          add: { _tag: "add", key: "k" },
          tasks: [{ ref, input: 0, state: { _tag: "queued" } }],
          skipped: [],
          notices: [],
        }
      : m === "wait"
        ? {
            settled: true,
            groups: [{ key: { state: "queued", hold: "starts_at" }, count: 1, of }],
            onPerson: { count: 0, of, tasks: [] },
          }
        : { records: [{ ...task7, ref, name: "One", state: { _tag: "queued", wait } }] },
  );
  expect(added.calls[0]!.payload["schedule"]).toEqual({ _tag: "once", at });
  expect(added.code).toBe(0);
  expect(added.printed).toMatch(/Starts at .*2:00/);
  for (const typed of ["tomorrow", "2026-12-08 02:00"]) {
    const wrong = await run([...args, typed], () => ({}));
    expect(wrong.code, typed).toBe(2);
    expect(wrong.calls, typed).toEqual([]);
  }
});

it("task show says what a list left out and for what, with a command that finds those files, and task wait on one of them says why it was left out and ends as one that brought no file", async () => {
  const list = { site: "youtube", id: "PL1" };
  const where = { add: ["k"], list: [list], leftOut: ["too_short", "too_old"] };
  const of = { _tag: "entry", where };
  // Hand-written, modeled on TaskRecord.leftOut (records.ts) and WaitAnswer.leftOut (calls.ts).
  const leftOut = {
    count: 12,
    message: "from the core",
    of,
    reasons: [
      { code: "too_short", message: "8", params: { count: 8 }, of },
      { code: "too_old", message: "4", params: { count: 4 }, of },
    ],
  };
  const shown = await run(["task", "show", "t_7"], () => ({ ...task7, leftOut }));
  expect(shown.printed).toContain("12 left out: 8 too short, 4 too old");
  const command = /See them: (arroxy entry list .*)/.exec(shown.printed)![1]!;
  const found = await run(shellWords(command).slice(1), () => ({ records: [] }));
  expect(found.calls[0]!.payload["of"]).toEqual(of);

  const waited = await run(["task", "wait", "t_a"], () => ({
    settled: true,
    leftOut: {
      title: "One",
      list: { _tag: "task", id: "t_7" },
      entry: { _tag: "entry", list, at: { id: "e_1" } },
      reason: {
        code: "filter",
        message: "from the core",
        params: { filter: "filter.duration", miss: "short" },
      },
    },
    groups: [],
    onPerson: { count: 0, of: { _tag: "task", id: "t_a" }, tasks: [] },
  }));
  expect(waited.printed).toMatch(/“One” was left out of its list: Filtered out by “.+”/);
  expect(waited.code).toBe(1);
});

it("add --speed-limit 2M gives the downloads it adds a limit of 2000000 bytes per second, and refuses a speed in bits, adding nothing", async () => {
  // Hand-written, modeled on AddReport (calls.ts) for one link added.
  const reply = () => ({
    outcome: "created",
    add: { _tag: "add", key: "k" },
    tasks: [{ ref: { _tag: "task", id: "t_a" }, input: 0, state: { _tag: "queued" } }],
    skipped: [],
    notices: [],
  });
  const add = (limit: string) =>
    run(["add", "https://x.test/a", "--speed-limit", limit, "--no-wait"], reply);
  expect((await add("2M")).calls[0]).toEqual({
    method: "add",
    payload: { inputs: [{ _tag: "link", url: "https://x.test/a" }], speedLimit: 2_000_000 },
  });
  const bits = await add("2Mb");
  expect(bits.code).not.toBe(0);
  expect(bits.calls.filter((c) => c.method === "add")).toEqual([]);
});

it("a raw call's payload saved with a byte order mark is read, and an empty one or one nested too deep to say where it breaks is refused saying so, sending nothing", async () => {
  const ref = '{"ref":{"_tag":"task","id":"7"}}';
  const bom = await run(["call", "get", `\uFEFF${ref}`], () => ({ _tag: "task" }));
  expect(bom.code).toBe(0);
  expect(bom.calls.find((c) => c.method === "get")?.payload).toEqual(JSON.parse(ref));
  for (const [payload, said] of [
    [" \n", "the payload is empty"],
    ["[".repeat(50_000), "nests too deep to say where it breaks"],
  ] as const) {
    const refused = await run(["call", "get", payload], () => ({}));
    expect(refused.code, said).not.toBe(0);
    expect(
      refused.calls.filter((c) => c.method === "get"),
      said,
    ).toEqual([]);
    expect(refused.printed, said).toContain(said);
  }
});

it("a wait that settles while a download still waits for a newer downloader says so and why, and ends with a code of its own, not as done", async () => {
  const of7 = { _tag: "task", where: { ids: ["7"] } };
  const hold = {
    code: "page_unread",
    message: "Can't read xHamster yet",
    params: { site: "xhamster", tool: "yt-dlp", tried: [] },
    cause: "site",
    movedBy: "arroxy",
    since: "2026-12-22T00:00:00Z",
    passes: { startNow: false, tryNow: true },
    actions: [],
  };
  const wait = { _tag: "held", message: hold.message, step: "7.1.probe", output: "main", hold };
  const waiting = { ...task7, state: { _tag: "queued", wait } };
  const r = await run(["task", "wait", "7"], (m) =>
    m === "wait"
      ? {
          settled: true,
          groups: [{ key: { state: "queued", hold: "page_unread" }, count: 1, of: of7 }],
          onPerson: { count: 0, of: of7, tasks: [] },
        }
      : { records: m === "find" ? [waiting] : [] },
  );
  expect(r.code).toBe(6);
  expect(r.printed).toContain("still waits: Can't read xhamster yet");
  expect(r.printed).toContain("Waiting for a yt-dlp update.");
});

it("an add followed while its site is closed says what its downloads, and another add's its link went on with, wait for and until when: once however often their number changes, again when it closes for longer, and nothing of a wait of seconds", async () => {
  // Hand-written, modeled on a held task (outcomes.ts, `Hold`) and, for the
  // queue's troubles, on what a dev core sent a watch of that field alone.
  const now = Date.now();
  const after = (seconds: number) => new Date(now + seconds * 1000).toISOString();
  const heldOn = (id: string, code: string, site: string, until: string) => {
    const hold = {
      code,
      message: "m",
      params: { site },
      cause: "site",
      movedBy: "arroxy",
      since: after(0),
      until,
      passes: { startNow: false, tryNow: true },
      actions: [],
    };
    const wait = { _tag: "held", message: "m", step: `${id}.1.probe`, output: "main", hold };
    const ref = { _tag: "task", id };
    return { ...task7, ref, steps: [], state: { _tag: "queued", wait } };
  };
  const group = (code: string, about: string, more: Obj) => ({
    key: { trouble: { of: "hold", code, about } },
    count: 1,
    of: { _tag: "task", where: { trouble: [{ of: "hold", code, about }] } },
    ...more,
  });
  let closedUntil = after(330);
  // What the queue says now, and a promise of the look at it.
  let looked = Promise.withResolvers<void>();
  const queue = (until: string, count: number, soonest: string) => () => {
    const last = count === 1 ? Promise.resolve() : looked.promise;
    return Effect.promise(async () => {
      await last;
      looked = Promise.withResolvers<void>();
      closedUntil = until;
      return {
        _tag: "projected",
        record: {
          type: "queue",
          ref: { _tag: "queue" },
          revision: "1",
          fields: {
            troubles: [
              group("cooldown", "youtube", { count, until: soonest }),
              group("backoff", "vimeo", { until: after(20) }),
              group("no_answer", "vimeo", { until: after(630) }),
            ],
          },
        },
      };
    });
  };
  const ended = Promise.withResolvers<void>();
  const answer = (settled: boolean) => ({
    settled,
    groups: [],
    onPerson: { count: 0, of: { _tag: "task", where: {} }, tasks: [] },
  });
  const find = (p: Obj) => {
    const where = (p["of"] as Obj)["where"] as Obj;
    if (p["groupBy"] !== undefined)
      return {
        _tag: "groups",
        groups:
          where["add"] === undefined
            ? [group("no_answer", "vimeo", {})]
            : [group("backoff", "vimeo", {}), group("cooldown", "youtube", {})],
      };
    const { code } = (where["trouble"] as ReadonlyArray<Obj>)[0]!;
    if (code === "cooldown") looked.resolve();
    return {
      _tag: "records",
      records: [
        code === "cooldown"
          ? heldOn("7", code, "youtube", closedUntil)
          : code === "backoff"
            ? heldOn("8", code, "vimeo", after(20))
            : heldOn("9", String(code), "vimeo", after(630)),
      ],
    };
  };
  const r = await run(
    ["add", "https://x.test/a"],
    (m, p) =>
      m === "add"
        ? {
            outcome: "created",
            add: { _tag: "add", key: "k" },
            tasks: [{ ref: task7.ref, input: 0, state: { _tag: "queued" } }],
            skipped: [],
            notices: [],
          }
        : m === "wait"
          ? p["timeout"] === undefined
            ? Effect.as(
                Effect.promise(() => ended.promise),
                answer(true),
              )
            : answer(false)
          : m === "find"
            ? find(p)
            : task7,
    (p) => {
      const of = p["of"] as Obj;
      if (of["_tag"] === "add")
        return [
          { _tag: "record", record: { _tag: "add", repeats: [{ input: 0, task: "9" }] } },
          staysOpen,
        ];
      return of["_tag"] !== "queue" || !(p["fields"] as ReadonlyArray<string>).includes("troubles")
        ? [staysOpen]
        : [
            // Another add's wait of seconds on the same trouble hides none of a longer one.
            { _tag: "reset" },
            queue(after(330), 1, after(20)),
            { _tag: "live" },
            queue(after(335), 2, after(335)),
            queue(after(1230), 3, after(1230)),
            () =>
              Effect.promise(async () => {
                await looked.promise;
                // Once the look's line is out, which waits for nothing more.
                setImmediate(ended.resolve);
                return { _tag: "live" };
              }),
            staysOpen,
          ];
    },
  );
  expect(r.printed.match(/task \d .*still waits: .*/g)?.toSorted()).toEqual([
    "task 7 still waits: youtube asked Arroxy to slow down (tries again in 20 minutes)",
    "task 7 still waits: youtube asked Arroxy to slow down (tries again in 5 minutes)",
    "task 9 still waits: No answer from vimeo (tries again in 10 minutes)",
  ]);
});

it("a wait on a download that is cancelled ends as failed, not as done, so a script that goes on to use its file stops; while others go on, as still going", async () => {
  const of = { _tag: "task", where: { ids: ["7"] } };
  const waited = (settled: boolean, ...states: ReadonlyArray<string>) =>
    run(["task", "wait", "7"], (m) =>
      m === "wait"
        ? {
            settled,
            groups: states.map((state) => ({ key: { state }, count: 1, of })),
            onPerson: { count: 0, of, tasks: [] },
          }
        : { records: [] },
    ).then((r) => r.code);
  expect(await waited(true, "cancelled")).toBe(1);
  expect(await waited(false, "cancelled", "active")).toBe(5);
});

it("prints what the core names by code in the client catalog's words, a site or tool by its name, and a code the catalog lacks in the core's own words", async () => {
  // Hand-written: a core whose English differs from the client catalog's,
  // as a rewording or a translation there makes it (ARCHITECTURE.md,
  // Contract and handshake, "Everything the core names is a code with parameters"); each expected line is
  // `en.json`'s words for its code, and `polish`, which no catalog has, the
  // core's own.
  const view = {
    ...newer(),
    names: {
      sites: new Map([["youtube", "YouTube"]]),
      homes: new Map<string, string>(),
      tools: new Map([["ffmpeg", { name: "FFmpeg", about: "Merges video and sound" }]]),
      engines: new Map<string, string>(),
      places: new Map<string, string>(),
      profiles: noNames.profiles,
    },
  };
  const failed = {
    ...task7,
    notices: [{ code: "duplicate", message: "Seen before" }],
    actions: [
      { code: "retry", message: "Go again", call: polishCall },
      { code: "polish", message: "Polish it", call: polishCall },
    ],
    state: {
      _tag: "failed",
      ended: "2026-11-09T00:00:00Z",
      failure: {
        code: "engine_error",
        params: { engine: "ffmpeg", output: "media" },
        message: "The processor broke",
        actions: [],
      },
    },
  };
  const shown = await run(["task", "show", "7"], () => failed, [], undefined, view);
  expect(shown.printed).toContain("failure: FFmpeg failed");
  expect(shown.printed).toContain("notice: Already had: ended as a duplicate");
  expect(shown.printed).toContain("arroxy task retry 7  Retry");
  expect(shown.printed).toContain("arroxy task polish 7  Polish it");
  // Hand-written, modeled on a task held for a slot and for its site (outcomes.ts).
  const held = (hold: Obj) => ({
    ...task7,
    state: { _tag: "active", wait: { _tag: "held", message: hold["message"], hold } },
  });
  const slot = {
    code: "slot",
    params: { resource: "network" },
    message: "No free network slot",
    actions: [],
  };
  expect(
    (await run(["task", "show", "7"], () => held(slot), [], undefined, view)).printed,
  ).toContain("wait: Waiting for a free download slot");
  const paused = {
    ...task7,
    state: { _tag: "queued", wait: { _tag: "paused", by: "add", message: "Paused by add" } },
  };
  expect((await run(["task", "show", "7"], () => paused, [], undefined, view)).printed).toContain(
    "wait: Paused with any downloads added with it",
  );
  const cooldown = {
    code: "cooldown",
    params: { site: "youtube" },
    message: "Slowing down",
    actions: [],
  };
  expect(
    (await run(["task", "show", "7"], () => held(cooldown), [], undefined, view)).printed,
  ).toContain("wait: YouTube asked Arroxy to slow down");
  // A site that gives no answer says a VPN or proxy may be needed, if the
  // computer is online, and its fix names the setting.
  const noAnswer = {
    code: "no_answer",
    params: { site: "youtube" },
    message: "No answer from youtube",
    actions: [{ code: "show_setting", params: { setting: "route" }, message: "Settings" }],
  };
  const quiet = (await run(["task", "show", "7"], () => held(noAnswer), [], undefined, view))
    .printed;
  expect(quiet).toContain(
    "wait: No answer from YouTube\n  to do: If you're online, a VPN or proxy may be needed to reach YouTube:",
  );
  expect(quiet).toContain("arroxy task show-setting 7 --from hold  Settings");
  const where = await run(["task", "show-setting", "7", "--from", "hold"], () => held(noAnswer));
  expect(where.printed.trim()).toBe("See the setting:\n  arroxy setting show route");
  // A hold only a person lifts says what to do and what follows; one that moves by itself says nothing more.
  const signInHold = {
    code: "sign_in",
    params: { site: "youtube", why: "sign_in", tried: [] },
    message: "Waiting for a sign-in",
    actions: [],
  };
  const waiting = (await run(["task", "show", "7"], () => held(signInHold), [], undefined, view))
    .printed;
  expect(waiting).toContain("wait: Waiting for a sign-in to YouTube");
  expect(waiting).toContain(
    "to do: YouTube shows this only to people who are signed in. Sign in to YouTube, and the download goes on by itself.",
  );
  // A wait Arroxy only guessed at says what each downloader answered, and Try now is trying without a sign-in.
  const guessed = {
    ...signInHold,
    params: {
      site: "youtube",
      why: "unknown",
      tried: [
        { engine: "gallery-dl", identity: "anonymous", answer: "refused" },
        { engine: "yt-dlp", identity: "anonymous", answer: "unreadable" },
      ],
    },
  };
  const guessedHeld = held(guessed);
  const tryable = {
    ...guessedHeld,
    state: {
      ...guessedHeld.state,
      wait: {
        ...guessedHeld.state.wait,
        hold: { ...guessedHeld.state.wait.hold, passes: { startNow: false, tryNow: true } },
      },
    },
    actions: [{ code: "try_now", message: "Try now", call: polishCall }],
  };
  const reasoned = (await run(["task", "show", "7"], () => tryable, [], undefined, view)).printed;
  expect(reasoned).toContain("tried: Not signed in, gallery-dl was refused.\n");
  expect(reasoned).toContain("         Not signed in, yt-dlp couldn't read YouTube's page.\n");
  expect(reasoned).toContain("or try without a sign-in: arroxy task try-now 7");
  // A shared key's spent allowance says whose it is and names the command
  // that sets a key of the person's own, which is piped in, never typed in it.
  const allowance = (own: boolean, site = "tumblr") => ({
    code: "allowance",
    params: { site, engine: "gallery-dl", at: "2026-12-03T00:00:00Z", own },
    message: "Allowance",
    actions:
      own || site !== "tumblr"
        ? []
        : [{ code: "use_own_key", message: "Use your own tumblr key", params: { site } }],
  });
  const shared = (
    await run(["task", "show", "7"], () => held(allowance(false)), [], undefined, view)
  ).printed;
  expect(shared).toContain(
    "to do: gallery-dl reads tumblr with a key everyone who uses it shares.",
  );
  expect(shared).toContain("or use a key of your own: arroxy setting set site_key.tumblr --stdin");
  const yours = (await run(["task", "show", "7"], () => held(allowance(true)), [], undefined, view))
    .printed;
  expect(yours).toContain("to do: The download goes on by itself when it resets.");
  expect(yours).not.toContain("a key of your own");
  // A site where no key of the person's own can be set names no command.
  const unkeyed = (
    await run(["task", "show", "7"], () => held(allowance(false, "instagram")), [], undefined, view)
  ).printed;
  expect(unkeyed).toContain(
    "to do: gallery-dl reads instagram with a key everyone who uses it shares. The download goes on by itself when it resets.\n",
  );
  expect(unkeyed).not.toContain("site_key");
  // Try now is the task's when another step's hold passes it: this wait isn't passed by it.
  const notPassed = { ...tryable, state: { ...guessedHeld.state } };
  expect(
    (await run(["task", "show", "7"], () => notPassed, [], undefined, view)).printed,
  ).not.toContain("try without a sign-in");
  // A wait over in moments has nothing to explain.
  const backoff = { ...cooldown, code: "backoff", message: "Trying again shortly" };
  expect(
    (await run(["task", "show", "7"], () => held(backoff), [], undefined, view)).printed,
  ).not.toContain("to do:");
  // An add that ends with tasks on a person (exit 3) says what each waits
  // for, a held one in its hold's words, naming each by its title and never
  // with the core's English headline, and a held one the command that shows
  // what it needs; hand-written, modeled on
  // WaitAnswer (calls.ts).
  const signIn = {
    code: "sign_in",
    params: { site: "youtube", why: "unknown", tried: [] },
    message: "Needs a sign-in",
    cause: "sign_in",
    movedBy: "person",
    since: "2026-11-09T00:00:00Z",
    passes: { startNow: false, tryNow: false },
    actions: [],
  };
  const of7 = { _tag: "task", where: { add: ["k"] } };
  const added = await run(
    ["add", "https://x.test/a"],
    (m) =>
      m === "add"
        ? {
            outcome: "created",
            add: { _tag: "add", key: "k" },
            tasks: [{ ref: task7.ref, input: 0, state: { _tag: "active" } }],
            skipped: [],
            notices: [],
          }
        : m === "get"
          ? { ...task7, ref: { _tag: "task", id: "8" } }
          : {
              settled: true,
              groups: [{ key: { state: "active" }, count: 2, of: of7 }],
              onPerson: {
                count: 2,
                of: of7,
                tasks: [
                  {
                    ref: { _tag: "task", id: "8" },
                    title: "Another video",
                    message: "Another video: Asking",
                    state: {
                      _tag: "active",
                      wait: {
                        _tag: "question",
                        message: "Asking",
                        movedBy: "person",
                        cause: "choice",
                        step: "8.1.probe",
                      },
                    },
                  },
                  {
                    ref: task7.ref,
                    title: "A video",
                    message: "A video: Downloading",
                    state: {
                      _tag: "active",
                      wait: {
                        _tag: "held",
                        message: "Held",
                        step: "7.1.fetch",
                        output: "main",
                        hold: signIn,
                      },
                    },
                  },
                ],
              },
            },
    [],
    undefined,
    view,
  );
  expect(added.code).toBe(3);
  expect(added.printed).toContain('task 8 "Another video" needs you: Waiting for an answer');
  // A held one names the command that shows what it needs; a question is asked below.
  expect(added.printed).toContain(
    'task 7 "A video" needs you: Waiting for a sign-in to YouTube\n  see what it needs: arroxy task show 7\n',
  );
  expect(added.printed).not.toContain("arroxy task show 8");
  expect(added.printed).not.toContain("Asking");
  expect(added.printed).not.toContain("Downloading");
  // A write's report: what a ref skipped, and the actions it offers.
  const report = await run(
    ["task", "polish", "7"],
    (method) =>
      method === "get"
        ? task7
        : {
            dryRun: false,
            notices: [],
            results: [
              refReport(task7.ref, "refused", {
                skipped: [
                  {
                    code: "changed_since",
                    message: "Stale",
                    count: 1,
                    of: task7.ref,
                    changed: task7.ref,
                  },
                ],
                actions: [
                  { code: "retry", message: "Go again", call: polishCall },
                  { code: "sign_in", params: { site: "YouTube" }, message: "Sign in to YouTube" },
                ],
              }),
            ],
          },
    [],
    undefined,
    view,
  );
  expect(report.printed).toContain("skipped: Changed since you last saw it; look again");
  expect(report.printed).toContain(`  Retry: ${editLine(polishCall.batch)}`);
  expect(report.printed).toContain("  Sign in: in the Arroxy app");
});

it("result trim and extract-audio fill the action's choices slot with the choice flags and --set, over the choices its call carries, and say what the add added", async () => {
  // Hand-written, modeled on a result's listed action (library.ts, `resultRecord`).
  const ref = { _tag: "result", id: "r1" };
  const record = {
    _tag: "result",
    ref,
    revision: "1",
    message: "One",
    actions: [
      {
        code: "extract_audio",
        message: "Extract audio",
        call: { _tag: "add", inputs: [{ _tag: "result", id: "r1" }], choices: { kind: "audio" } },
        slots: [{ at: ["choices"], need: "choices" }],
        outcome: "copy",
      },
    ],
  };
  // The add's answer as the core gives it (contract `AddReport`).
  const added = {
    outcome: "created",
    tasks: [
      {
        ref: { _tag: "task", id: "t1" },
        input: 0,
        state: { _tag: "queued", wait: { _tag: "turn", message: "Waiting its turn" } },
      },
    ],
    skipped: [],
    notices: [],
  };
  const sent = await run(
    ["result", "extract-audio", "r1", "--set", 'quality.codec="opus"'],
    (m) => (m === "get" ? record : added),
    [],
  );
  expect(sent.calls.at(-1)!.payload).toMatchObject({
    inputs: [{ _tag: "result", id: "r1" }],
    choices: { kind: "audio", "quality.codec": "opus" },
  });
  expect(sent.printed).toContain("task t1");
  // The flags the noun's help gives as its example.
  const trimmed = await run(
    ["result", "trim", "r1", "--section.range-from", "0:30", "--section.range-to", "1:30"],
    (m) =>
      m === "get"
        ? {
            ...record,
            actions: [
              {
                code: "trim",
                message: "Trim",
                call: { _tag: "add", inputs: [{ _tag: "result", id: "r1" }], choices: {} },
                slots: [{ at: ["choices"], need: "choices" }],
                outcome: "copy",
              },
            ],
          }
        : { outcome: "added", tasks: [], skipped: [], notices: [] },
    [],
  );
  expect(trimmed.calls.at(-1)!.payload).toMatchObject({
    choices: { "section.range": { from: 30_000, to: 90_000 } },
  });
  // A choice a filter's or the folder slot's flag took first is refused, never dropped or misread.
  const clashing = async (flag: string, value: string) =>
    run(
      ["result", "extract-audio", "r1", flag, value],
      (m) => (m === "get" ? record : { outcome: "added", tasks: [], skipped: [], notices: [] }),
      [],
    );
  for (const [flag, value] of [
    ["--kind", "audio"],
    ["--folder", "/tmp/x"],
  ] as const) {
    const refused = await clashing(flag, value);
    expect(refused.calls.filter((c) => c.method !== "get")).toEqual([]);
    expect(refused.printed).toContain(
      `extract-audio: ${flag.slice(2)} is a choice here, which --set writes: --set ${flag.slice(2)}=<JSON value>`,
    );
  }
  const both = await run(
    ["result", "extract-audio", "r1", "--kind", "audio", "--folder", "/tmp/x"],
    (m) => (m === "get" ? record : { outcome: "added", tasks: [], skipped: [], notices: [] }),
    [],
  );
  expect(both.printed).toContain("kind, folder are choices here");
  // With no choice given the call goes as the core wrote it.
  const bare = await run(
    ["result", "extract-audio", "r1"],
    (m) => (m === "get" ? record : { outcome: "added", tasks: [], skipped: [], notices: [] }),
    [],
  );
  expect(bare.calls.at(-1)!.payload).toMatchObject({ choices: { kind: "audio" } });
});

it("a result action that remakes the file asks first, naming the remake, refuses without --yes where it can't ask, and follows the add as arroxy add does, --no-wait returning at once", async () => {
  // Hand-written, modeled on a result's listed remake (library.ts) and plan's answer (contract `PlanAnswer`).
  const call = {
    _tag: "add",
    inputs: [{ _tag: "result", id: "r1" }],
    choices: { kind: "as_served" },
  };
  const record = {
    _tag: "result",
    ref: { _tag: "result", id: "r1" },
    revision: "1",
    message: "One",
    actions: [
      {
        code: "change_container",
        message: "Change container",
        call,
        slots: [{ at: ["choices"], need: "choices" }],
        outcome: "in_place",
        deletes: true,
      },
    ],
  };
  const tasks = { _tag: "task", where: { add: "k" } };
  const answer = (m: string) =>
    m === "get"
      ? record
      : m === "plan"
        ? { planned: [{ input: 0, outcome: "in_place" }] }
        : m === "wait"
          ? {
              settled: true,
              groups: [{ key: { state: "failed" }, count: 1, of: tasks }],
              onPerson: { count: 0, of: tasks, tasks: [] },
            }
          : {
              outcome: "created",
              add: { _tag: "add", key: "k" },
              tasks: [{ ref: { _tag: "task", id: "t1" }, input: 0, state: { _tag: "queued" } }],
              skipped: [],
              notices: [],
            };
  const args = ["result", "change-container", "r1", "--set", 'container.video="mkv"'];
  const sends = (r: { calls: ReadonlyArray<{ method: string; payload: unknown }> }) =>
    r.calls.filter((c) => c.method === "add");
  // Piped, it can't ask: nothing is sent.
  const piped = await run(args, answer, []);
  expect(sends(piped)).toEqual([]);
  expect(piped.code).not.toBe(0);
  expect(piped.printed).toContain("--yes");
  // At a terminal it says what the remake does and asks; no is no add.
  const no = await run(args, answer, [], [[/to the trash/, "n"]]);
  expect(sends(no)).toEqual([]);
  const yes = await run(args, answer, [], [[/to the trash/, "y"]]);
  expect(sends(yes)).toHaveLength(1);
  // The plan sorts the very add that is sent.
  const planned = yes.calls.find((c) => c.method === "plan")!.payload as Obj;
  expect(planned["of"]).toEqual({ _tag: "add", ...(sends(yes)[0]!.payload as Obj) });
  // The plan decides, not the record: a copy is sent unasked.
  const copy = await run(
    args,
    (m) => (m === "plan" ? { planned: [{ input: 0, outcome: "copy" }] } : answer(m)),
    [],
  );
  expect(sends(copy)).toHaveLength(1);
  // --yes sends it unasked, and the add is followed: a task that failed fails the command.
  const followed = await run([...args, "--yes"], answer, []);
  expect(followed.calls.map((c) => c.method)).toContain("wait");
  expect(followed.code).not.toBe(0);
  const left = await run([...args, "--yes", "--no-wait"], answer, []);
  expect(left.calls.map((c) => c.method)).not.toContain("wait");
  expect(left.code).toBe(0);
  // A remake this core can't make yet is named with why, and nothing is sent.
  const unbuilt = await run(
    [...args, "--yes"],
    (m) =>
      m === "plan"
        ? { planned: [{ input: 0, outcome: "not_built", notBuilt: "repack" }] }
        : answer(m),
    [],
  );
  expect(sends(unbuilt)).toEqual([]);
  expect(unbuilt.code).not.toBe(0);
  expect(unbuilt.printed).toContain(
    "Change container can't change this file in place yet: repacking it into a container that would re-encode or drop one of its streams",
  );
});

it("shows each step's attempt: its downloader or engine by name, who and where it went out as, and whether it carried the site's proof, and why each format", async () => {
  // Hand-written, modeled on a task's steps (records.ts): a probe that ran
  // signed in through a proxy, a fetch whose attempt went without a proof,
  // and a step with no attempt yet.
  const withSteps = {
    ...task7,
    steps: [
      {
        id: "t_7.1.probe",
        kind: "probe",
        state: "done",
        outputs: [],
        attempt: {
          n: 1,
          engine: "yt-dlp",
          identity: "signed_in",
          route: "proxy",
          siteProof: "sent",
        },
      },
      {
        id: "t_7.1.fetch",
        kind: "fetch",
        state: "running",
        outputs: ["media"],
        attempt: {
          n: 2,
          engine: "yt-dlp",
          identity: "anonymous",
          route: "direct",
          siteProof: "none",
        },
      },
      {
        id: "t_7.1.subtitles",
        kind: "subtitles",
        state: "done",
        outputs: ["subtitles"],
        attempt: { n: 1, engine: "yt-dlp", identity: "anonymous", route: "direct" },
      },
      {
        id: "t_7.1.segments",
        kind: "segments",
        state: "done",
        outputs: [],
        attempt: { n: 1, engine: "sponsorblock", identity: "anonymous", route: "direct" },
      },
      {
        id: "t_7.1.thumbnail",
        kind: "thumbnail",
        state: "done",
        outputs: ["thumbnail"],
        attempt: { n: 1, engine: "thumbnails", identity: "anonymous", route: "direct" },
      },
      { id: "t_7.1.deliver", kind: "deliver", state: "planned", outputs: ["media"] },
    ],
    picks: [
      {
        part: "v",
        kind: "picture",
        format: "299",
        by: "ranked",
        reasons: [{ code: "height", message: "The highest picture", verdict: "met" }],
      },
    ],
  };
  // The names the core serves (hand-written, modeled on its schema's).
  const view = {
    ...newer(),
    names: {
      sites: new Map([["sponsorblock", "SponsorBlock"]]),
      homes: new Map<string, string>(),
      tools: new Map<string, { name: string; about: string }>(),
      engines: new Map([["thumbnails", "Arroxy"]]),
      places: new Map<string, string>(),
      profiles: noNames.profiles,
    },
  };
  const shown = await run(["task", "show", "7"], () => withSteps, [], undefined, view);
  expect(shown.printed).toContain(
    "probe: attempt 1 with yt-dlp, signed in, through a proxy, site proof sent",
  );
  // An engine that is no tool reads by the core's name for it.
  expect(shown.printed).toContain("segments: attempt 1 with SponsorBlock, not signed in, direct\n");
  expect(shown.printed).toContain("thumbnail: attempt 1 with Arroxy, not signed in, direct\n");
  expect(shown.printed).toContain(
    "fetch: attempt 2 with yt-dlp, not signed in, direct, no site proof",
  );
  // An attempt that asked for no proof says nothing of one.
  expect(shown.printed).toContain("subtitles: attempt 1 with yt-dlp, not signed in, direct\n");
  expect(shown.printed).not.toContain("deliver:");
  expect(shown.printed).toContain(
    "picture v: format 299, picked by, in order:\n      The highest picture, or the closest to the limit: met",
  );
});

it("shows each pass by what it does and its state, a conversion with where it ran and which encoder, and while it runs how far it is and the time left", async () => {
  // The steps of a real core's task that converted on the processor after
  // the graphics card failed (records.ts, Step), with a merge before it.
  const converting = (convert: Obj) => ({
    ...task7,
    steps: [
      { id: "t_7.1.merge", kind: "pass", state: "done", outputs: ["media"], op: "merge" },
      { id: "t_7.1.pass", kind: "pass", state: "running", outputs: ["media"], ...convert },
      { id: "t_7.1.deliver", kind: "deliver", state: "planned", outputs: ["media"] },
    ],
  });
  const shown = async (convert: Obj) =>
    (await run(["task", "show", "7"], () => converting(convert))).printed;
  const running = await shown({
    op: "convert_picture",
    progress: { done: 123.8, total: 300.0, unit: "seconds", rate: 5.61 },
    encoder: { on: "cpu", name: "x264" },
  });
  expect(running).toContain("  Join picture and sound: finished\n");
  // 176.2 seconds of the video left at 5.61 a second.
  expect(running).toContain(
    "  Convert the picture: running now, on the processor (x264), 41%, about 31 s left\n",
  );
  // No rate yet: how far, and no time left; on the graphics card.
  expect(
    await shown({
      op: "convert_picture",
      progress: { done: 30, total: 300, unit: "seconds" },
      encoder: { on: "gpu", name: "Apple VideoToolbox" },
    }),
  ).toContain(
    "  Convert the picture: running now, on the graphics card (Apple VideoToolbox), 10%\n",
  );
  // Before Media has read its inputs a pass says only that it works on the files.
  expect(await shown({})).toContain("  Work on the files: running now\n");
});

it("names a pass that makes one of a download's own files by that file", async () => {
  const own = (output: string, state: string, part?: string) => ({
    id: `t_7.1.output.${output}${part ?? ""}`,
    kind: "pass",
    state,
    outputs: [output],
    ...(part === undefined ? {} : { part }),
  });
  const shown = (
    await run(["task", "show", "7"], () => ({
      ...task7,
      steps: [
        own("subtitles", "done"),
        own("thumbnail", "running"),
        own("description", "planned"),
        own("metadata", "done"),
        own("list_files", "done"),
        own("list_files", "done", "nfo"),
        own("list_files", "running", "image"),
        own("media", "done", "subtitle:en"),
        { id: "t_7.1.other", kind: "pass", state: "done", outputs: ["a file a newer core makes"] },
      ],
    }))
  ).printed;
  expect(shown).toContain("  Write the subtitle files: finished\n");
  expect(shown).toContain("  Make the thumbnail: running now\n");
  expect(shown).toContain("  Write the description: later\n");
  expect(shown).toContain("  Write the info file for media servers: finished\n");
  expect(shown).toContain("  Make the list's own files: finished\n");
  expect(shown).toContain("  Write the list's info file: finished\n");
  expect(shown).toContain("  Make the list's image: running now\n");
  expect(shown.match(/Write the subtitle files: finished/g)).toHaveLength(2);
  expect(shown).toContain("  Work on the files: finished\n");
});

it("shows the result a done task made, whether its files are still there, where its file is and what the download got, its images counted where the core counts them", async () => {
  // Hand-written, modeled on a done task's record (records.ts, TaskRecord's `result`).
  const done = {
    ...task7,
    state: { _tag: "done", ended: "2026-11-09T00:00:00Z" },
    result: { ref: { _tag: "result", id: "r_1" }, state: "not_found", size: 96_400_000 },
  };
  const shown = await run(["task", "show", "7"], () => done);
  expect(shown.printed).toContain("result: r_1, Missing from a mounted volume, 96 MB");
  const post = { ...done, result: { ...done.result, state: "present", size: 12_288, images: 3 } };
  const shownPost = await run(["task", "show", "7"], () => post);
  expect(shownPost.printed).toContain(
    "result: r_1, Its files are where Arroxy recorded them, 3 images, 12 kB",
  );
  // Finding the file is an everyday job: its path under the result, as Show in folder has it.
  const found = await run(["task", "show", "7"], () => ({
    ...post,
    actions: [{ code: "show_folder", params: { path: "/m/One.mkv" }, message: "Show /m/One.mkv" }],
  }));
  expect(found.printed).toContain(
    "result: r_1, Its files are where Arroxy recorded them, 3 images, 12 kB\n    download: /m/One.mkv\n",
  );
  // Beside the count, the images' own bytes, as Done says them, not the post's total.
  const withAttachments = {
    ...post,
    result: { ...post.result, size: 50_000_000, imagesSize: 12_288 },
  };
  const shownImages = await run(["task", "show", "7"], () => withAttachments);
  expect(shownImages.printed).toContain(
    "result: r_1, Its files are where Arroxy recorded them, 3 images, 12 kB",
  );
});

it("shows where each of a result's files is, by its kind as plan names it, and says which one isn't there, and which drive one waits for while it isn't connected", async () => {
  // Hand-written, modeled on a result record (records.ts, ResultRecord) of a post of two images
  // and a subtitle track.
  const file = (path: string, state: string, output = "media", more: Obj = {}) => ({
    output,
    path,
    volume: "v_1",
    size: 4096,
    hash: "h",
    state,
    ...more,
  });
  const result = {
    _tag: "result",
    ref: { _tag: "result", id: "r_1" },
    revision: "0",
    message: "Post post",
    notices: [],
    actions: [],
    item: { site: "fixture", id: "post" },
    parts: ["image:1", "image:2"],
    partCopy: false,
    libraryType: "general",
    state: "present",
    gone: false,
    files: [
      file("/home/u/Downloads/Post post [post].jpg", "present"),
      file("/home/u/Downloads/Post post [post] 2.jpg", "not_found"),
      file("/home/u/Downloads/Post post [post].en.srt", "present", "subtitles"),
      file("/media/u/USB/Post post [post].jpg", "offline", "thumbnail", { drive: "USB" }),
      file("/media/u/USB/Post post [post].description", "offline", "description"),
    ],
    formats: [],
    leftOut: [],
    made: "2026-11-09T00:00:00Z",
  };
  const shown = (await run(["result", "show", "r_1"], () => result)).printed;
  expect(shown).toContain("  download: /home/u/Downloads/Post post [post].jpg\n");
  expect(shown).toContain(
    "  download: /home/u/Downloads/Post post [post] 2.jpg (Missing from a mounted volume)\n",
  );
  expect(shown).toContain("  subtitles: /home/u/Downloads/Post post [post].en.srt\n");
  expect(shown).toContain(
    "  thumbnail: /media/u/USB/Post post [post].jpg (on USB, not connected)\n",
  );
  // The core names no drive it has no record of.
  expect(shown).toContain(
    "  description: /media/u/USB/Post post [post].description (On a volume that isn't mounted)\n",
  );
});

// An action with a slot of the kind `need` at its folder (hand-written,
// modeled on outcomes.ts' `Action`).
const slotAt = ["batch", 0, "patch", "folder"];
const withSlot = (need: string) => ({
  ...task7,
  actions: [{ ...task7.actions[0], slots: [{ at: slotAt, need }] }],
});

it("exits 2 when the action's folder slot gets no --folder", async () => {
  const without = await run(["task", "polish", "7"], () => withSlot("folder"));
  expect(without.code).toBe(2);
});

it("says to update the CLI for a slot of a kind from a newer core, sending nothing", async () => {
  const unknown = await run(["task", "polish", "7", "--folder", "here"], () => withSlot("colour"));
  expect(unknown.code).toBe(1);
  expect(unknown.printed).toContain("(colour): update the CLI");
  expect(unknown.calls.map((c) => c.method)).toEqual(["get"]);
});

it("fills a profile action's name and omit slots from --name, --omit and --include, refuses a row it doesn't list, and prints its change rows", async () => {
  // Hand-written, modeled on Save as new's action (outcomes.ts, `Action`,
  // `ChoiceChange`): its rows, the call with the rows marked `leftOut`
  // pre-written at the omit slot, and the name the core suggests.
  const call = (omit: ReadonlyArray<string>) => ({
    _tag: "edit",
    batch: [{ ref: { _tag: "profile" }, patch: { name: "Work (edited)", omit } }],
  });
  const withProfile = {
    ...task7,
    profileActions: [
      {
        code: "save_as_profile",
        message: "Save as new profile",
        call: call(["folder"]),
        slots: [
          { at: ["batch", 0, "patch", "name"], need: "name" },
          { at: ["batch", 0, "patch", "omit"], need: "omit" },
        ],
        changes: [
          { choice: "quality.frameRate", before: { value: "any", source: "automatic" }, after: 60 },
          { choice: "quality.height", before: { source: "set" }, after: 1080 },
          {
            choice: "folder",
            before: { value: "~/Videos", source: "set" },
            after: "/x",
            leftOut: true,
          },
        ],
      },
      // Make this your default: a row the download keeps its own value for.
      {
        code: "make_default",
        message: "Make this your default",
        call: call([]),
        slots: [{ at: ["batch", 0, "patch", "omit"], need: "omit" }],
        changes: [
          {
            choice: "quality.height",
            before: { value: 720, source: "set" },
            after: 1080,
            stays: "type_defaults",
          },
        ],
      },
    ],
  };
  const answer = (m: string) => (m === "get" ? withProfile : changed);
  const patchOf = (r: Awaited<ReturnType<typeof run>>) =>
    (r.calls[1]!.payload["batch"] as Array<{ patch: Obj }>)[0]!.patch;
  const plain = await run(["task", "save-as-profile", "7"], answer);
  expect(plain.calls[1]!.payload).toEqual({ batch: call(["folder"]).batch });
  const edited = await run(
    [
      "task",
      "save-as-profile",
      "7",
      "--name",
      "Mine",
      "--omit",
      "quality.frame-rate",
      "--include",
      "folder",
    ],
    answer,
  );
  expect(patchOf(edited)).toEqual({ name: "Mine", omit: ["quality.frameRate"] });
  // A flag the action has no slot for is a usage error, not dropped.
  const stray = await run(["task", "polish", "7", "--name", "x"], () => task7);
  expect(stray.code).toBe(2);
  expect(stray.printed).toContain("takes no --name");
  // --omit alone adds to the rows the core already leaves out.
  const added = await run(["task", "save-as-profile", "7", "--omit", "quality.frame-rate"], answer);
  expect(patchOf(added)).toEqual({ name: "Work (edited)", omit: ["folder", "quality.frameRate"] });
  const unknown = await run(["task", "save-as-profile", "7", "--omit", "quality.colour"], answer);
  expect(unknown.code).toBe(2);
  expect(unknown.printed).toContain(
    "quality.colour is not one of the rows: quality.frame-rate, quality.height, folder",
  );
  expect(unknown.calls.map((c) => c.method)).toEqual(["get"]);
  const shown = await run(["task", "show", "7"], answer);
  expect(shown.printed).toContain("quality.frame-rate: any (Automatic) -> 60");
  expect(shown.printed).toContain("quality.height: nothing set -> 1080");
  expect(shown.printed).toContain(
    "folder: ~/Videos (yours) -> /x  left out: --include to write it",
  );
  expect(shown.printed).toContain(
    "quality.height: 720 (yours) -> 1080  stays as it is for this download: a library type's defaults set another value",
  );
});

it("lists an action the core holds unavailable with its reason, a remake's as the window words it and a missing file's as its state", async () => {
  // Hand-written, modeled on a remake task's Retry while another remake of its
  // result hasn't ended (`being_made`) and on an offline result's copy
  // (contract `Action.unavailable`).
  const held = (code: string, message: string, unavailable: string) => ({
    code,
    message,
    call: polishCall,
    unavailable,
  });
  const remake = {
    ...task7,
    actions: [
      { code: "polish", message: "Polish it", call: polishCall },
      held("retry", "Retry", "being_made"),
    ],
  };
  const shown = await run(["task", "show", "7"], () => remake);
  expect(shown.printed).toMatch(/task retry 7.*not now: This file is already set to be made again/);
  // Only the held action carries the reason.
  expect(shown.printed).not.toMatch(/task polish 7.*not now/);
  const offline = {
    _tag: "result",
    ref: { _tag: "result", id: "r1" },
    revision: "1",
    message: "One",
    actions: [held("make_copy", "Make copy", "offline")],
  };
  const file = await run(["result", "show", "r1"], () => offline);
  expect(file.printed).toMatch(/make-copy r1.*not now: On a volume that isn't mounted/);
});

it("sends an action marked confirm only with --yes when it can't ask", async () => {
  const confirming = { ...task7, actions: [{ ...task7.actions[0], confirm: true, deletes: true }] };
  const answer = (method: string) => (method === "get" ? confirming : changed);
  const unconfirmed = await run(["task", "polish", "7", "--no-input"], answer);
  expect(unconfirmed.code).toBe(2);
  expect(unconfirmed.calls.map((c) => c.method)).toEqual(["get"]);
  const confirmed = await run(["task", "polish", "7", "--yes"], answer);
  expect(confirmed.code).toBe(0);
  // The report reads the changed task back, to say what it is now.
  expect(confirmed.calls.map((c) => c.method)).toEqual(["get", "edit", "get"]);
  // A set's action marked confirm, as one that deletes over several tasks is
  // (FindPage's first page, calls.ts).
  const reach = { _tag: "task", where: { reach: "r1" } };
  const page = {
    _tag: "records",
    records: [task7],
    total: 2,
    actions: [
      {
        code: "polish",
        message: "Polish them",
        reach: { count: 2, of: reach },
        call: { _tag: "edit", batch: [{ ref: reach, patch: { polish: true } }] },
        confirm: true,
        deletes: true,
      },
    ],
  };
  const unconfirmedSet = await run(["task", "polish", "--state", "failed", "--no-input"], (m) =>
    m === "find" ? page : changed,
  );
  expect(unconfirmedSet.code).toBe(2);
  expect(unconfirmedSet.calls.map((c) => c.method)).toEqual(["find"]);
});

it("sends nothing for a set's action the core lists with nothing to reach, and says why and what it left out", async () => {
  // Hand-written, modeled on a set's Retry when every failed download waits for
  // another remake of its file (tasks.ts, `setActions`: reach 0, `leftOut`, `unavailable`).
  const reach = { _tag: "task", where: { reach: "r1" } };
  const page = {
    _tag: "records",
    records: [task7],
    total: 1,
    actions: [
      {
        code: "polish",
        message: "Polish them",
        reach: { count: 0, of: reach },
        leftOut: { count: 2, of: { _tag: "task", where: { reach: "r2" } } },
        unavailable: "being_made",
        call: { _tag: "edit", batch: [{ ref: reach, patch: { polish: true } }] },
      },
    ],
  };
  const r = await run(["task", "polish", "--state", "failed", "--no-input"], (m) =>
    m === "find" ? page : changed,
  );
  expect(r.code).not.toBe(0);
  expect(r.calls.map((c) => c.method)).toEqual(["find"]);
  expect(r.printed).toContain("polish would reach no download now");
  // The reason is said once: the left-out tail carries it.
  expect(r.printed).not.toContain("not now");
  expect(r.printed).toContain(
    "(2 downloads left out: their files are already set to be made again)",
  );
});

it("a folder of the person's own is added, synced and taken out by the path its shell reads, and what lies in it listed", async () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-own-")));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const own = path.join(dir, "My videos");
  fs.mkdirSync(own);
  const typed = path.relative(process.cwd(), own);
  // Hand-written, modeled on the folder's record (records.ts, `OwnFolderRecord`).
  const ref = { _tag: "own_folder", id: "d_1" };
  const folder = {
    _tag: "own_folder",
    ref,
    revision: "1",
    message: "My videos",
    notices: [],
    actions: [
      {
        code: "sync_folder",
        message: "Sync",
        call: { _tag: "edit", batch: [{ ref, patch: { sync: true } }] },
      },
      {
        code: "remove_folder",
        message: "Take out of the Library; its files stay",
        call: { _tag: "remove", batch: [{ ref }] },
      },
    ],
    path: own,
    driveAway: false,
    state: "idle",
    lastSync: { seen: 2, new: 0, changed: 0, gone: 1 },
    files: 3,
    toRead: 0,
    subtitlesToRead: 0,
    notFound: 1,
    unreadable: 0,
  };
  const sent = async (args: ReadonlyArray<string>) => {
    const r = await run(args, (m, p) =>
      m === "find"
        ? { _tag: "records", records: (p["of"] as Obj)["_tag"] === "own_folder" ? [folder] : [] }
        : m === "get"
          ? folder
          : { dryRun: false, results: [], notices: [] },
    );
    return r;
  };
  const last = async (args: ReadonlyArray<string>) => (await sent(args)).calls.at(-1);
  expect(await last(["folder", "add", typed])).toMatchObject({
    method: "edit",
    payload: { batch: [{ ref: { _tag: "own_folder" }, patch: { path: own } }] },
  });
  expect(await last(["folder", "sync", typed])).toMatchObject({
    payload: { batch: [{ ref, patch: { sync: true } }] },
  });
  expect(await last(["folder", "take-out", "My videos"])).toMatchObject({
    method: "remove",
    payload: { batch: [{ ref }] },
  });
  expect(await last(["library", "list", "--in-folder", typed])).toMatchObject({
    payload: { of: { where: { inFolder: ["d_1"] } } },
  });
  // A name that fits none is refused, never read as a folder with nothing in it.
  const typo = await sent(["library", "list", "--in-folder", "My vidoes"]);
  expect(typo.code).toBe(1);
  expect(typo.calls.map((c) => (c.payload["of"] as Obj)["_tag"])).toEqual(["own_folder"]);
  expect((await sent(["folder", "list"])).printed).toContain(
    `${own}  (3 files · nothing new · 1 not found)`,
  );
});

it("library remove moves nothing before a yes: it says how many files would go and what stays and why, then sends back what it listed; what its drive has no trash for goes only on a yes to that", async () => {
  // Hand-written, modeled on the dry run and the removal of a playlist one of
  // whose videos the person got by itself too (calls.ts, `TrashQuestion`).
  const ref = { _tag: "item", site: "youtube", id: "PL1" };
  const noReach = {
    tasks: { count: 0, of: { _tag: "task", where: { ids: [] } } },
    adds: { count: 0, of: { _tag: "add", where: { ids: [] } } },
  };
  const report = (more: Obj) => ({
    ref,
    outcome: "removed",
    changed: [],
    skipped: [],
    reach: noReach,
    notices: [],
    ...more,
  });
  const listed = { batch: [{ ref, revision: "3", listed: "q_1" }] };
  const item = {
    _tag: "item",
    ref,
    revision: "3",
    message: "Bread",
    notices: [],
    actions: [
      {
        code: "move_to_trash",
        message: "Move to trash",
        call: { _tag: "remove", batch: [{ ref, revision: "3" }], dryRun: true },
      },
    ],
  };
  const trash = {
    listed: "q_1",
    things: 4,
    files: 4,
    notFound: 1,
    stays: [{ item: { ...ref, id: "v2" }, title: "Rolls", why: "direct" }],
    staying: 1,
  };
  const yes = {
    code: "trash_listed",
    message: "Move to trash",
    call: { _tag: "remove", ...listed },
  };
  const remove = (args: ReadonlyArray<string>, typed?: readonly [string, string], q: Obj = {}) =>
    run(
      ["library", "remove", "youtube/PL1", ...args],
      (m, p) =>
        m === "get"
          ? item
          : p["dryRun"] === true
            ? {
                dryRun: true,
                results: [
                  report({ actions: [yes], ...q, trash: { ...trash, ...(q["trash"] as Obj) } }),
                ],
                notices: [],
              }
            : { dryRun: false, results: [report({})], notices: [] },
      [],
      typed === undefined ? undefined : [typed],
    );
  const sent = (r: { calls: ReadonlyArray<{ method: string; payload: Obj }> }) =>
    r.calls.filter((c) => c.method === "remove" && c.payload["dryRun"] !== true);
  const stays = "Stays: Rolls (you got it by itself too)";
  for (const r of [await remove(["--no-input"]), await remove([], ["these 3 files", "n"])]) {
    expect(sent(r)).toEqual([]);
    expect(r.code).toBe(2);
    // One of the four is gone already.
    expect(r.printed).toContain("3 files would go to the trash");
    expect(r.printed).toContain("1 file is no longer there");
    expect(r.printed).toContain(stays);
  }
  for (const r of [await remove(["--yes"]), await remove([], ["these 3 files", "y"])]) {
    expect(sent(r).map((c) => c.payload)).toEqual([listed]);
    expect(r.code).toBe(0);
    expect(r.printed).toContain(stays);
  }

  // On a drive with no trash, nothing goes but for good, which --yes never says.
  const forGood = { batch: [{ ref, revision: "3", forGood: ["/nas/Bread.mp4"] }] };
  const noTrash = {
    // As a dry run's is, though no file would go.
    outcome: "removed",
    trash: { files: 0, notFound: 0, stays: [{ item: ref, title: "Bread", why: "no_trash" }] },
    skipped: [
      {
        code: "goes_for_good",
        message: "/nas/Bread.mp4 would be deleted for good: Its drive has no trash",
        params: { path: "/nas/Bread.mp4", why: "no_trash" },
        count: 1,
        of: { _tag: "result", id: "r1" },
      },
    ],
    actions: [
      {
        code: "delete_for_good",
        message: "Delete for good",
        deletes: true,
        confirm: true,
        call: { _tag: "remove", ...forGood },
      },
    ],
  };
  const scripted = await remove(["--yes", "--no-input"], undefined, noTrash);
  expect(sent(scripted)).toEqual([]);
  expect(scripted.printed).toContain(commandLine(["arroxy", "call", "remove", jsonWord(forGood)]));
  expect(scripted.printed).not.toContain(": removed");
  expect(scripted.code).toBe(1);
  for (const r of [
    await remove(["--for-good"], undefined, noTrash),
    await remove([], ["for good?", "y"], noTrash),
  ])
    expect(sent(r).map((c) => c.payload)).toEqual([forGood]);
});

it("deletes files their drive's trash won't take only on a typed yes or --for-good, never --yes, and reports the whole removal", async () => {
  // Hand-written, modeled on a set's removal in front.ts (`resultRemoval`):
  // one of two went to the trash, and the other's drive has none.
  const noReach = {
    tasks: { count: 0, of: { _tag: "task", where: { ids: [] } } },
    adds: { count: 0, of: { _tag: "add", where: { ids: [] } } },
  };
  const set = { _tag: "result", where: { site: ["youtube"] } };
  const its = { _tag: "result", id: "r2" };
  const forGood = { batch: [{ ref: its, revision: "4", forGood: ["/usb/Two.mp4"] }] };
  const page = {
    _tag: "records",
    records: [],
    total: 2,
    actions: [
      {
        code: "remove",
        message: "Remove",
        deletes: true,
        reach: { count: 2, of: set },
        call: { _tag: "remove", batch: [{ ref: set }] },
      },
    ],
  };
  const some = {
    results: [
      {
        ref: set,
        outcome: "removed",
        changed: [],
        skipped: [
          {
            code: "goes_for_good",
            message:
              "/usb/Two.mp4 would be deleted for good: The trash takes no files from its folder",
            params: { path: "/usb/Two.mp4", why: "no_trash" },
            count: 1,
            of: its,
          },
        ],
        reach: noReach,
        notices: [],
        actions: [
          {
            code: "delete_for_good",
            message: "Delete for good",
            deletes: true,
            confirm: true,
            call: { _tag: "remove", ...forGood },
          },
        ],
      },
    ],
    notices: [],
    dryRun: false,
  };
  const gone = {
    results: [
      { ref: its, outcome: "removed", changed: [], skipped: [], reach: noReach, notices: [] },
    ],
    notices: [],
    dryRun: false,
  };
  const removal = async (flags: ReadonlyArray<string>, typed?: string) => {
    const r = await run(
      ["result", "remove", "--set", 'site=["youtube"]', ...flags],
      (m, p) =>
        m === "find"
          ? page
          : (p["batch"] as ReadonlyArray<Obj>)[0]!["forGood"] !== undefined
            ? gone
            : some,
      [],
      typed === undefined ? undefined : [["for good?", typed]],
    );
    return { ...r, removes: r.calls.filter((c) => c.method === "remove").map((c) => c.payload) };
  };
  const first = { batch: [{ ref: set }] };
  const scripted = await removal(["--yes"]);
  expect(scripted.removes).toEqual([first]);
  expect(scripted.printed).toContain("/usb/Two.mp4");
  expect(scripted.printed).toContain(commandLine(["arroxy", "call", "remove", jsonWord(forGood)]));
  const no = await removal([], "n");
  // Said before the question, so whoever leaves at it knows.
  expect(no.printed.indexOf("/usb/Two.mp4")).toBeLessThan(no.printed.indexOf("[y/N]"));
  expect(no.removes).toEqual([first]);
  for (const yes of [await removal([], "y"), await removal(["--for-good", "--json"])]) {
    expect(yes.removes).toEqual([first, forGood]);
  }
  const { printed } = await removal(["--for-good", "--json"]);
  const { results } = JSON.parse(printed).value;
  expect(results.map((r: Obj) => [r["ref"], r["outcome"], r["skipped"]])).toEqual([
    [set, "removed", []],
    [its, "removed", []],
  ]);
});

it("says a verb doesn't apply and lists what a record (what deletes last) or a filtered set offers instead, as commands reaching the same records, and exits 1", async () => {
  // Hand-written: task7 with a Remove the core marks `deletes`, listed first.
  const removable = {
    ...task7,
    actions: [
      {
        code: "remove",
        message: "Remove it",
        deletes: true,
        call: { _tag: "remove", batch: [{ ref: task7.ref }] },
      },
      ...task7.actions,
    ],
  };
  const r = await run(["task", "cancel", "7"], () => removable);
  expect(r.code).toBe(1);
  expect(r.printed).toContain("cancel doesn't apply to this task now.");
  expect(r.printed).toContain("arroxy task polish 7");
  expect(r.printed.indexOf("Polish it")).toBeLessThan(r.printed.indexOf("Remove from list"));
  expect(r.calls.map((c) => c.method)).toEqual(["get"]);
  // Hand-written, modeled on FindPage's first page of a set (calls.ts): one
  // action, Polish, over the set's reach.
  const reach = { _tag: "task", where: { reach: "r1" } };
  const page = {
    _tag: "records",
    records: [task7],
    total: 1,
    actions: [
      {
        code: "polish",
        message: "Polish it",
        reach: { count: 1, of: reach },
        call: { _tag: "edit", batch: [{ ref: reach, patch: { polish: true } }] },
      },
    ],
  };
  // A filter with two values, a span given by a flag per end, and one that
  // takes JSON, which has no flag.
  const filter = [
    "--state",
    "failed",
    "--state",
    "paused",
    "--paused-by",
    "queue",
    "--ended-after",
    "2026-11-01T00:00:00Z",
    "--set",
    `origin=${jsonWord(["12"])}`,
  ];
  const set = await run(["task", "cancel", ...filter], () => page);
  expect(set.code).toBe(1);
  expect(set.printed).toContain("cancel doesn't apply to this set now.");
  expect(set.printed).toContain(
    `${commandLine(["arroxy", "task", "polish", ...filter])}  Polish it`,
  );
  expect(set.calls.map((c) => c.method)).toEqual(["find"]);
});

it("queue show lists each tool by its name, with the key a command takes, its state and a setup's progress, and under it the core's notices about it and why none installs the user's own, the core's other notices, each with its fixes and marked when it needs the user, and show-folder prints the folder a notice names", async () => {
  // Hand-written, modeled on the queue's record (records.ts): its tools and
  // the core's notices, a tool's naming it with Set up again
  // (codes.ts).
  const retry = {
    code: "retry_tool",
    params: { tool: "gallery-dl" },
    message: "Set up gallery-dl again",
    call: {
      _tag: "edit",
      batch: [{ ref: { _tag: "queue" }, patch: { retryTool: "gallery-dl" }, revision: "3" }],
    },
  };
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Downloading",
    notices: [
      {
        id: "manifest_stale",
        code: "manifest_stale",
        message: "Arroxy couldn't check for newer tools",
        actions: [],
      },
      {
        id: "tool_check_failed:gallery-dl",
        code: "tool_check_failed",
        message: "gallery-dl keeps arriving damaged",
        tool: "gallery-dl",
        noInstall: "no_manager",
        actions: [retry],
      },
      {
        id: "no_tool_for_platform:bgutils",
        code: "no_tool_for_platform",
        message: "BgUtils has no build for this computer",
        tool: "bgutils",
        needsPerson: true,
        actions: [],
      },
      {
        id: "tool_blocked:ffmpeg",
        code: "tool_blocked",
        message: "Something on this computer removes FFmpeg from /data/tools",
        tool: "ffmpeg",
        // Show folder (codes.ts): only the person's own computer shows a
        // folder, so it has no call.
        actions: [
          { ...retry, params: { tool: "ffmpeg" }, message: "Set up FFmpeg again" },
          { code: "show_folder", params: { path: "/data/tools" }, message: "Show /data/tools" },
        ],
      },
    ],
    actions: [],
    tools: [
      // The version that runs, and the newest when that isn't it.
      {
        tool: "yt-dlp",
        version: "2026.10.20",
        newest: "2026.11.01",
        state: "updating",
        progress: { done: 40, total: 100, unit: "bytes" },
      },
      { tool: "ffmpeg", newest: "8.0", state: "offline" },
      { tool: "gallery-dl", newest: "1.31.2", state: "failed" },
    ],
  };
  // The tools' names on the core's schema (hand-written, modeled
  // on its `tools`), which the CLI reads with the rest of it.
  const view = readSchema({
    ...(served() as object),
    tools: [
      { tool: "yt-dlp", name: "yt-dlp", about: "Downloads video" },
      { tool: "ffmpeg", name: "FFmpeg", about: "Merges video and sound" },
      { tool: "bgutils", name: "BgUtils", about: "Makes site proofs" },
    ],
  } as never);
  const r = await run(["queue", "show"], () => queue, [], undefined, view);
  expect(r.printed).toContain(
    "  notice: Arroxy couldn't check for newer tools\n  tool yt-dlp 2026.10.20: Updating (newest 2026.11.01), 40%",
  );
  expect(r.printed).toContain(
    "  tool FFmpeg (ffmpeg): Waiting for an internet connection (newest 8.0)\n    notice: Something on this computer removes FFmpeg from /data/tools\n",
  );
  // Why no command installs the user's own, under the notice that
  // says why Arroxy's can't run.
  expect(r.printed).toContain(
    "  tool gallery-dl: Setting up failed (newest 1.31.2)\n    notice: gallery-dl keeps arriving damaged\n    No package manager Arroxy can use to install it is on the computer Arroxy runs on",
  );
  // A tool with no row is listed for its notice; one only the user can get
  // past is marked, as Needs you counts it.
  expect(r.printed).toContain(
    "  tool BgUtils (bgutils)\n    notice: BgUtils has no build for this computer (needs you)",
  );
  expect(r.printed).toContain("--from notice:tool_check_failed:gallery-dl");
  expect(r.printed).toContain(
    "arroxy queue show-folder --from notice:tool_blocked:ffmpeg  Show /data/tools",
  );
  // A terminal can't open a folder: it prints the one an antivirus
  // exclusion takes, sending nothing.
  const shown = await run(
    ["queue", "show-folder", "--from", "notice:tool_blocked:ffmpeg"],
    () => queue,
  );
  expect({ code: shown.code, printed: shown.printed.trim() }).toEqual({
    code: 0,
    printed: "/data/tools",
  });
  expect(shown.calls.map((c) => c.method)).toEqual(["get"]);
});

it("queue show tells which Arroxy is installed and lists its release notes once, release-notes says which command reads them, and dismiss sends the notice's Dismiss", async () => {
  // Hand-written, modeled on the core's queue record with its `updated`
  // notice (codes.ts): the release notes' page, which a client opens, on the
  // notice and the record alike, and Dismiss.
  const page = "https://github.com/antonio-orionus/arroxy/releases/tag/v1.2.0";
  const whatsNew = {
    code: "release_notes",
    params: { version: "1.2.0", page },
    message: "See what's new in 1.2.0",
  };
  const dismiss = {
    code: "dismiss",
    message: "Dismiss",
    call: {
      _tag: "edit",
      batch: [{ ref: { _tag: "queue" }, patch: { dismiss: ["updated:1.2.0"] }, revision: "3" }],
    },
  };
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Downloading",
    notices: [
      {
        id: "updated:1.2.0",
        code: "updated",
        message: "You now have Arroxy 1.2.0",
        actions: [whatsNew, dismiss],
      },
    ],
    actions: [whatsNew],
    tools: [],
  };
  const r = await run(["queue", "show"], () => queue);
  expect(r.printed).toContain("notice: You now have Arroxy 1.2.0");
  expect(r.printed.split("\n").filter((l) => l.includes("See what's new"))).toEqual([
    "  arroxy queue release-notes  See what's new",
  ]);
  // A terminal opens no page: it says which command reads the notes, sending nothing.
  const notes = await run(["queue", "release-notes"], () => queue);
  expect({ code: notes.code, printed: notes.printed.trim() }).toEqual({
    code: 0,
    printed: "Read what's new:\n  arroxy notes show",
  });
  expect(notes.calls.map((c) => c.method)).toEqual(["get"]);
  const gone = await run(["queue", "dismiss"], (method) =>
    method === "get" ? queue : { results: [{ ref: { _tag: "queue" }, outcome: "changed" }] },
  );
  expect(gone.calls.at(-1)).toEqual({
    method: "edit",
    payload: { batch: dismiss.call.batch },
  });
});

it("a message's path in the home folder is printed whole, since a script reads it and a ~ in quotes opens nothing", () => {
  const served = wordingOf({ ...noNames, home: "/home/u" });
  const full = { code: "folder_full", params: { path: "/home/u/Videos" }, message: "" };
  expect(served.code("hold", full as never)).toBe("No room in /home/u/Videos");
});

it("install-tool prints the command to run and where to run it, from the notice about the tool, sending nothing", async () => {
  // Hand-written, modeled on the core's install_tool action (codes.ts), on
  // the notice about the tool alone.
  const install = {
    code: "install_tool",
    params: { tool: "gallery-dl", manager: "homebrew", command: "brew install gallery-dl" },
    message: "Install gallery-dl with Homebrew",
  };
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Downloading",
    notices: [
      {
        id: "tool_check_failed:gallery-dl",
        code: "tool_check_failed",
        message: "gallery-dl keeps arriving damaged",
        tool: "gallery-dl",
        actions: [install],
      },
    ],
    actions: [],
    tools: [],
  };
  const r = await run(["queue", "install-tool", "--tool", "gallery-dl"], () => queue);
  expect({ code: r.code, printed: r.printed.trim() }).toEqual({
    code: 0,
    printed: "Run this in a terminal on the computer Arroxy runs on:\n  brew install gallery-dl",
  });
  expect(r.calls.map((c) => c.method)).toEqual(["get"]);
});

it("queue show prints that this is the new Arroxy and what came over from the earlier Arroxy and what didn't under What's new, and choose-sites prints how to set a site to read the browser that came over, sending nothing", async () => {
  // Hand-written, modeled on the core's choose_sites action (codes.ts) on
  // What's new after old Arroxy's browser sign-ins came over.
  const choose = {
    code: "choose_sites",
    params: { browser: "firefox" },
    message: "Choose the sites that read Firefox's sign-ins",
  };
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Downloading",
    notices: [
      {
        id: "updated:1.0.0",
        code: "updated",
        message: "You now have Arroxy 1.0.0",
        params: {
          version: "1.0.0",
          imported: {
            came: { settings: 2, profiles: 1, signInSource: true },
            left: [{ code: "queue" }, { code: "profile_subfolder", profile: "Lectures" }],
          },
        },
        actions: [choose],
      },
    ],
    actions: [],
    tools: [],
  };
  // A Mac's core that serves no Pictures: the folders are those it serves, by that computer's names.
  const view = {
    ...newer(),
    names: {
      ...noNames,
      places: new Map([
        ["downloads", "/Users/a/Downloads"],
        ["videos", "/Users/a/Movies"],
      ]),
    },
  };
  const shown = await run(["queue", "show"], () => queue, [], undefined, view);
  expect(shown.printed).toContain(
    [
      "  notice: You now have Arroxy 1.0.0",
      "    This is the new Arroxy, rebuilt from the ground up, so some things work differently.",
      "    Brought over from your earlier Arroxy: your settings, 1 profile, and where your sign-ins come from",
      "    Unless you set a folder, new downloads go to Downloads or Movies, sorted by kind",
      "    Profiles no longer add a subfolder: “Lectures” now saves straight into the download folder",
      "    Not brought over: your queue",
    ].join("\n"),
  );
  const r = await run(["queue", "choose-sites"], () => queue);
  expect({ code: r.code, printed: r.printed.trim() }).toEqual({
    code: 0,
    printed:
      "To have a site read Firefox's sign-ins, run this with its key in place of youtube (`arroxy signin list --every` shows each site's key):\n  arroxy signin set youtube --mode browser",
  });
  expect(r.calls.map((c) => c.method)).toEqual(["get"]);
});

// The import's question after old Arroxy, from a terminal: show prints it
// with the names bring takes, and bring answers with what it names.
describe("arroxy import", () => {
  // Hand-written, modeled on the core's ImportRecord (records.ts) for old
  // Arroxy 0.7.4's settings with a speed limit and a custom profile.
  const question = {
    _tag: "import",
    ref: { _tag: "import" },
    revision: "r1",
    message: "Choose what comes over from old Arroxy",
    notices: [],
    actions: [],
    groups: [
      {
        group: "network",
        changes: [{ on: "setting", key: "speed_limit", value: 2_097_152 }],
        left: [{ code: "socks4_proxy" }],
      },
      { group: "preferences", changes: [{ on: "device", key: "theme", value: "dark" }], left: [] },
    ],
    profiles: [
      {
        id: "3f6c2a9e",
        name: "Lectures",
        profile: "lectures",
        made: true,
        changes: false,
        hidden: false,
        shown: false,
        active: true,
        left: [],
      },
    ],
    left: [{ code: "queue" }, { code: "history" }],
  };
  const answered = {
    dryRun: false,
    results: [
      {
        ref: { _tag: "import" },
        outcome: "changed",
        changed: [["groups"], ["profiles"]],
        skipped: [],
        reach: {
          tasks: { count: 0, of: { _tag: "task", where: {} } },
          adds: { count: 0, of: { _tag: "add", where: {} } },
        },
        notices: [],
      },
    ],
    notices: [],
  };
  const patchOf = (r: { calls: ReadonlyArray<{ method: string; payload: unknown }> }) =>
    (
      ((r.calls.find((c) => c.method === "edit")?.payload ?? {}) as Obj)["batch"] as
        | Array<Obj>
        | undefined
    )?.[0]?.["patch"];

  it("show says under a language an earlier Arroxy had, as Settings' Language box does, that Arroxy has no words for it yet, and nothing for English", async () => {
    // The core names the language that has no words (records.ts, ImportRecord's `lacking`).
    const asked = (language: string, lacking?: string) => ({
      ...question,
      groups: [
        {
          group: "preferences",
          changes: [
            { on: "device", key: "language", value: language, ...(lacking ? { lacking } : {}) },
          ],
          left: [],
        },
      ],
    });
    const finnish = await run(["import", "show"], () => asked("fi-FI", "fi"));
    expect(finnish.printed).toContain(
      "      language: Finnish (Finland)\n      Arroxy has no Finnish words yet, so it shows the system's language, or English if it has no words for that either.\n      To ask Arroxy's makers for Finnish: arroxy vote language fi",
    );
    // Once the vote for it went, from any client, it says so in place of the command.
    const voted = await run(["import", "show"], () => {
      const q = asked("fi-FI", "fi");
      const [g] = q.groups;
      return { ...q, groups: [{ ...g, changes: [{ ...g!.changes[0], asked: true }] }] };
    });
    expect(voted.printed).toContain("      Asked Arroxy's makers for Finnish already");
    expect(voted.printed).not.toContain("arroxy vote language fi");
    const english = await run(["import", "show"], () => asked("en"));
    expect(english.printed).toContain("      language: English\n");
    expect(english.printed).not.toContain("has no");
  });

  it("show words a language the runtime has no name for as the client namer does, showing its code", async () => {
    // As every client's namer words it (client names.ts, `languageWords`).
    const r = await run(["import", "show"], () => ({
      ...question,
      groups: [
        {
          group: "preferences",
          changes: [{ on: "device", key: "language", value: "xyz" }],
          left: [],
        },
      ],
    }));
    expect(r.printed).toContain("      language: Language \u201cxyz\u201d\n");
  });

  // `import show` printed a setting's value as the contract has it, not in Settings' words,
  // and a built-in profile by its key.
  it("show says each value it would bring in Settings' words, as it is where Settings shows it so, and a built-in profile by its name", async () => {
    const shown = await run(["import", "show"], () => ({
      ...question,
      groups: [
        {
          group: "network",
          changes: [
            { on: "setting", key: "sign_in_use", value: "better" },
            { on: "setting", key: "speed_limit", value: 2_000_000 },
          ],
          left: [],
        },
        {
          group: "preferences",
          changes: [
            { on: "device", key: "closeToTray", value: false },
            { on: "defaults", key: "quality.hdr", value: "avoid" },
            { on: "defaults", key: "folder", value: "videos/Arroxy" },
          ],
          left: [],
        },
      ],
      profiles: [
        { ...question.profiles[0]!, profile: "builtin.1080p", made: false, changes: true },
      ],
    }));
    for (const line of [
      "      sign_in_use: Also for a better file",
      "      speed_limit: 2 MB/s",
      "      closeToTray: Off",
      "      quality.hdr: Avoid HDR",
      "      folder: videos/Arroxy",
    ])
      expect(shown.printed).toContain(`${line}\n`);
    expect(shown.printed).toContain("changes the built-in 1080p video");
  });

  it("show names under a profile each setting a group brings that the profile's downloads take their own value of", async () => {
    // The core names them (records.ts, ImportRecord's `over`).
    const r = await run(["import", "show"], () => ({
      ...question,
      profiles: [
        { ...question.profiles[0], over: [{ key: "names.item", value: "{place:03} - {title}" }] },
      ],
    }));
    expect(r.printed).toContain(
      "    3f6c2a9e: Lectures, a new profile, lectures, the profile you downloaded with, which becomes this computer's\n" +
        "      its downloads use its own names.item: {place:03} - {title}",
    );
  });

  // Hand-written, modeled on the core's record (records.ts, ImportRecord).
  const oldData = (downloads: object, signIns: object, more: object) => ({
    ...question,
    profiles: [],
    left: [],
    groups: [
      { group: "old_downloads", changes: [], left: [], downloads },
      { group: "explore_sign_ins", changes: [], left: [], signIns },
    ],
    ...more,
  });
  const asksAgain = oldData(
    { state: "offered", finished: 40, unfinished: 3, unreadable: 1 },
    {
      state: "offered",
      sites: [
        { site: "youtube", state: "brings" },
        { site: "vimeo", state: "ended" },
      ],
    },
    { second: true },
  );

  it("show counts the old downloads and names the sites whose sign-in can come over, and once answered says how each went", async () => {
    const asked = await run(["import", "show"], () => asksAgain);
    expect(asked.printed).toContain("import: bring over what stayed in your earlier Arroxy?");
    expect(asked.printed).toContain(
      "      40 finished, 3 unfinished, which come over paused, 1 that can't be read\n",
    );
    expect(asked.printed).toContain("      signed in to: youtube\n");
    expect(asked.printed).toContain("      signed out already: vimeo\n");
    expect(asked.printed).toContain("      --all leaves these out: add --group explore_sign_ins");
    expect(asked.printed).toContain("arroxy import leave-behind brings nothing");
    expect(asked.printed).not.toContain("start-fresh");
    // A list that can't be read is still offered: nothing failed to come over yet.
    const unread = await run(["import", "show"], () =>
      oldData(
        { state: "failed", finished: 0, unfinished: 0, unreadable: 0, failed: "permission" },
        { state: "offered", sites: [] },
        { second: true },
      ),
    );
    expect(unread.printed).toContain("      can't be read now: ");
    expect(unread.printed).not.toMatch(/couldn't come over|0 finished/);
    const came = await run(["import", "show"], () =>
      oldData(
        {
          state: "done",
          finished: 40,
          unfinished: 3,
          unreadable: 1,
          came: { finished: 40, unfinished: 3, missing: 5 },
        },
        { state: "failed", sites: [], failed: "gone" },
        { answered: true },
      ),
    );
    expect(came.printed).toContain(
      "    40 finished downloads and 3 paused came over; the files of 5 are no longer there\n",
    );
    expect(came.printed).toContain("    couldn't come over: ");
    expect(came.printed).not.toContain("bring --all");
  });

  it("bring --all leaves out Explore's sign-ins and names the command that brings them, unless --group names them too; once answered there's no question", async () => {
    const named = "arroxy import bring --group explore_sign_ins brings them";
    const without = await run(["import", "bring", "--all"], (m) =>
      m === "get" ? asksAgain : answered,
    );
    expect(patchOf(without)).toEqual({ everything: true, groups: [] });
    expect(without.printed).toContain(named);
    const both = await run(["import", "bring", "--all", "--group", "explore_sign_ins"], (m) =>
      m === "get" ? asksAgain : answered,
    );
    expect(patchOf(both)).toEqual({ everything: true, groups: ["explore_sign_ins"] });
    expect(both.printed).not.toContain(named);
    const late = await run(["import", "bring", "--all"], () => ({ ...asksAgain, answered: true }));
    expect(late.printed).toContain("There's no question about your earlier Arroxy");
    expect(late.calls.some((c) => c.method === "edit")).toBe(false);
  });

  it("bring --all brings everything the question lists, and --group and --profile only what they name", async () => {
    const all = await run(["import", "bring", "--all"], (m) => (m === "get" ? question : answered));
    expect([all.code, patchOf(all)]).toEqual([0, { everything: true, groups: [] }]);
    expect(all.printed).toContain("arroxy queue show tells what came over");
    const some = await run(
      ["import", "bring", "--group", "network", "--profile", "3f6c2a9e"],
      (m) => (m === "get" ? question : answered),
    );
    expect(patchOf(some)).toEqual({ groups: ["network"], profiles: ["3f6c2a9e"] });
  });

  it("bring refuses a name the question lacks or no name at all, with how to answer, and with no question open says so, sending nothing", async () => {
    const typo = await run(["import", "bring", "--group", "netwrok"], () => question);
    expect([typo.code, typo.printed]).toEqual([2, expect.stringContaining("--group netwrok")]);
    expect(typo.printed).toContain("arroxy import show");
    const bare = await run(["import", "bring"], () => question);
    expect([bare.code, bare.printed]).toEqual([2, expect.stringContaining("--all")]);
    const none = await run(["import", "bring", "--all"], () => ({
      _tag: "absent",
      ref: { _tag: "import" },
      message: "No such record",
      nearest: [],
    }));
    expect([none.code, none.printed]).toEqual([
      1,
      expect.stringContaining("There's no question about your earlier Arroxy"),
    ]);
    expect([typo, bare, none].some((r) => r.calls.some((c) => c.method === "edit"))).toBe(false);
  });

  it("What's new's Choose prints the command that shows the question, sending nothing", () => {
    expect(
      shownInTerminal({
        code: "preview_import",
        message: "Choose what comes over from old Arroxy",
      }),
    ).toEqual({
      code: "command",
      params: { command: "arroxy import show" },
      text: "See what would come over, then answer:\n  arroxy import show",
    });
  });
});

// Going back to old Arroxy, from a terminal: show numbers the steps, each
// in the catalog's words, a command on its own line ready to copy.
it("rollback show numbers the steps to the earlier Arroxy, each file's link and command on its own line, Don't start at login's command beside its step, and with none says there's nothing to go back to", async () => {
  // Hand-written, modeled on the core's rollback record (records.ts) for a
  // Flatpak that starts at login.
  const back = {
    _tag: "rollback",
    ref: { _tag: "rollback" },
    revision: "r1",
    message: "How to go back to old Arroxy",
    notices: [],
    actions: [
      {
        code: "turn_off_start_at_login",
        message: "Don't start at login",
        call: { _tag: "edit", batch: [] },
      },
    ],
    steps: [
      { code: "kept_somewhere", message: "the core's English" },
      { code: "turn_off_start_at_login", message: "the core's English" },
      {
        code: "flatpak_install",
        params: {
          file: "Arroxy-linux-x64.flatpak",
          link: "https://github.com/Arroxy/Arroxy/releases/download/v0.7.4/Arroxy-linux-x64.flatpak",
          command: 'flatpak install --user "$(xdg-user-dir DOWNLOAD)/Arroxy-linux-x64.flatpak"',
        },
        message: "the core's English",
      },
    ],
  };
  const r = await run(["rollback", "show"], () => back);
  expect(r.printed).toContain(
    [
      "rollback: how to go back to your earlier Arroxy. Arroxy does none of it for you.",
      "  1. Your earlier Arroxy's settings, profiles, queue, history and sign-ins are as they were before this Arroxy came: it only read them. A site you have used here since may ask you to sign in there again",
      "  2. First turn off “Open Arroxy when you log in” here, so no login starts this Arroxy, or your earlier one in its place, once you've gone back",
      "       arroxy rollback turn-off-start-at-login",
      '  3. Download Arroxy-linux-x64.flatpak to your Downloads folder, then run flatpak install --user "$(xdg-user-dir DOWNLOAD)/Arroxy-linux-x64.flatpak"',
      "       https://github.com/Arroxy/Arroxy/releases/download/v0.7.4/Arroxy-linux-x64.flatpak",
      '       flatpak install --user "$(xdg-user-dir DOWNLOAD)/Arroxy-linux-x64.flatpak"',
    ].join("\n"),
  );
  const none = await run(["rollback", "show"], () => ({
    _tag: "absent",
    ref: { _tag: "rollback" },
    message: "No such record",
    nearest: [],
  }));
  expect(none.printed).toContain("This Arroxy wasn't installed over an earlier one");
});

// What's new from a terminal: every release the person missed, newest
// first, each kind under its heading.
it("notes show lists each release's notes under its version, each kind under its heading with a highlight's lead-in first, says so where the build ships none, and ends with what an offered update brings", async () => {
  // Hand-written, modeled on the core's notes record (records.ts).
  const record = (releases: ReadonlyArray<unknown>) => ({
    _tag: "notes",
    ref: { _tag: "notes" },
    revision: "r1",
    message: "What's new",
    notices: [],
    actions: [],
    version: "1.2.0",
    language: "en",
    page: "https://github.com/Arroxy/arroxy/releases/tag/v1.2.0",
    releases,
  });
  const r = await run(["notes", "show"], () =>
    record([
      {
        version: "1.2.0",
        intro: ["This release moves Explore."],
        sections: [
          {
            kind: "highlight",
            entries: [{ lead: "Pick a profile.", text: "Cookies come from it." }],
          },
          { kind: "fix", entries: [{ text: "A stalled download fails." }] },
        ],
      },
      {
        version: "1.1.0",
        intro: [],
        sections: [{ kind: "note", entries: [{ text: "Know this." }] }],
      },
    ]),
  );
  expect(r.printed).toContain(
    [
      "What's new in 1.2.0",
      "",
      "1.2.0",
      "  This release moves Explore.",
      "  Highlights",
      "    - Pick a profile. Cookies come from it.",
      "  Fixes",
      "    - A stalled download fails.",
      "",
      "1.1.0",
      "  Good to know",
      "    - Know this.",
      "",
      "The whole release's page: https://github.com/Arroxy/arroxy/releases/tag/v1.2.0",
    ].join("\n"),
  );
  const lines = [
    { kind: "heading", text: "Fixed" },
    { kind: "point", lead: "Sorting:", text: "it is quick." },
  ];
  const newer = await run(["notes", "show"], () => ({
    ...record([]),
    offered: { version: "1.3.0", page: "https://example.test/v1.3.0", lines },
  }));
  expect(newer.printed).toContain(
    [
      "What 1.3.0 brings, once you update:",
      "  Fixed",
      "    - Sorting: it is quick.",
      "",
      "The whole release's page: https://example.test/v1.3.0",
    ].join("\n"),
  );
  const none = await run(["notes", "show"], () => record([]));
  expect(none.printed).toContain(
    [
      "What's new in 1.2.0",
      "",
      "This Arroxy has no notes of its own for 1.2.0.",
      "",
      "The whole release's page: https://github.com/Arroxy/arroxy/releases/tag/v1.2.0",
    ].join("\n"),
  );
});

it("notes show says when the notes aren't in the language asked for, typed or the terminal's, and which they are in, and says nothing for a region of the language they are in", async () => {
  const record = (ref: Obj, language: string) => ({
    _tag: "notes",
    ref,
    revision: "r1",
    message: "What's new",
    notices: [],
    actions: [],
    version: "1.2.0",
    language,
    page: "https://github.com/Arroxy/arroxy/releases/tag/v1.2.0",
    releases: [],
  });
  const printed = async (word: string, shown: string) =>
    (await run(["notes", "show", word], () => record({ _tag: "notes", language: word }, shown)))
      .printed;
  expect(await printed("xx", "en")).toContain(
    "What's new in 1.2.0\n\nArroxy has no notes in Language \u201cxx\u201d, so they're shown in English.\n",
  );
  expect(await printed("de", "en")).toContain(
    "Arroxy has no notes in German, so they're shown in English.",
  );
  expect(await printed("de-AT", "de")).not.toContain("has no notes in");
  expect(await printed("en", "en")).not.toContain("has no notes in");
  // None typed: the language this terminal shows is asked, and said the same way when the notes aren't in it.
  const plain = await run(["notes", "show"], () => record({ _tag: "notes", language: "en" }, "en"));
  expect(plain.printed).not.toContain("has no notes in");
});

it("a sign-in fix for a source Explore doesn't hold is shown in the terminal with where to do it, and Explore's stays the app's", () => {
  // Hand-written, modeled on the core's confirm_at_site action (codes.ts)
  // for a sign-in read from a browser profile.
  // The core's own message is a different text, so the words shown are the
  // catalog's.
  const fix = (params: object) => ({
    code: "confirm_at_site",
    params: { site: "youtube", ...params },
    message: "the core's English",
  });
  const shown = (a: ReturnType<typeof fix>, on?: "hold" | "failure") =>
    shownInTerminal(a, (x) => plainWording.code("action", x as never), on);
  const browser = { _tag: "browser", browser: "firefox", profile: "Work" };
  expect(shown(fix({ source: browser }), "hold")?.text).toBe(
    "Confirm it's you at youtube in Firefox (Work). Arroxy checks again by itself.",
  );
  expect(shown(fix({ source: { _tag: "file" } }), "failure")).toEqual({
    code: "sign_in_source",
    params: { site: "youtube", source: { _tag: "file" } },
    text: "Confirm it's you at youtube in a browser, then export your cookies file. Then retry the download.",
  });
  expect(shown(fix({ source: { _tag: "explore" }, page: "https://youtube.com/" }))).toBeUndefined();
});

it("an action that asks for a file or a folder is listed with its flag and a placeholder, so the command shown is one that runs", async () => {
  // Hand-written, modeled on a task held on a full folder (codes.ts
  // `folder_full`, its pick_folder with a folder slot) and a signin record
  // with its pick_cookies_file (a file slot), as the core composes them.
  const task = heldBy("folder_full", { path: "/Volumes/Media" }, [
    {
      code: "pick_folder",
      message: "Pick a folder",
      call: {
        _tag: "edit",
        batch: [{ ref: { _tag: "task", id: "t_folder_full" }, patch: { choices: {} } }],
      },
      slots: [{ at: ["batch", 0, "patch", "choices", "folder"], need: "folder" }],
    },
  ]);
  const held = await run(["task", "show", "t_folder_full"], (m) => (m === "get" ? task : {}));
  expect(held.printed).toMatch(
    /arroxy task pick-folder t_folder_full --from hold --folder <folder> +Pick a folder/,
  );
  const youtube = { _tag: "signin", site: "youtube" };
  const signin = {
    _tag: "signin",
    ref: youtube,
    revision: "1",
    message: "Not signed in to YouTube",
    notices: [],
    actions: [
      {
        code: "pick_cookies_file",
        message: "Use a cookies.txt file",
        call: {
          _tag: "edit",
          batch: [
            { ref: { _tag: "setting", key: "cookies_file" }, patch: {} },
            { ref: youtube, patch: { mode: "file" } },
          ],
        },
        slots: [{ at: ["batch", 0, "patch", "value"], need: "file" }],
      },
    ],
    state: "none",
    spec: {},
    modes: ["auto", "explore", "browser", "file", "off"],
  };
  const show = await run(["signin", "show", "youtube"], (m) => (m === "get" ? signin : {}));
  expect(show.printed).toMatch(
    /arroxy signin pick-cookies-file youtube --file <file> +Use a cookies\.txt file/,
  );
});

it("signin list asks the core for the sites you set, and --every for each site Arroxy knows a sign-in for", async () => {
  const none = () => ({ _tag: "records", records: [], total: 0, actions: [] });
  const set = await run(["signin", "list"], none);
  expect(set.calls[0]).toMatchObject({
    method: "find",
    payload: { of: { _tag: "signin", where: {} } },
  });
  const every = await run(["signin", "list", "--every"], none);
  expect(every.calls[0]).toMatchObject({
    method: "find",
    payload: { of: { _tag: "signin", where: { every: true } } },
  });
  const help = await helpOf(["signin", "list", "--help"], newerOnce());
  expect(help.printed).toMatch(/--every\b.*Every site Arroxy knows a sign-in for/);
});

it("signin list with nothing set says so in Sites' words and ends with the command that lists every site; each listed site says why, as its row in Sites does", async () => {
  const none = () => ({ _tag: "records", records: [], total: 0, actions: [] });
  const empty = await run(["signin", "list"], none);
  expect(empty.code).toBe(0);
  expect(empty.printed.trim().split("\n")).toEqual([
    "No site has a sign-in or a profile of its own",
    "To see every site Arroxy can sign in to: arroxy signin list --every",
  ]);
  // A list a filter narrowed keeps the words every list has.
  const filtered = await run(["signin", "list", "--state", "expired"], none);
  expect(filtered.printed).toMatch(/^No .+ matches$/m);
  expect(filtered.printed).not.toContain("No site has a sign-in");
  // Hand-written, modeled on the core's sign-in and site records.
  const modes = ["auto", "explore", "browser", "file", "off"];
  const signIn = (site: string, state: string, spec: object, more: object = {}) => ({
    _tag: "signin",
    ref: { _tag: "signin", site },
    revision: "1",
    message: `Not signed in to ${site}`,
    notices: [],
    actions: [],
    spec,
    hosts: [],
    state,
    modes,
    ...more,
  });
  const answer = (_: string, payload: Obj) =>
    (payload["of"] as Obj)["_tag"] === "site"
      ? {
          _tag: "records",
          records: [
            {
              _tag: "site",
              ref: { _tag: "site", site: "zdf" },
              spec: { profile: "builtin.audio" },
            },
          ],
          actions: [],
        }
      : {
          _tag: "records",
          records: [
            signIn("youtube", "expired", {}, { source: "explore" }),
            signIn("x", "signed_in", {}, { source: "explore", changed: "2026-01-02T03:04:05Z" }),
            // Cookies that may be a visit's alone.
            signIn(
              "vimeo",
              "signed_in",
              {},
              { source: "explore", changed: "2026-01-02T03:04:05Z", maybeVisit: true },
            ),
            signIn("instagram", "none", { use: "always", mode: "file" }),
            signIn("zdf", "none", {}),
          ],
          actions: [],
        };
  const listed = (await run(["signin", "list"], answer)).printed;
  expect(listed).toMatch(/^youtube +\S+ signed Arroxy out\. Sign in again\.$/m);
  expect(listed).toMatch(/^x +.*: Signed in .+, from Explore$/m);
  expect(listed).toMatch(/^vimeo +.*: Cookies from Explore$/m);
  expect(listed).toMatch(
    /^instagram +.*: Not signed in · sign-in from cookies\.txt file · for every download$/m,
  );
  expect(listed).toMatch(/^zdf +.*: Not signed in · profile Audio only$/m);
});

it("a --file under ~, in any form the core takes, reaches the core as typed, which reads it under its own home, as a --folder under ~/ does; a relative --file is made whole against the folder the command runs in", async () => {
  // Hand-written, modeled on a signin record's pick_cookies_file (a file
  // slot) and a held task's pick_folder (a folder slot), as the core
  // composes them.
  const youtube = { _tag: "signin", site: "youtube" };
  const signin = {
    _tag: "signin",
    ref: youtube,
    revision: "1",
    message: "Not signed in to YouTube",
    notices: [],
    actions: [
      {
        code: "pick_cookies_file",
        message: "Use a cookies.txt file",
        call: {
          _tag: "edit",
          batch: [
            { ref: { _tag: "setting", key: "cookies_file" }, patch: {} },
            { ref: youtube, patch: { mode: "file" } },
          ],
        },
        slots: [{ at: ["batch", 0, "patch", "value"], need: "file" }],
      },
    ],
    state: "none",
    spec: {},
    modes: ["auto", "explore", "browser", "file", "off"],
  };
  const task = heldBy("folder_full", { path: "/Volumes/Media" }, [
    {
      code: "pick_folder",
      message: "Pick a folder",
      call: {
        _tag: "edit",
        batch: [{ ref: { _tag: "task", id: "t_folder_full" }, patch: { choices: {} } }],
      },
      slots: [{ at: ["batch", 0, "patch", "choices", "folder"], need: "folder" }],
    },
  ]);
  const ok = { results: [] };
  const sent = async (args: ReadonlyArray<string>, record: object) =>
    (
      (await run(args, (m) => (m === "get" ? record : ok))).calls.find((c) => c.method === "edit")!
        .payload as { batch: ReadonlyArray<{ patch: unknown }> }
    ).batch[0]!.patch;
  for (const [typed, expected] of [
    ["~/cookies.txt", "~/cookies.txt"],
    ["~\\cookies.txt", "~\\cookies.txt"],
    ["~", "~"],
    ["cookies.txt", path.resolve("cookies.txt")],
  ] as const)
    expect(await sent(["signin", "pick-cookies-file", "youtube", "--file", typed], signin)).toEqual(
      { value: expected },
    );
  expect(
    await sent(
      ["task", "pick-folder", "t_folder_full", "--from", "hold", "--folder", "~/Media"],
      task,
    ),
  ).toEqual({ choices: { folder: "~/Media" } });
});

it("a site's sign-in names, in the terminal, the command that gives Arroxy a cookies.txt file and where the site's sign-in is in Arroxy's window", async () => {
  // Hand-written, modeled on a signin record (signins.ts, recordOf) with
  // the ways in beside its Sign in (codes.ts, pick_cookies_file and
  // sign_in_in_window).
  const youtube = { _tag: "signin", site: "youtube" };
  const record = {
    _tag: "signin",
    ref: youtube,
    revision: "1",
    message: "Not signed in to YouTube",
    notices: [],
    actions: [
      {
        code: "sign_in",
        message: "Sign in to YouTube",
        params: { site: "youtube", source: { _tag: "explore" }, page: "https://www.youtube.com/" },
      },
      {
        code: "pick_cookies_file",
        message: "Use a cookies.txt file",
        call: {
          _tag: "edit",
          batch: [
            { ref: { _tag: "setting", key: "cookies_file" }, patch: {} },
            { ref: youtube, patch: { mode: "file" } },
          ],
        },
        slots: [{ at: ["batch", 0, "patch", "value"], need: "file" }],
      },
      {
        code: "sign_in_in_window",
        message: "Sign in to YouTube in Arroxy's window, under Sites",
        params: { site: "youtube" },
      },
    ],
    state: "none",
    spec: {},
    modes: ["auto", "explore", "browser", "file", "off"],
  };
  const answer = (m: string) => (m === "get" ? record : {});
  const show = await run(["signin", "show", "youtube"], answer);
  expect(show.printed).toMatch(/arroxy signin pick-cookies-file youtube .*Use a cookies\.txt file/);
  expect(show.printed).toMatch(
    /arroxy signin sign-in-in-window youtube +Sign in to youtube in Arroxy's window, under Sites/,
  );
  const bare = await run(["signin", "pick-cookies-file", "youtube"], answer);
  expect(bare.code).not.toBe(0);
  expect(bare.printed).toContain("--file");
  const where = await run(["signin", "sign-in-in-window", "youtube"], answer);
  expect(where.code).toBe(0);
  expect(where.printed).toContain(
    "Sign in to youtube in Arroxy's window, under Sites: in the window's sidebar, open Sites, then sign in from the site's row.",
  );
});

it("diagnostics show prints the versions, the machine, the tools, the core's notices, the recent tool setups, the import from old Arroxy's codes and counts, how the last downloads went, and clients' recent crashes with their stacks", async () => {
  // Hand-written, modeled on the diagnostics record (records.ts).
  const record = {
    _tag: "diagnostics",
    ref: { _tag: "diagnostics" },
    revision: "ab12",
    message: "Arroxy 1.2.0 on darwin-arm64",
    notices: [],
    actions: [],
    app: "1.2.0",
    contract: 3,
    platform: {
      os: "darwin",
      release: "26.1",
      arch: "arm64",
      runtime: "Electron 39.2.0, Node 22.20.0",
    },
    tools: [{ tool: "yt-dlp", newest: "2026.11.01", state: "failed" }],
    told: [
      {
        code: "tool_blocked",
        params: { tool: "yt-dlp", path: "~/Library/Arroxy/tools" },
        message: "the core's English",
        at: "2026-11-12T10:00:02.000000Z",
      },
    ],
    setups: [
      {
        at: "2026-11-12T10:00:00.000000Z",
        tool: "yt-dlp",
        version: "2026.11.01",
        kind: "first",
        outcome: "started",
        tries: 1,
        seconds: 0,
      },
      {
        at: "2026-11-12T10:00:02.000000Z",
        tool: "yt-dlp",
        version: "2026.11.01",
        kind: "first",
        outcome: "failed",
        tries: 2,
        seconds: 2.5,
        error: "EPERM: operation not permitted, rename '~/Library/Arroxy/tools/.partial/x'",
      },
    ],
    imported: {
      settings: 0,
      profiles: 0,
      signInSource: false,
      folder: false,
      left: ["queue", "history"],
      failed: "unparsable",
    },
    recent: [
      {
        at: "2026-11-12T10:00:04.000000Z",
        site: "youtube",
        kind: "video",
        state: "failed",
        code: "gone",
        downloader: "yt-dlp",
        choices: [
          { choice: "quality.height", layer: "defaults", value: 720 },
          { choice: "folder", layer: "add" },
        ],
        names: { pattern: "… {title}", layer: "add" },
      },
      { at: "2026-11-12T10:00:03.000000Z", state: "done", choices: [] },
    ],
    crashes: [
      {
        at: "2026-11-12T10:00:05.000000Z",
        client: "renderer",
        part: "done",
        message: "Cannot read properties of undefined (reading <text>)",
        stack:
          "TypeError: Cannot read properties of undefined (reading <text>)\n    at dayOf (/assets/index-x.js:2:7)",
        componentStack:
          "\n    at DoneRow (/assets/index-x.js:3:4)\n    at DoneScreen (/assets/index-x.js:9:9)",
        times: 2,
      },
    ],
    log: Array.from({ length: 52 }, (_, i) => ({
      at: "2026-11-12T10:00:06.000000Z",
      of: "hold",
      ...(i === 0 ? { problem: true } : {}),
      message: `No answer from site ${i}`,
    })),
  };
  const r = await run(["diagnostics", "show"], () => record);
  expect(r.code).toBe(0);
  expect(r.calls).toEqual([{ method: "get", payload: { ref: { _tag: "diagnostics" } } }]);
  for (const line of [
    ": Arroxy 1.2.0 on darwin-arm64",
    "  contract: 3",
    "  platform: darwin 26.1 arm64, Electron 39.2.0, Node 22.20.0",
    "  tool yt-dlp: Setting up failed (newest 2026.11.01)",
    "  notice: Something on this computer removes yt-dlp from ~/Library/Arroxy/tools (since 2026-11-12T10:00:02.000000Z)",
    "  2026-11-12T10:00:00.000000Z yt-dlp 2026.11.01 (first): started, 1 download, 0 s",
    "  2026-11-12T10:00:02.000000Z yt-dlp 2026.11.01 (first): failed, 2 downloads, 2.5 s; last error: EPERM: operation not permitted, rename '~/Library/Arroxy/tools/.partial/x'",
    "  import: 0 settings, 0 profiles, sign-in source no, folder no; failed: unparsable",
    "  import left: queue, history",
    "  download: failed (gone), youtube, video, by yt-dlp, 2026-11-12T10:00:04.000000Z",
    '    choices: quality.height 720 (defaults), folder (add), names "… {title}" (add)',
    "  download: done, another site, 2026-11-12T10:00:03.000000Z",
    "  crash: renderer done, times 2, last 2026-11-12T10:00:05.000000Z: Cannot read properties of undefined (reading <text>)",
    "    at dayOf (/assets/index-x.js:2:7)",
    "    at DoneScreen (/assets/index-x.js:9:9)",
    "  log: 2026-11-12T10:00:06.000000Z problem: No answer from site 0",
    "  log: 2026-11-12T10:00:06.000000Z No answer from site 49",
    "  log: 2 older lines: arroxy diagnostics show --json",
  ])
    expect(r.printed).toContain(line);
});

// Once the update is down, the CLI offered Restart to update as a
// command that could only fail, and didn't say where to do it.
it("shows an action only a person can do as the app's, and running it says so and exits 1 sending nothing", async () => {
  // Hand-written, modeled on the queue's record once the update is
  // downloaded (see docs/adr/0011-every-request-on-the-users-route.md): Restart to update, which the catalog marks
  // `carries: none`, so it has no call (outcomes.ts, Action).
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Downloading",
    notices: [],
    actions: [
      {
        code: "restart_to_update",
        params: { version: "2.0.0", file: "/u/arroxy-2.0.0.dmg", size: 1, sha512: "x" },
        message: "Restart to update",
      },
    ],
  };
  const shown = await run(["queue", "show"], () => queue);
  expect(shown.printed).toContain("  Restart to update: in the Arroxy app");
  expect(shown.printed).not.toContain("arroxy queue restart-to-update");
  const r = await run(["queue", "restart-to-update"], () => queue);
  expect(r.code).toBe(1);
  expect(r.printed.trim()).toBe(
    "Restart to update needs the Arroxy app: only a person can do it there",
  );
  expect(r.calls.map((c) => c.method)).toEqual(["get"]);
});

// The CLI said only that an update was out, never how this
// install takes it.  Hand-written, modeled on the queue's record (records.ts,
// `update`) for each way the core answers.
it("queue show says how to take the update the core offers: the command, the move into Applications, the link or the app", async () => {
  const link = "https://github.com/Arroxy/arroxy/releases";
  const shown = async (how: Obj) =>
    (
      await run(["queue", "show"], () => ({
        _tag: "queue",
        ref: { _tag: "queue" },
        message: "Idle",
        notices: [],
        actions: [],
        update: { version: "2.0.0", how, state: "offered" },
      }))
    ).printed;
  expect(
    await shown({
      code: "steps",
      params: { command: "scoop update arroxy", quit: true },
      message: "Update by hand",
    }),
  ).toContain(
    "  update: Version 2.0.0 is out. To update, quit Arroxy, then run this in a terminal on the computer Arroxy runs on:\n    scoop update arroxy",
  );
  const move = await shown({
    code: "steps",
    params: { move: true, link },
    message: "Update by hand",
  });
  expect(move).toContain(
    "  update: Version 2.0.0 is out. To update, move Arroxy to the Applications folder on the computer Arroxy runs on, then open it from there.",
  );
  expect(move).not.toContain(link);
  expect(await shown({ code: "steps", params: { link }, message: "Update by hand" })).toContain(
    `  update: Version 2.0.0 is out. To update, download it from ${link}`,
  );
  expect(await shown({ code: "from_app", message: "Update from the app" })).toContain(
    "  update: Version 2.0.0 is out. Update from the app",
  );
});

// A terminal on a network that blocks the update feeds was told nothing,
// and the window that it was up to date.  Hand-written, modeled on the
// queue's record (records.ts, `updateCheck`).
it("queue show says, while no update is offered, whether the last check found Arroxy up to date, and when, or got no answer", async () => {
  const shown = async (updateCheck?: string, updateLookedAt?: string) =>
    (
      await run(["queue", "show"], () => ({
        _tag: "queue",
        ref: { _tag: "queue" },
        message: "Idle",
        notices: [],
        actions: [],
        ...(updateCheck === undefined ? {} : { updateCheck }),
        ...(updateLookedAt === undefined ? {} : { updateLookedAt }),
      }))
    ).printed;
  expect(await shown("current")).toContain("  update: Up to date\n");
  expect(await shown("current", "2026-01-02T12:33:00Z")).toMatch(
    / {2}update: Up to date\n {4}Last checked: .*2026.*:33/,
  );
  expect(await shown("unanswered")).toContain(
    "  update: Couldn't check for updates: no update server answered. If you're online, a VPN or proxy may be needed; Arroxy tries again by itself.\n",
  );
  expect(await shown()).not.toContain("update:");
});

// Hand-written, modeled on the queue's record while the core has update feeds
// (records.ts, `updateLookedAt`).
it("queue look-for-update waits for the look to end and says what it found, or what a look moments ago found", async () => {
  const early = "2026-01-02T09:15:00Z";
  const queue = (more: Obj) => ({
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Idle",
    notices: [],
    actions: [
      {
        code: "look_for_update",
        message: "Check for updates",
        call: {
          _tag: "edit",
          batch: [{ ref: { _tag: "queue" }, patch: { lookForUpdate: true } }],
        },
      },
    ],
    updateCheck: "current",
    updateLookedAt: early,
    ...more,
  });
  const look = (outcome: string, events: ReadonlyArray<Obj>) =>
    run(
      ["queue", "look-for-update"],
      (method) =>
        method === "edit"
          ? { dryRun: false, notices: [], results: [refReport({ _tag: "queue" }, outcome)] }
          : queue({}),
      [...events.map((record) => ({ _tag: "record", record })), staysOpen],
    );
  const later = "2026-01-02T12:33:00Z";
  const found = await look("changed", [
    queue({}),
    queue({
      updateLookedAt: later,
      update: {
        version: "2.0.0",
        how: { code: "from_app", message: "Update from the app" },
        state: "offered",
      },
    }),
  ]);
  expect(found.printed).toContain("update: Version 2.0.0 is out. Update from the app");
  expect(found.printed).not.toContain("Up to date");
  const none = await look("changed", [queue({}), queue({ updateLookedAt: later })]);
  expect(none.printed).toMatch(/update: Up to date\n {2}Last checked: .*:33/);
  const recent = await look("unchanged", [queue({})]);
  expect(recent.printed).toMatch(/update: Up to date\n {2}Last checked: .*:15/);
  // The portable version has two ways to a newer Arroxy, and no update.
  const way = (code: string, message: string, field: string) => ({
    code,
    message,
    params: { version: "2.0.0" },
    call: { _tag: "edit", batch: [{ ref: { _tag: "queue" }, patch: { [field]: "2.0.0" } }] },
  });
  const portable = await look("changed", [
    queue({
      updateLookedAt: later,
      portable: true,
      update: { version: "2.0.0", how: { code: "steps", message: "By hand" }, state: "offered" },
      actions: [
        way("switch_to_installed", "Switch to the installed version", "switchToInstalled"),
        way("download_new_file", "Download the new file", "newFile"),
      ],
    }),
  ]);
  expect(portable.printed).toMatch(
    /doesn't update itself.*\n.*arroxy queue switch-to-installed.*\n.*arroxy queue download-new-file/,
  );
});

// The offered update is also a notice (its actions are the notice's), so the
// queue says it once, with how to take it under the notice.  Hand-written,
// modeled on the queue's record with the notice `update_available`.
it("queue show says an update the core offers once, as its notice, with how to take it under the notice", async () => {
  const { printed } = await run(["queue", "show"], () => ({
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Idle",
    notices: [
      {
        id: "update_available:2.0.0",
        code: "update_available",
        message: "Arroxy 2.0.0 is available; you have 1.9.0",
        params: { version: "2.0.0", current: "1.9.0" },
        actions: [],
      },
    ],
    actions: [],
    update: {
      version: "2.0.0",
      how: {
        code: "steps",
        params: { command: "scoop update arroxy", quit: true },
        message: "Update by hand",
      },
      state: "offered",
    },
  }));
  expect(printed.match(/2\.0\.0/g)).toHaveLength(1);
  expect(printed).toContain("  notice: Arroxy 2.0.0 is available; you have 1.9.0");
  expect(printed).toContain(
    "    To update, quit Arroxy, then run this in a terminal on the computer Arroxy runs on:\n      scoop update arroxy",
  );
  expect(printed).not.toContain("update:");
  // An update that didn't download is said by its own notice, once.
  const failed = await run(["queue", "show"], () => ({
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Idle",
    notices: [
      {
        id: "update_not_downloaded:2.0.0",
        code: "update_not_downloaded",
        message: "Arroxy 2.0.0 didn't download: fetch_failed",
        params: { version: "2.0.0", why: "fetch_failed" },
        actions: [],
      },
    ],
    actions: [],
    update: {
      version: "2.0.0",
      how: { code: "steps", params: { link: "https://example.test/r" }, message: "Update by hand" },
      state: "offered",
    },
  }));
  expect(failed.printed.match(/2\.0\.0/g)).toHaveLength(1);
  expect(failed.printed).toContain("To update, download it from https://example.test/r");
  // The portable version never updates itself, whatever its steps' link says.
  const portable = async (state: string) =>
    (
      await run(["queue", "show"], () => ({
        _tag: "queue",
        ref: { _tag: "queue" },
        message: "Idle",
        notices: [],
        actions: [],
        portable: true,
        update: {
          version: "2.0.0",
          how: { code: "steps", params: { link: "https://example.test/r" }, message: "By hand" },
          state,
        },
      }))
    ).printed;
  expect(await portable("offered")).toContain("The portable version doesn't update itself.");
  expect(await portable("saved")).toContain("Arroxy 2.0.0 is in the Downloads folder");
  for (const state of ["offered", "downloading", "ready", "saved"])
    expect(await portable(state)).not.toMatch(/To update|example\.test/);
});

// A link already in Downloads is left out until the person says to add it
// again: the CLI names the copy's command and the flag that adds it anyway.
it("an add of a link already in Downloads exits 1 saying so, with the command that shows that copy and --again, which sends again", async () => {
  // Hand-written, modeled on AddReport (calls.ts) for a link whose video another task makes.
  const r = await run(["add", "https://x.test/a", "--no-wait"], () => ({
    outcome: "refused",
    tasks: [],
    skipped: [
      {
        code: "in_downloads",
        params: {},
        message: "Already in Downloads",
        path: ["inputs", 0],
        count: 1,
        of: { _tag: "task", where: { ids: [] } },
        copy: { _tag: "task", id: "t_b" },
      },
    ],
    notices: [],
  }));
  expect(r.code).toBe(1);
  expect(r.printed).toContain(
    "Already in Downloads\n    see it with arroxy task show t_b, or add it again with --again",
  );
  const again = await run(["add", "https://x.test/a", "--again", "--no-wait"], () => ({
    outcome: "created",
    add: { _tag: "add", key: "k" },
    tasks: [{ ref: { _tag: "task", id: "t_c" }, input: 0, state: { _tag: "queued" } }],
    skipped: [],
    notices: [],
  }));
  expect(again.calls[0]).toEqual({
    method: "add",
    payload: { inputs: [{ _tag: "link", url: "https://x.test/a" }], again: true },
  });
});

// A link as an address bar shows it, without its scheme, is the link the
// window's add bar reads from the same text.
it("an add of a link typed without https:// sends it with https://, as the window reads it, its host's port and a host in any script included, and one typed with its scheme as typed", async () => {
  // Hand-written, modeled on AddReport (calls.ts) for one link added.
  for (const typed of ["www.x.test/watch?v=a", "x.test:8080/watch?v=a", "новини.укр/відео"]) {
    const r = await run(["add", typed, "--no-wait"], () => ({
      outcome: "created",
      add: { _tag: "add", key: "k" },
      tasks: [{ ref: { _tag: "task", id: "t_a" }, input: 0, state: { _tag: "queued" } }],
      skipped: [],
      notices: [],
    }));
    expect(r.calls[0]).toEqual({
      method: "add",
      payload: { inputs: [{ _tag: "link", url: `https://${typed}` }] },
    });
  }
  // A link with its scheme goes as typed, its last character included.
  for (const url of ["https://x.test/wiki/Apple_Inc.", "magnet:?xt=urn:btih:abc&dn=A.B."]) {
    const typed = await run(["add", url, "--no-wait"], () => ({
      outcome: "created",
      add: { _tag: "add", key: "k" },
      tasks: [{ ref: { _tag: "task", id: "t_a" }, input: 0, state: { _tag: "queued" } }],
      skipped: [],
      notices: [],
    }));
    expect(typed.calls[0]).toEqual({ method: "add", payload: { inputs: [{ _tag: "link", url }] } });
  }
});

// Add paused, as the window's and MCP's: its downloads wait until resumed,
// so there is nothing to follow and the add returns once made.
it("add --paused adds its downloads paused and returns once added, with the command that starts them", async () => {
  // Hand-written, modeled on AddReport (calls.ts) for one link added paused.
  const r = await run(["add", "https://x.test/a", "--paused"], () => ({
    outcome: "created",
    add: { _tag: "add", key: "k" },
    tasks: [{ ref: { _tag: "task", id: "t_a" }, input: 0, state: { _tag: "queued" } }],
    skipped: [],
    notices: [],
  }));
  expect(r.code).toBe(0);
  expect(r.calls).toEqual([
    {
      method: "add",
      payload: { inputs: [{ _tag: "link", url: "https://x.test/a" }], want: "paused" },
    },
  ]);
  expect(r.printed).toContain("Paused: start them with arroxy task resume-add t_a");
});

// `--search` adds one search; words with no flag are sent as links, which the
// core leaves out, and are then offered as the search they may be.
describe("add --search", () => {
  // Hand-written, modeled on the core's own answers (core's tasks.test.ts):
  // text that is no link, and a search on a site it has none of.
  const searches = [
    { key: "youtube-music", name: "YouTube Music" },
    { key: "youtube", name: "YouTube" },
  ];
  const reasonOf = (input: Obj) =>
    input["_tag"] === "search"
      ? {
          code: "not_searchable",
          params: { search: "nope" },
          message: "Arroxy can't search nope",
        }
      : { code: "not_a_link", params: {}, message: "Not a link" };
  const refusing = (method: string, payload: Obj) => {
    const of = (payload["of"] as Obj | undefined) ?? payload;
    const inputs = of["inputs"] as ReadonlyArray<Obj>;
    const planOf = (input: Obj) => ({
      input,
      searches,
      on: input["on"] ?? "youtube-music",
      taken: false,
      ignored: reasonOf(input),
      actions:
        input["_tag"] === "search"
          ? []
          : [
              {
                code: "search",
                params: { search: "YouTube Music" },
                message: "Search YouTube Music",
                call: {
                  _tag: "add",
                  inputs: [{ _tag: "search", on: "youtube-music", words: input["url"] }],
                  facts: { lookUp: true },
                  pin: 0,
                },
              },
            ],
    });
    if (method === "plan")
      return of["_tag"] === "links"
        ? { planned: [], inputs: inputs.map(planOf) }
        : {
            planned: inputs.map((input) => ({
              input: planOf(input),
              offer: "none",
              profile: null,
              pin: 0,
              choices: {},
              names: [],
              needs: [],
              notices: [],
              actions: [],
            })),
          };
    return {
      outcome: "refused",
      tasks: [],
      skipped: inputs.map((input, at) => ({
        code: "ignored_input",
        params: { reason: reasonOf(input) },
        message: reasonOf(input).message,
        path: ["inputs", at],
        count: 1,
        of: { _tag: "task", where: { ids: [] } },
      })),
      notices: [],
    };
  };

  it("adds one search of the words, on the site --site names or none, and refuses, before anything is added, words left out of quotes with the command that quotes them, a link beside them, and --site alone", async () => {
    const created = () => ({
      outcome: "created",
      add: { _tag: "add", key: "k" },
      tasks: [{ ref: { _tag: "task", id: "7" }, input: 0, state: { _tag: "queued" } }],
      skipped: [],
      notices: [],
    });
    const sent = async (...args: ReadonlyArray<string>) => {
      const r = await run(["add", ...args, "--no-wait"], created);
      return r.calls.find((c) => c.method === "add")?.payload["inputs"] ?? [r.code, r.printed];
    };
    expect(await sent("--search", "  lofi \t mix ", "--site", "youtube-music")).toEqual([
      { _tag: "search", words: "lofi mix", on: "youtube-music" },
    ]);
    expect(await sent("--search", "lofi mix")).toEqual([{ _tag: "search", words: "lofi mix" }]);
    expect(await sent("--search", "lofi", "mix")).toEqual([
      2,
      expect.stringContaining(commandLine(["arroxy", "add", "--search", "lofi mix"])),
    ]);
    expect(await sent("--search", "lofi", "https://x.test/a")).toEqual([
      2,
      expect.stringContaining("A search is added alone"),
    ]);
    expect(await sent("--site", "youtube")).toEqual([
      2,
      expect.stringContaining("--site goes with --search"),
    ]);
  });

  it("adds a search for each name in --names' file, one a line or a song list's, on the site --site names, with the length the list gives, and refuses names beside a link and a file with none, saying what a table lacks", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-names-"));
    const file = (name: string, text: string) => {
      fs.writeFileSync(path.join(dir, name), text);
      return path.join(dir, name);
    };
    const songs = file("songs.txt", "1. Ana Vale - Paper Moon 3:41\n2. Glass River 4:05\n");
    const created = () => ({
      outcome: "created",
      add: { _tag: "add", key: "k" },
      tasks: [],
      skipped: [],
      notices: [],
    });
    const sent = async (...args: ReadonlyArray<string>) => {
      const r = await run(["add", ...args, "--no-wait"], created);
      return r.calls.find((c) => c.method === "add")?.payload["inputs"] ?? [r.code, r.printed];
    };
    expect(await sent("--names", songs, "--site", "youtube-music")).toEqual([
      {
        _tag: "search",
        words: "Ana Vale - Paper Moon",
        on: "youtube-music",
        match: { length: 221_000 },
      },
      { _tag: "search", words: "Glass River", on: "youtube-music", match: { length: 245_000 } },
    ]);
    expect(await sent("--names", songs, "https://x.test/a")).toEqual([
      2,
      expect.stringContaining("Names are added alone"),
    ]);
    expect(await sent("--names", file("links.txt", "https://x.test/a\n"))).toEqual([
      2,
      expect.stringContaining("one name a line"),
    ]);
    const table = "Track Name,Artist Name(s),Duration (ms)\nPaper Moon,Ana Vale,221000\n";
    expect(await sent("--names", file("road.csv", table))).toEqual([
      { _tag: "search", words: "Ana Vale - Paper Moon", match: { length: 221_000 } },
    ]);
    expect(await sent("--names", file("sales.csv", "Month,Sum\nMay,12\n"))).toEqual([
      2,
      expect.stringContaining("a column named Title or Song"),
    ]);
  });

  it("says after words with no flag, in add and in plan, the one command that searches for all of them, and after a site it can't search the ones it can", async () => {
    const instead = `To search YouTube Music for it: ${commandLine(["arroxy", "add", "--search", "lofi mix"])}`;
    const added = await run(["add", "lofi", "mix"], refusing);
    expect(added.code).toBe(1);
    expect(added.printed.split(instead)).toHaveLength(2);
    const planned = await run(["plan", "lofi", "mix"], refusing);
    expect(planned.printed.split(instead)).toHaveLength(2);
    const nope = await run(["add", "--search", "lofi mix", "--site", "nope"], refusing);
    expect(nope.printed).toContain("Arroxy can't search nope");
    expect(nope.printed).toContain("--site takes one of: youtube-music, youtube");
  });
});

// `--from` reads the links out of a file and sends only those a known site
// claims, as the core's plan marks them; --all-sites sends every one.
describe("add --from a file of links", () => {
  const bookmarks = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-from-"));
    const file = path.join(dir, "bookmarks.html");
    // Hand-written, modeled on a browser's bookmarks export.
    fs.writeFileSync(
      file,
      '<DL><DT><A HREF="https://x.test/a">A</A><DT><A HREF="https://blog.example/post">B</A>' +
        '<DT><A HREF="https://x.test/gone">C</A></DL>',
    );
    return file;
  };
  // Hand-written, modeled on a light PlanAnswer (plan.ts): the blog's link
  // no known site claims, and a link no downloader takes.
  const answer = (method: string, payload: Obj) =>
    method === "plan"
      ? {
          planned: [],
          inputs: payload["light"]
            ? (payload["of"] as { inputs: Array<Obj> }).inputs.map((input) => ({
                input,
                actions: [],
                ...(String(input["url"]).includes("blog.example")
                  ? { site: "blog.example", taken: true, unclaimed: true }
                  : String(input["url"]).includes("gone")
                    ? {
                        site: "x",
                        taken: false,
                        ignored: { code: "not_taken", message: "No downloader takes it" },
                      }
                    : { site: "x", taken: true }),
              }))
            : undefined,
        }
      : {
          outcome: "created",
          add: { _tag: "add", key: "k" },
          tasks: [{ ref: { _tag: "task", id: "7" }, input: 0, state: { _tag: "queued" } }],
          skipped: [],
          notices: [],
        };
  const sent = (r: { calls: ReadonlyArray<{ method: string; payload: Obj }> }) =>
    r.calls.find((c) => c.method === "add")?.payload["inputs"];

  it("adds the links a known site claims beside the ones named, which go as they are, and says by host what it left out and how many it skipped", async () => {
    const r = await run(
      ["add", "https://blog.example/named", "--from", bookmarks(), "--no-wait"],
      answer,
    );
    expect(sent(r)).toEqual([
      { _tag: "link", url: "https://blog.example/named" },
      { _tag: "link", url: "https://x.test/a" },
    ]);
    expect(r.printed).toContain("Left out 1 link on other sites (blog.example 1)");
    expect(r.printed).toContain("--all-sites sends them too");
    expect(r.printed).toContain("Skipped 1 link Arroxy can't download");
  });

  it("says how many of the links you have and how many are already in Downloads, once, with the command that shows the first copy and how to add them again, and still sends them, a link named beside the file keeping its own line; in a list of one word to a line, one that holds no link is skipped as add skips it, while notes are read for their links alone", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-from-"));
    const file = path.join(dir, "links.txt");
    fs.writeFileSync(
      file,
      [
        "https://x.test/had",
        "https://x.test/queued",
        "https://x.test/queued2",
        "https://x.test/new",
        "notalink",
      ].join("\n"),
    );
    // Hand-written, modeled on a light PlanAnswer (plan.ts) with
    // `InputPlan.verdict`.
    const verdicts: Obj = {
      "https://x.test/had": { _tag: "had" },
      "https://x.test/queued": { _tag: "in_downloads", task: "t_q" },
      "https://x.test/queued2": { _tag: "in_downloads", task: "t_q2" },
    };
    const handler = (method: string, payload: Obj) =>
      method === "plan"
        ? {
            planned: [],
            inputs: (payload["of"] as { inputs: Array<Obj> }).inputs.map((input) => {
              const v = verdicts[String(input["url"])];
              return String(input["url"]) === "notalink"
                ? {
                    input,
                    actions: [],
                    taken: false,
                    ignored: { code: "not_media", message: "Not a page Arroxy downloads from" },
                  }
                : { input, actions: [], site: "x", taken: true, ...(v ? { verdict: v } : {}) };
            }),
          }
        : {
            // Hand-written, modeled on AddReport (calls.ts): the add skips
            // the links already in Downloads, each naming its copy.
            outcome: "created",
            add: { _tag: "add", key: "k" },
            tasks: [{ ref: { _tag: "task", id: "7" }, input: 0, state: { _tag: "queued" } }],
            // The named link first, then the file's.
            skipped: (
              [
                ["t_named", 0],
                ["t_q", 2],
                ["t_q2", 3],
              ] as const
            ).map(([id, at]) => ({
              path: ["inputs", at],
              code: "in_downloads",
              message: "Already in Downloads",
              count: 1,
              of: { _tag: "task", where: {} },
              copy: { _tag: "task", id },
            })),
            notices: [],
          };
    const r = await run(["add", "https://x.test/named", "--from", file, "--no-wait"], handler);
    expect(sent(r)).toEqual(
      ["named", "had", "queued", "queued2", "new"].map((n) => ({
        _tag: "link",
        url: `https://x.test/${n}`,
      })),
    );
    expect(r.printed).toContain("You already have what 1 of these links leads to");
    expect(r.printed).toContain(
      "2 of these links are already in Downloads, the first: arroxy task show t_q",
    );
    expect(r.printed).toContain("or add them again with --again");
    expect(r.printed).not.toContain("task show t_q2");
    expect(r.printed.match(/skipped: Already in Downloads/g)).toHaveLength(1);
    expect(r.printed).toContain(
      "see it with arroxy task show t_named, or add it again with --again",
    );
    expect(r.printed).toContain("Skipped 1 link Arroxy can't download");
    // The same list as Windows PowerShell's `>` saves it, in UTF-16.
    const utf16 = path.join(dir, "utf16.txt");
    fs.writeFileSync(utf16, `\uFEFF${fs.readFileSync(file, "utf8")}`, "utf16le");
    expect(
      sent(await run(["add", "https://x.test/named", "--from", utf16, "--no-wait"], handler)),
    ).toEqual(sent(r));
    // Notes, with words on their own lines, send their links alone.
    const notes = path.join(dir, "notes.md");
    fs.writeFileSync(
      notes,
      ["TODO", "---", "https://x.test/new", "see https://x.test/had"].join("\n"),
    );
    const read = await run(["add", "--from", notes, "--no-wait"], handler);
    expect(sent(read)).toEqual(
      ["new", "had"].map((n) => ({ _tag: "link", url: `https://x.test/${n}` })),
    );
    expect(read.printed).not.toContain("Skipped");
  });

  it("refuses a file with no link a known site claims, or none at all, saying what to do", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-from-"));
    const only = path.join(dir, "only.txt");
    fs.writeFileSync(only, "https://blog.example/post");
    const none = path.join(dir, "none.txt");
    fs.writeFileSync(none, "no links here");
    for (const [file, says] of [
      [only, "Every link in " + only + " is on another site (blog.example 1): add --all-sites"],
      [none, "No links in"],
      [path.join(dir, "missing.txt"), "Can't read"],
    ] as const) {
      const r = await run(["add", "--from", file, "--no-wait"], answer);
      expect([r.code, sent(r), r.printed]).toEqual([2, undefined, expect.stringContaining(says)]);
    }
    const bare = await run(["add", "--no-wait"], answer);
    expect([bare.code, bare.printed]).toEqual([2, expect.stringContaining("--from")]);
  });
});

// A vote is the core's one vote write, which the command sends as given:
// the core decides whether it goes, as for every client.
describe("vote", () => {
  // Hand-written, modeled on front.ts `voteItem`'s report of a vote that went.
  const went = (ref: Obj) => ({
    dryRun: false,
    results: [
      {
        ref,
        outcome: "sent",
        changed: [],
        skipped: [],
        reach: {
          tasks: { count: 0, of: { _tag: "task", where: {} } },
          adds: { count: 0, of: { _tag: "add", where: {} } },
        },
        notices: [
          {
            id: "n1",
            code: "feedback_sent",
            params: { report: "r-1" },
            message: "Feedback sent: report r-1",
            cause: "network",
            at: "2026-12-13T00:00:00Z",
            actions: [],
          },
        ],
      },
    ],
    notices: [],
  });

  it.each([
    [["vote", "feature", "library"], { kind: "feature", id: "library" }],
    [["vote", "language", "hu"], { kind: "language", code: "hu" }],
  ])("%j sends the vote write naming it alone, and says it went", async (args, patch) => {
    const r = await run(args, (method, payload) => {
      expect(method).toBe("edit");
      expect(payload).toEqual({ batch: [{ ref: { _tag: "vote" }, patch }] });
      return went({ _tag: "vote" });
    });
    expect(r.code).toBe(0);
    expect(r.printed).toContain("r-1");
  });

  it("vote language for a language Arroxy has words for says so, naming it, and fails", async () => {
    // Hand-written, modeled on front.ts `voteItem`'s refusal of a shipped language.
    const r = await run(["vote", "language", "de-AT"], () => ({
      ...went({ _tag: "vote" }),
      results: [
        {
          ...went({ _tag: "vote" }).results[0],
          outcome: "refused",
          notices: [],
          skipped: [
            {
              code: "language_shipped",
              message: "Arroxy has de words already",
              params: { language: "de" },
              count: 1,
              of: { _tag: "vote" },
            },
          ],
        },
      ],
    }));
    expect(r.code).toBe(1);
    expect(r.printed).toContain("Arroxy has German words already");
  });

  it("device show names the language its person asked for that has no words, with the command that asks for it until it was asked", async () => {
    // Hand-written, modeled on get's answer for a device (records.ts, DeviceRecord).
    const device = (offered: boolean) => ({
      _tag: "device",
      ref: { _tag: "device", id: "d1" },
      revision: "1",
      message: "This computer",
      notices: [],
      actions: offered
        ? [
            {
              code: "ask_for_language",
              params: { language: "hu" },
              message: "Ask for hu",
              call: {
                _tag: "edit",
                batch: [{ ref: { _tag: "vote" }, patch: { kind: "language", code: "hu" } }],
              },
            },
          ]
        : [],
      spec: { name: "This computer", locale: "hu-HU" },
      shipped: {},
      thisSession: true,
      paired: false,
      lacking: "hu",
    });
    const ask = await run(["device", "show", "d1"], () => device(true));
    expect(ask.printed).toContain(
      "\n  language: Arroxy has no Hungarian words yet. To ask for them: arroxy vote language hu\n",
    );
    const asked = await run(["device", "show", "d1"], () => device(false));
    expect(asked.printed).toContain(
      "\n  language: Arroxy has no Hungarian words yet. Asked for already\n",
    );
  });
});

it("reset says what goes and how many before it asks, resets only with a yes, to what it showed, and says a part it refused as a failure", async () => {
  // Hand-written, modeled on the core's reset (reset.ts).
  const ref = { _tag: "reset_arroxy" };
  const record = {
    _tag: "reset_arroxy",
    ref,
    revision: "r1",
    message: "Reset Arroxy",
    notices: [],
    actions: [],
    parts: [
      { part: "downloads", count: 12, running: 1, unfinished: 2 },
      { part: "sign_ins", count: 3 },
      { part: "profiles", count: 0 },
      { part: "settings", count: 5 },
    ],
  };
  const none = { count: 0, of: { _tag: "task", where: {} } };
  const report = (skipped: ReadonlyArray<Obj>) => ({
    dryRun: false,
    results: [
      {
        ref,
        outcome: skipped.length === 0 ? "changed" : "refused",
        changed: [],
        skipped,
        reach: { tasks: none, adds: { count: 0, of: { _tag: "add", where: {} } } },
        notices: [],
      },
    ],
    notices: [],
  });
  const reset = (args: ReadonlyArray<string>, skipped: ReadonlyArray<Obj> = []) =>
    run(["reset", ...args], (m) => (m === "get" ? record : report(skipped)));
  const asked = await reset(["--downloads"]);
  expect(asked.code).toBe(2);
  expect(asked.calls.map((c) => c.method)).not.toContain("edit");
  const shown = await reset([]);
  expect(shown.printed).toMatch(/Downloads list \(12\)\n.*1 running download stops/);
  expect(shown.calls.map((c) => c.method)).not.toContain("edit");
  const yes = await reset(["--downloads", "--sign-ins", "--yes"]);
  expect(yes.code).toBe(0);
  expect(yes.calls.find((c) => c.method === "edit")?.payload).toMatchObject({
    batch: [
      {
        ref,
        patch: {
          parts: ["sign_ins", "downloads"],
          shown: "r1",
        },
      },
    ],
  });
  const grown = {
    code: "reset_unconfirmed",
    message: "It would reset more than was agreed to: ask the person first",
    params: { parts: [{ part: "downloads", count: 13 }] },
    count: 1,
    of: ref,
  };
  const no = await reset(["--downloads", "--yes"], [grown]);
  expect(no.code).not.toBe(0);
  expect(no.printed).not.toContain("Reset: ");
});

// `--attach` takes WebP files and says how to make one otherwise.
describe("feedback send", () => {
  // Hand-written: the container's first twelve bytes and a body, which is
  // all the command reads; the core checks and strips the rest.
  const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8L")]);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-attach-"));
  const file = (name: string, bytes: Buffer) => {
    const at = path.join(folder, name);
    fs.writeFileSync(at, bytes);
    return at;
  };
  // Its send as the core composes it (core front.ts, the feedback record).
  const at = (part: string) => ["batch", 0, "patch", part];
  const record = {
    _tag: "feedback",
    ref: { _tag: "feedback" },
    revision: "r1",
    images: { count: 3, bytes: 2_000_000, side: 2560 },
    actions: [
      {
        code: "send_report",
        message: "Send a report to Arroxy's maintainers",
        call: {
          _tag: "edit",
          batch: [{ ref: { _tag: "feedback" }, revision: "l1", patch: { diagnostics: "r1" } }],
        },
        slots: ["message", "contact", "diagnostics", "images"].map((need) => ({
          at: at(need),
          need,
        })),
      },
    ],
  };
  const sentReport = {
    dryRun: false,
    results: [
      {
        ref: { _tag: "feedback" },
        outcome: "sent",
        changed: [],
        skipped: [],
        reach: {
          tasks: { count: 0, of: { _tag: "task", where: {} } },
          adds: { count: 0, of: { _tag: "add", where: {} } },
        },
        notices: [],
      },
    ],
    notices: [],
  };

  it("sends each file's bytes, in order, as the report's images", async () => {
    const a = file("a.webp", webp);
    const b = file("b.webp", Buffer.concat([webp, Buffer.from("x")]));
    const r = await run(["feedback", "send", "hello", "--attach", a, "--attach", b], (m) =>
      m === "get" ? record : sentReport,
    );
    expect(r.code).toBe(0);
    const edit = r.calls.find((c) => c.method === "edit")?.payload as Obj;
    const patch = (edit["batch"] as Array<Obj>)[0]?.["patch"] as Obj;
    expect(patch["images"]).toEqual([
      webp.toString("base64"),
      Buffer.concat([webp, Buffer.from("x")]).toString("base64"),
    ]);
  });

  it("says before it sends which sites the diagnostics name, and nothing of them without the diagnostics", async () => {
    const named = { ...record, sites: { named: ["youtube", "moewalls.com"], others: true } };
    const line = "Sites the diagnostics name: youtube, moewalls.com, another site";
    const answer = (m: string) => (m === "get" ? named : sentReport);
    expect((await run(["feedback", "send", "hi"], answer)).printed).toContain(line);
    expect((await run(["feedback", "show"], answer)).printed).toContain(line);
    const without = await run(["feedback", "send", "hi", "--no-diagnostics"], answer);
    expect(without.code).toBe(0);
    expect(without.printed).not.toContain("moewalls.com");
  });

  describe("with links to offer", () => {
    const task = (id: string) => ({ _tag: "task", id });
    const [plain] = record.actions;
    const offering = {
      ...record,
      links: [
        { task: task("t-1"), title: "One", link: "https://moewalls.com/one" },
        { task: task("t-2"), title: "Two", link: "https://example.org/" },
      ],
      actions: [
        plain,
        {
          ...plain,
          code: "send_report_with_links",
          slots: [...plain!.slots, { at: at("links"), need: "links" }],
        },
      ],
    };
    const answer = (m: string) => (m === "get" ? offering : sentReport);
    const patchOf = (r: Awaited<ReturnType<typeof run>>) =>
      (r.calls.find((c) => c.method === "edit")?.payload as { batch: Array<{ patch: Obj }> })
        ?.batch[0]?.patch;
    const both = [task("t-1"), task("t-2")];

    it("a terminal lists them and asks, taking only a yes or a no", async () => {
      const yes = await run(
        ["feedback", "send", "hi"],
        answer,
        [],
        [
          ["[y/n]", ""],
          ["[y/n]", "y"],
        ],
      );
      expect(yes.printed).toContain("One: https://moewalls.com/one");
      expect(patchOf(yes)).toMatchObject({ links: both, linksOk: both });
      const no = await run(["feedback", "send", "hi"], answer, [], [["[y/n]", "n"]]);
      expect(patchOf(no)).toMatchObject({ message: "hi" });
      expect(patchOf(no)).not.toHaveProperty("links");
      // Input that ends unanswered sends nothing.
      const gone = await run(["feedback", "send", "hi"], answer, [], [["[y/n]", ""]]);
      expect([gone.code, patchOf(gone)]).toEqual([1, undefined]);
    });

    it("with nobody to ask, the report goes without them and says so, naming no flag", async () => {
      const r = await run(["feedback", "send", "hi"], answer);
      expect(r.code).toBe(0);
      expect(patchOf(r)).not.toHaveProperty("links");
      expect(r.printed).toContain("Sending without the links");
      expect(r.printed).not.toContain("--links");
    });

    it("--links names those that go and --no-links none, without asking", async () => {
      const one = await run(["feedback", "send", "hi", "--links", "t-2"], answer);
      expect(patchOf(one)).toMatchObject({ links: [task("t-2")], linksOk: [task("t-2")] });
      const none = await run(["feedback", "send", "hi", "--no-links"], answer);
      expect(patchOf(none)).not.toHaveProperty("links");
      expect(none.printed).not.toContain("Sending without the links");
      const stray = await run(["feedback", "send", "hi", "--links", "t-9"], answer);
      expect([stray.code, patchOf(stray)]).toEqual([2, undefined]);
    });
  });

  it("refuses a fourth file, and one the core's limit says is too big", async () => {
    const a = file("c.webp", webp);
    const four = await run(
      ["feedback", "send", "hi", "--attach", a, "--attach", a, "--attach", a, "--attach", a],
      (m) => (m === "get" ? record : sentReport),
    );
    expect(four.code).toBe(2);
    expect(four.printed).toContain("at most 3 screenshots");
    const big = await run(["feedback", "send", "hi", "--attach", a], (m) =>
      m === "get" ? { ...record, images: { count: 3, bytes: 10, side: 2560 } } : sentReport,
    );
    expect(big.code).toBe(2);
    expect(big.printed).toContain("is over 10 bytes");
  });
});

it("prints the notices a write's and an add's report carry, each with its actions' commands", async () => {
  // Hand-written, modeled on settings.ts `ownToolNotice` on the report of
  // setting a tool's own file, and on codes.ts `unmanaged` on the report's
  // own notices, for a setting its batch no longer names, with Unset.
  const reset = {
    _tag: "edit",
    batch: [{ ref: { _tag: "setting", key: "tools.yt-dlp" }, patch: { value: null } }],
  };
  const unset = {
    _tag: "edit",
    batch: [{ ref: { _tag: "setting", key: "start_at_login" }, patch: { value: null } }],
  };
  const notice = (code: string, cause: string, params: Obj, actions: ReadonlyArray<Obj>) => ({
    id: code,
    code,
    params,
    message: "m",
    cause,
    at: "2026-11-18T00:00:00Z",
    actions,
  });
  const written = await run(["setting", "set", "tools.yt-dlp", "--value", "/opt/yt-dlp"], (m) =>
    m === "get"
      ? {
          _tag: "setting",
          ref: { _tag: "setting", key: "tools.yt-dlp" },
          revision: "1",
          message: "m",
          notices: [],
          actions: [],
        }
      : {
          dryRun: false,
          notices: [
            notice(
              "unmanaged",
              "config",
              { owner: "my-sync", of: { _tag: "setting", key: "start_at_login" } },
              [{ code: "unset", message: "m", call: unset }],
            ),
          ],
          results: [
            refReport({ _tag: "setting", key: "tools.yt-dlp" }, "changed", {
              notices: [
                notice("own_tool", "tool", { tool: "yt-dlp", path: "/opt/yt-dlp" }, [
                  { code: "reset_tool", params: { tool: "yt-dlp" }, message: "m", call: reset },
                ]),
              ],
            }),
          ],
        },
  );
  expect(written.code).toBe(0);
  expect(written.printed).toContain(
    "  notice: Arroxy won't update or test your own yt-dlp. Keeping it up to date and safe is up to you: an old one can break downloads.\n" +
      "    Use Arroxy's own yt-dlp: arroxy setting unset tools.yt-dlp\n",
  );
  expect(written.printed).toContain(
    "notice: Owned by my-sync but no longer in its batch\n" +
      "  Unset: back to what Arroxy ships: arroxy setting unset start_at_login",
  );
  // Hand-written, modeled on AddReport (calls.ts) naming an existing
  // subscription, with the notice codes.ts gives it and its Apply the new
  // choices, its call written as an edit of that add.
  const apply = {
    _tag: "edit",
    batch: [{ ref: { _tag: "add", key: "k" }, patch: { choices: { kind: "audio" } } }],
  };
  const added = await run(["add", "https://x.test/list", "--no-wait"], () => ({
    outcome: "existing",
    add: { _tag: "add", key: "k" },
    tasks: [],
    skipped: [],
    notices: [
      notice("subscription_exists", "choice", { key: "k" }, [
        { code: "apply_choices", message: "m", call: apply },
      ]),
    ],
  }));
  expect(added.code).toBe(0);
  expect(added.printed).toContain(
    "  notice: Already subscribed to this list and kind\n" +
      `    Apply the new choices: ${editLine(apply.batch)}`,
  );
});

it("follows a set as it changes, one line per record, the payload naming the filter, until its core stops, which it says, exiting 4", async () => {
  // Hand-written, modeled on WatchEvent (calls.ts).
  const r = await run(["task", "watch", "--state", "failed"], () => ({}), [
    {
      _tag: "record",
      cursor: "1",
      view: 1,
      record: {
        ...task7,
        state: {
          _tag: "failed",
          ended: "2026-11-09T00:00:00Z",
          failure: {
            code: "gone",
            message: "Gone at its site",
            params: { site: "example" },
            actions: [],
          },
        },
        message: "Gone at its site",
      },
    },
    { _tag: "live", cursor: "2" },
    { _tag: "left", cursor: "3", ref: { _tag: "task", id: "7" } },
  ]);
  expect(r.code).toBe(4);
  expect(r.calls).toEqual([
    { method: "watch", payload: { of: { _tag: "task", where: { state: ["failed"] } } } },
  ]);
  const printed = r.printed.trim().split("\n");
  expect(printed).toHaveLength(4);
  expect(printed[0]).toMatch(/7.*failed.*Removed at example/);
  expect(printed[1]).toContain("7");
  // The watch ended, as a stopping core ends it.
  expect(printed[2]).toBe("Arroxy was stopped.");
});

// A task record asking its question, as an unended task carries one.
const asks = <Q>(rec: Obj, question: Q) => ({
  ...rec,
  state: { _tag: "active", question },
});
// Hand-written, modeled on a task record waiting on its question
// (questions.ts): one choice prompt, one which-entries prompt with more to
// list showing one entry the library has, the composed answer with a slot
// per prompt, the one profile for all kept entries', kept entries' profiles', Download again's, More's and the
// yes to its size's, its Accept, the answer as it stands with a slot for
// that yes, and Add without starting, the same answer with the pause
// beside it.
// Its listed entries are records of their own, which `find` pages:
// hand-written, modeled on a FindPage of ListedRecord (records.ts), two
// pages of one entry each, the first had.
const listedEntry = (n: number, had: boolean) => ({
  _tag: "listed",
  ref: { _tag: "listed", walk: { task: "7", epoch: 1 }, entry: `e${n}` },
  revision: "3",
  message: `Entry ${n}`,
  notices: [],
  actions: [],
  list: { site: "fake.test", id: "PL" },
  numbers: {},
  position: n,
  leadsTo: { site: "fake.test", id: `v${n}` },
  isList: false,
  title: n === 1 ? "First" : n === 2 ? "Second" : "Third",
  probing: false,
  result: had ? "present" : "none",
  ...(had ? { had: true } : {}),
  // The second is one the filters would leave out, as the core words it; a
  // third, past the places, neither.
  ...(n === 3
    ? {}
    : n === 2
      ? {
          out: {
            code: "filter",
            params: { filter: "filter.duration" },
            message: "Filtered out by “filter.duration”",
          },
        }
      : { preselected: true }),
});
const listedPages = (payload: Obj) =>
  (payload["page"] as Obj | undefined)?.["after"] === "1"
    ? { _tag: "records", records: [listedEntry(2, false)] }
    : { _tag: "records", records: [listedEntry(1, true)], total: 2, next: "1" };
const asking = asks(task7, {
  prompts: [
    {
      _tag: "choice",
      message: "Which kind",
      choice: "kind",
      options: [
        { value: "audio", message: "Audio" },
        { value: "video", message: "Video" },
      ],
    },
    {
      _tag: "entries",
      message: "Which entries",
      list: { item: { site: "fake.test", id: "PL" }, kind: "playlist" },
      listed: { count: 1, of: { _tag: "listed", where: { walk: { task: "7", epoch: 1 } } } },
      had: 1,
      more: true,
      looked: 0,
      howMany: false,
    },
  ],
  answer: {
    code: "answer",
    message: "Answer",
    call: {
      _tag: "edit",
      batch: [
        {
          ref: task7.ref,
          patch: { choices: { kind: "accepted" }, pick: {} },
          revision: "3",
        },
      ],
    },
    slots: [
      { at: ["batch", 0, "patch", "choices", "kind"], need: "answer", prompt: 0 },
      { at: ["batch", 0, "patch", "pick", "keep"], need: "answer", prompt: 1 },
      { at: ["batch", 0, "patch", "pick", "profile"], need: "profile", prompt: 1 },
      { at: ["batch", 0, "patch", "pick", "profiles"], need: "profiles", prompt: 1 },
      { at: ["batch", 0, "patch", "pick", "again"], need: "again", prompt: 1 },
      { at: ["batch", 0, "patch", "pick", "sizeOk"], need: "sizeOk" },
    ],
  },
  actions: [
    {
      code: "accept",
      message: "Accept",
      call: {
        _tag: "edit",
        batch: [
          {
            ref: task7.ref,
            patch: { choices: { kind: "accepted" }, pick: {} },
            revision: "3",
          },
        ],
      },
      slots: [{ at: ["batch", 0, "patch", "pick", "sizeOk"], need: "sizeOk" }],
    },
    {
      code: "answer_paused",
      message: "Add without starting",
      call: {
        _tag: "edit",
        batch: [
          {
            ref: task7.ref,
            patch: { choices: { kind: "accepted" }, pick: {}, want: "paused" },
            revision: "3",
          },
        ],
      },
      slots: [
        { at: ["batch", 0, "patch", "choices", "kind"], need: "answer", prompt: 0 },
        { at: ["batch", 0, "patch", "pick", "keep"], need: "answer", prompt: 1 },
        { at: ["batch", 0, "patch", "pick", "profile"], need: "profile", prompt: 1 },
        { at: ["batch", 0, "patch", "pick", "profiles"], need: "profiles", prompt: 1 },
        { at: ["batch", 0, "patch", "pick", "again"], need: "again", prompt: 1 },
        { at: ["batch", 0, "patch", "pick", "sizeOk"], need: "sizeOk" },
      ],
    },
    {
      code: "list_more",
      message: "List more",
      call: {
        _tag: "edit",
        batch: [{ ref: task7.ref, patch: { list: { to: 101 } }, revision: "3" }],
      },
      slots: [{ at: ["batch", 0, "patch", "list", "to"], need: "to" }],
    },
    {
      code: "list_all",
      message: "List all",
      call: {
        _tag: "edit",
        batch: [{ ref: task7.ref, patch: { list: "all" }, revision: "3" }],
      },
    },
  ],
});

// The words of the command a question's text prints to answer it.
const printedAnswer = (printed: string) =>
  printed.match(/^Take what is suggested: arroxy (.*)$/m)![1]!.split(" ");

it("a remake skipped because another remake of the file hasn't ended prints the command that shows that remake, from a result's action and from a Start over alike", async () => {
  // Hand-written, modeled on the core's refusal of a second remake of one
  // file (codes.ts, `remake_underway`), whose skip names the remake that
  // hasn't ended (calls.ts, `Skip.remaking`).
  const underway = {
    code: "remake_underway",
    message: "Another remake of this file hasn't ended yet",
    count: 1,
    of: { _tag: "task", where: { ids: [] } },
    remaking: { _tag: "task", id: "t_remake" },
  };
  const result = {
    _tag: "result",
    ref: { _tag: "result", id: "r1" },
    revision: "1",
    message: "One",
    notices: [],
    actions: [
      {
        code: "extract_audio",
        message: "Extract audio",
        call: { _tag: "add", inputs: [{ _tag: "result", id: "r1" }], choices: { kind: "audio" } },
        slots: [{ at: ["choices"], need: "choices" }],
        outcome: "copy",
      },
    ],
  };
  const added = await run(["result", "extract-audio", "r1", "--no-wait"], (m) =>
    m === "get"
      ? result
      : {
          outcome: "refused",
          tasks: [],
          skipped: [{ ...underway, path: ["inputs", 0] }],
          notices: [],
        },
  );
  expect(added.printed).toContain("    see it with arroxy task show t_remake");
  const startOver = {
    _tag: "edit",
    batch: [{ ref: { _tag: "task", id: "7" }, patch: { startOver: true }, revision: "3" }],
  };
  const again = await run(["task", "start-over", "7"], (m) =>
    m === "get"
      ? { ...task7, actions: [{ code: "start_over", message: "Start over", call: startOver }] }
      : {
          dryRun: false,
          notices: [],
          results: [
            refReport({ _tag: "task", id: "7" }, "refused", {
              skipped: [{ ...underway, of: { _tag: "task", where: { ids: ["7"] } } }],
            }),
          ],
        },
  );
  expect(again.code).not.toBe(0);
  expect(again.printed).toContain(
    "    the download that makes it again: arroxy task show t_remake",
  );
});

it("an answer skipped as already in Downloads prints the command that shows that copy and the one that downloads it again, and fails", async () => {
  // Hand-written, modeled on the core's report of an answer taking a video
  // another task in Downloads makes (tasks.ts, copyAgain).
  const again = {
    _tag: "edit",
    batch: [
      {
        ref: { _tag: "task", id: "7" },
        patch: { choices: { kind: "video", duplicates: "again" } },
      },
    ],
  };
  const skipped = {
    dryRun: false,
    notices: [],
    results: [
      refReport({ _tag: "task", id: "7" }, "refused", {
        skipped: [
          {
            code: "in_downloads",
            message: "Already in Downloads",
            count: 1,
            of: { _tag: "task", where: { ids: ["7"] } },
            copy: { _tag: "task", id: "t_copy" },
          },
        ],
        actions: [{ code: "download_again", message: "Download again", call: again }],
      }),
    ],
  };
  const r = await run(["answer", "7", "--kind", "2", "--no-wait"], (m) =>
    m === "get" ? asking : skipped,
  );
  expect(r.code).not.toBe(0);
  expect(r.printed).toContain("the copy in Downloads: arroxy task show t_copy");
  expect(r.printed).toMatch(/Download again\W+arroxy /);
});

it("answers a question by putting each pick in its prompt's slot, an option by its number, value or name, and refuses a choice it doesn't ask, or an option it doesn't offer, naming in its prompt the flags it takes", async () => {
  const r = await run(["answer", "7", "--kind", "2", "--keep", "v1,v2", "--no-wait"], (m) =>
    m === "get" ? asking : changed,
  );
  expect(r.code).toBe(0);
  expect(r.calls[1]).toEqual({
    method: "edit",
    payload: {
      batch: [
        {
          ref: task7.ref,
          patch: { choices: { kind: "video" }, pick: { keep: ["v1", "v2"] } },
          revision: "3",
        },
      ],
    },
  });
  // A yes-or-no choice's flag sends its value, false as well as true.
  const cover = choicesAsked([
    {
      _tag: "choice",
      message: "Cover",
      choice: "embed.cover",
      options: [
        { value: true, message: "Yes" },
        { value: false, message: "No" },
      ],
      preselected: true,
    },
  ]);
  for (const value of [false, true]) {
    const r = await run(["answer", "7", "--embed.cover", String(value), "--no-wait"], (m) =>
      m === "get" ? cover : changed,
    );
    expect(r.calls[1]?.payload).toMatchObject({
      batch: [{ patch: { choices: { "embed.cover": value } } }],
    });
  }
  const byValue = await run(["answer", "7", "--kind", "audio", "--no-wait"], (m) =>
    m === "get" ? asking : changed,
  );
  expect(byValue.calls[1]?.payload).toMatchObject({
    batch: [{ patch: { choices: { kind: "audio" } } }],
  });
  const byName = await run(["answer", "7", "--kind", "Audio", "--no-wait"], (m) =>
    m === "get" ? asking : changed,
  );
  expect(byName.calls[1]?.payload).toMatchObject({
    batch: [{ patch: { choices: { kind: "audio" } } }],
  });
  for (const given of ["9", "Pictures"]) {
    const unoffered = await run(["answer", "7", "--kind", given], () => asking);
    expect(unoffered.code).toBe(2);
    expect(unoffered.printed).toContain(
      `task 7 doesn't offer ${given}; its question offers 1. Audio only, 2. Video`,
    );
    expect(unoffered.calls.map((c) => c.method)).toEqual(["get"]);
  }
  const unasked = await run(["answer", "7", "--quality.height", "720"], () => asking);
  expect(unasked.code).toBe(2);
  expect(unasked.calls.map((c) => c.method)).toEqual(["get"]);
  expect((await run(["answer", "7"], () => asking)).printed).toContain(
    "--keep <ids>|none, --all-but <ids>, --but <ids>, --also <ids>, --again <ids>, --profile-for-all <profile>, --profile <ids>=<profile>, --paused, --yes)",
  );
});

it("a link with no video under a video profile prints what it has and the numbered options that fit, and the command that answers with the suggested one, which its details and its row in the list lead to; --instead, or a line typed in a terminal, answers with one by its number, key or name, refusing a value the question doesn't offer, there, or typed, where it asks again, naming its options as the question numbers them, an empty line taking the suggestion where it has one and asked again where it has none; --yes, which would pick for the person, is refused and sends nothing", async () => {
  const slots = [{ at: ["batch", 0, "patch", "profile"], need: "answer", prompt: 0 }];
  const noVideo = asks(task7, {
    prompts: [
      {
        _tag: "missing",
        message: "This link has no video",
        kind: "video",
        has: ["audio"],
        from: "profile",
        // Each profile by the name the client gives it, never the core's English.
        options: [
          { value: "builtin.everything", message: "Everything in the core's English" },
          { value: "builtin.audio", message: "Audio in the core's English" },
        ],
        preselected: "builtin.audio",
        why: { code: "kind_missing", params: { kind: "video" } },
      },
    ],
    answer: {
      code: "answer",
      message: "Answer",
      call: {
        _tag: "edit",
        batch: [{ ref: task7.ref, patch: { profile: "builtin.audio" }, revision: "3" }],
      },
      slots,
    },
  });
  const shown = await run(["answer", "7"], () => noVideo);
  expect(shown.printed).toContain("This link has no video");
  expect(shown.printed).toContain("It has sound.");
  expect(shown.printed).toMatch(/2\. Audio only {2}"builtin\.audio" {2}\(suggested\)/);
  expect(shown.printed).toContain(
    "Take what is suggested: arroxy answer 7 --instead builtin.audio\n",
  );
  // Its details and its row among the downloads lead there.
  const waits = {
    ...noVideo,
    state: {
      ...noVideo.state,
      wait: { _tag: "question", message: "Waiting for an answer", movedBy: "person" },
    },
  };
  expect((await run(["task", "show", "7"], () => waits)).printed).toContain(
    "  wait: Waiting for an answer\n  asks: This link has no video\n    It has sound.\n  see the choices and answer: arroxy answer 7\n",
  );
  const listed = {
    _tag: "records",
    records: [waits, { ...task7, ref: { _tag: "task", id: "8" } }],
  };
  expect(
    (await run(["task", "list", "--needs-person", "true"], () => listed)).printed.match(
      /arroxy answer \d+/g,
    ),
  ).toEqual(["arroxy answer 7"]);
  const asPrinted = await run([...printedAnswer(shown.printed), "--no-wait"], (m) =>
    m === "get" ? noVideo : changed,
  );
  expect(asPrinted.calls[1]?.payload).toMatchObject({
    batch: [{ patch: { profile: "builtin.audio" } }],
  });
  const answered = await run(["answer", "7", "--instead", "builtin.everything", "--no-wait"], (m) =>
    m === "get" ? noVideo : changed,
  );
  expect(answered.code).toBe(0);
  expect(answered.calls[1]).toEqual({
    method: "edit",
    payload: {
      batch: [{ ref: task7.ref, patch: { profile: "builtin.everything" }, revision: "3" }],
    },
  });
  const byName = await run(["answer", "7", "--instead", "audio only", "--no-wait"], (m) =>
    m === "get" ? noVideo : changed,
  );
  expect(byName.calls[1]?.payload).toMatchObject({
    batch: [{ patch: { profile: "builtin.audio" } }],
  });
  const byNumber = await run(["answer", "7", "--instead", "1", "--no-wait"], (m) =>
    m === "get" ? noVideo : changed,
  );
  expect(byNumber.calls[1]?.payload).toMatchObject({
    batch: [{ patch: { profile: "builtin.everything" } }],
  });
  for (const line of ["1", "builtin.everything", "everything"])
    expect(await answeredInTerminal(noVideo, [["This link has no video: ", line]])).toEqual([
      { profile: "builtin.everything" },
    ]);
  // An empty line takes the suggestion the question shows; with none, no
  // option is the person's yet, so it asks again.
  expect(await answeredInTerminal(noVideo, [["This link has no video: ", ""]])).toEqual([
    { profile: "builtin.audio" },
  ]);
  // With none, the core's answer holds the first option (questions.ts
  // `missingOf`), which no one picked.
  const unsuggested = asks(task7, {
    ...((noVideo.state as Obj)["question"] as Obj),
    prompts: [
      {
        ...(((noVideo.state as Obj)["question"] as Obj)["prompts"] as ReadonlyArray<Obj>)[0],
        preselected: undefined,
      },
    ],
    answer: {
      code: "answer",
      message: "Answer",
      call: {
        _tag: "edit",
        batch: [{ ref: task7.ref, patch: { profile: "builtin.everything" }, revision: "3" }],
      },
      slots,
    },
    actions: [],
  });
  expect(
    await answeredInTerminal(unsuggested, [
      ["This link has no video: ", ""],
      ["This link has no video: ", "2"],
    ]),
  ).toEqual([{ profile: "builtin.audio" }]);
  // Input that ends there answers nothing: the question waits, and the CLI
  // says how to answer it, as where it can't ask.
  const ended = await terminalRun(unsuggested, [["This link has no video: ", ""]]);
  expect(ended.calls.filter((c) => c.method === "edit")).toEqual([]);
  expect(ended.printed).toContain("task 7 asks:");
  // A line that names none is refused as --instead refuses it, and asked again.
  expect(
    await answeredInTerminal(noVideo, [
      ["This link has no video: ", "9"],
      ["task 7 doesn't offer 9; its question offers 1. Everything, 2. Audio only", "1"],
    ]),
  ).toEqual([{ profile: "builtin.everything" }]);
  const yes = await run(["answer", "7", "--yes"], () => noVideo);
  expect(yes.code).toBe(2);
  expect(yes.printed).toContain(
    "task 7's question has no answer as it stands: pick one of its options with --instead",
  );
  expect(yes.calls.map((c) => c.method)).toEqual(["get"]);
  const unknown = await run(["answer", "7", "--instead", "builtin.1080p"], () => noVideo);
  expect(unknown.code).toBe(2);
  expect(unknown.printed).toContain(
    "task 7 doesn't offer builtin.1080p; its question offers 1. Everything, 2. Audio only",
  );
  expect(unknown.calls.map((c) => c.method)).toEqual(["get"]);
  // Asked by the add or the task, it offers the kinds the link has, each as
  // the Download choice names it, never the core's English.
  const byKind = asks(task7, {
    prompts: [
      {
        ...((noVideo.state as Obj)["question"] as { prompts: ReadonlyArray<Obj> }).prompts[0],
        from: "choice",
        options: [{ value: "audio", message: "Audio in the core's English" }],
        preselected: "audio",
      },
    ],
    answer: {
      code: "answer",
      message: "Answer",
      call: { _tag: "edit", batch: [{ ref: task7.ref, patch: {}, revision: "3" }] },
      slots: [{ at: ["batch", 0, "patch", "choices", "kind"], need: "answer", prompt: 0 }],
    },
  });
  const kinds = await run(["answer", "7"], () => byKind);
  expect(kinds.printed).toMatch(/1\. Audio only {2}"audio" {2}\(suggested\)/);
  const kindByName = await run(["answer", "7", "--instead", "Audio only", "--no-wait"], (m) =>
    m === "get" ? byKind : changed,
  );
  expect(kindByName.calls[1]?.payload).toMatchObject({
    batch: [{ patch: { choices: { kind: "audio" } } }],
  });
});

it("the command a question prints answers it as it stands and runs as printed: each choice left accepted so it keeps its source, a list's entries with no video left skipped, and a large answer's size said before the command that says yes to it", async () => {
  // A choice and a list's entries (`asking`), and a yes-or-no choice whose
  // suggestion is No, none of which a value in the command should fix.
  const cover = choicesAsked([
    {
      _tag: "choice",
      message: "Cover",
      choice: "embed.cover",
      options: [
        { value: true, message: "Yes" },
        { value: false, message: "No" },
      ],
      preselected: false,
    },
  ]);
  for (const [question, patch] of [
    [asking, { choices: { kind: "accepted" }, pick: { sizeOk: true } }],
    [cover, { choices: { "embed.cover": "accepted" } }],
  ] as const) {
    const words = printedAnswer((await run(["answer", "7"], () => question)).printed);
    expect(words).toEqual(["answer", "7", "--yes"]);
    const answered = await run([...words, "--no-wait"], (m) => (m === "get" ? question : changed));
    expect(answered.code).toBe(0);
    expect(answered.calls[1]).toEqual({
      method: "edit",
      payload: { batch: [{ ref: task7.ref, patch, revision: "3" }] },
    });
  }
  // Hand-written, modeled on tasks.ts' missing prompt over a list's
  // entries: its suggestion is never chosen for the person, and left
  // alone those entries are skipped.
  const skipped = asks(task7, {
    prompts: [
      {
        _tag: "missing",
        message: "This link has no video",
        kind: "video",
        has: ["documents"],
        from: "profile",
        options: [{ value: "builtin.everything", message: "Everything" }],
        preselected: "builtin.everything",
        entries: 12,
        skip: true,
        why: { code: "kind_missing", params: { kind: "video" } },
      },
    ],
    answer: {
      code: "answer",
      message: "Answer",
      call: { _tag: "edit", batch: [{ ref: task7.ref, patch: { pick: {} }, revision: "3" }] },
      slots: [{ at: ["batch", 0, "patch", "pick", "missing"], need: "answer", prompt: 0 }],
    },
    actions: [
      {
        code: "accept",
        message: "Accept",
        call: { _tag: "edit", batch: [{ ref: task7.ref, patch: { pick: {} }, revision: "3" }] },
      },
    ],
  });
  const words = printedAnswer((await run(["answer", "7"], () => skipped)).printed);
  expect(words).toEqual(["answer", "7", "--yes"]);
  const kept = await run([...words, "--no-wait"], (m) => (m === "get" ? skipped : changed));
  expect(kept.calls[1]?.payload).toEqual({
    batch: [{ ref: task7.ref, patch: { pick: {} }, revision: "3" }],
  });
  // An answer whose size asks a yes: the count comes first, then the
  // command, whose --yes is that yes.
  const question = (asking.state as Obj)["question"] as Obj;
  const big = asks(task7, {
    ...question,
    answer: { ...(question["answer"] as Obj), size: { known: false, ask: true } },
  });
  const printed = (await run(["answer", "7"], () => big)).printed;
  expect(printed).toContain(
    "Answering as it stands starts an unknown number of downloads: add --yes\nTake what is suggested: arroxy answer 7 --yes\n",
  );
  const yes = await run([...printedAnswer(printed), "--no-wait"], (m) =>
    m === "get" ? big : changed,
  );
  expect(yes.calls[1]?.payload).toEqual({
    batch: [
      {
        ref: task7.ref,
        patch: { choices: { kind: "accepted" }, pick: { sizeOk: true } },
        revision: "3",
      },
    ],
  });
});

it("a question's text marks each listed entry the answer as suggested keeps, the library has or the filters would leave out, and says what it takes of the entries not listed yet; a wait that ends on it prints its entries as records of their own", async () => {
  // Each listed entry of every page with its position, marked when the
  // library has it or the filters would leave it out, found by the ref the
  // prompt names, sent as it came.
  const pages = (m: string, payload: Obj) => (m === "find" ? listedPages(payload) : asking);
  const listed = await run(["answer", "7"], pages);
  const of = { _tag: "listed", where: { walk: { task: "7", epoch: 1 } } };
  expect(listed.printed).toMatch(/1 {2}e1 {2}First {2}\(have it\)/);
  expect(listed.printed).toMatch(/2 {2}e2 {2}Second {2}\(Filtered out by “Length”\)\n/);
  // Then what the answer as suggested takes of the entries not listed yet.
  expect(listed.printed).toContain("The rest of the list, not listed yet, is not preselected");
  // Under a how many that keeps part of them, as many as it leaves room for.
  const capped = asks(task7, {
    ...asking.state.question,
    prompts: asking.state.question.prompts.map((p: Obj) =>
      p["_tag"] === "entries"
        ? { ...p, total: 300, preselectsRest: true, preselectsRestUpTo: 15 }
        : p,
    ),
  });
  const upTo = await run(["answer", "7"], (m) =>
    m === "find" ? { _tag: "records", records: [listedEntry(1, false)] } : capped,
  );
  expect(upTo.printed).toMatch(/1 {2}e1 {2}First {2}\(preselected\)\n/);
  expect(upTo.printed).toContain(
    "Up to 15 of the other 299 items, not listed yet, are preselected",
  );
  expect(listed.calls.slice(1, 3)).toEqual([
    { method: "find", payload: { of } },
    { method: "find", payload: { of, page: { after: "1" } } },
  ]);
  // A wait that ends on the question prints, in JSON, the wait, the task's
  // record, then each listed entry as a record of its own.
  const of7 = { _tag: "task", where: { add: ["k"] } };
  const json = await run(["add", "https://x.test/a", "--json"], (m, payload) =>
    m === "add"
      ? {
          outcome: "created",
          add: { _tag: "add", key: "k" },
          tasks: [{ ref: task7.ref, input: 0, state: { _tag: "active" } }],
          skipped: [],
          notices: [],
        }
      : m === "wait"
        ? {
            settled: true,
            groups: [{ key: { state: "active" }, count: 1, of: of7 }],
            onPerson: {
              count: 1,
              of: of7,
              tasks: [
                {
                  ref: task7.ref,
                  title: "A video",
                  message: "Waiting for an answer",
                  state: {
                    _tag: "active",
                    wait: {
                      _tag: "question",
                      message: "Waiting for an answer",
                      movedBy: "person",
                      cause: "choice",
                      step: "7.1.screen",
                    },
                  },
                },
              ],
            },
          }
        : pages(m, payload),
  );
  const lines = json.printed
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Obj);
  expect(
    lines.filter((l) => l["type"] === "record").map((l) => (l["value"] as Obj)["ref"]),
  ).toEqual([task7.ref, listedEntry(1, true).ref, listedEntry(2, false).ref]);
});

it("a question's text says when it lists more, over which tab, or why listing stopped in the catalog's words", async () => {
  const entries = (more: Obj) =>
    asks(asking, {
      ...asking.state.question,
      prompts: asking.state.question.prompts.map((p: Obj) =>
        p["_tag"] === "entries" ? { ...p, ...more } : p,
      ),
    });
  expect((await run(["answer", "7"], () => entries({ listing: true }))).printed).toContain(
    "(listing more of the list)",
  );
  // The channel's tab a question asks over, named.
  expect(
    (
      await run(["answer", "7"], () =>
        entries({
          list: { item: { site: "fixture", id: "CH-videos" }, kind: "tab", tab: "releases" },
        }),
      )
    ).printed,
  ).toContain("(over the channel's Releases tab)");
  // The failure in the catalog's words, never its bare code.
  const failed = entries({
    failed: { code: "engine_error", params: { engine: "fake", output: "the page failed" } },
  });
  const words = (await run(["answer", "7"], () => failed)).printed;
  expect(words).toContain("(listing stopped: fake failed)");
  expect(words).not.toContain("listing stopped: engine_error");
});

it("task list-more sends the question's List more, at the position --to names or the one the core composed; --to is refused where an action has no place for it", async () => {
  for (const [args, to] of [
    [[], 101],
    [["--to", "300"], 300],
  ] as const) {
    const r = await run(["task", "list-more", "7", ...args], (m) =>
      m === "get" ? asking : changed,
    );
    expect(r.code).toBe(0);
    expect(r.calls.findLast((c) => c.method === "edit")).toEqual({
      method: "edit",
      payload: { batch: [{ ref: task7.ref, patch: { list: { to } }, revision: "3" }] },
    });
  }
  const bad = await run(["task", "list-more", "7", "--to", "x"], () => asking);
  expect(bad.code).toBe(2);
  const stray = await run(["task", "list-all", "7", "--to", "5"], () => asking);
  expect(stray.code).toBe(2);
  expect(stray.calls.map((c) => c.method)).toEqual(["get"]);
});

// The yes a list's answer and Download the rest need past 1,000 downloads,
// or an unknown number (writes.ts, `sizeOk`; codes.ts, `size_unconfirmed`).
const sizeSlot = (...at: ReadonlyArray<string>) => ({
  at: ["batch", 0, "patch", ...at, "sizeOk"],
  need: "sizeOk",
});
// The core's answer to an edit: skipped for want of the yes unless the
// call's `at` holds one.  Hand-written, modeled on a WriteReport with a
// skip (calls.ts) and `size_unconfirmed` (codes.ts).
const sized =
  (record: Obj, at: (patch: Obj) => unknown) =>
  (m: string, p: Obj): unknown =>
    m === "get"
      ? record
      : m === "find"
        ? listedPages(p)
        : at((p["batch"] as ReadonlyArray<Obj>)[0]!["patch"] as Obj) !== undefined
          ? changed
          : {
              dryRun: false,
              notices: [],
              results: [
                refReport({ _tag: "task", id: "7" }, "refused", {
                  skipped: [
                    {
                      code: "size_unconfirmed",
                      params: { known: false, paused: false },
                      message: "It adds many downloads, or an unknown number: confirm it first",
                      count: 1,
                      of: { _tag: "task", id: "7" },
                    },
                  ],
                }),
              ],
            };

it("Download the rest past 1,000 downloads sends its yes with --yes, and without it, where it can't ask, says how many it starts, or adds paused where the core says so, and to add --yes; in a terminal it asks first, sending the yes to the size it showed, or nothing", async () => {
  // Hand-written, modeled on a list task's `kept_first` notice and its
  // Download the rest (tasks.ts, `noticeActions`).
  const takeOf = (more: Obj = {}) => ({
    code: "take_rest",
    message: "Download the rest",
    call: { _tag: "edit", batch: [{ ref: task7.ref, patch: { rest: {} }, revision: "3" }] },
    slots: [sizeSlot("rest")],
    size: { count: 4900, known: false, ask: true, ...more },
  });
  const recordOf = (take: Obj) => ({
    ...task7,
    notices: [{ id: "n1", code: "kept_first", message: "Kept 100", actions: [take] }],
  });
  const record = recordOf(takeOf());
  const core = sized(record, (patch) => (patch["rest"] as Obj)["sizeOk"]);
  const unconfirmed = await run(["task", "take-rest", "7", "--no-input"], core);
  expect([unconfirmed.code, unconfirmed.calls.map((c) => c.method)]).toEqual([2, ["get"]]);
  expect(unconfirmed.printed).toContain(
    "Download the rest starts up to 4,900 downloads: add --yes",
  );
  const paused = await run(
    ["task", "take-rest", "7", "--no-input"],
    sized(recordOf(takeOf({ paused: true })), (patch) => (patch["rest"] as Obj)["sizeOk"]),
  );
  expect(paused.printed).toContain(
    "Download the rest adds up to 4,900 downloads paused: add --yes",
  );
  const yes = await run(["task", "take-rest", "7", "--yes"], core);
  expect([yes.code, yes.calls[1]?.payload["batch"]]).toEqual([
    0,
    [{ ref: task7.ref, patch: { rest: { sizeOk: true } }, revision: "3" }],
  ]);
  const asked = "Download the rest starts up to 4,900 downloads. Start them?";
  const typedYes = await run(["task", "take-rest", "7"], core, [], [[asked, "y"]]);
  expect([typedYes.code, typedYes.calls[1]?.payload["batch"]]).toEqual([
    0,
    [
      {
        ref: task7.ref,
        patch: { rest: { sizeOk: { count: 4900, known: false, ask: true } } },
        revision: "3",
      },
    ],
  ]);
  const typedNo = await run(["task", "take-rest", "7"], core, [], [[asked, "n"]]);
  expect([typedNo.printed.includes(asked), typedNo.calls.map((c) => c.method)]).toEqual([
    true,
    ["get"],
  ]);
});

// An action's refusal of a flag it has no slot for stayed English in every
// language, unlike the refusals beside it.
it("an action refuses a flag it has no slot for in the terminal's language, and in English with --json", async () => {
  germanEverywhere();
  for (const [flag, value, said] of [
    ["--name", "x", "Polish it: akzeptiert kein --name"],
    ["--to", "5", "Polish it: akzeptiert kein --to"],
    ["--omit", "folder", "Polish it: akzeptiert weder --omit noch --include"],
  ] as const) {
    const r = await run(["task", "polish", "7", flag, value], () => task7);
    expect([r.code, r.printed]).toEqual([2, expect.stringContaining(said)]);
  }
  const json = await run(["--json", "task", "polish", "7", "--name", "x"], () => task7);
  expect(JSON.parse(json.printed.trim().split("\n")[0]!)).toEqual({
    type: "error",
    value: { code: "usage", message: "Polish it: takes no --name" },
  });
});

// Hand-written, modeled on a look-up add's Download and Add without
// starting (tasks.ts, the add's `accept` actions; writes.ts, `AddAccept`).
const pasteRef = { _tag: "add", key: "a1" };
const pasteOffered = (code: string, patch: Obj) => ({
  code,
  message: code,
  call: { _tag: "edit", batch: [{ ref: pasteRef, patch, revision: "2" }] },
  slots: [
    { at: ["batch", 0, "patch", "accept", "sizeOk"], need: "sizeOk" },
    { at: ["batch", 0, "patch", "accept", "howMany"], need: "howMany" },
  ],
  size: { count: 6, known: true },
});
const paste = {
  _tag: "add",
  ref: pasteRef,
  revision: "2",
  actions: [
    pasteOffered("accept", { accept: {} }),
    pasteOffered("answer_paused", { want: "paused", accept: {} }),
    {
      code: "pause",
      message: "Pause",
      call: { _tag: "edit", batch: [{ ref: pasteRef, patch: { want: "paused" }, revision: "2" }] },
    },
  ],
};
const pasteCore = (m: string) => (m === "get" ? paste : changed);

it("a paste offers its Download as Download, which keeps each list's first N, or all, with --how-many, Add without starting too, and sends as it stands without it", async () => {
  const shown = await run(["request", "show", "a1"], pasteCore);
  expect(shown.printed).toContain("arroxy request accept a1  Download\n");
  const sent = (r: { calls: ReadonlyArray<{ payload: Obj }> }) =>
    (r.calls[1]?.payload["batch"] as ReadonlyArray<{ patch: Obj }> | undefined)?.[0]?.patch;
  const first = await run(["request", "accept", "a1", "--how-many", "5"], pasteCore);
  expect([first.code, sent(first)]).toEqual([0, { accept: { howMany: 5 } }]);
  const all = await run(["request", "accept", "a1", "--how-many", "all"], pasteCore);
  expect([all.code, sent(all)]).toEqual([0, { accept: { howMany: "all" } }]);
  const paused = await run(["request", "answer-paused", "a1", "--how-many", "1"], pasteCore);
  expect([paused.code, sent(paused)]).toEqual([0, { want: "paused", accept: { howMany: 1 } }]);
  const plain = await run(["request", "accept", "a1"], pasteCore);
  expect([plain.code, sent(plain)]).toEqual([0, { accept: {} }]);
});

it("a --how-many that is no count of 1 or more nor all is refused before anything is sent, and one on an action that keeps no how many is refused unsent", async () => {
  for (const typo of ["0", "2.5", "All"]) {
    const bad = await run(["request", "accept", "a1", "--how-many", typo], pasteCore);
    expect([typo, bad.code, bad.calls]).toEqual([typo, 2, []]);
    expect(bad.printed).toContain(
      `--how-many takes a number of entries, 1 or more, or all, not ${typo}`,
    );
  }
  const stray = await run(["request", "pause", "a1", "--how-many", "5"], pasteCore);
  expect([stray.code, stray.calls.map((c) => c.method)]).toEqual([2, ["get"]]);
  expect(stray.printed).toContain("takes no --how-many");
});

it("answers with everything but some entries, Download again, kept entries' own profiles and Add without starting; --but and --also edit the preselection; a bare position is a range of one, a position the question lists goes as the id listed at it, and two answers at once or a profile without entries is a usage error", async () => {
  const r = await run(
    [
      "answer",
      "7",
      "--all-but",
      "v3,4-6",
      "--again",
      "v1",
      "--profile",
      "v2,7-8=small",
      "--paused",
      "--no-wait",
    ],
    (m) => (m === "get" ? asking : changed),
  );
  expect(r.code).toBe(0);
  expect(r.calls.find((c) => c.method === "edit")).toEqual({
    method: "edit",
    payload: {
      batch: [
        {
          ref: task7.ref,
          patch: {
            choices: { kind: "accepted" },
            pick: {
              keep: { allBut: ["v3", { from: 4, to: 6 }] },
              again: ["v1"],
              profiles: [{ entries: ["v2", { from: 7, to: 8 }], profile: "small" }],
            },
            want: "paused",
          },
          revision: "3",
        },
      ],
    },
  });
  // Two answers at once, or a profile without its entries, is a usage error.
  // `--paused` alone adds the preselection without starting.
  const paused = await run(["answer", "7", "--keep", "2", "--paused", "--no-wait"], (m) =>
    m === "get" ? asking : changed,
  );
  expect(paused.calls.find((c) => c.method === "edit")?.payload).toEqual({
    batch: [
      {
        ref: task7.ref,
        patch: {
          choices: { kind: "accepted" },
          pick: { keep: [{ from: 2, to: 2 }] },
          want: "paused",
        },
        revision: "3",
      },
    ],
  });
  // --but and --also keep the preselection less those and with these, How many still holding.
  const listing = (m: string) =>
    m === "find"
      ? { _tag: "records", records: [1, 2, 3].map((n) => listedEntry(n, n === 1)) }
      : m === "get"
        ? asking
        : changed;
  const edited = await run(["answer", "7", "--also", "3", "--no-wait"], listing);
  expect(edited.calls.find((c) => c.method === "edit")?.payload["batch"]).toMatchObject([
    { patch: { pick: { keep: { preselected: { also: ["e3"] } } } } },
  ]);
  // The numbers a question prints are positions of the entries it lists, so
  // each goes as that entry's id, which a list whose positions change at each
  // listing takes too; a range reaching past them goes as typed, for the core.
  for (const [flag, typed, sent] of [
    ["--keep", "2-3", ["e2", "e3"]],
    ["--keep", "3-4", [{ from: 3, to: 4 }]],
    ["--keep", "3-2", [{ from: 3, to: 2 }]],
    ["--all-but", "1,v9", { allBut: ["e1", "v9"] }],
  ] as const) {
    const kept = await run(["answer", "7", flag, typed, "--no-wait"], listing);
    expect(kept.calls.find((c) => c.method === "edit")?.payload["batch"], typed).toMatchObject([
      { patch: { pick: { keep: sent } } },
    ]);
  }
  const own = await run(["answer", "7", "--profile", "2-3=small", "--no-wait"], listing);
  expect(own.calls.find((c) => c.method === "edit")?.payload["batch"]).toMatchObject([
    { patch: { pick: { profiles: [{ entries: ["e2", "e3"], profile: "small" }] } } },
  ]);
  // The core takes --also of an entry preselected, which then costs no place, and --but of
  // one that isn't, which changes nothing; the window's chooser sends such an also.
  const fresh = (m: string) =>
    m === "find"
      ? { _tag: "records", records: [listedEntry(1, false), listedEntry(3, false)] }
      : m === "get"
        ? asking
        : changed;
  const either = await run(["answer", "7", "--also", "1", "--but", "3", "--no-wait"], fresh);
  expect(either.calls.find((c) => c.method === "edit")?.payload["batch"]).toMatchObject([
    { patch: { pick: { keep: { preselected: { but: ["e3"], also: ["e1"] } } } } },
  ]);
  // --also of one its filters leave out, or of one you have without --again, changes nothing.
  const filtered = await run(["answer", "7", "--also", "2", "--no-wait"], listing);
  expect([filtered.code, filtered.printed]).toEqual([
    2,
    expect.stringContaining("--also names 2, which its filters turn away all the same"),
  ]);
  const have = await run(["answer", "7", "--also", "1", "--no-wait"], listing);
  expect([have.code, have.printed]).toEqual([
    2,
    expect.stringContaining("--also names 1, which you have already"),
  ]);
  const again = await run(["answer", "7", "--also", "1", "--again", "1", "--no-wait"], listing);
  expect(again.calls.find((c) => c.method === "edit")?.payload["batch"]).toMatchObject([
    { patch: { pick: { keep: { preselected: { also: ["e1"] } }, again: ["e1"] } } },
  ]);
  const both = await run(["answer", "7", "--keep", "v1", "--all-but", "v2"], () => asking);
  expect(both.code).toBe(2);
  const mixed = await run(["answer", "7", "--all-but", "v1", "--also", "v2"], () => asking);
  expect([mixed.code, mixed.printed]).toEqual([
    2,
    expect.stringContaining("--but and --also change what is preselected"),
  ]);
  const bare = await run(["answer", "7", "--profile", "small"], () => asking);
  expect(bare.code).toBe(2);
  expect([...both.calls, ...mixed.calls, ...bare.calls].map((c) => c.method)).toEqual([
    "get",
    "get",
    "get",
  ]);
});

it("answers one profile for all the kept entries with --profile-for-all, which a row's --profile takes too; a question with no such slot is a usage error", async () => {
  const r = await run(
    ["answer", "7", "--profile-for-all", "small", "--profile", "v2=big", "--no-wait"],
    (m) => (m === "get" ? asking : changed),
  );
  expect(r.code).toBe(0);
  expect(r.calls[1]).toEqual({
    method: "edit",
    payload: {
      batch: [
        {
          ref: task7.ref,
          patch: {
            choices: { kind: "accepted" },
            pick: { profile: "small", profiles: [{ entries: ["v2"], profile: "big" }] },
          },
          revision: "3",
        },
      ],
    },
  });
  // A question whose answer has no slot for it refuses the flag.
  const q = asking.state.question as Obj;
  const answer = q["answer"] as Obj;
  const bare = asks(task7, {
    ...q,
    answer: {
      ...answer,
      slots: (answer["slots"] as ReadonlyArray<Obj>).filter((x) => x["need"] !== "profile"),
    },
  });
  const refused = await run(["answer", "7", "--profile-for-all", "small"], () => bare);
  expect(refused.code).toBe(2);
  expect(refused.printed).toContain(
    "task 7 doesn't ask which entries or how many: no --profile-for-all",
  );
  expect(refused.calls.map((c) => c.method)).toEqual(["get"]);
});

// An add's Download and Add without starting, as the core composes
// them on the add's record.  Hand-written, modeled on tasks.ts'
// `acceptActions`, the size unknown, as before a pasted list has listed.
it("answers a whole request with --request, without starting it with --paused, an unknown size only with --yes; a download beside --request, a pick, no request named, or a request with nothing left to answer is a usage error", async () => {
  const action = (code: string, patch: Obj) => ({
    code,
    message: code === "accept" ? "Download" : "Add without starting",
    call: { _tag: "edit", batch: [{ ref: { _tag: "add", key: "k" }, revision: "3", patch }] },
    slots: [sizeSlot("accept")],
    size: { known: false, ask: true },
  });
  const add = {
    _tag: "add",
    ref: { _tag: "add", key: "k" },
    revision: "3",
    actions: [
      action("accept", { accept: {} }),
      action("answer_paused", { accept: {}, want: "paused" }),
    ],
  };
  const core = sized(add, (patch) => (patch["accept"] as Obj)["sizeOk"]);
  const yes = await run(["answer", "--request", "k", "--yes"], core);
  expect([yes.code, yes.calls]).toEqual([
    0,
    [
      { method: "get", payload: { ref: { _tag: "add", key: "k" } } },
      {
        method: "edit",
        payload: {
          batch: [
            { ref: { _tag: "add", key: "k" }, revision: "3", patch: { accept: { sizeOk: true } } },
          ],
        },
      },
      // The report reads back the record it names changed, to say what it is now.
      { method: "get", payload: { ref: { _tag: "task", id: "7" } } },
    ],
  ]);
  const paused = await run(["answer", "--request", "k", "--paused", "--yes"], core);
  expect(paused.calls[1]?.payload["batch"]).toMatchObject([
    { patch: { accept: { sizeOk: true }, want: "paused" } },
  ]);
  const refused = await run(["answer", "--request", "k", "--no-input"], core);
  expect([refused.code, refused.calls.map((c) => c.method)]).toEqual([1, ["get", "edit"]]);
  expect(refused.printed).toContain("to start them anyway, run it again with --yes");
  const both = await run(["answer", "7", "--request", "k"], core);
  const pick = await run(["answer", "--request", "k", "--keep", "1"], core);
  const part = await run(["answer", "--request", "k", "--filter.date-after", "2026-01-01"], core);
  const neither = await run(["answer"], core);
  const none = await run(
    ["answer", "--request", "k"],
    sized({ ...add, actions: [] }, () => true),
  );
  expect([both, pick, part, neither, none].map((r) => [r.code, r.calls.length])).toEqual([
    [2, 0],
    [2, 0],
    [2, 0],
    [2, 0],
    [2, 1],
  ]);
  expect(none.printed).toContain("request k has no question left to answer");
});

it("answers how many entries with --how-many, a number or all, and refuses the entries flag a question doesn't ask, as answer --help says of each", async () => {
  // Hand-written, modeled on a list task's question that asks how many
  // (questions.ts): one entries prompt, whose slot in the composed answer
  // holds the count that stands.
  const asked = asks(task7, {
    prompts: [
      {
        _tag: "entries",
        message: "How many entries",
        list: { item: { site: "fake.test", id: "PL" }, kind: "playlist" },
        listed: { count: 0, of: { _tag: "listed", where: { walk: { task: "7", epoch: 1 } } } },
        had: 0,
        more: false,
        looked: 0,
        howMany: true,
      },
    ],
    answer: {
      code: "answer",
      message: "Answer",
      call: {
        _tag: "edit",
        batch: [{ ref: task7.ref, patch: { pick: { howMany: 50 }, choices: {} }, revision: "3" }],
      },
      slots: [{ at: ["batch", 0, "patch", "pick", "howMany"], need: "answer", prompt: 0 }],
    },
    actions: [],
  });
  for (const [typed, howMany] of [
    ["20", 20],
    ["all", "all"],
  ] as const) {
    const r = await run(["answer", "7", "--how-many", typed, "--no-wait"], (m) =>
      m === "get" ? asked : changed,
    );
    expect(r.code).toBe(0);
    expect(r.calls[1]).toEqual({
      method: "edit",
      payload: {
        batch: [{ ref: task7.ref, patch: { pick: { howMany }, choices: {} }, revision: "3" }],
      },
    });
  }
  // Each entries flag answers one kind of question, and the other is refused.
  const keep = await run(["answer", "7", "--keep", "shown"], () => asked);
  expect(keep.code).toBe(2);
  expect(keep.printed).toContain("use --how-many");
  expect(keep.calls.map((c) => c.method)).toEqual(["get"]);
  const howMany = await run(["answer", "7", "--how-many", "5"], () => asking);
  expect(howMany.code).toBe(2);
  expect(howMany.printed).toContain("use --keep");
  expect(howMany.calls.map((c) => c.method)).toEqual(["get"]);
  const logged: Array<string> = [];
  vi.spyOn(console, "log").mockImplementation((s) => void logged.push(String(s)));
  expect((await run(["answer", "--help"], () => ({}))).code).toBe(0);
  const help = logged.join("\n");
  expect(help).toMatch(
    /--how-many string +[^\n]*a question that asks how many[^\n]*: a number, or all\n/,
  );
});

it("names an entry in its list by one of number, id or item, and an item or a list by its link, typed with or without https:// as add takes it, as the core resolves it", async () => {
  // Hand-written, modeled on get's answer for a missing record (calls.ts).
  const absent = { _tag: "absent", message: "No such record", nearest: [] };
  const byNumber = await run(
    ["entry", "show", "youtube/PL1", "--at", "3", "--request", "k"],
    () => absent,
  );
  expect(byNumber.calls[0]).toEqual({
    method: "get",
    payload: {
      ref: { _tag: "entry", list: { site: "youtube", id: "PL1" }, at: { number: "3" }, add: "k" },
    },
  });
  // Hand-written, modeled on plan's InputPlan for a link that names an
  // item in a list (plan.ts).
  const planned = (url: string) => ({
    planned: [
      {
        input: {
          input: { _tag: "link", url },
          taken: true,
          names: "both",
          list: { kind: "playlist", entryWord: "videos", key: { site: "youtube", id: "PL1" } },
          item: { key: { site: "youtube", id: "v1" }, results: [], tasks: [] },
          actions: [],
        },
        offer: "none",
        profile: null,
        pin: 0,
        choices: {},
        names: [],
        needs: [],
        notices: [],
        actions: [],
      },
    ],
  });
  const link = "https://www.youtube.com/watch?v=v1&list=PL1";
  const answer = (m: string, p: Obj) =>
    m === "plan"
      ? planned(((p["of"] as Obj)["inputs"] as Array<Obj>)[0]!["url"] as string)
      : absent;
  const byItem = await run(["entry", "show", link, "--item", link], answer);
  expect(byItem.calls.at(-1)).toEqual({
    method: "get",
    payload: {
      ref: {
        _tag: "entry",
        list: { site: "youtube", id: "PL1" },
        at: { item: { site: "youtube", id: "v1" } },
      },
    },
  });
  const item = await run(["item", "show", link], answer);
  expect(item.calls.at(-1)).toEqual({
    method: "get",
    payload: { ref: { _tag: "item", site: "youtube", id: "v1" } },
  });
  // As an address bar shows it, without https://: the link, as add reads it, never <site>/<id>.
  const bare = await run(["item", "show", link.slice("https://".length)], answer);
  expect(bare.calls.map((c) => c.payload)).toEqual([
    { of: { _tag: "add", inputs: [{ _tag: "link", url: link }] } },
    { ref: { _tag: "item", site: "youtube", id: "v1" } },
  ]);
  const bareList = await run(
    ["entry", "show", "www.youtube.com/playlist?list=PL1", "--at", "3"],
    answer,
  );
  expect(bareList.calls[0]!.payload).toEqual({
    of: {
      _tag: "add",
      inputs: [{ _tag: "link", url: "https://www.youtube.com/playlist?list=PL1" }],
    },
  });
  expect(bareList.calls.at(-1)!.payload["ref"]).toMatchObject({
    list: { site: "youtube", id: "PL1" },
  });
  // A link no site's rule claims is its host's, its id the link's path, as
  // Arroxy prints it: a key, though it reads as a link, and so is an IPv6 host's.
  for (const [word, site, id] of [
    ["example.com//media/clip.mp4", "example.com", "/media/clip.mp4"],
    ["[::1]//clip.mp4", "[::1]", "/clip.mp4"],
  ])
    expect((await run(["item", "show", word!], () => absent)).calls).toEqual([
      { method: "get", payload: { ref: { _tag: "item", site, id } } },
    ]);
  const byId = await run(["entry", "show", "youtube/PL1", "--id", "e1"], () => absent);
  expect((byId.calls[0]!.payload["ref"] as Obj)["at"]).toEqual({ id: "e1" });
  // An entry action takes the entry the same way.
  const again = await run(["entry", "add-item-again", "youtube/PL1", "--at", "3"], () => absent);
  expect(again.calls[0]!.payload["ref"]).toMatchObject({ at: { number: "3" } });
  // A link the core names no list for: the core's answer, not a usage error.
  const itemOnly = (url: string) => ({
    planned: [
      {
        ...planned(url).planned[0]!,
        input: { ...planned(url).planned[0]!.input, list: undefined, names: "item" },
      },
    ],
  });
  const noList = await run(["entry", "show", link, "--at", "1"], (m, p) =>
    m === "plan" ? itemOnly(String(((p["of"] as Obj)["inputs"] as Array<Obj>)[0]!["url"])) : absent,
  );
  expect(noList.code).toBe(1);
  expect(noList.calls.map((c) => c.method)).toEqual(["plan"]);
  // Entry flags with no list would reach every entry: refused.
  const stray = await run(["entry", "watch", "--item", "youtube/v1"], () => absent);
  expect(stray.code).toBe(2);
  expect(stray.calls).toEqual([]);
  const twice = await run(
    ["entry", "show", "youtube/PL1", "--at", "3", "--id", "e1"],
    () => absent,
  );
  expect(twice.code).toBe(2);
  expect(twice.calls).toEqual([]);
});

// `item show 'пример.com/a'` said "No item xn--e1afmkfd.com//a".
it("an item no site's rule claims is named as its link reads, its host in the script it was typed in, and that name reads back as the same item", async () => {
  // Hand-written, modeled on plan's InputPlan for a link the generic site
  // takes (plan.ts): its key the host as a URL parses it, its id the path.
  const key = { site: "xn--e1afmkfd.com", id: "/a" };
  // Hand-written, modeled on get's answer for a missing record (calls.ts).
  const absent = {
    _tag: "absent",
    ref: { _tag: "item", ...key },
    message: "No such record",
    nearest: [],
  };
  const answer = (m: string, p: Obj) =>
    m === "plan"
      ? {
          planned: [
            {
              input: {
                input: ((p["of"] as Obj)["inputs"] as Array<Obj>)[0],
                taken: true,
                names: "item",
                item: { key, results: [], tasks: [] },
                actions: [],
              },
              offer: "none",
              profile: null,
              pin: 0,
              choices: {},
              names: [],
              needs: [],
              notices: [],
              actions: [],
            },
          ],
        }
      : absent;
  const shown = await run(["item", "show", "пример.com/a"], answer);
  // Quoted as a shell takes it back.
  expect(shown.printed).toContain(`No item ${shellWord("пример.com/a")}\n`);
  // Typed back, it is the same item.
  expect((await run(["item", "show", "пример.com/a"], answer)).calls.at(-1)).toEqual({
    method: "get",
    payload: { ref: { _tag: "item", ...key } },
  });
});

it("shows an entry's numbers as Arroxy first listed it, the site's own as the --at that names the entry", async () => {
  // Hand-written, modeled on EntryRecord (records.ts) with EntryNumbers (plan.ts).
  const numbered = {
    _tag: "entry",
    ref: { _tag: "entry", list: { site: "youtube", id: "PL1" }, at: { id: "e1" } },
    revision: "0",
    message: "First video",
    notices: [],
    actions: [],
    numbers: { site: "12", date: { day: "2026-11-17", count: 2 }, place: 3 },
  };
  const r = await run(["entry", "show", "youtube/PL1", "--id", "e1"], () => numbered);
  expect(r.code).toBe(0);
  expect(r.printed).toContain("site's number: 12 (--at 12)");
  expect(r.printed).toContain("date: 2026-11-17, number 2 that day");
  expect(r.printed).toContain("place in the list: 3, when Arroxy first listed it");
});

// A page whose video is embedded from another site: the task's details say
// where the video comes from and that it follows the page's site.
it("shows where a pasted page's embedded video comes from, following the page's site", async () => {
  // Hand-written, modeled on TaskRecord (records.ts) with TaskSummary's embeddedFrom.
  const task = {
    _tag: "task",
    ref: { _tag: "task", id: "t1" },
    revision: "0",
    message: "Sunset on the harbour: looked up",
    notices: [],
    actions: [],
    item: { site: "youtube", id: "jNQXAC9IVRw" },
    summary: {
      link: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
      title: "Sunset on the harbour",
      embeddedFrom: {
        site: "youtube",
        host: "youtube.com",
        entryWord: "videos",
        page: "saltyshots.blog",
      },
    },
  };
  const r = await run(["task", "show", "t1"], () => task);
  expect(r.code).toBe(0);
  expect(r.printed).toContain(
    "embedded from: youtube.com; it follows the page's site, saltyshots.blog",
  );
});

it("when no record is the one a read names, says so first, named as it was looked up, then lists the ones the core finds nearest it, each as the words entry list prints for it, and the command that lists them", async () => {
  // Hand-written, modeled on get's answer for an item several entries of a
  // list lead to (entries.ts `resolve`): absent, each as nearest, with the
  // request the get named.
  const ref = {
    _tag: "entry",
    list: { site: "youtube", id: "PL1" },
    at: { item: { site: "youtube", id: "v1" } },
    add: "k",
  };
  const nearest = [
    { _tag: "entry", list: { site: "youtube", id: "PL1" }, at: { id: "e1" }, add: "k" },
    { _tag: "entry", list: { site: "youtube", id: "PL1" }, at: { id: "e4" }, add: "k" },
  ];
  const absent = { _tag: "absent", ref, message: "No such entry", nearest };
  // A request is named as the request noun names it.
  // Hand-written, modeled on get's answer for an add it has none of (front.ts, `absent`).
  const request = await run(["request", "show", "99999"], () => ({
    _tag: "absent",
    ref: { _tag: "add", key: "99999" },
    message: "No such add",
    nearest: [],
  }));
  expect(request.printed.trim().split("\n")).toEqual([
    "No request 99999",
    "See them: arroxy request list",
  ]);
  // A record type of two words: its command in kebab case, its name in
  // the glossary's words.  Hand-written, modeled on front.ts's `absent`
  // for a profile group, with settings.ts's nearest groups.
  const group = await run(["profile-group", "show", "kidz"], () => ({
    _tag: "absent",
    ref: { _tag: "profile_group", key: "kidz" },
    message: "No such profile group",
    nearest: [{ _tag: "profile_group", key: "kids" }],
  }));
  expect(group.calls[0]).toEqual({
    method: "get",
    payload: { ref: { _tag: "profile_group", key: "kidz" } },
  });
  expect(group.printed.trim().split("\n")).toEqual([
    "No profile group kidz",
    "Did you mean one of these?",
    "  kids",
    "See them: arroxy profile-group list",
  ]);
  for (const args of [
    ["entry", "show", "youtube/PL1", "--item", "youtube/v1", "--request", "k"],
    ["entry", "add-item-again", "youtube/PL1", "--item", "youtube/v1", "--request", "k"],
  ]) {
    const r = await run(args, () => absent);
    expect(r.code).toBe(1);
    const lines = r.printed.split("\n").map((l) => l.trim());
    expect(lines[0]).toBe("No entry youtube/PL1 --item youtube/v1 --request k");
    expect(lines).toContain("youtube/PL1 --id e1 --request k");
    expect(lines).toContain("youtube/PL1 --id e4 --request k");
    expect(lines.filter((l) => l !== "").at(-1)).toBe("See them: arroxy entry list youtube/PL1");
  }
});

// A write's skip said "No such record", and "refused".
it("a write that names a record the core has none of says which, by the record or by the field that named it, then the ones nearest it", async () => {
  // Hand-written, modeled on a task's write that names a profile the core
  // has none of (tasks.ts, `newProfile`): the task skipped, the profile
  // missing, with the profiles nearest it.
  const written = await run(["task", "polish", "7"], (method) =>
    method === "get"
      ? task7
      : {
          dryRun: false,
          notices: [],
          results: [
            refReport(task7.ref, "refused", {
              skipped: [
                {
                  code: "not_found",
                  message: "No such record",
                  count: 1,
                  of: task7.ref,
                  missing: { _tag: "profile", key: "musik" },
                  nearest: [{ _tag: "profile", key: "music" }],
                },
              ],
            }),
          ],
        },
  );
  const lines = written.printed.split("\n").map((l) => l.trim());
  expect(lines).toContain("task 7: not changed");
  expect(lines).toContain("skipped: no profile musik");
  expect(lines.indexOf("music")).toBeGreaterThan(lines.indexOf("skipped: no profile musik"));
  // Hand-written, modeled on a write over a set whose members vanished
  // (front.ts `reportOf`, `of: ids(s.ids)`): the records by their keys, not
  // the set's filter.
  const set = await run(["task", "polish", "7"], (method) =>
    method === "get"
      ? task7
      : {
          dryRun: false,
          notices: [],
          results: [
            refReport(task7.ref, "refused", {
              skipped: [
                {
                  code: "not_found",
                  message: "No such record",
                  count: 2,
                  of: { _tag: "task", where: { ids: ["t9", "t10"] } },
                  missing: { _tag: "task", where: { ids: ["t9", "t10"] } },
                },
              ],
            }),
          ],
        },
  );
  expect(set.printed.split("\n").map((l) => l.trim())).toContain("skipped: no task t9, t10");
  // Hand-written, modeled on a device write whose active profile the core
  // has none of (settings.ts): the skip is about the device, its path the
  // field, with the profiles nearest the one named.
  const device = {
    _tag: "device",
    ref: { _tag: "device", id: "d1" },
    revision: "1",
    message: "This computer",
    notices: [],
    actions: [],
  };
  const field = await run(["device", "set", "d1", "--active-profile", "musik"], (method) =>
    method === "get"
      ? device
      : {
          dryRun: false,
          notices: [],
          results: [
            refReport(device.ref, "refused", {
              skipped: [
                {
                  code: "not_found",
                  message: "No such record",
                  path: ["patch", "activeProfile"],
                  count: 1,
                  of: device.ref,
                  missing: { _tag: "profile", key: "musik" },
                  nearest: [{ _tag: "profile", key: "music" }],
                },
              ],
            }),
          ],
        },
  );
  expect(field.printed).toContain("skipped: the active profile names no profile Arroxy has");
  expect(field.printed).toContain("music");
  // Hand-written, modeled on a request's profile the core has none of
  // (tasks.ts): no records nearest it.
  const request = {
    _tag: "add",
    ref: { _tag: "add", key: "k" },
    revision: "1",
    message: "m",
    notices: [],
    actions: [],
  };
  const profile = await run(["request", "set", "k", "--set", 'profile="musik"'], (method) =>
    method === "get"
      ? request
      : {
          dryRun: false,
          notices: [],
          results: [
            refReport(request.ref, "refused", {
              skipped: [
                {
                  code: "not_found",
                  message: "No such record",
                  path: ["patch", "profile"],
                  count: 1,
                  of: request.ref,
                  missing: { _tag: "profile", key: "musik" },
                },
              ],
            }),
          ],
        },
  );
  expect(profile.printed).toContain("request k: not changed");
  expect(profile.printed).toContain("skipped: no such profile");
  // Hand-written, modeled on a profile placed beside one the core has none
  // of (settings.ts `placeOf`): the path is the patch's place, which names
  // a record of the written one's own kind, and its key the one typed.
  const moved = await run(["profile", "move", "music", "--before", "filmz"], (method) =>
    method === "get"
      ? { ...request, _tag: "profile", ref: { _tag: "profile", key: "music" } }
      : {
          dryRun: false,
          notices: [],
          results: [
            refReport({ _tag: "profile", key: "music" }, "refused", {
              skipped: [
                {
                  code: "not_found",
                  params: { key: "filmz" },
                  message: "No such record",
                  path: ["patch", "place"],
                  count: 1,
                  of: { _tag: "profile", key: "music" },
                  missing: { _tag: "profile", key: "filmz" },
                  nearest: [{ _tag: "profile", key: "films" }],
                },
              ],
            }),
          ],
        },
  );
  expect(moved.printed).toContain("skipped: no profile filmz to place it beside");
});

it("names in a noun's help each action code its own subcommand takes, to send with arroxy call", async () => {
  // A core whose catalog puts an action named list on tasks.
  const view = newer({
    code: "list",
    kind: "action",
    carries: "call",
    on: ["task"],
    message: "List it",
    params: { type: "object", properties: {} },
  });
  const logged: Array<string> = [];
  vi.spyOn(console, "log").mockImplementation((s) => void logged.push(String(s)));
  const r = await run(["task", "--help"], () => ({}), [], undefined, view);
  expect(r.code).toBe(0);
  expect(logged.join("\n").split("\n")).toContainEqual(expect.stringMatching(/list.*arroxy call/));
});

// Words as a shell splits them: a POSIX shell's, which ends a single-quoted
// word at the next `'` and keeps the character after a bare `\`, or
// PowerShell's, which reads a doubled quote, `'` or a curly one, inside a
// single-quoted word as one, and takes a word in double quotes as it is where
// it holds nothing to expand, as the CLI's hold nothing.
const quotedWords = (line: string, posix: boolean) => {
  const quote = (c: string | undefined) => (posix ? c === "'" : /['‘’‚‛]/.test(c ?? ""));
  const words: Array<string> = [];
  let word: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === " ") {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else if (quote(c)) {
      word ??= "";
      for (i++; i < line.length; i++)
        if (!quote(line[i])) word += line[i];
        else if (!posix && quote(line[i + 1])) word += line[++i];
        else break;
    } else if (!posix && c === '"') {
      word ??= "";
      for (i++; i < line.length && line[i] !== '"'; i++) word += line[i];
    } else if (posix && c === "\\") word = (word ?? "") + line[++i];
    else word = (word ?? "") + c;
  }
  if (word !== undefined) words.push(word);
  return words;
};

// Words as a Windows program splits its command line (CommandLineToArgvW):
// 2n backslashes before a `"` give n and the quote opens or closes, 2n+1
// give n and a literal `"`; backslashes before anything else stay.
const argvWords = (line: string) => {
  const words: Array<string> = [];
  let word: string | undefined;
  let quoted = false;
  for (let i = 0; i <= line.length; i++) {
    let slashes = 0;
    for (; line[i] === "\\"; i++) slashes++;
    const c = line[i];
    if (c === '"') {
      word = (word ?? "") + "\\".repeat(slashes >> 1) + (slashes % 2 === 1 ? '"' : "");
      if (slashes % 2 === 0) quoted = !quoted;
      continue;
    }
    if (slashes > 0) word = (word ?? "") + "\\".repeat(slashes);
    if (c === undefined || (c === " " && !quoted)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else word = (word ?? "") + c;
  }
  return words;
};

// A printed command's words, as this computer's terminal hands them to the
// program: PowerShell on Windows, which hands on what follows `--%` as
// written but for ending the line at a `|` and expanding `%NAME%` where
// NAME is set (about_Parsing; measured in Windows PowerShell 5.1), and a
// POSIX shell elsewhere.
const shellWords = (line: string) => {
  if (process.platform !== "win32") return quotedWords(line, true);
  const at = line.indexOf(" --% ");
  if (at < 0) return quotedWords(line, false);
  const rest = line
    .slice(at + 5)
    .split("|")[0]!
    .replace(/%([^%\s]+)%/g, (all, name: string) => process.env[name] ?? all);
  return [...quotedWords(line.slice(0, at), false), ...argvWords(rest)];
};

it.each([
  {
    name: "two found tools that differ by tool and path, each picked by its flags",
    // Hand-written, modeled on the queue offering use_found_tool for each
    // tool found on the computer (codes.ts).
    found: [
      { tool: "yt-dlp", path: "/opt/homebrew/bin/yt-dlp", version: "2026.10.20" },
      { tool: "ffmpeg", path: "/usr/local/bin/ffmpeg" },
    ],
    flagLines: 2,
  },
  {
    name: "one whose params another's hold",
    // Hand-written: the same file found twice, once with the version it
    // says it is, so no flag can leave out the one with a version.
    found: [
      { tool: "yt-dlp", path: "/opt/homebrew/bin/yt-dlp" },
      { tool: "yt-dlp", path: "/opt/homebrew/bin/yt-dlp", version: "2026.10.20" },
    ],
    flagLines: 1,
  },
  {
    name: "a path and a version holding what Command Prompt expands",
    // Hand-written: as above, with `%PATH%`, which Command Prompt expands
    // even in quotes, in the path the call line carries and the version
    // `--set` carries.
    found: [
      { tool: "yt-dlp", path: "C:\\Tools\\%PATH%\\yt-dlp.exe" },
      { tool: "yt-dlp", path: "C:\\Tools\\%PATH%\\yt-dlp.exe", version: "%PATH%" },
    ],
    flagLines: 1,
  },
])(
  "each command show prints for several actions with one code, run as is, sends exactly its action: $name",
  async ({ found, flagLines }) => {
    const actions = found.map((params, i) => ({
      code: "use_found_tool",
      message: `Use your ${params.tool} at ${params.path}`,
      params,
      call: {
        _tag: "edit",
        batch: [
          {
            ref: { _tag: "setting", key: `tools.${params.tool}` },
            patch: { value: params.path },
            revision: String(i + 1),
          },
        ],
      },
    }));
    const queue = {
      _tag: "queue",
      ref: { _tag: "queue" },
      message: "Downloading",
      notices: [],
      actions,
      tools: [],
    };
    const shown = await run(["queue", "show"], () => queue);
    const lines = shown.printed
      .split("\n")
      .filter((l) => l.startsWith("  arroxy "))
      .map((l) => l.trim().split("  ")[0]!);
    expect(lines).toHaveLength(actions.length);
    const words = lines.map(shellWords);
    expect(
      words.filter((w) => w.slice(0, 3).join(" ") === "arroxy queue use-found-tool"),
    ).toHaveLength(flagLines);
    for (const [i, line] of words.entries()) {
      const sent = await run(line.slice(1), (m) => (m === "get" ? queue : changed));
      expect(sent.code).toBe(0);
      const { _tag, ...payload } = actions[i]!.call;
      expect(sent.calls.findLast((c) => c.method === _tag)).toEqual({ method: _tag, payload });
    }
  },
);

it("a tool of the person's own is set from a terminal only once they have read what it costs and said yes, and by a script with --yes for the core's offer and with nothing for the setting", async () => {
  // Hand-written, modeled on settings.ts, `useFoundToolAction` and `ownToolNotice`.
  const file = "/opt/homebrew/bin/yt-dlp";
  const ref = { _tag: "setting", key: "tools.yt-dlp" };
  const batch = [{ ref, patch: { value: file } }];
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Downloading",
    notices: [],
    actions: [
      {
        code: "use_found_tool",
        message: `Use your yt-dlp at ${file}`,
        params: { tool: "yt-dlp", path: file },
        call: { _tag: "edit", batch },
        confirm: true,
      },
    ],
    tools: [],
  };
  const setting = { _tag: "setting", ref, message: "m", notices: [], actions: [] };
  const cost = "won't update or test your own yt-dlp";
  const sent = async (args: ReadonlyArray<string>, typed?: string) => {
    const r = await run(
      args,
      (m, p) =>
        m === "get"
          ? (p["ref"] as Obj)["_tag"] === "queue"
            ? queue
            : setting
          : {
              dryRun: p["dryRun"] === true,
              notices: [],
              results: [
                refReport(ref, "changed", {
                  notices: [
                    {
                      id: "own_tool:yt-dlp",
                      code: "own_tool",
                      params: { tool: "yt-dlp", path: file },
                      message: "m",
                      cause: "tool",
                      at: "2026-12-26T00:00:00Z",
                      actions: [],
                    },
                  ],
                }),
              ],
            },
      [],
      typed === undefined ? undefined : [[`Use your yt-dlp at ${file}`, typed]],
    );
    return {
      ...r,
      writes: r.calls.filter((c) => c.method === "edit" && c.payload["dryRun"] !== true).length,
    };
  };
  const offer = ["queue", "use-found-tool"];
  const set = ["setting", "set", "tools.yt-dlp", file];
  const unasked = await sent(offer);
  expect([unasked.code, unasked.writes]).toEqual([2, 0]);
  expect(unasked.printed).toContain(cost);
  expect(unasked.printed).toContain("--yes");
  expect((await sent([...offer, "--yes"])).writes).toBe(1);
  const scripted = await sent(set);
  expect([scripted.code, scripted.writes]).toEqual([0, 1]);
  expect(scripted.printed).toContain(cost);
  // A terminal stays one until the test ends, so the scripts come first.
  for (const args of [offer, set]) {
    const no = await sent(args, "n");
    expect(no.writes).toBe(0);
    expect(no.printed).toContain(cost);
    expect(no.printed.indexOf(cost)).toBeLessThan(no.printed.indexOf("[y/N]"));
    expect((await sent(args, "y")).writes).toBe(1);
  }
});

it("looks for an action only where --from says it sits", async () => {
  // Hand-written: task7 with a notice whose fix has the code of its own action (records.ts).
  const fix = {
    _tag: "edit",
    batch: [{ ref: task7.ref, patch: { polish: "again" }, revision: "3" }],
  };
  const record = {
    ...task7,
    notices: [
      {
        id: "n1",
        code: "not_honored",
        message: "Not polished",
        actions: [{ code: "polish", message: "Polish it", call: fix }],
      },
    ],
  };
  const answer = (m: string) => (m === "get" ? record : changed);
  const fromNotice = await run(["task", "polish", "7", "--from", "notice:n1"], answer);
  expect(fromNotice.calls[1]).toEqual({ method: "edit", payload: { batch: fix.batch } });
  const fromHold = await run(["task", "polish", "7", "--from", "hold"], answer);
  expect(fromHold.code).toBe(1);
  expect(fromHold.calls.map((c) => c.method)).toEqual(["get"]);
  // It says where the verb sits, rather than that it doesn't apply or
  // that the task offers nothing.
  expect(fromHold.printed).toContain("polish isn't offered at --from hold");
  expect(fromHold.printed).toContain("arroxy task polish 7 --from notice:n1");
  expect(fromHold.printed).not.toContain("offers no actions");
  // A verb the record offers nowhere still gets the whole record's offer,
  // each action with its place, in the text and in --json.
  const nowhere = await run(["task", "retry", "7", "--from", "hold"], answer);
  expect(nowhere.code).toBe(1);
  expect(nowhere.printed).toContain("retry doesn't apply");
  expect(nowhere.printed).toContain("arroxy task polish 7 --from notice:n1");
  expect(nowhere.printed).not.toContain("offers no actions");
  const asJson = await run(["task", "polish", "7", "--from", "hold", "--json"], answer);
  expect(JSON.parse(asJson.printed).value.offered).toEqual(
    expect.arrayContaining([expect.objectContaining({ code: "polish", from: "notice:n1" })]),
  );
  const ownFix = {
    ...record,
    notices: [],
    actions: [{ code: "polish", message: "Polish it", call: fix }],
  };
  const ownFromHold = await run(["task", "polish", "7", "--from", "hold"], (m) =>
    m === "get" ? ownFix : changed,
  );
  expect(ownFromHold.code).toBe(1);
  expect(ownFromHold.calls.map((c) => c.method)).toEqual(["get"]);
  expect(ownFromHold.printed).toContain("arroxy task polish 7");
  expect(ownFromHold.printed).not.toContain("--from hold  ");
  expect(ownFromHold.printed).not.toContain("offers no actions");
  // Hand-written, modeled on a task's open question carrying its Accept
  // (questions.ts).
  const accept = {
    _tag: "edit",
    batch: [{ ref: task7.ref, patch: { choices: { kind: "accepted" } }, revision: "3" }],
  };
  const asked = asks(record, {
    prompts: [],
    actions: [{ code: "accept", message: "Accept", call: accept }],
  });
  const fromQuestion = await run(["task", "accept", "7", "--from", "question"], (m) =>
    m === "get" ? asked : changed,
  );
  expect(fromQuestion.calls[1]).toEqual({ method: "edit", payload: { batch: accept.batch } });
});

it("tells which --from each of several same-code actions sits on, when none can be picked by params", async () => {
  // Hand-written: task7 carrying `polish` itself and a different one on a
  // notice (records.ts); the same action in both places would be one.
  const polish = {
    code: "polish",
    message: "Polish it",
    call: { _tag: "edit", batch: [{ ref: task7.ref, patch: { polish: "again" }, revision: "3" }] },
  };
  const noticePolish = {
    ...polish,
    call: { _tag: "edit", batch: [{ ref: task7.ref, patch: { polish: "fully" }, revision: "3" }] },
  };
  const record = {
    ...task7,
    actions: [polish],
    notices: [{ id: "n1", code: "not_honored", message: "Not polished", actions: [noticePolish] }],
  };
  const r = await run(["task", "polish", "7"], () => record);
  expect(r.code).toBe(2);
  expect(r.printed).toContain("  arroxy task polish 7 --from notice:n1  Polish it");
  expect(r.printed).toContain("  arroxy task polish 7 --from own  Polish it");
  const own = await run(["task", "polish", "7", "--from", "own"], (m) =>
    m === "get" ? record : changed,
  );
  expect(own.code).toBe(0);
});

it("plans an add without adding it, printing each output's name, what it needs, its notices and why each format, and as one plan line under --json", async () => {
  // Hand-written, modeled on PlanAnswer (plan.ts): one output named in
  // full, one waiting on a field the offer doesn't give yet.
  const answer = {
    planned: [
      {
        offer: "none",
        profile: null,
        pin: 4,
        choices: {},
        names: [
          { output: "media", segments: [{ text: "/out/one.mp4" }], path: "/out/one.mp4" },
          {
            output: "thumbnail",
            segments: [
              { text: "/out/" },
              { text: "", field: "title", state: "unknown" },
              { text: "-" },
              { text: "", field: "artist", state: "missing" },
            ],
          },
          {
            output: "description",
            segments: [{ text: "/out/" }, { text: "", field: "title", state: "unknown" }],
          },
        ],
        needs: [{ code: "probe", message: "Look the link up" }],
        // A newer core's field, which --json passes on as the core sent it.
        future: { kept: true },
        notices: [
          {
            id: "n1",
            code: "not_honored",
            params: { choice: "quality.height" },
            message: "No 4K here",
            cause: "choice",
            at: "2026-11-09T07:00:00Z",
            actions: [],
          },
        ],
        picks: [
          {
            part: "v",
            kind: "picture",
            format: "299",
            by: "ranked",
            reasons: [
              {
                code: "height_cap",
                message: "Under the cap",
                choice: "quality.height",
                verdict: "met",
                decided: true,
              },
              {
                code: "frame_rate",
                message: "The highest frame rate",
                choice: "quality.frameRate",
                verdict: "outranked",
                by: "height_cap",
              },
              {
                code: "codec",
                message: "The preferred codec",
                choice: "quality.codec",
                verdict: "not_offered",
              },
              {
                code: "sdr",
                message: "SDR before HDR at the same height",
                choice: "quality.hdr",
                verdict: "unknown",
              },
            ],
          },
          {
            part: "a",
            kind: "sound",
            format: "251",
            by: "ranked",
            reasons: [
              {
                code: "sound_track",
                message: "A sound track the sound tracks choice asks for",
                choice: "soundTracks",
                verdict: "not_offered",
                decided: true,
              },
              {
                code: "fewer_parts",
                message: "Carries nothing it isn't for",
                verdict: "met",
                decided: true,
              },
            ],
          },
          { part: "s", kind: "subtitle", format: "en.srt", by: "id", reasons: [] },
          { part: "s2", kind: "subtitle", format: "de.srt", by: "seen", reasons: [] },
        ],
        actions: [],
      },
    ],
  };
  const r = await run(
    ["plan", "https://x.test/a", "--profile", "music", "--kind", "audio"],
    () => answer,
  );
  expect(r.code).toBe(0);
  expect(r.calls).toEqual([
    {
      method: "plan",
      payload: {
        of: {
          _tag: "add",
          inputs: [{ _tag: "link", url: "https://x.test/a" }],
          profile: "music",
          choices: { kind: "audio" },
        },
      },
    },
  ]);
  expect(r.printed).toContain("download: /out/one.mp4");
  // A field not read yet shows as a value to come, said once what it is.
  expect(r.printed).toContain("thumbnail: /out/<title>-<artist>");
  expect(r.printed.split("<title>: known once Arroxy looks the link up")).toHaveLength(2);
  expect(r.printed).toContain("<artist>: the site doesn't give it");
  expect(r.printed).toContain("needs: A look-up of the link");
  expect(r.printed).toContain("notice: No downloader honors “Highest quality” for this item");
  // Why the format: each reason with the flag of its choice, judged, the
  // deciding one marked.
  expect(r.printed).toContain("format 299");
  expect(r.printed).toContain("* At or under the height limit (--quality.height): met");
  expect(r.printed).toContain(
    'The highest frame rate, or the closest to the limit (--quality.frame-rate): lost to "At or under the height limit"',
  );
  expect(r.printed).toContain("The preferred codec (--quality.codec): no format offers it");
  expect(r.printed).toContain(
    "SDR before HDR at the same height (--quality.hdr): the format doesn't say",
  );
  expect(r.printed).toContain("sound a: format 251, picked by, in order:");
  expect(r.printed).toContain(
    "* A sound track the sound tracks choice asks for (--sound-tracks): no format offers it",
  );
  expect(r.printed).toContain("* Carries nothing it isn't for: met");
  expect(r.printed).toContain("subtitle s: format en.srt, the format you picked");
  expect(r.printed).toContain(
    "subtitle s2: format de.srt, matched to the format you picked by what you were shown",
  );
  expect(r.printed).toContain("* decided the pick");
  // Before Arroxy looks the link up: the order alone, no format.
  const sampled = await run(["plan", "https://x.test/a"], () => ({
    ...answer,
    planned: [
      {
        ...answer.planned[0],
        // A sample's part is named by its kind, as a dev core's plan of a
        // fixture link printed it.
        picks: [
          {
            part: "picture",
            kind: "picture",
            by: "ranked",
            reasons: [
              {
                code: "height_cap",
                message: "At or under the height limit",
                choice: "quality.height",
              },
            ],
          },
        ],
      },
    ],
  }));
  expect(sampled.printed).toContain(
    "\n  picture: picked by, in order:\n      At or under the height limit (--quality.height)\n",
  );
  expect(sampled.printed).not.toContain("decided the pick");
  const json = await run(["plan", "https://x.test/a", "--json"], () => answer);
  expect(JSON.parse(json.printed)).toEqual({ type: "plan", value: answer });
});

it("plan of an input the core leaves out, or takes as an earlier one's repeat, says why in place of a plan, and plans the others", async () => {
  // Hand-written, modeled on PlanAnswer (plan.ts): `input.ignored` for what the core leaves out.
  const planned = (url: string, extra: object) => ({
    offer: "none",
    profile: null,
    pin: 0,
    choices: {},
    names: [{ output: "media", segments: [{ text: "/out/one.mp4" }], path: "/out/one.mp4" }],
    needs: [],
    notices: [],
    actions: [],
    input: { input: { _tag: "link", url }, taken: true, actions: [], ...extra },
  });
  const r = await run(
    ["plan", "ftp://x.test/a", "https://x.test/a", "https://x.test/a#again"],
    () => ({
      planned: [
        planned("ftp://x.test/a", {
          taken: false,
          ignored: {
            code: "unsupported_scheme",
            message: "Arroxy doesn't open ftp links",
            params: { scheme: "ftp" },
          },
        }),
        planned("https://x.test/a", {}),
        planned("https://x.test/a#again", { repeatOf: 1 }),
      ],
    }),
  );
  expect(r.code).toBe(0);
  expect(r.printed).toBe(
    "ftp://x.test/a\n  skipped: Arroxy doesn't open ftp links\ndownload: /out/one.mp4\nhttps://x.test/a#again\n  skipped: The same download as an earlier link\n",
  );
});

it("plan of a link you have, or one already in Downloads, says so above its plan, the former with its title, the latter with the command that shows that copy", async () => {
  // Hand-written, modeled on PlanAnswer (plan.ts): `input.verdict`.
  const planned = (url: string, verdict: object) => ({
    offer: "none",
    profile: null,
    pin: 0,
    choices: {},
    names: [{ output: "media", segments: [{ text: "/out/one.mp4" }], path: "/out/one.mp4" }],
    needs: [],
    notices: [],
    actions: [],
    input: { input: { _tag: "link", url }, taken: true, actions: [], verdict },
  });
  const r = await run(["plan", "https://x.test/a", "https://x.test/b"], () => ({
    planned: [
      planned("https://x.test/a", { _tag: "had", result: "r_a", title: "One" }),
      planned("https://x.test/b", { _tag: "in_downloads", task: "t_b" }),
    ],
  }));
  expect(r.code).toBe(0);
  expect(r.printed).toBe(
    "you have it already\n  One\ndownload: /out/one.mp4\nalready in Downloads, see arroxy task show t_b\ndownload: /out/one.mp4\n",
  );
});

it("plan of a link you have, where the plan offers Download again, gives the command that downloads it again, with that add's choices", async () => {
  // Hand-written, modeled on PlanAnswer (plan.ts): `input.actions`' Download again, of a link
  // naming a video and its list, which takes the video.
  const url = "https://x.test/v?list=L";
  const again = (code: string) => ({
    code,
    message: "Download again",
    call: {
      _tag: "add",
      inputs: [{ _tag: "link", url }],
      choices: { itemOrList: "item" },
      again: true,
    },
  });
  const r = await run(["plan", url], () => ({
    planned: [
      {
        offer: "none",
        profile: null,
        pin: 0,
        choices: {},
        names: [{ output: "media", segments: [{ text: "/out/one.mp4" }], path: "/out/one.mp4" }],
        needs: [],
        notices: [],
        actions: [],
        input: {
          input: { _tag: "link", url },
          taken: true,
          names: "both",
          actions: [again("download_again"), again("download_again_paused")],
          verdict: { _tag: "had" },
        },
      },
    ],
  }));
  expect(r.code).toBe(0);
  expect(r.printed).toBe(
    `you have it already\n  download it again: arroxy add --item-or-list item --again ${shellWord("https://x.test/v?list=L")}\ndownload: /out/one.mp4\n`,
  );
});

it("task limit-speed sends --speed-limit at its slot, 2M as bytes per second and none as no limit, saying whose limit then holds and how to take it off, and names the flag when it is missing or not a speed", async () => {
  // Hand-written, modeled on the core's Limit speed… action on one task.
  const limit = {
    code: "limit_speed",
    message: "Limit speed…",
    call: {
      _tag: "edit",
      batch: [{ ref: { _tag: "task", id: "7" }, patch: {}, revision: "3" }],
    },
    slots: [{ at: ["batch", 0, "patch", "speedLimit"], need: "byteRate" }],
  };
  const answer = (m: string) => (m === "get" ? { ...task7, actions: [limit] } : changed);
  const patchOf = (r: Awaited<ReturnType<typeof run>>) =>
    (r.calls[1]!.payload["batch"] as Array<{ patch: Obj }>)[0]!.patch;
  const limited = await run(["task", "limit-speed", "7", "--speed-limit", "2M"], answer);
  expect(patchOf(limited)).toEqual({ speedLimit: 2_000_000 });
  const cleared = await run(["task", "limit-speed", "7", "--speed-limit", "none"], answer);
  expect(patchOf(cleared)).toEqual({ speedLimit: null });
  // One that then goes at the limit of what it was added with says so, and how to take that off.
  const follows = { add: "k", followsSpeedLimit: { limit: 400_000, from: "add" } };
  const still = await run(["task", "limit-speed", "7", "--speed-limit", "none"], (m) =>
    m === "get"
      ? { ...task7, ...follows, actions: [limit] }
      : { ...changed, results: [{ ...changed.results[0], outcome: "unchanged", changed: [] }] },
  );
  expect(still.printed).toContain(
    "speed limit: 0.4 MB/s (400000), set for everything added with it",
  );
  const lift = /take it off for all of them: arroxy (.+)/.exec(still.printed)![1]!.split(" ");
  const lifted = await run(lift, () => changed);
  expect(lifted.calls.find((c) => c.method === "edit")?.payload).toMatchObject({
    batch: [{ ref: { _tag: "add", key: "k" }, patch: { speedLimit: null } }],
  });
  const missing = await run(["task", "limit-speed", "7"], answer);
  expect([missing.code, missing.calls.length]).toEqual([2, 1]);
  expect(missing.printed).toContain("needs --speed-limit");
  const errors: Array<string> = [];
  vi.spyOn(console, "error").mockImplementation((e) => void errors.push(String(e)));
  const typo = await run(["task", "limit-speed", "7", "--speed-limit", "fast"], answer);
  expect([typo.code, typo.calls.length]).toEqual([2, 0]);
  expect(errors.join("\n")).toContain(
    'Invalid value for flag --speed-limit: "fast". Expected: a speed above 0, such as 5M or 500K, or none for no limit',
  );
});

// Hand-written, modeled on PlanAnswer (plan.ts) with its Look up, and on a
// look-up's task (records.ts) waiting on its list question.
it("plan --look-up sends the plan's Look up, waits for it, and prints what each link holds: its title, and a list's kind, tab and size, its plan saying nothing is known only once looked up, and for a link to a file no plan but where the file goes; with nothing to look up it says so and fails; the help's example of seeing what a link holds looks it up", async () => {
  const url = "https://x.test/@channel/shorts";
  const lookUpCall = { _tag: "add", inputs: [{ _tag: "link", url }], facts: { lookUp: true } };
  const plan = (actions: ReadonlyArray<object>) => ({
    planned: [
      {
        offer: "none",
        profile: null,
        pin: 0,
        choices: {},
        names: [
          {
            output: "media",
            segments: [{ field: "title", state: "unknown", text: "" }],
          },
        ],
        needs: [],
        notices: [],
        actions: [],
        input: { input: { _tag: "link", url }, taken: true, actions: [], names: "unsaid" },
      },
    ],
    actions,
  });
  const looked = {
    ...asks(
      { ...task7, message: "Blender Studio - Shorts" },
      {
        prompts: [
          {
            _tag: "entries",
            message: "Which entries",
            list: {
              item: { site: "x.test", id: "S" },
              kind: "tab",
              tab: "shorts",
              entryWord: "videos",
            },
            total: 61,
            listed: { count: 20, of: { _tag: "listed", where: { walk: { task: "7", epoch: 1 } } } },
            looked: 0,
            howMany: false,
          },
        ],
      },
    ),
  };
  const added = {
    outcome: "created",
    add: { _tag: "add", key: "k" },
    tasks: [{ ref: task7.ref, input: 0, state: { _tag: "queued" } }],
    skipped: [],
    notices: [],
  };
  const waited = {
    settled: true,
    groups: [],
    onPerson: { count: 1, of: { _tag: "task", where: {} }, tasks: [] },
  };
  const r = await run(["plan", "--look-up", url], (m) =>
    m === "plan"
      ? plan([{ code: "look_up", message: "Look up", call: lookUpCall }])
      : m === "add"
        ? added
        : m === "wait"
          ? waited
          : looked,
  );
  expect(r.code).toBe(0);
  expect(r.calls.map((c) => c.method)).toEqual(["plan", "add", "wait", "get"]);
  expect(r.calls[1]!.payload).toEqual({ inputs: lookUpCall.inputs, facts: lookUpCall.facts });
  expect(r.calls[2]!.payload).toEqual({ ref: { _tag: "add", key: "k" } });
  const text = r.printed;
  expect(
    text.endsWith(
      "Blender Studio - Shorts\n  Channel\n    (over the channel's Shorts tab)\n    (61 videos)\n",
    ),
  ).toBe(true);
  // The look-up below says what the plan couldn't know; the adds of one or of all stay.
  expect(text).not.toContain("known once");
  expect(text).toContain(
    `the whole list, if it is one: arroxy add --how-many all ${shellWord(url)}`,
  );

  // The plan of a link to a file, made before the look-up, would name a video's.
  const zip = "https://x.test/setup-9.zip";
  const plannedOf = (input: object, path?: string) => ({
    ...plan([]).planned[0],
    ...(path === undefined ? {} : { names: [{ output: "media", segments: [], path }] }),
    input: { input, taken: true, actions: [] },
  });
  const filed = (m: string) =>
    m === "plan"
      ? {
          planned: [plannedOf({ _tag: "link", url: zip })],
          actions: [{ code: "look_up", message: "Look up", call: lookUpCall }],
        }
      : m === "add"
        ? added
        : m === "wait"
          ? waited
          : {
              ...asks(
                { ...task7, name: "setup-9.zip", message: "setup-9.zip: Looked up" },
                {
                  prompts: [],
                  plan: {
                    planned: [plannedOf({ _tag: "link", url: zip }, "/d/setup-9.zip")],
                    actions: [],
                  },
                },
              ),
              summary: { title: "setup-9.zip", sort: "archive", size: 3_100_000 },
            };
  const file = await run(["plan", "--look-up", zip], filed);
  expect(file.printed).not.toContain("<title>");
  expect(file.printed).toMatch(/^setup-9\.zip[^]*download: \/d\/setup-9\.zip\n$/);
  // A look-up that fails still leaves the plan.
  const cut = await run(["plan", "--look-up", zip], (m) =>
    m === "add" ? new ConnectError({ code: "none_running", message: "none running" }) : filed(m),
  );
  expect(cut.code).not.toBe(0);
  expect(cut.printed).toContain("<title>");

  const none = await run(["plan", "--look-up", url], () => plan([]));
  expect(none.code).toBe(1);
  expect(none.printed).toContain("can't look up any of these links");
  expect(none.calls.map((c) => c.method)).toEqual(["plan"]);

  const help = (await helpOf(["--help"], viewOnce())).printed.split("\n");
  const said = help.findIndex((l) => l.includes("# See what it holds, without downloading"));
  expect(help[said + 1]?.trim()).toBe("arroxy plan --look-up <link>");
});

// A download of a file whose link stopped working, `task`'s record and its
// wait's answer, after the link `refused` changed nothing.  Hand-written,
// modeled on the core's records of one (tasks.test.ts, a stopped link).
const stoppedFile = (refused: { readonly why: string; readonly size?: number }) => {
  const ref = { _tag: "task", id: "t_1" };
  const edit = (patch: object) => ({ _tag: "edit", batch: [{ ref, patch, revision: "1" }] });
  const startOver = {
    code: "start_over",
    message: "Start over",
    deletes: true,
    call: edit({ startOver: true }),
  };
  const state = {
    _tag: "active",
    wait: {
      _tag: "held",
      message: "This link stopped working",
      step: "t_1.1.probe",
      output: "main",
      hold: {
        code: "link_stopped",
        params: { site: "x.test", kept: 4_000_000, size: 10_000_000, refused },
        message: "This link stopped working",
        cause: "site",
        movedBy: "person",
        since: "2026-12-26T00:00:00.000Z",
        passes: { startNow: false, tryNow: true },
        actions: refused.why === "cannot_continue" ? [startOver] : [],
      },
    },
  };
  const of = { _tag: "task", where: { ids: ["t_1"] } };
  return {
    record: {
      _tag: "task",
      ref,
      revision: "1",
      message: "os.iso: This link stopped working",
      name: "os.iso",
      steps: [
        {
          id: "t_1.1.probe",
          kind: "probe",
          state: "waiting",
          outputs: [],
          resource: "probe",
          hold: state.wait.hold,
        },
      ],
      notices: [],
      actions: [],
      state,
      summary: { sort: "disk_image", title: "os.iso", size: 10_000_000 },
    },
    wait: {
      settled: true,
      groups: [{ key: { state: "active", hold: "link_stopped" }, count: 1, of }],
      onPerson: {
        count: 1,
        of,
        tasks: [{ ref, title: "os.iso", message: "os.iso: This link stopped working", state }],
      },
    },
  };
};

// Bug: an add of a stopped download's own file from another link said only
// that the download goes on, though the link was then refused.
it("a download whose link stopped working says why the link tried last didn't take it on, once an add gave it that link, in task wait and in task show, and names Start over only where the core offers it", async () => {
  const added = async (refused: Parameters<typeof stoppedFile>[0]) => {
    const { record, wait } = stoppedFile(refused);
    const copy = { _tag: "task", id: "t_1" };
    const skipped = [
      {
        code: "in_downloads",
        message: "Already in Downloads",
        count: 1,
        of: copy,
        copy,
        path: ["inputs", 0],
        actions: [],
      },
    ];
    const add = await run(["add", "https://x.test/os.iso?key=2"], (m) =>
      m === "add" ? { outcome: "refused", tasks: [], skipped, notices: [] } : record,
    );
    const waited = await run(["task", "wait", "t_1"], () => wait);
    const shown = await run(["task", "show", "t_1"], () => record);
    return [add.printed, waited.printed, shown.printed];
  };
  for (const printed of await added({ why: "cannot_continue" })) {
    expect(printed).toContain("is from a site that can't continue a download");
    expect(printed).toContain("arroxy task start-over t_1");
  }
  for (const printed of await added({ why: "another_file", size: 12_000_000 })) {
    expect(printed).toContain("leads to another file: it is 12 MB, yours is 10 MB");
    expect(printed).not.toContain("start-over");
  }
  for (const printed of await added({ why: "not_working" })) {
    expect(printed).toContain("The link tried last didn't work");
    expect(printed).not.toContain("start-over");
  }
});

it("task show says under Start over what it deletes, and that it downloads the whole file from the link tried last", async () => {
  const { record } = stoppedFile({ why: "cannot_continue" });
  const shown = await run(["task", "show", "t_1"], () => record);
  expect(shown.printed).toMatch(
    /arroxy task start-over t_1.*\n\s+deletes the 4 MB kept and downloads the whole file from the link tried last\n/,
  );
});

it("plan of a link that doesn't say whether it is one video or a list says so first, with the add that takes just one and the one that takes the whole list, and a gallery's in a gallery's words, each add the plan's own with its profile and choices; a link that says what it is gets no such line", async () => {
  // Hand-written, modeled on PlanAnswer (plan.ts): `input.names`, and its
  // `list` for a link read as a gallery.
  const planned = (url: string, names: string, list?: object) => ({
    offer: "none",
    profile: null,
    pin: 0,
    choices: {},
    names: [{ output: "media", segments: [{ text: "/out/one.mp4" }], path: "/out/one.mp4" }],
    needs: [],
    notices: [],
    actions: [],
    input: {
      input: { _tag: "link", url },
      taken: true,
      actions: [],
      names,
      ...(list === undefined ? {} : { list }),
    },
  });
  const r = await run(
    ["plan", "https://x.test/page/7", "https://x.test/photos/jo", "https://x.test/watch/1"],
    () => ({
      planned: [
        planned("https://x.test/page/7", "unsaid"),
        planned("https://x.test/photos/jo", "unsaid", {
          kind: "gallery",
          entryWord: "items",
        }),
        planned("https://x.test/watch/1", "item"),
      ],
    }),
  );
  expect(r.code).toBe(0);
  expect(r.printed).toBe(
    [
      "link: doesn't say if it is one video or a list, known once Arroxy looks it up",
      "  just one video, the list's first if it is one: arroxy add --how-many 1 https://x.test/page/7",
      "  the whole list, if it is one: arroxy add --how-many all https://x.test/page/7",
      "download: /out/one.mp4",
      "link: doesn't say if it is one item or a gallery, known once Arroxy looks it up",
      "  just one item, the gallery's first: arroxy add --how-many 1 https://x.test/photos/jo",
      "  the whole gallery: arroxy add --how-many all https://x.test/photos/jo",
      "download: /out/one.mp4",
      "download: /out/one.mp4",
      "",
    ].join("\n"),
  );
  // Each add is the plan's own, its profile and choices kept, under its how many.
  const own = await run(
    [
      "plan",
      "https://x.test/page/7",
      "--profile",
      "music",
      "--kind",
      "audio",
      "--how-many",
      "5",
      "--section.range-from",
      "1:30",
      "--section.range-to",
      "2:00.5",
      "--set",
      'names.item="<title>"',
      "--set",
      'names.list={"a":1}',
    ],
    () => ({ planned: [planned("https://x.test/page/7", "unsaid")] }),
  );
  expect(own.printed).toContain(
    `  just one video, the list's first if it is one: ${commandLine(["arroxy", "add", "--profile", "music", "--kind", "audio", "--section.range-from", "1:30", "--section.range-to", "2:00.5", "--names.item", "<title>", "--set", `names.list=${jsonWord({ a: 1 })}`, "--how-many", "1", "https://x.test/page/7"])}\n`,
  );
});

it("add of an input the core leaves out says why, in the reason's words, not the skip's own, and with nothing taken ends with the command that shows add's help", async () => {
  // Hand-written, modeled on AddReport (calls.ts) for a link no downloader takes: the skip
  // carries the core's reason as its `reason` param.
  const r = await run(["add", "ftp://x.test/a"], () => ({
    outcome: "refused",
    tasks: [],
    skipped: [
      {
        path: ["inputs", 0],
        code: "ignored_input",
        message: "Not a link Arroxy downloads",
        count: 1,
        of: { _tag: "task", where: {} },
        params: {
          reason: {
            code: "unsupported_scheme",
            message: "Arroxy doesn't open ftp links",
            params: { scheme: "ftp" },
          },
        },
      },
    ],
    notices: [],
  }));
  expect(r.code).toBe(1);
  expect(r.printed).toContain("skipped: Arroxy doesn't open ftp links");
  expect(r.printed).not.toContain("Not a link Arroxy downloads");
  expect(r.printed.trimEnd().endsWith("Everything it takes: arroxy add --help")).toBe(true);

  // Refused for another reason, as a link already in Downloads, it isn't a mistyped add.
  const had = await run(["add", "https://x.test/v"], () => ({
    outcome: "refused",
    tasks: [],
    skipped: [
      {
        path: ["inputs", 0],
        code: "in_downloads",
        message: "Already in Downloads",
        count: 1,
        of: { _tag: "task", where: {} },
      },
    ],
    notices: [],
  }));
  expect(had.code).toBe(1);
  expect(had.printed).not.toContain("Everything it takes");
});

// Bug: an add naming a profile that doesn't exist printed only "No such
// record", not which profile, nor the ones nearest it.
it("add naming a profile that doesn't exist says which, and the profiles nearest it", async () => {
  // Hand-written, modeled on front.ts's add refused for its profile
  // (`no_profile`), with settings.ts's nearest profiles.
  const r = await run(["add", "https://x.test/v", "--profile", "musik"], () => ({
    outcome: "refused",
    tasks: [],
    skipped: [
      {
        path: ["profile"],
        code: "not_found",
        message: "No such record",
        count: 1,
        of: { _tag: "task", where: { ids: [] } },
        missing: { _tag: "profile", key: "musik" },
        nearest: [{ _tag: "profile", key: "music" }],
      },
    ],
    notices: [],
  }));
  const lines = r.printed.split("\n").map((l) => l.trim());
  expect(lines).toContain("skipped: no profile musik");
  expect(lines).not.toContain("skipped: No such record");
  expect(lines.indexOf("music")).toBeGreaterThan(lines.indexOf("skipped: no profile musik"));
});

it("lists one page from --limit and --after, and prints the next page's token", async () => {
  // Hand-written, modeled on FindPage (calls.ts): a page with more after it.
  const r = await run(
    ["task", "list", "--state", "failed", "--limit", "1", "--after", "t1"],
    () => ({
      _tag: "records",
      records: [task7],
      next: "t2",
    }),
  );
  expect(r.code).toBe(0);
  expect(r.calls).toEqual([
    {
      method: "find",
      payload: {
        of: { _tag: "task", where: { state: ["failed"] } },
        page: { limit: 1, after: "t1" },
      },
    },
  ]);
  expect(r.printed).toMatch(/7.*Downloading/);
  expect(r.printed).toMatch(/\bt2\b/);
});

// The CLI reaches a set's counts as the window's History does.
it("task list --count-by sends the set's counts query, prints each count with its values by their flags and the command that lists them, and a key the core refuses is named by its --count-by flag, which no other command renames", async () => {
  // Hand-written, modeled on FindPage's groups (calls.ts).
  const r = await run(
    ["task", "list", "--state", "done", "--state", "failed", "--count-by", "state"],
    () => ({
      _tag: "groups",
      groups: [
        { key: { state: "done" }, count: 4, of: { _tag: "task", where: { state: ["done"] } } },
        { key: { state: "failed" }, count: 1, of: { _tag: "task", where: { state: ["failed"] } } },
      ],
    }),
  );
  expect(r.code).toBe(0);
  expect(r.calls[0]!.payload).toEqual({
    of: { _tag: "task", where: { state: ["done", "failed"] } },
    groupBy: ["state"],
  });
  expect(r.printed).toContain(
    "state done: 4  (arroxy task list --state done)\nstate failed: 1  (arroxy task list --state failed)",
  );
  const two = await run(["task", "list", "--count-by", "state", "--count-by", "want"], () => ({
    _tag: "groups",
    groups: [
      {
        key: { state: "done", want: "go" },
        count: 4,
        of: { _tag: "task", where: { state: ["done"], want: ["go"] } },
      },
    ],
  }));
  expect(two.calls[0]!.payload).toMatchObject({ groupBy: ["state", "want"] });
  expect(two.printed).toContain(
    "state done, want go: 4  (arroxy task list --state done --want go)",
  );
  // No task to count says so, as a plain list does.
  const empty = await run(["task", "list", "--count-by", "state"], () => ({
    _tag: "groups",
    groups: [],
  }));
  expect(empty.code).toBe(0);
  expect(empty.printed).toContain("No task matches");
  // A key the core can't count by yet is refused by the flag it came in.
  const refused = await run(
    ["task", "list", "--count-by", "hold"],
    () =>
      new Refused({
        refusal: {
          _tag: "not_built",
          message: "This core doesn't serve this yet",
          problems: [{ path: ["groupBy", 0], code: "not_built", message: "counts by hold" }],
        },
      }),
  );
  expect(refused.printed).toMatch(/count-by/);
  expect(refused.printed).not.toMatch(/group-by/);
  // The same key sent by a raw call keeps its own name.
  const raw = await run(
    ["call", "find", JSON.stringify({ of: { _tag: "task" }, groupBy: ["hold"] })],
    () =>
      new Refused({
        refusal: {
          _tag: "not_built",
          message: "This core doesn't serve this yet",
          problems: [{ path: ["groupBy", 0], code: "not_built", message: "counts by hold" }],
        },
      }),
  );
  expect(raw.printed).toMatch(/group-by/);
  expect(raw.printed).not.toMatch(/count-by/);
});

// Bug: every list offered --sort and --count-by, which a site page's rows
// and a video's comments refuse, since the site pages them by its token
// alone (calls.ts, `rowsFind`: no fields, groups, sort, export or watch).
it("a list offers --sort and --count-by only where its find takes them: a site page's rows and a video's comments neither, a question's listed entries a sort, the downloads both, with the keys they count by", async () => {
  const flags = async (noun: string) => {
    const help = await helpOf([noun, "list", "--help"], newerOnce());
    expect(help.code).toBe(0);
    return help.printed;
  };
  for (const noun of ["site-page-row", "site-comment"]) {
    const help = await flags(noun);
    expect(help).toMatch(/--page\b/);
    expect(help).not.toMatch(/--sort\b/);
    expect(help).not.toMatch(/--count-by\b/);
  }
  const listed = await flags("listed");
  expect(listed).toMatch(/--sort\b/);
  expect(listed).not.toMatch(/--count-by\b/);
  const tasks = await flags("task");
  expect(tasks).toMatch(/--sort\b/);
  expect(tasks).toMatch(/--count-by\b.*\bstate\b.*\btrouble\b/);
  const page = { _tag: "site_page_row", where: { page: "https://www.youtube.com/@v" } };
  const read = await run(["site-page-row", "list", "--page", "https://www.youtube.com/@v"], () => ({
    _tag: "records",
    records: [],
  }));
  expect(read.code).toBe(0);
  expect(read.calls).toEqual([{ method: "find", payload: { of: page } }]);
});

// Bug: every type got `show`, and every type with a find got `watch`, which
// the core refuses for a site page's rows and a video's comments (refs.ts,
// OneRef; calls.ts, WatchPayload).
it("a noun has show only where the core gets its records by ref and watch only where it watches them: a site page's rows and a video's comments are listed alone, search suggestions shown alone", async () => {
  const verbs = async (noun: string, view = newerOnce()) => {
    const help = await helpOf([noun, "--help"], view);
    expect(help.code).toBe(0);
    return (help.printed.split("SUBCOMMANDS")[1] ?? "")
      .split("\n")
      .map((l) => l.trim().split(" ")[0])
      .filter((v) => v !== "");
  };
  expect(await verbs("site-page-row")).toEqual(["list"]);
  expect(await verbs("site-comment")).toEqual(["list"]);
  expect(await verbs("search-suggestions")).toEqual(["show"]);
  expect(await verbs("task")).toEqual(expect.arrayContaining(["show", "list", "watch"]));
  // A get or watch in a shape this CLI can't read drops no type's show or watch.
  const odd = served() as unknown as { jsonSchema: { $defs: Record<string, unknown> } };
  odd.jsonSchema.$defs["GetPayload"] = { anyOf: [{ type: "object" }] };
  odd.jsonSchema.$defs["WatchPayload"] = { anyOf: [{ type: "object" }] };
  const unread = readSchema(odd as never);
  expect(await verbs("task", unread)).toEqual(expect.arrayContaining(["show", "list", "watch"]));
  expect(await verbs("site-comment", unread)).toEqual(
    expect.arrayContaining(["show", "list", "watch"]),
  );
});

// Bug: a site read the site held, or that found the page gone or the
// comments off, printed "No … matches", as if the site had nothing.
it("a site page's rows or a video's comments the site gave none of say why, as the window does, never that none matches; rows whose next page the site held end with why", async () => {
  // Hand-written, modeled on FindPage's `problem` (calls.ts; records.ts, SitePageProblem).
  const hold = {
    code: "cooldown",
    message: "cooldown",
    params: { site: "youtube" },
    cause: "site",
    movedBy: "arroxy",
    since: "2026-12-08T10:00:00Z",
    passes: { startNow: false, tryNow: true },
    actions: [],
  };
  const said = async (
    args: ReadonlyArray<string>,
    problem: Obj,
    records: ReadonlyArray<Obj> = [],
  ) => {
    const r = await run(args, () => ({ _tag: "records", records, problem }));
    expect(r.code).toBe(0);
    expect(r.printed).not.toMatch(/matches/);
    return r.printed;
  };
  const rows = ["site-page-row", "list", "--page", "https://www.youtube.com/@gone"];
  const comments = ["site-comment", "list", "--page", "https://www.youtube.com/watch?v=abc"];
  expect(
    await said(rows, { _tag: "gone", text: "This channel does not exist.", private: false }),
  ).toContain("This channel does not exist.");
  expect(await said(rows, { _tag: "gone", text: "", private: true })).toMatch(
    /private or doesn't exist/,
  );
  expect(await said(rows, { _tag: "route" })).toMatch(/couldn't reach the site/);
  expect(await said(comments, { _tag: "comments_off" })).toMatch(/Comments are turned off/);
  expect(await said(comments, { _tag: "held", hold })).toMatch(/asked Arroxy to slow down/);
  const row = {
    _tag: "site_page_row",
    ref: {
      _tag: "site_page_row",
      page: "https://www.youtube.com/@v",
      link: "https://www.youtube.com/watch?v=abc",
    },
    revision: "1",
    message: "A row of a site page",
    notices: [],
    actions: [],
    kind: "video",
    link: "https://www.youtube.com/watch?v=abc",
    title: "Why the sky is blue",
  };
  const more = (await said(rows, { _tag: "held", hold }, [row])).split("\n");
  const shown = more.findIndex((l) => l.includes("watch?v=abc"));
  expect(shown).toBeGreaterThanOrEqual(0);
  expect(more.findIndex((l) => l.includes("asked Arroxy to slow down"))).toBeGreaterThan(shown);
});

// Bug: a site page's rows and a video's comments printed each record's ref
// and the core's own words for its kind ("A row of a site page"), with
// nothing the site shows.
it("a site page's rows list each by its link, its title and the channel, length and date the site shows, and a video's comments each by its author, date and text, the text alone where the site names neither, never the core's words for the record", async () => {
  // Hand-written, modeled on records.ts, SitePageRowRecord and SiteCommentRecord.
  const page = "https://www.youtube.com/@v/videos";
  const row = {
    _tag: "site_page_row",
    ref: { _tag: "site_page_row", page, link: "https://www.youtube.com/watch?v=abc" },
    revision: "1",
    message: "A row of a site page",
    notices: [],
    actions: [],
    kind: "video",
    link: "https://www.youtube.com/watch?v=abc",
    title: "Why the sky is blue",
    channel: { name: "Veritasium", link: "https://www.youtube.com/@veritasium" },
    length: 754,
    published: "3 weeks ago",
  };
  const rows = await run(["site-page-row", "list", "--page", page], () => ({
    _tag: "records",
    records: [row],
    next: "n1",
  }));
  expect(rows.code).toBe(0);
  const line = rows.printed.split("\n").find((l) => l.includes("Why the sky is blue"));
  expect(line).toContain("https://www.youtube.com/watch?v=abc");
  expect(line).toContain("Veritasium");
  expect(line).toContain("12:34");
  expect(line).toContain("3 weeks ago");
  expect(rows.printed).toContain("--after n1");
  expect(rows.printed).not.toContain("A row of a site page");
  const comment = {
    _tag: "site_comment",
    ref: { _tag: "site_comment", page: "https://www.youtube.com/watch?v=abc", id: "c1" },
    revision: "1",
    message: "A comment on a video's page",
    notices: [],
    actions: [],
    link: "https://www.youtube.com/watch?v=abc&lc=c1",
    author: { name: "@someone" },
    text: "Rayleigh scattering, finally explained",
    published: "2 days ago",
  };
  const comments = await run(
    ["site-comment", "list", "--page", "https://www.youtube.com/watch?v=abc"],
    () => ({ _tag: "records", records: [comment] }),
  );
  expect(comments.code).toBe(0);
  const said = comments.printed.split("\n").find((l) => l.includes("@someone"));
  expect(said).toContain("2 days ago");
  expect(said).toContain("Rayleigh scattering, finally explained");
  expect(comments.printed).not.toContain("A comment on a video's page");
  // One the site names no author or date for is its text alone.
  const bare = await run(
    ["site-comment", "list", "--page", "https://www.youtube.com/watch?v=abc"],
    () => ({
      _tag: "records",
      records: [
        {
          _tag: "site_comment",
          ref: comment.ref,
          revision: "1",
          message: comment.message,
          notices: [],
          actions: [],
          link: comment.link,
          author: { name: "" },
          text: "Just text",
        },
      ],
    }),
  );
  expect(bare.printed.split("\n")[0]).toBe("Just text");
});

// Bug: a passage's ref printed as `r1/5000`, its start in milliseconds,
// read back as the passage at 5000 seconds.
it("a passage's ref as passage show prints it reads back to the same passage, while --at or a word beside --result takes a time as a person types it", async () => {
  // Hand-written, modeled on records.ts, PassageRecord.
  const ref = { _tag: "passage", result: "r1", at: 5000 };
  const passage = {
    _tag: "passage",
    ref,
    revision: "1",
    message: "Hello there",
    notices: [],
    actions: [],
    result: { _tag: "result", id: "r1" },
    at: 5000,
    end: 9000,
    text: "Hello there",
  };
  const first = await run(["passage", "show", "--result", "r1", "--at", "0:05"], () => passage);
  const word = /^passage (\S+):$/m.exec(first.printed)![1]!;
  const shown = await run(["passage", "show", word], () => passage);
  expect(shown.code).toBe(0);
  expect(shown.calls).toEqual([{ method: "get", payload: { ref } }]);
  // A time a person types is a time, by flag or as the word beside one.
  expect(first.calls).toEqual([{ method: "get", payload: { ref } }]);
  for (const args of [
    ["--result", "r1", "--at", "5"],
    ["--result", "r1", "5"],
  ]) {
    const typed = await run(["passage", "show", ...args], () => passage);
    expect(typed.calls).toEqual([{ method: "get", payload: { ref } }]);
  }
});

// Bug: site-page show printed only the core's words for the record ("What
// a site shows at an address"), none of the page.
it("site-page show prints the page as the site shows it: its title and who made it, its first rows as the rows' list says them and the command that lists the rest, or why Arroxy reads no page there, never the record's message", async () => {
  // Hand-written, modeled on records.ts, SitePageRecord.
  const address = "https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA";
  const canonical = "https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA/videos";
  const message = "What a site shows at an address";
  const page = {
    _tag: "site_page",
    ref: { _tag: "site_page", address },
    revision: "1",
    message,
    notices: [],
    actions: [],
    viewable: true,
    kind: "channel",
    canonical,
    header: {
      _tag: "channel",
      title: "Veritasium",
      link: "https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA",
      handle: "@veritasium",
      tab: "videos",
      tabs: ["videos"],
    },
    rows: [
      {
        kind: "video",
        link: "https://www.youtube.com/watch?v=abc",
        title: "Why the sky is blue",
        length: 754,
        published: "3 weeks ago",
      },
    ],
    next: "n1",
    unread: 0,
  };
  const shown = await run(["site-page", "show", address], () => page);
  expect(shown.code).toBe(0);
  const lines = shown.printed.split("\n");
  expect(lines[0]).toContain("Veritasium");
  expect(lines[1]!.trim()).toBe("@veritasium");
  expect(lines.find((l) => l.includes("https://www.youtube.com/watch?v=abc"))).toMatch(
    /Why the sky is blue.*12:34.*3 weeks ago/,
  );
  expect(shown.printed).toContain(
    commandLine(["arroxy", "site-page-row", "list", "--page", canonical, "--after", "n1"]),
  );
  expect(shown.printed).not.toContain(message);
  const none = await run(["site-page", "show", "https://music.youtube.com/"], () => ({
    _tag: "site_page",
    ref: { _tag: "site_page", address: "https://music.youtube.com/" },
    revision: "1",
    message,
    notices: [],
    actions: [],
    viewable: false,
    reason: "music",
    rows: [],
    unread: 0,
  }));
  expect(none.printed).toMatch(/doesn't read YouTube Music pages/);
  expect(none.printed).not.toContain(message);
});

// Bug: search suggestions, named by a site and the words typed, took only
// --ref JSON, and a site page's address was cut at its first slash.
it("a record named by more than one field takes a flag for each beside its word: search suggestions their words and --site, with an example in show's help, and print them or say there are none, and a site page its whole address", async () => {
  // Hand-written, modeled on records.ts, SearchSuggestionsRecord.
  const ref = { _tag: "search_suggestions", site: "youtube", words: "veritasium" };
  const record = {
    _tag: "search_suggestions",
    ref,
    revision: "1",
    message: "What a site's search box suggests",
    notices: [],
    actions: [],
    suggestions: ["veritasium sky", "veritasium tidal"],
  };
  for (const args of [
    ["search-suggestions", "show", "veritasium", "--site", "youtube"],
    ["search-suggestions", "show", "--site", "youtube", "--words", "veritasium"],
  ]) {
    const r = await run(args, () => record);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([{ method: "get", payload: { ref } }]);
    expect(r.printed).toContain("veritasium sky");
    expect(r.printed).toContain("veritasium tidal");
  }
  const none = await run(["search-suggestions", "show", "zzqx", "--site", "youtube"], () => ({
    ...record,
    ref: { ...ref, words: "zzqx" },
    suggestions: [],
  }));
  expect(none.printed).toMatch(/suggests nothing/);
  const bare = await run(["search-suggestions", "show", "veritasium"], () => record);
  expect(bare.code).toBe(2);
  expect(bare.calls).toEqual([]);
  expect(bare.printed).toMatch(/--site/);
  const help = await helpOf(["search-suggestions", "show", "--help"], newerOnce());
  expect(help.printed).toContain("arroxy search-suggestions show blender --site youtube");
  const address = "https://www.youtube.com/@veritasium";
  const page = await run(["site-page", "show", address], () => ({
    _tag: "site_page",
    ref: { _tag: "site_page", address },
    revision: "1",
    message: "A page a site shows",
    notices: [],
    actions: [],
    viewable: true,
    rows: [],
    unread: 0,
  }));
  expect(page.calls).toEqual([{ method: "get", payload: { ref: { _tag: "site_page", address } } }]);
});

// A day on this computer; Kyiv's clocks went back on 2026-10-25, so
// that day starts at +03:00 and the next one at +02:00.
it("a span's end typed as a date is a day on this computer: --ended-after starts at its midnight, --ended-before includes its day", async () => {
  const logged: Array<string> = [];
  vi.spyOn(console, "log").mockImplementation((s) => void logged.push(String(s)));
  expect((await run(["task", "list", "--help"], () => ({}))).code).toBe(0);
  const help = logged.join("\n");
  expect(help).toMatch(/--ended-after\b.*or a date, from the start of that day/);
  expect(help).toMatch(/--ended-before\b.*or a date, through the end of that day/);
  const ended = async (...flags: Array<string>) => {
    const r = await run(["task", "list", ...flags], () => ({
      _tag: "records",
      records: [task7],
    }));
    expect(r.code).toBe(0);
    return (r.calls[0]!.payload["of"] as { where: { ended: unknown } }).where.ended;
  };
  expect(await ended("--ended-after", "2026-10-25")).toEqual({
    after: "2026-10-25T00:00:00+03:00",
  });
  expect(await ended("--ended-before", "2026-10-25")).toEqual({
    before: "2026-10-26T00:00:00+02:00",
  });
  expect(await ended("--ended-after", "2026-11-01", "--ended-before", "2026-11-07")).toEqual({
    after: "2026-11-01T00:00:00+02:00",
    before: "2026-11-08T00:00:00+02:00",
  });
  // A full time goes as typed, and so does what is no date, for the core to judge.
  expect(await ended("--ended-after", "2026-11-01T10:00:00Z")).toEqual({
    after: "2026-11-01T10:00:00Z",
  });
  expect(await ended("--ended-before", "2026-02-30")).toEqual({ before: "2026-02-30" });
});

// A bare boolean flag leaves the next word to the command, so a word
// that is no boolean after one says what the flag takes, not that it is stray.
it("a word after a boolean flag that is no true or false is refused as that flag's value, while false and =false stay its value", async () => {
  const run1 = (...flags: Array<string>) =>
    run(["task", "list", ...flags], () => ({ _tag: "records", records: [task7] }));
  const logged: Array<string> = [];
  vi.spyOn(console, "error").mockImplementation((s) => void logged.push(String(s)));
  const maybe = await run1("--needs-person", "maybe");
  expect(maybe.code).toBe(2);
  expect(logged.join("\n")).toContain(
    'Invalid value for flag --needs-person: "maybe". Expected: true or false',
  );
  expect(logged.join("\n")).not.toContain("Unexpected positional argument");
  // A word no boolean flag precedes is still a stray one.
  logged.length = 0;
  const stray = await run1("--limit", "5", "maybe");
  expect(stray.code).toBe(2);
  expect(logged.join("\n")).toContain('Unexpected positional argument: "maybe"');
  for (const typed of [["--needs-person", "false"], ["--needs-person=false"]]) {
    const r = await run1(...typed);
    expect(r.code).toBe(0);
    expect((r.calls[0]!.payload["of"] as { where: unknown }).where).toEqual({
      needsPerson: false,
    });
  }
});

// A site's text reaches the terminal as text.  The title is hand-
// written: line breaks of six kinds, a colour and a window title (ESC
// sequences, as `printf '\e[31m'` and `'\e]0;…\a'` write them), a lone C1
// byte, a bell, a NUL and a tab.
it("prints a site's text with each line break as one space and no control character, a refusal's and an event's too, while what it sends back, a raw call's answer and --json stay exact", async () => {
  const title =
    "Line one\nLine two\r\n\u001b[31mred\u001b[0m\u001b]0;retitled\u0007\tend\u009b2J\u0007\u0000 next\u0085line\u2028sep\u2029par\rcr";
  const shown = "Line one Line two red\tend2J next line sep par cr";
  // Any control but the tab and the CLI's own line ends, and the separators.
  // oxlint-disable-next-line no-control-regex -- the controls are what it finds
  const control = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
  // A folder the person named holds a line break, and so does a field of
  // a newer core's call, which the core must get back as it sent them,
  // beside the slot the CLI fills.
  const call = {
    ...polishCall,
    note: "from\na newer core",
    batch: [{ ...polishCall.batch[0]!, patch: { folder: "/Users/me/one\ntwo" } }],
  };
  const at = ["batch", 0, "patch", "target"];
  const record = {
    ...task7,
    message: `${title}: Downloading`,
    actions: [{ code: "polish", message: "Polish it", call, slots: [{ at, need: "folder" }] }],
  };
  const records = () => ({ _tag: "records", records: [record] });
  for (const args of [
    ["task", "list"],
    ["task", "list", "--json", "false"],
  ]) {
    const listed = await run(args, records);
    expect(listed.code).toBe(0);
    expect(listed.printed).toContain(`${shown}: Downloading`);
    expect(listed.printed).not.toMatch(control);
    expect(listed.printed).not.toContain("retitled");
  }
  const refusal = await run(["task", "polish", "7", "--folder", "here"], (method) =>
    method === "get"
      ? record
      : new Refused({ refusal: { code: "stale", message: `\u001b[2J${title}` } }),
  );
  expect(refusal.code).toBe(1);
  expect(refusal.calls[1]).toEqual({
    method: "edit",
    payload: {
      note: call.note,
      batch: [
        {
          ...call.batch[0],
          patch: { folder: "/Users/me/one\ntwo", target: path.resolve("here") },
        },
      ],
    },
  });
  expect(refusal.printed).toContain(shown);
  expect(refusal.printed).not.toMatch(control);
  // Hand-written, modeled on WatchEvent (calls.ts).
  const watched = await run(["task", "watch"], () => ({}), [
    { _tag: "record", cursor: "1", view: 1, record },
  ]);
  expect(watched.printed).toContain(shown);
  expect(watched.printed).not.toMatch(control);
  const json = await run(["task", "list", "--json"], records);
  expect(json.printed).not.toMatch(/[\u007f-\u009f\u2028\u2029]/);
  expect(JSON.parse(json.printed).value.records[0]).toEqual(record);
  const raw = await run(["call", "get", '{"ref":{"_tag":"task","id":"7"}}'], () => record);
  expect(raw.printed).not.toMatch(/[\u007f-\u009f\u2028\u2029]/);
  expect(JSON.parse(raw.printed)).toEqual(record);
});

// A choice's flag is kebab-case, like the commands, and the CLI
// maps it to and from the contract's camelCase key: what a user types, by
// flag or under --set, and what a record shows them.
it("names a choice by its kebab-case flag in what it takes and shows, and sends the contract's key", async () => {
  const added = await run(
    [
      "add",
      "https://x.test/a",
      "--library-type",
      "music",
      "--filter.date-after",
      "2026-01-01",
      "--set",
      'item-or-list="item"',
      "--no-wait",
    ],
    () => ({
      outcome: "created",
      add: { _tag: "add", key: "k" },
      tasks: [],
      skipped: [],
      notices: [],
    }),
  );
  expect(added.code).toBe(0);
  // A choice whose value is an object of typeable fields, such as an entry
  // filter's span, takes a flag per field.
  expect(added.calls[0]!.payload["choices"]).toEqual({
    libraryType: "music",
    "filter.date": { after: "2026-01-01" },
    itemOrList: "item",
  });
  // Hand-written, modeled on a task record's spec (records.ts).
  const shown = await run(["task", "show", "7"], () => ({
    ...task7,
    spec: { choices: { libraryType: "music", "quality.height": 720 } },
  }));
  expect(shown.printed).toContain("\n    library-type: music\n");
  expect(shown.printed).not.toContain("libraryType");
  // A question names the flags that answer it, which answer it, and
  // refuses an unasked one by its flag.
  const [kind, entries] = asking.state.question.prompts;
  const askingType = asks(asking, {
    ...asking.state.question,
    prompts: [{ ...kind, choice: "libraryType" }, entries],
  });
  expect((await run(["answer", "7"], () => askingType)).printed).toContain("(--library-type)");
  const askingDate = asks(asking, {
    ...asking.state.question,
    prompts: [{ ...kind, choice: "filter.date" }, entries],
  });
  expect((await run(["answer", "7"], () => askingDate)).printed).toContain(
    "(--filter.date-after, --filter.date-before)",
  );
  const date = await run(["answer", "7", "--filter.date-after", "2026-01-01", "--no-wait"], (m) =>
    m === "get" ? askingDate : changed,
  );
  expect(date.code).toBe(0);
  // The prompt's slot, which the hand-written action puts at `kind`.
  expect(date.calls[1]!.payload).toMatchObject({
    batch: [{ patch: { choices: { kind: { after: "2026-01-01" } } } }],
  });
  const unasked = await run(["answer", "7", "--item-or-list", "item"], () => askingType);
  expect(unasked.code).toBe(2);
  expect(unasked.printed).toContain("doesn't ask --item-or-list");
});

// Hand-written, modeled on a task record's `readsProfile` and `resolved` (records.ts).
it("task show names the profile the task reads by its name and key, and the rows only it sets, not one the task sets itself or handed over, each the download doesn't use saying why", async () => {
  // Hand-written: a profile's record, whose message is its name (`profile show`).
  const profile = {
    _tag: "profile",
    ref: { _tag: "profile", key: "builtin.1080p" },
    message: "1080p video",
  };
  const shown = await run(["task", "show", "7"], (_, payload) =>
    (payload["ref"] as Obj | undefined)?.["_tag"] === "profile"
      ? profile
      : {
          ...task7,
          readsProfile: "builtin.1080p",
          spec: { choices: { "quality.frameRate": 30 } },
          handed: [{ choice: "extras.nfo", to: "defaults" }],
          resolved: {
            "quality.height": { value: 1080, layer: "profile", source: "built_in" },
            "quality.frameRate": { value: 30, layer: "task", source: "set" },
            "extras.nfo": { value: true, layer: "profile", source: "built_in" },
            kind: { value: "video", layer: "defaults", source: "set" },
            "container.audio": {
              value: "mp3",
              layer: "profile",
              source: "built_in",
              inactive: {
                code: "not_for_kind",
                message: "Not used for video",
                params: { kind: "video" },
              },
            },
          },
        },
  );
  expect(shown.printed).toContain("\n  profile: 1080p video (builtin.1080p)\n");
  expect(shown.printed).toContain("\n  1080p video sets:\n    quality.height: 1080\n");
  expect(shown.printed).toMatch(/\n    [^\n]*audio[^\n]*: mp3  \(Not used for video\)\n/);
  expect(shown.printed).not.toMatch(/1080p video sets:[^]*(frame-rate|extras|kind)/);
});

it("listed list takes the task whose question lists the entries, names each row by its task and entry, which listed show takes back, names that list for one it has none of, and says to name the task when none is given", async () => {
  const pages = (m: string, p: Obj) =>
    m === "get"
      ? (p["ref"] as Obj)["_tag"] === "task"
        ? asking
        : listedEntry(1, false)
      : m === "find"
        ? { _tag: "records", records: [1, 2].map((n) => listedEntry(n, false)) }
        : {};
  const list = await run(["listed", "list", "7"], pages);
  expect(list.code).toBe(0);
  expect(list.calls.find((c) => c.method === "find")?.payload["of"]).toEqual({
    _tag: "listed",
    where: { walk: { task: "7", epoch: 1 } },
  });
  const rows = list.printed.trimEnd().split("\n");
  expect(rows[0]).toMatch(/^7\/e1 /);
  expect(rows[1]).toMatch(/^7\/e2 /);
  const shown = await run(["listed", "show", "7/e1"], pages);
  expect(shown.code).toBe(0);
  expect(shown.calls.at(-1)).toEqual({
    method: "get",
    payload: { ref: { _tag: "listed", walk: { task: "7", epoch: 1 }, entry: "e1" } },
  });
  // Hand-written, as `get` answers a ref it has no record of (records.ts, Absent).
  const gone = await run(["listed", "show", "7/e9"], (m, p) =>
    m === "get" && (p["ref"] as Obj)["_tag"] === "listed"
      ? { _tag: "absent", ref: p["ref"], message: "No such listed" }
      : pages(m, p),
  );
  expect([gone.code, gone.printed]).toEqual([
    1,
    expect.stringContaining("See them: arroxy listed list 7\n"),
  ]);
  const bare = await run(["listed", "list"], pages);
  expect([bare.code, bare.calls]).toEqual([2, []]);
  expect(bare.printed).toContain("arroxy listed list <task>");
});

it("listed watch takes the task whose question lists the entries, as listed list does, or one of them as <task>/<entry>, and says to name the task when none is given", async () => {
  const pages = (m: string, p: Obj) =>
    m === "get" && (p["ref"] as Obj)["_tag"] === "task" ? asking : {};
  const watched = await run(["listed", "watch", "7"], pages, []);
  expect(watched.code).toBe(4);
  expect(watched.calls.find((c) => c.method === "watch")?.payload).toEqual({
    of: { _tag: "listed", where: { walk: { task: "7", epoch: 1 } } },
  });
  const one = await run(["listed", "watch", "7/e1"], pages, []);
  expect(one.calls.find((c) => c.method === "watch")?.payload).toEqual({
    of: { _tag: "listed", walk: { task: "7", epoch: 1 }, entry: "e1" },
  });
  const bare = await run(["listed", "watch"], pages, []);
  expect([bare.code, bare.calls]).toEqual([2, []]);
  expect(bare.printed).toContain("arroxy listed watch <task>");
});

it("request list names each request by what was added, how many downloads it made and when, and request show lists its links as text", async () => {
  // Hand-written, modeled on an add's record (records.ts, AddRecord), as
  // `arroxy --json request list` printed one on 2026-12-16.
  const request = (key: string, urls: ReadonlyArray<string>, count: number) => ({
    _tag: "add",
    ref: { _tag: "add", key },
    revision: "0",
    message: `${count} tasks`,
    notices: [],
    actions: [],
    spec: { inputs: urls.map((url) => ({ _tag: "link", url })), profile: "builtin.everything" },
    want: "go",
    added: { at: "2026-12-16T12:00:00Z", device: "d", client: "cli" },
    facts: {},
    repeats: [],
    // Its downloads by state: the row counts them all.
    tasks: [
      { key: { state: "done" }, count: count - 1, of: { _tag: "task", where: { add: [key] } } },
      { key: { state: "failed" }, count: 1, of: { _tag: "task", where: { add: [key] } } },
    ],
  });
  const one = request("a_1", ["https://www.youtube.com/@BlenderStudio/shorts"], 3);
  const two = request("a_2", ["https://x.test/a", "https://x.test/b", "https://x.test/c"], 1);
  const list = await run(["request", "list"], (m) =>
    m === "find" ? { _tag: "records", records: [one, two] } : {},
  );
  expect(list.code).toBe(0);
  const rows = list.printed.trimEnd().split("\n");
  expect(rows[0]).toMatch(
    /^a_1 +https:\/\/www\.youtube\.com\/@BlenderStudio\/shorts: 3 downloads, added Dec 16, 2026, 2:00 PM$/,
  );
  expect(rows[1]).toMatch(/^a_2 +https:\/\/x\.test\/a and 2 more: 1 download, added Dec 16, 2026/);
  const shown = await run(["request", "show", "a_2"], (m) => (m === "get" ? two : {}));
  expect(shown.printed).toContain(
    "  inputs:\n    https://x.test/a\n    https://x.test/b\n    https://x.test/c\n",
  );
  expect(shown.printed).not.toContain('"_tag"');
});

it("profile new takes its one word as the name and lets the core make up the key, which --key names for scripts, and a name given twice is a usage error", async () => {
  const edits = async (args: ReadonlyArray<string>) => {
    const r = await run(args, () => ({ dryRun: false, results: [], notices: [] }));
    return { code: r.code, batch: r.calls.find((c) => c.method === "edit")?.payload["batch"] };
  };
  expect(await edits(["profile", "new", "Small 360"])).toEqual({
    code: 0,
    batch: [{ ref: { _tag: "profile" }, patch: { name: "Small 360", new: true } }],
  });
  expect(await edits(["profile-group", "new", "For TVs", "--key", "tvs"])).toEqual({
    code: 0,
    batch: [{ ref: { _tag: "profile_group", key: "tvs" }, patch: { name: "For TVs", new: true } }],
  });
  expect(await edits(["profile", "new", "Small 360", "--name", "Big"])).toEqual({
    code: 2,
    batch: undefined,
  });
});

// Hand-written: the first problem is what the dev core answered
// `arroxy profile new cold --library-type music` (2026-11-09), the fourth
// what the contract's decoder says of `"quality.height": "tall"` in a layer
// (decode.ts, the same day), the fifth what the dev core answered `arroxy
// profile new cold --filter.date-after nope` (2026-11-16); the others are
// modeled on Problem's `allowed` and `expected` (calls.ts), and
// `hotkey_os_keys` on the core's refusal of a shortcut its own OS keeps
// (settings.ts), with a message of its own so the line shows the catalog's
// words.
it("prints each problem of a refused call by the flag-named field it names, with what it takes, then the command that shows the rest, and exits 1", async () => {
  const r = await run(
    ["profile", "new", "cold", "--library-type", "music"],
    () =>
      new Refused({
        refusal: {
          _tag: "invalid",
          message: "?",
          problems: [
            { path: ["batch", 0, "patch", "name"], code: "missing", message: "Required" },
            {
              path: ["batch", 0, "patch", "choices", "libraryType"],
              code: "invalid",
              message: "Not a value this core accepts",
              allowed: ["general", "music", "shows"],
            },
            {
              path: ["batch", 0, "patch", "choices", "seedLimit"],
              code: "invalid",
              message: "Not a value this core accepts",
              expected: [{ code: "number", message: "?" }],
            },
            {
              path: ["batch", 0, "patch", "choices", "quality.height"],
              code: "invalid",
              message: "Not a value this core accepts",
              allowed: ["any", "ask", "accepted", null],
              expected: [{ code: "number", message: "?" }],
            },
            {
              path: ["batch", 0, "patch", "choices", "filter.date", "after"],
              code: "invalid",
              message: "Not a value this core accepts",
              expected: [{ code: "rfc3339_date", message: "?" }],
            },
            {
              path: ["batch", 1, "patch", "hotkey"],
              code: "hotkey_os_keys",
              params: { why: "screenshot" },
              message: "Refused by this core's OS",
            },
          ],
        },
      }),
  );
  expect(r.code).toBe(1);
  expect(r.printed.startsWith("Some values aren't ones this core accepts\n")).toBe(true);
  expect(r.printed).toContain("  name: Required");
  expect(r.printed).toContain("  seed-limit: Not a value this core accepts (takes a number)");
  // A field that takes a few words or a kind of value says both, never the
  // contract's own slot values, which no flag's help lists.
  expect(r.printed).toContain(
    "  quality.height: Not a value this core accepts (one of any, ask, or a number)",
  );
  expect(r.printed).toContain(
    "  library-type: Not a value this core accepts (one of general, music, shows)",
  );
  expect(r.printed).toContain(
    "  hotkey: Not keys this computer's shortcut may take: macOS takes screenshots with Cmd, Shift and 3, 4 or 5",
  );
  // A part of a field is named by the flag that types it.
  expect(r.printed).toContain(
    "  filter.date-after: Not a value this core accepts (takes an RFC 3339 date)",
  );
  // It ends, as a mistyped flag does, with the command that shows the rest.
  expect(r.printed.trimEnd().endsWith("Everything it takes: arroxy profile new --help")).toBe(true);
});

// Hand-written, modeled on what the contract's decoder answers for a word
// that names no member of a tagged choice (`"seedLimit": "2"`: the value
// beside its `_tag` missing, decode.ts) and for an object with no `_tag`
// (`soundTracks`: its `_tag` alone).
it("names a tagged choice's missing _tag by the choice's own flag, with the words it takes, on one line per mistake, and a ref's _tag as the core sent it", async () => {
  const r = await run(
    ["profile", "new", "cold", "--seed-limit", "2"],
    () =>
      new Refused({
        refusal: {
          _tag: "invalid",
          message: "?",
          problems: [
            {
              path: ["batch", 0, "patch", "choices", "seedLimit"],
              code: "invalid",
              message: "Not a value this core accepts",
              allowed: ["ask", "accepted"],
              expected: [
                { code: "object", message: "?" },
                { code: "null", message: "?" },
              ],
            },
            {
              path: ["batch", 0, "patch", "choices", "seedLimit", "_tag"],
              code: "missing",
              message: "Required",
              allowed: ["ratio", "seeded"],
            },
            {
              path: ["batch", 0, "patch", "choices", "soundTracks", "_tag"],
              code: "missing",
              message: "Required",
              allowed: ["auto", "single", "selected", "all"],
            },
          ],
        },
      }),
  );
  expect(r.code).toBe(1);
  expect(r.printed).toContain(
    "  seed-limit: Not a value this core accepts (one of ask, ratio, seeded, or null)\n",
  );
  expect(r.printed).toContain("  sound-tracks: Required (one of auto, single, selected, all)\n");
  expect(r.printed).not.toContain("_tag");
  expect(r.printed).not.toContain("an object");
  expect(r.printed.match(/seed-limit/g)?.length).toBe(1);
  // A ref given as JSON is no choice a word flag types: its `_tag` stays
  // named as the core sent it, beside the ref's own problem.
  const ref = (json: string, problems: ReadonlyArray<object>) =>
    run(
      ["task", "show", "--ref", json],
      () => new Refused({ refusal: { _tag: "invalid", message: "?", problems } }),
    );
  const tagOf = {
    path: ["ref", "_tag"],
    code: "missing",
    message: "Required",
    allowed: ["task", "setting"],
  };
  const bare = await ref('"t1"', [
    {
      path: ["ref"],
      code: "invalid",
      message: "Not a value this core accepts",
      expected: [{ code: "object", message: "?" }],
    },
    tagOf,
  ]);
  expect(bare.printed).toContain("  ref: Not a value this core accepts (takes an object)\n");
  expect(bare.printed).toContain("  _tag: Required (one of task, setting)\n");
  const untagged = await ref('{"id":"t1"}', [tagOf]);
  expect(untagged.printed).toContain("  _tag: Required (one of task, setting)\n");
  expect(untagged.printed).not.toContain("ref: Required");
});

it("turns a choice off for a task given as none on set, whatever its kind of value, and its help names none only for a choice that takes it", async () => {
  const r = await run(
    [
      "task",
      "set",
      "7",
      "--filter.live",
      "none",
      "--set",
      "filter.media=none",
      "--set",
      "section.range=none",
    ],
    (m) => (m === "get" ? task7 : changed),
  );
  expect(r.code).toBe(0);
  expect(r.calls[1]).toMatchObject({
    method: "edit",
    payload: {
      batch: [
        {
          patch: {
            choices: {
              "filter.live": "none",
              "filter.media": "none",
              "section.range": "none",
            },
          },
        },
      ],
    },
  });
  const logged: Array<string> = [];
  vi.spyOn(console, "log").mockImplementation((s) => void logged.push(String(s)));
  await run(["task", "set", "--help"], () => task7);
  const help = logged.join("\n");
  expect(help).toMatch(/--filter\.live .*\(include, exclude, only, ask, none\)/);
  expect(help).toMatch(/--sponsor-block\.mode .*\(off, mark, cut, ask\)/);
});

it("answers a choice prompt by an option's value, a JSON one such as a format through --set", async () => {
  // Hand-written, modeled on planner.ts' options for a height (numbers and
  // `any`) and for exact formats (a JSON value each), in the answer
  // composed with a slot per prompt (questions.ts).
  const format = (id: string) => [{ format: id, parts: ["audio"] }];
  const choice = (choice: string, options: ReadonlyArray<unknown>) => ({
    _tag: "choice",
    message: choice,
    choice,
    options: options.map((value) => ({ value, message: JSON.stringify(value) })),
  });
  const prompts = [
    choice("kind", ["audio", "video"]),
    choice("quality.height", [1080, 720, "any"]),
    choice("quality.formats", [format("137"), format("140")]),
  ];
  const asked = asks(task7, {
    prompts,
    answer: {
      code: "answer",
      message: "Answer",
      call: {
        _tag: "edit",
        batch: [
          {
            ref: task7.ref,
            patch: {
              pick: {},
              choices: Object.fromEntries(prompts.map((p) => [p.choice, "accepted"])),
            },
            revision: "3",
          },
        ],
      },
      slots: prompts.map((p, prompt) => ({
        at: ["batch", 0, "patch", "choices", p.choice],
        need: "answer",
        prompt,
      })),
    },
    actions: [],
  });
  const r = await run(
    [
      "answer",
      "7",
      "--kind",
      "video",
      "--quality.height",
      "720",
      "--set",
      `quality.formats=${JSON.stringify(format("140"))}`,
      "--no-wait",
    ],
    (m) => (m === "get" ? asked : changed),
  );
  expect(r.code).toBe(0);
  expect(r.calls[1]).toEqual({
    method: "edit",
    payload: {
      batch: [
        {
          ref: task7.ref,
          patch: {
            pick: {},
            choices: { kind: "video", "quality.height": 720, "quality.formats": format("140") },
          },
          revision: "3",
        },
      ],
    },
  });
  // Under --set a number is the value, never an option's index.
  const bySet = await run(["answer", "7", "--set", "quality.height=2", "--no-wait"], (m) =>
    m === "get" ? asked : changed,
  );
  expect(
    ((bySet.calls[1]!.payload["batch"] as Array<Obj>)[0]!["patch"] as Obj)["choices"],
  ).toMatchObject({ "quality.height": 2 });
});

it("asks a question in a terminal, offering List more first and asking again over what it listed, an empty line keeping what is preselected and a typed one filling its slot, then, once the core skips the answer for want of a yes, the yes to the size the core said", async () => {
  // Hand-written, modeled on WaitAnswer (calls.ts): the add's task waits on
  // its question, then has ended once answered.
  let answered = false;
  const typed: Array<readonly [string, string]> = [
    ["List more entries first?", "y"],
    ["List more entries first?", ""],
    ["What to download: ", ""],
    ["Which items to download: ", "v1 v2"],
    ["The answer starts an unknown number of downloads. Start them?", "y"],
  ];
  // The set a wait answers about (calls.ts, WaitAnswer's `of`).
  const tasks = { _tag: "task", where: { add: ["k"] } };
  // After List more, the task's watch sends the record from before the
  // core took it, the one listing more, then the one that listed it
  // (questions.ts, `looked` and `listing`), each as `watch` sends a record.
  const question = asking.state.question;
  const entriesAs = (more: Obj) => ({
    _tag: "record",
    record: asks(task7, {
      ...question,
      prompts: [question.prompts[0], { ...question.prompts[1], ...more }],
    }),
  });
  const order: Array<string> = [];
  const events = (p: Obj) =>
    (p["of"] as Obj)["_tag"] !== "task"
      ? []
      : [
          entriesAs({}),
          entriesAs({ looked: 1, listing: true }),
          () => {
            order.push("listed");
            return entriesAs({ looked: 1 });
          },
        ];
  const r = await run(
    ["add", "https://x.test/a"],
    (m, p) => {
      // The task's reads alone: an add at a terminal reads the queue's notices too.
      if (m === "get" && (p["ref"] as Obj)["_tag"] === "task") order.push("get");
      if (m === "add")
        return {
          outcome: "created",
          add: { _tag: "add", key: "k" },
          tasks: [{ ref: task7.ref, input: 0, state: { _tag: "active" } }],
          skipped: [],
          notices: [],
        };
      if (m === "wait")
        return answered
          ? {
              settled: true,
              groups: [{ key: { state: "done" }, count: 1, of: tasks }],
              onPerson: { count: 0, of: tasks, tasks: [] },
            }
          : {
              settled: true,
              groups: [{ key: { state: "active" }, count: 1, of: tasks }],
              onPerson: {
                count: 1,
                of: tasks,
                tasks: [
                  {
                    ref: task7.ref,
                    title: "A video",
                    message: "Waiting for an answer",
                    state: {
                      _tag: "active",
                      wait: {
                        _tag: "question",
                        message: "Waiting for an answer",
                        movedBy: "person",
                        cause: "choice",
                        step: "7.1.probe",
                      },
                    },
                  },
                ],
              },
            };
      if (m === "get") return asking;
      if (!JSON.stringify(p).includes('"pick"')) return changed;
      // The answer without its yes is skipped for its size.
      return sized(asking, (patch) => {
        const yes = (patch["pick"] as Obj)["sizeOk"];
        answered = yes !== undefined;
        return yes;
      })(m, p as Obj);
    },
    events,
    typed,
  );
  expect(r.code).toBe(0);
  expect(typed).toEqual([]);
  // The question is read again to ask it only once the core listed more.
  // The first get after List more is its report's, which reads the task back.
  expect(order.slice(0, 4)).toEqual(["get", "get", "listed", "get"]);
  // List more first, then the answer, asked again over what it listed.
  expect(r.calls.filter((c) => c.method === "edit")).toEqual([
    {
      method: "edit",
      payload: { batch: [{ ref: task7.ref, patch: { list: { to: 101 } }, revision: "3" }] },
    },
    {
      method: "edit",
      payload: {
        batch: [
          {
            ref: task7.ref,
            patch: { choices: { kind: "accepted" }, pick: { keep: ["v1", "v2"] } },
            revision: "3",
          },
        ],
      },
    },
    {
      method: "edit",
      payload: {
        batch: [
          {
            ref: task7.ref,
            patch: {
              choices: { kind: "accepted" },
              pick: { keep: ["v1", "v2"], sizeOk: { known: false, paused: false } },
            },
            revision: "3",
          },
        ],
      },
    },
  ]);
});

// A task asking `prompts`, each a choice, in the answer composed with a
// slot per prompt (questions.ts).
const choicesAsked = (prompts: ReadonlyArray<Obj>) => {
  const call = {
    _tag: "edit",
    batch: [
      {
        ref: task7.ref,
        patch: { choices: Object.fromEntries(prompts.map((p) => [p["choice"], "accepted"])) },
        revision: "3",
      },
    ],
  };
  return asks(task7, {
    prompts,
    answer: {
      code: "answer",
      message: "Answer",
      call,
      slots: prompts.map((p, prompt) => ({
        at: ["batch", 0, "patch", "choices", p["choice"]],
        need: "answer",
        prompt,
      })),
    },
    actions: [{ code: "accept", message: "Accept", call }],
  });
};

// The patch each answer sends when `arroxy add` asks `question` in a
// terminal, `typed` typed in it.  Hand-written, modeled on WaitAnswer
// (calls.ts): the add's task waits on the question, then has ended once
// answered.
const answeredInTerminal = async (
  question: Obj,
  typed: Array<readonly [string | RegExp, string]>,
) => {
  const r = await terminalRun(question, typed);
  expect(r.code).toBe(0);
  expect(typed).toEqual([]);
  return r.calls
    .filter((c) => c.method === "edit")
    .map((c) => (c.payload["batch"] as ReadonlyArray<Obj>)[0]!["patch"]);
};
// The run of `arroxy add` asking `question` in a terminal, `typed` typed in
// it, as `answeredInTerminal` makes it, input ending after the last line.
const terminalRun = async (question: Obj, typed: Array<readonly [string | RegExp, string]>) => {
  const tasks = { _tag: "task", where: { add: ["k"] } };
  let answered = false;
  const r = await run(
    ["add", "https://x.test/a"],
    (m) => {
      if (m === "add")
        return {
          outcome: "created",
          add: { _tag: "add", key: "k" },
          tasks: [{ ref: task7.ref, input: 0, state: { _tag: "active" } }],
          skipped: [],
          notices: [],
        };
      if (m === "wait")
        return {
          settled: true,
          groups: [{ key: { state: answered ? "done" : "active" }, count: 1, of: tasks }],
          onPerson: answered
            ? { count: 0, of: tasks, tasks: [] }
            : {
                count: 1,
                of: tasks,
                tasks: [
                  {
                    ref: task7.ref,
                    title: "A video",
                    message: "Waiting for an answer",
                    state: {
                      _tag: "active",
                      wait: {
                        _tag: "question",
                        message: "Waiting for an answer",
                        movedBy: "person",
                        cause: "choice",
                        step: "7.1.fetch",
                      },
                    },
                  },
                ],
              },
        };
      if (m === "get") return question;
      answered = true;
      return changed;
    },
    [],
    typed,
  );
  return r;
};

it("takes a line typed in a terminal at a prompt of options by an option's value or name, and refuses one that names none it offers, saying which it offers, and asks again", async () => {
  // Hand-written, modeled on planner.ts' prompt for a height.
  const question = choicesAsked([
    {
      _tag: "choice",
      message: "Height",
      choice: "quality.height",
      options: [
        { value: 720, message: "720p" },
        { value: 1080, message: "1080p" },
      ],
      preselected: 1080,
    },
  ]);
  for (const [line, height] of [
    ["720", 720],
    ["1080p", 1080],
  ] as const)
    expect(await answeredInTerminal(question, [["Highest quality: ", line]])).toEqual([
      { choices: { "quality.height": height } },
    ]);
  // 2 is no height it offers, nor its place, which would be 1080p.
  expect(
    await answeredInTerminal(question, [
      ["Highest quality: ", "2"],
      ["task 7 doesn't offer 2; its question offers 720p 720, 1080p 1080", "720"],
    ]),
  ).toEqual([{ choices: { "quality.height": 720 } }]);
});

// Bug: `answer` sent a folder as typed, or as a number, where `add` sends
// `videos`, and the core refused it.
it("a folder answers a question by the same words add takes, by its flag or typed in a terminal", async () => {
  // Hand-written, modeled on planner.ts' prompt for a folder, which lists no options.
  const question = choicesAsked([{ _tag: "choice", message: "Folder", choice: "folder" }]);
  for (const [text, folder] of [
    ["Videos", "videos"],
    ["2024", "2024"],
  ] as const) {
    const r = await run(["answer", "7", "--folder", text, "--no-wait"], (m) =>
      m === "get" ? question : changed,
    );
    expect(r.calls.find((c) => c.method === "edit")?.payload["batch"]).toMatchObject([
      { patch: { choices: { folder } } },
    ]);
    expect(await answeredInTerminal(question, [["Folder: ", text]])).toEqual([
      { choices: { folder } },
    ]);
  }
});

it("refuses an --instead its question doesn't offer by naming options whose keys read as numbers by name and key, as it bullets them", async () => {
  // Hand-written: a missing prompt's profile keys may read as numbers.
  const keys = asks(task7, {
    prompts: [
      {
        _tag: "missing",
        message: "This link has no video",
        kind: "video",
        has: ["audio"],
        from: "profile",
        options: [
          { value: "2", message: "Two" },
          { value: "3", message: "Three" },
        ],
        preselected: "3",
        why: { code: "kind_missing", params: { kind: "video" } },
      },
    ],
    answer: {
      code: "answer",
      message: "Answer",
      call: { _tag: "edit", batch: [{ ref: task7.ref, patch: { profile: "3" }, revision: "3" }] },
      slots: [{ at: ["batch", 0, "patch", "profile"], need: "answer", prompt: 0 }],
    },
  });
  expect((await run(["answer", "7", "--instead", "4"], () => keys)).printed).toContain(
    'its question offers Two "2", Three "3"',
  );
});

it("shows under each prompt what it suggests and where that comes from, as the window's asked rows say it, and marks the suggested option", async () => {
  // Hand-written, modeled on a task added with "*": "ask" under built-in
  // 1080p video (planner.ts' prompts and resolved choices): its height
  // built into the profile, its kind what the library type ships, and a
  // folder with no preselection.
  const question = {
    ...choicesAsked([
      {
        _tag: "choice",
        message: "Height",
        choice: "quality.height",
        options: [
          { value: 720, message: "720p" },
          { value: 1080, message: "1080p" },
        ],
        preselected: 1080,
      },
      {
        _tag: "choice",
        message: "Kind",
        choice: "kind",
        options: [
          {
            value: "as_served",
            message: "Everything: video, sound, images or a file, as the link has them",
          },
          { value: "audio", message: "Audio only: the sound, as an audio file" },
        ],
        preselected: "as_served",
      },
      { _tag: "choice", message: "Folder", choice: "folder" },
    ]),
    readsProfile: "builtin.1080p",
    resolved: {
      "quality.height": {
        value: 1080,
        layer: "profile",
        source: "built_in",
        reason: { code: "set", message: "Set" },
      },
      kind: {
        value: "as_served",
        layer: "shipped",
        source: "automatic",
        reason: { code: "type_default", message: "what this library type ships" },
      },
    },
  };
  const shown = await run(["answer", "7"], (_, payload) =>
    (payload["ref"] as Obj | undefined)?.["_tag"] === "profile"
      ? { _tag: "profile", ref: payload["ref"], message: "1080p video" }
      : question,
  );
  expect(shown.printed).toContain(
    "    - 720p  720\n    - 1080p  1080  (suggested)\n    (suggested: 1080p, built into 1080p video)\n",
  );
  expect(shown.printed).toContain("    (suggested: Everything, what this library type ships)\n");
  expect(shown.printed).not.toMatch(/Folder[^\n]*\n    \(suggested/);
});

it("words each option of a choice from the client's catalog, a language by its name as the window says it, the core's message only for a value a newer core adds, and words the entries and how-many prompts from it", async () => {
  // Hand-written, modeled on planner.ts' prompts: the core's English for an
  // option is never what the line says where the catalog has words for it.
  const shown = await run(["answer", "7"], () =>
    choicesAsked([
      {
        _tag: "choice",
        message: "Codec",
        choice: "quality.codec",
        preselected: "av1",
        options: [
          { value: "av1", message: "AV1 in the core's English" },
          { value: "h266", message: "H.266 from a newer core" },
        ],
      },
      {
        _tag: "choice",
        message: "Sound",
        choice: "soundTracks",
        options: [
          { value: { _tag: "auto" }, message: "Auto in the core's English" },
          { value: { _tag: "selected", languages: ["ar"] }, message: "ar" },
          { value: { _tag: "selected", languages: ["de"] }, message: "de" },
          { value: { _tag: "selected", languages: [] }, message: "selected" },
        ],
      },
      {
        _tag: "choice",
        message: "Subtitles",
        choice: "subtitles.languages",
        options: [{ value: ["zh-hans"], message: "zh-hans" }],
      },
      { _tag: "entries", message: "Which entries", list: { entryWord: "tracks" }, howMany: false },
      { _tag: "entries", message: "How many", list: { entryWord: "tracks" }, howMany: true },
    ]),
  );
  expect(shown.printed).toContain(
    '    1. AV1, the smallest  "av1"  (suggested)\n    2. H.266 from a newer core  "h266"\n    (suggested: AV1, the smallest)\n',
  );
  // A tagged value is worded by its tag, one that names languages by their names.
  expect(shown.printed).toContain(
    '    1. Your language, else the original  {"_tag":"auto"}\n    2. Arabic  {"_tag":"selected","languages":["ar"]}\n    3. German  ',
  );
  expect(shown.printed).toContain(
    '    4. The languages you pick  {"_tag":"selected","languages":[]}\n',
  );
  expect(shown.printed).toContain('    1. Simplified Chinese  ["zh-hans"]\n');
  expect(shown.printed).toContain("  Which tracks to download  (--keep");
  expect(shown.printed).toContain("  How many to download  (--how-many N");
});

it("says a format's row from what its detail gives, its frame rate beside a picture's height and codec only above 30, and a subtitle track as the window names it, in the terminal's language", async () => {
  // Hand-written, modeled on planner.ts' `formatOptions`: the core's own
  // English label is a code's, never what the row says.
  const picture = (id: string, frameRate: number) => ({
    value: [{ format: id, parts: ["v"] }],
    message: `1080p ${frameRate} fps avc1 mp4`,
    detail: { id, height: 1080, frameRate, videoCodec: "h264", container: "mp4" },
  });
  const question = choicesAsked([
    {
      _tag: "choice",
      message: "Format",
      choice: "quality.formats",
      options: [picture("f30", 30), picture("f31", 31), picture("f60", 60)],
      preselected: [{ format: "f31", parts: ["v"] }],
    },
    {
      _tag: "choice",
      message: "Tracks",
      choice: "subtitles.tracks",
      options: [
        {
          value: ["en-auto"],
          message: "en-auto",
          detail: { part: "s", language: "en", automatic: true },
        },
      ],
    },
  ]);
  const asked = question as unknown as { readonly state: { readonly question: Obj } };
  const withOffer = {
    ...asked,
    state: {
      ...asked.state,
      question: { ...asked.state.question, offer: { parts: [{ id: "v", kind: "picture" }] } },
    },
  };
  const shown = await run(["answer", "7"], () => withOffer);
  expect(shown.printed).toContain("1. 1080p H.264 MP4  f30\n");
  expect(shown.printed).toContain("2. 1080p H.264 31 fps MP4  f31  (suggested)\n");
  expect(shown.printed).toContain("3. 1080p H.264 60 fps MP4  f60\n");
  // What it suggests is that row, said as the rows above it say it.
  expect(shown.printed).toContain("(suggested: 1080p H.264 31 fps MP4)");
  expect(shown.printed).toContain('1. English made automatically  ["en-auto"]');
  // Its language is named in the terminal's language, as the words around it are.
  vi.stubEnv("LC_ALL", "de_DE.UTF-8");
  const german = await run(["answer", "7"], () => withOffer);
  expect(german.printed).toContain('1. Englisch, automatisch erstellt  ["en-auto"]');
});

it("shows under a prompt the answers it acts under, and in a terminal asks it only once the picks before it make it act", async () => {
  // Hand-written, modeled on planner.ts' prompts for a section, how cuts
  // are made, acting only while a section is taken, SponsorBlock's mode and
  // categories, the categories acting only while the mode marks or cuts,
  // then a folder, which acts under any answer, in the answer composed
  // with a slot per prompt (questions.ts).
  const prompts = [
    { _tag: "choice", message: "Section", choice: "section.range" },
    {
      _tag: "choice",
      message: "SponsorBlock mode",
      choice: "sponsorBlock.mode",
      options: [
        { value: "off", message: "Off" },
        { value: "mark", message: "Mark" },
        { value: "cut", message: "Cut" },
      ],
      preselected: "off",
    },
    {
      _tag: "choice",
      message: "SponsorBlock categories",
      choice: "sponsorBlock.categories",
      actsWhile: [[{ choice: "sponsorBlock.mode", values: ["mark", "cut"] }]],
    },
    {
      _tag: "choice",
      message: "Cut",
      choice: "cut",
      options: [
        { value: "keyframes", message: "On keyframes" },
        { value: "exact", message: "Exactly" },
      ],
      actsWhile: [[{ choice: "section.range" }]],
    },
    { _tag: "choice", message: "Folder", choice: "folder" },
  ];
  const question = choicesAsked(prompts);
  const shown = await run(["answer", "7"], () => question);
  expect(shown.printed).toContain(
    "  Sponsor segment types  (--set sponsor-block.categories=<JSON>)\n    (only while Sponsor segments is Mark as chapters or Cut out)\n",
  );
  expect(shown.printed).toContain(
    '2. At the exact times (slower)  "exact"\n    (only while Part to download is set)\n',
  );
  // With no section and the mode left off, the next prompt asked after
  // the mode is the folder: each line goes to whichever prompt comes next,
  // so one asked out of turn takes the folder's.
  const next = /: $/;
  expect(
    await answeredInTerminal(question, [
      [next, ""],
      [next, ""],
      [next, ""],
      [next, "/x"],
    ]),
  ).toEqual([
    {
      choices: {
        "section.range": "accepted",
        "sponsorBlock.mode": "accepted",
        "sponsorBlock.categories": "accepted",
        cut: "accepted",
        folder: "/x",
      },
    },
  ]);
  expect(
    await answeredInTerminal(question, [
      [/^Part to download, from \(a time such as 90, 1:30 or 1:02:05; empty: the start\): $/, "1"],
      [/^Part to download, to \(.*empty: the end\): $/, "soon"],
      [/^Part to download, to \(“soon” isn't a time; a time such as .*\): $/, "1:30"],
      ["Sponsor segments: ", "2"],
      ["Sponsor segment types: ", '["sponsor"]'],
      ["How to cut: ", "2"],
      ["Folder: ", ""],
    ]),
  ).toEqual([
    {
      choices: {
        "section.range": { from: 1000, to: 90_000 },
        "sponsorBlock.mode": "mark",
        "sponsorBlock.categories": ["sponsor"],
        cut: "exact",
        folder: "accepted",
      },
    },
  ]);
  // A clip's link gives its stretch as the part: both times left empty are
  // the whole video, as the prompts say, so the part is turned off, and how
  // cuts are made isn't asked.
  const clip = [
    { ...prompts[0]!, preselected: { from: 90_000, to: 105_000 } },
    ...prompts.slice(3),
  ];
  expect(
    await answeredInTerminal(choicesAsked(clip), [
      [next, ""],
      [next, ""],
      ["Folder: ", ""],
    ]),
  ).toEqual([{ choices: { "section.range": "none", cut: "accepted", folder: "accepted" } }]);
});

it("a question that asks the part says how long the item runs, where its link starts and each chapter with the part's flags that take it, or that only times can be typed", async () => {
  // Hand-written, modeled on an Offer (plan.ts) of a video with a length,
  // chapters with their ends filled and the link's start, and of one whose
  // site gives no length.
  const prompts = [{ _tag: "choice", message: "Section", choice: "section.range" }];
  const asked = choicesAsked(prompts) as Obj & { state: { question: Obj } };
  const withOffer = (offer: Obj) => ({
    ...asked,
    state: { ...asked.state, question: { ...asked.state.question, offer } },
  });
  const shown = await run(["answer", "7"], () =>
    withOffer({
      duration: 12_170_000,
      start: 232_000,
      chapters: [
        { title: "Introduction", start: 0, end: 64_000 },
        { title: "01- Setup", start: 64_000, end: 2_239_000 },
        { start: 2_239_000, end: 12_170_000 },
      ],
    }),
  );
  expect(shown.printed).toContain(
    [
      "    (it runs 3:22:50, in 3 chapters)",
      "    (the link starts at 3:52: --section.range-from 3:52 starts the part there)",
      "    - Introduction  0:00 to 1:04  --section.range-to 1:04",
      "    - 01- Setup  1:04 to 37:19  --section.range-from 1:04 --section.range-to 37:19",
      "    - Chapter 3  37:19 to 3:22:50  --section.range-from 37:19",
    ].join("\n"),
  );
  // Those flags, typed, take that chapter.
  const typed = await run(
    ["answer", "7", "--section.range-from", "1:04", "--section.range-to", "37:19", "--no-wait"],
    (m) => (m === "get" ? asked : changed),
  );
  expect(((typed.calls[1]!.payload["batch"] as Array<Obj>)[0]!["patch"] as Obj)["choices"]).toEqual(
    { "section.range": { from: 64_000, to: 2_239_000 } },
  );
  const one = await run(["answer", "7"], () =>
    withOffer({ duration: 60_000, chapters: [{ title: "Only", start: 0, end: 60_000 }] }),
  );
  expect(one.printed).toContain("    (it runs 1:00, in 1 chapter)");
  const unknown = await run(["answer", "7"], () => withOffer({}));
  expect(unknown.printed).toContain(
    "    (its length isn't known: type the times, a part to the end with no `to`)",
  );
});

// A time typed where a place in the media goes reads as the question's
// prompt reads it: seconds, m:ss or h:mm:ss, sent as milliseconds.
it("takes a part's ends and a length filter's bounds as times such as 90, 1:30 or 1:02:05, says so in the help, and refuses other text with that hint", async () => {
  const logged: Array<string> = [];
  vi.spyOn(console, "log").mockImplementation((s) => void logged.push(String(s)));
  expect((await run(["answer", "--help"], () => ({}))).code).toBe(0);
  expect((await run(["add", "--help"], () => ({}))).code).toBe(0);
  const help = logged.join("\n");
  for (const flag of ["section.range-from", "section.range-to", "filter.duration-max"])
    expect(help).toMatch(
      new RegExp(`--${flag.replace(".", "\\.")}\\b.*a time such as 90, 1:30 or 1:02:05`),
    );
  const asked = choicesAsked([{ _tag: "choice", message: "Section", choice: "section.range" }]);
  const sent = async (...flags: Array<string>) => {
    const r = await run(["answer", "7", ...flags, "--no-wait"], (m) =>
      m === "get" ? asked : changed,
    );
    expect(r.code).toBe(0);
    return ((r.calls[1]!.payload["batch"] as Array<Obj>)[0]!["patch"] as Obj)["choices"];
  };
  expect(await sent("--section.range-from", "1:30", "--section.range-to", "1:02:05")).toEqual({
    "section.range": { from: 90_000, to: 3_725_000 },
  });
  // A bare number is seconds, as the window's fields read it.
  expect(await sent("--section.range-from", "3600")).toEqual({
    "section.range": { from: 3_600_000 },
  });
  // What is no time is refused before anything is sent.
  const errors: Array<string> = [];
  vi.spyOn(console, "error").mockImplementation((s) => void errors.push(String(s)));
  for (const typo of ["1:6o", "0:90"]) {
    const r = await run(["answer", "7", "--section.range-from", typo, "--no-wait"], (m) =>
      m === "get" ? asked : changed,
    );
    expect(r.code).toBe(2);
    expect(errors.join("\n")).toContain(
      `Invalid value for flag --section.range-from: "${typo}". Expected: a time such as 90, 1:30 or 1:02:05`,
    );
    expect(r.calls.filter((c) => c.method === "edit")).toEqual([]);
  }
  // `null` still unsets.
  expect(await sent("--section.range-from", "null")).toEqual({
    "section.range": { from: null },
  });
  const added = await run(
    ["add", "https://x.test/a", "--filter.duration-max", "10:00", "--no-wait"],
    () => ({
      outcome: "created",
      add: { _tag: "add", key: "k" },
      tasks: [],
      skipped: [],
      notices: [],
    }),
  );
  expect(added.calls[0]!.payload["choices"]).toEqual({ "filter.duration": { max: 600_000 } });
});

// Hand-written, modeled on the fixture site's dubbed video (`dubbedMany`):
// an AI-dubbed Korean track listed first, English the original and German,
// each in Opus and AAC with a streamed copy that names no codec, English
// and German with Stable volume twins, English with a 5.1 AAC and a mono
// one at 22.05 kHz, spatial, and a Stable volume copy with no plain one;
// pictures streamed, in HDR, at an enhanced bitrate and AI-upscaled, one
// format with picture and sound together, a document; English subtitles by
// people and automatic, and a machine translation into French.  Its formats
// prompt is the core's own, from the planner; the plan picks a picture and
// English's Stable volume twin.
const dubbedQuestion = () => {
  type Offer = NonNullable<Parameters<typeof resolve>[1]>;
  const sound = (lang: string, id: string, codec: string, k: number, more: Obj = {}) => ({
    id,
    carries: [`sound:${lang}`],
    container: codec === "opus" ? "webm" : "m4a",
    audioCodec: codec,
    audioBitrate: k * 1000,
    channels: 2,
    sampleRate: codec === "opus" ? 48_000 : 44_100,
    size: k * 1000,
    ...more,
  });
  const streamed = (lang: string) => ({
    id: `234-${lang}`,
    carries: [`sound:${lang}`],
    container: "mp4",
    segmented: true,
  });
  const offer = {
    link: "http://fixture.test/item/dubbed-many",
    catalog: { title: "Fixture dubbed video" },
    outputs: ["media"],
    parts: [
      { id: "picture", kind: "picture" },
      { id: "sound:ko", kind: "sound", language: "ko", aiDubbed: true },
      { id: "sound:en", kind: "sound", language: "en", original: true },
      { id: "sound:de", kind: "sound", language: "de" },
      { id: "document", kind: "document" },
      { id: "subtitle:en", kind: "subtitle", language: "en", automatic: false },
      { id: "subtitle:en-x-auto", kind: "subtitle", language: "en", automatic: true },
      {
        id: "subtitle:fr-x-auto-mt",
        kind: "subtitle",
        language: "fr",
        automatic: true,
        translated: true,
      },
    ],
    formats: [
      {
        id: "720-h264",
        carries: ["picture"],
        container: "mp4",
        height: 720,
        videoCodec: "h264",
        noPart: "no_index",
      },
      {
        id: "720-hls",
        carries: ["picture"],
        container: "mp4",
        height: 720,
        videoCodec: "h264",
        segmented: true,
        sizeApprox: 500_000,
      },
      { id: "1080-vp9", carries: ["picture"], container: "webm", height: 1080, videoCodec: "vp9" },
      {
        id: "1080-vp9-hdr",
        carries: ["picture"],
        container: "webm",
        height: 1080,
        videoCodec: "vp9",
        hdr: true,
        size: 2_000_000,
      },
      {
        id: "1080-h264-premium",
        carries: ["picture"],
        container: "mp4",
        height: 1080,
        videoCodec: "h264",
        enhancedBitrate: true,
        size: 1_500_000,
      },
      {
        id: "2160-sr",
        carries: ["picture"],
        container: "mp4",
        height: 2160,
        videoCodec: "h264",
        aiUpscaled: true,
      },
      {
        id: "18",
        carries: ["picture", "sound:en"],
        container: "mp4",
        height: 360,
        videoCodec: "h264",
        audioCodec: "aac",
        size: 3_000_000,
      },
      { id: "doc-pdf", carries: ["document"], container: "pdf", size: 80_000 },
      sound("ko", "251-ko", "opus", 128),
      sound("ko", "140-ko", "aac", 129),
      streamed("ko"),
      sound("en", "251-en", "opus", 130),
      sound("en", "251-drc-en", "opus", 128, { drc: true }),
      sound("en", "140-en", "aac", 129),
      sound("en", "140-drc-en", "aac", 128, { drc: true }),
      sound("en", "380-en", "aac", 384, { channels: 6, spatialAudio: true }),
      sound("en", "139-en", "aac", 49, { channels: 1, sampleRate: 22_050 }),
      sound("en", "200-drc-en", "opus", 100, { drc: true }),
      streamed("en"),
      sound("de", "251-de", "opus", 127),
      sound("de", "251-drc-de", "opus", 125, { drc: true }),
      sound("de", "140-de", "aac", 129),
      streamed("de"),
      { id: "sub-en-vtt", carries: ["subtitle:en"], container: "vtt" },
      { id: "sub-en-srt", carries: ["subtitle:en"], container: "srt" },
      { id: "sub-en-asr-vtt", carries: ["subtitle:en-x-auto"], container: "vtt" },
      { id: "sub-fr-asr-vtt", carries: ["subtitle:fr-x-auto-mt"], container: "vtt" },
    ],
  } as unknown as Offer;
  const homes = { downloads: "/d", music: "/d", videos: "/d", pictures: "/d", documents: "/d" };
  const planned = resolve({ types: {}, add: { "quality.formats": "ask" } }, offer, {
    homes: { ...homes, desktop: "/d" },
    home: "/d",
    off: nothingOff,
  });
  const p = planned.prompts!.find((x) => x.key === "quality.formats")!;
  const asked = choicesAsked([
    { _tag: "choice", message: "Formats", choice: "quality.formats", options: p.options },
  ]) as Obj & { state: { question: Obj } };
  return {
    ...asked,
    state: {
      ...asked.state,
      question: {
        ...asked.state.question,
        offer,
        plan: {
          planned: [
            {
              picks: [
                { part: "picture", kind: "picture", format: "1080-vp9" },
                { part: "sound:en", kind: "sound", format: "251-drc-en" },
              ],
            },
          ],
        },
      },
    },
  };
};

it("in a terminal takes several numbers for a prompt whose options are lists, such as a picture's format and a sound's, and sends them together", async () => {
  expect(await answeredInTerminal(dubbedQuestion(), [["Formats: ", "3, 15"]])).toEqual([
    {
      choices: {
        "quality.formats": [
          { format: "1080-vp9", parts: ["picture"] },
          { format: "140-en", parts: ["sound:en"] },
        ],
      },
    },
  ]);
});

// Runs `arroxy <args>` as main does, against the core `ARROXY_DATA` names,
// on a computer with a desktop to open the app in unless `desktop` says not.
const runMain = async (
  args: ReadonlyArray<string>,
  data: string,
  start?: Start,
  desktop = true,
) => {
  vi.stubEnv("ARROXY_DATA", data);
  const printed: Array<string> = [];
  const standard: Array<string> = [];
  const keep = (s: unknown) => (printed.push(String(s)), true);
  const out = vi.spyOn(process.stdout, "write").mockImplementation((s) => {
    standard.push(String(s));
    return keep(s);
  });
  const err = vi.spyOn(process.stderr, "write").mockImplementation(keep);
  // effect/cli prints help and the version through console.log, and a
  // mistyped command's errors through console.error.
  const log = vi.spyOn(console, "log").mockImplementation((s) => {
    standard.push(`${s}\n`);
    return void keep(`${s}\n`);
  });
  const error = vi.spyOn(console, "error").mockImplementation((s) => void keep(`${s}\n`));
  try {
    const exit = await Effect.runPromiseExit(program(args, start, () => desktop));
    return { code: exitCode(exit), printed: printed.join(""), standard: standard.join("") };
  } finally {
    out.mockRestore();
    err.mockRestore();
    log.mockRestore();
    error.mockRestore();
  }
};

// A desktop host starts its servers without a terminal's PATH or
// variables, so the entry names the command by its path and the data
// folder this run reached.
it("arroxy mcp --help shows the host entry that runs the arroxy command this run was started by, by its path, with the data folder ARROXY_DATA set, and that write can run unasked while delete asks", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  const shim = path.join(data, "arroxy");
  fs.writeFileSync(shim, "");
  vi.stubEnv("ARROXY_COMMAND", shim);
  const r = await runMain(["mcp", "--help"], data);
  const config = /\{[\s\S]*\n\}/.exec(r.standard)?.[0];
  expect({
    code: r.code,
    config: JSON.parse(config ?? "null"),
    permissions: r.standard.includes("write run without asking and keep delete asking"),
  }).toEqual({
    code: 0,
    config: {
      mcpServers: { arroxy: { command: shim, args: ["mcp"], env: { ARROXY_DATA: data } } },
    },
    permissions: true,
  });
  fs.rmSync(data, { recursive: true, force: true });
});

// The README and the site tell a coding agent to run it, which may be
// before the app has ever started a core.
it("arroxy agents prompt, with no core running, prints the Agents screen's Copy prompt for the arroxy command this run was started by, with the data folder ARROXY_DATA set", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  const shim = path.join(data, "arroxy");
  fs.writeFileSync(shim, "");
  vi.stubEnv("ARROXY_COMMAND", shim);
  const r = await runMain(["agents", "prompt"], data);
  expect({ code: r.code, printed: r.printed }).toEqual({
    code: 0,
    printed: `${hostPrompt({ _tag: "runs", command: shim, args: ["mcp"], env: { ARROXY_DATA: data } })}\n`,
  });
  fs.rmSync(data, { recursive: true, force: true });
});

// A host starts `arroxy mcp` with its stdin a pipe, where a mistyped flag
// must not start serving MCP to whatever is on the other end.
it("arroxy mcp refuses an argument it doesn't take, as a mistyped flag, instead of serving MCP, and ends with the command that shows its help", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  const r = await runMain(["mcp", "--hlep"], data);
  expect({
    code: r.code,
    says: r.printed.includes("arroxy mcp takes no arguments") && r.printed.includes("--hlep"),
    ends: r.printed.trimEnd().endsWith("Everything it takes: arroxy mcp --help"),
  }).toEqual({ code: 2, says: true, ends: true });
  fs.rmSync(data, { recursive: true, force: true });
});

it("daemon stop gives up on a core that never answers after one handshake's wait, connecting once, says it doesn't answer and exits 4", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(data)}` : path.join(data, "s");
  // A hung core: it takes the connection and never sends its proof.
  let connections = 0;
  const silent = net.createServer(() => void connections++);
  await new Promise<void>((r) => silent.listen(endpoint, r));
  // Hand-written, as the daemon writes it (`writeDiscovery`).
  const discovery = { format: 1, endpoint, pid: 1, pidStartedAt: "0", startId: "s", token: "t" };
  fs.writeFileSync(path.join(data, "discovery.json"), JSON.stringify(discovery));
  vi.stubEnv("ARROXY_DATA", data);
  // The shipped wait, whatever the run's environment asks for.
  vi.stubEnv("ARROXY_TEST_HANDSHAKE_SECONDS", "");
  const printed: Array<string> = [];
  vi.spyOn(process.stderr, "write").mockImplementation((s) => (printed.push(String(s)), true));
  try {
    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const stopping = yield* Effect.forkChild(Effect.exit(program(["daemon", "stop"])), {
          startImmediately: true,
        });
        yield* TestClock.adjust(`${HANDSHAKE_SECONDS} seconds`);
        return yield* Fiber.join(stopping);
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(exitCode(exit)).toBe(4);
    expect(connections).toBe(1);
    expect(printed.join("")).toContain("The core is running but stopped answering");
  } finally {
    silent.close();
    fs.rmSync(data, { recursive: true, force: true });
  }
});

it("daemon stop shows what stopping cuts short, and where it can't ask, stops only with --yes", async () => {
  // Hand-written, modeled on the queue's record (records.ts): one
  // `ifStopped` entry of codes.ts' catalog.
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    message: "Downloading",
    ifStopped: [
      {
        code: "running",
        params: { count: 2 },
        message: "Two downloads stop for now",
        onUpdate: true,
      },
    ],
  };
  const core = await fakeCore({ answer: () => queue });
  const asked = await runMain(["daemon", "stop", "--no-input"], core.dir);
  expect(asked.code).toBe(2);
  expect(asked.printed).toContain("2 downloads stop and resume at the next start");
  expect(core.outcomes).not.toContain("stop");
  const stopped = await runMain(["daemon", "stop", "--yes"], core.dir);
  expect(stopped.code).toBe(0);
  expect(core.outcomes).toContain("stop");
});

it("daemon stop and force-stop with no core running say none runs, and exit 0", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const verb of ["stop", "force-stop"]) {
    const r = await runMain(["--json", "daemon", verb], dir);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.printed)).toEqual({ type: "status", value: { code: "none_running" } });
  }
});

it("each example in the help is a command whose flags and values the core's commands take", async () => {
  const view = viewOnce();
  // Each command's help is read once, however many examples run it.
  const read = new Map<string, Awaited<ReturnType<typeof helpOf>>>();
  const help = async (path: ReadonlyArray<string>) => {
    const key = path.join(" ");
    const r = read.get(key) ?? (await helpOf([...path, "--help"], view));
    read.set(key, r);
    expect(r.code).toBe(0);
    return r.printed;
  };
  const examples = async (path: ReadonlyArray<string>) =>
    ((await help(path)).split("EXAMPLES")[1] ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("arroxy "));
  const shown = [...(await examples([])), ...(await examples(["add"]))];
  expect(shown.length).toBeGreaterThan(0);
  const wrong: Array<string> = [];
  for (const example of shown) {
    const words = example.split(" ").slice(1);
    const end = words.findIndex((w) => w.startsWith("-") || w.startsWith("<"));
    const flags = (await help(words.slice(0, end === -1 ? words.length : end))).split("\n");
    words.forEach((w, i) => {
      if (!w.startsWith("--")) return;
      const line = flags.find((l) => l.trim().startsWith(`${w} `));
      if (line === undefined) return void wrong.push(`${example}: no ${w}`);
      // A value from a flag's listed choices must be one of them.
      const value = words[i + 1];
      const listed = /\(([^)]*)\)\s*$/.exec(line)?.[1]?.split(", ");
      if (value !== undefined && !/^[<\d-]/.test(value) && listed?.includes(value) === false)
        wrong.push(`${example}: ${w} takes no ${value}`);
    });
  }
  expect(wrong).toEqual([]);
});

// zsh, macOS's default shell, refuses an unquoted `?` or `*` with "no matches
// found" before Arroxy runs, and bash ends a command at `&` or `;`.  Command
// Prompt hands a program its line as typed, and the program groups words
// only by double quotes (Microsoft's "Parsing C command-line arguments"), so
// `'https://…'` reaches Arroxy quotes and all.  Inside double quotes a shell
// still reads some characters: `$`, a backtick, `!` or `\` in bash or zsh, `$`
// or a backtick in PowerShell, `%` in Command Prompt.
it("each example in the help runs as pasted in zsh, bash and Command Prompt: a link with ? or & in it is in double quotes", async () => {
  const view = viewOnce();
  const examples = async (path: ReadonlyArray<string>) => {
    const r = await helpOf([...path, "--help"], view);
    expect(r.code).toBe(0);
    return (r.printed.split("EXAMPLES")[1] ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("arroxy "));
  };
  const shown = [...(await examples([])), ...(await examples(["add"]))];
  expect(shown.some((e) => e.includes("https://"))).toBe(true);
  // What stays outside double quotes, placeholders such as <link> aside.
  const bare = (example: string) =>
    example
      .replace(/"[^"]*"/g, "")
      .split(" ")
      .filter((w) => !/^<[^>]*>$/.test(w))
      .join(" ");
  expect(shown.filter((e) => /[?*[\]&;|()']/.test(bare(e)))).toEqual([]);
  const quoted = (example: string) => (example.match(/"[^"]*"/g) ?? []).join(" ");
  expect(shown.filter((e) => /[$`!%\\]/.test(quoted(e)))).toEqual([]);
});

it("the help offers only flags that act and commands that exist: no library --wizard or --log-level, task's verbs as its commands, and a list's actions as a list's", async () => {
  const view = viewOnce();
  const top = await helpOf(["--help"], view);
  expect(top.code).toBe(0);
  expect(top.printed).not.toMatch(/--wizard|--log-level/);
  // Each verb the task line names before "act on them" is a task command.
  const line = top.printed.split("\n").find((l) => l.trim().startsWith("task "))!;
  const verbs = line
    .split(":")[1]!
    .split(/ and act on them/)[0]!
    .split(/,| and /)
    .map((v) => v.trim().split(" ")[0]!)
    .filter((v) => v !== "");
  expect(verbs.length).toBeGreaterThan(1);
  const task = await helpOf(["task", "--help"], view);
  const commands = (task.printed.split("SUBCOMMANDS")[1] ?? "")
    .split("\n")
    .map((l) => l.trim().split(" ")[0]);
  for (const verb of verbs) expect(commands).toContain(verb);
  const request = (await helpOf(["request", "--help"], view)).printed;
  for (const [verb, label] of [
    ["download-list", "Download the list"],
    ["download-list-paused", "Add the list without starting"],
    ["choose-list", "Open the list"],
  ])
    expect(request).toMatch(new RegExp(`\\n\\s+${verb}\\s+${label}\\n`));
  // A flag the help no longer lists is refused as any unknown flag.
  expect((await helpOf(["--wizard", "task", "list"], view)).code).toBe(2);
});

// Help has no record, so an action's message there fills no `{path}` or
// `{output}`, and a flag the schema gives no words to says nothing.
it("no command's help labels an action with a record's unfilled path, output, container, manager, kind, languages or label, or with words that say nothing without the record, such as a bare Tick, Dismiss, Not now, Test again or Undo, and each list or watch flag says what it takes", async () => {
  const view = viewOnce();
  const top = (await helpOf(["--help"], view)).printed;
  const nouns = (top.split("SUBCOMMANDS")[1] ?? "")
    .split("EXAMPLES")[0]!
    .split("\n")
    .map((l) => l.trim().split(" ")[0]!)
    .filter((n) => n !== "");
  const unfilled =
    /\bthe (path|output|container|manager|label)\b|\b(as|in) the (kind|languages)( instead)?$|^(Tick|Untick|Settings|Accept|Discard|Dismiss|Not now|Keep them on|Don't allow|Test again|Clear|Undo|Show the setting to change)$/;
  const wrong: Array<string> = [];
  for (const noun of nouns) {
    const help = (await helpOf([noun, "--help"], view)).printed;
    // Every group's commands, those only a notice offers too.
    const lines = (help.split("SUBCOMMANDS")[1] ?? "")
      .split(/\n[A-Z]{3,}\b/)[0]!
      .split("\n")
      .filter((l) => l.startsWith("  "));
    for (const l of lines) {
      const [verb, ...label] = l.trim().split(/\s+/);
      if (verb !== undefined && unfilled.test(label.join(" ")))
        wrong.push(`${noun} ${verb}: ${label.join(" ")}`);
      // One record, such as the queue, is followed as one.
      if (verb === "watch" && noun === "queue" && label.join(" ").startsWith("Follow them"))
        wrong.push(`${noun} ${verb}: ${label.join(" ")}`);
    }
    for (const verb of ["list", "watch"].filter((v) =>
      lines.some((l) => l.trim().startsWith(`${v} `)),
    )) {
      const flags = ((await helpOf([noun, verb, "--help"], view)).printed.split("FLAGS")[1] ?? "")
        .split("GLOBAL FLAGS")[0]!
        .split("\n")
        .filter((l) => l.trim().startsWith("--"));
      for (const f of flags)
        if (f.trim().split(/\s{2,}/).length < 2) wrong.push(`${noun} ${verb}: ${f.trim()}`);
    }
  }
  expect(wrong).toEqual([]);
});

// The core's own notices offer what no queue command does (codes.ts,
// `actionOn`'s `queue_notice`), so a newcomer reading the queue's help
// tells the queue's own commands from a notice's.
it("queue's help lists what only its notices offer apart from its own commands, under where to find those notices, and an action both offer once, among its own", async () => {
  const view = viewOnce();
  const help = (await helpOf(["queue", "--help"], view)).printed;
  const [own, notices] = (help.split("SUBCOMMANDS")[1] ?? "").split(
    "\nFrom the queue's notices (arroxy queue show lists those it has):\n",
  );
  const verbs = (text: string | undefined) =>
    (text ?? "")
      .split("\n")
      .filter((l) => l.startsWith("  "))
      .map((l) => l.trim().split(" ")[0]);
  expect(verbs(own)).toEqual(
    expect.arrayContaining(["show", "pause-downloads", "retry", "update", "release-notes"]),
  );
  expect(verbs(notices)).toEqual(
    expect.arrayContaining([
      "dismiss",
      "not-now",
      "star-on-github",
      "preview-import",
      "retry-tool",
    ]),
  );
  expect(verbs(own)).not.toEqual(expect.arrayContaining(["dismiss"]));
  expect(verbs(own)).not.toEqual(expect.arrayContaining(["star-on-github"]));
  expect(verbs(notices)).not.toEqual(expect.arrayContaining(["update"]));
  expect(verbs(notices)).not.toEqual(expect.arrayContaining(["release-notes"]));
});

// The CLI's commands are built from the core's schema, so the served
// contract decides them (served.ts, which leaves out each setting and
// action of an off area too).
it("on a core that turns areas off, the CLI has no command for what they own, which it has on a core with them on", async () => {
  const on = viewOnce();
  const every = Object.keys(areaParts) as ReadonlyArray<Area>;
  const released = readSchema(served(every));
  const help = async (view: typeof on, ...of: ReadonlyArray<string>) => {
    const r = await helpOf([...of, "--help"], view);
    expect(r.code).toBe(0);
    return r.printed;
  };
  const commands = async (view: typeof on) =>
    ((await help(view)).split("SUBCOMMANDS")[1] ?? "")
      .split("EXAMPLES")[0]!
      .split("\n")
      .map((l) => l.trim().split(" ")[0]);
  const owned = ["passage", "site-page", "site-page-row", "site-comment", "search-suggestions"];
  expect(await commands(on)).toEqual(expect.arrayContaining(owned));
  const off = await commands(released);
  for (const name of owned) expect(off).not.toContain(name);
  // A whole run asks the core that runs for its commands.
  const core = await fakeCore({ answer: () => served(every) });
  const whole = await runMain(["--help"], core.dir);
  expect(whole.printed).toMatch(/\n\s+task\s/);
  expect(whole.printed).not.toMatch(/\n\s+passage\s/);
  // Nor a flag, a value or a verb of transcripts, or an example of one.
  for (const of of [[], ["add"], ["result"], ["task"], ["defaults", "set"]]) {
    expect(await help(released, ...of), of.join(" ")).not.toMatch(
      /transcript|drop-extra|--search|--names\s|songs\.txt|top result/i,
    );
  }
  expect(await help(on, "add")).toMatch(/--search[^]*--names/);
  expect(await help(on, "add")).toMatch(/--extras\.transcript/);
  expect(await help(on, "result")).toMatch(/get-transcript/);
  expect(await help(on, "task")).toMatch(/drop-extra/);
});

// Gentle (a level, or `custom` with a factor) and the route
// (`direct`, or `proxy` with a URL) took only `--set value=<JSON>`; and
// `setting set tools.yt-dlp <path>` refused the path typed after the key.
it("a setting whose value is a word or a tagged value takes the word, or the tagged value's fields alone: Gentle's level or factor, the route direct, through a proxy or like this computer; and the value typed after the key as --value takes it, but not both", async () => {
  const core = await fakeCore({ answer: () => servedOnce() });
  const flags = async (key: string) => {
    const r = await runMain(["setting", "set", key, "--help"], core.dir);
    expect(r.code).toBe(0);
    return r.printed.split("\n").filter((l) => l.trim().startsWith("--"));
  };
  const gentle = await flags("gentle");
  expect(gentle.find((l) => l.trim().startsWith("--value "))).toMatch(
    /\(off, balanced, careful, custom\)\s*$/,
  );
  expect(gentle.some((l) => l.includes("--value-factor"))).toBe(true);
  const route = await flags("route");
  expect(route.find((l) => l.trim().startsWith("--value "))).toMatch(
    /\(direct, proxy, system\)\s*$/,
  );
  expect(route.some((l) => l.includes("--value-url"))).toBe(true);
  // Hand-written, modeled on get's answer for a setting (records.ts).
  const sent = async (key: string, ...args: ReadonlyArray<string>) => {
    const record = {
      _tag: "setting",
      ref: { _tag: "setting", key },
      revision: "1",
      message: "m",
      notices: [],
      actions: [],
    };
    const r = await run(["setting", "set", key, ...args], (m) => (m === "get" ? record : changed));
    expect(r.code).toBe(0);
    expect(r.calls.map((c) => c.method)).toEqual(["get", "edit", "get"]);
    return (r.calls[1]!.payload as { batch: [{ patch: unknown }] }).batch[0].patch;
  };
  expect(await sent("gentle", "--value", "careful")).toEqual({ value: "careful" });
  expect(await sent("gentle", "--value-factor", "2.5")).toEqual({
    value: { _tag: "custom", factor: 2.5 },
  });
  expect(await sent("route", "--value", "direct")).toEqual({ value: { _tag: "direct" } });
  expect(await sent("route", "--value", "system")).toEqual({ value: { _tag: "system" } });
  expect(await sent("route", "--value-url", "http://127.0.0.1:8080")).toEqual({
    value: { _tag: "proxy", url: "http://127.0.0.1:8080" },
  });
  // After the key, as `git config` takes a value.
  expect(await sent("tools.yt-dlp", "/opt/homebrew/bin/yt-dlp")).toEqual({
    value: "/opt/homebrew/bin/yt-dlp",
  });
  expect(await sent("gentle", "careful")).toEqual({ value: "careful" });
  expect(await sent("route", "direct")).toEqual({ value: { _tag: "direct" } });
  expect(await sent("remove_done", "true")).toEqual({ value: true });
  expect(await sent("connections", "null")).toEqual({ value: null });
  for (const given of [
    ["--value", "off"],
    ["--set", 'value="off"'],
  ]) {
    const twice = await run(["setting", "set", "gentle", "careful", ...given], () => ({}));
    expect([twice.code, twice.calls]).toEqual([2, []]);
    expect(twice.printed).toContain("gentle: give its value once, after the key or as --value");
  }
});

// Bug: `setting show` of a setting left unset printed no value: neither
// the one Arroxy ships nor that it ships none.
// Hand-written, modeled on get's answer for a setting (records.ts): no
// value of the user's, `shipped` where Arroxy ships one and `unset` where
// that doesn't say what unset means (settings.ts: gentle ships a value, the
// speed limit none, usage reports ship off unanswered).
const unsetSetting = (key: string, shipped?: unknown, means?: string) => ({
  _tag: "setting",
  ref: { _tag: "setting", key },
  revision: "0",
  message: "m",
  notices: [],
  actions: [],
  spec: {},
  ...(shipped === undefined ? {} : { shipped }),
  ...(means === undefined ? {} : { unset: means }),
  userSet: false,
});

it("setting show of the route says how this computer goes out, which its system value follows, and how to use a proxy set by a script", async () => {
  const show = async (computer: unknown) =>
    (
      await run(["setting", "show", "route"], () => ({
        ...unsetSetting("route", { _tag: "system" }),
        computer,
      }))
    ).printed;
  expect(await show({ _tag: "proxy", url: "http://127.0.0.1:7890" })).toContain(
    "\n  this computer: through its proxy http://127.0.0.1:7890\n",
  );
  expect(await show({ _tag: "direct" })).toContain("\n  this computer: directly, with no proxy\n");
  expect(await show({ _tag: "script" })).toContain(
    "\n  this computer: directly: its proxy is set by a script Arroxy can't follow; to use it, run arroxy setting set route --value-url <address>\n",
  );
});

// `setting show sign_in_use` said `needed` where Settings says it in words, the
// speed limit `1000000` where it says 1 MB/s, and `setting list` no values.
it("setting show and setting list say a value in Settings' words, beside what --value takes, the user's and what Arroxy ships alike, sign-ins and the connection included", async () => {
  const own = (key: string, value: unknown) => ({
    ...unsetSetting(key),
    spec: { value },
    userSet: true,
  });
  const show = async (record: Obj) =>
    (await run(["setting", "show", String((record["ref"] as Obj)["key"])], () => record)).printed;
  expect(await show(own("sign_in_use", "better"))).toContain(
    "\n  value: Also for a better file (better)\n",
  );
  expect(await show(unsetSetting("sign_in_use", "needed"))).toContain(
    "\n  value: Only when a site requires it (needed), what Arroxy ships\n",
  );
  // In MB/s, the unit Settings' field takes, however small.
  expect(await show(own("speed_limit", 1_500_000))).toContain("\n  value: 1.5 MB/s (1500000)\n");
  expect(await show(own("speed_limit", 500_000))).toContain("\n  value: 0.5 MB/s (500000)\n");
  expect(await show(own("remove_done", true))).toContain("\n  value: On (true)\n");
  // Where sign-ins come from, when they are used and how Arroxy connects, as Settings words each.
  expect(await show(unsetSetting("sign_in_mode", "auto"))).toContain(
    "\n  value: Whichever works (auto), what Arroxy ships\n",
  );
  expect(await show(own("route", { _tag: "proxy", url: "http://proxy.test:8080" }))).toContain(
    "\n  value: Through the proxy http://proxy.test:8080 (proxy; url http://proxy.test:8080)\n",
  );
  // A pause as its flag takes it, where a bare number is seconds, beside plain numbers.
  expect(await show(own("other_sites", { atOnce: 2, pause: 5000 }))).toContain(
    "\n  value: at-once 2; pause 0:05\n",
  );
  // A value Settings shows as it is stays as --value takes it.
  expect(await show(own("connections", 4))).toContain("\n  value: 4\n");
  // Hand-written, modeled on FindPage (calls.ts) of settings: each row its value.
  const listed = await run(["setting", "list"], () => ({
    _tag: "records",
    records: [
      own("speed_limit", 1_000_000),
      unsetSetting("sign_in_use", "needed"),
      unsetSetting("slots.network", undefined, "automatic"),
    ],
  }));
  expect(listed.printed).toContain(
    [
      "speed_limit  Speed limit: 1 MB/s (1000000)",
      "  For all downloads together: one alone can use all of it. Updates of Arroxy and its tools aren't limited.",
      "sign_in_use  Use your sign-in: Only when a site requires it (needed), what Arroxy ships",
      "slots.network  Downloads at once: Automatic",
    ].join("\n"),
  );
});

// Under a German locale `setting show` and `setting list` said `value:` and
// "what Arroxy ships" in English beside German names and values.
it("setting show and setting list say a setting's value line in the terminal's language: its label, what Arroxy ships, not set and a value never shown", async () => {
  germanEverywhere();
  const shown = await run(["setting", "show", "usage_reports"], () =>
    unsetSetting("usage_reports", true),
  );
  expect(shown.printed).toContain("\n  Wert: An (true), Voreinstellung von Arroxy\n");
  const listed = await run(["setting", "list"], () => ({
    _tag: "records",
    records: [
      unsetSetting("usage_reports", true),
      unsetSetting("speed_limit"),
      { ...unsetSetting("site_key.tumblr"), userSet: true },
    ],
  }));
  expect(listed.printed).toContain(
    "usage_reports  Anonyme Nutzungsberichte senden: An (true), Voreinstellung von Arroxy\n",
  );
  expect(listed.printed).toMatch(/\nspeed_limit {2}[^\n]*: nicht festgelegt\n/);
  expect(listed.printed).toMatch(
    /\nsite_key\.tumblr {2}[^\n]*: festgelegt \(Ihr eigener Wert, nicht angezeigt\)\n/,
  );
});

// `setting show usage_reports` and `setting list` named usage reports only
// by the switch's label, never what they send, which Settings says under it.
it("setting show and setting list print under a setting the line Settings shows under it, the one that says nothing is sent while usage reports wait for an answer, and none where this computer can't apply the setting", async () => {
  // Settings' line under the usage reports switch (the window's catalog).
  const sends =
    "Arroxy sends its version, how and when it was installed, your system and language, how often downloads worked on each site, why some failed and whether you were signed in, whether YouTube asked for an anti-bot code and got one, and how setting up its tools went. It also sends how you use it, by name only: the features and buttons you used (command line and agent apps too), whether you downloaded videos, sound, pictures or other files (and the type of those other files, such as ZIP or PDF, never their names), the settings you changed, and whether its requests, such as for a star on GitHub or for feedback, came up and got a yes. Our server also counts your country. The reports never hold your links, files, sign-ins or a setting's value.";
  const show = async (record: Obj) =>
    (await run(["setting", "show", "usage_reports"], () => record)).printed;
  expect(await show(unsetSetting("usage_reports", true))).toContain(
    `setting usage_reports: Send anonymous usage reports\n  ${sends}\n  value: On (true), what Arroxy ships\n`,
  );
  expect(await show(unsetSetting("usage_reports", false, "unanswered"))).toContain(
    `\n  Not answered yet, so nothing is sent. If you say yes, ${sends}\n`,
  );
  // Where a login can't start Arroxy, Settings says why instead (records.ts, `unsupported`).
  const login = (
    await run(["setting", "show", "start_at_login"], () => ({
      ...unsetSetting("start_at_login", false),
      unsupported: "checkout",
    }))
  ).printed;
  expect(login).toContain("can't apply here: Arroxy runs from its source code here");
  expect(login).not.toContain("menu bar");
  // Hand-written, modeled on FindPage (calls.ts) of settings.
  const listed = await run(["setting", "list"], () => ({
    _tag: "records",
    records: [unsetSetting("usage_reports", false, "unanswered"), unsetSetting("connections", 2)],
  }));
  expect(listed.printed).toContain(
    [
      "usage_reports  Send anonymous usage reports: Off (false), Not answered yet",
      `  Not answered yet, so nothing is sent. If you say yes, ${sends}`,
      "connections  Connections per file: 2 (what Arroxy ships)",
    ].join("\n"),
  );
});

// `task pause` printed "task <id>: changed", never what changed.
it("a change says under each record it changed what that record is now, as its list's row says it, a setting's value included, and under that each choice or field it changed, as show prints it; nothing where the core won't read it back, and --json prints the report alone, reading nothing back", async () => {
  // Hand-written, modeled on a task's record and on a setting's after setting set.
  const paused = { ...task7, message: "Tears of Steel: Paused" };
  const uses = {
    ...unsetSetting("sign_in_use", "needed"),
    spec: { value: "better" },
    userSet: true,
  };
  // A record's row in its list, after its ref.
  const row = async (noun: string, record: Obj) =>
    (await run([noun, "list"], () => ({ _tag: "records", records: [record] }))).printed
      .split("\n")[0]!
      .replace(/^\S+ {2}/, "");
  const task = await run(["task", "polish", "7"], (m) => (m === "get" ? paused : changed));
  expect(task.printed).toContain(`task 7: changed\n  now: ${await row("task", paused)}\n`);
  expect(await row("task", paused)).toContain("Tears of Steel");
  const setting = await run(["setting", "set", "sign_in_use", "--value", "better"], (m) =>
    m === "get"
      ? uses
      : { ...changed, results: [refReport({ _tag: "setting", key: "sign_in_use" }, "changed")] },
  );
  expect(setting.printed).toContain(
    `setting sign_in_use: changed\n  now: ${await row("setting", uses)}\n`,
  );
  expect(await row("setting", uses)).toContain("Also for a better file");
  // Your defaults and a sign-in say what they are now, which their headline doesn't.
  const general = { _tag: "defaults", libraryType: "general" };
  const defaults = (choices: Obj) => ({
    _tag: "defaults",
    ref: general,
    revision: "2",
    message: "Your defaults for the library type general",
    notices: [],
    actions: [],
    spec: { choices },
  });
  const setDefault = async (value: string, choices: Obj) =>
    (
      await run(["defaults", "set", "--quality.height", value], (m) =>
        m === "get"
          ? defaults(choices)
          : {
              ...changed,
              results: [
                refReport(general, "changed", { changed: [["choices", "quality.height"]] }),
              ],
            },
      )
    ).printed;
  expect(await setDefault("720", { "quality.height": 720 })).toMatch(
    /\n {2}now: [^\n]+\n {4}quality\.height: 720\n/,
  );
  expect(await setDefault("null", {})).toMatch(/\n {2}now: [^\n]+\n {4}quality\.height: not set\n/);
  const youtube = { _tag: "signin", site: "youtube" };
  const off = await run(["signin", "set", "youtube", "--mode", "off"], (m) =>
    m === "get"
      ? {
          _tag: "signin",
          ref: youtube,
          revision: "2",
          message: "Not signed in to YouTube",
          notices: [],
          actions: [],
          state: "none",
          spec: { mode: "off" },
        }
      : { ...changed, results: [refReport(youtube, "changed", { changed: [["mode"]] })] },
  );
  expect(off.printed).toMatch(/\n {2}now: [^\n]+\n {4}mode: off\n/);
  // Unset, its field is no longer in the spec: said not set, as a choice is.
  const unset = await run(["signin", "set", "youtube", "--mode", "null"], (m) =>
    m === "get"
      ? {
          _tag: "signin",
          ref: youtube,
          revision: "3",
          message: "Not signed in to YouTube",
          notices: [],
          actions: [],
          state: "none",
          spec: {},
        }
      : { ...changed, results: [refReport(youtube, "changed", { changed: [["mode"]] })] },
  );
  expect(unset.printed).toMatch(/\n {2}now: [^\n]+\n {4}mode: not set\n/);
  // A task's want and remake are what its headline says, never a field of its own.
  const remade = await run(["task", "polish", "7"], (m) =>
    m === "get"
      ? paused
      : {
          ...changed,
          results: [
            refReport({ _tag: "task", id: "7" }, "changed", { changed: [["want"], ["rework"]] }),
          ],
        },
  );
  expect(remade.printed).toBe(`task 7: changed\n  now: ${await row("task", paused)}\n`);
  // A record the core won't read back leaves the change as it went: no line, no failure.
  let gets = 0;
  const unread = await run(["task", "polish", "7"], (m) =>
    m !== "get"
      ? changed
      : gets++ === 0
        ? paused
        : new Refused({ refusal: { _tag: "not_built", message: "?" } }),
  );
  expect([unread.code, unread.printed]).toEqual([0, "task 7: changed\n"]);
  const json = await run(["--json", "task", "polish", "7"], (m) =>
    m === "get" ? paused : changed,
  );
  expect(json.calls.map((c) => c.method)).toEqual(["get", "edit"]);
  expect(json.printed).not.toContain("now:");
});

it("setting show of a value the user set shows it alone, a site's own key only as set, and device show a preference left unset as Arroxy ships it", async () => {
  // A value of the user's that Arroxy also ships, and a falsy one.
  const ownFalse = await run(["setting", "show", "remove_done"], () => ({
    ...unsetSetting("remove_done", false),
    spec: { value: false },
    userSet: true,
  }));
  expect(ownFalse.printed).toContain("\n  value: Off (false)\n");
  expect(ownFalse.printed).not.toContain("Arroxy ships");
  // A site's own key the user set: the core never sends it (records.ts),
  // so the record says only that it is set.
  const key = await run(["setting", "show", "site_key.tumblr"], () => ({
    ...unsetSetting("site_key.tumblr", undefined, "shared"),
    userSet: true,
  }));
  expect(key.printed).toContain("\n  value: set (yours, not shown)\n");
  // Hand-written, modeled on get's answer for a device (records.ts,
  // DeviceRecord): its zoom the user's, the rest Arroxy's shipped values.
  const device = await run(["device", "show", "d1"], () => ({
    _tag: "device",
    ref: { _tag: "device", id: "d1" },
    revision: "1",
    message: "This computer",
    notices: [],
    actions: [],
    spec: { name: "This computer", zoom: 125 },
    shipped: { zoom: 100, notifications: true, clipboardWatch: true },
    thisSession: true,
    paired: false,
  }));
  expect(device.printed).toContain("\n  zoom: 125\n");
  expect(device.printed).not.toContain("zoom: 100");
  expect(device.printed).toContain("\n  notifications: true (what Arroxy ships)\n");
  expect(device.printed).toContain("\n  clipboard-watch: true (what Arroxy ships)\n");
});

it("limits set takes a pause as a person types a time and changes only the limits it names, saying what they are now beside Arroxy's, and limits reset gives those back", async () => {
  // Hand-written, modeled on a site's `gate` record (records.ts).
  const ref = { _tag: "gate", site: "youtube" };
  const gate = {
    _tag: "gate",
    ref,
    revision: "1",
    message: "open",
    notices: [],
    actions: [],
    waiting: 0,
    atOnce: { used: 0, most: 2, own: 2 },
    pause: { most: 2000, own: 6000, over: true },
    hour: { used: 7, most: 0, own: 300, over: true },
    accounts: [],
    connections: [{ route: "direct", current: true, closedAccounts: [], lines: [] }],
  };
  const sent: Array<Obj> = [];
  const limits = (...args: ReadonlyArray<string>) =>
    run(["limits", ...args], (m, p) => {
      if (m === "get") return gate;
      sent.push(((p as Obj)["batch"] as ReadonlyArray<Obj>)[0]!);
      return { ...changed, results: [refReport(ref, "changed")] };
    });
  const { printed } = await limits("set", "youtube", "--pause", "1m30s", "--hour", "0");
  expect(printed).toContain("about 2 s between links; 7 looked up this hour");
  expect(printed).toContain(
    "Arroxy's: 2 at once, about 6 s between links, 300 links an hour. Yours ask for more",
  );
  await limits("set", "youtube", "--account", "a1", "--at-once", "1");
  await limits("reset", "youtube");
  expect(sent).toEqual([
    { ref, patch: { limits: { pause: 90_000, hour: 0 } } },
    { ref, patch: { account: "a1", limits: { atOnce: 1 } } },
    { ref, patch: { limits: null } },
  ]);
});

it("site-answer list prints each request to a site on a line: when, as whom and by what, then what it answered, until when and for which download, and says so where there are none", async () => {
  // Hand-written, modeled on records.ts, SiteAnswerRecord.
  const answer = (id: string, x: Obj) => ({
    _tag: "site_answer",
    ref: { _tag: "site_answer", site: "youtube", id },
    revision: "1",
    message: "m",
    notices: [],
    actions: [],
    at: "2026-07-01T12:00:00Z",
    route: "direct",
    ...x,
  });
  const page = (records: ReadonlyArray<Obj>) => () => ({ _tag: "records", records });
  const list = ["site-answer", "list", "--site", "youtube"];
  const { printed } = await run(
    list,
    page([
      answer("2", {
        answer: "slow_down",
        until: "2026-07-01T12:15:00Z",
        named: true,
        account: "a1",
        kind: "look_up",
        downloader: "yt-dlp",
        task: "t_1",
      }),
      answer("1", { answer: "served", account: "anonymous" }),
    ]),
  );
  expect(printed).toMatch(
    /link looked up, with your account, by yt-dlp: asked to slow down, until .+ as it said \(download t_1\)/,
  );
  expect(printed).toMatch(/video played or page opened, signed out: let in\n?/);
  expect((await run(list, page([]))).printed).toContain("No answers from youtube are kept yet");
});

it("limits show names the downloads whose turn at the site comes next, in their order, and how many wait after them", async () => {
  // Hand-written, modeled on a site's `gate` record and a task's (records.ts).
  const task = (id: string) => ({
    _tag: "task",
    ref: { _tag: "task", id },
    name: `Video ${id}`,
    actions: [],
    notices: [],
    steps: [],
    state: { _tag: "waiting" },
    message: "m",
  });
  const { printed } = await run(["limits", "show", "youtube"], (m, p) =>
    m === "get"
      ? {
          _tag: "gate",
          ref: { _tag: "gate", site: "youtube" },
          revision: "0",
          message: "open",
          notices: [],
          actions: [],
          waiting: 5000,
          atOnce: { used: 2, most: 2, own: 2 },
          pause: { most: 6000, own: 6000 },
          hour: { used: 7, most: 300, own: 300 },
          inLine: { count: 5000, first: ["t_b", "t_a", "t_c", "t_d", "t_e", "t_f"] },
          accounts: [],
          connections: [{ route: "direct", current: true, closedAccounts: [], lines: [] }],
        }
      : {
          _tag: "records",
          // As the core orders tasks, not the line.
          records: (
            ((p as Obj)["of"] as Obj)["where"] as { readonly ids: ReadonlyArray<string> }
          ).ids
            .toSorted()
            .map(task),
        },
  );
  expect(printed).toMatch(/Next in line:\n +1\. Video t_b.*\n +2\. Video t_a.*\n +3\. Video t_c/);
  expect(printed).toContain("and 4,995 more");
});

// A tagged value printed as JSON, such as `value: {"_tag":"custom","factor":2.5}`.
it("shows a word or tagged value in the words its flags take, its tag then each field by its flag's name, in a record's lines and a change list alike", async () => {
  // Hand-written, modeled on get's answer for a setting (records.ts) and
  // the contract's values (values.ts: Gentle, Route, SoundTracks, SeedLimit).
  const setting = (key: string, value: unknown) => ({
    _tag: "setting",
    ref: { _tag: "setting", key },
    revision: "1",
    message: "m",
    notices: [],
    actions: [],
    spec: { value },
    userSet: true,
  });
  const show = async (key: string, value: unknown) =>
    (await run(["setting", "show", key], () => setting(key, value))).printed;
  expect(await show("gentle", { _tag: "custom", factor: 2.5 })).toContain(
    "\n  value: custom; factor 2.5\n",
  );
  expect(await show("sign_in_use", "better")).toContain(
    "\n  value: Also for a better file (better)\n",
  );
  expect(await show("route", { _tag: "proxy", url: "http://127.0.0.1:8080" })).toContain(
    "\n  value: Through the proxy http://127.0.0.1:8080 (proxy; url http://127.0.0.1:8080)\n",
  );
  expect(await show("route", { _tag: "direct" })).toContain("\n  value: Directly (direct)\n");
  // Hand-written, beyond the contract's values: a field named in camelCase
  // goes by its flag's name; what the words would leave unclear, a value
  // nested deeper, an empty one or a piece holding the separator, is JSON.
  for (const [value, line] of [
    [{ _tag: "proxy", noProxy: ["a.test"] }, "proxy; no-proxy a.test"],
    [{ _tag: "proxy", auth: { user: "u" } }, 'proxy; auth {"user":"u"}'],
    [[], "[]"],
    [{}, "{}"],
    [["a, b", "c"], '["a, b","c"]'],
    [{ _tag: "proxy", url: "x; y" }, '{"_tag":"proxy","url":"x; y"}'],
  ] as const)
    // A setting Settings shows in no words of its own, so the value shows as typed.
    expect(await show("encoders", value)).toContain(`\n  value: ${line}\n`);
  const task = await run(["task", "show", "7"], () => ({
    ...task7,
    spec: {
      choices: {
        soundTracks: { _tag: "selected", languages: ["en", "de"] },
        seedLimit: { _tag: "ratio", ratio: 1.5 },
      },
    },
    profileActions: [
      {
        code: "save_as_profile",
        message: "Save as new profile",
        call: { _tag: "edit", batch: [{ ref: { _tag: "profile" }, patch: { name: "Mine" } }] },
        changes: [
          {
            choice: "seedLimit",
            before: { value: { _tag: "ratio", ratio: 2 }, source: "set" },
            after: { _tag: "ratio", ratio: 1.5 },
          },
        ],
      },
    ],
  }));
  expect(task.printed).toContain("\n    sound-tracks: selected; languages en, de\n");
  expect(task.printed).toContain("\n    seed-limit: ratio; ratio 1.5\n");
  expect(task.printed).toContain("seed-limit: ratio; ratio 2 (yours) -> ratio; ratio 1.5");
  expect(task.printed).not.toContain("_tag");
});

// While the core doesn't know yet what a setting offers, as the browser
// profiles before its first look ends, no actions don't mean none.
it("shows this computer's encoders under the encoders setting, each by name with its card's test, which way its scale runs, Arroxy's numbers and yours, Test again, Restore and how to change one, and the cards' tests under encoder", async () => {
  // Hand-written, modeled on the queue's record (records.ts, EncoderRow,
  // as front.ts lists them with media.ts's numbers): the processor's three
  // and an Apple graphics card that failed Arroxy's test, with the card's
  // Test again and Restore for the row the user changed.
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    revision: "4",
    message: "Idle",
    notices: [],
    tools: [],
    encoders: [
      {
        encoder: "libx264",
        codec: "h264",
        on: "cpu",
        test: "passed",
        quality: { higher: 18, auto: 22, smaller: 26 },
        speed: { faster: "fast", auto: "medium", slower: "slow" },
      },
      {
        encoder: "libx265",
        codec: "hevc",
        on: "cpu",
        test: "passed",
        quality: { higher: 20, auto: 24, smaller: 28 },
        speed: { faster: "fast", auto: "medium", slower: "slow" },
      },
      {
        encoder: "h264_videotoolbox",
        codec: "h264",
        on: "gpu",
        test: "failed",
        higherIsBetter: true,
        quality: { higher: 70, auto: 62, smaller: 50 },
      },
    ],
    actions: [
      {
        code: "test_encoder",
        params: { encoder: "h264_videotoolbox" },
        message: "Test again",
        call: {
          _tag: "edit",
          batch: [
            { ref: { _tag: "queue" }, patch: { testEncoder: "h264_videotoolbox" }, revision: "4" },
          ],
        },
      },
      {
        code: "restore_encoder",
        params: { encoder: "libx264" },
        message: "Restore Arroxy's numbers",
        call: {
          _tag: "edit",
          batch: [{ ref: { _tag: "queue" }, patch: { restoreEncoder: "libx264" } }],
        },
      },
    ],
  };
  // Hand-written, modeled on get's answer for a setting (records.ts).
  const setting = (key: string, value: unknown) => ({
    _tag: "setting",
    ref: { _tag: "setting", key },
    revision: "1",
    message: "m",
    notices: [],
    actions: [],
    userSet: true,
    spec: { value },
  });
  const own = [{ encoder: "libx264", quality: { higher: 16 }, speed: { faster: "veryfast" } }];
  const shown = async (key: string, value: unknown) =>
    (
      await run(["setting", "show", key], (_, payload) =>
        (payload["ref"] as Obj)["_tag"] === "queue" ? queue : setting(key, value),
      )
    ).printed;
  const table = await shown("encoders", own);
  expect(table).toContain(
    [
      "  Processor, H.264 (x264)",
      "    a lower number is a better picture and a larger file",
      "    conversion quality: higher 16 (yours; Arroxy's 18), auto 22, smaller 26",
      "    conversion speed: faster veryfast (yours; Arroxy's fast), auto medium, slower slow",
      "    Restore Arroxy's numbers: arroxy queue restore-encoder",
      "  Processor, H.265 (x265)",
      "    a lower number is a better picture and a larger file",
      "    conversion quality: higher 20, auto 24, smaller 28",
      "    conversion speed: faster fast, auto medium, slower slow",
      "  Apple graphics card, H.264: failed Arroxy's test, so the processor converts",
      "    a higher number is a better picture and a larger file",
      "    conversion quality: higher 70, auto 62, smaller 50",
      "    Test again: arroxy queue test-encoder",
      `  change a number: ${commandLine(["arroxy", "setting", "set", "encoders", "--set", `value=${jsonWord(own)}`])}`,
      "    your numbers as they are now: change one or add more; an encoder or a word left out takes Arroxy's",
      "    encoders as --set names them, in the order above: libx264, libx265, h264_videotoolbox",
    ].join("\n"),
  );
  expect(table).not.toContain("value:");
  // With none of the user's own, the change is an example.
  expect(await shown("encoders", undefined)).toContain(
    `  change a number: ${commandLine(["arroxy", "setting", "set", "encoders", "--set", `value=${jsonWord([{ encoder: "libx264", quality: { auto: 22 } }])}`])}\n    an example: your numbers replace all you set before; an encoder or a word left out takes Arroxy's`,
  );
  // The encoder left unset says what Arroxy ships above the cards, as any setting does.
  const unset = await run(["setting", "show", "encoder"], (_, payload) =>
    (payload["ref"] as Obj)["_tag"] === "queue"
      ? queue
      : { ...setting("encoder", undefined), spec: {}, userSet: false, shipped: "auto" },
  );
  expect(unset.printed).toContain(
    "\n  value: Automatic (auto), what Arroxy ships\n  graphics cards:\n",
  );
  expect(await shown("encoder", "auto")).toContain(
    [
      "  value: Automatic (auto)",
      "  graphics cards:",
      "    Apple graphics card, H.264: failed Arroxy's test, so the processor converts",
      "  each encoder's numbers: arroxy setting show encoders",
    ].join("\n"),
  );
});

// Release 1's core builds links alone: add and plan take a link, and a file on disk, which the
// core refuses at its input, is named as the person typed it, among any links beside it.
it.each([["add"], ["plan"]])(
  "%s takes a link, says so in its help, and names the file it can't take",
  async (command) => {
    const logged: Array<string> = [];
    vi.spyOn(console, "log").mockImplementation((s) => void logged.push(String(s)));
    expect((await run([command, "--help"], () => ({}))).code).toBe(0);
    const help = logged.join("\n");
    expect(help).toMatch(/<link\.{0,3}>/);
    expect(help).not.toMatch(/or a file on the core's machine/);
    const refusedAt = (index: number) => () =>
      new Refused({
        refusal: {
          _tag: "not_built",
          message: "This core doesn't serve this yet",
          problems: [
            {
              path: command === "add" ? ["inputs", index] : ["of", "inputs", index],
              code: "file_not_built",
              message: "a file on your computer as an input",
            },
          ],
        },
      });
    const words = "Arroxy can't take a file from your computer yet; give it a link";
    // This very file exists, so it is typed as a file input, which the core refuses.
    const alone = await run([command, import.meta.filename], refusedAt(0));
    expect(alone.code).toBe(1);
    expect(alone.printed).toContain(`${import.meta.filename}: ${words}`);
    expect(alone.printed).not.toMatch(/inputs:|link:|not built yet/);
    expect(alone.printed.trim()).toBe(`${import.meta.filename}: ${words}`);
    // With links around it, the problem names the file by its place among them.
    const among = await run(
      [command, "https://example.com/a", import.meta.filename, "https://example.com/b"],
      refusedAt(1),
    );
    expect(among.code).toBe(1);
    expect(among.printed).toContain(`${import.meta.filename}: ${words}`);
    expect(among.printed).not.toContain("https://example.com/a:");
    expect(among.printed).not.toContain("link:");
    expect(among.printed).not.toContain("doesn't serve this");
    // Beside a problem that isn't the file's, the refusal's own sentence leads.
    const beside = await run(
      [command, import.meta.filename],
      () =>
        new Refused({
          refusal: {
            _tag: "not_built",
            message: "This core doesn't serve this yet",
            problems: [
              {
                path: command === "add" ? ["inputs", 0] : ["of", "inputs", 0],
                code: "file_not_built",
                message: "a file on your computer as an input",
              },
              { path: ["start"], code: "not_built", message: "subscriptions" },
            ],
          },
        }),
    );
    expect(beside.printed).toContain("This core doesn't serve this yet");
    expect(beside.printed).toContain(`${import.meta.filename}: ${words}`);
  },
);

it.each([
  // Links or --from: neither is required alone, so the command says so.
  [
    ["add"],
    [
      "Name a link to add, --search some words, --names a file of names, or --from a file of links",
      "Everything it takes: arroxy add --help",
    ],
  ],
  [
    ["tsak", "list"],
    ['arroxy has no command "tsak". Did you mean task?', "Everything it takes: arroxy --help"],
  ],
  [
    ["task", "pauze", "1"],
    [
      'arroxy task has no command "pauze". Did you mean pause?',
      "Everything it takes: arroxy task --help",
    ],
  ],
  [
    ["ite"],
    [
      'arroxy has no command "ite". Did you mean item or site?',
      "Everything it takes: arroxy --help",
    ],
  ],
  [["xyzzy"], ['arroxy has no command "xyzzy".', "Everything it takes: arroxy --help"]],
  [
    ["add", "--quality.heigth", "1080", "https://example.test/v"],
    [
      "arroxy add has no flag --quality.heigth. Did you mean --quality.height?",
      "Everything it takes: arroxy add --help",
    ],
  ],
  [
    ["add", "--qualty", "1080", "https://example.test/v"],
    ["arroxy add has no flag --qualty.", "Everything it takes: arroxy add --help"],
  ],
  // A flag that is the front of a group of flags, as --quality is of --quality.height and the
  // others, up to three of them, in the order the help lists them.
  [
    ["add", "--quality", "1080", "https://example.test/v"],
    [
      "arroxy add has no flag --quality. Did you mean --quality.height, --quality.frame-rate, or --quality.hdr?",
      "Everything it takes: arroxy add --help",
    ],
  ],
  // Or most of the name of one flag of it, up to the dash before its last word.
  [
    ["add", "--quality.frame", "30", "https://example.test/v"],
    [
      "arroxy add has no flag --quality.frame. Did you mean --quality.frame-rate?",
      "Everything it takes: arroxy add --help",
    ],
  ],
  // Typed before the command, where the flags are not add's: no hint of flags the command named doesn't have.
  [
    ["--quality", "add", "https://example.test/v"],
    ["arroxy has no flag --quality.", "Everything it takes: arroxy add --help"],
  ],
  // A flag the CLI doesn't have, typed with a value: the value is the flag's, not a command.
  [
    ["--log-level", "debug", "task", "list"],
    ["arroxy has no flag --log-level.", "Everything it takes: arroxy --help"],
  ],
  // A mistyped command after it is its own mistake, and said too.
  [
    ["--foo", "task", "lst"],
    [
      "arroxy has no flag --foo.",
      'arroxy task has no command "lst". Did you mean list?',
      "Everything it takes: arroxy task --help",
    ],
  ],
  // A command that parsed but lacks what names its record.
  [
    ["task", "show"],
    ["Name the task, as arroxy task list shows it", "Everything it takes: arroxy task show --help"],
  ],
  [
    ["answer"],
    [
      "Name the download to answer, or a request with --request <key>",
      "Everything it takes: arroxy answer --help",
    ],
  ],
  // The flags after a mistyped command are the command's, so only it is said.
  [
    ["setting", "set", "speedlimit", "--value", "1"],
    [
      'arroxy setting set has no command "speedlimit". Did you mean speed_limit?',
      "Everything it takes: arroxy setting set --help",
    ],
  ],
] as const)(
  "a mistyped command or flag prints its error on the first line, then only the command that shows the rest, and exits 2: %j",
  async (args, printed) => {
    const core = await fakeCore({ answer: () => servedOnce() });
    const r = await runMain(args, core.dir);
    expect(r.code).toBe(2);
    expect(r.printed.split("\n").filter((l) => l !== "")).toEqual(printed);
    expect(r.printed.startsWith("\n")).toBe(false);
  },
);

it("with --json, a mistyped command's error is in English whatever language the terminal asks for", async () => {
  const core = await fakeCore({ answer: () => servedOnce() });
  vi.stubEnv("LC_ALL", "es_ES.UTF-8");
  const r = await runMain(["xyzzy", "--json"], core.dir);
  expect(JSON.parse(r.standard)).toEqual({
    type: "error",
    value: { code: "usage", message: 'arroxy has no command "xyzzy".' },
  });
  const text = await runMain(["xyzzy"], core.dir);
  expect(text.printed).toContain('no tiene el comando "xyzzy"');
});

// Hand-written, modeled on PassageRecord and ResultRecord (records.ts).
const passage = (
  at: number,
  text: string,
  matches?: ReadonlyArray<{ from: number; to: number }>,
  result = "r_1",
) => ({
  _tag: "passage",
  ref: { _tag: "passage", result, at },
  revision: "0",
  message: "",
  notices: [],
  actions: [],
  result: { _tag: "result", id: result },
  at,
  end: at + 4000,
  text,
  ...(matches === undefined ? {} : { matches }),
});

it("lists a transcript's paragraphs each led by its time, a search's matches between asterisks, those that touch as one, under each result when a list spans several, and shows one paragraph from the ref the core names, its start a number", async () => {
  const listed = await run(["passage", "list", "--result", "r_1"], () => ({
    _tag: "records",
    records: [
      passage(1000, "Welcome to the workshop."),
      passage(60_000, "Measure twice, cut once.", [{ from: 0, to: 7 }]),
      passage(3_723_000, "Thanks for watching."),
    ],
  }));
  expect(listed.printed.trim().split("\n")).toEqual([
    "0:01  Welcome to the workshop.",
    "1:00  *Measure* twice, cut once.",
    "1:02:03  Thanks for watching.",
  ]);
  const two = await run(["passage", "list", "--result", "r_1", "--result", "r_2"], () => ({
    _tag: "records",
    records: [
      passage(2000, "Twice-measured", [
        { from: 0, to: 5 },
        { from: 5, to: 14 },
      ]),
      passage(1000, "Hello again.", undefined, "r_2"),
    ],
  }));
  expect(two.printed.trim().split("\n")).toEqual([
    "r_1",
    "  0:02  *Twice-measured*",
    "r_2",
    "  0:01  Hello again.",
  ]);
  const shown = await run(["passage", "show", "r_1/60000"], () =>
    passage(60_000, "Measure twice, cut once."),
  );
  expect(shown.calls[0]).toEqual({
    method: "get",
    payload: { ref: { _tag: "passage", result: "r_1", at: 60000 } },
  });
  expect(shown.printed.trim().split("\n")).toEqual([
    "passage r_1/60000:",
    "  1:00 to 1:04",
    "  Measure twice, cut once.",
  ]);
});

const resultWith = (more: Record<string, unknown>) => ({
  _tag: "result",
  ref: { _tag: "result", id: "r_1" },
  revision: "0",
  message: "Fixture subtitled",
  notices: [],
  actions: [],
  state: "present",
  transcripts: [],
  ...more,
});

it("transcript reads a download by its id: gets the text from the site when asked and there is none, waiting for it, prints each paragraph in the part and language asked for, and says why and how where there is none", async () => {
  let kept = false;
  const calls: Array<[string, Obj]> = [];
  const core = (method: string, payload: Obj): unknown => {
    calls.push([method, payload]);
    if (method === "edit") {
      kept = true;
      return {
        dryRun: false,
        results: [refReport({ _tag: "result", id: "r_1" }, "changed")],
        notices: [],
      };
    }
    if (method === "wait")
      return {
        settled: true,
        groups: [],
        onPerson: { count: 0, of: { _tag: "result", id: "r_1" }, tasks: [] },
      };
    if (method === "find")
      return { _tag: "records", records: [passage(600_000, "Measure twice, cut once.")] };
    if ((payload["ref"] as Obj)["_tag"] === "task")
      return { _tag: "task", result: { ref: { _tag: "result", id: "r_1" } } };
    return resultWith(
      kept
        ? {
            transcripts: ["en", "de"].map((language) => ({
              source: "uploaded",
              language,
              inSpokenLanguage: language === "en",
              made: "2026-12-24T10:00:00.000Z",
              current: language === "en",
              duration: 700_000,
            })),
          }
        : {
            transcriptChecked: { reason: "no_captions", at: "2026-12-24T10:00:00.000Z" },
            actions: [
              {
                code: "get_transcript",
                message: "Get the transcript",
                call: {
                  _tag: "edit",
                  batch: [{ ref: { _tag: "result", id: "r_1" }, patch: { transcript: "get" } }],
                },
              },
            ],
          },
    );
  };
  const none = await run(["transcript", "t_1"], core);
  expect(none.printed).toMatch(/the site has no captions/);
  expect(none.printed).toContain("arroxy transcript t_1 --get");
  expect(calls.some(([m]) => m === "edit")).toBe(false);

  const got = await run(
    ["transcript", "t_1", "--get", "--from", "10:00", "--language", "de-AT"],
    core,
  );
  expect(got.printed.trim()).toBe(
    "asking the site for its captions…\n10:00  Measure twice, cut once.",
  );
  expect(calls.filter(([m]) => m === "edit" || m === "wait")).toEqual([
    ["edit", { batch: [{ ref: { _tag: "result", id: "r_1" }, patch: { transcript: "get" } }] }],
    ["wait", { ref: { _tag: "result", id: "r_1" } }],
  ]);
  expect(calls.findLast(([m]) => m === "find")![1]).toMatchObject({
    of: {
      _tag: "passage",
      where: {
        result: ["r_1"],
        from: 600_000,
        transcript: { source: "uploaded", language: "de" },
      },
    },
  });
  const other = await run(["transcript", "r_1", "--language", "fr"], core);
  expect(other.printed).toContain("en, de");
});

it("subtitles gets them for a finished video in the languages typed, waits, and says which files came and which languages the site has none in, ending as failed for those", async () => {
  const calls: Array<readonly [string, Obj]> = [];
  let asked = false;
  const file = (output: string, path: string) => ({ output, path });
  const core = (method: string, payload: Obj): unknown => {
    calls.push([method, payload]);
    if (method === "edit") {
      asked = true;
      return {
        dryRun: false,
        results: [refReport({ _tag: "result", id: "r_1" }, "changed")],
        notices: [],
      };
    }
    if (method === "wait")
      return {
        settled: true,
        groups: [],
        onPerson: { count: 0, of: { _tag: "result", id: "r_1" }, tasks: [] },
      };
    return resultWith({
      files: [
        file("media", "/out/One.mp4"),
        file("subtitles", "/out/One.en.srt"),
        ...(asked ? [file("subtitles", "/out/One.de.srt")] : []),
      ],
      ...(asked
        ? {
            transcriptChecked: {
              reason: "no_language",
              languages: ["fr"],
              at: "2026-12-24T10:00:00Z",
            },
          }
        : {}),
      actions: [{ code: "get_subtitles", message: "Get subtitles", call: {} }],
    });
  };
  const got = await run(["subtitles", "r_1", "--language", "de,fr"], core);
  expect(got.printed.trim().split("\n").slice(-2)).toEqual([
    "saved /out/One.de.srt",
    "the site has none in French",
  ]);
  expect(got.code).toBe(1);
  expect(calls.filter(([m]) => m === "edit" || m === "wait")).toEqual([
    [
      "edit",
      {
        batch: [
          {
            ref: { _tag: "result", id: "r_1" },
            patch: { subtitles: { get: { "subtitles.languages": ["de", "fr"] } } },
          },
        ],
      },
    ],
    ["wait", { ref: { _tag: "result", id: "r_1" } }],
  ]);
});

it("lists a result a search found with its hits under it, those past the first few counted, and shows which transcripts a result has or why it has none", async () => {
  const found = await run(["result", "list", "--text", "measure"], () => ({
    _tag: "records",
    records: [
      resultWith({
        hits: {
          count: 5,
          top: [
            {
              at: 60_000,
              end: 64_000,
              text: "Measure twice, cut once.",
              matches: [{ from: 0, to: 7 }],
            },
            { at: 125_000, end: 129_000, text: "Measure again.", matches: [{ from: 0, to: 7 }] },
          ],
          transcript: { source: "automatic", language: "en" },
        },
        described: { text: "How to measure a shelf", matches: [{ from: 7, to: 14 }] },
      }),
    ],
  }));
  expect(found.printed.trim().split("\n")).toEqual([
    "r_1  Fixture subtitled",
    "  1:00  *Measure* twice, cut once.",
    "  2:05  *Measure* again.",
    "  +3 more: arroxy passage list --result r_1 --text measure --transcript-source automatic --transcript-language en",
    "  In its description: How to *measure* a shelf",
  ]);
  const has = await run(["result", "show", "r_1"], () =>
    resultWith({
      transcripts: [
        {
          source: "uploaded",
          language: "en",
          inSpokenLanguage: true,
          made: "2025-12-07T12:00:00Z",
          current: true,
          duration: 110000,
        },
        {
          source: "automatic",
          inSpokenLanguage: false,
          made: "2025-12-06T12:00:00Z",
          current: false,
          duration: 110000,
        },
      ],
    }),
  );
  expect(has.printed).toContain(
    "  transcript: the uploader's captions, English, made Dec 7, 2025\n",
  );
  expect(has.printed).toContain(
    "  transcript: the site's automatic captions, made Dec 6, 2025 (not the one shown first)\n",
  );
  const none = await run(["result", "show", "r_1"], () =>
    resultWith({ transcriptChecked: { reason: "no_captions", at: "2025-12-07T12:00:00Z" } }),
  );
  expect(none.printed).toContain(
    "  no transcript: the site has no captions for this item (checked Dec 7, 2025)\n",
  );
});

it("help with no core answering shows daemon, says most commands are missing and why no core answered, from the app that a command such as task list starts one hidden, or with no desktop to open the app in that a command can't, and exits 0", async () => {
  const none = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  // A core that drops every connection before its proof.
  const dropping = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  const endpoint =
    process.platform === "win32"
      ? `\\\\.\\pipe\\${path.basename(dropping)}`
      : path.join(dropping, "s");
  const server = net.createServer((c) => c.destroy());
  await new Promise<void>((r) => server.listen(endpoint, r));
  // Hand-written, as the daemon writes it (`writeDiscovery`).
  const discovery = { format: 1, endpoint, pid: 1, pidStartedAt: "0", startId: "s", token: "t" };
  fs.writeFileSync(path.join(dropping, "discovery.json"), JSON.stringify(discovery));
  cleanups.push(() => {
    server.close();
    for (const d of [none, dropping]) fs.rmSync(d, { recursive: true, force: true });
  });
  // A core that drains, as on Quit, is no core to start another beside.
  const draining = await fakeCore({ state: () => ({ code: "stopping" }) });
  // From the app, which a command opens hidden to start a core, the help
  // says so rather than sending its reader to the window.
  const commandStarts =
    "No Arroxy core is running.\n  A command such as arroxy task list starts it in the background, with no window; then arroxy --help lists every command.";
  const devStart = `dev.ts start --data ${shellWord(none)}`;
  // Bug: over SSH to a Linux computer with no desktop session, the help
  // promised a start that opening the app there can't make.
  const noDesktop =
    "No Arroxy core is running.\n  No desktop session was found here, so a command can't start it: open the Arroxy app in a desktop session on this computer, then try again.";
  for (const [args, dir, why, opens, app, starts, desktop = true] of [
    [["--help"], none, commandStarts, false, true, true],
    [["--help"], none, noDesktop, false, true, false, false],
    [["--help"], none, devStart, false, false, false],
    [["--help"], dropping, "closed the connection", false, true, false],
    [
      ["--help"],
      draining.dir,
      "Once it has stopped: A command such as arroxy task list",
      false,
      true,
      true,
    ],
    // A command's own help comes from the core, so from the app it opens the
    // app as any command does; if that fails, it gets this one, whose start
    // a command can't promise.
    [["profile", "--help"], none, devStart, true, true, false],
  ] as const) {
    // The top-level help only looks, so with no core it answers at once.
    const opened: Array<string> = [];
    const open: Start = (folder) => {
      opened.push(folder);
      return Effect.fail(new ConnectError({ code: "none_running", message: "none running" }));
    };
    const r = await runMain(args, dir, app ? open : undefined, desktop);
    expect(opened).toEqual(opens ? [dir] : []);
    expect(r.code).toBe(0);
    expect(r.printed).toMatch(/SUBCOMMANDS\s+daemon\b/);
    expect(r.printed).toContain("Most commands come from the core, so they are missing below.");
    expect(r.printed).toContain(why);
    expect(r.printed.includes("starts it in the background")).toBe(starts);
    // The everyday job is still a copyable line, which opens the app when run.
    expect(r.printed).toContain('arroxy add "https://www.youtube.com/watch?v=jNQXAC9IVRw"');
  }
});

it("a core that can't be used says why in the catalog's words and what to do, never the client's own English line", async () => {
  const none = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  cleanups.push(() => fs.rmSync(none, { recursive: true, force: true }));
  // Hand-written, modeled on the client's own lines for each (session.ts, connect.ts).
  const said = async (
    code: ConnectError["code"],
    message: string,
    marks: { readonly quarantined?: true } = {},
  ) => {
    const r = await runMain(["task", "list"], none, () =>
      Effect.fail(new ConnectError({ code, message, ...marks })),
    );
    expect(r.code).toBe(4);
    expect(r.printed).not.toContain(message);
    // After the line that says it opens the app, as a command with no core does.
    return r.printed.split("\n").slice(1, 3);
  };
  expect([
    await said("closed", "The daemon closed the connection"),
    await said("not_answering", "The daemon no longer answers but still holds the data folder"),
    await said("not_started", "Arroxy closed before its core started (1)"),
    await said("unexpected_frame", "The daemon sent a line longer than a frame can be"),
    await said("not_started", "Arroxy didn't start its core within 2 minutes", {
      quarantined: true,
    }),
  ]).toEqual([
    ["The core closed the connection", expect.stringMatching(/^What works without it/)],
    ["The core is running but stopped answering", expect.stringContaining("force-stop")],
    ["The core stopped before it finished starting", expect.stringContaining("Open")],
    ["The core sent something out of turn", expect.stringContaining("force-stop")],
    [
      expect.stringMatching(
        /^macOS asks whether to open Arroxy the first time.*Choose Open in that question/,
      ),
      expect.stringMatching(/^What works without it/),
    ],
  ]);
});

it("a command run with no app, finding a daemon that holds the folder but hasn't listened yet, says it waits for the core, once and not in JSON, and then uses it", async () => {
  const ready = await fakeCore({ answer: () => servedOnce() });
  const waiting = "Waiting for Arroxy's core to start";
  const run = async (args: ReadonlyArray<string>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    // The daemon listens as the wait begins, which reads the lock a second time.
    let reads = 0;
    lockRead.read = (data) => {
      if (++reads === 2)
        fs.copyFileSync(path.join(ready.dir, "discovery.json"), path.join(data, "discovery.json"));
      return true;
    };
    try {
      return await runMain(args, dir);
    } finally {
      lockRead.read = undefined;
    }
  };
  expect((await run(["task", "list"])).printed.split(waiting).length - 1).toBe(1);
  expect((await run(["--json", "task", "list"])).printed).not.toContain(waiting);
});

it("daemon stop says it waits for a core that is starting, before it reads what stopping cuts short", async () => {
  let handshakes = 0;
  const core = await fakeCore({
    state: () => ({ code: handshakes++ < 3 ? "starting" : "ready" }),
    answer: () => ({ ifStopped: [] }),
  });
  const stopped = await runMain(["daemon", "stop", "--yes"], core.dir);
  expect(stopped.printed.split("Waiting for Arroxy's core to start").length - 1).toBe(1);
});

it("a core whose start failed is shown by its reason, with what the message doesn't say and how to restart it once fixed, from a newer Arroxy where that one started it, in text and in JSON", async () => {
  const failure = {
    code: "migration_failed",
    params: { schema: 7, backup: "/data/arroxy.db.backup" },
    message: "Updating the database failed at version 7",
  } as const;
  const failed = () => ({ code: "failed", params: { reason: failure } }) as never;
  const core = await fakeCore({ state: failed });
  const newer = await fakeCore({ state: failed, app: "999.0.0" });
  const text = await runMain(["show", "queue"], core.dir);
  const json = await runMain(["--json", "show", "queue"], core.dir);
  const fromNewer = await runMain(["show", "queue"], newer.dir);
  const [first, second, hint] = text.printed.trim().split("\n");
  expect({
    text: [first, second],
    json: JSON.parse(json.printed).value.failure,
    newer: fromNewer.printed.trim().split("\n").slice(-2),
    codes: [text.code, json.code, fromNewer.code],
  }).toEqual({
    text: [
      "The Arroxy core couldn't start: Updating the database failed at version 7",
      "backup: /data/arroxy.db.backup",
    ],
    json: failure,
    newer: [
      "A newer version of Arroxy started it: fix that, then restart it from that version.",
      expect.stringMatching(/^What works without it: .* --help$/),
    ],
    codes: [4, 4, 4],
  });
  // A checkout's core is its dev daemon of that folder: stopped, then started anew.
  expect(hint).toMatch(/^Fix that, then restart this checkout's dev daemon: /);
  expect(hint).toContain(`dev.ts stop --data ${shellWord(core.dir)}`);
  expect(hint).toContain(`dev.ts start --data ${shellWord(core.dir)}`);
});

it("task wait on a task or a request the core has none of says so as its show does, and exits 1, its refusal kept whole in JSON", async () => {
  // Hand-written, as the core refuses a wait on a ref it has no record of (contract calls.ts, WaitAnswer).
  const refusal = {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [{ path: ["ref"], code: "not_found", message: "No such record" }],
  };
  const answer = (m: string) => (m === "wait" ? new Refused({ refusal }) : {});
  const text = await run(["task", "wait", "t_nope"], answer, [staysOpen]);
  expect([text.code, text.printed]).toEqual([1, "No task t_nope\nSee them: arroxy task list\n"]);
  // Waited for as the request itself, which counts a download its link went on
  // with: a filter of its tasks is empty then, which reads as done.
  const request = await run(["task", "wait", "--request", "k"], answer, [staysOpen]);
  expect(request.calls.find((c) => c.method === "wait")?.payload).toMatchObject({
    ref: { _tag: "add", key: "k" },
  });
  expect([request.code, request.printed]).toEqual([
    1,
    "No request k\nSee them: arroxy request list\n",
  ]);
  const json = await run(["--json", "task", "wait", "t_nope"], answer, [staysOpen]);
  expect(json.code).toBe(1);
  expect(JSON.parse(json.printed)).toEqual({ type: "refusal", value: refusal });
});

it("a download removed while its question is asked in a terminal ends the wait that asked it as failed, since no file comes, refusing nothing", async () => {
  const tasks = { _tag: "task", where: { ids: ["7"] } };
  // Hand-written, as the core answers a wait on a task waiting on its
  // question, then refuses one on the task once removed (calls.ts, WaitAnswer).
  let waits = 0;
  const r = await run(
    ["task", "wait", "7"],
    (m) => {
      if (m === "get") return asking;
      if (m === "edit") return changed;
      if (m !== "wait") return {};
      if (waits++ > 0)
        return new Refused({
          refusal: {
            _tag: "invalid",
            message: "Some values aren't ones this core accepts",
            problems: [{ path: ["ref"], code: "not_found", message: "No such record" }],
          },
        });
      return {
        settled: true,
        groups: [{ key: { state: "active" }, count: 1, of: tasks }],
        onPerson: {
          count: 1,
          of: tasks,
          tasks: [
            {
              ref: task7.ref,
              title: "A video",
              message: "Waiting for an answer",
              state: {
                _tag: "active",
                wait: {
                  _tag: "question",
                  message: "Waiting for an answer",
                  movedBy: "person",
                  cause: "choice",
                  step: "7.1.probe",
                },
              },
            },
          ],
        },
      };
    },
    [staysOpen],
    [
      ["List more entries first?", ""],
      ["What to download: ", ""],
      ["Which items to download: ", ""],
    ],
  );
  expect([r.code, waits]).toEqual([1, 2]);
  expect(r.printed).not.toContain("No such record");
});

it("a command whose core ended its watch before it closed the session says Arroxy was stopped, with how to start one (from the app, that a command starts it again hidden, or with no desktop to open the app in that a command can't), and exits 4, task wait in text and in JSON; a task wait whose session closed under its watch is not told it was stopped", async () => {
  // As the CLI runs, against a core whose watch ends, as a stopping core's
  // does: from the app, which a command opens hidden, it says so rather than
  // sending its reader to the window.
  const core = await fakeCore({ answer: () => servedOnce() });
  const open: Start = () =>
    Effect.fail(new ConnectError({ code: "none_running", message: "none running" }));
  for (const [start, hint, desktop = true] of [
    [
      open,
      "A command such as arroxy task list starts Arroxy again in the background, with no window.",
    ],
    [open, "No desktop session was found here, so a command can't start it", false],
    [undefined, "Start this checkout's dev daemon: "],
  ] as const) {
    const r = await runMain(["watch"], core.dir, start, desktop);
    const [first, next] = r.printed.trim().split("\n");
    expect({ first, hint: next?.startsWith(hint), code: r.code }).toEqual({
      first: "Arroxy was stopped.",
      hint: true,
      code: 4,
    });
  }
  const closed = new ConnectError({ code: "closed", message: "The connection closed" });
  // A stopping core ends each watch before it closes the session.
  const stopped = await run(["task", "wait", "7"], () => closed, []);
  const [first, next] = stopped.printed.trim().split("\n");
  expect({
    first,
    hint: next?.startsWith("Start this checkout's dev daemon: "),
    code: stopped.code,
  }).toEqual({ first: "Arroxy was stopped.", hint: true, code: 4 });
  // What an agent reads.
  const json = await run(["--json", "task", "wait", "7"], () => closed, []);
  expect(JSON.parse(json.printed)).toMatchObject({ type: "error", value: { code: "stopped" } });
  const lost = await run(["task", "wait", "7"], () => closed, [closed]);
  expect(lost.printed).not.toContain("Arroxy was stopped");
});

// Hand-written, modeled on WaitAnswer (calls.ts): settled, no one asked.
const settled = {
  settled: true,
  groups: [],
  onPerson: { count: 0, of: { _tag: "task", where: {} }, tasks: [] },
};

it("an add, or a wait on a task or a set, that settles with a list task whose notice offers a fix says it, with the command show writes", async () => {
  // Hand-written, modeled on the add test above and `kept_first`'s offer of the rest (codes.ts): a notice that is no why-nothing-was-made one, offering a fix.
  // The groups count the list's download alone, never the done list's own task (calls.ts, WaitAnswer).
  const tasks = { _tag: "task", where: { ids: ["t_1"] } };
  const fix = { _tag: "add", inputs: [{ _tag: "link", url: "https://x.test/c" }] };
  const list = {
    ref: task7.ref,
    // A list whose site gave an empty title: the core names it by its link.
    title: "https://x.test/c",
    notices: [
      {
        code: "kept_first",
        params: { count: 3 },
        message: "Kept 3",
        id: "n1",
        cause: "choice",
        at: "2026-12-22T00:00:00Z",
        actions: [{ code: "polish", message: "Polish it", call: fix }],
      },
    ],
  };
  for (const args of [
    ["add", "https://x.test/c"],
    ["task", "wait", "7"],
    ["task", "wait", "--site", "youtube"],
  ]) {
    const r = await run(args, (m) =>
      m === "add"
        ? {
            outcome: "created",
            add: { _tag: "add", key: "k" },
            tasks: [{ ref: task7.ref, input: 0, state: { _tag: "active" } }],
            skipped: [],
            notices: [],
          }
        : m === "wait"
          ? {
              settled: true,
              groups: [{ key: { state: "done" }, count: 1, of: tasks }],
              onPerson: { count: 0, of: tasks, tasks: [] },
              made: { ...madeNothing, each: [], lists: [list] },
            }
          : {},
    );
    expect(r.printed).toContain(
      [
        'task 7 "https://x.test/c": Kept 3',
        "  Polish it: arroxy task polish 7 --from notice:n1",
        "",
      ].join("\n"),
    );
    expect(r.printed).not.toContain("arroxy call");
    expect(r.code).toBe(0);
  }
});

// What a settled wait brought (contract calls.ts, WaitAnswer's `made`), of nothing.
const madeNothing = { count: 0, had: 0, size: 0, folders: 0, lists: [] };

it("a wait that ends says of a finished file that it started over, and of any download which sound tracks its file type left out", async () => {
  // Hand-written, modeled on WaitAnswer (calls.ts) and the two notices (codes.ts).
  const of = { _tag: "task", where: { ids: ["t_a", "t_b"] } };
  const ended = (id: string, title: string, code: string, params: Obj) => ({
    ref: { _tag: "task", id },
    title,
    files: [],
    notices: [
      {
        code,
        params,
        message: "",
        id: "n1",
        cause: "site",
        at: "2026-12-22T00:00:00Z",
        actions: [],
      },
    ],
  });
  const r = await run(["task", "wait", "t_a"], (m) =>
    m === "wait"
      ? {
          ...settled,
          groups: [{ key: { state: "done" }, count: 2, of }],
          made: {
            ...madeNothing,
            count: 2,
            each: [
              ended("t_a", "a.zip", "started_over", { why: "file_changed" }),
              ended("t_b", "A film", "one_sound_track", {
                container: "mp3",
                languages: ["de", "fr"],
              }),
            ],
          },
        }
      : {},
  );
  expect(r.printed).toContain('task t_a "a.zip": Started over: the file changed at its site');
  expect(r.printed).toContain(
    'task t_b "A film": MP3 holds one sound track, so these were left out: German and French',
  );
});

it("an add says how it went in a person's words, and once its downloads end, each by its title with how good it is and where its files are, one already had saying so and one deleted since saying that; many by their folder, how many lack the same and the command that lists those, none where only their ids do; it asks the core for nothing more", async () => {
  // Hand-written, modeled on AddReport and WaitAnswer (calls.ts).
  const tasks = { _tag: "task", where: { ids: ["t_a", "t_b", "t_c"] } };
  const done = (id: string, title: string, more: Obj) => ({
    ref: { _tag: "task", id },
    title,
    files: [],
    notices: [],
    ...more,
  });
  const result = (state: string, height: number) => ({
    ref: { _tag: "result", id: "r1" },
    state,
    size: 38_174_174,
    media: { size: 38_174_174, height },
  });
  const each = [
    done("t_a", "Caminandes 3: Llamigos", {
      files: ["/films/Caminandes 3.mp4", "/films/Caminandes 3.jpg", "/films/Caminandes 3.srt"],
      moreFiles: 1,
      result: result("present", 720),
    }),
    done("t_b", "Me at the zoo", { had: true, files: ["/films/Me at the zoo.mp4"] }),
    done("t_c", "A film", { result: result("deleted", 1080) }),
  ];
  const answer = (made: Obj) => (m: string) =>
    m === "add"
      ? {
          outcome: "created",
          add: { _tag: "add", key: "k" },
          tasks: [
            { ref: { _tag: "task", id: "t_a" }, input: 0, state: { _tag: "active" } },
            { ref: { _tag: "task", id: "t_b" }, input: 1, state: { _tag: "active" } },
          ],
          skipped: [],
          notices: [],
        }
      : m === "wait"
        ? {
            settled: true,
            groups: [{ key: { state: "done" }, count: 3, of: tasks }],
            onPerson: { count: 0, of: tasks, tasks: [] },
            made: { ...madeNothing, ...made },
          }
        : {};
  const r = await run(["add", "https://x.test/a", "https://x.test/b"], answer({ each }));
  expect(r.code).toBe(0);
  expect(r.printed).toContain("Added 2 downloads\n  task t_a\n  task t_b\n");
  expect(r.printed).toContain(
    [
      "3 done",
      "  Caminandes 3: Llamigos",
      "    720p, 38 MB",
      "    /films/Caminandes 3.mp4",
      "    /films/Caminandes 3.jpg",
      "    /films/Caminandes 3.srt",
      "    and 1 more file",
      "  Me at the zoo: already had, so nothing was downloaded again",
      "    /films/Me at the zoo.mp4",
      "  A film",
      "    1080p, 38 MB",
      "    Removed in Arroxy, its record kept",
    ].join("\n"),
  );
  expect(r.calls.filter((c) => c.method === "find")).toEqual([]);
  const lots = (of: Obj) => ({
    count: 2_988,
    had: 100,
    size: 38_174_174,
    folder: "/films",
    folders: 2,
    notices: {
      count: 41,
      of,
      most: [
        {
          code: "quality_below",
          params: { picked: "1080p", arrived: "720p" },
          message: "Arrived at 720p, below the 1080p picked",
          count: 41,
        },
      ],
    },
  });
  const many = answer(
    lots({ _tag: "task", where: { add: ["k"], state: ["done"], notice: ["quality_below"] } }),
  );
  const said = [
    "  38 MB in 2 folders in /films",
    "  100 of them you already had, so they weren't downloaded again",
    "  41 of them: Arrived at 720p, below the 1080p picked",
  ].join("\n");
  expect((await run(["add", "https://x.test/a"], many)).printed).toContain(
    `${said}\n  See them: arroxy task list --request k --state done --list-task false --notice quality_below`,
  );
  expect((await run(["task", "wait", "t_l"], many)).printed).toContain(
    `${said}\n  See them: arroxy task list --under t_l --state done --list-task false --notice quality_below`,
  );
  // Known by their ids alone, as where a link went on with another add's
  // download, no filter of the add's lists them, so no command does.
  const byIds = await run(["add", "https://x.test/a"], answer(lots(tasks)));
  expect(byIds.printed).toContain(said);
  expect(byIds.printed).not.toContain("See them");
  // A set named by filters, which no command here retypes, names none.
  const set = await run(["task", "wait", "--site", "youtube"], many);
  expect(set.printed).toContain(said);
  expect(set.printed).not.toContain("See them");
  // Nothing added says so, rather than a code and a count of none.
  const none = await run(["add", "notalink"], () => ({
    outcome: "refused",
    tasks: [],
    skipped: [
      {
        path: ["inputs", 0],
        code: "not_a_link",
        message: "Not a link",
        count: 1,
        of: { _tag: "task", where: {} },
      },
    ],
    notices: [],
  }));
  expect(none.code).toBe(1);
  expect(none.printed.split("\n")[0]).toBe("Added nothing");
});

it("--timeout takes a length as a person types it and asks the core to wait that long, on task wait, add and answer", async () => {
  const timeoutOf = (r: Awaited<ReturnType<typeof run>>) =>
    r.calls.find((c) => c.method === "wait")?.payload["timeout"];
  // A bare number is seconds.
  for (const [typed, ms] of [
    ["10m", 600_000],
    ["30s", 30_000],
    ["1h", 3_600_000],
    ["1h30m", 5_400_000],
    ["45", 45_000],
  ] as const) {
    const r = await run(["task", "wait", "7", "--timeout", typed], () => settled);
    expect({ typed, timeout: timeoutOf(r), code: r.code }).toEqual({ typed, timeout: ms, code: 0 });
  }
  // Hand-written, modeled on AddReport (calls.ts).
  const added = await run(["add", "https://x.test/a", "--timeout", "2m"], (m) =>
    m === "add"
      ? {
          outcome: "created",
          add: { _tag: "add", key: "k" },
          tasks: [{ ref: task7.ref, input: 0, state: { _tag: "active" } }],
          skipped: [],
          notices: [],
        }
      : settled,
  );
  expect(timeoutOf(added)).toBe(120_000);
  const answered = await run(["answer", "7", "--keep", "2", "--timeout", "90s"], (m) =>
    m === "get" ? asking : m === "wait" ? settled : changed,
  );
  expect(timeoutOf(answered)).toBe(90_000);
});

it("answer on a question still being looked up gives up once --timeout passes, exiting 5, and doesn't wait for a download that asks nothing to end", async () => {
  // Hand-written, as the core shows a question it still looks up (contract records.ts, `pending`).
  const waiting = (question: object) => ({
    ref: { _tag: "task", id: "7" },
    message: "A talk",
    revision: "3",
    state: { _tag: "queued", question },
  });
  const lookedUp = waiting({ pending: true, actions: [] });
  const late = await run(
    ["answer", "7", "--yes", "--timeout", "10s"],
    (m) => (m === "get" ? lookedUp : { ...settled, settled: false }),
    [{ _tag: "record", record: lookedUp }, staysOpen],
  );
  expect(late.calls.find((c) => c.method === "wait")?.payload["timeout"]).toBe(10_000);
  expect({ code: late.code, sent: late.calls.some((c) => c.method === "edit") }).toEqual({
    code: 5,
    sent: false,
  });
  const downloading = { ...lookedUp, state: { _tag: "active" } };
  let gets = 0;
  const askedNothing = await run(
    ["answer", "7", "--yes"],
    (m) => (m === "get" ? (gets++ === 0 ? lookedUp : downloading) : staysOpen),
    [{ _tag: "record", record: lookedUp }, { _tag: "record", record: downloading }, staysOpen],
  );
  expect(askedNothing.code).toBe(1);
});

it("a question whose look-up waits says what it waits for and the command that shows the fix, not that it is being looked up", async () => {
  // Hand-written, as the core shows a look-up held for a sign-in (contract records.ts, `pending`).
  const hold = {
    code: "sign_in",
    message: "Waiting for a sign-in to example.org",
    params: { site: "example.org", why: "sign_in", tried: [] },
    movedBy: "person",
    firstFix: "sign_in",
    actions: [{ code: "sign_in", message: "Sign in" }],
  };
  const held = {
    ref: { _tag: "task", id: "7" },
    message: "A talk",
    revision: "3",
    actions: [],
    state: {
      _tag: "queued",
      question: { pending: true, actions: [] },
      wait: { _tag: "held", step: "probe", message: hold.message, hold },
    },
  };
  const { printed } = await run(
    ["answer", "7", "--yes", "--timeout", "10s"],
    (m) => (m === "get" ? held : { ...settled, settled: false }),
    [{ _tag: "record", record: held }, staysOpen],
  );
  expect(printed).toContain("task 7 can't ask yet: Waiting for a sign-in to example.org");
  expect(printed).toContain("arroxy task show 7");
  expect(printed).not.toContain("looking it up");
});

it("--timeout of a length it can't read is a usage error naming the forms, and nothing is sent", async () => {
  // As the CLI runs, against a core: the error first, then where to see the rest.
  const waits: Array<unknown> = [];
  const core = await fakeCore({
    answer: (m, payload) => (m === "wait" && waits.push(payload), servedOnce()),
  });
  const asRun = await runMain(["task", "wait", "7", "--timeout", "soon"], core.dir);
  expect(asRun.code).toBe(2);
  expect(asRun.printed.trimStart()).toMatch(/^(ERROR\s+)?Invalid value for flag --timeout/);
  for (const form of ["30s", "10m", "1h30m"]) expect(asRun.printed).toContain(form);
  expect(waits).toEqual([]);
  // The other shapes of a length that can't be read, in process.
  const logged: Array<string> = [];
  vi.spyOn(console, "error").mockImplementation((s) => void logged.push(String(s)));
  for (const typed of ["0", "10ms", "1.5h"]) {
    logged.length = 0;
    const r = await run(["task", "wait", "7", "--timeout", typed], () => settled);
    expect({ typed, code: r.code, calls: r.calls }).toEqual({ typed, code: 2, calls: [] });
    expect(logged.join("\n")).toContain("Invalid value for flag --timeout");
    for (const form of ["30s", "10m", "1h30m"]) expect(logged.join("\n")).toContain(form);
  }
});

it("a newer Arroxy's core, which refuses an older command's session, is named as one in a user's words, with no contract number, says to update, and the command exits 4", async () => {
  const core = await fakeCore({ contract: CONTRACT_VERSION + 1 });
  const r = await runMain(["task", "list"], core.dir);
  expect(r.code).toBe(4);
  expect(r.printed).toContain("The core that runs is from another version of Arroxy");
  expect(r.printed).toContain("This command is older than Arroxy's core that runs: update Arroxy");
  // The words, without the paths the help command names (the data folder,
  // the command's own file), which may hold any word a checkout's folder does.
  expect(r.printed.replace(/(?:[A-Za-z]:)?[\\/]\S+/g, "")).not.toMatch(/[Cc]ontract/);
});

// A client that can't open a session still learns how to update.
it("daemon status says how to take the update the core offers, even without a session", async () => {
  const core = await fakeCore({
    contract: CONTRACT_VERSION + 1,
    update: {
      version: "2.0.0",
      how: {
        code: "steps",
        params: { command: "flatpak update io.github.antonio_orionus.Arroxy" },
      },
    },
  });
  const r = await runMain(["daemon", "status"], core.dir);
  expect(r.printed).toContain(
    "Version 2.0.0 is out. To update, run this in a terminal on the computer Arroxy runs on:\n  flatpak update io.github.antonio_orionus.Arroxy",
  );
});

// Bug: before the core's commands existed, `--json` was read by its bare
// word alone, so `--json=true` printed text and `--json=false` JSON.
it("builds no command from a core's schema that lacks what it reads it by, and exits 4, saying so as --json is given in any spelling", async () => {
  const renamed = served() as unknown as { jsonSchema: { $defs: Record<string, unknown> } };
  renamed.jsonSchema.$defs["FindQueries"] = renamed.jsonSchema.$defs["FindQuery"];
  delete renamed.jsonSchema.$defs["FindQuery"];
  const core = await fakeCore({ answer: () => renamed });
  for (const argv of [
    ["--json", "task", "list"],
    ["--json=true", "task", "list"],
    ["task", "list", "--json", "true"],
  ]) {
    const r = await runMain(argv, core.dir);
    expect(r.code).toBe(4);
    expect(JSON.parse(r.printed)).toEqual({
      type: "error",
      value: expect.objectContaining({ code: "schema_unreadable", missing: ["FindQuery"] }),
    });
  }
  for (const argv of [
    ["task", "list"],
    ["--json=false", "task", "list"],
    ["task", "list", "--json", "false"],
  ]) {
    const r = await runMain(argv, core.dir);
    expect(r.code).toBe(4);
    expect(r.printed).toMatch(/^[^{].*no command can be built from it/s);
  }
});

it("daemon force-stop that kills nothing says why and exits 1", async () => {
  // A folder whose lock this test holds, with no discovery file naming a daemon.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  const lock = new DatabaseSync(path.join(dir, "lock.db"));
  lock.exec("BEGIN EXCLUSIVE");
  cleanups.push(() => (lock.close(), fs.rmSync(dir, { recursive: true, force: true })));
  const r = await runMain(["--json", "daemon", "force-stop"], dir);
  expect(r.code).toBe(1);
  expect(JSON.parse(r.printed)).toEqual({
    type: "error",
    value: expect.objectContaining({ code: "not_killed", reason: "no_discovery" }),
  });
});

it("gets an item's thumbnail by <site>/<id>, saving the picture with --out, and exits 1 while there is none or it can't be saved", async () => {
  const ref = { _tag: "thumbnail", item: { site: "youtube", id: "vX" } };
  const picture = {
    _tag: "thumbnail",
    ref,
    revision: "abc",
    message: "",
    notices: [],
    actions: [],
    type: "image/jpeg",
    bytes: Buffer.from([0xff, 0xd8, 0xff]).toString("base64"),
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cli-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, "vX.jpg");
  const saved = await run(["thumbnail", "show", "youtube/vX", "--out", out], () => picture);
  expect(saved.code).toBe(0);
  expect(saved.calls).toEqual([{ method: "get", payload: { ref } }]);
  expect([...fs.readFileSync(out)]).toEqual([0xff, 0xd8, 0xff]);
  expect(saved.printed).toContain(`Saved the image/jpeg picture to ${out}`);
  const nowhere = path.join(dir, "missing", "vX.jpg");
  const unsaved = await run(["thumbnail", "show", "youtube/vX", "--out", nowhere], () => picture);
  expect(unsaved.code).toBe(1);
  expect(unsaved.printed).toContain(`Can't save the picture to ${nowhere}`);
  const none = await run(["thumbnail", "show", "youtube/vX"], () => ({
    _tag: "absent",
    ref,
    message: "No such thumbnail",
    nearest: [],
  }));
  expect(none.code).toBe(1);
});

it("profile show spells a choice as its flag in its rows and in the command it offers for one row, which sends that row's action", async () => {
  // Hand-written, modeled on outcomes.ts' Make this your default on a
  // profile: one action for every row and one per row (`choice`).
  const call = (choice?: string) => ({
    _tag: "edit",
    batch: [{ ref: { _tag: "profile", key: "clips" }, patch: choice ?? "all" }],
  });
  const profile = {
    _tag: "profile",
    ref: { _tag: "profile", key: "clips" },
    spec: { name: "Clips", choices: { "sponsorBlock.mode": "cut" } },
    message: "Clips",
    actions: [
      { code: "make_default", message: "Make this your default", call: call() },
      {
        code: "make_default",
        message: "Make this your default",
        params: { choice: "sponsorBlock.mode" },
        call: call("sponsorBlock.mode"),
      },
    ],
  };
  const shown = await run(["profile", "show", "clips"], () => profile);
  expect(shown.printed).toContain("    sponsor-block.mode: cut\n");
  expect(shown.printed).toContain("arroxy profile make-default clips --choice sponsor-block.mode");
  expect(shown.printed).not.toContain("sponsorBlock");
  const sent = await run(
    ["profile", "make-default", "clips", "--choice", "sponsor-block.mode"],
    (m) => (m === "get" ? profile : changed),
  );
  expect(sent.calls[1]?.payload).toEqual({ batch: call("sponsorBlock.mode").batch });
});

it("profile list and show name a shipped profile and group a newer core sends by the core's own name, never its code", async () => {
  // Hand-written, modeled on settings.ts's records, with codes this catalog
  // doesn't hold, as a newer core sends.
  const profile = {
    _tag: "profile",
    ref: { _tag: "profile", key: "builtin.best_4k" },
    builtIn: "best_4k",
    spec: {},
    message: "Best 4K",
    group: "builtin.future",
  };
  const group = {
    _tag: "profile_group",
    ref: { _tag: "profile_group", key: "builtin.future" },
    starting: "future",
    message: "Future picks",
  };
  const listed = await run(["profile", "list"], (_method, payload) =>
    (payload["of"] as Obj)["_tag"] === "profile_group"
      ? { _tag: "records", records: [group] }
      : { _tag: "records", records: [profile] },
  );
  expect(listed.printed.trim().split("\n")).toEqual([
    "builtin.best_4k  Best 4K  (in Future picks)",
  ]);
  const shown = await run(["profile", "show", "builtin.best_4k"], () => profile);
  expect(shown.printed).toContain("builtin.best_4k: Best 4K");
});

it("the queue's view says how Sleep when done stands: what it still waits for, or when the computer sleeps and the command that keeps it awake; where the queue doesn't offer it, that view and its command say why", async () => {
  // Hand-written, modeled on the queue record (records.ts, QueueRecord).
  const queue = {
    _tag: "queue",
    ref: { _tag: "queue" },
    revision: "0",
    message: "Downloading",
    want: "go",
    notices: [],
    actions: [],
    tasks: [],
    needsPerson: { count: 0, of: { _tag: "task", where: { needsPerson: true } } },
    troubles: [],
    tools: [],
  };
  const shown = async (more: object) =>
    (await run(["queue", "show"], () => ({ ...queue, ...more }))).printed;
  expect(
    await shown({ whenDone: "sleep", sleepWaitsFor: { what: "downloads", count: 2 } }),
  ).toContain("  Sleeps when done. Waiting for 2 downloads\n");
  expect(
    await shown({ whenDone: "sleep", doneForNow: true, sleepAt: "2026-12-13T23:30:00Z" }),
  ).toMatch(/\n  sleeps at [^\n]*:30[^\n]*: arroxy queue dont-sleep keeps the computer awake\n/);
  const why = "Open the Arroxy app on the computer that downloads, and it can sleep when done";
  expect(await shown({ whenDoneUnavailable: "no_app" })).toContain(`  ${why}\n`);
  const refused = await run(["queue", "sleep-when-done"], () => ({
    ...queue,
    whenDoneUnavailable: "no_app",
  }));
  expect(refused.code).not.toBe(0);
  expect(refused.printed.split("\n")[0]).toBe(why);
});

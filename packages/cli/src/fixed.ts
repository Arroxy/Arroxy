// The commands that are not built from the core's schema: the daemon's,
// and raw `call` and `watch`, which take the contract's own JSON.

import { Context, Effect, Option, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { connect, forceStop, hello, stop } from "@arroxy/client/node/connect";
import type { Refused, Session } from "@arroxy/client/session";
import { type Coded, type Problem, takesOf } from "@arroxy/client/text";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import { jsonTyped } from "@arroxy/os/commandLine";
import { coreStopped, dataFolder, noCore, saidOnce } from "./core.ts";
import { flagOfPath, isPartPath, namesField, type Renames } from "./flags.ts";
import {
  confirmed,
  emit,
  escapeRawControls,
  exact,
  Exit,
  exitCodes,
  Json,
  type LineType,
  stderr,
  stdinText,
  withoutSecret,
} from "./out.ts";
import { updateLines } from "./report.ts";
import { inEnglish, language, say } from "./say.ts";
import { usageSay } from "./values.ts";
import { plainWording } from "./words.ts";

// The open session, for the commands that need one.  Absent when no core
// answered: then only the commands that don't need it are in the tree.
export class Core extends Context.Service<Core, Session>()("@arroxy/cli/Core") {}

// Where `text`, which isn't JSON (RFC 8259), stops being JSON: the offset
// of the first character no JSON text could have there, or `text.length`
// where it ends too soon.
const jsonBreak = (text: string): number => {
  let i = 0;
  const space = () => {
    while (" \t\n\r".includes(text[i] ?? "x")) i++;
  };
  const digits = () => {
    const from = i;
    while (/[0-9]/.test(text[i] ?? "")) i++;
    return i > from;
  };
  // Each returns whether a whole value was read; where not, `i` is where it broke.
  const value = (): boolean => {
    space();
    const c = text[i];
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i++;
      space();
      if (text[i] === close) return (i++, true);
      for (;;) {
        if (c === "{") {
          if (text[i] !== '"' || !string()) return false;
          space();
          if (text[i] !== ":") return false;
          i++;
        }
        if (!value()) return false;
        space();
        if (text[i] === close) return (i++, true);
        if (text[i] !== ",") return false;
        i++;
        space();
      }
    }
    if (c === '"') return string();
    if (c === "-" || /[0-9]/.test(c ?? "")) {
      if (text[i] === "-") i++;
      if (text[i] === "0") i++;
      else if (!digits()) return false;
      if (text[i] === ".") {
        i++;
        if (!digits()) return false;
      }
      if (text[i] === "e" || text[i] === "E") {
        i++;
        if (text[i] === "+" || text[i] === "-") i++;
        if (!digits()) return false;
      }
      return true;
    }
    for (const word of ["true", "false", "null"])
      if (word[0] === c) {
        for (const w of word) {
          if (text[i] !== w) return false;
          i++;
        }
        return true;
      }
    return false;
  };
  const string = () => {
    i++;
    for (;;) {
      const c = text[i];
      if (c === undefined || c < " ") return false;
      i++;
      if (c === '"') return true;
      if (c === "\\") {
        if (text[i] === "u") {
          i++;
          for (let n = 0; n < 4; n++, i++) if (!/[0-9a-fA-F]/.test(text[i] ?? "")) return false;
        } else if ('"\\/bfnrt'.includes(text[i] ?? "x")) i++;
        else return false;
      }
    }
  };
  if (!value()) return i;
  space();
  return i;
};

// Where `text` stops being JSON, by line and column from 1; `undefined`
// where it nests too deep for `jsonBreak` to follow.
const breakOf = (text: string) => {
  let at: number;
  try {
    at = jsonBreak(text);
  } catch (e) {
    if (e instanceof RangeError) return undefined;
    throw e;
  }
  const lines = text.slice(0, at).split(/\r\n|\r|\n/);
  return { line: lines.length, column: Array.from(lines.at(-1)!).length + 1 };
};

// A payload that isn't JSON is refused by where it broke, never by the
// parser's message: that quotes the text around the break, which may be a
// site's own key piped with its quotes left off.  A byte order mark before
// it, which an editor may save and JSON lets a reader skip, is skipped.
const jsonArg = (s: string) =>
  Effect.gen(function* () {
    const given = s === "-" ? yield* Effect.promise(stdinText) : jsonTyped(s);
    const text = given.replace(/^\uFEFF/, "");
    try {
      return JSON.parse(text) as unknown;
    } catch {
      // where it broke, below
    }
    const where = text.trim() === "" ? "empty" : breakOf(text);
    const words = () =>
      where === "empty"
        ? say("fixed.emptyJson")
        : where === undefined
          ? say("fixed.notJsonNested")
          : say("fixed.notJson", where);
    yield* emit(
      "error",
      {
        code: "bad_json",
        message: inEnglish(words),
        ...(typeof where === "object" ? where : {}),
      },
      words,
    );
    return yield* new Exit({ code: exitCodes.usage });
  });

// What each method's answer is, as a `--json` line names it.
const answerType: Record<string, LineType> = {
  plan: "plan",
  add: "add",
  edit: "write",
  remove: "write",
  get: "record",
  find: "page",
  wait: "wait",
};

const pretty = (v: unknown) => JSON.stringify(v, null, 2);

type Obj = { readonly [k: string]: unknown };

// A refusal for a person: its message, then each problem by the field it
// names, spelled as that field's flag, with what the field takes; the
// problems alone where all are files on disk the core can't take, and one
// sentence where all it names comes in a later release.
const refusalWords = (refusal: Obj) =>
  typeof refusal["_tag"] === "string"
    ? plainWording.code("refusal", {
        code: refusal["_tag"],
        message: String(refusal["message"] ?? refusal["_tag"]),
      })
    : String(refusal["message"] ?? pretty(refusal));
// A tagged field's `_tag` is typed as the field's own word flag (flags.ts,
// `taggedFlags`), so a problem at it is the field's: its tags are words that
// flag takes, joined to the field's own problem where the core sent one,
// whose "an object" they spell out, so one mistake is one line.  Only a
// field's: a `_tag` of a value no word flag types, such as a ref given as
// JSON, stays as the core sent it.
const foldTags = (problems: ReadonlyArray<Obj>): Array<Obj> => {
  const pathOf = (p: Obj) => (Array.isArray(p["path"]) ? (p["path"] as Array<unknown>) : []);
  const key = (path: ReadonlyArray<unknown>) => JSON.stringify(path);
  const tags = new Map<string, Obj>();
  for (const p of problems) {
    const path = pathOf(p);
    if (path.at(-1) === "_tag" && namesField(path.slice(0, -1)))
      tags.set(key(path.slice(0, -1)), p);
  }
  const folded = new Set<Obj>();
  const out = problems.map((p): Obj => {
    const t = tags.get(key(pathOf(p)));
    if (t === undefined) return p;
    folded.add(t);
    const expected = ((p as Problem).expected ?? []).filter((e) => e.code !== "object");
    return {
      ...p,
      allowed: [...((p as Problem).allowed ?? []), ...((t as Problem).allowed ?? [])],
      ...(expected.length > 0 ? { expected } : { expected: undefined }),
    };
  });
  return out
    .filter((p) => !folded.has(p))
    .map((p) =>
      tags.has(key(pathOf(p).slice(0, -1))) && pathOf(p).at(-1) === "_tag"
        ? { ...p, path: pathOf(p).slice(0, -1) }
        : p,
    );
};
const refusalText = (refusal: Obj, renames: Renames, typed: ReadonlyArray<string>) => {
  const problems = Array.isArray(refusal["problems"]) ? (refusal["problems"] as Array<Obj>) : [];
  const later = problems.find((p) => p["code"] === "comes_later");
  if (later !== undefined && problems.every((p) => p["code"] === "comes_later"))
    return plainWording.code("problem", later as Coded);
  const lines = foldTags(problems).map((p) => problemText(p, renames, typed));
  // A file on disk the core can't take says it all by itself: the refusal's own
  // sentence, about the core, would only add jargon ahead of it.
  const alone =
    refusal["_tag"] === "not_built" &&
    problems.length > 0 &&
    problems.every((p) => p["code"] === "file_not_built");
  return (alone ? lines.map((l) => l.trimStart()) : [refusalWords(refusal), ...lines]).join("\n");
};
// The argument a problem's path names among the inputs the command sent, as the
// person typed it: a path ends in `inputs` and the input's index, past any
// `of` that wraps the add.
const typedAt = (path: ReadonlyArray<unknown>, typed: ReadonlyArray<string>) => {
  const at = path.at(-1);
  return path.at(-2) === "inputs" && typeof at === "number" ? typed[at] : undefined;
};
// The contract's own slot values, which no flag's help lists: `accepted`,
// an answer's keep of what it suggested, which leaving the flag out says,
// and `null`, which unsets.
const slotValues = new Set(["accepted", "null"]);
const problemText = (p: Obj, renames: Renames, typed: ReadonlyArray<string>) => {
  const path = Array.isArray(p["path"]) ? (p["path"] as Array<unknown>) : [];
  const field = typedAt(path, typed) ?? flagOfPath(path, renames);
  const expected = plainWording.takes((p as Problem).expected);
  const allowed = takesOf(p as Problem).filter((v) => !slotValues.has(v));
  const list = new Intl.ListFormat(language(), { type: "unit" }).format(allowed);
  const takes =
    allowed.length > 0
      ? ` ${expected === undefined ? say("fixed.takesOneOf", { allowed: list }) : say("fixed.takesOneOfOr", { allowed: list, expected })}`
      : expected !== undefined
        ? ` ${say("fixed.takesType", { expected })}`
        : "";
  // A part the field's others can't do without: "Required" alone doesn't
  // say which flag gives it.
  const add =
    p["code"] === "missing" && field !== undefined && isPartPath(path, renames)
      ? ` ${say("fixed.addFlag", { flag: field })}`
      : "";
  // "No such record" is the call's word for a profile.
  const problem =
    p["code"] === "not_found" && path.at(-1) === "profile"
      ? say("report.notFoundKind", { kind: "profile" })
      : plainWording.code("problem", p as Coded);
  return `  ${field === undefined ? problem : say("fixed.problemOf", { field, problem })}${takes}${add}`;
};

// A refusal of the call a command sent, its problems named by the flags of
// that command, which `renames` gives where they aren't the call's keys, and
// those of its inputs by what the person typed, `typed` in the order sent.  A
// value the core doesn't take ends, as a mistyped flag does, with the
// command that shows everything it takes.
export const refused = (r: Refused, renames: Renames = {}, typed: ReadonlyArray<string> = []) =>
  Effect.andThen(
    emit("refusal", r.refusal, () => refusalText(r.refusal, renames, typed)),
    Effect.fail(
      new Exit({
        code: exitCodes.failed,
        ...(r.refusal["_tag"] === "invalid" ? { help: true } : {}),
      }),
    ),
  );

// Whether a call's payload gives a site's own key (`site_key.<site>`) a value, or an AI its key.
type KeyItem = {
  readonly ref?: { readonly _tag?: unknown; readonly key?: unknown };
  readonly patch?: { readonly value?: unknown; readonly key?: unknown; readonly address?: unknown };
};
const setsKey = (method: string, payload: unknown): boolean => {
  const batch = (payload as { readonly batch?: unknown } | null)?.batch;
  return (
    method === "edit" &&
    Array.isArray(batch) &&
    batch.some(
      (i: KeyItem | null) =>
        (typeof i?.ref?.key === "string" &&
          i.ref.key.startsWith("site_key.") &&
          i.patch?.value != null) ||
        ((i?.ref?._tag === "ai_service" || i?.ref?._tag === "telegram_bot") &&
          i.patch?.key != null) ||
        (i?.ref?._tag === "webhook" && i.patch?.address != null),
    )
  );
};

const call = Command.make(
  "call",
  {
    method: Argument.String("method").pipe(Argument.withDescription("The contract call")),
    payload: Argument.String("json").pipe(
      Argument.withDescription("Its payload as JSON, or - to read it from stdin"),
      Argument.withDefault("{}"),
    ),
  },
  ({ method, payload }) =>
    Effect.gen(function* () {
      const core = yield* Core;
      const sent = yield* jsonArg(payload);
      // A site's own key and an AI's are secrets: never on the command line, where shell
      // history and process lists keep it.
      if (payload !== "-" && setsKey(method, sent))
        return yield* usageSay("fixed.keyOnCommandLine", { command: `arroxy call ${method} -` });
      const answer = yield* core.call(method, sent);
      yield* emit(answerType[method] ?? "record", answer, () =>
        escapeRawControls(pretty(withoutSecret(exact(answer)))),
      );
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "For scripts and agents: send one raw call to the core as JSON and print its answer",
  ),
);

const watch = Command.make(
  "watch",
  {
    payload: Argument.String("json").pipe(
      Argument.withDescription("The watch payload as JSON, or - to read it from stdin"),
      Argument.withDefault("{}"),
    ),
  },
  ({ payload }) =>
    Effect.gen(function* () {
      const core = yield* Core;
      yield* core
        .watch(yield* jsonArg(payload))
        .pipe(
          Stream.runForEach((e) =>
            emit("event", e, () => escapeRawControls(JSON.stringify(withoutSecret(exact(e))))),
          ),
        );
      // A watch ends only when its core stops.
      return yield* coreStopped(dataFolder());
    }).pipe(Effect.catchTag("Refused", refused)),
).pipe(
  Command.withDescription(
    "For scripts and agents: print each change the core reports, as JSON, until Ctrl-C",
  ),
);

const status = Command.make("status", {}, () =>
  Effect.gen(function* () {
    const folder = dataFolder();
    const h = yield* hello(folder, "cli").pipe(Effect.catch((e) => noCore(e, folder)));
    const theirs = h.versions.contract;
    const older =
      theirs === CONTRACT_VERSION ? undefined : theirs < CONTRACT_VERSION ? "daemon" : "client";
    yield* emit("status", { ...h, ...(older === undefined ? {} : { older }) }, () =>
      [
        say("fixed.stateWithCode", {
          state: plainWording.code("daemon_state", h.state),
          code: h.state.code,
        }),
        say("fixed.statusLine", {
          app: h.versions.app,
          contract: theirs,
          pid: h.daemon.pid,
          since: h.daemon.startedAt,
        }),
        ...(older === undefined
          ? []
          : [
              older === "daemon"
                ? say("fixed.coreOlder", { theirs, ours: CONTRACT_VERSION })
                : say("fixed.cliOlder", { theirs, ours: CONTRACT_VERSION }),
            ]),
        ...(h.update === undefined
          ? []
          : updateLines(h.update, "handshake_update_how", plainWording)),
      ].join("\n"),
    );
    if (older !== undefined) return yield* new Exit({ code: exitCodes.noCore });
  }),
).pipe(
  Command.withDescription("Show whether the core runs, even while it starts or after it failed"),
);

const stopCommand = Command.make(
  "stop",
  {
    yes: Flag.Boolean("yes").pipe(
      Flag.withDescription("Stop even if that cuts work short"),
      Flag.withDefault(false),
    ),
  },
  ({ yes }) =>
    Effect.gen(function* () {
      const folder = dataFolder();
      // What stopping now cuts short, as Quit shows it; a core that can't
      // open a session yet has nothing to lose.  One that never finishes
      // the handshake won't answer `stop` either: it is told at once, not
      // after a second wait as long.  A core that is starting is waited for,
      // and the wait says so.
      const tell = saidOnce(yield* Json);
      const queue = yield* Effect.scoped(
        Effect.flatMap(
          connect(folder, "cli", () => Effect.runSync(tell("core.starting"))).pipe(
            Effect.map((s) => Option.some(s)),
            Effect.catch((e) =>
              e.code === "not_answering"
                ? noCore(e, folder)
                : Effect.succeed(Option.none<Session>()),
            ),
          ),
          (s) =>
            Option.isSome(s)
              ? Effect.option(s.value.call("get", { ref: { _tag: "queue" } }))
              : Effect.succeedNone,
        ),
      );
      const lost =
        queue._tag === "Some"
          ? ((queue.value as { readonly ifStopped?: ReadonlyArray<Coded> }).ifStopped ?? [])
          : [];
      if (lost.length > 0) {
        yield* stderr(
          [
            say("fixed.stoppingNow"),
            ...lost.map((l) => `  ${plainWording.code("if_stopped", l)}`),
          ].join("\n"),
        );
        if (!(yield* confirmed(say("fixed.stopAnyway"), yes))) {
          yield* emit("error", { code: "unconfirmed", ifStopped: lost }, () =>
            say("fixed.notStopped"),
          );
          return yield* new Exit({ code: exitCodes.usage });
        }
      }
      const stopped = yield* stop(folder, "cli").pipe(
        Effect.as(true),
        Effect.catch((e) =>
          e.code === "none_running" ? Effect.succeed(false) : noCore(e, folder),
        ),
      );
      if (stopped) yield* emit("status", { code: "stopping" }, () => say("fixed.stoppingStatus"));
      else yield* emit("status", { code: "none_running" }, () => say("fixed.noCoreRunning"));
    }),
).pipe(Command.withDescription("Stop the core: it finishes what it must and exits"));

const forceStopCommand = Command.make("force-stop", {}, () =>
  Effect.gen(function* () {
    const folder = dataFolder();
    const r = yield* forceStop(folder);
    if (r._tag === "killed")
      return yield* emit("status", { code: "killed", pid: r.pid }, () =>
        say("fixed.killed", { pid: r.pid }),
      );
    if (r._tag === "none_running")
      return yield* emit("status", { code: "none_running" }, () => say("fixed.noCoreRunning"));
    const why = () =>
      "pid" in r
        ? {
            not_daemon: say("fixed.notKilledNotDaemon", { pid: r.pid }),
            kill_refused: say("fixed.notKilledRefused", { pid: r.pid }),
            still_held: say("fixed.notKilledStillHeld", { pid: r.pid }),
          }[r.reason]
        : {
            lock_unreadable: say("fixed.notKilledLockUnreadable"),
            no_discovery: say("fixed.notKilledNoDiscovery"),
          }[r.reason];
    yield* emit("error", { code: "not_killed", ...r }, why);
    return yield* new Exit({ code: exitCodes.failed });
  }),
).pipe(
  Command.withDescription(
    "Kill the core at once, as when it never answers; its downloads resume at the next start",
  ),
);

export const daemon = Command.make("daemon").pipe(
  Command.withDescription("The Arroxy core, the background process that runs your downloads"),
  Command.withSubcommands([status, stopCommand, forceStopCommand]),
);

export const raw = [call, watch] as const;

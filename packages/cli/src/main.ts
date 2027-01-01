// `arroxy`: connect, read the core's schema, then parse.  The CLI is a
// client that composes the contract and holds no product rule: its commands
// and flags are built at run time from the schema the core serves, read
// through the `client` package's reader, which any client can build from.
// A verb is one of the core's action codes, listed under the record types
// whose catalog entry names it in `on` (`arroxy task resume-add 12`), and
// sends the record's action call unread.  A choice or filter is a
// flag named in kebab-case (`--library-type`), mapped to the contract's
// camelCase key in one place (flags.ts).  The CLI never checks a value; it
// shows the core's refusal with what is allowed.  So a new action, choice
// or filter reaches the CLI without a new verb or flag, and only a value
// the client alone has, such as a folder, needs a flag of its own.  An add
// whose question nobody can answer goes in and is reported with exit 3,
// and `arroxy answer` answers it later (the rest of the output and the exit
// codes are in out.ts).  Why: which record offers which action, and what a
// choice takes, are the core's knowledge, and a CLI table of them would be
// a product rule outside the core that the MCP adapter would keep again.
//
// `daemon` commands run on connections of their own, so they work in every
// daemon state, and `agents` and `mcp` need no core; without a core, the bare
// `arroxy` still shows help, saying which commands it lacks and why, and
// anything else exits 4.

import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { NodeServices } from "@effect/platform-node";
import { Cause, Console, Effect, Exit as EffectExit, Fiber } from "effect";
import { CliConfig, CliError, CliOutput, Command, GlobalFlag, HelpDoc } from "effect/cli";
import type { Start } from "@arroxy/client/node/connect";
import {
  appStart,
  commandsNeedCore,
  dataFolder,
  hasDesktop,
  noCore,
  OpensApp,
  openSession,
  type StartsOnCommand,
} from "./core.ts";
import { laterView } from "@arroxy/client/later";
import { readSchema, type SchemaView, SchemaUnreadable } from "@arroxy/client/schema";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { Core, daemon, raw, refused } from "./fixed.ts";
import { addCommand, planCommand, searchesFor } from "./follow.ts";
import { linksCommand } from "./links.ts";
import { termsCommand } from "./terms.ts";
import { subtitlesCommand } from "./subtitles.ts";
import { askCommand } from "./ask.ts";
import { openCommand } from "./open.ts";
import { transcriptCommand } from "./transcript.ts";
import { answerCommand } from "./questions.ts";
import { changedLines, fromSchema, headline, offeredCommand } from "./tree.ts";
import {
  doneAsking,
  emit,
  escapeRawControls,
  Exit,
  exitCodes,
  forText,
  Json,
  NoInput,
  stderr,
  stdout,
} from "./out.ts";
import { inEnglish, language, say } from "./say.ts";
import { typedWords } from "@arroxy/os/commandLine";
import { hostCommand, hostConfig, hostLine, hostPrompt } from "@arroxy/os/hostCommand";
import { thisInstall } from "@arroxy/os/installKind";
import { checkout } from "@arroxy/os/dataFolder";
import type * as Adapter from "@arroxy/mcp/main";
import { everyProfileName, noNames, pickedIn, pickedQuery } from "@arroxy/client/names";
import { ChangedLines, Headline, Offered, plainWording, Wording, wordingOf } from "./words.ts";

const about = "Download and manage downloads through the Arroxy core";
const make = <S extends ReadonlyArray<Command.Command<any, any, any, any, any>>>(
  subcommands: S,
  description = about,
  examples: ReadonlyArray<Command.Command.Example> = [],
) =>
  Command.make("arroxy").pipe(
    Command.withDescription(description),
    Command.withSubcommands(subcommands),
    Command.withGlobalFlags([Json, NoInput]),
    Command.withExamples(examples),
  );
// Listed in every help; never run from here: `program` serves it before the core is reached.
const mcpListed = () => Command.make("mcp").pipe(Command.withDescription(say("mcp.about")));
// The commands that need no core, built when run.
const noCoreNeeded = () => make([daemon, agents(), mcpListed()]);

// The everyday jobs, for the help of a CLI that has the core's commands.
const everyday = [
  // A link that works as it is, so a newcomer can paste it and see it
  // download: YouTube's first video, 19 seconds, public since 2005.  In
  // double quotes: zsh refuses its `?` unquoted, and Command Prompt keeps
  // single quotes as part of the link.
  {
    command: 'arroxy add "https://www.youtube.com/watch?v=jNQXAC9IVRw"',
    description: "Download it, following it to the end",
  },
  {
    command: "arroxy plan --look-up <link>",
    description: "See what it holds, without downloading",
  },
  { command: "arroxy task list", description: "Your downloads" },
  {
    command: "arroxy task pause <id>",
    description: "Pause it, or several by their ids; resume, cancel and retry alike",
  },
  {
    command: "arroxy task list --count-by trouble",
    description: "What holds or failed many downloads at once, each with the command that fixes it",
  },
  { command: "arroxy answer <id>", description: "Answer a download's question" },
];
// With those of a core that searches sites, and of one that keeps what videos say, as `view` says.
const everydayOf = (view: SchemaView) => [
  ...everyday.slice(0, 1),
  ...(searchesFor(view)
    ? [
        {
          command: 'arroxy add --search "lofi mix"',
          description: "Search YouTube and download the top result",
        },
      ]
    : []),
  ...everyday.slice(1),
  ...(view.types.some((t) => t.type === "passage")
    ? [
        {
          command: "arroxy result list --text <words>",
          description: "Find what's said in your downloads, and when it's said",
        },
        {
          command: "arroxy transcript <id> --get",
          description: "Read what a download says, with times; its text is got the first time",
        },
      ]
    : []),
];

// A mistyped command gets its errors first, one line each, then the
// command that shows the rest, rather than its usage or the whole help:
// a command or flag it doesn't have is said in the CLI's own words, with
// the close ones effect/cli suggests; any other error in effect/cli's.
// A boolean flag typed bare leaves the word after it to the command, so a
// word that is no true or false after one is that flag's wrong value, which
// is said as such rather than as a stray argument.
const valueOfBoolean = (argv: ReadonlyArray<string>, event: { helpDoc: HelpDoc.HelpDoc }) => {
  const booleans = new Set(
    event.helpDoc.flags.filter((f) => f.type === "boolean").map((f) => f.name),
  );
  return (e: CliError.CliError): ReadonlyArray<CliError.CliError> => {
    if (e._tag !== "UnexpectedArgument") return [e];
    const stray: Array<string> = [];
    const wrong: Array<CliError.CliError> = [];
    for (const word of e.arguments) {
      const flag = argv[argv.indexOf(word) - 1];
      if (flag !== undefined && flag.startsWith("--") && booleans.has(flag.slice(2)))
        wrong.push(
          new CliError.InvalidValue({
            option: flag.slice(2),
            value: word,
            expected:
              plainWording.takes([{ code: "true_or_false", message: "true or false" }]) ??
              "true or false",
            kind: "flag",
          }),
        );
      else stray.push(word);
    }
    return [
      ...wrong,
      ...(stray.length > 0 ? [new CliError.UnexpectedArgument({ arguments: stray })] : []),
    ];
  };
};
// A flag the command doesn't have may take a value, which the parse then
// reads as a command: that word is the unknown flag's, so only the flag's
// error is said.
const notValueOfUnknown = (
  argv: ReadonlyArray<string>,
  errors: ReadonlyArray<CliError.CliError>,
) => {
  const unknown = new Set(
    errors.flatMap((e) => (e._tag === "UnrecognizedOption" ? [e.option] : [])),
  );
  return (e: CliError.CliError) =>
    e._tag !== "UnknownSubcommand" || !unknown.has(argv[argv.indexOf(e.subcommand) - 1] ?? "");
};
// The other way round: the flags after a mistyped command are that command's,
// as `--value` is `setting set speed_limit`'s, so only the command's error is
// said.
const notFlagOfUnknown = (
  argv: ReadonlyArray<string>,
  errors: ReadonlyArray<CliError.CliError>,
) => {
  const commands = errors.flatMap((e) =>
    e._tag === "UnknownSubcommand" ? [argv.indexOf(e.subcommand)] : [],
  );
  const first = Math.min(...commands.filter((i) => i >= 0));
  return (e: CliError.CliError) =>
    e._tag !== "UnrecognizedOption" ||
    !(argv.findIndex((w) => w === e.option || w.startsWith(`${e.option}=`)) > first);
};
const suggested = (sentence: string, close: ReadonlyArray<string>) =>
  close.length === 0
    ? sentence
    : `${sentence} ${say("main.didYouMean", {
        names: new Intl.ListFormat(language(), { type: "disjunction" }).format(close),
      })}`;
// The flags of the command a typed flag is the front of, as `--quality` is of
// `--quality.height` and `--quality.frame-rate`, or `--filter.duration` of
// `--filter.duration-min`: edit distance names none of them, though the typed
// flag is what a newcomer types for the group.  Only the flags of the command
// the error names: the help is that of the end of the path, which a flag
// typed before a subcommand is not for.  The first few, in the order the help
// lists them: an error stays short, and the line after it shows the command
// that lists the rest.
const GROUP_HINTS = 3;
const groupOf = (
  typed: string,
  at: ReadonlyArray<string> | undefined,
  path: ReadonlyArray<string>,
  flags: ReadonlyArray<{ readonly name: string }>,
) =>
  at === undefined || at.length !== path.length || at.some((word, i) => word !== path[i])
    ? []
    : flags
        .map((f) => `--${f.name}`)
        .filter((name) => name.startsWith(`${typed}.`) || name.startsWith(`${typed}-`))
        .slice(0, GROUP_HINTS);
const lineOf =
  (path: ReadonlyArray<string>, flags: ReadonlyArray<{ readonly name: string }>) =>
  (e: CliError.CliError): string =>
    e._tag === "UnknownSubcommand"
      ? suggested(
          say("main.noCommand", {
            command: (e.parent ?? ["arroxy"]).join(" "),
            name: e.subcommand,
          }),
          e.suggestions,
        )
      : e._tag === "UnrecognizedOption"
        ? suggested(
            say("main.noFlag", { command: (e.command ?? ["arroxy"]).join(" "), flag: e.option }),
            e.suggestions.length > 0 ? e.suggestions : groupOf(e.option, e.command, path, flags),
          )
        : e.message
            .split("\n")
            .map((l) => l.trim())
            .filter((l) => l !== "")
            .join(" ");
// A mistyped command or flag ends as any usage error does: its words and the
// command that shows the rest on stderr, or under `--json` one `usage` error
// object on stdout, without that command (`usage`).
const presenterFor = (argv: ReadonlyArray<string>): CliOutput.Presenter => ({
  present: (event) =>
    event._tag === "InvalidInvocation"
      ? Effect.flatMap(asksJson(argv).pipe(Effect.provide(NodeServices.layer)), (json) => {
          const said = event.errors.filter(notValueOfUnknown(argv, event.errors));
          const lines = () =>
            said
              .filter(notFlagOfUnknown(argv, said))
              .flatMap(valueOfBoolean(argv, event))
              .map(lineOf(event.commandPath, event.helpDoc.flags));
          const errors = json ? inEnglish(lines) : lines();
          return json
            ? stdout(
                escapeRawControls(
                  JSON.stringify({
                    type: "error",
                    value: { code: "usage", message: errors.join(" ") },
                  }),
                ),
              )
            : Console.error(
                [
                  ...errors,
                  say("main.everythingItTakes", {
                    command: `${event.commandPath.join(" ")} --help`,
                  }),
                ].join("\n"),
              );
        })
      : CliOutput.defaultPresenter.present(event),
});

// effect/cli's own global flags that do something here: its `--wizard`
// asks y/N for every flag a command has, ignoring `--no-input`, and its
// `--log-level` sets the level of logs this CLI never writes.
const cliConfig = CliConfig.layer({
  builtIns: [GlobalFlag.Help, GlobalFlag.Version, GlobalFlag.Completions],
});

// The command or flag `argv` names that only `later`'s commands have, as typed
// from `arroxy` on: one an error says there is none of, or the word after the
// command whose help was shown in its place.  A command's own help tells what
// it has, so nothing here knows how a view makes commands.
const comesLater = (
  shown: ReadonlyArray<CliOutput.Presenter.Event>,
  argv: ReadonlyArray<string>,
  later: () => SchemaView | undefined,
) =>
  Effect.gen(function* () {
    const named = shown.flatMap((event) => {
      if (event._tag === "Version") return [];
      if (event._tag === "InvalidInvocation")
        return event.errors.flatMap((e) =>
          e._tag === "UnknownSubcommand"
            ? [{ at: e.parent ?? ["arroxy"], name: e.subcommand }]
            : e._tag === "UnrecognizedOption"
              ? [{ at: e.command ?? ["arroxy"], name: e.option.split("=")[0]! }]
              : [],
        );
      const name = words(argv)[event.commandPath.length - 1];
      return name === undefined ? [] : [{ at: event.commandPath, name }];
    });
    const view = named.length === 0 ? undefined : later();
    if (view === undefined) return undefined;
    const root = commandsOf(view);
    for (const { at, name } of named) {
      let doc: HelpDoc.HelpDoc | undefined;
      yield* Command.runWith(root, { version: APP_VERSION })([...at.slice(1), "--help"]).pipe(
        Effect.provide(
          CliOutput.layerPresenter({
            present: (e) => Effect.sync(() => void (doc = e._tag === "Help" ? e.helpDoc : doc)),
          }),
        ),
        Effect.ignore,
      );
      const has =
        doc?.flags.some((f) => `--${f.name}` === name) === true ||
        doc?.subcommands?.some((g) => g.commands.some((c) => c.name === name)) === true;
      if (has) return [...at, name].join(" ");
    }
    return undefined;
  });

// The words that name a command: neither a flag nor the value of a global
// flag that takes one, effect/cli's `--completions`; this CLI's own global
// flags take none.
const valued = ["--completions"];
const words = (argv: ReadonlyArray<string>) =>
  argv.filter((a, i) => !a.startsWith("-") && !valued.includes(argv[i - 1] ?? ""));
const help = (argv: ReadonlyArray<string>) => argv.includes("--help") || argv.includes("-h");
// A completion script is built from the commands the core serves, so it
// needs one, as every command but help does.
const completions = (argv: ReadonlyArray<string>) =>
  argv.some((a) => a === "--completions" || a.startsWith("--completions="));

// Whether `argv` asks for JSON, as effect/cli reads the global `--json`
// (`--json`, `--json=false`, `--json true`), for what a run prints before
// the core's commands exist (no core, or a schema no command can be built
// from) and for a mistyped command's error, which the presenter prints.  An
// action global flag runs before the parser meets the commands it doesn't
// know yet, and only reports the flag's value; nothing else prints.
const asksJson = (argv: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    let json = false;
    const probe = Command.make("arroxy").pipe(
      Command.withGlobalFlags([
        GlobalFlag.Action({ flag: Json.flag, run: (v) => Effect.sync(() => void (json = v)) }),
      ]),
    );
    yield* Command.runWith(probe, { version: APP_VERSION })(argv).pipe(
      Effect.provide(CliConfig.layer({ builtIns: [] })),
      Effect.provide(CliOutput.layerPresenter({ present: () => Effect.void })),
      Effect.ignore,
    );
    return json;
  });

// One core's commands, which its schema serves.
export const commandsOf = (view: SchemaView) =>
  make(
    [
      addCommand(view),
      planCommand(view),
      answerCommand(view),
      linksCommand,
      termsCommand,
      ...(view.types.some((t) => t.type === "passage")
        ? [transcriptCommand(view), subtitlesCommand]
        : []),
      ...(view.types.some((t) => t.type === "text_model") ? [openCommand] : []),
      ...(view.types.some((t) => t.type === "ai_chat") ? [askCommand(view)] : []),
      daemon,
      agents(),
      mcpListed(),
      ...raw,
      ...fromSchema(view),
    ],
    about,
    everydayOf(view),
  );

// Runs `argv` against one core's commands, worded as that core names its
// sites and tools, reading the core's text as printable unless the run
// prints JSON.  `root`: those commands, where the caller has built them.
// `later`: the view with what comes in a later release (`laterView`), which a
// command or flag this core lacks is looked for in before it is said to be
// mistyped.
export const online = (
  view: SchemaView,
  argv: ReadonlyArray<string>,
  root = commandsOf(view),
  later: () => SchemaView | undefined = () => undefined,
) => {
  const shown: Array<CliOutput.Presenter.Event> = [];
  return Command.runWith(root, { version: APP_VERSION })(argv).pipe(
    Effect.provide(
      CliOutput.layerPresenter({ present: (event) => Effect.sync(() => void shown.push(event)) }),
    ),
    Effect.exit,
    Effect.flatMap((ended) =>
      Effect.gen(function* () {
        const name = yield* comesLater(shown, argv, later);
        if (name !== undefined) {
          const told = () => say("main.comesLater", { name });
          yield* emit("error", { code: "comes_later", message: inEnglish(told) }, told).pipe(
            Effect.provideService(Json, yield* asksJson(argv)),
          );
          return yield* new Exit({ code: exitCodes.failed });
        }
        for (const event of shown) yield* presenterFor(argv).present(event);
        return yield* ended;
      }),
    ),
    // A command that refused what it was given ends with the command that
    // shows everything it takes, as a mistyped one does (`presenterFor`).
    Effect.tapError((e) =>
      e instanceof Exit && (e.code === exitCodes.usage || e.help === true)
        ? Effect.flatMap(asksJson(argv), (json) =>
            json
              ? Effect.void
              : stderr(
                  say("main.everythingItTakes", { command: `${commandPath(root, argv)} --help` }),
                ),
          )
        : Effect.void,
    ),
    Effect.provideService(Wording, wordingOf(view.names, view.choices, view.types)),
    Effect.provideService(Offered, (record, action) => offeredCommand(view, record, action)),
    Effect.provideService(Headline, headline),
    Effect.provideService(ChangedLines, (r, changed, w) => changedLines(view, r, changed, w)),
    Effect.updateService(Core, (c) => forText(c, view.names.picked)),
    // A size typed anywhere in a call goes as bytes, a raw call's and an
    // action's slot included.
    Effect.updateService(Core, (c) => ({
      ...c,
      call: (method, payload) => c.call(method, view.typedBytes(method, payload)),
    })),
    Effect.provide(cliConfig),
  );
};

// The command `argv` runs, as its help is asked for: the words that name
// commands, down the tree from the root.
const commandPath = (root: Command.Command.Any, argv: ReadonlyArray<string>) => {
  const path = ["arroxy"];
  let at = root;
  for (const word of words(argv)) {
    const next = at.subcommands.flatMap((g) => g.commands).find((c) => c.name === word);
    if (next === undefined) break;
    path.push(word);
    at = next;
  }
  return path.join(" ");
};

// The adapter's code: in a package, its one file beside the command's entry
// script, bundled whole (packages/shell/package/bundle.ts); else its source.
// Named through a variable, so the bundler leaves it out of the command's
// own files.
const adapter =
  checkout === undefined
    ? pathToFileURL(path.join(path.dirname(path.resolve(process.argv[1] ?? "")), "mcp.js")).href
    : "@arroxy/mcp/main";

// `arroxy mcp`: the adapter (`packages/mcp`), served over this process's stdio
// until the host closes it.  Run in a terminal, or asked for help, it says what
// it is for and ends, since nothing there speaks MCP to it; given anything
// else, it refuses.
const mcp = (argv: ReadonlyArray<string>, folder: string) =>
  Effect.gen(function* () {
    const command = "arroxy mcp";
    if (help(argv)) return yield* Console.log(mcpHelp(command));
    // A host starts it with `mcp` alone, so another word is a mistake, which
    // must not start serving MCP on a stdin that is a pipe.
    const extra = argv.slice(argv.indexOf("mcp") + 1)[0];
    if (extra !== undefined) {
      yield* stderr(
        `${say("mcp.noArguments", { command, argument: extra })}\n${say("main.everythingItTakes", { command: `${command} --help` })}\n`,
      );
      return yield* Effect.fail(new Exit({ code: exitCodes.usage }));
    }
    if (process.stdin.isTTY) {
      yield* stderr(
        `${say("mcp.terminal", { command })}\n${say("main.everythingItTakes", { command: `${command} --help` })}\n`,
      );
      return yield* Effect.fail(new Exit({ code: exitCodes.usage }));
    }
    const { serve } = (yield* Effect.promise(() => import(adapter))) as typeof Adapter;
    serve(folder);
    return yield* Effect.never;
  });

// What an agent host runs for this install: the shim that started this
// run, which names itself in `ARROXY_COMMAND` (packages/shell/src/command.ts),
// else this run's binary and script, with the data folder this run reaches
// when `ARROXY_DATA` set it, since a host's environment lacks a terminal's.
const thisRunsHost = () => {
  const shim = process.env["ARROXY_COMMAND"];
  return hostCommand({
    shim: shim !== undefined && path.isAbsolute(shim) && fs.existsSync(shim) ? shim : undefined,
    runtime: process.execPath,
    entry: path.resolve(process.argv[1] ?? ""),
    node: process.versions.electron === undefined,
    install: thisInstall(),
    // A host starts in a folder of its own, so a relative one is resolved here.
    data: process.env["ARROXY_DATA"] ? path.resolve(process.env["ARROXY_DATA"]) : undefined,
    env: process.env,
  });
};

// How to add Arroxy to an agent host, with what the host runs for this install.
const mcpHelp = (command: string) => {
  const host = thisRunsHost();
  if (host._tag === "unsupported")
    return `${say("mcp.about")}.\n\n${say(`mcp.unsupported.${host.reason}`)}`;
  const vars = Object.entries(host.env).map(([k, v]) => `${k}=${v}`);
  return [
    say("mcp.help", { command, config: hostConfig(host) }),
    vars.length === 0
      ? say("mcp.line", { line: hostLine(host) })
      : say("mcp.lineWith", { line: hostLine(host), env: vars.join(" ") }),
    say("mcp.permissions"),
  ].join("\n\n");
};

// `arroxy agents prompt`: the text the Agents screen's Copy prompt copies,
// for this install, which a coding agent follows to add Arroxy's MCP server
// to its own settings.  It needs no core, so the line the README and the
// site give (run it and follow it) works before the app has ever started a
// core; an install no host can keep a command for says why instead, exit 1.
const agents = () =>
  Command.make("agents").pipe(
    Command.withDescription(say("agents.about")),
    Command.withSubcommands([
      Command.make("prompt", {}, () =>
        Effect.gen(function* () {
          const host = thisRunsHost();
          if (host._tag === "runs")
            return yield* emit("prompt", { prompt: hostPrompt(host) }, () => hostPrompt(host));
          yield* emit("error", { code: "no_host_command", reason: host.reason }, () =>
            say(`mcp.unsupported.${host.reason}`),
          );
          return yield* Effect.fail(new Exit({ code: exitCodes.failed }));
        }),
      ).pipe(Command.withDescription(say("agents.prompt"))),
    ]),
  );

// `start` is how a run from the app opens it when no core runs, and
// `desktop` whether it finds a desktop to open it in, which a test sets.
export const program = (
  argv: ReadonlyArray<string>,
  start: Start | undefined = appStart,
  desktop: () => boolean = hasDesktop,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const first = words(argv)[0];
      // `--version` needs no core; `--help` reads the commands the core serves.
      if (first === "daemon" || first === "agents" || argv.includes("--version"))
        return yield* Command.runWith(noCoreNeeded(), { version: APP_VERSION })(argv);
      const folder = dataFolder();
      // Whether a command here starts a core, read once and only when a hint asks.
      let starts: StartsOnCommand | undefined;
      const opens = () =>
        (starts ??= start === undefined ? false : desktop() || ("noDesktop" as const));
      // The MCP adapter is a client of its own that connects at its first tool
      // call, never here: an agent host starts it before any core runs.
      if (first === "mcp") return yield* mcp(argv, folder);
      const helps = (first === undefined || help(argv)) && !completions(argv);
      // The top-level help with no core says so and how to start one, rather
      // than opening the app and waiting a start's minute: it can answer
      // without the core's commands.  A command's own help is its schema's,
      // so it opens the app as any command does.
      const json = yield* asksJson(argv);
      const look = helps && first === undefined;
      const session = yield* openSession(folder, { look, json }, start).pipe(
        Effect.map((s) => s as typeof s | undefined),
        Effect.catch((e) =>
          helps
            ? // Help without a core, whose description says why it lacks
              // the core's commands, indented as effect/cli indents its first line.
              // A command's own help needs the core, so it gets this one.
              Command.runWith(
                make(
                  [daemon, agents(), mcpListed()],
                  [about, "", ...commandsNeedCore(e, folder, look && opens()).split("\n")].join(
                    "\n  ",
                  ),
                  everyday,
                ),
                { version: APP_VERSION },
              )(first === undefined ? argv : ["--help"]).pipe(Effect.as(undefined))
            : noCore(e, folder).pipe(Effect.provideService(Json, json)),
        ),
      );
      if (session === undefined) return;
      // A core that refuses or fails the profiles leaves them named by key, and one that does the
      // picked folders leaves their paths as it gives them, which `--json` prints anyway: no error.
      const [record, profiles, picked] = yield* Effect.all(
        [
          session.call("get", { ref: { _tag: "schema" } }).pipe(
            Effect.catchTag("Refused", (r) => refused(r).pipe(Effect.provideService(Json, json))),
            Effect.catchTag("ConnectError", (e) =>
              noCore(e, folder).pipe(Effect.provideService(Json, json)),
            ),
          ),
          everyProfileName((q) => session.call("find", q)).pipe(
            Effect.catch(() => Effect.succeed(noNames.profiles)),
          ),
          json
            ? Effect.succeed(undefined)
            : session.call("get", pickedQuery).pipe(
                Effect.map(pickedIn),
                Effect.catch(() => Effect.succeed(undefined)),
              ),
        ],
        { concurrency: 3 },
      );
      const view = yield* Effect.try({
        try: () => readSchema(record as never),
        catch: (e) => e,
      }).pipe(
        Effect.catch((e) =>
          e instanceof SchemaUnreadable
            ? emit("error", { code: "schema_unreadable", missing: e.missing }, () =>
                say("main.schemaUnreadable", { message: e.message }),
              ).pipe(
                Effect.andThen(Effect.fail(new Exit({ code: exitCodes.noCore }))),
                Effect.provideService(Json, json),
              )
            : Effect.die(e),
        ),
      );
      // A core that went away mid-command is no core, whichever command ran.
      const named = { ...view.names, profiles, ...(picked === undefined ? {} : { picked }) };
      return yield* online({ ...view, names: named }, argv, undefined, () =>
        laterView(record as never),
      ).pipe(
        Effect.catchTag("ConnectError", (e) =>
          noCore(e, folder).pipe(Effect.provideService(Json, json)),
        ),
        Effect.provideService(Core, session),
        Effect.provideService(OpensApp, opens),
      );
    }),
  ).pipe(
    Effect.ensuring(doneAsking),
    Effect.provide(CliOutput.layerPresenter(presenterFor(argv))),
    Effect.provide(cliConfig),
    Effect.provide(NodeServices.layer),
  );

// The exit code a run ended with.
export const exitCode = (exit: EffectExit.Exit<unknown, unknown>): number => {
  if (EffectExit.isSuccess(exit)) return exitCodes.done;
  if (Cause.hasInterruptsOnly(exit.cause)) return exitCodes.stopped;
  const error = Cause.findErrorOption(exit.cause);
  if (error._tag === "Some") {
    if (error.value instanceof Exit) return error.value.code;
    if (CliError.isCliError(error.value)) return exitCodes.usage;
  }
  process.stderr.write(`${Cause.pretty(exit.cause)}\n`);
  return exitCodes.failed;
};

if (import.meta.main) {
  const fiber = Effect.runFork(program(typedWords(process.argv.slice(2))));
  process.once("SIGINT", () => Effect.runFork(Fiber.interrupt(fiber)));
  // A reader that stops early, as `head` does, ends the run quietly: what
  // ran stops, and the exit is 0.  A Unix tool dies of SIGPIPE (141) here;
  // exit 0 is this CLI's choice, so a script's `pipefail` doesn't fail on
  // `arroxy … | head`.  Windows' libuv reports the closed pipe as EOF.  A
  // closed stderr is ignored, with no exit of its own; any other error on
  // either stream is thrown and fails as before.
  const closed = (e: NodeJS.ErrnoException) => e.code === "EPIPE" || e.code === "EOF";
  let readerGone = false;
  process.stdout.on("error", (e: NodeJS.ErrnoException) => {
    if (!closed(e)) throw e;
    readerGone = true;
    Effect.runFork(Fiber.interrupt(fiber));
  });
  process.stderr.on("error", (e: NodeJS.ErrnoException) => {
    if (!closed(e)) throw e;
  });
  fiber.addObserver((exit) => {
    // Only the interrupt the handler sent is the reader's doing: a run that
    // ended on its own keeps its code.
    process.exitCode =
      readerGone && EffectExit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
        ? exitCodes.done
        : exitCode(exit);
  });
}

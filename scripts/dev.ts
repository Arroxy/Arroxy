// This checkout's dev daemon (CONTRIBUTING.md, Traps): a daemon of its own on
// the data folder this checkout's CLI reaches, `.dev/data` at the checkout's
// root unless ARROXY_DATA or `--data` names another, with a socket of its
// own, as every daemon has.  The command line of @arroxy/dev, which starts
// and stops it (packages/dev/src/daemon.ts) and builds its scenarios
// (scenarios.ts).
//
//   pnpm dev start [--data <folder>] [--seed <folder>] [--as-release] [-- <daemon flags>]
//   pnpm dev start --scenario <name> [--as-release]
//   pnpm dev stop [--data <folder> | --scenario <name>]
//   pnpm dev site [--scenario <name> | --data <folder>] <lever> [<arguments>]
//   pnpm dev app --scenario <name> [--reset]
//   pnpm dev sheet
//
// `start` starts it in the background and returns once it is ready, or says
// why it isn't; one already running is left as it is.  `--seed` first
// copies a folder into an empty data folder with every link followed, so the
// dev daemon never writes through one to the original; it refuses a folder a
// running core holds, whose database a copy could tear, and leaves no half
// copy behind.  Flags after `--` go to the daemon (packages/core/src/main.ts),
// such as `--tools <folder>`.  ARROXY_DEV_TOOLS, a dev tools cache that
// scripts/tools/build.ts built, is the daemon's tools list unless those flags
// name one.  Paths are read from the folder pnpm ran in.
//
// `--scenario` builds a named state instead, on a folder of its own,
// `.dev/scenarios/<name>/`, made anew at each start: one running there is
// stopped first.  It takes no seed, data folder or daemon flags: a scenario
// builds its whole state itself, offline.
//
// `--as-release` turns off what a release turns off (packages/contract/src/areas.ts,
// `offInRelease`), to see a screen as its users will.  A data folder is one or the
// other's: a core with every area on leaves a database newer than a release's.
//
// `stop` sends `stop`, so the daemon drains as on Quit, and returns once it
// and a scenario's fixture site have exited.
//
// `site` pulls a lever of the fixture site a scenario runs beside its
// daemon (packages/dev/src/levers.ts): the scenario named, or the one whose
// data folder `--data` names, else the one running.
//
// `app` opens this checkout's desktop app on a scenario, built first unless
// it runs, or anew with `--reset` (packages/dev/src/app.ts); the dev app's
// Scenarios menu runs it.  ARROXY_DEV_AFTER_PID, which that menu's Reset
// sets, is an app whose window lock the new app must wait for: it ends as
// its scenario is built anew.
//
// `sheet` serves every scenario's snapshot, a click opening it in the app
// (packages/renderer/dev/catalog/sheet.ts); the app's "Show all
// scenarios…" shows it in a window.
//
// Exit codes: 0 done, 1
// not done, 64 usage.

import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { cliCommand, devCommand, helpCommand } from "../packages/cli/src/core.ts";
import { commandLine, shellWord } from "../packages/os/src/commandLine.ts";
import {
  buildRenderer,
  KEPT,
  freePort,
  openApp,
  rendererBuilt,
  scenarioCores,
  scenarioStart,
  toStop,
} from "../packages/dev/src/app.ts";
import { DRAIN_MS, type Started, startDaemon, stopDaemon } from "../packages/dev/src/daemon.ts";
import { leverHelp, type Pulled, pullLever } from "../packages/dev/src/levers.ts";
import { runScenario, scenarios, stopScenario } from "../packages/dev/src/scenarios.ts";
import { runningSite } from "../packages/dev/src/site.ts";
import { devDataFolder } from "../packages/os/src/dataFolder.ts";
import { withDevTools } from "../packages/os/src/devTools.ts";
import { lockHeld, lockHeldSettled } from "../packages/os/src/lock.ts";

const root = path.join(import.meta.dirname, "..");
// This checkout's own, never a real user's, whatever the CLI would reach.
const dataFolder = () => process.env["ARROXY_DATA"] ?? devDataFolder(root);
const scenarioFolder = (name: string) => path.join(root, ".dev", "scenarios", name);
const names = Object.keys(scenarios).join(", ");
const usage = `usage: pnpm dev start [--data <folder>] [--seed <folder>] [--as-release] [-- <daemon flags>]
       pnpm dev start --scenario <name> [--as-release]
       pnpm dev stop [--data <folder> | --scenario <name>]
       pnpm dev site [--scenario <name> | --data <folder>] <lever> [<arguments>]
       pnpm dev app --scenario <name> [--reset]
       pnpm dev sheet
Starts or stops this checkout's dev daemon, or flips a scenario's fixture site.
For example: pnpm dev start, then pnpm arroxy --help
Or a ready-made state: pnpm dev start --scenario item-question

  --data <folder>    the data folder, instead of ${dataFolder()}
  --seed <folder>    first copy <folder> into the empty data folder, links followed
  --scenario <name>  build a named state on a data folder of its own, offline:
                     ${names}
  -- <flags>         pass the rest to the daemon, such as --tools <folder>
Real tools: set ARROXY_DEV_TOOLS to a cache scripts/tools/build.ts built, served at its --base-url.
Levers: pnpm dev site --help
The desktop app on a scenario: pnpm dev app --scenario item-question (pnpm dev app --help)
Every scenario, to pick one by sight: pnpm dev sheet`;
const siteUsage = () => {
  return [
    "usage: pnpm dev site [--scenario <name> | --data <folder>] <lever> [<arguments>]",
    "Flips the fixture site a scenario runs beside its dev daemon, without a restart:",
    "the scenario named, or the one on the data folder named, else the one running.",
    "For example: pnpm dev site rate-limit off",
    "",
    ...leverHelp().flatMap((l) => [`  ${l.name} ${l.usage}`.trimEnd(), `      ${l.doc}`]),
  ].join("\n");
};
const appUsage = `usage: pnpm dev app --scenario <name> [--reset]
Opens this checkout's desktop app on a scenario, building it first unless it runs,
and the app's window first unless it is built from this code.
Each scenario has an app of its own; at most ${KEPT} run at once, so opening
another stops the one opened longest ago. The app's Scenarios menu does the same.
  --reset  build the scenario anew, even while it runs
Scenarios: ${names}`;
const wrong = (why: string, help = "pnpm dev --help") => {
  console.error(`${why}\nFull help: ${help}`);
  return 64;
};
const SITE_HELP = "pnpm dev site --help";

// A path as the person typed it: from the folder pnpm ran in, under
// `pnpm dev`, else from this process's own.
const fromCaller = (p: string) =>
  path.resolve(
    process.env["npm_lifecycle_event"] === "dev"
      ? (process.env["INIT_CWD"] ?? process.cwd())
      : process.cwd(),
    p,
  );

// Copies `from` to `to` with every link followed, so the copy holds no link
// (Node 24's `cpSync` keeps links below the top even with `dereference`).
// What is neither a folder nor a file, such as a socket, stays behind.
const copyFollowing = (from: string, to: string, folders: ReadonlySet<string> = new Set()) => {
  const stat = fs.statSync(from);
  if (stat.isFile()) fs.copyFileSync(from, to);
  if (!stat.isDirectory()) return;
  const real = fs.realpathSync(from);
  if (folders.has(real)) throw new Error(`${from} links back to a folder that holds it`);
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from))
    copyFollowing(path.join(from, name), path.join(to, name), new Set([...folders, real]));
};

// Copies `seed` into the empty folder `data`, following links; why it
// didn't, when it didn't.
const seedInto = (seed: string, data: string): string | undefined => {
  if (!fs.existsSync(seed)) return `No folder to seed from at ${seed}`;
  const inside = path.relative(seed, data);
  if (!inside.startsWith("..") && !path.isAbsolute(inside))
    return `Not seeded: ${data} is inside ${seed}, so the copy would copy itself.`;
  if (fs.existsSync(data) && fs.readdirSync(data).length > 0)
    return `Not seeded: ${data} already holds data. Remove it to seed it again.`;
  if (lockHeld(seed) !== false)
    return `Not seeded: a core is running on ${seed}. Stop it first, or seed from a copy.`;
  try {
    copyFollowing(seed, data);
    return undefined;
  } catch (e) {
    fs.rmSync(data, { recursive: true, force: true });
    return `Not seeded: ${(e as Error).message}`;
  }
};

// Says how a start went; its exit code.
const told = (data: string, started: Started): number => {
  const stopIt = `Stop it: ${devCommand(root, "stop", data)}`;
  switch (started._tag) {
    case "ready":
      console.log(
        [
          `This checkout's dev daemon is ready: pid ${started.pid}, data ${data}.`,
          // Its route is direct, so a fixture link finds no site and waits
          // to try again, as a real site that can't be reached does.
          "It downloads from real sites. The fixture site (fixture.test) runs only beside a scenario: pnpm dev start --scenario <name>.",
          `Use it: ${helpCommand(root, data)}`,
          stopIt,
          `Its log: ${started.log}`,
        ].join("\n"),
      );
      return 0;
    case "running":
      console.log(
        `This checkout's dev daemon is already running${started.pid === undefined ? "" : `: pid ${started.pid}`}, data ${data}.\n${stopIt}`,
      );
      return 0;
    case "cant_work":
      console.error(
        `The dev daemon started but can't work: ${started.why}. It stays up to tell clients why.\n${stopIt}\nIts log: ${started.log}`,
      );
      return 1;
    case "not_started":
      console.error(`The dev daemon didn't start: ${started.why}.\nIts log: ${started.log}`);
      return 1;
  }
};

const start = async (
  data: string,
  seed: string | undefined,
  flags: ReadonlyArray<string>,
  asRelease: boolean,
): Promise<number> => {
  if (seed !== undefined) {
    const held = lockHeldSettled(data);
    if (held === true) {
      console.error(
        `Not seeded: a dev daemon is running on ${data}. Stop it first: ${devCommand(root, "stop", data)}`,
      );
      return 1;
    }
    if (held === undefined) {
      console.error(
        `Not seeded: the lock of ${data} can't be read, so whether a dev daemon runs there is unknown. Look at that folder's permissions.`,
      );
      return 1;
    }
    const why = seedInto(seed, data);
    if (why !== undefined) {
      console.error(why);
      return 1;
    }
  }
  // A dev core has every area on (areas.ts) but for the `released` scenario's and `--as-release`.
  return told(
    data,
    await startDaemon(
      data,
      withDevTools(asRelease ? flags : ["--all-areas", ...flags], process.env, fromCaller(".")),
    ),
  );
};

const startScenario = async (name: string, asRelease = false): Promise<number> => {
  const folder = scenarioFolder(name);
  const stopIt = `Stop it: pnpm dev stop --scenario ${name}`;
  const ran = await runScenario(name, folder, undefined, asRelease);
  const logs = `Its logs: ${path.join(folder, "daemon.log")}, ${path.join(folder, "site.log")}`;
  switch (ran._tag) {
    case "last_not_stopped":
      console.error(`The scenario's last dev daemon didn't stop, so it can't be made anew.`);
      return 1;
    case "no_daemon":
      if (ran.started._tag === "running") {
        console.error(`Another dev daemon took ${ran.data} as this one started. Try again.`);
        return 1;
      }
      return told(ran.data, ran.started);
    case "not_offline":
      console.error(
        ran.stopped
          ? `The scenario ${name} couldn't take its daemon offline, so it stopped it: ${ran.why}\n${logs}`
          : `The scenario ${name} couldn't take its daemon offline, and the daemon didn't stop: ${ran.why}\n${stopIt}\n${logs}`,
      );
      return 1;
    case "not_reached":
      console.error(
        [
          `The scenario ${name} didn't reach its state: ${ran.why}`,
          `Its dev daemon and fixture site stay up, to look at: ${helpCommand(root, ran.data)}`,
          stopIt,
          logs,
        ].join("\n"),
      );
      return 1;
    case "reached":
      console.log(
        [
          `Scenario ${name}: ${ran.about}.`,
          `${ran.refs.length === 1 ? "Its task" : "Its tasks"}: ${ran.refs.map((t) => String(t["id"])).join(", ")}`,
          `See ${ran.refs.length === 1 ? "it" : "them"}: ${cliCommand(root, ran.data, ran.refs.length === 1 ? ["task", "show", String(ran.refs[0]!["id"])] : ["task", "list"])}`,
          ...(ran.next === undefined
            ? []
            : [
                "Move it on:",
                ...ran.next.map(
                  (step) =>
                    `  ${"site" in step ? commandLine(["pnpm", "dev", "site", "--scenario", name, ...step.site]) : cliCommand(root, ran.data, step.cli)}`,
                ),
              ]),
          stopIt,
          logs,
        ].join("\n"),
      );
      return 0;
  }
};

const stop = async (data: string, scenario: string | undefined): Promise<number> => {
  const stopped = await (scenario === undefined
    ? stopDaemon(data)
    : stopScenario(scenarioFolder(scenario)));
  switch (stopped._tag) {
    case "none":
      console.log("No dev daemon is running");
      return 0;
    case "stopped":
      console.log("Stopped");
      return 0;
    case "still_holds":
      console.error(
        `The dev daemon still holds ${data} ${DRAIN_MS / 1000} s after it was asked to stop. Once it no longer answers, ${scenario === undefined ? devCommand(root, "stop", data) : `pnpm dev stop --scenario ${scenario}`} kills it.`,
      );
      return 1;
    case "not_stopped":
      return 1;
  }
};
// The scenarios whose fixture site runs now.
const runningScenarios = async () => {
  const all = path.join(root, ".dev", "scenarios");
  const names = fs.existsSync(all) ? fs.readdirSync(all) : [];
  const sites = await Promise.all(names.map((name) => runningSite(path.join(all, name))));
  return names.filter((_, i) => sites[i] !== undefined);
};

// `data`: the data folder of a scenario built elsewhere, as a journey builds
// one; its fixture site runs beside it.
const site = async (
  named: string | undefined,
  data: string | undefined,
  lever: string | undefined,
  args: ReadonlyArray<string>,
): Promise<number> => {
  if (lever === undefined)
    return wrong("Which lever? For example: pnpm dev site rate-limit off", SITE_HELP);
  if (data !== undefined) return pulled(data, await pullLever(data, lever, args));
  const running = await runningScenarios();
  const scenario = named ?? (running.length === 1 ? running[0] : undefined);
  if (scenario === undefined) {
    console.error(
      running.length === 0
        ? "No scenario's fixture site is running. Start one: pnpm dev start --scenario <name>"
        : `Several scenarios run: ${running.join(", ")}. Name one: pnpm dev site --scenario <name> ${[lever, ...args].map((w) => shellWord(w)).join(" ")}`,
    );
    return 1;
  }
  return pulled(
    `the scenario ${scenario}`,
    await pullLever(path.join(scenarioFolder(scenario), "data"), lever, args),
    scenario,
  );
};

// Says how pulling a lever on `where`'s fixture site went.
const pulled = (where: string, how: Pulled, scenario?: string): number => {
  switch (how._tag) {
    case "no_site":
      console.error(
        scenario === undefined
          ? `No scenario's fixture site runs beside ${where}.`
          : `No fixture site runs beside ${where}. Start it: pnpm dev start --scenario ${scenario}`,
      );
      return 1;
    case "core_refused":
      console.error(`Signed in at the fixture site, but the core took no sign-in: ${how.why}`);
      return 1;
    case "refused":
      return wrong(`Not pulled: ${how.why}`, SITE_HELP);
    case "pulled":
      if (how.signedIn !== undefined)
        console.log(`Signed in as ${how.signedIn} at the fixture site; the core has the sign-in.`);
      else if (Array.isArray(how.result)) for (const line of how.result) console.log(String(line));
      else if (how.result !== null) console.log(JSON.stringify(how.result));
      else console.log(`Done, on the fixture site beside ${where}.`);
      return 0;
  }
};

// Waits up to 30 s for the process `pid` to end.
const ended = async (pid: number) => {
  for (let i = 0; i < 150; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((done) => setTimeout(done, 200));
  }
};

const app = async (name: string, reset: boolean): Promise<number> => {
  if (!rendererBuilt()) {
    console.log("Building the app's window: none is built from this code yet.");
    try {
      await buildRenderer();
    } catch (e) {
      console.error(`The app's window didn't build: ${e instanceof Error ? e.message : String(e)}`);
      return 1;
    }
  }
  const data = path.join(scenarioFolder(name), "data");
  const todo = scenarioStart(reset, reset ? undefined : lockHeldSettled(data));
  if (todo === "unreadable") {
    console.error(
      `The scenario ${name}'s lock can't be read (${data}), so whether its core runs is unknown: nothing was started. Look at that folder's permissions.`,
    );
    return 1;
  }
  if (todo === "start") {
    for (const other of toStop(scenarioCores(), name)) {
      console.log(`Stopping the scenario ${other}: at most ${KEPT} run at once.`);
      await stopScenario(scenarioFolder(other));
    }
    const built = await startScenario(name);
    if (built !== 0) return built;
  }
  const after = Number(process.env["ARROXY_DEV_AFTER_PID"]);
  if (Number.isInteger(after) && after > 0) await ended(after);
  // Where the scenario's snapshot shows, if not Downloads: the app opens there too.
  const where = scenarios[name]?.shows;
  const port = where === undefined ? undefined : await freePort();
  const opened = openApp(name, port);
  console.log(`The app is open on the scenario ${name}.`);
  if (where !== undefined && port !== undefined) {
    // An app already open there ends this launch, and stays where it is.
    const gone = new Promise((done) => {
      opened.once("exit", done);
      opened.once("error", done);
    });
    try {
      const { showInApp } = await import("../packages/renderer/dev/catalog/showInApp.ts");
      await showInApp(port, where, gone);
    } catch (e) {
      console.error(
        `The app is open, but its window didn't move to where the scenario shows: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  return 0;
};

const appCommand = async (rest: ReadonlyArray<string>): Promise<number> => {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...rest],
      options: {
        scenario: { type: "string" },
        reset: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    return wrong((e as Error).message, "pnpm dev app --help");
  }
  const { values } = parsed;
  if (values.help === true) {
    console.log(appUsage);
    return 0;
  }
  const scenario = values.scenario;
  if (scenario === undefined)
    return wrong(
      "Which scenario? For example: pnpm dev app --scenario item-question",
      "pnpm dev app --help",
    );
  if (scenarios[scenario] === undefined)
    return wrong(`No scenario ${scenario}. Scenarios: ${names}`, "pnpm dev app --help");
  return app(scenario, values.reset === true);
};

// `pnpm dev site`'s own flags come before the lever; every word from the
// lever on is the lever's, passed through unread, even one starting with -.
const siteCommand = async (rest: ReadonlyArray<string>): Promise<number> => {
  let scenario: string | undefined;
  let data: string | undefined;
  let i = 0;
  for (; i < rest.length; i++) {
    const flag = rest[i]!;
    if (flag === "--help" || flag === "-h") {
      console.log(siteUsage());
      return 0;
    }
    if (flag !== "--scenario" && flag !== "--data") {
      if (flag.startsWith("-")) return wrong(`pnpm dev site doesn't take: ${flag}`, SITE_HELP);
      break;
    }
    const value = rest[++i];
    if (value === undefined) return wrong(`${flag} needs a value`, SITE_HELP);
    if (flag === "--scenario") scenario = value;
    else data = value;
  }
  if (scenario !== undefined && scenarios[scenario] === undefined)
    return wrong(`No scenario ${scenario}. Scenarios: ${names}`, SITE_HELP);
  if (scenario !== undefined && data !== undefined)
    return wrong("pnpm dev site takes --scenario or --data, not both", SITE_HELP);
  const [lever, ...args] = rest.slice(i);
  return site(scenario, data === undefined ? undefined : fromCaller(data), lever, args);
};

const main = async (): Promise<number> => {
  const argv = process.argv.slice(2);
  if (argv[0] === "site") return siteCommand(argv.slice(1));
  if (argv[0] === "app") return appCommand(argv.slice(1));
  if (argv[0] === "sheet") {
    const { sheetCommand } = await import("../packages/renderer/dev/catalog/sheet.ts");
    return sheetCommand(argv.slice(1), wrong);
  }
  const dashes = argv.indexOf("--");
  const daemonFlags = dashes < 0 ? undefined : argv.slice(dashes + 1);
  let parsed;
  try {
    parsed = parseArgs({
      args: dashes < 0 ? argv : argv.slice(0, dashes),
      allowPositionals: true,
      options: {
        data: { type: "string" },
        seed: { type: "string" },
        scenario: { type: "string" },
        "as-release": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    const unknown = /^Unknown option '([^']+)'/.exec((e as Error).message)?.[1];
    return wrong(
      unknown === undefined
        ? (e as Error).message
        : `Not a dev flag: ${unknown}. Daemon flags go after --: pnpm dev start -- ${unknown}`,
    );
  }
  const { values, positionals } = parsed;
  const [command, ...extra] = positionals;
  if (values.help === true) {
    console.log(usage);
    return 0;
  }
  if (command === undefined) return wrong("Start or stop? For example: pnpm dev start");
  if (command !== "start" && command !== "stop") return wrong(`Not a dev command: ${command}`);
  const scenario = values.scenario;
  if (scenario !== undefined && scenarios[scenario] === undefined)
    return wrong(`No scenario ${scenario}. Scenarios: ${names}`);
  const unused = [
    ...extra,
    ...((command === "stop" || scenario !== undefined) && values.seed !== undefined
      ? ["--seed"]
      : []),
    ...(scenario !== undefined && values.data !== undefined ? ["--data"] : []),
    ...(command === "stop" && values["as-release"] !== undefined ? ["--as-release"] : []),
    ...((command === "stop" || scenario !== undefined) && daemonFlags !== undefined
      ? ["--", ...daemonFlags]
      : []),
  ];
  if (unused.length > 0)
    return wrong(
      `pnpm dev ${command}${scenario === undefined ? "" : " --scenario"} doesn't take: ${unused.join(" ")}`,
    );
  const data =
    scenario !== undefined
      ? path.join(scenarioFolder(scenario), "data")
      : values.data === undefined
        ? dataFolder()
        : fromCaller(values.data);
  if (command === "stop") return stop(data, scenario);
  if (scenario !== undefined) return startScenario(scenario, values["as-release"]);
  return start(
    data,
    values.seed === undefined ? undefined : fromCaller(values.seed),
    daemonFlags ?? [],
    values["as-release"] === true,
  );
};

if (path.resolve(process.argv[1] ?? "") === import.meta.filename) process.exitCode = await main();

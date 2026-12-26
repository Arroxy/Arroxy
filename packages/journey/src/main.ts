// The journey's command, which a machine under test runs on the installed
// app's own binary in Node mode, so it needs no Node of its own:
//
//   ELECTRON_RUN_AS_NODE=1 <app binary> journey.mjs [--attach] [--data <folder>] [--link <url>]
//     [--wait-update] [--step-limit <seconds>] [--app-log <file>] [--report <file>] [--leave-running]
//     [--emulated]
//     [--old-arroxy <settings.json> [--old-queue <queue.json>] [--old-cookies <Cookies>]]
//     [--saved-database <version.db> [--answered everything|startFresh]] [--expect-command yes|no]
//   ELECTRON_RUN_AS_NODE=1 <app binary> journey.mjs --cold without-core|with-core
//     --expect-command yes|no [--link <url>] [--report <file>]
//   ELECTRON_RUN_AS_NODE=1 <app binary> journey.mjs --serve-feed <folder> --port <n>
//     (`serveFeed.ts`: serves a folder of the bundle's own as an update feed on loopback,
//     writes `feed.ready` beside the bundle once it listens, and runs until stdin ends)
//   ELECTRON_RUN_AS_NODE=1 <app binary> journey.mjs --take-update [--app <program>] [--update-of new|old --feed <folder, from the bundle's own>] [--data <folder>] [--report <file>]
//     (`take.ts`: opens the app with its window and calls its Install, then waits for the
//     app to quit and a core to hold the folder again; a report of its own steps.  `--app`
//     names the installed app when this runs on another copy's binary, as on Windows, where
//     the update's installer ends every program that runs from the folder it installs into)
//
// It prints one JSON object, the report (`journey.ts`), or writes it to
// the file `--report` names, for a binary whose stdout reaches no one (the
// Windows portable's launcher passes on only the exit code), with the end of
// the core's and the app's logs as `logs` when a step failed, and exits 0 when
// every step passed, 1 when one failed, and 2 on arguments it doesn't take.
// The data folder is the one every client reaches unless `--data` names
// another.  `--wait-update` has the ready step wait until the core offers
// the newer release its feed lists, so the report says how this install
// takes it; while it waits, a line on stderr says so.  `--step-limit` lowers each step's limit to that many seconds;
// `--app-log` names the file the app the start opens writes its stdout to,
// and its stderr to that name with `.err` added.  `--leave-running` skips
// the quit step, reported `left running`, and leaves the core and the app
// running; the process still exits once its report is written.
// `--old-arroxy` stages the settings file it names as old Arroxy's folder
// before the start, which fails when that folder already exists (a clean
// machine has none), answers the first-start question with everything the
// `import` step, and has `old_folder` check the folder is unchanged once
// the core has quit (`journey.ts`, `Options`).  `--leave-running` with `--old-arroxy` is refused.
// `--old-queue` and `--old-cookies` add to that folder a download list old
// Arroxy wrote and its Explore's cookies, and with them the `window` step,
// which starts the app again and reads in its window what came.
// `--saved-database` makes the data folder from a release's saved database,
// its note `<version>.json` beside it, before the start, which fails when
// that folder holds more than an installer puts there, and has the `saved`
// step check that the core serves everything the note lists.  With
// `--attach` it is refused.
// `--answered`, with `--old-arroxy`, has that database's user be one who came
// from old Arroxy and answered that release's import question so.
// `--expect-command yes` adds the `command` step, which waits after ready
// until a new terminal finds the `arroxy` command the app's start puts on
// the PATH.
// `--emulated` says the machine emulates the package's processor, where the
// import's count may leave out a gone file (`journey.ts`, `Options`).
// `--cold` runs not the journey but the use-it-cold pass of what a newcomer
// does with the `arroxy` command (`cold.ts`), whose report it prints or
// writes the same way; with `with-core` the core must already run.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Duration, Effect } from "effect";
import { appExecutable } from "@arroxy/client/node/connect";
import { checkout, defaultDataFolder } from "@arroxy/os/dataFolder";
import { cold, type Phase } from "./cold.ts";
import { journey } from "./journey.ts";
import { serveFeed } from "./serveFeed.ts";
import { takeUpdate } from "./take.ts";

const USAGE =
  "usage: ELECTRON_RUN_AS_NODE=1 <app binary> journey.mjs [--attach] [--data <folder>] [--link <url>]" +
  " [--wait-update] [--step-limit <seconds>] [--app-log <file>] [--report <file>] [--leave-running] [--emulated]" +
  " [--old-arroxy <settings.json> [--old-queue <queue.json>] [--old-cookies <Cookies>]]" +
  " [--saved-database <version.db> [--answered everything|startFresh]] [--expect-command yes|no]\n" +
  "       journey.mjs --cold without-core|with-core --expect-command yes|no [--link <url>] [--report <file>]\n";

const usage = (message: string): never => {
  process.stderr.write(`${message}\n${USAGE}`);
  process.exit(2);
};

let values: {
  attach?: boolean;
  data?: string;
  link?: string;
  "wait-update"?: boolean;
  "step-limit"?: string;
  "app-log"?: string;
  report?: string;
  "leave-running"?: boolean;
  "old-arroxy"?: string;
  "old-queue"?: string;
  "old-cookies"?: string;
  answered?: string;
  "saved-database"?: string;
  cold?: string;
  "expect-command"?: string;
  emulated?: boolean;
  "take-update"?: boolean;
  app?: string;
  "serve-feed"?: string;
  port?: string;
  "update-of"?: string;
  feed?: string;
} = {};
try {
  ({ values } = parseArgs({
    options: {
      attach: { type: "boolean" },
      data: { type: "string" },
      link: { type: "string" },
      "wait-update": { type: "boolean" },
      "step-limit": { type: "string" },
      "app-log": { type: "string" },
      report: { type: "string" },
      "leave-running": { type: "boolean" },
      "old-arroxy": { type: "string" },
      "old-queue": { type: "string" },
      "old-cookies": { type: "string" },
      answered: { type: "string" },
      "saved-database": { type: "string" },
      cold: { type: "string" },
      "expect-command": { type: "string" },
      emulated: { type: "boolean" },
      "take-update": { type: "boolean" },
      app: { type: "string" },
      "serve-feed": { type: "string" },
      port: { type: "string" },
      "update-of": { type: "string" },
      feed: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  }));
} catch (e) {
  usage((e as Error).message);
}
const seconds = values["step-limit"] === undefined ? undefined : Number(values["step-limit"]);
if (seconds !== undefined && !(Number.isFinite(seconds) && seconds > 0))
  usage(`--step-limit takes a number of seconds above 0, not ${values["step-limit"]}`);

if (values["leave-running"] === true && values["old-arroxy"] !== undefined)
  usage("--old-arroxy checks the folder once the core has quit, which --leave-running skips");

if (values.attach === true && values["saved-database"] !== undefined)
  usage("--saved-database makes the data folder before the start, which --attach skips");

if (
  values["old-arroxy"] === undefined &&
  (values["old-queue"] !== undefined || values["old-cookies"] !== undefined)
)
  usage("--old-queue and --old-cookies go with --old-arroxy");
const { answered } = values;
if (answered !== undefined && answered !== "everything" && answered !== "startFresh")
  usage(`--answered takes everything or startFresh, not ${answered}`);
if (
  (answered !== undefined) !==
  (values["old-arroxy"] !== undefined && values["saved-database"] !== undefined)
)
  usage("--answered goes with both --old-arroxy and --saved-database, and they with it");

const phases: ReadonlyArray<string> = ["without-core", "with-core"];
if (values.cold !== undefined) {
  if (!phases.includes(values.cold))
    usage(`--cold takes without-core or with-core, not ${values.cold}`);
  if (values["expect-command"] !== "yes" && values["expect-command"] !== "no")
    usage("--cold needs --expect-command yes|no");
} else if (
  values["expect-command"] !== undefined &&
  values["expect-command"] !== "yes" &&
  values["expect-command"] !== "no"
)
  usage(`--expect-command takes yes or no, not ${values["expect-command"]}`);

const data = values.data ?? defaultDataFolder(checkout);

if (
  values["take-update"] !== true &&
  (values["update-of"] !== undefined || values.feed !== undefined || values.app !== undefined)
)
  usage("--app, --update-of and --feed go with --take-update");
if (values["update-of"] !== "old" && values.feed !== undefined)
  usage("--feed goes with --update-of old");
if (values["serve-feed"] !== undefined) {
  // The folder is taken from the bundle's own, as `--feed` is.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const feed = await serveFeed(
    path.resolve(here, values["serve-feed"]),
    "127.0.0.1",
    Number(values.port),
  );
  fs.writeFileSync(path.join(here, "feed.ready"), `${feed.url}\n`);
  // Serves until the machine's connection to it ends.
  process.stdin.on("end", () => process.exit(0)).resume();
  await new Promise<never>(() => {});
} else if (values["take-update"] === true) {
  const app =
    (values.app === undefined ? appExecutable : path.resolve(values.app)) ??
    usage("--take-update without --app runs on the installed app's binary in Node mode");
  const of = values["update-of"] ?? "new";
  if (of !== "new" && of !== "old") usage(`--update-of takes new or old, not ${of}`);
  if (of === "old" && values.feed === undefined)
    usage("--update-of old needs --feed <folder>, the folder served as old Arroxy's feed");
  const taken = await takeUpdate({
    app,
    data,
    of: of === "old" ? "old" : "new",
    // Taken from the folder the bundle sits in, since the machine's scripts
    // start the app somewhere of their own.
    ...(values.feed === undefined
      ? {}
      : { feed: path.resolve(path.dirname(fileURLToPath(import.meta.url)), values.feed) }),
    ...(values["app-log"] === undefined ? {} : { appLog: path.resolve(values["app-log"]) }),
  });
  const text = `${JSON.stringify(taken)}\n`;
  if (values.report !== undefined) fs.writeFileSync(values.report, text);
  else process.stdout.write(text);
  process.exit(taken.passed ? 0 : 1);
}

const report =
  values.cold === undefined
    ? await Effect.runPromise(
        journey({
          data,
          attach: values.attach === true,
          ...(values.link === undefined ? {} : { link: values.link }),
          waitUpdate: values["wait-update"] === true,
          leaveRunning: values["leave-running"] === true,
          command: values["expect-command"] === "yes",
          emulated: values.emulated === true,
          ...(values["old-arroxy"] === undefined
            ? {}
            : {
                oldArroxy: {
                  settings: path.resolve(values["old-arroxy"]),
                  ...(values["old-queue"] === undefined
                    ? {}
                    : { queue: path.resolve(values["old-queue"]) }),
                  ...(values["old-cookies"] === undefined
                    ? {}
                    : { cookies: path.resolve(values["old-cookies"]) }),
                },
              }),
          ...(answered === "everything" || answered === "startFresh" ? { answered } : {}),
          ...(values["saved-database"] === undefined
            ? {}
            : { savedDatabase: path.resolve(values["saved-database"]) }),
          onWait: (what) => void process.stderr.write(`Waiting for ${what}\n`),
          ...(seconds === undefined ? {} : { stepLimit: Duration.seconds(seconds) }),
          ...(values["app-log"] === undefined ? {} : { appLog: path.resolve(values["app-log"]) }),
          ...(appExecutable === undefined ? {} : { app: appExecutable }),
        }),
      )
    : await cold({
        phase: values.cold as Phase,
        data,
        expectCommand: values["expect-command"] === "yes",
        ...(values.link === undefined ? {} : { link: values.link }),
      });
// The end of a log, for the report of a run that failed: the machine it
// ran on may be gone by the time anyone reads it.
const endOf = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8").slice(-20_000);
  } catch {
    return undefined; // the run ended before anything wrote one
  }
};
const code = report.passed ? 0 : 1;
if (values.report !== undefined) {
  const app = values["app-log"];
  const logs = report.passed
    ? undefined
    : {
        core: endOf(path.join(data, "daemon.log")),
        // What the core itself logged, when it logged anything.
        ...(fs.existsSync(path.join(data, "core.log"))
          ? { coreLines: endOf(path.join(data, "core.log")) }
          : {}),
        ...(app === undefined ? {} : { app: endOf(app), appErrors: endOf(`${app}.err`) }),
      };
  fs.writeFileSync(values.report, `${JSON.stringify({ ...report, logs })}\n`);
  process.exit(code);
}
// Exits once the report is written: a pipe may take it after `write` returns.
process.stdout.write(`${JSON.stringify(report)}\n`, () => process.exit(code));

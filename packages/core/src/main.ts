// The daemon's entry point: `node main.ts --data <folder> [--tools <folder>]
// [--reports-url <url> [--channel <name>]] [--feedback-url <url>]
// [--mount-parent <folder>]…`.  On a computer the app starts it; on a
// server, whatever runs it does, with `UV_THREADPOOL_SIZE` set to 16 as the
// app sets it (`FILE_THREADS`, packages/os/src/environment.ts).  `--tools` names the tools list this
// build trusts (daemon.ts, ToolsSource); `--reports-url`, the collector
// usage reports go to, and `--channel`, how this install came (reports.ts):
// without a URL, as in dev, tests and source runs, none go out;
// `--feedback-url`, the address feedback goes to (feedback.ts), without
// which the core offers none;
// `--mount-parent`, a folder where drives mount beside the OS's own, as
// tests mark one; `--fixture-site`, a dev or test core, which has Arroxy's
// fixture site among its sites; `--all-areas`, a dev or test core, which
// turns on every area a release turns off (areas.ts); `--app-update <file>`, the install's
// `app-update.yml` in place of the one beside the runtime (update.ts), as
// a dev core names one; `--install <kind>`, the package this core takes
// its install for (`@arroxy/os/installKind`) in place of the one it runs
// from, as a dev core names one to show how that package updates: a kind
// that carries a file gets the binary this core runs on, and a Mac bundle
// on its disk image (`mac_not_moved`) is read as Developer ID-signed, so a
// dev core can show the move into Applications, which only a signed one
// gets, while a moved bundle (`mac_app`) is asked of `codesign`, so a dev
// core on a Mac updates by hand, as an unsigned build does;
// `--old-arroxy`, that a database this start creates imports old Arroxy's
// settings from its usual folders (`oldArroxyPlaces` in `@arroxy/os/oldArroxy`) under
// its home, as the app asks on the user's own data folder and a test does
// under a home of its own; `--os-region <codes>`, a test seam only test
// cores pass, never a feature of the app: it replaces the OS readers
// (`readOsRegion`) entirely with the places it names, ISO country codes
// joined by commas (none for the OS saying nowhere), which decide whether
// usage reports ask first (consent.ts); `--clock-shift <ms>`, another test
// seam, which moves the wall clock the core reads by that many milliseconds
// (clock.ts, `shiftedClock`), so a scenario can have a core that wrote its
// rows on an earlier day; `--notes <json>`, a third, which gives a test core
// the release notes the JSON holds (release-notes.ts) in place of the
// ones the build ships; `--login-ok`, a fourth, on which Start at login
// applies as it does for a packaged app on the user's own data folder;
// `--extension <json>`, a fifth, on which the browser extension is in the
// stores and the browsers the JSON holds (extensionOffer.ts) are here, as for
// an installed app;
// `--reports-pace <ms>`, a sixth, the wait between two hits of a day's usage
// report; `--telegram-url <url>`, a seventh, where the person's Telegram bot goes
// in place of Telegram.  The core is the same without them.
// `ARROXY_TERMS=understood` in its environment is how whoever runs it as a
// server may say they have read what Arroxy is for (terms.ts), once for every
// client; nothing added there waits for it.

import * as path from "node:path";
import { Clock, Effect } from "effect";
import type { Install } from "@arroxy/os/installKind";
import { oldArroxyPlaces } from "@arroxy/os/oldArroxy";
// The one client the core starts itself, as it starts here (telegram.ts).
import { makeBot } from "@arroxy/telegram/bot";
import { runDaemon } from "./daemon.ts";
import { exitStopped } from "./exit.ts";
import { shiftedClock } from "./clock.ts";
import { decodeReleases, plainNotes } from "./release-notes.ts";
import { TERMS_VARIABLE } from "./terms.ts";

const args = process.argv.slice(2);
const i = args.indexOf("--data");
const dataFolder = i >= 0 ? args[i + 1] : undefined;
const flag = (name: string) => {
  const j = args.indexOf(name);
  return j >= 0 ? args[j + 1] : undefined;
};
const mountParents = args.flatMap((a, j) =>
  a === "--mount-parent" && args[j + 1] !== undefined ? [args[j + 1]!] : [],
);
const toolsFolder = flag("--tools");
const reportsUrl = flag("--reports-url");
const feedbackUrl = flag("--feedback-url");
const channel = flag("--channel");
const appUpdate = flag("--app-update");
const installFlag = flag("--install");
// The installs `--install` names, every kind once.
const named = {
  installer: { install: { kind: "installer", winget: false } },
  portable: { install: { kind: "portable", file: process.execPath } },
  scoop: { install: { kind: "scoop", file: process.execPath } },
  appimage: { install: { kind: "appimage", file: process.execPath } },
  flatpak: { install: { kind: "flatpak" } },
  snap: { install: { kind: "snap" } },
  tarball: { install: { kind: "tarball", file: process.execPath } },
  mac_app: { install: { kind: "mac_app", homebrew: false } },
  mac_not_moved: { install: { kind: "mac_not_moved" }, signed: true },
  none: { install: { kind: "none" } },
} satisfies { readonly [K in Install["kind"]]: { install: Install & { kind: K }; signed?: true } };
const install = ((kind) => {
  if (kind === undefined) return undefined;
  if (Object.hasOwn(named, kind)) return named[kind as keyof typeof named];
  process.stderr.write(`main.ts: --install takes no kind ${kind}\n`);
  return process.exit(2);
})(installFlag);
const reportsPace = flag("--reports-pace");
const osRegion = flag("--os-region");
// A test core's wall clock, shifted by this many milliseconds.
const clockShift = flag("--clock-shift");
const notesFlag = flag("--notes");
const notes =
  notesFlag === undefined ? undefined : plainNotes(decodeReleases(JSON.parse(notesFlag)));
const extensionFlag = flag("--extension");
const loginApplies = args.includes("--login-ok");
const oldArroxy = args.includes("--old-arroxy")
  ? oldArroxyPlaces(process.platform, process.env)
  : undefined;
// A test's daemon: what it finds never depends on the machine's tools.
// `--tool-search <root>` looks only under `root`, as if it were the
// computer's: its `bin` is the whole PATH, `home` the home folder, and on
// Windows `home/AppData/Local` its LOCALAPPDATA and `Program Files` its
// ProgramFiles, the folders WinGet's places hang from.  `--no-tool-search`
// looks nowhere, unless a root is given too.
const searchRoot = flag("--tool-search");
const toolSearch =
  searchRoot !== undefined
    ? {
        env: {
          PATH: path.join(searchRoot, "bin"),
          ...(process.platform === "win32"
            ? {
                LOCALAPPDATA: path.join(searchRoot, "home", "AppData", "Local"),
                ProgramFiles: path.join(searchRoot, "Program Files"),
              }
            : {}),
        },
        platform: process.platform,
        home: path.join(searchRoot, "home"),
        root: searchRoot,
      }
    : args.includes("--no-tool-search")
      ? (false as const)
      : undefined;
if (dataFolder === undefined) {
  process.stderr.write("usage: main.ts --data <folder>\n");
  process.exit(2);
}

const daemon = runDaemon(
  dataFolder,
  toolsFolder === undefined ? undefined : { folder: toolsFolder },
  {
    mountParents,
    // The file this daemon runs from, which it checks is still there.
    ...(process.argv[1] === undefined ? {} : { script: process.argv[1] }),
    ...(process.env[TERMS_VARIABLE] === undefined ? {} : { terms: process.env[TERMS_VARIABLE] }),
    fixtureSite: args.includes("--fixture-site"),
    allAreas: args.includes("--all-areas"),
    ownLog: args.includes("--own-log"),
    bot: makeBot(flag("--telegram-url")),
    ...(appUpdate === undefined ? {} : { appUpdate }),
    ...(install === undefined ? {} : install),
    ...(oldArroxy === undefined ? {} : { oldArroxy }),
    ...(loginApplies ? { loginApplies } : {}),
    ...(extensionFlag === undefined ? {} : { extension: JSON.parse(extensionFlag) }),
    ...(notes === undefined ? {} : { notes }),
    ...(toolSearch === undefined ? {} : { toolSearch }),
    ...(reportsUrl === undefined
      ? {}
      : {
          reports: {
            url: reportsUrl,
            ...(channel === undefined ? {} : { channel }),
            ...(reportsPace === undefined ? {} : { paceMs: Number(reportsPace) }),
          },
        }),
    ...(feedbackUrl === undefined ? {} : { feedback: { url: feedbackUrl } }),
    ...(osRegion === undefined
      ? {}
      : {
          region: () =>
            Promise.resolve({
              locale: undefined,
              regions: osRegion.split(",").filter((r) => r !== ""),
              timeZone: undefined,
            }),
        }),
  },
);
Effect.runPromise(
  Effect.scoped(
    clockShift === undefined
      ? daemon
      : Clock.clockWith((clock) =>
          Effect.provideService(daemon, Clock.Clock, shiftedClock(clock, Number(clockShift))),
        ),
  ),
).then(
  (code) => (code === 0 ? exitStopped() : process.exit(code)),
  (e: unknown) => {
    process.stderr.write(`${String(e)}\n`);
    process.exit(1);
  },
);

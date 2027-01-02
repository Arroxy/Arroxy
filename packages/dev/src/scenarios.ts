// Named dev scenarios: each builds one state a person or a journey wants to
// look at, such as an add waiting on its question, on a dev daemon and the
// fixture site beside it (site.ts), in seconds.  A scenario reaches its
// state only as a client would, through contract calls and the fixture
// site's levers, and from what its daemon starts with (`daemon`), as a build
// or a server passes it, such as a tools list; it waits for the core to
// report it.  It writes no row and copies no data folder, so it decides no
// product rule, and a core that changes its rules changes what a scenario
// shows.  A tool a scenario sets up is one it made, served by the fixture
// site's tools folder from a list signed with a key made for the scenario:
// random bytes the core checks and never runs, so no real tool, and
// nothing downloaded from the internet, runs on the computer.  No daemon
// looks for tools on this computer (`--no-tool-search`), only in a folder
// of its scenario's own, so what a scenario shows is the same on every
// machine.

import * as fs from "node:fs";
import * as path from "node:path";
import { Effect, Option, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import type { Session } from "@arroxy/client/session";
import type { Context, Obj, Reached, Scenario } from "./build.ts";
import { daemonSource, type Started, type Stopped, startDaemon, stopDaemon } from "./daemon.ts";
import { endSite, type RunningSite, siteEnded, siteSource, startSite } from "./site.ts";
import { feedbackAsked, starAsked } from "./scenarios/asked.ts";
import { bigList, listShortPages, bigClipListShortPages } from "./scenarios/bigList.ts";
import { busyQueue } from "./scenarios/busyQueue.ts";
import { channelHowMany } from "./scenarios/channelHowMany.ts";
import {
  doneCancelled,
  doneDays,
  doneEmpty,
  doneFiles,
  doneList,
  doneListCancelled,
  doneMany,
  doneMixed,
  doneNoMatch,
  endedDownloads,
  endedPost,
} from "./scenarios/endedDownloads.ts";
import { failedDownload } from "./scenarios/failedDownload.ts";
import { feedbackFailed, feedbackIntake } from "./scenarios/feedbackIntake.ts";
import {
  firstStart,
  firstStartBritain,
  firstStartEea,
  firstStartHungarian,
  termsAfterUpdate,
} from "./scenarios/firstStart.ts";
import { extension, firstStartExtension, fresh, installed, released } from "./scenarios/fresh.ts";
import { fullQueue } from "./scenarios/fullQueue.ts";
import { heldStep } from "./scenarios/heldStep.ts";
import { dubbedQuestion } from "./scenarios/dubbedQuestion.ts";
import { partPicker } from "./scenarios/partPicker.ts";
import { itemQuestion } from "./scenarios/itemQuestion.ts";
import { noVideoList } from "./scenarios/noVideoList.ts";
import { noVideoQuestion } from "./scenarios/noVideoQuestion.ts";
import { dolbyQuestion } from "./scenarios/dolbyQuestion.ts";
import { labelledQuestion } from "./scenarios/labelledQuestion.ts";
import { listLeftOut } from "./scenarios/listLeftOut.ts";
import { library } from "./scenarios/libraryStates.ts";
import { listDownloading, listTwoDownloading } from "./scenarios/listDownloading.ts";
import { listQuestion } from "./scenarios/listQuestion.ts";
import { profileFilterQuestion } from "./scenarios/profileFilterQuestion.ts";
import { pausedAdd } from "./scenarios/pausedAdd.ts";
import { readmeAsks, readmeShots } from "./scenarios/readme.ts";
import { pasted } from "./scenarios/pasted.ts";
import { queueAtScale } from "./scenarios/queueAtScale.ts";
import { signInWall } from "./scenarios/signInWall.ts";
import { noPackageManager, ownTools } from "./scenarios/ownTools.ts";
import { telegramBot } from "./scenarios/telegramBot.ts";
import { toolNotices } from "./scenarios/toolNotices.ts";
import {
  pasteToolRetry,
  pasteToolSetup,
  toolSetupHeld,
  toolUpdateHeld,
  toolUpdating,
} from "./scenarios/toolUpdate.ts";
import { keptFirst } from "./scenarios/keptFirst.ts";
import { uncountedQuestion } from "./scenarios/uncountedQuestion.ts";
import { uploadsQuestion } from "./scenarios/uploadsQuestion.ts";
import {
  updateCommand,
  updateMove,
  updateOffer,
  updatePortable,
  updateUnanswered,
} from "./scenarios/updateOffer.ts";
import {
  oldDownloads,
  upgradeDownloads,
  upgrade,
  upgradeFirstStart,
  upgradeGerman,
  upgradeSignIns,
  upgradeSignInsFirstStart,
} from "./scenarios/upgrade.ts";
import {
  usageReportsAsk,
  usageReportsAskAgain,
  usageReportsTold,
} from "./scenarios/usageReports.ts";

/**
 * The scripts a scenario runs its daemon and its fixture site from: this
 * checkout's sources unless given others.  A run that starts many scenarios
 * may pass one bundle of each, which a process loads in a third of the time
 * it takes to find and compile the sources' hundreds of modules.  A bundle
 * sits three folders below the checkout's root, where the sources' own
 * `checkout` (@arroxy/os) finds it.
 */
export interface Programs {
  readonly daemon: string;
  readonly site: string;
}

/** Every scenario, by the name `pnpm dev start --scenario` takes. */
export const scenarios: Readonly<Record<string, Scenario>> = {
  fresh,
  installed,
  extension,
  released,
  "first-start": firstStart,
  "first-start-extension": firstStartExtension,
  "first-start-eea": firstStartEea,
  "first-start-britain": firstStartBritain,
  "first-start-hungarian": firstStartHungarian,
  "terms-after-update": termsAfterUpdate,
  "feedback-intake": feedbackIntake,
  "feedback-failed": feedbackFailed,
  "telegram-bot": telegramBot,
  "feedback-asked": feedbackAsked,
  "star-asked": starAsked,
  "item-question": itemQuestion,
  "no-video-question": noVideoQuestion,
  "no-video-list": noVideoList,
  "labelled-question": labelledQuestion,
  "dubbed-question": dubbedQuestion,
  "dolby-question": dolbyQuestion,
  "part-picker": partPicker,
  "list-question": listQuestion,
  "channel-how-many": channelHowMany,
  "profile-filter-question": profileFilterQuestion,
  "list-downloading": listDownloading,
  "list-two-downloading": listTwoDownloading,
  "list-left-out": listLeftOut,
  "big-list": bigList,
  "list-short-pages": listShortPages,
  "big-clip-list-short-pages": bigClipListShortPages,
  "uncounted-question": uncountedQuestion,
  "uploads-question": uploadsQuestion,
  "kept-first": keptFirst,
  "sign-in-wall": signInWall,
  "failed-download": failedDownload,
  "ended-downloads": endedDownloads,
  "ended-post": endedPost,
  "done-empty": doneEmpty,
  "done-cancelled": doneCancelled,
  "done-list": doneList,
  "done-list-cancelled": doneListCancelled,
  "done-many": doneMany,
  "done-mixed": doneMixed,
  "done-days": doneDays,
  "done-no-match": doneNoMatch,
  "done-files": doneFiles,
  library,
  "held-step": heldStep,
  "paused-add": pausedAdd,
  pasted,
  "paste-tool-setup": pasteToolSetup,
  "paste-tool-retry": pasteToolRetry,
  "full-queue": fullQueue,
  "busy-queue": busyQueue,
  "queue-at-scale": queueAtScale,
  "tool-notices": toolNotices,
  "tool-update-held": toolUpdateHeld,
  "tool-updating": toolUpdating,
  "tool-setup-held": toolSetupHeld,
  "own-tools": ownTools,
  "no-package-manager": noPackageManager,
  "update-offer": updateOffer,
  "update-unanswered": updateUnanswered,
  upgrade,
  "upgrade-german": upgradeGerman,
  "upgrade-downloads": upgradeDownloads,
  "old-downloads": oldDownloads,
  "upgrade-sign-ins": upgradeSignIns,
  "first-start-upgrade": upgradeFirstStart,
  "first-start-upgrade-sign-ins": upgradeSignInsFirstStart,
  "usage-reports-ask": usageReportsAsk,
  "usage-reports-ask-again": usageReportsAskAgain,
  "usage-reports-told": usageReportsTold,
  "update-move": updateMove,
  "update-command": updateCommand,
  "update-portable": updatePortable,
  readme: readmeShots,
  "readme-asks": readmeAsks,
};

/**
 * The scenarios by what they show, each in exactly one area, for the dev
 * app's Scenarios menu (packages/shell/src/devMenu.ts).
 */
export const areas: ReadonlyArray<readonly [area: string, names: ReadonlyArray<string>]> = [
  [
    "Downloads",
    [
      "fresh",
      "installed",
      "released",
      "pasted",
      "paste-tool-setup",
      "paste-tool-retry",
      "paused-add",
      "busy-queue",
      "full-queue",
      "queue-at-scale",
      "held-step",
      "sign-in-wall",
      "failed-download",
      "readme",
      "readme-asks",
    ],
  ],
  [
    "Finished downloads",
    [
      "done-empty",
      "ended-downloads",
      "ended-post",
      "done-cancelled",
      "done-list",
      "done-list-cancelled",
      "done-many",
      "done-mixed",
      "done-days",
      "done-no-match",
      "done-files",
      "kept-first",
    ],
  ],
  ["Library", ["library"]],
  ["Telegram", ["telegram-bot"]],
  [
    "Questions",
    [
      "item-question",
      "no-video-question",
      "no-video-list",
      "labelled-question",
      "dubbed-question",
      "dolby-question",
      "part-picker",
      "profile-filter-question",
    ],
  ],
  [
    "Lists",
    [
      "list-question",
      "channel-how-many",
      "uncounted-question",
      "uploads-question",
      "big-list",
      "list-short-pages",
      "big-clip-list-short-pages",
      "list-downloading",
      "list-two-downloading",
      "list-left-out",
    ],
  ],
  [
    "Tools",
    [
      "tool-notices",
      "tool-update-held",
      "tool-updating",
      "tool-setup-held",
      "own-tools",
      "no-package-manager",
    ],
  ],
  [
    "Updates",
    [
      "update-offer",
      "update-unanswered",
      "upgrade",
      "upgrade-german",
      "upgrade-sign-ins",
      "upgrade-downloads",
      "old-downloads",
      "update-move",
      "update-command",
      "update-portable",
    ],
  ],
  [
    "First start",
    [
      "first-start",
      "first-start-eea",
      "first-start-britain",
      "first-start-hungarian",
      "terms-after-update",
      "first-start-upgrade",
      "first-start-upgrade-sign-ins",
    ],
  ],
  [
    "Feedback and usage reports",
    [
      "feedback-intake",
      "feedback-failed",
      "feedback-asked",
      "star-asked",
      "usage-reports-ask",
      "usage-reports-ask-again",
      "usage-reports-told",
    ],
  ],
];

/** A failure before the core's route went to the deny proxy. */
export class NotOffline extends Error {}

// A failure between the starts of a scenario whose daemon looks out.
class NotRestarted extends Error {}

// The second start of a scenario whose daemon looks out didn't come up ready.
class NoDaemon extends Error {
  readonly started: Started;
  constructor(started: Started) {
    super(started._tag);
    this.started = started;
  }
}

/**
 * Points the route of the core `session` reaches at `site`'s deny proxy,
 * so nothing the core does reaches the real network.  The route is a
 * stored setting, so a core started again on the same data folder keeps it.
 */
const routeToSite = (session: Session, site: RunningSite): Effect.Effect<void, NotOffline> =>
  session
    .call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    })
    .pipe(
      Effect.asVoid,
      Effect.mapError((e) => new NotOffline(`edit of the route failed: ${e.message}`)),
    );

/** What a build reaches the core `session` and the site `site` through. */
const contextOf = (session: Session, site: RunningSite): Context => ({
  call: (method, payload) =>
    session.call(method, payload).pipe(
      Effect.map((a) => a as Obj),
      Effect.mapError(
        (e) =>
          new Error(
            `${method} ${e._tag === "Refused" ? `refused: ${JSON.stringify(e.refusal)}` : `failed: ${e.message}`}`,
          ),
      ),
    ),
  watch: (payload) =>
    session.watch(payload).pipe(
      Stream.map((e) => e as Obj),
      Stream.mapError(
        (e) =>
          new Error(
            `watch ${e._tag === "Refused" ? `refused: ${JSON.stringify(e.refusal)}` : `failed: ${e.message}`}`,
          ),
      ),
    ),
  pull: (lever, ...args) =>
    Effect.tryPromise({
      try: () => site.pull(lever, ...args),
      catch: (e) => (e instanceof Error ? e : new Error(String(e))),
    }),
});

/**
 * Builds `scenario` on the core `session` reaches, beside `site`, whose
 * deny proxy the core's route already points at, then fails if the proxy
 * refused any host, which a failed build names too.
 */
export const buildScenario = (
  scenario: Scenario,
  session: Session,
  site: RunningSite,
  before: ReadonlyArray<Obj> = [],
): Effect.Effect<Reached & Pick<Scenario, "about">, Error> =>
  Effect.gen(function* () {
    const ctx = contextOf(session, site);
    const offline = Effect.flatMap(ctx.pull("denied"), (denied) =>
      (denied as ReadonlyArray<string>).length === 0
        ? Effect.void
        : Effect.fail(
            new Error(
              `The scenario reached for the real network: ${(denied as ReadonlyArray<string>).join(", ")}`,
            ),
          ),
    );
    const built = yield* Effect.result(scenario.build(ctx, before));
    // A reach for the real network outranks the build's own failure.
    yield* offline;
    if (built._tag === "Failure") return yield* Effect.fail(built.failure);
    return { about: scenario.about, ...built.success };
  });

/** How a scenario's run went. */
export type Ran =
  | ({ readonly _tag: "reached"; readonly data: string } & Reached & Pick<Scenario, "about">)
  // The daemon of the folder a run before left didn't stop.
  | { readonly _tag: "last_not_stopped"; readonly data: string }
  | { readonly _tag: "no_daemon"; readonly data: string; readonly started: Started }
  // The site, or the route to it, failed: the daemon was stopped, so that
  // nothing reaches the real network, unless `stopped` says it wasn't.
  | {
      readonly _tag: "not_offline";
      readonly data: string;
      readonly why: string;
      readonly stopped: boolean;
    }
  // The daemon and the site stay up, to look at what was built, but for a
  // failure between the two starts of a scenario whose daemon looks out,
  // which stops both.
  | { readonly _tag: "not_reached"; readonly data: string; readonly why: string };

/** Whether, after `stopped`, no daemon runs any more: it stopped, or none was running. */
export const nothingRuns = (stopped: Stopped): boolean =>
  stopped._tag === "stopped" || stopped._tag === "none";

/** Stops the dev daemon a scenario runs in `folder`, then waits for its fixture site to end. */
export const stopScenario = async (folder: string): Promise<Stopped> => {
  const stopped = await stopDaemon(path.join(folder, "data"));
  if (nothingRuns(stopped)) await siteEnded(folder);
  return stopped;
};

/**
 * Ends the first start a person's window opens on a new core, through the
 * contract as that window's Dismiss does: opens a session as the app's
 * window, waits for the device's `welcome` notice and sends its Dismiss.
 */
export const finishFirstStart = (data: string) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "renderer"), (s) =>
      Effect.gen(function* () {
        // The core opens it as the session does, a moment after the greeting:
        // the device record's watch reports it when it stands.
        type Notice = { code: string; actions: ReadonlyArray<Obj> };
        const n = yield* s.watch({ of: { _tag: "device", id: s.device } }).pipe(
          Stream.map((e) => e as Obj),
          Stream.filter((e) => e["_tag"] === "record"),
          Stream.map((e) =>
            ((e["record"] as { notices?: ReadonlyArray<Notice> }).notices ?? []).find(
              (x) => x.code === "welcome",
            ),
          ),
          Stream.filter((x): x is Notice => x !== undefined),
          Stream.runHead,
          Effect.timeoutOption("10 seconds"),
          Effect.map(Option.flatten),
        );
        if (Option.isNone(n)) return;
        const dismiss = n.value.actions.find((a) => a["code"] === "dismiss") as
          | { call: { batch: ReadonlyArray<Obj> } }
          | undefined;
        if (dismiss !== undefined) yield* s.call("edit", { batch: dismiss.call.batch });
      }),
    ),
  );

/**
 * Builds the scenario `name` in `folder`, made anew: stops a scenario a run
 * before left there, starts a dev daemon on `<folder>/data` and the
 * fixture site beside it together, points the daemon's route at the site, then
 * builds.  A scenario whose daemon looks out as it starts (`looksOut`), or
 * that builds a part of its state at an earlier time (`earlier`), starts
 * it a second time, with its flags, once the route is in place and the
 * earlier part is built; a failure between the starts stops both.  The daemon and the site stay
 * up until `stopScenario`.  Throws for a name that isn't in `scenarios`.
 */
export const runScenario = async (
  name: string,
  folder: string,
  programs: Programs = { daemon: daemonSource, site: siteSource },
  asRelease = false,
): Promise<Ran> => {
  const scenario = scenarios[name];
  if (scenario === undefined) throw new Error(`No scenario ${name}`);
  const data = path.join(folder, "data");
  const last = await stopScenario(folder);
  if (!nothingRuns(last)) return { _tag: "last_not_stopped", data };
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const flags = [
    "--no-tool-search",
    ...(scenario.releaseAreas || asRelease ? [] : ["--all-areas"]),
    ...((await scenario.daemon?.(folder)) ?? []),
  ];
  const env: NodeJS.ProcessEnv =
    scenario.firstStart === true || scenario.termsUnread === true
      ? {}
      : { ARROXY_TERMS: "understood" };
  const { looksOut, earlier } = scenario;
  const twoStarts = looksOut !== undefined || earlier !== undefined;
  // Both at once: the site waits for the daemon to listen (siteMain.ts), so
  // neither start waits for the other's process to load.  A site whose
  // daemon never comes up gives up on its own within a minute.
  const daemonStart = startDaemon(
    data,
    twoStarts
      ? [
          "--no-tool-search",
          ...(earlier === undefined ? [] : ["--clock-shift", String(-earlier.by())]),
        ]
      : flags,
    programs.daemon,
    env,
  );
  const siteStart = startSite(folder, data, twoStarts ? 2 : 1, programs.site);
  siteStart.catch(() => {}); // read by the build below, if it gets that far
  const started = await daemonStart;
  if (started._tag !== "ready") {
    await endSite(folder);
    return { _tag: "no_daemon", data, started };
  }
  const session = connect(data, scenario.window === true ? "renderer" : "cli");
  let before: ReadonlyArray<Obj> = [];
  const between = <A, E>(e: Effect.Effect<A, E>) =>
    Effect.mapError(e, (x) => new NotRestarted(x instanceof Error ? x.message : String(x)));
  const built = await Effect.runPromise(
    Effect.result(
      Effect.gen(function* () {
        const site = yield* Effect.tryPromise({
          try: () => siteStart,
          catch: (e) => new NotOffline(e instanceof Error ? e.message : String(e)),
        });
        yield* Effect.scoped(
          Effect.flatMap(
            Effect.mapError(session, (e) => new NotOffline(e.message)),
            (s) => routeToSite(s, site),
          ),
        );
        if (earlier !== undefined)
          before = yield* Effect.scoped(
            Effect.flatMap(
              Effect.mapError(session, (e) => new NotRestarted(e.message)),
              (s) => between(earlier.build(contextOf(s, site))),
            ),
          );
        if (twoStarts) {
          for (const [lever, ...args] of looksOut?.levers ?? [])
            yield* between(Effect.tryPromise(() => site.pull(lever, ...args)));
          const stopped = yield* Effect.promise(() => stopDaemon(data));
          if (!nothingRuns(stopped))
            return yield* Effect.fail(
              new NotRestarted(`the first start's daemon: ${stopped._tag}`),
            );
          const again = yield* Effect.promise(() => startDaemon(data, flags, programs.daemon, env));
          if (again._tag !== "ready") return yield* Effect.fail(new NoDaemon(again));
        }
        const reached = yield* Effect.scoped(
          Effect.flatMap(session, (s) => buildScenario(scenario, s, site, before)),
        );
        // Every other scenario is a core whose person has been through first
        // start, as a client would end it: the window would otherwise open on it.
        if (scenario.firstStart !== true) yield* between(finishFirstStart(data));
        return reached;
      }),
    ),
  );
  if (built._tag === "Success") return { _tag: "reached", data, ...built.success };
  const failure: Error = built.failure;
  if (failure instanceof NoDaemon) {
    await endSite(folder);
    return { _tag: "no_daemon", data, started: failure.started };
  }
  if (failure instanceof NotRestarted) {
    await stopDaemon(data);
    await endSite(folder);
    return { _tag: "not_reached", data, why: failure.message };
  }
  if (!(failure instanceof NotOffline)) return { _tag: "not_reached", data, why: failure.message };
  const stopped = await stopScenario(folder);
  return {
    _tag: "not_offline",
    data,
    why: failure.message,
    stopped: nothingRuns(stopped),
  };
};

// Takes the update an installed app offers, as its user does by picking
// Install, scripted for the release gate (`journey.mjs --take-update`): the
// app is opened with its window, Chromium's debugging port open, and the
// window's own Install is called, the bridge call the Install button of its
// Settings makes, so the app downloads the offer, quits and runs the
// installer.  The pass then waits for the app to end and for a core to hold
// the data folder again, the relaunched app's.
//
// It speaks only to the window and the data folder's lock, never the
// contract, so a bundle of one commit can take the update of an app of
// another, which the gate does: the candidate's bundle runs on the binary of
// the parent's, or of old Arroxy's.  What it needs of the app taking the
// update is the one bridge call (`arroxyShell.update.install` of this
// Arroxy's shell, `appApi.updater.install` of old Arroxy's).  Old Arroxy
// reads its feed only from its GitHub releases, or from
// `ARROXY_UPDATE_FEED_URL` when that names a loopback address, which is how
// the pass gives it the candidate's: a server of its own on loopback.  What
// goes wrong, including a feed that can't start, is a step's verdict.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { launchApp } from "@arroxy/client/node/connect";
import { lockHeld } from "@arroxy/os/lock";
import { serveFeed } from "./serveFeed.ts";

export type TakeStepName = "window" | "install" | "exit" | "relaunch";

export interface TakeStep {
  readonly name: TakeStepName;
  readonly verdict: "passed" | "failed" | "skipped";
  readonly ms: number;
  readonly detail: { readonly [k: string]: unknown };
}

export interface TakeReport {
  readonly passed: boolean;
  readonly steps: ReadonlyArray<TakeStep>;
}

// How long the app may take to quit once it has the update, and the updated
// one to start: on macOS each is spent unpacking and checking the whole app,
// which under Rosetta is dozens of times slower than on a Mac of its own
// kind.  Longer than the app itself waits before it gives an update up, so the
// pass sees how that ended: no core running again, or the old version, which
// the candidate's journey then finds.  A green step past 3 minutes is
// said in the gate's row (`tookUpdate`).
const INSTALLING = 10 * 60_000;

/** What evaluating an expression in the window came to. */
type Evaluated =
  | { readonly _tag: "value"; readonly value: unknown }
  | { readonly _tag: "thrown"; readonly message: string }
  // The window went away before it answered, as an app that quits does.
  | { readonly _tag: "closed" }
  // It gave no answer within the look's limit, which says nothing of what
  // it would answer.
  | { readonly _tag: "late" };

/** The websocket addresses of `/json`'s pages, in its order. */
const pageTargets = (targets: unknown): ReadonlyArray<string> =>
  Array.isArray(targets)
    ? (targets as ReadonlyArray<Record<string, unknown>>).flatMap((t) =>
        t["type"] === "page" && typeof t["webSocketDebuggerUrl"] === "string"
          ? [t["webSocketDebuggerUrl"]]
          : [],
      )
    : [];

/** Runs `expression` in the page at `url`, waiting for its promise up to `limit` real ms, and says how it ended. */
const evaluate = (url: string, expression: string, limit: number): Promise<Evaluated> =>
  new Promise((resolve) => {
    const socket = new WebSocket(url);
    let settled = false;
    const timer = setTimeout(() => done({ _tag: "late" }), Math.max(limit, 1));
    const done = (e: Evaluated) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(e);
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    };
    let connected = false;
    socket.addEventListener("open", () => {
      connected = true;
      socket.send(
        JSON.stringify({
          id: 1,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    });
    socket.addEventListener("message", (m) => {
      const answer = JSON.parse(String(m.data)) as {
        id?: number;
        result?: {
          result?: { value?: unknown };
          exceptionDetails?: { text?: string; exception?: { description?: string } };
        };
        error?: { message?: string };
      };
      if (answer.id !== 1) return;
      const thrown = answer.result?.exceptionDetails;
      if (answer.error !== undefined) done({ _tag: "thrown", message: answer.error.message ?? "" });
      else if (thrown !== undefined)
        done({ _tag: "thrown", message: thrown.exception?.description ?? thrown.text ?? "" });
      else done({ _tag: "value", value: answer.result?.result?.value });
    });
    socket.addEventListener("close", () => done({ _tag: "closed" }));
    // A connection that resets after it was made is an app that quit mid-call, as a closed one is.
    socket.addEventListener("error", () =>
      done(
        connected
          ? { _tag: "closed" }
          : { _tag: "thrown", message: "the window's debugging port refused the connection" },
      ),
    );
  });

export interface TakeOptions {
  /** The app's executable, as `launchApp` takes it. */
  readonly app: string;
  /** The data folder the app's core holds, which the relaunched app holds again. */
  readonly data: string;
  /**
   * Whose update: the new Arroxy's, through its shell's bridge, or old
   * Arroxy's, which reads its feed from `ARROXY_UPDATE_FEED_URL` (loopback
   * only) and installs through its own bridge.  Default `new`.
   */
  readonly of?: "new" | "old";
  /** For old Arroxy: the folder served on loopback as its feed. */
  readonly feed?: string;
  /** The debugging port to open; default 9222. */
  readonly port?: number;
  /**
   * Each step's limit in milliseconds; default one to ten minutes.  A look
   * begun just before it may wait it once more in real time, for the
   * window's answer.
   */
  readonly limit?: number;
  /** How often the pass looks, in milliseconds. */
  readonly poll?: number;
  /** The clock the limits and looks run on; a test passes one it sets. */
  readonly clock?: Clock;
  /** The file the app's output goes to, and its stderr to that name with `.err` added. */
  readonly appLog?: string;
  /** Whether a core holds `data`, as `lockHeld` answers; a test passes its own. */
  readonly held?: (data: string) => boolean | undefined;
  /** Opens the app with these arguments; a test passes its own. */
  readonly launch?: (args: ReadonlyArray<string>) => { readonly process: ChildProcess };
}

/** Time as the pass reads it: milliseconds since some start, and a wait. */
export interface Clock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

const realClock: Clock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
};

/**
 * Looks every `poll` ms until `look` answers something, or `limit` ms pass:
 * `undefined`.  A look that waits on the window may wait the step's whole
 * `limit` in real time, never the time left on `clock`: a look begun just
 * before the limit still gets its answer, and a test's clock, which moves
 * only as it polls, gives it none.
 */
const until = async <T>(
  clock: Clock,
  look: (limit: number) => Promise<T | undefined> | T | undefined,
  limit: number,
  poll: number,
): Promise<T | undefined> => {
  const end = clock.now() + limit;
  for (;;) {
    const found = await look(limit);
    if (found !== undefined) return found;
    await clock.sleep(poll);
    if (clock.now() >= end) return undefined;
  }
};

/**
 * Starts old Arroxy's executable itself, with this process's environment
 * less its Node mode: `launchApp` on Windows starts the app through WMI,
 * which gives it that service's environment, and old Arroxy reads its feed
 * from `ARROXY_UPDATE_FEED_URL`.  The process lasts as long as the app does,
 * which this pass waits for.
 */
const direct = (app: string, output?: string) => (args: ReadonlyArray<string>) => {
  const env = { ...process.env };
  for (const name of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"]) delete env[name];
  const fds = output === undefined ? [] : [output, `${output}.err`].map((f) => fs.openSync(f, "a"));
  try {
    return {
      process: spawn(app, [...args], {
        stdio: fds.length === 0 ? "ignore" : ["ignore", ...fds],
        env,
        cwd: path.dirname(app),
        windowsHide: false,
      }),
    };
  } finally {
    for (const fd of fds) fs.closeSync(fd);
  }
};

// An app lists other pages beside its window, in no set order: old Arroxy a
// hidden YouTube window it mints its first token in and then destroys, the
// new app on Windows a blank window that hears the session's end.  The
// pass speaks to the one whose bridge offers Install.
const OFFERS_INSTALL: { readonly [of in "new" | "old"]: string } = {
  new: "typeof window.arroxyShell?.update?.install === 'function'",
  old: "typeof window.appApi?.updater?.install === 'function'",
};

const INSTALL: { readonly [of in "new" | "old"]: string } = {
  new: "window.arroxyShell.update.install().then(() => 'handed')",
  // Old Arroxy answers `{ ok: false, error }` until its check has found the release.
  old: "window.appApi.updater.install().then((r) => { if (!r.ok) throw new Error(r.error); return 'handed' })",
};

export const takeUpdate = async (o: TakeOptions): Promise<TakeReport> => {
  if (o.of !== "old") return take(o);
  const feed =
    o.feed === undefined
      ? "old Arroxy's update needs the folder to serve as its feed"
      : await serveFeed(o.feed, "127.0.0.1", 0).catch((e: Error) => e.message);
  if (typeof feed === "string")
    return {
      passed: false,
      steps: [
        { name: "window", verdict: "failed", ms: 0, detail: { message: feed } },
        ...(["install", "exit", "relaunch"] as const).map((name): TakeStep => ({
          name,
          verdict: "skipped",
          ms: 0,
          detail: { why: "an earlier step failed" },
        })),
      ],
    };
  const before = process.env["ARROXY_UPDATE_FEED_URL"];
  process.env["ARROXY_UPDATE_FEED_URL"] = feed.url;
  try {
    return await take(o);
  } finally {
    if (before === undefined) delete process.env["ARROXY_UPDATE_FEED_URL"];
    else process.env["ARROXY_UPDATE_FEED_URL"] = before;
    await feed.close();
  }
};

const take = async (o: TakeOptions): Promise<TakeReport> => {
  const port = o.port ?? 9222;
  const poll = o.poll ?? 500;
  const clock = o.clock ?? realClock;
  const limitOf = (own: number) => o.limit ?? own;
  const steps: Array<TakeStep> = [];
  const run = async (
    name: TakeStepName,
    work: () => Promise<{ readonly [k: string]: unknown } | string>,
  ): Promise<boolean> => {
    const since = clock.now();
    let verdict: TakeStep["verdict"] = "passed";
    let detail: { readonly [k: string]: unknown };
    try {
      const out = await work();
      if (typeof out === "string") {
        verdict = "failed";
        detail = { message: out };
      } else detail = out;
    } catch (e) {
      verdict = "failed";
      detail = { message: (e as Error).message };
    }
    steps.push({ name, verdict, ms: Math.round(clock.now() - since), detail });
    return verdict === "passed";
  };
  const skip = (name: TakeStepName) =>
    steps.push({ name, verdict: "skipped", ms: 0, detail: { why: "an earlier step failed" } });

  const launched = (
    o.launch ??
    (o.of === "old"
      ? direct(o.app, o.appLog)
      : launchApp(o.app, o.appLog === undefined ? {} : { output: o.appLog }))
  )([
    // Old Arroxy's AppImage runs under no sandbox where the OS restricts user namespaces, as the new app's shell sets itself.
    ...(o.of === "old" && process.platform === "linux" ? ["--no-sandbox"] : []),
    `--remote-debugging-port=${String(port)}`,
  ]);
  let ended: string | undefined;
  launched.process.once("exit", (code, signal) => (ended = String(code ?? signal)));
  launched.process.once("error", (e: NodeJS.ErrnoException) => (ended = e.code ?? "error"));

  let socket: string | undefined;
  const opened = await run("window", async () => {
    let why = "its debugging port never answered";
    socket = await until(
      clock,
      async (wait) => {
        if (ended !== undefined) return undefined;
        let pages: ReadonlyArray<string>;
        try {
          pages = pageTargets(await (await fetch(`http://127.0.0.1:${String(port)}/json`)).json());
        } catch {
          return undefined;
        }
        why = `none of its ${String(pages.length)} pages offers Install`;
        return Promise.any(
          pages.map(async (page) => {
            const e = await evaluate(page, OFFERS_INSTALL[o.of ?? "new"], wait);
            if (e._tag === "value" && e.value === true) return page;
            throw new Error("no Install here");
          }),
        ).catch(() => undefined);
      },
      limitOf(60_000),
      poll,
    );
    return socket === undefined
      ? `the app opened no window that offers Install: ${ended === undefined ? why : `it ended with ${ended}`}`
      : { port };
  });
  if (!opened) {
    skip("install");
    skip("exit");
    skip("relaunch");
    return { passed: false, steps };
  }

  // The offer may not have reached the core yet, which Install refuses until
  // it has: asked again until the app takes it or the step's limit.  The
  // step fails with the window's last answer; a look it didn't answer says
  // only that, when it never answered at all.
  const installed = await run("install", async () => {
    let last = "";
    const taken = await until(
      clock,
      async (wait) => {
        const e = await evaluate(socket!, INSTALL[o.of ?? "new"], wait);
        if (e._tag === "value") return { by: "answer" };
        if (e._tag === "closed") return { by: "window closed" };
        if (e._tag === "thrown") last = e.message;
        else if (last === "") last = "the window didn't answer in time";
        return undefined;
      },
      limitOf(300_000),
      poll,
    );
    return taken ?? `Install never took: ${last}`;
  });
  if (!installed) {
    skip("exit");
    skip("relaunch");
    return { passed: false, steps };
  }

  const exited = await run("exit", async () => {
    const how = await until(clock, () => ended, limitOf(INSTALLING), poll);
    return how === undefined ? "the app didn't quit to install the update" : { exit: how };
  });
  if (!exited) {
    skip("relaunch");
    return { passed: false, steps };
  }

  await run("relaunch", async () => {
    const held = await until(
      clock,
      () => ((o.held ?? lockHeld)(o.data) === true ? true : undefined),
      limitOf(INSTALLING),
      poll,
    );
    return held === undefined ? "no core held the data folder again" : { held: true };
  });
  return { passed: steps.every((s) => s.verdict === "passed"), steps };
};

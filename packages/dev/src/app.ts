// A dev scenario in the checkout's own desktop app (`pnpm dev app`, and the
// dev app's Scenarios menu, which runs it): the app opens on the scenario's
// data folder and adopts the dev daemon the scenario built there, so its
// tray, Explore, native dialogs and hotkey are the real ones.  Each data
// folder has an app of its own, so several scenarios are open at once; at
// most `KEPT` run, and opening another stops the one opened longest ago,
// whose app ends with its core, after saying so (`closeWarning`).  Closing
// a scenario's window ends its app and its core as well
// (packages/shell/src/devMenu.ts, `quitsOnClose`), so what runs is what is open.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import { createRequire } from "node:module";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { lockHeldSettled } from "@arroxy/os/lock";
import { checkout } from "./logged.ts";

/** How many scenarios run at once, each a daemon, a fixture site and an app. */
export const KEPT = 9;

/** The folder of the checkout's scenarios, one `<name>/` each (scripts/dev.ts). */
export const scenariosFolder = path.join(checkout, ".dev", "scenarios");

// When a scenario's app was last opened, in its folder.
const OPENED = "opened";

/** A scenario whose daemon runs, and when its app was last opened (ms; 0 when never). */
export interface Running {
  readonly name: string;
  readonly opened: number;
}

/**
 * Which of `running` to stop so that, with `opening` among them, at most
 * `kept` run: the ones opened longest ago.  `opening` is never one.
 */
export const toStop = (
  running: ReadonlyArray<Running>,
  opening: string,
  kept: number = KEPT,
): ReadonlyArray<string> => {
  const others = running.filter((r) => r.name !== opening).toSorted((a, b) => b.opened - a.opened);
  return others.slice(Math.max(0, kept - 1)).map((r) => r.name);
};

/**
 * What opening a scenario does about its daemon, given its lock (`held`, as
 * `lockHeldSettled` reads it): start one unless one runs, or the scenario is
 * `reset`; "unreadable" when the lock can't be read, since whether a daemon
 * runs there is unknown: the caller says so and starts nothing.
 */
export const scenarioStart = (
  reset: boolean,
  held: boolean | undefined,
): "start" | "keep" | "unreadable" =>
  reset ? "start" : held === undefined ? "unreadable" : held ? "keep" : "start";

/**
 * What to tell the person before opening `opening` stops other scenarios
 * (`toStop`); undefined when it stops none.  A scenario that runs is opened
 * as it is, stopping none, unless it is `reset`.
 */
export const closeWarning = (
  running: ReadonlyArray<Running>,
  opening: string,
  reset = false,
  kept: number = KEPT,
): string | undefined => {
  if (!reset && running.some((r) => r.name === opening)) return undefined;
  const stopped = toStop(running, opening, kept);
  if (stopped.length === 0) return undefined;
  return `${String(kept)} scenarios run at once. Opening ${opening} closes ${stopped.join(", ")}, opened longest ago.`;
};

/**
 * The checkout's scenarios whose daemon runs now: whose lock reads held, after
 * reading it again while it can't be read (a daemon opening its files).  One
 * that stays unreadable isn't counted: whether a daemon runs there is unknown.
 */
export const scenarioCores = (folder = scenariosFolder): ReadonlyArray<Running> => {
  const names = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
  return names
    .filter((name) => lockHeldSettled(path.join(folder, name, "data")) === true)
    .map((name) => {
      try {
        return { name, opened: fs.statSync(path.join(folder, name, OPENED)).mtimeMs };
      } catch {
        return { name, opened: 0 };
      }
    });
};

// The window the dev app serves (packages/shell/src/main.ts) is the renderer's
// `dist`, which only a build of the checkout's code may leave there.  A
// build says when it began by its `STAMP`'s modified time, so any source
// saved since, even during the build, is newer than it.
const STAMP = ".built";

const packagesOf = (root: string, name: string) => path.join(root, "packages", name);

// What the window's build reads: the renderer's own page, config and source,
// and the source of every workspace package it depends on, through the
// `dependencies` of each, never its tests or the tools beside it.
const sources = (root: string): ReadonlyArray<string> => {
  const files: Array<string> = [];
  const walk = (folder: string) => {
    for (const e of fs.existsSync(folder) ? fs.readdirSync(folder, { withFileTypes: true }) : []) {
      const f = path.join(folder, e.name);
      if (e.isDirectory()) walk(f);
      else files.push(f);
    }
  };
  const seen = new Set<string>();
  const todo = ["renderer"];
  for (let name = todo.shift(); name !== undefined; name = todo.shift()) {
    if (seen.has(name)) continue;
    seen.add(name);
    const folder = packagesOf(root, name);
    const manifest = path.join(folder, "package.json");
    if (!fs.existsSync(manifest)) continue;
    files.push(manifest);
    if (name === "renderer") {
      for (const e of fs.readdirSync(folder, { withFileTypes: true }))
        if (e.isFile()) files.push(path.join(folder, e.name));
      walk(path.join(folder, "public"));
    }
    walk(path.join(folder, "src"));
    const deps = (JSON.parse(fs.readFileSync(manifest, "utf8")) as { dependencies?: object })
      .dependencies;
    for (const d of Object.keys(deps ?? {})) if (d.startsWith("@arroxy/")) todo.push(d.slice(8));
  }
  return files;
};

/**
 * Whether the window built in the checkout at `root` is of its code as it
 * is: a build made by `buildRenderer`, after the newest file the build reads
 * was saved.  A `dist` from any other build, such as an earlier version of
 * the code, never is.
 */
export const rendererBuilt = (root: string = checkout): boolean => {
  const built = path.join(packagesOf(root, "renderer"), "dist");
  let at: number;
  try {
    at = fs.statSync(path.join(built, STAMP)).mtimeMs;
    fs.statSync(path.join(built, "index.html"));
  } catch {
    return false;
  }
  return sources(root).every((f) => fs.statSync(f).mtimeMs <= at);
};

/** Builds the renderer's window into `out`, with the renderer's own Vite, which reads its config. */
const viteBuild = async (out: string): Promise<void> => {
  const renderer = packagesOf(checkout, "renderer");
  const vite = createRequire(path.join(renderer, "package.json")).resolve("vite");
  const { build } = (await import(pathToFileURL(vite).href)) as {
    readonly build: (config: {
      root: string;
      logLevel: "warn";
      build: { outDir: string; emptyOutDir: true };
    }) => Promise<unknown>;
  };
  await build({ root: renderer, logLevel: "warn", build: { outDir: out, emptyOutDir: true } });
};

/**
 * Builds the checkout's window unless it is built (`rendererBuilt`): into a
 * folder of its own that then takes `dist`'s place, so a build that fails
 * leaves the window as it was, and a window open on `dist` is never read
 * half made.  `build` makes the window in the folder it is given; `clock`
 * is the time in seconds.
 */
export const buildRenderer = async (
  root: string = checkout,
  build: (out: string) => Promise<void> = viteBuild,
  clock: () => number = () => Date.now() / 1000,
): Promise<void> => {
  if (rendererBuilt(root)) return;
  const began = clock();
  const out = path.join(root, ".dev", `window-${process.pid}`);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  try {
    await build(out);
    fs.writeFileSync(path.join(out, STAMP), "");
    fs.utimesSync(path.join(out, STAMP), began, began);
    const dist = path.join(packagesOf(root, "renderer"), "dist");
    fs.rmSync(dist, { recursive: true, force: true });
    fs.renameSync(out, dist);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
};

/** A loopback port nothing listens on now. */
export const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const server = net.createServer().once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => done(port));
    });
  });

/**
 * Opens the checkout's desktop app on the scenario `name`'s data folder, on
 * its own: it outlives this process.  An app already open there shows its
 * window instead, as a second launch does, and this launch ends.  With
 * `debugPort`, the app answers a client on that port (a dev app only: it is
 * how `showInApp` moves its window to where its scenario's snapshot shows; any
 * process of this computer can drive the app through it while it runs).
 */
export const openApp = (name: string, debugPort?: number): ChildProcess => {
  const folder = path.join(scenariosFolder, name);
  fs.writeFileSync(path.join(folder, OPENED), "");
  const shellPackage = path.join(checkout, "packages", "shell");
  // The `electron` package's main is the path of its binary.
  const electron = createRequire(path.join(shellPackage, "package.json"))("electron") as string;
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
  const app = spawn(
    electron,
    [
      shellPackage,
      "--data",
      path.join(folder, "data"),
      ...(debugPort === undefined ? [] : [`--remote-debugging-port=${String(debugPort)}`]),
    ],
    { detached: true, stdio: "ignore", env },
  );
  app.unref();
  return app;
};

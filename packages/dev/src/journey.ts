// A dev scenario as a UI journey uses it (9E's Playwright journeys on the
// renderer, 9I's on the Electron app): build it in a folder of the
// journey's own, point the client at its data folder, pull its levers,
// stop it.  The folder's layout, the fixture site's control port and the
// ways a build can fall short stay inside @arroxy/dev.
//
//   const s = await openScenario("held-step", folder);
//   // the app: electron <shell> --data s.data; the CLI: ARROXY_DATA=s.data
//   await s.pull("rate-limit", "off");
//   await s.stop();

import * as fs from "node:fs";
import * as path from "node:path";
import { nothingRuns, type Programs, runScenario, stopScenario } from "./scenarios.ts";
import { pullLever } from "./levers.ts";
import type { Obj } from "./build.ts";

/** A scenario built and running, for a journey to drive. */
export interface OpenScenario {
  readonly data: string; // the data folder its daemon runs on, for any client
  readonly about: string; // the state it reached
  readonly refs: ReadonlyArray<Obj>; // the tasks it built, as the contract refs them
  // Pulls a lever of its fixture site, as `pnpm dev site` does: `sign-in`
  // also hands the core the cookie.  Rejects a lever or arguments the site
  // refuses, and once the scenario has stopped.
  readonly pull: (lever: string, ...args: ReadonlyArray<string>) => Promise<unknown>;
  // Stops its daemon, as on Quit, and waits for its fixture site to end.
  readonly stop: () => Promise<void>;
}

/**
 * Builds the scenario `name` in `folder`, deleting whatever `folder` held
 * first, and rejects, saying why, unless it reached its state: a journey on
 * a state that wasn't built would fail later and less clearly.  A build
 * that fell short is stopped before it rejects; its logs stay in `folder`.
 */
export const openScenario = async (
  name: string,
  folder: string,
  programs?: Programs,
): Promise<OpenScenario> => {
  // A build that throws, rather than falling short, may have started its
  // daemon too.
  const ran = await runScenario(name, folder, programs).catch(async (e: unknown) => {
    await stopScenario(folder);
    throw e;
  });
  if (ran._tag !== "reached") {
    await stopScenario(folder);
    const why = "why" in ran ? ran.why : ran._tag.replaceAll("_", " ");
    throw new Error(
      `The scenario ${name} wasn't built: ${why}. Its logs: ${path.join(folder, "daemon.log")}, ${path.join(folder, "site.log")}`,
    );
  }
  return {
    data: ran.data,
    about: ran.about,
    refs: ran.refs,
    pull: async (lever, ...args) => {
      const pulled = await pullLever(ran.data, lever, args);
      if (pulled._tag === "pulled") return pulled.result;
      throw new Error(
        pulled._tag === "refused"
          ? `Not pulled: ${pulled.why}`
          : pulled._tag === "core_refused"
            ? `The core took no sign-in: ${pulled.why}`
            : `The scenario ${name} in ${folder} isn't running`,
      );
    },
    stop: () => endScenario(folder),
  };
};

/**
 * Stops the dev daemon on `<folder>/data`, as on Quit, if one runs there,
 * whether a scenario or a journey's own opening started it, and waits for
 * its fixture site to end.  Rejects if the daemon didn't stop.
 */
export const endScenario = async (folder: string): Promise<void> => {
  const stopped = await stopScenario(folder);
  if (!nothingRuns(stopped))
    throw new Error(`The daemon in ${folder} didn't stop: ${JSON.stringify(stopped)}`);
};

/**
 * Copies a journey's logs into `into`, each at its place in `folder`, and
 * returns where they went: the `*.log` files at the folder's top (the dev
 * daemon's, the fixture site's, the reaper's) and one folder down (the
 * app's own daemon's, `data/daemon.log`, and the one before it).  A failed
 * journey's run keeps them where its trace is, so they outlive a folder in
 * the temp folder, which a CI runner throws away.  Files deeper down stay,
 * such as the `.log` files of Chromium's storage in the shell's profile.  It
 * never throws: it runs while a journey's own failure is being reported, so
 * a folder that is gone or a file Windows holds open only costs that file,
 * said on stderr.
 */
export const keepLogs = (folder: string, into: string): ReadonlyArray<string> => {
  const kept: Array<string> = [];
  const list = (dir: string) => {
    try {
      return fs.readdirSync(path.join(folder, dir), { withFileTypes: true });
    } catch {
      return [];
    }
  };
  const top = list("");
  const logs = [
    ...top.filter((e) => e.isFile()).map((e) => e.name),
    ...top
      .filter((e) => e.isDirectory())
      .flatMap((d) =>
        list(d.name)
          .filter((e) => e.isFile())
          .map((e) => path.join(d.name, e.name)),
      ),
  ].filter((f) => f.endsWith(".log"));
  for (const name of logs) {
    try {
      const to = path.join(into, name);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(folder, name), to);
      kept.push(to);
    } catch (e) {
      console.error(`${path.join(folder, name)} wasn't kept: ${String(e)}`);
    }
  }
  return kept;
};

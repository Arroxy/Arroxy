// The browser host: the small program a browser starts so that Arroxy's
// extension can reach the core (ARCHITECTURE.md, Daemon, "A browser's
// extension reaches the core through the browser host").  Started by the
// launcher the app writes (packages/shell/src/browsers.ts), which clears the
// browser's own environment of what would change how this runtime starts.  The
// browser ends it by closing its stdin.
//
// stdout carries the browser's frames alone and nothing is ever logged, on
// stderr neither: a browser may keep what its hosts print, and what passes
// here names pages a person has open.

import * as fs from "node:fs";
import { appExecutable, launchApp } from "@arroxy/client/node/connect";
import { checkout, defaultDataFolder } from "@arroxy/os/dataFolder";
import { coreDoor } from "./core.ts";
import { frame, frameReader } from "./frames.ts";
import { makeHost } from "./host.ts";

/** Serves the extension over this process's stdio until the browser closes it. */
export const serve = () => {
  // Whatever a library prints would break the frames, or tell of a page.
  for (const k of ["log", "info", "debug", "warn", "error", "trace", "dir", "table"] as const)
    console[k] = () => {};
  const folder = defaultDataFolder(checkout);
  // The launcher's word for this process alone, not for an app it opens.
  delete process.env["ARROXY_DATA"];

  const core = coreDoor({
    folder,
    launch: appExecutable === undefined ? undefined : launchApp(appExecutable),
    gone: () => !fs.existsSync(import.meta.filename),
    outdated: () => void end(),
  });
  const host = makeHost(core.door, (json) => void process.stdout.write(frame(json)));
  let ending = false;
  const end = async () => {
    if (ending) return;
    ending = true;
    await Promise.allSettled([host.close(), core.close()]);
    process.exit(0);
  };
  const read = frameReader(host.receive);
  process.stdin.on("data", (chunk: Buffer) => {
    if (!ending && !read(chunk)) void end();
  });
  process.stdin.once("end", () => void end());
  process.stdin.once("error", () => void end());
  // The browser closed its end.
  process.stdout.once("error", () => void end());
  for (const e of ["uncaughtException", "unhandledRejection"] as const)
    process.on(e, () => void end());
};

if (import.meta.main) serve();

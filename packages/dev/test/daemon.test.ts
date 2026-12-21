// A stop of a checkout's dev daemon (daemon.ts `stopDaemon`) on a folder
// that a start holds before it listens.

import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { discoveryPath } from "@arroxy/os/discovery";
import { stopDaemon } from "../src/daemon.ts";
import { tempFolder } from "../src/temp.ts";

// Bug: a discovery file a killed daemon left read as a daemon that listens,
// so a stop of a start on that folder that didn't listen yet asked the dead
// daemon, then failed to force-stop it.
it("a stop on a folder whose discovery file a killed daemon left waits for the start that holds the folder, never taking that file for a listening daemon: a start that ends by itself was none", async () => {
  const data = path.join(tempFolder("stale-discovery"), "data");
  fs.mkdirSync(data, { recursive: true });
  // A process that has ended: its PID names no daemon.
  const ended = spawn(process.execPath, ["-e", ""]);
  await once(ended, "exit");
  // Hand-written, as the daemon writes it (`writeDiscovery`).
  fs.writeFileSync(
    discoveryPath(data),
    JSON.stringify({
      format: 1,
      endpoint: path.join(data, "gone.sock"),
      pid: ended.pid,
      pidStartedAt: "0",
      startId: "killed",
      token: "t",
    }),
  );
  // A start that holds the folder's lock, as a daemon does before it
  // listens, says so, and ends once its stdin closes.
  const start = spawn(
    process.execPath,
    [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const lock = new DatabaseSync(${JSON.stringify(path.join(data, "lock.db"))});
       lock.exec("BEGIN EXCLUSIVE");
       process.stdout.write("held\\n");
       process.stdin.once("end", () => process.exit(0));
       process.stdin.resume();`,
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  onTestFinished(() => void start.kill("SIGKILL"));
  await once(start.stdout!, "data");
  const stopped = stopDaemon(data);
  start.stdin!.end();
  expect(await stopped).toEqual({ _tag: "none" });
});

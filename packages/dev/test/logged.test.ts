// The wait on a log a running process writes (`logGains`, logged.ts).

import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { logGains } from "../src/logged.ts";
import { tempFolder } from "../src/temp.ts";

// A process that writes as a daemon does: the log is its output, open for
// as long as it runs.  It adds `listening` as it starts and then each line
// it is sent, and changes nothing else in the log's folder.
const WRITER = `
  const fs = require("node:fs");
  fs.writeSync(1, '{"event":"listening"}\\n');
  process.on("message", (line) => fs.writeSync(1, line + "\\n"));
  process.send("up");
`;
// Starts `script` with `log` as its output, as the app starts its daemon;
// it is ended with the test.
const writing = (log: string, script: string) => {
  const out = fs.openSync(log, "a");
  const writer = spawn(process.execPath, ["-e", script], { stdio: ["ignore", out, out, "ipc"] });
  fs.closeSync(out);
  const exited = once(writer, "exit");
  onTestFinished(async () => {
    writer.kill();
    await exited;
  });
  return writer;
};

it("a wait on a log sees a line its writer adds while it keeps the log open and changes nothing else in the log's folder, from before the log exists too, and counts only the lines past the size it was given", async () => {
  const log = path.join(tempFolder("logged"), "daemon.log");
  const listening = logGains(log, ["listening"]);
  const writer = writing(log, WRITER);
  const up = once(writer, "message");
  expect(await listening).toEqual([{ event: "listening" }]);
  // The writer has started and said all it says unasked: the folder's last
  // change is behind, and the next line lands with nothing to announce it.
  await up;
  const ready = logGains(log, ["ready"], fs.statSync(log).size);
  writer.send('{"event":"ready"}');
  expect(await ready).toEqual([{ event: "ready" }]);
});

it("a wait from a size the log no longer reaches counts the whole log, as after a start moved the old log aside", async () => {
  const log = path.join(tempFolder("logged"), "daemon.log");
  fs.writeFileSync(log, '{"event":"ready"}\n');
  expect(await logGains(log, ["ready"], 1 << 20)).toEqual([{ event: "ready" }]);
});

it("a wait given the log's writer ends with the lines it left once the writer exits without the line", async () => {
  const log = path.join(tempFolder("logged"), "daemon.log");
  const writer = writing(log, `process.stdout.write('{"event":"listening"}\\n')`);
  expect(await logGains(log, ["ready"], 0, writer)).toEqual([{ event: "listening" }]);
});

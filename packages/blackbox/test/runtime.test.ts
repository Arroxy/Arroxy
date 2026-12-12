// The program the daemon runs on (daemon.ts, `runtime`): plain Node, or
// Electron's executable in Node mode when `ARROXY_BLACKBOX_RUNTIME` names it,
// as the app runs it.  The rest of the suite proves the daemon works on
// either; these prove the run is on the runtime it says, that it is one the
// packages run on, and that yt-dlp can use it to solve a site's script.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "@effect/vitest";
import packageJson from "../../../package.json" with { type: "json" };
import {
  electron as wanted,
  runtime,
  runtimeEnvironment,
  startDaemon,
  tempFolder,
} from "./daemon.ts";

const run = (args: ReadonlyArray<string>, input = "") =>
  spawnSync(runtime, args, {
    env: { PATH: process.env["PATH"] ?? "", ...runtimeEnvironment },
    input,
    encoding: "utf8",
  });

const cli = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));

// `>=24.15 <25`: the floor jsdom, in the bgutils tool, needs.
const floor = /[\d.]+/.exec(packageJson.engines.node)![0].split(".").map(Number);
const atLeast = (version: string, min: ReadonlyArray<number>) => {
  const v = version.split(".").map(Number);
  for (const [i, m] of min.entries()) if (v[i]! !== m) return v[i]! > m;
  return true;
};

// What the daemon says about itself in its diagnostics record, the one place
// a person sees which runtime a core runs on.
it("the daemon runs on Electron when the run asks for it, and its Node meets the packages' floor", async () => {
  const data = tempFolder("runtime");
  const d = startDaemon(data);
  onTestFinished(async () => {
    d.process.kill("SIGTERM");
    await d.exited;
  });
  await d.next("ready");
  const r = spawnSync(runtime, [cli, "--json", "diagnostics", "show"], {
    env: { PATH: process.env["PATH"] ?? "", ARROXY_DATA: data, ...runtimeEnvironment },
    encoding: "utf8",
  });
  expect(r.status).toBe(0);
  const line = JSON.parse(r.stdout.trim().split("\n")[0]!) as {
    value: { platform: { runtime: string } };
  };
  const [, electron, node] = /^(?:Electron ([\d.]+), )?Node ([\d.]+)$/.exec(
    line.value.platform.runtime,
  )!;
  expect(electron !== undefined).toBe(wanted);
  expect(atLeast(node!, floor), `Node ${node} is older than ${floor.join(".")}`).toBe(true);
});

// yt-dlp (yt_dlp/extractor/youtube/jsc/_builtin/node.py, 2026.08) finds a
// runtime by `<path> --version` (`v<version>`, 22.0.0 or newer), then solves a
// site's script by running it with the script on its standard input and the
// permission flag, and counts a non-zero exit or any line on standard error
// as a failure.  The script here is hand-written.
it("yt-dlp can use the runtime: it reports its version, and solves a script on its standard input under the permission flag with nothing on standard error", () => {
  const version = run(["--version"]);
  expect(version.stdout.trim()).toMatch(/^v(2[2-9]|[3-9]\d)\./);
  expect(version.stderr).toBe("");
  const solved = run(
    ["--permission", "-"],
    "console.log(JSON.stringify({ sum: [1, 2, 3].reduce((a, b) => a + b) }))",
  );
  expect(solved.stderr).toBe("");
  expect(solved.status).toBe(0);
  expect(JSON.parse(solved.stdout)).toEqual({ sum: 6 });
});

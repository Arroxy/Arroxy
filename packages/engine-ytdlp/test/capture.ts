// Records what a real yt-dlp prints for the commands the adapter runs, so
// tests can replay captured output in place of the hand-written rows
// (handwritten.ts), which stay labeled as such until a capture replaces
// them.  The real tools run only in the dev sandbox, never on a Mac, so run
// it from a Mac through the real-site launcher, by hand:
//
//   scripts/real-site.sh capture <out dir> <name>=<kind>:<link> ...
//
// or, where the real tools may run, `node packages/engine-ytdlp/test/capture.ts`
// with the same arguments.  It runs the yt-dlp Arroxy builds, from the dev
// tools cache `ARROXY_DEV_TOOLS` names.  `kind` is the command the adapter
// runs for it: `probe` (one item: `--no-playlist -J`), `listing` (a walk:
// `--flat-playlist --lazy-playlist -j`, the list's fields at its end),
// `page` (a channel's own page: `--flat-playlist -I 0 -J`) or `unlisted`
// (a probe with no walk: `--no-playlist --flat-playlist -I 0 -J`).  Each
// capture lands in `<out dir>/<name>.json`, marked `captured` with the date,
// with the yt-dlp version, the command and its output, line by line, which
// a test reads as a fixture that says where it came from.  For example:
//
//   scripts/real-site.sh capture packages/engine-ytdlp/test/captured \
//     zoo=probe:https://www.youtube.com/watch?v=jNQXAC9IVRw \
//     videos-tab=listing:https://www.youtube.com/@YouTube/videos
//
// It runs yt-dlp with the adapter's isolation flags (no config, plugins,
// update or remote components), Node as its JS runtime (recorded as
// `node:node`, so no machine's path lands in a fixture) and no proxy
// setting of its own.  It loads no site-proof provider, so a format
// YouTube serves only with a proof is missing.
// Captures are committed, so each line is scrubbed before it is written
// (@arroxy/dev/scrub): signed media links lose what carries the exit
// address, the headers yt-dlp would send are dropped, and every cookie's
// value is redacted.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { scrubLine } from "@arroxy/dev/scrub";
import { unpackDevTool } from "@arroxy/dev/tools";
import { ISOLATION, LIST_PRINT } from "../src/ytdlp.ts";

const [out, ...targets] = process.argv.slice(2);
if (out === undefined || targets.length === 0) {
  console.error("usage: capture.ts <out dir> <name>=<probe|listing|page|unlisted>:<link> ...");
  process.exit(2);
}

// The adapter's isolation flags and its JS runtime, Node, here this one.
const BASE = [...ISOLATION, "--no-js-runtimes", "--js-runtimes", `node:${process.execPath}`];
const commands: { readonly [kind: string]: (link: string) => ReadonlyArray<string> } = {
  probe: (link) => [...BASE, "--no-playlist", "-J", "--", link],
  listing: (link) => [
    ...BASE,
    "--flat-playlist",
    "--lazy-playlist",
    "-j",
    "-O",
    LIST_PRINT,
    "--",
    link,
  ],
  page: (link) => [...BASE, "--flat-playlist", "--playlist-items", "0", "-J", "--", link],
  unlisted: (link) => [
    ...BASE,
    "--no-playlist",
    "--flat-playlist",
    "--playlist-items",
    "0",
    "-J",
    "--",
    link,
  ],
};

// A folder of its own that it removes on exit, Ctrl-C included:
// ./tools.ts's temp folders need a running Vitest suite.
const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-capture-"));
process.on("exit", () => fs.rmSync(unpacked, { recursive: true, force: true }));
process.on("SIGINT", () => process.exit(130));
const tool = await unpackDevTool("yt-dlp", unpacked);
const run = (args: ReadonlyArray<string>) =>
  spawnSync(tool.files["yt-dlp"]!, args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, ...tool.env },
  });
const version = run(["--version"]).stdout.trim();
fs.mkdirSync(out, { recursive: true });
for (const target of targets) {
  const m = /^([A-Za-z0-9_-]+)=([a-z]+):(.+)$/.exec(target);
  const command = m === null ? undefined : commands[m[2]!];
  if (m === null || command === undefined) {
    console.error(`not <name>=<probe|listing|page|unlisted>:<link>: ${target}`);
    process.exit(2);
  }
  const args = command(m[3]!);
  const ran = run(args);
  const lines = (t: string) =>
    t
      .split("\n")
      .filter((l) => l !== "")
      .map(scrubLine);
  const file = path.join(out, `${m[1]}.json`);
  fs.writeFileSync(
    file,
    `${JSON.stringify(
      {
        tool: "yt-dlp",
        version,
        captured: new Date().toISOString(),
        command: [
          "yt-dlp",
          ...args.map((a) => (a === `node:${process.execPath}` ? "node:node" : a)),
        ],
        exit: ran.status,
        stdout: lines(ran.stdout),
        stderr: lines(ran.stderr),
      },
      null,
      2,
    )}\n`,
  );
  console.log(`${file}: exit ${ran.status}, ${lines(ran.stdout).length} lines`);
}

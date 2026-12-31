// Saves a release's queue with work in flight, for the upgrade test
// (packages/blackbox/test/inFlight.test.ts): starts that release's core on a
// folder of its own beside the fixture site, brings each download into its
// state as a client would (packages/dev/src/makeInFlight.ts), then stops the core
// as Quit does, or kills it, and keeps its database, its unfinished files and
// a note of what a person saw.  Nothing is written by hand.
//
//   node scripts/save-in-flight.ts <version> [--core <checkout>] [--pack <folder>]
//
// `--core`: a checkout of the release's tag with its packages installed, whose
// core it runs; absent, this one's.  save-database.ts runs it for a release
// before its tag.
// `--pack`: makes no queue here, but a folder that makes them on another
// machine, which needs Node alone.  A release's queues are saved on Windows
// too, whose paths and drives differ: take the folder to a Windows machine, run
// there what this prints, and bring the four files back beside the others.

import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { makeInFlight } from "../packages/dev/src/makeInFlight.ts";
import { packInFlight } from "../packages/dev/src/packInFlight.ts";
import { pnpmSync } from "./launch.ts";
import { inFlightFolder, migrationHash, publishedVersions } from "./saved-databases.ts";
import { git } from "./git.ts";

const root = path.join(import.meta.dirname, "..");
const { values, positionals } = parseArgs({
  options: { core: { type: "string" }, pack: { type: "string" } },
  allowPositionals: true,
});
const version = positionals[0];
if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) {
  process.stderr.write(
    "usage: node scripts/save-in-flight.ts <version> [--core <checkout>] [--pack <folder>]\n",
  );
  process.exit(64);
}
const from = path.resolve(values.core ?? root);
// A published version's queues are its own core's, or the test would open this
// version's in itself.
if (
  publishedVersions().includes(version) &&
  git(["rev-parse", "HEAD"], from) !== git(["rev-parse", `v${version}^{commit}`], from)
) {
  process.stderr.write(
    `${version} is published: give --core a checkout of its tag, v${version}.\n`,
  );
  process.exit(1);
}
const { migrations } = (await import(
  pathToFileURL(path.join(from, "packages/core/src/db.ts")).href
)) as typeof import("../packages/core/src/db.ts");
const { connect, stop } = (await import(
  pathToFileURL(path.join(from, "packages/client/src/node/connect.ts")).href
)) as typeof import("../packages/client/src/node/connect.ts");
const core = {
  commit: git(["rev-parse", "HEAD"], from).trim(),
  migrations: migrations.map(migrationHash),
  command: `node scripts/save-in-flight.ts ${version} --core <a checkout of that commit>${values.pack === undefined ? "" : " --pack <folder>, run on Windows"}`,
};
if (values.pack !== undefined) {
  const script = await packInFlight(version, from, core, path.resolve(values.pack));
  process.stdout.write(`Packed. On the other machine, in that folder: node ${script} out\n`);
  process.exit(0);
}
const program = path.join(from, "packages/core/src/main.ts");
// Both to their end, whatever comes of one: each ends its own core.
const made = await Promise.allSettled(
  (["quit", "killed"] as const).map((how) =>
    makeInFlight(version, { ...core, connect, stop, program }, how, inFlightFolder),
  ),
);
const failed = made.find((m) => m.status === "rejected");
if (failed !== undefined) throw failed.reason;
const said = made.flatMap((m) => (m.status === "fulfilled" ? [m.value] : []));
// Formatted as the repo's other files are, so the format check passes.
pnpmSync(["exec", "oxfmt", inFlightFolder], root);
process.stdout.write(`${said.join("\n")}\n`);
process.exit(0);

// Saves a release's database for the upgrade test (CONTRIBUTING.md, Tests):
// builds a data folder with the dev scenario `ended-downloads` (finished,
// cancelled and failed downloads), then a waiting download, a profile and
// a changed setting, all through the contract as a client makes them.
// Stops its daemon, so the database is checkpointed and closed, and
// writes `<version>.db` and `<version>.json` to
// packages/core/test/captured/databases/: the json says where the database came
// from, the schema it holds, the hash of each migration it ran
// (saved-databases.test.ts keeps them unchanged), and what a person finds
// in the core after an upgrade.  Then its queues with work in flight
// (save-in-flight.ts).
//
//   node scripts/save-database.ts <version>
//
// Run it for a release before it is tagged, and again if a migration
// changes before the tag; a release's build refuses a version whose saved
// database ran other migrations (saved-databases.ts).

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pnpmSync } from "./launch.ts";
import { migrations, SCHEMA } from "../packages/core/src/db.ts";
import { DOWNLOAD_LINK } from "../packages/core/src/feeds.ts";
import { migrationHash, savedFolder, savedReleases } from "./saved-databases.ts";
import * as fixture from "../packages/fixture-site/src/site.ts";

type Obj = { readonly [k: string]: any };

// The wait's code and, of a pause, whose it is; a hold's own times are left out.
const waitOf = (w: Obj) => ({ _tag: w["_tag"], ...(w["by"] === undefined ? {} : { by: w["by"] }) });

const SCENARIO = "ended-downloads";
const version = process.argv[2];
if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) {
  process.stderr.write("usage: node scripts/save-database.ts <version>, such as 1.0.0\n");
  process.exit(64);
}
const root = path.join(import.meta.dirname, "..");
const out = savedFolder;
// The scenario's daemon and its folders use /tmp, not this user's temp folder,
// so no per-user path lands in the database; its home is under the scenario's folder.
process.env["TMPDIR"] = "/tmp";
// Loaded now: a scenario reads the temp folder as it loads.
const { runScenario, stopScenario } = await import("../packages/dev/src/scenarios.ts");
// A published version's saved database is what holds its migrations: saved
// again from an edited one, it would pass that edit.
if (
  savedReleases().includes(version) &&
  execFileSync(
    "git",
    ["ls-remote", "--tags", path.posix.dirname(DOWNLOAD_LINK), `refs/tags/v${version}`],
    { encoding: "utf8" },
  ) !== ""
) {
  process.stderr.write(`${version} is published and its database is saved: it stays as it is.\n`);
  process.exit(1);
}
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-saved-database-"));

const file = path.join(out, `${version}.db`);
let inventory: Obj;
let schema: number;
try {
  // As a release runs it: with every area on, the database has tables no user's has.
  const ran = await runScenario(SCENARIO, folder, undefined, true);
  if (ran._tag !== "reached") throw new Error(`the scenario did not run: ${ran._tag}`);

  // What a person finds after an upgrade, read through the contract.
  const call = (method: string, payload: unknown): Obj =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [path.join(root, "packages/cli/src/main.ts"), "call", method, JSON.stringify(payload)],
        { encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, ARROXY_DATA: ran.data } },
      ),
    );
  const find = (of: string): ReadonlyArray<Obj> =>
    call("find", { of: { _tag: of, where: {} }, page: { limit: 100 } })["records"];
  call("add", {
    profile: "builtin.everything",
    inputs: [{ _tag: "link", url: fixture.link("later") }],
    want: "paused",
  });
  call("edit", {
    batch: [
      {
        ref: { _tag: "profile" },
        patch: { name: "Saved profile", choices: { "quality.height": 720 } },
      },
    ],
  });
  call("edit", {
    batch: [{ ref: { _tag: "setting", key: "other_sites" }, patch: { value: { pause: 8000 } } }],
  });
  inventory = {
    tasks: find("task").map((r) => ({
      id: r["ref"]["id"],
      state: r["state"]["_tag"],
      // What the task waits on, as the contract reports it: the paused add's pause.
      wait: r["state"]["wait"] === undefined ? null : waitOf(r["state"]["wait"]),
      link: r["input"]["url"],
    })),
    results: find("result").map((r) => r["message"]),
    profiles: find("profile")
      .filter((r) => r["builtIn"] === undefined)
      .map((r) => ({ key: r["ref"]["key"], name: r["message"], layer: r["layer"] })),
    // The scenario's own route to its fixture site is left out: the database has
    // it (`heldIn`, packages/journey/src/saved.ts).
    settings: Object.fromEntries(
      find("setting")
        .filter((r) => r["userSet"] === true && r["ref"]["key"] !== "route")
        .map((r) => [r["ref"]["key"], r["spec"]["value"]]),
    ),
  };

  // Stopped, so the database is checkpointed and closed before it is copied.
  const stopped = await stopScenario(folder);
  if (stopped._tag !== "stopped") throw new Error(`the daemon did not stop: ${stopped._tag}`);
  // The copy is checkpointed and compacted before it is kept.
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(path.join(ran.data, "arroxy.db"), file);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.exec("VACUUM");
  schema = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  db.close();
  if (schema !== SCHEMA)
    throw new Error(`the core wrote schema ${schema}, where a release has ${SCHEMA}`);
  fs.rmSync(`${file}-wal`, { force: true });
  fs.rmSync(`${file}-shm`, { force: true });
} finally {
  // A no-op once stopped; stops a daemon a failed run left.
  await stopScenario(folder);
  fs.rmSync(folder, { recursive: true, force: true });
}

const date = new Date().toISOString().slice(0, 10);
const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
fs.writeFileSync(
  path.join(out, `${version}.json`),
  `${JSON.stringify(
    {
      provenance: `captured: Arroxy ${version}'s core, ${date}, at commit ${commit}, by \`node scripts/save-database.ts ${version}\`: the dev scenario ${SCENARIO}, then a paused add, a new profile and the limits of all other sites, all through the contract; the daemon stopped, the file checkpointed and VACUUMed`,
      schema,
      migrations: migrations.slice(0, schema).map(migrationHash),
      inventory,
    },
    null,
    2,
  )}\n`,
);
// Formatted as the repo's other files are, so the format check passes.
pnpmSync(["exec", "oxfmt", path.join(out, `${version}.json`)], root);
process.stdout.write(`Saved ${file}: schema ${schema}\n`);
execFileSync(process.execPath, [path.join(root, "scripts/save-in-flight.ts"), version], {
  cwd: root,
  stdio: "inherit",
});

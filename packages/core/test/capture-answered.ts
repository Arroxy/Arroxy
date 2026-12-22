// Records what a released core keeps of the import's answer, for the tests
// that open such a database in the current core: old-data.test.ts puts the
// row in the release's saved database (captured/databases).  By hand, from a
// checkout of the release with its packages installed:
//
//   node packages/core/test/capture-answered.ts <checkout> <version> <out file>
//
// The release's own code builds a database beside a folder holding the
// hand-written settings-0.7.4-changed.json, once per answer: Bring over
// everything, Start fresh, and none yet.  The file holds the release's
// commit, the date, the command and each `host_heartbeat` row.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { Effect } from "effect";

const [checkout, version, out] = process.argv.slice(2);
if (checkout === undefined || version === undefined || out === undefined) {
  console.error("usage: capture-answered.ts <checkout> <version> <out file>");
  process.exit(2);
}
// The release's modules, typed as today's, which they are near enough for this.
const from = <M>(file: string) =>
  import(pathToFileURL(path.join(checkout, "packages/core/src", file)).href) as Promise<M>;
const db = await from<typeof import("../src/db.ts")>("db.ts");
const old = await from<typeof import("../src/old-arroxy.ts")>("old-arroxy.ts");
const { makeSettings, hotkeyOsOf } = await from<typeof import("../src/settings.ts")>("settings.ts");
const { makeHost } = await from<typeof import("../src/host.ts")>("host.ts");
const { makeHub } = await from<typeof import("../src/hub.ts")>("hub.ts");
const { dataFolderFiles: files } = await from<typeof import("../src/files.ts")>("files.ts");

// The old folder's path as the file records it, so no machine's own shows.
const PLACE = "/old-arroxy";
const at = Date.now() * 1000;
const answers = {
  everything: "everything",
  startFresh: { groups: [], profiles: [] },
  unanswered: undefined,
} as const;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-capture-answered-"));
const rows: Record<string, unknown> = {};
try {
  const place = path.join(root, "old");
  fs.mkdirSync(place);
  fs.copyFileSync(
    path.join(import.meta.dirname, "old-arroxy/settings-0.7.4-changed.json"),
    path.join(place, "settings.json"),
  );
  const home = "/Users/u";
  const homes = Effect.succeed({
    downloads: `${home}/Downloads`,
    videos: `${home}/Movies`,
    music: `${home}/Music`,
    pictures: `${home}/Pictures`,
    documents: `${home}/Documents`,
    desktop: `${home}/Desktop`,
  } as never);
  for (const [name, answer] of Object.entries(answers)) {
    const data = path.join(root, name);
    fs.mkdirSync(data);
    const row = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* db.openDatabase(data, at, () => Effect.void, {
            onCreate: old.findOldArroxy({ places: [place], platform: "darwin", homes, files, at }),
          });
          if (opened._tag !== "open") return yield* Effect.die(opened.failure);
          const { sql } = opened;
          const settings = makeSettings(sql, yield* makeHub, {
            ownToolCheck: () => Effect.succeed(undefined),
            os: hotkeyOsOf("darwin"),
          });
          const host = makeHost(() => Effect.void, undefined, {
            sql,
            version,
            oldArroxy: old.oldArroxyQuestion({ sql, settings, platform: "darwin", homes, files }),
          });
          if (answer !== undefined) yield* host.answerImport(answer);
          const [heartbeat] = yield* sql`SELECT told_version, upgrade FROM host_heartbeat`;
          return heartbeat;
        }),
      ) as Effect.Effect<unknown>,
    );
    rows[name] = JSON.parse(JSON.stringify(row).replaceAll(place, PLACE)) as unknown;
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
const commit = execFileSync("git", ["-C", checkout, "rev-parse", "HEAD"], { encoding: "utf8" });
const provenance = `captured: Arroxy ${version}'s core, ${new Date().toISOString().slice(0, 10)}, at commit ${commit.trim()}, by \`node packages/core/test/capture-answered.ts <checkout> ${version} <out file>\``;
fs.writeFileSync(out, `${JSON.stringify({ provenance, place: PLACE, ...rows }, null, 2)}\n`);

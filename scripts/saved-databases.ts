// The databases saved from releases (save-database.ts), which
// packages/core/test/saved-databases.test.ts opens in the current core.
//
//   node scripts/saved-databases.ts --released <version>
//       that <version>'s database is saved and ran this commit's migrations:
//       a release's build runs it, so no release ships a schema that isn't saved
//
// A release whose database isn't saved leaves nothing to fail an edit of a
// migration its users' databases already ran.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { migrations } from "../packages/core/src/db.ts";

type Obj = { readonly [k: string]: any };
type Migrations = ReadonlyArray<ReadonlyArray<string>>;

/** What `<version>.json` says of the database beside it. */
export interface SavedDatabase {
  /** Where the database came from: the release, the date, the commit and the command. */
  readonly provenance: string;
  readonly schema: number;
  /** The hash (`migrationHash`) of each migration it ran, in order. */
  readonly migrations: ReadonlyArray<string>;
  /** What a person finds in the core after an upgrade. */
  readonly inventory: {
    readonly tasks: ReadonlyArray<{
      readonly id: string;
      readonly state: string;
      readonly wait: Obj | null;
      readonly link: string;
    }>;
    readonly results: ReadonlyArray<string>;
    readonly profiles: ReadonlyArray<{
      readonly key: string;
      readonly name: string;
      readonly layer: Obj;
    }>;
    readonly settings: Obj;
  };
}

/** The folder of `<version>.db` and `<version>.json`, one pair per release. */
export const savedFolder = path.join(
  import.meta.dirname,
  "../packages/core/test/captured/databases",
);

/** The releases whose database is saved. */
export const savedReleases = (folder = savedFolder): ReadonlyArray<string> =>
  (fs.existsSync(folder) ? fs.readdirSync(folder) : [])
    .filter((f) => f.endsWith(".json"))
    .map((f) => path.basename(f, ".json"))
    .toSorted();

export const readSaved = (version: string, folder = savedFolder): SavedDatabase =>
  JSON.parse(fs.readFileSync(path.join(folder, `${version}.json`), "utf8")) as SavedDatabase;

export const migrationHash = (statements: ReadonlyArray<string>): string =>
  createHash("sha256").update(JSON.stringify(statements)).digest("hex");

/** Why `version` can't ship with the migrations `now`; none when its saved database ran exactly those. */
export const unsaved = (
  version: string,
  now: Migrations = migrations,
  folder = savedFolder,
): string | undefined => {
  const fix = `run \`node scripts/save-database.ts ${version}\` and commit what it writes before cutting the release`;
  if (
    !savedReleases(folder).includes(version) ||
    !fs.existsSync(path.join(folder, `${version}.db`))
  )
    return `${version}'s database isn't saved: ${fix}.`;
  const ran = readSaved(version, folder).migrations;
  const ships = now.map(migrationHash);
  return ran.length === ships.length && ran.every((h, i) => h === ships[i])
    ? undefined
    : `${version}'s saved database ran other migrations than this commit's: ${fix}.`;
};

if (import.meta.main) {
  const [flag, version, ...rest] = process.argv.slice(2);
  if (flag !== "--released" || version === undefined || rest.length > 0) {
    process.stderr.write("usage: node scripts/saved-databases.ts --released <version>\n");
    process.exitCode = 64;
  } else {
    const why = unsaved(version);
    console.log(why ?? `${version}'s database is saved, with this commit's migrations.`);
    process.exitCode = why === undefined ? 0 : 1;
  }
}

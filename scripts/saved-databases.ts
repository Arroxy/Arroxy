// The databases saved from releases (save-database.ts), which
// packages/core/test/saved-databases.test.ts opens in the current core.
//
//   node scripts/saved-databases.ts --released <version>
//       that <version>'s database and its queues with work in flight
//       (save-in-flight.ts) are saved and ran this commit's migrations, and
//       that every version published before it is saved too: a release's build
//       runs it, so none ships a schema that isn't saved, nor with an upgrade
//       from an earlier version untried
//
// A release whose database isn't saved leaves nothing to fail an edit of a
// migration its users' databases already ran.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { migrations } from "../packages/core/src/db.ts";
import { DOWNLOAD_LINK } from "../packages/core/src/feeds.ts";
import { git } from "./git.ts";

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

const inRepo = "packages/core/test/captured/databases";
/** The folder of `<version>.db` and `<version>.json`, one pair per release. */
export const savedFolder = path.join(import.meta.dirname, "..", inRepo);

/** The folder of each release's queues with work in flight (save-in-flight.ts). */
export const inFlightFolder = path.join(savedFolder, "..", "in-flight");

/** The releases whose database is saved. */
export const savedReleases = (folder = savedFolder): ReadonlyArray<string> =>
  (fs.existsSync(folder) ? fs.readdirSync(folder) : [])
    .filter((f) => f.endsWith(".json"))
    .map((f) => path.basename(f, ".json"))
    .toSorted();

/** The releases whose database `commit` of the repo at `root` holds, whatever its checkout does. */
export const savedAt = (commit: string, root: string): ReadonlyArray<string> =>
  git(["ls-tree", "--name-only", commit, "--", `${inRepo}/`], root)
    .split("\n")
    .filter((f) => f.endsWith(".json"))
    .map((f) => path.posix.basename(f, ".json"));

/**
 * Writes `version`'s database and its note, as `commit` holds them, into the
 * folder `to`, with the rows its import question's answers left where the
 * commit holds them (`answered-<version>.json`, capture-answered.ts), and
 * answers their paths in that order.
 */
export const writeSavedAt = (
  commit: string,
  version: string,
  to: string,
  root: string,
): readonly [database: string, note: string, answered?: string] => {
  fs.mkdirSync(to, { recursive: true });
  const write = (name: string, folder = inRepo) => {
    const file = path.join(to, name);
    // Bytes, which `git` would decode as text.
    const held = execFileSync("git", ["show", `${commit}:${folder}/${name}`], {
      cwd: root,
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
    fs.writeFileSync(file, held);
    return file;
  };
  const answered = `answered-${version}.json`;
  const beside = path.posix.dirname(inRepo);
  const held = git(["ls-tree", "--name-only", commit, "--", `${beside}/${answered}`], root);
  return [
    write(`${version}.db`),
    write(`${version}.json`),
    ...(held.trim() === "" ? ([] as const) : ([write(answered, beside)] as const)),
  ];
};

export const readSaved = (version: string, folder = savedFolder): SavedDatabase =>
  JSON.parse(fs.readFileSync(path.join(folder, `${version}.json`), "utf8")) as SavedDatabase;

export const migrationHash = (statements: ReadonlyArray<string>): string =>
  createHash("sha256").update(JSON.stringify(statements)).digest("hex");

// The notes of `version`'s queues with work in flight, macOS's and Windows', a
// quit and a killed one each; none unless all are saved whole.
const inFlightNotes = (
  version: string,
  folder: string,
): ReadonlyArray<{ readonly migrations: ReadonlyArray<string> }> | undefined => {
  const files = ["quit", "killed", "windows-quit", "windows-killed"].map((how) =>
    path.join(folder, `${version}-${how}`),
  );
  return files.every((f) => fs.existsSync(`${f}.db`) && fs.existsSync(`${f}.json`))
    ? files.map((f) => JSON.parse(fs.readFileSync(`${f}.json`, "utf8")))
    : undefined;
};

// How `version`'s queues are made: this system's by a run here, and Windows' by
// a run there of what `--pack` makes.  `core`: the option naming its checkout.
const queuesMade = (version: string, core = "") =>
  `\`node scripts/save-in-flight.ts ${version}${core}\` on macOS, and for Windows' the same with \`--pack <folder>\`, which says what to run on a Windows machine`;

/** Why `version` can't ship with the migrations `now`; none when its saved database ran exactly those, and its queues with work in flight are saved too. */
export const unsaved = (
  version: string,
  now: Migrations = migrations,
  folder = savedFolder,
  inFlight = path.join(folder, "..", "in-flight"),
): string | undefined => {
  const fix = `run \`node scripts/save-database.ts ${version}\` and commit what it writes before cutting the release`;
  if (
    !savedReleases(folder).includes(version) ||
    !fs.existsSync(path.join(folder, `${version}.db`))
  )
    return `${version}'s database isn't saved: ${fix}.`;
  const ran = readSaved(version, folder).migrations;
  const ships = now.map(migrationHash);
  const same = (hashes: ReadonlyArray<string>) =>
    hashes.length === ships.length && hashes.every((h, i) => h === ships[i]);
  if (!same(ran))
    return `${version}'s saved database ran other migrations than this commit's: ${fix}.`;
  const queues = inFlightNotes(version, inFlight);
  const make = `make them by ${queuesMade(version)}, and commit them before cutting the release`;
  if (queues === undefined) return `${version}'s queues with work in flight aren't saved: ${make}.`;
  return queues.every((q) => same(q.migrations))
    ? undefined
    : `${version}'s queues with work in flight ran other migrations than this commit's: ${make}.`;
};

// The first version with a database of this kind: old Arroxy's came before it.
const FIRST = "1.0.0";
// The first whose queues with work in flight are saved.
const FIRST_IN_FLIGHT = "1.3.3";

/** The versions published, by their tags on GitHub, old Arroxy's among them. */
export const publishedVersions = (): ReadonlyArray<string> =>
  execFileSync("git", ["ls-remote", "--tags", "--refs", path.posix.dirname(DOWNLOAD_LINK)], {
    encoding: "utf8",
  })
    .split("\n")
    .flatMap((l) => /\trefs\/tags\/v(\d+\.\d+\.\d+)$/.exec(l)?.[1] ?? []);

/**
 * Why `version` can't ship after the `published` ones; none when each older
 * one's database is saved, and from `FIRST_IN_FLIGHT` on its queues with
 * work in flight.  One released from a branch of its own leaves its database
 * there, and its notes, by which the core's tests would miss it.
 * Throws when `published` names no version, which would check nothing.
 */
export const unsavedBefore = (
  version: string,
  published: ReadonlyArray<string>,
  folder = savedFolder,
  inFlight = path.join(folder, "..", "in-flight"),
): string | undefined => {
  if (published.length === 0) throw new Error("no published version was found to check");
  const older = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) < 0;
  const saved = savedReleases(folder);
  const missing = published.filter(
    (v) =>
      older(v, version) &&
      !older(v, FIRST) &&
      !(
        saved.includes(v) &&
        fs.existsSync(path.join(folder, `${v}.db`)) &&
        (older(v, FIRST_IN_FLIGHT) || inFlightNotes(v, inFlight) !== undefined)
      ),
  );
  return missing.length === 0
    ? undefined
    : missing
        .map(
          (v) =>
            `${v}'s database or its queues with work in flight aren't here, so its users' upgrade is untried: bring over what its release commit holds, tag v${v}, its What's new too, and make the queues it lacks by ${queuesMade(v, " --core <a checkout of its tag>")}.`,
        )
        .join("\n");
};

if (import.meta.main) {
  const [flag, version, ...rest] = process.argv.slice(2);
  if (flag !== "--released" || version === undefined || rest.length > 0) {
    process.stderr.write("usage: node scripts/saved-databases.ts --released <version>\n");
    process.exitCode = 64;
  } else {
    const why = unsaved(version) ?? unsavedBefore(version, publishedVersions());
    console.log(
      why ??
        `${version}'s database is saved, with this commit's migrations, and so is each earlier version's.`,
    );
    process.exitCode = why === undefined ? 0 : 1;
  }
}

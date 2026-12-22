// Old Arroxy's data folder as the journey stages it on a clean machine, with
// the files its downloads made, and the check that the install left both as
// they were (CONTRIBUTING.md, non-negotiable 5).

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { oldArroxyPlaces } from "@arroxy/os/oldArroxy";

/** The files old Arroxy's folder is staged from. */
export interface OldArroxy {
  readonly settings: string;
  /** A `queue.json` old Arroxy wrote for a user whose downloads went under `DOWNLOADS`. */
  readonly queue?: string;
  /** The cookie database its Explore left, signed in to `SIGNED_IN` alone. */
  readonly cookies?: string;
}

/** Where the user the staged `queue.json` was captured from kept downloads; each machine's own user's Downloads stands in for it. */
export const DOWNLOADS = "/Users/admin/Downloads";

/** The one site the staged cookies are signed in to: its id, and its name in the window. */
export const SIGNED_IN = { site: "instagram", name: "Instagram" } as const;

/** What the staged downloads are, by their titles there: `missing`, of the finished, the one whose file is gone. */
export interface OldDownloads {
  readonly finished: ReadonlyArray<string>;
  readonly unfinished: ReadonlyArray<string>;
  readonly missing: string;
}

/** A staged folder and what every entry of it was when staged. */
export interface Staged {
  readonly folder: string;
  readonly before: ReadonlyMap<string, string>;
  readonly downloads?: OldDownloads & {
    /** The folder their files are in, and what every entry of it was. */
    readonly folder: string;
    readonly before: ReadonlyMap<string, string>;
  };
  readonly signIns: boolean;
}

/**
 * Every entry under `folder` by its relative name, with its kind, mode,
 * size, modification time and contents' sha256, so any write, touch or
 * chmod shows.
 */
export const fingerprint = (folder: string): ReadonlyMap<string, string> =>
  new Map(
    fs
      .readdirSync(folder, { recursive: true, encoding: "utf8" })
      .toSorted()
      .map((name) => {
        const s = fs.lstatSync(path.join(folder, name), { bigint: true });
        const kind = s.isFile() ? "file" : s.isDirectory() ? "directory" : "other";
        const contents = s.isFile()
          ? createHash("sha256")
              .update(fs.readFileSync(path.join(folder, name)))
              .digest("hex")
          : "";
        return [name, `${kind} ${s.mode} ${s.size} ${s.mtimeNs} ${contents}`] as const;
      }),
  );

/** The names that differ between two fingerprints, whether added, removed or changed. */
export const differing = (
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): ReadonlyArray<string> =>
  [...new Set([...before.keys(), ...after.keys()])]
    .filter((name) => before.get(name) !== after.get(name))
    .toSorted();

type Row = {
  readonly title: string;
  readonly status: string;
  readonly artifacts: ReadonlyArray<{
    readonly kind: string;
    readonly path: string;
    readonly sizeBytes?: number;
    readonly internal?: boolean;
  }>;
};

// Writes `queue` into `folder` with its paths moved to this machine's user's
// Downloads, and there each finished download's file at its old size, but
// for the last one's, which its user deleted since.
const stageDownloads = (queue: string, folder: string): NonNullable<Staged["downloads"]> => {
  const own = path.join(os.homedir(), "Downloads");
  const moved = (text: string) =>
    text.replaceAll(new RegExp(`${DOWNLOADS}((?:/[^/]*)*)`, "g"), (_, rest: string) =>
      path.join(own, ...rest.split("/")),
    );
  const text = JSON.stringify(
    JSON.parse(fs.readFileSync(queue, "utf8"), (_, v: unknown) =>
      typeof v === "string" ? moved(v) : v,
    ),
  );
  fs.writeFileSync(path.join(folder, "queue.json"), text);
  const { items } = JSON.parse(text) as { readonly items: ReadonlyArray<Row> };
  const finished = items.filter((i) => i.status === "done");
  const gone = finished.at(-1);
  if (gone === undefined || finished.length < 2 || finished.length === items.length)
    throw new Error(`${queue} needs two finished downloads and an unfinished one`);
  const files = finished.flatMap((i) =>
    i.artifacts.filter((a) => a.kind === "media" && a.internal !== true),
  );
  const at = path.dirname(files[0]!.path);
  if (fs.lstatSync(at, { throwIfNoEntry: false }) !== undefined)
    throw new Error(`${at} exists: a clean machine has no old downloads`);
  fs.mkdirSync(at, { recursive: true });
  for (const f of files.filter((f) => !gone.artifacts.includes(f))) {
    fs.writeFileSync(f.path, "");
    fs.truncateSync(f.path, f.sizeBytes);
  }
  return {
    finished: finished.map((i) => i.title),
    unfinished: items.filter((i) => i.status !== "done").map((i) => i.title),
    missing: gone.title,
    folder: at,
    before: fingerprint(at),
  };
};

/**
 * Makes old Arroxy's folder for this machine's user (`oldArroxyPlaces`'
 * first, from the environment the journey runs in, which inside the
 * Flatpak's sandbox is the Flatpak's own) holding what `old` names, each
 * under the name old Arroxy gave it, and the files of its downloads.
 * Throws when a folder it would make already exists, since a clean machine
 * has none and a user's would be read.
 */
export const stage = (old: OldArroxy): Staged => {
  const folder = oldArroxyPlaces(process.platform, process.env)[0];
  if (folder === undefined) throw new Error("the environment names no place for old Arroxy");
  if (fs.lstatSync(folder, { throwIfNoEntry: false }) !== undefined)
    throw new Error(`${folder} exists: a clean machine has no old Arroxy`);
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(old.settings, path.join(folder, "settings.json"));
  const downloads = old.queue === undefined ? undefined : stageDownloads(old.queue, folder);
  if (old.cookies !== undefined) {
    // Chromium keeps a profile's cookies in a folder of their own on Windows alone.
    const store = path.join(
      folder,
      "Partitions",
      "arroxy-explore",
      ...(process.platform === "win32" ? ["Network"] : []),
    );
    fs.mkdirSync(store, { recursive: true });
    fs.copyFileSync(old.cookies, path.join(store, "Cookies"));
  }
  return {
    folder,
    before: fingerprint(folder),
    ...(downloads === undefined ? {} : { downloads }),
    signIns: old.cookies !== undefined,
  };
};

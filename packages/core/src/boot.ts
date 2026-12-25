// Why a daemon's start failed, as a bootFailures code (contract,
// handshake.ts), from the errors that failed it (ARCHITECTURE.md, Daemon,
// "Startup state").

import * as path from "node:path";
import { english } from "./english.ts";
import { type BootFailure, bootFailures } from "@arroxy/contract/handshake";
import { isBusy, sqliteCode } from "@arroxy/os/lock";

export interface Failure {
  readonly code: keyof typeof bootFailures;
  readonly params: { readonly [k: string]: unknown };
}

/**
 * A failure as the hello's state and the `failed` line carry it, in English,
 * which a client that doesn't know the code shows as it is: the room `no_room`
 * misses reads there in MB, and stays in bytes in the params.
 */
export const reasonOf = (f: Failure): BootFailure => ({
  code: f.code,
  params: f.params as BootFailure["params"] & object,
  message: english(
    bootFailures[f.code],
    f.code === "no_room"
      ? { ...f.params, missing: `${Math.ceil(Number(f.params["missing"]) / 1e6)} MB` }
      : f.params,
  ),
});

// The OS refusing a file or folder: no right, read-only, something else in
// the way (EEXIST, ENOTDIR, EISDIR), or no room, on the drive or left to the
// user there.
const REFUSED = new Map(
  Object.entries({
    EACCES: "data_folder_unwritable",
    EPERM: "data_folder_unwritable",
    EROFS: "data_folder_unwritable",
    ENOTDIR: "data_folder_unwritable",
    EEXIST: "data_folder_unwritable",
    EISDIR: "data_folder_unwritable",
    ENOSPC: "disk_full",
    EDQUOT: "disk_full",
  } as const),
);
// SQLite unable to read or write its file: read-only, I/O, can't open; or no room.
const SQLITE_REFUSED = new Map([
  [8, "data_folder_unwritable"],
  [10, "data_folder_unwritable"],
  [14, "data_folder_unwritable"],
  [13, "disk_full"],
] as const);
const RANK: { readonly [code: string]: number } = {
  database_corrupt: 0,
  database_in_use: 1,
  disk_full: 2,
  data_folder_unwritable: 3,
  start_failed: 4,
};

const inside = (folder: string, p: string) => {
  const rel = path.relative(folder, p);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

// Each error along a chain of causes, the outermost first.
const chain = (e: unknown): ReadonlyArray<object> => {
  const out: Array<object> = [];
  for (let x = e; typeof x === "object" && x !== null && out.length < 8;) {
    out.push(x);
    x = (x as { cause?: unknown }).cause;
  }
  return out;
};

const one = (
  error: unknown,
  dataFolder: string,
  database: string,
  inDataFolder: boolean,
): Failure => {
  const sqlite = sqliteCode(error);
  if (sqlite === 11 || sqlite === 26)
    return { code: "database_corrupt", params: { path: database } };
  if (isBusy(error)) return { code: "database_in_use", params: { path: database } };
  const refused = SQLITE_REFUSED.get(sqlite as never);
  if (refused !== undefined) return { code: refused, params: { path: dataFolder } };
  const links = chain(error);
  for (const x of links) {
    const { code, path: from, dest } = x as { code?: unknown; path?: unknown; dest?: unknown };
    const why = REFUSED.get(code as never);
    if (why === undefined) continue;
    const named = [from, dest].filter((p): p is string => typeof p === "string");
    // A path on the way to the data folder counts too: Windows names the
    // file in the way of a folder made with its parents.
    const ours = (p: string) => inside(dataFolder, p) || inside(p, dataFolder);
    // What a start writes is in the data folder, so a full disk whose error
    // names no file, as a failed write's, is that folder's.
    if (named.length === 0 ? inDataFolder || why === "disk_full" : named.every(ours))
      return { code: why, params: { path: dataFolder } };
  }
  const deepest = [...links].reverse().find((x) => typeof (x as Error).message === "string");
  return {
    code: "start_failed",
    params: { cause: deepest === undefined ? String(error) : (deepest as Error).message },
  };
};

// The most specific of what `errors` read as: a damaged `database`, then
// one another program holds, then the data folder the OS refused, then the cause itself.  An OS refusal
// counts as the data folder's only when every file it names is inside it,
// or, naming none, when `inDataFolder` says the step worked there.
export const failureOf = (
  errors: ReadonlyArray<unknown>,
  dataFolder: string,
  database: string,
  inDataFolder = false,
): Failure =>
  errors
    .map((e) => one(e, dataFolder, database, inDataFolder))
    .reduce<Failure | undefined>(
      (best, f) => (best === undefined || RANK[f.code]! < RANK[best.code]! ? f : best),
      undefined,
    ) ?? { code: "start_failed", params: { cause: "unknown" } };

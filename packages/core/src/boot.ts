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
    bootFailures[f.code].message,
    f.code === "no_room"
      ? { ...f.params, missing: `${Math.ceil(Number(f.params["missing"]) / 1e6)} MB` }
      : f.params,
  ),
});

// The OS refusing a file or folder: no right, read-only, something else in
// the way (EEXIST, ENOTDIR, EISDIR), or no room.
const REFUSED = new Set(["EACCES", "EPERM", "EROFS", "ENOTDIR", "EEXIST", "EISDIR", "ENOSPC"]);
// SQLite unable to read or write its file: read-only, I/O, full, can't open.
const SQLITE_REFUSED = new Set([8, 10, 13, 14]);
const RANK: { readonly [code: string]: number } = {
  database_corrupt: 0,
  database_in_use: 1,
  data_folder_unwritable: 2,
  start_failed: 3,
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
  if (sqlite !== undefined && SQLITE_REFUSED.has(sqlite))
    return { code: "data_folder_unwritable", params: { path: dataFolder } };
  const links = chain(error);
  for (const x of links) {
    const { code, path: from, dest } = x as { code?: unknown; path?: unknown; dest?: unknown };
    if (typeof code !== "string" || !REFUSED.has(code)) continue;
    const named = [from, dest].filter((p): p is string => typeof p === "string");
    // A path on the way to the data folder counts too: Windows names the
    // file in the way of a folder made with its parents.
    const ours = (p: string) => inside(dataFolder, p) || inside(p, dataFolder);
    if (named.length === 0 ? inDataFolder : named.every(ours))
      return { code: "data_folder_unwritable", params: { path: dataFolder } };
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

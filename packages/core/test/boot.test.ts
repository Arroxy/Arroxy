import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { failureOf } from "../src/boot.ts";

const data = path.join(path.sep, "users", "u", "arroxy");
const database = path.join(data, "arroxy.db");
// Hand-written, shaped as they reach the daemon: node:sqlite's errors carry
// SQLite's code in `errcode`, under the SQL client's own error; the OS's
// carry `code` and `path`.
const sqlite = (errcode: number, message: string) =>
  new Error("Failed to execute statement", {
    cause: Object.assign(new Error(message), { errcode }),
  });
const os = (code: string, at: string, message = `${code}: ${at}`) =>
  Object.assign(new Error(message), { code, path: at });

it.each([
  [
    "a file that isn't a database",
    [sqlite(26, "file is not a database")],
    { code: "database_corrupt", params: { path: database } },
  ],
  [
    "damaged pages",
    [sqlite(11, "database disk image is malformed")],
    { code: "database_corrupt", params: { path: database } },
  ],
  [
    "a database it can't open",
    [sqlite(14, "unable to open database file")],
    { code: "data_folder_unwritable", params: { path: data } },
  ],
  [
    "a folder in the way inside the data folder",
    [os("ENOTDIR", path.join(data, "tools"))],
    { code: "data_folder_unwritable", params: { path: data } },
  ],
  [
    "a database whose drive is full",
    [sqlite(13, "database or disk is full")],
    { code: "disk_full", params: { path: data } },
  ],
  [
    "a file there is no room to write, which its error doesn't name",
    [Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })],
    { code: "disk_full", params: { path: data } },
  ],
  [
    "a refusal outside the data folder, such as a download's folder",
    [os("EACCES", path.join(path.sep, "users", "u", "Videos", "x.part"))],
    {
      code: "start_failed",
      params: { cause: `EACCES: ${path.join(path.sep, "users", "u", "Videos", "x.part")}` },
    },
  ],
  [
    "a move out of the data folder its destination refused",
    [
      Object.assign(os("EACCES", path.join(data, "x")), {
        dest: path.join(path.sep, "elsewhere", "x"),
      }),
    ],
    { code: "start_failed", params: { cause: `EACCES: ${path.join(data, "x")}` } },
  ],
  [
    "a refusal naming no file",
    [Object.assign(new Error("permission denied"), { code: "EACCES" })],
    { code: "start_failed", params: { cause: "permission denied" } },
  ],
  [
    "a name too long",
    [os("ENAMETOOLONG", path.join(data, "x"), "name too long")],
    { code: "start_failed", params: { cause: "name too long" } },
  ],
  [
    "an SQL error, by its innermost cause",
    [sqlite(1, "no such table: tasks")],
    { code: "start_failed", params: { cause: "no such table: tasks" } },
  ],
  [
    "a database another program holds",
    [sqlite(5, "database is locked")],
    { code: "database_in_use", params: { path: database } },
  ],
  [
    "several errors, by the most specific",
    [new Error("a finalizer failed"), sqlite(26, "file is not a database")],
    { code: "database_corrupt", params: { path: database } },
  ],
] as const)("reads %s", (_, errors, failure) => {
  expect(failureOf(errors, data, database)).toEqual(failure);
});

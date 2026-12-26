// Damages stored texts as a drive does, under SQLite's feet: one byte of each
// in the database's file, which makes it no JSON any more.  By SQL it can't be
// done: SQLite checks the text it is given, and works out the row's words.
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Damages `text`, a stored JSON object, wherever `dir`'s database holds it. */
export const damage = (dir: string, text: string) => {
  const file = path.join(dir, "arroxy.db");
  const other = new DatabaseSync(file);
  other.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const bytes = fs.readFileSync(file);
  // Its first bytes alone: a long one goes on in other pages.
  const start = Buffer.from(text).subarray(0, 40);
  const fd = fs.openSync(file, "r+");
  let places = 0;
  for (let at = bytes.indexOf(start); at >= 0; at = bytes.indexOf(start, at + 1), places++)
    fs.writeSync(fd, "x", at + 1);
  fs.closeSync(fd);
  if (places === 0) throw new Error(`the database doesn't hold ${text.slice(0, 40)}`);
  // A write by another connection makes those open read the file anew.
  const { user_version } = other.prepare("PRAGMA user_version").get() as { user_version: number };
  other.exec(`PRAGMA user_version = ${user_version}`);
  other.close();
};

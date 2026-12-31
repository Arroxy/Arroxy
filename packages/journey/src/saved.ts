// An older release's database (scripts/save-database.ts) as the data folder
// the app starts on, and the check that the app's core serves all it held
// (CONTRIBUTING.md, Non-negotiables 5).

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

type Obj = { readonly [k: string]: any };

/** What a person finds in a saved database's core, by kind of record. */
export interface Inventory {
  readonly tasks: ReadonlyArray<Obj>;
  readonly results: ReadonlyArray<string>;
  readonly profiles: ReadonlyArray<Obj>;
  readonly settings: Obj;
}

// Settings a later release dropped on purpose, each with nothing to take over:
// Go easy on sites, as each site has limits of its own now.
const dropped: ReadonlySet<string> = new Set(["gentle"]);

/**
 * What the user of the saved database `file` still finds after an upgrade: all
 * its note's `inventory` lists but the settings dropped since, and the route,
 * which the note leaves out and the database holds.  Throws when no setting is
 * left, which would check none.
 */
export const heldIn = <I extends Inventory>(inventory: I, file: string): I => {
  const db = new DatabaseSync(file);
  try {
    const row = db.prepare("SELECT value FROM settings_values WHERE key = 'route'").get();
    const settings = {
      ...Object.fromEntries(Object.entries(inventory.settings).filter(([k]) => !dropped.has(k))),
      ...(row === undefined ? {} : { route: JSON.parse(String(row["value"])) as Obj }),
    };
    if (Object.keys(settings).length === 0)
      throw new Error(`${path.basename(file)} holds no setting that is still one`);
    return { ...inventory, settings };
  } finally {
    db.close();
  }
};

/** How that release's user, come from old Arroxy, answered its import question. */
export type Answered = "everything" | "startFresh";

/**
 * Makes `data` the data folder of a user of the release that `database`, a
 * `<version>.db`, was saved from, and gives what that user still finds
 * (`heldIn`), by the `<version>.json` beside it.  Throws when the folder holds more than the
 * app's own `shell`, which the Windows installer makes there for the
 * `arroxy` command, since a clean machine's has no more and a user's would
 * be written, or when the note lists nothing of a kind, which would check
 * nothing.  With `answered`, that user had come from old Arroxy, whose
 * folder is `folder`, and dismissed What's new after answering so: the row
 * the release itself wrote for that answer (`answered-<version>.json`
 * beside the database) is put in.
 */
export const stageSaved = (
  database: string,
  data: string,
  answered?: { readonly with: Answered; readonly folder: string },
): Inventory => {
  const there =
    fs.lstatSync(data, { throwIfNoEntry: false }) === undefined ? [] : fs.readdirSync(data);
  const more = there.filter((f) => f !== "shell");
  if (more.length > 0)
    throw new Error(`${data} already holds ${more.join(", ")}: a clean machine's doesn't`);
  const note = JSON.parse(fs.readFileSync(database.replace(/\.db$/, ".json"), "utf8")) as {
    readonly inventory: Inventory;
  };
  for (const kind of ["tasks", "results", "profiles", "settings"] as const)
    if (Object.keys(note.inventory[kind]).length === 0)
      throw new Error(`the note of ${path.basename(database)} lists no ${kind}`);
  fs.mkdirSync(data, { recursive: true });
  const file = path.join(data, "arroxy.db");
  fs.copyFileSync(database, file);
  const held = heldIn(note.inventory, file);
  if (answered !== undefined) {
    const rows = JSON.parse(
      fs.readFileSync(
        path.join(path.dirname(database), `answered-${path.basename(database, ".db")}.json`),
        "utf8",
      ),
    ) as { readonly [a in Answered]: { readonly upgrade: string } };
    const db = new DatabaseSync(file);
    try {
      const { changes } = db.prepare("UPDATE host_heartbeat SET told_version = ?, upgrade = ?").run(
        path.basename(database, ".db"),
        JSON.stringify({
          ...(JSON.parse(rows[answered.with].upgrade) as object),
          place: answered.folder,
        }),
      );
      if (changes !== 1) throw new Error("the saved database has no heartbeat to answer in");
    } finally {
      db.close();
    }
  }
  return held;
};

// Records in the order of what names them, since `find`'s own order is no promise.
const sorted = (xs: ReadonlyArray<string | Obj>) => {
  const name = (x: string | Obj) => (typeof x === "string" ? x : String(x["id"] ?? x["key"]));
  return xs.toSorted((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0));
};

/**
 * The kinds of record whose `found`, the core's own records of each type,
 * aren't what `held` lists; empty when all of it came through.  A record
 * beyond what was held differs too: an upgrade makes none.
 */
export const missing = (
  held: Inventory,
  found: { readonly [type in "task" | "result" | "profile" | "setting"]: ReadonlyArray<Obj> },
): ReadonlyArray<string> => {
  const now: Inventory = {
    tasks: found.task.map((t) => ({
      id: t["ref"]["id"],
      state: t["state"]["_tag"],
      wait:
        t["state"]["wait"] === undefined
          ? null
          : {
              _tag: t["state"]["wait"]["_tag"],
              ...(t["state"]["wait"]["by"] === undefined ? {} : { by: t["state"]["wait"]["by"] }),
            },
      link: t["input"]["url"],
    })),
    results: found.result.map((r) => r["message"]),
    profiles: found.profile
      .filter((p) => p["builtIn"] === undefined)
      .map((p) => ({ key: p["ref"]["key"], name: p["message"], layer: p["layer"] })),
    settings: Object.fromEntries(
      found.setting
        .filter((r) => r["userSet"] === true)
        .map((r) => [r["ref"]["key"], r["spec"]["value"]]),
    ),
  };
  return [
    ...(["tasks", "results", "profiles"] as const).filter(
      (k) => !isDeepStrictEqual(sorted(now[k]), sorted(held[k])),
    ),
    ...(isDeepStrictEqual(now.settings, held.settings) ? [] : ["settings"]),
  ];
};

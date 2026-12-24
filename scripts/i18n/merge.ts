// Git's merge of the words' JSON files, by key instead of by line: the
// catalogs (`packages/<pkg>/src/locales/*.json`) and the translation records
// (`i18n/state/<lang>.json`), as `.gitattributes` names them (`merge=i18n`).
// Every string added or changed writes beside its neighbours in all of them,
// so two branches that touch different strings collided as text in every
// language; merged by key they never do.
//
// A three-way merge of the parsed files, value by value: a value only one
// side changed takes that side's, one both changed the same way is kept, and
// one both changed differently, or one side deleted while the other changed
// it, is a conflict.  An object is merged key by key, except a string's
// record (`i18n/state`'s second level: one translation's hash, review and
// reading belong together) and a string of English (an object with a `text`,
// `en.source.json`), each one value.  A record's `models`, the note of which
// models last ran, keeps the current side's word where both changed it: two
// branches translated in the same week would else always conflict there.  Keys keep the current side's order; a
// key only the other side added goes after the key it follows there, so a
// built `en.json` merges into the build of the merged source.  The result is
// written as the words' tools write it (`jsonText`).  When the key merge finds
// a conflict, or a side isn't JSON, git's own line merge (`git merge-file`)
// decides, so the driver never merges what that would not, beyond strings
// the two sides didn't share.
//
//   node scripts/i18n/merge.ts %O %A %B %P %L %S %X %Y     as git's merge driver
//
// It exits 0 for a clean merge and 2 when the line merge left conflicts.
//
// Git runs a merge driver only where its config defines it: `driverArgs` is
// the definition the landing queue passes to every merge it makes, with the
// attributes of the commit it merges onto, so its merges never depend on a
// clone's config or checkout; `ensureDriver` writes a definition into a
// clone's config for the merges and rebases people run there, each checkout
// running its own copy of this file.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { join } from "node:path";

// As `jsonText` in scripts/i18n.ts writes them.  This file imports only
// Node's own modules: git runs it in checkouts with no dependencies installed.
const jsonText = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

type Json = null | boolean | number | string | ReadonlyArray<Json> | { readonly [k: string]: Json };
type Obj = { readonly [k: string]: Json };

/** The merge attribute's name, `merge=i18n` in `.gitattributes`. */
export const DRIVER = "i18n";

const CONFLICT = Symbol("conflict");

const isObj = (v: Json | undefined): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** Whether a value at `depth` (the file's top object is 0) is one value, never merged inside. */
type Whole = (v: Obj, depth: number) => boolean;

const value = (
  base: Json | undefined,
  ours: Json | undefined,
  theirs: Json | undefined,
  whole: Whole,
  depth: number,
): Json | undefined | typeof CONFLICT => {
  if (same(ours, theirs)) return ours;
  if (same(base, ours)) return theirs;
  if (same(base, theirs)) return ours;
  if (
    isObj(ours) &&
    isObj(theirs) &&
    (base === undefined || isObj(base)) &&
    !whole(ours, depth) &&
    !whole(theirs, depth) &&
    (base === undefined || !whole(base, depth))
  )
    return object(base ?? {}, ours, theirs, whole, depth);
  return CONFLICT;
};

const object = (
  base: Obj,
  ours: Obj,
  theirs: Obj,
  whole: Whole,
  depth: number,
): Obj | typeof CONFLICT => {
  const out: Array<[string, Json]> = [];
  for (const k of Object.keys(ours)) {
    const v = value(base[k], ours[k], theirs[k], whole, depth + 1);
    if (v === CONFLICT) return CONFLICT;
    if (v !== undefined) out.push([k, v]);
  }
  const order = Object.keys(theirs);
  for (const [i, k] of order.entries()) {
    if (Object.hasOwn(ours, k)) continue;
    const v = value(base[k], undefined, theirs[k], whole, depth + 1);
    if (v === CONFLICT) return CONFLICT;
    if (v === undefined) continue;
    const after = order.slice(0, i).findLast((before) => out.some(([key]) => key === before));
    out.splice(after === undefined ? 0 : out.findIndex(([key]) => key === after) + 1, 0, [k, v]);
  }
  return Object.fromEntries(out);
};

const isRecord = (path: string) => /(^|\/)i18n\/state\/[^/]+\.json$/.test(path);

/** What is one value in the file at `path`, as `.gitattributes` names it from the repo's top. */
const wholeAt = (path: string): Whole =>
  isRecord(path) ? (_, depth) => depth >= 2 : (v) => typeof v["text"] === "string";

/**
 * The key merge of three texts of the file at `path`: the merged text, or
 * undefined when two sides changed one value differently or a text isn't a
 * JSON object.  An empty `base` is a file both sides added.
 */
export const mergeJson = (
  base: string,
  ours: string,
  theirs: string,
  path: string,
): string | undefined => {
  let parsed: [Json, Json, Json];
  try {
    parsed = [base.trim() === "" ? {} : JSON.parse(base), JSON.parse(ours), JSON.parse(theirs)];
  } catch {
    return undefined;
  }
  const [b, o, t] = parsed;
  if (!isObj(b) || !isObj(o) || !isObj(t)) return undefined;
  const [bm, om, tm] = [b["models"], o["models"], t["models"]];
  const noted =
    isRecord(path) && isObj(om) && isObj(tm)
      ? {
          ...t,
          models: Object.fromEntries(
            Object.entries(tm).map(([k, v]) => {
              const was = isObj(bm) ? bm[k] : undefined;
              const mine = om[k];
              return [k, mine === undefined || same(was, mine) ? v : mine];
            }),
          ),
        }
      : t;
  const merged = object(b, o, noted, wholeAt(path), 0);
  return merged === CONFLICT ? undefined : jsonText(merged);
};

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

const PLACEHOLDERS = "%O %A %B %P %L %S %X %Y";

/**
 * Git's options that make one command merge the words' files with this
 * file, the copy at `script` (run by `node`), whatever the clone's config
 * says, reading `.gitattributes` from `attributes` (a commit): put before the
 * command, as `git <these> merge-tree …`.
 */
export const driverArgs = (
  attributes: string,
  script = join(import.meta.dirname, "merge.ts"),
  node = process.execPath,
): ReadonlyArray<string> => [
  "-c",
  `merge.${DRIVER}.name=the words' JSON files, merged by key`,
  "-c",
  `merge.${DRIVER}.driver=${quote(node)} ${quote(script)} ${PLACEHOLDERS}`,
  `--attr-source=${attributes}`,
];

/** What this file exits with when git's line merge left conflicts; 0 is a clean merge, and anything else a failure to run it. */
const CONFLICTED = 2;

/**
 * The definition a clone's config holds: the checkout's own copy of this
 * file, run from the checkout's top as git runs drivers by whichever `node`
 * the merge's PATH finds, or git's line merge where it can't run (a
 * checkout that predates it, no `node`, or one too old for it), so a merge
 * never ends with one side's file and no markers.
 */
export const CLONE_DRIVER = `node scripts/i18n/merge.ts ${PLACEHOLDERS}; s=$?; if [ $s = 0 ] || [ $s = ${CONFLICTED} ]; then exit $s; fi; exec git merge-file --marker-size=%L -L %X -L %S -L %Y %A %O %B`;

/** Writes `CLONE_DRIVER` into the config of the clone at `cwd` unless it is there; never throws. */
export const ensureDriver = (cwd: string) => {
  const get = spawnSync("git", ["config", "--get", `merge.${DRIVER}.driver`], {
    cwd,
    encoding: "utf8",
  });
  if (get.status === 0 && get.stdout.trim() === CLONE_DRIVER) return;
  spawnSync("git", ["config", `merge.${DRIVER}.name`, "the words' JSON files, merged by key"], {
    cwd,
  });
  spawnSync("git", ["config", `merge.${DRIVER}.driver`, CLONE_DRIVER], { cwd });
};

if (process.argv[1] !== undefined && fs.realpathSync(process.argv[1]) === import.meta.filename) {
  const [o = "", a = "", b = "", p = "", size = "7", ...labels] = process.argv.slice(2);
  let merged: string | undefined;
  try {
    merged = mergeJson(
      fs.readFileSync(o, "utf8"),
      fs.readFileSync(a, "utf8"),
      fs.readFileSync(b, "utf8"),
      p,
    );
  } catch {
    merged = undefined;
  }
  if (merged !== undefined) {
    fs.writeFileSync(a, merged);
    process.exit(0);
  }
  const [base = "base", ours = "ours", theirs = "theirs"] = labels;
  const line = spawnSync(
    "git",
    ["merge-file", `--marker-size=${size}`, "-L", ours, "-L", base, "-L", theirs, a, o, b],
    { stdio: "inherit" },
  );
  process.exit(line.status === 0 ? 0 : CONFLICTED);
}

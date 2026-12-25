// `pnpm typecheck` of the package it is started in, or of scripts/ from the
// root: `tsc -p .`, in half a slot of the machine's heavy-work limit (heavy.ts).
//
// tsc keeps what it found beside the package (tsconfig.base.json,
// `tsBuildInfoFile`) and next time checks only what a change reaches.  A new
// checkout has nothing kept, so its first check goes on from what the last
// check that passed left, in any checkout of this machine.  That can't hide
// an error: tsc compares the text of every file with the state it is given,
// and checks again each one that differs and each one that reads it.
//
// In CI nothing is shared, and a runner starts with nothing kept, so what gates
// a landing never rests on an earlier check.
import * as fs from "node:fs";
import * as os from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { realWorld, runIn, take } from "./heavy.ts";

/** Where tsconfig.base.json has tsc keep a package's state. */
const KEPT = join("node_modules", ".tsc", "info");
const root = resolve(import.meta.dirname, "..");
const folder = process.cwd();
const name = folder === root ? "scripts" : basename(folder);
const shared = join(os.homedir(), ".local", "state", "arroxy-tsc", name);
const shares = (process.env["CI"] ?? "") === "";

/** Copies `from` to `to` whole or not at all, so a check beside this one never reads half a state. */
const copy = (from: string, to: string): void => {
  const part = `${to}.${process.pid}`;
  try {
    fs.mkdirSync(dirname(to), { recursive: true });
    fs.copyFileSync(from, part, fs.constants.COPYFILE_FICLONE);
    fs.renameSync(part, to);
  } catch {
    // Without it the check only takes longer.
    fs.rmSync(part, { force: true });
  }
};

const slot = await take(realWorld(), `typecheck ${name}`, { small: true });
if (shares && !fs.existsSync(KEPT)) copy(shared, KEPT);
const code = await runIn(slot, join(root, "node_modules", ".bin", "tsc"), ["-p", "."]);
if (shares && code === 0) copy(KEPT, shared);
process.exit(code);

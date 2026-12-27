// The names of the files a tools build writes, each archive and source
// file named by everything its bytes come from, so a publish can take a
// file the hosts already serve instead of building it again (build.ts
// `--previous`).  The signed list names each file with its hash, so a name
// it names stands for a file built from those inputs, whichever host
// served it.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");

/**
 * The code an archive's or a source file's bytes come from, from the
 * repository's root, read whole: a change to any line of it names every
 * file anew, so the next publish builds them all.  So code that writes no
 * bytes of a file goes in a module of its own.  build.ts only runs these;
 * a script of Arroxy's own is named by what it stages (`treeHash`), so
 * workspace.ts isn't here.
 */
export const RECIPE_CODE = [
  "scripts/tools/stage.ts",
  "scripts/tools/sources.ts",
  "packages/manifest/src/tar.ts",
];
/**
 * The repository's modules that `RECIPE_CODE` imports which write no
 * bytes of a file, with why.
 */
export const WRITES_NO_BYTES: { readonly [file: string]: string } = {
  "packages/manifest/src/manifest.ts": "checks paths and names the platforms",
  "scripts/tools/inputs.ts": "names the files",
  "scripts/tools/published.ts":
    "copies parts as they were packed, each known by what it comes from",
};

const sha256 = (data: string | Uint8Array) =>
  crypto.createHash("sha256").update(data).digest("hex");

// JSON with each object's keys sorted, so a key's place in pins.json
// changes no name.
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );

let recipe: string | undefined;
const recipeOf = () =>
  (recipe ??= sha256(
    canonical({
      code: RECIPE_CODE.map((f) => [f, sha256(fs.readFileSync(path.join(root, f)))]),
      // The compressors' own versions: the same input packs to other bytes
      // under another Brotli or zlib.
      brotli: process.versions.brotli,
      zlib: process.versions.zlib,
    }),
  ));

/**
 * `<stem>-<key><ext>`, the key 16 hex digits of a SHA-256 over `stem`,
 * `inputs` and the recipe: the code that writes the bytes and Node's
 * compressors.  `inputs` must hold everything else the file's bytes come
 * from, each upstream part by its pinned hash or commit and each file of
 * Arroxy's own by its content (`treeHash`), and nothing that doesn't,
 * which would only build the same bytes under another name.
 */
export const inputsName = (stem: string, ext: string, inputs: unknown): string =>
  `${stem}-${sha256(canonical({ stem, inputs, recipe: recipeOf() })).slice(0, 16)}${ext}`;

/**
 * A SHA-256 of the file or folder at `at` as a tar of it would hold it:
 * each path under it, sorted, with its kind, whether a file is executable,
 * its content or a link's target.
 */
export const treeHash = (at: string): string => {
  const h = crypto.createHash("sha256");
  const walk = (full: string, rel: string) => {
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) h.update(`link ${rel}\0${fs.readlinkSync(full)}\0`);
    else if (st.isDirectory()) {
      h.update(`dir ${rel}\0`);
      for (const name of fs.readdirSync(full).sort())
        walk(path.join(full, name), rel === "" ? name : `${rel}/${name}`);
    } else
      h.update(
        `file ${rel}\0${(st.mode & 0o111) !== 0 ? "x" : "-"}${sha256(fs.readFileSync(full))}\0`,
      );
  };
  walk(at, "");
  return h.digest("hex");
};

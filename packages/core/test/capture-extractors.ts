// Records what the real gallery-dl says of its own extractors for the gallery
// sites Sites' rules name: each extractor's category, subcategory and example
// link, which the site rules' test reads to check that every shape gallery-dl
// walks is routed and keyed apart (see docs/adr/0010-items-keyed-by-site-id.md).  It needs no network, but gallery-dl
// never runs on a developer's machine (CONTRIBUTING.md, Tests), so this runs
// on CI or in the sandbox, by hand:
//
//   node packages/core/test/capture-extractors.ts <tools cache> <out file>
//
// `<tools cache>` is what `scripts/tools/build.ts` builds (`ARROXY_DEV_TOOLS`
// on CI).  The file holds gallery-dl's version, the date, the command and
// its output, line by line; the output also goes to stdout, so a CI log
// carries it.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { unpackTarBr } from "@arroxy/manifest/tar";

// The gallery-dl categories of the sites whose lister is gallery-dl.
export const CATEGORIES = [
  "instagram",
  "twitter",
  "reddit",
  "bluesky",
  "tumblr",
  "pixiv",
  "deviantart",
  "imgur",
  "mangadex",
];

type Obj = { readonly [k: string]: any };

const [cache, out] = process.argv.slice(2);
if (cache === undefined || out === undefined) {
  console.error("usage: capture-extractors.ts <tools cache> <out file>");
  process.exit(2);
}
const list = JSON.parse(fs.readFileSync(path.join(cache, "manifest.json"), "utf8")) as Obj;
const version = list["tools"]["gallery-dl"]["versions"][0];
const platforms = version["platforms"] as Obj;
const build = (platforms[`${process.platform}-${process.arch}`] ??
  Object.values(platforms)[0]) as Obj;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gallery-dl-"));
await unpackTarBr(path.join(cache, path.basename(new URL(build["url"]).pathname)), dir);
const env = Object.fromEntries(
  Object.entries((build["env"] ?? {}) as Obj).map(([k, v]) => [
    k,
    String(v).replaceAll("${dir}", dir),
  ]),
);
// Run as a module, isolated, as the engine runs it (`commandOf` in
// gallerydl.ts).
const python = build["files"]["python"] as string | undefined;
const bin = path.join(dir, python ?? build["files"]["gallery-dl"]);
const args = ["--ignore-config", "--list-extractors", ...CATEGORIES];
const ran = spawnSync(
  bin,
  python === undefined ? args : ["-I", "-B", "-m", "gallery_dl", ...args],
  {
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  },
);
const lines = (t: string) => t.split(/\r?\n/).filter((l) => l !== "");
const captured = {
  tool: "gallery-dl",
  version: version["version"],
  captured: new Date().toISOString(),
  command: ["gallery-dl", ...args],
  exit: ran.status,
  stdout: lines(ran.stdout ?? ""),
  stderr: lines(ran.stderr ?? ""),
};
const text = `${JSON.stringify(captured, null, 2)}\n`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, text);
process.stdout.write(`----- ${out}\n${text}----- end\n`);
fs.rmSync(dir, { recursive: true, force: true });

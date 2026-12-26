// Owns `refused.json`: yt-dlp's DRM list, copied by this script, and the
// sites the maintainer refuses (`added`), which the tools list carries as its
// `refused` patterns (docs/adr/0014-remote-site-refusals.md).
// `refusedPatterns` is what a list carries; `unrefused` names the DRM
// list's example links a list lets through, so a list signed or shipped
// before the copy changed is caught.
//
// Run it after bumping yt-dlp in `pins.json`; a test fails while the copy
// names another version.  It reads `yt_dlp/extractor/unsupported.py` at the
// pinned version: every `URLS` pattern of `KnownDRMIE`, the sites yt-dlp
// knows to use DRM for all their videos, and every example link of its
// tests, which the test checks the patterns against.  yt-dlp's other
// lists there are not copied.  It runs nothing it fetches.
//
//   node scripts/tools/refused.ts [--from <unsupported.py>] [--mirror <url>]
//
// `--from` reads a local copy instead of fetching it; `--mirror` fetches
// through a read-through cache, as build.ts does.

import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { type Manifest, refuses } from "../../packages/manifest/src/manifest.ts";
import { upstreamOf } from "./versions.ts";

const here = import.meta.dirname;
const file = path.join(here, "refused.json");

interface Refused {
  readonly "yt-dlp": {
    readonly version: string;
    readonly source: string;
    readonly patterns: ReadonlyArray<string>;
    readonly examples: ReadonlyArray<string>;
  };
  readonly added: ReadonlyArray<string>;
}

const read = (): Refused => JSON.parse(fs.readFileSync(file, "utf8")) as Refused;

/** The patterns a tools list carries as its `refused`: yt-dlp's DRM list, then the added sites. */
export const refusedPatterns = (r: Refused = read()): ReadonlyArray<string> => [
  ...r["yt-dlp"].patterns,
  ...r.added,
];

/** The DRM list's example links `list` doesn't refuse; none for a list that carries the copy. */
export const unrefused = (list: Manifest, r: Refused = read()): ReadonlyArray<string> => {
  const refused = refuses(list.refused);
  return r["yt-dlp"].examples.filter((link) => !refused(link));
};

const copy = async () => {
  const { values: args } = parseArgs({
    options: { from: { type: "string" }, mirror: { type: "string" } },
  });
  const pins = JSON.parse(fs.readFileSync(path.join(here, "pins.json"), "utf8")) as {
    readonly "yt-dlp": { readonly version: string };
  };
  const version = upstreamOf(pins["yt-dlp"].version);
  const source = `https://raw.githubusercontent.com/yt-dlp/yt-dlp/${version}/yt_dlp/extractor/unsupported.py`;

  const text =
    args.from !== undefined
      ? fs.readFileSync(args.from, "utf8")
      : await (async () => {
          const u = new URL(source);
          const url =
            args.mirror === undefined
              ? source
              : `${args.mirror.replace(/\/$/, "")}/${u.host}${u.pathname}`;
          const res = await fetch(url);
          if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
          return res.text();
        })();

  // A Python string literal's text: raw strings as written, plain ones with
  // only `\'` and `\\` unescaped, which is all yt-dlp's examples use.
  const valueOf = (raw: string, body: string) =>
    raw === "r" ? body : body.replace(/\\(['\\])/g, "$1");

  const classes = [...text.matchAll(/^class (\w+IE)\(UnsupportedInfoExtractor\):$/gm)];
  const drm = classes.findIndex((c) => c[1] === "KnownDRMIE");
  if (drm < 0) throw new Error("no KnownDRMIE class found");
  const patterns: Array<string> = [];
  const examples: Array<string> = [];
  {
    const c = classes[drm]!;
    const body = text.slice(c.index, classes[drm + 1]?.index ?? text.length);
    const urls = /^ {4}URLS = \(\n([\s\S]*?)^ {4}\)$/m.exec(body);
    if (urls === null) throw new Error(`${c[1]}: no URLS`);
    for (const line of urls[1]!.split("\n")) {
      const t = line.trim();
      if (t === "" || t.startsWith("#")) continue;
      const m = /^r'((?:[^'\\]|\\.)*)',$/.exec(t);
      if (m === null) throw new Error(`${c[1]}: a URLS line this script can't read: ${t}`);
      patterns.push(m[1]!);
    }
    for (const m of body.matchAll(/'url': (r?)'((?:[^'\\\n]|\\.)*)'/g))
      examples.push(valueOf(m[1]!, m[2]!));
  }

  const was = fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, "utf8")) as { readonly added?: ReadonlyArray<string> })
    : {};
  fs.writeFileSync(
    file,
    `${JSON.stringify({ "yt-dlp": { version, source, patterns, examples }, added: was.added ?? [] }, null, 2)}\n`,
  );
  console.error(`wrote ${patterns.length} patterns and ${examples.length} examples to ${file}`);
};

if (import.meta.main) await copy();

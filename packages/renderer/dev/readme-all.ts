// Takes every picture of the README again, in every language, and makes one
// page of them all, a row for each picture and a column for each language, for
// a person to look through before a release.
//
//   node packages/renderer/dev/readme-all.ts          takes them, then makes the page
//   node packages/renderer/dev/readme-all.ts --page   makes the page of those there are
//
// The page is .dev/readme-pictures.html.  A computer rarely can take them all:
// those of the finished video need the real tools (ARROXY_DEV_TOOLS), those of
// the Library an FFmpeg, and the themes a Mac's graphics card.  What this one leaves out it names, and
// `readme-check --release` refuses until another has taken it.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { shippedLanguages } from "@arroxy/client/language";
import { picturesBehind, picturesShown, readmeIn } from "../../../scripts/readme-check.ts";
import { newestVersion, picturesTaken } from "../../../scripts/readme-pictures.ts";
import { escaped } from "./readme-pages.ts";

const checkout = path.join(import.meta.dirname, "..", "..", "..");
const page = path.join(checkout, ".dev", "readme-pictures.html");
const { values } = parseArgs({ options: { page: { type: "boolean", default: false } } });

if (!values.page) {
  const scripts = ["readme-ways.ts", "readme.ts"];
  if (process.platform === "darwin") scripts.push("readme-themes.ts");
  else console.log("Not taken, as they need a Mac's graphics card: themes");
  for (const script of scripts) {
    const { status } = spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, script), "--lang", "all"],
      { cwd: checkout, stdio: "inherit" },
    );
    if (status !== 0) throw new Error(`${script} failed; its reason is above`);
  }
}

const taken = picturesTaken();
const version = newestVersion();
const languages = ["en", ...shippedLanguages.filter((l) => l !== "en")];
const files = Object.fromEntries(
  languages.map((l) => [readmeIn(l), fs.readFileSync(path.join(checkout, readmeIn(l)), "utf8")]),
);
const shown = new Map(
  languages.map((l) => [l, picturesShown(readmeIn(l), files[readmeIn(l)]!)] as const),
);
/** What the release would refuse, by picture. */
const refused = picturesBehind(files, taken, version);
// A picture's row: its name without its language's folder or its card's hash.
const rowOf = (picture: string) =>
  picture.startsWith("build/banners/") ? "banner" : path.posix.basename(picture);
const rows = [...new Set([...shown.values()].flat().map(rowOf))];
const cell = (language: string, row: string) => {
  const picture = shown.get(language)!.find((p) => rowOf(p) === row);
  if (picture === undefined) return "<td></td>";
  const src = path.relative(path.dirname(page), path.join(checkout, picture));
  const old = picture in refused;
  const was = refused[picture] ?? (taken[picture] ? `of ${taken[picture]}` : "taken by no script");
  return `<td><a href="${escaped(src)}"><img loading="lazy" src="${escaped(src)}" alt=""></a><small${old ? ' class="old"' : ""}>${escaped(was)}</small></td>`;
};
fs.mkdirSync(path.dirname(page), { recursive: true });
fs.writeFileSync(
  page,
  `<!doctype html><meta charset="utf-8"><title>README pictures</title><style>
body { margin: 0; background: #0d1117; color: #e6edf3; font: 14px system-ui; }
th { position: sticky; top: 0; z-index: 1; padding: 8px; background: #0d1117; }
th:first-child { left: 0; z-index: 2; }
tr > :first-child { position: sticky; left: 0; background: #0d1117; text-align: left; }
td { padding: 6px; vertical-align: top; }
img { display: block; width: 360px; }
small { color: #8b949e; }
.old { color: #f85149; font-weight: 700; }
</style><table><thead><tr><th>${escaped(version)}</th>${languages.map((l) => `<th>${l}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      (r) =>
        `<tr><th scope="row">${escaped(r)}</th>${languages.map((l) => cell(l, r)).join("")}</tr>`,
    )
    .join("\n")}</tbody></table>\n`,
);
console.log(path.relative(process.cwd(), page));

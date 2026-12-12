// A step of `check:static`: the long shared docs keep one sentence per
// line, so two changes to different rules of one section touch different
// lines and merge without a conflict.  The check refuses a line longer than
// LIMIT, which a paragraph of several sentences soon is; a sentence longer
// than that breaks after a semicolon, a colon or a comma.  A table row,
// which Markdown can't break, is the one line let through.
//
//   node scripts/lines-check.ts      check DOCS

import * as fs from "node:fs";

/** The docs whose rules change often and in parallel. */
const DOCS = ["ARCHITECTURE.md", "DESIGN.md"];

/** The most characters a line may hold. */
const LIMIT = 400;

/** Each `path:line` in `files` (path to text) longer than LIMIT, with its length, apart from table rows. */
export const longLines = (files: Readonly<Record<string, string>>): ReadonlyArray<string> =>
  Object.entries(files).flatMap(([path, text]) =>
    text.split("\n").flatMap((line, i) => {
      const length = line.replace(/\r$/, "").length;
      return length > LIMIT && !line.trimStart().startsWith("|")
        ? [`${path}:${i + 1} (${length} characters)`]
        : [];
    }),
  );

if (process.argv[1] === import.meta.filename) {
  const found = longLines(Object.fromEntries(DOCS.map((f) => [f, fs.readFileSync(f, "utf8")])));
  if (found.length > 0) {
    console.error(
      `One sentence per line, at most ${LIMIT} characters: break a longer sentence after a semicolon, a colon or a comma, at\n  ${found.join("\n  ")}`,
    );
    process.exit(1);
  }
}

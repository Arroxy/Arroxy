// What no command line may show, since other users of the computer can read
// one, reaches a tool in a file of its run's own: a proxy's address, a key, or
// the links themselves.

import { writeFile } from "node:fs/promises";
import * as path from "node:path";
import { Effect } from "effect";

/**
 * Writes `text` to `file`, which only its user may read; on Windows it takes
 * the rights of its folder.  The file is whole or the write fails, even where
 * the call ends meanwhile, so a folder deleted after its call takes it along.
 */
export const writePrivate = (file: string, text: string): Effect.Effect<void, unknown> =>
  Effect.tryPromise({
    try: () => writeFile(file, text, { mode: 0o600 }),
    catch: (e) => e,
  }).pipe(Effect.uninterruptible);

let written = 0;
const BLANK = /[\s\p{Cc}]+/gu;
// A target as one line both tools read whole: they cut it at a space before a
// `#`, and what follows a line break is a target of its own.
const lineOf = (target: string) =>
  /^\s*https?:/i.test(target)
    ? target.trim().replace(BLANK, encodeURIComponent)
    : target.trim().replace(BLANK, " ").replaceAll(" #", "#");
/**
 * Writes `links` to a file of their own in the call's `scratch` folder, one a
 * line, and answers its path: what yt-dlp's `--batch-file` and gallery-dl's
 * `--input-file` read.  Each is one target, whatever it holds: a space in a
 * link is written as a request sends it, and in anything else a tool takes,
 * such as yt-dlp's `scsearchall:<words>`, a line break is a space and a `#`
 * joins the word before it.  Fails, writing nothing, for one a tool would
 * take for an option or a comment, or not see.
 */
export const writeLinks = (
  scratch: string,
  links: ReadonlyArray<string>,
): Effect.Effect<string, unknown> => {
  const lines = links.map(lineOf);
  if (lines.some((l) => /^(?:[-#;\]]|$)/.test(l)))
    return Effect.fail(new Error("a target that would not be read as a link"));
  const file = path.join(scratch, `links-${++written}.txt`);
  return Effect.as(writePrivate(file, lines.map((l) => `${l}\n`).join("")), file);
};

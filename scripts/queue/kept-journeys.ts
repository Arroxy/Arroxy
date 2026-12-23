// The window journeys that would stay if the screens tests were cut to the
// everyday jobs, the races the suite has caught and one layout walk of each
// full screen.  A trial, which deletes nothing: the queue's run still runs
// every screens test, and a red one's report says how many of its failures
// the kept journeys would have missed (`keptLine`), so the cut can be judged
// on what it would have let through.  A branch may rename or move a kept
// journey as it likes: the report names those no longer there, whose
// failures count as ones the kept journeys miss, until their list
// (kept-journeys-list.ts) is mended.
//
// Remove both files with the trial: once the cut is made or dropped.

import { readFileSync } from "node:fs";
import { KEPT } from "./kept-journeys-list.ts";
import { SCREENS_TESTS } from "./screens.ts";

/** How `keptLine` begins, by which the landing queue finds it in a job's record. */
export const KEPT_MARK = "window journeys: ";

// A failing test as vitest heads it: ` FAIL  |screens| <file> > <test>`, or with a bare project name.
const FAILED = new RegExp(
  `^\\s*FAIL\\s.*?(${SCREENS_TESTS}/\\S+)\\.test\\.ts(?:\\s+>\\s+(.*\\S))?\\s*$`,
);

const MAX_NAMED = 5;

/** The text of a file of the screens tests in this checkout; empty when there is none. */
const inCheckout = (file: string): string => {
  try {
    return readFileSync(new URL(`../../${SCREENS_TESTS}/${file}`, import.meta.url), "utf8");
  } catch {
    return "";
  }
};

/** The kept journeys no test of `read`'s files is, each as `<file> > <how its name begins>`. */
export const missingKept = (read: (file: string) => string = inCheckout): ReadonlyArray<string> => {
  // A walk's tests are made from its scenarios, split over its files.
  const walks = read("pseudo.ts");
  const scenarios = [
    ...(/SCENARIOS = \[([^\]]+)\]/.exec(walks)?.[1] ?? "").matchAll(/"([^"]+)"/g),
  ].map((m) => m[1]);
  const shards = Number(/SHARDS = (\d+)/.exec(walks)?.[1]);
  return Object.entries(KEPT).flatMap(([file, starts]) => {
    const text = read(`${file}.test.ts`);
    const shard = /^pseudoX[AB](\d)$/.exec(file)?.[1];
    return starts
      .filter((start) => {
        if (shard === undefined) return !['"', "'", "`"].some((q) => text.includes(q + start));
        const at = scenarios.indexOf(/^(.+)'s window in /.exec(start)?.[1]);
        return text === "" || at < 0 || at % shards !== Number(shard) - 1;
      })
      .map((start) => `${file} > ${start}`);
  });
};

/** `names`, the first `MAX_NAMED` of them. */
const named = (names: ReadonlyArray<string>): string =>
  `${names.slice(0, MAX_NAMED).join("; ")}${names.length > MAX_NAMED ? ` and ${names.length - MAX_NAMED} more` : ""}`;

/**
 * What a red run's log says of the trial: how many window journeys failed and
 * which of them the kept ones leave out, the first `MAX_NAMED` by file and
 * the start of their name, then the kept ones no longer there (`missing`).
 * Undefined when `log` names no failing window journey.  A file that failed
 * before its tests ran counts as one, kept when it holds a kept journey.
 */
export const keptLine = (
  log: string,
  missing: () => ReadonlyArray<string> = missingKept,
): string | undefined => {
  const failed = new Map<string, boolean>();
  for (const line of log.split(/\r?\n/)) {
    const m = FAILED.exec(line);
    if (m === null || m[1]?.endsWith(".tools") === true) continue;
    const file = m[1]?.slice(SCREENS_TESTS.length + 1) ?? "";
    const starts = KEPT[file] ?? [];
    const kept = m[2] === undefined ? starts.length > 0 : starts.some((s) => m[2]?.startsWith(s));
    failed.set(`${file}${m[2] === undefined ? "" : ` > ${m[2].slice(0, 70)}`}`, kept);
  }
  if (failed.size === 0) return undefined;
  const outside = [...failed].filter(([, kept]) => !kept).map(([name]) => name);
  const gone = missing();
  return [
    `${KEPT_MARK}${failed.size} failed, ${outside.length} of them outside the kept ones${outside.length === 0 ? "" : `: ${named(outside)}`}`,
    ...(gone.length === 0 ? [] : [`${gone.length} kept no longer there: ${named(gone)}`]),
  ].join("; ");
};

// The window journeys that would stay if the screens tests were cut to the
// everyday jobs, the races the suite has caught and one layout walk of each
// full screen.  A trial, which deletes nothing: the queue's run still runs
// every screens test, and a red one's report says how many of its failures
// the kept journeys would have missed (`keptLine`), so the cut can be judged
// on what it would have let through.  A branch may rename or move a kept
// journey as it likes: the report names those no longer there, whose
// failures count as ones the kept journeys miss, until the list is mended.
//
// Remove this file with the trial: once the cut is made or dropped.

import { readFileSync } from "node:fs";
import { SCREENS_TESTS } from "./screens.ts";

/**
 * Each kept journey, by its file (without `.test.ts`) and how its name
 * begins, enough of it to name one test.
 */
export const KEPT: Readonly<Record<string, ReadonlyArray<string>>> = {
  // Paste and add: from a link to its Download, and the races around a look-up.
  addLookUp: [
    "links typed by keys alone show what each one is",
    "a link typed into the box starts nothing",
    "an option changed while the links are being looked up",
  ],
  addPaste: [
    "Paste, reached and pressed by keys alone",
    "a Download pressed while its link is looked up starts it",
    "Clear, pressed after a Download while the pasted link is looked up",
    "a Download pressed while its link's paste is on its way is dropped",
    "a link pasted in another window while a cleared look-up",
  ],
  addList: ["The playlist, on a pasted video in a list, downloads every video"],
  addSeveral: ["the Several links tile's hint says it takes a list"],
  pastePane: [
    "a paste of several links looked up from the window",
    "a new paste over a paste with a link unticked replaces it",
  ],
  // Choosing: from a list, among formats, a part.
  addChoose: ["a pasted list's chooser keeps only Add without starting"],
  chooser: [
    "Download keeps every video but the one unticked",
    "a video unticked stays out while the videos of the ticked rest",
  ],
  keyboard: [
    "Download, Cmd+Enter and Cmd+Alt+Enter (paused)",
    "closing the details beside the queue, by answering or by Escape",
  ],
  picker: ["Video codec opens the Picture section as buttons"],
  part: ["ticking a chapter and then one further away"],
  // Details and questions.
  oneEditor: ["720p and Audio only picked in asked rows wait for Download"],
  details: [
    "Change for this download opens in the pane on its title",
    "a failed download leads its details' footer with its failure's fix",
    "a list's row pauses the whole list by its button",
    "a download held for a sign-in says in its details what to do",
  ],
  // Downloads and Done.
  queue: [
    "the queue shows a download that failed under Needs you",
    "Cmd+F goes to Downloads' Find from anywhere",
    "with its troubles unfolded into over 150 rows, the queue draws",
    "a download the queue pauses says so on its row",
    "an available update offers on Downloads what this install can do",
  ],
  done: [
    "Done lists every download that finished or was cancelled",
    "Clear… in Done, confirmed, removes every download its filter shows",
  ],
  // Profiles and sites.
  profiles: [
    "a renamed built-in offers Use Arroxy's name",
    "a deleted profile stays in the list marked Deleted",
  ],
  siteProfile: [
    "Remember for the site keeps the bar's profile",
    "a profile picked while a link is being looked up",
    "Per site's popover, opened while the typed links are looked up, stays open",
  ],
  // Settings, first start and an upgrade.
  settings: [
    "the speed limit takes a number with its unit",
    "a setting the user changed offers Reset",
    "in the app, a newer Arroxy downloads on Update",
    "Settings, picking a language whose words can't be fetched",
  ],
  firstStart: [
    "a new user's first start walks language and look",
    "after an earlier Arroxy, the import comes first",
  ],
  upgrade: ["after an earlier Arroxy, See what's new lists the running version's notes"],
  // Explore and Watch.
  explore: [
    "Download waits until Explore's sign-ins reach the core",
    "Download on a page of a video you have reads Download again",
    "a toast over Explore's page carries its lines and buttons",
  ],
  watch: ["a video opened from a list shows its page at once"],
  // When things break.
  startup: ["in the app, once its core dies, the window says Arroxy stopped"],
  crash: ["a screen that fails while drawing says so in its place"],
  // Layout: one phone's width; then, of the pseudo-locale walks, long words on
  // four full screens and right to left on three.
  pasteRow: ["at 390 px a look-up whose site has stopped answering"],
  pseudoXA1: ["fresh's window in en-XA keeps its text in its boxes on every other"],
  pseudoXA2: ["busy-queue's window in en-XA keeps its text in its boxes on its first"],
  pseudoXA3: ["ended-downloads's window in en-XA keeps its text in its boxes on its first"],
  pseudoXA6: ["item-question's window in en-XA keeps its text in its boxes on its first"],
  pseudoXB2: ["busy-queue's window in ar-XB keeps its text in its boxes on its first"],
  pseudoXB3: ["ended-downloads's window in ar-XB keeps its text in its boxes on its first"],
  pseudoXB6: ["item-question's window in ar-XB keeps its text in its boxes on its first"],
};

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

// Whether usage reports ask first.  The core decides it from
// what the OS says of the computer's region (`readOsRegion`), never from an
// IP address, and every client shows the same answer.
//
// Three verdicts.  `ask`, in the European Economic Area and its
// territories and where the OS names no place: the law needs a yes first,
// so reports wait for the user's answer to the one question the queue's
// record carries.  `notice`, in the United Kingdom and Switzerland: reports
// go out from the first start, and the record carries one notice that says
// so and offers to turn them off.  `on`, elsewhere: reports go out,
// silently.  The setting is the user's answer: a value set is
// "answer", none set takes the verdict's default.  The stored value and its
// time (`settings_values.at`) are the proof of the answer, and an answer
// holds for any version of the list of places: a newer list that adds one
// asks only those who haven't answered.
//
// A yes covers only what the question named, so it is kept with the words it was
// given to (`WORDS`), and each mark says from which words on it may go
// (`wordsOf`, uses.ts).  Reports first said nothing of what was used, so a yes
// to those words goes on covering the earlier reports, while what was used
// waits: where the place asks, for one more answer, to a question that names
// all that goes out, and where it tells, for the notice once more.  For what
// later words added nobody is asked or told again: those marks wait where the
// place asks, with what they are a share of, so the share stays true.  The few
// marks aren't worth a second question, and What's new tells of them.  A no is
// a no to all.

import { Effect } from "effect";
import type { OsRegion } from "@arroxy/os/region";

export type Verdict = "ask" | "notice" | "on";

/**
 * The words about usage reports (`usageReportsSend`, values.ts) in force, by
 * number.  A new thing they name makes the next number, and no migration: 1,
 * 1.0's, named no use; 2, 1.1's, named what was used; 3, 1.2's, Arroxy's
 * requests and buttons; 4, 1.3's, what was downloaded; 5, the type of a file; 6, 1.4's,
 * what became of a site proof YouTube asked for.
 */
export const WORDS = 6;

// The European Economic Area, where ePrivacy Art. 5(3) asks consent for
// what the app calls home with, and the territories an OS names as regions
// of their own that belong to it: Åland, French Guiana, Guadeloupe,
// Martinique, Réunion, Mayotte, Saint-Martin, the Canary Islands, Ceuta
// and Melilla.
const EEA: ReadonlyArray<string> = [
  // The European Union's 27 members.
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE",
  // The other three EEA states, then the territories.
  "IS LI NO AX GF GP MQ RE YT MF IC EA",
].flatMap((places) => places.split(" "));

// The United Kingdom and Switzerland allow aggregate counts of a service's
// own use on a notice and an opt-out.
const NOTICE: ReadonlyArray<string> = ["GB", "CH"];

/**
 * The places where reports ask first: the ones the core is built with and
 * those the tools list in force adds (`listed`), which only ever grows.
 * The one place the list is read, so the list's source can change without
 * touching a caller.
 */
export const askPlaces = (listed: ReadonlyArray<string> = []): ReadonlySet<string> =>
  new Set([...EEA, ...listed]);

/**
 * `ask` when any region the OS names is an ask place, or when it names none
 * (a C or POSIX locale and a UTC zone, as in most containers, tell nothing
 * of where they are); else `notice` when any is a notice place; else `on`.
 */
export const verdictOf = (
  regions: ReadonlyArray<string>,
  listed: ReadonlyArray<string> = [],
): Verdict => {
  if (regions.length === 0) return "ask";
  const places = askPlaces(listed);
  if (regions.some((r) => places.has(r))) return "ask";
  return regions.some((r) => NOTICE.includes(r)) ? "notice" : "on";
};

export interface ConsentDeps {
  readonly region: () => Promise<OsRegion>;
  // The consent regions of the tools list in force.
  readonly listed: () => ReadonlyArray<string>;
}

/** What the OS says when nothing reads it, as in a test's Host: nowhere. */
export const noRegion: OsRegion = { locale: undefined, regions: [], timeZone: undefined };

/** The `usage_reports` setting's value, the user's answer, and the words it was given to (`WORDS`). */
export interface ReportsAnswer {
  readonly allow: boolean;
  readonly words: number;
}

/** What let a report go out: the user's answer, or the place's default. */
export type By = "answer" | "default";

/**
 * Everything the core decides about asking, from the regions `load` read
 * once and the list in force when it is asked, so a list that adds a place
 * changes the next answer.  `answer` is none while the user hasn't
 * answered.  Before `load` the place is unknown:
 * reports wait, and no notice shows.
 */
export const makeConsent = (deps: ConsentDeps) => {
  let read: Promise<OsRegion> | undefined;
  let regions: ReadonlyArray<string> | undefined;
  // One read of the OS, which the heartbeat's language shares.
  const region = (): Promise<OsRegion> => (read ??= deps.region());
  const verdict = (): Verdict =>
    regions === undefined ? "ask" : verdictOf(regions, deps.listed());
  const byDefault = (): By | undefined => (verdict() === "ask" ? undefined : "default");
  /** Why reports may go out, or undefined when they may not. */
  const permit = (answer: ReportsAnswer | undefined): By | undefined =>
    answer === undefined ? byDefault() : answer.allow ? "answer" : undefined;
  /** Why a mark, or a count, that `words` were the first to name may be noted and go out, or undefined when it may not. */
  const permitMark = (answer: ReportsAnswer | undefined, words: number): By | undefined =>
    answer?.allow === true && answer.words < words ? byDefault() : permit(answer);
  return {
    region,
    load: Effect.promise(region).pipe(
      Effect.tap((r) => Effect.sync(() => void (regions = r.regions))),
      Effect.asVoid,
    ),
    permit,
    permitMark,
    /**
     * The notice the queue's record carries: the question (`ask`, or
     * `ask_uses` of one who had allowed reports that said less, which go on
     * meanwhile), or the one that tells; none once an answer covers all.
     */
    notice: (answer: ReportsAnswer | undefined): "ask" | "ask_uses" | "notice" | undefined => {
      if (regions === undefined) return undefined;
      // A yes to any words that named what was used is an answer to all of it (above).
      if (answer !== undefined && !(answer.allow && answer.words < 2)) return undefined;
      const v = verdict();
      return v === "on" ? undefined : v === "ask" && answer !== undefined ? "ask_uses" : v;
    },
  };
};
export type Consent = ReturnType<typeof makeConsent>;

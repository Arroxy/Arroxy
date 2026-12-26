// The two waits Arroxy moves by itself, again and again, until a site lets it
// in or can be read, as the details' picture shows them; and which waits a
// download's row offers a way past.
import type { Mood } from "../components/wait-picture/script.ts";
import type { Task } from "../store.ts";
import { waitOf } from "./task.ts";

type Hold = Extract<ReturnType<typeof waitOf>, { readonly _tag: "held" }>["hold"];

/** Whether a hold is one of the two. */
export const forItsSite = (hold: { readonly code: string } | undefined): boolean =>
  hold?.code === "page_unread" || hold?.code === "turned_away";

/** Such a wait: its hold, and whether Arroxy tries to get past it now. */
export type SiteWait = { readonly hold: Hold; readonly trying: boolean };

/**
 * Whether a try waits on this for a moment, or as a part of it, as a newer
 * downloader being set up.  Any other hold can last, a site's spacing too
 * where it is an hourly budget or waits for another download to end, and has
 * words and fixes of its own.
 */
export const momentary = (hold: Hold): boolean =>
  hold.code === "looking_up" ||
  hold.code === "tool_setup" ||
  (hold.code === "pacing" &&
    hold.until !== undefined &&
    Date.parse(hold.until) - Date.parse(hold.since) <= 60_000);

/**
 * The site's wait a download is in, through each try too: a try leaves the
 * hold, while its step keeps it as `again`, until the try ends or something
 * that can last holds it.  None while the download waits for its person, or
 * another of its steps runs, as a list's next entry: it isn't stuck then.
 */
export const siteWaitOf = (t: Task): SiteWait | undefined => {
  const w = waitOf(t);
  if (w?._tag === "held" && forItsSite(w.hold))
    return { hold: w.hold, trying: w.hold.check?.now === true };
  const stops =
    w?._tag === "held"
      ? !momentary(w.hold)
      : w !== undefined && w._tag !== "turn" && w._tag !== "quiet";
  if (stops || t.steps.some((s) => s.state === "running" && !forItsSite(s.again))) return undefined;
  const again = t.steps.find(
    (s) => forItsSite(s.again) && (s.hold === undefined || momentary(s.hold)),
  )?.again;
  return again && { hold: again, trying: true };
};

// Waits with nothing wrong: a turn in line, a site's spacing, the time a person set.
const inOrder: ReadonlySet<string> = new Set(["slot", "pacing", "starts_at"]);

/**
 * The wait a download's row offers a way past and an explanation of: one that
 * keeps its link from being looked up, however it was added, or one of its own
 * only a person ends, through each try too (`trying`). None for a wait that is
 * over in a moment or where nothing is wrong, and for a stopped link, whose row
 * leads to its new link.
 */
export const stuckOf = (t: Task): SiteWait | undefined => {
  const w = waitOf(t);
  const wait =
    siteWaitOf(t) ??
    (w?._tag === "held" && !momentary(w.hold) ? { hold: w.hold, trying: false } : undefined);
  if (wait === undefined || inOrder.has(wait.hold.code) || wait.hold.code === "link_stopped")
    return undefined;
  const looking = t.steps.some((s) => s.kind === "probe" && s.state !== "done");
  return looking || t.needsPerson ? wait : undefined;
};

/**
 * When Arroxy last did something about a wait and next does; none where it
 * does nothing by itself.  `looks`: next is a look for a newer downloader,
 * which may come before the next try, rather than a try.
 */
export type Rounds = {
  readonly last: string;
  readonly next?: string | undefined;
  readonly looks?: boolean;
};

/**
 * A wait's rounds: as its hold's `check` says; with none, as for a person's
 * own downloader, which Arroxy never looks for a newer one of, from its start
 * to the try at `until`.
 */
export const roundsOf = ({ hold }: SiteWait): Rounds | undefined => {
  if (hold.check !== undefined) return { ...hold.check, looks: hold.code === "page_unread" };
  return hold.until === undefined ? undefined : { last: hold.since, next: hold.until };
};

/** How much of the way from the last try to the next has gone at `now`, 0 to 1; all of it during a try. */
export const filledOf = (rounds: Rounds | undefined, trying: boolean, now: number): number => {
  if (trying) return 1;
  if (rounds?.next === undefined) return 0;
  const last = Date.parse(rounds.last);
  const whole = Date.parse(rounds.next) - last;
  return whole > 0 ? Math.min(1, Math.max(0, (now - last) / whole)) : 1;
};

/** The mascot's mood in it. */
export const moodOf = ({ hold }: SiteWait): Mood => {
  if (hold.code === "page_unread") return "nap";
  return (hold.params as { readonly bot?: unknown }).bot === true ? "bot" : "door";
};

/** The first letter as its reader sees one, with its marks, in capitals where its script has them. */
export const firstLetter = (lang: string, name: string): string | undefined => {
  for (const { segment } of new Intl.Segmenter(lang, { granularity: "grapheme" }).segment(name))
    if (/[\p{L}\p{N}]/u.test(segment)) {
      const upper = segment.toLocaleUpperCase(lang);
      // Georgian's capitals are for whole words, and few fonts have them; "ß" has none.
      return /\p{Script=Georgian}/u.test(segment) || [...upper].length > [...segment].length
        ? segment
        : upper;
    }
  return undefined;
};

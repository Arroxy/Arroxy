// How a task reads as one status line: its state (`statusOf.ts`), worded from
// the catalog's `status` words with the sizes, speeds and times in the
// client's language, so the window and the command line say a task the one way.
import type { Read } from "@arroxy/contract/codec";
import { toldInRow } from "@arroxy/contract/order";
import type { QueueRecord } from "@arroxy/contract/records";
import { formatBytes } from "./bytes.ts";
import {
  formatDateTime,
  formatDue,
  formatLeft,
  formatPercent,
  formatRelative,
  formatTime,
  timeParams,
} from "./format.ts";
import { codecWords } from "./formats.ts";
import type { Namer } from "./names.ts";
import {
  goesOn,
  type Status,
  statusOf,
  type Task,
  unended,
  waitOf,
  type WholeTask,
} from "./statusOf.ts";
import { type Coded, type CodeKind, text, type Translate } from "./text.ts";
import en from "./locales/en.json" with { type: "json" };

type Action = WholeTask["actions"][number];

export {
  checksLink,
  inBytes,
  type Kept,
  keptLine,
  keptOf,
  questionOf,
  rowChoice,
  type RowChoiceKey,
  rowChoiceKeys,
  soonOver,
  type Status,
  statusOf,
  type Task,
  type Tone,
  waitOf,
  type WholeTask,
} from "./statusOf.ts";

/** The notice a finished task's row says under its state (`toldInRow`), if it has one. */
export const rowNoticeOf = (t: Pick<Task, "state" | "notices">) =>
  t.state._tag === "done" ? t.notices.find(toldInRow) : undefined;

/**
 * The status line of a list's row, which holds `first` and the rest of the
 * list's downloads in one section: `first`'s, until the list's task `head`
 * has finished and `first` with it, then the list's, whose end the core
 * makes its last download's, so the row says what the list's details say.
 */
export const listRowStatusOf = (head: Task | undefined, first: Task): Status =>
  head?.state._tag === "done" && head.going === undefined && first.state._tag === "done"
    ? statusOf(head)
    : statusOf(first);

/**
 * What a list does now, as its one row in Downloads and its details say:
 * of its own task `head` and its unended or failed downloads, the first of
 * these that holds.  Downloading, while one goes on (`goesOn`); Paused, once
 * all that is to come is, by their own records or by `head`'s, whichever says
 * so first; that its look-up goes on, whose own requests may be what its
 * downloads wait for; what holds those that wait for no person; else what the
 * user must do, so a list that stands still says why.
 * With how far it is, for its bar: the downloads done, and of those that
 * run now the part that is in.
 */
export const listStatusOf = (
  head: Task | undefined,
  downloads: ReadonlyArray<Task>,
  now = Date.now(),
): Status => {
  const going = downloads.filter((t) => unended(t) !== undefined);
  const own = head !== undefined && unended(head) !== undefined ? [head] : [];
  const { done = 0, total } = head?.downloads ?? {};
  const part = going.reduce((n, t) => n + Math.min(1, statusOf(t).ratio ?? 0), 0);
  const far =
    total && going.length + own.length > 0 ? { ratio: Math.min(1, (done + part) / total) } : {};
  // Of thousands, the last download's record comes seconds after the list's own.
  const whole = head?.downloads?.section === "paused";
  const holds = (t: Task) => waitOf(t)?._tag === "paused";
  const paused = (t: Task) => holds(t) || (whole && t.section !== "needsYou");
  const moves = (t: Task) => !paused(t) && goesOn(t, now);
  const { ratio: _, ...said } = ((): Status => {
    const toGo = going.filter((t) => t.section !== "needsYou");
    if (toGo.some(moves)) return { tone: "running", key: "status.downloading" };
    const all = [...going, ...own];
    if (all.length > 0 && all.every(paused)) {
      const held = all.filter(holds);
      return held.length > 0 &&
        held.every((t) => (waitOf(t) as { readonly by?: unknown }).by === "queue")
        ? statusOf(held[0]!)
        : { tone: "paused", key: "status.paused" };
    }
    if (own.some(moves))
      return done > 0
        ? { tone: "running", key: "status.downloading" }
        : { tone: "lookingUp", key: "status.lookingUp" };
    const waits = toGo.find((t) => !paused(t));
    if (waits !== undefined) return statusOf(waits);
    const stuck = own.find((t) => !paused(t)) ?? going.find((t) => !paused(t)) ?? head;
    return stuck === undefined ? { tone: "running", key: "status.downloading" } : statusOf(stuck);
  })();
  return { ...said, ...far };
};

// Why a sign-in is waited for, where that is the one item's own (contract
// `SignInWhy`): downloads that wait for the same sign-in differ in it.
const itemWhys: ReadonlySet<unknown> = new Set([
  "age",
  "members",
  "premium",
  "private",
  "link_refused",
  "link_refused_signed_in",
]);

/**
 * Whether a trouble whose tasks share `why` is their links' to files, which their
 * site refused, so a sign-in to it is the smaller choice.
 */
const linksRefused = (why: string | undefined): boolean => why === "link_refused";

/**
 * A trouble's line (GLOSSARY.md, trouble), as a row that stands for all
 * `count` of its tasks says it: where the catalog words the trouble for
 * many (`trouble.<code>`, as "One download is trying example.com; the
 * other 79 follow if it gets through"), those words, with `count`; else the
 * status of `one` of them, with `until`, when the soonest of the trouble's
 * holds lifts, for the time its own line names; and no progress, which is
 * each task's own.  `why`: the reason they share, as the count carries it.
 */
export const troubleStatus = (
  one: Task,
  until: string | undefined,
  count: number,
  why?: string,
): Status => {
  const { ratio: _, ...own } = statusOf(one);
  // How one task's Try now went is that task's, never its trouble's; so is
  // what the site said of its item, where the row stands for others too.
  const { tried: _tried, ...rest } = (own.coded?.params ?? {}) as {
    readonly tried?: unknown;
    readonly why?: unknown;
  };
  const params =
    count > 1 && own.coded?.code === "sign_in" && itemWhys.has(rest.why)
      ? { ...rest, why: "sign_in" }
      : rest;
  const coded: typeof own =
    own.coded === undefined ? own : { ...own, coded: { ...own.coded, params } };
  const s: typeof own =
    coded.key === "status.heldUntil" && until !== undefined
      ? { ...coded, values: { ...coded.values, until } }
      : coded;
  const code = linksRefused(why) ? "link_refused" : s.coded?.code;
  const many = s.coded !== undefined && code !== undefined && code in en.trouble;
  if (many)
    return {
      ...s,
      // A trial's end lets the others go, at no time known before.
      ...(s.coded!.code === "after_trial" ? { key: "status.held", values: {} } : {}),
      coded: {
        kind: "trouble",
        code,
        message: s.coded!.message,
        params: { ...(s.coded!.params as object | undefined), count },
      },
    };
  return s;
};

/**
 * A status line with when it tries again (`status.heldUntil`'s `until`)
 * taken out, for a row that says that time apart from its words, as a
 * trouble's row does beside its count, so the words keep still while the
 * time counts down: the line without it, and that time, if it has one.
 */
export const untilApart = (s: Status): { readonly status: Status; readonly until?: string } => {
  const until = s.values?.["until"];
  if (s.key !== "status.heldUntil" || typeof until !== "string") return { status: s };
  const { until: _, ...values } = s.values!;
  return { status: { ...s, key: "status.held", values }, until };
};

/**
 * The way past `t`'s wait that the core names first (contract
 * `Hold.firstFix`), among the hold's own actions and the task's; none for a
 * wait nothing a person does ends sooner, and for any task that isn't held.
 */
export const firstFixOf = (t: Task): WholeTask["actions"][number] | undefined => {
  const w = waitOf(t);
  if (w?._tag !== "held" || w.hold.firstFix === undefined) return undefined;
  const { firstFix, actions } = w.hold;
  return [...actions, ...t.actions].find((a) => a.code === firstFix);
};

/**
 * Whether Try now passes a wait for a sign-in by asking the same once more, with
 * the account the site refused or for the link it refused, rather than without
 * a sign-in the wait was for.
 */
export const triesSameAccount = (hold: {
  readonly code: string;
  readonly params?: unknown;
}): boolean =>
  hold.code === "sign_in" &&
  [
    "refused",
    "no_access",
    "account_age",
    "account_members",
    "link_refused",
    "link_refused_signed_in",
  ].includes(String((hold.params as { readonly why?: unknown } | undefined)?.why));

/**
 * A trouble's fixes among the actions on its set: what the details of
 * `one` of its tasks lead with, the fix that lifts the trouble first.
 * First the codes it offers on its failure or its hold, in their order,
 * since each changes what caused it, such as Pick a folder or a setting;
 * then the ways to try the same again, which lift it only once its cause
 * has gone: of a failed one, its first own action that deletes nothing
 * (Retry, or Check again for one removed at its site), and Try now,
 * which leads where the core names it first (`firstFixOf`), or the reason they
 * share (`why`) is that their links were refused.
 * What a row standing for the trouble leads with, in this order, whatever
 * order the set lists them in; the set's other actions, such as Pause,
 * are any selection's.
 */
export const troubleFixes = <A extends { readonly code: string }>(
  one: Task,
  actions: ReadonlyArray<A>,
  why?: string,
): ReadonlyArray<A> => {
  const w = waitOf(one);
  const failed = one.state._tag === "failed";
  const leads = [
    ...(linksRefused(why)
      ? [{ code: "try_now" }]
      : w?._tag === "held" && w.hold.firstFix !== undefined
        ? [{ code: w.hold.firstFix }]
        : []),
    ...(one.state._tag === "failed" ? one.state.failure.actions : []),
    ...(w?._tag === "held" ? w.hold.actions : []),
    ...(failed ? one.actions.filter((a) => !a.deletes).slice(0, 1) : []),
    { code: "try_now" },
  ].map((a) => a.code);
  return [...new Set(leads)].flatMap((code) => actions.filter((a) => a.code === code));
};

// What a download's own actions offer besides for a wait: a try as the account its
// site is closed to, and a new link for one that stopped working.
const ownFixes = new Set(["try_with_account", "new_link"]);
/**
 * What the core offers for `t`'s own wait or failure, in the order the details
 * lead with it (`troubleFixes`), then what the download itself offers for it.
 */
export const fixesOf = (t: Task): ReadonlyArray<Action> => {
  const w = waitOf(t);
  const fixes = troubleFixes(t, [
    ...(t.state._tag === "failed" ? t.state.failure.actions : []),
    ...(w?._tag === "held" ? w.hold.actions : []),
    ...t.actions,
  ]);
  const had = new Set(fixes.map((a) => a.code));
  return [...fixes, ...t.actions.filter((a) => ownFixes.has(a.code) && !had.has(a.code))];
};

type Held = Extract<ReturnType<typeof waitOf>, { readonly _tag: "held" }>["hold"];
/**
 * Whether a try waits on this for a moment, or as a part of it, as a newer
 * downloader being set up.  Any other hold can last, a site's spacing too
 * where it is an hourly budget or waits for another download to end, and has
 * words and fixes of its own.
 */
export const momentary = (hold: Held): boolean =>
  hold.code === "looking_up" ||
  hold.code === "tool_setup" ||
  (hold.code === "pacing" &&
    hold.until !== undefined &&
    Date.parse(hold.until) - Date.parse(hold.since) <= 60_000);
/** Whether nothing is wrong: a turn in line, a site's spacing, the time a person set. */
export const inOrder = (hold: { readonly code: string }): boolean =>
  hold.code === "slot" || hold.code === "pacing" || hold.code === "starts_at";

/** The queue as the core sends it. */
export type Queue = Read<typeof QueueRecord>;

/**
 * How many download, as the core counts Downloads' Downloading section,
 * the tray's figure too.
 */
export const downloadingCount = (q: Pick<Queue, "sections">) =>
  q.sections.find((g) => g.key.section === "downloading")?.count ?? 0;

/**
 * The queue in one line, as the tray's menu shows it: all paused, or how
 * many download, or finish once nothing is left to download, and
 * how many need the person, as the core counts them.
 * `fallback`: the core's message, for a queue this catalog can't word.
 */
export const queueLineText = (
  t: Translate,
  q: Pick<Queue, "want" | "needsYou" | "sections" | "waiting" | "progress">,
  fallback = "",
): string => {
  const need = q.needsYou;
  const count = downloadingCount(q);
  const first =
    q.want === "paused" || q.waiting === "paused"
      ? t("code.status.queue.allPaused", { defaultValue: "" })
      : t(
          count > 0 && q.progress?.finishing
            ? "code.status.queue.finishing"
            : "code.status.queue.downloading",
          { count, defaultValue: "" },
        );
  const second = need ? t("code.status.queue.needYou", { count: need, defaultValue: "" }) : null;
  return first === "" || second === "" ? fallback : [first, second].filter(Boolean).join(" · ");
};

/**
 * That Sleep when done is on and what it still waits for, as the window and the
 * CLI say it; undefined while it is off.
 */
export const sleepWaitsText = (
  t: Translate,
  q: Pick<Queue, "whenDone" | "sleepWaitsFor">,
): string | undefined =>
  q.whenDone === undefined
    ? undefined
    : t("code.status.queue.sleepWaits", {
        what: q.sleepWaitsFor?.what ?? "",
        count: q.sleepWaitsFor?.count ?? 0,
        defaultValue: "",
      });

/** The window's formatters a status line or a step's line words its values with (`useText`). */
export type Words = {
  readonly t: Translate;
  /** Whether the catalog has words at `key` that `values` can fill. */
  readonly has: (key: string, values: Readonly<Record<string, unknown>>) => boolean;
  readonly bytes: (n: number) => string;
  readonly relative: (iso: string) => string;
  /** When something is due, such as "in 5 minutes", and "now" once it has come, never as past (`formatDue`). */
  readonly due: (iso: string) => string;
  readonly left: (iso: string) => string | undefined;
  readonly percent: (ratio: number) => string;
  readonly timeOfDay: (iso: string) => string;
  /** A day and time, such as "Nov 14, 2026, 3:14 PM", for a time under no heading that names its day. */
  readonly dateTime: (iso: string) => string;
  readonly code: (kind: CodeKind, c: Coded) => string;
};

/** `Words` as they read at `now`, for a client with no window to keep them current. */
export const wordsAt = (t: Translate, lang: string, name: Namer, now: number): Words => ({
  t,
  has: (key, values) => t(key, { ...values, defaultValue: "" }) !== "",
  bytes: (n) => formatBytes(lang, n),
  relative: (iso) => formatRelative(lang, iso, now),
  due: (iso) => formatDue(lang, iso, now),
  left: (iso) => formatLeft(lang, iso, now),
  percent: (ratio) => formatPercent(lang, ratio),
  timeOfDay: (iso) => formatTime(lang, iso, Date.parse(iso)),
  dateTime: (iso) => formatDateTime(lang, iso),
  code: (kind, c) => text(t, kind, c, timeParams(lang, now, c.params), name),
});

/** A size in words, marked "about" when it is an estimate, never shown as exact. */
export const bytesText = (x: Pick<Words, "t" | "bytes">, n: number, estimate: boolean) =>
  estimate
    ? x.t("code.format.aboutSize", { size: x.bytes(n), defaultValue: `~${x.bytes(n)}` })
    : x.bytes(n);

// Each line that says a time left, and the one that says the rest of it.
const withoutLeft: { readonly [key: string]: string } = {
  "status.fetchingLeft": "status.fetching",
  "status.passingLeft": "status.passing",
};

// The holds at whose time the first in line asks for all (the core's
// `Hold.wakes`): a site's spacing, and a proxy or a site that doesn't answer.
const firstAsks: ReadonlySet<string> = new Set([
  "pacing",
  "route_down",
  "system_proxy_down",
  "no_answer",
]);
// Whether such a hold lasts past the time it had: one ahead of it took that
// turn, and the core tells it of no other before its own comes.
const passedBy = (x: Pick<Words, "left">, s: Status) =>
  s.key === "status.heldUntil" &&
  firstAsks.has(s.coded?.code ?? "") &&
  typeof s.values?.["until"] === "string" &&
  x.left(s.values["until"]) === undefined;

/**
 * The status's sentence, its sizes, speeds and times formatted for the
 * window's language. `ended`: how it says when a download ended, relative
 * or, under a heading that names the day, the time of day, or, where no heading names
 * it, its day and time. `fallback`: its
 * words for a line this catalog has none for, as a newer core's.
 */
export const statusText = (
  x: Words,
  s: Status,
  ended: "relative" | "timeOfDay" | "dateTime" = "relative",
  fallback = "",
): string => {
  const v = s.values ?? {};
  const f: Record<string, unknown> = { ...v };
  if (typeof v["done"] === "number") f["done"] = x.bytes(v["done"]);
  if (typeof v["total"] === "number") f["total"] = bytesText(x, v["total"], v["estimate"] === true);
  if (typeof v["rate"] === "number") f["rate"] = x.bytes(v["rate"]);
  // When it tries again is ahead, even once that time has come.
  if (typeof v["until"] === "string" && v["until"]) f["until"] = x.due(v["until"]);
  if (typeof v["since"] === "string" && v["since"]) f["since"] = x.relative(v["since"]);
  if (typeof v["ended"] === "string" && v["ended"])
    f["ended"] =
      ended === "relative"
        ? x.relative(v["ended"])
        : ended === "timeOfDay"
          ? x.timeOfDay(v["ended"])
          : x.dateTime(v["ended"]);
  // A time left that has passed, as of work that stalled, is no longer said.
  const left = typeof v["left"] === "string" ? x.left(v["left"]) : undefined;
  if (left !== undefined) f["left"] = left;
  if (typeof v["percent"] === "number") f["percent"] = x.percent(v["percent"]);
  if (typeof v["to"] === "string") f["to"] = codecWords(x.t, "video", v["to"]);
  if (typeof v["size"] === "number") f["size"] = x.bytes(v["size"]);
  // What a pass does, which its line with progress leads with.
  if (typeof v["what"] === "string" && v["what"] !== s.key)
    f["what"] = x.t(`code.${v["what"]}`, { to: f["to"], defaultValue: "" });
  if (s.coded) f["reason"] = x.code(s.coded.kind, s.coded);
  // A question about a choice this catalog has no line for reads as a general one.
  const key =
    left === undefined ? (withoutLeft[s.key] ?? (passedBy(x, s) ? "status.held" : s.key)) : s.key;
  const words = `code.${key}`;
  return x.t(x.has(words, f) || !key.startsWith("status.ask.") ? words : "code.status.ask.other", {
    ...f,
    defaultValue: fallback,
  });
};

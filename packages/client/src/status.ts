// How a task reads as one status line: taken from the record's state, wait,
// steps and section as the core sent them, and worded from the catalog's
// `status` words with the sizes, speeds and times in the client's language,
// so the window and the command line say a task the one way.
import type { Read } from "@arroxy/contract/codec";
import { toldInRow } from "@arroxy/contract/order";
import type { QueueRecord, TaskRecord } from "@arroxy/contract/records";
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
import { type Coded, type CodeKind, text, type Translate } from "./text.ts";
import en from "./locales/en.json" with { type: "json" };

/** A task as the core sends it. */
export type WholeTask = Read<typeof TaskRecord>;
/** The choices a list's row shows or is ordered by, of all a task resolved. */
export const rowChoiceKeys = [
  "folder",
  "libraryType",
  "quality.height",
  "quality.formats",
  "container.audio",
] as const;
export type RowChoiceKey = (typeof rowChoiceKeys)[number];
type Resolved = WholeTask["resolved"];
type RowChoices = {
  readonly [K in RowChoiceKey]?: {
    readonly value: NonNullable<Resolved[K]>["value"];
    /** There where the choice doesn't act on what the task makes. */
    readonly inactive?: { readonly code: string };
  };
};
/** A task as a list holds it: of the choices it resolved only a row's, all while something asked for it whole. */
export type Task = Omit<WholeTask, "resolved"> &
  Partial<Pick<WholeTask, "resolved">> & {
    /** What a list's copy has in place of `resolved`: read both with `rowChoice`. */
    readonly rowChoices?: RowChoices;
  };
type Action = WholeTask["actions"][number];
/** What `t`, a list's copy or a whole one, resolved for a choice a row shows; undefined, or without a value, where it has none. */
export const rowChoice = <K extends RowChoiceKey>(t: Task, key: K): RowChoices[K] | undefined =>
  (t.resolved?.[key] as RowChoices[K]) ?? t.rowChoices?.[key];

export type Tone =
  | "running"
  | "lookingUp"
  | "person"
  | "waiting"
  | "lookedUp"
  | "done"
  | "failed"
  | "paused"
  | "cancelled";

type Unended = Extract<Task["state"], { _tag: "queued" | "active" }>;
const unended = (t: Task): Unended | undefined =>
  t.state._tag === "queued" || t.state._tag === "active" ? (t.state as Unended) : undefined;
export const questionOf = (t: Task) => unended(t)?.question;
export const waitOf = (t: Task) => unended(t)?.wait;

/** The notice a finished task's row says under its state (`toldInRow`), if it has one. */
export const rowNoticeOf = (t: Pick<Task, "state" | "notices">) =>
  t.state._tag === "done" ? t.notices.find(toldInRow) : undefined;

/** A status line: a catalog key and its values, a tone and a progress ratio. */
export type Status = {
  tone: Tone;
  key: string;
  values?: Record<string, unknown>;
  ratio?: number;
  coded?: { kind: CodeKind; code: string; message: string; params?: unknown };
};

const passOps = new Set([
  "merge",
  "extract",
  "convert",
  "convert_picture",
  "embed",
  "cut",
  "split",
  "inspect",
]);
/**
 * Whether a download's progress counts bytes, so its figures read as sizes;
 * an image post's counts its files, as a percent. One that names no unit
 * counts bytes.
 */
export const inBytes = (p: { readonly unit?: string }) =>
  p.unit === undefined || p.unit === "bytes";
const fetchProgress = (t: Task) =>
  t.steps.find((s) => s.kind === "fetch" && s.progress?.total)?.progress;

/** How much of an unfinished file is here, in bytes, and of how much, each where known. */
export type Kept = { readonly done?: number; readonly size?: number };
/**
 * What an unfinished file's download holds: as its wait for a new link says
 * (the hold `link_stopped`), else as its progress does.
 */
export const keptOf = (t: Task): Kept => {
  const w = waitOf(t);
  if (w?._tag === "held" && w.hold.code === "link_stopped") {
    const { kept, size } = (w.hold.params ?? {}) as {
      readonly kept?: number;
      readonly size?: number;
    };
    return {
      ...(kept === undefined ? {} : { done: kept }),
      ...(size === undefined ? {} : { size }),
    };
  }
  const p = fetchProgress(t);
  return p === undefined || !inBytes(p) || !p.done
    ? {}
    : { done: p.done, ...(p.total === undefined ? {} : { size: p.total }) };
};
/** `keptOf` as a phrase for `statusText`, "3.6 GB of 5.9 GB kept"; none where how much isn't known. */
export const keptLine = (k: Kept): Status | undefined =>
  k.done === undefined
    ? undefined
    : {
        tone: "person",
        key: "status.kept",
        values: { sized: k.size === undefined ? "no" : "yes", done: k.done, size: k.size ?? 0 },
      };

// A wait between two of a site's requests this short is no news: a list
// goes on through it.
const SHORT_SPACING = 2 * 60_000;
type Until = { readonly code: string; readonly until?: string | undefined };
const spacedShortly = ({ code, until }: Until, now: number): boolean =>
  code === "pacing" && until !== undefined && Date.parse(until) - now < SHORT_SPACING;
/** Whether a held step's request goes out in a moment. */
export const soonOver = (hold: Until, now: number): boolean =>
  hold.code === "slot" || hold.code === "looking_up" || spacedShortly(hold, now);
const toCome: ReadonlySet<string> = new Set(["planned", "waiting", "running"]);
/**
 * Whether a file's download asks its site about its link now, or next:
 * whether the link, or a new one the person gave, still leads to the file.
 * A link's first look-up, which finds the file, is not this.
 */
export const checksLink = (t: Task): boolean =>
  unended(t) !== undefined &&
  !t.quietLookUp &&
  t.summary?.sort !== undefined &&
  t.steps.some((s) => s.kind === "probe" && toCome.has(s.state));

// A finished download's line: in its pane it names the delivered file's
// height, codec and size, and SDR when HDR was made SDR (a notice of the task).
const doneOf = (t: Task, ended: string, where: "row" | "pane"): Status => {
  const m = where === "pane" ? t.result?.media : undefined;
  if (m === undefined) return { tone: "done", key: "status.done", values: { ended } };
  if (m.height === undefined || m.codec === undefined)
    return { tone: "done", key: "status.doneSized", values: { ended, size: m.size } };
  return {
    tone: "done",
    key: t.notices.some(
      (n) =>
        n.code === "made_sdr" ||
        n.code === "picture_made_8bit_sdr" ||
        n.code === "picture_made_8bit_retagged",
    )
      ? "status.doneMadeSdr"
      : "status.doneMade",
    values: { ended, height: m.height, to: m.codec, size: m.size },
  };
};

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

// Whether a list's download goes on as it is: it runs, or waits only for a
// moment, its next step's turn or its site's spacing; not for the site's cap,
// which other downloads hold, or for an account's hour to pass.
const goesOn = (t: Task, now: number): boolean => {
  const w = waitOf(t);
  if (w === undefined) return true;
  if (w._tag === "turn") return t.section === "downloading";
  return w._tag === "held" && spacedShortly(w.hold, now);
};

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

// How far a list's task is by its own record alone, once the core counts
// what it keeps.
const listDone = ({ downloads: d }: Task): Status | undefined =>
  d?.total
    ? {
        tone: "running",
        key: "status.listDone",
        values: { count: d.done, of: d.total },
        ratio: Math.min(1, d.done / d.total),
      }
    : undefined;

/**
 * The task's status line: `row` for its row in a list, `pane` for the top of
 * its pane, which also names what a conversion makes.
 */
export const statusOf = (t: Task, where: "row" | "pane" = "row"): Status => {
  const s = t.state;
  // A list ended with its entries' tasks still going reads as going, never
  // Finished or Cancelled, as the core counts them.
  if ((s._tag === "done" || s._tag === "cancelled") && t.going !== undefined)
    return (
      listDone(t) ?? { tone: "running", key: "status.listGoing", values: { count: t.going.count } }
    );
  if (s._tag === "done") return doneOf(t, s.ended, where);
  if (s._tag === "cancelled")
    return { tone: "cancelled", key: "status.cancelled", values: { ended: s.ended } };
  if (s._tag === "failed")
    return {
      tone: "failed",
      // A failed conversion's pane says so plainly; its step and failure say why.
      key:
        where === "pane" && s.failure.code === "conversion_failed"
          ? "status.conversionFailed"
          : "status.failed",
      coded: { kind: "failure", ...s.failure },
    };
  const w = waitOf(t);
  const p = fetchProgress(t);
  const link = w?._tag === "held" && w.hold.code === "link_stopped" ? keptOf(t) : undefined;
  const ratio = link?.size
    ? Math.min(1, (link.done ?? 0) / link.size)
    : p?.total
      ? (p.done ?? 0) / p.total
      : undefined;
  if (w?._tag === "question") {
    const prompt = questionOf(t)?.prompts[0];
    const key =
      prompt?._tag === "entries"
        ? prompt.howMany
          ? "status.ask.howMany"
          : "status.ask.entries"
        : prompt?._tag === "choice"
          ? `status.ask.${prompt.choice}`
          : "status.ask.other";
    return { tone: "person", key, values: { message: w.message } };
  }
  // A pasted link looked up, waiting for its paste's Download; one
  // naming a video and its list waits for which, before anything more is
  // looked up.  One whose offer the core marks live says it plays.
  if (w?._tag === "looked_up") {
    const q = questionOf(t);
    const prompt = q?.prompts[0];
    const which = prompt?._tag === "choice" && prompt.choice === "itemOrList";
    return {
      tone: "lookedUp",
      key: which
        ? "status.ask.itemOrList"
        : q?.offer?.live === "live"
          ? "status.lookedUpLive"
          : "status.lookedUp",
    };
  }
  // Paused by its add: with how many others its add's Resume lets go, as
  // the core counts them on that Resume; alone, it reads as any pause.
  const others =
    w?._tag === "paused" && w.by === "add"
      ? (t.actions.find((a) => a.code === "resume_add")?.reach?.count ?? 1) - 1
      : 0;
  if (w?._tag === "paused") {
    const line =
      w.by === "queue"
        ? { key: "status.pausedAll" }
        : others > 0
          ? { key: "status.pausedWithOthers", values: { others } }
          : p === undefined || ratio === undefined
            ? { key: "status.paused" }
            : inBytes(p)
              ? {
                  key: "status.pausedAt",
                  values: {
                    done: p.done ?? 0,
                    total: p.total,
                    ...(p.estimate ? { estimate: true } : {}),
                  },
                }
              : { key: "status.passing", values: { what: "status.paused", percent: ratio } };
    return { tone: "paused", ...line, ...(ratio !== undefined ? { ratio } : {}) };
  }
  // A list whose first downloads are done while its later entries are looked
  // up at the site's pace: how far it is.
  if (t.downloads?.done && goesOn(t, Date.now())) {
    const far = listDone(t);
    if (far !== undefined) return far;
  }
  // A person who gave a new link sees that it is asked, its short waits included; the bytes here
  // wait for the answer, so their bar stays.
  if (
    checksLink(t) &&
    (w === undefined || w._tag === "turn" || (w._tag === "held" && soonOver(w.hold, Date.now())))
  )
    return {
      tone: "lookingUp",
      key: "status.checkingLink",
      ...(ratio !== undefined ? { ratio } : {}),
    };
  // Waiting for the processor's or the graphics card's slot: in line behind
  // the conversions the core counts ahead.
  if (w?._tag === "held" && w.ahead !== undefined)
    return {
      tone: "waiting",
      key: "status.inLineAfter",
      values: { count: w.ahead },
      ...(ratio !== undefined ? { ratio } : {}),
    };
  if (w?._tag === "held") {
    // A tool or model being set up reports its setup's progress, which the bar shows.
    const setup = w.hold.progress?.total ? w.hold.progress : undefined;
    const bar = setup ? (setup.done ?? 0) / setup.total! : ratio;
    // A hold whose own words name its time (`at`), as a premiere or a used-up
    // limit, says no second time after them.
    const until =
      w.hold.until !== undefined &&
      typeof (w.hold.params as { at?: unknown } | undefined)?.at !== "string"
        ? w.hold.until
        : undefined;
    return {
      tone: w.hold.movedBy === "person" ? "person" : "waiting",
      key: until ? "status.heldUntil" : "status.held",
      values: until ? { until } : {},
      coded: { kind: "hold", ...w.hold },
      ...(bar !== undefined ? { ratio: bar } : {}),
    };
  }
  // A look-up whose site has stopped answering: the wait's own words, which name the site, and
  // since when it said nothing.
  if (w?._tag === "quiet")
    return {
      tone: "waiting",
      key: "status.quiet",
      values: { since: w.since },
      coded: { kind: "wait", code: "quiet", message: w.message, params: { site: w.site } },
    };
  if (w?._tag === "turn")
    return w.position
      ? { tone: "waiting", key: "status.inLineAt", values: { position: w.position } }
      : { tone: "waiting", key: "status.inLine" };
  const run = t.steps.find((x) => x.state === "running");
  // Its file is made and waits for the folder's drive to have it, or to answer.
  if (run?.again?.code === "drive_writing" || run?.again?.code === "folder_offline")
    return {
      tone: "waiting",
      key: "status.held",
      values: {},
      coded: { kind: "hold", ...run.again },
      ...(ratio !== undefined ? { ratio } : {}),
    };
  if (run?.kind === "fetch") {
    const r = run.progress;
    if (r !== undefined && !inBytes(r)) {
      if (!r.total) return { tone: "running", key: "status.downloading" };
      const percent = Math.min(1, (r.done ?? 0) / r.total);
      return {
        tone: "running",
        key: r.eta ? "status.passingLeft" : "status.passing",
        values: { what: "status.downloading", percent, ...(r.eta ? { left: r.eta } : {}) },
        ratio: percent,
      };
    }
    // A stalled download says no speed rather than "0 bytes/s".
    const rate = r?.rate ? { rate: r.rate } : undefined;
    if (r?.total)
      return {
        tone: "running",
        key: !rate ? "status.fetchingNoRate" : r.eta ? "status.fetchingLeft" : "status.fetching",
        values: {
          done: r.done ?? 0,
          total: r.total,
          ...(r.estimate ? { estimate: true } : {}),
          ...rate,
          ...(r.eta ? { left: r.eta } : {}),
        },
        ratio: (r.done ?? 0) / r.total,
      };
    // A size the site doesn't say: how much so far.
    return r?.done
      ? {
          tone: "running",
          key: rate ? "status.fetchingSoFar" : "status.fetchingSoFarNoRate",
          values: { done: r.done, ...rate },
        }
      : { tone: "running", key: "status.downloading" };
  }
  if (run?.kind === "pass") {
    const op = run.op && passOps.has(run.op) ? run.op : "other";
    const what =
      op === "convert_picture" && run.secondRun
        ? { what: "status.convertingAgain" }
        : where === "pane" && op === "convert_picture" && run.to
          ? { what: "status.convertingTo", to: run.to }
          : { what: `status.pass.${op}` };
    const r = run.progress;
    if (!r?.total) return { tone: "running", key: what.what, values: what };
    const ratio = Math.min(1, (r.done ?? 0) / r.total);
    return {
      tone: "running",
      key: r.eta ? "status.passingLeft" : "status.passing",
      values: { ...what, percent: ratio, ...(r.eta ? { left: r.eta } : {}) },
      ratio,
    };
  }
  if (run?.kind === "deliver") {
    // Its files on their way to another drive, which takes a while.
    const r = run.progress;
    if (!r?.total) return { tone: "running", key: "status.delivering" };
    const ratio = Math.min(1, (r.done ?? 0) / r.total);
    return {
      tone: "running",
      key: "status.passing",
      values: { what: "status.delivering", percent: ratio },
      ratio,
    };
  }
  if (run?.kind === "seed") return { tone: "running", key: "status.seeding" };
  if (run?.kind === "segments") return { tone: "running", key: "status.segments" };
  if (run?.kind === "lyrics") return { tone: "running", key: "status.lyrics" };
  // In line with no wait of its own and nothing running: waiting there, as
  // its section says. One looking up its link may sit in In line too, and
  // reads as looking up; a paste's look-up has no section.
  if (t.section === "inLine" && run === undefined) return { tone: "waiting", key: "status.inLine" };
  // Reading what a link or a list holds: it moves, but nothing downloads yet.
  // A step a newer core added reads as working on it.
  const looking =
    run === undefined ||
    run.kind === "probe" ||
    run.kind === "entry_probe" ||
    run.kind === "screen";
  // A post read a page a picture, which takes a while for a big one.
  const read = run?.kind === "probe" && run.progress?.unit === "entries" ? run.progress : undefined;
  if (read?.done !== undefined && read.total !== undefined)
    return {
      tone: "lookingUp",
      key: "status.readingPost",
      values: { done: read.done, total: read.total },
    };
  return looking
    ? { tone: "lookingUp", key: "status.lookingUp" }
    : { tone: "running", key: "status.pass.other" };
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
export const firstFixOf = (t: Task): Action | undefined => {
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

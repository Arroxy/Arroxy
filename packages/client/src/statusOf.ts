// What state a task is in, as every client says it: one line, by a catalog
// key, a tone and how far it is, read from the record as the core sent it.
// `status.ts` words it and folds many into one.
//
// Nothing here runs Effect or reads a catalog: the browser extension, which
// carries neither, reads a download's state here too.

import type { Read } from "@arroxy/contract/codec";
import type { TaskRecord } from "@arroxy/contract/records";
import type { CodeKind } from "./text.ts";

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
/** A task's state while it hasn't ended; none once it has. */
export const unended = (t: Task): Unended | undefined =>
  t.state._tag === "queued" || t.state._tag === "active" ? (t.state as Unended) : undefined;
export const questionOf = (t: Task) => unended(t)?.question;
export const waitOf = (t: Task) => unended(t)?.wait;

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

// Whether a list's download goes on as it is: it runs, or waits only for a
// moment, its next step's turn or its site's spacing; not for the site's cap,
// which other downloads hold, or for an account's hour to pass.
export const goesOn = (t: Task, now: number): boolean => {
  const w = waitOf(t);
  if (w === undefined) return true;
  if (w._tag === "turn") return t.section === "downloading";
  return w._tag === "held" && spacedShortly(w.hold, now);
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
    // Of a download taken over from the browser, which goes on with its own.  The
    // extension is sent no notices.
    const own = t.notices?.find((n) => n.code === "browser_goes_on");
    const line =
      w.by === "task" && own?.params !== undefined
        ? { key: "status.browserGoesOn", values: { why: own.params.why } }
        : w.by === "queue"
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

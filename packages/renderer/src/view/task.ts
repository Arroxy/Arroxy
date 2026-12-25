// How a task reads in a row: one status line, taken from the record's
// state, wait, steps and section as the core sent them.
import { TaskSection } from "@arroxy/contract/base";
import { channelOf } from "@arroxy/contract/order";
import type { TFunction } from "i18next";
import type { Action, Add, Task } from "../store";
import { codecWords } from "./formats.ts";
import {
  bytesText,
  inBytes,
  rowChoice,
  type Status,
  statusOf,
  type Words as StatusWords,
  waitOf,
} from "@arroxy/client/status";

/** The window's formatters a status line or a step's line words its values with (`useText`). */
export type Words = Omit<StatusWords, "t"> & { readonly t: TFunction };
export {
  bytesText,
  firstFixOf,
  listRowStatusOf,
  listStatusOf,
  questionOf,
  rowNoticeOf,
  type Status,
  statusOf,
  statusText,
  troubleFixes,
  troubleStatus,
  type Tone,
  untilApart,
  waitOf,
} from "@arroxy/client/status";

/**
 * Whether the task waits on a hold only the person can lift, which offers fixes: the details
 * say what to do in a card of their own, where Arroxy's own holds leave the pane to the work
 * they wait on.
 */
export const holdAsks = (t: Task): boolean => {
  const w = waitOf(t);
  return w?._tag === "held" && statusOf(t, "pane").tone === "person" && w.hold.actions.length > 0;
};

/** A section of Downloads, which the core gives each task it shows. */
export type Section = typeof TaskSection.strict.Type;
/**
 * The sections of what is still to come, in their display order, the
 * contract's; what is in `done` is the finished part, grouped by day.
 */
export const sections: ReadonlyArray<Section> = TaskSection.strict.literals.filter(
  (g) => g !== "done",
);
/**
 * The state of an ended download's files when the core finds them not where
 * it recorded them, such as `not_found`, `offline` or `deleted`; none while
 * they are there.
 */
export const filesGone = (t: Task): string | undefined => {
  const at = t.result?.state;
  return at === "present" ? undefined : at;
};
/** An input as it reads: a link, a search's words, a file's path, a result's id, or a newer core's own message for a kind this client doesn't know. */
export const inputText = (i: Add["spec"]["inputs"][number] | Task["input"]): string =>
  i._tag === "link"
    ? i.url
    : i._tag === "search"
      ? i.words
      : i._tag === "file"
        ? i.path
        : i._tag === "result"
          ? i.id
          : (i.message ?? i.tag);
/** The title a row shows: the core's name for the download. */
export const titleOf = (t: Task) => t.name;
/** Whether its site gave it a title, which names it; an empty one is none, as for the core's name. */
export const hasTitle = (t: Task) => (t.summary?.title ?? "") !== "";
/** The list a video's link names beside it, with its size and how many of it the person has; a Mix's title says Mix already. */
export const inListText = (t: TFunction, task: Task | undefined) => {
  const list = task?.summary?.list;
  const total = list?.total;
  return t(list?.kind === "mix" ? "add.card.inMix" : "add.card.inList", {
    kind: list?.kind ?? "playlist",
    title: task?.summary?.title ?? "",
    hasTotal: total === undefined ? "no" : "yes",
    total: total ?? 0,
    word: list?.entryWord ?? "videos",
    had: list?.had ?? 0,
    all: total !== undefined && total > 0 && (list?.had ?? 0) >= total ? "yes" : "no",
  });
};
/** Who made it, or where a link's own file is from (`channelOf`). */
export const byOf = (t: Task) =>
  t.summary && channelOf({ ...t.summary, file: t.summary.sort !== undefined });

// A step's kind, a pass, a step's state, an output or an output's state a
// newer core adds, which this client's catalog has no words for, reads as
// one of its kind in general, never as its key.

/**
 * A step's words: its kind's, or for a pass, what it does, and for one
 * converting the picture, the codec it makes and the file it puts the
 * picture and sound into, as the core names them.
 */
export const stepText = (
  t: TFunction,
  s: {
    readonly kind: string;
    readonly op?: string | undefined;
    readonly to?: string | undefined;
    readonly into?: string | undefined;
    readonly outputs?: ReadonlyArray<string> | undefined;
    readonly part?: string | undefined;
  },
) => {
  if (s.kind !== "pass") return t(`step.${s.kind}`, { defaultValue: t("step.unknown") });
  if (s.op === "convert_picture" && s.to) {
    const to = codecWords(t, "video", s.to);
    return s.into
      ? t("step.convertPictureInto", {
          to,
          into: t(`code.choice.container.video.${s.into}`, { defaultValue: s.into }),
        })
      : t("step.convertPictureTo", { to });
  }
  // One of Media's files of their own: the step is named by the file it makes.
  const own = s.op === undefined ? ownOutputOf(s) : undefined;
  if (own !== undefined) return t(`step.output.${own}`);
  return t(`step.pass.${s.op ?? "other"}`, { defaultValue: t("step.pass.other") });
};
const ownOutputs = [
  "subtitles",
  "thumbnail",
  "transcript",
  "description",
  "metadata",
  "lyrics",
  "list_files",
];
// The key of the words for a pass that makes one file of its own: a list's
// two files read apart by their part, and a subtitles-only task's tracks,
// whose output is its media, by theirs.
const ownOutputOf = (s: {
  readonly outputs?: ReadonlyArray<string> | undefined;
  readonly part?: string | undefined;
}) => {
  const output = s.outputs?.length === 1 ? s.outputs[0] : undefined;
  if (output === "media") return s.part?.startsWith("subtitle:") ? "subtitles" : undefined;
  if (output === "list_files")
    return s.part === "nfo" ? "list_nfo" : s.part === "image" ? "list_image" : "list_files";
  return output !== undefined && ownOutputs.includes(output) ? output : undefined;
};

/**
 * How long a conversion ran, short: "45 s", "3 min 10 s", "41 min", "2 h 5 min".
 * Seconds ride along only under ten minutes.
 */
export const tookText = (t: TFunction, ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  if (h > 0) return t("details.took.hours", { h, m });
  if (m === 0) return t("details.took.seconds", { s: sec });
  return m < 10 && sec > 0
    ? t("details.took.minutesSeconds", { m, s: sec })
    : t("details.took.minutes", { m });
};

/** A point in a picture, in seconds from its start, as a player's clock shows it: 12:04, or 1:02:09. */
const clockText = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const sec = String(seconds % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

/**
 * A running download's status for its row, in parts, so that where the row is
 * narrow its sizes, which the bar shows too, give way before the time left
 * does; undefined for a status with no speed, which is said whole.
 */
export const fetchParts = (
  x: Words,
  s: Status,
): { readonly sizes: Status; readonly left?: string; readonly speed: string } | undefined => {
  const { rate, left: until, ...sizes } = s.values ?? {};
  if (typeof rate !== "number") return undefined;
  // Nothing once that time has come, as of a download that stalled.
  const left = typeof until === "string" ? x.left(until) : undefined;
  return {
    sizes: {
      ...s,
      key: "total" in sizes ? "status.fetchingNoRate" : "status.fetchingSoFarNoRate",
      values: sizes,
    },
    ...(left === undefined ? {} : { left: x.t("code.status.timeLeft", { left }) }),
    speed: x.t("queue.speed", { speed: x.bytes(rate) }),
  };
};

/**
 * A step's line under its words: how far a running pass is, or a running
 * download that counts no bytes, else its state; a download's bytes; for a
 * conversion, whether HDR was made SDR, where it ran and for how long, the
 * sizes before and after, and that the graphics card failed; where a failed
 * conversion stopped; and a running step's time left. `failure`: the task's,
 * which says where a failed conversion stopped.
 */
export const stepLine = (
  x: Words,
  s: Pick<
    Task["steps"][number],
    "kind" | "state" | "progress" | "encoder" | "converted" | "secondRun"
  >,
  failure?: { readonly code: string; readonly params?: unknown },
): ReadonlyArray<string> => {
  const p = s.progress;
  const running = s.state === "running";
  const c = s.converted;
  const stopped =
    s.state === "failed" && s.kind === "pass" && failure?.code === "conversion_failed"
      ? (failure.params as { readonly tool?: string; readonly at?: number } | undefined)
      : undefined;
  const where = s.encoder ? encoderText(x.t, s.encoder) : undefined;
  const took = c?.took === undefined ? undefined : tookText(x.t, c.took);
  return [
    running && p?.total && (s.kind === "pass" || (s.kind === "fetch" && !inBytes(p)))
      ? x.percent(Math.min(1, (p.done ?? 0) / p.total))
      : stepStateText(x.t, s.state),
    ...(p?.total && s.kind === "fetch" && inBytes(p)
      ? [
          x.t("details.bytesOf", {
            done: x.bytes(p.done ?? 0),
            total: bytesText(x, p.total, p.estimate === true),
          }),
        ]
      : []),
    ...(running && s.secondRun ? [x.t("code.status.secondRun")] : []),
    ...(c?.sdr ? [x.t("details.madeSdr")] : []),
    ...(where === undefined
      ? took === undefined
        ? []
        : [took]
      : [took === undefined ? where : x.t("details.whereTook", { where, took })]),
    ...(c !== undefined && c.before !== c.after
      ? [x.t("details.sizes", { before: x.bytes(c.before), after: x.bytes(c.after) })]
      : []),
    ...(c?.fellBack ? [x.t("details.fellBack")] : []),
    ...(stopped === undefined
      ? []
      : [
          stopped.at === undefined
            ? x.t("details.conversionStopped", { tool: stopped.tool ?? "" })
            : x.t("details.conversionStoppedAt", {
                tool: stopped.tool ?? "",
                at: clockText(stopped.at),
              }),
        ]),
    ...(running && p?.eta && x.left(p.eta) !== undefined
      ? [x.t("code.status.timeLeft", { left: x.left(p.eta) })]
      : []),
  ];
};

/** Where a step converting the picture runs, in words: the processor or the graphics card, and its encoder. */
export const encoderText = (t: TFunction, e: { readonly on: string; readonly name: string }) =>
  t(`details.encoder.${e.on === "gpu" ? "gpu" : "cpu"}`, { name: e.name });

/** A step's state in words. */
export const stepStateText = (t: TFunction, state: string) =>
  t(`stepState.${state}`, { defaultValue: t("stepState.unknown") });

/**
 * An output's words, with the language it is in, named. A main output in a
 * language is a subtitles-only download's track, so it reads as subtitles.
 */
export const outputText = (t: TFunction, output: string, language: string) =>
  t(`output.${output === "media" && language !== "" ? "subtitles" : output}`, {
    language,
    defaultValue: t("output.unknown"),
  });

/** An extra's own name, as one of several in a menu: subtitles in all their languages, with none named. */
export const extraNameText = (t: TFunction, output: string) =>
  output === "subtitles" ? t("output.allSubtitles") : outputText(t, output, "");

/** An output's state in words. */
export const outputStateText = (t: TFunction, state: string) =>
  t(`details.output.${state}`, { defaultValue: t("details.output.unknown") });

/**
 * Whether `a`, on `t`'s record, reaches only the downloads of its list: an
 * ended task has nothing of its own left to pause, resume, cancel, slow down or
 * save to another folder.
 */
export const overDownloads = (t: Task, a: Action) =>
  "ended" in t.state &&
  ["pause", "resume", "cancel", "limit_speed", "change_folder"].includes(a.code);

/** What `key` is set to for a download, unless it is known not to act on what the download makes. */
export const chosen = (t: Task, key: "quality.height" | "container.audio" | "folder") => {
  const r = rowChoice(t, key);
  return r === undefined || r.inactive !== undefined ? undefined : r.value;
};

/** Whether a person picked the very formats it takes. */
export const exact = (t: Task) => {
  const formats = rowChoice(t, "quality.formats")?.value;
  return typeof formats === "object" && formats !== null;
};

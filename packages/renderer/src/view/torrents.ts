// What the Torrents page says of a torrent: the group it stands in, its icon, its
// words and how far it is.  The record says how it stands; nothing here decides it.
import {
  CheckCircle2,
  CircleAlert,
  Clock,
  Download,
  FolderInput,
  Hand,
  type LucideIcon,
  Pause,
  Search,
  SearchCheck,
  Upload,
  X,
} from "lucide-react";
import type { useText } from "@/i18n";
import type { Action, Torrent } from "@/store";
import { folderNames } from "./torrentFilters";

/** What happens once a torrent is downloaded (contract, `TorrentSharing`). */
export type Sharing =
  | { readonly _tag: "share_back"; readonly ratio?: number; readonly hours?: number }
  | { readonly _tag: "share_ever" }
  | { readonly _tag: "share_none" };
/** What Arroxy ships, for a rule whose numbers the person never changed. */
export const SHARE_BACK: Sharing = { _tag: "share_back", ratio: 1, hours: 24 };

/** What becomes of `t`: its own rule, else its category's, else `usual`. */
export const ruleOf = (t: Torrent, usual: Sharing): Sharing =>
  ((t.spec.sharing ?? t.category?.sharing) as Sharing | undefined) ?? usual;

/** The chips over the list. */
export type Chip = "all" | "need" | "going" | "share" | "done";
/** The groups it is in, but for those that ended, which stand by day. */
export const groups = ["need", "down", "line", "paused", "share"] as const;
export type Group = (typeof groups)[number] | "done";

/** The group `t` stands in. */
export const groupOf = (t: Torrent): Group => {
  switch (t.state) {
    case "needs_you":
    case "choosing":
      return "need";
    case "paused":
      return "paused";
    case "ended":
      return "done";
    case "sharing":
      return "share";
    case "waiting":
      return t.finished === undefined ? "line" : "share";
    default:
      return t.ended !== undefined ? "done" : t.finished === undefined ? "down" : "share";
  }
};
export const chipOf = (t: Torrent): Exclude<Chip, "all"> => {
  const g = groupOf(t);
  return g === "need" || g === "share" || g === "done" ? g : "going";
};
/** When it came to rest, for one that ended. */
export const endedAt = (t: Torrent): string => t.ended?.at ?? t.finished ?? t.added;

/** What there is to download of it, in bytes; none until its files are known. */
export const wholeOf = (t: Torrent): number | undefined => t.wanted ?? t.size;
const ratioOf = (part: number, whole: number | undefined) =>
  whole === undefined ? undefined : whole === 0 ? 1 : Math.min(1, part / whole);

export type Says = {
  readonly icon: LucideIcon;
  readonly tone: "blue" | "grey" | "amber" | "red";
  readonly words: string;
  /** What else there is to say, the first first: what has no room gives way whole. */
  readonly also: ReadonlyArray<string>;
  /** How far it is, 0 to 1. */
  readonly ratio?: number | undefined;
  /** In place of `words` where speeds and sizes have columns of their own. */
  readonly short?: string | undefined;
};
type Words = Pick<
  ReturnType<typeof useText>,
  "t" | "bytes" | "hours" | "left" | "time" | "percent" | "due"
>;

/** How `t` stands, in words; `usual`: what becomes of one that has no rule of its own or its category's. */
export const saysOf = (x: Words, t: Torrent, usual: Sharing, now: number): Says => {
  const says = standsSo(x, t, usual, now);
  // It goes on where it was, whatever keeps its files from moving.
  const move = moveOf(x, t);
  return move === undefined ? says : { ...says, also: [move, ...says.also] };
};
const moveOf = (x: Words, t: Torrent): string | undefined => {
  if (t.state === "moving" || t.state === "removing") return undefined;
  const needs = t.needs?.of === "move" ? t.needs : undefined;
  if (t.needs?.of === "rename")
    return x.t("torrents.notRenamed", { why: x.t(`code.value.TorrentNeed.${t.needs.code}`) });
  if (t.movingTo === undefined)
    return needs && x.t("torrents.notMoved", { why: x.t(`code.value.TorrentNeed.${needs.code}`) });
  const folder = folderNames([t.movingTo]).get(t.movingTo)!;
  return needs?.code === "full"
    ? x.t("torrents.moves.full", { folder, size: x.bytes(needs.bytes ?? 0) })
    : needs?.code === "offline"
      ? x.t("torrents.moves.offline", { folder })
      : x.t("torrents.moves.next", { folder });
};
const standsSo = (x: Words, t: Torrent, usual: Sharing, now: number): Says => {
  const whole = wholeOf(t);
  const ratio = ratioOf(t.done, whole);
  const speed = (n: number) => x.t("queue.speed", { speed: x.bytes(n) });
  const size = whole === undefined ? [] : [x.bytes(whole)];
  const soFar =
    whole === undefined
      ? []
      : t.done === 0
        ? size
        : [x.t("torrents.of", { done: x.bytes(t.done), size: x.bytes(whole) })];
  const need = t.needs && x.t(`code.value.TorrentNeed.${t.needs.code}`);
  const sent = x.t("torrents.gaveBack", { size: x.bytes(t.sent) });
  const room =
    t.needs?.bytes === undefined
      ? []
      : [x.t("torrents.moreRoom", { size: x.bytes(t.needs.bytes) })];
  const connected = (t.now?.seeds ?? 0) + (t.now?.peers ?? 0);
  switch (t.state) {
    case "needs_you":
      return {
        icon: t.needs?.code === "terms" ? Hand : CircleAlert,
        tone: t.needs?.code === "terms" ? "amber" : "red",
        words: need ?? x.t("torrents.needsYou"),
        also: [...room, ...soFar],
        ratio: t.finished === undefined ? ratio : undefined,
      };
    case "choosing":
      return { icon: Hand, tone: "amber", words: x.t("torrents.choose"), also: size };
    case "finding":
      return {
        icon: Search,
        tone: "blue",
        words: x.t("torrents.finding"),
        also: [x.t("torrents.findingHint")],
      };
    case "waiting":
      return {
        icon: Clock,
        tone: "grey",
        words: x.t(t.finished === undefined ? "torrents.inLine" : "torrents.inLineToShare"),
        also: size,
      };
    case "checking":
    case "moving": {
      const through = t.through === undefined ? undefined : ratioOf(t.through, t.size);
      return {
        icon: t.state === "checking" ? SearchCheck : FolderInput,
        tone: "grey",
        words: x.t(`torrents.${t.state}`),
        also: through === undefined ? [] : [x.percent(through)],
        ratio: through,
        short: x.t(`torrents.${t.state}`),
      };
    }
    case "retrying":
      return {
        icon: t.needs?.code === "full" ? CircleAlert : Clock,
        // It goes on by itself, but only the person makes room.
        tone: t.needs?.code === "full" ? "amber" : "grey",
        words: need ?? x.t("torrents.tryingAgain"),
        also: [
          ...room,
          ...(t.needs?.until === undefined
            ? []
            : [x.t("torrents.triesAgain", { due: x.due(t.needs.until) })]),
          ...soFar,
        ],
        ratio: t.finished === undefined ? ratio : undefined,
      };
    case "removing":
      return { icon: X, tone: "grey", words: x.t("torrents.removing"), also: need ? [need] : [] };
    case "paused":
      return {
        icon: Pause,
        tone: "grey",
        words: x.t("torrents.paused"),
        // What held it up before holds it up again once it goes on.
        also: [
          ...(need !== undefined && t.needs?.of === undefined ? [need] : []),
          ...(t.finished === undefined ? soFar : [sent]),
        ],
        ratio: t.finished === undefined ? ratio : undefined,
      };
    case "sharing": {
      const rule = ruleOf(t, usual);
      const up = t.now?.up ?? 0;
      const goes =
        up > 0
          ? x.t("torrents.sendsTo", { speed: speed(up), count: connected })
          : x.t(connected > 0 ? "torrents.nobodyNeeds" : "torrents.nobodyConnected");
      if (rule._tag !== "share_back" || (rule.ratio === undefined && rule.hours === undefined))
        return {
          icon: Upload,
          tone: "blue",
          words: x.t("torrents.sharingEver"),
          also: [sent, goes],
        };
      const goal =
        rule.ratio === undefined ? undefined : rule.ratio * Math.max(t.received, whole ?? 0);
      const left =
        rule.hours === undefined ? undefined : x.hours(rule.hours * 3_600_000 - (t.sharedFor ?? 0));
      return {
        icon: Upload,
        tone: "blue",
        words:
          left === undefined
            ? x.t("torrents.sharing")
            : x.t("torrents.sharingAtMost", { time: left }),
        also: [
          goal === undefined
            ? sent
            : x.t("torrents.gaveBackOf", { sent: x.bytes(t.sent), goal: x.bytes(goal) }),
          goes,
        ],
        ratio: goal === undefined ? undefined : ratioOf(t.sent, goal),
      };
    }
    case "ended":
      return {
        icon: CheckCircle2,
        tone: "grey",
        words: x.t("torrents.finished", { time: x.time(endedAt(t)) }),
        also: [
          ...size,
          t.sent > 0
            ? sent
            : x.t((t.sharedFor ?? 0) > 0 ? "torrents.nobodyAsked" : "torrents.notShared"),
        ],
      };
    default: {
      const down = t.now?.down ?? 0;
      // Among those connected nobody has the rest, which no wait here can change.
      if (down === 0 && connected > 0 && t.now?.copies !== undefined && t.now.copies < 1)
        return {
          icon: Clock,
          tone: "grey",
          words: x.t("torrents.nobodyHas"),
          also: [x.t("torrents.goesOn"), ...soFar],
          ratio,
        };
      if (connected === 0 && down === 0)
        return { icon: Search, tone: "blue", words: x.t("torrents.looking"), also: soFar, ratio };
      const rest = leftOf(t);
      const left =
        rest === undefined ? undefined : x.left(new Date(now + rest * 1000).toISOString());
      return {
        icon: Download,
        tone: "blue",
        words: soFar[0] ?? x.t("torrents.looking"),
        also: [
          ...(left === undefined ? [] : [x.t("torrents.left", { time: left })]),
          ...(down > 0 ? [speed(down)] : []),
          // A website may send it where no peer does.
          connected === 0 ? x.t("torrents.fromWeb") : x.t("torrents.from", { count: connected }),
        ],
        ratio,
        short: ratio === undefined ? undefined : x.percent(ratio),
      };
    }
  }
};

/** How long the rest of it takes at the speed it has now, in seconds; none while nothing comes. */
export const leftOf = (t: Torrent): number | undefined => {
  const [whole, down] = [wholeOf(t), t.now?.down ?? 0];
  return down > 0 && whole !== undefined && whole > t.done ? (whole - t.done) / down : undefined;
};

/** What a row shows as a button of its own, the first that the core offers. */
const quick = ["pause", "resume", "stop_sharing"] as const;
/** What is pressed most on `t` as it stands: what it needs of the person, in words, or a quick one. */
export const mainOf = (
  t: Torrent,
):
  | { readonly choose: true }
  | { readonly mend: Action }
  | { readonly quick: (typeof quick)[number] }
  | undefined => {
  if (t.state === "choosing") return { choose: true };
  const mend =
    groupOf(t) === "need"
      ? (offered(t, "mend_torrent") ?? offered(t, "resume") ?? offered(t, "remove"))
      : undefined;
  if (mend !== undefined) return { mend };
  // A shared one is stopped more often than it is paused.
  const code = quick.find(
    (c) => !(c === "pause" && t.state === "sharing") && offered(t, c) !== undefined,
  );
  return code && { quick: code };
};

export const offered = (t: Torrent, code: string): Action | undefined =>
  (t.actions as ReadonlyArray<Action>).find((a) => a.code === code);
type Batch = ReadonlyArray<{ readonly ref: unknown }>;
/**
 * What the core offers under `code` on each of `ts`, as one action, each with what the
 * person fills in of its own; none where it offers it on none of them.
 */
export const offeredOn = (
  ts: ReadonlyArray<Torrent>,
  code: string,
): { readonly action: Action; readonly count: number } | undefined => {
  const each = ts.flatMap((t) => offered(t, code) ?? []);
  const [first] = each;
  if (first === undefined) return undefined;
  const batch = each.flatMap((a) => (a.call as unknown as { readonly batch: Batch }).batch);
  // Each call is of one torrent.
  const slots = each.flatMap((a, n) =>
    (a.slots ?? []).map((s) => ({ ...s, at: s.at.map((k, i) => (i === 1 ? n : k)) })),
  );
  return {
    action: {
      ...first,
      ...(slots.length === 0 ? {} : { slots }),
      call: { ...(first.call as object), batch },
    } as unknown as Action,
    count: each.length,
  };
};

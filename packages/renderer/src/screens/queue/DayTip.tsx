// The day's tip, in a box above the downloads: what it tells of, Show me,
// which opens its feature on the page What Arroxy can do, and Got it.  The
// core decides which tip is due (its `tip` notice on the queue's record);
// this decides when it may appear.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TipId } from "@arroxy/contract/features";
import { Mascot } from "@/components/mascot";
import { column } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { ofHotkey, usableHotkey } from "@/commands/keys";
import { keysText } from "@/components/shortcut";
import { cn } from "@/lib/utils";
import { heldFor, useHotkeyReading } from "@/screens/settings/ThisComputer";
import { type Action, useStore } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { readHinted } from "@/view/tableColumns";

type Tip = typeof TipId.strict.Type;
type Due = { readonly id: Tip; readonly fresh: boolean; readonly actions: ReadonlyArray<Action> };

/** The tip of the queue's record, if one is due now. */
const useDue = (): Due | undefined => {
  const n = useStore().queue.notices.find((n) => n.code === "tip");
  if (n === undefined) return undefined;
  const { tip, fresh } = n.params as { readonly tip: Tip; readonly fresh: boolean };
  return { id: tip, fresh, actions: n.actions };
};

/** Told only where Arroxy's own window is: a browser has no Explore, no shortcut for every app and no Sleep when done. */
const inApp: ReadonlySet<Tip> = new Set(["explore", "shortcut", "sleep"]);

/** For how long rows still settle as Downloads opens, in ms: a tip may push them down only until then. */
const SETTLING = 1_000;

/** The tip this window told of last, and the day. */
let told: { readonly id: Tip; readonly day: string } | undefined;
const today = () => new Date().toDateString();

/**
 * The tip that shows, decided as Downloads opens and again as a window that
 * was out of sight comes back.  One that comes due meanwhile waits for that,
 * so the rows never move under the pointer, and the one that shows stays
 * until it is answered.  One this window can never show it ends, or the core
 * would hold every later tip behind it.  `table`: whether the downloads stand
 * in it, what puts them there, undefined where there is no room for it, and
 * whether any row shows; undefined itself until the room is known.
 */
export function useDayTip(
  table:
    | {
        readonly on: boolean;
        readonly take: (() => void) | undefined;
        readonly rows: boolean;
      }
    | undefined,
) {
  const s = useStore();
  const act = useAct();
  const due = useDue();
  const { hotkeyOn, hotkey } = s.prefs;
  const reading = useHotkeyReading(s.shell);
  const [shown, setShown] = useState<Due>();
  const [, look] = useState(0);
  const decided = useRef(false);
  const rowsSince = useRef<number>(undefined);
  // `not_now`: it may fit another time.  `unknown`: what decides it is still being read.
  const fitOf = ({ id, fresh }: Due): "fits" | "never" | "not_now" | "unknown" => {
    if (inApp.has(id) && s.shell === undefined) return "never";
    // Who tried the table, or answered the older line about it, needs no tip on it.
    if (id === "table" && (table?.on === true || readHinted())) return "never";
    if (id === "table" && table?.take === undefined) return "not_now";
    if (id === "shortcut" && reading.state?._tag === "unavailable") return "never";
    if (id === "shortcut" && reading.state === undefined)
      return reading.failed ? "not_now" : "unknown";
    if (id === "sleep" && s.queue.whenDoneUnavailable !== undefined) return "not_now";
    // Yesterday's, which the core hasn't taken back yet, as on a computer that just woke.
    if (!fresh && told?.id === id && told.day !== today()) return "not_now";
    // A line at the top that only this device's record has, which the core can't see.
    if (s.device?.notices?.some((n) => n.code === "device_profile_removed")) return "not_now";
    return "fits";
  };
  const fit = due && fitOf(due);
  // Until the counts are in, the record says of no tip.
  const ready = table !== undefined && s.queue.sections.length > 0 && fit !== "unknown";
  // Before the rows are drawn, so they are drawn once, in their place.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- any draw may bring what it waits for, and `decided` lets it set the tip only once
  useLayoutEffect(() => {
    if (decided.current || document.hidden) return;
    if (table?.rows) rowsSince.current ??= performance.now();
    if (!ready) return;
    decided.current = true;
    const late = performance.now() - (rowsSince.current ?? Infinity) > SETTLING;
    if (due === undefined || fit !== "fits" || late) return setShown(undefined);
    setShown(due);
    const day = today();
    if (told?.id === due.id && told.day === day) return;
    told = { id: due.id, day };
    // A person can see it now, which spends its day.  Lost, it shows on another.
    s.edit([{ ref: { _tag: "queue" }, patch: { tipShown: due.id } }]).catch(() => {
      told = undefined;
    });
  });
  useEffect(() => {
    const back = () => {
      if (document.hidden) return;
      decided.current = false;
      rowsSince.current = undefined;
      look((n) => n + 1);
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  const ended = useRef<Tip>(undefined);
  useEffect(() => {
    const gotIt = due?.actions.find((a) => a.code === "got_it");
    if (fit !== "never" || gotIt === undefined || ended.current === due?.id) return;
    ended.current = due?.id;
    void act(gotIt);
  });
  if (shown === undefined || (shown.id === "table" && (table?.on || !table?.take)))
    return undefined;
  const held = heldFor(reading.state, hotkey);
  return {
    ...shown,
    end: (a: Action) => {
      setShown(undefined);
      void act(a);
    },
    // In the table, its tip is answered by itself.
    toTable: table?.take,
    /** The shortcut's keys, where they work now. */
    keys:
      hotkeyOn && hotkey !== undefined && usableHotkey(hotkey) && held?._tag === "registered"
        ? keysText(ofHotkey(hotkey))
        : undefined,
  };
}

/** The box took its button with it: the keyboard goes on in the rows under it. */
const toRows = () =>
  requestAnimationFrame(() => {
    if (document.activeElement === document.body)
      document.querySelector<HTMLElement>('[role=row][data-key][tabindex="0"]')?.focus();
  });

/** The box, for what `useDayTip` shows. */
export function DayTip({ of: tip }: { of: NonNullable<ReturnType<typeof useDayTip>> }) {
  const x = useText();
  const label = useActionText();
  const { keys } = tip;
  const showMe = tip.actions.find((a) => a.code === "show_tip");
  const gotIt = tip.actions.find((a) => a.code === "got_it");
  return (
    <aside aria-label={x.t("tip.label")} className={cn("@container/tip pb-3", column)}>
      <div className="flex items-center gap-3 rounded-lg bg-update px-3 py-2.5 text-sm @max-lg/tip:flex-wrap">
        <Mascot pose="choosing" className="h-12 @max-lg/tip:h-10" />
        <p className="min-w-0 flex-1 text-pretty @max-lg/tip:basis-[70%]">
          {tip.fresh ? <Badge className="me-1.5">{x.t("tip.new")}</Badge> : null}
          <span className="font-medium">{x.t(`tip.${tip.id}.lead`)}</span>{" "}
          {tip.id === "shortcut" && keys === undefined
            ? x.t("tip.shortcut.off")
            : x.t(`tip.${tip.id}.text`, { keys })}
        </p>
        <div className="flex shrink-0 items-center gap-1.5 @max-lg/tip:w-full @max-lg/tip:justify-end">
          {tip.id === "table" ? (
            <Button
              size="xs"
              onClick={() => {
                tip.toTable?.();
                toRows();
              }}
            >
              {x.t("tip.table.try")}
            </Button>
          ) : showMe ? (
            <Button size="xs" onClick={() => tip.end(showMe)}>
              {label(showMe)}
            </Button>
          ) : null}
          {gotIt ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                tip.end(gotIt);
                toRows();
              }}
            >
              {label(gotIt)}
            </Button>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

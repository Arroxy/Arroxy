// The day's tip, in a box above the downloads or on the control it is of: what it tells of, Show me,
// which opens its feature on the page What Arroxy can do, and Got it.  The
// core decides which tip is due (its `tip` notice on the queue's record);
// this decides when it may appear.
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TipId } from "@arroxy/contract/features";
import { Mascot } from "@/components/mascot";
import { column } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverArrow, PopoverContent } from "@/components/ui/popover";
import { useText } from "@/i18n";
import { ofHotkey, usableHotkey } from "@/commands/keys";
import { keysText } from "@/components/shortcut";
import { cn } from "@/lib/utils";
import { heldFor, useHotkeyReading } from "@/screens/settings/ThisComputer";
import { type Action, useStore } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { controlOf } from "@/view/tipControl";
import { keepAway, readAway, readHinted, readLineSeen, type View } from "@/view/tableColumns";

type Tip = typeof TipId.strict.Type;
type Due = { readonly id: Tip; readonly fresh: boolean; readonly actions: ReadonlyArray<Action> };

/** The tip of the queue's record, if one is due now. */
const useDue = (): Due | undefined => {
  const n = useStore().queue.notices.find((n) => n.code === "tip");
  if (n === undefined) return undefined;
  const { tip, fresh } = n.params as { readonly tip: Tip; readonly fresh: boolean };
  return { id: tip, fresh, actions: n.actions };
};

type ViewTip = Exclude<View, "cards">;
/** Whether the tip is of another view of Downloads, which its button turns on. */
const isViewTip = (id: Tip): id is ViewTip => id === "line" || id === "table";

/** Told only where Arroxy's own window is: a browser has no Explore, no shortcut for every app and no Sleep when done, and may be on another computer than the one the extension reaches. */
const inApp: ReadonlySet<Tip> = new Set(["explore", "extension", "shortcut", "sleep"]);

const tried = { line: readLineSeen, table: readHinted } as const;

/** Those whose words say less where the bubble's arrow shows the control they are of. */
const shorter = ["sound", "several_links", "start_time", "agent", "sleep", "extension"] as const;
const isShorter = (id: Tip): id is (typeof shorter)[number] =>
  (shorter as ReadonlyArray<Tip>).includes(id);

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
 * would hold every later tip behind it.  `views`: the
 * view picked, what turns each other one on, undefined where there is no room
 * for it, and whether any row shows; undefined itself until the room is known.
 */
export function useDayTip(
  views:
    | {
        readonly view: View;
        readonly take: { readonly [V in ViewTip]: (() => void) | undefined };
        readonly rows: boolean;
      }
    | undefined,
) {
  const s = useStore();
  const act = useAct();
  const due = useDue();
  const { hotkeyOn, hotkey } = s.prefs;
  const reading = useHotkeyReading(s.shell);
  const [shown, setShown] = useState<Due & { readonly hangs: boolean }>();
  const [, look] = useState(0);
  const decided = useRef(false);
  const rowsSince = useRef<number>(undefined);
  // `not_now`: it may fit another time.  `unknown`: what decides it is still being read.
  const fitOf = ({ id, fresh }: Due): "fits" | "never" | "not_now" | "unknown" => {
    if (inApp.has(id) && s.shell === undefined) return "never";
    // Who tried a view, or answered the older line about the table, needs no tip on it.
    if (isViewTip(id) && (views?.view === id || tried[id]())) return "never";
    if (isViewTip(id) && views?.take[id] === undefined) return "not_now";
    if (id === "shortcut" && reading.state?._tag === "unavailable") return "never";
    if (id === "shortcut" && reading.state === undefined)
      return reading.failed ? "not_now" : "unknown";
    if (id === "sleep" && s.queue.whenDoneUnavailable !== undefined) return "not_now";
    if (readAway(id, today())) return "not_now";
    // Yesterday's, which the core hasn't taken back yet, as on a computer that just woke.
    if (!fresh && told?.id === id && told.day !== today()) return "not_now";
    // A line at the top that only this device's record has, which the core can't see.
    if (s.device?.notices?.some((n) => n.code === "device_profile_removed")) return "not_now";
    return "fits";
  };
  const fit = due && fitOf(due);
  // Until the counts are in, the record says of no tip.
  const ready = views !== undefined && s.queue.sections.length > 0 && fit !== "unknown";
  // Before the rows are drawn, so they are drawn once, in their place.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- any draw may bring what it waits for, and `decided` lets it set the tip only once
  useLayoutEffect(() => {
    if (decided.current || document.hidden) return;
    if (views?.rows) rowsSince.current ??= performance.now();
    if (!ready) return;
    decided.current = true;
    const late = performance.now() - (rowsSince.current ?? Infinity) > SETTLING;
    if (due === undefined || fit !== "fits" || late) return setShown(undefined);
    // Told once, so a control that comes into sight later turns no box into a bubble.
    setShown({ ...due, hangs: controlOf(due.id) !== undefined });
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
  const turnOn = shown && isViewTip(shown.id) ? views?.take[shown.id] : undefined;
  if (shown === undefined || (isViewTip(shown.id) && (views?.view === shown.id || !turnOn)))
    return undefined;
  const held = heldFor(reading.state, hotkey);
  return {
    ...shown,
    end: (a: Action) => {
      setShown(undefined);
      void act(a);
    },
    /** Away for the day, unanswered: a press beside its bubble, or Escape. A New one comes back another day. */
    later: () => {
      keepAway(shown.id, today());
      setShown(undefined);
    },
    /** Its control went away, which is no answer: it may come back as Downloads next opens. */
    gone: () => setShown(undefined),
    /** Turns on the view the tip is of, which answers it by itself. */
    turnOn,
    /** The shortcut's keys, where they work now. */
    keys:
      hotkeyOn && hotkey !== undefined && usableHotkey(hotkey) && held?._tag === "registered"
        ? keysText(ofHotkey(hotkey))
        : undefined,
  };
}

const firstRow = () =>
  document.querySelector<HTMLElement>('[role=row][data-key][tabindex="0"], [data-line-row]');
/** The tip took the button that had the keyboard with it: the keyboard goes on in the rows, or with none on `control`. */
const toRows = (control?: HTMLElement) =>
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) (firstRow() ?? control)?.focus();
  });
/**
 * Tab from a bubble's last button goes on in the rows, as from the box: a
 * popover hands it to what follows its trigger, and this one has none.
 */
const tabToRows = (e: KeyboardEvent<HTMLElement>) => {
  const row = firstRow();
  if (e.key !== "Tab" || e.shiftKey || row === null) return;
  if ([...e.currentTarget.querySelectorAll("button")].at(-1) !== e.target) return;
  e.preventDefault();
  row.focus();
};

/**
 * What `useDayTip` shows.  A tip of one control in sight hangs on it as a
 * bubble; one of anything else, or whose control is out of sight, is a box
 * over the downloads (DESIGN.md, Layout).
 */
export function DayTip({ of: tip }: { of: NonNullable<ReturnType<typeof useDayTip>> }) {
  const x = useText();
  const label = useActionText();
  const { keys } = tip;
  const showMe = tip.actions.find((a) => a.code === "show_tip");
  const gotIt = tip.actions.find((a) => a.code === "got_it");
  const { hangs, later, gone } = tip;
  const [control, setControl] = useState<HTMLElement>();
  // The control may be drawn anew, as the add panel's are once a link is in.  Marked here, past
  // React, so that neither it nor what draws it has to know of the tip.
  useLayoutEffect(() => {
    if (!hangs) return;
    let at: HTMLElement | undefined;
    const point = () => {
      if (at?.isConnected) return;
      at = controlOf(tip.id);
      at?.setAttribute("data-points", "");
      setControl(at);
    };
    point();
    const drawn = new MutationObserver(() => {
      point();
      if (at === undefined) gone();
    });
    drawn.observe(document.body, { childList: true, subtree: true });
    return () => {
      drawn.disconnect();
      at?.removeAttribute("data-points");
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `gone` only sets state, the same at any draw
  }, [hangs, tip.id]);
  const words = (
    <>
      {tip.fresh ? <Badge className="me-1.5">{x.t("tip.new")}</Badge> : null}
      <span className="font-medium">{x.t(`tip.${tip.id}.lead`)}</span>{" "}
      {tip.id === "shortcut" && keys === undefined
        ? x.t("tip.shortcut.off")
        : hangs && isShorter(tip.id)
          ? x.t(`tip.${tip.id}.here`)
          : x.t(`tip.${tip.id}.text`, { keys })}
    </>
  );
  const buttons = (
    <>
      {isViewTip(tip.id) ? (
        <Button
          size="xs"
          onClick={() => {
            tip.turnOn?.();
            toRows();
          }}
        >
          {x.t(`tip.${tip.id}.try`)}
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
            toRows(control);
          }}
        >
          {label(gotIt)}
        </Button>
      ) : null}
    </>
  );
  if (hangs)
    return control === undefined ? null : (
      <Popover
        open
        onOpenChange={(open, e) => {
          if (open) return;
          // Its words start with a link to paste, which the control waits for, greyed until then.
          // A press takes the keyboard out of the bubble too, where that was in it.
          const to =
            "relatedTarget" in e.event && e.reason === "focus-out"
              ? e.event.relatedTarget
              : e.event.target;
          if (
            (e.reason === "outside-press" || e.reason === "focus-out") &&
            control.matches(":disabled") &&
            inSamePanel(control, to)
          )
            return e.cancel();
          if (document.activeElement?.closest("[data-slot=popover-content]")) toRows(control);
          later();
        }}
      >
        <PopoverContent
          aria-label={x.t("tip.label")}
          anchor={control}
          side={control.closest("[data-slot=sidebar]") ? "inline-end" : "bottom"}
          sideOffset={12}
          // It comes by itself, so the keyboard stays where it is.
          initialFocus={false}
          finalFocus={false}
          onKeyDown={tabToRows}
          className="w-80 max-w-[calc(100vw-2rem)] gap-3 ring-2 ring-primary dark:ring-primary"
        >
          <PopoverArrow className="border-s-2 border-t-2 border-primary" />
          <div className="flex items-center gap-3">
            <Mascot pose="choosing" className="h-12" />
            <p className="min-w-0 flex-1 text-pretty">{words}</p>
          </div>
          <div className="flex items-center justify-end gap-1.5">{buttons}</div>
        </PopoverContent>
      </Popover>
    );
  return (
    <aside aria-label={x.t("tip.label")} className={cn("@container/tip pb-3", column)}>
      <div className="flex items-center gap-3 rounded-lg bg-update px-3 py-2.5 text-sm @max-lg/tip:flex-wrap">
        <Mascot pose="choosing" className="h-12 @max-lg/tip:h-10" />
        <p className="min-w-0 flex-1 text-pretty @max-lg/tip:basis-[70%]">{words}</p>
        <div className="flex shrink-0 items-center gap-1.5 @max-lg/tip:w-full @max-lg/tip:justify-end">
          {buttons}
        </div>
      </div>
    </aside>
  );
}

/** Whether a press on `to` is in the add panel `control` stands in. */
const inSamePanel = (control: Element, to: EventTarget | null) =>
  to instanceof Element && control.closest(".top-panel-scroll")?.contains(to) === true;

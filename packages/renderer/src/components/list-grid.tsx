// A list's rows under DESIGN.md's list rules, from the keyboard: one Tab
// stop; the arrow, Home, End and Page keys move focus; Shift extends the
// selection; Space adds or removes a row, Shift+Space as a Shift-click;
// Enter opens it; the right and left arrows move through a row's buttons;
// Cmd/Ctrl+A selects all; Escape clears a bulk selection; where rows have
// text to find them by, typing its first letters moves to the next row it
// starts, a space while typing being part of it. A grid when its rows hold buttons, else a listbox. Each
// row takes its props from `useListRow`; what a pick does is the screen's
// (view/selection.ts). A list beside what it shows, such as Profiles', picks
// one row at a time, and its pick follows focus while what it shows is
// beside it (`ListPage`). A list in sections, such as Profiles' groups, is
// a group of them, each a `ListSection` under a header of the screen's own,
// which may hold buttons no listbox may; its rows are still one Tab stop,
// and the keys move across the sections.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { How, Row } from "@/view/selection";
import { escapeIsFree } from "@/components/pane";
import { isRendered } from "@/lib/rendered";
import { useArea, useCommand } from "@/commands/dispatch";
import { unmarked } from "@/lib/direction";

/** The list row an element is in, by its key, for finding it again once it is redrawn. */
export const rowKeyOf = (el: Element): string | undefined =>
  el.closest<HTMLElement>("[data-key]")?.dataset["key"];
/** The row with this key under `root`, wherever it is drawn now. */
export const rowOf = (root: ParentNode | null | undefined, key: string) =>
  root?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null;
/** The row under `root` that Tab goes to, which holds the list's place. */
export const tabStopIn = (root: ParentNode | null | undefined) =>
  root?.querySelector<HTMLElement>('[data-key][tabindex="0"]') ?? null;
/** The picked row under `root`, of a list that picks one. */
export const selectedRowOf = (root: ParentNode | null | undefined) =>
  root?.querySelector<HTMLElement>("[aria-selected=true]") ?? null;

/** How a click picks: Shift extends, Cmd/Ctrl adds or removes, else it replaces. */
export const howOf = (e: React.MouseEvent | React.KeyboardEvent): How =>
  e.shiftKey ? "range" : e.metaKey || e.ctrlKey ? "toggle" : "plain";

/** What in a row takes a click for itself. */
const CONTROL = "button, a, [role=menuitem], [role=checkbox]";
/** Whether `on` is a row's own to answer for: on it, and on none of its controls. A row may be a button itself. */
const isRows = (row: Element, on: EventTarget | null) => {
  if (!(on instanceof Element) || !row.contains(on)) return false;
  const control = on.closest(CONTROL);
  return control === null || control === row || !row.contains(control);
};

// How far a hand moves the mouse within a click, in px.
const STILL = 4;
// Ends the hold the last row's first click began.
let held: AbortController | undefined;

/**
 * Keeps a double-click for the row of `list` its first click was on, at
 * `at`.  That click may open the details over the list's side or change the
 * lines above it, which puts something else under the pointer: that must not
 * take the second click, and the row must not miss it.  The browser counts
 * the clicks (`detail`): by the system's double-click time where it has one,
 * and only while the pointer stays put, so a click on another row, however
 * quick, is a first one there.  Only mouse events are held from what lies
 * there: a pointer event has no count to know the second press by.
 */
const holdDoubleClick = (list: HTMLElement, first: HTMLElement, at: HTMLElement) => {
  held?.abort();
  const hold = (held = new AbortController());
  const key = first.dataset["key"]!;
  // A row that moved section may be drawn anew.
  const row = () => (first.isConnected ? first : rowOf(list, key));
  // The last press, by its pointer event: the details' border hides its mouse event.
  let press: { readonly rows: boolean; readonly x: number; readonly y: number } | undefined;
  const pressed = (e: PointerEvent) => {
    const to = row();
    press = { rows: to !== null && isRows(to, e.target), x: e.clientX, y: e.clientY };
  };
  const second = (e: MouseEvent) => {
    // Any first click is another's, a border's that hides its press too.
    if (e.detail === 1) return hold.abort();
    // Not one with no count, as a key's, nor one sent on below.
    if (e.detail < 2 || !e.isTrusted) return;
    // Pressed on the row, it is the browser's to finish, let go there or not.
    if (press === undefined || press.rows) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // A third click has nowhere to go: it isn't what lies there now either.
    if (e.detail > 2 || (e.type !== "click" && e.type !== "dblclick")) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > STILL) return;
    const to = row();
    (to?.contains(at) ? at : to)?.dispatchEvent(new MouseEvent(e.type, e));
  };
  const until = { capture: true, signal: hold.signal };
  window.addEventListener("pointerdown", pressed, until);
  for (const type of ["mousedown", "mouseup", "click", "dblclick"] as const)
    window.addEventListener(type, second, until);
};

// How long after another row came under a resting pointer a press there does nothing, in ms: less
// than it takes to see the row and press it on purpose.
const UNSEEN = 500;
// How soon after the person's wheel or key, or after such a scroll, a scroll is theirs, in ms:
// it follows within a frame or so, a smooth one goes on each frame, and a frame may be slow.
const FOLLOWS = 250;

/**
 * Drops a press of a mouse or pen on a row of `ref`'s list that came under
 * the resting pointer a moment ago, as when a download above goes on again
 * and every row below moves down one: it was aimed at the row that was there.
 * The next press works, as does any on a row the person's own move of the
 * pointer or scroll brought there. A finger rests nowhere before it presses,
 * so its presses all count. The browser tells of the change itself, by a
 * `pointerover` where the pointer already was: no row draws or is read for it.
 */
function useAimedPresses(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const list = ref.current;
    if (!list) return;
    // Where the pointer is, outside the window until it is seen, and the last row under it there.
    let at: { readonly x: number; readonly y: number; readonly row: string | undefined };
    at = { x: -1, y: -1, row: undefined };
    // Where and when another row last came under it by itself.
    let came: { readonly x: number; readonly y: number; readonly when: number } | undefined;
    // When the window last took the person's wheel or key, which a busy one does late and scrolls
    // after, or the list last scrolled for it.
    let acted = -Infinity;
    // Whether the last press was dropped, and whether the one before it was.
    let dropped = false;
    let before = false;
    const see = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const row = rowKeyOf(e.target as Element);
      const { clientX: x, clientY: y } = e;
      if (x === at.x && y === at.y) {
        // A heading or a gap on its way past.
        if (row === undefined) return;
        if (at.row !== undefined && at.row !== row) came = { x, y, when: e.timeStamp };
      } else if (came && Math.hypot(x - came.x, y - came.y) > STILL) came = undefined;
      at = { x, y, row };
    };
    // The list also scrolls by itself, to keep its place as rows above come and go: that scroll
    // leaves `came`. The browser tells of the row a scroll brought before the scroll or after it.
    const scrolled = (e: Event) => {
      if (e.timeStamp - acted >= FOLLOWS) return;
      acted = e.timeStamp;
      came = undefined;
      const el = document.elementFromPoint(at.x, at.y);
      at = { ...at, row: el && list.contains(el) ? rowKeyOf(el) : undefined };
    };
    const pressed = (e: PointerEvent) => {
      before = dropped;
      dropped = false;
      const on = e.target as Element;
      if (e.pointerType === "touch" || !list.contains(on)) return;
      // The browser may not have told of the change yet.
      see(e);
      if (!came || rowKeyOf(on) === undefined) return;
      dropped = e.timeStamp - came.when < UNSEEN;
      came = undefined;
    };
    const drop = (e: MouseEvent) => {
      if (!e.isTrusted) return;
      // Dropped wherever the hand lets go; a click with no count is no mouse's. And a dropped press
      // is no first half of a double-click.
      const its = dropped
        ? e.detail > 0 || e.type === "contextmenu"
        : before && e.type === "dblclick";
      if (!its) return;
      // The second click of a row's double-click is that row's, whatever its first put there.
      if (e.detail > 1 && held && !held.signal.aborted) return;
      held?.abort();
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const until = new AbortController();
    const how = { capture: true, signal: until.signal };
    list.addEventListener("pointerover", see, how);
    list.addEventListener("pointermove", see, how);
    window.addEventListener("wheel", () => void (acted = performance.now()), {
      ...how,
      passive: true,
    });
    window.addEventListener(
      "keydown",
      (e) => {
        acted = performance.now();
        // The menu key opens the menu whatever the mouse did. A key held on, such as Shift for a
        // range, says nothing new of the press.
        if (!e.repeat) dropped = false;
      },
      how,
    );
    // Whatever scrolls: the list itself, or the page it is in.
    window.addEventListener("scroll", scrolled, how);
    window.addEventListener("pointerdown", pressed, how);
    for (const type of [
      "mousedown",
      "mouseup",
      "click",
      "auxclick",
      "dblclick",
      "contextmenu",
    ] as const)
      window.addEventListener(type, drop, how);
    return () => until.abort();
  }, [ref]);
}

/**
 * A row's double-click from a mouse or pen: `then`, told whether Cmd or Ctrl
 * was held and the element it was on, for a list that takes its rows' as one.
 * One on the row's buttons, links or checkbox is theirs, as is one in a menu
 * the row opened, whose events reach it through the portal; a touch screen's
 * double-tap is two taps, as on a phone, and does nothing more. Spread its
 * props on the row or list, calling `onPointerDownCapture` from its own.
 */
export function useDoubleClick(then: (mod: boolean, at: HTMLElement) => void) {
  const touch = useRef(false);
  return {
    onPointerDownCapture: (e: React.PointerEvent) =>
      void (touch.current = e.pointerType === "touch"),
    onDoubleClick: (e: React.MouseEvent) => {
      if (touch.current) return;
      const at = e.target as HTMLElement;
      if (!e.currentTarget.contains(at)) return;
      if (at.closest(CONTROL)) return;
      then(e.metaKey || e.ctrlKey, at);
    },
  };
}

type Ctx = {
  readonly focus: string | undefined;
  readonly kind: "grid" | "listbox";
  readonly single: boolean;
};
const ListCtx = createContext<Ctx>({ focus: undefined, kind: "grid", single: false });

/** A row's own props: its role, key, place in the Tab order, and no text selected by Shift+click. */
export function useListRow(key: string, selected: boolean) {
  const { focus, kind } = useContext(ListCtx);
  return {
    role: kind === "grid" ? "row" : "option",
    "data-key": key,
    "aria-selected": selected,
    tabIndex: focus === key ? 0 : -1,
    onMouseDown: (e: React.MouseEvent) => {
      if (e.shiftKey) e.preventDefault();
    },
  } as const;
}

/** One section of a list in sections (`ListGrid`'s `sections`): its rows, as a listbox or grid of their own. */
export function ListSection({ label, children }: { label: string; children: React.ReactNode }) {
  const { kind, single } = useContext(ListCtx);
  return (
    <div role={kind} aria-multiselectable={!single} aria-label={label} className="flex flex-col">
      {children}
    </div>
  );
}

/** How long after a key the next one typed still adds to what was typed, in ms. */
const typeGap = 700;

export function ListGrid({
  kind = "grid",
  pick = "many",
  start,
  label,
  rows,
  onPick,
  onOpen,
  onAll,
  onClear,
  onFocusRow,
  reveal,
  rowCount,
  textOf,
  elementRef,
  className,
  style,
  sections = false,
  columns,
  children,
}: {
  /** A grid when rows hold buttons, a listbox when they don't. */
  kind?: "grid" | "listbox";
  /**
   * How rows are picked: several at once (`many`); one at a time, where a
   * move only moves focus and Enter or a click picks (`one`); or one that
   * follows focus, each move picking (`follows`).
   */
  pick?: "many" | "one" | "follows";
  /** The row that holds the Tab stop until focus comes in, such as the one shown; else the first. */
  start?: string;
  label: string;
  rows: ReadonlyArray<Row>;
  /** A pick on `key`; for a range from the keyboard, `from` is the row focus left. */
  onPick: (key: string, how: How, from?: string) => void;
  /** Enter on a row. */
  onOpen: (key: string) => void;
  onAll?: () => void;
  onClear?: (() => void) | undefined;
  /** The row that holds the Tab stop, for a virtualized list to keep it drawn. */
  onFocusRow?: (key: string | undefined) => void;
  /** Brings a row not drawn yet into view, for a virtualized list. */
  reveal?: (key: string) => void;
  /**
   * How many rows it has, drawn or not, for a virtualized list, whose rows
   * then each say their place (`aria-rowindex`).
   */
  rowCount?: number;
  /** A row's text that typing its first letters finds, such as a title; none turns typing off. */
  textOf?: (key: string) => string | undefined;
  /** Whether its rows sit in `ListSection`s, the list then a group of them. */
  sections?: boolean;
  /**
   * How many rows stand side by side, for one drawn as pictures: the up and
   * down arrows then move by a line of them and the left and right ones by
   * one, so what a picture's buttons do its menu does too.  Not with
   * `sections`: the lines are counted over all its rows as one block.
   */
  columns?: number;
  /** The list's element, which scrolls its rows. */
  elementRef?: React.RefObject<HTMLDivElement | null>;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const single = pick !== "many";
  const ref = useRef<HTMLDivElement | null>(null);
  useAimedPresses(ref);
  const inside = useRef(false);
  const [focus, setFocus] = useState<string>();
  // What was typed to find a row, and when its last key came.
  const typed = useRef({ text: "", at: -Infinity });
  const touch = useRef(false);
  // The row the last move went to: a row shown a frame later takes focus only
  // if no move has gone elsewhere since.
  const going = useRef<string>(undefined);
  // The rows when the focused one was last among them. When it goes, the Tab
  // stop, and focus with it, falls to the next of them still there, else to
  // the last before it, also while focus is elsewhere: what removed the row,
  // such as a question's button, may give focus back only after it went.
  const were = useRef(rows);
  const heir = () => {
    if (focus === undefined) return undefined;
    const i = were.current.findIndex((r) => r.key === focus);
    const left = new Set(rows.map((r) => r.key));
    const stays = (r: Row) => left.has(r.key);
    return (were.current.slice(i + 1).find(stays) ?? were.current.slice(0, i).findLast(stays))?.key;
  };
  const has = (key: string | undefined) => rows.some((r) => r.key === key);
  const current = has(focus) ? focus : (heir() ?? (has(start) ? start : rows[0]?.key));
  const rowCtx = useMemo(() => ({ focus: current, kind, single }), [current, kind, single]);
  useEffect(() => {
    if (focus !== undefined && rows.some((r) => r.key === focus)) were.current = rows;
  }, [focus, rows]);
  useEffect(() => onFocusRow?.(current), [current, onFocusRow]);
  const rowEl = (key: string | undefined) =>
    key === undefined
      ? null
      : ref.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
  // A focused row redrawn elsewhere (it moved section) takes focus back, but
  // only from nowhere: never from a field the user went to, and never moving
  // the page under the pointer: a button pressed lower in a scrolled pane
  // would be missed by its own click.
  useEffect(() => {
    const at = document.activeElement;
    if (inside.current && (!at || at === document.body))
      rowEl(current)?.focus({ preventScroll: true });
    // `go` scrolls the row it goes to into view.
    else if (at === ref.current) rowEl(current)?.focus({ preventScroll: true });
  });
  const go = (key: string | undefined) => {
    if (key === undefined) return;
    setFocus(key);
    going.current = key;
    const show = () => {
      if (going.current !== key) return;
      const el = rowEl(key);
      el?.focus();
      el?.scrollIntoView({ block: "nearest" });
    };
    if (rowEl(key) || !reveal) show();
    else {
      // The row focus leaves may be drawn only while it has focus, and go when
      // the list redraws for the one revealed: the list itself holds focus
      // meanwhile, so keys typed in between act on the row it goes to rather
      // than fall to the page.
      // It is focusable only then, so a click between rows still leaves the list.
      const list = ref.current;
      if (inside.current && list) {
        list.tabIndex = -1;
        list.focus({ preventScroll: true });
      }
      reveal(key);
      // A row just revealed is drawn on the next frame.
      requestAnimationFrame(show);
    }
  };
  // Select all is the command table's, on any keyboard layout.
  const list = useArea("list", ref);
  useCommand("list.all", () => onAll?.(), { area: list, enabled: () => onAll !== undefined });
  return (
    <div
      ref={(el) => {
        ref.current = el;
        if (elementRef) elementRef.current = el;
      }}
      data-commands={list["data-commands"]}
      role={sections ? "group" : kind}
      aria-multiselectable={sections ? undefined : !single}
      aria-rowcount={rowCount}
      aria-label={label}
      style={style}
      className={className === undefined ? "outline-none" : `outline-none ${className}`}
      // Marks a scrolled list, so a screen can draw the edge its rows go under.
      onScroll={(e) =>
        e.currentTarget.toggleAttribute("data-scrolled", e.currentTarget.scrollTop > 0)
      }
      onPointerDownCapture={(e) => void (touch.current = e.pointerType === "touch")}
      onClickCapture={(e) => {
        const at = e.target as HTMLElement;
        const row = at.closest<HTMLElement>("[data-key]");
        // A menu the row opened sends its clicks here too, through its portal.
        if (e.detail !== 1 || touch.current || !row || !e.currentTarget.contains(row)) return;
        if (isRows(row, at)) holdDoubleClick(e.currentTarget, row, at);
      }}
      onFocus={(e) => {
        inside.current = true;
        const k = (e.target as HTMLElement).closest<HTMLElement>("[data-key]")?.dataset["key"];
        if (k) setFocus(k);
      }}
      onBlur={(e) => {
        if (e.target === ref.current) ref.current.removeAttribute("tabindex");
        const to = e.relatedTarget as Node | null;
        if (to) inside.current = !!ref.current?.contains(to);
        // Focus going nowhere: a click outside, unless its row was just redrawn elsewhere.
        else queueMicrotask(() => (e.target as Node).isConnected && (inside.current = false));
      }}
      onKeyDown={(e) => {
        // On the list itself, a key acts on the row it is going to.
        const onList = e.target === ref.current;
        const row = onList
          ? rowEl(current)
          : (e.target as HTMLElement).closest<HTMLElement>("[data-key]");
        const key = onList ? current : row?.dataset["key"];
        if ((!row && !onList) || key === undefined) return;
        // Held on past a question it answered, such as Delete's, either is no press of this list's.
        if (e.repeat && (e.key === "Enter" || e.key === "Escape")) return;
        const i = rows.findIndex((r) => r.key === key);
        const onRow = onList || e.target === row;
        const tall = (row ?? ref.current?.querySelector<HTMLElement>("[data-key]"))?.offsetHeight;
        const page =
          (columns ?? 1) *
          (tall ? Math.max(1, Math.floor((ref.current?.clientHeight ?? 0) / tall) - 1) : 1);
        // A line up or down, staying put past the first and the last line.
        const line = (by: number) => {
          if (columns === undefined) return i + by;
          const last = Math.floor((rows.length - 1) / columns);
          const to = Math.floor(i / columns) + by;
          return to < 0 || to > last ? i : i + by * columns;
        };
        const move = (n: number) => {
          e.preventDefault();
          const to = rows[Math.min(rows.length - 1, Math.max(0, n))]?.key;
          if (to !== undefined && pick === "follows") onPick(to, "plain");
          else if (to !== undefined && !single && e.shiftKey) onPick(to, "range", key);
          go(to);
        };
        // Typing finds a row: the letters typed within a moment of each other
        // make one prefix; a first key moves past the focused row, so typing
        // it again steps through the rows it starts.
        // Shift+Space and any other key end the typing.
        const typing = e.timeStamp - typed.current.at < typeGap && typed.current.text !== "";
        if (
          textOf &&
          onRow &&
          e.key.length === 1 &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          // Typing starts on a letter or a digit.
          (typing ? !(e.key === " " && e.shiftKey) : /[\p{L}\p{N}]/u.test(e.key))
        ) {
          e.preventDefault();
          const text = (typing ? typed.current.text : "") + e.key.toLocaleLowerCase();
          typed.current = { text, at: e.timeStamp };
          const from = Math.max(0, i) + (text.length === 1 ? 1 : 0);
          const hit = [...rows.slice(from), ...rows.slice(0, from)].find((r) =>
            unmarked(textOf(r.key) ?? "")
              .toLocaleLowerCase()
              .startsWith(text),
          );
          if (hit) go(hit.key);
          return;
        }
        typed.current = { text: "", at: -Infinity };
        const sideways = e.key === "ArrowRight" || e.key === "ArrowLeft";
        const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
        if (e.key === "ArrowDown") move(line(1));
        else if (e.key === "ArrowUp") move(line(-1));
        else if (sideways && columns !== undefined && onRow) {
          // With one of these it is a command's key, as Alt+Left is Back.
          if (e.altKey || e.metaKey || e.ctrlKey) return;
          move(i + ((e.key === "ArrowRight") !== rtl ? 1 : -1));
        } else if (e.key === "Home") move(0);
        else if (e.key === "End") move(rows.length - 1);
        else if (e.key === "PageDown") move(i + page);
        else if (e.key === "PageUp") move(i - page);
        else if (e.key === " " && onRow) {
          e.preventDefault();
          onPick(key, single ? "plain" : e.shiftKey ? "range" : "toggle");
        } else if (e.key === "Enter" && onRow && !e.metaKey && !e.ctrlKey) {
          // With Cmd or Ctrl it is a command's key (Download), not Open.
          e.preventDefault();
          onOpen(key);
        } else if (sideways) {
          // With Cmd or Ctrl it is a command's key, such as the player's Next.
          if (!row || e.metaKey || e.ctrlKey) return;
          // Only those shown: a button a narrow window hides takes no focus.
          const stops = [
            row,
            ...[...row.querySelectorAll<HTMLElement>("button:not(:disabled)")].filter(isRendered),
          ];
          const at = stops.indexOf(e.target as HTMLElement);
          const next = stops[at + ((e.key === "ArrowRight") !== rtl ? 1 : -1)];
          if (at < 0 || !next) return;
          e.preventDefault();
          next.focus();
        } else if (e.key === "Escape" && onClear && escapeIsFree()) {
          // Steps back one level: the selection first, the details after.  A dialog that has just
          // opened, and hasn't the focus yet, takes the key for itself.
          e.preventDefault();
          onClear();
        }
      }}
    >
      <ListCtx.Provider value={rowCtx}>{children}</ListCtx.Provider>
    </div>
  );
}

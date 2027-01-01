// A long list inside a pane that scrolls: only the rows near the view are drawn.
import {
  type FocusEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { scrollerOf } from "@/components/steady";
import { cn } from "@/lib/utils";
import { movedUnder, type Seen } from "@/view/place";

// Up to this many rows all are drawn, as an ordinary list, so the browser's own Find and its
// keeping of the place work on it.
const drawnWhole = 150;

/** The rows in view as a draw left them. */
type InView = {
  /** Where the list was scrolled to. */
  readonly at: number;
  readonly rows: ReadonlyArray<Seen>;
  /** Noted while the person scrolled, who may have gone on from there since. */
  readonly passing: boolean;
};
const nothingSeen: InView = { at: 0, rows: [], passing: false };

/**
 * A list of rows of any height and number, inside whatever scrolls around
 * it, a line between them.  Up to 150 rows are all drawn; of more, those near
 * the view and the last one that had focus, with its neighbours, so a list of
 * thousands scrolls and updates as a short one does, and the keyboard goes on
 * from where it was.  It takes about the room it would with all of them drawn,
 * the rows in view stay where they are as others come, go or change their
 * height above them, and a screen reader is told each row's place among all.
 * Only a list that passes 150 rows, up or down, keeps the scroll rather than
 * the row.  `keys` names the rows in order, each once.  `row` draws what is in
 * one, by its key; the caller keeps that from drawing again when nothing in it
 * changed (`sameRow`).
 */
export function RowsInSight({
  label,
  keys,
  current,
  row,
  className,
  bare = false,
}: {
  label?: string | undefined;
  keys: ReadonlyArray<string>;
  /** The row that is open elsewhere, marked as the current one. */
  current?: string | undefined;
  row: (key: string) => ReactNode;
  className?: string | undefined;
  /** Its rows are only for the eye, with no frame and no lines: each holds items of the list (`CardsInSight`). */
  bare?: boolean;
}) {
  const whole = keys.length <= drawnWhole;
  const list = useRef<HTMLElement>(null);
  const scroller = useRef<Element>(null);
  // How far down what scrolls the list begins; none until it is measured, and no row's place is
  // known before.
  const [above, setAbove] = useState<number>();
  const from = above ?? 0;
  useLayoutEffect(() => {
    const el = list.current;
    const host = el && scrollerOf(el);
    scroller.current = host;
    if (whole || !el || !host) return;
    const look = () => {
      setAbove(
        el.getBoundingClientRect().top +
          el.clientTop -
          host.getBoundingClientRect().top -
          host.clientTop +
          host.scrollTop,
      );
      // The virtualizer starts at the top, and hears of no move that says no scroll, as the
      // browser's own when the pane turns into a page: it is told where the list is.
      if (v.isScrolling || Math.abs(host.scrollTop - (v.scrollOffset ?? 0)) < 1) return;
      v.scrollOffset = host.scrollTop;
      seen.current = nothingSeen;
      redraw();
    };
    look();
    // What changes its height over the list changes what holds both.
    const watch = new ResizeObserver(look);
    for (let at = el.parentElement; at && at !== host; at = at.parentElement) watch.observe(at);
    return () => {
      watch.disconnect();
      setAbove(undefined);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the virtualizer is one object for the list's life
  }, [whole]);
  // Not cleared as focus leaves: a row's open menu has it meanwhile, and one row more costs nothing.
  const [focusAt, setFocusAt] = useState<string>();
  const onFocus = (e: FocusEvent) => {
    const at = e.target.closest<HTMLElement>("[data-index]");
    if (at && list.current?.contains(at)) setFocusAt(keys[Number(at.dataset["index"])]);
  };
  // How tall a row not drawn yet is taken to be: as most of those drawn are.
  const rowHeight = useRef(53);
  const v = useVirtualizer({
    enabled: !whole,
    count: keys.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight.current,
    // Never rounded: with larger text a row has parts of a pixel, and the rows drawn would take
    // another room than their places say.
    measureElement: (el, entry) =>
      entry?.borderBoxSize[0]?.blockSize ?? el.getBoundingClientRect().height,
    getItemKey: (i) => keys[i]!,
    scrollMargin: from,
    // Until what scrolls is measured, or the first draw would draw every row.
    initialRect: { width: 0, height: window.innerHeight },
    // A row of cards is as tall as three of the others, and costs as much more to draw.
    overscan: bare ? 2 : 8,
    rangeExtractor: (range) => {
      const drawn = defaultRangeExtractor(range);
      const at = focusAt === undefined ? -1 : keys.indexOf(focusAt);
      if (at < 0) return drawn;
      const near = [at - 1, at, at + 1].filter((i) => i >= 0 && i < range.count);
      return [...new Set([...drawn, ...near])].sort((a, b) => a - b);
    },
  });
  // A row over the view that changed its height while it wasn't drawn is measured only as the
  // person scrolls back up to it.  The virtualizer's own rule leaves the scroll as it is then, and
  // the rows in view would slip.
  v.shouldAdjustScrollPositionOnItemSizeChange = (it, _by, { itemSizeCache, scrollOffset }) =>
    (itemSizeCache.has(it.key) ? it.end : it.start + 1) <= (scrollOffset ?? 0);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // A wrong guess changes the list's height with each row drawn, and a browser drops the moves of
  // a pulled scroll bar during which it changed.  So it is put right as the first rows are drawn,
  // while the list's top is in view and nothing scrolls: a new guess drops every height known,
  // which from further down would move the rows a person reads.
  const guessAgain = (el: HTMLElement) => {
    const sizes = v
      .getVirtualItems()
      .map((it) => it.size)
      .sort((a, b) => a - b);
    const usual = sizes[sizes.length >> 1];
    // None, or no height, as while the list is hidden.
    if (!usual || Math.abs(usual - rowHeight.current) < 0.01) return;
    if (sizes.filter((h) => Math.abs(h - usual) < 0.01).length * 2 <= sizes.length) return;
    rowHeight.current = usual;
    v.measure();
    v.getTotalSize();
    // A height is kept only where it differs from the one the row's place has by now.
    for (const row of el.querySelectorAll<HTMLElement>(":scope > [data-index]"))
      v.measureElement(row);
    redraw();
  };
  // Whatever comes, goes or changes its height above the rows in view, they stay where they are,
  // but not while the person scrolls, nor while the list's top is in view, where what is new shows
  // at once.  The browser's own keeping of the place is off, or both would move the list.
  const seen = useRef(nothingSeen);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- any draw may move or measure rows; it redraws only after moving the view, which the next run finds in place
  useLayoutEffect(() => {
    const el = scroller.current;
    if (whole || above === undefined || !el || !list.current) {
      seen.current = nothingSeen;
      return;
    }
    // Takes in the sizes of rows measured as they were drawn just now.
    v.getVirtualItems();
    if (!v.isScrolling && el.scrollTop <= above) {
      guessAgain(list.current);
      v.getVirtualItems();
    }
    const startOf = (i: number) => v.measurementsCache[i]?.start;
    const offset = v.scrollOffset ?? 0;
    // A scroll whose event is still to come, as to a row the keys went to, stands.  Where the
    // list got too short for its place, the browser moved it up to its end, which is no scroll of
    // anyone's.
    const past = el.scrollTop - offset;
    const goes = past > 1 || (past < -1 && el.scrollTop < el.scrollHeight - el.clientHeight - 1);
    const scrolling = v.scrollDirection !== null;
    if (!scrolling && !seen.current.passing && !goes) {
      const by = movedUnder(seen.current.rows, ({ key, index }) =>
        startOf(keys[index] === key ? index : keys.indexOf(key)),
      );
      // From the place the rows were seen at: the virtualizer has already made up for some of
      // the sizes that `by` holds whole.
      const to = by === undefined ? offset : seen.current.at + by;
      if (Math.abs(to - offset) >= 1) {
        el.scrollTop = to;
        // Told at once, or a row it measures before the scroll's event would scroll from the old place.
        v.scrollOffset = el.scrollTop;
        redraw();
      }
    }
    const at = v.scrollOffset ?? 0;
    const rows: Array<Seen> = [];
    if (at > above)
      for (let i = v.getVirtualItemForOffset(at)?.index ?? keys.length; i < keys.length; i++) {
        const it = v.measurementsCache[i];
        if (it === undefined || it.start >= at + el.clientHeight) break;
        if (it.end > at) rows.push({ key: keys[i]!, index: i, start: it.start });
      }
    seen.current = { at, rows, passing: scrolling };
  });
  const drawn = whole
    ? keys.map((_, index) => ({ index, start: 0, end: 0 }))
    : v.getVirtualItems().filter((it) => it.index < keys.length);
  const last = drawn.at(-1);
  // A list's own rows must be its items, which cards side by side aren't.
  const [List, Item] = bare ? (["div", "div"] as const) : (["ul", "li"] as const);
  return (
    <List
      ref={list as RefObject<never>}
      role={bare ? "list" : undefined}
      aria-label={label}
      onFocus={onFocus}
      className={cn(
        "flex flex-col",
        !bare && "rounded-lg border",
        !whole && "[overflow-anchor:none]",
        className,
      )}
      // What the rows not drawn take is the next one's margin, so the list holds nothing but rows.
      style={whole || !last ? undefined : { paddingBottom: from + v.getTotalSize() - last.end }}
    >
      {drawn.map(({ index, start }, i) => {
        const key = keys[index]!;
        return (
          <Item
            key={key}
            ref={whole ? undefined : v.measureElement}
            data-index={index}
            {...(bare
              ? { role: "presentation" }
              : {
                  "aria-current": key === current || undefined,
                  ...(whole ? {} : { "aria-posinset": index + 1, "aria-setsize": keys.length }),
                })}
            // What the caller draws in the first and the last fits the list's round corners.
            className={cn(
              "shrink-0",
              !bare && (index > 0 ? "border-t" : "*:rounded-t-[9px]"),
              !bare && index === keys.length - 1 && "*:rounded-b-[9px]",
            )}
            style={whole ? undefined : { marginTop: start - (drawn[i - 1]?.end ?? from) }}
          >
            {row(key)}
          </Item>
        );
      })}
    </List>
  );
}

/**
 * `RowsInSight` for cards, `across` of them side by side and those of a row
 * as tall as its tallest: only the rows of cards near the view are drawn.
 */
export function CardsInSight({
  label,
  keys,
  current,
  across,
  card,
}: {
  label: string;
  /** The cards in order, each once. */
  keys: ReadonlyArray<string>;
  /** The card that is open elsewhere, marked as the current one. */
  current?: string | undefined;
  across: number;
  card: (key: string) => ReactNode;
}) {
  const rows = useMemo(() => {
    const out = new Map<string, number>();
    // A row goes by its first card.
    for (let i = 0; i < keys.length; i += across) out.set(keys[i]!, i);
    return out;
  }, [keys, across]);
  const firsts = useMemo(() => [...rows.keys()], [rows]);
  return (
    <RowsInSight
      bare
      label={label}
      keys={firsts}
      row={(first) => {
        const from = rows.get(first)!;
        return (
          <div
            role="presentation"
            className="grid gap-3 pb-3"
            style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))` }}
          >
            {keys.slice(from, from + across).map((key, n) => (
              <div
                key={key}
                role="listitem"
                aria-current={key === current || undefined}
                aria-posinset={from + n + 1}
                aria-setsize={keys.length}
                className="flex min-w-0"
              >
                {card(key)}
              </div>
            ))}
          </div>
        );
      }}
    />
  );
}

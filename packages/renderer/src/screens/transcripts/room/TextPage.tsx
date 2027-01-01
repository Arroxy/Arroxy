// The text of an open file as a page to read: its sentences, each with when it
// is said, the line and the word being said lit.  Of thousands only those near
// the view are drawn, and a moment that passes draws two lines again.
//
// One Tab stop: up and down go line by line, Enter opens what can be done with
// the line, such as playing from its time, so the times themselves are no stops.
// Left, right, R and the space bar are the player's (commands/table.ts).
import {
  type KeyboardEvent,
  memo,
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp } from "lucide-react";
import { matchPieces } from "@arroxy/client/matches";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { NotTranslated } from "../translate/Translate";
import { leave, leftOf } from "./left";
import type { Line } from "./player";
import { nameOf } from "./playing";
import type { Matches, Row } from "./rows";
import { type Spot, usePlayer, useRoom } from "./room";
import { WordMenu } from "./WordMenu";
import { piecesOf } from "./words";

/** Asks the page to show a line: a new object each time. */
export interface Show {
  readonly line: number;
}

const holds = (row: Row, line: number) => line >= row.first && line < row.first + row.lines.length;
/** The row `line` stands in, or the last before it where a search hides that. */
const rowOf = (rows: ReadonlyArray<Row>, line: number): number => {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid]!.first <= line) low = mid + 1;
    else high = mid;
  }
  return low - 1;
};

export function TextPage({
  rows: text,
  show,
  marks,
  head,
}: {
  /** Those shown: all, or those a search found. */
  rows: ReadonlyArray<Row>;
  show: Show | undefined;
  /** What a search that led here found, by the number of the line. */
  marks: ReadonlyMap<number, Matches> | undefined;
  /** What stands over the text and scrolls with it. */
  head: React.ReactNode;
}) {
  const x = useText();
  const { player, lines, file } = useRoom();
  const scroller = useRef<HTMLDivElement>(null);
  const over = useRef<HTMLDivElement>(null);
  const [above, setAbove] = useState(0);
  useLayoutEffect(() => {
    const el = over.current;
    if (!el) return;
    const o = new ResizeObserver(() => setAbove(el.offsetHeight));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  // oxlint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual's own way, as RowsInSight's
  const rows = useVirtualizer({
    count: text.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 84,
    getItemKey: (i) => text[i]!.at,
    scrollMargin: above,
    overscan: 6,
  });
  const lineOf = useCallback(
    (n: number) => scroller.current?.querySelector<HTMLElement>(`[data-line="${n}"]`) ?? null,
    [],
  );
  /** Brings a line into view, drawing its row first where that is far off. */
  const bring = useCallback(
    (n: number, block: "center" | "nearest", then?: (el: HTMLElement) => void) => {
      const there = lineOf(n);
      if (there) {
        there.scrollIntoView({ block });
        return then?.(there);
      }
      const p = rowOf(text, n);
      if (p < 0) return;
      rows.scrollToIndex(p, { align: "center" });
      // Drawn and measured by then: its height was a guess.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const el = lineOf(n);
          el?.scrollIntoView({ block });
          if (el) then?.(el);
        }),
      );
    },
    [lineOf, text, rows],
  );

  // The line said stays in view while it plays, until the person scrolls away to read elsewhere.
  const now = usePlayer(player, player.line);
  const name = nameOf(file.of);
  // Where the page was left, until it is there again.
  const back = useRef(leftOf(name).place);
  const [follows, setFollows] = useState(back.current?.follows ?? true);
  const seen = useRef({ text, follows });
  useEffect(() => {
    seen.current = { text, follows };
  });
  useLayoutEffect(() => {
    const el = scroller.current;
    return () => {
      const at = el?.scrollTop ?? 0;
      const first = rows.getVirtualItemForOffset(at);
      const row = first && seen.current.text[first.index];
      // One not reached yet stays what it was.
      if (row === undefined || back.current !== undefined) return;
      leave(name, {
        place: { at: row.at, past: at - first!.start, follows: seen.current.follows },
      });
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as the page goes; `rows` is one object for its life
  }, []);
  useEffect(() => {
    const to = back.current;
    const i = to === undefined ? -1 : text.findIndex((r) => r.at === to.at);
    // A long text is read a part at a time.
    if (to === undefined || i < 0) return;
    rows.scrollToIndex(i, { align: "start" });
    // Drawn and measured by then: its height was a guess.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const el = scroller.current;
        if (el === null || back.current !== to) return;
        back.current = undefined;
        const row = el.querySelector(`[data-index="${i}"]`);
        const by = row ? row.getBoundingClientRect().top - el.getBoundingClientRect().top : 0;
        // By the virtualizer, which still brings the row to the top otherwise.
        rows.scrollToOffset(el.scrollTop + by + to.past);
      }),
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as more of the text is read
  }, [text]);
  useEffect(() => {
    if (show === undefined) return;
    back.current = undefined;
    setFollows(true);
    bring(show.line, "center");
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each ask
  }, [show]);
  useEffect(() => {
    if (follows && now >= 0 && player.at() > 0) bring(now, "nearest");
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as the line changes
  }, [now, follows]);
  /** The person goes elsewhere in it, and the page stays with them. */
  const reads = () => {
    back.current = undefined;
    setFollows(false);
  };
  const shownAt = rowOf(text, now);
  const [first, last] = [rows.range?.startIndex ?? 0, rows.range?.endIndex ?? 0];

  // The line the keyboard is at.
  const [at, setAt] = useState(0);
  const here = Math.min(at, Math.max(0, lines.length - 1));
  const [spot, setSpot] = useState<Spot>();
  const press = (e: MouseEvent) => {
    // Words being marked with the pointer, to copy them.
    if (!(e.target instanceof Element) || !getSelection()?.isCollapsed) return;
    const line = Number(e.target.closest<HTMLElement>("[data-line]")?.dataset["line"] ?? NaN);
    if (Number.isNaN(line)) return;
    const word = e.target.closest<HTMLElement>("[data-from]")?.dataset;
    setAt(line);
    setSpot(
      word === undefined
        ? { line }
        : { line, word: { from: Number(word["from"]), to: Number(word["to"]) } },
    );
  };
  const keys = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!(e.target instanceof HTMLElement) || e.target.dataset["line"] === undefined) return;
    const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (by !== undefined) {
      e.preventDefault();
      const to = Math.max(0, Math.min(lines.length - 1, here + by));
      setAt(to);
      reads();
      bring(to, "nearest", (el) => el.focus({ preventScroll: true }));
    } else if (e.key === "Enter") {
      e.preventDefault();
      setSpot({ line: here });
    }
  };
  const drawn = rows.getVirtualItems();
  // The Tab stop, where its line isn't drawn: the first that is.
  const stop = drawn.some((v) => {
    const p = text[v.index];
    return p !== undefined && holds(p, here);
  })
    ? here
    : (text[drawn[0]?.index ?? 0]?.first ?? 0);
  const away = !follows && now >= 0 && shownAt >= 0;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        data-ground="stage"
        className="min-h-0 flex-1 overflow-y-auto"
        onWheel={reads}
        onTouchMove={reads}
      >
        <div className="mx-auto w-full max-w-3xl px-4 pb-24 @lg:px-8">
          <div ref={over}>{head}</div>
          <div
            role="group"
            aria-label={x.t("text.words")}
            className="relative w-full"
            style={{ height: rows.getTotalSize() }}
            onClick={press}
            onKeyDown={keys}
          >
            {drawn.map((v) => {
              const row = text[v.index];
              return row === undefined ? null : (
                <div
                  key={v.key}
                  ref={rows.measureElement}
                  data-index={v.index}
                  className="absolute inset-x-0 top-0 pb-5"
                  style={{ transform: `translateY(${v.start - above}px)` }}
                >
                  <OneRow
                    row={row}
                    marks={marks}
                    stop={holds(row, stop) ? stop : undefined}
                    spot={spot !== undefined && holds(row, spot.line) ? spot : undefined}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {spot === undefined ? null : (
        <WordMenu spot={spot} put={setSpot} back={() => lineOf(spot.line)} />
      )}
      {away ? (
        <Button
          size="sm"
          variant="outline"
          className="absolute inset-x-0 bottom-3 mx-auto w-fit bg-popover shadow-md"
          onClick={() => {
            setFollows(true);
            bring(now, "center");
          }}
        >
          {shownAt < first ? (
            <ArrowUp aria-hidden />
          ) : shownAt > last ? (
            <ArrowDown aria-hidden />
          ) : null}
          {x.t("text.toNow")}
        </Button>
      ) : null}
    </div>
  );
}

const OneRow = memo(function OneRow({
  row: { at, first, lines, matches },
  marks,
  stop,
  spot,
}: {
  row: Row;
  marks: ReadonlyMap<number, Matches> | undefined;
  stop: number | undefined;
  spot: Spot | undefined;
}) {
  const x = useText();
  const { playFrom, under, shown } = useRoom();
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="link"
        size="xs"
        tabIndex={-1}
        className="h-auto self-start p-0 text-xs font-normal text-muted-foreground tabular-nums"
        aria-label={x.t("text.playFrom", { time: x.moment(at) })}
        onClick={() => playFrom(at)}
      >
        {x.moment(at)}
      </Button>
      <div
        lang={shown.language}
        dir="auto"
        className={cn("text-[1.0715rem] leading-7", under && "flex flex-col gap-2")}
      >
        {lines.map((line, i) => (
          <OneLine
            key={line.at}
            n={first + i}
            line={line}
            matches={matches?.[i] ?? marks?.get(first + i)}
            stop={stop === first + i}
            spot={spot?.line === first + i ? spot : undefined}
          />
        ))}
      </div>
    </div>
  );
});

function OneLine({
  n,
  line,
  matches,
  stop,
  spot,
}: {
  n: number;
  line: Line;
  matches: Matches | undefined;
  stop: boolean;
  spot: Spot | undefined;
}) {
  const { player, under, underRead, shown } = useRoom();
  const lit = usePlayer(player, () => player.line() === n && player.at() > 0);
  const said = usePlayer(player, () => (player.line() === n ? player.word() : -1));
  const now = said < 0 ? undefined : line.words?.[said];
  const pieces = useMemo(() => piecesOf(line.text, shown.language), [line.text, shown.language]);
  const words = pieces.map((p) => {
    const text = line.text.slice(p.from, p.to);
    if (!p.word) return text;
    const its = (matches ?? [])
      .filter((m) => m.to > p.from && m.from < p.to)
      .map((m) => ({ from: Math.max(0, m.from - p.from), to: Math.min(p.to, m.to) - p.from }));
    return (
      <span
        key={p.from}
        data-from={p.from}
        data-to={p.to}
        className={cn(
          "cursor-pointer rounded-sm hover:bg-primary/15",
          spot?.word?.from === p.from && "bg-primary/25",
          now !== undefined &&
            now.from < p.to &&
            now.to > p.from &&
            "bg-primary text-primary-foreground hover:bg-primary",
        )}
      >
        {its.length === 0
          ? text
          : matchPieces(text, its).map((k, i) => (k.hit ? <mark key={i}>{k.text}</mark> : k.text))}
      </span>
    );
  });
  const whole = (
    <span
      className={cn(
        "box-decoration-clone rounded-sm select-text",
        lit && !under && "bg-primary/10",
        spot !== undefined && spot.word === undefined && "bg-primary/25",
      )}
    >
      {words}
    </span>
  );
  const Tag = under ? "div" : "span";
  return (
    <>
      <Tag
        data-line={n}
        tabIndex={stop ? 0 : -1}
        aria-current={lit ? "true" : undefined}
        className={cn(
          "scroll-my-[15vh] rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
          under && "-mx-3 px-3 py-0.5",
          under && lit && "bg-primary/10",
        )}
      >
        {whole}
        {under ? (
          line.under === undefined || !underRead ? (
            <NotTranslated line={n} />
          ) : (
            <span lang={under} dir="auto" className="block text-sm leading-6 text-muted-foreground">
              {line.under}
            </span>
          )
        ) : null}
      </Tag>
      {under ? null : " "}
    </>
  );
}

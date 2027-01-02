// Picking from many: what a page has, the links someone selected, or what one
// link holds.  Only the rows in sight are drawn, so thousands stay quick.

import { useVirtualizer } from "@tanstack/react-virtual";
import { Search } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckMark } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Kind } from "../kinds.ts";
import { t } from "../words.ts";
import { Pic } from "./bits.tsx";

export interface Item {
  readonly id: string;
  readonly title: string;
  readonly kind: Kind;
  readonly secs?: number | undefined;
  /** A line under its name. */
  readonly sub?: string | undefined;
  /** Ticked until the person picks. */
  readonly kept: boolean;
  /** The heading it stands under; those of one stand together. */
  readonly under?: string | undefined;
}
/**
 * What is ticked: the list's own choice, all or none, and what the person
 * turned from it.  So what is listed later takes its tick by the same rule.
 */
export interface Ticks {
  readonly from: "kept" | "all" | "none";
  readonly turned: ReadonlySet<string>;
}
export const untouched: Ticks = { from: "kept", turned: new Set() };
const base = (from: Ticks["from"], i: Item) => (from === "kept" ? i.kept : from === "all");
export const isOn = (s: Ticks, i: Item): boolean => base(s.from, i) !== s.turned.has(i.id);
const turn = (s: Ticks, items: ReadonlyArray<Item>, to: boolean): Ticks => {
  const turned = new Set(s.turned);
  for (const i of items)
    if (base(s.from, i) === to) turned.delete(i.id);
    else turned.add(i.id);
  return { ...s, turned };
};

const KINDS = ["video", "sound", "picture", "file"] as const;
const ROW = 48;
const HEADING = 28;

export function Pick({
  items,
  ticks,
  setTicks,
  kind,
  setKind,
  top,
  children,
}: {
  items: ReadonlyArray<Item>;
  ticks: Ticks;
  setTicks: (s: Ticks) => void;
  /** Narrows what is downloaded; a word in Find narrows only what is seen, so several searches add up. */
  kind: Kind | "all";
  setKind: (k: Kind | "all") => void;
  top?: ReactNode;
  /** The foot, which has the press that downloads; told how many ticked ones a search hides. */
  children: (unseen: number) => ReactNode;
}) {
  const [word, setWord] = useState("");
  const kinds = useMemo(() => {
    const has = new Set(items.map((i) => i.kind));
    return KINDS.filter((k) => has.has(k));
  }, [items]);
  const shown = useMemo(() => {
    const w = word.trim().toLocaleLowerCase();
    return items.filter(
      (i) => (kind === "all" || i.kind === kind) && (!w || i.title.toLocaleLowerCase().includes(w)),
    );
  }, [items, kind, word]);
  const unseen = useMemo(() => {
    if (word.trim() === "") return 0;
    const seen = new Set(shown);
    return items.filter(
      (i) => (kind === "all" || i.kind === kind) && isOn(ticks, i) && !seen.has(i),
    ).length;
  }, [items, shown, kind, word, ticks]);
  const allOn = useMemo(
    () => shown.length > 0 && shown.every((i) => isOn(ticks, i)),
    [shown, ticks],
  );
  const all = () => {
    const to = !allOn;
    // With nothing narrowed it is meant of the list, also of what is listed later.
    if (shown.length === items.length) setTicks({ from: to ? "all" : "none", turned: new Set() });
    else setTicks(turn(ticks, shown, to));
  };
  const scroller = useRef<HTMLDivElement>(null);
  const last = useRef(0);
  const [at, setAt] = useState(0);
  /** The heading over this row, where it is the first under it. */
  const over = (i: number): string | undefined =>
    shown[i]?.under === shown[i - 1]?.under ? undefined : shown[i]?.under;
  const rows = useVirtualizer({
    count: shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (over(i) === undefined ? ROW : ROW + HEADING),
    getItemKey: (i) => shown[i]!.id,
    overscan: 6,
    paddingStart: 4,
    paddingEnd: 4,
  });
  const press = (i: number, range: boolean) => {
    const item = shown[i];
    if (!item) return;
    const [from, to] = range ? [Math.min(i, last.current), Math.max(i, last.current)] : [i, i];
    setTicks(turn(ticks, shown.slice(from, to + 1), !isOn(ticks, item)));
    last.current = i;
    setAt(i);
  };
  const move = (to: number) => {
    const i = Math.max(0, Math.min(shown.length - 1, to));
    setAt(i);
    rows.scrollToIndex(i);
  };
  const now = Math.min(at, shown.length - 1);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-sm">
      <div className="shrink-0 space-y-2 border-b p-2">
        {top}
        <label className="flex h-8 items-center gap-2 rounded-md border border-field px-2 focus-within:ring-3 focus-within:ring-ring/30">
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input
            type="search"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
            placeholder={t("pick.find")}
            aria-label={t("pick.find")}
            value={word}
            onChange={(e) => setWord(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {kinds.length > 1 ? (
            <ToggleGroup
              variant="outline"
              size="sm"
              aria-label={t("pick.kinds")}
              value={[kind]}
              onValueChange={(v: Array<string>) => v[0] && setKind(v[0] as Kind | "all")}
            >
              <ToggleGroupItem value="all">{t("pick.every")}</ToggleGroupItem>
              {kinds.map((k) => (
                <ToggleGroupItem key={k} value={k}>
                  {t(`pick.${k}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : null}
          <Button size="xs" variant="outline" disabled={!shown.length} onClick={all}>
            {t(allOn ? "pick.allOff" : "pick.allOn")}
          </Button>
        </div>
      </div>
      <div
        ref={scroller}
        role="listbox"
        aria-multiselectable
        aria-label={t("pick.title")}
        aria-activedescendant={now < 0 ? undefined : `row-${now}`}
        tabIndex={0}
        className="group min-h-0 flex-1 overflow-y-auto outline-none"
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
          if (step !== undefined) move(now + step);
          else if (e.key === "Home") move(0);
          else if (e.key === "End") move(shown.length - 1);
          else if (e.key === " ") press(now, e.shiftKey);
          else return;
          e.preventDefault();
        }}
      >
        <div className="relative w-full" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map(({ index, key, start }) => {
            const i = shown[index]!;
            const on = isOn(ticks, i);
            const heading = over(index);
            return (
              <div
                key={key}
                role="presentation"
                className="absolute inset-x-1 top-0"
                style={{ transform: `translateY(${start}px)` }}
              >
                {heading === undefined ? null : (
                  <div
                    aria-hidden
                    className="flex h-7 items-end px-2 pb-1 text-xs font-semibold text-muted-foreground"
                  >
                    {heading}
                  </div>
                )}
                <div
                  id={`row-${index}`}
                  role="option"
                  aria-selected={on}
                  aria-description={i.under}
                  aria-posinset={index + 1}
                  aria-setsize={shown.length}
                  data-at={index === now || undefined}
                  onClick={(e) => press(index, e.shiftKey)}
                  className="flex h-12 items-center gap-3 rounded-md px-2 select-none hover:bg-muted group-focus-visible:data-at:ring-3 group-focus-visible:data-at:ring-ring/40 group-focus-visible:data-at:ring-inset"
                >
                  <CheckMark checked={on} />
                  <Pic kind={i.kind} secs={i.secs} className="h-8 w-13" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium" title={i.title}>
                      <bdi>{i.title}</bdi>
                    </span>
                    {i.sub ? (
                      <span className="block truncate text-xs text-muted-foreground">{i.sub}</span>
                    ) : null}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        {shown.length === 0 && items.length ? (
          <p className="p-3 text-muted-foreground">{t("pick.none", { word })}</p>
        ) : null}
      </div>
      {children(unseen)}
    </div>
  );
}

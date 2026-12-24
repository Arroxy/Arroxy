// A question's "Part to download", or an action's part to keep, drawn from
// the offer's length, chapters and the link's start. With a length known it
// closes to one line until opened, unless it is all that is asked
// (`onlyChoice`): then a summary, a timeline of the whole item, the chapter
// list when there are chapters, and the two time fields, all one part, each
// following the others. With no length known only the fields show. A click
// on a chapter, on the timeline or in the list, takes it alone; a tick or a
// Shift-click takes every chapter between. While a drag goes on nothing is
// sent: the part is picked on release. Whether the part fits the item is the
// core's to say (`refused`), shown in its words; the core's plan gives the
// part's size. While a part is picked, how it is cut is answered here.
import { SectionIcon } from "@/screens/choices/SectionIcon";
import { lengthText } from "@arroxy/client/length";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { MinusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox, CheckMark } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type Coded, useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  aloneOf,
  type Chapter,
  chapterAt,
  chapterNames,
  isWhole,
  draggedTo,
  OPEN,
  type Range,
  rangeOf,
  runOf,
  shareOf,
  type Span,
  spanOf,
  second,
  stepped,
  tickOf,
  type Typed,
  typedPart,
  touchedBy,
  whatOf,
} from "@/view/part";
import { sizeWord } from "@/view/picker";

/** What the part picker reads of the offer. */
export type PartOffer = {
  readonly duration?: number | undefined;
  readonly chapters?: ReadonlyArray<Chapter> | undefined;
  readonly start?: number | undefined;
};

/** The core's plan of the answer's size, which takes a part's share. */
type Size = { readonly bytes: number; readonly estimate?: boolean; readonly partial?: boolean };

/** One pick of the part: its value, `undefined` the whole item; `blocked` while a typed time is no answer; `state` the fields' text. */
export type PartPick = { value: Range | undefined; blocked?: boolean; state?: Typed };

export function PartPicker({
  name,
  offer,
  current,
  typed,
  cut,
  refused,
  size,
  stays,
  onPick,
  onWhole,
  onlyChoice = false,
}: {
  name: string;
  offer: PartOffer | undefined;
  /** The part the answer holds now. */
  current: Range | undefined;
  /** The fields' text when the picker was last drawn, wrong times included. */
  typed: Typed | undefined;
  /** How the part is cut, while the question asks it. */
  cut: { readonly exact: boolean; readonly set: (exact: boolean) => void } | undefined;
  /** Why the core refuses the part the answer holds now. */
  refused: Coded | undefined;
  /** The answer's size as the core plans it, while a part is picked. */
  size: Size | undefined;
  /** The part that stands whenever none is picked, where the answer can't take the whole item. */
  stays?: Range | undefined;
  onPick: (p: PartPick) => void;
  /** Clears the part and how it is cut in one change. */
  onWhole: () => void;
  /**
   * The part is all that is asked: it opens unfolded, stays so, and isn't
   * marked optional.
   */
  onlyChoice?: boolean;
}) {
  const x = useText();
  const id = useId();
  const L = offer?.duration;
  const chapters = offer?.chapters ?? [];
  const names = chapterNames(chapters, (n) => x.t("question.section.untitled", { n }));
  const show = (ms: number) => x.length(ms);
  const textOf = (p: Span | undefined): Typed => ({
    from: p ? lengthText(p.from) : "",
    to: p && p.to !== OPEN ? lengthText(p.to) : "",
  });
  const [part, setPart] = useState<Span | undefined>(() => spanOf(current, L));
  const [text, setText] = useState<Typed>(() => typed ?? textOf(spanOf(current, L)));
  const [opened, setOpen] = useState(current !== undefined || typed !== undefined);
  const open = onlyChoice || opened;
  const [said, setSaid] = useState(false);
  const [anchor, setAnchor] = useState<number>();
  // The list's row the keyboard is on.
  const [active, setActive] = useState(0);
  // A part drawn while a drag goes on, which the core hasn't seen: what it said is of the last.
  const [drawing, setDrawing] = useState(false);

  const typedNow = typedPart(text, L);
  const local = "wrong" in typedNow ? typedNow : undefined;
  // The core's refusal of the part as sent: on the end when one is typed, else on the start.
  const wrong = local
    ? { field: local.wrong, words: x.t(`question.section.${local.why}`) }
    : refused && !drawing
      ? {
          field: text.to.trim() === "" ? ("from" as const) : ("to" as const),
          words: x.code("skip", refused),
        }
      : undefined;
  const wrongShown = said && wrong !== undefined;
  // While the times are wrong no part stands, so none is drawn as if it did.
  const shown = wrong ? undefined : part;
  const picked = shown !== undefined && !isWhole(shown, L) ? shown : undefined;

  // `send` false: drawn only, as while a drag goes on; the pick is sent on release.
  const apply = (p: Span | undefined, send = true) => {
    const whole = isWhole(p, L);
    // Under a drag the edges stay where they are held: `stays` stands from the release.
    const now = whole && (send || stays === undefined) ? spanOf(stays, L) : p;
    setPart(now);
    setText(textOf(now));
    setSaid(false);
    setDrawing(!send);
    if (send) onPick({ value: whole ? undefined : rangeOf(p, L) });
  };
  const alone = (i: number) => {
    setAnchor(i);
    apply(aloneOf(chapters, picked, i));
  };
  const tick = (i: number) => {
    setAnchor(i);
    apply(tickOf(chapters, picked, i));
  };
  const run = (i: number) => {
    const from = anchor ?? touchedBy(chapters, picked)?.[0] ?? i;
    setAnchor(from);
    apply(runOf(chapters, from, i));
  };
  const typeIn = (end: "from" | "to", v: string) => {
    const next = { ...text, [end]: v };
    setText(next);
    setSaid(false);
    const t = typedPart(next, L);
    if ("wrong" in t) return onPick({ value: undefined, blocked: true, state: next });
    const p = "span" in t ? t.span : undefined;
    setPart(isWhole(p, L) ? (spanOf(stays, L) ?? p) : p);
    setDrawing(false);
    onPick({ value: rangeOf(p, L), state: next });
  };
  const whole = () => {
    setPart(undefined);
    setText(textOf(undefined));
    setSaid(false);
    setOpen(false);
    // The button just pressed goes, so the keyboard stays beside where it was.
    if (onlyChoice) title.current?.focus();
    onWhole();
  };

  const title = useRef<HTMLHeadingElement>(null);
  // The list keeps the part's first chapter in view, whichever control moved it.
  const list = useRef<HTMLDivElement>(null);
  const first = touchedBy(chapters, picked)?.[0];
  useEffect(() => {
    const box = list.current;
    const row = first === undefined ? undefined : (box?.children[first] as HTMLElement | undefined);
    if (!box || !row) return;
    if (
      row.offsetTop < box.scrollTop ||
      row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight
    )
      box.scrollTop = row.offsetTop - 4;
  }, [first, picked?.from, picked?.to]);

  const start = offer?.start;
  const startOffer =
    start !== undefined && part?.from !== start ? (
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
        {x.t("question.section.linkStart", { at: show(start) })}
        <span aria-hidden>·</span>
        <Button
          variant="link"
          size="xs"
          className="px-0 underline decoration-primary/50"
          onClick={() => {
            setOpen(true);
            if (L === undefined) return typeIn("from", lengthText(start));
            apply({ from: start, to: part !== undefined && part.to > start ? part.to : L });
          }}
        >
          {x.t("question.section.useAsStart")}
        </Button>
      </p>
    ) : null;
  const heading = (
    <h3
      ref={title}
      tabIndex={onlyChoice ? -1 : undefined}
      className="rounded-sm text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      id={`${id}-name`}
    >
      <SectionIcon id="part" className="me-1.5 inline-block align-text-bottom" />
      {name}
      {onlyChoice ? null : (
        <span className="ms-1.5 text-xs font-normal text-muted-foreground">
          {x.t("question.section.optional")}
        </span>
      )}
    </h3>
  );

  if (!open && L !== undefined)
    return (
      <section className="flex flex-col gap-1.5" aria-labelledby={`${id}-name`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            {heading}
            <p className="text-sm text-muted-foreground tabular-nums">
              {chapters.length
                ? x.t("question.section.wholeChapters", {
                    length: show(L),
                    count: chapters.length,
                  })
                : x.t("question.section.whole", { length: show(L) })}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            {x.t("question.section.pick")}
          </Button>
        </div>
        {startOffer}
      </section>
    );

  const summary = () => {
    if (L === undefined) return null;
    if (wrong) return said ? x.t("question.section.fix") : null;
    if (!picked) return x.t("question.section.whole", { length: show(L) });
    const what = whatOf(chapters, names, picked);
    const to = Math.min(picked.to, L);
    return (
      <>
        <span className="font-semibold">{x.t(`question.section.what.${what.key}`, what)}</span>
        {" · "}
        {x.t("question.section.times", {
          from: show(picked.from),
          to: show(to),
          length: show(to - picked.from),
          total: show(L),
        })}
        {size && !drawing
          ? ` · ${x.t(`picker.size.${sizeWord(size)}`, { size: x.bytes(size.bytes) })}`
          : null}
      </>
    );
  };

  const listKeys = (e: React.KeyboardEvent) => {
    const go = (to: number) => {
      e.preventDefault();
      setActive(Math.max(0, Math.min(chapters.length - 1, to)));
    };
    if (e.key === "ArrowDown") go(active + 1);
    else if (e.key === "ArrowUp") go(active - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(chapters.length - 1);
    else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) run(active);
      else if (e.key === " ") tick(active);
      else alone(active);
    }
  };

  const field = (end: "from" | "to") => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${end}`} className="text-xs font-normal text-muted-foreground">
        {x.t(end === "from" ? "question.section.start" : "question.section.end")}
      </Label>
      <Input
        id={`${id}-${end}`}
        className="h-8 w-[calc(7rem*var(--words))] font-mono tabular-nums"
        dir="ltr"
        inputMode="decimal"
        autoComplete="off"
        placeholder={
          end === "from"
            ? "0:00"
            : L !== undefined
              ? lengthText(L)
              : x.t("question.section.endOpen")
        }
        value={text[end]}
        aria-invalid={wrongShown && wrong?.field === end}
        aria-describedby={`${id}-fields`}
        onChange={(e) => typeIn(end, e.target.value)}
        onBlur={() => {
          setSaid(true);
          // A good time reads back as h:mm:ss once its field is left; an empty one stays empty.
          const t = typedPart(text, L);
          // Times left at the whole read as the part that stands instead.
          if (stays && !("wrong" in t) && isWhole("span" in t ? t.span : undefined, L))
            return apply(undefined);
          if ("span" in t && text[end].trim() !== "")
            setText((was) => ({ ...was, [end]: textOf(t.span)[end] }));
        }}
      />
    </div>
  );

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-name`}>
      {/* As high as its button, which comes with the first pick. */}
      <div className="flex min-h-6 items-center justify-between gap-3">
        {heading}
        {/* Unfolded with the whole item kept, there is nothing to go back to. */}
        {L !== undefined &&
        stays === undefined &&
        !(onlyChoice && picked === undefined && wrong === undefined) ? (
          <Button variant="outline" size="xs" onClick={whole}>
            {x.t("question.section.wholeInstead")}
          </Button>
        ) : null}
      </div>
      {L !== undefined ? (
        <p
          role="status"
          className={cn("min-h-5 text-sm tabular-nums", wrong && "text-muted-foreground")}
        >
          {summary()}
        </p>
      ) : null}
      {startOffer}
      {L !== undefined ? (
        <Timeline
          length={L}
          chapters={chapters}
          labels={names.map((n) => n.label)}
          tips={names.map((n) => (n.number ? `${n.number} · ${n.title}` : n.title))}
          span={picked ?? { from: 0, to: L }}
          picked={picked !== undefined}
          show={show}
          preview={(p) => apply(p, false)}
          commit={(p) => apply(p)}
          onChapter={(i, shift) => (shift ? run(i) : alone(i))}
          onRun={(a, b) => {
            setAnchor(a);
            apply(runOf(chapters, a, b));
          }}
        />
      ) : null}
      {L !== undefined ? (
        <p className="-mt-1.5 text-xs text-muted-foreground">
          {x.t("question.section.timelineHint", { chapters: chapters.length ? "yes" : "no" })}
        </p>
      ) : null}
      {chapters.length ? (
        <>
          <p className="text-xs text-muted-foreground" id={`${id}-how`}>
            {x.t("question.section.hint")}
          </p>
          <div
            ref={list}
            role="listbox"
            aria-multiselectable
            aria-label={x.t("question.section.chapters")}
            aria-describedby={`${id}-how`}
            aria-activedescendant={`${id}-ch-${active}`}
            tabIndex={0}
            onKeyDown={listKeys}
            className="group relative max-h-48 overflow-auto rounded-lg border outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            {chapters.map((c, i) => {
              const share = shareOf(c, picked);
              return (
                <div
                  key={i}
                  id={`${id}-ch-${i}`}
                  role="option"
                  aria-selected={share === "all"}
                  aria-description={share === "some" ? x.t("question.section.partly") : undefined}
                  onClick={(e) => {
                    setActive(i);
                    if (e.shiftKey) run(i);
                    else alone(i);
                  }}
                  className={cn(
                    "grid cursor-pointer grid-cols-[24px_24px_minmax(0,1fr)_auto_auto] items-center gap-x-2 border-b py-1.5 ps-1.5 pe-3 text-sm transition-colors select-none last:border-b-0 hover:bg-muted/50",
                    share === "all" && "bg-primary/10 hover:bg-primary/15",
                    share === "some" && "bg-primary/5 hover:bg-primary/10",
                    i === active &&
                      "group-focus-visible:outline-2 group-focus-visible:-outline-offset-2 group-focus-visible:outline-ring",
                  )}
                >
                  {/* The tick: its own 24 px target, which takes every chapter between. */}
                  <span
                    aria-hidden
                    data-tick
                    className="flex size-6 items-center justify-center"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActive(i);
                      if (e.shiftKey) run(i);
                      else tick(i);
                    }}
                  >
                    {share === "some" ? (
                      <span className="flex size-4 items-center justify-center rounded-[5px] bg-primary text-primary-foreground">
                        <MinusIcon className="size-3.5" />
                      </span>
                    ) : (
                      <CheckMark checked={share === "all"} />
                    )}
                  </span>
                  <span className="text-muted-foreground tabular-nums">{names[i]!.number}</span>
                  <span className="truncate" title={c.title}>
                    {names[i]!.title}
                  </span>
                  <span className="w-[calc(4rem*var(--words))] text-end text-muted-foreground tabular-nums">
                    {show(c.start)}
                  </span>
                  <span className="w-14 text-end text-muted-foreground tabular-nums">
                    {show(c.end - c.start)}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {x.t(chapters.length ? "question.section.orType" : "question.section.type")}
      </p>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        {field("from")}
        {field("to")}
        <p
          id={`${id}-fields`}
          className={cn("pb-2 text-xs", wrongShown ? "text-destructive" : "text-muted-foreground")}
        >
          {wrongShown ? wrong.words : x.t("question.section.format")}
        </p>
      </div>
      {cut && rangeOf(shown, L) !== undefined && !wrongShown ? (
        <Label row className="cursor-pointer items-start gap-2 text-sm">
          <Checkbox className="mt-0.5" checked={cut.exact} onCheckedChange={(v) => cut.set(v)} />
          <span className="flex flex-col gap-0.5">
            {x.t("question.section.exact")}
            <span className="text-xs text-muted-foreground">
              {x.t("question.section.exactOff")}
            </span>
          </span>
        </Label>
      ) : null}
    </section>
  );
}

// The whole item as a bar, each chapter a block as long as it runs, named
// where it takes more than 3 % of it and 24 px, the part shaded, and its two
// ends as edges that drag to any second and stick to a chapter's edge within
// 8 px (Alt: they don't). A click on a block takes that chapter alone, a
// Shift-click every chapter from the anchor, a drag across blocks the
// chapters it crosses; with no chapters, a drag across the bar marks a part.
// Each edge is a slider: the arrows move it a second, with Shift a minute.
// Time runs left to right in every language, as a player's bar does.
function Timeline({
  length: L,
  chapters,
  labels,
  tips,
  span,
  picked,
  show,
  preview,
  commit,
  onChapter,
  onRun,
}: {
  length: number;
  chapters: ReadonlyArray<Chapter>;
  labels: ReadonlyArray<string>;
  tips: ReadonlyArray<string>;
  span: Span;
  picked: boolean;
  show: (ms: number) => string;
  /** Draws a part while a drag goes on, sending nothing. */
  preview: (p: Span) => void;
  commit: (p: Span) => void;
  onChapter: (i: number, shift: boolean) => void;
  onRun: (a: number, b: number) => void;
}) {
  const x = useText();
  const bar = useRef<HTMLDivElement>(null);
  const last = useRef<Span>(span);
  const [tip, setTip] = useState<{ at: number; text: string }>();
  // The edge a pointer holds, drawn where the pointer is, between seconds too.
  const [held, setHeld] = useState<{ edge: "from" | "to"; at: number }>();
  const drawn = (k: "from" | "to") => (held?.edge === k ? held.at : span[k]);
  const tipRef = useRef<HTMLDivElement>(null);
  // The bar's width, so a block names its chapter only where the name fits.
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const b = bar.current;
    if (!b) return;
    const o = new ResizeObserver(([e]) => e && setRoom(e.contentRect.width));
    o.observe(b);
    return () => o.disconnect();
  }, []);
  last.current = span;
  // The tip, centred on its time but held inside the bar near either end.
  useLayoutEffect(() => {
    const el = tipRef.current;
    const b = bar.current;
    if (!el || !b || !tip) return;
    const w = b.clientWidth;
    el.style.left = `${Math.max(0, Math.min(w - el.offsetWidth, (tip.at / L) * w - el.offsetWidth / 2))}px`;
  });
  const pc = (ms: number) => `${(Math.min(L, Math.max(0, ms)) / L) * 100}%`;
  const width = () => bar.current!.getBoundingClientRect().width;
  const exactly = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.max(0, Math.min(L, ((clientX - r.left) / r.width) * L));
  };
  const at = (clientX: number) => second(exactly(clientX), L);

  const onBar = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset["edge"] || e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const s0 = at(e.clientX);
    const a = chapterAt(chapters, s0);
    let dragged = false;
    let p: Span | undefined;
    let b = a;
    el.onpointermove = (ev) => {
      const s1 = at(ev.clientX);
      if (chapters.length) {
        b = chapterAt(chapters, s1);
        if ((b === a && !dragged) || a < 0 || b < 0) return;
        dragged = true;
        p = runOf(chapters, a, b);
      } else {
        if (Math.abs(ev.clientX - e.clientX) < 3 && !dragged) return;
        dragged = true;
        const lo = Math.min(s0, s1);
        p = { from: lo, to: Math.min(L, Math.max(s0, s1, lo + 1000)) };
      }
      preview(p);
    };
    el.onpointerup = (ev) => {
      el.onpointermove = null;
      el.onpointerup = null;
      if (dragged && p) return chapters.length ? onRun(a, b) : commit(p);
      if (chapters.length && a >= 0) onChapter(a, ev.shiftKey);
    };
  };
  const onEdge = (k: "from" | "to") => (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    setHeld({ edge: k, at: span[k] });
    // Held where it was pressed, not by its middle: its target is wider than it is drawn.
    const drawnAt = el.getBoundingClientRect();
    const grip = e.clientX - drawnAt.left - drawnAt.width / 2;
    el.onpointermove = (ev) => {
      const there = exactly(ev.clientX - grip);
      const near = (8 / width()) * L;
      const to = draggedTo(last.current, k, there, chapters, L, near, ev.altKey);
      const p = to.part;
      last.current = p;
      setHeld({ edge: k, at: to.drawn });
      setTip({ at: p[k], text: show(p[k]) });
      preview(p);
    };
    el.onpointerup = el.onpointercancel = () => {
      el.onpointermove = el.onpointerup = el.onpointercancel = null;
      setHeld(undefined);
      setTip(undefined);
      commit(last.current);
    };
  };
  const onKey = (k: "from" | "to") => (e: React.KeyboardEvent) => {
    const p = stepped(span, k, e.key, e.shiftKey, L);
    if (p === undefined) return;
    e.preventDefault();
    setTip({ at: p[k], text: show(p[k]) });
    commit(p);
  };
  const hover = (e: React.PointerEvent) => {
    if (held || !chapters.length) return;
    const ms = at(e.clientX);
    const i = chapterAt(chapters, ms);
    if (i >= 0) setTip({ at: ms, text: `${tips[i]} · ${show(chapters[i]!.start)}` });
  };
  const edge = (k: "from" | "to") => (
    <div
      data-edge={k}
      role="slider"
      tabIndex={0}
      aria-label={x.t(k === "from" ? "question.section.startEdge" : "question.section.endEdge")}
      aria-valuemin={0}
      aria-valuemax={L}
      aria-valuenow={Math.min(L, span[k])}
      aria-valuetext={show(span[k])}
      aria-orientation="horizontal"
      onPointerDown={onEdge(k)}
      onKeyDown={onKey(k)}
      onFocus={() => setTip({ at: span[k], text: show(span[k]) })}
      onBlur={() => setTip(undefined)}
      style={{ left: pc(drawn(k)) }}
      // 6 px drawn, a 24 px target.
      className="absolute -top-1 -bottom-1 z-10 w-1.5 -translate-x-1/2 cursor-ew-resize touch-none rounded-full bg-foreground outline-none after:absolute after:-inset-x-[9px] after:inset-y-0 focus-visible:ring-3 focus-visible:ring-ring"
    />
  );
  return (
    <div dir="ltr" className="flex flex-col gap-1 pt-1">
      <div
        ref={bar}
        data-timeline
        className="relative h-10 cursor-pointer touch-none select-none"
        onPointerDown={onBar}
        onPointerMove={hover}
        onPointerLeave={() => !held && setTip(undefined)}
      >
        <div className="absolute inset-0 flex overflow-hidden rounded-md">
          {(chapters.length ? chapters : [{ start: 0, end: L }]).map((c, i) => (
            <div
              key={i}
              data-block={chapters.length ? i : undefined}
              style={{ width: pc(c.end - c.start) }}
              className={cn(
                "relative h-full shrink-0 border-e border-background last:border-e-0",
                i % 2 ? "bg-foreground/15" : "bg-foreground/10",
              )}
            >
              {chapters.length &&
              (c.end - c.start) / L > 0.03 &&
              ((c.end - c.start) / L) * room >= 24 ? (
                <span className="pointer-events-none absolute start-1 top-1 text-2xs text-foreground/80 tabular-nums">
                  {labels[i]!.slice(0, 3)}
                </span>
              ) : null}
            </div>
          ))}
        </div>
        {picked ? (
          <div
            data-part
            className="pointer-events-none absolute inset-y-0 rounded-sm border-y-2 border-primary bg-primary/35"
            style={{
              left: pc(drawn("from")),
              width: `calc(${pc(drawn("to"))} - ${pc(drawn("from"))})`,
            }}
          />
        ) : null}
        {edge("from")}
        {edge("to")}
        {tip ? (
          <div
            role="presentation"
            ref={tipRef}
            className="pointer-events-none absolute -top-8 z-20 max-w-full truncate rounded-md bg-foreground px-2 py-0.5 text-xs whitespace-nowrap text-background tabular-nums dark:border dark:bg-popover dark:text-popover-foreground"
          >
            {tip.text}
          </div>
        ) : null}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{show(0)}</span>
        <span>{show(Math.round(L / 2000) * 1000)}</span>
        <span>{show(L)}</span>
      </div>
    </div>
  );
}

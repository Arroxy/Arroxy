// A screen's main area with a side pane, such as the queue and a task's
// details. Side by side while the main area keeps its minimum beside the
// pane, with a border the user drags; in less room, the pane is a page
// over the main area, with Back where close was. Which one is decided
// by the room this area has, not the window's width, so a collapsed sidebar
// gives the pane its room. Neither the main area nor the pane ever remounts
// when the pane opens, moves between beside and page, or the window resizes,
// so a half-made answer or an edit in the pane, and the queue's scroll and
// filters, stay; focus stays where it was in the pane too.
// When the pane closes, or stops being a page, with focus nowhere,
// focus goes back to what the main area last had focused, such as the row
// the pane details; a list row redrawn since (it moved section) is found
// again by its key.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePanelRef } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { PaneForm } from "@/components/pane";
import { Covered } from "@/components/cover";
import { rowKeyOf, rowOf } from "@/components/list-grid";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { TopArea } from "@/view/topRow";

// Sizes in rem, so they follow the window's zoom: the main area's minimum
// beside the pane, the pane's minimum, and its usual width (DESIGN.md, One
// width for every pane).
const mainMin = 25;
const sideUsual = 36;
// What a pane with the main thing leaves the main area, as a list's page beside its video.
const mainBesideLarge = 27.5;
/** The narrowest a pane or a page beside a list is shown, in rem (DESIGN.md, One width for every pane). */
export const paneMin = 20;

// The pane's width in rem, one for every pane but one beside a list's own page, whose large video
// has another: a convenience of this window, kept per device.
const widthKeys = { usual: "arroxy.split.pane", large: "arroxy.split.list" } as const;
const savedWidth = (of: keyof typeof widthKeys) => {
  try {
    const n = Number(localStorage.getItem(widthKeys[of]));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
};
const keepWidth = (of: keyof typeof widthKeys, rem: number | undefined) => {
  try {
    if (rem === undefined) localStorage.removeItem(widthKeys[of]);
    else localStorage.setItem(widthKeys[of], rem.toFixed(2));
  } catch {
    // Not kept: the next start opens the pane at its usual width.
  }
};

/** The width an element is laid out at, in rem, measured before paint and on every resize. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // The element may come later than the component, or another take its place.
  const seen = useRef<{ readonly el: HTMLElement; readonly end: () => void }>(undefined);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- any draw may bring the element, and the same one is measured once
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === (seen.current?.el ?? null)) return;
    seen.current?.end();
    seen.current = undefined;
    if (!el) return;
    const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    setWidth(el.getBoundingClientRect().width / rem());
    const o = new ResizeObserver(([e]) => e && setWidth(e.contentRect.width / rem()));
    o.observe(el);
    seen.current = { el, end: () => o.disconnect() };
  });
  useLayoutEffect(
    () => () => {
      seen.current?.end();
      seen.current = undefined;
    },
    [],
  );
  return [ref, width] as const;
}

/** Where a page shows: not open, beside its main area, or as a page over it. */
export type Form = "closed" | "beside" | "page";

/**
 * Where a page shows in the room an area has, and where focus goes as it
 * moves. Put `ref` on the area, which holds both the main area and the page,
 * and spread `mainProps` on the main area, the part a page covers: covered,
 * it is laid out as it was but invisible and out of reach.
 *
 * The page shows beside the main area while the area's `width` (rem) keeps
 * `mainMin` beside the page's minimum (`beside`, whether or not it is open);
 * unmeasured, before the first layout, counts as beside, so nothing covers or
 * takes focus yet. `form` is where an open page is. As it covers the main
 * area, focus there or on nothing goes to `page()`, the element that takes it;
 * as it stops covering, focus on nothing, or left in a page that closed, goes
 * `home()`, such as the row the page showed, as does focus left in a popup
 * that is closing as the page does. Focus anywhere else, such as on the
 * sidebar or a find field that opened the page, stays.
 *
 * Wrap the main area's content in `Covered.Provider value={cover}`: as a page
 * covers it, every popup opened from it (a popover or a menu) closes, its
 * focus going to `page()` instead of back to its trigger, now out of reach.
 */
export function useCover({
  mainMin,
  open,
  page,
  home,
}: {
  mainMin: number;
  /** Whether a page is open: beside, or over the main area in less room. */
  open: boolean;
  page: () => HTMLElement | null;
  home: () => void;
}) {
  const [ref, width] = useWidth();
  const main = useRef<HTMLDivElement>(null);
  const beside = width === 0 || width >= mainMin + paneMin;
  const form: Form = !open ? "closed" : beside ? "beside" : "page";
  const was = useRef(form);
  useLayoutEffect(() => {
    const from = was.current;
    was.current = form;
    if (from === form) return;
    const at = document.activeElement;
    const none = !at || at === document.body;
    const p = page();
    if (form === "page") {
      if (none || main.current?.contains(at)) p?.focus();
    } else if (
      none ||
      // Left in a popup that is closing, such as the sidebar sliding away
      // after the Escape before this one, focus is on nothing that stays.
      (from === "page" && form === "closed" && (p?.contains(at) || !!at.closest("[data-closed]")))
    )
      home();
  });
  const covered = form === "page";
  const mainProps = { ref: main, inert: covered, className: covered ? "invisible" : "" };
  const pageNow = useRef(page);
  pageNow.current = page;
  const cover = useMemo(() => (covered ? () => pageNow.current() : undefined), [covered]);
  return { ref, width, beside, form, mainProps, cover };
}

/**
 * Puts the pane's one DOM node wherever it is shown. Moving a node drops
 * the focus inside it, so the control that had it gets it back.
 */
function Host({ node, kept }: { node: HTMLElement; kept: { current: HTMLElement | undefined } }) {
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      ref={(el) => {
        if (!el || node.parentElement === el) return;
        el.append(node);
        const at = document.activeElement;
        if ((!at || at === document.body) && kept.current && node.contains(kept.current))
          kept.current.focus({ preventScroll: true });
      }}
    />
  );
}

/**
 * What is drawn once and moves between places, such as beside and over the
 * main area, without remounting: put `drawn` where it always is, and `host`
 * where it shows now. `node` holds it, and can take the focus itself.
 */
export function useMoving() {
  const [node] = useState(() => {
    const n = document.createElement("div");
    n.className = "flex min-h-0 min-w-0 flex-1 flex-col outline-none";
    // A page focuses the pane itself, so focus there is kept like any in it.
    n.tabIndex = -1;
    return n;
  });
  // The control in it that last had focus, given back when the node moves.
  const kept = useRef<HTMLElement>(undefined);
  useLayoutEffect(() => {
    const onIn = (e: FocusEvent) => (kept.current = e.target as HTMLElement);
    // Focus leaving for somewhere else is the user's: a move leaves it on nothing.
    const onOut = (e: FocusEvent) => {
      if (e.relatedTarget && !node.contains(e.relatedTarget as Node)) kept.current = undefined;
    };
    node.addEventListener("focusin", onIn);
    node.addEventListener("focusout", onOut);
    return () => {
      node.removeEventListener("focusin", onIn);
      node.removeEventListener("focusout", onOut);
    };
  }, [node]);
  return {
    node,
    drawn: (what: React.ReactNode) => createPortal(what, node),
    host: <Host node={node} kept={kept} />,
  };
}

export function Split({
  main,
  side,
  label,
  back,
  large = false,
  under = false,
}: {
  main: React.ReactNode;
  /** The pane, or nothing while none is open. */
  side: React.ReactNode;
  /** The pane's accessible name. */
  label: string;
  /** Where the page's Back leads, as its accessible name ("Back to Downloads"); the pane's own frame closes it. */
  back: string;
  /** The pane holds the main thing, such as a lesson's video beside its course: it takes what a narrow main area leaves until the person drags it, to a width of its own. */
  large?: boolean;
  /** Something covers all of it, such as a video that fills the page: it waits as it is, out of reach. */
  under?: boolean;
}) {
  const x = useText();
  const pane = usePanelRef();
  // The pane renders once, into this node, which moves between beside and page.
  const { node, drawn, host } = useMoving();
  // The main area's last focus, and its row's key in case the row is redrawn.
  const home = useRef<{ el: HTMLElement; key: string | undefined }>(undefined);
  const { ref, width, form, mainProps, cover } = useCover({
    mainMin,
    open: !!side,
    page: () => node,
    home: () => {
      const h = home.current;
      if (!h) return;
      (h.el.isConnected ? h.el : h.key === undefined ? null : rowOf(ref.current, h.key))?.focus();
    },
  });
  const rem = (n: number) => `${n}rem`;
  const its = large ? "large" : "usual";
  const usual = large ? Math.max(paneMin, width - mainBesideLarge) : sideUsual;
  // The panels remember a layout by their names, which would bring back the width of the page the pane
  // last stood beside: each time it comes it has a new one, and keeps that while it stands, as a panel
  // made anew would stop the video in it.
  const [came, setCame] = useState(0);
  const stands = form === "beside";
  const sideId = `side ${came}`;
  useLayoutEffect(() => {
    if (!stands) setCame((n) => n + 1);
  }, [stands]);
  // Beside another page its width is that one's; and one nobody dragged stays the widest as the
  // window grows.  A pane that only now comes is made at its width (`defaultSize`).
  const stood = useRef<string>(undefined);
  useLayoutEffect(() => {
    const was = stood.current;
    stood.current = form === "beside" ? its : undefined;
    if (was === undefined || form !== "beside") return;
    const saved = savedWidth(its);
    if (was !== its || (large && saved === undefined)) pane.current?.resize(rem(saved ?? usual));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as its page or its usual width changes
  }, [form, its, usual]);
  const paneForm = useMemo(() => ({ page: form === "page", back }), [form, back]);
  // One group always, so the main area keeps its place in the tree.
  return (
    <div
      ref={ref}
      inert={under}
      className={cn("relative flex min-h-0 min-w-0 flex-1", under && "invisible")}
      onFocus={(e) => {
        // Only the main area's own focus: the pane's bubbles here through its portal.
        if (!mainProps.ref.current?.contains(e.target)) return;
        home.current = { el: e.target, key: rowKeyOf(e.target) };
      }}
    >
      {drawn(
        <TopArea start={form === "page"}>
          <PaneForm.Provider value={paneForm}>{side}</PaneForm.Provider>
        </TopArea>,
      )}
      <ResizablePanelGroup
        orientation="horizontal"
        onLayoutChanged={(layout, meta) => {
          const pct = meta.requestedLayout?.[sideId] ?? layout[sideId];
          if (!meta.isUserInteraction || pct === undefined) return;
          keepWidth(its, (pct * width) / 100);
        }}
      >
        <ResizablePanel
          id="main"
          minSize={form === "beside" ? rem(mainMin) : 0}
          className="flex min-w-0"
          inert={mainProps.inert}
        >
          {/* Under a page, the main area waits as it was: laid out, scrolled, out of reach. */}
          <div {...mainProps} className={cn("flex min-w-0 flex-1", mainProps.className)}>
            <TopArea end={form !== "beside"}>
              <Covered.Provider value={cover}>{main}</Covered.Provider>
            </TopArea>
          </div>
        </ResizablePanel>
        {form === "beside" ? (
          <>
            <ResizableHandle
              aria-label={x.t("split.resize")}
              title={x.t("split.resizeHint")}
              disableDoubleClick
              onDoubleClick={() => {
                keepWidth(its, undefined);
                pane.current?.resize(rem(usual));
              }}
            />
            <ResizablePanel
              id={sideId}
              panelRef={pane}
              defaultSize={rem(savedWidth(its) ?? usual)}
              minSize={rem(paneMin)}
              groupResizeBehavior="preserve-pixel-size"
              className="flex min-w-0"
            >
              <aside
                data-ground="panel"
                className="flex min-w-0 flex-1 flex-col bg-background"
                aria-label={label}
              >
                {host}
              </aside>
            </ResizablePanel>
          </>
        ) : null}
      </ResizablePanelGroup>
      {form === "page" ? (
        // Focus lands on the pane inside the page, so the page's name is heard and Tab goes on to Back.
        <section
          data-page=""
          data-ground="panel"
          aria-label={label}
          className="absolute inset-0 flex min-w-0 flex-col bg-background"
        >
          {/* The window's page now, the screen's own heading under it out of reach. */}
          <h1 className="sr-only">{label}</h1>
          {host}
        </section>
      ) : null}
    </div>
  );
}

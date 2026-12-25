// A screen's frame: its bar with the sidebar's button and the screen's own
// controls, and a body that scrolls; and the titled groups of labelled rows
// settings-like screens are made of.
import { type ReactNode, useState } from "react";
import { RotateCcw } from "lucide-react";
import {
  FindScope,
  type FoundBy,
  hideWhenEmpty,
  useFind,
  useFound,
  useSearching,
} from "@/components/find";
import { Button } from "@/components/ui/button";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger, useNativeHint } from "@/components/ui/tooltip";
import { Shortcut, keysText } from "@/components/shortcut";
import { useText } from "@/i18n";
import { useTopRow } from "@/view/topRow";
import { cn } from "@/lib/utils";
import { keysOf } from "@/commands/dispatch";

// Whether a focus came from the sidebar as a sheet, which hands it back as
// it closes, rather than from the person moving it.
const fromSheet = (e: Event) =>
  e instanceof FocusEvent &&
  (e.relatedTarget === null ||
    (e.relatedTarget instanceof Element &&
      e.relatedTarget.closest("[data-sidebar=sidebar][data-mobile=true]") !== null));

/**
 * Hides or shows the sidebar; its hint names the shortcut. The hint stays
 * closed when the closing sheet gives this button the focus, as after a
 * pick, where it would cover the picked screen's first row.
 */
export function SidebarToggle() {
  const x = useText();
  const { state, isMobile, openMobile } = useSidebar();
  const [hint, setHint] = useState(false);
  const shown = isMobile ? openMobile : state !== "collapsed";
  const label = x.t(shown ? "nav.hideSidebar" : "nav.showSidebar");
  const native = useNativeHint(`${label} (${keysText(keysOf("sidebar.toggle"))})`);
  return (
    <Tooltip
      open={hint}
      onOpenChange={(next, d) =>
        setHint(next && !(d.reason === "trigger-focus" && fromSheet(d.event)))
      }
    >
      <TooltipTrigger render={<SidebarTrigger aria-label={label} />} title={native} />
      <TooltipContent className="flex items-center gap-2">
        {label}
        <Shortcut keys={keysOf("sidebar.toggle")} />
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The bar across the top of a screen the sidebar lists. Its title is the
 * highlighted sidebar item's, so it shows only while the sidebar is
 * collapsed to icons or, in a narrow window, out of sight; screen readers
 * always hear it.
 */
export function ScreenBar({
  title,
  children,
  className,
}: {
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  const { state, isMobile } = useSidebar();
  const top = useTopRow();
  return (
    // The `bar` container a screen's Find (components/find-box.tsx) sizes by
    // and opens over; the title gives way to the bar's controls.
    <header
      className={cn(
        "@container/bar relative flex min-h-12 items-center gap-2 border-b px-(--row-pad) py-1.5 [--row-pad:0.5rem]",
        top,
        className,
      )}
    >
      <SidebarToggle />
      <h1
        className={cn(
          "min-w-0 truncate text-base font-semibold",
          !isMobile && state !== "collapsed" && "sr-only",
        )}
      >
        {title}
      </h1>
      {children}
    </header>
  );
}

/**
 * The side padding that keeps a screen's list, and each row of controls over
 * it, in one centred column of at most 60rem (DESIGN.md, Layout), 1rem from
 * the edges in less room. On the full-width element itself, so its border, its
 * ground and its scrollbar still reach the edges.
 */
export const column = "px-[max(1rem,calc((100%-60rem)/2))]";
/**
 * `column` for a list that scrolls itself and whose rows pad their own ends by
 * 0.5rem. Its rows are held to the column's width rather than padded at their
 * end, so a scrollbar that takes room (Windows, Linux) takes it from beside the
 * column where there is some; in less room it shortens the rows.
 */
export const columnOfRows = "ps-[max(0.5rem,calc((100%-61rem)/2))] pe-2 *:max-w-[61rem]";
export function Page({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ScreenBar title={title}>
        <div className="ms-auto flex flex-wrap gap-2 pe-2">{actions}</div>
      </ScreenBar>
      <div data-ground="stage" className="min-h-0 flex-1 overflow-y-auto">
        {children}
      </div>
    </div>
  );
}

export function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const finding = useFind() !== "";
  return (
    <section className={cn(finding && hideWhenEmpty)}>
      <h2 className="px-1 text-base font-semibold">{title}</h2>
      {hint ? <p className="px-1 text-xs text-muted-foreground">{hint}</p> : null}
      <div className="mt-3 divide-y rounded-lg border">
        <FindScope title={title}>{children}</FindScope>
      </div>
    </section>
  );
}

/** Beside a setting's name while the user has set it: puts it back to what Arroxy ships. */
export function ResetMark({
  label,
  onReset,
}: {
  readonly label: string;
  readonly onReset: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            className="text-muted-foreground"
            aria-label={label}
            onClick={onReset}
          />
        }
      >
        <RotateCcw aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * One setting: its name, a line or two saying what it does, and its control
 * at the end. `reset`, for a row the user set, shows a
 * reset mark beside the name, whose accessible name is `reset.label`.
 * `icon`, for a row that is about a thing with a mark, goes before them.
 * `values` and `also`: what a search finds it by, beside what it shows.
 */
export function Row({
  label,
  hint,
  icon,
  reset,
  values,
  also,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  reset?: { readonly label: string; readonly onReset: () => void } | undefined;
  children?: ReactNode;
} & Pick<FoundBy, "values" | "also">) {
  const found = useFound(label, { hint, values, also });
  const name = typeof label === "string" ? label : "";
  // Drawn by a search, over every page, a row it hides has no control, which costs the most there.
  // One that has stood here with no search on keeps its own, with what is typed in it and not saved.
  const searching = useSearching();
  const [before, setBefore] = useState(!searching);
  if (!searching && !before) setBefore(true);
  if (found.hidden && !before) return <div data-found={name} hidden />;
  return (
    <div
      data-found={name}
      {...found}
      className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 transition-colors"
    >
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
        {icon ? (
          <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&>*]:size-4">
            {icon}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex min-h-6 items-center gap-1 text-sm font-medium">
            {label}
            {reset ? <ResetMark {...reset} /> : null}
          </div>
          {hint ? <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div> : null}
        </div>
      </div>
      {children === undefined ? null : (
        <div data-control className="contents">
          {children}
        </div>
      )}
    </div>
  );
}

// Never the hidden input Base UI keeps beside a control of its own.
const focusable =
  ":is(button:not(:disabled), input:not(:disabled, [aria-hidden=true]), textarea, [role=switch], [role=combobox], [tabindex='0'])";

/**
 * What a found row's control focuses: the picked one of a group of radios,
 * else the control's first focusable part, a `Row`'s never its reset mark; else, for a row of another kind, its first focusable part.
 */
export const rowControl = (row: HTMLElement) =>
  row.querySelector<HTMLElement>(
    "[data-control] :is([role=radio][aria-checked=true], :checked[type=radio]:not([aria-hidden=true]))",
  ) ??
  row.querySelector<HTMLElement>(`[data-control] ${focusable}`) ??
  row.querySelector<HTMLElement>(focusable);

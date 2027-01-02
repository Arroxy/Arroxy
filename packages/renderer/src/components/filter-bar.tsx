// The parts a list's screen narrows it with, which know nothing of what the
// list holds: its chips, one picked at a time, each with how many it holds;
// the menu of filters; and a chip for each filter picked, which its ✕ takes
// off.  The screen gives the words, the counts and what a pick does.
import { ListFilter, type LucideIcon, X } from "lucide-react";
import { Fragment, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";

/** A dot on an icon that stands for more than it shows, as a filter that is on. */
export const Mark = () => (
  <span
    className="pointer-events-none absolute end-0.5 top-0.5 size-1.5 rounded-full bg-primary"
    aria-hidden
  />
);

export type ChipOption<K extends string> = {
  readonly key: K;
  readonly label: string;
  /** How many it holds; none until known. */
  readonly count: number | undefined;
  /** What it counts, for a screen reader, after the count. */
  readonly unit: string;
  /** What it holds waits for the person: its count is amber. */
  readonly warn?: boolean;
  /** Stands for its name in little room; one without keeps its name. */
  readonly icon?: LucideIcon;
};

/**
 * Whether a bar's line lacks the room for all it holds at its full length:
 * put `ref` on the bar, whose last child wraps under its first when it does.
 * Measured before paint, again on every width, and when `words`, what the
 * line says, change.
 */
export function useShort(words: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [short, setShort] = useState(false);
  // A new width draws it again also where it was at full length, which alone draws nothing.
  const [, setWidth] = useState(0);
  useLayoutEffect(() => setShort(false), [words]);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- what it measures changes with any draw, and it only ever sets `short` once
  useLayoutEffect(() => {
    const [first, last] = [ref.current?.firstElementChild, ref.current?.lastElementChild];
    if (short || !first || !last || first === last) return;
    if (last.getBoundingClientRect().top >= first.getBoundingClientRect().bottom) setShort(true);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.offsetWidth;
    const watch = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      setWidth(width);
      setShort(false);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, short] as const;
}

/** A bar's chips; `short`: each but the picked one says its icon in place of its name. */
export function Chips<K extends string>({
  label,
  options,
  picked,
  onPick,
  short,
  wrap = false,
}: {
  label: string;
  short: boolean;
  /** For chips that may be more than a wide bar holds: they wrap in any room, not only a phone's. */
  wrap?: boolean;
  options: ReadonlyArray<ChipOption<K>>;
  picked: K;
  onPick: (to: K) => void;
}) {
  const x = useText();
  return (
    <ToggleGroup
      value={[picked]}
      onValueChange={(v) => v[0] && onPick(v[0] as K)}
      size="sm"
      variant="outline"
      spacing={0}
      aria-label={label}
      data-chips=""
      // In a phone's room the chips tighten, then wrap within their group.  Each
      // then has a whole border of its own, laid over its neighbours', so a
      // line that starts with one is closed there too.
      className={cn(
        "min-w-0 @max-lg/bar:flex-wrap @max-lg/bar:ps-px @max-lg/bar:pt-px @max-lg/bar:*:-ms-px @max-lg/bar:*:-mt-px @max-lg/bar:*:border-s!",
        wrap && "flex-wrap ps-px pt-px *:-ms-px *:-mt-px *:border-s!",
        "*:aria-pressed:z-1",
      )}
    >
      {options.map((o) => (
        <Chip key={o.key} value={o.key} hint={short && o.icon && o.key !== picked ? o.label : null}>
          {short && o.icon && o.key !== picked ? (
            <>
              <o.icon aria-hidden className={cn(o.warn && o.count && "text-warning")} />
              <span className="sr-only">{o.label}</span>
            </>
          ) : (
            o.label
          )}
          {o.count === undefined ? null : (
            // The count and what it counts are part of the name, whose visible words stay first.
            <>
              <span
                className={cn(
                  "text-xs text-muted-foreground tabular-nums",
                  o.warn && o.count > 0 && "text-warning",
                )}
              >
                {" "}
                {x.number(o.count)}
              </span>
              <span className="sr-only"> {o.unit}</span>
            </>
          )}
        </Chip>
      ))}
    </ToggleGroup>
  );
}

/** One chip, with its name as its tooltip where it shows an icon for it. */
function Chip({
  value,
  hint,
  children,
}: {
  value: string;
  hint: string | null;
  children: ReactNode;
}) {
  return (
    // One control whichever it shows, so focus stays on it as its name comes and goes.
    <Hinted
      hint={hint ?? ""}
      open={hint === null ? false : undefined}
      render={<ToggleGroupItem value={value} className="@max-lg/bar:px-1.5!" />}
    >
      {children}
    </Hinted>
  );
}

export type FilterGroup = {
  readonly key: string;
  readonly label: string;
  readonly options: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly count?: number | undefined;
  }>;
} & (
  | {
      readonly many: true;
      readonly picked: ReadonlyArray<string>;
      readonly onPick: (to: ReadonlyArray<string>) => void;
    }
  | { readonly many?: false; readonly picked: string; readonly onPick: (to: string) => void }
);

/**
 * The filters' button and menu: each group's options, any number of them
 * picked or one alone.  `useGroups` is called as the menu opens, so what it
 * reads, such as counts, is read then.  `on`: whether any filter is.
 */
export function FilterMenu({
  on,
  useGroups,
}: {
  on: boolean;
  useGroups: () => ReadonlyArray<FilterGroup>;
}) {
  const x = useText();
  return (
    <DropdownMenu>
      <Hinted
        hint={x.t("queue.filters")}
        render={
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="icon"
                className="relative size-8 shrink-0"
                aria-label={x.t("queue.filters")}
              />
            }
          />
        }
      >
        <ListFilter aria-hidden />
        {on ? <Mark /> : null}
      </Hinted>
      <DropdownMenuContent align="end" className="max-h-96 w-auto max-w-72 min-w-48">
        <Groups useGroups={useGroups} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Groups({ useGroups }: { useGroups: () => ReadonlyArray<FilterGroup> }) {
  const x = useText();
  return useGroups().map((g, i) => (
    <Fragment key={g.key}>
      {i === 0 ? null : <DropdownMenuSeparator />}
      {g.many ? (
        <DropdownMenuGroup>
          <DropdownMenuLabel>{g.label}</DropdownMenuLabel>
          {g.options.map((o) => (
            <DropdownMenuCheckboxItem
              key={o.key}
              checked={g.picked.includes(o.key)}
              onCheckedChange={(on) =>
                g.onPick(on ? [...g.picked, o.key] : g.picked.filter((k) => k !== o.key))
              }
            >
              <bdi className="min-w-0 flex-1 truncate">{o.label}</bdi>
              {o.count === undefined ? null : (
                <span className="ps-3 text-xs text-muted-foreground tabular-nums">
                  {x.number(o.count)}
                </span>
              )}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      ) : (
        <DropdownMenuRadioGroup value={g.picked} onValueChange={(v) => g.onPick(String(v))}>
          <DropdownMenuLabel>{g.label}</DropdownMenuLabel>
          {g.options.map((o) => (
            <DropdownMenuRadioItem key={o.key} value={o.key}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      )}
    </Fragment>
  ));
}

/** A filter picked, as a chip its ✕ takes off: in a picked chip's blue, as it narrows the list too. */
export function PickedChip({ name, onOff }: { name: string; onOff: () => void }) {
  const x = useText();
  return (
    <Button
      variant="ghost"
      size="sm"
      data-picked-filter=""
      className="max-w-full bg-primary/10 text-primary inset-ring inset-ring-primary hover:bg-primary/15 hover:text-primary dark:hover:bg-primary/15"
      aria-label={x.t("queue.takeOff", { name })}
      onClick={onOff}
    >
      <bdi className="truncate">{name}</bdi>
      <X aria-hidden />
    </Button>
  );
}

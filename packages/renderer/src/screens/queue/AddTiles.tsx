// The add bar's tiles (DESIGN.md, Components, "The add bar's tiles are the
// one place a button grows"): a download tile, 48 px with an 8 px radius,
// filled for the main one and outlined beside it, with its ▾ when it has a
// menu; the profile's tile, as tall, which opens its picker, and the arrow
// that does where quick profiles stand in its place; a row tile,
// 32 px and outlined with a chevron, for Choose first…, Several links and,
// in its look (`rowTile`), Just this once; and what a list's ▾ holds, How
// many and Add without starting. Each is drawn from what its caller says; none decides what it
// sends.
import { type ReactNode, type Ref, useId, useState } from "react";
import { ChevronDown, ChevronRight, Download, ListPlus, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { OneLine } from "@/components/coded";
import { Hinted } from "@/components/hint";
import { Shortcut } from "@/components/shortcut";
import { keysOf } from "@/commands/dispatch";
import type { Keys } from "@/commands/keys";
import { Spinner } from "@/components/ui/spinner";
import { useWaited } from "@/view/plan";
import { useText } from "@/i18n";
import { tipControl } from "@/view/tipControl";
import { howManyPresets } from "@arroxy/client/choices";
import { cn } from "@/lib/utils";

/**
 * A download tile: its icon, its title and, given a `menu`, its ▾, which
 * opens the menu in a popover. `main`: the filled one, the bar's one primary
 * action; else outlined. Disabled only while there is nothing to download:
 * a late fact changes its title, never whether it is there. `idle`: the box
 * holds nothing to download yet, so the filled one is grey. `sending`: its
 * press, or its menu's, is on its way, which the core may take seconds over
 * for thousands of links; a spinner says so, but never for a moment's send.
 */
export function DownloadTile({
  icon: Icon = Download,
  title,
  hint,
  keys,
  main,
  idle = false,
  disabled,
  sending = false,
  menuDisabled,
  onClick,
  menu,
  more,
  note,
  buttonRef,
}: {
  icon?: LucideIcon;
  title: string;
  /** What it sends beside its title, on a line of its own under it. */
  note?: string | undefined;
  hint: string;
  keys?: Keys | undefined;
  main: boolean;
  idle?: boolean;
  disabled: boolean;
  sending?: boolean;
  onClick: () => void;
  /** The ▾'s own, where it still helps while the tile can't be pressed; else `disabled`. */
  menuDisabled?: boolean;
  /** What the ▾ opens, given a way to close it; none for a tile with no ▾. */
  menu?: ((close: () => void) => ReactNode) | undefined;
  /** The ▾'s name. */
  more?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(false);
  const rests = main && idle;
  const look = rests ? "secondary" : main ? "default" : "outline";
  // Grey, not faded: its words stay as readable as any grey ones.
  const grey = rests && "bg-foreground/7 text-muted-foreground disabled:opacity-100";
  const spins = useWaited(sending, 300);
  return (
    <div className="flex min-w-0 flex-1">
      <Hinted
        hint={hint}
        {...(keys ? { keys } : {})}
        render={
          <Button
            ref={buttonRef}
            variant={look}
            disabled={disabled || sending}
            focusableWhenDisabled={sending}
            aria-busy={sending || undefined}
            onClick={onClick}
            className={cn(
              "h-12 min-h-[calc(2lh+0.5rem)] min-w-0 flex-1 justify-start gap-2.5 rounded-md px-3 text-start",
              menu && "rounded-e-none",
              grey,
            )}
          />
        }
      >
        {spins ? <Spinner aria-hidden /> : <Icon aria-hidden />}
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className={cn("whitespace-normal", note ? "line-clamp-1" : "line-clamp-2")}>
            {title}
          </span>
          {note ? <span className="truncate text-xs font-normal">{note}</span> : null}
        </span>
      </Hinted>
      {menu ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            render={
              <Button
                variant={look}
                disabled={menuDisabled ?? disabled}
                aria-label={more}
                {...(main ? tipControl("start_time") : {})}
                className={cn(
                  "h-12 min-h-[calc(2lh+0.5rem)] w-10 rounded-s-none rounded-e-md border-s-0 px-0",
                  main && !rests && "border-s! border-primary-foreground/25",
                  grey,
                )}
              />
            }
          >
            <ChevronDown aria-hidden />
          </PopoverTrigger>
          <PopoverContent align="end" aria-label={more} className="w-80 gap-2 p-2">
            {menu(() => setOpen(false))}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}

/**
 * The profile's tile under the download tiles, where no quick profile stands
 * by it: "Profile" over `value`, what is picked, inside a field's border, as it
 * picks one of several; violet for a site's own (`site`). It opens a popover,
 * whose trigger's props it takes.
 */
export function ProfileTile({
  icon: Icon,
  value,
  site,
  label,
  ...trigger
}: {
  icon: LucideIcon;
  value: string;
  site: boolean;
  /** Its whole name, holding `value`, where its words don't say all of it. */
  label?: string | undefined;
} & Omit<React.ComponentProps<typeof Button>, "value">) {
  const x = useText();
  const name = x.t("pastePane.profile");
  return (
    <Button
      {...trigger}
      {...tipControl("sound")}
      data-names
      variant="outline"
      className={cn(
        "h-12 min-h-[calc(2lh+0.5rem)] w-full min-w-0 justify-start gap-2.5 rounded-md px-3 text-start",
        site ? "border-site bg-site/5" : "border-field",
      )}
    >
      {/* The button's name; the shown parts are its picture. */}
      <span className="sr-only">{label ?? x.t("add.line.other", { name, value })}</span>
      <Icon aria-hidden className={site ? "text-site" : "text-primary"} />
      <span aria-hidden className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-xs font-normal text-muted-foreground">{name}</span>
        <OneLine>{value}</OneLine>
      </span>
      <ChevronDown aria-hidden className="text-muted-foreground" />
    </Button>
  );
}

/**
 * The arrow that ends the row of quick profiles (`QuickProfiles.tsx`) and opens
 * the picker; `label` says which profile is in force, as the whole tile's does.
 */
export function ProfileArrow({
  label,
  ...trigger
}: { label: string } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      {...trigger}
      {...tipControl("sound")}
      variant="ghost"
      aria-label={label}
      className="h-full w-10 rounded-s-none rounded-e-[7px] px-0"
    >
      <ChevronDown aria-hidden className="text-muted-foreground" />
    </Button>
  );
}

/**
 * How a row tile looks. In a narrow bar the row's tiles give up their arrows
 * together, and in a narrower one their icons, so their words stay whole.
 */
export const rowTile = {
  button:
    "h-8 w-full min-w-0 justify-start gap-2.5 rounded-md px-3 text-start @max-3xl/paste:gap-2 @max-3xl/paste:px-2.5 @max-xl/paste:px-2",
  icon: "@max-xl/paste:hidden",
  arrow: "opacity-70 @max-3xl/paste:hidden",
};

/** A row tile under the download tiles: 32 px, outlined, ending in a chevron, as it opens something. */
export function RowTile({
  icon: Icon,
  title,
  hint,
  keys,
  onClick,
  disabled,
  pressed,
  chevron = "end",
  buttonRef,
  ...rest
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
  keys?: Keys | undefined;
  onClick?: () => void;
  disabled?: boolean;
  pressed?: boolean;
  /** `down` where it opens a menu under it, else `end`. */
  chevron?: "end" | "down";
  buttonRef?: Ref<HTMLButtonElement>;
} & Omit<React.ComponentProps<typeof Button>, "title" | "onClick" | "ref">) {
  const Chevron = chevron === "down" ? ChevronDown : ChevronRight;
  // A menu's trigger hands its own ref in the props, which anchors the
  // menu: it is kept beside `buttonRef`, never overwritten by it.
  const { ref: given, ...props } = rest as typeof rest & { ref?: Ref<HTMLButtonElement> };
  const refs = [given, buttonRef];
  const ref = (el: HTMLButtonElement | null) => {
    for (const r of refs)
      if (typeof r === "function") r(el);
      else if (r) (r as { current: HTMLButtonElement | null }).current = el;
  };
  return (
    // Its hint goes under it, never over the Download tile above, which a hint left open would cover.
    <Hinted
      hint={hint}
      side="bottom"
      {...(keys ? { keys } : {})}
      render={
        <Button
          {...props}
          ref={ref}
          variant="outline"
          disabled={disabled}
          aria-pressed={pressed}
          onClick={onClick}
          className={cn(rowTile.button, pressed && "bg-muted")}
        />
      }
    >
      <Icon aria-hidden className={rowTile.icon} />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <Chevron aria-hidden className={cn(rowTile.arrow, chevron === "end" && "rtl:-scale-x-100")} />
    </Hinted>
  );
}

/**
 * Add without starting, in a tile's ▾: what it sends waits paused in
 * Downloads. `keyless`: its shortcut, which sends the tile's own, doesn't
 * send what this item does, such as a number typed in How many.
 */
export function PausedItem({
  hint,
  label,
  keyless,
  onClick,
}: {
  hint: string;
  label?: string;
  keyless?: boolean;
  onClick: () => void;
}) {
  const x = useText();
  return (
    <Button
      variant="ghost"
      size="block"
      className="w-full items-start gap-2 rounded-md p-2"
      onClick={onClick}
    >
      <ListPlus className="mt-0.5" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{label ?? x.t("add.paused")}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
      {keyless ? null : <Shortcut keys={keysOf("add.paused")} className="self-start" />}
    </Button>
  );
}

/** Where a search's words go, in its tile's ▾: every search the core has, the one they go to (`on`) pressed; `run` searches there. */
export function SearchOn({
  searches,
  on,
  run,
}: {
  searches: ReadonlyArray<{ readonly key: string; readonly name: string }>;
  on: string | undefined;
  run: (key: string) => void;
}) {
  const x = useText();
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2 p-1">
      <PopoverHeader>
        <PopoverTitle id={id}>{x.pref("searchOn")}</PopoverTitle>
      </PopoverHeader>
      <div className="flex flex-wrap gap-1.5">
        {searches.map((q) => (
          <Button
            key={q.key}
            size="sm"
            variant="outline"
            aria-pressed={q.key === on}
            className={cn(q.key === on && "border-primary bg-primary/10")}
            onClick={() => run(q.key)}
          >
            {q.name}
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * How many of a list its Download keeps, in its ▾: All of it, a preset
 * smaller than it, or any number, each one call (`run`). `size`: the
 * list's, once its look-up counted it. `kind` and `word` word the list and
 * its entries. `after`: what follows in the same panel, given the number
 * typed in Any number while it is one, so an Add without starting there
 * keeps that many.
 */
export function HowMany({
  kind,
  word,
  size,
  run,
  after,
}: {
  kind: string;
  word: string;
  size: number | undefined;
  run: (n: number | "all") => void;
  after?: (typed: number | undefined) => ReactNode;
}) {
  const x = useText();
  const [typed, setTyped] = useState("");
  const n = Number.parseInt(typed, 10);
  return (
    <div className="flex flex-col gap-2 p-1">
      <PopoverHeader>
        <PopoverTitle>{x.t("add.bar.howMany", { kind })}</PopoverTitle>
        <PopoverDescription>
          {size === undefined
            ? x.t("add.bar.sizeUnknown")
            : x.t("add.bar.sizeKnown", { count: size, word })}
        </PopoverDescription>
      </PopoverHeader>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" onClick={() => run("all")}>
          {size === undefined ? x.t("add.bar.all") : x.t("add.bar.allN", { count: size })}
        </Button>
        {howManyPresets
          .filter((p) => size === undefined || p < size)
          .map((p) => (
            <Button key={p} size="sm" variant="outline" onClick={() => run(p)}>
              {x.t("add.bar.firstN", { count: p })}
            </Button>
          ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (n > 0) run(n);
        }}
      >
        <Input
          type="number"
          min={1}
          inputMode="numeric"
          placeholder={x.t("add.bar.anyNumber")}
          aria-label={x.t("add.bar.howManyLabel", { word })}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={!(n > 0)}>
          <Download aria-hidden />
          {n > 0 ? x.t("add.bar.firstN", { count: n }) : x.t("add.bar.download")}
        </Button>
      </form>
      {after?.(n > 0 ? n : undefined)}
    </div>
  );
}

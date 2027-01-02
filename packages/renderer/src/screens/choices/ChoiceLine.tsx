// One choice: its name, whose value it reads, its control, and "…" with the
// rest (DESIGN.md, "Where a choice's value comes from"), on one line, as
// Settings has it, or as a field, its name over its control, as the editor in a
// pane has it. What it says and offers is the `Line` it is given
// (view/choiceEditor.ts).
import {
  BookmarkPlus,
  type LucideIcon,
  MoreHorizontal,
  Pencil,
  Pin,
  RotateCcw,
  Undo2,
} from "lucide-react";
import { useId, useRef } from "react";
import { Hinted } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Line, RowAct } from "@/view/choiceEditor";
import { useLineText } from "@/view/refused";
import { ChoiceControl } from "./ChoiceControl";
import { toneDot, toneStripe, toneText } from "./layerColors";
import type { NamePiece } from "./words";

const icons: Readonly<Record<RowAct["code"], LucideIcon>> = {
  undo: Undo2,
  built_in: Undo2,
  follow: RotateCcw,
  make_default: BookmarkPlus,
  edit: Pencil,
};

/** The colour bar and word of a value's layer, after a name. */
export function SourceTag({ tone, children }: { tone: Line["tone"]; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs", toneText[tone])}>
      <span className={cn("h-3 w-1 shrink-0 rounded-full", toneDot[tone])} aria-hidden />
      {children}
    </span>
  );
}

/** Fields side by side, as many as fit, each one's name, control and words under it level with its neighbours'. */
export const Fields = ({ children }: { children: React.ReactNode }) => (
  <div
    data-ground="box"
    className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,calc(13.5rem*var(--words))),1fr))] gap-x-4 rounded-lg border bg-background px-3 py-1.5"
  >
    {children}
  </div>
);

export function ChoiceLine({
  line,
  name,
  site,
  onPin,
  field = false,
}: {
  line: Line;
  /** Drawn as one of `Fields`, not as a row of a card. */
  field?: boolean;
  /** Hears its pin pressed, before the row moves: the pin, and whether a key did it. */
  onPin?: (pin: Element, keyboard: boolean) => void;
  name: ReadonlyArray<NamePiece> | undefined;
  site: ReadonlyArray<string> | undefined;
}) {
  const lineText = useLineText();
  const { key, label, pin } = line;
  const x = useText();
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const control = () => row.current?.querySelector<HTMLElement>("[data-control]") ?? null;
  // What the row says under its name, each by the id its control is described by.
  const under = (
    [
      ["hint", line.hint],
      ["inactive", line.inactiveText],
      ["unapplied", line.unapplied],
      ["note", line.note],
      ["found", line.foundAs],
      ["invalid", line.invalid && lineText(line.invalid)],
    ] as const
  ).flatMap(([what, text]) => (text ? [{ what, id: `${id}-${what}`, text }] : []));
  const describedBy = [`${id}-source`, ...under.map((u) => u.id)].join(" ");
  const source = (
    <span id={`${id}-source`} className="sr-only">
      {line.from}
    </span>
  );
  const words = under.map((u) => (
    <span
      key={u.what}
      id={u.id}
      className={cn(
        "basis-full text-xs",
        u.what === "invalid" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {u.text}
    </span>
  ));
  const tag = line.tag ? (
    <span aria-hidden className="inline-flex">
      <SourceTag tone={line.tone}>{line.tag}</SourceTag>
    </span>
  ) : null;
  const menu =
    line.acts.length || line.says ? <RowMenu line={line} control={control} /> : undefined;
  const pinned = pin ? (
    <Hinted
      hint={x.t(pin.on ? "choices.pin.remove" : "choices.pin.add")}
      render={
        <Button
          size="icon-xs"
          variant="ghost"
          data-pin
          aria-pressed={pin.on}
          aria-label={x.t("choices.pin.name", { name: label })}
          className={cn("-ms-1", pin.on ? "text-primary" : "text-muted-foreground")}
          onClick={(e) => {
            onPin?.(e.currentTarget, e.detail === 0);
            pin.turn();
          }}
        />
      }
    >
      <Pin className={cn(pin.on && "fill-current")} aria-hidden />
    </Hinted>
  ) : null;
  if (field)
    return (
      <div
        ref={row}
        data-found={label}
        data-choice={key}
        data-asked={line.asked ? key : undefined}
        data-inactive={line.inactive}
        data-guessed={line.guessed}
        data-score={line.score}
        className={cn(
          // Positioned, so its hidden source line scrolls with it rather than stretch the page.
          "relative row-span-3 my-1.5 grid grid-rows-subgrid gap-y-0.5 border-s-2 ps-2 text-sm",
          toneStripe[line.tone],
        )}
      >
        <div className="flex min-h-6 min-w-0 items-end gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 self-center">
            <span
              className={cn(
                "min-w-0 text-xs font-medium",
                line.inactive && "text-muted-foreground",
              )}
            >
              {label}
            </span>
            {tag}
            {source}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {menu}
            {pinned}
          </div>
        </div>
        <div className="flex min-w-0 items-start">
          <ChoiceControl line={line} describedBy={describedBy} name={name} site={site} />
        </div>
        <div className="flex flex-col">{words}</div>
      </div>
    );
  return (
    <div
      ref={row}
      data-found={label}
      data-choice={key}
      data-asked={line.asked ? key : undefined}
      data-inactive={line.inactive}
      data-guessed={line.guessed}
      data-score={line.score}
      className={cn(
        // Positioned, so its hidden source line scrolls with it rather than stretch the page.
        // The control goes under a name whose longest word leaves it no room.
        "relative flex min-h-11 flex-wrap items-center justify-end gap-2 border-s px-3 py-1.5 text-sm",
        toneStripe[line.tone],
      )}
    >
      <div className="flex min-w-min flex-1 flex-wrap items-center gap-x-2">
        <span className={cn("font-medium", line.inactive && "text-muted-foreground")}>{label}</span>
        {tag}
        {source}
        {words}
      </div>
      <div className={cn("flex items-center gap-2", pin ? controlAndPin : controlRoom)}>
        <ChoiceControl line={line} describedBy={describedBy} name={name} site={site} />
        {/* Else the room its "…" takes, so the controls line up. */}
        {menu ?? <span className="w-6 shrink-0" aria-hidden />}
        {pinned}
      </div>
    </div>
  );
}

// The control and its "…": one width in every row, the name beside it wrapping first.
const controlRoom =
  "w-[calc(16rem*var(--words)+2rem)] max-w-[calc(58%+2rem)] shrink-0 choices-narrow:w-[calc(13rem*var(--words)+2rem)]";
// The same control with a pin after its "…".
const controlAndPin =
  "w-[calc(16rem*var(--words)+3.75rem)] max-w-[calc(58%+3.75rem)] shrink-0 choices-narrow:w-[calc(13rem*var(--words)+3.75rem)]";

/** Where a row's value comes from, in full, and what to do about it. */
function RowMenu({ line, control }: { line: Line; control: () => HTMLElement | null }) {
  const x = useText();
  // An action may take the "…" away with it, so the row's control has the focus after one.
  const acted = useRef(false);
  return (
    <DropdownMenu onOpenChange={(open) => open && (acted.current = false)}>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={x.t("choices.moreFor", { name: line.label })}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-[calc(16rem*var(--words))]"
        finalFocus={() => (acted.current ? (control() ?? true) : true)}
      >
        <div className="flex flex-col gap-1 px-2 py-1.5 text-xs">
          <p className={cn("wrap-anywhere", toneText[line.tone])}>{line.from}</p>
          {line.asides.map((a) => (
            <p key={a} className="text-muted-foreground">
              {a}
            </p>
          ))}
        </div>
        {line.acts.map((a) => {
          const Icon = icons[a.code];
          return (
            <DropdownMenuItem
              key={a.code}
              title={a.hint}
              onClick={() => {
                acted.current = true;
                // The editor it opens gives the focus back to this row.
                if (a.leaves) control()?.focus();
                a.run();
              }}
            >
              <Icon aria-hidden />
              {a.text}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A row while what lies beneath is on its way: its name and control, as placeholders of their heights. */
export function WaitLine({ field = false }: { field?: boolean }) {
  if (field)
    return (
      <div className="my-1.5 flex flex-col gap-2 ps-2">
        <Skeleton className="mt-1.5 h-3 w-28 rounded-md" />
        <Skeleton className="h-7 w-full" />
      </div>
    );
  return (
    <div className="flex min-h-11 items-center gap-2 px-3 py-1.5">
      <span className="flex flex-1">
        <Skeleton className="h-3.5 w-28 rounded-md" />
      </span>
      <Skeleton className="h-7 w-[calc(16rem*var(--words))] max-w-[58%] choices-narrow:w-[calc(13rem*var(--words))]" />
      <span className="w-6 shrink-0" />
      <span className="-ms-1 w-6 shrink-0" />
    </div>
  );
}

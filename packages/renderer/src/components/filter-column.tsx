// A screen's filters as a column beside what they narrow: groups of lines, in
// each one line picked at a time or none, with how many things it leaves.  It
// knows nothing of what the lines mean.  The same lines fit a popover where
// the screen has no room for a column.
import { type ReactNode, useId, useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { ComingHere } from "@/screens/coming/ComingHere";
import type { PlacedId } from "@/view/coming";
import { cn } from "@/lib/utils";

export type FilterLine = {
  readonly key: string;
  readonly label: string;
  /** What it counts stands after its name; none until known, or where nothing is counted. */
  readonly count?: number | undefined;
  /** In place of `count`, for one that counts by itself. */
  readonly counts?: ReactNode;
  readonly icon?: ReactNode;
  /** A part of the line above it that isn't one. */
  readonly inner?: boolean;
  /** A button of the line's own, in its count's place while the line is pointed at. */
  readonly beside?: ReactNode;
  /** What may be dropped on the line, by the type its drag names. */
  readonly takes?: { readonly type: string; readonly drop: (data: string) => void };
};
/** A line of what is still to come, locked in its place. */
export type ComingLine = {
  readonly coming: PlacedId;
  readonly icon: ReactNode;
  readonly inner?: boolean;
};
export type FilterLines = {
  readonly key: string;
  readonly label: string;

  readonly lines: ReadonlyArray<FilterLine | ComingLine>;
  readonly picked: string | undefined;
  /** Undefined as the picked line is pressed again. */
  readonly onPick: (key: string | undefined) => void;
  /** Buttons on the heading's own line. */
  readonly beside?: ReactNode;
  /** What stands under the lines, such as a button that adds one. */
  readonly under?: ReactNode;
};

/** How a button among the lines looks, such as one that adds to them. */
export const filterLine =
  "h-auto min-h-7 w-full justify-start gap-2 rounded-md px-2 py-1 text-start text-[0.8125rem] whitespace-normal pointer-coarse:min-h-10";

export function FilterColumn({
  groups,
  foot,
  className,
}: {
  groups: ReadonlyArray<FilterLines>;
  foot?: ReactNode;
  className?: string;
}) {
  const x = useText();
  return (
    <nav
      aria-label={x.t("queue.filters")}
      data-column="filters"
      className={cn("flex flex-col gap-3 overflow-y-auto overscroll-contain p-2", className)}
    >
      {groups.map(({ key, ...g }) => (
        <Group key={key} {...g} />
      ))}
      {foot}
    </nav>
  );
}

/** `line`, which a press tells of and none picks. */
export function LockedLine({ line }: { line: ComingLine }) {
  const x = useText();
  return (
    <ComingHere id={line.coming} inside className="flex w-full">
      <span
        className={cn(
          filterLine,
          "flex items-center pe-8 [&_svg]:size-4 [&_svg]:text-muted-foreground",
          line.inner && "ps-7",
        )}
      >
        {line.icon}
        {x.t(`coming.${line.coming}.name`)}
      </span>
    </ComingHere>
  );
}

function Group({ label, lines, picked, onPick, beside, under }: Omit<FilterLines, "key">) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col">
      <div className="flex min-h-7 items-center gap-1 ps-2">
        <h2 id={id} className="min-w-0 flex-1 text-xs font-normal text-muted-foreground">
          {label}
        </h2>
        {beside}
      </div>
      {lines.length === 0 ? null : (
        <ToggleGroup
          orientation="vertical"
          aria-labelledby={id}
          value={picked === undefined ? [] : [picked]}
          onValueChange={(v) => onPick(v[0] as string | undefined)}
          spacing={0.25}
          className="w-full"
        >
          {lines.map((l) =>
            "coming" in l ? (
              <LockedLine key={l.coming} line={l} />
            ) : l.beside === undefined && l.takes === undefined ? (
              <Line key={l.key} line={l} />
            ) : (
              <Holder key={l.key} line={l} />
            ),
          )}
        </ToggleGroup>
      )}
      {under}
    </section>
  );
}

function Line({ line: l }: { line: FilterLine }) {
  const x = useText();
  return (
    <ToggleGroupItem
      value={l.key}
      className={cn(
        filterLine,
        "font-normal aria-pressed:font-medium aria-pressed:inset-ring-0 [&_svg]:text-muted-foreground aria-pressed:[&_svg]:text-primary",
        l.inner && "ps-7",
        // A finger has no pointing: there the button stands beside the count.
        l.beside !== undefined && "pointer-coarse:pe-11",
      )}
    >
      {l.icon}
      <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">{l.label}</bdi>
      <span
        className={cn(
          "text-xs font-normal text-muted-foreground tabular-nums",
          l.beside !== undefined &&
            "pointer-fine:group-hover/line:opacity-0 pointer-fine:group-has-data-popup-open/line:opacity-0 pointer-fine:group-has-[[data-beside]_:focus-visible]/line:opacity-0",
        )}
      >
        {l.counts ?? (l.count === undefined ? null : x.number(l.count))}
      </span>
    </ToggleGroupItem>
  );
}

/** A line with a button of its own, or one that takes what is dropped on it. */
function Holder({ line }: { line: FilterLine }) {
  const { beside, takes } = line;
  const [over, setOver] = useState(false);
  const fits = (e: React.DragEvent) =>
    takes !== undefined && e.dataTransfer.types.includes(takes.type);
  return (
    <div
      role="presentation"
      className={cn(
        "group/line relative flex w-full rounded-md",
        over && "ring-2 ring-primary ring-inset",
      )}
      onDragOver={(e) => {
        if (!fits(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (!fits(e)) return;
        e.preventDefault();
        e.stopPropagation();
        takes!.drop(e.dataTransfer.getData(takes!.type));
      }}
    >
      <Line line={line} />
      {beside === undefined ? null : (
        <span
          data-beside=""
          // The lines go by the arrows, and React tells them of those in this one's menu, too.
          onKeyDown={(e) => {
            if (/^(Arrow|Home$|End$)/.test(e.key)) e.stopPropagation();
          }}
          className="absolute end-0.5 top-1/2 z-20 -translate-y-1/2 opacity-0 group-hover/line:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100"
        >
          {beside}
        </span>
      )}
    </div>
  );
}

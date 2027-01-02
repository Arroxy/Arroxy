// A torrent in the list: its name, how it stands, and what is pressed most.
import { memo } from "react";
import { Magnet, MoreHorizontal } from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import { Hinted } from "@/components/hint";
import { useListRow } from "@/components/list-grid";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Torrent, useClock } from "@/store";
import { useEntryPress } from "@/screens/library/useEntryPress";
import { mainOf, offered, type Says, saysOf, type Sharing } from "@/view/torrents";
import type { How } from "@/view/selection";
import type { TorrentActs } from "./acts";
import { TorrentMenu } from "./TorrentMenu";

export const toneColor: Record<Says["tone"], string> = {
  blue: "text-primary",
  grey: "text-muted-foreground",
  amber: "text-warning",
  red: "text-destructive",
};

export type TorrentRowProps = {
  t: Torrent;
  usual: Sharing;
  /** Its place in line, from 1, where it waits. */
  waits: number | undefined;
  acts: TorrentActs;
  picked: boolean;
  /** Its details are open. */
  on: boolean;
  /** Several are picked, which shows every checkbox and hides the rows' own buttons. */
  bulk: boolean;
  onPick: (key: string, how: How) => void;
  onPress: (key: string) => void;
  /** It is dragged, onto a category or a tag beside the list. */
  onDrag: (key: string, data: DataTransfer) => void;
  /** Its line in the whole list, drawn or not, from 1. */
  place: number;
};
export const TorrentCard = memo(function TorrentCard({
  t,
  usual,
  acts,
  picked,
  on,
  bulk,
  onPick,
  onPress,
  onDrag,
  place,
}: TorrentRowProps) {
  const x = useText();
  const says = saysOf(x, t, usual, useClock());
  const key = t.ref.id;
  const press = useEntryPress({ key, bulk, onPick, onPress });
  const title = t.message;
  const main = mainOf(t);
  const code = main !== undefined && "quick" in main ? main.quick : undefined;
  const Icon = says.icon;
  // At the row's end, or in little room under its words, which it would cover.
  const mend = (className: string) =>
    main === undefined || "quick" in main ? null : (
      <Button
        size="xs"
        variant="outline"
        tabIndex={-1}
        className={className}
        onClick={() => ("choose" in main ? acts.choose(t) : void acts.run([t], main.mend.code))}
      >
        {"choose" in main ? x.t("torrents.chooseFiles") : x.action(main.mend)}
      </Button>
    );
  return (
    <div
      {...useListRow(key, picked)}
      aria-rowindex={place}
      aria-current={on || undefined}
      {...press}
      draggable
      onDragStart={(e) => onDrag(key, e.dataTransfer)}
      className={cn(
        "group flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 select-none [-webkit-touch-callout:none] hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        picked && "bg-primary/10 hover:bg-primary/15",
      )}
    >
      <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-3">
        <span className="relative grid h-9 w-16 shrink-0 place-items-center rounded-md bg-muted">
          <Magnet className="size-5 text-muted-foreground" aria-hidden />
          <Checkbox
            tabIndex={-1}
            checked={picked}
            aria-label={x.t("queue.selectOne", { title })}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onPick(key, e.shiftKey ? "range" : "toggle");
            }}
            className={cn(
              "absolute start-1 top-1/2 -translate-y-1/2 bg-background opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-has-focus-visible:opacity-100",
              bulk || picked ? "opacity-100" : "pointer-coarse:pointer-events-none",
            )}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium" title={title}>
              <bdi>{title}</bdi>
            </span>
            {[...(t.category ? [t.category.name] : []), ...(t.tags ?? [])].map((of, i) => (
              <bdi
                key={i}
                title={of}
                className="max-w-32 min-w-0 truncate rounded-sm bg-muted px-1.5 text-xs text-muted-foreground @max-lg/list:hidden"
              >
                {of}
              </bdi>
            ))}
          </span>
          <span className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground tabular-nums">
            <Icon aria-hidden className={cn("mt-px size-3.5 shrink-0", toneColor[says.tone])} />
            {/* One line, whose later parts give way whole: each that doesn't fit wraps out of sight. */}
            <span
              className={cn(
                "flex min-w-0 flex-wrap overflow-hidden",
                says.also.length > 0 && "h-[1lh]",
              )}
            >
              <span
                className={cn(
                  "max-w-full",
                  says.also.length > 0 && "truncate",
                  says.tone === "red" && "text-destructive",
                  says.tone === "amber" && "text-foreground",
                )}
              >
                {says.words}
              </span>
              {says.also.map((a, i) => (
                <span key={i} className="whitespace-pre">
                  {" · "}
                  {a}
                </span>
              ))}
            </span>
          </span>
          {says.ratio === undefined ? null : (
            <span
              className="mt-1 me-8 block h-1 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={x.t("torrents.progress", { title })}
              aria-valuenow={Math.round(says.ratio * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <span
                className={cn(
                  "block h-full rounded-full",
                  says.tone === "blue" ? "bg-primary" : "bg-muted-foreground/50",
                )}
                style={{ inlineSize: `${says.ratio === 0 ? 0 : Math.max(2, says.ratio * 100)}%` }}
              />
            </span>
          )}
          {bulk ? null : mend("mt-1.5 @md/list:hidden")}
        </span>
      </div>
      {bulk ? null : (
        <div role="gridcell" className="flex shrink-0 items-center gap-1">
          {mend("@max-md/list:hidden")}
          {code === undefined ? null : (
            <Hinted
              hint={x.action(offered(t, code)!)}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  tabIndex={-1}
                  aria-label={x.action(offered(t, code)!)}
                  className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                  onClick={() => void acts.run([t], code)}
                />
              }
            >
              <ActionIcon code={code} />
            </Hinted>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  tabIndex={-1}
                  aria-label={x.t("queue.moreFor", { title })}
                  className="opacity-50 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </DropdownMenuTrigger>
            <TorrentMenu ts={[t]} acts={acts} />
          </DropdownMenu>
        </div>
      )}
    </div>
  );
});

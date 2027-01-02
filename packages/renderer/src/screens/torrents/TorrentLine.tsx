// A torrent as a line of the table: its name, then a cell for each column shown
// (downloads-table.tsx).
import { memo } from "react";
import { MoreHorizontal } from "lucide-react";
import { ActionIcon } from "@/components/action-icon";
import { PathEnd } from "@/components/coded";
import { type Cells, TableCells, tableLine } from "@/components/downloads-table";
import { Hinted } from "@/components/hint";
import { useListRow } from "@/components/list-grid";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useEntryPress } from "@/screens/library/useEntryPress";
import { useClock } from "@/store";
import { leftOf, mainOf, offered, ruleOf, saysOf, wholeOf } from "@/view/torrents";
import { ratioOf } from "@/view/torrentTable";
import { toneColor, type TorrentRowProps } from "./TorrentCard";
import { TorrentMenu } from "./TorrentMenu";

export const TorrentLine = memo(function TorrentLine({
  t,
  usual,
  waits,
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
  const clock = useClock();
  const says = saysOf(x, t, usual, clock);
  const key = t.ref.id;
  const press = useEntryPress({ key, bulk, onPick, onPress });
  const title = t.message;
  const main = mainOf(t);
  const whole = wholeOf(t);
  const Icon = says.icon;
  const words = says.short ?? says.words;
  const speed = (n: number | undefined) =>
    n === undefined || n === 0 ? undefined : x.t("queue.speed", { speed: x.bytes(n) });
  const people = (connected: number | undefined, known: number | undefined) =>
    connected === undefined
      ? undefined
      : known === undefined
        ? x.number(connected)
        : `${x.number(connected)} (${x.number(known)})`;
  const two = (n: number | undefined) =>
    n === undefined ? undefined : x.number(Math.floor(n * 100) / 100);
  const left = leftOf(t);
  const at = (iso: string | undefined) => (iso === undefined ? undefined : x.dayTime(iso));
  const rule = ruleOf(t, usual);
  const cells: Cells = {
    status: (
      <span
        // What is only read out in it keeps its place here, or it would make the page longer.
        className="relative flex min-w-0 items-center gap-1.5"
        title={x.joined([says.words, ...says.also])}
      >
        <Icon aria-hidden className={cn("size-3.5 shrink-0", toneColor[says.tone])} />
        {says.short === undefined ? null : (
          <span aria-hidden className="h-1 w-10 shrink-0 overflow-hidden rounded-full bg-muted">
            <span
              className={cn(
                "block h-full rounded-full",
                says.tone === "blue" ? "bg-primary" : "bg-muted-foreground/50",
              )}
              style={{ inlineSize: `${(says.ratio ?? 0) * 100}%` }}
            />
          </span>
        )}
        <span
          className={cn(
            "min-w-0 truncate",
            // Its button says the same.
            t.state === "choosing" && !bulk && "sr-only",
            says.tone === "red" && "text-destructive",
            says.tone === "amber" && "text-foreground",
          )}
        >
          {words}
        </span>
        {bulk || main === undefined || "quick" in main ? null : (
          <Button
            size="xs"
            variant="outline"
            tabIndex={-1}
            className="h-5 shrink-0"
            onClick={() => ("choose" in main ? acts.choose(t) : void acts.run([t], main.mend.code))}
          >
            {"choose" in main
              ? x.t("torrents.add.choose")
              : main.mend.code === "mend_torrent"
                ? x.t("torrents.mend")
                : x.action(main.mend)}
          </Button>
        )}
      </span>
    ),
    progress: whole === undefined ? undefined : x.percent(whole === 0 ? 1 : t.done / whole),
    size: whole === undefined ? undefined : x.bytes(whole),
    have: t.done === 0 ? undefined : x.bytes(t.done),
    rest: whole === undefined || whole <= t.done ? undefined : x.bytes(whole - t.done),
    down: speed(t.now?.down),
    up: speed(t.now?.up),
    left: left === undefined ? undefined : x.left(new Date(clock + left * 1000).toISOString()),
    line: waits === undefined ? undefined : x.number(waits),
    downLimit: speed(t.spec.down),
    upLimit: speed(t.spec.up),
    seeds: people(t.now?.seeds, t.now?.seedsInAll),
    peers: people(t.now?.peers, t.now?.peersInAll),
    copies: t.finished === undefined ? two(t.now?.copies) : undefined,
    ratio: two(ratioOf(t)),
    sent: t.sent === 0 ? undefined : x.bytes(t.sent),
    stops:
      rule._tag === "share_none"
        ? x.t("torrents.stops.atOnce")
        : rule._tag === "share_ever" || (rule.ratio === undefined && rule.hours === undefined)
          ? x.t("torrents.stops.never")
          : x
              .lists({ type: "disjunction", style: "short" })
              .format([
                ...(rule.ratio === undefined
                  ? []
                  : [x.t("torrents.stops.ratio", { ratio: x.number(rule.ratio) })]),
                ...(rule.hours === undefined ? [] : [x.hours(rule.hours * 3_600_000) ?? ""]),
              ]),
    sharedFor: (t.sharedFor ?? 0) >= 60_000 ? x.hours(t.sharedFor!) : undefined,
    activeFor: (t.activeFor ?? 0) >= 60_000 ? x.hours(t.activeFor!) : undefined,
    files: t.fileCount === undefined ? undefined : x.number(t.fileCount),
    pieces:
      t.pieces &&
      x.t("torrents.pane.pieces", { count: t.pieces.count, size: x.bytes(t.pieces.size) }),
    folder: <PathEnd path={t.folder} />,
    private: t.private ? x.t("torrents.fact.private") : undefined,
    tracker: t.tracker === undefined ? undefined : <bdi title={t.tracker}>{t.tracker}</bdi>,
    added: at(t.added),
    ended: at(t.ended?.at ?? t.finished),
    comment: t.comment === undefined ? undefined : <bdi title={t.comment}>{t.comment}</bdi>,
    category: t.category && <bdi title={t.category.name}>{t.category.name}</bdi>,
    tags: t.tags && <bdi title={t.tags.join(", ")}>{t.tags.join(", ")}</bdi>,
  };
  return (
    <div
      {...useListRow(key, picked)}
      aria-rowindex={place}
      aria-current={on || undefined}
      className={cn(
        "group min-h-8 cursor-default rounded-md px-2 py-0.5 select-none [-webkit-touch-callout:none] hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        tableLine,
        picked && "bg-primary/10 hover:bg-primary/15",
      )}
      {...press}
      draggable
      onDragStart={(e) => onDrag(key, e.dataTransfer)}
    >
      <div role="gridcell" className="flex min-w-0 items-center gap-2">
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
            "shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-has-focus-visible:opacity-100",
            bulk || picked ? "opacity-100" : "pointer-coarse:pointer-events-none",
          )}
        />
        <span title={title} className="min-w-0 flex-1 truncate text-sm font-medium">
          <bdi>{title}</bdi>
        </span>
      </div>
      <TableCells
        cells={cells}
        end={
          bulk ? null : (
            <>
              {main !== undefined && "quick" in main ? (
                <Hinted
                  hint={x.action(offered(t, main.quick)!)}
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      tabIndex={-1}
                      aria-label={x.action(offered(t, main.quick)!)}
                      className="opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                      onClick={() => void acts.run([t], main.quick)}
                    />
                  }
                >
                  <ActionIcon code={main.quick} />
                </Hinted>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      tabIndex={-1}
                      aria-label={x.t("queue.moreFor", { title })}
                    />
                  }
                >
                  <MoreHorizontal aria-hidden />
                </DropdownMenuTrigger>
                <TorrentMenu ts={[t]} acts={acts} />
              </DropdownMenu>
            </>
          )
        }
      />
    </div>
  );
});

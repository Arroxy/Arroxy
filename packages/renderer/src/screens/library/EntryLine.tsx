// One entry of the Library as a line of its table: its small picture and
// name, then a cell for each column shown (downloads-table.tsx).
import { memo } from "react";
import { MoreHorizontal } from "lucide-react";
import { type Cells, TableCells, tableLine } from "@/components/downloads-table";
import { useListRow } from "@/components/list-grid";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { keyOf } from "@/view/itemKey";
import { isAway, isList, makerOf, resultOf } from "@/view/libraryEntries";
import { useLibrarySite } from "@/view/ownFolders";
import { ListMark, Picture, SaidLine, useItemWords } from "./bits";
import { PlayLine } from "@/screens/playing/PlayOn";
import { ItemMenu } from "./ItemMenu";
import type { TileProps } from "./Tile";
import { useEntryPress } from "./useEntryPress";

export const EntryLine = memo(function EntryLine({
  item,
  acts,
  picked,
  on,
  bulk,
  onPick,
  onPress,
  saysOut,
  place,
}: TileProps) {
  const x = useText();
  const nameOf = useLibrarySite();
  const { corner, standing, sort, day } = useItemWords();
  const key = keyOf(item.ref);
  const press = useEntryPress({ key, bulk, onPick, onPress });
  const dim = isAway(item);
  const l = item.library;
  const { said } = standing(item, saysOut);
  // One whose file moved offers Find it, as its picture does.
  // Arroxy looks for none of the person's own.
  const lost = !isList(item) && l?.notFound && resultOf(item) !== undefined && !bulk;
  const cells: Cells = {
    type: sort(item),
    length: isList(item) || l?.length !== undefined ? corner(item) : undefined,
    status:
      said.length === 0 && !lost ? undefined : (
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate">
            <SaidLine parts={said} />
          </span>
          {lost ? (
            <Button size="xs" variant="outline" tabIndex={-1} onClick={() => acts.find(item)}>
              {x.action({ code: "find_it", message: "Find it" } as never)}
            </Button>
          ) : null}
        </span>
      ),
    by: makerOf(item),
    size: l?.size ? x.bytes(l.size) : undefined,
    site: nameOf(item.ref.site),
    added: l === undefined ? undefined : day(l.newest),
  };
  return (
    <div
      {...useListRow(key, picked)}
      // The headings are the first row.
      aria-rowindex={place + 1}
      aria-current={on || undefined}
      className={cn(
        "group min-h-8 cursor-default rounded-md px-2 py-0.5 select-none [-webkit-touch-callout:none] hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        tableLine,
        picked && "bg-primary/10 hover:bg-primary/15",
        on && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
      )}
      {...press}
    >
      <div role="gridcell" className="flex min-w-0 items-center gap-2">
        <span className="relative flex shrink-0">
          <Picture item={item.ref} chip={l?.chip} dim={dim} className="h-5 w-9 rounded-sm" />
          <Checkbox
            tabIndex={-1}
            checked={picked}
            aria-label={x.t("queue.selectOne", { title: item.message })}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onPick(key, e.shiftKey ? "range" : "toggle");
            }}
            className={cn(
              "absolute start-1 top-1/2 -translate-y-1/2 not-data-checked:border-background after:-inset-x-1",
              "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-has-focus-visible:opacity-100",
              bulk || picked ? "opacity-100" : "pointer-coarse:pointer-events-none",
            )}
          />
        </span>
        <span
          title={item.message}
          className={cn(
            "min-w-0 flex-1 truncate text-sm font-medium",
            dim && "text-muted-foreground",
          )}
        >
          {isList(item) ? <ListMark /> : null}
          <bdi>{item.message}</bdi>
        </span>
        {bulk ? null : (
          <PlayLine
            item={item}
            onPlay={() => acts.play(item)}
            className="ms-0 size-6 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          />
        )}
      </div>
      <TableCells
        cells={cells}
        end={
          bulk ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    tabIndex={-1}
                    aria-label={x.t("queue.moreFor", { title: item.message })}
                  />
                }
              >
                <MoreHorizontal aria-hidden />
              </DropdownMenuTrigger>
              <ItemMenu item={item} acts={acts} />
            </DropdownMenu>
          )
        }
      />
    </div>
  );
});

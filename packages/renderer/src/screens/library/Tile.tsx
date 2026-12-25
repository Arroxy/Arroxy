// One entry of the Library as a picture: a list or a single thing, with its
// name and the one line that says what it is or what is wrong with it.
import { memo, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Hinted, isCut } from "@/components/hint";
import { howOf, useListRow } from "@/components/list-grid";
import { useLongPress } from "@/components/task-list";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { LibraryItem } from "@/store";
import { isAway, isList, keyOf } from "@/view/libraryEntries";
import type { How } from "@/view/selection";
import { isPlain, ListMark, Picture, SaidLine, useItemWords } from "./bits";
import { ItemMenu } from "./ItemMenu";
import type { ItemActs } from "./useItemActs";

export type TileProps = {
  readonly item: LibraryItem;
  readonly acts: ItemActs;
  readonly picked: boolean;
  /** Its details are open beside the pictures. */
  readonly on: boolean;
  /** Several are picked: every tile shows its box, and none its menu. */
  readonly bulk: boolean;
  readonly onPick: (key: string, how: How) => void;
  readonly onPress: (key: string) => void;
  /** Whether one taken out says so: not where only those show. */
  readonly saysOut: boolean;
  /** Its place among all of them, from 1. */
  readonly place: number;
};

export const Tile = memo(function Tile({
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
  const { corner, line, away } = useItemWords();
  const key = keyOf(item.ref);
  const said = line(item, saysOut);
  const count = corner(item);
  const touched = useRef(false);
  const long = useRef(false);
  const longPress = useLongPress(() => {
    long.current = true;
    onPress(key);
  });
  const name = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const dim = isAway(item);
  const wrong = away(item) !== undefined && !isList(item) && item.library?.notFound;
  return (
    <div
      {...useListRow(key, picked)}
      aria-rowindex={place}
      aria-current={on || undefined}
      // One label: its name, what it is, how much it holds or how long it is, and what is wrong.
      aria-label={[item.message, ...(count ? [count] : []), ...said.map((s) => s.text)].join(", ")}
      className={cn(
        "group flex min-w-0 cursor-default flex-col rounded-lg p-1.5 select-none [-webkit-touch-callout:none] hover:bg-muted/60 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
        picked && "bg-primary/10 hover:bg-primary/15",
        on && "bg-primary/15 ring-1 ring-primary/40 ring-inset",
      )}
      {...longPress}
      onPointerDownCapture={(e) => {
        long.current = false;
        touched.current = e.pointerType === "touch";
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button, [role=menuitem], [role=checkbox]")) return;
        // The tap that ends a long-press picked it already.
        if (long.current) return void (long.current = false);
        onPick(key, touched.current && bulk ? "toggle" : howOf(e));
      }}
    >
      <div role="gridcell" className="flex min-w-0 flex-col gap-1.5">
        <div className="relative">
          <Picture
            item={item.ref}
            chip={item.library?.chip}
            corner={count}
            dim={dim}
            className="aspect-video w-full"
          />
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
              "absolute start-1.5 top-1.5 after:-inset-1.5",
              // White on a shade over a picture, as its count is, so it reads on any; not over the
              // page's own ground, as a document's or a pale one's is.
              !dim &&
                !isPlain(item) &&
                "not-data-checked:border-white not-data-checked:bg-black/30",
              "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-has-focus-visible:opacity-100",
              bulk || picked ? "opacity-100" : "pointer-coarse:pointer-events-none",
            )}
          />
          {bulk ? null : (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="secondary"
                    // The arrows move between the pictures; its menu is on the menu key too.
                    tabIndex={-1}
                    aria-label={x.t("queue.moreFor", { title: item.message })}
                    className="absolute end-1.5 top-1.5 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
                  />
                }
              >
                <MoreHorizontal aria-hidden />
              </DropdownMenuTrigger>
              <ItemMenu item={item} acts={acts} />
            </DropdownMenu>
          )}
        </div>
        <div className="flex min-w-0 items-start gap-1.5 px-0.5">
          <div className="min-w-0 flex-1">
            <Hinted
              hint={item.message}
              open={cut ? undefined : false}
              render={
                <span
                  ref={name}
                  onPointerEnter={() => setCut(isCut(name.current))}
                  className={cn(
                    "block truncate text-sm font-medium",
                    dim && "text-muted-foreground",
                  )}
                />
              }
            >
              {isList(item) ? <ListMark /> : null}
              <bdi>{item.message}</bdi>
            </Hinted>
            <span className="block truncate text-xs text-muted-foreground">
              <SaidLine parts={said} />
            </span>
          </div>
          {wrong && !bulk ? (
            <Button
              size="xs"
              variant="outline"
              tabIndex={-1}
              className="mt-3.5 shrink-0"
              onClick={() => acts.find(item)}
            >
              {x.action({ code: "find_it", message: "Find it" } as never)}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
});

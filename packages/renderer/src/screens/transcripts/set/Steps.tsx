// In a text opened from its playlist: the video before, the one after, and
// those around it to pick from.
import { Check, ChevronLeft, ChevronRight, ListVideo } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useText } from "@/i18n";
import type { LibraryItem } from "@/store";

/** How many to each side of it the menu names. */
const NEAR = 8;

/** `items`: the playlist's, in its order, as far as they are read; `at`: which of them is open. */
export function Steps({
  items,
  at,
  total,
  open,
}: {
  items: ReadonlyArray<LibraryItem>;
  at: number;
  total: number;
  open: (item: LibraryItem) => void;
}) {
  const x = useText();
  const [before, after] = [items[at - 1], items[at + 1]];
  const from = Math.max(0, at - NEAR);
  return (
    <span
      role="group"
      aria-label={x.t("transcripts.set.steps")}
      className="flex shrink-0 items-center rounded-lg bg-muted p-0.5"
    >
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={x.t("transcripts.set.before")}
        title={x.t("transcripts.set.before")}
        disabled={before === undefined}
        onClick={() => before && open(before)}
      >
        <ChevronLeft aria-hidden className="rtl:-scale-x-100" />
      </Button>
      <DropdownMenu>
        {/* On a phone the bar has room for the two arrows alone. */}
        <DropdownMenuTrigger
          render={<Button size="xs" variant="ghost" className="@max-sm/bar:hidden" />}
        >
          <ListVideo aria-hidden className="@max-lg/bar:hidden" />
          <span className="tabular-nums">
            {x.t("transcripts.set.place", { place: at + 1, total })}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-auto max-w-80 min-w-60">
          {items.slice(from, at + NEAR + 1).map((i, n) => (
            <DropdownMenuItem
              key={`${i.ref.site} ${i.ref.id}`}
              aria-current={from + n === at || undefined}
              onClick={() => open(i)}
            >
              <span className="min-w-5 text-xs text-muted-foreground tabular-nums">
                {x.number(from + n + 1)}
              </span>
              <span dir="auto" className="min-w-0 flex-1 truncate">
                {i.message}
              </span>
              {from + n === at ? <Check aria-hidden /> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={x.t("transcripts.set.after")}
        title={x.t("transcripts.set.after")}
        disabled={after === undefined}
        onClick={() => after && open(after)}
      >
        <ChevronRight aria-hidden className="rtl:-scale-x-100" />
      </Button>
    </span>
  );
}

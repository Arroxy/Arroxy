import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import { usePopupRoom } from "@/components/portal-container";
import { cn } from "@/lib/utils";

/**
 * A select whose list is long enough to need a search: a trigger that looks
 * like a Select's, and in its popup a search box over the list.  Items are
 * objects with a `label`, which the search and the trigger read.
 */
const Combobox = ComboboxPrimitive.Root;
const ComboboxValue = ComboboxPrimitive.Value;

function ComboboxTrigger({ className, children, ...props }: ComboboxPrimitive.Trigger.Props) {
  return (
    <ComboboxPrimitive.Trigger
      data-slot="combobox-trigger"
      className={cn(
        "flex h-7 min-h-[calc(1lh+0.25rem)] items-center justify-between gap-1.5 rounded-md border border-field bg-transparent px-3 text-sm transition-[color,box-shadow] duration-200 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 dark:bg-input/30",
        className,
      )}
      {...props}
    >
      <span className="min-w-0 flex-1 truncate text-start">{children}</span>
      <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </ComboboxPrimitive.Trigger>
  );
}

/** The popup: `search`, the search box's name and placeholder, and `empty`, what shows when nothing matches. */
function ComboboxContent({
  className,
  search,
  empty,
  children,
  ...props
}: Omit<ComboboxPrimitive.Popup.Props, "children"> & {
  search: string;
  empty: string;
  children: ComboboxPrimitive.List.Props["children"];
}) {
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Positioner
        {...usePopupRoom()}
        align="end"
        sideOffset={4}
        className="isolate z-50"
      >
        <ComboboxPrimitive.Popup
          data-slot="combobox-content"
          className={cn(
            "flex max-h-(--available-height) w-max max-w-(--available-width) min-w-(--anchor-width) flex-col rounded-lg bg-popover text-popover-foreground shadow-lg ring-1 ring-foreground/5 outline-none dark:ring-foreground/20",
            className,
          )}
          {...props}
        >
          <span className="flex items-center gap-2 border-b px-3">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="grid min-w-0 flex-1 text-sm *:col-start-1 *:row-start-1">
              {/* Keeps the popup as wide as the placeholder's words, whatever is typed or found. */}
              <span className="invisible h-0 truncate" aria-hidden>
                {search}
              </span>
              <ComboboxPrimitive.Input
                aria-label={search}
                placeholder={search}
                className="h-9 min-h-[calc(1lh+0.25rem)] w-full min-w-0 bg-transparent text-ellipsis outline-none placeholder:text-muted-foreground"
              />
            </span>
          </span>
          <ComboboxPrimitive.Empty className="px-3 py-4 text-sm text-muted-foreground empty:hidden">
            {empty}
          </ComboboxPrimitive.Empty>
          <ComboboxPrimitive.List
            data-slot="combobox-list"
            className="max-h-72 scroll-py-1 overflow-y-auto overscroll-contain p-1 empty:hidden"
          >
            {children}
          </ComboboxPrimitive.List>
        </ComboboxPrimitive.Popup>
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

function ComboboxItem({ className, children, ...props }: ComboboxPrimitive.Item.Props) {
  return (
    <ComboboxPrimitive.Item
      data-slot="combobox-item"
      className={cn(
        "relative flex min-h-7 w-full cursor-default items-center rounded-md py-1.5 ps-2 pe-8 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground",
        className,
      )}
      {...props}
    >
      <span className="min-w-0 truncate">{children}</span>
      <ComboboxPrimitive.ItemIndicator className="pointer-events-none absolute end-2 flex size-4 items-center justify-center">
        <CheckIcon className="size-4" aria-hidden />
      </ComboboxPrimitive.ItemIndicator>
    </ComboboxPrimitive.Item>
  );
}

export { Combobox, ComboboxContent, ComboboxItem, ComboboxTrigger, ComboboxValue };

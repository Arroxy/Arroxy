// A screen bar's Find, for a bar that names itself the `bar` container
// (`@container/bar`).  Where the bar has room (32 rem and more) it is a
// field of the width the caller gives it, its keys at its end.  In less room
// it is a search circle: focused it opens over the bar, on the bar's own
// ground, since beside the bar's other controls a placeholder has no room and
// Chromium shows no ellipsis while a field is focused; closed holding text,
// a dot says the list is filtered.  Blur closes it, and Escape clears its
// text, then closes it with focus kept on the circle, then goes on to the
// window's.  The window's Find command (Ctrl or Cmd+F) opens and focuses it.
import { useRef, useState } from "react";
import { Search } from "lucide-react";
import { Hinted } from "@/components/hint";
import { Input } from "@/components/ui/input";
import { useText } from "@/i18n";
import { keysText } from "@/components/shortcut";
import { keysOf, useCommand } from "@/commands/dispatch";
import { cn } from "@/lib/utils";

export function FindBox({
  value,
  onChange,
  placeholder,
  label,
  className,
  cover,
  short = false,
}: {
  value: string;
  /** `composing`: an input method is still at work on it, so its last sign may be half of one. */
  onChange: (value: string, composing: boolean) => void;
  placeholder: string;
  label: string;
  /** Its size where the bar has room. */
  className?: string;
  /**
   * Where it lies open over a narrow bar: inset classes, each `@max-lg/bar:`;
   * over a top row, `--clear-start` and `--clear-end` added (index.css).
   */
  cover: string;
  /** In little room its keys aren't shown, so its words have the box to themselves. */
  short?: boolean;
}) {
  const x = useText();
  const [open, setOpen] = useState(false);
  // Its hint is for the closed box under the pointer.  Left to itself, the one its focus asked for
  // would show as the box is left, over what is being pressed under it.
  const [hinted, setHinted] = useState(false);
  if (open && hinted) setHinted(false);
  const field = useRef<HTMLInputElement>(null);
  const filtered = !open && value !== "" ? x.t("find.filtered", { query: value }) : undefined;
  useCommand("find", () => {
    setOpen(true);
    field.current?.focus();
  });
  return (
    <div
      data-slot="find-box"
      data-open={open || undefined}
      className={cn(
        "relative @max-lg/bar:w-8 @max-lg/bar:max-w-none @max-lg/bar:min-w-8 @max-lg/bar:flex-none",
        "@max-lg/bar:data-open:absolute @max-lg/bar:data-open:z-10 @max-lg/bar:data-open:flex @max-lg/bar:data-open:w-auto @max-lg/bar:data-open:items-center @max-lg/bar:data-open:bg-background",
        className,
        open && cover,
      )}
    >
      <Search
        className="pointer-events-none absolute start-[9px] top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Hinted
        hint={filtered ?? ""}
        open={hinted && filtered !== undefined}
        onOpen={(to) => setHinted(to && !open)}
        render={
          <Input
            ref={field}
            value={value}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onClick={() => setOpen(true)}
            onChange={(e) => {
              setOpen(true);
              onChange(e.target.value, (e.nativeEvent as InputEvent).isComposing);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              if (value !== "") {
                e.stopPropagation();
                onChange("", false);
              } else if (open) setOpen(false);
            }}
            placeholder={placeholder}
            aria-label={filtered ?? label}
            aria-keyshortcuts="Control+F Meta+F"
            className={cn(
              "h-8 w-full ps-7 @max-lg/bar:pe-2",
              short ? "pe-2" : "pe-10",
              !open &&
                "@max-lg/bar:cursor-pointer @max-lg/bar:px-0 @max-lg/bar:text-transparent @max-lg/bar:placeholder:text-transparent",
              // Contrast themes draw transparent words too, so there they stand out of sight.
              !open && "@max-lg/bar:forced-colors:indent-[100vw]",
            )}
          />
        }
      >
        {null}
      </Hinted>
      {value === "" ? (
        <span
          className={cn(
            "pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground @max-lg/bar:hidden",
            short && "hidden",
          )}
          aria-hidden
        >
          <span dir="ltr">{keysText(keysOf("find"))}</span>
        </span>
      ) : open ? null : (
        <span
          data-slot="find-mark"
          className="pointer-events-none absolute end-0.5 top-0.5 hidden size-1.5 rounded-full bg-primary forced-colors:bg-[Highlight] @max-lg/bar:block"
          aria-hidden
        />
      )}
    </div>
  );
}

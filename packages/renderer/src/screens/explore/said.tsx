// What the window says while Explore is shown, such as what an add did:
// in Explore's toolbar rather than as a toast, which would cover the page.
import { useContext, useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Ellipsis, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type Toast, useStore } from "@/store";
import { useText } from "@/i18n";
import { useAct, useActionText } from "@/view/action";
import { ClaimToasts, SaidLines, toastDuration } from "@/view/said";

/**
 * Claims the store's toasts while it is mounted and shows them one at a
 * time, oldest first: each headline, in the toast's words, beside a button
 * that opens it whole with its reasons and actions, as the toast lists
 * them. Each stays as long as its toast would, and longer while the pointer
 * or focus is on it or it is open, and leaves the store only then, so
 * whatever is left when Explore goes shows as toasts.
 */
export function ExploreSaid() {
  const s = useStore();
  const x = useText();
  const act = useAct();
  const actionText = useActionText();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const claim = useContext(ClaimToasts);
  useEffect(() => {
    claim(true);
    return () => claim(false);
  }, [claim]);
  const said: Toast | undefined = s.toasts[0];
  const { dismiss } = s;
  const id = said?.id;
  const duration = said ? toastDuration(said) : 0;
  const waiting = open || hovered || focused;
  useEffect(() => {
    // A toast that stays has no timer: an infinite delay would fire at once.
    if (id === undefined || waiting || !Number.isFinite(duration)) return;
    const t = setTimeout(() => dismiss(id), duration);
    return () => clearTimeout(t);
  }, [id, waiting, duration, dismiss]);
  const box = useRef<HTMLDivElement>(null);
  const text = said ? String(x.t(said.key, said.values ?? {})) : "";
  const added = said?.key === "toast.added" || said?.key === "toast.addedPaused";
  const details = x.t("explore.saidDetails");
  return (
    <div
      ref={box}
      className="ms-1 flex min-w-0 shrink items-center gap-0.5"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      // A portal's events bubble here as React's, so focus moving into the
      // open popover stays inside.
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      {/* Always there, so a screen reader hears each new report. */}
      <div role="status" className="flex min-w-0 items-center gap-1.5 text-sm">
        {said ? (
          <>
            {added ? (
              <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
            ) : said.key === "toast.notAdded" ? (
              <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
            ) : (
              <Info className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            )}
            <span key={said.id} className="max-w-44 truncate @max-[38rem]/bar:sr-only">
              {text}
            </span>
          </>
        ) : null}
      </div>
      {said ? (
        <Popover open={open} onOpenChange={setOpen}>
          <Tooltip>
            <TooltipTrigger
              render={
                <PopoverTrigger
                  render={<Button size="icon-sm" variant="ghost" aria-label={details} />}
                />
              }
            >
              <Ellipsis aria-hidden />
            </TooltipTrigger>
            <TooltipContent>{details}</TooltipContent>
          </Tooltip>
          <PopoverContent align="end" className="flex w-80 flex-col gap-2 text-sm">
            <p className="font-medium">{text}</p>
            {said.lines?.length ? <SaidLines lines={said.lines} /> : null}
            {said.actions?.length ? (
              <span className="flex flex-wrap gap-1">
                {said.actions.map((a) => (
                  <Button
                    key={a.code}
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      void act(a);
                      setOpen(false);
                      setFocused(false);
                      dismiss(said.id);
                    }}
                  >
                    {actionText(a)}
                  </Button>
                ))}
              </span>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}

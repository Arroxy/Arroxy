// The thumb at the end of a coming feature's entry in the sidebar: a click
// votes for it. The first vote asks in a popover by the entry, saying what the
// vote carries, with "Don't ask again"; once the person has said so, a click
// sends at once. Either way a vote that went says "Noted" in a chip beside the
// entry for a few seconds, and the entry keeps a small filled thumb.
// Nothing is sent before a yes the person gave, here or once for all.
import { useRef, useState } from "react";
import { CircleCheck, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { SidebarMenuAction } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useText } from "@/i18n";
import { useVote, useVotes, useVoting } from "@/view/votes";

export function VoteThumb({ id, name }: { id: string; name: string }) {
  const x = useText();
  const { sent, ask, noted } = useVotes();
  const voting = useVoting();
  const { busy, vote } = useVote(id);
  const [open, setOpen] = useState(false);
  const [never, setNever] = useState(false);
  const yes = useRef<HTMLButtonElement>(null);
  if (!voting) return null;
  if (sent.includes(id))
    return (
      <Tooltip open={noted === id}>
        <TooltipTrigger
          render={
            <span
              data-sidebar="menu-action"
              role="img"
              aria-label={x.t("coming.vote.sentLabel", { feature: name })}
              className="pointer-events-none absolute end-1 top-1 flex size-5 items-center justify-center text-sidebar-primary group-data-[collapsible=icon]:hidden"
            />
          }
        >
          <ThumbsUp className="size-3.5 fill-current" aria-hidden />
        </TooltipTrigger>
        <TooltipContent side="inline-end" aria-hidden>
          <CircleCheck className="size-3.5 text-success" aria-hidden />
          {x.t("coming.vote.chip")}
        </TooltipContent>
      </Tooltip>
    );
  const label = x.t("coming.vote.thumb", { feature: name });
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setNever(false);
        if (!next) return setOpen(false);
        // Asking is off: the click is the yes.
        if (ask) setOpen(true);
        else void vote(false);
      }}
    >
      <PopoverTrigger
        // A held Enter's repeat that comes before focus reaches the yes would
        // press the thumb again and close the question it opened.
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.repeat) e.preventDefault();
        }}
        render={
          <SidebarMenuAction
            showOnHover
            aria-label={label}
            title={label}
            disabled={busy}
            className="w-6 end-0.5 peer-data-[size=sm]/menu-button:top-0.5"
          />
        }
      >
        {busy ? <Spinner aria-hidden /> : <ThumbsUp aria-hidden />}
      </PopoverTrigger>
      <PopoverContent
        side="inline-end"
        align="start"
        aria-label={label}
        // On the yes, so a held Enter that opened the question meets the guard below.
        initialFocus={yes}
        onKeyDown={(e) => {
          // A held Enter that opened the question repeats on what it moved focus to: never the yes.
          if (e.key === "Enter" && e.repeat) e.preventDefault();
        }}
      >
        <PopoverDescription className="text-sm text-popover-foreground">
          {x.t("coming.vote.ask", { feature: name })}
        </PopoverDescription>
        <Label row className="cursor-pointer items-start text-xs font-normal text-muted-foreground">
          <Checkbox className="mt-0.5" checked={never} onCheckedChange={(c) => setNever(c)} />
          {x.t("coming.vote.never")}
        </Label>
        <div className="flex flex-wrap gap-2">
          <Button
            ref={yes}
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void vote(never).then((went) => went && setOpen(false))}
          >
            {x.t("coming.vote.send")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
            {x.t("coming.vote.cancel")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

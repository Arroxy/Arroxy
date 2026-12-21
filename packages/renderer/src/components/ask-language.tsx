// "Ask for {language}": a vote for a language Arroxy has no words for, beside
// the line that says so (Settings › Language, first start, the import's
// preview). The core says which language that is and keeps the votes sent;
// asking first is this device's (view/votes.ts), as for a coming feature's
// vote: the first asks in a popover what the vote carries, with "Don't ask
// again", then one click. A vote that went says "Noted" for a few seconds,
// then "Asked", with no count. Nothing is sent before a yes the person gave,
// here or once for all.
import { useRef, useState } from "react";
import { CircleCheck } from "lucide-react";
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
import { useText } from "@/i18n";
import type { Action } from "@/store";
import { windowName } from "@/view/language";
import { useVote, useVotes, useVoting, voteKey } from "@/view/votes";

/**
 * The button that asks for `language` (a tag, such as `pl`), sending
 * `action`'s call where the core offers one; nothing where the core takes no
 * votes.
 */
export function AskLanguage({
  language,
  action,
}: {
  language: string;
  action?: Action | undefined;
}) {
  const x = useText();
  const vote = { kind: "language", code: language } as const;
  const key = voteKey(vote);
  const { sent, ask, noted, gone } = useVotes();
  const voting = useVoting();
  const { busy, vote: send } = useVote(vote, action);
  const [open, setOpen] = useState(false);
  const [never, setNever] = useState(false);
  const yes = useRef<HTMLButtonElement>(null);
  const name = windowName(language, x.lang);
  if (!voting || gone.includes(key)) return null;
  if (sent.includes(key))
    return (
      <span role="status" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <CircleCheck className="size-3.5 shrink-0 text-success" aria-hidden />
        {noted === key ? x.t("coming.vote.chip") : x.t("askLanguage.asked")}
      </span>
    );
  const label = x.t("code.action.ask_for_language", { language: name });
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setNever(false);
        if (!next) return setOpen(false);
        // Asking is off: the click is the yes.
        if (ask) setOpen(true);
        else void send(false);
      }}
    >
      <PopoverTrigger
        // A held Enter's repeat that comes before focus reaches the yes would
        // press the button again and close the question it opened.
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.repeat) e.preventDefault();
        }}
        render={<Button variant="outline" size="xs" disabled={busy} />}
      >
        {busy ? <Spinner aria-hidden /> : null}
        {label}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={label}
        initialFocus={yes}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.repeat) e.preventDefault();
        }}
      >
        <PopoverDescription className="text-sm text-popover-foreground">
          {x.t("askLanguage.ask", { language: name })}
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
            onClick={() => void send(never).then((went) => went && setOpen(false))}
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

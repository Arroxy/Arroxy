// A question whose answer is a few lines, such as a torrent's trackers.
import { type RefObject, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import type { Unsaved } from "@/view/refused";
import { SaidLines } from "@/view/said";
import { wrongLine } from "@/view/torrentParts";

export function TextAsk({
  title,
  about,
  shown = "",
  example,
  go,
  empty = false,
  from,
  takes,
  save,
  onClose,
}: {
  title: string;
  about: string;
  shown?: string;
  example: string;
  /** What its button says. */
  go: string;
  /** No text is an answer, too. */
  empty?: boolean;
  /** The button that opened it, which gets the focus back; a menu sees to that itself. */
  from?: RefObject<HTMLButtonElement | null> | undefined;
  /** Whether a line may be taken: one that can't is named. */
  takes: (line: string) => boolean;
  /** Answers why it can't be taken, where it can't: the window stays then. */
  save: (text: string) => Promise<Unsaved | undefined>;
  onClose: () => void;
}) {
  const x = useText();
  const [text, setText] = useState(shown);
  const [why, setWhy] = useState<Unsaved>();
  return (
    // What was typed goes only by Cancel, × or Escape, never by a click beside it.
    <Dialog
      open
      disablePointerDismissal={text !== shown}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent {...(from ? { finalFocus: from } : {})}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{about}</DialogDescription>
        </DialogHeader>
        <Textarea
          autoFocus
          aria-label={title}
          value={text}
          placeholder={example}
          spellCheck={false}
          dir="ltr"
          className="max-h-[50svh] min-h-36 font-mono text-xs md:text-xs"
          onChange={(e) => {
            setText(e.target.value);
            setWhy(undefined);
          }}
        />
        {why ? (
          <div role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
            {"lines" in why ? <SaidLines lines={why.lines} /> : why.reason}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {x.t("common.cancel")}
          </Button>
          <WorkingButton
            disabled={!empty && text.trim() === ""}
            press={async () => {
              const wrong = wrongLine(text, takes, shown);
              const no = wrong
                ? { reason: x.t("torrents.pane.wrongLine", { line: wrong.line, text: wrong.text }) }
                : await save(text);
              if (no) setWhy(no);
              else onClose();
            }}
          >
            {go}
          </WorkingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

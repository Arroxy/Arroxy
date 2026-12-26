// Downloads › the one line for all the text being got for finished downloads,
// such as transcripts.  They are no downloads, so no row has them, but they
// take slots and sites' limits as downloads do: the line says how many go on
// and what they wait for, opens to which they are, and stops them all.  It
// goes by itself once none does.
import { useEffect, useId, useState } from "react";
import { ChevronDown, ChevronRight, ScrollText } from "lucide-react";
import { column } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Queue, type Result, useRead } from "@/store";
import { useActionText } from "@/view/action";
import type { Run } from "@/view/run";

type Text = NonNullable<Queue["gettingText"]>;

/** How long one download's text goes on before the line shows, so a quick one never flashes by. */
const QUICK_MS = 3000;
/** How many of the downloads the open line names. */
const NAMED = 30;

export function GettingText({ queue, run }: { queue: Queue; run: Run }) {
  const text = queue.gettingText;
  return text === undefined ? null : (
    <Going text={text} stop={queue.actions.find((a) => a.code === "stop_text")} run={run} />
  );
}

function Going({
  text,
  stop,
  run,
}: {
  text: Text;
  stop: Queue["actions"][number] | undefined;
  run: Run;
}) {
  const x = useText();
  const label = useActionText();
  const list = useId();
  const [open, setOpen] = useState(false);
  const [quick, setQuick] = useState(true);
  useEffect(() => {
    // Capped, as the core may run on another computer, whose clock differs.
    const left = Math.min(QUICK_MS, Date.parse(text.since) + QUICK_MS - Date.now());
    const id = setTimeout(() => setQuick(false), Math.max(0, left));
    return () => clearTimeout(id);
  }, [text.since]);
  // Once shown, it stays until none goes on, though one alone is left.
  if (quick && text.count > 1) setQuick(false);
  if (quick && text.count === 1) return null;
  const hold = text.wait?._tag === "held" ? text.wait.hold : undefined;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className={cn("border-b bg-muted/60 py-2 text-sm", column)}>
      <div className="flex items-center gap-2">
        {text.wait === undefined ? (
          <Spinner className="shrink-0" aria-hidden />
        ) : (
          <ScrollText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={open}
          aria-controls={open ? list : undefined}
          className="-ms-1 px-1 text-sm font-normal"
          onClick={() => setOpen(!open)}
        >
          <span className="tabular-nums">{x.t("queue.gettingText", { count: text.count })}</span>
          <Chevron className={open ? undefined : "rtl:-scale-x-100"} aria-hidden />
        </Button>
        {stop ? (
          <WorkingButton
            size="xs"
            variant="outline"
            className="ms-auto shrink-0"
            aria-label={label(stop)}
            press={() => run(stop)}
          >
            {x.t("details.transcript.stop")}
          </WorkingButton>
        ) : null}
      </div>
      {text.wait === undefined ? null : (
        <p className="ps-6 text-xs text-muted-foreground">
          {hold ? x.code("hold", hold) : x.t("code.status.inLine")}
        </p>
      )}
      {open ? <Which id={list} text={text} /> : null}
    </div>
  );
}

/** The downloads whose text it is, the first of them by name. */
function Which({ id, text }: { id: string; text: Text }) {
  const x = useText();
  const records = useRead<Result>(text.of, text, NAMED).records ?? [];
  const more = records.length === 0 ? 0 : text.count - records.length;
  return (
    <ul id={id} className="mt-1 flex max-h-60 flex-col gap-1 overflow-y-auto ps-6">
      {records.map((r) => (
        <li key={r.ref.id} className="truncate" title={r.message}>
          {r.message}
        </li>
      ))}
      {more > 0 ? (
        <li className="text-xs text-muted-foreground">
          {x.t("queue.gettingTextMore", { count: more })}
        </li>
      ) : null}
    </ul>
  );
}

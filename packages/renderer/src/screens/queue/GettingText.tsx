// Downloads › the one line for all the text being got for finished downloads,
// such as transcripts.  They are no downloads, so no row has them, but they
// take slots and sites' limits as downloads do: the line says how many go on
// and what they wait for, opens to which they are, and stops them all.  It
// goes by itself once none does.
import { type ReactNode, useEffect, useId, useState } from "react";
import { ChevronDown, ChevronRight, ScrollText, TriangleAlert } from "lucide-react";
import { column } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Queue, type Result, useRead } from "@/store";
import { useActionText } from "@/view/action";
import type { Run } from "@/view/run";
import { Missing } from "@/screens/actions/GetSubtitles";

type Text = NonNullable<Queue["gettingText"]>;

/** How long one download's text goes on before the line shows, so a quick one never flashes by. */
const QUICK_MS = 3000;
/** How many of the downloads the open line names. */
const NAMED = 30;

/** The notice this line stands for (contract, `subtitles_incomplete`), which no other place in Downloads shows too. */
export const isTextEnded = (n: Queue["notices"][number]) => n.code === "subtitles_incomplete";

export function GettingText({ queue, run }: { queue: Queue; run: Run }) {
  const text = queue.gettingText;
  const ended = queue.notices.find(isTextEnded);
  return text !== undefined ? (
    <Going text={text} stop={queue.actions.find((a) => a.code === "stop_text")} run={run} />
  ) : ended ? (
    <Ended notice={ended} run={run} />
  ) : null;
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
  const paused = text.paused === true;
  const together = text.together;
  const count = x.t("queue.gettingText", { count: text.count });
  return (
    <Line
      icon={
        text.wait === undefined && !paused ? (
          <Spinner className="shrink-0" aria-hidden />
        ) : (
          <ScrollText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        )
      }
      says={
        // Those asked for together, once some are done and nothing else goes on beside them.
        together !== undefined && together.done > 0 && text.count === together.asked - together.done
          ? x.t("queue.gettingTextDone", { done: together.done, total: together.asked })
          : count
      }
      acts={
        stop ? (
          <WorkingButton
            size="xs"
            variant="outline"
            aria-label={label(stop)}
            press={() => run(stop)}
          >
            {x.t("details.transcript.stop")}
          </WorkingButton>
        ) : null
      }
      note={
        paused
          ? x.t("queue.gettingTextPaused")
          : text.wait === undefined
            ? undefined
            : hold
              ? x.code("hold", hold)
              : x.t("code.status.inLine")
      }
      which={(id) => <Which id={id} of={text.of} count={text.count} at={text} />}
    />
  );
}

function Ended({ notice, run }: { notice: Queue["notices"][number]; run: Run }) {
  const x = useText();
  const label = useActionText();
  const { count } = notice.params as { readonly count: number };
  return (
    <Line
      icon={<TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />}
      says={x.code("notice", notice)}
      acts={notice.actions.map((a) => (
        <WorkingButton
          key={a.code}
          size="xs"
          variant={a.code === "dismiss" ? "ghost" : "outline"}
          press={() => run(a)}
        >
          {label(a)}
        </WorkingButton>
      ))}
      which={(id) => <Which id={id} of={missing} count={count} at={notice} why />}
    />
  );
}
const missing = { _tag: "result" as const, where: { textMissing: true as const } };

function Line({
  icon,
  says,
  acts,
  note,
  which,
}: {
  icon: ReactNode;
  says: string;
  acts: ReactNode;
  note?: string | undefined;
  /** What it opens to, with the id it is found by. */
  which: (id: string) => ReactNode;
}) {
  const list = useId();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className={cn("border-b bg-muted/60 py-2 text-sm", column)}>
      <div className="flex flex-wrap items-center gap-2">
        {icon}
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={open}
          aria-controls={open ? list : undefined}
          className="-ms-1 h-auto min-w-0 px-1 text-start text-sm font-normal whitespace-normal"
          onClick={() => setOpen(!open)}
        >
          <span className="tabular-nums">{says}</span>
          <Chevron className={open ? undefined : "rtl:-scale-x-100"} aria-hidden />
        </Button>
        <div className="ms-auto flex shrink-0 gap-1">{acts}</div>
      </div>
      {note === undefined ? null : <p className="ps-6 text-xs text-muted-foreground">{note}</p>}
      {open ? which(list) : null}
    </div>
  );
}

/** The downloads `of` names, the first of them by name, with `why` some subtitles are missing. `at`: read anew as it changes. */
function Which({
  id,
  of,
  count,
  at,
  why = false,
}: {
  id: string;
  of: Text["of"];
  count: number;
  at: unknown;
  why?: boolean;
}) {
  const x = useText();
  const records = useRead<Result>(of, at, NAMED).records ?? [];
  const more = records.length === 0 ? 0 : count - records.length;
  return (
    <ul id={id} className="mt-1 flex max-h-60 flex-col gap-1 overflow-y-auto ps-6">
      {records.map((r) => (
        <li key={r.ref.id} className="truncate" title={r.message}>
          {r.message}
          {why && r.transcriptChecked ? (
            <span className="block text-xs text-wrap text-muted-foreground">
              <Missing checked={r.transcriptChecked} />
            </span>
          ) : null}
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

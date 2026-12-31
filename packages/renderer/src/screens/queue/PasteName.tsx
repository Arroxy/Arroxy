// One name of a paste, as its pane shows it: the result taken for it, with who
// made it and how long it runs, why it may be the wrong one, and the way to
// another; and how far the names have got, said once over all of them.
import { memo } from "react";
import { Check, ChevronDown, CircleAlert, Search, SkipForward } from "lucide-react";
import type { PastedName } from "@arroxy/client/pasted-names";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { Picture, ToneIcon, useStatusText } from "@/components/task-bits";
import { type Action, type Task, useListed, useSearches } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useActionText } from "@/view/action";
import { cameOf, doubtOf, type NamesProgress } from "@/view/names";
import { lineFixOf } from "@/view/routeFix";
import { sameRow } from "@/view/sameRow";
import { questionOf, statusOf } from "@/view/task";
import { type Verdict, VerdictNote } from "./PasteRow";

/** What a name's controls do, one object for as long as its list shows. */
export type NameDoes = {
  readonly run: (a: Action) => void;
  /** Takes this result for the name in place of the one taken. */
  readonly take: (t: Task, entry: string) => void;
  /** Takes the one after it, and after the last the first. */
  readonly next: (t: Task) => void;
  /** Downloads what the paste takes but these names, which go to Several links to search for elsewhere. */
  readonly elsewhere: (tasks: ReadonlyArray<string>) => void;
  readonly show: (task: string) => void;
};

/** One name's row; it draws again only when what it is given says something else (`sameRow`). */
export const PasteName = memo(NameRow, sameRow);
function NameRow({
  t,
  n,
  name,
  verdict,
  does,
}: {
  t: Task;
  n: number;
  name: PastedName;
  verdict: Verdict | undefined;
  does: NameDoes;
}) {
  const x = useText();
  const statusText = useStatusText();
  const came = cameOf(t);
  const taking = t.summary?.taking;
  const says: Verdict | undefined = taking?.had ? { _tag: "had" } : verdict;
  const doubt = came === "found" ? doubtOf(t) : undefined;
  const title = taking?.title ?? name.words;
  const ticked = !t.unticked;
  const turn = t.actions.find((a) => a.code === (ticked ? "untick" : "tick"));
  const st = statusOf(t);
  const q = questionOf(t);
  const swaps =
    taking?.others === true && q?.actions.some((a) => a.code === "save_answer") === true;
  return (
    <div
      data-key={t.ref.id}
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5 text-sm"
    >
      <Checkbox
        checked={ticked}
        disabled={turn === undefined}
        onCheckedChange={() => turn && does.run(turn)}
        aria-label={x.t(ticked ? "pastePane.untickOne" : "pastePane.tickOne", { link: title })}
      />
      <span className="w-5 shrink-0 text-end text-xs text-muted-foreground tabular-nums">
        {x.number(n)}
      </span>
      {taking ? (
        <Picture item={taking.item} className="h-10 w-16" />
      ) : (
        <span
          className="grid h-10 w-16 shrink-0 place-items-center rounded-md bg-muted"
          aria-hidden
        >
          <Search className="size-4 text-muted-foreground" />
        </span>
      )}
      <span className="min-w-0 flex-[1_1_8rem]">
        <bdi
          className={cn("block truncate", taking ? "font-medium" : "text-muted-foreground")}
          title={title}
        >
          {title}
        </bdi>
        {taking ? (
          <span className="block text-xs [overflow-wrap:anywhere] text-muted-foreground">
            {x.joined([
              ...(taking.by === undefined ? [] : [taking.by]),
              ...(taking.duration === undefined ? [] : [x.length(taking.duration)]),
              x.t("names.for", { name: name.words }),
            ])}
          </span>
        ) : came === "nothing" ? (
          <span className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <ToneIcon tone={st.tone} className="mt-px size-3.5 shrink-0" />
            <bdi className="min-w-0 [overflow-wrap:anywhere]">
              {st.tone === "failed" ? statusText(st) : x.t("names.nothing")}
            </bdi>
          </span>
        ) : null}
        {doubt ? (
          <span className="flex items-start gap-1.5 text-xs text-warning">
            <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            <bdi className="min-w-0 [overflow-wrap:anywhere]">{x.code("notice", doubt)}</bdi>
          </span>
        ) : null}
        {says ? (
          <span className="mt-0.5 flex text-xs text-muted-foreground">
            <VerdictNote v={says} show={does.show} />
          </span>
        ) : null}
      </span>
      {taking && swaps ? (
        <span className="ms-auto flex items-center">
          <Button
            size="xs"
            variant="outline"
            className="rounded-e-none"
            aria-label={x.t("names.nextFor", { name: name.words })}
            onClick={() => does.next(t)}
          >
            <SkipForward className="rtl:-scale-x-100" aria-hidden />
            {x.t("names.next")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="outline"
                  className="rounded-s-none border-s-0"
                  aria-label={x.t("names.allFor", { name: name.words })}
                />
              }
            >
              <ChevronDown aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-80 min-w-64">
              <OtherResults t={t} taken={taking.entry} take={(entry) => does.take(t, entry)} />
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      ) : null}
    </div>
  );
}

// Every result the search listed, the one taken marked; followed only while the menu is open.
function OtherResults({
  t,
  taken,
  take,
}: {
  t: Task;
  taken: string;
  take: (entry: string) => void;
}) {
  const x = useText();
  const p = questionOf(t)?.prompts.find((q) => q._tag === "entries");
  const { listed } = useListed(p?.listed.of);
  if (listed === undefined)
    return (
      <p className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
        <Spinner aria-hidden />
        {x.t("names.reading")}
      </p>
    );
  return listed
    .filter((e) => !e.isList && e.out === undefined)
    .map((e) => {
      const { entry } = e.ref as { readonly entry: string };
      const facts = x.joined([
        ...(e.by === undefined ? [] : [e.by]),
        ...(e.duration === undefined ? [] : [x.length(e.duration)]),
      ]);
      return (
        <DropdownMenuItem
          key={entry}
          aria-current={entry === taken || undefined}
          className="items-start"
          onClick={() => take(entry)}
        >
          <Check className={cn("mt-0.5", entry !== taken && "invisible")} aria-hidden />
          <span className="min-w-0">
            <bdi className="block truncate">{e.title}</bdi>
            {facts ? <span className="block text-xs text-muted-foreground">{facts}</span> : null}
          </span>
        </DropdownMenuItem>
      );
    });
}

/**
 * How far the paste's names have got, while any still waits: how many are
 * looked up, and, once their site makes them all wait, until when and why,
 * with the ways past it; then how many found nothing, if any, with the way to
 * search for those elsewhere.
 */
export function NamesFar({
  far,
  others,
  does,
}: {
  far: NamesProgress;
  /** Whether the paste takes anything but the names Search elsewhere would put aside. */
  others: boolean;
  does: Pick<NameDoes, "run" | "elsewhere">;
}) {
  const searching = useSearches();
  const x = useText();
  const actionText = useActionText();
  const { asking, nothing, count, wait } = far;
  // One unticked is left out already.
  const left = wait
    ? [...asking.filter((t) => !t.unticked), ...nothing]
    : asking.length
      ? []
      : nothing;
  if (!asking.length && !nothing.length) return null;
  const done = count - asking.length;
  const fix = wait?.why === "turnedAway" ? lineFixOf(wait.of) : undefined;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      {/* The count alone changes with every name, so only what makes them wait is announced. */}
      <p
        className="flex min-w-0 flex-1 basis-48 items-start gap-2"
        role={wait || !asking.length ? "status" : undefined}
      >
        {wait || !asking.length ? (
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
        ) : (
          <Spinner className="size-3.5 shrink-0" aria-hidden />
        )}
        <span className="min-w-0">
          {wait
            ? x.t(wait.why === "paced" ? "names.paced" : "names.turnedAway", {
                done,
                count,
                left: asking.length,
                site: x.name.site(wait.site),
                timed: wait.until === undefined ? "no" : "yes",
                time: wait.until === undefined ? "" : x.timeOfDay(wait.until),
              })
            : asking.length
              ? x.t("names.lookedUp", { done, count })
              : x.t("names.nothingFor", { count: nothing.length })}
        </span>
      </p>
      {fix ? (
        <Button size="xs" variant="outline" onClick={() => does.run(fix)}>
          {actionText(fix)}
        </Button>
      ) : null}
      {searching && left.length ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => does.elsewhere(left.map((t) => t.ref.id))}
        >
          {x.t(others ? "names.restElsewhere" : "names.elsewhere", { count: left.length })}
        </Button>
      ) : null}
    </div>
  );
}

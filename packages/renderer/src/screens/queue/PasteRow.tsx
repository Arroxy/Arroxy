// One link of a paste, as the bar's one-link row and the paste's pane show
// it, and how its look-up stands.
import { type ReactNode, useId } from "react";
import { ChevronRight, CopyCheck, ListVideo, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { Hinted } from "@/components/hint";
import { StatusBar, Thumb, ToneIcon, useStatusText } from "@/components/task-bits";
import type { Action, Plan, Task } from "@/store";
import { TaskTitle } from "@/components/coded";
import { useText } from "@/i18n";
import { hasTitle, questionOf, statusOf, titleOf } from "@/view/task";
import { cn } from "@/lib/utils";

type Planned = Plan["planned"][number];

// Whether a link's look-up is on its way: it has found nothing of it yet, or it is a list,
// which names itself and says its total before its listing ends.
export const looksUp = (t: Task) => {
  const st = statusOf(t);
  return (
    (st.tone === "lookingUp" || st.key.startsWith("status.inLine")) &&
    (!hasTitle(t) || isListRow(t))
  );
};
// Whether the row's task is a list, which its record says before the core counts it.
export const isListRow = (t: Task) => t.summary?.list !== undefined || t.choicesReach === "entries";

// One link of the paste: its picture and title once looked up, else its
// link; how its look-up stands, in the queue's words; the other links
// pasted that lead to the same download; and Remove, which
// takes it out of the paste. The one the side pane shows is marked, as the
// queue marks its open row. In a paste of several, the question it asks
// opens in the side pane (`choose`); a paste's one link holds its
// buttons under its title instead (`actions`).
export function PasteRow({
  t,
  repeats,
  on,
  remove: send,
  choose,
  actions,
  kind,
  n,
  tick,
  door,
  extra,
}: {
  t: Task;
  /** In a paste's pane: the link's number, as pasted. */
  n?: number;
  /** In a paste's pane: whether Download takes it, and its Tick or Untick, when the core offers one. */
  tick?: { readonly on: boolean; readonly turn: (() => void) | undefined };
  /** In a paste's pane, on a list's row: what Download takes of it, which opens its choosing. */
  door?: { readonly label: string; readonly name: string; readonly open: () => void };
  /** In a paste's pane: more controls of the row, such as its profile or Sign in, before its door. */
  extra?: ReactNode;
  /** What the link names before its look-up says, which words the look-up. */
  kind: NonNullable<NonNullable<Planned["input"]>["list"]>["kind"] | undefined;
  /** The other links pasted that lead to this same download. */
  repeats: ReadonlyArray<string>;
  /** The side pane shows it. */
  on: boolean;
  /** Takes the link out; none where ticks stand for it. */
  remove: ((a: Action) => void) | undefined;
  choose: (() => void) | undefined;
  actions: ReactNode;
}) {
  const x = useText();
  const statusText = useStatusText();
  const st = statusOf(t);
  const title = titleOf(t);
  const status = statusText(st);
  const statusId = useId();
  // A link's look-up on its way, in line or running, with nothing of it known yet.
  const searching = looksUp(t);
  const lookedUp = st.key === "status.lookedUp";
  const remove = send ? t.actions.find((a) => a.code === "remove") : undefined;
  const q = questionOf(t);
  // A looked-up list says its kind, who made it and how many it holds, and how many of them
  // the library has already, before anything is asked.
  const entries = q?.prompts.flatMap((p) => (p._tag === "entries" ? [p] : []))[0];
  const listed = t.summary?.list;
  const total = listed?.total ?? entries?.total;
  // What the library already has of the list, as the core counts it: absent when none.
  const had = listed?.had ?? 0;
  // A page whose one video is embedded from another site says so instead.
  const embedded = t.summary?.embeddedFrom;
  const facts =
    listed === undefined
      ? embedded === undefined
        ? undefined
        : x.t("add.embedFacts", { host: embedded.host, word: embedded.entryWord })
      : x.t(entries?.list.changes ? "add.listMixFacts" : "add.listFacts", {
          kind: listed.kind ?? "playlist",
          hasBy: t.summary?.by ? "yes" : "no",
          by: t.summary?.by ?? "",
          tab: entries?.list.tab ?? "none",
          hasTotal: total === undefined ? "no" : "yes",
          total: total ?? 0,
          word: listed.entryWord,
          had,
          all: total !== undefined && total > 0 && had >= total ? "yes" : "no",
        });
  // The question it asks opens in the side pane from here.
  const asks = choose !== undefined && q !== undefined && !q.pending;
  return (
    <li
      aria-current={on || undefined}
      className={cn(
        "flex flex-col text-sm",
        on &&
          "bg-primary/15 ring-1 ring-primary/40 ring-inset first:rounded-t-[9px] last:rounded-b-[9px]",
      )}
    >
      <div className="flex items-center gap-3 px-3 py-1.5">
        {tick ? (
          <Checkbox
            checked={tick.on}
            disabled={tick.turn === undefined}
            onCheckedChange={() => tick.turn?.()}
            aria-label={x.t(tick.on ? "pastePane.untickOne" : "pastePane.tickOne", { link: title })}
          />
        ) : null}
        {n !== undefined ? (
          <span className="w-5 shrink-0 text-end text-xs text-muted-foreground tabular-nums">
            {x.number(n)}
          </span>
        ) : null}
        {listed ? (
          <div
            className="relative grid h-10 w-16 shrink-0 place-items-center rounded-md bg-muted"
            aria-hidden
          >
            <ListVideo className="size-5 text-muted-foreground" />
            {total ? (
              <span className="absolute end-0.5 bottom-0.5 rounded-sm bg-black/70 px-1 text-[11px] leading-4 text-white tabular-nums">
                {x.number(total)}
              </span>
            ) : null}
          </div>
        ) : (
          <Thumb t={t} className="h-10 w-16" />
        )}
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate",
              hasTitle(t) ? "font-medium" : "font-mono text-xs text-muted-foreground",
            )}
          >
            <TaskTitle t={t} title={title} />
            {/* An embed's row names the page's site, whose profile its video follows. */}
            {lookedUp && embedded !== undefined ? ` · ${embedded.page}` : null}
          </span>
          {/* The status wraps rather than cuts, the row narrow beside the side pane. */}
          {searching ? (
            <span className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
              <Spinner className="mt-px size-3.5 shrink-0" aria-hidden />
              <bdi id={statusId} className="min-w-0 [overflow-wrap:anywhere]">
                {x.t("add.lookingUpKind", { kind: listed?.kind ?? kind ?? "link" })}
              </bdi>
            </span>
          ) : lookedUp ? (
            // A looked-up list says what it holds on its facts line; a video, who made it.
            <span className="block text-xs [overflow-wrap:anywhere] text-muted-foreground">
              <bdi id={statusId} className={facts ? "sr-only" : undefined}>
                {facts || !t.summary?.by ? status : `${t.summary.by} · ${status}`}
              </bdi>
            </span>
          ) : (
            <span className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
              {t.item?.site ? (
                <span className="shrink-0 font-medium">{x.name.site(t.item.site)}</span>
              ) : null}
              <ToneIcon tone={st.tone} className="mt-px size-3.5 shrink-0" />
              <span
                className={cn(
                  "min-w-0 [overflow-wrap:anywhere]",
                  st.tone === "failed" && "text-destructive",
                )}
              >
                <bdi id={statusId}>{status}</bdi>
              </span>
            </span>
          )}
          <StatusBar s={st} className="mt-1" />
          {facts ? (
            <span className="block text-xs [overflow-wrap:anywhere] text-muted-foreground">
              {facts}
            </span>
          ) : null}
          {/* A video in a list: which one was pasted, as the list's row names it. */}
          {t.summary?.named ? (
            <span className="block text-xs [overflow-wrap:anywhere] text-muted-foreground">
              {x.t("add.pastedFrom", { title: t.summary.named.title })}
            </span>
          ) : null}
        </span>
        {extra}
        {door && !on ? (
          <Button size="xs" variant="outline" aria-label={door.name} onClick={door.open}>
            {door.label}
            <ChevronRight className="rtl:-scale-x-100" aria-hidden />
          </Button>
        ) : asks && !on ? (
          <Button
            size="xs"
            variant="outline"
            aria-label={x.t("add.chooseOne", { link: title })}
            onClick={choose}
          >
            {x.t("add.choose")}
          </Button>
        ) : null}
        {remove && send ? (
          // Its hint and description carry the row's title and status in
          // full, which a narrow row cuts and nothing else on it takes focus to show.
          <Hinted
            hint={x.t("add.removeHint", { link: title, status })}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={x.t("add.removeLink", { link: title })}
                aria-describedby={statusId}
                onClick={() => send(remove)}
              />
            }
          >
            <X aria-hidden />
          </Hinted>
        ) : null}
      </div>
      {/* Under the title, in full: nothing on the row takes focus to show a cut link. */}
      {repeats.map((link, n) => (
        <p
          key={n}
          className="flex items-start gap-1.5 ps-22 pe-3 pb-1.5 text-xs text-muted-foreground"
        >
          <CopyCheck className="mt-px size-3.5 shrink-0" aria-hidden />
          <bdi className="min-w-0 [overflow-wrap:anywhere]">{x.t("add.alsoAs", { link })}</bdi>
        </p>
      ))}
      {/* While the pane beside holds its link, the row stays marked and its buttons wait. */}
      {!on && actions ? (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-2 ps-22">{actions}</div>
      ) : null}
    </li>
  );
}

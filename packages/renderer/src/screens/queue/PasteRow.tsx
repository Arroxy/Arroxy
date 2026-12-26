// One link of a paste of several, as the paste's pane shows it, and how its
// look-up stands.
import { fileFacts } from "@arroxy/client/file";
import { memo } from "react";
import { ChevronDown, ChevronRight, ListVideo } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBar, Thumb, ToneIcon, useStatusText } from "@/components/task-bits";
import { type Action, type Plan, type Task, useHeldNow } from "@/store";
import { TaskTitle } from "@/components/coded";
import { useText } from "@/i18n";
import { hasTitle, questionOf, statusOf, titleOf, triesFirst, waitOf } from "@/view/task";
import { sameRow } from "@/view/sameRow";
import { useActionText } from "@/view/action";
import { listKindOf } from "@/screens/details/paneName";
import { cn } from "@/lib/utils";

type Planned = Plan["planned"][number];
/** What the core says a new add of a link would repeat (contract `InputPlan.verdict`). */
export type Verdict = NonNullable<NonNullable<Planned["input"]>["verdict"]>;

/**
 * Says what the core says a new add of the link would repeat: a copy in
 * Downloads, which `show` opens, or a result the library has; nothing for
 * one a newer core says that this window doesn't know. `again`: a Download
 * the core left out for that copy can be sent again all the same (Add it
 * again, or `againText`, the label of the action the core offered), `count`
 * links of it.
 */
export function VerdictNote({
  v,
  show,
  again,
  againText,
  count = 1,
}: {
  v: Verdict;
  show: ((task: string) => void) | undefined;
  again?: (() => void) | undefined;
  againText?: string | undefined;
  count?: number;
}) {
  const x = useText();
  if (v._tag === "had")
    return (
      <span className="rounded bg-success/10 px-1.5 py-0.5 text-success">{x.t("add.haveIt")}</span>
    );
  if (v._tag === "continues") return <span>{x.t("add.card.continues")}</span>;
  if (v._tag !== "in_downloads") return null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {count > 1 ? x.t("add.inDownloadsCount", { count }) : x.t("add.inDownloads")}
      {show && count === 1 ? (
        <>
          <span aria-hidden>·</span>
          <Button
            variant="link"
            size="xs"
            className="h-auto min-h-0 p-0 text-xs underline decoration-primary/50"
            aria-label={x.t("add.showInDownloads")}
            onClick={() => show(v.task)}
          >
            {x.t("add.show")}
          </Button>
        </>
      ) : null}
      {again ? (
        <>
          <span aria-hidden>·</span>
          <Button
            variant="link"
            size="xs"
            className="h-auto min-h-0 p-0 text-xs underline decoration-primary/50"
            onClick={again}
          >
            {againText ?? x.t("add.addAgain", { count })}
          </Button>
        </>
      ) : null}
    </span>
  );
}

// Whether a link's look-up is on its way: it has found nothing of it yet (no summary, which
// the core gives once it found the item, titled or not), or it is a list, which names itself
// and says its total before its listing ends.
export const looksUp = (t: Task) => {
  const st = statusOf(t);
  return (
    (st.tone === "lookingUp" || st.key.startsWith("status.inLine")) &&
    (t.summary === undefined || isListRow(t))
  );
};
type NamedKind = NonNullable<NonNullable<Planned["input"]>["list"]>["kind"] | undefined;
/**
 * What a link's look-up is of, for its words: the list it names, `named` until the look-up says
 * its kind, or `link` for anything else, as where only its video is taken.
 */
export const lookedUpKind = (t: Task | undefined, named: NamedKind) =>
  t?.spec.choices?.["itemOrList"] === "item" ? "link" : (t?.summary?.list?.kind ?? named ?? "link");
// Whether the row's task is a list, which its record says before the core counts it.
export const isListRow = (t: Task) => t.summary?.list !== undefined || t.choicesReach === "entries";

/** What a row's controls do, one object for as long as its list shows, so a row handed it draws no more often for it. */
export type RowDoes = {
  /** Opens the row's question, or a list's choosing, in the side pane. */
  readonly choose: (task: string) => void;
  /** Opens a task in Downloads, as the verdict's Show does. */
  readonly show: (task: string) => void;
  /** Runs an action of the row's task; `at` is where it stands when that isn't among the task's own (`useAct`). */
  readonly run: (a: Action, at?: "hold") => void;
  readonly edit: (t: Task, patch: Readonly<Record<string, unknown>>) => void;
};

/**
 * One link of the paste: its tick, its number as pasted, its picture and
 * title once looked up, else its link; how its look-up stands, in the queue's
 * words; and its own controls.  The one the side pane shows is marked, as the
 * queue marks its open row, and the question it asks opens in the side pane.
 * It draws again only when what it is given says something else (`sameRow`).
 */
export const PasteRow = memo(LinkRow, sameRow);
function LinkRow({
  t,
  n,
  on,
  takes,
  profiles,
  verdict,
  kind,
  does,
}: {
  t: Task;
  n: number;
  /** The side pane shows it. */
  on: boolean;
  /** On a list's row: what Download takes of it, which opens its choosing. */
  takes: string | undefined;
  /** The profiles it may take, where each link has its own; none while one serves all. */
  profiles: ReadonlyArray<{ readonly value: string; readonly label: string }> | undefined;
  /** What the core says a new add of the link would repeat, under its status. */
  verdict: Verdict | undefined;
  /** What the link names before its look-up says, which words the look-up. */
  kind: NamedKind;
  does: RowDoes;
}) {
  const x = useText();
  const statusText = useStatusText();
  const says: Verdict | undefined =
    t.continues === undefined ? verdict : { _tag: "continues", task: t.continues };
  const st = statusOf(useHeldNow(t));
  const title = titleOf(t);
  const status = statusText(st);
  // A link's look-up on its way, in line or running, with nothing of it known yet.
  // A look-up whose site has stopped answering says so, as any wait does.
  const searching = looksUp(t) && st.key !== "status.quiet";
  const lookedUp = st.key === "status.lookedUp";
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
        ? x.joined(fileFacts(x, t) ?? [])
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
  const asks = q !== undefined && !q.pending;
  const ticked = !t.unticked;
  const turn = t.actions.find((a) => a.code === (ticked ? "untick" : "tick"));
  return (
    <li
      data-key={t.ref.id}
      aria-current={on || undefined}
      className={cn(
        "flex flex-col text-sm",
        on &&
          "bg-primary/15 ring-1 ring-primary/40 ring-inset first:rounded-t-[9px] last:rounded-b-[9px]",
      )}
    >
      {/* Its controls go on a line of their own under the title where both don't fit, as on a
          phone, so the title and its status keep the row's width; there they wrap, at its end. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5">
        <Checkbox
          checked={ticked}
          disabled={turn === undefined}
          onCheckedChange={() => turn && does.run(turn)}
          aria-label={x.t(ticked ? "pastePane.untickOne" : "pastePane.tickOne", { link: title })}
        />
        <span className="w-5 shrink-0 text-end text-xs text-muted-foreground tabular-nums">
          {x.number(n)}
        </span>
        {listed ? (
          <div
            className="relative grid h-10 w-16 shrink-0 place-items-center rounded-md bg-muted"
            aria-hidden
          >
            <ListVideo className="size-5 text-muted-foreground" />
            {total ? (
              <span className="absolute end-0.5 bottom-0.5 rounded-sm bg-black/70 px-1 text-2xs text-white tabular-nums">
                {x.number(total)}
              </span>
            ) : null}
          </div>
        ) : (
          <Thumb t={t} className="h-10 w-16" />
        )}
        <span className="min-w-0 flex-[1_1_8rem]">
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
              <bdi dir={x.dir} className="min-w-0 [overflow-wrap:anywhere]">
                {x.t("add.lookingUpKind", { kind: lookedUpKind(t, kind) })}
              </bdi>
            </span>
          ) : lookedUp ? (
            // A looked-up list says what it holds on its facts line; a video, who made it.
            <span className="block text-xs [overflow-wrap:anywhere] text-muted-foreground">
              <bdi dir={x.dir} className={facts ? "sr-only" : undefined}>
                {facts || !t.summary?.by ? status : x.joined([t.summary.by, status])}
                {/* Its length shows only on its picture, which screen readers skip. */}
                {!facts && t.summary?.duration ? (
                  <span className="sr-only">{`, ${x.length(t.summary.duration)}`}</span>
                ) : null}
              </bdi>
            </span>
          ) : (
            <span className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
              {t.item?.site && st.key !== "status.quiet" ? (
                <span className="shrink-0 font-medium">{x.name.site(t.item.site)}</span>
              ) : null}
              <ToneIcon tone={st.tone} className="mt-px size-3.5 shrink-0" />
              <span
                className={cn(
                  "min-w-0 [overflow-wrap:anywhere]",
                  st.tone === "failed" && "text-destructive",
                )}
              >
                <bdi>{status}</bdi>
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
          {t.summary?.named?.title !== undefined ? (
            <span className="block text-xs [overflow-wrap:anywhere] text-muted-foreground">
              {x.t("add.pastedFrom", { title: t.summary.named.title })}
            </span>
          ) : null}
          {says ? (
            <span className="mt-0.5 flex text-xs text-muted-foreground">
              <VerdictNote v={says} show={does.show} />
            </span>
          ) : null}
        </span>
        <span className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-3 empty:hidden">
          <RowControls t={t} title={title} profiles={profiles} does={does} />
          {takes !== undefined && !on ? (
            <Button
              size="xs"
              variant="outline"
              aria-label={x.t("pastePane.doorName", {
                kind: listKindOf(t),
                title,
                figure: takes,
              })}
              onClick={() => does.choose(t.ref.id)}
            >
              {takes}
              <ChevronRight className="rtl:-scale-x-100" aria-hidden />
            </Button>
          ) : asks && !on ? (
            <Button
              size="xs"
              variant="outline"
              aria-label={x.t("add.chooseOne", { link: title })}
              onClick={() => does.choose(t.ref.id)}
            >
              {x.t("add.choose")}
            </Button>
          ) : null}
        </span>
      </div>
    </li>
  );
}

// A row's own controls before its door: Sign in or Try now of a link held for one, its profile
// where each has its own, and Just this video of a video in a list.
function RowControls({
  t,
  title,
  profiles,
  does,
}: {
  t: Task;
  title: string;
  profiles: ReadonlyArray<{ readonly value: string; readonly label: string }> | undefined;
  does: RowDoes;
}) {
  const x = useText();
  const actionText = useActionText();
  // A look-up held for a sign-in: the hold's own fix, as the details offer it; once signed
  // in, the hold lifts and the look-up goes on by itself.
  const w = waitOf(t);
  const signIn =
    w?._tag === "held" && !triesFirst(w.hold)
      ? w.hold.actions.find((a) => a.code === "sign_in")
      : undefined;
  // A look-up held on a wait Try now passes: the task's own Try now.
  const tryNow = signIn ? undefined : t.actions.find((a) => a.code === "try_now");
  const inList = t.summary?.named !== undefined;
  return (
    <>
      {signIn ? (
        <Button size="xs" variant="outline" onClick={() => does.run(signIn, "hold")}>
          {actionText(signIn)}
        </Button>
      ) : tryNow ? (
        <Button size="xs" variant="outline" onClick={() => does.run(tryNow)}>
          {actionText(tryNow)}
        </Button>
      ) : null}
      {profiles ? (
        <Select
          value={t.readsProfile}
          onValueChange={(v) => v !== null && v !== t.readsProfile && does.edit(t, { profile: v })}
          items={profiles}
        >
          <SelectTrigger
            size="sm"
            className="w-32 text-xs"
            aria-label={x.t("pastePane.rowProfile", { title })}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {profiles.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                <bdi>{p.label}</bdi>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {inList ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={x.t("pastePane.rowMore", { title })}
              />
            }
          >
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => does.edit(t, { choices: { itemOrList: "item" } })}>
              {x.t("pastePane.justThisVideo")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  );
}

// What the look-up of the box's one link found, above the bar's tiles: its
// picture, title, who made it and how long it runs; a file's name, sort, size
// and site; a list's kind and size; a video in a list, its own facts and the
// list it is in. A link you have shows the title and picture of what you have
// until then, from before any look-up. Its note shares the facts' line, or has its own where the bar is narrow. It keeps
// its height from the paste on, so nothing under it moves as facts come,
// and its wait follows DESIGN.md's ladder: nothing under 0.1 s, then the
// words, then a spinner after 1 s. It also says what the look-up found
// before the Download: a kind the item lacks, with its fix (the question's
// own answer, which switches the profile and starts nothing), a sign-in
// its site waits for, and why it failed.
import { useEffect, useId, useState } from "react";
import { Info, ListVideo } from "lucide-react";
import { fileFacts } from "@arroxy/client/file";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { CodedText, OneLine, TaskTitle } from "@/components/coded";
import { StatusBar, Thumb, ToneIcon, useStatusText } from "@/components/task-bits";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { type Action, type Plan, type Task, useStore } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { useWaited } from "@/view/plan";
import { profileNameOf } from "@/view/profile";
import type { Prompt } from "@/view/question";
import { keptLine, keptOf } from "@arroxy/client/status";
import { hasTitle, questionOf, statusOf, titleOf, waitOf, triesFirst } from "@/view/task";
import { unsavedBy, unsavedToast } from "@/view/refused";
import { linkStoppedOf } from "@/screens/details/LinkStoppedCard";
import { looksUp, type Verdict, VerdictNote } from "./PasteRow";

type Kind = NonNullable<NonNullable<Plan["planned"][number]["input"]>["list"]>["kind"];
type Missing = Extract<Prompt, { _tag: "missing" }>;

/** The question's `missing` prompt, a kind the item lacks, with the answer that fills it. */
export const missingOf = (t: Task | undefined) => {
  const q = t ? questionOf(t) : undefined;
  if (q === undefined || q.pending) return undefined;
  const at = q.prompts.findIndex((p) => p._tag === "missing" && p.entries === undefined);
  if (at < 0) return undefined;
  const answer = q.answer;
  const slot = answer?.slots?.find((s) => s.need === "answer" && s.prompt === at);
  return { prompt: q.prompts[at] as Missing, answer, slot };
};

/** A picture of `item`, as the core keeps it; none while it has none. */
function useItemPicture(item: { readonly site: string; readonly id: string } | undefined) {
  const s = useStore();
  const [url, setUrl] = useState<{ of: string; url: string }>();
  const key = item ? `${item.site} ${item.id}` : "";
  useEffect(() => {
    if (!item) return;
    let live = true;
    void s.thumbnail(item).then((u) => {
      if (live && u) setUrl({ of: key, url: u });
    });
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `item`
  }, [key, s.thumbnail]);
  return url?.of === key ? url.url : undefined;
}

/**
 * The card. `t`: the box's link's task once its look-up made one; `link`:
 * the link, named while nothing is known; `kind`: what the link names
 * before the look-up says, for the wait's words; `verdict`: what the core
 * says a new add of the link would repeat, a copy in Downloads, which
 * `show` opens, or a result the library has, whose title and the picture of
 * whose `item` stand in until the look-up gives its own.  `idle`: the link
 * waits for a press, with no look-up on its way.  `goesOn`: the unfinished
 * download the link continues, whose title stands in until the look-up gives
 * its own, and whose kept part is said in place of the facts and the note.
 */
export function AddCard({
  t: lookUp,
  link,
  kind,
  verdict,
  item,
  idle = false,
  goesOn,
  show,
}: {
  t: Task | undefined;
  link: string;
  kind: Kind | undefined;
  verdict: Verdict | undefined;
  item?: { readonly site: string; readonly id: string } | undefined;
  idle?: boolean;
  goesOn?: Task | undefined;
  show: (task: string) => void;
}) {
  const t =
    goesOn && (lookUp === undefined || lookUp.state._tag === "failed" || !hasTitle(lookUp))
      ? goesOn
      : lookUp;
  const x = useText();
  const s = useStore();
  const act = useAct();
  const actionText = useActionText();
  const statusText = useStatusText();
  const statusId = useId();
  const looking = !idle && !goesOn && (t === undefined || looksUp(t));
  const cue = useWaited(looking, 100);
  const spin = useWaited(looking, 1000);
  const named = t?.summary?.named;
  const had = verdict?._tag === "had" ? verdict : undefined;
  // Nothing of the look-up's own to show yet.
  const untitled = t === undefined || (looking && !hasTitle(t));
  // What the library has stands in for a title the look-up hasn't given.
  const stands = had !== undefined && (t === undefined || !hasTitle(t));
  const picture = useItemPicture(stands ? item : named?.item);
  const listed = t?.summary?.list;
  const st = t ? statusOf(t) : undefined;
  const lookedUp = st?.key === "status.lookedUp";
  const q = t ? questionOf(t) : undefined;
  const entries = q?.prompts.flatMap((p) => (p._tag === "entries" ? [p] : []))[0];
  // The core gives a list's own count to its summary, which How many reads too.
  const total = listed?.total;
  const missing = missingOf(t);
  const w = t ? waitOf(t) : undefined;
  const signIn =
    w?._tag === "held" && !triesFirst(w.hold)
      ? w.hold.actions.find((a) => a.code === "sign_in")
      : undefined;
  // A look-up held on a wait Try now passes, as a recording the site is still
  // making: the task's own Try now, since a look-up has no row in Downloads.
  const tryNow = signIn ? undefined : t?.actions.find((a) => a.code === "try_now");
  const embedded = t?.summary?.embeddedFrom;
  // A list's own facts, as the pasted row says them.
  const listFacts =
    listed === undefined
      ? undefined
      : x.t(entries?.list.changes ? "add.listMixFacts" : "add.listFacts", {
          kind: listed.kind ?? "playlist",
          hasBy: t?.summary?.by ? "yes" : "no",
          by: t?.summary?.by ?? "",
          tab: entries?.list.tab ?? "none",
          hasTotal: total === undefined ? "no" : "yes",
          total: total ?? 0,
          word: listed.entryWord,
          had: listed.had ?? 0,
          all: total !== undefined && total > 0 && (listed.had ?? 0) >= total ? "yes" : "no",
        });
  const fix = async (value: string) => {
    if (!missing?.answer || !missing.slot) return;
    await s
      .send(missing.answer, [{ at: missing.slot.at, value }])
      .catch((e: unknown) => s.toast(unsavedToast(unsavedBy(e))));
  };
  const best = missing?.prompt.preselected ?? missing?.prompt.options[0]?.value;
  const fixText = (value: string) =>
    missing?.prompt.from === "profile"
      ? x.t("add.card.useProfile", { profile: profileNameOf(x.t, s.profiles, value) })
      : x.t("add.card.useKind", {
          kind: x.t(`question.missing.kinds.${value}`, { defaultValue: value }),
        });
  // A look-up whose site has stopped answering says so in its look-up's place: on a narrow card
  // on up to two lines, in the facts' place, so the card keeps its height.
  const quiet = st?.key === "status.quiet";
  // Its words: in full, and on a narrow card the reason alone, without since when.
  const quietWords =
    quiet && st?.coded ? (
      <>
        <span className="@max-2xl/paste:hidden">{statusText(st)}</span>
        <span className="hidden @max-2xl/paste:inline">{x.code(st.coded.kind, st.coded)}</span>
      </>
    ) : undefined;
  // The note line: how its look-up stands, what the link lacks and its fix, how a wait or
  // failure stands, or what a new add of it would repeat; the first that applies.
  const statusLine =
    st && st.tone !== "lookingUp" && !lookedUp ? (
      <>
        <ToneIcon tone={st.tone} className="size-3.5 shrink-0" />
        <bdi
          id={statusId}
          title={statusText(st)}
          className={cn(
            "min-w-0 truncate",
            st.tone === "failed" && "text-destructive",
            quiet && "@max-2xl/paste:line-clamp-2 @max-2xl/paste:whitespace-normal",
          )}
        >
          {quietWords ?? statusText(st)}
        </bdi>
        {signIn ? (
          <Button
            size="xs"
            variant="outline"
            className="ms-auto shrink-0"
            onClick={() => void act(signIn as Action, [], "hold")}
          >
            {actionText(signIn as Action)}
          </Button>
        ) : tryNow ? (
          <Button
            size="xs"
            variant="outline"
            className="ms-auto shrink-0"
            onClick={() => void act(tryNow as Action)}
          >
            {actionText(tryNow as Action)}
          </Button>
        ) : null}
      </>
    ) : null;
  const lookingNote = t !== undefined && looking && hasTitle(t) && !quiet;
  const failedNote = statusLine !== null && st?.tone === "failed";
  // Whether the note line says the status, which then is the card's description.
  const noteSays =
    goesOn !== undefined || lookingNote || failedNote || (statusLine !== null && !missing);
  // What the link lacks takes the facts' place too on a narrow card, on two lines beside its fix,
  // or on one over it where the fix is long: cut beside it, it lost the word that says what is
  // missing.
  const lacks = goesOn === undefined && !lookingNote && !failedNote && missing !== undefined;
  const kept = goesOn ? keptLine(keptOf(goesOn)) : undefined;
  const stopped = goesOn && linkStoppedOf(goesOn);
  const note = goesOn ? null : lookingNote ? (
    <>
      <Spinner className="size-3.5 shrink-0" aria-hidden />
      <span id={statusId} className="truncate">
        {x.t("add.lookingUpKind", { kind: listed?.kind ?? kind ?? "link" })}
      </span>
    </>
  ) : failedNote ? (
    statusLine
  ) : missing ? (
    <>
      <Info className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 truncate text-foreground @max-2xl/paste:line-clamp-2 @max-2xl/paste:flex-1 @max-2xl/paste:basis-[min(calc(9rem*var(--words)),calc(100%-1.5rem))] @max-2xl/paste:whitespace-normal">
        <CodedText kind="reason" c={missing.prompt.why} />
      </span>
      {best !== undefined && missing.slot ? (
        <Button
          size="xs"
          variant="outline"
          className="max-w-full shrink-0"
          onClick={() => void fix(best)}
        >
          <span className="truncate">{fixText(best)}</span>
        </Button>
      ) : null}
    </>
  ) : statusLine ? (
    statusLine
  ) : verdict && listed === undefined ? (
    <VerdictNote v={verdict} show={show} />
  ) : null;
  // What it is, under its title: a video's maker and length, and the list it is in; a list's
  // own facts; a page's embed; else who made it and how long it runs.
  const facts = goesOn ? (
    <span id={statusId}>
      <span className="font-medium text-foreground">
        {/* The very link that stopped working, with no look-up of its own. */}
        {t?.continues === undefined && stopped
          ? x.code("hold", stopped.hold)
          : x.t("add.card.continues")}
      </span>
      {kept ? ` · ${statusText(kept)}` : null}
    </span>
  ) : named ? (
    <>
      {x.joined([named.by, named.duration === undefined ? undefined : x.length(named.duration)])}
      {named.by || named.duration !== undefined ? " · " : null}
      <ListVideo className="inline size-3.5 align-[-0.2em]" aria-hidden />{" "}
      {/* A Mix's title says Mix already. */}
      {x.t(listed?.kind === "mix" ? "add.card.inMix" : "add.card.inList", {
        kind: listed?.kind ?? "playlist",
        title: t?.summary?.title ?? "",
        hasTotal: total === undefined ? "no" : "yes",
        total: total ?? 0,
        word: listed?.entryWord ?? "videos",
        had: listed?.had ?? 0,
        all: total !== undefined && total > 0 && (listed?.had ?? 0) >= total ? "yes" : "no",
      })}
    </>
  ) : listFacts ? (
    listFacts
  ) : embedded ? (
    x.t("add.embedFacts", { host: embedded.host, word: embedded.entryWord })
  ) : t && fileFacts(x, t) ? (
    x.joined(fileFacts(x, t) ?? [])
  ) : t?.summary?.by || t?.summary?.duration ? (
    x.joined([t.summary.by, t.summary.duration ? x.length(t.summary.duration) : undefined])
  ) : undefined;
  // Its height holds a title, a line of facts and a note, whichever come and when, so the
  // tiles under it never move.
  return (
    <div
      role="group"
      aria-label={x.t("add.card.label")}
      aria-busy={looking}
      aria-describedby={statusId}
      className="relative flex h-[calc(0.5rem+3.75rem*var(--words))] items-center gap-3 overflow-hidden rounded-md bg-muted/40 px-2 py-1 @2xl/paste:h-[calc(0.5rem+2.75rem*var(--words))]"
    >
      {picture || (t && !looking) ? (
        picture ? (
          <div
            className="relative aspect-video w-20 @2xl/paste:w-16 shrink-0 overflow-hidden rounded-md"
            aria-hidden
          >
            <img src={picture} alt="" className="absolute inset-0 size-full object-cover" />
          </div>
        ) : named ? (
          <div
            className="grid aspect-video w-20 @2xl/paste:w-16 shrink-0 place-items-center rounded-md bg-muted"
            aria-hidden
          >
            <ListVideo className="size-5 text-muted-foreground" />
          </div>
        ) : (
          t && <Thumb t={t} length={false} className="aspect-video w-20 @2xl/paste:w-16" />
        )
      ) : (
        <div
          className="grid aspect-video w-20 @2xl/paste:w-16 shrink-0 place-items-center rounded-md bg-muted"
          aria-hidden
        >
          {spin ? <Spinner className="size-4 text-muted-foreground" /> : null}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col text-xs text-muted-foreground">
        {untitled ? (
          <>
            {had?.title === undefined ? (
              <bdi
                dir="ltr"
                className="block h-[1lh] shrink-0 truncate font-mono leading-[calc(5/3)]"
              >
                {link}
              </bdi>
            ) : (
              <span className="block h-[1lh] shrink-0 truncate text-sm font-medium text-foreground">
                <OneLine>{had.title}</OneLine>
              </span>
            )}
            {idle && verdict ? (
              <>
                {/* The looked-up card's line of facts, so the title keeps its place. */}
                <span className="h-[1lh] shrink-0 @2xl/paste:hidden" aria-hidden />
                <span
                  id={statusId}
                  role="status"
                  className="flex h-[calc(1.5rem*var(--words))] items-center"
                >
                  <VerdictNote v={verdict} show={show} />
                </span>
              </>
            ) : (
              <span
                id={statusId}
                className={cn(
                  "block shrink-0",
                  quiet ? "line-clamp-2 h-[2lh]" : "h-[1lh] truncate @2xl/paste:leading-[2]",
                  !cue && !quiet && "invisible",
                )}
              >
                {/* The picture has the place of the wait's own spinner. */}
                {spin && picture && !quiet ? (
                  <Spinner className="me-1.5 inline size-3.5 align-[-0.2em]" aria-hidden />
                ) : null}
                {quietWords ?? x.t("add.lookingUpKind", { kind: listed?.kind ?? kind ?? "link" })}
              </span>
            )}
            {idle ? null : (
              <span
                className={cn(
                  "@2xl/paste:hidden",
                  quiet ? "h-[calc(0.5rem*var(--words))]" : "h-[calc(1.5rem*var(--words))]",
                )}
                aria-hidden
              />
            )}
          </>
        ) : (
          <>
            <span className="block h-[1lh] shrink-0 truncate text-sm font-medium text-foreground">
              {named?.title !== undefined ? (
                <OneLine>{named.title}</OneLine>
              ) : stands && had.title !== undefined ? (
                <OneLine>{had.title}</OneLine>
              ) : (
                <TaskTitle t={t} title={titleOf(t)} />
              )}
            </span>
            {/* The facts and the note: a line each where the card is narrow, else one line, whose
                note keeps its words first. */}
            <div className="flex min-w-0 flex-col @2xl/paste:h-[calc(1.5rem*var(--words))] @2xl/paste:flex-row @2xl/paste:items-center @2xl/paste:gap-6">
              <span
                className={cn(
                  "block h-[1lh] min-w-0 truncate @2xl/paste:empty:hidden",
                  (quiet || lacks) && "@max-2xl/paste:hidden",
                  // With no note, how much is kept takes its line too.
                  goesOn &&
                    "@max-2xl/paste:h-[calc(2.5rem*var(--words))] @max-2xl/paste:whitespace-normal",
                )}
              >
                {facts}
              </span>
              <span
                className={cn(
                  "flex h-[calc(1.5rem*var(--words))] min-w-0 items-center gap-1.5 whitespace-nowrap @2xl/paste:shrink-0",
                  facts ? "@2xl/paste:max-w-3/4" : "@2xl/paste:max-w-full",
                  goesOn && "@max-2xl/paste:hidden",
                  quiet &&
                    "@max-2xl/paste:h-[calc(2.5rem*var(--words))] @max-2xl/paste:items-start @max-2xl/paste:pt-1",
                  lacks &&
                    "@max-2xl/paste:h-auto @max-2xl/paste:min-h-[calc(2.5rem*var(--words))] @max-2xl/paste:flex-wrap @max-2xl/paste:content-center @max-2xl/paste:gap-y-0",
                )}
              >
                {note}
              </span>
            </div>
            {/* The status is said once: on the note line, else here for screen readers. */}
            {noteSays ? null : (
              <span id={statusId} className="sr-only">
                {st ? statusText(st) : ""}
              </span>
            )}
          </>
        )}
      </div>
      {st && !untitled ? <StatusBar s={st} className="absolute inset-x-2 bottom-1" /> : null}
    </div>
  );
}

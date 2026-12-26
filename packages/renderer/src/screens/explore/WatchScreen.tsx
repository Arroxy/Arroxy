// A video's page in the Arroxy view: what the page read says of it at once
// (title, channel, date, views, description, chapters, related videos),
// and, from this window's watch look-up of it, the player and the paste
// row's own Download controls. The look-up is this window's while the
// screen shows: leaving it removes the look-up unless a Download covered
// it, and the core removes it too when this window's session ends, after
// which the screen looks the video up again. The look-up starts as soon as
// the core recognizes the address, and the screen stays through a read of
// the page that fails, which a bar above it says.
import {
  useContext,
  Fragment,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ChevronDown,
  CircleAlert,
  Clock,
  Download,
  Heart,
  ListPlus,
  MessageSquare,
  Pin,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hinted } from "@/components/hint";
import { usePressing } from "@/components/pressing";
import { Shortcut } from "@/components/shortcut";
import { keysOf, useArea, useCommand } from "@/commands/dispatch";
import { useTaskOffer } from "@/view/detail";
import { activeProfileOf, downloadHint } from "@/view/profile";
import { Spinner } from "@/components/ui/spinner";
import { CodedText } from "@/components/coded";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Thumb, ToneIcon, useStatusText, useThumbnail } from "@/components/task-bits";
import {
  type Action,
  type Add,
  type Comment,
  type PageProblem,
  type Played,
  type PlanPayload,
  type SitePage,
  type Task,
  type Toast,
  useAdds,
  useStore,
  useWholeTask,
} from "@/store";
import { codeKey } from "@arroxy/client/text";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useAct, useActionText } from "@/view/action";
import { useRunner } from "@/view/run";
import { pasteActions, pasteOffers, usePasteOptions } from "@/view/paste";
import { usePlanWait } from "@/view/plan";
import { resolvedNow } from "@/view/question";
import { useEdit } from "@/view/edit";
import { type Unsaved, unsavedBy, unsavedIn, unsavedToast } from "@/view/refused";
import { SaidLines, UnsavedLine } from "@/view/said";
import { againFills, inDownloadsOf } from "@/view/again";
import { VerdictNote } from "@/screens/queue/PasteRow";
import { madeBeside, ShowDownload, showsMade } from "@/view/downloadsPanel";
import { linesNow } from "@/view/links";
import { type LineId, type PasteSite, profileLine } from "@/view/siteProfile";
import { statusOf, waitOf } from "@/view/task";
import { QuickSettings } from "@/screens/queue/QuickSettings";
import { useKeepFor, usePickFor } from "@/screens/queue/SiteProfile";
import { useForget } from "@/screens/signins/SiteProfiles";
import type { ArroxyDoes } from "./ArroxyView";
import { Rows } from "./ArroxyRows";
import { FollowButton } from "./FollowButton";
import { Bar, lookOf, looks, Problem, ProblemWords } from "./ProblemBar";
import { type PageRead, useCommentsRead } from "./reads";
import { Player, type PlayerHandle } from "./Player";
import { offerWatchDownload } from "./watchDownload";

type Header = Extract<NonNullable<SitePage["header"]>, { readonly _tag: "watch" }>;

/**
 * Whether the connection to the core is ready, and how many times it became
 * ready again after it first was while the caller showed: each is a new
 * session. Counted as it renders, so the render that sees the connection
 * back already has the new session's number.
 */
function useSessions() {
  const s = useStore();
  const ready = s.connection._tag === "ready";
  const seen = useRef({ was: ready, ever: ready, count: 0 });
  const now = seen.current;
  if (ready !== now.was) {
    if (ready && now.ever) now.count += 1;
    if (ready) now.ever = true;
    now.was = ready;
  }
  return { ready, session: now.count };
}

/**
 * This window's watch look-up of `link`, made as the screen opens and again
 * in each new session or when its task is gone with no Download having
 * covered it, as when the core ended the session that held it: its task as
 * the core shows it, else what the core said instead of adding one, or that
 * the call failed. Leaving the link (another address, closing the view)
 * removes the task, by its id, unless a Download covered it, so it no
 * longer waits quietly.
 */
function useWatchLookUp(link: string, ready: boolean, session: number) {
  const s = useStore();
  const [tries, setTries] = useState(0);
  const round = `${session} ${tries}`;
  const [got, setGot] = useState<{
    readonly round: string;
    readonly task?: string;
    readonly said?: Omit<Toast, "id">;
    readonly failed?: true;
  }>();
  useEffect(() => {
    // Asked only of a session: the core ends a look-up with the session that holds it.
    if (!ready) return;
    let live = true;
    let made: string | undefined;
    const leave = (id: string) =>
      void s
        .getTask(id)
        .then((t) => {
          const remove = t.quietLookUp ? t.actions.find((a) => a.code === "remove") : undefined;
          return remove ? s.send(remove) : undefined;
        })
        .catch(() => {});
    s.watchLookUp(link).then(
      (r) => {
        made = r.task;
        if (live) setGot({ round, ...r });
        else if (r.task !== undefined) leave(r.task);
      },
      () => live && setGot({ round, failed: true }),
    );
    return () => {
      live = false;
      if (made !== undefined) leave(made);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `s` changes with every record; a look-up is of the link, once a round
  }, [link, round, ready]);
  const mine = got?.round === round ? got : undefined;
  const task = s.tasks.find((t) => t.ref.id === mine?.task);
  // A task once shown that is gone: nothing covered it, so it is looked up again. One a Download
  // takes may be missing from the window for a moment (live/store.tsx, `tasksOf`), so it stands as
  // last seen, its video playing on, until the core says it is gone.
  const seen = useRef<Task>(undefined);
  if (task) seen.current = task;
  const last = seen.current?.ref.id === mine?.task ? seen.current : undefined;
  const gone = ready && !s.downloadsComing && last !== undefined && task === undefined;
  useEffect(() => {
    const id = seen.current?.ref.id;
    if (!gone || id === undefined) return;
    let live = true;
    s.getTask(id).catch(() => live && setTries((n) => n + 1));
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `s` changes with every record; asked once as it goes
  }, [gone]);
  return {
    task: task ?? last,
    said: mine?.said,
    failed: mine?.failed === true,
    retry: () => setTries((n) => n + 1),
  };
}

/** "Starts …" with the site's own words for when kept apart from Arroxy's. */
function Starts({ when }: { when: string }) {
  const x = useText();
  const mark = "\uE000";
  const [before, after] = x.t("explore.watch.starts", { time: mark }).split(mark);
  return (
    <>
      {before}
      <bdi>{when}</bdi>
      {after}
    </>
  );
}

/** The player, with the task's picture until it plays. */
function TaskPlayer({
  t,
  ...rest
}: { t: Task } & Omit<React.ComponentProps<typeof Player>, "poster">) {
  return <Player poster={useThumbnail(t)} {...rest} />;
}

/** The player's place: what the look-up stands at, then the player once it can play. */
function PlayerArea({
  t,
  header,
  look,
  playerRef,
  onReady,
}: {
  t: Task | undefined;
  header: Header | undefined;
  look: {
    readonly said: Omit<Toast, "id"> | undefined;
    readonly failed: boolean;
    readonly retry: () => void;
  };
  playerRef: React.Ref<PlayerHandle>;
  onReady: (ready: boolean) => void;
}) {
  const s = useStore();
  const x = useText();
  const statusText = useStatusText();
  // Played, refused with the core's reasons, or the call failed, which may be asked again.
  const [playback, setPlayback] = useState<Played | "failed">();
  const [tries, setTries] = useState(0);
  // Asked as soon as the look-up is quiet: what it plays goes on after a Download covers it.
  const lookedUp = t !== undefined && waitOf(t)?._tag === "looked_up";
  const asked = useRef<{ readonly tries: number; readonly answer: Promise<Played> }>(undefined);
  const id = t?.ref.id;
  useEffect(() => {
    if (id === undefined || (!lookedUp && asked.current === undefined)) return;
    if (asked.current?.tries !== tries) asked.current = { tries, answer: s.play(id) };
    let live = true;
    asked.current.answer.then(
      (p) => live && setPlayback(p),
      () => live && setPlayback("failed"),
    );
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `s` changes with every record; asked once a try
  }, [lookedUp, id, tries]);
  const refused =
    typeof playback === "object" && "refused" in playback ? playback.refused : undefined;
  if (t !== undefined && typeof playback === "object" && !("refused" in playback))
    return (
      <TaskPlayer
        t={t}
        playback={playback}
        chapters={header?.chapters ?? []}
        ref={playerRef}
        onReady={onReady}
      />
    );
  if (t?.state._tag === "failed" && t.quietLookUp)
    return <Failure t={t} label={x.t("explore.watch.player")} />;
  const st = t ? statusOf(t) : undefined;
  // The look-up waits for its start, as a premiere does, or for something else it names.
  const waiting = st?.tone === "waiting" || st?.tone === "person";
  const unasked = t === undefined && (look.failed || look.said !== undefined);
  const again = unasked
    ? look.retry
    : playback === "failed" || refused !== undefined
      ? () => {
          setPlayback(undefined);
          setTries((n) => n + 1);
        }
      : undefined;
  const words = refused?.length ? (
    refused.map((k, i) => (
      <Fragment key={i}>
        {i > 0 ? " " : null}
        <CodedText kind={k.kind} c={k} />
      </Fragment>
    ))
  ) : refused ? (
    x.t("explore.watch.cantPlay")
  ) : playback === "failed" ? (
    x.t("explore.watch.playFailed")
  ) : unasked ? (
    x.t("explore.watch.notLookedUp")
  ) : header?.starts !== undefined ? (
    <Starts when={header.starts} />
  ) : waiting && st ? (
    statusText(st)
  ) : (
    x.t("explore.watch.gettingVideo")
  );
  const busy = playback === undefined && !unasked && !waiting;
  return (
    <div
      role="group"
      aria-label={x.t("explore.watch.player")}
      className="relative grid aspect-video place-items-center overflow-hidden rounded-[10px] border bg-muted"
    >
      {t ? <Thumb t={t} className="absolute inset-0 size-full rounded-none" /> : null}
      <div className="relative m-4 flex max-w-sm flex-col items-start gap-1 rounded-lg bg-background/95 px-3 py-2 text-sm">
        <p className="flex items-center gap-2" role="status">
          {busy ? (
            <Spinner aria-hidden role={undefined} />
          ) : waiting && st ? (
            <ToneIcon tone={st.tone} />
          ) : header?.starts !== undefined && playback === undefined ? (
            <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          ) : null}
          <span className="min-w-0 [overflow-wrap:anywhere]">{words}</span>
        </p>
        {refused?.length === 0 ? (
          <p className="text-muted-foreground">{x.t("explore.watch.cantPlayHint")}</p>
        ) : null}
        {unasked && look.said?.lines?.length ? (
          <div className="text-muted-foreground">
            <SaidLines lines={look.said.lines} />
          </div>
        ) : null}
        {again ? (
          <Button size="xs" variant="outline" onClick={again}>
            {x.t("explore.watch.tryAgain")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** A failed task's failure and its fixes, worded as any task's, in the area `label` names. */
function Failure({ t, label: area }: { t: Task; label: string }) {
  const x = useText();
  const act = useAct();
  const { run, dialog } = useRunner(() => {});
  const label = useActionText();
  if (t.state._tag !== "failed") return null;
  const failure = t.state.failure;
  const help = x.failureHelp(failure);
  const retry = t.actions.find((a) => a.code === "retry");
  const fixes = [
    ...failure.actions,
    ...(retry && !failure.actions.some((a) => a.code === "retry") ? [retry] : []),
  ];
  return (
    <div
      role="group"
      aria-label={area}
      className="flex flex-col gap-3 rounded-[10px] border border-destructive/30 bg-destructive/5 p-3 text-sm"
    >
      <p className="flex items-center gap-2 font-medium" role="alert">
        <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
        <bdi dir={x.dir} className="min-w-0 [overflow-wrap:anywhere]">
          <CodedText kind="failure" c={failure} />
        </bdi>
      </p>
      {help ? <p className="text-muted-foreground [overflow-wrap:anywhere]">{help}</p> : null}
      {fixes.length ? (
        <div className="flex flex-wrap gap-2">
          {fixes.map((a) => (
            <Button
              key={a.code}
              size="sm"
              variant="outline"
              onClick={() => void (a.confirm ? run(a) : act(a, [], "failure"))}
            >
              {label(a)}
            </Button>
          ))}
        </div>
      ) : null}
      {dialog}
    </div>
  );
}

/**
 * The paste row's own Download controls for the look-up: the profile and
 * what this download changes of it, Download and Add without starting, as
 * its add offers them, and the task's status line, which says what the
 * library has and how the download goes once started.
 */
function WatchDownload({ t: listed, add, address }: { t: Task; add: Add; address: string }) {
  const t = useWholeTask(listed);
  const s = useStore();
  const x = useText();
  const statusText = useStatusText();
  const paste = [add];
  // The add now, for what reads it after an await.
  const addNow = useRef(add);
  addNow.current = add;
  const options = usePasteOptions(paste, s);
  const named = options.named;
  const answer = usePlanWait(
    {
      of: {
        _tag: "add",
        inputs: [t.input],
        choices: options.values,
        ...(named === undefined ? {} : { profile: named as never }),
      },
    } as PlanPayload,
    JSON.stringify([linesNow(s), s.profiles.map((q) => q.revision)]),
    true,
    { follow: true },
  );
  const plans = answer.plan?.planned ?? [];
  const line = profileLine(plans, [t]);
  const keepFor = useKeepFor();
  const pickAgain = usePickFor(t.ref.id, options.profile);
  const forget = useForget();
  const edit = useEdit();
  const showDownload = useContext(ShowDownload);
  const [, press, pressing] = usePressing();
  const [busy, setBusy] = useState(false);
  // Why the core refused the last Download, said under it until the next.
  const [refused, setRefused] = useState<Unsaved>();
  // A Download the core left out for a copy already in Downloads, until the next: that copy,
  // and the Download to send again.
  const [repeat, setRepeat] = useState<{
    readonly code: string;
    readonly of: Task["ref"]["id"];
  }>();
  const download = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const run = async (code: string, again?: true) => {
    if (!pasteActions(paste, code).length || busy) return;
    setBusy(true);
    setRefused(undefined);
    setRepeat(undefined);
    try {
      // Where a change wasn't saved, which a toast says, nothing downloads without it.
      if (!(await options.saved())) return;
      const sends = pasteActions([addNow.current], code);
      if (!sends.length) return;
      for (const { action } of sends) {
        const report = await s.send(action, again ? againFills(action) : [], {
          listed: showsMade(),
        });
        const of = inDownloadsOf(report)[0];
        if (of !== undefined) return setRepeat({ code, of });
        // A Download the core refused, such as a live stream's, says why under it and goes no further.
        const no = unsavedIn(report);
        if (no !== undefined) return setRefused(no);
      }
      if (!showsMade())
        s.toast({
          key: code.endsWith("_paused") ? "toast.addedPaused" : "add.downloading",
          values: { count: 1 },
        });
      madeBeside();
    } catch (e) {
      s.toast(unsavedToast(unsavedBy(e)));
    } finally {
      setBusy(false);
    }
  };
  const st = statusOf(t);
  // A video you have: its Download is the look-up's Download again, which makes another copy,
  // never one that ends as a duplicate. One in Downloads keeps Download, which says so here with
  // Show and Add it again.
  const had = plans[0]?.input?.verdict?._tag === "had";
  // Until its plan answers, whether you have the video is unknown: its Download waits, so it never
  // goes as a plain one that ends as a duplicate. A refused plan lets it go as the look-up offers.
  const known = answer.plan !== undefined || answer.failed !== undefined;
  const [main, paused] =
    had && pasteActions(paste, "download_again").length
      ? (["download_again", "download_again_paused"] as const)
      : (["accept", "answer_paused"] as const);
  // The toolbar's Download of this video is this one's press, which says here what the core answered.
  const accept = pasteActions(paste, main)[0]?.action;
  const runNow = useRef(run);
  runNow.current = run;
  // Offered again only when the action itself changes, not with each new copy of the add.
  const offer = accept === undefined || !known ? "" : JSON.stringify(accept);
  useEffect(
    () =>
      offer === ""
        ? undefined
        : offerWatchDownload(address, {
            action: JSON.parse(offer) as Action,
            press: () => runNow.current(main),
          }),
    [address, offer, main],
  );
  // Add it again goes with its note, leaving focus on nothing: it goes to this part of the
  // screen, which stays as the download it added replaces the Download.
  const section = useRef<HTMLElement>(null);
  // The keys its Download and Add without starting show work inside this part of the screen.
  const area = useArea("paste", section);
  const can = (code: string) =>
    t.state._tag !== "failed" && known && !busy && pasteActions(paste, code).length > 0;
  useCommand("add.now", () => void run(main), { area, enabled: () => can(main) });
  useCommand("add.paused", () => void run(paused), { area, enabled: () => can(paused) });
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    const now = document.activeElement;
    if (now === null || now === document.body) section.current?.focus();
  }, [busy]);
  return (
    <section
      {...area}
      {...press}
      tabIndex={-1}
      aria-label={x.t("explore.watch.download")}
      className="@container/paste flex flex-col rounded-[10px] border"
    >
      <div className="flex flex-wrap items-center gap-2 px-2 py-2">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          <ToneIcon tone={st.tone} className="size-3.5" />
          <bdi dir={x.dir} className="min-w-0 [overflow-wrap:anywhere]">
            {statusText(st)}
          </bdi>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <WatchActions
            t={t}
            offered={(code) => pasteActions(paste, code).length > 0}
            main={main}
            paused={paused}
            ready={known && !busy}
            run={(code) => void run(code)}
            download={download}
          />
        </span>
      </div>
      {repeat ? (
        <p className="border-t p-2 text-xs text-muted-foreground" role="status">
          <VerdictNote
            v={{ _tag: "in_downloads", task: repeat.of }}
            show={showDownload}
            again={() => {
              refocus.current = true;
              void run(repeat.code, true);
            }}
          />
        </p>
      ) : null}
      {refused ? (
        <div className="border-t p-2">
          <UnsavedLine why={refused} />
        </div>
      ) : null}
      {t.state._tag === "failed" ? (
        <div className="border-t p-2">
          <Failure t={t} label={x.t("explore.watch.download")} />
        </div>
      ) : null}
      {pasteActions(paste, "accept").length ? (
        <QuickSettings
          saving={options.saving}
          pressing={pressing}
          values={options.values as never}
          onChange={options.change}
          resolved={resolvedNow(t)}
          planned={plans[0]?.choices}
          folders={1}
          saves={pasteOffers(plans).plan?.actions ?? []}
          downloads={1}
          oneItem={t.choicesReach === "task"}
          profile={{
            line,
            onPick: options.profile,
            onBack: options.back,
            onKeep: (id: LineId) =>
              line.kind === "one" &&
              line.profile !== undefined &&
              void keepFor(id, line.profile, { back: options.back, pick: pickAgain }),
            onSite: (q: PasteSite, profile: string | null) =>
              profile === null
                ? void forget([{ key: q.key, host: x.name.site(q.key) }])
                : void edit([{ ref: { _tag: "site", site: q.key }, patch: { profile } } as never]),
          }}
          onAllChoices={undefined}
          onPicker={() => {}}
        />
      ) : null}
    </section>
  );
}

/** The video's description, its first lines until Show more. */
function Description({ text }: { text: string }) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const long = text.split("\n").length > 3 || text.length > 240;
  return (
    <div className="rounded-[10px] bg-muted/60 px-3 py-2 text-sm">
      <p
        id="watch-description"
        className={cn(
          "whitespace-pre-line [overflow-wrap:anywhere]",
          long && !open && "line-clamp-3",
        )}
      >
        <bdi>{text}</bdi>
      </p>
      {long ? (
        <Button
          size="xs"
          variant="ghost"
          className="mt-1 -ms-2"
          aria-expanded={open}
          aria-controls="watch-description"
          onClick={() => setOpen(!open)}
        >
          {x.t(open ? "explore.watch.less" : "explore.watch.more")}
        </Button>
      ) : null}
    </div>
  );
}

/** The chapters, each moving the player to its start once the video plays. */
function Chapters({
  chapters,
  seek,
}: {
  chapters: Header["chapters"];
  seek: ((seconds: number) => void) | undefined;
}) {
  const x = useText();
  if (!chapters.length) return null;
  return (
    <section aria-labelledby="watch-chapters" className="flex flex-col gap-1">
      <h3 id="watch-chapters" className="text-sm font-semibold">
        {x.t("explore.watch.chapters")}
      </h3>
      <ol className="flex flex-col">
        {chapters.map((c) => (
          <li key={`${c.start} ${c.title}`}>
            <Button
              variant="ghost"
              size="block"
              className="min-h-8 w-full gap-3 rounded-lg px-2 py-1"
              // Never disabled: a disabled button can't be reached to hear why it does nothing yet.
              aria-disabled={seek === undefined}
              onClick={() => seek?.(c.start)}
            >
              <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums">
                {x.length(c.start * 1000)}
              </span>
              <bdi className="min-w-0 [overflow-wrap:anywhere]">{c.title}</bdi>
            </Button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A comment: who wrote it and when, its words as written, and what the site counts of it. */
function CommentItem({ c, open }: { c: Comment; open: (link: string) => void }) {
  const x = useText();
  const facts: Array<React.ReactNode> = [];
  if (c.likes !== undefined)
    facts.push(
      <span key="l" className="tabular-nums">
        {x.t("explore.watch.comments.likes", { count: c.likes })}
      </span>,
    );
  if (c.replies)
    facts.push(
      <span key="r" className="tabular-nums">
        {x.t("explore.watch.comments.replies", { count: c.replies })}
      </span>,
    );
  return (
    <li className="flex flex-col gap-0.5 py-2">
      <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        {c.author.link ? (
          <Button
            data-names
            variant="link"
            size="block"
            className="min-h-6 w-auto max-w-full px-0 py-0 text-xs font-medium text-foreground"
            onClick={() => open(c.author.link!)}
          >
            <bdi className="[overflow-wrap:anywhere]">{c.author.name}</bdi>
          </Button>
        ) : (
          <bdi className="font-medium text-foreground">{c.author.name}</bdi>
        )}
        {c.published ? (
          <>
            <span aria-hidden>·</span>
            <bdi>{c.published}</bdi>
          </>
        ) : null}
        {c.pinned ? (
          <span className="inline-flex items-center gap-1">
            <Pin className="size-3" aria-hidden />
            {x.t("explore.watch.comments.pinned")}
          </span>
        ) : null}
        {c.hearted ? (
          <span className="inline-flex items-center gap-1">
            <Heart className="size-3" aria-hidden />
            {x.t("explore.watch.comments.hearted")}
          </span>
        ) : null}
      </p>
      <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere]">
        <bdi>{c.text}</bdi>
      </p>
      {facts.length ? (
        <p className="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
          {facts.flatMap((f, i) =>
            i === 0
              ? [f]
              : [
                  <span key={`d${i}`} aria-hidden>
                    ·
                  </span>,
                  f,
                ],
          )}
        </p>
      ) : null}
    </li>
  );
}

/**
 * The video's comments behind Show comments: none is read from the site
 * until asked, then the first of them in the order chosen and, with Show
 * more, the rest.
 */
function Comments({ page, open }: { page: string; open: (link: string) => void }) {
  const x = useText();
  // How often the person showed the comments, each a fresh read; undefined while hidden.
  const [opened, setOpened] = useState<{ n: number; shown: boolean }>({ n: 0, shown: false });
  const shown = opened.shown;
  const [order, setOrder] = useState<"top" | "newest">("top");
  const read = useCommentsRead(page, order, shown ? opened.n : undefined);
  // The site's count is the video's, whichever order shows: kept while another order is read.
  const counted = useRef<number>(undefined);
  if (read.state === "ready" && read.siteCount !== undefined) counted.current = read.siteCount;
  // A hold says to try now; other problems' words end with reload, as a page's bar.
  const againWords = (p: PageProblem) =>
    x.t(p._tag === "held" ? "explore.watch.comments.tryNow" : "explore.view.reload");
  const problem =
    read.state === "failed"
      ? ({ _tag: "route" } as const)
      : read.state === "ready"
        ? read.problem
        : undefined;
  return (
    <section aria-labelledby="watch-comments" className="flex flex-col gap-2">
      <h3 id="watch-comments" className="sr-only">
        {x.t("explore.watch.comments.heading")}
      </h3>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        aria-expanded={shown}
        aria-controls="watch-comments-list"
        onClick={() => setOpened((o) => ({ n: o.shown ? o.n : o.n + 1, shown: !o.shown }))}
      >
        <MessageSquare aria-hidden />
        {x.t(shown ? "explore.watch.comments.hide" : "explore.watch.comments.show")}
      </Button>
      {shown ? (
        <div id="watch-comments-list" className="flex flex-col gap-2">
          {/* Comments turned off have no order to choose, and no count. */}
          {problem?._tag === "comments_off" ? null : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <ToggleGroup
                value={[order]}
                onValueChange={(v) => v[0] && setOrder(v[0] as "top" | "newest")}
                size="sm"
                variant="outline"
                spacing={0}
                aria-label={x.t("explore.watch.comments.order")}
              >
                <ToggleGroupItem value="top">{x.t("explore.watch.comments.top")}</ToggleGroupItem>
                <ToggleGroupItem value="newest">
                  {x.t("explore.watch.comments.newest")}
                </ToggleGroupItem>
              </ToggleGroup>
              {/* None counted says nothing beside the words for none. */}
              {!counted.current ? null : (
                <span className="text-sm text-muted-foreground tabular-nums">
                  {x.t("explore.watch.comments.count", { count: counted.current })}
                </span>
              )}
            </div>
          )}
          {read.state === "loading" ? (
            <div aria-busy className="flex flex-col gap-3 py-2">
              <span className="sr-only" role="status">
                {x.t("explore.watch.comments.loading")}
              </span>
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex flex-col gap-1.5" aria-hidden>
                  <Skeleton className="h-3 w-1/3" />
                  <Skeleton className="h-4 w-5/6" />
                </div>
              ))}
            </div>
          ) : problem?._tag === "comments_off" ? (
            <p className="py-2 text-sm text-muted-foreground">
              {x.t("explore.watch.comments.off")}
            </p>
          ) : problem ? (
            <Bar
              boxed
              look={lookOf(problem)}
              actions={
                <Button size="xs" variant="outline" className="shrink-0" onClick={read.tryAgain}>
                  {againWords(problem)}
                </Button>
              }
            >
              <ProblemWords problem={problem} />
            </Bar>
          ) : read.state === "ready" && read.rows.length === 0 ? (
            <p className="py-2 text-sm text-muted-foreground">
              {x.t("explore.watch.comments.none")}
            </p>
          ) : read.state === "ready" ? (
            <ul
              aria-label={x.t("explore.watch.comments.heading")}
              className="flex flex-col divide-y"
            >
              {read.rows.map((c, i) => (
                <CommentItem key={`${c.ref.id} ${i}`} c={c} open={open} />
              ))}
            </ul>
          ) : null}
          {read.state === "ready" && read.more ? (
            <Bar
              boxed
              look={lookOf(read.more)}
              actions={
                read.showMore ? (
                  <Button size="xs" variant="outline" className="shrink-0" onClick={read.showMore}>
                    {againWords(read.more)}
                  </Button>
                ) : null
              }
            >
              <ProblemWords problem={read.more} />
            </Bar>
          ) : null}
          {read.state === "ready" && !read.more && (read.showMore || read.loadingMore) ? (
            <Button
              variant="outline"
              size="sm"
              className="self-center"
              disabled={read.showMore === undefined}
              onClick={read.showMore}
            >
              {x.t("explore.view.showMore")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** A video's Watch screen, from its page's read, whatever that read says. */
export function WatchScreen({
  read,
  does,
  canonical,
}: {
  read: PageRead;
  does: ArroxyDoes;
  /** The video's page's own address, which names the video alone, as `recognize` gives it. */
  canonical: string;
}) {
  const x = useText();
  const { ready, session } = useSessions();
  const look = useWatchLookUp(canonical, ready, session);
  const t = look.task;
  const add = useAdds(t ? [t.add] : [])?.[0];
  const player = useRef<PlayerHandle>(null);
  const [canSeek, setCanSeek] = useState(false);
  const onReady = useCallback((ready: boolean) => setCanSeek(ready), []);
  const page = read.state === "ready" ? read.page : undefined;
  // The last read that gave the video's page stays while a later read of it can't, which the bar says.
  const kept = useRef<{ readonly page: SitePage; readonly header: Header }>(undefined);
  if (page?.header?._tag === "watch") kept.current = { page, header: page.header };
  const shown = kept.current;
  const header = shown?.header;
  const problem: PageProblem | undefined =
    read.state === "failed" ? { _tag: "route" } : page?.problem;
  // A look-up that failed has nothing to download: its failure stands in the player's place.
  const lookUpFailed = t?.state._tag === "failed" && t.quietLookUp === true;
  const meta: Array<React.ReactNode> = [];
  if (header?.views !== undefined)
    meta.push(
      <span key="v" className="tabular-nums">
        {x.t("explore.view.views", { count: header.views })}
      </span>,
    );
  if (header?.published !== undefined) meta.push(<bdi key="p">{header.published}</bdi>);
  return (
    <div className="@container/watch flex min-w-0 flex-col">
      {problem ? <Problem problem={problem} does={does} reload={read.reload} /> : null}
      {page && page.unread > 0 ? (
        <Bar look={looks.info}>{x.t("explore.view.problem.partly")}</Bar>
      ) : null}
      <div className="flex min-w-0 flex-col gap-4 p-4 @5xl/watch:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {/* Keyed by the task and the session: a new look-up, or a session that ended the old playback, plays afresh. */}
          <PlayerArea
            key={`${t?.ref.id ?? ""} ${session}`}
            t={t}
            header={header}
            look={look}
            playerRef={player}
            onReady={onReady}
          />
          {header && shown ? (
            <div className="flex flex-col gap-1">
              <h2 className="text-base font-semibold [overflow-wrap:anywhere]">
                <bdi>{header.title}</bdi>
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                  {header.channel?.link ? (
                    <Button
                      data-names
                      variant="link"
                      size="block"
                      className="min-h-6 w-auto max-w-full px-0 py-0 text-sm font-medium text-foreground"
                      onClick={() => does.open(header.channel!.link!)}
                    >
                      <bdi className="[overflow-wrap:anywhere]">{header.channel.name}</bdi>
                    </Button>
                  ) : header.channel ? (
                    <bdi className="text-sm font-medium text-foreground">{header.channel.name}</bdi>
                  ) : null}
                  {meta.flatMap((m, i) =>
                    i === 0 && !header.channel
                      ? [m]
                      : [
                          <span key={`d${i}`} aria-hidden>
                            ·
                          </span>,
                          m,
                        ],
                  )}
                </p>
                <FollowButton page={shown.page} reload={read.reload} quiet />
              </div>
            </div>
          ) : read.state === "loading" ? (
            <div className="flex flex-col gap-2" aria-busy>
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ) : null}
          {t && add && !lookUpFailed ? (
            <WatchDownload t={t} add={add} address={does.address} />
          ) : null}
          {header?.description ? <Description text={header.description} /> : null}
          {header ? (
            <Chapters
              chapters={header.chapters}
              seek={canSeek ? (at) => player.current?.seek(at) : undefined}
            />
          ) : null}
          {header ? <Comments page={canonical} open={does.open} /> : null}
        </div>
        {shown && shown.page.rows.length > 0 ? (
          <section
            aria-labelledby="watch-related"
            className="flex min-w-0 flex-col @5xl/watch:w-80 @5xl/watch:shrink-0"
          >
            <h3 id="watch-related" className="pb-1 text-sm font-semibold">
              {x.t("explore.watch.related")}
            </h3>
            <div className="-mx-4">
              <Rows
                rows={shown.page.rows}
                does={does}
                name={x.t("explore.watch.related")}
                reread={read.reread}
              />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The watch look-up's Download, as its add offers it: Download this video
 * once its look-up found a video's picture, else Download, its ▾ holding
 * Add without starting; Download again and Add again without starting for
 * a video you have (`main`, `paused`).
 */
function WatchActions({
  t,
  offered,
  main,
  paused,
  ready,
  run,
  download,
}: {
  t: Task;
  offered: (code: string) => boolean;
  main: "accept" | "download_again";
  paused: "answer_paused" | "download_again_paused";
  ready: boolean;
  run: (code: string) => void;
  download: RefObject<HTMLButtonElement | null>;
}) {
  const s = useStore();
  const x = useText();
  const offer = useTaskOffer(t, t.summary?.title !== undefined);
  const video = offer?.parts.some((p) => p.kind === "picture") ?? false;
  // A link that failed its look-up has nothing to download: its status line says why.
  if (t.state._tag === "failed" || !offered(main)) return null;
  const again = main === "download_again";
  const p = activeProfileOf(s.profiles, t.readsProfile ?? s.prefs.activeProfile);
  return (
    <ButtonGroup>
      <Hinted
        hint={downloadHint(x.t, p)}
        keys={keysOf("add.now")}
        render={<Button ref={download} size="sm" disabled={!ready} onClick={() => run(main)} />}
      >
        <Download aria-hidden />
        {again
          ? x.t(codeKey("action", main))
          : video
            ? x.t("add.downloadVideo")
            : x.t("question.download")}
      </Hinted>
      {offered(paused) ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-sm"
                disabled={!ready}
                aria-label={video ? x.t("add.moreWaysVideo") : x.t("question.moreWays")}
                className="border-s! border-primary-foreground/20"
              />
            }
          >
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto max-w-80 min-w-64">
            <DropdownMenuItem onClick={() => run(paused)}>
              <ListPlus aria-hidden />
              <span className="flex flex-col">
                <span className="whitespace-nowrap">
                  {again ? x.t(codeKey("action", paused)) : x.t("add.paused")}
                </span>
                <span className="text-xs text-muted-foreground">{x.t("add.pausedVideoHint")}</span>
              </span>
              <Shortcut keys={keysOf("add.paused")} className="ms-auto self-start" />
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </ButtonGroup>
  );
}

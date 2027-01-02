// A task's details in the side pane: its status, its open question's
// pickers, then its files, choices and steps, with what to do about it in the
// pane's footer. Every button is one of the record's actions, labelled by its code.
import { fileFacts } from "@arroxy/client/file";
import { checksLink, triesSameAccount } from "@arroxy/client/status";
import { codeKey, profileFromText } from "@arroxy/client/text";
import { isPlace } from "@arroxy/contract/base";
import {
  Fragment,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock,
  ExternalLink,
  FileX,
  FolderOpen,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActionIcon } from "@/components/action-icon";
import { Hinted } from "@/components/hint";
import { type More, Pane, type PaneFoot, SplitButton, type PaneHead } from "@/components/pane";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Bar, StatusBar, ToneIcon, useListLine } from "@/components/task-bits";
import { nothingToPick } from "@arroxy/client/choices";
import { isWhole, type Task, type WholeTask } from "@/store";
import { linksOf, pasteLinkOf } from "@/view/paste";
import { useAddFlow } from "@/screens/queue/addFlow";
import { usePastePane } from "@/screens/queue/pastePane";
import { pasteTitle } from "@/screens/queue/PasteOfSeveral";
import {
  type Action,
  useHeldNow,
  useListName,
  useNamedTasks,
  useOffParts,
  useResultNow,
  useStore,
} from "@/store";
import { useTaskDetail } from "@/view/detail";
import { useText } from "@/i18n";
import { readView } from "@/view/tableColumns";
import { hasLine, InLine } from "./InLine";
import { cn } from "@/lib/utils";
import { ChoiceEditor } from "@/screens/choices/ChoiceEditor";
import { SetMark } from "@/screens/choices/SetMark";
import { useLayerName, useValueText } from "@/screens/choices/words";
import { type Draft } from "@/view/choices";
import {
  beneathFrom,
  choiceGroups,
  type Key,
  laidOver,
  layerPatch,
  withoutAccepted,
} from "@/view/choices";
import { usePlanWait, useWaited } from "@/view/plan";
import { Spinner } from "@/components/ui/spinner";
import {
  byOf,
  filesGone,
  holdAsks,
  inListText,
  overDownloads,
  listStatusOf,
  type Status,
  outputStateText,
  outputText,
  questionOf,
  statusOf,
  stepLine,
  stepText,
  titleOf,
  waitOf,
  firstFixOf,
} from "@/view/task";
import { remakeOf, takesAway } from "@/view/remake";
import { momentary } from "@arroxy/client/status";
import { forItsSite, siteWaitOf } from "@/view/siteWait";
import { SiteWaitCard } from "./SiteWaitCard";
import { SongLyrics } from "./SongLyrics";
import { LeftOut } from "./LeftOut";
import { LinkStoppedCard, useNewLink, webPage } from "./LinkStoppedCard";
import { anotherLinkOf, refusedLinkOf, stoppedCardOf } from "@/view/linkStopped";
import {
  actionKey,
  ofList,
  opensPane,
  startTimeAction,
  useAct,
  useActionText,
  useOpenFile,
  useReveal,
  useTellReport,
} from "@/view/action";
import { useAsked, useRunner } from "@/view/run";
import { isOver } from "@/view/downloadRows";
import { trashAction, useTrash, withFiles } from "@/view/trash";
import { fileActions } from "@/view/fileActions";
import { clearKept, keptAt, useKept } from "@/view/kept";
import { useDoubleClick } from "@/components/list-grid";
import { useAway } from "@/view/away";
import { unsaved, type Unsaved, unsavedBy, unsavedToast, useUnsavedText } from "@/view/refused";
import { describedByHeld, heldWhy, heldWhyId, isHeld } from "@/view/held";
import { siteLinkOf } from "@/view/link";
import { CookiesFileSteps } from "@/components/cookies-file-help";
import { LeftOutLine } from "@/components/left-out";
import { NoticeLine } from "@/components/notice";
import { SavedInput } from "@/components/saved-input";
import { SpeedField } from "@/components/speed-field";
import { startTimeTyped } from "@arroxy/client/startTime";
import { type ChoicesRow, type Moment, useActionPane } from "@/view/nav";
import { slotOf } from "@/view/slots";
import { UnsavedLine } from "@/view/said";
import {
  CodedText,
  PathEnd,
  PathText,
  PlaceText,
  StatusWords,
  TaskTitle,
} from "@/components/coded";
import { QuestionView } from "./QuestionView";
import { entriesOf, isOneOfList, listKindOf } from "./paneName";
import { useFormatsText } from "./FormatGrid";
import { exactText, choiceName, choiceNames } from "@/view/value";
import { profileNameOf } from "@/view/profile";
import { type Exact, overriddenBy, picksOf } from "@/view/formats";
import { useSpeechOn } from "@/screens/transcripts/make/words";
import { ListTexts } from "@/screens/transcripts/make/TextsLine";
import { Transcript, useTranscriptOf } from "./Transcript";
import { WhyPick } from "./WhyPick";
import { SaveOffer } from "@/screens/choices/SaveOffer";
import { useMakeDefault } from "@/view/makeDefault";
import {
  asOneRow,
  isWhere,
  named,
  whereRow,
  whereSwitches,
  subtitlesUnder,
} from "@/view/subtitlesWhere";

/**
 * Where the pane stands among a paste's questions: the `n`th of
 * `count`, with ‹ › to the one `before` or `after` where there is one.
 */
export type Step = {
  readonly n: number;
  readonly count: number;
  readonly before?: (() => void) | undefined;
  readonly after?: (() => void) | undefined;
};

/**
 * How the pane was reached among a paste's questions: by Choose… or an
 * answer, focus on the title; by an arrow, focus keeps its place there.
 */
export type Came = "choose" | "before" | "after";

const isStartedOver = (code: string) => code === "started_over" || code === "started_over_drive";
// The states a download ends in.
const endStates: ReadonlySet<string> = new Set(["done", "failed", "cancelled"]);

// The failures of a site's own that a downloader may cause, by not reading it.
const unread = new Set([
  "not_read",
  "site_answered",
  "unsupported_link",
  "streamed_only",
  "files_unsupported",
]);

// The tab the person picked last, which the next download's details open on,
// until the window closes.  Before any is, beside the queue by site they open on In line, what
// the person looks at there, and else on the files.
let pickedTab: string | undefined;
const firstTab = () => pickedTab ?? (readView() === "line" ? "line" : "files");

/** The details' pane while the record it shows is read: its frame, with nothing of another's to press. */
export function DetailsReading({ onClose }: { onClose: () => void }) {
  const x = useText();
  const long = useWaited(true, 1000);
  return (
    <Pane
      title={<span className="sr-only">{x.t("details.label")}</span>}
      closeLabel={x.t("details.close")}
      onClose={onClose}
    >
      {long ? <Spinner className="m-4" /> : null}
    </Pane>
  );
}

/**
 * A task's details. `onAnswered`: opened from a paste's questions, what an
 * answer leads to, such as the next that still asks; focus comes to the pane
 * as it opens, and closing it is Answer later. Without it, an answer closes
 * the pane.
 */
export function TaskDetails({
  t: watched,
  onClose,
  step,
  onAnswered,
  came,
  newLink,
  atRow,
  atTab,
  atLeftOut,
}: {
  t: Task;
  onClose: () => void;
  step?: Step | undefined;
  onAnswered?: (() => void) | undefined;
  came?: Came | undefined;
  /** Each new value brings focus to the field for a new link, while the download waits for one. */
  newLink?: object | undefined;
  /** Each new one opens the choices at its row. */
  atRow?: { readonly row?: ChoicesRow } | undefined;
  /** Each new one opens the details on its tab. */
  atTab?: { readonly tab?: string; readonly moment?: Moment } | undefined;
  /** Each new one opens the files its list left out. */
  atLeftOut?: object | undefined;
}) {
  const t = useHeldNow(useTaskDetail(watched));
  const x = useText();
  const { paste } = useAddFlow();
  const label = useActionText();
  // A list's own line, as its row in Downloads says it, with its downloads
  // that haven't ended or need the user.
  const s = useStore();
  const listLine = useListLine();
  const counted = t.downloads !== undefined;
  const under = counted
    ? s.tasks.filter((k) => k.section !== "done" && k.origin.some((o) => o.task === t.ref.id))
    : [];
  const st = counted ? listStatusOf(t, under) : statusOf(t, "pane");
  const q = questionOf(t);
  const by = byOf(t);
  const run = useAct(t.ref.id);
  // What deletes the task leaves nothing here to look at; what deletes its
  // list's downloads leaves the list.
  const ran = (a: Action) => {
    if (takesAway(a) && !overDownloads(t, a)) onClose();
  };
  const runner = useRunner(ran);
  const offered = useAsked();
  // A finished list's Remove leaves what under it failed or still goes.
  const reached = { tasks: isOver(t) ? [t] : [t, ...under] };
  const files = useTrash();
  // What a finished file can become, as its row's ⋯ menu offers it.
  const actionPane = useActionPane();
  const made = useResultNow(t.result?.ref.id);
  const { copies, remakes } = fileActions(made?.actions ?? [], made?.state);
  // Its site is asked first whether it answers through the proxy, which can take seconds.
  const [routing, setRouting] = useState(false);
  const act = (a: Action) => {
    if (a.confirm) return void runner.run(a, undefined, reached);
    // Where the fix sits, which words what follows a sign-in fix done elsewhere.
    const on =
      t.state._tag === "failed" && t.state.failure.actions.some((f) => f.code === a.code)
        ? "failure"
        : (hold ?? held)?.actions.some((f) => f.code === a.code)
          ? "hold"
          : undefined;
    const sent = run(a, [], on);
    if (a.code === "use_proxy") {
      setRouting(true);
      void sent.finally(() => setRouting(false));
    }
    ran(a);
  };
  const { stands } = useAway({ task: t.ref.id });
  // The core may tell that a question has gone long before it answers the call that answered it.
  // The pane is done with the question at whichever comes first: closed only by the call's own
  // answer, it closed under whoever had gone on in the download's details.
  const answered = onAnswered ?? onClose;
  const asks = useRef(q?.opened);
  asks.current = q?.opened;
  const [answering, setAnswering] = useState<NonNullable<typeof q>["opened"]>();
  useLayoutEffect(() => {
    if (answering === undefined || answering === q?.opened) return;
    setAnswering(undefined);
    answered();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs as the answered question goes
  }, [answering, q?.opened]);
  const newLinkField = useNewLink();
  // The task whose choices the pane edits in place of its details.
  // One left half done, as by picking another row, is open again when its task is.
  const [editing, setEditing] = useState(() =>
    keptAt(editKey(t.ref.id)) === undefined ? undefined : t.ref.id,
  );
  const [opened, setOpened] = useState(false);
  // A kept edit's details, once it is let go, are the choices it changed.
  const [tab, setTab] = useState(editing === undefined ? firstTab : "choices");
  const showTab = (to: string) => {
    setTab(to);
    pickedTab = to;
  };
  useEffect(() => {
    if (atTab?.tab === undefined) return;
    setEditing(undefined);
    showTab(atTab.tab);
  }, [atTab]);
  useEffect(() => {
    if (atRow === undefined) return;
    // Its row is among the details, not in the editor, whose half-done edit stays kept.
    setEditing(undefined);
    setTab("choices");
  }, [atRow]);
  // The files its list left out, a level under its details.
  const [leftOut, setLeftOut] = useState(false);
  const [fromLeftOut, setFromLeftOut] = useState(false);
  useEffect(() => {
    if (atLeftOut === undefined) return;
    setEditing(undefined);
    setLeftOut(true);
  }, [atLeftOut]);
  const transcript = useTranscriptOf(t);
  // A list's own tab makes those of its videos.
  const listTexts = useSpeechOn() && t.downloads !== undefined;
  // Back from the editor, focus returns to the button that opened it.
  const [back, setBack] = useState(false);
  const doneEditing = () => {
    clearKept(editKey(t.ref.id));
    setEditing(undefined);
    setFromLeftOut(false);
    setBack(true);
  };
  const origin = t.origin.at(-1);
  // The record's own actions, less those its failure already offers and the
  // Choices tab's profile row, which holds the way back to its list's, else its add's profile.
  const own = ofList(t.actions)
    .filter(
      (a) =>
        !isFollow(a) &&
        // Its row below is where it leads, as the Folder row of Choices is.
        (q !== undefined || !opensPane(a)) &&
        a.code !== "change_folder" &&
        (t.state._tag !== "failed" || !t.state.failure.actions.some((f) => f.code === a.code)),
    )
    .map((a) => offered(a, reached));
  // The list it came from, ended or not.
  const from = useNamedTasks({ ids: origin ? [origin.task] : [] });
  const list = from.tasks[0];
  // Its task removed, the list keeps its name, once the read says it is gone.
  const listName = useListName(list || from.reading ? undefined : origin?.list);
  const link = siteLinkOf(t);
  // The footer's actions lead with what the pane is about: a failure's fixes,
  // or what gets past a hold (what the core names first, its own actions, Try now); then the
  // record's others in the core's order, and last, after a gap, what ends or
  // deletes it. Each code once.
  const w = waitOf(t);
  // A hold only the person can lift says what to do and what follows, and so
  // does a wait Arroxy moves where it has words for what follows, such as a
  // spent allowance: in a card whose fixes sit with that message in the body,
  // not in the footer where the pane's Download would be.
  const asking = holdAsks(t);
  const held = w?._tag === "held" ? w.hold : undefined;
  // A wait for its site keeps its card through each try, which leaves the hold.
  const siteWait = siteWaitOf(t);
  // A list that goes on past its own task's wait has no card for one that asks nothing.
  const goesPast = counted && st.coded === undefined;
  // A look-up that waits has its card whatever the wait: the pane has nothing else to say yet.
  const waitsToAsk = q?.pending === true && held !== undefined && !momentary(held);
  const hold =
    siteWait?.hold ??
    (held && (asking || waitsToAsk || (!goesPast && x.holdHelp(held) !== undefined))
      ? held
      : undefined);
  // The card has a field for the new link the hold asks for, not a button to it.
  const refusedLink = refusedLinkOf(t);
  const holdActions = (hold?.actions ?? []).filter(
    (a) => refusedLink === undefined || a.code !== "new_link",
  );
  const stopped = stoppedCardOf(t);
  const another = anotherLinkOf(t);
  // A link the download went on with leaves the field for the next.
  // While a first look-up runs, nothing is known of the link yet.
  const wentOn =
    stopped === undefined &&
    another === undefined &&
    refusedLink === undefined &&
    t.summary?.sort !== undefined &&
    !checksLink(t);
  useEffect(() => {
    if (wentOn) newLinkField.setLink("");
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as it goes on
  }, [wentOn]);
  // Where its link was found, which a stopped link's card has a button for.
  const page = stopped || t.input._tag !== "link" ? undefined : webPage(t.input.page);
  // The card says the task's own wait, with how far a list is where the
  // list says that wait too; else that stands above the card.
  const cardSt = counted && st.coded?.code !== hold?.code ? statusOf(t, "pane") : st;
  const stateLine = (s: Status) => (
    <>
      <p className="flex items-center gap-2 text-sm">
        <ToneIcon tone={s.tone} />
        <bdi className="min-w-0 font-medium [overflow-wrap:anywhere]">
          {counted && s === st ? listLine(t, st) : <StatusWords s={s} />}
        </bdi>
      </p>
      <StatusBar s={s} />
    </>
  );
  const past = own.find((a) => a.code === "resume_add" || a.code === "resume_downloads");
  const lead = [
    ...(t.state._tag === "failed" ? t.state.failure.actions : []),
    ...(held && !hold ? [firstFixOf(t) ?? [], held.actions].flat() : []).filter((a) => !a.deletes),
    // Where the core names no fix to press first, a try too soon may make the wait longer.
    ...own.filter((a) => a.code === "try_now" && (!held || !!hold || firstFixOf(t) !== undefined)),
    // A download its add or the queue pauses: the way past that pause leads, as the row's button
    // does, since its own Pause would change nothing the person sees.
    ...(past ? [past, ...own.filter((a) => a.code === "start_now")] : []),
  ];
  // The reason a wait or a failure gives, with what Arroxy tried, in a card
  // that holds the actions the reason leads to: a wait for a sign-in Arroxy
  // only guessed at lets Try now pass it (Try without a sign-in), as does one
  // for another account than the site refused (Try again).
  const failure = t.state._tag === "failed" ? t.state.failure : undefined;
  const reasonOf = hold ?? failure;
  const tried = x.tried(reasonOf);
  const failureHelp = failure ? x.failureHelp(failure) : undefined;
  const failureCard = failure !== undefined && (failureHelp !== undefined || tried.length > 0);
  const tryOwn =
    asking && hold?.code === "sign_in" && hold.passes?.tryNow === true
      ? own.find((a) => a.code === "try_now")
      : undefined;
  // A wait Try now is the first way past: its card has Try now, the user's
  // own downloader given up where its words name that, and a sign-in as the
  // smaller choice; its other fixes are in the footer's menu.
  // Where the site is closed to the person's account, the try is the one that goes out as it.
  const tryIt =
    own.find((a) => a.code === "try_now") ?? own.find((a) => a.code === "try_with_account");
  const tryLeads = siteWait ? tryIt : undefined;
  const signInToo =
    siteWait === undefined
      ? undefined
      : holdActions.find((a) => a.code === "sign_in" || a.code === "turn_on_sign_in");
  const siteFixes = siteWait ? holdActions.filter((a) => a.code === "reset_tool") : [];
  const first = siteWait || !hold ? undefined : firstFixOf(t);
  const leads = refusedLink !== undefined && first?.code === "new_link" ? undefined : first;
  const [fix, ...otherFixes] = siteWait
    ? []
    : [...(leads ? [leads] : []), ...holdActions.filter((a) => a.code !== leads?.code)];
  // Try now only hurries the wait, so what may end it shows beside it, as a site's wait shows a sign-in.
  const beside = fix?.code === "try_now" ? otherFixes.shift() : undefined;
  // One the core names no first fix for has Try now last, outlined: it may make the wait longer.
  const tryToo = siteWait || !hold || first || tryOwn ? undefined : tryIt;
  // The other answer where it asks about the person's account.
  const without = own.find((a) => a.code === "try_without_account");
  const inCard = [
    fix,
    beside,
    tryToo,
    without,
    ...otherFixes,
    tryLeads,
    ...siteFixes,
    signInToo,
    tryOwn,
  ];
  const retryOwn = failureCard ? own.find((a) => a.code === "retry") : undefined;
  // Beside the failure where it may be Arroxy's own; where the fix is the
  // person's, such as a folder or a sign-in, it stays in the menu.
  const report =
    failure !== undefined && (failure.cause === "tool" || unread.has(failure.code))
      ? own.find((a) => a.code === "report_download")
      : undefined;
  const cardFixes = failureCard
    ? [...(failure?.actions ?? []), ...(retryOwn ? [retryOwn] : [])]
    : [];
  const ordered = [
    ...lead,
    ...own.filter((a) => !a.deletes),
    ...holdActions,
    ...own.filter((a) => a.deletes),
  ]
    .filter((a, i, all) => all.findIndex((b) => actionKey(b) === actionKey(a)) === i)
    .filter((a) => ![...inCard, ...cardFixes].some((c) => c?.code === a.code) && a !== report)
    // In its own card, which says what it is for.
    .filter((a) => a.code !== "rework");
  const [cardFix, ...otherCardFixes] = cardFixes;
  const [main, ...rest] = ordered;
  const help = hold ? x.holdHelp(hold) : undefined;
  // A wait that asks nothing of the person keeps them for the Steps tab.
  const triedList =
    tried.length === 0 || siteWait !== undefined ? null : (
      <div className="flex flex-col gap-1 border-t pt-3">
        <p className="text-xs text-muted-foreground">{x.t("details.triedHeading")}</p>
        <ul className="flex flex-col gap-1">
          {tried.map((line, i) => (
            <li key={i} className="flex gap-2">
              <span className="text-muted-foreground" aria-hidden>
                —
              </span>
              <bdi className="[overflow-wrap:anywhere]">{line}</bdi>
            </li>
          ))}
        </ul>
      </div>
    );
  const named = (a: Action) => (
    <>
      {a.code === "show_folder" ? <FolderOpen aria-hidden /> : null}
      {a.code === "open_file" ? <Play aria-hidden /> : null}
      {label(a)}
    </>
  );
  // `as` on the arrow beside `main`; how to get a cookies.txt file comes right after the
  // action that takes one, first where that is `main`.
  const more = (as: ReadonlyArray<Action>, main?: Action): More[] => {
    const items = as.map((a): More => ({
      key: actionKey(a),
      label: label(a),
      icon: <ActionIcon code={a.code} />,
      onClick: () => act(a),
      ends: !!a.deletes,
      disabled: isHeld(a),
    }));
    const at = [main, ...as].findLastIndex((a) => a?.code === "pick_cookies_file");
    if (at >= 0)
      items.splice(at, 0, {
        key: "cookies_file_help",
        label: x.t("signIns.cookiesFile.how"),
        box: (place) => <CookiesFileSteps {...place} />,
      });
    return items;
  };
  const reportButton = report ? (
    <Button variant="outline" onClick={() => act(report)}>
      {label(report)}
    </Button>
  ) : null;
  const ownFoot: PaneFoot | undefined = main
    ? {
        actions: (
          <SplitButton
            label={named(main)}
            onClick={() => act(main)}
            disabled={isHeld(main)}
            describedBy={describedByHeld(main)}
            quiet={
              !!main.deletes || fix !== undefined || tryToo !== undefined || siteWait !== undefined
            }
            moreLabel={x.t("pane.more")}
            more={[
              ...more(rest, main),
              ...(made ? [...copies, ...remakes] : []).map((a): More => ({
                key: `file ${a.code}`,
                label: label(a),
                icon: <ActionIcon code={a.code} />,
                onClick: () =>
                  a.slots === undefined ? act(a) : actionPane.show({ action: a, result: made! }),
                disabled: a.unavailable !== undefined,
              })),
              ...(withFiles([t]).length > 0
                ? [
                    {
                      key: "move_to_trash",
                      label: label(trashAction),
                      icon: <ActionIcon code="move_to_trash" />,
                      onClick: () => files.trash([t]),
                      ends: true,
                    },
                  ]
                : []),
            ]}
          />
        ),
      }
    : undefined;
  // Opened on a paste's question, focus comes to the pane: to the arrows
  // when they opened it, else the title, unless it is in the pane already.
  const paneRef = useRef<HTMLElement>(null);
  const beforeRef = useRef<HTMLButtonElement>(null);
  const afterRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!came) return;
    // The arrow that opened it, else the other, once it has reached an end.
    const [by, other] = came === "before" ? [beforeRef, afterRef] : [afterRef, beforeRef];
    const arrow = [by.current, other.current].find((b) => b && !b.disabled);
    if (came !== "choose" && arrow) return arrow.focus();
    const now = document.activeElement;
    if (!paneRef.current?.closest("[data-pane]")?.contains(now)) paneRef.current?.focus();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the pane opens on a question
  }, []);
  // A question that closes, or goes on past which profile to use, takes the
  // pane's controls with it: focus they had, left on nothing, goes to the
  // title.
  const asked = q && (q.prompts.some((p) => p._tag === "missing") ? "missing" : "choices");
  const wasAsked = useRef(asked);
  useEffect(() => {
    const now = document.activeElement;
    if (wasAsked.current && wasAsked.current !== asked && (now === null || now === document.body))
      paneRef.current?.focus();
    wasAsked.current = asked;
  }, [asked]);
  // A hold that lifts, or gives way to one with a card of another kind, takes
  // the card's button with it: focus it had, left on nothing, goes to the
  // pane's title.
  const carded = siteWait ? "site" : hold && "hold";
  const wasCarded = useRef(carded);
  useEffect(() => {
    const now = document.activeElement;
    if (
      wasCarded.current &&
      wasCarded.current !== carded &&
      (now === null || now === document.body)
    )
      paneRef.current?.focus();
    wasCarded.current = carded;
  }, [carded]);
  const stepper = step ? (
    <span className="flex shrink-0 items-center text-sm text-foreground tabular-nums">
      <Button
        ref={beforeRef}
        size="icon-xs"
        variant="ghost"
        aria-label={x.t("details.stepBefore")}
        title={x.t("details.stepBefore")}
        disabled={!step.before}
        onClick={step.before}
      >
        <ChevronLeft className="rtl:rotate-180" aria-hidden />
      </Button>
      {x.t("details.stepOf", { n: step.n, count: step.count })}
      <Button
        ref={afterRef}
        size="icon-xs"
        variant="ghost"
        aria-label={x.t("details.stepAfter")}
        title={x.t("details.stepAfter")}
        disabled={!step.after}
        onClick={step.after}
      >
        <ChevronRight className="rtl:rotate-180" aria-hidden />
      </Button>
    </span>
  ) : null;
  // The pane is about what its offer is: a video looked up alone out of a list its row reads as
  // the list of is still named for the video.
  const entries = entriesOf(t);
  const oneOfList = isOneOfList(t);
  const isList =
    !oneOfList &&
    (entries !== undefined || t.summary?.list !== undefined || t.choicesReach === "entries");
  const looking = q?.pending === true && isList && hold === undefined;
  const total = t.summary?.list?.total ?? entries?.total;
  const word = entries?.list.entryWord ?? t.summary?.list?.entryWord ?? "items";
  const heading = looking
    ? x.t("chooser.lookingUpList", { kind: listKindOf(t) })
    : (t.offer?.catalog.title ?? titleOf(t));
  // One line under it: a list says what it is, who made it and how many it holds; a video chosen
  // from a list's link, the list it is in; a file, its sort, size and site; else who made it and
  // how long it runs.
  const length = t.summary?.duration ? x.length(t.summary.duration) : undefined;
  const facts =
    q === undefined || !isList
      ? undefined
      : looking
        ? x.t("chooser.countingList", { entryWord: word })
        : x.t(entries?.list.changes ? "chooser.mixFacts" : "chooser.facts", {
            kind: t.summary?.list?.kind ?? "playlist",
            tab: entries?.list.tab ?? "none",
            hasBy: by ? "yes" : "no",
            by: by ?? "",
            hasTotal: total === undefined ? "no" : "yes",
            total: total ?? 0,
            entryWord: word,
          });
  // A list of a paste of several links says which of its links it is.
  const pastedAs = pasteLinkOf(paste, t);
  const context =
    facts && isList && pastedAs !== undefined
      ? `${facts} · ${x.t("pastePane.linkOf", { n: pastedAs })}`
      : facts;
  // A question of the paste, opened from its pane, goes back to it; its close button leaves the
  // pane for good, the picks kept. Back shows the paste's own title, as the paste's pane does.
  const side = usePastePane();
  const toPaste =
    q !== undefined && pastedAs !== undefined
      ? {
          label: pasteTitle(x, paste, linksOf(paste)),
          onClick: () => side.show("paste"),
        }
      : undefined;
  // One pane, its body and footer given by the question when one is open.
  const frame = (body: React.ReactNode, foot = ownFoot, head?: PaneHead) => (
    <Pane
      title={
        <span title={heading}>
          <TaskTitle t={t} title={heading} whole />
        </span>
      }
      context={
        context ? (
          <bdi>{context}</bdi>
        ) : (
          x.joined(oneOfList ? [inListText(x.t, t)] : [...(fileFacts(x, t) ?? [by]), length]) ||
          undefined
        )
      }
      extra={
        <>
          {head?.extra}
          {stepper}
          {link ? (
            // The whole address in its hint, on hover and on focus.
            <Hinted
              hint={`${x.t("task.openAtSite")}: ${link}`}
              render={
                <a
                  className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                  href={link}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={x.t("task.openAtSite")}
                />
              }
            >
              <ExternalLink className="size-4" aria-hidden />
            </Hinted>
          ) : null}
        </>
      }
      closeLabel={x.t(q ? "details.closeQuestion" : "details.close")}
      onClose={onClose}
      {...(toPaste && head?.onEscape === undefined ? { backTo: toPaste } : {})}
      focusRef={paneRef}
      {...(editing === t.ref.id
        ? {
            onEscape: doneEditing,
            backLabel: x.t("pane.backTo", { screen: x.t("details.label") }),
          }
        : head?.onEscape
          ? { onEscape: head.onEscape, backLabel: head.backLabel }
          : {})}
      note={foot?.note}
      actions={foot?.actions}
    >
      {runner.dialog}
      {files.dialog}
      {/* Not drawn when it says nothing, so the body meets the header. */}
      <div className="flex flex-col gap-3 p-3 empty:hidden">
        {hold && !siteWait && cardSt !== st ? stateLine(st) : null}
        {t.state._tag === "failed" && failureCard ? (
          <div className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p className="flex items-center gap-2 font-medium" role="alert">
              <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
              <bdi dir={x.dir} className="min-w-0 [overflow-wrap:anywhere]">
                <CodedText kind="failure" c={t.state.failure} />
              </bdi>
            </p>
            {failureHelp ? (
              <p className="text-muted-foreground [overflow-wrap:anywhere]">{failureHelp}</p>
            ) : null}
            {triedList}
            {cardFix || report ? (
              <div className="flex flex-wrap items-center gap-2">
                {cardFix ? (
                  <SplitButton
                    label={named(cardFix)}
                    onClick={() => act(cardFix)}
                    disabled={isHeld(cardFix)}
                    describedBy={describedByHeld(cardFix)}
                    moreLabel={x.t("pane.more")}
                    more={more(otherCardFixes, cardFix)}
                  />
                ) : null}
                {reportButton}
              </div>
            ) : null}
          </div>
        ) : t.state._tag === "failed" ? (
          <p
            className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm font-medium"
            role="alert"
          >
            <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
            <bdi dir={x.dir} className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <CodedText kind="failure" c={t.state.failure} />
            </bdi>
            {reportButton}
          </p>
        ) : siteWait ? (
          <SiteWaitCard
            wait={siteWait}
            tryNow={tryLeads}
            more={more(siteFixes, tryLeads)}
            signIn={signInToo}
            act={act}
          />
        ) : stopped ? (
          <LinkStoppedCard
            stopped={stopped}
            status={stateLine(cardSt)}
            restarts={t.summary?.restarts === true}
            field={newLinkField}
            focus={newLink}
          />
        ) : hold ? (
          <div className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
            {stateLine(cardSt)}
            {help ? <p className="text-muted-foreground">{help}</p> : null}
            {refusedLink ? (
              <LinkStoppedCard stopped={refusedLink} first field={newLinkField} focus={newLink} />
            ) : null}
            {triedList}
            {fix || tryToo || without ? (
              <div className="flex flex-wrap items-center gap-2">
                {fix ? (
                  <SplitButton
                    label={named(fix)}
                    onClick={() => act(fix)}
                    busy={routing}
                    disabled={isHeld(fix)}
                    describedBy={describedByHeld(fix)}
                    quiet={!!fix.deletes}
                    moreLabel={x.t("pane.more")}
                    more={more(otherFixes, beside ?? fix)}
                  />
                ) : null}
                {tryToo ? (
                  <Button variant="outline" onClick={() => act(tryToo)}>
                    {label(tryToo)}
                  </Button>
                ) : null}
                {without ? (
                  <Button variant="outline" onClick={() => act(without)}>
                    {label(without)}
                  </Button>
                ) : null}
                {beside ? (
                  <Button variant="outline" onClick={() => act(beside)}>
                    {label(beside)}
                  </Button>
                ) : null}
                {tryOwn ? (
                  <Button variant="outline" onClick={() => act(tryOwn)}>
                    {x.t(
                      triesSameAccount(hold)
                        ? "details.trySameAccount"
                        : "details.tryWithoutSignIn",
                    )}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : st.tone === "lookedUp" || q ? null : (
          // A pasted link's look-up is said on its row in the paste, beside the pane;
          // an open question is the pane itself, and its footer says when it was asked.
          stateLine(st)
        )}
        <LeftOutLine t={t} form="whole" autoFocus={fromLeftOut} />
        {another ? (
          <LinkStoppedCard stopped={another} field={newLinkField} focus={newLink} />
        ) : null}
        {/* Its place is held, unseen, until the list's name is read. */}
        {origin ? (
          <p
            className={cn(
              "text-xs text-muted-foreground",
              !list && listName === undefined && "invisible",
            )}
          >
            {x.t("details.fromList", {
              place: origin.numbers.place,
              list: list ? titleOf(list) : (listName ?? x.t("queue.aList")),
            })}
          </p>
        ) : null}
        {t.added.client === "extension" ? (
          <p className="text-xs text-muted-foreground">{x.t("details.fromBrowser")}</p>
        ) : null}
        {page ? (
          <p className="truncate text-xs text-muted-foreground">
            <a
              className="rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              href={page}
              target="_blank"
              rel="noreferrer"
              title={page}
            >
              {x.t("details.link.from", { page })}
            </a>
          </p>
        ) : null}
        {[...ordered, ...cardFixes, ...holdActions, ...t.notices.flatMap((n) => n.actions)].some(
          isHeld,
        ) ? (
          <p id={heldWhyId} className="text-xs text-muted-foreground">
            {x.code("skip", heldWhy)}
          </p>
        ) : null}
        <RemakeCard t={t} act={act} />
        {t.notices.map((n) => (
          <NoticeLine
            key={n.id}
            n={n}
            className="rounded-lg bg-muted p-3"
            {...(isStartedOver(n.code)
              ? {
                  words: x.t("details.startedOver.title"),
                  icon: <RotateCcw className="size-4 shrink-0 text-muted-foreground" aria-hidden />,
                }
              : {})}
          >
            {/* It says that nothing is left to do, which holds while it goes on by itself. */}
            {isStartedOver(n.code) && t.state._tag !== "failed" && !stopped ? (
              <span className="text-muted-foreground">
                {n.code === "started_over_drive"
                  ? x.t("details.startedOver.drive")
                  : x.t("details.startedOver.why", {
                      why: (n.params as { readonly why?: string } | undefined)?.why ?? "",
                    })}
              </span>
            ) : null}
            {n.code === "no_h264" ? (
              <span className="text-xs text-muted-foreground">{x.t("details.convertItFoot")}</span>
            ) : null}
          </NoticeLine>
        ))}
      </div>
      {body}
    </Pane>
  );
  // An open question's answer leads the footer, the task's own actions on its arrow.
  if (q) {
    const at = q.opened;
    return (
      <QuestionView
        key={at}
        q={q}
        keep={t.ref.id}
        waits={hold !== undefined}
        revision={t.revision}
        // An answer that lands once another row is picked, or once its question has gone, leaves
        // the pane open.
        onDone={() => {
          if (stands() && asks.current === at) answered();
        }}
        onSending={(on) => setAnswering((was) => (on ? at : was === at ? undefined : was))}
        {...(toPaste ? { onBack: toPaste.onClick } : {})}
        frame={frame}
        // Its Download again is the answer's own.
        others={more(ordered.filter((a) => !a.code.startsWith("download_again")))}
      />
    );
  }
  if (leftOut && t.leftOut !== undefined)
    return (
      <LeftOut
        t={t}
        left={t.leftOut}
        onBack={() => {
          setLeftOut(false);
          setFromLeftOut(true);
        }}
        onClose={onClose}
      />
    );
  if (editing === t.ref.id)
    // Nothing to edit until its choices are in: an edit is told from them.
    return isWhole(t) ? (
      <ChoicesEditor t={t} frame={frame} onDone={doneEditing} opened={opened} />
    ) : (
      frame(null)
    );
  return frame(
    <Tabs
      // One without the picked tab shows its files; the next with it shows it again.
      value={
        (tab === "transcript" && !transcript && !listTexts) || (tab === "line" && !hasLine(t))
          ? "files"
          : tab
      }
      onValueChange={(v) => {
        showTab(String(v));
        setBack(false);
      }}
      className="px-4 pb-4"
    >
      <TabsList>
        {hasLine(t) ? <TabsTrigger value="line">{x.t("details.tab.line")}</TabsTrigger> : null}
        <TabsTrigger value="files">{x.t("details.tab.files")}</TabsTrigger>
        <TabsTrigger value="choices">{x.t("details.tab.choices")}</TabsTrigger>
        <TabsTrigger value="steps">{x.t("details.tab.steps")}</TabsTrigger>
        {transcript || listTexts ? (
          <TabsTrigger value="transcript">{x.t("details.tab.transcript")}</TabsTrigger>
        ) : null}
      </TabsList>
      {hasLine(t) ? (
        <TabsContent value="line" className="pt-2">
          <InLine t={t} />
        </TabsContent>
      ) : null}
      <TabsContent value="files" className="flex flex-col gap-3 pt-2">
        <Files t={t} />
        {t.result ? <SongLyrics key={t.result.ref.id} result={t.result.ref.id} /> : null}
      </TabsContent>
      <TabsContent value="choices" className="pt-2">
        {isWhole(t) ? (
          <Choices
            t={t}
            onChange={() => {
              setOpened(true);
              setEditing(t.ref.id);
            }}
            back={back}
            atRow={atRow}
          />
        ) : null}
      </TabsContent>
      <TabsContent value="steps" className="pt-2">
        <Steps t={t} />
      </TabsContent>
      {listTexts ? (
        <TabsContent value="transcript" className="pt-2">
          <ListTexts list={t.ref.id} item={t.item} />
        </TabsContent>
      ) : null}
      {transcript ? (
        <TabsContent value="transcript" className="pt-2">
          <Transcript key={transcript.ref.id} result={transcript} at={atTab?.moment} />
        </TabsContent>
      ) : null}
    </Tabs>,
  );
}

/**
 * That the download's choices ask for something its file isn't, as long as
 * they do, with Make the download again; or why its file can't be made
 * again, with the ways on (`remakeOf`).
 */
function RemakeCard({ t, act }: { t: Task; act: (a: Action) => void }) {
  const x = useText();
  const label = useActionText();
  const result = useResultNow(t.result?.ref.id);
  const remake = remakeOf(t, result?.actions ?? []);
  if (!remake) return null;
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border p-3 text-sm">
      <p>{x.t("details.remakeWaits")}</p>
      <p className="text-xs text-muted-foreground">
        {remake.refused
          ? x.code("skip", remake.refused)
          : isHeld(remake.action)
            ? x.code("skip", heldWhy)
            : x.t("actionPane.inPlaceNote")}
      </p>
      <div className="flex flex-wrap gap-2">
        {(remake.refused ? remake.ways : [remake.action]).map((a) => (
          <Button
            key={a.code}
            size="sm"
            variant="outline"
            disabled={isHeld(a)}
            onClick={() => act(a)}
          >
            {label(a)}
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * The ways to say where a result's file is, while the core lists any
 * (`fileActions`): as buttons under a missing file, and, once it was
 * relocated, a quiet one that asks whether it is the right file.  A button
 * pressed that goes away, its file found, leaves the focus to the one beside it.
 */
function FindFile({ result, lost }: { result: string; lost: boolean }) {
  const x = useText();
  const record = useResultNow(result);
  const run = useAct();
  const label = useActionText();
  const box = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  const whyId = useId();
  const { find } = fileActions(record?.actions ?? [], record?.state);
  const codes = find.map((a) => a.code).join(" ");
  useEffect(() => {
    if (!pressed.current || document.activeElement !== document.body) return;
    pressed.current = false;
    box.current?.querySelector("button")?.focus();
  }, [codes]);
  if (!find.length) return null;
  return (
    <span
      ref={box}
      className="mt-1 flex flex-wrap items-center gap-1.5"
      onBlur={() => (pressed.current = false)}
    >
      {lost ? null : (
        <span id={whyId} className="text-xs text-muted-foreground">
          {x.t("details.rightFile")}
        </span>
      )}
      {find.map((a) => (
        <Button
          key={a.code}
          size="xs"
          variant={lost ? "outline" : "ghost"}
          aria-describedby={lost ? undefined : whyId}
          onClick={() => {
            pressed.current = true;
            void run(a);
          }}
        >
          <ActionIcon code={a.code} />
          {label(a)}
        </Button>
      ))}
    </span>
  );
}

type Output = Task["outputs"][number];

function Files({ t }: { t: Task }) {
  const x = useText();
  const reveal = useReveal();
  const file = useOpenFile();
  // Where the core no longer finds the main output's files, its row says so,
  // with its whole path and nothing to show in a folder. The state is the
  // result's, which its main output decides, so extras keep theirs.
  const gone = filesGone(t);
  // Text kept in Arroxy alone is no file: the Transcript tab has it, and a
  // notice says when what was asked for couldn't be made.
  const outputs = t.outputs.filter(
    (o) =>
      o.output !== "transcript" ||
      o.files.length > 0 ||
      t.notices.some(
        (n) =>
          n.code === "extra_not_made" &&
          (n.params as { readonly output?: string } | undefined)?.output === "transcript",
      ),
  );
  const extra = (o: Output) => !o.required;
  const lostOf = (o: Output) => o.state === "delivered" && !extra(o) && gone !== undefined;
  // The row the ways to find the file are under: they are the result's, not a file's.
  const main = outputs.findIndex((o) => o.state === "delivered" && o.required);
  // A file's row double-clicked answers as its download's row does: the main
  // file, the one the download's Open and Show in folder are for; an extra,
  // such as subtitles, shows in its folder, its one action, with Cmd/Ctrl or not.
  const double = useDoubleClick((mod, at) => {
    const o = outputs[Number(at.closest<HTMLElement>("[data-output]")?.dataset["output"])];
    const path = o?.files[0];
    if (o === undefined || o.state !== "delivered" || path === undefined) return;
    if (extra(o)) void reveal(path);
    else file.open(t, mod ? "folder" : "file");
  });
  if (t.summary?.list)
    return <p className="text-xs text-muted-foreground">{x.t("details.listFiles")}</p>;
  if (!outputs.length)
    return <p className="text-xs text-muted-foreground">{x.t("details.noFiles")}</p>;
  return (
    <ul
      className="flex flex-col gap-1 text-sm"
      {...double}
      // A double-click opens a file rather than selecting a word of its path,
      // which a drag or a triple-click still selects.
      onMouseDown={(e) => e.detail === 2 && e.preventDefault()}
    >
      {outputs.map((o, i) => {
        const lost = lostOf(o);
        return (
          <li
            key={`${o.output}-${o.part ?? ""}-${o.language ?? ""}`}
            data-output={i}
            className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/60"
          >
            {lost ? (
              <FileX aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            ) : (
              <ToneIcon
                tone={
                  o.state === "delivered" ? "done" : o.state === "not_made" ? "failed" : "waiting"
                }
                className="mt-0.5"
              />
            )}
            <span className="min-w-0 flex-1">
              <span>
                {outputText(x.t, o.output, o.language ? x.name.language(o.language) : "")}
              </span>
              {extra(o) ? (
                <span className="ms-1.5 text-xs text-muted-foreground">{x.t("details.extra")}</span>
              ) : null}
              {lost ? (
                <span className="ms-1.5 text-xs text-muted-foreground">
                  {x.t(`done.result.${gone}`, { defaultValue: gone })}
                </span>
              ) : null}
              {o.files.length ? (
                o.files.map((f) =>
                  lost ? (
                    <bdi
                      key={f}
                      title={x.name.ownPath(f)}
                      className="block break-all font-mono text-xs text-muted-foreground"
                      dir="ltr"
                    >
                      {x.name.homeShort(f)}
                    </bdi>
                  ) : (
                    <PathEnd key={f} path={f} className="block text-xs text-muted-foreground" />
                  ),
                )
              ) : (
                <span className="block text-xs text-muted-foreground">
                  {outputStateText(x.t, o.state)}
                </span>
              )}
              {i === main && t.result ? <FindFile result={t.result.ref.id} lost={lost} /> : null}
            </span>
            {o.state === "delivered" && !lost && o.files[0] ? (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={x.t("action.reveal")}
                title={x.t("action.reveal")}
                onClick={() => void reveal(o.files[0]!)}
              >
                <FolderOpen aria-hidden />
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const editorKeys: ReadonlyArray<Key> = choiceGroups.flatMap((g) => g.rows.map((r) => r.key));

type Resolved = {
  value?: unknown;
  layer: string;
  source: string;
  own?: { later?: unknown };
  editable?: { code: string; message: string; params?: unknown };
  inactive?: { code: string; message: string; params?: unknown };
};
const resolvedOf = (t: WholeTask, k: Key) =>
  t.resolved[k as keyof WholeTask["resolved"]] as Resolved | undefined;
// Each choice as its row reads it: the subtitle switches are one row.
const rowsOf = (t: WholeTask) =>
  asOneRow(t.resolved as { readonly [k: string]: unknown }) as {
    readonly [K in Key]?: Resolved;
  };

// The choices the formats picked by hand for this download settle in their place, as `resolved`, its
// own choices or a plan's of a change to them, has both.  Not its sound tracks while they name the
// ones the formats take, as the core records them with a pick.
const overriddenIn = (
  t: WholeTask,
  resolved: { readonly [k: string]: unknown },
): ReadonlyArray<string> => {
  if (t.offer === undefined) return [];
  const at = (k: Key) => (resolved[k] as Resolved | undefined)?.value;
  const sounds = t.offer.parts.filter((p) => p.kind === "sound");
  const formats = at("quality.formats");
  const picked = picksOf(formats);
  const taken = new Set(sounds.flatMap((p) => (p.id in picked && p.language ? [p.language] : [])));
  const tracks = at("soundTracks") as { readonly languages?: ReadonlyArray<string> } | undefined;
  const named = new Set(tracks?.languages);
  const recorded = named.size === taken.size && [...named].every((l) => taken.has(l));
  return overriddenBy(
    formats,
    sounds.map((p) => p.id),
    at("convert.missing") === true,
  ).filter((k) => k !== "soundTracks" || !recorded);
};

// Follow, which names the profile it goes back to following: its list's, else its add's.
const isFollow = (a: Action) => a.code === "inherit_profile" || a.code === "follow_profile";

// What the task resolved, choice by choice, with where each value comes
// from; the download's own values say so and clear.
function Choices({
  t,
  onChange,
  back,
  atRow,
}: {
  t: WholeTask;
  onChange: () => void;
  back: boolean;
  atRow: { readonly row?: ChoicesRow } | undefined;
}) {
  const x = useText();
  const s = useStore();
  const value = useValueText();
  const run = useAct();
  const label = useActionText();
  const inheritProfile = t.actions.find(isFollow);
  const off = useOffParts();
  // Exact formats in the words the format grid gives the offer's; exact
  // subtitle tracks each by its language and who made it, as the offer has it.
  const track = (id: string) => {
    const part = t.offer?.parts.find((q) => q.id === id);
    return part === undefined
      ? id
      : x.name.track({
          ...(part.language === undefined ? {} : { language: part.language }),
          automatic: part.automatic === true,
        });
  };
  const show = (k: Key, v: unknown) =>
    k === "quality.formats"
      ? exactText(x, v as Exact, t.offer?.formats)
      : k === "subtitles.tracks" && Array.isArray(v)
        ? x.name.list(v.map((id) => track(String(id))))
        : value(k, v);
  // A value as its row shows it: a folder's path as a path, the whole of it
  // in its hint; a place in its words, the folder it is in its hint.
  const shown = (k: Key, v: unknown) =>
    k === "folder" && typeof v === "string" ? (
      isPlace(v) ? (
        <PlaceText place={v} />
      ) : (
        <PathText path={v} />
      )
    ) : (
      <bdi className="min-w-0 truncate">{show(k, v)}</bdi>
    );
  // A choice that doesn't act on what the download makes isn't one of its choices. The part to
  // download, which no profile holds, stands just before how it is cut; the exact subtitle
  // tracks, which take the language rule's place, just after it.
  const resolved = rowsOf(t);
  const overridden = overriddenIn(t, t.resolved);
  // Said of a value set for this download, which reads as in force; any other gives way to one anyway.
  const settled = (k: Key) =>
    resolvedOf(t, k)?.own && overridden.includes(k) ? [x.t("question.overriddenByFormats")] : [];
  const rows = editorKeys
    .flatMap((k) =>
      k === "cut"
        ? ["section.range" as Key, k]
        : k === "subtitles.languages"
          ? [k, "subtitles.tracks" as Key]
          : [k],
    )
    .flatMap((k) => {
      const r = resolved[k];
      return r &&
        r.value !== undefined &&
        r.inactive === undefined &&
        !(r.source === "automatic" && nothingToPick(off, k))
        ? [[k, r] as const]
        : [];
    });
  const name = (k: Key) =>
    k === whereRow && isWhere(resolved[k]?.value) ? choiceNames(x, [k])[0]! : choiceName(x, k);
  // Clear takes its own button away: focus goes on to Change.
  const changeRef = useRef<HTMLButtonElement>(null);
  const tell = useTellReport();
  // What a row's Clear unsets: where subtitles go is several choices, and subtitles only this
  // download's switches would keep on take those with them.
  const clears = (k: Key): ReadonlyArray<Key> =>
    k === whereRow && isWhere(resolved[k]?.value)
      ? whereSwitches
      : (k === "subtitles.languages" || k === "subtitles.tracks") &&
          subtitlesUnder(resolved) === "off"
        ? [k, ...whereSwitches]
        : [k];
  const clear = (k: Key) =>
    void s
      .edit([
        {
          ref: t.ref,
          patch: {
            choices: Object.fromEntries(clears(k).map((w) => [w, null])),
          },
          revision: t.revision,
        } as never,
      ])
      .then(
        (r) => {
          const told = tell(r);
          if (told === "made") changeRef.current?.focus();
          else if (told !== "offered") s.toast(unsavedToast(told));
        },
        (e: unknown) => s.toast(unsavedToast(unsavedBy(e))),
      );
  return (
    <div className="flex flex-col gap-2">
      <SaveOffer
        actions={t.profileActions ?? []}
        downloads={t.choicesReach === "entries" ? "list" : undefined}
      />
      <dl className="divide-y text-sm">
        {/* Its profile and why it has it; one picked for it alone has the way back to its list's, else its add's. */}
        {t.profileFrom === undefined ? null : (
          <div className="flex items-baseline gap-3 py-1.5">
            <dt className="w-36 shrink-0 text-muted-foreground">{x.t("details.profile")}</dt>
            <dd className="min-w-0 flex-1">
              <span className="block">
                {profileFromText(x.t, t.profileFrom, {
                  profile: profileNameOf(x.t, s.profiles, t.readsProfile),
                  site: x.name.site(t.line?.site ?? t.site ?? ""),
                })}
              </span>
              {inheritProfile ? (
                <Button
                  variant="outline"
                  size="xs"
                  className="mt-1"
                  onClick={() => void run(inheritProfile, [])}
                >
                  {label(inheritProfile)}
                </Button>
              ) : null}
            </dd>
          </div>
        )}
        <StartTime t={t} focus={atRow?.row === "startTime" ? atRow : undefined} />
        <SpeedLimit t={t} focus={atRow?.row === "speedLimit" ? atRow : undefined} />
        {/* Exact formats set for this download are its picks: one row says them. */}
        {rows.some(([k]) => k === "quality.formats") ? null : <Formats t={t} />}
        {rows.map(([k, r]) => {
          const later = r.own && "later" in r.own && r.editable ? r.own : undefined;
          const clearer =
            r.own && r.editable?.code !== "fixed" ? (
              <Hinted
                hint={x.joined([
                  x.t("details.clear", { choice: name(k) }),
                  ...(r.editable ? [x.code("editable", r.editable)] : []),
                ])}
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="ms-auto shrink-0"
                    aria-label={x.t("details.clear", { choice: name(k) })}
                    onClick={() => clear(k)}
                  />
                }
              >
                <X aria-hidden />
              </Hinted>
            ) : null;
          return (
            <div key={k} className="flex items-baseline gap-3 py-1.5">
              <dt className="w-36 shrink-0 text-muted-foreground">{name(k)}</dt>
              <dd className="min-w-0 flex-1">
                {later && r.editable ? (
                  // A value a started step read stays until its step runs
                  // again; the download's own waits beneath it, with its Clear.
                  <>
                    <span className="flex">{shown(k, r.value)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {x.t(`source.${r.source}`)}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Clock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                      {shown(k, later.later)}
                      <SetMark />
                      {clearer}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {x.joined([
                        x.t("details.ownLater", {
                          reach: t.choicesReach,
                          when: x.code("editable", r.editable),
                        }),
                        ...settled(k),
                      ])}
                    </span>
                  </>
                ) : (
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="flex items-center">
                        {shown(k, r.value)}
                        {r.own ? <SetMark /> : null}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {x.joined([
                          r.own
                            ? x.t("details.own", { reach: t.choicesReach })
                            : x.t(`source.${r.source}`),
                          ...settled(k),
                        ])}
                      </span>
                    </div>
                    {clearer}
                  </div>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {rows.some(([, r]) => r.editable !== undefined && r.editable.code !== "fixed") ? (
        <Button
          ref={changeRef}
          size="sm"
          variant="outline"
          className="self-start"
          autoFocus={back}
          onClick={onChange}
        >
          {x.t("details.change")}
        </Button>
      ) : null}
    </div>
  );
}

// Where a task's half-made edit is kept (`useKept`): its changes, as `layerPatch` gives them.
const editKey = (task: string) => `edit.${task}`;

// The start time it waits for, which is its add's, so a change moves every
// download added with it. Typed as a time of day, the next one is meant, or
// for one more than a day ahead, that time on the same day.
function StartTime({ t, focus }: { t: Task; focus: object | undefined }) {
  const x = useText();
  const run = useAct();
  const a = startTimeAction(t);
  const w = waitOf(t);
  if (a === undefined || w?._tag !== "held") return null;
  const at = (w.hold.params as { readonly at?: string } | undefined)?.at;
  const slot = slotOf(a, "startAt");
  if (at === undefined || slot === undefined) return null;
  const name = x.t("details.startTime");
  const send = (value: string | null) => void run(a, [{ at: slot.at, value }]);
  const on = new Date(at);
  const two = (n: number) => String(n).padStart(2, "0");
  const day =
    on.getTime() - Date.now() > 24 * 3_600_000
      ? `${on.getFullYear()}-${two(on.getMonth() + 1)}-${two(on.getDate())} `
      : "";
  return (
    <div className="flex items-baseline gap-3 py-1.5" data-slot="start-time">
      <dt className="w-36 shrink-0 text-muted-foreground">{name}</dt>
      <dd className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <SavedInput
            type="time"
            className="h-8 w-auto shrink-0"
            aria-label={name}
            focus={focus}
            shown={`${two(on.getHours())}:${two(on.getMinutes())}`}
            save={(typed) => {
              const next = typed === "" ? undefined : startTimeTyped(`${day}${typed}`);
              if (next !== undefined) send(next);
            }}
          />
          <span className="text-xs text-muted-foreground">{x.day(at)}</span>
          <Hinted
            hint={x.t("details.startNow")}
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                className="ms-auto shrink-0"
                aria-label={x.t("details.startNow")}
                onClick={(e) => {
                  send(null);
                  // The row goes with its time.
                  e.currentTarget
                    .closest("[data-slot=start-time]")
                    ?.nextElementSibling?.querySelector("input")
                    ?.focus();
                }}
              />
            }
          >
            <X aria-hidden />
          </Hinted>
        </span>
        <span className="block text-xs text-muted-foreground">{x.t("details.startTimeOfAll")}</span>
      </dd>
    </div>
  );
}

// The download's own speed limit, or a list's for the downloads under it,
// changed in place: it is no choice, so the editor below doesn't hold it.
// Empty, it shows the one it follows instead, and whose that is.  A download
// that ended takes none.
function SpeedLimit({ t, focus }: { t: Task; focus: object | undefined }) {
  const x = useText();
  const s = useStore();
  const [why, setWhy] = useState<Unsaved>();
  const { away } = useAway({ task: t.ref.id, row: "speedLimit" });
  const row = useRef<HTMLDivElement>(null);
  const whyId = useId();
  if (endStates.has(t.state._tag) && t.choicesReach !== "entries") return null;
  const own = t.spec.speedLimit;
  const follows = t.followsSpeedLimit;
  const from = own === undefined ? follows?.from : "own";
  const name = x.t("details.speedLimit");
  // What wasn't saved stays in the field, saying why under it, until the next change.  Once the
  // focus has left the field, a toast says it too: the press that left it may have closed the
  // pane, or the download have ended, which takes the field away.
  const set = (v: number | undefined) => {
    setWhy(undefined);
    void unsaved(
      s.edit([{ ref: t.ref, patch: { speedLimit: v ?? null }, revision: t.revision }]),
    ).then((no) => {
      setWhy(no);
      if (no && !row.current?.contains(document.activeElement)) away(no);
    });
  };
  return (
    <div ref={row} className="flex items-baseline gap-3 py-1.5">
      <dt className="w-36 shrink-0 text-muted-foreground">{name}</dt>
      <dd className="min-w-0 flex-1">
        <SpeedField
          value={own}
          placeholder={
            follows === undefined || from === "own"
              ? x.t(codeKey("value", "UnsetMeaning.no_limit"))
              : String(follows.limit / 1_000_000)
          }
          name={name}
          unsaved={why === undefined ? undefined : whyId}
          focus={focus}
          set={set}
        />
        {why === undefined ? null : <UnsavedLine why={why} id={whyId} />}
        {from === undefined ? null : (
          <span className="block text-xs text-muted-foreground">
            {from === "own"
              ? x.t("details.own", { reach: t.choicesReach })
              : x.t("details.speedLimitFrom", { from })}
          </span>
        )}
        {t.speedLimitLater === undefined ? null : (
          <span className="block text-xs text-muted-foreground">
            {x.t("details.speedLimitLater")}
          </span>
        )}
      </dd>
    </div>
  );
}

// "Change for this download…" in the pane: the download's own layer
// as a draft over what lies beneath it, each change's cost from `plan`, and
// Apply sending the difference as one edit.
function ChoicesEditor({
  t,
  frame,
  onDone,
  opened,
}: {
  t: WholeTask;
  frame: (body: ReactNode, foot?: PaneFoot) => ReactNode;
  onDone: () => void;
  /** The person opened it here, rather than came back to its half-made edit. */
  opened: boolean;
}) {
  const x = useText();
  const s = useStore();
  const { stands, away } = useAway({ task: t.ref.id });
  const tell = useTellReport();
  const unsavedText = useUnsavedText();
  const [problem, setProblem] = useState<ReactNode>();
  const layerName = useLayerName(s.profiles.find((r) => r.ref.key === t.readsProfile));
  const makeDefault = useMakeDefault(t.profileActions);
  // What can't change for this download any more isn't offered; a list's
  // entries not yet started still take it.
  const fixed = new Set(
    t.choicesReach === "entries"
      ? []
      : editorKeys.filter((k) => resolvedOf(t, k)?.editable?.code === "fixed"),
  );
  // The download's own values as they are now, with the person's changes
  // over them, so a change made elsewhere shows, and goes out only where the
  // person changed the same choice here; a key its profile took over isn't
  // its own.
  const [kept, setKept] = useKept<Draft | undefined>(editKey(t.ref.id), undefined);
  const base = Object.fromEntries(
    Object.entries(withoutAccepted(t.spec.choices ?? {})).filter(
      ([k]) => resolvedOf(t, k as Key)?.own,
    ),
  ) as Draft;
  // A change to a choice fixed since it was made is told and not sent, also
  // one with no row of its own, such as the subtitle tracks' that a pick of
  // languages clears.
  const changes = Object.entries(kept ?? {});
  const isLate = (k: string) =>
    t.choicesReach !== "entries" && resolvedOf(t, k as Key)?.editable?.code === "fixed";
  const late = changes.filter(([k]) => isLate(k));
  const draft = laidOver(base, Object.fromEntries(changes.filter(([k]) => !isLate(k)))) as Draft;
  const patch = layerPatch(base, draft);
  const setDraft = (d: Draft) => {
    const now = { ...Object.fromEntries(late), ...layerPatch(base, d) };
    setKept(Object.keys(now).length === 0 ? undefined : (now as Draft));
  };
  const changeCount = named(Object.keys(patch)).length;
  const change = { ref: t.ref, patch: { choices: patch }, revision: t.revision };
  const answer = usePlanWait(
    { of: { _tag: "edit", batch: [change] } } as never,
    t.revision,
    t.ref.id,
  );
  const resolved = answer.plan?.planned[0]?.choices as
    | Readonly<Record<string, Resolved>>
    | undefined;
  // Opened in place of the details, focus starts at its title, as a page's
  // does; come back to with its row, focus stays in the list.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (opened) title.current?.focus();
  }, [opened]);
  const costs = [
    ...new Set(
      Object.keys(patch).flatMap((k) => {
        const e = resolved?.[k]?.editable;
        return e ? [x.code("editable", e)] : [];
      }),
    ),
  ];
  return frame(
    <div className="flex flex-col gap-3 px-4 pb-4">
      <div>
        <h3 ref={title} tabIndex={-1} className="text-base font-semibold outline-none">
          {x.t("details.changeTitle")}
        </h3>
        <p className="text-xs text-muted-foreground">{x.t("details.profileStays")}</p>
        {named(late.map(([k]) => k)).map((k) => (
          <p key={k} className="text-xs text-muted-foreground">
            {x.joined([
              choiceNames(x, [k])[0]!,
              x.code("editable", resolvedOf(t, k as Key)!.editable!),
            ])}
          </p>
        ))}
      </div>
      <ChoiceEditor
        values={draft}
        onChange={setDraft}
        beneath={beneathFrom(answer, resolved, null, layerName)}
        downloads={t.choicesReach === "entries" ? "list" : undefined}
        perInput
        oneItem={t.choicesReach === "task"}
        profileKey={t.readsProfile}
        skip={fixed}
        applied={base}
        notes={Object.fromEntries(
          overriddenIn(t, resolved ?? t.resolved).map((k) => [
            k,
            x.t("question.overriddenByFormats"),
          ]),
        )}
        level={4}
        makeDefault={makeDefault}
        site={[...new Set((t.offer?.parts ?? []).flatMap((p) => (p.language ? [p.language] : [])))]}
      />
    </div>,
    {
      // The scope stays in sight while the editor scrolls.
      note: problem ? (
        <span role="alert" className="text-destructive">
          {problem}
        </span>
      ) : (
        x.joined([
          ...(changeCount ? [x.t("details.changes", { count: changeCount })] : []),
          x.t(codeKey("value", `ChoicesReach.${t.choicesReach}`)),
          ...costs,
        ])
      ),
      actions: (
        <>
          <Button variant="outline" onClick={onDone}>
            {x.t("common.cancel")}
          </Button>
          <Button
            disabled={changeCount === 0}
            // One not made says why under the change, which stays open, unless
            // a toast offers to make it all the same.
            onClick={() => {
              setProblem(undefined);
              // Another row picked meanwhile took this editor away: a toast says why then, and
              // its Show comes back to the change, unless Cancel let it go.
              const refused = (why: Unsaved) => {
                if (stands()) setProblem(unsavedText(why));
                else if (keptAt(editKey(t.ref.id)) !== undefined) away(why);
              };
              void s.edit([change as never]).then(
                (r) => {
                  const told = tell(r);
                  if (told === "made" || told === "offered") onDone();
                  else refused(told);
                },
                (e: unknown) => refused(unsavedBy(e)),
              );
            }}
          >
            {x.t("common.apply")}
          </Button>
        </>
      ),
    },
  );
}

// The formats the core picked for each part, once it looked the link up, and why.
function Formats({ t }: { t: WholeTask }) {
  const x = useText();
  const s = useStore();
  const list = useFormatsText();
  const formats = t.offer?.formats ?? [];
  const picked = (t.picks ?? []).flatMap((p) => {
    const f = !p.thumbnail && formats.find((g) => g.id === p.format);
    return f ? [f] : [];
  });
  if (!picked.length) return null;
  return (
    <div className="flex items-baseline gap-3 py-1.5">
      <dt className="w-36 shrink-0 text-muted-foreground">{x.t("details.formats")}</dt>
      <dd className="min-w-0 flex-1">
        <bdi className="block">{list(picked)}</bdi>
        <WhyPick
          picks={t.picks ?? []}
          formats={formats}
          choices={t.resolved}
          profile={s.profiles.find((r) => r.ref.key === t.readsProfile)}
        />
      </dd>
    </div>
  );
}

const stepColor: Record<string, string> = {
  done: "border-muted-foreground/50",
  running: "border-primary",
  failed: "border-destructive",
};

function Steps({ t }: { t: Task }) {
  const x = useText();
  return (
    <ol className="flex flex-col">
      {t.steps.map((s) => (
        <li key={s.id} className={cn("border-s-2 py-1.5 ps-3 text-sm", stepColor[s.state])}>
          <p className={cn(s.state === "planned" && "text-muted-foreground")}>{stepText(x.t, s)}</p>
          <p className="text-xs text-muted-foreground">
            {stepLine(x, s, t.state._tag === "failed" ? t.state.failure : undefined).map(
              (piece, i) => (
                <Fragment key={i}>
                  {i > 0 ? " · " : null}
                  <bdi>{piece}</bdi>
                </Fragment>
              ),
            )}
          </p>
          {s.state === "running" && s.kind === "pass" && s.progress?.total ? (
            <Bar
              ratio={Math.min(1, (s.progress.done ?? 0) / s.progress.total)}
              tone="running"
              label={stepText(x.t, s)}
            />
          ) : null}
          {s.attempt ? (
            <p className="text-xs text-muted-foreground">
              {x.t("details.attempt", {
                n: s.attempt.n,
                engine: x.name.engine(s.attempt.engine),
                signedIn: s.attempt.identity === "signed_in" ? "yes" : "no",
                route: s.attempt.route,
              })}
            </p>
          ) : null}
          {forItsSite(s.hold)
            ? x.tried(s.hold).map((line, i) => (
                <p key={i} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  <bdi>{line}</bdi>
                </p>
              ))
            : null}
        </li>
      ))}
    </ol>
  );
}

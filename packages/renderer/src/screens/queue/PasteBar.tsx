// Adding: the add bar on the queue (DESIGN.md, Components, the add bar's
// tiles). The box holds one link; a paste of one link (into the box,
// anywhere in the window, or by Paste) fills it and looks the link up at
// once, quietly: the window's add work (`addFlow.tsx`), which the bar shows
// and hands its pastes and presses, plans it with its options and sends the
// plan's Look up, so one add of it waits for its Download, and the card
// above the tiles shows what its look-up finds. A link typed or put in the
// box by the clipboard watch looks nothing up until a tile or Enter:
// pressed, the tile looks it up and then sends what it stands for, once the
// add offers it, even after the bar went.
// No tile waits (DESIGN.md, Screen rules): each works as soon as a link is
// in the box, on the core's reading of it (`plan`), and what the look-up
// finds later changes the tiles' titles and the line saying what Download
// will do, never which tiles there are or where. The tiles send the add's
// own actions (`accept`, `download_item`, `answer_paused`…), a list's How
// many through the add's Download's own slot, so the look-up's task is
// what starts. Under them, the profile's row picks the profile for this
// paste, and in the last row Just this once changes single choices
// (`QuickSettings.tsx`). Choose first… (Enter) opens the paste's question
// in the side pane, the app's chooser; Several links opens its composer.
// Words typed in place of a link are the core's to judge (`plan`): where it
// offers to search for them, Search takes the Download tile's place, its ▾
// picking the site. It, as Enter, looks the words up as a link is and opens
// what was found; nothing is asked of a site before.
// The box never holds a second link: several, however they came, are the side
// pane's, and links the clipboard watch found wait as one row under the box
// until the person opens them (`CopiedLinks`).
// A paste of several links looks them up as one paste, shown in the side
// pane, and stands in the bar as one row under the tiles. The paste is the
// core's: this device's look-up adds still waiting, so a reload, a second
// window or a Download from elsewhere shows the same.
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Clapperboard,
  ClipboardList,
  ClipboardPaste,
  Download,
  FileUp,
  Link as LinkIcon,
  ListChecks,
  ListVideo,
  type LucideIcon,
  Play,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { keysText } from "@/components/shortcut";
import { type Area, keysOf, useArea, useCommand } from "@/commands/dispatch";
import { Hinted } from "@/components/hint";
import { InPane, Pane } from "@/components/pane";
import { useHeld, usePressing } from "@/components/pressing";
import { SizeAsk } from "@/components/size-ask";
import { useLayerName } from "@/screens/choices/words";
import { type Draft } from "@/view/choices";
import { ChoiceEditor } from "@/screens/choices/ChoiceEditor";
import { SaveOffer } from "@/screens/choices/SaveOffer";
import { useMakeDefault } from "@/view/makeDefault";
import { usePastePane } from "@/screens/queue/pastePane";
import { tipControl } from "@/view/tipControl";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLanding } from "@/view/nav";
import { SeveralLinksPane } from "@/screens/queue/SeveralLinks";
import { readFiles, withFiles } from "@/view/several";
import {
  JustThisOnce,
  ProfilePicker,
  useShownProfile,
  withoutChanges,
} from "@/screens/queue/QuickSettings";
import { type Covers, ProfileWhy, useKeepFor, usePickFor } from "@/screens/queue/SiteProfile";
import { linesNow } from "@/view/links";
import { useForget } from "@/screens/signins/SiteProfiles";
import {
  type Add,
  type Plan,
  type PlanPayload,
  type Task,
  useNamedTasks,
  useSearches,
  useStore,
} from "@/store";
import { codeKey } from "@arroxy/client/text";
import { useText } from "@/i18n";
import { type PlanWait, usePlanWait, useWaited } from "@/view/plan";
import { usePasteChoices } from "@/view/pasteTasks";
import { beneathFrom } from "@/view/choices";
import { questionOf, titleOf } from "@/view/task";
import { startedAny } from "@/view/started";
import { linkStoppedOf } from "@/view/linkStopped";
import { TaskTitle } from "@/components/coded";
import {
  folderOf,
  marksCopy,
  linksOf,
  pasteActions,
  pasteChoices,
  pasteFigures,
  pasteFolders,
  pasteIsOne,
  pasteNotAdded,
  pasteMixed,
  pasteVaried,
  pasteNotes,
  pastePlans,
  pasteOffers,
  usePasteOptions,
} from "@/view/paste";
import type { Size } from "@/view/size";
import { useAct, useActionText } from "@/view/action";
import { useValueText } from "@/screens/choices/words";
import { profileUnused } from "@arroxy/client/file";
import { folderName, choiceNames } from "@/view/value";
import { activeProfileOf, downloadHint, profileNameOf } from "@/view/profile";
import {
  type LineId,
  type PasteSite,
  profileLine,
  profilePicked,
  shownProfileOf,
} from "@/view/siteProfile";
import { SaidLines } from "@/view/said";
import { useEdit } from "@/view/edit";
import { column } from "@/components/page";
import { cn } from "@/lib/utils";
import { isListRow, looksUp, type Verdict, VerdictNote } from "./PasteRow";
import { AddCard, missingOf } from "./AddCard";
import { CopiedLinks } from "./CopiedLinks";
import { DownloadTile, HowMany, PausedItem, RowTile, SearchOn } from "./AddTiles";
import { DownloadWith, useWithText, type With } from "./DownloadWith";
import {
  type AddFlow,
  type Code,
  downloadsOf,
  summed,
  summedSizes,
  paneOpen,
  useAddFlow,
  useAddFlowPane,
} from "./addFlow";
import { PastePane, PasteSummary, ReadingLinks } from "./PasteOfSeveral";
import { linksIn } from "@arroxy/client/links";
import { namesIn, type PastedName } from "@arroxy/client/pasted-names";
import { heldBy } from "@/view/names";

type Planned = Plan["planned"][number];
type InputPlan = NonNullable<Planned["input"]>;
type ListKind = NonNullable<InputPlan["list"]>["kind"];

/**
 * `onChoose`: opens these tasks in the side pane, at the one `at` when
 * given: the paste's, at their questions, or a copy in Downloads. `shown`: the task the side pane shows, if any.
 */
export function PasteBar({
  onChoose,
  shown,
}: {
  onChoose: (ids: ReadonlyArray<string>, at?: string) => void;
  shown?: string | undefined;
}) {
  const s = useStore();
  const x = useText();
  const searching = useSearches();
  // The bar's work is the window's (`AddFlowProvider`): the bar shows it and passes it presses.
  const work = useAddFlow();
  const flowNow = useRef(work);
  flowNow.current = work;
  // Nothing in the panel moves, goes or turns off while a button of it is pressed: what comes
  // meanwhile shows once the press is over.
  const [pressing, press] = usePressing();
  const flow = useDrawn(work, pressing);
  const { text, paste, rows, options, links, words, cardLink, looking, busy, said } = flow;
  const clear = pasteActions(paste, "clear");
  // Links read for long can be cleared too; not at once, as the button takes Paste's place, where a
  // second click may still land.
  const readLong = useWaited(flow.beingRead !== undefined, 1000);
  const ref = useRef<HTMLTextAreaElement>(null);
  const act = useAct();
  const actionText = useActionText();
  const side = usePastePane();
  useLanding("box", () => {
    // Several links' own box takes the focus as it is drawn; what it holds stays for its next opening.
    side.hide("several");
    ref.current?.focus();
  });
  useLanding("several", () => side.show("several"));
  // What the work left for the bar meanwhile: the side pane, focus, Choose first's tasks.
  useAddFlowPane(side, ref, onChoose, pressing);
  // A pasted link's Download in the pane waits while the bar's change is on its way, or refused.
  const { setWriting } = side;
  useEffect(() => {
    setWriting(!options.settled || !options.tasksShown, options.refused);
    return () => setWriting(false);
  }, [options.settled, options.tasksShown, options.refused, setWriting]);
  const { several, setSeveral } = flow;
  // A file of links dropped anywhere on the queue, while no pane is open beside it, opens the
  // composer with it; with a pane open its own box takes drops, or it takes none.
  const idle = side.shows === undefined && shown === undefined;
  // A small window leaves the box little room, as does any pane beside the queue.
  const small = useIsMobile();
  const narrow = small || !idle;
  const { show } = side;
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files") === true && !paneOpen()) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.files.length || paneOpen()) return;
      e.preventDefault();
      void readFiles([...e.dataTransfer.files], searching).then((read) => {
        flowNow.current.setSeveral((d) => withFiles(d, read));
        show("several");
      });
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [show, searching]);
  // What any paste into the bar held.  One with no text, as a clipboard shared
  // with another computer is until its text arrives, changes nothing and is
  // said in a toast, which the next paste takes away.
  const emptyTold = useRef<(() => void) | undefined>(undefined);
  const forgetEmpty = () => {
    emptyTold.current?.();
    emptyTold.current = undefined;
  };
  const pasted = async (got: string) => {
    forgetEmpty();
    if (got.trim() === "") emptyTold.current = s.toast({ key: "add.clipboardEmpty" });
    else await flow.take(got);
  };
  const pastedNow = useRef(pasted);
  pastedNow.current = pasted;
  // A paste anywhere in the window that no other field takes is the bar's.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      if (e.defaultPrevented) return;
      void pastedNow.current(e.clipboardData?.getData("text") ?? "");
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);
  // What the desktop app's clipboard watch offered is taken once no look-up
  // runs, and never looked up. One link put in the box says so in a toast,
  // whose Undo puts the box back as it was; it goes once the text changes, a
  // look-up starts or the bar goes. Offered while another screen showed, the
  // links waited in the store.
  const offered = s.copied;
  const taken = useRef<ReadonlyArray<string> | undefined>(undefined);
  const undoable = useRef<{
    readonly before: string;
    readonly after: string;
    readonly withdraw: () => void;
  }>(undefined);
  useEffect(() => {
    const u = undoable.current;
    // `before`: Strict Mode's second run of this effect, in the render before the copy went in.
    if (!u || ((text === u.after || text === u.before) && !looking)) return;
    u.withdraw();
    undoable.current = undefined;
  }, [text, looking]);
  // Nor once the box it would put back is gone; Strict Mode's trial unmount
  // mounts the bar again before the check.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) undoable.current?.withdraw();
      });
    };
  }, []);
  useEffect(() => {
    // A mount's effects run twice in development, before the store drops the offer.
    if (!offered.length || looking || pressing || taken.current === offered) return;
    taken.current = offered;
    s.takeCopied();
    const put = flowNow.current.offer(offered);
    // Waiting in the row under the box, whose Open and ✕ say the rest: an earlier one the box
    // was given may have joined them, with nothing left to undo.
    if (put === undefined) {
      if (undoable.current && flowNow.current.now().text !== undoable.current.after) {
        undoable.current.withdraw();
        undoable.current = undefined;
      }
      return;
    }
    const { before, after } = put;
    // An older copy's Undo would put back a box that is gone.
    undoable.current?.withdraw();
    undoable.current = {
      before,
      after,
      withdraw: s.toast({
        key: "toast.copiedAdded",
        undo: () => {
          const now = flowNow.current.now();
          if (now.text === after && !now.looking) flowNow.current.setText(before);
        },
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `s` changes each render; only an offer, or a look-up's or a press's end matters
  }, [offered, looking, pressing]);
  // The clipboard as Paste reads it; where the page may not read it, the
  // box takes focus and a toast names the keys that paste.
  const pasteClipboard = async () => {
    let got: string;
    try {
      got = await navigator.clipboard.readText();
    } catch {
      ref.current?.focus();
      return s.toast({ key: "add.pasteKeys", values: { keys: keysText("Mod+V") } });
    }
    await pasted(got);
  };
  const typed = text.trim().length > 0;
  // The panel's keys (Cmd+Enter downloads) work anywhere in the add box, the link box included.
  const box = useArea<HTMLDivElement>("paste");
  // The profile the bar names, the paste's own pick or one held for the
  // next look-up; else none, and each link gets its site's or the device's.
  // A pick taken back is gone from the press on (`goBack`), though its links name it until the
  // core has taken it back; a write that never got there (`lost`) leaves it picked.
  const [backAt, setBackAt] = useState<{ readonly lost: number }>();
  const wentBack = backAt?.lost === options.lost;
  const named = wentBack ? undefined : options.named;
  // Something typed over the paste, so what the bar says is of that.
  const over = links.length > 0 || words !== undefined;
  // What the core says the typed links or words, else the paste's, else the options
  // alone, would make with these options and this profile. The last answer
  // stands while the next is on its way, so an edit never flashes the bar
  // empty.
  const typedNow = links.length ? links : words === undefined ? flow.awaitedLinks : [words];
  // A search the box stands for, whose words the core says where else they can go.
  const oneInput = flow.mine ? paste[0]?.spec.inputs[0] : undefined;
  const shownLinks = typedNow
    ? typedNow.map((url) => ({ _tag: "link" as const, url }))
    : searching && oneInput?._tag === "search"
      ? [oneInput]
      : // Planned once all its rows have come: the core plans the whole paste each time.
        rows.length && flow.known
        ? rows.map((t) => t.input)
        : cardLink === undefined
          ? []
          : [{ _tag: "link" as const, url: linksIn(cardLink)[0] ?? cardLink }];
  // Before any link, only while something shows what the options give: a change of them, the
  // picker, or every choice in the side pane. With links there is a plan anyway, so opening the
  // picker or Just this once draws neither the bar nor its links again; it is remembered, for
  // links that go while it is open.
  const [picker, setPicker] = useState(false);
  const pickerOpen = useRef(false);
  const planned =
    shownLinks.length > 0 ||
    Object.keys(options.values).length > 0 ||
    named !== undefined ||
    picker ||
    pickerOpen.current ||
    side.shows === "choices";
  const answered = usePlanWait(
    planned
      ? ({
          of: {
            _tag: "add",
            inputs: shownLinks,
            choices: options.values,
            ...(named === undefined ? {} : { profile: named as never }),
          },
          // A paste of thousands comes to a handful of plans.
          ...(shownLinks.length > 1 ? { alike: true } : {}),
        } as PlanPayload)
      : undefined,
    // Planned again when a line of the list changes, the device's own profile
    // among them, when a layer it reads does (Make this your
    // default writes your defaults, an update to a profile its own, and
    // either one changes the offers and Changed from), and when the
    // paste's rows do, which a link may lead to.
    JSON.stringify([
      linesNow(s),
      s.prefs.searchOn ?? null,
      s.profiles.map((q) => q.revision),
      s.defaults.revision,
      flow.known ? rows.map((t) => t.ref.id) : [],
      // And when a task joins Downloads or ends, which may change what a
      // link's verdict says, once all are read.
      flow.known && !s.downloadsComing
        ? s.tasks.flatMap((t) =>
            t.state._tag === "queued" || t.state._tag === "active" ? [t.ref.id] : [],
          )
        : [],
    ]),
    true,
  );
  const answer = useHeld(answered, pressing);
  const plans = answer.plan?.planned ?? [];
  const line = profileLine(plans, over ? [] : rows);
  const edit = useEdit();
  const keepFor = useKeepFor();
  const pickAgain = usePickFor(
    [...paste.map((a) => a.ref.key), ...links, words ?? ""].join(" "),
    options.profile,
  );
  // Forgetting offers the core's Undo, as Sites does.
  const forget = useForget();
  // Its links' own picks go with the paste's, which leaves them alone.
  const takeBack = () => {
    const own = over ? [] : rows.filter(profilePicked);
    if (own.length)
      void edit(own.map((t) => ({ ref: t.ref, patch: { inheritProfile: true } }) as never)).then(
        (report) => report === undefined && setBackAt(undefined),
      );
    if (named !== undefined) options.back();
  };
  const goBack = () => {
    setBackAt({ lost: options.lost });
    takeBack();
  };
  const isBack = options.named === undefined && !(line.kind === "one" && line.from === "download");
  useEffect(() => {
    if (isBack && backAt) setBackAt(undefined);
  }, [isBack, backAt]);
  const lineProfile = useShownProfile(line);
  const heardPicker = (open: boolean) => {
    pickerOpen.current = open;
    setPicker(open && !linked);
  };
  const siteProfile = {
    line,
    named,
    wentBack,
    // One pasted page whose media is embedded from another site, while the
    // line is about the paste, not what is typed over it.
    embeddedFrom: !over && rows.length === 1 ? rows[0]!.summary?.embeddedFrom : undefined,
    onPick: (profile: string) => {
      setBackAt(undefined);
      options.profile(profile);
    },
    onBack: goBack,
    onKeep: (id: LineId) =>
      line.kind === "one" &&
      line.profile !== undefined &&
      void keepFor(id, line.profile, { back: takeBack, pick: pickAgain }),
    onSite: (q: PasteSite, profile: string | null) =>
      profile === null
        ? void forget([{ key: q.key, host: x.name.site(q.key) }])
        : void edit([{ ref: { _tag: "site", site: q.key }, patch: { profile } } as never]),
  };
  // What the line reads the profile's values and the save offers from: the
  // links' plans where there are links, else the options' own, as for words
  // alone no search was made of yet.
  const linked =
    shownLinks.length > 0 &&
    !(plans.length > 0 && plans.every((p) => p.input?.ignored?.code === "not_a_link"));
  const offers = pasteOffers(plans);
  const lined = linked ? pastePlans(plans)[0] : plans[0];
  const saves = (linked ? offers.plan?.actions : plans[0]?.actions) ?? [];
  // How many downloads one Download starts, as the core counts them: a list's link starts many.
  const starts = downloadsOf(pasteActions(paste, "accept").map((a) => a.action));
  // What the choices reach: the downloads one Download starts, else one; a list's uncounted.
  const reach = Math.max(starts ?? (rows.length || links.length), 1);
  const of = starts === undefined && rows.some(isListRow) ? "list" : "downloads";
  // What the profile's tile and All choices… reach: the links typed, while
  // they are what the plan is of, else the paste's downloads; a list's link
  // uncounted.
  const covers: Covers = links.length
    ? plans.some((p) => p.input?.names === "list")
      ? "list"
      : links.length
    : of === "list"
      ? "list"
      : reach;
  // Each link is one item, as its look-up said, or before it the link itself: a choice about a
  // list's entries then does nothing, and has no row.
  const oneItem = over
    ? plans.length > 0 && plans.every((p) => p.input?.names === "item")
    : rows.length > 0 && rows.every((t) => t.choicesReach === "task");
  // Where the files go, each folder once: a link's from what its task resolved once the look-up
  // has told its library type, which the plan of the bare link can't know; else its plan's. The
  // plans stand in the rows' places but for links typed or awaited, of which some may have no row.
  const valueText = useValueText();
  const placed = !over && !flow.awaitedLinks;
  const taskOf = new Map(placed ? plans.map((q, i) => [q, rows[i]] as const) : []);
  const choicesOf = usePasteChoices(rows);
  const folders = pasteFolders(plans, (q) => folderOf(taskOf.get(q)), {
    short: (v) => valueText.bare("folder", v as never),
    full: (v) => v,
  }).length;
  const wordy = text.trim() !== "" && !linksIn(text).length;
  return (
    <AddFrame
      root={{ ...box, ...press }}
      icon={wordy && searching ? Search : LinkIcon}
      field={
        <LinkField
          ref={ref}
          // Typed in, never held.
          value={work.text}
          // What the user types leaves the last look-up behind, and what it left out with it.
          onChange={(e) => {
            flow.type(e.target.value, e.target.selectionEnd);
          }}
          onPaste={(e) => {
            const got = e.clipboardData.getData("text");
            // Words pasted among words go where the caret is, as in any box.
            const amongWords = words !== undefined || flow.text === "";
            const listed = searching && namesIn(got).length > 1;
            if (amongWords && got.trim() !== "" && !linksIn(got).length && !listed)
              return forgetEmpty();
            e.preventDefault();
            void pasted(got);
          }}
          wraps={wordy ? "words" : "anywhere"}
          onKeyDown={(e) => {
            // Enter alone is Choose first, as the panel's tile says, or with an empty box the
            // copied links' Open; Shift+Enter after a link starts the next one, in Several links.
            if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.nativeEvent.isComposing) return;
            if (e.shiftKey) {
              if (!links.length || looking) return;
              e.preventDefault();
              return flow.nextLink(e.currentTarget.selectionEnd);
            }
            e.preventDefault();
            if (typed) window.dispatchEvent(new Event(CHOOSE));
            else flow.openCopied();
          }}
          readOnly={work.looking && !work.mine}
          rows={1}
          placeholder={boxHint(x, searching, narrow)}
        />
      }
      trailing={
        typed || clear.length || readLong ? (
          <Hinted
            hint={x.t(flow.clearsPaste ? "add.clearPaste" : "add.clearBox")}
            render={
              <Button
                size="icon"
                variant="ghost"
                aria-label={x.t(flow.clearsPaste ? "add.clearPaste" : "add.clearBox")}
                disabled={busy}
                onClick={() => {
                  flow.clear();
                  ref.current?.focus();
                }}
              />
            }
          >
            <X aria-hidden />
          </Hinted>
        ) : (
          <PasteButton
            // While copied links wait, their Open is the filled one.
            main={!flow.copied.length}
            disabled={looking}
            onClick={() => void pasteClipboard()}
          />
        )
      }
    >
      {said ? (
        <div role="status" className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{x.t(said.key, said.values ?? {})}</p>
            {said.lines?.length ? (
              <div className="text-muted-foreground">
                <SaidLines lines={said.lines} />
              </div>
            ) : null}
            {said.actions?.length ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {said.actions.map((a) => (
                  <Button key={a.code} size="xs" variant="outline" onClick={() => void act(a)}>
                    {actionText(a)}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={x.t("common.dismiss")}
            onClick={() => {
              flow.dismissSaid();
              ref.current?.focus();
            }}
          >
            <X aria-hidden />
          </Button>
        </div>
      ) : null}
      {flow.copied.length ? (
        <CopiedLinks
          links={flow.copied}
          main={!typed && !paste.length}
          disabled={busy || looking}
          onOpen={flow.openCopied}
          onDrop={() => {
            flow.dropCopied();
            ref.current?.focus();
          }}
        />
      ) : null}
      <Panel
        flow={flow}
        answer={answer}
        box={box}
        field={ref}
        onChoose={onChoose}
        onSeveral={() => {
          if (flow.copied.length) flow.copiedToSeveral();
          else side.show(side.shows === "several" ? undefined : "several");
        }}
        onEdit={flow.editPaste}
        onElsewhere={flow.namesElsewhere}
        shown={shown}
        choicesOf={choicesOf}
        profileTile={
          <ProfilePicker tile profile={siteProfile} downloads={covers} onOpenChange={heardPicker} />
        }
        justThisOnce={
          <JustThisOnce
            look="tile"
            saving={options.saving}
            values={options.values as Draft}
            onChange={options.change}
            // A looked-up link's task knows its library type, which the plan of the bare link can't.
            resolved={(!over && rows[0] && choicesOf(rows[0])) || lined?.choices}
            planned={lined?.choices}
            varied={pasteVaried(plans, (q) => {
              const t = taskOf.get(q);
              return t && choicesOf(t);
            })}
            folders={folders}
            saves={saves}
            downloads={covers}
            oneItem={oneItem}
            each={line.kind === "perSite"}
            profile={lineProfile}
            onAllChoices={() => side.show("choices")}
            onOpenChange={heardPicker}
          />
        }
        profileWhy={
          <ProfileWhy
            line={line}
            onKeep={siteProfile.onKeep}
            onBack={siteProfile.onBack}
            embeddedFrom={siteProfile.embeddedFrom}
          />
        }
      />
      {side.shows === "choices" && side.slot ? (
        <InPane slot={side.slot} form={side.form}>
          <PasteChoices
            answer={answer}
            linked={linked}
            options={options}
            paste={paste}
            rows={rows}
            one={
              paste.length === 1 && paste[0]!.spec.inputs.length === 1 && rows.length === 1
                ? rows[0]
                : undefined
            }
            covers={covers}
            oneItem={oneItem}
            onClose={() => side.hide("choices")}
          />
        </InPane>
      ) : null}
      {side.shows === "several" && side.slot ? (
        <InPane slot={side.slot} form={side.form}>
          <SeveralLinksPane
            draft={several}
            setDraft={setSeveral}
            waiting={paste.reduce((n, a) => n + a.spec.inputs.length, flow.comingLinks)}
            waitingNames={heldBy(paste).names > 0}
            looking={looking}
            caret={flow.caret}
            onCaret={flow.caretTaken}
            onLookUp={(ticked, names) => {
              // The composer closes at once, so one opened meanwhile starts empty.
              side.hide("several");
              return flow.lookUpSeveral(ticked, names);
            }}
            onClose={() => side.hide("several")}
            show={(task) => onChoose([task], task)}
          />
        </InPane>
      ) : null}
    </AddFrame>
  );
}

/** The box's Enter, which the panel takes as Choose first. */
const CHOOSE = "arroxy-add-choose";

/**
 * The bar's frame: the link field with what ends it, then what the bar
 * shows under it (`children`), in the one card the queue shows above its
 * list. The demonstration on first start's last screen draws this same frame.
 */
export function AddFrame({
  root,
  icon: Icon = LinkIcon,
  field,
  trailing,
  children,
}: {
  root?: React.ComponentProps<"div">;
  /** What the box holds or takes: a link, unless words stand in it. */
  icon?: LucideIcon;
  field: ReactNode;
  trailing: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div {...root} data-add-bar className={cn("shrink-0 border-b py-2", column)}>
      {/* A container, so where the bar is narrow its tiles stack. */}
      <div
        data-ground="stage"
        className="@container/paste flex flex-col gap-2 rounded-[10px] border bg-card p-2"
      >
        {/* The frame is the whole box's, so its icon and its button lie in the field. */}
        <div
          data-link-field
          className="group/link flex min-h-11 items-start gap-2 rounded-md border border-field bg-background p-[5px] ps-2.5 transition-[border-color,box-shadow] duration-150 has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-ring/30"
        >
          <Icon
            className="mt-[calc(0.625rem*var(--text-scale,1)-0.125rem)] size-4 shrink-0 text-muted-foreground group-has-[textarea:placeholder-shown]/link:text-primary"
            aria-hidden
          />
          {field}
          {/* As tall as the first line, so what ends it is in that line's middle at any text size. */}
          <div className="flex h-[calc(1.25rem*var(--text-scale,1)+0.75rem)] min-h-8 shrink-0 items-center gap-2">
            {trailing}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

/** What the empty box says it takes: a link, or, where the core searches, words too. */
export const boxHint = (x: ReturnType<typeof useText>, searching: boolean, narrow: boolean) =>
  searching
    ? x.t(narrow ? "add.placeholderNarrow" : "add.placeholder")
    : x.t(narrow ? "add.links.placeholderNarrow" : "add.links.placeholder");

/**
 * The bar's box for links: it grows with them to three lines,
 * then scrolls.
 */
export function LinkField({
  ref,
  wraps = "anywhere",
  ...props
}: React.ComponentProps<typeof Textarea> & {
  ref?: RefObject<HTMLTextAreaElement | null>;
  /** Where a line breaks: a link fills it, `words` keep whole. */
  wraps?: "anywhere" | "words";
}) {
  const x = useText();
  const searching = useSearches();
  return (
    <Textarea
      ref={ref}
      aria-label={x.t(searching ? "add.label" : "add.links.label")}
      dir="auto"
      className={cn(
        "max-h-[calc(3lh+0.75rem)] min-h-0 resize-none rounded-none border-0 bg-transparent px-0 py-1.5 text-md leading-[calc(4/3)] placeholder:break-normal placeholder:text-foreground shadow-none placeholder:indent-0.5 focus-visible:ring-0 dark:bg-transparent",
        wraps === "words" ? "wrap-anywhere" : "break-all",
      )}
      {...props}
    />
  );
}

/**
 * The bar's Paste button, which reads the clipboard. It takes ✕'s place, so the second click of
 * a double-click there pastes nothing. `main`: it is the bar's filled button, as nothing else waits
 * for a press.
 */
export function PasteButton({
  main,
  disabled,
  onClick,
}: {
  main: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const x = useText();
  return (
    <Hinted
      hint={x.t("add.pasteHint")}
      keys="Mod+V"
      render={
        <Button
          variant={main ? "default" : "outline"}
          className="px-4.5"
          disabled={disabled}
          onClick={(e) => {
            if (e.detail < 2) onClick();
          }}
        />
      }
    >
      <ClipboardPaste aria-hidden />
      <span className="@max-md/paste:sr-only">{x.t("add.paste")}</span>
    </Hinted>
  );
}

/**
 * The download tiles, which share the bar's width, in a column where even two
 * don't fit, and the profile's row under them at every width, so nothing moves
 * as a link brings a second tile. With no tiles (`null`), the profile's alone.
 * It keeps its place in the tree with tiles or without, so a popover opened
 * from it stays open as the tiles come or go, as when a look-up ends.
 */
export function TilesRow({
  tiles,
  profile,
}: {
  tiles: ReactElement | ReadonlyArray<ReactElement> | null;
  profile: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      {tiles === null ? null : (
        <div className="flex min-w-0 flex-col gap-2 @sm/paste:flex-row">{tiles}</div>
      )}
      <div className="flex min-w-0 flex-col">{profile}</div>
    </div>
  );
}

/**
 * What pressing Download does that neither the tiles nor the card say, never only in a hint. With
 * nothing to say it takes no room but stays, since a screen reader may miss a status that comes
 * with its words.
 */
function DoesLine({ children }: { children: ReactNode }) {
  return (
    <p className={children ? "px-1 text-xs text-muted-foreground" : "sr-only"} role="status">
      {children}
    </p>
  );
}

/**
 * The bar's last row: the row tiles, which share its width whatever the box
 * holds, the first two evenly, so none moves as a link gives one a menu; and
 * at its end Just this once (`once`), the widest, as it shows what it changes.
 */
export function AddFoot({ children, once }: { children: ReactNode; once: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 @lg/paste:flex-row">
      <div className="grid min-w-0 flex-1 gap-2 @[20rem]/paste:grid-cols-2">{children}</div>
      <div className="flex shrink-0 flex-col @lg/paste:w-54 @2xl/paste:w-64 @3xl/paste:w-80">
        {once}
      </div>
    </div>
  );
}

// What the panel draws of the add work; the rest are its verbs, which act on what is there now.
const DRAWN = [
  "text",
  "paste",
  "rows",
  "known",
  "reading",
  "mine",
  "links",
  "words",
  "copied",
  "cardLink",
  "awaitedLinks",
  "beingRead",
  "looking",
  "busy",
  "sending",
  "said",
  "sizing",
  "repeat",
  "clearsPaste",
  "can",
] as const satisfies ReadonlyArray<keyof AddFlow>;

/**
 * The add work as the panel draws it: `now`, but while `pressing`, once what is in the panel is
 * no longer what it was as the press began, that. A newer word on the same things, such as how
 * far a look-up is, still shows, so an action pressed is the newest.
 */
function useDrawn(now: AddFlow, pressing: boolean): AddFlow {
  const holds = JSON.stringify([
    now.text,
    now.cardLink,
    now.mine,
    now.known,
    now.busy,
    now.said?.key,
    now.copied,
    now.sizing !== undefined,
    now.repeat !== undefined,
    now.paste.map((a) => [a.ref.key, a.actions.map((b) => b.code)]),
    now.rows.map((t) => [t.ref.id, t.state._tag, looksUp(t), t.summary?.list?.total]),
  ]);
  const was = useHeld({ now, holds }, pressing);
  if (was.holds === holds) return now;
  return {
    ...now,
    ...Object.fromEntries(DRAWN.map((k) => [k, was.now[k]])),
    dismissSaid: was.now.dismissSaid,
    press: (pr) => now.press(pr, was.now),
    sendPaste: (code) => now.sendPaste(code, was.now),
  };
}

type PausedCode =
  | "answer_paused"
  | "download_item_paused"
  | "download_one_paused"
  | "download_again_paused";
/** What the tiles are for: what the box's link is, as its look-up found it or as the link says. */
type Kind = "none" | "words" | "pending" | "item" | "list" | "both" | "unsaid";

function Panel({
  flow,
  answer,
  box,
  field,
  onChoose,
  onSeveral,
  onEdit,
  onElsewhere,
  shown,
  choicesOf,
  profileTile,
  justThisOnce,
  profileWhy,
}: {
  /** The window's add work, as the panel draws it (`useDrawn`). */
  flow: AddFlow;
  /** What the core says the typed link, else the paste's, would make. */
  answer: PlanWait;
  /** The add box, where the panel's keys work. */
  box: Area;
  /** The link box itself. */
  field: RefObject<HTMLTextAreaElement | null>;
  /** Opens these tasks' questions in the side pane. */
  onChoose: (ids: ReadonlyArray<string>, at?: string) => void;
  /** Opens Several links, with the copied links waiting. */
  onSeveral: () => void;
  /** Opens Several links with the paste's links. */
  onEdit: () => void;
  onElsewhere: (names: ReadonlyArray<PastedName>) => void;
  /** The task the side pane shows, if any. */
  shown: string | undefined;
  /** What a link of the paste resolved, once read (`usePasteChoices`). */
  choicesOf: ReturnType<typeof usePasteChoices>;
  /** The profile's row, under the download tiles. */
  profileTile: ReactNode;
  /** Just this once, in the last row. */
  justThisOnce: ReactNode;
  /** Why the links get the profile it shows, under both. */
  profileWhy: ReactNode;
}) {
  const { links, words, copied, mine, paste, rows, reading, options, looking, busy, cardLink } =
    flow;
  const s = useStore();
  const x = useText();
  const act = useAct();
  const side = usePastePane();
  const { plan } = answer;
  const plans = plan?.planned ?? [];
  // Under each option an add of the paste holds another value of, which
  // links that is and its value.
  const notes = pasteNotes(x, options.differs, rows, (key) => profileNameOf(x.t, s.profiles, key));
  const several = paste.length > 0 && !pasteIsOne(paste);
  // The links being read, from the press on; then the paste's own while it has no row and no
  // card says so. A few are read before the line would show.
  const readNow = flow.beingRead ?? (reading && !mine && !several ? linksOf(paste) : undefined);
  const readLong = useWaited(readNow !== undefined, 300);
  const readSpin = useWaited(readNow !== undefined, 1000);
  // The paste's one link, while the box stands for it.
  const t = mine && rows.length === 1 ? rows[0] : undefined;
  const offered = (code: string) => mine && pasteActions(paste, code).length > 0;
  const toList = mine ? pasteActions(paste, "choose_list")[0]?.action : undefined;
  const actionText = useActionText();
  // What the box's link names before its look-up says, as `plan` reads it: none while the
  // answer standing is still the previous link's.
  const first = plans[0]?.input;
  const current = links.length === 1 ? links[0] : (words ?? linksIn(cardLink ?? "")[0]);
  const ip =
    first === undefined
      ? undefined
      : t
        ? isOf(first, t) || first.input._tag === "search"
          ? first
          : undefined
        : first.input._tag === "link" && first.input.url === current
          ? first
          : undefined;
  const found = t !== undefined && !looksUp(t);
  // Words the core offers to search for. Until it has judged them, as it last judged what was
  // typed, so no letter swaps the tile and back; Search works at once, as Download does on a
  // link, and asks the core first.
  const searching = useSearches();
  const judged = useRef(true);
  if (words === undefined) judged.current = true;
  else if (ip) judged.current = ip.actions.some((a) => a.code === "search");
  const searches = searching && words !== undefined && judged.current;
  // The searches the core has, as it last said, so Search's title holds while words are typed.
  const offers = useRef<InputPlan["searches"]>(undefined);
  if (ip?.searches) offers.current = ip.searches;
  const searchName = offers.current?.find((q) => q.key === (ip?.on ?? s.prefs.searchOn))?.name;
  // A link straight to a file, which is neither an item of a site nor a list, and reads no profile
  // made for those.
  const isFile = found && t.summary?.sort !== undefined;
  const kind: Kind =
    !mine && links.length === 0 && cardLink === undefined
      ? searches
        ? "words"
        : "none"
      : ip?.names === "unsaid" && !isFile
        ? "unsaid"
        : offered("download_item")
          ? "both"
          : found
            ? isListRow(t)
              ? "list"
              : "item"
            : ip?.names === "both" || ip?.names === "list" || ip?.names === "item"
              ? (ip.names as "both" | "list" | "item")
              : "pending";
  const listKind: ListKind | undefined = t?.summary?.list?.kind ?? ip?.list?.kind;
  const word = t?.summary?.list?.entryWord ?? ip?.list?.entryWord ?? "videos";
  const total = t?.summary?.list?.total;
  // What the core says a new add of the card's link would repeat, from the plan of that link:
  // the paste's while the answer is for its link, not one kept from before.
  const verdict = ip?.verdict && (t === undefined || isOf(ip, t)) ? ip.verdict : undefined;
  // A verdict's Show opens the copy in Downloads in the details.
  const show = (task: string) => onChoose([task], task);
  const missing = missingOf(t);
  // The unfinished download of the same file this link lets go on: the look-up's word, and
  // before it, or where it fails, that this very link of that download stopped working.
  const continuesId =
    t?.continues ?? (verdict?._tag === "continues" ? (verdict.task as string) : undefined);
  const target = useNamedTasks({ ids: continuesId === undefined ? [] : [continuesId] }).tasks[0];
  // Only while that download still waits for a new link: the look-up's word may be older.  The
  // look-up's Download goes on with it; without one, that download takes the link itself.
  const waits = target && linkStoppedOf(target);
  const takes = t?.continues === undefined ? waits?.takes : undefined;
  const goesOn = waits !== undefined && (t?.continues !== undefined || takes !== undefined);
  // What the Download keeps of a list: the core's count of its accept, else the load limit.
  const accepts = pasteActions(paste, "accept");
  const takesNow = mine ? summed(accepts.map((a) => a.action)) : undefined;
  const kept = takesNow?.count;
  // How many of a list it keeps, as the core says once the box stands for its paste: the load
  // limit unless a how many is set; "all" when it keeps every entry; unknown before.
  const keeps = mine ? pasteFigures(paste)?.keeps : undefined;
  const limit: number | "all" | undefined =
    keeps !== undefined ? keeps : mine && pasteFigures(paste) ? "all" : undefined;
  // The profile the paste's links get, as the core planned them.
  const p = activeProfileOf(
    s.profiles,
    shownProfileOf(answer.plan?.planned) ?? s.prefs.activeProfile,
  );

  // The size question: each add it asked about with the size the person saw, shown counted
  // together, and the how many it was asked under. A yes reaches those adds only, each echoing
  // its own size, so the core takes an add only while it is no bigger; one pasted since goes
  // without a yes, and the core skips it with its size, as one grown past it, for the window to
  // ask about.
  const { sizing } = flow;
  // The ask hands focus back to the Download it stood in for, or to the link box.
  const download = useRef<HTMLButtonElement>(null);
  // The question asked first by Choose first on a video in a list: its formats or the list's.
  const [which, setWhich] = useState(false);
  // The paste's links that can still ask: not the failed.
  const asking = rows.filter((r) => r.state._tag !== "failed").map((r) => r.ref.id);
  const { press, can } = flow;

  // A link whose look-up failed has nothing to download: its card says why.
  const failed = t?.state._tag === "failed";
  // Choose first works on links typed, on a link being looked up or whose paste is on its way,
  // and on the paste while a link of it can ask. A press before the window has read the paste's
  // links waits for them, so the tile stays enabled, keeping its focus.
  // Not on one that goes on with a download, which keeps the folder and name that one has.
  const choosable =
    !goesOn &&
    (mine
      ? (!flow.known && !failed) || asking.length > 0
      : links.length > 0 || searches || cardLink !== undefined);
  const chooseNow = () =>
    words !== undefined && !searches
      ? undefined
      : kind === "both" && (!mine || offered("choose_item") || offered("keep_list"))
        ? setWhich(true)
        : press({ choose: "one" });
  // Enter in the box.
  useEffect(() => {
    const on = () => chooseNow();
    window.addEventListener(CHOOSE, on);
    return () => window.removeEventListener(CHOOSE, on);
  });
  // A link whose add repeats a video, where the core offers Download again: that, which makes
  // another copy unasked. Before its look-up, as the plan of a link naming the video offers it;
  // pressed, it waits for the look-up's own. Of a link naming both, it is This video's tile's.
  const againOffered = mine
    ? offered("download_again")
    : (kind === "item" || kind === "both") &&
      (ip?.actions ?? []).some((a) => a.code === "download_again");
  const again = againOffered && kind !== "both";
  const videoAgain = againOffered && kind === "both";
  const inDownloads = verdict?._tag === "in_downloads";
  // A link that doesn't say whether it is an item or a list, found to be an item the core offers
  // Download again for: either of its tiles is that.
  const itemAgain = kind === "unsaid" && again && found && !isListRow(t);
  const [mainCode, pausedPress]: readonly [Code, PausedCode] =
    !goesOn && again && (kind !== "unsaid" || itemAgain)
      ? ["download_again", "download_again_paused"]
      : !goesOn && kind === "unsaid"
        ? ["download_one", "download_one_paused"]
        : ["accept", "answer_paused"];
  const giving = useRef(false);
  const pressMain = () => {
    if (searches) return flow.search(words);
    const at = takes?.slots?.find((k) => k.need === "link")?.at;
    const link = cardLink ?? links[0];
    if (takes === undefined || at === undefined || link === undefined)
      return press({ code: mainCode });
    if (giving.current) return;
    giving.current = true;
    void act(takes, [{ at, value: link }]).then((r) => {
      giving.current = false;
      if (!startedAny(r)) return;
      flow.clear();
      box.ref.current?.querySelector("textarea")?.focus();
      s.toast({ key: "add.continuing" });
    });
  };
  useCommand("add.now", pressMain, {
    area: box,
    enabled: () =>
      takes !== undefined ||
      searches ||
      can(mainCode) ||
      (kind === "none" && copied.length > 0 && !busy && !looking),
  });
  useCommand("add.choose", chooseNow, {
    area: box,
    enabled: () =>
      !busy && (choosable || (!mine && several && links.length === 0 && words === undefined)),
  });
  useCommand("add.paused", () => press({ code: pausedPress }), {
    area: box,
    enabled: () => !goesOn && can(pausedPress),
  });

  // What the tile that opens the choices says: what the link holds, once that is known. Its place,
  // width and press are the same for any link.
  const chooseWords =
    kind === "list"
      ? x.t("add.bar.chooseFrom", { word })
      : kind === "item" && !isFile && word !== "posts"
        ? x.t("add.bar.chooseFormats")
        : x.t("add.bar.chooseFirst");
  // The words of the list, its tile and its how many.
  const theList = x.t("add.bar.theList", { kind: listKind ?? "playlist" });
  const listed = pasteFigures(paste)?.lists.find((l) => l.task === t?.ref.id);
  // Until its first page is listed no one knows which entries Download keeps, so it is told as
  // before the look-up answered, never as a count that turns into "the first" a moment later.
  // One video chosen from the list's link is known at once.
  const oneVideo =
    listed === undefined && takesNow?.known === true && t?.choicesReach !== "entries";
  const listing =
    !oneVideo && (listed === undefined || (t !== undefined && questionOf(t)?.pending === true));
  // Whether what Download keeps is the list's first, as the core says: else only its count is told.
  const itsFirst = kept !== undefined && listed?.first === true;
  const keptOf = (n: number | undefined) => {
    // What the video asks is still to be answered, so Download leaves it.
    if (oneVideo && n === 0) return undefined;
    if (n !== undefined && total !== undefined && n >= total) return undefined;
    if (n === undefined || listing)
      // Its limit cuts nothing from a list no longer than it, so it isn't named.
      return limit === "all" || (limit !== undefined && total !== undefined && total <= limit)
        ? undefined
        : limit === undefined
          ? x.t("add.does.listFirstSome", { word })
          : x.t("add.does.listUpTo", { limit });
    if (total === undefined) return itsFirst ? x.t("add.does.listFirst", { kept: n }) : x.number(n);
    return itsFirst
      ? x.t("add.does.listFirstOf", { kept: n, total })
      : x.t("pastePane.door", { all: "no", takes: n, of: total });
  };
  // Which part of the list Download takes; none when it takes the whole, which goes unsaid.
  const listClause =
    listKind === "search" && (listing ? limit === 1 : itsFirst && kept === 1)
      ? x.t("add.does.topResult")
      : keptOf(kept);
  // Of a list the person has whole the core offers no Download, so the line says what does work.
  const allHad =
    mine &&
    !listing &&
    !offered("accept") &&
    total !== undefined &&
    total > 0 &&
    (t?.summary?.list?.had ?? 0) >= total
      ? x.t("add.does.allHad", { button: chooseWords })
      : undefined;
  const pausedOf = (code: PausedCode, hint: string, howMany?: number) =>
    function Paused(close: () => void) {
      return (
        <PausedItem
          hint={hint}
          keyless={howMany !== undefined}
          {...(howMany !== undefined
            ? {
                label: x.t(
                  code === "download_again_paused" ? "add.pausedAgainFirstN" : "add.pausedFirstN",
                  { count: howMany },
                ),
              }
            : code === "download_again_paused"
              ? { label: x.t(codeKey("action", "download_again_paused")) }
              : {})}
          onClick={() => {
            close();
            press({ code, ...(howMany === undefined ? {} : { howMany }) });
          }}
        />
      );
    };
  const withText = useWithText();
  // Where the words are searched, theirs first; a pick searches there at once, and this device
  // keeps it. None for a list that is no search typed here.
  const searchOnMenu = (of: string | undefined) => (close: () => void) =>
    of === undefined || ip?.searches === undefined ? null : (
      <SearchOn
        searches={ip.searches}
        on={ip.on}
        run={(key) => {
          close();
          s.setPrefs({ searchOn: key });
          flow.search(of, key);
        }}
      />
    );
  // The box stands for a search, which another site can be asked too.
  const searchable = mine && ip?.searches !== undefined;
  const howManyMenu = (close: () => void) => (
    <HowMany
      kind={listKind ?? "playlist"}
      word={word}
      size={total}
      run={(n) => {
        close();
        press({ code: again ? "download_again" : "accept", howMany: n });
      }}
      after={(typed) =>
        pausedOf(
          again ? "download_again_paused" : "answer_paused",
          x.t("add.pausedAllHint"),
          typed,
        )(close)
      }
    />
  );
  const hint = isFile ? x.t("add.bar.download") : downloadHint(x.t, p);
  const tile = (
    o: {
      title: string;
      pr: Code;
      howMany?: number | "all";
      main: boolean;
      list?: boolean;
      paused?: PausedCode;
      icon?: typeof Download;
      keys?: boolean;
      hint?: string;
    },
    k: string,
  ) => (
    <DownloadTile
      key={k}
      {...(o.icon ? { icon: o.icon } : {})}
      title={o.title}
      hint={o.hint ?? hint}
      keys={o.keys ? keysOf("add.now") : undefined}
      main={o.main}
      idle={kind === "none"}
      disabled={!can(o.pr)}
      // With a link typed over a paste of several, only the paste's own Download is on its way.
      sending={
        mine &&
        flow.sending !== undefined &&
        (flow.sending === o.pr || flow.sending === (o.paused ?? "answer_paused"))
      }
      onClick={() =>
        press({ code: o.pr, ...(o.howMany === undefined ? {} : { howMany: o.howMany }) })
      }
      more={x.t("add.bar.more", { tile: o.title })}
      note={withText(flow.with)}
      // A search that found nothing can still go to another site.
      menuDisabled={!can(o.pr) && (busy || !searchable)}
      menu={(close) =>
        !can(o.pr) && searchable ? (
          searchOnMenu(cardLink)(close)
        ) : (
          <>
            {(o.list
              ? howManyMenu
              : pausedOf(o.paused ?? "answer_paused", x.t("add.pausedVideoHint")))(close)}
            {searchOnMenu(mine ? cardLink : undefined)(close)}
            <DownloadWith value={flow.with} set={flow.setWith} />
          </>
        )
      }
      {...(o.main && kind !== "none" ? { buttonRef: download } : {})}
    />
  );
  // The tiles, which keep their places from the link on: only their titles follow what is found.
  let tiles: ReactElement | ReadonlyArray<ReactElement>;
  let does: ReactNode = null;
  const hadSays = x.t(inDownloads ? "add.does.inDownloads" : "add.does.had");
  if (goesOn) {
    tiles = (
      <DownloadTile
        key="download"
        icon={Play}
        title={x.t("add.bar.continue")}
        hint={x.t("add.bar.continueHint")}
        keys={keysOf("add.now")}
        main
        disabled={takes === undefined && !can(mainCode)}
        sending={mine && flow.sending !== undefined}
        onClick={pressMain}
        more={x.t("add.bar.more", { tile: x.t("add.bar.continue") })}
        {...(can("download_again")
          ? {
              menu: (close: () => void) => (
                <Button
                  variant="ghost"
                  size="block"
                  className="w-full items-start gap-2 rounded-md p-2"
                  onClick={() => {
                    close();
                    press({ code: "download_again" });
                  }}
                >
                  <Download className="mt-0.5" aria-hidden />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium">{x.t("add.bar.downloadAgain")}</span>
                    <span className="text-xs text-muted-foreground">
                      {x.t("add.bar.againHint")}
                    </span>
                  </span>
                </Button>
              ),
            }
          : {})}
        buttonRef={download}
      />
    );
    // The very link that stopped working is only asked again.
    does = takes === undefined ? x.t("add.does.continues") : null;
  } else if (kind === "words") {
    const title = x.t("add.bar.searchFor", {
      named: searchName === undefined ? "no" : "yes",
      search: searchName ?? "",
      words: words ?? "",
    });
    tiles = (
      <DownloadTile
        key="download"
        icon={Search}
        title={title}
        hint={x.t("add.bar.searchHint")}
        keys={keysOf("add.now")}
        main
        disabled={busy}
        onClick={pressMain}
        more={x.pref("searchOn")}
        menu={searchOnMenu(words)}
      />
    );
  } else if (kind === "both") {
    tiles = [
      tile(
        {
          title: x.t(videoAgain ? "add.bar.thisOneAgain" : "add.bar.thisOne", { word }),
          hint: x.t("add.downloadVideoHint", { kind: listKind ?? "playlist" }),
          pr: videoAgain ? "download_again" : "download_item",
          main: false,
          paused: videoAgain ? "download_again_paused" : "download_item_paused",
        },
        "item",
      ),
      tile(
        { title: theList, pr: "accept", main: true, list: true, icon: ListVideo, keys: true },
        "list",
      ),
    ];
    does = allHad ?? (listClause && x.t("add.does.both", { list: theList, does: listClause }));
  } else if (kind === "unsaid") {
    const isList = found && isListRow(t);
    const isItem = found && !isList;
    tiles = [
      tile(
        {
          title: isList
            ? x.t("add.bar.firstOne", { word })
            : isItem
              ? x.t(itemAgain ? "add.bar.downloadAgain" : "add.bar.download")
              : x.t("add.bar.oneItem", { images: listKind === "gallery" ? "yes" : "no" }),
          pr: mainCode,
          paused: pausedPress,
          main: true,
          keys: true,
        },
        "one",
      ),
      tile(
        {
          title: isList
            ? total !== undefined && kept !== undefined && kept >= total
              ? x.t("add.bar.allN", { count: total })
              : itsFirst
                ? x.t("add.bar.firstN", { count: kept })
                : x.t("add.bar.aList", { images: listKind === "gallery" ? "yes" : "no" })
            : isItem
              ? x.t("add.bar.notAList")
              : x.t("add.bar.aList", { images: listKind === "gallery" ? "yes" : "no" }),
          pr: itemAgain ? "download_again" : "accept",
          ...(itemAgain ? { paused: "download_again_paused" as const } : {}),
          main: false,
          list: !isItem,
          icon: isItem ? Clapperboard : ListVideo,
        },
        "list",
      ),
    ];
    does = isList
      ? (allHad ?? (listClause && x.t("add.does.unsaidList", { does: listClause })))
      : isItem
        ? // Where the copy is, known only once the plan of the link itself says so.
          itemAgain && verdict !== undefined
          ? hadSays
          : null
        : x.t("add.does.unsaid", {
            images: listKind === "gallery" ? "yes" : "no",
            limit: typeof limit === "number" ? limit : 0,
            all: limit === "all" ? "yes" : limit === undefined ? "unknown" : "no",
          });
  } else {
    const list = kind === "list";
    tiles = tile(
      {
        title: again ? x.t("add.bar.downloadAgain") : x.t("add.bar.download"),
        pr: again ? "download_again" : "accept",
        ...(again ? { paused: "download_again_paused" as const } : {}),
        main: true,
        list,
        keys: true,
      },
      "download",
    );
    does =
      kind === "list"
        ? (allHad ?? (listClause && x.t("add.does.list", { does: listClause })))
        : kind === "item"
          ? again
            ? hadSays
            : null
          : null;
  }
  // A link straight to a file: where it lands, and that a profile made for
  // something else isn't used, which no tile or card says.
  const resolved = isFile ? choicesOf(t) : undefined;
  if (does === null && isFile && resolved) {
    const at = folderOf(t);
    const folder = typeof at === "string" ? folderName(x, at) : "";
    const profile = profileNameOf(x.t, s.profiles, t.readsProfile);
    if (folder !== "")
      does = profileUnused({ summary: t.summary, resolved })
        ? x.t("add.does.fileNoProfile", { folder, profile })
        : x.t("add.does.file", { folder });
    if (t.summary.restarts === true)
      does =
        does === null ? x.t("add.does.fileRestarts") : `${does} ${x.t("add.does.fileRestarts")}`;
  }
  if (missing) does = x.t("add.does.missing");
  if (kind === "none" || (failed && !goesOn)) does = null;
  const typedOne = !mine && cardLink === undefined && links.length === 1 ? sayOf(ip) : undefined;
  // A link you have gets the card before any press: its title and picture say what you have.
  const typedHad = typedOne?._tag === "verdict" && typedOne.verdict._tag === "had";
  // What the core left out of the last Download: in the paste's pane while it is open, as it
  // covers the bar on a narrow window, else at the bar's foot.
  // When it is about the card's own verdict, one line: the card leaves its own Already in
  // Downloads to this one, whose Add it again repeats the press refused.
  const ownVerdict =
    flow.repeat?.of.length === 1 &&
    verdict?._tag === "in_downloads" &&
    flow.repeat.of[0] === verdict.task;
  const repeatNote =
    flow.repeat && !sizing ? (
      <VerdictNote
        v={{ _tag: "in_downloads", task: flow.repeat.of[0]! }}
        show={show}
        count={flow.repeat.of.length}
        again={flow.addAgain}
      />
    ) : undefined;
  const paneSays = several && side.shows === "paste";
  return (
    <>
      {cardLink !== undefined || typedHad ? (
        <AddCard
          t={t}
          link={cardLink ?? links[0]!}
          kind={
            listKind ?? (cardLink !== undefined && !linksIn(cardLink)[0] ? "search" : undefined)
          }
          goesOn={goesOn ? target : undefined}
          verdict={ownVerdict && repeatNote !== undefined ? undefined : verdict}
          item={ip?.item?.key}
          idle={typedHad}
          show={show}
        />
      ) : null}
      {typedOne && !typedHad ? (
        <p
          className="flex flex-wrap items-center gap-2 px-1 text-xs text-muted-foreground"
          role="status"
        >
          <Said said={typedOne} show={show} />
        </p>
      ) : null}
      {/* What works in its place: Several links takes a playlist saved as a file. */}
      {searching &&
      typedOne?._tag === "notTaken" &&
      typedOne.why?.code === "copy_protected" &&
      side.shows !== "several" ? (
        <Button size="xs" variant="outline" className="mx-1 self-start" onClick={onSeveral}>
          <FileUp aria-hidden />
          {x.t("add.importSongs")}
        </Button>
      ) : null}
      {words !== undefined && !searches ? (
        <p className="px-1 text-sm text-muted-foreground" role="status">
          {x.t("add.noLinks")}
        </p>
      ) : null}
      {sizing ? (
        <div className="rounded-md border p-2">
          <SizeAsk
            // Each new question mounts afresh, its focus on Back.
            key={[...sizing.asked].map(([k, z]) => `${k}:${z.count ?? "?"}`).join()}
            size={summedSizes([...sizing.asked.values()])}
            about={aboutOf(rows, sizing.asked)}
            {...(mine && (kind === "list" || kind === "both" || kind === "unsaid")
              ? { list: word, alert: true }
              : {})}
            busy={busy}
            onYes={flow.answerSize}
            returnTo={download}
            fallback={field}
            onBack={flow.dismissSize}
          />
        </div>
      ) : (
        <TilesRow
          // A paste of several waiting with nothing in the box: its row's Download is the one.
          tiles={kind === "none" && several ? null : tiles}
          profile={profileTile}
        />
      )}
      {profileWhy}
      <AddFoot once={justThisOnce}>
        {kind === "both" ? (
          <ChooseWhich
            open={which}
            onOpenChange={setWhich}
            kind={listKind ?? "playlist"}
            word={word}
            disabled={busy || !choosable}
            onPick={(how) => {
              setWhich(false);
              press({ choose: how });
            }}
          />
        ) : (
          <RowTile
            icon={SlidersHorizontal}
            {...tipControl("part")}
            title={chooseWords}
            hint={x.t("add.bar.chooseFirstHint")}
            keys={keysOf("add.choose")}
            disabled={busy || !choosable}
            onClick={() => press({ choose: "one" })}
          />
        )}
        <RowTile
          icon={ClipboardList}
          {...tipControl("several_links")}
          title={x.t("several.button")}
          hint={x.t(searching ? "several.buttonHint" : "several.links.buttonHint")}
          pressed={side.shows === "several"}
          onClick={onSeveral}
        />
        {/* A video taken out of the list it was pasted in: the way back, under Choose first. */}
        {toList ? (
          <RowTile
            icon={ListVideo}
            title={actionText(toList)}
            hint={x.t("add.bar.openListHint")}
            disabled={busy}
            onClick={() => press({ choose: "back" })}
          />
        ) : null}
      </AddFoot>
      {several ? (
        <SeveralPaste
          paste={paste}
          rows={rows}
          reading={reading}
          known={flow.known}
          plans={links.length || words !== undefined || flow.awaitedLinks ? [] : plans}
          shown={shown}
          busy={busy}
          sending={flow.sending !== undefined}
          run={flow.sendPaste}
          with={flow.with}
          setWith={flow.setWith}
          sizing={sizing !== undefined}
          download={download}
          onChoose={(id) => onChoose(asking, id)}
          onShow={show}
          onEdit={onEdit}
          onElsewhere={onElsewhere}
          {...(paneSays ? { said: repeatNote } : {})}
        />
      ) : null}
      {readNow !== undefined && readLong ? <ReadingLinks count={readNow} spin={readSpin} /> : null}
      {/* Last, so its coming moves no button. */}
      <DoesLine>{repeatNote && !paneSays ? repeatNote : sizing ? null : does}</DoesLine>
      {notes.profile ? <p className="px-1 text-xs font-medium">{notes.profile}</p> : null}
    </>
  );
}

/**
 * A paste of several links in the bar: one row saying how many links and
 * what Download takes, with Choose…, which opens the paste in the side
 * pane, and its Download; in the pane, its rows, ticks and doors.
 */
function SeveralPaste({
  paste,
  rows,
  reading,
  known,
  plans,
  shown,
  busy,
  sending,
  run,
  with: sendWith,
  setWith,
  sizing,
  download,
  onChoose,
  onShow,
  onEdit,
  onElsewhere,
  said,
}: {
  paste: ReadonlyArray<Add>;
  rows: ReadonlyArray<Task>;
  reading: boolean;
  known: boolean;
  /** The plans of the paste's links, each by its row's place; none while the box holds links of its own or this paste is awaited. */
  plans: ReadonlyArray<Planned>;
  shown: string | undefined;
  busy: boolean;
  /** Its Download or Add without starting is on its way. */
  sending: boolean;
  run: (code: Code) => void;
  with: With;
  setWith: (w: With) => void;
  /** The size question stands in the bar's tiles' place. */
  sizing: boolean;
  download: RefObject<HTMLButtonElement | null>;
  onChoose: (id: string) => void;
  /** Opens a task in Downloads, as a row's Already in Downloads offers. */
  onShow: (task: string) => void;
  onEdit: () => void;
  onElsewhere: (names: ReadonlyArray<PastedName>) => void;
  /** What the core left out of the last Download, which the pane says over its rows. */
  said?: ReactNode;
}) {
  const x = useText();
  const s = useStore();
  const side = usePastePane();
  // What the core says a new add of each row's link would repeat, from its
  // plan, while the answer is for the row's link, not one kept from before.
  // One the core found so only as it looked the link up is told by its mark.
  const verdicts = new Map(
    rows.flatMap((t, i) => {
      const ip = plans[i]?.input;
      return ip?.verdict && JSON.stringify(ip.input) === JSON.stringify(t.input)
        ? [[t.ref.id, ip.verdict] as const]
        : marksCopy(t)
          ? [[t.ref.id, { _tag: "had" } as Verdict] as const]
          : [];
    }),
  );
  const accepts = pasteActions(paste, "accept");
  const withText = useWithText();
  const starts = downloadsOf(accepts.map((a) => a.action));
  const can = accepts.length > 0 && starts !== 0 && !busy;
  // A paste of several's Choose…, which the row of the paste shows once no pane holds it.
  const chooseBtn = useRef<HTMLButtonElement>(null);
  const paneWas = useRef(shown);
  useEffect(() => {
    const was = paneWas.current;
    paneWas.current = shown;
    // The pane's own return target left with the row; once the row is back, focus goes to the
    // paste's Choose….
    if (was !== undefined && shown === undefined && document.activeElement === document.body)
      chooseBtn.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the pane's download changes
  }, [shown]);
  const pasteOpen = side.shows === "paste";
  // A question of one of its links (a playlist's chooser, a video's choices) takes the pane's place while it is open, which is still the paste's pane.
  const paneHoldsRow = rows.some((t) => t.ref.id === shown);
  const setPasteOpen = (open: boolean) => side.show(open ? "paste" : undefined);
  const figures = pasteFigures(paste);
  const notAdded = pasteNotAdded(paste);
  // While the side pane asks one of the paste's questions, its Download is
  // the area's main action, so the bar's steps back to outlined.
  const paneRow = rows.find((t) => t.ref.id === shown);
  const paneAsks = paneRow !== undefined;
  // The profile every ticked link of the paste reads, which its Download's hint names; none where
  // they read different ones. An unticked link isn't downloaded, so its profile doesn't count.
  const readTogether = new Set(rows.filter((t) => !t.unticked).map((t) => t.readsProfile));
  const shared =
    readTogether.size === 1 ? activeProfileOf(s.profiles, [...readTogether][0]) : undefined;
  const downloadPart = sizing ? null : (
    <DownloadTile
      buttonRef={download}
      title={x.t("add.download", { count: starts ?? 0, changes: 0 })}
      hint={downloadHint(x.t, shared)}
      keys={keysOf("add.now")}
      main={!paneAsks}
      disabled={!can}
      sending={sending}
      onClick={() => run("accept")}
      more={x.t("add.moreWays")}
      note={withText(sendWith)}
      menu={(close) => (
        <>
          <PausedItem
            hint={x.t(starts === 1 ? "add.pausedVideoHint" : "add.pausedHint")}
            onClick={() => {
              close();
              run("answer_paused");
            }}
          />
          <DownloadWith value={sendWith} set={setWith} />
        </>
      )}
    />
  );
  const had = new Set(
    rows.flatMap((t) => {
      const l = t.summary?.list;
      const v = verdicts.get(t.ref.id);
      const all =
        l === undefined
          ? v !== undefined && v._tag !== "continues" && t.continues === undefined
          : l.total !== undefined && l.total > 0 && (l.had ?? 0) >= l.total;
      return all ? [t.ref.id] : [];
    }),
  );
  return (
    <>
      <PasteSummary
        paste={paste}
        figures={figures}
        rows={rows}
        had={had}
        open={pasteOpen || paneHoldsRow}
        onChoose={() => setPasteOpen(!pasteOpen)}
        chooseRef={chooseBtn}
        download={pasteOpen || paneHoldsRow ? undefined : downloadPart}
      />
      {pasteOpen && side.slot ? (
        <InPane slot={side.slot} form={side.form}>
          <PastePane
            paste={paste}
            rows={rows}
            reading={reading}
            known={known}
            figures={figures}
            notAdded={notAdded}
            kinds={new Map(rows.map((t, i) => [t.ref.id, plans[i]?.input?.list?.kind]))}
            verdicts={verdicts}
            show={onShow}
            had={had}
            shown={shown}
            onChoose={onChoose}
            onEdit={onEdit}
            onElsewhere={(names, others) => {
              if (others) run("accept");
              onElsewhere(names);
            }}
            onClose={() => setPasteOpen(false)}
            foot={downloadPart}
            said={said}
          />
        </InPane>
      ) : null}
    </>
  );
}

/**
 * Choose first… on a video in a list: it asks which first, the video's
 * formats or the list's entries, each opening the app's chooser.
 */
function ChooseWhich({
  open,
  onOpenChange,
  kind,
  word,
  disabled,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: string;
  word: string;
  disabled: boolean;
  onPick: (how: "item" | "list") => void;
}) {
  const x = useText();
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <RowTile
            icon={SlidersHorizontal}
            title={x.t("add.bar.chooseFirst")}
            hint={x.t("add.bar.chooseFirstHint")}
            keys={keysOf("add.choose")}
            chevron="down"
            disabled={disabled}
          />
        }
      />
      <PopoverContent align="start" className="w-72 gap-1 p-1">
        {(
          [
            [
              "item",
              SlidersHorizontal,
              x.t("add.bar.itsFormats", { word }),
              x.t("add.bar.itsFormatsHint"),
            ],
            [
              "list",
              ListChecks,
              x.t("add.bar.pickFrom", { kind }),
              x.t("add.bar.pickFromHint", { word }),
            ],
          ] as const
        ).map(([how, Icon, title, hint]) => (
          <Button
            key={how}
            variant="ghost"
            size="block"
            className="w-full items-start gap-2 rounded-md p-2"
            onClick={() => onPick(how)}
          >
            <Icon className="mt-0.5" aria-hidden />
            <span className="flex flex-col">
              <span className="font-medium">{title}</span>
              <span className="text-xs text-muted-foreground">{hint}</span>
            </span>
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Every choice of the paste, else of the next look-up's draft, in the side
 * pane, as All choices… opens it: what Save would keep, then the choices
 * editor. `linked`: the plan is of links, the paste's or the typed; else of
 * the options alone.
 */
function PasteChoices({
  answer,
  linked,
  options,
  paste,
  rows,
  one,
  covers,
  oneItem,
  onClose,
}: {
  answer: PlanWait;
  linked: boolean;
  options: ReturnType<typeof usePasteOptions>;
  paste: ReadonlyArray<Add>;
  rows: ReadonlyArray<Task>;
  /** The paste's one link, whose title the pane names. */
  one: Task | undefined;
  /**
   * The downloads the choices reach, as the profile's tile counts them; a
   * list the core hasn't counted yet reaches every entry it will start.
   */
  covers: Covers;
  /** The paste is one item, not a list (`EditorInput`). */
  oneItem: boolean;
  onClose: () => void;
}) {
  const s = useStore();
  const x = useText();
  // The profile the paste's links get, as the core planned them.
  const p = activeProfileOf(
    s.profiles,
    shownProfileOf(answer.plan?.planned) ?? s.prefs.activeProfile,
  );
  const layerName = useLayerName(p);
  const plans = answer.plan?.planned ?? [];
  const first = linked ? pastePlans(plans)[0] : plans[0];
  // What the paste's links would save as a profile or your defaults: the first
  // link's offers where every link's are the same, none where they differ.
  const offers = linked ? pasteOffers(plans) : { plan: plans[0], groups: [] };
  const makeDefault = useMakeDefault(offers.plan?.actions);
  // Under each option an add of the paste holds another value of, which
  // links that is and its value.
  const notes = pasteNotes(x, options.differs, rows, (key) => profileNameOf(x.t, s.profiles, key));
  const names = first?.names.find((n) => n.output === "media")?.segments;
  const beneath = beneathFrom(
    answer,
    linked ? pasteChoices(plans) : first?.choices,
    "add",
    layerName,
    pasteMixed(plans),
    paste[0]?.handed,
  );
  const scopeName = x.t(
    "add.scope",
    covers === "list" ? { of: "list", count: 0 } : { of: "downloads", count: covers },
  );
  return (
    <Pane
      title={scopeName}
      context={one ? <TaskTitle t={one} /> : undefined}
      actions={
        <Button size="sm" onClick={onClose}>
          {x.t("add.done")}
        </Button>
      }
      closeLabel={x.t("add.closeChoices")}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 p-3 text-sm">
        {offers.groups.length ? (
          <p className="text-xs text-muted-foreground">
            {x.t("add.offersDiffer", {
              groups: offers.groups
                .map((g) =>
                  x.t("add.offersGroup", {
                    links: g.plans.length,
                    changes: x.lists().format(choiceNames(x, g.changes)),
                  }),
                )
                .join(" "),
            })}
          </p>
        ) : (
          <SaveOffer
            downloads={covers}
            actions={offers.plan?.actions ?? []}
            onBack={() => options.change(withoutChanges(options.values as Draft))}
          />
        )}
        <ChoiceEditor
          downloads={covers}
          oneItem={oneItem}
          values={options.values as Draft}
          onChange={options.change}
          beneath={beneath}
          name={names}
          profileKey={p?.ref.key}
          notes={notes}
          makeDefault={makeDefault}
        />
      </div>
    </Pane>
  );
}

/** A paste's Undo among `actions`, as the core offers it once a new paste or Clear set the paste aside. */

// The one download a question about one add is about, by its row's title.
const aboutOf = (rows: ReadonlyArray<Task>, asked: ReadonlyMap<string, Size>) => {
  const own = asked.size === 1 ? rows.filter((t) => asked.has(t.add)) : [];
  return own.length === 1 ? titleOf(own[0]!) : undefined;
};

// Whether plan `i` is of task `t`'s link, which the core keeps cleaned.
const isOf = (i: InputPlan, t: Task) =>
  JSON.stringify(i.input) === JSON.stringify(t.input) ||
  (i.cleaned !== undefined && t.input._tag === "link" && t.input.url === i.cleaned);

type Say =
  | { readonly _tag: "notTaken"; readonly why?: InputPlan["ignored"] }
  | { readonly _tag: "list"; readonly kind: string; readonly verdict: Verdict | undefined }
  | { readonly _tag: "verdict"; readonly verdict: Verdict };
// What the typed link's plan says worth showing: a link no site takes, with the core's reason when it gives one, as the
// look-up's toast will, a list, or what a new add of it would repeat.
const sayOf = (i: InputPlan | undefined): Say | undefined => {
  if (i === undefined) return undefined;
  if (!i.taken) return { _tag: "notTaken", why: i.ignored };
  // A link that doesn't say, whose site reads it as a list, such as a gallery, says that kind.
  if (i.names === "list" || (i.names === "unsaid" && i.list !== undefined))
    return { _tag: "list", kind: i.list?.kind ?? "other", verdict: i.verdict };
  return i.verdict ? { _tag: "verdict", verdict: i.verdict } : undefined;
};
function Said({ said, show }: { said: Say; show: (task: string) => void }) {
  const x = useText();
  switch (said._tag) {
    case "notTaken":
      return <>{said.why ? x.code("ignored", said.why) : x.t("add.notTaken")}</>;
    case "verdict":
      return <VerdictNote v={said.verdict} show={show} />;
    case "list":
      return (
        <>
          <span className="flex items-center gap-1">
            <ListVideo className="size-3.5" aria-hidden />
            {x.t("add.listKind", { kind: said.kind })}
          </span>
          {said.verdict ? <VerdictNote v={said.verdict} show={show} /> : null}
        </>
      );
  }
}

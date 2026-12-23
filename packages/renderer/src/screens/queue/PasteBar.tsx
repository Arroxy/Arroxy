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
// what starts. Beside them, the profile card picks the profile for this
// paste (`QuickSettings`). Choose first… (Enter) opens the paste's question
// in the side pane, the app's chooser; Several links opens its composer.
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
  Link as LinkIcon,
  ListChecks,
  ListVideo,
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
import { SizeAsk } from "@/components/size-ask";
import { type Draft, useLayerName } from "@/screens/choices/ChoiceEditor";
import { EverydayChoices } from "@/screens/choices/EverydayChoices";
import { SaveOffer } from "@/screens/choices/SaveOffer";
import { useMakeDefault } from "@/view/makeDefault";
import { usePastePane } from "@/screens/queue/pastePane";
import { SeveralLinksPane } from "@/screens/queue/SeveralLinks";
import { emptyDraft, readFiles, withFiles } from "@/view/several";
import { QuickSettings } from "@/screens/queue/QuickSettings";
import type { Covers } from "@/screens/queue/SiteProfile";
import { useForget } from "@/screens/signins/SiteProfiles";
import { type Add, type Plan, type PlanPayload, type Task, useStore } from "@/store";
import { codeKey } from "@arroxy/client/text";
import { useText } from "@/i18n";
import { type PlanWait, usePlanWait } from "@/view/plan";
import { resolvedNow } from "@/view/question";
import { beneathFrom } from "@/view/choices";
import { inputText, titleOf } from "@/view/task";
import { PathEnd, TaskTitle } from "@/components/coded";
import {
  pasteActions,
  pasteFigures,
  pasteFolders,
  pasteIsOne,
  pasteNotAdded,
  pasteMixed,
  pasteNotes,
  pastePlans,
  pasteOffers,
  usePasteOptions,
} from "@/view/paste";
import type { Size } from "@/view/size";
import { useAct, useActionText } from "@/view/action";
import { useValueText } from "@/screens/choices/ChoiceEditor";
import { activeProfileOf, downloadHint, profileNameOf } from "@/view/profile";
import { type PasteSite, profileLine, shownProfileOf } from "@/view/siteProfile";
import { SaidLines } from "@/view/said";
import { unsavedBy, unsavedToast } from "@/view/refused";
import { cn } from "@/lib/utils";
import { isListRow, looksUp, type Verdict, VerdictNote } from "./PasteRow";
import { AddCard, missingOf } from "./AddCard";
import { DownloadTile, HowMany, PausedItem, RowTile } from "./AddTiles";
import {
  type Code,
  downloadsOf,
  type Press,
  summed,
  summedSizes,
  paneOpen,
  useAddFlow,
  useAddFlowPane,
} from "./addFlow";
import { PastePane, PasteSummary, ReadingLinks } from "./PasteOfSeveral";
import { linksIn } from "@arroxy/client/links";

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
  // The bar's work is the window's (`AddFlowProvider`): the bar shows it and passes it presses.
  const flow = useAddFlow();
  const flowNow = useRef(flow);
  flowNow.current = flow;
  const { text, setText, paste, rows, options, mine, links, cardLink, looking, busy, said } = flow;
  const clear = pasteActions(paste, "clear");
  const ref = useRef<HTMLTextAreaElement>(null);
  const act = useAct();
  const actionText = useActionText();
  const side = usePastePane();
  // What the work left for the bar meanwhile: the side pane, focus, Choose first's tasks.
  useAddFlowPane(side, ref, onChoose);
  // A pasted link's Download in the pane waits while the bar's change is on its way.
  const { setWriting } = side;
  useEffect(() => {
    setWriting(!options.settled);
    return () => setWriting(false);
  }, [options.settled, setWriting]);
  const { several, setSeveral } = flow;
  // A file of links dropped anywhere on the queue, while no pane is open beside it, opens the
  // composer with it; with a pane open its own box takes drops, or it takes none.
  const idle = side.shows === undefined && shown === undefined;
  // The queue narrows while any pane stands beside it.
  const narrow = !idle;
  const { show } = side;
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files") === true && !paneOpen()) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.files.length || paneOpen()) return;
      e.preventDefault();
      void readFiles([...e.dataTransfer.files]).then((read) => {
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
  }, [show]);
  // A paste anywhere in the window that no other field takes is the bar's.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      void flowNow.current.lookUp(e.clipboardData?.getData("text") ?? "", "");
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);
  // A copy the desktop app's clipboard watch offered goes into the box, after
  // what is there, once no look-up runs; it never looks them up. The
  // toast's Undo puts the box back as it was, and the toast goes once the
  // text changes, a look-up starts, a newer copy comes or the bar goes.
  // Offered while another screen showed, it waited in the store.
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
    if (!offered.length || looking || taken.current === offered) return;
    taken.current = offered;
    s.takeCopied();
    // The paste's link the box stands for is no text of the person's own.
    const own = mine ? "" : flowNow.current.now().text;
    const held = new Set(linksIn(own));
    const fresh = offered.filter((link) => !held.has(link));
    if (!fresh.length) return;
    const before = flowNow.current.now().text;
    const after = [own.trim(), ...fresh].filter(Boolean).join("\n");
    setText(after);
    // An older copy's Undo would put back a box that is gone.
    undoable.current?.withdraw();
    undoable.current = {
      before,
      after,
      withdraw: s.toast({
        key: "toast.copiedAdded",
        values: { count: fresh.length },
        undo: () => {
          const now = flowNow.current.now();
          if (now.text === after && !now.looking) flowNow.current.setText(before);
        },
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `s` changes each render; only an offer or a look-up's end matters
  }, [offered, looking]);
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
    await flow.lookUp(got, "");
  };
  const typed = text.trim().length > 0;
  // The panel's keys (Cmd+Enter downloads) work anywhere in the add box, the link box included.
  const box = useArea<HTMLDivElement>("paste");
  // The profile the bar names, the paste's own pick or one held for the
  // next look-up; else none, and each link gets its site's or the device's.
  const named = options.named;
  // What the core says the typed links, else the paste's, else the options
  // alone, would make with these options and this profile. The last answer
  // stands while the next is on its way, so an edit never flashes the bar
  // empty.
  const shownLinks = links.length
    ? links.map((url) => ({ _tag: "link" as const, url }))
    : flow.awaitedLinks
      ? flow.awaitedLinks.map((url) => ({ _tag: "link" as const, url }))
      : rows.length
        ? rows.map((t) => t.input)
        : linksIn(cardLink ?? "").map((url) => ({ _tag: "link" as const, url }));
  // Before any link, only while something shows what the options give: a change of them, the
  // picker, or every choice in the side pane.
  const [picker, setPicker] = useState(false);
  const planned =
    shownLinks.length > 0 ||
    Object.keys(options.values).length > 0 ||
    named !== undefined ||
    picker ||
    side.shows === "choices";
  const answer = usePlanWait(
    planned
      ? ({
          of: {
            _tag: "add",
            inputs: shownLinks,
            choices: options.values,
            ...(named === undefined ? {} : { profile: named as never }),
          },
        } as PlanPayload)
      : undefined,
    // Planned again when the device's profile changes, which the core reads,
    // when a site's does, when a layer it reads does (Make this your
    // default writes your defaults, an update to a profile its own, and
    // either one changes the offers and Changed from), and when the
    // paste's rows do, which a link may lead to.
    JSON.stringify([
      s.prefs.activeProfile ?? null,
      s.profiles.map((q) => q.revision),
      s.sites.map((q) => [q.ref.site, q.spec.profile ?? null]),
      s.defaults.revision,
      rows.map((t) => t.ref.id),
      // And when a task joins Downloads or ends, which may change what a
      // link's verdict says.
      s.tasks.flatMap((t) =>
        t.state._tag === "queued" || t.state._tag === "active" ? [t.ref.id] : [],
      ),
    ]),
    true,
  );
  const plans = answer.plan?.planned ?? [];
  const line = profileLine(plans, s.sites, s.allSignIns);
  // The box and the Per site popover write the paste's adds and its sites,
  // each in one call, so neither half-applies.
  const edit = (items: ReadonlyArray<unknown>) =>
    void s.edit(items as never).catch((e: unknown) => s.toast(unsavedToast(unsavedBy(e))));
  // Forgetting offers the core's Undo, as Sites does.
  const forget = useForget();
  const siteProfile = {
    line,
    // One pasted page whose media is embedded from another site, while the
    // line is about the paste, not links typed over it.
    embeddedFrom:
      links.length === 0 && rows.length === 1 ? rows[0]!.summary?.embeddedFrom : undefined,
    // The box writes the paste, so it is off while the line is about
    // links typed but not pasted.
    enabled: paste.length > 0 && links.length === 0,
    onPick: options.profile,
    onRemember: options.remember,
    onForget: (sites: ReadonlyArray<PasteSite>) => void forget(sites),
    onSite: (q: PasteSite, profile: string | null) =>
      profile === null
        ? void forget([q])
        : edit([{ ref: { _tag: "site", site: q.key }, patch: { profile } }]),
  };
  // What the line reads the profile's values and the save offers from: the
  // links' plans where there are links, else the options' own.
  const linked = shownLinks.length > 0;
  const offers = pasteOffers(plans);
  const lined = linked ? pastePlans(plans)[0] : plans[0];
  const saves = (linked ? offers.plan?.actions : plans[0]?.actions) ?? [];
  // How many downloads one Download starts, as the core counts them: a list's link starts many.
  const starts = downloadsOf(pasteActions(paste, "accept").map((a) => a.action));
  // What the choices reach: the downloads one Download starts, else one; a list's uncounted.
  const reach = Math.max(starts ?? (rows.length || links.length), 1);
  const of = starts === undefined && rows.some(isListRow) ? "list" : "downloads";
  // What the profile card and All choices… reach: the links typed, while
  // they are what the plan is of, else the paste's downloads; a list's link
  // uncounted.
  const covers: Covers = links.length
    ? plans.some((p) => p.input?.names === "list")
      ? "list"
      : links.length
    : of === "list"
      ? "list"
      : reach;
  // Where the files go, each folder once: a link's from what its task resolved once the look-up
  // has told its library type, which the plan of the bare link can't know; else its plan's.
  const valueText = useValueText();
  const folders = pasteFolders(
    plans,
    (q) => (links.length ? undefined : rows[plans.indexOf(q)]?.resolved["folder"]?.value),
    { short: (v) => valueText.bare("folder", v as never), full: (v) => v },
  ).length;
  return (
    <AddFrame
      root={box}
      field={
        <LinkField
          ref={ref}
          value={text}
          // What the user types leaves the last look-up behind, and what it left out with it.
          onChange={(e) => {
            setText(e.target.value);
            flow.dismissSaid();
          }}
          onPaste={(e) => {
            e.preventDefault();
            void flow.lookUp(e.clipboardData.getData("text"), mine ? "" : text);
          }}
          onKeyDown={(e) => {
            // Enter alone is Choose first, as the panel's tile says; Shift+Enter starts a line.
            if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (typed) window.dispatchEvent(new Event(CHOOSE));
          }}
          readOnly={looking && !mine}
          rows={links.length > 1 ? Math.min(3, text.split("\n").length) : 1}
          placeholder={x.t(narrow ? "add.placeholderNarrow" : "add.placeholder")}
        />
      }
      trailing={
        typed || clear.length ? (
          <Hinted
            hint={x.t(flow.clearsPaste ? "add.clearPaste" : "add.clearBox")}
            render={
              <Button
                size="icon-sm"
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
          <PasteButton disabled={looking} onClick={() => void pasteClipboard()} />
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
      <Panel
        answer={answer}
        box={box}
        field={ref}
        onChoose={onChoose}
        onSeveral={() => {
          const typedLinks = links.length > 1 ? links : [];
          if (typedLinks.length) {
            setSeveral((d) => ({ ...d, text: typedLinks.join("\n") }));
            setText("");
          }
          side.show(side.shows === "several" && !typedLinks.length ? undefined : "several");
        }}
        onEdit={() => {
          setSeveral({
            ...emptyDraft,
            text: paste
              .flatMap((a) => a.spec.inputs.map((i) => inputText(i as Task["input"])))
              .join("\n"),
          });
          side.show("several");
        }}
        shown={shown}
        profileCard={
          <QuickSettings
            card
            saving={options.saving}
            values={options.values as Draft}
            onChange={options.change}
            // A looked-up link's task knows its library type, which the plan of the bare link can't.
            resolved={!links.length && rows[0] ? resolvedNow(rows[0]) : lined?.choices}
            folders={folders}
            saves={saves}
            downloads={covers}
            profile={siteProfile}
            onAllChoices={() => side.show("choices")}
            onPicker={setPicker}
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
            onClose={() => side.hide("choices")}
          />
        </InPane>
      ) : null}
      {side.shows === "several" && side.slot ? (
        <InPane slot={side.slot} form={side.form}>
          <SeveralLinksPane
            draft={several}
            setDraft={setSeveral}
            waiting={paste.reduce((n, a) => n + a.spec.inputs.length, 0)}
            looking={looking}
            onLookUp={(ticked) => {
              // The composer closes at once, so one opened meanwhile starts empty.
              side.hide("several");
              return flow.lookUpSeveral(ticked);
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
 * It keeps old Arroxy's look, so DESIGN.md's rule against bare-text buttons
 * leaves it out (`data-add-bar`).
 */
export function AddFrame({
  root,
  field,
  trailing,
  children,
}: {
  root?: React.ComponentProps<"div">;
  field: ReactNode;
  trailing: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div {...root} data-add-bar className="shrink-0 border-b px-4 py-2">
      {/* A container, so where the bar is narrow its tiles stack. */}
      <div className="@container/paste mx-auto flex w-full max-w-3xl flex-col gap-2 rounded-[10px] border bg-card p-2 pt-1">
        {/* The field pads itself, so what follows comes 4 px closer. */}
        <div className="-mb-1 flex items-start gap-2 ps-1.5">
          <LinkIcon className="mt-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {field}
          {trailing}
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * The bar's box for links: it grows with them to three lines,
 * then scrolls.
 */
export function LinkField({
  ref,
  ...props
}: React.ComponentProps<typeof Textarea> & { ref?: RefObject<HTMLTextAreaElement | null> }) {
  const x = useText();
  return (
    <Textarea
      ref={ref}
      aria-label={x.t("add.label")}
      dir="auto"
      className="max-h-17 min-h-0 resize-none rounded-none border-0 bg-transparent px-0 py-1 text-[15px] leading-5 break-all shadow-none placeholder:indent-0.5 focus-visible:ring-0 dark:bg-transparent"
      {...props}
    />
  );
}

/** The bar's Paste button, which reads the clipboard. */
export function PasteButton({ disabled, onClick }: { disabled?: boolean; onClick: () => void }) {
  const x = useText();
  return (
    <Hinted
      hint={x.t("add.pasteHint")}
      keys="Mod+V"
      render={<Button size="sm" variant="ghost" disabled={disabled} onClick={onClick} />}
    >
      <ClipboardPaste aria-hidden />
      <span className="@max-md/paste:sr-only">{x.t("add.paste")}</span>
    </Hinted>
  );
}

/**
 * The download tiles and the profile card beside them: side by side where
 * the bar has room, the profile card under the tiles where it hasn't, and
 * every tile in a column where even two don't fit. With no tiles (`null`),
 * the card alone, full width. The card keeps its place in the tree with
 * tiles or without, so a popover opened from it stays open as the tiles
 * come or go, as when a look-up ends.
 */
export function TilesRow({
  tiles,
  profile,
}: {
  tiles: ReactElement | ReadonlyArray<ReactElement> | null;
  profile: ReactNode;
}) {
  // Two tiles need more of the bar than one before the card fits beside them.
  const two = Array.isArray(tiles);
  return (
    <div className={cn("flex flex-col gap-2", two ? "@2xl/paste:flex-row" : "@lg/paste:flex-row")}>
      {tiles === null ? null : (
        <div className="flex min-w-0 flex-1 flex-col gap-2 @sm/paste:flex-row">{tiles}</div>
      )}
      <div
        className={cn(
          "@container/profile flex shrink-0 flex-col",
          tiles === null
            ? "@lg/paste:flex-1"
            : two
              ? "@2xl/paste:w-64"
              : "@lg/paste:w-60 @2xl/paste:w-64",
        )}
      >
        {profile}
      </div>
    </div>
  );
}

/** What the filled tile will start, said on the bar under the tiles, never only in a hint. */
export function DoesLine({ children }: { children: ReactNode }) {
  return (
    <p className="px-1 text-xs text-muted-foreground" role="status">
      {children}
    </p>
  );
}

/**
 * The bar's last row: what the filled tile will start (`says`), then the row
 * tiles at its end, on one row where the bar has room, else the words over
 * the tiles. Before any link (`empty`) nothing is said and the tiles share
 * the width; from the link on they keep their places, whatever is said.
 */
export function AddFoot({
  says,
  empty,
  children,
}: {
  says: ReactNode;
  empty: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-x-3 gap-y-1 @lg/paste:min-h-8 @lg/paste:flex-row @lg/paste:items-center">
      {empty ? null : <div className="min-w-0 flex-1">{says}</div>}
      <div className={cn("grid min-w-0 gap-2 @sm/paste:grid-cols-2", empty && "flex-1")}>
        {children}
      </div>
    </div>
  );
}

/** What the tiles are for: what the box's link is, as its look-up found it or as the link says. */
type Kind = "none" | "pending" | "item" | "list" | "both" | "unsaid" | "several";

function Panel({
  answer,
  box,
  field,
  onChoose,
  onSeveral,
  onEdit,
  shown,
  profileCard,
}: {
  /** What the core says the typed links, else the paste's, would make. */
  answer: PlanWait;
  /** The add box, where the panel's keys work. */
  box: Area;
  /** The link box itself. */
  field: RefObject<HTMLTextAreaElement | null>;
  /** Opens these tasks' questions in the side pane. */
  onChoose: (ids: ReadonlyArray<string>, at?: string) => void;
  /** Opens Several links, with the box's links when it holds several. */
  onSeveral: () => void;
  /** Opens Several links with the paste's links. */
  onEdit: () => void;
  /** The task the side pane shows, if any. */
  shown: string | undefined;
  /** The profile card beside the tiles. */
  profileCard: ReactNode;
}) {
  const flow = useAddFlow();
  const { text, links, mine, paste, rows, reading, options, looking, busy, cardLink } = flow;
  const s = useStore();
  const x = useText();
  const side = usePastePane();
  const { plan, waiting } = answer;
  const plans = plan?.planned ?? [];
  // Under each option an add of the paste holds another value of, which
  // links that is and its value.
  const notes = pasteNotes(x, options.differs, rows, (key) => profileNameOf(x.t, s.profiles, key));
  const several = paste.length > 0 && !pasteIsOne(paste);
  // The paste's one link, while the box stands for it.
  const t = mine && rows.length === 1 ? rows[0] : undefined;
  const offered = (code: string) => mine && pasteActions(paste, code).length > 0;
  // What the box's link names before its look-up says, as `plan` reads it: none while the
  // answer standing is still the previous link's.
  const first = plans[0]?.input;
  const current = links.length === 1 ? links[0] : linksIn(cardLink ?? "")[0];
  const ip =
    first === undefined
      ? undefined
      : t
        ? JSON.stringify(first.input) === JSON.stringify(t.input)
          ? first
          : undefined
        : first.input._tag === "link" && first.input.url === current
          ? first
          : undefined;
  const found = t !== undefined && !looksUp(t);
  const kind: Kind =
    links.length > 1
      ? "several"
      : !mine && links.length === 0 && cardLink === undefined
        ? "none"
        : ip?.names === "unsaid"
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
  const verdict =
    ip?.verdict && (t === undefined || JSON.stringify(ip.input) === JSON.stringify(t.input))
      ? ip.verdict
      : undefined;
  // A verdict's Show opens the copy in Downloads in the details.
  const show = (task: string) => onChoose([task], task);
  const missing = missingOf(t);
  // What the Download keeps of a list: the core's count of its accept, else the load limit.
  const accepts = pasteActions(paste, "accept");
  const kept = mine ? summed(accepts.map((a) => a.action)).count : undefined;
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
  const choosable = mine
    ? (!flow.known && !failed) || asking.length > 0
    : links.length > 0 || cardLink !== undefined;
  const chooseNow = () =>
    kind === "both" && (!mine || offered("choose_item") || offered("keep_list"))
      ? setWhich(true)
      : press({ choose: "one" });
  // Enter in the box.
  useEffect(() => {
    const on = () => chooseNow();
    window.addEventListener(CHOOSE, on);
    return () => window.removeEventListener(CHOOSE, on);
  });
  // A link whose add repeats a video, where the core offers Download again: that, which makes
  // another copy unasked. Before its look-up, as the plan of a link naming just the video offers
  // it, its main tile being the video; pressed, it waits for the look-up's own.
  const again = mine
    ? offered("download_again")
    : kind === "item" && (ip?.actions ?? []).some((a) => a.code === "download_again");
  const inDownloads = verdict?._tag === "in_downloads";
  const mainPress: Press =
    kind === "unsaid"
      ? { code: "download_one" }
      : again
        ? { code: "download_again" }
        : { code: "accept" };
  useCommand("add.now", () => press(mainPress), {
    area: box,
    enabled: () => can(mainPress.code),
  });
  useCommand("add.choose", chooseNow, {
    area: box,
    enabled: () => !busy && (choosable || (!mine && several && links.length === 0)),
  });
  const pausedPress: Code =
    kind === "unsaid" ? "download_one_paused" : again ? "download_again_paused" : "answer_paused";
  useCommand("add.paused", () => press({ code: pausedPress }), {
    area: box,
    enabled: () => can(pausedPress),
  });

  // The words of the list, its tile and its how many.
  const theList = x.t("add.bar.theList", { kind: listKind ?? "playlist" });
  const keptOf = (n: number | undefined) =>
    total !== undefined && n !== undefined
      ? n >= total
        ? x.t("add.does.listAll", { total })
        : x.t("add.does.listFirstOf", { kept: n, total })
      : n !== undefined && kept !== undefined
        ? x.t("add.does.listFirst", { kept: n })
        : limit === "all"
          ? x.t("add.does.listWhole")
          : limit === undefined
            ? x.t("add.does.listFirstSome", { word })
            : x.t("add.does.listUpTo", { limit });
  const listClause = keptOf(kept);
  type PausedCode =
    | "answer_paused"
    | "download_item_paused"
    | "download_one_paused"
    | "download_again_paused";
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
  const hint = downloadHint(x.t, p);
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
      disabled={!can(o.pr)}
      onClick={() =>
        press({ code: o.pr, ...(o.howMany === undefined ? {} : { howMany: o.howMany }) })
      }
      more={x.t("add.bar.more", { tile: o.title })}
      menu={
        o.list
          ? howManyMenu
          : pausedOf(
              o.paused ?? "answer_paused",
              // Several links add them all; any other tile adds one.
              x.t(
                kind === "several" && (o.paused === undefined || o.paused === "answer_paused")
                  ? "add.pausedHint"
                  : "add.pausedVideoHint",
              ),
            )
      }
      {...(o.main && kind !== "none" ? { buttonRef: download } : {})}
    />
  );
  // The tiles, which keep their places from the link on: only their titles follow what is found.
  let tiles: ReactElement | ReadonlyArray<ReactElement>;
  let does: ReactNode = null;
  if (kind === "both") {
    tiles = [
      tile(
        {
          title: x.t("add.bar.thisOne", { word }),
          hint: x.t("add.downloadVideoHint", { kind: listKind ?? "playlist" }),
          pr: "download_item",
          main: false,
          paused: "download_item_paused",
        },
        "item",
      ),
      tile(
        { title: theList, pr: "accept", main: true, list: true, icon: ListVideo, keys: true },
        "list",
      ),
    ];
    does = x.t("add.does.both", { word, list: theList, does: listClause });
  } else if (kind === "unsaid") {
    const isList = found && isListRow(t);
    const isItem = found && !isList;
    tiles = [
      tile(
        {
          title: isList
            ? x.t("add.bar.firstOne", { word })
            : isItem
              ? x.t("add.bar.download")
              : x.t("add.bar.oneItem", { images: listKind === "gallery" ? "yes" : "no" }),
          pr: "download_one",
          paused: "download_one_paused",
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
              : kept !== undefined
                ? x.t("add.bar.firstN", { count: kept })
                : x.t("add.bar.aList", { images: listKind === "gallery" ? "yes" : "no" })
            : isItem
              ? x.t("add.bar.notAList")
              : x.t("add.bar.aList", { images: listKind === "gallery" ? "yes" : "no" }),
          pr: "accept",
          main: false,
          list: !isItem,
          icon: isItem ? Clapperboard : ListVideo,
        },
        "list",
      ),
    ];
    does = isList
      ? x.t("add.does.unsaidList", { does: listClause })
      : isItem
        ? x.t("add.does.unsaidItem")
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
        ? x.t("add.does.list", { does: listClause })
        : kind === "item"
          ? again
            ? x.t(inDownloads ? "add.does.inDownloads" : "add.does.had")
            : x.t("add.does.item")
          : kind === "several"
            ? x.t("add.does.several", { count: links.length })
            : null;
  }
  if (missing) does = x.t("add.does.missing");
  if (kind === "none" || failed) does = null;
  const typedOne = !mine && cardLink === undefined && links.length === 1 ? sayOf(ip) : undefined;
  // What the core left out of the last Download: in the paste's pane while it is open, as it
  // covers the bar on a narrow window, else under the tiles.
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
      {cardLink !== undefined ? (
        <AddCard
          t={t}
          link={cardLink}
          kind={listKind}
          verdict={ownVerdict && repeatNote !== undefined ? undefined : verdict}
          show={show}
        />
      ) : null}
      {typedOne ? (
        <p
          className="flex flex-wrap items-center gap-2 px-1 text-xs text-muted-foreground"
          role="status"
        >
          <Said said={typedOne} show={show} />
        </p>
      ) : null}
      {links.length > 1 ? (
        <div inert={waiting} className={cn("transition-opacity", waiting && plan && "opacity-60")}>
          <TypedLinks plans={plans} show={show} />
        </div>
      ) : text.trim() && !links.length && !mine && !looking && cardLink === undefined ? (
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
          profile={profileCard}
        />
      )}
      <AddFoot
        empty={kind === "none"}
        says={
          repeatNote && !paneSays ? (
            <DoesLine>{repeatNote}</DoesLine>
          ) : does && !sizing ? (
            <DoesLine>{does}</DoesLine>
          ) : null
        }
      >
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
            title={x.t("add.bar.chooseFirst")}
            hint={x.t("add.bar.chooseFirstHint")}
            keys={keysOf("add.choose")}
            disabled={busy || !choosable}
            onClick={() => press({ choose: "one" })}
          />
        )}
        <RowTile
          icon={ClipboardList}
          title={x.t("several.button")}
          hint={x.t("several.buttonHint")}
          pressed={side.shows === "several"}
          onClick={onSeveral}
        />
      </AddFoot>
      {several ? (
        <SeveralPaste
          paste={paste}
          rows={rows}
          reading={reading}
          plans={links.length ? [] : plans}
          shown={shown}
          busy={busy}
          options={options}
          run={flow.sendPaste}
          sizing={sizing !== undefined}
          download={download}
          onChoose={(id) => onChoose(asking, id)}
          onShow={show}
          onEdit={onEdit}
          {...(paneSays ? { said: repeatNote } : {})}
        />
      ) : reading && mine ? null : reading ? (
        <ReadingLinks />
      ) : null}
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
  plans,
  shown,
  busy,
  options,
  run,
  sizing,
  download,
  onChoose,
  onShow,
  onEdit,
  said,
}: {
  paste: ReadonlyArray<Add>;
  rows: ReadonlyArray<Task>;
  reading: boolean;
  /** The plans of the paste's links, each by its row's place; none while the box holds links of its own. */
  plans: ReadonlyArray<Planned>;
  shown: string | undefined;
  busy: boolean;
  options: ReturnType<typeof usePasteOptions>;
  run: (code: Code) => void;
  /** The size question stands in the bar's tiles' place. */
  sizing: boolean;
  download: RefObject<HTMLButtonElement | null>;
  onChoose: (id: string) => void;
  /** Opens a task in Downloads, as a row's Already in Downloads offers. */
  onShow: (task: string) => void;
  onEdit: () => void;
  /** What the core left out of the last Download, which the pane says over its rows. */
  said?: ReactNode;
}) {
  const x = useText();
  const s = useStore();
  const side = usePastePane();
  // What the core says a new add of each row's link would repeat, from its
  // plan, while the answer is for the row's link, not one kept from before.
  const verdicts = new Map(
    rows.flatMap((t, i) => {
      const ip = plans[i]?.input;
      return ip?.verdict && JSON.stringify(ip.input) === JSON.stringify(t.input)
        ? [[t.ref.id, ip.verdict] as const]
        : [];
    }),
  );
  const accepts = pasteActions(paste, "accept");
  const starts = downloadsOf(accepts.map((a) => a.action));
  const can = accepts.length > 0 && starts !== 0 && options.settled && !busy;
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
      onClick={() => run("accept")}
      more={x.t("add.moreWays")}
      menu={(close) => (
        <PausedItem
          hint={x.t(starts === 1 ? "add.pausedVideoHint" : "add.pausedHint")}
          onClick={() => {
            close();
            run("answer_paused");
          }}
        />
      )}
    />
  );
  return (
    <>
      <PasteSummary
        figures={figures}
        rows={rows}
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
            figures={figures}
            notAdded={notAdded}
            kinds={new Map(rows.map((t, i) => [t.ref.id, plans[i]?.input?.list?.kind]))}
            verdicts={verdicts}
            show={onShow}
            had={
              new Set(
                rows.flatMap((t) => {
                  const l = t.summary?.list;
                  const total = l?.total;
                  const all =
                    l !== undefined
                      ? total !== undefined && total > 0 && (l.had ?? 0) >= total
                      : verdicts.has(t.ref.id);
                  return all ? [t.ref.id] : [];
                }),
              )
            }
            shown={shown}
            onChoose={onChoose}
            onEdit={onEdit}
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
 * pane, as All choices… opens it: what Save would keep, then the everyday
 * choices and the rest folded by group. `linked`: the plan is of links, the
 * paste's or the typed; else of the options alone.
 */
function PasteChoices({
  answer,
  linked,
  options,
  paste,
  rows,
  one,
  covers,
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
   * The downloads the choices reach, as the profile card counts them; a
   * list the core hasn't counted yet reaches every entry it will start.
   */
  covers: Covers;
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
    first?.choices,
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
                    changes: new Intl.ListFormat(x.lang).format(
                      g.changes.map((k) =>
                        x.t(codeKey("value", `ChoiceKey.${k}`), { defaultValue: k }),
                      ),
                    ),
                  }),
                )
                .join(" "),
            })}
          </p>
        ) : (
          <SaveOffer
            downloads={covers}
            actions={offers.plan?.actions ?? []}
            onBack={() => options.change({})}
          />
        )}
        <EverydayChoices
          downloads={covers}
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

// What `plan` makes of several typed links, asking no site: a line each.
function TypedLinks({
  plans,
  show,
}: {
  plans: ReadonlyArray<Planned>;
  /** Opens a task in Downloads, as a link's Already in Downloads offers. */
  show: (task: string) => void;
}) {
  const x = useText();
  return (
    // Past four and a half links it scrolls, the cut row saying there are more.
    <ul className="flex max-h-28 flex-col divide-y overflow-y-auto rounded-md border bg-background">
      {plans.map((q, n) => {
        const i = q.input;
        if (!i) return null;
        const said = sayOf(i);
        return (
          <li
            key={n}
            className={cn(
              "flex items-start gap-3 px-3 py-1 text-xs",
              (!i.taken || i.repeatOf !== undefined) && "text-muted-foreground",
            )}
          >
            <span className="w-4 shrink-0 text-end text-xs tabular-nums text-muted-foreground">
              {x.number(n + 1)}
            </span>
            <span className="w-20 shrink-0 truncate text-xs font-medium">
              {i.site ? x.name.site(i.site) : x.t("add.noSite")}
            </span>
            {/* What the plan says goes under the link, wrapped, so a long title never hides it. */}
            <span className="min-w-0 flex-1">
              {i.input._tag === "file" ? (
                <PathEnd path={i.input.path} className="block text-xs" />
              ) : (
                <span className="block truncate font-mono text-xs">
                  <bdi dir="ltr">
                    {i.input._tag === "link"
                      ? i.input.url
                      : i.input._tag === "result"
                        ? i.input.id
                        : i.input.tag}
                  </bdi>
                </span>
              )}
              {said ? (
                <span className="flex flex-wrap items-center gap-2 text-xs [overflow-wrap:anywhere]">
                  <Said said={said} show={show} />
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

type Say =
  | { readonly _tag: "repeat"; readonly n: number }
  | { readonly _tag: "notTaken"; readonly why?: InputPlan["ignored"] }
  | { readonly _tag: "list"; readonly kind: string; readonly verdict: Verdict | undefined }
  | { readonly _tag: "verdict"; readonly verdict: Verdict };
// What a typed link's plan says worth showing: a repeat of an earlier one,
// a link no site takes, with the core's reason when it gives one, as the
// look-up's toast will, a list, or what a new add of it would repeat.
const sayOf = (i: InputPlan | undefined): Say | undefined => {
  if (i === undefined) return undefined;
  if (i.repeatOf !== undefined) return { _tag: "repeat", n: i.repeatOf + 1 };
  if (!i.taken) return { _tag: "notTaken", why: i.ignored };
  // A link that doesn't say, whose site reads it as a list, such as a gallery, says that kind.
  if (i.names === "list" || (i.names === "unsaid" && i.list !== undefined))
    return { _tag: "list", kind: i.list?.kind ?? "other", verdict: i.verdict };
  return i.verdict ? { _tag: "verdict", verdict: i.verdict } : undefined;
};
function Said({ said, show }: { said: Say; show: (task: string) => void }) {
  const x = useText();
  switch (said._tag) {
    case "repeat":
      return <>{x.t("add.repeat", { n: said.n })}</>;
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

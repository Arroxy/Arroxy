// Adding: a paste bar on the queue. A paste (into the box, anywhere in the
// window, or by Paste) looks its links up at once: the bar plans the links
// with its options and sends the plan's Look up, so one add of them waits,
// quietly, for its Download. A paste of several links some of which no
// known site claims opens Several links with them instead, as its button
// does with nothing in it, so the person ticks what to look up. The paste the bar shows is
// the core's: this device's look-up adds still waiting, each link's
// task while it is still looked up, so a reload, a second window or
// a Download from elsewhere shows the same. Links typed into the box show
// what `plan` makes of each, asking no site, until Look up (or Enter) looks
// them up; the links a look-up leaves out, the bar names with the core's
// reasons, and a link leading to the same download as another shows under
// it. Download and Add without starting send each add's own action;
// the box's ✕ clears what was typed, else sends each add's Clear; Choose… opens the paste's questions in the side pane,
// one at a time. A paste of one link holds its buttons on its row
// instead: a video's, a list's, or both for a video in a list,
// each one the core offers. The bar is one card: the link field on top,
// the settings line under it (`QuickSettings`), whose picker's All
// choices… opens every choice of the paste, or of the next look-up, in
// the side pane.
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ClipboardPaste,
  Download,
  Link as LinkIcon,
  ListChecks,
  ListPlus,
  ListVideo,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { keysText, Shortcut } from "@/components/shortcut";
import { type Area, keysOf, useArea, useCommand } from "@/commands/dispatch";
import { Hinted } from "@/components/hint";
import { Pane, PaneForm } from "@/components/pane";
import { SizeAsk } from "@/components/size-ask";
import { type Draft, useLayerName } from "@/screens/choices/ChoiceEditor";
import { EverydayChoices } from "@/screens/choices/EverydayChoices";
import { SaveOffer } from "@/screens/choices/SaveOffer";
import { useMakeDefault } from "@/view/makeDefault";
import { usePastePane } from "@/screens/queue/pastePane";
import { SeveralLinksButton, SeveralLinksPane } from "@/screens/queue/SeveralLinks";
import { emptyDraft, readFiles, type SeveralDraft, wantsSeveral, withFiles } from "@/view/several";
import { changedChoices } from "@/view/slots";
import { QuickSettings } from "@/screens/queue/QuickSettings";
import type { Covers } from "@/screens/queue/SiteProfile";
import { useForget } from "@/screens/signins/SiteProfiles";
import {
  type Action,
  type Add,
  type Plan,
  type PlanPayload,
  type Task,
  usePaste,
  useStore,
} from "@/store";
import { codeKey } from "@arroxy/client/text";
import { useText } from "@/i18n";
import { type PlanWait, usePlanWait, useWaited } from "@/view/plan";
import { useKept } from "@/view/kept";
import { resolvedNow } from "@/view/question";
import { beneathFrom } from "@/view/choices";
import { hasTitle, inputText, questionOf, titleOf } from "@/view/task";
import { useTaskOffer } from "@/view/detail";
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
  pasteRepeats,
  listDownloadWords,
  usePasteOptions,
} from "@/view/paste";
import { type Size, sizeSkipped, sizeYes } from "@/view/size";
import { useAct, useActionText } from "@/view/action";
import { useValueText } from "@/screens/choices/ChoiceEditor";
import { activeProfileOf, profileName, profileNameOf } from "@/view/profile";
import { type PasteSite, profileLine, shownProfileOf } from "@/view/siteProfile";
import { SaidLines } from "@/view/said";
import type { Toast } from "@/store";
import { unsavedBy, unsavedToast } from "@/view/refused";
import { cn } from "@/lib/utils";
import { isListRow, looksUp, PasteRow } from "./PasteRow";
import { usePasteTasks } from "@/view/pasteTasks";
import { PastePane, PasteSummary, ReadingLinks } from "./PasteOfSeveral";
import { linksIn } from "@arroxy/client/links";

type Planned = Plan["planned"][number];
/** What the paste's buttons send: each add's own action under this code. */
type Code = "accept" | "answer_paused" | "download_item" | "download_item_paused" | "keep_list";

/**
 * `onChoose`: opens the questions of these tasks, the paste's, in the side
 * pane, at the one `at` when given. `shown`: the task the side pane shows, if any.
 */
// Whether any pane is open: every pane, the window's own such as Feedback and
// the profile editor included, is a `Pane`.
const paneOpen = () => document.querySelector("[data-pane]") !== null;

export function PasteBar({
  onChoose,
  shown,
}: {
  onChoose: (ids: ReadonlyArray<string>, at?: string) => void;
  shown?: string | undefined;
}) {
  const s = useStore();
  const x = useText();
  const [text, setText] = useKept("add.text", "");
  // The options the next look-up takes, kept while the window shows another
  // screen; once a paste shows, it holds them, so the draft goes.
  const [draft, setDraft] = useKept<Draft>("add.draft", {});
  const paste = usePaste();
  const { rows, known, reading } = usePasteTasks(paste);
  const clear = pasteActions(paste, "clear");
  const options = usePasteOptions(paste, draft, setDraft, s);
  // How many links the paste holds now, which a toast names once a new paste or Clear sets it
  // aside; and that count for the paste a look-up from this window is replacing, until the new
  // paste shows.
  const linksNow = useRef(0);
  linksNow.current =
    pasteFigures(paste)?.links ?? paste.reduce((n, a) => n + a.spec.inputs.length, 0);
  const replacing = useRef<{ count: number; before: ReadonlySet<string> } | undefined>(undefined);
  // A paste the user changed, set aside by the new one, can come back until the core's time:
  // the new paste offers its Undo, maybe only once it has set the old one aside, and the toast
  // carries it for as long. Until then both may show; the wait ends with an Undo, the next
  // look-up, or no paste left.
  const pasteKeys = paste.map((a) => a.ref.key).join();
  const fresh = replacing.current
    ? paste.filter((a) => !replacing.current!.before.has(a.ref.key))
    : [];
  const undoNow = undoOf(fresh.flatMap((a) => a.actions as ReadonlyArray<Action>));
  useEffect(() => {
    const was = replacing.current;
    if (was === undefined) return;
    if (!paste.length) return void (replacing.current = undefined);
    if (!undoNow) return;
    replacing.current = undefined;
    s.toast({
      key: "pastePane.replaced",
      values: { count: was.count },
      actions: [undoNow],
      ...untilOf(undoNow),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the new paste shows and offers Undo
  }, [pasteKeys, undoNow?.code]);
  /** Clears the paste; one the user changed is set aside, and the toast offers its Undo for as long. */
  const clearPaste = async () => {
    const count = linksNow.current;
    const reports = await Promise.all(
      clear.map((a) =>
        s.send(a.action).catch((e: unknown) => {
          s.toast(unsavedToast(unsavedBy(e)));
          return undefined;
        }),
      ),
    );
    const undo = undoOf(
      reports.flatMap((r) =>
        (r?.results ?? []).flatMap((q) => (q.actions ?? []) as ReadonlyArray<Action>),
      ),
    );
    if (undo)
      s.toast({
        key: "pastePane.cleared",
        values: { count },
        actions: [undo],
        ...untilOf(undo),
      });
  };
  const ref = useRef<HTMLTextAreaElement>(null);
  const [looking, setLooking] = useState(false);
  // A look-up of several links from this window shows its paste in the side pane once it
  // shows, unless the person opened Several links since the look-up began; the pane goes
  // once no paste of several links is left to show. `openPaste` holds `composerOpened` as
  // it was when that look-up began.
  const openPaste = useRef<number | undefined>(undefined);
  const composerOpened = useRef(0);
  const severalPasted =
    paste.length > 1 || (paste.length === 1 && paste[0]!.spec.inputs.length > 1);
  useEffect(() => {
    if (!severalPasted) return void side.hide("paste");
    const at = openPaste.current;
    if (at === undefined) return;
    openPaste.current = undefined;
    if (at === composerOpened.current) side.show("paste");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the paste shows or goes
  }, [paste.map((a) => a.ref.key).join(), severalPasted]);
  // A Download or Add without starting on its way, while the paste can't be cleared.
  const [busy, setBusy] = useState(false);
  // What the last look-up left out, and why, until dismissed, the box's text
  // changed or the next look-up: kept beside the paste rather than in a
  // toast over the window.
  const [said, setSaid] = useState<Omit<Toast, "id">>();
  const act = useAct();
  const actionText = useActionText();
  const lookingNow = useRef(false);
  const textNow = useRef(text);
  textNow.current = text;
  // Several links' composer, in the side pane, and its draft, the window's own.
  const side = usePastePane();
  useEffect(() => {
    if (side.shows === "several") composerOpened.current += 1;
  }, [side.shows]);
  // A pasted link's Download in the pane waits while the bar's change is on its way.
  const { setWriting } = side;
  useEffect(() => {
    setWriting(!options.settled);
    return () => setWriting(false);
  }, [options.settled, setWriting]);
  const [several, setSeveral] = useKept<SeveralDraft>("add.several", emptyDraft);
  const severalNow = useRef(several);
  severalNow.current = several;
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
        setSeveral(withFiles(severalNow.current, read));
        show("several");
      });
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `setSeveral` is the kept draft's, stable
  }, [show]);
  /**
   * Sends one look-up of `links` with the bar's options, quietly, since the
   * rows show what it made and the core's toast what it left out; whether
   * the core added any. Unless `ticked` (the person chose these links in
   * Several links), several links some of which no known site claims go to
   * Several links instead, unsent, which `"several"` says.
   */
  const send = async (
    links: ReadonlyArray<string>,
    ticked: boolean,
  ): Promise<"added" | "none" | "several"> => {
    let out: "added" | "none" | "several" = "none";
    const opened = composerOpened.current;
    const inputs = links.map((url) => ({ _tag: "link" as const, url }));
    await options.lookUp(async (choices, profile) => {
      const plan = await s.plan({
        of: {
          _tag: "add",
          inputs,
          choices,
          ...(profile === undefined ? {} : { profile: profile as never }),
        },
        light: true,
      } as PlanPayload);
      if (!ticked && wantsSeveral(plan.inputs ?? [])) {
        out = "several";
        return [];
      }
      const look = plan.actions?.find((a) => a.code === "look_up");
      // Set before sending: the watch may show the new paste before the add's answer comes.
      openPaste.current = links.length > 1 ? opened : undefined;
      replacing.current = paste.length
        ? { count: linksNow.current, before: new Set(paste.map((p) => p.ref.key)) }
        : undefined;
      const sent = look
        ? await s.send(look, [], { quiet: true }).catch((e: unknown) => {
            openPaste.current = undefined;
            throw e;
          })
        : undefined;
      setSaid(sent?.said);
      const added = sent?.added ?? [];
      if (!added.length) {
        openPaste.current = undefined;
        replacing.current = undefined;
      }
      out = added.length ? "added" : "none";
      return added;
    });
    return out;
  };
  /**
   * Looks the links in `pasted` up (`send`). Every link stays in the box,
   * after what was typed there, when the core added none or the look-up
   * failed; a text with no link goes into the box, which says so, and so
   * does a paste while a look-up is on its way, after it. A text Several
   * links takes goes there, after what its box holds, and the bar's box
   * keeps what was typed.
   */
  const lookUp = async (pasted: string, typed: string) => {
    const links = linksIn(pasted);
    const before = textNow.current;
    // What went into the box while the look-up was on its way stays, last.
    const keep = (left: ReadonlyArray<string>) => {
      const now = textNow.current;
      const since = now.startsWith(before) ? now.slice(before.length) : "";
      setText([typed.trim(), ...left, since.trim()].filter(Boolean).join("\n"));
    };
    if (!links.length || lookingNow.current)
      return void setText([typed.trim(), pasted.trim()].filter(Boolean).join("\n"));
    lookingNow.current = true;
    setLooking(true);
    setSaid(undefined);
    try {
      const sent = await send(links, false);
      if (sent === "several") {
        const d = severalNow.current;
        setSeveral({ ...d, text: [d.text.trim(), pasted.trim()].filter(Boolean).join("\n") });
        side.show("several");
        keep([]);
      } else keep(sent === "added" ? [] : links);
    } catch (e) {
      keep(links);
      s.toast(unsavedToast(unsavedBy(e)));
    } finally {
      lookingNow.current = false;
      setLooking(false);
      // Back to the box for the next paste, unless the person moved on meanwhile.
      const el = document.activeElement;
      if (el === null || el === document.body || el === ref.current) ref.current?.focus();
    }
  };
  /**
   * Several links' Look up: the ticked links, as one paste. The composer
   * closes and its draft empties at once, so one opened while the look-up is
   * on its way starts empty and no late answer closes it. When the core
   * added none, the draft comes back, before anything put in the composer
   * meanwhile, and the composer opens again unless a pane is open.
   */
  const lookUpTicked = async (links: ReadonlyArray<string>) => {
    if (lookingNow.current) return;
    const asked = severalNow.current;
    setSeveral(emptyDraft);
    side.hide("several");
    lookingNow.current = true;
    setLooking(true);
    setSaid(undefined);
    let added = false;
    try {
      added = (await send(links, true)) === "added";
    } catch (e) {
      s.toast(unsavedToast(unsavedBy(e)));
    } finally {
      lookingNow.current = false;
      setLooking(false);
    }
    if (added) return;
    const now = severalNow.current;
    setSeveral(
      withFiles(
        {
          ...asked,
          text: [asked.text.trim(), now.text.trim()].filter(Boolean).join("\n"),
          turned: { ...asked.turned, ...now.turned },
        },
        now.files,
      ),
    );
    if (!paneOpen()) side.show("several");
  };
  const lookUpNow = useRef(lookUp);
  lookUpNow.current = lookUp;
  // A paste anywhere in the window that no other field takes is the bar's.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
      void lookUpNow.current(e.clipboardData?.getData("text") ?? "", textNow.current);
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
    const held = new Set(linksIn(textNow.current));
    const fresh = offered.filter((link) => !held.has(link));
    if (!fresh.length) return;
    const before = textNow.current;
    const after = [before.trim(), ...fresh].filter(Boolean).join("\n");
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
          if (textNow.current === after && !lookingNow.current) setText(before);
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
    await lookUp(got, text);
  };
  const typed = text.trim().length > 0;
  // `coming`: a look-up's add answered before its paste shows, which the box's emptying must not close the panel for.
  const open = typed || options.coming || rows.length > 0 || paste.length > 0;
  // The panel's keys (Cmd+Enter downloads) work anywhere in the add box, the link box included.
  const box = useArea<HTMLDivElement>("paste");
  const links = typed ? linksIn(text) : [];
  // The profile the bar names, the paste's own pick or one held for the
  // next look-up; else none, and each link gets its site's or the device's.
  const named = options.named;
  // What the core says the typed links, else the paste's, else the options
  // alone, would make with these options and this profile. The last answer
  // stands while the next is on its way, so an edit never flashes the bar
  // empty.
  const shownLinks = links.length
    ? links.map((url) => ({ _tag: "link" as const, url }))
    : rows.map((t) => t.input);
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
    ]),
    true,
  );
  const plans = answer.plan?.planned ?? [];
  const line = profileLine(plans, s.sites);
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
  // What the settings line and All choices… reach: the links typed, while
  // they are what the plan is of, else the paste's downloads; a list's link
  // uncounted.
  const covers = links.length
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
    <AddBox
      root={{
        ...box,
        className: cn(open && "max-h-[80svh] overflow-y-auto bg-muted/30"),
      }}
      field={
        <LinkField
          ref={ref}
          value={text}
          // What the user types leaves the last look-up behind, and what it left out with it.
          onChange={(e) => {
            setText(e.target.value);
            setSaid(undefined);
          }}
          onPaste={(e) => {
            e.preventDefault();
            void lookUp(e.clipboardData.getData("text"), text);
          }}
          // The box's own Enter looks its links up; Shift+Enter starts a line.
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (typed) void lookUp(text, "");
          }}
          readOnly={looking}
          rows={typed ? Math.min(8, text.split("\n").length) : 1}
          placeholder={x.t(narrow ? "add.placeholderNarrow" : "add.placeholder")}
        />
      }
      trailing={
        <>
          {typed || clear.length ? (
            <Hinted
              hint={x.t(typed ? "add.clear" : "add.clearPaste")}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className="mt-1"
                  aria-label={x.t(typed ? "add.clear" : "add.clearPaste")}
                  disabled={looking || busy}
                  onClick={() => {
                    if (typed) {
                      setText("");
                      setSaid(undefined);
                    } else void clearPaste();
                    ref.current?.focus();
                  }}
                />
              }
            >
              <X aria-hidden />
            </Hinted>
          ) : null}
          {typed ? null : (
            <>
              <PasteButton disabled={looking} onClick={() => void pasteClipboard()} />
              <SeveralLinksButton
                pressed={side.shows === "several"}
                onClick={() => side.show(side.shows === "several" ? undefined : "several")}
              />
            </>
          )}
        </>
      }
      settings={
        <QuickSettings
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
      hint={open ? null : <AddHint narrow={narrow} />}
    >
      {said ? (
        <div
          role="status"
          className="mt-2 flex items-start gap-2 rounded-md border bg-background px-3 py-2 text-sm"
        >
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
              setSaid(undefined);
              ref.current?.focus();
            }}
          >
            <X aria-hidden />
          </Button>
        </div>
      ) : null}
      {open ? (
        <Panel
          typed={typed}
          links={links}
          answer={answer}
          paste={paste}
          rows={rows}
          known={known}
          reading={reading}
          box={box}
          options={options}
          looking={looking}
          busy={busy}
          setBusy={setBusy}
          onLookUp={() => void lookUp(text, "")}
          focusBox={() => ref.current?.focus()}
          field={ref}
          onEnded={() => {
            // The choices were the paste's: once it is downloaded, they go.
            side.hide("choices");
            ref.current?.focus();
          }}
          onChoose={onChoose}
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
        />
      ) : null}
      {side.shows === "choices" && side.slot
        ? createPortal(
            // What is drawn into the pane takes the form the pane shows in.
            <PaneForm.Provider value={side.form}>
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
            </PaneForm.Provider>,
            side.slot,
          )
        : null}
      {side.shows === "several" && side.slot
        ? createPortal(
            // What is drawn into the pane takes the form the pane shows in.
            <PaneForm.Provider value={side.form}>
              <SeveralLinksPane
                draft={several}
                setDraft={setSeveral}
                waiting={paste.reduce((n, a) => n + a.spec.inputs.length, 0)}
                looking={looking}
                onLookUp={lookUpTicked}
                onClose={() => side.hide("several")}
              />
            </PaneForm.Provider>,
            side.slot,
          )
        : null}
    </AddBox>
  );
}

/**
 * The bar's frame: the link field with its buttons, the settings line under
 * it, and the hint, in the one card the queue shows above its list; what the
 * bar says and opens under it is `children`.  The demonstration on first
 * start's last screen draws this same frame.
 */
export function AddBox({
  root,
  field,
  trailing,
  settings,
  hint,
  children,
}: {
  root?: React.HTMLAttributes<HTMLDivElement>;
  field: ReactNode;
  trailing: ReactNode;
  settings: ReactNode;
  hint: ReactNode;
  children?: ReactNode;
}) {
  const { className, ...props } = root ?? {};
  return (
    <div
      {...props}
      // A container, so where the bar is narrow its buttons give the link box their width.
      className={cn("@container/paste shrink-0 border-b px-4 py-3", className)}
    >
      <div className="rounded-lg border bg-card">
        <div className="flex items-start gap-2 py-2 ps-3.5 pe-2">
          <LinkIcon className="mt-2 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {field}
          {trailing}
        </div>
        {settings}
      </div>
      {hint}
      {children}
    </div>
  );
}

/** The bar's box for links. */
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
      className="min-h-0 resize-none border-0 bg-transparent px-0 py-1 text-[15px] shadow-none placeholder:indent-0.5 focus-visible:ring-0 dark:bg-transparent"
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
      <span className="@max-xl/paste:sr-only">{x.t("add.paste")}</span>
    </Hinted>
  );
}

/** The line under the bar's card, which says Paste works anywhere in the window. */
export function AddHint({ narrow }: { narrow: boolean }) {
  const x = useText();
  return (
    <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
      {/* The keys sit inside the sentence, where the catalog's {keys} puts them, and the
          sentence wraps as one line of text, never as blocks split at the keys. */}
      {x
        .t(narrow ? "add.hintNarrow" : "add.hint", { keys: "\u0001" })
        .split("\u0001")
        .flatMap((part, i) =>
          i === 0 ? [part] : [<Shortcut key={i} keys="Mod+V" className="align-middle" />, part],
        )}
    </p>
  );
}

function Panel({
  typed,
  links,
  answer,
  paste,
  rows,
  known,
  reading,
  box,
  options,
  looking,
  busy,
  setBusy,
  onLookUp,
  focusBox,
  field,
  onEnded,
  onChoose,
  onEdit,
  shown,
}: {
  /** Whether the box holds text. */
  typed: boolean;
  /** The links typed into the box, not looked up yet. */
  links: ReadonlyArray<string>;
  /** What the core says the typed links, else the paste's, would make. */
  answer: PlanWait;
  /** The paste: this device's look-up adds still waiting, oldest first. */
  paste: ReadonlyArray<Add>;
  /** The paste's links, each its task while it is still looked up. */
  rows: ReadonlyArray<Task>;
  /** The paste's own watch has answered, so a link with no row is one the add left out. */
  known: boolean;
  /** No row has come yet and the paste's own watch has not answered: the links are being read. */
  reading: boolean;
  /** The add box, where the panel's keys work. */
  box: Area;
  /** The options the paste, else the next look-up, takes. */
  options: ReturnType<typeof usePasteOptions>;
  /** A look-up is on its way. */
  looking: boolean;
  /** Download or Add without starting is on its way. */
  busy: boolean;
  setBusy: (busy: boolean) => void;
  /** Looks the typed links up. */
  onLookUp: () => void;
  /** Where focus goes once what had it is gone: the link box, for the next paste. */
  focusBox: () => void;
  /** The link box itself. */
  field: RefObject<HTMLTextAreaElement | null>;
  /** This bar downloaded the paste. */
  onEnded: () => void;
  /** Opens these tasks' questions in the side pane. */
  onChoose: (ids: ReadonlyArray<string>, at?: string) => void;
  /** Opens Several links with the paste's links. */
  onEdit: () => void;
  /** The task the side pane shows, if any. */
  shown: string | undefined;
}) {
  const s = useStore();
  const x = useText();
  const act = useAct();
  const side = usePastePane();
  // The profile the paste's links get, as the core planned them.
  const p = activeProfileOf(
    s.profiles,
    shownProfileOf(answer.plan?.planned) ?? s.prefs.activeProfile,
  );
  const { plan, waiting } = answer;
  const plans = plan?.planned ?? [];
  const slow = useWaited(waiting && !plan && links.length > 0, 1000);
  // Under each option an add of the paste holds another value of, which
  // links that is and its value.
  const notes = pasteNotes(x, options.differs, rows, (key) => profileNameOf(x.t, s.profiles, key));
  const canLookUp = links.length > 0 && !looking && !waiting && plan?.actions !== undefined;
  // What Download and Add without starting send: each add's own, as its record offers it now.
  const accepts = pasteActions(paste, "accept");
  // How many downloads they start, as the core counts them: a list's link starts many.
  const starts = downloadsOf(accepts.map((a) => a.action));
  // Download waits for the options' writes to land, so it reads the add as they left it,
  // and is off while the core says it would start nothing.
  const can = accepts.length > 0 && starts !== 0 && options.settled;
  // The size question shown: each add it asked about with the size the
  // person saw, shown counted together. A yes reaches those adds only, each
  // echoing its own size, so the core takes an add only while it is no
  // bigger; one pasted since goes without a yes, and the core skips it with
  // its size, as one grown past it, for the window to ask about.
  const [sizeAsk, setSizing] = useState<{ code: Code; asked: ReadonlyMap<string, Size> }>();
  // A newer paste replaces the one it asked about, and the question goes with it.
  const sizing = sizeAsk && paste.some((a) => sizeAsk.asked.has(a.ref.key)) ? sizeAsk : undefined;
  // The ask hands focus back to the Download it stood in for, or to the link box.
  const download = useRef<HTMLButtonElement>(null);
  // The one link's Open button, which the row steps aside from while its pane is open.
  const openBtn = useRef<HTMLButtonElement>(null);
  // A paste of several's Choose…, which the row of the paste shows once no pane holds it.
  const chooseBtn = useRef<HTMLButtonElement>(null);
  const paneWas = useRef(shown);
  useEffect(() => {
    const was = paneWas.current;
    paneWas.current = shown;
    // The pane's own return target left with the row; once the row is back, focus goes to its
    // Open button, or the paste's Choose….
    if (was !== undefined && shown === undefined && document.activeElement === document.body)
      (openBtn.current ?? chooseBtn.current)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the pane's download changes
  }, [shown]);
  const run = async (code: Code, asked?: ReadonlyMap<string, Size>) => {
    const sends = pasteActions(paste, code);
    if (!sends.length) return;
    // One question for the whole paste, its downloads counted together.
    const asks = sends.filter((x) => x.action.size?.ask);
    if (!asked && asks.length)
      return setSizing({
        code,
        asked: new Map(asks.map((x) => [x.add.ref.key, x.action.size!])),
      });
    const yes = (x: (typeof sends)[number]) => {
      const seen = asked?.get(x.add.ref.key);
      return seen ? sizeYes(x.action, seen) : [];
    };
    setBusy(true);
    try {
      const sent = await Promise.allSettled(sends.map((x) => s.send(x.action, yes(x))));
      const reports = sent.map((r) => (r.status === "fulfilled" ? r.value : undefined));
      const sized = reports.flatMap((r, i) => {
        const z = sizeSkipped(r);
        return z ? [[sends[i]!.add.ref.key, z] as const] : [];
      });
      // Those the core skipped for their size it asks about again, once
      // the rest are confirmed as started.
      if (sized.length) setSizing({ code, asked: new Map(sized) });
      else setSizing(undefined);
      // What the core left out: each add's refusal, and the skips of each it answered.
      const refusals = sent.flatMap((r) => (r.status === "rejected" ? [unsavedBy(r.reason)] : []));
      const skips = reports.flatMap((r) =>
        (r?.results ?? []).flatMap((q) =>
          q.skipped.flatMap((k) => {
            if (k.code === "size_unconfirmed") return [];
            // Which download it is about, by the row its task has.
            const row = rows.find((t) => k.of._tag === "task" && t.ref.id === k.of.id);
            return [
              {
                kind: "skip" as const,
                code: k.code,
                params: k.params,
                message: k.message ?? k.code,
                ...(row ? { about: titleOf(row) } : {}),
              },
            ];
          }),
        ),
      );
      // An add that took it, if only in part, has started and leaves the paste.
      const done = sends.filter(
        (_, i) =>
          sent[i]?.status === "fulfilled" &&
          (reports[i]?.results ?? []).every((r) => r.outcome !== "refused"),
      );
      // A call that failed otherwise has no lines to give: it says why alone.
      const lines = [
        ...refusals.flatMap((w) => ("lines" in w ? w.lines : [])),
        ...(done.length ? [] : skips),
      ];
      if (lines.length) s.toast({ key: "toast.notSaved", lines });
      for (const reason of new Set(refusals.flatMap((w) => ("reason" in w ? [w.reason] : []))))
        s.toast(unsavedToast({ reason }));
      if (!done.length) return;
      onEnded();
      // The confirmation offers each add's Pause as it stands after its Download.
      const pauses = await Promise.all(
        done.map(({ add }) =>
          s.getAdd(add.ref.key).then(
            (r) => (r.actions as ReadonlyArray<Action>).find((b) => b.code === "pause"),
            () => undefined,
          ),
        ),
      );
      // A paste's Download says what it started and the unticked links it left out, as the core counts.
      const said = reports
        .flatMap((r) => [...(r?.notices ?? []), ...(r?.results ?? []).flatMap((q) => q.notices)])
        // A paste of one link keeps its own row's words.
        .find((n) => several && n.code === "paste_downloading");
      const starting = code === "accept" || code === "download_item";
      const params = said?.params as { count?: number; leftOut?: number } | undefined;
      s.toast({
        key: starting ? (said ? "pastePane.downloading" : "add.downloading") : "toast.addedPaused",
        values:
          said && starting
            ? {
                counted: params?.count === undefined ? "no" : "yes",
                count: params?.count ?? 0,
                leftOut: params?.leftOut ?? 0,
              }
            : {
                count:
                  downloadsOf(done.map((a) => a.action)) ??
                  rows.filter((t) => done.some((d) => d.add.ref.key === t.add)).length,
              },
        // Taken in part: what it left out, under what it started.
        ...(skips.length ? { lines: skips } : {}),
        actions: pauses.flatMap((b) => b ?? []),
        adds: done.map(({ add }) => add.ref.key),
      });
    } finally {
      setBusy(false);
    }
  };
  // Open the playlist: a video looked up as its list is first kept as the list, which the core
  // records as answered, so the row keeps its Open and Download all and drops Download this video.
  const openList = async (id: string) => {
    const keep = pasteActions(paste, "keep_list");
    if (keep.length) {
      setBusy(true);
      try {
        await Promise.all(keep.map((x) => s.send(x.action, [])));
      } catch (e) {
        s.toast(unsavedToast(unsavedBy(e)));
        return;
      } finally {
        setBusy(false);
      }
    }
    onChoose(asking, id);
  };
  // The one download a question about one add is about, by its row's title.
  const aboutOf = (asked: ReadonlyMap<string, Size>) => {
    const own = asked.size === 1 ? rows.filter((t) => asked.has(t.add)) : [];
    return own.length === 1 ? titleOf(own[0]!) : undefined;
  };
  // The paste's links that can still ask: not the failed.
  const repeats = pasteRepeats(paste, rows);
  const asking = rows.filter((t) => t.state._tag !== "failed").map((t) => t.ref.id);
  // A paste of several links shows in the side pane; Choose… opens it there.
  const several = paste.length > 0 && !pasteIsOne(paste);
  const pasteOpen = side.shows === "paste";
  // A question of one of its links (a playlist's chooser, a video's choices) takes the pane's place while it is open, which is still the paste's pane.
  const paneHoldsRow = several && rows.some((t) => t.ref.id === shown);
  const setPasteOpen = (open: boolean) => side.show(open ? "paste" : undefined);
  const figures = pasteFigures(paste);
  // Before the paste's own watch answers, a link with no row may be one that ended before the window opened.
  const notAdded = known ? pasteNotAdded(paste, rows) : [];
  const choose = () => (several ? setPasteOpen(true) : onChoose(asking));
  // While the side pane asks one of the paste's questions, its Download is
  // the area's main action, so the bar's steps back to outlined.
  const paneRow = rows.find((t) => t.ref.id === shown);
  const paneAsks = paneRow !== undefined && questionOf(paneRow) !== undefined;
  const downloadVariant = paneAsks ? "outline" : "default";
  const ready = () => can && !busy;
  // A paste of one link holds its buttons on its row; a paste
  // of several keeps them under the rows.
  const single = pasteIsOne(paste);
  const one = single && rows.length === 1 ? rows[0] : undefined;
  // Its look-up is still on its way: the row says so, and a list's buttons wait for what it holds.
  const searching = one !== undefined && looksUp(one);
  // How many downloads the row's Download all starts, as the core counts them.
  const starting = starts;
  useCommand("add.now", () => void run("accept"), { area: box, enabled: ready });
  useCommand("add.choose", choose, { area: box, enabled: () => ready() && asking.length > 0 });
  useCommand("add.paused", () => void run("answer_paused"), { area: box, enabled: ready });
  const oneWord =
    one?.summary?.list?.entryWord ??
    (links.length ? undefined : plans[0]?.input?.list?.entryWord) ??
    "items";
  // A list's row: the core offers its video alone, its own add says it is one, or its plan before the look-up.
  const oneIsList =
    one !== undefined &&
    (pasteActions(paste, "download_item").length > 0 ||
      isListRow(one) ||
      (links.length ? undefined : plans[0]?.input?.names) === "list");
  const oneActions = one ? (
    sizing ? (
      <SizeAsk
        key={[...sizing.asked].map(([k, z]) => `${k}:${z.count ?? "?"}`).join()}
        size={summedSizes([...sizing.asked.values()])}
        about={aboutOf(sizing.asked)}
        list={oneIsList ? oneWord : undefined}
        alert
        busy={busy}
        onYes={() => void run(sizing.code, sizing.asked)}
        returnTo={download}
        fallback={field}
        onBack={() => setSizing(undefined)}
      />
    ) : (
      <OneLinkActions
        t={one}
        // Before its look-up says, what its link names, while the plan is the row's.
        names={links.length ? undefined : plans[0]?.input?.names}
        kind={one.summary?.list?.kind ?? (links.length ? undefined : plans[0]?.input?.list?.kind)}
        word={oneWord}
        asks={pasteActions(paste, "accept").some((a) => a.action.size?.ask)}
        offered={(code) => pasteActions(paste, code).length > 0}
        ready={can && !busy}
        itemReady={options.settled && !busy}
        waiting={searching}
        haveAll={starting === 0}
        count={starting}
        kept={summed(accepts.map((a) => a.action)).count}
        main={downloadVariant}
        run={(code) => void run(code)}
        open={() => void openList(one.ref.id)}
        openRef={openBtn}
        download={download}
      />
    )
  ) : undefined;
  // What the core counts as changed from the profile, where every link's offers are the same.
  const changed = (() => {
    const offers = pasteOffers(plans);
    return (
      offers.plan
        ? changedChoices(offers.plan.actions ?? [])
        : [...new Set(offers.groups.flatMap((g) => g.changes))]
    ).length;
  })();
  // A paste of several links: its Download, or the size question in its place, on its bar row
  // while the pane is closed and at the pane's foot while it is open.
  const downloadPart = sizing ? (
    <SizeAsk
      // Each new question mounts afresh, its focus on Back.
      key={[...sizing.asked].map(([k, z]) => `${k}:${z.count ?? "?"}`).join()}
      size={summedSizes([...sizing.asked.values()])}
      about={aboutOf(sizing.asked)}
      busy={busy}
      onYes={() => void run(sizing.code, sizing.asked)}
      returnTo={download}
      fallback={field}
      onBack={() => setSizing(undefined)}
    />
  ) : (
    <ButtonGroup>
      <Hinted
        hint={x.t("add.downloadHint", { profile: p ? profileName(x.t, p) : "" })}
        keys={keysOf("add.now")}
        render={
          <Button
            ref={download}
            size="sm"
            variant={downloadVariant}
            disabled={!can || busy}
            onClick={() => void run("accept")}
          />
        }
      >
        <Download aria-hidden />
        {x.t("add.download", { count: starts ?? 0, changes: changed })}
      </Hinted>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="icon-sm"
              variant={downloadVariant}
              disabled={!can || busy}
              aria-label={x.t("add.moreWays")}
              className={paneAsks ? undefined : "border-s! border-primary-foreground/20"}
            />
          }
        >
          <ChevronDown aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-64">
          <DropdownMenuItem onClick={() => void run("answer_paused")}>
            <ListPlus aria-hidden />
            <span className="flex flex-col">
              {x.t("add.paused")}
              <span className="text-xs text-muted-foreground">{x.t("add.pausedHint")}</span>
            </span>
            <Shortcut keys={keysOf("add.paused")} className="ms-auto self-start" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
  return (
    <PanelFrame busy={looking || waiting}>
      {links.length ? (
        <div
          inert={waiting}
          className={cn("flex flex-col gap-2 transition-opacity", waiting && plan && "opacity-60")}
        >
          {slow ? (
            <ReadingLinks />
          ) : (
            <TypedLinks
              plans={links.length > 1 ? plans : plans.slice(0, 1)}
              many={links.length > 1}
            />
          )}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={rows.length ? "outline" : "default"}
              disabled={!canLookUp}
              onClick={onLookUp}
            >
              {looking ? <Spinner aria-hidden /> : <Search aria-hidden />}
              {x.t("add.lookUp")}
            </Button>
            <span className="text-xs text-muted-foreground">
              {/* Once the core offers no Look up; each link's line above says why. */}
              {plan && !waiting && !plan.actions
                ? x.t("add.nothingToLookUp")
                : x.t("add.lookUpHint")}
            </span>
          </div>
        </div>
      ) : typed && !looking ? (
        <p className="text-sm text-muted-foreground" role="status">
          {x.t("add.noLinks")}
        </p>
      ) : null}
      {several ? (
        <PasteSummary
          figures={figures}
          rows={rows}
          open={pasteOpen || paneHoldsRow}
          onChoose={() => setPasteOpen(!pasteOpen)}
          chooseRef={chooseBtn}
          download={pasteOpen || paneHoldsRow ? undefined : downloadPart}
        />
      ) : reading ? (
        <ReadingLinks />
      ) : rows.length ? (
        <PasteList>
          {rows.map((t) => (
            <PasteRow
              key={t.ref.id}
              t={t}
              repeats={repeats.get(t.ref.id) ?? []}
              on={t.ref.id === shown}
              remove={(a) => void act(a).then(focusBox)}
              choose={one ? undefined : () => onChoose(asking, t.ref.id)}
              actions={oneActions}
              kind={plans[rows.indexOf(t)]?.input?.list?.kind}
            />
          ))}
        </PasteList>
      ) : null}
      {notes.profile ? <p className="text-xs font-medium">{notes.profile}</p> : null}
      {several && pasteOpen && side.slot
        ? createPortal(
            <PaneForm.Provider value={side.form}>
              <PastePane
                paste={paste}
                rows={rows}
                reading={reading}
                figures={figures}
                notAdded={notAdded}
                kinds={new Map(rows.map((t, i) => [t.ref.id, plans[i]?.input?.list?.kind]))}
                had={
                  new Set(
                    rows.flatMap((t, i) => {
                      // Its plan is the row's while the box holds no links of its own.
                      const ip = links.length ? undefined : plans[i]?.input;
                      const l = t.summary?.list;
                      const total = l?.total;
                      const all =
                        l !== undefined
                          ? total !== undefined && total > 0 && (l.had ?? 0) >= total
                          : (ip?.item?.results.some((r) => r.state === "present") ?? false);
                      return all ? [t.ref.id] : [];
                    }),
                  )
                }
                shown={shown}
                onChoose={(id) => onChoose(asking, id)}
                onEdit={onEdit}
                onClose={() => setPasteOpen(false)}
                foot={downloadPart}
              />
            </PaneForm.Provider>,
            side.slot,
          )
        : null}
    </PanelFrame>
  );
}

/** What the bar opens under its card for a paste: its rows, what they ask and their buttons. */
export function PanelFrame({ busy, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <div className="mt-2 flex flex-col gap-2" aria-busy={busy}>
      {children}
    </div>
  );
}

/** The rows of a paste of links, about five and then it scrolls, so the actions below stay in reach. */
export function PasteList({ children }: { children: ReactNode }) {
  const x = useText();
  return (
    <ul
      aria-label={x.t("add.pasteLabel")}
      className="flex max-h-56 flex-col divide-y overflow-y-auto rounded-lg border bg-background"
    >
      {children}
    </ul>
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
   * The downloads the choices reach, as the settings line counts them; a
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
const undoOf = (actions: ReadonlyArray<Action>) => actions.find((a) => a.code === "restore_paste");
/** Until when the Undo is offered. */
const untilOf = (a: Action): { readonly until?: string } => {
  const until = (a.params as { readonly until?: string } | undefined)?.until;
  return until === undefined ? {} : { until };
};

/** Several writes' sizes as one: how many they start together, known only if each is. */
const summedSizes = (sizes: ReadonlyArray<Size>): Size => {
  const counts = sizes.map((z) => z.count);
  return counts.every((c) => c !== undefined)
    ? { count: counts.reduce((n, c) => n + c!, 0), known: sizes.every((z) => z.known) }
    : ({ known: false } as Size);
};
// An action with no size, such as `download_item`, leaves the count unknown.
const summed = (acts: ReadonlyArray<Action>) =>
  summedSizes(acts.map((a) => a.size ?? ({ known: false } as Size)));
// How many downloads the actions make: their count, less the entries the core
// says the add's duplicates choice skips; undefined while a count is unknown.
const downloadsOf = (acts: ReadonlyArray<Action>) => {
  const n = summed(acts).count;
  return n === undefined
    ? undefined
    : n - acts.reduce((skipped, a) => skipped + (a.size?.skipped ?? 0), 0);
};
/**
 * A paste's one link's buttons, each only while its add
 * offers the action it sends: a single link's Pick formats and files… and
 * Download, which reads Download this video once its look-up found a
 * video's picture; a list's Open the playlist and Download all, with
 * how many downloads it starts once the core counts them, or Download and that
 * count under a How many number, or while Automatic keeps fewer than the list holds; a video in a list, which the core
 * looks up as its list, both: Open the playlist, Download this video (its
 * add's `download_item`) and Download all. Each Download's menu holds its
 * Add without starting. `names`: what the link names, as its plan says,
 * until its look-up says it is a list.
 */
export function OneLinkActions({
  t,
  names,
  kind,
  word,
  offered,
  asks,
  waiting,
  ready,
  itemReady,
  haveAll,
  count,
  kept,
  main,
  run,
  open,
  openRef,
  download,
}: {
  t: Task;
  names: NonNullable<Planned["input"]>["names"];
  /** What the list's entries are, as the core says: videos, tracks, posts or items. */
  word: NonNullable<NonNullable<Planned["input"]>["list"]>["entryWord"];
  /** The list's kind, which words Open the list: its task's summary's, else the link's plan's before the look-up. */
  kind: NonNullable<NonNullable<Planned["input"]>["list"]>["kind"] | undefined;
  offered: (code: Code) => boolean;
  /** Download all asks for a yes to its size first, which its label's "…" tells. */
  asks: boolean;
  /** Download (`accept`) can be sent now. */
  ready: boolean;
  /** Its look-up has found nothing yet: a list's Open and Download all wait for its count. */
  waiting: boolean;
  /** Download this video of a video in a list can be sent now. */
  itemReady: boolean;
  /** The core says Download would start nothing, as every video of the list is had: the list's Open stays the row's one way on, and Download all is not offered. */
  haveAll: boolean;
  /** How many downloads Download starts at most, as the core counts them; none while it can't. */
  count: number | undefined;
  /** How many of the list's entries Download keeps, had ones included, as its size counts them; none while that count is unknown. */
  kept: number | undefined;
  /** The main Download's look: outlined while the side pane asks. */
  main: "default" | "outline";
  run: (code: Code) => void;
  /** Opens the link's question in the side pane. */
  open: () => void;
  /** The Open button, where focus returns when the pane it opened closes. */
  openRef: RefObject<HTMLButtonElement | null>;
  /** Where focus returns from the size question: the button that sends `accept`. */
  download: RefObject<HTMLButtonElement | null>;
}) {
  const s = useStore();
  const x = useText();
  // Whether a single link holds a video, which only its task's `get` says
  // (its offer), once its look-up names it: until then, or if it can't, its
  // Download names no kind.
  // The core offers no action only a list has; its own add says it is one through its record
  // (`isListRow`), a video's of it through `download_item`, and the plan before the look-up.
  const list = offered("download_item") || isListRow(t) || names === "list";
  const offer = useTaskOffer(t, !list && hasTitle(t));
  const video = offer?.parts.some((p) => p.kind === "picture") ?? false;
  // A link that failed its look-up has nothing to download: its row says why.
  if (t.state._tag === "failed" || !offered("accept")) return null;
  // A video of a list, which the core also offers alone.
  const item = offered("download_item");
  // Every video had: Download all would start nothing, so it isn't offered, whether the link
  // is the list's or a video of it (which keeps its own Download this video).
  const noneLeft = list && haveAll;
  // The profile its task reads, as the core says.
  const p = activeProfileOf(s.profiles, t.readsProfile ?? s.prefs.activeProfile);
  const paused = (code: Code, hint: string) => (offered(code) ? [{ code, hint }] : []);
  // A value a newer core knows and this window doesn't reads as Automatic: the count decides.
  const howMany = t.resolved.howMany?.value;
  const words = listDownloadWords(x.t, {
    howMany: typeof howMany === "number" ? howMany : howMany === "all" ? "all" : undefined,
    kept,
    starts: count,
    total: t.summary?.list?.total,
    word,
  });
  return (
    <>
      <Button
        ref={openRef}
        size="sm"
        variant={noneLeft && !item ? "default" : "outline"}
        disabled={
          (noneLeft ? !itemReady : !ready) ||
          waiting ||
          // A video looked up as its list opens it once the core can keep it as the list.
          (item && !offered("keep_list"))
        }
        onClick={open}
      >
        {list ? <ListVideo aria-hidden /> : <ListChecks aria-hidden />}
        {list ? x.t("add.openList", { kind: kind ?? "playlist" }) : x.t("add.pickFormats")}
      </Button>
      {item ? (
        <Split
          variant="outline"
          label={x.t("add.downloadVideo")}
          hint={x.t("add.downloadVideoHint")}
          more={x.t("add.moreWaysVideo")}
          disabled={!itemReady}
          onClick={() => run("download_item")}
          paused={[...paused("download_item_paused", x.t("add.pausedVideoHint"))]}
          run={run}
        />
      ) : null}
      {noneLeft ? null : (
        <Split
          variant={main}
          buttonRef={download}
          label={
            list
              ? words.download + (asks && count !== undefined ? "…" : "")
              : video
                ? x.t("add.downloadVideo")
                : x.t("question.download")
          }
          hint={x.t("add.downloadHint", { profile: p ? profileName(x.t, p) : "" })}
          keys={keysOf("add.now")}
          more={list ? words.more : video ? x.t("add.moreWaysVideo") : x.t("question.moreWays")}
          disabled={!ready || (list && waiting)}
          onClick={() => run("accept")}
          paused={paused(
            "answer_paused",
            x.t(list ? "add.pausedAllHint" : "add.pausedVideoHint"),
          ).map((m) => ({
            ...m,
            ...(list ? { label: words.paused } : {}),
            keys: keysOf("add.paused"),
          }))}
          run={run}
        />
      )}
    </>
  );
}

// A Download and its ▾ menu, which holds Add without starting.
function Split({
  variant,
  buttonRef,
  label,
  hint,
  keys,
  more,
  disabled,
  onClick,
  paused,
  run,
}: {
  variant: "default" | "outline";
  buttonRef?: RefObject<HTMLButtonElement | null>;
  label: string;
  hint: string;
  keys?: ReturnType<typeof keysOf>;
  /** The ▾'s name. */
  more: string;
  disabled: boolean;
  onClick: () => void;
  /** Its Add without starting, when offered. */
  paused: ReadonlyArray<{
    code: Code;
    hint: string;
    /** Else Add without starting. */
    label?: string;
    icon?: ReactNode;
    /** Else sends `code`. */
    onSelect?: () => void;
    keys?: ReturnType<typeof keysOf>;
  }>;
  run: (code: Code) => void;
}) {
  const x = useText();
  return (
    <ButtonGroup>
      <Hinted
        hint={hint}
        {...(keys ? { keys } : {})}
        render={
          <Button
            ref={buttonRef}
            size="sm"
            variant={variant}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        <Download aria-hidden />
        {label}
      </Hinted>
      {paused.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon-sm"
                variant={variant}
                disabled={disabled}
                aria-label={more}
                className={
                  variant === "default" ? "border-s! border-primary-foreground/20" : undefined
                }
              />
            }
          >
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto max-w-80 min-w-64">
            {paused.map((m) => (
              <DropdownMenuItem key={m.code} onClick={() => (m.onSelect ?? (() => run(m.code)))()}>
                {m.icon ?? <ListPlus aria-hidden />}
                <span className="flex flex-col">
                  <span className="whitespace-nowrap">{m.label ?? x.t("add.paused")}</span>
                  <span className="text-xs text-muted-foreground">{m.hint}</span>
                </span>
                {m.keys ? <Shortcut keys={m.keys} className="ms-auto self-start" /> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </ButtonGroup>
  );
}

// What `plan` makes of the typed links, asking no site: for several, a
// line each; for one, only what the box above doesn't show, and only when
// there is something to say.
function TypedLinks({ plans, many }: { plans: ReadonlyArray<Planned>; many: boolean }) {
  const x = useText();
  if (!many) {
    const said = plans[0]?.input ? sayOf(plans[0].input) : undefined;
    return said ? (
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" role="status">
        <Said said={said} />
      </p>
    ) : null;
  }
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-background">
      {plans.map((q, n) => {
        const i = q.input;
        if (!i) return null;
        const said = sayOf(i);
        return (
          <li
            key={n}
            className={cn(
              "flex items-start gap-3 px-3 py-2 text-sm",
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
                  <bdi dir="ltr">{i.input._tag === "link" ? i.input.url : i.input.tag}</bdi>
                </span>
              )}
              {said ? (
                <span className="flex flex-wrap items-center gap-2 text-xs [overflow-wrap:anywhere]">
                  <Said said={said} />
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
  | { readonly _tag: "notTaken"; readonly why?: NonNullable<Planned["input"]>["ignored"] }
  | { readonly _tag: "list"; readonly kind: string; readonly had: boolean }
  | { readonly _tag: "had" };
// What a typed link's plan says worth showing: a repeat of an earlier one,
// a link no site takes, with the core's reason when it gives one, as the
// look-up's toast will, a list, or one the library already has.
const sayOf = (i: NonNullable<Planned["input"]>): Say | undefined => {
  if (i.repeatOf !== undefined) return { _tag: "repeat", n: i.repeatOf + 1 };
  if (!i.taken) return { _tag: "notTaken", why: i.ignored };
  const had = i.item?.results.some((r) => r.state === "present") ?? false;
  if (i.names === "list") return { _tag: "list", kind: i.list?.kind ?? "other", had };
  return had ? { _tag: "had" } : undefined;
};
function Said({ said }: { said: Say }) {
  const x = useText();
  switch (said._tag) {
    case "repeat":
      return <>{x.t("add.repeat", { n: said.n })}</>;
    case "notTaken":
      return <>{said.why ? x.code("ignored", said.why) : x.t("add.notTaken")}</>;
    case "had":
      return (
        <span className="rounded bg-success/10 px-1.5 py-0.5 text-success">
          {x.t("add.haveIt")}
        </span>
      );
    case "list":
      return (
        <>
          <span className="flex items-center gap-1">
            <ListVideo className="size-3.5" aria-hidden />
            {x.t("add.listKind", { kind: said.kind })}
          </span>
          {said.had ? (
            <span className="rounded bg-success/10 px-1.5 py-0.5 text-success">
              {x.t("add.haveIt")}
            </span>
          ) : null}
        </>
      );
  }
}

// The add bar's work, which outlives the Downloads screen that shows it: the
// box and the paste it stands for, the look-up on its way, a tile pressed
// before its look-up ended, the paste's options and Several links' draft.
// The window holds one, so a look-up and a press go on while another screen
// shows, or the core is reconnecting, and the bar shows them as they stand
// when Downloads shows again. What it does to the side pane, to focus or to
// Choose first's tasks waits for the bar (`useAddFlowPane`), and a size
// question asked meanwhile says so in a toast whose Show opens Downloads,
// where the question waits.
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { linksIn } from "@arroxy/client/links";
import { fillSlots } from "@arroxy/client/slots";
import {
  type Action,
  type Add,
  AddGone,
  type Fill,
  type PlanPayload,
  type Task,
  type Toast,
  usePaste,
  useStore,
} from "@/store";
import { pasteActions, pasteFigures, pasteIsOne, usePasteOptions } from "@/view/paste";
import { usePasteTasks } from "@/view/pasteTasks";
import { type Size, sizeSkipped } from "@/view/size";
import { againFills, inDownloadsOf } from "@/view/again";
import { startedAny } from "@/view/started";
import { inputText, titleOf } from "@/view/task";
import { type Unsaved, unsavedBy, unsavedIn, unsavedToast, unsavedToastAll } from "@/view/refused";
import { emptyDraft, type SeveralDraft, wantsSeveral, withFiles } from "@/view/several";
import type { Draft } from "@/screens/choices/ChoiceEditor";
import type { PastePane, PasteShows } from "@/screens/queue/pastePane";
import { looksUp } from "./PasteRow";

/** What the paste's tiles send: each add's own action under this code. */
export type Code =
  | "accept"
  | "answer_paused"
  | "download_item"
  | "download_item_paused"
  | "download_one"
  | "download_one_paused"
  | "download_again"
  | "download_again_paused";
/** A tile's press: its action, a list's how many with it, or Choose first's way in. */
export type Press =
  | { readonly code: Code; readonly howMany?: number | "all" }
  | { readonly choose: "one" | "item" | "list" };
/** What a send came to: Choose first's tasks to open at `at`, or a Download that took the paste. */
type Pressed =
  | { readonly chose: { readonly ids: ReadonlyArray<string>; readonly at: string } }
  | { readonly ended: true }
  | undefined;
/**
 * What the bar does for the work once it shows, in order: show a pane unless one is open (`show`),
 * or whatever is open (`open`, which the person asked for), hide one, open Choose first's tasks,
 * or put focus back in the box (`unlessMoved`: only from nowhere or the box itself).
 */
type BarOp =
  | { readonly show: PasteShows }
  | { readonly open: PasteShows }
  | { readonly hide: PasteShows }
  | { readonly choose: { readonly ids: ReadonlyArray<string>; readonly at: string } }
  | { readonly focus: "box" | "unlessMoved" };
/** The size question shown: each add it asked about with the size the person saw, and the how many it was asked under. */
export type SizeQuestion = {
  readonly code: Code;
  readonly asked: ReadonlyMap<string, Size>;
  readonly howMany?: number | "all";
  /** Asked about an Add it again, whose yes adds again too. */
  readonly again?: true;
  /** The adds its yes sends; all of the paste when absent. */
  readonly adds?: ReadonlySet<string>;
};
/**
 * The adds a Download left out for a copy already in Downloads (`of`, the copies), and how it
 * was sent, so Add it again sends it the same way, the size's yes included.
 */
type Repeat = {
  readonly code: Code;
  readonly asked?: ReadonlyMap<string, Size>;
  readonly howMany?: number | "all";
  readonly adds: ReadonlySet<string>;
  readonly of: ReadonlyArray<Task["ref"]["id"]>;
};

/** The box's text as a look-up left it, and the add that look-up made, the paste it stands for. */
type Made = { readonly box: string; readonly add: string };

/**
 * The add bar's work, one for the window (`AddFlowProvider`): what the bar shows, and the verbs
 * its box and tiles call. Every look-up, press and send goes through it, so none is lost when
 * the bar goes; what only the bar can do waits for it (`useAddFlowPane`).
 */
export type AddFlow = {
  /** The box's text. */
  readonly text: string;
  /** Puts `text` in the box, leaving the last look-up behind. */
  readonly setText: (text: string) => void;
  /** The box's text and whether a look-up is on its way, now, for what reads them before the next render. */
  readonly now: () => { readonly text: string; readonly looking: boolean };
  /** The paste: this device's look-up adds still waiting, oldest first. */
  readonly paste: ReadonlyArray<Add>;
  /** The paste's links, each its task while it is still looked up. */
  readonly rows: ReadonlyArray<Task>;
  /** The paste's own watch has answered, so its rows are all of the add's tasks the core kept. */
  readonly known: boolean;
  /** No row has come yet and the paste's own watch has not answered: the links are being read. */
  readonly reading: boolean;
  /** The options the paste, else the next look-up, takes: one set for the window. */
  readonly options: ReturnType<typeof usePasteOptions>;
  /** The box stands for the paste of one link. */
  readonly mine: boolean;
  /** The links typed into the box, not looked up yet: none while it stands for its paste or will once it shows. */
  readonly links: ReadonlyArray<string>;
  /** The one link the card is about: the paste's the box stands for, or will once it shows, or one being looked up. */
  readonly cardLink: string | undefined;
  /** The links the box's last look-up of several added, while their paste is still to show: what the bar plans meanwhile. */
  readonly awaitedLinks: ReadonlyArray<string> | undefined;
  /** A look-up is on its way. */
  readonly looking: boolean;
  /** Download, Add without starting or Choose first's switch is on its way. */
  readonly busy: boolean;
  /** What the last look-up or press left out, and why, until dismissed, the box changes or the next look-up. */
  readonly said: Omit<Toast, "id"> | undefined;
  readonly dismissSaid: () => void;
  /** The size question the core asked about the paste's Download, while the paste holds an add it asked about. */
  readonly sizing: SizeQuestion | undefined;
  /** Starts what the size question asked about, under the yes to the sizes it showed. */
  readonly answerSize: () => void;
  readonly dismissSize: () => void;
  /**
   * The copies already in Downloads the last Download left out, while the paste still holds an
   * add it left out: what Show opens and Add it again adds anyway.
   */
  readonly repeat: { readonly of: ReadonlyArray<Task["ref"]["id"]> } | undefined;
  /**
   * Add it again: sends the last Download's adds the core left out again, with `again`, the
   * size's yes and the how many it had kept; focus goes back to the box unless a question took it.
   */
  readonly addAgain: () => void;
  /**
   * Looks the links in `pasted` up, after what was `typed` in the box. One link stays in the box,
   * standing for its paste; several leave the box as `typed`. Every link stays in the box, after
   * `typed`, when the core added none or the look-up failed; a text with no link goes into the
   * box. A paste while a look-up is on its way goes into the box after it, as the links it
   * doesn't hold yet. Several links some of which no known site claims go to Several links,
   * unsent. Whether the core added any.
   */
  readonly lookUp: (pasted: string, typed: string) => Promise<boolean>;
  /**
   * Several links' Look up: the ticked links, as one paste. The draft empties at once; when the
   * core added none, it comes back, before anything put in it meanwhile, and Several links
   * opens again unless a pane is open.
   */
  readonly lookUpSeveral: (links: ReadonlyArray<string>) => Promise<void>;
  /**
   * A tile's press: at once on the paste the box stands for, or on a paste of several with
   * nothing typed; else after the box's look-up, once that look-up's paste offers it. It is
   * dropped when the look-up adds none, which that look-up says; and, saying so, once that paste
   * is looked up without offering it (unless each of its links failed, which their cards say);
   * once the box holds other links; by the next press; and by Clear.
   */
  readonly press: (press: Press) => void;
  /** Whether a tile pressed now for `code` works: on the paste while it offers it, on a link at once. */
  readonly can: (code: Code) => boolean;
  /** Sends the paste's own `code` now, whatever the box holds, as a paste of several's own Download does. */
  readonly sendPaste: (code: Code) => void;
  /** Whether Clear empties the paste too: while the box stands for it or holds nothing. */
  readonly clearsPaste: boolean;
  /**
   * Empties the box, and drops a press waiting for its look-up; the paste too (`clearsPaste`),
   * set aside where the user changed it, the toast offering its Undo. A look-up of the box on its
   * way leaves the box empty, and the paste it makes, or one the box would stand for once it
   * shows, is cleared as it shows.
   */
  readonly clear: () => void;
  /** Several links' draft. */
  readonly several: SeveralDraft;
  readonly setSeveral: (d: SeveralDraft | ((now: SeveralDraft) => SeveralDraft)) => void;
};

/** What only the bar does for the work: `useAddFlowPane`'s. */
type BarQueue = {
  readonly ops: ReadonlyArray<BarOp>;
  readonly taken: (op: BarOp) => void;
  readonly paneSeen: (shows: PasteShows | undefined) => void;
};

const AddFlowContext = createContext<(AddFlow & { readonly bar: BarQueue }) | undefined>(undefined);

/** The window's add bar work (`AddFlowProvider`). */
export const useAddFlow = (): AddFlow => {
  const flow = useContext(AddFlowContext);
  if (flow === undefined) throw new Error("useAddFlow outside AddFlowProvider");
  return flow;
};

// Whether any pane is open: every pane, the window's own such as Feedback and
// the profile editor included, is a `Pane`.
export const paneOpen = () => document.querySelector("[data-pane]") !== null;

/**
 * Does what the work left for the bar (`BarOp`), one at a time, in the bar's `side` pane, its link
 * box `field` and its `onChoose`; and tells the work what the pane shows. The bar calls it once.
 */
export function useAddFlowPane(
  side: PastePane,
  field: RefObject<HTMLTextAreaElement | null>,
  onChoose: (ids: ReadonlyArray<string>, at: string) => void,
) {
  const flow = useContext(AddFlowContext);
  if (flow === undefined) throw new Error("useAddFlowPane outside AddFlowProvider");
  const { ops, taken, paneSeen } = flow.bar;
  useEffect(() => paneSeen(side.shows), [paneSeen, side.shows]);
  // One at a time, so the pane each finds open is the one the last left.
  const op = ops[0];
  const done = useRef<BarOp>(undefined);
  useEffect(() => {
    if (op === undefined || done.current === op) return;
    done.current = op;
    if ("hide" in op) side.hide(op.hide);
    else if ("open" in op) side.show(op.open);
    else if ("show" in op) {
      if (!paneOpen()) side.show(op.show);
    } else if ("choose" in op) onChoose(op.choose.ids, op.choose.at);
    else {
      const el = document.activeElement;
      if (op.focus === "box" || el === null || el === document.body || el === field.current)
        field.current?.focus();
    }
    taken(op);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per op
  }, [op]);
}

/** The paste's Undo after it was set aside: the core's `restore_paste`. */
export const undoOf = (actions: ReadonlyArray<Action>) =>
  actions.find((a) => a.code === "restore_paste");
/** Until when the Undo is offered. */
export const untilOf = (a: Action): { readonly until?: string } => {
  const until = (a.params as { readonly until?: string } | undefined)?.until;
  return until === undefined ? {} : { until };
};
/** Several writes' sizes as one: how many they start together, known only if each is, adding them paused only if each does. */
export const summedSizes = (sizes: ReadonlyArray<Size>): Size => {
  const counts = sizes.map((z) => z.count);
  const paused = sizes.length > 0 && sizes.every((z) => z.paused) ? { paused: true as const } : {};
  return counts.every((c) => c !== undefined)
    ? { count: counts.reduce((n, c) => n + c!, 0), known: sizes.every((z) => z.known), ...paused }
    : ({ known: false, ...paused } as Size);
};
/** Actions' sizes as one (`summedSizes`); an action with no size, such as `download_item`, leaves the count unknown. */
export const summed = (acts: ReadonlyArray<Action>) =>
  summedSizes(acts.map((a) => a.size ?? ({ known: false } as Size)));
/**
 * How many downloads the actions make: their count, less the entries the core says the add's
 * duplicates choice skips; undefined while a count is unknown.
 */
export const downloadsOf = (acts: ReadonlyArray<Action>) => {
  const n = summed(acts).count;
  return n === undefined
    ? undefined
    : n - acts.reduce((skipped, a) => skipped + (a.size?.skipped ?? 0), 0);
};

/**
 * Holds the window's add bar work for as long as the window: `here` says whether Downloads,
 * where the bar is, shows, and `goHere` shows it.
 */
export function AddFlowProvider({
  here,
  goHere,
  children,
}: {
  here: boolean;
  goHere: () => void;
  children: ReactNode;
}) {
  const s = useStore();
  const hereNow = useRef(here);
  hereNow.current = here;
  const [text, keepText] = useState("");
  // The box's text as the last look-up of it left it, and whether it stands for the paste that
  // look-up `made`, or for a look-up that made none. None when the box holds more than the
  // look-up's own links (and, when it made one link's paste, anything else), or once anything
  // else changes the box.
  const ended = useRef<{ box: string; made?: Made | undefined } | undefined>(undefined);
  const textNow = useRef(text);
  textNow.current = text;
  // The box's text as a look-up sets it, at once for what reads it before the next render.
  const setBox = (box: string) => {
    textNow.current = box;
    keepText(box);
  };
  const setText = (box: string) => {
    ended.current = undefined;
    setBox(box);
  };
  // The options the next look-up takes; once a paste shows, it holds them, so the draft goes.
  const [draft, setDraft] = useState<Draft>({});
  const paste = usePaste();
  // The paste now, for what reads it after an await.
  const pasteNow = useRef(paste);
  pasteNow.current = paste;
  const { rows, known, reading } = usePasteTasks(paste);
  const options = usePasteOptions(paste, draft, setDraft, s);
  // The box's text that stands for the paste of one link: what it was filled
  // with when that paste was made, or when it showed after a reload. The
  // core keeps a link cleaned, so the paste's own words may differ.
  // Until that paste shows, `add` is empty and `of` is the add its look-up made, by which the
  // box knows its paste from one that shows first, such as an earlier look-up's.
  const [boxPaste, setBoxPaste] = useState<
    { text: string; add: string; of?: string | undefined } | undefined
  >(undefined);
  const boxPasteNow = useRef(boxPaste);
  boxPasteNow.current = boxPaste;
  // Adds this window downloaded or cleared, which a box left empty never takes back.
  const gone = useRef(new Set<string>());
  // How many times Clears went unsaved, each giving its adds back to the box.
  const [kept, setKept] = useState(0);
  // How many links the paste holds now, which a toast names once a new paste or Clear sets it
  // aside; and that count for the paste a look-up from this window is replacing, until the new
  // paste shows.
  const linksNow = useRef(0);
  linksNow.current =
    pasteFigures(paste)?.links ?? paste.reduce((n, a) => n + a.spec.inputs.length, 0);
  const replacing = useRef<{ count: number; before: ReadonlySet<string> } | undefined>(undefined);
  // The paste the last one set aside, until it is back or a new look-up: see `openPaste`.
  const swapBack = useRef<{ keys: ReadonlySet<string>; open: boolean } | undefined>(undefined);
  // A paste the user changed, set aside by the new one, can come back until the core's time:
  // the new paste offers its Undo, maybe only once it has set the old one aside, and the toast
  // carries it for as long. Until then both may show; the wait ends with an Undo, the next
  // look-up, or no paste left.
  const pasteKeys = paste.map((a) => a.ref.key).join();
  const fresh = replacing.current
    ? paste.filter((a) => !replacing.current!.before.has(a.ref.key))
    : [];
  const undoNow = undoOf(fresh.flatMap((a) => a.actions as ReadonlyArray<Action>));
  // The last such toast and the adds whose Undo it carries, which goes once one of them puts
  // the changed paste back itself (`clearShown`).
  const replacedToast = useRef<{ keys: ReadonlySet<string>; withdraw: () => void } | undefined>(
    undefined,
  );
  useEffect(() => {
    const was = replacing.current;
    if (was === undefined) return;
    if (!paste.length) return void (replacing.current = undefined);
    if (!undoNow) return;
    replacing.current = undefined;
    swapBack.current = { keys: was.before, open: false };
    replacedToast.current = {
      keys: new Set(fresh.map((a) => a.ref.key)),
      withdraw: s.toast({
        key: "pastePane.replaced",
        values: { count: was.count },
        actions: [undoNow],
        ...untilOf(undoNow),
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the new paste shows and offers Undo
  }, [pasteKeys, undoNow?.code]);
  // Look-ups Clear marked whose add hasn't answered: until it does, which tells the add to clear,
  // an empty box takes no paste, which may be theirs.
  const unanswered = useRef(new Set<object>());
  // How many, so the box takes the paste that showed meanwhile once the last has answered.
  const [unansweredCount, setUnansweredCount] = useState(0);
  const countUnanswered = () => setUnansweredCount(unanswered.current.size);
  // The paste of one link stands in the box: one made elsewhere, or before a
  // reload, fills an empty box; once it is gone, the box that stood for it empties.
  const one = pasteIsOne(paste) ? paste[0] : undefined;
  const oneText = one ? inputText(one.spec.inputs[0] as Task["input"]) : undefined;
  useEffect(() => {
    if (boxPaste?.add === "") return;
    if (one === undefined) {
      if (boxPaste !== undefined && text === boxPaste.text) setText("");
      if (boxPaste !== undefined) setBoxPaste(undefined);
      return;
    }
    if (boxPaste?.add === one.ref.key) return;
    if (
      text.trim() === "" &&
      oneText !== undefined &&
      !gone.current.has(one.ref.key) &&
      !unanswered.current.size
    ) {
      setText(oneText);
      setBoxPaste({ text: oneText, add: one.ref.key });
    } else if (boxPaste !== undefined && text === boxPaste.text) {
      // A new paste from elsewhere replaced the one the box stood for.
      setText(oneText ?? "");
      setBoxPaste(oneText === undefined ? undefined : { text: oneText, add: one.ref.key });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the paste changes, once no cleared look-up is unanswered, and once a Clear is refused
  }, [one?.ref.key, unansweredCount === 0, kept]);
  // The box stands for the paste of one link while it holds the text it was given for it.
  const mine = one !== undefined && boxPaste?.add === one.ref.key && text === boxPaste.text;
  const [looking, setLooking] = useState(false);
  // What the bar is to do once it shows (`BarOp`), and the pane as it last saw it.
  const [ops, setOps] = useState<ReadonlyArray<BarOp>>([]);
  const pane = (op: BarOp) => setOps((now) => [...now, op]);
  const paneShown = useRef<PasteShows | undefined>(undefined);
  // A look-up of several links from this window shows its paste in the side pane once it
  // shows, unless the person opened Several links since the look-up began; the pane goes
  // once no paste of several links is left to show. `openPaste` holds `composerOpened` as
  // it was when that look-up began. A paste set aside by a newer one comes back by an Undo
  // that drops the newer one first, so no paste shows for a moment: the pane that showed the
  // newer one shows it again once it is back (`swapBack`).
  const openPaste = useRef<{ readonly at: number } | undefined>(undefined);
  const composerOpened = useRef(0);
  const severalPasted = paste.length > 0 && !pasteIsOne(paste);
  useEffect(() => {
    const back = swapBack.current;
    if (!severalPasted) {
      if (back && !paste.length && paneShown.current === "paste") back.open = true;
      // Back as one link, it has no pane to show again.
      if (back && paste.some((a) => back.keys.has(a.ref.key))) swapBack.current = undefined;
      return void pane({ hide: "paste" });
    }
    if (back && paste.some((a) => back.keys.has(a.ref.key))) {
      swapBack.current = undefined;
      if (back.open) return void pane({ show: "paste" });
    }
    const at = openPaste.current?.at;
    if (at === undefined) return;
    openPaste.current = undefined;
    if (at === composerOpened.current) pane({ show: "paste" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the paste shows or goes
  }, [pasteKeys, severalPasted]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Omit<Toast, "id">>();
  const lookingNow = useRef(false);
  // The links of the box's look-up on its way, which a paste meanwhile doesn't add again.
  const lookingLinks = useRef<ReadonlyArray<string>>([]);
  // The look-up on its way, the box's or Several links', which a tile pressed meanwhile waits for
  // rather than sending another.
  const running = useRef<Promise<boolean> | undefined>(undefined);
  // The one link a look-up on its way is about, whose card waits under the box.
  const [lookingAt, setLookingAt] = useState<string>();
  // The links the box's last look-up of several added, which the bar plans until their paste
  // shows: the look-up's answer, which empties the box, may come before the paste does. Every
  // look-up this window starts, and Clear, forgets them.
  const [awaitedPaste, setAwaitedPaste] = useState<{
    readonly add: string;
    readonly links: ReadonlyArray<string>;
  }>();
  const awaitedShows = awaitedPaste !== undefined && rows.some((t) => t.add === awaitedPaste.add);
  useEffect(() => {
    if (awaitedShows) setAwaitedPaste(undefined);
  }, [awaitedShows]);
  // The box's look-up on its way, until Clear marks it and lets the box go: it then leaves the
  // box as Clear did, and a look-up of the box may start beside it.
  // `paste`: the Clear was of the paste too, which the look-up's add may have set aside.
  const boxLookUp = useRef<{ cleared: boolean; paste?: boolean } | undefined>(undefined);
  // Adds Clear took the box from before they showed: cleared as they show, and whether that
  // Clear was of the paste too.
  const clearOnShow = useRef(new Map<string, boolean>());
  // Pastes put back only for the Clear of the paste to clear them once they show.
  const clearWhenBack = useRef(new Set<string>());
  const [several, setSeveralNow] = useState<SeveralDraft>(emptyDraft);
  const severalNow = useRef(several);
  const setSeveral = (d: SeveralDraft | ((now: SeveralDraft) => SeveralDraft)) => {
    const next = typeof d === "function" ? d(severalNow.current) : d;
    severalNow.current = next;
    setSeveralNow(next);
  };
  /**
   * Sends one look-up of `links` with the options, quietly, since the
   * card shows what it made and the core's toast what it left out; whether
   * the core added any, the add it made and what it says it left out.
   * Unless `ticked` (the person chose these links in Several links), several
   * links some of which no known site claims go to Several links instead,
   * unsent, which `"several"` says.
   */
  type Sent = {
    readonly out: "added" | "none" | "several";
    readonly add?: string | undefined;
    readonly said?: Omit<Toast, "id"> | undefined;
    /** Lets go of the pane opening and the set-aside toast this send set up, if still its own. */
    readonly forget?: () => void;
  };
  // `live`: whether the look-up still stands, checked before its add goes out; one cleared by
  // then sends none.
  const send = async (
    links: ReadonlyArray<string>,
    ticked: boolean,
    live: () => boolean = () => true,
  ): Promise<Sent> => {
    // A paste put back for its Clear that this look-up's add may set aside again stays set aside,
    // its Undo the new paste's: pressed later, it brings the paste back to stay.
    clearWhenBack.current.clear();
    let out: Sent = { out: "none" };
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
        out = { out: "several" };
        return [];
      }
      if (!live()) return [];
      const look = plan.actions?.find((a) => a.code === "look_up");
      // Set before sending: the watch may show the new paste before the add's answer comes. Each
      // send lets go only of what it set, which a newer one may have replaced.
      const opening = links.length > 1 ? { at: opened } : undefined;
      const rep = paste.length
        ? { count: linksNow.current, before: new Set(paste.map((p) => p.ref.key)) }
        : undefined;
      openPaste.current = opening;
      replacing.current = rep;
      swapBack.current = undefined;
      const forget = () => {
        if (opening !== undefined && openPaste.current === opening) openPaste.current = undefined;
        if (rep !== undefined && replacing.current === rep) replacing.current = undefined;
      };
      const sent = look
        ? await s.send(look, [], { quiet: true }).catch((e: unknown) => {
            forget();
            throw e;
          })
        : undefined;
      const added = sent?.added ?? [];
      if (!added.length) forget();
      out = { out: added.length ? "added" : "none", add: sent?.add, said: sent?.said, forget };
      return added;
    });
    return out;
  };
  const lookUp = (pasted: string, typed: string): Promise<boolean> => {
    if (!lookingNow.current) return lookingFor(lookUpOnce(pasted, typed));
    const now = textNow.current;
    const held = new Set([...linksIn(now), ...lookingLinks.current]);
    const links = linksIn(pasted);
    const more = links.length ? [...new Set(links.filter((l) => !held.has(l)))] : [pasted.trim()];
    const box = [now.trim(), ...more].filter(Boolean).join("\n");
    if (box !== now.trim()) setBox(box);
    return Promise.resolve(false);
  };
  // A look-up on its way: what a tile pressed meanwhile waits for (`lookUpBox`).
  // The box's look-up, ended or cleared, holds the box no more.
  const letBoxGo = () => {
    lookingNow.current = false;
    lookingLinks.current = [];
    boxLookUp.current = undefined;
    setLooking(false);
    setLookingAt(undefined);
  };
  const lookingFor = (p: Promise<boolean>) => {
    running.current = p;
    void p.finally(() => {
      if (running.current === p) running.current = undefined;
    });
    return p;
  };
  const lookUpOnce = async (pasted: string, typed: string): Promise<boolean> => {
    const links = linksIn(pasted);
    if (!links.length) {
      setBox([typed.trim(), pasted.trim()].filter(Boolean).join("\n"));
      return false;
    }
    lookingNow.current = true;
    setLooking(true);
    setSaid(undefined);
    ended.current = undefined;
    lookingLinks.current = links;
    setAwaitedPaste(undefined);
    const mark: { cleared: boolean; paste?: boolean } = { cleared: false };
    boxLookUp.current = mark;
    // One link fills the box at once: its card waits under it.
    if (links.length === 1) {
      setBox(links[0]!);
      setLookingAt(links[0]!);
    }
    // What was pasted while the look-up was on its way goes after this.
    const before = textNow.current;
    // The box as the look-up leaves it: `head`, then what was pasted meanwhile, which keeps every
    // link of the look-up's own before it when it holds links, for the box to be looked up whole.
    // The add the look-up `made`, a paste the box then stands for: the box's text if so.
    const leave = (head: ReadonlyArray<string>, made: string | undefined) => {
      const now = textNow.current;
      const since = (now.startsWith(before) ? now.slice(before.length) : "").trim();
      const more = linksIn(since).length > 0;
      const own = links.length === 1 ? links : [typed.trim(), ...links];
      const box = [...(more ? own : head), since].filter(Boolean).join("\n");
      setBox(box);
      const held = linksIn(box);
      const stands =
        made === undefined
          ? held.every((l) => links.includes(l))
          : links.length === 1
            ? since === ""
            : !held.length;
      if (!more && stands)
        ended.current = { box, made: made === undefined ? undefined : { box, add: made } };
      return ended.current?.made?.box;
    };
    let added = false;
    try {
      const sent = await send(links, false, () => !mark.cleared);
      added = sent.out === "added";
      if (mark.cleared) {
        // Cleared meanwhile: the box stays as Clear left it, and the paste goes as it shows,
        // opening no pane and saying nothing of a paste it set aside, which comes back
        // (`clearShown`).
        sent.forget?.();
        if (added && sent.add !== undefined) clearWhenShown(sent.add, mark.paste === true);
        return false;
      }
      setSaid(sent.said);
      const made = added ? sent.add : undefined;
      if (sent.out === "several") {
        setSeveral((d) => ({
          ...d,
          text: [d.text.trim(), pasted.trim()].filter(Boolean).join("\n"),
        }));
        pane({ open: "several" });
        leave([typed.trim()], undefined);
      } else if (made !== undefined && links.length === 1) {
        // The add the box stands for is the paste's once it shows: until then, none; none at all
        // while links pasted meanwhile stand after its link.
        const box = leave(links, made);
        setBoxPaste(box === undefined ? undefined : { text: box, add: "", of: made });
      } else if (links.length === 1) leave(links, undefined);
      else {
        leave([typed.trim(), ...(added ? [] : links)], made);
        if (made !== undefined) setAwaitedPaste({ add: made, links });
      }
    } catch (e) {
      if (mark.cleared) return false;
      leave(links.length === 1 ? links : [typed.trim(), ...links], undefined);
      s.toast(unsavedToast(unsavedBy(e)));
    } finally {
      if (unanswered.current.delete(mark)) countUnanswered();
      // A cleared look-up let the box go when Clear marked it.
      if (boxLookUp.current === mark) {
        letBoxGo();
        // Back to the box for the next paste, unless the person moved on meanwhile.
        if (hereNow.current) pane({ focus: "unlessMoved" });
      }
    }
    return added;
  };
  const lookUpNow = useRef(lookUp);
  lookUpNow.current = lookUp;
  /**
   * The box as it stands, looked up: after any look-up on its way, the box's or Several links',
   * and again while links pasted during one stand after its own, but never again once one that
   * ended meanwhile made none. Its text then, and the paste the last look-up made, which it
   * stands for; none once a look-up of it adds none. A box whose earlier look-up made none is
   * looked up again.
   */
  const lookUpBox = async (): Promise<Made | undefined> => {
    const earlier = ended.current;
    for (;;) {
      const on = running.current;
      if (on !== undefined) {
        await on;
        continue;
      }
      const box = textNow.current;
      const last = ended.current;
      if (last?.box === box && (last.made || last !== earlier)) return last.made;
      const b = boxPasteNow.current;
      const add = b?.add || b?.of;
      if (b !== undefined && box === b.text && add) return { box, add };
      if (!(await lookUpNow.current(box, ""))) return undefined;
    }
  };
  // The paste the box waits for is no longer coming once the core says its add is no paste, as
  // when another window's paste replaced it before it showed: the box follows the paste that
  // shows, as for one from elsewhere, and a press waiting for that add is dropped, saying so.
  // Only the core's word that the add is gone, or no paste, counts: a probe the connection lost
  // is asked again once the window has reconnected.
  const awaited = boxPaste?.add === "" ? boxPaste.of : undefined;
  const ready = s.connection._tag === "ready";
  useEffect(() => {
    if (!ready || awaited === undefined || paste.some((a) => a.ref.key === awaited)) return;
    let current = true;
    void s
      .getAdd(awaited as never)
      .then(
        (a) => (a.actions as ReadonlyArray<Action>).some((b) => b.code === "clear"),
        (e: unknown) => !(e instanceof AddGone),
      )
      .then((pasted) => {
        const b = boxPasteNow.current;
        if (!current || pasted || b?.add !== "" || b.of !== awaited) return;
        const now = pasteNow.current;
        const shown = pasteIsOne(now) ? now[0] : undefined;
        const shownText = shown && inputText(shown.spec.inputs[0] as Task["input"]);
        const stood = textNow.current === b.text;
        if (stood) setText(shownText ?? "");
        setBoxPaste(
          stood && shown && shownText !== undefined
            ? { text: shownText, add: shown.ref.key }
            : undefined,
        );
        if (soonNow.current?.made?.add !== awaited) return;
        setSoonBoth(undefined);
        setSaid({ key: "add.pressReplaced" });
      });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the paste changes while it waits
  }, [awaited, pasteKeys, ready]);
  // The paste of one link this window's look-up made shows: the box stands for it.
  useEffect(() => {
    if (one === undefined || boxPaste === undefined || boxPaste.add !== "") return;
    if (boxPaste.of !== undefined && one.ref.key !== boxPaste.of) return;
    if (text === boxPaste.text) setBoxPaste({ text: boxPaste.text, add: one.ref.key });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the paste shows
  }, [one?.ref.key, boxPaste?.add]);
  const lookUpSeveral = async (links: ReadonlyArray<string>) => {
    if (lookingNow.current) return;
    const asked = severalNow.current;
    setSeveral(emptyDraft);
    lookingNow.current = true;
    setLooking(true);
    setSaid(undefined);
    // Its paste replaces the one the box stood for; a tile pressed meanwhile waits for it.
    ended.current = undefined;
    setAwaitedPaste(undefined);
    const added = await lookingFor(
      send(links, true)
        .then((sent) => {
          setSaid(sent.said);
          return sent.out === "added";
        })
        .catch((e: unknown) => {
          s.toast(unsavedToast(unsavedBy(e)));
          return false;
        })
        .finally(() => {
          lookingNow.current = false;
          setLooking(false);
        }),
    );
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
    pane({ show: "several" });
  };
  const typed = text.trim().length > 0;
  // The box's look-up answered and its paste hasn't shown yet: the box already stands for it,
  // while the core may still show it (once it has none, the link is typed again).
  const waitsOwn =
    boxPaste?.add === "" && text === boxPaste.text && (options.coming || paste.length > 0);
  const links = typed && !mine && !waitsOwn ? linksIn(text) : [];
  const cardLink =
    mine || waitsOwn ? text : lookingAt !== undefined && text === lookingAt ? text : undefined;
  /**
   * Clears the paste; one the user changed is set aside, and the toast offers its Undo for as
   * long. The adds whose Clear the core refuses, as one changed since the window read it, are
   * told in one toast and stay the paste the box may stand for.
   */
  const clearPaste = async (of: ReadonlyArray<Add> = paste) => {
    const clear = pasteActions(of, "clear");
    for (const a of clear) gone.current.add(a.add.ref.key);
    const refused: Unsaved[] = [];
    const sent = await Promise.all(
      // Each report is read as `useAct` reads one. The provider holds the whole window, so it
      // calls none of the words' hooks `useAct` does, whose failure would then fail the window.
      clear.map(async (a) => {
        let no: Unsaved | undefined;
        let report: Awaited<ReturnType<typeof s.send>> | undefined;
        try {
          report = await s.send(a.action);
          no = unsavedIn(report);
        } catch (e) {
          no = unsavedBy(e);
        }
        if (no === undefined) return { add: a.add, report };
        refused.push(no);
        gone.current.delete(a.add.ref.key);
        return undefined;
      }),
    );
    if (refused.length > 0) {
      s.toast(unsavedToastAll(refused));
      setKept((n) => n + 1);
    }
    const cleared = sent.flatMap((x) => (x ? [x] : []));
    const undo = undoOf(
      cleared.flatMap((x) =>
        (x.report?.results ?? []).flatMap((q) => (q.actions ?? []) as ReadonlyArray<Action>),
      ),
    );
    if (!undo) return;
    const adds = cleared.map((x) => x.add);
    const count =
      of === paste && refused.length === 0
        ? linksNow.current
        : (pasteFigures(adds)?.links ?? adds.reduce((n, a) => n + a.spec.inputs.length, 0));
    s.toast({
      key: "pastePane.cleared",
      values: { count },
      actions: [undo],
      ...untilOf(undo),
    });
  };
  // Clears the add `key` once it shows in the paste, which it may have already, and keeps it out
  // of the box meanwhile.
  const clearWhenShown = (key: string, ofPaste = false) => {
    gone.current.add(key);
    clearOnShow.current.set(key, ofPaste);
    clearShown(pasteNow.current);
  };
  // One that set aside a paste the person changed puts that paste back instead, by its Undo,
  // which clears it too (ARCHITECTURE.md, Adds and subscriptions): as if it had never been sent,
  // as a look-up cleared before it asked for its add never is. Where the Clear was of the paste,
  // the paste put back is then cleared as Clear clears it, its toast offering the Undo. A refused
  // Undo, as once its time is up or another window pressed it, leaves the add to its Clear.
  const clearShown = (now: ReadonlyArray<Add>) => {
    const due = pasteActions(now, "clear").filter((a) => clearOnShow.current.has(a.add.ref.key));
    for (const a of due) {
      const key = a.add.ref.key;
      const ofPaste = clearOnShow.current.get(key) === true;
      clearOnShow.current.delete(key);
      // Refused, as for an add already set aside, it is gone all the same: nothing to say.
      const clearIt = () => void s.send(a.action).catch(() => {});
      // Its actions as the core has them now: the record that showed may predate the paste it
      // set aside.
      void s.getAdd(key).then(
        (fresh) => {
          const back = undoOf(fresh.actions as ReadonlyArray<Action>);
          if (back === undefined) return clearIt();
          if (replacedToast.current?.keys.has(key)) replacedToast.current.withdraw();
          const restored = (back.call as { batch?: ReadonlyArray<{ ref?: { key?: string } }> })
            .batch?.[0]?.ref?.key;
          // It shows again in its pane, as it did before the add replaced it.
          if (restored !== undefined) {
            if (ofPaste) clearWhenBack.current.add(restored);
            else swapBack.current = { keys: new Set([restored]), open: true };
          }
          void s.send(back).catch(() => {
            if (restored !== undefined) clearWhenBack.current.delete(restored);
            if (restored !== undefined && swapBack.current?.keys.has(restored))
              swapBack.current = undefined;
            clearIt();
          });
        },
        () => clearIt(),
      );
    }
  };
  // An add this window took or cleared is forgotten once it has shown and left the paste.
  const shownGone = useRef(new Set<string>());
  useEffect(() => {
    if (clearOnShow.current.size) clearShown(paste);
    const back = paste.filter((a) => clearWhenBack.current.delete(a.ref.key));
    if (back.length) void clearPaste(back);
    const now = new Set<string>(paste.map((a) => a.ref.key));
    for (const k of gone.current)
      if (now.has(k)) shownGone.current.add(k);
      else if (shownGone.current.delete(k)) {
        gone.current.delete(k);
        clearOnShow.current.delete(k);
      }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the paste changes
  }, [pasteKeys]);
  const clearsPaste = mine || !typed;
  const clear = () => {
    if (clearsPaste) void clearPaste();
    else if (boxPaste?.add === "" && boxPaste.of !== undefined) clearWhenShown(boxPaste.of);
    if (boxLookUp.current) {
      boxLookUp.current.cleared = true;
      boxLookUp.current.paste = clearsPaste;
      unanswered.current.add(boxLookUp.current);
      countUnanswered();
      letBoxGo();
    }
    setSoonBoth(undefined);
    setText("");
    setSaid(undefined);
    setBoxPaste(undefined);
    setAwaitedPaste(undefined);
  };

  // The paste's one link, while the box stands for it.
  const t = mine && rows.length === 1 ? rows[0] : undefined;
  // The size question: a newer paste replaces the one it asked about, and the question goes with it.
  const [sizeAsk, setSizing] = useState<SizeQuestion>();
  const sizing = sizeAsk && paste.some((a) => sizeAsk.asked.has(a.ref.key)) ? sizeAsk : undefined;
  // Asked while another screen shows, the question waits in Downloads, which a toast says.
  // That toast goes once the question does or Downloads shows.
  const awayToast = useRef<(() => void) | undefined>(undefined);
  const ask = (q: SizeQuestion | undefined) => {
    setSizing(q);
    if (q === undefined || hereNow.current) return;
    awayToast.current?.();
    awayToast.current = s.toast({ key: "add.sizeAsksAway", show: goHere });
  };
  useEffect(() => {
    if (!here && sizing !== undefined) return;
    awayToast.current?.();
    awayToast.current = undefined;
  }, [here, sizing === undefined]);
  const [repeatOf, setRepeat] = useState<Repeat>();
  // The copies still in Downloads: one another window removed leaves nothing to show.
  const copies = repeatOf?.of.filter((id) => s.tasks.some((t) => t.ref.id === id)) ?? [];
  const repeat =
    repeatOf && copies.length > 0 && paste.some((a) => repeatOf.adds.has(a.ref.key))
      ? { ...repeatOf, of: copies }
      : undefined;
  // Left out while another screen shows, a Download says so in a toast whose Show opens
  // Downloads, where the note offers Add it again. That toast goes once the note does or
  // Downloads shows.
  const repeatToast = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!here && repeat !== undefined) return;
    repeatToast.current?.();
    repeatToast.current = undefined;
  }, [here, repeat === undefined]);
  // Sends the paste's `code`, under the yes to the size the person saw (`asked`) and a how many;
  // `again`: adds again what is already in Downloads, `adds` only, all of the paste when absent.
  const run = async (
    code: Code,
    o: {
      readonly asked?: ReadonlyMap<string, Size>;
      readonly howMany?: number | "all";
      readonly again?: true;
      readonly adds?: ReadonlySet<string>;
    } = {},
  ): Promise<Pressed> => {
    const { asked, howMany } = o;
    // Add it again: by the action the Download was sent as, where the add still offers it, as
    // This video's, whose switch is left out with its Download; else by the add's own Download.
    const only = o.adds;
    const sends = o.again
      ? paste
          .filter((a) => only === undefined || only.has(a.ref.key))
          .flatMap((a) =>
            [
              ...pasteActions([a], code),
              ...pasteActions([a], code.endsWith("_paused") ? "answer_paused" : "accept"),
            ].slice(0, 1),
          )
      : pasteActions(paste, code);
    if (!sends.length) return;
    // One question for the whole paste, its downloads counted together. Under a how many
    // of its own the action's size isn't the one asked: the core says when it asks.
    const asks = howMany === undefined ? sends.filter((x) => x.action.size?.ask) : [];
    if (!asked && asks.length)
      return void ask({
        code,
        asked: new Map(asks.map((x) => [x.add.ref.key, x.action.size!])),
        ...(o.again ? { again: true as const } : {}),
        ...(only === undefined ? {} : { adds: only }),
      });
    // The yes to the size the person saw and the how many, in the slots the core gave for them.
    const fills = (x: (typeof sends)[number]): ReadonlyArray<Fill> => {
      const seen = asked?.get(x.add.ref.key);
      const filled = fillSlots(
        x.action as never,
        {
          ...(seen ? { sizeOk: seen as never } : {}),
          ...(howMany === undefined ? {} : { howMany }),
        },
        (path) => path,
      );
      return [
        ...("fills" in filled ? (filled.fills as ReadonlyArray<Fill>) : []),
        ...(o.again ? againFills(x.action) : []),
      ];
    };
    setBusy(true);
    setRepeat(undefined);
    try {
      const sent = await Promise.allSettled(sends.map((x) => s.send(x.action, fills(x))));
      const reports = sent.map((r) => (r.status === "fulfilled" ? r.value : undefined));
      const sized = reports.flatMap((r, i) => {
        const z = sizeSkipped(r);
        return z ? [[sends[i]!.add.ref.key, z] as const] : [];
      });
      // Those the core skipped for their size it asks about again, once
      // the rest are confirmed as started.
      ask(
        sized.length
          ? {
              code,
              asked: new Map(sized),
              ...(howMany === undefined ? {} : { howMany }),
              ...(o.again
                ? { again: true as const, adds: new Set(sized.map(([key]) => key)) }
                : {}),
            }
          : undefined,
      );
      // Those the core left out for a copy already in Downloads it asks about: Show that copy, or
      // Add it again.
      const repeats = reports.flatMap((r, i) => {
        const of = inDownloadsOf(r);
        return of.length ? [{ add: sends[i]!.add, of }] : [];
      });
      if (repeats.length)
        setRepeat({
          code,
          ...(asked === undefined ? {} : { asked }),
          ...(howMany === undefined ? {} : { howMany }),
          adds: new Set(repeats.map((r) => r.add.ref.key)),
          of: repeats.flatMap((r) => r.of),
        });
      if (repeats.length && !hereNow.current) {
        repeatToast.current?.();
        repeatToast.current = s.toast({
          key: "add.inDownloadsAway",
          values: { count: repeats.flatMap((r) => r.of).length },
          show: goHere,
        });
      }
      // What the core left out: each add's refusal, and the skips of each it answered.
      const refusals = sent.flatMap((r) => (r.status === "rejected" ? [unsavedBy(r.reason)] : []));
      const skips = reports.flatMap((r) =>
        (r?.results ?? []).flatMap((q) =>
          q.skipped.flatMap((k) => {
            if (k.code === "size_unconfirmed" || k.code === "in_downloads") return [];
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
      // An add that started a download, as the core reports it, if only in part, leaves the
      // paste; one that started nothing, such as one whose look-up failed or whose link is in
      // Downloads, stays, its skips said.
      const done = sends.filter(
        (_, i) =>
          sent[i]?.status === "fulfilled" &&
          sizeSkipped(reports[i]) === undefined &&
          startedAny(reports[i]),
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
      // The choices were the paste's: once it is downloaded, they go, and the box empties.
      for (const d of done) gone.current.add(d.add.ref.key);
      pane({ hide: "choices" });
      if (mine) {
        setText("");
        setBoxPaste(undefined);
      }
      // The confirmation offers each add's Pause as it stands after its Download.
      const pauses = await Promise.all(
        done.map(({ add }) =>
          s.getAdd(add.ref.key).then(
            (r) => (r.actions as ReadonlyArray<Action>).find((b) => b.code === "pause"),
            () => undefined,
          ),
        ),
      );
      // A paste's Download says what it started and the unticked links it left out, as the
      // core counts; so does one under its own how many, which the action's size doesn't count,
      // and so does its Add without starting.
      const notice = reports
        .flatMap((r) => [...(r?.notices ?? []), ...(r?.results ?? []).flatMap((q) => q.notices)])
        .find((n) => n.code === "paste_downloading");
      const starting =
        code === "accept" ||
        code === "download_item" ||
        code === "download_one" ||
        code === "download_again";
      const params = notice?.params as { count?: number; leftOut?: number } | undefined;
      const counted = notice !== undefined && (severalPasted || howMany !== undefined);
      s.toast({
        key: starting
          ? counted
            ? "pastePane.downloading"
            : "add.downloading"
          : "toast.addedPaused",
        values:
          counted && starting
            ? {
                counted: params?.count === undefined ? "no" : "yes",
                count: params?.count ?? 0,
                leftOut: params?.leftOut ?? 0,
              }
            : {
                count:
                  (counted ? params?.count : undefined) ??
                  downloadsOf(done.map((a) => a.action)) ??
                  params?.count ??
                  rows.filter((t) => done.some((d) => d.add.ref.key === t.add)).length,
              },
        // Taken in part: what it left out, under what it started.
        ...(skips.length ? { lines: skips } : {}),
        actions: pauses.flatMap((b) => b ?? []),
        adds: done.map(({ add }) => add.ref.key),
      });
      return { ended: true };
    } finally {
      setBusy(false);
    }
  };
  // Choose first: a paste of several shows in the side pane; a video looked up as its list is
  // switched first to the video alone, with nothing started, or kept as the list, each one call
  // the core composes; then the paste's links that can still ask open, at its one link (`at`).
  const choose = async (how: "one" | "item" | "list", at = t): Promise<Pressed> => {
    if (severalPasted && !mine) return void pane({ open: "paste" });
    if (!at) return;
    const sw = how === "item" ? "choose_item" : how === "list" ? "keep_list" : undefined;
    const a = sw ? pasteActions(paste, sw)[0]?.action : undefined;
    if (a) {
      setBusy(true);
      try {
        await s.send(a, []);
      } catch (e) {
        s.toast(unsavedToast(unsavedBy(e)));
        return;
      } finally {
        setBusy(false);
      }
    }
    const ids = rows.filter((r) => r.state._tag !== "failed").map((r) => r.ref.id);
    return { chose: { ids, at: at.ref.id } };
  };
  const sendNow = (pr: Press): Promise<Pressed> =>
    "choose" in pr ? choose(pr.choose) : run(pr.code, pr);
  // What a send came to, which the bar finishes while Downloads shows: Choose first's tasks open,
  // and focus goes back to the box after a Download.
  const after = (out: Pressed) => {
    if (out === undefined || !hereNow.current) return;
    pane("chose" in out ? { choose: out.chose } : { focus: "box" });
  };
  // A press waiting for the box's look-up (`lookUpBox`), and for any paste while it is on its
  // way, then for the paste the last of them made (`made`), which may hold links pasted after the
  // press, to be the paste: it sends once that paste offers what the tile stands for, never on
  // another paste that shows meanwhile, such as an earlier look-up's.
  type Soon = { readonly press: Press; readonly made?: Made };
  const [soon, setSoon] = useState<Soon>();
  const soonNow = useRef<Soon | undefined>(undefined);
  const setSoonBoth = (to: Soon | undefined) => {
    soonNow.current = to;
    setSoon(to);
  };
  const press = (pr: Press) => {
    // Choose first on the paste before the window has read its links waits for them, as after a
    // look-up: it has no link to open yet.
    const now = mine && !("choose" in pr && !known);
    if (now || (severalPasted && links.length === 0 && cardLink === undefined)) {
      // The latest press is the one that counts: one waiting for its look-up goes.
      setSoonBoth(undefined);
      return void sendNow(pr).then(after);
    }
    if (!links.length && cardLink === undefined) return;
    const waiting: Soon = { press: pr };
    setSoonBoth(waiting);
    void lookUpBox().then((made) => {
      if (soonNow.current !== waiting) return;
      setSoonBoth(made === undefined ? undefined : { ...waiting, made });
    });
  };
  useEffect(() => {
    const made = soon?.made;
    if (soon === undefined || made === undefined) return;
    // The box holds other links now, as the person changed it: the press was for those it held.
    if (text !== made.box) return setSoonBoth(undefined);
    if (looking || busy || !options.settled) return;
    // The paste is the add the look-up made, alone, and its own watch's snapshot has come, so
    // its rows are all of that add's tasks the core kept, not the base watch's part of them.
    if (paste.length !== 1 || paste[0]!.ref.key !== made.add || !known) return;
    const pr = soon.press;
    if ("choose" in pr) {
      // A paste of several opens its pane by itself once it shows.
      if (severalPasted) return setSoonBoth(undefined);
      // The paste's one link, as its own tasks hold it, whether or not the box stands for the
      // paste yet: the press was for this paste. One whose look-up failed says why on its card.
      const at = rows.length === 1 ? rows[0] : undefined;
      setSoonBoth(undefined);
      if (at && at.state._tag !== "failed") void choose(pr.choose, at).then(after);
      return;
    } else if (!pasteActions(paste, pr.code).length) {
      // Looked up, the paste doesn't offer it: its links aren't what the tile was for, as when a
      // link pasted meanwhile made one link's This video a paste of two.
      if (!rows.length || rows.some(looksUp)) return;
      setSoonBoth(undefined);
      if (!rows.every((r) => r.state._tag === "failed"))
        setSaid({ key: "add.pressAgain", values: { count: rows.length } });
      return;
    }
    setSoonBoth(undefined);
    void sendNow(pr).then(after);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the add offers it
  }, [soon, text, looking, busy, options.settled, paste, rows, known]);
  const can = (code: Code) =>
    !busy &&
    t?.state._tag !== "failed" &&
    (mine
      ? options.settled && pasteActions(paste, code).length > 0
      : cardLink !== undefined
        ? true
        : severalPasted && links.length === 0
          ? pasteActions(paste, code).length > 0 && options.settled
          : links.length > 0);

  const flow = {
    text,
    setText,
    now: () => ({ text: textNow.current, looking: lookingNow.current }),
    paste,
    rows,
    known,
    reading,
    options,
    mine,
    links,
    cardLink,
    awaitedLinks: awaitedPaste?.links,
    looking,
    busy,
    said,
    dismissSaid: () => setSaid(undefined),
    sizing,
    answerSize: () => {
      if (sizing === undefined) return;
      void run(sizing.code, {
        asked: sizing.asked,
        ...(sizing.howMany === undefined ? {} : { howMany: sizing.howMany }),
        ...(sizing.again ? { again: true as const } : {}),
        ...(sizing.adds === undefined ? {} : { adds: sizing.adds }),
      }).then(after);
    },
    dismissSize: () => setSizing(undefined),
    repeat: repeat && !sizing ? { of: repeat.of } : undefined,
    addAgain: () => {
      if (repeat === undefined) return;
      void run(repeat.code, {
        ...(repeat.asked === undefined ? {} : { asked: repeat.asked }),
        ...(repeat.howMany === undefined ? {} : { howMany: repeat.howMany }),
        again: true,
        adds: repeat.adds,
      }).then(() => {
        // The note went with its button: focus goes back to the box, unless a question took it.
        if (hereNow.current) pane({ focus: "unlessMoved" });
      });
    },
    lookUp,
    lookUpSeveral,
    press,
    can,
    sendPaste: (code: Code) => void run(code).then(after),
    clearsPaste,
    clear,
    several,
    setSeveral,
    bar: {
      ops,
      taken: (op: BarOp) => setOps((now) => (now[0] === op ? now.slice(1) : now)),
      paneSeen: (shows: PasteShows | undefined) => {
        if (shows === "several" && paneShown.current !== "several") composerOpened.current += 1;
        paneShown.current = shows;
      },
    },
  } satisfies AddFlow & { readonly bar: BarQueue };
  return <AddFlowContext.Provider value={flow}>{children}</AddFlowContext.Provider>;
}

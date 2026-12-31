// The add bar's work, which outlives the Downloads screen that shows it: the
// box and the paste it stands for, the look-up on its way, a tile pressed
// before its look-up ended, the paste's options, the copied links waiting for
// Open and Several links' draft.  The box never holds two links
// (ARCHITECTURE.md, Adds and subscriptions, "The link box holds one link"):
// what would give it a second one goes to the side pane, or, for a link the
// clipboard watch offers, waits as a copied one, so no link the person typed
// is lost.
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
  useMemo,
  useRef,
  useState,
} from "react";
import { linkStoppedOf } from "@/view/linkStopped";
import { linksIn } from "@arroxy/client/links";
import { nameLine, namesIn, type PastedName } from "@arroxy/client/pasted-names";
import { SEARCH_WORDS_MAX, searchWordsOf } from "@arroxy/contract/values";
import { useText } from "@/i18n";
import { fillSlots } from "@arroxy/client/slots";
import { startAhead, type With } from "./DownloadWith";
import {
  type Action,
  type Add,
  AddGone,
  type EditItem,
  type Fill,
  type PlanPayload,
  type Task,
  type Toast,
  usePaste,
  usePasteComing,
  usePasteRead,
  useStore,
  type WriteReport,
  useSearches,
} from "@/store";
import { linksOf, marksCopy, pasteActions, pasteIsOne, usePasteOptions } from "@/view/paste";
import { usePasteTasks } from "@/view/pasteTasks";
import { isSizeAsk, type Size, sizeSkipped } from "@/view/size";
import { againFills, inDownloadsOf } from "@/view/again";
import { showEverything } from "@/view/picked";
import { startedAny, takenForNothing } from "@/view/started";
import { inputText, titleOf } from "@/view/task";
import {
  refusedBy,
  type Unsaved,
  unsaved,
  unsavedBy,
  unsavedIn,
  unsavedToast,
  unsavedToasts,
} from "@/view/refused";
import {
  emptyDraft,
  type SeveralDraft,
  tickedAgain,
  wantsSeveral,
  withFiles,
} from "@/view/several";
import type { PastePane, PasteShows } from "@/screens/queue/pastePane";
import type { SeveralAsk } from "@/screens/queue/SeveralLinks";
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
/** A tile's press: its action, a list's how many with it, or Choose first's way in, `back` being
 * to the list a video was pasted in. */
export type Press =
  | { readonly code: Code; readonly howMany?: number | "all" }
  | { readonly choose: "one" | "item" | "list" | "back" };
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
type TaskSet = { readonly ids?: ReadonlyArray<string> };

/** The size question shown: each add it asked about with the size the person saw, and the how many it was asked under. */
export type SizeQuestion = {
  readonly code: Code;
  readonly asked: ReadonlyMap<string, Size>;
  readonly howMany?: number | "all";
  readonly with: With;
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
  /** What was set for it, where its tile shows that no more; absent, what the tile shows now. */
  readonly with?: With;
  readonly adds: ReadonlySet<string>;
  readonly of: ReadonlyArray<Task["ref"]["id"]>;
};

/** An add's input as a line of Several links that is read back as it: a name keeps its length. */
const inputLine = (i: Add["spec"]["inputs"][number]): string =>
  i._tag === "search" && i.match?.length !== undefined
    ? nameLine({ words: i.words, length: i.match.length })
    : inputText(i);

/** The box's text as a look-up left it, and the add that look-up made, the paste it stands for. */
type Made = { readonly box: string; readonly add: string };

/**
 * A look-up on its way, from its links' first add to the last of those that joined it: `since`,
 * the links pasted meanwhile; `cleared`, by Clear, which lets the box go at once, so another may
 * start beside it; `paste`, that Clear was of the paste too, which the look-up may have set aside;
 * `before`, the adds of the paste as its newest add was asked for; `went`, those that Clear cleared
 * itself, whose toast may bring one back; `giveBack`, for Several links' look-up, puts its links back in the composer's draft.
 */
type LookUp = {
  since: ReadonlyArray<string>;
  cleared: boolean;
  paste?: boolean;
  before: ReadonlySet<string>;
  went?: ReadonlySet<string>;
  giveBack?: () => void;
  readonly stop: AbortController;
};

/**
 * The add bar's work, one for the window (`AddFlowProvider`): what the bar shows, and the verbs
 * its box and tiles call. Every look-up, press and send goes through it, so none is lost when
 * the bar goes; what only the bar can do waits for it (`useAddFlowPane`).
 */
export type AddFlow = {
  /** The box's text. */
  readonly text: string;
  /** Puts `text`, which holds one link at most, in the box, leaving the last look-up behind. */
  readonly setText: (text: string) => void;
  /**
   * The box's text as the person edits it, its caret at `caret`. Once it holds two links, all of
   * it goes to Several links, after what is there, which opens with the caret at the same place.
   */
  readonly type: (text: string, caret: number) => void;
  /** Starts a line at `caret` for a second link, which is Several links' to hold: as `type` moves it there. */
  readonly nextLink: (caret: number) => void;
  /** Where Several links' box takes the caret as it opens, after `type` moved it there, until `caretTaken`. */
  readonly caret: number | undefined;
  readonly caretTaken: () => void;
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
  /** The link typed into the box, not looked up yet: none while it stands for its paste or will once it shows. */
  readonly links: ReadonlyArray<string>;
  /** The box's text where it holds no link and stands for nothing yet: maybe words to search for, which the core says. */
  readonly words: string | undefined;
  /** The copied links waiting for Open, oldest first; nothing has been looked up of them. */
  readonly copied: ReadonlyArray<string>;
  /** The one link, or the words, the card is about: the paste's the box stands for, or will once it shows, or one being looked up. */
  readonly cardLink: string | undefined;
  /** The links of a look-up of several on its way, or whose paste is still to show: what the bar plans meanwhile. */
  readonly awaitedLinks: ReadonlyArray<string> | undefined;
  /**
   * How many links a look-up of several is reading, the box's or Several links', until it ends or
   * its paste shows; else how many the paste holds that a window found as it opened, until that shows.
   */
  readonly beingRead: number | undefined;
  /** How many links the paste holds that a window found as it opened, until it shows; 0 for none. */
  readonly comingLinks: number;
  /** A look-up is on its way. */
  readonly looking: boolean;
  /** Download, Add without starting or Choose first's switch is on its way. */
  readonly busy: boolean;
  /** The Download or Add without starting whose send is on its way. */
  readonly sending: Code | undefined;
  /** What the last look-up or press left out, and why, until dismissed, the box changes or the next look-up. */
  readonly said: Omit<Toast, "id"> | undefined;
  /** Takes away `said`, but not a newer one. */
  readonly dismissSaid: () => void;
  /** When the paste's downloads start and how fast each may go, set for its next send alone. */
  readonly with: With;
  readonly setWith: (w: With) => void;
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
   * Looks the links in the `pasted` text up, with the box's own link, if the core hasn't answered
   * for it yet. One stays in the box, standing for its paste; several leave the box, and go to
   * Several links, unsent, where no known site claims one of them, or once the core added none or
   * the look-up failed. Links pasted while a look-up is on its way join it. A link the clipboard
   * watch had put in the box waits in `copied` instead, being only offered. A text with no link
   * goes into the box, after what is there, unless a look-up is on its way.
   */
  readonly take: (pasted: string) => Promise<void>;
  /**
   * What the clipboard watch offers: one link fills a box that holds none, the box's text before
   * and after answered for the toast's Undo; else the links wait in `copied`, with the one the
   * watch had put in the box.
   */
  readonly offer: (
    links: ReadonlyArray<string>,
  ) => { readonly before: string; readonly after: string } | undefined;
  /**
   * Open: takes the copied links as a paste of them does, in the pane whatever it shows; while
   * Several links is open, they go there after its draft. Nothing while a look-up is on its way.
   */
  readonly openCopied: () => void;
  /** Several links' own button, opening it with the copied links after its draft. */
  readonly copiedToSeveral: () => void;
  /** Puts names of the paste in Several links, ticked, to search for on another site. */
  readonly namesElsewhere: (names: ReadonlyArray<PastedName>) => void;
  /**
   * Edit links: opens Several links with the paste's links after its draft, each once, but for
   * those the draft's text already has. While the text is still as an earlier Edit links left it,
   * they take the place of the links that one added. The paste stays as it is.
   */
  readonly editPaste: () => void;
  readonly dropCopied: () => void;
  /**
   * Several links' Look up: the ticked links, as one paste. The draft empties at once; when the
   * core added none, it comes back, before anything put in it meanwhile, and Several links
   * opens again unless a pane is open.
   */
  readonly lookUpSeveral: (links: ReadonlyArray<string>, names: SeveralAsk) => Promise<void>;
  /**
   * A tile's press: at once on the paste the box stands for, or on a paste of several with
   * nothing typed; else after the look-up of the box's link, or, the box holding none, of the
   * copied links, once that look-up's paste offers it. It is
   * dropped when the look-up adds none, which that look-up says; and, saying so, once that paste
   * is looked up without offering it (unless each of its links failed, which their cards say);
   * once the box holds other links; by the next press; and by Clear. `drawn`: the work as the
   * bar still showed it, where it has moved on since (`useDrawn` in `PasteBar.tsx`): the press is
   * for the link or the paste that held, and starts nothing, saying so, once another paste has
   * taken that one's place.
   */
  readonly press: (press: Press, drawn?: AddFlow) => void;
  /**
   * Looks `words` up as a search, which then stands in the box as a link does, and opens what it
   * found, as Choose first does. `on`: the search they go to; without one the core's word is asked
   * first, and nothing is looked up unless it offers to search for them.
   */
  readonly search: (words: string, on?: string) => void;
  /** Whether a tile pressed now for `code` works: on the paste while it offers it, on a link at once. */
  readonly can: (code: Code) => boolean;
  /** Sends the paste's own `code` now, whatever the box holds, as a paste of several's own Download does; `drawn` as `press`'s. */
  readonly sendPaste: (code: Code, drawn?: AddFlow) => void;
  /** Whether Clear empties the paste too: while the box stands for it or holds nothing. */
  readonly clearsPaste: boolean;
  /**
   * Empties the box, and drops a press waiting for its look-up; the paste too (`clearsPaste`),
   * set aside where the user changed it, the toast offering its Undo. A look-up on its way, the
   * box's or, with the paste, Several links' too, leaves the box empty, and the paste it makes,
   * or one the box would stand for once it shows, is cleared as it shows.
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
 * box `field` and its `onChoose`; and tells the work what the pane shows; nothing while
 * a button of the bar is `pressing`, which a pane that opens would move. The bar calls it once.
 */
export function useAddFlowPane(
  side: PastePane,
  field: RefObject<HTMLTextAreaElement | null>,
  onChoose: (ids: ReadonlyArray<string>, at: string) => void,
  pressing: boolean,
) {
  const flow = useContext(AddFlowContext);
  if (flow === undefined) throw new Error("useAddFlowPane outside AddFlowProvider");
  const { ops, taken, paneSeen } = flow.bar;
  useEffect(() => paneSeen(side.shows), [paneSeen, side.shows]);
  // One at a time, so the pane each finds open is the one the last left.
  const op = ops[0];
  const done = useRef<BarOp>(undefined);
  useEffect(() => {
    if (pressing || op === undefined || done.current === op) return;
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
  }, [op, pressing]);
}

/** The paste's Undo after it was set aside: the core's `restore_paste`. */
export const undoOf = (actions: ReadonlyArray<Action>) =>
  actions.find((a) => a.code === "restore_paste");
/** What the bar does before it sends a toast's Undo, and once the core has done it. */
type Around = { readonly first?: () => void; readonly done?: () => void };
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
  const searching = useSearches();
  const hereNow = useRef(here);
  hereNow.current = here;
  const [text, keepText] = useState("");
  // The box's text as the last look-up of it left it, and the paste that look-up `made`, if any;
  // `unanswered`: it failed with no word from the core on the box's link. None once anything else
  // changes the box.
  const ended = useRef<
    { box: string; made?: Made | undefined; unanswered?: true | undefined } | undefined
  >(undefined);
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
  const [copied, setCopiedNow] = useState<ReadonlyArray<string>>([]);
  const copiedNow = useRef(copied);
  const setCopied = (links: ReadonlyArray<string>) => {
    copiedNow.current = links;
    setCopiedNow(links);
  };
  // The link the clipboard watch put in the box, and the box's text around it: still only offered
  // while the box holds that text and nothing looked it up (`watched`).
  const filled = useRef<{ before: string; after: string; link: string } | undefined>(undefined);
  // Look-ups Clear marked whose add hasn't answered: until it does, which tells the add to clear,
  // an empty box takes no paste, which may be theirs.
  const unanswered = useRef(new Set<LookUp>());
  // How many, so the box takes the paste that showed meanwhile once the last has answered.
  const [unansweredCount, setUnansweredCount] = useState(0);
  const countUnanswered = () => setUnansweredCount(unanswered.current.size);
  // The adds a cleared look-up made, until each is gone: the core may take most of a minute to clear
  // thousands of links, and what the person cleared doesn't show meanwhile, nor does an add that may
  // be an unanswered one's.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const held = usePaste();
  const heldNow = useRef(held);
  heldNow.current = held;
  const paste = useMemo(
    () =>
      leaving.size || unansweredCount
        ? held.filter(
            ({ ref: { key } }) =>
              !leaving.has(key) &&
              [...unanswered.current].every((on) => on.before.has(key) || on.went?.has(key)),
          )
        : held,
    [held, leaving, unansweredCount],
  );
  // The paste now, for what reads it after an await.
  const pasteNow = useRef(paste);
  pasteNow.current = paste;
  const { rows, known, reading } = usePasteTasks(paste);
  // The paste this window found as it opened while the core still works it out: the bar says that
  // it is read, and Clear takes it. A look-up of this window takes its place, and shows no sooner
  // than it would: `replacedBy`, its add and how many links it has; of one, the box is the card.
  const found = usePasteComing();
  const opening = !usePasteRead();
  const [replacedBy, setReplacedBy] = useState<{ add?: string | undefined; links: number }>();
  const newer = replacedBy?.add && replacedBy.links > 1 ? [[replacedBy.add, replacedBy.links]] : [];
  const coming = (opening ? (replacedBy ? (newer as [string, number][]) : [...found]) : []).filter(
    ([key]) => !leaving.has(key),
  );
  // The paste found is back in the place of the add `key`.
  const foundIsBack = (key: string) => setReplacedBy((now) => (now?.add === key ? undefined : now));
  const comingLinks = coming.reduce((n, [, links]) => n + links, 0);
  // The paste found, while it is still worked out, for what reads it after an await.
  const foundNow = useRef<ReadonlyMap<string, number> | undefined>(undefined);
  foundNow.current = opening ? found : undefined;
  const options = usePasteOptions(paste, s, held);
  // The options now, for what reads them after an await.
  const optionsNow = useRef(options);
  optionsNow.current = options;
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
  linksNow.current = linksOf(paste) + comingLinks;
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
    if (undoNow) tellReplaced(was, new Set(fresh.map((a) => a.ref.key)), undoNow);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the new paste shows and offers Undo
  }, [pasteKeys, undoNow?.code]);
  const tellReplaced = (
    was: { count: number; before: ReadonlySet<string> },
    keys: ReadonlySet<string>,
    undo: Action,
    around?: Around,
  ) => {
    replacing.current = undefined;
    swapBack.current = { keys: was.before, open: false };
    replacedToast.current = {
      keys,
      withdraw: s.toast({
        key: "pastePane.replaced",
        values: { count: was.count },
        ...withUndo(undo, around),
      }),
    };
  };
  /** A toast's Undo, for as long as the core takes it. */
  const withUndo = (undo: Action, around?: Around) => ({
    ...(around === undefined
      ? { actions: [undo] }
      : {
          undo: () => {
            around.first?.();
            void unsaved(s.send(undo)).then((no) =>
              no === undefined ? around.done?.() : s.toast(unsavedToast(no)),
            );
          },
        }),
    ...untilOf(undo),
  });
  // The paste of one link stands in the box: one made elsewhere, or before a
  // reload, fills an empty box; once it is gone, the box that stood for it empties.
  const one = pasteIsOne(paste) ? paste[0] : undefined;
  const oneText = one ? inputText(one.spec.inputs[0]!) : undefined;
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
  // `over`: whatever pane is open gives way, as Open asks.
  const openPaste = useRef<{ readonly at: number; readonly over: boolean } | undefined>(undefined);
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
    const opens = openPaste.current;
    if (opens === undefined) return;
    openPaste.current = undefined;
    if (opens.over) pane({ open: "paste" });
    else if (opens.at === composerOpened.current) pane({ show: "paste" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the paste shows or goes
  }, [pasteKeys, severalPasted]);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState<Code>();
  const [said, setSaid] = useState<Omit<Toast, "id">>();
  // The look-up on its way, the box's or Several links', and what it came to: whether the core
  // added any, which a tile pressed meanwhile waits for rather than sending another.
  const onWay = useRef<LookUp | undefined>(undefined);
  const running = useRef<Promise<boolean> | undefined>(undefined);
  // The one link a look-up on its way is about, whose card waits under the box.
  const [lookingAt, setLookingAt] = useState<string>();
  // The links of the box's last look-up of several, which the bar plans from its start until
  // their paste shows whole, whose add its answer names: they are never in the box. Every look-up this
  // window starts, one that adds none, Clear, and the paste's going before that, as a Download
  // takes it, forget them.
  const [awaitedPaste, setAwaitedPaste] = useState<{
    readonly add?: string;
    readonly links: ReadonlyArray<string>;
  }>();
  const awaitedAdd = awaitedPaste?.add;
  const awaitedHere = awaitedAdd !== undefined && paste.some((a) => a.ref.key === awaitedAdd);
  const awaitedShows = awaitedHere && known && rows.some((t) => t.add === awaitedAdd);
  const awaitedSeen = useRef<string>(undefined);
  useEffect(() => {
    if (awaitedHere) awaitedSeen.current = awaitedAdd;
    const went = !awaitedHere && awaitedAdd !== undefined && awaitedSeen.current === awaitedAdd;
    if (awaitedShows || went) setAwaitedPaste(undefined);
  }, [awaitedAdd, awaitedHere, awaitedShows]);
  // How many links the look-up `on`, the box's or Several links', is reading, while it is several:
  // until its paste shows, which may be before the core answers, or the look-up ends. `before`:
  // the paste as the look-up began, so an add neither in it nor given up is the look-up's, once
  // no look-up Clear marked is unanswered: until then, it may be that one's.
  const [read, setRead] = useState<{
    readonly on: LookUp;
    readonly count: number;
    readonly before: ReadonlySet<string>;
  }>();
  const readShows =
    read !== undefined &&
    unansweredCount === 0 &&
    paste.some((a) => !read.before.has(a.ref.key) && !gone.current.has(a.ref.key));
  useEffect(() => {
    if (readShows) setRead(undefined);
  }, [readShows]);
  // `onWay` while it is the box's, which Clear ends whatever the box holds; Several links' own,
  // only a Clear of the paste.
  const boxLookUp = useRef<LookUp | undefined>(undefined);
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
  const [caret, setCaretNow] = useState<number>();
  const caretNow = useRef(caret);
  const setCaret = (at: number | undefined) => {
    caretNow.current = at;
    setCaretNow(at);
  };
  /** Puts `more` after Several links' text; where it starts there. */
  const intoSeveral = (more: string) => {
    const now = severalNow.current.text.trimEnd();
    const from = now === "" ? 0 : now.length + 1;
    setSeveral((d) => ({ ...d, text: now === "" ? more : `${now}\n${more}` }));
    return from;
  };
  const type = (box: string, at: number) => {
    setSaid(undefined);
    const to = caretNow.current;
    // Typed on before Several links took the caret: it goes where the caret will be.
    if (to !== undefined) {
      const { text: now } = severalNow.current;
      setSeveral((d) => ({ ...d, text: now.slice(0, to) + box + now.slice(to) }));
      return setCaret(to + box.length);
    }
    if (new Set(linksIn(box)).size < 2) return setText(box);
    moveToSeveral(box, at);
  };
  const moveToSeveral = (box: string, at: number) => {
    setText("");
    setCaret(intoSeveral(box) + at);
    pane({ open: "several" });
  };
  /**
   * Sends one look-up of `links` with the options, quietly, since the
   * card shows what it made and the core's toast what it left out; whether
   * the core added any, the add it made and what it says it left out.
   * Several links some of which no known site claims go to Several links
   * instead, unsent, which `"several"` says, unless the person ticked those
   * there (`ticked`).
   */
  type Sent = {
    /** `unanswered`: the call failed, with no word from the core on the links. */
    readonly out: "added" | "none" | "several" | "unanswered";
    readonly add?: string | undefined;
    readonly said?: Omit<Toast, "id"> | undefined;
    /** Lets go of the pane opening and the set-aside toast this send set up, if still its own. */
    readonly forget?: () => void;
  };
  // The options an add takes, whether they come from beside the bar (`aside`), the profile picked
  // on the add it replaces, which those of a paste leave to it, and how many links the paste held
  // as the look-up began.
  type Picks = {
    readonly options: typeof options;
    readonly aside: boolean;
    readonly profile?: string | undefined;
    readonly had: number;
    /** The links the person ticked themselves in Several links. */
    readonly turned: ReadonlySet<string>;
  };
  /** A search among a look-up's links: its words, which stand there for it, and the search they go to, once `send` knows it. */
  type Searched = { readonly words: string; on?: string | undefined };
  /** The names among a look-up's links, by their words, which stand there for them, and the search they go to; none, the device's. */
  type Named = {
    readonly by: ReadonlyMap<string, PastedName>;
    readonly on: string | undefined;
  };
  // `stop`: aborted once Clear ends the look-up, which stops what the core still works out for it;
  // one cleared before its add goes out sends none.
  const send = async (
    links: ReadonlyArray<string>,
    ticked: ReadonlySet<string>,
    stop: AbortSignal,
    over: boolean,
    by: Picks,
    searched: Searched | undefined,
    named: Named | undefined,
  ): Promise<Sent> => {
    // A paste put back for its Clear that this look-up's add may set aside again stays set aside,
    // its Undo the new paste's: pressed later, it brings the paste back to stay.
    clearWhenBack.current.clear();
    let out: Sent = { out: "none" };
    const opened = composerOpened.current;
    const inputs = () =>
      links.map((url) => {
        const name = named?.by.get(url);
        if (name !== undefined)
          return {
            _tag: "search" as const,
            words: url,
            ...(named?.on === undefined ? {} : { on: named.on }),
            match: name.length === undefined ? {} : { length: name.length },
          };
        return url === searched?.words && searched.on !== undefined
          ? { _tag: "search" as const, words: url, on: searched.on }
          : { _tag: "link" as const, url };
      });
    await by.options.lookUp(async (choices, own, sends) => {
      const profile = own ?? by.profile;
      const planNow = () =>
        s.plan(
          {
            of: {
              _tag: "add",
              inputs: inputs(),
              choices,
              ...(profile === undefined ? {} : { profile: profile as never }),
            },
            light: true,
          } as PlanPayload,
          stop,
        );
      let plan = await planNow();
      const offered =
        searched && plan.inputs?.flatMap((ip) => ip.actions).find((a) => a.code === "search");
      // Links pasted meanwhile are looked up with the search, which goes where it first went.
      if (searched && offered) {
        searched.on = (
          offered.call as { inputs?: ReadonlyArray<{ on?: string }> } | undefined
        )?.inputs?.[0]?.on;
        // The look-up of all of them takes the words only once they are a search.
        if (links.length > 1) plan = await planNow();
      }
      if (wantsSeveral(plan.inputs ?? [], ticked)) {
        out = { out: "several" };
        return undefined;
      }
      if (stop.aborted) return undefined;
      const look = plan.actions?.find((a) => a.code === "look_up") ?? offered;
      if (look?.call?._tag === "add")
        sends((look.call.choices ?? {}) as { readonly [k: string]: unknown });
      // Set before sending: the watch may show the new paste before the add's answer comes. Each
      // send lets go only of what it set, which a newer one may have replaced.
      const opening = links.length > 1 ? { at: opened, over } : undefined;
      const before = [...paste.map((p): string => p.ref.key), ...coming.map(([key]) => key)];
      const rep = before.length ? { count: by.had, before: new Set(before) } : undefined;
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
      if (added.length) {
        setReplacedBy({ add: sent?.add, links: links.length });
        // The core keeps only the last paste set aside: an earlier one's Undo is over.
        if (!sent?.add || !replacedToast.current?.keys.has(sent.add))
          replacedToast.current?.withdraw();
      } else forget();
      // A link of one's own ticked in Several links stays ticked, to download again.
      const again =
        links.length > 1
          ? tickedAgain(
              plan.inputs ?? [],
              by.turned,
              new Set((sent?.skipped ?? []).map((k) => Number(k.path?.[1]))),
              added,
            )
          : [];
      if (again.length)
        void s
          .edit(
            again.map((id) => ({ ref: { _tag: "task", id }, patch: { ticked: true } }) as never),
          )
          .then(
            (r) => r.results.flatMap((k) => unsavedIn({ results: [k] }) ?? []),
            (e: unknown) => [unsavedBy(e)],
          )
          .then((no) => {
            for (const t of unsavedToasts(no, "download")) s.toast(t);
          });
      out = {
        out: added.length ? "added" : sent?.unknown ? "unanswered" : "none",
        add: sent?.add,
        said: sent?.said,
        forget,
      };
      return added.length ? sent?.add : undefined;
    }, by);
    return out;
  };
  /**
   * Looks `links` up as one paste, then once more with those pasted meanwhile, until none were;
   * whether the core added any. One link of the box's stays in it, its card waiting under it;
   * several are the pane's, and the box keeps `left`, which holds no link. Several that make no
   * paste all go to Several links, unsent, `words` being the text they were read from: none is
   * lost, and none is in two places. `asked`: Several links' draft the links were ticked in, which
   * then comes back, before anything put there meanwhile, in place of `rest`, what the look-up left
   * there. `searched`: the one of `links` that is a search's words; `named`, those that are names.
   */
  const lookUp = (
    links: ReadonlyArray<string>,
    {
      left = "",
      words = links.join("\n"),
      over = false,
      asked,
      rest = "",
      searched,
      named,
    }: {
      left?: string;
      words?: string;
      over?: boolean;
      asked?: SeveralDraft;
      rest?: string;
      searched?: Searched;
      named?: Named;
    } = {},
  ): Promise<boolean> => {
    // Several links' links, `joined` those pasted since, before anything put there meanwhile.
    const draftBack = (asked: SeveralDraft, joined: string) => {
      const now = severalNow.current;
      setSeveral(
        withFiles(
          {
            ...asked,
            text: [asked.text, joined, now.text === rest ? "" : now.text]
              .map((t) => t.trim())
              .filter(Boolean)
              .join("\n"),
            turned: { ...asked.turned, ...now.turned },
          },
          now.files,
        ),
      );
    };
    const on: LookUp = {
      since: [],
      cleared: false,
      before: new Set(),
      stop: new AbortController(),
      ...(asked === undefined ? {} : { giveBack: () => draftBack(asked, "") }),
    };
    onWay.current = on;
    if (asked === undefined) boxLookUp.current = on;
    setLooking(true);
    const ticked = new Set(asked === undefined ? [] : links);
    // The add of the look-up before the links that joined it, which the next one's replaces.
    let prior: { readonly add: string; readonly forget?: (() => void) | undefined } | undefined;
    const undoPrior = (ofPaste = false) => {
      if (prior === undefined) return;
      prior.forget?.();
      if (!on.went?.has(prior.add)) clearWhenShown(prior.add, ofPaste);
    };
    const toSeveral = (text: string, op: BarOp) => {
      undoPrior();
      setAwaitedPaste(undefined);
      if (asked === undefined) intoSeveral(text);
      else draftBack(asked, text.slice(words.length));
      pane(op);
    };
    const rounds = async (): Promise<boolean> => {
      let all = links;
      let text = words;
      const from = {
        had: linksNow.current,
        aside: asked !== undefined,
        turned: new Set(links.filter((l) => asked?.turned[l] === true)),
      };
      let by: Picks = { options, ...from };
      for (;;) {
        // Cleared while the round before was undone: as one cleared while it is sent, below.
        if (on.cleared) {
          undoPrior(on.paste);
          return false;
        }
        const one = all.length === 1 ? all[0] : undefined;
        const inBox = asked === undefined ? one : undefined;
        setSaid(undefined);
        ended.current = undefined;
        setAwaitedPaste(asked === undefined && one === undefined ? { links: all } : undefined);
        const before = new Set<string>(heldNow.current.map((a) => a.ref.key));
        on.before = before;
        setRead(one === undefined ? { on, count: all.length, before } : undefined);
        setLookingAt(inBox);
        if (asked === undefined) setBox(inBox ?? left);
        const sent = await send(all, ticked, on.stop.signal, over, by, searched, named).catch(
          (e: unknown): Sent => {
            if (!on.cleared) s.toast(unsavedToast(unsavedBy(e)));
            return { out: refusedBy(e) ? "none" : "unanswered" };
          },
        );
        const made = sent.out === "added" ? sent.add : undefined;
        if (on.cleared) {
          // Cleared meanwhile: the box stays as Clear left it, and the paste goes as it shows,
          // opening no pane and saying nothing of a paste it set aside, which comes back
          // (`clearShown`).
          sent.forget?.();
          undoPrior(on.paste);
          if (made !== undefined && !on.went?.has(made)) clearWhenShown(made, on.paste);
          return false;
        }
        const more = on.since.filter((l) => !all.includes(l));
        on.since = [];
        // Those that joined go on with these, unless Several links takes them all.
        if (more.length) text = `${text}\n${more.join("\n")}`;
        if (more.length && (sent.out === "added" || one !== undefined)) {
          if (made !== undefined) {
            // Replaced by the next, it never takes the box.
            gone.current.add(made);
            prior = { add: made, forget: sent.forget };
            const back = await undoIn(made);
            // Picked meanwhile, on it or before it showed.
            const now = optionsNow.current;
            const shows = pasteNow.current.some((a) => a.ref.key === made);
            by = { options: now, profile: shows ? now.named : undefined, ...from };
            if (back !== undefined && !on.cleared && (await putBack(made, back))) {
              prior = undefined;
              foundIsBack(made);
            }
          } else by = { options: optionsNow.current, ...from };
          all = [...all, ...more];
          continue;
        }
        if (made !== undefined && foundNow.current) void offerFound(made);
        setSaid(sent.said);
        if (sent.out === "added" || inBox !== undefined) {
          if (asked !== undefined) return sent.out === "added";
          const box = inBox ?? left;
          ended.current = {
            box,
            made: made === undefined ? undefined : { box, add: made },
            ...(sent.out === "unanswered" ? { unanswered: true as const } : {}),
          };
          // The add the box stands for is the paste's once it shows: until then, none.
          if (inBox !== undefined && made !== undefined)
            setBoxPaste({ text: inBox, add: "", of: made });
          // None to await once a Download took it before this answer.
          if (inBox === undefined && made !== undefined)
            setAwaitedPaste(gone.current.has(made) ? undefined : { add: made, links: all });
          return sent.out === "added";
        }
        // The person's own Look up opens its draft again unless a pane is open.
        toSeveral(
          text,
          asked !== undefined && !more.length ? { show: "several" } : { open: "several" },
        );
        return false;
      }
    };
    const p = rounds().finally(() => {
      if (running.current === p) running.current = undefined;
      if (unanswered.current.delete(on)) countUnanswered();
      setRead((now) => (now?.on === on ? undefined : now));
      // A cleared look-up let the box go when Clear marked it.
      if (onWay.current !== on) return;
      letGo();
      // Back to the box for the next paste, unless the person moved on meanwhile.
      if (asked === undefined && hereNow.current) pane({ focus: "unlessMoved" });
    });
    running.current = p;
    return p;
  };
  // The look-up, ended or cleared, holds the box no more.
  const letGo = () => {
    onWay.current = undefined;
    boxLookUp.current = undefined;
    setLooking(false);
    setLookingAt(undefined);
  };
  // The link the clipboard watch put in the box, while it is still only offered.
  const watched = () => {
    const f = filled.current;
    return f !== undefined && !mine && !ended.current && textNow.current === f.after
      ? f
      : undefined;
  };
  // The box's link while the core hasn't answered for it: the person's own, or one offered them.
  // One being looked up, one its paste stands for, or one the core refused, saying why, is not:
  // the next paste takes its place.
  const ownLinks = () =>
    onWay.current !== undefined ||
    mine ||
    (ended.current?.box === textNow.current && !ended.current.unanswered)
      ? []
      : [...new Set(linksIn(textNow.current))];
  const take = async (pasted: string, over = false): Promise<boolean> => {
    // One pasted twice stays twice: the core says which it repeats.
    const found = linksIn(pasted);
    const waiting = copiedNow.current.filter((l) => !found.includes(l));
    // Several lines with no link are a list of names, which the person sees before any is asked for.
    if (searching && !found.length && namesIn(pasted).length > 1) {
      setCaret(intoSeveral(pasted.trim()) + pasted.trim().length);
      pane({ open: "several" });
      return false;
    }
    if (onWay.current) {
      onWay.current.since = [...onWay.current.since, ...found];
      if (found.length) setCopied(waiting);
      return false;
    }
    if (!found.length) {
      setText([mine ? "" : textNow.current.trim(), pasted.trim()].filter(Boolean).join("\n"));
      return false;
    }
    // One the watch put in the box is still only offered, so it waits with the others.
    const f = watched();
    if (f !== undefined) setText(f.before);
    setCopied(f === undefined || found.includes(f.link) ? waiting : [...waiting, f.link]);
    const own = ownLinks().filter((l) => !found.includes(l));
    const box = textNow.current.trim();
    return lookUp([...own, ...found], {
      left: linksIn(box).length ? "" : box,
      over,
      ...(own.length ? {} : { words: pasted.trim() }),
    });
  };
  const offer = (offered: ReadonlyArray<string>) => {
    const inBox = linksIn(textNow.current);
    // Words in it are the person's own, maybe a search's.
    const empty = textNow.current.trim() === "";
    const f = watched();
    const held = new Set([...inBox, ...copiedNow.current]);
    const fresh = [...new Set(offered)].filter((l) => !held.has(l));
    if (!fresh.length) return undefined;
    if (fresh.length === 1 && empty && !copiedNow.current.length) {
      const before = textNow.current;
      const after = [before.trim(), fresh[0]!].filter(Boolean).join("\n");
      setText(after);
      filled.current = { before, after, link: fresh[0]! };
      return { before, after };
    }
    if (f !== undefined) setText(f.before);
    setCopied([...copiedNow.current, ...(f ? [f.link] : []), ...fresh]);
    return undefined;
  };
  // The copied links and the box's own go to Several links, open or opening.
  const copiedToSeveral = () => {
    const own = ownLinks();
    const all = [...own, ...copiedNow.current].join("\n");
    if (own.length) setText("");
    setCopied([]);
    if (all) setCaret(intoSeveral(all) + all.length);
    pane({ open: "several" });
  };
  // The draft's text around the last Edit links: while it is still that `after`, another Edit
  // links starts from `before`. None once Look up took the draft, whose links are then asked for.
  const edited = useRef<{ before: string; after: string } | undefined>(undefined);
  const editPaste = () => {
    const { text: now } = severalNow.current;
    const before = edited.current?.after === now ? edited.current.before : now;
    const held = new Set([...linksIn(before), ...namesIn(before).map((n) => n.words)]);
    const inputs = paste.flatMap((a) => a.spec.inputs);
    const lines = new Map(inputs.map((i) => [inputText(i), inputLine(i)]));
    const more = [...lines].flatMap(([text, line]) => (held.has(text) ? [] : [line]));
    const names = inputs.flatMap((i) => (i._tag === "search" ? [i.words] : []));
    const after = [before.trimEnd(), ...more].filter(Boolean).join("\n");
    edited.current = { before, after };
    // A link unticked there, or one of their own they ticked, stays as they left it.
    const turned = Object.fromEntries(
      rows.flatMap((t) => {
        // As the draft holds the link: the core cleans a task's.
        const input = paste.find((a) => a.ref.key === t.add)?.spec.inputs[t.inputIndex ?? 0];
        return input !== undefined && (t.unticked || marksCopy(t))
          ? [[inputText(input as Task["input"]), t.unticked !== true] as const]
          : [];
      }),
    );
    setSeveral((d) => ({
      ...d,
      text: after,
      // A name beside links starts unticked, but these were looked up.
      turned: { ...d.turned, ...Object.fromEntries(names.map((n) => [n, true])), ...turned },
    }));
    pane({ open: "several" });
  };
  const namesElsewhere = (names: ReadonlyArray<PastedName>) => {
    setCaret(intoSeveral(names.map(nameLine).join("\n")));
    setSeveral((d) => ({
      ...d,
      turned: { ...d.turned, ...Object.fromEntries(names.map((n) => [n.words, true])) },
    }));
    pane({ open: "several" });
  };
  const openCopied = async (): Promise<boolean> => {
    if (!copiedNow.current.length || onWay.current) return false;
    if (paneShown.current !== "several") return take(copiedNow.current.join("\n"), true);
    copiedToSeveral();
    return false;
  };
  const lookUpNow = useRef(lookUp);
  lookUpNow.current = lookUp;
  /**
   * The box as it stands, looked up: after any look-up on its way, the box's or Several links',
   * with the links pasted during it, but never again once one that ended meanwhile made none.
   * Its text then, and the paste the last look-up made, which it stands for; none once a look-up
   * of it adds none. A box whose earlier look-up made none is looked up again.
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
      const own = linksIn(box);
      if (!own.length || !(await lookUpNow.current(own))) return undefined;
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
        (e: unknown) => !(e instanceof AddGone || refusedBy(e)),
      )
      .then((pasted) => {
        const b = boxPasteNow.current;
        if (!current || pasted || b?.add !== "" || b.of !== awaited) return;
        const now = pasteNow.current;
        const shown = pasteIsOne(now) ? now[0] : undefined;
        const shownText = shown && inputText(shown.spec.inputs[0]!);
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
  const lookUpSeveral = async (links: ReadonlyArray<string>, ask: SeveralAsk) => {
    if (onWay.current) return;
    const asked = severalNow.current;
    const rest = ask.rest.map(nameLine).join("\n");
    setSeveral({ ...emptyDraft, text: rest });
    edited.current = undefined;
    // One name alone is a search: its results open, to pick from.
    const [only] = ask.names;
    if (!links.length && !rest && only !== undefined && ask.names.length === 1) {
      // Words waiting in the box stay there.
      if (textNow.current.trim() === "" || mine) return search(only.words, ask.on);
      await lookUp([only.words], { asked, searched: { words: only.words, on: ask.on } });
      return;
    }
    const by = new Map(ask.names.map((n) => [n.words, n]));
    await lookUp([...links, ...by.keys()], { asked, rest, named: { by, on: ask.on } });
  };
  const typed = text.trim().length > 0;
  // The box's look-up answered and its paste hasn't shown yet: the box already stands for it,
  // while the core may still show it (once it has none, the link is typed again).
  const waitsOwn =
    boxPaste?.add === "" && text === boxPaste.text && (options.coming || paste.length > 0);
  const links = typed && !mine && !waitsOwn ? linksIn(text) : [];
  const cardLink =
    mine || waitsOwn ? text : lookingAt !== undefined && text === lookingAt ? text : undefined;
  // Cut well past what a search takes (`SEARCH_WORDS_MAX`), so a whole document pasted by mistake
  // isn't sent to the core at every change.
  const words =
    typed && cardLink === undefined && !looking && links.length === 0
      ? searchWordsOf(text).slice(0, 5 * SEARCH_WORDS_MAX)
      : undefined;
  /**
   * Clears the paste; one the user changed is set aside, and the toast offers its Undo for as
   * long. The adds whose Clear the core refuses, as one changed since the window read it, are
   * told in one toast and stay the paste the box may stand for.
   */
  const clearPaste = (of: ReadonlyArray<Add> = paste) =>
    clearAdds(
      pasteActions(of, "clear").map(({ add, action }) => ({
        key: add.ref.key,
        links: linksOf([add]),
        send: () => s.send(action),
      })),
    );
  type Clearing = {
    readonly key: string;
    readonly links: number;
    readonly send: () => Promise<WriteReport | undefined>;
  };
  // `first`: what an Undo of it does first, for adds hidden before they showed.
  const clearAdds = async (clear: ReadonlyArray<Clearing>, first?: () => void) => {
    for (const a of clear) gone.current.add(a.key);
    const refused: Unsaved[] = [];
    const sent = await Promise.all(
      // Each report is read as `useAct` reads one. The provider holds the whole window, so it
      // calls none of the words' hooks `useAct` does, whose failure would then fail the window.
      clear.map(async (a) => {
        let no: Unsaved | undefined;
        let report: Awaited<ReturnType<typeof s.send>> | undefined;
        try {
          report = await a.send();
          no = unsavedIn(report);
        } catch (e) {
          no = unsavedBy(e);
        }
        if (no === undefined) return { links: a.links, report };
        refused.push(no);
        gone.current.delete(a.key);
        setLeaving((was) => (was.has(a.key) ? new Set([...was].filter((k) => k !== a.key)) : was));
        return undefined;
      }),
    );
    if (refused.length > 0) {
      for (const t of unsavedToasts(refused, "paste")) s.toast(t);
      setKept((n) => n + 1);
    }
    const cleared = sent.flatMap((x) => (x ? [x] : []));
    const undo = undoOf(
      cleared.flatMap((x) =>
        (x.report?.results ?? []).flatMap((q) => (q.actions ?? []) as ReadonlyArray<Action>),
      ),
    );
    if (!undo) return;
    const count = cleared.reduce((n, x) => n + x.links, 0);
    s.toast({
      key: "pastePane.cleared",
      values: { count },
      ...withUndo(undo, first && { first }),
    });
  };
  /** The Clear of the add `key` of `links` whose record, which would offer it, hasn't come. */
  const clearingOf = (key: string, links: number): Clearing => ({
    key,
    links,
    send: async () => {
      const r = await s.edit([{ ref: { _tag: "add", key }, patch: { clear: true } } as EditItem]);
      // Gone already, as once another window took it: as cleared.
      return r.results.every((k) => k.skipped.some((c) => c.code === "not_found")) ? undefined : r;
    },
  });
  const hide = (keys: ReadonlyArray<string>) => setLeaving((was) => new Set([...was, ...keys]));
  const unhide = (keys: ReadonlyArray<string>) => {
    for (const key of keys) gone.current.delete(key);
    setLeaving((was) => new Set([...was].filter((k) => !keys.includes(k))));
  };
  /** Clears the `pastes` this window found, still worked out. */
  const clearFound = (pastes: ReadonlyArray<readonly [string, number]>) => {
    const keys = pastes.map(([key]) => key);
    hide(keys);
    return clearAdds(
      pastes.map(([key, links]) => clearingOf(key, links)),
      () => unhide(keys),
    );
  };
  /**
   * Clears the add `key` of a look-up made while the paste this window found is still worked out,
   * as `clearShown` does, but at once: it shows only after that paste would, and the core puts a
   * changed paste back only for a while. `ofPaste`: the Clear was of the paste, so the one put
   * back is cleared in turn, its toast offering the Undo. So is one back already, as by another
   * window's Undo, which this add can't put back; the Clear of one gone for good says nothing.
   */
  const clearUnread = async (key: string, ofPaste: boolean) => {
    const was = [...(foundNow.current ?? [])];
    gone.current.add(key);
    hide([key, ...(ofPaste ? was.map(([k]) => k) : [])]);
    const back = await undoIn(key);
    const old = back && restoredBy(back);
    if (back !== undefined && old !== undefined && (await putBack(key, back))) {
      foundIsBack(key);
      if (!ofPaste) return unhide([old]);
      return clearFound([[old, was.find(([k]) => k === old)?.[1] ?? 1]]);
    }
    await clearAdds([clearingOf(key, 1)]);
    if (ofPaste) await clearFound(was);
  };
  /**
   * Offers the Undo of the changed paste this window found, which the add `key` set aside, without
   * waiting for that add to show, by when the core may take the Undo no more.
   */
  const offerFound = async (key: string) => {
    const was = replacing.current;
    const undo = was && (await undoIn(key));
    if (!undo || replacing.current !== was || gone.current.has(key)) return;
    const done = () => {
      foundIsBack(key);
      const old = restoredBy(undo);
      if (old !== undefined) unhide([old]);
      // The box stood for the add, which the Undo cleared.
      if (boxPasteNow.current?.of !== key) return;
      if (textNow.current === boxPasteNow.current.text) setText("");
      setBoxPaste(undefined);
    };
    tellReplaced(was, new Set([key]), undo, { done });
  };
  /** The Undo the core offers on the add `key` for a changed paste it set aside, as it stands now. */
  const undoIn = (key: string) =>
    s.getAdd(key as never).then(
      (a) => undoOf(a.actions as ReadonlyArray<Action>),
      () => undefined,
    );
  /** The add an Undo brings back. */
  const restoredBy = (back: Action) =>
    (back.call as { batch?: ReadonlyArray<{ ref?: { key?: string } }> }).batch?.[0]?.ref?.key;
  /**
   * Puts back, by `back`, the changed paste the add `key` set aside, which clears that add: the
   * core keeps only the last paste set aside, so the add that follows sets it aside again, with
   * an Undo that works. Whether it did.
   */
  const putBack = async (key: string, back: Action): Promise<boolean> => {
    if (replacedToast.current?.keys.has(key)) replacedToast.current.withdraw();
    const restored = restoredBy(back);
    // Back only until then, it doesn't take the box.
    if (restored !== undefined) gone.current.add(restored);
    const no = await unsaved(s.send(back, [], { quiet: true }));
    if (no !== undefined && restored !== undefined) gone.current.delete(restored);
    return no === undefined;
  };
  // Clears the add `key` once it shows in the paste, which it may have already, and keeps it out
  // of the box meanwhile.
  const clearWhenShown = (key: string, ofPaste = false) => {
    if (foundNow.current) return void clearUnread(key, ofPaste);
    gone.current.add(key);
    clearOnShow.current.set(key, ofPaste);
    setLeaving((was) => new Set([...was, key]));
    clearShown(heldNow.current);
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
      // Refused, as for an add already set aside, it is gone all the same: nothing to say. One that
      // is not, as with no word from the core, shows again, and a toast says why.
      const clearIt = () =>
        void unsaved(s.send(a.action)).then((no) => {
          if (no === undefined || !heldNow.current.some((h) => h.ref.key === key)) return;
          gone.current.delete(key);
          setLeaving((was) => new Set([...was].filter((k) => k !== key)));
          setKept((n) => n + 1);
          for (const t of unsavedToasts([no], "paste")) s.toast(t);
        });
      // Its actions as the core has them now: the record that showed may predate the paste it
      // set aside.
      void s.getAdd(key).then(
        (fresh) => {
          const back = undoOf(fresh.actions as ReadonlyArray<Action>);
          if (back === undefined) return clearIt();
          if (replacedToast.current?.keys.has(key)) replacedToast.current.withdraw();
          const restored = restoredBy(back);
          // It shows again in its pane, as it did before the add replaced it.
          if (restored !== undefined) {
            if (ofPaste) clearWhenBack.current.add(restored);
            else swapBack.current = { keys: new Set([restored]), open: true };
          }
          void unsaved(s.send(back)).then((no) => {
            if (no === undefined) return;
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
    if (clearOnShow.current.size) clearShown(held);
    const back = held.filter((a) => clearWhenBack.current.delete(a.ref.key));
    if (back.length) void clearPaste(back);
    const now = new Set<string>(held.map((a) => a.ref.key));
    const left: string[] = [];
    for (const k of gone.current)
      if (now.has(k)) shownGone.current.add(k);
      else if (shownGone.current.delete(k)) {
        gone.current.delete(k);
        clearOnShow.current.delete(k);
        left.push(k);
      }
    if (left.length)
      setLeaving((was) =>
        left.some((k) => was.has(k)) ? new Set([...was].filter((k) => !left.includes(k))) : was,
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the core's paste changes
  }, [held.map((a) => a.ref.key).join()]);
  const clearsPaste = mine || !typed;
  const clear = () => {
    const showed = clearsPaste ? pasteActions(paste, "clear").map((a) => a.add.ref.key) : [];
    if (clearsPaste) void clearPaste();
    else if (boxPaste?.add === "" && boxPaste.of !== undefined) clearWhenShown(boxPaste.of);
    if (clearsPaste && coming.length > 0) {
      if (replacedBy === undefined) void clearFound(coming);
      else for (const [key] of coming) void clearUnread(key, true);
    }
    const on = boxLookUp.current ?? (clearsPaste ? onWay.current : undefined);
    if (on) {
      setRead(undefined);
      on.cleared = true;
      on.stop.abort();
      on.paste = clearsPaste;
      on.went = new Set(showed);
      on.giveBack?.();
      unanswered.current.add(on);
      countUnanswered();
      letGo();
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
  const x = useText();
  const [sizeAsk, setSizing] = useState<SizeQuestion>();
  const [sendWith, setSendWith] = useState<With>({});
  // It was this paste's: with nothing left in the bar, the next starts with none.
  const nothingHeld = text === "" && paste.length === 0;
  useEffect(() => {
    if (nothingHeld) setSendWith({});
  }, [nothingHeld]);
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
  const asksSize = sizing !== undefined;
  useEffect(() => {
    if (!here && asksSize) return;
    awayToast.current?.();
    awayToast.current = undefined;
  }, [here, asksSize]);
  const [repeatOf, setRepeat] = useState<Repeat>();
  // The copies still in Downloads: one another window removed leaves nothing to show.
  const copies =
    repeatOf?.of.filter((id) => s.downloadsComing || s.tasks.some((t) => t.ref.id === id)) ?? [];
  const repeat =
    repeatOf && copies.length > 0 && paste.some((a) => repeatOf.adds.has(a.ref.key))
      ? { ...repeatOf, of: copies }
      : undefined;
  // Left out while another screen shows, a Download says so in a toast whose Show opens
  // Downloads, where the note offers Add it again. That toast goes once the note does or
  // Downloads shows.
  const repeatToast = useRef<(() => void) | undefined>(undefined);
  const showsRepeat = repeat !== undefined;
  useEffect(() => {
    if (!here && showsRepeat) return;
    repeatToast.current?.();
    repeatToast.current = undefined;
  }, [here, showsRepeat]);
  // A press while a change of the options is on its way is taken at once and sent once the paste
  // holds them all, as that paste then offers it (`latest`). Whether to: not where one wasn't
  // saved, which a toast says, nor once the paste gave way to another or is gone.
  const saved = async () => {
    setBusy(true);
    const all = await options.saved().finally(() => setBusy(false));
    const now = pasteNow.current;
    if (!all || !now.length) return false;
    if (now.map((a) => a.ref.key).join() === pasteKeys) return true;
    sayReplaced();
    return false;
  };
  // Sends the paste's `code`, under the yes to the size the person saw (`asked`) and a how many;
  // `again`: adds again what is already in Downloads, `adds` only, all of the paste when absent.
  const run = async (
    code: Code,
    o: {
      readonly asked?: ReadonlyMap<string, Size>;
      readonly howMany?: number | "all";
      readonly with?: With;
      readonly again?: true;
      readonly adds?: ReadonlySet<string>;
    } = {},
  ): Promise<Pressed> => {
    if (!options.settled) return (await saved()) ? latest.current.run(code, o) : undefined;
    const { asked, howMany, with: using = sendWith } = o;
    const startAt = startAhead(using);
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
        with: using,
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
          ...(startAt === undefined ? {} : { startAt }),
          ...(using.speedLimit === undefined ? {} : { byteRate: using.speedLimit }),
        },
        (path) => path,
      );
      return [
        ...("fills" in filled ? (filled.fills as ReadonlyArray<Fill>) : []),
        ...(o.again ? againFills(x.action) : []),
      ];
    };
    setBusy(true);
    setSending(code);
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
              with: using,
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
          ...(reports.some((r) => sizeSkipped(r) === undefined && startedAny(r))
            ? { with: using }
            : {}),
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
      // The paste's downloads those tasks are, by title: three, then how many more.
      const namesOf = (ids: ReadonlyArray<string>) => {
        const on = rows.filter((t) => ids.includes(t.ref.id));
        const names = x.lists({ type: "unit" }).format(on.slice(0, 3).map(titleOf));
        return on.length > 3
          ? x.t("queue.reachMore", { names, count: on.length - 3 })
          : names || undefined;
      };
      // What the core left out: each add's refusal, and the skips of each it answered, one line
      // for each reason with the downloads it is about.
      const refusals = sent.flatMap((r) => (r.status === "rejected" ? [unsavedBy(r.reason)] : []));
      const left = reports
        .flatMap((r) => (r?.results ?? []).flatMap((q) => q.skipped))
        .filter((k) => !isSizeAsk(k) && k.code !== "in_downloads");
      const byReason = Map.groupBy(left, (k) => JSON.stringify([k.code, k.params, k.missing]));
      const skips = [...byReason.values()].map((ks) => {
        const [k] = ks as [(typeof ks)[number]];
        // For a task's skip, the core names the set it left out.
        const ids = ks.flatMap(
          ({ of }) => (of as { readonly where?: TaskSet | null }).where?.ids ?? [],
        );
        const names = namesOf(ids);
        return {
          kind: "skip" as const,
          code: k.code,
          params: k.params,
          message: k.message ?? k.code,
          of: k.of,
          ...(k.missing ? { missing: k.missing } : {}),
          ...(names === undefined ? {} : { names }),
        };
      });
      // An add that started a download, as the core reports it, if only in part, leaves the
      // paste; one that started nothing, such as one whose look-up failed or whose link is in
      // Downloads, stays, its skips said.
      const done = sends.filter(
        (_, i) =>
          sent[i]?.status === "fulfilled" &&
          sizeSkipped(reports[i]) === undefined &&
          startedAny(reports[i]),
      );
      // What was just added is never hidden from whoever added it.
      if (done.length > 0) showEverything();
      // A call that failed otherwise has no lines to give: it says why alone.
      const lines = [
        ...refusals.flatMap((w) => ("lines" in w ? w.lines : [])),
        ...(done.length ? [] : skips),
      ];
      if (lines.length) s.toast({ key: "toast.notSaved", lines });
      for (const reason of new Set(refusals.flatMap((w) => ("reason" in w ? [w.reason] : []))))
        s.toast(unsavedToast({ reason }));
      if (!done.length) return;
      // The choices were the paste's: once it is downloaded, they go, and the box empties, unless
      // the person changed it while it was sent.
      for (const d of done) gone.current.add(d.add.ref.key);
      setSendWith({});
      pane({ hide: "choices" });
      const box = boxPasteNow.current;
      if (box !== undefined && done.some((d) => d.add.ref.key === box.add)) {
        if (textNow.current === box.text) setText("");
        setBoxPaste((b) => (b?.add === box.add ? undefined : b));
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
      // The look-up gives way to the unfinished download its link continues.
      const target = code === "accept" && !severalPasted ? rows[0]?.continues : undefined;
      if (
        target !== undefined &&
        (await s.getTask(target).then(linkStoppedOf, () => undefined)) !== undefined
      ) {
        s.toast({ key: "add.continuing" });
        return { ended: true };
      }
      // Taken just as every look-up failed: Downloads has them as failed, and nothing started.
      const failed = takenForNothing(reports.filter((_, i) => done.includes(sends[i]!)));
      if (failed.length > 0) {
        // The first few say why; Downloads shows each.
        const why = (
          await Promise.all(failed.slice(0, 3).map((id) => s.getTask(id).catch(() => undefined)))
        ).flatMap((t) => (t?.state._tag === "failed" ? [t.state.failure] : []));
        const lines = [...new Map(why.map((f) => [f.message, f])).values()].map((f) => ({
          kind: "failure" as const,
          code: f.code,
          message: f.message,
          params: f.params,
        }));
        s.toast({ key: "toast.lookUpFailed", values: { count: failed.length }, lines });
        return { ended: true };
      }
      s.toast({
        key: starting
          ? startAt !== undefined
            ? "add.with.toast"
            : counted
              ? "pastePane.downloading"
              : "add.downloading"
          : "toast.addedPaused",
        values:
          starting && startAt !== undefined
            ? { time: x.dateTime(startAt) }
            : counted && starting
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
      setSending(undefined);
    }
  };
  // Choose first: a paste of several shows in the side pane; a video looked up as its list is
  // switched first to the video alone, with nothing started, or kept as the list, and one taken as
  // the video is switched back to its list, each one call the core composes; then the paste's links
  // that can still ask open, at its one link (`at`).
  const choose = async (how: "one" | "item" | "list" | "back", at = t): Promise<Pressed> => {
    if (severalPasted && !mine) return void pane({ open: "paste" });
    if (!at) return;
    if (!options.settled) return (await saved()) ? latest.current.choose(how, at) : undefined;
    const sw =
      how === "item"
        ? "choose_item"
        : how === "list"
          ? "keep_list"
          : how === "back"
            ? "choose_list"
            : undefined;
    const a = sw ? pasteActions(paste, sw)[0]?.action : undefined;
    if (a) {
      setBusy(true);
      // A keep or a switch not saved leaves the chooser shut; the toast says why.
      const no = await unsaved(s.send(a, []));
      setBusy(false);
      if (no) return void s.toast(unsavedToast(no));
    }
    const ids = rows.filter((r) => r.state._tag !== "failed").map((r) => r.ref.id);
    return { chose: { ids, at: at.ref.id } };
  };
  const latest = useRef({ run, choose });
  latest.current = { run, choose };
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
  // `lost`: the options' as it was pressed. Once one more wasn't saved, the press is dropped.
  type Soon = { readonly press: Press; readonly lost: number; readonly made?: Made };
  const [soon, setSoon] = useState<Soon>();
  const soonNow = useRef<Soon | undefined>(undefined);
  const setSoonBoth = (to: Soon | undefined) => {
    soonNow.current = to;
    setSoon(to);
  };
  // Whether the paste a press was drawn over has since given way to another: the press was for
  // that one, so nothing starts, and `sayReplaced` says what the core says of a record changed
  // since.
  const replaced = (drawn: AddFlow | undefined) => {
    if (drawn === undefined || !drawn.paste.length) return false;
    const keys = (adds: ReadonlyArray<Add>) => adds.map((a) => a.ref.key).join();
    return keys(drawn.paste) !== keys(pasteNow.current);
  };
  const sayReplaced = () => {
    const message = "The paste changed since it was read";
    s.toast(unsavedToast({ lines: [{ kind: "refusal", code: "stale", message }] }));
  };
  const press = (pr: Press, drawn?: AddFlow) => {
    // Pressed while the box's link was being read, it is for what that look-up makes, whose links
    // may have left the box by now.
    const waits = drawn !== undefined && !drawn.mine && drawn.cardLink !== undefined;
    // Once the box holds another link, it is for neither. A typed link's is for that link,
    // whatever paste waits beside it.
    const box = textNow.current;
    const over = waits
      ? box !== drawn.text && linksIn(box).length > 0
      : !drawn?.links.length && replaced(drawn);
    if (over) return sayReplaced();
    // Words are the box's own: Choose first is their search, and no other press is for them, nor
    // for a paste or copied links beside them.
    if (!waits && words !== undefined) {
      if ("choose" in pr) search(words);
      return;
    }
    // Choose first on the paste before the window has read its links waits for them, as after a
    // look-up: it has no link to open yet.
    const now = mine && !("choose" in pr && !known);
    if (!waits && (now || (severalPasted && links.length === 0 && cardLink === undefined))) {
      // The latest press is the one that counts: one waiting for its look-up goes.
      setSoonBoth(undefined);
      return void sendNow(pr).then(after);
    }
    const empty = !waits && !links.length && cardLink === undefined;
    if (empty && (looking || !copiedNow.current.length)) return;
    const waiting: Soon = { press: pr, lost: options.lost };
    setSoonBoth(waiting);
    const lookedUp = empty
      ? openCopied().then((added) => (added ? ended.current?.made : undefined))
      : lookUpBox();
    void lookedUp.then((made) => {
      if (soonNow.current !== waiting) return;
      setSoonBoth(made === undefined ? undefined : { ...waiting, made });
    });
  };
  const search = (typedWords: string, on?: string) => {
    // As the core keeps them, so the box holds what its paste says.
    const kept = searchWordsOf(typedWords);
    // More than a search takes, which may be cut text: the box keeps the whole.
    if (!searching || onWay.current || [...kept].length > SEARCH_WORDS_MAX) return;
    const waiting: Soon = { press: { choose: "one" }, lost: options.lost };
    setSoonBoth(waiting);
    void lookUp([kept], { searched: { words: kept, on } }).then(() => {
      if (soonNow.current !== waiting) return;
      const made = ended.current?.made;
      setSoonBoth(made === undefined ? undefined : { ...waiting, made });
    });
  };
  useEffect(() => {
    const made = soon?.made;
    if (soon === undefined || made === undefined) return;
    // The box holds other links now, as the person changed it: the press was for those it held.
    if (text !== made.box || soon.lost !== options.lost) return setSoonBoth(undefined);
    if (looking || busy) return;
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
  }, [soon, text, looking, busy, options.lost, paste, rows, known]);
  const can = (code: Code) =>
    !busy &&
    words === undefined &&
    t?.state._tag !== "failed" &&
    (mine
      ? pasteActions(paste, code).length > 0
      : cardLink !== undefined
        ? true
        : severalPasted && links.length === 0
          ? pasteActions(paste, code).length > 0
          : links.length > 0);

  const flow = {
    text,
    setText,
    type,
    nextLink: (at: number) => {
      const box = textNow.current;
      moveToSeveral(`${box.slice(0, at)}\n${box.slice(at)}`, at + 1);
    },
    caret,
    caretTaken: () => setCaret(undefined),
    now: () => ({ text: textNow.current, looking: onWay.current !== undefined }),
    paste,
    rows,
    known,
    reading,
    options,
    mine,
    links,
    words,
    copied,
    cardLink,
    awaitedLinks: awaitedPaste?.links,
    beingRead: (readShows ? undefined : read?.count) ?? (comingLinks > 0 ? comingLinks : undefined),
    comingLinks,
    looking,
    busy,
    sending,
    said,
    dismissSaid: () => setSaid((now) => (now === said ? undefined : now)),
    with: sendWith,
    setWith: setSendWith,
    sizing,
    answerSize: () => {
      if (sizing === undefined) return;
      void run(sizing.code, {
        asked: sizing.asked,
        with: sizing.with,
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
        with:
          repeat.with === undefined || Object.keys(sendWith).length > 0 ? sendWith : repeat.with,
        again: true,
        adds: repeat.adds,
      }).then(() => {
        // The note went with its button: focus goes back to the box, unless a question took it.
        if (hereNow.current) pane({ focus: "unlessMoved" });
      });
    },
    take: async (pasted: string) => void (await take(pasted)),
    offer,
    openCopied: () => void openCopied(),
    copiedToSeveral,
    namesElsewhere,
    editPaste,
    dropCopied: () => setCopied([]),
    lookUpSeveral,
    press,
    search,
    can,
    sendPaste: (code: Code, drawn?: AddFlow) => {
      if (replaced(drawn)) return sayReplaced();
      void run(code).then(after);
    },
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

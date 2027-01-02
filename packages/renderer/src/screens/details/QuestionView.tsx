// A task's open question. What the user came to decide shows open: a link's
// item or list, its entries, its formats. Every other choice asked, as an
// interactive add asks them all, is an amber row of the download's one
// choices editor, filled with the core's suggestion; a choice that editor
// can't draw, such as one a newer core asks, is a row under Choices. Each
// prompt starts at the core's preselection, so the answer as it stands is
// Accept. The picks fill the slots of the answer the core composed (sent
// with `forward(call, fills)`); this file builds no patch of its own. `plan`
// over that same filled answer brings what the core makes of it: its change
// list and save offers, and which choices don't act. Rows the question
// doesn't ask edit the download at once, as everywhere. In the side pane,
// the answer's buttons sit in the pane's pinned footer.
import { useAway } from "@/view/away";
import { useAddFlow } from "@/screens/queue/addFlow";
import { usePastePane } from "@/screens/queue/pastePane";
import { eachWords } from "@arroxy/client/formats";
import { codeKey } from "@arroxy/client/text";
import { flushSync } from "react-dom";
import { isPlace } from "@arroxy/contract/base";
import { listLevel } from "@arroxy/contract/choices";
import { refKey } from "@arroxy/client/live";
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type More,
  PaneCommand,
  type PaneFoot,
  PaneFooter,
  type PaneHead,
  SplitButton,
} from "@/components/pane";
import { keysOf } from "@/commands/dispatch";
import { useEdit } from "@/view/edit";
import { clearKept, keptNow, useKept } from "@/view/kept";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Hand,
  LayoutDashboard,
  ListPlus,
  RotateCcw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PathEnd } from "@/components/coded";
import { Hinted, isCut } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { fromAnswer } from "@/view/ticks";
import { inDownloadsOf, inDownloadsToast } from "@/view/again";
import { useActionText } from "@/view/action";
import { useGo } from "@/view/nav";
import { wholeOver } from "@arroxy/client/question";
import { partIn } from "@/view/part";
import { VerdictNote } from "@/screens/queue/PasteRow";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { type Action, type Task, useStore } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Asked } from "@/view/choiceEditor";
import { SeveralField, TemplateField } from "@/screens/choices/fields";
import { useLayerName, useValueText } from "@/screens/choices/words";
import { type Draft } from "@/view/choices";
import { type Among, ChoiceEditor } from "@/screens/choices/ChoiceEditor";
import { useChooseOrder } from "@/view/chooseOrder";
import {
  arroxys,
  beneathFrom,
  choiceGroups,
  type Key,
  perInput,
  severalOf,
  withoutAccepted,
  withoutHanded,
} from "@/view/choices";
import { useLiveLayer } from "@/view/layer";
import { forward } from "@arroxy/contract/decode";
import { isNamesKey } from "@arroxy/contract/values";
import { changedOf, layoutOf, same } from "@/view/question";
import { usePlan, usePlanWait } from "@/view/plan";
import { profileNameOf } from "@/view/profile";
import { changedChoices, profileActions, slotOf, slotValue } from "@/view/slots";
import { useAct } from "@/view/action";
import type { Coded } from "@/i18n";
import { type Size, sizeSkipped, sizeYes } from "@/view/size";
import { useSizeAsk } from "@/components/size-ask";
import {
  type Unsaved,
  unsaved,
  unsavedBesideSize,
  unsavedBy,
  unsavedIn,
  unsavedToast,
  useUnsavedText,
} from "@/view/refused";
import { Spinner } from "@/components/ui/spinner";
import { SaveOffer } from "@/screens/choices/SaveOffer";
import { useTaskDetail } from "@/view/detail";
import { useMakeDefault } from "@/view/makeDefault";
import {
  FormatsHead,
  FormatsPicker,
  type FormatsPickerProps,
  formatsIn,
  pickedLine,
  TracksPicker,
} from "./FormatsPicker";
import { NameField, type PlannedName } from "./NameField";
import { PartPicker } from "./PartPicker";
import { MissingPicker } from "./MissingPicker";
import { type EntriesPick, EntryList } from "./EntryList";
import { HowMany, type HowManyPick } from "./HowMany";
import { ProfileCounts } from "./ProfileCounts";
import { exactOf, type Picks, picksOf, plannedPicks, setByPicture } from "@/view/formats";
import { repickedSound, soundTilesOf } from "@/view/picker";
import {
  acts as actsUnder,
  actsUnasked,
  pickedIn,
  savedChoices,
  suggestedOf,
} from "@/view/question";
import { type questionOf, statusOf, waitOf } from "@/view/task";
import { ToneIcon, useStatusText } from "@/components/task-bits";
import { Label } from "@/components/ui/label";
import {
  insideSwitch,
  named,
  switchesFor,
  textSwitch,
  whereOf,
  whereRow,
  wheres,
  whereSwitches,
} from "@/view/subtitlesWhere";

// What a file's question leaves out: all but its folder, its name being asked above.
const allButPlace: ReadonlySet<Key> = new Set(
  choiceGroups.flatMap((g) => g.rows.map((r) => r.key)).filter((k) => k !== "folder"),
);
// The choices the formats picker holds, so the pane's choices list leaves them out.
const pickerKeys: ReadonlySet<Key> = new Set<Key>(["quality.codec", "convert.missing"]);

type Question = NonNullable<ReturnType<typeof questionOf>>;
type Prompt = Question["prompts"][number];
type ChoicePrompt = Extract<Prompt, { _tag: "choice" }>;
/**
 * What one prompt's picker holds: its value, and for entries the count it
 * adds and the entries to download again. An absent value leaves its slot as
 * the core composed it, unless its count is 0: the picker holds no answer it
 * can send, and Download stays off.
 */
type Pick = {
  value: unknown;
  count?: number | undefined;
  again?: ReadonlyArray<string> | undefined;
  /** For entries: those given a profile other than the download's. */
  profiles?: EntriesPick["profiles"];
  /** For entries: a different profile for some is picked, so the footer counts by profile. */
  some?: boolean;
  /** What the picker starts from when drawn again, which only it reads. */
  state?: unknown;
  /** The picker holds text that is no answer, such as a time that isn't one: Download stays off. */
  blocked?: boolean;
  /** Written by "Pick formats and files…", which the side pane's row then says. */
  picker?: true;
};

/**
 * The picks a question's saved answer (`savedAnswer`) stands for, so a
 * paste's link chosen in another window, or before a reload, shows what its
 * paste's Download will send: each asked choice it holds, and the list's
 * ticks where it names entries one by one (a range, such as Only the first
 * n, leaves the list as composed).
 */
const savedPicks = (q: Question): ReadonlyArray<Pick | undefined> => {
  const saved = q.savedAnswer;
  if (saved === undefined) return [];
  const choices = savedChoices(q);
  return q.prompts.map((p, i) => {
    if (p._tag === "choice") return choices[i];
    if (p._tag === "missing")
      return typeof saved.pick?.missing === "string" ? { value: saved.pick.missing } : undefined;
    const keep = saved.pick?.keep;
    if (p._tag !== "entries" || !p.list || keep === undefined) return undefined;
    const kept = saved.pick?.again;
    const again = Array.isArray(kept) ? kept.filter((e): e is string => typeof e === "string") : [];
    const ticks = fromAnswer(keep, again);
    return ticks === undefined
      ? undefined
      : {
          value: keep,
          again,
          state: { ticks, profiles: "one", given: new Map() },
        };
  });
};

// What a question asks a prompt about, which no other prompt of it asks.
const nameOf = (p: Prompt) => (p._tag === "choice" ? `choice ${p.choice}` : p._tag);
const picksByName = (
  prompts: ReadonlyArray<Prompt>,
  picks: ReadonlyArray<Pick | undefined>,
): Readonly<Record<string, Pick>> =>
  Object.fromEntries(
    prompts.flatMap((p, i) => (picks[i] === undefined ? [] : [[nameOf(p), picks[i]]])),
  );

/** The choices "Pick formats and files…" writes beside the exact formats, which go once they stop acting. */
const pickerChoices = [
  "subtitles.tracks",
  "embed.subtitles",
  "extras.subtitles",
  "extras.subtitleText",
  "subtitles.place",
  "subtitles.format",
] as const;

/** What each of a list's downloads is made as, on one line, whole in its hint where it is cut. */
function EachLine({ text }: { text: string }) {
  const line = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  return (
    <Hinted
      hint={text}
      open={cut}
      render={
        <span
          ref={line}
          className="block truncate text-foreground"
          aria-live="polite"
          onPointerEnter={() => setCut(isCut(line.current))}
          onPointerLeave={() => setCut(false)}
        />
      }
    >
      {text}
    </Hinted>
  );
}

export function QuestionView({
  q,
  keep,
  revision,
  waits,
  onDone,
  onSending,
  onBack = onDone,
  frame,
  others = [],
}: {
  q: Question;
  /**
   * Whose question it is (the task's id): the picks not sent yet are kept
   * under it for the window's life, so closing the details loses none.
   */
  keep: string;
  /** The task's revision that `q` was read at. */
  revision: string;
  /** Whether its look-up waits on something the frame says, so nothing is being looked up now. */
  waits: boolean;
  onDone: () => void;
  /** An answer that ends the question goes out, and later lands or is refused. */
  onSending: (on: boolean) => void;
  /** Leaves the question without answering, as a paste's link's Back to the paste does; else `onDone`. */
  onBack?: () => void;
  /**
   * Puts the question's body and its answer's footer on screen: the pane's
   * frame, or `inlineFrame` under the question. With no footer, while the core
   * composes the question, the frame shows its own. `head`: what the
   * question puts in the pane's header, which a place without one leaves out.
   */
  frame: (body: ReactNode, foot?: PaneFoot, head?: PaneHead) => ReactNode;
  /** The other actions of whose question it is, on the answer's arrow beside its own. */
  others?: ReadonlyArray<More>;
}) {
  const s = useStore();
  const edit = useEdit();
  const x = useText();
  const go = useGo();
  const actionText = useActionText();
  const unsavedText = useUnsavedText();
  const show = useValueText();
  const choicesId = useId();
  // A quiet look-up waits on no person: it is no question in Needs you, so it isn't dressed as one.
  const own = s.taskHeld((t) => t.ref.id === keep);
  const quiet = own?.quietLookUp === true;
  // A link straight to a file is saved as it is: only where to and under what name is chosen.
  const isFile = own?.summary?.sort !== undefined;
  const statusText = useStatusText();
  const pasteSide = usePastePane();
  const heldId = useId();
  const { stands, away } = useAway({ task: keep });
  // A link of a paste of several, chosen in the paste's pane: its picks are saved as they are
  // made and wait for the paste's Download, which sends them; it has no Download of its own.
  const { paste } = useAddFlow();
  const inPaste = paste.find((a) => a.ref.key === own?.add);
  const holds =
    quiet && inPaste !== undefined && (paste.length > 1 || inPaste.spec.inputs.length > 1);
  // A pasted list's pane keeps only the list's own: its profile and choices for all its
  // downloads are the add bar's.
  const pastedList = quiet && own?.choicesReach === "entries";
  const save = holds ? q.actions.find((a) => a.code === "save_answer") : undefined;
  const kept = `answer.${keep}.${q.opened}`;
  // A saved answer, from this window or another, is where the picks start.
  // Kept by the prompt each answers, not by its place: a choice changed
  // elsewhere, or Next, adds or drops prompts while the question is open.
  const [byName, setByName] = useKept<Readonly<Record<string, Pick>>>(
    kept,
    picksByName(q.prompts, holds ? savedPicks(q) : []),
  );
  const picks = q.prompts.map((p) => byName[nameOf(p)]);
  // One whose prompt isn't asked now stays kept, and isn't sent, until it is asked again.
  const setPicks = (next: ReadonlyArray<Pick | undefined>) => {
    const now = new Set(q.prompts.map(nameOf));
    const gone = Object.entries(byName).filter(([name]) => !now.has(name));
    setByName({ ...Object.fromEntries(gone), ...picksByName(q.prompts, next) });
  };
  // Sent or discarded: nothing is left to keep.
  const done = () => {
    clearKept(kept);
    onDone();
  };
  // Undo remounts the pickers at the preselection.
  const [round, setRound] = useState(0);
  const [choicesOpen, setChoicesOpen] = useState(false);
  const [whole, setWhole] = useState<boolean>();
  const [arrange, setArrange] = useState(false);
  const { back: usualOrder } = useChooseOrder();
  const arrangeTitle = useRef<HTMLHeadingElement>(null);
  const set = (i: number) => (p: Pick) => setPicks(Object.assign([...picks], { [i]: p }));
  // A choice changed after formats were picked that steers what the core picks
  // picks them again (`repicks`): the picture's exact format goes, a sound
  // track's stays while that track still has it, the exact subtitle tracks go
  // when their languages or who made them change; the choices say so until
  // the formats are picked again.
  const formatsAt = q.prompts.findIndex(
    (p) => p._tag === "choice" && p.choice === "quality.formats",
  );
  const choiceAt = (k: string) => q.prompts.findIndex((p) => p._tag === "choice" && p.choice === k);
  const formatsPrompt = q.prompts[formatsAt] as ChoicePrompt | undefined;
  const offered = q.offer?.formats ?? [];
  const soundIds: ReadonlyArray<string> = (q.offer?.parts ?? [])
    .filter((p) => p.kind === "sound")
    .map((p) => p.id);
  const [repicked, setRepicked] = useState<string>();
  const sayRepick = (key: Key, v: unknown, suggested: unknown) =>
    key === "quality.height"
      ? x.t("question.formatsPickedAgain", {
          quality: show(key, v === undefined ? suggested : v),
        })
      : key === "kind"
        ? x.t("question.kindPickedAgain", {
            name: x.t(codeKey("value", "ChoiceKey.kind"), { defaultValue: key }),
            kind: show(key, v === undefined ? suggested : v),
          })
        : x.t("question.repickedBy", {
            name: x.t(codeKey("value", `ChoiceKey.${key}`), { defaultValue: key }),
          });
  /**
   * Drops from `next` the picks a change of `key` picks again, saying so
   * when formats were picked: the user's last action wins.
   */
  const dropFor = (next: Array<Pick | undefined>, key: Key, v: unknown, suggested: unknown) => {
    const drops = repicks[key];
    if (drops === undefined) return;
    if (drops === "tracks") {
      const j = choiceAt("subtitles.tracks");
      if (j >= 0) next[j] = undefined;
      return;
    }
    const was = formatsAt < 0 ? undefined : next[formatsAt];
    if (was === undefined) {
      // Nothing picked and nothing said yet: the picker only follows the choice.
      if (repicked !== undefined) setRepicked(sayRepick(key, v, suggested));
      return;
    }
    const ps = picksOf(was.value);
    const tiles = soundTilesOf(formatsPrompt?.options);
    const { kept, dropped } =
      drops === "sound" ? { kept: {}, dropped: [] } : repickedSound(ps, tiles, soundIds);
    const left: Picks =
      drops === "sound"
        ? Object.fromEntries(Object.entries(ps).filter(([k]) => !soundIds.includes(k)))
        : kept;
    const exact = exactOf(left, offered);
    next[formatsAt] = exact.length ? { value: exact, picker: true } : undefined;
    // Only the sound's were picked, and each stays: nothing was picked again.
    if (
      drops === "picture" &&
      dropped.length === 0 &&
      Object.keys(left).length === Object.keys(ps).length
    )
      return;
    const language = (part: string) => {
      const l = q.offer?.parts.find((p) => p.id === part)?.language;
      return l === undefined ? x.t("picker.unknownLanguage") : x.name.language(l);
    };
    setRepicked(
      [
        sayRepick(key, v, suggested),
        ...(dropped.length
          ? [
              x.t("question.soundPickedAgain", {
                languages: x.lists().format(dropped.map(language)),
              }),
            ]
          : []),
      ].join(" "),
    );
  };
  /**
   * The picks with each of "Pick formats and files…"'s that no longer acts
   * dropped rather than sent: the subtitle tracks, languages and places once
   * no subtitles are made, the picture's or the sound's exact formats once
   * neither is.
   */
  const tidy = (next: Array<Pick | undefined>) => {
    const actsIn = (k: string) => {
      const j = choiceAt(k);
      return j >= 0 ? actsUnder(q.prompts[j]!, q.prompts, next) : actsUnasked(q, k, next);
    };
    for (const k of pickerChoices) {
      const j = choiceAt(k);
      if (j >= 0 && next[j] !== undefined && !actsIn(k)) next[j] = undefined;
    }
    // Languages picked turn subtitles on, until a switch picked later turns them off again: the
    // last action wins, so they go. Exact tracks only stand in for them.
    if (next[choiceAt("subtitles.tracks")] === undefined)
      for (const k of ["subtitles.languages", "subtitles.sources"]) {
        const j = choiceAt(k);
        if (j >= 0 && next[j] !== undefined && !same(next[j]!.value, []) && !actsIn(k))
          next[j] = undefined;
      }
    const f = formatsAt < 0 ? undefined : next[formatsAt];
    if (f === undefined) return next;
    const ps = picksOf(f.value);
    const kept = Object.fromEntries(
      Object.entries(ps).filter(([k]) =>
        soundIds.includes(k) ? actsIn("soundTracks") : actsIn("quality.height"),
      ),
    );
    if (Object.keys(kept).length !== Object.keys(ps).length) {
      const exact = exactOf(kept, offered);
      next[formatsAt] = exact.length ? { ...f, value: exact } : undefined;
    }
    return next;
  };
  /** Writes "Pick formats and files…"'s picks into the answer, each choice by its prompt; `undefined` leaves one as composed. */
  const setChoices = (c: Readonly<Record<string, unknown>>) => {
    const next = [...picks];
    for (const [k, v] of Object.entries(c)) {
      const j = choiceAt(k);
      if (j >= 0) next[j] = v === undefined ? undefined : { value: v, picker: true };
    }
    setRepicked(undefined);
    setPicks(tidy(next));
  };
  // Video codec and Convert in the formats picker: each the answer's where
  // the question asks it, else the download's own as the core resolves it;
  // a change goes to the answer, or to the download's own layer.
  const codecOf = () => {
    const planned = q.plan?.planned[0]?.choices as
      | { readonly [k: string]: { readonly value?: unknown } | undefined }
      | undefined;
    const valueOf = (k: string) => {
      const j = choiceAt(k);
      const pr = q.prompts[j];
      return j >= 0
        ? picks[j]
          ? picks[j].value
          : pr?._tag === "choice"
            ? pr.preselected
            : undefined
        : planned?.[k]?.value;
    };
    const j = choiceAt("convert.missing");
    return {
      value: valueOf("quality.codec"),
      convert: valueOf("convert.missing"),
      frameRate: valueOf("quality.frameRate"),
      convertActs:
        j >= 0
          ? actsUnder(q.prompts[j]!, q.prompts, picks)
          : actsUnasked(q, "convert.missing", picks),
      set: (c: Readonly<Record<string, unknown>>) => {
        const asked = Object.fromEntries(Object.entries(c).filter(([k]) => choiceAt(k) >= 0));
        const own = Object.entries(c).filter(([k]) => choiceAt(k) < 0);
        if (Object.keys(asked).length) setChoices(asked);
        if (own.length && keep !== undefined)
          void edit([
            {
              ref: { _tag: "task", id: keep },
              patch: { choices: Object.fromEntries(own.map(([k, v]) => [k, v ?? null])) },
            } as never,
          ]);
      },
    };
  };
  /** A row of the download's own layer, edited: the picks its change picks again go. */
  const repick = (keys: ReadonlyArray<{ key: Key; value: unknown }>) => {
    const next = [...picks];
    for (const { key, value } of keys) dropFor(next, key, value, undefined);
    setPicks(tidy(next));
  };
  // Sending the answer; then, what kept the question open: the size the core
  // wants the person's yes to, for the picks it was sent with, or why the
  // answer didn't land.
  const [sending, setSending] = useState(false);
  const [sized, setSized] = useState<{
    readonly size: Size;
    readonly fills: string;
    /** The action that asked: Download or Add without starting. */
    readonly how: Action;
  }>();
  const [problem, setProblem] = useState<ReactNode>();
  // The copy in Downloads the last answer would have made again, and the core's offer to all the same.
  const [copy, setCopy] = useState<{
    readonly of: Task["ref"]["id"];
    readonly again?: Action | undefined;
  }>();
  const added = picks.find((p) => p?.count !== undefined)?.count;
  const discard = q.actions.find((a) => a.code === "discard");
  // A look-up of a video you have, or have in Downloads, answers as the core's Download again,
  // which makes another copy, as the add bar's does: the plain answer would end as a duplicate.
  const again = own?.actions.find((a) => a.code === "download_again");
  const answer = again ?? q.answer ?? q.actions.find((b) => b.code === "accept");
  const paused =
    own?.actions.find((a) => a.code === "download_again_paused") ??
    q.actions.find((a) => a.code === "answer_paused");
  const key = q.plan?.planned[0]?.profile?.key;
  // One for all of them: the profile every entry the answer keeps reads, which the core's
  // `profile` slot takes. The download's own profile, its add's, is left as it is: a paste's other
  // links read it still. The core keeps the pick for the list's later walks, so a Retry's or a
  // subscription's check's new entries read it too, until the list is answered again. Those
  // entries read that profile's choices, except for those the answer changes and those the
  // download itself sets, which hold over any profile: a choice left at its preselection follows
  // the profile, which the core decides, so the prompts stay offered.
  const [forAll, setForAll] = useKept<{ readonly key: string } | undefined>(
    `${kept}.profile`,
    undefined,
  );
  const base = forAll === undefined ? key : forAll.key;
  const setBase = (to: string) => setForAll(to === key ? undefined : { key: to });
  // Each pick goes in the slot the core named for its prompt, its entries to download again in theirs.
  // A choice put back to its preselection isn't sent: left alone it is `accepted`, which follows a
  // profile for all of them, where its value would hold over it. Put back over a value saved
  // before, it says `accepted`: the action the core composed still holds the saved one.
  const changedPicks = changedOf(q.prompts, picks);
  const savedNow = savedChoices(q);
  // `without`: a prompt left as the core composed it.
  const fillsOf = (a: typeof answer, without?: number) =>
    (a?.slots ?? []).flatMap((sl) => {
      if (without !== undefined && sl.prompt === without) return [];
      const pk = sl.prompt === undefined ? undefined : picks[sl.prompt];
      const value =
        sl.need === "answer"
          ? sl.prompt !== undefined &&
            q.prompts[sl.prompt]?._tag === "choice" &&
            !changedPicks.includes(sl.prompt)
            ? savedNow[sl.prompt] && "accepted"
            : pk?.value
          : sl.need === "again" && pk?.again?.length
            ? pk.again
            : sl.need === "profiles"
              ? pk?.profiles
              : sl.need === "profile"
                ? forAll?.key
                : undefined;
      return value === undefined ? [] : [{ at: sl.at, value }];
    });
  const fills = fillsOf(answer);
  // Held for the paste: each change is saved as it is made, never what it started from.
  const saving = JSON.stringify(save ? fillsOf(save) : null);
  const savedFrom = useRef(saving);
  // Puts back the picks as last saved, which the paste's Download sends.
  const lastSaved = useRef<() => void>(undefined);
  // The saves sent so far, and whether the last of them was refused.
  const savesSent = useRef(0);
  const refused = useRef(false);
  useEffect(() => {
    lastSaved.current ??= keptNow(kept);
    if (!save || saving === savedFrom.current) return;
    // At once, not after a pause: Back may close the view the next moment.
    savedFrom.current = saving;
    const picked = keptNow(kept);
    const nth = ++savesSent.current;
    refused.current = false;
    const told = (why: Unsaved | undefined) => {
      if (why === undefined) lastSaved.current = picked;
      // A later change carries this one's picks too, so its own answer tells.
      if (nth !== savesSent.current) return;
      refused.current = why !== undefined;
      if (refused.current) lastSaved.current?.();
      if (why === undefined || stands()) return setProblem(why && unsavedText(why));
      away(why);
    };
    void s.send(save, fillsOf(save)).then(
      (r) => told(unsavedIn(r)),
      (e) => told(unsavedBy(e)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what is saved is `saving`
  }, [saving]);
  // Picks not saved stay on screen with why, but aren't what the view opens with next, though the
  // list keeps them again as it draws more of its entries.
  useEffect(() => {
    if (refused.current) lastSaved.current?.();
  });
  // What the composed answer holds at a prompt's slot: an asked how many's preselection, a number or all.
  const composed = (i: number) => {
    const v = slotValue(
      answer,
      answer?.slots?.find((sl) => sl.need === "answer" && sl.prompt === i),
    );
    return typeof v === "number" || v === "all" ? v : undefined;
  };
  // List more, List all, Stop listing and List again list into this same question, deciding
  // nothing: the picks so far stay. List more's `to` is how far to list, so the same one sent
  // twice lists nothing more: each is busy from its send until the core's count of the listing
  // requests it took on that list changes (`looked`), or the send fails or is refused.
  const lookOf = (code: string) => q.actions.find((a) => a.code === code);
  const looks = {
    more: lookOf("list_more"),
    all: lookOf("list_all"),
    stop: lookOf("stop_listing"),
    again: lookOf("list_again"),
  };
  const listMore = looks.more;
  const prompt = q.prompts.find((p) => p._tag === "entries");
  const looking = prompt && { list: JSON.stringify(prompt.list.item), looked: prompt.looked };
  const [sentAt, setSentAt] = useState<typeof looking>();
  const moreBusy =
    sentAt !== undefined && sentAt.list === looking?.list && sentAt.looked === looking.looked;
  // Once taken, what was saved is done with, though a later question this view shows may count
  // to it again.
  useEffect(() => {
    if (!moreBusy) setSentAt(undefined);
  }, [moreBusy]);
  // `to`: how far List more lists, in place of the core's next page.
  const look = (a: NonNullable<typeof listMore>, to?: number) => {
    if (!looking) return;
    const at = to === undefined ? undefined : slotOf(a, "to");
    // A late failure ends only its own wait, never a later one's, and says why.
    const failed = (why: Unsaved) => {
      setSentAt((t) => (t === looking ? undefined : t));
      notSent(why);
    };
    setSentAt(looking);
    setProblem(undefined);
    void s.send(a, at ? [{ at: at.at, value: to }] : []).then(
      (r) => {
        const why = unsavedIn(r);
        if (why) failed(why);
      },
      (e) => failed(unsavedBy(e)),
    );
  };
  const profile = s.profiles.find((r) => r.ref.key === key);
  // The answer's call, its keys in one order: a list's copy of the task and the pane's own whole
  // one hold the same call in two, and are the same question.
  const call = useMemo(
    () => (answer?.call ? (JSON.parse(refKey(answer.call)) as unknown) : undefined),
    [answer?.call],
  );
  // The answer as Accept would send it, as `plan`'s draft; asked again when the profile changes.
  const sent = call ? forward(call as never, fills as never) : undefined;
  const forAllProfile =
    forAll === undefined ? undefined : s.profiles.find((r) => r.ref.key === forAll.key);
  const draftWait = usePlanWait(
    { of: sent ? { _tag: sent.method, ...sent.payload } : { _tag: "edit", batch: [] } } as never,
    JSON.stringify([profile?.revision, forAll && [forAll.key, forAllProfile?.revision]]),
    true,
  );
  const drafted = draftWait.plan?.planned[0];
  // Whether the plan on screen is one the core failed to replace: from the refusal until a plan
  // succeeds, so a new pick's wait, or Ask again's, doesn't bring the answer before back. The
  // stand-in is the same plan throughout.
  const failedFrom = useRef<unknown>(undefined);
  if (draftWait.failed) failedFrom.current = draftWait.plan;
  else if (!draftWait.waiting) failedFrom.current = undefined;
  const planFailed =
    draftWait.failed !== undefined ||
    (draftWait.waiting &&
      failedFrom.current !== undefined &&
      failedFrom.current === draftWait.plan);
  // The part to download and how it is cut, one question: while a part is
  // picked, the part picker answers the cut, which then has no row. What the
  // core says of the part, its refusal and the answer's size, is read only
  // from its plan of the answer as it stands, never one standing in. A failed
  // plan, like a waiting one, holds nothing: the core judges at Accept.
  const sectionAt = choiceAt("section.range");
  const cutAt = choiceAt("cut");
  const partGiven = partIn((q.prompts[sectionAt] as ChoicePrompt | undefined)?.preselected);
  // The part the answer holds: the pick, else the one given, as a clip's stretch, which a
  // paste's saved answer can't turn off.
  const partNow =
    partIn(picks[sectionAt]?.value) ?? (save || !picks[sectionAt] ? partGiven : undefined);
  const partPicked = partNow !== undefined;
  const ofNow = draftWait.waiting || planFailed ? undefined : drafted;
  const partRefused = partPicked
    ? (ofNow?.choices as Readonly<Record<string, { refused?: Coded }>> | undefined)?.[
        "section.range"
      ]?.refused
    : undefined;
  // A pasted link's Download waits while the paste bar's change to it is on its way. The bar goes
  // by the lists' copy of the task and `q` is of the pane's own, whole one, so it waits for that
  // one to come too: the core refuses an answer to a task it has moved past.
  const barWrites = quiet && (pasteSide.writing || own.revision !== revision);
  // Or while the bar shows a value the core refuses, which the foot and the button then say.
  const barRefused = quiet ? pasteSide.refused : undefined;
  const whyHeld =
    barRefused &&
    x.t("add.line.other", {
      name: x.t(codeKey("value", `ChoiceKey.${barRefused.choice}`), {
        defaultValue: barRefused.choice,
      }),
      value: unsavedText(barRefused.why),
    });
  const held =
    added === 0 || picks.some((p) => p?.blocked) || partRefused !== undefined || barWrites;
  const offers = drafted?.actions ?? [];
  // A failed plan stands in for nothing that acts or counts: the offers are the last plan's, the
  // answer before the one on screen, and a press on one sends that answer's action. While the next
  // plan is on its way they stay, as an open save dialog would go with them. What only shows keeps
  // the last plan, such as the entries' verdicts, which the pick feeds back into the plan's key.
  const saves = planFailed ? [] : offers;
  // The formats the quality rule picks under the answer as it stands, ticks
  // aside: the grid starts over at them when a choice changes them.
  const ruledCall =
    call && formatsAt >= 0 ? forward(call as never, fillsOf(answer, formatsAt) as never) : sent;
  const ruled = usePlan(
    {
      of: ruledCall
        ? { _tag: ruledCall.method, ...ruledCall.payload }
        : { _tag: "edit", batch: [] },
    } as never,
    JSON.stringify([profile?.revision, forAll && [forAll.key, forAllProfile?.revision]]),
    true,
  )?.planned[0]?.picks;
  // A how many's Download counts what the core's draft of the answer keeps,
  // once that count is exact.
  const draftSize = q.prompts.some((p) => p._tag === "entries" && p.howMany)
    ? saves.find((a) => a.code === "accept")?.size
    : undefined;
  const counted = added ?? (draftSize?.known ? draftSize.count : undefined);
  // Whom a change of the choices reaches. With nothing ticked it names no count: the choices stay
  // open and keep their changes, since another kind may be what brings the entries back.
  const reaches = prompt ? counted || "list" : undefined;
  // What to make of a link that lacks the profile's kind, asked while its
  // choices are still being picked: the answer is sent at once, a paste's
  // too, starts nothing, and the question goes on with what the pick offers.
  const goesOn = quiet && q.prompts.some((p) => p._tag === "missing" && p.entries === undefined);
  // With a different profile for some, the footer says how many the answer
  // keeps under each, as the core counts them; a profile that keeps
  // none goes unnamed, unless it was removed, which the answer refuses.
  const screened = drafted?.screened;
  const some = picks.some((p) => p?.some === true);
  // The first group is the rest, the entries no row names, and names no profile: it reads the
  // download's. Position is kept through the filter.
  const per =
    some && !planFailed
      ? screened?.byProfile
          .map((g, at) => ({ ...g, rest: at === 0 }))
          .filter((g) => g.gone || g.count === undefined || g.count > 0)
      : undefined;
  // The ask holds only for the picks and the question it was asked of: a
  // pick, Undo or the question listing more drops it.
  const askedOf = JSON.stringify([fills, answer?.size, call]);
  const asking = sized?.fills === askedOf ? sized.size : undefined;
  // A changed pick or question drops the ask for good, and what the last
  // send said, so neither comes back when the picks come back.
  const lastAsked = useRef(askedOf);
  useEffect(() => {
    if (lastAsked.current === askedOf) return;
    lastAsked.current = askedOf;
    setSized(undefined);
    setProblem(undefined);
    setCopy(undefined);
  }, [askedOf]);
  // Back from the ask returns focus to Download, which it stood in for.
  const downloadAt = useRef<HTMLSpanElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (asking || !refocus.current) return;
    refocus.current = false;
    downloadAt.current?.querySelector("button")?.focus();
  }, [asking]);
  const notSent = (why: Unsaved) => (stands() ? setProblem(unsavedText(why)) : away(why));
  const sends = (on: boolean) => {
    setSending(on);
    if (!goesOn) onSending(on);
  };
  // Sends the answer as picked, with the yes to its size when `yes`. The
  // question closes only once the answer lands; a big or uncounted list's
  // asks the yes first, and one refused or cut off says why in place, under
  // the ask when it was the yes.
  const download = async (yes: boolean, how: typeof answer = answer) => {
    if (!how) return done();
    sends(true);
    setProblem(undefined);
    setCopy(undefined);
    try {
      const f = fillsOf(how);
      const r = await s.send(how, yes && asking ? [...f, ...sizeYes(how, asking)] : f);
      const no = unsavedIn(r);
      // The question is still open, so what this would ask here, Download asks again there.
      if (no && !stands())
        return away(
          no,
          inDownloadsToast(r, (task) => go("queue", { task })),
        );
      const size = sizeSkipped(r);
      if (size) {
        // A refusal beside the size to confirm says why now, under the ask.
        const why = unsavedBesideSize(r);
        if (why) setProblem(unsavedText(why));
        return setSized({ size, fills: askedOf, how });
      }
      // Taking a video a task in Downloads makes: that copy, and the core's Download again.
      const of = inDownloadsOf(r)[0];
      if (of !== undefined)
        return setCopy({
          of,
          again: r?.results
            .flatMap((k) => k.actions ?? [])
            .find((a) => a.code === "download_again" || a.code === "download_again_paused"),
        });
      if (no) return setProblem(unsavedText(no));
      if (!goesOn) return done();
      // Answered: only its own pick goes.
      const { missing: _, ...rest } = byName;
      setByName(rest);
    } catch (e) {
      notSent(unsavedBy(e));
    } finally {
      sends(false);
    }
  };
  const downloadAgain = async (again: Action) => {
    sends(true);
    setCopy(undefined);
    try {
      const why = unsavedIn(await s.send(again));
      if (why) return notSent(why);
      done();
    } catch (e) {
      notSent(unsavedBy(e));
    } finally {
      sends(false);
    }
  };
  const ask = useSizeAsk({
    list: prompt?.list.entryWord,
    size: asking ?? { known: false },
    busy: sending || (barWrites && whyHeld === undefined),
    // While the bar shows a value the core refuses, the yes starts nothing, and says why.
    problem: problem ?? whyHeld,
    onYes: () => (barWrites ? undefined : void download(true, sized?.how)),
    onBack: () => {
      refocus.current = true;
      setSized(undefined);
    },
  });
  const arrangeButton = useRef<HTMLButtonElement>(null);
  const undo = () => {
    setByName({});
    setForAll(undefined);
    setRound(round + 1);
  };
  if (q.pending)
    return frame(
      // One paused says so, as its row does.
      waits ? null : own !== undefined && waitOf(own)?._tag === "paused" ? (
        <p
          role="status"
          className="flex items-center gap-2 border-t p-3 text-sm [:empty+&]:border-t-0"
        >
          <ToneIcon tone="paused" />
          {statusText(statusOf(own, "pane"))}
        </p>
      ) : (
        <p
          role="status"
          className="flex items-center gap-2 border-t p-3 text-sm text-muted-foreground [:empty+&]:border-t-0"
        >
          <Spinner aria-hidden />
          {x.t("question.pending")}
        </p>
      ),
    );
  const layout = layoutOf(q.prompts, picks, quiet);
  const nameAt = choiceAt("fileName");
  const review = layout.review.flatMap((i) => {
    const p = q.prompts[i]!;
    return p._tag === "choice" ? [{ p, i }] : [];
  });
  const changed = changedOf(q.prompts, picks);
  // What the core makes of the answer as it stands: the choices its change
  // list names, and why each choice that doesn't act doesn't. A failed plan names none, never
  // the answer before's: the line shows Undo from the picks alone.
  const named = new Set(changedChoices(saves));
  const inactive = drafted
    ? (Object.fromEntries(
        Object.entries(drafted.choices as Readonly<Record<string, { inactive?: Coded }>>).flatMap(
          ([k, r]) => (r?.inactive ? [[k, r.inactive]] : []),
        ),
      ) as { [K in Key]?: Coded })
    : undefined;
  // A row the core says doesn't act is drawn for it only to keep a value someone set, for an
  // answer that makes it act again; Arroxy's own value that doesn't act has no row of its own.
  const keepsInactive = (k: string) =>
    inactive?.[k as Key] !== undefined &&
    !arroxys((drafted?.choices as Readonly<Record<string, { source?: string }>> | undefined)?.[k]);
  // The answer as it stands, as the pickers read it: a choice's pick, else what the core
  // preselected; its pick alone; and whether it acts, from the picks alone, so no plan of an
  // answer before, failed or on its way, hides or shows a section.
  const answerValue = (k: string) => {
    const j = choiceAt(k);
    const pr = q.prompts[j];
    const picked = pickedIn(q.prompts, picks)(k);
    return picked ? picked.value : pr?._tag === "choice" ? pr.preselected : undefined;
  };
  const answerSlot = (k: string) => picks[choiceAt(k)]?.value;
  const answerActs = (k: string) => {
    const j = choiceAt(k);
    return j >= 0 ? actsUnder(q.prompts[j]!, q.prompts, picks) : actsUnasked(q, k, picks);
  };
  // What "Pick formats and files…" sets in the side pane's rows: each row its
  // exact formats or subtitle tracks change, as the core's change list has
  // it, shown as this download's value with a note that says so.
  const exactNow =
    formatsAt < 0 || picks[formatsAt] === undefined ? {} : picksOf(picks[formatsAt].value);
  const pictureSet = Object.keys(exactNow).some((k) => !soundIds.includes(k));
  const soundSet = Object.keys(exactNow).some((k) => soundIds.includes(k));
  const tracksAt = choiceAt("subtitles.tracks");
  const tracksSet = tracksAt >= 0 && picks[tracksAt] !== undefined;
  const plannedSets: Readonly<Record<string, unknown>> = Object.fromEntries(
    offers
      .filter((a) => profileActions.has(a.code))
      .flatMap((a) => a.changes ?? [])
      .filter(
        (c) =>
          (setByPicture.includes(c.choice) && pictureSet) ||
          (c.choice === "soundTracks" && soundSet) ||
          (setByTracks.includes(c.choice) && tracksSet),
      )
      .map((c) => [c.choice, c.after] as const),
  );
  // What the rows show of it: a failed plan says nothing of the answer on screen, so each row it
  // set keeps its place (`plannedSets` says which) and shows the picks' own value, with no note.
  const fromPicks = planFailed ? {} : plannedSets;
  const notes: { [K in Key]?: string } = {};
  for (const k of setByPicture)
    if (k in fromPicks || (k === "quality.height" && pictureSet))
      notes[k as Key] = x.t("question.overriddenByFormats");
  if (soundSet && !planFailed) notes.soundTracks = x.t("question.pickedAbove");
  if (tracksSet)
    for (const k of setByTracks)
      if (!planFailed) notes[k as Key] = x.t("question.exactTracksAbove");
  for (const k of pickerChoices) {
    const j = choiceAt(k);
    if (j >= 0 && picks[j]?.picker && changed.includes(j)) notes[k] = x.t("question.pickedAbove");
  }
  // An asked choice the editor draws is a row of it, which answers it: shown while it acts under
  // the answer so far, or while the core says why it doesn't, keeping its pick, or while the
  // picks above set it, as exact subtitle tracks set their languages. Any other asked choice has
  // no row, and the layer's row for it is hidden too, so none shows twice.
  const asked: { [K in Key]?: Asked } = {};
  const askedAt: Array<number> = [];
  if (!quiet)
    q.prompts.forEach((p, i) => {
      if (!drawn(p) || layout.open.includes(i) || (partPicked && i === cutAt)) return;
      if (!layout.review.includes(i) && !keepsInactive(p.choice) && !(p.choice in plannedSets))
        return;
      askedAt.push(i);
      const set = p.choice in fromPicks;
      const suggested = suggestedOf(p, q.prompts, picks);
      const picked = pickedIn(q.prompts, picks)(p.choice);
      asked[p.choice as Key] = {
        value: set ? fromPicks[p.choice] : picked ? picked.value : suggested,
        suggested,
        changed: set || changed.includes(i),
        options: p.options && p.options.length > 1 ? p.options.map((o) => o.value) : undefined,
        own: p.own === true,
        set: (v) => answerRow(i, p.choice as Key, v),
      };
    });
  // The subtitle switches asked are one row, which answers them all; none while subtitles are off,
  // which the languages' row says.
  const files = asked[whereRow];
  const inside = asked[insideSwitch];
  const text = asked[textSwitch];
  const noneAnswered = !tracksSet && same(asked["subtitles.languages"]?.value, []);
  // Sound alone has no place to pick: its subtitles are text, and their row says whether they come.
  if (inside === undefined && text !== undefined) for (const k of whereSwitches) delete asked[k];
  if (files !== undefined && inside !== undefined) {
    const place = (of: "value" | "suggested") =>
      whereOf(files[of] === true, inside[of] === true, text?.[of] === true);
    for (const k of whereSwitches) delete asked[k];
    if (!noneAnswered && place("value") !== undefined)
      asked[whereRow] = {
        value: place("value"),
        suggested: place("suggested"),
        changed: files.changed || inside.changed || text?.changed === true,
        // A question that doesn't ask about text alone takes no answer that says it.
        options: text === undefined ? wheres.filter((w) => w !== "transcripts") : wheres,
        own: files.own || inside.own || text?.own === true,
        set: (v) => {
          const next = [...picks];
          for (const [k, w] of Object.entries(switchesFor(v)))
            if (choiceAt(k) >= 0) next[choiceAt(k)] = w === undefined ? undefined : { value: w };
          setPicks(tidy(next));
        },
      };
  }
  // A quiet look-up draws no asked rows: its editor's rows are the layer's, as they were.  Which
  // entries or how many is asked above the editor, and the layer holds only that it is to be asked.
  const unasked = new Set(
    q.prompts.flatMap((p): Array<Key> => {
      if (p._tag === "entries") return [p.howMany ? "howMany" : "entries"];
      return !quiet && drawn(p) && !(p.choice in asked) ? [p.choice as Key] : [];
    }),
  );
  // Picks an answer row's pick drops, each in one write: what it picks again.
  const answerRow = (i: number, key: Key, v: unknown) => {
    const next = [...picks];
    next[i] = v === undefined ? undefined : { value: v };
    // Languages picked are the later word over switches turned off before them, but where one is
    // on: it says where they go.
    if (
      key === "subtitles.languages" &&
      v !== undefined &&
      !same(v, []) &&
      !whereSwitches.some((k) => {
        const p = q.prompts[choiceAt(k)];
        const preselected = p?._tag === "choice" ? p.preselected : undefined;
        return (next[choiceAt(k)] ? next[choiceAt(k)]!.value : preselected) === true;
      })
    )
      for (const k of whereSwitches) {
        const j = choiceAt(k);
        if (j >= 0 && next[j]?.value === false) next[j] = undefined;
      }
    dropFor(next, key, v, asked[key]?.suggested);
    setPicks(tidy(next));
  };
  const leftover = (quiet ? review : review.filter(({ p }) => !drawn(p))).filter(
    ({ i }) => !(partPicked && i === cutAt),
  );
  // "Part to download", the prompt `p` at `i`.
  const partPicker = (p: ChoicePrompt, i: number) => (
    <PartPicker
      key={i}
      name={x.t(codeKey("value", "ChoiceKey.section.range"))}
      offer={q.offer}
      current={partNow}
      typed={picks[i]?.state as never}
      cut={
        cutAt >= 0 && q.prompts[cutAt]?._tag === "choice"
          ? {
              exact:
                (picks[cutAt]
                  ? picks[cutAt].value
                  : (q.prompts[cutAt] as ChoicePrompt).preselected) === "exact",
              set: (exact) => set(cutAt)({ value: exact ? "exact" : "keyframes" }),
            }
          : undefined
      }
      refused={partRefused}
      size={partPicked ? ofNow?.size : undefined}
      // A paste's saved answer can't turn a part off, so there a clip's stays.
      stays={save ? partGiven : undefined}
      onPick={(a) =>
        set(i)(
          a.value === undefined && !a.blocked && !save
            ? { ...a, value: wholeOver(p.preselected) }
            : a,
        )
      }
      // The part and its cut in one write: two would each start from the same picks.
      onWhole={() => {
        const whole = wholeOver(p.preselected);
        setPicks(
          Object.assign([...picks], {
            [i]: whole === undefined ? undefined : { value: whole },
            ...(cutAt >= 0 ? { [cutAt]: undefined } : {}),
          }),
        );
      }}
    />
  );
  const partAt =
    layout.open.find((i) => {
      const p = q.prompts[i]!;
      return p._tag === "choice" && p.choice === "section.range" && !p.options;
    }) ?? -1;
  // Video or Audio only over the formats: the same answer, or change of the download's own layer,
  // as its row below makes.
  const kindSwitch = () => {
    const at = choiceAt("kind");
    const p = q.prompts[at];
    if (p?._tag === "choice")
      return {
        value: picks[at] ? picks[at].value : suggestedOf(p, q.prompts, picks),
        set: (v: unknown) => answerRow(at, "kind", v),
      };
    if (keep === undefined) return undefined;
    const planned = (drafted ?? q.plan?.planned[0])?.choices as
      | { readonly kind?: { readonly value?: unknown } }
      | undefined;
    return {
      value: planned?.kind?.value,
      set: (v: unknown) => {
        repick([{ key: "kind", value: v }]);
        void edit([{ ref: { _tag: "task", id: keep }, patch: { choices: { kind: v } } } as never]);
      },
    };
  };
  // The formats picker, while the question shows it: its footer says what Download makes.
  const picker: FormatsPickerProps | undefined =
    formatsPrompt && layout.open.includes(formatsAt)
      ? {
          p: formatsPrompt,
          tracks: q.prompts.find(
            (t): t is ChoicePrompt => t._tag === "choice" && t.choice === "subtitles.tracks",
          ),
          offer: {
            formats: offered,
            parts: q.offer?.parts ?? [],
            ...(q.offer?.vr ? { vr: true } : {}),
          },
          planned: q.plan?.planned[0],
          profile,
          // The dot: the exact formats the profile asks for, else what its quality rule picks.
          dots: Object.keys(picksOf(formatsPrompt.preselected)).length
            ? picksOf(formatsPrompt.preselected)
            : plannedPicks(ruled ?? q.plan?.planned[0]?.picks ?? []),
          drafted,
          size: ofNow?.size,
          value: answerValue,
          slot: answerSlot,
          acts: answerActs,
          onChoices: setChoices,
          codec: codecOf(),
          kind: kindSwitch(),
          part: partAt < 0 ? undefined : partPicker(q.prompts[partAt] as ChoicePrompt, partAt),
        }
      : undefined;
  const picked = picker && pickedLine(x, picker);
  const formatBlocks = picker && formatsIn(x, picker);
  // Told once, as the formats first show, since the codec buttons move the profile's pick, and a
  // press on one must not move the blocks.
  if (formatBlocks !== undefined && whole === undefined) setWhole(formatBlocks.whole);
  // The download's choices stand last, as they are longer than the rest, unless the person put them
  // among the formats: nothing else the question asks is pushed out of sight.
  const choicesShow = own !== undefined && !(pastedList && !askedAt.length);
  // The blocks can be put in order wherever the panel holds more than a file's few.
  const canArrange = choicesShow && !isFile;
  const arranging = arrange && canArrange;
  // With a profile for all of them, the choices about items asked are still offered, and say
  // that only what is changed here holds over that profile: see `forAll`.
  const readsProfile =
    forAll !== undefined &&
    [...layout.open, ...layout.review].some((i) => profileGives(q.prompts[i]));
  // What leaves it takes the focus back to the button that opened it, which the header draws again.
  const stopArranging = () => {
    flushSync(() => setArrange(false));
    arrangeButton.current?.focus();
  };
  const arrangingFoot: PaneFoot = {
    note: usualOrder ? (
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          // The button goes with the change; the heading stays.
          arrangeTitle.current?.focus();
          usualOrder();
        }}
      >
        <RotateCcw aria-hidden />
        {x.t("arrange.back")}
      </Button>
    ) : (
      x.t("arrange.saved")
    ),
    actions: (
      <Button size="sm" onClick={stopArranging}>
        {x.t("arrange.done")}
      </Button>
    ),
  };
  const head: PaneHead | undefined = arranging
    ? { onEscape: stopArranging, backLabel: x.t("pane.backTo", { screen: x.t("details.label") }) }
    : canArrange
      ? {
          extra: (
            <Button
              ref={arrangeButton}
              size="sm"
              variant="outline"
              className="shrink-0 border-primary/60 text-primary"
              onClick={() => {
                // The button goes as the view opens: the view's heading takes the focus, and is read out.
                flushSync(() => setArrange(true));
                arrangeTitle.current?.focus();
              }}
            >
              <LayoutDashboard aria-hidden />
              <span className="@min-[30rem]/head:hidden">{x.t("arrange.short")}</span>
              <span className="hidden @min-[30rem]/head:inline">{x.t("arrange.button")}</span>
            </Button>
          ),
        }
      : undefined;
  const reviewChanged = leftover.some(({ i }) => changed.includes(i));
  // Next's answer puts another button in its place, which a double-click's
  // second press, opening a menu, or its click would act on unseen.
  const alone = (e: MouseEvent) => {
    if (e.detail > 1) e.stopPropagation();
  };
  const first = { onMouseDownCapture: alone, onClickCapture: alone };
  const foot: PaneFoot = arranging
    ? arrangingFoot
    : holds
      ? {
          note: problem ? (
            <span role="alert" className="text-destructive">
              {problem}
            </span>
          ) : goesOn && whyHeld !== undefined ? (
            <span role="status" className="text-destructive">
              {whyHeld}
            </span>
          ) : goesOn ? undefined : (
            x.t("question.heldForPaste")
          ),
          actions: (
            <span className="contents" {...first}>
              <Button size="sm" variant={goesOn ? "outline" : "default"} onClick={onBack}>
                <ChevronLeft className="rtl:-scale-x-100" aria-hidden />
                {x.t("question.backToPaste")}
              </Button>
              {goesOn ? (
                <Button
                  size="sm"
                  disabled={held || sending}
                  focusableWhenDisabled={sending}
                  aria-busy={sending || undefined}
                  onClick={() => void download(false)}
                >
                  {x.t("question.next")}
                </Button>
              ) : null}
            </span>
          ),
        }
      : asking
        ? { note: ask.words, actions: ask.buttons }
        : {
            // What Download makes while the formats show, with what else the pane has to say
            // under it, else that, else what a list's downloads are made as, else when the
            // question was asked.
            note:
              stacked(
                picked !== undefined ? (
                  <span className="text-foreground" aria-live="polite">
                    {picked}
                  </span>
                ) : undefined,
                problem ? (
                  <span role="alert" className="text-destructive">
                    {problem}
                  </span>
                ) : whyHeld !== undefined ? (
                  <span id={heldId} role="status" className="text-destructive">
                    {whyHeld}
                  </span>
                ) : copy ? (
                  <span role="status">
                    <VerdictNote
                      v={{ _tag: "in_downloads", task: copy.of }}
                      show={(task) => go("queue", { task })}
                      again={
                        copy.again && !sending ? () => void downloadAgain(copy.again!) : undefined
                      }
                      againText={copy.again && actionText(copy.again)}
                    />
                  </span>
                ) : planFailed && added !== 0 ? (
                  <span className="flex flex-col items-start gap-1.5">
                    <span role="alert">{x.t("question.planFailed")}</span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={draftWait.waiting}
                      onClick={draftWait.retry}
                    >
                      {x.t("choices.askAgain")}
                    </Button>
                  </span>
                ) : per?.length ? (
                  <ProfileCounts
                    lang={x.lang}
                    more={(left) => x.t("chooser.moreProfiles", { count: left })}
                    // A removed profile's name went with it, so two read as one.
                    groups={per
                      .filter((g, i) => !g.gone || per.findIndex((h) => h.gone) === i)
                      .map((g) => {
                        if (g.gone) return { text: x.t("chooser.profileGone"), count: g.count };
                        const named = g.rest ? base : g.profile;
                        const name =
                          named === undefined ? "" : profileNameOf(x.t, s.profiles, named);
                        return {
                          count: g.count,
                          text:
                            g.count !== undefined
                              ? x.t("chooser.withProfile", { count: g.count, profile: name })
                              : g.rest
                                ? x.t("chooser.restWithProfile", { profile: name })
                                : x.t("chooser.someWithProfile", { profile: name }),
                        };
                      })}
                  />
                ) : added === 0 ? (
                  x.t("question.nothingYet")
                ) : drafted?.each && !planFailed ? (
                  <EachLine text={x.joined(eachWords(x.t, drafted.each), ", ")} />
                ) : undefined,
              ) ?? (quiet ? undefined : x.t("question.asked", { when: x.relative(q.opened) })),
            actions: (
              <span ref={downloadAt} className="contents" {...first}>
                <SplitButton
                  label={
                    <>
                      {sending ? (
                        <Spinner aria-hidden className="size-3" />
                      ) : goesOn ? null : (
                        <Download aria-hidden />
                      )}
                      {goesOn
                        ? x.t("question.next")
                        : counted !== undefined
                          ? x.t("question.addEntries", {
                              count: counted,
                              entryWord: prompt?.list.entryWord ?? "items",
                            })
                          : again
                            ? actionText(again)
                            : x.t("question.download")}
                      {answer?.size?.ask && answer.size.count !== undefined ? "…" : null}
                    </>
                  }
                  disabled={held}
                  why={whyHeld}
                  describedBy={whyHeld !== undefined && !problem ? heldId : undefined}
                  busy={sending}
                  onClick={() => void download(false)}
                  hint={{
                    text: x.t(goesOn ? "question.next" : "command.paneDownload"),
                    keys: keysOf("pane.download"),
                  }}
                  moreLabel={x.t("question.moreWays")}
                  more={[
                    ...(paused
                      ? [
                          {
                            key: "paused",
                            label: again ? actionText(paused) : x.t("question.addPaused"),
                            icon: <ListPlus aria-hidden />,
                            hint: x.t("question.pausedHint", { many: prompt ? "yes" : "no" }),
                            disabled: sending || held,
                            onClick: () => void download(false, paused),
                          },
                        ]
                      : []),
                    // A pasted link's chooser has no task of its own to pause, start or
                    // remove and no question to refuse: adding paused is its other way.
                    ...(quiet ? [] : others),
                    ...(discard && !quiet
                      ? [
                          {
                            key: "discard",
                            label: x.t("question.discard"),
                            hint: x.t("question.discardHint"),
                            ends: true,
                            disabled: sending,
                            onClick: () => {
                              // The view closes at once, so a toast says one that didn't go through.
                              void unsaved(s.send(discard)).then(
                                (why) => why && s.toast(unsavedToast(why)),
                              );
                              done();
                            },
                          },
                        ]
                      : []),
                  ]}
                />
              </span>
            ),
          };
  // What the panel says over the download's choices, wherever they stand.
  const overChoices = (
    <>
      {leftover.length && !quiet ? (
        <section aria-labelledby={choicesId}>
          <h3 id={choicesId}>
            <Button
              variant="ghost"
              size="sm"
              className="-ms-2 gap-1.5 px-2 font-semibold"
              aria-expanded={choicesOpen}
              onClick={() => setChoicesOpen(!choicesOpen)}
            >
              <ChevronRight
                className={cn(
                  "size-4 text-muted-foreground rtl:-scale-x-100",
                  choicesOpen && "rotate-90",
                )}
                aria-hidden
              />
              {x.t("question.choices")}
              {/* Words, not a dot: no hint can open inside the button. */}
              {reviewChanged ? (
                <span className="text-xs font-normal text-muted-foreground">
                  {x.t("question.changedOne")}
                </span>
              ) : null}
            </Button>
          </h3>
          <ul
            data-ground="box"
            className="mt-1 divide-y rounded-lg border bg-background"
            hidden={!choicesOpen}
          >
            {leftover.map(({ p, i }) => (
              <ReviewRow
                key={i}
                p={p}
                value={picks[i] ? picks[i]!.value : p.preselected}
                changed={changed.includes(i)}
                text={show}
                onPick={set(i)}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {readsProfile && base !== undefined && !pastedList ? (
        <p className="text-sm text-muted-foreground">
          {/* A removed profile's name went with it, as the footer says. */}
          {s.profiles.some((p) => p.ref.key === base && p.state === "active")
            ? x.t("chooser.readsProfile", { profile: profileNameOf(x.t, s.profiles, base) })
            : x.t("chooser.readsGone")}
        </p>
      ) : null}
    </>
  );
  return frame(
    // Right under the header, with nothing said above it, the header's border is its top.
    <div className={cn("flex flex-col gap-4 border-t p-3 [:empty+&]:border-t-0")} key={round}>
      {/* Download's key works anywhere in the pane, its fields and rows included, while the button would; held for the paste, only Next has it. */}
      <PaneCommand
        id="pane.download"
        run={() => void download(false)}
        enabled={() =>
          (!holds || goesOn) && !!answer && !held && !sending && asking === undefined && !arranging
        }
      />
      {arranging ? (
        <div>
          <h3 ref={arrangeTitle} tabIndex={-1} className="text-sm font-semibold outline-none">
            {x.t("arrange.title")}
          </h3>
          <p className="text-xs text-muted-foreground">{x.t("arrange.hint")}</p>
        </div>
      ) : null}
      {/* Out of sight while the blocks are put in order, and as the person left it after. */}
      <div className={arranging ? "hidden" : "contents"}>
        {nameAt < 0 ? null : (
          <NameField
            typed={(picks[nameAt]?.value as { readonly text?: string } | undefined)?.text}
            planned={
              planFailed
                ? undefined
                : (drafted?.names.find((n) => n.output === "media") as PlannedName | undefined)
            }
            waiting={draftWait.waiting}
            set={(text) =>
              setPicks(
                Object.assign([...picks], {
                  [nameAt]: text === undefined ? undefined : { value: { text } },
                }),
              )
            }
          />
        )}
        {askedAt.length ? (
          // What to do, never how many choices: each is filled with its suggestion already.
          <p className="flex items-start gap-2 text-sm">
            <Hand aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
            <span>{x.t(picker ? "question.pickQuality" : "question.checkChoices")}</span>
          </p>
        ) : null}
        {q.prompts.map((p, i) =>
          // A file's name is the field above, never a pattern too.
          !layout.open.includes(i) ||
          (isFile && i === nameAt) ||
          // Nor what to do with a list's entries of no such kind, once another kind is picked.
          (p._tag === "missing" &&
            p.entries !== undefined &&
            picks[i] === undefined &&
            (answerSlot("kind") ?? p.kind) !== p.kind) ? null : (
            <div key={i} className="contents">
              {p._tag === "unknown" ? (
                <p key={i} className="text-sm">
                  {p.message ?? p.tag}
                </p>
              ) : p._tag === "missing" ? (
                <MissingPicker
                  key={i}
                  p={p}
                  value={picks[i]?.value}
                  onPick={(value) => set(i)({ value })}
                />
              ) : p._tag === "entries" && !p.howMany ? (
                <EntryList
                  key={i}
                  p={p}
                  start={picks[i] as EntriesPick | undefined}
                  onPick={set(i)}
                  looks={looks}
                  onLook={look}
                  listTo={(to) => listMore && look(listMore, to)}
                  lookBusy={moreBusy}
                  base={base}
                  onBase={setBase}
                  onBar={pastedList}
                  screened={planFailed ? undefined : screened}
                />
              ) : p._tag === "entries" ? (
                <HowMany
                  key={i}
                  p={p}
                  start={picks[i] as HowManyPick | undefined}
                  onPick={set(i)}
                  preset={composed(i)}
                />
              ) : p.choice === "quality.formats" && picker ? (
                // In one order with the download's choices, where the panel has them.
                choicesShow || formatBlocks === undefined ? null : (
                  <div key={i} className="flex flex-col gap-4">
                    <FormatsHead {...picker} />
                    <FormatsPicker
                      {...picker}
                      blocks={formatBlocks.blocks.toSorted((a, b) =>
                        whole ? Number(b.id === "together") - Number(a.id === "together") : 0,
                      )}
                    />
                  </div>
                )
              ) : p.choice === "section.range" && !p.options ? (
                // Among the formats picker's sections where the question asks the formats too.
                picker ? null : (
                  partPicker(p, i)
                )
              ) : p.choice === "subtitles.tracks" ? (
                // Inside the formats picker where the question asks the formats too.
                formatsAt >= 0 ? null : (
                  <TracksPicker
                    key={i}
                    tracks={p}
                    planned={q.plan?.planned[0]}
                    drafted={drafted}
                    value={answerValue}
                    slot={answerSlot}
                    acts={answerActs}
                    onChoices={setChoices}
                  />
                )
              ) : (
                <ChoicePicker key={i} p={p} value={picks[i]?.value} onPick={set(i)} />
              )}
            </div>
          ),
        )}
        {choicesShow ? null : overChoices}
      </div>
      {!choicesShow ? null : (
        <TaskChoices
          id={keep}
          formats={{
            blocks: formatBlocks?.blocks ?? [],
            whole: whole === true,
            head: picker && <FormatsHead {...picker} />,
            draw: (blocks) => picker && <FormatsPicker {...picker} blocks={blocks} />,
            arranging,
          }}
          over={overChoices}
          asked={askedAt.length ? asked : undefined}
          unasked={unasked}
          skip={isFile ? allButPlace : formatsAt >= 0 ? pickerKeys : undefined}
          // A row the picks set acts through them, so no line says it doesn't. A failed plan says
          // nothing of the answer on screen: no row says it doesn't act, and none falls back to
          // the task layer's own plan, which isn't this answer's either.
          inactive={
            planFailed
              ? {}
              : inactive &&
                (Object.fromEntries(
                  Object.entries(inactive).filter(([k]) => !(k in fromPicks)),
                ) as typeof inactive)
          }
          answer={
            changed.length
              ? {
                  named,
                  offers: saves,
                  onBack: undo,
                  downloads: reaches,
                }
              : undefined
          }
          downloads={reaches}
          repicked={repicked}
          onRepick={repick}
          overlay={fromPicks}
          notes={notes}
        />
      )}
    </div>,
    foot,
    head,
  );
}

/**
 * Whether a prompt is a choice about items, which a profile picked for all of
 * them gives the entries unless the answer changes it, never one about the
 * list (`listLevel`), which an entry given a profile takes from its list.
 */
const profileGives = (p: { readonly _tag: string; readonly choice?: string } | undefined) =>
  p?._tag === "choice" && !listLevel.has(String(p.choice));

const editorRows = new Set<string>(choiceGroups.flatMap((g) => g.rows.map((r) => r.key)));
/**
 * Whether the download's choices editor draws a prompt as a row: a choice it
 * has a row for that a profile can hold, other than a link's item or list,
 * which shows open.
 */
const drawn = (p: Prompt): p is ChoicePrompt =>
  p._tag === "choice" &&
  p.choice !== "itemOrList" &&
  editorRows.has(p.choice) &&
  !perInput(p.choice as Key);

/**
 * The picks a row's change picks again, so they go: the user's last action
 * wins. Each choice that steers which picture the quality rule picks drops
 * the picture's exact format; the sound tracks, the sound's; the subtitle
 * languages and who made them, the exact subtitle tracks.
 */
const repicks: { readonly [K in Key]?: "picture" | "sound" | "tracks" } = {
  kind: "picture",
  "quality.height": "picture",
  "quality.frameRate": "picture",
  "quality.codec": "picture",
  "quality.hdr": "picture",
  soundTracks: "sound",
  "subtitles.languages": "tracks",
  "subtitles.sources": "tracks",
};

/** The rows the exact subtitle tracks set. */
const setByTracks = ["subtitles.languages", "subtitles.sources"];

/** The question's answer as it stands, where a pick differs from the core's suggestion. */
type AnswerChanges = {
  /** The choices the core's change list for it names. */
  readonly named: ReadonlySet<string>;
  /** The core's offers to save it, from `plan` over it. */
  readonly offers: ReadonlyArray<Action>;
  /** Drops the picks not sent yet. */
  readonly onBack: () => void;
  readonly downloads: number | "list" | undefined;
};

type TaskChoicesProps = {
  /** The question's formats, which stand in one order with the choices. */
  formats: Omit<Among, "label" | "over">;
  /** What the question says over the choices. */
  over: ReactNode;
  /** Whom the choices reach, as the bar's scope names them; unset, what the task's own reach says. */
  downloads: number | "list" | undefined;
  /** Which choice picked the formats again, in words, until they are picked again. */
  repicked: string | undefined;
  /** Rows of the download's own layer, changed: the picks each picks again go. */
  onRepick: (changed: ReadonlyArray<{ key: Key; value: unknown }>) => void;
  /** The rows "Pick formats and files…" sets, by choice, with the value it gives them. */
  overlay: Readonly<Record<string, unknown>>;
  /** A line under a row, by choice, such as which pick sets it. */
  notes: { readonly [K in Key]?: string };
  /** The choices the question asks that have a row now, each answering it. */
  asked: { [K in Key]?: Asked } | undefined;
  unasked: ReadonlySet<Key>;
  /** Rows another part of the pane holds, such as the codec the formats picker shows. */
  skip?: ReadonlySet<Key> | undefined;
  /** Why each choice doesn't act under the answer so far, once the core planned it. */
  inactive: { [K in Key]?: Coded } | undefined;
  /** Set while a pick differs from the suggestion: the one banner then speaks for all the changes. */
  answer: AnswerChanges | undefined;
};

/**
 * The download's choices under what the lookup found: the editor the
 * paste's pane shows, over the layer the core writes this task's edits to,
 * each change landing as it is made, and the question composed again. The
 * choices the question asks are its rows too, which answer it instead.
 */
function TaskChoices({ id, ...rest }: { id: string } & TaskChoicesProps) {
  const task = useStore().taskHeld((t) => t.ref.id === id);
  return task ? <TaskChoicesOf t={task} {...rest} /> : null;
}

function TaskChoicesOf({
  t: watched,
  formats,
  over,
  downloads,
  repicked,
  onRepick,
  overlay,
  notes,
  asked,
  unasked,
  skip,
  inactive,
  answer,
}: { t: Task } & TaskChoicesProps) {
  // The offers to save the task's changes are the detail read's (`profileActions`), not the watch's.
  const t = useTaskDetail(watched);
  const x = useText();
  const profiles = useStore().profiles;
  const layerName = useLayerName(profiles.find((r) => r.ref.key === t.readsProfile));
  // Its asks, and the prompts an answer left as preselected (`accepted`), which read what the
  // layers below give: no value of the layer's own.
  const own = withoutHanded(
    Object.fromEntries(
      Object.entries(withoutAccepted(t.spec.choices ?? {})).filter(([k]) => k !== "*"),
    ) as Draft,
    t.handed,
  );
  const layer = useLiveLayer(t.ref, t.revision, own);
  const makeDefault = useMakeDefault(t.profileActions);
  const act = useAct();
  // A row the picks set that the question doesn't ask shows the picks' value
  // over the layer's own; asked rows already show them.
  const picked = Object.fromEntries(
    Object.entries(overlay).filter(([k]) => !(k in (asked ?? {}))),
  ) as Draft;
  const shownValues = { ...layer.values, ...picked } as Draft;
  const reach = downloads ?? (t.choicesReach === "entries" ? "list" : undefined);
  // Back to the profile drops the picks not sent and every change the download's own layer holds.
  const back = () => {
    answer?.onBack();
    const own = t.profileActions?.find((a) => a.code === "back_to_profile");
    if (own) void act(own);
  };
  const changes = (
    <>
      {over}
      {/* What changed stands above the rows; the question's answer, while it changes something, speaks for both. */}
      {!answer ? (
        <SaveOffer actions={t.profileActions ?? []} downloads={reach} />
      ) : answer.offers.length ? (
        <SaveOffer actions={answer.offers} onBack={back} downloads={answer.downloads} />
      ) : (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="size-1.5 rounded-full bg-primary" aria-hidden />
          {answer.named.size
            ? x.t("question.changed", { count: named([...answer.named]).length })
            : null}
          <Button variant="outline" size="xs" onClick={back}>
            {x.t("question.undoChanges")}
          </Button>
        </p>
      )}
      {repicked ? (
        <p role="status" className="text-xs text-muted-foreground">
          {repicked}
        </p>
      ) : null}
    </>
  );
  return (
    <ChoiceEditor
      among={{
        ...formats,
        label: x.t(
          t.choicesReach === "entries" ? "question.choicesOfMany" : "question.choicesOfOne",
        ),
        over: changes,
      }}
      downloads={reach}
      values={shownValues}
      onChange={(next) => {
        const was = shownValues as Record<string, unknown>;
        const now = next as Record<string, unknown>;
        const own = layer.values as Record<string, unknown>;
        // Each row changed here picks again what it steers; one the
        // picks set goes back to the layer's own value unless edited.
        onRepick(
          Object.keys({ ...was, ...now }).flatMap((k) =>
            JSON.stringify(was[k]) === JSON.stringify(now[k])
              ? []
              : [{ key: k as Key, value: now[k] }],
          ),
        );
        layer.onChange(
          Object.fromEntries(
            Object.entries(now).flatMap(([k, v]) =>
              k in picked && JSON.stringify(v) === JSON.stringify(picked[k as Key])
                ? own[k] === undefined
                  ? []
                  : [[k, own[k]]]
                : [[k, v]],
            ),
          ) as Draft,
        );
      }}
      beneath={beneathFrom(
        layer.answer,
        layer.plan?.choices as never,
        null,
        layerName,
        undefined,
        t.handed,
        // One switch asked alone is no pair: each stands for itself.
        asked?.[insideSwitch] !== undefined || typeof asked?.[whereRow]?.value === "boolean",
      )}
      profileKey={t.readsProfile}
      notes={notes}
      makeDefault={makeDefault}
      asked={asked}
      unasked={unasked}
      skip={skip}
      inactive={inactive}
      oneItem={t.choicesReach === "task"}
    />
  );
}

/** Outside a pane: the body, with the answer's buttons in view while the question scrolls under them. */
export function inlineFrame(body: ReactNode, foot?: PaneFoot) {
  return (
    <>
      {body}
      {foot ? (
        <PaneFooter {...foot} className="sticky bottom-0 rounded-b-lg bg-background px-4 py-3" />
      ) : null}
    </>
  );
}

// One asked choice in the review: its name and value, opening in place.
function ReviewRow({
  p,
  value,
  changed,
  text,
  onPick,
}: {
  p: ChoicePrompt;
  value: unknown;
  changed: boolean;
  text: ReturnType<typeof useValueText>;
  onPick: (p: Pick) => void;
}) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const known = x.has(codeKey("value", `ChoiceKey.${p.choice}`));
  const option = p.options?.find((o) => same(o.value, value));
  return (
    <li>
      <Button
        size="block"
        variant="ghost"
        className="w-full gap-3 rounded-none border-0 px-3 py-2"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {known ? x.t(codeKey("value", `ChoiceKey.${p.choice}`)) : p.message}
          {changed ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {x.t("question.changedOne")}
            </span>
          ) : null}
        </span>
        {p.choice === "folder" &&
        typeof value === "string" &&
        value !== "ask" &&
        !isPlace(value) ? (
          <PathEnd path={value} className="max-w-[55%] text-xs text-muted-foreground" />
        ) : (
          <bdi className="max-w-[55%] truncate text-muted-foreground">
            {known
              ? text(p.choice as never, value)
              : (option?.message ?? text(p.choice as never, value))}
          </bdi>
        )}
        <ChevronRight
          className={cn(
            "size-4 shrink-0 text-muted-foreground rtl:-scale-x-100",
            open && "rotate-90",
          )}
          aria-hidden
        />
      </Button>
      {open ? (
        <div className="px-3 pb-3">
          <ChoicePicker p={p} value={value} onPick={onPick} bare />
        </div>
      ) : null}
    </li>
  );
}

// Any choice the core asks, such as a link's item or list, or one a newer
// core asks that this client doesn't know: its options' own messages label
// them. A name template, the file's or a folder level's, opens the name
// editor with its field buttons; a list of a closed set's values, such as
// SponsorBlock's segment types, which the core asks with no options, shows a
// box for each value the contract lists; another text choice asked with no
// options, such as a folder, is typed; any other kind with none shows its
// value, the answer keeping it. The part to download has its own picker.
function ChoicePicker({
  p,
  value,
  onPick,
  bare,
}: {
  p: ChoicePrompt;
  value?: unknown;
  onPick: (p: Pick) => void;
  bare?: boolean;
}) {
  const x = useText();
  const show = useValueText();
  const [v, setV] = useState(JSON.stringify(value ?? p.preselected ?? null));
  const fieldId = useId();
  const known = x.has(codeKey("value", `ChoiceKey.${p.choice}`));
  const name = known ? x.t(codeKey("value", `ChoiceKey.${p.choice}`)) : p.message;
  const current = value ?? p.preselected;
  if (!p.options && isNamesKey(p.choice))
    return <NameAnswer p={p} current={current as string | undefined} name={name} onPick={onPick} />;
  const many = p.options ? undefined : severalOf(p.choice);
  if (many)
    return (
      <SeveralField
        choice={p.choice as Key}
        label={known ? x.t(`question.choice`, { name }) : p.message}
        values={many}
        picked={Array.isArray(current) ? current : []}
        hideLabel={bare ?? false}
        set={(v) => onPick({ value: v })}
      />
    );
  if (!p.options)
    return typeof current === "string" || current === undefined ? (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={fieldId} className={cn("text-sm font-semibold", bare && "sr-only")}>
          {name}
        </Label>
        <Input
          id={fieldId}
          className="h-8"
          dir="ltr"
          defaultValue={current ?? ""}
          onChange={(e) => onPick({ value: e.target.value })}
        />
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">
        {known ? show(p.choice as never, current) : JSON.stringify(current)}
      </p>
    );
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className={cn("text-sm font-semibold", bare && "sr-only")}>
        {known ? x.t(`question.choice`, { name }) : p.message}
      </legend>
      <RadioGroup
        value={v}
        onValueChange={(n) => {
          setV(n as string);
          onPick({ value: JSON.parse(n as string) });
        }}
        className="gap-0 rounded-lg border"
      >
        {(p.options ?? []).map((o) => {
          const key = JSON.stringify(o.value);
          return (
            <Label
              key={key}
              row
              className="cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 has-data-checked:bg-primary/5"
            >
              <RadioGroupItem value={key} />
              <span className="flex-1">{known ? show(p.choice as never, o.value) : o.message}</span>
              {key === JSON.stringify(p.preselected) ? (
                <Badge variant="secondary" className="text-2xs">
                  {x.t("question.suggested")}
                </Badge>
              ) : null}
            </Label>
          );
        })}
      </RadioGroup>
    </fieldset>
  );
}

// A name template asked about, the file's or a folder level's: typed, or built from its fields;
// emptied, it goes back to what was suggested.
function NameAnswer({
  p,
  current,
  name,
  onPick,
}: {
  p: ChoicePrompt;
  current: string | undefined;
  name: string;
  onPick: (p: Pick) => void;
}) {
  const [t, setT] = useState(current ?? "");
  const suggested = typeof p.preselected === "string" ? p.preselected : undefined;
  return (
    <TemplateField
      label={name}
      describedBy=""
      value={t}
      inherited={suggested}
      invalid={undefined}
      name={undefined}
      set={(v) => {
        setT(typeof v === "string" ? v : "");
        onPick({ value: typeof v === "string" ? v : p.preselected });
      }}
    />
  );
}

/** Two footer notes as one, the second on a line under the first; either alone as it is. */
const stacked = (first: ReactNode, second: ReactNode): ReactNode =>
  first && second ? (
    <span className="flex flex-col gap-1">
      {first}
      {second}
    </span>
  ) : (
    (first ?? second ?? undefined)
  );

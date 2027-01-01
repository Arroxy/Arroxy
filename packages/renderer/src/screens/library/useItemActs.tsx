// What the Library's screen does to its entries: each verb is the core's own
// action, one for each entry named, sent together as one write.
import { type ReactNode, useRef, useState } from "react";
import { tabStopIn } from "@/components/list-grid";
import { SizeAsk } from "@/components/size-ask";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useText } from "@/i18n";
import { type Picked, type ToldOf, useKeepTranslator } from "@/screens/settings/ai/ModelPicker";
import { nothingToast } from "@/screens/transcripts/translate/nothing";
import { Into, intoFills } from "@/screens/transcripts/translate/Translate";
import {
  type Action,
  type ActedOn,
  type Fill,
  type LibraryItem,
  type Result,
  type WriteReport,
  useReadResult,
  useReadSet,
  useStoreNow,
} from "@/store";
import { useAct, useReveal } from "@/view/action";
import { keyOf } from "@/view/itemKey";
import {
  firstFile,
  playable,
  foundActions,
  foundOf,
  hasVideo,
  isList,
  type MakeCode,
  ownFiles,
  place,
  speaks,
  resultOf,
} from "@/view/libraryEntries";
import { useItemTrash } from "@/view/libraryTrash";
import { focusFromNowhere } from "@/lib/focus";
import { useSame } from "@/lib/same";
import { useActionPane, useGo, useItemPane } from "@/view/nav";
import { unsavedBy, unsavedIn, unsavedToast } from "@/view/refused";
import { type Size, sizeSkipped, sizeYes } from "@/view/size";
import { slotOf } from "@/view/slots";
import { windowName } from "@/view/language";
import { playItem, playList } from "@/screens/playing/ask";
import { useReadingOn } from "@/screens/transcripts/make/words";
import { actionOf } from "./parts";

export type ItemActs = {
  /** Runs an action the thing offers that says all it needs itself. */
  readonly press: (a: Action) => void;
  /** A list's page, or a thing's file. */
  readonly open: (i: LibraryItem) => void;
  /** Plays it in this window, or goes on with a list; what the window has no player for opens as `open` does. */
  readonly play: (i: LibraryItem) => void;
  /** What a double-click does: a list's page, or a thing played where the person set that it plays. */
  readonly start: (i: LibraryItem) => void;
  /** Its file, or a list's folder, in the file manager. */
  readonly reveal: (i: LibraryItem) => void;
  /** Looks for its file where Arroxy looks, else asks the person for it. */
  readonly find: (i: LibraryItem) => void;
  readonly run: (a: Action) => void;
  readonly getMissing: (i: LibraryItem) => Promise<unknown> | undefined;
  readonly takeOut: (items: ReadonlyArray<ActedOn>) => Promise<unknown>;
  readonly putBack: (items: ReadonlyArray<ActedOn>) => Promise<unknown>;
  /** `beside`: those picked with them that no trash takes, whose own files the question says stay. */
  readonly trash: (items: ReadonlyArray<ActedOn>, beside?: ReadonlyArray<ActedOn>) => void;
  /** Makes the transcripts that these, and what the lists among them hold (`ItemWhere.list`), have none of. */
  readonly makeTexts: (items: ReadonlyArray<ActedOn>) => Promise<unknown>;
  /** Asks into which language, then translates the transcripts of these and of what the lists among them hold. */
  readonly translate: (items: ReadonlyArray<ActedOn>) => void;
  /** Makes a sound file beside each video of these. */
  readonly takeSound: (items: ReadonlyArray<ActedOn>) => Promise<unknown>;
  /** Asks, once for all of these, into what their videos are converted. */
  readonly convert: (items: ReadonlyArray<ActedOn>) => Promise<unknown>;
};

// Of several, which language which one has isn't looked at: the core leaves those as they are.
const noneMade = () => false;

const editOf = (batch: ReadonlyArray<unknown>, code: string) =>
  ({ code, message: "", call: { _tag: "edit", batch } }) as unknown as Action;
/** One write of the edits these entries offer under `code`; none where none does. */
const together = (items: ReadonlyArray<ActedOn>, code: string): Action | undefined => {
  const batch = items.flatMap((i) => {
    const call = actionOf(i, code)?.call as { batch?: ReadonlyArray<unknown> } | undefined;
    return call?.batch ?? [];
  });
  return batch.length === 0 ? undefined : editOf(batch, code);
};

// How many of what is picked one write takes out or puts back: thousands in
// one would hold the core for most of a second.
const SLICE = 500;
// And how many name the set one read answers, whose page is as long.
const READ = 100;

/** The keys of those of `items` that `r` says changed, as some may stay, refused. */
const changedIn = (r: WriteReport, items: ReadonlyArray<ActedOn>) => {
  const changed = new Set(
    r.results.flatMap((q) =>
      q.outcome === "changed" && q.ref?._tag === "item" ? [keyOf(q.ref as LibraryItem["ref"])] : [],
    ),
  );
  return items.filter((i) => changed.has(keyOf(i.ref)));
};

/**
 * The screen's verbs, the same functions at every render, and the `dialog`
 * to render; `after` is called once entries are on their way to where `moved` says:
 * the trash, or between Taken out and the rest of the Library; `within`: the
 * list they are played in, whose next part follows each.
 */
export function useItemActs(
  after: (moved: "trash" | "within") => void = () => {},
  within?: LibraryItem["ref"],
): {
  acts: ItemActs;
  dialog: ReactNode;
} {
  const now = useStoreNow();
  const plays = useReadingOn();
  const ownPlayer = () => {
    const r = now().settings.find((s) => s.ref.key === "play_in");
    return (r?.spec as { readonly value?: unknown } | undefined)?.value === "player";
  };
  const x = useText();
  const act = useAct();
  const go = useGo();
  const pane = useItemPane();
  const show = useReveal();
  const readResult = useReadResult();
  const readSet = useReadSet();
  const actionPane = useActionPane();
  const trash = useItemTrash();
  const [sizing, setSizing] = useState<{ readonly a: Action; readonly size: Size }>();
  const last = useRef(sizing);
  if (sizing !== undefined) last.current = sizing;
  const [translating, setTranslating] = useState<ReadonlyArray<ActedOn>>();
  // What had the focus as it was asked, which the dialog's search box takes as it opens.
  const opener = useRef<HTMLElement>(null);
  // Runs one of the result's own actions on its file: `code`, else `other`.
  const onFile = async (i: LibraryItem, code: string, other: string) => {
    const own = foundActions(i);
    if (own !== undefined) {
      const a = own.find((k) => k.code === code) ?? own.find((k) => k.code === other);
      if (a) return void act(a);
      const f = foundOf(i)!;
      return now().toast(
        f.state === "offline"
          ? { key: "done.result.offline" }
          : { key: "action.notThere", values: { path: f.path } },
      );
    }
    const id = resultOf(i);
    if (id === undefined) return;
    try {
      const r = await readResult(id);
      const by = (c: string) =>
        (r?.actions as ReadonlyArray<Action> | undefined)?.find((a) => a.code === c);
      const a = by(code) ?? by(other);
      if (a) return void act(a);
      const path = r?.files.find((f) => f.output === "media")?.path ?? r?.files[0]?.path;
      now().toast(
        r?.state === "offline" || path === undefined
          ? { key: "done.result.offline" }
          : { key: "action.notThere", values: { path } },
      );
    } catch (e) {
      now().toast(unsavedToast(unsavedBy(e)));
    }
  };
  const getMissing = async (a: Action, yes?: Size) => {
    const r = await act(a, yes === undefined ? [] : sizeYes(a, yes));
    const size = sizeSkipped(r);
    if (size) return setSizing({ a, size });
    setSizing(undefined);
    if (r !== undefined && unsavedIn(r) === undefined)
      now().toast({
        key: "library.toast.getting",
        values: { count: a.size?.count ?? 1 },
        show: () => go("queue"),
      });
  };
  // Runs what these offer under `code`, a slice at a time, so that others are
  // answered between two and the entries leave as it goes; answers those it
  // changed, up to a slice that failed, which says so itself.
  const inSlices = async (items: ReadonlyArray<ActedOn>, code: string) => {
    const changed: Array<ActedOn> = [];
    for (let i = 0; i < items.length; i += SLICE) {
      const some = items.slice(i, i + SLICE);
      const a = together(some, code);
      if (a === undefined) continue;
      const r = await act(a);
      if (r === undefined) break;
      changed.push(...changedIn(r, some));
    }
    return changed;
  };
  const keys = (items: ReadonlyArray<ActedOn>) =>
    items.map(({ ref: { site, id } }) => ({ site, id }));
  const told = async <T,>(run: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await run();
    } catch (e) {
      now().toast(unsavedToast(unsavedBy(e)));
      return undefined;
    }
  };
  // The file each of these has to make something of by `code`, with that action.
  const filesFor = (items: ReadonlyArray<ActedOn>, code: string) =>
    told(async () => {
      const out: Array<{ readonly action: Action; readonly result: Result }> = [];
      const those = items.filter(hasVideo);
      for (let i = 0; i < those.length; i += READ) {
        const item = keys(those.slice(i, i + READ));
        const where = { item, state: ["present"], kind: ["video"] };
        const { records } = await readSet<Result>({ _tag: "result", where });
        const by = Map.groupBy(records, (r) => keyOf(r.item));
        for (const of of by.values()) {
          const result = firstFile(of);
          const action = (result?.actions as ReadonlyArray<Action> | undefined)?.find(
            (a) => a.code === code && a.unavailable === undefined,
          );
          if (result && action) out.push({ action, result });
        }
      }
      if (out.length === 0) now().toast({ key: "library.toast.noneToMake" });
      return out;
    });
  // Asks once, in the side pane, what is made of all of them.
  const ofEach = async (items: ReadonlyArray<ActedOn>, code: MakeCode) => {
    const of = await filesFor(items, code);
    if (of?.length) actionPane.show({ ...of[0]!, also: of.slice(1).map((f) => f.result.ref.id) });
  };
  // Does `code` to the texts of these: to the things by themselves, then to what the lists among
  // them hold, each a set the core looks at as it stands then.  Answers the reports, none where
  // neither offers it; undefined where the person said no to it, or was told why it failed.
  const onTexts = async (
    items: ReadonlyArray<ActedOn>,
    code: string,
    fills: (a: Action) => ReadonlyArray<Fill> = () => [],
  ): Promise<ReadonlyArray<WriteReport> | undefined> => {
    // Words are translated wherever they come from, such as subtitles without their video.
    const has = (i: ActedOn) => speaks(i) || (code === "translate_text" && i.hasTranscript);
    const [lists, things] = [items.filter(isList), items.filter((i) => !isList(i) && has(i))];
    const reports: Array<WriteReport> = [];
    for (const where of [
      ...(things.length > 0 ? [{ ids: keys(things) }] : []),
      ...(lists.length > 0 ? [{ list: keys(lists) }] : []),
    ]) {
      const set = await told(() => readSet({ _tag: "item", where }, 1));
      if (set === undefined) return undefined;
      const a = set.actions.find((k) => k.code === code);
      if (a === undefined) continue;
      const r = await act(a, fills(a));
      if (r === undefined) return undefined;
      reports.push(r);
    }
    return reports;
  };
  const keep = useKeepTranslator();
  const translateInto = async (
    items: ReadonlyArray<ActedOn>,
    language: string,
    by: Picked | undefined,
    named: ToldOf | undefined,
  ) => {
    let count = 0;
    const reports = await onTexts(items, "translate_text", (a) => {
      count += a.reach?.count ?? 1;
      const slot = slotOf(a, "language");
      return slot === undefined ? [] : intoFills(slot, language, by, named);
    });
    void keep(by, reports ?? []);
    const nothing = nothingToast(reports ?? [], windowName(language, x.lang), count);
    if (nothing) now().toast(nothing);
  };
  const verbs: ItemActs = {
    press: (a) => void act(a),
    open: (i) => {
      if (!isList(i)) return void onFile(i, "open_file", "show_folder");
      // Its page says all its details do.
      pane.show(undefined);
      place.opened = keyOf(i.ref);
      go("library", { list: { site: i.ref.site, id: i.ref.id } });
    },
    play: (i) => {
      if (isList(i)) playList(i.ref);
      else if (plays && playable(i)) playItem(i.ref, within);
      else verbs.open(i);
    },
    start: (i) => (isList(i) || ownPlayer() ? verbs.open(i) : verbs.play(i)),
    reveal: (i) => {
      const folder = i.list?.folders[0]?.folder;
      if (folder !== undefined) void show(folder);
      else void onFile(i, "show_folder", "open_file");
    },
    find: (i) => void onFile(i, "find_it", "pick_result_file"),
    run: (a) => void act(a),
    getMissing: (i) => {
      const a = actionOf(i, "get_missing");
      if (a === undefined) return undefined;
      if (a.size?.ask) return void setSizing({ a, size: a.size }) as undefined;
      return getMissing(a);
    },
    takeOut: async (items) => {
      const out = await inSlices(items, "take_out");
      if (out.length === 0) return;
      after("within");
      now().toast({
        key: "library.toast.takenOut",
        values: { count: out.length, title: out[0]!.message },
        // Its way back, by name alone: each one's revision has moved since.
        actions: [
          editOf(
            out.map((i) => ({ ref: i.ref, patch: { putBack: true } })),
            "put_back",
          ),
        ],
      });
    },
    putBack: async (items) => {
      if ((await inSlices(items, "put_back")).length > 0) after("within");
    },
    trash: (items, beside = []) =>
      trash(
        items,
        [...items, ...beside].reduce((n, i) => n + ownFiles(i), 0),
        () => after("trash"),
      ),
    makeTexts: async (items) => {
      if ((await onTexts(items, "make_text"))?.length === 0)
        now().toast({ key: "library.toast.allSaid" });
    },
    translate: (items) => {
      opener.current = document.activeElement as HTMLElement | null;
      setTranslating(items);
    },
    takeSound: (items) => ofEach(items, "extract_audio"),
    convert: (items) => ofEach(items, "convert"),
  };
  const acts = useSame(verbs);
  const asked = sizing ?? last.current;
  const dialog = (
    <>
      <Dialog open={sizing !== undefined} onOpenChange={(o) => !o && setSizing(undefined)}>
        <DialogContent>
          <DialogTitle className="sr-only">{x.t("library.getAll")}</DialogTitle>
          {asked ? (
            <SizeAsk
              size={asked.size}
              onYes={() => void getMissing(asked.a, asked.size)}
              onBack={() => setSizing(undefined)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog
        open={translating !== undefined}
        onOpenChange={(o) => !o && setTranslating(undefined)}
        // Asked from a menu, which is gone: the list's place takes the focus then.
        onOpenChangeComplete={(o) => {
          if (!o) focusFromNowhere(() => tabStopIn(document));
        }}
      >
        <DialogContent className="gap-3" finalFocus={opener}>
          <DialogHeader>
            <DialogTitle>{x.t("library.translate.title")}</DialogTitle>
            <DialogDescription>{x.t("library.translate.what")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1">
            <Into
              made={noneMade}
              pick={(language, by, named) => {
                const items = translating ?? [];
                setTranslating(undefined);
                void translateInto(items, language, by, named);
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
  return { acts, dialog };
}

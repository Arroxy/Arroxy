// What the Library's screen does to its entries: each verb is the core's own
// action, one for each entry named, sent together as one write.
import { type ReactNode, useRef, useState } from "react";
import { SizeAsk } from "@/components/size-ask";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useText } from "@/i18n";
import {
  type Action,
  type ActedOn,
  type LibraryItem,
  type WriteReport,
  useReadResult,
  useStoreNow,
} from "@/store";
import { useAct, useReveal } from "@/view/action";
import { keyOf } from "@/view/itemKey";
import { foundActions, foundOf, isList, place, resultOf } from "@/view/libraryEntries";
import { useItemTrash } from "@/view/libraryTrash";
import { useSame } from "@/lib/same";
import { useGo, useItemPane } from "@/view/nav";
import { unsavedBy, unsavedIn, unsavedToast } from "@/view/refused";
import { type Size, sizeSkipped, sizeYes } from "@/view/size";
import { actionOf } from "./ItemMenu";

export type ItemActs = {
  /** A list's page, or a thing's file. */
  readonly open: (i: LibraryItem) => void;
  /** Its file, or a list's folder, in the file manager. */
  readonly reveal: (i: LibraryItem) => void;
  /** Looks for its file where Arroxy looks, else asks the person for it. */
  readonly find: (i: LibraryItem) => void;
  readonly run: (a: Action) => void;
  readonly getMissing: (i: LibraryItem) => Promise<unknown> | undefined;
  readonly takeOut: (items: ReadonlyArray<ActedOn>) => Promise<unknown>;
  readonly putBack: (items: ReadonlyArray<ActedOn>) => Promise<unknown>;
  readonly trash: (items: ReadonlyArray<ActedOn>) => void;
};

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
 * the trash, or between Taken out and the rest of the Library.
 */
export function useItemActs(after: (moved: "trash" | "within") => void = () => {}): {
  acts: ItemActs;
  dialog: ReactNode;
} {
  const now = useStoreNow();
  const x = useText();
  const act = useAct();
  const go = useGo();
  const pane = useItemPane();
  const show = useReveal();
  const readResult = useReadResult();
  const trash = useItemTrash();
  const [sizing, setSizing] = useState<{ readonly a: Action; readonly size: Size }>();
  const last = useRef(sizing);
  if (sizing !== undefined) last.current = sizing;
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
  const verbs: ItemActs = {
    open: (i) => {
      if (!isList(i)) return void onFile(i, "open_file", "show_folder");
      // Its page says all its details do.
      pane.show(undefined);
      place.opened = keyOf(i.ref);
      go("library", { list: { site: i.ref.site, id: i.ref.id } });
    },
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
    trash: (items) => trash(items, () => after("trash")),
  };
  const acts = useSame(verbs);
  const asked = sizing ?? last.current;
  const dialog = (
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
  );
  return { acts, dialog };
}

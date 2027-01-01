// Move to trash of the Library's things and lists: the core says first, in
// a dry run, which files would go and what stays, with why, and the yes
// sends back what it listed, so nothing goes that the question didn't count.
// Files no trash takes stay until the person says they may go for good
// (client `forGood.ts`), as after any removal.
import { useCallback, useMemo, useRef, useState } from "react";
import { afterForGood, type ForGood, forGoodOf } from "@arroxy/client/forGood";
import { bothForget, forgetsIn } from "@arroxy/client/forgets";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { tabStopIn } from "@/components/list-grid";
import { focusFromNowhere } from "@/lib/focus";
import { useReadable } from "@/lib/readable";
import { shared } from "@/lib/shared";
import { type Action, type ActedOn, useStoreNow, type WriteReport } from "@/store";
import { ForgetsLine } from "./forgets";
import { keyOf } from "./itemKey";
import { skipsOf, unsavedBy, unsavedToast } from "./refused";
import { FilesForGood } from "./trash";

type Question = NonNullable<WriteReport["results"][number]["trash"]>;
/** One question: `counting` its files, what the core `listed`, and then, of files no trash took, whether they may go `for_good`. */
type Asking = {
  /** Its own, whichever of the three it asks now. */
  readonly id: number;
  /** The things it is about, by their keys. */
  readonly of: ReadonlyArray<string>;
  /** How many files of the person's own were picked with them, which no trash here takes. */
  readonly own: number;
} & (
  | { readonly _tag: "counting" }
  | { readonly _tag: "listed"; readonly report: WriteReport; readonly after: () => void }
  | { readonly _tag: "for_good"; readonly report: WriteReport; readonly asked: ForGood }
);

// The window's questions, the first of them shown: one that comes while
// another shows waits for its answer, so none takes another's place under a
// press.  They outlive the screen they were asked on, since a trash may end
// after the person left it, and what it says then may still need an answer.
let questions = 0; // asked so far, for each one's id
const asks = shared<ReadonlyArray<Asking>>([]);
const waits = (id: number) => asks.get().some((a) => a.id === id);
const drop = (id: number) => asks.set(asks.get().filter((a) => a.id !== id));
/** Shows `to` in the place of its own earlier question, else after the rest. */
const put = (to: Asking) =>
  asks.set(waits(to.id) ? asks.get().map((a) => (a.id === to.id ? to : a)) : [...asks.get(), to]);

// The things on their way to the trash, by their keys: what shows one says so
// until the core answers, which for large files or many takes seconds.
const going = shared<ReadonlySet<string>>(new Set());
/** Whether a thing is on its way to the trash. */
export const useGoing = () => {
  const now = going.use();
  return (item: ActedOn["ref"]) => now.has(keyOf(item));
};

const removal = (batch: ReadonlyArray<unknown>) =>
  ({ code: "remove", message: "", call: { _tag: "remove", batch } }) as unknown as Action;
const batchOf = (a: Action | undefined) =>
  ((a?.call as { readonly batch?: ReadonlyArray<unknown> } | undefined)?.batch ??
    []) as ReadonlyArray<unknown>;

/** What the core's answers, one for each thing asked about, come to together. */
const together = (report: WriteReport) => {
  const asked = report.results.flatMap((r) => (r.trash === undefined ? [] : [r.trash]));
  const sum = (of: (q: Question) => number | undefined) =>
    asked.reduce((n, q) => n + (of(q) ?? 0), 0);
  const named = asked.flatMap((q) => q.stays);
  const stays = [...new Map(named.map((k) => [`${k.item.site} ${k.item.id}`, k])).values()];
  return {
    files: sum((q) => q.files - q.notFound),
    gone: sum((q) => q.notFound),
    // One that two of the things picked hold is named, and counted, once.
    stays,
    staying: sum((q) => q.staying) - (named.length - stays.length),
    // Whether some of it may be the person's own, from before Arroxy recorded who asked for
    // what: that goes only with the box ticked.
    older: asked.some((q) => q.unknown !== undefined),
    forgets: forgetsIn(report),
    unknownForgets: forgetsIn(report, "unknownToo"),
    unknown: sum((q) => q.unknown?.things),
    unknownFiles: sum((q) => q.unknown && q.unknown.files - q.unknown.notFound),
  };
};

/** How many of what stays the question names; the rest are counted. */
const SHOWN = 6;

/** Sends to the trash, says what stayed, and asks about what may go for good. */
function useSending() {
  const store = useStoreNow();
  return useMemo(() => {
    const failed = (e: unknown) => store().toast(unsavedToast(unsavedBy(e)));
    // What stays though the person wanted it gone is said, each file with why.
    const tell = (results: WriteReport["results"]) => {
      const left = skipsOf(results.flatMap((r) => r.skipped)).filter(
        (k) => k.code !== "not_found" && k.code !== "goes_for_good",
      );
      if (left.length > 0) store().toast({ key: "toast.notTrashed", lines: left });
    };
    const settle = ({ id, of, own }: Pick<Asking, "id" | "of" | "own">, report: WriteReport) => {
      const asked = forGoodOf(report);
      if (asked === undefined) return tell(report.results);
      put({ _tag: "for_good", id, of, own, report, asked });
    };
    const send = async (said: Asking, batch: ReadonlyArray<unknown>, before?: WriteReport) => {
      const { of } = said;
      going.set(new Set([...going.get(), ...of]));
      try {
        const report = await store().send(removal(batch));
        if (report === undefined) return;
        settle(said, before === undefined ? report : (afterForGood(before, report) as WriteReport));
      } catch (e) {
        failed(e);
        if (before !== undefined) tell(before.results);
      } finally {
        const left = new Set(going.get());
        for (const k of of) left.delete(k);
        going.set(left);
      }
    };
    const trash = async (items: ReadonlyArray<ActedOn>, own: number, after: () => void) => {
      const id = ++questions;
      const of = items.map((i) => keyOf(i.ref));
      const about = { id, of, own };
      put({ _tag: "counting", ...about });
      const batch = items.map((i) => ({ ref: i.ref, revision: i.revision }));
      try {
        const report = await store().send(removal(batch), [], { dryRun: true });
        // Closed while it was counted.
        if (!waits(id)) return;
        if (report === undefined) return drop(id);
        const { files, gone, older } = together(report);
        // With no file for the trash, only what may go for good is left to ask.
        const judged = report.results.some((r) => r.trash !== undefined);
        if (judged && (files + gone > 0 || older || forGoodOf(report) === undefined)) {
          put({ _tag: "listed", ...about, report, after });
          // One the core asks nothing about, such as one changed since, stays.
          return tell(report.results.filter((r) => r.trash === undefined));
        }
        if (forGoodOf(report) === undefined) drop(id);
        settle(about, report);
      } catch (e) {
        if (!waits(id)) return;
        drop(id);
        failed(e);
      }
    };
    return { send, tell, trash };
  }, [store]);
}

/**
 * Moves Library entries to the trash, asking first in the window's
 * `LibraryTrash`. `own`: how many files of the person's own were picked with
 * them, which the question says stay.  `after` is called once files are on
 * their way, as a selection's end is.
 */
export const useItemTrash = (): ((
  items: ReadonlyArray<ActedOn>,
  own: number,
  after: () => void,
) => void) => {
  const { trash } = useSending();
  return useCallback((items, own, after) => void trash(items, own, after), [trash]);
};

/** The window's one dialog of the questions `useItemTrash` asks, beside every screen. */
export function LibraryTrash() {
  const [asking] = asks.use();
  // What it asked last, which the dialog keeps saying while it closes.
  const last = useRef<Asking>(undefined);
  if (asking !== undefined) last.current = asking;
  const said = asking ?? last.current;
  return said === undefined ? null : <Asked said={said} open={asking !== undefined} />;
}

function Asked({ said, open }: { said: Asking; open: boolean }) {
  const x = useText();
  const { send, tell } = useSending();
  // The question the box was ticked in.
  const [ticked, setTicked] = useState<number>();
  const unknownToo = ticked === said.id;
  const { id } = said;
  // Each answer of the core is another question, also one about more files after a yes.
  const readable = useReadable(said._tag === "counting" ? undefined : said.report);
  const close = () => {
    drop(id);
    if (said._tag === "for_good") tell(said.report.results);
  };
  const listed = said._tag === "listed" ? together(said.report) : undefined;
  const files = (listed?.files ?? 0) + (unknownToo ? (listed?.unknownFiles ?? 0) : 0);
  const forgets =
    said._tag === "for_good"
      ? said.asked.forgets
      : listed && bothForget(listed.forgets, unknownToo ? listed.unknownForgets : undefined);
  const nothing =
    listed !== undefined && files + listed.gone === 0 && !(unknownToo && listed.older);
  const forGood = said._tag === "for_good" ? said.asked.files : [];
  const yes = () => {
    drop(id);
    if (said._tag === "for_good") return void send(said, said.asked.payload.batch, said.report);
    if (said._tag !== "listed") return;
    said.after();
    void send(
      said,
      said.report.results.flatMap((r) => {
        const by = (code: string) => r.actions?.find((a) => a.code === code);
        return batchOf(
          ((unknownToo ? by("trash_unknown_too") : undefined) ?? by("trash_listed")) as
            | Action
            | undefined,
        );
      }),
    );
  };
  // With nothing to move whatever is ticked, the question only tells what stays.
  const onlyTells = nothing && !listed.older;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      // What it was asked from may be gone by now: the list's place takes the focus then.
      onOpenChangeComplete={(o) => {
        if (!o) focusFromNowhere(() => tabStopIn(document));
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {said._tag === "for_good"
              ? x.t("confirm.forGood.title", { count: forGood.length })
              : onlyTells
                ? x.t("library.trash.none")
                : files === 0
                  ? x.t("library.trash.counting")
                  : x.t("library.trash.title", { count: files })}
            {said._tag === "counting" ? (
              <Spinner className="shrink-0 text-muted-foreground" />
            ) : null}
          </DialogTitle>
          <DialogDescription>
            {said._tag === "for_good"
              ? x.t("confirm.forGood.body", { count: forGood.length })
              : onlyTells
                ? null
                : listed !== undefined && listed.staying > 0
                  ? x.t("library.trash.bodySome")
                  : x.t("library.trash.body", { count: said.of.length })}
            {listed !== undefined && listed.gone > 0 ? (
              <span className="block">{x.t("library.trash.gone", { count: listed.gone })}</span>
            ) : null}
            {said._tag !== "for_good" && said.own > 0 ? (
              <span className="block">{x.t("library.trash.yours", { count: said.own })}</span>
            ) : null}
            {forgets === undefined ? null : <ForgetsLine of={forgets} />}
          </DialogDescription>
        </DialogHeader>
        <FilesForGood files={forGood} />
        {listed !== undefined && listed.staying > 0 ? (
          <div className="text-sm">
            <p className="font-medium">{x.t("library.trash.staying", { count: listed.staying })}</p>
            <ul className="mt-1 flex max-h-48 flex-col gap-1 overflow-y-auto text-xs text-muted-foreground">
              {listed.stays.slice(0, SHOWN).map((k) => (
                <li key={`${k.item.site} ${k.item.id}`} className="[overflow-wrap:anywhere]">
                  {x.t("library.trash.stays", {
                    title: k.title,
                    why: x.t(`library.trash.why.${k.why}`, { defaultValue: "" }),
                  })}
                </li>
              ))}
              {listed.staying > Math.min(SHOWN, listed.stays.length) ? (
                <li>
                  {x.t("library.trash.more", {
                    count: listed.staying - Math.min(SHOWN, listed.stays.length),
                  })}
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
        {listed?.older ? (
          <Label row className="cursor-pointer items-start">
            <Checkbox
              className="mt-0.5"
              checked={unknownToo}
              onCheckedChange={(on) => setTicked(on === true ? id : undefined)}
            />
            <span>
              {x.t("library.trash.unknown", { count: listed.unknown })}
              <span className="block text-xs text-muted-foreground">
                {x.t("library.trash.unknownWhy", { count: listed.unknown })}
              </span>
            </span>
          </Label>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {onlyTells
              ? x.t("common.done")
              : x.t("confirm.keep", {
                  count: said._tag === "for_good" ? forGood.length : said.of.length,
                })}
          </Button>
          {onlyTells ? null : (
            <Button
              variant="destructive"
              disabled={said._tag === "counting" || nothing || !readable}
              onClick={yes}
            >
              {x.action(
                said._tag === "for_good"
                  ? ({ code: "delete_for_good", message: "Delete for good" } as Action)
                  : ({ code: "move_to_trash", message: "Move to trash" } as Action),
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

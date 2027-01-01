// Move to trash: the files of finished downloads go to the system's trash,
// and the downloads stay in the list, saying their files were removed.  It
// always asks first, as the core marks a result's Remove (`confirm`).  A
// file no trash takes stays until the person says it may go for good, which
// the core's report asks (client `forGood.ts`).
import { type ReactNode, useRef, useState } from "react";
import { afterForGood, type ForGood, forGoodOf } from "@arroxy/client/forGood";
import { CodedText } from "@/components/coded";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { useReadable } from "@/lib/readable";
import { type Action, type Task, useStore, type WriteReport } from "@/store";
import { leavesFinished } from "./downloads";
import { type Forgets, ForgetsLine, useAsksForgets } from "./forgets";
import { skipsOf, unsavedBy, unsavedToast } from "./refused";

/** Whether `t` is a finished list, whose one row stands for the files its downloads made. */
const isRowOfFiles = (t: Task) =>
  t.summary?.list !== undefined &&
  t.downloads?.size !== undefined &&
  t.downloads.section === undefined;

/**
 * Those of `tasks` Move to trash is offered for: a finished download whose
 * files are there, and a finished list that made some, unless `within`, the
 * filters its row shows by, hides what finished of it.
 */
export const withFiles = (tasks: ReadonlyArray<Task>, within: object = {}): ReadonlyArray<Task> =>
  tasks.filter(
    (t) =>
      (isRowOfFiles(t) && leavesFinished(within)) ||
      (t.summary?.list === undefined && t.state._tag === "done" && t.result?.state === "present"),
  );

/** The removal of these results, as the core offers it on each. */
const removal = (batch: ReadonlyArray<unknown>) =>
  ({
    code: "remove",
    message: "",
    confirm: true,
    call: { _tag: "remove", batch },
  }) as unknown as Action;

/** How many files the question names; the rest are counted. */
const SHOWN = 8;

/** The files a yes deletes for good, each with why the trash won't take it: the first few by name. */
export function FilesForGood({ files }: { files: ForGood["files"] }) {
  const x = useText();
  return files.length === 0 ? null : (
    <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto text-xs text-muted-foreground">
      {files.slice(0, SHOWN).map((f) => (
        <li key={f.path} className="[overflow-wrap:anywhere]">
          <CodedText kind="skip" c={{ code: "goes_for_good", message: f.path, params: { ...f } }} />
        </li>
      ))}
      {files.length > SHOWN ? (
        <li>{x.t("confirm.forGood.more", { count: files.length - SHOWN })}</li>
      ) : null}
    </ul>
  );
}

const batchOf = (results: ReadonlyArray<string>) =>
  results.map((id) => ({ ref: { _tag: "result", id } }));

type Asking =
  // `results`: none while a list's are still read, as a long one's take a moment; `forgets`: none
  // until the core said what goes for good with them.
  | {
      readonly _tag: "several";
      readonly results: ReadonlyArray<string> | undefined;
      readonly forgets?: Forgets;
    }
  | { readonly _tag: "for_good"; readonly report: WriteReport; readonly asked: ForGood };

/**
 * A screen's way to move downloads' files to the trash: `trash`, which asks
 * first, at once, before a long list's are counted, and the `dialog` to render, which asks that and
 * whether files no trash takes may go for good. Of a list it takes what
 * `within`, the filters its row shows by, leaves. It calls `after` once files
 * are on their way, as a selection's end does.
 */
export function useTrash(
  within: object = {},
  after: () => unknown = () => undefined,
): {
  trash: (tasks: ReadonlyArray<Task>) => void;
  dialog: ReactNode;
} {
  const x = useText();
  const s = useStore();
  const asksForgets = useAsksForgets();
  const [asking, setAsking] = useState<Asking>();
  // What it asked last, which the dialog keeps saying while it closes.
  const last = useRef<Asking>(undefined);
  if (asking !== undefined) last.current = asking;
  const said = asking ?? last.current;
  // The question whose files are being counted, which closing it gives up.
  const counting = useRef<object>(undefined);
  // What stays though the person wanted it gone is said, each file with why.
  const tell = (report: WriteReport) => {
    const left = skipsOf(report.results.flatMap((r) => r.skipped)).filter(
      (k) => k.code !== "not_found" && k.code !== "goes_for_good",
    );
    const missing = left.every((k) => k.code === "not_located");
    if (left.length > 0)
      s.toast({ key: missing ? "toast.someNotFound" : "toast.notTrashed", lines: left });
  };
  const settle = (report: WriteReport) => {
    const asked = forGoodOf(report);
    if (asked === undefined) return tell(report);
    setAsking({ _tag: "for_good", report, asked });
  };
  const sent = async (batch: ReadonlyArray<unknown>, before?: WriteReport) => {
    try {
      const report = await s.send(removal(batch));
      if (report === undefined) return;
      settle(before === undefined ? report : (afterForGood(before, report) as WriteReport));
    } catch (e) {
      s.toast(unsavedToast(unsavedBy(e)));
      // The first answer still says what stayed.
      if (before !== undefined) tell(before);
    }
  };
  const go = (results: ReadonlyArray<string>) => {
    after();
    return sent(batchOf(results));
  };
  const found = async (tasks: ReadonlyArray<Task>) => {
    const some = withFiles(tasks, within);
    const lists = some.filter(isRowOfFiles).map((t) => t.ref.id);
    let under: ReadonlyArray<string> = [];
    const mine = {};
    counting.current = mine;
    if (lists.length > 0) {
      setAsking({ _tag: "several", results: undefined });
      try {
        under = await s.resultsUnder(lists, within);
      } catch (e) {
        if (counting.current !== mine) return;
        setAsking(undefined);
        return s.toast(unsavedToast(unsavedBy(e)));
      }
      if (counting.current !== mine) return;
    }
    const own = some.flatMap((t) => (isRowOfFiles(t) ? [] : (t.result?.ref.id ?? [])));
    // An open list's downloads may be picked beside its row: each goes once.
    const results = [...new Set([...own, ...under])];
    if (results.length === 0) {
      setAsking(undefined);
      return s.toast({ key: "toast.noFiles" });
    }
    setAsking({ _tag: "several", results });
    const forgets = await asksForgets(removal(batchOf(results)));
    if (counting.current === mine) setAsking(forgets && { _tag: "several", results, forgets });
  };
  const trash = (tasks: ReadonlyArray<Task>) => void found(tasks);
  const close = () => {
    counting.current = undefined;
    setAsking(undefined);
    if (asking?._tag === "for_good") tell(asking.report);
  };
  const yes = () => {
    counting.current = undefined;
    setAsking(undefined);
    if (asking?._tag === "several") void go(asking.results ?? []);
    else if (asking) void sent(asking.asked.payload.batch, asking.report);
  };
  const files = said?._tag === "for_good" ? said.asked.files : [];
  const readable = useReadable(asking?._tag === "for_good" ? asking : undefined);
  const uncounted = said?._tag === "several" && said.results === undefined;
  const untold = said?._tag === "several" && said.forgets === undefined;
  // Said of several until it is known.
  const count = said?._tag === "several" ? (said.results?.length ?? 2) : files.length;
  const moved =
    said?._tag === "for_good"
      ? said.report.results.filter((r) => r.outcome === "removed").length
      : 0;
  const words = said?._tag === "for_good" ? "forGood" : "trash";
  const goes = said?._tag === "for_good" ? said.asked.forgets : said?.forgets;
  const dialog = (
    <Dialog open={asking !== undefined} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {uncounted ? x.t("confirm.trash.counting") : x.t(`confirm.${words}.title`, { count })}
            {untold ? <Spinner className="shrink-0 text-muted-foreground" /> : null}
          </DialogTitle>
          <DialogDescription>
            {moved > 0 ? (
              <span className="block">{x.t("confirm.forGood.moved", { count: moved })}</span>
            ) : null}
            {x.t(`confirm.${words}.body`, { count })}
            {goes ? <ForgetsLine of={goes} /> : null}
          </DialogDescription>
        </DialogHeader>
        <FilesForGood files={files} />
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {x.t("confirm.keep", { count })}
          </Button>
          <Button variant="destructive" disabled={untold || !readable} onClick={yes}>
            {x.action(
              said?._tag === "for_good"
                ? ({ code: "delete_for_good", message: "Delete for good" } as Action)
                : trashAction,
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { trash, dialog };
}

/** Move to trash as an action, for its words: the core offers it on each result. */
export const trashAction = removal([{ ref: { _tag: "result", id: "" } }]);

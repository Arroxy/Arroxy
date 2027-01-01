// Saving to the person's notes: a line from its menu, an AI's answer from under it, or the whole text from
// Export.  The first time it asks for the folder; then a press saves, and the
// button says so for a moment.  Nothing marks in Arroxy what was saved.
import { useEffect, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, ChevronDown, FolderOpen } from "lucide-react";
import { PathEnd } from "@/components/coded";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { ComingHere } from "@/screens/coming/ComingHere";
import { shared } from "@/lib/shared";
import { type AiAnswer, useStore, useStoreNow } from "@/store";
import { usePick } from "@/view/pick";
import { type Unsaved, unsavedBy, unsavedIn, unsavedToast, useUnsavedText } from "@/view/refused";
import { unbracketed } from "../ask/Words";
import type { Line } from "../room/player";
import { type Kept, type Spot, useRoom } from "../room/room";

/** The apps notes go to, by their own names. */
const APP = "Obsidian";
/** How long the button says it is saved. */
const SAID_MS = 3500;

/** A transcript as a write names it. */
type Which = Pick<Kept, "source" | "language">;
const whichOf = ({ source, language }: Kept): Which => ({
  source,
  ...(language === undefined ? {} : { language }),
});
/** What is saved: a line of a transcript, an AI's answer, or a whole text, with its translation into a language `under` it. */
type What =
  | { readonly line: Line; readonly of: Which }
  | { readonly answer: AiAnswer }
  | { readonly whole: Which; readonly under?: string };
/** What waits for the folder to be picked: kept here, since the menu or the window it was pressed in closes as the question opens. */
const waits = shared<{ readonly what: What; readonly no?: Unsaved } | undefined>(undefined);

/** Whether that is why nothing was saved: no folder is picked yet, or the one picked is gone. */
const isWhy = (why: Unsaved, is: "no_folder" | "folder_gone") =>
  "lines" in why &&
  why.lines.some(
    (l) =>
      l.code === "note_not_saved" &&
      (l.params as { readonly why?: string } | undefined)?.why === is,
  );

/** Saves `what` of the open text in its video's note: answers where, or why not. */
function useWrite() {
  const now = useStoreNow();
  const { file } = useRoom();
  return async (what: What): Promise<{ readonly path: string } | { readonly no: Unsaved }> => {
    const saveNote =
      "answer" in what
        ? { answer: what.answer.ref.id }
        : "whole" in what
          ? what
          : { lines: { transcript: what.of, from: what.line.at, to: what.line.end } };
    try {
      const r = await now().edit([{ ref: { ...file.of }, patch: { saveNote } } as never]);
      const no = unsavedIn(r);
      if (no !== undefined) return { no };
      const told = r.results.flatMap((k) => k.notices).find((n) => n.code === "note_saved");
      return { path: (told?.params as { readonly path?: string } | undefined)?.path ?? "" };
    } catch (e) {
      return { no: unsavedBy(e) };
    }
  };
}

/** The button, with the way to another app and to another folder beside it.  `done` closes what it stands in, as it asks for the folder. */
function Save({ what, look, done }: { what: What; look: "ghost" | "outline"; done: () => void }) {
  const x = useText();
  const s = useStore();
  const now = useStoreNow();
  const write = useWrite();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const key = "answer" in what ? what.answer.ref.id : JSON.stringify(what);
  useEffect(() => setSaved(false), [key]);
  useEffect(() => {
    if (!saved) return;
    const id = setTimeout(() => setSaved(false), SAID_MS);
    return () => clearTimeout(id);
  }, [saved]);
  const ask = (no?: Unsaved) => {
    waits.set(no === undefined ? { what } : { what, no });
    done();
  };
  const press = async () => {
    const r = await write(what);
    if ("path" in r) setSaved(true);
    else if (isWhy(r.no, "no_folder")) ask();
    else if (isWhy(r.no, "folder_gone")) ask(r.no);
    else now().toast(unsavedToast(r.no));
  };
  const folder = folderOf(s);
  const label = (app: string) => x.t("text.note.save", { app });
  const row = "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-start text-sm";
  return (
    <span className="flex items-center gap-px">
      <WorkingButton
        size="sm"
        variant={look}
        className="rounded-e-none"
        icon={saved ? <BookmarkCheck aria-hidden /> : <Bookmark aria-hidden />}
        press={saved ? async () => {} : press}
      >
        <span aria-live="polite">{saved ? x.t("text.note.saved", { app: APP }) : label(APP)}</span>
      </WorkingButton>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              size="sm"
              variant={look}
              className="w-6 rounded-s-none px-0"
              aria-label={x.t("text.note.other")}
            />
          }
        >
          <ChevronDown aria-hidden />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 gap-0.5 p-1.5">
          {(["Anki", "SiYuan"] as const).map((app) => (
            <ComingHere key={app} id="noteApps" inside className="flex">
              <span className={cn(row, "text-muted-foreground")}>{label(app)}</span>
            </ComingHere>
          ))}
          <Button
            variant="ghost"
            size="block"
            className={cn(row, "font-normal [&>svg]:size-4")}
            onClick={() => {
              setOpen(false);
              ask();
            }}
          >
            <FolderOpen aria-hidden />
            {x.t(folder === undefined ? "text.note.pick" : "text.note.change")}
          </Button>
        </PopoverContent>
      </Popover>
    </span>
  );
}

const settingOf = (s: ReturnType<typeof useStore>) =>
  s.settings.find((r) => r.ref.key === "notes_folder");
const folderOf = (s: ReturnType<typeof useStore>) =>
  (settingOf(s)?.spec as { readonly value?: string } | undefined)?.value;

/** Asks which folder notes go to, and shows what will stand in the note: once in an open text. */
export function NotesFolder() {
  const q = waits.use();
  useEffect(() => () => waits.set(undefined), []);
  return q === undefined ? null : (
    <Where what={q.what} why={q.no} done={() => waits.set(undefined)} />
  );
}
/** `why`: why nothing was saved so far, where that is to be told. */
function Where({ what, why, done }: { what: What; why: Unsaved | undefined; done: () => void }) {
  const x = useText();
  const s = useStore();
  const now = useStoreNow();
  const pick = usePick();
  const write = useWrite();
  const { file, lines } = useRoom();
  const said = useUnsavedText();
  const [no, setNo] = useState(why);
  const folder = folderOf(s);
  const ok = useRef<HTMLButtonElement>(null);
  // A typed path is asked for in a window of its own, a press in which is none outside this one.
  const picking = useRef(false);
  const choose = async () => {
    picking.current = true;
    const used = await pick("folder", x.t("text.note.here"), {
      ...(folder === undefined ? {} : { at: folder }),
      use: async (value) => {
        const ref = { _tag: "setting", key: "notes_folder" };
        const unsaved = unsavedIn(await now().edit([{ ref, patch: { value } } as never]));
        return unsaved === undefined ? { done: value } : { unsaved };
      },
    });
    picking.current = false;
    if (used === undefined) return;
    setNo("unsaved" in used ? used.unsaved : undefined);
    if ("done" in used) ok.current?.focus();
  };
  const save = async () => {
    const r = await write(what);
    if ("no" in r) return setNo(r.no);
    done();
    now().toast({
      key: "text.note.saved",
      values: { app: APP },
      actions: [{ code: "show_folder", message: "", params: { path: r.path } }],
    });
  };
  return (
    <Dialog open onOpenChange={(on) => (on || picking.current ? undefined : done())}>
      <DialogContent
        // The keyboard goes on from the text.
        finalFocus={() => document.querySelector<HTMLElement>('[data-line][tabindex="0"]')}
      >
        <DialogHeader>
          <DialogTitle>{x.t("text.note.save", { app: APP })}</DialogTitle>
          <DialogDescription>{x.t("text.note.how")}</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span className="shrink-0 font-medium">{x.t("text.note.folder")}</span>
          <span className="flex min-w-0 items-center gap-2">
            {folder === undefined ? null : <PathEnd path={folder} className="text-xs" />}
            <Button
              size="sm"
              variant={folder === undefined ? "default" : "outline"}
              onClick={() => void choose()}
            >
              <FolderOpen aria-hidden />
              {x.t(folder === undefined ? "text.note.pick" : "text.note.change")}
            </Button>
          </span>
        </div>
        <div className="flex max-h-60 min-w-0 flex-col gap-3 overflow-y-auto rounded-lg border bg-muted/40 p-4 leading-6">
          <p className="text-base font-semibold">
            <bdi>{file.title}</bdi>
          </p>
          {"answer" in what ? (
            <>
              {what.answer.kind === "summary" ? null : (
                <p dir="auto" className="font-medium">
                  {what.answer.question}
                </p>
              )}
              <p dir="auto" className="whitespace-pre-wrap">
                {unbracketed(what.answer.text, lines, x.moment)}
              </p>
            </>
          ) : "whole" in what ? (
            <p className="text-muted-foreground">
              {x.t(what.under === undefined ? "text.note.whole" : "text.note.both")}
            </p>
          ) : (
            <blockquote className="border-s-2 border-primary ps-3">
              <p dir="auto">
                {what.line.text}{" "}
                <span className="text-xs text-primary tabular-nums">{x.moment(what.line.at)}</span>
              </p>
            </blockquote>
          )}
        </div>
        {no === undefined ? null : (
          <p role="alert" className="text-sm text-destructive">
            {said(no)}
          </p>
        )}
        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={done}>
            {x.t("common.cancel")}
          </Button>
          <WorkingButton
            ref={ok}
            size="sm"
            icon={<Bookmark aria-hidden />}
            disabled={folder === undefined}
            press={save}
          >
            {x.t("text.note.ok")}
          </WorkingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** In the menu on a word or a line, which `done` closes: saves its line. */
export function SaveNote({ spot, done }: { spot: Spot; done: () => void }) {
  const { lines, shown } = useRoom();
  const line = lines[spot.line];
  return line === undefined ? null : (
    <Save what={{ line, of: whichOf(shown) }} look="ghost" done={done} />
  );
}
/** Under an AI's answer: saves it. */
export const SaveAnswer = ({ of }: { of: AiAnswer }) => (
  <Save what={{ answer: of }} look="ghost" done={() => {}} />
);
/** In Export, which `done` closes: saves all of `text`, with its translation into the language `under` it. */
export const SaveWhole = ({
  text,
  under,
  done,
}: {
  text: Kept;
  under: string | undefined;
  done: () => void;
}) => (
  <Save
    what={{ whole: whichOf(text), ...(under === undefined ? {} : { under }) }}
    look="outline"
    done={done}
  />
);

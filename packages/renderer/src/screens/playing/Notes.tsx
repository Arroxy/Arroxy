// The person's own notes on the moments of a video.  One is written in a small
// field under the video, which waits meanwhile, or on the picture where nothing
// of the page is under it, as in full screen; it is saved in the note Arroxy
// keeps for the video in the person's folder (core, notes.ts), which is the only
// home it has: the list and the dots are read from that file.
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Image, NotebookPen, PencilLine } from "lucide-react";
import { Hinted } from "@/components/hint";
import { usePicture } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WorkingButton } from "@/components/working-button";
import { useCommand } from "@/commands/dispatch";
import { useText } from "@/i18n";
import { focusFromNowhere } from "@/lib/focus";
import { shared } from "@/lib/shared";
import { cn } from "@/lib/utils";
import { useIsFull } from "@/screens/transcripts/room/full";
import { left } from "@/screens/transcripts/room/keys";
import { fillsPage } from "@/screens/transcripts/room/places";
import { type Playing, playingNow, usePlayingNow } from "@/screens/transcripts/room/playing";
import {
  type FileOwner,
  type ItemNotes,
  type LibraryItem,
  useNotesOf,
  useStore,
  useStoreNow,
} from "@/store";
import { useAct } from "@/view/action";
import { usePick } from "@/view/pick";
import { type Unsaved, unsaved, unsavedIn, useUnsavedText } from "@/view/refused";

/** A note being written.  It is kept until it is saved or left, whatever the person looks at or plays meanwhile. */
interface Draft {
  readonly of: FileOwner;
  /** In ms, to the second a note says. */
  readonly at: number;
  /** Whether there is a picture to save with it. */
  readonly pictured: boolean;
  /** What it was begun on, which waits for it. */
  readonly on: Playing;
  /** That played as it was begun, and goes on once it is saved or left. */
  readonly played: boolean;
  /** What is typed so far, which the field, wherever it stands next, goes on from. */
  text: string;
  picture: boolean;
  /** The person went on without saving or dropping it: its field is gone until they ask for a note again. */
  readonly aside?: true;
}
// By the file's name, as a player's (playing.ts).
const drafts = shared<ReadonlyMap<string, Draft>>(new Map());
const keep = (name: string, now: Draft | undefined) => {
  const all = new Map(drafts.get());
  if (now === undefined) all.delete(name);
  else all.set(name, now);
  drafts.set(all);
};
/** The note whose field shows. */
const written = (d: Draft | undefined) => (d?.aside ? undefined : d);
// The one whose field takes the focus: as it is begun, and as it moves while it has it.
const focused = shared<string | undefined>(undefined);
// How many notes were saved in this window, by which their lists read them again.
const saved = shared(0);
// The files whose page has room for the field under the video.
const roomFor = shared<ReadonlyArray<string>>([]);

/** Begins a note on the moment shown; one begun on the file and not saved goes on, by its own moment. */
export const startNote = (playing: Playing) => {
  const { player, name, file } = playing;
  const was = drafts.get().get(name);
  if (was === undefined || was.on !== playing || was.aside) {
    const { playing: played, pictured } = player.state();
    if (played) player.toggle();
    playing.held.set(true);
    const at = was?.at ?? Math.floor(player.at() / 1000) * 1000;
    keep(name, {
      of: file.of,
      at,
      pictured,
      on: playing,
      played,
      text: was?.text ?? "",
      picture: was?.picture ?? true,
    });
  }
  focused.set(name);
};
const endNote = (name: string) => {
  const was = drafts.get().get(name);
  keep(name, undefined);
  if (was !== undefined) goesOn(was);
};
/** Goes on without the note, which the next one asked for on the file begins with; one of no words is dropped. */
const setAside = (name: string) => {
  const was = drafts.get().get(name);
  if (was === undefined || was.text.trim() === "") return endNote(name);
  keep(name, { ...was, aside: true });
  goesOn(was);
};
const goesOn = (was: Draft) => {
  was.on.held.set(false);
  if (was.played && playingNow() === was.on && !was.on.player.state().playing)
    was.on.player.toggle();
};

/** The key that begins a note on what plays, wherever its picture shows. */
export function NoteKey({ playing }: { playing: Playing }) {
  useCommand("play.note", () => startNote(playing), {
    enabled: () =>
      playingNow() === playing &&
      playing.player.state().stage === "ready" &&
      left("letter") &&
      // Nowhere, as in the bar of a sound alone, there is no place for the field.
      playing.player.video.offsetParent !== null,
  });
  return null;
}

/** Where the field stands: on the picture, in `full` screen, where that fills the page or where the page has no room for it. */
export function NoteOnPicture({ full }: { full: boolean }) {
  const { playing } = usePlayingNow();
  const now = written(drafts.use().get(playing?.name ?? ""));
  const room = roomFor.use();
  const under = fillsPage.use();
  if (playing === undefined || now === undefined) return null;
  // On a small picture it covers the controls, and scrolls where it is taller.
  return full || under || !room.includes(playing.name) ? (
    <Field
      key={now.at}
      name={playing.name}
      now={now}
      className="absolute inset-x-3 bottom-20 z-20 mx-auto max-h-[calc(100%-6rem)] max-w-2xl bg-background @max-md/video:inset-x-2 @max-md/video:bottom-2 @max-md/video:max-h-[calc(100%-3rem)]"
    />
  ) : null;
}

function Field({ name, now, className }: { name: string; now: Draft; className?: string }) {
  const x = useText();
  const s = useStore();
  const store = useStoreNow();
  const pick = usePick();
  const said = useUnsavedText();
  const [text, setText] = useState(now.text);
  const [picture, setPicture] = useState(now.picture);
  const [no, setNo] = useState<Unsaved>();
  const [saves, setSaves] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const takes = focused.use() === name;
  // The focus goes back where it was, such as to the player, whose keys go on.
  const was = useRef<Element>(null);
  useEffect(() => {
    if (!takes) return;
    focused.set(undefined);
    if (document.activeElement !== box.current) was.current = document.activeElement;
    box.current?.focus();
  }, [takes]);
  useLayoutEffect(() => {
    const el = box.current;
    return () => {
      // Elsewhere on the page it goes on, with the focus if it had it.
      if (written(drafts.get().get(name)) !== undefined) {
        if (document.activeElement === el) focused.set(name);
      } else focusFromNowhere(() => (was.current instanceof HTMLElement ? was.current : null));
    };
  }, [name]);
  const { of, pictured } = now;
  const folder = (
    s.settings.find((r) => r.ref.key === "notes_folder")?.spec as
      | { readonly value?: string }
      | undefined
  )?.value;
  const choose = async (): Promise<string | undefined> => {
    const used = await pick("folder", x.t("text.note.here"), {
      use: async (value) => {
        const ref = { _tag: "setting", key: "notes_folder" };
        const wont = unsavedIn(await store().edit([{ ref, patch: { value } } as never]));
        return wont === undefined ? { done: value } : { unsaved: wont };
      },
    });
    if (used === undefined) return undefined;
    setNo("unsaved" in used ? used.unsaved : undefined);
    return "done" in used ? used.done : undefined;
  };
  const save = async () => {
    if (text.trim() === "" || saves) return;
    setSaves(true);
    try {
      if (folder === undefined && (await choose()) === undefined) return;
      const saveNote = { at: now.at, text, ...(picture && pictured ? { picture: true } : {}) };
      const write = () => unsaved(store().edit([{ ref: { ...of }, patch: { saveNote } } as never]));
      let wont = await write();
      // Its folder was moved or deleted since: another is asked for.
      if (wont !== undefined && folderGone(wont)) {
        setNo(wont);
        if ((await choose()) === undefined) return;
        wont = await write();
      }
      if (wont !== undefined) return setNo(wont);
      saved.set(saved.get() + 1);
      endNote(name);
    } finally {
      setSaves(false);
    }
  };
  const leaves = () => saves || setAside(name);
  // None of its keys are the player's or the page's.
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") leaves();
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void save();
  };
  const time = x.moment(now.at);
  return (
    <div
      className={cn("flex gap-3 rounded-lg border p-3 text-foreground", className)}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), leaves())}
    >
      <span className="pt-0.5 text-xs text-primary tabular-nums">{time}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Textarea
          ref={box}
          rows={2}
          readOnly={saves}
          value={text}
          aria-label={x.t("playing.noteAt", { time })}
          placeholder={x.t("playing.notePlaceholder")}
          className="min-h-0 resize-none border-0 bg-transparent p-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(e) => {
            now.text = e.target.value;
            setText(now.text);
          }}
          onKeyDown={keys}
        />
        {folder === undefined ? (
          <p className="text-xs text-muted-foreground">{x.t("playing.noteFolder")}</p>
        ) : null}
        {no === undefined ? null : (
          <p role="alert" className="text-sm text-destructive">
            {said(no)}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {pictured ? (
            <Label row className="me-auto text-xs">
              <Checkbox
                checked={picture}
                onCheckedChange={(on) => {
                  now.picture = on === true;
                  setPicture(now.picture);
                }}
              />
              {x.t("playing.noteWithPicture")}
            </Label>
          ) : null}
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" disabled={saves} onClick={() => endNote(name)}>
              {x.t("common.cancel")}
            </Button>
            <WorkingButton size="sm" disabled={text.trim() === ""} press={save}>
              {x.t("playing.noteSave")}
            </WorkingButton>
          </div>
        </div>
      </div>
    </div>
  );
}

const folderGone = (no: Unsaved) =>
  "lines" in no &&
  no.lines.some(
    (l) =>
      l.code === "note_not_saved" &&
      ["folder_gone", "no_folder"].includes(
        String((l.params as { readonly why?: string } | undefined)?.why),
      ),
  );

/** Under the video in the details of `item`, whose file that plays is `name`: the field, and the notes there are. */
export function Notes({ item, name }: { item: LibraryItem; name: string }) {
  const x = useText();
  const act = useAct();
  const now = written(drafts.use().get(name));
  const notes = useNotesOf(item.ref, saved.use());
  useEffect(() => {
    roomFor.set([...roomFor.get(), name]);
    return () => {
      const rest = [...roomFor.get()];
      rest.splice(rest.indexOf(name), 1);
      roomFor.set(rest);
    };
  }, [name]);
  // A picture over the page has the field on it.
  const [large, full] = [fillsPage.use(), useIsFull()];
  const writes = now !== undefined && !large && !full;
  const open = notes?.actions.find((a) => a.code === "open_note");
  if (!writes && !notes?.all.length) return null;
  return (
    <section aria-label={x.t("playing.notes")} className="flex flex-col gap-1">
      {writes ? <Field key={now.at} name={name} now={now} className="mb-2" /> : null}
      {notes?.all.length ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs text-muted-foreground">{x.t("playing.notes")}</h3>
            {open === undefined ? null : (
              <Button size="sm" variant="ghost" onClick={() => void act(open)}>
                <NotebookPen aria-hidden />
                {x.t("playing.notesOpen")}
              </Button>
            )}
          </div>
          <ul className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-lg border">
            {notes.all.map((m, n) => (
              <Moment key={`${m.at} ${n}`} item={item} m={m} name={name} />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function Moment({
  item,
  m,
  name,
}: {
  item: LibraryItem;
  m: ItemNotes["all"][number];
  name: string;
}) {
  const x = useText();
  const { playing } = usePlayingNow();
  const time = x.moment(m.at);
  const goes = playing?.name === name;
  const { site, id } = item.ref;
  const picture = usePicture(m.picture ? { site, id, note: m.at } : undefined);
  return (
    <li className="flex items-start gap-3 px-3 py-2 text-sm">
      <Button
        size="xs"
        variant="ghost"
        className="-ms-2 text-primary tabular-nums"
        aria-label={x.t("playing.noteGoTo", { time })}
        disabled={!goes}
        onClick={() => playing?.player.seek(m.at)}
      >
        {time}
      </Button>
      <div
        className={cn(
          "min-w-0 flex-1 pt-0.5",
          m.said && "border-s-2 border-primary ps-2 text-muted-foreground",
        )}
      >
        <p dir="auto" className="break-words whitespace-pre-wrap">
          {m.text}
        </p>
      </div>
      {m.picture === undefined ? null : picture === undefined ? (
        <Image aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <img src={picture} alt="" className="aspect-video w-20 shrink-0 rounded object-cover" />
      )}
    </li>
  );
}

/** On the place line of what plays: a dot for each note, which leads to its moment. */
export function NoteDots({
  item,
  length,
}: {
  item: { readonly site: string; readonly id: string };
  /** Of the video, in ms. */
  length: number;
}) {
  const x = useText();
  const { playing } = usePlayingNow();
  const notes = useNotesOf(item, saved.use());
  return length <= 0
    ? null
    : notes?.all
        .filter((m) => m.at <= length)
        .map((m, n) => (
          <Hinted
            key={`${m.at} ${n}`}
            hint={`${x.moment(m.at)} ${m.text}`}
            render={
              <Button
                variant="ghost"
                // The list has the same moments for the keyboard.
                tabIndex={-1}
                aria-hidden
                className="group/dot absolute top-1/2 z-10 h-6 w-2 -translate-x-1/2 -translate-y-1/2 border-0 bg-transparent p-0 hover:bg-transparent active:not-aria-[haspopup]:-translate-y-1/2 rtl:translate-x-1/2 dark:hover:bg-transparent"
                style={{ insetInlineStart: `${(m.at / length) * 100}%` }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => playing?.player.seek(m.at)}
              />
            }
          >
            <span className="size-2 shrink-0 rounded-full bg-amber-300 ring-2 ring-black/40 group-hover/dot:bg-amber-200" />
          </Hinted>
        ));
}

/** The pencil of the button that begins a note. */
export const NoteSign = PencilLine;

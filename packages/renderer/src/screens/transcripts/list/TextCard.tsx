// One video or sound on Transcripts: what it is, how what it says begins or,
// for a search, the places that say it, and a menu of its file.
import { cloneElement, memo, useState } from "react";
import { Check, ChevronDown, FileAudio, FileVideo, ListX, MoreHorizontal } from "lucide-react";
import { formatDay } from "@arroxy/client/format";
import { lengthText } from "@arroxy/client/length";
import { matchPieces } from "@arroxy/client/matches";
import { ActionIcon } from "@/components/action-icon";
import { usePicture } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  type Action,
  type FileOwner,
  type LibraryItem,
  type Result,
  useClock,
  useStoreNow,
} from "@/store";
import { oneOf, useAct, useActionText } from "@/view/action";
import { windowName } from "@/view/language";
import { makerOf } from "@/view/libraryEntries";
import type { Moment } from "@/view/nav";
import { librarySite } from "@/view/ownFolders";
import { useNoteRead } from "@/view/readLast";
import { sameRead } from "@/view/sameRow";
import { isMaking } from "../make/OneText";
import { CardState, MakeItem } from "../speech/places";

/** A file of a thing: a download's, or, by its id, one of the person's own. */
export type FileOf = { readonly result: Result } | { readonly own: string };
export type Open = (item: LibraryItem, file: FileOf, moment?: Moment) => void;

const folderOf = (path: string): string | undefined => path.split(/[\\/]/).at(-2) || undefined;
const has = (f: Pick<Result, "transcripts">) => (f.transcripts ?? []).length > 0;

/** The file of a thing whose text opens: a whole before a clip of it; with none that says anything, one that could get a transcript. */
export const textFile = (item: LibraryItem, results: ReadonlyArray<Result>): FileOf | undefined => {
  const own = item.found ?? [];
  const speaking =
    results.find((r) => has(r) && !r.partCopy) ??
    own.find(has) ??
    results.find(has) ??
    results.find((r) => r.kind === "video" || r.kind === "audio") ??
    own[0] ??
    results[0];
  return speaking === undefined
    ? undefined
    : "item" in speaking
      ? { result: speaking }
      : { own: speaking.ref.id };
};

/** Where a name has the words searched. */
const inName = (name: string, words: string) => {
  const at = name.toLowerCase().indexOf(words.toLowerCase());
  return at < 0 ? [] : [{ from: at, to: at + words.length }];
};

export const TextCard = memo(function TextCard({
  item,
  results,
  words,
  shown,
  open,
  takeOff,
  inList,
}: {
  item: LibraryItem;
  /** Its downloads, newest first. */
  results: ReadonlyArray<Result>;
  /** What was searched; none in the lists. */
  words: string | undefined;
  shown: boolean;
  open: Open;
  /** Takes a file the person opened off the page. */
  takeOff: (a: Action) => void;
  /** A row of its playlist's page: its number there, a larger picture, and where its text comes from. */
  inList: boolean;
}) {
  const x = useText();
  const clock = useClock();
  const siteOf = librarySite(x);
  const own = item.found ?? [];
  const kept = [...results, ...own].flatMap((f) => f.transcripts ?? []);
  const languages = [
    ...new Set(kept.flatMap((t) => (t.language ? [windowName(t.language, x.lang)] : []))),
  ];
  const getting = results.some((r) => r.transcriptGetting !== undefined && !isMaking(r));
  const checked = results.find((r) => r.transcriptChecked !== undefined)?.transcriptChecked;
  const fileOf = (s: {
    readonly result?: { readonly id: string };
    readonly found?: { readonly id: string };
  }): FileOf | undefined => {
    if (s.found !== undefined) return { own: s.found.id };
    const result = results.find((r) => r.ref.id === s.result?.id);
    return result && { result };
  };
  // The file that says the words most often stands for the others, which mostly say the same.
  const said = item.said?.find((s) => s.hits !== undefined);
  const hits = said?.hits;
  const describing = item.said?.find((s) => s.described !== undefined);
  const saying = said && fileOf(said);
  // Of those read last, the file whose text that was.
  const last = item.read;
  const lastOf = last?.of as FileOwner | undefined;
  const lastFile =
    lastOf && fileOf(lastOf._tag === "result" ? { result: lastOf } : { found: lastOf });
  const file = lastFile ?? saying ?? textFile(item, results);
  const which = hits?.transcript;
  const moment = (at?: number): Moment => ({
    ...(at === undefined ? {} : { at }),
    words: words ?? "",
    ...(which === undefined ? {} : { transcript: which }),
  });
  const made = item.library?.newest ?? results[0]?.made ?? own[0]?.opened;
  const length = item.library?.length ?? kept[0]?.duration;
  // Where all of its files are away, the first says how; of those read last, the one that was read.
  const files = [...results, ...own];
  const lastRead = files.find((f) => f.ref.id === lastOf?.id);
  const away =
    lastRead !== undefined
      ? lastRead.state
      : files.some((f) => f.state === "present")
        ? undefined
        : files[0]?.state;
  const preview =
    item.begins ??
    (kept.length > 0 || checked === undefined
      ? undefined
      : x.t(`details.transcript.why.${checked.reason}`, {
          defaultValue: x.t("details.transcript.unchecked"),
        }));
  // One of the person's own files is known by its folder.
  const alone = results.length === 0 ? own[0] : undefined;
  const press = () => file && open(item, file);
  const stopped =
    last?.leftAt === undefined || last.length === undefined
      ? undefined
      : x.t("transcripts.last.stopped", {
          at: x.length(last.leftAt),
          length: x.length(last.length),
        });
  return (
    <article
      aria-label={item.message}
      className={cn(
        "relative flex min-w-0 flex-1 flex-col gap-1 rounded-xl border bg-card p-2 transition-colors hover:border-primary/60",
        shown && "border-primary/40 bg-accent",
      )}
    >
      <Button
        variant="ghost"
        size="block"
        className="flex min-w-0 flex-col items-stretch gap-2 rounded-lg p-2 hover:bg-transparent dark:hover:bg-transparent"
        onClick={press}
      >
        <span className="flex min-w-0 items-center gap-3 pe-7">
          {inList ? (
            <span className="min-w-5 text-center text-xs font-normal text-muted-foreground tabular-nums">
              {item.number === undefined ? null : x.number(item.number)}
            </span>
          ) : null}
          <Picture item={item.ref} own={alone?.kind} large={inList} />
          <span className="min-w-0 flex-1">
            <span dir="auto" className="block truncate text-sm font-semibold">
              {/* One found by its name alone says so there. */}
              {words && hits === undefined && describing === undefined
                ? matchPieces(item.message, inName(item.message, words)).map((p, i) =>
                    p.hit ? <mark key={i}>{p.text}</mark> : p.text,
                  )
                : item.message}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {away === "not_found" || away === "offline" ? (
                <span className="text-warning">{x.t(`transcripts.away.${away}`)}</span>
              ) : (
                (stopped ??
                x.joined([
                  inList
                    ? undefined
                    : (makerOf(item) ??
                      (alone === undefined ? siteOf(item.ref.site) : folderOf(alone.path))),
                  length === undefined ? undefined : x.length(length),
                  made && formatDay(x.lang, made, clock),
                  ...(languages.length > 1 ? [languages.join(", ")] : []),
                ]))
              )}
            </span>
            {inList ? <Beginning kept={kept} begins={preview} /> : null}
          </span>
          {getting ? <Spinner aria-label={x.t("details.transcript.getting")} /> : null}
        </span>
        {inList || hits !== undefined || preview === undefined ? null : (
          <span
            dir="auto"
            className="line-clamp-3 text-sm leading-relaxed font-normal whitespace-normal text-muted-foreground"
          >
            {preview}
          </span>
        )}
      </Button>
      <CardState item={item} />
      {file === undefined ? null : (
        <Menu
          item={item}
          file={file}
          label={x.t("queue.moreFor", { title: item.message })}
          takeOff={takeOff}
        />
      )}
      {hits === undefined || saying === undefined ? null : (
        <ul className="flex flex-col" aria-label={x.t("transcripts.places")}>
          {hits.top.map((h) => (
            <li key={h.at}>
              <Button
                variant="ghost"
                size="block"
                className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1"
                onClick={() => open(item, saying, moment(h.at))}
              >
                <span className="shrink-0 text-xs text-primary tabular-nums">
                  {lengthText(Math.floor(h.at / 1000) * 1000)}
                </span>
                <Marked text={h.text} matches={h.matches} />
              </Button>
            </li>
          ))}
          {hits.count > hits.top.length ? (
            <li>
              <Button size="xs" variant="ghost" onClick={() => open(item, saying, moment())}>
                {x.t("transcripts.morePlaces", { count: hits.count - hits.top.length })}
              </Button>
            </li>
          ) : null}
        </ul>
      )}
      {describing?.result === undefined ? null : (
        <Description of={describing.result.id} said={describing.described!} />
      )}
    </article>
  );
}, sameRead);

type MenuOf = {
  readonly item: LibraryItem;
  readonly file: FileOf;
  /** The button's name, by the card's words: one reading of them for the two. */
  readonly label: string;
  readonly takeOff: (a: Action) => void;
};

/** Its ⋯ button, which has a menu only from its first press on: hundreds scroll by, and few are opened. */
function Menu(of: MenuOf) {
  const [asked, setAsked] = useState(false);
  const button = (
    <Button
      size="icon-sm"
      variant="ghost"
      className="absolute end-2 top-3 text-muted-foreground"
      aria-label={of.label}
    />
  );
  return asked ? (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger render={button}>
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-48">
        <Items {...of} />
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    cloneElement(
      button,
      { "aria-haspopup": "menu", "aria-expanded": false, onClick: () => setAsked(true) },
      <MoreHorizontal aria-hidden />,
    )
  );
}

/** What the core offers on its file, and the place for making a transcript. */
function Items({ item, file, takeOff }: MenuOf) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const of: FileOwner =
    "own" in file
      ? { _tag: "found_file", id: file.own }
      : { _tag: "result", id: file.result.ref.id };
  const offered = (
    "own" in file
      ? [...(item.found?.find((f) => f.ref.id === file.own)?.actions ?? []), ...item.actions]
      : file.result.actions
  ) as ReadonlyArray<Action>;
  // A thing's own actions name the file they are for.
  const by = (code: string) =>
    offered.find(
      (a) => a.code === code && a.unavailable === undefined && (oneOf(a) ?? of.id) === of.id,
    );
  const off = by("take_out_file");
  const noteRead = useNoteRead();
  const { read } = item;
  return (
    <>
      <MakeItem action={by("make_text") ?? by("text_from_sound")} />
      {["open_file", "open_with", "show_folder"]
        .flatMap((code) => by(code) ?? [])
        .map((a) => (
          <DropdownMenuItem key={a.code} onClick={() => void act(a)}>
            <ActionIcon code={a.code} />
            {label(a)}
          </DropdownMenuItem>
        ))}
      {off === undefined ? null : (
        <DropdownMenuItem onClick={() => takeOff(off)}>
          <ActionIcon code="remove" />
          {label(off)}
        </DropdownMenuItem>
      )}
      {read === undefined ? null : (
        <DropdownMenuItem onClick={() => noteRead(read.of as FileOwner, false)}>
          <ListX aria-hidden />
          {x.t("transcripts.last.remove")}
        </DropdownMenuItem>
      )}
    </>
  );
}

function Marked({
  text,
  matches,
}: {
  text: string;
  matches: NonNullable<Result["described"]>["matches"];
}) {
  return (
    <span dir="auto" className="min-w-0 flex-1 text-sm font-normal break-words whitespace-normal">
      {matchPieces(text, matches).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}
    </span>
  );
}

/** Where a video's description says the words, which opens to all of it. */
function Description({ of, said }: { of: string; said: NonNullable<Result["described"]> }) {
  const x = useText();
  const store = useStoreNow();
  const [whole, setWhole] = useState<string>();
  const [open, setOpen] = useState(false);
  const press = () => {
    setOpen(!open);
    if (whole === undefined)
      store()
        .getResult(of)
        .then(
          (now) => setWhole(now.description),
          () => {},
        );
  };
  return (
    <div>
      <Button
        variant="ghost"
        size="block"
        className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1"
        aria-expanded={open}
        onClick={press}
      >
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          {x.t("transcripts.description")}
          <ChevronDown aria-hidden className={cn("size-3", open && "rotate-180")} />
        </span>
        {open && whole !== undefined ? null : <Marked text={said.text} matches={said.matches} />}
      </Button>
      {open && whole !== undefined ? (
        <p dir="auto" className="px-2 pb-1 text-sm break-words whitespace-pre-wrap select-text">
          {whole}
        </p>
      ) : null}
    </div>
  );
}

/** In a playlist's row: how its text begins and where that comes from, or that it has none. */
function Beginning({
  kept,
  begins,
}: {
  kept: NonNullable<Result["transcripts"]>;
  begins: string | undefined;
}) {
  const x = useText();
  const now = kept.find((t) => t.current) ?? kept[0];
  return (
    <>
      {begins === undefined ? null : (
        <span dir="auto" className="block truncate text-xs font-normal text-muted-foreground">
          {begins}
        </span>
      )}
      <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
        {now === undefined ? (
          x.t("transcripts.set.noneYet")
        ) : (
          <>
            <Check aria-hidden className="size-3.5 shrink-0 text-success" />
            <span className="truncate">
              {x.t(`details.transcript.source.${now.source}`, {
                defaultValue: x.t("details.transcript.sourceOther"),
              })}
            </span>
          </>
        )}
      </span>
    </>
  );
}

function Picture({
  item,
  own,
  large = false,
}: {
  item: { readonly site: string; readonly id: string };
  /** Of a file of the person's own, which has no picture: what it is. */
  own: string | undefined;
  large?: boolean;
}) {
  const url = usePicture(item);
  const Icon = own === "audio" ? FileAudio : FileVideo;
  const hue = [...item.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground",
        large ? "h-9 w-16 sm:h-13.5 sm:w-24" : "h-9 w-16",
      )}
      {...(own === undefined
        ? {
            style: {
              background: `linear-gradient(135deg, oklch(0.62 0.11 ${hue}), oklch(0.4 0.08 ${hue + 40}))`,
            },
          }
        : {})}
      aria-hidden
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
        />
      ) : own === undefined ? null : (
        <Icon className="size-4" />
      )}
    </span>
  );
}

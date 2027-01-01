// Transcripts: a search through what every video and sound says, downloaded or
// the person's own, their names and their descriptions, what was read last, and the
// ways to something to read: the Library, which has the list of them all, and
// files of one's own.  A thing with several files stands once.  Which match,
// where, and in what order are the core's.
import { useCallback, useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useCommand } from "@/commands/dispatch";
import { KeepsFocus } from "@/components/keeps-focus";
import { column, Page } from "@/components/page";
import { useWidth } from "@/components/split";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSidebar } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import {
  type LibraryItem,
  type Result,
  useMatches,
  useOff,
  useOwnFolders,
  usePages,
} from "@/store";
import { useAct } from "@/view/action";
import { keyOf } from "@/view/itemKey";
import { everything, shownBy, useLibraryOn } from "@/view/libraryEntries";
import { type At, type Moment, useGo } from "@/view/nav";
import { noteShown } from "@/view/openText";
import { useReadMoves } from "@/view/readLast";
import { keepSearch, lastSearch, saying } from "@/view/transcriptSearch";
import { useTotal } from "../library/LibraryColumn";
import { useOnly } from "../library/parts";
import { useOpenFiles } from "./list/openFiles";
import { Start } from "./list/Start";
import { useTakeOff } from "./list/TakeOff";
import { useReadingOn, useSpeechOn } from "./make/words";
import { Beneath, Cards, type Found, textAt, theirs, useTextMoves } from "./list/Cards";
import type { FileOf } from "./list/TextCard";
import { TextRoom } from "./room/TextRoom";
import { SetPage } from "./set/SetPage";
import { Work } from "./speech/places";

const byMatch = { sort: "relevance", beside: theirs };
const byRead = { sort: "read", beside: theirs };
const readOnes = { _tag: "item", where: { read: true } };
/** How many of those read last stand here; the Library has the rest. */
const LAST = 6;
/** What the Library shows with a transcript. */
const withOne = { ...everything, said: "kept" } as const;

/** How long typing rests before the core is asked. */
const REST_MS = 250;

// The downloads of those without one, with what gets it for all of them.
const lackingDownloads = { _tag: "task", where: { transcript: false } };

/** The page; over it the page of the playlist `list`; and over either the text that is `open`.  Each leaves those under it as they were. */
export function TranscriptsScreen({
  shown,
  list,
  open,
  inLibrary,
}: {
  /** The thing whose transcript is open in the side pane. */
  shown: At["item"];
  list: At["list"];
  /** The text open here. */
  open: At | undefined;
  /** Where in the Library those were opened, if there. */
  inLibrary: At | undefined;
}) {
  const x = useText();
  const go = useGo();
  useEffect(
    () => noteShown(open ?? (list === undefined ? {} : { list, ...(inLibrary && { inLibrary }) })),
    [open, list, inLibrary],
  );
  const back = () => {
    // Closed, so the sidebar leads to the first page again, not back into it.
    noteShown({});
    if (inLibrary) go("library", inLibrary);
    else go("transcripts");
  };
  const under = x.t(inLibrary ? "nav.library" : "nav.transcripts");
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <Beneath covered={open !== undefined || list !== undefined}>
        <Texts shown={shown ?? open?.item} />
      </Beneath>
      {list !== undefined ? (
        <SetPage key={keyOf(list)} list={list} open={open} back={back} under={under} />
      ) : open === undefined ? null : (
        // The sidebar leads here too, so where the text is gone its own page comes, never the Library.
        <TextRoom at={open} back={back} gone={() => go("transcripts")} under={under} />
      )}
    </div>
  );
}

function Texts({ shown }: { shown: At["item"] }) {
  const x = useText();
  const go = useGo();
  const act = useAct();
  const reads = useReadingOn();
  // Whether Arroxy makes texts itself, of files of the person's own too.
  const makes = useSpeechOn();
  const opens = useOff()?.has("opened_files") === false;
  const library = useLibraryOn();
  const [typed, setTyped] = useState(lastSearch);
  const [words, setWords] = useState(() => lastSearch().trim());
  useEffect(() => {
    keepSearch(typed);
    const id = setTimeout(() => setWords(typed.trim()), REST_MS);
    return () => clearTimeout(id);
  }, [typed]);
  const field = useRef<HTMLInputElement>(null);
  useCommand("find", () => field.current?.focus());

  const folders = useOwnFolders();
  const texts = useTextMoves();
  const readMoves = useReadMoves();
  // How often files were taken off here, which no count of downloads tells.
  const [moves, setMoves] = useState(0);
  const finding = words !== "";
  const last = usePages<LibraryItem, Result>(
    reads ? readOnes : undefined,
    `${texts} ${moves} ${readMoves}`,
    byRead,
  );
  const found = usePages<LibraryItem, Result>(
    finding ? saying(words) : undefined,
    `${texts} ${moves}`,
    byMatch,
  );
  const count = useTotal(library ? shownBy(withOne) : undefined);
  const only = useOnly();
  const inLibrary = () => only(count === 0 ? {} : { said: "kept" });
  // Where Arroxy makes them, that asks each site for its captions first, so one button is enough.
  const getAll = useMatches(makes ? undefined : lackingDownloads)?.actions.find(
    (a) => a.code === "get_subtitles",
  );
  const open = useCallback(
    (item: LibraryItem, file: FileOf, moment?: Moment) =>
      go("transcripts", { ...textAt(item, file), ...(moment === undefined ? {} : { moment }) }),
    [go],
  );
  const files = useOpenFiles(opens, () => only({}));
  const { takeOff, dialog } = useTakeOff(() => setMoves((n) => n + 1));
  const searching =
    typed.trim() !== words || found === undefined || (found !== null && textOf(found.of) !== words);
  const small = useIsMobile();
  const { state, isMobile } = useSidebar();
  const [ref, width] = useWidth();
  // By the room a card's three lines want, larger text counted.
  const across = width >= 52 ? 3 : width >= 34 ? 2 : 1;
  const cards = (read: Found, said?: string) => (
    <Cards read={read} words={said} shown={shown} open={open} takeOff={takeOff} across={across} />
  );
  return (
    <Page title={x.t("nav.transcripts")}>
      <div
        className={cn(
          column,
          "flex min-h-full flex-col gap-4 py-5",
          files.over && "bg-primary/5 ring-2 ring-primary/40 ring-inset",
        )}
      >
        <div ref={ref} className="flex flex-col gap-4">
          {reads ? (
            <div>
              {/* The screen's name, where its bar doesn't show it. */}
              {isMobile || state === "collapsed" ? null : (
                <p aria-hidden className="text-2xl font-semibold">
                  {x.t("nav.transcripts")}
                </p>
              )}
              <p className="text-sm text-muted-foreground">{x.t("transcripts.about")}</p>
            </div>
          ) : null}
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={field}
              type="search"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              aria-label={x.t("transcripts.search")}
              placeholder={x.t(small ? "transcripts.searchNarrow" : "transcripts.search")}
              className="h-11 ps-10 text-base"
            />
          </div>
          {finding || !reads ? null : (
            <Start
              across={across === 3 ? 5 : across === 1 ? 2 : across}
              library={library ? { count, show: inLibrary } : undefined}
              pick={opens ? files.pick : undefined}
              opening={files.opening}
            />
          )}
        </div>
        {finding ? (
          <>
            <p className="flex min-h-7 items-center gap-2 px-1 text-sm" aria-live="polite">
              {searching ? (
                <>
                  <Spinner />
                  {x.t("transcripts.searching")}
                </>
              ) : found === null ? (
                x.t("transcripts.unread")
              ) : found?.total === 0 ? (
                x.t("transcripts.noMatch", { words })
              ) : (
                x.t("transcripts.found", { count: found?.total ?? 0 })
              )}
            </p>
            {found ? cards(found, words) : null}
          </>
        ) : (
          <>
            <KeepsFocus className="flex flex-col gap-4 empty:hidden">
              <Work />
              {getAll?.reach ? (
                <Button className="self-start" size="sm" onClick={() => void act(getAll)}>
                  {x.t("transcripts.getAll", { count: getAll.reach.count })}
                </Button>
              ) : null}
            </KeepsFocus>
            {last?.total ? (
              <section className="flex flex-col gap-3" aria-label={x.t("transcripts.last.name")}>
                <div className="flex min-h-7 items-center justify-between gap-2">
                  <h2 className="px-1 text-base font-semibold">{x.t("transcripts.last.name")}</h2>
                  {library ? (
                    <Button size="sm" variant="ghost" className="text-primary" onClick={inLibrary}>
                      {x.t("transcripts.last.all")}
                    </Button>
                  ) : null}
                </div>
                {cards({ ...last, records: last.records.slice(0, LAST), more: undefined })}
              </section>
            ) : null}
            <p className="px-1 text-center text-xs text-muted-foreground">
              {x.t(
                opens
                  ? "transcripts.dropHint"
                  : folders?.length
                    ? "transcripts.fromFolders"
                    : "transcripts.from",
              )}
            </p>
          </>
        )}
      </div>
      {dialog}
    </Page>
  );
}

const textOf = (of: object | undefined) =>
  (of as { readonly where: { readonly text?: string } } | undefined)?.where.text;

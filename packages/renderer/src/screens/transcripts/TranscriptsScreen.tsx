// Transcripts: every video and sound with a transcript, downloaded or in a
// folder of the person's own, the downloads without one, and a search through
// what they say, their names and their descriptions.  A thing with several
// files stands once.  Which match, where, and in what order are the core's.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ScrollText, Search } from "lucide-react";
import { formatDay } from "@arroxy/client/format";
import { lengthText } from "@arroxy/client/length";
import { matchPieces } from "@arroxy/client/matches";
import { useCommand } from "@/commands/dispatch";
import { Chips } from "@/components/filter-bar";
import { OnSight } from "@/components/on-sight";
import { column, Page } from "@/components/page";
import { RowsInSight } from "@/components/rows-in-sight";
import { usePicture } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import {
  type LibraryItem,
  type Pages,
  type Result,
  useClock,
  useCounts,
  useMatches,
  useOwnFolders,
  usePages,
  useStore,
  useStoreNow,
} from "@/store";
import { useAct } from "@/view/action";
import { keyOf } from "@/view/itemKey";
import { windowName } from "@/view/language";
import { type At, type Moment, useGo } from "@/view/nav";
import { useLibrarySite } from "@/view/ownFolders";
import { keepSearch, lastSearch, saying } from "@/view/transcriptSearch";

/** The downloads of a page's things, whose rows say what they have, lack or are getting. */
const theirs = (page: ReadonlyArray<LibraryItem>) => ({
  _tag: "result",
  where: { item: page.map((i) => ({ site: i.ref.site, id: i.ref.id })) },
});
const byNewest = { sort: "newest", beside: theirs };
const byMatch = { sort: "relevance", beside: theirs };
type Found = Pages<LibraryItem, Result>;
/** A file of a thing: a download's, or, by its id, one in a folder of the person's own. */
type FileOf = { readonly result: Result } | { readonly own: string };

/** How long typing rests before the core is asked. */
const REST_MS = 250;

const withOne = { _tag: "item", where: { transcript: ["kept"] } };
const withNone = { _tag: "item", where: { transcript: ["none"] } };
const filesWith = { _tag: "result", where: { transcript: true } };
const filesWithout = { _tag: "result", where: { transcript: false } };
// The downloads of those without one, with what gets it for all of them.
const lackingDownloads = { _tag: "task", where: { transcript: false } };

export function TranscriptsScreen({
  shown,
}: {
  /** The thing whose transcript is open. */ shown: At["item"];
}) {
  const x = useText();
  const go = useGo();
  const act = useAct();
  const [typed, setTyped] = useState(() => lastSearch().words);
  const [words, setWords] = useState(() => lastSearch().words.trim());
  const [picked, setPicked] = useState(() => lastSearch().show);
  useEffect(() => {
    keepSearch({ words: typed, show: picked });
    const id = setTimeout(() => setWords(typed.trim()), REST_MS);
    return () => clearTimeout(id);
  }, [typed, picked]);
  const field = useRef<HTMLInputElement>(null);
  useCommand("find", () => field.current?.focus());

  const folders = useOwnFolders();
  // What moves as a transcript comes or a file goes, of a video with another one too, or of one
  // gone from Downloads: the lists aren't watched, since a watch of a set sends all of it.
  const having = useCounts(filesWith, "state");
  const lacking = useCounts(filesWithout, "state");
  const going = useStore().queue.gettingText?.count ?? 0;
  const synced = folders?.map((f) => f.revision);
  const changes = JSON.stringify([having, lacking, going, synced]);
  const have = usePages<LibraryItem, Result>(withOne, changes, byNewest);
  const lack = usePages<LibraryItem, Result>(withNone, changes, byNewest);
  const finding = words !== "";
  const found = usePages<LibraryItem, Result>(
    finding ? saying(words) : undefined,
    changes,
    byMatch,
  );
  // While there is none, those without are what there is to act on.
  const show = picked ?? (have?.total === 0 && lack?.total ? "without" : "with");
  const lists = { with: have, without: lack };
  const list = lists[show];
  const getAll = useMatches(lackingDownloads)?.actions.find((a) => a.code === "get_subtitles");
  const open = useCallback(
    ({ ref: { site, id } }: LibraryItem, file: FileOf, moment?: Moment) =>
      go("transcripts", {
        item: { site, id },
        ...("own" in file
          ? { own: file.own }
          : {
              result: file.result.ref.id,
              ...(file.result.task === undefined ? {} : { task: file.result.task.id }),
            }),
        tab: "transcript",
        ...(moment === undefined ? {} : { moment }),
      }),
    [go],
  );
  const searching =
    typed.trim() !== words || found === undefined || (found !== null && textOf(found.of) !== words);
  const small = useIsMobile();
  return (
    <Page title={x.t("nav.transcripts")}>
      <div className={cn(column, "flex flex-col gap-3 py-4")}>
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={field}
            type="search"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-label={x.t("transcripts.search")}
            placeholder={x.t(small ? "transcripts.searchNarrow" : "transcripts.search")}
            className="h-10 ps-9 text-base"
          />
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
            {found ? <Rows read={found} words={words} shown={shown} open={open} /> : null}
          </>
        ) : (
          <>
            <div className="@container/bar flex flex-wrap items-center justify-between gap-2">
              <Chips
                label={x.t("queue.show")}
                short={false}
                options={(["with", "without"] as const).map((key) => ({
                  key,
                  label: x.t(`transcripts.show.${key}`),
                  count: lists[key]?.total,
                  unit: x.t("done.filterUnit", { count: lists[key]?.total ?? 0 }),
                }))}
                picked={show}
                onPick={setPicked}
              />
              {show === "without" && list?.total && getAll?.reach ? (
                <Button size="sm" onClick={() => void act(getAll)}>
                  {x.t("transcripts.getAll", { count: getAll.reach.count })}
                </Button>
              ) : null}
            </div>
            <p className="px-1 text-xs text-muted-foreground">
              {x.t(folders?.length ? "transcripts.fromFolders" : "transcripts.from")}
            </p>
            {list?.total === 0 ? (
              <p className="flex flex-col items-center gap-3 py-10 text-center text-sm text-muted-foreground">
                <ScrollText aria-hidden className="size-8" />
                {x.t(
                  show === "without" && have?.total ? "transcripts.allHave" : "transcripts.none",
                )}
              </p>
            ) : list ? (
              <Rows key={show} read={list} words={undefined} shown={shown} open={open} />
            ) : null}
          </>
        )}
      </div>
    </Page>
  );
}

const textOf = (of: object | undefined) =>
  (of as { readonly where: { readonly text?: string } } | undefined)?.where.text;

type Open = (item: LibraryItem, file: FileOf, moment?: Moment) => void;

function Rows({
  read: { records, beside, more },
  words,
  shown,
  open,
}: {
  read: Found;
  words: string | undefined;
  shown: At["item"];
  open: Open;
}) {
  const x = useText();
  const byKey = useMemo(() => {
    const rows = new Map(
      records.map((item) => [keyOf(item.ref), { item, results: [] as Array<Result> }]),
    );
    for (const r of beside) if (r.state !== "deleted") rows.get(keyOf(r.item))?.results.push(r);
    return rows;
  }, [records, beside]);
  const keys = useMemo(() => [...byKey.keys()], [byKey]);
  const current = shown && keyOf(shown);
  if (keys.length === 0) return null;
  return (
    <div>
      <RowsInSight
        label={x.t("nav.transcripts")}
        keys={keys}
        current={current}
        row={(key) => (
          <Row {...byKey.get(key)!} words={words} shown={key === current} open={open} />
        )}
      />
      {more ? <OnSight onSight={more} /> : null}
    </div>
  );
}

const has = (f: Pick<Result, "transcripts">) => (f.transcripts ?? []).length > 0;

const Row = memo(function Row({
  item,
  results,
  words,
  shown,
  open,
}: {
  item: LibraryItem;
  /** Its downloads, newest first. */
  results: ReadonlyArray<Result>;
  /** What was searched; none in the lists. */
  words: string | undefined;
  shown: boolean;
  open: Open;
}) {
  const x = useText();
  const clock = useClock();
  const nameOf = useLibrarySite();
  const own = item.found ?? [];
  const kept = [...results, ...own].flatMap((f) => f.transcripts ?? []);
  const languages = [
    ...new Set(kept.flatMap((t) => (t.language ? [windowName(t.language, x.lang)] : []))),
  ];
  const getting = results.some((r) => r.transcriptGetting !== undefined);
  const checked = results.find((r) => r.transcriptChecked !== undefined)?.transcriptChecked;
  const fileOf = (s: NonNullable<LibraryItem["said"]>[number]): FileOf | undefined => {
    if (s.found !== undefined) return { own: s.found.id };
    const result = results.find((r) => r.ref.id === s.result?.id);
    return result && { result };
  };
  // The file that says the words most often stands for the others, which mostly say the same.
  const said = item.said?.find((s) => s.hits !== undefined);
  const hits = said?.hits;
  const describing = item.said?.find((s) => s.described !== undefined);
  const saying = said && fileOf(said);
  // A whole before a clip of it; with none that says anything, one that could get a transcript.
  const speaking =
    results.find((r) => has(r) && !r.partCopy) ??
    own.find(has) ??
    results.find(has) ??
    results.find((r) => r.kind === "video" || r.kind === "audio") ??
    results[0];
  const file =
    saying ??
    (speaking === undefined
      ? undefined
      : "item" in speaking
        ? { result: speaking }
        : { own: speaking.ref.id });
  const which = hits?.transcript;
  const moment = (at?: number): Moment => ({
    ...(at === undefined ? {} : { at }),
    words: words ?? "",
    ...(which === undefined ? {} : { transcript: which }),
  });
  const made = item.library?.newest ?? results[0]?.made;
  return (
    <div className={cn("flex flex-col p-1", shown && "bg-accent")}>
      <Button
        variant="ghost"
        size="block"
        className="flex w-full items-center gap-3 px-2 py-1.5"
        onClick={() => file && open(item, file)}
      >
        <Picture item={item.ref} />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate text-sm font-medium">
            {item.message}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {x.joined([
              nameOf(item.ref.site),
              made && formatDay(x.lang, made, clock),
              getting
                ? x.t("details.transcript.getting")
                : kept.length > 0
                  ? languages.join(", ") || undefined
                  : checked &&
                    x.t(`details.transcript.why.${checked.reason}`, {
                      defaultValue: x.t("details.transcript.unchecked"),
                    }),
            ])}
          </span>
        </span>
        {getting ? <Spinner aria-hidden /> : null}
      </Button>
      {hits === undefined || saying === undefined ? null : (
        <ul className="flex flex-col sm:ms-[4.75rem]" aria-label={x.t("transcripts.places")}>
          {hits.top.map((h) => (
            <li key={h.at}>
              <Button
                variant="ghost"
                size="block"
                className="flex w-full items-baseline gap-2 px-2 py-1"
                onClick={() => open(item, saying, moment(h.at))}
              >
                <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums">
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
    </div>
  );
});

function Marked({
  text,
  matches,
}: {
  text: string;
  matches: NonNullable<Result["described"]>["matches"];
}) {
  return (
    <span dir="auto" className="min-w-0 flex-1 text-sm break-words">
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
    <div className="sm:ms-[4.75rem]">
      <Button
        variant="ghost"
        size="block"
        className="flex w-full items-baseline gap-2 px-2 py-1"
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

function Picture({ item }: { item: { readonly site: string; readonly id: string } }) {
  const url = usePicture(item);
  const hue = [...item.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span
      className="relative h-9 w-16 shrink-0 overflow-hidden rounded-md"
      style={{
        background: `linear-gradient(135deg, oklch(0.62 0.11 ${hue}), oklch(0.4 0.08 ${hue + 40}))`,
      }}
      aria-hidden
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  );
}

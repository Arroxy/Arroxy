// Transcripts: every downloaded video and sound with a transcript, those
// without one, and a search through what they say, their names and their
// descriptions.  Which match, where, and in what order are the core's.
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
import { type Result, useClock, useMatches, usePages, useStore, useStoreNow } from "@/store";
import { useAct } from "@/view/action";
import { windowName } from "@/view/language";
import { type Moment, useGo } from "@/view/nav";

/** How long typing rests before the core is asked. */
const REST_MS = 250;

const having = { _tag: "result", where: { transcript: true } };
const lacking = { _tag: "result", where: { transcript: false } };
// A search looks through the same, whatever Downloads still shows, but what is deleted and what says nothing, such as a document.
const saying = (text: string) => ({
  _tag: "result",
  where: {
    text,
    kind: ["video", "audio", "subtitles", "transcript"],
    state: ["present", "offline", "being_made", "not_found"],
  },
});
// Their downloads, those without one with what gets it for all of them.
const asDownloads = (transcript: boolean) => ({ _tag: "task", where: { transcript } });

type Show = "with" | "without";
// What was typed and shown last, which the screen opens with again until the window closes.
let last: { words: string; show: Show | undefined } = { words: "", show: undefined };

export function TranscriptsScreen({
  shown,
}: {
  /** The result whose transcript is open. */ shown: string | undefined;
}) {
  const x = useText();
  const go = useGo();
  const act = useAct();
  const [typed, setTyped] = useState(last.words);
  const [words, setWords] = useState(last.words.trim());
  const [picked, setPicked] = useState(last.show);
  useEffect(() => {
    last = { words: typed, show: picked };
    const id = setTimeout(() => setWords(typed.trim()), REST_MS);
    return () => clearTimeout(id);
  }, [typed, picked]);
  const field = useRef<HTMLInputElement>(null);
  useCommand("find", () => field.current?.focus());

  // What moves as a transcript comes or a video goes: the lists aren't watched, since each change
  // of a set of results reads all of it again.
  const withOne = useMatches(asDownloads(true));
  const withNone = useMatches(asDownloads(false));
  const going = useStore().queue.gettingText?.count ?? 0;
  const changes = `${withOne?.total ?? ""} ${withNone?.total ?? ""} ${going}`;
  const have = usePages<Result>(having, changes);
  const lack = usePages<Result>(lacking, changes);
  const finding = words !== "";
  const found = usePages<Result>(finding ? saying(words) : undefined, changes);
  // While there is none, those without are what there is to act on.
  const show = picked ?? (have?.total === 0 && lack?.total ? "without" : "with");
  const lists = { with: have, without: lack };
  const list = lists[show];
  const getAll = withNone?.actions.find((a) => a.code === "get_subtitles");
  const open = useCallback(
    (r: Result, moment?: Moment) =>
      go("transcripts", {
        ...(r.task === undefined ? {} : { task: r.task.id }),
        tab: "transcript",
        result: r.ref.id,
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
            {found ? (
              <Rows
                records={found.records}
                more={found.more}
                words={words}
                shown={shown}
                open={open}
              />
            ) : null}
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
              {show === "without" && getAll?.reach ? (
                <Button size="sm" onClick={() => void act(getAll)}>
                  {x.t("transcripts.getAll", { count: getAll.reach.count })}
                </Button>
              ) : null}
            </div>
            <p className="px-1 text-xs text-muted-foreground">{x.t("transcripts.from")}</p>
            {list?.total === 0 ? (
              <p className="flex flex-col items-center gap-3 py-10 text-center text-sm text-muted-foreground">
                <ScrollText aria-hidden className="size-8" />
                {x.t(
                  show === "without" && have?.total ? "transcripts.allHave" : "transcripts.none",
                )}
              </p>
            ) : list ? (
              <Rows
                key={show}
                records={list.records}
                more={list.more}
                words={undefined}
                shown={shown}
                open={open}
              />
            ) : null}
          </>
        )}
      </div>
    </Page>
  );
}

const textOf = (of: object | undefined) =>
  (of as { readonly where: { readonly text?: string } } | undefined)?.where.text;

function Rows({
  records,
  more,
  words,
  shown,
  open,
}: {
  records: ReadonlyArray<Result>;
  more: (() => void) | undefined;
  words: string | undefined;
  shown: string | undefined;
  open: (r: Result, moment?: Moment) => void;
}) {
  const x = useText();
  const byId = useMemo(() => new Map<string, Result>(records.map((r) => [r.ref.id, r])), [records]);
  const keys = useMemo(() => [...byId.keys()], [byId]);
  if (keys.length === 0) return null;
  return (
    <div>
      <RowsInSight
        label={x.t("nav.transcripts")}
        keys={keys}
        current={shown}
        row={(key) => <Row r={byId.get(key)!} words={words} shown={key === shown} open={open} />}
      />
      {more ? <OnSight onSight={more} /> : null}
    </div>
  );
}

const Row = memo(function Row({
  r,
  words,
  shown,
  open,
}: {
  r: Result;
  /** What was searched; none in the lists. */
  words: string | undefined;
  shown: boolean;
  open: (r: Result, moment?: Moment) => void;
}) {
  const x = useText();
  const clock = useClock();
  const kept = r.transcripts ?? [];
  const languages = [
    ...new Set(kept.flatMap((t) => (t.language ? [windowName(t.language, x.lang)] : []))),
  ];
  const { hits, described } = r;
  const which = hits?.transcript;
  const moment = (at?: number): Moment => ({
    ...(at === undefined ? {} : { at }),
    words: words ?? "",
    ...(which === undefined ? {} : { transcript: which }),
  });
  return (
    <div className={cn("flex flex-col p-1", shown && "bg-accent")}>
      <Button
        variant="ghost"
        size="block"
        className="flex w-full items-center gap-3 px-2 py-1.5"
        onClick={() => open(r)}
      >
        <Picture item={r.item} />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate text-sm font-medium">
            {r.message}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {x.joined([
              x.name.site(r.item.site),
              formatDay(x.lang, r.made, clock),
              r.transcriptGetting !== undefined
                ? x.t("details.transcript.getting")
                : kept.length > 0
                  ? languages.join(", ") || undefined
                  : r.transcriptChecked &&
                    x.t(`details.transcript.why.${r.transcriptChecked.reason}`, {
                      defaultValue: x.t("details.transcript.unchecked"),
                    }),
            ])}
          </span>
        </span>
        {r.transcriptGetting === undefined ? null : <Spinner aria-hidden />}
      </Button>
      {hits === undefined ? null : (
        <ul className="flex flex-col sm:ms-[4.75rem]" aria-label={x.t("transcripts.places")}>
          {hits.top.map((h) => (
            <li key={h.at}>
              <Button
                variant="ghost"
                size="block"
                className="flex w-full items-baseline gap-2 px-2 py-1"
                onClick={() => open(r, moment(h.at))}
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
              <Button size="xs" variant="ghost" onClick={() => open(r, moment())}>
                {x.t("transcripts.morePlaces", { count: hits.count - hits.top.length })}
              </Button>
            </li>
          ) : null}
        </ul>
      )}
      {described === undefined ? null : <Description r={r} said={described} />}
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
function Description({ r, said }: { r: Result; said: NonNullable<Result["described"]> }) {
  const x = useText();
  const store = useStoreNow();
  const [whole, setWhole] = useState<string>();
  const [open, setOpen] = useState(false);
  const press = () => {
    setOpen(!open);
    if (whole === undefined)
      store()
        .getResult(r.ref.id)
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

function Picture({ item }: { item: Result["item"] }) {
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

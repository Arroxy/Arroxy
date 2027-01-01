// An open text: its words at one side, its video and what is made of the words
// at the other (ask/), and over them what can be done with it.  The video plays
// from the disk, for this window alone, and goes on where it was left.
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clapperboard,
  Download,
  PanelRightOpen,
  Pencil,
  RotateCcw,
  Search,
  SpellCheck,
  Languages,
  Users,
  X,
  AudioLines,
  MessageCircle,
  Sparkles,
} from "lucide-react";
import { useArea, useCommand } from "@/commands/dispatch";
import { Hinted } from "@/components/hint";
import { KeepsFocus } from "@/components/keeps-focus";
import { ScreenBar } from "@/components/page";
import { useWidth } from "@/components/split";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { ComingHere, Later, useComesLater } from "@/screens/coming/ComingHere";
import { LanguageMenu } from "@/screens/details/Transcript";
import { type Passage, useOff, useRead } from "@/store";
import { type At, type Moment, useGo } from "@/view/nav";
import { useNoteRead } from "@/view/readLast";
import { windowName } from "@/view/language";
import { Explained, type Side, sides, useExplain } from "../ask/sides";
import { NotesFolder } from "../notes/SaveNote";
import { Again, MakeHere, Remaking } from "../speech/places";
import { Translate, TranslationHead } from "../translate/Translate";
import { Export } from "./Export";
import { leave, useLeft } from "./left";
import { Player } from "./player";
import { nameOf, type Playing, usePlayingOf, useWentOn } from "./playing";
import { useVideoPlace } from "./places";
import {
  insteadOf,
  translationOf,
  type Kept,
  type OpenFile,
  PlayedCtx,
  type Room,
  RoomCtx,
  type Spot,
  useRoom,
} from "./room";
import { firstLines, type Matches, type Row, rowsOf } from "./rows";
import { type Show, TextPage } from "./TextPage";
import { useOpenFile } from "./useOpenFile";
import { Floating, SoundBar, Video } from "./Video";

/** How long typing rests before the core is asked. */
const REST_MS = 250;
/** Under this width, in rem, the video stands over the text and not beside it. */
const NARROW = 40;

const keyOf = (t: Pick<Kept, "source" | "language">) => `${t.source}:${t.language ?? ""}`;
/** The words a read of passages looked for, which may still be the search before. */
const wordsOf = (of: object | undefined) =>
  (of as { readonly where: { readonly text?: string } } | undefined)?.where.text;

/**
 * `under`: the page it lies over, where that is not the list of all; `steps`: what stands beside its name there.
 * `gone` is called once its file is gone, also where it went before this opened.
 */
export function TextRoom({
  at,
  back,
  gone,
  under,
  steps,
}: {
  at: At;
  back: () => void;
  gone: () => void;
  under?: string | undefined;
  steps?: ReactNode;
}) {
  const x = useText();
  const over = under ?? x.t("nav.transcripts");
  const file = useOpenFile(at);
  const isGone = file === null;
  useEffect(() => {
    if (isGone) gone();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as it goes
  }, [isGone]);
  return (
    <section
      aria-label={file?.title ?? x.t("nav.transcripts")}
      className="absolute inset-0 z-10 flex min-h-0 min-w-0 flex-col bg-background"
    >
      {file ? (
        // Another file is another page: its own player, search and place.
        <Opened key={nameOf(file.of)} file={file} at={at} back={back} over={over} steps={steps} />
      ) : (
        <ScreenBar title="" under={{ name: over, go: back }}>
          {steps}
        </ScreenBar>
      )}
    </section>
  );
}

interface Opening {
  readonly file: OpenFile;
  readonly at: At;
  readonly back: () => void;
  /** The name of the page it lies over. */
  readonly over: string;
  readonly steps: ReactNode;
}
function Opened(of: Opening) {
  // A text has its video beside it, so opening one ends whatever else plays.
  const { playing } = usePlayingOf(of.file, { takes: true, asked: of.at.moment?.at });
  const [none] = useState(() => new Player());
  useEffect(() => () => none.end(), [none]);
  return of.file.plays && playing === undefined ? null : (
    <WithPlayer {...of} playing={playing} player={playing?.player ?? none} />
  );
}

type Pages = ReadonlyArray<Passage>;
const noRows: ReadonlyArray<Row> = [];

function WithPlayer({
  file,
  at,
  back,
  over,
  steps,
  player,
  playing,
}: Opening & { readonly player: Player; readonly playing: Playing | undefined }) {
  const x = useText();
  const go = useGo();
  const { moment } = at;
  const name = nameOf(file.of);
  const [picked, setPicked] = useLeft(name, "picked", undefined);
  const [into, setUnder] = useLeft(name, "into", undefined);
  const chosen =
    file.texts.find((t) => keyOf(t) === picked) ??
    file.texts.find((t) => t.current) ??
    file.texts[0];
  const alone = chosen && insteadOf(file, chosen, into);
  const shown = alone ?? chosen;
  const noteRead = useNoteRead();
  const says = shown !== undefined;
  useEffect(() => {
    if (says) noteRead(file.of, true);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each file, once it says anything
  }, [name, says]);
  const earlier = shown?.earlier === true ? shown : undefined;
  // None stands under a translation, nor under an older text that has none in that language.
  const stands =
    chosen !== undefined &&
    chosen.source !== "translated" &&
    (chosen.current || translationOf(file, chosen, into) !== undefined);
  const under = alone === undefined && stands ? into : undefined;
  const [wentOn, seen] = useWentOn(playing);

  // ---- What it says.
  const which = shown && {
    source: shown.source,
    ...(shown.language === undefined ? {} : { language: shown.language }),
  };
  const where = {
    result: [file.of.id],
    lines: true,
    ...(shown === undefined || shown.current ? {} : { transcript: which }),
    ...(under === undefined ? {} : { under }),
  };
  const read = useRead<Passage>(shown && { _tag: "passage", where }, file.revision);
  // A text of many pages read again for its translation stays as it is until all
  // of it has come, or the page would lose its place.
  const its = shown && keyOf(shown);
  const last = useRef<{ of: string | undefined; under: string | undefined; records: Pages }>(
    undefined,
  );
  useEffect(() => {
    if (read.whole && read.records) last.current = { of: its, under, records: read.records };
  }, [read.whole, read.records, its, under]);
  const before =
    !read.whole && read.records !== null && last.current?.of === its ? last.current : undefined;
  const passages = before === undefined ? read.records : before.records;
  const whole = read.whole || before !== undefined;
  const firstOf = useMemo(() => firstLines(passages ?? []), [passages]);
  const rows = useMemo(() => rowsOf(passages ?? [], firstOf), [passages, firstOf]);
  const lines = useMemo(() => (passages ?? []).flatMap((p) => p.lines ?? []), [passages]);
  useEffect(() => player.goBy(lines), [player, lines]);
  const hasUnder = useMemo(() => lines.some((l) => l.under !== undefined), [lines]);
  // Not those of the language shown before.
  const underRead = hasUnder && (before === undefined || before.under === under);

  // ---- The search in it.
  const [typed = "", setTyped] = useLeft(name, "typed", "");
  const [words, setWords] = useState(typed.trim());
  useEffect(() => {
    const id = setTimeout(() => setWords(typed.trim()), REST_MS);
    return () => clearTimeout(id);
  }, [typed]);
  const finding = words !== "" && typed.trim() !== "";
  const found = useRead<Passage>(
    finding ? { _tag: "passage", where: { ...where, text: words } } : undefined,
    file.revision,
  );
  const those = useMemo(
    () => (found.records ? rowsOf(found.records, firstOf, true) : noRows),
    [found.records, firstOf],
  );
  const field = useRef<HTMLInputElement>(null);
  useCommand("find", () => field.current?.focus());

  // ---- Where in it.
  const [ref, width] = useWidth();
  const narrow = width > 0 && width < NARROW;
  // On a narrow page what stands beside the text covers it, so there it waits
  // to be opened.  Only what the person opened or closed is kept.
  const [beside = !narrow, setBeside] = useLeft(name, "beside", undefined);
  const [show, setShow] = useState<Show>();
  const goTo = useCallback(
    (ms: number, how: "seek" | "playFrom") => {
      seenNow.current();
      player[how](ms);
      setTyped("");
      setWords("");
      setShow({ line: Math.max(0, player.line()) });
      // What stands beside the text covers it there.
      if (covers.current) setBeside(undefined);
    },
    [player, setTyped, setBeside],
  );
  const playFrom = useCallback((ms: number) => goTo(ms, "playFrom"), [goTo]);
  const covers = useRef(narrow);
  covers.current = narrow;
  const seenNow = useRef(seen);
  seenNow.current = seen;
  // A search's place: the text goes there, its words marked, once that much of it is read.
  const [marks, setMarks] = useState<ReadonlyMap<number, Matches>>();
  const asked = useRef<Moment>(undefined);
  const [reached, setReached] = useState(0);
  const texts = useRef(file);
  texts.current = file;
  useEffect(() => {
    if (moment === undefined) return;
    asked.current = moment;
    // Who comes for a moment finds that, not what the text was left at.
    leave(name, { place: undefined });
    setTyped("");
    setWords("");
    // It is said in the text it names, else in the current one, which no
    // translation of an earlier text stands in place of.
    setPicked(moment.transcript && keyOf(moment.transcript as Kept));
    const now = texts.current;
    const said = now.texts.find((t) => t.current);
    setUnder((was) => (moment.transcript || (said && insteadOf(now, said, was)) ? undefined : was));
    setReached((n) => n + 1);
  }, [moment, name, setTyped, setPicked, setUnder]);
  const saying = useRead<Passage>(
    asked.current?.words
      ? { _tag: "passage", where: { ...where, text: asked.current.words } }
      : undefined,
    file.revision,
  );
  useEffect(() => {
    const m = asked.current;
    if (m === undefined || lines.length === 0) return;
    if (m.at === undefined) {
      asked.current = undefined;
      setTyped(m.words);
      return setWords(m.words);
    }
    if (!read.whole && lines.at(-1)!.at < m.at) return;
    if (m.words && !saying.whole) return;
    asked.current = undefined;
    player.seek(m.at);
    setShow({ line: Math.max(0, player.line()) });
    const here = saying.records?.findLast((p) => p.at <= m.at!);
    setMarks(
      here &&
        new Map(
          rowsOf([here], firstOf, true).flatMap((r) =>
            (r.matches ?? []).map((m, i) => [r.first + i, m] as const),
          ),
        ),
    );
  }, [reached, lines, firstOf, read.whole, saying, player, setTyped]);

  // ---- What stands where.
  const { place: wanted } = useVideoPlace();
  const place = !file.plays ? undefined : narrow && wanted !== "sound" ? "side" : wanted;
  const [side = "summary", setSide] = useLeft(name, "side", undefined);
  const { now: explaining, explain: explains, end: explained } = useExplain(file);
  // The chat takes the keyboard where it goes on about what was explained.
  const [goesOn, setGoesOn] = useState(false);
  useEffect(() => {
    if (at.side === undefined) return;
    explained();
    setSide(at.side);
    setBeside(true);
  }, [at, explained, setSide, setBeside]);
  // While a later release brings an AI, its tabs stand locked under the video.
  const asksLater = useComesLater("ask");
  const asks = useOff()?.has("ask") === false;
  const hasSides = asks && sides.length > 0;
  const pressed = useRef<(to: Spot) => void>(() => {});
  pressed.current = ({ line: n, word }) => {
    const line = lines[n];
    if (line === undefined || shown === undefined) return;
    setGoesOn(false);
    explains({ line, of: shown, ...(word === undefined ? {} : { word }) });
    setBeside(true);
    setSide("chat");
  };
  const explain = useCallback((to: Spot) => pressed.current(to), []);

  // ---- Its keys, wherever in it the focus is and nothing is typed.
  const area = useArea<HTMLDivElement>("text");
  // The space bar presses the button it is on.
  const free = {
    area,
    enabled: () => !document.activeElement?.closest("button, a, [role=slider]"),
  };
  useCommand("text.play", player.toggle, free);
  useCommand("text.before", () => player.step(-1), { area });
  useCommand("text.again", () => player.step(0), { area });
  useCommand("text.after", () => player.step(1), { area });
  useCommand("pane.close", () => (typed === "" ? back() : setTyped("")));
  useEffect(() => area.ref.current?.focus({ preventScroll: true }), [area.ref]);

  const room = useMemo(
    (): Room | undefined =>
      shown && {
        file,
        shown,
        showCurrent: () => setPicked(undefined),
        languages: at.languages === true,
        passages: passages ?? [],
        whole,
        lines,
        player,
        under,
        earlier,
        underRead,
        setUnder,
        playFrom,
        explain: asks ? explain : undefined,
      },
    [
      file,
      shown,
      at.languages,
      passages,
      whole,
      lines,
      player,
      under,
      earlier,
      underRead,
      setPicked,
      setUnder,
      playFrom,
      asks,
      explain,
    ],
  );
  // The player's own parts read the room too, so one stands without a text as well.
  const bare = useMemo(
    (): Room => ({
      file,
      shown: {
        source: "file",
        inSpokenLanguage: false,
        made: "",
        current: true,
        duration: 0,
      } as Kept,
      showCurrent: () => {},
      languages: false,
      passages: [],
      whole: true,
      lines: [],
      player,
      under: undefined,
      earlier: undefined,
      underRead: false,
      setUnder,
      playFrom,
      explain: undefined,
    }),
    [file, player, setUnder, playFrom],
  );

  const page = (
    <KeepsFocus className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {shown === undefined ? (
        <div className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto p-6">
          <MakeHere file={file} />
          {file.plays && file.result === undefined ? (
            <Later area="speech" id="makeTranscripts" className="mt-3">
              <Tool outlined icon={<AudioLines aria-hidden />}>
                {x.t("library.makeTexts")}
              </Tool>
            </Later>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex min-h-11 shrink-0 items-center gap-1 border-b px-3 py-1">
            <Translate />
            <Later area="translate" id="translateTexts">
              <Tool icon={<Languages aria-hidden />}>{x.t("text.translate.button")}</Tool>
            </Later>
            <ComingHere id="subtitleEditor" own="edit">
              <Tool icon={<Pencil aria-hidden />}>{x.t("text.edit")}</Tool>
            </ComingHere>
            <ComingHere id="findMistakes">
              <Tool icon={<SpellCheck aria-hidden />}>{x.t("text.fix")}</Tool>
            </ComingHere>
            <ComingHere id="speakers">
              <Tool icon={<Users aria-hidden />}>{x.t("text.speakers")}</Tool>
            </ComingHere>
            <span className="relative ms-auto w-36 min-w-0 shrink @lg:w-48">
              <Search
                aria-hidden
                className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                ref={field}
                type="search"
                value={typed}
                onChange={(e) => {
                  setMarks(undefined);
                  setTyped(e.target.value);
                }}
                aria-label={x.t("details.transcript.find")}
                placeholder={x.t("text.search")}
                className="h-8 ps-8"
              />
            </span>
            {hasSides && !beside ? (
              <Hinted
                hint={x.t("text.sides.open")}
                render={
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label={x.t("text.sides.open")}
                    onClick={() => setBeside(true)}
                  />
                }
              >
                <PanelRightOpen aria-hidden />
              </Hinted>
            ) : null}
          </div>
          <Remaking file={file} />
          {wentOn === undefined ? null : (
            <div
              role="status"
              className="flex shrink-0 items-center gap-2 border-b px-4 py-1 text-xs text-muted-foreground"
            >
              {x.t("text.wentOn", { time: x.moment(wentOn) })}
              <Button size="xs" variant="outline" onClick={() => goTo(0, "seek")}>
                <RotateCcw aria-hidden />
                {x.t("text.fromStart")}
              </Button>
            </div>
          )}
          <TranslationHead />
          <p className="sr-only" aria-live="polite">
            {finding && found.whole && wordsOf(found.of) === words
              ? x.t("text.found", { count: those.length })
              : ""}
          </p>
          {passages === undefined ? (
            <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
              <Spinner />
              {x.t("text.reading")}
            </p>
          ) : passages === null || rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              {x.t(passages === null ? "details.transcript.unread" : "details.transcript.empty")}
            </p>
          ) : (
            <TextPage
              rows={finding ? those : rows}
              show={show}
              marks={finding ? undefined : marks}
              head={
                <div className="flex flex-col gap-2 pt-4 pb-3">
                  <Origin
                    shown={shown}
                    kept={file.texts}
                    onPick={(t) => {
                      setPicked(keyOf(t));
                      // Else the translation read in place of a text stays there.
                      if (earlier !== undefined) setUnder(undefined);
                    }}
                  />
                  {finding && found.records?.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {x.t("details.transcript.noMatch")}
                    </p>
                  ) : null}
                </div>
              }
            />
          )}
        </>
      )}
    </KeepsFocus>
  );
  const Shown = sides.find((s) => s.id === side)?.Show;
  const panel =
    !hasSides || !beside || shown === undefined ? null : (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-11 shrink-0 items-center gap-2 border-b px-3">
          <Tabs
            value={side}
            onValueChange={(to) => {
              explained();
              setGoesOn(false);
              setSide(to as Side["id"]);
            }}
          >
            <TabsList variant="line">
              {sides.map((s) => (
                <TabsTrigger key={s.id} value={s.id}>
                  {x.t(`text.sides.${s.id}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Button
            size="icon-sm"
            variant="ghost"
            className="ms-auto"
            aria-label={x.t("text.sides.close")}
            onClick={() => setBeside(false)}
          >
            <X aria-hidden />
          </Button>
        </div>
        <KeepsFocus className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {explaining !== undefined ? (
            <Explained
              of={explaining}
              onBack={() => {
                explained();
                area.ref.current?.focus({ preventScroll: true });
              }}
              onMore={() => {
                setGoesOn(true);
                explained();
              }}
            />
          ) : Shown === undefined ? null : (
            <Shown focused={goesOn} />
          )}
        </KeepsFocus>
      </div>
    );
  const locked =
    asksLater && shown !== undefined ? (
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-b bg-background px-3">
        <ComingHere id="aiSummary">
          <span className="flex h-8 items-center gap-1.5 px-2 text-sm font-medium [&_svg]:size-4">
            <Sparkles aria-hidden />
            {x.t("text.sides.summary")}
          </span>
        </ComingHere>
        <ComingHere id="askVideo">
          <span className="flex h-8 items-center gap-1.5 px-2 text-sm font-medium [&_svg]:size-4">
            <MessageCircle aria-hidden />
            {x.t("text.sides.chat")}
          </span>
        </ComingHere>
      </div>
    ) : null;
  const video = <Video narrow={narrow} className="aspect-video max-h-[60%] w-full shrink-0" />;
  const beyond =
    place === "side" || place === "large" ? (
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          panel === null && "bg-muted/40",
          place === "large" && panel === null && "justify-center bg-black",
        )}
      >
        {video}
        {panel ?? locked}
      </div>
    ) : (
      panel
    );
  return (
    <RoomCtx.Provider value={room ?? bare}>
      <PlayedCtx.Provider value={room ?? bare}>
        <ScreenBar title={file.title} under={{ name: over, go: back }}>
          {steps}
          <span className="ms-auto flex shrink-0 items-center gap-1.5 pe-2">
            {file.task === undefined ? null : (
              <Hinted
                hint={x.t("text.inDownloads")}
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={x.t("text.inDownloads")}
                    onClick={() => go("queue", { task: file.task! })}
                  />
                }
              >
                <Download aria-hidden />
              </Hinted>
            )}
            {/* On a phone a playlist's steps leave room for the name or for this. */}
            <ComingHere id="studio" {...(steps ? { className: "@max-sm/bar:hidden" } : {})}>
              <Tool icon={<Clapperboard aria-hidden />} outlined>
                {x.t("text.makeVideo")}
              </Tool>
            </ComingHere>
            {shown === undefined ? null : <Export />}
          </span>
        </ScreenBar>
        <div {...area} tabIndex={-1} className="relative flex min-h-0 flex-1 flex-col outline-none">
          <div ref={ref} className="flex min-h-0 flex-1 flex-col">
            {narrow ? (
              <>
                {place !== "side" ? null : (
                  <Video narrow className="aspect-video max-h-[40%] w-full shrink-0" />
                )}
                {panel === null ? (
                  page
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col">{panel}</div>
                )}
              </>
            ) : beyond === null ? (
              page
            ) : (
              <Columns
                key={place === "large" ? "large" : "side"}
                name={place === "large" ? "large" : "side"}
                first={place === "large" ? beyond : page}
                last={place === "large" ? page : beyond}
              />
            )}
          </div>
          <NotesFolder />
          {place === "float" ? <Floating /> : null}
          {place === "sound" ? <SoundBar narrow={narrow} /> : null}
        </div>
      </PlayedCtx.Provider>
    </RoomCtx.Provider>
  );
}

/** Two columns with a line between that drags; how wide they are is this window's, for each layout. */
function Columns({
  name,
  first,
  last,
}: {
  name: "side" | "large";
  first: ReactNode;
  last: ReactNode;
}) {
  const key = `arroxy.text.columns.${name}`;
  const [kept] = useState(() => {
    try {
      const was = JSON.parse(localStorage.getItem(key) ?? "null") as unknown;
      return typeof was === "object" && was !== null ? (was as Record<string, number>) : undefined;
    } catch {
      return undefined;
    }
  });
  return (
    <ResizablePanelGroup
      {...(kept === undefined ? {} : { defaultLayout: kept })}
      onLayoutChanged={(layout) => {
        try {
          localStorage.setItem(key, JSON.stringify(layout));
        } catch {
          // At its usual width the next time.
        }
      }}
    >
      <ResizablePanel
        id="first"
        defaultSize={name === "large" ? "61%" : "56%"}
        minSize="18rem"
        className="flex min-h-0 flex-col"
      >
        {first}
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel id="last" minSize="18rem" className="flex min-h-0 flex-col">
        {last}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

/** A control still to come, as it will look. */
function Tool({
  icon,
  outlined = false,
  children,
}: {
  icon: ReactNode;
  outlined?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex h-7 items-center gap-1.5 rounded-full px-2.5 text-sm font-medium [&_svg]:size-4",
        outlined && "border",
      )}
    >
      {icon}
      <span className={cn("hidden", outlined ? "@2xl/bar:inline" : "@lg:inline")}>{children}</span>
    </span>
  );
}

/** Where the text comes from, and the others there are. */
function Origin({
  shown,
  kept,
  onPick,
}: {
  shown: Kept;
  kept: ReadonlyArray<Kept>;
  onPick: (t: Kept) => void;
}) {
  const x = useText();
  const { file } = useRoom();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>
        {x.joined([
          x.t(`details.transcript.source.${shown.source}`, {
            defaultValue: x.t("details.transcript.sourceOther"),
          }),
          kept.length > 1 || shown.language === undefined
            ? undefined
            : windowName(shown.language, x.lang),
        ])}
      </span>
      {kept.length < 2 ? null : <LanguageMenu kept={kept} shown={shown} onPick={onPick} />}
      <Again file={file} shown={shown} />
    </div>
  );
}

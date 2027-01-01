// Details › Transcript: what a finished video or recording says, as
// paragraphs with the time each starts, a box to find words in them, and the
// ways to take the text along; or the way to get it, how getting it goes, and
// why there is none.  Which paragraphs, in what order, which words match and
// what a file holds are the core's.
import { type ReactNode, useDeferredValue, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  Copy,
  FileDown,
  FolderOpen,
  Languages,
  ScrollText,
  AudioLines,
} from "lucide-react";
import { Later, pill } from "@/screens/coming/ComingHere";
import { formatDay, formatDayTime } from "@arroxy/client/format";
import { lengthText } from "@arroxy/client/length";
import { matchPieces } from "@arroxy/client/matches";
import { noticeWhy } from "@arroxy/client/text";
import { ActionIcon } from "@/components/action-icon";
import { KeepsFocus } from "@/components/keeps-focus";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  type Action,
  type FileOwner,
  type Passage,
  type Result,
  type Task,
  useClock,
  useOff,
  useRead,
  useResultNow,
  useStoreNow,
} from "@/store";
import { useText } from "@/i18n";
import { Missing } from "@/screens/actions/GetSubtitles";
import {
  canMake,
  isMaking,
  NotSpoken,
  OneText,
  Remaking,
} from "@/screens/transcripts/make/OneText";
import { useAct, useActionText, useReveal } from "@/view/action";
import { windowName } from "@/view/language";
import type { Moment } from "@/view/nav";
import { useOpenText } from "@/view/openText";
import { slotOf } from "@/view/slots";

/** How long typing in the find box rests before the core is asked. */
const REST_MS = 250;

/** What a transcript is saved as, by what a person does with it, each with its file's ending. */
const formats = [
  [
    "toRead",
    [
      ["text", "txt"],
      ["timed_text", "txt"],
      ["markdown", "md"],
    ],
  ],
  [
    "forPlayers",
    [
      ["srt", "srt"],
      ["vtt", "vtt"],
      ["ass", "ass"],
      ["lrc", "lrc"],
    ],
  ],
] as const;

/** What has a transcript: a result, or a file in a folder of the person's own, which has no `actions` that get or save one. */
export type Spoken = {
  readonly ref: FileOwner;
  /** Moves whenever its transcripts do. */
  readonly revision: Result["revision"];
} & Pick<
  Result,
  "transcripts" | "transcriptChecked" | "transcriptGetting" | "makingText" | "actions" | "files"
>;
type Kept = NonNullable<Result["transcripts"]>[number];
const actionOf = (result: Spoken, code: string) => result.actions.find((a) => a.code === code);
const keyOf = (c: Kept) => `${c.source}:${c.language ?? ""}`;

/** The result of a finished download, where its details have a Transcript tab (`useTranscriptIn`). */
export const useTranscriptOf = (t: Task) => useTranscriptIn(t.result?.ref.id);

/** Whether this core has transcripts: a release may turn them off. */
export const useTranscriptsOn = (): boolean => useOff()?.has("transcripts") === false;

/**
 * Result `id`, where what shows it has a Transcript tab: it has a transcript,
 * one is being got, it says why it has none, or one can be got.  None while
 * the core turns transcripts off.
 */
export const useTranscriptIn = (id: string | undefined): Result | undefined => {
  const on = useTranscriptsOn();
  const result = useResultNow(on ? id : undefined);
  return result &&
    ((result.transcripts ?? []).length > 0 ||
      result.transcriptGetting !== undefined ||
      canMake(result) ||
      result.transcriptChecked !== undefined ||
      actionOf(result, "get_transcript") !== undefined)
    ? result
    : undefined;
};

// The moments shown already.
const reached = new WeakSet<Moment>();

/**
 * A file's transcript, or, with none, the way to get one and why there is
 * none.  Each new `at` shows that moment, in the transcript that says it.
 */
export function Transcript({ result, at }: { result: Spoken; at?: Moment | undefined }) {
  const x = useText();
  const clock = useClock();
  const [picked, setPicked] = useState<string>();
  const kept = result.transcripts ?? [];
  // The moment to show, until it is: once, though the tab or the language changes after.
  const [asked, setAsked] = useState<Moment>();
  useEffect(() => {
    if (at === undefined || reached.has(at)) return;
    const { transcript } = at;
    setPicked(transcript && `${transcript.source}:${transcript.language ?? ""}`);
    setAsked(at);
  }, [at]);
  const onReached = () => {
    if (asked !== undefined) reached.add(asked);
    setAsked(undefined);
  };
  const shown = kept.find((c) => keyOf(c) === picked) ?? kept.find((c) => c.current) ?? kept[0];
  const checked = result.transcriptChecked;
  return (
    <KeepsFocus>
      {shown === undefined ? (
        <None result={result}>
          <OnItsPage of={result.ref} />
        </None>
      ) : (
        <>
          {/* What Get subtitles didn't bring beside those here, once its pane has closed. */}
          {checked === undefined || checked.reason === "had" ? null : (
            <p className="mb-3 text-xs text-muted-foreground">
              <Missing checked={checked} />{" "}
              {x.t("details.transcript.asked", { when: formatDayTime(x.lang, checked.at, clock) })}
            </p>
          )}
          <Remaking of={result} />
          <Words
            key={keyOf(shown)}
            result={result}
            shown={shown}
            asked={asked}
            onReached={onReached}
            languages={
              kept.length < 2 ? null : (
                <LanguageMenu kept={kept} shown={shown} onPick={(c) => setPicked(keyOf(c))} />
              )
            }
          />
        </>
      )}
    </KeepsFocus>
  );
}

/** The way to the page where the text has the room and its video plays beside it, once Arroxy has it. */
function OnItsPage({ of }: { of: FileOwner }) {
  const x = useText();
  const open = useOpenText();
  return useOff()?.has("reading") === false ? (
    <Button size="sm" onClick={() => void open(of)}>
      <ScrollText aria-hidden />
      {x.t("transcripts.read")}
    </Button>
  ) : null;
}

/** `children`: what stands first, over why there is none. */
export function None({ result, children }: { result: Spoken; children?: ReactNode }) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const clock = useClock();
  const going = result.transcriptGetting;
  const stop = actionOf(result, "stop_text");
  // Its captions are asked for as the first step of making it, which says so itself.
  if (isMaking(result)) return <OneText of={result} />;
  if (going !== undefined) {
    const hold = going.wait?._tag === "held" ? going.wait.hold : undefined;
    return (
      <div className="flex items-center gap-3 text-sm" role="status">
        <Spinner />
        <span className="min-w-0 flex-1">
          {x.t("details.transcript.getting")}
          {hold ? (
            <span className="block text-xs text-muted-foreground">{x.code("hold", hold)}</span>
          ) : null}
        </span>
        {stop ? (
          <Button
            size="sm"
            variant="outline"
            aria-label={label(stop)}
            onClick={() => void act(stop)}
          >
            {x.t("details.transcript.stop")}
          </Button>
        ) : null}
      </div>
    );
  }
  const checked = result.transcriptChecked;
  const get = actionOf(result, "get_transcript");
  const failure = checked && noticeWhy({ params: { reason: checked.failure } });
  return (
    <div className="flex flex-col items-start gap-3">
      {children}
      {/* Of one made since, or that failed to be, what was asked of the site before says nothing. */}
      {checked === undefined || (result.makingText ?? []).length > 0 ? null : (
        <div className="flex flex-col gap-1 text-sm">
          <p>
            {x.t(`details.transcript.why.${checked.reason}`, {
              defaultValue: x.t("details.transcript.unchecked"),
            })}
            {failure && "reason" in failure ? ` ${x.code(failure.kind, failure.reason)}` : null}
          </p>
          <p className="text-xs text-muted-foreground">
            {x.t("details.transcript.asked", { when: formatDayTime(x.lang, checked.at, clock) })}
          </p>
        </div>
      )}
      {canMake(result) ? (
        <OneText of={result} />
      ) : (
        <>
          <Later area="speech" id="makeTranscripts">
            <span className={pill}>
              <AudioLines aria-hidden />
              {x.t("library.makeTexts")}
            </span>
          </Later>
          {get === undefined ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={get.unavailable !== undefined}
              onClick={() => void act(get)}
            >
              <ActionIcon code={get.code} />
              {checked === undefined ? label(get) : x.t("details.transcript.again")}
            </Button>
          )}
          {checked === undefined ? (
            <p className="text-xs text-muted-foreground">{x.t("details.transcript.from")}</p>
          ) : null}
        </>
      )}
    </div>
  );
}

export function LanguageMenu({
  kept,
  shown,
  onPick,
}: {
  kept: ReadonlyArray<Kept>;
  shown: Kept;
  onPick: (c: Kept) => void;
}) {
  const x = useText();
  const name = (c: Kept) =>
    c.language === undefined
      ? x.t("details.transcript.languageUnknown")
      : windowName(c.language, x.lang);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            aria-label={x.t("details.transcript.language", { language: name(shown) })}
          />
        }
      >
        <Languages aria-hidden />
        {name(shown)}
        <ChevronDown aria-hidden className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto max-w-80 min-w-56">
        <DropdownMenuRadioGroup
          value={keyOf(shown)}
          onValueChange={(v) => {
            const to = kept.find((c) => keyOf(c) === v);
            if (to) onPick(to);
          }}
        >
          {kept.map((c) => (
            <DropdownMenuRadioItem key={keyOf(c)} closeOnClick value={keyOf(c)}>
              <span className="flex flex-col">
                {name(c)}
                <span className="text-xs text-muted-foreground">
                  {x.t(`details.transcript.source.${c.source}`, {
                    defaultValue: x.t("details.transcript.sourceOther"),
                  })}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SaveMenu({ result, shown }: { result: Spoken; shown: Kept }) {
  const x = useText();
  const act = useAct();
  const reveal = useReveal();
  const now = useStoreNow();
  const save = actionOf(result, "save_transcript");
  const slot = save && slotOf(save, "format");
  const file = result.files.find((f) => f.output === "transcript" && f.state === "present");
  if (save === undefined || slot === undefined) return null;
  const away = save.unavailable;
  const saveAs = async (a: Action, format: string) => {
    const which = { source: shown.source, language: shown.language };
    const r = await act(a, [
      { at: slot.at, value: format },
      ...(shown.current ? [] : [{ at: [...slot.at.slice(0, -1), "which"], value: which }]),
    ]);
    const path = (r?.results ?? [])
      .flatMap((k) => k.notices)
      .flatMap((n) =>
        n.code === "file_saved" ? [(n.params as { readonly path: string }).path] : [],
      )[0];
    if (path !== undefined)
      now().toast({
        key: "details.transcript.saved",
        values: { name: path.split(/[\\/]/).at(-1)! },
        actions: [{ code: "show_folder", message: "", params: { path } }],
      });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            disabled={away !== undefined}
            title={
              away === undefined ? undefined : x.t(`done.result.${away}`, { defaultValue: away })
            }
          />
        }
      >
        <FileDown aria-hidden />
        {x.t("details.transcript.save")}
        <ChevronDown aria-hidden className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto max-w-80 min-w-56">
        {formats.map(([group, items]) => (
          <DropdownMenuGroup key={group}>
            <DropdownMenuLabel>{x.t(`details.transcript.${group}`)}</DropdownMenuLabel>
            {items.map(([format, ending]) => (
              <DropdownMenuItem key={format} onClick={() => void saveAs(save, format)}>
                {x.t(`details.transcript.format.${format}`)}
                <DropdownMenuShortcut dir="ltr">.{ending}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
        {file === undefined ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void reveal(file.path)}>
              <FolderOpen aria-hidden />
              {x.t("details.transcript.show")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const timeOf = (p: Passage) => lengthText(Math.floor(p.at / 1000) * 1000);

function Words({
  result,
  shown,
  asked,
  onReached,
  languages,
}: {
  result: Spoken;
  shown: Kept;
  /** The moment to show, until `onReached` says it is. */
  asked: Moment | undefined;
  onReached: () => void;
  languages: ReactNode;
}) {
  const x = useText();
  const now = useStoreNow();
  const clock = useClock();
  const [typed, setTyped] = useState("");
  const [words, setWords] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setWords(typed.trim()), REST_MS);
    return () => clearTimeout(id);
  }, [typed]);
  const where = {
    result: [result.ref.id],
    ...(shown.current
      ? {}
      : {
          transcript: {
            source: shown.source,
            ...(shown.language === undefined ? {} : { language: shown.language }),
          },
        }),
  };
  const all = useRead<Passage>({ _tag: "passage", where }, result.revision);
  const found = useRead<Passage>(
    words === "" ? undefined : { _tag: "passage", where: { ...where, text: words } },
    result.revision,
  );
  const finding = words !== "";
  const passages = useDeferredValue(finding ? found.records : all.records);
  // A found paragraph shown in its place in the whole, with the words that found it.
  const [pin, setPin] = useState<{ at: Passage; words: string; count: number }>();
  // The paragraphs a search's moment may be in: it tells the moment's own first line, which may be
  // inside one.
  const saying = useRead<Passage>(
    asked && { _tag: "passage", where: { ...where, text: asked.words } },
    result.revision,
  );
  useEffect(() => {
    const said = saying.of as { readonly where: { readonly text?: string } } | undefined;
    if (asked === undefined || !saying.whole || said?.where.text !== asked.words) return;
    const { at } = asked;
    const here = at === undefined ? undefined : saying.records?.findLast((p) => p.at <= at);
    onReached();
    setTyped(here === undefined ? asked.words : "");
    setWords(here === undefined ? asked.words : "");
    setPin(here && { at: here, words: asked.words, count: saying.records!.length });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `onReached` acts on `asked`
  }, [asked, saying]);
  const list = useRef<HTMLOListElement>(null);
  const pinned = finding ? undefined : pin;
  const there = pinned !== undefined && passages?.some((p) => p.at === pinned.at.at) === true;
  useEffect(() => {
    if (!there || pinned === undefined) return;
    const go = () =>
      list.current
        ?.querySelector(`[data-at="${String(pinned.at.at)}"]`)
        ?.scrollIntoView({ block: "center" });
    go();
    // Again once those above it are laid out, whose heights were guessed.
    const id = requestAnimationFrame(go);
    return () => cancelAnimationFrame(id);
  }, [there, pinned]);
  const look = (text: string) => {
    setTyped(text);
    setWords(text);
  };
  const whole = all.whole && all.records != null && all.records.length > 0;
  const copy = async (times: boolean) => {
    const text = (all.records ?? [])
      .map((p) => (times ? `[${timeOf(p)}] ${p.text}` : p.text))
      .join("\n\n");
    const ok = await navigator.clipboard?.writeText(text).then(
      () => true,
      () => false,
    );
    now().toast({ key: ok ? "details.transcript.copied" : "details.transcript.notCopied" });
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <OnItsPage of={result.ref} />
        {languages}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="sm" variant="outline" disabled={!whole} />}>
            <Copy aria-hidden />
            {x.t("details.transcript.copy")}
            <ChevronDown aria-hidden className="text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-auto max-w-72 min-w-44">
            <DropdownMenuItem onClick={() => void copy(false)}>
              {x.t("details.transcript.format.text")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void copy(true)}>
              {x.t("details.transcript.format.timed_text")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <SaveMenu result={result} shown={shown} />
      </div>
      <div className="sticky top-0 z-10 -mx-1 flex flex-col gap-1.5 bg-background px-1 py-1">
        <Input
          type="search"
          value={typed}
          onChange={(e) => {
            setPin(undefined);
            setTyped(e.target.value);
          }}
          aria-label={x.t("details.transcript.find")}
          placeholder={x.t("details.transcript.find")}
        />
        {finding && passages?.length ? (
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {x.t("details.transcript.found", { count: passages.length })}
          </p>
        ) : pinned !== undefined ? (
          <Button
            size="xs"
            variant="outline"
            className="self-start"
            onClick={() => {
              look(pinned.words);
              setPin(undefined);
            }}
          >
            <ArrowLeft aria-hidden className="rtl:rotate-180" />
            {x.t("details.transcript.back", { count: pinned.count, words: pinned.words })}
          </Button>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>
              {x.joined([
                x.t(`details.transcript.source.${shown.source}`, {
                  defaultValue: x.t("details.transcript.sourceOther"),
                }),
                shown.language === undefined ? undefined : windowName(shown.language, x.lang),
                shown.inSpokenLanguage || !shown.current
                  ? undefined
                  : x.t("details.transcript.notSpoken"),
                x.t("details.transcript.made", { when: formatDay(x.lang, shown.made, clock) }),
              ])}
            </span>
            {shown.source === "speech" ? <NotSpoken of={result} language={shown.language} /> : null}
          </div>
        )}
      </div>
      {passages === null ? (
        <p className="text-xs text-muted-foreground">{x.t("details.transcript.unread")}</p>
      ) : passages?.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {x.t(finding ? "details.transcript.noMatch" : "details.transcript.empty")}
        </p>
      ) : (
        <ol
          ref={list}
          aria-label={x.t("details.tab.transcript")}
          className="flex flex-col gap-2 text-sm"
        >
          {passages?.map((p) => {
            const here = pinned?.at.at === p.at;
            const line = (
              <>
                <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {timeOf(p)}
                </span>
                <span lang={shown.language} dir="auto" className="min-w-0 flex-1 break-words">
                  {matchPieces(p.text, here ? pinned.at.matches : p.matches).map((piece, i) =>
                    piece.hit ? <mark key={i}>{piece.text}</mark> : piece.text,
                  )}
                </span>
              </>
            );
            return (
              // A long talk has thousands: those out of sight are not laid out.
              <li
                key={p.at}
                data-at={p.at}
                className={cn(
                  "[contain-intrinsic-size:auto_2.5rem] [content-visibility:auto]",
                  here && "-mx-2 rounded-md bg-accent px-2 py-1",
                )}
              >
                {finding ? (
                  <Button
                    variant="ghost"
                    size="block"
                    title={x.t("details.transcript.inFull")}
                    className="flex w-full items-baseline rounded-md border-0 select-text"
                    onClick={() => {
                      setPin({ at: p, words, count: passages.length });
                      look("");
                    }}
                  >
                    {line}
                  </Button>
                ) : (
                  <div className="flex items-baseline gap-2">{line}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

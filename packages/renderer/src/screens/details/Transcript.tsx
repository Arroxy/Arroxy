// Details › Transcript: where a result's transcript came from, its paragraphs
// with the time each starts, a box to find words in it, and its file; or why
// the result has none and the way to make one.  Which paragraphs, in what
// order and which words match are the core's.
import { useDeferredValue, useEffect, useState } from "react";
import { Copy, FolderOpen } from "lucide-react";
import { formatDay } from "@arroxy/client/format";
import { lengthText } from "@arroxy/client/length";
import { matchPieces } from "@arroxy/client/matches";
import { ActionIcon } from "@/components/action-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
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
import { useAct, useActionText, useReveal } from "@/view/action";
import { windowName } from "@/view/language";

/** How long typing in the find box rests before the core is asked. */
const REST_MS = 250;

const makeOf = (result: Result) => result.actions.find((a) => a.code === "make_transcript");

/**
 * The result of a finished download whose details have a Transcript tab: it
 * has a transcript, says why it has none, or can be asked to make one.  None
 * while the core turns transcripts in Arroxy off.
 */
export const useTranscriptOf = (t: Task): Result | undefined => {
  const off = useOff();
  const on = off !== undefined && !off.has("transcript_search");
  const result = useResultNow(on ? t.result?.ref.id : undefined);
  return result &&
    (result.transcripts.length > 0 ||
      result.transcriptChecked !== undefined ||
      makeOf(result) !== undefined)
    ? result
    : undefined;
};

/** The transcript file the task delivered: its own, or its media when the transcript is the main output. */
const fileOf = (t: Task, result: Result) => {
  const made = (output: string) =>
    t.outputs.find((o) => o.output === output && o.state === "delivered")?.files[0];
  return made("transcript") ?? (result.kind === "transcript" ? made("media") : undefined);
};

/** A result's transcript, or, with none, why and the way to make one. */
export function Transcript({ t, result }: { t: Task; result: Result }) {
  const current = result.transcripts.find((c) => c.current);
  return current === undefined ? (
    <None result={result} />
  ) : (
    <Words t={t} result={result} current={current} />
  );
}

function None({ result }: { result: Result }) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const unchecked = x.t("details.transcript.unchecked");
  const why = result.transcriptChecked?.reason;
  // The core offers it while the site might have captions now.
  const make = makeOf(result);
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-xs text-muted-foreground">
        {why === undefined
          ? unchecked
          : x.t(`details.transcript.why.${why}`, { defaultValue: unchecked })}
      </p>
      {make === undefined ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={make.unavailable !== undefined}
          onClick={() => void act(make)}
        >
          <ActionIcon code={make.code} />
          {label(make)}
        </Button>
      )}
    </div>
  );
}

function Words({
  t,
  result,
  current,
}: {
  t: Task;
  result: Result;
  current: Result["transcripts"][number];
}) {
  const x = useText();
  const now = useStoreNow();
  const clock = useClock();
  const reveal = useReveal();
  const [typed, setTyped] = useState("");
  const [words, setWords] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setWords(typed.trim()), REST_MS);
    return () => clearTimeout(id);
  }, [typed]);
  // The whole transcript, which Copy text takes; and, while words are typed, what says them.
  const where = { result: [result.ref.id] };
  const all = useRead<Passage>({ _tag: "passage", where }, result.revision);
  const found = useRead<Passage>(
    words === "" ? undefined : { _tag: "passage", where: { ...where, text: words } },
    result.revision,
  );
  const passages = useDeferredValue(words === "" ? all : found);
  const file = fileOf(t, result);
  const copy = async () => {
    const text = (all ?? []).map((p) => p.text).join("\n\n");
    const ok = await navigator.clipboard?.writeText(text).then(
      () => true,
      () => false,
    );
    now().toast({ key: ok ? "details.transcript.copied" : "details.transcript.notCopied" });
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        {[
          x.t(`details.transcript.source.${current.source}`, {
            defaultValue: x.t("details.transcript.sourceOther"),
          }),
          ...(current.language === undefined ? [] : [windowName(current.language, x.lang)]),
          x.t("details.transcript.made", { when: formatDay(x.lang, current.made, clock) }),
        ].join(" · ")}
      </p>
      <div className="flex items-center gap-1">
        <Input
          type="search"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          aria-label={x.t("details.transcript.find")}
          placeholder={x.t("details.transcript.find")}
        />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={x.t("details.transcript.copy")}
          title={x.t("details.transcript.copy")}
          disabled={all == null || all.length === 0}
          onClick={() => void copy()}
        >
          <Copy aria-hidden />
        </Button>
        {file === undefined ? null : (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={x.t("details.transcript.show")}
            title={x.t("details.transcript.show")}
            onClick={() => void reveal(file)}
          >
            <FolderOpen aria-hidden />
          </Button>
        )}
      </div>
      {passages === null ? (
        <p className="text-xs text-muted-foreground">{x.t("details.transcript.unread")}</p>
      ) : passages?.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {x.t(words === "" ? "details.transcript.empty" : "details.transcript.noMatch")}
        </p>
      ) : (
        <ol aria-label={x.t("details.tab.transcript")} className="flex flex-col gap-2 text-sm">
          {passages?.map((p) => (
            // A long talk has thousands: those out of sight are not laid out.
            <li
              key={p.at}
              className="flex items-baseline gap-2 [contain-intrinsic-size:auto_2.5rem] [content-visibility:auto]"
            >
              <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums">
                {lengthText(Math.floor(p.at / 1000) * 1000)}
              </span>
              <span lang={current.language} dir="auto" className="min-w-0 flex-1 break-words">
                {matchPieces(p.text, p.matches).map((piece, i) =>
                  piece.hit ? <mark key={i}>{piece.text}</mark> : piece.text,
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

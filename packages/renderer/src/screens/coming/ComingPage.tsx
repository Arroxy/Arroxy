// A coming feature's preview page: what it will do, when, and the ways on.
// It is a page like any screen's, never a disabled one. "I want this" sends
// the person's vote to Arroxy's makers, which the core sends (view/votes.ts),
// and only after they have said yes to what the vote carries (its feature's
// name beside the app and machine line every report has, no diagnostics, no
// contact), here or once for all with "Don't ask again"; it then says it was
// noted and shows no count.
import { Fragment, useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Mascot } from "@/components/mascot";
import { Page } from "@/components/page";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { COMING, comingOf, inStage } from "@/view/coming";
import type { At, Screen } from "@/view/nav";
import { setAskBefore, useSendVote, useVotes, useVoting, voteKey } from "@/view/votes";

type Vote = "idle" | "asking" | "sending" | "failed";

/**
 * `names` joined as `lang` joins a list, each name by its place, in the pieces
 * a line may break between: a comma stays with the name before it, an "and"
 * with the name after it.  Where only a comma stands before the last name, as
 * in Japanese, the last two stay together, so the last never stands alone.
 */
const joined = (lang: string, names: ReadonlyArray<string>) => {
  const pieces: Array<Array<string | number>> = [[0]];
  const between = new Intl.ListFormat(lang)
    .formatToParts(names)
    .filter((p) => p.type === "literal");
  for (const [i, { value }] of between.entries()) {
    const [, comma = "", gap = "", and = ""] = /^(\p{P}*)(\s*)(.*)$/su.exec(value)!;
    const before = pieces.at(-1)!;
    if (comma !== "") before.push(comma);
    if (and === "" && i === between.length - 1) before.push(gap, i + 1);
    else pieces.push([gap], and === "" ? [i + 1] : [and, i + 1]);
  }
  return pieces;
};

/** "I want this": a click asks, the yes sends, and a sent vote is noted; with asking off, a click sends. */
function WantThis({
  id,
  name,
  startAsking,
  go,
}: {
  id: string;
  name: string;
  startAsking: boolean;
  go: (s: Screen, at?: At) => void;
}) {
  const x = useText();
  const { sent, ask, sending } = useVotes();
  const voting = useVoting();
  const send = useSendVote();
  const [vote, setVote] = useState<Vote>(startAsking && ask ? "asking" : "idle");
  const [never, setNever] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  // Focus goes to what the person is answering, and back to the button they asked with.
  const want = useRef<HTMLButtonElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (vote === "asking" || vote === "failed") yes.current?.focus();
    else if (vote === "idle" && asked.current) want.current?.focus();
  }, [vote]);
  const go_ = (stop: boolean) => {
    setVote("sending");
    void send({ kind: "feature", id }).then((end) => {
      if (end === "went" && stop) setAskBefore(false);
      if (live.current && end !== "went") setVote("failed");
    });
  };
  if (!voting) return null;
  if (sent.includes(voteKey({ kind: "feature", id })))
    return (
      <div className="flex flex-col gap-2">
        <p role="status" className="flex items-center gap-2 text-sm">
          <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
          {x.t("coming.vote.noted")}
        </p>
        {ask ? null : (
          <p className="flex flex-col items-start gap-2 border-s ps-3 text-xs text-muted-foreground">
            {x.t("coming.vote.offNote")}
            <Button
              variant="outline"
              size="xs"
              onClick={() => go("settings", { settings: "about" })}
            >
              {x.t("coming.vote.openSettings")}
            </Button>
          </p>
        )}
      </div>
    );
  if (vote === "idle" || vote === "sending")
    return (
      <div>
        <Button
          ref={want}
          variant="outline"
          disabled={vote === "sending" || sending.includes(voteKey({ kind: "feature", id }))}
          onClick={() => {
            if (ask) {
              asked.current = true;
              setVote("asking");
            } else go_(false);
          }}
        >
          {vote === "sending" ? <Spinner aria-hidden /> : <ThumbsUp aria-hidden />}
          {x.t("coming.vote.want")}
        </Button>
      </div>
    );
  return (
    <div
      role="group"
      aria-label={x.t("coming.vote.want")}
      className="flex flex-col gap-3"
      onKeyDown={(e) => {
        // A held Enter that opened the question repeats on the button it moved focus to: never the yes.
        if (e.key === "Enter" && e.repeat) e.preventDefault();
        // Escape steps back: nothing was sent, and nothing is.
        if (e.key !== "Escape") return;
        e.stopPropagation();
        setVote("idle");
      }}
    >
      {vote === "failed" ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {x.t("coming.vote.failed")}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {x.t("coming.vote.ask", { feature: name })}
          </p>
          <Label
            row
            className="cursor-pointer items-start text-xs font-normal text-muted-foreground"
          >
            <Checkbox className="mt-0.5" checked={never} onCheckedChange={(c) => setNever(c)} />
            {x.t("coming.vote.never")}
          </Label>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button ref={yes} variant="outline" onClick={() => go_(never)}>
          {x.t(vote === "failed" ? "coming.vote.retry" : "coming.vote.send")}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            setNever(false);
            setVote("idle");
          }}
        >
          {x.t("coming.vote.cancel")}
        </Button>
      </div>
    </div>
  );
}

export function ComingPage({
  id,
  ask = false,
  go,
}: {
  id: string | undefined;
  /** The page opens with its vote's question showing. */
  ask?: boolean;
  go: (s: Screen, at?: At) => void;
}) {
  const x = useText();
  const entry = (id === undefined ? undefined : comingOf(id)) ?? COMING[0];
  const others = inStage(entry.stage).filter((c) => c.id !== entry.id);
  const name = x.t(`coming.${entry.id}.name`);
  return (
    <Page title={name}>
      {/* Keyed by the entry, so the vote of one never stands on another. */}
      <div key={entry.id} className="mx-auto flex w-full max-w-xl flex-col gap-4 px-6 py-10">
        <Mascot pose="hi" className="size-14" />
        <p className="text-xs text-muted-foreground">{x.t(`coming.line.${entry.stage}`)}</p>
        <h2 className="text-lg font-semibold">{x.t(`coming.${entry.id}.heading`)}</h2>
        <p className="text-sm text-muted-foreground">{x.t(`coming.${entry.id}.body`)}</p>
        <ul
          aria-label={x.t("coming.points")}
          className="flex list-disc flex-col gap-1 ps-5 text-sm text-muted-foreground"
        >
          <li>{x.t(`coming.${entry.id}.point1`)}</li>
          <li>{x.t(`coming.${entry.id}.point2`)}</li>
        </ul>
        <WantThis id={entry.id} name={name} startAsking={ask} go={go} />
        {others.length === 0 ? null : (
          <p className="text-xs text-muted-foreground">
            <span>{x.t(`coming.also.${entry.stage}`)}</span>{" "}
            {joined(
              x.lang,
              others.map((c) => x.t(`coming.${c.id}.name`)),
            ).map((piece, i) => {
              const said = piece.map((part) =>
                typeof part === "string" ? (
                  part
                ) : (
                  <Button
                    key={part}
                    variant="link"
                    className="h-auto min-h-0 p-0 text-xs font-normal text-inherit underline"
                    onClick={() => go("coming", { coming: others[part]!.id })}
                  >
                    {x.t(`coming.${others[part]!.id}.name`)}
                  </Button>
                ),
              );
              return piece.length === 1 ? (
                <Fragment key={i}>{said}</Fragment>
              ) : (
                <span key={i} className="whitespace-nowrap">
                  {said}
                </span>
              );
            })}
          </p>
        )}
      </div>
    </Page>
  );
}

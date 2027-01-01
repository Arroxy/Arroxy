// What a pressed word or line means where it is said, over the tabs.
import { ArrowLeft, MessageCircleQuestion, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useText } from "@/i18n";
import { useAnswer } from "@/store";
import { AnswersModel } from "../../settings/ai/ModelPicker";
import { SaveAnswer } from "../notes/SaveNote";
import { useRoom } from "../room/room";
import {
  CopyWords,
  GoesTo,
  IntoPick,
  NoAi,
  NotWhole,
  useAnswerer,
  useAsk,
  Writing,
} from "./asking";
import type { Explaining } from "./useExplain";
import { MomentButton, Words } from "./Words";

export function Explained({
  of,
  onBack,
  onMore,
}: {
  of: Explaining;
  onBack: () => void;
  /** More was asked about it, in the chat. */
  onMore: () => void;
}) {
  const x = useText();
  const { file } = useRoom();
  const { none, gone } = useAnswerer();
  const answer = useAnswer(of.id);
  const { line, word, into } = of;
  const said = line.text;
  const waits = of.asking || (of.id !== undefined && answer === undefined);
  return (
    <div className="flex flex-col gap-4 px-5 py-3">
      <Button
        size="sm"
        variant="ghost"
        autoFocus
        className="-ms-2 self-start text-muted-foreground"
        onClick={onBack}
      >
        <ArrowLeft aria-hidden className="rtl:-scale-x-100" />
        {x.t("text.sides.chat")}
      </Button>
      <blockquote className="border-s-2 border-primary ps-3 text-sm leading-6 text-muted-foreground">
        <p dir="auto" lang={of.of.language}>
          {word === undefined ? (
            said
          ) : (
            <>
              {said.slice(0, word.from)}
              <strong className="text-foreground">{said.slice(word.from, word.to)}</strong>
              {said.slice(word.to)}
            </>
          )}{" "}
          <MomentButton at={line.at} />
        </p>
      </blockquote>
      {/* What an AI said stays, though it was removed since. */}
      {answer ? (
        <>
          {answer.text === "" ? null : <Words text={answer.text} language={answer.language} />}
          {answer.state === "writing" ? <Writing a={answer} /> : null}
          <NotWhole a={answer} onAgain={(told) => of.ask(undefined, told)} />
          {(answer.state === "stopped" || answer.state === "failed") && !gone ? (
            <div className="flex flex-col items-start gap-1">
              <AnswersModel />
              <GoesTo quiet={answer.state === "failed"} />
            </div>
          ) : null}
          {answer.state === "done" ? (
            <>
              <span className="-ms-2 self-start">
                <SaveAnswer of={answer} />
              </span>
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">
                  {x.t("text.ask.by", { by: answer.madeWith })}
                </span>
                <CopyWords text={answer.text} />
                {none ? null : <IntoPick value={into} onPick={(to) => of.ask(to)} />}
                <AnswersModel />
                {of.other && !none ? (
                  <Button size="xs" variant="outline" onClick={() => of.ask()}>
                    <RotateCw aria-hidden />
                    {x.t("text.ask.again")}
                  </Button>
                ) : null}
              </div>
              <GoesTo quiet={!of.other && !none} />
              {none ? null : <More of={of} onSent={onMore} file={file.of} />}
            </>
          ) : null}
        </>
      ) : waits ? null : none ? (
        <NoAi>{x.t("text.ask.forExplain")}</NoAi>
      ) : (
        // Nothing was asked yet, or it was refused: who would answer is said before the press.
        <div className="flex flex-col items-start gap-3">
          {into === undefined ? (
            <>
              <p className="text-sm">{x.t("text.ask.whichLanguage")}</p>
              <IntoPick
                value={undefined}
                says={x.t("text.ask.language")}
                variant="default"
                onPick={(to) => of.ask(to)}
              />
            </>
          ) : (
            <Button size="sm" onClick={() => of.ask()}>
              <MessageCircleQuestion aria-hidden />
              {x.t("text.explain")}
            </Button>
          )}
          <AnswersModel />
          <GoesTo />
        </div>
      )}
    </div>
  );
}

/**
 * Goes on about it in the chat, which `onSent` shows.  The question names the line
 * by its time alone: its words are a stranger's, and would go as the person's own,
 * so the core gives the AI those, with what was said of them, apart.
 */
function More({
  of: { id, line, more: typed, setMore: setTyped },
  file,
  onSent,
}: {
  of: Explaining;
  file: Parameters<typeof useAsk>[0];
  onSent: () => void;
}) {
  const x = useText();
  const ask = useAsk(file);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const question = typed.trim();
        if (question === "") return;
        const time = x.moment(line.at);
        void ask({
          question: x.t("text.ask.about", { time, question }),
          ...(id === undefined ? {} : { about: { _tag: "ai_answer", id } }),
        }).then((sent) => (sent === undefined ? undefined : onSent()));
      }}
    >
      <Input
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        aria-label={x.t("text.ask.more")}
        placeholder={x.t("text.ask.more")}
      />
    </form>
  );
}

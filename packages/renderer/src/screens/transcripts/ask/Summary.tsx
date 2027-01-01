// What the open video says, in short, each point with its moment.
import { RotateCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useText } from "@/i18n";
import { useAnswers } from "@/store";
import { AnswersModel } from "../../settings/ai/ModelPicker";
import { useRoom } from "../room/room";
import { SaveAnswer } from "../notes/SaveNote";
import {
  CopyWords,
  GoesTo,
  IntoPick,
  NoAi,
  NotWhole,
  useAnswerer,
  useAsk,
  useInto,
  useIsOver,
  Writing,
} from "./asking";
import { Words } from "./Words";

export function Summary() {
  const x = useText();
  const { file } = useRoom();
  const all = useAnswers(file.of, "summary");
  const ask = useAsk(file.of);
  const { none, gone } = useAnswerer();
  const isOver = useIsOver();
  const { into, setInto } = useInto();
  if (all === undefined) return null;
  const whole = all.findLast((a) => a.state === "done");
  // One asked for since shows as it is written; ended before its end, it gives way to a whole one,
  // and with nothing of it written and its trouble over, to asking anew.
  const last = all.findLast((a) => a.state !== "done");
  const since = last && last.text === "" && isOver(last) ? undefined : last;
  const shown =
    since && (!whole || (since.state === "writing" && since.text !== "")) ? since : whole;
  const write = (language: string | undefined) =>
    void ask({ summary: true, ...(language === undefined ? {} : { language }) });
  if (!shown || (gone && shown.text === "")) {
    if (none) return <NoAi>{x.t("text.ask.forSummary")}</NoAi>;
    const button = (
      <>
        <Sparkles aria-hidden />
        {x.t("text.ask.write")}
      </>
    );
    return (
      <div className="m-auto flex max-w-sm flex-col items-center gap-3 p-6 text-center">
        <Sparkles aria-hidden className="size-8 stroke-1 text-muted-foreground" />
        <div>
          <p className="text-sm font-medium">{x.t("text.ask.forSummary")}</p>
          <p className="text-xs text-muted-foreground">{x.t("text.ask.summaryHint")}</p>
        </div>
        {into === undefined ? (
          <IntoPick value={undefined} says={button} variant="default" onPick={write} />
        ) : (
          <Button size="sm" onClick={() => write(into)}>
            {button}
          </Button>
        )}
        <span className="flex max-w-full flex-wrap items-center justify-center">
          {into === undefined ? null : <IntoPick value={into} onPick={setInto} />}
          <AnswersModel />
        </span>
        <GoesTo />
      </div>
    );
  }
  const going = since?.state === "writing";
  const language = shown.language ?? into;
  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 flex min-h-10 flex-wrap items-center gap-1 border-b bg-background px-3 py-1">
        {going ? (
          <Writing a={since} />
        ) : (
          <>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={x.t("text.ask.anew")}
              title={x.t("text.ask.anew")}
              disabled={none}
              onClick={() => write(language)}
            >
              <RotateCw aria-hidden />
            </Button>
            <IntoPick value={language} onPick={write} />
            <AnswersModel />
            <span className="ms-auto" />
            <CopyWords text={shown.text} />
          </>
        )}
      </div>
      <div className="flex flex-col gap-4 px-5 py-4">
        {since && !going ? <NotWhole a={since} /> : null}
        {shown.text === "" ? null : <Words text={shown.text} language={shown.language} />}
        {going || shown.text === "" ? null : (
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">{x.t("text.ask.by", { by: shown.madeWith })}</span>
            <SaveAnswer of={shown} />
          </div>
        )}
        {(none && !gone) || going ? null : <GoesTo quiet={since?.state === "failed"} />}
      </div>
    </div>
  );
}

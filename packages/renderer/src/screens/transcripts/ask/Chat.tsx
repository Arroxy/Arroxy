// Questions about the open video, answered from what it says.
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Sparkles, SquarePen } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@/components/ui/input-group";
import { useText } from "@/i18n";
import { type Action, useAnswers, useChat } from "@/store";
import { useAct } from "@/view/action";
import { useReady } from "@/view/yours";
import { AnswersModel } from "../../settings/ai/ModelPicker";
import { useLeft } from "../room/left";
import { nameOf } from "../room/playing";
import { useRoom } from "../room/room";
import { SaveAnswer } from "../notes/SaveNote";
import { CopyWords, GoesTo, NoAi, NotWhole, useAnswerer, useAsk, Writing } from "./asking";
import type { SideProps } from "./sides";
import { Words } from "./Words";

export function Chat({ focused }: SideProps) {
  const x = useText();
  const { file } = useRoom();
  const chat = useChat(file.of);
  const answers = useAnswers(file.of, "question");
  const ask = useAsk(file.of);
  const { none } = useAnswerer();
  const ready = useReady().filter((q) => q.shown);
  const [typed = "", setTyped] = useLeft(nameOf(file.of), "question", "");
  const anew = chat?.actions.find((a) => a.code === "new_chat");

  // What is written shows as it comes, unless the person has scrolled away from it.
  const [page, setPage] = useState<HTMLDivElement | null>(null);
  const follows = useRef(true);
  useEffect(() => {
    const box = page?.parentElement;
    if (!page || !box) return;
    const scrolled = () => {
      follows.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    };
    const grown = new ResizeObserver(() => {
      if (follows.current) box.scrollTop = box.scrollHeight;
    });
    grown.observe(page);
    grown.observe(box);
    box.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      grown.disconnect();
      box.removeEventListener("scroll", scrolled);
    };
  }, [page]);
  const last = answers?.at(-1);

  if (chat === undefined || chat === null || answers === undefined) return null;
  if (none && answers.length === 0) return <NoAi>{x.t("text.ask.forChat")}</NoAi>;
  const busy = last?.state === "writing";
  const send = async (question: string) => {
    if (question.trim() === "" || busy || none) return;
    follows.current = true;
    // One of the ready ones leaves what is being typed.
    const own = question === typed;
    if (own) setTyped("");
    // What couldn't be asked isn't to be typed again.
    if ((await ask({ question })) === undefined && own)
      setTyped((now) => (now === "" ? question : now));
  };
  return (
    <div ref={setPage} className="flex min-h-full shrink-0 flex-col">
      {anew === undefined ? null : (
        <div className="sticky top-0 z-10 flex justify-end bg-background px-3 pt-2 pb-1">
          <NewChat action={anew} count={answers.length} />
        </div>
      )}
      <div className="flex flex-1 flex-col gap-5 px-5 py-3">
        {answers.length > 0 ? null : (
          <div className="flex flex-col gap-3 pt-1">
            <p className="text-sm text-muted-foreground">{x.t("text.ask.chatHint")}</p>
            <div className="flex flex-wrap gap-1.5">
              {ready.map((q) => (
                <Button
                  key={q.key}
                  size="sm"
                  variant="outline"
                  className="max-w-full"
                  title={q.ask}
                  onClick={() => void send(q.ask)}
                >
                  <span className="truncate">{q.name}</span>
                </Button>
              ))}
            </div>
          </div>
        )}
        {answers.map((a) => (
          <div key={a.ref.id} className="flex flex-col gap-2.5">
            <div className="ms-10 min-w-0 self-end rounded-2xl bg-muted px-3.5 py-2 text-sm">
              <p dir="auto" className="break-words whitespace-pre-wrap">
                {a.question}
              </p>
            </div>
            {a.text === "" ? null : <Words text={a.text} />}
            {a.state === "writing" ? <Writing a={a} /> : null}
            <NotWhole a={a} past={a !== last} />
            {a.state === "writing" || a.text === "" ? null : (
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">{x.t("text.ask.by", { by: a.madeWith })}</span>
                <CopyWords text={a.text} />
                <SaveAnswer of={a} />
              </div>
            )}
          </div>
        ))}
      </div>
      <form
        className="sticky bottom-0 flex flex-col gap-2 bg-background px-4 pt-2 pb-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(typed);
        }}
      >
        <InputGroup>
          <InputGroupTextarea
            rows={1}
            autoFocus={focused}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={x.t("text.ask.ask")}
            aria-label={x.t("text.ask.ask")}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void send(typed);
            }}
            className="max-h-40 min-h-9"
          />
          <InputGroupAddon align="block-end">
            <AnswersModel />
            {answers.length === 0 || ready.length === 0 ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={x.t("text.ask.ready")}
                      title={x.t("text.ask.ready")}
                      disabled={busy || none}
                    />
                  }
                >
                  <Sparkles aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-max max-w-72 min-w-40">
                  {ready.map((q) => (
                    <DropdownMenuItem key={q.key} title={q.ask} onClick={() => void send(q.ask)}>
                      <span className="truncate">{q.name}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              type="submit"
              size="icon-sm"
              className="ms-auto shrink-0 rounded-full"
              aria-label={x.t("text.ask.send")}
              title={x.t("text.ask.send")}
              disabled={typed.trim() === "" || busy || none}
            >
              <ArrowUp aria-hidden />
            </Button>
          </InputGroupAddon>
        </InputGroup>
        {/* The last answer says itself what stands in the way. */}
        <GoesTo quiet={last?.state === "failed"} />
      </form>
    </div>
  );
}

function NewChat({ action, count }: { action: Action; count: number }) {
  const x = useText();
  const act = useAct();
  const [asks, setAsks] = useState(false);
  return (
    <>
      <Button size="xs" variant="ghost" onClick={() => setAsks(true)}>
        <SquarePen aria-hidden />
        {x.t("text.ask.newChat")}
      </Button>
      <Dialog open={asks} onOpenChange={setAsks}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{x.t("text.ask.newTitle")}</DialogTitle>
            <DialogDescription>{x.t("text.ask.newBody", { count })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsks(false)}>
              {x.t("text.ask.newNo")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setAsks(false);
                void act(action);
              }}
            >
              {x.t("text.ask.newYes")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// The question before many transcripts are made, before an AI translates them, or
// before the first model is got (askFirst.ts): what it takes, and that it can be stopped.
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useText } from "@/i18n";
import { useGoes, useModelSays } from "@/screens/settings/ai/ModelPicker";
import type { Action } from "@/store";
import { type AiAsked, asking } from "./askFirst";

/** Whether `a` asks no site for captions first: a transcript from the sound, made again in another language too, or one of a file of the person's own. */
const onlyHears = (a: Action): boolean => {
  const call = a.call as
    | {
        readonly batch?: ReadonlyArray<{
          readonly ref?: { readonly _tag?: string };
          readonly patch?: { readonly makeText?: { readonly fromSound?: boolean } };
        }>;
      }
    | undefined;
  const one = call?.batch?.[0];
  return one?.ref?._tag === "found_file" || one?.patch?.makeText?.fromSound === true;
};

/** Mounted once, over every screen. */
export function AskFirst() {
  const x = useText();
  const q = asking.use()[0];
  if (q === undefined) return null;
  if ("who" in q) return <AskWho key={q.id} of={q.who} answer={q.answer} />;
  const { size, model, action } = q;
  const sound = onlyHears(action);
  const ai = size?.ai;
  const some = ai !== undefined && ai.videos < size!.videos;
  return (
    <Dialog key={q.id} open onOpenChange={(open) => !open && q.answer(false)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {size === undefined
              ? x.t("making.ask.model")
              : x.t(some ? "making.ask.again" : ai ? "making.ask.translate" : "making.ask.many", {
                  count: size.videos,
                })}
          </DialogTitle>
          <DialogDescription>
            {ai
              ? x.t("making.ask.byAi", { some, count: ai.videos, costs: ai.costs === true })
              : x.t(sound ? "making.ask.sound" : "making.ask.captions")}
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y rounded-xl border text-sm">
          {ai ? <Who of={ai} /> : null}
          {size === undefined ? null : (
            <Fact
              name={x.t(ai ? "making.ask.long" : "making.ask.length")}
              more={x.t(sound || ai ? "making.ask.goOnSound" : "making.ask.goOn")}
            >
              {x.joined([
                size.length === 0
                  ? undefined
                  : x.t("making.ask.hours", { count: Math.round(size.length / 3.6e6) }),
                size.unknownLength === undefined
                  ? undefined
                  : x.t("making.ask.unknown", { count: size.unknownLength }),
              ])}
            </Fact>
          )}
          {model === undefined ? null : (
            <Fact name={x.t("making.ask.first")} more={x.t("making.ask.once")}>
              {x.t("making.ask.size", { model: model.name, size: x.bytes(model.most) })}
            </Fact>
          )}
        </dl>
        <p className="text-xs text-muted-foreground">{x.t("making.ask.stop")}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => q.answer(false)}>
            {x.t("common.cancel")}
          </Button>
          <Button onClick={() => q.answer(true)}>
            {ai
              ? x.t(some ? "making.again" : "text.translate.button")
              : x.t("making.ask.yes", { count: size?.videos ?? action.reach?.count ?? 1 })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Before a question about a video goes to another AI than the page named, or to one that can cost money since. */
function AskWho({ of, answer }: { of: AiAsked; answer: (yes: boolean) => void }) {
  const x = useText();
  return (
    <Dialog open onOpenChange={(open) => !open && answer(false)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{x.t("making.ask.who", { name: of.name })}</DialogTitle>
          <DialogDescription>
            {x.t("making.ask.whoNow", { costs: of.costs === true })}
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y rounded-xl border text-sm">
          <Who of={of} />
        </dl>
        <DialogFooter>
          <Button variant="outline" onClick={() => answer(false)}>
            {x.t("common.cancel")}
          </Button>
          <Button onClick={() => answer(true)}>{x.t("text.ask.send")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Which AI it is, and where the words go. */
function Who({ of }: { of: AiAsked }) {
  const x = useText();
  const says = useModelSays(of.pick);
  const { says: goesTo } = useGoes(of.pick);
  return (
    <Fact name={x.t("making.ask.ai")} more={goesTo}>
      {says === "" ? of.name : says}
    </Fact>
  );
}

function Fact({
  name,
  more,
  children,
}: {
  name: string;
  more?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-x-4 gap-y-0.5 px-4 py-2.5 sm:flex-row sm:items-baseline">
      <dt className="w-32 shrink-0 text-muted-foreground">{name}</dt>
      <dd className="min-w-0 flex-1 font-medium">
        {children}
        {more === undefined ? null : (
          <span className="block text-xs font-normal text-muted-foreground">{more}</span>
        )}
      </dd>
    </div>
  );
}

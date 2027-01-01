// What Summary, Chat and Explain share: who answers and what of the video goes
// there, in which language, sending what is asked, and why an answer isn't whole.
import { type ReactNode, useState } from "react";
import {
  Check,
  Copy,
  Languages as LanguagesIcon,
  RotateCw,
  Settings2,
  Sparkles,
  Square,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { type AiAnswer, type AiService, type FileOwner, useAiServices, useStore } from "@/store";
import { useAct } from "@/view/action";
import { useGo } from "@/view/nav";
import { unsavedBy, unsavedIn, unsavedToast } from "@/view/refused";
import { useYours } from "@/view/yours";
import { LanguageNames } from "../../settings/ai/LanguageNames";
import {
  AnswersModel,
  type ModelPicked,
  type ToldOf,
  useGoes,
} from "../../settings/ai/ModelPicker";
import { isOver, useStanding } from "../../settings/ai/standing";
import { type AiAsked, askWho } from "../make/askFirst";

const useSetting = <T,>(key: string) => {
  const setting = useStore().settings.find((r) => r.ref.key === key);
  return { setting, value: (setting?.spec as { readonly value?: T } | undefined)?.value };
};

/** Who answers as it is set now; `none` while nobody does, as the person picked no model or the one picked is `gone`, its service removed; `pick` tells one pick from another. */
export const useAnswerer = (): {
  readonly none: boolean;
  readonly gone: boolean;
  readonly pick: string;
  readonly of: AiService | undefined;
} => {
  const { setting, value } = useSetting<ModelPicked>("answers_model");
  const services = useAiServices();
  const of = services?.find((s) => s.ref.id === value?.service);
  const gone = value !== undefined && services !== undefined && of === undefined;
  const none = setting !== undefined && (value === undefined || gone);
  return { none, gone, pick: JSON.stringify(value), of };
};

/** Whether why an answer isn't whole says nothing any more, since whoever is picked now can answer. */
export const useIsOver = () => {
  const { of } = useAnswerer();
  return (a: AiAnswer): boolean =>
    a.state === "failed" &&
    of?.state === "ready" &&
    (isOver(a.trouble, true) ||
      // Any other failure stands until the AI was looked at again and found well.
      (a.trouble === "failed" && of.checked !== undefined && of.checked > a.at));
};

/**
 * Asks about a file's text: the answer's id, or undefined where a toast said why
 * not, or the person didn't want it asked of whoever would answer now.  `told`:
 * who the button named, where that isn't what `GoesTo` says.
 */
export const useAsk = (of: FileOwner) => {
  const s = useStore();
  const says = useGoes(useSetting<ModelPicked>("answers_model").value).told;
  return async (ask: object, told: ToldOf | undefined = says): Promise<string | undefined> => {
    try {
      for (let named = told; ;) {
        const patch = { ask: { ...ask, ...(named === undefined ? {} : { told: named }) } };
        const sent = await s.edit([{ ref: { _tag: "ai_chat", of }, patch }] as never);
        const skip = sent?.results[0]?.skipped.find((k) => k.code === "ask_unconfirmed");
        const who = (skip?.params as { readonly ai?: AiAsked } | undefined)?.ai;
        if (who !== undefined) {
          if (!(await askWho(who))) return undefined;
          named = { pick: who.pick, ...(who.costs === true && { costs: true }) };
          continue;
        }
        const no = unsavedIn(sent);
        if (no !== undefined) s.toast(unsavedToast(no));
        const created = sent?.results[0]?.created as { readonly id?: string } | undefined;
        return created?.id;
      }
    } catch (e) {
      s.toast(unsavedToast(unsavedBy(e)));
      return undefined;
    }
  };
};

/** In place of asking, while no AI is set up or picked: what one is for and how to get one. */
export function NoAi({ children }: { children: ReactNode }) {
  const x = useText();
  const go = useGo();
  const can = (useAiServices() ?? []).some((s) => s.offers > 0);
  const { gone } = useAnswerer();
  return (
    <div className="m-auto flex max-w-sm flex-col items-center gap-3 p-6 text-center">
      <Sparkles aria-hidden className="size-8 stroke-1 text-muted-foreground" />
      <p className="text-sm font-medium">{children}</p>
      <p className="text-xs text-muted-foreground">
        {x.t(gone ? "settings.ai.serviceGone" : "text.ask.pickFirst")}
      </p>
      {can ? <AnswersModel size="sm" /> : null}
      <Button
        size="sm"
        variant={can ? "ghost" : "default"}
        onClick={() => go("settings", { settings: "ai" })}
      >
        <Settings2 aria-hidden />
        {x.t("settings.ai.setUp")}
      </Button>
    </div>
  );
}

/** Where the video's words go once something is asked, and that it may cost money; none while nobody is picked. */
export const useGoesTo = (): string | undefined =>
  useGoes(useSetting<ModelPicked>("answers_model").value).says;
/** The same with what that may cost, and what stands in its way now. */
export function GoesTo({
  quiet = false,
}: {
  /** Without what stands in the way, where something else says it. */ quiet?: boolean;
}) {
  const x = useText();
  const act = useAct();
  const go = useGo();
  const standing = useStanding();
  const { of, gone } = useAnswerer();
  const says = useGoesTo();
  // The picker stands over it.
  if (gone && !quiet) return <Gone />;
  if (of === undefined) return null;
  const check = of.actions.find((a) => a.code === "check_service");
  return (
    <div className="flex flex-col gap-2">
      {quiet || of.state === "ready" || of.state === "checking" ? null : (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border px-3 py-2 text-start text-sm"
        >
          <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1 basis-40">
            {x.t("settings.ai.standsAs", { name: of.message, state: standing(of) })}
          </span>
          {check === undefined ? null : (
            <Button size="xs" variant="outline" onClick={() => void act(check)}>
              {x.t("text.ask.lookAgain")}
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={() => go("settings", { settings: "ai" })}>
            {x.t("settings.ai.open")}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{says}</p>
    </div>
  );
}

/** The AI picked was removed: another is to be picked before anything is asked; with `picks`, here. */
function Gone({ picks = false }: { picks?: boolean }) {
  const x = useText();
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border px-3 py-2 text-start text-sm"
    >
      <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
      <span className="min-w-0 flex-1 basis-40">{x.t("settings.ai.serviceGone")}</span>
      {picks ? <AnswersModel size="sm" /> : null}
    </div>
  );
}

/** The language a summary or an explanation comes in: the first of the person's, or the one picked here since, `was` where it was left. */
export const useInto = (was?: string) => {
  const [first] = useYours();
  const [picked, setPicked] = useState(was);
  return { into: picked ?? first, setInto: setPicked };
};
export function IntoPick({
  value,
  says,
  variant = "ghost",
  onPick,
}: {
  value: string | undefined;
  /** The button's words while no language is known; it asks for one as it is pressed. */
  says?: ReactNode;
  variant?: "ghost" | "default";
  onPick: (language: string) => void;
}) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const shown = value === undefined ? x.t("text.ask.language") : x.name.language(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size={says === undefined ? "xs" : "sm"}
            variant={variant}
            className="min-w-0"
            aria-label={
              says === undefined ? x.t("text.ask.writtenIn", { language: shown }) : undefined
            }
          />
        }
      >
        {says ?? (
          <>
            <LanguagesIcon aria-hidden />
            <span className="truncate">{shown}</span>
          </>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] gap-1 p-1">
        {value === undefined ? (
          <p className="px-2 py-1.5 text-sm font-medium">{x.t("text.ask.whichLanguage")}</p>
        ) : null}
        <LanguageNames
          now={value}
          pick={(language) => {
            setOpen(false);
            // The one it is in already is nothing to write anew.
            if (language !== value) onPick(language);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** That an answer is being written, by whom, with Stop. */
export function Writing({ a }: { a: AiAnswer }) {
  const x = useText();
  const act = useAct();
  const stop = a.actions.find((o) => o.code === "stop_answer");
  return (
    <p className="flex min-h-7 items-center gap-2 text-xs text-muted-foreground">
      <span role="status" className="flex min-w-0 items-center gap-2">
        <Spinner className="size-3.5" />
        <span className="min-w-0">
          {x.t(a.text === "" ? "text.ask.reading" : "text.ask.writing", { by: a.madeWith })}
        </span>
      </span>
      {stop === undefined ? null : (
        <Button size="xs" variant="outline" onClick={() => void act(stop)}>
          <Square aria-hidden className="fill-current" />
          {x.t("text.ask.stop")}
        </Button>
      )}
    </p>
  );
}

/** Why an answer isn't whole, with Ask again; of a text too long for its model, with one that can read it. */
export function NotWhole({
  a,
  past = false,
  onAgain,
}: {
  a: AiAnswer;
  /** More was asked after it, so it only says why. */
  past?: boolean;
  /** Asks again, where the page follows one answer alone; `told` as `useAsk`'s. */
  onAgain?: (told?: ToldOf) => void;
}) {
  const x = useText();
  const s = useStore();
  const go = useGo();
  const ask = useAsk(a.of as FileOwner);
  const { setting } = useSetting("answers_model");
  const other = useGoes(a.instead?.model as ModelPicked | undefined);
  const again = a.actions.find((o) => o.code === "ask_again");
  const { gone } = useAnswerer();
  const over = useIsOver()(a);
  if (a.state === "writing" || a.state === "done") return null;
  const why =
    a.state === "stopped"
      ? x.t("text.ask.stopped")
      : x.t(`text.ask.trouble.${a.trouble ?? "failed"}`, {
          by: a.madeWith,
          defaultValue: x.t("text.ask.trouble.failed", { by: a.madeWith }),
        });
  if (past) return <p className="text-xs text-muted-foreground">{why}</p>;
  const { instead } = a;
  const askAgain = (told?: ToldOf) => {
    if (onAgain !== undefined) return onAgain(told);
    const call = again?.call as
      | { readonly batch?: ReadonlyArray<{ readonly patch?: { readonly ask?: object } }> }
      | undefined;
    const was = call?.batch?.[0]?.patch?.ask;
    return was && ask(was, told);
  };
  const use = async () => {
    try {
      const no = unsavedIn(
        await s.edit([{ ref: setting!.ref, patch: { value: instead!.model } }] as never),
      );
      if (no !== undefined) return s.toast(unsavedToast(no));
      await askAgain(other.told);
    } catch (e) {
      s.toast(unsavedToast(unsavedBy(e)));
    }
  };
  // Asking again would come to nothing.
  if (gone) return <Gone picks />;
  if (a.state !== "failed" || over)
    return (
      <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {over ? null : why}
        {again === undefined ? null : (
          <Button size="xs" variant="outline" onClick={() => void askAgain()}>
            <RotateCw aria-hidden />
            {x.t("text.ask.again")}
          </Button>
        )}
      </p>
    );
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-lg border px-3 py-2.5 text-sm"
    >
      <p className="flex items-start gap-2">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          {why}
          {instead === undefined ? null : ` ${x.t("text.ask.canRead", { name: instead.name })}`}
          {/* Its button asks at once. */}
          {other.says === undefined ? null : ` ${other.says}`}
        </span>
      </p>
      <span className="flex flex-wrap gap-2">
        {instead === undefined || setting === undefined ? null : (
          <Button size="sm" onClick={() => void use()}>
            {x.t("text.ask.use", { name: instead.name })}
          </Button>
        )}
        {again === undefined ? null : (
          <Button size="sm" variant="outline" onClick={() => void askAgain()}>
            <RotateCw aria-hidden />
            {x.t("text.ask.again")}
          </Button>
        )}
        {a.trouble !== "too_long" ? (
          <Button size="sm" variant="ghost" onClick={() => go("settings", { settings: "ai" })}>
            {x.t("settings.ai.open")}
          </Button>
        ) : null}
      </span>
    </div>
  );
}

export function CopyWords({ text }: { text: string }) {
  const x = useText();
  const [copied, setCopied] = useState(false);
  const says = x.t(copied ? "text.copied" : "text.copy");
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={says}
      title={says}
      onBlur={() => setCopied(false)}
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {},
        )
      }
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
    </Button>
  );
}

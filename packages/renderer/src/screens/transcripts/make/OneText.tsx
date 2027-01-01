// One file's transcript to be made: the button with what it takes, how far it
// is, which language is spoken where Arroxy can't tell, and why it ended
// without one.  What can be done is what the core offers on the file.
import type { ReactNode } from "react";
import { AudioLines, Hourglass, TriangleAlert } from "lucide-react";
import { DownloadProgress } from "@/components/download-progress";
import { Bar } from "@/components/task-bits";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { WorkingButton } from "@/components/working-button";
import { useText } from "@/i18n";
import { type Action, type Result, useTextModels } from "@/store";
import { useAct, useActionText } from "@/view/action";
import { windowName } from "@/view/language";
import { slotOf } from "@/view/slots";
import { firstModel, sizeTold } from "./askFirst";
import { LanguagePick, useSpoken, useSpokenHint } from "./LanguagePick";
import { goesOn, speechOf, useWorkWords, waits, type Work } from "./words";

/** A file as this shows it: a download's result, or one of the person's own with what its thing offers on it. */
export interface ToMake {
  readonly actions: ReadonlyArray<Action>;
  readonly makingText?: Result["makingText"];
}
const by = (of: ToMake, code: string) =>
  of.actions.find((a) => a.code === code && a.unavailable === undefined);

/** Whether there is anything to show of it: a transcript can be made of it, or one is under way. */
export const canMake = (of: ToMake): boolean =>
  speechOf(of.makingText) !== undefined ||
  by(of, "make_text") !== undefined ||
  by(of, "text_from_sound") !== undefined;

/** Whether one is being made of it. */
export const isMaking = (of: Pick<ToMake, "makingText">): boolean => {
  const work = speechOf(of.makingText);
  return work !== undefined && goesOn(work);
};

/** In the place of a transcript that isn't there. */
export function OneText({ of }: { of: ToMake }) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const words = useWorkWords();
  const model = firstModel(useTextModels());
  const work = speechOf(of.makingText);
  if (work !== undefined && goesOn(work)) return <Going of={of} work={work} />;
  const make = by(of, "make_text");
  const sound = by(of, "text_from_sound");
  const main = make ?? sound;
  const press = (a: Action) => act(model === undefined ? a : sizeTold(a));
  return (
    <div className="flex flex-col items-start gap-3 text-sm">
      {work === undefined ? (
        <div>
          <p className="font-medium">{x.t("making.none")}</p>
          <p className="text-xs text-muted-foreground">
            {x.t(make !== undefined && sound !== undefined ? "making.how" : "making.howSound")}
          </p>
        </div>
      ) : (
        <p role="status" className="flex items-start gap-2">
          {work.why === "stopped" ? null : (
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          )}
          <span className="min-w-0 [overflow-wrap:anywhere]">{words(work)}</span>
        </p>
      )}
      {main === undefined ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <WorkingButton
            key={main.code}
            size="sm"
            icon={<AudioLines aria-hidden />}
            press={() => press(main)}
          >
            {work === undefined || work.why === "stopped" ? label(main) : x.t("making.again")}
          </WorkingButton>
          {work !== undefined && make !== undefined && sound !== undefined ? (
            <WorkingButton key={sound.code} size="sm" variant="outline" press={() => press(sound)}>
              {label(sound)}
            </WorkingButton>
          ) : null}
        </div>
      )}
      {main === undefined || model === undefined ? null : (
        <p className="text-xs text-muted-foreground">
          {x.t("making.takes", { model: model.name, size: x.bytes(model.most) })}
        </p>
      )}
    </div>
  );
}

function Going({ of, work }: { of: ToMake; work: Work }) {
  const x = useText();
  const say = by(of, "say_language");
  if (work.state === "language_needed" && say !== undefined)
    return <Spoken say={say} guess={work.guess} stop={<Stop of={of} />} />;
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm">
      <span className="flex items-start gap-2">
        <Says work={work} />
        <Stop of={of} />
      </span>
      {work.state === "getting_model" ? <Getting /> : null}
      {work.state === "writing" ? (
        <Bar ratio={work.done ?? 0} tone="running" label={x.t("making.one")} />
      ) : null}
    </div>
  );
}

function Says({ work }: { work: Work }) {
  const words = useWorkWords();
  return (
    <>
      {waits(work) ? (
        <Hourglass aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      ) : (
        <Spinner aria-hidden className="mt-0.5 shrink-0" />
      )}
      <span className="min-w-0 flex-1 text-muted-foreground tabular-nums">{words(work)}</span>
    </>
  );
}

/** How much of the model that `does` this work has come. */
export function Getting({ does = "speech" }: { does?: Work["does"] }) {
  const x = useText();
  const model = useTextModels()?.find((m) => m.does === does);
  return model === undefined ? null : (
    <span className="text-xs text-muted-foreground">
      <DownloadProgress progress={model.progress} label={model.message} />
      {x.t("making.once")}
    </span>
  );
}

function Stop({ of }: { of: ToMake }) {
  const x = useText();
  const act = useAct();
  const label = useActionText();
  const stop = by(of, "stop_making_text");
  return stop === undefined ? null : (
    <WorkingButton
      size="xs"
      variant="outline"
      className="shrink-0"
      aria-label={label(stop)}
      press={() => act(stop)}
    >
      {x.t("details.transcript.stop")}
    </WorkingButton>
  );
}

/** Which language they speak, asked with the core's guess from the sound, always named as one. */
function Spoken({ say, guess, stop }: { say: Action; guess: string | undefined; stop: ReactNode }) {
  const x = useText();
  const act = useAct();
  const known = useSpoken();
  const hint = useSpokenHint();
  const slot = slotOf(say, "language");
  if (slot === undefined) return null;
  const answer = (language: string) => act(say, [{ at: slot.at, value: language }]);
  const named = guess === undefined ? undefined : windowName(guess, x.lang);
  const more = guess === undefined ? undefined : hint(known?.get(guess));
  const cant = guess !== undefined && known?.get(guess)?.mark === "none";
  return (
    <div
      role="group"
      aria-label={x.t("making.language.ask")}
      className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4 text-sm"
    >
      <div>
        <p className="font-semibold">
          {named === undefined
            ? x.t("making.language.ask")
            : x.t("making.language.askGuess", { language: named })}
        </p>
        <p className="text-xs text-muted-foreground">
          {x.t(named === undefined ? "making.language.noGuess" : "making.language.guess")}
          {more === undefined ? null : ` ${named}: ${more}.`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {named === undefined || cant ? null : (
          <WorkingButton size="sm" press={() => answer(guess!)}>
            {x.t("making.language.yes", { language: named })}
          </WorkingButton>
        )}
        <LanguagePick
          variant={named === undefined ? "default" : "outline"}
          says={x.t(named === undefined ? "making.language.pick" : "making.language.another")}
          onPick={(l) => void answer(l)}
        />
        <span className="ms-auto">{stop}</span>
      </div>
    </div>
  );
}

/** Over a text that is there, while another is made from its sound, or once that ended without one. */
export function Remaking({ of }: { of: ToMake }) {
  const x = useText();
  const act = useAct();
  const words = useWorkWords();
  const work = speechOf(of.makingText);
  if (work === undefined || work.why === "stopped") return null;
  if (work.state === "language_needed")
    return (
      <div className="border-b p-3">
        <Going of={of} work={work} />
      </div>
    );
  const again = by(of, "text_from_sound");
  return (
    <div className="flex shrink-0 flex-col gap-1 border-b px-4 py-1.5 text-sm">
      <span className="flex items-start gap-2">
        {goesOn(work) ? (
          <>
            <Says work={work} />
            <Stop of={of} />
          </>
        ) : (
          <>
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
            <span role="status" className="min-w-0 flex-1 text-muted-foreground">
              {words(work)}
            </span>
            {again === undefined ? null : (
              <WorkingButton size="xs" variant="outline" press={() => act(again)}>
                {x.t("making.again")}
              </WorkingButton>
            )}
          </>
        )}
      </span>
      {work.state === "writing" ? (
        <Bar ratio={work.done ?? 0} tone="running" label={x.t("making.one")} />
      ) : null}
    </div>
  );
}

/**
 * Beside the language of a text made from the sound: makes it again in the one
 * picked, as where a person said the wrong one.  The text stays until the new
 * one is there.
 */
export function NotSpoken({ of, language }: { of: ToMake; language: string | undefined }) {
  const x = useText();
  const act = useAct();
  const say = by(of, "say_language");
  const slot = say && slotOf(say, "language");
  const work = speechOf(of.makingText);
  return say === undefined || slot === undefined || (work !== undefined && goesOn(work)) ? null : (
    <LanguagePick
      size="xs"
      variant="ghost"
      value={language}
      says={
        language === undefined
          ? x.t("making.language.pick")
          : x.t("making.language.wrong", { language: windowName(language, x.lang) })
      }
      onPick={(l) => void act(say, [{ at: slot.at, value: l }])}
    />
  );
}

/** Beside where a text comes from: makes one from the sound instead, as where the site's is bad. */
export function FromSound({ of }: { of: ToMake }) {
  const act = useAct();
  const label = useActionText();
  const sound = by(of, "text_from_sound");
  const work = speechOf(of.makingText);
  return sound === undefined || (work !== undefined && work.why !== "stopped") ? null : (
    <Button size="xs" variant="ghost" onClick={() => void act(sound)}>
      <AudioLines aria-hidden />
      {label(sound)}
    </Button>
  );
}

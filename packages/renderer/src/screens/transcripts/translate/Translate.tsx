// The translation under each line: the button that asks for one, the bar over
// the text that says into which language it is, who translates and how far it is,
// and what stands under a line that has none; a translation of an earlier text,
// shown alone, has the same bar.  All read the open text (room/room.ts): `under`
// is the language shown.
import { Fragment, useEffect, useState } from "react";
import { Languages, RotateCw, Square, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { useReadable } from "@/lib/readable";
import { shared } from "@/lib/shared";
import { type Action, type TextModel, useOff, useStoreNow, useTextModels } from "@/store";
import { useAct } from "@/view/action";
import { windowName } from "@/view/language";
import { slotOf } from "@/view/slots";
import { keepAgreed, readAgreed } from "@/view/tableColumns";
import { useYours } from "@/view/yours";
import { LanguagesHead } from "../../settings/ai/LanguageNames";
import {
  isSamePick,
  type Picked,
  type ToldOf,
  TranslatorModel,
  useKeepTranslator,
  useTranslator,
} from "../../settings/ai/ModelPicker";
import { isOver, useStanding } from "../../settings/ai/standing";
import { byName, type ModelLanguage } from "../../settings/models/languages";
import { earlierIn, isTranslating, offered, type Room, translationOf, useRoom } from "../room/room";
import { walkList } from "../make/listKeys";
import { nothingToast, whyOf } from "./nothing";

const primary = (tag: string | undefined) => tag?.split("-")[0]?.toLowerCase();
/** The language the text is shown in, under each line or alone. */
const shownIn = ({ under, earlier }: Room) => earlier?.language ?? under;
/** The translation shown, where it is made. */
const madeIn = (room: Room) => room.earlier ?? translationOf(room.file, room.shown, shownIn(room));
/** The work on the translation shown, going on or ended without it. */
const useWork = () => {
  const room = useRoom();
  const into = shownIn(room);
  return room.file.making?.find((w) => w.does === "translation" && w.to === into);
};

/** What fills `slot`, a language's, as one is picked from `Into`: with who translates, where that was picked too, and who it said does. */
export const intoFills = (
  slot: NonNullable<Action["slots"]>[number],
  language: string,
  by: Picked | undefined,
  told?: ToldOf,
) => [
  { at: slot.at, value: language },
  ...(by === undefined ? [] : [{ at: [...slot.at.slice(0, -1), "by"], value: by }]),
  ...(told === undefined ? [] : [{ at: [...slot.at.slice(0, -1), "told"], value: told }]),
];

/** Has the open text translated, into the language it is shown in where none is named. */
const useTranslate = () => {
  const x = useText();
  const now = useStoreNow();
  const room = useRoom();
  const act = useAct();
  const keep = useKeepTranslator();
  const action = offered(room.file, "translate_text");
  const slot = action && slotOf(action, "language");
  if (action === undefined || slot === undefined) return undefined;
  return (
    language: string,
    told: ToldOf | undefined,
    { again = false, by }: { again?: boolean; by?: Picked | undefined } = {},
  ) => {
    // What the core translates is the file's current text.
    if (!room.shown.current) room.showCurrent();
    const was = shownIn(room);
    room.setUnder(language);
    const sent = act(action, [
      ...intoFills(slot, language, by, told),
      ...(again ? [{ at: [...slot.at.slice(0, -1), "again"], value: true }] : []),
    ]);
    void sent.then((r) => keep(by, [r]));
    // A toast says why it was left out, and nothing is under way to be shown.
    void sent.then((r) => {
      const begun = r?.results.every(
        (k) => k.outcome === "changed" || k.skipped.every((s) => whyOf(s) === "under_way"),
      );
      if (begun === true) return;
      room.setUnder(was);
      const nothing = r && nothingToast([r], windowName(language, x.lang), 1);
      if (nothing) now().toast(nothing);
    });
  };
};

/** The model that translates on the core's computer. */
export const useOwnModel = (): TextModel | undefined =>
  useTextModels()?.find((m) => m.does === "translation");

/** A translation that waits for a yes in the bar over the text: into which language, whether in place of the one there is, and by whom, where that was picked and isn't kept. */
interface Asked {
  readonly into: string;
  readonly again: boolean;
  readonly picked?: Picked;
}
const asked = shared<Asked | undefined>(undefined);
/**
 * Has the text done again in the language it is shown in, where that can be: at
 * once by whom the bar over it names, and by another, or at a cost it was asked
 * for without, only on a yes, once the bar has said who that is and where the words go.
 */
const useRedo = () => {
  const room = useRoom();
  const translate = useTranslate();
  const model = useOwnModel();
  const now = useTranslator();
  const work = useWork();
  const into = shownIn(room);
  if (translate === undefined || into === undefined) return undefined;
  const made = madeIn(room);
  const by = now === undefined ? model?.message : now.madeWith;
  // The bar names no cost, so they know of one only where it was asked for with it.
  const knowsCost = work?.state === "unwritten" && work.byCosts === true;
  const same =
    work?.state === "unwritten"
      ? isSamePick(work.by as Picked | undefined, now?.pick ?? "computer")
      : // While there is none, the bar names whoever would make it.
        made === undefined || (by !== undefined && by === made.madeWith);
  return (again = false) =>
    // With nobody to do it, the question says why.
    same && now?.unset !== true && (now?.told?.costs !== true || knowsCost)
      ? translate(into, now?.told, { again })
      : asked.set({ into, again });
};

/** Whether the button that translates stands on an open text. */
export const useTranslates = (): boolean => useOwnModel() !== undefined;

/** How exact the model is in a language, where that isn't good. */
const useLessExact = () => {
  const x = useText();
  return (l: ModelLanguage | undefined): string | undefined =>
    l === undefined || l.mark === "good"
      ? undefined
      : l.wrong === undefined
        ? x.t("settings.models.lessExact")
        : x.t("settings.models.wrong", { wrong: x.number(l.wrong) });
};

/** The button, with the languages it can be read in. */
export function Translate() {
  const x = useText();
  const room = useRoom();
  const translate = useTranslate();
  const [open, setOpen] = useState(room.languages);
  const { file, under, setUnder } = room;
  // What is translated where a translation is read by itself is the file's current text.
  const text =
    room.shown.source === "translated"
      ? (file.texts.find((t) => t.current) ?? room.shown)
      : room.shown;
  const there = (language: string) =>
    translationOf(file, text, language) ?? earlierIn(file, language);
  // One begun before the text was opened shows how far it is.
  const going = file.making?.find((w) => w.does === "translation" && isTranslating(file, w.to))?.to;
  useEffect(() => {
    if (going !== undefined && under === undefined) setUnder(going);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as it is seen; hidden, it stays so
  }, [going]);
  const model = useOwnModel();
  const into = shownIn(room);
  if (model === undefined || (translate === undefined && into === undefined)) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="sm"
            variant="ghost"
            disabled={translate === undefined}
            aria-label={x.t("text.translate.button")}
            title={x.t("text.translate.button")}
          />
        }
      >
        <Languages aria-hidden />
        <span className="hidden @lg:inline">{x.t("text.translate.button")}</span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={x.t("choices.languages.search")}
        className="w-80 max-w-[calc(100vw-2rem)] gap-1 p-1"
      >
        <Into
          made={(language) => there(language) !== undefined}
          earlier={(language) => there(language)?.earlier === true}
          spoken={text.language}
          now={into}
          pick={(language, by, told) => {
            setOpen(false);
            if (there(language) === undefined) return translate?.(language, told, { by });
            if (text !== room.shown) room.showCurrent();
            setUnder(language);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * The languages, the person's own first, then those it is `made` in already; a
 * weak one asks before it begins.  Another translator picked here shows beside
 * them, with where the words go, and goes along with the language: whoever sends
 * it keeps it (`useKeepTranslator`).
 */
export function Into({
  made,
  earlier,
  spoken: said,
  now,
  pick,
}: {
  made: (language: string) => boolean;
  /** Of those, the ones made from an earlier text. */
  earlier?: (language: string) => boolean;
  /** The text's own language, which it isn't translated into; absent for several texts. */
  spoken?: string | undefined;
  /** The one shown. */
  now?: string | undefined;
  /** `by`: who was picked here to translate it, where another was; `told`: who it says does. */
  pick: (language: string, by: Picked | undefined, told: ToldOf | undefined) => void;
}) {
  const x = useText();
  const [picked, setPicked] = useState<Picked>();
  const by = useTranslator(picked);
  const off = useOff();
  const model = useOwnModel();
  const lessExact = useLessExact();
  const [weak, setWeak] = useState<ModelLanguage>();
  const readable = useReadable(weak && `${weak.language} ${by?.says ?? ""} ${by?.goesTo ?? ""}`);
  const other = (
    <TranslatorModel says={x.t("text.translate.other")} picked={picked} onPick={setPicked} />
  );
  const into = (language: string) => pick(language, made(language) ? undefined : picked, by?.told);
  if (model === undefined) return null;
  const withAi = off?.has("ai_sources") === false;
  const own = by?.own !== false;
  if (weak !== undefined)
    return (
      <div role="alert" className="flex flex-col gap-2.5 p-2">
        <p className="flex items-start gap-2 text-sm font-medium">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          {x.t("text.translate.weak", {
            name: model.message,
            language: x.name.language(weak.language),
          })}
        </p>
        {withAi ? (
          <>
            <p className="text-xs text-muted-foreground">
              {by?.says ?? x.t("text.translate.aiBetter")}
            </p>
            {by?.goesTo === undefined ? null : (
              <p className="text-xs text-muted-foreground">{by.goesTo}</p>
            )}
            {other}
          </>
        ) : null}
        {/* The list that had the focus is gone. */}
        <Button
          size="sm"
          autoFocus
          className="aria-disabled:opacity-50"
          disabled={!readable}
          focusableWhenDisabled
          onClick={() => {
            if (own) keepAgreed(weak.language);
            into(weak.language);
          }}
        >
          {x.t(own ? "text.translate.anyway" : "text.translate.button")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setWeak(undefined)}>
          {x.t("text.translate.another")}
        </Button>
      </div>
    );
  const spoken = primary(said);
  return (
    <>
      <LanguageList
        of={model.languages.filter((l) => primary(l.language) !== spoken)}
        made={made}
        now={now}
        about={(l) =>
          earlier?.(l.language)
            ? x.t("text.translate.earlier")
            : own && !made(l.language)
              ? lessExact(l)
              : undefined
        }
        aside={(l) => (made(l.language) ? x.t("text.translate.there") : undefined)}
        // Once a person has agreed to it, it begins at once.
        pick={(l) =>
          own && l.mark !== "good" && !readAgreed().includes(l.language) && !made(l.language)
            ? setWeak(l)
            : into(l.language)
        }
      />
      <div className="flex flex-wrap items-center gap-x-2 border-t px-2 pt-1.5 pb-1 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1">
          {by?.says ?? x.t("text.translate.here", { name: model.message })}
        </span>
        {withAi ? other : null}
        {by?.goesTo === undefined ? null : <p className="basis-full pb-0.5">{by.goesTo}</p>}
      </div>
    </>
  );
}

/** Languages to find by name: the person's own first, then those it is `made` in. */
function LanguageList({
  of,
  made,
  now,
  about,
  aside,
  pick,
}: {
  of: ReadonlyArray<ModelLanguage>;
  made?: (language: string) => boolean;
  now?: string | undefined;
  about?: (l: ModelLanguage) => string | undefined;
  aside?: (l: ModelLanguage) => string | undefined;
  pick: (l: ModelLanguage) => void;
}) {
  const x = useText();
  const [query, setQuery] = useState("");
  const yours = useYours();
  const rank = ({ language }: ModelLanguage) => {
    const at = yours.indexOf(language);
    return at >= 0 ? at - yours.length : made?.(language) === true ? 0 : 1;
  };
  const found = byName(of, x.name.language, x.lang, query, true).toSorted(
    (a, b) => rank(a.l) - rank(b.l),
  );
  // Over the person's own, and over the rest.
  const heads = query.trim() === "" ? found.findIndex(({ l }) => rank(l) >= 0) : 0;
  return (
    <div className="contents" onKeyDown={walkList}>
      <Input
        type="search"
        autoFocus
        className="h-8 text-sm"
        aria-label={x.t("choices.languages.search")}
        placeholder={x.t("choices.languages.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          const top = found[0];
          if (e.key !== "Enter" || e.nativeEvent.isComposing || query.trim() === "") return;
          // Nor does the key press what has the focus next, such as a question's yes.
          e.preventDefault();
          if (top !== undefined) pick(top.l);
        }}
      />
      {found.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {x.t("text.translate.noLanguage")}
        </p>
      ) : (
        <ul className="max-h-72 overflow-y-auto">
          {found.map(({ l, name }, n) => {
            const said = about?.(l);
            const end = aside?.(l);
            return (
              <Fragment key={l.language}>
                {heads > 0 && n === 0 ? <LanguagesHead of="yours" /> : null}
                {heads > 0 && n === heads ? <LanguagesHead of="allLanguages" /> : null}
                <li>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-current={now === l.language ? "true" : undefined}
                    className="h-auto w-full justify-between gap-3 py-1.5 text-start font-normal aria-[current]:bg-primary/10"
                    onClick={() => pick(l)}
                  >
                    <span className="min-w-0">
                      {name}
                      {said === undefined ? null : (
                        <span className="block text-xs whitespace-normal text-muted-foreground">
                          {said}
                        </span>
                      )}
                    </span>
                    {end === undefined ? null : (
                      <span className="shrink-0 text-xs text-muted-foreground">{end}</span>
                    )}
                  </Button>
                </li>
              </Fragment>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Which language the text is in, where neither its site nor its file says. */
function SpokenIn({ pick }: { pick: (language: string) => void }) {
  const x = useText();
  const model = useOwnModel();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="xs" variant="outline" />}>
        <Languages aria-hidden />
        {x.t("text.translate.which")}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={x.t("text.translate.which")}
        className="w-72 gap-1 p-1"
      >
        <LanguageList
          of={model?.languages ?? []}
          pick={(l) => {
            setOpen(false);
            pick(l.language);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Over the text while a translation is shown. */
export function TranslationHead() {
  const x = useText();
  const act = useAct();
  const room = useRoom();
  const work = useWork();
  const translate = useTranslate();
  const redo = useRedo();
  const model = useOwnModel();
  const lessExact = useLessExact();
  const off = useOff();
  const { setUnder, file, earlier } = room;
  const under = shownIn(room);
  const going = isTranslating(file, under);
  const now = useTranslator();
  // Whom the work was asked of, whoever is picked since.
  const whom = useTranslator(work?.by as Picked | undefined);
  const standing = useStanding();
  const q = asked.use();
  // A question is of what stood here as it was asked.
  useEffect(() => () => asked.set(undefined), [under, going]);
  if (under === undefined) return null;
  const asks = !going && translate !== undefined && q?.into === under ? q : undefined;
  const made = madeIn(room);
  // No line of it can be done by itself: what is translated is the file's current text.
  const ofEarlier = made?.earlier === true;
  const stop = offered(file, "stop_making_text");
  const say = offered(file, "say_language");
  // Who makes it, or made it: the name kept with it, whatever is picked since.
  const own = (name = "") => x.t("text.translate.here", { name });
  const its =
    work === undefined
      ? (now?.says ?? own(model?.message))
      : work.by === undefined
        ? undefined
        : whom?.unset
          ? work.byName
          : (whom?.says ?? work.byName ?? own(model?.message));
  const by =
    going || made === undefined
      ? its
      : made.madeWith === model?.message
        ? own(made.madeWith)
        : made.madeWith;
  const gone = work?.by === undefined ? now : whom;
  const why =
    work?.ai === undefined || (work.by !== undefined && isOver(work.ai, whom?.ready === true))
      ? []
      : work.ai === "missing" && gone?.unset
        ? [gone.says]
        : work.by === undefined
          ? []
          : work.ai === "missing" && whom?.service?.state === "off"
            ? [
                x.t("settings.ai.standsAs", {
                  name: whom.service.message,
                  state: standing(whom.service),
                }),
              ]
            : [x.t(`code.value.AiTrouble.${work.ai}`, { defaultValue: "" })];
  const less =
    by !== undefined && by === own(model?.message)
      ? lessExact(model?.languages.find((l) => l.language === under))
      : undefined;
  return (
    <div className="flex shrink-0 items-start gap-2 border-b py-1.5 ps-4 pe-2 text-xs text-muted-foreground">
      <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-foreground">{x.name.language(under)}</span>
        {by === undefined ? null : <span>{by}</span>}
        {less === undefined ? null : <span>{less}</span>}
        {going || made?.untranslated === undefined ? null : (
          <span className="flex items-center gap-2">
            {x.t("text.translate.some", { count: made.untranslated })}
            {/* For the keyboard too, which the text's own are out of the way of. */}
            {redo === undefined || asks || work !== undefined || ofEarlier ? null : (
              <Button size="xs" variant="outline" onClick={() => redo()}>
                <RotateCw aria-hidden />
                {x.t("text.translate.again")}
              </Button>
            )}
          </span>
        )}
        {going || !ofEarlier ? null : (
          <span className="flex items-center gap-2">
            {x.t("text.translate.earlier")}
            {redo === undefined || asks || work !== undefined ? null : (
              <Button size="xs" variant="outline" onClick={() => redo(true)}>
                <RotateCw aria-hidden />
                {x.t("text.translate.anew")}
              </Button>
            )}
          </span>
        )}
        {!going ? null : (
          // Said as it changes, but for how much is done, which would never end.
          <span
            role={work?.done === undefined ? "status" : undefined}
            className="flex items-center gap-2 tabular-nums"
          >
            {work?.state === "language_needed" ? null : <Spinner className="size-3" />}
            {work?.done === undefined
              ? x.t(`code.value.TextState.${work?.state}`, { defaultValue: "" })
              : x.percent(work.done)}
          </span>
        )}
        {going && work?.state === "language_needed" && say ? (
          <SpokenIn
            pick={(language) => {
              const slot = slotOf(say, "language");
              if (slot) void act(say, [{ at: slot.at, value: language }]);
            }}
          />
        ) : null}
        {going && stop ? (
          <Button size="xs" variant="ghost" onClick={() => void act(stop)}>
            <Square aria-hidden className="fill-current" />
            {x.t("text.translate.stop")}
          </Button>
        ) : null}
        {work?.state === "unwritten" ? (
          <span
            role={work.why === "stopped" ? "status" : "alert"}
            className="flex flex-wrap items-center gap-2"
          >
            <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning" />
            {[
              // The name before it is that of who made the one there is.
              ...(its === undefined || its === by ? [] : [its]),
              x.t(`code.value.TextUnwritten.${work.why}`, {
                defaultValue: x.t("text.translate.not"),
              }),
              ...why,
            ].join(". ")}
            {redo && !asks ? (
              <Button size="xs" variant="outline" onClick={() => redo(ofEarlier)}>
                <RotateCw aria-hidden />
                {x.t("text.translate.again")}
              </Button>
            ) : null}
          </span>
        ) : null}
        {!going && translate !== undefined && off?.has("ai_sources") === false ? (
          <TranslatorModel
            says={x.t("text.translate.redo")}
            picked={asks?.picked}
            onPick={(picked) => asked.set({ into: under, again: made !== undefined, picked })}
          />
        ) : null}
        {asks && translate ? <Asks q={asks} translate={translate} /> : null}
      </div>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={x.t("text.translate.hide")}
        title={x.t("text.translate.hide")}
        onClick={() => {
          if (earlier !== undefined) room.showCurrent();
          setUnder(undefined);
        }}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}

/** Who would translate it and where the words go, with the yes that has it done. */
function Asks({
  q,
  translate,
}: {
  q: Asked;
  translate: NonNullable<ReturnType<typeof useTranslate>>;
}) {
  const x = useText();
  const model = useOwnModel();
  const by = useTranslator(q.picked);
  const who = by?.says ?? x.t("text.translate.here", { name: model?.message ?? "" });
  const says = by?.goesTo === undefined ? who : `${who}. ${by.goesTo}`;
  const readable = useReadable(says);
  // Where an AI has the words go may still be being read.
  const known = by === undefined || by.own || by.goesTo !== undefined;
  const again = x.t(q.again ? "text.translate.anew" : "text.translate.again");
  return (
    <span
      role="group"
      aria-label={again}
      className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 pb-0.5"
    >
      <span aria-live="polite">{says}</span>
      {by?.unset ? null : (
        <Button
          size="xs"
          className="aria-disabled:opacity-50"
          disabled={!known || !readable}
          focusableWhenDisabled
          onClick={() => {
            asked.set(undefined);
            translate(q.into, by?.told, { again: q.again, by: q.picked });
          }}
        >
          <RotateCw aria-hidden />
          {again}
        </Button>
      )}
      <Button size="xs" variant="ghost" onClick={() => asked.set(undefined)}>
        {x.t("common.cancel")}
      </Button>
    </span>
  );
}

/** Under a line that a translation has nothing for; nothing while there is none yet. */
export function NotTranslated({ line }: { line: number }) {
  const x = useText();
  const room = useRoom();
  const redo = useRedo();
  const { file, under, underRead, lines } = room;
  const going = isTranslating(file, under);
  if (under === undefined || !underRead || lines[line]?.text.trim() === "") return null;
  return (
    <span className="flex w-fit flex-wrap items-center gap-2 rounded-lg border border-dashed px-2.5 py-1 text-sm leading-6 text-muted-foreground">
      <TriangleAlert aria-hidden className="size-3.5 text-warning" />
      {x.t("text.translate.not")}
      {/* Of an earlier text, the bar offers a new one of all of it. */}
      {redo === undefined || going || madeIn(room)?.earlier === true ? null : (
        <Button
          size="xs"
          variant="outline"
          // The text is one Tab stop; the bar over it has the same button.
          tabIndex={-1}
          // Every line without one is done again, this one among them.
          onClick={(e) => {
            e.stopPropagation();
            redo();
          }}
        >
          <RotateCw aria-hidden />
          {x.t("text.translate.again")}
        </Button>
      )}
    </span>
  );
}

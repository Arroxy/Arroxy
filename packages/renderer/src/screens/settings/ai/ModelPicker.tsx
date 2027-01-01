// Which AI model does a piece of work: the picker, a service at a time or a
// search over all of them, and the two buttons that open it: a setting's row,
// and the small one beside where an AI is asked.
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Languages,
  Search,
  Settings2,
  Sparkles,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { Radio } from "@base-ui/react/radio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  type AiModel,
  type AiService,
  useAiModels,
  useAiServices,
  useStore,
  useTextModels,
  type WriteReport,
} from "@/store";
import { unsaved, unsavedToast } from "@/view/refused";
import { useGo } from "@/view/nav";
import { IdMark, ModelMark, ServiceMark } from "./marks";
import { programOf, useStanding } from "./standing";

/** One of a service's models, as a setting keeps it (contract, `AiModelPick`). */
export interface ModelPicked {
  readonly service: string;
  readonly model: string;
  readonly effort?: Effort;
}
const EFFORTS = ["low", "medium", "high"] as const;
type Effort = (typeof EFFORTS)[number];
/** `computer`: Arroxy's own translator, on this computer; `main`: whichever the main model is. */
export type Picked = ModelPicked | "computer" | "main";

interface Offer {
  readonly s: AiService;
  readonly m: AiModel;
}
/** The services with models, and every model of theirs. */
const useOffers = () => {
  const services = (useAiServices() ?? []).filter((s) => s.offers > 0);
  const models = useAiModels(services);
  return {
    services,
    /** Whether the models of one are still being read. */
    reading: (s: AiService | undefined) =>
      s === undefined ? services.some((v) => !models.has(v.ref.id)) : !models.has(s.ref.id),
    all: services.flatMap((s) => (models.get(s.ref.id) ?? []).map((m): Offer => ({ s, m }))),
  };
};
const isOf = (v: Picked | undefined) => (o: Offer) =>
  typeof v === "object" && o.s.ref.id === v.service && o.m.id === v.model;

/** What Arroxy's own translator is called, here and wherever it says who translates; nothing until it is read. */
const useOwnName = () => useTextModels()?.find((m) => m.does === "translation")?.message ?? "";

/** The main model as it is set, for what may follow it. */
const useMain = () => {
  const setting = useStore().settings.find((r) => r.ref.key === "answers_model");
  return {
    setting,
    main: (setting?.spec as { readonly value?: ModelPicked } | undefined)?.value,
  };
};

/** Whose model it is and where it runs, as in "through your Claude Code". */
const useWhose = () => {
  const x = useText();
  return (s: AiService, m: AiModel | undefined) =>
    x.t(
      `settings.ai.whose.${
        m?.elsewhere
          ? "cloud"
          : s.elsewhere
            ? "elsewhere"
            : programOf(s) === s.ref.id
              ? s.kind
              : "second"
      }`,
      { name: s.message, defaultValue: "" },
    );
};

/** Who a screen says gets a video's words, and that it can cost money, as a write names it (contract, `AiTold`). */
export interface ToldOf {
  readonly pick: ModelPicked | "computer";
  readonly costs?: true;
}
/**
 * Where a video's words go once `pick` is asked, and that it may cost money;
 * undefined where they stay in Arroxy, and until that is known.  `told`: the
 * same for the write, which has to name no more than the screen says.
 */
export const useGoes = (
  pick: ModelPicked | "computer" | "main" | undefined,
): { readonly says?: string; readonly told?: ToldOf } => {
  const x = useText();
  const { main } = useMain();
  const v = pick === "main" ? main : pick;
  const id = typeof v === "object" ? v.service : undefined;
  const of = useAiServices()?.find((s) => s.ref.id === id);
  const models = useAiModels(of === undefined ? [] : [of]).get(id ?? "");
  // Only its model tells whether an app has it run elsewhere.
  if (of === undefined || (of.kind === "computer" && of.offers > 0 && models === undefined))
    return v === undefined ? {} : { told: { pick: v } };
  const elsewhere = models?.find((m) => typeof v === "object" && m.id === v.model)?.elsewhere;
  const costs = of.costs === true || elsewhere === true;
  const says = x.t(
    costs
      ? "text.ask.goesToCosts"
      : of.elsewhere
        ? "text.ask.goesToOther"
        : of.kind === "computer"
          ? "text.ask.goesToApp"
          : "text.ask.goesTo",
    { name: of.message },
  );
  return { says, told: { pick: v as ModelPicked, ...(costs && { costs }) } };
};

/** More than this many found at once is no choice: the search narrows it. */
const MOST = 200;

function Picker({
  value,
  own,
  settings = false,
  onPick,
  close,
}: {
  value: Picked | undefined;
  /** Whether it stands on Settings already, and so doesn't lead there. */
  settings?: boolean;
  /** Whether Arroxy's own translator may do it. */
  own: boolean;
  onPick: (v: Picked) => void;
  close: () => void;
}) {
  const x = useText();
  const go = useGo();
  const standing = useStanding();
  const whose = useWhose();
  const listId = useId();
  const { services, all, reading } = useOffers();
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState(typeof value === "object" ? value.service : undefined);
  const at = services.find((s) => s.ref.id === tab) ?? services[0];
  const { main } = useMain();
  const mainName = useNamed(main)?.name;
  const ownName = useOwnName();
  const chosen = all.find(isOf(value))?.m;
  const effort = (typeof value === "object" ? value.effort : undefined) ?? "low";
  const [find, setFind] = useState("");
  const [lit, setLit] = useState(-1);
  const q = find.trim().toLowerCase();
  const found = all.filter(({ s, m }) =>
    q === "" ? s === at : `${m.name} ${m.id} ${s.message}`.toLowerCase().includes(q),
  );
  // What a job may be done by beside a model of its own.
  const others = {
    computer: {
      name: ownName,
      text: x.t("settings.ai.ownTranslatorHint"),
      mark: <Languages aria-hidden className="size-4 text-muted-foreground" />,
    },
    main: {
      name: x.t("settings.ai.sameAsMain"),
      text: mainName,
      mark: <Sparkles aria-hidden className="size-4 text-muted-foreground" />,
    },
  };
  const rows: ReadonlyArray<Offer | keyof typeof others> = [
    ...(["computer", "main"] as const).filter(
      (k) =>
        own &&
        (k !== "main" || main !== undefined || value === k) &&
        others[k].name.toLowerCase().includes(q),
    ),
    ...found.slice(0, MOST),
  ];
  const pick = (r: Offer | keyof typeof others | undefined) => {
    if (r === undefined) return;
    onPick(
      typeof r === "string"
        ? r
        : {
            service: r.s.ref.id,
            model: r.m.id,
            // The effort picked last goes on with a model that takes one.
            ...(r.m.effort && effort !== "low" ? { effort } : {}),
          },
    );
    close();
  };
  const move = (to: number) => {
    const i = Math.max(0, Math.min(rows.length - 1, to));
    setLit(i);
    document.getElementById(`${listId}-${i}`)?.scrollIntoView({ block: "nearest" });
  };
  // The effort is the picked model's, so it shows only beside that one.
  const isPicked = (r: (typeof rows)[number]) => typeof r === "object" && isOf(value)(r);
  const waits = reading(q === "" ? at : undefined);
  // It opens on the one picked.
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [waits]);
  const rail =
    "rounded-md text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground";
  return (
    <div className="flex h-[min(20rem,var(--available-height))] w-88 max-w-[calc(100vw-2rem)] overflow-hidden">
      <div
        role="group"
        aria-label={x.t("settings.ai.services")}
        className="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto border-e p-1"
      >
        {services.map((s) => (
          <Button
            key={s.ref.id}
            size="icon-lg"
            variant="ghost"
            aria-label={s.message}
            title={s.message}
            aria-pressed={q === "" && s === at}
            className={rail}
            onClick={() => {
              setTab(s.ref.id);
              setFind("");
              setLit(-1);
              field.current?.focus();
            }}
          >
            <ServiceMark s={s} />
          </Button>
        ))}
        {settings ? null : (
          <Button
            size="icon-lg"
            variant="ghost"
            aria-label={x.t("settings.ai.open")}
            title={x.t("settings.ai.open")}
            className={cn(rail, "mt-auto")}
            onClick={() => {
              close();
              go("settings", { settings: "ai" });
            }}
          >
            <Settings2 aria-hidden className="size-4" />
          </Button>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative border-b">
          <Search
            aria-hidden
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={field}
            autoFocus
            role="combobox"
            aria-autocomplete="list"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={lit >= 0 && lit < rows.length ? `${listId}-${lit}` : undefined}
            aria-label={x.t("settings.ai.findModel")}
            placeholder={x.t("settings.ai.findModel")}
            className="h-10 rounded-none border-0 bg-transparent ps-9 focus-visible:ring-0 dark:bg-transparent"
            value={find}
            onChange={(e) => {
              setFind(e.target.value);
              setLit(e.target.value.trim() === "" ? -1 : 0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") pick(rows[lit]);
              else if (e.key === "ArrowDown") move(lit + 1);
              else if (e.key === "ArrowUp") move(lit - 1);
              else return;
              e.preventDefault();
            }}
          />
        </div>
        <div className="flex min-h-0 flex-1 flex-col p-1">
          {q === "" && at?.state === "trouble" ? (
            <p className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
              <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning" />
              {x.t("settings.ai.standsAs", { name: at.message, state: standing(at) })}
            </p>
          ) : null}
          <div
            ref={list}
            role="listbox"
            id={listId}
            aria-label={x.t("settings.ai.models")}
            className="min-h-0 overflow-y-auto"
          >
            {rows.map((r, i) => {
              const other = typeof r === "string" ? others[r] : undefined;
              const o = typeof r === "string" ? undefined : r;
              return (
                <Option
                  key={o ? `${o.s.ref.id}/${o.m.id}` : String(r)}
                  id={`${listId}-${i}`}
                  on={o ? isOf(value)(o) : value === r}
                  lit={i === lit}
                  mark={o ? <ModelMark m={o.m} of={o.s} /> : other?.mark}
                  name={o?.m.name ?? other?.name ?? ""}
                  text={
                    o ? (q === "" && !o.m.elsewhere ? undefined : whose(o.s, o.m)) : other?.text
                  }
                  pick={() => pick(r)}
                />
              );
            })}
          </div>
          {waits ? (
            <Spinner className="mx-auto my-4" />
          ) : rows.length === 0 ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              {x.t(services.length === 0 ? "settings.ai.noneYet" : "settings.ai.noMatch")}
            </p>
          ) : null}
          {found.length > MOST ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              {x.t("settings.ai.typeMore", { count: found.length - MOST })}
            </p>
          ) : null}
        </div>
        {typeof value === "object" && chosen?.effort && rows.some(isPicked) ? (
          <div className="flex items-center gap-2 border-t bg-muted/30 px-3 py-2 text-xs">
            <Zap aria-hidden className="size-3.5 text-muted-foreground" />
            <span className="flex-1 text-muted-foreground" title={x.t("settings.ai.effortHint")}>
              {x.t("settings.ai.effort")}
            </span>
            <RadioGroup
              aria-label={x.t("settings.ai.effortOf", { model: chosen.name })}
              className="flex w-auto gap-0 rounded-md bg-muted p-0.5"
              value={effort}
              onValueChange={(to) => onPick({ ...value, effort: to as Effort })}
            >
              {EFFORTS.map((e) => (
                <Radio.Root
                  key={e}
                  value={e}
                  className="relative cursor-default rounded px-2 py-0.5 text-muted-foreground outline-none before:absolute before:inset-x-0 before:-inset-y-1 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30 data-checked:bg-background data-checked:text-foreground data-checked:shadow-sm"
                >
                  {x.t(`settings.ai.efforts.${e}`)}
                </Radio.Root>
              ))}
            </RadioGroup>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const Option = ({
  id,
  on,
  lit,
  mark,
  name,
  text,
  pick,
}: {
  id: string;
  on: boolean;
  lit: boolean;
  mark: ReactNode;
  name: string;
  text?: string | undefined;
  pick: () => void;
}) => (
  // The search field keeps the focus and moves among them, so none takes it.
  // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
  <div
    role="option"
    id={id}
    aria-selected={on}
    className={cn(
      "flex min-h-9 cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted",
      on && "bg-primary/10",
      lit && "bg-muted ring-1 ring-ring ring-inset",
    )}
    onClick={pick}
  >
    {mark}
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm">{name}</span>
      {text ? <span className="block truncate text-xs text-muted-foreground">{text}</span> : null}
    </span>
    {on ? <Check aria-hidden className="size-3.5 shrink-0 text-primary" /> : null}
  </div>
);

/** Whether a pick's service was removed. */
const useIsGone = () => {
  const services = useAiServices();
  return (v: Picked | undefined): boolean =>
    typeof v === "object" &&
    services !== undefined &&
    !services.some((s) => s.ref.id === v.service);
};

/** Why a pick can't answer now, in a few words; undefined where nothing is known to be wrong. */
const useTroubled = () => {
  const x = useText();
  const standing = useStanding();
  const services = useAiServices();
  const { main } = useMain();
  return (picked: Picked | undefined): string | undefined => {
    if (picked === "main" && main === undefined) return x.t("settings.ai.noMain");
    const v = picked === "main" ? main : picked;
    if (typeof v !== "object" || services === undefined) return undefined;
    const s = services.find((k) => k.ref.id === v.service);
    if (s === undefined) return x.t("settings.ai.serviceGone");
    return ["trouble", "off", "unset"].includes(s.state)
      ? x.t("settings.ai.standsAs", { name: s.message, state: standing(s) })
      : undefined;
  };
};

/** What a pick is called: the model's own name where its service is there to say it. */
const useNamed = (value: Picked | undefined) => {
  const x = useText();
  const { all } = useOffers();
  const ownName = useOwnName();
  const o = all.find(isOf(value));
  return value === undefined
    ? undefined
    : value === "computer"
      ? {
          name: ownName,
          mark: <Languages aria-hidden className="size-4 text-muted-foreground" />,
        }
      : value === "main"
        ? {
            name: x.t("settings.ai.sameAsMain"),
            mark: <Sparkles aria-hidden className="size-4 text-muted-foreground" />,
          }
        : {
            name: o?.m.name ?? value.model,
            mark: o ? <ModelMark m={o.m} of={o.s} /> : <IdMark id={value.service} />,
            of: o?.s,
            m: o?.m,
          };
};

/** The model a setting names, on Settings: `own` where Arroxy's own translator may do it too. */
export function ModelField({
  value,
  set,
  name,
  disabled,
  own = false,
}: {
  value: Picked | undefined;
  set: (v: Picked) => void;
  /** The setting's name. */
  name: string;
  disabled: boolean;
  own?: boolean;
}) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const services = useAiServices() ?? [];
  const now = useNamed(value);
  const troubled = useTroubled()(value);
  const whose = useWhose();
  if (value === undefined && !services.some((s) => s.offers > 0))
    return <span className="text-sm text-muted-foreground">{x.t("settings.ai.noModelYet")}</span>;
  const shown = now?.name ?? x.t("settings.ai.choose");
  const picker = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            className="w-56 justify-between"
            disabled={disabled}
            title={now?.of ? `${shown}, ${whose(now.of, now.m)}` : undefined}
            aria-label={x.t("settings.ai.modelFor", { name, model: shown })}
          />
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          {now?.mark}
          <span className="truncate">{shown}</span>
        </span>
        <ChevronDown aria-hidden />
      </PopoverTrigger>
      <PopoverContent capped align="end" className="w-auto gap-0 overflow-hidden p-0">
        <Picker settings value={value} own={own} onPick={set} close={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
  return (
    <span className="flex w-56 flex-col gap-1">
      {picker}
      {troubled === undefined ? null : (
        <span className="flex gap-1.5 px-1 text-xs text-muted-foreground">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-warning" />
          {troubled}
        </span>
      )}
    </span>
  );
}

/**
 * The model that answers, beside where an AI is asked: one pick for all of
 * them, the `answers_model` setting's. With no AI yet it leads to where one is
 * set up.
 */
export const AnswersModel = ({ size = "xs" }: { size?: "xs" | "sm" }) => (
  <SettingModel k="answers_model" size={size} />
);
/**
 * Picks what translates, beside where a text is translated: Arroxy's own
 * translator or an AI's model.  It keeps nothing: what is picked sends a video's
 * words somewhere, so whoever draws it says where first, sends it with what is
 * to be translated, and then keeps it (`useKeepTranslator`).  `says` stands in place of its name;
 * `picked`: what was picked here so far, in place of the one kept.
 */
export const TranslatorModel = ({
  says,
  picked,
  onPick,
}: {
  says: string;
  picked: Picked | undefined;
  onPick: (v: Picked) => void;
}) => <SettingModel k="translator" size="xs" says={says} picked={picked} onPick={onPick} />;

/**
 * Keeps `picked` as the `translator` setting, one for all texts, where any of what
 * was `sent` to it has begun: a No to a question on the way keeps nothing, nor
 * does one that goes on already with whom it was asked of (contract, `translate`).
 */
export const useKeepTranslator = () => {
  const { save } = useModelSetting("translator");
  return async (
    picked: Picked | undefined,
    sent: ReadonlyArray<WriteReport | undefined>,
  ): Promise<void> => {
    const begun = sent.some((r) => r?.results.some((o) => o.changed.length > 0));
    if (picked !== undefined && begun) await save(picked);
  };
};

/**
 * What translates, the one kept or else `picked`, and in a few words where it
 * runs: the main model by its own name where that does; undefined until it is
 * read.  `unset`: nobody does, as it is to be the main model and there is none,
 * or its service was removed.  `service`: the AI's.  `ready`: it can translate now.
 * `goesTo`: where the words go, and `told`, the same for the write (`useGoes`).  `madeWith`: what a translation of its says it
 * was made with (contract, `Transcript`).  `pick`: the same as a work names it
 * (contract, `TextWork`).
 */
export const useTranslator = (picked?: Picked) => {
  const x = useText();
  const whose = useWhose();
  const kept = useModelSetting("translator").value;
  const value = picked ?? kept;
  const { main } = useMain();
  const now = useNamed(value === "main" ? main : value);
  const { says: goesTo, told } = useGoes(value);
  const services = useAiServices();
  const isGone = useIsGone();
  const nobody = {
    pick: undefined,
    own: false,
    unset: true,
    service: undefined,
    ready: false,
    goesTo: undefined,
    told: undefined,
    madeWith: undefined,
  };
  if (value === "main" && main === undefined)
    return { ...nobody, says: x.t("text.translate.noMain") };
  if (isGone(value === "main" ? main : value))
    return { ...nobody, says: x.t("settings.ai.serviceGone") };
  if (value === undefined || now === undefined) return undefined;
  const of = now.of === undefined ? undefined : whose(now.of, now.m);
  const id =
    typeof value === "object" ? value.service : value === "main" ? main?.service : undefined;
  const service = services?.find((v) => v.ref.id === id);
  return {
    pick: value === "main" ? main : value,
    own: value === "computer",
    unset: false,
    service,
    ready: value === "computer" || service?.state === "ready",
    goesTo,
    told,
    madeWith: now.of === undefined ? now.name : `${now.name}, ${now.of.message}`,
    says: value === "computer" ? undefined : x.joined([now.name, of]),
  };
};

/** One of the settings that name a model, and keeping another in it: false where a toast said why not. */
const useModelSetting = (k: "answers_model" | "translator") => {
  const s = useStore();
  const setting = s.settings.find((r) => r.ref.key === k);
  return {
    setting,
    value: (setting?.spec as { readonly value?: Picked } | undefined)?.value,
    save: async (v: Picked): Promise<boolean> => {
      if (setting === undefined) return false;
      const no = await unsaved(s.edit([{ ref: setting.ref, patch: { value: v } } as never]));
      if (no !== undefined) s.toast(unsavedToast(no));
      return no === undefined;
    },
  };
};

/** Whether two picks are one, as the core tells them apart: a longer effort may cost more. */
export const isSamePick = (a: Picked | undefined, b: Picked | undefined): boolean =>
  typeof a === "object" && typeof b === "object"
    ? a.service === b.service && a.model === b.model && (a.effort ?? "low") === (b.effort ?? "low")
    : a === b;

/** A model as a sentence names it: what it is called and whose it is. */
export const useModelSays = (of: ModelPicked): string => {
  const x = useText();
  const whose = useWhose();
  const named = useNamed(of);
  return x.joined([named?.name, named?.of && whose(named.of, named.m)]);
};

function SettingModel({
  k,
  size,
  says,
  picked,
  onPick,
}: {
  k: "answers_model" | "translator";
  size: "xs" | "sm";
  says?: string | undefined;
  /** What was picked and isn't kept yet. */
  picked?: Picked | undefined;
  /** Takes the pick in place of the setting. */
  onPick?: ((v: Picked) => void) | undefined;
}) {
  const own = k === "translator";
  const x = useText();
  const go = useGo();
  const troubled = useTroubled();
  const whose = useWhose();
  const isGone = useIsGone();
  const [open, setOpen] = useState(false);
  const { setting, value: kept, save } = useModelSetting(k);
  const value = picked ?? kept;
  const services = useAiServices() ?? [];
  const now = useNamed(value);
  if (setting === undefined || setting.notBuilt !== undefined) return null;
  if (value === undefined && !services.some((v) => v.offers > 0))
    return (
      <Button size={size} variant="ghost" onClick={() => go("settings", { settings: "ai" })}>
        <Sparkles aria-hidden />
        {x.t("settings.ai.setUp")}
      </Button>
    );
  const shown = (isGone(value) ? undefined : now?.name) ?? x.t("settings.ai.choose");
  const of =
    typeof value === "object" ? services.find((v) => v.ref.id === value.service) : undefined;
  const why = troubled(value);
  const set = (v: Picked) => {
    if (onPick !== undefined) onPick(v);
    else if (JSON.stringify(v) !== JSON.stringify(value)) void save(v);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size={size}
            variant="ghost"
            className="min-w-0"
            aria-label={
              says ??
              x.t(own ? "settings.ai.translatedBy" : "settings.ai.answeredBy", { model: shown })
            }
            title={of ? `${shown}, ${whose(of, now?.m)}` : shown}
          />
        }
      >
        {says === undefined ? now?.mark : null}
        <span className="truncate">{says ?? shown}</span>
        {why === undefined ? null : <TriangleAlert aria-label={why} className="text-warning" />}
        <ChevronDown aria-hidden />
      </PopoverTrigger>
      <PopoverContent capped align="start" className="w-auto gap-0 overflow-hidden p-0">
        <Picker value={value} own={own} onPick={set} close={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

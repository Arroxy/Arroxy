// The one editor of choices: a profile's, an add's options, a task's and the
// user's defaults all show it. It edits one layer, holding the contract's own
// values (`ProfileLayer`, `Layer`), and every row says where its value comes
// from, as the core resolved it, never a guess of its own: set here (and
// what it overrides), from the profile or the defaults beneath, built into a
// profile, or Automatic, with what Automatic does for this link.
import { codeKey } from "@arroxy/client/text";
import { useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { parsePlace } from "@arroxy/contract/base";
import { takesNone } from "@arroxy/contract/choices";
import {
  AudioLines,
  Captions,
  ChevronRight,
  Clapperboard,
  Download,
  FileText,
  Image,
  Images,
  Info,
  type LucideIcon,
  RotateCcw,
  ScrollText,
} from "lucide-react";
import { NameField } from "@arroxy/contract/values";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Hinted } from "@/components/hint";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type Line, type Profile, useStore } from "@/store";
import { arroxyName, profileName, profileNameOf } from "@/view/profile";
import { useText } from "@/i18n";
import { bareWords, makesText, valueText } from "@/view/value";
import { FolderField } from "./FolderField";
import { LanguageField } from "./LanguageField";
import { RangeField } from "./RangeField";
import { FindScope, hideWhenEmpty, useFind, useHidden } from "@/components/find";
import { cn } from "@/lib/utils";
import { EditAtCtx, useEditLayer } from "@/view/editLayer";
import { useWaited } from "@/view/plan";
import { useSectionLeft, useShowChoice } from "./openSections";
import { SectionIcon, isSection } from "./SectionIcon";
import { useLineText, useUnsavedText } from "@/view/refused";
import type { RowDefault } from "@/view/makeDefault";
import {
  type Below,
  type Beneath,
  type ChoiceRow as Row,
  type Here,
  type Key,
  type Kind,
  choiceGroups,
  shownWherePlanned,
  kindOf,
  layerPatch,
  legendLayers,
  perInput as aboutOneInput,
  shownFor,
} from "@/view/choices";

/** One layer's own values, keyed by choice, as the contract writes them. */
export type Draft = { readonly [K in Key]?: unknown };
/**
 * A choice the download's open question asks, as its row in the editor
 * answers it. `value` is the answer's pick, or the core's suggestion (the
 * prompt's preselection, `suggested`) while none is made; `changed`, whether
 * the pick differs from it. `set` writes the answer, held until Download,
 * never the editor's layer; `undefined` puts the suggestion back. `options`:
 * the values the question offers, where it names more than one.
 */
export type Asked = {
  readonly value: unknown;
  readonly suggested: unknown;
  readonly changed: boolean;
  readonly options?: ReadonlyArray<unknown> | undefined;
  readonly set: (v: unknown) => void;
};
/** Why a choice doesn't act on what the download makes, as the core says it. */
type Inactive = NonNullable<Below["inactive"]>;
/** One piece of a planned file name, as `plan` renders it. */
export type NamePiece = {
  readonly text: string;
  readonly field?: string | undefined;
  readonly state?: string | undefined;
};

/**
 * How a choice's value reads, in the window's language.  `bare` leaves out
 * what the core adds to a place, its folder, for a placeholder.
 */
export function useValueText() {
  const x = useText();
  return Object.assign((key: Key, v: unknown): string => valueText(x, key, v), {
    bare: (key: Key, v: unknown): string => valueText(bareWords(x), key, v),
  });
}

/**
 * A layer's name as a row's source line says it: the profile's own name
 * where one is given, else the catalog's word for the layer.
 */
export function useLayerName(profile?: Profile) {
  const x = useText();
  return (layer: string, source?: string) =>
    layer !== "profile" || profile === undefined
      ? x.t(codeKey("value", `LayerCode.${layer}`), { defaultValue: layer })
      : // A built-in's own values are named by Arroxy's name for it, whatever the user renamed it.
        ((source === "built_in" ? arroxyName(x.t, profile) : undefined) ??
        profileName(x.t, profile));
}

/**
 * The layer a value comes from, in the word a row and its box use: Automatic,
 * Your defaults, Built in, else the layer's own name (a profile's).
 */
function useSourceWord() {
  const x = useText();
  return (below: Below): string =>
    below.source === "automatic"
      ? x.t("choices.source.automatic")
      : below.source === "built_in"
        ? x.t("choices.source.builtIn")
        : below.layer === "defaults" || below.layer === "type_defaults"
          ? x.t("choices.source.defaults")
          : below.name;
}

/** Where a row's value comes from, in words: the line under its name. */
function useSourceText() {
  const x = useText();
  const show = useValueText();
  const word = useSourceWord();
  return (key: Key, isSet: boolean, below: Below | undefined): string => {
    if (below?.mixed) return x.t("choices.mixed");
    if (isSet)
      return !below || below.value === undefined
        ? x.t("choices.overridesAutomatic")
        : x.t("choices.overrides", { source: word(below), value: show(key, below.value) });
    if (!below || below.source === "automatic") {
      if (below?.pending) return x.t("choices.automaticPending");
      const why = below?.reason ? x.code("reason", below.reason) : undefined;
      return why ? x.t("choices.automaticWhy", { why }) : x.t("choices.automatic");
    }
    return x.t(below.source === "built_in" ? "choices.builtInto" : "choices.from", {
      name: below.name,
    });
  };
}

export type { Here } from "@/view/choices";

/** The icon each kind of download carries in the What to download menu. */
const kindIcons: Readonly<Record<string, LucideIcon>> = {
  as_served: Download,
  video: Clapperboard,
  audio: AudioLines,
  picture: Image,
  images: Images,
  documents: FileText,
  subtitles: Captions,
  transcript: ScrollText,
};

/**
 * A value's item in its choice's menu: its words, and where the choice has
 * one, such as a kind, a second line saying what it makes, which is the
 * item's description, so its name stays the value's words. `children`
 * follow, such as a mark that it is suggested.
 */
function ValueItem({
  choice,
  value,
  children,
}: {
  choice: Key;
  value: unknown;
  children?: React.ReactNode;
}) {
  const x = useText();
  const show = useValueText();
  const id = useId();
  const words = show(choice, value);
  const line = makesText(x, choice, value);
  const Icon = choice === "kind" && typeof value === "string" ? kindIcons[value] : undefined;
  return (
    <SelectItem
      value={JSON.stringify(value)}
      label={words}
      aria-describedby={line ? id : undefined}
    >
      {Icon ? <Icon className="size-4 shrink-0 text-primary" aria-hidden /> : null}
      {line ? (
        <span className="flex flex-col py-0.5">
          <span>{words}</span>
          <span id={id} aria-hidden className="text-xs text-muted-foreground">
            {line}
          </span>
        </span>
      ) : (
        words
      )}
      {children}
    </SelectItem>
  );
}

/**
 * A row's action under its source line, on the value that line names
 * (Edit your defaults, Make … your default, Follow your defaults, Back to
 * built in): a link, not a button, because it belongs to that line.
 * DESIGN.md's exception to bare-text buttons, marked for the screen tests'
 * check (`data-source-link`).
 */
function SourceLink({ className, ...props }: React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="link"
      data-source-link
      className={cn(
        "h-auto min-h-0 p-0 text-start text-xs font-normal whitespace-normal underline-offset-2",
        className,
      )}
      {...props}
    />
  );
}

const kindText: Record<Kind, string> = {
  download: "text-primary",
  profile: "text-layer-profile",
  builtin: "text-layer-builtin",
  defaults: "text-layer-defaults",
  automatic: "text-muted-foreground",
};
// An unset select reads as a placeholder, which colours its own text.
const kindPlaceholder: Record<Kind, string> = {
  download: "data-placeholder:text-primary",
  profile: "data-placeholder:text-layer-profile",
  builtin: "data-placeholder:text-layer-builtin",
  defaults: "data-placeholder:text-layer-defaults",
  automatic: "data-placeholder:text-muted-foreground",
};
const kindStripe: Record<Kind, string> = {
  download: "border-s-primary",
  profile: "border-s-layer-profile",
  builtin: "border-s-layer-builtin",
  defaults: "border-s-layer-defaults",
  automatic: "border-s-transparent",
};
// A pressed toggle keeps its layer's colour; Automatic's is outlined, never filled, which reads as disabled.
const kindPressed: Record<Kind, string> = {
  download: "",
  profile:
    "aria-pressed:bg-layer-profile/10 aria-pressed:text-layer-profile aria-pressed:inset-ring-layer-profile",
  builtin:
    "aria-pressed:bg-layer-builtin/10 aria-pressed:text-layer-builtin aria-pressed:inset-ring-layer-builtin",
  defaults:
    "aria-pressed:bg-layer-defaults/10 aria-pressed:text-layer-defaults aria-pressed:inset-ring-layer-defaults",
  automatic:
    "aria-pressed:bg-transparent aria-pressed:text-foreground aria-pressed:inset-ring-muted-foreground/40",
};
const kindDot: Record<Kind, string> = {
  download: "bg-primary",
  profile: "bg-layer-profile",
  builtin: "bg-layer-builtin",
  defaults: "bg-layer-defaults",
  automatic: "bg-muted-foreground/50",
};

/**
 * The legend over the editor's rows: the layers their colours name
 * (`legendLayers`), lowest first, and the rule that the highest that sets a
 * choice wins, as a hint.
 */
function LayerLegend({
  here,
  below,
  givesWay,
  downloads,
  asking,
}: {
  here: Here;
  below: Readonly<Record<string, Below>>;
  givesWay: boolean;
  downloads: number | "list" | undefined;
  /** Rows answer the download's question: the legend keys them last. */
  asking: boolean;
}) {
  const x = useText();
  const items = legendLayers(here, below, givesWay).map(
    ({ kind, words }) =>
      [
        kind,
        words === "downloadHere" && downloads !== undefined && downloads !== 1
          ? x.t("choices.legend.downloadsHere", {
              of: downloads === "list" ? "list" : "downloads",
              count: downloads === "list" ? 0 : downloads,
            })
          : x.t(`choices.legend.${words}`),
      ] as const,
  );
  const rule = x.t("choices.legend.rule");
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
      {items.map(([k, text], i) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          {i ? (
            <span className="text-muted-foreground" aria-hidden>
              →
            </span>
          ) : null}
          <span className={cn("h-3 w-1 rounded-full", kindDot[k])} aria-hidden />
          <span className={kindText[k]}>{text}</span>
        </span>
      ))}
      {asking ? (
        // The answer stands over every layer, and waits for Download.
        <span className="inline-flex items-center gap-1.5">
          <span className="text-muted-foreground" aria-hidden>
            ·
          </span>
          <span className="h-3 w-1 rounded-full bg-warning" aria-hidden />
          <span className="text-warning" title={x.t("choices.asked.hint")}>
            {x.t("choices.legend.asked")}
          </span>
        </span>
      ) : null}
      <Hinted
        hint={rule}
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
            aria-label={rule}
          />
        }
      >
        <Info aria-hidden />
      </Hinted>
    </div>
  );
}

type Props = {
  values: Draft;
  onChange: (v: Draft) => void;
  /**
   * What the layers beneath give each choice, from `plan` (`beneathFrom`).
   * While `plan` is on its way the editor shows the wait, not rows
   * that would guess at what applies; refused, it says why and offers to
   * ask again, its rows usable as Automatic.
   */
  beneath: Beneath;
  /** Only these choices, in this order, and no "all options" link. */
  only?: ReadonlyArray<Key>;
  /**
   * Every group's choices but these, all open and with no "all options"
   * button: another editor above shows these. A group left with no choice
   * isn't shown.
   */
  rest?: ReadonlyArray<Key>;
  /**
   * Each group is one folded row: its name, and how many of its choices the
   * layer sets, once it sets one.
   * A group nobody touched opens where the layer sets one, and every group
   * while finding, so Find reaches every row. Needs `rest`.
   * `kept`: a group a person opened or closed stays so in every `kept`
   * editor (openSections.ts). A download's own choices aren't: what it sets
   * shows there, whatever a person closed in a profile.
   */
  folded?: boolean | "kept";
  /** Show the choices about one input, which a profile can't hold. */
  perInput?: boolean;
  /** The file name these choices make, as `plan` renders it, shown under the template. */
  name?: ReadonlyArray<NamePiece> | undefined;
  /**
   * Which downloads a download's layer reaches, where it isn't one: how many
   * (a number), or the entries of a list not counted yet (`"list"`). The legend names them.
   */
  downloads?: number | "list" | undefined;
  /** The profile beneath, whose rows' source lines open it in Profiles. */
  profileKey?: string | undefined;
  /** Choices left out, such as a download's that can't change any more. */
  skip?: ReadonlySet<Key>;
  /**
   * The layer as it was last applied, where changes wait for an Apply: the
   * rows `layerPatch(applied, values)` would send are marked as not applied
   * yet, and stay shown while they are.
   */
  applied?: Draft | undefined;
  /** The level of the groups' headings: one below the heading the editor sits under. */
  level?: 3 | 4;
  /** A line under a row's source, by choice, such as which records the layer writes hold another value. */
  notes?: { readonly [K in Key]?: string };
  /**
   * Which layer these rows write: a download's own (the default), a
   * profile's or your defaults'. A value set here takes this layer's colour.
   */
  here?: Here;
  /**
   * A row's Make this your default: what its button does, or nothing
   * for a row with none. `stays`: the row keeps its value though your
   * defaults take it.
   */
  makeDefault?: ((key: Key) => RowDefault | undefined) | undefined;
  /** A built-in profile's editor: a row whose value is the built-in's offers Follow your defaults. */
  givesWay?: boolean;
  /**
   * The choices the download's open question asks that have a row now, each
   * answering it (`Asked`). A group says how many of its rows are asked, and
   * the legend keys them.
   */
  asked?: { readonly [K in Key]?: Asked } | undefined;
  /** Choices the question asks that have no row now: their layer's row is hidden too, so none shows twice. */
  unasked?: ReadonlySet<Key> | undefined;
  /**
   * Why each choice doesn't act, as the core planned the question's answer
   * so far, in place of what the layer's own plan says: unset, every row
   * reads `beneath`'s.
   */
  inactive?: { readonly [K in Key]?: Inactive } | undefined;
  /**
   * The choices the core's change list names, which a folded group counts
   * as changed, in place of the rows the layer sets.
   */
  changed?: ReadonlySet<string> | undefined;
  /** The languages the link's tracks have, which Languages lists after the window's own. */
  site?: ReadonlyArray<string> | undefined;
};

/** The languages a Languages value holds. */
const languagesOf = (v: unknown): ReadonlyArray<string> =>
  Array.isArray(v) ? v.filter((l): l is string => typeof l === "string") : [];

export function ChoiceEditor({
  values,
  onChange,
  beneath,
  only,
  rest,
  folded,
  perInput,
  name,
  profileKey,
  downloads,
  skip,
  applied,
  level = 3,
  notes,
  makeDefault,
  givesWay,
  here = "download",
  asked,
  unasked,
  inactive,
  changed,
  site,
}: Props) {
  const x = useText();
  const unsavedText = useUnsavedText();
  const [showAll, setAll] = useState(false);
  // Finding, every choice is a place to look.
  const finding = useFind() !== "";
  const all = showAll || finding || rest !== undefined;
  const pending = applied && layerPatch(applied, values);
  const set = (k: Key, v: unknown) => {
    const n: Record<string, unknown> = { ...values };
    if (v === undefined) delete n[k];
    else n[k] = v;
    onChange(n);
  };
  const waiting = beneath._tag === "waiting";
  const cue = useWaited(waiting, 100);
  const below = beneath._tag === "waiting" ? {} : beneath.below;
  // A choice of a feature this core doesn't ship has no row, whatever
  // layer is edited: the core says it isn't offered (`not_built`).
  const offered = (k: Key) => below[k]?.reason?.code !== "not_built";
  const defs =
    only &&
    only.flatMap((k) =>
      choiceGroups.flatMap((g) =>
        g.rows.filter((d) => d.key === k && !skip?.has(k) && !unasked?.has(k) && offered(k)),
      ),
    );
  const shown = (d: Row) =>
    (perInput || !aboutOneInput(d.key)) &&
    !skip?.has(d.key) &&
    !rest?.includes(d.key) &&
    offered(d.key);
  const inactiveOf = (k: Key) => (inactive ? inactive[k] : below[k]?.inactive);
  // While what lies beneath is on its way, a placeholder stands in each row's
  // place; a row that shows only for what a layer beneath gives isn't
  // counted, since nothing says yet whether it will.
  const row = (def: Row) =>
    waiting ? (
      <WaitRow key={def.key} />
    ) : asked?.[def.key] ? (
      <AskedLine
        key={def.key}
        def={def}
        asked={asked[def.key]!}
        below={below[def.key]}
        inactive={inactiveOf(def.key)}
        note={notes?.[def.key]}
        name={name}
        site={site}
      />
    ) : (
      <ChoiceLine
        key={def.key}
        def={def}
        value={values[def.key]}
        unapplied={pending !== undefined && def.key in pending}
        below={below[def.key]}
        inactive={inactiveOf(def.key)}
        note={notes?.[def.key]}
        name={name}
        profileKey={profileKey}
        makeDefault={makeDefault?.(def.key)}
        givesWay={givesWay === true}
        here={here}
        site={site}
        set={(v) => set(def.key, v)}
      />
    );
  // A row shows where the question asks it now, where a value of its own waits
  // to apply, one `shownWherePlanned` where the core planned it, and any other
  // row where the choice it acts under lets it; never a choice the question
  // asks that has no row now. A choice it acts under that is asked reads the answer.
  const valueOf = (k: Key) => (asked?.[k] ? asked[k]!.value : (values[k] ?? below[k]?.value));
  // Planned: acting, or not acting but keeping a value someone set; Arroxy's own value that
  // doesn't act shows no row.
  const planned = (k: Key) =>
    below[k] !== undefined && (below[k].inactive === undefined || below[k].source !== "automatic");
  const inView = (d: Row) =>
    asked?.[d.key] !== undefined ||
    (!unasked?.has(d.key) &&
      (values[d.key] !== undefined ||
        (pending !== undefined && d.key in pending) ||
        (shownWherePlanned(d.key) ? planned(d.key) : shownFor(d, valueOf))));
  const failed =
    beneath._tag === "failed" ? (
      <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <p className="min-w-0 flex-1 basis-56">
          {x.t("choices.unknown")}
          {beneath.problems ? (
            <span className="block text-xs text-muted-foreground">
              {unsavedText({ lines: beneath.problems })}
            </span>
          ) : null}
        </p>
        <Button size="sm" variant="outline" onClick={beneath.retry}>
          {x.t("choices.askAgain")}
        </Button>
      </div>
    ) : null;
  // A container, so its rows stack where it is narrow (`choices-narrow`).
  const legend =
    rest === undefined && !waiting ? (
      <LayerLegend
        here={here}
        below={below}
        givesWay={givesWay === true}
        downloads={downloads}
        asking={asked !== undefined && Object.keys(asked).length > 0}
      />
    ) : null;
  const body = defs ? (
    <div className="@container/choices flex flex-col gap-2">
      {failed}
      {legend}
      <div className="divide-y overflow-hidden rounded-lg border bg-background">
        {defs.map(row)}
      </div>
    </div>
  ) : (
    <div className={cn("@container/choices flex flex-col", folded && !waiting ? "gap-1" : "gap-5")}>
      {rest === undefined ? failed : null}
      {legend}
      {choiceGroups
        .filter((g) => g.rows.some((d) => offered(d.key)))
        .filter((g) => all || g.common || g.rows.some((d) => pending && d.key in pending))
        .filter((g) => rest === undefined || waiting || g.rows.some((d) => shown(d) && inView(d)))
        .map((g) => {
          const rows = g.rows.filter((d) => shown(d) && inView(d));
          return (
            <ChoiceGroup
              key={g.id}
              id={g.id}
              level={level}
              kept={folded === "kept"}
              fold={
                folded && !waiting
                  ? {
                      rows: rows.length,
                      set: rows.filter((d) =>
                        changed
                          ? changed.has(d.key)
                          : values[d.key] !== undefined || (pending && d.key in pending),
                      ).length,
                      asked: rows.filter((d) => asked?.[d.key] !== undefined).length,
                    }
                  : undefined
              }
            >
              {rows.map(row)}
            </ChoiceGroup>
          );
        })}
      {finding || waiting || rest !== undefined ? null : (
        <Button
          variant="outline"
          size="sm"
          // Its words name the groups it adds, so it wraps rather than widen the pane.
          className="h-auto min-h-7 self-start py-1 text-start whitespace-normal"
          onClick={() => setAll(!all)}
          aria-expanded={all}
        >
          {all ? x.t("choices.fewer") : x.t("choices.all")}
        </Button>
      )}
    </div>
  );
  return waiting ? (
    // Nothing under 0.1 s, then the placeholders. The rest of the choices waits beside the everyday
    // ones, so each region has a name of its own: two alike are a landmark a screen reader can't tell apart.
    <section
      aria-label={x.t(rest === undefined ? "choices.loading" : "choices.loadingMore")}
      aria-busy
      hidden={!cue}
    >
      {body}
    </section>
  ) : (
    body
  );
}

// A choice's row while what lies beneath is on its way: its name, its
// source line and its control, as placeholders of their heights.
function WaitRow() {
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex h-5 items-center">
          <Skeleton className="h-3.5 w-28 rounded-md" />
        </span>
        <span className="flex h-4 items-center">
          <Skeleton className="h-3 w-20 rounded-md" />
        </span>
      </div>
      <Skeleton className="h-7 w-60 min-w-0" />
    </div>
  );
}

/**
 * `line` with `folder`, where it says it, in the code font, left to right,
 * breaking anywhere rather than at its separators' words.
 */
function withFolder(line: string, folder: string | undefined): React.ReactNode {
  const at = folder === undefined || folder === "" ? -1 : line.indexOf(folder);
  if (at < 0) return line;
  return (
    <>
      {line.slice(0, at)}
      <bdi dir="ltr" className="font-mono break-all">
        {folder}
      </bdi>
      {line.slice(at + folder!.length)}
    </>
  );
}

/**
 * The mark of a value set in the layer shown, after its name or value:
 * named where nothing beside it says so in words.
 */
export function SetMark({ label, className }: { label?: string; className?: string }) {
  return (
    <span
      className={cn(
        "ms-1.5 inline-block size-1.5 shrink-0 rounded-full bg-primary align-middle",
        className,
      )}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    />
  );
}

function ChoiceGroup({
  id,
  level,
  kept,
  fold,
  children,
}: {
  id: string;
  level: 3 | 4;
  /** Set: it opens as the person last left it, in any editor that keeps it. */
  kept: boolean;
  /**
   * Set: the group folds, saying how many of its `rows` the layer sets
   * (`set`) and how many the download's question asks (`asked`), never the
   * list of every choice it holds.
   */
  fold?: { readonly rows: number; readonly set: number; readonly asked: number } | undefined;
  children: React.ReactNode;
}) {
  const x = useText();
  const finding = useFind() !== "";
  const title = x.t(`choices.group.${id}`);
  const Heading = level === 4 ? "h4" : "h3";
  // Until a press here: open where a link or a search led to one of its choices, which keeps
  // nothing. Then as the person left it, else where the layer set one as the editor opened.
  const holds = useCallback(
    (choice: string) =>
      choiceGroups.some((g) => g.id === id && g.rows.some((r) => r.key === choice)),
    [id],
  );
  const at = useContext(EditAtCtx);
  const [own, setOwn] = useState<boolean | undefined>(
    () => (at !== undefined && holds(at)) || undefined,
  );
  useShowChoice(useCallback((choice) => holds(choice) && setOwn(true), [holds]));
  const [setsOne] = useState(fold !== undefined && fold.set > 0);
  const [left, leave] = useSectionLeft(id);
  const open = own ?? (kept ? left : undefined) ?? setsOne;
  if (fold)
    return (
      <section aria-labelledby={`choices-${id}`} className={cn(finding && hideWhenEmpty)}>
        <Collapsible
          open={open || finding}
          onOpenChange={(to) => {
            setOwn(kept ? undefined : to);
            if (kept) leave(to);
          }}
        >
          <Heading className="text-sm font-medium">
            <CollapsibleTrigger
              disabled={finding}
              className="group -mx-1 flex w-[calc(100%+0.5rem)] items-start gap-1.5 rounded-md px-1 py-1 text-start outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <ChevronRight
                className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 rtl:-scale-x-100 rtl:group-data-panel-open:-rotate-90"
                aria-hidden
              />
              {isSection(id) ? (
                <SectionIcon id={id} className="mt-0.5 text-muted-foreground" />
              ) : null}
              <span className="min-w-0 flex-1">
                <span id={`choices-${id}`}>{title}</span>
                {fold.asked > 0 ? (
                  <span className="ms-1.5 font-normal text-warning">
                    {fold.asked === fold.rows
                      ? x.t("choices.asked.all")
                      : x.t("choices.asked.some", { count: fold.asked })}
                  </span>
                ) : null}
                {fold.set > 0 ? (
                  <span className="ms-1.5 font-normal text-primary">
                    {x.t("choices.changed", { count: fold.set })}
                  </span>
                ) : null}
              </span>
            </CollapsibleTrigger>
          </Heading>
          <CollapsibleContent className="mt-1.5">
            <div className="divide-y overflow-hidden rounded-lg border bg-background">
              <FindScope title={title}>{children}</FindScope>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </section>
    );
  return (
    <section aria-labelledby={`choices-${id}`} className={cn(finding && hideWhenEmpty)}>
      <Heading
        id={`choices-${id}`}
        className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
      >
        {isSection(id) ? <SectionIcon id={id} /> : null}
        {title}
      </Heading>
      <div className="divide-y overflow-hidden rounded-lg border bg-background">
        <FindScope title={title}>{children}</FindScope>
      </div>
    </section>
  );
}

/** What describes a row's control: its source line, its hint, its note and why it doesn't act. */
const describedOf = (
  key: Key,
  hint: string,
  note: string | undefined,
  inactive: Inactive | undefined,
) =>
  [`source-${key}`, hint && `hint-${key}`, note && `note-${key}`, inactive && `inactive-${key}`]
    .filter(Boolean)
    .join(" ");

/**
 * A row's hint, what its name alone can't say, such as the control in
 * another place it could be mistaken for; most rows have none.
 */
const rowHint = (x: ReturnType<typeof useText>, key: Key) =>
  x.t(`choices.rowHint.${key}`, { defaultValue: "" });

function HintLine({ choice, hint }: { choice: Key; hint: string }) {
  return hint ? (
    <span id={`hint-${choice}`} className="block text-xs text-muted-foreground">
      {hint}
    </span>
  ) : null;
}

/**
 * Why a row's choice doesn't act on what the download makes, as the core
 * says it: the row reads dimmed, keeping its value for a change that makes
 * it act again.
 */
function InactiveLine({ choice, inactive }: { choice: Key; inactive: Inactive | undefined }) {
  const x = useText();
  return inactive ? (
    <span id={`inactive-${choice}`} className="block text-xs font-medium text-muted-foreground">
      {x.code("inactive", inactive)}
    </span>
  ) : null;
}

function ChoiceLine({
  def,
  value,
  unapplied,
  below,
  inactive,
  note,
  name,
  profileKey,
  makeDefault,
  givesWay,
  here,
  site,
  set,
}: {
  here: Here;
  site: ReadonlyArray<string> | undefined;
  inactive: Inactive | undefined;
  profileKey: string | undefined;
  makeDefault: RowDefault | undefined;
  givesWay: boolean;
  def: Row;
  value: unknown;
  unapplied: boolean;
  below: Below | undefined;
  note: string | undefined;
  name: ReadonlyArray<NamePiece> | undefined;
  set: (v: unknown) => void;
}) {
  const x = useText();
  const s = useStore();
  const show = useValueText();
  const source = useSourceText();
  const word = useSourceWord();
  const edit = useEditLayer();
  const label = x.t(codeKey("value", `ChoiceKey.${def.key}`), { defaultValue: def.key });
  // A built-in's choice the user gave way with reads `inherit`: the
  // layers below the profile give it, so the control reads as unset.
  const gaveWay = value === "inherit";
  const isSet = value !== undefined && !gaveWay;
  // A download's `none`: the choice off for it, whatever the layers below
  // set. It reads as words, as no control can set it; Undo clears it.
  const off = value === "none" && takesNone(def.key);
  const inherited = below?.mixed
    ? x.t("choices.mixed")
    : below && below.value !== undefined
      ? x.t("choices.use", { source: word(below), value: show(def.key, below.value) })
      : x.t("choices.automatic");
  // A value set elsewhere that isn't one of the row's, such as a few sound
  // tracks' languages, is one of its options, so the menu reads it.
  const options = [
    ...def.values,
    ...(isSet &&
    value !== "ask" &&
    !off &&
    !def.values.some((v) => JSON.stringify(v) === JSON.stringify(value))
      ? [value]
      : []),
    "ask",
  ];
  // Several values' boxes show a list once one is known: this layer's, or
  // the one beneath it. Ask, or no value anywhere, shows as words: boxes
  // all unticked would read as none, and a tick would drop what applies.
  // A profile's plan resolves no SponsorBlock choices yet, so a
  // profile's segment types show no boxes until it sets them.
  const several =
    def.control !== "several"
      ? undefined
      : Array.isArray(value)
        ? (value as ReadonlyArray<unknown>)
        : !isSet && Array.isArray(below?.value)
          ? (below.value as ReadonlyArray<unknown>)
          : !isSet && below?.value === undefined && !below?.mixed
            ? def.unsetReads
            : undefined;
  const sourceId = `source-${def.key}`;
  const noteId = `note-${def.key}`;
  const hint = rowHint(x, def.key);
  const describedBy = describedOf(def.key, hint, note, inactive);
  // Its control sits on the label's line, not in a field below.
  const inline =
    off ||
    (def.control !== "name" &&
      def.control !== "buttons" &&
      def.control !== "range" &&
      def.control !== "languages" &&
      several === undefined);
  const hidden = useHidden(label);
  const kind = kindOf(isSet, here, below);
  const sourceLine = unapplied
    ? x.t("choices.unapplied", { source: source(def.key, isSet, below) })
    : source(def.key, isSet, below);
  const followed = gaveWay
    ? below?.value !== undefined && below.source !== "automatic"
      ? x.t("choices.followsDefaultsValue", { value: show(def.key, below.value) })
      : x.t("choices.followsDefaults")
    : undefined;
  const undoName = x.t("choices.undo", { name: label });
  // A folder the line names, set in the code font as the Choices tab sets it.
  const folderShown =
    def.key === "folder" && typeof below?.value === "string"
      ? parsePlace(below.value) === undefined
        ? below.value
        : x.name.placeFolder(parsePlace(below.value)!.place)
      : undefined;
  // A built-in's own value, which Follow your defaults gives way.
  const canGiveWay = givesWay && !gaveWay && below?.source === "built_in" && !below.mixed;
  // What Make this your default names: the value the core says it writes, unless that is too
  // long to read in a button, as a folder is. A list of values, a prompt left as it stood
  // (`accepted`), a switch and an "any" or "all", which say nothing without their row's label,
  // read "this".
  const saved = makeDefault?.after;
  // The download's profile sets this row, so your defaults can't change what it reads, and
  // Make this your default isn't offered for it.
  const profileSets = here === "download" && isSet && below?.layer === "profile" && !!profileKey;
  const valueText =
    (typeof saved === "string" && !["accepted", "any", "all"].includes(saved)) ||
    typeof saved === "number"
      ? show.bare(def.key, saved)
      : undefined;
  const named = valueText !== undefined && valueText.length <= 16 ? valueText : undefined;
  // A value from the defaults or a profile: a link under the name opens the editor that edits that layer.
  const opens =
    isSet || gaveWay || !below
      ? undefined
      : below.layer === "defaults" || below.layer === "type_defaults"
        ? { go: () => edit("defaults", def.key), text: x.t("choices.editDefaults") }
        : below.layer === "profile" && profileKey
          ? {
              go: () => edit({ profile: profileKey }, def.key),
              text: x.t("choices.editProfile", { name: below.name }),
            }
          : undefined;
  // The row the editor opened at comes into view, its control focused.
  const row = useRef<HTMLDivElement>(null);
  const at = useContext(EditAtCtx) === def.key;
  useEffect(() => {
    if (!at) return;
    row.current?.scrollIntoView({ block: "center" });
    row.current
      ?.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled), [role=combobox]")
      ?.focus();
  }, [at]);
  return (
    <div
      ref={row}
      data-found={label}
      data-choice={def.key}
      data-inactive={inactive ? inactive.code : undefined}
      hidden={hidden}
      className={cn(
        "flex flex-col gap-2 border-s px-3 py-2 text-sm transition-colors",
        kindStripe[kind],
      )}
    >
      {/* One line, the label column giving way first. A menu keeps one
          width, at most a little over half the line, and cuts a long value
          short, so a long value never squeezes the label. In a narrow editor,
          such as the paste bar's beside the side pane, a control on this line
          leaves the label column too little width to hold its words, so the
          label goes over it. A row whose field sits below keeps its Undo on
          this line, which alone below the label would leave a gap. A word
          longer than the column, such as a folder in the source line, breaks
          rather than run over the control and widen the pane. */}
      <div className="flex items-center gap-3 choices-narrow:flex-wrap choices-narrow:gap-y-1.5">
        <div
          className={cn("min-w-0 flex-1 wrap-break-word", inline && "choices-narrow:basis-full")}
        >
          <span className={cn("font-medium", inactive && "text-muted-foreground")}>
            {label}
            {isSet || gaveWay ? (
              <SetMark
                label={x.t("choices.changedHere")}
                className={kindDot[here === "download" ? "download" : here]}
              />
            ) : null}
          </span>
          <span
            id={sourceId}
            className={cn("block text-xs", inactive ? "text-muted-foreground" : kindText[kind])}
          >
            {withFolder(followed ?? sourceLine, folderShown)}
          </span>
          <HintLine choice={def.key} hint={hint} />
          <InactiveLine choice={def.key} inactive={inactive} />
          {opens ? (
            <SourceLink
              onClick={opens.go}
              className={cn("block hover:text-foreground", kindText[kind])}
            >
              {opens.text}
            </SourceLink>
          ) : null}
          {note ? (
            <span id={noteId} className="block text-xs font-medium">
              {note}
            </span>
          ) : null}
          {makeDefault || canGiveWay || gaveWay ? (
            <span className="mt-1 flex flex-wrap gap-x-3 gap-y-2">
              {makeDefault ? (
                <SourceLink onClick={makeDefault.run} title={x.t("choices.makeDefaultHint")}>
                  {named
                    ? x.t("choices.makeValueDefault", { value: named })
                    : x.t("choices.makeDefault")}
                </SourceLink>
              ) : null}
              {canGiveWay ? (
                <SourceLink onClick={() => set("inherit")} title={x.t("choices.useMyDefaultHint")}>
                  {x.t("choices.useMyDefault")}
                </SourceLink>
              ) : null}
              {gaveWay ? (
                <SourceLink onClick={() => set(undefined)} title={x.t("choices.backToBuiltInHint")}>
                  {x.t("choices.backToBuiltIn")}
                </SourceLink>
              ) : null}
            </span>
          ) : null}
          {makeDefault?.stays ? (
            <span className="mt-1 block text-xs text-muted-foreground">
              {x.t(`choices.stays.${makeDefault.stays}`, { defaultValue: "" })}
            </span>
          ) : null}
          {profileSets ? (
            <span className="mt-1 block text-xs text-muted-foreground">
              {x.t("choices.profileSetsRow", {
                profile: profileNameOf(x.t, s.profiles, profileKey),
              })}
            </span>
          ) : null}
        </div>
        {off ? (
          <span className="text-end choices-narrow:flex-1 choices-narrow:text-start">
            {show(def.key, value)}
          </span>
        ) : def.control === "switch" ? (
          // Automatic, On, Off or Ask: a user-set Off overrides the layers below, where Automatic leaves it to them.
          <div className="flex w-60 min-w-fit choices-narrow:w-auto choices-narrow:flex-1">
            <ToggleGroup
              value={
                !isSet
                  ? ["auto"]
                  : value === true
                    ? ["on"]
                    : value === false
                      ? ["off"]
                      : value === "ask"
                        ? ["ask"]
                        : []
              }
              onValueChange={(v) =>
                v[0] && set(v[0] === "auto" ? undefined : v[0] === "ask" ? "ask" : v[0] === "on")
              }
              size="sm"
              variant="outline"
              spacing={0}
              aria-label={label}
              aria-describedby={describedBy}
            >
              <ToggleGroupItem value="auto" className={kindPressed[kind]}>
                {inherited}
              </ToggleGroupItem>
              <ToggleGroupItem value="on" className={kindPressed[kind]}>
                {show(def.key, true)}
              </ToggleGroupItem>
              <ToggleGroupItem value="off" className={kindPressed[kind]}>
                {show(def.key, false)}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="ask"
                className={kindPressed[kind]}
                aria-label={show(def.key, "ask")}
              >
                {x.t("choices.askShort")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        ) : def.control === "text" && def.key === "folder" ? (
          <FolderField
            label={label}
            describedBy={describedBy}
            value={isSet && typeof value === "string" ? value : undefined}
            inherited={typeof below?.value === "string" ? below.value : undefined}
            onChange={set}
          />
        ) : def.control === "text" ? (
          <Input
            className="h-8 w-60 min-w-0 text-sm choices-narrow:w-auto choices-narrow:flex-1"
            dir="ltr"
            aria-label={label}
            aria-describedby={describedBy}
            value={isSet ? show(def.key, value) : ""}
            placeholder={
              below?.value !== undefined
                ? show.bare(def.key, below.value)
                : x.t("choices.automatic")
            }
            onChange={(e) =>
              set(
                e.target.value
                  ? def.key === "filter.title"
                    ? { matches: [e.target.value] }
                    : e.target.value
                  : undefined,
              )
            }
          />
        ) : def.control === "name" ||
          def.control === "buttons" ||
          def.control === "range" ||
          def.control === "languages" ? null : def.control === "several" ? (
          several ? null : (
            <span
              className={cn(
                "text-end choices-narrow:flex-1 choices-narrow:text-start",
                !isSet && kindText[kind],
              )}
            >
              {isSet ? show(def.key, value) : inherited}
            </span>
          )
        ) : (
          <Select
            value={isSet ? JSON.stringify(value) : ""}
            onValueChange={(v) => set(v ? JSON.parse(v as string) : undefined)}
            items={[
              { value: "", label: inherited },
              ...options.map((o) => ({
                value: JSON.stringify(o),
                label: show(def.key, o),
              })),
            ]}
          >
            <SelectTrigger
              size="sm"
              className={cn(
                "w-72 max-w-[55%] shrink-0 choices-narrow:w-auto choices-narrow:max-w-full choices-narrow:flex-1",
                !isSet && [kindText[kind], kindPlaceholder[kind]],
              )}
              aria-label={label}
              aria-describedby={describedBy}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {/* Where the value comes from first, the value it gives quiet at the row's
                  end, then a line before the values to set. */}
              <SelectItem value="" label={inherited} aria-label={inherited}>
                {below && !below.mixed && below.value !== undefined ? (
                  <>
                    <span>{word(below)}</span>
                    <span className="ms-auto ps-6 text-muted-foreground">
                      {show(def.key, below.value)}
                    </span>
                  </>
                ) : (
                  inherited
                )}
              </SelectItem>
              <SelectSeparator />
              {options.map((o) => (
                <ValueItem key={JSON.stringify(o)} choice={def.key} value={o} />
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          className={cn(!isSet && !gaveWay && "invisible")}
          aria-label={undoName}
          title={undoName}
          onClick={() => set(undefined)}
        >
          <RotateCcw aria-hidden />
        </Button>
      </div>
      {off ? null : def.control === "buttons" ? (
        // What the layers beneath give first, in the buttons' own words, which unsets it here.
        <ButtonsField
          choice={def.key}
          label={label}
          describedBy={describedBy}
          values={options}
          picked={isSet ? value : undefined}
          inherited={
            below?.mixed
              ? x.t("choices.mixed")
              : below && below.value !== undefined
                ? x.t("choices.use", {
                    source: word(below),
                    value: buttonWords(x, def.key, below.value).short,
                  })
                : x.t("choices.automatic")
          }
          pressed={kindPressed[kind]}
          set={set}
        />
      ) : def.control === "name" ? (
        <TemplateField
          label={label}
          describedBy={describedBy}
          value={isSet ? String(value) : ""}
          inherited={below?.value !== undefined ? String(below.value) : undefined}
          invalid={below?.invalid}
          name={def.key === "names.item" ? name : undefined}
          set={set}
        />
      ) : def.control === "range" && def.range ? (
        <RangeField
          label={label}
          describedBy={describedBy}
          range={def.range}
          value={isSet ? value : undefined}
          inherited={below?.mixed ? undefined : below?.value}
          set={set}
        />
      ) : def.control === "languages" ? (
        // Unset, the boxes show what the layers below give; a tick sets this layer's own list.
        <LanguageField
          label={label}
          describedBy={describedBy}
          picked={languagesOf(isSet ? value : below?.mixed ? undefined : below?.value)}
          site={site}
          set={set}
        />
      ) : several ? (
        // Unset, the boxes show what the layers below give; a tick sets this layer's own list.
        <SeveralField
          choice={def.key}
          label={label}
          describedBy={describedBy}
          values={def.values as ReadonlyArray<string>}
          picked={several}
          set={set}
        />
      ) : null}
    </div>
  );
}

/**
 * A choice's value as a button says it, short, and the hint the button
 * gives on hover: the catalog's words for a button of that choice, else the
 * value's words.
 */
export const buttonWords = (x: ReturnType<typeof useText>, key: Key, v: unknown) => ({
  short: x.t(`choices.buttons.${key}.short.${String(v)}`, {
    defaultValue: valueText(x, key, v),
  }),
  hint: x.t(`choices.buttons.${key}.hint.${String(v)}`, { defaultValue: "" }),
});

/**
 * A choice picked from a row of short buttons on a line under its name,
 * each with its hint. `inherited`: the words of a first button that reads
 * what the layers beneath give and unsets the choice here; an answer, which
 * always gives a value, has none. Ask is the last button where `values`
 * holds it.
 */
export function ButtonsField({
  choice,
  label,
  describedBy,
  values,
  picked,
  inherited,
  pressed,
  set,
}: {
  choice: Key;
  label: string;
  describedBy: string;
  values: ReadonlyArray<unknown>;
  picked: unknown;
  inherited?: string;
  /** The pressed button's colour: the layer's that gives the value. */
  pressed?: string;
  set: (v: unknown) => void;
}) {
  const x = useText();
  // Each value's button by its JSON, the first by a word no JSON is.
  const code = (v: unknown) => JSON.stringify(v);
  const beneath = "beneath";
  return (
    <ToggleGroup
      value={[picked === undefined ? beneath : code(picked)]}
      onValueChange={(v) => {
        if (v[0] === undefined) return;
        set(v[0] === beneath ? undefined : JSON.parse(v[0]));
      }}
      size="sm"
      variant="outline"
      spacing={0}
      className="flex-wrap"
      aria-label={label}
      aria-describedby={describedBy}
    >
      {inherited ? (
        <ToggleGroupItem value={beneath} className={pressed}>
          {inherited}
        </ToggleGroupItem>
      ) : null}
      {values.map((v) => {
        const words =
          v === "ask" ? { short: x.t("choices.askShort"), hint: "" } : buttonWords(x, choice, v);
        const props = {
          value: code(v),
          className: pressed,
          ...(v === "ask" ? { "aria-label": valueText(x, choice, "ask") } : {}),
        };
        return words.hint ? (
          <Hinted key={props.value} hint={words.hint} render={<ToggleGroupItem {...props} />}>
            {words.short}
          </Hinted>
        ) : (
          <ToggleGroupItem key={props.value} {...props}>
            {words.short}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}

/**
 * A row the download's question asks. It reads the answer, the core's
 * suggestion filled in until another value is picked, and its control
 * writes the answer, which waits for Download; Undo puts the suggestion
 * back. Its edge and source line take the Needs you amber (`warning`) and
 * say it is asked and where the suggestion comes from. No Automatic or Ask,
 * since an answer gives a value, and no profile actions, since an answer
 * writes no layer.
 */
function AskedLine({
  def,
  asked,
  below,
  inactive,
  note,
  name,
  site,
}: {
  site: ReadonlyArray<string> | undefined;
  def: Row;
  asked: Asked;
  below: Below | undefined;
  inactive: Inactive | undefined;
  note: string | undefined;
  name: ReadonlyArray<NamePiece> | undefined;
}) {
  const x = useText();
  const show = useValueText();
  const label = x.t(codeKey("value", `ChoiceKey.${def.key}`), { defaultValue: def.key });
  const hidden = useHidden(label);
  const { value, suggested, changed, set } = asked;
  const sourceId = `source-${def.key}`;
  const noteId = `note-${def.key}`;
  const hint = rowHint(x, def.key);
  const describedBy = describedOf(def.key, hint, note, inactive);
  // Where the suggestion comes from, as the row's source line would say it,
  // when it is what the layers beneath give; else the suggested value itself.
  const fromBelow =
    below !== undefined &&
    !below.mixed &&
    JSON.stringify(below.value) === JSON.stringify(suggested);
  const line = changed
    ? x.t("choices.asked.changed", { value: show(def.key, suggested) })
    : !fromBelow
      ? suggested === undefined
        ? x.t("choices.asked.suggestedAutomatic")
        : x.t("choices.asked.suggestedValue", { value: show(def.key, suggested) })
      : below.source === "automatic"
        ? below.reason
          ? x.t("choices.asked.suggestedWhy", { why: x.code("reason", below.reason) })
          : x.t("choices.asked.suggestedAutomatic")
        : below.source === "built_in"
          ? x.t("choices.asked.suggestedBuiltInto", { name: below.name })
          : x.t("choices.asked.suggestedFrom", { name: below.name });
  const offered = asked.options ?? def.values;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const options = [
    ...offered,
    ...[value, suggested].filter(
      (v, i, all) =>
        v !== undefined &&
        !offered.some((o) => same(o, v)) &&
        all.findIndex((w) => same(w, v)) === i,
    ),
  ].filter((o) => o !== "ask");
  const undoName = x.t("choices.undo", { name: label });
  const inline =
    def.control !== "name" &&
    def.control !== "several" &&
    def.control !== "buttons" &&
    def.control !== "range";
  return (
    <div
      data-found={label}
      data-asked={def.key}
      data-inactive={inactive ? inactive.code : undefined}
      hidden={hidden}
      className="flex flex-col gap-2 border-s border-s-warning px-3 py-2 text-sm transition-colors"
    >
      <div className="flex items-center gap-3 choices-narrow:flex-wrap choices-narrow:gap-y-1.5">
        <div
          className={cn("min-w-0 flex-1 wrap-break-word", inline && "choices-narrow:basis-full")}
        >
          <span className={cn("font-medium", inactive && "text-muted-foreground")}>
            {label}
            {changed ? <SetMark label={x.t("choices.changedHere")} /> : null}
          </span>
          <span
            id={sourceId}
            className="block text-xs text-warning"
            title={x.t("choices.asked.hint")}
          >
            {line}
          </span>
          <HintLine choice={def.key} hint={hint} />
          <InactiveLine choice={def.key} inactive={inactive} />
          {note ? (
            <span id={noteId} className="block text-xs font-medium">
              {note}
            </span>
          ) : null}
        </div>
        {def.control === "switch" ? (
          <div className="flex w-60 min-w-fit choices-narrow:w-auto choices-narrow:flex-1">
            <ToggleGroup
              value={value === true ? ["on"] : value === false ? ["off"] : []}
              onValueChange={(v) => v[0] && set(v[0] === "on")}
              size="sm"
              variant="outline"
              spacing={0}
              aria-label={label}
              aria-describedby={describedBy}
            >
              <ToggleGroupItem value="on">{show(def.key, true)}</ToggleGroupItem>
              <ToggleGroupItem value="off">{show(def.key, false)}</ToggleGroupItem>
            </ToggleGroup>
          </div>
        ) : def.control === "text" && def.key === "folder" ? (
          <FolderField
            label={label}
            describedBy={describedBy}
            value={typeof value === "string" ? value : undefined}
            inherited={typeof suggested === "string" ? suggested : undefined}
            onChange={set}
          />
        ) : def.control === "text" ? (
          <Input
            className="h-8 w-60 min-w-0 text-sm choices-narrow:w-auto choices-narrow:flex-1"
            dir="ltr"
            aria-label={label}
            aria-describedby={describedBy}
            value={value === undefined ? "" : show(def.key, value)}
            onChange={(e) =>
              set(
                e.target.value
                  ? def.key === "filter.title"
                    ? { matches: [e.target.value] }
                    : e.target.value
                  : undefined,
              )
            }
          />
        ) : def.control === "name" ||
          def.control === "several" ||
          def.control === "buttons" ||
          def.control === "range" ||
          def.control === "languages" ? null : (
          <Select
            value={JSON.stringify(value ?? null)}
            onValueChange={(v) => v && set(JSON.parse(v as string))}
            items={options.map((o) => ({ value: JSON.stringify(o), label: show(def.key, o) }))}
          >
            <SelectTrigger
              size="sm"
              className="w-72 max-w-[55%] shrink-0 choices-narrow:w-auto choices-narrow:max-w-full choices-narrow:flex-1"
              aria-label={label}
              aria-describedby={describedBy}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <ValueItem key={JSON.stringify(o)} choice={def.key} value={o}>
                  {same(o, suggested) ? (
                    <span className="ms-2 text-xs text-muted-foreground">
                      {x.t("question.suggested")}
                    </span>
                  ) : null}
                </ValueItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          className={cn(!changed && "invisible")}
          aria-label={undoName}
          title={undoName}
          onClick={() => set(undefined)}
        >
          <RotateCcw aria-hidden />
        </Button>
      </div>
      {def.control === "buttons" ? (
        <ButtonsField
          choice={def.key}
          label={label}
          describedBy={describedBy}
          values={options}
          picked={value}
          set={(v) => v !== undefined && set(v)}
        />
      ) : def.control === "name" ? (
        <TemplateField
          label={label}
          describedBy={describedBy}
          value={typeof value === "string" ? value : ""}
          inherited={typeof suggested === "string" ? suggested : undefined}
          invalid={below?.invalid}
          name={def.key === "names.item" ? name : undefined}
          set={set}
        />
      ) : def.control === "languages" ? (
        <LanguageField
          label={label}
          describedBy={describedBy}
          picked={languagesOf(value)}
          site={site}
          set={set}
        />
      ) : def.control === "several" ? (
        <SeveralField
          choice={def.key}
          label={label}
          describedBy={describedBy}
          values={def.values as ReadonlyArray<string>}
          picked={Array.isArray(value) ? value : []}
          set={set}
        />
      ) : def.control === "range" && def.range ? (
        <RangeField
          label={label}
          describedBy={describedBy}
          range={def.range}
          value={value}
          inherited={suggested}
          set={set}
        />
      ) : null}
    </div>
  );
}

/**
 * A choice that holds several values of a closed set, such as SponsorBlock's
 * segment types: a box for each value, ticked when `picked` holds it; each
 * tick or untick sets the whole list, in `values`' order.
 */
export function SeveralField({
  choice,
  label,
  describedBy,
  values,
  picked,
  hideLabel = true,
  set,
}: {
  choice: Key;
  label: string;
  describedBy?: string;
  values: ReadonlyArray<string>;
  picked: ReadonlyArray<unknown>;
  /** The label is said by the row around it; only screen readers need it here. */
  hideLabel?: boolean;
  set: (v: ReadonlyArray<string>) => void;
}) {
  const show = useValueText();
  return (
    <fieldset aria-describedby={describedBy || undefined}>
      <legend className={cn("mb-2 text-sm font-semibold", hideLabel && "sr-only")}>{label}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,calc(10rem*var(--words))),1fr))] gap-x-4 gap-y-3 py-1">
        {values.map((v) => (
          <Label key={v} row className="cursor-pointer gap-2 text-sm">
            <Checkbox
              checked={picked.includes(v)}
              onCheckedChange={(on) =>
                set(values.filter((w) => (w === v ? on : picked.includes(w))))
              }
            />
            {show(choice, [v])}
          </Label>
        ))}
      </div>
    </fieldset>
  );
}

const fields = NameField.strict.literals;

/**
 * A name template, the file's or a folder level's: typed, or built by
 * clicking its fields, which go in at the caret. Empty uses the template
 * beneath, shown as the placeholder; a field clicked there starts a name of
 * its own, as typing does, rather than add to the placeholder's.
 * Whether the core takes it is the core's to say (`invalid`); the name it
 * makes for this download is `plan`'s.
 */
export function TemplateField({
  label,
  describedBy,
  value,
  inherited,
  invalid,
  name,
  set,
}: {
  label: string;
  describedBy: string;
  value: string;
  inherited: string | undefined;
  invalid: Line | undefined;
  name: ReadonlyArray<NamePiece> | undefined;
  set: (v: unknown) => void;
}) {
  const x = useText();
  const lineText = useLineText();
  const ref = useRef<HTMLInputElement>(null);
  const insert = (f: string) => {
    const el = ref.current;
    const base = value;
    const at = el && value ? (el.selectionStart ?? base.length) : base.length;
    const end = el && value ? (el.selectionEnd ?? at) : at;
    // A field right after another gets a space, so two never run together.
    const gap = /[^\s/([{_-]$/.test(base.slice(0, at)) ? " " : "";
    const next = `${base.slice(0, at)}${gap}{${f}}${base.slice(end)}`;
    set(next);
    requestAnimationFrame(() => {
      el?.focus();
      const caret = at + gap.length + f.length + 2;
      el?.setSelectionRange(caret, caret);
    });
  };
  return (
    <div className="flex flex-col gap-2">
      <Input
        ref={ref}
        className="h-8 font-mono text-xs"
        dir="ltr"
        aria-label={label}
        aria-describedby={describedBy || undefined}
        aria-invalid={invalid ? true : undefined}
        value={value}
        placeholder={inherited ?? x.t("choices.automatic")}
        onChange={(e) => set(e.target.value || undefined)}
      />
      {invalid ? <p className="text-xs text-destructive">{lineText(invalid)}</p> : null}
      <div className="flex flex-wrap gap-1" role="group" aria-label={x.t("template.fields")}>
        {fields.map((f) => (
          <Hinted
            key={f}
            hint={x.t("template.adds", { field: `{${f}}` })}
            render={
              <Button
                variant="outline"
                size="xs"
                onClick={() => insert(f)}
                className="rounded-md px-1.5 font-normal"
              />
            }
          >
            {x.t(`nameField.${f}`)}
          </Hinted>
        ))}
      </div>
      {name?.length ? (
        <p className="text-xs text-muted-foreground">
          {x.t("template.preview")}{" "}
          <bdi dir="ltr" className="font-mono">
            {name.map((p, i) =>
              // A field not known yet reads as its words, as the Choices tab shows it.
              p.field && p.state !== "present" ? (
                <span key={i} className="rounded bg-muted px-0.5 text-foreground/70">
                  {`‹${x.t(`nameField.${p.field}`)}›`}
                </span>
              ) : (
                <span key={i}>{p.text}</span>
              ),
            )}
          </bdi>
        </p>
      ) : null}
    </div>
  );
}
